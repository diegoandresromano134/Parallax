/* Pruebas de Legales: detección en el texto (tipo, afiliado, empleado, prestador y
   plazo), estado legal del afiliado (alerta o bloqueo), y en el servidor el
   webhook del buzón con adjunto, el bloqueo de bajas, suspensiones y cambios de
   plan con medida cautelar, y lo que ve cada rol. Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const J = require('../js/core/juridico.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
function base() {
  const db = modelo.baseVacia();
  db.planes.push({ id: 'pl1', nombre: 'Integral' }, { id: 'pl2', nombre: 'Básico' });
  db.afiliados.push(
    { id: 'af1', numero: 'AF-010231', nombre: 'Laura', apellido: 'Fernández', dni: '37138263', estado: 'activo', planId: 'pl1', integrantes: [{ id: 'af1-m0', nombre: 'Juan Fernández', vinculo: 'Hijo/a', dni: '55123456' }] },
    { id: 'af2', numero: 'AF-010245', nombre: 'Pablo', apellido: 'Gómez', dni: '33436840', estado: 'activo', planId: 'pl1', integrantes: [] }
  );
  db.prestadores.push({ id: 'pr1', nombreFantasia: 'Clínica San Martín', razonSocial: 'Clínica San Martín S.A.', cuit: '30709876542' });
  db.personal.push({ id: 'pe1', nombre: 'Sergio', apellido: 'Funes', dni: '36630731', cuil: '20366307319' });
  return db;
}
const nid = (() => { let n = 0; return (p) => `${p}_${++n}`; })();

/* ---------- Núcleo ---------- */
test('detección: tipo, afiliado por DNI, N.º o integrante; prestador por CUIT; empleado por nombre; plazo', () => {
  const db = base();
  const cd = J.nuevaNotificacion(db, { origen: 'carta_documento', asunto: 'Carta documento', texto: 'Laura Fernández, DNI 37.138.263. Intimo para que dentro del plazo de 48 horas cubran la medicación, bajo apercibimiento de iniciar acción de amparo.' }, { nuevoId: nid, ahora: `${hoy}T10:00:00.000Z` });
  assert.equal(cd.tipo, 'amparo', 'la amenaza de amparo pesa más que la intimación');
  assert.equal(cd.afiliadoId, 'af1');
  assert.equal(cd.prioridad, 'alta');
  assert.equal(cd.plazoRespuesta, fechas.sumarDias(hoy, 2), '48 horas → 2 días');
  assert.equal(cd.estado, 'nueva');
  assert.equal(cd.area, 'Legales');

  const hijo = J.partesDetectadas(db, 'Amparo por el menor DNI 55123456');
  assert.equal(hijo.afiliadoId, 'af1');
  assert.equal(hijo.miembroId, 'af1-m0', 'identifica al integrante del grupo');
  assert.equal(J.partesDetectadas(db, 'Oficio: informe las validaciones del afiliado AF-010245').afiliadoId, 'af2');

  const prest = J.nuevaNotificacion(db, { texto: 'Clínica San Martín S.A., CUIT 30-70987654-2. Intimamos al pago de facturas dentro del plazo de diez días.' }, { nuevoId: nid, ahora: `${hoy}T10:00:00.000Z` });
  assert.equal(prest.prestadorId, 'pr1');
  assert.equal(prest.tipo, 'intimacion');
  assert.equal(prest.plazoRespuesta, fechas.sumarDias(hoy, 10));

  const lab = J.nuevaNotificacion(db, { texto: 'En representación de Sergio Funes reclamamos la indemnización por despido.' }, { nuevoId: nid });
  assert.equal(lab.tipo, 'laboral');
  assert.equal(lab.personalId, 'pe1');
  assert.equal(lab.afiliadoId, null);
  assert.equal(J.tipoDetectado('Superintendencia de Servicios de Salud: traslado del reclamo'), 'sss');
  assert.equal(J.tipoDetectado('Demanda por mala praxis'), 'civil');
  assert.equal(J.tipoDetectado('Se dictó medida cautelar innovativa'), 'cautelar');
});

