/* ==========================================================================
   PARALLAX · Vista: Estadísticas
   Ingresos, gastos y resultado mes a mes; clientes, rubros y cobranza.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;

  function barrasMensuales(serie) {
    const max = Math.max(1, ...serie.flatMap((s) => [s.ingresos, s.gastos]));
    const w = (v) => `${Math.max(v > 0 ? 3 : 0, (v / max) * 100).toFixed(1)}%`;
    return `<div class="mbars" role="img" aria-label="Ingresos y gastos por mes">
      ${serie.map((s) => {
        const tip = esc(`<strong>${util.periodLabel(s.periodo)}</strong><span class="tv">Ingresos: ${util.money(s.ingresos)}</span><span class="tv">Gastos: ${util.money(s.gastos)}</span><span class="tv">Resultado: ${util.money(s.resultado)}</span>`);
        return `<div class="mb" data-tip="${tip}"><div class="mb-cols"><i class="mb-i" style="height:${w(s.ingresos)}"></i><i class="mb-g" style="height:${w(s.gastos)}"></i></div><span>${util.periodLabel(s.periodo, true).slice(0, 3)}</span></div>`;
      }).join('')}
    </div>
    <div class="legend" style="margin-top:10px"><span><i style="background:var(--chart-1)"></i>Ingresos (neto)</span><span><i style="background:var(--chart-2)"></i>Gastos</span></div>`;
  }

  function lista(items, etiqueta, valor, vacio) {
    if (!items.length) return ui.empty(vacio, 'chart');
    const max = Math.max(1, ...items.map(valor));
    return `<div class="hbars">${items.slice(0, 8).map((x) => `<div class="hbar"><span class="hbar-label" title="${esc(etiqueta(x))}">${esc(etiqueta(x))}</span><div class="hbar-track"><div class="hbar-bars" style="width:${Math.max(3, (valor(x) / max) * 78).toFixed(1)}%"><div class="hbar-seg c1" style="flex:1"></div></div><span class="hbar-value">${util.money0(valor(x))}</span></div></div>`).join('')}</div>`;
  }

  PLX.views.estadisticas = {
    title: 'Estadísticas',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      st.anio = st.anio || new Date().getFullYear();
      const e = K.estadisticas(store.db, st.anio);
      const anios = []; for (let a = new Date().getFullYear() + 1; a >= new Date().getFullYear() - 6; a--) anios.push(a);
      const sal = K.saldos(store.db, util.todayStr());
      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Estadísticas</h1>
            <p class="page-sub">Cómo viene el negocio: ingresos, gastos, resultado, clientes y cobranza.</p>
          </div>
          <div class="page-actions"><select class="select" data-change="anio" aria-label="Año">${anios.map((a) => `<option value="${a}"${a === Number(st.anio) ? ' selected' : ''}>${a}</option>`).join('')}</select></div>
        </div>

        <div class="grid grid-kpi" style="grid-template-columns:repeat(auto-fit,minmax(230px,1fr))">
          ${ui.kpi({ label: 'Ingresos del año', value: util.money0(e.totalIngresos), hint: 'Neto, sin IVA', ic: 'chart' })}
          ${ui.kpi({ label: 'Gastos del año', value: util.money0(e.totalGastos), hint: `${e.cantidadGastos} comprobantes`, ic: 'receipt', tone: 'magenta' })}
          ${ui.kpi({ label: 'Resultado', value: util.money0(e.resultado), hint: `Margen ${util.num(e.margen)} %`, ic: 'pulse', tone: e.resultado < 0 ? 'magenta' : '' })}
          ${ui.kpi({ label: 'A cobrar', value: util.money0(e.aCobrar), hint: e.diasCobro == null ? 'Sin cobros todavía' : `Cobrás en ${e.diasCobro} días en promedio`, ic: 'clock' })}
          ${ui.kpi({ label: 'Dinero disponible', value: util.money0(util.sum(sal, (c) => c.saldo)), hint: `${sal.length} cuentas`, ic: 'database' })}
        </div>

        <section class="pcard">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('chart', 'i-sm')} Mes a mes · ${st.anio}</h2><p class="pcard-sub">Ingresos devengados (resúmenes emitidos) frente a gastos del mes</p></div></header>
          <div class="pcard-body">${barrasMensuales(e.serie)}</div>
        </section>

        <div class="grid grid-3-2" style="margin-top:16px">
          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('users', 'i-sm')} Clientes que más facturan</h2><p class="pcard-sub">Neto del año</p></div></header>
            <div class="pcard-body">${lista(e.clientes, (x) => x.cliente, (x) => x.neto, 'Sin ventas en el año.')}</div>
          </section>
          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('layers', 'i-sm')} De qué vienen los ingresos</h2><p class="pcard-sub">Por tipo de servicio</p></div></header>
            <div class="pcard-body">${lista(e.categorias, (x) => x.categoria, (x) => x.neto, 'Sin ventas en el año.')}</div>
          </section>
        </div>

        <div class="grid grid-3-2" style="margin-top:16px">
          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('package', 'i-sm')} En qué se gasta</h2><p class="pcard-sub">Por rubro, en el año</p></div></header>
            <div class="pcard-body">${lista(e.rubros, (x) => x.rubro, (x) => x.total, 'Sin gastos cargados.')}</div>
          </section>
          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('receipt', 'i-sm')} IVA del año</h2><p class="pcard-sub">Débito, crédito y resultado mes a mes</p></div></header>
            <div class="pcard-body flush">${ui.table({ rows: e.serie.filter((s) => s.ivaDebito || s.ivaCredito), empty: 'Sin movimientos de IVA.', emptyIcon: 'receipt', cols: [
              { label: 'Mes', primary: true, cell: (s) => util.periodLabel(s.periodo, true) },
              { label: 'Débito', cls: 'num', cell: (s) => util.money0(s.ivaDebito) },
              { label: 'Crédito', cls: 'num', cell: (s) => util.money0(s.ivaCredito) },
              { label: 'Saldo', cls: 'num', cell: (s) => util.money0(s.ivaDebito - s.ivaCredito) }
            ] })}</div>
          </section>
        </div>`;
    },
    changes: { anio(el, e, ctx) { ctx.state.anio = Number(el.value); ctx.render(); } }
  };
})(window);
