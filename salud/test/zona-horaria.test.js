/* Pruebas y servidor con la misma hora.
   server/server.js usa la hora de Argentina cuando la máquina no tiene una zona horaria
   configurada (TZ). Si un archivo de prueba calcula «hoy» antes de cargar el servidor sin fijar
   esa misma zona, entre las 21 y las 24 de Argentina la prueba y el servidor quedan en días
   distintos (la fecha UTC ya es la del día siguiente) y la prueba falla solo a esas horas.
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const leer = (archivo) => fs.readFileSync(path.join(RAIZ, archivo), 'utf8');
const ZONA_RE = /^process\.env\.TZ = process\.env\.TZ \|\| '([^']+)';$/m;

test('el servidor fija la hora de Argentina cuando la máquina no tiene zona horaria', () => {
  const m = leer('server/server.js').match(ZONA_RE);
  assert.ok(m, 'server/server.js define la zona horaria por defecto');
  assert.equal(m[1], 'America/Argentina/Buenos_Aires');
});

test('cada archivo de prueba que carga el servidor fija la misma zona antes de cargar nada', () => {
  const zonaServidor = leer('server/server.js').match(ZONA_RE)[0];
  const archivos = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).sort();
  const cargan = archivos.filter((f) => /require\('\.\.\/server\/server\.js'\)/.test(leer(`test/${f}`)));
  assert.ok(cargan.length >= 5, 'hay pruebas que cargan el servidor');
  const mal = cargan.filter((f) => {
    const src = leer(`test/${f}`);
    const zona = src.indexOf(zonaServidor);
    const primerRequire = src.search(/\brequire\(/);
    return zona < 0 || zona > primerRequire;
  });
  assert.deepEqual(mal, [], 'agregar al principio, antes de los require, la misma línea de server/server.js');
});
