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
   · Clave Fiscal de ARCA: no se pide en la carga. En el Estado 4 (después del
     Médico Auditor o del override) Administración la solicita; el broker recibe
     el aviso (tablero y chat) y recién ahí la carga (cifrada con AES-256-GCM) o
     marca «Autogestión realizada por el afiliado». Se destruye al enviar el QR.
   · Carga del DNI sin borrador: los archivos se suben «en espera» (previos) desde
     la Ficha nueva, la IA los lee y se adjuntan al guardar.
   · Videollamada del broker: solo video (se mira el contenedor: un audio
     renombrado no pasa). Las auditorías telefónicas las suben las auditoras.
   · Legajo inmutable: grabaciones, contratos, DDJJ y QR no se borran ni se
     sobrescriben (las versiones nuevas se suman; los archivos quedan 0400).
   · QR de ARCA: al cargarlo se envía al afiliado (WhatsApp y email) con el aviso
     de la Clave Fiscal solo si no hubo autogestión.
   · Trazabilidad: cada paso guarda el nombre y apellido de quien lo hizo.
   · Obra social actual: del padrón RNAS (js/core/rnas.js). El código manda: la
     sigla y el nombre salen del catálogo; un código que no está, 400.
   · Medio de pago (solo Génesis): el broker indica la modalidad, nunca datos de
     tarjeta ni CBU. Con la Ficha Aprobada, Administración envía el enlace seguro
     (simulado hasta conectar la pasarela de pago) y registra la adhesión.
   · Auditoría telefónica (js/core/telefonica.js): la auditora (rol propio) ve solo su
     bandeja; carga el cuestionario de la empresa (Sí / No / Verificado), los intentos
     de llamado y la grabación (no se borra) o revisa la videollamada del broker. El
     informe de análisis IA es orientativo: lo ven Auditoría comercial, el Médico
     Auditor y Dirección; el broker, nunca. Al cerrar queda el hash. La fórmula y los
     parámetros del análisis los edita solo Dirección (versionados).
   · Aprobación: evento «ficha.aprobada» → padrón, credenciales y comisiones.
   · SLA: revisa cada 10 minutos las Fichas demoradas.
   Rutas: ver docs/modulo-comercial.md.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const V = require('../js/core/ventas.js');
const TEL = require('../js/core/telefonica.js');
const R = require('../js/core/rnas.js');
const modelo = require('../js/core/modelo.js');
const medios = require('../js/core/medios.js');
const { crearPdf } = require('./pdf.js');

