/* ==========================================================================
   Sistema de Gestión en Salud · Módulo Comercial: Fichas (servidor)
   ---------------------------------------------------------------------------
   «Middleware» del embudo: toda Ficha cambia SOLO por estas rutas, que aplican
   las reglas del núcleo (js/core/ventas.js):
   · Aislamiento por broker: un broker solo ve, edita y sube archivos a sus
     Fichas; nunca el pre-dictamen, las grabaciones ni la clave (404 si no es suya).
   · Máquina de estados: cada acción exige el estado que corresponde y el
     próximo lo decide ventas.siguiente() según la unidad y el plan. Cada
     cambio pasa por ventas.transicion(): queda en el registro de auditoría
     (quién, cuándo, de qué a qué) y dispara el aviso del bot en el chat
     privado del broker (o.avisar → chat.avisoFicha, por WebSocket).
   · Observada y Rechazada: motivo del catálogo (sin texto libre) + comentario
     opcional. Rechazada → lista negra del CUIT y de todo el grupo.
   · Firmas: afiliado (enlace + código + trazo + DDJJ Sí/No con aclaración,
     sellado por el sistema), auditora y Médico Auditor (Ed25519 con su PIN),
     o el override del Administrador Principal en lugar del médico.
   · Clave Fiscal de ARCA cifrada con AES-256-GCM; se destruye al enviar el QR.
   · Legajo inmutable: grabaciones, contratos, DDJJ y QR no se borran ni se
     sobrescriben (las versiones nuevas se suman; los archivos quedan 0400).
   · QR de ARCA: al cargarlo se envía al afiliado (WhatsApp y email) con el aviso
     de la Clave Fiscal solo si no hubo autogestión.
   · Aprobación: evento «ficha.aprobada» → padrón, credenciales y comisiones.
   · SLA: revisa cada 10 minutos las Fichas demoradas.
   Rutas: ver docs/modulo-comercial.md.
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
const fechaAR = (s) => { const d = String(s || hoyAR()).slice(0, 10); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; };
const fmt$ = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ---------- Esquemas de lectura con IA (Vision) por tipo de documento ---------- */
const S = (props) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
const str = (d) => ({ type: 'string', description: d });
const ESQUEMAS = {
  dni_frente: S({ dni: str('Número de documento tal como aparece'), apellido: str('Apellido/s'), nombre: str('Nombre/s'), sexo: str('Sexo: F, M o X'), nacionalidad: str('Nacionalidad'), nacimiento: str('Fecha de nacimiento tal como aparece'), vencimiento: str('Fecha de vencimiento tal como aparece o vacío'), ejemplar: str('Letra del ejemplar o vacío') }),
  dni_dorso: S({ cuil: str('CUIL que figura en el dorso, solo dígitos o con guiones'), domicilio: str('Domicilio'), lugar_nacimiento: str('Lugar de nacimiento o vacío') }),
  dni: S({ dni: str('Número de documento, solo dígitos'), apellido: str('Apellido/s'), nombre: str('Nombre/s'), nacimiento: str('Fecha de nacimiento AAAA-MM-DD o vacío') }),
  codem: S({ cuil: str('CUIL del titular'), nombre: str('Nombre del titular'), obra_social_codigo: str('RNOS'), obra_social_nombre: str('Obra social'), empleador_cuit: str('CUIT del empleador o vacío'), grupo_familiar: { type: 'array', items: S({ nombre: str(''), dni: str(''), cuil: str(''), parentesco: str('') }) } }),
  sabana: S({ cuil: str('CUIL del titular'), empleador_cuit: str('CUIT del último empleador'), periodos: { type: 'array', items: S({ periodo: str('AAAA-MM'), remuneracion: { type: 'number' }, aporte_os: { type: 'number', description: 'Aporte a obra social del período' }, contribucion_os: { type: 'number', description: 'Contribución patronal a obra social' } }) } }),
  cdil: S({ cuil: str(''), empleador_cuit: str(''), fecha_alta: str('AAAA-MM-DD o vacío'), situacion: str('Situación laboral informada') }),
  cert_negativa: S({ cuil: str(''), tiene_relacion_laboral: { type: 'boolean', description: 'true si figura relación laboral o beneficio' }, fecha_emision: str('AAAA-MM-DD o vacío') }),
  ddjj: S({ firmada: { type: 'boolean', description: 'true si tiene firma manuscrita o digital' }, patologias: { type: 'array', items: { type: 'string' }, description: 'Patologías, tratamientos o condiciones declaradas, en palabras simples' }, medicacion: str(''), internaciones: str('') })
};
ESQUEMAS.dni_familiar = ESQUEMAS.dni;
const INSTRUCCION = (tipo) => `Leé este documento argentino (${V.TIPOS_DOC[tipo].nombre}) de una solicitud de afiliación a una prepaga y devolvé los datos en el esquema. Copiá los números y las fechas tal cual aparecen (sin inventar). Si un dato no está o no se lee, dejalo vacío. Los montos van como números (sin $ ni puntos de miles).`;
/** Tipos que se reemplazan con una versión nueva (la anterior queda en el legajo, no vigente). Los demás se acumulan. */
const UNICOS = ['dni_frente', 'dni_dorso', 'dni', 'codem', 'sabana', 'cdil', 'cert_negativa', 'qr_arca'];