test('estado del afiliado: alerta con caso abierto, bloqueo con medida cautelar vigente', () => {
  const db = base();
  assert.equal(J.estadoAfiliado(db, 'af1', hoy).nivel, 'ninguno');
  const n = J.nuevaNotificacion(db, { texto: 'DNI 37138263 intima cobertura' }, { nuevoId: nid });
  db.notificacionesLegales.push(n);
  assert.equal(J.estadoAfiliado(db, 'af1', hoy).nivel, 'alerta', 'una notificación sin resolver ya alerta');
  assert.equal(J.cambioBloqueado(db, db.afiliados[0], { estado: 'baja' }, hoy), null, 'la alerta no bloquea');

  const e = J.expedienteDesde(Object.assign({}, n, { tipo: 'amparo' }), { nuevoId: nid, usuario: 'Legales', hoy });
  assert.equal(e.medida.tipo, 'bloqueo', 'un amparo abre con bloqueo');
  assert.equal(e.partes.afiliadoId, 'af1');
  db.expedientes.push(e);
  const st = J.estadoAfiliado(db, 'af1', hoy);
  assert.equal(st.nivel, 'bloqueo');
  assert.equal(J.motivoPublico(st), 'Medida cautelar judicial vigente', 'sin detalles del caso para otras áreas');
  assert.match(J.cambioBloqueado(db, db.afiliados[0], { estado: 'baja' }, hoy), /no se puede dar de baja/);
  assert.match(J.cambioBloqueado(db, db.afiliados[0], { estado: 'suspendido' }, hoy), /no se puede suspender/);
  assert.match(J.cambioBloqueado(db, db.afiliados[0], { planId: 'pl2' }, hoy), /cambiar el plan/);
  assert.equal(J.cambioBloqueado(db, db.afiliados[0], { telefono: '11 5555-0000', planId: 'pl1' }, hoy), null, 'otros cambios sí');

  e.medida.hasta = fechas.sumarDias(hoy, -1);
  assert.equal(J.estadoAfiliado(db, 'af1', hoy).nivel, 'alerta', 'medida vencida: vuelve a alerta');
  e.estado = 'Cerrado';
  n.estado = 'archivada';
  assert.equal(J.estadoAfiliado(db, 'af1', hoy).nivel, 'ninguno');
});

test('plazos y alertas: lo vencido y lo próximo primero', () => {
  const db = base();
  db.expedientes.push({ id: 'e1', tipo: 'laboral', caratula: 'Funes c/ empresa', estado: 'En trámite', partes: {}, plazos: [{ id: 'p1', fecha: fechas.sumarDias(hoy, 1), descripcion: 'Audiencia', cumplido: false }, { id: 'p2', fecha: fechas.sumarDias(hoy, -2), descripcion: 'Contestar', cumplido: false }, { id: 'p3', fecha: hoy, descripcion: 'Hecho', cumplido: true }] });
  const l = J.plazos(db, hoy);
  assert.deepEqual(l.map((x) => x.plazo.id), ['p2', 'p1']);
  assert.equal(l[0].dias, -2);
  const a = J.alertas(db, hoy);
  assert.equal(a.length, 2);
  assert.ok(a.every((x) => x.modulo === 'legal' && x.nivel === 'alta'));
  assert.match(a[0].texto, /^Vencido/);
});

test('permisos: Legales escribe expedientes y el buzón; las demás áreas no los ven', () => {
  assert.equal(modelo.puedeEscribir('legales', 'expedientes'), true);
  assert.equal(modelo.puedeEscribir('legales', 'notificacionesLegales'), true);
  assert.equal(modelo.puedeEscribir('legales', 'afiliados'), false, 'Legales mira el legajo, no lo modifica');
  ['comercial', 'contable', 'prestaciones', 'rrhh', 'medico'].forEach((r) => {
    assert.equal(modelo.puede(r, 'legal'), false, r);
    assert.equal(modelo.filtrar(base(), r).expedientes, undefined, r);
  });
  assert.ok(Array.isArray(modelo.filtrar(base(), 'admin').expedientes));
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-legales-'));
const SECRETO = 'buzon-de-prueba-123';
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_LEGALES_BUZON_SECRETO: SECRETO });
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
const ops = (cookie, lista) => pedir(cookie, '/api/ops', { json: { ops: lista } });

