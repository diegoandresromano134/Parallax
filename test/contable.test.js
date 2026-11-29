/* ==========================================================================
   PARALLAX · Pruebas del núcleo contable
   Verifican que los números cierren: IVA, reserva de impuestos, caja chica,
   asientos balanceados y balance general.
   ========================================================================== */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const K = require('../assets/js/core/contable.js');
const { zip } = require('../assets/js/core/zip.js');
const { r2 } = K.util;

let n = 0;
const uid = (p) => `${p}_${++n}`;
const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) <= 0.02, `${msg || ''} esperado ${b}, obtenido ${a}`);

function base() {
  const cuentasFin = K.cuentasIniciales('2026-01-01');
  cuentasFin.find((c) => c.id === 'cf_banco').saldoInicial = 1000000;
  cuentasFin.find((c) => c.id === 'cf_caja').saldoInicial = 50000;
  const snapshot = {
    locatario: { id: 'l1', nombreComercial: 'Cliente Uno', razonSocial: 'Cliente Uno SA', cuit: '30-71111111-5', condicionIva: 'Responsable Inscripto' },
    lineas: [
      { tipo: 'abono', referencia: 'C-1', neto: 100000, cuenta: '4.1.01', categoriaNombre: 'Abono de Membresía' },
      { tipo: 'abono', referencia: 'C-2', neto: 50000, cuenta: '4.1.01', categoriaNombre: 'Abono de Membresía' },
      { tipo: 'consumo', referencia: 'RES', neto: 10000, cuenta: '4.1.04', categoriaNombre: 'Papelería' }
    ],
    totales: { subtotal: 160000, iva: 33600, total: 193600, alicuota: 21 }
  };
  return {
    config: { ivaAlicuota: 21, prestador: { nombre: 'Cowork', condicionIva: 'Responsable Inscripto', cuit: '30999999990' } },
    locatarios: [{ id: 'l1', nombreComercial: 'Cliente Uno', cuit: '30-71111111-5' }],
    contratos: [{ id: 'k1', numero: 'C-1', locatarioId: 'l1' }, { id: 'k2', numero: 'C-2', locatarioId: 'l1' }],
    cuentasFin, movimientos: [], gastos: [], rendiciones: [], reservasImpuestos: [], facturas: [],
    resumenes: [{ id: 'r1', numero: 'RG-202603-0001', estado: 'emitido', emitidoEn: '2026-03-05T10:00:00', total: 193600, locatarioId: 'l1', snapshot }],
    pagos: [{ id: 'p1', locatarioId: 'l1', resumenId: 'r1', fecha: '2026-03-20', importe: 193600, medio: 'Transferencia bancaria', estado: 'confirmado' }]
  };
}

test('gasto: solo la Factura A con CUIT da crédito fiscal; el resto lleva el IVA al costo', () => {
  const a = K.desglosarGasto({ tipo: 'A', total: 121000, alicuota: 21, cuitProveedor: '30-71234567-1' });
  assert.deepEqual([a.neto, a.iva, a.computaIva], [100000, 21000, true]);
  const sinCuit = K.desglosarGasto({ tipo: 'A', total: 121000, alicuota: 21, cuitProveedor: '' });
  assert.equal(sinCuit.computaIva, false);
  assert.match(sinCuit.aviso, /CUIT/);
  const ticket = K.desglosarGasto({ tipo: 'ticket', total: 12100, alicuota: 21 });
  assert.deepEqual([ticket.neto, ticket.iva, ticket.computaIva], [12100, 0, false]);
  const conPercepcion = K.desglosarGasto({ tipo: 'A', total: 130000, alicuota: 21, otros: 3000, cuitProveedor: '30-71234567-1' });
  assert.deepEqual([conPercepcion.neto, conPercepcion.iva, conPercepcion.otros], [Math.round(127000 / 1.21 * 100) / 100, r2(127000 - 127000 / 1.21), 3000]);
  assert.equal(r2(conPercepcion.neto + conPercepcion.iva + conPercepcion.otros), 130000);
  const monotributo = K.desglosarGasto({ tipo: 'A', total: 121000, alicuota: 21, cuitProveedor: '30-71234567-1', emisorRI: false });
  assert.equal(monotributo.computaIva, false);
});

