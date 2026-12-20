/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Asistente de IA (Claude)
   Chat con respuestas en tiempo real. El asistente consulta los datos del
   sistema con herramientas (según el rol del usuario), hace cuentas y da
   recomendaciones. Las conversaciones quedan guardadas en el servidor.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const esc = h.esc;

  const SUGERENCIAS = {
    finanzas: [
      ['Fijos y variables', '¿Cuáles son mis gastos fijos y variables reales? Dame el promedio de los últimos 6 meses y cuáles crecieron más.'],
      ['Resultado', '¿Cómo cerró el último mes? Explicame qué cambió respecto del mes anterior.'],
      ['Punto de equilibrio', '¿Cuál es mi punto de equilibrio y cuánto margen de seguridad tengo?'],
      ['Flujo de fondos', '¿Me alcanza la caja para los pagos de los próximos 30 días? ¿Hay alguna semana crítica?'],
      ['Siniestralidad', '¿Cómo viene la siniestralidad y qué prestadores explican el costo prestacional?'],
      ['Consejos', 'Dame 5 recomendaciones concretas para mejorar la rentabilidad, ordenadas por impacto en pesos.'],
      ['Escenario', 'Si aumento las cuotas un 8 % y la siniestralidad baja 3 puntos, ¿cómo queda el resultado?'],
      ['Deudores', '¿Quiénes me deben y desde cuándo? ¿A quién conviene llamar primero?']
    ],
    personal: [
      ['Personal', '¿Cuánto me cuesta el personal por área y cómo evolucionó en los últimos meses?'],
      ['Matrículas y licencias', '¿Hay matrículas por vencer, recibos sin firmar o vacaciones pendientes?']
    ],
    comercial: [
      ['Comercial', '¿Cómo vienen las altas y bajas de afiliados y el embudo del CRM este mes?'],
      ['CRM', '¿Qué oportunidades tengo que priorizar esta semana?']
    ]
  };
  // Los roles que no ven Afiliados (cuotas, altas y bajas, facturación) preguntan solo por el CRM
  const SUGERENCIAS_CRM = [
    ['Comercial', '¿Cómo viene el embudo del CRM este mes?'],
    ['CRM', '¿Qué oportunidades tengo que priorizar esta semana?']
  ];

  function st() {
    const s = (SALUD.app.estado.asistente = SALUD.app.estado.asistente || {});
    if (!Array.isArray(s.vista)) Object.assign(s, { convId: null, vista: [], convs: null, enviando: false, actual: null });
    return s;
  }

  async function cargarConvs() {
    if (datos.modo !== 'servidor') return;
    try {
      const r = await datos.api('/api/ia/conversaciones');
      st().convs = r.conversaciones;
      if (r.ia) datos.ia = r.ia;
      SALUD.app.render();
    } catch (e) { /* sin conexión */ }
  }

  async function abrir(id) {
    const s = st();
    if (s.enviando) return;
    if (!id) { s.convId = null; s.vista = []; SALUD.app.render(); return; }
    try {
      const r = await datos.api(`/api/ia/conversaciones/${encodeURIComponent(id)}`);
      s.convId = id;
      s.vista = r.conversacion.vista || [];
      SALUD.app.render();
      setTimeout(bajar, 30);
    } catch (e) { ui.toast(e.message, 'warn'); }
  }

  function bajar() {
    const m = document.getElementById('ia-msgs');
    if (m) m.scrollTop = m.scrollHeight;
  }

  let pintando = 0;
  function pintarActual() {
    if (pintando) return;
    pintando = requestAnimationFrame(() => {
      pintando = 0;
      const el = document.getElementById('ia-actual');
      if (!el || !st().actual) return;
      el.innerHTML = burbujaBot(st().actual, true);
      const m = document.getElementById('ia-msgs');
      if (m && m.scrollHeight - m.scrollTop - m.clientHeight < 160) bajar();
    });
  }

  function burbujaBot(x, viva) {
    const tools = (x.herramientas || []).map((t) => (typeof t === 'string' ? { etiqueta: t } : t));
    return `<div class="ia-avatar">${icon('sparkles', 'i-sm')}</div><div>
      ${tools.length ? `<div class="ia-tools">${tools.map((t) => `<span class="ia-tool${t.corriendo ? ' is-run' : ''}">${t.corriendo ? '' : icon('check', 'i-sm')}${esc(t.etiqueta)}</span>`).join('')}</div>` : ''}
      ${x.error ? `<p class="ia-error">${icon('alert', 'i-sm')} ${esc(x.error)}</p>` : ''}
      <div class="md">${h.md(x.texto || '')}${viva && !x.error ? '<span class="cursor"></span>' : ''}</div>
    </div>`;
  }

  async function enviar(texto) {
    const s = st();
    texto = String(texto || '').trim();
    if (!texto || s.enviando) return;
    if (!datos.ia.disponible) { ui.toast(datos.ia.motivo || 'El asistente no está disponible.', 'warn'); return; }
    if (datos.simulador) return enviarSimulador(texto);
    s.enviando = true;
    s.vista.push({ rol: 'usuario', texto, fecha: new Date().toISOString() });
    s.actual = { texto: '', herramientas: [], confirmado: '' };
    s.control = new AbortController();
    SALUD.app.render();
    setTimeout(bajar, 20);
    try {
      const r = await fetch('/api/ia/chat', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensaje: texto, conversacionId: s.convId }), signal: s.control.signal });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        if (r.status === 401) { root.location.href = 'index.html?expirada=1'; return; }
        throw new Error(j.error || `Error ${r.status}`);
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let fin = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const bloque = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = (bloque.match(/^event: (.+)$/m) || [])[1];
          const dataLine = (bloque.match(/^data: (.*)$/m) || [])[1];
          if (!ev || dataLine == null) continue;
          const d = JSON.parse(dataLine);
          const a = s.actual;
          if (ev === 'inicio') s.convId = d.conversacionId;
          else if (ev === 'texto') { if (a.separar) { a.texto += '\n\n'; a.separar = false; } a.texto += d.t; }
          else if (ev === 'reinicio') a.texto = a.confirmado;
          else if (ev === 'herramienta') {
            a.herramientas.forEach((t) => (t.corriendo = false));
            if (!a.herramientas.some((t) => t.etiqueta === d.etiqueta)) a.herramientas.push({ etiqueta: d.etiqueta, corriendo: true });
            else a.herramientas.find((t) => t.etiqueta === d.etiqueta).corriendo = true;
            a.confirmado = a.texto;
            if (a.texto) a.separar = true;
          } else if (ev === 'fin') fin = d;
          else if (ev === 'error') a.error = d.mensaje;
          pintarActual();
        }
      }
      const a = s.actual;
      a.herramientas.forEach((t) => (t.corriendo = false));
      s.vista.push({ rol: 'asistente', texto: fin ? fin.texto : a.texto, herramientas: a.herramientas.map((t) => t.etiqueta), error: a.error || (!fin && !a.error ? 'La respuesta se interrumpió.' : null) });
    } catch (e) {
      const a = s.actual || {};
      s.vista.push({ rol: 'asistente', texto: a.texto || '', herramientas: (a.herramientas || []).map((t) => t.etiqueta), error: e.name === 'AbortError' ? 'Consulta detenida.' : e.message });
    } finally {
      s.enviando = false;
      s.actual = null;
      s.control = null;
      SALUD.app.render();
      setTimeout(bajar, 30);
      cargarConvs();
    }
  }

  /* ---------- Simulador publicado: Claude con la cuenta de quien mira ---------- */
  const ERRORES_SAMPLE = {
    cancelled: 'Consulta detenida.',
    not_granted: 'No se dio permiso para usar Claude en esta página. Podés habilitarlo desde los permisos del artefacto.',
    sampling_disabled: 'Claude no está disponible para esta cuenta.',
    rate_limited: 'Se alcanzó el límite de consultas por ahora. Probá de nuevo en unos minutos.',
    refused: 'Claude no pudo responder esa consulta. Probá reformularla.',
    empty_completion: 'No llegó respuesta. Probá con una pregunta más concreta.',
    prompt_too_large: 'La consulta es demasiado larga. Acotala o empezá una conversación nueva.',
    session_expired: 'Tu sesión de Claude expiró: volvé a ingresar a claude.ai.'
  };

  /** Datos de las herramientas principales, para cuando el visor no admite herramientas. */
  function instantanea(ctx) {
    const H = SALUD.herramientas;
    const uc = h.ultimoCerrado();
    const pedidos = [['alertas_y_pendientes', {}]];
    if (datos.puede('finanzas')) pedidos.push(['resumen_financiero', {}], ['evolucion_mensual', { desde: SALUD.calculos.fechas.sumarMeses(uc, -11), hasta: uc }], ['gastos_por_categoria', { desde: SALUD.calculos.fechas.sumarMeses(uc, -5), hasta: uc }], ['presupuesto_vs_real', {}], ['cuentas_por_pagar_y_cobrar', {}], ['saldos_y_flujo_proyectado', { dias: 60 }]);
    if (datos.puede('personal')) pedidos.push(['resumen_personal', {}], ['costo_haberes', { desde: SALUD.calculos.fechas.sumarMeses(uc, -2), hasta: uc }]);
    if (datos.puede('comercial')) pedidos.push(['resumen_comercial', {}], ['oportunidades_crm', { etapa: 'abiertas', limite: 15 }]);
    return pedidos.map(([n, i]) => { try { return `### ${n}\n${JSON.stringify(H.ejecutar(n, i, datos.db, ctx))}`; } catch (e) { return ''; } }).filter(Boolean).join('\n\n');
  }

  async function enviarSimulador(texto) {
    const s = st();
    const cl = datos.claude;
    const H = SALUD.herramientas;
    s.enviando = true;
    s.vista.push({ rol: 'usuario', texto, fecha: new Date().toISOString() });
    s.actual = { texto: '', herramientas: [] };
    s.control = new AbortController();
    SALUD.app.render();
    setTimeout(bajar, 20);
    const ctx = { hoy: h.hoy(), rol: datos.rol };
    const marcar = (etiqueta) => {
      const a = s.actual;
      if (!a) return;
      a.herramientas.forEach((t) => (t.corriendo = false));
      const t = a.herramientas.find((x) => x.etiqueta === etiqueta);
      if (t) t.corriendo = true; else a.herramientas.push({ etiqueta, corriendo: true });
      pintarActual();
    };
    const disponibles = H.HERRAMIENTAS.filter((t) => (!t.modulo || datos.puede(t.modulo)) && (!t.soloAfiliados || SALUD.modelo.veAfiliados(datos.rol)));
    const max = cl.limites && cl.limites.tools ? cl.limites.tools.maxCount : 0;
    const tools = disponibles.slice(0, max).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.input_schema,
      execute: (input) => { marcar(t.etiqueta); return H.ejecutar(t.name, input, datos.db, ctx); }
    }));
    const emp = (datos.config().empresa || {}).nombre || 'la empresa';
    const contexto = `[Contexto del sistema · hoy: ${ctx.hoy} (${h.mes(h.periodoActual())} en curso) · empresa: ${emp} · usuario: ${datos.usuario.nombre} · rol: ${datos.rolInfo.nombre} · módulos habilitados: ${datos.rolInfo.modulos.join(', ')} · datos de demostración de una empresa ficticia]`;
    const pedir = (conHerramientas) => {
      const reglas = `${H.SISTEMA}\n\n${conHerramientas ? 'Consultá los datos con las herramientas disponibles antes de responder.' : `No tenés herramientas en esta sesión: usá estos datos del sistema, ya calculados (JSON por herramienta):\n\n${instantanea(ctx)}`}`;
      const historia = s.vista.slice(0, -1).filter((m) => m.texto && !m.error).slice(-8).map((m) => ({ role: m.rol === 'usuario' ? 'user' : 'assistant', content: m.texto }));
      const turnos = [{ role: 'user', content: reglas }].concat(historia, [{ role: 'user', content: `${contexto}\n\n${texto}` }]);
      const opciones = { signal: s.control.signal, onText: ({ text }) => { if (s.actual) { s.actual.texto = text; pintarActual(); } } };
      if (conHerramientas) opciones.tools = tools; else opciones.cache = false;
      return cl.sample(turnos, opciones);
    };
    let r = null, error = null;
    try {
      try {
        r = await pedir(tools.length > 0);
      } catch (e) {
        if (e && e.code === 'tools_unavailable') { cl.limites = Object.assign({}, cl.limites, { tools: null }); s.actual.texto = ''; r = await pedir(false); } else throw e;
      }
    } catch (e) {
      error = e || {};
    }
    const a = s.actual || { texto: '', herramientas: [] };
    a.herramientas.forEach((t) => (t.corriendo = false));
    if (r) s.vista.push({ rol: 'asistente', texto: r.text + (r.truncated ? '\n\n_(La respuesta se cortó por su extensión: pedí que continúe o acotá la consulta.)_' : ''), herramientas: a.herramientas.map((t) => t.etiqueta) });
    else s.vista.push({ rol: 'asistente', texto: error.code === 'refused' ? '' : (error.text || a.texto || ''), herramientas: a.herramientas.map((t) => t.etiqueta), error: ERRORES_SAMPLE[error.code] || 'La respuesta se interrumpió. Probá de nuevo.' });
    s.enviando = false;
    s.actual = null;
    s.control = null;
    SALUD.app.render();
    setTimeout(bajar, 30);
  }

  function bienvenida() {
    const sugs = [].concat(...Object.keys(SUGERENCIAS).filter((m) => datos.puede(m)).map((m) => (m === 'comercial' && !SALUD.modelo.veAfiliados(datos.rol) ? SUGERENCIAS_CRM : SUGERENCIAS[m])));
    const ia = datos.ia;
    return `<div class="ia-welcome">
      <div class="ia-avatar">${icon('sparkles')}</div>
      <h2 class="page-title">¿Qué querés saber de tu empresa?</h2>
      <p class="lead">Preguntá en lenguaje natural. El asistente consulta tus datos reales, hace las cuentas y te explica los números. Solo lee: no modifica nada.</p>
      ${ia.disponible ? '' : `<div class="note is-magenta" style="text-align:left">${icon('info', 'i-sm')}<div><strong>Asistente no disponible.</strong> ${esc(ia.motivo || '')}</div></div>`}
      <div class="ia-sugs">${sugs.map(([t, q]) => `<button type="button" class="ia-sug" data-action="sug" data-q="${esc(q)}"${ia.disponible ? '' : ' disabled'}><strong>${esc(t)}</strong>${esc(q)}</button>`).join('')}</div>
      <p class="muted tiny">Lo que ve el asistente depende de tu rol (${esc(datos.rolInfo.nombre || '')}). Verificá las cifras importantes antes de decidir; en temas impositivos o legales, consultá a tu contador o abogado.</p>
    </div>`;
  }

  SALUD.vistas.asistente = {
    titulo: 'Asistente IA',
    modulo: null,
    /** Abre el asistente y hace la pregunta (desde cualquier pantalla). */
    preguntar(q) {
      const s = st();
      if (s.enviando) { root.location.hash = '#asistente'; return; }
      s.convId = null;
      s.vista = [];
      root.location.hash = '#asistente';
      setTimeout(() => enviar(q), 60);
    },
    render() {
      const s = st();
      if (s.convs == null && datos.modo === 'servidor') { s.convs = []; cargarConvs(); }
      const msgs = s.vista.map((m) => (m.rol === 'usuario'
        ? `<div class="ia-msg is-user">${esc(m.texto)}</div>`
        : `<div class="ia-msg is-bot">${burbujaBot(m, false)}</div>`)).join('');
      const actual = s.actual ? `<div class="ia-msg is-bot" id="ia-actual">${burbujaBot(s.actual, true)}</div>` : '';
      const convs = datos.modo === 'servidor'
        ? (s.convs || []).map((c) => `<div class="row" style="gap:2px;flex-wrap:nowrap"><button type="button" class="ia-conv${c.id === s.convId ? ' is-active' : ''}" data-action="abrir" data-id="${c.id}" title="${esc(c.titulo)}">${icon('history', 'i-sm')}<span class="t">${esc(c.titulo)}</span></button>${ui.iconBtn('borrar-conv', 'trash', 'Eliminar conversación', `data-id="${c.id}"`)}</div>`).join('') || '<p class="muted small" style="padding:8px">Tus consultas aparecerán acá.</p>'
        : '<p class="muted small" style="padding:8px">En la demostración no se guardan conversaciones.</p>';
      return `
        <div class="ia-layout">
          <aside class="ia-side">
            <button class="btn btn-sm btn-primary w-full" data-action="nueva"${s.enviando ? ' disabled' : ''}>${icon('plus', 'i-sm')} Nueva consulta</button>
            <p class="side-label" style="margin:10px 6px 4px">Conversaciones</p>
            <div class="ia-convs">${convs}</div>
            ${datos.ia.disponible ? `<p class="muted tiny" style="padding:6px">Modelo: ${esc(datos.ia.modelo || 'Claude')}</p>` : ''}
          </aside>
          <section class="ia-main">
            <div class="ia-msgs" id="ia-msgs">${msgs || actual ? msgs + actual : bienvenida()}</div>
            <form class="ia-compose">
              <textarea class="textarea" id="ia-input" rows="1" placeholder="${datos.ia.disponible ? 'Escribí tu consulta… (Enter para enviar, Shift + Enter para nueva línea)' : 'El asistente no está disponible'}"${datos.ia.disponible ? '' : ' disabled'} aria-label="Consulta"></textarea>
              ${s.enviando ? `<button type="button" class="btn btn-icon" data-action="detener" title="Detener" aria-label="Detener">${icon('stop')}</button>` : `<button type="button" class="btn btn-primary btn-icon" data-action="enviar" title="Enviar" aria-label="Enviar"${datos.ia.disponible ? '' : ' disabled'}>${icon('send')}</button>`}
            </form>
          </section>
        </div>`;
    },
    montar() {
      const t = document.getElementById('ia-input');
      if (!t) return;
      const ajustar = () => { t.style.height = 'auto'; t.style.height = `${Math.min(180, t.scrollHeight)}px`; };
      t.value = st().borrador || '';
      ajustar();
      t.addEventListener('input', () => { st().borrador = t.value; ajustar(); });
      t.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          const v = t.value;
          st().borrador = '';
          enviar(v);
        }
      });
      if (!st().enviando && window.matchMedia('(min-width: 980px)').matches) t.focus({ preventScroll: true });
      bajar();
    },
    acciones: {
      enviar: () => { const t = document.getElementById('ia-input'); if (!t) return; const v = t.value; st().borrador = ''; enviar(v); },
      detener: () => { const s = st(); if (s.control) s.control.abort(); },
      sug: (el) => enviar(el.dataset.q),
      nueva: () => abrir(null),
      abrir: (el) => abrir(el.dataset.id),
      'borrar-conv': async (el) => {
        if (!(await ui.confirm({ title: 'Eliminar conversación', message: 'Se borrará del servidor.', confirmLabel: 'Eliminar', danger: true }))) return;
        try {
          await datos.api(`/api/ia/conversaciones/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' });
          if (st().convId === el.dataset.id) { st().convId = null; st().vista = []; }
          cargarConvs();
        } catch (e) { ui.toast(e.message, 'warn'); }
      }
    }
  };
})(window);
