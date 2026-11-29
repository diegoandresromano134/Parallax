/* ==========================================================================
   PARALLAX · Vista: Tesorería
   Cuentas (caja chica, bancos, cuenta de impuestos), saldos y movimientos.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;
  const TIPO = { caja: 'Caja', banco: 'Banco', impuestos: 'Impuestos', otra: 'Otra' };
  const ORIGEN = {
    cobro: ['Cobro', 'cyan'], gasto: ['Gasto', 'outline'], reposicion: ['Reposición', 'outline'], reserva: ['Reserva de impuestos', 'magenta'],
    transferencia: ['Transferencia', 'outline'], aporte: ['Aporte', 'cyan'], retiro: ['Retiro', 'magenta'], impuesto: ['Impuesto', 'magenta'],
    comision: ['Comisión', 'outline'], ajuste: ['Ajuste de caja', 'outline'], manual: ['Manual', 'outline']
  };

  PLX.views.tesoreria = {
    title: 'Tesorería',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      st.periodo = st.periodo || util.periodOf();
      const db = store.db;
      const hoy = util.todayStr();
      const cs = K.saldos(db, hoy);
      const total = util.sum(cs, (c) => c.saldo);
      const { start, end } = util.periodRange(st.periodo);
      const movs = K.movimientosDe(db).filter((m) => m.fecha >= start && m.fecha <= end && (!st.cuentaId || m.cuentaId === st.cuentaId)).sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.id).localeCompare(String(a.id)));
      const ing = util.sum(movs.filter((m) => m.tipo === 'ingreso'), (m) => m.importe);
      const egr = util.sum(movs.filter((m) => m.tipo === 'egreso'), (m) => m.importe);
      // Las transferencias entre cuentas propias no son ingresos ni egresos del negocio
      const propias = util.sum(movs.filter((m) => m.transferId && m.tipo === 'ingreso'), (m) => m.importe);

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Tesorería</h1>
            <p class="page-sub">Dónde está el dinero: caja chica, cuenta operativa y cuenta de impuestos, con todos sus movimientos.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" data-action="nueva-cuenta">${icon('plus', 'i-sm')} Nueva cuenta</button>
            <button class="btn btn-sm" data-action="transferir">${icon('refresh', 'i-sm')} Transferir</button>
            <button class="btn btn-primary btn-sm" data-action="movimiento">${icon('plus', 'i-sm')} Registrar movimiento</button>
          </div>
        </div>

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Total disponible', value: util.money0(total), hint: `${cs.length} cuentas al ${util.fmtDate(hoy)}`, ic: 'database' })}
          ${cs.map((c) => ui.kpi({ label: c.nombre, value: util.money0(c.saldo), hint: TIPO[c.tipo] || '', ic: c.tipo === 'caja' ? 'coffee' : c.tipo === 'impuestos' ? 'shield' : 'office', tone: c.tipo === 'impuestos' ? 'magenta' : '' })).join('')}
        </div>

        <section class="pcard">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('database', 'i-sm')} Cuentas</h2><p class="pcard-sub">Los datos bancarios se usan para indicar adónde transferir la reserva de impuestos.</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: cs,
            cols: [
              { label: 'Cuenta', primary: true, cell: (c) => `<span class="strong">${esc(c.nombre)}</span><span class="sub mono">${esc(c.codigo)} · ${TIPO[c.tipo] || ''}</span>` },
              { label: 'Banco', cell: (c) => `${esc(c.banco || '—')}<span class="sub mono">${esc(c.alias || c.cbu || '')}</span>` },
              { label: 'Saldo inicial', cls: 'num', cell: (c) => `${util.money(c.saldoInicial || 0)}<span class="sub">al ${util.fmtDate(c.fechaSaldo)}</span>` },
              { label: 'Saldo actual', cls: 'num', cell: (c) => `<strong>${util.money(c.saldo)}</strong>` },
              { label: '', cls: 'actions', cell: (c) => ui.iconBtn('ver-cuenta', 'eye', 'Ver movimientos', `data-id="${c.id}"`) + ui.iconBtn('editar-cuenta', 'edit', 'Editar cuenta', `data-id="${c.id}"`) }
            ]
          })}</div>
        </section>

        <div class="toolbar" style="margin-top:16px">
          ${ui.periodNav(st.periodo)}
          <select class="select" data-change="cuenta" aria-label="Filtrar por cuenta">
            <option value="">Todas las cuentas</option>
            ${cs.map((c) => `<option value="${c.id}"${c.id === st.cuentaId ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('')}
          </select>
        </div>
        <section class="pcard">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('pulse', 'i-sm')} Movimientos de ${util.periodLabel(st.periodo)}</h2><p class="pcard-sub">Entradas ${util.money(ing - propias)} · salidas ${util.money(egr - propias)} · transferencias entre cuentas propias ${util.money(propias)}</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: movs,
            empty: 'Sin movimientos en el período.', emptyIcon: 'database',
            cols: [
              { label: 'Fecha', cell: (m) => `<span class="mono small">${util.fmtDate(m.fecha)}</span>` },
              { label: 'Concepto', primary: true, cell: (m) => `<span class="strong">${esc(m.concepto || '')}</span>` },
              { label: 'Cuenta', cell: (m) => esc(PLX.contabilidad.nombreCuenta(m.cuentaId)) },
              { label: 'Origen', cell: (m) => { const o = ORIGEN[m.origen] || ORIGEN.manual; return ui.badge(o[0], o[1]); } },
              { label: 'Entrada', cls: 'num', cell: (m) => (m.tipo === 'ingreso' ? `<span class="is-ok">${util.money(m.importe)}</span>` : '') },
              { label: 'Salida', cls: 'num', cell: (m) => (m.tipo === 'egreso' ? `<span class="is-bad">${util.money(m.importe)}</span>` : '') },
              { label: '', cls: 'actions', cell: (m) => (m.auto ? `<span class="sub" title="Se genera sola desde ${m.origen === 'cobro' ? 'el cobro' : 'el gasto'}">auto</span>` : ui.iconBtn('quitar-mov', 'trash', 'Eliminar movimiento', `data-id="${m.id}"`)) }
            ]
          })}</div>
        </section>`;
    },

    changes: {
      'period-set'(el, e, ctx) { if (el.value) { ctx.state.periodo = el.value; ctx.render(); } },
      cuenta(el, e, ctx) { ctx.state.cuentaId = el.value; ctx.render(); }
    },
    actions: {
      'period-prev'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, -1); ctx.render(); },
      'period-next'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, 1); ctx.render(); },
      'nueva-cuenta': () => PLX.forms.cuenta(),
      'editar-cuenta': (el) => PLX.forms.cuenta(el.dataset.id),
      'ver-cuenta'(el, e, ctx) { ctx.state.cuentaId = el.dataset.id; ctx.render(); },
      transferir: () => PLX.forms.transferencia(),
      movimiento: () => PLX.forms.movimiento(),
      async 'quitar-mov'(el) {
        const m = store.get('movimientos', el.dataset.id);
        if (!m) return;
        const ok = await ui.confirm({ title: 'Eliminar movimiento', message: m.transferId ? 'Es parte de una transferencia: se eliminan las dos puntas.' : `Se elimina «${esc(m.concepto || '')}» por ${util.money(m.importe)}.`, confirmLabel: 'Eliminar', danger: true });
        if (!ok) return;
        const ids = m.transferId ? store.all('movimientos').filter((x) => x.transferId === m.transferId).map((x) => x.id) : [m.id];
        ids.forEach((id) => store.remove('movimientos', id));
        // Una reserva de impuestos que dependía de esta transferencia vuelve a quedar pendiente
        if (m.transferId) store.all('reservasImpuestos').filter((r) => (r.transferIds || []).includes(m.transferId)).map((r) => r.id).forEach((id) => store.remove('reservasImpuestos', id));
        ui.toast('Movimiento eliminado.');
      }
    }
  };
})(window);
