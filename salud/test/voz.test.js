/* Pruebas del asistente telefónico con IA: identificación por el número, verificación
   obligatoria (el servidor la exige aunque el modelo intente saltearla), actualización
   de datos en el momento, derivación a Legales, y los webhooks de Vapi y Retell
   (secreto, firma HMAC, saludo, herramientas y cierre). Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const V = require('../js/core/voz.js');
const A = require('../js/core/atencion.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
function base() {
  const db = modelo.baseVacia();
  db.config.empresa.nombre = 'Salud Integral';
  db.planes.push({ id: 'pl1', nombre: 'Integral' });
  db.afiliados.push(
    { id: 'af1', numero: 'AF-010231', nombre: 'Laura', apellido: 'Fernández', dni: '37138263', estado: 'activo', planId: 'pl1', telefono: '11 4226-8639', domicilio: 'Av. Cabildo 1234', localidad: 'Belgrano', email: 'laura.fernandez@gmail.com', integrantes: [{ id: 'af1-m0', nombre: 'Juan Fernández', vinculo: 'Hijo/a', dni: '55123456' }] },
    { id: 'af2', numero: 'AF-010245', nombre: 'Pablo', apellido: 'Gómez', dni: '33436840', estado: 'activo', planId: 'pl1', telefono: '11 5000-1111', domicilio: '', email: '', integrantes: [] }
  );
  db.autorizaciones.push(
    { id: 'au1', numero: 'AUT-000001', afiliadoId: 'af1', miembroId: 'af1', beneficiario: 'Laura Fernández', practica: 'Resonancia magnética de rodilla', estado: 'en_auditoria', solicitadaEn: `${fechas.sumarDias(hoy, -2)}T12:00:00.000Z` },
    { id: 'au2', numero: 'AUT-000002', afiliadoId: 'af1', miembroId: 'af1-m0', beneficiario: 'Juan Fernández', practica: 'Ecografía abdominal', estado: 'observada', observacion: 'Falta la orden médica firmada.', solicitadaEn: `${fechas.sumarDias(hoy, -5)}T12:00:00.000Z` }
  );
  db.profesionales.push({ id: 'pro1', nombre: 'Dra. Silvia Ocampo', especialidad: 'Cardiología', dias: 'Lunes a miércoles' });
  return db;
}
const nid = (() => { let n = 0; return (p) => `${p}_${++n}`; })();

/* ---------- Núcleo ---------- */
test('teléfonos: mismo número escrito de distintas formas; agentes que se alternan', () => {
  for (const t of ['+54 9 11 4226-8639', '+5491142268639', '011 15 4226-8639', '11 4226 8639', '(011) 4226-8639']) assert.equal(V.claveTelefono(t), '1142268639', t);
  assert.equal(V.terminacion('+5491142268639'), '39');
  assert.equal(V.enmascararTelefono('+5491142268639'), '•••• 8639');
  assert.equal(V.agenteDeTurno(0).nombre, 'Sofía');
  assert.equal(V.agenteDeTurno(1).nombre, 'Martín');
  assert.equal(V.agenteDeTurno(2).nombre, 'Sofía');
  assert.equal(V.emailHablado('laura.fernandez@gmail.com'), 'laura punto fernandez arroba gmail punto com');
});

test('saludo: identifica por el número y hace la pregunta de verificación obligatoria', () => {
  const db = base();
  const ll = V.nuevaLlamada(db, { callId: 'c1', desde: '+5491142268639', agente: V.AGENTES.mujer, nuevoId: nid });
  assert.equal(ll.afiliadoId, 'af1');
  assert.equal(ll.verificado, false);
  assert.equal(ll.desde, '•••• 8639', 'el número no se guarda completo');
  const v = V.variables(db, ll, { empresa: 'Salud Integral', hoy });
  assert.equal(v.primer_mensaje, 'Hola, soy Sofía, de Salud Integral. Veo que te comunicás desde el número terminado en 39. Antes de avanzar, ¿seguís viviendo en Av. Cabildo 1234, Belgrano y tu mail es laura punto fernandez arroba gmail punto com?');
  // Número desconocido: pide el DNI; sin datos de contacto: los pide
  assert.match(V.variables(db, V.nuevaLlamada(db, { desde: '+54 9 11 9999-0000', nuevoId: nid })).primer_mensaje, /No encuentro ese número.*DNI/);
  assert.match(V.variables(db, V.nuevaLlamada(db, { desde: '11 5000-1111', nuevoId: nid })).primer_mensaje, /necesito completar tus datos/);
  // Mismo teléfono en dos grupos: pide el DNI
  db.afiliados[1].telefono = '11 4226-8639';
  const doble = V.nuevaLlamada(db, { desde: '11 4226-8639', nuevoId: nid });
  assert.equal(doble.afiliadoId, null);
  assert.equal(doble.candidatos, 2);
});

