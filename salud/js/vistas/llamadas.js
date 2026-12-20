/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Asistente telefónico con IA
   ---------------------------------------------------------------------------
   #llamadas          registro de llamadas (verificación, herramientas, cambios,
                      derivaciones, transcripción y grabación)
   #llamadas-probar   probador del flujo: la misma lógica que atiende a Vapi y
                      Retell, con lo que manda y recibe el servidor
   #llamadas-config   agentes (Sofía y Martín), voces de ElevenLabs y la
                      configuración para cargar en Vapi o Retell
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.voz;
  const esc = h.esc;
  const svc = () => SALUD.vozServicio;
  const TABS = ['probar', 'config'];
  const AR = 'America/Argentina/Buenos_Aires';
  const fechaHora = (iso) => (iso ? `${new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: AR })} ${new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: AR })}` : '—');
  const dur = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '—');
  const afiliado = (id) => (id ? datos.all('afiliados').find((a) => a.id === id) : null);
  const nombre = (a) => (a ? `${a.apellido}, ${a.nombre}` : '');
  const PROVEEDOR = { vapi: 'Vapi', retell: 'Retell', simulador: 'Prueba del panel' };
  const verif = (ll) => (ll.verificado ? ui.badge(ll.verificadoPor && ll.verificadoPor.includes('actualizacion') ? 'Verificada · datos actualizados' : 'Verificada', 'cyan') : ll.afiliadoId ? ui.badge('Sin verificar', 'magenta') : ui.badge('No identificada', 'outline'));
  const resultado = (ll) => (ll.derivacion ? ui.badge(ll.derivacion.destino === 'legales' ? 'Derivada a Legales' : 'Derivada a una persona', ll.derivacion.destino === 'legales' ? 'magenta' : 'outline') : ll.estado === 'en_curso' ? ui.badge('En curso', 'grad') : ui.badge('Resuelta por el asistente', 'outline'));

  /* ---------- Registro ---------- */
  function registro(st) {
    const q = st.q || '';
    const filtro = st.filtro || '';
    const l = datos.all('llamadas').filter((ll) => (!filtro || (filtro === 'legales' ? ll.derivacion && ll.derivacion.destino === 'legales' : filtro === 'humano' ? ll.derivacion && ll.derivacion.destino === 'humano' : filtro === 'cambios' ? (ll.cambios || []).length : filtro === 'sinverificar' ? !ll.verificado : true)) && h.coincide(q, nombre(afiliado(ll.afiliadoId)), ll.desde, ll.resumen, (afiliado(ll.afiliadoId) || {}).numero))
      .slice().sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)));
    return `<div class="toolbar">${h.buscador(q, 'Buscar afiliado, N.º o número…')}
        <select class="select sm" data-change="filtro" aria-label="Filtrar"><option value="">Todas</option>${[['sinverificar', 'Sin verificar'], ['cambios', 'Con datos actualizados'], ['humano', 'Derivadas a una persona'], ['legales', 'Derivadas a Legales']].map(([k, t]) => `<option value="${k}"${filtro === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      ${ui.table({
        cols: [
          { label: 'Llamada', primary: true, cell: (ll) => `<button class="link" data-action="ver" data-id="${esc(ll.id)}">${fechaHora(ll.inicio)}</button><span class="sub-line">${esc(ll.desde)} · ${esc((V.AGENTES[ll.agente] || {}).nombre || '')} · ${esc(PROVEEDOR[ll.proveedor] || ll.proveedor)}</span>` },
          { label: 'Afiliado', cell: (ll) => { const a = afiliado(ll.afiliadoId); return a ? `${esc(nombre(a))}<span class="sub-line">${esc(a.numero)}</span>` : '<span class="muted">—</span>'; } },
          { label: 'Verificación', cell: (ll) => verif(ll) },
          { label: 'Qué consultó', cell: (ll) => `<span class="small">${[...new Set((ll.herramientas || []).filter((x) => x.ok && !['identificar_por_dni', 'confirmar_datos_contacto'].includes(x.nombre)).map((x) => NOMBRES[x.nombre] || x.nombre))].join(' · ') || '—'}</span>` },
          { label: 'Resultado', cell: (ll) => resultado(ll) },
          { label: 'Duración', cls: 'num', cell: (ll) => dur(ll.duracionSeg) }
        ],
        rows: l.slice(0, 200),
        empty: 'Todavía no hay llamadas.',
        emptyIcon: 'phone'
      })}`;
  }
  const NOMBRES = { consultar_autorizaciones: 'Autorizaciones', buscar_cartilla: 'Cartilla', estado_credencial: 'Credencial', actualizar_datos_contacto: 'Actualizó datos', derivar_llamada: 'Derivación', identificar_por_dni: 'DNI', confirmar_datos_contacto: 'Verificación' };
  function detalle(ll) {
    const a = afiliado(ll.afiliadoId);
    const ag = V.AGENTES[ll.agente] || {};
    ui.modal({
      title: `Llamada del ${fechaHora(ll.inicio)}`,
      sub: `${esc(ll.desde)} · atendió ${esc(ag.nombre || '')} · ${esc(PROVEEDOR[ll.proveedor] || ll.proveedor)} · ${dur(ll.duracionSeg)}`,
      size: 'wide',
      noFooter: true,
      body: `<div class="row mb">${verif(ll)} ${resultado(ll)}</div>
        <dl class="kv">
          <dt>Afiliado</dt><dd>${a ? `${esc(nombre(a))} · ${esc(a.numero)}${datos.puede('comercial') ? ` <a class="link small" href="#credenciales-${esc(a.id)}">credenciales</a>` : ''}` : '<span class="muted">No identificado</span>'}</dd>
          <dt>Cómo se identificó</dt><dd>${esc({ telefono: 'Por el número', dni: 'Por DNI', 'telefono+dni': 'Por el número y el DNI' }[ll.identificadoPor] || '—')}${ll.intentosDni ? ` · ${ll.intentosDni} ${ll.intentosDni === 1 ? 'intento' : 'intentos'} de DNI` : ''}</dd>
          ${ll.situacionLegal ? `<dt>Situación legal</dt><dd>${ui.badge(ll.situacionLegal, 'magenta')}</dd>` : ''}
          ${ll.resumen ? `<dt>Resumen</dt><dd>${esc(ll.resumen)}</dd>` : ''}
          ${ll.derivacion ? `<dt>Derivación</dt><dd>${esc(ll.derivacion.destino === 'legales' ? 'Legales' : 'Una persona')} · ${esc(ll.derivacion.motivo)}${ll.derivacion.destino === 'legales' && datos.puede('legal') ? ` · <a class="link" href="#expedientes-buzon">ver en el buzón</a>` : ''}</dd>` : ''}
          ${ll.grabacionUrl ? `<dt>Grabación</dt><dd><a class="link" href="${esc(ll.grabacionUrl)}" target="_blank" rel="noopener">Escuchar</a></dd>` : ''}
        </dl>
        ${(ll.cambios || []).length ? `<h3 class="ficha-title mt">${icon('edit', 'i-sm')} Datos actualizados en la llamada</h3><ul class="mini-list">${ll.cambios.map((c) => `<li><span>${esc({ domicilio: 'Domicilio', localidad: 'Localidad', email: 'Email', telefono: 'Teléfono' }[c.campo] || c.campo)}</span><span><s class="muted">${esc(c.antes || '—')}</s> → <strong>${esc(c.despues)}</strong></span></li>`).join('')}</ul>` : ''}
        <h3 class="ficha-title mt">${icon('sliders', 'i-sm')} Herramientas que usó el asistente</h3>
        ${(ll.herramientas || []).length ? `<ol class="voz-pasos">${ll.herramientas.map((x) => `<li class="${x.ok ? '' : 'is-rechazo'}"><code>${esc(x.nombre)}</code> ${Object.keys(x.args || {}).length ? `<span class="muted small">${esc(JSON.stringify(x.args))}</span>` : ''}${x.ok ? '' : ` ${ui.badge('rechazada por el servidor', 'magenta')}`}<span class="sub-line">${fechaHora(x.en)}</span></li>`).join('')}</ol>` : '<p class="muted small">Ninguna.</p>'}
        ${ll.transcript ? `<h3 class="ficha-title mt">${icon('message', 'i-sm')} Transcripción</h3><pre class="voz-transcripcion">${esc(ll.transcript)}</pre>` : ''}`
    });
  }

  /* ---------- Probador del flujo ---------- */
  function opcionesLlamantes() {
    const l = datos.all('afiliados').filter((a) => a.estado === 'activo' && a.telefono && !a.empresa && a.nombre !== 'Convenio').slice(0, 40);
    return l.map((a) => ({ value: a.telefono, label: `${nombre(a)} · ${a.telefono}${SALUD.juridicoUI && SALUD.juridicoUI.estado(a.id).nivel !== 'ninguno' ? ' · con caso en Legales' : ''}` }));
  }
  function probar(st) {
    const sim = st.sim;
    if (!sim) {
      const ops = opcionesLlamantes();
      return `<div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Simular una llamada entrante', ic: 'phone', cuerpo: `<p class="muted small">Corre la <strong>misma lógica del servidor</strong> que atiende a Vapi y Retell, sobre los datos ${datos.modo === 'servidor' ? 'reales' : 'de la demostración'}: identificación por el número, verificación obligatoria, herramientas y derivaciones. No usa la voz ni el modelo: muestra qué pide el asistente y qué le contesta el servidor.</p>
          <label class="field mt"><span class="label">Llama desde</span><select class="select" id="sim-tel">${ops.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}<option value="+54 9 11 9999-0000">Número desconocido · +54 9 11 9999-0000</option></select></label>
          <button class="btn btn-primary mt" data-action="sim-llamar">${icon('phone', 'i-sm')} Llamar</button>` })}
        ${h.tarjeta({ titulo: 'Qué valida el servidor', ic: 'shield', cuerpo: `<ul class="voz-reglas">
          <li>${icon('check', 'i-sm')} Identifica por el número (sin el +54, el 9, el 0 ni el 15) y saluda con la pregunta de verificación.</li>
          <li>${icon('lock', 'i-sm')} Sin verificar, <strong>no da</strong> autorizaciones, credenciales ni datos personales, aunque el modelo los pida.</li>
          <li>${icon('user-check', 'i-sm')} Para cambiar datos de contacto pide el DNI; 3 intentos fallidos → derivación a una persona.</li>
          <li>${icon('edit', 'i-sm')} Los cambios se guardan en el momento en el legajo; si cambia el email, se avisa al anterior.</li>
          <li>${icon('scale', 'i-sm')} Un reclamo con forma legal (amparo, Superintendencia, abogados) va a Legales con el ticket en su buzón.</li>
        </ul>` })}
      </div>`;
    }
    const ll = datos.all('llamadas').find((x) => x.id === sim.llamadaId) || sim.llamada;
    const ag = V.AGENTES[ll.agente] || V.AGENTES.mujer;
    const a = afiliado(ll.afiliadoId);
    const terminada = ll.estado === 'finalizada';
    const burbuja = (e) => e.tipo === 'herramienta'
      ? `<div class="voz-tool ${e.ok ? '' : 'is-rechazo'}"><div class="voz-tool-cab">${icon('sliders', 'i-sm')} <code>${esc(e.nombre)}</code>${Object.keys(e.args || {}).length ? ` <span class="muted">${esc(JSON.stringify(e.args))}</span>` : ''}</div><div class="voz-tool-res">${e.ok ? '' : `${ui.badge('rechazada por el servidor', 'magenta')} `}${esc(e.texto)}</div></div>`
      : `<div class="voz-msg ${e.tipo === 'bot' ? 'is-bot' : 'is-yo'}"><span class="voz-quien">${e.tipo === 'bot' ? esc(ag.nombre) : 'Afiliado'}</span>${esc(e.texto)}${e.tipo === 'bot' && e.hablar ? ` <button class="btn btn-xs btn-ghost" data-action="sim-escuchar" title="Escuchar (voz del navegador)">${icon('volume', 'i-sm')}</button>` : ''}</div>`;
    const accion = (id, txt, ic = 'message') => `<button class="btn btn-sm voz-dice" data-action="sim-dice" data-dice="${id}">${icon(ic, 'i-sm')} ${esc(txt)}</button>`;
    let acciones = '';
    if (terminada) acciones = `<p class="muted small">Llamada terminada.</p><button class="btn btn-sm btn-primary" data-action="sim-nueva">${icon('phone', 'i-sm')} Otra llamada</button>`;
    else if (!a || sim.pide === 'dni') acciones = `<label class="field"><span class="label">El afiliado dicta su DNI</span><input class="input" id="sim-dni" inputmode="numeric" placeholder="Ej.: 37138263" value="${esc(sim.dniSugerido || '')}"></label><button class="btn btn-sm btn-primary mt-sm" data-action="sim-dni">Decir el DNI</button> ${accion('persona', 'Quiero hablar con una persona', 'user')}`;
    else if (sim.pide === 'datos') acciones = `<div class="grid grid-2"><label class="field"><span class="label">Domicilio nuevo</span><input class="input" id="sim-dom" placeholder="Av. Santa Fe 3200"></label><label class="field"><span class="label">Localidad</span><input class="input" id="sim-loc" placeholder="Palermo"></label></div><label class="field"><span class="label">Email nuevo (si cambió)</span><input class="input" id="sim-email" placeholder="nombre@gmail.com"></label><button class="btn btn-sm btn-primary mt-sm" data-action="sim-actualizar">Dictar los datos nuevos</button>`;
    else if (!ll.verificado) acciones = `${accion('si', 'Sí, sigo ahí y el mail es ese', 'check')}${accion('mudanza', 'Me mudé', 'map-pin')}${accion('mail', 'Cambié el mail', 'mail')}`;
    else acciones = `${accion('autorizacion', '¿Cómo va mi autorización?', 'file-check')}${accion('credencial', '¿Cuándo vence mi credencial?', 'id-card')}
      <div class="voz-cartilla"><input class="input sm" id="sim-esp" placeholder="Especialidad (ej.: cardiólogo)" value="cardiólogo"><input class="input sm" id="sim-zona" placeholder="Zona" value="Palermo">${accion('cartilla', 'Buscar en la cartilla', 'search')}</div>
      ${accion('persona', 'Quiero hablar con una persona', 'user')}${accion('amparo', 'Mi abogada va a presentar un amparo', 'scale')}`;
    return `<div class="voz-sim">
      <section class="pcard voz-llamada"><header class="pcard-head"><div><h2 class="pcard-title">${icon('phone', 'i-sm')} ${esc(ag.nombre)} · ${esc(ll.desde)}</h2><p class="pcard-sub">${a ? `${esc(nombre(a))} · ${esc(a.numero)}` : 'Sin identificar'}</p></div>${terminada ? '' : `<button class="btn btn-sm btn-danger" data-action="sim-colgar">${icon('phone', 'i-sm')} Colgar</button>`}</header>
        <div class="pcard-body voz-conversacion" id="voz-conv">${sim.eventos.map(burbuja).join('')}</div>
        <footer class="voz-acciones">${acciones}</footer></section>
      <aside class="voz-lado">
        ${h.tarjeta({ titulo: 'Estado en el servidor', ic: 'shield', cuerpo: `<dl class="kv">
          <dt>Identificado</dt><dd>${a ? `Sí · ${esc({ telefono: 'por el número', dni: 'por DNI', 'telefono+dni': 'por el número y el DNI' }[ll.identificadoPor] || '')}` : ll.candidatos > 1 ? `No (${ll.candidatos} afiliados con ese número)` : 'No'}</dd>
          <dt>DNI confirmado</dt><dd>${ll.dniConfirmado ? 'Sí' : 'No'}${ll.intentosDni ? ` · ${ll.intentosDni}/3 intentos` : ''}</dd>
          <dt>Verificado</dt><dd>${ll.verificado ? ui.badge('Sí', 'cyan') : ui.badge('No: no da datos personales', 'magenta')}</dd>
          ${ll.situacionLegal ? `<dt>Situación legal</dt><dd>${ui.badge(ll.situacionLegal, 'magenta')}</dd>` : ''}
          ${(ll.cambios || []).length ? `<dt>Cambios guardados</dt><dd>${ll.cambios.map((c) => esc(c.campo)).join(', ')}</dd>` : ''}
          ${ll.derivacion ? `<dt>Derivación</dt><dd>${esc(ll.derivacion.destino)}</dd>` : ''}</dl>` })}
        ${sim.ultimo ? h.tarjeta({ titulo: 'Último webhook', ic: 'database', sub: 'Lo que manda la plataforma de voz y lo que contesta el servidor', cuerpo: `<p class="small muted">Pedido (${esc(sim.ultimo.solicitud.message.type)})</p><pre class="voz-json">${esc(JSON.stringify(sim.ultimo.solicitud, null, 2))}</pre><p class="small muted mt-sm">Respuesta</p><pre class="voz-json">${esc(JSON.stringify(sim.ultimo.respuesta, null, 2).slice(0, 4000))}${JSON.stringify(sim.ultimo.respuesta).length > 4000 ? '\n…' : ''}</pre>` }) : ''}
      </aside></div>`;
  }
  /** Qué dice el afiliado en cada botón, y qué herramienta llama el asistente. */
  const DICHOS = {
    si: ['Sí, sigo viviendo ahí y el mail es ese.', 'confirmar_datos_contacto', { domicilio_correcto: true, email_correcto: true }],
    mudanza: ['No, me mudé el mes pasado.', 'confirmar_datos_contacto', { domicilio_correcto: false, email_correcto: true }],
    mail: ['La dirección sí, pero cambié el mail.', 'confirmar_datos_contacto', { domicilio_correcto: true, email_correcto: false }],
    autorizacion: ['¿Me decís cómo va mi autorización?', 'consultar_autorizaciones', {}],
    credencial: ['¿Cuándo me vence la credencial?', 'estado_credencial', {}],
    persona: ['Quiero hablar con una persona, por favor.', 'derivar_llamada', { destino: 'humano', motivo: 'Pide hablar con una persona' }],
    amparo: ['Hace un mes que espero la autorización. Mi abogada va a presentar un amparo.', 'derivar_llamada', { destino: 'humano', motivo: 'Demora en una autorización: amenaza con presentar un amparo', resumen: 'Reclama la demora de una autorización y anuncia un amparo.' }]
  };
  const CIERRES = {
    confirmar_datos_contacto: '¡Gracias! ¿En qué te puedo ayudar?',
    actualizar_datos_contacto: 'Listo, ya quedó actualizado. ¿En qué te puedo ayudar?',
    derivar_llamada: 'Ya te paso. No vas a tener que repetir todo: le dejé el resumen.'
  };
  async function decir(ctx, texto, nombreH, args) {
    const sim = ctx.state.sim;
    if (texto) sim.eventos.push({ tipo: 'yo', texto });
    try {
      const r = await svc().herramienta(sim.llamadaId, nombreH, args);
      sim.eventos.push({ tipo: 'herramienta', nombre: nombreH, args, texto: r.texto, ok: r.ok });
      sim.ultimo = r;
      const ll = r.llamada;
      // Qué pide el asistente a continuación (según el estado que guarda el servidor)
      let pide = null;
      if (nombreH === 'confirmar_datos_contacto' && !ll.verificado) { sim.queria = 'actualizar'; pide = ll.dniConfirmado ? 'datos' : 'dni'; }
      else if (nombreH === 'identificar_por_dni') pide = !r.ok ? (ll.intentosDni >= 3 ? null : 'dni') : !ll.verificado && (sim.queria === 'actualizar' || /pedíselo/.test(r.texto)) ? 'datos' : null;
      else if (nombreH === 'actualizar_datos_contacto') pide = r.ok && ll.verificado ? null : 'datos';
      sim.pide = pide;
      if (nombreH === 'identificar_por_dni' && r.ok && !ll.verificado && !sim.queria) { const m = r.texto.match(/preguntale: (.*)$/); if (m) sim.eventos.push({ tipo: 'bot', texto: m[1] }); }
      if (r.ok && ll.verificado && CIERRES[nombreH]) sim.eventos.push({ tipo: 'bot', texto: CIERRES[nombreH] });
      if (nombreH === 'derivar_llamada') { await svc().cerrar(sim.llamadaId, `Derivada: ${args.motivo}`, transcript(sim)); sim.eventos.push({ tipo: 'bot', texto: `(Transfiere la llamada a ${ll.derivacion && ll.derivacion.destino === 'legales' ? 'Legales' : 'una persona'})` }); }
    } catch (err) { ui.toast(err.message, 'warn'); }
    ctx.render();
  }
  const transcript = (sim) => sim.eventos.filter((e) => e.tipo !== 'herramienta').map((e) => `${e.tipo === 'bot' ? 'Asistente' : 'Afiliado'}: ${e.texto}`).join('\n');

  /* ---------- Configuración ---------- */
  function config(st) {
    const c = st.config;
    if (!c) return `<p class="muted">${icon('clock', 'i-sm')} Cargando la configuración…</p>`;
    const e = c.estado;
    const fila = (ok, txt, variable) => `<li>${ok ? icon('check-circle', 'i-sm') : icon('alert', 'i-sm')} ${txt} <code>${esc(variable)}</code></li>`;
    const json = (o) => `<pre class="voz-json">${esc(JSON.stringify(o, null, 2))}</pre>`;
    return `${e ? h.tarjeta({ titulo: 'Estado de la integración', ic: 'sliders', cuerpo: `<ul class="voz-estado">
        ${fila(e.vapi, 'Secreto del webhook de Vapi', 'SALUD_VOZ_SECRETO')}
        ${fila(e.retell, 'Clave de Retell (firma de los webhooks)', 'RETELL_API_KEY')}
        ${fila(e.asistentesVapi.mujer && e.asistentesVapi.hombre, 'Asistentes guardados en Vapi (si no, se mandan transitorios)', 'VAPI_ASISTENTE_MUJER / _HOMBRE')}
        ${fila(e.voces.mujer && e.voces.hombre, 'Voces de ElevenLabs', 'ELEVENLABS_VOZ_MUJER / _HOMBRE')}
        ${fila(e.transferencias.humano && e.transferencias.legales, 'Números para transferir', 'SALUD_VOZ_DERIVAR_HUMANO / _LEGALES')}
        <li>${icon('sparkles', 'i-sm')} Modelo: <code>${esc(e.modelo.provider)}:${esc(e.modelo.model)}</code> (<code>SALUD_VOZ_MODELO</code>) · DNI para actualizar datos: ${e.dniParaActualizar ? 'sí' : 'no'}</li></ul>` }) : `<div class="note mb">${icon('info', 'i-sm')}<div>En la demostración se muestra la configuración con una URL de ejemplo. Con el servidor, esta pantalla indica qué variables faltan y arma las URL reales.</div></div>`}
      ${h.tarjeta({ titulo: 'Webhooks', ic: 'globe', cuerpo: `<dl class="kv"><dt>Vapi (Server URL del número)</dt><dd><code>${esc(c.urls.vapi)}</code></dd><dt>Retell · llamada entrante</dt><dd><code>${esc(c.urls.retellEntrante)}</code></dd><dt>Retell · funciones</dt><dd><code>${esc(c.urls.retellFunciones)}</code></dd><dt>Retell · eventos</dt><dd><code>${esc(c.urls.retellEventos)}</code></dd></dl>` })}
      <div class="grid grid-2">${c.agentes.map((ag) => h.tarjeta({ titulo: `${ag.nombre}`, ic: 'user', sub: esc(ag.perfil), cuerpo: `
        <p class="small"><strong>Voz (ElevenLabs Voice Design):</strong> ${esc(ag.disenoVoz)}</p>
        <p class="small muted">Texto de muestra: «${esc(c.muestraVoz)}»</p>
        <p class="small">Modelo de voz <code>eleven_flash_v2_5</code> · estabilidad 0,45 · similitud 0,8 · estilo 0,15</p>
        <details class="mt-sm"><summary class="link">Asistente para Vapi (JSON)</summary>${json(ag.vapi)}</details>
        <details class="mt-sm"><summary class="link">Agente para Retell (JSON)</summary>${json(ag.retell)}</details>` })).join('')}</div>`;
  }

  SALUD.vistas.llamadas = {
    titulo: 'Asistente telefónico',
    modulo: 'comercial',
    render(ctx) {
      const st = ctx.state;
      const sub = TABS.includes(ctx.sub) ? ctx.sub : '';
      const r = V.resumen(datos.db, h.hoy());
      return `${h.pagina({ titulo: 'Asistente telefónico con IA', sub: 'Sofía y Martín atienden las llamadas: verifican la identidad, actualizan los datos en el momento, informan autorizaciones, cartilla y credenciales, y derivan a una persona o a Legales.' })}
        ${h.avisoDemo()}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Llamadas en 30 días', value: h.num(r.mes), hint: `${h.num(r.hoy)} hoy · duración media ${dur(r.duracionMedia)}`, ic: 'phone' })}
          ${ui.kpi({ label: 'Verificadas', value: `${r.verificadas} %`, hint: 'Confirmaron domicilio y email o los actualizaron', ic: 'user-check' })}
          ${ui.kpi({ label: 'Resueltas sin derivar', value: `${r.resueltas} %`, hint: `${r.aHumano} a una persona`, ic: 'check-circle' })}
          ${ui.kpi({ label: 'Derivadas a Legales', value: h.num(r.aLegales), hint: 'Con el ticket en el buzón', ic: 'scale', tone: r.aLegales ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Datos actualizados', value: h.num(r.actualizaciones), hint: 'Llamadas que corrigieron el legajo', ic: 'edit' })}
        </div>
        ${ui.tabs([{ id: '', label: 'Registro de llamadas', href: '#llamadas' }, { id: 'probar', label: 'Probar el flujo', href: '#llamadas-probar' }, { id: 'config', label: 'Agentes y configuración', href: '#llamadas-config' }], sub)}
        <div class="mt">${sub === 'probar' ? probar(st) : sub === 'config' ? config(st) : registro(st)}</div>`;
    },
    montar(ctx) {
      if (ctx.sub === 'config' && !ctx.state.config && !ctx.state.cargando) {
        ctx.state.cargando = true;
        svc().config().then((c) => { ctx.state.config = c; ctx.render(); }).catch((e) => ui.toast(e.message, 'warn')).finally(() => { ctx.state.cargando = false; });
      }
      const conv = document.getElementById('voz-conv');
      if (conv) conv.scrollTop = conv.scrollHeight;
    },
    acciones: {
      ver: (el) => { const ll = datos.get('llamadas', el.dataset.id); if (ll) detalle(ll); },
      'sim-llamar': async (el, e, ctx) => {
        const tel = document.getElementById('sim-tel').value;
        try {
          const r = await svc().iniciar(tel);
          const a = afiliado(r.llamada.afiliadoId);
          ctx.state.sim = { llamadaId: r.llamada.id, llamada: r.llamada, eventos: [{ tipo: 'bot', texto: r.variables.primer_mensaje, hablar: true }], ultimo: r, pide: null, dniSugerido: a ? a.dni : '' };
          if (!a) { const cand = datos.all('afiliados').find((x) => x.telefono && V.claveTelefono(x.telefono) === V.claveTelefono(tel)); ctx.state.sim.dniSugerido = cand ? cand.dni : ''; }
          ctx.render();
        } catch (err) { ui.toast(err.message, 'warn'); }
      },
      'sim-dice': (el, e, ctx) => {
        const sim = ctx.state.sim;
        const id = el.dataset.dice;
        if (id === 'cartilla') {
          const esp = document.getElementById('sim-esp').value.trim() || 'clínico';
          const zona = document.getElementById('sim-zona').value.trim();
          return decir(ctx, `Busco ${esp}${zona ? ` en ${zona}` : ''}.`, 'buscar_cartilla', { especialidad: esp, zona });
        }
        const [texto, nombreH, args] = DICHOS[id];
        sim.queria = ['mudanza', 'mail'].includes(id) ? 'actualizar' : null;
        return decir(ctx, texto, nombreH, args);
      },
      'sim-dni': (el, e, ctx) => { const dni = document.getElementById('sim-dni').value.trim(); return decir(ctx, `Mi DNI es ${dni}.`, 'identificar_por_dni', { dni }); },
      'sim-actualizar': (el, e, ctx) => {
        const args = {};
        const dom = document.getElementById('sim-dom').value.trim();
        const loc = document.getElementById('sim-loc').value.trim();
        const em = document.getElementById('sim-email').value.trim();
        if (dom) args.domicilio = dom;
        if (loc) args.localidad = loc;
        if (em) args.email = em;
        ctx.state.sim.queria = null;
        return decir(ctx, [dom && `Ahora vivo en ${dom}${loc ? `, ${loc}` : ''}`, em && `mi mail nuevo es ${em}`].filter(Boolean).join(' y ') + '.', 'actualizar_datos_contacto', args);
      },
      'sim-colgar': async (el, e, ctx) => { const sim = ctx.state.sim; try { await svc().cerrar(sim.llamadaId, 'Prueba desde el panel: el afiliado cortó.', transcript(sim)); } catch (err) { ui.toast(err.message, 'warn'); } ctx.render(); },
      'sim-nueva': (el, e, ctx) => { ctx.state.sim = null; ctx.render(); },
      'sim-escuchar': (el, e, ctx) => {
        const sim = ctx.state.sim;
        if (!('speechSynthesis' in root)) return ui.toast('Este navegador no tiene voz sintética.', 'warn');
        const u = new SpeechSynthesisUtterance(sim.eventos[0].texto);
        const voces = speechSynthesis.getVoices();
        u.voice = voces.find((v) => v.lang === 'es-AR') || voces.find((v) => v.lang && v.lang.startsWith('es-419')) || voces.find((v) => v.lang && v.lang.startsWith('es')) || null;
        u.lang = 'es-AR';
        u.rate = 0.98;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
        return undefined;
      }
    },
    cambios: { filtro: (el, e, ctx) => { ctx.state.filtro = el.value; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
