/* ==========================================================================
   Sistema de Gestión en Salud · Asistente de IA (Claude)
   ---------------------------------------------------------------------------
   · Agente de consulta: responde preguntas, arma estadísticas, hace cuentas
     y da recomendaciones usando herramientas que leen la base del sistema.
     Solo lee: nunca modifica datos.
   · Cada herramienta pertenece a un módulo (finanzas, personal, comercial)
     y solo se ofrece a los usuarios cuyo rol puede ver ese módulo.
   · Las cifras salen del mismo motor de cálculos que el tablero
     (js/core/calculos.js), así las respuestas coinciden con la pantalla.
   · Extracción de comprobantes: lee una factura (PDF o foto) y devuelve los
     datos para precargar el formulario de gastos.
   · Certificados médicos: lee el certificado (PDF o foto) que se sube al
     legajo y devuelve fechas, días de reposo y datos del profesional para
     registrar la ausencia sola en la planilla del legajo.
   · Órdenes y recetas médicas (también manuscritas): las pasa a texto, con
     confianza por dato y por práctica y las partes ilegibles marcadas, para
     el semáforo de Autorizaciones (js/core/ordenes.js decide, no el modelo).

   Usa la API de Claude con el SDK oficial (@anthropic-ai/sdk), con el bucle
   de herramientas en este servidor: los datos de la empresa no salen del
   servidor salvo lo que cada herramienta devuelve para responder.
   ========================================================================== */
'use strict';

const modelo = require('../js/core/modelo.js');
const calc = require('../js/core/calculos.js');
const ordenes = require('../js/core/ordenes.js');
const { SISTEMA, HERRAMIENTAS, POR_NOMBRE, validar, herramientasPara, ejecutarHerramienta, ESQUEMA_COMPROBANTE, instruccionesComprobante, ESQUEMA_CERTIFICADO, instruccionesCertificado } = require('../js/core/herramientas.js');

let Anthropic = null;
try { Anthropic = require('@anthropic-ai/sdk'); } catch (e) { /* SDK no instalado: IA deshabilitada */ }

const MODELO = process.env.SALUD_IA_MODELO || 'claude-opus-5-5';
const ESFUERZO = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.SALUD_IA_ESFUERZO) ? process.env.SALUD_IA_ESFUERZO : 'medium';
// Las órdenes manuscritas piden más razonamiento que un comprobante: por defecto, «high»
const ESFUERZO_ORDENES = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.SALUD_ORDENES_ESFUERZO) ? process.env.SALUD_ORDENES_ESFUERZO : 'high';
const MAX_ITERACIONES = 12;
const BETAS = ['server-side-fallback-2026-07-01'];

const { fechas } = calc;
const L = (db, c) => (Array.isArray(db[c]) ? db[c] : []);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let cliente = null;

function disponible() {
  if (!Anthropic) return { disponible: false, motivo: 'Falta instalar el SDK de Anthropic: ejecutá «npm install» dentro de la carpeta salud.' };
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN && process.env.SALUD_IA !== '1') {
    return { disponible: false, motivo: 'Definí la variable de entorno ANTHROPIC_API_KEY en el servidor para activar el asistente.' };
  }
  return { disponible: true, modelo: MODELO, esfuerzo: ESFUERZO };
}

function api() {
  if (!cliente) cliente = new Anthropic({ maxRetries: 3, timeout: 5 * 60 * 1000 });
  return cliente;
}

/* ======================================================================
   Conversación con streaming
   ====================================================================== */
/**
 * Procesa un mensaje del usuario dentro de una conversación.
 * conv: { mensajes: [...API], vista: [...], uso: {...} } (se modifica en el lugar)
 * emit(evento, datos): envía eventos al navegador (SSE).
 * Si algo falla o el modelo declina, la conversación vuelve al estado previo
 * a este mensaje (solo se descarta el final que se agregó en este turno).
 */