test('verificación obligatoria: sin verificar no hay datos; con verificar, sí', () => {
  const db = base();
  const ll = V.nuevaLlamada(db, { desde: '+5491142268639', nuevoId: nid });
  const r1 = V.ejecutar(db, ll, 'consultar_autorizaciones', {}, { nuevoId: nid, hoy });
  assert.equal(r1.ok, false);
  assert.doesNotMatch(r1.texto, /Resonancia/, 'no filtra datos antes de verificar');
  assert.equal(V.ejecutar(db, ll, 'estado_credencial', {}, { nuevoId: nid, hoy }).ok, false);
  // La cartilla es pública
  assert.match(V.ejecutar(db, ll, 'buscar_cartilla', { especialidad: 'cardiólogo' }, { nuevoId: nid, hoy }).texto, /Silvia Ocampo/);
  const ok = V.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: true, email_correcto: true }, { nuevoId: nid, hoy });
  assert.match(ok.texto, /^Verificado/);
  assert.equal(ll.verificado, true);
  assert.equal(ll.verificadoPor, 'confirmacion');
  const aut = V.ejecutar(db, ll, 'consultar_autorizaciones', {}, { nuevoId: nid, hoy }).texto;
  assert.match(aut, /resonancia magnética de rodilla.*auditoría médica/i);
  assert.match(aut, /para Juan.*falta la orden médica firmada/i, 'incluye al grupo familiar y lo que falta');
});

test('actualizar datos: exige el DNI, valida, guarda al instante y verifica', () => {
  const db = base();
  const ll = V.nuevaLlamada(db, { desde: '+5491142268639', nuevoId: nid });
  assert.match(V.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: false, email_correcto: true }, { nuevoId: nid }).texto, /pedile el DNI/);
  assert.equal(V.ejecutar(db, ll, 'actualizar_datos_contacto', { domicilio: 'Av. Santa Fe 3200' }, { nuevoId: nid }).ok, false, 'sin DNI no cambia datos');
  assert.equal(db.afiliados[0].domicilio, 'Av. Cabildo 1234');
  assert.equal(V.ejecutar(db, ll, 'identificar_por_dni', { dni: '12345678' }, { nuevoId: nid }).ok, false);
  assert.equal(V.ejecutar(db, ll, 'identificar_por_dni', { dni: '37.138.263' }, { nuevoId: nid }).ok, true);
  assert.deepEqual(ll.herramientas.filter((h) => h.nombre === 'identificar_por_dni').map((h) => h.args.dni), ['•••678', '•••263'], 'el DNI no queda completo en el registro');
  assert.equal(V.ejecutar(db, ll, 'actualizar_datos_contacto', { email: 'no es un mail' }, { nuevoId: nid }).ok, false);
  const r = V.ejecutar(db, ll, 'actualizar_datos_contacto', { domicilio: 'Av. Santa Fe 3200', localidad: 'Palermo', email: 'laura punto f arroba gmail punto com' }, { nuevoId: nid });
  assert.equal(r.ok, true);
  assert.equal(db.afiliados[0].domicilio, 'Av. Santa Fe 3200');
  assert.equal(db.afiliados[0].email, 'laura.f@gmail.com', 'entiende el mail dictado');
  assert.equal(db.afiliados[0].contactoValidadoPor, 'asistente telefónico');
  assert.equal(ll.verificado, true);
  assert.equal(ll.verificadoPor, 'dni+actualizacion');
  assert.deepEqual(ll.cambios.map((c) => c.campo), ['domicilio', 'localidad', 'email']);
  assert.equal(r.efectos[0].tipo, 'afiliado');
  // Tres intentos fallidos de DNI: no sigue
  const otro = V.nuevaLlamada(db, { desde: '+54 11 9999-0000', nuevoId: nid });
  for (let i = 0; i < 3; i++) V.ejecutar(db, otro, 'identificar_por_dni', { dni: '11111111' }, { nuevoId: nid });
  assert.match(V.ejecutar(db, otro, 'identificar_por_dni', { dni: '37138263' }, { nuevoId: nid }).texto, /3 intentos/);
  assert.equal(otro.afiliadoId, null);
});

