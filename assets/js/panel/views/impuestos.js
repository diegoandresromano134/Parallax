/* ==========================================================================
   PARALLAX · Vista: Impuestos y reserva
   De cada cobro, cuánto separar (IVA, Ingresos Brutos, etc.), por contrato y
   por cuenta de destino, y la transferencia a la cuenta de impuestos.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;
  const cuenta = (id) => PLX.contabilidad.nombreCuenta(id);
  const BASE = { iva: 'del IVA', neto: 'del neto', total: 'del total' };

  function detalleCobro(x) {
    ui.modal({
      title: `Cálculo de la reserva · ${x.locatario}`, sub: `${esc(x.resumen)} · cobro del ${util.fmtDate(x.pago.fecha)}`, size: 'narrow', cancelLabel: 'Cerrar',
      body: `<dl class="dl">
        <div><dt>Cobrado</dt><dd><strong>${util.money(x.importe)}</strong></dd></div>
        <div><dt>Neto</dt><dd>${util.money(x.neto)}</dd></div>
        <div><dt>IVA incluido</dt><dd>${util.money(x.iva)}</dd></div>
        ${x.lineas.map((l) => `<div><dt>${esc(l.nombre)}</dt><dd>${util.money(l.importe)} <span class="muted small">(${util.num(l.porcentaje)} % ${BASE[l.base] || ''} → ${esc(cuenta(l.cuentaId))})</span></dd></div>`).join('')}
        <div><dt>A separar</dt><dd><strong class="is-bad">${util.money(x.aSeparar)}</strong></dd></div>
        <div><dt>Queda libre</dt><dd><strong class="is-ok">${util.money(x.libre)}</strong></dd></div>
      </dl>
      <h4 style="margin:16px 0 8px;font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)">Por contrato</h4>
      ${ui.table({ rows: x.porContrato, cols: [{ label: 'Contrato', primary: true, cell: (k) => `<span class="mono">${esc(k.contrato)}</span>` }, { label: 'Cobrado', cls: 'num', cell: (k) => util.money(k.importe) }, { label: 'A separar', cls: 'num', cell: (k) => util.money(k.aSeparar) }, { label: 'Libre', cls: 'num', cell: (k) => util.money(k.libre) }] })}`
    });
  }

  PLX.views.impuestos = {
    title: 'Impuestos y reserva',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      st.periodo = st.periodo || util.periodOf();
      const db = store.db;
      const cfg = K.cfg(db);
      const hoy = util.todayStr();
      const res = K.reservasDe(db);
      const pendientes = res.filter((x) => x.estado === 'pendiente');
      const grupos = K.pendientesPorCuenta(db);
      const totalPend = util.sum(pendientes, (x) => x.aSeparar);
      const { start, end } = util.periodRange(st.periodo);
      const delMes = res.filter((x) => x.pago.fecha >= start && x.pago.fecha <= end);
      const porContrato = K.reservaPorContrato(db, { desde: start, hasta: end });
      const reglasCols = [...new Set(porContrato.flatMap((c) => Object.keys(c.porRegla)))];
      const iva = K.posicionIva(db, Number(st.periodo.slice(0, 4))).find((p) => p.periodo === st.periodo) || { debito: 0, credito: 0, aPagar: 0, saldoFavor: 0, saldoFavorAnterior: 0 };
      const saldoImp = K.saldoCuenta(db, cfg.cuentaImpuestosId, hoy);

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Impuestos y reserva</h1>
            <p class="page-sub">Cuando cobrás, el sistema calcula cuánto de ese dinero es de los impuestos y te dice a qué cuenta pasarlo. Lo que queda es tuyo.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" data-action="pagar-impuesto">${icon('receipt', 'i-sm')} Registrar pago de impuesto</button>
            <button class="btn btn-sm" data-action="nueva-regla">${icon('plus', 'i-sm')} Nueva regla</button>
          </div>
        </div>

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Para transferir ahora', value: util.money0(totalPend), hint: `${pendientes.length} ${pendientes.length === 1 ? 'cobro' : 'cobros'} sin derivar`, ic: 'arrow-right', tone: totalPend ? 'magenta' : '' })}
          ${ui.kpi({ label: 'En la cuenta de impuestos', value: util.money0(saldoImp), hint: cuenta(cfg.cuentaImpuestosId), ic: 'shield' })}
          ${ui.kpi({ label: `IVA a pagar · ${util.periodLabel(st.periodo, true)}`, value: util.money0(iva.aPagar), hint: `Débito ${util.money0(iva.debito)} − crédito ${util.money0(iva.credito)}${iva.saldoFavorAnterior ? ` − saldo a favor ${util.money0(iva.saldoFavorAnterior)}` : ''}`, ic: 'receipt' })}
          ${ui.kpi({ label: 'Saldo de IVA a favor', value: util.money0(iva.saldoFavor), hint: 'Se arrastra al mes siguiente', ic: 'check' })}
        </div>

        ${grupos.length ? `<section class="pcard" style="margin-bottom:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('arrow-right', 'i-sm')} Transferí esto hoy</h2><p class="pcard-sub">Pasá estos importes a cada cuenta y después marcalo como transferido.</p></div>
            <button class="btn btn-primary btn-sm" data-action="transferir-todo">${icon('check', 'i-sm')} Ya lo transferí</button></header>
          <div class="pcard-body flush">${ui.table({
            rows: grupos,
            cols: [
              { label: 'Desde', cell: (g) => esc(cuenta(g.origenId)) },
              { label: 'Hacia', primary: true, cell: (g) => { const c = K.cuentaFin(db, g.destinoId) || {}; return `<span class="strong">${esc(c.nombre || '(cuenta eliminada)')}</span><span class="sub mono">${esc([c.banco, c.alias || c.cbu].filter(Boolean).join(' · '))}</span>`; } },
              { label: 'Qué incluye', cell: (g) => Object.keys(g.porRegla).map((k) => `<span class="sub" style="display:block">${esc(k)}: ${util.money(g.porRegla[k])}</span>`).join('') },
              { label: 'Importe a transferir', cls: 'num', cell: (g) => `<strong class="is-bad">${util.money(g.importe)}</strong><span class="sub">${g.cobros} ${g.cobros === 1 ? 'cobro' : 'cobros'}</span>` },
              { label: '', cls: 'actions', cell: (g) => { const c = K.cuentaFin(db, g.destinoId) || {}; return c.alias || c.cbu ? `<button type="button" class="btn btn-xs" data-action="copiar" data-txt="${esc(c.alias || c.cbu)}">${icon('copy', 'i-sm')} Copiar ${c.alias ? 'alias' : 'CBU'}</button>` : ''; } }
            ]
          })}</div>
        </section>` : `<div class="note" style="margin-bottom:16px">${icon('check', 'i-sm')}<div><strong>No hay nada pendiente.</strong> Toda la reserva de impuestos ya está en su cuenta.</div></div>`}

        <div class="toolbar">${ui.periodNav(st.periodo)}</div>

        <section class="pcard">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('contract', 'i-sm')} Por contrato · ${util.periodLabel(st.periodo)}</h2><p class="pcard-sub">De cada contrato: lo cobrado, lo que va a impuestos y lo que queda libre.</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: porContrato,
            empty: 'Sin cobros en el período.', emptyIcon: 'contract',
            cols: [
              { label: 'Contrato', primary: true, cell: (c) => `<span class="strong mono">${esc(c.contrato)}</span><span class="sub">${esc(c.cliente)}</span>` },
              { label: 'Cobrado', cls: 'num', cell: (c) => util.money(c.cobrado) },
              ...reglasCols.map((r) => ({ label: r, cls: 'num', cell: (c) => (c.porRegla[r] ? util.money(c.porRegla[r]) : '—') })),
              { label: 'A separar', cls: 'num', cell: (c) => `<strong class="is-bad">${util.money(c.aSeparar)}</strong>` },
              { label: 'Libre', cls: 'num', cell: (c) => `<strong class="is-ok">${util.money(c.libre)}</strong>` }
            ],
            foot: porContrato.length ? `<tr><td data-label="">Total</td><td class="num" data-label="Cobrado">${util.money(util.sum(porContrato, (c) => c.cobrado))}</td>${reglasCols.map((r) => `<td class="num" data-label="${esc(r)}">${util.money(util.sum(porContrato, (c) => c.porRegla[r] || 0))}</td>`).join('')}<td class="num" data-label="A separar">${util.money(util.sum(porContrato, (c) => c.aSeparar))}</td><td class="num" data-label="Libre">${util.money(util.sum(porContrato, (c) => c.libre))}</td></tr>` : ''
          })}</div>
        </section>

        <section class="pcard" style="margin-top:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('receipt', 'i-sm')} Cobros del período</h2><p class="pcard-sub">Cada cobro con su reserva.</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: delMes,
            empty: 'Sin cobros en el período.', emptyIcon: 'receipt',
            cols: [
              { label: 'Fecha', cell: (x) => `<span class="mono small">${util.fmtDate(x.pago.fecha)}</span>` },
              { label: 'Cliente', primary: true, cell: (x) => `<span class="strong">${esc(x.locatario)}</span><span class="sub mono">${esc(x.resumen)}</span>` },
              { label: 'Cobrado', cls: 'num', cell: (x) => util.money(x.importe) },
              { label: 'IVA', cls: 'num', cell: (x) => util.money(x.iva) },
              { label: 'A separar', cls: 'num', cell: (x) => `<strong>${util.money(x.aSeparar)}</strong>` },
              { label: 'Libre', cls: 'num', cell: (x) => util.money(x.libre) },
              { label: 'Estado', cell: (x) => (x.estado === 'transferida' ? ui.badge(`Transferida ${util.fmtDate(x.fechaTransferencia)}`, 'cyan', true) : ui.badge('Pendiente', 'magenta', true)) },
              { label: '', cls: 'actions', cell: (x) => ui.iconBtn('detalle', 'eye', 'Ver el cálculo', `data-id="${x.pago.id}"`) }
            ]
          })}</div>
        </section>

        <section class="pcard" style="margin-top:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('sliders', 'i-sm')} Reglas de reserva</h2><p class="pcard-sub">Qué porcentaje de cada cobro se separa y a qué cuenta va. Se aplican a los cobros que todavía no se transfirieron.</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: cfg.reservas,
            cols: [
              { label: 'Regla', primary: true, cell: (r) => `<span class="strong">${esc(r.nombre)}</span><span class="sub">${r.tipo === 'iva' ? 'IVA débito fiscal' : 'Impuesto sobre los ingresos'}</span>` },
              { label: 'Porcentaje', cls: 'num', cell: (r) => `${util.num(r.porcentaje)} % ${BASE[r.base] || ''}` },
              { label: 'Va a la cuenta', cell: (r) => esc(cuenta(r.cuentaId)) },
              { label: 'Estado', cell: (r) => (r.activa ? ui.badge('Activa', 'cyan', true) : ui.badge('Apagada', 'outline')) },
              { label: '', cls: 'actions', cell: (r) => ui.iconBtn('editar-regla', 'edit', 'Editar', `data-id="${r.id}"`) + ui.iconBtn('quitar-regla', 'trash', 'Eliminar', `data-id="${r.id}"`) }
            ]
          })}</div>
        </section>

        <div class="note" style="margin-top:16px">${icon('info', 'i-sm')}<div><strong>Son porcentajes de referencia.</strong> El IVA se toma del propio cobro. Ingresos Brutos, Ganancias y las tasas municipales dependen de tu actividad y de tu jurisdicción: definí los porcentajes con tu contador. Podés dividir la reserva en varias cuentas asignando una cuenta distinta a cada regla.</div></div>`;
    },

    changes: { 'period-set'(el, e, ctx) { if (el.value) { ctx.state.periodo = el.value; ctx.render(); } } },
    actions: {
      'period-prev'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, -1); ctx.render(); },
      'period-next'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, 1); ctx.render(); },
      detalle(el) { const x = K.reservasDe(store.db).find((r) => r.pago.id === el.dataset.id); if (x) detalleCobro(x); },
      async 'transferir-todo'() {
        const plan = K.planTransferenciaReservas(store.db, null, { fecha: util.todayStr(), uid: (p) => util.uid(p) });
        if (!plan.reservas.length) return;
        const ok = await ui.confirm({ title: 'Marcar como transferido', message: `Se registra el traspaso de <strong>${util.money(plan.total)}</strong> entre tus cuentas (${plan.reservas.length} ${plan.reservas.length === 1 ? 'cobro' : 'cobros'}). Hacé la transferencia real en tu banco si todavía no la hiciste.`, confirmLabel: 'Registrar traspaso' });
        if (!ok) return;
        plan.movimientos.forEach((m) => store.insert('movimientos', m, 'mov'));
        plan.reservas.forEach((r) => store.insert('reservasImpuestos', r, 'rsv'));
        ui.toast(`Reserva transferida: ${util.money(plan.total)}.`);
      },
      copiar(el) { try { root.navigator.clipboard.writeText(el.dataset.txt); ui.toast('Copiado.'); } catch (e) { ui.toast(el.dataset.txt); } },
      'pagar-impuesto': () => PLX.forms.movimiento({ tipoMov: 'impuesto', cuentaId: K.cfg(store.db).cuentaImpuestosId }),
      'nueva-regla': () => PLX.forms.regla(),
      'editar-regla': (el) => PLX.forms.regla(el.dataset.id),
      async 'quitar-regla'(el) {
        if (!(await ui.confirm({ title: 'Eliminar regla', message: 'Los cobros pendientes dejan de separar este importe. Lo ya transferido no cambia.', confirmLabel: 'Eliminar', danger: true }))) return;
        store.setConfig({ contable: { reservas: K.cfg(store.db).reservas.filter((r) => r.id !== el.dataset.id) } });
        ui.toast('Regla eliminada.');
      }
    }
  };
})(window);
