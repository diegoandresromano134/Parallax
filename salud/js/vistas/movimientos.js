/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Ingresos y egresos (libro de caja y bancos)
   Movimientos reales de dinero: cobros, pagos, transferencias entre cuentas.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const TIPOS = [{ value: 'ingreso', label: 'Ingreso de dinero' }, { value: 'egreso', label: 'Egreso de dinero' }, { value: 'transferencia', label: 'Transferencia entre cuentas' }];

  /* ---------- Formulario ---------- */
  SALUD.forms.movimiento = function (id, preset = {}) {
    const m = id ? datos.get('movimientos', id) : null;
    const v = Object.assign({ tipo: 'egreso', fecha: h.hoy(), unidad: 'general', medio: 'Transferencia', conciliado: false }, preset, m || {});
    if (!datos.all('cuentas').length) return ui.toast('Primero creá una caja o cuenta bancaria en «Cajas y bancos».', 'warn');
    const vinculo = m && (m.gastoId || m.ventaId)
      ? `<div class="note">${icon('info', 'i-sm')}<div>Este movimiento está vinculado a ${m.gastoId ? 'la factura de gasto' : 'el comprobante de venta'} «${esc((datos.get(m.gastoId ? 'gastos' : 'ventas', m.gastoId || m.ventaId) || {}).nombre || '—')}». Si cambiás el importe, se actualiza su saldo.</div></div>`
      : '';
    ui.modal({
      title: m ? 'Editar movimiento' : 'Registrar movimiento',
      sub: 'Entradas y salidas reales de dinero en cajas, bancos y billeteras.',
      size: 'wide',
      body: vinculo + ui.form([
        { name: 'tipo', label: 'Tipo', type: 'select', options: TIPOS, required: true },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'importe', label: 'Importe ($)', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'cuentaId', label: 'Cuenta', type: 'select', options: h.op.cuentas(), required: true, placeholder: 'Elegí la cuenta' },
        { name: 'cuentaDestinoId', label: 'Cuenta de destino', type: 'select', options: h.op.cuentas(), placeholder: 'Elegí la cuenta de destino' },
        { name: 'categoriaId', label: 'Categoría', type: 'select', groups: h.op.categorias(v.tipo === 'ingreso' ? 'ingreso' : 'egreso'), placeholder: 'Elegí la categoría' },
        { name: 'concepto', label: 'Concepto', required: true, span: 2, placeholder: 'Ej.: Pago de expensas de noviembre' },
        { name: 'unidad', label: 'Unidad de negocio', type: 'select', options: h.op.unidades() },
        { name: 'medio', label: 'Medio', type: 'select', options: modelo.LISTAS.mediosPago },
        { name: 'referencia', label: 'Referencia / N.º de operación', placeholder: 'Opcional' },
        { name: 'conciliado', label: 'Conciliado con el extracto', type: 'switch' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v) + (m ? h.adjuntos({ entidad: 'movimiento', id: m.id, categorias: ['Comprobante', 'Extracto', 'Otro'] }) : '<p class="muted small mt">Después de guardar podés adjuntar el comprobante.</p>'),
      onMount(d) {
        const tipo = d.querySelector('[name=tipo]');
        const sync = () => {
          const t = tipo.value;
          d.querySelector('[name=cuentaDestinoId]').closest('.field').hidden = t !== 'transferencia';
          d.querySelector('[name=categoriaId]').closest('.field').hidden = t === 'transferencia';
          d.querySelector('[name=unidad]').closest('.field').hidden = t === 'transferencia';
          const sel = d.querySelector('[name=categoriaId]');
          const actual = sel.value;
          sel.innerHTML = '<option value="">Elegí la categoría</option>' + h.op.categorias(t === 'ingreso' ? 'ingreso' : 'egreso').map((g) => `<optgroup label="${esc(g.label)}">${g.options.map((o) => `<option value="${o.value}"${o.value === actual ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`).join('');
        };
        tipo.addEventListener('change', sync);
        sync();
      },
      onSubmit(val) {
        if (val.tipo === 'transferencia' && (!val.cuentaDestinoId || val.cuentaDestinoId === val.cuentaId)) { ui.toast('Elegí una cuenta de destino distinta.', 'warn'); return false; }
        const rec = {
          tipo: val.tipo, fecha: val.fecha, importe: util.round2(val.importe), cuentaId: val.cuentaId,
          cuentaDestinoId: val.tipo === 'transferencia' ? val.cuentaDestinoId : null,
          categoriaId: val.tipo === 'transferencia' ? null : val.categoriaId || (val.tipo === 'ingreso' ? 'otros-ingresos' : 'otros-egresos'),
          unidad: val.tipo === 'transferencia' ? null : val.unidad, concepto: val.concepto, medio: val.medio, referencia: val.referencia, conciliado: !!val.conciliado, notas: val.notas
        };
        if (m) datos.update('movimientos', m.id, rec);
        else datos.insert('movimientos', Object.assign(rec, { origen: preset.origen || 'manual', gastoId: preset.gastoId || null, ventaId: preset.ventaId || null, terceroTipo: preset.terceroTipo || null, terceroId: preset.terceroId || null }), 'mov');
        ui.toast(m ? 'Movimiento actualizado.' : 'Movimiento registrado.');
      }
    });
  };

  async function borrar(id) {
    const m = datos.get('movimientos', id);
    if (!m) return;
    const ok = await ui.confirm({ title: 'Eliminar movimiento', message: `Se eliminará «${esc(m.concepto)}» por ${h.$$(m.importe)}.${m.gastoId || m.ventaId ? ' El comprobante vinculado vuelve a quedar pendiente.' : ''}`, confirmLabel: 'Eliminar', danger: true });
    if (!ok) return;
    datos.remove('movimientos', id);
    ui.toast('Movimiento eliminado.');
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.movimientos = {
    titulo: 'Ingresos y egresos',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      if (!st.periodo) st.periodo = datos.all('movimientos').some((m) => calc.fechas.periodo(m.fecha) === h.periodoActual()) && Number(h.hoy().slice(8, 10)) > 5 ? h.periodoActual() : h.ultimoCerrado();
      st.limite = st.limite || 120;
      const tipo = ['ingreso', 'egreso', 'transferencia'].includes(ctx.sub) ? ctx.sub : '';
      const todos = datos.all('movimientos');
      const delPeriodo = todos.filter((m) => st.periodo === 'todo' || calc.fechas.periodo(m.fecha) === st.periodo);
      const lista = delPeriodo.filter((m) => (!tipo || m.tipo === tipo)
        && (!st.cuenta || m.cuentaId === st.cuenta || m.cuentaDestinoId === st.cuenta)
        && (!st.categoria || m.categoriaId === st.categoria)
        && (st.conc == null || st.conc === '' || String(!!m.conciliado) === st.conc)
        && h.coincide(st.q, m.concepto, m.medio, m.referencia, h.nombre.categoria(m.categoriaId), h.nombre.cuenta(m.cuentaId)))
        .sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.creadoEn).localeCompare(String(a.creadoEn)));
      const ing = util.sum(delPeriodo.filter((m) => m.tipo === 'ingreso'), (m) => m.importe);
      const egr = util.sum(delPeriodo.filter((m) => m.tipo === 'egreso'), (m) => m.importe);
      const sinConc = delPeriodo.filter((m) => !m.conciliado).length;
      const puede = datos.escribe('movimientos');

      const cols = [
        { label: 'Fecha', cell: (m) => `<span class="nowrap">${h.fecha(m.fecha)}</span>` },
        { label: 'Concepto', primary: true, cell: (m) => `${esc(m.concepto)}<span class="sub-line">${m.tipo === 'transferencia' ? `${esc(h.nombre.cuenta(m.cuentaId))} → ${esc(h.nombre.cuenta(m.cuentaDestinoId))}` : `${esc(h.nombre.categoria(m.categoriaId))}${m.unidad ? ` · ${esc(h.nombre.unidad(m.unidad))}` : ''}`}${m.gastoId ? ' · pago de factura' : m.ventaId ? ' · cobro de comprobante' : ''}</span>` },
        { label: 'Cuenta', cell: (m) => `${esc(h.nombre.cuenta(m.cuentaId))}<span class="sub-line">${esc(m.medio || '')}${m.referencia ? ` · ${esc(m.referencia)}` : ''}</span>` },
        { label: 'Ingreso', cls: 'num', cell: (m) => (m.tipo === 'ingreso' ? h.plata(m.importe, 'pos') : m.tipo === 'transferencia' ? `<span class="money muted">${util.money(m.importe)}</span>` : '') },
        { label: 'Egreso', cls: 'num', cell: (m) => (m.tipo === 'egreso' ? h.plata(m.importe, 'neg') : '') },
        { label: 'Conciliado', cell: (m) => (puede ? `<label class="switch" title="Conciliado con el extracto"><input type="checkbox" data-change="conciliar" data-id="${m.id}"${m.conciliado ? ' checked' : ''}><span class="track"></span></label>` : m.conciliado ? ui.badge('Sí', 'cyan') : ui.badge('No', 'outline')) },
        { label: '', cls: 'right', mlabel: '', cell: (m) => `<span class="tiny-btns">${ui.iconBtn('editar', puede ? 'edit' : 'eye', puede ? 'Editar' : 'Ver', `data-id="${m.id}"`)}${puede ? ui.iconBtn('borrar', 'trash', 'Eliminar', `data-id="${m.id}"`) : ''}</span>` }
      ];

      const catOpts = h.op.categorias().map((g) => `<optgroup label="${esc(g.label)}">${g.options.map((o) => `<option value="${o.value}"${st.categoria === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`).join('');
      return `
        ${h.pagina({ titulo: 'Ingresos y egresos', sub: 'Todo el dinero que entra y sale: cobros, pagos y transferencias entre cajas y bancos. Es el registro «percibido» que se concilia con los extractos.', acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar CSV</button>${h.btn('movimientos', 'nuevo', 'Registrar movimiento')}` })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Ingresos', value: h.M(ing), hint: st.periodo === 'todo' ? 'Todos los períodos' : h.mes(st.periodo), ic: 'arrow-down-left' })}
          ${ui.kpi({ label: 'Egresos', value: h.M(egr), hint: `${delPeriodo.filter((m) => m.tipo === 'egreso').length} pagos`, ic: 'arrow-up-right', tone: 'magenta' })}
          ${ui.kpi({ label: 'Neto del período', value: `<span class="${ing - egr < 0 ? 'neg' : 'pos'}">${h.M(ing - egr)}</span>`, hint: 'Sin contar transferencias internas', ic: 'scale' })}
          ${ui.kpi({ label: 'Sin conciliar', value: h.num(sinConc), hint: 'Movimientos a controlar con el extracto', ic: 'check-circle' })}
        </div>
        ${ui.tabs([
          { id: '', label: 'Todos', href: '#movimientos', n: delPeriodo.length },
          { id: 'ingreso', label: 'Ingresos', href: '#movimientos-ingreso', n: delPeriodo.filter((m) => m.tipo === 'ingreso').length },
          { id: 'egreso', label: 'Egresos', href: '#movimientos-egreso', n: delPeriodo.filter((m) => m.tipo === 'egreso').length },
          { id: 'transferencia', label: 'Transferencias', href: '#movimientos-transferencia', n: delPeriodo.filter((m) => m.tipo === 'transferencia').length }
        ], tipo)}
        <div class="toolbar">
          ${h.buscador(st.q, 'Buscar concepto, referencia, categoría…')}
          <select class="select sm" data-change="periodo" aria-label="Período"><option value="todo"${st.periodo === 'todo' ? ' selected' : ''}>Todos los meses</option>${Array.from({ length: 24 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), -i)).map((p) => `<option value="${p}"${st.periodo === p ? ' selected' : ''}>${h.mes(p)}</option>`).join('')}</select>
          <select class="select sm" data-change="cuenta" aria-label="Cuenta"><option value="">Todas las cuentas</option>${h.op.cuentas().map((o) => `<option value="${o.value}"${st.cuenta === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
          <select class="select sm" data-change="categoria" aria-label="Categoría"><option value="">Todas las categorías</option>${catOpts}</select>
          <select class="select sm" data-change="conc" aria-label="Conciliación"><option value="">Conciliados y no</option><option value="true"${st.conc === 'true' ? ' selected' : ''}>Conciliados</option><option value="false"${st.conc === 'false' ? ' selected' : ''}>Sin conciliar</option></select>
        </div>
        ${ui.table({ cols, rows: lista.slice(0, st.limite), empty: 'No hay movimientos con estos filtros.', emptyIcon: 'swap', foot: lista.length ? `<tr><td colspan="3">${lista.length} movimientos</td><td class="num">${h.plata(util.sum(lista.filter((m) => m.tipo === 'ingreso'), (m) => m.importe), 'pos')}</td><td class="num">${h.plata(util.sum(lista.filter((m) => m.tipo === 'egreso'), (m) => m.importe), 'neg')}</td><td colspan="2"></td></tr>` : '' })}
        ${lista.length > st.limite ? `<div class="center mt"><button class="btn btn-sm" data-action="mas">Mostrar más (${lista.length - st.limite} restantes)</button></div>` : ''}`;
    },
    acciones: {
      nuevo: () => SALUD.forms.movimiento(),
      editar: (el) => SALUD.forms.movimiento(el.dataset.id),
      borrar: (el) => borrar(el.dataset.id),
      mas: (el, e, ctx) => { ctx.state.limite += 200; ctx.render(); },
      exportar: (el, e, ctx) => {
        const st = ctx.state;
        const rows = datos.all('movimientos').filter((m) => st.periodo === 'todo' || calc.fechas.periodo(m.fecha) === st.periodo).sort((a, b) => a.fecha.localeCompare(b.fecha));
        h.csv(`movimientos-${st.periodo}.csv`, [['Fecha', 'Tipo', 'Cuenta', 'Cuenta destino', 'Categoría', 'Unidad de negocio', 'Concepto', 'Medio', 'Referencia', 'Importe', 'Conciliado']].concat(rows.map((m) => [h.fecha(m.fecha), m.tipo, h.nombre.cuenta(m.cuentaId), m.cuentaDestinoId ? h.nombre.cuenta(m.cuentaDestinoId) : '', m.categoriaId ? h.nombre.categoria(m.categoriaId) : '', m.unidad ? h.nombre.unidad(m.unidad) : '', m.concepto, m.medio || '', m.referencia || '', h.csvNum(m.importe), m.conciliado ? 'Sí' : 'No'])));
      }
    },
    cambios: {
      periodo: (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      cuenta: (el, e, ctx) => { ctx.state.cuenta = el.value; ctx.render(); },
      categoria: (el, e, ctx) => { ctx.state.categoria = el.value; ctx.render(); },
      conc: (el, e, ctx) => { ctx.state.conc = el.value; ctx.render(); },
      conciliar: (el) => datos.update('movimientos', el.dataset.id, { conciliado: el.checked })
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
