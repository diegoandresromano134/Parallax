#!/usr/bin/env node
/* ==========================================================================
   Sistema de Gestión en Salud · Servidor
   ---------------------------------------------------------------------------
   · Sirve la aplicación (esta carpeta) y nada más: ni datos, ni servidor,
     ni dependencias.
   · Usuarios con contraseña cifrada (scrypt), verificación en 2 pasos con
     código por email o SMS, recuperación de contraseña, sesión por cookie
     HttpOnly y roles (dirección, contabilidad, RR. HH., comercial, lectura).
   · Cada rol recibe y puede modificar solo los módulos que le corresponden
     (ver js/core/modelo.js); el servidor lo verifica en cada operación.
   · Base en archivos JSON con escritura atómica y copia de respaldo diaria.
   · Archivos adjuntos (recibos de haberes, facturas, documentación).
   · Registro de actividad: quién cambió qué y cuándo.
   · Asistente de IA (Claude) y lectura de comprobantes (server/agente.js).
   · Chat interno en tiempo real por WebSocket (server/chat.js).
   · Credenciales digitales: tokens, QR dinámico, vencimientos con avisos por
     email y WhatsApp, API de la App del afiliado y de prestadores
     (server/credenciales.js).
   · Dirección médica: firma hash (Ed25519) de liquidaciones y compras;
     sin firma válida no se registra ningún pago (server/firmas.js).

   Uso:   node server/server.js      (desde la carpeta salud)
   Variables de entorno: ver README.md
   ========================================================================== */
'use strict';

process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const modelo = require('../js/core/modelo.js');
const agente = require('./agente.js');
const mensajeria = require('./mensajeria.js');
const iaPrest = require('./ia-prestacional.js');
const prest = require('../js/core/prestacional.js');
const calcFechas = require('../js/core/calculos.js').fechas;
const { crearChat } = require('./chat.js');
const { crearCredenciales } = require('./credenciales.js');
const { crearFirmas } = require('./firmas.js');
const { crearJuridico } = require('./juridico.js');
const { crearVoz } = require('./voz.js');
const { crearAtencion } = require('./atencion.js');
const { crearFichas } = require('./fichas.js');
const { crearEventos } = require('./eventos.js');
const { crearNormativa } = require('./normativa.js');
const { crearPadron } = require('./padron.js');
const { crearInternaciones } = require('./internaciones.js');
const internacionesCore = require('../js/core/internaciones.js');
const whatsappFichas = require('./whatsapp.js');
const juridicoCore = require('../js/core/juridico.js');
const credAlta = require('../js/core/credenciales-alta.js');
const comparador = require('../js/core/comparador-empresas.js');
const mesaCore = require('../js/core/mesa-autorizaciones.js');
const { crearMesaAutorizaciones } = require('./mesa-autorizaciones.js');

const APP = path.resolve(__dirname, '..');           // carpeta de la aplicación
const PORT = Number(process.env.PORT) || 3100;
const DATA_DIR = path.resolve(process.env.SALUD_DATA_DIR || path.join(APP, 'data'));
const FILES_DIR = path.join(DATA_DIR, 'archivos');
const IA_DIR = path.join(DATA_DIR, 'ia');
const CHAT_DIR = path.join(DATA_DIR, 'chat');
const CRED_DIR = path.join(DATA_DIR, 'credenciales');
const FIRMAS_DIR = path.join(DATA_DIR, 'firmas');
const BACKUP_DIR = path.join(DATA_DIR, 'respaldos');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const USERS_FILE = path.join(DATA_DIR, 'usuarios.json');
const LOG_FILE = path.join(DATA_DIR, 'actividad.jsonl');
const COOKIE = 'salud_sesion';
const SESSION_TTL = 10 * 3600 * 1000;
const COOKIE_SECURE = process.env.SALUD_COOKIE_SECURE === '1';
const MAX_JSON = 30 * 1024 * 1024;
const MAX_FILE = 15 * 1024 * 1024;
const RESPALDOS_A_CONSERVAR = 30;
const DOS_PASOS = process.env.SALUD_DOS_PASOS !== '0'; // verificación en 2 pasos (activada salvo que se apague a propósito)
const CODIGO_MINUTOS = 10;

/* ---------- Persistencia ---------- */
[FILES_DIR, IA_DIR, BACKUP_DIR].forEach((d) => fs.mkdirSync(d, { recursive: true }));

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

let db = readJson(DB_FILE, null) || modelo.baseVacia();
modelo.COLECCIONES.forEach((c) => { if (!Array.isArray(db[c])) db[c] = []; });
modelo.completar(db);
let users = readJson(USERS_FILE, []);

function respaldoDiario() {
  const hoy = new Date().toISOString().slice(0, 10);
  const f = path.join(BACKUP_DIR, `db-${hoy}.json`);
  if (fs.existsSync(f) || !fs.existsSync(DB_FILE)) return;
  try {
    fs.copyFileSync(DB_FILE, f);
    const viejos = fs.readdirSync(BACKUP_DIR).filter((x) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort();
    viejos.slice(0, Math.max(0, viejos.length - RESPALDOS_A_CONSERVAR)).forEach((x) => fs.rmSync(path.join(BACKUP_DIR, x), { force: true }));
  } catch (e) { console.error('Respaldo diario:', e.message); }
}
function saveDb() {
  respaldoDiario();
  db.meta.actualizado = new Date().toISOString();
  db.meta.rev = (db.meta.rev || 0) + 1;
  writeJsonAtomic(DB_FILE, db);
}
const saveUsers = () => writeJsonAtomic(USERS_FILE, users);

/* ---------- Registro de actividad ---------- */
// Las líneas se escriben una detrás de otra, en el orden en que pasaron. «escrituras» es lo que falta
// escribir: antes de apagar el servidor o de borrar la carpeta de datos se espera con esperarRegistro().
let escrituras = Promise.resolve();
function registrar(user, accion, detalle = {}) {
  const linea = JSON.stringify(Object.assign({ fecha: new Date().toISOString(), usuario: user ? user.usuario : 'sistema', rol: user ? user.rol : null, accion }, detalle));
  escrituras = escrituras.then(() => fs.promises.appendFile(LOG_FILE, `${linea}\n`)).catch(() => {});
}
/** Termina cuando se escribieron todas las líneas pendientes del registro de actividad (también las que se sumen mientras espera). */
async function esperarRegistro() {
  let p;
  do { p = escrituras; await p; } while (p !== escrituras);
}
function leerActividad(limite = 300, filtro = '') {
  try {
    const lineas = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean);
    const out = [];
    for (let i = lineas.length - 1; i >= 0 && out.length < limite; i--) {
      if (filtro && !lineas[i].toLowerCase().includes(filtro.toLowerCase())) continue;
      try { out.push(JSON.parse(lineas[i])); } catch (e) { /* línea dañada */ }
    }
    return out;
  } catch (e) { return []; }
}
/** Texto legible para identificar un registro en la actividad. */
function etiquetaRegistro(col, r) {
  if (!r) return '';
  if (col === 'ausencias') return `${r.tipo || 'Ausencia'} · ${r.desde || ''}`.slice(0, 90);
  if (col === 'listasValores') return `${r.grupo || 'Valores'} v${r.version || 1} · desde ${r.vigenciaDesde || ''}`.slice(0, 90);
  if (col === 'renegociaciones') return `${r.codigo || ''} ${r.descripcion || ''} · ${comparador.nombreEstado(r.estado)}`.trim().slice(0, 90);
  if (col === 'liquidaciones') return `${r.tipo || ''} ${r.periodo || ''} · ${(r.factura && r.factura.numero) || ''}`.trim().slice(0, 90);
  if (col === 'prestadores') return String(r.nombreFantasia || r.razonSocial || '').slice(0, 90);
  return String(r.numero || r.legajo || [r.apellido, r.nombre].filter(Boolean).join(', ') || r.nombre || r.titulo || r.concepto || r.periodo || '').slice(0, 90);
}

