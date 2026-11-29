#!/usr/bin/env node
/* ==========================================================================
   PARALLAX · Servidor
   ---------------------------------------------------------------------------
   Servidor web sin dependencias externas (solo Node.js 18 o superior):

   · Sirve el sitio público, el Panel de Gestoría y el Área de Miembros.
   · Usuarios con contraseña cifrada (scrypt) y sesión por cookie HttpOnly.
   · Base de datos en archivos JSON dentro de DATA_DIR (escritura atómica).
   · Archivos adjuntos (contratos firmados, documentación) en DATA_DIR/archivos.
   · Los miembros solo reciben sus propios datos (ver assets/js/core/scope.js).

   Uso:
     node server/server.js
   Variables de entorno:
     PORT                      Puerto (por defecto 3000)
     PARALLAX_DATA_DIR         Carpeta de datos (por defecto ./data)
     PARALLAX_ADMIN_USER       Usuario administrador inicial (por defecto «admin»)
     PARALLAX_ADMIN_PASSWORD   Contraseña inicial; si falta, se genera y se
                               muestra una sola vez en la consola.
     PARALLAX_COOKIE_SECURE    «1» para marcar la cookie como Secure (HTTPS).
   ========================================================================== */
'use strict';

// Hora de Buenos Aires para vencimientos, reservas y constancias de firma
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { miembro: scopeMiembro } = require('../assets/js/core/scope.js');
const reglas = require('../assets/js/core/reglas.js');
const arca = require('./arca.js');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.PARALLAX_DATA_DIR || path.join(ROOT, 'data'));
const COOKIE = 'plx_sesion';
const SESSION_TTL = 12 * 3600 * 1000;
const COOKIE_SECURE = process.env.PARALLAX_COOKIE_SECURE === '1';
const MAX_JSON = 25 * 1024 * 1024;
const MAX_FILE = 15 * 1024 * 1024;

const { COLLECTIONS, readJson, writeJsonAtomic, emptyDb, hashPassword, verifyPassword, publicUser, uid, safeId, abrirCuenta } = require('./cuenta.js');

/* ---------- Modo de funcionamiento ----------
   · Clásico: un solo prestador (PARALLAX) en DATA_DIR.
   · Suite (PARALLAX_MODE=suite): una cuenta aislada por suscriptor, con su
     suscripción, su cobro en Mercado Pago y su certificado de ARCA propios. */
const SUITE = process.env.PARALLAX_MODE === 'suite';
fs.mkdirSync(DATA_DIR, { recursive: true });
const suite = SUITE ? require('./suite.js').crear({ dataDir: DATA_DIR, cookieSecure: COOKIE_SECURE }) : null;
const arcaDe = (T) => (SUITE ? suite.arcaDe(T) : arca);

let UNICA = null;
if (!SUITE) {
  UNICA = abrirCuenta(DATA_DIR);
  // Administrador inicial
  if (!UNICA.users.some((u) => u.rol === 'admin')) {
    const usuario = process.env.PARALLAX_ADMIN_USER || 'admin';
    const password = process.env.PARALLAX_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    UNICA.users.push(Object.assign({ id: uid('usr'), usuario, rol: 'admin', nombre: 'Administración', activo: true, creadoEn: new Date().toISOString() }, hashPassword(password)));
    UNICA.saveUsers();
    if (!process.env.PARALLAX_ADMIN_PASSWORD) {
      console.log('\n  Usuario administrador creado');
      console.log(`  Usuario:    ${usuario}`);
      console.log(`  Contraseña: ${password}`);
      console.log('  Guardala ahora y cambiala desde Configuración en el panel.\n');
    }
  }
}

