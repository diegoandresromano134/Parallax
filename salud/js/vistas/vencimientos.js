/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Agenda de vencimientos y tareas
   Reúne todo lo que tiene fecha: pagos, cobros, matrículas, contratos de
   consultorios, seguimientos del CRM y tareas. Cada rol ve lo suyo.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  SALUD.forms.tarea = function (id, preset = {}) {
    const t = id ? datos.get('tareas', id) : null;
    const v = Object.assign({ fecha: h.hoy(), prioridad: 'media', asignado: datos.usuario.nombre || datos.usuario.usuario }, preset, t || {});
    ui.modal({
      title: t ? 'Editar tarea' : 'Nueva tarea',
      body: ui.form([
        { name: 'titulo', label: 'Tarea', required: true, span: 2 },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'prioridad', label: 'Prioridad', type: 'select', options: [{ value: 'alta', label: 'Alta' }, { value: 'media', label: 'Media' }, { value: 'baja', label: 'Baja' }] },
        { name: 'asignado', label: 'Responsable' },
        { name: 'hecha', label: 'Completada', type: 'switch' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onSubmit(val) {
        const rec = { titulo: val.titulo, fecha: val.fecha, prioridad: val.prioridad, asignado: val.asignado, hecha: !!val.hecha, notas: val.notas, relacion: preset.relacion || (t && t.relacion) || null };
        if (t) datos.update('tareas', t.id, rec); else datos.insert('tareas', rec, 'tar');
        ui.toast('Tarea guardada.');
      }
    });
  };

  function eventos(hoy, hasta) {
    const db = datos.db;
    const ev = [];
    if (db.gastos) calc.porPagar(db, hoy).items.forEach(({ g, estado }) => {
      if ((g.vencimiento || g.fecha) <= hasta) ev.push({ fecha: g.vencimiento || g.fecha, tipo: 'Pago', ic: 'arrow-up-right', texto: `${g.nombre || h.nombre.proveedor(g.proveedorId)} · ${h.$(estado.saldo)}`, ruta: 'gastos', vencido: estado.estado === 'vencido', accion: datos.escribe('movimientos') ? `<button class="btn btn-xs" data-action="pagar" data-id="${g.id}">Pagar</button>` : '' });
    });
    if (db.ventas) {
      const porDia = {};
      calc.porCobrar(db, hoy).items.forEach(({ v, estado }) => {
        const f = v.vencimiento || v.fecha;
        if (f > hasta) return;
        const k = estado.estado === 'vencido' ? 'vencido' : f;
        const o = (porDia[k] = porDia[k] || { fecha: estado.estado === 'vencido' ? hoy : f, n: 0, total: 0, vencido: estado.estado === 'vencido' });
        o.n += 1; o.total += estado.saldo;
      });
      Object.values(porDia).forEach((o) => ev.push({ fecha: o.fecha, tipo: 'Cobro', ic: 'arrow-down-left', texto: `${o.vencido ? 'Cobranzas vencidas' : 'Vencen'} ${o.n} comprobantes · ${h.$(o.total)}`, ruta: o.vencido ? 'ventas-morosos' : 'ventas', vencido: o.vencido }));
    }
    if (db.personal) db.personal.filter((p) => !p.egreso && p.matriculaVence && p.matriculaVence <= hasta).forEach((p) => ev.push({ fecha: p.matriculaVence, tipo: 'Matrícula', ic: 'shield', texto: `Vence la matrícula ${p.matricula || ''} de ${p.nombre} ${p.apellido}`, ruta: `personal-${p.id}`, vencido: p.matriculaVence < hoy }));
    if (db.profesionales) db.profesionales.filter((p) => p.activo !== false && p.hasta && p.hasta <= hasta && p.hasta >= calc.fechas.sumarDias(hoy, -30)).forEach((p) => ev.push({ fecha: p.hasta, tipo: 'Contrato', ic: 'stethoscope', texto: `Vence el contrato de consultorio de ${p.nombre}`, ruta: 'consultorios', vencido: p.hasta < hoy }));
    if (db.habilitaciones && SALUD.prestacional) {
      const nombre = (id) => SALUD.prestacional.nombre(datos.get('prestadores', id));
      db.habilitaciones.filter((x) => x.vencimiento && x.vencimiento <= hasta && x.vencimiento >= calc.fechas.sumarDias(hoy, -60)).forEach((x) => ev.push({ fecha: x.vencimiento, tipo: 'Habilitación', ic: 'shield', texto: `Vence ${x.tipo.toLowerCase()} ${x.numero ? `N.º ${x.numero} ` : ''}de ${nombre(x.prestadorId)}`, ruta: `prestadores-${x.prestadorId}`, vencido: x.vencimiento < hoy }));
      (db.contratosPrest || []).filter((c) => c.estado !== 'Rescindido' && c.vigenciaHasta && c.vigenciaHasta <= hasta && c.vigenciaHasta >= calc.fechas.sumarDias(hoy, -30)).forEach((c) => ev.push({ fecha: c.preavisoDias ? calc.fechas.sumarDias(c.vigenciaHasta, -Number(c.preavisoDias)) : c.vigenciaHasta, tipo: 'Convenio', ic: 'contract', texto: `${c.preavisoDias ? `Último día de preaviso del contrato con ${nombre(c.prestadorId)} (vence el ${h.fecha(c.vigenciaHasta)})` : `Vence el contrato con ${nombre(c.prestadorId)}`}`, ruta: `prestadores-${c.prestadorId}`, vencido: c.vigenciaHasta < hoy }));
    }
    if (db.oportunidades) db.oportunidades.filter((o) => !['ganado', 'perdido'].includes(o.etapa) && o.proximaFecha && o.proximaFecha <= hasta).forEach((o) => ev.push({ fecha: o.proximaFecha, tipo: 'CRM', ic: 'target', texto: `${o.proximaAccion || 'Seguimiento'} · ${o.nombre}${o.empresa ? ` (${o.empresa})` : ''}`, ruta: 'crm', vencido: o.proximaFecha < hoy }));
    datos.all('tareas').filter((t) => !t.hecha && t.fecha && t.fecha <= hasta).forEach((t) => ev.push({ fecha: t.fecha, tipo: 'Tarea', ic: 'check-circle', texto: `${t.titulo}${t.asignado ? ` · ${t.asignado}` : ''}`, vencido: t.fecha < hoy, prioridad: t.prioridad, accion: datos.escribe('tareas') ? `<button class="btn btn-xs" data-action="hecha" data-id="${t.id}">${icon('check', 'i-sm')} Hecha</button>` : '' }));
    return ev.sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  SALUD.vistas.vencimientos = {
    titulo: 'Agenda y tareas',
    modulo: null,
    render(ctx) {
      const st = ctx.state;
      const tab = ctx.sub === 'tareas' ? 'tareas' : 'agenda';
      const hoy = h.hoy();
      const dias = Number(st.dias || 30);
      let cuerpo;
      if (tab === 'agenda') {
        const ev = eventos(hoy, calc.fechas.sumarDias(hoy, dias)).filter((e) => !st.tipo || e.tipo === st.tipo);
        const vencidos = ev.filter((e) => e.vencido);
        const prox = ev.filter((e) => !e.vencido);
        const grupos = {};
        prox.forEach((e) => (grupos[e.fecha] = grupos[e.fecha] || []).push(e));
        const item = (e) => `<div class="list-item"><span class="avatar">${icon(e.ic, 'i-sm')}</span><div class="grow"><div class="title">${esc(e.texto)}</div><div class="meta">${esc(e.tipo)}${e.vencido ? ` · venció el ${h.fecha(e.fecha)}` : ''}${e.prioridad === 'alta' ? ' · prioridad alta' : ''}</div></div>${e.accion || ''}${e.ruta ? `<a class="btn btn-xs btn-ghost" href="#${e.ruta}">Ver</a>` : ''}</div>`;
        const tipos = [...new Set(eventos(hoy, calc.fechas.sumarDias(hoy, dias)).map((e) => e.tipo))];
        cuerpo = `
          <div class="toolbar">
            <select class="select sm" data-change="dias" aria-label="Horizonte">${[7, 15, 30, 60, 90].map((d) => `<option value="${d}"${dias === d ? ' selected' : ''}>Próximos ${d} días</option>`).join('')}</select>
            <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Todo</option>${tipos.map((t) => `<option${st.tipo === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
          </div>
          ${vencidos.length ? `<section class="pcard mb"><header class="pcard-head"><h2 class="pcard-title">${icon('alert', 'i-sm')} Atrasados</h2><span class="badge badge-magenta">${vencidos.length}</span></header><div class="pcard-body flush"><div class="list">${vencidos.map(item).join('')}</div></div></section>` : ''}
          ${Object.keys(grupos).length ? Object.keys(grupos).map((f) => `<section class="pcard mb"><header class="pcard-head"><h2 class="pcard-title">${icon('calendar', 'i-sm')} ${f === hoy ? 'Hoy' : esc(root.SALUD.util.fmtDateLong(f))}</h2><span class="muted small">${grupos[f].length}</span></header><div class="pcard-body flush"><div class="list">${grupos[f].map(item).join('')}</div></div></section>`).join('') : ui.empty('Nada para los próximos días.', 'check')}`;
      } else {
        const lista = datos.all('tareas').filter((t) => (st.verHechas || !t.hecha) && h.coincide(st.q, t.titulo, t.asignado, t.notas)).sort((a, b) => (a.hecha - b.hecha) || String(a.fecha).localeCompare(String(b.fecha)));
        const puede = datos.escribe('tareas');
        cuerpo = `
          <div class="toolbar">${h.buscador(st.q, 'Buscar tarea o responsable…')}<label class="check"><input type="checkbox" data-change="hechas"${st.verHechas ? ' checked' : ''}><span>Ver completadas</span></label><span class="grow"></span>${h.btn('tareas', 'nueva', 'Nueva tarea')}</div>
          ${ui.table({
            cols: [
              { label: '', mlabel: 'Hecha', cell: (t) => (puede ? `<label class="check"><input type="checkbox" data-change="toggle" data-id="${t.id}"${t.hecha ? ' checked' : ''} aria-label="Completada"><span></span></label>` : '') },
              { label: 'Tarea', primary: true, cell: (t) => `<span${t.hecha ? ' class="muted" style="text-decoration:line-through"' : ''}>${esc(t.titulo)}</span>${t.notas ? `<span class="sub-line">${esc(t.notas)}</span>` : ''}` },
              { label: 'Fecha', cell: (t) => `<span class="${!t.hecha && t.fecha < hoy ? 'neg' : ''}">${h.fecha(t.fecha)}</span>` },
              { label: 'Prioridad', cell: (t) => ui.badge(t.prioridad === 'alta' ? 'Alta' : t.prioridad === 'baja' ? 'Baja' : 'Media', t.prioridad === 'alta' ? 'magenta' : t.prioridad === 'baja' ? 'outline' : 'cyan') },
              { label: 'Responsable', cell: (t) => esc(t.asignado || '—') },
              { label: '', cls: 'right', mlabel: '', cell: (t) => (puede ? `<span class="tiny-btns">${ui.iconBtn('editar', 'edit', 'Editar', `data-id="${t.id}"`)}${ui.iconBtn('borrar', 'trash', 'Eliminar', `data-id="${t.id}"`)}</span>` : '') }
            ],
            rows: lista,
            empty: 'No hay tareas pendientes.',
            emptyIcon: 'check'
          })}`;
      }
      return `
        ${h.pagina({ titulo: 'Agenda y tareas', sub: 'Todo lo que vence: pagos, cobranzas, matrículas, contratos, seguimientos comerciales y tareas del equipo.', acciones: h.btn('tareas', 'nueva', 'Nueva tarea') })}
        ${ui.tabs([{ id: 'agenda', label: 'Agenda de vencimientos', href: '#vencimientos' }, { id: 'tareas', label: 'Tareas', href: '#vencimientos-tareas', n: datos.all('tareas').filter((t) => !t.hecha).length }], tab)}
        ${cuerpo}`;
    },
    acciones: {
      nueva: () => SALUD.forms.tarea(),
      editar: (el) => SALUD.forms.tarea(el.dataset.id),
      borrar: async (el) => { if (await ui.confirm({ title: 'Eliminar tarea', message: 'La tarea se eliminará.', confirmLabel: 'Eliminar', danger: true })) datos.remove('tareas', el.dataset.id); },
      hecha: (el) => { datos.update('tareas', el.dataset.id, { hecha: true, hechaEn: new Date().toISOString() }); ui.toast('Tarea completada.'); },
      pagar: (el) => SALUD.forms.pagarGasto(el.dataset.id)
    },
    cambios: {
      dias: (el, e, ctx) => { ctx.state.dias = el.value; ctx.render(); },
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      hechas: (el, e, ctx) => { ctx.state.verHechas = el.checked; ctx.render(); },
      toggle: (el) => datos.update('tareas', el.dataset.id, { hecha: el.checked, hechaEn: el.checked ? new Date().toISOString() : null })
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
