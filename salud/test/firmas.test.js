/* Pruebas de la Dirección médica: documento canónico y hash, estado de pago, y el
   circuito completo en el servidor con usuarios reales (Prestaciones envía, el
   Director médico firma con su PIN, Finanzas paga solo lo firmado) e intentos
   de saltear la firma. Ejecutar desde la carpeta salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const F = require('../js/core/firmas.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
const periodo = hoy.slice(0, 7);
function base() {
  const db = modelo.baseVacia();
  db.prestadores.push({ id: 'pr1', nombreFantasia: 'Clínica Norte', cuit: '30-11111111-1' });
  db.listasValores.push({ id: 'lv1', prestadorId: 'pr1', grupo: 'Ambulatorio', version: 1, estado: 'aprobada', vigenciaDesde: '2025-01-01', vigenciaHasta: null, items: [{ codigo: '420101', descripcion: 'Consulta', valor: 10000, ambito: 'Ambulatorio', tipo: 'Consulta', requiereAutorizacion: false }] });
  db.liquidaciones.push({ id: 'lq1', prestadorId: 'pr1', periodo, tipo: 'Ambulatorio', estado: 'En revisión', factura: { tipo: 'Factura B', puntoVenta: '0001', numero: '00001234', fecha: hoy, importe: 24000 }, lineas: [{ fecha: hoy, afiliado: 'AF-010101', codigo: '420101', descripcion: 'Consulta', cantidad: 1, importe: 12000 }, { fecha: hoy, afiliado: 'AF-020202', codigo: '420101', descripcion: 'Consulta', cantidad: 1, importe: 12000 }] });
  db.proveedores.push({ id: 'pv1', nombre: 'Droguería Central', cuit: '30-22222222-2' });
  db.gastos.push({ id: 'g1', proveedorId: 'pv1', nombre: 'Droguería Central', tipoComprobante: 'Factura A', puntoVenta: '0003', numero: '00000077', fecha: hoy, periodo, vencimiento: hoy, categoriaId: 'medicamentos', neto: 100000, iva: 21000, percepciones: 0, total: 121000 });
  return db;
}

/* ---------- Núcleo ---------- */
test('documento canónico: mismo contenido → mismo hash; cualquier cambio → otro hash', () => {
  const db = base();
  assert.equal(F.canonico({ b: 1, a: [2, { d: 3, c: 4 }] }), F.canonico({ a: [2, { c: 4, d: 3 }], b: 1 }));
  const d1 = F.documentoLiquidacion(db, db.liquidaciones[0]);
  assert.equal(d1.totales.aLiquidar, 20000, 'valoriza con el convenio: 2 consultas a $ 10.000');
  assert.equal(d1.totales.debitos, 4000);
  const h1 = F.hashDe(d1);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(F.hashDe(F.documentoLiquidacion(db, db.liquidaciones[0])), h1);
  db.listasValores[0].items[0].valor = 11000; // cambia el valor de convenio
  assert.notEqual(F.hashDe(F.documentoLiquidacion(db, db.liquidaciones[0])), h1);
});

test('estado de pago: requiere firma según la categoría; sin firma no se paga', () => {
  const db = base();
  assert.equal(F.requiereFirma(db, db.gastos[0]), true, 'medicamentos requiere firma');
  assert.equal(F.requiereFirma(db, Object.assign({}, db.gastos[0], { categoriaId: 'libreria' })), false);
  const e = F.estadoPago(db, db.gastos[0]);
  assert.equal(e.habilitado, false);
  assert.equal(e.estado, 'sin_enviar');
  // Firmada → habilitada; si después cambia el importe → invalidada
  const doc = F.documentoCompra(db, db.gastos[0]);
  db.firmas.push({ id: 'f1', tipo: 'compra', refId: 'g1', estado: 'firmada', documento: doc, hash: F.hashDe(doc), enviadoEn: new Date().toISOString(), firma: { firmadoEn: new Date().toISOString() } });
  assert.equal(F.estadoPago(db, db.gastos[0]).habilitado, true);
  db.gastos[0].total = 999999;
  const e2 = F.estadoPago(db, db.gastos[0]);
  assert.equal(e2.habilitado, false);
  assert.equal(e2.estado, 'invalidada');
});

