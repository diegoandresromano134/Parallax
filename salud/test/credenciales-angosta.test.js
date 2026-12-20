/* Credenciales digitales: en pantallas angostas, la tarjeta de la ficha del afiliado se achica entera, en proporción,
   para que los datos de abajo (Ingreso, Vence, Obra social) no queden cortados contra el borde. Con 350 px de ancho o
   más (celulares de 390 px, tablets y escritorio) no cambia nada. Está explicado en docs/credenciales-digitales.md. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(raiz, 'css', 'credenciales.css'), 'utf8');
const vista = fs.readFileSync(path.join(raiz, 'js', 'vistas', 'credenciales.js'), 'utf8');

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

test('Credenciales digitales: en pantallas angostas la tarjeta se achica entera; con 350 px o más queda igual', () => {
  // La tarjeta se dibuja sola en la columna izquierda de la ficha, que es la que mide el ancho disponible
  assert.match(vista, /<section class="cred-ficha-izq">\s*<div id="cred-carrusel"><\/div>\s*<\/section>/);
  assert.match(css, /\.cred-ficha-izq \{ container-type: inline-size; \}/);
  // Esa columna no tiene relleno a los costados: el ancho que mide es el de la tarjeta
  assert.match(css, /\.cred-ficha-izq \{ padding: 6px 0 4px; \}/);
  // Con menos de 350 px, la tarjeta se dibuja a 350 px (el mínimo en que entran todos sus datos, con un nombre largo en
  // dos renglones) y se achica en proporción, solo si el navegador puede hacer esa cuenta
  const angosto = bloque(bloque(css, '@supports (zoom: tan(atan2(1px, 1px)))'), '@container (max-width: 349.98px)');
  assert.match(angosto, /^\s*\.cred-ficha-izq \.cred-pila \{ width: 350px; max-width: none; zoom: tan\(atan2\(100cqi, 350px\)\); \}\s*$/);
  // La tarjeta sigue igual en todo lo demás: mismo ancho máximo y la misma proporción de una tarjeta de crédito
  assert.match(css, /\.cred-pila \{ position: relative; width: 100%; max-width: 400px; aspect-ratio: 1\.586;/);
  // La regla del celular de la App no cambia: sigue achicando su tarjeta por debajo de 330 px
  const app = bloque(bloque(css, '@supports (zoom: tan(atan2(1px, 1px)))'), '@container (max-width: 329.98px)');
  assert.match(app, /^\s*\.app-carrusel \.cred-pila \{ width: 330px; max-width: none; zoom: tan\(atan2\(100cqi, 330px\)\); \}\s*$/);
});