const MB = 1024 * 1024;
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hoyAR = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const fechaAR = (s) => { const d = String(s || hoyAR()).slice(0, 10); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; };
/** «19/12/2026 22:55»: un instante guardado en UTC, en hora de Argentina (UTC−3, como hoyAR). */
const fechaHoraAR = (iso) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso || '');
  const d = new Date(t - 3 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const fmt$ = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* ---------- Esquemas de lectura con IA (Vision) por tipo de documento ---------- */
const S = (props) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
const str = (d) => ({ type: 'string', description: d });
const ESQUEMAS = {
  dni_frente: S({ dni: str('Número de documento tal como aparece'), apellido: str('Apellido/s'), nombre: str('Nombre/s'), sexo: str('Sexo: F, M o X'), nacionalidad: str('Nacionalidad'), nacimiento: str('Fecha de nacimiento tal como aparece'), vencimiento: str('Fecha de vencimiento tal como aparece o vacío'), ejemplar: str('Letra del ejemplar o vacío') }),
  dni_dorso: S({ cuil: str('CUIL que figura en el dorso, solo dígitos o con guiones'), domicilio: str('Domicilio'), lugar_nacimiento: str('Lugar de nacimiento o vacío') }),
  dni: S({ dni: str('Número de documento, solo dígitos'), apellido: str('Apellido/s'), nombre: str('Nombre/s'), nacimiento: str('Fecha de nacimiento AAAA-MM-DD o vacío') }),
  codem: S({ cuil: str('CUIL del titular'), nombre: str('Nombre del titular'), obra_social_codigo: str('Código RNAS (ex RNOS) de la obra social, 6 dígitos'), obra_social_nombre: str('Obra social'), empleador_cuit: str('CUIT del empleador o vacío'), grupo_familiar: { type: 'array', items: S({ nombre: str(''), dni: str(''), cuil: str(''), parentesco: str('') }) } }),
  sabana: S({ cuil: str('CUIL del titular'), empleador_cuit: str('CUIT del último empleador'), periodos: { type: 'array', items: S({ periodo: str('AAAA-MM'), remuneracion: { type: 'number' }, aporte_os: { type: 'number', description: 'Aporte a obra social del período' }, contribucion_os: { type: 'number', description: 'Contribución patronal a obra social' } }) } }),
  cdil: S({ cuil: str(''), empleador_cuit: str(''), fecha_alta: str('AAAA-MM-DD o vacío'), situacion: str('Situación laboral informada') }),
  cert_negativa: S({ cuil: str(''), tiene_relacion_laboral: { type: 'boolean', description: 'true si figura relación laboral o beneficio' }, fecha_emision: str('AAAA-MM-DD o vacío') }),
  ddjj: S({ firmada: { type: 'boolean', description: 'true si tiene firma manuscrita o digital' }, patologias: { type: 'array', items: { type: 'string' }, description: 'Patologías, tratamientos o condiciones declaradas, en palabras simples' }, medicacion: str(''), internaciones: str('') })
};
ESQUEMAS.dni_familiar = ESQUEMAS.dni;
const INSTRUCCION = (tipo) => `Leé este documento argentino (${V.TIPOS_DOC[tipo].nombre}) de una solicitud de afiliación a una prepaga y devolvé los datos en el esquema. Copiá los números y las fechas tal cual aparecen (sin inventar). Si un dato no está o no se lee, dejalo vacío. Los montos van como números (sin $ ni puntos de miles).`;
/** Tipos que se reemplazan con una versión nueva (la anterior queda en el legajo, no vigente). Los demás se acumulan (las sábanas también: pueden ser varios archivos). */
const UNICOS = ['dni_frente', 'dni_dorso', 'dni', 'codem', 'cdil', 'cert_negativa', 'qr_arca'];
/** Formatos que lee la IA (Vision). */
const LEE_IA = /^(application\/pdf|image\/(jpeg|png|webp|gif))$/;
/** Archivos «en espera» de la Ficha nueva: vencen a las 24 horas si no se adjuntan. */
const PREVIO_VENCE_MS = 24 * 3600000;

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
  /** Auditoría telefónica: rol propio, con pantalla exclusiva (solo su bandeja). */
  const esTelefonica = (u) => !!rol(u).telefonica;
  /** La entrevista la hacen las auditoras telefónicas, y también Auditoría comercial y Dirección. */
  const auditaTelefonica = (u) => esTelefonica(u) || audita(u);
  /** Aislamiento: el broker solo ve sus Fichas; la auditora telefónica, las de su bandeja; el resto del equipo comercial e interno, todas. */
  const verFicha = (u, f) => f && (esBroker(u) ? propia(u, f) : esTelefonica(u) ? modelo.visibleTelefonica(f, u) : veVentas(u));
  /** La Ficha tal como la recibe cada rol: el informe de la IA y las notas de la auditora telefónica, nunca el broker ni Comercial. */
  const vistaPara = (u, f) => (esBroker(u) ? modelo.fichaParaBroker(f, u) : esTelefonica(u) ? modelo.fichaParaTelefonica(f) : modelo.veInformeTelefonico(u.rol) ? modelo.sinSecretosFicha(f) : modelo.telefonicaResumida(modelo.sinSecretosFicha(f)));
  const yo = (u) => ({ id: u.id, nombre: u.nombre || u.usuario, usuario: u.usuario });
  const quien = (u) => (u ? { id: u.id, nombre: u.nombre || u.usuario, rol: u.rol } : null);
  const afiliado = (f) => ({ id: null, nombre: `${f.titular.nombre} ${f.titular.apellido}`, rol: 'afiliado' });
  const interna = (f) => modelo.sinSecretosFicha(f);
  /** Novedad del historial con el nombre de quien la hizo (`interno`: solo la ve el equipo, nunca el broker). */
  const evento = (f, u, accion, detalle = '', interno = false) => { const e = { en: ahora(), por: u ? (u.nombre || u.usuario) : 'sistema', porId: u && u.id ? u.id : undefined, accion, detalle: String(detalle || '').slice(0, 500) }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  /** IP del cliente (X-Forwarded-For solo detrás de un proxy de confianza: lo decide server.js). */
  const ipDe = (req) => (typeof o.ipCliente === 'function' ? o.ipCliente(req) : String((req.socket && req.socket.remoteAddress) || ''));
  /** Clave Fiscal: si había una guardada, se destruye (rechazo, desistimiento o QR enviado) y queda registrado. */
  function purgarClave(f, u, motivo) {
    if (!f.arca || !f.arca.clave) return false;
    Object.assign(f.arca, { clave: null, tieneClave: false, purgadaEn: ahora() });
    evento(f, u, 'Clave Fiscal destruida', motivo, true);
    return true;
  }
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
  // La edad no se tipea: el servidor la calcula de la fecha de nacimiento (titular y cada familiar)
  const limpiarPersona = (p = {}) => {
    const nacimiento = V.fechaIsoValida(p.nacimiento) ? p.nacimiento : '';
    return { id: String(p.id || '').slice(0, 40) || undefined, nombre: String(p.nombre || '').trim().slice(0, 80), apellido: String(p.apellido || '').trim().slice(0, 80), dni: V.dniNorm(p.dni), nacimiento, edad: V.edadGuardada(nacimiento, hoyAR()), sexo: ['F', 'M', 'X'].includes(p.sexo) ? p.sexo : '', vinculo: V.VINCULOS.includes(p.vinculo) ? p.vinculo : undefined };
  };
  const limpio = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
  /**
   * Obra social del padrón RNAS: { rnas_tipo, rnas_codigo, rnas_sigla, rnas_nombre } (del catálogo, no del
   * cliente). Un código que ya no está en el catálogo se acepta solo si la Ficha ya lo tenía guardado.
   */
  function obraSocialDe(lab, previa) {
    const r = R.seleccion(lab);
    if (!r.error) return r.valor;
    const pl = (previa && previa.laboral) || {};
    if (pl.rnas_tipo && pl.rnas_tipo === lab.rnas_tipo && (pl.rnas_codigo || '') === R.codigoRnas(lab.rnas_codigo) && (pl.rnas_tipo === 'rnas' || pl.rnas_sigla === lab.rnas_sigla)) return { rnas_tipo: pl.rnas_tipo, rnas_codigo: pl.rnas_codigo || '', rnas_sigla: pl.rnas_sigla || '', rnas_nombre: pl.rnas_nombre || '' };
    throw err(400, r.error);
  }
  function datosDe(b, previa = null) {
    const t = limpiarPersona(b.titular);
    const bt = b.titular || {};
    const pais = limpio(bt.pais, 60) || V.PAIS_DEFECTO;
    const provincia = limpio(bt.provincia, 80);
    Object.assign(t, {
      cuit: String(bt.cuit || '').replace(/\D/g, '').slice(0, 11), nacionalidad: limpio(bt.nacionalidad, 60), email: limpio(bt.email, 120), celular: limpio(bt.celular, 30),
      domicilio: limpio(bt.domicilio, 120), localidad: limpio(bt.localidad, 80),
      // En la Argentina, la provincia sale de la lista oficial (lo que no coincide queda vacío y el envío lo pide)
      provincia: V.esArgentina(pais) ? (V.PROVINCIAS.find((x) => x.toLowerCase() === provincia.toLowerCase()) || '') : provincia,
      codigoPostal: limpio(bt.codigoPostal, 16).replace(/\s+/g, '').toUpperCase().slice(0, 12), pais
    });
    delete t.vinculo; delete t.id;
    const familiares = (Array.isArray(b.familiares) ? b.familiares : []).slice(0, 12).map((x, i) => Object.assign(limpiarPersona(x), { id: String(x.id || `fam${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `fam${i + 1}`, vinculo: V.VINCULOS.includes(x.vinculo) ? x.vinculo : 'Otro' }));
    const lab = b.laboral || {};
    const unidad = V.UNIDADES[V.idUnidad(b.unidad)] ? V.idUnidad(b.unidad) : 'care';
    const modalidades = V.UNIDADES[unidad].modalidades;
    const ddjj = Object.assign(V.limpiarDdjj(b.ddjj, { titular: t, familiares }), { completada: !!(b.ddjj && b.ddjj.completada) });
    const modalidad = modalidades.includes(b.modalidad) ? b.modalidad : modalidades[0];
    const os = obraSocialDe(lab, previa);
    return {
      unidad, modalidad, planId: String(b.planId || ''), titular: t, familiares,
      // El texto libre de antes (obraSocialActual) queda solo en las Fichas viejas que no eligieron del padrón
      laboral: Object.assign({ cuitEmpleador: String(lab.cuitEmpleador || '').replace(/\D/g, '').slice(0, 11), razonSocialEmpleador: String(lab.razonSocialEmpleador || '').slice(0, 120), aportePerCapita: Math.max(0, Number(lab.aportePerCapita) || 0) }, os, { obraSocialActual: os.rnas_tipo ? '' : String(lab.obraSocialActual || '').slice(0, 120) }),
      // Solo la modalidad (Génesis): nunca números de tarjeta, códigos de seguridad ni CBU
      ddjj, modalidadPago: V.limpiarModalidadPago(modalidad, b.modalidadPago), notasBroker: String(b.notasBroker || '').slice(0, 1000)
    };
  }
  // La Clave Fiscal de ARCA ya no viene con los datos de la Ficha: la pide Administración en el Estado 4
  // (rutas «solicitar-clave» y «clave-fiscal»). Lo que mande un cliente viejo en `arca` se ignora.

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
  /**
   * Qué acepta cada tipo, antes de recibir el archivo: la videollamada del broker, solo video; la grabación
   * de la auditoría, audio o video; el resto, PDF o foto (y si la lee la IA, no HEIC: no la puede leer).
   */
  function reglasArchivo(tipo, mimeDeclarado) {
    const T = V.TIPOS_DOC[tipo];
    const mime = String(mimeDeclarado || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 100);
    if (T.soloVideo) {
      if (/^audio\//.test(mime)) throw err(400, 'Es un audio: el broker solo puede subir videollamadas grabadas. Las auditorías telefónicas las hacen nuestras auditoras.');
      if (!/^video\//.test(mime) && mime !== 'application/octet-stream') throw err(400, `Subí la videollamada grabada (${medios.FORMATOS_VIDEO}).`);
      return { mime, video: true, limite: 600 * MB };
    }
    if (T.multimedia) {
      if (!/^(audio|video)\//.test(mime)) throw err(400, 'Subí la grabación en audio o video.');
      return { mime, limite: 600 * MB };
    }
    if (/^(audio|video)\//.test(mime)) throw err(400, `${T.nombre}: subí un PDF o una foto, no un audio ni un video.`);
    if (!/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(mime)) throw err(400, 'Subí un PDF o una foto (JPG, PNG, WEBP o HEIC).');
    if (T.ia && /^image\/hei[cf]$/.test(mime)) throw err(400, 'La IA no lee fotos HEIC: subila en JPG o PNG (en el iPhone: Ajustes › Cámara › Formatos › «Más compatible»).');
    return { mime, limite: 25 * MB };
  }
  const MIME_VIDEO = { mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', ogg: 'video/ogg', flv: 'video/x-flv', mpg: 'video/mpeg', wmv: 'video/x-ms-wmv' };
  /** Ya recibido: la videollamada tiene que tener imagen (se mira el contenedor, no la extensión). Devuelve el tipo final. */
  async function controlarRecibido(r, reglas) {
    if (!reglas.video) return reglas.mime;
    const ruta = rutaArchivo(r.id);
    let fd = null;
    try {
      fd = await fs.promises.open(ruta, 'r');
      const leer = async (pos, n) => {
        const largo = Math.max(0, Math.min(n, r.tamano - pos));
        if (!largo) return new Uint8Array(0);
        const buf = Buffer.alloc(largo);
        const { bytesRead } = await fd.read(buf, 0, largo, pos);
        return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
      };
      const a = await medios.analizar(leer, r.tamano);
      const v = medios.veredicto(a, reglas.mime);
      if (!v.ok) throw err(400, v.motivo);
      return reglas.mime === 'application/octet-stream' ? MIME_VIDEO[a.formato] || 'video/mp4' : reglas.mime;
    } catch (e) {
      fs.rm(ruta, () => {});
      throw e;
    } finally { if (fd) await fd.close().catch(() => {}); }
  }
  const nombreArchivo = (url, tipo) => String(url.searchParams.get('nombre') || tipo).replace(/[\\/\r\n"]/g, '_').slice(0, 160);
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
  /** Lee un archivo con la IA y deja el resultado en `x` (un documento de la Ficha o un archivo en espera). */
  async function leerCon(x) {
    const disp = o.agente && o.agente.disponible();
    if (!disp || !disp.disponible || !LEE_IA.test(x.mime)) { x.estadoLectura = disp && disp.disponible ? 'formato' : 'sin_ia'; return; }
    try {
      x.lectura = await o.agente.extraerJson({ bloques: [o.agente.bloqueArchivo(fs.readFileSync(rutaArchivo(x.id)), x.mime)], esquema: ESQUEMAS[x.tipo], texto: INSTRUCCION(x.tipo), maxTokens: 4000 });
      x.estadoLectura = 'leido';
      x.leidoEn = ahora();
      delete x.errorLectura;
    } catch (e) { x.estadoLectura = 'error'; x.errorLectura = e.message.slice(0, 200); }
  }
  async function procesarLecturas() {
    if (leyendo) return;
    leyendo = true;
    try {
      while (cola.length) {
        const item = cola.shift();
        // Archivo en espera (DNI de una Ficha nueva): si mientras se leía ya se adjuntó, la lectura pasa al documento
        if (item.previo) {
          const p = item.previo;
          await leerCon(p);
          const f = p.adjuntadoA ? ficha(p.adjuntadoA) : null;
          const d = f && (f.documentos || []).find((x) => x.id === p.id);
          if (d && d.estadoLectura === 'pendiente') { ['lectura', 'estadoLectura', 'leidoEn', 'errorLectura'].forEach((k) => { if (p[k] !== undefined) d[k] = p[k]; }); recalcular(f); }
          o.guardar();
          continue;
        }
        const f = ficha(item.fichaId);
        const d = f && (f.documentos || []).find((x) => x.id === item.docId);
        if (!d || !V.vigente(d)) continue;
        await leerCon(d);
        recalcular(f);
        o.guardar();
      }
    } finally { leyendo = false; }
  }
  const encolar = (f, d) => { if (ESQUEMAS[d.tipo]) { d.estadoLectura = 'pendiente'; cola.push({ fichaId: f.id, docId: d.id }); setImmediate(() => procesarLecturas().catch(() => {})); } };

  /* ---------- Archivos «en espera»: la Ficha nueva sube el DNI sin guardar el borrador ----------
     Se reciben con las mismas reglas que los documentos, quedan a nombre de quien los subió (nadie más
     los ve), el DNI se lee enseguida con la IA y se adjuntan al guardar (la Ficha nueva o la sección
     que se está editando). Si no se adjuntan en 24 horas, se borran. */
  const previos = () => L('previosFicha');
  function limpiarPrevios() {
    const limite = Date.now() - PREVIO_VENCE_MS;
    const lista = previos();
    let n = 0;
    for (let i = lista.length - 1; i >= 0; i--) {
      if (!(Date.parse(lista[i].subidoEn) >= limite)) { fs.rm(rutaArchivo(lista[i].id), () => {}); lista.splice(i, 1); n += 1; }
    }
    return n;
  }
  const previoPublico = (p) => ({ id: p.id, tipo: p.tipo, nombre: p.nombre, mime: p.mime, tamano: p.tamano, sha256: p.sha256, subidoEn: p.subidoEn, estadoLectura: p.estadoLectura || '', lectura: /^dni_(frente|dorso)$/.test(p.tipo) ? p.lectura || null : null });
  /**
   * Adjunta a la Ficha los archivos en espera de `u` (todos o ninguno: primero controla cada uno).
   * Con la Ficha ya enviada, el DNI de los familiares queda «diferido»: no cambia lo que se firmó.
   */
  function adjuntarPrevios(f, u, ids) {
    const lista = previos();
    const elegidos = [...new Set(Array.isArray(ids) ? ids.map(String) : [])].slice(0, 40).map((id) => {
      const p = lista.find((x) => x.id === id && x.usuarioId === u.id);
      if (!p) throw err(400, 'Uno de los archivos ya no está disponible (pasaron más de 24 horas): volvé a subirlo.');
      if (esBroker(u) && !V.brokerPuedeSubir(f, p.tipo)) throw err(409, `${V.TIPOS_DOC[p.tipo].nombre}: no corresponde a esta Ficha o no se puede agregar en esta etapa.`);
      return p;
    });
    return elegidos.map((p) => {
      lista.splice(lista.indexOf(p), 1);
      const d = { id: p.id, tipo: p.tipo, nombre: p.nombre, mime: p.mime, tamano: p.tamano, sha256: p.sha256, subidoPor: u.nombre || u.usuario, subidoPorId: u.id, subidoEn: p.subidoEn, interno: false };
      if (V.TIPOS_DOC[p.tipo].diferido && f.estado !== 'borrador') d.diferido = true;
      f.documentos.push(d);
      if (UNICOS.includes(d.tipo)) reemplazar(f, d.tipo, d);
      sellarArchivo(d);
      evento(f, u, 'Documento subido', `${V.TIPOS_DOC[d.tipo].nombre}: ${d.nombre}`);
      if (p.estadoLectura === 'pendiente') { d.estadoLectura = 'pendiente'; p.adjuntadoA = f.id; } else if (p.estadoLectura) ['lectura', 'estadoLectura', 'leidoEn', 'errorLectura'].forEach((k) => { if (p[k] !== undefined) d[k] = p[k]; });
      else encolar(f, d);
      return d;
    });
  }
  // Al arrancar: lo que se estaba leyendo cuando se apagó el servidor se vuelve a leer
  (function retomarLecturas() {
    previos().forEach((p) => { if (p.estadoLectura === 'pendiente') delete p.estadoLectura; });
    L('fichas').forEach((f) => (f.documentos || []).forEach((d) => { if (d.estadoLectura === 'pendiente' && V.vigente(d)) encolar(f, d); }));
  })();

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
  // El código (OTP) se guarda como HMAC con una clave del servidor: aunque se filtrara la base, 6 dígitos no se prueban offline
  const CLAVE_OTP = crypto.createHmac('sha256', MAESTRA).update('sgs-otp-firma-afiliado').digest();
  const hashOtp = (sal, codigo) => crypto.createHmac('sha256', CLAVE_OTP).update(`${sal}:${codigo}`).digest('hex');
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
    evento(f, u, 'Contrato y DDJJ enviados al afiliado', V.canalesTexto(f.firmaAfiliado.canales) || 'enlace generado');
    o.guardar();
    return { link, canales: f.firmaAfiliado.canales, documentos: [dc, dd] };
  }
  const SISTEMA = { id: 'sistema', nombre: 'Sistema', usuario: 'sistema', rol: 'sistema' };
  /**
   * Contrato y DDJJ: salen solos (WhatsApp y email) apenas la Ficha llega a la firma del afiliado.
   * No se reenvían si ya hay un enlace vigente para el mismo contenido; Auditoría los puede reenviar a mano.
   */
  async function contratoAutomatico(f, base) {
    if (f.estado !== 'firma_afiliado') return null;
    const fa = f.firmaAfiliado;
    if (fa && fa.estado !== 'firmada' && Date.parse(fa.vence) > Date.now() && fa.hashFicha === V.hashFicha(o.db(), f)) return null;
    try { return await enviarAFirma(f, SISTEMA, base); } catch (e) { evento(f, SISTEMA, 'Contrato no enviado', e.message, true); return null; }
  }
  async function enviarCodigo(f) {
    const t = f.titular;
    const canal = t.celular ? 'sms' : 'email';
    const destino = canal === 'sms' ? celular(t) : t.email;
    if (!destino) throw err(400, 'La Ficha no tiene celular ni email para mandar el código.');
    const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const sal = crypto.randomBytes(8).toString('hex');
    f.firmaAfiliado.otp = { alg: 'hmac', hash: hashOtp(sal, codigo), sal, vence: new Date(Date.now() + 10 * 60000).toISOString(), intentos: 0, canal, destino: o.mensajeria.enmascarar ? o.mensajeria.enmascarar(canal === 'sms' ? 'sms' : 'email', destino) : '***' };
    await o.mensajeria.enviarCodigo({ canal, destino, codigo, motivo: 'firma', nombre: t.nombre, minutos: 10 });
    o.guardar();
    return { canal, destino: f.firmaAfiliado.otp.destino };
  }
  function firmarAfiliado(f, b, req) {
    const otp = f.firmaAfiliado.otp;
    if (!otp || Date.parse(otp.vence) < Date.now()) throw err(400, 'Pedí un código nuevo.');
    otp.intentos += 1;
    if (otp.intentos > 5) { f.firmaAfiliado.otp = null; o.guardar(); throw err(429, 'Demasiados intentos. Pedí un código nuevo.'); }
    const cod = String(b.codigo || '').replace(/\D/g, '');
    const ok = crypto.timingSafeEqual(Buffer.from(otp.hash), Buffer.from(otp.alg === 'hmac' ? hashOtp(otp.sal, cod) : sha(`${otp.sal}:${cod}`)));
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
      ip: ipDe(req),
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
    const pdf = crearPdf({ titulo: 'Declaración jurada de salud · firmada', subtitulo: `${V.unidadDe(f).nombre} · Ficha ${f.numero} · ${fechaAR()}`, bloques: ddjjBloques(f, f.ddjj.afiliado, { firmada: true }).concat([{ kv: [['Firmó', `${t.nombre} ${t.apellido} · DNI ${t.dni}`], ['Aclaración', aclaracion], ['Fecha y hora', `${fechaHoraAR(fr.firmadoEn)} (hora de Argentina) · ${fr.firmadoEn}`], ['IP', evidencia.ip], ['Dispositivo', evidencia.dispositivo.plataforma || evidencia.userAgent.slice(0, 60)], ['Hash del documento', fr.hashDocumento], ['Hash de la evidencia', fr.hashEvidencia], ['Hash del eslabón', fr.hashEslabon]] }]), pie: `Ficha ${f.numero} · sello ${fr.huella}` });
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
    f.arca = Object.assign(f.arca || { autogestion: false }, { estado: 'finalizada', qr: { docId: d.id, sha256: d.sha256, tokenHash: qrHash(token), vence: new Date(Date.now() + 30 * 86400000).toISOString(), subidoEn: d.subidoEn, enviadoEn: ahora(), enviadoPor: yo(u), canales, conAvisoClave: msj.conAvisoClave } });
    // Seguridad: terminada la gestión en ARCA, la Clave Fiscal cifrada se destruye (y el afiliado recibe el aviso para cambiarla)
    purgarClave(f, u, 'Gestión en ARCA terminada: se envió el QR');
    evento(f, u, 'QR de ARCA enviado al afiliado', `${V.canalesTexto(canales) || 'enlace generado'}${msj.conAvisoClave ? ' · con el aviso para cambiar la Clave Fiscal' : ' · autogestión: sin aviso de Clave Fiscal'}`);
    mover(f, 'por_aprobar', u, `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
    return { link, canales, conAvisoClave: msj.conAvisoClave, asunto: msj.asunto, texto: msj.texto };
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
          { kv: [['Titular', `${t.nombre} ${t.apellido}`], ['CUIL', V.formatoCuit(t.cuit)], ['Obra social de origen', V.obraSocialDe(f).texto || '—'], ['Empleador (CUIT)', (f.laboral || {}).cuitEmpleador || '—'], ['Plan', V.planCorto(f)], ['Grupo familiar', V.personasDe(f).length]] },
          { p: 'El titular ejerce la opción de cambio ante ARCA y la Superintendencia de Servicios de Salud. Este formulario acredita la Ficha aprobada por Auditoría: el QR permite verificar su validez y su firma.' },
          { qr: url, leyenda: `Verificación: escaneá el QR o entrá a ${url}. Código ${codigo}.` },
          { firma: `${t.nombre} ${t.apellido} · DNI ${t.dni}` }
        ],
        pie: `Ficha ${f.numero} · hash ${h.slice(0, 16)}…`
      });
      const d = guardarGenerado(f, 'formulario_traspaso', `Formulario de traspaso ${f.numero}.pdf`, pdf);
      Object.assign(tr, { qr: url, codigo, formularioId: d.id, obraSocialOrigen: V.obraSocialDe(f).texto });
      paso('formulario', 'Formulario con QR generado');
    } else if (b.accion === 'presentado') {
      if (!String(b.numeroTramite || '').trim()) throw err(400, 'Indicá el número de trámite.');
      tr.numeroTramite = String(b.numeroTramite).slice(0, 60);
      paso('en_tramite', `Trámite ${tr.numeroTramite}`);
    } else if (b.accion === 'rechazado') {
      paso('rechazado', String(b.comentario || '').slice(0, 300));
      const m = V.motivoPorCodigo(o.db(), 'traspaso_rechazado');
      avisar(V.observar(o.db(), f, quien(u), { motivo: m, comentario: b.comentario, permisos: b.permisos }));
      evento(f, u, 'Correcciones habilitadas', V.textoCorrecciones(f));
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
      // Alta según el plan: el titular queda activo definitivo si ya se cumple la regla (Plan Único y PMO) y su
      // familia, provisoria por 15 días; Génesis espera la 1.ª cuota (la sigue el módulo Credenciales)
      const r = o.credenciales.altaDesdeFicha(f);
      return Object.assign({ emitidas: r.emitidas, activada: r.activada, provisorias: r.provisorias }, r.falta ? { falta: r.falta } : {}, r.ya ? { ya: true } : {});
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
    f.hashCierre = v.hashActual;
    evento(f, u, 'Cierre definitivo', 'Alta en el padrón, credenciales y comisión');
    const ev = o.eventos.emitir('ficha.aprobada', { fichaId: f.id, numero: f.numero, unidad: V.unidadDe(f).id, modalidad: f.modalidad, planId: f.planId, titular: { nombre: f.titular.nombre, apellido: f.titular.apellido, dni: f.titular.dni, cuit: f.titular.cuit }, capitas: V.personasDe(f).length, broker: f.broker, hashFicha: v.hashActual, override: v.override, aprobadaEn: f.aprobadaEn }, { internos: ['padron', 'credenciales', 'comisiones'], quien: u });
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
    purgarClave(f, u, 'Ficha rechazada');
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
  // Cada 10 minutos: alerta de Fichas demoradas y limpieza de los archivos de «Nueva Ficha» que nunca se guardaron (24 h)
  const timerSla = setInterval(() => { try { revisarSla(); } catch (e) { /* reintenta en la próxima vuelta */ } try { limpiarPrevios(); } catch (e) { /* idem */ } }, 10 * 60000);
  if (timerSla.unref) timerSla.unref();

  /* ---------- Catálogo de motivos (solo el Administrador Principal lo edita) ---------- */
  function materializarMotivos() {
    const lista = L('motivosFicha');
    if (!lista.length) V.MOTIVOS_BASE.forEach((m, i) => lista.push(Object.assign({ activo: true, orden: i, creadoEn: ahora(), creadoPor: 'sistema' }, m)));
    return lista;
  }
  // Una sola vez: «Clave Fiscal de ARCA incorrecta o faltante» ya no se usa para observar (la Clave Fiscal se pide
  // en el Estado 4 y, si no sirve, Administración la vuelve a pedir). Si el Administrador Principal la reactiva, queda.
  (function retirarMotivoArca() {
    const m = L('motivosFicha').find((x) => x.id === 'obs-arca' && !x.revisadoClaveEstado4);
    if (!m) return;
    m.revisadoClaveEstado4 = ahora();
    if (m.activo !== false) Object.assign(m, { activo: false, desactivadoEn: ahora(), desactivadoPor: 'sistema', nota: 'La Clave Fiscal se pide en «4. Cierre y emisión de QR»: si no sirve, Administración la vuelve a pedir.' });
    o.guardar();
  })();
  /**
   * Informe de análisis de la auditoría telefónica (orientativo: nunca aprueba ni rechaza). Con IA, Claude cruza la
   * transcripción, la DDJJ y lo que marcó la auditora con los parámetros de la empresa; sin IA (o si no responde),
   * las reglas de la empresa, y el informe lo dice en la cabecera.
   */
  async function analizarTelefonica(f, u) {
    const e = TEL.entradasAnalisis(o.db(), f);
    const d = o.agente && typeof o.agente.disponible === 'function' ? o.agente.disponible() : { disponible: false, motivo: 'La IA no está configurada en el servidor.' };
    const porReglas = (motivo) => TEL.normalizarInforme(TEL.analisisPorReglas(e), e, { fuente: 'reglas', motivoSinIA: motivo, ahora: ahora(), por: quien(u) });
    if (!d.disponible) return porReglas(d.motivo || 'La IA no está configurada en el servidor.');
    try {
      const raw = await o.agente.extraerJson({ texto: TEL.instruccionesIA(e), esquema: TEL.ESQUEMA_INFORME, maxTokens: 8000, esfuerzo: process.env.SALUD_TELEFONICA_ESFUERZO || 'medium' });
      return TEL.normalizarInforme(raw, e, { fuente: 'ia', modelo: d.modelo || '', ahora: ahora(), por: quien(u) });
    } catch (x) {
      return porReglas(`La IA no respondió (${String((x && x.message) || x).slice(0, 160)}): se aplicaron las reglas de la empresa.`);
    }
  }
  const sinSimular = (b) => (b && b.transcripcionFuente === 'simulada' ? Object.assign({}, b, { transcripcionFuente: 'pegada' }) : b);
  /** Empieza la auditoría (si no estaba empezada) y lo deja en el historial interno. */
  function iniciarTelefonica(f, user) {
    if (TEL.vigente(f)) return TEL.vigente(f);
    const r = TEL.iniciar(o.db(), f, quien(user), { ahora: ahora() });
    evento(f, user, 'Auditoría telefónica iniciada', `Fórmula de preguntas versión ${r.formula.version}`, true);
    return r;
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
    // Auditoría telefónica: su bandeja y nada más (ni eventos, ni SLA, ni motivos, ni lista negra, ni carga de Fichas)
    if (esTelefonica(user)) {
      const mT = ruta.match(/^fichas\/([\w-]+)(?:\/(.+))?$/);
      const libre = ruta === 'fichas/telefonica/config' || (mT && !['motivos', 'aporte-minimo', 'sla', 'verificar', 'previos', 'telefonica'].includes(mT[1]) && (!mT[2] || ['tel-guardar', 'tel-intento', 'tel-analisis', 'telefonica', 'documentos'].includes(mT[2]) || /^documentos\/[\w-]+$/.test(mT[2])));
      if (!libre) throw err(403, 'Tu rol ve solo la bandeja de la auditoría telefónica.');
    }
    // Fórmula de preguntas y parámetros del análisis con IA: los ven las auditoras; los edita solo Dirección (versionados)
    if (ruta === 'fichas/telefonica/config') {
      if (!modelo.veInformeTelefonico(user.rol)) throw err(403, 'La fórmula de la auditoría telefónica es del equipo de Auditoría.');
      const c = TEL.config(o.db());
      const paraRol = () => (user.rol === 'admin' ? TEL.config(o.db()) : Object.assign({}, TEL.config(o.db()), { parametros: [], parametrosOcultos: true, versiones: [] }));
      if (metodo === 'GET') return json(res, 200, { config: paraRol() });
      if (metodo !== 'PUT') throw err(405, 'Método no permitido.');
      if (user.rol !== 'admin') throw err(403, 'La fórmula de preguntas y los parámetros del análisis los edita solo Dirección y administración.');
      const b = (await readJsonBody(req, 256 * 1024)) || {};
      const r = TEL.guardarConfig(o.db(), b, quien(user), { ahora: ahora(), nuevoId: o.uid });
      if (r.formula && !r.formula.sinCambios) o.registrar(user, 'cambio de la fórmula de la auditoría telefónica', { coleccion: 'config', id: 'auditoriaTelefonica', registro: `versión ${c.version} → ${r.formula.version}` });
      if (r.parametros && r.parametros.ok) o.registrar(user, 'cambio de los parámetros del análisis con IA de la auditoría telefónica', { coleccion: 'config', id: 'auditoriaTelefonica', registro: 'parámetros y franja horaria' });
      if (!r.sinCambios) o.guardar();
      return json(res, 200, { config: paraRol(), resultado: r });
    }
    // Eventos y webhooks
    if (ruta === 'eventos' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, { eventos: L('eventos').slice(-200).reverse() }); }
    const mEv = ruta.match(/^eventos\/([\w-]+)\/reintentar$/);
    if (mEv && metodo === 'POST') { if (user.rol !== 'admin') throw err(403, 'Solo Dirección reintenta eventos.'); return json(res, 200, { evento: await o.eventos.reintentar(mEv[1]) }); }
    if (ruta === 'fichas/motivos' || ruta.startsWith('fichas/motivos/')) return rutasMotivos(req, res, ruta, user);
    // Aporte mínimo PMO: lo ven todos (el broker, la regla); lo cambian solo Comercial y ventas y Dirección
    if (ruta === 'fichas/aporte-minimo') {
      if (metodo === 'GET') return json(res, 200, { aporteMinimo: esBroker(user) ? { monto: V.aporteMinimoPmo(o.db()).monto } : V.aporteMinimoPmo(o.db()) });
      if (metodo !== 'PUT') throw err(405, 'Método no permitido.');
      if (!V.ajustaAporteMinimo(user)) throw err(403, 'El aporte mínimo PMO lo cambian solo Comercial y ventas y Dirección.');
      const b = (await readJsonBody(req, 4 * 1024)) || {};
      const r = V.fijarAporteMinimo(o.db(), b.monto, quien(user), { ahora: ahora() });
      // El mismo monto no es un cambio: no se registra
      if (!r.sinCambios) {
        o.registrar(user, 'cambio del aporte mínimo PMO', { coleccion: 'config', id: 'aporteMinimoPmo', registro: `${V.pesos(r.anterior)} → ${V.pesos(r.monto)}` });
        o.guardar();
      }
      return json(res, 200, { aporteMinimo: V.aporteMinimoPmo(o.db()), sinCambios: !!r.sinCambios });
    }
    if (ruta === 'fichas/sla' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, { demoradas: V.demoradas(o.db()).map((f) => ({ id: f.id, numero: f.numero, estado: f.estado, sla: V.sla(f, { db: o.db() }) })) }); }
    // Lista negra: el broker solo sabe si se puede o no (con límite: no sirve para averiguar DNIs)
    if (ruta === 'fichas/verificar' && metodo === 'POST') {
      if (o.limitado(`verificar:${user.id}`, 60, 3600e3)) throw err(429, 'Consultaste muchas veces seguidas. Probá de nuevo en un rato.');
      const b = await readJsonBody(req, 16 * 1024);
      const bloq = V.enListaNegra(o.db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (Array.isArray(b.dnis) ? b.dnis : []).slice(0, 12).map((d) => ({ dni: d })) }));
      return json(res, 200, { bloqueado: bloq.length > 0, mensaje: bloq.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' });
    }
    // Archivos en espera: el DNI (y el resto) se sube desde la Ficha nueva, sin guardar el borrador
    if (ruta === 'fichas/previos' && metodo === 'POST') {
      if (!(esBroker(user) || user.rol === 'admin')) throw err(403, 'Cargan Fichas los brokers.');
      const tipo = url.searchParams.get('tipo');
      const T = V.TIPOS_DOC[tipo];
      if (!T || T.interno || T.generado || /^evidencia/.test(tipo)) throw err(400, 'Tipo de documento inválido.');
      if (o.limitado(`fichas-doc:${user.id}`, 200, 3600e3)) throw err(429, 'Subiste muchos archivos seguidos.');
      limpiarPrevios();
      if (previos().filter((p) => p.usuarioId === user.id).length >= 60) throw err(429, 'Tenés muchos archivos sin guardar: guardá la Ficha o quitá alguno.');
      const reglas = reglasArchivo(tipo, req.headers['content-type']);
      const r = await recibirArchivo(req, reglas.limite);
      const mime = await controlarRecibido(r, reglas);
      const p = { id: r.id, usuarioId: user.id, tipo, nombre: nombreArchivo(url, tipo), mime, tamano: r.tamano, sha256: r.sha256, subidoEn: ahora() };
      previos().push(p);
      // El DNI se lee enseguida: el broker ve el cruce con lo que tipeó antes de guardar
      if (/^dni_(frente|dorso)$/.test(tipo)) { p.estadoLectura = 'pendiente'; cola.push({ previo: p }); setImmediate(() => procesarLecturas().catch(() => {})); }
      o.guardar();
      return json(res, 201, { previo: previoPublico(p) });
    }
    const mPrevio = ruta.match(/^fichas\/previos\/([\w-]+)$/);
    if (mPrevio) {
      const p = previos().find((x) => x.id === mPrevio[1] && x.usuarioId === user.id);
      if (!p) throw err(404, 'Ese archivo ya no está en espera (se guardó o pasaron más de 24 horas).');
      if (metodo === 'GET') return json(res, 200, { previo: previoPublico(p) });
      if (metodo === 'DELETE') { previos().splice(previos().indexOf(p), 1); fs.rm(rutaArchivo(p.id), () => {}); o.guardar(); return json(res, 200, { ok: true }); }
      throw err(405, 'Método no permitido.');
    }
    // Alta de la Ficha (borrador), con los archivos que se subieron en espera
    if (ruta === 'fichas' && metodo === 'POST') {
      if (!(esBroker(user) || user.rol === 'admin')) throw err(403, 'Cargan Fichas los brokers.');
      if (o.limitado(`fichas:${user.id}`, 60, 3600e3)) throw err(429, 'Cargaste muchas Fichas seguidas.');
      const b = await readJsonBody(req, 256 * 1024);
      const d = datosDe(b);
      if (bloqueadaPorListaNegra(d)) { o.registrar(user, 'intento de Ficha con datos en lista negra', { coleccion: 'listaNegra', registro: `CUIT ${d.titular.cuit}` }); throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.'); }
      const n = L('fichas').reduce((m, f) => Math.max(m, Number(String(f.numero).replace(/\D/g, '')) || 0), 0) + 1;
      const f = Object.assign({ id: o.uid('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', broker: yo(user), documentos: [], historial: [], historialInterno: [], transiciones: [], creadoEn: ahora(), estadoDesde: ahora() }, d);
      evento(f, user, 'Ficha creada');
      adjuntarPrevios(f, user, b.previos);
      L('fichas').push(f);
      recalcular(f);
      o.guardar();
      return json(res, 201, { ficha: esBroker(user) ? modelo.fichaParaBroker(f, user) : interna(f) });
    }
    const m = ruta.match(/^fichas\/([\w-]+)(?:\/(.+))?$/);
    if (!m) throw err(404, 'No encontrado.');
    const f = ficha(m[1]);
    if (!verFicha(user, f)) throw err(404, 'No existe esa Ficha.');
    const accion = m[2] || '';
    const vista = () => vistaPara(user, f);
    const cuerpo = (n = 64 * 1024) => readJsonBody(req, n);

    // Edición del broker: en carga, todo; observada, solo lo que habilitó la administrativa (el plan, nunca)
    if (!accion && metodo === 'PUT') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Solo el broker que la cargó la edita.');
      const b = await readJsonBody(req, 256 * 1024);
      const observada = f.estado === 'observada';
      // La sección que el broker estaba editando ya no está habilitada (Auditoría cambió lo que puede corregir): no se guarda
      const sec = b && typeof b.seccion === 'string' ? b.seccion : '';
      if (observada && ['unidad'].concat(V.SECCIONES_DATOS).includes(sec) && !V.brokerPuedeCorregir(f, sec)) throw err(409, V.seccionYaNoHabilitada(sec));
      if (!V.brokerEditaDatos(f)) throw err(409, observada ? V.SIN_DATOS_HABILITADOS : 'Una vez enviada, la Ficha no se puede editar: seguila en el tablero.');
      // Observada: de lo que llega solo se toma lo habilitado; el resto (y lo que firmó el afiliado) queda como estaba
      const d = V.fusionarCorreccion(f, datosDe(b, f));
      if (observada) {
        // El titular no puede quedar sin nombre, ni con un DNI o un CUIL/CUIT que no sirvan
        const pi = V.problemaIdentidadTitular(d.titular);
        if (pi) throw err(400, pi);
      }
      if (bloqueadaPorListaNegra(d)) throw err(403, 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
      const antes = V.huellaPartes(f);
      Object.assign(f, d, { actualizadoEn: ahora() });
      const despues = V.huellaPartes(f);
      if (observada) {
        // Qué secciones tocó (también la confirmación de la DDJJ): sus problemas frenan el reenvío
        V.marcarCorreccion(f, antes, { ahora: ahora(), por: quien(user) });
        if (antes.datos !== despues.datos || antes.ddjj !== despues.ddjj) evento(f, user, 'Datos corregidos tras la observación', [antes.datos !== despues.datos ? 'datos' : '', antes.ddjj !== despues.ddjj ? 'pre-auditoría de la DDJJ' : ''].filter(Boolean).join(' y '));
      }
      recalcular(f);
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (!accion && metodo === 'GET') return json(res, 200, { ficha: vista(), cotizacion: V.cotizar(o.db(), f), stepper: V.stepper(f), sla: esBroker(user) || esTelefonica(user) ? null : V.sla(f, { db: o.db() }), trazabilidad: esBroker(user) || esTelefonica(user) ? null : V.trazabilidad(o.db(), f) });

    // Documentos
    if (accion === 'documentos' && metodo === 'POST') {
      const tipo = url.searchParams.get('tipo');
      const T = V.TIPOS_DOC[tipo];
      if (!T || T.generado || /^evidencia/.test(tipo)) throw err(400, 'Tipo de documento inválido.');
      const interno = T.interno;
      if (esBroker(user)) {
        if (!propia(user, f)) throw err(403, 'No es tu Ficha.');
        if (interno) throw err(403, 'Ese documento lo sube Auditoría.');
        if (!V.brokerPuedeSubir(f, tipo)) throw err(409, !V.subeBroker(f, tipo) ? 'Ese documento no corresponde a esta Ficha.' : (V.ESTADOS[f.estado] || {}).final ? 'La Ficha ya está cerrada.' : V.SIN_DOC_HABILITADO);
      } else if (esTelefonica(user) && tipo !== 'grabacion_auditoria') throw err(403, 'Desde la auditoría telefónica se carga solo el audio de la llamada.');
      else if (!auditaTelefonica(user)) throw err(403, 'Solo Auditoría y Administración agregan documentos a una Ficha enviada.');
      else if (tipo === 'grabacion_auditoria' && (esTelefonica(user) || f.estado === 'auditoria_telefonica')) {
        exigir(f, ['auditoria_telefonica'], 'El audio de la llamada se carga en «2. Auditoría telefónica / Contratos».');
        if (!TEL.corresponde(f)) throw err(409, 'Este plan no lleva auditoría telefónica.');
        if (TEL.estadoDe(f) === 'cerrada') throw err(409, 'La auditoría telefónica ya se cerró: su grabación quedó en el legajo.');
      } else if (tipo === 'qr_arca') {
        exigir(f, ['traspaso'], 'El QR de ARCA se carga en «4. Cierre y emisión de QR», después de la aprobación médica.');
        const ea = V.estadoArca(f);
        if (ea !== 'cargada') throw err(409, ea === 'solicitada' ? 'El broker todavía no cargó la Clave Fiscal ni informó la autogestión.' : 'Primero pedile la Clave Fiscal al broker: «Solicitar Clave Fiscal».');
        const v = verificar(f);
        if (!v.valida) throw err(409, `La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ''}: revisala antes de enviar el QR.`);
      } else if (T.diferido) { if (!V.subeDiferidoInterno(f)) throw err(409, 'La Ficha está rechazada o desistida.'); }
      else if (['traspaso', 'clave_fiscal'].includes(f.estado) ? tipo !== 'comprobante_traspaso' : !['borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica'].includes(f.estado)) throw err(409, 'En esta etapa no se agregan documentos: cambiarían lo que ya se firmó.');
      if (o.limitado(`fichas-doc:${user.id}`, 200, 3600e3)) throw err(429, 'Subiste muchos archivos seguidos.');
      const reglas = reglasArchivo(tipo, req.headers['content-type']);
      const r = await recibirArchivo(req, reglas.limite);
      const mime = await controlarRecibido(r, reglas);
      const d = { id: r.id, tipo, nombre: nombreArchivo(url, tipo), mime, tamano: r.tamano, sha256: r.sha256, subidoPor: user.nombre || user.usuario, subidoPorId: user.id, subidoEn: ahora(), interno: !!interno };
      // Lo diferido que llega después de la carga (DNI de los familiares) no cambia lo que se firmó
      if (T.diferido && f.estado !== 'borrador') d.diferido = true;
      f.documentos.push(d);
      if (UNICOS.includes(tipo)) reemplazar(f, tipo, d);
      sellarArchivo(d);
      evento(f, user, 'Documento subido', `${T.nombre}: ${d.nombre}`, !!interno);
      // El audio de la llamada pasa a ser la grabación de la auditoría telefónica en curso (y no se puede borrar)
      if (tipo === 'grabacion_auditoria' && f.estado === 'auditoria_telefonica' && TEL.corresponde(f)) { iniciarTelefonica(f, user); TEL.vincularGrabacion(f, d, quien(user), { ahora: ahora() }); }
      encolar(f, d);
      recalcular(f);
      const qr = tipo === 'qr_arca' ? await enviarQr(f, user, d, base) : null;
      o.guardar();
      return json(res, 201, { documento: esBroker(user) ? modelo.fichaParaBroker({ documentos: [d], broker: f.broker }, user).documentos[0] : d, qr, ficha: vista() });
    }
    const md = accion.match(/^documentos\/([\w-]+)$/);
    if (md) {
      const d = (f.documentos || []).find((x) => x.id === md[1] && !x.eliminado);
      if (!d || (esBroker(user) && (d.interno || /^evidencia/.test(d.tipo)))) throw err(404, 'Documento no encontrado.');
      // La auditora telefónica abre solo la videollamada del broker, la grabación y la DDJJ en papel
      if (esTelefonica(user) && !['consentimiento', 'grabacion_auditoria', 'ddjj'].includes(d.tipo)) throw err(404, 'Documento no encontrado.');
      if (metodo === 'GET') { o.registrar(user, 'descarga de documento de Ficha', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.nombre}` }); return enviarArchivo(res, d, !!url.searchParams.get('descargar')); }
      if (metodo === 'DELETE') {
        // Legajo inmutable: grabaciones, contratos, DDJJ, QR y evidencia no se borran (ni Dirección)
        if (V.esPermanente(d) || d.generado || d.permanente) { o.registrar(user, 'intento de borrar un documento del legajo', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.nombre}` }); throw err(403, 'Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.'); }
        if (!(propia(user, f) && f.estado === 'borrador')) throw err(403, 'Solo se quitan documentos mientras la Ficha está en carga.');
        Object.assign(d, { eliminado: true, eliminadoEn: ahora(), eliminadoPor: yo(user) });
        recalcular(f);
        o.guardar();
        return json(res, 200, { ok: true });
      }
    }
    if (metodo !== 'POST' && accion !== 'verificar') throw err(405, 'Método no permitido.');

    // «Guardar cambios» de la sección DNI o Documentación: adjunta lo que se subió en espera y quita lo marcado
    if (accion === 'previos') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Solo el broker que la cargó la edita.');
      exigir(f, ['borrador', 'observada'], 'Una vez enviada, la Ficha no se puede editar: seguila en el tablero.');
      const b = await readJsonBody(req, 16 * 1024);
      const quitar = [...new Set(Array.isArray(b.quitar) ? b.quitar.map(String) : [])].slice(0, 40);
      if (quitar.length && f.estado !== 'borrador') throw err(403, 'Solo se quitan documentos mientras la Ficha está en carga.');
      const qs = quitar.map((id) => {
        const d = (f.documentos || []).find((x) => x.id === id && !x.eliminado);
        if (!d || d.interno) throw err(404, 'Documento no encontrado.');
        if (V.esPermanente(d) || d.generado || d.permanente) throw err(403, 'Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.');
        return d;
      });
      const nuevos = adjuntarPrevios(f, user, b.ids);
      qs.forEach((d) => Object.assign(d, { eliminado: true, eliminadoEn: ahora(), eliminadoPor: yo(user) }));
      recalcular(f);
      o.guardar();
      return json(res, 200, { agregados: nuevos.length, quitados: qs.length, ficha: vista() });
    }
    // Envío a Auditoría (y reenvío después de una observación)
    if (accion === 'enviar') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'Envía la Ficha el broker que la cargó.');
      exigir(f, ['borrador', 'observada']);
      recalcular(f);
      const problemas = V.validarEnvio(o.db(), f, hoyAR());
      if (problemas.length) throw err(400, problemas[0], { problemas });
      if (f.estado === 'observada') {
        // Adónde vuelve: si corrigió datos, al Estado 1; si cambió lo firmado, a firmar de nuevo; si no, al mismo paso
        const r = V.destinoReenvio(o.db(), f, verificarFirma);
        if (r.anular) {
          const nAnuladas = V.anularFirmas(o.db(), f, yo(user), ahora());
          if (nAnuladas) evento(f, user, 'Firmas anuladas por la corrección', `${nAnuladas} firma(s): ${r.motivo}`, true);
        }
        if (r.destino === 'en_auditoria' && f.auditoria && f.auditoria.resultado) f.auditoria = { observacion: f.auditoria.observacion || '', anterior: { auditora: f.auditoria.auditora, aprobadaEn: f.auditoria.aprobadaEn, hashDocumento: f.auditoria.hashDocumento } };
        avisar(V.reenviar(f, quien(user), { destino: r.destino, detalle: r.motivo || 'Reenviada con lo pedido' }));
        evento(f, user, 'Reenviada con lo pedido', r.motivo);
        await contratoAutomatico(f, base);
      } else {
        const a = V.asignar(o.db(), auditores(), ahora());
        mover(f, 'enviada', user, 'Ingresada');
        Object.assign(f, { enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, user, 'Ingresada: enviada a Administración de Auditoría', `Turno ${V.TURNOS[a.turno]}`);
        evento(f, user, 'Asignada por turno', a.auditor ? a.auditor.nombre : 'sin auditora del turno', true);
      }
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    // Estado 4: el broker carga la Clave Fiscal que pidió Administración (o informa la autogestión del afiliado)
    if (accion === 'clave-fiscal') {
      if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'La Clave Fiscal la carga el broker de la Ficha.');
      if (o.limitado(`clave-fiscal:${user.id}`, 20, 3600e3)) throw err(429, 'Demasiados intentos seguidos. Probá en un rato.');
      const b = await readJsonBody(req, 8 * 1024);
      const autogestion = b.autogestion === true;
      let cifrada = null;
      if (!autogestion) {
        const problema = V.validarClaveArca(b.clave);
        if (problema) throw err(400, problema);
        cifrada = cifrar(String(b.clave), `arca:${f.id}`);
      }
      const aviso = V.cargarClave(f, quien(user), { autogestion, cifrada, ahora: ahora() });
      evento(f, user, autogestion ? 'Autogestión informada por el broker' : 'Clave Fiscal cargada', autogestion ? 'Autogestión realizada por el afiliado: no se manda el aviso de cambio de clave' : 'Guardada cifrada (AES-256-GCM)');
      avisar(aviso);
      o.registrar(user, autogestion ? 'autogestión de ARCA informada' : 'Clave Fiscal de ARCA cargada (cifrada)', { coleccion: 'fichas', id: f.id, registro: f.numero });
      o.guardar();
      return json(res, 200, { ficha: vista() });
    }
    if (accion === 'verificar' && metodo === 'GET') { if (esBroker(user)) throw err(403, 'Sin acceso.'); return json(res, 200, verificar(f)); }
    if (esBroker(user)) throw err(403, 'Esta acción es interna.');
    const TEL_ACCIONES = ['tel-guardar', 'tel-intento', 'tel-analisis', 'telefonica'];
    if (esTelefonica(user) && !TEL_ACCIONES.includes(accion)) throw err(403, 'Tu rol ve solo la bandeja de la auditoría telefónica.');
    if (TEL_ACCIONES.includes(accion) && !auditaTelefonica(user)) throw err(403, 'La auditoría telefónica la hacen las auditoras telefónicas y Auditoría.');
    const b = await cuerpo(accion === 'tel-guardar' || accion === 'telefonica' ? 200 * 1024 : 64 * 1024);

    // Auditoría telefónica, en vivo: respuestas, aclaraciones, comentarios, origen y transcripción (se guarda sola)
    if (accion === 'tel-guardar') {
      exigir(f, ['auditoria_telefonica']);
      if (o.limitado(`tel-guardar:${user.id}`, 2000, 3600e3)) throw err(429, 'Demasiados guardados seguidos. Probá en un rato.');
      iniciarTelefonica(f, user);
      TEL.guardarAvance(f, sinSimular(b), quien(user), { ahora: ahora() });
      o.guardar();
      return json(res, 200, { ficha: vista(), desactualizado: TEL.desactualizado(o.db(), f) });
    }
    // Enchufe 2: cada intento de llamado (fecha y hora del servidor, canal, resultado y preaviso por WhatsApp)
    if (accion === 'tel-intento') {
      exigir(f, ['auditoria_telefonica']);
      if (o.limitado(`tel-intento:${user.id}`, 300, 3600e3)) throw err(429, 'Registraste muchos intentos seguidos.');
      iniciarTelefonica(f, user);
      const i = TEL.registrarIntento(o.db(), f, b, quien(user), { ahora: ahora() });
      const res0 = (TEL.RESULTADOS_INTENTO.find((x) => x.id === i.resultado) || {}).nombre || i.resultado;
      evento(f, user, 'Intento de llamado', `${i.numero}.º intento · ${res0}${i.preaviso === 'enviado' ? ' · preaviso por WhatsApp' : ''}${i.reprogramadoPara ? ` · reprogramado para el ${fechaHoraAR(i.reprogramadoPara)}` : ''}${i.fueraDeFranja ? ' · fuera de la franja' : ''}`, true);
      o.guardar();
      return json(res, 200, { intento: i, ficha: vista() });
    }
    // Informe de análisis IA (orientativo): cruza el audio (su transcripción), la DDJJ y lo que marcó la auditora
    if (accion === 'tel-analisis') {
      exigir(f, ['auditoria_telefonica']);
      const r = TEL.vigente(f);
      if (!r || r.estado !== 'en_curso') throw err(409, r ? 'La auditoría telefónica ya se cerró: el informe quedó en el legajo.' : 'Primero empezá la auditoría.');
      if (o.limitado(`tel-analisis:${user.id}`, 30, 3600e3)) throw err(429, 'Pediste muchos análisis seguidos. Probá en un rato.');
      const inf = await analizarTelefonica(f, user);
      TEL.guardarInforme(f, inf);
      evento(f, user, 'Informe orientativo de la auditoría telefónica', `${TEL.SEMAFORO[inf.semaforo].nombre} · ${inf.fuente === 'ia' ? 'con IA' : 'sin IA (reglas de la empresa)'}`, true);
      o.guardar();
      return json(res, 200, { informe: inf, ficha: vista() });
    }
    // Sobre una auditoría no conforme decide Auditoría comercial: seguir (con el motivo) o pedir una nueva
    if (accion === 'tel-decidir') {
      if (!audita(user)) throw err(403, 'Sobre una auditoría telefónica no conforme decide Auditoría comercial o Dirección.');
      const d = TEL.decidir(f, b, quien(user), { ahora: ahora() });
      let firma = null;
      if (d.accion === 'continuar') {
        mover(f, V.siguiente(f), user, 'Auditoría telefónica no conforme: Auditoría comercial decidió seguir');
        evento(f, user, 'Decisión sobre la auditoría telefónica', `Sigue: ${d.motivo}`, true);
        firma = await contratoAutomatico(f, base);
      } else evento(f, user, 'Decisión sobre la auditoría telefónica', `Nueva auditoría pedida: ${d.motivo}`, true);
      o.registrar(user, 'decisión sobre la auditoría telefónica no conforme', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${d.accion === 'continuar' ? 'sigue' : 'nueva auditoría'}` });
      o.guardar();
      return json(res, 200, { ficha: vista(), decision: d, firma });
    }

    if (accion === 'tomar') {
      if (!audita(user)) throw err(403, 'Solo Auditoría toma Fichas.');
      exigir(f, ['enviada', 'en_auditoria']);
      if (f.estado === 'enviada') mover(f, 'en_auditoria', user, 'Tomada por Administración de Auditoría');
      Object.assign(f, { asignadaA: { id: user.id, nombre: user.nombre || user.usuario }, tomadaEn: ahora() });
      evento(f, user, 'Tomada por Auditoría', '', true);
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    if (accion === 'predictamen') { if (!audita(user) && !esMedico(user)) throw err(403, 'Solo Auditoría.'); (f.documentos || []).filter((d) => ESQUEMAS[d.tipo] && V.vigente(d) && d.estadoLectura !== 'leido').forEach((d) => encolar(f, d)); recalcular(f); o.guardar(); return json(res, 200, { preDictamen: f.preDictamen, cruceDni: f.cruceDni }); }
    // Estado 1: control de documentación y aportes → enrutamiento según el plan
    if (accion === 'fase1' || accion === 'ingreso') {
      if (!audita(user)) throw err(403, 'El control de documentación y aportes es de Administración de Auditoría.');
      exigir(f, ['enviada', 'en_auditoria', 'auditoria_medica']);
      recalcular(f);
      let firma = null;
      if (b.resultado === 'observar') {
        const r = V.observar(o.db(), f, quien(user), { motivoId: b.motivoId, comentario: b.comentario, permisos: b.permisos });
        avisar(r);
        evento(f, user, 'Observada', f.observacion.motivo);
        evento(f, user, 'Correcciones habilitadas', V.textoCorrecciones(f));
      } else if (b.resultado === 'aprobar') {
        if (V.faltantes(f).length) throw err(400, `Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`);
        if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw err(409, 'Hay datos en la lista negra.');
        const ck = b.checklist || {};
        const control = V.checklistIngreso(f);
        const falta = control.filter(([k]) => ck[k] !== true);
        if (falta.length) throw err(400, `Para aprobar, tildá todo el control: ${falta.map((x) => x[1]).join(' · ')}.`);
        if (f.estado === 'enviada') mover(f, 'en_auditoria', user, 'Tomada por Administración de Auditoría');
        // Quién aprobó los papeles, cuándo y la huella de la Ficha que aprobó (trazabilidad del legajo)
        f.auditoria = Object.assign(f.auditoria || {}, { checklist: control.reduce((a, [k]) => Object.assign(a, { [k]: true }), {}), auditora: yo(user), resultado: 'aprobada', aprobadaEn: ahora() });
        delete f.auditoria.anterior;
        f.auditoria.hashDocumento = V.hashFicha(o.db(), f);
        mover(f, V.siguiente(f), user, 'Documentación y aportes controlados');
        evento(f, user, 'Revisión administrativa aprobada', `Documentación aprobada · pasa a: ${V.etapaDe(f).nombre} (${V.ESTADOS[f.estado].nombre})`);
        firma = await contratoAutomatico(f, base);
      } else throw err(400, 'Resultado inválido.');
      o.guardar();
      return json(res, 200, { ficha: interna(f), firma });
    }
    if (accion === 'observar') {
      if (!(audita(user) || esMedico(user))) throw err(403, 'Observan una Ficha Auditoría o el Médico Auditor.');
      avisar(V.observar(o.db(), f, quien(user), { motivoId: b.motivoId, comentario: b.comentario, permisos: b.permisos }));
      evento(f, user, 'Observada', f.observacion.motivo);
      evento(f, user, 'Correcciones habilitadas', V.textoCorrecciones(f));
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Observada: la administrativa cambia lo que el broker puede corregir (secciones y documentos)
    if (accion === 'permisos') {
      if (!(audita(user) || esMedico(user))) throw err(403, 'Lo que puede corregir el broker lo habilita Auditoría.');
      exigir(f, ['observada'], 'La Ficha no está observada.');
      V.habilitarCorrecciones(f, quien(user), b.permisos, { ahora: ahora() });
      evento(f, user, 'Correcciones habilitadas', V.textoCorrecciones(f));
      o.registrar(user, 'cambio de lo que puede corregir el broker', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${V.textoCorrecciones(f)}`.slice(0, 200) });
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    if (accion === 'rechazar' || accion === 'no-aprobar') return json(res, 200, { listaNegra: rechazar(f, user, b), ficha: interna(f) });
    if (accion === 'desistir') {
      if (!audita(user)) throw err(403, 'Solo Auditoría.');
      if (V.ESTADOS[f.estado].final) throw err(409, 'La Ficha ya está cerrada.');
      mover(f, 'desistida', user, String(b.motivo || '').slice(0, 300));
      f.cerradaEn = ahora();
      purgarClave(f, user, 'Ficha desistida');
      evento(f, user, 'Desistida', String(b.motivo || '').slice(0, 300));
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Estado 2: cierre de la auditoría telefónica (Plan Único, Híbrido y PMO). La hace una auditora: llamada propia
    // grabada, o la videollamada que aportó el broker («Videollamada aportada por el broker» y quién la auditó).
    // Queda «Auditoría telefónica realizada por …», el origen, la fecha y hora y el hash; el informe IA va adjunto.
    // Conforme: sigue sola. No conforme: queda en la etapa y decide Auditoría comercial (seguir, nueva auditoría,
    // observar o rechazar)
    if (accion === 'telefonica') {
      exigir(f, ['auditoria_telefonica']);
      const r0 = TEL.vigente(f);
      if (!r0 || r0.estado !== 'en_curso') throw err(409, r0 ? 'La auditoría telefónica ya se cerró.' : 'Primero completá la auditoría en la pantalla de la auditora.');
      if (b.avance && typeof b.avance === 'object') TEL.guardarAvance(f, sinSimular(b.avance), quien(user), { ahora: ahora() });
      const pr = TEL.problemasCierre(f, b.resultado);
      if (pr.length) throw err(400, pr[0], { problemas: pr });
      // El informe orientativo va siempre adjunto al legajo: si falta o quedó viejo, se genera ahora
      if (!r0.informeIA || TEL.desactualizado(o.db(), f)) {
        const inf = await analizarTelefonica(f, user);
        TEL.guardarInforme(f, inf);
        evento(f, user, 'Informe orientativo de la auditoría telefónica', `${TEL.SEMAFORO[inf.semaforo].nombre} · ${inf.fuente === 'ia' ? 'con IA' : 'sin IA (reglas de la empresa)'}`, true);
      }
      const c = TEL.cerrar(f, { resultado: b.resultado }, quien(user), { ahora: ahora() });
      const broker = c.origenAuditoria === 'videollamada_broker';
      let firma = null;
      if (c.resultado === 'conforme') mover(f, V.siguiente(f), user, broker ? 'Videollamada del broker auditada: conforme' : 'Auditoría telefónica conforme');
      evento(f, user, 'Auditoría telefónica', `${broker ? `Videollamada aportada por el broker (${f.telefonica.aportadaPor.nombre})` : 'Llamada de la auditora'} · ${c.resultado === 'conforme' ? `conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'no conforme · decide Auditoría comercial'} · hash ${c.hash.slice(0, 12)}…`, true);
      o.registrar(user, 'cierre de la auditoría telefónica', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${TEL.RESULTADOS_CIERRE[c.resultado]} · ${c.hash}` });
      if (c.resultado === 'conforme') firma = await contratoAutomatico(f, base);
      o.guardar();
      return json(res, 200, { ficha: vista(), cierre: c, firma });
    }
    // Estado 2: contrato + DDJJ al afiliado (Híbrido, Directo y PMO). Salen solos; esto los reenvía
    if (accion === 'enviar-firma') { if (!audita(user)) throw err(403, 'Solo Auditoría envía el contrato y la DDJJ.'); return json(res, 200, await enviarAFirma(f, user, base)); }
    // Estado 3: sello de la auditora, aprobación del Médico Auditor u override del Administrador Principal
    if (accion === 'firmar') return json(res, 200, { firma: firmarInterna(f, user, b), ficha: interna(f) });
    if (accion === 'override') return json(res, 200, { firma: override(f, user, b), ficha: interna(f) });
    if (accion === 'reiniciar-firmas') {
      // Si el contenido cambió (la verificación lo muestra), las firmas se anulan (quedan en el legajo) y se vuelve a la primera etapa
      if (!(audita(user) || esMedico(user))) throw err(403, 'Solo Auditoría.');
      exigir(f, ['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'clave_fiscal', 'por_aprobar']);
      if (f.override && !esAdminPrincipal(user)) throw err(403, 'La aprobó el Administrador Principal (override): solo él reinicia esas firmas.');
      if (String(b.motivo || '').trim().length < 5) throw err(400, 'Explicá por qué se reinician las firmas.');
      V.anularFirmas(o.db(), f, yo(user), ahora());
      mover(f, V.ESTADO_FIRMA[V.etapasFirma(f)[0]], user, 'Firmas reiniciadas');
      evento(f, user, 'Firmas reiniciadas', String(b.motivo).slice(0, 300), true);
      const firma = await contratoAutomatico(f, base);
      o.guardar();
      return json(res, 200, { ficha: interna(f), firma });
    }
    // Estado 4: Administración pide la Clave Fiscal al broker (después del Médico Auditor o del override)
    if (accion === 'solicitar-clave') {
      if (!audita(user)) throw err(403, 'La Clave Fiscal la pide Administración.');
      const r = V.solicitarClave(f, quien(user), { comentario: b.comentario, ahora: ahora() });
      if (r.habiaClave) evento(f, user, 'Clave Fiscal destruida', 'Se volvió a pedir: la anterior se borró.', true);
      evento(f, user, 'Clave Fiscal solicitada', f.arca.comentario || 'Completala en la Ficha: la Clave Fiscal de ARCA o la autogestión del afiliado.');
      avisar(r.aviso);
      o.registrar(user, 'Clave Fiscal solicitada al broker', { coleccion: 'fichas', id: f.id, registro: f.numero });
      o.guardar();
      return json(res, 200, { ficha: interna(f) });
    }
    // Medio de pago (solo Génesis, con la Ficha Aprobada): enlace seguro al afiliado y adhesión. Simulado: todavía no
    // hay una pasarela de pago conectada, así que no sale ningún mensaje; queda registrado quién, cuándo y por dónde saldría
    if (accion === 'enlace-pago') {
      if (!audita(user)) throw err(403, 'El enlace de pago lo envía Administración.');
      const r = V.enviarEnlacePago(f, quien(user), { ahora: ahora() });
      evento(f, user, r.reenvio ? 'Enlace seguro de pago reenviado' : 'Enlace seguro de pago enviado', `${V.modalidadPagoDe(f).nombre} · ${V.canalesTexto(r.canales)} (simulado: sin pasarela de pago conectada)`);
      o.registrar(user, 'enlace seguro de pago al afiliado', { coleccion: 'fichas', id: f.id, registro: `${f.numero} · ${V.modalidadPagoDe(f).nombre}` });
      o.guardar();
      return json(res, 200, { ficha: interna(f), canales: r.canales, mensaje: r.mensaje, simulado: true });
    }
    if (accion === 'adhesion-pago') {
      if (!audita(user)) throw err(403, 'La adhesión del medio de pago la registra Administración.');
      V.registrarAdhesion(f, quien(user), { ahora: ahora() });
      evento(f, user, 'Medio de pago adherido', `${V.modalidadPagoDe(f) ? V.modalidadPagoDe(f).nombre : 'Modalidad sin detalle'} (simulado)`);
      o.registrar(user, 'adhesión del medio de pago', { coleccion: 'fichas', id: f.id, registro: f.numero });
      o.guardar();
      return json(res, 200, { ficha: interna(f), simulado: true });
    }
    if (accion === 'traspaso') { if (!audita(user)) throw err(403, 'Solo Administración gestiona el traspaso.'); return json(res, 200, { traspaso: traspaso(f, user, b, base), ficha: interna(f) }); }
    if (accion === 'aprobar') { if (!audita(user)) throw err(403, 'El cierre definitivo es de Administración.'); const r = aprobar(f, user); return json(res, 200, { ficha: interna(r.ficha), evento: r.evento }); }
    // Clave Fiscal: solo Administración y Auditoría, con motivo, y queda registrado
    if (accion === 'clave-arca') {
      if (!audita(user)) throw err(403, 'La Clave Fiscal la ve solo Administración.');
      if (String(b.motivo || '').trim().length < 5) throw err(400, 'Indicá para qué necesitás ver la Clave Fiscal.');
      if (!f.arca || !f.arca.clave) throw err(404, f.arca && f.arca.purgadaEn ? 'La Clave Fiscal ya se destruyó.' : f.arca && f.arca.autogestion ? 'El afiliado hizo la autogestión: no hay Clave Fiscal.' : 'La Ficha no tiene Clave Fiscal guardada.');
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
        if (o.limitado(`qr-arca:${ipDe(req)}`, 60, 3600e3)) { fail(res, 429, 'Demasiados pedidos.'); return true; }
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
        const NOMBRES = { afiliado: 'afiliado', auditora: 'auditora', medico: 'Médico Auditor', override: 'Administrador Principal (override)' };
        const quienes = v ? v.eslabones.map((x) => NOMBRES[x.etapa] || x.etapa).join(', ').replace(/, ([^,]*)$/, ' y $1') : '';
        const html = `<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verificación de Ficha</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#111}h1{font-size:22px}.ok{color:#0a7a5a}.mal{color:#b3261e}code{font-size:13px;word-break:break-all}</style></head><body><h1 class="${ok ? 'ok' : 'mal'}">${ok ? 'Ficha válida' : 'No se pudo verificar'}</h1>${f ? `<p>Ficha <strong>${f.numero}</strong> · titular ${ini(f.titular.nombre)}. ${ini(f.titular.apellido)}. · ${V.planCorto(f)}</p><p>${ok ? `El documento no cambió desde que se firmó y la cadena de firmas (${quienes}) verifica.` : 'El código no coincide o el documento cambió después de firmarse.'}</p><p>Huella: <code>${v.hashActual}</code></p>` : '<p>No existe una Ficha con ese número.</p>'}</body></html>`;
        res.writeHead(f ? 200 : 404, Object.assign({}, o.http.SECURITY_HEADERS || {}, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }));
        res.end(html);
        return true;
      }
      if (o.limitado(`firma-afiliado:${ipDe(req)}`, 120, 3600e3)) { fail(res, 429, 'Demasiados pedidos.'); return true; }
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