/* ---------- Contraseñas y sesiones ---------- */
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(password), salt, 64).toString('hex') };
}
function verifyPassword(password, user) {
  if (!user || !user.salt || !user.hash) return false;
  const a = Buffer.from(hashPassword(password, user.salt).hash, 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const publicUser = (u) => u && {
  id: u.id, usuario: u.usuario, rol: u.rol, nombre: u.nombre || '', area: u.area || '', turno: u.turno || '', email: u.email || '', celular: u.celular || '',
  canalPreferido: u.canalPreferido || null, emailVerificado: !!u.emailVerificado, celularVerificado: !!u.celularVerificado,
  dosPasos: DOS_PASOS && !!(u.email || u.celular), activo: u.activo !== false, ultimoIngreso: u.ultimoIngreso || null, creadoEn: u.creadoEn || null,
  permisos: { credenciales: !!(u.permisos && u.permisos.credenciales) }
};
const uid = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;

if (!users.some((u) => u.rol === 'admin')) {
  const usuario = process.env.SALUD_ADMIN_USER || 'admin';
  const password = process.env.SALUD_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const email = mensajeria.emailValido(process.env.SALUD_ADMIN_EMAIL) ? process.env.SALUD_ADMIN_EMAIL.trim() : '';
  const celular = mensajeria.celularValido(mensajeria.normalizarCelular(process.env.SALUD_ADMIN_CELULAR)) ? mensajeria.normalizarCelular(process.env.SALUD_ADMIN_CELULAR) : '';
  users.push(Object.assign({ id: uid('usr'), usuario, rol: 'admin', nombre: String(process.env.SALUD_ADMIN_NOMBRE || 'Dirección').trim().slice(0, 80) || 'Dirección', email, celular, canalPreferido: email ? 'email' : celular ? 'sms' : null, activo: true, creadoEn: new Date().toISOString() }, hashPassword(password)));
  saveUsers();
  if (!process.env.SALUD_ADMIN_PASSWORD) {
    console.log('\n  Usuario de dirección creado');
    console.log(`  Usuario:    ${usuario}`);
    console.log(`  Contraseña: ${password}`);
    console.log('  Guardala ahora y cambiala desde Configuración.\n');
  }
}

const sessions = new Map();
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId, exp: Date.now() + SESSION_TTL });
  return token;
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function currentUser(req) {
  const token = parseCookies(req)[COOKIE];
  const s = token && sessions.get(token);
  if (!s || s.exp < Date.now()) { if (token) sessions.delete(token); return null; }
  const u = users.find((x) => x.id === s.userId && x.activo !== false);
  if (!u) return null;
  s.exp = Date.now() + SESSION_TTL;
  return u;
}
/** ¿Sigue abierta esta sesión? (sin extenderla: la usa el chat para cortar conexiones vencidas) */
function sesionVigente(token, userId) {
  const s = token && sessions.get(token);
  if (!s || s.exp < Date.now() || s.userId !== userId) return false;
  const u = users.find((x) => x.id === userId);
  return !!u && u.activo !== false;
}
const cookieHeader = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;
setInterval(() => { const now = Date.now(); sessions.forEach((s, k) => { if (s.exp < now) sessions.delete(k); }); }, 600000).unref();
function iniciarSesion(res, u, ip, detalle) {
  u.ultimoIngreso = new Date().toISOString();
  saveUsers();
  registrar(u, 'ingreso', { ip, detalle });
  return json(res, 200, { usuario: publicUser(u) }, { 'Set-Cookie': cookieHeader(createSession(u.id), SESSION_TTL / 1000) });
}

/* ---------- Verificación en 2 pasos y recuperación de contraseña ---------- */
// Un «desafío» es un ingreso, un alta del segundo paso o una recuperación en curso.
// El código (6 dígitos) se guarda solo como hash, vence a los 10 minutos y admite 5 intentos.
const desafios = new Map();
const canalesDe = (u) => [u.email ? { id: 'email', destino: u.email } : null, u.celular ? { id: 'sms', destino: u.celular } : null].filter(Boolean);
const hashCodigo = (codigo, sal) => crypto.createHash('sha256').update(`${sal}:${codigo}`).digest('hex');
function nuevoDesafio(tipo, u, ip, falso = false) {
  const d = { id: crypto.randomBytes(24).toString('base64url'), tipo, userId: u ? u.id : null, ip, falso, creado: Date.now(), vence: Date.now() + 20 * 60000, envios: 0, intentos: 0 };
  desafios.set(d.id, d);
  return d;
}
function desafioVigente(id, tipos) {
  const d = desafios.get(String(id || ''));
  if (!d || d.vence < Date.now() || !tipos.includes(d.tipo)) { if (d) desafios.delete(d.id); throw Object.assign(new Error('La verificación venció. Volvé a empezar.'), { status: 410 }); }
  return d;
}
async function enviarDesafio(d, canal, destino, motivo, u) {
  const ahora = Date.now();
  if (d.ultimoEnvio && ahora - d.ultimoEnvio < 30000) throw Object.assign(new Error('Esperá unos segundos antes de pedir otro código.'), { status: 429 });
  if (d.envios >= 5) throw Object.assign(new Error('Pediste demasiados códigos. Volvé a empezar en unos minutos.'), { status: 429 });
  const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  Object.assign(d, { sal: crypto.randomBytes(8).toString('hex'), canal, destino, codigoVence: ahora + CODIGO_MINUTOS * 60000, intentos: 0, envios: d.envios + 1, ultimoEnvio: ahora });
  d.codigoHash = hashCodigo(codigo, d.sal);
  if (!d.falso) {
    try {
      await mensajeria.enviarCodigo({ canal, destino, codigo, motivo, nombre: u && u.nombre, minutos: CODIGO_MINUTOS });
    } catch (e) {
      console.error(`[2 pasos] No se pudo enviar por ${canal}:`, e.message);
      throw Object.assign(new Error(`No se pudo enviar el código por ${canal === 'sms' ? 'SMS' : 'email'}. ${canal === 'sms' ? 'Probá por email' : 'Probá por SMS'} o avisá a Dirección.`), { status: 502 });
    }
  }
}
function verificarCodigo(d, codigo) {
  if (!d.codigoHash || d.codigoVence < Date.now()) throw Object.assign(new Error('El código venció. Pedí uno nuevo.'), { status: 400 });
  if (d.intentos >= 5) { desafios.delete(d.id); throw Object.assign(new Error('Demasiados intentos con un código incorrecto. Volvé a empezar.'), { status: 429 }); }
  d.intentos += 1;
  const a = Buffer.from(hashCodigo(String(codigo || '').replace(/\D/g, ''), d.sal), 'hex');
  const b = Buffer.from(d.codigoHash, 'hex');
  if (d.falso || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw Object.assign(new Error(`Código incorrecto. ${5 - d.intentos > 0 ? `Te quedan ${5 - d.intentos} intentos.` : 'Volvé a empezar.'}`), { status: 400 });
}
setInterval(() => { const now = Date.now(); desafios.forEach((d, k) => { if (d.vence < now) desafios.delete(k); }); }, 60000).unref();
const canalesPublicos = (u) => canalesDe(u).map((c) => ({ id: c.id, destino: mensajeria.enmascarar(c.id, c.destino) }));

const attempts = new Map();
/**
 * IP del cliente: la del socket. X-Forwarded-For (que cualquiera puede inventar) se usa solo detrás de un
 * proxy de confianza: SALUD_PROXY_CONFIABLE = «1» (un proxy delante, el último salto es el cliente) o la
 * lista de IPs de los proxies (se recorre la cadena de derecha a izquierda salteando los conocidos).
 */
const PROXY_CONFIABLE = String(process.env.SALUD_PROXY_CONFIABLE || '').trim();
const PROXIES = PROXY_CONFIABLE.split(',').map((x) => x.trim().replace(/^::ffff:/, '')).filter((x) => x && !/^(1|si|sí|true)$/i.test(x));
function ipCliente(req) {
  const directa = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  const unSalto = /^(1|si|sí|true)$/i.test(PROXY_CONFIABLE);
  if (!unSalto && !PROXIES.includes(directa)) return directa;
  const cadena = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim().replace(/^::ffff:/, '')).filter(Boolean);
  for (let i = cadena.length - 1; i >= 0; i--) if (unSalto || !PROXIES.includes(cadena[i])) return cadena[i];
  return directa;
}
function limited(key, max, windowMs) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) { attempts.set(key, { n: 1, until: now + windowMs }); return false; }
  a.n += 1;
  return a.n > max;
}
setInterval(() => { const now = Date.now(); attempts.forEach((a, k) => { if (a.until < now) attempts.delete(k); }); }, 600000).unref();

