/* ==========================================================================
   Sistema de Gestión en Salud · App del afiliado y telemedicina (servidor)
   ---------------------------------------------------------------------------
   App (Authorization: Bearer <sesión de la App>, la misma de las credenciales):
     GET  /api/app/v1/inicio                      resumen: grupo, mascotas, autorizaciones, consulta activa, aviso legal
     GET  /api/app/v1/cartilla?q=&zona=           cartilla según el plan
     GET  /api/app/v1/autorizaciones              trámites del grupo
     POST /api/app/v1/autorizaciones              pedir una autorización (con la foto de la orden: la lee la IA)
     POST /api/app/v1/autorizaciones/:id/orden    foto nueva de la orden (si se la pidieron o salió mal) → se vuelve a leer
     POST /api/app/v1/consentimiento              { ia, telemedicina } (se puede revocar)
     GET  /api/app/v1/registros                   registros de salud propios
     POST /api/app/v1/registros                   cargar un estudio; con consentimiento, lo lee la IA
     GET  /api/app/v1/tele/turnos?servicio=       turnos libres
     POST /api/app/v1/tele/consultas              triage → sala de espera, turno o derivación a guardia
     GET  /api/app/v1/tele/consultas/:id          estado, posición, espera estimada y la sala de video
     POST /api/app/v1/tele/consultas/:id/cancelar
   Panel (con sesión):
     /api/atencion/app/:afiliadoId/<igual que la App>  Atención al afiliado actúa en su nombre (queda registrado)
     GET  /api/atencion/tele/cola                      fila de personas y de mascotas, turnos del día
     POST /api/atencion/tele/:id/tomar                 el profesional toma la consulta (y recibe la sala)
     GET  /api/atencion/tele/:id/historia              registros y consultas previas (solo quien atiende y con consentimiento)
     POST /api/atencion/tele/:id/finalizar · /ausente
     POST /api/atencion/autorizaciones/:id/leer        Auditoría vuelve a leer la orden con IA (no resuelve sola)
   Órdenes médicas (también manuscritas): los pedidos los toman y resuelven las
   auditoras en la Mesa de entradas (server/mesa-autorizaciones.js). Solo si Dirección
   activa la Auditoría IA (config.autorizaciones.auditoriaIA, desactivada por defecto),
   al recibir la foto la autorización queda «leyendo»; Claude la pasa a texto en
   segundo plano (server/agente.js · leerOrden) y js/core/ordenes.js arma el semáforo:
   verde se aprueba, rojo se rechaza (solo causas ciertas), amarillo va a la consola.
   La App recibe el pedido sin los datos internos de la Mesa (MA.paraAfiliado).
   Video: LiveKit (token JWT propio, LIVEKIT_URL/API_KEY/API_SECRET). Sin configurar, la sala es de demostración.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const A = require('../js/core/atencion.js');
const J = require('../js/core/juridico.js');
const C = require('../js/core/credenciales.js');
const O = require('../js/core/ordenes.js');
// Padrón General: una credencial suspendida por documentación o dada de baja no habilita prestaciones
const CA = require('../js/core/credenciales-alta.js');
// Mesa de entradas: la Auditoría IA (lectura automática de la orden) está desactivada salvo que Dirección la active
const MA = require('../js/core/mesa-autorizaciones.js');
const { fechas } = require('../js/core/calculos.js');

/**
 * @param {object} o { db: () => db, guardar(), registrar(), uid, limitado, guardarArchivo, rutaArchivo(doc), agente, http: { json, fail, readJsonBody, SECURITY_HEADERS } }
 */
