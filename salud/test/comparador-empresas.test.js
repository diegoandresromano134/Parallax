/* Pruebas del Comparador entre empresas (IA) de Prestadores y convenios:
   prestadores con convenio en 2 o en las 3 empresas (Care Salud, Celius y MyC), valores práctica por práctica,
   mejor valor y brecha máxima, ahorro si las más caras equiparan, estado de la renegociación con su historial,
   oportunidades y propuesta de negociación (con el control de los números de la redacción con IA), permisos
   (operan Prestadores y convenios y Dirección; Dirección médica consulta), datos de ejemplo y el control del
   servidor. Las listas propias de una empresa no cambian la liquidación ni el legajo.
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const modelo = require('../js/core/modelo.js');
const P = require('../js/core/prestacional.js');
const C = require('../js/core/comparador-empresas.js');
const demo = require('../js/core/demo.js');

const HOY = '2026-12-20';
const AHORA = '2026-12-20T15:00:00.000Z';
const RAIZ = path.join(__dirname, '..');
const copia = (x) => JSON.parse(JSON.stringify(x));
/** Los montos usan el espacio fijo de Intl ($ 8.500): para comparar, espacio común. */
const plano = (s) => String(s).replace(/\u00a0/g, ' ');
let n = 0;
const nuevoId = (p) => `${p}_t${++n}`;
/** Aplica las operaciones { op, col, id, rec | patch } como lo hace el servidor. */
function aplicar(db, ops) {
  ops.forEach((o) => {
    const lista = db[o.col] = db[o.col] || [];
    if (o.op === 'insert') lista.push(copia(o.rec));
    else if (o.op === 'update') Object.assign(lista.find((y) => y.id === o.id), copia(o.patch));
  });
}

/**
 * Un caso armado a mano con el ejemplo del pedido: Laboratorio X atiende a las tres empresas con un contrato que vale
 * para todas; Celius paga la lista general ($ 8.500 el hemograma), Care Salud y MyC negociaron listas propias más caras.
 * Sanatorio Y tiene un contrato con Care Salud y otro con MyC, y les cobra lo mismo. Consultorio Z atiende solo a
 * Care Salud: no es compartido.
 */
function base() {
  const meses = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  return {
    prestadores: [
      { id: 'px', nombreFantasia: 'Laboratorio X', tipo: 'Laboratorio', zona: 'Zona Sur', localidad: 'Lanús', unidades: ['care', 'celius', 'myc'], estado: 'Activo' },
      { id: 'py', nombreFantasia: 'Sanatorio Y', tipo: 'Sanatorio', zona: 'CABA', localidad: 'Caballito', unidades: ['care', 'myc'], estado: 'Activo' },
      { id: 'pz', nombreFantasia: 'Consultorio Z', tipo: 'Consultorio', zona: 'Zona Oeste', localidad: 'Morón', unidades: ['care'], estado: 'Activo' }
    ],
    contratosPrest: [
      { id: 'c1', prestadorId: 'px', estado: 'Vigente', vigenciaDesde: '2026-01-01', vigenciaHasta: '2027-12-31' },
      { id: 'c2', prestadorId: 'py', unidad: 'Care Salud', estado: 'Vigente', vigenciaDesde: '2026-01-01', vigenciaHasta: '2027-12-31' },
      { id: 'c3', prestadorId: 'py', unidad: 'MyC', estado: 'Vigente', vigenciaDesde: '2026-01-01', vigenciaHasta: '2027-12-31' },
      { id: 'c4', prestadorId: 'pz', unidad: 'Care Salud', estado: 'Vigente', vigenciaDesde: '2026-01-01', vigenciaHasta: '2027-12-31' }
    ],
    listasValores: [
      { id: 'lg', prestadorId: 'px', grupo: 'Laboratorio', version: 3, estado: 'aprobada', vigenciaDesde: '2026-10-01', items: [{ codigo: '66.01.01', descripcion: 'Hemograma completo', valor: 8500 }, { codigo: '66.02.01', descripcion: 'Glucemia', valor: 3000 }] },
      { id: 'lc', prestadorId: 'px', unidad: 'Care Salud', version: 1, estado: 'aprobada', vigenciaDesde: '2026-10-01', items: [{ codigo: '66.01.01', descripcion: 'Hemograma completo', valor: 11200 }] },
      { id: 'lm', prestadorId: 'px', unidad: 'MyC', version: 1, estado: 'aprobada', vigenciaDesde: '2026-10-01', items: [{ codigo: '66.01.01', descripcion: 'Hemograma completo', valor: 10400 }] },
      // Una lista propia todavía pendiente de aprobación no cuenta
      { id: 'lp', prestadorId: 'px', unidad: 'Celius', version: 1, estado: 'pendiente', vigenciaDesde: '2026-12-01', items: [{ codigo: '66.01.01', descripcion: 'Hemograma completo', valor: 5000 }] },
      { id: 'ly', prestadorId: 'py', grupo: 'Internación', version: 1, estado: 'aprobada', vigenciaDesde: '2026-06-01', items: [{ codigo: 'M001', descripcion: 'Día de internación clínica', valor: 400000 }] },
      { id: 'lz', prestadorId: 'pz', grupo: 'Consultas', version: 1, estado: 'aprobada', vigenciaDesde: '2026-06-01', items: [{ codigo: '42.01.01', descripcion: 'Consulta médica en consultorio', valor: 15000 }] }
    ],
    // Hemogramas derivados por mes: Care Salud 120, Celius 50 y MyC 30. Mayo y diciembre quedan afuera:
    // cuentan los últimos 6 meses completos (junio a noviembre).
    consumosPrest: meses.map((periodo) => ({ id: `cs-${periodo}`, periodo, prestadorId: 'px', codigo: '66.01.01', porUnidad: periodo === '2026-05' || periodo === '2026-12' ? { 'Care Salud': 9000, Celius: 9000, MyC: 9000 } : { 'Care Salud': 120, Celius: 50, MyC: 30 } })),
    renegociaciones: []
  };
}

