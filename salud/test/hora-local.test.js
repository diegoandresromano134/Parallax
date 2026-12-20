/* Fechas y horas en la hora local.
   Los instantes se guardan en UTC («2026-12-20T01:55:00.000Z»). En la Argentina (UTC−3) ese
   registro es del 19/12/2026 a las 22:55: si una pantalla recorta el texto, muestra las 01:55
   del día 20, y todo lo que pasa entre las 21 y las 24 cae en el día siguiente.
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

// Estas pruebas miran la hora de Argentina, en cualquier máquina
process.env.TZ = 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fechas, embudo } = require('../js/core/calculos.js');
const F = require('../js/core/firmas.js');
const A = require('../js/core/atencion.js');
const J = require('../js/core/juridico.js');
const modelo = require('../js/core/modelo.js');

const NOCHE = '2026-12-20T01:55:00.000Z'; // 19/12/2026 22:55 en la Argentina

test('un instante guardado en UTC se muestra con su día y su hora de Argentina', () => {
  assert.equal(fechas.dia(NOCHE), '2026-12-19');
  assert.equal(fechas.hora(NOCHE), '22:55');
  assert.equal(fechas.fechaHora(NOCHE), '19/12/2026 22:55');
  assert.equal(fechas.fechaHora(new Date(NOCHE)), '19/12/2026 22:55');
  // Los bordes: 23:59 todavía es el 19; a las 00:00 ya es el 20
  assert.equal(fechas.fechaHora('2026-12-20T02:59:59.999Z'), '19/12/2026 23:59');
  assert.equal(fechas.fechaHora('2026-12-20T03:00:00.000Z'), '20/12/2026 00:00');
  // Fin de año y fin de mes
  assert.equal(fechas.fechaHora('2027-01-01T02:30:00.000Z'), '31/12/2026 23:30');
  assert.equal(fechas.dia('2026-12-01T01:30:00.000Z'), '2026-11-30');
});

test('una fecha simple no se corre de día y lo que no es una fecha queda vacío', () => {
  assert.equal(fechas.dia('2026-12-19'), '2026-12-19');
  assert.equal(fechas.hora('2026-12-19'), '');
  assert.equal(fechas.fechaHora('2026-12-19'), '19/12/2026');
  // La hora que se escribe en un formulario (sin zona) ya es local
  assert.equal(fechas.fechaHora('2026-12-19T22:55'), '19/12/2026 22:55');
  for (const x of ['', null, undefined, 'basura']) {
    assert.equal(fechas.dia(x), '', String(x));
    assert.equal(fechas.hora(x), '', String(x));
    assert.equal(fechas.fechaHora(x), '', String(x));
  }
});

test('los contadores del día y del mes usan el día local del instante', () => {
  // Autorización pedida el 19 a las 22:55: el 26 hace 7 días (con el día UTC daba 6)
  assert.equal(A.diasDesde(NOCHE, '2026-12-26'), 7);

  // Firmas de la Dirección médica: la del 30/11 a las 22:30 es de noviembre
  const db = modelo.baseVacia();
  db.firmas.push(
    { id: 'f1', tipo: 'compra', refId: 'g1', estado: 'firmada', resumen: { importe: 100 }, firma: { firmadoEn: '2026-12-01T01:30:00.000Z' } },
    { id: 'f2', tipo: 'compra', refId: 'g2', estado: 'firmada', resumen: { importe: 200 }, firma: { firmadoEn: '2026-12-01T03:30:00.000Z' } }
  );
  assert.equal(F.resumen(db, '2026-11-20').firmadasMes, 1);
  assert.equal(F.resumen(db, '2026-12-15').firmadasMes, 1);
  assert.equal(F.resumen(db, '2026-12-15').montoFirmadoMes, 200);

  // CRM: la venta cerrada el 30/11 a las 22:30 cuenta en noviembre, y el ciclo se mide en días locales
  const crm = modelo.baseVacia();
  crm.oportunidades.push({ id: 'o1', etapa: 'ganado', valorMensual: 1000, creadoEn: '2026-11-20T15:00:00.000Z', cerradaEn: '2026-12-01T01:30:00.000Z' });
  assert.equal(embudo(crm, '2026-11').ganadasMes, 1);
  assert.equal(embudo(crm, '2026-12').ganadasMes, 0);
  assert.equal(embudo(crm, '2026-11').cicloPromedioDias, 10, 'del 20/11 al 30/11');
});

test('el expediente que se abre desde una notificación de la noche empieza ese mismo día', () => {
  let k = 0;
  const nuevoId = (p) => `${p}_${++k}`;
  // Cédula que llega por el buzón el 19/12/2026 a las 22:30 de Argentina
  const n = J.nuevaNotificacion(modelo.baseVacia(), { origen: 'cedula', asunto: 'Cédula de notificación', texto: 'Se intima a contestar dentro del plazo de 5 días.' }, { nuevoId, ahora: '2026-12-20T01:30:00.000Z' });
  assert.equal(n.plazoRespuesta, '2026-12-24', 'el plazo para responder ya contaba desde el día local');
  const e = J.expedienteDesde(n, { nuevoId, hoy: '2026-12-21' });
  assert.equal(e.fechaInicio, '2026-12-19', 'con el día UTC el expediente empezaba el 20');
  assert.equal(e.plazos[0].fecha, '2026-12-24');
  assert.equal(e.actuaciones[0].fecha, '2026-12-21', 'la actuación de inicio es del día en que Legales lo abre');
  const abrir = (recibidaEn) => J.expedienteDesde({ id: 'ntl_x', tipo: 'amparo', origen: 'email', recibidaEn }, { nuevoId, hoy: '2026-12-21' }).fechaInicio;
  // 23:59 todavía es el 19; a las 00:00 ya es el 20; de día coinciden
  assert.equal(abrir('2026-12-20T02:59:59.999Z'), '2026-12-19');
  assert.equal(abrir('2026-12-20T03:00:00.000Z'), '2026-12-20');
  assert.equal(abrir('2026-12-19T13:00:00.000Z'), '2026-12-19');
  // Fin de mes y fin de año
  assert.equal(abrir('2026-12-01T01:30:00.000Z'), '2026-11-30');
  assert.equal(abrir('2027-01-01T02:30:00.000Z'), '2026-12-31');
  // Una fecha simple queda igual; sin fecha, el día en que se abre (antes quedaba «undefined»)
  assert.equal(abrir('2026-12-18'), '2026-12-18');
  for (const x of [undefined, null, '']) assert.equal(abrir(x), '2026-12-21', String(x));
});

test('ninguna pantalla recorta la fecha o la hora de un instante guardado', () => {
  const raiz = path.join(__dirname, '..');
  const listar = (dir) => fs.readdirSync(path.join(raiz, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return rel === 'js/lib' ? [] : listar(rel);
    return e.name.endsWith('.js') ? [rel] : [];
  });
  const patrones = [
    [/\.slice\(11, ?16\)/, 'recorta la hora: usar fechas.hora o h.fechaHora'],
    [/\bh\.fecha\((?:String\()?[\w.]+\)?\.slice\(0, ?10\)\)/, 'recorta el día: usar h.fecha(h.dia(x))']
  ];
  const mal = [];
  listar('js').concat(listar('server')).forEach((rel) => {
    fs.readFileSync(path.join(raiz, rel), 'utf8').split('\n').forEach((linea, i) => {
      patrones.forEach(([re, que]) => { if (re.test(linea)) mal.push(`${rel}:${i + 1} ${que}`); });
    });
  });
  assert.deepEqual(mal, [], 'recortar el texto da el día y la hora UTC (3 horas adelantados en la Argentina)');
});
