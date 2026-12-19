/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales digitales (servidor)
   ---------------------------------------------------------------------------
   · Emisión para los afiliados activos del módulo Comercial y su grupo
     familiar; renovación SOLO por validación de datos.
   · Token numérico de 6 dígitos, de un solo uso, válido 5 minutos (se guarda
     solo su HMAC) y QR dinámico TOTP (RFC 6238, SHA-256, 30 s). El secreto de
     cada credencial se deriva de una clave maestra + id + versión: no se
     guarda, y al renovar o «renovar claves» (versión nueva) el QR anterior
     deja de servir.
   · Credencial para modo sin conexión firmada con Ed25519 (la App verifica
     que no la hayan alterado con la clave pública).
   · Revisión de vencimientos programada (cada hora) e idempotente: marca las
     vencidas, anula sus tokens y avisa por email y WhatsApp, con reintentos.
   · API para la App del afiliado (/api/app/v1, sesión con código por email o
     SMS) y para prestadores (/api/validacion/v1, clave por prestador).
   · Datos propios en data/credenciales/: claves, sesiones de la App y accesos
     de prestadores. Todo lo demás vive en la base del sistema.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../js/core/credenciales.js');
const { fechas } = require('../js/core/calculos.js');
const whatsapp = require('./whatsapp.js');
const { crearAltas } = require('./credenciales-alta.js');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const hashCorto = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const MAX_TOKENS = 20000;      // historial de tokens que se conserva
const MAX_VALIDACIONES = 20000;

/**
 * @param {object} o
 * @param {string} o.dir carpeta propia (data/credenciales)
 * @param {() => object} o.db base actual
 * @param {(ops: object[]) => void} o.aplicar aplica operaciones del sistema sobre la base
 * @param {() => void} o.guardar guarda la base
 * @param {(user, accion, detalle) => void} o.registrar registro de actividad
 * @param {(clave, max, ms) => boolean} o.limitado límite de frecuencia
 * @param {object} o.mensajeria server/mensajeria.js
 * @param {(prefijo) => string} o.uid
 * @param {object} o.http { json, fail, readBody, readJsonBody, SECURITY_HEADERS }
 * @param {(buf, meta) => object} [o.guardarArchivo] guarda un archivo en documentos (papeles del enlace seguro)
 * @param {string} [o.urlLocal] dirección del servidor para los enlaces si no hay SALUD_URL_PUBLICA
 */
