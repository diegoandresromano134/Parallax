/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Credenciales digitales
   ---------------------------------------------------------------------------
   #credenciales                 padrón de titulares activos y su grupo familiar
   #credenciales-<afiliadoId>    carrusel del grupo, QR, token, historial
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
  const esc = h.esc;
  const svc = () => SALUD.credServicio;
  const UI = () => SALUD.credUI;
  const TABS = ['renovaciones', 'avisos', 'validaciones', 'config'];

  const puedeOperar = () => datos.puede('comercial') && datos.rolInfo.escritura && !(datos.rolInfo.lectura || []).includes('comercial');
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
  function tabs(activa) {
    const pend = datos.all('renovacionesCredencial').filter((r) => r.estado === 'pendiente').length;
    return ui.tabs([
      { id: '', label: 'Afiliados', href: '#credenciales' },
      { id: 'renovaciones', label: 'Renovaciones', href: '#credenciales-renovaciones', n: pend || null },
      { id: 'avisos', label: 'Avisos de vencimiento', href: '#credenciales-avisos' },
      { id: 'validaciones', label: 'Validaciones y tokens', href: '#credenciales-validaciones' },
      { id: 'config', label: 'Configuración', href: '#credenciales-config' }
    ], activa);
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
        <select class="select sm" data-change="estado" aria-label="Filtrar por estado"><option value="">Todos los estados</option>${['activa', 'por_vencer', 'vencida', 'sin_emitir', 'suspendida'].map((e) => `<option value="${e}"${filtro === e ? ' selected' : ''}>${esc(C.etiqueta(e))}</option>`).join('')}</select>
        <span class="grow"></span><span class="muted small">${h.num(filas.length)} ${filas.length === 1 ? 'titular' : 'titulares'}</span>
      </div>
      ${ui.table({
        cols: [
          { label: 'Titular', primary: true, cell: (p) => `<a class="link" href="#credenciales-${esc(p.afiliado.id)}">${esc(nombreTitular(p.afiliado))}</a><span class="sub-line mono">${esc(p.afiliado.numero)}</span>` },
          { label: 'Grupo familiar', cell: (p) => `<span class="cred-mini">${p.tarjetas.map((t) => `<i class="cred-mini-punto tono-${(C.ESTADOS[t.estado] || {}).tono}" title="${esc(`${t.parentesco}: ${t.nombre} · ${C.etiqueta(t.estado)}`)}"></i>`).join('')}</span><span class="sub-line">${p.tarjetas.length} ${p.tarjetas.length === 1 ? 'persona' : 'personas'}</span>` },
          { label: 'Plan', cell: (p) => esc(p.tarjetas[0] ? p.tarjetas[0].plan : '') },
          { label: 'Vence', cell: (p) => (p.vencimiento ? h.fecha(p.vencimiento) : '<span class="muted">—</span>') },
          { label: 'Estado', cell: (p) => `${badgeEstado(p.estado)}${p.sinEmitir && p.estado !== 'sin_emitir' ? `<span class="sub-line">${p.sinEmitir} sin emitir</span>` : ''}` },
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
      ${h.tarjeta({ titulo: 'Integrantes', ic: 'users', flush: true, cuerpo: ui.table({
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
        { label: 'Aviso', cell: (a) => `${a.tipo === 'vencida' ? 'Credencial vencida' : 'Por vencer'}<span class="sub-line">${(a.credencialIds || []).length} ${(a.credencialIds || []).length === 1 ? 'credencial' : 'credenciales'}</span>` },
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
    const avs = datos.all('avisosCredencial').slice().sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)));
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
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      const r = C.resumen(datos.db, h.hoy());
      const operar = puedeOperar();
      const a = sub && !TABS.includes(sub) ? C.titularDe(datos.db, sub) : null;
      if (a) return ficha(st, a);
      if (sub && !TABS.includes(sub)) return `${h.pagina({ titulo: 'Credenciales digitales' })}${ui.empty('No se encontró ese afiliado.', 'id-card')}`;
      return `
        ${h.pagina({ titulo: 'Credenciales digitales', sub: 'Credenciales de los afiliados activos y su grupo familiar, con QR dinámico, token de seguridad, aviso de vencimiento y renovación por validación de datos. La App del afiliado las consume por la API.',
          acciones: `${operar && r.sinEmitir ? `<button class="btn btn-sm" data-action="emitir">${icon('plus', 'i-sm')} Emitir ${h.num(r.sinEmitir)} pendientes</button>` : ''}<a class="btn btn-sm" href="#appafiliado">${icon('phone', 'i-sm')} Ver como la App</a>` })}
        ${h.avisoDemo()}
        ${kpis(r)}
        ${tabs(sub)}
        <div class="mt">${sub === 'renovaciones' ? renovaciones() : sub === 'avisos' ? avisos(st) : sub === 'validaciones' ? validaciones() : sub === 'config' ? config() : lista(st)}</div>`;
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
    acciones: {
      'ver-todos': (el, e, ctx) => { ctx.state.todos = true; ctx.render(); },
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
    },
    cambios: { estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };

  void util;
})(window);
