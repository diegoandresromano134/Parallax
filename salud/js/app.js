/* ==========================================================================
   Sistema de Gestión en Salud · Enrutador y armazón del panel
   ---------------------------------------------------------------------------
   Rutas por hash (#vista o #vista-sub). Cada vista registrada en
   SALUD.vistas expone: { titulo, modulo, render(ctx), acciones, cambios,
   entradas, montar(ctx) }. Las vistas de un módulo que el rol no ve se
   ocultan del menú y muestran un aviso si se abren por enlace.
   ========================================================================== */
(function (root) {
  'use strict';

  const { util, ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, modelo, calculos: calc } = SALUD;
  const vistas = SALUD.vistas;
  const doc = document;
  const $ = (s) => doc.querySelector(s);
  const viewEl = $('#view');
  const estado = {};
  let actual = null;
  let ruta = '';
  let sub = '';

  function leerHash() {
    const raw = (root.location.hash || '#inicio').replace(/^#\/?/, '').split('?')[0];
    const [nombre, ...resto] = raw.split('-');
    return { nombre: nombre || 'inicio', sub: resto.join('-') };
  }

  // Algunos roles tienen su propia pantalla de entrada y su propio menú (modelo.ROLES[rol].inicio y .menu).
  // Lo que no está en su menú sigue abriéndose desde los enlaces de sus pantallas, como antes.
  const inicioDelRol = () => { const r = datos.rolInfo.inicio; return r && vistas[r] ? r : ''; };

  function ctx() {
    return {
      sub,
      state: (estado[ruta] = estado[ruta] || {}),
      render,
      ir: (hash) => { root.location.hash = hash; }
    };
  }

  /** Si el usuario puede ver la pantalla actual. Una vista puede decidirlo por pestaña (accesible(sub)); si no, manda su módulo. */
  const accesible = () => (actual.accesible ? actual.accesible(sub) : !actual.modulo || datos.puede(actual.modulo));

  function contenido() {
    if (!accesible()) return h.pagina({ titulo: actual.titulo }) + h.bloqueo(actual.modulo && datos.puede(actual.modulo) ? null : actual.modulo);
    return actual.render(ctx());
  }

  /**
   * Reemplaza el contenido de la vista. Al sacar un campo con un valor escrito y sin confirmar, el navegador
   * dispara su «change» en medio del reemplazo; si ese manejador pide otro render, se hace en el cuadro
   * siguiente (un render anidado dentro del reemplazo rompe la página y se pierde lo que se escribía).
   */
  let reemplazando = false;
  function pintar(html) {
    reemplazando = true;
    try { viewEl.innerHTML = html; } finally { reemplazando = false; }
  }

  /**
   * Lo que se está escribiendo en un campo de texto se confirma con su «change» (al salir del campo). Si la
   * vista se vuelve a dibujar mientras tanto (por ejemplo, llega la sincronización), primero se confirma lo
   * escrito: el campo nuevo sale con ese texto y el cursor queda donde estaba, en lugar de volver al valor
   * anterior. El render que pida ese manejador va al cuadro siguiente. Solo en las vistas que lo piden con
   * «confirmaLoEscrito» (Fichas); las demás siguen como estaban.
   */
  const CAMPO_DE_TEXTO = /^(text|search|email|tel|url|number|password)$/;
  function confirmarLoEscrito() {
    if (!actual.confirmaLoEscrito) return;
    const a = doc.activeElement;
    if (!a || !viewEl.contains(a) || !(a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && CAMPO_DE_TEXTO.test(a.type)))) return;
    if (a.value === a.defaultValue) return;
    reemplazando = true;
    try { a.dispatchEvent(new Event('change', { bubbles: true })); } finally { reemplazando = false; }
  }

  function render() {
    if (!actual) return;
    if (reemplazando) { programarRender(); return; }
    confirmarLoEscrito();
    const activo = doc.activeElement;
    const keepId = activo && viewEl.contains(activo) && activo.id ? activo.id : null;
    const sel = keepId && 'selectionStart' in activo ? activo.selectionStart : null;
    const y = root.scrollY;
    pintar(contenido());
    if (keepId) {
      const el = doc.getElementById(keepId);
      if (el) {
        el.focus({ preventScroll: true });
        if (sel != null && el.setSelectionRange) { try { el.setSelectionRange(sel, sel); } catch (e) { /* sin selección */ } }
      }
    }
    root.scrollTo(0, y);
    if (actual.montar && accesible()) actual.montar(ctx());
    contadores();
  }

  let pendiente = 0;
  function programarRender() {
    if (pendiente) return;
    pendiente = requestAnimationFrame(() => { pendiente = 0; render(); });
  }

  function navegar() {
    const r = leerHash();
    const siguiente = vistas[r.nombre] ? r.nombre : 'inicio';
    // Un rol con pantalla propia entra directo a ella (también desde una dirección vieja o mal escrita)
    if (siguiente === 'inicio' && inicioDelRol()) { root.location.replace(`#${inicioDelRol()}`); return; }
    // Otra vista u otra página de la misma (por ejemplo, del tablero a una Ficha): se empieza desde arriba
    const cambio = siguiente !== ruta || r.sub !== sub;
    ruta = siguiente;
    sub = r.sub;
    actual = vistas[ruta];
    doc.title = `${actual.titulo} · ${(datos.config().empresa || {}).nombre || 'Sistema de Gestión en Salud'}`;
    $('#page-crumb').textContent = actual.titulo;
    $('#crumb-modulo').textContent = actual.modulo ? modelo.MODULOS[actual.modulo].corto || modelo.MODULOS[actual.modulo].nombre : 'Gestión';
    doc.querySelectorAll('.side-link').forEach((a) => {
      // Un enlace con data-sub marca solo esa sección; el principal, el resto de la ruta
      const on = a.dataset.route === ruta && (a.dataset.sub ? a.dataset.sub === sub : !doc.querySelector(`.side-link[data-route="${ruta}"][data-sub="${sub}"]:not([hidden])`));
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    doc.body.classList.remove('side-open');
    ui.close();
    pintar(contenido());
    if (actual.montar && accesible()) actual.montar(ctx());
    contadores();
    if (cambio) { root.scrollTo(0, 0); viewEl.focus({ preventScroll: true }); }
  }

  /* ---------- Indicadores del menú ---------- */
  function contar(id, n) {
    const el = $(id);
    if (!el) return;
    el.textContent = n;
    el.hidden = !n;
  }
  function contadores() {
    const hoy = calc.fechas.hoy();
    const db = datos.db;
    if (db.gastos) contar('#count-gastos', calc.porPagar(db, hoy).items.filter((x) => x.estado.estado === 'vencido').length);
    if (db.ventas) contar('#count-ventas', calc.porCobrar(db, hoy).morosos.length);
    if (db.oportunidades) contar('#count-crm', db.oportunidades.filter((o) => !['ganado', 'perdido'].includes(o.etapa) && o.proximaFecha && o.proximaFecha < hoy).length);
    contar('#count-tareas', (db.tareas || []).filter((t) => !t.hecha && t.fecha && t.fecha <= hoy).length);
    if (db.listasValores) contar('#count-prestadores', db.listasValores.filter((l) => l.estado === 'pendiente').length + (db.habilitaciones || []).filter((x) => x.vencimiento && x.vencimiento < hoy).length);
    if (db.firmas && datos.puede('direccionMedica')) contar('#count-firmas', db.firmas.filter((f) => f.estado === 'pendiente').length);
    // Credenciales: renovaciones pendientes + papeles de la familia esperando validación
    if (db.renovacionesCredencial) contar('#count-credenciales', db.renovacionesCredencial.filter((r) => r.estado === 'pendiente').length + (db.papelesCredencial || []).filter((p) => p.estado === 'recibido').length);
    if (db.notificacionesLegales && datos.puede('legal')) contar('#count-legales', db.notificacionesLegales.filter((n) => n.estado === 'nueva').length);
    if (db.autorizaciones && datos.puede('prestacional')) contar('#count-autorizaciones', db.autorizaciones.filter((x) => x.estado === 'pendiente').length);
    if (db.consultasTele && datos.puede('telemedicina')) contar('#count-tele', db.consultasTele.filter((x) => x.estado === 'en_espera').length);
    if (db.fichas && datos.puede('ventas')) {
      const broker = !!(SALUD.modelo.rolDe(datos.rol) || {}).broker;
      contar('#count-fichas', broker ? db.fichas.filter((f) => f.estado === 'observada').length : db.fichas.filter((f) => f.estado === 'enviada' || (SALUD.modelo.firmaMedica(datos.rol) && ['auditoria_medica', 'firma_medico'].includes(f.estado))).length);
      // La consulta normativa es del equipo de Auditoría: el broker no la ve (lo demás lo decide armarMenu)
      if (broker) document.querySelectorAll('[data-staff]').forEach((a) => { a.hidden = true; });
    }
    if (db.liquidaciones) contar('#count-liquidaciones', db.liquidaciones.filter((q) => q.estado === 'Borrador' || q.estado === 'En revisión').length);
  }

  // El texto de un enlace del menú (sin el ícono ni el contador)
  const textoDe = (a) => Array.from(a.childNodes).find((n) => n.nodeType === 3 && n.textContent.trim());
  function armarMenu() {
    const nav = doc.querySelector('.side-nav');
    const broker = !!datos.rolInfo.broker;
    // Un enlace se ve si el rol tiene su módulo (data-modulo), si es para su rol (data-roles)
    // y si no es del equipo interno cuando entra un broker (data-staff)
    const permitido = (el) => (!el.dataset.modulo || datos.puede(el.dataset.modulo))
      && (!el.dataset.roles || el.dataset.roles.split(' ').includes(datos.rol))
      && !(broker && el.hasAttribute('data-staff'));
    // Lo que agregó el menú propio del rol anterior (títulos, orden y nombres) vuelve a como estaba
    nav.querySelectorAll('[data-menu-rol]').forEach((el) => el.remove());
    nav.querySelectorAll('.side-link, .side-label').forEach((el) => {
      el.style.order = '';
      const t = textoDe(el);
      if (t && el.dataset.textoOriginal) t.textContent = el.dataset.textoOriginal;
    });
    const menu = datos.rolInfo.menu;
    if (menu) {
      // Menú propio del rol: solo esos enlaces, agrupados con sus títulos y en ese orden
      nav.querySelectorAll('.side-link, .side-label').forEach((el) => { el.hidden = true; });
      let orden = 0;
      menu.forEach((g) => {
        const items = g.items.map((it) => {
          const x = typeof it === 'string' ? { href: it } : it;
          // Por sección (data-route y data-sub), no por href: el de «Inicio» cambia según el rol
          const [r, ...resto] = x.href.split('-');
          const sb = resto.join('-');
          // El primero que el rol puede ver (una misma sección puede tener un enlace por área, como el Padrón General)
          const a = Array.from(nav.querySelectorAll(`.side-link[data-route="${r}"]${sb ? `[data-sub="${sb}"]` : ':not([data-sub])'}`)).find(permitido);
          return a ? { a, texto: x.texto } : null;
        }).filter(Boolean);
        if (!items.length) return;
        const p = doc.createElement('p');
        p.className = 'side-label';
        p.dataset.menuRol = '';
        p.textContent = g.titulo;
        p.style.order = String(orden++);
        nav.appendChild(p);
        items.forEach(({ a, texto }) => {
          a.hidden = false;
          a.style.order = String(orden++);
          const t = textoDe(a);
          if (texto && t) { if (!a.dataset.textoOriginal) a.dataset.textoOriginal = t.textContent; t.textContent = ` ${texto} `; }
        });
      });
    } else {
      nav.querySelectorAll('.side-link, .side-label').forEach((el) => { el.hidden = !permitido(el); });
    }
    // El logo y «Inicio» llevan a la pantalla de entrada del rol
    doc.querySelectorAll('.brand, .side-link[data-route="inicio"]').forEach((a) => a.setAttribute('href', `#${inicioDelRol() || 'inicio'}`));
    const emp = datos.config().empresa || {};
    $('#brand-nombre').textContent = emp.nombre || 'Gestión en Salud';
    $('#brand-tag').textContent = 'Sistema de Gestión en Salud';
    const u = datos.usuario;
    const chip = $('.user-chip');
    if (datos.modo === 'demo') {
      // En la demostración se puede ver el sistema como cualquier rol, sin salir
      chip.classList.add('is-demo');
      chip.innerHTML = `<svg class="i i-sm" aria-hidden="true"><use href="#i-user"/></svg><label for="rol-demo" class="hide-sm">Ver como</label><select id="rol-demo" class="rol-demo" aria-label="Ver el sistema como">${Object.entries(modelo.ROLES).map(([k, r]) => `<option value="${k}"${k === u.rol ? ' selected' : ''}>${util.esc(r.nombre)}</option>`).join('')}</select>`;
    } else {
      // El nombre lleva a «Mi cuenta» (contraseña y verificación en 2 pasos): algunos roles no tienen Configuración en su menú
      const nombreEl = $('#user-name');
      nombreEl.textContent = '';
      const enlace = doc.createElement('a');
      enlace.href = '#configuracion-cuenta';
      enlace.className = 'user-link';
      enlace.title = 'Mi cuenta: contraseña y verificación en 2 pasos';
      enlace.textContent = u.nombre || u.usuario;
      nombreEl.appendChild(enlace);
      $('#user-rol').textContent = datos.rolInfo.nombre || u.rol;
    }
    doc.body.classList.toggle('modo-simulador', !!datos.simulador);
    const pill = $('#env-pill');
    if (datos.modo === 'servidor') pill.innerHTML = `<span class="dot"></span><span>Conectado al servidor${datos.soloLectura ? ' · solo lectura' : ''}</span>`;
    else pill.innerHTML = `<span class="dot" style="background:var(--amber);box-shadow:none"></span><span>${datos.simulador ? 'Simulador · datos de ejemplo en este navegador' : 'Demostración · datos en este navegador'}</span>`;
  }

  function reloj() {
    const d = new Date();
    $('#clock').textContent = `${util.fmtDayShort(util.todayStr(d))} · ${util.pad(d.getHours())}:${util.pad(d.getMinutes())}`;
  }

  /* ---------- Delegación de eventos de las vistas ---------- */
  viewEl.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (!a || !viewEl.contains(a)) return;
    const fn = actual.acciones && actual.acciones[a.dataset.action];
    if (fn) { e.preventDefault(); fn(a, e, ctx()); }
  });
  viewEl.addEventListener('change', (e) => {
    const a = e.target.closest('[data-change]');
    if (!a) return;
    const fn = actual.cambios && actual.cambios[a.dataset.change];
    if (fn) fn(a, e, ctx());
  });
  viewEl.addEventListener('submit', (e) => e.preventDefault());
  const demoras = {};
  viewEl.addEventListener('input', (e) => {
    const a = e.target.closest('[data-input]');
    if (!a) return;
    const fn = actual.entradas && actual.entradas[a.dataset.input];
    if (!fn) return;
    clearTimeout(demoras[a.dataset.input]);
    demoras[a.dataset.input] = setTimeout(() => fn(a, e, ctx()), 180);
  });
  viewEl.addEventListener('keydown', (e) => {
    const a = e.target.closest('[data-enter]');
    if (!a || e.key !== 'Enter' || e.shiftKey) return;
    const fn = actual.acciones && actual.acciones[a.dataset.enter];
    if (fn) { e.preventDefault(); fn(a, e, ctx()); }
  });

  doc.addEventListener('change', (e) => {
    if (e.target.id !== 'rol-demo') return;
    // Es como entrar con otro usuario: cada pantalla arranca de cero (sin los filtros ni lo abierto por el rol anterior)
    Object.keys(estado).forEach((k) => { delete estado[k]; });
    datos.cambiarRolDemo(e.target.value);
    if (SALUD.chatWidget) SALUD.chatWidget.reiniciar(); // el chat pasa a ser el de la otra persona
    ui.toast(`Ahora ves el sistema como ${datos.rolInfo.nombre}.`);
    // Un rol con pantalla de entrada propia empieza en ella
    if (inicioDelRol()) { if (ruta !== inicioDelRol() || sub) root.location.hash = `#${inicioDelRol()}`; }
    else if (actual && !accesible()) root.location.hash = sub && (!actual.modulo || datos.puede(actual.modulo)) ? `#${ruta}` : '#inicio';
    // Una Ficha o una pestaña del rol anterior puede no ser del nuevo: vuelve a la pantalla principal de esa sección
    // (salvo en las vistas que deciden por pestaña quién la ve, como el importador del padrón)
    else if (sub && !actual.accesible) root.location.hash = `#${ruta}`;
  });

  doc.addEventListener('click', (e) => {
    const g = e.target.closest('[data-action-global]');
    if (!g) return;
    const act = g.dataset.actionGlobal;
    if (act === 'open-side') doc.body.classList.add('side-open');
    if (act === 'close-side') doc.body.classList.remove('side-open');
    if (act === 'logout') datos.salir();
  });

  /* ---------- Adjuntos (en vistas y en ventanas) ---------- */
  async function subir(files, entidad, id, categoria) {
    for (const f of files) {
      try {
        await datos.subirArchivo(f, { entidad, entidadId: id, categoria });
        ui.toast(`«${f.name}» adjuntado.`);
      } catch (ex) { ui.toast(ex.message, 'warn'); }
    }
    h.refrescarAdjuntos(entidad, id);
  }
  doc.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-doc]');
    if (!b) return;
    e.preventDefault();
    const d = datos.get('documentos', b.dataset.docId);
    if (!d) return;
    try {
      if (b.dataset.doc === 'ver') await datos.abrirArchivo(d);
      if (b.dataset.doc === 'bajar') await datos.abrirArchivo(d, true);
      if (b.dataset.doc === 'borrar') {
        // La confirmación reemplaza el contenido de la ventana: se pregunta en línea
        if (!b.classList.contains('is-confirm')) {
          b.classList.add('is-confirm', 'btn-danger');
          b.title = 'Hacé clic otra vez para eliminar';
          ui.toast('Hacé clic otra vez en el ícono para confirmar la eliminación.', 'warn');
          setTimeout(() => b.classList.remove('is-confirm', 'btn-danger'), 4000);
          return;
        }
        await datos.eliminarArchivo(d);
        ui.toast('Archivo eliminado.');
        h.refrescarAdjuntos(b.dataset.entidad, b.dataset.entidadId);
      }
    } catch (ex) { ui.toast(ex.message, 'warn'); }
  });
  doc.addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-subir]');
    if (!inp || !inp.files.length) return;
    const zona = inp.closest('.upload-zone');
    const cat = zona && zona.querySelector('[data-subir-cat]');
    subir(Array.from(inp.files), inp.dataset.subir, inp.dataset.subirId, cat ? cat.value : 'Otro');
    inp.value = '';
  });
  ['dragover', 'dragleave', 'drop'].forEach((tipo) => doc.addEventListener(tipo, (e) => {
    const z = e.target.closest && e.target.closest('[data-drop]');
    if (!z) return;
    e.preventDefault();
    z.classList.toggle('is-drag', tipo === 'dragover');
    if (tipo === 'drop' && e.dataTransfer.files.length) {
      const cat = z.querySelector('[data-subir-cat]');
      subir(Array.from(e.dataTransfer.files), z.dataset.drop, z.dataset.dropId, cat ? cat.value : 'Otro');
    }
  }));

  /* ---------- Reactividad ---------- */
  datos.on((origen) => {
    if (doc.getElementById('modal').open && origen === 'externo') return; // no interrumpir una edición
    programarRender();
    if (origen === 'externo') armarMenu();
  });
  root.addEventListener('hashchange', navegar);
  SALUD.app = { render: programarRender, estado, navegar };

  /* ---------- Arranque ---------- */
  viewEl.innerHTML = '<div class="empty" style="padding:80px 0">Cargando…</div>';
  datos.iniciar({ alError: (m) => ui.toast(m, 'warn') })
    .then((u) => {
      if (!u) return;
      doc.body.classList.add('is-ready');
      armarMenu();
      reloj();
      setInterval(reloj, 15000);
      navegar();
      // Chat interno: disponible en todas las pantallas una vez iniciada la sesión
      if (SALUD.chatWidget) { try { SALUD.chatWidget.iniciar(); } catch (e) { console.error('Chat interno:', e); } }
      if (datos.modo === 'servidor') setInterval(() => { if (!doc.hidden && !doc.getElementById('modal').open) datos.sincronizar(); }, 20000);
      root.addEventListener('beforeunload', (e) => { if (datos.pendientes) { e.preventDefault(); e.returnValue = ''; } });
    })
    .catch((e) => {
      console.error(e);
      viewEl.innerHTML = `<div class="empty" style="padding:80px 0">No se pudieron cargar los datos: ${util.esc(e.message)}</div>`;
    });

  void icon;
})(window);