/* ---------- Comparación ---------- */
test('compara al mismo prestador entre las empresas con convenio vigente, práctica por práctica', () => {
  const db = base();
  const r = C.analizar(db, { hoy: HOY });
  assert.deepEqual(r.prestadores.map((g) => g.id).sort(), ['px', 'py'], 'Consultorio Z atiende solo a Care Salud: no se compara');
  assert.deepEqual(r.prestadores.find((g) => g.id === 'px').empresas, ['care', 'celius', 'myc']);
  assert.deepEqual(r.prestadores.find((g) => g.id === 'py').empresas, ['care', 'myc'], 'un contrato por empresa');

  const hemo = r.filas.find((f) => f.prestadorId === 'px' && f.codigo === '66.01.01');
  assert.deepEqual([hemo.valores.care.valor, hemo.valores.celius.valor, hemo.valores.myc.valor], [11200, 8500, 10400]);
  assert.deepEqual([hemo.valores.care.propia, hemo.valores.celius.propia, hemo.valores.myc.propia], [true, false, true], 'Celius paga la lista general; la lista propia pendiente no cuenta');
  assert.deepEqual([hemo.min, hemo.max, hemo.ref, hemo.brecha, hemo.brechaPct, hemo.nivel], [8500, 11200, ['celius'], 2700, 31.8, 'rojo']);
  assert.deepEqual(hemo.caras.map((c) => [c.empresa, c.dif, c.difPct, c.volumen, c.ahorro]), [['care', 2700, 31.8, 120, 324000], ['myc', 1900, 22.4, 30, 57000]]);
  assert.deepEqual([hemo.estado, hemo.ahorroMes, hemo.acordadoMes], ['pendiente', 381000, 0]);
  assert.match(C.fuenteValor(hemo.valores.care, 'care'), /^Lista propia de Care Salud \(v1, desde 01\/10\/2026\)$/);
  assert.match(C.fuenteValor(hemo.valores.celius, 'celius'), /^Lista general del prestador: Laboratorio v3, desde 01\/10\/2026$/);

  // El ejemplo del pedido, con los mismos números
  assert.equal(plano(C.frase(hemo)), 'Celius paga $ 8.500 por Hemograma completo (66.01.01) en Laboratorio X, mientras Care Salud paga $ 11.200 (+31,8 %) y MyC paga $ 10.400 (+22,4 %).');
  assert.equal(plano(C.recomendacion(hemo)), 'Pedir que Care Salud y MyC bajen a $ 8.500, el valor que ya tiene Celius. Care Salud ahorraría $ 324.000 por mes (120 prácticas mensuales) y MyC ahorraría $ 57.000 por mes (30 prácticas mensuales).');

  // Mismo valor en todas: sin diferencia
  const glu = r.filas.find((f) => f.codigo === '66.02.01');
  assert.deepEqual([glu.brecha, glu.nivel, glu.estado, glu.ahorroMes, C.nombreEstado(glu.estado)], [0, 'sin', 'sin', 0, 'Sin diferencia']);
  assert.equal(plano(C.frase(glu)), 'Las tres empresas pagan lo mismo por Glucemia (66.02.01) en Laboratorio X: $ 3.000.');
  const dia = r.filas.find((f) => f.codigo === 'M001');
  assert.equal(plano(C.frase(dia, { conPrestador: false })), 'Care Salud y MyC pagan lo mismo por Día de internación clínica (M001): $ 400.000.');
  assert.equal(C.unidadVolumen(dia), 'días');

  assert.deepEqual(r.resumen, {
    compartidos: 2, conValores: 2, prestadoresConDiferencia: 1, practicasComparadas: 3, practicasConDiferencia: 1, sinVolumen: 0,
    ahorroMes: 381000, ahorroAnual: 4572000, acordadoMes: 0, porEmpresa: { care: 324000, celius: 0, myc: 57000 },
    pendientes: 1, enNegociacion: 0, equiparados: 0, tresEmpresas: 1
  });
  assert.equal(r.oportunidades.length, 1);
  const op = r.oportunidades[0];
  assert.deepEqual([op.prestadorId, op.referencia, op.ahorroMes, op.maxBrechaPct, op.filas.length, op.porEmpresa], ['px', 'celius', 381000, 31.8, 1, { care: 324000, myc: 57000 }]);
  // Ámbar por debajo del 15 %, rojo desde el 15 %
  assert.equal(C.UMBRAL_ROJO, 15);
  const db2 = base();
  db2.listasValores.find((l) => l.id === 'lc').items[0].valor = 9000;
  db2.listasValores.find((l) => l.id === 'lm').items[0].valor = 8500;
  const h2 = C.analizar(db2, { hoy: HOY }).filas.find((f) => f.codigo === '66.01.01');
  assert.deepEqual([h2.ref, h2.brechaPct, h2.nivel, h2.caras.map((c) => c.empresa)], [['celius', 'myc'], 5.9, 'ambar', ['care']]);
  assert.equal(plano(C.frase(h2)), 'Celius y MyC pagan $ 8.500 por Hemograma completo (66.01.01) en Laboratorio X, mientras Care Salud paga $ 9.000 (+5,9 %).');
});