/* ---------- HTTP ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  // El micrófono se permite solo a las páginas del sistema: lo usan las notas de voz del chat
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'self' blob:; object-src 'self' blob:; base-uri 'self'; form-action 'self'"
};
/** Las páginas declaran además el WebSocket del chat en el mismo origen (algunos navegadores no lo incluyen en 'self'). */
function cabecerasPagina(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^a-zA-Z0-9.:[\]-]/g, '');
  if (!host) return SECURITY_HEADERS;
  return Object.assign({}, SECURITY_HEADERS, { 'Content-Security-Policy': SECURITY_HEADERS['Content-Security-Policy'].replace("connect-src 'self'", `connect-src 'self' ws://${host} wss://${host}`) });
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, Object.assign({}, SECURITY_HEADERS, headers));
  res.end(body);
}
const json = (res, status, data, headers = {}) => send(res, status, JSON.stringify(data), Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Salud': 'servidor' }, headers));
const fail = (res, status, error, extra) => json(res, status, Object.assign({ error }, extra || {}));

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('El contenido es demasiado grande.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJsonBody(req, limit = 1024 * 1024) {
  const buf = await readBody(req, limit);
  try {
    return JSON.parse(buf.toString('utf8') || '{}', (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  } catch (e) {
    throw Object.assign(new Error('JSON inválido.'), { status: 400 });
  }
}

/* ---------- Chat interno ---------- */
const chat = crearChat({
  dir: CHAT_DIR,
  autenticar: (req) => { const user = currentUser(req); return user ? { user, token: parseCookies(req)[COOKIE] } : null; },
  sesionVigente,
  usuarios: () => users,
  rolNombre: (rol) => (modelo.rolDe(rol) || {}).nombre || rol,
  registrar,
  limitado: limited,
  http: { json, fail, readBody, readJsonBody, SECURITY_HEADERS }
});

/* ---------- Credenciales digitales ---------- */
/** Aplica operaciones del sistema (sin permisos de rol): las usan las credenciales y sus tareas programadas. */
function aplicarSistema(ops) {
  ops.forEach((op) => {
    if (!Array.isArray(db[op.col])) db[op.col] = [];
    if (op.op === 'insert') db[op.col].push(op.rec);
    else if (op.op === 'update') { const rec = db[op.col].find((x) => x.id === op.id); if (rec) Object.assign(rec, op.patch); }
  });
}
const credenciales = crearCredenciales({
  dir: CRED_DIR,
  db: () => db,
  aplicar: aplicarSistema,
  guardar: saveDb,
  registrar,
  limitado: limited,
  mensajeria,
  uid,
  // Papeles del grupo familiar que llegan por el enlace seguro o por carga manual
  guardarArchivo: (buf, meta) => guardarArchivo(buf, meta),
  urlLocal: `http://localhost:${PORT}`,
  http: { json, fail, readBody, readJsonBody, SECURITY_HEADERS }
});

/* ---------- Firmas de la Dirección médica ---------- */
const firmas = crearFirmas({
  dir: FIRMAS_DIR,
  db: () => db,
  aplicar: aplicarSistema,
  guardar: saveDb,
  registrar,
  limitado: limited,
  uid,
  http: { json, readJsonBody }
});

/* ---------- Legales: buzón de notificaciones ---------- */
/** Guarda un archivo que llega por un canal del sistema (buzón, asistente) y lo registra en documentos. */
function guardarArchivo(buf, meta) {
  const doc = Object.assign({ id: uid('doc'), entidad: 'empresa', entidadId: null, nombre: 'archivo', tipo: 'application/octet-stream', categoria: 'Otro', subidoPor: 'sistema' }, meta, {
    nombre: String(meta.nombre || 'archivo').replace(/[\\/\r\n"]/g, '_').slice(0, 160), tamano: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'), subidoEn: new Date().toISOString(), creadoEn: new Date().toISOString()
  });
  fs.writeFileSync(path.join(FILES_DIR, doc.id), buf);
  db.documentos.push(doc);
  return doc;
}
const juridico = crearJuridico({ db: () => db, guardar: saveDb, registrar, uid, limitado: limited, guardarArchivo, http: { json, fail, readJsonBody } });

/* ---------- Asistente telefónico con IA (Vapi o Retell) ---------- */
/* ---------- App del afiliado (trámites, registros) y telemedicina ---------- */
const atencion = crearAtencion({ db: () => db, guardar: saveDb, registrar, uid, limitado: limited, guardarArchivo, rutaArchivo: (doc) => path.join(FILES_DIR, safeId(doc.id)), agente, http: { json, fail, readJsonBody, SECURITY_HEADERS } });
// Mesa de entradas de Autorizaciones: toma exclusiva y resolución trazable (rutas /api/mesa/…)
const mesaAut = crearMesaAutorizaciones({ db: () => db, guardar: saveDb, registrar, limitado: limited, usuarios: () => users, http: { json, fail, readJsonBody } });
const voz = crearVoz({ db: () => db, guardar: saveDb, registrar, uid, limitado: limited, mensajeria, empresa: () => ((db.config || {}).empresa || {}).nombre, http: { json, fail, readBody } });

/* ---------- Ventas: Fichas, eventos (outbox y webhooks) y base normativa ---------- */
const internosEventos = {};
const eventos = crearEventos({ db: () => db, guardar: saveDb, registrar, uid, internos: internosEventos });
const fichas = crearFichas({
  db: () => db, guardar: saveDb, registrar, uid, limitado: limited, dir: path.join(DATA_DIR, 'fichas'),
  usuarios: () => users, mensajeria, whatsapp: whatsappFichas, agente, firmas, credenciales, eventos, ipCliente,
  empresa: () => (db.config || {}).empresa || {}, http: { json, fail, readJsonBody, SECURITY_HEADERS },
  // Bot de avisos: cada cambio de estado de una Ficha llega al chat privado de su broker (WebSocket)
  avisar: (aviso) => chat.avisoFicha(aviso.brokerId, aviso)
});
Object.assign(internosEventos, fichas.internos);
const normativa = crearNormativa({ db: () => db, guardar: saveDb, registrar, uid, limitado: limited, dir: path.join(DATA_DIR, 'normativa'), agente, http: { json, fail, readJsonBody } });
/* ---------- Afiliados: importador de altas y bajas del padrón (ARCA / SSS) ---------- */
const padron = crearPadron({ db: () => db, guardar: saveDb, registrar, uid, limitado: limited, http: { json, fail, readJsonBody } });
const internaciones = crearInternaciones({ db: () => db, aplicar: aplicarSistema, guardar: saveDb, registrar, uid, limitado: limited, http: { json, fail, readJsonBody } });
const urlPublica = (req) => process.env.SALUD_URL_PUBLICA || `${String(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`;

/* ---------- Archivos estáticos ---------- */
// Solo se publican las páginas y sus estilos, scripts e imágenes; nunca datos, servidor, pruebas ni dependencias.
const PUBLICOS = [
  /^\/(index|panel|firma|papeles)\.html$/,
  /^\/(css|js|img)\/[\w./-]+$/
];
function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (!PUBLICOS.some((r) => r.test(pathname)) || pathname.includes('..')) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
  const file = path.normalize(path.join(APP, pathname));
  if (!file.startsWith(APP + path.sep)) return send(res, 403, 'Prohibido');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, Object.assign({}, ext === '.html' ? cabecerasPagina(req) : SECURITY_HEADERS, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=600' }));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- Operaciones de datos ---------- */
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');

/** Aplica una operación verificando el permiso del rol. Devuelve una descripción para la actividad. */
function applyOp(op, user) {
  if (!op || typeof op !== 'object') throw new Error('Operación inválida.');
  const rol = modelo.rolDe(user.rol);
  if (op.op === 'config') {
    if (!rol.configuracion) throw new Error('Tu usuario no puede cambiar la configuración.');
    if (!op.config || typeof op.config !== 'object') throw new Error('Configuración inválida.');
    // El aporte mínimo PMO tiene su propio ajuste (Comercial y Dirección, con quién y cuándo): la configuración general no lo pisa
    const minimo = ((db.config || {}).ventas || {}).aporteMinimoPmo;
    db.config = op.config;
    if (db.config.ventas && typeof db.config.ventas === 'object') delete db.config.ventas.aporteMinimoPmo;
    if (minimo !== undefined) { db.config.ventas = db.config.ventas && typeof db.config.ventas === 'object' ? db.config.ventas : {}; db.config.ventas.aporteMinimoPmo = minimo; }
    modelo.completar(db);
    return { accion: 'configuración' };
  }
  if (op.op === 'replace') {
    if (user.rol !== 'admin') throw new Error('Solo Dirección puede restaurar o reemplazar la base.');
    const nuevo = op.db;
    if (!nuevo || typeof nuevo !== 'object' || nuevo.version !== modelo.SCHEMA) throw new Error('El archivo no es un respaldo válido de Sistema de Gestión en Salud.');
    const rev = db.meta.rev;
    db = Object.assign(modelo.baseVacia(), nuevo);
    modelo.COLECCIONES.forEach((c) => { if (!Array.isArray(db[c])) db[c] = []; });
    modelo.completar(db);
    db.meta = Object.assign({}, nuevo.meta || {}, { rev, inicializado: true });
    return { accion: nuevo.meta && nuevo.meta.demo ? 'carga de datos de demostración' : 'restauración de respaldo' };
  }
  if (!modelo.COLECCIONES.includes(op.col)) throw new Error('Colección inválida.');
  if (!modelo.puedeEscribir(user.rol, op.col)) throw new Error('Tu usuario no tiene permiso para modificar estos datos.');
  if (op.col === 'documentos' && op.op !== 'update') throw new Error('Los archivos se suben y se eliminan desde su propia sección.');
  const list = db[op.col];
  // Comisiones: las crea la aprobación de cada Ficha y no se borran. Desde acá solo se liquidan (Contable y Dirección),
  // de a un paso: de «a liquidar» a liquidada (con su factura en Gastos) y de liquidada a pagada. Como en el esquema SQL.
  if (op.col === 'comisiones') {
    if (op.op !== 'update') throw new Error('Las comisiones las genera la aprobación de cada Ficha y no se borran: desde acá solo se liquidan.');
    const c = list.find((x) => x.id === op.id);
    const p = op.patch && typeof op.patch === 'object' ? op.patch : {};
    const liquida = c && c.estado === 'a_liquidar' && p.estado === 'liquidada';
    const paga = c && c.estado === 'liquidada' && p.estado === 'pagada';
    const otros = Object.keys(p).filter((k) => !(k === 'estado' || k === 'actualizadoEn' || (liquida && (k === 'gastoId' || k === 'liquidadaEn'))));
    if (c && ((!liquida && !paga) || otros.length)) throw new Error('De una comisión solo se registra la liquidación: de «a liquidar» a liquidada, y de liquidada a pagada.');
  }
  // Comparador entre empresas: el estado de cada renegociación cambia de a un paso, con su historial (no se borra)
  if (op.col === 'renegociaciones') {
    const e = comparador.validarOp(db, op, { usuario: user.nombre || user.usuario });
    if (e) throw new Error(e);
  }
  // Pedidos de autorización: no se borran; la toma y la resolución van por la Mesa de entradas (/api/mesa); el historial solo crece
  if (op.col === 'autorizaciones') {
    const e = mesaCore.validarOp(db, op, user);
    if (e) throw new Error(e);
  }
  // Sin la firma del Director médico no se paga: liquidaciones de prestadores y compras de medicamentos, insumos y prestaciones
  if (op.col === 'movimientos' && (op.op === 'insert' || op.op === 'update')) {
    const mov = op.op === 'insert' ? op.rec : Object.assign({}, list.find((x) => x.id === op.id) || {}, op.patch || {});
    const g = mov && mov.tipo === 'egreso' && mov.gastoId ? db.gastos.find((x) => x.id === mov.gastoId) : null;
    if (g) { const e = firmas.estadoPago(g); if (!e.habilitado) throw new Error(`No se puede registrar el pago de «${g.nombre || 'la factura'}»: ${e.motivo}`); }
  }
  // Afiliado con medida cautelar (amparo): no se suspende, no se da de baja ni se cambia de plan salvo desde Legales
  if (op.col === 'afiliados') { if (op.patch) delete op.patch.estadoLegal; if (op.rec) delete op.rec.estadoLegal; }
  if (op.col === 'afiliados' && op.op === 'update' && !modelo.puede(user.rol, 'legal')) {
    const motivo = juridicoCore.cambioBloqueado(db, list.find((x) => x.id === op.id), op.patch || {});
    if (motivo) throw new Error(motivo);
  }
  // Una liquidación en la bandeja de firmas, o ya aprobada, no se modifica
  if (op.col === 'liquidaciones' && (op.op === 'update' || op.op === 'remove')) {
    const q = list.find((x) => x.id === op.id);
    if (q && q.estado === 'En firma') throw new Error('La liquidación está en la bandeja del Director médico: no se puede modificar. Retirala de la firma si hay que corregirla.');
    if (q && ['Aprobada', 'Pagada'].includes(q.estado) && (op.op === 'remove' || Object.keys(op.patch || {}).some((k) => !['estado', 'observaciones', 'actualizadoEn'].includes(k)) || (op.patch.estado && op.patch.estado !== 'Pagada'))) throw new Error('La liquidación ya está firmada y aprobada: no se puede modificar.');
    if (op.op === 'update' && op.patch && ['En firma', 'Aprobada'].includes(op.patch.estado) && (!q || q.estado !== op.patch.estado)) throw new Error('Las liquidaciones se envían a firma y se aprueban solo con la firma del Director médico.');
  }
  if (op.col === 'liquidaciones' && op.op === 'insert' && ['En firma', 'Aprobada', 'Pagada'].includes(op.rec && op.rec.estado)) throw new Error('Una liquidación nueva empieza en borrador: se aprueba con la firma del Director médico.');
  if (op.op === 'insert') {
    if (!op.rec || typeof op.rec.id !== 'string' || !op.rec.id) throw new Error('Registro inválido.');
    const i = list.findIndex((x) => x.id === op.rec.id);
    if (i >= 0) list[i] = op.rec; else list.push(op.rec);
    return { accion: 'alta', coleccion: op.col, id: op.rec.id, registro: etiquetaRegistro(op.col, op.rec) };
  }
  if (op.op === 'update') {
    const rec = list.find((x) => x.id === op.id);
    if (!rec) return null;
    if (!op.patch || typeof op.patch !== 'object') throw new Error('Cambios inválidos.');
    const patch = Object.assign({}, op.patch);
    delete patch.id;
    if (op.col === 'documentos') Object.keys(patch).forEach((k) => { if (!['nombre', 'categoria', 'notas'].includes(k)) delete patch[k]; });
    Object.assign(rec, patch);
    return { accion: 'modificación', coleccion: op.col, id: op.id, registro: etiquetaRegistro(op.col, rec), campos: Object.keys(patch).filter((k) => k !== 'actualizadoEn').slice(0, 12) };
  }
  if (op.op === 'remove') {
    const i = list.findIndex((x) => x.id === op.id);
    if (i < 0) return null;
    const [rec] = list.splice(i, 1);
    return { accion: 'baja', coleccion: op.col, id: op.id, registro: etiquetaRegistro(op.col, rec) };
  }
  throw new Error('Operación desconocida.');
}

/* ---------- Conversaciones del asistente ---------- */
const convFile = (id) => path.join(IA_DIR, `${safeId(id)}.json`);
function leerConversacion(id, user) {
  const c = readJson(convFile(id), null);
  return c && c.userId === user.id ? c : null;
}
function listarConversaciones(user) {
  try {
    return fs.readdirSync(IA_DIR).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(IA_DIR, f), null))
      .filter((c) => c && c.userId === user.id)
      .map((c) => ({ id: c.id, titulo: c.titulo, creada: c.creada, actualizada: c.actualizada, mensajes: (c.vista || []).length }))
      .sort((a, b) => String(b.actualizada).localeCompare(String(a.actualizada)));
  } catch (e) { return []; }
}
function usoIA() {
  let entrada = 0, salida = 0, cacheLeido = 0, cacheEscrito = 0, llamadas = 0, conversaciones = 0;
  try {
    fs.readdirSync(IA_DIR).filter((f) => f.endsWith('.json')).forEach((f) => {
      const c = readJson(path.join(IA_DIR, f), null);
      if (!c || !c.uso) return;
      conversaciones += 1;
      entrada += c.uso.entrada || 0; salida += c.uso.salida || 0; cacheLeido += c.uso.cacheLeido || 0; cacheEscrito += c.uso.cacheEscrito || 0; llamadas += c.uso.llamadas || 0;
    });
  } catch (e) { /* sin datos */ }
  return { conversaciones, llamadas, entrada, salida, cacheLeido, cacheEscrito };
}
const conversando = new Set(); // una consulta a la vez por usuario

/* ---------- Rutas de la API ---------- */
async function handleApi(req, res, url) {
  const p = url.pathname.replace(/^\/api\//, '');
  const user = currentUser(req);
  const ip = ipCliente(req);

  if (p === 'estado' && req.method === 'GET') {
    return json(res, 200, { servidor: true, usuario: publicUser(user), ia: agente.disponible(), empresa: (db.config.empresa || {}).nombre || '' });
  }

  if (p === 'ingresar' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const usuario = String(body.usuario || '').trim().toLowerCase();
    if (limited(`login:${ip}`, 20, 15 * 60000) || limited(`login:${usuario}`, 8, 15 * 60000)) return fail(res, 429, 'Demasiados intentos. Esperá unos minutos y volvé a intentar.');
    const u = users.find((x) => x.usuario.toLowerCase() === usuario);
    if (!u || u.activo === false || !verifyPassword(body.password, u)) {
      registrar(null, 'ingreso fallido', { detalle: usuario.slice(0, 60), ip });
      return fail(res, 401, 'Usuario o contraseña incorrectos.');
    }
    attempts.delete(`login:${usuario}`);
    if (!DOS_PASOS) return iniciarSesion(res, u, ip, 'sin verificación en 2 pasos');
    const canales = canalesDe(u);
    if (!canales.length) {
      // Sin email ni celular: antes de entrar tiene que activar el segundo paso
      const d = nuevoDesafio('alta', u, ip);
      registrar(u, 'contraseña correcta · falta activar la verificación en 2 pasos', { ip });
      return json(res, 200, { paso: 'alta', desafio: d.id, nombre: u.nombre || u.usuario, canales: { email: true, sms: true } });
    }
    const canal = canales.find((c) => c.id === u.canalPreferido) || canales[0];
    const d = nuevoDesafio('ingreso', u, ip);
    await enviarDesafio(d, canal.id, canal.destino, 'ingreso', u);
    registrar(u, 'código de ingreso enviado', { registro: canal.id === 'sms' ? 'por SMS' : 'por email', ip });
    return json(res, 200, { paso: 'codigo', desafio: d.id, canal: canal.id, destino: mensajeria.enmascarar(canal.id, canal.destino), canales: canalesPublicos(u), minutos: CODIGO_MINUTOS });
  }

  if (p === 'ingresar/reenviar' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (limited(`codigo-envio:${ip}`, 20, 15 * 60000)) return fail(res, 429, 'Pediste demasiados códigos. Esperá unos minutos.');
    const d = desafioVigente(b.desafio, ['ingreso', 'alta', 'recuperar']);
    const u = users.find((x) => x.id === d.userId);
    if (d.tipo === 'alta') {
      if (!d.destino) return fail(res, 400, 'Primero indicá tu email o celular.');
      await enviarDesafio(d, d.canal, d.destino, 'alta', u);
      return json(res, 200, { canal: d.canal, destino: mensajeria.enmascarar(d.canal, d.destino) });
    }
    if (d.falso) { d.ultimoEnvio = Date.now(); return json(res, 200, { ok: true }); }
    const c = canalesDe(u).find((x) => x.id === b.canal) || canalesDe(u).find((x) => x.id === d.canal);
    if (!c) return fail(res, 400, 'Ese medio no está disponible para tu usuario.');
    await enviarDesafio(d, c.id, c.destino, d.tipo, u);
    registrar(u, 'código reenviado', { registro: c.id === 'sms' ? 'por SMS' : 'por email', ip });
    return json(res, 200, { canal: c.id, destino: mensajeria.enmascarar(c.id, c.destino) });
  }

  if (p === 'ingresar/alta' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const d = desafioVigente(b.desafio, ['alta']);
    const u = users.find((x) => x.id === d.userId);
    const canal = b.canal === 'sms' ? 'sms' : 'email';
    const destino = canal === 'sms' ? mensajeria.normalizarCelular(b.destino) : String(b.destino || '').trim().toLowerCase();
    if (canal === 'email' && !mensajeria.emailValido(destino)) return fail(res, 400, 'Escribí un email válido.');
    if (canal === 'sms' && !mensajeria.celularValido(destino)) return fail(res, 400, 'Escribí el celular con código de área, por ejemplo 11 2345-6789.');
    if (d.destino !== destino) { d.ultimoEnvio = 0; d.envios = Math.max(0, d.envios); }
    await enviarDesafio(d, canal, destino, 'alta', u);
    return json(res, 200, { canal, destino: mensajeria.enmascarar(canal, destino), minutos: CODIGO_MINUTOS });
  }

  if (p === 'ingresar/codigo' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (limited(`codigo:${ip}`, 30, 15 * 60000)) return fail(res, 429, 'Demasiados intentos. Esperá unos minutos.');
    const d = desafioVigente(b.desafio, ['ingreso', 'alta']);
    const u = users.find((x) => x.id === d.userId && x.activo !== false);
    if (!u) { desafios.delete(d.id); return fail(res, 401, 'El usuario ya no está habilitado.'); }
    try { verificarCodigo(d, b.codigo); } catch (e) { registrar(u, 'código de verificación incorrecto', { ip }); throw e; }
    desafios.delete(d.id);
    if (d.tipo === 'alta') {
      if (d.canal === 'sms') Object.assign(u, { celular: d.destino, celularVerificado: true }); else Object.assign(u, { email: d.destino, emailVerificado: true });
      u.canalPreferido = d.canal;
      registrar(u, 'verificación en 2 pasos activada', { registro: d.canal === 'sms' ? 'por SMS' : 'por email', ip });
    } else if (d.canal === 'sms') u.celularVerificado = true; else u.emailVerificado = true;
    return iniciarSesion(res, u, ip, d.canal === 'sms' ? 'verificado por SMS' : 'verificado por email');
  }

  /* ----- ¿Olvidaste tu contraseña? ----- */
  if (p === 'recuperar' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const dato = String(b.usuario || '').trim().toLowerCase();
    if (!dato) return fail(res, 400, 'Escribí tu usuario o tu email.');
    if (limited(`recuperar:${ip}`, 10, 60 * 60000) || limited(`recuperar:${dato}`, 5, 60 * 60000)) return fail(res, 429, 'Hiciste muchos pedidos. Probá de nuevo en un rato.');
    const u = users.find((x) => x.activo !== false && (x.usuario.toLowerCase() === dato || String(x.email || '').toLowerCase() === dato));
    const canales = u ? canalesDe(u) : [];
    // Siempre la misma respuesta: no revela si el usuario existe
    const d = nuevoDesafio('recuperar', u && canales.length ? u : null, ip, !(u && canales.length));
    const canal = u ? canales.find((c) => c.id === u.canalPreferido) || canales[0] : null;
    try { await enviarDesafio(d, canal ? canal.id : 'email', canal ? canal.destino : '', 'recuperar', u); } catch (e) { console.error('[recuperación]', e.message); }
    registrar(u || null, 'pedido de recuperación de contraseña', { detalle: u ? '' : dato.slice(0, 60), ip });
    return json(res, 200, { desafio: d.id, minutos: CODIGO_MINUTOS });
  }
  if (p === 'recuperar/confirmar' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (limited(`recuperar-codigo:${ip}`, 20, 15 * 60000)) return fail(res, 429, 'Demasiados intentos. Esperá unos minutos.');
    const d = desafioVigente(b.desafio, ['recuperar']);
    const nueva = String(b.nueva || '');
    if (nueva.length < 10) return fail(res, 400, 'La nueva contraseña debe tener al menos 10 caracteres.');
    verificarCodigo(d, b.codigo);
    const u = users.find((x) => x.id === d.userId && x.activo !== false);
    desafios.delete(d.id);
    if (!u) return fail(res, 400, 'No se pudo restablecer la contraseña.');
    Object.assign(u, hashPassword(nueva));
    if (d.canal === 'sms') u.celularVerificado = true; else u.emailVerificado = true;
    saveUsers();
    sessions.forEach((s, k) => { if (s.userId === u.id) sessions.delete(k); });
    chat.desconectarUsuario(u.id);
    registrar(u, 'contraseña restablecida con código', { registro: d.canal === 'sms' ? 'por SMS' : 'por email', ip });
    return json(res, 200, { ok: true });
  }

  /* ----- App del afiliado, validación de prestadores y webhook de WhatsApp (autenticación propia, sin la sesión del panel) ----- */
  if (p.startsWith('app/v1/') && atencion.RUTAS_APP.test(p.slice('app/v1/'.length))) {
    credenciales.cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204, SECURITY_HEADERS); res.end(); return undefined; }
    await atencion.apiApp(req, res, url, p.slice('app/v1/'.length), credenciales.sesionApp(req));
    return undefined;
  }
  if (p.startsWith('app/') || p.startsWith('validacion/') || p.startsWith('webhooks/') || p.startsWith('papeles-afiliado/')) {
    if (await credenciales.apiPublica(req, res, url, p, ip, urlPublica(req))) return undefined;
  }
  if (p === 'legales/buzon' && await juridico.apiPublica(req, res, url, p)) return undefined;
  if (p.startsWith('voz/') && await voz.apiPublica(req, res, url, p)) return undefined;
  if ((p.startsWith('firma-afiliado/') || p.startsWith('verificar/ficha/') || p.startsWith('qr-arca/')) && await fichas.apiPublica(req, res, url, p)) return undefined;

  if (p === 'salir' && req.method === 'POST') {
    const token = parseCookies(req)[COOKIE];
    if (token) { sessions.delete(token); chat.desconectarToken(token); }
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
  }

  if (!user) return fail(res, 401, 'Iniciá sesión para continuar.');
  const rol = modelo.rolDe(user.rol);
  if (!rol) return fail(res, 403, 'Rol desconocido.');

  /* ----- Chat interno (todos los usuarios; los grupos los administra Dirección) ----- */
  if (p.startsWith('chat/')) return chat.api(req, res, url, p.slice(5), user);

  /* ----- Credenciales digitales (Comercial; la validación también para Prestacional) ----- */
  /* ----- Firmas de la Dirección médica ----- */
  if (p.startsWith('firmas/')) return firmas.api(req, res, url, p.slice('firmas/'.length), user);

  /* ----- Asistente telefónico: configuración y probador del flujo (Comercial y Dirección) ----- */
  /* ----- Ventas: Fichas, eventos y base normativa ----- */
  if (p === 'fichas' || p.startsWith('fichas/') || p === 'eventos' || p.startsWith('eventos/')) return fichas.api(req, res, url, p, user, urlPublica(req));
  if (p === 'normativa' || p.startsWith('normativa/')) return normativa.api(req, res, url, p, user);

  /* ----- Afiliados: altas y bajas del padrón ARCA/SSS (aplica Dirección) ----- */
  if (p === 'padron' || p.startsWith('padron/')) return padron.api(req, res, url, p, user);

  /* ----- Atención al afiliado en su nombre y telemedicina (profesionales) ----- */
  if (p.startsWith('atencion/')) return atencion.apiPanel(req, res, url, p.slice('atencion/'.length), user, { comercialEscribe: modelo.puedeEscribir(user.rol, 'afiliados'), tele: modelo.puede(user.rol, 'telemedicina'), teleEscribe: !!rol.escritura && !(rol.lectura || []).includes('telemedicina'), telemedico: user.rol === 'telemedico', autorizacionesEscribe: modelo.puedeEscribir(user.rol, 'autorizaciones') });
  /* ----- Mesa de entradas de Autorizaciones: tomar, liberar, reasignar y resolver ----- */
  if (p.startsWith('mesa/')) return mesaAut.api(req, res, url, p.slice('mesa/'.length), user);
  if (p.startsWith('voz/')) return voz.apiPanel(req, res, url, p.slice('voz/'.length), user, { ver: modelo.puede(user.rol, 'comercial'), operar: modelo.puedeEscribir(user.rol, 'afiliados') });

  if (p.startsWith('credenciales/')) {
    const comercial = modelo.puede(user.rol, 'comercial');
    return credenciales.apiPanel(req, res, url, p.slice('credenciales/'.length), user, {
      comercial,
      escribe: comercial && rol.escritura && !(rol.lectura || []).includes('comercial'),
      // Validar la credencial con el token en vivo: no la usan los sectores de Prestacional (cobertura puntual o por fecha)
      valida: rol.escritura && modelo.usaValidador(user.rol) && (comercial || modelo.puede(user.rol, 'prestacional')),
      admin: user.rol === 'admin',
      prestacionalEscribe: modelo.puedeEscribir(user.rol, 'prestadores'),
      // Altas, papeles, tilde manual y bajas: Dirección, el área operativa de Credenciales o un usuario con el permiso explícito
      opera: modelo.operaCredenciales(user),
      base: urlPublica(req)
    });
  }

  if (p === 'mi-cuenta/canal' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (!canalesDe(user).some((c) => c.id === b.canal)) return fail(res, 400, 'Ese medio no está cargado en tu usuario. Pedíselo a Dirección.');
    user.canalPreferido = b.canal;
    saveUsers();
    registrar(user, 'cambio de medio de verificación', { registro: b.canal === 'sms' ? 'SMS' : 'email' });
    return json(res, 200, { usuario: publicUser(user) });
  }

  if (p === 'password' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (limited(`pass:${user.id}`, 10, 15 * 60000)) return fail(res, 429, 'Demasiados intentos.');
    if (!verifyPassword(b.actual, user)) return fail(res, 400, 'La contraseña actual no es correcta.');
    if (String(b.nueva || '').length < 10) return fail(res, 400, 'La nueva contraseña debe tener al menos 10 caracteres.');
    Object.assign(user, hashPassword(b.nueva));
    saveUsers();
    registrar(user, 'cambio de contraseña');
    return json(res, 200, { ok: true });
  }

  if (p === 'rev' && req.method === 'GET') return json(res, 200, { rev: db.meta.rev });
  if (p === 'datos' && req.method === 'GET') {
    const v = modelo.filtrar(db, user.rol, user);
    // Quien no es de Legales no ve los expedientes, pero sí que el afiliado tiene un caso o una medida cautelar
    if (Array.isArray(v.afiliados) && !modelo.puede(user.rol, 'legal')) {
      const ids = new Set([].concat((db.expedientes || []).map((e) => e.partes && e.partes.afiliadoId), (db.notificacionesLegales || []).map((n) => n.afiliadoId)).filter(Boolean));
      v.afiliados = v.afiliados.map((a) => { if (!ids.has(a.id)) return a; const e = juridicoCore.estadoAfiliado(db, a.id); return e.nivel === 'ninguno' ? a : Object.assign({}, a, { estadoLegal: { nivel: e.nivel, motivo: juridicoCore.motivoPublico(e) } }); });
    }
    // Padrón General con la cobertura de cada persona para quien no ve Afiliados (Prestacional y Telemedicina).
    // Los sectores de Prestacional no reciben el listado abierto: solo la cobertura de sus propios pedidos e
    // internaciones (y Dirección médica, la de sus pacientes de telemedicina).
    const hoyAr = calcFechas.hoy();
    const areas = modelo.areasDe(user.rol);
    let padronCob = null;
    if (rol.modulos.includes('prestacional') && Array.isArray(areas)) {
      padronCob = internacionesCore.padronDelSector(db, credAlta.padronGeneral(db, hoyAr), areas);
      if (rol.modulos.includes('telemedicina')) {
        const tele = credAlta.padronParaRol(db, ['telemedicina'], hoyAr) || [];
        const ya = new Set(padronCob.map((f) => `${f.afiliadoId}|${f.miembroId}`));
        padronCob = padronCob.concat(tele.filter((f) => !ya.has(`${f.afiliadoId}|${f.miembroId}`)));
      }
    } else padronCob = credAlta.padronParaRol(db, rol.modulos, hoyAr);
    if (padronCob) v.padronCobertura = padronCob;
    // Liquidación de facturas sin Afiliados: el alta y la baja de quienes figuran en las facturas (cobertura a la fecha de cada práctica)
    if (!Array.isArray(v.afiliados) && rol.modulos.includes('prestacional') && modelo.veArea(user.rol, 'liquidacion')) v.historialCobertura = prest.historialCoberturaPara(db);
    // Requisitos del alta para quien ve Credenciales sin las Fichas o sin las cobranzas (ya calculados)
    const reqAltas = credAlta.requisitosParaRol(db, { modulos: rol.modulos, ve: modelo.veCredenciales(user.rol) }, calcFechas.hoy());
    if (reqAltas) v.requisitosAltas = reqAltas;
    return json(res, 200, v);
  }

  if (p === 'ops' && req.method === 'POST') {
    if (!rol.escritura) return fail(res, 403, 'Tu usuario es de solo lectura.');
    const b = await readJsonBody(req, MAX_JSON);
    if (!Array.isArray(b.ops)) return fail(res, 400, 'Operaciones inválidas.');
    const respaldo = JSON.stringify(db);
    const hechos = [];
    try { b.ops.forEach((op) => { const r = applyOp(op, user); if (r) hechos.push(r); }); } catch (e) { db = JSON.parse(respaldo); return fail(res, 400, e.message); }
    saveDb();
    hechos.slice(0, 50).forEach((h) => registrar(user, h.accion, h));
    if (hechos.length > 50) registrar(user, 'operaciones agrupadas', { cantidad: hechos.length - 50 });
    return json(res, 200, { rev: db.meta.rev });
  }

  /* ----- Archivos adjuntos ----- */
  const mFile = p.match(/^archivos\/([a-zA-Z0-9_-]+)$/);
  if (mFile && req.method === 'GET') {
    const doc = db.documentos.find((d) => d.id === mFile[1]);
    if (!doc || !modelo.puedeVerDocumento(user.rol, doc)) return fail(res, 404, 'Archivo no encontrado.');
    const file = path.join(FILES_DIR, safeId(doc.id));
    if (!fs.existsSync(file)) return fail(res, 404, 'Archivo no encontrado.');
    const esFoto = doc.categoria === 'Foto del legajo';
    // Las fotos del legajo se muestran en cada pantalla: no se registran como descarga
    if (!esFoto) registrar(user, modelo.esDocSalud(doc) ? 'consulta de certificado o estudio médico' : 'descarga de archivo', { coleccion: 'documentos', id: doc.id, registro: doc.nombre });
    res.writeHead(200, Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': doc.tipo || 'application/octet-stream',
      'Content-Disposition': `${url.searchParams.get('descargar') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(doc.nombre)}`,
      'Cache-Control': esFoto ? 'private, max-age=600' : 'private, no-store'
    }));
    return fs.createReadStream(file).pipe(res);
  }
  if (p === 'archivos' && req.method === 'POST') {
    const q = url.searchParams;
    const entidad = q.get('entidad');
    const doc = { entidad, entidadId: q.get('entidadId') || null };
    if (!(entidad in modelo.ENTIDADES_DOC)) return fail(res, 400, 'Entidad inválida.');
    if (!modelo.puedeAdjuntar(user.rol, entidad, String(q.get('categoria') || ''))) return fail(res, 403, entidad === 'personal' || entidad === 'ausencia' ? 'Solo Recursos humanos puede modificar los legajos.' : 'No tenés permiso para adjuntar este archivo.');
    if (limited(`subida:${user.id}`, 120, 60 * 60000)) return fail(res, 429, 'Subiste muchos archivos seguidos. Probá más tarde.');
    const buf = await readBody(req, MAX_FILE);
    if (!buf.length) return fail(res, 400, 'El archivo está vacío.');
    Object.assign(doc, {
      id: uid('doc'),
      nombre: String(q.get('nombre') || 'archivo').replace(/[\\/\r\n"]/g, '_').slice(0, 160),
      tipo: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100),
      tamano: buf.length,
      categoria: String(q.get('categoria') || 'Otro').slice(0, 60),
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      subidoPor: user.usuario,
      subidoEn: new Date().toISOString(),
      creadoEn: new Date().toISOString()
    });
    fs.writeFileSync(path.join(FILES_DIR, doc.id), buf);
    db.documentos.push(doc);
    saveDb();
    registrar(user, 'archivo adjunto', { coleccion: 'documentos', id: doc.id, registro: `${doc.nombre} · ${entidad}` });
    return json(res, 201, { documento: doc });
  }
  if (mFile && req.method === 'DELETE') {
    const i = db.documentos.findIndex((d) => d.id === mFile[1]);
    if (i < 0) return fail(res, 404, 'Archivo no encontrado.');
    const doc = db.documentos[i];
    if (!modelo.puedeVerDocumento(user.rol, doc) || !modelo.puedeAdjuntar(user.rol, doc.entidad, doc.categoria || '')) return fail(res, 403, 'No tenés permiso para eliminar este archivo.');
    db.documentos.splice(i, 1);
    fs.rm(path.join(FILES_DIR, safeId(doc.id)), { force: true }, () => {});
    saveDb();
    registrar(user, 'archivo eliminado', { coleccion: 'documentos', id: doc.id, registro: doc.nombre });
    return json(res, 200, { ok: true });
  }

  /* ----- Asistente de IA ----- */
  if (p === 'ia/conversaciones' && req.method === 'GET') return json(res, 200, { conversaciones: listarConversaciones(user), ia: agente.disponible() });
  const mConv = p.match(/^ia\/conversaciones\/([a-zA-Z0-9_-]+)$/);
  if (mConv && req.method === 'GET') {
    const c = leerConversacion(mConv[1], user);
    if (!c) return fail(res, 404, 'Conversación no encontrada.');
    return json(res, 200, { conversacion: { id: c.id, titulo: c.titulo, creada: c.creada, actualizada: c.actualizada, vista: c.vista } });
  }
  if (mConv && req.method === 'DELETE') {
    const c = leerConversacion(mConv[1], user);
    if (!c) return fail(res, 404, 'Conversación no encontrada.');
    fs.rmSync(convFile(c.id), { force: true });
    return json(res, 200, { ok: true });
  }
  if (p === 'ia/chat' && req.method === 'POST') {
    const b = await readJsonBody(req, 64 * 1024);
    const texto = String(b.mensaje || '').trim().slice(0, 4000);
    if (!texto) return fail(res, 400, 'Escribí tu consulta.');
    const estado = agente.disponible();
    if (!estado.disponible) return fail(res, 503, estado.motivo);
    if (limited(`ia:${user.id}`, 80, 60 * 60000)) return fail(res, 429, 'Hiciste muchas consultas en la última hora. Probá en unos minutos.');
    if (conversando.has(user.id)) return fail(res, 409, 'Esperá a que termine la consulta anterior.');
    let conv = b.conversacionId ? leerConversacion(b.conversacionId, user) : null;
    if (!conv) conv = { id: uid('conv'), userId: user.id, titulo: 'Nueva consulta', creada: new Date().toISOString(), actualizada: null, mensajes: [], vista: [], uso: null };

    res.writeHead(200, Object.assign({}, SECURITY_HEADERS, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' }));
    const emit = (evento, datos) => { if (!res.writableEnded) res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`); };
    const control = new AbortController();
    res.on('close', () => { if (!res.writableFinished) control.abort(); });
    const latido = setInterval(() => { if (!res.writableEnded) res.write(': latido\n\n'); }, 15000);
    conversando.add(user.id);
    emit('inicio', { conversacionId: conv.id });
    try {
      const r = await agente.conversar({ conv, texto, db: modelo.filtrar(db, user.rol, user), usuario: user.nombre || user.usuario, rol: user.rol, empresa: (db.config.empresa || {}).nombre, emit, signal: control.signal });
      writeJsonAtomic(convFile(conv.id), conv);
      registrar(user, 'consulta al asistente', { registro: texto.slice(0, 90) });
      emit('fin', { texto: r.texto, herramientas: r.herramientas, titulo: conv.titulo });
    } catch (e) {
      if (!control.signal.aborted) {
        console.error('[IA]', e.status || '', e.message);
        const msg = e.status === 401 ? 'La clave de la API de Claude no es válida. Revisá ANTHROPIC_API_KEY en el servidor.'
          : e.status === 429 ? 'El servicio de IA está saturado o se alcanzó el límite de uso. Probá en unos minutos.'
            : e.status >= 500 ? 'El servicio de IA no respondió. Probá de nuevo en unos minutos.'
              : e.rechazo ? e.message : `No se pudo completar la consulta: ${e.message}`;
        emit('error', { mensaje: msg });
      }
      if (conv.vista.length) writeJsonAtomic(convFile(conv.id), conv);
    } finally {
      clearInterval(latido);
      conversando.delete(user.id);
      res.end();
    }
    return undefined;
  }
  if (p === 'ia/extraer' && req.method === 'POST') {
    if (!modelo.puede(user.rol, 'finanzas') || !rol.escritura) return fail(res, 403, 'Tu usuario no puede cargar comprobantes.');
    const estado = agente.disponible();
    if (!estado.disponible) return fail(res, 503, estado.motivo);
    if (limited(`extraer:${user.id}`, 60, 60 * 60000)) return fail(res, 429, 'Leíste muchos comprobantes seguidos. Probá más tarde.');
    const buf = await readBody(req, 12 * 1024 * 1024);
    try {
      const datos = await agente.extraerComprobante({ buffer: buf, mime: String(req.headers['content-type'] || '').split(';')[0].trim(), db });
      registrar(user, 'lectura de comprobante con IA', { registro: `${datos.proveedor_nombre || ''} ${datos.numero || ''}`.trim() });
      return json(res, 200, { datos });
    } catch (e) {
      console.error('[IA extraer]', e.status || '', e.message);
      return fail(res, e.status === 400 ? 400 : 502, e.status === 400 ? e.message : `No se pudo leer el comprobante: ${e.message}`);
    }
  }

  if (p === 'ia/certificado' && req.method === 'POST') {
    if (!modelo.editaLegajos(user.rol)) return fail(res, 403, 'Solo Recursos humanos carga certificados en los legajos.');
    const estado = agente.disponible();
    if (!estado.disponible) return fail(res, 503, estado.motivo);
    if (limited(`certificado:${user.id}`, 80, 60 * 60000)) return fail(res, 429, 'Leíste muchos certificados seguidos. Probá más tarde.');
    const b = await readJsonBody(req);
    const doc = db.documentos.find((d) => d.id === b.documentoId);
    const persona = db.personal.find((x) => x.id === b.personalId);
    if (!doc || !persona || !modelo.puedeVerDocumento(user.rol, doc)) return fail(res, 404, 'No se encontró el certificado o el legajo.');
    const archivo = path.join(FILES_DIR, safeId(doc.id));
    if (!fs.existsSync(archivo)) return fail(res, 404, 'El archivo del certificado no está en el servidor.');
    try {
      const datos = await agente.leerCertificado({ buffer: fs.readFileSync(archivo), mime: String(doc.tipo || '').split(';')[0].trim(), persona, hoy: calcFechas.hoy() });
      registrar(user, 'lectura de certificado médico con IA', { coleccion: 'personal', id: persona.id, registro: `${persona.apellido}, ${persona.nombre}` });
      return json(res, 200, { datos });
    } catch (e) {
      console.error('[IA certificado]', e.status || '', e.message);
      return fail(res, e.status === 400 ? 400 : 502, e.status === 400 ? e.message : `No se pudo leer el certificado: ${e.message}`);
    }
  }

  /* ----- Módulo prestacional ----- */
  if (p === 'ia/prestacional' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const COL = { habilitacion: 'habilitaciones', contrato: 'contratosPrest', valores: 'listasValores', factura: 'liquidaciones' };
    if (!COL[b.tipo]) return fail(res, 400, 'Tipo de documento inválido.');
    if (!modelo.puedeEscribir(user.rol, COL[b.tipo])) return fail(res, 403, 'Tu usuario no puede cargar documentos de prestadores.');
    if (limited(`prest:${user.id}`, 120, 60 * 60000)) return fail(res, 429, 'Leíste muchos documentos seguidos. Probá en unos minutos.');
    const doc = db.documentos.find((d) => d.id === b.documentoId);
    if (!doc || !modelo.puedeVerDocumento(user.rol, doc)) return fail(res, 404, 'No se encontró el archivo.');
    const archivo = path.join(FILES_DIR, safeId(doc.id));
    if (!fs.existsSync(archivo)) return fail(res, 404, 'El archivo no está en el servidor.');
    try {
      const datos = await iaPrest.leer({ tipo: b.tipo, buffer: fs.readFileSync(archivo), mime: String(doc.tipo || '').split(';')[0].trim(), nombre: doc.nombre, hoy: calcFechas.hoy() });
      registrar(user, `lectura de ${{ habilitacion: 'habilitación', contrato: 'contrato', valores: 'planilla de valores', factura: 'factura de prestador' }[b.tipo]}${datos.conIA ? ' con IA' : ''}`, { coleccion: COL[b.tipo], registro: doc.nombre });
      return json(res, 200, { datos });
    } catch (e) {
      console.error('[IA prestacional]', e.status || '', e.message);
      return fail(res, e.status === 400 || e.status === 503 ? e.status : 502, e.status === 400 || e.status === 503 ? e.message : `No se pudo leer el documento: ${e.message}`);
    }
  }
  if (p === 'prestacional/cobertura' || p.startsWith('prestacional/internaciones/')) return internaciones.api(req, res, url, p.slice('prestacional/'.length), user);
  if (p === 'prestacional/aprobar-liquidacion' && req.method === 'POST') {
    // Ya no se aprueba directo: la aprobación es la firma del Director médico
    return fail(res, 409, 'Las liquidaciones se aprueban con la firma del Director médico: enviala a firmar desde la liquidación.');
  }

  /* ----- Solo dirección ----- */
  if (user.rol !== 'admin') return fail(res, 403, 'No tenés permiso para esta acción.');

  if (p === 'actividad' && req.method === 'GET') {
    await escrituras; // que se vea también lo último que pasó (solo lo que ya estaba por escribirse)
    return json(res, 200, { actividad: leerActividad(Math.min(1000, Number(url.searchParams.get('limite')) || 300), String(url.searchParams.get('q') || '').slice(0, 80)) });
  }
  if (p === 'ia/uso' && req.method === 'GET') return json(res, 200, { uso: usoIA(), ia: agente.disponible() });
  if (p === 'seguridad' && req.method === 'GET') {
    return json(res, 200, { dosPasos: DOS_PASOS, minutos: CODIGO_MINUTOS, mensajeria: mensajeria.estado(), usuarios: users.map((u) => ({ usuario: u.usuario, nombre: u.nombre || '', activo: u.activo !== false, email: !!u.email, celular: !!u.celular, emailVerificado: !!u.emailVerificado, celularVerificado: !!u.celularVerificado, canal: u.canalPreferido || null })) });
  }
  if (p === 'seguridad/prueba' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (limited(`prueba:${user.id}`, 6, 15 * 60000)) return fail(res, 429, 'Hiciste muchas pruebas seguidas. Esperá unos minutos.');
    const c = canalesDe(user).find((x) => x.id === b.canal);
    if (!c) return fail(res, 400, `Tu usuario no tiene ${b.canal === 'sms' ? 'celular' : 'email'} cargado.`);
    try {
      const r = await mensajeria.enviarCodigo({ canal: c.id, destino: c.destino, codigo: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), motivo: 'prueba', nombre: user.nombre, minutos: CODIGO_MINUTOS });
      registrar(user, 'prueba de envío', { registro: c.id });
      return json(res, 200, { modo: r.modo, destino: mensajeria.enmascarar(c.id, c.destino) });
    } catch (e) { return fail(res, 502, e.message); }
  }
  if (p === 'usuarios' && req.method === 'GET') return json(res, 200, { usuarios: users.map(publicUser), roles: modelo.ROLES });
  if (p === 'usuarios' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const usuario = String(b.usuario || '').trim();
    if (!/^[\w.@-]{3,60}$/.test(usuario)) return fail(res, 400, 'El usuario debe tener entre 3 y 60 caracteres (letras, números, punto, guion o @).');
    if (users.some((x) => x.usuario.toLowerCase() === usuario.toLowerCase() && x.id !== b.id)) return fail(res, 400, `El usuario «${usuario}» ya existe.`);
    if (b.password && String(b.password).length < 10) return fail(res, 400, 'La contraseña debe tener al menos 10 caracteres.');
    if (!modelo.rolDe(b.rol)) return fail(res, 400, 'Elegí un rol válido.');
    let u = b.id ? users.find((x) => x.id === b.id) : null;
    const nuevo = !u;
    if (!u) {
      if (!b.password) return fail(res, 400, 'Definí una contraseña inicial.');
      u = { id: uid('usr'), creadoEn: new Date().toISOString() };
      users.push(u);
    }
    if (u.id === user.id && (b.rol !== 'admin' || b.activo === false)) return fail(res, 400, 'No podés quitarte el acceso de dirección.');
    const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    const celular = b.celular ? mensajeria.normalizarCelular(b.celular) : '';
    if (email && !mensajeria.emailValido(email)) { if (nuevo) users.pop(); return fail(res, 400, 'El email no es válido.'); }
    if (celular && !mensajeria.celularValido(celular)) { if (nuevo) users.pop(); return fail(res, 400, 'El celular no es válido: escribilo con código de área, por ejemplo 11 2345-6789.'); }
    if (DOS_PASOS && !email && !celular) { if (nuevo) users.pop(); return fail(res, 400, 'Cargá el email o el celular: se usan para enviar el código de la verificación en 2 pasos.'); }
    if (email !== (u.email || '')) u.emailVerificado = false;
    if (celular !== (u.celular || '')) u.celularVerificado = false;
    const canalPreferido = b.canalPreferido === 'sms' && celular ? 'sms' : b.canalPreferido === 'email' && email ? 'email' : email ? 'email' : celular ? 'sms' : null;
    const rolAntes = u.rol;
    Object.assign(u, { usuario, rol: b.rol, nombre: String(b.nombre || '').slice(0, 120), area: String(b.area || '').replace(/\s+/g, ' ').trim().slice(0, 60), turno: ['manana', 'tarde'].includes(b.turno) ? b.turno : '', email, celular, canalPreferido, activo: b.activo !== false });
    // Permiso explícito de Credenciales (altas, papeles, tilde manual): solo tiene efecto en roles que escriben Comercial
    if (b.permisos && typeof b.permisos === 'object') u.permisos = Object.assign({}, u.permisos || {}, { credenciales: b.permisos.credenciales === true });
    if (b.password) Object.assign(u, hashPassword(b.password));
    // Un cambio de rol corta la sesión y el chat: si no, seguiría viendo las pantallas (y los canales) del rol anterior
    if ((u.activo === false || b.password || (!nuevo && rolAntes !== u.rol)) && u.id !== user.id) { sessions.forEach((s, k) => { if (s.userId === u.id) sessions.delete(k); }); chat.desconectarUsuario(u.id); }
    saveUsers();
    chat.usuariosCambiaron();
    registrar(user, nuevo ? 'alta de usuario' : 'modificación de usuario', { registro: `${usuario} · ${modelo.ROLES[b.rol].nombre}${b.password && !nuevo ? ' · contraseña restablecida' : ''}` });
    return json(res, 200, { usuario: publicUser(u) });
  }
  const mUser = p.match(/^usuarios\/([a-zA-Z0-9_-]+)$/);
  if (mUser && req.method === 'DELETE') {
    if (mUser[1] === user.id) return fail(res, 400, 'No podés eliminar tu propio usuario.');
    const u = users.find((x) => x.id === mUser[1]);
    if (!u) return fail(res, 404, 'Usuario no encontrado.');
    users = users.filter((x) => x.id !== u.id);
    sessions.forEach((s, k) => { if (s.userId === u.id) sessions.delete(k); });
    chat.desconectarUsuario(u.id);
    saveUsers();
    chat.usuariosCambiaron();
    registrar(user, 'baja de usuario', { registro: u.usuario });
    return json(res, 200, { ok: true });
  }
  if (p === 'respaldo' && req.method === 'GET') {
    registrar(user, 'descarga de respaldo');
    return send(res, 200, JSON.stringify(db), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="gestion-salud-${calcFechas.hoy()}.json"` });
  }

  return fail(res, 404, 'Ruta no encontrada.');
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { return send(res, 400, 'Solicitud inválida'); }
  try {
    if (url.pathname.startsWith('/api/')) {
      // CSRF: las escrituras deben venir del mismo origen (salvo las APIs con token propio, que no usan cookies)
      const sinCookie = /^\/api\/(app|validacion|webhooks|firma-afiliado)\/|^\/api\/voz\/(vapi$|retell\/)|^\/api\/legales\/buzon$/.test(url.pathname);
      if (req.method !== 'GET' && req.headers.origin && !sinCookie) {
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        let origen = '';
        try { origen = new URL(req.headers.origin).host; } catch (e) { /* origen inválido */ }
        if (origen !== host) return fail(res, 403, 'Origen no permitido.');
      }
      return await handleApi(req, res, url);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido');
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (e) {
    if (!res.headersSent) fail(res, e.status || 500, e.status ? e.message : 'Error interno del servidor.');
    if (!e.status) console.error(e);
  }
});

// WebSocket del chat: comparte puerto y sesión con el sistema
server.on('upgrade', (req, socket, head) => chat.upgrade(req, socket, head));

if (require.main === module) {
  credenciales.programar(); // revisión de vencimientos: al arrancar y cada hora
  server.listen(PORT, () => {
    const ia = agente.disponible();
    const m = mensajeria.estado();
    console.log(`Sistema de Gestión en Salud en http://localhost:${PORT}  ·  datos en ${DATA_DIR}`);
    console.log(DOS_PASOS ? `Verificación en 2 pasos activa · email: ${m.email.configurado ? 'configurado' : 'sin configurar (los códigos se muestran en esta consola)'} · SMS: ${m.sms.configurado ? 'configurado' : 'sin configurar (los códigos se muestran en esta consola)'}` : 'ATENCIÓN: verificación en 2 pasos desactivada (SALUD_DOS_PASOS=0).');
    console.log(ia.disponible ? `Asistente de IA activo (${ia.modelo}, esfuerzo ${ia.esfuerzo}).` : `Asistente de IA inactivo: ${ia.motivo}`);
  });
}

module.exports = { server, chat, credenciales, firmas, juridico, voz, atencion, fichas, eventos, normativa, esperarRegistro, _db: () => db }; // _db: solo para las pruebas
