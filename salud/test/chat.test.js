/* Pruebas del chat interno: reglas compartidas y servidor en tiempo real
   (WebSocket real contra el servidor, con dos usuarios).
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const nucleo = require('../js/core/chat.js');
const ventas = require('../js/core/ventas.js');

/* ---------- Reglas compartidas ---------- */
test('presencia: verde = Activo, amarillo = solo «No molestar», rojo = Inactivo o desconectado', () => {
  const ahora = Date.now();
  const base = { conectado: true, manual: 'auto', ahora, inactivoMs: 10 * 60000 };
  const estado = (extra) => nucleo.calcularPresencia(Object.assign({}, base, extra));
  assert.equal(estado({ ultimaActividad: ahora - 1000 }), 'activo');
  assert.equal(estado({ ultimaActividad: ahora - 9 * 60000 }), 'activo');
  assert.equal(estado({ ultimaActividad: ahora - 11 * 60000 }), 'inactivo', 'la inactividad automática se ve roja, nunca amarilla');
  assert.equal(estado({ ultimaActividad: ahora - 61 * 60000 }), 'inactivo');
  assert.equal(estado({ manual: 'ocupado', ultimaActividad: ahora }), 'ocupado');
  assert.equal(estado({ manual: 'ocupado', ultimaActividad: ahora - 61 * 60000 }), 'ocupado', '«No molestar» manda mientras esté conectado');
  assert.equal(estado({ conectado: false, manual: 'ocupado' }), 'desconectado');
  assert.equal(nucleo.calcularPresencia({ conectado: true, manual: 'auto', ahora, ultimaActividad: ahora - (nucleo.TIEMPOS.inactivoMin * 60000 + 1000) }), 'inactivo', 'umbral por defecto');
  assert.equal(nucleo.colorDe('activo'), 'verde');
  assert.equal(nucleo.colorDe('ocupado'), 'amarillo');
  assert.equal(nucleo.colorDe('inactivo'), 'rojo');
  assert.equal(nucleo.colorDe('desconectado'), 'rojo');
  assert.deepEqual(Object.keys(nucleo.PRESENCIA).filter((e) => nucleo.colorDe(e) === 'amarillo'), ['ocupado'], 'el amarillo es solo «No molestar»');
  assert.deepEqual([nucleo.etiquetaDe('activo'), nucleo.etiquetaDe('ocupado'), nucleo.etiquetaDe('inactivo')], ['Activo', 'No molestar', 'Inactivo']);
});

test('permisos: grupos solo para el Administrador Principal; lectores no escriben', () => {
  assert.equal(nucleo.puedeGestionarGrupos('admin'), true);
  ['contable', 'rrhh', 'comercial', 'prestaciones', 'consulta'].forEach((r) => assert.equal(nucleo.puedeGestionarGrupos(r), false));
  const g = { tipo: 'grupo', miembros: [{ userId: 'a', rol: 'miembro' }, { userId: 'b', rol: 'lector' }, { userId: 'd', rol: 'lector' }] };
  assert.equal(nucleo.puedeEscribir(g, { id: 'a', rol: 'rrhh' }), true);
  assert.equal(nucleo.puedeEscribir(g, { id: 'b', rol: 'rrhh' }), false);
  assert.equal(nucleo.puedeEscribir(g, { id: 'd', rol: 'admin' }), true);
  assert.equal(nucleo.puedeEscribir(g, { id: 'c', rol: 'admin' }), false, 'quien no integra el grupo no escribe');
  assert.equal(nucleo.idDirecto('x', 'y'), nucleo.idDirecto('y', 'x'));
  assert.equal(nucleo.noLeidos({ seq: 9 }, 4), 5);
});

test('validación de grupos: nombre, integrantes válidos y nombres repetidos', () => {
  const ctx = { usuariosValidos: new Set(['a', 'b']), nombresUsados: ['Recepción'] };
  const g = nucleo.validarGrupo({ nombre: '  Autorizaciones  ', color: 'xx', miembros: [{ userId: 'a' }, { userId: 'a' }, { userId: 'z' }, { userId: 'b', rol: 'lector' }] }, ctx);
  assert.equal(g.nombre, 'Autorizaciones');
  assert.equal(g.color, 'turquesa');
  assert.deepEqual(g.miembros, [{ userId: 'a', rol: 'miembro' }, { userId: 'b', rol: 'lector' }]);
  assert.throws(() => nucleo.validarGrupo({ nombre: 'recepción', miembros: [{ userId: 'a' }] }, ctx), /Ya existe/);
  assert.throws(() => nucleo.validarGrupo({ nombre: 'X', miembros: [{ userId: 'a' }] }, ctx), /nombre/);
  assert.throws(() => nucleo.validarGrupo({ nombre: 'Guardia', miembros: [{ userId: 'z' }] }, ctx), /integrante/);
});

