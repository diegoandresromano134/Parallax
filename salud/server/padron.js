/* ==========================================================================
   Sistema de Gestión en Salud · Importador de altas y bajas del padrón (ARCA / SSS)
   ---------------------------------------------------------------------------
   El archivo se lee de nuevo en el servidor (no se confía en la vista previa
   del navegador): se cruza por CUIL/DNI con el padrón y las Fichas aprobadas,
   se aplica y se guarda el lote en el historial, todo de una vez.
   Rutas (con sesión):
     POST /api/padron/lotes   { unidad, periodo: 'AAAA-MM', tipo, archivo: { nombre, contenido (base64) } }
                              → 201 { lote }. Solo Dirección y administración.
   El historial (db.importacionesPadron) viaja con los datos del panel solo para
   Dirección y Contabilidad (esta, en modo consulta): son los dos roles que ven
   Afiliados. Nadie lo escribe por la vía genérica de operaciones
   (modelo.SOLO_SERVIDOR).
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const P = require('../js/core/padron.js');
const juridico = require('../js/core/juridico.js');

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o { db, guardar, registrar, uid, limitado, http: { json, fail, readJsonBody } }
 */
function crearPadron(o) {
  const { json, fail, readJsonBody } = o.http;

  async function importarLote(req, res, user) {
    if (!P.puedeImportar(user.rol)) throw err(403, `Solo Dirección y administración importa y aplica altas y bajas del padrón.${P.veImportador(user.rol) ? ' Tu rol lo puede consultar.' : ''}`);
    if (o.limitado(`padron:${user.id || user.usuario}`, 20, 10 * 60 * 1000)) throw err(429, 'Demasiadas importaciones seguidas. Esperá unos minutos y volvé a intentar.');
    // 15 MB de archivo son unos 20 MB en base64
    const body = await readJsonBody(req, Math.ceil(P.MAX_BYTES * 4 / 3) + 512 * 1024);
    const archivo = body && body.archivo;
    if (!archivo || typeof archivo.contenido !== 'string' || !archivo.contenido) throw err(400, 'Falta el archivo del padrón.');
    const opciones = P.validarOpciones({ unidad: body.unidad, periodo: body.periodo, tipo: body.tipo });
    const bytes = Buffer.from(archivo.contenido, 'base64');
    if (!bytes.length) throw err(400, 'El archivo está vacío.');
    if (bytes.length > P.MAX_BYTES) throw err(413, 'El archivo supera los 15 MB.');
    const nombre = String(archivo.nombre || 'padron.txt').replace(/[\\/]/g, '_').slice(0, 200);
    const lectura = await P.leerArchivo(bytes, nombre, { disenos: P.disenosDe(o.db()) });
    // Desde acá, todo sincrónico: el número de lote y los de los afiliados nuevos no se pisan con otro pedido
    const db = o.db();
    const lote = P.importarLectura(db, lectura, Object.assign({}, opciones, {
      nombre, tamano: bytes.length, hash: crypto.createHash('sha256').update(bytes).digest('hex'),
      usuario: { id: user.id || null, nombre: user.nombre || user.usuario, usuario: user.usuario },
      nuevoId: o.uid, ahora: new Date().toISOString(),
      bloqueoLegal: (a) => juridico.cambioBloqueado(db, a, { estado: 'baja' }, opciones.hoy)
    }));
    o.guardar();
    const r = lote.resumen;
    o.registrar(user, 'padrón ARCA/SSS: lote aplicado', {
      coleccion: 'importacionesPadron', id: lote.id, registro: lote.numero, unidad: lote.unidadNombre, periodo: lote.periodo, archivo: nombre,
      leidos: r.leidos, altas: r.altas.total, bajas: r.bajas.total, errores: r.errores.total, variacion: r.variacion.neta
    });
    return json(res, 201, { lote });
  }

  async function api(req, res, url, ruta, user) {
    try {
      if (ruta === 'padron/lotes' && req.method === 'POST') return await importarLote(req, res, user);
      throw err(404, 'No existe esa ruta del padrón.');
    } catch (e) {
      if (!res.headersSent) fail(res, e.status || 400, e.message);
      return undefined;
    }
  }

  return { api };
}

module.exports = { crearPadron };