test('convenios: solo los vigentes; sin consumo registrado el ahorro no se estima', () => {
  const db = base();
  db.contratosPrest.find((c) => c.id === 'c3').estado = 'Rescindido';
  assert.deepEqual(C.analizar(db, { hoy: HOY }).prestadores.map((g) => g.id), ['px'], 'sin el contrato de MyC, Sanatorio Y queda solo con Care Salud');
  const vencido = base();
  vencido.contratosPrest.find((c) => c.id === 'c2').vigenciaHasta = '2026-11-30';
  assert.equal(C.analizar(vencido, { hoy: HOY }).resumen.compartidos, 1, 'un contrato vencido sin renovación automática no cuenta');
  vencido.contratosPrest.find((c) => c.id === 'c2').renovacionAutomatica = true;
  assert.equal(C.analizar(vencido, { hoy: HOY }).resumen.compartidos, 2, 'con renovación automática sigue vigente');
  const baja = base();
  baja.prestadores.find((p) => p.id === 'px').estado = 'Baja';
  assert.deepEqual(C.analizar(baja, { hoy: HOY }).prestadores.map((g) => g.id), ['py']);

  const sinConsumo = base();
  sinConsumo.consumosPrest = [];
  const r = C.analizar(sinConsumo, { hoy: HOY });
  const f = r.filas.find((x) => x.codigo === '66.01.01');
  assert.deepEqual([f.brecha, f.ahorroMes, f.sinVolumen, r.resumen.sinVolumen], [2700, 0, true, 1]);
  assert.match(plano(C.recomendacion(f)), /No hay consumo registrado de este código en los últimos 6 meses: el ahorro no se estima\.$/);
});

test('filtros: zona, prestador, práctica o código', () => {
  const db = base();
  const caba = C.analizar(db, { hoy: HOY, zona: 'CABA' });
  assert.deepEqual([caba.zona, caba.prestadores.map((g) => g.id), caba.filas.every((f) => f.zona === 'CABA')], ['CABA', ['py'], true]);
  assert.equal(C.analizar(db, { hoy: HOY, zona: 'Zona Marte' }).zona, '', 'una zona desconocida es «todas»');
  assert.deepEqual(C.analizar(db, { hoy: HOY, texto: 'HEMOGRAMA' }).filas.map((f) => f.codigo), ['66.01.01'], 'por práctica, sin importar mayúsculas');
  assert.deepEqual(C.analizar(db, { hoy: HOY, texto: '660101' }).filas.map((f) => f.codigo), ['66.01.01'], 'por código, con o sin puntos');
  assert.deepEqual(C.analizar(db, { hoy: HOY, texto: 'laboratorio x' }).filas.map((f) => f.codigo).sort(), ['66.01.01', '66.02.01'], 'por prestador: todas sus prácticas');
  assert.deepEqual(C.analizar(db, { hoy: HOY, texto: 'lanus' }).prestadores.map((g) => g.id), ['px'], 'por localidad, sin tildes');
  assert.equal(C.analizar(db, { hoy: HOY, texto: 'resonancia' }).filas.length, 0);
});

