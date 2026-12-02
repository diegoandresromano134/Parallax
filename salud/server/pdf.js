/* ==========================================================================
   Sistema de Gestión en Salud · PDF sin dependencias
   ---------------------------------------------------------------------------
   Genera los PDF que firma el afiliado (contrato y DDJJ) y el formulario de
   traspaso con QR: texto con Helvetica (acentos y ñ en WinAnsi), títulos,
   pares dato-valor, párrafos con ajuste de línea, saltos de página, pie con
   la huella del documento y QR dibujado como vectores.
   ========================================================================== */
'use strict';

const qrcode = require('../js/lib/qrcode.js');

const A4 = { w: 595.28, h: 841.89 };
const M = 54;
// Anchos de Helvetica (1/1000 em) para las letras más comunes; el resto, 556
const ANCHOS = { ' ': 278, '.': 278, ',': 278, ':': 278, ';': 278, '-': 333, '(': 333, ')': 333, '/': 278, i: 222, l: 222, j: 222, f: 278, t: 278, r: 333, I: 278, m: 833, w: 722, M: 833, W: 944, '1': 556 };
const anchoTexto = (s, tam) => [...s].reduce((a, c) => a + (ANCHOS[c] || (c === c.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(c) ? 667 : 556)), 0) * tam / 1000;
/** Texto a bytes WinAnsi (Latin-1 cubre á é í ó ú ñ ü ¿ ¡ º ª) escapado para un string PDF. */
const pdfTexto = (s) => Buffer.from(String(s).replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/•/g, '\x95').replace(/[^\x20-\x7E\x95\xA0-\xFF]/g, '?'), 'latin1').toString('latin1').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
function partir(texto, tam, ancho) {
  const out = [];
  String(texto || '').split('\n').forEach((par) => {
    let linea = '';
    par.split(/\s+/).forEach((w) => {
      const prueba = linea ? `${linea} ${w}` : w;
      if (anchoTexto(prueba, tam) > ancho && linea) { out.push(linea); linea = w; } else linea = prueba;
    });
    out.push(linea);
  });
  return out;
}

/**
 * @param {object} o { titulo, subtitulo, bloques: [{ h } | { p } | { kv: [[k, v]] } | { lista: [] } | { qr, leyenda } | { firma }], pie }
 * @returns {Buffer}
 */
function crearPdf({ titulo, subtitulo = '', bloques = [], pie = '' }) {
  const paginas = [];
  let ops = [];
  let y = A4.h - M;
  const nueva = () => { if (ops.length) paginas.push(ops); ops = []; y = A4.h - M; };
  const espacio = (alto) => { if (y - alto < M + 30) nueva(); };
  const texto = (s, x, yy, tam, negrita = false, gris = 0) => ops.push(`BT /${negrita ? 'F2' : 'F1'} ${tam} Tf ${gris} g ${x.toFixed(2)} ${yy.toFixed(2)} Td (${pdfTexto(s)}) Tj ET`);
  const linea = (x1, y1, x2, y2) => ops.push(`0.8 G 0.6 w ${x1} ${y1} m ${x2} ${y2} l S`);
  const ancho = A4.w - 2 * M;

  texto(titulo, M, y, 17, true); y -= 22;
  if (subtitulo) { partir(subtitulo, 9.5, ancho).forEach((l) => { texto(l, M, y, 9.5, false, 0.35); y -= 13; }); }
  linea(M, y, A4.w - M, y); y -= 18;
  bloques.forEach((b) => {
    if (b.h) { espacio(30); y -= 4; texto(b.h, M, y, 11.5, true); y -= 16; }
    if (b.p) { partir(b.p, 9.5, ancho).forEach((l) => { espacio(13); texto(l, M, y, 9.5); y -= 13; }); y -= 5; }
    if (b.kv) b.kv.forEach(([k, v]) => { const ls = partir(String(v == null || v === '' ? '—' : v), 9.5, ancho - 170); espacio(13 * ls.length); texto(k, M, y, 9.5, true, 0.3); ls.forEach((l, i) => texto(l, M + 170, y - i * 13, 9.5)); y -= 13 * ls.length + 2; });
    if (b.lista) b.lista.forEach((it) => { partir(it, 9.5, ancho - 14).forEach((l, i) => { espacio(13); if (!i) texto('•', M + 2, y, 9.5); texto(l, M + 14, y, 9.5); y -= 13; }); });
    if (b.qr) {
      const q = qrcode(0, 'M');
      q.addData(b.qr);
      q.make();
      const n = q.getModuleCount();
      const lado = 120;
      const mod = lado / n;
      espacio(lado + 30);
      const x0 = M;
      const y0 = y - lado;
      const r = [];
      for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) if (q.isDark(f, c)) r.push(`${(x0 + c * mod).toFixed(2)} ${(y0 + (n - 1 - f) * mod).toFixed(2)} ${mod.toFixed(2)} ${mod.toFixed(2)} re`);
      ops.push(`0 g ${r.join(' ')} f`);
      partir(b.leyenda || b.qr, 8.5, ancho - lado - 20).forEach((l, i) => texto(l, x0 + lado + 16, y - 12 - i * 12, 8.5, false, 0.25));
      y = y0 - 14;
    }
    if (b.firma) { espacio(60); y -= 30; linea(M, y, M + 220, y); texto(b.firma, M, y - 12, 8.5, false, 0.35); y -= 24; }
    y -= 4;
  });
  nueva();
  // Pie con número de página y la huella del documento
  const total = paginas.length;
  const objetos = [];
  const agregar = (s) => { objetos.push(s); return objetos.length; };
  const fuente1 = agregar('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fuente2 = agregar('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pagesId = objetos.length + 1;
  agregar(null); // lugar para /Pages
  const kids = [];
  paginas.forEach((p, i) => {
    const pieOps = [`BT /F1 7.5 Tf 0.45 g ${M} 28 Td (${pdfTexto(`${pie}${pie ? ' · ' : ''}Página ${i + 1} de ${total}`)}) Tj ET`];
    const contenido = Buffer.from(p.concat(pieOps).join('\n'), 'latin1');
    const c = agregar(`<< /Length ${contenido.length} >>\nstream\n${contenido.toString('latin1')}\nendstream`);
    kids.push(agregar(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${fuente1} 0 R /F2 ${fuente2} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  objetos[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const catalogo = agregar(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  const info = agregar(`<< /Producer (Sistema de Gestion en Salud) /Title (${pdfTexto(titulo)}) >>`);
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = [];
  objetos.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

module.exports = { crearPdf };