/* ---------- Sesiones ---------- */
const sessions = new Map(); // token → { cuentaId, userId, exp }
function createSession(T, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { cuentaId: T.id, userId, exp: Date.now() + SESSION_TTL });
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
/** Cierra todas las sesiones de un usuario (por ejemplo, al restablecer su contraseña). */
function revocarSesiones(cuentaId, userId) {
  sessions.forEach((s, k) => { if (s.cuentaId === cuentaId && s.userId === userId) sessions.delete(k); });
}
/** Sesión vigente: { T, user } o null. La cuenta sale de la sesión, nunca del pedido. */
function currentSession(req) {
  const token = parseCookies(req)[COOKIE];
  const s = token && sessions.get(token);
  if (!s || s.exp < Date.now()) { if (token) sessions.delete(token); return null; }
  const T = SUITE ? suite.cuenta(s.cuentaId) : UNICA;
  const u = T && T.users.find((x) => x.id === s.userId && x.activo !== false);
  if (!u) return null;
  s.exp = Date.now() + SESSION_TTL; // renovación deslizante
  return { T, user: u };
}
function cookieHeader(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;
}
setInterval(() => { const now = Date.now(); sessions.forEach((s, k) => { if (s.exp < now) sessions.delete(k); }); }, 600000).unref();

/* ---------- Límite de intentos ---------- */
const attempts = new Map(); // clave → { n, until }
function limited(key, max, windowMs) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) { attempts.set(key, { n: 1, until: now + windowMs }); return false; }
  a.n += 1;
  return a.n > max;
}

/* ---------- HTTP ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, Object.assign({}, SECURITY_HEADERS, headers));
  res.end(body);
}
function json(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Parallax': 'servidor' }, headers));
}
const fail = (res, status, error) => json(res, status, { error });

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
    // Descarta claves peligrosas (contaminación de prototipos)
    return JSON.parse(buf.toString('utf8') || '{}', (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  } catch (e) {
    throw Object.assign(new Error('JSON inválido.'), { status: 400 });
  }
}

/* ---------- Archivos estáticos ---------- */
const PAGES = new Set(['/index.html', '/gestoria.html', '/miembros.html', '/ingresar.html', '/suite.html', '/suite-panel.html', '/terminos.html', '/privacidad.html', '/centro.html']);
function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = SUITE ? '/suite.html' : '/index.html';
  if (!PAGES.has(pathname) && !pathname.startsWith('/assets/')) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
  const file = path.normalize(path.join(ROOT, pathname));
  if (!file.startsWith(path.join(ROOT, path.sep)) || file.includes(`${path.sep}.`)) return send(res, 403, 'Prohibido');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    };
    res.writeHead(200, Object.assign({}, SECURITY_HEADERS, headers));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- Operaciones de datos (solo administración) ---------- */
function applyOp(T, op) {
  if (!op || typeof op !== 'object') throw new Error('Operación inválida.');
  if (op.op === 'config') {
    if (!op.config || typeof op.config !== 'object') throw new Error('Configuración inválida.');
    T.db.config = op.config;
    return;
  }
  if (op.op === 'replace') {
    const nuevo = op.db;
    if (!nuevo || typeof nuevo !== 'object') throw new Error('Datos inválidos.');
    const rev = T.db.meta.rev;
    T.db = Object.assign(emptyDb(), nuevo);
    COLLECTIONS.forEach((c) => { if (!Array.isArray(T.db[c])) T.db[c] = []; });
    T.db.meta = Object.assign({}, nuevo.meta || {}, { rev, inicializado: true });
    return;
  }
  if (!COLLECTIONS.includes(op.col)) throw new Error('Colección inválida.');
  const list = T.db[op.col];
  if (op.op === 'insert') {
    if (!op.rec || typeof op.rec.id !== 'string') throw new Error('Registro inválido.');
    const i = list.findIndex((x) => x.id === op.rec.id);
    if (i >= 0) list[i] = op.rec; else list.push(op.rec);
  } else if (op.op === 'update') {
    const rec = list.find((x) => x.id === op.id);
    if (rec && op.patch && typeof op.patch === 'object') Object.assign(rec, op.patch);
  } else if (op.op === 'remove') {
    const i = list.findIndex((x) => x.id === op.id);
    if (i >= 0) {
      list.splice(i, 1);
      if (op.col === 'documentos') fs.rm(path.join(T.filesDir, safeId(op.id)), { force: true }, () => {});
    }
  } else {
    throw new Error('Operación desconocida.');
  }
}