async function conversar({ conv, texto, db, usuario, rol, empresa, emit, signal }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const hoy = fechas.hoy();
  const ctx = { hoy, rol };
  const tools = herramientasPara(rol);
  const largoInicial = conv.mensajes.length;
  const modulos = modelo.ROLES[rol] ? modelo.ROLES[rol].modulos.map((m) => modelo.MODULOS[m].nombre).join(', ') : '';
  const contexto = `[Contexto del sistema · hoy: ${hoy} (${fechas.etiqueta(fechas.periodo(hoy))} en curso) · empresa: ${empresa || 'sin nombre'} · usuario: ${usuario} · rol: ${(modelo.ROLES[rol] || {}).nombre || rol} · módulos habilitados: ${modulos}]`;
  conv.mensajes.push({ role: 'user', content: [{ type: 'text', text: `${contexto}\n\n${texto}` }] });

  const usadas = [];
  let respuesta = '';
  let reintentos = 0;
  try {
    for (let vuelta = 0; vuelta < MAX_ITERACIONES; vuelta++) {
      const stream = api().beta.messages.stream({
        model: MODELO,
        max_tokens: 32000,
        system: [{ type: 'text', text: SISTEMA }],
        tools,
        messages: conv.mensajes,
        output_config: { effort: ESFUERZO },
        cache_control: { type: 'ephemeral' },
        betas: BETAS,
        fallbacks: 'default'
      }, { signal });
      let textoVuelta = '';
      stream.on('text', (delta) => { textoVuelta += delta; emit('texto', { t: delta }); });

      let msg;
      try {
        msg = await stream.finalMessage();
        reintentos = 0;
      } catch (err) {
        // Entrada de herramienta ilegible o conexión cortada: se reintenta el turno (los errores de la API se propagan)
        if ((Anthropic && err instanceof Anthropic.APIError) || signal && signal.aborted || reintentos++ >= 2) throw err;
        if (textoVuelta) emit('reinicio', {});
        continue;
      }
      acumularUso(conv, msg.usage);

      if (msg.stop_reason === 'refusal') {
        const e = new Error('El modelo no pudo responder esta consulta. Probá reformularla.');
        e.rechazo = true;
        throw e;
      }
      conv.mensajes.push({ role: 'assistant', content: msg.content });
      if (msg.stop_reason === 'pause_turn') continue;

      const textoMsg = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (textoMsg) respuesta += (respuesta ? '\n\n' : '') + textoMsg;
      const usos = msg.content.filter((b) => b.type === 'tool_use');
      if (!usos.length) {
        if (msg.stop_reason === 'max_tokens') respuesta += '\n\n_(La respuesta se cortó por su extensión. Pedí que continúe o acotá la consulta.)_';
        break;
      }
      if (msg.stop_reason === 'max_tokens') throw new Error('La respuesta se cortó antes de terminar. Acotá la consulta y volvé a intentar.');

      const resultados = usos.map((b) => {
        const h = POR_NOMBRE[b.name];
        emit('herramienta', { nombre: b.name, etiqueta: h ? h.etiqueta : b.name });
        usadas.push(h ? h.etiqueta : b.name);
        return ejecutarHerramienta(b, db, ctx);
      });
      conv.mensajes.push({ role: 'user', content: resultados });
      if (vuelta === MAX_ITERACIONES - 1) respuesta = 'Hice muchas consultas sin llegar a una respuesta final. Probá acotar la pregunta.';
    }
  } catch (e) {
    conv.mensajes.length = largoInicial; // descartar solo lo agregado en este turno
    throw e;
  }
  const fecha = new Date().toISOString();
  conv.vista.push({ rol: 'usuario', texto, fecha });
  conv.vista.push({ rol: 'asistente', texto: respuesta, herramientas: [...new Set(usadas)], fecha });
  conv.actualizada = fecha;
  if (!conv.titulo || conv.titulo === 'Nueva consulta') conv.titulo = texto.slice(0, 80);
  return { texto: respuesta, herramientas: [...new Set(usadas)] };
}

