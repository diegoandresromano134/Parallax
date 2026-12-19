#!/usr/bin/env node
/* ==========================================================================
   Sistema de Gestión en Salud · Importar el padrón RNAS de la SSS
   ---------------------------------------------------------------------------
   Carga el padrón oficial de agentes del seguro (RNAS, ex RNOS) en el catálogo
   que usa el buscador de «Obra social actual» de la Ficha, sin tocar código:

     npm run importar-rnas -- padron.csv
     npm run importar-rnas -- padron.json --fuente "Padrón SSS" --fecha 2027-01-15
     npm run importar-rnas -- padron.csv --prueba      (muestra el resultado y no escribe)

   · CSV: separado por «;», «,», tabulador o «|», con o sin comillas, en UTF-8
     o Latin-1. Toma las columnas por su título (código / RNAS / RNOS, sigla y
     nombre / denominación / razón social, en cualquier orden y sin importar
     mayúsculas ni tildes). Sin títulos: código, sigla y nombre (o código y nombre).
   · JSON: una lista de objetos con esos mismos campos (o { obrasSociales: [...] }).
   · El código se normaliza a 6 dígitos («1-2620-5» → 126205). Las filas sin
     código válido o sin nombre se descartan y se informan.
   · Reescribe js/core/rnasCatalog.js: reemplaza la lista `obrasSociales` y deja
     como está `fueraDelRnas` (provinciales y regímenes propios), salvo que se
     pase --fuera otra.json.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const DESTINO = path.join(__dirname, '..', 'js', 'core', 'rnasCatalog.js');

/** «Código RNAS» → «codigornas»: para reconocer los títulos de las columnas. */
const clave = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COLUMNAS = {
  codigo: ['codigo', 'cod', 'codigornas', 'codigornos', 'rnas', 'rnos', 'nrornas', 'nrornos', 'numerornas', 'numerornos', 'registro', 'nroregistro', 'codigoos', 'codigoobrasocial', 'codos', 'nro', 'numero'],
  sigla: ['sigla', 'siglas', 'abreviatura', 'nombrecorto'],
  nombre: ['nombre', 'nombreoficial', 'denominacion', 'razonsocial', 'obrasocial', 'descripcion', 'agente', 'agentedelseguro', 'entidad']
};
const columnaDe = (titulo) => Object.keys(COLUMNAS).find((k) => COLUMNAS[k].includes(clave(titulo))) || '';

/** El archivo en texto: UTF-8 y, si no lo es (el padrón suele venir en Latin-1), Latin-1. */
function leerTexto(archivo) {
  const buf = fs.readFileSync(archivo);
  let txt = buf.toString('utf8');
  if (txt.includes('\uFFFD')) txt = buf.toString('latin1');
  return txt.replace(/^\uFEFF/, '');
}

/** CSV → filas (listas de celdas). Detecta el separador en la primera línea y respeta las comillas. */
function parsearCsv(texto) {
  const primera = String(texto).split(/\r?\n/).find((l) => l.trim()) || '';
  const sep = [';', '\t', '|', ','].map((s) => [s, primera.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const filas = [];
  let fila = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { celda += '"'; i += 1; } else if (c === '"') comillas = false; else celda += c;
    } else if (c === '"' && !celda.trim()) { comillas = true; celda = ''; } else if (c === sep) { fila.push(celda); celda = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i += 1;
      fila.push(celda); celda = '';
      if (fila.some((x) => x.trim())) filas.push(fila);
      fila = [];
    } else celda += c;
  }
  fila.push(celda);
  if (fila.some((x) => x.trim())) filas.push(fila);
  return filas;
}

/** Filas de CSV → objetos { codigo, sigla, nombre } (por los títulos o, sin títulos, por la posición). */
function objetosDeFilas(filas) {
  if (!filas.length) return [];
  const titulos = filas[0].map(columnaDe);
  const conTitulos = titulos.includes('codigo') && titulos.includes('nombre');
  const orden = conTitulos ? titulos : (filas[0].length >= 3 ? ['codigo', 'sigla', 'nombre'] : ['codigo', 'nombre']);
  return (conTitulos ? filas.slice(1) : filas).map((f) => orden.reduce((o, k, i) => (k && !(k in o) ? Object.assign(o, { [k]: f[i] }) : o), {}));
}

/** JSON → objetos: lista de objetos, { obrasSociales | agentes | data: [...] } o lista de listas. */
function objetosDeJson(texto) {
  const d = JSON.parse(texto);
  const lista = Array.isArray(d) ? d : (d && (d.obrasSociales || d.agentes || d.data || d.items)) || [];
  if (lista.length && Array.isArray(lista[0])) return objetosDeFilas(lista.map((x) => x.map((y) => String(y == null ? '' : y))));
  return lista.map((x) => Object.keys(x || {}).reduce((o, k) => { const c = columnaDe(k); if (c && !(c in o)) o[c] = x[k]; return o; }, {}));
}

const espacios = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
/** «1-2620-5», «12620-5» o «126205» → «126205»; '' si no son de 4 a 6 dígitos. */
function codigoRnas(c) {
  const d = String(c == null ? '' : c).replace(/\D/g, '');
  return d.length >= 4 && d.length <= 6 ? d.padStart(6, '0') : '';
}
/** Los listados de la SSS abrevian «O S» u «O.S.»: se escribe completo. */
const nombreOficial = (n) => espacios(n).replace(/^O\.?\s?S\.?\s+/i, (m) => (m === m.toUpperCase() ? 'OBRA SOCIAL ' : 'Obra Social '));