/* ---------- Estado de la renegociación ---------- */
test('estado de la renegociación: un clic avanza Pendiente → En negociación → Equiparado → Pendiente, con historial', () => {
  const db = base();
  const paso = (usuario, extra = {}) => {
    const r = C.opsEstado(db, Object.assign({ prestadorId: 'px', codigo: '66.01.01', usuario, ahora: AHORA, nuevoId }, extra));
    assert.equal(r.error, undefined);
    aplicar(db, r.ops);
    return r;
  };
  const r1 = paso('Ana Ruiz');
  assert.equal(r1.ops[0].op, 'insert');
  assert.deepEqual([r1.rec.codigo, r1.rec.descripcion, r1.rec.estado, r1.rec.historial.length, r1.rec.historial[0].por], ['66.01.01', 'Hemograma completo', 'negociacion', 1, 'Ana Ruiz']);
  let r = C.analizar(db, { hoy: HOY });
  let f = r.filas.find((x) => x.codigo === '66.01.01');
  assert.deepEqual([f.estado, f.ahorroMes, r.resumen.enNegociacion, r.oportunidades[0].enNegociacion], ['negociacion', 381000, 1, 1], 'en negociación el ahorro sigue pendiente');

  const r2 = paso('Ana Ruiz', { nota: 'El prestador aceptó desde enero' });
  assert.deepEqual([r2.ops[0].op, r2.estado, db.renegociaciones[0].historial.length], ['update', 'equiparado', 2]);
  r = C.analizar(db, { hoy: HOY });
  f = r.filas.find((x) => x.codigo === '66.01.01');
  assert.deepEqual([f.estado, f.ahorroMes, f.acordadoMes, r.resumen.ahorroMes, r.resumen.acordadoMes, r.resumen.equiparados], ['equiparado', 0, 381000, 0, 381000, 1], 'lo equiparado no suma al ahorro pendiente');
  assert.equal(r.oportunidades.length, 0, 'ya no es una oportunidad');
  assert.equal(C.propuesta(db, 'px', { hoy: HOY }), null, 'no queda nada para negociar');

  assert.equal(paso('Luis Paz').estado, 'pendiente');
  assert.deepEqual(db.renegociaciones[0].historial.map((x) => [x.estado, x.por]), [['negociacion', 'Ana Ruiz'], ['equiparado', 'Ana Ruiz'], ['pendiente', 'Luis Paz']]);
  assert.equal(db.renegociaciones[0].historial[1].nota, 'El prestador aceptó desde enero');
  assert.deepEqual(C.opsEstado(db, { prestadorId: 'px', codigo: '66.01.01', estado: 'pendiente', ahora: AHORA }).ops, [], 'el mismo estado no suma nada');
  assert.deepEqual(C.CICLO.map(C.siguienteEstado), ['negociacion', 'equiparado', 'pendiente']);
  assert.match(C.opsEstado(db, { prestadorId: 'nadie', codigo: '1' }).error, /prestador/);
  assert.match(C.opsEstado(db, { prestadorId: 'px', codigo: '' }).error, /código/);
  assert.match(C.opsEstado(db, { prestadorId: 'px', codigo: '66.01.01', estado: 'ganado' }).error, /Estado desconocido/);
});

test('control del servidor: el historial no se borra ni se reescribe y quién y cuándo los pone el servidor', () => {
  const db = base();
  const alta = C.opsEstado(db, { prestadorId: 'px', codigo: '66.01.01', usuario: 'Otro nombre', ahora: '2020-01-01T00:00:00.000Z', nuevoId }).ops[0];
  assert.equal(C.validarOp(db, alta, { usuario: 'Ana Ruiz', ahora: AHORA }), null);
  assert.deepEqual([alta.rec.actualizadoPor, alta.rec.actualizadoEn, alta.rec.historial[0].por, alta.rec.historial[0].en], ['Ana Ruiz', AHORA, 'Ana Ruiz', AHORA]);
  aplicar(db, [alta]);
  const id = db.renegociaciones[0].id;

  const v = (op) => C.validarOp(db, op, { usuario: 'Ana Ruiz', ahora: AHORA });
  assert.match(v({ op: 'remove', col: 'renegociaciones', id }), /no se borra/);
  assert.match(v(copia(alta)), /ya tiene su renegociación/, 'una por prestador y código');
  assert.match(v({ op: 'insert', col: 'renegociaciones', rec: Object.assign(copia(alta.rec), { prestadorId: 'nadie' }) }), /No se encontró el prestador/);
  assert.match(v({ op: 'insert', col: 'renegociaciones', rec: Object.assign(copia(alta.rec), { codigo: '66.02.01', estado: 'ganado' }) }), /Estado desconocido/);
  const dos = Object.assign(copia(alta.rec), { codigo: '66.02.01' });
  dos.historial.push({ estado: 'equiparado' });
  assert.match(v({ op: 'insert', col: 'renegociaciones', rec: dos }), /El historial empieza con el estado elegido/);

  const historial = db.renegociaciones[0].historial;
  assert.match(v({ op: 'update', col: 'renegociaciones', id, patch: { estado: 'equiparado', historial } }), /suma una entrada/, 'sin la entrada nueva');
  assert.match(v({ op: 'update', col: 'renegociaciones', id, patch: { estado: 'equiparado', historial: historial.concat({ estado: 'pendiente' }) } }), /suma una entrada/, 'la entrada nueva no coincide con el estado');
  assert.match(v({ op: 'update', col: 'renegociaciones', id, patch: { estado: 'equiparado', codigo: 'M001', historial: historial.concat({ estado: 'equiparado' }) } }), /solo se cambia el estado/);
  assert.match(v({ op: 'update', col: 'renegociaciones', id: 'nada', patch: {} }), /No se encontró la renegociación/);
  // Una entrada anterior reescrita se descarta: queda la guardada
  const truco = { op: 'update', col: 'renegociaciones', id, patch: { estado: 'equiparado', historial: [{ estado: 'equiparado', por: 'Nadie', en: '1999-01-01' }, { estado: 'equiparado', por: 'Nadie', nota: 'Acordado' }] } };
  assert.equal(v(truco), null);
  assert.deepEqual(truco.patch.historial, [historial[0], { estado: 'equiparado', por: 'Ana Ruiz', en: AHORA, nota: 'Acordado' }]);
});

