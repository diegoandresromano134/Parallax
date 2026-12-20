/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · Internaciones y cirugías
   ---------------------------------------------------------------------------
   #internaciones          el sector que opera con hospitales y sanatorios de
                           Care Salud, Celius y MyC: pedidos derivados por
                           Autorizaciones, cirugías programadas y de urgencia,
                           ingresos (piso, UTI, unidad coronaria…), prórrogas,
                           materiales y prótesis, y egresos. Confirma la
                           cobertura con un buscador puntual por DNI o
                           CUIL/CUIT, sin el listado del Padrón General.
   #internaciones-monitor  Monitor de internaciones y cirugías: estadísticas y
                           listado en solo lectura (Dirección médica y quien
                           consulta el área sin operarla). Sin botones para
                           crear, editar, dar de alta ni modificar.
   #internaciones-<id>     legajo de una internación (con sus acciones solo
                           para el sector).
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, util } = SALUD;
  const { datos, h } = SALUD;
  const I = SALUD.internaciones;
  const P = SALUD.prestacional;
  const PUI = () => SALUD.prestacionalUI;
  const svc = () => SALUD.internacionesServicio;
  const esc = h.esc;

  const opera = () => datos.operaArea('internaciones');
  const todas = () => datos.all('internaciones');
  const una = (id) => todas().find((x) => x.id === id) || null;
  const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const pac = (x) => x.paciente || {};
  const reservado = (t) => t === '(reservado)';

  /* ---------- Piezas ---------- */
  const badgeEstado = (x) => { const e = I.ESTADOS[x.estado] || I.ESTADOS.derivada; return ui.badge(e.nombre, e.tono, x.estado === 'internado' || x.estado === 'derivada'); };
  const etiquetas = (x) => `${x.urgente ? '<span class="int-tag">Urgencia</span> ' : ''}${x.estado === 'internado' && I.enCuidadosCriticos(x) ? '<span class="int-tag is-critico">Crítico</span>' : ''}`;
  const lugar = (x) => [x.sector, x.habitacion ? `hab. ${x.habitacion}` : ''].filter(Boolean).join(' · ');
  const chipCobertura = (x) => {
    const cob = SALUD.credAlta && x.afiliadoId ? SALUD.credAlta.coberturaDeCaso(datos.db, x.afiliadoId, x.miembroId, h.hoy()) : null;
    return cob && SALUD.credAltaUI ? SALUD.credAltaUI.chipCobertura(cob, { detalle: false }) : '';
  };
  function diaHTML(x, hoy) {
    if (x.estado === 'internado') {
      const dia = I.diaInternacion(x, hoy);
      const aut = I.diasAutorizados(x);
      const venc = I.prorrogaVencida(x, hoy);
      const pct = aut ? Math.min(100, Math.round((dia / aut) * 100)) : 0;
      return `<div class="int-dia"><span>Día <strong>${dia}</strong> de ${aut || '—'}</span><span class="barra${venc ? ' is-vencida' : ''}"><i style="width:${pct}%"></i></span>${venc ? ui.badge('Prórroga vencida', 'magenta', true) : ''}</div>`;
    }
    if (x.estado === 'programada') return x.cirugia && x.cirugia.fecha ? `Cirugía el <strong>${h.fecha(x.cirugia.fecha)}</strong>` : '<span class="muted">Sin fecha</span>';
    if (x.estado === 'egresado') return `${I.diaInternacion(x, hoy)} días<span class="sub-line">Egreso ${x.egreso ? h.fecha(x.egreso.fecha) : '—'}</span>`;
    if (x.estado === 'derivada') return `Derivado<span class="sub-line">${h.fechaHora((x.pedido && x.pedido.derivadaEn) || x.creadoEn)}</span>`;
    return `Cancelada<span class="sub-line">${x.cancelacion ? h.fechaHora(x.cancelacion.en) : ''}</span>`;
  }

  /* ---------- Filtros ---------- */
  function coincide(x, q) {
    if (!q) return true;
    const p = pac(x);
    const d = dig(q);
    if (d.length >= 4 && /^[\d.\-\s]+$/.test(q)) return dig(p.dni).includes(d) || dig(p.cuit).includes(d);
    return h.coincide(q, p.nombre, p.dni, p.cuit, p.numeroAfiliado, x.numero, reservado(x.diagnostico) ? '' : x.diagnostico, x.procedimiento, x.sanatorio, x.medicoTratante);
  }
  const filtrar = (xs, st) => xs.filter((x) => (!st.emp || P.idEmpresa(x.unidad) === st.emp) && (!st.san || (x.sanatorio || '') === st.san) && coincide(x, st.q || ''));
  const sanatoriosDe = (xs) => Array.from(new Set(xs.map((x) => x.sanatorio).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));
  const ORDEN = {
    curso: (a, b) => String(a.ingreso).localeCompare(String(b.ingreso)),
    programadas: (a, b) => String((a.cirugia || {}).fecha).localeCompare(String((b.cirugia || {}).fecha)),
    derivadas: (a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.creadoEn).localeCompare(String(b.creadoEn)),
    cerradas: (a, b) => String(b.actualizadoEn || b.creadoEn).localeCompare(String(a.actualizadoEn || a.creadoEn))
  };
  const DEL_TAB = {
    curso: (x) => x.estado === 'internado',
    programadas: (x) => x.estado === 'programada',
    derivadas: (x) => x.estado === 'derivada',
    cerradas: (x) => x.estado === 'egresado' || x.estado === 'cancelada'
  };

  function tabla(xs, { verDetalle = true } = {}) {
    const hoy = h.hoy();
    return ui.table({
      cols: [
        { label: 'N.º y tipo', primary: true, cell: (x) => `<a class="link mono" href="#internaciones-${esc(x.id)}">${esc(x.numero)}</a><span class="sub-line">${esc(x.tipo || '')}</span>${etiquetas(x)}` },
        { label: 'Paciente', cell: (x) => { const p = pac(x); return `<strong>${esc(p.nombre || '—')}</strong><span class="sub-line">DNI ${esc(PUI().dniTexto(p.dni) || '—')}${p.vinculo && p.vinculo !== 'Titular' ? ` · ${esc(p.vinculo)}` : ''}</span><span class="sub-line">${PUI().empresa(x.unidad)} ${esc(p.plan || '')}</span>${chipCobertura(x)}`; } },
        { label: 'Dónde', cell: (x) => `${esc(x.sanatorio || '—')}<span class="sub-line">${esc(lugar(x) || (x.estado === 'programada' ? 'Cirugía programada' : x.estado === 'derivada' ? 'Sin ingreso' : ''))}</span>` },
        { label: 'Diagnóstico', cell: (x) => `${reservado(x.diagnostico) ? '<span class="muted small">Reservado (dato de salud)</span>' : esc(x.diagnostico || '—')}${x.procedimiento ? `<span class="sub-line">${esc(x.procedimiento)}</span>` : ''}` },
        { label: 'Días', cell: (x) => diaHTML(x, hoy) },
        { label: 'Médico tratante', cell: (x) => esc(x.medicoTratante || '—') },
        { label: 'Estado', cell: (x) => badgeEstado(x) },
        { label: '', cls: 'right', mlabel: '', cell: (x) => (verDetalle ? `<a class="btn btn-xs" href="#internaciones-${esc(x.id)}">${opera() ? 'Abrir' : 'Ver'} ${icon('chevron-right', 'i-sm')}</a>` : '') }
      ],
      rows: xs,
      empty: 'No hay internaciones con ese filtro.', emptyIcon: 'bed'
    });
  }

  function porEmpresaHTML(st) {
    const tot = Math.max(1, ...st.porEmpresa.map((e) => e.internados));
    return `<div class="int-emp">${st.porEmpresa.map((e) => `<div class="int-emp-fila">
        <span>${PUI().empresa(e.id)}</span>
        <span class="cifra"><strong>${e.internados}</strong> internado${e.internados === 1 ? '' : 's'} · ${e.programadas} cirugía${e.programadas === 1 ? '' : 's'} programada${e.programadas === 1 ? '' : 's'}</span>
        <span class="barra is-${e.id}"><i style="width:${Math.round((e.internados / tot) * 100)}%"></i></span>
      </div>`).join('')}</div>`;
  }
  function porSanatorioHTML(st) {
    if (!st.porSanatorio.length) return '<p class="muted small">No hay pacientes internados.</p>';
    return `<div class="int-sanatorios">${st.porSanatorio.map((s) => `<div class="fila"><span>${esc(s.nombre)}</span><span class="mono">${s.internados}${s.criticos ? ` · ${s.criticos} en UTI/UCO` : ''}</span></div>`).join('')}</div>`;
  }
  function kpis(st) {
    return `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Internados ahora', value: h.num(st.internados), hint: st.criticos ? `${st.criticos} en terapia intensiva o unidad coronaria` : 'Ninguno en cuidados críticos', ic: 'bed', tone: st.criticos ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Cirugías programadas', value: h.num(st.programadas), hint: `${st.programadasSemana} en los próximos 7 días`, ic: 'calendar' })}
      ${ui.kpi({ label: 'Pedidos derivados', value: h.num(st.derivadas), hint: st.derivadas ? 'De Autorizaciones, para programar o internar' : 'Nada para tomar', ic: 'inbox', tone: st.derivadas ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Prórrogas vencidas', value: h.num(st.prorrogasVencidas), hint: `Promedio de ${String(st.promedioDias).replace('.', ',')} días internado · ${st.egresosMes} egreso${st.egresosMes === 1 ? '' : 's'} este mes`, ic: 'clock', tone: st.prorrogasVencidas ? 'magenta' : '' })}
    </div>`;
  }

  /* ---------- Formularios del sector ---------- */
  const esSanatorio = (p) => p && p.estado !== 'Baja' && (Number(p.camas) > 0 || /sanatorio|cl[ií]nica|hospital|policl|maternidad|instituto/i.test(`${p.tipo || ''} ${p.razonSocial || ''} ${p.nombreFantasia || ''}`));
  function opcionesSanatorio(unidad) {
    const xs = datos.all('prestadores').filter(esSanatorio);
    const u = P.idEmpresa(unidad);
    const deEmpresa = u ? xs.filter((p) => P.unidadesDe(p).includes(u)) : xs;
    return (deEmpresa.length ? deEmpresa : xs).sort((a, b) => P.zonaDe(a).localeCompare(P.zonaDe(b), 'es') || P.nombre(a).localeCompare(P.nombre(b), 'es'))
      .map((p) => ({ value: p.id, label: `${P.nombre(p)} · ${P.zonaDe(p)}${p.localidad ? ` (${p.localidad})` : ''}` }));
  }
  const campoSanatorio = (unidad, requerido = true) => [
    { name: 'prestadorId', label: 'Sanatorio u hospital de la red', type: 'select', placeholder: 'Elegí de la red…', options: opcionesSanatorio(unidad), required: false, hint: requerido ? 'Si no está en la red, escribilo abajo.' : '' },
    { name: 'sanatorio', label: 'Otro (fuera de la red)', placeholder: 'Nombre del sanatorio u hospital' }
  ];

  function enviar(promesa, ok) {
    return promesa.then(() => { ui.close(); ui.toast(ok); SALUD.app.render(); }).catch((e) => ui.toast(e.message, 'warn'));
  }
  function formAccion(x, accion, { titulo, sub = '', campos, valores = {}, submit = 'Guardar', danger = false, ok = 'Listo.' }) {
    ui.modal({
      title: titulo, sub, size: campos.length > 4 ? 'wide' : 'narrow', submitLabel: submit, danger,
      body: ui.form(campos, valores),
      onSubmit(val) { enviar(svc().accion(x.id, accion, val), ok); return false; }
    });
  }

  const ACCIONES_INT = {
    programar: (x) => formAccion(x, 'programar', {
      titulo: `Programar la cirugía · ${x.numero}`, sub: 'La autorización de origen queda aprobada con la fecha y el lugar.',
      campos: [{ name: 'fecha', label: 'Fecha de la cirugía', type: 'date', required: true, min: h.hoy() }].concat(campoSanatorio(x.unidad), [
        { name: 'procedimiento', label: 'Procedimiento', span: 2 },
        { name: 'medicoTratante', label: 'Médico tratante (cirujano)' },
        { name: 'diasAutorizados', label: 'Días de internación previstos', type: 'number', min: 0, max: 60 }
      ]),
      valores: { fecha: (x.cirugia && x.cirugia.fecha) || '', prestadorId: x.prestadorId || '', sanatorio: x.prestadorId ? '' : x.sanatorio || '', procedimiento: (x.cirugia && x.cirugia.procedimiento) || x.procedimiento || '', medicoTratante: x.medicoTratante || '', diasAutorizados: x.diasAutorizados || 1 },
      submit: 'Programar', ok: 'Cirugía programada.'
    }),
    ingreso: (x) => formAccion(x, 'ingreso', {
      titulo: `Registrar el ingreso · ${x.numero}`, sub: 'El día del ingreso cuenta como día 1. La autorización de origen queda aprobada.',
      campos: [{ name: 'fecha', label: 'Fecha de ingreso', type: 'date', required: true, max: h.hoy() }].concat(campoSanatorio(x.unidad), [
        { name: 'sector', label: 'Sector', type: 'select', options: I.SECTORES, required: true },
        { name: 'habitacion', label: 'Habitación / cama' },
        { name: 'diasAutorizados', label: 'Días autorizados', type: 'number', min: 1, max: 60, required: true },
        { name: 'medicoTratante', label: 'Médico tratante' },
        { name: 'diagnostico', label: 'Diagnóstico', span: 2 }
      ]),
      valores: { fecha: h.hoy(), prestadorId: x.prestadorId || '', sanatorio: x.prestadorId ? '' : x.sanatorio || '', sector: I.SECTORES[0], diasAutorizados: x.diasAutorizados || 3, medicoTratante: x.medicoTratante || '', diagnostico: reservado(x.diagnostico) ? '' : x.diagnostico || '' },
      submit: 'Registrar ingreso', ok: 'Ingreso registrado.'
    }),
    prorroga: (x) => formAccion(x, 'prorroga', {
      titulo: `Prórroga · ${x.numero}`, sub: `Día ${I.diaInternacion(x, h.hoy())} de ${I.diasAutorizados(x)} autorizados.`,
      campos: [{ name: 'dias', label: 'Días de prórroga', type: 'number', min: 1, max: 60, required: true }, { name: 'motivo', label: 'Motivo (lo que indica el médico tratante)', type: 'textarea', required: true, span: 2 }],
      valores: { dias: 2 }, submit: 'Autorizar prórroga', ok: 'Prórroga autorizada.'
    }),
    sector: (x) => formAccion(x, 'sector', {
      titulo: `Pase de sector · ${x.numero}`,
      campos: [{ name: 'sector', label: 'Sector', type: 'select', options: I.SECTORES, required: true }, { name: 'habitacion', label: 'Habitación / cama' }],
      valores: { sector: x.sector, habitacion: x.habitacion || '' }, submit: 'Registrar el pase', ok: 'Pase de sector registrado.'
    }),
    material: (x) => formAccion(x, 'material', {
      titulo: `Material o prótesis · ${x.numero}`,
      campos: [{ name: 'descripcion', label: 'Material o prótesis', required: true, span: 2, placeholder: 'Stent liberador de droga, prótesis de cadera, malla…' }, { name: 'cantidad', label: 'Cantidad', type: 'number', min: 1 }, { name: 'proveedor', label: 'Proveedor' }, { name: 'estado', label: 'Estado', type: 'select', options: I.ESTADOS_MATERIAL }],
      valores: { cantidad: 1, estado: 'Solicitado' }, submit: 'Agregar', ok: 'Material agregado.'
    }),
    egreso: (x) => formAccion(x, 'egreso', {
      titulo: `Egreso · ${x.numero}`, sub: `${esc(pac(x).nombre || '')} · ingresó el ${h.fecha(x.ingreso)}.`,
      campos: [{ name: 'fecha', label: 'Fecha de egreso', type: 'date', required: true, max: h.hoy(), min: x.ingreso }, { name: 'tipo', label: 'Tipo de egreso', type: 'select', options: I.EGRESOS, required: true }, { name: 'nota', label: 'Nota (epicrisis, indicaciones)', type: 'textarea', span: 2 }],
      valores: { fecha: h.hoy(), tipo: I.EGRESOS[0] }, submit: 'Registrar el egreso', ok: 'Egreso registrado.'
    }),
    cancelar: (x) => formAccion(x, 'cancelar', {
      titulo: `Cancelar · ${x.numero}`, sub: x.autorizacionId ? 'La autorización de origen queda rechazada con este motivo.' : '',
      campos: [{ name: 'motivo', label: 'Motivo', type: 'textarea', required: true, span: 2 }], submit: 'Cancelar el pedido', danger: true, ok: 'Pedido cancelado.'
    }),
    editar: (x) => formAccion(x, 'editar', {
      titulo: `Editar datos · ${x.numero}`,
      campos: [{ name: 'tipo', label: 'Tipo', type: 'select', options: I.TIPOS }].concat(campoSanatorio(x.unidad, false), [
        { name: 'medicoTratante', label: 'Médico tratante' },
        { name: 'diagnostico', label: 'Diagnóstico', span: 2 },
        { name: 'procedimiento', label: 'Procedimiento', span: 2 }
      ]),
      valores: { tipo: x.tipo, prestadorId: x.prestadorId || '', sanatorio: x.prestadorId ? '' : x.sanatorio || '', medicoTratante: x.medicoTratante || '', diagnostico: reservado(x.diagnostico) ? '' : x.diagnostico || '', procedimiento: x.procedimiento || '' },
      ok: 'Datos actualizados.'
    })
  };

  /** Alta de una internación o cirugía para la persona encontrada en la cobertura puntual. */
  function formNueva(r) {
    ui.modal({
      title: 'Nuevo ingreso o cirugía', size: 'wide',
      sub: `${esc(r.nombre)} · DNI ${esc(PUI().dniTexto(r.dni))} · ${esc(r.unidad || '')} ${esc(r.plan || '')}`,
      body: ui.form([
        { name: 'tipo', label: 'Tipo', type: 'select', options: I.TIPOS, required: true },
        { name: 'ingresa', label: 'El paciente ya ingresó (se registra como internado)', type: 'switch', attrs: 'data-solo="ingresa"' },
        { name: 'fecha', label: 'Fecha de ingreso', type: 'date', required: true, attrs: 'data-fecha' }
      ].concat(campoSanatorio(r.unidadId), [
        { name: 'sector', label: 'Sector', type: 'select', options: I.SECTORES, attrs: 'data-solo="internado"' },
        { name: 'habitacion', label: 'Habitación / cama', attrs: 'data-solo="internado"' },
        { name: 'diasAutorizados', label: 'Días autorizados', type: 'number', min: 0, max: 60, attrs: 'data-solo="internado"' },
        { name: 'medicoTratante', label: 'Médico tratante' },
        { name: 'diagnostico', label: 'Diagnóstico', required: true, span: 2 },
        { name: 'procedimiento', label: 'Procedimiento o cirugía', span: 2 }
      ]), { tipo: 'Internación por urgencia', fecha: h.hoy(), sector: I.SECTORES[0], diasAutorizados: 3 }),
      onMount(d, form) {
        const actualizar = () => {
          const programada = form.tipo.value === 'Cirugía programada' && !form.ingresa.checked;
          const sw = form.querySelector('[data-solo="ingresa"]');
          if (sw) sw.closest('.field').hidden = form.tipo.value !== 'Cirugía programada';
          form.querySelectorAll('[data-solo="internado"]').forEach((el) => { el.closest('.field').hidden = programada; });
          const lab = form.fecha.closest('.field').querySelector('label');
          if (lab) lab.firstChild.textContent = programada ? 'Fecha de la cirugía' : 'Fecha de ingreso';
        };
        form.addEventListener('change', actualizar);
        actualizar();
      },
      onSubmit(val) {
        const d = Object.assign({}, val, { afiliadoId: r.afiliadoId, miembroId: r.miembroId });
        svc().nueva(d).then((res) => { ui.close(); ui.toast(`${res.internacion.numero} cargada.`); root.location.hash = `#internaciones-${res.internacion.id}`; }).catch((e) => ui.toast(e.message, 'warn'));
        return false;
      }
    });
  }

  /* ---------- Pantalla del sector ---------- */
  function sector(ctx) {
    const st = ctx.state;
    const hoy = h.hoy();
    const xs = todas();
    const est = I.estadisticas(datos.db, hoy);
    const tab = DEL_TAB[st.tab] ? st.tab : (est.derivadas ? 'derivadas' : 'curso');
    st.tab = tab;
    const conEmpresa = filtrar(xs, Object.assign({}, st, { q: '', san: '' }));
    const conteos = { todas: xs.filter(I.abierta).length };
    P.EMPRESAS.forEach((e) => { conteos[e.id] = xs.filter((x) => I.abierta(x) && P.idEmpresa(x.unidad) === e.id).length; });
    const filas = filtrar(xs, st).filter(DEL_TAB[tab]).sort(ORDEN[tab]);
    const tabs = [['derivadas', 'Pedidos derivados'], ['curso', 'En curso'], ['programadas', 'Cirugías programadas'], ['cerradas', 'Egresos y cancelaciones']];
    const extra = (r) => `<div class="cob-accion">${r.puede
      ? `<button type="button" class="btn btn-sm btn-primary" data-action="nueva-para">${icon('plus', 'i-sm')} Cargar ingreso o cirugía para esta persona</button>`
      : `<span class="muted small">Sin cobertura activa: no se puede cargar el ingreso. Consultá con Credenciales o Comercial.</span>`}</div>`;
    return `
      ${h.pagina({ titulo: 'Internaciones y cirugías', sub: 'Sector que opera con hospitales y sanatorios de Care Salud, Celius y MyC: pedidos derivados por Autorizaciones, cirugías programadas y de urgencia, ingresos, prórrogas, materiales y prótesis, y egresos.', acciones: `<button class="btn btn-sm btn-primary" data-action="nueva">${icon('plus', 'i-sm')} Nuevo ingreso o cirugía</button>` })}
      ${h.avisoDemo()}
      ${kpis(est)}
      <div class="int-top">
        ${PUI().tarjetaCobertura(st, { clave: 'int', titulo: 'Cobertura del paciente', ayuda: 'Confirmá la cobertura antes de autorizar un ingreso o una cirugía. Muestra solo a esa persona.', extra })}
        ${h.tarjeta({ titulo: 'Por empresa', ic: 'layers', sub: 'Pacientes internados y cirugías programadas de cada empresa.', cuerpo: porEmpresaHTML(est) })}
      </div>
      ${PUI().solapasEmpresa(st, conteos)}
      <div class="tabs" role="tablist" aria-label="Estado">${tabs.map(([k, t]) => `<button type="button" class="tab${tab === k ? ' is-active' : ''}" role="tab" aria-selected="${tab === k}" data-action="tab" data-tab="${k}">${t} <span class="n">${conEmpresa.filter(DEL_TAB[k]).length}</span></button>`).join('')}</div>
      <div class="toolbar int-filtros">
        ${h.buscador(st.q, 'Buscar por nombre, DNI, diagnóstico, sanatorio o N.º…')}
        <select class="select sm" data-change="san" aria-label="Sanatorio u hospital"><option value="">Todos los sanatorios</option>${sanatoriosDe(xs).map((s) => `<option${st.san === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
      </div>
      ${tab === 'derivadas' && filas.length ? `<div class="note mb">${icon('info', 'i-sm')}<div>Pedidos que Autorizaciones derivó porque requieren internación o cirugía. Abrí cada uno para <strong>programar la cirugía</strong>, <strong>registrar el ingreso</strong> o cancelarlo: la autorización de origen se actualiza sola.</div></div>` : ''}
      ${tabla(filas)}`;
  }

  /* ---------- Monitor (solo lectura) ---------- */
  function monitor(ctx) {
    const st = ctx.state;
    const hoy = h.hoy();
    const xs = todas();
    const est = I.estadisticas(datos.db, hoy);
    const tab = st.mtab === 'programadas' ? 'programadas' : 'curso';
    const filas = filtrar(xs, { q: st.q, san: st.san, emp: st.memp }).filter(DEL_TAB[tab]).sort(ORDEN[tab]);
    return `
      ${h.pagina({ titulo: 'Monitor de internaciones y cirugías', sub: 'Quiénes están internados, dónde y por qué, y las cirugías programadas de Care Salud, Celius y MyC. Solo consulta: las internaciones las opera el sector de Internaciones y cirugías.', acciones: `<span class="int-solo-lectura">${icon('lock', 'i-sm')} Solo lectura</span>` })}
      ${kpis(est)}
      <div class="int-top">
        ${h.tarjeta({ titulo: 'Por empresa', ic: 'layers', cuerpo: porEmpresaHTML(est) })}
        ${h.tarjeta({ titulo: 'Por sanatorio u hospital', ic: 'office', sub: 'Pacientes internados ahora en cada lugar.', cuerpo: porSanatorioHTML(est) })}
      </div>
      <div class="tabs" role="tablist" aria-label="Listado"><button type="button" class="tab${tab === 'curso' ? ' is-active' : ''}" role="tab" aria-selected="${tab === 'curso'}" data-action="mtab" data-tab="curso">Internados ahora <span class="n">${est.internados}</span></button><button type="button" class="tab${tab === 'programadas' ? ' is-active' : ''}" role="tab" aria-selected="${tab === 'programadas'}" data-action="mtab" data-tab="programadas">Cirugías programadas <span class="n">${est.programadas}</span></button></div>
      <div class="toolbar int-filtros">
        ${h.buscador(st.q, 'Nombre, DNI o diagnóstico…')}
        <select class="select sm" data-change="san" aria-label="Sanatorio u hospital"><option value="">Todos los sanatorios y hospitales</option>${sanatoriosDe(xs.filter(DEL_TAB[tab])).map((s) => `<option${st.san === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
        <select class="select sm" data-change="memp" aria-label="Empresa"><option value="">Todas las empresas</option>${P.EMPRESAS.map((e) => `<option value="${e.id}"${st.memp === e.id ? ' selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select>
      </div>
      ${tabla(filas)}`;
  }

  /* ---------- Legajo de una internación ---------- */
  function legajo(x) {
    const hoy = h.hoy();
    const p = pac(x);
    const puede = opera() && I.abierta(x);
    const dato = (k, v) => `<div class="dato"><span>${esc(k)}</span><strong>${v == null || v === '' ? '<span class="muted">—</span>' : v}</strong></div>`;
    const botones = !puede ? '' : {
      derivada: [['programar', 'calendar', 'Programar la cirugía'], ['ingreso', 'bed', 'Registrar el ingreso'], ['editar', 'edit', 'Editar datos'], ['cancelar', 'x', 'Cancelar']],
      programada: [['ingreso', 'bed', 'Registrar el ingreso'], ['programar', 'calendar', 'Reprogramar'], ['material', 'package', 'Material o prótesis'], ['editar', 'edit', 'Editar datos'], ['cancelar', 'x', 'Cancelar']],
      internado: [['prorroga', 'clock', 'Prórroga'], ['sector', 'move', 'Pase de sector'], ['material', 'package', 'Material o prótesis'], ['editar', 'edit', 'Editar datos'], ['egreso', 'door', 'Egreso']]
    }[x.estado] || [];
    const aut = I.diasAutorizados(x);
    const pr = x.prorrogas || [];
    const mats = x.materiales || [];
    return `
      <a class="btn btn-sm btn-ghost mb" href="${opera() ? '#internaciones' : '#internaciones-monitor'}">${icon('chevron-left', 'i-sm')} ${opera() ? 'Volver a Internaciones y cirugías' : 'Volver al Monitor'}</a>
      <div class="int-cab">
        <span class="prest-ico">${icon('bed')}</span>
        <div class="grow">
          <div class="int-num">${esc(x.numero)} · ${esc(x.tipo || '')} · ${esc(x.origen || '')}</div>
          <div class="int-nombre">${esc(p.nombre || '—')}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap">${badgeEstado(x)} ${PUI().empresa(x.unidad)} ${etiquetas(x)} ${chipCobertura(x)}</div>
        </div>
        ${botones.length ? `<div class="int-acciones">${botones.map(([a, ic, t]) => `<button type="button" class="btn btn-sm${a === 'egreso' || a === 'ingreso' ? ' btn-primary' : ''}" data-action="int" data-accion="${a}">${icon(ic, 'i-sm')} ${t}</button>`).join('')}</div>` : opera() ? '' : `<span class="int-solo-lectura">${icon('lock', 'i-sm')} Solo lectura</span>`}
      </div>
      <div class="grid grid-3-2">
        <div class="ficha">
          <div class="ficha-sec"><h3 class="ficha-title">${icon('user', 'i-sm')} Paciente</h3><div class="grid ficha-grid">
            ${dato('Nombre', esc(p.nombre))}${dato('DNI', `<span class="mono">${esc(PUI().dniTexto(p.dni))}</span>`)}${p.cuit ? dato('CUIL/CUIT', `<span class="mono">${esc(util.fmtCuit(p.cuit))}</span>`) : ''}
            ${dato('Vínculo', esc(p.vinculo === 'Titular' || !p.vinculo ? 'Titular' : `${p.vinculo} de ${p.titular || ''}`))}${dato('N.º de afiliado', `<span class="mono">${esc(p.numeroAfiliado || '')}</span>`)}${dato('Empresa y plan', `${PUI().empresa(x.unidad)} ${esc(p.plan || '')}`)}${p.edad != null ? dato('Edad', `${esc(p.edad)} años`) : ''}
          </div></div>
          <div class="ficha-sec"><h3 class="ficha-title">${icon('bed', 'i-sm')} Internación</h3><div class="grid ficha-grid">
            ${dato('Sanatorio u hospital', esc(x.sanatorio))}${dato('Sector', esc(x.sector))}${dato('Habitación / cama', esc(x.habitacion))}${dato('Médico tratante', esc(x.medicoTratante))}
            ${dato('Diagnóstico', reservado(x.diagnostico) ? '<span class="muted small">Reservado (dato de salud)</span>' : esc(x.diagnostico))}${dato('Procedimiento', esc(x.procedimiento))}
            ${x.cirugia ? dato('Cirugía', `${x.cirugia.fecha ? h.fecha(x.cirugia.fecha) : 'Sin fecha'}${x.cirugia.procedimiento ? ` · ${esc(x.cirugia.procedimiento)}` : ''}`) : ''}
            ${dato('Ingreso', x.ingreso ? h.fecha(x.ingreso) : '')}${dato('Días', x.estado === 'internado' || x.estado === 'egresado' ? `${x.estado === 'internado' ? `Día ${I.diaInternacion(x, hoy)}` : `${I.diaInternacion(x, hoy)} días`} de ${aut} autorizados${pr.length ? ` (con ${pr.length} prórroga${pr.length === 1 ? '' : 's'})` : ''}` : aut ? `${aut} previstos` : '')}
            ${x.egreso ? dato('Egreso', `${h.fecha(x.egreso.fecha)} · ${esc(x.egreso.tipo)}${x.egreso.nota ? `<span class="sub-line">${esc(x.egreso.nota)}</span>` : ''}`) : ''}
            ${x.cancelacion ? dato('Cancelación', `${esc(x.cancelacion.motivo)}<span class="sub-line">${esc(x.cancelacion.por || '')} · ${h.fechaHora(x.cancelacion.en)}</span>`) : ''}
          </div>${I.prorrogaVencida(x, hoy) ? `<div class="note is-magenta mt">${icon('alert', 'i-sm')}<div><strong>Prórroga vencida:</strong> el paciente lleva ${I.diaInternacion(x, hoy)} días y hay ${aut} autorizados. Pedí el informe al médico tratante y registrá la prórroga o el egreso.</div></div>` : ''}</div>
          ${x.pedido ? `<div class="ficha-sec"><h3 class="ficha-title">${icon('file-check', 'i-sm')} Pedido de origen</h3><div class="grid ficha-grid">
            ${dato('Autorización', `<span class="mono">${esc(x.pedido.numero || '—')}</span>${x.pedido.ejemplo ? ' <span class="muted small">(caso de ejemplo)</span>' : ''}`)}${dato('Práctica pedida', esc(x.pedido.practica))}${dato('Derivado por', `${esc(x.pedido.derivadaPor || '')}<span class="sub-line">${h.fechaHora(x.pedido.derivadaEn)}</span>`)}${x.pedido.notas ? dato('Notas', esc(x.pedido.notas)) : ''}
          </div></div>` : ''}
          <div class="ficha-sec"><h3 class="ficha-title">${icon('package', 'i-sm')} Materiales y prótesis</h3>
            ${ui.table({
              cols: [
                { label: 'Material', primary: true, cell: (m) => `${esc(m.descripcion)}<span class="sub-line">${esc(m.por || '')} · ${h.fechaHora(m.en)}</span>` },
                { label: 'Cantidad', cls: 'num', cell: (m) => esc(m.cantidad) },
                { label: 'Proveedor', cell: (m) => esc(m.proveedor || '—') },
                { label: 'Estado', cell: (m) => (puede ? `<select class="select sm" data-change="material-estado" data-mat="${esc(m.id)}" aria-label="Estado de ${esc(m.descripcion)}">${I.ESTADOS_MATERIAL.map((e) => `<option${e === m.estado ? ' selected' : ''}>${e}</option>`).join('')}</select>` : ui.badge(m.estado, m.estado === 'Entregado' ? 'cyan' : m.estado === 'Rechazado' ? 'magenta' : 'outline')) }
              ],
              rows: mats, empty: 'Sin materiales ni prótesis.', emptyIcon: 'package'
            })}</div>
          ${pr.length ? `<div class="ficha-sec"><h3 class="ficha-title">${icon('clock', 'i-sm')} Prórrogas</h3>${ui.table({ cols: [{ label: 'Días', cls: 'num', cell: (q) => `+${esc(q.dias)}` }, { label: 'Motivo', primary: true, cell: (q) => esc(q.motivo) }, { label: 'Autorizó', cell: (q) => `${esc(q.por || '')}<span class="sub-line">${h.fechaHora(q.en)}</span>` }], rows: pr })}</div>` : ''}
        </div>
        ${h.tarjeta({ titulo: 'Historial', ic: 'history', sub: 'Cada paso queda registrado con quién lo hizo, la fecha y la hora.', cuerpo: `<ol class="int-hist">${(x.historial || []).slice().reverse().map((e) => `<li><div><div>${esc(e.texto)}</div><div class="quien">${esc(e.por || '')} · ${h.fechaHora(e.en)}</div></div></li>`).join('')}</ol>` })}
      </div>`;
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.internaciones = {
    titulo: 'Internaciones y cirugías',
    modulo: 'prestacional',
    accesible: () => datos.veArea('internaciones'),
    sinAcceso: 'Internaciones y cirugías la operan el sector de Internaciones y Dirección; Dirección médica la consulta en el Monitor.',
    render(ctx) {
      if (ctx.sub && ctx.sub !== 'monitor') {
        const x = una(ctx.sub);
        if (!x) return `${h.pagina({ titulo: 'Internación no encontrada' })}<a class="btn btn-sm" href="${opera() ? '#internaciones' : '#internaciones-monitor'}">Volver</a>`;
        return legajo(x);
      }
      return ctx.sub === 'monitor' || !opera() ? monitor(ctx) : sector(ctx);
    },
    acciones: {
      empresa: (el, e, ctx) => { ctx.state.emp = el.dataset.emp || ''; ctx.render(); },
      tab: (el, e, ctx) => { ctx.state.tab = el.dataset.tab; ctx.render(); },
      mtab: (el, e, ctx) => { ctx.state.mtab = el.dataset.tab; ctx.state.san = ''; ctx.render(); },
      'cob-buscar': (el, e, ctx) => PUI().buscarCobertura(el, ctx),
      'cob-ejemplo': (el, e, ctx) => PUI().ejemploCobertura(el, ctx),
      nueva: (el, e, ctx) => {
        if (!opera()) return;
        const c = (ctx.state.cob || {}).int;
        if (c && c.r && c.r.ok && c.r.puede) { formNueva(c.r); return; }
        const inp = document.getElementById('cob-doc-int');
        if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); }
        ui.toast(c && c.r && c.r.ok ? 'Esa persona no tiene cobertura activa: no se puede cargar el ingreso.' : 'Buscá primero al paciente por su DNI o CUIL/CUIT.', 'warn');
      },
      'nueva-para': (el, e, ctx) => { const c = (ctx.state.cob || {}).int; if (opera() && c && c.r && c.r.ok) formNueva(c.r); },
      int: (el, e, ctx) => { const x = una(ctx.sub); const fn = ACCIONES_INT[el.dataset.accion]; if (x && fn && opera()) fn(x); }
    },
    cambios: {
      san: (el, e, ctx) => { ctx.state.san = el.value; ctx.render(); },
      memp: (el, e, ctx) => { ctx.state.memp = el.value; ctx.render(); },
      'material-estado': (el, e, ctx) => {
        const x = una(ctx.sub);
        if (!x || !opera()) return;
        svc().accion(x.id, 'material-estado', { materialId: el.dataset.mat, estado: el.value }).then(() => ui.toast('Estado del material actualizado.')).catch((err) => { ui.toast(err.message, 'warn'); ctx.render(); });
      }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
