/* ==========================================================================
   Sistema de Gestión en Salud · Internaciones y cirugías y cobertura puntual
   ---------------------------------------------------------------------------
   Rutas (con sesión):
     GET  /api/prestacional/cobertura?doc=DNI|CUIL
          → { cobertura }. Quien opera Autorizaciones o Internaciones (y Dirección): confirma la
          cobertura de UNA persona antes de emitir la orden, sin listar el padrón.
     POST /api/prestacional/internaciones/derivar   { autorizacionId, notas }
          → 201 { internacion }. Quien opera Autorizaciones (ambulatorio): el pedido
          que requiere internación o cirugía pasa al sector, fuera de su bandeja.
     POST /api/prestacional/internaciones/accion    { id, accion, datos }
          → { internacion }. Solo quien opera Internaciones y cirugías (y Dirección):
          nueva, programar, ingreso, prórroga, sector, material, egreso, cancelar…
   Las internaciones no se escriben por la vía genérica de operaciones
   (modelo.SOLO_SERVIDOR): cada paso valida el estado, deja el historial con el
   nombre de quien lo hizo y acompaña la autorización de origen.
   ========================================================================== */
'use strict';

const modelo = require('../js/core/modelo.js');
const I = require('../js/core/internaciones.js');
const calcFechas = require('../js/core/calculos.js').fechas;

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o { db, aplicar, guardar, registrar, uid, limitado, http: { json, fail, readJsonBody } }
 */
function crearInternaciones(o) {
  const { json, fail, readJsonBody } = o.http;
  const nombreDe = (user) => user.nombre || user.usuario;
  // La cobertura puntual es una herramienta de quien emite la orden o autoriza el ingreso: Autorizaciones e
  // Internaciones y cirugías (y Dirección). Dirección médica consulta el Monitor, en solo lectura.
  const veCobertura = (rol) => rol === 'admin' || modelo.operaArea(rol, 'autorizaciones') || modelo.operaArea(rol, 'internaciones');

  function cobertura(res, url, user) {
    if (!veCobertura(user.rol)) throw err(403, 'Tu sector no consulta la cobertura puntual.');
    if (o.limitado(`cobertura:${user.id || user.usuario}`, 400, 60 * 60000)) throw err(429, 'Hiciste muchas consultas seguidas. Probá en unos minutos.');
    const doc = String(url.searchParams.get('doc') || '').slice(0, 40);
    const r = I.coberturaPuntual(o.db(), doc, calcFechas.hoy());
    o.registrar(user, 'consulta de cobertura puntual', { registro: r.ok ? `${r.nombre} (${r.dni || r.cuit})` : `sin resultado: ${doc.replace(/[^\d-]/g, '').slice(0, 13)}` });
    return json(res, 200, { cobertura: r });
  }

  async function derivar(req, res, user) {
    if (!modelo.puedeEscribir(user.rol, 'autorizaciones')) throw err(403, 'Solo quien opera Autorizaciones deriva pedidos a Internaciones y cirugías.');
    if (o.limitado(`derivar:${user.id || user.usuario}`, 120, 60 * 60000)) throw err(429, 'Derivaste muchos pedidos seguidos. Probá en unos minutos.');
    const b = await readJsonBody(req);
    const db = o.db();
    const r = I.opsDerivar(db, String(b.autorizacionId || ''), { usuario: nombreDe(user), hoy: calcFechas.hoy(), ahora: new Date().toISOString(), nuevoId: o.uid, notas: b.notas });
    if (r.error) throw err(409, r.error);
    o.aplicar(r.ops);
    o.guardar();
    o.registrar(user, 'pedido derivado a Internaciones y cirugías', { coleccion: 'internaciones', id: r.internacion.id, registro: `${r.internacion.numero} · ${r.internacion.pedido.numero}` });
    return json(res, 201, { internacion: r.internacion });
  }

  async function accion(req, res, user) {
    if (!modelo.operaArea(user.rol, 'internaciones')) throw err(403, 'Solo el sector de Internaciones y cirugías opera las internaciones. Dirección médica las consulta en el Monitor.');
    if (o.limitado(`internacion:${user.id || user.usuario}`, 300, 60 * 60000)) throw err(429, 'Demasiadas operaciones seguidas. Probá en unos minutos.');
    const b = await readJsonBody(req);
    const db = o.db();
    const ctx = { usuario: nombreDe(user), hoy: calcFechas.hoy(), ahora: new Date().toISOString(), nuevoId: o.uid };
    const r = b.accion === 'nueva' ? I.opsNueva(db, b.datos, ctx) : I.opsAccion(db, String(b.id || ''), String(b.accion || ''), b.datos, ctx);
    if (r.error) throw err(409, r.error);
    o.aplicar(r.ops);
    o.guardar();
    const id = b.accion === 'nueva' ? r.internacion.id : b.id;
    const x = (db.internaciones || []).find((y) => y.id === id);
    o.registrar(user, b.accion === 'nueva' ? 'internación cargada' : `internación: ${b.accion}`, { coleccion: 'internaciones', id, registro: x ? `${x.numero} · ${x.paciente && x.paciente.nombre}` : id });
    return json(res, b.accion === 'nueva' ? 201 : 200, { internacion: x });
  }

  async function api(req, res, url, ruta, user) {
    try {
      if (ruta === 'cobertura' && req.method === 'GET') return cobertura(res, url, user);
      if (ruta === 'internaciones/derivar' && req.method === 'POST') return await derivar(req, res, user);
      if (ruta === 'internaciones/accion' && req.method === 'POST') return await accion(req, res, user);
      return fail(res, 404, 'Ruta no encontrada.');
    } catch (e) {
      if (!e.status) console.error('[internaciones]', e);
      return fail(res, e.status || 500, e.status ? e.message : 'No se pudo completar la operación.');
    }
  }

  return { api };
}

module.exports = { crearInternaciones };
