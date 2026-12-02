/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Consultorios
   Consultorios de la sede y profesionales que los usan: modalidad de
   cobro (alquiler mensual, módulos o porcentaje), contratos, horarios e
   ingresos que generan.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const MODS = modelo.LISTAS.modalidadesConsultorio;
  const montoMensual = (p) => (p.modalidad === 'modulo' ? (Number(p.modulosMes) || 0) * (Number(p.precioModulo) || 0) : p.modalidad === 'porcentaje' ? null : Number(p.monto) || 0);

  SALUD.forms.consultorio = function (id) {
    const c = id ? datos.get('consultorios', id) : null;
    ui.modal({
      title: c ? 'Editar consultorio' : 'Nuevo consultorio',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, placeholder: 'Consultorio 5' },
        { name: 'sede', label: 'Sede' },
        { name: 'piso', label: 'Piso / ubicación' },
        { name: 'equipamiento', label: 'Equipamiento', type: 'textarea', span: 2 },
        { name: 'activo', label: 'Habilitado', type: 'switch' }
      ], Object.assign({ activo: true, sede: 'Sede central' }, c || {})),
      onSubmit(v) { if (c) datos.update('consultorios', c.id, v); else datos.insert('consultorios', v, 'cns'); ui.toast('Consultorio guardado.'); }
    });
  };

  SALUD.forms.profesional = function (id) {
    const p = id ? datos.get('profesionales', id) : null;
    const v = Object.assign({ modalidad: 'mensual', condicionIva: 'Monotributo', diaVencimiento: 10, activo: true, desde: h.hoy() }, p || {});
    ui.modal({
      title: p ? 'Editar profesional' : 'Nuevo profesional',
      sub: 'Profesionales que alquilan o usan los consultorios administrados.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, placeholder: 'Dra. Ana Pérez' },
        { name: 'especialidad', label: 'Especialidad', required: true },
        { name: 'matricula', label: 'Matrícula' },
        { name: 'cuit', label: 'CUIT', attrs: 'data-validate="cuit"' },
        { name: 'condicionIva', label: 'Condición frente al IVA', type: 'select', options: modelo.LISTAS.condicionesIva },
        { name: 'telefono', label: 'Teléfono' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'consultorioId', label: 'Consultorio', type: 'select', options: h.op.consultorios(), placeholder: 'Elegí…' },
        { name: 'dias', label: 'Días y horarios', placeholder: 'Lunes a miércoles · 8 a 14 h' },
        { type: 'section', label: 'Condiciones' },
        { name: 'modalidad', label: 'Modalidad de cobro', type: 'select', options: MODS.map((m) => ({ value: m.id, label: m.nombre })) },
        { name: 'monto', label: 'Alquiler mensual ($)', type: 'number', min: 0, step: '0.01' },
        { name: 'modulosMes', label: 'Módulos por mes', type: 'number', min: 0, step: 1 },
        { name: 'precioModulo', label: 'Precio por módulo ($)', type: 'number', min: 0, step: '0.01' },
        { name: 'porcentaje', label: 'Porcentaje sobre lo facturado (%)', type: 'number', min: 0, max: 100, step: 0.5 },
        { name: 'diaVencimiento', label: 'Día de vencimiento', type: 'number', min: 1, max: 31 },
        { name: 'desde', label: 'Contrato desde', type: 'date' },
        { name: 'hasta', label: 'Contrato hasta', type: 'date' },
        { name: 'activo', label: 'Activo', type: 'switch' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onMount(d) {
        const sel = d.querySelector('[name=modalidad]');
        const sync = () => {
          const m = sel.value;
          d.querySelector('[name=monto]').closest('.field').hidden = m !== 'mensual';
          d.querySelector('[name=modulosMes]').closest('.field').hidden = m !== 'modulo';
          d.querySelector('[name=precioModulo]').closest('.field').hidden = m !== 'modulo';
          d.querySelector('[name=porcentaje]').closest('.field').hidden = m !== 'porcentaje';
        };
        sel.addEventListener('change', sync);
        sync();
      },
      onSubmit(val) {
        const rec = Object.assign({}, val, { cuit: String(val.cuit || '').replace(/\D/g, ''), activo: !!val.activo });
        if (p) datos.update('profesionales', p.id, rec); else datos.insert('profesionales', rec, 'pro');
        ui.toast('Profesional guardado.');
      }
    });
  };

  SALUD.vistas.consultorios = {
    titulo: 'Consultorios',
    modulo: 'comercial',
    render(ctx) {
      const st = ctx.state;
      const hoy = h.hoy();
      const fin = datos.puede('finanzas');
      const pros = datos.all('profesionales').filter((p) => (st.inactivos || p.activo !== false) && h.coincide(st.q, p.nombre, p.especialidad, p.matricula));
      const activos = datos.all('profesionales').filter((p) => p.activo !== false);
      const mensual = util.sum(activos, (p) => montoMensual(p) || 0);
      const desde6 = calc.fechas.sumarMeses(h.periodoActual(), -5);
      const facturado = (id) => util.sum(datos.where('ventas', (v) => v.terceroTipo === 'profesional' && v.terceroId === id && calc.periodoDe(v) >= desde6), (v) => v.total);
      const deudaP = {};
      if (fin) calc.porCobrar(datos.db).items.forEach(({ v, estado }) => { if (v.terceroTipo === 'profesional' && estado.estado === 'vencido') deudaP[v.terceroId] = (deudaP[v.terceroId] || 0) + estado.saldo; });
      const puedeP = datos.escribe('profesionales');
      const puedeC = datos.escribe('consultorios');
      const porVencer = activos.filter((p) => p.hasta && p.hasta <= calc.fechas.sumarDias(hoy, 60));
      return `
        ${h.pagina({ titulo: 'Consultorios', sub: 'Administración de consultorios: quién usa cada uno, en qué condiciones y cuánto genera.', acciones: `${h.btn('consultorios', 'nuevo-c', 'Nuevo consultorio', 'plus', '')}${h.btn('profesionales', 'nuevo-p', 'Nuevo profesional')}` })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Profesionales activos', value: h.num(activos.length), hint: `${datos.all('consultorios').filter((c) => c.activo !== false).length} consultorios`, ic: 'stethoscope' })}
          ${ui.kpi({ label: 'Ingreso mensual fijo', value: h.M(mensual), hint: 'Alquileres y módulos contratados', ic: 'coins' })}
          ${ui.kpi({ label: 'Contratos por vencer', value: h.num(porVencer.length), hint: porVencer.map((p) => `${p.nombre} (${h.fecha(p.hasta)})`).join(' · ') || 'Ninguno en 60 días', ic: 'calendar', tone: porVencer.length ? 'magenta' : '' })}
          ${fin ? ui.kpi({ label: 'Deuda vencida de profesionales', value: h.M(util.sum(Object.values(deudaP), (x) => x)), ic: 'alert', tone: Object.keys(deudaP).length ? 'magenta' : '' }) : ''}
        </div>
        <h2 class="side-label" style="margin:6px 0 10px">Consultorios</h2>
        <div class="grid grid-cards">${datos.all('consultorios').map((c) => {
          const ps = activos.filter((p) => p.consultorioId === c.id);
          return `<div class="pcard"><div class="pcard-body"><div class="row between"><strong>${esc(c.nombre)}</strong>${puedeC ? ui.iconBtn('editar-c', 'edit', 'Editar', `data-id="${c.id}"`) : ''}</div><p class="small muted">${esc([c.sede, c.piso].filter(Boolean).join(' · '))}</p>${c.equipamiento ? `<p class="tiny muted">${esc(c.equipamiento)}</p>` : ''}<ul class="mini-list mt">${ps.map((p) => `<li><span>${esc(p.nombre)}<span class="sub-line">${esc(p.dias || p.especialidad)}</span></span><span class="money small">${montoMensual(p) == null ? `${p.porcentaje} %` : h.$(montoMensual(p))}</span></li>`).join('') || '<li class="muted">Libre</li>'}</ul></div></div>`;
        }).join('') || ui.empty('Sin consultorios cargados.', 'stethoscope')}</div>
        <h2 class="side-label" style="margin:22px 0 10px">Profesionales</h2>
        <div class="toolbar">${h.buscador(st.q, 'Buscar profesional o especialidad…')}<label class="check"><input type="checkbox" data-change="inactivos"${st.inactivos ? ' checked' : ''}><span>Ver inactivos</span></label></div>
        ${ui.table({
          cols: [
            { label: 'Profesional', primary: true, cell: (p) => `${esc(p.nombre)}<span class="sub-line">${esc(p.especialidad)}${p.matricula ? ` · ${esc(p.matricula)}` : ''}</span>` },
            { label: 'Consultorio', cell: (p) => `${esc(h.nombre.consultorio(p.consultorioId))}<span class="sub-line">${esc(p.dias || '')}</span>` },
            { label: 'Modalidad', cell: (p) => `${esc((MODS.find((m) => m.id === p.modalidad) || {}).nombre || '')}<span class="sub-line">${montoMensual(p) == null ? `${p.porcentaje} % de lo facturado` : `${h.$(montoMensual(p))} / mes`}</span>` },
            { label: 'Contrato', cell: (p) => `${p.desde ? h.fecha(p.desde) : '—'} al ${p.hasta ? `<span class="${p.hasta <= calc.fechas.sumarDias(hoy, 60) ? 'warn' : ''}">${h.fecha(p.hasta)}</span>` : 'sin fecha'}` },
            fin ? { label: 'Facturado 6 meses', cls: 'num', cell: (p) => h.plata0(facturado(p.id)) } : null,
            fin ? { label: 'Deuda', cls: 'num', cell: (p) => (deudaP[p.id] ? h.plata0(deudaP[p.id], 'neg') : '<span class="muted">—</span>') } : null,
            { label: '', cls: 'right', mlabel: '', cell: (p) => `<span class="tiny-btns">${puedeP ? ui.iconBtn('editar-p', 'edit', 'Editar', `data-id="${p.id}"`) : ''}${ui.iconBtn('docs-p', 'paperclip', 'Documentación', `data-id="${p.id}"`)}</span>` }
          ].filter(Boolean),
          rows: pros,
          empty: 'Sin profesionales cargados.',
          emptyIcon: 'stethoscope',
          rowAttr: (p) => (p.activo === false ? 'class="is-muted"' : '')
        })}
        ${fin && datos.escribe('ventas') ? `<p class="muted small mt">Los cargos mensuales de alquileres y módulos se generan desde <a class="link" href="#ventas">Ventas y cobranzas → Cargos de consultorios</a>.</p>` : ''}`;
    },
    acciones: {
      'nuevo-c': () => SALUD.forms.consultorio(),
      'editar-c': (el) => SALUD.forms.consultorio(el.dataset.id),
      'nuevo-p': () => SALUD.forms.profesional(),
      'editar-p': (el) => SALUD.forms.profesional(el.dataset.id),
      'docs-p': (el) => { const p = datos.get('profesionales', el.dataset.id); ui.modal({ title: `Documentación · ${p.nombre}`, noFooter: true, body: h.adjuntos({ entidad: 'profesional', id: p.id }) }); }
    },
    cambios: { inactivos: (el, e, ctx) => { ctx.state.inactivos = el.checked; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
