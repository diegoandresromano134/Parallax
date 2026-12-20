/* ==========================================================================
   Sistema de Gestión en Salud · Mesa de entradas de Autorizaciones (servidor)
   ---------------------------------------------------------------------------
   Rutas (con sesión):
     GET  /api/mesa/auditoras             Dirección: auditoras activas (para reasignar un pedido)
     GET  /api/mesa/:id/paciente          quien opera Autorizaciones: datos y cobertura del afiliado,
                                          qué papel le falta, consumo del año (topes) y bloqueos
     POST /api/mesa/:id/tomar             toma exclusiva: queda a nombre de quien lo toma
     POST /api/mesa/:id/liberar           { motivo }   solo quien lo tomó
     POST /api/mesa/:id/reasignar         { destino: id de la auditora | null, motivo }   solo Dirección
     POST /api/mesa/:id/resolver          { decision: autorizar|observar|auditoria_medica|rechazar, datos }
   La toma y la resolución no se escriben por la vía general de operaciones: el núcleo
   (js/core/mesa-autorizaciones.js) valida que solo quien tomó el pedido lo resuelva y
   deja en el historial nombre y apellido, horas de toma y de resolución, decisión y
   motivo. Node atiende de a un pedido por vez, así que dos auditoras no pueden tomar
   el mismo pedido al mismo tiempo: la segunda recibe «Lo tomó …».
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const modelo = require('../js/core/modelo.js');
const M = require('../js/core/mesa-autorizaciones.js');
const I = require('../js/core/internaciones.js');
const { fechas } = require('../js/core/calculos.js');

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o { db: () => db, guardar(), registrar(user, accion, detalle), limitado(clave, n, ms), usuarios: () => [], http: { json, fail, readJsonBody } }
 */
function crearMesaAutorizaciones(o) {
  const { json, fail, readJsonBody } = o.http;
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  /** Toma, libera y resuelve quien opera Autorizaciones (y Dirección). */
  const opera = (rol) => rol === 'admin' || modelo.operaArea(rol, 'autorizaciones');
  const yoDe = (user) => ({ id: String(user.id || user.usuario), nombre: String(user.nombre || user.usuario || '').trim().slice(0, 120) });
  const azar = () => crypto.randomInt(0, 1e9) / 1e9;
  /** Auditoras que pueden recibir un pedido reasignado: usuarios activos del sector Autorizaciones. */
  const auditoras = () => (typeof o.usuarios === 'function' ? o.usuarios() : [])
    .filter((u) => u && u.activo !== false && u.rol === 'autorizaciones')
    .map((u) => ({ id: String(u.id), nombre: u.nombre || u.usuario, usuario: u.usuario }));

  function buscar(id) {
    const aut = L('autorizaciones').find((x) => x.id === id);
    if (!aut) throw err(404, 'No existe ese pedido.');
    return aut;
  }
  function aplicar(aut, r, user, accion) {
    if (r.error) throw err(409, r.error);
    Object.assign(aut, r.patch, { actualizadoEn: new Date().toISOString() });
    o.guardar();
    o.registrar(user, `autorización: ${accion}`, { coleccion: 'autorizaciones', id: aut.id, registro: `${aut.numero} · ${aut.beneficiario || ''}${aut.estado ? ` · ${aut.estado}` : ''}` });
    return aut;
  }

  async function api(req, res, url, ruta, user) {
    try {
      if (!opera(user.rol)) throw err(403, 'Solo el sector Autorizaciones (y Dirección) opera la Mesa de entradas.');
      if (o.limitado(`mesa:${user.id || user.usuario}`, 900, 60 * 60000)) throw err(429, 'Demasiadas acciones seguidas: esperá unos minutos.');
      if (ruta === 'auditoras' && req.method === 'GET') {
        if (user.rol !== 'admin') throw err(403, 'Solo Dirección reasigna pedidos.');
        return json(res, 200, { auditoras: auditoras() });
      }
      const m = ruta.match(/^([\w-]+)\/(paciente|tomar|liberar|reasignar|resolver)$/);
      if (!m) throw err(404, 'No encontrado.');
      const aut = buscar(m[1]);
      const db = o.db();
      const hoy = fechas.hoy();
      const ahora = new Date().toISOString();
      const yo = yoDe(user);
      if (m[2] === 'paciente' && req.method === 'GET') {
        return json(res, 200, { paciente: M.pacienteDe(db, aut, hoy), consumo: M.consumo(db, aut, hoy), bloqueo: M.bloqueoDe(db, aut, hoy), requiere: I.requiereInternacion(aut), empresa: M.empresaDe(db, aut) });
      }
      if (req.method !== 'POST') throw err(405, 'Método no permitido.');
      const b = await readJsonBody(req, 64 * 1024);
      if (m[2] === 'tomar') return json(res, 200, { autorizacion: aplicar(aut, M.tomar(aut, yo, { ahora }), user, 'pedido tomado') });
      if (m[2] === 'liberar') return json(res, 200, { autorizacion: aplicar(aut, M.liberar(aut, yo, { ahora, motivo: b.motivo }), user, 'pedido liberado') });
      if (m[2] === 'reasignar') {
        if (user.rol !== 'admin') throw err(403, 'Solo Dirección reasigna pedidos.');
        let destino = null;
        if (b.destino) {
          destino = auditoras().find((x) => x.id === String(b.destino));
          if (!destino) throw err(400, 'Elegí una auditora activa del sector Autorizaciones.');
        }
        return json(res, 200, { autorizacion: aplicar(aut, M.reasignar(aut, yo, destino, { ahora, motivo: b.motivo }), user, destino ? `pedido reasignado a ${destino.nombre}` : 'pedido liberado por Dirección') });
      }
      // Resolver: el núcleo exige la toma; acá se calculan el bloqueo de la credencial, si es internación, el tope y el bono
      const decision = String(b.decision || '');
      const r = M.resolver(aut, decision, b.datos || {}, {
        yo, ahora, hoy, bloqueo: M.bloqueoDe(db, aut, hoy), requiere: I.requiereInternacion(aut), consumo: M.consumo(db, aut, hoy),
        bono: () => M.bonoNuevo(db, M.empresaDe(db, aut), hoy, azar)
      });
      return json(res, 200, { autorizacion: aplicar(aut, r, user, (M.DECISIONES[decision] || {}).nombre || 'resolución') });
    } catch (e) {
      return fail(res, e.status || 400, e.message);
    }
  }

  return { api, auditoras };
}

module.exports = { crearMesaAutorizaciones };
