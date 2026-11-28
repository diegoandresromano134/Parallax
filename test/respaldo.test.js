/* ==========================================================================
   PARALLAX · Pruebas de copias de seguridad y del cliente SMTP
   ========================================================================== */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearRespaldo, restaurar } = require('../server/respaldo.js');

function carpetaConDatos() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-bk-'));
  fs.mkdirSync(path.join(d, 'suite/cuentas/t_1/archivos'), { recursive: true });
  fs.writeFileSync(path.join(d, 'suite/cuentas.json'), '[{"id":"t_1"}]');
  fs.writeFileSync(path.join(d, 'suite/cuentas/t_1/db.json'), JSON.stringify({ locatarios: [{ id: 'l1', nombre: 'Ñandú ✓' }] }));
  fs.writeFileSync(path.join(d, 'suite/cuentas/t_1/archivos/doc_1'), Buffer.from([0, 1, 2, 3, 250, 251, 252]));
  return d;
}
const mismoContenido = (a, b) => ['suite/cuentas.json', 'suite/cuentas/t_1/db.json', 'suite/cuentas/t_1/archivos/doc_1'].every((f) => fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));

test('copia cifrada: se restaura idéntica y no contiene los datos en claro', () => {
  const datos = carpetaConDatos();
  const dest = path.join(datos, 'respaldos');
  const r = crearRespaldo({ dataDir: datos, destDir: dest, passphrase: 'clave-de-respaldo' });
  assert.ok(r.cifrado && r.archivo.endsWith('.tar.gz.enc'));
  const crudo = fs.readFileSync(r.archivo);
  assert.ok(!crudo.includes('Ñandú') && !crudo.includes('t_1'));
  assert.ok(!fs.readdirSync(dest).some((f) => f.endsWith('.tar.gz'))); // no queda la versión sin cifrar
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-rs-'));
  restaurar({ archivo: r.archivo, destDir: out, passphrase: 'clave-de-respaldo' });
  assert.ok(mismoContenido(datos, out));
  assert.ok(!fs.existsSync(path.join(out, 'respaldos'))); // no se incluyen copias anteriores
});

test('copia cifrada: contraseña incorrecta, falta de contraseña y archivo alterado fallan', () => {
  const datos = carpetaConDatos();
  const r = crearRespaldo({ dataDir: datos, destDir: path.join(datos, 'respaldos'), passphrase: 'correcta' });
  const nuevo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plx-rs-'));
  assert.throws(() => restaurar({ archivo: r.archivo, destDir: nuevo(), passphrase: 'incorrecta' }), /Contraseña incorrecta/);
  assert.throws(() => restaurar({ archivo: r.archivo, destDir: nuevo() }), /cifrado/);
  const b = fs.readFileSync(r.archivo);
  b[b.length - 40] ^= 0xff; // se daña un byte
  fs.writeFileSync(r.archivo, b);
  assert.throws(() => restaurar({ archivo: r.archivo, destDir: nuevo(), passphrase: 'correcta' }), /dañado|incorrecta/);
});

test('copia sin cifrar y retención: se conservan solo las N más nuevas', async () => {
  const datos = carpetaConDatos();
  const dest = path.join(datos, 'respaldos');
  for (let i = 0; i < 4; i++) {
    crearRespaldo({ dataDir: datos, destDir: dest, keep: 2 });
    await new Promise((r) => setTimeout(r, 1100)); // el nombre lleva segundos
  }
  const archivos = fs.readdirSync(dest).filter((f) => f.endsWith('.tar.gz'));
  assert.equal(archivos.length, 2);
  const estado = JSON.parse(fs.readFileSync(path.join(dest, 'estado.json'), 'utf8'));
  assert.equal(estado.cifrado, false);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-rs-'));
  restaurar({ archivo: path.join(dest, archivos.sort().pop()), destDir: out });
  assert.ok(mismoContenido(datos, out));
});

test('restaurar no pisa una carpeta con datos salvo que se fuerce', () => {
  const datos = carpetaConDatos();
  const r = crearRespaldo({ dataDir: datos, destDir: path.join(datos, 'respaldos') });
  const ocupada = carpetaConDatos();
  assert.throws(() => restaurar({ archivo: r.archivo, destDir: ocupada }), /no está vacía/);
  restaurar({ archivo: r.archivo, destDir: ocupada, forzar: true });
});
