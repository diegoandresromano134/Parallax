/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales: altas, provisorias, robot y enlace seguro (servidor)
   ---------------------------------------------------------------------------
   Las reglas viven en js/core/credenciales-alta.js (las comparte la
   demostración del navegador). Acá:
   · Alta desde la Ficha aprobada (evento «ficha.aprobada») y kit de
     bienvenida por mail y WhatsApp.
   · Barrido automático del robot (lo programa server/credenciales.js después
     de la revisión de vencimientos): activa altas, suspende provisorias al
     día 15 (token bloqueado) y manda el aviso que toca a cada familia, con un
     enlace seguro nuevo en cada mensaje. Reintenta los avisos que fallaron.
   · Enlace seguro: token aleatorio de 32 caracteres; se guarda solo su hash
     SHA-256 (nunca el token) y vence a los 30 días. El afiliado entra sin
     usuario ni clave, validando el DNI del titular, y ve solo los papeles que
     le faltan a cada familiar. Sesión en memoria de 30 minutos.
   · Rutas del panel para Credenciales: barrido, 1.ª cuota, enlace, carga
     manual por operador, aprobar u observar papeles, tilde manual y bajas del
     padrón. Las operaciones las hace Dirección o quien tenga el permiso
     explícito de Credenciales (modelo.operaCredenciales).
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const CA = require('../js/core/credenciales-alta.js');
const C = require('../js/core/credenciales.js');
const { fechas } = require('../js/core/calculos.js');

const err = (status, message) => Object.assign(new Error(message), { status });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const soloDigitos = (x) => String(x || '').replace(/\D/g, '');
const DIAS_ENLACE = 30;
const MAX_ENLACES = 6;
const MIN_SESION = 30;
const MAX_ARCHIVO = 8 * 1024 * 1024;
const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

