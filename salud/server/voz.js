/* ==========================================================================
   Sistema de Gestión en Salud · Asistente telefónico con IA (servidor)
   ---------------------------------------------------------------------------
   Arquitectura (ver docs/asistente-telefonico.md):

     Llamada ──▶ Twilio (número) ──▶ Vapi o Retell ──▶ STT Deepgram (es)
                                         │  LLM rápido  ◀── prompt + herramientas
                                         │  TTS ElevenLabs Flash v2.5 (voz porteña)
                                         ▼
                      POST /api/voz/... (este archivo, HTTPS, firmado)
                                         │  lee y actualiza la base en el momento
                                         ▼
                         afiliados · autorizaciones · credenciales · cartilla
                         buzón de Legales · registro de llamadas

   · Vapi: POST /api/voz/vapi
       assistant-request  → elige el agente (alterna Sofía y Martín), identifica
                            por el número y manda el saludo con la verificación
       tool-calls         → ejecuta las herramientas: { results: [{ toolCallId, result }] }
       end-of-call-report → cierra el registro (resumen, transcripción, grabación)
     Autenticación: cabecera X-Vapi-Secret (o Bearer) = SALUD_VOZ_SECRETO.
   · Retell:
       POST /api/voz/retell/entrante          llamada entrante (call_inbound)
       POST /api/voz/retell/funcion/<nombre>  herramientas (custom functions)
       POST /api/voz/retell/eventos           call_started · call_ended · call_analyzed
     Autenticación: X-Retell-Signature «v=<ms>,d=<HMAC-SHA256(clave API, cuerpo + ms)>».
   · Panel (con sesión): GET /api/voz/config · POST /api/voz/simular (probador del flujo).
   El estado de la verificación vive en el servidor (colección «llamadas»), no en el modelo.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const V = require('../js/core/voz.js');

/**
 * @param {object} o { db: () => db, guardar(), registrar(), uid, limitado, empresa: () => nombre, mensajeria?, http: { json, fail, readBody } }
 */
