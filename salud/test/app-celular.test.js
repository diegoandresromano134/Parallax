/* App del afiliado: en pantallas angostas, el celular de la vista previa se achica para entrar sin correr la página
   de costado, y la credencial se achica entera, en proporción (se ve igual que en escritorio, más chica).
   En escritorio no cambia nada. Está explicado en docs/app-afiliado.md. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'credenciales.css'), 'utf8');

/** Contenido del bloque que abre `inicio`, con las llaves balanceadas. */
function bloque(texto, inicio) {
  const i = texto.indexOf(inicio);
  assert.ok(i >= 0, `falta «${inicio}»`);
  const j = texto.indexOf('{', i);
  let prof = 0, k = j;
  for (; k < texto.length; k++) {
    if (texto[k] === '{') prof++;
    else if (texto[k] === '}' && --prof === 0) break;
  }
  return texto.slice(j + 1, k);
}

test('pantallas angostas: el celular se achica y la credencial se achica entera; en escritorio queda igual', () => {
  // Escritorio: el teléfono sigue midiendo 390 px, en su columna de 390 px
  assert.match(css, /\.app-telefono \{ width: 390px; max-width: 100%;/);
  assert.match(css, /\.app-layout \{ display: grid; grid-template-columns: minmax\(0, 1fr\) 390px;/);
  // Hasta 980 px, la columna puede quedar más angosta que el teléfono: el teléfono se achica en lugar de correr la página
  assert.match(bloque(css, '@media (max-width: 980px)'), /\.app-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  // La credencial del celular tiene su propio contenedor. Con menos de 330 px (su ancho en escritorio) se dibuja a 330 px
  // y se achica en proporción, solo si el navegador puede hacer esa cuenta (si no, se acomoda sola al ancho)
  assert.match(css, /\.app-carrusel \{ container-type: inline-size; \}/);
  const angosto = bloque(bloque(css, '@supports (zoom: tan(atan2(1px, 1px)))'), '@container (max-width: 329.98px)');
  assert.match(angosto, /\.app-carrusel \.cred-pila \{ width: 330px; max-width: none; zoom: tan\(atan2\(100cqi, 330px\)\); \}/);
  // Solo dos reglas achican algo: esta y la de la pantalla Credenciales digitales, que hace lo mismo con su tarjeta
  // por debajo de 350 px (test/credenciales-angosta.test.js). Una tercera tiene que sumarse acá a propósito
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, '').replace('@supports (zoom: tan(atan2(1px, 1px)))', '@supports');
  const conZoom = sinComentarios.split('}').filter(t => /\bzoom:/.test(t)).map(t => { const p = t.split('{'); return p[p.length - 2].trim(); });
  assert.deepEqual(conZoom, ['.app-carrusel .cred-pila', '.cred-ficha-izq .cred-pila']);
});
