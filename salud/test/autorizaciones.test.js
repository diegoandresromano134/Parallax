/* Pruebas del circuito de órdenes médicas en el servidor: el afiliado sube la foto
   de la orden desde la App (sin escribir la práctica), la IA la lee en segundo plano
   y el semáforo decide: verde se aprueba solo, amarillo va a la consola de
   auditoría con lo que no se pudo leer, rojo se rechaza solo por causas ciertas.
   Sin IA o con error, el trámite lo ve una persona. La IA está simulada: estas
   pruebas no llaman a la API.  Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const O = require('../js/core/ordenes.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-ordenes-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
const mensajeria = require('../server/mensajeria.js');
let ultimoCodigo = null;
mensajeria.enviarCodigo = async (x) => { ultimoCodigo = x.codigo; return { modo: 'consola' }; };

/* ---------- IA simulada (la misma interfaz que server/agente.js) ---------- */
const agente = require('../server/agente.js');
const ia = { activa: true, falla: false, respuesta: null, llamadas: [] };
agente.disponible = () => (ia.activa ? { disponible: true, modelo: 'prueba' } : { disponible: false, motivo: 'Falta ANTHROPIC_API_KEY.' });
agente.leerOrden = async ({ buffer, mime, hoy: h }) => {
  ia.llamadas.push({ bytes: buffer.length, mime, hoy: h });
  await new Promise((r) => setTimeout(r, 30));
  if (ia.falla) throw new Error('Se agotó el tiempo de lectura.');
  return O.normalizarLectura(ia.respuesta, { motor: 'claude', modelo: 'prueba' });
};

const caja = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
const c = (valor, confianza = 0.95, extra = {}) => Object.assign({ valor, confianza, ilegible: false, alternativas: [], nota: '', region: caja }, extra);
const item = (texto, interpretacion, codigo, extra = {}) => Object.assign({ texto, interpretacion, codigo, cantidad: 1, es_medicamento: false, confianza: 0.95, ilegible: false, alternativas: [], nota: '', region: caja }, extra);
/** Orden de laboratorio manuscrita, bien escrita, de Ana Pérez. */
const orden = (over = {}) => Object.assign({
  es_orden_medica: true, tipo_documento: 'manuscrita', calidad_imagen: 'buena', problemas_imagen: [],
  transcripcion: [{ texto: 'Sol. Hmg, glucemia', confianza: 0.93, ilegible: false, region: caja }],
  campos: {
    paciente: c('Ana Pérez'), dni: c('30.111.222'), cobertura: c('Plan Integral'), numero_afiliado: c(''),
    medico: c('Dr. Juan Gómez'), matricula: c('M.N. 12345'), especialidad: c('Clínica médica'),
    diagnostico: c('Control anual'), cie10: c('Z00.0', 0.7), fecha: c(fechas.sumarDias(hoy, -2))
  },
  firma: true, sello: true, urgente: false,
  items: [item('Hmg', 'Hemograma completo', '660001'), item('Glucemia', 'Glucemia', '660002')],
  dudas: []
}, over);
const foto = (n = 1) => ({ nombre: `orden-${n}.png`, tipo: 'image/png', contenido: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200 + n)]).toString('base64') });