function crearVoz(o) {
  const { json, fail, readBody } = o.http;
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const env = (k, def = '') => (process.env[k] || def).trim();
  const iguales = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const config = () => ({
    dniParaActualizar: env('SALUD_VOZ_DNI_PARA_ACTUALIZAR', '1') !== '0',
    transferencias: { humano: env('SALUD_VOZ_DERIVAR_HUMANO'), legales: env('SALUD_VOZ_DERIVAR_LEGALES') }
  });
  const opciones = () => ({ nuevoId: o.uid, config: config() });
  const empresa = () => o.empresa() || 'la empresa de salud';
  const urlPublica = (req) => env('SALUD_VOZ_URL_PUBLICA') || `https://${req.headers.host}`;
  const modelo = () => { const [provider, model] = env('SALUD_VOZ_MODELO', 'openai:gpt-4o-mini').split(':'); return { provider, model }; };

  /* ---------- Registro de la llamada ---------- */
  function abrir({ proveedor, callId, desde }) {
    const n = L('llamadas').length;
    const ll = V.nuevaLlamada(o.db(), { proveedor, callId, desde, agente: V.agenteDeTurno(n), nuevoId: o.uid });
    L('llamadas').push(ll);
    o.guardar();
    return ll;
  }
  function buscar({ proveedor, callId, llamadaId, desde }) {
    const l = L('llamadas');
    let ll = (llamadaId && l.find((x) => x.id === llamadaId)) || (callId && l.find((x) => x.proveedor === proveedor && x.callId === String(callId)));
    if (ll) { if (callId && !ll.callId) ll.callId = String(callId); return ll; }
    // Retell: la llamada entrante no trae el call_id; se enlaza por el número dentro de los 5 minutos
    const clave = V.terminacion(desde);
    ll = l.slice().reverse().find((x) => x.proveedor === proveedor && !x.callId && x.estado === 'en_curso' && x.terminacion === clave && Date.now() - Date.parse(x.inicio) < 5 * 60000);
    if (ll) { ll.callId = String(callId || ''); return ll; }
    return abrir({ proveedor, callId, desde });
  }
  /** Aplica los efectos de una herramienta: bitácora y aviso al email anterior si se cambió. */
  function efectos(ll, r) {
    r.efectos.forEach((e) => {
      if (e.tipo === 'afiliado') {
        o.registrar(null, 'asistente telefónico: datos de contacto actualizados', { coleccion: 'afiliados', id: e.afiliadoId, registro: `${e.cambios.map((c) => c.campo).join(', ')} · llamada ${ll.id}` });
        const cambioEmail = e.cambios.find((c) => c.campo === 'email' && c.antes);
        if (cambioEmail && o.mensajeria && o.mensajeria.estado().email.configurado) {
          // Seguridad: si alguien cambió el email por teléfono, el dueño del email anterior se entera
          o.mensajeria.enviarEmail(cambioEmail.antes, { asunto: 'Actualizaste tu email', texto: `Hola. En una llamada al asistente telefónico se cambió el email de tu afiliación a ${cambioEmail.despues}. Si no fuiste vos, comunicate con nosotros.` }).catch(() => {});
        }
      }
      if (e.tipo === 'legales') o.registrar(null, 'asistente telefónico: derivación a Legales', { coleccion: 'notificacionesLegales', id: e.notificacionId, registro: `llamada ${ll.id}${e.afiliadoId ? ' · afiliado identificado' : ''}` });
    });
  }
  function ejecutar(ll, nombre, args) {
    const r = V.ejecutar(o.db(), ll, nombre, args || {}, opciones());
    efectos(ll, r);
    o.guardar();
    return r;
  }
  const argumentos = (a) => { if (a && typeof a === 'object') return a; try { return JSON.parse(a || '{}'); } catch (e) { return {}; } };

  /* ---------- Vapi ---------- */
  function vapiAutorizado(req) {
    const s = env('SALUD_VOZ_SECRETO');
    if (!s) return false;
    const h = String(req.headers['x-vapi-secret'] || '');
    const b = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    return (h && iguales(h, s)) || (b && iguales(b, s));
  }
  /** Reemplaza {{variables}} (para el asistente «transitorio», que se manda armado). */
  const rellenar = (t, v) => String(t).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (v[k] != null ? String(v[k]) : m));
  function respuestaAsistente(req, ll) {
    const v = V.variables(o.db(), ll, { empresa: empresa() });
    const ag = V.AGENTES[ll.agente];
    const id = env(`VAPI_ASISTENTE_${ag.id.toUpperCase()}`);
    if (id) return { assistantId: id, assistantOverrides: { variableValues: v, firstMessage: v.primer_mensaje, metadata: { llamadaId: ll.id } } };
    const a = V.asistenteVapi({ agente: ag, url: `${urlPublica(req)}/api/voz/vapi`, vozId: env(`ELEVENLABS_VOZ_${ag.id.toUpperCase()}`), modelo: modelo(), transferencias: config().transferencias });
    a.firstMessage = v.primer_mensaje;
    a.model.messages[0].content = rellenar(a.model.messages[0].content, v);
    a.metadata = Object.assign({}, a.metadata, { llamadaId: ll.id });
    return { assistant: a };
  }
  async function vapi(req, res) {
    if (!vapiAutorizado(req)) return fail(res, 401, env('SALUD_VOZ_SECRETO') ? 'Secreto incorrecto.' : 'El asistente telefónico no está configurado (SALUD_VOZ_SECRETO).');
    if (o.limitado('voz-vapi', 6000, 60 * 60000)) return fail(res, 429, 'Demasiados pedidos.');
    const b = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8') || '{}');
    const m = b.message || {};
    const call = m.call || {};
    const desde = (call.customer && call.customer.number) || (m.customer && m.customer.number) || '';
    const llamadaId = (call.assistantOverrides && call.assistantOverrides.metadata && call.assistantOverrides.metadata.llamadaId) || (call.metadata && call.metadata.llamadaId);
    if (m.type === 'assistant-request') {
      const ll = abrir({ proveedor: 'vapi', callId: call.id, desde });
      return json(res, 200, respuestaAsistente(req, ll));
    }
    if (m.type === 'tool-calls') {
      const ll = buscar({ proveedor: 'vapi', callId: call.id, llamadaId, desde });
      const lista = m.toolCallList || (m.toolWithToolCallList || []).map((x) => x.toolCall) || [];
      const results = lista.map((tc) => {
        const fn = tc.function || {};
        try { return { toolCallId: tc.id, result: ejecutar(ll, fn.name || tc.name, argumentos(fn.arguments || tc.arguments)).texto }; } catch (e) { return { toolCallId: tc.id, result: 'Hubo un error al consultar el sistema. Disculpate y ofrecé derivar a una persona.' }; }
      });
      return json(res, 200, { results });
    }
    if (m.type === 'end-of-call-report') {
      const ll = buscar({ proveedor: 'vapi', callId: call.id, llamadaId, desde });
      const art = m.artifact || {};
      V.cerrar(ll, { motivo: m.endedReason, resumen: (m.analysis && m.analysis.summary) || m.summary, transcript: art.transcript || m.transcript, grabacionUrl: art.recordingUrl || m.recordingUrl || (art.recording && art.recording.url), duracionSeg: m.durationSeconds });
      o.guardar();
      return json(res, 200, { ok: true });
    }
    return json(res, 200, {});
  }

  /* ---------- Retell ---------- */
  function retellFirmado(req, crudo) {
    const clave = env('RETELL_API_KEY');
    if (!clave) return false;
    const m = String(req.headers['x-retell-signature'] || '').match(/v=(\d+),d=([0-9a-f]+)/i);
    if (!m || Math.abs(Date.now() - Number(m[1])) > 5 * 60000) return false;
    const esperado = crypto.createHmac('sha256', clave).update(Buffer.concat([crudo, Buffer.from(m[1])])).digest('hex');
    return iguales(esperado, m[2].toLowerCase());
  }
  const soloTexto = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x == null ? '' : x)]));
  async function retell(req, res, sub) {
    const crudo = await readBody(req, 2 * 1024 * 1024);
    if (!retellFirmado(req, crudo)) return fail(res, 401, env('RETELL_API_KEY') ? 'Firma inválida.' : 'Retell no está configurado (RETELL_API_KEY).');
    if (o.limitado('voz-retell', 6000, 60 * 60000)) return fail(res, 429, 'Demasiados pedidos.');
    const b = JSON.parse(crudo.toString('utf8') || '{}');
    if (sub === 'entrante') {
      const ci = b.call_inbound || {};
      const ll = abrir({ proveedor: 'retell', callId: '', desde: ci.from_number });
      const ag = V.AGENTES[ll.agente];
      const r = { dynamic_variables: soloTexto(V.variables(o.db(), ll, { empresa: empresa() })), metadata: { llamadaId: ll.id } };
      const agente = env(`RETELL_AGENTE_${ag.id.toUpperCase()}`);
      if (agente) r.override_agent_id = agente;
      return json(res, 200, { call_inbound: r });
    }
    const call = b.call || {};
    const ref = { proveedor: 'retell', callId: call.call_id, llamadaId: call.metadata && call.metadata.llamadaId, desde: call.from_number };
    if (sub.startsWith('funcion/')) {
      const nombre = b.name || sub.slice('funcion/'.length);
      const ll = buscar(ref);
      return json(res, 200, { result: ejecutar(ll, nombre, argumentos(b.args)).texto });
    }
    if (sub === 'eventos') {
      const ll = buscar(ref);
      if (b.event === 'call_ended' || b.event === 'call_analyzed') {
        V.cerrar(ll, { motivo: call.disconnection_reason || ll.motivoFin, resumen: (call.call_analysis && call.call_analysis.call_summary) || ll.resumen, transcript: call.transcript || ll.transcript, grabacionUrl: call.recording_url || ll.grabacionUrl, duracionSeg: call.duration_ms ? call.duration_ms / 1000 : call.end_timestamp && call.start_timestamp ? (call.end_timestamp - call.start_timestamp) / 1000 : null });
        o.guardar();
      }
      res.writeHead(204); res.end();
      return undefined;
    }
    return fail(res, 404, 'No encontrado.');
  }

  /** Rutas públicas (sin la sesión del panel): devuelve true si atendió. */
  async function apiPublica(req, res, url, ruta) {
    if (!ruta.startsWith('voz/') || ['voz/config', 'voz/simular'].includes(ruta)) return false;
    if (req.method !== 'POST') { fail(res, 405, 'Método no permitido.'); return true; }
    try {
      if (ruta === 'voz/vapi') await vapi(req, res);
      else if (ruta.startsWith('voz/retell/')) await retell(req, res, ruta.slice('voz/retell/'.length));
      else fail(res, 404, 'No encontrado.');
    } catch (e) {
      if (!res.headersSent) fail(res, e.status || 400, e.status ? e.message : 'Pedido inválido.');
    }
    return true;
  }

  /* ---------- Panel ---------- */
  function estado() {
    return {
      vapi: !!env('SALUD_VOZ_SECRETO'), retell: !!env('RETELL_API_KEY'),
      asistentesVapi: { mujer: !!env('VAPI_ASISTENTE_MUJER'), hombre: !!env('VAPI_ASISTENTE_HOMBRE') },
      voces: { mujer: !!env('ELEVENLABS_VOZ_MUJER'), hombre: !!env('ELEVENLABS_VOZ_HOMBRE') },
      transferencias: { humano: !!config().transferencias.humano, legales: !!config().transferencias.legales },
      dniParaActualizar: config().dniParaActualizar, modelo: modelo()
    };
  }
  /** @param {object} permisos { ver, operar } */
  async function apiPanel(req, res, url, ruta, user, permisos) {
    if (!permisos.ver) return fail(res, 403, 'Tu rol no tiene acceso al asistente telefónico.');
    if (ruta === 'config' && req.method === 'GET') {
      const base = urlPublica(req);
      const tr = config().transferencias;
      const agentes = Object.values(V.AGENTES).map((ag) => ({
        id: ag.id, nombre: ag.nombre, perfil: ag.perfil, disenoVoz: ag.disenoVoz,
        vapi: V.asistenteVapi({ agente: ag, url: `${base}/api/voz/vapi`, vozId: env(`ELEVENLABS_VOZ_${ag.id.toUpperCase()}`), modelo: modelo(), transferencias: tr }),
        retell: V.agenteRetell({ agente: ag, url: `${base}/api/voz/retell/funcion`, vozId: env(`ELEVENLABS_VOZ_${ag.id.toUpperCase()}`), modelo: modelo(), transferencias: tr })
      }));
      return json(res, 200, { estado: estado(), agentes, muestraVoz: V.MUESTRA_VOZ, urls: { vapi: `${base}/api/voz/vapi`, retellEntrante: `${base}/api/voz/retell/entrante`, retellFunciones: `${base}/api/voz/retell/funcion/<nombre>`, retellEventos: `${base}/api/voz/retell/eventos` } });
    }
    if (ruta === 'simular' && req.method === 'POST') {
      if (!permisos.operar) return fail(res, 403, 'Tu rol solo puede ver el registro.');
      if (o.limitado(`voz-sim:${user.id}`, 300, 60 * 60000)) return fail(res, 429, 'Hiciste muchas pruebas seguidas.');
      const b = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}');
      if (b.accion === 'iniciar') {
        const ll = abrir({ proveedor: 'simulador', callId: `sim-${Date.now()}`, desde: String(b.telefono || '') });
        ll.probadoPor = user.usuario;
        o.guardar();
        return json(res, 200, { llamada: ll, variables: V.variables(o.db(), ll, { empresa: empresa() }), solicitud: { message: { type: 'assistant-request', call: { id: ll.callId, customer: { number: String(b.telefono || '') } } } }, respuesta: respuestaAsistente(req, ll) });
      }
      const ll = L('llamadas').find((x) => x.id === b.llamadaId && x.proveedor === 'simulador');
      if (!ll) return fail(res, 404, 'No existe esa llamada de prueba.');
      if (b.accion === 'herramienta') {
        if (!V.herramienta(b.nombre)) return fail(res, 400, 'Herramienta desconocida.');
        const r = ejecutar(ll, b.nombre, b.args || {});
        const tcId = `call_${crypto.randomBytes(6).toString('hex')}`;
        return json(res, 200, { llamada: ll, texto: r.texto, ok: r.ok, solicitud: { message: { type: 'tool-calls', call: { id: ll.callId }, toolCallList: [{ id: tcId, type: 'function', function: { name: b.nombre, arguments: b.args || {} } }] } }, respuesta: { results: [{ toolCallId: tcId, result: r.texto }] } });
      }
      if (b.accion === 'cerrar') {
        V.cerrar(ll, { motivo: 'customer-ended-call', resumen: String(b.resumen || 'Prueba desde el panel.').slice(0, 500), transcript: String(b.transcript || '').slice(0, 20000) });
        o.guardar();
        return json(res, 200, { llamada: ll });
      }
      return fail(res, 400, 'Acción desconocida.');
    }
    return fail(res, 404, 'No encontrado.');
  }

  return { apiPublica, apiPanel, ejecutar, abrir, buscar, estado };
}

module.exports = { crearVoz };
