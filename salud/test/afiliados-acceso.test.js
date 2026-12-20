/* Afiliados (cuotas, altas y bajas, facturación estimada y exportación del padrón): solo Dirección y administración
   y Contabilidad y finanzas. Y las pestañas y tarjetas de Credenciales cambian de sección sin volver arriba. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const modelo = require('../js/core/modelo.js');
const H = require('../js/core/herramientas.js');

const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const ROLES = Object.keys(modelo.ROLES);

test('Afiliados: solo Dirección y administración y Contabilidad y finanzas', () => {
  assert.deepEqual(ROLES.filter(modelo.veAfiliados), ['admin', 'contable']);
  ['credenciales', 'rrhh', 'prestaciones', 'legales', 'medico', 'telemedico', 'auditor', 'comercial', 'broker', 'consulta'].forEach((rol) => {
    assert.ok(modelo.ROLES[rol], `existe el rol ${rol}`);
    assert.equal(modelo.veAfiliados(rol), false, rol);
  });
  // Ningún menú propio de un rol lleva a Afiliados ni a su importador
  ROLES.forEach((rol) => (modelo.ROLES[rol].menu || []).forEach((g) => g.items.forEach((it) => {
    const r = typeof it === 'string' ? it : it.href;
    assert.ok(!/^afiliados/.test(r), `${rol}: ${r}`);
  })));
});

test('menú lateral: el enlace a Afiliados es solo de Dirección y Contabilidad, y no queda otro acceso al importador', () => {
  const html = leer('panel.html');
  const enlaces = html.match(/<a class="side-link"[^>]*data-route="afiliados"[^>]*>/g) || [];
  assert.equal(enlaces.length, 1, enlaces.join('\n'));
  assert.match(enlaces[0], /data-roles="admin contable"/);
  assert.doesNotMatch(html, /href="#afiliados-importar"/);
  // La pantalla decide lo mismo si se escribe la dirección a mano, con su propio aviso
  const vista = leer('js/vistas/afiliados.js');
  assert.match(vista, /accesible: \(sub\) => modelo\.veAfiliados\(datos\.rol\)/);
  assert.match(vista, /sinAcceso: 'Afiliados \(cuotas, altas y bajas del mes, facturación estimada y exportación del padrón\) es solo para Dirección y administración y Contabilidad y finanzas\.'/);
  // Los enlaces de otras pantallas (por ejemplo, el CRM) no navegan a Afiliados: avisan
  const app = leer('js/app.js');
  assert.match(app, /if \(!v \|\| !v\.sinAcceso \|\| puedeAbrir\(nombre, resto\.join\('-'\)\)\) return;\s*e\.preventDefault\(\);/);
});

test('Credenciales digitales y Padrón general (cobertura) no tienen enlaces a Afiliados', () => {
  ['js/vistas/credenciales.js', 'js/credencial-alta-ui.js', 'js/vistas/padron-general.js', 'js/papeles-afiliado.js', 'js/credencial-ui.js'].forEach((rel) => {
    assert.doesNotMatch(leer(rel), /#afiliados/, rel);
  });
});

test('asistente: los datos de Afiliados solo llegan a Dirección y Contabilidad', () => {
  const db = { afiliados: [], planes: [], oportunidades: [] };
  const hoy = '2026-12-20';
  ROLES.forEach((rol) => {
    const nombres = H.herramientasPara(rol).map((t) => t.name);
    assert.equal(nombres.includes('buscar_afiliados'), modelo.veAfiliados(rol), rol);
    if (!nombres.includes('resumen_comercial')) return;
    const r = H.ejecutar('resumen_comercial', {}, db, { rol, hoy });
    assert.ok(r.embudo, `${rol}: el embudo del CRM sigue`);
    ['afiliadosActivos', 'altas', 'bajas', 'facturacionMensualEstimada', 'cuotaPromedioPorCapita'].forEach((k) => assert.equal(k in r, modelo.veAfiliados(rol), `${rol}: ${k}`));
  });
  assert.throws(() => H.ejecutar('buscar_afiliados', {}, db, { rol: 'comercial', hoy }), /no está disponible/);
});

test('Credenciales: las pestañas y las tarjetas del circuito cambian de sección sin volver arriba', () => {
  const vista = leer('js/vistas/credenciales.js');
  assert.match(vista, /<nav class="tabs cred-tabs" data-mantener="cred-tabs"/);
  assert.match(vista, /<nav class="cred-circuito" aria-label="Circuito de altas" data-mantener="cred-circuito">/);
  assert.match(vista, /<div class="mt cred-panel">/);
  assert.match(leer('css/credenciales.css'), /\.cred-panel \{ min-height:/);
  const app = leer('js/app.js');
  // Con data-mantener, el bloque queda donde estaba; el resto de los cambios de pantalla sigue empezando desde arriba
  assert.match(app, /if \(cambio && !mantenerEnPantalla\(previa\)\) \{ root\.scrollTo\(0, 0\); viewEl\.focus\(\{ preventScroll: true \}\); \}/);
  assert.match(app, /root\.scrollTo\(0, root\.scrollY \+ zona\.getBoundingClientRect\(\)\.top - m\.top\);/);
});