function acumularUso(conv, u) {
  if (!u) return;
  const x = (conv.uso = conv.uso || { entrada: 0, salida: 0, cacheLeido: 0, cacheEscrito: 0, llamadas: 0 });
  x.entrada += u.input_tokens || 0;
  x.salida += u.output_tokens || 0;
  x.cacheLeido += u.cache_read_input_tokens || 0;
  x.cacheEscrito += u.cache_creation_input_tokens || 0;
  x.llamadas += 1;
}

/* ======================================================================
   Extracción de comprobantes (PDF o imagen)
   ====================================================================== */
const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

async function extraerComprobante({ buffer, mime, db }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const data = buffer.toString('base64');
  let bloque;
  if (mime === 'application/pdf') bloque = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  else if (TIPOS_IMAGEN.includes(mime)) bloque = { type: 'image', source: { type: 'base64', media_type: mime, data } };
  else throw Object.assign(new Error('Subí un PDF o una imagen (JPG, PNG, WEBP).'), { status: 400 });

  const instrucciones = instruccionesComprobante(db);
  const resp = await api().beta.messages.create({
    model: MODELO,
    max_tokens: 8000,
    betas: BETAS,
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_COMPROBANTE } },
    messages: [{ role: 'user', content: [bloque, { type: 'text', text: instrucciones }] }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('No se pudo leer el comprobante.');
  const txt = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let datos;
  try { datos = JSON.parse(txt); } catch (e) { throw new Error('La lectura del comprobante no devolvió datos válidos. Cargalo a mano.'); }
  const cuit = String(datos.proveedor_cuit || '').replace(/\D/g, '');
  const prov = cuit ? L(db, 'proveedores').find((p) => String(p.cuit || '').replace(/\D/g, '') === cuit) : L(db, 'proveedores').find((p) => norm(p.nombre) === norm(datos.proveedor_nombre));
  datos.proveedor_id = prov ? prov.id : null;
  if (!(db.config.categorias || []).some((c) => c.id === datos.categoria_id)) datos.categoria_id = prov ? prov.categoriaId || '' : '';
  return datos;
}

/* ======================================================================
   Extracción con esquema (módulo prestacional y otros documentos)
   ====================================================================== */
/** Bloque de contenido para un PDF o una imagen. */
function bloqueArchivo(buffer, mime) {
  const data = buffer.toString('base64');
  if (mime === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  if (TIPOS_IMAGEN.includes(mime)) return { type: 'image', source: { type: 'base64', media_type: mime, data } };
  throw Object.assign(new Error('Subí un PDF o una foto (JPG, PNG, WEBP). Las planillas, en Excel o CSV.'), { status: 400 });
}
/**
 * Pide a Claude un JSON que cumple el esquema dado. Usa streaming para que las
 * salidas largas (planillas de valores de muchos ítems) no corten por tiempo.
 */
async function extraerJson({ bloques = [], texto, esquema, maxTokens = 16000, esfuerzo = 'low' }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const stream = api().beta.messages.stream({
    model: MODELO,
    max_tokens: maxTokens,
    betas: BETAS,
    fallbacks: 'default',
    output_config: { effort: esfuerzo, format: { type: 'json_schema', schema: esquema } },
    messages: [{ role: 'user', content: bloques.concat([{ type: 'text', text: texto }]) }]
  });
  const resp = await stream.finalMessage();
  if (resp.stop_reason === 'refusal') throw new Error('No se pudo procesar el documento.');
  if (resp.stop_reason === 'max_tokens') throw Object.assign(new Error('El documento es demasiado largo para leerlo de una sola vez. Si es una planilla de valores, subila en Excel o CSV.'), { status: 400 });
  const txt = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(txt); } catch (e) { throw new Error('La lectura no devolvió datos válidos. Probá con un archivo más nítido.'); }
}

/**
 * Lee una orden o receta médica (manuscrita, impresa o digital) y la pasa a texto
 * con confianza por dato y por práctica. Lo ilegible vuelve marcado como tal:
 * nunca se completa a ojo. La decisión (verde, amarillo o rojo) la toma después
 * el código (js/core/ordenes.js), no el modelo.
 */
async function leerOrden({ buffer, mime, hoy = fechas.hoy() }) {
  const raw = await extraerJson({
    bloques: [bloqueArchivo(buffer, mime)],
    texto: ordenes.instruccionesLectura({ hoy }),
    esquema: ordenes.ESQUEMA_LECTURA,
    maxTokens: 12000,
    esfuerzo: ESFUERZO_ORDENES
  });
  return ordenes.normalizarLectura(raw, { motor: 'claude', modelo: MODELO });
}

/** Compara el nombre del certificado con el del legajo (sin tildes, en cualquier orden). */
function mismoPaciente(texto, persona) {
  const partes = (t) => norm(t).split(/[^a-zñ]+/).filter((x) => x.length > 2);
  const cert = partes(texto);
  if (!cert.length) return null;
  const legajo = partes(`${persona.nombre} ${persona.apellido}`);
  const apellidos = partes(persona.apellido);
  return apellidos.some((a) => cert.includes(a)) && legajo.filter((x) => cert.includes(x)).length >= Math.min(2, legajo.length);
}

async function leerCertificado({ buffer, mime, persona, hoy }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const data = buffer.toString('base64');
  let bloque;
  if (mime === 'application/pdf') bloque = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  else if (TIPOS_IMAGEN.includes(mime)) bloque = { type: 'image', source: { type: 'base64', media_type: mime, data } };
  else throw Object.assign(new Error('Subí el certificado como foto (JPG, PNG, WEBP) o PDF.'), { status: 400 });
  // Al modelo va solo el certificado: el nombre del legajo se compara acá, en el servidor.
  const resp = await api().beta.messages.create({
    model: MODELO,
    max_tokens: 4000,
    betas: BETAS,
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_CERTIFICADO } },
    messages: [{ role: 'user', content: [bloque, { type: 'text', text: instruccionesCertificado(hoy) }] }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('No se pudo leer el certificado.');
  const txt = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let datos;
  try { datos = JSON.parse(txt); } catch (e) { throw new Error('La lectura del certificado no devolvió datos válidos. Cargalo a mano.'); }
  datos.coincide_paciente = mismoPaciente(datos.paciente_nombre, persona);
  return datos;
}

/**
 * RAG: responde una pregunta SOLO con las fuentes recuperadas, pasadas como bloques «search_result»
 * con citas habilitadas. Devuelve el texto con marcas [n] y la lista de citas (fuente, título y texto citado).
 * Las citas no se pueden combinar con salida estructurada: acá la respuesta es texto libre.
 */
async function responderConFuentes({ sistema, fuentes, pregunta }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const resp = await api().beta.messages.create({
    model: MODELO,
    max_tokens: 3000,
    betas: BETAS,
    fallbacks: 'default',
    system: sistema,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: fuentes.map((f) => ({ type: 'search_result', source: f.source, title: f.title, content: [{ type: 'text', text: f.texto }], citations: { enabled: true } })).concat([{ type: 'text', text: pregunta }]) }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('No se pudo responder esa consulta.');
  const citas = [];
  let respuesta = '';
  resp.content.filter((b) => b.type === 'text').forEach((b) => {
    respuesta += b.text;
    const marcas = new Set();
    (b.citations || []).filter((c) => c.type === 'search_result_location').forEach((c) => {
      let n = citas.findIndex((x) => x.indice === c.search_result_index);
      if (n < 0) { citas.push({ indice: c.search_result_index, titulo: c.title, fuente: c.source, texto: c.cited_text }); n = citas.length - 1; }
      marcas.add(n + 1);
    });
    if (marcas.size) respuesta += ` ${[...marcas].map((n) => `[${n}]`).join('')}`;
  });
  return { respuesta: respuesta.trim(), citas, modelo: resp.model || MODELO };
}

module.exports = { disponible, conversar, extraerComprobante, leerCertificado, leerOrden, mismoPaciente, extraerJson, bloqueArchivo, responderConFuentes, herramientasPara, ejecutarHerramienta, validar, HERRAMIENTAS, SISTEMA };
