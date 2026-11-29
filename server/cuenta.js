/* ==========================================================================
   PARALLAX · Cuenta (espacio de datos de un prestador)
   ---------------------------------------------------------------------------
   Una «cuenta» reúne todo lo que pertenece a un coworking: su base de datos,
   sus usuarios, sus archivos adjuntos y su conexión con ARCA.

   · server.js clásico: una única cuenta en DATA_DIR.
   · PARALLAX Suite: una cuenta por suscriptor, en DATA_DIR/suite/cuentas/<id>.
     Dos cuentas nunca comparten carpeta, base ni archivos: el aislamiento es
     por directorio y se valida el identificador antes de tocar el disco.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTIONS = ['locatarios', 'planes', 'contratos', 'personas', 'accesos', 'insumos', 'consumos', 'consultas', 'resumenes', 'documentos', 'salas', 'reservas', 'pagos', 'facturas', 'cuentasFin', 'movimientos', 'gastos', 'rendiciones', 'reservasImpuestos'];

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJsonAtomic(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

function emptyDb() {
  const db = { version: 2, meta: { rev: 0, inicializado: false, creado: new Date().toISOString() }, config: null };
  COLLECTIONS.forEach((c) => (db[c] = []));
  return db;
}

/* ---------- Contraseñas ---------- */
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, user) {
  if (!user || !user.salt || !user.hash) return false;
  const a = Buffer.from(hashPassword(password, user.salt).hash, 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const publicUser = (u) => u && { id: u.id, usuario: u.usuario, rol: u.rol, locatarioId: u.locatarioId || null, nombre: u.nombre || '', activo: u.activo !== false, ultimoIngreso: u.ultimoIngreso || null };
const uid = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');

/**
 * Abre (o crea) una cuenta en `dir`.
 * opciones.id: identificador de la cuenta (solo en modo multi-tenant).
 */
function abrirCuenta(dir, opciones = {}) {
  const T = {
    id: opciones.id || 'unica',
    dir,
    filesDir: path.join(dir, 'archivos'),
    dbFile: path.join(dir, 'db.json'),
    usersFile: path.join(dir, 'usuarios.json'),
    arcaDir: path.join(dir, 'arca'),
    db: null,
    users: null
  };
  fs.mkdirSync(T.filesDir, { recursive: true });

  T.db = readJson(T.dbFile, null) || emptyDb();
  COLLECTIONS.forEach((c) => { if (!Array.isArray(T.db[c])) T.db[c] = []; });
  T.db.meta = Object.assign({ rev: 0 }, T.db.meta || {});
  T.users = readJson(T.usersFile, []);

  T.saveDb = () => { T.db.meta.actualizado = new Date().toISOString(); writeJsonAtomic(T.dbFile, T.db); };
  T.saveUsers = () => writeJsonAtomic(T.usersFile, T.users);
  return T;
}

module.exports = { COLLECTIONS, readJson, writeJsonAtomic, emptyDb, hashPassword, verifyPassword, publicUser, uid, safeId, abrirCuenta };