function crearAtencion(o) {
  const { json, fail, readJsonBody } = o.http;
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const env = (k) => (process.env[k] || '').trim();
  const opts = () => ({ nuevoId: o.uid, ahora: new Date().toISOString(), hoy: fechas.hoy() });
  const error = (res, e) => fail(res, e.status || 400, e.message);
  const titular = (id) => L('afiliados').find((a) => a.id === id) || null;
  /** Manda un archivo de un registro de salud (sin pasar por la lista general de documentos). */
  function enviarArchivo(res, docId) {
    const fs = require('fs');
    const doc = L('documentos').find((d) => d.id === docId);
    const file = doc && o.rutaArchivo(doc);
    if (!file || !fs.existsSync(file)) return fail(res, 404, 'Archivo no encontrado.');
    res.writeHead(200, Object.assign({}, o.http.SECURITY_HEADERS || {}, { 'Content-Type': doc.tipo || 'application/octet-stream', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.nombre)}`, 'Cache-Control': 'private, no-store' }));
    fs.createReadStream(file).pipe(res);
    return undefined;
  }

  /* ---------- Video: token de LiveKit (JWT HS256 con la concesión «video») ---------- */
  const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
  function sala(c, { identidad, nombre, profesional = false }) {
    const url = env('LIVEKIT_URL');
    const key = env('LIVEKIT_API_KEY');
    const secret = env('LIVEKIT_API_SECRET');
    if (!url || !key || !secret) return { proveedor: 'demo', sala: c.sala, aviso: 'Video de demostración: configurá LIVEKIT_URL, LIVEKIT_API_KEY y LIVEKIT_API_SECRET.' };
    const ahora = Math.floor(Date.now() / 1000);
    const cuerpo = { iss: key, sub: identidad, name: nombre, nbf: ahora - 10, exp: ahora + 2 * 3600, video: { room: c.sala, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true, roomAdmin: profesional }, metadata: JSON.stringify({ consulta: c.numero, rol: profesional ? 'profesional' : 'paciente' }) };
    const base = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(cuerpo)}`;
    return { proveedor: 'livekit', url, sala: c.sala, token: `${base}.${crypto.createHmac('sha256', secret).update(base).digest('base64url')}` };
  }

  /* ---------- Lectura de estudios con IA (solo con consentimiento) ---------- */
  const ESQUEMA_ESTUDIO = {
    type: 'object', additionalProperties: false,
    required: ['tipo_estudio', 'fecha', 'resumen', 'valores', 'medicamentos', 'para_consultar'],
    properties: {
      tipo_estudio: { type: 'string', description: 'Qué es: análisis de sangre, ecografía, receta, etc.' },
      fecha: { type: 'string', description: 'Fecha del estudio AAAA-MM-DD, o vacío' },
      resumen: { type: 'string', description: 'Resumen en lenguaje simple, 2 o 3 frases, sin diagnosticar' },
      valores: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['nombre', 'valor', 'unidad', 'referencia', 'fuera_de_rango'], properties: { nombre: { type: 'string' }, valor: { type: 'string' }, unidad: { type: 'string' }, referencia: { type: 'string' }, fuera_de_rango: { type: 'boolean' } } } },
      medicamentos: { type: 'array', items: { type: 'string' } },
      para_consultar: { type: 'array', items: { type: 'string' }, description: 'Valores fuera de rango o puntos para hablar con el médico' }
    }
  };
  async function leerConIA(buf, mime) {
    if (!o.agente || !o.agente.disponible().disponible) return { extraido: null, motivo: 'La lectura con IA no está activa en el servidor.' };
    try {
      const extraido = await o.agente.extraerJson({ bloques: [o.agente.bloqueArchivo(buf, mime)], esquema: ESQUEMA_ESTUDIO, maxTokens: 6000, texto: 'Leé este documento de salud de un afiliado y devolvé los datos en el esquema. Sé fiel al documento: no inventes valores ni diagnostiques. El resumen es para la persona, en español rioplatense simple.' });
      return { extraido, motivo: '' };
    } catch (e) { return { extraido: null, motivo: e.message }; }
  }

  /* ---------- Lectura de la orden médica con IA (también manuscrita) ---------- */
  const TIPOS_ORDEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
  const leyendo = new Set();
  /** Guarda la foto o el PDF de la orden y la deja «leyendo». Devuelve el documento o lanza 400. */
  function adjuntarOrden(aut, orden, quien) {
    const buf = Buffer.from(String(orden.contenido || ''), 'base64');
    if (!buf.length || buf.length > 10 * 1024 * 1024) throw Object.assign(new Error('La foto de la orden tiene que pesar hasta 10 MB.'), { status: 400 });
    const tipo = String(orden.tipo || '').split(';')[0].trim().toLowerCase();
    if (!TIPOS_ORDEN.includes(tipo)) throw Object.assign(new Error('Subí la orden como foto (JPG, PNG, WEBP) o PDF.'), { status: 400 });
    const doc = o.guardarArchivo(buf, { entidad: 'autorizacion', entidadId: aut.id, nombre: String(orden.nombre || 'orden-medica').slice(0, 120), tipo, categoria: 'Orden médica', subidoPor: quien ? quien.usuario : 'App del afiliado' });
    aut.adjuntos = (aut.adjuntos || []).concat([doc.id]);
    // Con la Auditoría IA desactivada (lo habitual), la orden queda adjunta para las auditoras de la Mesa de entradas
    if (MA.iaActiva(o.db())) aut.lectura = O.lecturaEstado('leyendo');
    return doc;
  }
  /**
   * Lee la última orden adjunta y aplica el semáforo. Nunca lanza: si no hay IA o
   * falla, la autorización pasa a auditoría con el motivo («sin lectura automática»).
   * @param {boolean} resolver  true (App): verde y rojo se resuelven solos.
   *                            false (relectura pedida por auditoría): solo actualiza la lectura.
   */
  async function leerOrden(autId, { resolver = true } = {}) {
    if (leyendo.has(autId)) return null;
    leyendo.add(autId);
    try {
      const fs = require('fs');
      const buscar = () => L('autorizaciones').find((x) => x.id === autId);
      const aut = buscar();
      if (!aut) return null;
      const doc = L('documentos').find((d) => d.id === (aut.adjuntos || [])[aut.adjuntos.length - 1]);
      const file = doc && o.rutaArchivo(doc);
      const hoy = fechas.hoy();
      let lectura;
      if (!file || !fs.existsSync(file)) lectura = O.lecturaEstado('sin_ia', 'No se encontró el archivo de la orden.');
      else if (!TIPOS_ORDEN.includes(doc.tipo)) lectura = O.lecturaEstado('sin_ia', 'El archivo no es una foto ni un PDF.');
      else if (!o.agente || typeof o.agente.leerOrden !== 'function' || !o.agente.disponible().disponible) lectura = O.lecturaEstado('sin_ia', (o.agente && o.agente.disponible && o.agente.disponible().motivo) || 'La lectura con IA no está activa en el servidor.');
      else {
        try { lectura = await o.agente.leerOrden({ buffer: fs.readFileSync(file), mime: doc.tipo, hoy }); } catch (e) { lectura = O.lecturaEstado('error', e.message || 'No se pudo leer la orden.'); }
      }
      if (lectura) lectura.documentoId = doc ? doc.id : null;
      // Mientras leía, la base pudo cambiar (otra pestaña resolvió el trámite): se vuelve a buscar
      const actual = buscar();
      if (!actual) return null;
      // Sin IA o con error, el semáforo queda en amarillo («sin lectura automática»): la ve una persona
      const af = titular(actual.afiliadoId);
      const { patch, clasif } = O.aplicarLectura(actual, lectura, { afiliado: af, hoy, resolver, bloqueo: CA.bloqueoPrestaciones(o.db(), af, actual.miembroId, hoy) });
      Object.assign(actual, patch);
      o.guardar();
      const leidas = lectura.estado === 'lista' ? lectura.items.length : 0;
      o.registrar(null, 'orden médica leída', { coleccion: 'autorizaciones', id: actual.id, registro: `${actual.numero} · ${lectura.estado === 'lista' ? `${leidas} práctica${leidas === 1 ? '' : 's'}` : lectura.estado} · semáforo ${clasif.semaforo}${patch.estado ? ` · ${patch.estado}` : ''}` });
      return actual;
    } finally { leyendo.delete(autId); }
  }
  const leerDespues = (id, opts) => setImmediate(() => { leerOrden(id, opts).catch((e) => console.error('[ordenes]', e.message)); });

  /* ---------- Acciones del afiliado (App o Atención en su nombre) ---------- */
  const consultaVista = (c, a) => Object.assign({}, c, { posicion: A.posicion(o.db(), c.id), video: c.estado === 'en_curso' ? sala(c, { identidad: `afiliado-${a.id}`, nombre: c.paciente.nombre }) : null });
  async function accionApp(req, res, url, r, a, { quien = null } = {}) {
    const db = o.db();
    const { hoy } = opts();
    if (r === 'inicio' && req.method === 'GET') {
      const e = J.estadoAfiliado(db, a.id, hoy);
      const activa = L('consultasTele').filter((c) => c.afiliadoId === a.id && ['en_espera', 'en_curso', 'programada'].includes(c.estado)).sort((x, y) => String(x.turno || x.ingresoFila).localeCompare(String(y.turno || y.ingresoFila)));
      return json(res, 200, {
        titular: { nombre: `${a.nombre} ${a.apellido}`, numero: a.numero, plan: (L('planes').find((p) => p.id === a.planId) || {}).nombre || '' },
        pacientes: A.pacientes(db, a, hoy), consentimiento: A.consentimiento(a), textosConsentimiento: A.CONSENTIMIENTO_TEXTO,
        credenciales: C.tarjetas(db, a, hoy).map((t) => ({ nombre: t.nombre, estado: t.estado, vencimiento: t.vencimiento })),
        autorizaciones: A.autorizacionesDe(db, a.id).slice(0, 5).map(MA.paraAfiliado),
        consultas: activa.map((c) => consultaVista(c, a)),
        legal: e.nivel === 'ninguno' ? null : { nivel: e.nivel, mensaje: 'Tu caso está siendo atendido por el área de Legales. Tus trámites se derivan directamente a ese equipo.' },
        triage: { motivos: A.MOTIVOS, alarmas: { humano: A.ALARMAS.humano.map((x) => ({ id: x.id, texto: x.texto })), mascota: A.ALARMAS.mascota.map((x) => ({ id: x.id, texto: x.texto })) } }
      });
    }
    if (r === 'cartilla' && req.method === 'GET') {
      return json(res, 200, A.cartilla(db, { consulta: url.searchParams.get('q') || '', zona: url.searchParams.get('zona') || '', plan: (L('planes').find((p) => p.id === a.planId) || {}).nombre || '', limite: 20 }));
    }
    if (r === 'autorizaciones' && req.method === 'GET') return json(res, 200, { autorizaciones: A.autorizacionesDe(db, a.id).map(MA.paraAfiliado) });
    if (r === 'autorizaciones' && req.method === 'POST') {
      if (o.limitado(`app-aut:${a.id}`, 20, 24 * 3600000)) return fail(res, 429, 'Pediste muchas autorizaciones hoy.');
      const b = await readJsonBody(req, 15 * 1024 * 1024);
      const conOrden = !!(b.orden && b.orden.contenido);
      // Con la foto de la orden, la práctica es opcional: la lee la IA
      if (!String(b.practica || '').trim() && !conOrden) return fail(res, 400, 'Contanos qué práctica o estudio necesitás, o subí la foto de la orden.');
      const p = A.pacientes(db, a, hoy).humanos.find((x) => x.id === (b.miembroId || a.id));
      if (!p) return fail(res, 400, 'Elegí a una persona del grupo.');
      const aut = A.nuevaAutorizacion(db, { afiliadoId: a.id, miembroId: p.id, beneficiario: p.nombre, practica: String(b.practica || '').trim() || O.PRACTICA_SIN_DATO, prestadorId: b.prestadorId || null, origen: quien ? 'mostrador' : 'app', observacionAfiliado: b.observacion, urgente: !!b.urgente }, opts());
      if (conOrden) { try { adjuntarOrden(aut, b.orden, quien); } catch (e) { return error(res, e); } }
      // Si el afiliado tiene un caso en Legales, el trámite se deriva a ese equipo
      const e = J.estadoAfiliado(db, a.id, hoy);
      if (e.nivel !== 'ninguno') {
        aut.area = 'Legales';
        const n = J.nuevaNotificacion(db, { origen: 'app', remitente: `${a.nombre} ${a.apellido}`, asunto: `Trámite desde la App: ${aut.practica}`, texto: `El afiliado pidió la autorización ${aut.numero} (${aut.practica}) para ${aut.beneficiario}. Se deriva a Legales por: ${J.motivoPublico(e)}.`, afiliadoId: a.id, cargadoPor: 'App del afiliado' }, opts());
        n.tipo = (e.expedientes[0] || {}).tipo || n.tipo;
        L('notificacionesLegales').push(n);
      }
      L('autorizaciones').push(aut);
      o.guardar();
      o.registrar(quien, 'autorización pedida', { coleccion: 'autorizaciones', id: aut.id, registro: `${aut.numero} · ${aut.practica}${aut.area ? ' · derivada a Legales' : ''}` });
      json(res, 201, { autorizacion: MA.paraAfiliado(aut), derivadaLegales: !!aut.area });
      if (aut.lectura) leerDespues(aut.id, { resolver: true });
      return undefined;
    }
    const ro = r.match(/^autorizaciones\/([\w-]+)\/orden$/);
    if (ro && req.method === 'POST') {
      const aut = L('autorizaciones').find((x) => x.id === ro[1] && x.afiliadoId === a.id);
      if (!aut) return fail(res, 404, 'No existe esa autorización.');
      if (!['pendiente', 'en_auditoria', 'observada'].includes(aut.estado)) return fail(res, 409, 'Esa autorización ya está resuelta.');
      if (leyendo.has(aut.id)) return fail(res, 409, 'Todavía estamos leyendo la orden anterior.');
      if (o.limitado(`app-orden:${a.id}`, 20, 24 * 3600000)) return fail(res, 429, 'Subiste muchas fotos hoy.');
      const b = await readJsonBody(req, 15 * 1024 * 1024);
      if (!b.orden || !b.orden.contenido) return fail(res, 400, 'Subí la foto de la orden.');
      try { adjuntarOrden(aut, b.orden, quien); } catch (e) { return error(res, e); }
      const ahora = new Date().toISOString();
      if (aut.estado !== 'pendiente') aut.historial = (aut.historial || []).concat([{ estado: 'pendiente', en: ahora, por: quien ? `Foto nueva (${quien.usuario})` : 'Foto nueva desde la App' }]);
      Object.assign(aut, { estado: 'pendiente', observacion: '', pedidos: [] });
      o.guardar();
      o.registrar(quien, 'orden médica nueva', { coleccion: 'autorizaciones', id: aut.id, registro: aut.numero });
      json(res, 200, { autorizacion: MA.paraAfiliado(aut) });
      if (aut.lectura && aut.lectura.estado === 'leyendo') leerDespues(aut.id, { resolver: true });
      return undefined;
    }
    if (r === 'consentimiento' && req.method === 'POST') {
      const b = await readJsonBody(req, 4 * 1024);
      const c = A.consentir(a, { ia: b.ia, telemedicina: b.telemedicina, origen: quien ? 'mostrador' : 'app' }, opts());
      o.guardar();
      o.registrar(quien, 'consentimiento de datos de salud', { coleccion: 'afiliados', id: a.id, registro: `IA: ${c.ia ? 'sí' : 'no'} · telemedicina: ${c.telemedicina ? 'sí' : 'no'} · ${c.version}` });
      return json(res, 200, { consentimiento: c });
    }
    if (r === 'registros' && req.method === 'GET') return json(res, 200, { registros: L('registrosSalud').filter((x) => x.afiliadoId === a.id).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))), consentimiento: A.consentimiento(a) });
    if (r === 'registros' && req.method === 'POST') {
      if (o.limitado(`app-reg:${a.id}`, 40, 24 * 3600000)) return fail(res, 429, 'Cargaste muchos registros hoy.');
      const b = await readJsonBody(req, 14 * 1024 * 1024);
      const reg = A.nuevoRegistro(db, a, b, opts());
      if (b.archivo && b.archivo.contenido) {
        const buf = Buffer.from(String(b.archivo.contenido), 'base64');
        if (!buf.length || buf.length > 10 * 1024 * 1024) return fail(res, 400, 'El archivo tiene que pesar hasta 10 MB.');
        const mime = String(b.archivo.tipo || '').split(';')[0];
        reg.documentoId = o.guardarArchivo(buf, { entidad: 'registroSalud', entidadId: reg.id, nombre: String(b.archivo.nombre || 'estudio').slice(0, 120), tipo: mime, categoria: 'Estudio médico', subidoPor: quien ? quien.usuario : 'App del afiliado' }).id;
        // Solo con el consentimiento previo del afiliado se lee con IA
        if (A.consentimiento(a).ia) {
          const r2 = await leerConIA(buf, mime);
          Object.assign(reg, { extraido: r2.extraido, procesadoConIA: !!r2.extraido, motivoSinIA: r2.motivo || '' });
        } else reg.motivoSinIA = 'Sin consentimiento para la lectura con IA.';
      }
      L('registrosSalud').push(reg);
      o.guardar();
      return json(res, 201, { registro: reg });
    }
    const ra = r.match(/^registros\/([\w-]+)\/archivo$/);
    if (ra && req.method === 'GET') {
      const reg = L('registrosSalud').find((x) => x.id === ra[1] && x.afiliadoId === a.id);
      return reg && reg.documentoId ? enviarArchivo(res, reg.documentoId) : fail(res, 404, 'Archivo no encontrado.');
    }
    if (r === 'tele/turnos' && req.method === 'GET') return json(res, 200, { turnos: A.turnos(db, url.searchParams.get('servicio') === 'mascota' ? 'mascota' : 'humano') });
    if (r === 'tele/consultas' && req.method === 'GET') return json(res, 200, { consultas: L('consultasTele').filter((c) => c.afiliadoId === a.id).sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn))).slice(0, 30).map((c) => consultaVista(c, a)) });
    if (r === 'tele/consultas' && req.method === 'POST') {
      if (o.limitado(`app-tele:${a.id}`, 20, 24 * 3600000)) return fail(res, 429, 'Hiciste muchas consultas hoy. Si es una urgencia, llamá al 107.');
      const b = await readJsonBody(req, 16 * 1024);
      try {
        const c = A.nuevaConsulta(db, a, { pacienteId: b.pacienteId, servicio: b.servicio === 'mascota' ? 'mascota' : 'humano', modalidad: b.modalidad === 'programada' ? 'programada' : 'espontanea', turno: b.turno || null, triage: b.triage || {}, origen: quien ? 'mostrador' : 'app' }, opts());
        L('consultasTele').push(c);
        o.guardar();
        o.registrar(quien, 'teleconsulta', { coleccion: 'consultasTele', id: c.id, registro: `${c.numero} · ${c.servicio} · ${c.estado} · prioridad ${c.prioridad}` });
        return json(res, 201, { consulta: consultaVista(c, a) });
      } catch (e) { return error(res, e); }
    }
    const m = r.match(/^tele\/consultas\/([\w-]+)(\/cancelar)?$/);
    if (m) {
      const c = L('consultasTele').find((x) => x.id === m[1] && x.afiliadoId === a.id);
      if (!c) return fail(res, 404, 'No existe esa consulta.');
      if (!m[2] && req.method === 'GET') return json(res, 200, { consulta: consultaVista(c, a) });
      if (m[2] && req.method === 'POST') { try { A.cancelar(c, { por: quien ? quien.usuario : 'afiliado' }); o.guardar(); return json(res, 200, { consulta: consultaVista(c, a) }); } catch (e) { return error(res, e); } }
    }
    return fail(res, 404, 'No encontrado.');
  }
  const RUTAS_APP = /^(inicio|cartilla|autorizaciones(\/[\w-]+\/orden)?|consentimiento|registros(\/[\w-]+\/archivo)?|tele\/.+)$/;

  /** /api/app/v1/... con la sesión de la App. Devuelve false si la ruta no es de acá. */
  async function apiApp(req, res, url, r, sesion) {
    if (!RUTAS_APP.test(r)) return false;
    if (!sesion) { fail(res, 401, 'Iniciá sesión en la App.'); return true; }
    try { await accionApp(req, res, url, r, sesion.a); } catch (e) { if (!res.headersSent) error(res, e); }
    return true;
  }

  /* ---------- Panel ---------- */
  /** @param {object} p { comercialEscribe, tele, teleEscribe, telemedico } */
  async function apiPanel(req, res, url, ruta, user, p) {
    const m = ruta.match(/^app\/([\w-]+)\/(.+)$/);
    if (m) {
      if (!p.comercialEscribe) return fail(res, 403, 'Solo Atención al afiliado (Comercial) puede operar en nombre del afiliado.');
      const a = titular(m[1]);
      if (!a || a.estado === 'baja') return fail(res, 404, 'No existe ese afiliado activo.');
      if (!RUTAS_APP.test(m[2])) return fail(res, 404, 'No encontrado.');
      return accionApp(req, res, url, m[2], a, { quien: user });
    }
    // Auditoría: volver a leer la orden con IA (no aprueba ni rechaza sola: lo decide la persona)
    const rl = ruta.match(/^autorizaciones\/([\w-]+)\/leer$/);
    if (rl && req.method === 'POST') {
      if (!p.autorizacionesEscribe) return fail(res, 403, 'Solo Auditoría prestacional puede volver a leer una orden.');
      if (!MA.iaActiva(o.db())) return fail(res, 409, 'La Auditoría IA está desactivada: los pedidos los resuelven las auditoras desde la Mesa de entradas.');
      const aut = L('autorizaciones').find((x) => x.id === rl[1]);
      if (!aut) return fail(res, 404, 'No existe esa autorización.');
      if (!(aut.adjuntos || []).length) return fail(res, 400, 'La autorización no tiene la orden adjunta.');
      if (leyendo.has(aut.id)) return fail(res, 409, 'La orden se está leyendo.');
      if (o.limitado(`relectura:${user.id}`, 60, 3600000)) return fail(res, 429, 'Demasiadas relecturas: esperá unos minutos.');
      aut.lectura = O.lecturaEstado('leyendo');
      const r2 = await leerOrden(aut.id, { resolver: false });
      o.registrar(user, 'orden médica releída', { coleccion: 'autorizaciones', id: aut.id, registro: aut.numero });
      return json(res, 200, { autorizacion: r2 || aut });
    }
    if (!p.tele) return fail(res, 403, 'Tu rol no tiene acceso a telemedicina.');
    if (ruta === 'tele/cola' && req.method === 'GET') {
      const db = o.db();
      const conPos = (c) => Object.assign({}, c, { posicion: A.posicion(db, c.id) });
      const hoyAR = fechas.hoy();
      return json(res, 200, {
        humano: A.cola(db, 'humano').map(conPos), mascota: A.cola(db, 'mascota').map(conPos),
        programadas: L('consultasTele').filter((c) => c.estado === 'programada' && fechas.dias(hoyAR, new Date(Date.parse(c.turno) - 3 * 3600000).toISOString().slice(0, 10)) <= 1).sort((x, y) => x.turno.localeCompare(y.turno)),
        enCurso: L('consultasTele').filter((c) => c.estado === 'en_curso'), resumen: A.resumenTele(db, hoyAR)
      });
    }
    const t = ruta.match(/^tele\/([\w-]+)\/(tomar|historia|finalizar|ausente|archivo\/([\w-]+))$/);
    if (!t) return fail(res, 404, 'No encontrado.');
    const c = L('consultasTele').find((x) => x.id === t[1]);
    if (!c) return fail(res, 404, 'No existe esa consulta.');
    const yo = { id: user.id, nombre: user.nombre || user.usuario, matricula: user.matricula || '' };
    try {
      if (t[2] === 'historia' && req.method === 'GET') {
        // Necesidad de saber: solo quien la está atendiendo, y solo con el consentimiento del afiliado
        if (!c.profesional || c.profesional.id !== user.id) return fail(res, 403, 'La historia la ve solo el profesional que atiende la consulta.');
        o.registrar(user, 'telemedicina: acceso a la historia', { coleccion: 'consultasTele', id: c.id, registro: c.numero });
        return json(res, 200, A.historia(o.db(), c));
      }
      if (t[3] && req.method === 'GET') {
        if (!c.profesional || c.profesional.id !== user.id || c.estado !== 'en_curso') return fail(res, 403, 'Los estudios los ve solo el profesional que atiende, durante la consulta.');
        const h = A.historia(o.db(), c);
        if (!h.permitido || !h.registros.some((x) => x.documentoId === t[3])) return fail(res, 404, 'Archivo no encontrado.');
        o.registrar(user, 'telemedicina: estudio del paciente', { coleccion: 'documentos', id: t[3], registro: c.numero });
        return enviarArchivo(res, t[3]);
      }
      if (!p.teleEscribe || !p.telemedico) return fail(res, 403, 'Solo los profesionales de telemedicina atienden consultas.');
      if (t[2] === 'tomar' && req.method === 'POST') {
        const mia = L('consultasTele').find((x) => x.estado === 'en_curso' && x.profesional && x.profesional.id === user.id);
        if (mia) return fail(res, 409, `Primero terminá la consulta ${mia.numero}.`);
        A.tomar(o.db(), c, yo);
        o.guardar();
        o.registrar(user, 'telemedicina: consulta tomada', { coleccion: 'consultasTele', id: c.id, registro: `${c.numero} · ${c.servicio}` });
        return json(res, 200, { consulta: c, video: sala(c, { identidad: `prof-${user.id}`, nombre: yo.nombre, profesional: true }) });
      }
      if (t[2] === 'finalizar' && req.method === 'POST') {
        const b = await readJsonBody(req, 32 * 1024);
        A.finalizar(c, user.id, b);
        // La consulta queda en los registros de salud del paciente (para la próxima vez, con consentimiento)
        if (c.compartirRegistros) L('registrosSalud').push({ id: o.uid('rsa'), afiliadoId: c.afiliadoId, pacienteId: c.pacienteId, paciente: c.paciente.nombre, tipo: 'consulta', titulo: `Teleconsulta ${c.numero}`, fecha: fechas.hoy(), notas: [c.nota.diagnostico, c.nota.indicaciones].filter(Boolean).join(' · ').slice(0, 1000), documentoId: null, extraido: null, procesadoConIA: false, cargadoEn: new Date().toISOString(), origen: 'telemedicina' });
        o.guardar();
        return json(res, 200, { consulta: c });
      }
      if (t[2] === 'ausente' && req.method === 'POST') { A.cancelar(c, { por: yo.nombre, ausente: true }); o.guardar(); return json(res, 200, { consulta: c }); }
    } catch (e) { return error(res, e); }
    return fail(res, 404, 'No encontrado.');
  }

  return { apiApp, apiPanel, sala, RUTAS_APP, leerOrden };
}

module.exports = { crearAtencion };