const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign(opts.sinOrigen ? {} : { Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, data: tipo.includes('json') ? await r.json() : await r.arrayBuffer() };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
async function sesionApp(dni) {
  const cod = await pedir(null, '/api/app/v1/sesion/codigo', { json: { documento: dni }, sinOrigen: true });
  const ses = await pedir(null, '/api/app/v1/sesion', { json: { desafio: cod.data.desafio, codigo: ultimoCodigo, dispositivo: 'Prueba' }, sinOrigen: true });
  assert.equal(ses.status, 200);
  return { Authorization: `Bearer ${ses.data.token}` };
}
/** Espera a que termine la lectura en segundo plano. */
async function leida(id) {
  for (let i = 0; i < 100; i++) {
    const a = _db().autorizaciones.find((x) => x.id === id);
    if (a && a.lectura && a.lectura.estado !== 'leyendo') return a;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('La lectura no terminó');
}

test('órdenes: foto desde la App → lectura con IA → semáforo (verde, amarillo, rojo) y consola de auditoría', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol] of [['aud', 'autorizaciones'], ['com', 'comercial']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre: u, email: `${u}@example.com` } })).status, 200);
  }
  const aud = await ingresar('aud', 'clave-aud-12345');
  const com = await ingresar('com', 'clave-com-12345');
  const db = modelo.baseVacia();
  db.planes.push({ id: 'pl1', nombre: 'Integral' });
  db.afiliados.push(
    { id: 'af1', numero: 'AF-1', nombre: 'Ana', apellido: 'Pérez', dni: '30111222', estado: 'activo', planId: 'pl1', email: 'ana@example.com', nacimiento: '1980-01-01', integrantes: [] },
    { id: 'af2', numero: 'AF-2', nombre: 'Luis', apellido: 'Sosa', dni: '28999111', estado: 'suspendido', planId: 'pl1', email: 'luis@example.com', nacimiento: '1978-01-01', integrantes: [] }
  );
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [].concat(db.planes.map((rec) => ({ op: 'insert', col: 'planes', rec })), db.afiliados.map((rec) => ({ op: 'insert', col: 'afiliados', rec }))) } })).status, 200);
  // La Auditoría IA viene desactivada (activación futura): para probar la lectura de la orden, Dirección la enciende
  const cfg = JSON.parse(JSON.stringify(_db().config));
  cfg.autorizaciones = Object.assign({}, cfg.autorizaciones, { auditoriaIA: true });
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'config', config: cfg }] } })).status, 200);
  const app = await sesionApp('30111222');
  const enviar = (json) => pedir(null, '/api/app/v1/autorizaciones', { json, headers: app, sinOrigen: true });

  // Sin práctica ni foto, no; con un archivo que no es foto ni PDF, tampoco
  assert.equal((await enviar({})).status, 400);
  assert.equal((await enviar({ orden: { nombre: 'x.txt', tipo: 'text/plain', contenido: Buffer.from('hola').toString('base64') } })).status, 400);
  assert.equal(ia.llamadas.length, 0);

  // 1) Verde: solo la foto. Queda «leyendo» y se aprueba sola con las prácticas leídas
  ia.respuesta = orden();
  const r1 = await enviar({ orden: foto(1) });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.autorizacion.lectura.estado, 'leyendo');
  assert.equal(r1.data.autorizacion.practica, O.PRACTICA_SIN_DATO);
  const a1 = await leida(r1.data.autorizacion.id);
  assert.equal(a1.estado, 'aprobada');
  assert.equal(a1.resolvio, 'ia');
  assert.equal(a1.semaforo.color, 'verde');
  assert.equal(a1.practica, 'Hemograma completo · Glucemia');
  assert.equal(a1.codigo, '660001, 660002');
  assert.equal(a1.vence, fechas.sumarDias(hoy, O.VIGENCIA_AUTORIZACION_DIAS));
  assert.equal(a1.lectura.documentoId, a1.adjuntos[0]);
  assert.deepEqual(a1.historial.map((h) => h.estado), ['pendiente', 'aprobada']);
  assert.equal(ia.llamadas[0].mime, 'image/png');
  assert.equal(ia.llamadas[0].hoy, hoy);
  // La App ve el resultado; ya resuelta, no admite otra foto
  const lista = await pedir(null, '/api/app/v1/autorizaciones', { headers: app, sinOrigen: true });
  assert.equal(lista.data.autorizaciones.find((x) => x.id === a1.id).estado, 'aprobada');
  assert.equal((await pedir(null, `/api/app/v1/autorizaciones/${a1.id}/orden`, { json: { orden: foto(9) }, headers: app, sinOrigen: true })).status, 409);

  // 2) Amarillo: una práctica ilegible. Va a auditoría; la foto la ve Autorizaciones, Comercial no
  ia.respuesta = orden({ items: [item('Hmg', 'Hemograma completo', '660001'), item('[ilegible]', '', '', { ilegible: true, confianza: 0.2, nota: 'trazo corrido' })] });
  const r2 = await enviar({ practica: 'Análisis', orden: foto(2) });
  const a2 = await leida(r2.data.autorizacion.id);
  assert.equal(a2.estado, 'en_auditoria');
  assert.equal(a2.semaforo.color, 'amarillo');
  assert.ok(a2.semaforo.motivos.some((m) => m.codigo === 'item_ilegible'));
  assert.equal(a2.practica, 'Análisis', 'si el afiliado escribió la práctica, se respeta');
  assert.equal(a2.lectura.items[1].ilegible, true);
  assert.equal((await pedir(aud, `/api/archivos/${a2.adjuntos[0]}`)).status, 200, 'auditoría ve la orden en papel');
  assert.ok((await pedir(aud, '/api/datos')).data.autorizaciones.some((x) => x.id === a2.id && x.lectura.estado === 'lista'));

  // Relectura desde la consola: solo quien escribe autorizaciones; no resuelve sola aunque salga verde
  assert.equal((await pedir(com, `/api/atencion/autorizaciones/${a2.id}/leer`, { json: {} })).status, 403);
  ia.respuesta = orden();
  const rl = await pedir(aud, `/api/atencion/autorizaciones/${a2.id}/leer`, { json: {} });
  assert.equal(rl.status, 200);
  assert.equal(rl.data.autorizacion.estado, 'en_auditoria');
  assert.equal(rl.data.autorizacion.semaforo.color, 'verde');
  assert.equal(rl.data.autorizacion.lectura.items.length, 2);

  // 3) Observada («mandá una foto nueva») → foto nueva desde la App → se vuelve a leer y se resuelve
  assert.equal((await pedir(aud, '/api/ops', { json: { ops: [{ op: 'update', col: 'autorizaciones', id: a2.id, patch: { estado: 'observada', observacion: 'La foto salió movida.', pedidos: ['foto'], auditoriaIA: { por: 'aud', en: new Date().toISOString(), motivo: 'La foto salió movida.' } } }] } })).status, 200);
  assert.equal((await pedir(null, `/api/app/v1/autorizaciones/${a2.id}/orden`, { json: {}, headers: app, sinOrigen: true })).status, 400);
  const nueva = await pedir(null, `/api/app/v1/autorizaciones/${a2.id}/orden`, { json: { orden: foto(3) }, headers: app, sinOrigen: true });
  assert.equal(nueva.status, 200);
  assert.equal(nueva.data.autorizacion.estado, 'pendiente');
  assert.equal(nueva.data.autorizacion.observacion, '');
  const a3 = await leida(a2.id);
  assert.equal(a3.estado, 'aprobada');
  assert.equal(a3.adjuntos.length, 2, 'se guardan las dos fotos');
  assert.equal(a3.lectura.documentoId, a3.adjuntos[1], 'se lee la última');

  // 4) Error de la IA → lo ve una persona, con el motivo
  ia.falla = true;
  const a4 = await leida((await enviar({ orden: foto(4) })).data.autorizacion.id);
  assert.equal(a4.lectura.estado, 'error');
  assert.match(a4.lectura.motivo, /tiempo/);
  assert.equal(a4.estado, 'en_auditoria');
  assert.equal(a4.semaforo.motivos[0].codigo, 'sin_lectura');
  ia.falla = false;

  // 5) Sin IA configurada → igual que el error: auditoría la lee en papel
  ia.activa = false;
  const n = ia.llamadas.length;
  const a5 = await leida((await enviar({ practica: 'Ecografía abdominal', orden: foto(5) })).data.autorizacion.id);
  assert.equal(a5.lectura.estado, 'sin_ia');
  assert.equal(a5.estado, 'en_auditoria');
  assert.equal(ia.llamadas.length, n, 'no llama a la IA');
  ia.activa = true;

  // 6) Rojo: afiliado suspendido (dato cierto del padrón) → se rechaza con el motivo para el afiliado
  ia.respuesta = orden({ campos: Object.assign(orden().campos, { paciente: c('Luis Sosa'), dni: c('28999111') }) });
  const r6 = await pedir(com, '/api/atencion/app/af2/autorizaciones', { json: { orden: foto(6) } });
  assert.equal(r6.status, 201);
  const a6 = await leida(r6.data.autorizacion.id);
  assert.equal(a6.estado, 'rechazada');
  assert.equal(a6.semaforo.color, 'rojo');
  assert.match(a6.observacion, /falta de pago/);

  // Sin foto, el pedido escrito sigue como antes (sin lectura)
  const r7 = await enviar({ practica: 'Consulta con cardiología' });
  assert.equal(r7.status, 201);
  assert.equal(r7.data.autorizacion.lectura, undefined);
  assert.equal(_db().autorizaciones.find((x) => x.id === r7.data.autorizacion.id).estado, 'pendiente');
  // La bitácora registra cada lectura (se espera a que termine de escribirse)
  await esperarRegistro();
  const log = fs.readdirSync(DATA).filter((f) => f === 'actividad.jsonl').map((f) => fs.readFileSync(path.join(DATA, f), 'utf8')).join('');
  assert.ok(log.split('\n').filter((l) => l.includes('"orden médica leída"')).length >= 6);
});