/** Tipo real del archivo por sus primeros bytes (no se confía en la extensión ni en el Content-Type). */
function tipoArchivo(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { tipo: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { tipo: 'image/png', ext: 'png' };
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return { tipo: 'image/webp', ext: 'webp' };
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return { tipo: 'application/pdf', ext: 'pdf' };
  return null;
}

/**
 * @param {object} o
 * @param {() => object} o.db
 * @param {(ops) => void} o.aplicar
 * @param {() => void} o.guardar
 * @param {(user, accion, detalle) => void} o.registrar
 * @param {(clave, max, ms) => boolean} o.limitado
 * @param {(prefijo) => string} o.uid
 * @param {() => object} o.cfg configuración de credenciales (canales)
 * @param {() => string} o.empresa
 * @param {(aviso, msg) => Promise<void>} o.intentar envío por mail o WhatsApp (server/credenciales.js)
 * @param {(ids, motivo) => void} o.anularTokens
 * @param {(buf, meta) => object} o.guardarArchivo
 * @param {string} o.urlLocal dirección del servidor si no hay SALUD_URL_PUBLICA
 * @param {object} o.http { json, fail, readBody, readJsonBody }
 */
function crearAltas(o) {
  const { json, fail, readBody, readJsonBody } = o.http;
  const hoy = () => fechas.hoy();
  const ahoraIso = () => new Date().toISOString();
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const quien = (user) => (user ? { id: user.id || null, nombre: user.nombre || user.usuario || 'Usuario' } : null);
  let baseConocida = '';
  const base = () => String(process.env.SALUD_URL_PUBLICA || baseConocida || o.urlLocal || '').replace(/\/+$/, '');

  /* ---------- Enlace seguro ---------- */
  /** Crea un enlace nuevo para la familia (se guarda solo el hash) y devuelve la dirección completa. */
  function crearEnlace(alta, { motivo = '', por = 'Robot de seguimiento' } = {}) {
    const token = crypto.randomBytes(24).toString('base64url');
    const vence = new Date(Date.now() + DIAS_ENLACE * 86400000).toISOString();
    const rec = { hash: sha(token), creadoEn: ahoraIso(), vence, por, motivo, usadoEn: null };
    const enlaces = (alta.enlaces || []).filter((e) => Date.parse(e.vence) > Date.now()).concat([rec]).slice(-MAX_ENLACES);
    o.aplicar([{ op: 'update', col: 'altasCredencial', id: alta.id, patch: { enlaces } }]);
    return { url: `${base()}/papeles.html#${token}`, token, vence };
  }
  /** Alta del enlace (o null si no existe, venció o el afiliado ya no está activo). */
  function altaDeEnlace(token) {
    if (!TOKEN_RE.test(String(token || ''))) return null;
    const h = sha(token);
    const alta = L('altasCredencial').find((x) => (x.enlaces || []).some((e) => e.hash === h && Date.parse(e.vence) > Date.now()));
    if (!alta) return null;
    const a = C.titularDe(o.db(), alta.afiliadoId);
    if (!a || a.estado !== 'activo') return null;
    return { alta, a, hash: h };
  }

  /** Lo que ve el afiliado en la página del enlace: solo los papeles que faltan de cada familiar. */
  const vistaAfiliado = (alta) => CA.vistaEnlace(o.db(), alta, { hoy: hoy(), empresa: o.empresa() });

  /* ---------- Avisos del robot ---------- */
  const canales = () => (o.cfg() || {}).canales || { email: true, whatsapp: true };
  /** Manda el aviso de una etapa (mail + WhatsApp) con un enlace seguro nuevo. Devuelve los avisos registrados. */
  async function mandarEtapa(alta, etapa, { observado = null, motivo = '' } = {}) {
    const db = o.db();
    const a = C.titularDe(db, alta.afiliadoId);
    if (!a) return [];
    const conPendientes = CA.pendientesRobot(db, a, hoy()).length > 0;
    const enlace = conPendientes || observado ? crearEnlace(CA.altaPorId(db, alta.id) || alta, { motivo: motivo || CA.ETAPA_NOMBRE[etapa] || etapa }).url : '';
    const r = CA.avisosEtapa(db, CA.altaPorId(db, alta.id) || alta, etapa, { hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid, canales: canales(), observado, empresa: o.empresa(), enlace });
    for (const av of r.avisos) {
      const d = r.destinos.find((x) => x.canal === av.canal) || {};
      if (av.estado === 'pendiente') {
        av._destino = d.real;
        av.intentos = 0;
        await o.intentar(av, r.mensaje);
      }
      L('avisosCredencial').push(av);
    }
    return r.avisos;
  }
  /** Reintenta hasta 3 veces los avisos del robot que fallaron (con al menos 1 hora entre intentos y un enlace nuevo). */
  async function reintentarRobot() {
    const db = o.db();
    const ahora = Date.now();
    const pend = L('avisosCredencial').filter((x) => x.robot && x.estado === 'error' && x.intentos < 3 && x._destino && (!x.ultimoIntento || ahora - Date.parse(x.ultimoIntento) > 3600000));
    for (const av of pend) {
      const alta = CA.altaPorId(db, av.altaId);
      if (!alta) continue;
      const enlace = crearEnlace(alta, { motivo: `Reintento: ${av.etapaNombre || av.tipo}` }).url;
      const datos = CA.datosMensaje(db, CA.altaPorId(db, alta.id), av.tipo, { hoy: hoy(), enlace, empresa: o.empresa(), observado: av.observado || null });
      await o.intentar(av, CA.mensajeRobot(av.tipo, datos));
    }
    return pend.length;
  }

  /* ---------- Barrido automático ---------- */
  let barriendo = null;
  async function barrido({ user = null, motivo = 'programada' } = {}) {
    if (barriendo) return barriendo;
    barriendo = (async () => {
      const db = o.db();
      const r = CA.planBarrido(db, { hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid, usuario: quien(user) });
      if (r.ops.length) o.aplicar(r.ops);
      if (r.anular.length) o.anularTokens(r.anular, 'credencial provisoria suspendida por documentación vencida');
      const avisos = [];
      for (const av of r.avisos) avisos.push(...await mandarEtapa(CA.altaPorId(o.db(), av.altaId) || av.alta, av.etapa));
      const reintentos = await reintentarRobot();
      const res = {
        fecha: ahoraIso(), motivo, por: user ? user.nombre || user.usuario : 'Robot de seguimiento',
        activadas: r.activadas.length, suspendidas: r.suspendidas.length, avisos: avisos.length,
        enviados: avisos.filter((x) => ['enviado', 'simulado', 'entregado', 'leido'].includes(x.estado)).length,
        errores: avisos.filter((x) => x.estado === 'error').length, sinDestino: avisos.filter((x) => x.estado === 'sin_destino').length, reintentos
      };
      o.db().meta.barridoCredenciales = res;
      o.guardar();
      if (r.ops.length || avisos.length || reintentos || user) {
        o.registrar(user, 'barrido del robot de credenciales', { coleccion: 'altasCredencial', registro: `${res.activadas} altas activadas · ${res.suspendidas} provisorias suspendidas · ${res.avisos} avisos (${motivo})` });
      }
      return res;
    })().finally(() => { barriendo = null; });
    return barriendo;
  }

  /* ---------- Alta desde la Ficha aprobada ---------- */
  function altaDesdeFicha(f) {
    const r = CA.opsAltaDesdeFicha(o.db(), f, { hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid, usuario: { id: null, nombre: 'Aprobación de Ficha' } });
    if (r.ya) return { emitidas: 0, activada: false, provisorias: 0, falta: '', ya: true };
    if (r.ops.length) { o.aplicar(r.ops); o.guardar(); }
    if (r.activada) {
      // Kit de bienvenida: sale en segundo plano para no demorar la aprobación
      mandarEtapa(r.alta, 'bienvenida').then(() => o.guardar()).catch((e) => console.error('[credenciales] bienvenida:', e.message));
    }
    return { emitidas: r.emitidas, activada: r.activada, provisorias: r.provisorias.length, falta: r.falta || '' };
  }

  /* ---------- Carga de un papel (enlace u operador) ---------- */
  function recibir(alta, a, { miembroId, papel, cara, nombre, buf, origen, user }) {
    const t = tipoArchivo(buf);
    if (!t) throw err(415, 'Subí una foto (JPG, PNG o WEBP) o un PDF.');
    if (buf.length > MAX_ARCHIVO) throw err(413, 'El archivo supera los 8 MB.');
    const p = CA.PAPELES[papel];
    if (!p) throw err(400, 'Papel desconocido.');
    const m = C.miembros(a).find((x) => x.miembroId === miembroId);
    if (!m || m.titular) throw err(404, 'Ese integrante no está en el grupo familiar.');
    if (!CA.papelesRequeridos(m).includes(papel)) throw err(400, 'Ese papel no corresponde al vínculo de ese familiar.');
    if (papel === 'dni' && !CA.CARAS[cara]) throw err(400, 'Indicá si la foto es del frente o del dorso del DNI.');
    // Primero se valida todo; recién después se guarda el archivo
    const nombreArchivo = String(nombre || `${p.corto}${papel === 'dni' ? ` ${cara}` : ''}.${t.ext}`).replace(/[\\/\r\n"]/g, '_').slice(0, 120);
    const prueba = CA.opsRecibirPapel(o.db(), { afiliadoId: a.id, miembroId, papel, archivos: [{ docId: 'prueba', nombre: nombreArchivo, tipo: t.tipo, tamano: buf.length, cara }], origen, usuario: quien(user), ahora: ahoraIso(), nuevoId: () => 'prueba' });
    void prueba;
    const doc = o.guardarArchivo(buf, { entidad: 'credencialPapel', entidadId: a.id, categoria: `${p.nombre} · ${m.nombre}`, nombre: nombreArchivo, tipo: t.tipo, subidoPor: origen === 'enlace' ? 'afiliado (enlace seguro)' : (user && user.usuario) || 'operador' });
    const r = CA.opsRecibirPapel(o.db(), { afiliadoId: a.id, miembroId, papel, archivos: [{ docId: doc.id, nombre: doc.nombre, tipo: t.tipo, tamano: buf.length, cara }], origen, usuario: quien(user), ahora: ahoraIso(), nuevoId: o.uid });
    o.aplicar(r.ops);
    return { estado: r.estado, papelId: r.papelId, docId: doc.id };
  }

  /* ---------- Sesiones del enlace (en memoria) ---------- */
  const sesiones = new Map();
  setInterval(() => { const n = Date.now(); sesiones.forEach((s, k) => { if (s.vence < n) sesiones.delete(k); }); }, 300000).unref();
  function sesionDe(req, token) {
    const s = sesiones.get(sha(String(req.headers['x-sesion'] || '')));
    if (!s || s.vence < Date.now() || s.hash !== sha(token)) return null;
    return s;
  }

  /* ====================================================================
     Rutas públicas: /api/papeles-afiliado/<token>[/ingresar|/estado|/subir]
     ==================================================================== */
  async function apiPublica(req, res, url, ruta, ip, baseReq) {
    if (baseReq && !process.env.SALUD_URL_PUBLICA) baseConocida = baseReq;
    const m = ruta.match(/^papeles-afiliado\/([A-Za-z0-9_-]{32})(?:\/(ingresar|estado|subir))?$/);
    if (!m) { fail(res, 404, 'Ruta no encontrada.'); return true; }
    const [, token, accion] = m;
    if (o.limitado(`papeles-ip:${ip}`, 120, 15 * 60000)) { fail(res, 429, 'Demasiados pedidos seguidos. Probá en unos minutos.'); return true; }
    const e = altaDeEnlace(token);
    if (!e) { fail(res, 410, 'El enlace venció o ya no es válido. Pedí uno nuevo a tu prepaga.'); return true; }

    if (!accion && req.method === 'GET') { json(res, 200, { empresa: o.empresa(), valido: true }); return true; }
    if (accion === 'ingresar' && req.method === 'POST') {
      if (o.limitado(`papeles-dni:${e.hash}`, 8, 15 * 60000) || o.limitado(`papeles-dni-ip:${ip}`, 20, 15 * 60000)) { fail(res, 429, 'Demasiados intentos. Esperá unos minutos.'); return true; }
      const b = await readJsonBody(req, 4 * 1024);
      const dni = soloDigitos(b.dni);
      if (dni.length < 6 || dni !== soloDigitos(e.a.dni)) { fail(res, 400, 'El DNI no coincide con el del titular.'); return true; }
      const id = crypto.randomBytes(24).toString('base64url');
      sesiones.set(sha(id), { hash: e.hash, altaId: e.alta.id, afiliadoId: e.a.id, vence: Date.now() + MIN_SESION * 60000 });
      json(res, 200, { sesion: id, minutos: MIN_SESION, datos: vistaAfiliado(e.alta) });
      return true;
    }
    const s = sesionDe(req, token);
    if (!s || s.afiliadoId !== e.a.id) { fail(res, 401, 'Tu sesión venció: volvé a escribir tu DNI.'); return true; }
    if (accion === 'estado' && req.method === 'GET') { json(res, 200, { datos: vistaAfiliado(e.alta) }); return true; }
    if (accion === 'subir' && req.method === 'POST') {
      if (o.limitado(`papeles-subir:${e.hash}`, 40, 60 * 60000)) { fail(res, 429, 'Subiste muchos archivos seguidos. Probá más tarde.'); return true; }
      const buf = await readBody(req, MAX_ARCHIVO + 1);
      const q = url.searchParams;
      try {
        const r = recibir(e.alta, e.a, { miembroId: String(q.get('miembroId') || ''), papel: String(q.get('papel') || ''), cara: String(q.get('cara') || ''), nombre: q.get('nombre') || '', buf, origen: 'enlace', user: null });
        const enl = (e.alta.enlaces || []).find((x) => x.hash === e.hash);
        if (enl && !enl.usadoEn) enl.usadoEn = ahoraIso();
        o.guardar();
        o.registrar(null, 'papel de credencial cargado por el afiliado (enlace seguro)', { coleccion: 'papelesCredencial', id: r.papelId, registro: `${e.a.numero || ''} · ${CA.PAPELES[q.get('papel')].nombre}` });
        json(res, 200, { estado: r.estado, datos: vistaAfiliado(CA.altaPorId(o.db(), e.alta.id)) });
      } catch (x) { fail(res, x.status || 500, x.message); }
      return true;
    }
    fail(res, 404, 'Ruta no encontrada.');
    return true;
  }

  /* ====================================================================
     Rutas del panel: /api/credenciales/altas/…, /papeles/…, /manual, /bajas/…
     Devuelve false si la ruta no es de acá.
     ==================================================================== */
  async function apiPanel(req, res, url, ruta, user, permisos) {
    if (permisos.base && !process.env.SALUD_URL_PUBLICA) baseConocida = permisos.base;
    const esRuta = /^(altas|papeles|bajas)\//.test(ruta) || ruta === 'manual';
    if (!esRuta) return false;
    if (!permisos.opera) throw err(403, 'Solo Dirección y los usuarios con permiso de Credenciales operan las altas, los papeles y los tildes.');
    const db = () => o.db();
    const yo = quien(user);
    const responder = (extra) => json(res, 200, Object.assign({ rev: o.db().meta.rev }, extra || {}));

    if (ruta === 'altas/barrido' && req.method === 'POST') {
      responder({ barrido: await barrido({ user, motivo: 'manual' }) });
      return true;
    }
    const mAlta = ruta.match(/^altas\/([a-zA-Z0-9_-]+)\/(cuota|enlace|papeles)$/);
    if (mAlta && req.method === 'POST') {
      const [, afId, que] = mAlta;
      const alta = CA.altaDe(db(), afId);
      if (!alta) throw err(404, 'Ese afiliado no entró por una Ficha: no tiene un alta de credencial.');
      if (que === 'cuota') {
        const b = await readJsonBody(req, 8 * 1024);
        const r = CA.opsCuota(db(), afId, { fecha: b.fecha, medio: b.medio, referencia: b.referencia, usuario: yo, hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid });
        o.aplicar(r.ops);
        o.guardar();
        o.registrar(user, '1.ª cuota confirmada para la credencial', { coleccion: 'altasCredencial', id: alta.id, registro: r.activada ? 'alta activada' : r.falta });
        if (r.activada) { await mandarEtapa(CA.altaPorId(db(), alta.id), 'bienvenida'); o.guardar(); }
        responder({ activada: r.activada, provisorias: r.provisorias.length, falta: r.falta });
        return true;
      }
      if (que === 'enlace') {
        if (!alta.activadaEn) throw err(409, 'El enlace se habilita cuando la credencial del titular está activa.');
        const e = crearEnlace(alta, { motivo: 'Vista previa del operador', por: yo.nombre });
        o.aplicar([{ op: 'insert', col: 'historialCredencial', rec: { id: o.uid('hcr'), afiliadoId: afId, miembroId: afId, credencialId: null, accion: 'enlace', detalle: 'Enlace seguro generado desde el panel (vista previa).', motivo: '', por: yo.nombre, porId: yo.id, en: ahoraIso(), origen: 'panel' } }]);
        o.guardar();
        o.registrar(user, 'enlace seguro de papeles generado', { coleccion: 'altasCredencial', id: alta.id });
        responder({ url: e.url, token: e.token, vence: e.vence });
        return true;
      }
      // Carga manual por operador (el afiliado mandó los papeles por correo o por WhatsApp de recepción)
      const a = C.titularDe(db(), afId);
      const buf = await readBody(req, MAX_ARCHIVO + 1);
      const q = url.searchParams;
      const r = recibir(alta, a, { miembroId: String(q.get('miembroId') || ''), papel: String(q.get('papel') || ''), cara: String(q.get('cara') || ''), nombre: q.get('nombre') || '', buf, origen: 'operador', user });
      o.guardar();
      o.registrar(user, 'carga manual de papel de credencial', { coleccion: 'papelesCredencial', id: r.papelId, registro: `${a.numero || ''} · ${(CA.PAPELES[q.get('papel')] || {}).nombre || ''}` });
      responder({ estado: r.estado, papelId: r.papelId });
      return true;
    }
    const mPap = ruta.match(/^papeles\/([a-zA-Z0-9_-]+)\/(aprobar|observar)$/);
    if (mPap && req.method === 'POST') {
      const [, papelId, que] = mPap;
      if (que === 'aprobar') {
        const r = CA.opsAprobarPapel(db(), { papelId, usuario: yo, hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid });
        o.aplicar(r.ops);
        o.guardar();
        o.registrar(user, 'papel de credencial aprobado', { coleccion: 'papelesCredencial', id: papelId, registro: `${r.miembro.nombre}${r.definitiva ? ' · Activa definitiva' : ''}` });
        responder({ definitiva: r.definitiva, reactivada: r.reactivada });
        return true;
      }
      const b = await readJsonBody(req, 8 * 1024);
      const r = CA.opsObservarPapel(db(), { papelId, motivo: b.motivo, detalle: b.detalle, usuario: yo, ahora: ahoraIso(), nuevoId: o.uid });
      o.aplicar(r.ops);
      o.guardar();
      o.registrar(user, 'papel de credencial observado', { coleccion: 'papelesCredencial', id: papelId, registro: `${r.miembro.nombre} · ${r.observacion}` });
      const alta = CA.altaDe(db(), r.afiliado.id);
      const avisos = alta ? await mandarEtapa(alta, 'observado', { observado: { papel: CA.PAPELES[r.papel].nombre, miembro: r.miembro.nombre, motivo: r.observacion }, motivo: 'Papel observado' }) : [];
      o.guardar();
      responder({ avisos: avisos.map((x) => ({ canal: x.canal, estado: x.estado, destino: x.destino })) });
      return true;
    }
    if (ruta === 'manual' && req.method === 'POST') {
      const b = await readJsonBody(req, 8 * 1024);
      const r = CA.opsManual(db(), { afiliadoId: String(b.afiliadoId || ''), miembroId: String(b.miembroId || ''), accion: b.accion, motivo: b.motivo, detalle: b.detalle, usuario: yo, hoy: hoy(), ahora: ahoraIso(), nuevoId: o.uid });
      o.aplicar(r.ops);
      if (r.anular.length) o.anularTokens(r.anular, 'baja manual de la credencial');
      o.guardar();
      o.registrar(user, b.accion === 'baja' ? 'baja manual de credencial' : 'alta manual de credencial', { coleccion: 'credenciales', id: r.credencialId, registro: `${r.antes} → ${r.despues} · ${String(b.motivo || '').slice(0, 120)}` });
      responder({ credencialId: r.credencialId, antes: r.antes, despues: r.despues });
      return true;
    }
    const mBaja = ruta.match(/^bajas\/([a-zA-Z0-9_-]+)\/ejecutar$/);
    if (mBaja && req.method === 'POST') {
      const b = await readJsonBody(req, 8 * 1024);
      const r = CA.opsEjecutarBaja(db(), mBaja[1], { motivo: b.motivo, usuario: yo, ahora: ahoraIso(), nuevoId: o.uid });
      o.aplicar(r.ops);
      if (r.anular.length) o.anularTokens(r.anular, 'baja de credencial por el padrón ARCA/SSS');
      o.guardar();
      o.registrar(user, 'baja de credencial por el padrón ARCA/SSS', { coleccion: 'credenciales', id: mBaja[1], registro: `${r.cantidad} credenciales` });
      responder({ cantidad: r.cantidad });
      return true;
    }
    throw err(404, 'Ruta no encontrada.');
  }

  return { apiPublica, apiPanel, barrido, altaDesdeFicha, mandarEtapa, crearEnlace, vistaAfiliado, _altaDeEnlace: altaDeEnlace, _sesiones: sesiones };
}

module.exports = { crearAltas, tipoArchivo };
