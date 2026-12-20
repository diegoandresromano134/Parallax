/* ==========================================================================
   Sistema de Gestión en Salud · RAG normativo para Auditoría (servidor)
   ---------------------------------------------------------------------------
   Base de conocimiento: leyes, resoluciones de la SSS y manuales de la prepaga.
   · Recuperación: BM25 (js/core/normativa.js) y, si hay VOYAGE_API_KEY,
     búsqueda vectorial con embeddings de Voyage AI (coseno), combinadas.
     Los vectores se guardan en data/normativa/vectores.json.
   · Respuesta: Claude recibe los fragmentos como bloques «search_result» con
     citas habilitadas y responde citando cada afirmación.
   Rutas (con sesión, módulo Ventas, sin brokers):
     GET  /api/normativa                 documentos de la base
     POST /api/normativa                 { titulo, fuente, tipo, texto } (Dirección y Auditoría)
     DELETE /api/normativa/:id
     POST /api/normativa/preguntar       { pregunta } → { respuesta, citas, fragmentos, modo }
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const N = require('../js/core/normativa.js');
const modelo = require('../js/core/modelo.js');

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o { db, guardar, registrar, uid, limitado, dir, agente, http: { json, fail, readJsonBody } }
 */
function crearNormativa(o) {
  const { json, fail, readJsonBody } = o.http;
  fs.mkdirSync(o.dir, { recursive: true });
  const F_VEC = path.join(o.dir, 'vectores.json');
  let vectores = {};
  try { vectores = JSON.parse(fs.readFileSync(F_VEC, 'utf8')); } catch (e) { vectores = {}; }
  const guardarVectores = () => fs.writeFileSync(F_VEC, JSON.stringify(vectores));
  const L = () => { const db = o.db(); if (!Array.isArray(db.normativa)) db.normativa = []; return db.normativa; };
  let indice = null;
  const reindexar = () => { indice = N.indexar(L()); };

  /** La primera vez, la base arranca con los resúmenes orientativos y los manuales de ejemplo. */
  if (!L().length) { N.BASE_INICIAL.forEach((d) => L().push(Object.assign({}, d, { fragmentos: N.fragmentar(d.texto), activo: true, creadoEn: new Date().toISOString(), cargadoPor: 'sistema' }))); o.guardar(); }
  reindexar();

  /* ---------- Embeddings (opcional) ---------- */
  const voyage = () => process.env.VOYAGE_API_KEY || '';
  const MODELO_EMB = process.env.SALUD_EMBEDDINGS_MODELO || 'voyage-3.5';
  async function embeber(textos, tipo) {
    const r = await fetch('https://api.voyageai.com/v1/embeddings', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${voyage()}` }, body: JSON.stringify({ input: textos, model: MODELO_EMB, input_type: tipo }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Embeddings: HTTP ${r.status}`);
    return (await r.json()).data.map((x) => x.embedding);
  }
  async function vectorizar(doc) {
    if (!voyage()) return;
    const faltan = doc.fragmentos.map((t, i) => ({ t, i })).filter((x) => !vectores[`${doc.id}#${x.i}`]);
    for (let k = 0; k < faltan.length; k += 64) {
      const lote = faltan.slice(k, k + 64);
      const em = await embeber(lote.map((x) => `${doc.titulo}\n${x.t}`), 'document');
      lote.forEach((x, j) => { vectores[`${doc.id}#${x.i}`] = em[j]; });
    }
    guardarVectores();
  }
  const coseno = (a, b) => { let p = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { p += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return p / (Math.sqrt(na * nb) || 1); };
  /** Recuperación híbrida: BM25 siempre; si hay vectores, se suman (normalizados) con el coseno. */
  async function recuperar(pregunta, k = 6) {
    const lex = N.buscar(indice, pregunta, 20);
    if (!voyage()) return { fragmentos: lex.slice(0, k), modo: 'bm25' };
    try {
      const [q] = await embeber([pregunta], 'query');
      const todos = indice.frags.map((f) => ({ f, cos: vectores[`${f.docId}#${f.i}`] ? coseno(q, vectores[`${f.docId}#${f.i}`]) : 0 }));
      const maxB = Math.max(1e-9, ...lex.map((x) => x.puntaje));
      const bm = new Map(lex.map((x) => [`${x.docId}#${x.i}`, x.puntaje / maxB]));
      const mezcla = todos.map(({ f, cos }) => ({ docId: f.docId, titulo: f.titulo, fuente: f.fuente, tipo: f.tipo, orientativo: f.orientativo, i: f.i, texto: f.texto, puntaje: 0.5 * cos + 0.5 * (bm.get(`${f.docId}#${f.i}`) || 0) }));
      return { fragmentos: mezcla.sort((a, b) => b.puntaje - a.puntaje).slice(0, k), modo: 'hibrido' };
    } catch (e) { return { fragmentos: lex.slice(0, k), modo: 'bm25', aviso: e.message }; }
  }

  /** Pregunta a Claude con los fragmentos como search_result (citas habilitadas). */
  async function preguntar(pregunta) {
    const { fragmentos, modo, aviso } = await recuperar(pregunta);
    if (!fragmentos.length) return { respuesta: 'No encontré nada en la base normativa sobre eso. Probá con otras palabras o cargá la norma o el manual que corresponda.', citas: [], fragmentos: [], modo };
    const disp = o.agente.disponible();
    if (!disp.disponible) return { respuesta: null, sinIA: disp.motivo, citas: [], fragmentos, modo };
    const r = await o.agente.responderConFuentes({
      sistema: N.SISTEMA,
      fuentes: fragmentos.map((f) => ({ source: `${f.fuente || f.titulo} · fragmento ${f.i + 1}`, title: `${f.titulo}${f.orientativo ? ' (resumen orientativo)' : ''}`, texto: f.texto })),
      pregunta
    });
    return Object.assign(r, { fragmentos, modo, aviso });
  }

  async function api(req, res, url, ruta, user) {
    try {
      if (!modelo.puede(user.rol, 'ventas') || (modelo.rolDe(user.rol) || {}).broker || (modelo.rolDe(user.rol) || {}).telefonica) throw err(403, 'La consulta normativa es del equipo de Auditoría.');
      const edita = modelo.firmaAuditoria(user.rol) || user.rol === 'admin' || modelo.firmaMedica(user.rol);
      if (ruta === 'normativa' && req.method === 'GET') return json(res, 200, { documentos: L().map((d) => ({ id: d.id, titulo: d.titulo, fuente: d.fuente, tipo: d.tipo, orientativo: !!d.orientativo, fragmentos: (d.fragmentos || []).length, activo: d.activo !== false, creadoEn: d.creadoEn, cargadoPor: d.cargadoPor })), vectorial: !!voyage(), modelo: voyage() ? MODELO_EMB : null });
      if (ruta === 'normativa' && req.method === 'POST') {
        if (!edita) throw err(403, 'Solo Dirección y Auditoría cargan normativa.');
        const b = await readJsonBody(req, 4 * 1024 * 1024);
        const texto = String(b.texto || '').trim();
        if (!String(b.titulo || '').trim() || texto.length < 80) throw err(400, 'Escribí un título y pegá el texto (al menos 80 caracteres).');
        const d = { id: o.uid('nor'), titulo: String(b.titulo).trim().slice(0, 200), fuente: String(b.fuente || '').trim().slice(0, 200), tipo: ['ley', 'resolucion', 'manual', 'circular'].includes(b.tipo) ? b.tipo : 'manual', texto, fragmentos: N.fragmentar(texto), activo: true, creadoEn: new Date().toISOString(), cargadoPor: user.nombre || user.usuario };
        L().push(d);
        o.guardar();
        reindexar();
        vectorizar(d).catch((e) => console.error('[Normativa] embeddings:', e.message));
        o.registrar(user, 'base normativa: documento cargado', { coleccion: 'normativa', id: d.id, registro: `${d.titulo} · ${d.fragmentos.length} fragmentos` });
        return json(res, 201, { documento: { id: d.id, titulo: d.titulo, fragmentos: d.fragmentos.length } });
      }
      const m = ruta.match(/^normativa\/([\w-]+)$/);
      if (m && req.method === 'DELETE') {
        if (!edita) throw err(403, 'Solo Dirección y Auditoría.');
        const i = L().findIndex((d) => d.id === m[1]);
        if (i < 0) throw err(404, 'No existe.');
        L().splice(i, 1);
        Object.keys(vectores).filter((k) => k.startsWith(`${m[1]}#`)).forEach((k) => delete vectores[k]);
        guardarVectores();
        o.guardar();
        reindexar();
        return json(res, 200, { ok: true });
      }
      if (ruta === 'normativa/preguntar' && req.method === 'POST') {
        if (o.limitado(`normativa:${user.id}`, 60, 3600e3)) throw err(429, 'Hiciste muchas consultas seguidas.');
        const b = await readJsonBody(req, 16 * 1024);
        const q = String(b.pregunta || '').trim().slice(0, 1500);
        if (q.length < 5) throw err(400, 'Escribí la pregunta.');
        return json(res, 200, await preguntar(q));
      }
      throw err(404, 'No encontrado.');
    } catch (e) { if (!res.headersSent) fail(res, e.status || 400, e.message); return undefined; }
  }
  // Vectoriza lo que falte al arrancar (si hay clave)
  if (voyage()) setImmediate(() => Promise.all(L().map(vectorizar)).catch((e) => console.error('[Normativa] embeddings:', e.message)));
  return { api, preguntar, recuperar };
}

module.exports = { crearNormativa };