/**
 * @param {object} o { db, guardar, registrar, uid, limitado, dir, usuarios: () => users, mensajeria, whatsapp, agente, firmas, credenciales, eventos,
 *   empresa: () => {nombre,…}, avisar: (aviso) => void (bot del chat), http: { json, fail, readJsonBody, SECURITY_HEADERS } }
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

  /* ---------- Clave Fiscal de ARCA: AES-256-GCM ----------
     Clave maestra: SALUD_CLAVES_KEY (32 bytes en hex o base64) o un archivo generado con permisos 600.
     El texto cifrado queda atado a la Ficha (AAD «arca:<id>»): copiarlo a otra Ficha no sirve. */
  function claveMaestra() {
    const env = process.env.SALUD_CLAVES_KEY;
    if (env) {
      const b = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64');
      if (b.length !== 32) throw new Error('SALUD_CLAVES_KEY tiene que tener 32 bytes (64 caracteres hex o base64).');
      return b;
    }
    const F = path.join(DIR, 'claves-arca.key');
    if (!fs.existsSync(F)) fs.writeFileSync(F, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    return Buffer.from(fs.readFileSync(F, 'utf8').trim(), 'hex');
  }
  const MAESTRA = claveMaestra();
  const KID = sha(MAESTRA).slice(0, 8);
  function cifrar(texto, aad) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', MAESTRA, iv);
    c.setAAD(Buffer.from(aad));
    const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
    return { alg: 'AES-256-GCM', kid: KID, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), datos: datos.toString('base64') };
  }
  function descifrar(x, aad) {
    if (!x || x.alg !== 'AES-256-GCM') throw err(409, 'No hay una clave cifrada.');
    if (x.kid !== KID) throw err(409, 'La clave se cifró con otra clave maestra.');
    const d = crypto.createDecipheriv('aes-256-gcm', MAESTRA, Buffer.from(x.iv, 'base64'));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(Buffer.from(x.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(x.datos, 'base64')), d.final()]).toString('utf8');
  }

  /* ---------- Permisos ---------- */
  const rol = (u) => modelo.rolDe(u.rol) || {};
  const esBroker = (u) => !!rol(u).broker;
  const veVentas = (u) => modelo.puede(u.rol, 'ventas');
  const audita = (u) => modelo.firmaAuditoria(u.rol) || u.rol === 'admin';
  const esMedico = (u) => modelo.firmaMedica(u.rol);
  const esAdminPrincipal = (u) => modelo.firmaOverride(u.rol);
  const propia = (u, f) => !!(f.broker && f.broker.id === u.id);
  /** Aislamiento: el broker solo ve sus Fichas; el resto del equipo comercial e interno, todas. */
  const verFicha = (u, f) => f && (esBroker(u) ? propia(u, f) : veVentas(u));
  const yo = (u) => ({ id: u.id, nombre: u.nombre || u.usuario, usuario: u.usuario });
  const quien = (u) => (u ? { id: u.id, nombre: u.nombre || u.usuario, rol: u.rol } : null);
  const afiliado = (f) => ({ id: null, nombre: `${f.titular.nombre} ${f.titular.apellido}`, rol: 'afiliado' });
  const interna = (f) => modelo.sinClaveArca(f);
  const evento = (f, u, accion, detalle = '', interno = false) => { const e = { en: ahora(), por: u ? (u.nombre || u.usuario) : 'sistema', accion, detalle: String(detalle || '').slice(0, 500) }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  const exigir = (f, estados, msg) => { if (!estados.includes(f.estado)) throw err(409, msg || `La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`); };
  function bloqueadaPorListaNegra(f) { return V.enListaNegra(o.db(), V.identificadores(f)).length > 0; }

  /* ---------- Bot de avisos: cada cambio de estado llega al chat privado del broker ---------- */
  function avisar(aviso) {
    if (!aviso || !aviso.brokerId || typeof o.avisar !== 'function') return;
    try { o.avisar(aviso); } catch (e) { /* el chat nunca frena el embudo */ }
  }
  /** Único camino para cambiar el estado: registro de auditoría + reloj del SLA + aviso del bot. */
  function mover(f, nuevo, u, detalle = '') { const a = V.transicion(f, nuevo, u && u.rol === 'afiliado' ? u : quien(u), { detalle }); avisar(a); return a; }

  /* ---------- Datos que manda el broker ---------- */
  const limpiarPersona = (p = {}) => ({ id: String(p.id || '').slice(0, 40) || undefined, nombre: String(p.nombre || '').trim().slice(0, 80), apellido: String(p.apellido || '').trim().slice(0, 80), dni: V.dniNorm(p.dni), nacimiento: /^\d{4}-\d{2}-\d{2}$/.test(p.nacimiento || '') ? p.nacimiento : '', edad: p.edad === '' || p.edad == null ? '' : Math.max(0, Math.min(120, Math.round(Number(p.edad) || 0))), sexo: ['F', 'M', 'X'].includes(p.sexo) ? p.sexo : '', vinculo: V.VINCULOS.includes(p.vinculo) ? p.vinculo : undefined });
  function datosDe(b) {
    const t = limpiarPersona(b.titular);
    const bt = b.titular || {};
    Object.assign(t, { cuit: String(bt.cuit || '').replace(/\D/g, '').slice(0, 11), nacionalidad: String(bt.nacionalidad || '').trim().slice(0, 60), email: String(bt.email || '').trim().slice(0, 120), celular: String(bt.celular || '').trim().slice(0, 30), domicilio: String(bt.domicilio || '').trim().slice(0, 120), localidad: String(bt.localidad || '').trim().slice(0, 80) });
    delete t.vinculo; delete t.id;
    const familiares = (Array.isArray(b.familiares) ? b.familiares : []).slice(0, 12).map((x, i) => Object.assign(limpiarPersona(x), { id: String(x.id || `fam${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `fam${i + 1}`, vinculo: V.VINCULOS.includes(x.vinculo) ? x.vinculo : 'Otro' }));
    const lab = b.laboral || {};
    const unidad = V.UNIDADES[b.unidad] ? b.unidad : 'care';
    const modalidades = V.UNIDADES[unidad].modalidades;
    const ddjj = Object.assign(V.limpiarDdjj(b.ddjj, { titular: t, familiares }), { completada: !!(b.ddjj && b.ddjj.completada) });
    return {
      unidad, modalidad: modalidades.includes(b.modalidad) ? b.modalidad : modalidades[0], planId: String(b.planId || ''), titular: t, familiares,
      laboral: { cuitEmpleador: String(lab.cuitEmpleador || '').replace(/\D/g, '').slice(0, 11), razonSocialEmpleador: String(lab.razonSocialEmpleador || '').slice(0, 120), aportePerCapita: Math.max(0, Number(lab.aportePerCapita) || 0), obraSocialActual: String(lab.obraSocialActual || '').slice(0, 120) },
      ddjj, medioPago: String(b.medioPago || '').slice(0, 60), notasBroker: String(b.notasBroker || '').slice(0, 1000)
    };
  }
  /**
   * Clave Fiscal: si el afiliado hace la autogestión no se pide (ni se guarda) y no se manda el aviso de cambio de clave.
   * Si la gestiona la empresa, se guarda cifrada. Una clave vacía conserva la anterior.
   */
  function aplicarArca(f, a, u) {
    if (!V.usaArca(f)) { f.arca = null; return; }
    a = a || {};
    const prev = f.arca || {};
    const autogestion = !!a.autogestion;
    const arca = Object.assign({}, prev, { autogestion, avisarCambioClave: !autogestion, clave: null, tieneClave: false });
    if (!autogestion) {
      const nueva = typeof a.clave === 'string' && a.clave !== '' ? a.clave : null;
      if (nueva) {
        const p = V.validarClaveArca(nueva);
        if (p) throw err(400, p);
        Object.assign(arca, { clave: cifrar(nueva, `arca:${f.id}`), guardadaEn: ahora(), guardadaPor: yo(u) });
      } else if (prev.clave && !prev.autogestion) arca.clave = prev.clave;
      arca.tieneClave = !!arca.clave;
    } else { delete arca.guardadaEn; delete arca.guardadaPor; }
    f.arca = arca;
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
  /** Legajo inmutable: el archivo queda de solo lectura y el registro marcado como permanente. */
  const sellarArchivo = (d) => { if (V.esPermanente(d)) { d.permanente = true; try { fs.chmodSync(rutaArchivo(d.id), 0o400); } catch (e) { /* sin permisos POSIX */ } } };
  /** Una versión nueva de un documento único deja la anterior en el legajo (no vigente); nunca la borra. */
  function reemplazar(f, tipo, nuevo) { (f.documentos || []).forEach((d) => { if (d !== nuevo && d.tipo === tipo && V.vigente(d)) Object.assign(d, { vigente: false, reemplazadoPor: nuevo.id, reemplazadoEn: ahora() }); }); }
  function guardarGenerado(f, tipo, nombre, buf, mime = 'application/pdf') {
    const id = o.uid('fdo');
    fs.writeFileSync(rutaArchivo(id), buf, { mode: 0o600 });
    const d = { id, tipo, nombre, mime, tamano: buf.length, sha256: sha(buf), subidoPor: 'sistema', subidoEn: ahora(), generado: true };
    f.documentos.push(d);
    if (!/^evidencia/.test(tipo)) reemplazar(f, tipo, d);
    sellarArchivo(d);
    return d;
  }
  function enviarArchivo(res, d, descargar = false) {
    const ruta = rutaArchivo(d.id);
    if (!fs.existsSync(ruta)) return fail(res, 404, 'Archivo no encontrado.');
    res.writeHead(200, Object.assign({}, o.http.SECURITY_HEADERS || {}, { 'Content-Type': d.mime || 'application/octet-stream', 'Content-Length': fs.statSync(ruta).size, 'Content-Disposition': `${descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(d.nombre)}`, 'Cache-Control': 'private, no-store' }));
    fs.createReadStream(ruta).pipe(res);
    return undefined;
  }

  /* ---------- Pre-dictamen interno y cruce del DNI (Vision + reglas) ---------- */
  const recalcular = (f) => V.recalcular(o.db(), f, hoyAR());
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
        if (!d || !V.vigente(d)) continue;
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

  /* ---------- Contrato (plantilla por unidad y plan) y DDJJ pre-completada ---------- */
  function ddjjBloques(f, dj, { firmada = false } = {}) {
    const out = [{ p: 'Declaro bajo juramento que los datos de salud de mi grupo familiar son completos y verdaderos. Sé que el falseamiento de esta declaración es causa de rescisión del contrato (Ley 26.682).' }];
    V.personasDe(f).forEach((p) => {
      const r = (((dj || {}).personas || {})[p.clave] || {}).respuestas || {};
      out.push({ h: `${p.vinculo}: ${[p.nombre, p.apellido].filter(Boolean).join(' ')} · DNI ${p.dni}` }, { kv: V.PREGUNTAS_DDJJ.map((q) => [q.texto, r[q.id] ? (r[q.id].si ? `Sí: ${r[q.id].detalle || ''}` : 'No') : 'Sin responder']) });
    });
    out.push({ h: 'Otras declaraciones / Observaciones' }, { p: firmada ? (dj.observaciones || '') : '(La completa el afiliado al firmar: es obligatoria.)' });
    return out;
  }
  function pdfsAfiliado(f) {
    const db = o.db();
    const emp = o.empresa();
    const cot = V.cotizar(db, f);
    const m = V.modalidadDe(f);
    const pl = V.plantillaContrato(f, db);
    const h = V.hashFicha(db, f);
    const t = f.titular;
    const marca = V.unidadDe(f).nombre;
    const pie = `${marca} · Ficha ${f.numero} · hash ${h.slice(0, 16)}…`;
    const grupo = V.personasDe(f).map((p) => `${p.vinculo}: ${[p.nombre, p.apellido].filter(Boolean).join(' ')} · DNI ${p.dni}${p.edad !== '' && p.edad != null ? ` · ${p.edad} años` : ''}`);
    const contrato = crearPdf({
      titulo: pl ? pl.titulo : `Contrato · ${m.corto}`,
      subtitulo: `${marca}${emp.nombre && emp.nombre !== marca ? ` (${emp.nombre})` : ''} · Ficha ${f.numero} · ${fechaAR()} · ${t.nombre} ${t.apellido} · DNI ${t.dni} · CUIT ${V.formatoCuit(t.cuit)}`,
      bloques: [
        { h: '1. Partes y objeto' }, { p: `Entre ${marca} (en adelante, la Entidad), inscripta en el ${pl ? pl.registro : m.registro}, y ${t.nombre} ${t.apellido}, DNI ${t.dni} (en adelante, el Afiliado titular), se celebra este contrato del plan ${m.nombre}, que cubre al grupo familiar detallado.` },
        { kv: [['Unidad de negocio', marca], ['Plan', cot.plan], ['Modalidad', m.nombre], ['Registro', m.registro], ['Cápitas', cot.capitas], ['Valor del plan', fmt$(cot.precio)], ['Aportes derivados', m.aportes ? fmt$(cot.aportes) : 'No corresponde'], ['Cuota de bolsillo', fmt$(cot.bolsillo)]] },
        { h: '2. Grupo familiar' }, { lista: grupo },
        { h: '3. Condiciones' }, { lista: (pl || {}).clausulas || [] },
        { h: '4. Firma' }, { p: `Fecha: ${fechaAR()}. Huella SHA-256 del contenido de la Ficha: ${h}` }, { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni} · Aclaración` }
      ],
      pie
    });
    const ddjj = crearPdf({ titulo: 'Declaración jurada de salud', subtitulo: `${marca} · Ficha ${f.numero} · ${fechaAR()} · Titular ${t.nombre} ${t.apellido} · DNI ${t.dni}`, bloques: ddjjBloques(f, f.ddjj).concat([{ p: `Huella SHA-256 del contenido de la Ficha: ${h}` }, { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni} · Aclaración` }]), pie });
    return { contrato, ddjj, hash: h };
  }

  /* ---------- Firma del afiliado: enlace, código, DDJJ, trazo y evidencia ---------- */
  const tokenHash = (t) => sha(`firma:${t}`);
  function solicitudPorToken(token) {
    const th = tokenHash(String(token || ''));
    const f = L('fichas').find((x) => x.firmaAfiliado && x.firmaAfiliado.tokenHash === th);
    if (!f || f.estado !== 'firma_afiliado') return null;
    if (Date.parse(f.firmaAfiliado.vence) < Date.now()) return null;
    return f;
  }
  // Un canal cuenta solo si salió de verdad (sin configurar, los módulos responden «consola»)
  const salio = (r) => r && r.modo && r.modo !== 'consola';
  const celular = (t) => (o.mensajeria.normalizarCelular ? o.mensajeria.normalizarCelular(t.celular) : t.celular);
  async function mandar(f, u, { plantilla, parametros, asunto, texto }) {
    const t = f.titular;
    const canales = [];
    if (t.celular && o.whatsapp) { try { if (salio(await o.whatsapp.enviarPlantilla(celular(t), { plantilla, parametros }, texto))) canales.push('whatsapp'); } catch (e) { evento(f, u, 'WhatsApp no enviado', e.message, true); } }
    if (t.email && o.mensajeria) { try { if (salio(await o.mensajeria.enviarEmail(t.email, { asunto, texto }))) canales.push('email'); } catch (e) { evento(f, u, 'Email no enviado', e.message, true); } }
    return canales;
  }
  async function enviarAFirma(f, u, base) {
    exigir(f, ['firma_afiliado'], 'La Ficha no está esperando la firma del afiliado.');
    const pdfs = pdfsAfiliado(f);
    const dc = guardarGenerado(f, 'contrato', `Contrato ${f.numero}.pdf`, pdfs.contrato);
    const dd = guardarGenerado(f, 'ddjj_firmada', `DDJJ de salud ${f.numero} (para firmar).pdf`, pdfs.ddjj);
    const token = crypto.randomBytes(24).toString('base64url');
    f.firmaAfiliado = { tokenHash: tokenHash(token), vence: new Date(Date.now() + 72 * 3600000).toISOString(), enviadoEn: ahora(), enviadoPor: yo(u), documentos: [dc.id, dd.id], hashFicha: pdfs.hash, estado: 'enviada', canales: [], otp: null };
    const link = `${base}/firma.html#${token}`;
    const t = f.titular;
    const texto = `Hola, ${t.nombre}. Para terminar tu alta en ${V.unidadDe(f).nombre}, revisá tu contrato, completá y firmá tu declaración jurada de salud: ${link} (el enlace vence en 72 horas).`;
    f.firmaAfiliado.canales = await mandar(f, u, { plantilla: 'firma_ficha', parametros: [t.nombre, link], asunto: `Firmá tu alta · Ficha ${f.numero}`, texto });
    evento(f, u, 'Contrato y DDJJ enviados al afiliado', f.firmaAfiliado.canales.join(' y ') || 'enlace generado');
    o.guardar();
    return { link, canales: f.firmaAfiliado.canales, documentos: [dc, dd] };
  }
  async function enviarCodigo(f) {
    const t = f.titular;
    const canal = t.celular ? 'sms' : 'email';
    const destino = canal === 'sms' ? celular(t) : t.email;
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
    const aclaracion = String(b.aclaracion || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (aclaracion.length < 5) throw err(400, 'Escribí tu nombre y apellido como aclaración de la firma.');
    // La DDJJ que firma el afiliado: puede corregir lo que cargó el broker; el campo final es obligatorio
    const dj = Object.assign(V.limpiarDdjj(b.ddjj || {}, f), { aclaracion });
    const est = V.estadoDdjj(f, { exigirObservaciones: true, d: dj });
    if (!est.completa) throw err(400, est.faltan[0], { problemas: est.faltan });
    const tr = b.trazo || {};
    const puntos = Array.isArray(tr.puntos) ? tr.puntos.slice(0, 5000).map((p) => (Array.isArray(p) ? p.slice(0, 4).map(Number) : [])).filter((p) => p.length >= 3 && p.every(Number.isFinite)) : [];
    if (puntos.length < 20) throw err(400, 'Dibujá tu firma en el recuadro.');
    // Lo que se le mandó a firmar no cambió (se controla ANTES de sumar su DDJJ)
    if (V.hashFicha(o.db(), f) !== f.firmaAfiliado.hashFicha) throw err(409, 'La Ficha cambió desde que se envió a firmar. Auditoría tiene que reenviarla.');
    f.ddjj.afiliado = Object.assign(dj, { firmadaEn: ahora() });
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
      aclaracion,
      ddjjSha256: sha(JSON.stringify(f.ddjj.afiliado)),
      documentos: docs,
      acepto: 'Leí y acepto el contrato y la declaración jurada de salud.',
      servidorEn: ahora()
    };
    const e = V.eslabon(o.db(), f, 'afiliado', { evidencia });
    const t = f.titular;
    const fr = Object.assign(e, { id: o.uid('ffi'), algoritmo: 'Ed25519', valor: crypto.sign(null, Buffer.from(e.texto), SELLO).toString('base64'), publicaPem: SELLO_PUB, huella: huella(SELLO_PUB), firmante: { tipo: 'afiliado', nombre: `${t.nombre} ${t.apellido}`, dni: t.dni, aclaracion }, selladoPor: 'sistema', estado: 'valida' });
    fr.hashEslabon = V.hashEslabon(fr);
    L('firmasFicha').push(fr);
    // La DDJJ firmada (con sus respuestas, el campo final y la huella del sello) queda en el legajo
    const pdf = crearPdf({ titulo: 'Declaración jurada de salud · firmada', subtitulo: `${V.unidadDe(f).nombre} · Ficha ${f.numero} · ${fechaAR()}`, bloques: ddjjBloques(f, f.ddjj.afiliado, { firmada: true }).concat([{ kv: [['Firmó', `${t.nombre} ${t.apellido} · DNI ${t.dni}`], ['Aclaración', aclaracion], ['Fecha y hora', fr.firmadoEn], ['IP', evidencia.ip], ['Dispositivo', evidencia.dispositivo.plataforma || evidencia.userAgent.slice(0, 60)], ['Hash del documento', fr.hashDocumento], ['Hash de la evidencia', fr.hashEvidencia], ['Hash del eslabón', fr.hashEslabon]] }]), pie: `Ficha ${f.numero} · sello ${fr.huella}` });
    guardarGenerado(f, 'ddjj_firmada', `DDJJ de salud ${f.numero} (firmada).pdf`, pdf);
    Object.assign(f.firmaAfiliado, { estado: 'firmada', firmadaEn: ahora(), otp: null, tokenHash: null, hashEslabon: fr.hashEslabon });
    const dif = V.diferenciasDdjj(f);
    if (dif.length) evento(f, null, 'El afiliado cambió la DDJJ al firmar', dif.join('; '), true);
    evento(f, null, 'Firmó el afiliado', `código por ${otp.canal}, trazo de ${puntos.length} puntos${dSelfie ? ', selfie' : ''}`);
    recalcular(f);
    mover(f, V.siguiente(f), afiliado(f), 'Firmó el afiliado (contrato y DDJJ)');
    o.guardar();
    return fr;
  }

  /* ---------- Sello de la auditora y aprobación del Médico Auditor (clave personal con PIN) ---------- */
  function firmaPersonal(f, u, pin, etapa, evidencia, firmante) {
    const e = V.eslabon(o.db(), f, etapa, { evidencia });
    const s = o.firmas.firmarTexto(u, pin, e.texto);
    const fr = Object.assign(e, { id: o.uid('ffi'), algoritmo: s.algoritmo, valor: s.valor, publicaPem: s.publicaPem, huella: s.huella, firmante: Object.assign({ tipo: etapa, nombre: s.nombre || u.nombre || u.usuario, usuario: u.usuario, userId: u.id, matricula: s.matricula || '' }, firmante || {}), estado: 'valida' });
    fr.hashEslabon = V.hashEslabon(fr);
    L('firmasFicha').push(fr);
    return fr;
  }
  function firmarInterna(f, u, b) {
    const etapa = f.estado === 'firma_auditora' ? 'auditora' : f.estado === 'firma_medico' ? 'medico' : null;
    if (!etapa) throw err(409, 'La Ficha no está esperando un sello de Auditoría Médica.');
    if (etapa === 'auditora' && !modelo.firmaAuditoria(u.rol)) throw err(403, 'Este sello corresponde a una auditora de Fichas.');
    if (etapa === 'medico' && !esMedico(u)) throw err(403, 'Esta aprobación corresponde al Médico Auditor (o al override del Administrador Principal).');
    let evidencia;
    if (etapa === 'medico') {
      if (!['apto', 'apto_preexistencias'].includes(b.dictamen)) throw err(400, 'Elegí el dictamen: apto o apto con preexistencias. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).');
      evidencia = { dictamen: b.dictamen, notas: String(b.notas || '').slice(0, 1500) };
    } else evidencia = { revision: String(b.nota || '').slice(0, 500) || 'Papeles y llamada revisados', llamada: f.telefonica ? f.telefonica.resultado : 'no corresponde' };
    const fr = firmaPersonal(f, u, String(b.pin || ''), etapa, evidencia, etapa === 'medico' ? { cargo: 'Médico Auditor' } : { cargo: 'Auditora' });
    if (etapa === 'medico') f.medico = Object.assign({}, evidencia, { en: fr.firmadoEn, por: yo(u), hash: fr.hashEslabon });
    const accion = etapa === 'medico' ? 'Aprobación del Médico Auditor (hash)' : 'Sello de la auditora (hash)';
    evento(f, u, accion, `huella ${fr.huella}`);
    mover(f, V.siguiente(f), u, accion);
    o.guardar();
    return fr;
  }
  /** Override gerencial: el Administrador Principal aprueba en lugar del Médico Auditor, con su firma y un hash a su nombre. */
  function override(f, u, b) {
    if (!esAdminPrincipal(u)) throw err(403, 'El override lo hace solo el Administrador Principal.');
    const m = V.validarOverride(f, quien(u), { motivoId: b.motivoId });
    const comentario = String(b.comentario || '').trim().slice(0, 500);
    const nombre = u.nombre || u.usuario;
    const evidencia = { motivo: { id: m.id, texto: m.texto }, comentario, reemplaza: 'medico', firmante: nombre, cargo: 'Administrador Principal' };
    const fr = firmaPersonal(f, u, String(b.pin || ''), 'override', evidencia, { tipo: 'override', cargo: 'Administrador Principal' });
    f.override = { motivo: evidencia.motivo, comentario, en: fr.firmadoEn, por: yo(u), hash: fr.hashEslabon, huella: fr.huella };
    evento(f, u, 'Override gerencial: aprobó el Administrador Principal (hash)', `${m.texto}${comentario ? ` · ${comentario}` : ''}`);
    o.registrar(u, 'override gerencial de Ficha', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${m.texto} · hash ${fr.hashEslabon.slice(0, 16)}` });
    mover(f, V.siguiente(f), u, 'Override gerencial en lugar del Médico Auditor');
    o.guardar();
    return fr;
  }
  const verificar = (f) => V.verificarCadena(o.db(), f, verificarFirma);

  /* ---------- Estado 4: QR de ARCA (envío condicional del aviso de Clave Fiscal) ---------- */
  const qrHash = (t) => sha(`qr-arca:${t}`);
  async function enviarQr(f, u, d, base) {
    const token = crypto.randomBytes(24).toString('base64url');
    const link = `${base}/api/qr-arca/${token}`;
    const msj = V.mensajeQrArca(f, { link, empresa: V.unidadDe(f).nombre });
    const canales = await mandar(f, u, { plantilla: msj.conAvisoClave ? 'qr_arca_clave' : 'qr_arca', parametros: [f.titular.nombre, link], asunto: msj.asunto, texto: msj.texto });
    f.arca = Object.assign(f.arca || { autogestion: false }, { qr: { docId: d.id, sha256: d.sha256, tokenHash: qrHash(token), vence: new Date(Date.now() + 30 * 86400000).toISOString(), subidoEn: d.subidoEn, enviadoEn: ahora(), enviadoPor: yo(u), canales, conAvisoClave: msj.conAvisoClave } });
    // Seguridad: terminada la gestión en ARCA, la Clave Fiscal cifrada se destruye
    if (f.arca.clave) { f.arca.clave = null; f.arca.tieneClave = false; f.arca.purgadaEn = ahora(); evento(f, u, 'Clave Fiscal destruida', 'Gestión en ARCA terminada', true); }
    evento(f, u, 'QR de ARCA enviado al afiliado', `${canales.join(' y ') || 'enlace generado'}${msj.conAvisoClave ? ' · con el aviso para cambiar la Clave Fiscal' : ' · autogestión: sin aviso de Clave Fiscal'}`);
    mover(f, 'por_aprobar', u, `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
    return { link, canales, conAvisoClave: msj.conAvisoClave };
  }

  /* ---------- Formulario de traspaso (seguimiento del trámite; opcional) ---------- */
  function traspaso(f, u, b, base) {
    exigir(f, ['traspaso'], 'La Ficha no está en la gestión de ARCA.');
    const tr = f.traspaso = f.traspaso || { estado: 'pendiente', historial: [] };
    const paso = (estado, detalle) => { tr.estado = estado; tr.historial.push({ estado, en: ahora(), por: u.nombre || u.usuario, detalle }); };
    if (b.accion === 'generar') {
      const db = o.db();
      const h = V.hashFicha(db, f);
      const codigo = h.slice(0, 12);
      const url = `${base}/api/verificar/ficha/${encodeURIComponent(f.numero)}?c=${codigo}`;
      const t = f.titular;
      const pdf = crearPdf({
        titulo: 'Formulario de traspaso · opción de cambio', subtitulo: `${V.unidadDe(f).nombre} · Ficha ${f.numero}`,
        bloques: [
          { kv: [['Titular', `${t.nombre} ${t.apellido}`], ['CUIL', V.formatoCuit(t.cuit)], ['Obra social de origen', (f.laboral || {}).obraSocialActual || '—'], ['Empleador (CUIT)', (f.laboral || {}).cuitEmpleador || '—'], ['Plan', V.planCorto(f)], ['Grupo familiar', V.personasDe(f).length]] },
          { p: 'El titular ejerce la opción de cambio ante ARCA y la Superintendencia de Servicios de Salud. Este formulario acredita la Ficha aprobada por Auditoría: el QR permite verificar su validez y su firma.' },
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
    } else if (b.accion === 'rechazado') {
      paso('rechazado', String(b.comentario || '').slice(0, 300));
      const m = V.motivoPorCodigo(o.db(), 'traspaso_rechazado');
      avisar(V.observar(o.db(), f, quien(u), { motivo: m, comentario: b.comentario }));
    } else throw err(400, 'Acción de traspaso desconocida.');
    evento(f, u, 'Traspaso', tr.estado);
    o.guardar();
    return tr;
  }

  /* ---------- Cierre definitivo: eventos → padrón, credenciales, comisiones ---------- */
  const comisiones = (ev) => {
    const f = ficha(ev.payload.fichaId);
    const ya = L('comisiones').find((c) => c.fichaId === f.id);
    if (ya) return { comisionId: ya.id, ya: true };
    const c = V.comisionDe(o.db(), f, { nuevoId: o.uid, hoy: hoyAR() });
    L('comisiones').push(c);
    f.comision = { id: c.id, monto: c.monto, estado: c.estado };
    return { comisionId: c.id, monto: c.monto };
  };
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
    comisiones,
    contable: comisiones // nombre anterior (eventos viejos)
  };
  function aprobar(f, u) {
    exigir(f, ['por_aprobar'], 'La Ficha todavía no completó todas las etapas.');
    if (bloqueadaPorListaNegra(f)) throw err(409, 'Hay datos de esta Ficha en la lista negra: no se puede aprobar.');
    const v = verificar(f);
    if (!v.valida) throw err(409, `La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ' (el documento cambió o una firma no verifica)'}.`);
    if (V.modalidadDe(f).traspaso && !(f.arca && f.arca.qr && f.arca.qr.enviadoEn)) throw err(409, 'Falta cargar y enviar el QR de ARCA.');
    mover(f, 'aprobada', u, 'Cierre definitivo');
    f.aprobadaEn = ahora();
    f.aprobadaPor = yo(u);
    evento(f, u, 'Cierre definitivo', 'Alta en el padrón, credenciales y comisión');
    const ev = o.eventos.emitir('ficha.aprobada', { fichaId: f.id, numero: f.numero, unidad: f.unidad || 'care', modalidad: f.modalidad, planId: f.planId, titular: { nombre: f.titular.nombre, apellido: f.titular.apellido, dni: f.titular.dni, cuit: f.titular.cuit }, capitas: V.personasDe(f).length, broker: f.broker, hashFicha: v.hashActual, override: v.override, aprobadaEn: f.aprobadaEn }, { internos: ['padron', 'credenciales', 'comisiones'], quien: u });
    f.triggers = { eventoId: ev.id, entregas: ev.entregas.map((x) => ({ destino: x.destino, estado: x.estado, resultado: x.resultado || null })) };
    o.guardar();
    return { ficha: f, evento: ev };
  }

  /* ---------- Rechazada (rojo): motivo del catálogo y lista negra permanente ---------- */
  function rechazar(f, u, b) {
    if (!(audita(u) || esMedico(u))) throw err(403, 'Solo Auditoría o el Médico Auditor rechazan una Ficha.');
    if (!['RECHAZAR', 'NO APROBAR'].includes(b.confirmar)) throw err(400, 'Para confirmar, escribí RECHAZAR.');
    const r = V.rechazar(o.db(), f, quien(u), { motivoId: b.motivoId, comentario: b.comentario, nuevoId: o.uid });
    L('listaNegra').push(...r.entradas);
    avisar(r.aviso);
    evento(f, u, 'Rechazada', f.rechazo.motivo);
    evento(f, u, 'Lista negra', `${r.entradas.length} identificadores: ${r.entradas.map((x) => `${x.tipo} ${x.valor}`).join(', ')}`, true);
    o.guardar();
    o.registrar(u, 'Ficha rechazada: lista negra', { coleccion: 'listaNegra', id: f.id, registro: `${f.numero} · ${f.rechazo.motivo} · ${r.entradas.length} identificadores` });
    return r.entradas;
  }

  /* ---------- SLA: Fichas demoradas ---------- */
  function revisarSla() {
    const db = o.db();
    let n = 0;
    L('fichas').forEach((f) => {
      const s = V.sla(f, { db });
      if (s && s.vencida && !f.slaAlertadaEn) {
        f.slaAlertadaEn = ahora();
        evento(f, null, 'SLA vencido', `${V.ESTADOS[f.estado].nombre}: más de ${s.horas} h · responsable: ${s.responsable}`, true);
        n += 1;
      }
    });
    if (n) { o.guardar(); o.registrar(null, 'Fichas demoradas', { coleccion: 'fichas', registro: `${n} con el SLA vencido` }); }
    return n;
  }
  const timerSla = setInterval(() => { try { revisarSla(); } catch (e) { /* reintenta en la próxima vuelta */ } }, 10 * 60000);
  if (timerSla.unref) timerSla.unref();

  /* ---------- Catálogo de motivos (solo el Administrador Principal lo edita) ---------- */
  function materializarMotivos() {
    const lista = L('motivosFicha');
    if (!lista.length) V.MOTIVOS_BASE.forEach((m, i) => lista.push(Object.assign({ activo: true, orden: i, creadoEn: ahora(), creadoPor: 'sistema' }, m)));
    return lista;
  }
  async function rutasMotivos(req, res, ruta, user) {
    if (esBroker(user)) throw err(403, 'Sin acceso.');
    if (req.method === 'GET' && ruta === 'fichas/motivos') return json(res, 200, { motivos: V.motivos(o.db(), null, { todos: true }), override: V.MOTIVOS_OVERRIDE });
    if (!esAdminPrincipal(user)) throw err(403, 'El catálogo de motivos lo edita solo el Administrador Principal.');
    const b = await readJsonBody(req, 8 * 1024);
    const lista = materializarMotivos();
    if (req.method === 'POST' && ruta === 'fichas/motivos') {
      const v = V.validarMotivo(b, o.db(), null);
      const m = Object.assign({ id: o.uid('mot') }, v, { creadoEn: ahora(), creadoPor: yo(user) });
      lista.push(m);
      o.registrar(user, 'alta de motivo de Ficha', { coleccion: 'motivosFicha', id: m.id, registro: `${m.tipo} · ${m.texto}` });
      o.guardar();
      return json(res, 201, { motivo: m });
    }
    const mm = ruta.match(/^fichas\/motivos\/([\w-]+)$/);
    if (mm && req.method === 'PUT') {
      const m = lista.find((x) => x.id === mm[1]);
      if (!m) throw err(404, 'No existe ese motivo.');
      const v = V.validarMotivo(Object.assign({ texto: m.texto, activo: m.activo, orden: m.orden }, b), o.db(), m);
      Object.assign(m, v, { actualizadoEn: ahora(), actualizadoPor: yo(user) });
      o.registrar(user, 'cambio de motivo de Ficha', { coleccion: 'motivosFicha', id: m.id, registro: `${m.tipo} · ${m.texto}${m.activo ? '' : ' (desactivado)'}` });
      o.guardar();
      return json(res, 200, { motivo: m });
    }
    throw err(405, 'Los motivos no se borran: se desactivan.');
  }

  /* ====================================================================
     Rutas con sesión: /api/fichas/…, /api/eventos/…
     ==================================================================== */
  async function api(req, res, url, ruta, user, base) {
    try { return await rutas(req, res, url, ruta, user, base); } catch (e) { if (!res.headersSent) return fail(res, e.status || 400, e.message, e.problemas ? { problemas: e.problemas } : undefined); return undefined; }
  }
  async function rutas(req, res, url, ruta, user, base) {
    if (!veVentas(user)) throw err(403, 'Tu rol no tiene acceso al Módulo Comercial.');
    const metodo = req.method;
    // Eventos y webhooks
    if (ruta === 'eventos' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, { eventos: L('eventos').slice(-200).reverse() }); }
    const mEv = ruta.match(/^eventos\/([\w-]+)\/reintentar$/);
    if (mEv && metodo === 'POST') { if (user.rol !== 'admin') throw err(403, 'Solo Dirección reintenta eventos.'); return json(res, 200, { evento: await o.eventos.reintentar(mEv[1]) }); }
    if (ruta === 'fichas/motivos' || ruta.startsWith('fichas/motivos/')) return rutasMotivos(req, res, ruta, user);
    if (ruta === 'fichas/sla' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, { demoradas: V.demoradas(o.db()).map((f) => ({ id: f.id, numero: f.numero, estado: f.estado, sla: V.sla(f, { db: o.db() }) })) }); }
    // Lista negra: el broker solo sabe si se puede o no
    if (ruta === 'fichas/verificar' && metodo === 'POST') {
      const b = await readJsonBody(req, 16 * 1024);
      const bloq = V.enListaNegra(o.db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (b.dnis || []).map((d) => ({ dni: d })) }));
      return json(res, 200, { bloqueado: bloq.length > 0, mensaje: bloq.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' });
    }
    // Alta de la Ficha (borrador)
    if (ruta === 'fichas' && metodo === 'POST') {
      if (!(esBroker(user) || user.rol === 'admin')) throw err(403, 'Cargan Fichas los brokers.');
      if (o.limitado(`fichas:${user.id}`, 60, 3600e3)) throw err(429, 'Cargaste muchas Fichas seguidas.');
      const b = await readJsonBody(req, 256 * 1024);
      const d = datosDe(b);
      if (bloqueadaPorListaNegra(d)) { o.registrar(user, 'intento de Ficha con datos en lista negra', { coleccion: 'listaNegra', registro: `CUIT ${d.titular.cuit}` }); throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.'); }
      const n = L('fichas').reduce((m, f) => Math.max(m, Number(String(f.numero).replace(/\D/g, '')) || 0), 0) + 1;
      const f = Object.assign({ id: o.uid('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', broker: yo(user), documentos: [], historial: [], historialInterno: [], transiciones: [], creadoEn: ahora(), estadoDesde: ahora() }, d);
      aplicarArca(f, b.arca, user);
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
    const vista = () => (esBroker(user) ? modelo.fichaParaBroker(f) : interna(f));
    const cuerpo = () => readJsonBody(req, 64 * 1024);

    if (!accion && metodo === 'PUT') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Solo el broker que la cargó la edita.');
      exigir(f, ['borrador'], 'Una vez enviada, la Ficha no se puede editar: seguila en el tablero.');
      const b = await readJsonBody(req, 256 * 1024);
      const d = datosDe(b);
      if (bloqueadaPorListaNegra(d)) throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
      Object.assign(f, d, { actualizadoEn: ahora() });
      aplicarArca(f, b.arca, user);
      recalcular(f);
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (!accion && metodo === 'GET') return json(res, 200, { ficha: vista(), cotizacion: V.cotizar(o.db(), f), stepper: V.stepper(f), sla: esBroker(user) ? null : V.sla(f, { db: o.db() }) });

    // Documentos
    if (accion === 'documentos' && metodo === 'POST') {
      const tipo = url.searchParams.get('tipo');
      if (!V.TIPOS_DOC[tipo] || V.TIPOS_DOC[tipo].generado || /^evidencia/.test(tipo)) throw err(400, 'Tipo de documento inválido.');
      const interno = V.TIPOS_DOC[tipo].interno;
      if (esBroker(user)) {
        if (!propia(user, f)) throw err(403, 'No es tu Ficha.');
        if (interno) throw err(403, 'Ese documento lo sube Auditoría.');
        exigir(f, ['borrador', 'observada'], 'Solo se suben documentos mientras se carga o si Auditoría la observó.');
      } else if (!audita(user)) throw err(403, 'Solo Auditoría y Administración agregan documentos a una Ficha enviada.');
      else if (tipo === 'qr_arca') exigir(f, ['traspaso'], 'El QR de ARCA se carga en la etapa 4, después de la aprobación médica.');
      else if (f.estado === 'traspaso' ? tipo !== 'comprobante_traspaso' : !['borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica'].includes(f.estado)) throw err(409, 'En esta etapa no se agregan documentos: cambiarían lo que ya se firmó.');
      if (o.limitado(`fichas-doc:${user.id}`, 200, 3600e3)) throw err(429, 'Subiste muchos archivos seguidos.');
      const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().slice(0, 100);
      const multimedia = /^(audio|video)\//.test(mime);
      if (V.TIPOS_DOC[tipo].multimedia && !multimedia) throw err(400, 'Subí un audio o un video.');
      if (!multimedia && !/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(mime)) throw err(400, 'Subí un PDF o una foto (JPG, PNG, WEBP o HEIC).');
      const r = await recibirArchivo(req, multimedia ? 600 * MB : 25 * MB);
      const d = { id: r.id, tipo, nombre: String(url.searchParams.get('nombre') || tipo).replace(/[\\/\r\n"]/g, '_').slice(0, 160), mime, tamano: r.tamano, sha256: r.sha256, subidoPor: user.nombre || user.usuario, subidoEn: ahora(), interno: !!interno };
      f.documentos.push(d);
      if (UNICOS.includes(tipo)) reemplazar(f, tipo, d);
      sellarArchivo(d);
      evento(f, user, 'Documento subido', `${V.TIPOS_DOC[tipo].nombre}: ${d.nombre}`, !!interno);
      encolar(f, d);
      recalcular(f);
      const qr = tipo === 'qr_arca' ? await enviarQr(f, user, d, base) : null;
      o.guardar();
      return json(res, 201, { documento: d, qr, ficha: vista() });
    }
    const md = accion.match(/^documentos\/([\w-]+)$/);
    if (md) {
      const d = (f.documentos || []).find((x) => x.id === md[1] && !x.eliminado);
      if (!d || (esBroker(user) && (d.interno || /^evidencia/.test(d.tipo)))) throw err(404, 'Documento no encontrado.');
      if (metodo === 'GET') { o.registrar(user, 'descarga de documento de Ficha', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.nombre}` }); return enviarArchivo(res, d, !!url.searchParams.get('descargar')); }
      if (metodo === 'DELETE') {
        // Legajo inmutable: grabaciones, contratos, DDJJ, QR y evidencia no se borran (ni Dirección)
        if (V.esPermanente(d) || d.generado || d.permanente) { o.registrar(user, 'intento de borrar un documento del legajo', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.nombre}` }); throw err(403, 'Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.'); }
        if (!(propia(user, f) && f.estado === 'borrador')) throw err(403, 'Solo se quitan documentos mientras la Ficha está en carga.');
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
      recalcular(f);
      const problemas = V.validarEnvio(o.db(), f, hoyAR());
      if (problemas.length) throw err(400, problemas[0], { problemas });
      if (f.estado === 'observada') { avisar(V.reenviar(f, quien(user))); evento(f, user, 'Reenviada con lo pedido'); } else {
        const a = V.asignar(o.db(), auditores(), ahora());
        mover(f, 'enviada', user, 'Ingresada');
        Object.assign(f, { enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, user, 'Ingresada: enviada a Administración de Auditoría', `Turno ${V.TURNOS[a.turno]}${a.auditor ? ` · ${a.auditor.nombre}` : ''}`);
      }
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (accion === 'verificar' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, verificar(f)); }
    if (esBroker(user)) throw err(403, 'Esta acción es interna.');
    const b = await cuerpo();

    if (accion === 'tomar') {
      if (!audita(user)) throw err(403, 'Solo Auditoría toma Fichas.');
      exigir(f, ['enviada', 'en_auditoria']);
      if (f.estado === 'enviada') mover(f, 'en_auditoria', user, 'Tomada por Administración de Auditoría');
      Object.assign(f, { asignadaA: { id: user.id, nombre: user.nombre || user.usuario }, tomadaEn: ahora() });
      evento(f, user, 'Tomada por Auditoría');
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    if (accion === 'predictamen') { if (!audita(user) && !esMedico(user)) throw err(403, 'Solo Auditoría.'); (f.documentos || []).filter((d) => ESQUEMAS[d.tipo] && V.vigente(d) && d.estadoLectura !== 'leido').forEach((d) => encolar(f, d)); recalcular(f); o.guardar(); return json(res, 200, { preDictamen: f.preDictamen, cruceDni: f.cruceDni }); }
    // Estado 1: control de documentación y aportes → enrutamiento según el plan
    if (accion === 'fase1' || accion === 'ingreso') {
      if (!audita(user)) throw err(403, 'El control de documentación y aportes es de Administración de Auditoría.');
      exigir(f, ['enviada', 'en_auditoria', 'auditoria_medica']);
      recalcular(f);
      if (b.resultado === 'observar') {
        const r = V.observar(o.db(), f, quien(user), { motivoId: b.motivoId, comentario: b.comentario });
        avisar(r);
        evento(f, user, 'Observada', f.observacion.motivo);
      } else if (b.resultado === 'aprobar') {
        if (V.faltantes(f).length) throw err(400, `Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`);
        if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw err(409, 'Hay datos en la lista negra.');
        f.auditoria = Object.assign(f.auditoria || {}, { checklist: b.checklist || {}, auditora: yo(user), resultado: 'aprobada', aprobadaEn: ahora() });
        if (f.estado === 'enviada') mover(f, 'en_auditoria', user, 'Tomada por Administración de Auditoría');
        mover(f, V.siguiente(f), user, 'Documentación y aportes controlados');
        evento(f, user, 'Estado 1 aprobado', `Pasa a: ${V.ESTADOS[f.estado].nombre}`);
      } else throw err(400, 'Resultado inválido.');
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    if (accion === 'observar') {
      if (!(audita(user) || esMedico(user))) throw err(403, 'Observan una Ficha Auditoría o el Médico Auditor.');
      avisar(V.observar(o.db(), f, quien(user), { motivoId: b.motivoId, comentario: b.comentario }));
      evento(f, user, 'Observada', f.observacion.motivo);
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    if (accion === 'rechazar' || accion === 'no-aprobar') return json(res, 200, { listaNegra: rechazar(f, user, b), ficha: interna(f) });
    if (accion === 'desistir') {
      if (!audita(user)) throw err(403, 'Solo Auditoría.');
      if (V.ESTADOS[f.estado].final) throw err(409, 'La Ficha ya está cerrada.');
      mover(f, 'desistida', user, String(b.motivo || '').slice(0, 300));
      f.cerradaEn = ahora();
      evento(f, user, 'Desistida', String(b.motivo || '').slice(0, 300));
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Estado 2: auditoría telefónica (Plan Único, Híbrido y PMO)
    if (accion === 'telefonica') {
      if (!audita(user)) throw err(403, 'La auditoría telefónica es de Auditoría.');
      exigir(f, ['auditoria_telefonica']);
      const g = (f.documentos || []).find((d) => d.id === b.grabacionId && d.tipo === 'grabacion_auditoria' && !d.eliminado);
      if (!g) throw err(400, 'Subí la grabación de la llamada o videollamada.');
      const ck = b.checklist || {};
      const PREG = ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'];
      if (b.resultado === 'conforme' && !PREG.every((k) => ck[k] === true)) throw err(400, 'Para que sea conforme, tienen que estar todos los puntos del guion confirmados.');
      f.telefonica = { medio: b.medio === 'videollamada' ? 'videollamada' : 'telefono', fecha: /^\d{4}-\d{2}-\d{2}/.test(b.fecha || '') ? b.fecha : ahora(), duracionSeg: Number(b.duracionSeg) || null, checklist: PREG.reduce((a2, k) => Object.assign(a2, { [k]: ck[k] === true }), {}), resultado: b.resultado === 'conforme' ? 'conforme' : 'no_conforme', notas: String(b.notas || '').slice(0, 1500), grabacionId: g.id, grabacionSha256: g.sha256, auditora: yo(user), en: ahora() };
      if (f.telefonica.resultado === 'conforme') mover(f, V.siguiente(f), user, 'Auditoría telefónica conforme');
      else avisar(V.observar(o.db(), f, quien(user), { motivo: V.motivoPorCodigo(o.db(), 'telefonica_no_conforme'), comentario: b.comentarioBroker || '' }));
      evento(f, user, 'Auditoría telefónica', f.telefonica.resultado === 'conforme' ? `Conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'No conforme');
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Estado 2: contrato + DDJJ al afiliado (Híbrido, Directo y PMO)
    if (accion === 'enviar-firma') { if (!audita(user)) throw err(403, 'Solo Auditoría envía el contrato y la DDJJ.'); return json(res, 200, await enviarAFirma(f, user, base)); }
    // Estado 3: sello de la auditora, aprobación del Médico Auditor u override del Administrador Principal
    if (accion === 'firmar') return json(res, 200, { firma: firmarInterna(f, user, b), ficha: interna(f) });
    if (accion === 'override') return json(res, 200, { firma: override(f, user, b), ficha: interna(f) });
    if (accion === 'reiniciar-firmas') {
      // Si el contenido cambió (la verificación lo muestra), las firmas se anulan (quedan en el legajo) y se vuelve a la primera etapa
      if (!(audita(user) || esMedico(user))) throw err(403, 'Solo Auditoría.');
      exigir(f, ['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar']);
      if (String(b.motivo || '').trim().length < 5) throw err(400, 'Explicá por qué se reinician las firmas.');
      L('firmasFicha').filter((x) => x.fichaId === f.id && x.estado !== 'anulada').forEach((x) => Object.assign(x, { estado: 'anulada', anuladaEn: ahora(), anuladaPor: yo(user) }));
      f.firmaAfiliado = null;
      if (f.ddjj) delete f.ddjj.afiliado;
      delete f.override; delete f.medico;
      mover(f, V.ESTADO_FIRMA[V.etapasFirma(f)[0]], user, 'Firmas reiniciadas');
      evento(f, user, 'Firmas reiniciadas', String(b.motivo).slice(0, 300));
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Estado 4: Administración
    if (accion === 'traspaso') { if (!audita(user)) throw err(403, 'Solo Administración gestiona el traspaso.'); return json(res, 200, { traspaso: traspaso(f, user, b, base), ficha: interna(f) }); }
    if (accion === 'aprobar') { if (!audita(user)) throw err(403, 'El cierre definitivo es de Administración.'); const r = aprobar(f, user); return json(res, 200, { ficha: interna(r.ficha), evento: r.evento }); }
    // Clave Fiscal: solo Administración y Auditoría, con motivo, y queda registrado
    if (accion === 'clave-arca') {
      if (!audita(user)) throw err(403, 'La Clave Fiscal la ve solo Administración.');
      if (String(b.motivo || '').trim().length < 5) throw err(400, 'Indicá para qué necesitás ver la Clave Fiscal.');
      if (!f.arca || !f.arca.clave) throw err(404, f.arca && f.arca.purgadaEn ? 'La Clave Fiscal ya se destruyó (se envió el QR de ARCA).' : 'La Ficha no tiene Clave Fiscal guardada.');
      const clave = descifrar(f.arca.clave, `arca:${f.id}`);
      evento(f, user, 'Clave Fiscal consultada', String(b.motivo).slice(0, 200), true);
      o.registrar(user, 'consulta de Clave Fiscal de ARCA', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${String(b.motivo).slice(0, 120)}` });
      o.guardar();
      return json(res, 200, { clave });
    }
    throw err(404, 'No encontrado.');
  }

  /* ====================================================================
     Rutas públicas: firma del afiliado, QR de ARCA y verificación
     ==================================================================== */
  async function apiPublica(req, res, url, ruta) {
    const mf = ruta.match(/^firma-afiliado\/([\w-]{20,})(?:\/(codigo|firmar|pdf\/([\w-]+)))?$/);
    const mv = ruta.match(/^verificar\/ficha\/(FI-\d{6})$/);
    const mq = ruta.match(/^qr-arca\/([\w-]{20,})$/);
    if (!mf && !mv && !mq) return false;
    try {
      if (mq) {
        if (o.limitado(`qr-arca:${req.socket.remoteAddress}`, 60, 3600e3)) { fail(res, 429, 'Demasiados pedidos.'); return true; }
        const th = qrHash(mq[1]);
        const f = L('fichas').find((x) => x.arca && x.arca.qr && x.arca.qr.tokenHash === th);
        const d = f && Date.parse(f.arca.qr.vence) > Date.now() && f.documentos.find((x) => x.id === f.arca.qr.docId);
        if (!d) { fail(res, 410, 'El enlace venció. Pedí el QR a tu asesor.'); return true; }
        enviarArchivo(res, d);
        return true;
      }
      if (mv) {
        const f = L('fichas').find((x) => x.numero === mv[1]);
        const c = String(url.searchParams.get('c') || '');
        const v = f ? verificar(f) : null;
        const ok = !!(f && c.length >= 12 && v.hashActual.startsWith(c) && v.valida);
        const ini = (s) => String(s || '').slice(0, 1).toUpperCase();
        const quienes = v ? (v.override ? 'afiliado, auditora y Administrador Principal (override)' : 'afiliado, auditora y Médico Auditor') : '';
        const html = `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verificación de Ficha</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#111}h1{font-size:22px}.ok{color:#0a7a5a}.mal{color:#b3261e}code{font-size:13px;word-break:break-all}</style></head><body><h1 class="${ok ? 'ok' : 'mal'}">${ok ? 'Ficha válida' : 'No se pudo verificar'}</h1>${f ? `<p>Ficha <strong>${f.numero}</strong> · titular ${ini(f.titular.nombre)}. ${ini(f.titular.apellido)}. · ${V.planCorto(f)}</p><p>${ok ? `El documento no cambió desde que se firmó y la cadena de firmas (${quienes}) verifica.` : 'El código no coincide o el documento cambió después de firmarse.'}</p><p>Huella: <code>${v.hashActual}</code></p>` : '<p>No existe una Ficha con ese número.</p>'}</body></html>`;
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
        const pl = V.plantillaContrato(f, o.db());
        json(res, 200, {
          empresa: V.unidadDe(f).nombre, numero: f.numero, fecha: hoyAR(), titular: `${f.titular.nombre} ${f.titular.apellido}`, modalidad: V.modalidadDe(f).nombre, plan: cot.plan, bolsillo: cot.bolsillo, capitas: cot.capitas,
          contrato: pl ? { titulo: pl.titulo, clausulas: pl.clausulas } : null,
          ddjj: { preguntas: V.PREGUNTAS_DDJJ, personas: V.personasDe(f).map((p) => ({ clave: p.clave, nombre: [p.nombre, p.apellido].filter(Boolean).join(' '), vinculo: p.vinculo, dni: p.dni, edad: p.edad, respuestas: (((f.ddjj || {}).personas || {})[p.clave] || {}).respuestas || {} })) },
          documentos: fa.documentos.map((id) => f.documentos.find((d) => d.id === id)).filter(Boolean).map((d) => ({ id: d.id, nombre: d.nombre, sha256: d.sha256 })), hashFicha: fa.hashFicha, vence: fa.vence, codigo: fa.otp ? { destino: fa.otp.destino } : null
        });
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
      json(res, 200, { ok: true, firmadoEn: fr.firmadoEn, hashFicha: fr.hashDocumento, hashEvidencia: fr.hashEvidencia, hashEslabon: fr.hashEslabon, huellaSello: fr.huella });
    } catch (e) { if (!res.headersSent) fail(res, e.status || 400, e.message, e.problemas ? { problemas: e.problemas } : undefined); }
    return true;
  }

  return { api, apiPublica, internos, verificar, procesarLecturas, rutaArchivo, aprobar, rechazar, noAprobar: rechazar, revisarSla, cifrar, descifrar, _sello: () => SELLO_PUB, detener: () => clearInterval(timerSla) };
}

module.exports = { crearFichas, ESQUEMAS };
