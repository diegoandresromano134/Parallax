/* Pruebas de la App del afiliado y la telemedicina: triage con signos de alarma, fila
   por prioridad y llegada con espera estimada, turnos, consentimiento y registros de
   salud, y en el servidor el circuito completo: el afiliado entra a la App, hace el
   triage y queda en la fila; el médico lo atiende con la sala de LiveKit, ve la
   historia solo con consentimiento y cierra; los trámites de un afiliado con un caso
   legal van a Legales. Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const A = require('../js/core/atencion.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
function base() {
  const db = modelo.baseVacia();
  db.planes.push({ id: 'pl1', nombre: 'Integral' });
  db.afiliados.push(
    { id: 'af1', numero: 'AF-010231', nombre: 'Laura', apellido: 'Fernández', dni: '37138263', estado: 'activo', planId: 'pl1', email: 'laura@example.com', nacimiento: '1981-05-04', integrantes: [{ id: 'af1-m0', nombre: 'Juan Fernández', vinculo: 'Hijo/a', nacimiento: fechas.sumarDias(hoy, -60) }] },
    { id: 'af2', numero: 'AF-010245', nombre: 'Pablo', apellido: 'Gómez', dni: '33436840', estado: 'activo', planId: 'pl1', email: 'pablo@example.com', nacimiento: '1975-01-01', integrantes: [] },
    { id: 'af3', numero: 'AF-010246', nombre: 'Ana', apellido: 'Ruiz', dni: '30111222', estado: 'activo', planId: 'pl1', email: 'ana@example.com', nacimiento: '1980-01-01', integrantes: [] }
  );
  db.mascotas.push({ id: 'mas1', afiliadoId: 'af1', nombre: 'Toby', especie: 'perro', raza: 'Mestizo', nacimiento: '2020-01-01', peso: 18 });
  return db;
}
const nid = (() => { let n = 0; return (p) => `${p}_${++n}`; })();
const en = (min) => new Date(Date.now() - min * 60000).toISOString();

/* ---------- Núcleo ---------- */
test('triage: signos de alarma derivan a guardia; la prioridad ordena la fila', () => {
  assert.equal(A.triage({ texto: 'tengo dolor de pecho fuerte' }).prioridad, 'alarma');
  assert.equal(A.triage({ alarmasMarcadas: ['respirar'] }).prioridad, 'alarma');
  assert.equal(A.triage({ alarmas: ['acv'] }).prioridad, 'alarma', 'las casillas que marca el afiliado en la App');
  assert.deepEqual(A.triage({ edadMeses: 2, motivo: 'Fiebre', temperatura: 38.2 }).alarmas.map((x) => x.id), ['bebe'], 'bebé de menos de 3 meses con fiebre');
  assert.equal(A.triage({ especie: 'perro', texto: 'comió chocolate' }).prioridad, 'alarma');
  assert.equal(A.triage({ temperatura: 39.8 }).prioridad, 'alta');
  assert.equal(A.triage({ intensidad: 5 }).prioridad, 'media');
  assert.equal(A.triage({ motivo: 'Receta o control de un tratamiento', intensidad: 1 }).prioridad, 'baja');
  assert.match(A.triage({ texto: 'me desmayé' }).recomendacion, /107/);
});

test('fila: prioridad y llegada, espera estimada según profesionales conectados', () => {
  const db = base();
  db.config.telemedicina = { medicosConectados: 2 };
  const c = (id, prioridad, min) => db.consultasTele.push({ id, servicio: 'humano', modalidad: 'espontanea', estado: 'en_espera', prioridad, ingresoFila: en(min) });
  c('t1', 'baja', 30); c('t2', 'alta', 5); c('t3', 'media', 20); c('t4', 'media', 10); c('t5', 'baja', 2);
  assert.deepEqual(A.cola(db, 'humano').map((x) => x.id), ['t2', 't3', 't4', 't1', 't5']);
  assert.equal(A.posicion(db, 't2').posicion, 1);
  assert.equal(A.posicion(db, 't3').minutos, 1, 'con 2 médicos libres, los 2 primeros entran ya');
  assert.equal(A.posicion(db, 't4').minutos, 12, 'el 3.º espera una consulta');
  assert.equal(A.posicion(db, 't5').delante, 4);
});