/* ---------- Propuesta de negociación ---------- */
test('propuesta de negociación: referencia, brecha y volumen combinado; el ahorro queda para uso interno', () => {
  const db = base();
  const pr = C.propuesta(db, 'px', { hoy: HOY, usuario: 'Ana Ruiz' });
  const mail = plano(pr.mail);
  assert.equal(mail.split('\n')[0], 'Asunto: Equiparación de valores del grupo Care Salud, Celius y MyC · Laboratorio X');
  assert.ok(mail.includes('• Hemograma completo (66.01.01): Celius paga $ 8.500; Care Salud, $ 11.200 (+31,8 %) y MyC, $ 10.400 (+22,4 %). Brecha máxima: $ 2.700 (+31,8 %).'), mail);
  assert.ok(mail.includes('Entre las empresas del grupo les derivamos unas 200 prácticas por mes de estos códigos (Care Salud 120, Celius 50, MyC 30), unas 2.400 por año.'), mail);
  assert.ok(mail.includes('equiparar los valores de Care Salud y MyC al mejor valor que ya tienen acordado con el grupo, a partir del 01/01/2027'), mail);
  assert.ok(mail.endsWith('Ana Ruiz\nPrestadores y convenios · Care Salud, Celius y MyC'));
  assert.ok(!/ahorr|324\.000|57\.000|381\.000/i.test(mail), 'al prestador no se le cuenta el ahorro');
  assert.ok(!mail.includes('Glucemia'), 'solo lo que tiene diferencia');
  assert.equal(pr.puntos.length, 5);
  assert.equal(plano(pr.puntos[0]), 'Valor de referencia vigente dentro del grupo: Hemograma completo (66.01.01) $ 8.500, de Celius.');
  assert.equal(plano(pr.puntos[2]), 'Volumen combinado del grupo: 200 prácticas por mes (Care Salud 120, Celius 50, MyC 30).');
  assert.ok(pr.textoPuntos.startsWith('1. Valor de referencia'));
  assert.deepEqual(pr.interno.map(plano).slice(0, 3), ['Ahorro estimado si se equipara: $ 381.000 por mes ($ 4.572.000 por año).', 'Care Salud: $ 324.000 por mes.', 'MyC: $ 57.000 por mes.']);
  assert.deepEqual([pr.desde, pr.volumenTotal, pr.ahorroMes, pr.ahorroAnual], ['2027-01-01', 200, 381000, 4572000]);
  assert.equal(C.propuesta(db, 'py', { hoy: HOY }), null, 'sin diferencias no hay propuesta');
  assert.equal(C.propuesta(db, 'pz', { hoy: HOY }), null, 'no es compartido');
});

test('redacción con IA: se acepta solo con los mismos montos y porcentajes', () => {
  const pr = C.propuesta(base(), 'px', { hoy: HOY });
  assert.equal(C.verificarRedaccion(pr.mail, pr.mail).ok, true);
  const otraForma = pr.mail.replace('Estimados, Laboratorio X:', 'Buenos días, equipo de Laboratorio X:').replace('Quedamos a disposición para conversarlo en una reunión.', 'Les proponemos una reunión para conversarlo.');
  assert.equal(C.verificarRedaccion(otraForma, pr.mail).ok, true, 'cambia la redacción, no los números');
  const cambiado = C.verificarRedaccion(pr.mail.replace(/11\.200/g, '11.000'), pr.mail);
  assert.deepEqual([cambiado.ok, cambiado.ajenos, cambiado.faltan], [false, ['11000'], ['11200']]);
  const sinPct = C.verificarRedaccion(pr.mail.replace(/ \(\+22,4 %\)/g, ''), pr.mail);
  assert.deepEqual([sinPct.ok, sinPct.faltan], [false, ['22,4']]);
  assert.equal(C.verificarRedaccion(`${pr.mail}\nCon un 10 % de descuento por pronto pago.`, pr.mail).ok, false, 'un número nuevo');
  assert.equal(C.verificarRedaccion('  ', pr.mail).ok, false);
  const pedido = C.pedidoRedaccion(pr);
  assert.ok(pedido.endsWith(pr.mail));
  assert.match(pedido, /no agregues, no quites y no cambies ningún número/);
  assert.match(pedido, /No menciones el ahorro/);
});

