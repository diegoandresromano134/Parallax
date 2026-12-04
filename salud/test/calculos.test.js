/* Pruebas del motor de cálculos, permisos y herramientas del asistente.
   Ejecutar desde la carpeta salud:  npm test   (o  node --test test/) */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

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

const rrhh = require('../js/core/rrhh.js');

test('vacaciones: escala del convenio, período y superposición por sector', () => {
  assert.equal(calc.diasVacaciones('2016-02-01', 2026), 28);
  assert.equal(calc.diasVacaciones('2023-05-02', 2026, [{ desdeAnios: 0, dias: 20 }, { desdeAnios: 5, dias: 25 }]), 20);
  assert.equal(calc.periodoVacaciones({ desde: '2027-01-11' }), '2026');
  assert.equal(calc.periodoVacaciones({ desde: '2026-12-28' }), '2026');
  const db = base();
  const per = (id, sector, licencias = []) => ({ id, nombre: id, apellido: id, sector, ingreso: '2018-01-01', licencias });
  db.personal = [
    per('a', 'Enfermería', [{ tipo: 'Vacaciones', desde: '2027-01-04', hasta: '2027-01-17', dias: 14 }]),
    per('b', 'Enfermería'),
    per('c', 'Recepción')
  ];
  const choque = calc.choquesVacaciones(db, { personalId: 'b', desde: '2027-01-11', hasta: '2027-01-24' });
  assert.equal(choque.choca, true);
  assert.deepEqual(choque.con.map((x) => x.personalId), ['a']);
  assert.equal(choque.dias[0], '2027-01-11');
  assert.equal(calc.choquesVacaciones(db, { personalId: 'b', desde: '2027-01-18', hasta: '2027-01-31' }).choca, false);
  assert.equal(calc.choquesVacaciones(db, { personalId: 'c', desde: '2027-01-11', hasta: '2027-01-24' }).choca, false);
  assert.equal(calc.choquesVacaciones(db, { personalId: 'b', desde: '2027-01-11', hasta: '2027-01-24' }, 2).choca, false);
  db.ajustes = [{ id: 'vacaciones', maxPorSector: { Enfermería: 2 } }];
  assert.equal(rrhh.maxPorSector(db, 'Enfermería'), 2);
  assert.equal(rrhh.maxPorSector(db, 'Recepción'), 1);
});