test('reserva: de un cobro se separan el IVA y los impuestos, y se reparten por contrato', () => {
  const db = base();
  const r = K.reservaDePago(db, db.pagos[0]);
  cerca(r.iva, 33600, 'IVA');
  cerca(r.neto, 160000, 'neto');
  const iibb = r.lineas.find((l) => l.nombre === 'Ingresos Brutos');
  cerca(iibb.importe, 4800, 'IIBB 3% del neto');
  cerca(r.aSeparar, 38400, 'total a separar');
  cerca(r.libre, 193600 - 38400, 'libre');
  // contratos: C-1 = 100000/150000 del cobro, C-2 = 50000/150000
  const c1 = r.porContrato.find((x) => x.contrato === 'C-1'), c2 = r.porContrato.find((x) => x.contrato === 'C-2');
  cerca(c1.importe, 193600 * (2 / 3), 'C-1 cobrado');
  cerca(c1.aSeparar, 38400 * (2 / 3), 'C-1 a separar');
  cerca(c1.importe + c2.importe, 193600, 'suma de contratos');
  cerca(c1.aSeparar + c2.aSeparar, r.aSeparar, 'suma a separar');
  // pago parcial: proporcional
  const mitad = K.reservaDePago(db, Object.assign({}, db.pagos[0], { importe: 96800 }));
  cerca(mitad.aSeparar, 19200, 'mitad');
});

test('reserva: sin resumen se asume que el cobro incluye IVA; un monotributista no separa IVA', () => {
  const db = base();
  const suelto = K.reservaDePago(db, { id: 'x', importe: 121000 });
  cerca(suelto.iva, 21000, 'IVA incluido');
  db.config.prestador.condicionIva = 'Monotributo';
  const mono = K.reservaDePago(db, db.pagos[0]);
  assert.equal(mono.iva, 0);
  assert.ok(!mono.lineas.some((l) => l.tipo === 'iva'));
});

test('transferir la reserva: movimientos entre cuentas y registro fijo', () => {
  const db = base();
  assert.equal(K.reservasDe(db)[0].estado, 'pendiente');
  const pend = K.pendientesPorCuenta(db);
  assert.equal(pend.length, 1);
  cerca(pend[0].importe, 38400);
  assert.equal(pend[0].destinoId, 'cf_imp');
  const plan = K.planTransferenciaReservas(db, null, { fecha: '2026-03-21', uid });
  assert.equal(plan.movimientos.length, 2);
  cerca(plan.total, 38400);
  const [sale, entra] = plan.movimientos;
  assert.deepEqual([sale.cuentaId, sale.tipo, entra.cuentaId, entra.tipo], ['cf_banco', 'egreso', 'cf_imp', 'ingreso']);
  assert.equal(sale.transferId, entra.transferId);
  const antesBanco = K.saldoCuenta(db, 'cf_banco');
  db.movimientos.push(...plan.movimientos); db.reservasImpuestos.push(...plan.reservas);
  cerca(K.saldoCuenta(db, 'cf_imp'), 38400, 'la cuenta de impuestos recibe la reserva');
  cerca(K.saldoCuenta(db, 'cf_banco'), antesBanco - 38400, 'sale de la cuenta operativa');
  assert.equal(K.reservasDe(db)[0].estado, 'transferida');
  assert.equal(K.pendientesPorCuenta(db).length, 0);
  // cambiar las reglas después no altera lo ya transferido
  db.config.contable = { reservas: [{ id: 'rs_iva', nombre: 'IVA', tipo: 'iva', base: 'iva', porcentaje: 50, cuentaId: 'cf_imp', activa: true }] };
  cerca(K.reservasDe(db)[0].aSeparar, 38400, 'queda fijo');
  // y no se puede transferir dos veces
  assert.equal(K.planTransferenciaReservas(db, null, { uid }).movimientos.length, 0);
});