test('consultas: guardia por alarma (aun con turno), sin duplicados, turnos libres y transiciones', () => {
  const db = base();
  const a = db.afiliados[0];
  const o = { nuevoId: nid, hoy };
  const alarma = A.nuevaConsulta(db, a, { pacienteId: 'af1', modalidad: 'programada', triage: { texto: 'no puedo respirar' } }, o);
  assert.equal(alarma.estado, 'derivada_guardia');
  assert.equal(alarma.ingresoFila, null);
  const bebe = A.nuevaConsulta(db, a, { pacienteId: 'af1-m0', triage: { motivo: 'Fiebre', temperatura: 38.3 } }, o);
  assert.equal(bebe.estado, 'derivada_guardia', 'calcula la edad del integrante en el servidor');
  const c = A.nuevaConsulta(db, a, { pacienteId: 'af1', triage: { motivo: 'Fiebre', temperatura: 38.4, intensidad: 5, prioridad: 'alta' } }, o);
  assert.equal(c.estado, 'en_espera');
  assert.equal(c.prioridad, 'media', 'la prioridad la recalcula el sistema, no la manda el cliente');
  db.consultasTele.push(c);
  assert.throws(() => A.nuevaConsulta(db, a, { pacienteId: 'af1', triage: {} }, o), /ya está en la sala de espera/);
  assert.throws(() => A.nuevaConsulta(db, a, { pacienteId: 'otro', triage: {} }, o), /Elegí a una persona/);
  const perro = A.nuevaConsulta(db, a, { pacienteId: 'mas1', servicio: 'mascota', triage: { motivo: 'Vómitos o diarrea' } }, o);
  assert.equal(perro.paciente.especie, 'perro');
  // Turnos: no ofrece los ocupados
  const t = A.turnos(db, 'humano');
  assert.ok(t.length >= 8);
  const prog = A.nuevaConsulta(db, a, { pacienteId: 'af1-m0', modalidad: 'programada', turno: t[0], triage: { motivo: 'Control', intensidad: 1 } }, o);
  db.consultasTele.push(prog);
  assert.ok(!A.turnos(db, 'humano').includes(t[0]));
  assert.throws(() => A.nuevaConsulta(db, db.afiliados[1], { pacienteId: 'af2', modalidad: 'programada', turno: t[0], triage: {} }, o), /se acaba de ocupar/);
  // Transiciones
  A.tomar(db, c, { id: 'u1', nombre: 'Dra. Rinaldi' });
  assert.throws(() => A.tomar(db, c, { id: 'u2', nombre: 'Otro' }), /otro profesional/);
  assert.throws(() => A.finalizar(c, 'u2', { indicaciones: 'x' }), /quien la atiende/);
  A.finalizar(c, 'u1', { indicaciones: 'Reposo' });
  assert.deepEqual(c.historial.map((x) => x.estado), ['en_espera', 'en_curso', 'finalizada']);
  assert.throws(() => A.tomar(db, prog, { id: 'u1', nombre: 'Dra.' }), /todavía no empezó/);
});