/* ---------- Las listas propias no cambian lo demás ---------- */
test('las listas propias de una empresa las lee solo el comparador: la liquidación y el legajo siguen con la lista general', () => {
  const db = base();
  assert.deepEqual(P.listasDe(db, 'px').map((l) => l.id), ['lg']);
  assert.deepEqual(P.listasEmpresaDe(db, 'px', 'Care Salud').map((l) => l.id), ['lc']);
  assert.deepEqual(P.listasEmpresaDe(db, 'px', 'myc').map((l) => l.id), ['lm']);
  assert.deepEqual(P.listasEmpresaDe(db, 'px', 'Otra'), []);
  assert.equal(P.valorVigente(db, 'px', '66.01.01', HOY).valor, 8500, 'la liquidación usa la lista general');
  assert.equal(C.valorEmpresa(db, 'px', 'care', '66.01.01', HOY).valor, 11200);
  assert.equal(C.valorEmpresa(db, 'px', 'celius', '66.01.01', HOY).valor, 8500, 'sin lista propia vigente, la general');
  assert.equal(C.valorEmpresa(db, 'px', 'care', '66.01.01', '2026-09-30'), null, 'antes de toda vigencia, sin valor');
  const tarde = base();
  tarde.listasValores.find((l) => l.id === 'lc').vigenciaDesde = '2026-12-01';
  assert.equal(C.valorEmpresa(tarde, 'px', 'care', '66.01.01', '2026-11-15').valor, 8500, 'antes de que rija su lista propia, la general');
  assert.equal(C.valorEmpresa(tarde, 'px', 'care', '66.01.01', HOY).valor, 11200);
});

/* ---------- Permisos ---------- */
test('permisos: operan Prestadores y convenios y Dirección; Dirección médica consulta; el resto no lo ve', () => {
  const roles = Object.keys(modelo.ROLES);
  const ven = roles.filter((r) => modelo.veComparadorEmpresas(r));
  const operan = roles.filter((r) => modelo.operaComparadorEmpresas(r));
  assert.deepEqual(ven, ['admin', 'prestaciones', 'medico']);
  assert.deepEqual(operan, ['admin', 'prestaciones']);
  assert.deepEqual(roles.filter((r) => modelo.puedeEscribir(r, 'renegociaciones')), ['admin', 'prestaciones']);
  assert.ok(modelo.COLECCIONES.includes('renegociaciones'));
  const db = demo.generar({ hoy: HOY });
  assert.ok(db.renegociaciones.length > 0);
  ['admin', 'prestaciones', 'medico'].forEach((r) => assert.equal(modelo.filtrar(db, r).renegociaciones.length, db.renegociaciones.length, r));
  ['contable', 'autorizaciones', 'internaciones', 'liquidacion', 'legales', 'consulta', 'comercial', 'credenciales'].forEach((r) => {
    assert.equal((modelo.filtrar(db, r).renegociaciones || []).length, 0, `${r} no recibe las renegociaciones`);
  });
  // El menú de Dirección médica tiene su acceso (en solo lectura); Prestadores y convenios lo abre desde la solapa
  const menuMedico = JSON.stringify(modelo.ROLES.medico.menu);
  assert.ok(menuMedico.includes('prestadores-comparador'));
});