test('archivos: se acepta por la firma real, no por la extensión', () => {
  const pdf = Buffer.from('%PDF-1.7\n...');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
  assert.deepEqual(nucleo.detectarTipo(pdf, 'application/pdf', 'orden.pdf'), { mime: 'application/pdf', clase: 'archivo', ext: 'pdf' });
  assert.equal(nucleo.detectarTipo(png, 'image/png', 'foto.png').clase, 'imagen');
  assert.equal(nucleo.detectarTipo(webm, 'audio/webm;codecs=opus', 'nota.webm').clase, 'audio');
  assert.equal(nucleo.detectarTipo(Buffer.from('<html><script>alert(1)</script>'), 'image/png', 'foto.png'), null, 'un HTML disfrazado de imagen se rechaza');
  assert.equal(nucleo.detectarTipo(Buffer.from('MZ....'), 'application/x-msdownload', 'programa.exe'), null);
  assert.equal(nucleo.detectarTipo(Buffer.from('a;b\n1;2'), '', 'planilla.csv').mime, 'text/csv');
  assert.equal(nucleo.vistaPrevia({ tipo: 'audio', adjunto: { duracion: 75 } }), 'Nota de voz (1:15)');
  assert.equal(nucleo.limpiarTexto('  hola\r\n\u0007mundo  '), 'hola\nmundo');
});