test('reserva dividida en dos cuentas de destino', () => {
  const db = base();
  db.cuentasFin.push({ id: 'cf_iibb', nombre: 'Cuenta Ingresos Brutos', tipo: 'impuestos', codigo: '1.1.04', saldoInicial: 0, fechaSaldo: '2026-01-01', activa: true });
  db.config.contable = { reservas: K.defaultContable().reservas.map((r) => (r.id === 'rs_iibb' ? Object.assign({}, r, { cuentaId: 'cf_iibb' }) : r)) };
  const pend = K.pendientesPorCuenta(db);
  assert.equal(pend.length, 2);
  cerca(pend.find((p) => p.destinoId === 'cf_imp').importe, 33600, 'IVA a la cuenta de impuestos');
  cerca(pend.find((p) => p.destinoId === 'cf_iibb').importe, 4800, 'IIBB a su cuenta');
  const plan = K.planTransferenciaReservas(db, null, { uid });
  assert.equal(plan.movimientos.length, 4);
  db.movimientos.push(...plan.movimientos); db.reservasImpuestos.push(...plan.reservas);
  cerca(K.saldoCuenta(db, 'cf_iibb'), 4800);
  cerca(K.saldoCuenta(db, 'cf_imp'), 33600);
  const porContrato = K.reservaPorContrato(db);
  cerca(porContrato.reduce((a, x) => a + x.transferido, 0), 38400, 'todo transferido, por contrato');
});

test('caja chica: cierre semanal con diferencia de arqueo y reposición del fondo', () => {
  const db = base();
  db.config.contable = { fondoCajaChica: 50000 };
  const g = (id, fecha, total) => ({ id, fecha, proveedor: id, tipoComprobante: 'ticket', total, neto: total, iva: 0, rubro: 'insumos', cuentaId: 'cf_caja', computaIva: false });
  db.gastos.push(g('g1', '2026-03-17', 3000), g('g2', '2026-03-18', 5000)); // martes y miércoles
  const sem = K.semanaDe('2026-03-18', 1);
  assert.deepEqual(sem, { desde: '2026-03-16', hasta: '2026-03-22' });
  const res = K.cajaResumen(db, 'cf_caja', sem.desde, sem.hasta);
  assert.deepEqual([res.saldoInicial, res.egresos, res.saldoFinal], [50000, 8000, 42000]);
  const plan = K.planCierreCaja(db, { cuentaId: 'cf_caja', desde: sem.desde, hasta: sem.hasta, conteo: 41500, uid });
  assert.equal(plan.rendicion.diferencia, -500);
  assert.equal(plan.rendicion.reposicion, 8500);
  db.movimientos.push(...plan.movimientos); db.rendiciones.push(plan.rendicion);
  assert.equal(K.saldoCuenta(db, 'cf_caja'), 50000, 'la caja vuelve al fondo fijo');
  // la semana siguiente arranca con el fondo completo
  const sig = K.cajaResumen(db, 'cf_caja', '2026-03-23', '2026-03-29');
  assert.equal(sig.saldoInicial, 50000);
  // un sobrante también se asienta
  const plan2 = K.planCierreCaja(db, { cuentaId: 'cf_caja', desde: '2026-03-23', hasta: '2026-03-29', conteo: 50200, uid });
  assert.equal(plan2.rendicion.diferencia, 200);
  assert.equal(plan2.rendicion.reposicion, 0);
});

