/* ==========================================================================
   Sistema de Gestión en Salud · Dirección médica: firma hash (servidor)
   ---------------------------------------------------------------------------
   Circuito:
     1. Prestaciones (liquidación) o Finanzas (compra de medicamentos,
        insumos o prestaciones) ENVÍA el documento a firmar desde su ficha.
        Se congela el documento canónico y su hash SHA-256.
     2. El Director médico lo recibe en su bandeja, revisa todos los datos y
        lo FIRMA con su PIN (o lo OBSERVA y vuelve al área).
     3. Al firmar se recalcula el documento: si algo cambió desde el envío, no
        se firma. La firma Ed25519 cubre «SGS-FIRMA-1|id|tipo|ref|hash|fecha».
     4. Liquidación firmada → se aprueba sola y pasa a Facturas de gastos ya
        habilitada para pagar. Compra firmada → queda habilitada para pagar.
     5. Sin firma válida, el servidor rechaza cualquier pago (ver server.js).
   Clave de cada médico: par Ed25519; la privada se guarda cifrada con
   AES-256-GCM y una clave derivada de su PIN (scrypt). Ni el sistema ni
   Dirección pueden firmar por él. Datos en data/firmas/claves.json.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const F = require('../js/core/firmas.js');
const { fechas } = require('../js/core/calculos.js');
const prest = require('../js/core/prestacional.js');
const modelo = require('../js/core/modelo.js');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/**
 * @param {object} o { dir, db: () => db, aplicar(ops), guardar(), registrar(user, accion, detalle), limitado, uid, usuarios: () => users, http: { json, readJsonBody } }
 */