/* ---------- Datos de ejemplo ---------- */
test('datos de ejemplo: brechas y ahorros concretos al abrir la solapa, y casos ya equiparados', () => {
  const db = demo.generar({ hoy: HOY });
  const r = C.analizar(db, { hoy: HOY });
  const s = r.resumen;
  assert.ok(s.compartidos >= 10 && s.tresEmpresas >= 5, JSON.stringify(s));
  assert.ok(s.prestadoresConDiferencia >= 5 && s.practicasConDiferencia >= 10, 'varios prestadores compartidos con diferencias reales');
  assert.equal(s.sinVolumen, 0, 'cada diferencia tiene su consumo: el ahorro es concreto');
  assert.ok(s.ahorroMes > 0 && s.enNegociacion >= 1 && s.equiparados >= 1);
  const conDif = r.filas.filter((f) => f.brecha > 0);
  [/consulta/i, /radiograf/i, /hemograma/i, /ecograf/i, /^d[ií]a de (internaci|terapia)/i].forEach((re) => {
    assert.ok(conDif.some((f) => re.test(f.descripcion)), `hay diferencias en ${re}`);
  });
  // Un caso ya equiparado: sin diferencia, lo esconde «Mostrar solo valores con diferencia»
  assert.ok(r.filas.some((f) => f.estado === 'equiparado' && f.brecha === 0));
  // El caso del pedido: un laboratorio donde Celius tiene el mejor valor y Care Salud y MyC pagan más
  assert.ok(conDif.some((f) => /laboratorio/i.test(f.prestadorNombre) && f.ref.join() === 'celius' && f.caras.length === 2));

  // Cuentas que cierran
  const suma = (xs) => Math.round(xs.reduce((a, b) => a + b, 0));
  assert.equal(s.ahorroMes, suma(r.filas.map((f) => f.ahorroMes)));
  assert.equal(s.ahorroMes, suma(Object.values(s.porEmpresa)));
  assert.equal(s.ahorroAnual, s.ahorroMes * 12);
  assert.equal(s.pendientes + s.enNegociacion + conDif.filter((f) => f.estado === 'equiparado').length, s.practicasConDiferencia);
  r.filas.forEach((f) => {
    const vals = f.empresas.map((e) => f.valores[e].valor);
    assert.equal(f.min, Math.min(...vals));
    assert.equal(f.brecha, Math.max(...vals) - Math.min(...vals));
    f.ref.forEach((e) => assert.equal(f.valores[e].valor, f.min));
    assert.equal(f.nivel, f.brecha <= 0 ? 'sin' : f.brechaPct >= C.UMBRAL_ROJO ? 'rojo' : 'ambar');
  });
  r.oportunidades.forEach((o) => {
    assert.ok(o.ahorroMes > 0 && o.empresas.includes(o.referencia), o.nombre);
    o.filas.forEach((f) => assert.ok(f.brecha > 0 && f.estado !== 'equiparado'));
  });
  // Cada oportunidad tiene su propuesta, y la redacción original pasa su propio control
  r.oportunidades.forEach((o) => {
    const pr = C.propuesta(db, o.prestadorId, { hoy: HOY, analisis: r });
    assert.ok(pr && C.verificarRedaccion(pr.mail, pr.mail).ok, o.nombre);
  });
  // Por zona: las cinco zonas suman el total
  const porZona = P.ZONAS.map((z) => C.analizar(db, { hoy: HOY, zona: z }));
  assert.equal(porZona.reduce((a, x) => a + x.resumen.compartidos, 0), s.compartidos);
  porZona.forEach((x) => assert.ok(x.filas.every((f) => f.zona === x.zona)));
  // Los prestadores con listas propias mantienen su lista general para la liquidación y el legajo
  const conPropias = Array.from(new Set(db.listasValores.filter((l) => l.unidad).map((l) => l.prestadorId)));
  assert.ok(conPropias.length >= 5);
  conPropias.forEach((id) => {
    const generales = P.listasDe(db, id);
    assert.ok(generales.length > 0 && generales.every((l) => !l.unidad), id);
  });
  // Las renegociaciones de ejemplo pasan el control del servidor (historial completo, estados válidos)
  db.renegociaciones.forEach((x) => {
    assert.ok(C.ESTADOS[x.estado] && x.historial.length >= 1 && x.historial[x.historial.length - 1].estado === x.estado, x.id);
  });
});

/* ---------- Solapa en la barra de empresas ---------- */
test('la solapa «Comparador entre empresas (IA)» va a la derecha de MyC, solo donde corresponde', () => {
  const ctx = { SALUD: { ui: {}, util: {}, datos: {}, icon: (nombre) => `<svg data-i="${nombre}"></svg>`, h: { esc: (s) => String(s == null ? '' : s) }, prestacional: P } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js/prestacional-ui.js'), 'utf8'), ctx);
  const UI = ctx.SALUD.prestacionalUI;
  const solapas = (html) => (html.match(/<(?:button|a) [^>]*class="tab[^"]*"[^>]*>[\s\S]*?<\/(?:button|a)>/g) || []).map((t) => ({
    texto: t.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    activa: /class="tab[^"]*is-active/.test(t),
    href: (t.match(/href="([^"]+)"/) || [])[1] || ''
  }));
  const conteos = { todas: 9, care: 7, celius: 5, myc: 4 };
  const padron = solapas(UI.solapasEmpresa({ emp: 'celius' }, conteos, 'empresa', { comparador: true }));
  assert.deepEqual(padron.map((t) => t.texto), ['Todas 9', 'Care Salud 7', 'Celius 5', 'MyC 4', 'Comparador entre empresas (IA)']);
  assert.deepEqual(padron.map((t) => t.activa), [false, false, true, false, false]);
  assert.equal(padron[4].href, '#prestadores-comparador');
  const enComparador = solapas(UI.solapasEmpresa({ emp: 'celius' }, conteos, 'empresa', { comparador: true, enComparador: true }));
  assert.deepEqual(enComparador.map((t) => t.activa), [false, false, false, false, true]);
  assert.deepEqual(enComparador.slice(0, 4).map((t) => t.href), ['#prestadores', '#prestadores', '#prestadores', '#prestadores'], 'las empresas vuelven al listado');
  // Sin el permiso (o en Internaciones), la barra queda como estaba
  assert.deepEqual(solapas(UI.solapasEmpresa({}, conteos)).map((t) => t.texto), ['Todas 9', 'Care Salud 7', 'Celius 5', 'MyC 4']);

  // El panel carga el núcleo después de prestacional.js y la pantalla antes de la vista de Prestadores
  const panel = fs.readFileSync(path.join(RAIZ, 'panel.html'), 'utf8');
  const pos = (f) => panel.indexOf(`src="${f}`);
  assert.ok(pos('js/core/prestacional.js') > 0 && pos('js/core/prestacional.js') < pos('js/core/comparador-empresas.js'));
  assert.ok(pos('js/prestacional-ui.js') < pos('js/comparador-ui.js') && pos('js/comparador-ui.js') < pos('js/vistas/prestadores.js'));
  assert.match(panel, /href="#prestadores-comparador"[^>]*data-sub="comparador"[^>]*data-roles="medico"/);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-comparador-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = { Origin: BASE };
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
const ops = (cookie, lista) => pedir(cookie, '/api/ops', { json: { ops: lista } });