function dbCompleta() {
  const db = base();
  const g = (id, fecha, tipo, total, extra = {}) => Object.assign({ id, fecha, proveedor: id, tipoComprobante: tipo, rubro: 'servicios', cuentaId: 'cf_banco' }, K.desglosarGasto({ tipo, total, alicuota: 21, cuitProveedor: '30-71234567-1' }), extra);
  db.gastos.push(g('alquiler', '2026-03-02', 'A', 121000, { rubro: 'alquiler' }), g('cafe', '2026-03-10', 'ticket', 12100, { rubro: 'cafeteria', cuentaId: 'cf_caja' }), g('libreria', '2026-04-08', 'A', 60500, { rubro: 'insumos', cuentaId: 'cf_caja' }));
  db.movimientos.push(
    { id: 'm1', fecha: '2026-02-01', cuentaId: 'cf_banco', tipo: 'ingreso', importe: 200000, concepto: 'Aporte del socio', origen: 'aporte' },
    { id: 'm2', fecha: '2026-04-10', cuentaId: 'cf_banco', tipo: 'egreso', importe: 50000, concepto: 'Retiro del socio', origen: 'retiro' },
    { id: 'm3', fecha: '2026-04-20', cuentaId: 'cf_banco', tipo: 'egreso', importe: 5000, concepto: 'Pago de IVA', origen: 'impuesto', rubro: 'iva' },
    { id: 'm4', fecha: '2026-04-21', cuentaId: 'cf_banco', tipo: 'egreso', importe: 1800, concepto: 'Mantenimiento de cuenta', origen: 'comision' },
    { id: 'm5', fecha: '2026-04-22', cuentaId: 'cf_banco', tipo: 'ingreso', importe: 900, concepto: 'Intereses ganados', origen: 'manual' }
  );
  const plan = K.planTransferenciaReservas(db, null, { fecha: '2026-03-21', uid });
  db.movimientos.push(...plan.movimientos); db.reservasImpuestos.push(...plan.reservas);
  return db;
}

test('libro diario: todos los asientos balancean y el balance cuadra', () => {
  const db = dbCompleta();
  const as = K.asientos(db);
  assert.ok(as.length >= 10);
  as.forEach((a) => {
    const d = r2(a.lineas.reduce((x, l) => x + l.debe, 0)), h = r2(a.lineas.reduce((x, l) => x + l.haber, 0));
    assert.equal(d, h, `asiento ${a.n} (${a.glosa}) desbalanceado: ${d} vs ${h}`);
  });
  const ss = K.sumasYSaldos(db);
  assert.equal(ss.totalDebe, ss.totalHaber);
  const b = K.balance(db, '2026-12-31');
  assert.ok(b.cuadra, `activo ${b.totalActivo} vs pasivo+PN ${b.totalPasivo + b.totalPatrimonio}`);
  // el efectivo del balance es la suma de los saldos de las cuentas de tesorería
  const tes = K.saldos(db, '2026-12-31').reduce((x, c) => x + c.saldo, 0);
  const efectivoBalance = b.activo.filter((x) => x.cuenta.startsWith('1.1.')).reduce((x, c) => x + c.saldo, 0);
  cerca(efectivoBalance, tes, 'tesorería = balance');
});

test('estado de resultados y balance: los números coinciden con lo cargado', () => {
  const db = dbCompleta();
  const er = K.estadoResultados(db, { desde: '2026-01-01', hasta: '2026-12-31' });
  cerca(er.totalIngresos, 160000 + 900, 'ingresos: ventas netas + intereses');
  // gastos: alquiler neto 100000 + café 12100 (sin crédito) + librería neto 50000 + IIBB devengado 4800 + comisión 1800
  cerca(er.totalGastos, 100000 + 12100 + 50000 + 4800 + 1800, 'gastos');
  cerca(er.resultado, er.totalIngresos - er.totalGastos);
  const b = K.balance(db, '2026-12-31');
  cerca(b.resultadoEjercicio, er.resultado, 'resultado del balance = estado de resultados');
  const ivaDebito = b.pasivo.find((x) => x.cuenta === '2.1.01');
  cerca(ivaDebito.saldo, 33600 - 5000, 'IVA débito menos el pago');
  const credito = b.activo.find((x) => x.cuenta === '1.2.02');
  cerca(credito.saldo, 21000 + 10500, 'crédito fiscal de las dos facturas A');
  assert.equal(b.activo.find((x) => x.cuenta === '1.2.01'), undefined, 'deudores: todo cobrado, la cuenta queda en cero');
  // el balance anterior al cierre del ejercicio no incluye lo posterior
  assert.ok(K.balance(db, '2026-03-31').cuadra);
});