function crearCredenciales(o) {
  const DIR = o.dir;
  fs.mkdirSync(DIR, { recursive: true });
  const { json, fail, readBody, readJsonBody, SECURITY_HEADERS } = o.http;
  const hoy = () => fechas.hoy();
  const cfg = () => C.config(o.db());
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };

  /* ---------- Claves ---------- */
  // Clave maestra (HMAC): de SALUD_CREDENCIALES_CLAVE o generada una vez y guardada con permisos 600
  function claveMaestra() {
    if (process.env.SALUD_CREDENCIALES_CLAVE) return crypto.createHash('sha256').update(process.env.SALUD_CREDENCIALES_CLAVE).digest();
    const f = path.join(DIR, 'clave-maestra');
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64');
  }
  const MAESTRA = claveMaestra();
  // Par de claves Ed25519 para firmar la credencial sin conexión
  function parFirma() {
    const fPriv = path.join(DIR, 'firma-ed25519.pem');
    if (!fs.existsSync(fPriv)) {
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      fs.writeFileSync(fPriv, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    }
    const privada = crypto.createPrivateKey(fs.readFileSync(fPriv, 'utf8'));
    const publica = crypto.createPublicKey(privada);
    const pem = publica.export({ type: 'spki', format: 'pem' });
    return { privada, publicaPem: pem, claveId: `ed25519-${hashCorto(pem).slice(0, 12)}` };
  }
  const FIRMA = parFirma();
  const hmac = async (k, m) => new Uint8Array(crypto.createHmac('sha256', Buffer.from(k)).update(Buffer.from(m)).digest());
  const secretoQR = (cred) => crypto.createHmac('sha256', MAESTRA).update(`qr:${cred.id}:${cred.version || 1}`).digest();
  const hashToken = (credId, codigo) => crypto.createHmac('sha256', MAESTRA).update(C.mensajeToken(credId, codigo)).digest('hex');
  const iguales = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  /* ---------- Utilidades ---------- */
  const credencial = (id) => L('credenciales').find((c) => c.id === id) || null;
  const titular = (id) => C.titularDe(o.db(), id);
  const empresa = () => ((o.db().config || {}).empresa || {}).nombre || 'Tu prepaga';
  function anularTokens(credIds, motivo = 'anulado') {
    const set = new Set(credIds);
    L('tokensCredencial').forEach((t) => { if (set.has(t.credencialId) && t.estado === 'vigente') Object.assign(t, { estado: 'anulado', motivo }); });
  }
  function recortar(col, max) { const l = L(col); if (l.length > max) l.splice(0, l.length - max); }

  /* ---------- Altas por plan, provisorias, robot de avisos y enlace seguro (server/credenciales-alta.js) ---------- */
  const altas = crearAltas({
    db: o.db, aplicar: o.aplicar, guardar: o.guardar, registrar: o.registrar, limitado: o.limitado, uid: o.uid,
    cfg, empresa, intentar: (aviso, msg) => intentar(aviso, msg), anularTokens: (ids, motivo) => anularTokens(ids, motivo),
    guardarArchivo: o.guardarArchivo || (() => { throw err(503, 'El servidor no tiene dónde guardar archivos.'); }), urlLocal: o.urlLocal || '',
    http: { json, fail, readBody, readJsonBody }
  });

  /* ---------- Emisión ---------- */
  function emitir(user, afiliadoIds) {
    const r = C.opsEmitir(o.db(), { hoy: hoy(), afiliadoIds: afiliadoIds && afiliadoIds.length ? afiliadoIds : null, nuevoId: o.uid, usuario: user.usuario });
    if (r.ops.length) { o.aplicar(r.ops); o.guardar(); o.registrar(user, 'emisión de credenciales digitales', { coleccion: 'credenciales', registro: `${r.emitidas} credenciales` }); }
    return { emitidas: r.emitidas };
  }

  /* ---------- Token numérico ---------- */
  function generarToken(cred, { origen, dispositivo = '', quien = '' }) {
    const estado = C.estadoEfectivo(o.db(), cred, hoy());
    if (!C.valida(estado)) throw err(409, `La credencial está ${C.etiqueta(estado).toLowerCase()}: no se pueden generar tokens.`);
    if (o.limitado(`token:${cred.id}`, 10, 15 * 60000)) throw err(429, 'Se generaron muchos tokens seguidos. Esperá unos minutos.');
    anularTokens([cred.id], 'reemplazado por uno nuevo');
    const codigo = String(crypto.randomInt(0, 10 ** C.TOKEN_DIGITOS)).padStart(C.TOKEN_DIGITOS, '0');
    const ahora = Date.now();
    const t = {
      id: o.uid('tok'), credencialId: cred.id, afiliadoId: cred.afiliadoId, numero: cred.numero,
      codigoHash: hashToken(cred.id, codigo), creadoEn: new Date(ahora).toISOString(), venceEn: new Date(ahora + cfg().tokenMinutos * 60000).toISOString(),
      estado: 'vigente', origen, dispositivo: String(dispositivo).slice(0, 80), generadoPor: quien, intentosFallidos: 0, usadoEn: null, usadoPor: null
    };
    L('tokensCredencial').push(t);
    recortar('tokensCredencial', MAX_TOKENS);
    o.guardar();
    return { codigo, venceEn: t.venceEn, minutos: cfg().tokenMinutos, tokenId: t.id };
  }

  /* ---------- QR (el panel lo pide al servidor; la App lo calcula con su secreto) ---------- */
  async function qrActual(cred) {
    const estado = C.estadoEfectivo(o.db(), cred, hoy());
    if (!C.valida(estado)) return { estado, texto: null };
    const pasoSeg = cfg().qrSegundos;
    const { codigo, paso } = await C.totp(secretoQR(cred), { pasoSeg, hmac });
    return { estado, texto: C.textoQR(cred.numero, paso, codigo), pasoSeg, venceEn: new Date((paso + 1) * pasoSeg * 1000).toISOString() };
  }

  /* ---------- Validación (prestador o personal) ---------- */
  const usadosQR = new Map(); // `${credId}:${paso}` → quién lo validó (un QR sirve en un solo prestador)
  setInterval(() => { const lim = Math.floor(Date.now() / 1000 / 30) - 10; usadosQR.forEach((v, k) => { if (Number(k.split(':')[1]) < lim) usadosQR.delete(k); }); }, 120000).unref();
  async function validar(entrada, quien) {
    const db = o.db();
    const h = hoy();
    const registro = { id: o.uid('val'), fecha: new Date().toISOString(), metodo: entrada.qr ? 'qr' : 'token', prestadorId: quien.prestadorId || null, prestadorNombre: quien.prestadorNombre || '', usuario: quien.usuario || '', ip: quien.ip || '' };
    const terminar = (valida, motivo, cred, mostrar) => {
      Object.assign(registro, { resultado: valida ? 'aprobada' : 'rechazada', motivo, credencialId: cred ? cred.id : null, afiliadoId: cred ? cred.afiliadoId : null, numero: cred ? cred.numero : String(entrada.numero || '').slice(0, 30) });
      L('validacionesCredencial').push(registro);
      recortar('validacionesCredencial', MAX_VALIDACIONES);
      o.guardar();
      return { valida, motivo, metodo: registro.metodo, fecha: registro.fecha, afiliado: mostrar && cred ? C.datosPrestador(db, cred, h) : null, cobertura: !valida && cred ? C.coberturaBloqueada(db, cred, h) : null };
    };
    let cred;
    let qr = null;
    if (entrada.qr) {
      qr = C.leerQR(entrada.qr);
      if (!qr) return terminar(false, 'El código no es un QR de credencial del sistema.', null, false);
      cred = C.porNumero(db, qr.numero);
    } else {
      if (!entrada.numero || !C.limpiarToken(entrada.token)) throw err(400, 'Escribí el número de afiliado y el token.');
      cred = C.porNumero(db, entrada.numero);
    }
    if (!cred) return terminar(false, 'No existe una credencial con ese número.', null, false);
    const estado = C.estadoEfectivo(db, cred, h);
    if (!C.valida(estado)) return terminar(false, C.motivoNoValida(estado), cred, false);
    if (qr) {
      const paso = await C.verificarTotp(secretoQR(cred), qr.codigo, { pasoSeg: cfg().qrSegundos, ventana: 1, hmac, pasoIndicado: qr.paso });
      if (paso == null) return terminar(false, 'El QR venció o no es válido: pedile al afiliado que lo muestre de nuevo.', cred, false);
      const clave = `${cred.id}:${paso}`;
      const quienKey = quien.prestadorId || quien.usuario || 'panel';
      if (usadosQR.has(clave) && usadosQR.get(clave) !== quienKey) return terminar(false, 'Ese QR ya se usó en otro prestador. Pedile al afiliado que espere el próximo.', cred, false);
      usadosQR.set(clave, quienKey);
      return terminar(true, 'Identidad validada con el QR.', cred, true);
    }
    const t = L('tokensCredencial').filter((x) => x.credencialId === cred.id && x.estado === 'vigente').sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)))[0];
    if (!t) return terminar(false, 'No hay un token vigente para esa credencial: el afiliado tiene que generar uno.', cred, false);
    if (Date.parse(t.venceEn) < Date.now()) { t.estado = 'vencido'; return terminar(false, 'El token venció: el afiliado tiene que generar uno nuevo.', cred, false); }
    if (!iguales(t.codigoHash, hashToken(cred.id, entrada.token))) {
      t.intentosFallidos = (t.intentosFallidos || 0) + 1;
      if (t.intentosFallidos >= 5) Object.assign(t, { estado: 'anulado', motivo: 'demasiados intentos fallidos' });
      return terminar(false, t.estado === 'anulado' ? 'Token incorrecto. Por seguridad se anuló: el afiliado tiene que generar uno nuevo.' : 'Token incorrecto.', cred, false);
    }
    Object.assign(t, { estado: 'usado', usadoEn: new Date().toISOString(), usadoPor: quien.prestadorNombre || quien.usuario || '' });
    return terminar(true, 'Identidad validada con el token.', cred, true);
  }

  /* ---------- Revisión de vencimientos (tarea programada) ---------- */
  let revisando = null;
  let ultimaRevision = readJson(path.join(DIR, 'revision.json'), null);
  async function enviarAvisos({ tipo, afiliadoId, credencialIds }) {
    const db = o.db();
    const a = titular(afiliadoId);
    if (!a) return [];
    const miembros = C.miembros(a);
    const creds = credencialIds.map(credencial).filter(Boolean).map((c) => ({ id: c.id, numero: c.numero, vencimiento: c.vencimiento, nombre: (miembros.find((m) => m.miembroId === c.miembroId) || {}).nombre || '' }));
    const msg = C.mensajeAviso(tipo, { titular: a, credenciales: creds, empresa: empresa(), portal: cfg().portal || '' });
    const canales = [];
    if (cfg().canales.email) canales.push({ canal: 'email', destino: o.mensajeria.emailValido(a.email) ? String(a.email).trim() : '' });
    if (cfg().canales.whatsapp) { const cel = o.mensajeria.normalizarCelular(a.telefono); canales.push({ canal: 'whatsapp', destino: o.mensajeria.celularValido(cel) ? cel : '' }); }
    const out = [];
    for (const c of canales) {
      const aviso = { id: o.uid('avi'), tipo, canal: c.canal, afiliadoId, credencialIds, destino: c.destino ? o.mensajeria.enmascarar(c.canal === 'email' ? 'email' : 'sms', c.destino) : '', estado: 'pendiente', detalle: '', mensajeId: '', intentos: 0, fecha: new Date().toISOString(), ultimoIntento: null, _destino: c.destino };
      await intentar(aviso, msg);
      L('avisosCredencial').push(aviso);
      out.push(aviso);
    }
    void db;
    return out;
  }
  async function intentar(aviso, msg) {
    const destino = aviso._destino;
    aviso.intentos += 1;
    aviso.ultimoIntento = new Date().toISOString();
    if (!destino) { Object.assign(aviso, { estado: 'sin_destino', detalle: aviso.canal === 'email' ? 'El titular no tiene email cargado.' : 'El titular no tiene un celular válido para WhatsApp.' }); return; }
    try {
      const r = aviso.canal === 'email' ? await o.mensajeria.enviarEmail(destino, { asunto: msg.asunto, texto: msg.texto, html: undefined }) : await whatsapp.enviarPlantilla(destino, msg.whatsapp, msg.texto);
      Object.assign(aviso, { estado: r.modo === 'consola' ? 'simulado' : 'enviado', detalle: r.modo === 'consola' ? 'Canal sin configurar: el mensaje quedó en la consola del servidor.' : r.proveedor ? `Enviado por ${r.proveedor === 'meta' ? 'WhatsApp Cloud API' : r.proveedor}` : 'Enviado', mensajeId: r.id || '' });
    } catch (e) {
      Object.assign(aviso, { estado: 'error', detalle: String(e.message).slice(0, 300) });
    }
  }
  /** Reintenta hasta 3 veces los avisos de vencimiento que fallaron (con al menos 1 hora entre intentos). Los del robot los reintenta su barrido. */
  async function reintentar() {
    const ahora = Date.now();
    const pendientes = L('avisosCredencial').filter((a) => !a.robot && a.estado === 'error' && a.intentos < 3 && a._destino && (!a.ultimoIntento || ahora - Date.parse(a.ultimoIntento) > 3600000));
    for (const a of pendientes) {
      const t = titular(a.afiliadoId);
      if (!t) continue;
      const miembros = C.miembros(t);
      const creds = a.credencialIds.map(credencial).filter(Boolean).map((c) => ({ numero: c.numero, vencimiento: c.vencimiento, nombre: (miembros.find((m) => m.miembroId === c.miembroId) || {}).nombre || '' }));
      await intentar(a, C.mensajeAviso(a.tipo, { titular: t, credenciales: creds, empresa: empresa(), portal: cfg().portal || '' }));
    }
    return pendientes.length;
  }
  /**
   * Revisión completa. Es idempotente (cada aviso queda marcado en la credencial), así que se puede
   * correr cada hora, al arrancar y a mano desde el panel sin duplicar mensajes.
   */
  async function revisarVencimientos({ user = null, motivo = 'programada' } = {}) {
    if (revisando) return revisando;
    revisando = (async () => {
      const r = C.revisar(o.db(), hoy());
      if (r.ops.length) o.aplicar(r.ops);
      const vencidas = r.ops.filter((x) => x.patch.estado === 'vencida').map((x) => x.id);
      anularTokens(vencidas, 'credencial vencida');
      const avisos = [];
      for (const av of r.avisos) avisos.push(...await enviarAvisos(av));
      const reintentos = await reintentar();
      ultimaRevision = { fecha: new Date().toISOString(), motivo, vencidas: vencidas.length, porVencer: r.avisos.filter((x) => x.tipo === 'por_vencer').reduce((s, x) => s + x.credencialIds.length, 0), avisos: avisos.length, enviados: avisos.filter((x) => x.estado === 'enviado').length, errores: avisos.filter((x) => x.estado === 'error').length, reintentos };
      writeJsonAtomic(path.join(DIR, 'revision.json'), ultimaRevision);
      if (r.ops.length || avisos.length || reintentos) {
        recortar('avisosCredencial', MAX_TOKENS);
        o.guardar();
        o.registrar(user, 'revisión de vencimientos de credenciales', { coleccion: 'credenciales', registro: `${ultimaRevision.vencidas} vencidas · ${ultimaRevision.avisos} avisos (${motivo})` });
      }
      return ultimaRevision;
    })().finally(() => { revisando = null; });
    return revisando;
  }
  let reloj = null;
  /**
   * Programa la revisión: a los 10 s de arrancar y después cada SALUD_CREDENCIALES_REVISION_MIN (60).
   * Después de los vencimientos corre el barrido del robot (altas, provisorias del día 15 y avisos).
   */
  function programar() {
    const min = Math.max(5, Number(process.env.SALUD_CREDENCIALES_REVISION_MIN) || 60);
    const correr = () => revisarVencimientos({ motivo: 'programada' }).catch((e) => console.error('[credenciales] revisión:', e.message))
      .then(() => altas.barrido({ motivo: 'programada' })).catch((e) => console.error('[credenciales] barrido del robot:', e.message));
    setTimeout(correr, 10000).unref();
    reloj = setInterval(correr, min * 60000);
    reloj.unref();
  }

  /* ---------- Renovación por validación ---------- */
  function renovar(user, afiliadoId, datos, { solicitudId = null, origen = 'panel' } = {}) {
    const r = C.opsRenovar(o.db(), afiliadoId, datos, { hoy: hoy(), usuario: user.usuario, origen, solicitudId, nuevoId: o.uid });
    if (r.error) throw err(400, r.error);
    const ids = C.credencialesDe(o.db(), afiliadoId).map((c) => c.id);
    o.aplicar(r.ops);
    anularTokens(ids, 'credencial renovada');
    o.guardar();
    const a = titular(afiliadoId);
    o.registrar(user, 'renovación de credenciales por validación de datos', { coleccion: 'credenciales', id: afiliadoId, registro: `${a.numero} · ${a.apellido}, ${a.nombre} · vence ${r.vencimiento}${datos.medio ? ` · ${datos.medio}` : ''}` });
    return { vencimiento: r.vencimiento };
  }
  function crearSolicitud(afiliadoId, datos, origen, quien) {
    const a = titular(afiliadoId);
    if (!a || !C.esPersona(a)) throw err(404, 'Afiliado no encontrado.');
    const contacto = {};
    C.CAMPOS_CONTACTO.forEach((k) => { contacto[k] = String(((datos || {}).contacto || {})[k] || '').trim().slice(0, 160); });
    if (!contacto.telefono && !contacto.email) throw err(400, 'Indicá un teléfono o un email de contacto.');
    const salud = {};
    const validos = new Set(C.miembros(a).map((m) => m.miembroId));
    Object.entries((datos || {}).salud || {}).forEach(([id, s]) => { if (validos.has(id)) salud[id] = Object.assign(...C.CAMPOS_SALUD.map((k) => ({ [k]: String((s || {})[k] || '').trim().slice(0, 500) }))); });
    // Una sola solicitud pendiente por titular: la nueva reemplaza a la anterior
    L('renovacionesCredencial').forEach((r) => { if (r.afiliadoId === afiliadoId && r.estado === 'pendiente') Object.assign(r, { estado: 'reemplazada', revisadoEn: new Date().toISOString() }); });
    const s = { id: o.uid('ren'), afiliadoId, origen, estado: 'pendiente', contacto, salud, declaracion: !!(datos && datos.confirmo), creadoEn: new Date().toISOString(), creadoPor: quien, revisadoPor: null, revisadoEn: null, motivoRechazo: '' };
    L('renovacionesCredencial').push(s);
    o.guardar();
    return s;
  }

  /* ---------- Sesiones de la App del afiliado ---------- */
  const F_SESIONES = path.join(DIR, 'sesiones-app.json');
  const sesiones = new Map(Object.entries(readJson(F_SESIONES, {})));
  const guardarSesiones = () => writeJsonAtomic(F_SESIONES, Object.fromEntries(sesiones));
  const desafiosApp = new Map();
  setInterval(() => { const n = Date.now(); desafiosApp.forEach((d, k) => { if (d.vence < n) desafiosApp.delete(k); }); let cambio = false; sesiones.forEach((s, k) => { if (Date.parse(s.vence) < n) { sesiones.delete(k); cambio = true; } }); if (cambio) guardarSesiones(); }, 600000).unref();
  const DIAS_SESION = 90;
  function sesionApp(req) {
    const m = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(String(req.headers.authorization || ''));
    if (!m) return null;
    const s = sesiones.get(hashCorto(m[1]));
    if (!s || Date.parse(s.vence) < Date.now()) return null;
    const a = titular(s.afiliadoId);
    if (!a || a.estado === 'baja') return null;
    s.ultimoUso = new Date().toISOString();
    return { s, a, clave: hashCorto(m[1]) };
  }
  const soloDigitos = (x) => String(x || '').replace(/\D/g, '');

  /** Credenciales del grupo para la App: datos, estado, secreto del QR y paquete firmado para modo sin conexión. */
  function paqueteApp(a) {
    const db = o.db();
    const h = hoy();
    const tarjetas = C.tarjetas(db, a, h).filter((t) => t.credencialId);
    const qr = {};
    tarjetas.forEach((t) => {
      if (!C.valida(t.estado)) return;
      const cred = credencial(t.credencialId);
      qr[t.credencialId] = { secreto: C.base32(secretoQR(cred)), algoritmo: 'SHA256', digitos: C.QR_DIGITOS, pasoSeg: cfg().qrSegundos, formato: `${C.QR_PREFIJO}.<numero sin símbolos>.<paso>.<código>` };
    });
    const datosOffline = { version: 1, titular: `${a.nombre} ${a.apellido}`, empresa: empresa(), emitido: new Date().toISOString(), tarjetas: tarjetas.map((t) => ({ nombre: t.nombre, numero: t.numero, parentesco: t.parentesco, plan: t.plan, ingreso: t.ingreso, obraSocialOrigen: t.obraSocialOrigen, vencimiento: t.vencimiento, estado: t.estado })) };
    const texto = JSON.stringify(datosOffline);
    return {
      titular: { nombre: `${a.nombre} ${a.apellido}`, numero: a.numero, estado: a.estado },
      tarjetas, qr,
      offline: { datos: texto, firma: crypto.sign(null, Buffer.from(texto), FIRMA.privada).toString('base64'), claveId: FIRMA.claveId, algoritmo: 'Ed25519' },
      servidorHora: new Date().toISOString()
    };
  }

  /* ---------- Accesos de prestadores a la API de validación ---------- */
  const F_ACCESOS = path.join(DIR, 'accesos-prestadores.json');
  const accesos = readJson(F_ACCESOS, {});
  const guardarAccesos = () => writeJsonAtomic(F_ACCESOS, accesos);
  function prestadorDeClave(req) {
    const m = /^Bearer\s+(pv_[a-z0-9]{8})_([A-Za-z0-9_-]{24,})$/.exec(String(req.headers.authorization || ''));
    if (!m) return null;
    const a = accesos[m[1]];
    if (!a || !a.activo || !iguales(a.hash, hashCorto(`${m[1]}_${m[2]}`))) return null;
    const p = L('prestadores').find((x) => x.id === a.prestadorId);
    if (!p) return null;
    a.ultimoUso = new Date().toISOString();
    return { prefijo: m[1], prestador: p };
  }
  const nombrePrestador = (p) => p.nombreFantasia || p.razonSocial || 'Prestador';

  /* ---------- CORS para la App y los prestadores (sin cookies: autenticación por token) ---------- */
  function cors(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  /* ====================================================================
     Rutas públicas: /api/app/v1, /api/validacion/v1, /api/webhooks/whatsapp
     (no usan la sesión del panel). Devuelve false si la ruta no es de acá.
     ==================================================================== */
  async function apiPublica(req, res, url, ruta, ip, base = '') {
    // Enlace seguro de papeles del grupo familiar (sin usuario ni clave: valida con el DNI del titular)
    if (ruta.startsWith('papeles-afiliado/')) return altas.apiPublica(req, res, url, ruta, ip, base);
    if (ruta.startsWith('app/') || ruta.startsWith('validacion/')) {
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204, SECURITY_HEADERS); res.end(); return true; }
    }

    /* ----- Webhook de WhatsApp (Meta) ----- */
    if (ruta === 'webhooks/whatsapp' && req.method === 'GET') {
      const desafio = whatsapp.verificarSuscripcion(url.searchParams);
      if (desafio == null) { fail(res, 403, 'Token de verificación incorrecto.'); return true; }
      res.writeHead(200, Object.assign({}, SECURITY_HEADERS, { 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end(desafio);
      return true;
    }
    if (ruta === 'webhooks/whatsapp' && req.method === 'POST') {
      const cuerpo = await readBody(req, 1024 * 1024);
      if (!whatsapp.firmaValida(cuerpo, req.headers['x-hub-signature-256'])) { fail(res, 401, 'Firma inválida.'); return true; }
      let j = null;
      try { j = JSON.parse(cuerpo.toString('utf8')); } catch (e) { j = null; }
      const estados = whatsapp.estadosDelWebhook(j);
      let cambios = 0;
      estados.forEach((e) => {
        const a = L('avisosCredencial').find((x) => x.mensajeId && x.mensajeId === e.id);
        if (!a) return;
        const orden = { enviado: 1, entregado: 2, leido: 3, error: 4 };
        if ((orden[e.estado] || 0) > (orden[a.estado] || 0) || e.estado === 'error') { a.estado = e.estado; if (e.error) a.detalle = e.error; cambios += 1; }
      });
      if (cambios) o.guardar();
      json(res, 200, { ok: true });
      return true;
    }

    /* ----- API de validación para prestadores ----- */
    if (ruta === 'validacion/v1' && req.method === 'POST') {
      const acc = prestadorDeClave(req);
      if (!acc) { fail(res, 401, 'Clave de prestador inválida o revocada.'); return true; }
      if (o.limitado(`validar:${acc.prefijo}`, 120, 60000) || o.limitado(`validar-ip:${ip}`, 300, 60000)) { fail(res, 429, 'Demasiadas validaciones seguidas.'); return true; }
      const b = await readJsonBody(req, 16 * 1024);
      const r = await validar({ qr: b.qr, numero: b.numero, token: b.token }, { prestadorId: acc.prestador.id, prestadorNombre: nombrePrestador(acc.prestador), ip });
      guardarAccesos();
      json(res, 200, r);
      return true;
    }

    /* ----- App del afiliado ----- */
    if (!ruta.startsWith('app/v1/')) return false;
    const r = ruta.slice('app/v1/'.length);

    if (r === 'clave-publica' && req.method === 'GET') { json(res, 200, { algoritmo: 'Ed25519', claveId: FIRMA.claveId, clave: FIRMA.publicaPem }); return true; }

    if (r === 'sesion/codigo' && req.method === 'POST') {
      const b = await readJsonBody(req, 8 * 1024);
      const dni = soloDigitos(b.documento);
      if (dni.length < 6) { fail(res, 400, 'Escribí tu número de documento.'); return true; }
      if (o.limitado(`app-codigo:${ip}`, 10, 15 * 60000) || o.limitado(`app-codigo:${dni}`, 5, 15 * 60000)) { fail(res, 429, 'Pediste demasiados códigos. Probá en unos minutos.'); return true; }
      const a = L('afiliados').find((x) => C.esPersona(x) && x.estado !== 'baja' && soloDigitos(x.dni) === dni);
      const email = a && o.mensajeria.emailValido(a.email) ? String(a.email).trim() : '';
      const cel = a ? o.mensajeria.normalizarCelular(a.telefono) : '';
      const canal = email ? 'email' : a && o.mensajeria.celularValido(cel) ? 'sms' : null;
      // Misma respuesta exista o no el afiliado: no revela quién está en el padrón
      const id = crypto.randomBytes(18).toString('base64url');
      const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const sal = crypto.randomBytes(8).toString('hex');
      desafiosApp.set(id, { afiliadoId: a && canal ? a.id : null, sal, hash: hashCorto(`${sal}:${codigo}`), vence: Date.now() + 10 * 60000, intentos: 0 });
      if (a && canal) {
        try { await o.mensajeria.enviarCodigo({ canal, destino: canal === 'email' ? email : cel, codigo, motivo: 'ingreso', nombre: a.nombre, minutos: 10 }); } catch (e) { console.error('[App] código:', e.message); }
      }
      json(res, 200, { desafio: id, canal: canal || 'email', destino: canal ? o.mensajeria.enmascarar(canal, canal === 'email' ? email : cel) : '', minutos: 10 });
      return true;
    }
    if (r === 'sesion' && req.method === 'POST') {
      const b = await readJsonBody(req, 8 * 1024);
      const d = desafiosApp.get(String(b.desafio || ''));
      if (!d || d.vence < Date.now()) { fail(res, 410, 'El código venció. Pedí uno nuevo.'); return true; }
      d.intentos += 1;
      if (d.intentos > 5) { desafiosApp.delete(String(b.desafio)); fail(res, 429, 'Demasiados intentos. Pedí un código nuevo.'); return true; }
      if (!d.afiliadoId || !iguales(d.hash, hashCorto(`${d.sal}:${soloDigitos(b.codigo)}`))) { fail(res, 400, 'Código incorrecto.'); return true; }
      desafiosApp.delete(String(b.desafio));
      const token = crypto.randomBytes(32).toString('base64url');
      sesiones.set(hashCorto(token), { afiliadoId: d.afiliadoId, creada: new Date().toISOString(), vence: new Date(Date.now() + DIAS_SESION * 86400000).toISOString(), dispositivo: String(b.dispositivo || '').slice(0, 80), ultimoUso: null });
      guardarSesiones();
      const a = titular(d.afiliadoId);
      json(res, 200, { token, venceEn: sesiones.get(hashCorto(token)).vence, titular: { nombre: `${a.nombre} ${a.apellido}`, numero: a.numero } });
      return true;
    }

    const ses = sesionApp(req);
    if (!ses) { fail(res, 401, 'Iniciá sesión en la App.'); return true; }
    const del = (credId) => { const c = credencial(credId); return c && c.afiliadoId === ses.a.id ? c : null; };

    if (r === 'sesion' && req.method === 'DELETE') { sesiones.delete(ses.clave); guardarSesiones(); json(res, 200, { ok: true }); return true; }
    if (r === 'credenciales' && req.method === 'GET') { json(res, 200, paqueteApp(ses.a)); return true; }
    const mTok = r.match(/^credenciales\/([a-zA-Z0-9_-]+)\/token$/);
    if (mTok && req.method === 'POST') {
      const c = del(mTok[1]);
      if (!c) { fail(res, 404, 'Credencial no encontrada.'); return true; }
      try { json(res, 200, generarToken(c, { origen: 'app', dispositivo: ses.s.dispositivo, quien: 'afiliado' })); } catch (e) { fail(res, e.status || 500, e.message); }
      return true;
    }
    const mEst = r.match(/^credenciales\/([a-zA-Z0-9_-]+)\/estado$/);
    if (mEst && req.method === 'GET') {
      const c = del(mEst[1]);
      if (!c) { fail(res, 404, 'Credencial no encontrada.'); return true; }
      json(res, 200, { estado: C.estadoEfectivo(o.db(), c, hoy()), vencimiento: c.vencimiento, version: c.version });
      return true;
    }
    if (r === 'renovacion' && req.method === 'GET') {
      const s = L('renovacionesCredencial').filter((x) => x.afiliadoId === ses.a.id).sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)))[0] || null;
      json(res, 200, { solicitud: s ? { id: s.id, estado: s.estado, creadoEn: s.creadoEn, motivoRechazo: s.motivoRechazo } : null });
      return true;
    }
    if (r === 'renovacion' && req.method === 'POST') {
      const b = await readJsonBody(req, 64 * 1024);
      if (!b.confirmo) { fail(res, 400, 'Confirmá que los datos son correctos.'); return true; }
      try { const s = crearSolicitud(ses.a.id, b, 'app', 'afiliado'); json(res, 201, { solicitud: { id: s.id, estado: s.estado } }); } catch (e) { fail(res, e.status || 500, e.message); }
      return true;
    }
    fail(res, 404, 'Ruta no encontrada.');
    return true;
  }

  /* ====================================================================
     Rutas del panel (/api/credenciales/…, con la sesión del personal)
     ==================================================================== */
  async function apiPanel(req, res, url, ruta, user, permisos) {
    const { comercial, escribe, valida: puedeValidar, admin, prestacionalEscribe, opera } = permisos;
    const exigir = (cond, msg = 'No tenés permiso para esta acción.') => { if (!cond) throw err(403, msg); };

    if (ruta === 'estado' && req.method === 'GET') {
      exigir(comercial || puedeValidar);
      const m = o.mensajeria.estado();
      json(res, 200, { email: m.email, whatsapp: whatsapp.estado(), ultimaRevision, clavePublica: { claveId: FIRMA.claveId }, accesos: Object.keys(accesos).length });
      return;
    }
    if (ruta === 'validar' && req.method === 'POST') {
      exigir(puedeValidar, 'Tu usuario no valida credenciales.');
      if (o.limitado(`validar-panel:${user.id}`, 120, 60000)) throw err(429, 'Demasiadas validaciones seguidas.');
      const b = await readJsonBody(req, 16 * 1024);
      const p = b.prestadorId ? L('prestadores').find((x) => x.id === b.prestadorId) : null;
      json(res, 200, await validar({ qr: b.qr, numero: b.numero, token: b.token }, { prestadorId: p ? p.id : null, prestadorNombre: p ? nombrePrestador(p) : '', usuario: user.usuario, ip: '' }));
      return;
    }
    if (ruta === 'accesos' && req.method === 'GET') {
      exigir(admin || prestacionalEscribe);
      json(res, 200, { accesos: Object.entries(accesos).map(([prefijo, a]) => ({ prefijo, prestadorId: a.prestadorId, activo: a.activo, creadoEn: a.creadoEn, creadoPor: a.creadoPor, ultimoUso: a.ultimoUso || null })) });
      return;
    }
    if (ruta === 'accesos' && req.method === 'POST') {
      exigir(admin || prestacionalEscribe, 'Solo Prestaciones o Dirección habilitan prestadores.');
      const b = await readJsonBody(req, 8 * 1024);
      const p = L('prestadores').find((x) => x.id === b.prestadorId);
      if (!p) throw err(404, 'Prestador no encontrado.');
      const prefijo = `pv_${crypto.randomBytes(5).toString('hex').slice(0, 8)}`;
      const secreto = crypto.randomBytes(24).toString('base64url');
      accesos[prefijo] = { prestadorId: p.id, hash: hashCorto(`${prefijo}_${secreto}`), activo: true, creadoEn: new Date().toISOString(), creadoPor: user.usuario };
      guardarAccesos();
      o.registrar(user, 'alta de acceso de prestador a la validación de credenciales', { coleccion: 'prestadores', id: p.id, registro: `${nombrePrestador(p)} · ${prefijo}` });
      json(res, 201, { prefijo, clave: `${prefijo}_${secreto}`, prestador: nombrePrestador(p) });
      return;
    }
    const mAcc = ruta.match(/^accesos\/(pv_[a-z0-9]{8})$/);
    if (mAcc && req.method === 'DELETE') {
      exigir(admin || prestacionalEscribe);
      const a = accesos[mAcc[1]];
      if (!a) throw err(404, 'Acceso no encontrado.');
      a.activo = false;
      a.revocadoEn = new Date().toISOString();
      guardarAccesos();
      o.registrar(user, 'baja de acceso de prestador a la validación de credenciales', { registro: mAcc[1] });
      json(res, 200, { ok: true });
      return;
    }

    // Desde acá: módulo Comercial (escriben quienes escriben en Comercial y el área operativa de Credenciales)
    exigir(comercial, 'Las credenciales son del módulo Comercial.');
    // Altas, papeles, tilde manual y bajas del padrón (Dirección o permiso explícito de Credenciales)
    if (await altas.apiPanel(req, res, url, ruta, user, permisos)) return;
    if (ruta === 'emitir' && req.method === 'POST') {
      exigir(escribe || opera, 'Tu usuario es de solo lectura.');
      const b = await readJsonBody(req, 256 * 1024);
      json(res, 200, Object.assign(emitir(user, Array.isArray(b.afiliadoIds) ? b.afiliadoIds.map(String) : null), { rev: o.db().meta.rev }));
      return;
    }
    if (ruta === 'revisar' && req.method === 'POST') {
      exigir(escribe || opera, 'Tu usuario es de solo lectura.');
      json(res, 200, Object.assign({}, await revisarVencimientos({ user, motivo: 'manual' }), { rev: o.db().meta.rev }));
      return;
    }
    if (ruta === 'renovar' && req.method === 'POST') {
      exigir(escribe || opera, 'Tu usuario es de solo lectura.');
      const b = await readJsonBody(req, 128 * 1024);
      json(res, 200, Object.assign(renovar(user, String(b.afiliadoId || ''), b.datos || {}, { solicitudId: b.solicitudId || null, origen: b.origen || 'panel' }), { rev: o.db().meta.rev }));
      return;
    }
    if (ruta === 'renovaciones' && req.method === 'POST') {
      // Pedido de renovación cargado en nombre del afiliado (portal de autogestión o vista previa de la App)
      exigir(escribe || opera, 'Tu usuario es de solo lectura.');
      const b = await readJsonBody(req, 128 * 1024);
      const s = crearSolicitud(String(b.afiliadoId || ''), b, b.origen === 'portal' ? 'portal' : 'app', user.usuario);
      json(res, 201, { solicitud: s, rev: o.db().meta.rev });
      return;
    }
    const mRech = ruta.match(/^renovaciones\/([a-zA-Z0-9_-]+)\/rechazar$/);
    if (mRech && req.method === 'POST') {
      exigir(escribe || opera, 'Tu usuario es de solo lectura.');
      const b = await readJsonBody(req, 16 * 1024);
      const s = L('renovacionesCredencial').find((x) => x.id === mRech[1]);
      if (!s || s.estado !== 'pendiente') throw err(404, 'La solicitud no está pendiente.');
      Object.assign(s, { estado: 'rechazada', motivoRechazo: String(b.motivo || '').trim().slice(0, 300) || 'Datos incompletos o no verificados.', revisadoPor: user.usuario, revisadoEn: new Date().toISOString() });
      o.guardar();
      o.registrar(user, 'rechazo de renovación de credencial', { coleccion: 'renovacionesCredencial', id: s.id, registro: s.motivoRechazo });
      json(res, 200, { ok: true, rev: o.db().meta.rev });
      return;
    }
    const mCred = ruta.match(/^([a-zA-Z0-9_-]+)\/(token|qr|claves)$/);
    if (mCred) {
      const c = credencial(mCred[1]);
      if (!c) throw err(404, 'Credencial no encontrada.');
      if (mCred[2] === 'qr' && req.method === 'GET') { json(res, 200, await qrActual(c)); return; }
      if (mCred[2] === 'token' && req.method === 'POST') {
        exigir(escribe || opera, 'Tu usuario es de solo lectura.');
        const r = generarToken(c, { origen: 'panel', quien: user.usuario });
        o.registrar(user, 'token de credencial generado desde el panel', { coleccion: 'credenciales', id: c.id, registro: c.numero });
        json(res, 200, r);
        return;
      }
      if (mCred[2] === 'claves' && req.method === 'POST') {
        // Teléfono perdido o robado: versión nueva → el QR y los tokens anteriores dejan de servir
        exigir(escribe || opera, 'Tu usuario es de solo lectura.');
        c.version = (c.version || 1) + 1;
        anularTokens([c.id], 'claves renovadas');
        o.guardar();
        o.registrar(user, 'renovación de claves de seguridad de una credencial', { coleccion: 'credenciales', id: c.id, registro: `${c.numero} · versión ${c.version}` });
        json(res, 200, { version: c.version, rev: o.db().meta.rev });
        return;
      }
    }
    throw err(404, 'Ruta no encontrada.');
  }

  function cerrar() { if (reloj) clearInterval(reloj); }

  return {
    apiPublica, apiPanel, programar, revisarVencimientos, validar, generarToken, qrActual, emitir, renovar, crearSolicitud, cerrar, sesionApp, cors,
    clavePublica: () => FIRMA.publicaPem, _secretoQR: secretoQR,
    altaDesdeFicha: altas.altaDesdeFicha, barrido: altas.barrido, _altas: altas
  };
}

module.exports = { crearCredenciales };
