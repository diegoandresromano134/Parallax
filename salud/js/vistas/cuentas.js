/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Cajas y bancos
   Saldos por cuenta, conciliación y evolución del saldo total.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  SALUD.forms.cuenta = function (id) {
    const c = id ? datos.get('cuentas', id) : null;
    const v = Object.assign({ tipo: 'banco', moneda: 'ARS', saldoInicial: 0, fechaSaldoInicial: h.hoy(), activa: true }, c || {});
    ui.modal({
      title: c ? 'Editar cuenta' : 'Nueva caja o cuenta',
      sub: 'Cada lugar donde hay dinero: cuentas bancarias, cajas de efectivo, billeteras virtuales o inversiones.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, placeholder: 'Ej.: Banco Nación · Cta. Cte.' },
        { name: 'tipo', label: 'Tipo', type: 'select', options: modelo.LISTAS.tiposCuenta.map((t) => ({ value: t.id, label: t.nombre })) },
        { name: 'banco', label: 'Banco o entidad' },
        { name: 'numero', label: 'Número de cuenta' },
        { name: 'cbu', label: 'CBU / CVU', maxlength: 22 },
        { name: 'alias', label: 'Alias' },
        { name: 'saldoInicial', label: 'Saldo inicial ($)', type: 'number', step: '0.01', hint: 'El saldo a la fecha de inicio: desde ahí se suman los movimientos.' },
        { name: 'fechaSaldoInicial', label: 'Fecha del saldo inicial', type: 'date', required: true },
        { name: 'activa', label: 'Cuenta activa', type: 'switch' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onSubmit(val) {
        const rec = Object.assign({}, val, { saldoInicial: util.round2(val.saldoInicial || 0), activa: !!val.activa });
        if (c) datos.update('cuentas', c.id, rec); else datos.insert('cuentas', rec, 'cta');
        ui.toast('Cuenta guardada.');
      }
    });
  };

  SALUD.vistas.cuentas = {
    titulo: 'Cajas y bancos',
    modulo: 'finanzas',
    render() {
      const db = datos.db;
      const hoy = h.hoy();
      const s = calc.saldos(db, hoy);
      const cuentas = datos.all('cuentas');
      const sinConc = (id) => datos.where('movimientos', (m) => (m.cuentaId === id || m.cuentaDestinoId === id) && !m.conciliado).length;
      const meses = Array.from({ length: 12 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), i - 11));
      const evol = meses.map((p) => (p === h.periodoActual() ? s.total : calc.saldos(db, calc.fechas.ultimoDia(p)).total));
      const puede = datos.escribe('cuentas');
      const tipoNombre = (t) => (modelo.LISTAS.tiposCuenta.find((x) => x.id === t) || {}).nombre || t;
      const tarjetas = cuentas.length ? `<div class="grid grid-cards">${cuentas.map((c) => {
        const x = s.cuentas.find((y) => y.id === c.id) || { saldo: 0, conciliado: 0 };
        const nc = sinConc(c.id);
        return `<div class="pcard${c.activa === false ? ' is-muted' : ''}"><div class="pcard-body">
          <div class="row between"><span class="badge badge-outline">${icon(c.tipo === 'caja' ? 'wallet' : c.tipo === 'billetera' ? 'phone' : c.tipo === 'inversion' ? 'trend-up' : 'bank', 'i-sm')} ${esc(tipoNombre(c.tipo))}</span>${c.activa === false ? ui.badge('Inactiva', 'outline') : ''}</div>
          <h3 style="margin-top:10px;font-size:16px">${esc(c.nombre)}</h3>
          <p class="small muted">${esc([c.banco, c.alias ? `Alias ${c.alias}` : '', c.cbu ? `CBU ${c.cbu}` : ''].filter(Boolean).join(' · ') || '—')}</p>
          <div class="medidor mt"><span class="small muted">Saldo según el sistema</span><span class="medidor-num ${x.saldo < 0 ? 'neg' : ''}">${h.$$(x.saldo)}</span></div>
          <p class="small mt">Conciliado: <span class="money">${h.$$(x.conciliado)}</span>${nc ? ` · <span class="warn">${nc} movimientos sin conciliar</span>` : ' · todo conciliado'}</p>
          <div class="row mt"><button class="btn btn-xs" data-action="movs" data-id="${c.id}">${icon('swap', 'i-sm')} Movimientos</button>${puede ? `<button class="btn btn-xs" data-action="editar" data-id="${c.id}">${icon('edit', 'i-sm')} Editar</button>` : ''}</div>
        </div></div>`;
      }).join('')}</div>` : ui.empty('Todavía no hay cuentas. Creá tus cuentas bancarias, cajas y billeteras para registrar cobros y pagos.', 'bank');

      return `
        ${h.pagina({ titulo: 'Cajas y bancos', sub: 'Saldos de cada cuenta calculados con los movimientos registrados. Marcá como conciliado lo que coincide con el extracto.', acciones: `${datos.escribe('movimientos') && cuentas.length > 1 ? `<button class="btn btn-sm" data-action="transferir">${icon('swap', 'i-sm')} Transferencia</button>` : ''}${h.btn('cuentas', 'nueva', 'Nueva cuenta')}` })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Saldo total disponible', value: h.M(s.total), hint: `${cuentas.filter((c) => c.activa !== false).length} cuentas activas`, ic: 'bank' })}
          ${s.cuentas.filter((c) => c.tipo === 'banco').length ? ui.kpi({ label: 'En bancos', value: h.M(util.sum(s.cuentas.filter((c) => c.tipo === 'banco'), (c) => c.saldo)), ic: 'bank' }) : ''}
          ${ui.kpi({ label: 'Efectivo y billeteras', value: h.M(util.sum(s.cuentas.filter((c) => c.tipo === 'caja' || c.tipo === 'billetera'), (c) => c.saldo)), ic: 'wallet' })}
          ${ui.kpi({ label: 'Inversiones', value: h.M(util.sum(s.cuentas.filter((c) => c.tipo === 'inversion'), (c) => c.saldo)), ic: 'trend-up' })}
        </div>
        ${tarjetas}
        <div class="mt">${h.tarjeta({ titulo: 'Evolución del saldo total', ic: 'chart', sub: 'Saldo al cierre de cada mes (el último punto es hoy)', cuerpo: graf.lineas({ etiquetas: meses.map(h.mesCorto), series: [{ nombre: 'Saldo total', valores: evol, n: 1 }], area: true, formato: h.$ }) })}</div>`;
    },
    acciones: {
      nueva: () => SALUD.forms.cuenta(),
      editar: (el) => SALUD.forms.cuenta(el.dataset.id),
      transferir: () => SALUD.forms.movimiento(null, { tipo: 'transferencia', concepto: 'Transferencia entre cuentas' }),
      movs: (el) => {
        SALUD.app.estado.movimientos = Object.assign(SALUD.app.estado.movimientos || {}, { cuenta: el.dataset.id, periodo: 'todo' });
        root.location.hash = '#movimientos';
      }
    }
  };
})(window);
