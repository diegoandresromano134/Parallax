/* ==========================================================================
   Sistema de Gestión en Salud · Vista: App del afiliado (vista previa)
   ---------------------------------------------------------------------------
   Muestra lo que ve el afiliado en la App móvil, con los mismos componentes:
   · Carrusel apilado del grupo familiar (swipe en bucle).
   · QR dinámico y token de seguridad (necesitan conexión).
   · Modo sin conexión: la credencial se guarda cifrada (AES-GCM, clave no
     exportable guardada en el dispositivo) y se puede mostrar sin señal.
   · Credencial vencida: «Actualizá tus datos» → pedido de renovación que
     revisa Comercial (no hay reactivación automática).
   · Inicio, Cartilla, Trámites, Salud y Telemedicina: js/app-pantallas.js.
   · La App de una persona se abre buscándola por CUIL/CUIT o DNI, nunca por
     nombre (js/core/app-buscar.js); abajo queda una tarjeta con sus datos.
   La App instalada hace lo mismo contra la API /api/app/v1 (ver docs).
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const C = SALUD.credenciales;
  const esc = h.esc;
  const svc = () => SALUD.credServicio;
  const UI = () => SALUD.credUI;
  const CLAVE_CACHE = (id) => `gestion-salud.app.cache.${id}`;

  /* ---------- Caché cifrada (modo sin conexión) ---------- */
  const subtle = root.crypto && root.crypto.subtle;
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function claveDispositivo() {
    let k = null;
    try { k = await datos.archivosLocales.leer('app-clave-cache'); } catch (e) { k = null; }
    if (k) return k;
    k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); // no exportable
    try { await datos.archivosLocales.guardar('app-clave-cache', k); } catch (e) { /* queda solo en esta sesión */ }
    return k;
  }
  async function guardarCache(afiliadoId, paquete) {
    if (!subtle) return false;
    try {
      const iv = root.crypto.getRandomValues(new Uint8Array(12));
      const cifrado = await subtle.encrypt({ name: 'AES-GCM', iv }, await claveDispositivo(), new TextEncoder().encode(JSON.stringify(paquete)));
      root.localStorage.setItem(CLAVE_CACHE(afiliadoId), JSON.stringify({ iv: b64(iv), datos: b64(cifrado), guardado: new Date().toISOString() }));
      return true;
    } catch (e) { return false; }
  }
  async function leerCache(afiliadoId) {
    if (!subtle) return null;
    try {
      const c = JSON.parse(root.localStorage.getItem(CLAVE_CACHE(afiliadoId)) || 'null');
      if (!c) return null;
      const plano = await subtle.decrypt({ name: 'AES-GCM', iv: deB64(c.iv) }, await claveDispositivo(), deB64(c.datos));
      return Object.assign(JSON.parse(new TextDecoder().decode(plano)), { guardado: c.guardado });
    } catch (e) { return null; }
  }

  /* ---------- Buscador por CUIL/CUIT o DNI (con miles de afiliados, un nombre trae homónimos) ---------- */
  const B = () => SALUD.appBuscar;
  const AUI = () => SALUD.credAltaUI;
  function buscarYCargar(ctx, texto) {
    const st = ctx.state;
    const r = B().buscar(datos.db, texto);
    // Como al elegir a otra persona: su App arranca de cero, en Inicio
    const deCero = { pantalla: 'inicio', cache: null, d: null, tele: null, tramite: null, registro: null, cargado: null, doc: String(texto == null ? '' : texto).trim() };
    if (r.ok) Object.assign(st, deCero, { afiliadoId: r.afiliado.id, miembroId: r.miembroId, aviso: null });
    else Object.assign(st, deCero, { afiliadoId: null, miembroId: null, aviso: { motivo: r.motivo, texto: r.texto, ayuda: r.ayuda } });
    ctx.render();
  }
  function avisoBusqueda(av) {
    const no = av.motivo === 'no';
    return `<div class="app-aviso${no ? ' is-error' : ''}" role="status">${icon(no ? 'alert' : 'info', 'i-sm')}<div><strong>${esc(av.texto)}</strong>${av.ayuda ? `<span>${esc(av.ayuda)}</span>` : ''}</div></div>`;
  }
  /** Tarjeta de confirmación de la persona encontrada. */
  function tarjetaHallada(f) {
    const cob = f.cobertura;
    const chip = AUI() ? AUI().chipCobertura(cob) : `<span class="cob-chip tono-${esc(cob.tono)}"><i aria-hidden="true"></i>${esc(cob.texto)}</span>`;
    const dato = (dt, dd, ancho) => `<div${ancho ? ' class="is-ancho"' : ''}><dt>${dt}</dt><dd>${dd}</dd></div>`;
    return `<section class="app-hallado" aria-label="Afiliado encontrado">
      <p class="app-hallado-cab">${icon('check-circle', 'i-sm')} ${f.titular ? 'Afiliado encontrado: su App está en el celular.' : `Familiar encontrado: el celular muestra la App de su titular, ${esc(f.titularNombre)}.`}</p>
      <dl class="app-hallado-datos">
        ${dato('Nombre y apellido', `<strong>${esc(f.nombre)}</strong>${f.titular ? '' : `<span class="sub-line">${esc(f.vinculo)} · grupo familiar de ${esc(f.titularNombre)}</span>`}`, true)}
        ${dato('CUIL/CUIT', f.cuit ? `<span class="mono">${esc(f.cuit)}</span>` : '<span class="muted">Sin CUIL/CUIT cargado</span>')}
        ${dato('DNI', f.dni ? `<span class="mono">${esc(f.dni)}</span>` : '<span class="muted">—</span>')}
        ${dato('Unidad de negocio', esc(f.unidad))}
        ${dato('Grupo familiar', `${f.personas} ${f.personas === 1 ? 'persona' : 'personas'}<span class="sub-line">${f.familiares ? `Titular y ${f.familiares} ${f.familiares === 1 ? 'familiar' : 'familiares'}` : 'Solo el titular'}</span>`)}
        ${dato('Estado de cobertura', `${chip}${f.vence ? `<span class="sub-line">Credencial por vencer: vence el ${esc(h.fecha(f.vence))}.</span>` : ''}`, true)}
      </dl>
    </section>`;
  }

  const MENU = [['inicio', 'Inicio', 'grid'], ['credencial', 'Credencial', 'id-card'], ['cartilla', 'Cartilla', 'map-pin'], ['tramites', 'Trámites', 'file-check'], ['salud', 'Salud', 'heart']];

  /* ---------- Pantallas dentro del teléfono ---------- */
  function pantallaCredencial(st, a, tarjetas, solicitud) {
    const vencidas = tarjetas.filter((t) => t.estado === 'vencida');
    const banner = st.offline
      ? `<div class="app-banner is-offline">${icon('wifi', 'i-sm')} Sin conexión · mostrando la credencial guardada${st.cache ? ` el ${h.fechaHora(st.cache.guardado)}` : ''}</div>`
      : solicitud && solicitud.estado === 'pendiente' ? `<div class="app-banner">${icon('clock', 'i-sm')} Recibimos tus datos. Te avisamos cuando se reactive la credencial.</div>`
        : solicitud && solicitud.estado === 'rechazada' && vencidas.length ? `<div class="app-banner is-error">${icon('alert', 'i-sm')} No pudimos validar tus datos: ${esc(solicitud.motivoRechazo || '')}<button class="app-btn" data-action="app-renovar">Volver a enviar</button></div>`
          : vencidas.length ? `<div class="app-banner is-error">${icon('alert', 'i-sm')} ${vencidas.length === tarjetas.length ? 'Tu credencial venció.' : `${vencidas.length} ${vencidas.length === 1 ? 'credencial venció' : 'credenciales vencieron'}.`} Actualizá tus datos para reactivarla.<button class="app-btn" data-action="app-renovar">Actualizar mis datos</button></div>` : '';
    return `${st.offline || !SALUD.juridicoUI ? '' : SALUD.juridicoUI.aviso(a.id, { app: true })}${banner}
      <div class="app-carrusel" id="app-carrusel"></div>
      <div class="app-seg" role="tablist">
        <button role="tab" data-action="app-tab" data-tab="qr" class="${st.tab === 'qr' ? 'is-on' : ''}" aria-selected="${st.tab === 'qr'}">${icon('scan', 'i-sm')} QR</button>
        <button role="tab" data-action="app-tab" data-tab="token" class="${st.tab === 'token' ? 'is-on' : ''}" aria-selected="${st.tab === 'token'}">${icon('lock', 'i-sm')} Token</button>
      </div>
      <div class="app-seguridad" id="app-seguridad"></div>
      <p class="app-nota">Mostrale el QR al prestador o dictale el token. Nunca compartas el token por teléfono ni por mensaje.</p>`;
  }
  function pantallaRenovar(a) {
    const miembros = C.miembros(a);
    return `<div class="app-form">
      <button class="app-volver" data-action="app-volver">${icon('chevron-left', 'i-sm')} Volver</button>
      <h3>Actualizá tus datos</h3>
      <p class="app-nota">Para reactivar la credencial necesitamos confirmar tus datos de contacto y la declaración de salud de tu grupo familiar.</p>
      <label>Celular<input class="input" id="app-tel" value="${esc(a.telefono || '')}" inputmode="tel"></label>
      <label>Email<input class="input" id="app-email" value="${esc(a.email || '')}" type="email"></label>
      <label>Domicilio<input class="input" id="app-dom" value="${esc(a.domicilio || '')}"></label>
      <label>Localidad<input class="input" id="app-loc" value="${esc(a.localidad || '')}"></label>
      ${miembros.map((m) => { const s = (m.datos && m.datos.salud) || {}; return `<fieldset data-miembro="${esc(m.miembroId)}"><legend>${esc(m.nombre)} · ${esc(m.parentesco)}</legend>
        <label>Enfermedades o condiciones<input class="input" data-k="condiciones" value="${esc(s.condiciones || '')}" placeholder="Ninguna"></label>
        <label>Medicación habitual<input class="input" data-k="medicacion" value="${esc(s.medicacion || '')}" placeholder="Ninguna"></label>
        <label>Alergias<input class="input" data-k="alergias" value="${esc(s.alergias || '')}" placeholder="Ninguna"></label></fieldset>`; }).join('')}
      <label class="check"><input type="checkbox" id="app-confirmo"><span>Declaro que los datos son correctos y están actualizados.</span></label>
      <button class="app-btn is-primario" data-action="app-enviar">Enviar para validar</button>
    </div>`;
  }

  SALUD.vistas.appafiliado = {
    titulo: 'App del afiliado',
    modulo: 'comercial',
    render(ctx) {
      const st = ctx.state;
      st.tab = st.tab || 'qr';
      st.pantalla = st.pantalla || 'inicio';
      // La App se abre al encontrar a la persona por CUIL/CUIT o DNI: no hay una lista para elegir
      if (st.afiliadoId && !C.titularDe(datos.db, st.afiliadoId)) Object.assign(st, { afiliadoId: null, miembroId: null });
      const a = st.afiliadoId ? C.titularDe(datos.db, st.afiliadoId) : null;
      const hallado = a ? B().resumen(datos.db, a, st.miembroId || a.id, h.hoy()) : null;
      // Ejemplos de grupos sin un caso en Legales (con el mismo aviso legal que muestra la App)
      const ejemplos = B().ejemplos(datos.db, h.hoy(), { enLegales: (x) => !!SALUD.juridicoUI && SALUD.juridicoUI.estado(x.id).nivel !== 'ninguno' });
      const tarjetas = a ? C.tarjetas(datos.db, a, h.hoy()).filter((t) => t.credencialId) : [];
      const solicitud = a ? datos.all('renovacionesCredencial').filter((r) => r.afiliadoId === a.id).sort((x, y) => String(y.creadoEn).localeCompare(String(x.creadoEn)))[0] : null;
      const hora = new Date();
      return `
        ${h.pagina({ titulo: 'App del afiliado', sub: 'Vista previa de lo que ve el afiliado en la App móvil. Es la misma lógica que la App instalada usa por la API (/api/app/v1).' })}
        <div class="app-layout">
          <aside class="app-lado">
            <div class="field app-buscador" role="search">
              <label class="label" for="app-doc">Ver la App de…</label>
              <div class="app-buscador-fila">
                <input class="input mono" id="app-doc" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" maxlength="24" placeholder="CUIL/CUIT o DNI" value="${esc(st.doc || '')}" aria-describedby="app-doc-ayuda" data-input="app-doc" data-enter="app-buscar">
                <button type="button" class="btn btn-primary" data-action="app-buscar">${icon('search', 'i-sm')} Buscar</button>
              </div>
              <span class="hint" id="app-doc-ayuda">Solo por CUIL/CUIT o DNI, con o sin guiones ni puntos.</span>
            </div>
            ${ejemplos.length ? `<div class="app-ejemplos" role="group" aria-label="Ejemplos para probar"><span class="app-ejemplos-tit">Ejemplos para probar</span>${ejemplos.map((x) => `<button type="button" class="app-ejemplo tono-${esc(x.tono)}" data-action="app-ejemplo" data-doc="${esc(x.valor)}" title="Completa el buscador y carga la App"><i aria-hidden="true"></i>${esc(x.etiqueta)} · <span class="mono">${esc(x.valor)}</span></button>`).join('')}</div>` : ''}
            <div class="app-resultado" aria-live="polite">${hallado ? tarjetaHallada(hallado) : st.aviso ? avisoBusqueda(st.aviso) : ''}</div>
            <label class="switch mt"><input type="checkbox" data-change="app-offline"${st.offline ? ' checked' : ''}><span class="track"></span><span>Simular el teléfono sin señal</span></label>
            <ul class="app-claves">
              <li>${icon('swap', 'i-sm')} <span><strong>Deslizá la tarjeta a la izquierda</strong> para ver al cónyuge, después a cada hijo, y vuelve al titular.</span></li>
              <li>${icon('scan', 'i-sm')} <span><strong>QR dinámico:</strong> cambia cada ${C.config(datos.db).qrSegundos} s; el prestador lo escanea sin tipear.</span></li>
              <li>${icon('lock', 'i-sm')} <span><strong>Token de 6 dígitos:</strong> dura ${C.config(datos.db).tokenMinutos} min y sirve una sola vez.</span></li>
              <li>${icon('wifi', 'i-sm')} <span><strong>Sin señal:</strong> la credencial queda guardada cifrada en el teléfono; el token necesita conexión.</span></li>
              <li>${icon('calendar-x', 'i-sm')} <span><strong>Vencida:</strong> no se renueva sola; el afiliado actualiza sus datos y Comercial los valida.</span></li>
            </ul>
            <a class="btn btn-sm mt" href="#validador">${icon('scan', 'i-sm')} Probar el validador del prestador</a>
          </aside>
          <div class="app-telefono" role="region" aria-label="Vista previa de la App del afiliado">
            <div class="app-pantalla">
              <div class="app-estado"><span>${String(hora.getHours()).padStart(2, '0')}:${String(hora.getMinutes()).padStart(2, '0')}</span><span class="app-isla"></span><span>${st.offline ? `${icon('wifi', 'i-sm app-sin')} Sin señal` : `${icon('wifi', 'i-sm')} 5G`}</span></div>
              <header class="app-cab"><img src="img/icono.svg" alt="" width="26" height="26"><div><small>${esc((datos.config().empresa || {}).nombre || '')}</small><strong>${a ? `Hola, ${esc(a.nombre)}` : 'Mi credencial'}</strong></div></header>
              <div class="app-cuerpo">${!a ? '<p class="app-nota">Buscá al afiliado por CUIL/CUIT o DNI para ver su App.</p>' : st.pantalla === 'renovar' ? pantallaRenovar(a) : st.pantalla === 'enviado' ? `<div class="app-ok">${icon('check-circle')}<h3>¡Listo!</h3><p>Recibimos tus datos. Comercial los valida y te avisamos por email y WhatsApp cuando tu credencial esté activa de nuevo.</p><button class="app-btn" data-action="app-volver">Volver</button></div>` : st.pantalla === 'credencial' || st.offline ? pantallaCredencial(st, a, st.offline && st.cache ? st.cache.tarjetas : tarjetas, solicitud) : SALUD.appPantallas.render(st)}</div>
              <nav class="app-menu">${MENU.map(([p, txt, ic]) => `<button data-action="app-ir" data-p="${p}" class="${(st.pantalla === p || (p === 'inicio' && st.pantalla === 'tele') || (p === 'credencial' && ['renovar', 'enviado'].includes(st.pantalla))) ? 'is-on' : ''}"${st.offline && p !== 'credencial' ? ' disabled' : ''}>${icon(ic, 'i-sm')}${txt}</button>`).join('')}</nav>
            </div>
          </div>
        </div>`;
    },
    async montar(ctx) {
      const st = ctx.state;
      const a = st.afiliadoId ? C.titularDe(datos.db, st.afiliadoId) : null;
      if (a && st.pantalla !== 'credencial' && !st.offline && !['renovar', 'enviado'].includes(st.pantalla)) { SALUD.appPantallas.montar(ctx); return; }
      if (!a || (st.pantalla !== 'credencial' && !st.offline)) return;
      const enLinea = C.tarjetas(datos.db, a, h.hoy()).filter((t) => t.credencialId);
      let tarjetas = enLinea;
      if (st.offline) {
        if (!st.cache || st.cache.afiliadoId !== a.id) {
          const c = await leerCache(a.id);
          st.cache = c ? Object.assign(c, { afiliadoId: a.id }) : { afiliadoId: a.id, tarjetas: [], guardado: '' };
          ctx.render();
          return;
        }
        tarjetas = st.cache.tarjetas;
      } else {
        // Con conexión, la App guarda la credencial cifrada para poder mostrarla sin señal
        guardarCache(a.id, { tarjetas: enLinea });
        st.cache = null;
      }
      const el = document.getElementById('app-carrusel');
      if (!el) return;
      if (!tarjetas.length) { el.innerHTML = `<p class="app-nota">${st.offline ? 'No hay una credencial guardada en este teléfono: abrí la App una vez con conexión.' : 'Sin credenciales emitidas.'}</p>`; return; }
      st.sel = st.sel || {};
      const seguridad = (t) => {
        const box = document.getElementById('app-seguridad');
        if (!box) return;
        if (st.offline) { box.innerHTML = `<div class="cred-token is-off">${icon('wifi', 'i-sm')} El ${st.tab === 'qr' ? 'QR' : 'token'} necesita conexión. Mostrá la credencial y tu DNI.</div>`; return; }
        if (!C.valida(t.estado)) { box.innerHTML = `<div class="cred-token is-off">${icon('lock', 'i-sm')} Credencial ${esc(C.etiqueta(t.estado).toLowerCase())}.</div>`; return; }
        if (st.tab === 'qr') { box.innerHTML = '<div class="cred-qr-caja" id="app-qr"></div>'; UI().qrVivo(document.getElementById('app-qr'), t.credencialId); } else UI().token(box, t.credencialId, { valida: true });
      };
      UI().carrusel(el, tarjetas, { empresa: (datos.config().empresa || {}).nombre || '', inicio: st.sel[a.id] || 0, onCambio: (i, t) => { st.sel[a.id] = i; st.actual = t; seguridad(t); } });
    },
    acciones: Object.assign({}, SALUD.appPantallas.acciones, {
      'app-ir': (el, e, ctx) => { Object.assign(ctx.state, { pantalla: el.dataset.p, tele: null, tramite: el.dataset.nuevo ? 'nuevo' : null, registro: null, ultimoTramite: null, ultimoRegistro: null }); SALUD.appPantallas.recargar(ctx); },
      'app-tab': (el, e, ctx) => { ctx.state.tab = el.dataset.tab; ctx.render(); },
      // Buscar (botón o Enter en el campo) y los ejemplos para probar, que completan el campo y cargan la App
      'app-buscar': (el, e, ctx) => { const i = document.getElementById('app-doc'); buscarYCargar(ctx, i ? i.value : ''); },
      'app-ejemplo': (el, e, ctx) => buscarYCargar(ctx, el.dataset.doc),
      'app-renovar': (el, e, ctx) => { ctx.state.pantalla = 'renovar'; ctx.render(); },
      'app-volver': (el, e, ctx) => { ctx.state.pantalla = 'credencial'; ctx.render(); },
      'app-enviar': async (el, e, ctx) => {
        const st = ctx.state;
        if (!document.getElementById('app-confirmo').checked) { ui.toast('Confirmá que los datos son correctos.', 'warn'); return; }
        const salud = {};
        document.querySelectorAll('.app-form fieldset[data-miembro]').forEach((fs) => { const o = {}; fs.querySelectorAll('[data-k]').forEach((i) => { o[i.dataset.k] = i.value.trim(); }); salud[fs.dataset.miembro] = o; });
        const contacto = { telefono: document.getElementById('app-tel').value.trim(), email: document.getElementById('app-email').value.trim(), domicilio: document.getElementById('app-dom').value.trim(), localidad: document.getElementById('app-loc').value.trim() };
        try { await svc().solicitar(st.afiliadoId, { contacto, salud, confirmo: true }, 'app'); st.pantalla = 'enviado'; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); }
      }
    }),
    cambios: {
      'app-offline': (el, e, ctx) => { Object.assign(ctx.state, { offline: el.checked, cache: null }); ctx.render(); }
    },
    // Lo que se va escribiendo queda guardado, para que no se borre si la pantalla se vuelve a dibujar
    entradas: {
      'app-doc': (el, e, ctx) => { ctx.state.doc = el.value; }
    }
  };
})(window);
