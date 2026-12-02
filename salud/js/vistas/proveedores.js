/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Proveedores y prestadores
   Padrón con CUIT, condición frente al IVA, datos bancarios y cuenta
   corriente (facturas, pagos y saldo).
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  SALUD.forms.proveedor = function (id) {
    const p = id ? datos.get('proveedores', id) : null;
    const v = Object.assign({ condicionIva: 'Responsable Inscripto', activo: true }, p || {});
    ui.modal({
      title: p ? 'Editar proveedor' : 'Nuevo proveedor',
      sub: 'Prestadores médicos, sanatorios, laboratorios, servicios, organismos de recaudación y demás proveedores.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre o nombre de fantasía', required: true },
        { name: 'razonSocial', label: 'Razón social' },
        { name: 'cuit', label: 'CUIT', attrs: 'data-validate="cuit" inputmode="numeric"', placeholder: '30-12345678-9' },
        { name: 'condicionIva', label: 'Condición frente al IVA', type: 'select', options: modelo.LISTAS.condicionesIva },
        { name: 'categoriaId', label: 'Categoría habitual', type: 'select', groups: h.op.categorias('egreso'), placeholder: 'Sin categoría', hint: 'Se propone al cargar sus facturas.' },
        { name: 'contacto', label: 'Persona de contacto' },
        { name: 'telefono', label: 'Teléfono' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'cbu', label: 'CBU / CVU', maxlength: 22 },
        { name: 'alias', label: 'Alias' },
        { name: 'domicilio', label: 'Domicilio', span: 2 },
        { name: 'notas', label: 'Notas (condiciones comerciales, plazos de pago)', type: 'textarea', span: 2 },
        { name: 'activo', label: 'Activo', type: 'switch' }
      ], v),
      onSubmit(val) {
        const cuit = String(val.cuit || '').replace(/\D/g, '');
        if (cuit && datos.all('proveedores').some((x) => x.id !== (p && p.id) && String(x.cuit || '').replace(/\D/g, '') === cuit)) { ui.toast('Ya hay un proveedor con ese CUIT.', 'warn'); return false; }
        const rec = Object.assign({}, val, { cuit, activo: !!val.activo });
        if (p) datos.update('proveedores', p.id, rec); else datos.insert('proveedores', rec, 'prv');
        ui.toast('Proveedor guardado.');
        return undefined;
      }
    });
  };

  function ficha(id) {
    const p = datos.get('proveedores', id);
    const db = datos.db;
    const idx = calc.indexarAplicaciones(db);
    const gastos = datos.where('gastos', (g) => g.proveedorId === id).sort((a, b) => b.fecha.localeCompare(a.fecha));
    const items = gastos.map((g) => ({ g, e: calc.estadoGasto(db, g, h.hoy(), idx) }));
    const saldo = util.sum(items, (x) => x.e.saldo);
    const pagos = datos.where('movimientos', (m) => m.tipo === 'egreso' && m.terceroId === id);
    const doce = calc.fechas.sumarMeses(h.periodoActual(), -11);
    const anual = util.sum(gastos.filter((g) => calc.periodoDe(g) >= doce), (g) => calc.importeEconomico(db, g));
    ui.modal({
      title: p.nombre,
      sub: `${esc(p.razonSocial || '')}${p.cuit ? ` · CUIT ${esc(util.fmtCuit(p.cuit))}` : ''} · ${esc(p.condicionIva || '')}`,
      size: 'wide',
      noFooter: true,
      body: `
        <div class="grid grid-3">
          ${ui.kpi({ label: 'Saldo a pagar', value: h.$(saldo), ic: 'receipt', tone: items.some((x) => x.e.estado === 'vencido') ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Gastado en 12 meses', value: h.M(anual), hint: `${gastos.length} comprobantes`, ic: 'chart' })}
          ${ui.kpi({ label: 'Pagos registrados', value: h.num(pagos.length), hint: pagos.length ? `Último: ${h.fecha(pagos.map((m) => m.fecha).sort().pop())}` : '', ic: 'wallet' })}
        </div>
        <dl class="kv mt"><dt>Contacto</dt><dd>${esc([p.contacto, p.telefono, p.email].filter(Boolean).join(' · ') || '—')}</dd><dt>Datos bancarios</dt><dd>${esc([p.cbu && `CBU ${p.cbu}`, p.alias && `Alias ${p.alias}`].filter(Boolean).join(' · ') || '—')}</dd><dt>Categoría habitual</dt><dd>${esc(h.nombre.categoria(p.categoriaId))}</dd>${p.notas ? `<dt>Notas</dt><dd>${esc(p.notas)}</dd>` : ''}</dl>
        <h3 class="ficha-title mt">${icon('receipt', 'i-sm')} Cuenta corriente</h3>
        ${ui.table({
          cols: [
            { label: 'Fecha', cell: (x) => h.fecha(x.g.fecha) },
            { label: 'Comprobante', primary: true, cell: (x) => `${esc(x.g.tipoComprobante)} ${esc(x.g.puntoVenta || '')}${x.g.numero ? `-${esc(x.g.numero)}` : ''}<span class="sub-line">${esc(x.g.detalle || h.nombre.categoria(x.g.categoriaId))}</span>` },
            { label: 'Total', cls: 'num', cell: (x) => h.plata(x.g.total) },
            { label: 'Saldo', cls: 'num', cell: (x) => h.plata(x.e.saldo) },
            { label: 'Estado', cell: (x) => h.estado(x.e) }
          ],
          rows: items.slice(0, 40),
          empty: 'Sin comprobantes.'
        })}
        ${h.adjuntos({ entidad: 'proveedor', id, categorias: ['Contrato', 'Constancia de CUIT', 'Lista de precios', 'Otro'] })}
        <div class="row mt">${datos.escribe('gastos') ? `<button class="btn btn-sm btn-primary" data-maction="factura">${icon('plus', 'i-sm')} Cargar factura</button>` : ''}${datos.escribe('proveedores') ? `<button class="btn btn-sm" data-maction="editar">${icon('edit', 'i-sm')} Editar datos</button>` : ''}</div>`,
      onAction: {
        factura: () => SALUD.forms.gasto(null, { proveedorId: id, categoriaId: p.categoriaId, tipoComprobante: p.condicionIva === 'Responsable Inscripto' ? 'Factura A' : 'Factura C', alicuota: p.condicionIva === 'Responsable Inscripto' ? '21' : '0' }),
        editar: () => SALUD.forms.proveedor(id)
      }
    });
  }

  SALUD.vistas.proveedores = {
    titulo: 'Proveedores',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      const db = datos.db;
      const idx = calc.indexarAplicaciones(db);
      const doce = calc.fechas.sumarMeses(h.periodoActual(), -11);
      const stats = {};
      datos.all('gastos').forEach((g) => {
        if (!g.proveedorId) return;
        const s = (stats[g.proveedorId] = stats[g.proveedorId] || { anual: 0, saldo: 0, vencido: 0, n: 0 });
        if (calc.periodoDe(g) >= doce) s.anual += calc.importeEconomico(db, g);
        const e = calc.estadoGasto(db, g, h.hoy(), idx);
        s.saldo += e.saldo;
        if (e.estado === 'vencido') s.vencido += e.saldo;
        s.n += 1;
      });
      const lista = datos.all('proveedores').filter((p) => (st.inactivos || p.activo !== false) && h.coincide(st.q, p.nombre, p.razonSocial, p.cuit, p.contacto, h.nombre.categoria(p.categoriaId)))
        .sort((a, b) => ((stats[b.id] || {}).anual || 0) - ((stats[a.id] || {}).anual || 0));
      const puede = datos.escribe('proveedores');
      return `
        ${h.pagina({ titulo: 'Proveedores', sub: 'Prestadores, servicios y organismos. Ordenados por lo gastado en los últimos 12 meses.', acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar</button>${h.btn('proveedores', 'nuevo', 'Nuevo proveedor')}` })}
        <div class="toolbar">${h.buscador(st.q, 'Buscar por nombre, CUIT o categoría…')}<label class="check"><input type="checkbox" data-change="inactivos"${st.inactivos ? ' checked' : ''}><span>Ver inactivos</span></label></div>
        ${ui.table({
          cols: [
            { label: 'Proveedor', primary: true, cell: (p) => `<button class="link" data-action="ficha" data-id="${p.id}">${esc(p.nombre)}</button><span class="sub-line">${esc(p.razonSocial || p.contacto || '')}</span>` },
            { label: 'CUIT', cell: (p) => `<span class="mono small">${esc(util.fmtCuit(p.cuit) || '—')}</span><span class="sub-line">${esc(p.condicionIva || '')}</span>` },
            { label: 'Categoría', cell: (p) => esc(h.nombre.categoria(p.categoriaId)) },
            { label: '12 meses', cls: 'num', cell: (p) => h.plata0((stats[p.id] || {}).anual || 0) },
            { label: 'Saldo a pagar', cls: 'num', cell: (p) => { const s = stats[p.id] || {}; return s.saldo ? `${h.plata0(s.saldo, s.vencido ? 'neg' : '')}${s.vencido ? '<span class="sub-line neg">con vencidos</span>' : ''}` : '<span class="muted">—</span>'; } },
            { label: '', cls: 'right', mlabel: '', cell: (p) => `<span class="tiny-btns">${ui.iconBtn('ficha', 'eye', 'Cuenta corriente', `data-id="${p.id}"`)}${puede ? ui.iconBtn('editar', 'edit', 'Editar', `data-id="${p.id}"`) : ''}</span>` }
          ],
          rows: lista,
          empty: 'No hay proveedores cargados.',
          emptyIcon: 'truck',
          rowAttr: (p) => (p.activo === false ? 'class="is-muted"' : '')
        })}`;
    },
    acciones: {
      nuevo: () => SALUD.forms.proveedor(),
      editar: (el) => SALUD.forms.proveedor(el.dataset.id),
      ficha: (el) => ficha(el.dataset.id),
      exportar: () => h.csv('proveedores.csv', [['Nombre', 'Razón social', 'CUIT', 'Condición IVA', 'Categoría', 'Contacto', 'Teléfono', 'Email', 'CBU', 'Alias']].concat(datos.all('proveedores').map((p) => [p.nombre, p.razonSocial || '', util.fmtCuit(p.cuit || ''), p.condicionIva || '', h.nombre.categoria(p.categoriaId), p.contacto || '', p.telefono || '', p.email || '', p.cbu || '', p.alias || ''])))
    },
    cambios: { inactivos: (el, e, ctx) => { ctx.state.inactivos = el.checked; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