test('servidor: buzón por webhook, alerta y bloqueo del afiliado, y lo que ve cada rol', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol, nombre] of [['com', 'comercial', 'Comercial'], ['leg', 'legales', 'Dra. Legales']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, email: `${u}@example.com` } })).status, 200);
  }
  const com = await ingresar('com', 'clave-com-12345');
  const leg = await ingresar('leg', 'clave-leg-12345');
  const b = base();
  assert.equal((await ops(admin, [].concat(b.planes.map((rec) => ({ op: 'insert', col: 'planes', rec })), b.afiliados.map((rec) => ({ op: 'insert', col: 'afiliados', rec })), [{ op: 'insert', col: 'prestadores', rec: b.prestadores[0] }]))).status, 200);

  // 1. Webhook del buzón (formato Postmark): sin clave no entra
  const correo = { MessageID: 'msg-001', From: 'notificaciones@pjn.gov.ar', Subject: 'Cédula electrónica · amparo', TextBody: 'Se notifica la acción de amparo iniciada por Laura Fernández, DNI 37138263, contra la empresa. Plazo de 5 días para el informe.', Attachments: [{ Name: 'cedula.pdf', ContentType: 'application/pdf', Content: Buffer.from('%PDF-1.4 cédula de prueba').toString('base64') }] };
  const sinClave = await fetch(`${BASE}/api/legales/buzon`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(correo) });
  assert.equal(sinClave.status, 401);
  const r = await fetch(`${BASE}/api/legales/buzon`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRETO}` }, body: JSON.stringify(correo) });
  assert.equal(r.status, 200);
  const res = await r.json();
  assert.equal(res.afiliado, true);
  assert.equal(res.tipo, 'amparo');
  const n = _db().notificacionesLegales.find((x) => x.id === res.id);
  assert.equal(n.origen, 'cedula');
  assert.equal(n.afiliadoId, 'af1');
  assert.equal(n.plazoRespuesta, fechas.sumarDias(hoy, 5));
  assert.equal(n.adjuntos.length, 1);
  const doc = _db().documentos.find((d) => d.id === n.adjuntos[0]);
  assert.equal(doc.entidad, 'notificacionLegal');
  assert.match(doc.sha256, /^[0-9a-f]{64}$/);
  // El reenvío del mismo correo no duplica
  const dup = await (await fetch(`${BASE}/api/legales/buzon?clave=${SECRETO}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(correo) })).json();
  assert.equal(dup.duplicado, true);
  assert.equal(_db().notificacionesLegales.length, 1);

  // 2. Comercial ve la alerta en el afiliado, sin los detalles ni los expedientes
  const vc = (await pedir(com, '/api/datos')).data;
  assert.equal(vc.expedientes, undefined);
  assert.equal(vc.notificacionesLegales, undefined);
  assert.deepEqual(vc.afiliados.find((a) => a.id === 'af1').estadoLegal, { nivel: 'alerta', motivo: 'Caso en curso en el área de Legales' });
  assert.equal(vc.afiliados.find((a) => a.id === 'af2').estadoLegal, undefined);
  // Con alerta todavía se puede operar
  assert.equal((await ops(com, [{ op: 'update', col: 'afiliados', id: 'af2', patch: { telefono: '11 4000-0000' } }])).status, 200);

  // 3. Legales abre el expediente con la medida cautelar → bloqueo
  const e = J.expedienteDesde(Object.assign({}, n, { tipo: 'amparo' }), { nuevoId: nid, usuario: 'Dra. Legales', hoy });
  assert.equal((await ops(leg, [{ op: 'insert', col: 'expedientes', rec: e }, { op: 'update', col: 'notificacionesLegales', id: n.id, patch: { estado: 'vinculada', expedienteId: e.id } }])).status, 200);
  assert.ok([400, 403].includes((await ops(com, [{ op: 'insert', col: 'expedientes', rec: Object.assign({}, e, { id: 'exp_x' }) }])).status), 'Comercial no carga expedientes');
  assert.ok(!_db().expedientes.some((x) => x.id === 'exp_x'));
  assert.equal((await pedir(com, '/api/datos')).data.afiliados.find((a) => a.id === 'af1').estadoLegal.nivel, 'bloqueo');

  // 4. Con la medida vigente, Comercial no puede dar de baja, suspender ni cambiar el plan
  for (const patch of [{ estado: 'baja', baja: hoy, motivoBaja: 'Voluntaria' }, { estado: 'suspendido' }, { planId: 'pl2' }]) {
    const x = await ops(com, [{ op: 'update', col: 'afiliados', id: 'af1', patch }]);
    assert.equal(x.status, 400, JSON.stringify(patch));
    assert.match(x.data.error, /Medida cautelar vigente/);
  }
  assert.equal(_db().afiliados.find((a) => a.id === 'af1').estado, 'activo');
  // Otros datos sí, y el estado derivado nunca se guarda
  assert.equal((await ops(com, [{ op: 'update', col: 'afiliados', id: 'af1', patch: { telefono: '11 5555-0000', estadoLegal: { nivel: 'ninguno' } } }])).status, 200);
  assert.equal(_db().afiliados.find((a) => a.id === 'af1').estadoLegal, undefined);
  // Dirección (admin) tiene el módulo de Legales: puede, por ejemplo, ejecutar una baja que ordena el juzgado
  assert.equal((await ops(admin, [{ op: 'update', col: 'afiliados', id: 'af1', patch: { planId: 'pl2' } }])).status, 200);

  // 5. Al cerrar el expediente, se libera
  assert.equal((await ops(leg, [{ op: 'update', col: 'expedientes', id: e.id, patch: { estado: 'Cerrado' } }])).status, 200);
  assert.equal((await pedir(com, '/api/datos')).data.afiliados.find((a) => a.id === 'af1').estadoLegal, undefined);
  assert.equal((await ops(com, [{ op: 'update', col: 'afiliados', id: 'af1', patch: { estado: 'suspendido' } }])).status, 200);

  // El registro de actividad ya muestra lo último que pasó, aunque se pida enseguida
  const act = await pedir(admin, '/api/actividad?limite=2');
  assert.equal(act.status, 200);
  assert.deepEqual([act.data.actividad[0].usuario, act.data.actividad[0].accion, act.data.actividad[0].id], ['com', 'modificación', 'af1']);
});
