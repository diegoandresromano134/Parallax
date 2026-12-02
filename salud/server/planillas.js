/* ==========================================================================
   Sistema de Gestión en Salud · Lectura de planillas (Excel .xlsx y CSV)
   Sin dependencias: un .xlsx es un ZIP con XML; se lee el directorio del
   ZIP, se descomprimen las hojas con zlib y se arman las filas.
   Devuelve [{ nombre, filas: [[celda, …], …] }].
   ========================================================================== */
'use strict';

const zlib = require('zlib');
const prest = require('../js/core/prestacional.js');

const MAX_FILAS = 20000;

function entradasZip(buf) {
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw Object.assign(new Error('El archivo no es un Excel válido (.xlsx).'), { status: 400 });
  const total = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const out = {};
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const tam = buf.readUInt32LE(p + 20);
    const largoNombre = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const coment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.slice(p + 46, p + 46 + largoNombre).toString('utf8');
    out[nombre] = () => {
      const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const datos = buf.slice(inicio, inicio + tam);
      return (metodo === 8 ? zlib.inflateRawSync(datos) : datos).toString('utf8');
    };
    p += 46 + largoNombre + extra + coment;
  }
  return out;
}

const entidades = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const textos = (xml) => { const out = []; xml.replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, (m, t) => { out.push(entidades(t)); return m; }); return out.join(''); };
const columna = (ref) => { const letras = String(ref).replace(/\d+/g, ''); let n = 0; for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

function leerXlsx(buf) {
  const z = entradasZip(buf);
  const compartidos = [];
  if (z['xl/sharedStrings.xml']) z['xl/sharedStrings.xml']().replace(/<si>([\s\S]*?)<\/si>/g, (m, si) => { compartidos.push(textos(si)); return m; });
  const libro = z['xl/workbook.xml'] ? z['xl/workbook.xml']() : '';
  const rels = z['xl/_rels/workbook.xml.rels'] ? z['xl/_rels/workbook.xml.rels']() : '';
  const destinos = {};
  rels.replace(/<Relationship\b[^>]*>/g, (tag) => { const id = (tag.match(/Id="([^"]+)"/) || [])[1]; const t = (tag.match(/Target="([^"]+)"/) || [])[1]; if (id && t) destinos[id] = t.replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/'); return tag; });
  const hojas = [];
  libro.replace(/<sheet\b[^>]*>/g, (tag) => { const nombre = entidades((tag.match(/name="([^"]*)"/) || [])[1] || 'Hoja'); const rid = (tag.match(/r:id="([^"]+)"/) || [])[1]; hojas.push({ nombre, ruta: destinos[rid] }); return tag; });
  if (!hojas.length) Object.keys(z).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort().forEach((k, i) => hojas.push({ nombre: `Hoja ${i + 1}`, ruta: k }));
  return hojas.filter((h) => h.ruta && z[h.ruta]).map((h) => {
    const xml = z[h.ruta]();
    const filas = [];
    xml.replace(/<row\b[^>]*>([\s\S]*?)<\/row>/g, (m, contenido) => {
      if (filas.length >= MAX_FILAS) return m;
      const fila = [];
      contenido.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (mc, attrs, cuerpo = '') => {
        const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
        const tipo = (attrs.match(/t="([^"]+)"/) || [])[1];
        const v = (cuerpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let valor = '';
        if (tipo === 's') valor = compartidos[Number(v)] || '';
        else if (tipo === 'inlineStr') valor = textos(cuerpo);
        else if (v != null) valor = entidades(v);
        const j = ref ? columna(ref) : fila.length;
        while (fila.length < j) fila.push('');
        fila[j] = String(valor).trim();
        return mc;
      });
      if (fila.some((c) => c !== '')) filas.push(fila);
      return m;
    });
    return { nombre: h.nombre, filas };
  }).filter((h) => h.filas.length);
}

const esPlanilla = (mime, nombre) => /spreadsheetml|ms-excel|text\/csv|text\/plain|tab-separated/.test(mime || '') || /\.(xlsx|xls|csv|tsv|txt)$/i.test(nombre || '');

function leerPlanilla(buf, mime, nombre) {
  if (/\.xls$/i.test(nombre || '') || mime === 'application/vnd.ms-excel') {
    if (buf.slice(0, 2).toString('latin1') !== 'PK') throw Object.assign(new Error('Ese Excel es del formato viejo (.xls). Guardalo como .xlsx o .csv y volvé a subirlo.'), { status: 400 });
  }
  if (buf.slice(0, 2).toString('latin1') === 'PK') return leerXlsx(buf);
  const texto = buf.toString('utf8').includes('�') ? buf.toString('latin1') : buf.toString('utf8');
  return [{ nombre: nombre || 'Planilla', filas: prest.leerCsv(texto).slice(0, MAX_FILAS) }];
}

module.exports = { leerPlanilla, leerXlsx, esPlanilla };
