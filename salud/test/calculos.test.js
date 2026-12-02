/* Pruebas del motor de cálculos, permisos y herramientas del asistente.
   Ejecutar desde la carpeta salud:  npm test   (o  node --test test/) */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const modelo = require('../js/core/modelo.js');
const calc = require('../js/core/calculos.js');
const demo = require('../js/core/demo.js');
const agente = require('../server/agente.js');

function base() {
  const db = modelo.baseVacia();
  db.config.empresa.condicionIva = 'Responsable Inscripto';
  return db;
}

test('aportes, neto, contribuciones y costo de un recibo', () => {
  const r = calc.calcularHaberes({ bruto: 1000000 }, { jubilacion: 11, ley19032: 3, obraSocial: 3, sindicato: 2, contribuciones: 18, contribucionesOS: 6, art: 2.5 });
  assert.equal(r.aportes.total, 190000);
  assert.equal(r.neto, 810000);
  assert.equal(r.contribuciones.total, 265000);
  assert.equal(r.costoTotal, 1265000);
});

test('resultado, fijos/variables, margen y punto de equilibrio (sin IVA para RI)', () => {
  const db = base();
  db.ventas.push({ id: 'v1', periodo: '2026-05', fecha: '2026-05-01', categoriaId: 'cuotas', total: 1210000, iva: 210000, neto: 1000000 });
  db.gastos.push({ id: 'g1', periodo: '2026-05', fecha: '2026-05-03', categoriaId: 'alquileres', total: 300000, iva: 0, neto: 300000 });
  db.gastos.push({ id: 'g2', periodo: '2026-05', fecha: '2026-05-04', categoriaId: 'prestaciones', total: 726000, iva: 126000, neto: 600000 });
  const r = calc.resumenPeriodo(db, '2026-05');
  assert.equal(r.ingresos, 1000000);
  assert.equal(r.fijos, 300000);
  assert.equal(r.variables, 600000);
  assert.equal(r.resultado, 100000);
  assert.equal(r.margenContribucionPct, 40);
  assert.equal(r.puntoEquilibrio, 750000); // 300.000 / (1 − 0,6)
  assert.equal(r.siniestralidadPct, 60);
  // Monotributista: se toma el total (el IVA es costo)
  db.config.empresa.condicionIva = 'Monotributo';
  assert.equal(calc.resumenPeriodo(db, '2026-05').ingresos, 1210000);
});

test('la naturaleza del gasto puede forzarse a mano', () => {
  const db = base();
  db.gastos.push({ id: 'g1', periodo: '2026-05', fecha: '2026-05-03', categoriaId: 'alquileres', naturaleza: 'variable', total: 100, iva: 0 });
  assert.equal(calc.resumenPeriodo(db, '2026-05').variables, 100);
});

test('estado de un comprobante: pendiente, parcial, vencido y pagado', () => {
  const db = base();
  const g = { id: 'g1', fecha: '2026-05-01', vencimiento: '2026-05-10', total: 1000 };
  db.gastos.push(g);
  assert.equal(calc.estadoGasto(db, g, '2026-05-05').estado, 'pendiente');
  db.movimientos.push({ id: 'm1', tipo: 'egreso', gastoId: 'g1', importe: 400, fecha: '2026-05-06', cuentaId: 'c' });
  assert.equal(calc.estadoGasto(db, g, '2026-05-05').estado, 'parcial');
  const venc = calc.estadoGasto(db, g, '2026-05-20');
  assert.equal(venc.estado, 'vencido');
  assert.equal(venc.saldo, 600);
  assert.equal(venc.diasVencido, 10);
  db.movimientos.push({ id: 'm2', tipo: 'egreso', gastoId: 'g1', importe: 600, fecha: '2026-05-21', cuentaId: 'c' });
  assert.equal(calc.estadoGasto(db, g, '2026-05-25').estado, 'saldado');
});

