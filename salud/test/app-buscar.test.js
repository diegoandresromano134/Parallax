/* App del afiliado: se abre buscando a la persona por CUIL/CUIT o DNI (nunca por nombre), con una tarjeta de
   confirmación y tres ejemplos reales para probar. Todos los afiliados de prueba tienen DNI y CUIL/CUIT válidos. */
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const demo = require('../js/core/demo.js');
const C = require('../js/core/credenciales.js');
const V = require('../js/core/ventas.js');
const B = require('../js/core/app-buscar.js');

const HOY = '2026-12-20';
const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const dig = (s) => String(s || '').replace(/\D/g, '');

test('datos de prueba: cada titular y cada familiar tiene DNI y CUIL/CUIT válidos, sin números repetidos', () => {
  [demo.generar({ hoy: HOY }), demo.generar({ hoy: '2026-03-02' }), demo.generar()].forEach((db) => {
    const personas = db.afiliados.filter(C.esPersona);
    assert.ok(personas.length > 100);
    const dnis = [];
    personas.forEach((a) => {
      [a].concat(a.integrantes || []).forEach((p) => {
        const quien = `${a.numero} ${p.nombre}`;
        assert.ok(V.dniValido(p.dni), `DNI de ${quien}: ${p.dni}`);
        assert.ok(V.cuitValido(p.cuit), `CUIL/CUIT de ${quien}: ${p.cuit}`);
        assert.equal(V.dniDeCuit(p.cuit), V.dniNorm(p.dni), `el CUIL de ${quien} lleva su DNI`);
        assert.ok(p.sexo === 'F' || p.sexo === 'M', `sexo de ${quien}`);
        dnis.push(V.dniNorm(p.dni));
      });
    });
    assert.equal(new Set(dnis).size, dnis.length, 'ningún DNI se repite entre titulares y familiares');
  });
});

test('buscador: CUIL/CUIT o DNI con o sin guiones ni puntos, coincidencia exacta', () => {
  const db = demo.generar({ hoy: HOY });
  const a = db.afiliados.find((x) => C.esPersona(x) && x.estado === 'activo' && (x.integrantes || []).length >= 2);
  const cuil = dig(a.cuit);
  const dni = V.dniNorm(a.dni);
  const formas = [V.formatoCuit(cuil), cuil, dni, dni.replace(/\B(?=(\d{3})+(?!\d))/g, '.'), ` ${dni} `, `DNI ${dni}`, `CUIL: ${V.formatoCuit(cuil)}`];
  formas.forEach((t) => {
    const r = B.buscar(db, t);
    assert.ok(r.ok, t);
    assert.equal(r.afiliado.id, a.id, t);
    assert.equal(r.miembroId, a.id, t);
    assert.equal(r.titular, true, t);
  });
  assert.equal(B.buscar(db, cuil).por, 'cuil');
  assert.equal(B.buscar(db, dni).por, 'dni');
  // Un familiar se encuentra por su DNI o su CUIL y abre la App de su titular
  const m = C.miembros(a).find((x) => !x.titular);
  [m.dni, m.datos.cuit, V.formatoCuit(m.datos.cuit)].forEach((t) => {
    const r = B.buscar(db, t);
    assert.ok(r.ok, t);
    assert.equal(r.afiliado.id, a.id);
    assert.equal(r.miembroId, m.miembroId);
    assert.equal(r.titular, false);
  });
  // Exacto: un dígito de más o de menos no encuentra a nadie
  assert.equal(B.buscar(db, dni.slice(0, -1) + String((Number(dni.slice(-1)) + 1) % 10)).afiliado === a, false);
});

test('buscador: nunca por nombre, y mensajes claros cuando no encuentra', () => {
  const db = demo.generar({ hoy: HOY });
  const a = db.afiliados.find((x) => C.esPersona(x) && x.estado === 'activo');
  ['Aguirre', `${a.nombre} ${a.apellido}`, a.apellido, 'Juan 123'].forEach((t) => {
    const r = B.buscar(db, t);
    assert.equal(r.ok, false, t);
    assert.equal(r.motivo, 'letras', t);
  });
  const no = B.buscar(db, '99999999');
  assert.deepEqual([no.ok, no.motivo, no.texto], [false, 'no', 'No se encontró ningún afiliado con ese CUIL/CUIT o DNI.']);
  const mal = B.buscar(db, '27-31245678-4'); // dígito verificador equivocado
  assert.equal(mal.motivo, 'no');
  assert.match(mal.ayuda, /no es un CUIL\/CUIT válido/);
  assert.equal(B.buscar(db, '12345').motivo, 'largo');
  assert.equal(B.buscar(db, '123456789').motivo, 'largo');
  assert.equal(B.buscar(db, '').motivo, 'vacio');
  assert.equal(B.buscar(db, ' - . ').motivo, 'vacio');
});