test('consentimiento: la historia se comparte solo si el afiliado lo autorizó; el panel no recibe registros', () => {
  const db = base();
  const a = db.afiliados[0];
  db.registrosSalud.push({ id: 'r1', afiliadoId: 'af1', pacienteId: 'af1', titulo: 'Análisis', fecha: hoy });
  const sin = A.nuevaConsulta(db, a, { pacienteId: 'af1', triage: {} }, { nuevoId: nid });
  assert.equal(A.historia(db, sin).permitido, false);
  A.consentir(a, { ia: true, telemedicina: true });
  assert.equal(A.consentimiento(a).version, A.CONSENTIMIENTO_VERSION);
  const con = A.nuevaConsulta(db, a, { pacienteId: 'af1', triage: {} }, { nuevoId: nid });
  assert.deepEqual(A.historia(db, con).registros.map((x) => x.id), ['r1']);
  A.consentir(a, { ia: false, telemedicina: false });
  assert.equal(A.consentimiento(a).historial.length, 2, 'queda el historial de cambios');
  // Ningún rol recibe los registros por /api/datos; las notas clínicas, solo telemedicina
  db.consultasTele.push(Object.assign(con, { nota: { indicaciones: 'Reposo' } }));
  ['admin', 'medico', 'telemedico'].forEach((r) => assert.deepEqual(modelo.filtrar(db, r).registrosSalud, [], r));
  assert.equal(modelo.filtrar(db, 'admin').consultasTele[0].nota.reservado, true);
  assert.equal(modelo.filtrar(db, 'telemedico').consultasTele[0].nota.indicaciones, 'Reposo');
  assert.equal(modelo.filtrar(db, 'comercial').consultasTele, undefined);
  assert.equal(modelo.puedeVerDocumento('admin', { entidad: 'registroSalud' }), false);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-atencion-'));
const LK = { LIVEKIT_URL: 'wss://salud.livekit.cloud', LIVEKIT_API_KEY: 'APIclave', LIVEKIT_API_SECRET: 'secreto-livekit-de-prueba' };
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' }, LK);
const mensajeria = require('../server/mensajeria.js');
let ultimoCodigo = null;
mensajeria.enviarCodigo = async (x) => { ultimoCodigo = x.codigo; return { modo: 'consola' }; };
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign(opts.sinOrigen ? {} : { Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, data: tipo.includes('json') ? await r.json() : await r.text() };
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
const verificarJwt = (token, secreto) => { const [h, c, f] = token.split('.'); assert.equal(crypto.createHmac('sha256', secreto).update(`${h}.${c}`).digest('base64url'), f, 'firma del token'); return JSON.parse(Buffer.from(c, 'base64url').toString()); };

test('servidor: App → triage → sala de espera → el médico atiende con video → indicaciones', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol, nombre] of [['med1', 'telemedico', 'Dra. Paula Rinaldi'], ['med2', 'telemedico', 'Dr. Tomás Aguirre'], ['com', 'comercial', 'Atención'], ['rrhh1', 'rrhh', 'RR. HH.']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, email: `${u}@example.com` } })).status, 200);
  }
  const med1 = await ingresar('med1', 'clave-med1-12345');
  const med2 = await ingresar('med2', 'clave-med2-12345');
  const com = await ingresar('com', 'clave-com-12345');
  const rrhh = await ingresar('rrhh1', 'clave-rrhh1-12345');
  const b = base();
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [].concat(b.planes.map((rec) => ({ op: 'insert', col: 'planes', rec })), b.afiliados.map((rec) => ({ op: 'insert', col: 'afiliados', rec })), b.mascotas.map((rec) => ({ op: 'insert', col: 'mascotas', rec }))) } })).status, 200);

  // Sin sesión de la App, nada
  assert.equal((await pedir(null, '/api/app/v1/inicio', { sinOrigen: true })).status, 401);
  const app = await sesionApp('37138263');
  const ini = await pedir(null, '/api/app/v1/inicio', { headers: app, sinOrigen: true });
  assert.equal(ini.status, 200);
  assert.deepEqual(ini.data.pacientes.mascotas.map((m) => m.nombre), ['Toby']);
  assert.equal(ini.data.legal, null);
  assert.equal(ini.data.consentimiento.telemedicina, false);

  // Consentimiento y un registro (la IA no está configurada en las pruebas: se guarda sin leer)
  assert.equal((await pedir(null, '/api/app/v1/consentimiento', { json: { ia: true, telemedicina: true }, headers: app, sinOrigen: true })).status, 200);
  const reg = await pedir(null, '/api/app/v1/registros', { json: { pacienteId: 'af1', tipo: 'estudio', titulo: 'Análisis de sangre', archivo: { nombre: 'analisis.pdf', tipo: 'application/pdf', contenido: Buffer.from('%PDF-1.4 prueba').toString('base64') } }, headers: app, sinOrigen: true });
  assert.equal(reg.status, 201);
  assert.ok(reg.data.registro.documentoId);
  assert.equal(reg.data.registro.procesadoConIA, false);
  // El estudio no aparece en los documentos del panel ni se descarga por la ruta general
  assert.ok(!(await pedir(admin, '/api/datos')).data.documentos.some((d) => d.id === reg.data.registro.documentoId));
  assert.equal((await pedir(admin, `/api/archivos/${reg.data.registro.documentoId}`)).status, 404);
  assert.equal((await pedir(null, `/api/app/v1/registros/${reg.data.registro.id}/archivo`, { headers: app, sinOrigen: true })).status, 200, 'el afiliado sí lo descarga');

  // Triage con alarma → guardia, sin fila
  const alarma = await pedir(null, '/api/app/v1/tele/consultas', { json: { pacienteId: 'af1', servicio: 'humano', triage: { motivo: 'Otro', alarmas: ['pecho'] } }, headers: app, sinOrigen: true });
  assert.equal(alarma.data.consulta.estado, 'derivada_guardia');
  // Triage común → sala de espera con posición
  const c = (await pedir(null, '/api/app/v1/tele/consultas', { json: { pacienteId: 'af1', servicio: 'humano', triage: { motivo: 'Fiebre', temperatura: 38.6, intensidad: 6 } }, headers: app, sinOrigen: true })).data.consulta;
  assert.equal(c.estado, 'en_espera');
  assert.equal(c.posicion.posicion, 1);
  assert.equal(c.compartirRegistros, true);

  // Fila: la ven los profesionales; Comercial y RR. HH. no
  assert.equal((await pedir(rrhh, '/api/atencion/tele/cola')).status, 403);
  assert.equal((await pedir(com, '/api/atencion/tele/cola')).status, 403);
  const cola = await pedir(med1, '/api/atencion/tele/cola');
  assert.deepEqual(cola.data.humano.map((x) => x.id), [c.id]);
  // Antes de atenderla, nadie ve la historia
  assert.equal((await pedir(med1, `/api/atencion/tele/${c.id}/historia`)).status, 403);
  // Dirección ve la fila pero no atiende
  assert.equal((await pedir(admin, `/api/atencion/tele/${c.id}/tomar`, { json: {} })).status, 403);
  const tomada = await pedir(med1, `/api/atencion/tele/${c.id}/tomar`, { json: {} });
  assert.equal(tomada.status, 200);
  const jwt = verificarJwt(tomada.data.video.token, LK.LIVEKIT_API_SECRET);
  assert.equal(jwt.iss, LK.LIVEKIT_API_KEY);
  assert.equal(jwt.video.room, `sgs-${c.id}`);
  assert.equal(jwt.video.roomJoin, true);
  assert.equal(jwt.video.roomAdmin, true);
  assert.equal((await pedir(med2, `/api/atencion/tele/${c.id}/tomar`, { json: {} })).status, 409, 'no la toman dos');
  // El afiliado recibe su token para la misma sala
  const vista = await pedir(null, `/api/app/v1/tele/consultas/${c.id}`, { headers: app, sinOrigen: true });
  assert.equal(vista.data.consulta.estado, 'en_curso');
  assert.equal(verificarJwt(vista.data.consulta.video.token, LK.LIVEKIT_API_SECRET).video.room, `sgs-${c.id}`);
  assert.equal(verificarJwt(vista.data.consulta.video.token, LK.LIVEKIT_API_SECRET).video.roomAdmin, false);
  // Historia: solo quien atiende, con consentimiento; el estudio se abre durante la consulta
  assert.equal((await pedir(med2, `/api/atencion/tele/${c.id}/historia`)).status, 403);
  const hist = await pedir(med1, `/api/atencion/tele/${c.id}/historia`);
  assert.equal(hist.data.permitido, true);
  assert.deepEqual(hist.data.registros.map((x) => x.titulo), ['Análisis de sangre']);
  assert.equal((await pedir(med1, `/api/atencion/tele/${c.id}/archivo/${reg.data.registro.documentoId}`)).status, 200);
  assert.equal((await pedir(med2, `/api/atencion/tele/${c.id}/archivo/${reg.data.registro.documentoId}`)).status, 403);
  // Cierre
  assert.equal((await pedir(med2, `/api/atencion/tele/${c.id}/finalizar`, { json: { indicaciones: 'x' } })).status, 403);
  assert.equal((await pedir(med1, `/api/atencion/tele/${c.id}/finalizar`, { json: { diagnostico: 'Cuadro viral', indicaciones: 'Paracetamol 500 mg cada 8 h' } })).status, 200);
  const fin = await pedir(null, `/api/app/v1/tele/consultas/${c.id}`, { headers: app, sinOrigen: true });
  assert.equal(fin.data.consulta.estado, 'finalizada');
  assert.equal(fin.data.consulta.nota.indicaciones, 'Paracetamol 500 mg cada 8 h');
  assert.ok(_db().registrosSalud.some((r) => r.tipo === 'consulta' && r.pacienteId === 'af1'), 'la consulta queda en la historia');

  // Mascotas
  const vet = await pedir(null, '/api/app/v1/tele/consultas', { json: { pacienteId: 'mas1', servicio: 'mascota', triage: { motivo: 'Vómitos o diarrea' } }, headers: app, sinOrigen: true });
  assert.equal(vet.data.consulta.paciente.nombre, 'Toby');
  assert.deepEqual((await pedir(med1, '/api/atencion/tele/cola')).data.mascota.map((x) => x.id), [vet.data.consulta.id]);

  // Trámites: Atención al afiliado puede pedirlo en su nombre; RR. HH. no
  assert.equal((await pedir(rrhh, '/api/atencion/app/af2/autorizaciones', { json: { practica: 'Ecografía' } })).status, 403);
  const aut = await pedir(com, '/api/atencion/app/af2/autorizaciones', { json: { practica: 'Ecografía abdominal' } });
  assert.equal(aut.status, 201);
  assert.equal(aut.data.autorizacion.origen, 'mostrador');
  assert.equal(aut.data.derivadaLegales, false);
  // Afiliado con un amparo: el trámite se deriva a Legales y la App lo avisa
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'insert', col: 'expedientes', rec: { id: 'exp1', tipo: 'amparo', caratula: 'Ruiz c/ empresa', estado: 'En trámite', partes: { afiliadoId: 'af3' }, medida: { tipo: 'bloqueo', desde: hoy, hasta: '' } } }] } })).status, 200);
  const app3 = await sesionApp('30111222');
  assert.equal((await pedir(null, '/api/app/v1/inicio', { headers: app3, sinOrigen: true })).data.legal.nivel, 'bloqueo');
  const aut3 = await pedir(null, '/api/app/v1/autorizaciones', { json: { practica: 'Resonancia de columna' }, headers: app3, sinOrigen: true });
  assert.equal(aut3.data.derivadaLegales, true);
  assert.ok(_db().notificacionesLegales.some((n) => n.origen === 'app' && n.afiliadoId === 'af3'));
  // Cartilla por la App
  assert.equal((await pedir(null, '/api/app/v1/cartilla?q=cardiologo', { headers: app, sinOrigen: true })).status, 200);
  // Nadie escribe la fila por /api/ops
  assert.notEqual((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'update', col: 'consultasTele', id: vet.data.consulta.id, patch: { prioridad: 'alta' } }] } })).status, 200);
});
