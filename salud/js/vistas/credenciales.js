/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Credenciales digitales
   ---------------------------------------------------------------------------
   Módulo propio: lo ven Dirección y quienes tienen Comercial (Auditoría
   comercial lo tiene oculto). El circuito de altas lo operan Dirección y los
   usuarios con permiso explícito de Credenciales; el resto, en modo lectura.
   #credenciales                 titulares y su grupo, con el indicador de habilitación
   #credenciales-<afiliadoId>    legajo: carrusel, QR, token, tildes de alta/baja, papeles e historial
   #credenciales-altas           altas automáticas por plan (requisitos y 1.ª cuota)
   #credenciales-provisorias     credenciales provisorias de 15 días y suspendidas
   #credenciales-documentacion   papeles recibidos: validar u observar
   #credenciales-bajas           bajas pendientes que vienen del padrón ARCA/SSS
   #credenciales-robot           robot de seguimiento (cola, barrido e historial de envíos)
   #credenciales-padron          Padrón General con la cobertura de cada persona
   #credenciales-renovaciones    pedidos de renovación (validación de datos)
   #credenciales-avisos          avisos de vencimiento (email y WhatsApp)
   #credenciales-validaciones    validaciones de prestadores y tokens
   #credenciales-config          vigencia, avisos, token y QR
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const C = SALUD.credenciales;
  const CA = SALUD.credAlta;
  const esc = h.esc;
  const svc = () => SALUD.credServicio;
  const UI = () => SALUD.credUI;
  const AUI = () => SALUD.credAltaUI;
  const TABS = ['altas', 'provisorias', 'documentacion', 'bajas', 'robot', 'padron', 'renovaciones', 'avisos', 'validaciones', 'config'];

  // Emitir, renovar, tokens y claves: quienes escriben en Comercial y el área operativa de Credenciales
  const puedeOperar = () => (datos.puede('comercial') && datos.rolInfo.escritura && !(datos.rolInfo.lectura || []).includes('comercial')) || SALUD.modelo.operaCredenciales(datos.usuario);
  const badgeEstado = (e) => `<span class="badge cred-badge tono-${(C.ESTADOS[e] || C.ESTADOS.sin_emitir).tono}">${esc(C.etiqueta(e))}</span>`;
  const empresa = () => (datos.config().empresa || {}).nombre || '';
  const fechaHora = (iso) => (iso ? `${h.fecha(iso.slice(0, 10))} ${iso.slice(11, 16)}` : '—');
  const nombreTitular = (a) => (a ? `${a.apellido}, ${a.nombre}` : '—');
  const credPorId = (id) => datos.all('credenciales').find((c) => c.id === id) || null;
  const nombreDeCred = (c) => {
    if (!c) return '—';
    const a = C.titularDe(datos.db, c.afiliadoId);
    const m = a ? C.miembros(a).find((x) => x.miembroId === c.miembroId) : null;
    return m ? m.nombre : '—';
  };
  async function ejecutar(fn, ok) {
    try { const r = await fn(); if (ok) ui.toast(typeof ok === 'function' ? ok(r) : ok); return r; } catch (e) { ui.toast(e.message, 'warn'); return null; }
  }

  /* ---------- Encabezado e indicadores ---------- */
  function kpis(r) {
    const hoy = h.hoy();
    const val = datos.all('validacionesCredencial').filter((v) => String(v.fecha).slice(0, 10) === hoy);
    return `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Credenciales activas', value: h.num(r.activas), hint: `${h.num(r.titulares)} titulares en el padrón`, ic: 'id-card' })}
      ${ui.kpi({ label: 'Por vencer', value: h.num(r.porVencer), hint: `En los próximos ${C.config(datos.db).avisoPrevioDias} días`, ic: 'clock', tone: r.porVencer ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Vencidas', value: h.num(r.vencidas), hint: 'Se reactivan al validar los datos', ic: 'calendar-x', tone: r.vencidas ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Renovaciones pendientes', value: h.num(r.renovacionesPendientes), hint: r.sinEmitir ? `${h.num(r.sinEmitir)} sin emitir` : 'Pedidos desde la App o el portal', ic: 'user-check', tone: r.renovacionesPendientes ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Validaciones hoy', value: h.num(val.length), hint: `${val.filter((v) => v.resultado === 'rechazada').length} rechazadas`, ic: 'scan' })}
    </div>`;
  }
  /** Contadores del circuito de altas (cada uno lleva a su pestaña). */
  function circuito(ra) {
    const item = (href, n, texto, tono) => `<a class="cred-circ${n && tono ? ` tono-${tono}` : ''}" href="${href}"><strong>${h.num(n)}</strong><span>${esc(texto)}</span></a>`;
    // data-mantener: al tocar una tarjeta, la pantalla no vuelve arriba (ver app.js)
    return `<nav class="cred-circuito" aria-label="Circuito de altas" data-mantener="cred-circuito">
      ${item('#credenciales-altas', ra.altasPendientes, 'Altas esperando requisitos', 'ambar')}
      ${item('#credenciales-provisorias', ra.provisorias, `Provisorias (15 días)${ra.provisoriasPorVencer ? ` · ${ra.provisoriasPorVencer} por vencer` : ''}`, 'ambar')}
      ${item('#credenciales-provisorias', ra.suspendidasDoc, 'Suspendidas por documentación', 'rojo')}
      ${item('#credenciales-documentacion', ra.papelesPorValidar, 'Papeles por validar', 'ambar')}
      ${item('#credenciales-bajas', ra.bajasPendientes, 'Bajas del padrón pendientes', 'rojo')}
      ${item('#credenciales-padron', ra.habilitacionesManuales + ra.bajasManuales, `Tildes manuales (${ra.habilitacionesManuales} altas · ${ra.bajasManuales} bajas)`, '')}
    </nav>`;
  }
  function tabs(activa) {
    const pend = datos.all('renovacionesCredencial').filter((r) => r.estado === 'pendiente').length;
    const ra = CA.resumen(datos.db, h.hoy());
    return ui.tabs([
      // «Titulares»: la lista de credenciales por titular (no es la pantalla Afiliados, que es de Dirección y Contabilidad)
      { id: '', label: 'Titulares', href: '#credenciales' },
      { id: 'altas', label: 'Altas por plan', href: '#credenciales-altas', n: ra.altasPendientes || null },
      { id: 'provisorias', label: 'Provisorias', href: '#credenciales-provisorias', n: ra.provisorias + ra.suspendidasDoc || null },
      { id: 'documentacion', label: 'Documentación recibida', href: '#credenciales-documentacion', n: ra.papelesPorValidar || null },
      { id: 'bajas', label: 'Bajas pendientes', href: '#credenciales-bajas', n: ra.bajasPendientes || null },
      { id: 'robot', label: 'Robot de seguimiento automático', href: '#credenciales-robot' },
      { id: 'padron', label: 'Padrón general', href: '#credenciales-padron' },
      { id: 'renovaciones', label: 'Renovaciones', href: '#credenciales-renovaciones', n: pend || null },
      { id: 'avisos', label: 'Avisos de vencimiento', href: '#credenciales-avisos' },
      { id: 'validaciones', label: 'Validaciones y tokens', href: '#credenciales-validaciones' },
      { id: 'config', label: 'Configuración', href: '#credenciales-config' }
    // Diez secciones: la barra baja a una segunda línea en vez de esconder pestañas a la derecha.
    // data-mantener: al cambiar de pestaña, la barra queda en el mismo lugar de la pantalla (ver app.js)
    ], activa).replace('<nav class="tabs"', '<nav class="tabs cred-tabs" data-mantener="cred-tabs"');
  }

  /* ---------- Lista de titulares ---------- */
  function lista(st) {
    const hoy = h.hoy();
    const filtro = st.estado || '';
    const q = st.q || '';
    const todos = C.padron(datos.db, hoy);
    const filas = todos.filter((p) => (!filtro || p.estado === filtro || p.tarjetas.some((t) => t.estado === filtro)) && h.coincide(q, p.afiliado.nombre, p.afiliado.apellido, p.afiliado.numero, p.afiliado.dni, ...p.tarjetas.map((t) => t.nombre)))
      .sort((a, b) => (C.valida(a.estado) ? 1 : 0) - (C.valida(b.estado) ? 1 : 0) || String(a.vencimiento || '9').localeCompare(String(b.vencimiento || '9')));
    const max = st.todos ? filas.length : 120;
    return `<div class="toolbar">
        ${h.buscador(q, 'Buscar titular, integrante, número o DNI…')}
        <select class="select sm" data-change="estado" aria-label="Filtrar por estado"><option value="">Todos los estados</option>${['activa', 'provisoria', 'suspendida_doc', 'baja_manual', 'por_vencer', 'vencida', 'sin_emitir', 'suspendida'].map((e) => `<option value="${e}"${filtro === e ? ' selected' : ''}>${esc(C.etiqueta(e))}</option>`).join('')}</select>
        <span class="grow"></span><span class="muted small">${h.num(filas.length)} ${filas.length === 1 ? 'titular' : 'titulares'}</span>
      </div>
      ${ui.table({
        cols: [
          { label: 'Titular', primary: true, cell: (p) => `<a class="link" href="#credenciales-${esc(p.afiliado.id)}">${esc(nombreTitular(p.afiliado))}</a><span class="sub-line mono">${esc(p.afiliado.numero)}</span>` },
          { label: 'Grupo familiar', cell: (p) => `<span class="cred-mini">${p.tarjetas.map((t) => `<i class="cred-mini-punto tono-${(C.ESTADOS[t.estado] || {}).tono}" title="${esc(`${t.parentesco}: ${t.nombre} · ${C.etiqueta(t.estado)}`)}"></i>`).join('')}</span><span class="sub-line">${p.tarjetas.length} ${p.tarjetas.length === 1 ? 'persona' : 'personas'}</span>` },
          { label: 'Plan', cell: (p) => esc(p.tarjetas[0] ? p.tarjetas[0].plan : '') },
          { label: 'Vence', cell: (p) => (p.vencimiento ? h.fecha(p.vencimiento) : '<span class="muted">—</span>') },
          { label: 'Estado', cell: (p) => `${badgeEstado(p.estado)}${p.sinEmitir && p.estado !== 'sin_emitir' ? `<span class="sub-line">${p.sinEmitir} sin emitir</span>` : ''}` },
          { label: 'Habilitación', cell: (p) => AUI().indicador(p.afiliado) },
          { label: '', cls: 'acciones', cell: (p) => `<a class="btn btn-sm btn-ghost" href="#credenciales-${esc(p.afiliado.id)}">${icon('id-card', 'i-sm')} Ver</a>` }
        ],
        rows: filas.slice(0, max),
        empty: todos.length ? 'No hay titulares con ese filtro.' : 'No hay afiliados activos en el padrón. Las credenciales se emiten para los afiliados en estado «Activo» del módulo Comercial.',
        emptyIcon: 'id-card'
      })}
      ${filas.length > max ? `<p class="mt"><button class="btn btn-sm btn-ghost" data-action="ver-todos">Ver los ${h.num(filas.length)}</button></p>` : ''}`;
  }

  /* ---------- Ficha del grupo familiar ---------- */
  function ficha(st, a) {
    const hoy = h.hoy();
    const tarjetas = C.tarjetas(datos.db, a, hoy);
    const operar = puedeOperar();
    const sinEmitir = a.estado === 'activo' ? tarjetas.filter((t) => t.estado === 'sin_emitir').length : 0;
    const vencidas = tarjetas.filter((t) => ['vencida', 'por_vencer'].includes(t.estado)).length;
    const ids = new Set(C.credencialesDe(datos.db, a.id).map((c) => c.id));
    const vals = datos.all('validacionesCredencial').filter((v) => ids.has(v.credencialId)).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))).slice(0, 12);
    const toks = datos.all('tokensCredencial').filter((t) => ids.has(t.credencialId)).sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn))).slice(0, 12);
    const avs = datos.all('avisosCredencial').filter((x) => x.afiliadoId === a.id).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))).slice(0, 12);
    const sols = datos.all('renovacionesCredencial').filter((x) => x.afiliadoId === a.id).sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn)));
    const pendiente = sols.find((s) => s.estado === 'pendiente');
    return `
      ${h.pagina({
        titulo: nombreTitular(a),
        sub: `<a class="link" href="#credenciales">Credenciales</a> · ${esc(a.numero)} · ${tarjetas.length} ${tarjetas.length === 1 ? 'persona' : 'personas'} en el grupo · afiliado ${esc(a.estado)}`,
        acciones: operar ? `${sinEmitir ? `<button class="btn btn-sm" data-action="emitir-grupo" data-id="${esc(a.id)}">${icon('plus', 'i-sm')} Emitir ${sinEmitir}</button>` : ''}
          ${tarjetas.some((t) => t.credencialId) ? `<button class="btn btn-sm btn-primary" data-action="renovar" data-id="${esc(a.id)}"${pendiente ? ` data-sol="${esc(pendiente.id)}"` : ''}>${icon('user-check', 'i-sm')} Renovar con validación de datos</button>` : ''}` : ''
      })}
      ${SALUD.juridicoUI ? SALUD.juridicoUI.aviso(a.id) : ''}
      ${pendiente ? `<div class="note mb">${icon('user-check', 'i-sm')}<div class="grow">El afiliado envió sus datos actualizados ${pendiente.origen === 'app' ? 'desde la App' : 'desde el portal'} el ${fechaHora(pendiente.creadoEn)}. Revisalos y renová la credencial.</div>${operar ? `<button class="btn btn-sm btn-primary" data-action="renovar" data-id="${esc(a.id)}" data-sol="${esc(pendiente.id)}">Revisar</button>` : ''}</div>` : vencidas && !pendiente ? `<div class="note mb is-magenta">${icon('alert', 'i-sm')}<div>La renovación <strong>no es automática</strong>: hace falta que el afiliado valide y actualice sus datos de contacto y salud (por teléfono, en la oficina, en el portal o desde la App).</div></div>` : ''}
      <div class="cred-ficha">
        <section class="cred-ficha-izq">
          <div id="cred-carrusel"></div>
        </section>
        <section class="pcard cred-ficha-der">
          <div class="pcard-body" id="cred-panel"></div>
        </section>
      </div>
      ${h.tarjeta({ titulo: 'Credenciales del grupo familiar', sub: 'Alta automática por plan, provisorias de 15 días, papeles de cada integrante y el tilde manual de alta y baja.', ic: 'users', cuerpo: AUI().seccionLegajo(a, { attr: 'data-action', historial: 20 }) })}
      ${h.tarjeta({ titulo: 'Vencimiento y versión de cada credencial', ic: 'id-card', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Parentesco', cell: (t) => esc(t.parentesco) },
          { label: 'Nombre', primary: true, cell: (t) => esc(t.nombre) },
          { label: 'N.º de credencial', cell: (t) => `<span class="mono">${esc(t.numero || '—')}</span>` },
          { label: 'Vence', cell: (t) => (t.vencimiento ? h.fecha(t.vencimiento) : '—') },
          { label: 'Versión', cell: (t) => (t.version ? `v${t.version}` : '—') },
          { label: 'Estado', cell: (t) => badgeEstado(t.estado) }
        ],
        rows: tarjetas
      }) })}
      <div class="grid grid-2 mt">
        ${h.tarjeta({ titulo: 'Validaciones de prestadores', ic: 'scan', flush: true, cuerpo: tablaValidaciones(vals, false) })}
        ${h.tarjeta({ titulo: 'Tokens generados', ic: 'lock', flush: true, cuerpo: tablaTokens(toks, false) })}
        ${h.tarjeta({ titulo: 'Avisos enviados', ic: 'send', flush: true, cuerpo: tablaAvisos(avs, false) })}
        ${h.tarjeta({ titulo: 'Renovaciones', ic: 'history', flush: true, cuerpo: tablaRenovaciones(a, sols) })}
      </div>`;
  }
  function panelIntegrante(t) {
    const panel = document.getElementById('cred-panel');
    if (!panel) return;
    const valida = C.valida(t.estado);
    panel.innerHTML = `
      <div class="cred-panel-cab"><div><span class="muted small">${esc(t.parentesco)}</span><h3>${esc(t.nombre)}</h3><span class="mono small">${esc(t.numero || 'Sin emitir')}</span></div>${badgeEstado(t.estado)}</div>
      ${t.credencialId ? `
        <div class="cred-panel-grid">
          <div><h4>${icon('scan', 'i-sm')} QR dinámico</h4><div class="cred-qr-caja" id="cred-qr"></div></div>
          <div><h4>${icon('lock', 'i-sm')} Token numérico</h4><div id="cred-token"></div>
            ${puedeOperar() ? `<p class="small muted mt">¿Perdió el teléfono? <button class="btn btn-xs btn-ghost" data-action="claves" data-cred="${esc(t.credencialId)}">${icon('refresh', 'i-sm')} Renovar claves</button> invalida el QR y los tokens anteriores.</p>` : ''}
          </div>
        </div>` : `<p class="muted">Todavía no tiene credencial emitida.${puedeOperar() ? ' Usá «Emitir» arriba.' : ''}</p>`}`;
    if (!t.credencialId) return;
    UI().qrVivo(document.getElementById('cred-qr'), t.credencialId);
    if (puedeOperar()) UI().token(document.getElementById('cred-token'), t.credencialId, { valida });
    else document.getElementById('cred-token').innerHTML = '<p class="small muted">Los tokens los genera el afiliado desde la App (o Comercial en su nombre).</p>';
  }

  /* ---------- Tablas de historial ---------- */
  function tablaValidaciones(vals, conAfiliado = true) {
    return ui.table({
      cols: [
        { label: 'Fecha', cell: (v) => fechaHora(v.fecha) },
        conAfiliado ? { label: 'Afiliado', primary: true, cell: (v) => `${esc(nombreDeCred(credPorId(v.credencialId)))}<span class="sub-line mono">${esc(v.numero || '')}</span>` } : { label: 'Credencial', cell: (v) => `<span class="mono">${esc(v.numero || '')}</span>` },
        { label: 'Quién validó', cell: (v) => esc(v.prestadorNombre || v.usuario || '—') },
        { label: 'Método', cell: (v) => (v.metodo === 'qr' ? 'QR' : 'Token') },
        { label: 'Resultado', cell: (v) => `${v.resultado === 'aprobada' ? ui.badge('Aprobada', 'cyan') : ui.badge('Rechazada', 'magenta')}<span class="sub-line">${esc(v.motivo || '')}</span>` }
      ],
      rows: vals,
      empty: 'Sin validaciones todavía.',
      emptyIcon: 'scan'
    });
  }
  const ESTADO_TOKEN = { vigente: ['Vigente', 'cyan'], usado: ['Usado', 'outline'], vencido: ['Vencido', 'neutral'], anulado: ['Anulado', 'neutral'] };
  function tablaTokens(toks, conAfiliado = true) {
    return ui.table({
      cols: [
        { label: 'Generado', cell: (t) => fechaHora(t.creadoEn) },
        conAfiliado ? { label: 'Afiliado', primary: true, cell: (t) => `${esc(nombreDeCred(credPorId(t.credencialId)))}<span class="sub-line mono">${esc(t.numero || '')}</span>` } : { label: 'Credencial', cell: (t) => `<span class="mono">${esc(t.numero || '')}</span>` },
        { label: 'Desde', cell: (t) => (t.origen === 'app' ? 'App del afiliado' : `Panel${t.generadoPor ? ` · ${esc(t.generadoPor)}` : ''}`) },
        { label: 'Estado', cell: (t) => { const e = t.estado === 'vigente' && Date.parse(t.venceEn) < Date.now() ? 'vencido' : t.estado; const [l, tono] = ESTADO_TOKEN[e] || [e, 'neutral']; return `${ui.badge(l, tono)}<span class="sub-line">${e === 'usado' ? `${esc(t.usadoPor || '')} · ${fechaHora(t.usadoEn)}` : e === 'vigente' ? `vence ${fechaHora(t.venceEn).slice(-5)}` : esc(t.motivo || '')}</span>`; } }
      ],
      rows: toks,
      empty: 'Sin tokens generados.',
      emptyIcon: 'lock'
    });
  }
  const ESTADO_AVISO = { enviado: ['Enviado', 'cyan'], entregado: ['Entregado', 'cyan'], leido: ['Leído', 'cyan'], simulado: ['Registrado', 'outline'], error: ['Con error', 'magenta'], sin_destino: ['Sin contacto', 'magenta'], pendiente: ['Pendiente', 'neutral'] };
  function tablaAvisos(avs, conAfiliado = true) {
    return ui.table({
      cols: [
        { label: 'Fecha', cell: (a) => fechaHora(a.fecha) },
        conAfiliado ? { label: 'Titular', primary: true, cell: (a) => { const t = C.titularDe(datos.db, a.afiliadoId); return t ? `<a class="link" href="#credenciales-${esc(t.id)}">${esc(nombreTitular(t))}</a>` : '—'; } } : null,
        { label: 'Aviso', cell: (a) => (a.robot ? `${esc(a.etapaNombre || CA.ETAPA_NOMBRE[a.tipo] || a.tipo)}<span class="sub-line">Robot · ${esc(CA.textoPapeles(a.papeles) || 'kit de bienvenida')}</span>` : `${a.tipo === 'vencida' ? 'Credencial vencida' : 'Por vencer'}<span class="sub-line">${(a.credencialIds || []).length} ${(a.credencialIds || []).length === 1 ? 'credencial' : 'credenciales'}</span>`) },
        { label: 'Canal', cell: (a) => `${a.canal === 'whatsapp' ? 'WhatsApp' : 'Email'}<span class="sub-line mono">${esc(a.destino || '—')}</span>` },
        { label: 'Estado', cell: (a) => { const [l, t] = ESTADO_AVISO[a.estado] || [a.estado, 'neutral']; return `${ui.badge(l, t)}<span class="sub-line">${esc(a.detalle || '')}${a.intentos > 1 ? ` · ${a.intentos} intentos` : ''}</span>`; } }
      ].filter(Boolean),
      rows: avs,
      empty: 'Sin avisos enviados.',
      emptyIcon: 'send'
    });
  }
  const ORIGEN = { app: 'App del afiliado', portal: 'Portal de autogestión', panel: 'Panel', telefono: 'Teléfono' };
  function tablaRenovaciones(a, sols) {
    const hechas = C.credencialesDe(datos.db, a.id).flatMap((c) => (c.renovaciones || []).map((r) => Object.assign({ numero: c.numero }, r)));
    const porFecha = new Map();
    hechas.forEach((r) => { const k = `${r.fecha}|${r.por}`; if (!porFecha.has(k)) porFecha.set(k, Object.assign({}, r, { n: 0 })); porFecha.get(k).n += 1; });
    const filas = Array.from(porFecha.values()).map((r) => ({ fecha: r.fecha, texto: `Renovada por ${r.por}${r.medio ? ` · ${r.medio}` : ''}`, detalle: `${r.n} ${r.n === 1 ? 'credencial' : 'credenciales'} · antes vencía ${h.fecha(r.vencimientoAnterior)}`, estado: ui.badge('Renovada', 'cyan') }))
      .concat(sols.filter((s) => s.estado !== 'aprobada').map((s) => ({ fecha: s.creadoEn.slice(0, 10), texto: `Pedido desde ${ORIGEN[s.origen] || s.origen}`, detalle: s.motivoRechazo || '', estado: s.estado === 'pendiente' ? ui.badge('Pendiente', 'magenta') : ui.badge(s.estado === 'rechazada' ? 'Rechazado' : 'Reemplazado', 'outline') })))
      .sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
    return ui.table({ cols: [{ label: 'Fecha', cell: (r) => h.fecha(r.fecha) }, { label: 'Detalle', primary: true, cell: (r) => `${esc(r.texto)}<span class="sub-line">${esc(r.detalle)}</span>` }, { label: 'Estado', cell: (r) => r.estado }], rows: filas, empty: 'Sin renovaciones.', emptyIcon: 'history' });
  }

  /* ---------- Circuito de altas ---------- */
  const opera = () => AUI().opera();
  const linkTitular = (a) => (a ? `<a class="link" href="#credenciales-${esc(a.id)}">${esc(nombreTitular(a))}</a><span class="sub-line mono">${esc(a.numero || '')}</span>` : '—');
  const planDe = (alta) => (SALUD.ventas ? SALUD.ventas.planCorto(CA.fichaDe(datos.db, alta) || { unidad: alta.unidad, modalidad: alta.modalidad }) : alta.modalidad);
  const notaLectura = () => (opera() ? '' : `<div class="note mb">${icon('lock', 'i-sm')}<div>Modo lectura: este circuito lo operan <strong>Dirección y administración</strong> y los usuarios con permiso explícito de <strong>Credenciales</strong> (se da en Configuración › Usuarios).</div></div>`);

  /** Altas automáticas por plan: requisitos de cada titular y la 1.ª cuota de los Génesis. */
  function altas(st) {
    const hoy = h.hoy();
    const d = datos.db;
    const filtro = st.altas || 'pendientes';
    const todas = datos.all('altasCredencial').map((alta) => ({ alta, a: C.titularDe(d, alta.afiliadoId), est: CA.estadoAlta(d, alta, hoy) })).filter((x) => x.a)
      .sort((x, y) => (x.est.activa ? 1 : 0) - (y.est.activa ? 1 : 0) || String(y.alta.activadaEn || y.alta.creadoEn).localeCompare(String(x.alta.activadaEn || x.alta.creadoEn)));
    const filas = todas.filter((x) => (filtro === 'todas' || (filtro === 'pendientes' ? !x.est.activa && x.a.estado === 'activo' : x.est.activa)) && h.coincide(st.q || '', x.a.nombre, x.a.apellido, x.a.numero, x.a.dni, x.alta.fichaNumero));
    const regla = (id, titulo) => `<li><strong>${esc(titulo)}</strong><span>${esc(CA.REGLAS[id].texto)}</span></li>`;
    return `${notaLectura()}
      ${h.tarjeta({ titulo: 'Regla del alta automática según el plan', ic: 'shield', cuerpo: `<p class="small">Cuando se cumple la condición del plan, el titular pasa solo a <strong>Credencial ACTIVA DEFINITIVA</strong> (ya validó su documentación en la Ficha) y cada familiar con papeles pendientes recibe una <strong>provisoria por 15 días corridos</strong>.</p>
        <ul class="cred-reglas">${regla('unico', 'Care Salud · Plan Único, Celius · PMO y MyC · PMO')}${regla('hibrido', 'Care Salud · Génesis Híbrido')}${regla('directo', 'Care Salud · Génesis Directo (prepago)')}</ul>` })}
      <div class="toolbar">
        ${h.buscador(st.q || '', 'Buscar titular, número, DNI o Ficha…')}
        <select class="select sm" data-change="altas-filtro" aria-label="Filtrar altas">${[['pendientes', 'Esperando requisitos'], ['activas', 'Activadas'], ['todas', 'Todas']].map(([v, t]) => `<option value="${v}"${filtro === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <span class="grow"></span><span class="muted small">${h.num(filas.length)} ${filas.length === 1 ? 'alta' : 'altas'}</span>
      </div>
      ${ui.table({
        cols: [
          { label: 'Titular', primary: true, cell: (x) => linkTitular(x.a) },
          { label: 'Plan', cell: (x) => `${esc(planDe(x.alta))}<span class="sub-line">Ficha ${esc(x.alta.fichaNumero || '—')}</span>` },
          { label: 'Requisitos del plan', cell: (x) => AUI().chipsRequisitos(x.est) },
          { label: 'Habilitación', cell: (x) => `${AUI().indicador(x.a)}${x.est.activa ? `<span class="sub-line">Activa desde el ${h.fecha(x.alta.activadaEl || String(x.alta.activadaEn).slice(0, 10))}</span>` : ''}` },
          { label: '', cls: 'acciones', cell: (x) => (opera() && !x.est.activa && x.est.regla.requisitos.includes('cuota') && !x.alta.cuota && x.a.estado === 'activo' && !(x.est.requisitos.find((r) => r.id === 'cuota') || {}).ok ? `<button class="btn btn-sm btn-primary" data-action="cred-cuota" data-af="${esc(x.a.id)}">${icon('coins', 'i-sm')} Confirmar 1.ª cuota</button>` : `<a class="btn btn-sm btn-ghost" href="#credenciales-${esc(x.a.id)}">${icon('id-card', 'i-sm')} Legajo</a>`) }
        ],
        rows: filas,
        empty: filtro === 'pendientes' ? 'No hay altas esperando requisitos.' : 'No hay altas con ese filtro.',
        emptyIcon: 'user-check'
      })}`;
  }

  /** Provisorias de 15 días (con su cuenta regresiva) y suspendidas por documentación vencida. */
  function provisorias(st) {
    const hoy = h.hoy();
    const d = datos.db;
    const filas = [];
    datos.all('altasCredencial').filter((x) => x.activadaEn).forEach((alta) => {
      const a = C.titularDe(d, alta.afiliadoId);
      if (!a) return;
      CA.situacionFamilia(d, a, hoy).filter((s) => s.estado === 'provisoria' || s.estado === 'suspendida_doc').forEach((s) => filas.push({ a, alta, s }));
    });
    const lista = filas.filter((x) => (!st.prov || (st.prov === 'suspendidas' ? x.s.estado === 'suspendida_doc' : x.s.estado === 'provisoria')) && h.coincide(st.q || '', x.s.miembro.nombre, x.s.miembro.dni, x.a.nombre, x.a.apellido, x.a.numero))
      .sort((x, y) => (x.s.estado === 'suspendida_doc' ? -1 : 0) - (y.s.estado === 'suspendida_doc' ? -1 : 0) || ((x.s.provisoria || {}).dias || 0) - ((y.s.provisoria || {}).dias || 0));
    const sim = datos.modo !== 'servidor' && opera();
    return `${notaLectura()}
      <div class="toolbar">
        ${h.buscador(st.q || '', 'Buscar familiar, titular, número o DNI…')}
        <select class="select sm" data-change="prov-filtro" aria-label="Filtrar provisorias"><option value="">Provisorias y suspendidas</option><option value="vigentes"${st.prov === 'vigentes' ? ' selected' : ''}>Provisorias vigentes</option><option value="suspendidas"${st.prov === 'suspendidas' ? ' selected' : ''}>Suspendidas por documentación</option></select>
        <span class="grow"></span>
        ${opera() ? `<button class="btn btn-sm" data-action="cred-barrido">${icon('refresh', 'i-sm')} Ejecutar barrido automático ahora</button>` : ''}
        ${sim ? `<button class="btn btn-sm btn-primary" data-action="cred-simular">${icon('clock', 'i-sm')} Simular paso de días / vencimiento de 15 días</button>` : ''}
      </div>
      ${ui.table({
        cols: [
          { label: 'Familiar', primary: true, cell: (x) => `${esc(x.s.miembro.nombre)}<span class="sub-line">${esc(x.s.miembro.parentesco)}${x.s.miembro.dni ? ` · DNI ${esc(x.s.miembro.dni)}` : ''}</span>` },
          { label: 'Titular', cell: (x) => linkTitular(x.a) },
          { label: 'Credencial', cell: (x) => `${AUI().estadoCredencial(d, x.s.credencial, hoy)}<span class="sub-line">${x.s.provisoria ? `${x.s.estado === 'suspendida_doc' ? 'Venció' : 'Vence'} el ${h.fecha(x.s.provisoria.vence)}` : ''}${x.s.estado === 'suspendida_doc' ? ' · token bloqueado' : ''}</span>` },
          { label: 'Papeles', cell: (x) => AUI().papelesMiembro(x.s, 'data-action', opera()) },
          { label: '', cls: 'acciones', cell: (x) => (opera() ? `<span class="cred-acc"><button class="btn btn-sm" data-action="cred-enlace" data-af="${esc(x.a.id)}">${icon('phone', 'i-sm')} Abrir link del afiliado (vista previa)</button><button class="btn btn-sm btn-ghost" data-action="cred-carga" data-af="${esc(x.a.id)}">${icon('upload', 'i-sm')} Carga manual por operador</button></span>` : `<a class="btn btn-sm btn-ghost" href="#credenciales-${esc(x.a.id)}">Legajo</a>`) }
        ],
        rows: lista,
        empty: filas.length ? 'No hay credenciales con ese filtro.' : 'No hay credenciales provisorias: todos los grupos familiares tienen sus papeles validados.',
        emptyIcon: 'clock'
      })}
      <p class="small muted mt">${icon('info', 'i-sm')} La provisoria sirve 15 días corridos desde la activación del titular. Si para entonces los papeles no están validados, el barrido la suspende sola («Suspendida por documentación vencida») y bloquea el token: no puede usar prestaciones hasta regularizar. Al validar los papeles pasa al instante a Activa definitiva.</p>`;
  }

  /** Papeles recibidos (por el afiliado desde el enlace o por un operador) esperando validación. */
  function documentacion(st) {
    const d = datos.db;
    const pend = datos.all('papelesCredencial').filter((p) => p.estado === 'recibido').sort((x, y) => String(x.recibidoEn).localeCompare(String(y.recibidoEn)));
    const hechos = datos.all('papelesCredencial').filter((p) => ['aprobado', 'observado'].includes(p.estado) && p.origen !== 'ficha').sort((x, y) => String(y.validadoEn || y.observadoEn || '').localeCompare(String(x.validadoEn || x.observadoEn || ''))).slice(0, 40);
    const fila = (p) => { const a = C.titularDe(d, p.afiliadoId); const m = a && C.miembros(a).find((x) => x.miembroId === p.miembroId); return { p, a, m }; };
    const archivos = (p) => CA.vigentes(p).filter((x) => x.docId).map((x, i, arr) => `<button type="button" class="link small" data-action="cred-ver-doc" data-doc="${esc(x.docId)}">${esc(x.cara ? CA.CARAS[x.cara] || x.cara : arr.length > 1 ? `Archivo ${i + 1}` : 'Ver archivo')}</button>`).join(' · ');
    const filas = pend.map(fila).filter((x) => x.a && x.m && h.coincide(st.q || '', x.m.nombre, x.a.nombre, x.a.apellido, x.a.numero));
    return `${notaLectura()}
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar familiar, titular o número…')}<span class="grow"></span><span class="muted small">${h.num(filas.length)} ${filas.length === 1 ? 'papel pendiente de validar' : 'papeles pendientes de validar'}</span></div>
      ${ui.table({
        cols: [
          { label: 'Recibido', cell: (x) => `${fechaHora(x.p.recibidoEn)}<span class="sub-line">${x.p.origen === 'enlace' ? 'Por el afiliado (enlace seguro)' : `Carga manual · ${esc(x.p.recibidoPor || '')}`}</span>` },
          { label: 'Familiar', primary: true, cell: (x) => `${esc(x.m.nombre)}<span class="sub-line">${esc(x.m.parentesco)} de <a class="link" href="#credenciales-${esc(x.a.id)}">${esc(nombreTitular(x.a))}</a></span>` },
          { label: 'Papel', cell: (x) => `${esc((CA.PAPELES[x.p.papel] || {}).nombre || x.p.papel)}<span class="sub-line">${archivos(x.p)}</span>` },
          { label: 'Estado', cell: () => ui.badge('Documentación recibida — Pendiente de validar', 'amber') },
          { label: '', cls: 'acciones', cell: (x) => (opera() ? `<span class="tiny-btns"><button class="btn btn-sm btn-primary" data-action="cred-aprobar" data-papel="${esc(x.p.id)}">${icon('check', 'i-sm')} Aprobar</button><button class="btn btn-sm btn-ghost" data-action="cred-observar" data-papel="${esc(x.p.id)}">Observar</button></span>` : '') }
        ],
        rows: filas,
        empty: 'No hay papeles esperando validación.',
        emptyIcon: 'file-check'
      })}
      <p class="small muted mt">${icon('info', 'i-sm')} Aprobar: si el familiar ya tiene todos sus papeles, su provisoria pasa al instante a Activa definitiva, desaparece la cuenta regresiva y el robot deja de reclamarle. Observar: el papel vuelve a «falta cargar» y el robot le avisa al titular por mail y WhatsApp con el motivo.</p>
      ${hechos.length ? h.tarjeta({ titulo: 'Últimas validaciones', ic: 'history', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Fecha', cell: (p) => fechaHora(p.validadoEn || p.observadoEn) },
          { label: 'Familiar', primary: true, cell: (p) => { const x = fila(p); return x.m ? `${esc(x.m.nombre)}<span class="sub-line">${esc(nombreTitular(x.a))}</span>` : '—'; } },
          { label: 'Papel', cell: (p) => esc((CA.PAPELES[p.papel] || {}).corto || p.papel) },
          { label: 'Resultado', cell: (p) => `${AUI().chipPapel({ estado: p.estado })}<span class="sub-line">${esc(p.estado === 'observado' ? p.observacion || '' : `por ${p.validadoPor || '—'}`)}</span>` }
        ],
        rows: hechos
      }) }) : ''}`;
  }

  /** Bajas del padrón ARCA/SSS (marcadas «Pendiente baja de credencial» en Afiliados). */
  function bajas(st) {
    const d = datos.db;
    const pend = CA.bajasPendientes(d);
    const hechas = datos.all('historialCredencial').filter((x) => x.accion === 'baja_padron').sort((x, y) => String(y.en).localeCompare(String(x.en))).slice(0, 40);
    const vig = (a) => C.credencialesDe(d, a.id).filter((c) => C.valida(C.estadoEfectivo(d, c, h.hoy()))).length;
    // Credenciales del grupo que todavía no tienen su baja ejecutada (la baja del padrón ya las deja sin cobertura)
    const porBaja = (a) => C.credencialesDe(d, a.id).filter((c) => !['baja', 'anulada'].includes(c.estado)).length;
    const credencialesBaja = (a) => {
      const n = vig(a);
      const p = porBaja(a);
      if (n) return `${ui.badge(`${n} ${n === 1 ? 'sigue habilitada' : 'siguen habilitadas'}`, 'magenta')}<span class="sub-line">Quedan bloqueadas al ejecutar la baja</span>`;
      if (p) return `${ui.badge(`${p} ${p === 1 ? 'credencial por dar de baja' : 'credenciales por dar de baja'}`, 'outline')}<span class="sub-line">Ya sin cobertura por la baja del padrón; falta la baja de la credencial y del token</span>`;
      return `${ui.badge('Sin credenciales emitidas', 'outline')}<span class="sub-line">Igual queda registrada en el historial</span>`;
    };
    return `${notaLectura()}
      <p class="small muted mb">${icon('info', 'i-sm')} Las trae el importador de Altas y Bajas (ARCA / SSS) de Afiliados: cada afiliado dado de baja queda marcado «Pendiente baja de credencial». Al ejecutar la baja, las credenciales del grupo pasan a «Baja» y el token se bloquea al instante; queda en el historial con fecha, usuario y motivo.</p>
      ${ui.table({
        cols: [
          { label: 'Titular', primary: true, cell: (a) => linkTitular(a) },
          { label: 'Baja en el padrón', cell: (a) => { const bp = a.bajaPadron || {}; return `${h.fecha(bp.fecha || a.baja)}<span class="sub-line">${esc(bp.motivo || a.motivoBaja || '')}${bp.lote ? ` · lote ${esc(bp.lote)}` : ''}</span>`; } },
          { label: 'Credenciales del grupo', cell: credencialesBaja },
          { label: '', cls: 'acciones', cell: (a) => (opera() ? `<button class="btn btn-sm btn-danger" data-action="cred-ejecutar-baja" data-af="${esc(a.id)}">${icon('lock', 'i-sm')} Ejecutar baja de credencial</button>` : '') }
        ],
        rows: pend,
        empty: 'No hay bajas del padrón pendientes.',
        emptyIcon: 'check-circle'
      })}
      ${h.tarjeta({ titulo: 'Bajas ejecutadas', ic: 'history', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Fecha y hora', cell: (x) => fechaHora(x.en) },
          { label: 'Titular', primary: true, cell: (x) => linkTitular(C.titularDe(d, x.afiliadoId)) },
          { label: 'Detalle', cell: (x) => esc(x.detalle || '') },
          { label: 'Usuario', cell: (x) => esc(x.por || '—') },
          { label: 'Motivo', cell: (x) => esc(x.motivo || '—') }
        ],
        rows: hechas,
        empty: 'Todavía no se ejecutó ninguna baja.',
        emptyIcon: 'history'
      }) })}`;
  }

  /** Robot de seguimiento automático: secuencia, último barrido, cola automática e historial de envíos. */
  function robot(st) {
    const hoy = h.hoy();
    const d = datos.db;
    const cola = CA.colaRobot(d, hoy);
    const ult = (d.meta || {}).barridoCredenciales || null;
    const envios = datos.all('avisosCredencial').filter((x) => x.robot).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
    const ESTADO_ETAPA = { enviada: ['is-ok', '✓'], omitida: ['is-omitida', '–'], pendiente: ['is-hoy', '!'], programada: ['', '○'] };
    const sim = datos.modo !== 'servidor' && opera();
    return `${notaLectura()}
      <div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Cómo trabaja el robot', ic: 'sparkles', cuerpo: `<p class="small">Todos los días (al arrancar el servidor y cada hora) revisa las altas nuevas y las provisorias vigentes, detecta qué papel le falta a cada integrante y manda <strong>por mail y por WhatsApp</strong>, al titular:</p>
          <ol class="cred-secuencia">
            <li><strong>Día 1</strong> · Kit de bienvenida: credencial del titular, provisorias de la familia, lista exacta de papeles faltantes y enlace seguro de carga.</li>
            <li><strong>Día 7</strong> · Recordatorio de los papeles pendientes (quedan 8 días).</li>
            <li><strong>Día 12</strong> · Alerta urgente (quedan 3 días para la suspensión).</li>
            <li><strong>Día 15</strong> · Aviso de suspensión de la provisoria, con el enlace para reactivarla apenas carguen los papeles.</li>
          </ol>
          <p class="small muted">Si una familia ya cargó todo y solo espera la validación, no la molesta. Cada mensaje lleva un enlace nuevo (sin usuario ni clave; entra con el DNI del titular).</p>` })}
        ${h.tarjeta({ titulo: 'Último barrido', ic: 'refresh', cuerpo: `${ult ? `<p class="small"><strong>${fechaHora(ult.fecha)}</strong> · ${ult.motivo === 'manual' ? `a mano${ult.por ? ` por ${esc(ult.por)}` : ''}` : 'automático'}</p>
            <ul class="mini-list"><li><span>Altas activadas</span><strong>${h.num(ult.activadas || 0)}</strong></li><li><span>Provisorias suspendidas</span><strong>${h.num(ult.suspendidas || 0)}</strong></li><li><span>Avisos programados</span><strong>${h.num(ult.avisos || 0)}</strong></li>${ult.errores ? `<li><span>Con error</span><strong>${h.num(ult.errores)}</strong></li>` : ''}</ul>` : '<p class="small muted">Todavía no corrió ningún barrido.</p>'}
          <div class="row mt cred-barrido-btns">${opera() ? `<button class="btn btn-sm btn-primary" data-action="cred-barrido">${icon('refresh', 'i-sm')} Ejecutar barrido automático ahora</button>` : ''}${sim ? `<button class="btn btn-sm" data-action="cred-simular">${icon('clock', 'i-sm')} Simular paso de días / vencimiento de 15 días</button>` : ''}</div>
          ${datos.modo !== 'servidor' ? '<p class="small muted mt">En el sistema real el robot hace este barrido solo, al arrancar y cada hora. En el simulador no hay servidor: lo disparás con «Ejecutar barrido automático ahora» (o adelantando los días), y los avisos se registran con su texto real, pero no se envían.</p>' : ''}` })}
      </div>
      ${h.tarjeta({ titulo: 'Cola automática', sub: 'Familias con papeles pendientes: día del circuito, avisos enviados y próximo aviso.', ic: 'clock', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Titular', primary: true, cell: (x) => linkTitular(x.afiliado) },
          // Mismo día que las etapas del robot (día 7: quedan 8; día 12: quedan 3; día 15: suspensión)
          { label: 'Circuito', cell: (x) => `${x.dia <= 15 ? `Día ${Math.max(1, x.dia)} de 15` : 'Plazo de 15 días cumplido'}<span class="sub-line">${x.quedan ? `Suspende el ${h.fecha(x.vence)} (quedan ${x.quedan})` : `Venció el ${h.fecha(x.vence)}`}</span>` },
          { label: 'Papeles que reclama', cell: (x) => `<ul class="cred-cola-papeles">${x.pendientes.map((s) => `<li><strong>${esc(s.miembro.nombre.split(' ')[0])}</strong>: ${esc(s.faltan.map((p) => p.corto).join(', ') || 'en validación')}${s.enValidacion.length && s.faltan.length ? ` <span class="muted">(en validación: ${esc(s.enValidacion.map((p) => p.corto).join(', '))})</span>` : ''}</li>`).join('')}</ul>` },
          { label: 'Avisos', cell: (x) => `<span class="cred-etapas">${x.etapas.map((e) => { const [cls, ic] = ESTADO_ETAPA[e.estado] || ['', '○']; return `<span class="${cls}" title="${esc(`${e.nombre}: ${e.estado === 'enviada' ? `enviado ${fechaHora(e.enviadaEn)}` : e.estado === 'omitida' ? 'no hizo falta' : e.estado === 'pendiente' ? 'sale en el próximo barrido' : `programado para el ${h.fecha(e.fecha)}`}`)}">${ic} ${esc(e.corto)}</span>`; }).join('')}</span>` },
          { label: 'Próximo', cell: (x) => (x.proxima ? `${esc(x.proxima.corto)}<span class="sub-line">${x.proxima.estado === 'pendiente' ? 'en el próximo barrido' : h.fecha(x.proxima.fecha)}</span>` : '<span class="muted">—</span>') }
        ],
        rows: cola,
        empty: 'No hay familias con papeles pendientes.',
        emptyIcon: 'check-circle'
      }) })}
      ${h.tarjeta({ titulo: 'Historial de envíos', ic: 'send', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Fecha', cell: (a) => fechaHora(a.fecha) },
          { label: 'Destinatario', primary: true, cell: (a) => { const t = C.titularDe(d, a.afiliadoId); return `${t ? `<a class="link" href="#credenciales-${esc(t.id)}">${esc(nombreTitular(t))}</a>` : '—'}<span class="sub-line mono">${esc(a.destino || 'sin contacto')}</span>`; } },
          { label: 'Canal', cell: (a) => (a.canal === 'whatsapp' ? 'WhatsApp' : 'Mail') },
          { label: 'Aviso', cell: (a) => `${esc(a.etapaNombre || CA.ETAPA_NOMBRE[a.tipo] || a.tipo)}<span class="sub-line">${esc(a.asunto || '')}</span>` },
          { label: 'Papeles reclamados', cell: (a) => esc(CA.textoPapeles(a.papeles) || (a.tipo === 'bienvenida' ? 'Ninguno: grupo sin papeles pendientes' : '—')) },
          { label: 'Estado', cell: (a) => { const [l, t] = ESTADO_AVISO[a.estado] || [a.estado, 'neutral']; return `${ui.badge(l, t)}<span class="sub-line">${esc(a.detalle || '')}</span>`; } }
        ],
        rows: envios.slice(0, 200),
        empty: 'El robot todavía no mandó avisos.',
        emptyIcon: 'send'
      }) })}`;
  }

  /* ---------- Renovaciones pendientes ---------- */
  function renovaciones() {
    const sols = datos.all('renovacionesCredencial').slice().sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn)));
    const pend = sols.filter((s) => s.estado === 'pendiente');
    const operar = puedeOperar();
    const cambio = (actual, nuevo) => String(actual || '').trim() !== String(nuevo || '').trim();
    const tarjetaSol = (s) => {
      const a = C.titularDe(datos.db, s.afiliadoId);
      if (!a) return '';
      const miembros = C.miembros(a);
      const filas = C.CAMPOS_CONTACTO.map((k) => [k, a[k], s.contacto[k]]).filter(([, , n]) => n != null);
      const salud = Object.entries(s.salud || {}).map(([id, d]) => ({ m: miembros.find((x) => x.miembroId === id), d })).filter((x) => x.m);
      return `<article class="pcard cred-sol">
        <header class="pcard-head"><div><h2 class="pcard-title">${icon('user-check', 'i-sm')} <a class="link" href="#credenciales-${esc(a.id)}">${esc(nombreTitular(a))}</a></h2><p class="pcard-sub">${esc(a.numero)} · desde ${esc(ORIGEN[s.origen] || s.origen)} · ${fechaHora(s.creadoEn)}${s.declaracion ? ' · declaró que los datos son correctos' : ''}</p></div>
          ${operar ? `<div class="pcard-actions"><button class="btn btn-sm btn-ghost" data-action="rechazar" data-sol="${esc(s.id)}">Rechazar</button><button class="btn btn-sm btn-primary" data-action="renovar" data-id="${esc(a.id)}" data-sol="${esc(s.id)}">${icon('check', 'i-sm')} Revisar y renovar</button></div>` : ''}</header>
        <div class="pcard-body">
          <table class="tbl cred-dif"><thead><tr><th>Dato</th><th>En el padrón</th><th>Informa el afiliado</th></tr></thead><tbody>
            ${filas.map(([k, viejo, nuevo]) => `<tr class="${cambio(viejo, nuevo) ? 'is-cambio' : ''}"><td>${esc({ telefono: 'Teléfono', email: 'Email', domicilio: 'Domicilio', localidad: 'Localidad' }[k])}</td><td>${esc(viejo || '—')}</td><td>${esc(nuevo || '—')}${cambio(viejo, nuevo) ? ` ${ui.badge('Cambia', 'cyan')}` : ''}</td></tr>`).join('')}
          </tbody></table>
          ${salud.length ? `<h4 class="ficha-title mt">${icon('heart', 'i-sm')} Declaración de salud</h4><ul class="cred-salud">${salud.map(({ m, d }) => `<li><strong>${esc(m.nombre)}</strong> <span class="muted small">${esc(m.parentesco)}</span><br><span class="small">${[d.condiciones && `Condiciones: ${d.condiciones}`, d.medicacion && `Medicación: ${d.medicacion}`, d.alergias && `Alergias: ${d.alergias}`].filter(Boolean).map(esc).join(' · ') || 'Sin novedades declaradas'}</span></li>`).join('')}</ul>` : ''}
        </div></article>`;
    };
    return `${pend.length ? pend.map(tarjetaSol).join('') : ui.empty('No hay pedidos de renovación pendientes.', 'user-check')}
      <p class="muted small mt">${icon('info', 'i-sm')} Cuando una credencial vence, no se renueva sola: el afiliado tiene que validar y actualizar sus datos. Los pedidos llegan desde la App o el portal; también se puede renovar desde la ficha del afiliado después de validar los datos por teléfono o en la oficina.</p>
      ${sols.some((s) => s.estado !== 'pendiente') ? h.tarjeta({ titulo: 'Historial de pedidos', ic: 'history', flush: true, cuerpo: ui.table({
        cols: [
          { label: 'Fecha', cell: (s) => fechaHora(s.creadoEn) },
          { label: 'Titular', primary: true, cell: (s) => { const a = C.titularDe(datos.db, s.afiliadoId); return a ? `<a class="link" href="#credenciales-${esc(a.id)}">${esc(nombreTitular(a))}</a>` : '—'; } },
          { label: 'Origen', cell: (s) => esc(ORIGEN[s.origen] || s.origen) },
          { label: 'Resultado', cell: (s) => `${s.estado === 'aprobada' ? ui.badge('Aprobado', 'cyan') : ui.badge(s.estado === 'rechazada' ? 'Rechazado' : 'Reemplazado', 'outline')}<span class="sub-line">${esc(s.motivoRechazo || (s.revisadoPor ? `por ${s.revisadoPor}` : ''))}</span>` }
        ],
        rows: sols.filter((s) => s.estado !== 'pendiente').slice(0, 30)
      }) }) : ''}`;
  }

  /* ---------- Avisos de vencimiento ---------- */
  function avisos(st) {
    // Los del robot de altas tienen su pestaña («Robot de seguimiento automático»)
    const avs = datos.all('avisosCredencial').filter((x) => !x.robot).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
    const e = st.servicio;
    const ult = e && e.ultimaRevision;
    const canal = (nombre, x) => `<div class="cred-canal ${x && x.configurado ? 'is-ok' : ''}">${icon(nombre === 'Email' ? 'mail' : 'phone', 'i-sm')}<div><strong>${nombre}</strong><span class="small muted">${esc(x ? x.detalle : 'Consultando…')}</span></div>${x ? ui.badge(x.configurado ? 'Configurado' : 'Sin configurar', x.configurado ? 'cyan' : 'outline') : ''}</div>`;
    return `<div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Revisión automática', ic: 'clock', cuerpo: `<p class="small">El sistema revisa los vencimientos <strong>al arrancar y cada hora</strong>. Marca como vencidas las credenciales cuya fecha pasó, anula sus tokens y envía un aviso por familia, por email y por WhatsApp, una sola vez. Si un envío falla, lo reintenta hasta 3 veces. Además avisa ${C.config(datos.db).avisoPrevioDias} días antes del vencimiento.</p>
          <p class="small mt">${ult ? `Última revisión: <strong>${fechaHora(ult.fecha)}</strong> · ${ult.vencidas} vencidas · ${ult.avisos} avisos${ult.errores ? ` · ${ult.errores} con error` : ''}` : 'Todavía no se corrió la revisión.'}</p>
          ${puedeOperar() ? `<button class="btn btn-sm btn-primary mt" data-action="revisar">${icon('refresh', 'i-sm')} Revisar vencimientos ahora</button>` : ''}` })}
        ${h.tarjeta({ titulo: 'Canales de aviso', ic: 'send', cuerpo: `${canal('Email', e && e.email)}${canal('WhatsApp', e && e.whatsapp)}<p class="small muted mt">${e && e.demo ? 'En la demostración los avisos se registran pero no se envían.' : 'WhatsApp usa plantillas aprobadas en Meta: «credencial_vencida» y «credencial_por_vencer». Ver la documentación técnica.'}</p>` })}
      </div>
      ${h.tarjeta({ titulo: 'Avisos enviados', ic: 'send', flush: true, cuerpo: tablaAvisos(avs.slice(0, 200)) })}`;
  }

  /* ---------- Validaciones y tokens ---------- */
  function validaciones() {
    const vals = datos.all('validacionesCredencial').slice().sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
    const toks = datos.all('tokensCredencial').slice().sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn)));
    return `<div class="toolbar"><span class="muted small">Cada validación queda registrada: quién la hizo, con qué método y el resultado. Los tokens se guardan cifrados (nunca el número en claro).</span><span class="grow"></span>${datos.puede('prestacional') || datos.puede('comercial') ? `<a class="btn btn-sm" href="#validador">${icon('scan', 'i-sm')} Validar una credencial</a>` : ''}</div>
      ${h.tarjeta({ titulo: 'Validaciones de prestadores', ic: 'scan', flush: true, cuerpo: tablaValidaciones(vals.slice(0, 150)) })}
      ${h.tarjeta({ titulo: 'Tokens generados', ic: 'lock', flush: true, cuerpo: tablaTokens(toks.slice(0, 150)) })}`;
  }

  /* ---------- Configuración ---------- */
  function config() {
    const c = C.config(datos.db);
    const edita = !!datos.rolInfo.configuracion;
    const dis = edita ? '' : ' disabled';
    return h.tarjeta({ titulo: 'Reglas de las credenciales', ic: 'sliders', cuerpo: `
      <form class="form-grid" id="cred-config">
        <div class="field"><label for="cc-vig">Vigencia (meses)</label><input class="input" id="cc-vig" name="vigenciaMeses" type="number" min="1" max="60" value="${c.vigenciaMeses}"${dis}><span class="hint">Al emitir o renovar.</span></div>
        <div class="field"><label for="cc-aviso">Aviso previo (días)</label><input class="input" id="cc-aviso" name="avisoPrevioDias" type="number" min="0" max="90" value="${c.avisoPrevioDias}"${dis}><span class="hint">0 = solo avisar al vencer.</span></div>
        <div class="field"><label for="cc-tok">Validez del token (minutos)</label><input class="input" id="cc-tok" name="tokenMinutos" type="number" min="1" max="15" value="${c.tokenMinutos}"${dis}><span class="hint">Recomendado: 3 a 5.</span></div>
        <div class="field"><label for="cc-qr">El QR cambia cada (segundos)</label><input class="input" id="cc-qr" name="qrSegundos" type="number" min="15" max="120" step="15" value="${c.qrSegundos}"${dis}><span class="hint">Recomendado: 30 (estándar TOTP).</span></div>
        <div class="field"><label class="check"><input type="checkbox" name="email"${c.canales.email ? ' checked' : ''}${dis}><span>Avisar por email</span></label></div>
        <div class="field"><label class="check"><input type="checkbox" name="whatsapp"${c.canales.whatsapp ? ' checked' : ''}${dis}><span>Avisar por WhatsApp</span></label></div>
        <div class="field span-2"><label for="cc-portal">Portal de autogestión (dirección que figura en los avisos)</label><input class="input" id="cc-portal" name="portal" value="${esc(c.portal || '')}" placeholder="https://autogestion.miempresa.com.ar"${dis}></div>
      </form>
      ${edita ? `<button class="btn btn-sm btn-primary mt" data-action="guardar-config">${icon('check', 'i-sm')} Guardar</button>` : '<p class="small muted mt">Solo Dirección cambia estas reglas.</p>'}` });
  }

  /* ---------- Renovación con validación de datos ---------- */
  function formRenovar(afiliadoId, solicitudId) {
    const a = C.titularDe(datos.db, afiliadoId);
    if (!a) return;
    const s = solicitudId ? datos.all('renovacionesCredencial').find((x) => x.id === solicitudId) : null;
    const contacto = Object.assign({}, ...C.CAMPOS_CONTACTO.map((k) => ({ [k]: s && s.contacto[k] != null ? s.contacto[k] : a[k] || '' })));
    const miembros = C.miembros(a);
    const saludDe = (m) => (s && s.salud && s.salud[m.miembroId]) || (m.datos && m.datos.salud) || {};
    ui.modal({
      title: `Renovar credenciales · ${nombreTitular(a)}`,
      sub: 'La credencial se reactiva solo después de validar con el afiliado sus datos de contacto y de salud. Se renuevan todas las del grupo familiar con una versión nueva (el QR anterior deja de servir).',
      size: 'wide',
      submitLabel: 'Renovar credenciales',
      body: `${ui.form([
        { type: 'section', label: 'Datos de contacto' },
        { name: 'telefono', label: 'Teléfono / WhatsApp', required: true, value: contacto.telefono },
        { name: 'email', label: 'Email', type: 'email', value: contacto.email },
        { name: 'domicilio', label: 'Domicilio', value: contacto.domicilio },
        { name: 'localidad', label: 'Localidad', value: contacto.localidad }
      ])}
        <div class="form-section">Declaración de salud del grupo familiar</div>
        <div class="cred-salud-form">${miembros.map((m) => { const d = saludDe(m); return `<fieldset data-miembro="${esc(m.miembroId)}"><legend>${esc(m.nombre)} <span class="muted small">${esc(m.parentesco)}</span></legend>
          <label>Condiciones o enfermedades<input class="input" data-k="condiciones" value="${esc(d.condiciones || '')}" placeholder="Ninguna"></label>
          <label>Medicación habitual<input class="input" data-k="medicacion" value="${esc(d.medicacion || '')}" placeholder="Ninguna"></label>
          <label>Alergias<input class="input" data-k="alergias" value="${esc(d.alergias || '')}" placeholder="Ninguna"></label></fieldset>`; }).join('')}</div>
        ${ui.form([
          { type: 'section', label: 'Validación' },
          { name: 'medio', label: 'Cómo se validaron los datos', type: 'select', required: true, value: s ? (s.origen === 'app' ? 'App del afiliado' : 'Portal de autogestión') : '', placeholder: 'Elegí una opción', options: ['Llamada telefónica', 'Atención en la oficina', 'Portal de autogestión', 'App del afiliado', 'WhatsApp'] },
          { name: 'validado', label: 'Confirmo que validé la identidad del titular y estos datos con él o ella', type: 'checkbox', span: 2 }
        ])}`,
      onSubmit(v, form) {
        if (!v.validado) { ui.toast('Para renovar tenés que confirmar que validaste los datos.', 'warn'); return false; }
        const salud = {};
        form.querySelectorAll('fieldset[data-miembro]').forEach((fs) => { const o = {}; fs.querySelectorAll('[data-k]').forEach((i) => { o[i.dataset.k] = i.value.trim(); }); salud[fs.dataset.miembro] = o; });
        ejecutar(() => svc().renovar(afiliadoId, { validado: true, medio: v.medio, contacto: { telefono: v.telefono, email: v.email, domicilio: v.domicilio, localidad: v.localidad }, salud }, solicitudId), (r) => `Credenciales renovadas: vencen el ${h.fecha(r.vencimiento)}.`);
        return undefined;
      }
    });
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.credenciales = {
    titulo: 'Credenciales digitales',
    modulo: 'comercial',
    /** Módulo propio: oculto para Auditoría comercial (y para los brokers). */
    accesible: () => SALUD.modelo.veCredenciales(datos.rol),
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      const r = C.resumen(datos.db, h.hoy());
      const operar = puedeOperar();
      const a = sub && !TABS.includes(sub) ? C.titularDe(datos.db, sub) : null;
      if (a) return ficha(st, a);
      if (sub && !TABS.includes(sub)) return `${h.pagina({ titulo: 'Credenciales digitales' })}${ui.empty('No se encontró ese afiliado.', 'id-card')}`;
      return `
        ${h.pagina({ titulo: 'Credenciales digitales', sub: 'Credenciales de los afiliados y su grupo familiar: alta automática según el plan, provisorias de 15 días para la familia, robot de avisos por mail y WhatsApp, enlace seguro de carga de papeles, QR dinámico, token de seguridad y renovación por validación de datos. Lo que queda habilitado se refleja en el Padrón General.',
          acciones: `${operar && r.sinEmitir ? `<button class="btn btn-sm" data-action="emitir">${icon('plus', 'i-sm')} Emitir ${h.num(r.sinEmitir)} pendientes</button>` : ''}<a class="btn btn-sm" href="#appafiliado">${icon('phone', 'i-sm')} Ver como la App</a>` })}
        ${h.avisoDemo()}
        ${kpis(r)}
        ${circuito(CA.resumen(datos.db, h.hoy()))}
        ${tabs(sub)}
        <div class="mt cred-panel">${sub === 'altas' ? altas(st)
          : sub === 'provisorias' ? provisorias(st)
          : sub === 'documentacion' ? documentacion(st)
          : sub === 'bajas' ? bajas(st)
          : sub === 'robot' ? robot(st)
          : sub === 'padron' ? AUI().padron(CA.padronGeneral(datos.db, h.hoy()), st, { enlace: true })
          : sub === 'renovaciones' ? renovaciones() : sub === 'avisos' ? avisos(st) : sub === 'validaciones' ? validaciones() : sub === 'config' ? config() : lista(st)}</div>`;
    },
    montar(ctx) {
      const sub = ctx.sub || '';
      const st = ctx.state;
      if (sub === 'avisos' && !st.servicioPedido) {
        st.servicioPedido = true;
        svc().estado().then((e) => { st.servicio = e; ctx.render(); }).catch(() => {});
      }
      const a = sub && !TABS.includes(sub) ? C.titularDe(datos.db, sub) : null;
      if (!a) return;
      const el = document.getElementById('cred-carrusel');
      const tarjetas = C.tarjetas(datos.db, a, h.hoy());
      st.sel = st.sel || {};
      UI().carrusel(el, tarjetas, { empresa: empresa(), inicio: st.sel[a.id] || 0, onCambio: (i, t) => { st.sel[a.id] = i; panelIntegrante(t); } });
    },
    acciones: Object.assign({
      'ver-todos': (el, e, ctx) => { ctx.state.todos = true; ctx.render(); },
      'padron-todos': (el, e, ctx) => { ctx.state.todos = true; ctx.render(); },
      'cred-ejecutar-baja': (el) => {
        const a = C.titularDe(datos.db, el.dataset.af);
        if (!a) return;
        const bp = a.bajaPadron || {};
        ui.modal({
          title: `Ejecutar la baja de credencial · ${nombreTitular(a)}`,
          sub: 'Las credenciales del titular y de su grupo pasan a «Baja» y el token se bloquea al instante. Queda en el historial del legajo con tu usuario, la fecha, la hora y el motivo.',
          size: 'narrow',
          submitLabel: 'Ejecutar baja',
          danger: true,
          body: ui.form([{ name: 'motivo', label: 'Motivo', required: true, value: bp.motivo || a.motivoBaja || 'Baja en el padrón ARCA/SSS' }]),
          onSubmit: (v) => { AUI().correr(() => svc().ejecutarBaja(a.id, v.motivo), (x) => `Baja ejecutada: ${x.cantidad} ${x.cantidad === 1 ? 'credencial bloqueada' : 'credenciales bloqueadas'}.`); }
        });
      },
      emitir: () => ejecutar(() => svc().emitir(null), (r) => `${h.num(r.emitidas)} credenciales emitidas.`),
      'emitir-grupo': (el) => ejecutar(() => svc().emitir([el.dataset.id]), (r) => `${h.num(r.emitidas)} credenciales emitidas.`),
      renovar: (el) => formRenovar(el.dataset.id, el.dataset.sol || null),
      rechazar: (el) => ui.modal({
        title: 'Rechazar el pedido de renovación',
        size: 'narrow',
        submitLabel: 'Rechazar',
        danger: true,
        body: ui.form([{ name: 'motivo', label: 'Motivo (se le informa al afiliado en la App)', type: 'textarea', required: true, placeholder: 'Ej.: el teléfono no corresponde al titular; comunicate con nosotros.' }]),
        onSubmit: (v) => { ejecutar(() => svc().rechazar(el.dataset.sol, v.motivo), 'Pedido rechazado.'); }
      }),
      claves: async (el) => {
        const ok = await ui.confirm({ title: 'Renovar claves de seguridad', message: 'El QR y los tokens que tenga el teléfono actual dejan de servir. Usalo si el afiliado perdió el teléfono o se lo robaron. La credencial sigue vigente.', confirmLabel: 'Renovar claves' });
        if (ok) ejecutar(() => svc().renovarClaves(el.dataset.cred), 'Claves renovadas: el QR anterior ya no sirve.');
      },
      revisar: (el, e, ctx) => ejecutar(() => svc().revisar(), (r) => { ctx.state.servicioPedido = false; return `Revisión hecha: ${r.vencidas} vencidas · ${r.avisos} avisos.`; }),
      'guardar-config': () => {
        const f = document.getElementById('cred-config');
        const n = (k, min, max) => Math.min(max, Math.max(min, Number(f.querySelector(`[name=${k}]`).value) || min));
        datos.setConfig({ credenciales: { vigenciaMeses: n('vigenciaMeses', 1, 60), avisoPrevioDias: n('avisoPrevioDias', 0, 90), tokenMinutos: n('tokenMinutos', 1, 15), qrSegundos: n('qrSegundos', 15, 120), canales: { email: f.querySelector('[name=email]').checked, whatsapp: f.querySelector('[name=whatsapp]').checked }, portal: f.querySelector('[name=portal]').value.trim() } });
        ui.toast('Reglas de las credenciales guardadas.');
      }
    }, SALUD.credAltaUI ? SALUD.credAltaUI.acciones() : {}),
    cambios: {
      estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); },
      'padron-cob': (el, e, ctx) => { ctx.state.cob = el.value; ctx.state.todos = false; ctx.render(); },
      'altas-filtro': (el, e, ctx) => { ctx.state.altas = el.value; ctx.render(); },
      'prov-filtro': (el, e, ctx) => { ctx.state.prov = el.value; ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };

  void util;
})(window);
