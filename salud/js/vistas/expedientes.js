/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Legales (expedientes y buzón)
   ---------------------------------------------------------------------------
   #expedientes              expedientes abiertos y cerrados
   #expedientes-buzon        buzón: emails, cartas documento, cédulas y oficios
   #expedientes-plazos       vencimientos procesales
   #expedientes-<id>         expediente: partes, medida, plazos, actuaciones
   Vínculos: afiliado (y su grupo), empleado (legajo) y prestador (convenios).
   Con medida cautelar, el afiliado queda bloqueado (sin bajas, suspensiones
   ni cambios de plan) y lo ven su legajo, la App y el asistente telefónico.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const J = SALUD.juridico;
  const esc = h.esc;
  const TABS = ['buzon', 'plazos'];
  const escribe = () => datos.escribe('expedientes');
  const nom = {
    afiliado: (id) => { const a = id && datos.all('afiliados').find((x) => x.id === id); return a ? `${a.apellido}, ${a.nombre} · ${a.numero}` : ''; },
    prestador: (id) => { const p = id && datos.all('prestadores').find((x) => x.id === id); return p ? p.nombreFantasia || p.razonSocial : ''; },
    personal: (id) => { const p = id && datos.all('personal').find((x) => x.id === id); return p ? `${p.apellido}, ${p.nombre}` : ''; }
  };
  const fechaHora = (iso) => (iso ? `${h.fecha(String(iso).slice(0, 10))} ${String(iso).slice(11, 16)}` : '—');
  const badgePrioridad = (p) => ui.badge(p === 'alta' ? 'Prioridad alta' : p === 'media' ? 'Media' : 'Baja', p === 'alta' ? 'magenta' : 'outline');
  const badgeEstadoNotif = (e) => ui.badge(J.ESTADOS_NOTIF[e] || e, e === 'nueva' ? 'magenta' : e === 'en_curso' ? 'grad' : 'outline');
  const medidaBadge = (e) => (J.medidaVigente(e, h.hoy()) ? ui.badge('Bloqueo · medida cautelar', 'magenta', true) : e.medida && e.medida.tipo === 'alerta' ? ui.badge('Alerta', 'outline') : '');
  const partesTxt = (pt = {}) => [pt.afiliadoId && `${icon('heart', 'i-sm')} ${esc(nom.afiliado(pt.afiliadoId))}`, pt.personalId && `${icon('user', 'i-sm')} ${esc(nom.personal(pt.personalId))}`, pt.prestadorId && `${icon('office', 'i-sm')} ${esc(nom.prestador(pt.prestadorId))}`, pt.contraparte && esc(pt.contraparte)].filter(Boolean).join(' · ');

  /* ---------- Expedientes ---------- */
  function lista(st) {
    const q = st.q || '';
    const tipo = st.tipo || '';
    const todos = datos.all('expedientes').filter((e) => (st.cerrados ? true : e.estado !== 'Cerrado') && (!tipo || e.tipo === tipo) && h.coincide(q, e.caratula, e.numero, e.juzgado, nom.afiliado(e.partes && e.partes.afiliadoId), nom.personal(e.partes && e.partes.personalId), nom.prestador(e.partes && e.partes.prestadorId)))
      .sort((a, b) => (J.medidaVigente(b, h.hoy()) ? 1 : 0) - (J.medidaVigente(a, h.hoy()) ? 1 : 0) || String(b.fechaInicio).localeCompare(String(a.fechaInicio)));
    return `<div class="toolbar">${h.buscador(q, 'Buscar carátula, N.º, juzgado, afiliado, empleado o prestador…')}
        <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Todos los tipos</option>${Object.entries(J.TIPOS).map(([k, t]) => `<option value="${k}"${tipo === k ? ' selected' : ''}>${esc(t.nombre)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="cerrados"${st.cerrados ? ' checked' : ''}><span>Ver cerrados</span></label>
        <span class="grow"></span>${escribe() ? `<button class="btn btn-sm btn-primary" data-action="nuevo-exp">${icon('plus', 'i-sm')} Nuevo expediente</button>` : ''}</div>
      ${ui.table({
        cols: [
          { label: 'Expediente', primary: true, cell: (e) => `<a class="link" href="#expedientes-${esc(e.id)}">${esc(e.caratula || J.TIPOS[e.tipo].nombre)}</a><span class="sub-line">${esc(J.TIPOS[e.tipo].nombre)}${e.numero ? ` · Expte. ${esc(e.numero)}` : ''}${e.juzgado ? ` · ${esc(e.juzgado)}` : ''}</span>` },
          { label: 'Partes', cell: (e) => `<span class="small">${partesTxt(e.partes)}</span>` },
          { label: 'Estado', cell: (e) => `${ui.badge(e.estado, e.estado === 'Cerrado' ? 'outline' : 'cyan')} ${medidaBadge(e)}` },
          { label: 'Próximo plazo', cell: (e) => { const p = (e.plazos || []).filter((x) => !x.cumplido).sort((a, b) => a.fecha.localeCompare(b.fecha))[0]; return p ? `${h.fecha(p.fecha)}<span class="sub-line">${esc(p.descripcion)}</span>` : '<span class="muted">—</span>'; } },
          { label: 'Contingencia', cls: 'num', cell: (e) => (e.montoReclamado ? `${h.$(e.montoReclamado)}<span class="sub-line">${esc(e.prevision || '')}</span>` : '—') }
        ],
        rows: todos,
        empty: 'No hay expedientes con ese filtro.',
        emptyIcon: 'scale'
      })}`;
  }

  /* ---------- Buzón ---------- */
  function buzon(st) {
    const filtro = st.filtroBuzon || 'abiertas';
    const todas = datos.all('notificacionesLegales').slice().sort((a, b) => String(b.recibidaEn).localeCompare(String(a.recibidaEn)));
    const lista2 = todas.filter((n) => filtro === 'todas' || (filtro === 'abiertas' ? ['nueva', 'en_curso'].includes(n.estado) : n.estado === filtro));
    return `<div class="toolbar">
        <div class="segs legal-segs" role="radiogroup" aria-label="Filtrar">${[['abiertas', 'Abiertas'], ['nueva', 'Nuevas'], ['vinculada', 'Vinculadas'], ['archivada', 'Archivadas'], ['todas', 'Todas']].map(([k, t]) => `<label class="seg"><input type="radio" name="fb" value="${k}" data-change="filtro-buzon"${filtro === k ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <span class="grow"></span>${escribe() ? `<button class="btn btn-sm btn-primary" data-action="cargar-notif">${icon('plus', 'i-sm')} Cargar carta documento o notificación</button>` : ''}</div>
      <p class="muted small">${icon('info', 'i-sm')} Los emails llegan solos por el webhook del buzón (ver la documentación). El sistema detecta el tipo, el afiliado (DNI o N.º), el empleado y el prestador, y el plazo. Si hay un afiliado, se le activa la alerta en su legajo, la App y el asistente telefónico.</p>
      ${lista2.length ? lista2.map((n) => tarjetaNotif(n)).join('') : ui.empty('No hay notificaciones en esta bandeja.', 'inbox')}`;
  }
  function tarjetaNotif(n) {
    const exp = n.expedienteId && datos.all('expedientes').find((e) => e.id === n.expedienteId);
    const docs = (n.adjuntos || []).map((id) => datos.get('documentos', id)).filter(Boolean);
    return `<article class="pcard legal-notif prioridad-${n.prioridad}">
      <header class="pcard-head"><div><h2 class="pcard-title">${icon(n.origen === 'carta_documento' ? 'contract' : n.origen === 'telefono' ? 'phone' : n.origen === 'app' ? 'phone' : 'mail', 'i-sm')} ${esc(n.asunto || J.ORIGENES[n.origen])}</h2>
        <p class="pcard-sub">${esc(J.ORIGENES[n.origen])}${n.numero ? ` · ${esc(n.numero)}` : ''} · ${esc(n.remitente || 'Sin remitente')} · ${fechaHora(n.recibidaEn)}</p></div>
        <div class="legal-notif-badges">${badgeEstadoNotif(n.estado)} ${badgePrioridad(n.prioridad)} ${ui.badge(J.TIPOS[n.tipo].nombre, 'outline')}</div></header>
      <div class="pcard-body">
        ${n.texto ? `<p class="legal-texto">${esc(n.texto.slice(0, 700))}${n.texto.length > 700 ? '…' : ''}</p>` : ''}
        <dl class="kv legal-detectado">
          <dt>Afiliado</dt><dd>${n.afiliadoId ? `${SALUD.app && SALUD.app.puedeAbrir('afiliados') ? `<a class="link" href="#afiliados">${esc(nom.afiliado(n.afiliadoId))}</a>` : esc(nom.afiliado(n.afiliadoId))} ${ui.badge('Alerta activada', 'magenta')}` : '<span class="muted">No identificado</span>'}</dd>
          ${n.personalId ? `<dt>Empleado</dt><dd>${esc(nom.personal(n.personalId))}</dd>` : ''}
          ${n.prestadorId ? `<dt>Prestador</dt><dd>${esc(nom.prestador(n.prestadorId))}</dd>` : ''}
          ${(n.coincidencias || []).length ? `<dt>Se identificó por</dt><dd class="small">${n.coincidencias.map((c) => `${esc(c.por)}: ${esc(c.valor)}`).join(' · ')}</dd>` : ''}
          ${n.plazoRespuesta ? `<dt>Plazo para responder</dt><dd><strong>${h.fecha(n.plazoRespuesta)}</strong></dd>` : ''}
          ${n.asignadoA ? `<dt>Asignada a</dt><dd>${esc(n.asignadoA)}</dd>` : ''}
          ${exp ? `<dt>Expediente</dt><dd><a class="link" href="#expedientes-${esc(exp.id)}">${esc(exp.caratula)}</a></dd>` : ''}
          ${docs.length ? `<dt>Adjuntos</dt><dd>${docs.map((d) => `<button class="btn btn-xs" data-doc="ver" data-doc-id="${esc(d.id)}">${icon('paperclip', 'i-sm')} ${esc(d.nombre)}</button>`).join(' ')}</dd>` : ''}
        </dl>
        ${escribe() && ['nueva', 'en_curso'].includes(n.estado) ? `<div class="toolbar mt">
          ${n.estado === 'nueva' ? `<button class="btn btn-sm" data-action="tomar" data-id="${esc(n.id)}">${icon('user-check', 'i-sm')} Tomarla</button>` : ''}
          <button class="btn btn-sm" data-action="editar-notif" data-id="${esc(n.id)}">${icon('edit', 'i-sm')} Corregir datos</button>
          <button class="btn btn-sm btn-primary" data-action="abrir-exp" data-id="${esc(n.id)}">${icon('scale', 'i-sm')} Abrir expediente</button>
          <button class="btn btn-sm" data-action="vincular" data-id="${esc(n.id)}">${icon('swap', 'i-sm')} Vincular a uno existente</button>
          <button class="btn btn-sm btn-ghost" data-action="archivar" data-id="${esc(n.id)}">Archivar</button></div>` : ''}
      </div></article>`;
  }

  /* ---------- Plazos ---------- */
  function plazos() {
    const l = J.plazos(datos.db, h.hoy());
    return ui.table({
      cols: [
        { label: 'Vence', primary: true, cell: (x) => `${h.fecha(x.plazo.fecha)}<span class="sub-line ${x.dias < 0 ? 'neg' : ''}">${x.dias < 0 ? `Vencido hace ${-x.dias} días` : x.dias === 0 ? 'Hoy' : `En ${x.dias} ${x.dias === 1 ? 'día' : 'días'}`}</span>` },
        { label: 'Qué', cell: (x) => esc(x.plazo.descripcion) },
        { label: 'Expediente o notificación', cell: (x) => (x.expediente ? `<a class="link" href="#expedientes-${esc(x.expediente.id)}">${esc(x.expediente.caratula)}</a>` : `<a class="link" href="#expedientes-buzon">${esc(x.notificacion.asunto || 'Notificación')}</a>`) }
      ],
      rows: l,
      empty: 'Sin plazos pendientes.',
      emptyIcon: 'calendar'
    });
  }

  /* ---------- Expediente ---------- */
  function detalle(e) {
    const pt = e.partes || {};
    const nots = datos.all('notificacionesLegales').filter((n) => n.expedienteId === e.id);
    const bloq = J.medidaVigente(e, h.hoy());
    return `<a class="btn btn-sm btn-ghost mb" href="#expedientes">${icon('chevron-left', 'i-sm')} Expedientes</a>
      ${h.pagina({ titulo: e.caratula || J.TIPOS[e.tipo].nombre, sub: `${esc(J.TIPOS[e.tipo].nombre)}${e.numero ? ` · Expte. ${esc(e.numero)}` : ''}${e.juzgado ? ` · ${esc(e.juzgado)}` : ''} · ${ui.badge(e.estado, e.estado === 'Cerrado' ? 'outline' : 'cyan')} ${medidaBadge(e)}`, acciones: escribe() ? `<button class="btn btn-sm" data-action="editar-exp">${icon('edit', 'i-sm')} Editar</button>` : '' })}
      ${bloq ? `<div class="note mb is-magenta">${icon('lock', 'i-sm')}<div><strong>Medida cautelar vigente${e.medida.hasta ? ` hasta el ${h.fecha(e.medida.hasta)}` : ''}.</strong> ${esc(e.medida.detalle || '')} El afiliado no se puede suspender, dar de baja ni cambiar de plan; su legajo, la App y el asistente telefónico lo muestran.</div></div>` : ''}
      <div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Partes y datos', ic: 'users', cuerpo: `<dl class="kv">
          ${pt.afiliadoId ? `<dt>Afiliado</dt><dd>${esc(nom.afiliado(pt.afiliadoId))}${datos.puede('comercial') ? ` <a class="link small" href="#credenciales-${esc(pt.afiliadoId)}">credenciales</a>` : ''}</dd>` : ''}
          ${pt.personalId ? `<dt>Empleado</dt><dd>${esc(nom.personal(pt.personalId))}${datos.puede('personal') ? ` <a class="link small" href="#personal-${esc(pt.personalId)}">legajo</a>` : ''}</dd>` : ''}
          ${pt.prestadorId ? `<dt>Prestador</dt><dd>${esc(nom.prestador(pt.prestadorId))}${datos.puede('prestacional') ? ` <a class="link small" href="#prestadores-${esc(pt.prestadorId)}">convenio</a>` : ''}</dd>` : ''}
          <dt>Contraparte</dt><dd>${esc(pt.contraparte || '—')}${pt.abogadoContraparte ? ` · Dr/a. ${esc(pt.abogadoContraparte)}` : ''}</dd>
          <dt>Objeto</dt><dd>${esc(e.objeto || '—')}</dd>
          <dt>Fuero</dt><dd>${esc(e.fuero || '—')}</dd>
          <dt>Inicio</dt><dd>${h.fecha(e.fechaInicio)}</dd>
          <dt>Responsable</dt><dd>${esc(e.responsable || '—')}</dd>
          <dt>Monto reclamado</dt><dd>${e.montoReclamado ? h.$$(e.montoReclamado) : '—'} · previsión ${esc(e.prevision || '—')}</dd></dl>` })}
        ${h.tarjeta({ titulo: 'Plazos', ic: 'calendar', acciones: escribe() ? `<button class="btn btn-xs" data-action="plazo-nuevo">${icon('plus', 'i-sm')} Plazo</button>` : '', cuerpo: (e.plazos || []).length ? `<ul class="legal-plazos">${(e.plazos || []).slice().sort((a, b) => a.fecha.localeCompare(b.fecha)).map((p) => `<li class="${p.cumplido ? 'is-ok' : ''}"><label class="check">${escribe() ? `<input type="checkbox" data-change="plazo" data-id="${esc(p.id)}"${p.cumplido ? ' checked' : ''}>` : ''}<span><strong>${h.fecha(p.fecha)}</strong> · ${esc(p.descripcion)}</span></label></li>`).join('')}</ul>` : '<p class="muted small">Sin plazos cargados.</p>' })}
      </div>
      ${h.tarjeta({ titulo: 'Actuaciones', ic: 'history', acciones: escribe() ? `<button class="btn btn-xs" data-action="actuacion">${icon('plus', 'i-sm')} Actuación</button>` : '', flush: true, cuerpo: ui.table({ cols: [{ label: 'Fecha', cell: (x) => h.fecha(x.fecha) }, { label: 'Tipo', cell: (x) => esc(x.tipo) }, { label: 'Detalle', primary: true, cell: (x) => `${esc(x.detalle)}${x.por ? `<span class="sub-line">${esc(x.por)}</span>` : ''}` }], rows: (e.actuaciones || []).slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))), empty: 'Sin actuaciones.' }) })}
      ${nots.length ? h.tarjeta({ titulo: 'Notificaciones vinculadas', ic: 'mail', cuerpo: nots.map((n) => tarjetaNotif(n)).join('') }) : ''}
      ${h.adjuntos({ entidad: 'expediente', id: e.id, titulo: 'Escritos y documentación', categorias: ['Demanda', 'Contestación', 'Cédula', 'Oficio', 'Sentencia', 'Carta documento', 'Pericia', 'Otro'] })}`;
  }

  /* ---------- Formularios ---------- */
  const opAfiliados = () => [{ value: '', label: '—' }].concat(datos.all('afiliados').filter((a) => a.nombre !== 'Convenio').map((a) => ({ value: a.id, label: `${a.apellido}, ${a.nombre} · ${a.numero}` })).sort((a, b) => a.label.localeCompare(b.label, 'es')));
  const opPersonal = () => [{ value: '', label: '—' }].concat(datos.all('personal').map((p) => ({ value: p.id, label: `${p.apellido}, ${p.nombre}` })));
  const opPrestadores = () => [{ value: '', label: '—' }].concat(datos.all('prestadores').map((p) => ({ value: p.id, label: p.nombreFantasia || p.razonSocial })));
  function formExpediente(e) {
    const v = Object.assign({ tipo: 'amparo', estado: 'Iniciado', fechaInicio: h.hoy(), prevision: 'Posible', medidaTipo: 'alerta' }, e || {}, e ? { afiliadoId: e.partes.afiliadoId || '', personalId: e.partes.personalId || '', prestadorId: e.partes.prestadorId || '', contraparte: e.partes.contraparte || '', abogadoContraparte: e.partes.abogadoContraparte || '', medidaTipo: (e.medida && e.medida.tipo) || 'alerta', medidaDesde: (e.medida && e.medida.desde) || '', medidaHasta: (e.medida && e.medida.hasta) || '', medidaDetalle: (e.medida && e.medida.detalle) || '' } : {});
    ui.modal({
      title: e ? 'Editar expediente' : 'Nuevo expediente',
      size: 'wide',
      body: ui.form([
        { name: 'tipo', label: 'Tipo', type: 'select', options: Object.entries(J.TIPOS).map(([k, t]) => ({ value: k, label: t.nombre })) },
        { name: 'estado', label: 'Estado', type: 'select', options: J.ESTADOS },
        { name: 'caratula', label: 'Carátula', required: true, span: 2, placeholder: 'Ej.: Pérez, María c/ Mi empresa de salud s/ amparo' },
        { name: 'numero', label: 'N.º de expediente' },
        { name: 'juzgado', label: 'Juzgado / organismo' },
        { name: 'fuero', label: 'Fuero', placeholder: 'Civil y Comercial Federal, Laboral, Penal…' },
        { name: 'fechaInicio', label: 'Inicio', type: 'date' },
        { type: 'section', label: 'Partes vinculadas' },
        { name: 'afiliadoId', label: 'Afiliado', type: 'select', options: opAfiliados() },
        { name: 'personalId', label: 'Empleado (juicio laboral)', type: 'select', options: opPersonal() },
        { name: 'prestadorId', label: 'Prestador', type: 'select', options: opPrestadores() },
        { name: 'contraparte', label: 'Contraparte' },
        { name: 'abogadoContraparte', label: 'Abogado/a de la contraparte' },
        { name: 'objeto', label: 'Objeto (qué se reclama)', type: 'textarea', span: 2 },
        { type: 'section', label: 'Medida sobre el afiliado' },
        { name: 'medidaTipo', label: 'Efecto', type: 'select', options: [{ value: 'alerta', label: 'Solo alerta' }, { value: 'bloqueo', label: 'Bloqueo (medida cautelar: sin bajas, suspensiones ni cambio de plan)' }, { value: 'ninguna', label: 'Ninguno' }] },
        { name: 'medidaDetalle', label: 'Qué ordena', placeholder: 'Ej.: cobertura total del medicamento X' },
        { name: 'medidaDesde', label: 'Desde', type: 'date' },
        { name: 'medidaHasta', label: 'Hasta (vacío = hasta nueva orden)', type: 'date' },
        { type: 'section', label: 'Contingencia' },
        { name: 'montoReclamado', label: 'Monto reclamado ($)', type: 'number', min: 0, step: '0.01' },
        { name: 'prevision', label: 'Previsión', type: 'select', options: J.PREVISION },
        { name: 'responsable', label: 'Abogado/a responsable' }
      ], v),
      onSubmit(f) {
        const rec = { tipo: f.tipo, estado: f.estado, caratula: f.caratula, numero: f.numero, juzgado: f.juzgado, fuero: f.fuero, fechaInicio: f.fechaInicio, objeto: f.objeto, montoReclamado: Number(f.montoReclamado) || 0, prevision: f.prevision, responsable: f.responsable || (datos.usuario.nombre || datos.usuario.usuario),
          partes: { afiliadoId: f.afiliadoId || null, miembroId: f.afiliadoId || null, personalId: f.personalId || null, prestadorId: f.prestadorId || null, contraparte: f.contraparte, abogadoContraparte: f.abogadoContraparte },
          medida: { tipo: f.medidaTipo, detalle: f.medidaDetalle, desde: f.medidaDesde || h.hoy(), hasta: f.medidaHasta } };
        if (e) { datos.update('expedientes', e.id, rec); ui.toast('Expediente actualizado.'); return; }
        const n = datos.insert('expedientes', Object.assign(rec, { plazos: [], actuaciones: [{ fecha: h.hoy(), tipo: 'Inicio', detalle: 'Alta del expediente', por: datos.usuario.usuario }], notificacionIds: [] }), 'exp');
        location.hash = `#expedientes-${n.id}`;
      }
    });
  }
  function formNotificacion(n) {
    ui.modal({
      title: n ? 'Corregir la notificación' : 'Cargar carta documento o notificación',
      sub: n ? 'Si la detección automática se equivocó, corregí el tipo o las partes.' : 'Pegá el texto: el sistema detecta el tipo, el afiliado (DNI o N.º), el empleado, el prestador y el plazo. Después podés adjuntar el escaneo.',
      size: 'wide',
      body: ui.form([
        n ? null : { name: 'origen', label: 'Origen', type: 'select', options: Object.entries(J.ORIGENES).filter(([k]) => !['telefono', 'app'].includes(k)).map(([value, label]) => ({ value, label })), value: 'carta_documento' },
        n ? null : { name: 'numero', label: 'N.º (CD, cédula, oficio)' },
        n ? null : { name: 'remitente', label: 'Remitente' },
        n ? null : { name: 'asunto', label: 'Asunto', span: 2 },
        n ? null : { name: 'texto', label: 'Texto', type: 'textarea', span: 2, attrs: 'rows="7"' },
        { name: 'tipo', label: 'Tipo', type: 'select', options: Object.entries(J.TIPOS).map(([k, t]) => ({ value: k, label: t.nombre })), value: n ? n.tipo : '', placeholder: n ? undefined : 'Detectar solo' },
        { name: 'afiliadoId', label: 'Afiliado', type: 'select', options: opAfiliados(), value: n ? n.afiliadoId || '' : '' },
        { name: 'personalId', label: 'Empleado', type: 'select', options: opPersonal(), value: n ? n.personalId || '' : '' },
        { name: 'prestadorId', label: 'Prestador', type: 'select', options: opPrestadores(), value: n ? n.prestadorId || '' : '' },
        { name: 'plazoRespuesta', label: 'Plazo para responder', type: 'date', value: n ? n.plazoRespuesta || '' : '' }
      ].filter(Boolean)),
      onSubmit(f) {
        if (n) {
          datos.update('notificacionesLegales', n.id, { tipo: f.tipo || n.tipo, afiliadoId: f.afiliadoId || null, miembroId: f.afiliadoId || null, personalId: f.personalId || null, prestadorId: f.prestadorId || null, plazoRespuesta: f.plazoRespuesta || null, prioridad: (J.TIPOS[f.tipo || n.tipo] || J.TIPOS.otro).prioridad });
          ui.toast('Notificación corregida.');
          return;
        }
        const rec = J.nuevaNotificacion(datos.db, { origen: f.origen, numero: f.numero, remitente: f.remitente, asunto: f.asunto, texto: f.texto, tipo: f.tipo || null, afiliadoId: f.afiliadoId || null, personalId: f.personalId || null, prestadorId: f.prestadorId || null, plazoRespuesta: f.plazoRespuesta || null, cargadoPor: datos.usuario.usuario }, { nuevoId: (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` });
        datos.insert('notificacionesLegales', rec);
        ui.toast(rec.afiliadoId ? `Cargada. Se identificó al afiliado ${nom.afiliado(rec.afiliadoId)} y se le activó la alerta.` : 'Cargada en el buzón.');
      }
    });
  }

  SALUD.vistas.expedientes = {
    titulo: 'Expedientes y buzón',
    modulo: 'legal',
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      if (sub && !TABS.includes(sub)) {
        const e = datos.all('expedientes').find((x) => x.id === sub);
        return e ? detalle(e) : `${h.pagina({ titulo: 'Expediente no encontrado' })}<a class="btn btn-sm" href="#expedientes">Volver</a>`;
      }
      const r = J.resumen(datos.db, h.hoy());
      return `${h.pagina({ titulo: 'Legales', sub: 'Amparos, juicios laborales, penales y civiles, reclamos y cartas documento. Lo que involucra a un afiliado se le marca en su legajo, en la App y en el asistente telefónico.' })}
        ${h.avisoDemo()}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Buzón: nuevas', value: h.num(r.nuevas), hint: 'Sin tomar por el equipo', ic: 'inbox', tone: r.nuevas ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Expedientes abiertos', value: h.num(r.abiertos), hint: `${r.amparos} amparos · ${r.laborales} laborales`, ic: 'scale' })}
          ${ui.kpi({ label: 'Con medida cautelar', value: h.num(r.conBloqueo), hint: 'Afiliados bloqueados', ic: 'lock', tone: r.conBloqueo ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Plazos en 7 días', value: h.num(r.plazos7), hint: 'Vencimientos procesales', ic: 'calendar', tone: r.plazos7 ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Contingencia probable', value: h.$(r.contingencia), hint: 'Monto reclamado con previsión «Probable»', ic: 'coins' })}
        </div>
        ${ui.tabs([{ id: '', label: 'Expedientes', href: '#expedientes' }, { id: 'buzon', label: 'Buzón de notificaciones', href: '#expedientes-buzon', n: r.nuevas || null }, { id: 'plazos', label: 'Plazos', href: '#expedientes-plazos' }], sub)}
        <div class="mt">${sub === 'buzon' ? buzon(st) : sub === 'plazos' ? plazos() : lista(st)}</div>`;
    },
    acciones: {
      'nuevo-exp': () => formExpediente(null),
      'editar-exp': (el, e, ctx) => formExpediente(datos.all('expedientes').find((x) => x.id === ctx.sub)),
      'cargar-notif': () => formNotificacion(null),
      'editar-notif': (el) => formNotificacion(datos.get('notificacionesLegales', el.dataset.id)),
      tomar: (el) => { const n = datos.get('notificacionesLegales', el.dataset.id); datos.update('notificacionesLegales', n.id, { estado: 'en_curso', asignadoA: datos.usuario.nombre || datos.usuario.usuario, historial: (n.historial || []).concat([{ evento: 'tomada', en: new Date().toISOString(), por: datos.usuario.usuario }]) }); ui.toast('La tomaste.'); },
      archivar: async (el) => { const n = datos.get('notificacionesLegales', el.dataset.id); if (await ui.confirm({ title: 'Archivar la notificación', message: 'Sale del buzón y deja de generar la alerta en el afiliado (si no hay un expediente abierto).', confirmLabel: 'Archivar' })) datos.update('notificacionesLegales', n.id, { estado: 'archivada', historial: (n.historial || []).concat([{ evento: 'archivada', en: new Date().toISOString(), por: datos.usuario.usuario }]) }); },
      'abrir-exp': (el) => {
        const n = datos.get('notificacionesLegales', el.dataset.id);
        const e = J.expedienteDesde(n, { nuevoId: (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, usuario: datos.usuario.nombre || datos.usuario.usuario, hoy: h.hoy() });
        datos.lote(() => { datos.insert('expedientes', e); datos.update('notificacionesLegales', n.id, { estado: 'vinculada', expedienteId: e.id }); });
        ui.toast(J.TIPOS[e.tipo].bloquea && e.partes.afiliadoId ? 'Expediente abierto con bloqueo del afiliado (medida cautelar). Revisá lo que ordena.' : 'Expediente abierto.');
        location.hash = `#expedientes-${e.id}`;
      },
      vincular: (el) => {
        const n = datos.get('notificacionesLegales', el.dataset.id);
        const abiertos = datos.all('expedientes').filter((e) => e.estado !== 'Cerrado');
        if (!abiertos.length) return ui.toast('No hay expedientes abiertos.', 'warn');
        ui.modal({ title: 'Vincular a un expediente', size: 'narrow', body: ui.form([{ name: 'exp', label: 'Expediente', type: 'select', options: abiertos.map((e) => ({ value: e.id, label: `${e.caratula}${e.numero ? ` · ${e.numero}` : ''}` })), value: (abiertos.find((e) => n.afiliadoId && e.partes.afiliadoId === n.afiliadoId) || abiertos[0]).id }]),
          onSubmit: (f) => { const e = abiertos.find((x) => x.id === f.exp); datos.lote(() => { datos.update('notificacionesLegales', n.id, { estado: 'vinculada', expedienteId: e.id }); datos.update('expedientes', e.id, { notificacionIds: (e.notificacionIds || []).concat([n.id]), actuaciones: (e.actuaciones || []).concat([{ fecha: h.hoy(), tipo: 'Notificación', detalle: `${J.ORIGENES[n.origen]}: ${n.asunto || ''}`, por: datos.usuario.usuario }]), plazos: n.plazoRespuesta ? (e.plazos || []).concat([{ id: `plz_${Date.now().toString(36)}`, fecha: n.plazoRespuesta, descripcion: `Responder: ${n.asunto || J.ORIGENES[n.origen]}`, cumplido: false }]) : e.plazos }); }); ui.toast('Vinculada.'); } });
        return undefined;
      },
      'plazo-nuevo': (el, e, ctx) => ui.modal({ title: 'Nuevo plazo', size: 'narrow', body: ui.form([{ name: 'fecha', label: 'Vence', type: 'date', required: true }, { name: 'descripcion', label: 'Qué hay que hacer', required: true }]), onSubmit: (f) => { const x = datos.all('expedientes').find((y) => y.id === ctx.sub); datos.update('expedientes', x.id, { plazos: (x.plazos || []).concat([{ id: `plz_${Date.now().toString(36)}`, fecha: f.fecha, descripcion: f.descripcion, cumplido: false }]) }); } }),
      actuacion: (el, e, ctx) => ui.modal({ title: 'Nueva actuación', body: ui.form([{ name: 'fecha', label: 'Fecha', type: 'date', required: true, value: h.hoy() }, { name: 'tipo', label: 'Tipo', type: 'select', options: ['Escrito', 'Cédula', 'Audiencia', 'Pericia', 'Sentencia', 'Apelación', 'Acuerdo', 'Otro'] }, { name: 'detalle', label: 'Detalle', type: 'textarea', span: 2, required: true }]), onSubmit: (f) => { const x = datos.all('expedientes').find((y) => y.id === ctx.sub); datos.update('expedientes', x.id, { actuaciones: (x.actuaciones || []).concat([{ fecha: f.fecha, tipo: f.tipo, detalle: f.detalle, por: datos.usuario.usuario }]) }); } })
    },
    cambios: {
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      cerrados: (el, e, ctx) => { ctx.state.cerrados = el.checked; ctx.render(); },
      'filtro-buzon': (el, e, ctx) => { ctx.state.filtroBuzon = el.value; ctx.render(); },
      plazo: (el, e, ctx) => { const x = datos.all('expedientes').find((y) => y.id === ctx.sub); datos.update('expedientes', x.id, { plazos: x.plazos.map((p) => (p.id === el.dataset.id ? Object.assign({}, p, { cumplido: el.checked }) : p)) }); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };

  /** Aviso legal para el legajo del afiliado, sus credenciales y la vista de la App. */
  SALUD.juridicoUI = {
    /** Estado legal del afiliado: completo si se ven los expedientes; si no, el que manda el servidor (sin detalles). */
    estado(afiliadoId) {
      const db = datos.completa || datos.db;
      if (db.expedientes || db.notificacionesLegales) {
        const e = J.estadoAfiliado(db, afiliadoId, h.hoy());
        return datos.puede('legal') ? e : Object.assign({}, e, { motivo: J.motivoPublico(e), expedientes: [], notificaciones: [] });
      }
      const a = datos.get('afiliados', afiliadoId);
      return a && a.estadoLegal ? Object.assign({ expedientes: [], notificaciones: [] }, a.estadoLegal) : { nivel: 'ninguno', motivo: '', expedientes: [], notificaciones: [] };
    },
    aviso(afiliadoId, { app = false } = {}) {
      if (!J) return '';
      const e = SALUD.juridicoUI.estado(afiliadoId);
      if (e.nivel === 'ninguno') return '';
      if (app) return `<div class="app-banner ${e.nivel === 'bloqueo' ? 'is-error' : ''}">${icon('scale', 'i-sm')} Tu caso está siendo atendido por el área de Legales. Tus trámites se derivan directamente a ese equipo.</div>`;
      const verLegal = datos.puede('legal');
      return `<div class="note mb ${e.nivel === 'bloqueo' ? 'is-magenta' : ''}">${icon(e.nivel === 'bloqueo' ? 'lock' : 'scale', 'i-sm')}<div><strong>${e.nivel === 'bloqueo' ? 'Bloqueo legal' : 'Alerta legal'}:</strong> ${esc(e.motivo)}.${e.nivel === 'bloqueo' ? ' No se puede suspender, dar de baja ni cambiar de plan.' : ''} Cualquier gestión se deriva a Legales.${verLegal && e.expedientes[0] ? ` <a class="link" href="#expedientes-${esc(e.expedientes[0].id)}">Ver expediente</a>` : verLegal ? ' <a class="link" href="#expedientes-buzon">Ver en el buzón</a>' : ''}</div></div>`;
    },
    /** Expedientes vinculados (para el legajo del prestador y del empleado). */
    vinculados(campo, id) {
      const l = (datos.db.expedientes || []).filter((e) => e.partes && e.partes[campo] === id);
      if (!l.length) return '';
      return h.tarjeta({ titulo: 'Expedientes judiciales vinculados', ic: 'scale', flush: true, cuerpo: ui.table({ cols: [{ label: 'Expediente', primary: true, cell: (e) => `${datos.puede('legal') ? `<a class="link" href="#expedientes-${esc(e.id)}">${esc(e.caratula)}</a>` : esc(e.caratula)}<span class="sub-line">${esc(J.TIPOS[e.tipo].nombre)}${e.numero ? ` · ${esc(e.numero)}` : ''}</span>` }, { label: 'Estado', cell: (e) => `${ui.badge(e.estado, e.estado === 'Cerrado' ? 'outline' : 'cyan')} ${medidaBadge(e)}` }, { label: 'Inicio', cell: (e) => h.fecha(e.fechaInicio) }], rows: l }) });
    }
  };
})(window);
