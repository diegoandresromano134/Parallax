/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Comisiones de brokers (Finanzas)
   ---------------------------------------------------------------------------
   Las genera la aprobación de cada Ficha (evento «ficha.aprobada» → contable).
   Finanzas las liquida por broker y período: se crea la factura en Gastos
   (categoría «Comisiones de venta») y se pagan como cualquier gasto.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.ventas;
  const esc = h.esc;
  const ESTADOS = { a_liquidar: ['A liquidar', 'magenta'], liquidada: ['Liquidada', 'grad'], pagada: ['Pagada', 'cyan'] };

  SALUD.vistas.comisiones = {
    titulo: 'Comisiones',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      const l = datos.all('comisiones').filter((c) => !st.estado || c.estado === st.estado).slice().sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)));
      const todas = datos.all('comisiones');
      const suma = (fn) => todas.filter(fn).reduce((s, c) => s + c.monto, 0);
      const porBroker = {};
      todas.filter((c) => c.estado === 'a_liquidar').forEach((c) => { const k = c.broker || 'Sin broker'; porBroker[k] = (porBroker[k] || 0) + c.monto; });
      return `${h.pagina({ titulo: 'Comisiones de brokers', sub: 'Las genera la aprobación de cada Ficha. Al liquidarlas se crea la factura del broker en Facturas de gastos.', acciones: datos.escribe('gastos') && Object.keys(porBroker).length ? `<button class="btn btn-primary" data-action="liquidar">${icon('receipt', 'i-sm')} Liquidar lo pendiente</button>` : '' })}
        ${h.avisoDemo()}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'A liquidar', value: h.$(suma((c) => c.estado === 'a_liquidar')), hint: `${Object.keys(porBroker).length} brokers`, ic: 'coins', tone: suma((c) => c.estado === 'a_liquidar') ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Liquidadas', value: h.$(suma((c) => c.estado === 'liquidada')), hint: 'Con factura en Gastos', ic: 'receipt' })}
          ${ui.kpi({ label: 'Altas comisionadas', value: h.num(todas.length), hint: `${todas.reduce((s, c) => s + (c.capitas || 0), 0)} cápitas`, ic: 'user-plus' })}
        </div>
        <div class="toolbar"><select class="select sm" data-change="estado" aria-label="Estado"><option value="">Todas</option>${Object.entries(ESTADOS).map(([k, [t]]) => `<option value="${k}"${st.estado === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        ${ui.table({ cols: [
          { label: 'Ficha', primary: true, cell: (c) => `${datos.puede('ventas') ? `<a class="link" href="#fichas-${esc(c.fichaId)}">${esc(c.fichaNumero)}</a>` : esc(c.fichaNumero)}<span class="sub-line">${esc((V.MODALIDADES[c.modalidad] || {}).corto || '')} · ${c.capitas} cáp. · ${h.mes(c.periodo)}</span>` },
          { label: 'Broker', cell: (c) => esc(c.broker || '—') },
          { label: 'Regla', cell: (c) => `<span class="small">${c.regla && c.regla.porCapita ? `${h.$(c.regla.porCapita)} por cápita` : ''}${c.regla && c.regla.porCapita && c.regla.pctPrimeraCuota ? ' + ' : ''}${c.regla && c.regla.pctPrimeraCuota ? `${c.regla.pctPrimeraCuota} % de ${h.$(c.base)}` : ''}</span>` },
          { label: 'Estado', cell: (c) => ui.badge(ESTADOS[c.estado][0], ESTADOS[c.estado][1]) },
          { label: 'Monto', cls: 'num', cell: (c) => h.plata(c.monto) }
        ], rows: l, empty: 'Todavía no hay comisiones: se generan al aprobar Fichas.', emptyIcon: 'coins' })}`;
    },
    acciones: {
      liquidar: async (el, e, ctx) => {
        const pend = datos.all('comisiones').filter((c) => c.estado === 'a_liquidar');
        const grupos = {};
        pend.forEach((c) => { (grupos[c.broker || 'Sin broker'] = grupos[c.broker || 'Sin broker'] || []).push(c); });
        if (!(await ui.confirm({ title: 'Liquidar comisiones', message: `Se crean ${Object.keys(grupos).length} facturas en Gastos (una por broker) por ${h.$(pend.reduce((s, c) => s + c.monto, 0))}.`, confirmLabel: 'Liquidar' }))) return;
        const hoy = h.hoy();
        datos.lote(() => {
          Object.entries(grupos).forEach(([broker, cs]) => {
            const total = Math.round(cs.reduce((s, c) => s + c.monto, 0) * 100) / 100;
            const g = datos.insert('gastos', { fecha: hoy, periodo: hoy.slice(0, 7), vencimiento: SALUD.calculos.fechas.sumarDias(hoy, 10), nombre: `Comisiones · ${broker}`, proveedorId: null, tipoComprobante: 'Liquidación de comisiones', categoriaId: 'comisiones', neto: total, iva: 0, percepciones: 0, total, notas: `Fichas: ${cs.map((c) => c.fichaNumero).join(', ')}`, origen: 'comisiones' }, 'gas');
            cs.forEach((c) => datos.update('comisiones', c.id, { estado: 'liquidada', gastoId: g.id, liquidadaEn: new Date().toISOString() }));
          });
        });
        ui.toast('Comisiones liquidadas: las facturas están en Facturas de gastos.');
      }
    },
    cambios: { estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); } }
  };
})(window);