test('permisos: firma solo el rol Dirección médica; las firmas las escribe solo el servidor', () => {
  assert.equal(modelo.firmaMedica('medico'), true);
  ['admin', 'contable', 'prestaciones', 'liquidacion', 'autorizaciones', 'internaciones', 'comercial', 'rrhh', 'consulta'].forEach((r) => assert.equal(modelo.firmaMedica(r), false, r));
  ['admin', 'medico', 'contable', 'prestaciones', 'liquidacion'].forEach((r) => assert.equal(modelo.puedeEscribir(r, 'firmas'), false));
  assert.equal(modelo.puedeEscribir('medico', 'liquidaciones'), false, 'el médico no modifica lo que firma');
  const db = base();
  db.firmas.push({ id: 'a', tipo: 'liquidacion' }, { id: 'b', tipo: 'compra' });
  assert.deepEqual(modelo.filtrar(db, 'liquidacion').firmas.map((f) => f.id), ['a'], 'Liquidación de facturas ve las firmas de sus liquidaciones');
  ['prestaciones', 'autorizaciones', 'internaciones'].forEach((r) => assert.deepEqual(modelo.filtrar(db, r).firmas || [], [], `${r} no ve firmas`));
  assert.deepEqual(modelo.filtrar(db, 'medico').firmas.map((f) => f.id), ['a', 'b']);
  assert.equal(modelo.filtrar(db, 'rrhh').firmas, undefined);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-firmas-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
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
const pago = (gastoId, importe, id) => ({ op: 'insert', col: 'movimientos', rec: { id, tipo: 'egreso', fecha: hoy, cuentaId: 'c1', importe, gastoId, categoriaId: 'prestaciones', concepto: 'Pago' } });

test('circuito completo: enviar desde la liquidación, firmar con PIN, pagar solo lo firmado', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol, nombre] of [['pres', 'liquidacion', 'Liquidación de facturas'], ['conv', 'prestaciones', 'Prestadores y convenios'], ['cont', 'contable', 'Contabilidad'], ['med', 'medico', 'Dra. Ana Torres']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, email: `${u}@example.com` } })).status, 200);
  }
  const pres = await ingresar('pres', 'clave-pres-12345');
  const conv = await ingresar('conv', 'clave-conv-12345');
  const cont = await ingresar('cont', 'clave-cont-12345');
  const med = await ingresar('med', 'clave-med-12345');
  const b = base();
  assert.equal((await ops(admin, [
    { op: 'insert', col: 'prestadores', rec: b.prestadores[0] }, { op: 'insert', col: 'listasValores', rec: b.listasValores[0] },
    { op: 'insert', col: 'liquidaciones', rec: b.liquidaciones[0] }, { op: 'insert', col: 'proveedores', rec: b.proveedores[0] }, { op: 'insert', col: 'gastos', rec: b.gastos[0] }
  ])).status, 200);

  // La aprobación directa ya no existe: se aprueba con la firma
  assert.equal((await pedir(pres, '/api/prestacional/aprobar-liquidacion', { json: { id: 'lq1' } })).status, 409);
  assert.equal((await ops(pres, [{ op: 'update', col: 'liquidaciones', id: 'lq1', patch: { estado: 'Aprobada' } }])).status, 400, 'no se puede marcar aprobada a mano');

  // 1. Liquidación de facturas la envía a firmar desde la liquidación
  assert.equal((await pedir(cont, '/api/firmas/enviar', { json: { tipo: 'liquidacion', refId: 'lq1' } })).status, 403, 'Contabilidad no envía liquidaciones');
  const env = await pedir(pres, '/api/firmas/enviar', { json: { tipo: 'liquidacion', refId: 'lq1', mensaje: 'Revisar los débitos por valor superior al convenio.' } });
  assert.equal(env.status, 201);
  const fid = env.data.firma.id;
  assert.equal(_db().liquidaciones[0].estado, 'En firma');
  assert.equal((await ops(pres, [{ op: 'update', col: 'liquidaciones', id: 'lq1', patch: { observaciones: 'x' } }])).status, 400, 'en firma no se modifica');

  // 2. Solo el Director médico firma, con su clave y su PIN
  assert.equal((await pedir(admin, `/api/firmas/${fid}/firmar`, { json: { pin: '123456' } })).status, 403, 'Dirección no firma por el médico');
  assert.equal((await pedir(pres, `/api/firmas/${fid}/firmar`, { json: { pin: '123456' } })).status, 403);
  assert.match((await pedir(med, `/api/firmas/${fid}/firmar`, { json: { pin: '123456' } })).data.error, /creaste tu firma/);
  const clave = await pedir(med, '/api/firmas/clave', { json: { pin: '482915', matricula: 'MN 112233' } });
  assert.equal(clave.status, 200);
  assert.ok(!fs.readFileSync(path.join(DATA, 'firmas', 'claves.json'), 'utf8').includes('PRIVATE KEY'), 'la clave privada se guarda cifrada');
  assert.equal((await pedir(med, `/api/firmas/${fid}/firmar`, { json: { pin: '000000' } })).status, 400, 'PIN incorrecto');
  const firmado = await pedir(med, `/api/firmas/${fid}/firmar`, { json: { pin: '482915' } });
  assert.equal(firmado.status, 200);
  const liq = _db().liquidaciones[0];
  assert.equal(liq.estado, 'Aprobada', 'la firma aprueba la liquidación');
  const gl = _db().gastos.find((g) => g.id === liq.gastoId);
  assert.equal(gl.total, 20000);
  assert.equal(gl.firmaId, fid);

  // La firma se verifica con criptografía estándar, sin el sistema
  const f = _db().firmas.find((x) => x.id === fid);
  assert.ok(crypto.verify(null, Buffer.from(f.firma.texto), crypto.createPublicKey(f.firma.publicaPem), Buffer.from(f.firma.valor, 'base64')));
  assert.ok(f.firma.texto.includes(f.hash));
  const ver = await pedir(med, `/api/firmas/${fid}/verificar`);
  assert.deepEqual([ver.data.firmaValida, ver.data.coincideConLoActual, ver.data.documentoIntegro], [true, true, true]);

  // 3. Finanzas paga lo firmado; una copia de la factura no se puede pagar
  assert.equal((await ops(cont, [pago(gl.id, 20000, 'm1')])).status, 200);
  assert.equal((await ops(cont, [{ op: 'insert', col: 'gastos', rec: Object.assign({}, gl, { id: 'g-copia' }) }])).status, 200);
  assert.match((await ops(cont, [pago('g-copia', 20000, 'm2')])).data.error, /firma/i, 'una factura duplicada no hereda la firma');

  // 4. Compra de medicamentos: bloqueada hasta la firma; observada vuelve a Finanzas
  const sinFirma = await ops(cont, [pago('g1', 50000, 'm3')]);
  assert.equal(sinFirma.status, 400);
  assert.match(sinFirma.data.error, /Falta la firma/);
  const envC = await pedir(cont, '/api/firmas/enviar', { json: { tipo: 'compra', refId: 'g1' } });
  assert.equal(envC.status, 201);
  assert.equal((await pedir(med, `/api/firmas/${envC.data.firma.id}/observar`, { json: { texto: 'Falta el remito firmado por farmacia.' } })).status, 200);
  assert.match((await ops(cont, [pago('g1', 50000, 'm4')])).data.error, /observó/);
  const envC2 = await pedir(cont, '/api/firmas/enviar', { json: { tipo: 'compra', refId: 'g1', mensaje: 'Se adjuntó el remito.' } });
  assert.equal((await pedir(med, `/api/firmas/${envC2.data.firma.id}/firmar`, { json: { pin: '482915' } })).status, 200);
  assert.equal((await ops(cont, [pago('g1', 50000, 'm5')])).status, 200, 'firmada: se paga');

  // 5. Si alguien cambia la compra después de la firma, se invalida y se vuelve a bloquear
  await ops(cont, [{ op: 'update', col: 'gastos', id: 'g1', patch: { total: 150000, neto: 129000 } }]);
  const inval = await ops(cont, [pago('g1', 71000, 'm6')]);
  assert.equal(inval.status, 400);
  assert.match(inval.data.error, /invalidada/);
  assert.equal((await pedir(med, `/api/firmas/${envC2.data.firma.id}/verificar`)).data.coincideConLoActual, false);

  // 6. Si el documento cambia entre el envío y la firma, no se firma
  await ops(admin, [{ op: 'insert', col: 'liquidaciones', rec: Object.assign({}, b.liquidaciones[0], { id: 'lq2', estado: 'En revisión', factura: Object.assign({}, b.liquidaciones[0].factura, { numero: '00009999' }) }) }]);
  const env2 = await pedir(pres, '/api/firmas/enviar', { json: { tipo: 'liquidacion', refId: 'lq2' } });
  const nuevoValor = [{ op: 'update', col: 'listasValores', id: 'lv1', patch: { items: [Object.assign({}, b.listasValores[0].items[0], { valor: 12000 })] } }];
  assert.equal((await ops(pres, nuevoValor)).status, 400, 'Liquidación de facturas no edita valores de convenio');
  assert.equal((await ops(conv, nuevoValor)).status, 200, 'los valores los cambia Prestadores y convenios');
  const cambio = await pedir(med, `/api/firmas/${env2.data.firma.id}/firmar`, { json: { pin: '482915' } });
  assert.equal(cambio.status, 409);
  assert.match(cambio.data.error, /cambió/);
  // Quien la envió la retira y vuelve a En revisión
  assert.equal((await pedir(pres, `/api/firmas/${env2.data.firma.id}/anular`, { json: {} })).status, 200);
  assert.equal(_db().liquidaciones.find((q) => q.id === 'lq2').estado, 'En revisión');
});