test('saldos por cuenta con transferencias', () => {
  const db = base();
  db.cuentas.push({ id: 'a', nombre: 'Banco', saldoInicial: 1000 }, { id: 'b', nombre: 'Caja', saldoInicial: 0 });
  db.movimientos.push({ id: 'm1', tipo: 'ingreso', cuentaId: 'a', importe: 500, fecha: '2026-01-02' });
  db.movimientos.push({ id: 'm2', tipo: 'transferencia', cuentaId: 'a', cuentaDestinoId: 'b', importe: 200, fecha: '2026-01-03' });
  db.movimientos.push({ id: 'm3', tipo: 'egreso', cuentaId: 'b', importe: 50, fecha: '2026-01-04' });
  const s = calc.saldos(db, '2026-01-31');
  assert.deepEqual(s.cuentas.map((c) => c.saldo), [1300, 150]);
  assert.equal(s.total, 1450);
});

test('cuota del afiliado por franja de edad, con bonificación', () => {
  const db = base();
  db.planes.push({ id: 'p', nombre: 'Integral', precios: [{ desde: 0, hasta: 17, precio: 50000 }, { desde: 18, hasta: 64, precio: 100000 }, { desde: 65, hasta: '', precio: 300000 }] });
  const a = { id: 'a', nombre: 'Ana', apellido: 'Paz', nacimiento: '1980-06-01', planId: 'p', bonificacion: 10, alta: '2020-01-01', integrantes: [{ nombre: 'Hijo', vinculo: 'Hijo/a', nacimiento: '2015-01-01' }] };
  const c = calc.cuotaAfiliado(db, a, '2026-05-31');
  assert.equal(c.capitas, 2);
  assert.equal(c.bruto, 150000);
  assert.equal(c.total, 135000);
});

test('vacaciones según antigüedad (LCT, art. 150)', () => {
  assert.equal(calc.diasVacaciones('2024-01-10', 2026), 14);
  assert.equal(calc.diasVacaciones('2019-01-10', 2026), 21);
  assert.equal(calc.diasVacaciones('2010-01-10', 2026), 28);
  assert.equal(calc.diasVacaciones('2000-01-10', 2026), 35);
  assert.equal(calc.diasVacaciones('2026-09-01', 2026), null);
});

test('cada rol recibe solo sus módulos', () => {
  const db = demo.generar({ hoy: '2026-12-01' });
  const rrhh = modelo.filtrar(db, 'rrhh');
  assert.ok(rrhh.personal && rrhh.recibos);
  assert.equal(rrhh.gastos, undefined);
  assert.equal(rrhh.afiliados, undefined);
  const com = modelo.filtrar(db, 'comercial');
  assert.ok(com.afiliados && com.oportunidades);
  assert.equal(com.recibos, undefined);
  assert.equal(com.movimientos, undefined);
  assert.equal(modelo.puedeEscribir('consulta', 'gastos'), false);
  assert.equal(modelo.puedeEscribir('contable', 'gastos'), true);
  assert.equal(modelo.puedeVerDocumento('comercial', { entidad: 'recibo' }), false);
});

test('el asistente ofrece herramientas según el rol y valida las entradas', () => {
  const nombres = (rol) => agente.herramientasPara(rol).map((t) => t.name);
  assert.ok(nombres('admin').includes('resumen_financiero'));
  assert.ok(!nombres('rrhh').includes('resumen_financiero'));
  assert.ok(!nombres('comercial').includes('costo_haberes'));
  assert.ok(agente.herramientasPara('admin').every((t) => t.eager_input_streaming === true));
  const db = modelo.filtrar(demo.generar({ hoy: '2026-12-01' }), 'rrhh');
  const r = agente.ejecutarHerramienta({ id: 't', name: 'resumen_financiero', input: {} }, db, { hoy: '2026-12-01', rol: 'rrhh' });
  assert.equal(r.is_error, true);
  const mal = agente.ejecutarHerramienta({ id: 't', name: 'evolucion_mensual', input: { desde: '2026-13', hasta: '2026-11' } }, db, { hoy: '2026-12-01', rol: 'admin' });
  assert.equal(mal.is_error, true);
  assert.match(mal.content, /INVALID_JSON/);
});

test('los datos de demostración son coherentes', () => {
  const db = demo.generar({ hoy: '2026-12-01' });
  const r = calc.resumenPeriodo(db, '2026-10');
  assert.ok(r.ingresos > 0 && r.egresos > 0 && r.fijos > 0 && r.variables > 0);
  assert.ok(r.siniestralidadPct > 50 && r.siniestralidadPct < 95);
  assert.ok(calc.saldos(db, '2026-12-01').total > 0);
  // Todo pago apunta a un comprobante existente
  const ids = new Set(db.gastos.map((g) => g.id));
  assert.ok(db.movimientos.filter((m) => m.gastoId).every((m) => ids.has(m.gastoId)));
});