test('tarjeta de confirmación: nombre y apellido, CUIL/CUIT, DNI, unidad, grupo familiar y cobertura', () => {
  const db = demo.generar({ hoy: HOY });
  db.afiliados.filter(C.esPersona).forEach((a) => {
    C.miembros(a).forEach((m) => {
      const f = B.resumen(db, a, m.miembroId, HOY);
      assert.ok(f.nombre, `${a.numero} nombre`);
      assert.match(f.cuit, /^\d{2}-\d{8}-\d$/, `${a.numero} ${f.nombre}: CUIL/CUIT`);
      assert.match(f.dni, /^\d{1,2}\.\d{3}\.\d{3}$/, `${a.numero} ${f.nombre}: DNI`);
      assert.ok(['Care Salud', 'Celius', 'MyC'].includes(f.unidad), f.unidad);
      assert.equal(f.personas, C.miembros(a).length);
      assert.ok(f.cobertura && f.cobertura.texto && f.cobertura.tono, `${a.numero}: cobertura`);
    });
  });
  const celius = db.afiliados.find((a) => C.esPersona(a) && a.unidad === 'celius');
  assert.equal(B.resumen(db, celius, celius.id, HOY).unidad, 'Celius');
  const myc = db.afiliados.find((a) => C.esPersona(a) && a.unidad === 'myc');
  assert.equal(B.resumen(db, myc, myc.id, HOY).unidad, 'MyC');
});

test('ejemplos para probar: uno activo, uno provisorio o por vencer y uno suspendido, reales y encontrables', () => {
  [demo.generar({ hoy: HOY }), demo.generar()].forEach((db) => {
    const ej = B.ejemplos(db);
    assert.deepEqual(ej.map((x) => x.clave).map((k) => (k === 'por_vencer' ? 'provisorio' : k)), ['activo', 'provisorio', 'suspendido']);
    ej.forEach((x) => {
      const r = B.buscar(db, x.valor);
      assert.ok(r.ok, x.valor);
      assert.equal(r.afiliado.id, x.afiliadoId);
      assert.equal(r.miembroId, x.miembroId);
      const f = B.resumen(db, r.afiliado, r.miembroId);
      if (x.clave === 'activo') assert.equal(f.cobertura.clave, 'definitivo');
      if (x.clave === 'provisorio') assert.equal(f.cobertura.clave, 'provisorio');
      if (x.clave === 'por_vencer') assert.equal(f.credencial, 'por_vencer');
      if (x.clave === 'suspendido') assert.equal(f.cobertura.clave, 'suspendido');
    });
    // Escritos de distintas formas: CUIL con guiones, DNI con puntos y CUIL sin guiones
    assert.match(ej[0].valor, /^\d{2}-\d{8}-\d$/);
    assert.match(ej[1].valor, /^\d{1,2}\.\d{3}\.\d{3}$/);
    assert.match(ej[2].valor, /^\d{11}$/);
  });
});

test('pantalla: sin lista desplegable, con buscador (botón y Enter), ejemplos y tarjeta; el celular no cambia', () => {
  const vista = leer('js/vistas/app-afiliado.js');
  assert.doesNotMatch(vista, /<select/);
  assert.doesNotMatch(vista, /app-titular|elegirInicial/);
  assert.match(vista, /id="app-doc"[^>]*data-enter="app-buscar"/);
  assert.match(vista, /data-action="app-buscar"/);
  assert.match(vista, /data-action="app-ejemplo" data-doc=/);
  assert.match(vista, /Ejemplos para probar/);
  assert.match(vista, /tarjetaHallada\(hallado\)/);
  // Siguen el modo sin señal, el validador del prestador y el QR y el token del celular
  assert.match(vista, /data-change="app-offline"/);
  assert.match(vista, /Simular el teléfono sin señal/);
  assert.match(vista, /href="#validador"/);
  assert.match(vista, /UI\(\)\.qrVivo\(/);
  assert.match(vista, /UI\(\)\.token\(box, t\.credencialId/);
  // El buscador se carga antes que la pantalla
  const html = leer('panel.html');
  assert.ok(html.indexOf('js/core/app-buscar.js') > html.indexOf('js/core/credenciales-alta.js'));
  assert.ok(html.indexOf('js/core/app-buscar.js') < html.indexOf('js/vistas/app-afiliado.js'));
});