test('posición de IVA mes a mes con saldo a favor que se arrastra', () => {
  const db = dbCompleta();
  const p = K.posicionIva(db, 2026);
  const mar = p.find((x) => x.periodo === '2026-03'), abr = p.find((x) => x.periodo === '2026-04'), may = p.find((x) => x.periodo === '2026-05');
  cerca(mar.debito, 33600); cerca(mar.credito, 21000); cerca(mar.aPagar, 12600);
  cerca(abr.credito, 10500); cerca(abr.aPagar, 0); cerca(abr.saldoFavor, 10500 - 0 + 0 - 0, 'abril: sin ventas, crédito a favor');
  cerca(abr.pagadoEnElMes, 5000);
  cerca(may.saldoFavorAnterior, abr.saldoFavor, 'se arrastra');
});

test('libros de IVA: ventas con su factura, compras solo con crédito fiscal', () => {
  const db = dbCompleta();
  db.facturas.push({ id: 'f1', resumenId: 'r1', letra: 'A', puntoVenta: 1, numero: 42, cae: '7412345678901', estado: 'autorizada', creadoEn: '2026-03-06' });
  const v = K.ivaVentas(db);
  assert.equal(v.length, 1);
  assert.equal(v[0].comprobante, 'A 0001-00000042');
  assert.equal(v[0].facturado, true);
  cerca(v[0].iva, 33600);
  const c = K.ivaCompras(db);
  assert.equal(c.length, 2); // el ticket no entra
  cerca(c.reduce((x, y) => x + y.iva, 0), 31500);
});

test('lista de control previa al cierre', () => {
  const db = dbCompleta();
  const items = K.preCierre(db, 2026, '2026-06-15');
  const por = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(por.balance.gravedad, 'ok');
  assert.equal(por.sinFactura.cantidad, 1); // el resumen no tiene factura ARCA
  assert.equal(por.sinAdj.cantidad, 2); // las dos facturas A no tienen archivo
  db.facturas.push({ id: 'f1', resumenId: 'r1', letra: 'A', puntoVenta: 1, numero: 1, cae: '1', estado: 'autorizada', creadoEn: '2026-03-06' });
  db.gastos.find((g) => g.id === 'alquiler').total = 999; // importes que no suman
  const items2 = Object.fromEntries(K.preCierre(db, 2026, '2026-06-15').map((i) => [i.id, i]));
  assert.equal(items2.sinFactura.cantidad, 0);
  assert.equal(items2.descuadre.cantidad, 1);
  assert.equal(items2.descuadre.gravedad, 'error');
});

test('estadísticas del año', () => {
  const db = dbCompleta();
  const e = K.estadisticas(db, 2026);
  assert.equal(e.serie.length, 12);
  cerca(e.serie[2].ingresos, 160000, 'marzo');
  cerca(e.serie[2].cobrado, 193600);
  assert.equal(e.clientes[0].cliente, 'Cliente Uno SA');
  assert.equal(e.diasCobro, 15);
  assert.ok(e.rubros.length >= 2);
  cerca(e.categorias.find((c) => c.categoria === 'Abono de Membresía').neto, 150000);
});

test('archivo .zip para el contador: válido y con acentos', () => {
  const bytes = zip([{ nombre: 'LEEME.txt', datos: 'Paquete del contador · ñandú ✓' }, { nombre: 'libros/iva-ventas.csv', datos: K.util.csv([['Fecha', 'Neto'], ['2026-03-05', K.util.num(160000)]]) }, { nombre: 'binario.bin', datos: Uint8Array.from([0, 1, 2, 250, 255]) }]);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plx-zip-')), 'p.zip');
  fs.writeFileSync(f, bytes);
  const py = 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print(sorted(z.namelist()));print(z.read("LEEME.txt").decode("utf-8"));print(list(z.read("binario.bin")))';
  const out = execFileSync('python3', ['-c', py, f]).toString();
  assert.match(out, /^None/);
  assert.match(out, /'libros\/iva-ventas.csv'/);
  assert.match(out, /Paquete del contador · ñandú ✓/);
  assert.match(out, /\[0, 1, 2, 250, 255\]/);
});

test('exportación CSV: separador punto y coma, coma decimal y escape de comillas', () => {
  const c = K.util.csv([['Concepto', 'Importe'], ['Café "premium"; con coma, ok', K.util.num(1234.5)]]);
  assert.ok(c.startsWith('﻿'));
  assert.match(c, /"Café ""premium""; con coma, ok";1234,50/);
});
