/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Ventas y cobranzas (cuentas por cobrar)
   Cuotas de afiliados, alquileres de consultorios y otros comprobantes
   emitidos; cobros, morosidad, avisos de deuda y libro IVA Ventas.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const ALICUOTAS = [{ value: '0', label: 'Exento / sin IVA' }, { value: '10.5', label: '10,5 %' }, { value: '21', label: '21 %' }];
  const TERCEROS = [{ value: 'afiliado', label: 'Afiliado' }, { value: 'profesional', label: 'Profesional de consultorio' }, { value: 'otro', label: 'Otro cliente' }];

  function opcionesTercero(tipo) {
    if (tipo === 'afiliado') return datos.all('afiliados').filter((a) => a.estado !== 'baja').map((a) => ({ value: a.id, label: `${a.numero} · ${a.empresa || `${a.apellido}, ${a.nombre}`}` }));
    if (tipo === 'profesional') return datos.all('profesionales').map((p) => ({ value: p.id, label: `${p.nombre} · ${p.especialidad}` }));
    return [];
  }

  /* ---------- Comprobante de venta ---------- */
  SALUD.forms.venta = function (id, preset = {}) {
    const v0 = id ? datos.get('ventas', id) : null;
    const v = Object.assign({ terceroTipo: 'otro', fecha: h.hoy(), periodo: h.periodoActual(), unidad: 'prepaga', categoriaId: 'otros-ingresos', tipoComprobante: 'Factura B', alicuota: '0' }, preset, v0 || {});
    if (v0) v.alicuota = v0.neto && v0.iva ? String(Math.round((v0.iva / v0.neto) * 1000) / 10) : '0';
    if (!ALICUOTAS.some((a) => a.value === String(v.alicuota))) v.alicuota = '0';
    const puede = datos.escribe('ventas');
    ui.modal({
      title: v0 ? `${puede ? 'Editar' : 'Ver'} comprobante de venta` : 'Nuevo comprobante de venta',
      sub: 'Cuotas, alquileres de consultorios, servicios y otros ingresos a cobrar.',
      size: 'wide',
      body: ui.form([
        { name: 'terceroTipo', label: 'Cliente', type: 'select', options: TERCEROS },
        { name: 'terceroId', label: 'Afiliado o profesional', type: 'select', options: opcionesTercero(v.terceroTipo), placeholder: 'Elegí…' },
        { name: 'nombre', label: 'Nombre o razón social', required: true },
        { name: 'concepto', label: 'Concepto', required: true, placeholder: 'Ej.: Cuota diciembre · Plan Integral' },
        { name: 'tipoComprobante', label: 'Tipo de comprobante', type: 'select', options: modelo.LISTAS.tiposComprobante },
        { name: 'numero', label: 'Número interno' },
        { name: 'comprobanteFiscal', label: 'Factura electrónica (N.º y CAE)', placeholder: 'Ej.: B 0002-00001234 · CAE …', span: 2 },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'vencimiento', label: 'Vencimiento', type: 'date' },
        { name: 'periodo', label: 'Período', type: 'month', required: true },
        { name: 'categoriaId', label: 'Categoría de ingreso', type: 'select', groups: h.op.categorias('ingreso') },
        { name: 'unidad', label: 'Unidad de negocio', type: 'select', options: h.op.unidades() },
        { name: 'medio', label: 'Medio de cobro habitual', type: 'select', options: [''].concat(modelo.LISTAS.mediosPago) },
        { name: 'total', label: 'Total ($)', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'alicuota', label: 'IVA incluido', type: 'select', options: ALICUOTAS },
        { name: 'detalle', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onMount(d) {
        const $ = (n) => d.querySelector(`[name=${n}]`);
        const sync = () => {
          const t = $('terceroTipo').value;
          const sel = $('terceroId');
          const ops = opcionesTercero(t);
          sel.closest('.field').hidden = t === 'otro';
          const cur = sel.value;
          sel.innerHTML = '<option value="">Elegí…</option>' + ops.map((o) => `<option value="${o.value}"${o.value === cur ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
        };
        $('terceroTipo').addEventListener('change', sync);
        $('terceroId').addEventListener('change', () => {
          const t = $('terceroTipo').value, idT = $('terceroId').value;
          if (t === 'afiliado') { const a = datos.get('afiliados', idT); if (a) { $('nombre').value = a.empresa || `${a.apellido}, ${a.nombre}`; $('categoriaId').value = a.empresa ? 'planes-corporativos' : 'cuotas'; $('unidad').value = 'prepaga'; $('total').value = calc.cuotaAfiliado(datos.db, a).total; $('alicuota').value = '10.5'; } }
          if (t === 'profesional') { const p = datos.get('profesionales', idT); if (p) { $('nombre').value = p.nombre; $('categoriaId').value = 'consultorios'; $('unidad').value = 'consultorios'; } }
        });
        sync();
      },
      onSubmit(val) {
        if (!puede) return undefined;
        const total = util.round2(val.total);
        const alic = Number(val.alicuota) || 0;
        const neto = util.round2(total / (1 + alic / 100));
        const rec = {
          terceroTipo: val.terceroTipo, terceroId: val.terceroTipo === 'otro' ? null : val.terceroId || null, nombre: val.nombre, concepto: val.concepto,
          tipoComprobante: val.tipoComprobante, numero: val.numero, comprobanteFiscal: val.comprobanteFiscal, fecha: val.fecha, vencimiento: val.vencimiento || val.fecha,
          periodo: val.periodo, categoriaId: val.categoriaId, unidad: val.unidad, medio: val.medio, neto, iva: util.round2(total - neto), percepciones: 0, total, detalle: val.detalle
        };
        if (v0) datos.update('ventas', v0.id, rec);
        else datos.insert('ventas', Object.assign(rec, { origen: 'manual' }), 'vta');
        ui.toast(v0 ? 'Comprobante actualizado.' : 'Comprobante creado.');
        return undefined;
      }
    });
  };

  /* ---------- Cobro ---------- */
  SALUD.forms.cobrar = function (id) {
    const v = datos.get('ventas', id);
    const e = calc.estadoVenta(datos.db, v);
    if (e.saldo <= 0) return ui.toast('Ese comprobante ya está cobrado.', 'warn');
    if (!datos.all('cuentas').length) return ui.toast('Primero creá una caja o cuenta bancaria.', 'warn');
    ui.modal({
      title: 'Registrar cobro',
      sub: `${esc(v.nombre)} · ${esc(v.concepto)} · saldo ${h.$$(e.saldo)}`,
      body: ui.form([
        { name: 'fecha', label: 'Fecha de cobro', type: 'date', required: true },
        { name: 'importe', label: 'Importe cobrado ($)', type: 'number', step: '0.01', min: 0.01, max: e.saldo, required: true },
        { name: 'cuentaId', label: 'Ingresó en la cuenta', type: 'select', options: h.op.cuentas(), required: true },
        { name: 'medio', label: 'Medio', type: 'select', options: modelo.LISTAS.mediosPago },
        { name: 'referencia', label: 'Referencia', span: 2 }
      ], { fecha: h.hoy(), importe: e.saldo, medio: v.medio || 'Transferencia', cuentaId: (datos.all('cuentas').find((c) => c.tipo === 'banco') || {}).id }),
      submitLabel: 'Registrar cobro',
      onSubmit(val) {
        datos.insert('movimientos', { tipo: 'ingreso', fecha: val.fecha, cuentaId: val.cuentaId, importe: util.round2(val.importe), categoriaId: v.categoriaId, unidad: v.unidad, concepto: `Cobro · ${v.concepto}`, medio: val.medio, referencia: val.referencia, ventaId: v.id, terceroTipo: v.terceroTipo, terceroId: v.terceroId, origen: 'cobro', conciliado: false }, 'mov');
        ui.toast('Cobro registrado.');
      }
    });
  };

  function cobrarVarios(ids) {
    const items = ids.map((id) => datos.get('ventas', id)).filter(Boolean).map((v) => ({ v, e: calc.estadoVenta(datos.db, v) })).filter((x) => x.e.saldo > 0);
    if (!items.length) return;
    ui.modal({
      title: `Cobrar ${items.length} comprobantes`,
      sub: `Total ${h.$$(util.sum(items, (x) => x.e.saldo))}. Útil para acreditaciones de débito automático o tarjeta.`,
      body: ui.form([
        { name: 'fecha', label: 'Fecha de acreditación', type: 'date', required: true },
        { name: 'cuentaId', label: 'Cuenta', type: 'select', options: h.op.cuentas(), required: true },
        { name: 'medio', label: 'Medio', type: 'select', options: modelo.LISTAS.mediosPago }
      ], { fecha: h.hoy(), medio: 'Débito automático' }),
      submitLabel: 'Registrar cobros',
      onSubmit(val) {
        datos.lote(() => items.forEach(({ v, e }) => datos.insert('movimientos', { tipo: 'ingreso', fecha: val.fecha, cuentaId: val.cuentaId, importe: e.saldo, categoriaId: v.categoriaId, unidad: v.unidad, concepto: `Cobro · ${v.concepto}`, medio: val.medio, ventaId: v.id, terceroTipo: v.terceroTipo, terceroId: v.terceroId, origen: 'cobro', conciliado: false }, 'mov')));
        SALUD.app.estado.ventas.sel = new Set();
        ui.toast(`${items.length} cobros registrados.`);
      }
    });
  }

  /* ---------- Generación mensual ---------- */
  function generar(tipo, periodo) {
    const db = datos.db;
    const lista = tipo === 'cuotas' ? calc.cuotasPorGenerar(db, periodo) : calc.alquileresPorGenerar(db, periodo);
    if (!lista.length) return ui.toast(tipo === 'cuotas' ? `Las cuotas de ${h.mes(periodo)} ya están generadas (o no hay afiliados activos).` : `Los cargos de consultorios de ${h.mes(periodo)} ya están generados.`, 'warn');
    const total = util.sum(lista, (v) => v.total);
    ui.modal({
      title: tipo === 'cuotas' ? `Generar cuotas de ${h.mes(periodo)}` : `Generar cargos de consultorios de ${h.mes(periodo)}`,
      sub: `${lista.length} comprobantes por ${h.$$(total)}. Vencen el ${h.fecha(lista[0].vencimiento)}.`,
      size: 'wide',
      body: `<div class="table-wrap" style="max-height:340px;overflow:auto"><table class="tbl"><thead><tr><th>${tipo === 'cuotas' ? 'Afiliado' : 'Profesional'}</th><th>Concepto</th><th class="num">Total</th></tr></thead><tbody>${lista.map((v) => `<tr><td>${esc(v.nombre)}</td><td>${esc(v.concepto)}</td><td class="num money">${h.$$(v.total)}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small mt">Se crean como comprobantes internos a cobrar. La factura electrónica se emite desde tu sistema de facturación (podés anotar el número en cada comprobante).</p>`,
      submitLabel: `Generar ${lista.length} comprobantes`,
      onSubmit() {
        const pref = tipo === 'cuotas' ? 'CU' : 'CO';
        const usados = datos.all('ventas').filter((x) => String(x.numero || '').startsWith(`${pref}-${periodo.replace('-', '')}`)).length;
        datos.lote(() => lista.forEach((v, i) => datos.insert('ventas', Object.assign(v, { numero: `${pref}-${periodo.replace('-', '')}-${String(usados + i + 1).padStart(4, '0')}` }), 'vta')));
        ui.toast(`${lista.length} comprobantes generados.`);
      }
    });
  }

  function avisoDeuda(m) {
    const db = datos.db;
    const tel = m.terceroTipo === 'afiliado' ? (datos.get('afiliados', m.terceroId) || {}).telefono : m.terceroTipo === 'profesional' ? (datos.get('profesionales', m.terceroId) || {}).telefono : '';
    const emp = (datos.config().empresa || {}).nombre || '';
    const items = calc.porCobrar(db).items.filter((x) => x.v.terceroId === m.terceroId && x.estado.estado === 'vencido');
    const texto = `Hola ${m.nombre.split(',').reverse().join(' ').trim()}, te escribimos de ${emp}. Registramos un saldo vencido de ${h.$$(m.saldo)}:\n${items.map((x) => `· ${x.v.concepto} (venció el ${h.fecha(x.v.vencimiento)}): ${h.$$(x.estado.saldo)}`).join('\n')}\nSi ya lo abonaste, enviános el comprobante. ¡Gracias!`;
    const digitos = String(tel || '').replace(/\D/g, '');
    const wa = digitos ? `https://wa.me/${digitos.startsWith('54') ? digitos : `549${digitos.replace(/^0/, '')}`}?text=${encodeURIComponent(texto)}` : '';
    ui.modal({
      title: 'Aviso de deuda', size: 'wide', noFooter: false, cancelLabel: 'Cerrar',
      body: `<textarea class="textarea" rows="8" id="aviso-texto">${esc(texto)}</textarea>
        <div class="row mt">${wa ? `<a class="btn btn-sm btn-primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon('send', 'i-sm')} Enviar por WhatsApp</a>` : '<span class="muted small">No hay teléfono cargado.</span>'}<button type="button" class="btn btn-sm" data-maction="copiar">${icon('copy', 'i-sm')} Copiar texto</button></div>`,
      onAction: { copiar: () => { navigator.clipboard.writeText(document.getElementById('aviso-texto').value).then(() => ui.toast('Texto copiado.')); } }
    });
  }

  function libroIva(periodo) {
    const rows = datos.all('ventas').filter((v) => calc.fechas.periodo(v.fecha) === periodo && !v.anulado).sort((a, b) => a.fecha.localeCompare(b.fecha));
    h.csv(`libro-iva-ventas-${periodo}.csv`, [['Fecha', 'Tipo', 'Número interno', 'Factura electrónica', 'Cliente', 'Concepto', 'Neto', 'IVA', 'Total', 'Categoría', 'Unidad de negocio']].concat(rows.map((v) => {
      const s = calc.esNotaCredito(v) ? -1 : 1;
      return [h.fecha(v.fecha), v.tipoComprobante || '', v.numero || '', v.comprobanteFiscal || '', v.nombre, v.concepto, h.csvNum(s * v.neto), h.csvNum(s * v.iva), h.csvNum(s * v.total), h.nombre.categoria(v.categoriaId), h.nombre.unidad(v.unidad)];
    })));
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.ventas = {
    titulo: 'Ventas y cobranzas',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      st.sel = st.sel || new Set();
      st.limite = st.limite || 100;
      const db = datos.db;
      const hoy = h.hoy();
      const tab = ['pendientes', 'morosos', 'cobradas', 'todas'].includes(ctx.sub) ? ctx.sub : 'pendientes';
      const idx = calc.indexarAplicaciones(db);
      const todos = datos.all('ventas').map((v) => ({ v, e: calc.estadoVenta(db, v, hoy, idx) }));
      const pc = calc.porCobrar(db, hoy);
      const puede = datos.escribe('ventas');
      const periodoAct = h.periodoActual();
      const cuotasPend = datos.puede('comercial') ? calc.cuotasPorGenerar(db, periodoAct).length : 0;
      const alqPend = datos.puede('comercial') ? calc.alquileresPorGenerar(db, periodoAct).length : 0;
      const r = calc.resumenPeriodo(db, st.periodo || periodoAct);

      let cuerpo;
      if (tab === 'morosos') {
        cuerpo = ui.table({
          cols: [
            { label: 'Deudor', primary: true, cell: (m) => `${esc(m.nombre)}<span class="sub-line">${m.terceroTipo === 'afiliado' ? 'Afiliado' : m.terceroTipo === 'profesional' ? 'Profesional' : 'Cliente'}</span>` },
            { label: 'Comprobantes', cls: 'num', cell: (m) => m.comprobantes },
            { label: 'Máximo atraso', cls: 'num', cell: (m) => `${m.diasMax} días` },
            { label: 'Saldo vencido', cls: 'num', cell: (m) => h.plata(m.saldo, 'neg') },
            { label: '', cls: 'right', mlabel: '', cell: (m, i) => `<button class="btn btn-xs" data-action="aviso" data-tt="${m.terceroTipo}" data-tid="${m.terceroId || ''}" data-nombre="${esc(m.nombre)}">${icon('send', 'i-sm')} Aviso de deuda</button>` }
          ],
          rows: pc.morosos,
          empty: 'No hay deudores con saldos vencidos.',
          emptyIcon: 'check'
        });
      } else {
        const lista = todos.filter((x) => {
          if (tab === 'pendientes' && !['pendiente', 'parcial', 'vencido'].includes(x.e.estado)) return false;
          if (tab === 'cobradas' && x.e.estado !== 'saldado') return false;
          if (st.periodo && calc.periodoDe(x.v) !== st.periodo) return false;
          if (st.origen && x.v.origen !== st.origen) return false;
          return h.coincide(st.q, x.v.nombre, x.v.concepto, x.v.numero, x.v.comprobanteFiscal);
        }).sort((a, b) => (tab === 'pendientes' ? String(a.v.vencimiento).localeCompare(String(b.v.vencimiento)) : String(b.v.fecha).localeCompare(String(a.v.fecha))));
        const cols = [
          puede && tab === 'pendientes' && datos.escribe('movimientos') ? { label: '', mlabel: 'Seleccionar', cell: (x) => `<label class="check"><input type="checkbox" data-change="sel" data-id="${x.v.id}"${st.sel.has(x.v.id) ? ' checked' : ''} aria-label="Seleccionar"><span></span></label>` } : null,
          { label: 'Fecha', cell: (x) => `${h.fecha(x.v.fecha)}<span class="sub-line">Vence ${h.fecha(x.v.vencimiento)}</span>` },
          { label: 'Cliente y concepto', primary: true, cell: (x) => `<button class="link" data-action="ver" data-id="${x.v.id}">${esc(x.v.nombre)}</button><span class="sub-line">${esc(x.v.concepto)}${x.v.numero ? ` · ${esc(x.v.numero)}` : ''}</span>` },
          { label: 'Categoría', cell: (x) => `${esc(h.nombre.categoria(x.v.categoriaId))}<span class="sub-line">${esc(x.v.medio || '')}</span>` },
          { label: 'Total', cls: 'num', cell: (x) => h.plata(x.v.total) },
          { label: 'Saldo', cls: 'num', cell: (x) => (x.e.saldo > 0 ? h.plata(x.e.saldo, x.e.estado === 'vencido' ? 'neg' : '') : '<span class="muted">—</span>') },
          { label: 'Estado', cell: (x) => h.estado(x.e, 'venta') },
          { label: '', cls: 'right', mlabel: '', cell: (x) => `<span class="tiny-btns">${puede && x.e.saldo > 0 && datos.escribe('movimientos') ? `<button class="btn btn-xs" data-action="cobrar" data-id="${x.v.id}">${icon('coins', 'i-sm')} Cobrar</button>` : ''}${ui.iconBtn('ver', puede ? 'edit' : 'eye', puede ? 'Editar' : 'Ver', `data-id="${x.v.id}"`)}${puede ? ui.iconBtn('borrar', 'trash', 'Eliminar', `data-id="${x.v.id}"`) : ''}</span>` }
        ].filter(Boolean);
        cuerpo = `<div class="toolbar">
            ${h.buscador(st.q, 'Buscar cliente, concepto, número…')}
            <select class="select sm" data-change="periodo" aria-label="Período"><option value="">Todos los períodos</option>${Array.from({ length: 24 }, (_, i) => calc.fechas.sumarMeses(periodoAct, 1 - i)).map((p) => `<option value="${p}"${st.periodo === p ? ' selected' : ''}>${h.mes(p)}</option>`).join('')}</select>
            <select class="select sm" data-change="origen" aria-label="Origen"><option value="">Todos los orígenes</option><option value="cuotas"${st.origen === 'cuotas' ? ' selected' : ''}>Cuotas de afiliados</option><option value="consultorios"${st.origen === 'consultorios' ? ' selected' : ''}>Consultorios</option><option value="manual"${st.origen === 'manual' ? ' selected' : ''}>Otros (manuales)</option></select>
            <span class="grow"></span>
            ${st.sel.size ? `<button class="btn btn-sm btn-primary" data-action="cobrar-sel">${icon('coins', 'i-sm')} Cobrar ${st.sel.size} seleccionados</button>` : ''}
          </div>
          ${ui.table({ cols, rows: lista.slice(0, st.limite), empty: 'No hay comprobantes con estos filtros.', emptyIcon: 'coins', rowAttr: (x) => (x.e.estado === 'vencido' ? 'class="is-alert"' : ''), foot: lista.length ? `<tr><td colspan="${cols.length - 4}">${lista.length} comprobantes</td><td class="num">${h.plata(util.sum(lista, (x) => x.v.total))}</td><td class="num">${h.plata(util.sum(lista, (x) => x.e.saldo))}</td><td colspan="2"></td></tr>` : '' })}
          ${lista.length > st.limite ? `<div class="center mt"><button class="btn btn-sm" data-action="mas">Mostrar más (${lista.length - st.limite})</button></div>` : ''}`;
      }

      const generadores = puede && datos.puede('comercial')
        ? `<button class="btn btn-sm" data-action="gen-cuotas">${icon('heart', 'i-sm')} Generar cuotas${cuotasPend ? ` (${cuotasPend})` : ''}</button><button class="btn btn-sm" data-action="gen-alquileres">${icon('stethoscope', 'i-sm')} Cargos de consultorios${alqPend ? ` (${alqPend})` : ''}</button>`
        : '';
      return `
        ${h.pagina({ titulo: 'Ventas y cobranzas', sub: 'Cuotas de afiliados, planes corporativos, alquileres de consultorios y otros ingresos: lo facturado, lo cobrado y quién debe.', acciones: `${generadores}<button class="btn btn-sm" data-action="libro-iva">${icon('download', 'i-sm')} Libro IVA Ventas</button>${h.btn('ventas', 'nuevo', 'Nuevo comprobante')}` })}
        ${cuotasPend && puede ? `<div class="note mb">${icon('info', 'i-sm')}<div class="grow">Faltan generar <strong>${cuotasPend} cuotas</strong> de afiliados de ${h.mes(periodoAct)}.</div><button class="btn btn-xs" data-action="gen-cuotas">Generar ahora</button></div>` : ''}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Total a cobrar', value: h.M(pc.total), hint: `${pc.items.length} comprobantes con saldo`, ic: 'coins' })}
          ${ui.kpi({ label: 'Vencido', value: h.M(pc.vencido), hint: `${pc.morosos.length} deudores`, ic: 'alert', tone: pc.vencido ? 'magenta' : '' })}
          ${ui.kpi({ label: `Facturado · ${h.mesCorto(st.periodo || periodoAct)}`, value: h.M(r.ingresos), hint: `Cuotas ${h.M(r.ingresosCuotas)}${calc.discriminaIva(db) ? ' · sin IVA' : ''}`, ic: 'receipt' })}
          ${ui.kpi({ label: 'Morosidad', value: h.pct(pc.total ? (pc.vencido / pc.total) * 100 : 0), hint: pc.tramos.filter((t) => t.id !== 'a-vencer' && t.importe > 0).map((t) => `${t.nombre}: ${h.M(t.importe)}`).join(' · ') || 'Sin atrasos', ic: 'percent' })}
        </div>
        ${ui.tabs([
          { id: 'pendientes', label: 'Por cobrar', href: '#ventas-pendientes', n: pc.items.length },
          { id: 'morosos', label: 'Deudores', href: '#ventas-morosos', n: pc.morosos.length },
          { id: 'cobradas', label: 'Cobradas', href: '#ventas-cobradas' },
          { id: 'todas', label: 'Todas', href: '#ventas-todas', n: todos.length }
        ], tab)}
        ${cuerpo}`;
    },
    acciones: {
      nuevo: () => SALUD.forms.venta(),
      ver: (el) => SALUD.forms.venta(el.dataset.id),
      cobrar: (el) => SALUD.forms.cobrar(el.dataset.id),
      'cobrar-sel': (el, e, ctx) => cobrarVarios([...ctx.state.sel]),
      borrar: async (el) => {
        const v = datos.get('ventas', el.dataset.id);
        const cobros = datos.where('movimientos', (m) => m.ventaId === v.id);
        if (!(await ui.confirm({ title: 'Eliminar comprobante', message: `Se eliminará «${esc(v.concepto)}» de ${esc(v.nombre)}.${cobros.length ? ` También sus ${cobros.length} cobros.` : ''}`, confirmLabel: 'Eliminar', danger: true }))) return;
        datos.lote(() => { cobros.forEach((m) => datos.remove('movimientos', m.id)); datos.remove('ventas', v.id); });
        ui.toast('Comprobante eliminado.');
      },
      'gen-cuotas': () => generar('cuotas', h.periodoActual()),
      'gen-alquileres': () => generar('alquileres', h.periodoActual()),
      aviso: (el) => avisoDeuda(calc.porCobrar(datos.db).morosos.find((m) => String(m.terceroId || '') === el.dataset.tid && m.terceroTipo === el.dataset.tt) || { nombre: el.dataset.nombre, saldo: 0 }),
      mas: (el, e, ctx) => { ctx.state.limite += 200; ctx.render(); },
      'libro-iva': (el, e, ctx) => ui.modal({ title: 'Libro IVA Ventas', size: 'narrow', submitLabel: 'Descargar CSV', body: ui.form([{ name: 'periodo', label: 'Mes de emisión', type: 'month', required: true }], { periodo: ctx.state.periodo || h.ultimoCerrado() }), onSubmit: (v) => libroIva(v.periodo) })
    },
    cambios: {
      periodo: (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      origen: (el, e, ctx) => { ctx.state.origen = el.value; ctx.render(); },
      sel: (el, e, ctx) => { if (el.checked) ctx.state.sel.add(el.dataset.id); else ctx.state.sel.delete(el.dataset.id); ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