/* ---------- Rutas de la API ---------- */
async function handleApi(req, res, url) {
  const p = url.pathname.replace(/^\/api\//, '');
  const ses = currentSession(req);
  const user = ses ? ses.user : null;
  const ip = req.socket.remoteAddress || '';
  const admin = user && user.rol === 'admin';
  // Cuenta (espacio de datos) del pedido. En modo Suite solo existe con sesión.
  let T = ses ? ses.T : UNICA;

  /* ----- PARALLAX Suite: registro, cobro (webhook) y cuenta del suscriptor ----- */
  if (SUITE && p.startsWith('suite/')) {
    return suite.handle({ req, res, url, p, ses, ip, json, fail, readJsonBody, readBody, limited, createSession, cookieHeader, publicUser, SESSION_TTL, revocarSesiones });
  }

  // Estado y sesión
  if (p === 'estado' && req.method === 'GET') {
    const out = { servidor: true, usuario: publicUser(user) };
    if (SUITE) { out.suite = true; out.cuenta = ses ? suite.cuentaPublica(ses.T) : null; }
    return json(res, 200, out);
  }

  if (p === 'ingresar' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const usuario = String(body.usuario || '').trim().toLowerCase();
    if (limited(`login:${ip}`, 20, 15 * 60000) || limited(`login:${usuario}`, 8, 15 * 60000)) {
      return fail(res, 429, 'Demasiados intentos. Esperá unos minutos y volvé a intentar.');
    }
    // Suite: el dueño ingresa con su email; los miembros indican la cuenta (slug) de su coworking
    if (SUITE) T = suite.cuentaParaIngreso(usuario, body.cuenta);
    const u = T && T.users.find((x) => x.usuario.toLowerCase() === usuario);
    if (!u || u.activo === false || !verifyPassword(body.password, u)) return fail(res, 401, 'Usuario o contraseña incorrectos.');
    attempts.delete(`login:${usuario}`);
    u.ultimoIngreso = new Date().toISOString();
    T.saveUsers();
    return json(res, 200, { usuario: publicUser(u) }, { 'Set-Cookie': cookieHeader(createSession(T, u.id), SESSION_TTL / 1000) });
  }

  if (p === 'salir' && req.method === 'POST') {
    const token = parseCookies(req)[COOKIE];
    if (token) sessions.delete(token);
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
  }

  // Consulta pública desde el sitio (solo en modo clásico)
  if (p === 'consultas' && req.method === 'POST' && !SUITE) {
    if (limited(`consulta:${ip}`, 10, 60 * 60000)) return fail(res, 429, 'Recibimos muchas consultas desde tu conexión. Probá más tarde.');
    const b = await readJsonBody(req, 64 * 1024);
    const s = (v, n) => String(v || '').trim().slice(0, n);
    const consulta = {
      id: uid('cta'), nombre: s(b.nombre, 120), empresa: s(b.empresa, 120), email: s(b.email, 160), telefono: s(b.telefono, 40),
      interes: s(b.interes, 80), puestos: Number(b.puestos) || null, mensaje: s(b.mensaje, 2000),
      fecha: new Date().toISOString(), estado: 'nueva', origen: 'sitio', creadoEn: new Date().toISOString()
    };
    if (consulta.nombre.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(consulta.email) || consulta.mensaje.length < 10) {
      return fail(res, 400, 'Revisá los datos de la consulta.');
    }
    T.db.consultas.push(consulta);
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 201, { consulta: { id: consulta.id } });
  }

  if (!user) return fail(res, 401, 'Iniciá sesión para continuar.');

  // Suite: suscripción impaga y límites del plan se aplican en el servidor, no solo en la pantalla
  if (SUITE) {
    const bloqueo = suite.guardia(T, p, req.method);
    if (bloqueo) return fail(res, bloqueo.status, bloqueo.error);
  }

  if (p === 'password' && req.method === 'POST') {
    const b = await readJsonBody(req);
    if (!verifyPassword(b.actual, user)) return fail(res, 400, 'La contraseña actual no es correcta.');
    if (String(b.nueva || '').length < 8) return fail(res, 400, 'La nueva contraseña debe tener al menos 8 caracteres.');
    Object.assign(user, hashPassword(b.nueva));
    T.saveUsers();
    return json(res, 200, { ok: true });
  }

  if (p === 'rev' && req.method === 'GET') return json(res, 200, { rev: T.db.meta.rev });

  if (p === 'datos' && req.method === 'GET') {
    if (admin) return json(res, 200, T.db);
    return json(res, 200, scopeMiembro(T.db, user.locatarioId));
  }

  // Área de Miembros
  if (p === 'miembro/perfil' && req.method === 'POST' && user.rol === 'miembro') {
    const b = await readJsonBody(req);
    const loc = T.db.locatarios.find((l) => l.id === user.locatarioId);
    if (!loc) return fail(res, 404, 'Legajo no encontrado.');
    const email = String(b.email || '').trim().slice(0, 160);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail(res, 400, 'Ingresá un email válido.');
    loc.email = email;
    loc.telefono = String(b.telefono || '').trim().slice(0, 40);
    loc.actualizadoEn = new Date().toISOString();
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 200, { ok: true });
  }
  if (p === 'miembro/solicitud' && req.method === 'POST' && user.rol === 'miembro') {
    if (limited(`solicitud:${user.id}`, 30, 60 * 60000)) return fail(res, 429, 'Enviaste muchas solicitudes. Probá más tarde.');
    const b = await readJsonBody(req, 64 * 1024);
    const loc = T.db.locatarios.find((l) => l.id === user.locatarioId) || {};
    const consulta = {
      id: uid('cta'), origen: 'miembro', locatarioId: user.locatarioId, nombre: loc.nombreComercial || user.nombre,
      empresa: loc.nombreComercial || '', email: loc.email || '', telefono: loc.telefono || '',
      tipo: String(b.tipo || '').slice(0, 80), interes: String(b.tipo || '').slice(0, 80),
      fechaDeseada: String(b.fechaDeseada || '').slice(0, 20), mensaje: String(b.mensaje || '').trim().slice(0, 2000),
      fecha: new Date().toISOString(), estado: 'nueva', creadoEn: new Date().toISOString()
    };
    if (consulta.mensaje.length < 5) return fail(res, 400, 'Contanos brevemente qué necesitás.');
    T.db.consultas.push(consulta);
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 201, { consulta });
  }

  // Firma del contrato por el miembro
  const clientIp = String(req.headers['x-forwarded-for'] || ip).split(',')[0].trim();
  const ua = String(req.headers['user-agent'] || '').slice(0, 240);
  const ahoraIso = () => new Date().toISOString();
  const propioContrato = (id) => T.db.contratos.find((c) => c.id === id && c.locatarioId === user.locatarioId);

  if (p === 'miembro/contrato/visto' && req.method === 'POST' && user.rol === 'miembro') {
    const b = await readJsonBody(req);
    const c = propioContrato(b.contratoId);
    if (!c || !c.firma) return fail(res, 404, 'Contrato no encontrado.');
    c.firma = reglas.firma.registrarVista(c, { fecha: ahoraIso(), actor: user.usuario, ip: clientIp, ua });
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 200, { firma: c.firma });
  }
  if (p === 'miembro/contrato/firmar' && req.method === 'POST' && user.rol === 'miembro') {
    if (limited(`firma:${user.id}`, 10, 15 * 60000)) return fail(res, 429, 'Demasiados intentos. Esperá unos minutos.');
    const b = await readJsonBody(req, 1024 * 1024);
    if (!verifyPassword(b.password, user)) return fail(res, 400, 'La contraseña no es correcta.');
    const c = propioContrato(b.contratoId);
    if (!c) return fail(res, 404, 'Contrato no encontrado.');
    try {
      c.firma = reglas.firma.firmarCliente(c, { nombre: b.nombre, dni: b.dni, imagen: typeof b.imagen === 'string' && b.imagen.length < 600000 ? b.imagen : null }, { fecha: ahoraIso(), actor: user.usuario, ip: clientIp, ua });
    } catch (e) { return fail(res, 400, e.message); }
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 200, { firma: c.firma });
  }

  // Reservas de salas por el miembro
  if (p === 'miembro/reservas' && req.method === 'POST' && user.rol === 'miembro') {
    if (limited(`reserva:${user.id}`, 40, 60 * 60000)) return fail(res, 429, 'Hiciste muchas reservas seguidas. Probá más tarde.');
    const b = await readJsonBody(req);
    const d = { salaId: String(b.salaId || ''), fecha: String(b.fecha || ''), desde: String(b.desde || ''), hasta: String(b.hasta || ''), titulo: b.titulo, personas: b.personas, locatarioId: user.locatarioId };
    const err = reglas.reservas.validar(T.db, d, new Date());
    if (err) return fail(res, 400, err);
    const { reserva, consumo } = reglas.reservas.armar(T.db, d, { id: uid('rsv'), consumoId: uid('cns'), fecha: ahoraIso(), origen: 'miembro' });
    T.db.reservas.push(reserva);
    if (consumo) T.db.consumos.push(consumo);
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 201, { reserva, consumo });
  }
  const mCancel = p.match(/^miembro\/reservas\/([a-zA-Z0-9_-]+)\/cancelar$/);
  if (mCancel && req.method === 'POST' && user.rol === 'miembro') {
    const r = T.db.reservas.find((x) => x.id === mCancel[1] && x.locatarioId === user.locatarioId);
    if (!r || r.estado === 'cancelada') return fail(res, 404, 'Reserva no encontrada.');
    const pol = reglas.reservas.cancelacion(T.db, r, new Date());
    if (pol.yaPaso) return fail(res, 400, 'La reserva ya comenzó; no se puede cancelar.');
    r.estado = 'cancelada';
    r.canceladaEn = ahoraIso();
    if (!pol.tarde) T.db.consumos = T.db.consumos.filter((c) => c.id !== r.consumoId);
    else { const cns = T.db.consumos.find((c) => c.id === r.consumoId); if (cns) cns.nota += ' · cancelada con menos de ' + pol.horas + ' h'; }
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 200, { reserva: r, cargoMantenido: pol.tarde });
  }

  // Pagos informados por el miembro
  if (p === 'miembro/pagos' && req.method === 'POST' && user.rol === 'miembro') {
    if (limited(`pago:${user.id}`, 20, 60 * 60000)) return fail(res, 429, 'Probá más tarde.');
    const b = await readJsonBody(req);
    const importe = Number(b.importe);
    if (!(importe > 0)) return fail(res, 400, 'Indicá el importe pagado.');
    const resumen = T.db.resumenes.find((r) => r.id === b.resumenId && r.locatarioId === user.locatarioId);
    const pago = {
      id: uid('pag'), locatarioId: user.locatarioId, resumenId: resumen ? resumen.id : null, fecha: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha) ? b.fecha : reglas.util.hoyStr(),
      importe: Math.round(importe * 100) / 100, medio: String(b.medio || '').slice(0, 60), referencia: String(b.referencia || '').slice(0, 120),
      comprobanteId: T.db.documentos.some((d) => d.id === b.comprobanteId && d.locatarioId === user.locatarioId) ? b.comprobanteId : null,
      estado: 'informado', origen: 'miembro', creadoEn: ahoraIso()
    };
    T.db.pagos.push(pago);
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 201, { pago });
  }
  if (p === 'miembro/archivos' && req.method === 'POST' && user.rol === 'miembro') {
    if (limited(`subida:${user.id}`, 20, 60 * 60000)) return fail(res, 429, 'Probá más tarde.');
    const buf = await readBody(req, 10 * 1024 * 1024);
    const doc = {
      id: uid('doc'), locatarioId: user.locatarioId, contratoId: null,
      nombre: String(url.searchParams.get('nombre') || 'comprobante').replace(/[\\/\r\n]/g, '_').slice(0, 160),
      tipo: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100), tamano: buf.length,
      categoria: 'Comprobante de pago', visibleMiembro: true, subidoPor: 'miembro', subidoEn: ahoraIso(), creadoEn: ahoraIso()
    };
    fs.writeFileSync(path.join(T.filesDir, doc.id), buf);
    T.db.documentos.push(doc);
    T.db.meta.rev += 1; T.saveDb();
    return json(res, 201, { documento: doc });
  }

  // Archivos: lectura (administración o el miembro dueño)
  const mFile = p.match(/^archivos\/([a-zA-Z0-9_-]+)$/);
  if (mFile && req.method === 'GET') {
    const doc = T.db.documentos.find((d) => d.id === mFile[1]);
    if (!doc || (!admin && (doc.locatarioId !== user.locatarioId || doc.visibleMiembro === false))) return fail(res, 404, 'Archivo no encontrado.');
    const file = path.join(T.filesDir, safeId(doc.id));
    if (!fs.existsSync(file)) return fail(res, 404, 'Archivo no encontrado.');
    res.writeHead(200, Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': doc.tipo || 'application/octet-stream',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.nombre)}`,
      'Cache-Control': 'private, no-store'
    }));
    return fs.createReadStream(file).pipe(res);
  }

  if (!admin) return fail(res, 403, 'No tenés permiso para esta acción.');

  /* ----- Solo administración ----- */
  if (p === 'ops' && req.method === 'POST') {
    const b = await readJsonBody(req, MAX_JSON);
    if (!Array.isArray(b.ops)) return fail(res, 400, 'Operaciones inválidas.');
    const respaldo = JSON.stringify(T.db);
    const abonosAntes = SUITE ? suite.contarAbonos(T.db) : 0;
    try { b.ops.forEach((o) => applyOp(T, o)); } catch (e) { T.db = JSON.parse(respaldo); return fail(res, 400, e.message); }
    if (SUITE) {
      const limite = suite.validarOps(T, abonosAntes);
      if (limite) { T.db = JSON.parse(respaldo); return fail(res, 403, limite); }
    }
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 200, { rev: T.db.meta.rev });
  }

  if (p === 'usuarios' && req.method === 'GET') return json(res, 200, { usuarios: T.users.map(publicUser) });

  // Factura electrónica ARCA
  if (p === 'arca/estado' && req.method === 'GET') return json(res, 200, arcaDe(T).estado());
  if (p === 'arca/facturar' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const r = T.db.resumenes.find((x) => x.id === b.resumenId && x.estado === 'emitido');
    if (!r) return fail(res, 404, 'Resumen no encontrado.');
    if (T.db.facturas.some((f) => f.resumenId === r.id && f.estado === 'autorizada')) return fail(res, 400, 'Ese resumen ya tiene factura autorizada.');
    try {
      const factura = await arcaDe(T).facturar(T.db, r, { id: uid('fac') });
      T.db.facturas.push(factura);
      T.db.meta.rev += 1; T.saveDb();
      return json(res, 201, { factura });
    } catch (e) {
      return fail(res, 502, `ARCA: ${e.message}`);
    }
  }

  if (p === 'usuarios' && req.method === 'POST') {
    const b = await readJsonBody(req);
    const usuario = String(b.usuario || '').trim();
    if (usuario.length < 3) return fail(res, 400, 'El usuario debe tener al menos 3 caracteres.');
    if (T.users.some((x) => x.usuario.toLowerCase() === usuario.toLowerCase() && x.id !== b.id)) return fail(res, 400, `El usuario «${usuario}» ya existe.`);
    if (b.password && String(b.password).length < 8) return fail(res, 400, 'La contraseña debe tener al menos 8 caracteres.');
    let u = b.id ? T.users.find((x) => x.id === b.id) : null;
    if (!u) {
      if (!b.password) return fail(res, 400, 'Definí una contraseña inicial.');
      u = { id: uid('usr'), creadoEn: new Date().toISOString() };
      T.users.push(u);
    }
    const rol = b.rol === 'admin' ? 'admin' : 'miembro';
    if (u.id === user.id && (rol !== 'admin' || b.activo === false)) return fail(res, 400, 'No podés quitarte el acceso de administración.');
    Object.assign(u, { usuario, rol, locatarioId: rol === 'miembro' ? String(b.locatarioId || '') : null, nombre: String(b.nombre || '').slice(0, 120), activo: b.activo !== false });
    if (b.password) Object.assign(u, hashPassword(b.password));
    if (u.activo === false) sessions.forEach((s, k) => { if (s.userId === u.id) sessions.delete(k); });
    T.saveUsers();
    return json(res, 200, { usuario: publicUser(u) });
  }

  const mUser = p.match(/^usuarios\/([a-zA-Z0-9_-]+)$/);
  if (mUser && req.method === 'DELETE') {
    if (mUser[1] === user.id) return fail(res, 400, 'No podés eliminar tu propio usuario.');
    T.users = T.users.filter((u) => u.id !== mUser[1]);
    sessions.forEach((s, k) => { if (s.userId === mUser[1]) sessions.delete(k); });
    T.saveUsers();
    return json(res, 200, { ok: true });
  }

  if (p === 'archivos' && req.method === 'POST') {
    const q = url.searchParams;
    const locatarioId = q.get('locatarioId');
    // Comprobantes de gastos: se adjuntan a un gasto, no a un legajo (solo los ve administración)
    const gastoId = /^[a-zA-Z0-9_-]{4,60}$/.test(q.get('gastoId') || '') ? q.get('gastoId') : null;
    if (!gastoId && !T.db.locatarios.some((l) => l.id === locatarioId)) return fail(res, 400, 'Legajo inválido.');
    const buf = await readBody(req, MAX_FILE);
    const doc = {
      id: uid('doc'), locatarioId: gastoId ? null : locatarioId, gastoId, contratoId: q.get('contratoId') || null,
      nombre: String(q.get('nombre') || 'archivo').replace(/[\\/\r\n]/g, '_').slice(0, 160),
      tipo: String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100),
      tamano: buf.length, categoria: gastoId ? 'Comprobante de gasto' : String(q.get('categoria') || 'Otro').slice(0, 60),
      visibleMiembro: gastoId ? false : q.get('visibleMiembro') !== '0', subidoEn: new Date().toISOString(), creadoEn: new Date().toISOString()
    };
    fs.writeFileSync(path.join(T.filesDir, doc.id), buf);
    T.db.documentos.push(doc);
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 201, { documento: doc });
  }
  if (mFile && req.method === 'DELETE') {
    const i = T.db.documentos.findIndex((d) => d.id === mFile[1]);
    if (i < 0) return fail(res, 404, 'Archivo no encontrado.');
    T.db.documentos.splice(i, 1);
    fs.rm(path.join(T.filesDir, safeId(mFile[1])), { force: true }, () => {});
    T.db.meta.rev += 1;
    T.saveDb();
    return json(res, 200, { ok: true });
  }

  return fail(res, 404, 'Ruta no encontrada.');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      // Protección CSRF básica: las escrituras deben venir del mismo origen
      if (req.method !== 'GET' && req.headers.origin) {
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        if (new URL(req.headers.origin).host !== host) return fail(res, 403, 'Origen no permitido.');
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

// Copias de seguridad programadas (ver server/respaldo.js)
if (process.env.NODE_ENV !== 'test') require('./respaldo.js').programar({ dataDir: DATA_DIR });

server.listen(PORT, () => {
  console.log(`PARALLAX${SUITE ? ' Suite (multi-tenant)' : ''} en http://localhost:${PORT}  ·  datos en ${DATA_DIR}`);
});