test('servidor: solo operan Prestadores y convenios y Dirección, con el historial que pone el servidor', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const u = {};
  for (const [usuario, rol, nombre] of [['conv', 'prestaciones', 'Ana Ruiz'], ['med', 'medico', 'Dra. Ana Torres'], ['liq', 'liquidacion', 'Liquidación de facturas'], ['ver', 'consulta', 'Solo lectura']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario, password: `clave-${usuario}-12345`, rol, nombre, email: `${usuario}@example.com` } })).status, 200);
    u[usuario] = await ingresar(usuario, `clave-${usuario}-12345`);
  }
  const caso = base();
  assert.equal((await ops(admin, caso.prestadores.map((rec) => ({ op: 'insert', col: 'prestadores', rec })))).status, 200);

  // Alta de la renegociación: el servidor pone quién y cuándo, aunque el navegador mande otra cosa
  const alta = C.opsEstado(caso, { prestadorId: 'px', codigo: '66.01.01', usuario: 'Alguien más', ahora: '2020-01-01T00:00:00.000Z', nuevoId: () => 'rng_srv1' }).ops;
  for (const quien of ['med', 'liq']) {
    const r = await ops(u[quien], alta);
    assert.equal(r.status, 400, quien);
    assert.match(r.data.error, /permiso/);
  }
  assert.equal((await ops(u.ver, alta)).status, 403, 'solo lectura');
  assert.equal((await ops(u.conv, alta)).status, 200);
  const guardada = () => _db().renegociaciones.find((x) => x.id === 'rng_srv1');
  assert.deepEqual([guardada().estado, guardada().actualizadoPor, guardada().historial.length, guardada().historial[0].por], ['negociacion', 'Ana Ruiz', 1, 'Ana Ruiz']);
  assert.notEqual(guardada().actualizadoEn, '2020-01-01T00:00:00.000Z');
  assert.equal((await ops(u.conv, alta)).status, 400, 'una sola por prestador y código');

  // Cambios de estado: de a uno, sin borrar ni reescribir
  const local = copia(_db());
  local.prestadores = caso.prestadores;
  const sig = C.opsEstado(local, { prestadorId: 'px', codigo: '66.01.01', usuario: 'Ana Ruiz' }).ops;
  assert.equal((await ops(u.med, sig)).status, 400, 'Dirección médica solo consulta');
  assert.equal((await ops(u.conv, [{ op: 'update', col: 'renegociaciones', id: 'rng_srv1', patch: { estado: 'equiparado', historial: guardada().historial } }])).status, 400, 'sin la entrada nueva');
  const borrar = await ops(u.conv, [{ op: 'remove', col: 'renegociaciones', id: 'rng_srv1' }]);
  assert.deepEqual([borrar.status, /no se borra/.test(borrar.data.error)], [400, true]);
  assert.equal((await ops(admin, [{ op: 'remove', col: 'renegociaciones', id: 'rng_srv1' }])).status, 400, 'ni Dirección lo borra');
  assert.equal((await ops(admin, sig)).status, 200, 'Dirección opera');
  const h = guardada().historial;
  assert.deepEqual([guardada().estado, h.length, h[0].estado, h[0].por, h[1].estado], ['equiparado', 2, 'negociacion', 'Ana Ruiz', 'equiparado']);
  assert.ok(h[1].por && h[1].por !== 'Ana Ruiz', 'el cambio queda a nombre de quien lo hizo');

  // Lo que recibe cada uno
  const datosDe = async (cookie) => (await pedir(cookie, '/api/datos')).data;
  assert.equal((await datosDe(u.conv)).renegociaciones.length, 1);
  assert.equal((await datosDe(u.med)).renegociaciones.length, 1, 'Dirección médica lo consulta');
  assert.equal(((await datosDe(u.liq)).renegociaciones || []).length, 0, 'Liquidación de facturas no lo recibe');
  assert.equal(((await datosDe(u.ver)).renegociaciones || []).length, 0);
});