test('ausencias: días, justificadas y vigencia', () => {
  const lista = [
    { personalId: 'p1', desde: '2026-03-02', hasta: '2026-03-04', tipo: 'Enfermedad', justificada: true, certificadoId: 'd1' },
    { personalId: 'p1', desde: '2026-05-10', tipo: 'Sin aviso', justificada: false },
    { personalId: 'p1', desde: '2025-12-01', dias: 2, tipo: 'Enfermedad', justificada: true }
  ];
  const r = calc.resumenAusencias(lista, 2026);
  assert.equal(r.ausencias, 2);
  assert.equal(r.dias, 4);
  assert.equal(r.diasJustificados, 3);
  assert.equal(r.sinJustificar, 1);
  assert.equal(r.conCertificado, 1);
  assert.equal(calc.resumenAusencias(lista).dias, 6);
  assert.ok(calc.ausenteEn(lista, 'p1', '2026-03-03'));
  assert.equal(calc.ausenteEn(lista, 'p1', '2026-03-05'), null);
});

test('legajos: solo Recursos humanos los modifica y la salud la ven RR. HH. y Dirección', () => {
  assert.equal(modelo.puedeEscribir('rrhh', 'personal'), true);
  assert.equal(modelo.puedeEscribir('rrhh', 'ausencias'), true);
  ['admin', 'contable', 'comercial', 'consulta'].forEach((r) => {
    assert.equal(modelo.puedeEscribir(r, 'personal'), false, r);
    assert.equal(modelo.puedeEscribir(r, 'ausencias'), false, r);
    assert.equal(modelo.puedeAdjuntar(r, 'personal', 'CV'), false, r);
    assert.equal(modelo.puedeAdjuntar(r, 'ausencia', 'Certificado médico'), false, r);
  });
  // Contabilidad sigue cargando recibos de haberes
  assert.equal(modelo.puedeEscribir('contable', 'recibos'), true);
  assert.equal(modelo.puedeAdjuntar('contable', 'personal', 'Recibo de haberes 2026-10'), true);
  const cert = { entidad: 'ausencia', categoria: 'Certificado médico' };
  assert.equal(modelo.puedeVerDocumento('rrhh', cert), true);
  assert.equal(modelo.puedeVerDocumento('admin', cert), true);
  assert.equal(modelo.puedeVerDocumento('contable', cert), false);
  assert.equal(modelo.puedeVerDocumento('contable', { entidad: 'personal', categoria: 'Estudio médico' }), false);
  assert.equal(modelo.puedeVerDocumento('contable', { entidad: 'personal', categoria: 'CV' }), true);
});

test('demo y filtro: Contabilidad ve las ausencias sin datos médicos', () => {
  const db = demo.generar({ hoy: '2026-12-01' });
  assert.ok(db.ausencias.length > 5);
  assert.ok(db.ausencias.every((a) => !a.certificadoId || db.documentos.some((d) => d.id === a.certificadoId)));
  const c = modelo.filtrar(db, 'contable');
  assert.ok(c.personal.every((p) => !('salud' in p)));
  assert.ok(c.ausencias.every((a) => !('diagnostico' in a) && !('medico' in a) && !('certificadoId' in a)));
  assert.ok(c.ausencias.some((a) => a.conCertificado));
  assert.ok(!c.documentos.some((d) => d.entidad === 'ausencia'));
  const r = modelo.filtrar(db, 'rrhh');
  assert.ok(r.personal.some((p) => p.salud && p.salud.grupo));
  assert.ok(r.documentos.some((d) => d.entidad === 'ausencia'));
  assert.ok(!('ausencias' in modelo.filtrar(db, 'comercial')));
});

test('certificados: el nombre del paciente se compara con el legajo', () => {
  const p = { nombre: 'Rocío', apellido: 'Villalba' };
  assert.equal(agente.mismoPaciente('VILLALBA ROCIO B.', p), true);
  assert.equal(agente.mismoPaciente('Sra. Rocío Villalba', p), true);
  assert.equal(agente.mismoPaciente('Juan Pérez', p), false);
  assert.equal(agente.mismoPaciente('', p), null);
});
