/* ==========================================================================
   Sistema de Gestión en Salud · Ventas y Auditoría de Fichas (servidor)
   ---------------------------------------------------------------------------
   «Middleware» del embudo: toda Ficha cambia SOLO por estas rutas, que aplican
   las reglas del núcleo (js/core/ventas.js):
   · Lista negra: se revisa al crear, al guardar, al enviar y al aprobar.
   · Enrutamiento condicional: cada acción exige el estado que corresponde y
     el próximo lo decide ventas.siguiente() según la modalidad.
   · Firmas: afiliado (enlace por WhatsApp o email + código + trazo + evidencia
     sellada por el sistema), auditora y Médico Auditor (Ed25519 con su PIN),
     encadenadas y atadas al hash del documento canónico.
   · Aprobación: evento «ficha.aprobada» → padrón, credenciales y comisión.
   Rutas: ver docs/ventas-fichas.md.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const V = require('../js/core/ventas.js');
const modelo = require('../js/core/modelo.js');
const { crearPdf } = require('./pdf.js');

const MB = 1024 * 1024;
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const fmt$ = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ---------- Esquemas de lectura con IA (Vision) por tipo de documento ---------- */
const S = (props) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
const str = (d) => ({ type: 'string', description: d });
const ESQUEMAS = {
  dni: S({ dni: str('Número de documento, solo dígitos'), apellido: str('Apellido/s'), nombre: str('Nombre/s'), nacimiento: str('Fecha de nacimiento AAAA-MM-DD o vacío') }),
  codem: S({ cuil: str('CUIL del titular'), nombre: str('Nombre del titular'), obra_social_codigo: str('RNOS'), obra_social_nombre: str('Obra social'), empleador_cuit: str('CUIT del empleador o vacío'), grupo_familiar: { type: 'array', items: S({ nombre: str(''), dni: str(''), cuil: str(''), parentesco: str('') }) } }),
  sabana: S({ cuil: str('CUIL del titular'), empleador_cuit: str('CUIT del último empleador'), periodos: { type: 'array', items: S({ periodo: str('AAAA-MM'), remuneracion: { type: 'number' }, aporte_os: { type: 'number', description: 'Aporte a obra social del período' }, contribucion_os: { type: 'number', description: 'Contribución patronal a obra social' } }) } }),
  cdil: S({ cuil: str(''), empleador_cuit: str(''), fecha_alta: str('AAAA-MM-DD o vacío'), situacion: str('Situación laboral informada') }),
  cert_negativa: S({ cuil: str(''), tiene_relacion_laboral: { type: 'boolean', description: 'true si figura relación laboral o beneficio' }, fecha_emision: str('AAAA-MM-DD o vacío') }),
  ddjj: S({ firmada: { type: 'boolean', description: 'true si tiene firma manuscrita o digital' }, patologias: { type: 'array', items: { type: 'string' }, description: 'Patologías, tratamientos o condiciones declaradas, en palabras simples' }, medicacion: str(''), internaciones: str('') })
};
ESQUEMAS.dni_familiar = ESQUEMAS.dni;
const INSTRUCCION = (tipo) => `Leé este documento argentino (${V.TIPOS_DOC[tipo].nombre}) de una solicitud de afiliación a una prepaga y devolvé los datos en el esquema. Copiá los números tal cual aparecen (sin inventar). Si un dato no está, dejalo vacío. Los montos van como números (sin $ ni puntos de miles).`;

/**
 * @param {object} o { db, guardar, registrar, uid, limitado, dir, usuarios: () => users, mensajeria, whatsapp, agente, firmas, credenciales, eventos, empresa: () => {nombre,…}, http: { json, fail, readJsonBody, SECURITY_HEADERS } }
 */
