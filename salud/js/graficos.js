/* ==========================================================================
   Sistema de Gestión en Salud · Gráficos SVG (sin dependencias)
   ---------------------------------------------------------------------------
   Columnas (agrupadas o apiladas), líneas con área, anillo y barras
   horizontales. Especificación visual común:
   · columnas de 24 px como máximo, extremo de datos redondeado (4 px) y
     base recta; 2 px de separación entre columnas que se tocan;
   · líneas de 2 px, marcadores de 4 px de radio con anillo del color de fondo;
   · grilla de 1 px recesiva; leyenda siempre que haya 2 o más series;
   · textos en colores de texto (nunca en el color de la serie);
   · tooltip por columna/punto (atributo data-tip, ver js/lib/ui.js).
   Paleta: --chart-1..4 en css/salud.css (validada para daltonismo).
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const esc = root.SALUD.util.esc;
  const W = 720;

  const fmtN = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
  function eje(v) {
    const a = Math.abs(v);
    const s = v < 0 ? '−' : '';
    if (a >= 1e6) return `${s}${fmtN.format(a / 1e6)} M`;
    if (a >= 1e3) return `${s}${fmtN.format(a / 1e3)} mil`;
    return `${s}${fmtN.format(a)}`;
  }

  /** Escala «linda»: ticks redondos que cubren [min, max]. */
  function escala(min, max, n = 4) {
    if (min === max) { max = max === 0 ? 1 : max * 1.2; min = Math.min(0, min); }
    const paso0 = (max - min) / n;
    const mag = Math.pow(10, Math.floor(Math.log10(paso0)));
    const paso = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => (max - min) / k <= n + 0.001) || 10 * mag;
    const lo = Math.floor(min / paso) * paso;
    const hi = Math.ceil(max / paso) * paso;
    const ticks = [];
    for (let v = lo; v <= hi + paso / 2; v += paso) ticks.push(Math.round(v * 1e6) / 1e6);
    return { lo, hi, ticks };
  }

  /** Columna con extremo de datos redondeado y base recta. */
  function columna(x, y0, y1, w, r = 4) {
    const arriba = y1 < y0;
    const alto = Math.abs(y1 - y0);
    const rr = Math.min(r, w / 2, alto);
    if (alto < 0.5) return '';
    if (arriba) return `M${x},${y0}V${y1 + rr}Q${x},${y1} ${x + rr},${y1}H${x + w - rr}Q${x + w},${y1} ${x + w},${y1 + rr}V${y0}Z`;
    return `M${x},${y0}V${y1 - rr}Q${x},${y1} ${x + rr},${y1}H${x + w - rr}Q${x + w},${y1} ${x + w},${y1 - rr}V${y0}Z`;
  }

  const leyenda = (series) => (series.length < 2 ? '' : `<div class="legend">${series.map((s, i) => `<span><i style="background:var(--chart-${s.n || i + 1})"></i>${esc(s.nombre)}</span>`).join('')}</div>`);

  function tip(titulo, filas) {
    return esc(`<strong>${esc(titulo)}</strong>${filas.map(([k, v]) => `<span class="tv">${esc(k)}: ${esc(v)}</span>`).join('')}`);
  }

  /**
   * Columnas por período.
   * opts: { etiquetas: [..], series: [{ nombre, valores, n }], alto, apilado, formato(v), titulo, resaltar (índice), destacarUltimo }
   */
  function columnas({ etiquetas, series, alto = 240, apilado = false, formato = (v) => v, titulo = '', resaltar = null }) {
    const m = { l: 58, r: 10, t: 14, b: 28 };
    const ih = alto - m.t - m.b, iw = W - m.l - m.r;
    const n = etiquetas.length;
    let min = 0, max = 0;
    etiquetas.forEach((_, i) => {
      if (apilado) {
        const pos = series.reduce((a, s) => a + Math.max(0, s.valores[i] || 0), 0);
        const neg = series.reduce((a, s) => a + Math.min(0, s.valores[i] || 0), 0);
        max = Math.max(max, pos); min = Math.min(min, neg);
      } else series.forEach((s) => { max = Math.max(max, s.valores[i] || 0); min = Math.min(min, s.valores[i] || 0); });
    });
    const esc_ = escala(min, max);
    const y = (v) => m.t + ih - ((v - esc_.lo) / (esc_.hi - esc_.lo)) * ih;
    const banda = iw / n;
    const grupos = apilado ? 1 : series.length;
    const bw = Math.max(4, Math.min(24, (banda * 0.72 - (grupos - 1) * 2) / grupos));
    const anchoGrupo = grupos * bw + (grupos - 1) * 2;
    const grid = esc_.ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>`).join('');
    const ejeY = esc_.ticks.map((t) => `<text x="${m.l - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${eje(t)}</text>`).join('');
    const cada = Math.ceil(n / 12);
    const ejeX = etiquetas.map((e, i) => (i % cada === 0 || i === n - 1 ? `<text x="${(m.l + banda * i + banda / 2).toFixed(1)}" y="${alto - 8}" text-anchor="middle">${esc(e)}</text>` : '')).join('');
    let barras = '';
    etiquetas.forEach((e, i) => {
      const x0 = m.l + banda * i + (banda - anchoGrupo) / 2;
      let accPos = 0, accNeg = 0;
      series.forEach((s, k) => {
        const v = s.valores[i] || 0;
        let d;
        if (apilado) {
          const base = v >= 0 ? accPos : accNeg;
          const fin = base + v;
          // 2 px de separación entre segmentos apilados
          const ySep = v >= 0 ? (base > 0 ? -1 : 0) : (base < 0 ? 1 : 0);
          d = columna(x0, y(base) + ySep, y(fin), bw, k === series.length - 1 || (v >= 0 ? series.slice(k + 1).every((z) => (z.valores[i] || 0) <= 0) : true) ? 4 : 0);
          if (v >= 0) accPos = fin; else accNeg = fin;
        } else d = columna(x0 + k * (bw + 2), y(0), y(v), bw);
        if (d) barras += `<path class="bar s${s.n || k + 1}" d="${d}"${resaltar != null && resaltar !== i ? ' opacity="0.55"' : ''}/>`;
      });
      const filas = series.map((s) => [s.nombre, formato(s.valores[i] || 0)]);
      if (apilado && series.length > 1) filas.push(['Total', formato(series.reduce((a, s) => a + (s.valores[i] || 0), 0))]);
      barras += `<rect class="hit" x="${(m.l + banda * i).toFixed(1)}" y="${m.t}" width="${banda.toFixed(1)}" height="${ih}" data-tip="${tip(e, filas)}"/>`;
    });
    const cero = min < 0 ? `<line class="zero" x1="${m.l}" x2="${W - m.r}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>` : '';
    return `<div class="chart">${leyenda(series)}<svg viewBox="0 0 ${W} ${alto}" role="img" aria-label="${esc(titulo || 'Gráfico de columnas')}"><g class="grid">${grid}</g>${cero}<g class="axis">${ejeY}${ejeX}</g>${barras}</svg></div>`;
  }

  /**
   * Líneas (con área opcional para la primera serie).
   * opts: { etiquetas, series: [{ nombre, valores, n }], alto, area, formato, titulo, umbral: { valor, nombre } }
   */
  function lineas({ etiquetas, series, alto = 230, area = false, formato = (v) => v, titulo = '', umbral = null }) {
    const m = { l: 58, r: 16, t: 14, b: 28 };
    const ih = alto - m.t - m.b, iw = W - m.l - m.r;
    const n = etiquetas.length;
    const todos = series.flatMap((s) => s.valores.filter((v) => v != null));
    if (umbral) todos.push(umbral.valor);
    const esc_ = escala(Math.min(0, ...todos), Math.max(0, ...todos));
    const y = (v) => m.t + ih - ((v - esc_.lo) / (esc_.hi - esc_.lo)) * ih;
    const x = (i) => m.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
    const grid = esc_.ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>`).join('');
    const ejeY = esc_.ticks.map((t) => `<text x="${m.l - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${eje(t)}</text>`).join('');
    const cada = Math.ceil(n / 10);
    const ejeX = etiquetas.map((e, i) => (i % cada === 0 || i === n - 1 ? `<text x="${x(i).toFixed(1)}" y="${alto - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(e)}</text>` : '')).join('');
    let cuerpo = '';
    series.forEach((s, k) => {
      const cls = s.n || k + 1;
      const pts = s.valores.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
      if (!pts.length) return;
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
      if (area && k === 0) cuerpo += `<path class="area a${cls}" d="${d}L${pts[pts.length - 1][0].toFixed(1)},${y(Math.max(0, esc_.lo)).toFixed(1)}L${pts[0][0].toFixed(1)},${y(Math.max(0, esc_.lo)).toFixed(1)}Z"/>`;
      cuerpo += `<path class="line l${cls}" d="${d}"/>`;
      const u = pts[pts.length - 1];
      cuerpo += `<circle class="pt s${cls}" cx="${u[0].toFixed(1)}" cy="${u[1].toFixed(1)}" r="4"/>`;
    });
    const cero = esc_.lo < 0 ? `<line class="zero" x1="${m.l}" x2="${W - m.r}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>` : '';
    const lineaUmbral = umbral ? `<line x1="${m.l}" x2="${W - m.r}" y1="${y(umbral.valor).toFixed(1)}" y2="${y(umbral.valor).toFixed(1)}" stroke="var(--magenta)" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/><text class="lbl" x="${W - m.r}" y="${(y(umbral.valor) - 6).toFixed(1)}" text-anchor="end">${esc(umbral.nombre)}</text>` : '';
    const banda = n > 1 ? iw / (n - 1) : iw;
    const hits = etiquetas.map((e, i) => `<g class="col-grp"><rect class="hit" x="${(x(i) - banda / 2).toFixed(1)}" y="${m.t}" width="${banda.toFixed(1)}" height="${ih}" data-tip="${tip(e, series.map((s) => [s.nombre, s.valores[i] == null ? '—' : formato(s.valores[i])]))}"/><line class="guide" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${m.t}" y2="${m.t + ih}"/></g>`).join('');
    return `<div class="chart">${leyenda(series)}<svg viewBox="0 0 ${W} ${alto}" role="img" aria-label="${esc(titulo || 'Gráfico de líneas')}"><g class="grid">${grid}</g>${cero}${lineaUmbral}<g class="axis">${ejeY}${ejeX}</g>${cuerpo}${hits}</svg></div>`;
  }

  /** Anillo de participación. items: [{ nombre, valor, n }] · centro: texto · sub: texto */
  function anillo({ items, centro = '', sub = '', formato = (v) => v }) {
    const total = items.reduce((a, x) => a + Math.max(0, x.valor), 0) || 1;
    const R = 62, r = 44, cx = 75, cy = 75;
    let ang = -Math.PI / 2;
    const gap = items.length > 1 ? 0.035 : 0;
    const segs = items.map((it, i) => {
      const frac = Math.max(0, it.valor) / total;
      const a0 = ang + gap / 2, a1 = ang + frac * Math.PI * 2 - gap / 2;
      ang += frac * Math.PI * 2;
      if (a1 <= a0) return '';
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
      const d = frac >= 0.999 ? `M${cx},${cy - R}A${R},${R} 0 1 1 ${cx - 0.01},${cy - R}L${cx - 0.01},${cy - r}A${r},${r} 0 1 0 ${cx},${cy - r}Z` : `M${p(R, a0)}A${R},${R} 0 ${large} 1 ${p(R, a1)}L${p(r, a1)}A${r},${r} 0 ${large} 0 ${p(r, a0)}Z`;
      return `<path class="bar s${it.n || i + 1}" d="${d}" data-tip="${tip(it.nombre, [['Importe', formato(it.valor)], ['Participación', `${fmtN.format(frac * 100)} %`]])}"/>`;
    }).join('');
    const ley = items.map((it, i) => `<div><i style="background:var(--chart-${it.n || i + 1})"></i><span>${esc(it.nombre)}</span><span class="money small">${esc(formato(it.valor))} · ${fmtN.format((Math.max(0, it.valor) / total) * 100)} %</span></div>`).join('');
    return `<div class="donut-wrap chart"><svg viewBox="0 0 150 150" role="img" aria-label="Participación">${segs}<text class="donut-center" x="75" y="76" text-anchor="middle">${esc(centro)}</text><text class="donut-sub" x="75" y="92" text-anchor="middle">${esc(sub)}</text></svg><div class="donut-legend">${ley}</div></div>`;
  }

  /** Barras horizontales (ranking). items: [{ nombre, valor, sub }] */
  function barrasH({ items, formato = (v) => v, n = 1, vacio = 'Sin datos.' }) {
    if (!items.length) return `<div class="empty small">${esc(vacio)}</div>`;
    const max = Math.max(...items.map((i) => Math.abs(i.valor))) || 1;
    return `<div class="hbars" role="img" aria-label="Ranking">${items.map((it) => `
      <div class="hbar">
        <span class="hbar-label" title="${esc(it.nombre)}">${esc(it.nombre)}</span>
        <div class="hbar-track">
          <div class="hbar-bars" style="width:${Math.max(2, (Math.abs(it.valor) / max) * 76).toFixed(2)}%"><div class="hbar-seg" style="flex:1 1 0;background:var(--chart-${it.n || n})" data-tip="${tip(it.nombre, [['Importe', formato(it.valor)]].concat(it.sub ? [['', it.sub]] : []))}"></div></div>
          <span class="hbar-value">${esc(formato(it.valor))}</span>
        </div>
      </div>`).join('')}</div>`;
  }

  /** Barra dividida en partes (p. ej. fijos vs. variables). */
  function dividida(partes, formato = (v) => v) {
    const total = partes.reduce((a, p) => a + Math.max(0, p.valor), 0) || 1;
    return `<div class="split-bar" role="img" aria-label="Composición">${partes.map((p, i) => `<span style="width:${((Math.max(0, p.valor) / total) * 100).toFixed(2)}%;background:var(--chart-${p.n || i + 1});${i ? 'margin-left:2px;' : ''}" data-tip="${tip(p.nombre, [['Importe', formato(p.valor)], ['Participación', `${fmtN.format((p.valor / total) * 100)} %`]])}"></span>`).join('')}</div>
      <div class="legend mt">${partes.map((p, i) => `<span><i style="background:var(--chart-${p.n || i + 1})"></i>${esc(p.nombre)} · ${fmtN.format((Math.max(0, p.valor) / total) * 100)} %</span>`).join('')}</div>`;
  }

  SALUD.graf = { columnas, lineas, anillo, barrasH, dividida, eje, escala };
})(window);
