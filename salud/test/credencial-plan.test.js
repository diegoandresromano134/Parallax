/* Credencial digital: un plan con nombre largo («Plan Care Salud · Génesis Híbrido») no hace más ancha la tarjeta ni
   tapa el vínculo («Titular», «Cónyuge»…). Si no entra en un renglón al lado de la marca, pasa a dos, cortando solo
   entre sus partes, y la pastilla de dos renglones no mueve el resto de la tarjeta. Si aun así falta lugar, se acorta
   con «…» el nombre de la empresa. Está explicado en docs/credenciales-digitales.md, sección 3. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const raiz = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(raiz, 'css', 'credenciales.css'), 'utf8');

/** Lo que hay entre las llaves de la primera regla `selector { … }`. */
function regla(selector) {
  const i = css.indexOf(`${selector} {`);
  assert.ok(i >= 0, `falta la regla «${selector}»`);
  const j = css.indexOf('{', i);
  return css.slice(j + 1, css.indexOf('}', j));
}

/** La tarjeta del navegador (js/credencial-ui.js), cargada aparte con lo mínimo que usa. */
function cargarTarjeta() {
  const ctx = vm.createContext({});
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(raiz, 'js', 'lib', 'util.js'), 'utf8'), ctx, { filename: 'util.js' });
  ctx.SALUD.credenciales = require('../js/core/credenciales.js');
  ctx.SALUD.icon = () => '<svg></svg>';
  ctx.SALUD.ui = { empty: (texto) => `<p>${texto}</p>` };
  vm.runInContext(fs.readFileSync(path.join(raiz, 'js', 'credencial-ui.js'), 'utf8'), ctx, { filename: 'credencial-ui.js' });
  return ctx.SALUD.credUI.tarjeta;
}

const tarjeta = cargarTarjeta();
const base = { estado: 'activa', nombre: 'Carolina Benítez', parentesco: 'Titular', numero: 'AF-010368/00', ingreso: '2026-12-08', vencimiento: '2027-12-15', obraSocialOrigen: 'OSPRERA' };

/** El plan de la tarjeta: su title, sus partes y el texto que se ve. */
function planDe(t, opciones) {
  const html = tarjeta({ ...base, ...t }, opciones);
  const m = html.match(/<span class="cred-plan" title="([^"]*)"><span class="cred-plan-caja">(.*?)<\/span><\/span>\s*<\/header>/s);
  assert.ok(m, 'falta la pastilla del plan');
  return { html, title: m[1], partes: [...m[2].matchAll(/<span class="cred-plan-parte">([^<]*)<\/span>/g)].map((x) => x[1]), texto: m[2].replace(/<[^>]+>/g, '') };
}

test('CSS: nada ensancha la tarjeta y el plan pasa a dos renglones sin mover el resto', () => {
  // La columna de la tarjeta mide lo que la tarjeta: un plan largo ya no la ensancha ni empuja el vínculo afuera
  assert.match(regla('.cred-card'), /grid-template-columns: minmax\(0, 1fr\);/);
  // La caja que ocupa lugar mide siempre un renglón; se achica antes que la marca, y le deja lugar al logo
  const plan = regla('.cred-plan');
  assert.match(plan, /font: 400 clamp\(8\.5px, 2\.7cqi, 10\.5px\) var\(--font-display\); letter-spacing: 0\.12em; text-transform: uppercase;/);
  assert.match(plan, /height: calc\(1lh \+ 10px\);/);
  assert.match(plan, /max-width: calc\(100% - 32px\);/);
  assert.match(plan, /flex-shrink: 1000;/);
  assert.doesNotMatch(plan, /white-space: nowrap/);
  // La pastilla se ve igual que antes; si no entra ni en dos renglones, se corta con «…»
  const caja = regla('.cred-plan-caja');
  assert.match(caja, /padding: 4px 9px; border-radius: 999px; background: rgba\(0, 0, 0, 0\.28\); border: 1px solid rgba\(255, 255, 255, 0\.22\);/);
  assert.match(caja, /overflow: hidden; text-overflow: ellipsis; max-height: calc\(2lh \+ 10px\);/);
  // Cada parte del plan queda entera: el renglón solo se corta entre partes
  assert.match(regla('.cred-plan-parte'), /white-space: nowrap;/);
  // La marca puede acortarse con «…»
  assert.match(regla('.cred-marca'), /min-width: 0;/);
  assert.match(regla('.cred-marca span'), /white-space: nowrap; overflow: hidden; text-overflow: ellipsis;/);
});

test('tarjeta: el plan se parte solo entre sus partes y el nombre completo queda en el title', () => {
  const largo = planDe({ plan: 'Care Salud · Génesis Híbrido' });
  assert.equal(largo.title, 'Plan Care Salud · Génesis Híbrido');
  assert.deepEqual(largo.partes, ['Plan Care Salud ·', 'Génesis Híbrido']);
  assert.equal(largo.texto, 'Plan Care Salud · Génesis Híbrido');
  // El vínculo sigue en la tarjeta
  assert.match(largo.html, /<span class="cred-parentesco">Titular<\/span>/);

  assert.deepEqual(planDe({ plan: 'Celius · PMO' }).partes, ['Plan Celius ·', 'PMO']);
  assert.deepEqual(planDe({ plan: 'Esencial' }).partes, ['Plan Esencial']);
  assert.deepEqual(planDe({ plan: 'Plan Corporativo' }).partes, ['Plan Corporativo']);
  assert.deepEqual(planDe({ plan: '' }).partes, ['Sin plan']);

  // Todo va escapado, también en el title
  const raro = planDe({ plan: '<b>Uno</b> · "Dos"' });
  assert.equal(raro.title, 'Plan &lt;b&gt;Uno&lt;/b&gt; · &quot;Dos&quot;');
  assert.deepEqual(raro.partes, ['Plan &lt;b&gt;Uno&lt;/b&gt; ·', '&quot;Dos&quot;']);
});

test('tarjeta: el nombre completo de la empresa queda en el title, por si se acorta', () => {
  assert.match(planDe({ plan: 'Esencial' }).html, /<span title="Mi empresa de salud">Mi empresa de salud<\/span>/);
  assert.match(planDe({ plan: 'Esencial' }, { empresa: 'Care Salud' }).html, /<span title="Care Salud">Care Salud<\/span>/);
});
