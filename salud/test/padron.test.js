/* Importador de altas y bajas del padrón (ARCA / SSS): lectura de los formatos, cruce con el padrón y las Fichas,
   lote aplicado e historial, archivo de ejemplo y permisos (opera Dirección; consulta Contabilidad: los dos roles que ven Afiliados).
   node --test test/padron.test.js */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const P = require('../js/core/padron.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const HOY = '2026-12-10';
const OPC = { unidad: 'care', periodo: '2026-11', tipo: 'consolidado', hoy: HOY };
const FIX = path.join(__dirname, 'fixtures');

/** Padrón de prueba: Care Salud con 3 activos y 1 de baja, una afiliada activa en Celius, dos Fichas y la lista negra. */
function padron() {
  const plan = (id, unidad, modalidad, nombre) => ({ id, unidad, modalidad, nombre, registro: modalidad === 'directo' ? 'RENEM' : 'RENAS', activo: true });
  const afi = (id, numero, nombre, apellido, dni, cuit, x) => Object.assign({ id, numero, nombre, apellido, dni, cuit, planId: 'pl-care', unidad: 'care', modalidad: 'unico', estado: 'activo', alta: '2024-03-01', baja: '', motivoBaja: '', integrantes: [] }, x || {});
  return {
    config: {},
    planes: [plan('pl-care', 'care', 'unico', 'Plan Único (PMO)'), plan('pl-care-hib', 'care', 'hibrido', 'Génesis Híbrido'), plan('pl-celius', 'celius', 'pmo', 'PMO')],
    afiliados: [
      afi('a1', 'AF-010001', 'Marta', 'Suárez', '28111222', '27281112223', { ultimoAporte: { monto: 20000 } }),
      afi('a2', 'AF-010002', 'Carlos', 'Acosta', '30222333', '20302223336'),
      afi('a3', 'AF-010003', 'Ana', 'López', '31333444', '27313334444', { origen: 'ficha', fichaId: 'f1', alta: '2026-10-20' }),
      afi('a4', 'AF-010004', 'Jorge', 'Rivas', '29444555', '20294445553', { estado: 'baja', baja: '2025-06-30', motivoBaja: 'Baja voluntaria' }),
      afi('a5', 'AF-010005', 'Sofía', 'Benítez', '32555666', '27325556663', { planId: 'pl-celius', unidad: 'celius', modalidad: 'pmo' })
    ],
    fichas: [
      { id: 'f1', numero: 'FI-000001', unidad: 'care', modalidad: 'unico', estado: 'aprobada', titular: { nombre: 'Ana', apellido: 'López', dni: '31333444', cuit: '27313334444' } },
      { id: 'f2', numero: 'FI-000002', unidad: 'care', modalidad: 'unico', estado: 'traspaso', titular: { nombre: 'Clara', apellido: 'Vega', dni: '34999000', cuit: '27349990003' } }
    ],
    listaNegra: [{ id: 'ln1', tipo: 'cuit', valor: '20338889993', fichaId: 'f9' }],
    importacionesPadron: []
  };
}

/** Los mismos registros que fixtures/padron-prueba.xlsx y .xls: CUIL, Apellido y nombre, Movimiento, Fecha, Motivo, Aporte y Período. */
const ENCABEZADO = ['CUIL', 'Apellido y nombre', 'Movimiento', 'Fecha', 'Motivo', 'Aporte', 'Periodo'];
const REGISTROS = [
  ['27281112223', 'SUAREZ MARTA', '', '', '', '25.000,00', '11/2026'], //                    continúa: el aporte sube de $ 20.000 a $ 25.000
  ['20302223336', 'ACOSTA CARLOS', 'B', '15/11/2026', '02', '', '11/2026'], //              baja por cese laboral
  ['27313334444', 'LOPEZ ANA', 'A', '01/11/2026', '', '31.000,00', '11/2026'], //           coincide con la Ficha aprobada FI-000001
  ['20294445553', 'RIVAS JORGE', 'A', '05/11/2026', '', '19.500,00', '11/2026'], //         reingreso (estaba de baja)
  ['27325556663', 'BENITEZ SOFIA', 'A', '03/11/2026', '', '28.000,00', '11/2026'], //       error: está activa en Celius
  ['20412345674', 'MUÑOZ MATIAS EZEQUIEL', 'A', '10/11/2026', '', '23.450,00', '11/2026'], // alta sin ficha previa
  ['27423456782', 'DE LA FUENTE, LUCIA BELEN', 'A', '12/11/2026', '', '15.200,00', '11/2026'], // alta sin ficha, por debajo del mínimo PMO
  ['20367778885', 'GARCIA PEDRO', 'A', '08/11/2026', '', '18.000,00', '11/2026'], //        error: CUIL inválido
  ['20412345674', 'MUÑOZ MATIAS EZEQUIEL', 'A', '10/11/2026', '', '23.450,00', '11/2026'], // error: duplicado
  ['20338889993', 'ROMERO LUIS', 'A', '09/11/2026', '', '40.000,00', '11/2026'], //         error: lista negra
  ['27349990003', 'VEGA CLARA', 'A', '11/11/2026', '', '35.000,00', '11/2026'], //          error: Ficha en curso
  ['20351110008', 'MOLINA RAUL', 'B', '20/11/2026', 'Renuncia', '', '11/2026'], //          error: baja de alguien que no está
  ['27382221112', '', 'A', '14/11/2026', '', '21.000,00', '11/2026'] //                     error: falta el apellido y nombre
];
const ESPERADO = [
  ['27281112223', 'continua', 'cambioAporte'], ['20302223336', 'baja', 'efectiva'], ['27313334444', 'alta', 'ficha'], ['20294445553', 'alta', 'reingreso'],
  ['27325556663', 'error', 'otraUnidad'], ['20412345674', 'alta', 'sinFicha'], ['27423456782', 'alta', 'sinFicha'], ['20367778885', 'error', 'cuil'],
  ['20412345674', 'error', 'duplicado'], ['20338889993', 'error', 'listaNegra'], ['27349990003', 'error', 'fichaEnCurso'], ['20351110008', 'error', 'noEsta'],
  ['27382221112', 'error', 'columna']
];
const delimitado = (d) => `${[ENCABEZADO].concat(REGISTROS).map((f) => f.join(d)).join('\r\n')}\r\n`;
const comillas = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csvComas = () => `${[ENCABEZADO].concat(REGISTROS).map((f) => f.map(comillas).join(',')).join('\n')}\n`;
const html = () => `<html><head><meta charset="utf-8"></head><body><table>${[ENCABEZADO].concat(REGISTROS).map((f, i) => `<tr>${f.map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table></body></html>`;
/** Ancho fijo con el diseño de registro de ejemplo (114 caracteres por línea). */
function anchoFijo() {
  const dz = P.DISENOS[0];
  const largo = (c) => dz.campos.find((x) => x.campo === c).largo;
  const izq = (v, c) => String(v).slice(0, largo(c)).padEnd(largo(c), ' ');
  const ceros = (v, c) => (v === '' ? ''.padEnd(largo(c), ' ') : String(v).padStart(largo(c), '0'));
  const aaaammdd = (s) => (s ? s.split('/').reverse().join('') : '');
  const centavos = (s) => (s ? String(Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100)) : '');
  const lineas = REGISTROS.map(([cuil, nombre, mov, fecha, motivo, aporte]) => [
    izq(cuil, 'cuil'), izq('', 'tipoDoc'), izq('', 'dni'), izq(nombre, 'apellidoNombre'), izq('', 'sexo'), izq('', 'nacimiento'), izq('00', 'parentesco'), izq('', 'cuitEmpleador'),
    izq(mov || ' ', 'movimiento'), izq(aaaammdd(fecha), 'fecha'), izq(/^\d+$/.test(motivo) ? motivo : '', 'motivo'), ceros(centavos(aporte), 'aporte'), ceros(aporte ? '1' : '', 'capitas'), izq('202611', 'periodo')
  ].join(''));
  lineas.forEach((l) => assert.equal(l.length, dz.largo));
  return `${lineas.join('\r\n')}\r\n`;
}
const VARIANTES = [
  { nombre: 'padron.txt', formato: 'txt', detalle: /punto y coma/, bytes: () => Buffer.from(delimitado(';'), 'utf8') },
  { nombre: 'padron.txt', formato: 'txt', detalle: /barra vertical.*(Windows|1252|Latin)/i, bytes: () => Buffer.from(delimitado('|'), 'latin1') },
  { nombre: 'padron.txt', formato: 'txt', detalle: /tabulaci.n.*UTF-16/, bytes: () => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(delimitado('\t'), 'utf16le')]) },
  { nombre: 'padron.csv', formato: 'csv', detalle: /CSV separado por comas/, bytes: () => Buffer.from(csvComas(), 'utf8') },
  { nombre: 'padron.txt', formato: 'txt', detalle: /ancho fijo/i, bytes: () => Buffer.from(anchoFijo(), 'latin1') },
  { nombre: 'padron.xls', formato: 'html', detalle: /HTML/i, bytes: () => Buffer.from(html(), 'utf8') },
  { nombre: 'padron-prueba.xlsx', formato: 'xlsx', detalle: /Excel \(\.xlsx\).*Padron Noviembre/, bytes: () => fs.readFileSync(path.join(FIX, 'padron-prueba.xlsx')) },
  { nombre: 'padron-prueba.xls', formato: 'xls', detalle: /Excel 97-2003.*Padron Noviembre/, bytes: () => fs.readFileSync(path.join(FIX, 'padron-prueba.xls')) }
];
const clases = (filas) => filas.map((f) => [f.cuil || f.cuilArchivo, f.clase, f.subtipo]);
const sinLista = (r) => Object.assign({}, r, { aportes: Object.assign({}, r.aportes, { bajoMinimoLista: r.aportes.bajoMinimoLista.map((x) => x.cuil) }) });
let secuencia = 0;
const nuevoId = (p) => `${p}-t${++secuencia}`;
const USUARIO = { id: 'u-admin', nombre: 'Diego Andrés Romano', usuario: 'admin' };

/* ---------- Lectura y cruce ---------- */
test('lee el mismo padrón en TXT (; | tabulación), CSV con comillas, ancho fijo, HTML, Excel .xlsx y .xls, y clasifica igual cada registro', async () => {
  let referencia = null;
  for (const v of VARIANTES) {
    const r = await P.previsualizar(padron(), Object.assign({ bytes: v.bytes(), nombre: v.nombre }, OPC));
    const quien = `${v.formato}: ${r.lectura.detalle}`;
    assert.equal(r.lectura.formato, v.formato, quien);
    assert.match(r.lectura.detalle, v.detalle, quien);
    assert.deepEqual(clases(r.resultado.filas), ESPERADO, quien);
    const alta = r.resultado.filas.find((f) => f.cuil === '20412345674' && f.clase === 'alta');
    assert.equal(alta.nombre, 'Matias Ezequiel Muñoz', `${quien}: nombre con la Ñ, sin importar la codificación`);
    assert.equal(r.resultado.filas.find((f) => f.cuil === '27423456782').nombre, 'Lucia Belen De la Fuente', `${quien}: «APELLIDO, NOMBRE»`);
    assert.equal(r.resultado.filas.find((f) => f.cuil === '20302223336').fecha, '2026-11-15', `${quien}: fecha de la baja`);
    const resumen = sinLista(r.resultado.resumen);
    if (!referencia) referencia = resumen;
    else assert.deepEqual(resumen, referencia, `${quien}: mismas tarjetas que el TXT`);
  }
});

test('vista previa: tarjetas (leídos, altas con y sin ficha, bajas por motivo, variación neta, aportes con alerta PMO) y errores aparte', async () => {
  const db = padron();
  const antes = JSON.stringify(db);
  const { resultado } = await P.previsualizar(db, Object.assign({ bytes: Buffer.from(delimitado(';')), nombre: 'padron.txt' }, OPC));
  assert.equal(JSON.stringify(db), antes, 'la vista previa no cambia nada');
  const r = resultado.resumen;
  assert.equal(r.leidos, 13);
  assert.deepEqual(r.altas, { total: 4, ficha: 1, sinFicha: 2, reingreso: 1 });
  assert.deepEqual([r.bajas.total, r.bajas.efectivas, r.bajas.motivos], [1, 1, [{ id: 'cese', nombre: 'Cese laboral', cantidad: 1 }]]);
  assert.deepEqual([r.continuan.total, r.continuan.cambioAporte], [1, 1]);
  assert.equal(r.errores.total, 7, 'los errores van aparte y no frenan el resto');
  assert.deepEqual(r.errores.porTipo.map((x) => x.tipo).sort(), ['columna', 'cuil', 'duplicado', 'fichaEnCurso', 'listaNegra', 'noEsta', 'otraUnidad']);
  assert.ok(r.errores.porTipo.every((x) => x.nombre && x.cantidad === 1));
  // 3 activos de Care Salud (la de Celius y el de baja no cuentan) + 2 altas sin ficha + 1 reingreso − 1 baja
  assert.deepEqual(r.variacion, { antes: 3, despues: 5, neta: 2, pct: 2 / 3 });
  // Aportes de altas y continúan: 25.000 + 31.000 + 19.500 + 23.450 + 15.200
  assert.deepEqual([r.aportes.total, r.aportes.registros, r.aportes.capitas, r.aportes.promedio, r.aportes.minimo, r.aportes.bajoMinimo], [114150, 5, 5, 22830, 17000, 1]);
  assert.deepEqual(r.aportes.bajoMinimoLista.map((x) => [x.cuil, x.porCapita]), [['27423456782', 15200]]);
  // Cada fila: CUIL/DNI, nombre, unidad/plan, aporte, estado anterior → nuevo y observación del cruce
  const fila = (cuil, clase) => resultado.filas.find((f) => (f.cuil || f.cuilArchivo) === cuil && (!clase || f.clase === clase));
  const ver = (f) => [f.nombre, f.plan, f.antes, f.despues];
  assert.deepEqual(ver(fila('27281112223')), ['Marta Suárez', 'Care Salud · Plan Único (PMO)', 'Activo', 'Activo']);
  assert.match(fila('27281112223').observacion, /El aporte sube \$ 5\.000 \(\+25 %\): antes \$ 20\.000\./);
  assert.deepEqual(ver(fila('20302223336')), ['Carlos Acosta', 'Care Salud · Plan Único (PMO)', 'Activo', 'Baja']);
  assert.match(fila('20302223336').observacion, /Baja desde el 15\/11\/2026 · motivo: cese laboral.*pendiente la baja de la credencial/);
  assert.deepEqual(ver(fila('27313334444')), ['Ana López', 'Care Salud · Plan Único (PMO)', 'Activo · por Ficha', 'Activo · confirmado']);
  assert.match(fila('27313334444').observacion, /Ficha FI-000001 aprobada/);
  assert.deepEqual(ver(fila('20294445553')), ['Jorge Rivas', 'Care Salud · Plan Único (PMO)', 'Baja', 'Activo']);
  assert.match(fila('20294445553').observacion, /Reingreso: estaba de baja desde el 30\/06\/2025 \(motivo: baja voluntaria\)/);
  assert.deepEqual(ver(fila('20412345674', 'alta')), ['Matias Ezequiel Muñoz', 'Care Salud · Plan Único (PMO)', '—', 'Activo']);
  assert.match(fila('20412345674', 'alta').observacion, /Alta sin ficha previa: entra al Plan Único \(PMO\) desde el 10\/11\/2026/);
  assert.match(fila('27423456782').observacion, /Aporte por cápita \(\$ 15\.200\) por debajo del mínimo PMO \(\$ 17\.000\)/);
  assert.ok(fila('27423456782').alertaPmo);
  // Errores: lo que pasó, sin cambios en el padrón
  assert.match(fila('27325556663').observacion, /activo en Celius/);
  assert.equal(fila('20367778885').cuil, '', 'CUIL inválido: no se usa para cruzar…');
  assert.equal(fila('20367778885').cuilArchivo, '20367778885', '…pero se muestra el que vino en el archivo');
  assert.match(fila('20367778885').observacion, /CUIL inválido/);
  assert.match(fila('20412345674', 'error').observacion, /Duplicado: el CUIL ya aparece en la línea 7/);
  assert.match(fila('20338889993').observacion, /lista negra/);
  assert.match(fila('27349990003').observacion, /Ficha FI-000002 en curso/);
  assert.match(fila('20351110008').observacion, /no está en el padrón/);
  assert.match(fila('27382221112').observacion, /Falta el apellido y nombre/);
  resultado.filas.filter((f) => f.clase === 'error').forEach((f) => assert.equal(f.despues, 'Sin cambios', f.observacion));
  resultado.filas.forEach((f) => { assert.ok(f.plan, `línea ${f.linea}: unidad/plan`); assert.ok(f.observacion, `línea ${f.linea}: observación`); });
});

test('confirmar: altas Activas con datos completos, bajas con fecha, motivo y «Pendiente baja de credencial», aportes al día y lote en el historial', async () => {
  const db = padron();
  const bytes = Buffer.from(delimitado(';'), 'latin1');
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const lote = await P.importar(db, Object.assign({ bytes, nombre: 'padron-care-202611.txt', hash, usuario: USUARIO, nuevoId, ahora: '2026-12-10T13:45:00.000Z' }, OPC));
  // Lote guardado con la trazabilidad completa
  assert.equal(db.importacionesPadron.length, 1);
  assert.equal(db.importacionesPadron[0], lote);
  assert.equal(lote.numero, 'LOT-000001');
  assert.deepEqual([lote.creadoEn, lote.usuario.nombre, lote.unidad, lote.unidadNombre, lote.periodo, lote.tipo, lote.tipoNombre], ['2026-12-10T13:45:00.000Z', 'Diego Andrés Romano', 'care', 'Care Salud', '2026-11', 'consolidado', 'Altas y Bajas (Consolidado)']);
  assert.match(lote.periodoNombre, /noviembre 2026/i);
  assert.deepEqual([lote.archivo.nombre, lote.archivo.tamano, lote.archivo.hash, lote.archivo.formato], ['padron-care-202611.txt', bytes.length, hash, 'txt']);
  assert.deepEqual(lote.aplicado, { en: '2026-12-10T13:45:00.000Z', altas: 2, confirmadas: 1, reingresos: 1, bajas: 1, aportes: 1 });
  assert.deepEqual([lote.filas.length, lote.recortadas], [13, 0]);
  assert.deepEqual([lote.resumen.altas.total, lote.resumen.bajas.total, lote.resumen.variacion.neta], [4, 1, 2]);
  assert.ok(lote.filas.every((f) => !('_r' in f)), 'el detalle guardado no lleva el registro crudo');
  // Altas nuevas: Activo, con la fecha del período y los datos completos
  const porCuit = (c) => db.afiliados.find((a) => a.cuit === c);
  assert.equal(db.afiliados.length, 7);
  const n1 = porCuit('20412345674');
  assert.deepEqual(
    [n1.numero, n1.apellido, n1.nombre, n1.dni, n1.sexo, n1.estado, n1.alta, n1.planId, n1.unidad, n1.modalidad, n1.registro, n1.medioPago, n1.pais, n1.origen],
    ['AF-010006', 'Muñoz', 'Matias Ezequiel', '41234567', 'M', 'activo', '2026-11-10', 'pl-care', 'care', 'unico', 'RENAS', 'Aportes', 'Argentina', 'padron']
  );
  assert.deepEqual([n1.padronArca.estado, n1.padronArca.lote, n1.ultimoAporte.monto, n1.historialPadron.map((x) => [x.movimiento, x.fecha])], ['confirmado', 'LOT-000001', 23450, [['alta', '2026-11-10']]]);
  assert.match(n1.notas, /Alta por el padrón de ARCA\/SSS · Care Salud · .* \(lote LOT-000001\)/);
  const n2 = porCuit('27423456782');
  assert.deepEqual([n2.numero, n2.apellido, n2.nombre, n2.sexo, n2.estado, n2.alta], ['AF-010007', 'De la Fuente', 'Lucia Belen', 'F', 'activo', '2026-11-12']);
  // Baja: fecha, motivo y la marca para la credencial
  const a2 = porCuit('20302223336');
  assert.deepEqual([a2.estado, a2.baja, a2.motivoBaja, a2.pendienteBajaCredencial], ['baja', '2026-11-15', 'Cese laboral', true]);
  assert.deepEqual([a2.bajaPadron.motivo, a2.bajaPadron.fecha, a2.bajaPadron.lote], ['Cese laboral', '2026-11-15', 'LOT-000001']);
  // Continúa: actualiza el último aporte; Ficha aprobada: queda confirmada; reingreso: vuelve a Activo
  assert.deepEqual([porCuit('27281112223').ultimoAporte.monto, porCuit('27281112223').padronArca.estado], [25000, 'confirmado']);
  assert.deepEqual([porCuit('27313334444').estado, porCuit('27313334444').padronArca.estado, porCuit('27313334444').ultimoAporte.monto], ['activo', 'confirmado', 31000]);
  const a4 = porCuit('20294445553');
  assert.deepEqual([a4.estado, a4.alta, a4.baja, a4.motivoBaja, a4.pendienteBajaCredencial], ['activo', '2026-11-05', '', '', false]);
  // Los errores no tocan el padrón
  const a5 = porCuit('27325556663');
  assert.deepEqual([a5.estado, a5.unidad, a5.padronArca], ['activo', 'celius', undefined]);
  assert.equal(db.afiliados.filter((a) => a.cuit === '20412345674').length, 1, 'el duplicado no da dos altas');
  ['20367778885', '20338889993', '27349990003', '20351110008', '27382221112'].forEach((c) => assert.equal(porCuit(c), undefined, c));
  // El mismo archivo otra vez: avisa y no repite nada
  const otra = await P.previsualizar(db, Object.assign({ bytes, nombre: 'padron-care-202611.txt', hash }, OPC));
  assert.ok(otra.resultado.avisos.some((x) => /ya se aplicó en el lote LOT-000001/.test(x)), otra.resultado.avisos.join(' | '));
  const r2 = otra.resultado.resumen;
  assert.deepEqual([r2.altas.total, r2.bajas.efectivas, r2.bajas.yaBaja, r2.variacion.neta], [0, 0, 1, 0]);
  const lote2 = P.importarLectura(db, P.leerTexto(delimitado(';')), Object.assign({ nombre: 'padron.txt', usuario: USUARIO, nuevoId }, OPC));
  assert.deepEqual([lote2.numero, db.afiliados.length, db.importacionesPadron.length], ['LOT-000002', 7, 2]);
});

test('Solo Altas y Solo Bajas: lo que no corresponde al tipo va a errores sin frenar el resto', async () => {
  const bytes = Buffer.from(delimitado(';'));
  const altas = (await P.previsualizar(padron(), Object.assign({ bytes, nombre: 'p.txt' }, OPC, { tipo: 'altas' }))).resultado;
  assert.equal(altas.resumen.bajas.total, 0);
  assert.equal(altas.resumen.altas.total, 4);
  assert.deepEqual(altas.filas.filter((f) => f.subtipo === 'tipo').map((f) => f.cuil), ['20302223336', '20351110008'], 'las dos bajas');
  const bajas = (await P.previsualizar(padron(), Object.assign({ bytes, nombre: 'p.txt' }, OPC, { tipo: 'bajas' }))).resultado;
  assert.equal(bajas.resumen.altas.total, 0);
  assert.ok(bajas.resumen.bajas.efectivas >= 1);
  assert.ok(bajas.filas.filter((f) => f.subtipo === 'tipo').length >= 8, 'las altas van a errores');
});

test('archivo, unidad, período y tipo inválidos: un mensaje claro y nada cambia', async () => {
  const db = padron();
  const antes = JSON.stringify(db);
  const falla = (p, status, re) => assert.rejects(p, (e) => { assert.equal(e.status, status); assert.match(e.message, re); return true; });
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.alloc(0), nombre: 'vacio.txt' }, OPC)), 400, /vacío/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.from('%PDF-1.4 contenido binario'), nombre: 'padron.pdf' }, OPC)), 400, /columna de CUIL ni de DNI/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.alloc(P.MAX_BYTES + 1, 0x41), nombre: 'grande.txt' }, OPC)), 413, /15 MB/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.from(delimitado(';')), nombre: 'p.txt' }, OPC, { unidad: 'otra' })), 400, /Care Salud, Celius o MyC/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.from(delimitado(';')), nombre: 'p.txt' }, OPC, { periodo: '2027-06' })), 400, /dos meses/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.from(delimitado(';')), nombre: 'p.txt' }, OPC, { periodo: '11/2026' })), 400, /mes y año/);
  await falla(P.previsualizar(db, Object.assign({ bytes: Buffer.from(delimitado(';')), nombre: 'p.txt' }, OPC, { tipo: 'todo' })), 400, /Solo Altas o Solo Bajas/);
  assert.equal(JSON.stringify(db), antes);
});

/* ---------- Archivo de ejemplo y datos de demostración ---------- */
test('archivo de ejemplo ARCA/SSS: ancho fijo, sin fechas futuras, con altas, bajas, continúan y errores en las tres unidades', async () => {
  const demo = require('../js/core/demo.js');
  const db = demo.generar({ hoy: HOY });
  for (const unidad of ['care', 'celius', 'myc']) {
    for (const periodo of ['2026-11', '2026-12']) {
      const o = { unidad, periodo, tipo: 'consolidado', hoy: HOY };
      const ej = P.ejemplo(db, o);
      assert.equal(ej.nombre, `padron-arca-sss-${unidad}-${periodo.replace('-', '')}-ejemplo.txt`);
      assert.equal(P.ejemplo(db, o).texto, ej.texto, 'siempre el mismo para la misma unidad y período');
      const { lectura, resultado } = await P.previsualizar(db, Object.assign({ bytes: ej.texto, nombre: ej.nombre }, o));
      assert.match(lectura.detalle, /ancho fijo/i);
      const r = resultado.resumen;
      const quien = `${unidad} ${periodo}`;
      assert.ok(r.altas.total > 0 && r.bajas.total > 0 && r.continuan.total > 0 && r.errores.total > 0, `${quien}: ${JSON.stringify([r.altas.total, r.bajas.total, r.continuan.total, r.errores.total])}`);
      resultado.filas.forEach((f) => {
        assert.ok(f.fecha <= HOY, `${quien} línea ${f.linea}: fecha futura ${f.fecha}`);
        assert.ok(f.fecha.slice(0, 7) === periodo, `${quien} línea ${f.linea}: fecha fuera del período ${f.fecha}`);
      });
    }
    const soloAltas = (await P.previsualizar(db, Object.assign({ bytes: P.ejemplo(db, { unidad, periodo: '2026-12', tipo: 'altas', hoy: HOY }).texto, nombre: 'a.txt' }, { unidad, periodo: '2026-12', tipo: 'altas', hoy: HOY }))).resultado.resumen;
    const soloBajas = (await P.previsualizar(db, Object.assign({ bytes: P.ejemplo(db, { unidad, periodo: '2026-12', tipo: 'bajas', hoy: HOY }).texto, nombre: 'b.txt' }, { unidad, periodo: '2026-12', tipo: 'bajas', hoy: HOY }))).resultado.resumen;
    assert.ok(soloAltas.altas.total > 0 && soloAltas.bajas.total === 0, `${unidad}: Solo Altas`);
    assert.ok(soloBajas.bajas.total > 0 && soloBajas.altas.total === 0, `${unidad}: Solo Bajas`);
  }
});

test('datos de demostración: lotes ya aplicados en el historial y afiliados sin casilleros vacíos', () => {
  const demo = require('../js/core/demo.js');
  const db = demo.generar({ hoy: HOY });
  const lotes = db.importacionesPadron;
  assert.ok(lotes.length >= 3, 'hay historial para mostrar');
  const unidades = new Set();
  lotes.forEach((l, i) => {
    unidades.add(l.unidad);
    assert.equal(l.numero, `LOT-${String(i + 1).padStart(6, '0')}`);
    assert.ok(l.creadoEn && l.usuario.nombre && l.unidadNombre && l.periodoNombre && l.tipoNombre && l.archivo.nombre && l.archivo.hash, l.numero);
    assert.ok(l.aplicado && l.aplicado.en, `${l.numero}: aplicado`);
    const v = l.resumen.variacion;
    assert.equal(v.despues, v.antes + v.neta, `${l.numero}: variación`);
    // Sin porcentajes absurdos: si la unidad arrancaba vacía, la variación va sin porcentaje («+12 afiliados»)
    assert.ok(v.antes > 0 ? Math.abs(v.pct) < 0.5 : v.pct === null, `${l.numero}: ${v.antes} → ${v.despues} (${v.pct})`);
    l.filas.forEach((f) => assert.ok(f.plan && f.observacion && f.antes && f.despues, `${l.numero} línea ${f.linea}`));
  });
  assert.deepEqual([...unidades].sort(), ['care', 'celius', 'myc'], 'un lote por unidad');
  const delPadron = db.afiliados.filter((a) => a.origen === 'padron');
  assert.ok(delPadron.length > 0, 'altas sin ficha previa');
  delPadron.forEach((a) => {
    ['numero', 'nombre', 'apellido', 'dni', 'cuit', 'planId', 'alta', 'estado', 'unidad', 'modalidad', 'medioPago', 'pais'].forEach((k) => assert.ok(a[k], `${a.numero}: ${k}`));
    assert.ok(db.planes.some((p) => p.id === a.planId && p.unidad === a.unidad), `${a.numero}: plan de su unidad`);
  });
  const bajas = db.afiliados.filter((a) => a.bajaPadron);
  assert.ok(bajas.length > 0, 'bajas informadas por el padrón');
  bajas.forEach((a) => assert.deepEqual([a.estado, !!a.baja, !!a.motivoBaja, a.pendienteBajaCredencial], ['baja', true, true, true], a.numero));
  // Nadie quedó con una fecha de alta posterior al período del lote que lo confirmó
  db.afiliados.filter((a) => a.padronArca && a.padronArca.periodo).forEach((a) => assert.ok(a.alta <= fechas.ultimoDia(a.padronArca.periodo) || a.estado === 'baja', `${a.numero}: alta ${a.alta} en el lote de ${a.padronArca.periodo}`));
});

/* ---------- Permisos ---------- */
test('permisos: opera Dirección; consulta Contabilidad (los dos roles que ven Afiliados); el resto no ve el historial y nadie lo escribe por la vía general', () => {
  const demo = require('../js/core/demo.js');
  const db = demo.generar({ hoy: HOY });
  const roles = Object.keys(modelo.ROLES);
  assert.deepEqual(roles.filter(P.puedeImportar), ['admin']);
  assert.deepEqual(roles.filter(P.veImportador).sort(), ['admin', 'contable']);
  assert.deepEqual(roles.filter(P.veImportador), roles.filter(modelo.veAfiliados), 'el importador es una pestaña de Afiliados');
  roles.forEach((rol) => {
    const vista = modelo.filtrar(db, rol, { id: `u-${rol}`, rol });
    const lotes = vista.importacionesPadron || [];
    assert.equal(lotes.length, P.veImportador(rol) ? db.importacionesPadron.length : 0, rol);
    assert.equal(modelo.puedeEscribir(rol, 'importacionesPadron'), false, `${rol}: solo el servidor escribe el historial`);
  });
  assert.ok(modelo.SOLO_SERVIDOR.includes('importacionesPadron'));
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-padron-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_ADMIN_NOMBRE: 'Diego Andrés Romano' });
const mensajeria = require('../server/mensajeria.js');
mensajeria.enviarCodigo = async () => ({ modo: 'consola' });
mensajeria.enviarEmail = async () => ({ modo: 'smtp' });
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = { Origin: BASE };
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body !== undefined ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, data: tipo.includes('json') ? await r.json() : await r.text() };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}

test('servidor: solo Dirección aplica el lote (relee el archivo y deja quién, cuándo y qué); Contabilidad lo consulta', async (t) => {
  const { server, chat, credenciales, eventos, esperarRegistro, _db } = require('../server/server.js');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); eventos.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const sesion = {};
  for (const [u, rol, nombre] of [['com1', 'comercial', 'Comercial Uno'], ['pre1', 'prestaciones', 'Prestacional Uno'], ['con1', 'contable', 'Contable Uno'], ['bro1', 'broker', 'Broker Uno']]) {
    const r = await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, email: `${u}@example.com` } });
    assert.equal(r.status, 200, u);
    sesion[rol] = await ingresar(u, `clave-${u}-12345`);
  }
  // Padrón de Care Salud cargado por la vía general (planes y dos afiliados activos)
  const base = padron();
  const ops = base.planes.map((rec) => ({ op: 'insert', col: 'planes', rec })).concat(base.afiliados.slice(0, 2).map((rec) => ({ op: 'insert', col: 'afiliados', rec })));
  assert.equal((await pedir(admin, '/api/ops', { json: { ops } })).status, 200);

  const per = fechas.periodo(fechas.hoy());
  const dia = `01/${per.slice(5)}/${per.slice(0, 4)}`;
  const texto = [ENCABEZADO.join(';'), '27281112223;SUAREZ MARTA;;;;25.000,00;', `20302223336;ACOSTA CARLOS;B;${dia};02;;`, `20412345674;MUÑOZ MATIAS EZEQUIEL;A;${dia};;23.450,00;`, `27423456782;DE LA FUENTE, LUCIA BELEN;A;${dia};;15.200,00;`, `20367778885;GARCIA PEDRO;A;${dia};;18.000,00;`].join('\r\n');
  const bytes = Buffer.from(texto, 'latin1');
  const cuerpo = (o = {}, archivo = {}) => ({ json: Object.assign({ unidad: 'care', periodo: per, tipo: 'consolidado', archivo: Object.assign({ nombre: 'padron-care.txt', contenido: bytes.toString('base64') }, archivo) }, o) });

  // Contabilidad (consulta), Comercial, Prestacional y el broker: no aplican nada
  for (const rol of ['comercial', 'prestaciones', 'contable', 'broker']) {
    const r = await pedir(sesion[rol], '/api/padron/lotes', cuerpo());
    assert.equal(r.status, 403, rol);
  }
  assert.match((await pedir(sesion.comercial, '/api/padron/lotes', cuerpo())).data.error || '', /Solo Dirección y administración/);
  assert.doesNotMatch((await pedir(sesion.comercial, '/api/padron/lotes', cuerpo())).data.error || '', /Tu rol lo puede consultar/);
  assert.match((await pedir(sesion.contable, '/api/padron/lotes', cuerpo())).data.error || '', /Solo Dirección y administración.*Tu rol lo puede consultar/);
  assert.equal((await pedir(null, '/api/padron/lotes', cuerpo())).status, 401, 'sin sesión');
  // Pedidos mal armados: mensaje claro
  const mal = async (o, archivo, re) => { const r = await pedir(admin, '/api/padron/lotes', cuerpo(o, archivo)); assert.equal(r.status, 400, JSON.stringify(r.data)); assert.match(r.data.error, re); };
  await mal({}, { contenido: '' }, /Falta el archivo/);
  await mal({ unidad: 'otra' }, {}, /unidad de negocio/);
  await mal({ periodo: '2099-01' }, {}, /dos meses/);
  await mal({ tipo: 'todo' }, {}, /tipo de padrón/);
  await mal({}, { nombre: 'padron.pdf', contenido: Buffer.from('%PDF-1.4 binario').toString('base64') }, /columna de CUIL ni de DNI/);
  assert.equal((_db().importacionesPadron || []).length, 0, 'nada se guardó');
  assert.equal(_db().afiliados.length, 2);

  // Dirección: el servidor relee el archivo, cruza, aplica y guarda el lote
  const r = await pedir(admin, '/api/padron/lotes', cuerpo());
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const lote = r.data.lote;
  assert.equal(lote.numero, 'LOT-000001');
  assert.deepEqual([lote.usuario.nombre, lote.usuario.usuario, lote.unidadNombre, lote.periodo, lote.tipoNombre], ['Diego Andrés Romano', 'admin', 'Care Salud', per, 'Altas y Bajas (Consolidado)']);
  assert.deepEqual([lote.archivo.nombre, lote.archivo.tamano, lote.archivo.hash], ['padron-care.txt', bytes.length, crypto.createHash('sha256').update(bytes).digest('hex')]);
  const s = lote.resumen;
  assert.deepEqual([s.leidos, s.altas.sinFicha, s.bajas.efectivas, s.continuan.cambioAporte, s.errores.total, s.aportes.bajoMinimo], [5, 2, 1, 1, 1, 1]);
  assert.deepEqual([s.variacion.antes, s.variacion.despues, s.variacion.neta], [2, 3, 1]);
  assert.deepEqual(lote.aplicado.altas + lote.aplicado.bajas + lote.aplicado.aportes, 4);
  const db = _db();
  assert.equal(db.importacionesPadron.length, 1);
  const porCuit = (c) => db.afiliados.find((a) => a.cuit === c);
  assert.deepEqual([porCuit('20412345674').apellido, porCuit('20412345674').estado, porCuit('20412345674').origen], ['Muñoz', 'activo', 'padron'], 'archivo en Windows-1252');
  assert.deepEqual([porCuit('20302223336').estado, porCuit('20302223336').pendienteBajaCredencial, porCuit('20302223336').motivoBaja], ['baja', true, 'Cese laboral']);
  assert.equal(porCuit('27281112223').ultimoAporte.monto, 25000);

  // Nadie escribe ni borra el historial por la vía general (ni Dirección)
  const op = await pedir(admin, '/api/ops', { json: { ops: [{ op: 'delete', col: 'importacionesPadron', id: lote.id }] } });
  assert.notEqual(op.status, 200, 'no se borra un lote');
  const op2 = await pedir(admin, '/api/ops', { json: { ops: [{ op: 'insert', col: 'importacionesPadron', rec: { id: 'lot-x', numero: 'LOT-999999' } }] } });
  assert.notEqual(op2.status, 200, 'no se inventa un lote');
  assert.equal(_db().importacionesPadron.length, 1);

  // El historial: Dirección y Contabilidad lo ven; Comercial, Prestacional y el broker, no
  for (const [quien, cookie, ve] of [['admin', admin, 1], ['contable', sesion.contable, 1], ['comercial', sesion.comercial, 0], ['prestaciones', sesion.prestaciones, 0], ['broker', sesion.broker, 0]]) {
    const datos = await pedir(cookie, '/api/datos');
    assert.equal(datos.status, 200, quien);
    assert.equal((datos.data.importacionesPadron || []).length, ve, quien);
  }

  // El mismo archivo otra vez: se guarda como otro lote, con el aviso, y no repite altas ni bajas
  const r2 = await pedir(admin, '/api/padron/lotes', cuerpo());
  assert.equal(r2.status, 201);
  assert.equal(r2.data.lote.numero, 'LOT-000002');
  assert.ok(r2.data.lote.avisos.some((x) => /ya se aplicó en el lote LOT-000001/.test(x)));
  assert.deepEqual([r2.data.lote.aplicado.altas, r2.data.lote.aplicado.bajas, r2.data.lote.resumen.variacion.neta], [0, 0, 0]);
  assert.equal(_db().afiliados.length, 4);
});