test('convenios y plantillas: Sanidad editable y documentos completos', () => {
  const db = demo.generar({ hoy: '2026-12-01' });
  assert.ok(rrhh.convenios(db).some((c) => c.codigo === 'CCT 122/75' && c.sindicato === 'FATSA'));
  assert.equal(rrhh.convenioDe(db, { convenio: 'CCT 108/75 · FATSA (clínicas y sanatorios)' }).id, 'sanidad-108-75');
  // Un cambio guardado pisa el valor base
  db.convenios = [{ id: 'sanidad-108-75', vacaciones: [{ desdeAnios: 0, dias: 20 }] }];
  const p = Object.assign({}, db.personal[3], { convenio: 'sanidad-108-75' });
  assert.equal(rrhh.diasVacaciones(db, p, 2026), 20);
  assert.equal(rrhh.convenios(db).find((c) => c.id === 'sanidad-108-75').categorias.length > 0, true);
  // Suspensión: fechas de cumplimiento y reintegro, sin campos vacíos
  const doc = rrhh.completar(rrhh.plantilla(db, 'suspension'), rrhh.contexto(db, p, { fecha: '2026-12-02', fecha_hechos: '2026-11-28', hechos: 'Se retiró sin aviso', dias: 2, desde: '2026-12-03' }));
  const texto = doc.parrafos.join(' ');
  assert.match(texto, /2 \(dos\) días/);
  assert.match(texto, /desde el 3 de diciembre de 2026 hasta el 4 de diciembre de 2026/);
  assert.match(texto, /reintegrarse a sus tareas el 5 de diciembre de 2026/);
  assert.ok(!texto.includes('______'));
  assert.match(texto, / y en el convenio colectivo aplicable \(Sanidad/);
  // Período de prueba de 6 meses
  assert.equal(rrhh.finPrueba(db, { ingreso: '2026-08-31', convenio: 'sanidad-108-75' }), '2027-02-27');
});

test('legales: solo RR. HH. los modifica; Contabilidad no los ve', () => {
  assert.equal(modelo.puedeEscribir('rrhh', 'legales'), true);
  assert.equal(modelo.puedeEscribir('admin', 'legales'), false);
  assert.equal(modelo.puedeEscribir('admin', 'convenios'), true);
  assert.equal(modelo.puedeEscribir('rrhh', 'plantillas'), true);
  assert.equal(modelo.puedeEscribir('contable', 'convenios'), false);
  const db = demo.generar({ hoy: '2026-12-01' });
  assert.ok(db.legales.length >= 5);
  assert.equal(modelo.filtrar(db, 'contable').legales.length, 0);
  assert.equal(modelo.filtrar(db, 'admin').legales.length, db.legales.length);
  assert.equal(modelo.puedeVerDocumento('contable', { entidad: 'legal', categoria: 'Telegrama' }), false);
  assert.equal(modelo.puedeAdjuntar('rrhh', 'legal', 'Telegrama'), true);
  assert.equal(modelo.puedeAdjuntar('admin', 'legal', 'Telegrama'), false);
});

const prest = require('../js/core/prestacional.js');
const r2 = calc.r2;

function basePrestacional() {
  const db = base();
  db.prestadores = [{ id: 'p1', razonSocial: 'Sanatorio X', tipo: 'Sanatorio' }];
  db.listasValores = [
    { id: 'l1', prestadorId: 'p1', grupo: 'Valores generales', version: 1, estado: 'aprobada', vigenciaDesde: '2026-01-01', items: [{ codigo: '42.01.01', descripcion: 'Consulta', valor: 10000 }, { codigo: '34.02.01', descripcion: 'Ecografía', valor: 30000, requiereAutorizacion: true }, { codigo: '99', descripcion: 'Discontinuada', valor: 5 }] },
    { id: 'l2', prestadorId: 'p1', grupo: 'Valores generales', version: 2, estado: 'pendiente', vigenciaDesde: '2026-07-01', items: [{ codigo: '420101', descripcion: 'Consulta', valor: 11250 }, { codigo: '34.02.01', descripcion: 'Ecografía', valor: 28500, requiereAutorizacion: true }, { codigo: 'N1', descripcion: 'Nueva', valor: 500 }] }
  ];
  return db;
}

test('prestacional: importes, planillas y detección de columnas', () => {
  assert.equal(prest.importe('$ 12.345,67'), 12345.67);
  assert.equal(prest.importe('1,234.50'), 1234.5);
  assert.equal(prest.importe('1.234.567'), 1234567);
  const filas = prest.leerCsv('Listado de valores\nCódigo;Descripción de la práctica;Valor\n42.01.01;Consulta;"$ 12.500,00"\n34.02.01;Ecografía;45.000\n;Subtotal;1\n');
  const m = prest.detectarColumnas(filas);
  assert.deepEqual(m, { filaEncabezado: 1, columnas: { codigo: 0, descripcion: 1, valor: 2 } });
  const items = prest.itemsDesdeFilas(filas, m);
  assert.deepEqual(items.map((i) => [i.codigo, i.valor]), [['42.01.01', 12500], ['34.02.01', 45000]]);
});

test('prestacional: valor vigente solo de versiones aprobadas y comparativo exacto', () => {
  const db = basePrestacional();
  assert.equal(prest.valorVigente(db, 'p1', '420101', '2026-08-01').valor, 10000); // la v2 está pendiente
  const c = prest.comparar(db.listasValores[0], db.listasValores[1], { meses: 6, porCodigo: { 420101: 60, 340201: 6 } });
  const consulta = c.items.find((i) => prest.normCodigo(i.codigo) === '420101');
  assert.equal(consulta.variacionPct, 12.5);
  assert.equal(c.items.find((i) => i.codigo === '34.02.01').variacionPct, -5);
  assert.equal(c.resumen.nuevos, 1);
  assert.equal(c.resumen.eliminados, 1);
  assert.equal(c.resumen.promedioPct, 3.75);
  assert.equal(c.resumen.impactoMensual, r2((60 * 1250 + 6 * -1500) / 6));
  const { ops } = prest.opsAprobarLista(db, 'l2', 'prestaciones');
  ops.forEach((o) => Object.assign(db.listasValores.find((l) => l.id === o.id), o.patch));
  assert.equal(db.listasValores[0].vigenciaHasta, '2026-06-30');
  assert.equal(prest.valorVigente(db, 'p1', '42.01.01', '2026-06-30').valor, 10000);
  assert.equal(prest.valorVigente(db, 'p1', '42.01.01', '2026-07-01').valor, 11250);
  assert.equal(prest.estadoLista(db.listasValores[0], '2026-12-01'), 'historica');
  assert.equal(prest.estadoLista(db.listasValores[1], '2026-12-01'), 'vigente');
});

test('prestacional: liquidación con débitos, auditorías y factura en gastos', () => {
  const db = basePrestacional();
  db.listasValores[1].estado = 'aprobada';
  db.listasValores[0].vigenciaHasta = '2026-06-30';
  db.auditorias = [{ id: 'a1', prestadorId: 'p1', periodo: '2026-08', tipo: 'Compartida', afiliado: 'AF-12345 Juan Pérez', debitos: [{ concepto: 'Día no justificado', importe: 20000 }] }];
  db.liquidaciones = [{ id: 'q1', prestadorId: 'p1', periodo: '2026-08', tipo: 'Internación', estado: 'Borrador', factura: { tipo: 'Factura B', puntoVenta: '0003', numero: '00001234', fecha: '2026-08-31', importe: 200000 }, lineas: [
    { fecha: '2026-08-03', afiliado: 'AF-12345 Juan Pérez', codigo: '42.01.01', cantidad: 2, importe: 24000 },
    { fecha: '2026-08-03', afiliado: 'Juan Pérez AF-12345', codigo: '42.01.01', cantidad: 2, importe: 24000 },
    { fecha: '2026-08-04', afiliado: 'AF-777 Ana Ruiz', codigo: '34.02.01', cantidad: 1, importe: 28500 },
    { fecha: '2026-08-05', afiliado: 'AF-777 Ana Ruiz', codigo: 'XX', cantidad: 1, importe: 1000 }
  ] }];
  const v = prest.valorizar(db, db.liquidaciones[0]);
  assert.deepEqual(v.lineas.map((l) => [l.debito, l.motivo]), [[1500, 'Valor superior al convenio'], [24000, 'Prestación duplicada'], [28500, 'Sin autorización previa'], [1000, 'Práctica sin valor en el convenio']]);
  assert.deepEqual(v.alertas.sinAuditoria, ['AF-777 Ana Ruiz']);
  assert.equal(v.totales.debitosAuditoria, 20000);
  assert.ok(prest.opsAprobarLiquidacion(db, 'q1').error);
  db.auditorias.push({ id: 'a2', prestadorId: 'p1', periodo: '2026-08', tipo: 'Compartida', afiliado: 'Ana Ruiz (AF-777)', debitos: [] });
  let n = 0;
  const r = prest.opsAprobarLiquidacion(db, 'q1', { usuario: 'prestaciones', nuevoId: (p) => `${p}_${++n}` });
  assert.ok(!r.error, r.error);
  const gasto = r.ops.find((o) => o.op === 'insert' && o.col === 'gastos').rec;
  assert.equal(gasto.total, r2(77500 - 1500 - 24000 - 28500 - 1000 - 20000));
  assert.equal(gasto.categoriaId, 'prestaciones');
  assert.equal(gasto.liquidacionId, 'q1');
  assert.ok(r.ops.some((o) => o.col === 'proveedores'));
  assert.ok(r.ops.some((o) => o.col === 'auditorias' && o.id === 'a1'));
  assert.equal(modelo.puedeEscribir('contable', 'liquidaciones'), false);
  assert.equal(modelo.puedeEscribir('prestaciones', 'listasValores'), true);
});