/** Normaliza, descarta lo que no sirve (con el motivo) y ordena por código. */
function normalizar(objetos) {
  const vistos = new Map();
  const descartadas = [];
  objetos.forEach((o, i) => {
    const codigo = codigoRnas(o.codigo);
    const nombre = nombreOficial(o.nombre);
    const sigla = espacios(o.sigla).slice(0, 30);
    if (!codigo) return descartadas.push({ fila: i + 1, motivo: `código «${espacios(o.codigo)}» inválido (tienen que ser 6 dígitos)` });
    if (!nombre) return descartadas.push({ fila: i + 1, motivo: `el código ${codigo} no tiene nombre` });
    if (vistos.has(codigo)) return descartadas.push({ fila: i + 1, motivo: `el código ${codigo} está repetido (queda el primero)` });
    vistos.set(codigo, { codigo, sigla, nombre: nombre.slice(0, 200) });
    return null;
  });
  return { obrasSociales: [...vistos.values()].sort((a, b) => a.codigo.localeCompare(b.codigo)), descartadas };
}

/** El archivo js/core/rnasCatalog.js: los datos (una obra social por línea) envueltos para el navegador y Node. */
function generar({ actualizado, fuente, obrasSociales, fueraDelRnas }) {
  const linea = (x) => `    ${JSON.stringify(x)}`;
  return `/* ==========================================================================
   Sistema de Gestión en Salud · Catálogo de obras sociales (padrón RNAS)
   ---------------------------------------------------------------------------
   Solo datos (sin lógica): los usa el buscador de «Obra social actual» de la
   Ficha (js/core/rnas.js) en el navegador, el servidor y la demostración.
   · obrasSociales: agentes del seguro inscriptos en el RNAS (Registro Nacional
     de Agentes del Seguro de Salud, ex RNOS: Resolución SSS 232/2024), con el
     código de 6 dígitos, la sigla (vacía si no tiene una conocida) y el nombre
     oficial.
   · fueraDelRnas: obras sociales provinciales y de régimen propio, sin código
     RNAS: sus aportes no se traspasan con la opción de cambio.
   Para cargar el padrón oficial completo de la SSS (CSV o JSON) sin tocar
   código:   npm run importar-rnas -- ruta/al/padron.csv
   (reescribe este archivo: reemplaza obrasSociales y conserva fueraDelRnas).
   ========================================================================== */
(function (root, datos) {
  if (typeof module === 'object' && module.exports) module.exports = datos;
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.rnasCatalog = datos;
  }
})(typeof self !== 'undefined' ? self : this, {
  "actualizado": ${JSON.stringify(actualizado)},
  "fuente": ${JSON.stringify(fuente)},
  "obrasSociales": [
${obrasSociales.map(linea).join(',\n')}
  ],
  "fueraDelRnas": [
${fueraDelRnas.map(linea).join(',\n')}
  ]
});
`;
}

function opciones(argv) {
  const o = { archivo: '', fuente: '', fecha: '', fuera: '', salida: DESTINO, prueba: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--prueba') o.prueba = true;
    else if (['--fuente', '--fecha', '--fuera', '--salida'].includes(a)) { o[a.slice(2)] = argv[i + 1] || ''; i += 1; } else if (!o.archivo) o.archivo = a;
  }
  return o;
}

function main(argv) {
  const o = opciones(argv);
  if (!o.archivo) {
    console.log('Uso: npm run importar-rnas -- padron.csv|padron.json [--fuente "texto"] [--fecha AAAA-MM-DD] [--fuera fuera.json] [--prueba]');
    return 1;
  }
  const texto = leerTexto(o.archivo);
  const esJson = /\.json$/i.test(o.archivo) || /^\s*[[{]/.test(texto);
  const { obrasSociales, descartadas } = normalizar(esJson ? objetosDeJson(texto) : objetosDeFilas(parsearCsv(texto)));
  if (!obrasSociales.length) {
    console.error('No se encontró ninguna obra social con código y nombre: revisá el archivo (títulos «código», «sigla» y «nombre»).');
    return 1;
  }
  let fueraDelRnas = [];
  if (o.fuera) {
    const d = JSON.parse(leerTexto(o.fuera));
    fueraDelRnas = Array.isArray(d) ? d : (d && d.fueraDelRnas) || [];
  } else {
    // Las provinciales y de régimen propio no vienen en el padrón: se conservan las del catálogo (el de salida o, si es nuevo, el actual)
    const base = fs.existsSync(path.resolve(o.salida)) ? path.resolve(o.salida) : DESTINO;
    if (fs.existsSync(base)) {
      delete require.cache[require.resolve(base)];
      fueraDelRnas = require(base).fueraDelRnas || [];
    }
  }
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(o.fecha) ? o.fecha : new Date().toISOString().slice(0, 10);
  const salida = generar({ actualizado: fecha, fuente: o.fuente || `Padrón importado de ${path.basename(o.archivo)}`, obrasSociales, fueraDelRnas });
  console.log(`${obrasSociales.length} obras sociales del RNAS${descartadas.length ? `, ${descartadas.length} filas descartadas` : ''}; ${fueraDelRnas.length} fuera del RNAS.`);
  descartadas.slice(0, 15).forEach((d) => console.log(`  · fila ${d.fila}: ${d.motivo}`));
  if (descartadas.length > 15) console.log(`  · y ${descartadas.length - 15} más`);
  if (o.prueba) { console.log('Prueba: no se escribió nada.'); return 0; }
  fs.writeFileSync(o.salida, salida);
  console.log(`Listo: ${path.relative(process.cwd(), o.salida) || o.salida}`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { parsearCsv, objetosDeFilas, objetosDeJson, codigoRnas, nombreOficial, normalizar, generar, columnaDe };
