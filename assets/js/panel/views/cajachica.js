/* ==========================================================================
   PARALLAX · Vista: Caja chica
   Fondo fijo que se renueva cada semana: entradas, salidas con ticket,
   arqueo y reposición.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;

  PLX.views.cajachica = {
    title: 'Caja chica',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      const cfg = K.cfg(store.db);
      const cuentaId = cfg.cuentaCajaId;
      const caja = K.cuentaFin(store.db, cuentaId);
      if (!caja) return `<div class="empty" style="padding:60px 0">No hay una cuenta de caja chica. Creala en <a href="#tesoreria" style="color:var(--cyan)">Tesorería</a>.</div>`;
      st.ref = st.ref || util.todayStr();
      const sem = K.semanaDe(st.ref, cfg.inicioSemana);
      const hoy = util.todayStr();
      const esActual = sem.desde <= hoy && hoy <= sem.hasta;
      const res = K.cajaResumen(store.db, cuentaId, sem.desde, sem.hasta);
      const cerrada = store.all('rendiciones').find((r) => r.cuentaId === cuentaId && r.hasta === sem.hasta);
      const saldoHoy = K.saldoCuenta(store.db, cuentaId, hoy);
      // Semanas anteriores con movimientos y sin cierre
      const abiertas = K.preCierre(store.db, hoy.slice(0, 4), hoy).find((i) => i.id === 'semanas');
      let corrido = res.saldoInicial;
      const filas = res.movimientos.map((m) => { corrido = util.round2(corrido + (m.tipo === 'ingreso' ? m.importe : -m.importe)); return Object.assign({ saldo: corrido }, m); });
      const gastosSem = store.all('gastos').filter((g) => g.cuentaId === cuentaId && g.fecha >= sem.desde && g.fecha <= sem.hasta);
      const rend = store.all('rendiciones').filter((r) => r.cuentaId === cuentaId).sort((a, b) => b.hasta.localeCompare(a.hasta)).slice(0, 12);

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Caja chica</h1>
            <p class="page-sub">Fondo fijo de ${util.money0(cfg.fondoCajaChica)} que se renueva cada semana: anotá lo que entra y lo que sale con su ticket, y cerrá la semana con el arqueo.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" data-action="ingreso">${icon('plus', 'i-sm')} Entrada de dinero</button>
            <button class="btn btn-primary btn-sm" data-action="gasto">${icon('receipt', 'i-sm')} Salida con ticket</button>
            ${esActual || !cerrada ? `<button class="btn btn-sm btn-outline-cyan" data-action="cerrar" ${cerrada ? 'disabled' : ''}>${icon('check', 'i-sm')} Cerrar la semana</button>` : ''}
          </div>
        </div>

        ${abiertas && abiertas.cantidad ? `<div class="note is-magenta" style="margin-bottom:16px">${icon('alert', 'i-sm')}<div><strong>Hay ${abiertas.cantidad} ${abiertas.cantidad === 1 ? 'semana anterior' : 'semanas anteriores'} sin cierre.</strong> Navegá hasta esas semanas y hacé el arqueo para dejar la caja conciliada.</div></div>` : ''}

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Efectivo en caja hoy', value: util.money0(saldoHoy), hint: `Fondo fijo ${util.money0(cfg.fondoCajaChica)}`, ic: 'coffee' })}
          ${ui.kpi({ label: 'Gastado en la semana', value: util.money0(res.egresos), hint: `${gastosSem.length} ${gastosSem.length === 1 ? 'comprobante' : 'comprobantes'}`, ic: 'receipt', tone: 'magenta' })}
          ${ui.kpi({ label: 'Entró en la semana', value: util.money0(res.ingresos), hint: 'Reposiciones y entradas', ic: 'arrow-down' })}
          ${ui.kpi({ label: 'A reponer', value: util.money0(Math.max(0, cfg.fondoCajaChica - saldoHoy)), hint: 'Para volver al fondo fijo', ic: 'refresh' })}
        </div>

        <div class="toolbar">
          <div class="period-nav" role="group" aria-label="Semana">
            ${ui.iconBtn('sem-prev', 'chevron-left', 'Semana anterior')}
            <span class="strong" style="padding:0 6px">Semana del ${util.fmtDate(sem.desde)} al ${util.fmtDate(sem.hasta)}${esActual ? ' · en curso' : ''}</span>
            ${ui.iconBtn('sem-next', 'chevron-right', 'Semana siguiente')}
          </div>
          ${cerrada ? ui.badge(cerrada.diferencia ? `Cerrada · ${cerrada.diferencia > 0 ? 'sobrante' : 'faltante'} ${util.money(Math.abs(cerrada.diferencia))}` : 'Cerrada · sin diferencia', cerrada.diferencia ? 'magenta' : 'cyan', true) : ui.badge('Abierta', 'outline', true)}
        </div>

        <section class="pcard">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('coffee', 'i-sm')} Movimientos de la semana</h2><p class="pcard-sub">Saldo al comenzar: ${util.money(res.saldoInicial)}</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: filas,
            empty: 'Sin movimientos en esta semana.', emptyIcon: 'coffee',
            cols: [
              { label: 'Fecha', cell: (m) => `<span class="mono small">${util.fmtDate(m.fecha)}</span>` },
              { label: 'Concepto', primary: true, cell: (m) => { const g = m.origen === 'gasto' ? store.get('gastos', m.refId) : null; return `<span class="strong">${esc(m.concepto || '')}</span>${g ? `<span class="sub">${esc((K.RUBROS.find((r) => r.id === g.rubro) || {}).nombre || '')} · ${esc((K.TIPOS_COMPROBANTE.find((t) => t.id === g.tipoComprobante) || {}).nombre || '')}${g.docId ? ' · con foto' : ''}</span>` : ''}`; } },
              { label: 'Entrada', cls: 'num', cell: (m) => (m.tipo === 'ingreso' ? `<span class="is-ok">${util.money(m.importe)}</span>` : '') },
              { label: 'Salida', cls: 'num', cell: (m) => (m.tipo === 'egreso' ? `<span class="is-bad">${util.money(m.importe)}</span>` : '') },
              { label: 'Saldo', cls: 'num', cell: (m) => util.money(m.saldo) },
              { label: '', cls: 'actions', cell: (m) => (m.origen === 'gasto' ? ui.iconBtn('editar-gasto', 'edit', 'Editar el gasto', `data-id="${m.refId}"`) : m.auto ? '' : ui.iconBtn('quitar-mov', 'trash', 'Eliminar', `data-id="${m.id}"`)) }
            ],
            foot: filas.length ? `<tr><td colspan="2" data-label="">Saldo al cierre de la semana</td><td class="num" data-label="Entradas">${util.money(res.ingresos)}</td><td class="num" data-label="Salidas">${util.money(res.egresos)}</td><td class="num" data-label="Saldo">${util.money(res.saldoFinal)}</td><td></td></tr>` : ''
          })}</div>
        </section>

        <section class="pcard" style="margin-top:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('archive', 'i-sm')} Cierres semanales</h2><p class="pcard-sub">Arqueos anteriores: lo contado frente a lo que decía el sistema.</p></div></header>
          <div class="pcard-body flush">${ui.table({
            rows: rend,
            empty: 'Todavía no cerraste ninguna semana.', emptyIcon: 'archive',
            cols: [
              { label: 'Semana', primary: true, cell: (r) => `<button type="button" class="link-btn" data-action="ir-semana" data-fecha="${r.hasta}"><span class="strong">${util.fmtDate(r.desde)} al ${util.fmtDate(r.hasta)}</span></button>` },
              { label: 'Gastado', cls: 'num', cell: (r) => util.money(r.egresos) },
              { label: 'Según sistema', cls: 'num', cell: (r) => util.money(r.saldoSistema) },
              { label: 'Contado', cls: 'num', cell: (r) => util.money(r.conteo) },
              { label: 'Diferencia', cls: 'num', cell: (r) => (r.diferencia ? `<span class="is-bad">${util.money(r.diferencia)}</span>` : '—') },
              { label: 'Repuesto', cls: 'num', cell: (r) => (r.reposicion ? util.money(r.reposicion) : '—') }
            ]
          })}</div>
        </section>

        <div class="note" style="margin-top:16px">${icon('info', 'i-sm')}<div><strong>Cómo funciona.</strong> Cada salida con ticket se carga como gasto y descuenta de la caja. Al cerrar la semana contás el efectivo: si no coincide, la diferencia queda registrada, y se repone desde el banco lo necesario para volver al fondo fijo. El fondo y el día de inicio de la semana se definen abajo.
          <div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
            <label class="small" for="fondo-fijo">Fondo fijo (ARS)</label><input class="input num" id="fondo-fijo" type="number" min="0" step="100" value="${cfg.fondoCajaChica}" style="max-width:150px">
            <label class="small" for="inicio-sem">La semana empieza el</label>
            <select class="select" id="inicio-sem" style="max-width:150px">${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'].map((d, i) => `<option value="${i}"${i === cfg.inicioSemana ? ' selected' : ''}>${d}</option>`).join('')}</select>
            <button type="button" class="btn btn-sm" data-action="guardar-fondo">Guardar</button>
          </div></div></div>`;
    },

    actions: {
      'sem-prev'(el, e, ctx) { ctx.state.ref = util.addDays(ctx.state.ref || util.todayStr(), -7); ctx.render(); },
      'sem-next'(el, e, ctx) { ctx.state.ref = util.addDays(ctx.state.ref || util.todayStr(), 7); ctx.render(); },
      'ir-semana'(el, e, ctx) { ctx.state.ref = el.dataset.fecha; ctx.render(); },
      gasto: () => PLX.forms.gasto(null, { cuentaId: K.cfg(store.db).cuentaCajaId }),
      'editar-gasto': (el) => PLX.forms.gasto(el.dataset.id),
      ingreso: () => PLX.forms.movimiento({ tipoMov: 'manual-in', cuentaId: K.cfg(store.db).cuentaCajaId, concepto: 'Entrada a caja chica' }),
      cerrar(el, e, ctx) { const cfg = K.cfg(store.db); PLX.forms.arqueo(cfg.cuentaCajaId, K.semanaDe(ctx.state.ref || util.todayStr(), cfg.inicioSemana)); },
      async 'quitar-mov'(el) {
        if (await ui.confirm({ title: 'Eliminar movimiento', message: 'Se elimina de la caja chica.', confirmLabel: 'Eliminar', danger: true })) { store.remove('movimientos', el.dataset.id); ui.toast('Movimiento eliminado.'); }
      },
      'guardar-fondo'() {
        const fondo = Number(document.getElementById('fondo-fijo').value);
        if (!(fondo >= 0)) return ui.toast('Ingresá un fondo válido.', 'warn');
        store.setConfig({ contable: { fondoCajaChica: fondo, inicioSemana: Number(document.getElementById('inicio-sem').value) } });
        ui.toast('Fondo fijo actualizado.');
      }
    }
  };
})(window);
