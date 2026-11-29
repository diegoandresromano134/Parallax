/* ==========================================================================
   PARALLAX · Vista: Gastos y compras
   Comprobantes de compra con foto, desglose de IVA y crédito fiscal.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;
  const rubroNombre = (id) => (K.RUBROS.find((r) => r.id === id) || { nombre: id }).nombre;
  const tipoNombre = (id) => (K.TIPOS_COMPROBANTE.find((t) => t.id === id) || { nombre: id }).nombre;

  function filtrar(st) {
    const { start, end } = util.periodRange(st.periodo);
    const q = util.normalize(st.q || '');
    return store.all('gastos').filter((g) => g.fecha >= start && g.fecha <= end
      && (!st.rubro || g.rubro === st.rubro)
      && (!st.soloSin || g.tipoComprobante === 'sinComprobante' || (g.tipoComprobante === 'A' && !g.docId))
      && (!q || util.normalize(`${g.proveedor} ${g.descripcion || ''} ${g.cuitProveedor || ''}`).includes(q)))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
  }

  PLX.views.gastos = {
    title: 'Gastos y compras',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      st.periodo = st.periodo || util.periodOf();
      const rows = filtrar(st);
      const total = util.sum(rows, (g) => g.total);
      const credito = util.sum(rows.filter((g) => g.computaIva), (g) => g.iva);
      const sinComp = rows.filter((g) => g.tipoComprobante === 'sinComprobante').length;
      const sinFoto = rows.filter((g) => g.tipoComprobante === 'A' && !g.docId).length;
      const porRubro = {};
      rows.forEach((g) => { porRubro[g.rubro] = (porRubro[g.rubro] || 0) + g.total; });
      const top = Object.keys(porRubro).map((k) => ({ k, v: porRubro[k] })).sort((a, b) => b.v - a.v).slice(0, 5);
      const max = top.length ? top[0].v : 1;

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Gastos y compras</h1>
            <p class="page-sub">Cargá cada ticket o factura de compra. El sistema separa el IVA, indica cuánto es crédito fiscal y lo manda a la contabilidad.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" data-action="exportar" ${rows.length ? '' : 'disabled'}>${icon('download', 'i-sm')} CSV</button>
            <button class="btn btn-primary btn-sm" data-action="nuevo">${icon('plus', 'i-sm')} Nuevo gasto</button>
          </div>
        </div>

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Gastado en el período', value: util.money0(total), hint: `${rows.length} comprobantes`, ic: 'receipt' })}
          ${ui.kpi({ label: 'IVA recuperable', value: util.money0(credito), hint: 'Crédito fiscal de Facturas A', ic: 'shield' })}
          ${ui.kpi({ label: 'Facturas A sin foto', value: sinFoto, hint: 'Conviene adjuntar el respaldo', ic: 'alert', tone: sinFoto ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Sin comprobante', value: sinComp, hint: 'No dan crédito fiscal', ic: 'alert', tone: sinComp ? 'magenta' : '' })}
        </div>

        <div class="toolbar">
          ${ui.periodNav(st.periodo)}
          <div class="search">${icon('search', 'i-sm')}<input class="input" id="q-gastos" type="search" placeholder="Proveedor, CUIT o detalle" value="${esc(st.q || '')}" data-input="q"></div>
          <select class="select" data-change="rubro" aria-label="Rubro"><option value="">Todos los rubros</option>${K.RUBROS.map((r) => `<option value="${r.id}"${r.id === st.rubro ? ' selected' : ''}>${esc(r.nombre)}</option>`).join('')}</select>
          <label class="switch"><input type="checkbox" data-change="solo-sin"${st.soloSin ? ' checked' : ''}><span class="track"></span><span>Con faltantes</span></label>
        </div>

        <div>
          <section class="pcard">
            ${ui.table({
              rows,
              empty: `Sin gastos en ${util.periodLabel(st.periodo)}.`, emptyIcon: 'receipt',
              cols: [
                { label: 'Fecha', cell: (g) => `<span class="mono small">${util.fmtDate(g.fecha)}</span>` },
                { label: 'Proveedor', primary: true, cell: (g) => `<span class="strong">${esc(g.proveedor)}</span><span class="sub">${esc(rubroNombre(g.rubro))}${g.descripcion ? ` · ${esc(g.descripcion)}` : ''}</span>` },
                { label: 'Comprobante', cell: (g) => `${esc(tipoNombre(g.tipoComprobante))}<span class="sub mono">${esc([g.puntoVenta, g.numero].filter(Boolean).join('-'))}${g.cuitProveedor ? ` · ${esc(g.cuitProveedor)}` : ''}</span>` },
                { label: 'Neto', cls: 'num', cell: (g) => util.money(g.neto) },
                { label: 'IVA', cls: 'num', cell: (g) => (g.computaIva ? `<span class="is-ok">${util.money(g.iva)}</span>` : '—') },
                { label: 'Total', cls: 'num', cell: (g) => `<strong>${util.money(g.total)}</strong><span class="sub">${esc(PLX.contabilidad.nombreCuenta(g.cuentaId))}</span>` },
                { label: '', cls: 'actions', cell: (g) => (g.docId ? ui.iconBtn('ver-comp', 'eye', 'Ver foto del comprobante', `data-doc="${g.docId}"`) : '') + ui.iconBtn('editar', 'edit', 'Editar', `data-id="${g.id}"`) + ui.iconBtn('quitar', 'trash', 'Eliminar', `data-id="${g.id}"`) }
              ],
              foot: rows.length ? `<tr><td colspan="3" data-label="">Total del período</td><td class="num" data-label="Neto">${util.money(util.sum(rows, (g) => g.neto))}</td><td class="num" data-label="IVA">${util.money(credito)}</td><td class="num" data-label="Total">${util.money(total)}</td><td></td></tr>` : ''
            })}
          </section>
          <section class="pcard" style="margin-top:16px">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('chart', 'i-sm')} Por rubro</h2><p class="pcard-sub">Dónde se va el dinero este período</p></div></header>
            <div class="pcard-body">${top.length ? `<div class="hbars">${top.map((t) => `<div class="hbar"><span class="hbar-label" title="${esc(rubroNombre(t.k))}">${esc(rubroNombre(t.k))}</span><div class="hbar-track"><div class="hbar-bars" style="width:${Math.max(3, (t.v / max) * 78).toFixed(1)}%"><div class="hbar-seg c1" style="flex:1"></div></div><span class="hbar-value">${util.money0(t.v)}</span></div></div>`).join('')}</div>` : ui.empty('Sin datos.', 'chart')}</div>
          </section>
        </div>

        <div class="note" style="margin-top:16px">${icon('info', 'i-sm')}<div><strong>Para descontar el IVA</strong> el comprobante tiene que ser una <strong>Factura A a nombre de tu empresa</strong> (con su CUIT). Los tickets y las Facturas B o C no dan crédito fiscal: el IVA queda como parte del costo. Guardá siempre la foto del comprobante.</div></div>`;
    },

    inputs: { q(el, e, ctx) { ctx.state.q = el.value; ctx.render(); } },
    changes: {
      'period-set'(el, e, ctx) { if (el.value) { ctx.state.periodo = el.value; ctx.render(); } },
      rubro(el, e, ctx) { ctx.state.rubro = el.value; ctx.render(); },
      'solo-sin'(el, e, ctx) { ctx.state.soloSin = el.checked; ctx.render(); }
    },
    actions: {
      'period-prev'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, -1); ctx.render(); },
      'period-next'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, 1); ctx.render(); },
      nuevo: () => PLX.forms.gasto(),
      editar: (el) => PLX.forms.gasto(el.dataset.id),
      'ver-comp': (el) => PLX.contabilidad.verComprobante(el.dataset.doc),
      async quitar(el) {
        const g = store.get('gastos', el.dataset.id);
        if (!g) return;
        if (!(await ui.confirm({ title: 'Eliminar gasto', message: `Se elimina el gasto de ${esc(g.proveedor)} por ${util.money(g.total)}. También sale de la contabilidad.`, confirmLabel: 'Eliminar', danger: true }))) return;
        if (g.docId) { const d = store.get('documentos', g.docId); if (d) PLX.backend.files.remove(d).catch(() => {}); }
        store.remove('gastos', g.id);
        ui.toast('Gasto eliminado.');
      },
      exportar(el, e, ctx) {
        const rows = filtrar(ctx.state);
        const f = [['Fecha', 'Proveedor', 'CUIT', 'Comprobante', 'Número', 'Rubro', 'Cuenta contable', 'Neto', 'IVA', 'Otros tributos', 'Total', 'Crédito fiscal', 'Pagado desde', 'Detalle']]
          .concat(rows.map((g) => [g.fecha, g.proveedor, g.cuitProveedor || '', tipoNombre(g.tipoComprobante), [g.puntoVenta, g.numero].filter(Boolean).join('-'), rubroNombre(g.rubro), (K.RUBROS.find((r) => r.id === g.rubro) || {}).cuenta || '', K.util.num(g.neto), K.util.num(g.iva), K.util.num(g.otros || 0), K.util.num(g.total), g.computaIva ? 'Sí' : 'No', PLX.contabilidad.nombreCuenta(g.cuentaId), g.descripcion || '']));
        util.download(`${PLX.slug ? PLX.slug() : 'parallax'}-gastos-${ctx.state.periodo}.csv`, K.util.csv(f), 'text/csv;charset=utf-8');
      }
    }
  };
})(window);