function crearFirmas(o) {
  fs.mkdirSync(o.dir, { recursive: true });
  const F_CLAVES = path.join(o.dir, 'claves.json');
  const claves = readJson(F_CLAVES, {});
  const guardarClaves = () => writeJsonAtomic(F_CLAVES, claves);
  const { json, readJsonBody } = o.http;
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const huella = (pem) => crypto.createHash('sha256').update(pem).digest('hex').slice(0, 32).replace(/(.{4})(?!$)/g, '$1:');

  /* ---------- Clave de firma del médico ---------- */
  const derivar = (pin, sal) => crypto.scryptSync(String(pin), Buffer.from(sal, 'hex'), 32, SCRYPT);
  function crearClave(user, pin, matricula) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const sal = crypto.randomBytes(16).toString('hex');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', derivar(pin, sal), iv);
    const cifrada = Buffer.concat([c.update(privateKey.export({ type: 'pkcs8', format: 'der' })), c.final()]);
    const publicaPem = publicKey.export({ type: 'spki', format: 'pem' });
    claves[user.id] = { publicaPem, privada: cifrada.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), sal, huella: huella(publicaPem), matricula: String(matricula || '').trim().slice(0, 40), nombre: user.nombre || user.usuario, creada: new Date().toISOString() };
    guardarClaves();
    return claves[user.id];
  }
  /** Descifra la clave privada con el PIN. Un PIN incorrecto hace fallar la autenticación de AES-GCM. */
  function abrirClave(user, pin) {
    const k = claves[user.id];
    if (!k) throw err(400, 'Todavía no creaste tu firma. Creala con tu PIN y tu matrícula.');
    if (o.limitado(`pin-firma:${user.id}`, 5, 15 * 60000)) throw err(429, 'Demasiados intentos con el PIN. Esperá 15 minutos.');
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', derivar(pin, k.sal), Buffer.from(k.iv, 'base64'));
      d.setAuthTag(Buffer.from(k.tag, 'base64'));
      const der = Buffer.concat([d.update(Buffer.from(k.privada, 'base64')), d.final()]);
      return { privada: crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }), k };
    } catch (e) {
      throw err(400, 'PIN de firma incorrecto.');
    }
  }

  /* ---------- Permisos ---------- */
  const escribeRef = (user, tipo) => modelo.puedeEscribir(user.rol, tipo === 'liquidacion' ? 'liquidaciones' : 'gastos');
  // Las liquidaciones las ve Dirección médica y, de Prestacional, solo quien ve la Liquidación de facturas
  const veRef = (user, tipo) => modelo.puede(user.rol, 'direccionMedica') || (tipo === 'liquidacion' ? modelo.puede(user.rol, 'prestacional') && modelo.veArea(user.rol, 'liquidacion') : modelo.puede(user.rol, 'finanzas'));
  const firma = (id) => L('firmas').find((f) => f.id === id) || null;

  /* ---------- Enviar a firma ---------- */
  function enviar(user, { tipo, refId, mensaje = '', forzar = false }) {
    if (!['liquidacion', 'compra'].includes(tipo)) throw err(400, 'Tipo de documento inválido.');
    if (!escribeRef(user, tipo)) throw err(403, tipo === 'liquidacion' ? 'Solo Liquidación de facturas envía liquidaciones a firmar.' : 'Solo Finanzas envía compras a firmar.');
    const db = o.db();
    let opts = {};
    if (tipo === 'liquidacion') {
      const q = L('liquidaciones').find((x) => x.id === refId);
      if (!q) throw err(404, 'No se encontró la liquidación.');
      if (['Aprobada', 'Pagada'].includes(q.estado)) throw err(409, 'La liquidación ya está aprobada.');
      if (q.estado === 'En firma') throw err(409, 'La liquidación ya está en la bandeja del Director médico.');
      if (!(q.lineas || []).length) throw err(400, 'La liquidación no tiene prestaciones cargadas.');
      const v = prest.valorizar(db, q);
      if (v.alertas.sinAuditoria.length && !(forzar && user.rol === 'admin')) throw err(400, `Faltan auditorías compartidas de: ${v.alertas.sinAuditoria.join(', ')}. Cargalas antes de enviarla a firmar.`, { sinAuditoria: v.alertas.sinAuditoria });
      opts = { forzada: !!(forzar && v.alertas.sinAuditoria.length) };
    } else {
      const g = L('gastos').find((x) => x.id === refId);
      if (!g) throw err(404, 'No se encontró la compra.');
      if (g.origen === 'liquidacion') throw err(400, 'Esta factura viene de una liquidación: se firma en la liquidación.');
      if (!F.requiereFirma(db, g)) throw err(400, 'Esta compra no requiere la firma médica.');
      const e = F.estadoFirma(db, 'compra', g.id).estado;
      if (e === 'pendiente') throw err(409, 'La compra ya está en la bandeja del Director médico.');
      if (e === 'firmada') throw err(409, 'La compra ya está firmada.');
    }
    const doc = F.documentoDe(db, tipo, refId, opts);
    const ahora = new Date().toISOString();
    L('firmas').forEach((f) => { if (f.tipo === tipo && f.refId === refId && ['pendiente', 'observada', 'firmada'].includes(f.estado)) f.estado = 'reemplazada'; });
    const f = {
      id: o.uid('fir'), tipo, refId, estado: 'pendiente', documento: doc, hash: F.hashDe(doc), resumen: F.resumenDe(db, tipo, doc),
      enviadoPor: { usuario: user.usuario, nombre: user.nombre || user.usuario }, enviadoEn: ahora, mensaje: String(mensaje || '').trim().slice(0, 600),
      firma: null, observacion: null, historial: [{ evento: 'enviado', por: user.usuario, en: ahora, detalle: String(mensaje || '').slice(0, 200) }]
    };
    L('firmas').push(f);
    if (tipo === 'liquidacion') Object.assign(L('liquidaciones').find((x) => x.id === refId), { estado: 'En firma', firmaId: f.id });
    o.guardar();
    o.registrar(user, `envío a firma de la Dirección médica (${tipo === 'liquidacion' ? 'liquidación' : 'compra'})`, { coleccion: 'firmas', id: f.id, registro: `${f.resumen.contraparte} · $ ${f.resumen.importe.toFixed(2)} · hash ${f.hash.slice(0, 16)}…` });
    return f;
  }

  /* ---------- Firmar ---------- */
  function firmar(user, id, pin) {
    if (!modelo.firmaMedica(user.rol)) throw err(403, 'Solo el Director médico firma.');
    const f = firma(id);
    if (!f || f.estado !== 'pendiente') throw err(409, 'Ese documento no está pendiente de firma.');
    const db = o.db();
    const actual = F.documentoDe(db, f.tipo, f.refId, { forzada: f.documento.sinAuditoriaCompartida });
    if (!actual || F.hashDe(actual) !== f.hash) throw err(409, 'El documento cambió desde que se envió (por ejemplo, valores de convenio o importes). No se puede firmar: pedí que lo reenvíen.', { cambio: true });
    const { privada, k } = abrirClave(user, pin);
    const firmadoEn = new Date().toISOString();
    const texto = F.textoFirmado(f, firmadoEn);
    const valor = crypto.sign(null, Buffer.from(texto), privada).toString('base64');
    f.firma = { algoritmo: 'Ed25519', valor, texto, firmadoEn, huella: k.huella, publicaPem: k.publicaPem, firmante: { userId: user.id, usuario: user.usuario, nombre: k.nombre, matricula: k.matricula } };
    f.estado = 'firmada';
    f.historial.push({ evento: 'firmado', por: user.usuario, en: firmadoEn, detalle: `Ed25519 · ${k.huella}` });
    let gastoId = null;
    if (f.tipo === 'liquidacion') {
      // La firma aprueba la liquidación: pasa a Facturas de gastos ya habilitada para pagar
      const r = prest.opsAprobarLiquidacion(db, f.refId, { usuario: `${k.nombre} (firma médica)`, forzar: !!f.documento.sinAuditoriaCompartida, nuevoId: o.uid });
      if (r.error) { f.estado = 'pendiente'; f.firma = null; f.historial.pop(); throw err(409, r.error); }
      o.aplicar(r.ops);
      gastoId = r.gastoId;
      const g = L('gastos').find((x) => x.id === gastoId);
      if (g) Object.assign(g, { firmaId: f.id, firmaHash: f.hash });
      Object.assign(L('liquidaciones').find((x) => x.id === f.refId), { firmaId: f.id });
    }
    o.guardar();
    o.registrar(user, `firma de la Dirección médica (${f.tipo === 'liquidacion' ? 'liquidación' : 'compra'})`, { coleccion: 'firmas', id: f.id, registro: `${f.resumen.contraparte} · $ ${f.resumen.importe.toFixed(2)} · hash ${f.hash.slice(0, 16)}…` });
    return { firma: f, gastoId };
  }

  /* ---------- Observar (vuelve al área) y anular ---------- */
  function observar(user, id, texto) {
    if (!modelo.firmaMedica(user.rol)) throw err(403, 'Solo el Director médico observa documentos.');
    const f = firma(id);
    if (!f || f.estado !== 'pendiente') throw err(409, 'Ese documento no está pendiente de firma.');
    const t = String(texto || '').trim().slice(0, 1000);
    if (t.length < 5) throw err(400, 'Escribí qué hay que corregir.');
    const en = new Date().toISOString();
    Object.assign(f, { estado: 'observada', observacion: { texto: t, por: user.usuario, nombre: user.nombre || user.usuario, en } });
    f.historial.push({ evento: 'observado', por: user.usuario, en, detalle: t.slice(0, 200) });
    if (f.tipo === 'liquidacion') {
      const q = L('liquidaciones').find((x) => x.id === f.refId);
      if (q) Object.assign(q, { estado: 'Observada', observaciones: `Observación de la Dirección médica (${fechas.fechaHora(fechas.dia(en))}): ${t}` });
    }
    o.guardar();
    o.registrar(user, 'observación de la Dirección médica', { coleccion: 'firmas', id: f.id, registro: `${f.resumen.contraparte} · ${t.slice(0, 60)}` });
    return f;
  }
  function anular(user, id) {
    const f = firma(id);
    if (!f || f.estado !== 'pendiente') throw err(409, 'Solo se puede retirar un documento pendiente de firma.');
    if (!(user.rol === 'admin' || (escribeRef(user, f.tipo) && f.enviadoPor.usuario === user.usuario))) throw err(403, 'Lo retira quien lo envió o Dirección.');
    const en = new Date().toISOString();
    f.estado = 'anulada';
    f.historial.push({ evento: 'retirado', por: user.usuario, en, detalle: '' });
    if (f.tipo === 'liquidacion') { const q = L('liquidaciones').find((x) => x.id === f.refId); if (q && q.estado === 'En firma') q.estado = 'En revisión'; }
    o.guardar();
    o.registrar(user, 'retiro de un documento de la bandeja de firmas', { coleccion: 'firmas', id: f.id, registro: f.resumen.contraparte });
    return f;
  }

  /* ---------- Verificación ---------- */
  /** Recalcula el documento actual y verifica la firma criptográfica con la clave pública guardada. */
  function verificar(id) {
    const f = firma(id);
    if (!f) throw err(404, 'Firma no encontrada.');
    const actual = F.documentoDe(o.db(), f.tipo, f.refId, { forzada: f.documento.sinAuditoriaCompartida });
    const hashActual = actual ? F.hashDe(actual) : null;
    const hashDocGuardado = F.hashDe(f.documento);
    let firmaValida = null;
    if (f.firma) {
      try { firmaValida = f.firma.texto === F.textoFirmado(f, f.firma.firmadoEn) && crypto.verify(null, Buffer.from(f.firma.texto), crypto.createPublicKey(f.firma.publicaPem), Buffer.from(f.firma.valor, 'base64')); } catch (e) { firmaValida = false; }
    }
    return { hash: f.hash, documentoIntegro: hashDocGuardado === f.hash, coincideConLoActual: hashActual === f.hash, hashActual, firmaValida, algoritmo: f.firma ? f.firma.algoritmo : null, huella: f.firma ? f.firma.huella : null };
  }

  /** Para server.js: ¿se puede pagar esta factura? */
  const estadoPago = (g) => F.estadoPago(o.db(), g);

  /* ---------- Rutas (/api/firmas/…) ---------- */
  async function api(req, res, url, ruta, user) {
    if (ruta === 'clave' && req.method === 'GET') {
      const k = claves[user.id];
      return json(res, 200, { firmaMedica: modelo.firmaMedica(user.rol), firmaAuditoria: modelo.firmaAuditoria(user.rol), firmaOverride: modelo.firmaOverride(user.rol), tiene: !!k, huella: k ? k.huella : null, matricula: k ? k.matricula : '', nombre: k ? k.nombre : '', creada: k ? k.creada : null });
    }
    if (ruta === 'clave' && req.method === 'POST') {
      if (!modelo.tieneFirma(user.rol)) throw err(403, 'Tu rol no firma documentos: tienen firma el Director o Médico Auditor, las auditoras de Fichas y el Administrador Principal (override).');
      const b = await readJsonBody(req, 8 * 1024);
      const pin = String(b.pin || '');
      if (pin.length < 6) throw err(400, 'El PIN de firma tiene que tener al menos 6 caracteres.');
      if (modelo.firmaMedica(user.rol) && !String(b.matricula || '').trim()) throw err(400, 'Indicá tu matrícula (MN o MP).');
      const habia = !!claves[user.id];
      if (habia) abrirClave(user, b.pinActual); // cambiar la clave exige el PIN actual
      const k = crearClave(user, pin, b.matricula);
      o.registrar(user, habia ? 'renovación de la clave de firma' : 'alta de la clave de firma', { registro: `huella ${k.huella}` });
      return json(res, 200, { tiene: true, huella: k.huella, matricula: k.matricula, nombre: k.nombre, creada: k.creada });
    }
    if (ruta === 'enviar' && req.method === 'POST') {
      const b = await readJsonBody(req, 16 * 1024);
      const f = enviar(user, { tipo: b.tipo, refId: String(b.refId || ''), mensaje: b.mensaje, forzar: !!b.forzar });
      return json(res, 201, { firma: f, rev: o.db().meta.rev });
    }
    const m = ruta.match(/^([a-zA-Z0-9_-]+)\/(firmar|observar|anular|verificar)$/);
    if (m) {
      const f = firma(m[1]);
      if (!f || !veRef(user, f.tipo)) throw err(404, 'Documento no encontrado.');
      if (m[2] === 'verificar' && req.method === 'GET') return json(res, 200, verificar(f.id));
      if (req.method !== 'POST') throw err(405, 'Método no permitido.');
      const b = await readJsonBody(req, 16 * 1024);
      if (m[2] === 'firmar') { const r = firmar(user, f.id, b.pin); return json(res, 200, { firma: r.firma, gastoId: r.gastoId, rev: o.db().meta.rev }); }
      if (m[2] === 'observar') return json(res, 200, { firma: observar(user, f.id, b.texto), rev: o.db().meta.rev });
      if (m[2] === 'anular') return json(res, 200, { firma: anular(user, f.id), rev: o.db().meta.rev });
    }
    throw err(404, 'Ruta no encontrada.');
  }

  /** Firma un texto con la clave personal (Ed25519, abierta con el PIN): la usan las Fichas para la auditora y el Médico Auditor. */
  function firmarTexto(user, pin, texto) {
    const { privada, k } = abrirClave(user, pin);
    return { algoritmo: 'Ed25519', valor: crypto.sign(null, Buffer.from(texto), privada).toString('base64'), huella: k.huella, publicaPem: k.publicaPem, matricula: k.matricula, nombre: k.nombre };
  }
  const verificarTexto = (publicaPem, texto, valor) => { try { return crypto.verify(null, Buffer.from(texto), crypto.createPublicKey(publicaPem), Buffer.from(valor, 'base64')); } catch (e) { return false; } };

  return { api, enviar, firmar, observar, anular, verificar, estadoPago, crearClave, firmarTexto, verificarTexto };
}

module.exports = { crearFirmas };
