/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Reportes
   · Estado de resultados mensual (devengado) con apertura por categoría.
   · Resultado por unidad de negocio.
   · Flujo de fondos: percibido histórico y proyección semanal.
   · Indicadores: siniestralidad, rentabilidad, margen y morosidad.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf, calculos: calc } = SALUD;
  const esc = h.esc;

  function rango(st) {
    const hasta = st.hasta || h.ultimoCerrado();
    return { desde: calc.fechas.sumarMeses(hasta, -(Number(st.meses || 6) - 1)), hasta };
  }
  function selectorRango(st) {
    const { hasta } = rango(st);
    return `<select class="select sm" data-change="meses" aria-label="Meses">${[3, 6, 12].map((n) => `<option value="${n}"${Number(st.meses || 6) === n ? ' selected' : ''}>${n} meses</option>`).join('')}</select>
      <select class="select sm" data-change="hasta" aria-label="Hasta">${Array.from({ length: 18 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), -i)).map((p) => `<option value="${p}"${hasta === p ? ' selected' : ''}>Hasta ${h.mes(p)}${p === h.periodoActual() ? ' (en curso)' : ''}</option>`).join('')}</select>`;
  }

  /* ---------- Estado de resultados ---------- */
  function estadoResultados(st) {
    const db = datos.db;
    const { desde, hasta } = rango(st);
    const serie = calc.serie(db, desde, hasta, { unidad: st.unidad || null });
    const cats = datos.config().categorias || [];
    const usadas = (tipo, nat) => cats.filter((c) => c.tipo === tipo && (!nat || c.naturaleza === nat) && serie.some((s) => (tipo === 'ingreso' ? s.porCategoriaIngreso : s.porCategoriaEgreso)[c.id]));
    const celda = (v, neg) => `<td>${v ? `<span class="${neg && v ? 'neg' : ''}">${h.M(neg ? -v : v)}</span>` : '<span class="muted">—</span>'}</td>`;
    const tot = (arr) => util.sum(arr, (x) => x);
    const filaCat = (c, campo, neg) => `<tr><td>${esc(c.nombre)}</td>${serie.map((s) => celda(s[campo][c.id] || 0, neg)).join('')}${celda(tot(serie.map((s) => s[campo][c.id] || 0)), neg)}</tr>`;
    const filaTot = (nombre, fn, cls = 'grupo', fmt = (v) => h.M(v)) => `<tr class="${cls}"><td>${esc(nombre)}</td>${serie.map((s) => `<td><span class="${fn(s) < 0 ? 'neg' : ''}">${fmt(fn(s))}</span></td>`).join('')}<td><span class="${tot(serie.map(fn)) < 0 ? 'neg' : ''}">${fmt(tot(serie.map(fn)))}</span></td></tr>`;
    const filaPct = (nombre, fn) => `<tr><td class="muted">${esc(nombre)}</td>${serie.map((s) => `<td class="muted">${h.pct(fn(s))}</td>`).join('')}<td></td></tr>`;
    const tabla = `<div class="matriz-wrap"><table class="matriz"><thead><tr><th>Concepto</th>${serie.map((s) => `<th>${h.mesCorto(s.periodo)}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${filaTot('Ingresos', (s) => s.ingresos)}
      ${usadas('ingreso').map((c) => filaCat(c, 'porCategoriaIngreso')).join('')}
      ${filaTot('Gastos variables', (s) => -s.variables)}
      ${usadas('egreso', 'variable').map((c) => filaCat(c, 'porCategoriaEgreso', true)).join('')}
      ${filaTot('Margen de contribución', (s) => s.margenContribucion)}
      ${filaPct('Margen sobre ingresos', (s) => s.margenContribucionPct)}
      ${filaTot('Gastos fijos', (s) => -s.fijos)}
      ${usadas('egreso', 'fijo').map((c) => filaCat(c, 'porCategoriaEgreso', true)).join('')}
      ${filaTot('Resultado del período', (s) => s.resultado, 'total')}
      ${filaPct('Rentabilidad sobre ingresos', (s) => s.rentabilidadPct)}
      ${filaPct('Siniestralidad', (s) => s.siniestralidadPct)}
    </tbody></table></div>`;
    return `
      <div class="toolbar">${selectorRango(st)}
        <select class="select sm" data-change="unidad" aria-label="Unidad de negocio"><option value="">Toda la empresa</option>${h.op.unidades().map((o) => `<option value="${o.value}"${st.unidad === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <span class="grow"></span>
        <button class="btn btn-sm" data-action="exportar-er">${icon('download', 'i-sm')} Exportar CSV</button>
        <button class="btn btn-sm" data-action="imprimir">${icon('printer', 'i-sm')} Imprimir</button>
        <button class="btn btn-sm btn-ia" data-action="preguntar" data-q="Analizá el estado de resultados de ${h.mes(desde)} a ${h.mes(hasta)}: tendencias, meses atípicos, qué explica las variaciones del resultado y tres recomendaciones concretas.">${icon('sparkles', 'i-sm')} Analizar con IA</button>
      </div>
      ${h.tarjeta({ titulo: 'Resultado mensual', ic: 'chart', sub: `${calc.discriminaIva(db) ? 'Importes sin IVA · ' : ''}devengado`, cuerpo: graf.columnas({ etiquetas: serie.map((s) => h.mesCorto(s.periodo)), series: [{ nombre: 'Resultado', valores: serie.map((s) => s.resultado), n: 3 }], formato: h.$, alto: 200, titulo: 'Resultado mensual' }) })}
      <div class="mt">${h.tarjeta({ titulo: 'Estado de resultados', ic: 'receipt', sub: `${h.mes(desde)} a ${h.mes(hasta)}${st.unidad ? ` · ${esc(h.nombre.unidad(st.unidad))}` : ''}`, cuerpo: tabla })}</div>
      <p class="muted small mt">Criterio devengado: cada factura y cada cuota se imputan al mes al que corresponden, se hayan pagado o no. Para ver el dinero que efectivamente entró y salió, usá la pestaña «Flujo de fondos».</p>`;
  }

  /* ---------- Por unidad de negocio ---------- */
  function porUnidad(st) {
    const db = datos.db;
    const p = st.periodoU || h.ultimoCerrado();
    const r = calc.resumenPeriodo(db, p);
    const unidades = (datos.config().unidades || []).map((u) => Object.assign({ id: u.id, nombre: u.nombre }, r.porUnidad[u.id] || { ingresos: 0, egresos: 0, resultado: 0 }));
    const { desde, hasta } = rango(st);
    const serieU = (datos.config().unidades || []).map((u, i) => ({ nombre: u.nombre, valores: calc.serie(db, desde, hasta, { unidad: u.id }).map((s) => s.resultado), n: i + 1 }));
    return `
      <div class="toolbar"><strong class="small">Mes</strong>${h.periodo(p, 'pu')}</div>
      ${ui.table({
        cols: [
          { label: 'Unidad de negocio', primary: true, cell: (u) => esc(u.nombre) },
          { label: 'Ingresos', cls: 'num', cell: (u) => h.plata0(u.ingresos) },
          { label: 'Egresos', cls: 'num', cell: (u) => h.plata0(u.egresos) },
          { label: 'Resultado', cls: 'num', cell: (u) => h.signo(u.resultado) },
          { label: 'Margen', cls: 'num', cell: (u) => (u.ingresos ? h.pct((u.resultado / u.ingresos) * 100) : '<span class="muted">Centro de costo</span>') }
        ],
        rows: unidades,
        foot: `<tr><td>Total empresa</td><td class="num">${h.plata0(r.ingresos)}</td><td class="num">${h.plata0(r.egresos)}</td><td class="num">${h.signo(r.resultado)}</td><td class="num">${h.pct(r.rentabilidadPct)}</td></tr>`
      })}
      <div class="mt">${h.tarjeta({ titulo: 'Resultado por unidad de negocio', ic: 'chart', sub: `${h.mes(desde)} a ${h.mes(hasta)} · Administración general no tiene ingresos propios: es la estructura que sostienen las demás`, cuerpo: graf.columnas({ etiquetas: calc.fechas.rango(desde, hasta).map(h.mesCorto), series: serieU, formato: h.$, titulo: 'Resultado por unidad' }) })}</div>`;
  }

  /* ---------- Flujo de fondos ---------- */
  function flujo(st) {
    const db = datos.db;
    const dias = Number(st.dias || 90);
    const f = calc.flujoProyectado(db, { dias, hoy: h.hoy() });
    const meses = Array.from({ length: 12 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), i - 11));
    const hist = meses.map((p) => calc.resumenPeriodo(db, p).caja);
    return `
      <div class="toolbar"><select class="select sm" data-change="dias" aria-label="Horizonte">${[30, 60, 90, 120].map((d) => `<option value="${d}"${dias === d ? ' selected' : ''}>Próximos ${d} días</option>`).join('')}</select><span class="grow"></span>
        <button class="btn btn-sm btn-ia" data-action="preguntar" data-q="Revisá el flujo de fondos proyectado de los próximos ${dias} días. ¿Hay semanas críticas? ¿Qué pagos conviene reprogramar o qué cobros acelerar?">${icon('sparkles', 'i-sm')} Analizar con IA</button></div>
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Saldo hoy', value: h.M(f.saldoInicial), ic: 'bank' })}
        ${ui.kpi({ label: `Saldo proyectado a ${dias} días`, value: h.M(f.saldoFinal), hint: h.delta(f.saldoFinal, f.saldoInicial, { sufijo: 'vs. hoy' }), ic: 'trend-up' })}
        ${ui.kpi({ label: 'Saldo mínimo', value: `<span class="${f.minimo.saldo < 0 ? 'neg' : ''}">${h.M(f.minimo.saldo)}</span>`, hint: f.minimo.semana ? `Semana del ${h.fecha(f.minimo.semana)}` : 'Hoy', ic: 'alert', tone: f.minimo.saldo < 0 ? 'magenta' : '' })}
      </div>
      ${h.tarjeta({ titulo: 'Saldo proyectado por semana', ic: 'wallet', sub: 'Cobros y pagos pendientes por vencimiento (lo vencido cae en la primera semana) + estimaciones de meses no generados', cuerpo: graf.lineas({ etiquetas: f.semanas.map((s) => h.fecha(s.desde).slice(0, 5)), series: [{ nombre: 'Saldo proyectado', valores: f.semanas.map((s) => s.saldo), n: 1 }], area: true, formato: h.$, umbral: { valor: (datos.config().alertas || {}).saldoMinimo || 0, nombre: 'Saldo mínimo' } }) })}
      <div class="mt">${ui.table({
        cols: [
          { label: 'Semana', cell: (s) => `${h.fecha(s.desde)} al ${h.fecha(s.hasta)}${s.detalle.length ? `<span class="sub-line">${esc(s.detalle.slice(0, 3).join(' · '))}${s.detalle.length > 3 ? '…' : ''}</span>` : ''}` },
          { label: 'Cobros', cls: 'num', cell: (s) => h.plata0(s.cobros, 'pos') },
          { label: 'Pagos', cls: 'num', cell: (s) => h.plata0(s.pagos, 'neg') },
          { label: 'Neto', cls: 'num', cell: (s) => h.signo(s.neto) },
          { label: 'Saldo', cls: 'num', cell: (s) => h.signo(s.saldo) }
        ],
        rows: f.semanas
      })}</div>
      <div class="mt">${h.tarjeta({ titulo: 'Cobrado y pagado por mes', ic: 'swap', sub: 'Percibido: movimientos reales de caja y bancos, sin transferencias internas', cuerpo: graf.columnas({ etiquetas: meses.map(h.mesCorto), series: [{ nombre: 'Cobrado', valores: hist.map((c) => c.entradas), n: 1 }, { nombre: 'Pagado', valores: hist.map((c) => c.salidas), n: 2 }], formato: h.$ }) })}</div>`;
  }

  /* ---------- Indicadores ---------- */
  function indicadores(st) {
    const db = datos.db;
    const { desde, hasta } = rango(Object.assign({}, st, { meses: 12 }));
    const serie = calc.serie(db, desde, hasta);
    const max = (datos.config().alertas || {}).siniestralidadMax || 80;
    const pc = calc.porCobrar(db);
    const ult = serie[serie.length - 1] || {};
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: `Siniestralidad · ${h.mesCorto(hasta)}`, value: h.pct(ult.siniestralidadPct), hint: `Promedio 12 meses: ${h.pct(util.sum(serie.filter((s) => s.siniestralidadPct != null), (s) => s.siniestralidadPct) / (serie.filter((s) => s.siniestralidadPct != null).length || 1))}`, ic: 'heart', tone: ult.siniestralidadPct > max ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Margen de contribución', value: h.pct(ult.margenContribucionPct), ic: 'percent' })}
        ${ui.kpi({ label: 'Rentabilidad', value: h.pct(ult.rentabilidadPct), ic: 'trend-up', tone: ult.rentabilidadPct < 0 ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Morosidad', value: h.pct(pc.total ? (pc.vencido / pc.total) * 100 : 0), hint: `${h.M(pc.vencido)} vencidos`, ic: 'coins' })}
      </div>
      <div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Siniestralidad mensual', ic: 'heart', sub: 'Costo prestacional ÷ ingresos por cuotas', cuerpo: graf.lineas({ etiquetas: serie.map((s) => h.mesCorto(s.periodo)), series: [{ nombre: 'Siniestralidad %', valores: serie.map((s) => s.siniestralidadPct), n: 2 }], formato: h.pct, umbral: { valor: max, nombre: `Máximo ${max} %` } }) })}
        ${h.tarjeta({ titulo: 'Margen y rentabilidad', ic: 'percent', sub: 'Porcentaje sobre ingresos', cuerpo: graf.lineas({ etiquetas: serie.map((s) => h.mesCorto(s.periodo)), series: [{ nombre: 'Margen de contribución %', valores: serie.map((s) => s.margenContribucionPct), n: 1 }, { nombre: 'Rentabilidad %', valores: serie.map((s) => s.rentabilidadPct), n: 3 }], formato: h.pct }) })}
      </div>`;
  }

  SALUD.vistas.reportes = {
    titulo: 'Reportes',
    modulo: 'finanzas',
    render(ctx) {
      const tab = ['resultados', 'unidades', 'flujo', 'indicadores'].includes(ctx.sub) ? ctx.sub : 'resultados';
      return `
        ${h.pagina({ titulo: 'Reportes', sub: 'Estado de resultados, unidades de negocio, flujo de fondos e indicadores clave para decidir.' })}
        ${ui.tabs([
          { id: 'resultados', label: 'Estado de resultados', href: '#reportes-resultados' },
          { id: 'unidades', label: 'Por unidad de negocio', href: '#reportes-unidades' },
          { id: 'flujo', label: 'Flujo de fondos', href: '#reportes-flujo' },
          { id: 'indicadores', label: 'Indicadores', href: '#reportes-indicadores' }
        ], tab)}
        ${{ resultados: estadoResultados, unidades: porUnidad, flujo, indicadores }[tab](ctx.state)}`;
    },
    acciones: {
      preguntar: (el) => SALUD.vistas.asistente.preguntar(el.dataset.q),
      imprimir: () => root.print(),
      'pu-prev': (el, e, ctx) => { ctx.state.periodoU = calc.fechas.sumarMeses(ctx.state.periodoU || h.ultimoCerrado(), -1); ctx.render(); },
      'pu-next': (el, e, ctx) => { ctx.state.periodoU = calc.fechas.sumarMeses(ctx.state.periodoU || h.ultimoCerrado(), 1); ctx.render(); },
      'exportar-er': (el, e, ctx) => {
        const { desde, hasta } = rango(ctx.state);
        const serie = calc.serie(datos.db, desde, hasta, { unidad: ctx.state.unidad || null });
        const cats = datos.config().categorias || [];
        const fila = (n, fn) => [n].concat(serie.map((s) => h.csvNum(fn(s))));
        const rows = [['Concepto'].concat(serie.map((s) => h.mes(s.periodo)))];
        rows.push(fila('INGRESOS', (s) => s.ingresos));
        cats.filter((c) => c.tipo === 'ingreso').forEach((c) => rows.push(fila(`  ${c.nombre}`, (s) => s.porCategoriaIngreso[c.id] || 0)));
        rows.push(fila('GASTOS VARIABLES', (s) => s.variables));
        cats.filter((c) => c.tipo === 'egreso' && c.naturaleza === 'variable').forEach((c) => rows.push(fila(`  ${c.nombre}`, (s) => s.porCategoriaEgreso[c.id] || 0)));
        rows.push(fila('MARGEN DE CONTRIBUCIÓN', (s) => s.margenContribucion));
        rows.push(fila('GASTOS FIJOS', (s) => s.fijos));
        cats.filter((c) => c.tipo === 'egreso' && c.naturaleza === 'fijo').forEach((c) => rows.push(fila(`  ${c.nombre}`, (s) => s.porCategoriaEgreso[c.id] || 0)));
        rows.push(fila('RESULTADO', (s) => s.resultado));
        h.csv(`estado-de-resultados-${desde}-a-${hasta}.csv`, rows);
      }
    },
    cambios: {
      meses: (el, e, ctx) => { ctx.state.meses = el.value; ctx.render(); },
      hasta: (el, e, ctx) => { ctx.state.hasta = el.value; ctx.render(); },
      unidad: (el, e, ctx) => { ctx.state.unidad = el.value; ctx.render(); },
      dias: (el, e, ctx) => { ctx.state.dias = el.value; ctx.render(); },
      'pu-set': (el, e, ctx) => { ctx.state.periodoU = el.value; ctx.render(); }
    }
  };
})(window);