test('derivación: lo legal va a Legales (con ticket en el buzón) aunque el modelo elija «humano»', () => {
  const db = base();
  const ll = V.nuevaLlamada(db, { desde: '+5491142268639', nuevoId: nid });
  V.ejecutar(db, ll, 'confirmar_datos_contacto', { domicilio_correcto: true, email_correcto: true }, { nuevoId: nid });
  const r = V.ejecutar(db, ll, 'derivar_llamada', { destino: 'humano', motivo: 'Mi abogada va a presentar un amparo', resumen: 'Demora en la resonancia.' }, { nuevoId: nid });
  assert.equal(ll.derivacion.destino, 'legales');
  const n = db.notificacionesLegales[0];
  assert.equal(n.origen, 'telefono');
  assert.equal(n.afiliadoId, 'af1');
  assert.equal(n.tipo, 'amparo');
  assert.equal(ll.derivacion.ticket, n.id);
  assert.match(r.texto, /Legales/);
  // Un pedido común va a una persona
  const ll2 = V.nuevaLlamada(db, { desde: '+5491142268639', nuevoId: nid });
  V.ejecutar(db, ll2, 'derivar_llamada', { destino: 'humano', motivo: 'Cambiar la forma de pago' }, { nuevoId: nid });
  assert.equal(ll2.derivacion.destino, 'humano');
  assert.equal(db.notificacionesLegales.length, 1);
  assert.ok(A.cartilla(db, { consulta: 'cardiologo' }).resultados.length);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-voz-'));
const SECRETO = 'vapi-secreto-de-prueba';
const RETELL = 'key_retell_de_prueba';
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_VOZ_SECRETO: SECRETO, RETELL_API_KEY: RETELL, SALUD_VOZ_DERIVAR_HUMANO: '+5491140000000', SALUD_VOZ_DERIVAR_LEGALES: '+5491140000001' });
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign({ Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
const vapi = (mensaje, secreto = SECRETO) => fetch(`${BASE}/api/voz/vapi`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vapi-Secret': secreto }, body: JSON.stringify({ message: mensaje }) }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
function retell(ruta, cuerpo, { clave = RETELL, ms = Date.now() } = {}) {
  const crudo = JSON.stringify(cuerpo);
  const firma = `v=${ms},d=${crypto.createHmac('sha256', clave).update(crudo + ms).digest('hex')}`;
  return fetch(`${BASE}/api/voz/retell/${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Retell-Signature': firma }, body: crudo }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
}

test('servidor: Vapi y Retell con la base real, verificación exigida por el servidor', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const b = base();
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [].concat(b.planes.map((rec) => ({ op: 'insert', col: 'planes', rec })), b.afiliados.map((rec) => ({ op: 'insert', col: 'afiliados', rec })), b.autorizaciones.map((rec) => ({ op: 'insert', col: 'autorizaciones', rec }))) } })).status, 200);

  // Vapi: sin el secreto no entra
  assert.equal((await vapi({ type: 'assistant-request' }, 'otro')).status, 401);
  // 1. assistant-request: asistente transitorio con la voz, el prompt completo y el saludo de verificación
  const ar = await vapi({ type: 'assistant-request', call: { id: 'vapi-1', customer: { number: '+5491142268639' } } });
  assert.equal(ar.status, 200);
  const asis = ar.data.assistant;
  assert.match(asis.firstMessage, /^Hola, soy (Sofía|Martín), de .*terminado en 39\. Antes de avanzar, ¿seguís viviendo en Av\. Cabildo 1234, Belgrano y tu mail es laura punto fernandez arroba gmail punto com\?$/);
  assert.equal(asis.voice.provider, '11labs');
  assert.equal(asis.voice.model, 'eleven_flash_v2_5');
  assert.equal(asis.transcriber.language, 'es');
  assert.match(asis.model.messages[0].content, /Laura Fernández/, 'el prompt va con las variables completas');
  assert.ok(asis.model.tools.some((x) => x.type === 'transferCall' && x.destinations.length === 2));
  assert.equal(_db().llamadas.length, 1);
  // La siguiente llamada la atiende el otro agente
  const ar2 = await vapi({ type: 'assistant-request', call: { id: 'vapi-2', customer: { number: '+5491100000000' } } });
  assert.notEqual(ar2.data.assistant.name.split(' ')[0], asis.name.split(' ')[0]);

  // 2. tool-calls: aunque el modelo pida datos sin verificar, el servidor no los da
  const tc = (id, name, args) => vapi({ type: 'tool-calls', call: { id: 'vapi-1', customer: { number: '+5491142268639' } }, toolCallList: [{ id, type: 'function', function: { name, arguments: args } }] });
  const sin = await tc('t1', 'consultar_autorizaciones', {});
  assert.equal(sin.data.results[0].toolCallId, 't1');
  assert.match(sin.data.results[0].result, /Primero completá la verificación/);
  assert.match((await tc('t2', 'confirmar_datos_contacto', JSON.stringify({ domicilio_correcto: true, email_correcto: true }))).data.results[0].result, /^Verificado/);
  assert.match((await tc('t3', 'consultar_autorizaciones', {})).data.results[0].result, /auditoría médica/);
  // 3. Actualización en tiempo real (con DNI)
  await tc('t4', 'identificar_por_dni', { dni: '37138263' });
  await tc('t5', 'actualizar_datos_contacto', { email: 'laura.nueva@gmail.com' });
  assert.equal(_db().afiliados.find((a) => a.id === 'af1').email, 'laura.nueva@gmail.com');
  // 4. Derivación a Legales: ticket en el buzón, visible para Legales
  const der = await tc('t6', 'derivar_llamada', { destino: 'legales', motivo: 'Reclamo ante la Superintendencia', resumen: 'Demora en autorización' });
  assert.match(der.data.results[0].result, /Legales/);
  assert.equal(_db().notificacionesLegales[0].origen, 'telefono');
  // 5. Cierre
  await vapi({ type: 'end-of-call-report', call: { id: 'vapi-1' }, endedReason: 'assistant-forwarded-call', durationSeconds: 184, analysis: { summary: 'Verificó y se derivó a Legales.' }, artifact: { transcript: 'AI: Hola…', recordingUrl: 'https://ejemplo/grabacion.mp3' } });
  const ll = _db().llamadas.find((x) => x.callId === 'vapi-1');
  assert.equal(ll.estado, 'finalizada');
  assert.equal(ll.duracionSeg, 184);
  assert.equal(ll.derivacion.destino, 'legales');
  assert.deepEqual(ll.cambios.map((c) => c.campo), ['email']);

  // Retell: firma obligatoria (HMAC del cuerpo + timestamp, con ventana de 5 minutos)
  const entrante = { event: 'call_inbound', call_inbound: { agent_id: 'ag', from_number: '+5491142268639', to_number: '+5491150000000' } };
  assert.equal((await retell('entrante', entrante, { clave: 'otra' })).status, 401);
  assert.equal((await retell('entrante', entrante, { ms: Date.now() - 10 * 60000 })).status, 401, 'firma vieja');
  const ri = await retell('entrante', entrante);
  assert.equal(ri.status, 200);
  const dv = ri.data.call_inbound.dynamic_variables;
  assert.ok(Object.values(dv).every((x) => typeof x === 'string'), 'Retell pide variables de texto');
  assert.match(dv.primer_mensaje, /terminado en 39/);
  const lid = ri.data.call_inbound.metadata.llamadaId;
  const call = { call_id: 'retell-1', from_number: '+5491142268639', metadata: { llamadaId: lid } };
  assert.match((await retell('funcion/estado_credencial', { name: 'estado_credencial', args: {}, call })).data.result, /Primero completá la verificación/);
  assert.match((await retell('funcion/confirmar_datos_contacto', { name: 'confirmar_datos_contacto', args: { domicilio_correcto: true, email_correcto: true }, call })).data.result, /^Verificado/);
  assert.equal(_db().llamadas.find((x) => x.id === lid).callId, 'retell-1', 'se enlaza por la metadata');
  await retell('eventos', { event: 'call_ended', call: Object.assign({}, call, { transcript: 'Agent: Hola', duration_ms: 95000, disconnection_reason: 'user_hangup' }) });
  assert.equal(_db().llamadas.find((x) => x.id === lid).duracionSeg, 95);

  // Panel: configuración y probador (Comercial); otras áreas no
  assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: 'rrhh1', password: 'clave-rrhh-12345', rol: 'rrhh', nombre: 'RR. HH.', email: 'rrhh@example.com' } })).status, 200);
  const rrhh = await ingresar('rrhh1', 'clave-rrhh-12345');
  assert.equal((await pedir(rrhh, '/api/voz/config')).status, 403);
  const cfg = await pedir(admin, '/api/voz/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.agentes.length, 2);
  assert.ok(cfg.data.agentes[0].retell.llm.general_tools.some((x) => x.type === 'custom' && x.url.endsWith('/api/voz/retell/funcion/consultar_autorizaciones')));
  const sim = await pedir(admin, '/api/voz/simular', { json: { accion: 'iniciar', telefono: '11 4226-8639' } });
  assert.equal(sim.status, 200);
  const sh = await pedir(admin, '/api/voz/simular', { json: { accion: 'herramienta', llamadaId: sim.data.llamada.id, nombre: 'estado_credencial', args: {} } });
  assert.equal(sh.data.ok, false);
  assert.equal(sh.data.respuesta.results[0].result, sh.data.texto);
  // El probador usa la sesión: desde otro origen, no (CSRF)
  assert.equal((await pedir(admin, '/api/voz/simular', { json: { accion: 'iniciar' }, headers: { Origin: 'https://otro.example' } })).status, 403);
  // Nadie escribe el registro de llamadas por /api/ops
  assert.notEqual((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'insert', col: 'llamadas', rec: { id: 'lla_x' } }] } })).status, 200);
});