/* ---------- Servidor: WebSocket real con dos usuarios ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-chat-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_CHAT_GRACIA_SEG: '0.2' });
const { server, chat, esperarRegistro } = require('../server/server.js');
const WebSocket = require('ws');

let BASE = '';
let HOST = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign({ Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, data: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, `ingreso de ${usuario}`);
  return r.headers.get('set-cookie').split(';')[0];
}
/** Cliente WebSocket que guarda los eventos y permite esperar uno. */
function conectar(cookie, origen = BASE) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${HOST}/api/chat/ws`, { headers: { Cookie: cookie || '', Origin: origen } });
    const eventos = [];
    const esperando = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      eventos.push(m);
      esperando.slice().forEach((w) => { if (w.fn(m)) { esperando.splice(esperando.indexOf(w), 1); clearTimeout(w.t); w.resolve(m); } });
    });
    ws.esperar = (fn, ms = 3000) => new Promise((res, rej) => {
      const ya = eventos.find(fn);
      if (ya) { eventos.splice(eventos.indexOf(ya), 1); return res(ya); }
      const w = { fn, resolve: (m) => { eventos.splice(eventos.indexOf(m), 1); res(m); } };
      w.t = setTimeout(() => { esperando.splice(esperando.indexOf(w), 1); rej(new Error('No llegó el evento esperado')); }, ms);
      esperando.push(w);
      return undefined;
    });
    ws.mandar = (m) => ws.send(JSON.stringify(m));
    ws.eventos = eventos;
    ws.on('open', () => resolve(ws));
    ws.on('unexpected-response', (req, res) => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode })));
    ws.on('error', reject);
  });
}

test('chat en tiempo real: presencia, mensajes, lecturas, grupos, permisos y adjuntos', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  HOST = `127.0.0.1:${server.address().port}`;
  BASE = `http://${HOST}`;
  t.after(async () => { chat.cerrar(); server.closeAllConnections && server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const alta = await pedir(admin, '/api/usuarios', { json: { usuario: 'lucia', password: 'clave-de-prueba-2', rol: 'rrhh', nombre: 'Lucía Fernández', area: 'Credenciales', email: 'lucia@example.com' } });
  assert.equal(alta.status, 200);
  assert.equal(alta.data.usuario.area, 'Credenciales');
  const luciaId = alta.data.usuario.id;
  const lucia = await ingresar('lucia', 'clave-de-prueba-2');

  // Seguridad de la conexión
  await assert.rejects(conectar(''), (e) => e.status === 401, 'sin sesión no entra');
  await assert.rejects(conectar(admin, 'http://otro-sitio.example'), (e) => e.status === 403, 'otro origen no entra');

  const wa = await conectar(admin);
  const holaA = await wa.esperar((m) => m.t === 'hola');
  assert.equal(holaA.admin, true);
  assert.equal(holaA.config.inactivoMin, nucleo.TIEMPOS.inactivoMin, 'sin actividad pasa directo a rojo (Inactivo)');
  assert.ok(!('ausenteMin' in holaA.config), 'ya no hay un amarillo automático');
  const adminId = holaA.yo;
  assert.equal(holaA.usuarios.find((u) => u.id === luciaId).estado, 'desconectado');

  // Lucía se conecta: el admin la ve en verde al instante
  const wl = await conectar(lucia);
  const holaL = await wl.esperar((m) => m.t === 'hola');
  assert.equal(holaL.admin, false);
  const verde = await wa.esperar((m) => m.t === 'presencia' && m.userId === luciaId && m.estado === 'activo');
  assert.equal(nucleo.colorDe(verde.estado), 'verde');

  // «No molestar» → amarillo
  wl.mandar({ t: 'estado', manual: 'ocupado' });
  const amarillo = await wa.esperar((m) => m.t === 'presencia' && m.userId === luciaId && m.estado === 'ocupado');
  assert.equal(nucleo.colorDe(amarillo.estado), 'amarillo');
  wl.mandar({ t: 'estado', manual: 'auto' });
  await wa.esperar((m) => m.t === 'presencia' && m.userId === luciaId && m.estado === 'activo');

  // Mensaje directo: llega a los dos, con el temporal para quien lo envió
  wa.mandar({ t: 'mensaje', para: luciaId, texto: 'Hola Lucía, ¿pudiste ver la credencial de García?', tmp: 't1' });
  const enviado = await wa.esperar((m) => m.t === 'mensaje' && m.tmp === 't1');
  const recibido = await wl.esperar((m) => m.t === 'mensaje');
  assert.equal(recibido.mensaje.texto, 'Hola Lucía, ¿pudiste ver la credencial de García?');
  assert.equal(recibido.conv.noLeidos, 1);
  assert.equal(enviado.conv.noLeidos, 0);
  const dm = recibido.conv.id;

  // Escribiendo… y leído (doble tilde)
  wl.mandar({ t: 'escribiendo', conv: dm });
  await wa.esperar((m) => m.t === 'escribiendo' && m.userId === luciaId);
  wl.mandar({ t: 'leido', conv: dm, seq: recibido.mensaje.seq });
  const leido = await wa.esperar((m) => m.t === 'leido' && m.userId === luciaId);
  assert.equal(leido.seq, recibido.mensaje.seq);

  // Historial
  const hist = await pedir(lucia, `/api/chat/conversaciones/${dm}/mensajes`);
  assert.equal(hist.status, 200);
  assert.equal(hist.data.mensajes.length, 1);
  assert.equal(hist.data.completo, true);

  // Grupos: un usuario estándar no puede crear, editar ni eliminar
  const intento = await pedir(lucia, '/api/chat/grupos', { json: { nombre: 'Autorizaciones', miembros: [{ userId: luciaId }] } });
  assert.equal(intento.status, 403);
  assert.equal((await pedir(lucia, '/api/chat/grupos')).status, 403);

  // El Administrador Principal crea «Credenciales» con Lucía como lectora
  const g = await pedir(admin, '/api/chat/grupos', { json: { nombre: 'Credenciales', descripcion: 'Altas y bajas', color: 'violeta', icono: 'credencial', miembros: [{ userId: adminId }, { userId: luciaId, rol: 'lector' }] } });
  assert.equal(g.status, 201);
  const grupoId = g.data.grupo.id;
  const avisoGrupo = await wl.esperar((m) => m.t === 'conversacion' && m.conv.id === grupoId);
  assert.equal(avisoGrupo.conv.puedoEscribir, false);
  assert.equal((await pedir(lucia, `/api/chat/grupos/${grupoId}`, { method: 'DELETE' })).status, 403);
  wl.mandar({ t: 'mensaje', conv: grupoId, texto: 'Intento escribir', tmp: 'x' });
  const rechazo = await wl.esperar((m) => m.t === 'error' && m.tmp === 'x');
  assert.match(rechazo.mensaje, /solo podés leer/);

  // Editar: Lucía pasa a «miembro» y ya puede escribir
  const ed = await pedir(admin, `/api/chat/grupos/${grupoId}`, { method: 'PUT', json: { nombre: 'Credenciales', color: 'violeta', miembros: [{ userId: adminId }, { userId: luciaId, rol: 'miembro' }] } });
  assert.equal(ed.status, 200);
  await wl.esperar((m) => m.t === 'conversacion' && m.conv.id === grupoId && m.conv.puedoEscribir === true);

  // Adjuntos: un PDF real se acepta; un ejecutable no
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  const sub = await pedir(lucia, '/api/chat/archivos?nombre=orden%20medica.pdf', { body: pdf, headers: { 'Content-Type': 'application/pdf' } });
  assert.equal(sub.status, 201);
  assert.equal(sub.data.adjunto.clase, 'archivo');
  const malo = await pedir(lucia, '/api/chat/archivos?nombre=x.exe', { body: Buffer.from('MZ\x90\x00'), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(malo.status, 415);
  wl.mandar({ t: 'mensaje', conv: grupoId, texto: 'Te paso la orden', adjunto: sub.data.adjunto.id, tmp: 't2' });
  const conAdj = await wa.esperar((m) => m.t === 'mensaje' && m.mensaje.adjunto);
  assert.equal(conAdj.mensaje.tipo, 'archivo');
  const bajada = await pedir(admin, `/api/chat/archivos/${sub.data.adjunto.id}`);
  assert.equal(bajada.status, 200);
  assert.equal(bajada.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.compare(bajada.data, pdf), 0);
  const parcial = await pedir(admin, `/api/chat/archivos/${sub.data.adjunto.id}`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(parcial.status, 206);
  assert.equal(parcial.data.toString(), '%PDF');

  // Quitar a Lucía del grupo: deja de verlo y no puede bajar sus archivos
  await pedir(admin, `/api/chat/grupos/${grupoId}`, { method: 'PUT', json: { nombre: 'Credenciales', miembros: [{ userId: adminId }] } });
  await wl.esperar((m) => m.t === 'conversacion-eliminada' && m.id === grupoId);
  assert.equal((await pedir(lucia, `/api/chat/archivos/${sub.data.adjunto.id}`)).status, 404);
  assert.equal((await pedir(lucia, `/api/chat/conversaciones/${grupoId}/mensajes`)).status, 404);

  // Los grupos no se eliminan, para nadie (tampoco el Administrador Principal): el historial queda completo
  const borrar = await pedir(admin, `/api/chat/grupos/${grupoId}`, { method: 'DELETE' });
  assert.equal(borrar.status, 403);
  assert.match(borrar.data.error, /no se eliminan/);
  assert.ok((await pedir(admin, '/api/chat/grupos')).data.grupos.some((x) => x.id === grupoId), 'el grupo sigue en la lista');
  assert.equal((await pedir(admin, `/api/chat/conversaciones/${grupoId}/mensajes`)).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!wa.eventos.some((m) => m.t === 'conversacion-eliminada' && m.id === grupoId), 'a nadie le llega la baja del grupo');
  assert.ok(!fs.existsSync(path.join(DATA, 'chat', 'eliminados')), 'no se archiva ningún grupo');

  // El chat es inmutable: nadie elimina un mensaje, ni el propio recién escrito
  wa.mandar({ t: 'borrar', conv: dm, id: enviado.mensaje.id });
  await wa.esperar((m) => m.t === 'error' && /no se editan ni se eliminan/.test(m.mensaje));
  const hist2 = await pedir(lucia, `/api/chat/conversaciones/${dm}/mensajes`);
  const original = hist2.data.mensajes.find((x) => x.id === enviado.mensaje.id);
  assert.ok(original && !original.eliminado, 'el mensaje sigue en el historial');
  assert.equal(original.texto, 'Hola Lucía, ¿pudiste ver la credencial de García?');
  assert.ok(!wl.eventos.some((m) => m.t === 'borrado'), 'nadie recibe un aviso de borrado');

  // Cerrar sesión corta el WebSocket y la persona pasa a rojo
  const cerrado = new Promise((r) => wl.on('close', (code) => r(code)));
  await pedir(lucia, '/api/salir', { method: 'POST' });
  assert.equal(await cerrado, 4001);
  const rojo = await wa.esperar((m) => m.t === 'presencia' && m.userId === luciaId && m.estado === 'desconectado');
  assert.equal(nucleo.colorDe(rojo.estado), 'rojo');
  assert.ok(rojo.vistoEn);

  // Brokers: aislamiento total. Un único canal con «Equipo Comercial»; no ve empleados, grupos ni otros brokers
  const alta2 = async (usuario, rol, nombre) => (await pedir(admin, '/api/usuarios', { json: { usuario, password: `clave-${usuario}-123`, rol, nombre, email: `${usuario}@example.com` } })).data.usuario.id;
  const comId = await alta2('marta', 'comercial', 'Marta Comercial');
  const b1Id = await alta2('broker1', 'broker', 'Broker Uno');
  const b2Id = await alta2('broker2', 'broker', 'Broker Dos');
  await alta2('jose', 'contable', 'José Contable');
  const canal1 = nucleo.idCanalBroker(b1Id);
  const nuevoCanal = await wa.esperar((m) => m.t === 'conversacion' && m.conv.id === canal1);
  assert.equal(nuevoCanal.conv.nombre, 'Broker Uno', 'el equipo ve el chat del broker nuevo al instante');
  const wc = await conectar(await ingresar('marta', 'clave-marta-123'));
  const holaC = await wc.esperar((m) => m.t === 'hola');
  assert.deepEqual(holaC.conversaciones.filter((c) => c.tipo === 'broker').map((c) => c.nombre).sort(), ['Broker Dos', 'Broker Uno'], 'Comercial ve un chat separado por broker');
  assert.ok(holaC.usuarios.some((u) => u.id === b1Id && u.broker));
  const cb1 = await ingresar('broker1', 'clave-broker1-123');
  const wb1 = await conectar(cb1);
  const holaB = await wb1.esperar((m) => m.t === 'hola');
  assert.equal(holaB.broker, true);
  assert.equal(holaB.admin, false);
  assert.deepEqual(holaB.usuarios.map((u) => u.id).sort(), [b1Id, nucleo.EQUIPO.id, nucleo.BOT.id].sort(), 'el broker no ve empleados ni otros brokers');
  assert.equal(holaB.usuarios.find((u) => u.id === nucleo.EQUIPO.id).estado, 'activo', 've la presencia del equipo (agregada)');
  assert.deepEqual(holaB.conversaciones.map((c) => [c.id, c.nombre]), [[canal1, 'Equipo Comercial']], 'un único canal privado');
  assert.deepEqual(holaB.conversaciones[0].miembros.map((m) => m.userId).sort(), [b1Id, nucleo.EQUIPO.id].sort(), 'ni siquiera ve quiénes integran el equipo');
  const wj = await conectar(await ingresar('jose', 'clave-jose-123'));
  const holaJ = await wj.esperar((m) => m.t === 'hola');
  assert.ok(!holaJ.usuarios.some((u) => u.broker), 'los demás empleados no ven a los brokers');
  assert.ok(!holaJ.conversaciones.some((c) => c.tipo === 'broker'));
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(!wb1.eventos.some((m) => m.t === 'presencia' && m.userId !== b1Id && m.userId !== nucleo.EQUIPO.id), 'la presencia de los empleados no le llega al broker');
  // Nadie le escribe por privado a un broker, ni el broker a nadie; tampoco entra a grupos
  wb1.mandar({ t: 'mensaje', para: comId, texto: 'Hola Marta', tmp: 'x1' });
  assert.match((await wb1.esperar((m) => m.t === 'error' && m.tmp === 'x1')).mensaje, /no está disponible/);
  wa.mandar({ t: 'mensaje', para: b1Id, texto: 'Hola', tmp: 'x2' });
  await wa.esperar((m) => m.t === 'error' && m.tmp === 'x2');
  // Sin oráculo de usuarios: la respuesta es la misma exista o no la persona
  wb1.mandar({ t: 'mensaje', para: 'usr_noexiste123', texto: 'Hola', tmp: 'x3' });
  assert.equal((await wb1.esperar((m) => m.t === 'error' && m.tmp === 'x3')).mensaje, 'Ese chat no está disponible.');
  wj.mandar({ t: 'mensaje', para: b1Id, texto: 'Hola', tmp: 'j1' });
  const aBroker = await wj.esperar((m) => m.t === 'error' && m.tmp === 'j1');
  wj.mandar({ t: 'mensaje', para: 'usr_noexiste123', texto: 'Hola', tmp: 'j2' });
  const aNadie = await wj.esperar((m) => m.t === 'error' && m.tmp === 'j2');
  assert.equal(aBroker.mensaje, 'Ese chat no está disponible.');
  assert.equal(aNadie.mensaje, aBroker.mensaje, 'un id inexistente y uno de broker se responden igual');
  const gv = await pedir(admin, '/api/chat/grupos', { json: { nombre: 'Ventas', miembros: [{ userId: adminId }, { userId: b1Id }] } });
  assert.equal(gv.status, 201);
  assert.deepEqual(gv.data.grupo.miembros.map((m) => m.userId), [adminId], 'un broker nunca integra un grupo');
  // El broker escribe: el equipo ve quién es; la respuesta le llega como «Equipo Comercial»
  wb1.mandar({ t: 'mensaje', conv: canal1, texto: '¿Cómo va la Ficha de Pérez?', tmp: 'b1' });
  await wb1.esperar((m) => m.t === 'mensaje' && m.tmp === 'b1');
  assert.equal((await wc.esperar((m) => m.t === 'mensaje' && m.conv.id === canal1)).mensaje.autor, b1Id);
  await wa.esperar((m) => m.t === 'mensaje' && m.conv.id === canal1);
  wc.mandar({ t: 'escribiendo', conv: canal1 });
  assert.equal((await wb1.esperar((m) => m.t === 'escribiendo')).userId, nucleo.EQUIPO.id);
  wc.mandar({ t: 'mensaje', conv: canal1, texto: 'Está en Auditoría Médica', tmp: 'c1' });
  const resp = await wb1.esperar((m) => m.t === 'mensaje' && m.mensaje.texto === 'Está en Auditoría Médica');
  assert.equal(resp.mensaje.autor, nucleo.EQUIPO.id, 'el broker no ve qué empleado le respondió');
  assert.equal(resp.conv.ultimo.autor, nucleo.EQUIPO.id);
  wb1.mandar({ t: 'leido', conv: canal1, seq: resp.mensaje.seq });
  assert.equal((await wc.esperar((m) => m.t === 'leido' && m.conv === canal1)).userId, b1Id);
  const hb = await pedir(cb1, `/api/chat/conversaciones/${canal1}/mensajes`);
  assert.ok(hb.data.mensajes.every((m) => [b1Id, nucleo.EQUIPO.id].includes(m.autor)), 'tampoco en el historial');
  const cb2 = await ingresar('broker2', 'clave-broker2-123');
  assert.equal((await pedir(cb2, `/api/chat/conversaciones/${canal1}/mensajes`)).status, 404, 'otro broker no entra al canal');
  assert.equal((await pedir(cb1, `/api/chat/conversaciones/${gv.data.grupo.id}/mensajes`)).status, 404);
  // Bot de Fichas: cada cambio de estado llega al canal del broker (contador rojo y sonido); al equipo no le suma «sin leer»
  const ficha = { id: 'fic_1', numero: 'FI-000009', estado: 'en_auditoria', titular: { nombre: 'Laura', apellido: 'Pérez', cuit: '27301112223' }, broker: { id: b1Id } };
  const aviso = ventas.observar(null, ficha, { id: comId, nombre: 'Marta', rol: 'comercial' }, { motivo: { id: 'obs-doc', texto: 'Documentación incompleta o ilegible' } });
  chat.avisoFicha(aviso.brokerId, aviso);
  const bot = await wb1.esperar((m) => m.t === 'mensaje' && m.mensaje.tipo === 'bot');
  assert.equal(bot.mensaje.autor, nucleo.BOT.id);
  assert.equal(bot.mensaje.texto, `Afiliado: Laura Pérez\nCUIT: 27-30111222-3\nNuevo Estado: 🟡 Observada\nMotivo / Detalle: Documentación incompleta o ilegible · ${ventas.AVISO_SIN_COMENTARIO}`);
  assert.equal(bot.mensaje.ficha.estado.color, 'amarillo');
  assert.equal(bot.conv.noLeidos, 1);
  assert.equal(bot.conv.ultimo.texto, 'Laura Pérez · Observada');
  assert.equal((await wc.esperar((m) => m.t === 'mensaje' && m.mensaje.tipo === 'bot')).conv.noLeidos, 0);
  assert.equal(chat.avisoFicha('no-existe', aviso), null);
  assert.equal(chat.avisoFicha(comId, aviso), null, 'el bot solo escribe en canales de brokers');

  // Un empleado que pasa a broker sale de los grupos internos y no recibe nada de ellos, ni el nombre
  const emp2Id = await alta2('emp2', 'prestaciones', 'Emilia Prestaciones');
  const ce2 = await ingresar('emp2', 'clave-emp2-123');
  const we2 = await conectar(ce2);
  await we2.esperar((m) => m.t === 'hola');
  const reservado = await pedir(admin, '/api/chat/grupos', { json: { nombre: 'Comité Reservado', miembros: [{ userId: adminId }, { userId: emp2Id }] } });
  assert.equal(reservado.status, 201);
  const reservadoId = reservado.data.grupo.id;
  await we2.esperar((m) => m.t === 'conversacion' && m.conv.id === reservadoId);
  await wa.esperar((m) => m.t === 'conversacion' && m.conv.id === reservadoId);
  we2.eventos.length = 0;
  const pasaABroker = await pedir(admin, '/api/usuarios', { json: { id: emp2Id, usuario: 'emp2', rol: 'broker', nombre: 'Emilia Prestaciones', email: 'emp2@example.com' } });
  assert.equal(pasaABroker.status, 200);
  const sinElla = await wa.esperar((m) => m.t === 'conversacion' && m.conv.id === reservadoId);
  assert.deepEqual(sinElla.conv.miembros.map((m) => m.userId), [adminId], 'quien pasó a broker ya no integra el grupo');
  const histR = await pedir(admin, `/api/chat/conversaciones/${reservadoId}/mensajes`);
  assert.equal(histR.data.mensajes[histR.data.mensajes.length - 1].texto, 'Emilia Prestaciones ya no integra el grupo.');
  await new Promise((r) => setTimeout(r, 150));
  const tras = we2.eventos.slice();
  assert.ok(!JSON.stringify(tras).includes('Comité Reservado'), 'el nuevo broker no recibe el nombre del grupo');
  assert.ok(tras.filter((m) => m.t === 'conversacion-eliminada').every((m) => m.id === reservadoId && !m.motivo));
  assert.ok(tras.filter((m) => m.t === 'usuarios').every((m) => m.usuarios.every((u) => [emp2Id, nucleo.EQUIPO.id, nucleo.BOT.id].includes(u.id))), 've el directorio del broker');
  assert.ok([401, 404].includes((await pedir(ce2, `/api/chat/conversaciones/${reservadoId}/mensajes`)).status), 'ni el historial del grupo');
  // Defensa extra: si un broker figurara en un grupo, al quitarlo tampoco recibe el nombre del grupo
  chat._estado.convs.get(reservadoId).miembros.push({ userId: b1Id, rol: 'miembro' });
  wb1.eventos.length = 0;
  const sinBroker = await pedir(admin, `/api/chat/grupos/${reservadoId}`, { method: 'PUT', json: { nombre: 'Comité Reservado', miembros: [{ userId: adminId }] } });
  assert.equal(sinBroker.status, 200);
  const salidaBroker = await wb1.esperar((m) => m.t === 'conversacion-eliminada' && m.id === reservadoId);
  assert.equal(salidaBroker.motivo, undefined);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(!JSON.stringify(wb1.eventos).includes('Comité Reservado'), 'el broker no recibe el nombre del grupo');
  // Y el grupo sigue: no se elimina, tampoco para el Administrador Principal
  assert.equal((await pedir(admin, `/api/chat/grupos/${reservadoId}`, { method: 'DELETE' })).status, 403);
  assert.ok(chat._estado.convs.has(reservadoId));

  [wc, wb1, wj, we2].forEach((w) => w.close());
  wa.close();
});