function crearFichas(o) {
  const { json, fail, readJsonBody } = o.http;
  const DIR = o.dir;
  const ARCH = path.join(DIR, 'archivos');
  fs.mkdirSync(ARCH, { recursive: true });
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const ficha = (id) => L('fichas').find((f) => f.id === id) || null;
  const ahora = () => new Date().toISOString();

  /* ---------- Sello del sistema (firma la evidencia del afiliado) ---------- */
  const F_SELLO = path.join(DIR, 'sello-ed25519.pem');
  if (!fs.existsSync(F_SELLO)) fs.writeFileSync(F_SELLO, crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const SELLO = crypto.createPrivateKey(fs.readFileSync(F_SELLO));
  const SELLO_PUB = crypto.createPublicKey(SELLO).export({ type: 'spki', format: 'pem' });
  const huella = (pem) => sha(pem).slice(0, 32).replace(/(.{4})(?!$)/g, '$1:');
  const verificarFirma = (fr) => { try { return crypto.verify(null, Buffer.from(fr.texto), crypto.createPublicKey(fr.publicaPem), Buffer.from(fr.valor, 'base64')); } catch (e) { return false; } };

  /* ---------- Permisos ---------- */
  const rol = (u) => modelo.rolDe(u.rol) || {};
  const esBroker = (u) => !!rol(u).broker;
  const veVentas = (u) => modelo.puede(u.rol, 'ventas');
  const audita = (u) => modelo.firmaAuditoria(u.rol) || u.rol === 'admin';
  const esMedico = (u) => modelo.firmaMedica(u.rol);
  const propia = (u, f) => !!(f.broker && f.broker.id === u.id);
  const verFicha = (u, f) => f && (esBroker(u) ? propia(u, f) : veVentas(u));
  const yo = (u) => ({ id: u.id, nombre: u.nombre || u.usuario, usuario: u.usuario });
  const evento = (f, u, accion, detalle = '', interno = false) => { const e = { en: ahora(), por: u ? (u.nombre || u.usuario) : 'sistema', accion, detalle: String(detalle || '').slice(0, 500) }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  const exigir = (f, estados, msg) => { if (!estados.includes(f.estado)) throw err(409, msg || `La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`); };
  function bloqueadaPorListaNegra(f) { return V.enListaNegra(o.db(), V.identificadores(f)).length > 0; }

  /* ---------- Datos que manda el broker ---------- */
  const limpiarPersona = (p = {}) => ({ id: String(p.id || '').slice(0, 40) || undefined, nombre: String(p.nombre || '').trim().slice(0, 80), apellido: String(p.apellido || '').trim().slice(0, 80), dni: V.dniNorm(p.dni), nacimiento: /^\d{4}-\d{2}-\d{2}$/.test(p.nacimiento || '') ? p.nacimiento : '', edad: p.edad === '' || p.edad == null ? '' : Math.max(0, Math.min(120, Number(p.edad) || 0)), sexo: ['F', 'M', 'X'].includes(p.sexo) ? p.sexo : '', vinculo: V.VINCULOS.includes(p.vinculo) ? p.vinculo : undefined });
  function datosDe(b) {
    const t = limpiarPersona(b.titular);
    Object.assign(t, { cuit: String((b.titular || {}).cuit || '').replace(/\D/g, '').slice(0, 11), email: String((b.titular || {}).email || '').trim().slice(0, 120), celular: String((b.titular || {}).celular || '').trim().slice(0, 30), domicilio: String((b.titular || {}).domicilio || '').trim().slice(0, 120), localidad: String((b.titular || {}).localidad || '').trim().slice(0, 80) });
    delete t.vinculo; delete t.id;
    const familiares = (Array.isArray(b.familiares) ? b.familiares : []).slice(0, 12).map((x, i) => Object.assign(limpiarPersona(x), { id: String(x.id || `fam${i + 1}`).slice(0, 40), vinculo: V.VINCULOS.includes(x.vinculo) ? x.vinculo : 'Otro' }));
    const lab = b.laboral || {};
    const ddjjPersonas = {};
    Object.entries((b.ddjj && b.ddjj.personas) || {}).slice(0, 13).forEach(([k, d]) => { ddjjPersonas[String(k).slice(0, 40)] = { patologias: (d.patologias || []).filter((x) => V.PATOLOGIAS.includes(x)), detalle: String(d.detalle || '').slice(0, 500), medicacion: String(d.medicacion || '').slice(0, 300), internaciones: String(d.internaciones || '').slice(0, 300) }; });
    return {
      modalidad: V.MODALIDADES[b.modalidad] ? b.modalidad : 'directo', planId: String(b.planId || ''), titular: t, familiares,
      laboral: { cuitEmpleador: String(lab.cuitEmpleador || '').replace(/\D/g, '').slice(0, 11), razonSocialEmpleador: String(lab.razonSocialEmpleador || '').slice(0, 120), aportePerCapita: Math.max(0, Number(lab.aportePerCapita) || 0), obraSocialActual: String(lab.obraSocialActual || '').slice(0, 120) },
      ddjj: { completada: !!(b.ddjj && b.ddjj.completada), personas: ddjjPersonas }, medioPago: String(b.medioPago || '').slice(0, 60), notasBroker: String(b.notasBroker || '').slice(0, 1000)
    };
  }

  /* ---------- Archivos (subida por streaming: audios y videos pesados) ---------- */
  const rutaArchivo = (id) => path.join(ARCH, id.replace(/[^a-zA-Z0-9_-]/g, ''));
  function recibirArchivo(req, limite) {
    return new Promise((resolve, reject) => {
      const id = o.uid('fdo');
      const destino = rutaArchivo(id);
      const h = crypto.createHash('sha256');
      const ws = fs.createWriteStream(destino, { mode: 0o600 });
      let n = 0;
      let corto = false;
      req.on('data', (c) => { n += c.length; if (n > limite) { corto = true; req.destroy(); ws.destroy(); fs.rm(destino, () => {}); reject(err(413, `El archivo supera el máximo de ${Math.round(limite / MB)} MB.`)); return; } h.update(c); if (!ws.write(c)) { req.pause(); ws.once('drain', () => req.resume()); } });
      req.on('end', () => { if (corto) return; ws.end(() => resolve({ id, tamano: n, sha256: h.digest('hex') })); });
      req.on('error', (e) => { ws.destroy(); fs.rm(destino, () => {}); reject(e); });
    });
  }
  function guardarGenerado(f, tipo, nombre, buf, mime = 'application/pdf') {
    (f.documentos || []).forEach((d) => { if (d.tipo === tipo && !d.eliminado) d.eliminado = true; });
    const id = o.uid('fdo');
    fs.writeFileSync(rutaArchivo(id), buf, { mode: 0o600 });
    const d = { id, tipo, nombre, mime, tamano: buf.length, sha256: sha(buf), subidoPor: 'sistema', subidoEn: ahora(), generado: true };
    f.documentos.push(d);
    return d;
  }
  function enviarArchivo(res, d, descargar = false) {
    const ruta = rutaArchivo(d.id);
    if (!fs.existsSync(ruta)) return fail(res, 404, 'Archivo no encontrado.');
    res.writeHead(200, Object.assign({}, o.http.SECURITY_HEADERS || {}, { 'Content-Type': d.mime || 'application/octet-stream', 'Content-Length': fs.statSync(ruta).size, 'Content-Disposition': `${descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(d.nombre)}`, 'Cache-Control': 'private, no-store' }));
    fs.createReadStream(ruta).pipe(res);
    return undefined;
  }

  /* ---------- Pre-dictamen (Vision + cruce de datos) ---------- */
  const lecturasDe = (f) => {
    const out = {};
    (f.documentos || []).filter((d) => d.lectura && !d.eliminado).forEach((d) => { if (d.tipo === 'dni_familiar') return; out[d.tipo] = Object.assign({}, out[d.tipo] || {}, d.lectura); });
    return out;
  };
  const recalcular = (f) => { f.preDictamen = V.preDictamen(o.db(), f, lecturasDe(f)); };
  const cola = [];
  let leyendo = false;
  async function procesarLecturas() {
    if (leyendo) return;
    leyendo = true;
    try {
      while (cola.length) {
        const { fichaId, docId } = cola.shift();
        const f = ficha(fichaId);
        const d = f && (f.documentos || []).find((x) => x.id === docId);
        if (!d || d.eliminado) continue;
        const disp = o.agente && o.agente.disponible();
        if (!disp || !disp.disponible || !/^(application\/pdf|image\/(jpeg|png|webp|gif))$/.test(d.mime)) { d.estadoLectura = disp && disp.disponible ? 'formato' : 'sin_ia'; recalcular(f); o.guardar(); continue; }
        try {
          d.lectura = await o.agente.extraerJson({ bloques: [o.agente.bloqueArchivo(fs.readFileSync(rutaArchivo(d.id)), d.mime)], esquema: ESQUEMAS[d.tipo], texto: INSTRUCCION(d.tipo), maxTokens: 4000 });
          d.estadoLectura = 'leido';
          d.leidoEn = ahora();
        } catch (e) { d.estadoLectura = 'error'; d.errorLectura = e.message.slice(0, 200); }
        recalcular(f);
        o.guardar();
      }
    } finally { leyendo = false; }
  }
  const encolar = (f, d) => { if (ESQUEMAS[d.tipo]) { d.estadoLectura = 'pendiente'; cola.push({ fichaId: f.id, docId: d.id }); setImmediate(() => procesarLecturas().catch(() => {})); } };

  /* ---------- Asignación por turno ---------- */
  const auditores = () => o.usuarios().filter((u) => u.activo !== false && modelo.firmaAuditoria(u.rol)).map((u) => ({ id: u.id, nombre: u.nombre || u.usuario, turno: u.turno || 'manana' }));

  /* ---------- PDF para firmar ---------- */
  function pdfsAfiliado(f) {
    const db = o.db();
    const emp = o.empresa();
    const cot = V.cotizar(db, f);
    const m = V.modalidadDe(f);
    const h = V.hashFicha(db, f);
    const t = f.titular;
    const pie = `${emp.nombre || 'Empresa de salud'} · Ficha ${f.numero} · hash ${h.slice(0, 16)}…`;
    const grupo = V.personasDe(f).map((p) => `${p.vinculo}: ${[p.nombre, p.apellido].filter(Boolean).join(' ')} · DNI ${p.dni}`);
    const contrato = crearPdf({
      titulo: `Contrato de adhesión · ${m.corto}`,
      subtitulo: `${emp.nombre || ''} · Ficha ${f.numero} · ${t.nombre} ${t.apellido} · DNI ${t.dni} · CUIT ${t.cuit}`,
      bloques: [
        { h: '1. Partes y objeto' }, { p: `Entre ${emp.nombre || 'la empresa'} (en adelante, la Empresa) y ${t.nombre} ${t.apellido}, DNI ${t.dni} (en adelante, el Afiliado titular), se celebra este contrato de adhesión a la modalidad ${m.nombre}, que cubre al grupo familiar detallado.` },
        { kv: [['Plan', cot.plan], ['Modalidad', m.nombre], ['Cápitas', cot.capitas], ['Valor del plan', fmt$(cot.precio)], ['Aportes derivados', m.aportes ? fmt$(cot.aportes) : 'No corresponde'], ['Cuota de bolsillo', fmt$(cot.bolsillo)]] },
        { h: '2. Grupo familiar' }, { lista: grupo },
        { h: '3. Condiciones' },
        { lista: [
          'Cobertura: como mínimo, el Programa Médico Obligatorio vigente, más las prestaciones del plan elegido.',
          m.aportes ? 'Aportes: la Empresa recibe los aportes de ley derivados; la diferencia entre el valor del plan y los aportes es la cuota de bolsillo a cargo del Afiliado.' : 'Pago: el Afiliado paga la cuota mensual completa por el medio de pago elegido.',
          'Rescisión: el Afiliado puede rescindir en cualquier momento, sin penalidad, avisando con 30 días de anticipación. La Empresa solo puede rescindir por falta de pago de tres cuotas consecutivas o por falsedad en la declaración jurada (Ley 26.682).',
          'Preexistencias: se declaran en la DDJJ de salud y no son motivo de rechazo; la Superintendencia puede autorizar valores diferenciales (Ley 26.682).',
          'Datos personales: los datos de salud se tratan con confidencialidad y solo para la prestación del servicio (Ley 25.326).',
          'Firma electrónica: el Afiliado firma con un código enviado a su celular o email y su trazo; se registran la IP, el dispositivo, la hora y la huella (hash) de este documento.'
        ] },
        { h: '4. Firma' }, { p: `Huella SHA-256 del contenido de la Ficha: ${h}` }, { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni}` }
      ],
      pie
    });
    const ddjjBloques = [{ p: 'Declaro bajo juramento que los datos de salud de mi grupo familiar son completos y verdaderos. Sé que el falseamiento de esta declaración es causa de rescisión del contrato (Ley 26.682).' }];
    V.personasDe(f).forEach((p) => {
      const d = ((f.ddjj || {}).personas || {})[p.titular ? 'titular' : p.id] || {};
      ddjjBloques.push({ h: `${p.vinculo}: ${[p.nombre, p.apellido].filter(Boolean).join(' ')}` }, { kv: [['Patologías', (d.patologias || []).join(', ') || 'Ninguna'], ['Detalle', d.detalle || '—'], ['Medicación', d.medicacion || 'Ninguna'], ['Internaciones o cirugías', d.internaciones || 'Ninguna']] });
    });
    ddjjBloques.push({ p: `Huella SHA-256 del contenido de la Ficha: ${h}` }, { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni}` });
    const ddjj = crearPdf({ titulo: 'Declaración jurada de salud', subtitulo: `${emp.nombre || ''} · Ficha ${f.numero}`, bloques: ddjjBloques, pie });
    return { contrato, ddjj, hash: h };
  }

  /* ---------- Firma del afiliado: enlace, código, trazo y evidencia ---------- */
  const tokenHash = (t) => sha(`firma:${t}`);
  function solicitudPorToken(token) {
    const th = tokenHash(String(token || ''));
    const f = L('fichas').find((x) => x.firmaAfiliado && x.firmaAfiliado.tokenHash === th);
    if (!f || f.estado !== 'firma_afiliado') return null;
    if (Date.parse(f.firmaAfiliado.vence) < Date.now()) return null;
    return f;
  }
  async function enviarAFirma(f, u, base) {
    exigir(f, ['firma_afiliado'], 'La Ficha no está esperando la firma del afiliado.');
    const pdfs = pdfsAfiliado(f);
    const dc = guardarGenerado(f, 'contrato', `Contrato ${f.numero}.pdf`, pdfs.contrato);
    const dd = guardarGenerado(f, 'ddjj_firmada', `DDJJ de salud ${f.numero}.pdf`, pdfs.ddjj);
    const token = crypto.randomBytes(24).toString('base64url');
    f.firmaAfiliado = { tokenHash: tokenHash(token), vence: new Date(Date.now() + 72 * 3600000).toISOString(), enviadoEn: ahora(), enviadoPor: yo(u), documentos: [dc.id, dd.id], hashFicha: pdfs.hash, estado: 'enviada', canales: [], otp: null };
    const link = `${base}/firma.html#${token}`;
    const t = f.titular;
    const texto = `Hola, ${t.nombre}. Para terminar tu alta, revisá y firmá tu contrato y tu declaración jurada de salud: ${link} (el enlace vence en 72 horas).`;
    // Un canal cuenta solo si salió de verdad (sin configurar, los módulos responden «consola»)
    const salio = (r) => r && r.modo && r.modo !== 'consola';
    if (t.celular && o.whatsapp) { try { if (salio(await o.whatsapp.enviarPlantilla(o.mensajeria.normalizarCelular ? o.mensajeria.normalizarCelular(t.celular) : t.celular, { plantilla: 'firma_ficha', parametros: [t.nombre, link] }, texto))) f.firmaAfiliado.canales.push('whatsapp'); } catch (e) { evento(f, u, 'WhatsApp no enviado', e.message, true); } }
    if (t.email && o.mensajeria) { try { if (salio(await o.mensajeria.enviarEmail(t.email, { asunto: `Firmá tu alta · Ficha ${f.numero}`, texto }))) f.firmaAfiliado.canales.push('email'); } catch (e) { evento(f, u, 'Email no enviado', e.message, true); } }
    evento(f, u, 'Enviada a firma del afiliado', f.firmaAfiliado.canales.join(' y ') || 'enlace generado');
    o.guardar();
    return { link, canales: f.firmaAfiliado.canales, documentos: [dc, dd] };
  }
  async function enviarCodigo(f) {
    const t = f.titular;
    const canal = t.celular ? 'sms' : 'email';
    const destino = canal === 'sms' ? (o.mensajeria.normalizarCelular ? o.mensajeria.normalizarCelular(t.celular) : t.celular) : t.email;
    if (!destino) throw err(400, 'La Ficha no tiene celular ni email para mandar el código.');
    const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const sal = crypto.randomBytes(8).toString('hex');
    f.firmaAfiliado.otp = { hash: sha(`${sal}:${codigo}`), sal, vence: new Date(Date.now() + 10 * 60000).toISOString(), intentos: 0, canal, destino: o.mensajeria.enmascarar ? o.mensajeria.enmascarar(canal === 'sms' ? 'sms' : 'email', destino) : '***' };
    await o.mensajeria.enviarCodigo({ canal, destino, codigo, motivo: 'firma', nombre: t.nombre, minutos: 10 });
    o.guardar();
    return { canal, destino: f.firmaAfiliado.otp.destino };
  }
  function firmarAfiliado(f, b, req) {
    const otp = f.firmaAfiliado.otp;
    if (!otp || Date.parse(otp.vence) < Date.now()) throw err(400, 'Pedí un código nuevo.');
    otp.intentos += 1;
    if (otp.intentos > 5) { f.firmaAfiliado.otp = null; o.guardar(); throw err(429, 'Demasiados intentos. Pedí un código nuevo.'); }
    const ok = crypto.timingSafeEqual(Buffer.from(otp.hash), Buffer.from(sha(`${otp.sal}:${String(b.codigo || '').replace(/\D/g, '')}`)));
    if (!ok) { o.guardar(); throw err(400, 'El código no es correcto.'); }
    if (b.acepto !== true) throw err(400, 'Tenés que aceptar el contrato y la declaración jurada.');
    const tr = b.trazo || {};
    const puntos = Array.isArray(tr.puntos) ? tr.puntos.slice(0, 5000).map((p) => (Array.isArray(p) ? p.slice(0, 4).map(Number) : [])).filter((p) => p.length >= 3 && p.every(Number.isFinite)) : [];
    if (puntos.length < 20) throw err(400, 'Dibujá tu firma en el recuadro.');
    if (V.hashFicha(o.db(), f) !== f.firmaAfiliado.hashFicha) throw err(409, 'La Ficha cambió desde que se envió a firmar. Auditoría tiene que reenviarla.');
    const trazoBuf = Buffer.from(JSON.stringify({ ancho: tr.ancho, alto: tr.alto, puntos }));
    const dTrazo = guardarGenerado(f, 'evidencia_trazo', `Trazo ${f.numero}.json`, trazoBuf, 'application/json');
    let dSelfie = null;
    if (b.selfie && /^data:image\/(jpeg|png);base64,/.test(b.selfie)) {
      const buf = Buffer.from(b.selfie.split(',')[1], 'base64');
      if (buf.length < 3 * MB) dSelfie = guardarGenerado(f, 'evidencia_selfie', `Selfie ${f.numero}.jpg`, buf, 'image/jpeg');
    }
    const disp = b.dispositivo || {};
    const docs = (f.firmaAfiliado.documentos || []).map((id) => f.documentos.find((d) => d.id === id)).filter(Boolean).map((d) => ({ tipo: d.tipo, sha256: d.sha256 }));
    const evidencia = {
      ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
      dispositivo: { plataforma: String(disp.plataforma || '').slice(0, 60), pantalla: String(disp.pantalla || '').slice(0, 30), idioma: String(disp.idioma || '').slice(0, 20), zona: String(disp.zona || '').slice(0, 60), tactil: !!disp.tactil },
      geo: b.geo && Number.isFinite(Number(b.geo.lat)) ? { lat: Number(b.geo.lat), lon: Number(b.geo.lon), precision: Number(b.geo.precision) || null } : null,
      codigo: { canal: otp.canal, destino: otp.destino, verificadoEn: ahora() },
      biometria: { trazoSha256: dTrazo.sha256, puntos: puntos.length, duracionMs: Math.round(puntos[puntos.length - 1][2] - puntos[0][2]), conPresion: puntos.some((p) => p[3] > 0 && p[3] !== 0.5), selfieSha256: dSelfie ? dSelfie.sha256 : null },
      documentos: docs,
      acepto: 'Leí y acepto el contrato y la declaración jurada de salud.',
      servidorEn: ahora()
    };
    const e = V.eslabon(o.db(), f, 'afiliado', { evidencia });
    const t = f.titular;
    const fr = Object.assign(e, { id: o.uid('ffi'), algoritmo: 'Ed25519', valor: crypto.sign(null, Buffer.from(e.texto), SELLO).toString('base64'), publicaPem: SELLO_PUB, huella: huella(SELLO_PUB), firmante: { tipo: 'afiliado', nombre: `${t.nombre} ${t.apellido}`, dni: t.dni }, selladoPor: 'sistema', estado: 'valida' });
    fr.hashEslabon = V.hashEslabon(fr);
    L('firmasFicha').push(fr);
    Object.assign(f.firmaAfiliado, { estado: 'firmada', firmadaEn: ahora(), otp: null, tokenHash: null });
    f.estado = V.siguiente(f);
    evento(f, null, 'Firmó el afiliado', `código por ${otp.canal}, trazo de ${puntos.length} puntos${dSelfie ? ', selfie' : ''}`);
    o.guardar();
    return fr;
  }

  /* ---------- Firma de la auditora o del Médico Auditor (clave personal con PIN) ---------- */
  function firmarInterna(f, u, pin) {
    const etapa = f.estado === 'firma_auditora' ? 'auditora' : f.estado === 'firma_medico' ? 'medico' : null;
    if (!etapa) throw err(409, 'La Ficha no está esperando una firma interna.');
    if (etapa === 'auditora' && !modelo.firmaAuditoria(u.rol)) throw err(403, 'Esta firma corresponde a una auditora de Fichas.');
    if (etapa === 'medico' && !esMedico(u)) throw err(403, 'Esta firma corresponde al Médico Auditor.');
    const e = V.eslabon(o.db(), f, etapa);
    const s = o.firmas.firmarTexto(u, pin, e.texto);
    const fr = Object.assign(e, { id: o.uid('ffi'), algoritmo: s.algoritmo, valor: s.valor, publicaPem: s.publicaPem, huella: s.huella, firmante: { tipo: etapa, nombre: s.nombre || u.nombre || u.usuario, usuario: u.usuario, userId: u.id, matricula: s.matricula || '' }, estado: 'valida' });
    fr.hashEslabon = V.hashEslabon(fr);
    L('firmasFicha').push(fr);
    f.estado = V.siguiente(f);
    evento(f, u, etapa === 'medico' ? 'Validación del Médico Auditor (hash)' : 'Firma de la auditora (hash)', `huella ${s.huella}`);
    o.guardar();
    return fr;
  }
  const verificar = (f) => V.verificarCadena(o.db(), f, verificarFirma);

  /* ---------- Traspaso con QR ---------- */
  function traspaso(f, u, b, base) {
    exigir(f, ['traspaso'], 'La Ficha no está en la gestión de traspaso.');
    const tr = f.traspaso = f.traspaso || { estado: 'pendiente', historial: [] };
    const paso = (estado, detalle) => { tr.estado = estado; tr.historial.push({ estado, en: ahora(), por: u.nombre || u.usuario, detalle }); };
    if (b.accion === 'generar') {
      const db = o.db();
      const h = V.hashFicha(db, f);
      const codigo = h.slice(0, 12);
      const url = `${base}/api/verificar/ficha/${encodeURIComponent(f.numero)}?c=${codigo}`;
      const t = f.titular;
      const pdf = crearPdf({
        titulo: 'Formulario de traspaso · opción de cambio', subtitulo: `${o.empresa().nombre || ''} · Ficha ${f.numero}`,
        bloques: [
          { kv: [['Titular', `${t.nombre} ${t.apellido}`], ['CUIL', t.cuit], ['Obra social de origen', (f.laboral || {}).obraSocialActual || '—'], ['Empleador (CUIT)', (f.laboral || {}).cuitEmpleador || '—'], ['Modalidad', V.modalidadDe(f).nombre], ['Grupo familiar', V.personasDe(f).length]] },
          { p: 'El titular ejerce la opción de cambio ante la Superintendencia de Servicios de Salud por los medios que habilite. Este formulario acredita la Ficha aprobada por Auditoría: el QR permite verificar su validez y su firma.' },
          { qr: url, leyenda: `Verificación: escaneá el QR o entrá a ${url}. Código ${codigo}.` },
          { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni}` }
        ],
        pie: `Ficha ${f.numero} · hash ${h.slice(0, 16)}…`
      });
      const d = guardarGenerado(f, 'formulario_traspaso', `Formulario de traspaso ${f.numero}.pdf`, pdf);
      Object.assign(tr, { qr: url, codigo, formularioId: d.id, obraSocialOrigen: (f.laboral || {}).obraSocialActual || '' });
      paso('formulario', 'Formulario con QR generado');
    } else if (b.accion === 'presentado') {
      if (!String(b.numeroTramite || '').trim()) throw err(400, 'Indicá el número de trámite.');
      tr.numeroTramite = String(b.numeroTramite).slice(0, 60);
      paso('en_tramite', `Trámite ${tr.numeroTramite}`);
    } else if (b.accion === 'aprobado') {
      if (!tr.numeroTramite) throw err(400, 'Primero registrá el número de trámite.');
      tr.fechaEfectiva = /^\d{4}-\d{2}-\d{2}$/.test(b.fechaEfectiva || '') ? b.fechaEfectiva : hoyAR();
      paso('aprobado', `Efectivo desde ${tr.fechaEfectiva}`);
      f.estado = V.siguiente(f);
    } else if (b.accion === 'rechazado') {
      paso('rechazado', String(b.motivo || '').slice(0, 300));
      f.estado = 'observada';
      f.auditoria = Object.assign(f.auditoria || {}, { observacion: `Traspaso rechazado: ${String(b.motivo || '').slice(0, 300)}` });
    } else throw err(400, 'Acción de traspaso desconocida.');
    evento(f, u, 'Traspaso', tr.estado);
    o.guardar();
    return tr;
  }

  /* ---------- Aprobación definitiva: eventos → padrón, credenciales, comisión ---------- */
  const internos = {
    padron: (ev) => {
      const f = ficha(ev.payload.fichaId);
      if (f.afiliadoId && L('afiliados').some((a) => a.id === f.afiliadoId)) return { afiliadoId: f.afiliadoId, ya: true };
      const a = V.afiliadoDesde(o.db(), f, { nuevoId: o.uid, hoy: hoyAR() });
      L('afiliados').push(a);
      f.afiliadoId = a.id;
      return { afiliadoId: a.id, numero: a.numero };
    },
    credenciales: (ev) => {
      const f = ficha(ev.payload.fichaId);
      if (!f.afiliadoId) throw new Error('Falta el alta en el padrón.');
      const r = o.credenciales.emitir({ usuario: 'sistema', nombre: 'Aprobación de Ficha' }, [f.afiliadoId]);
      return { emitidas: r.emitidas };
    },
    contable: (ev) => {
      const f = ficha(ev.payload.fichaId);
      const ya = L('comisiones').find((c) => c.fichaId === f.id);
      if (ya) return { comisionId: ya.id, ya: true };
      const c = V.comisionDe(o.db(), f, { nuevoId: o.uid, hoy: hoyAR() });
      L('comisiones').push(c);
      f.comision = { id: c.id, monto: c.monto, estado: c.estado };
      return { comisionId: c.id, monto: c.monto };
    }
  };
  function aprobar(f, u) {
    exigir(f, ['por_aprobar'], 'La Ficha todavía no completó todas las fases.');
    if (bloqueadaPorListaNegra(f)) throw err(409, 'Hay datos de esta Ficha en la lista negra: no se puede aprobar.');
    const v = verificar(f);
    if (!v.valida) throw err(409, `La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ' (el documento cambió o una firma no verifica)'}.`);
    if (V.modalidadDe(f).traspaso && !(f.traspaso && f.traspaso.estado === 'aprobado')) throw err(409, 'Falta el traspaso aprobado.');
    f.estado = 'aprobada';
    f.aprobadaEn = ahora();
    f.aprobadaPor = yo(u);
    evento(f, u, 'Aprobación definitiva');
    const ev = o.eventos.emitir('ficha.aprobada', { fichaId: f.id, numero: f.numero, modalidad: f.modalidad, planId: f.planId, titular: { nombre: f.titular.nombre, apellido: f.titular.apellido, dni: f.titular.dni, cuit: f.titular.cuit }, capitas: V.personasDe(f).length, broker: f.broker, hashFicha: v.hashActual, aprobadaEn: f.aprobadaEn }, { internos: ['padron', 'credenciales', 'contable'], quien: u });
    f.triggers = { eventoId: ev.id, entregas: ev.entregas.map((x) => ({ destino: x.destino, estado: x.estado, resultado: x.resultado || null })) };
    o.guardar();
    return { ficha: f, evento: ev };
  }

  /* ---------- No aprobada: lista negra (permanente) ---------- */
  function noAprobar(f, u, b) {
    if (V.ESTADOS[f.estado].final || f.estado === 'borrador') throw err(409, 'Esta Ficha no se puede calificar ahora.');
    if (!(audita(u) || esMedico(u))) throw err(403, 'Solo Auditoría o el Médico Auditor califican una Ficha como No aprobada.');
    const motivo = String(b.motivo || '').trim();
    if (motivo.length < 10) throw err(400, 'Explicá el motivo (fraude o inconsistencia) con al menos 10 caracteres.');
    if (b.confirmar !== 'NO APROBAR') throw err(400, 'Para confirmar, escribí NO APROBAR.');
    const entradas = V.entradasListaNegra(o.db(), f, { motivo, por: yo(u), nuevoId: o.uid });
    L('listaNegra').push(...entradas);
    f.estado = 'no_aprobada';
    f.cerradaEn = ahora();
    f.auditoria = Object.assign(f.auditoria || {}, { motivoNoAprobada: motivo });
    evento(f, u, 'No aprobada', 'Lista negra');
    evento(f, u, 'Lista negra', `${entradas.length} identificadores: ${entradas.map((x) => `${x.tipo} ${x.valor}`).join(', ')} · ${motivo}`, true);
    o.guardar();
    o.registrar(u, 'Ficha no aprobada: lista negra', { coleccion: 'listaNegra', id: f.id, registro: `${f.numero} · ${entradas.length} identificadores` });
    return entradas;
  }

  /* ====================================================================
     Rutas con sesión: /api/fichas/…, /api/eventos/…
     ==================================================================== */
  async function api(req, res, url, ruta, user, base) {
    try { return await rutas(req, res, url, ruta, user, base); } catch (e) { if (!res.headersSent) return fail(res, e.status || 400, e.message); return undefined; }
  }
  async function rutas(req, res, url, ruta, user, base) {
    if (!veVentas(user)) throw err(403, 'Tu rol no tiene acceso a Ventas.');
    const metodo = req.method;
    // Eventos y webhooks
    if (ruta === 'eventos' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, { eventos: L('eventos').slice(-200).reverse() }); }
    const mEv = ruta.match(/^eventos\/([\w-]+)\/reintentar$/);
    if (mEv && metodo === 'POST') { if (user.rol !== 'admin') throw err(403, 'Solo Dirección reintenta eventos.'); return json(res, 200, { evento: await o.eventos.reintentar(mEv[1]) }); }
    // Lista negra: el broker solo sabe si se puede o no
    if (ruta === 'fichas/verificar' && metodo === 'POST') {
      const b = await readJsonBody(req, 16 * 1024);
      const bloq = V.enListaNegra(o.db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (b.dnis || []).map((d) => ({ dni: d })) }));
      return json(res, 200, { bloqueado: bloq.length > 0, mensaje: bloq.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' });
    }
    // Alta de la Ficha (borrador)
    if (ruta === 'fichas' && metodo === 'POST') {
      if (!(esBroker(user) || user.rol === 'admin')) throw err(403, 'Cargan Fichas los brokers y asesores.');
      if (o.limitado(`fichas:${user.id}`, 60, 3600e3)) throw err(429, 'Cargaste muchas Fichas seguidas.');
      const d = datosDe(await readJsonBody(req, 256 * 1024));
      if (bloqueadaPorListaNegra(d)) { o.registrar(user, 'intento de Ficha con datos en lista negra', { coleccion: 'listaNegra', registro: `CUIT ${d.titular.cuit}` }); throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.'); }
      const n = L('fichas').reduce((m, f) => Math.max(m, Number(String(f.numero).replace(/\D/g, '')) || 0), 0) + 1;
      const f = Object.assign({ id: o.uid('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', broker: yo(user), documentos: [], historial: [], historialInterno: [], creadoEn: ahora() }, d);
      evento(f, user, 'Ficha creada');
      L('fichas').push(f);
      o.guardar();
      return json(res, 201, { ficha: modelo.fichaParaBroker(f) });
    }
    const m = ruta.match(/^fichas\/([\w-]+)(?:\/(.+))?$/);
    if (!m) throw err(404, 'No encontrado.');
    const f = ficha(m[1]);
    if (!verFicha(user, f)) throw err(404, 'No existe esa Ficha.');
    const accion = m[2] || '';
    const vista = () => (esBroker(user) ? modelo.fichaParaBroker(f) : f);
    const cuerpo = () => readJsonBody(req, 64 * 1024);

    if (!accion && metodo === 'PUT') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Solo el broker que la cargó la edita.');
      exigir(f, ['borrador'], 'Una vez enviada a Auditoría, la Ficha no se puede editar.');
      const d = datosDe(await readJsonBody(req, 256 * 1024));
      if (bloqueadaPorListaNegra(d)) throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
      Object.assign(f, d, { actualizadoEn: ahora() });
      recalcular(f);
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (!accion && metodo === 'GET') return json(res, 200, { ficha: vista(), cotizacion: V.cotizar(o.db(), f), stepper: V.stepper(f) });

    // Documentos
    if (accion === 'documentos' && metodo === 'POST') {
      const tipo = url.searchParams.get('tipo');
      if (!V.TIPOS_DOC[tipo] || V.TIPOS_DOC[tipo].generado || /^evidencia/.test(tipo)) throw err(400, 'Tipo de documento inválido.');
      const interno = V.TIPOS_DOC[tipo].interno;
      if (esBroker(user)) {
        if (!propia(user, f)) throw err(403, 'No es tu Ficha.');
        if (interno) throw err(403, 'Ese documento lo sube Auditoría.');
        exigir(f, ['borrador', 'observada'], 'Solo se suben documentos mientras se carga o si Auditoría la observó.');
      } else if (!audita(user)) throw err(403, 'Solo Auditoría agrega documentos a una Ficha enviada.');
      else if (f.estado === 'traspaso' ? tipo !== 'comprobante_traspaso' : !['borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica'].includes(f.estado)) throw err(409, 'En esta fase no se agregan documentos: cambiarían lo que ya se firmó.');
      if (o.limitado(`fichas-doc:${user.id}`, 200, 3600e3)) throw err(429, 'Subiste muchos archivos seguidos.');
      const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().slice(0, 100);
      const multimedia = /^(audio|video)\//.test(mime);
      if (V.TIPOS_DOC[tipo].multimedia && !multimedia) throw err(400, 'Subí un audio o un video.');
      if (!multimedia && !/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(mime)) throw err(400, 'Subí un PDF o una foto (JPG, PNG, WEBP o HEIC).');
      const r = await recibirArchivo(req, multimedia ? 600 * MB : 25 * MB);
      const d = { id: r.id, tipo, nombre: String(url.searchParams.get('nombre') || tipo).replace(/[\\/\r\n"]/g, '_').slice(0, 160), mime, tamano: r.tamano, sha256: r.sha256, subidoPor: user.nombre || user.usuario, subidoEn: ahora(), interno: !!interno };
      f.documentos.push(d);
      evento(f, user, 'Documento subido', `${V.TIPOS_DOC[tipo].nombre}: ${d.nombre}`, !!interno);
      encolar(f, d);
      recalcular(f);
      o.guardar();
      return json(res, 201, { documento: d });
    }
    const md = accion.match(/^documentos\/([\w-]+)$/);
    if (md) {
      const d = (f.documentos || []).find((x) => x.id === md[1] && !x.eliminado);
      if (!d || (esBroker(user) && (d.interno || /^evidencia/.test(d.tipo)))) throw err(404, 'Documento no encontrado.');
      if (metodo === 'GET') { o.registrar(user, 'descarga de documento de Ficha', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.nombre}` }); return enviarArchivo(res, d, !!url.searchParams.get('descargar')); }
      if (metodo === 'DELETE') {
        if (!(propia(user, f) && f.estado === 'borrador') || d.generado) throw err(403, 'Solo se quitan documentos mientras la Ficha está en carga.');
        d.eliminado = true;
        recalcular(f);
        o.guardar();
        return json(res, 200, { ok: true });
      }
    }
    if (metodo !== 'POST' && accion !== 'verificar') throw err(405, 'Método no permitido.');

    // Envío a Auditoría (y reenvío después de una observación)
    if (accion === 'enviar') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Envía la Ficha el broker que la cargó.');
      exigir(f, ['borrador', 'observada']);
      const problemas = V.validarEnvio(o.db(), f);
      if (problemas.length) throw err(400, problemas[0], { problemas });
      if (f.estado === 'observada') { f.estado = f.estadoAntesDeObservar || 'en_auditoria'; evento(f, user, 'Reenviada con la documentación pedida'); }
      else {
        const a = V.asignar(o.db(), auditores(), ahora());
        Object.assign(f, { estado: 'enviada', enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, user, 'Enviada a Auditoría', `Turno ${V.TURNOS[a.turno]}${a.auditor ? ` · ${a.auditor.nombre}` : ''}`);
      }
      recalcular(f);
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (accion === 'verificar' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, verificar(f)); }
    if (esBroker(user)) throw err(403, 'Esta acción es de Auditoría.');
    const b = await cuerpo();

    if (accion === 'tomar') {
      if (!audita(user)) throw err(403, 'Solo Auditoría toma Fichas.');
      exigir(f, ['enviada', 'en_auditoria']);
      Object.assign(f, { estado: 'en_auditoria', asignadaA: { id: user.id, nombre: user.nombre || user.usuario }, tomadaEn: ahora() });
      evento(f, user, 'Tomada por Auditoría');
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'predictamen') { if (!audita(user)) throw err(403, 'Solo Auditoría.'); (f.documentos || []).filter((d) => ESQUEMAS[d.tipo] && !d.eliminado && d.estadoLectura !== 'leido').forEach((d) => encolar(f, d)); recalcular(f); o.guardar(); return json(res, 200, { preDictamen: f.preDictamen }); }
    if (accion === 'fase1') {
      if (!audita(user)) throw err(403, 'La auditoría documental es de Auditoría.');
      exigir(f, ['enviada', 'en_auditoria', 'auditoria_medica']);
      recalcular(f);
      const aud = f.auditoria = Object.assign(f.auditoria || {}, { checklist: b.checklist || (f.auditoria || {}).checklist || {}, auditora: yo(user) });
      if (b.resultado === 'medico') {
        f.estado = 'auditoria_medica';
        aud.requiereMedico = true;
        evento(f, user, 'Derivada al Médico Auditor', String(b.nota || '').slice(0, 300));
      } else if (b.resultado === 'observar') {
        if (!String(b.observacion || '').trim()) throw err(400, 'Escribí qué tiene que corregir o subir el broker.');
        aud.observacion = String(b.observacion).slice(0, 1000);
        f.estadoAntesDeObservar = f.estado === 'enviada' ? 'en_auditoria' : f.estado;
        f.estado = 'observada';
        evento(f, user, 'Observada', aud.observacion);
      } else if (b.resultado === 'aprobar') {
        if (V.faltantes(f).length) throw err(400, `Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`);
        if ((f.preDictamen.requiereMedico || aud.requiereMedico) && !aud.dictamenMedico) throw err(409, 'La DDJJ declara patologías: falta el dictamen del Médico Auditor.');
        if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw err(409, 'Hay datos en la lista negra.');
        aud.resultado = 'aprobada';
        aud.aprobadaEn = ahora();
        f.estado = V.siguiente(f);
        evento(f, user, 'Fase 1 aprobada', `Pasa a: ${V.ESTADOS[f.estado].nombre}`);
      } else throw err(400, 'Resultado inválido.');
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'dictamen-medico') {
      if (!esMedico(user)) throw err(403, 'El dictamen es del Médico Auditor.');
      exigir(f, ['auditoria_medica', 'en_auditoria', 'enviada']);
      if (!['apto', 'apto_preexistencias'].includes(b.resultado)) throw err(400, 'Dictamen inválido. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).');
      f.auditoria = Object.assign(f.auditoria || {}, { dictamenMedico: { resultado: b.resultado, notas: String(b.notas || '').slice(0, 1500), medico: yo(user), en: ahora() } });
      f.estado = 'en_auditoria';
      evento(f, user, 'Dictamen del Médico Auditor', b.resultado === 'apto' ? 'Apto' : 'Apto con preexistencias');
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'no-aprobar') return json(res, 200, { listaNegra: noAprobar(f, user, b), ficha: f });
    if (accion === 'desistir') {
      if (!audita(user)) throw err(403, 'Solo Auditoría.');
      if (V.ESTADOS[f.estado].final) throw err(409, 'La Ficha ya está cerrada.');
      f.estado = 'desistida';
      evento(f, user, 'Desistida', String(b.motivo || '').slice(0, 300));
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'telefonica') {
      if (!audita(user)) throw err(403, 'La auditoría telefónica es de Auditoría.');
      exigir(f, ['auditoria_telefonica']);
      const g = (f.documentos || []).find((d) => d.id === b.grabacionId && d.tipo === 'grabacion_auditoria' && !d.eliminado);
      if (!g) throw err(400, 'Subí la grabación de la llamada o videollamada.');
      const ck = b.checklist || {};
      const PREG = ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'];
      if (b.resultado === 'conforme' && !PREG.every((k) => ck[k] === true)) throw err(400, 'Para que sea conforme, tienen que estar todos los puntos del guion confirmados.');
      f.telefonica = { medio: b.medio === 'videollamada' ? 'videollamada' : 'telefono', fecha: /^\d{4}-\d{2}-\d{2}/.test(b.fecha || '') ? b.fecha : ahora(), duracionSeg: Number(b.duracionSeg) || null, checklist: PREG.reduce((a2, k) => Object.assign(a2, { [k]: ck[k] === true }), {}), resultado: b.resultado === 'conforme' ? 'conforme' : 'no_conforme', notas: String(b.notas || '').slice(0, 1500), grabacionId: g.id, grabacionSha256: g.sha256, auditora: yo(user), en: ahora() };
      if (f.telefonica.resultado === 'conforme') f.estado = V.siguiente(f);
      else { f.estadoAntesDeObservar = 'auditoria_telefonica'; f.estado = 'observada'; f.auditoria = Object.assign(f.auditoria || {}, { observacion: `Auditoría telefónica no conforme: ${f.telefonica.notas}` }); }
      evento(f, user, 'Auditoría telefónica', f.telefonica.resultado === 'conforme' ? `Conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'No conforme');
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'enviar-firma') { if (!audita(user)) throw err(403, 'Solo Auditoría envía a firma.'); return json(res, 200, await enviarAFirma(f, user, base)); }
    if (accion === 'firmar') return json(res, 200, { firma: firmarInterna(f, user, String(b.pin || '')), ficha: f });
    if (accion === 'reiniciar-firmas') {
      // Si el contenido cambió (la verificación lo muestra), las firmas se anulan y se vuelve a la primera etapa
      if (!(audita(user) || esMedico(user))) throw err(403, 'Solo Auditoría.');
      exigir(f, ['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar']);
      if (String(b.motivo || '').trim().length < 5) throw err(400, 'Explicá por qué se reinician las firmas.');
      L('firmasFicha').filter((x) => x.fichaId === f.id && x.estado !== 'anulada').forEach((x) => Object.assign(x, { estado: 'anulada', anuladaEn: ahora(), anuladaPor: yo(user) }));
      f.firmaAfiliado = null;
      f.estado = V.ESTADO_FIRMA[V.etapasFirma(f)[0]];
      evento(f, user, 'Firmas reiniciadas', String(b.motivo).slice(0, 300));
      o.guardar();
      return json(res, 200, { ficha: f });
    }
    if (accion === 'traspaso') { if (!audita(user)) throw err(403, 'Solo Auditoría gestiona el traspaso.'); return json(res, 200, { traspaso: traspaso(f, user, b, base), ficha: f }); }
    if (accion === 'aprobar') { if (!audita(user)) throw err(403, 'La aprobación definitiva es de Auditoría.'); const r = aprobar(f, user); return json(res, 200, { ficha: r.ficha, evento: r.evento }); }
    throw err(404, 'No encontrado.');
  }

  /* ====================================================================
     Rutas públicas: firma del afiliado y verificación del QR
     ==================================================================== */
  async function apiPublica(req, res, url, ruta) {
    const mf = ruta.match(/^firma-afiliado\/([\w-]{20,})(?:\/(codigo|firmar|pdf\/([\w-]+)))?$/);
    const mv = ruta.match(/^verificar\/ficha\/(FI-\d{6})$/);
    if (!mf && !mv) return false;
    try {
      if (mv) {
        const f = L('fichas').find((x) => x.numero === mv[1]);
        const c = String(url.searchParams.get('c') || '');
        const v = f ? verificar(f) : null;
        const ok = !!(f && c.length >= 12 && v.hashActual.startsWith(c) && v.valida);
        const ini = (s) => String(s || '').slice(0, 1).toUpperCase();
        const html = `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verificación de Ficha</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#111}h1{font-size:22px}.ok{color:#0a7a5a}.mal{color:#b3261e}code{font-size:13px;word-break:break-all}</style></head><body><h1 class="${ok ? 'ok' : 'mal'}">${ok ? 'Ficha válida' : 'No se pudo verificar'}</h1>${f ? `<p>Ficha <strong>${f.numero}</strong> · titular ${ini(f.titular.nombre)}. ${ini(f.titular.apellido)}. · ${V.modalidadDe(f).nombre}</p><p>${ok ? 'El documento no cambió desde que se firmó y la cadena de firmas (afiliado, auditora y Médico Auditor) verifica.' : 'El código no coincide o el documento cambió después de firmarse.'}</p><p>Huella: <code>${v.hashActual}</code></p>` : '<p>No existe una Ficha con ese número.</p>'}</body></html>`;
        res.writeHead(f ? 200 : 404, Object.assign({}, o.http.SECURITY_HEADERS || {}, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }));
        res.end(html);
        return true;
      }
      if (o.limitado(`firma-afiliado:${req.socket.remoteAddress}`, 120, 3600e3)) { fail(res, 429, 'Demasiados pedidos.'); return true; }
      const f = solicitudPorToken(mf[1]);
      if (!f) { fail(res, 410, 'El enlace venció o ya se usó. Pedí uno nuevo a tu asesor.'); return true; }
      const fa = f.firmaAfiliado;
      if (!mf[2] && req.method === 'GET') {
        if (fa.estado === 'enviada') { fa.estado = 'vista'; fa.vistaEn = ahora(); o.guardar(); }
        const cot = V.cotizar(o.db(), f);
        json(res, 200, { empresa: o.empresa().nombre || '', numero: f.numero, titular: `${f.titular.nombre} ${f.titular.apellido}`, modalidad: V.modalidadDe(f).nombre, plan: cot.plan, bolsillo: cot.bolsillo, capitas: cot.capitas, documentos: fa.documentos.map((id) => f.documentos.find((d) => d.id === id)).filter(Boolean).map((d) => ({ id: d.id, nombre: d.nombre, sha256: d.sha256 })), hashFicha: fa.hashFicha, vence: fa.vence, codigo: fa.otp ? { destino: fa.otp.destino } : null });
        return true;
      }
      if (mf[3] && req.method === 'GET') {
        if (!fa.documentos.includes(mf[3])) { fail(res, 404, 'Documento no encontrado.'); return true; }
        enviarArchivo(res, f.documentos.find((d) => d.id === mf[3]));
        return true;
      }
      if (req.method !== 'POST') { fail(res, 405, 'Método no permitido.'); return true; }
      if (mf[2] === 'codigo') {
        if (o.limitado(`firma-codigo:${f.id}`, 5, 15 * 60000)) { fail(res, 429, 'Pediste muchos códigos. Esperá unos minutos.'); return true; }
        json(res, 200, await enviarCodigo(f));
        return true;
      }
      const b = await readJsonBody(req, 4 * MB);
      const fr = firmarAfiliado(f, b, req);
      json(res, 200, { ok: true, firmadoEn: fr.firmadoEn, hashFicha: fr.hashDocumento, hashEvidencia: fr.hashEvidencia, huellaSello: fr.huella });
    } catch (e) { if (!res.headersSent) fail(res, e.status || 400, e.message); }
    return true;
  }

  return { api, apiPublica, internos, verificar, procesarLecturas, rutaArchivo, aprobar, noAprobar, _sello: () => SELLO_PUB };
}

module.exports = { crearFichas, ESQUEMAS };
