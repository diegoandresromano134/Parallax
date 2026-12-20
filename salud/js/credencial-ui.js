/* ==========================================================================
   Sistema de Gestión en Salud · Credencial digital: componentes de pantalla
   ---------------------------------------------------------------------------
   · tarjeta(t): la credencial con diseño de tarjeta (color por plan, chip,
     brillo, sello si no es válida y sello «PROVISORIA» con la cuenta
     regresiva de los 15 días para el grupo familiar).
   · carrusel(el, tarjetas): pila 3D del grupo familiar. Deslizando a la
     izquierda la tarjeta de adelante pasa atrás y aparece la siguiente;
     después del último integrante vuelve el titular (bucle). También con
     flechas, puntos y teclado.
   · qrSvg(texto) y qrVivo(el, credId): QR dinámico que se renueva solo.
   · token(el, credId): token numérico de un solo uso con cuenta regresiva.
   Lo usan la vista de Credenciales y la vista previa de la App del afiliado.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { util, icon, ui } = SALUD;
  const C = SALUD.credenciales;
  const esc = util.esc;
  const doc = root.document;
  const fecha = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
  const reducido = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Cuenta regresiva de la provisoria del grupo familiar (15 días corridos). */
  const faltan = (d) => (d == null ? '15 días' : d <= 0 ? 'Vence hoy' : d === 1 ? 'Falta 1 día' : `Faltan ${d} días`);

  /* ---------- Tarjeta ---------- */
  const TEMA = (clave) => (/plus|oro|gold/.test(clave) ? 'oro' : /integral|platino|plata/.test(clave) ? 'violeta' : /corporativo|empresa/.test(clave) ? 'pizarra' : 'turquesa');
  /** El plan, en partes que no se cortan por dentro: si no entra en un renglón, pasa a dos entre sus partes («Plan Care Salud ·» / «Génesis Híbrido»). */
  const planHtml = (texto) => texto.split(' · ').map((s, i, a) => `<span class="cred-plan-parte">${esc(i < a.length - 1 ? `${s} ·` : s)}</span>`).join(' ');
  function tarjeta(t, { empresa = '', i = 0, total = 1 } = {}) {
    const valida = C.valida(t.estado);
    const plan = t.plan ? `Plan ${t.plan.replace(/^plan\s+/i, '')}` : 'Sin plan';
    return `<article class="cred-card tema-${TEMA(t.planClave)}${valida ? '' : ' no-valida'}" data-i="${i}" aria-label="Credencial ${i + 1} de ${total}: ${esc(t.nombre)}, ${esc(t.parentesco)}${valida ? '' : `, ${esc(C.etiqueta(t.estado))}`}">
      <span class="cred-brillo" aria-hidden="true"></span>
      <header class="cred-top">
        <span class="cred-marca"><img src="img/icono.svg" alt="" width="22" height="22"><span title="${esc(empresa || 'Mi empresa de salud')}">${esc(empresa || 'Mi empresa de salud')}</span></span>
        <span class="cred-plan" title="${esc(plan)}"><span class="cred-plan-caja">${planHtml(plan)}</span></span>
      </header>
      <div class="cred-medio"><span class="cred-chip" aria-hidden="true"></span>${icon('wifi', 'cred-nfc')}<span class="cred-parentesco">${esc(t.parentesco)}</span></div>
      <div class="cred-nombre">${esc(t.nombre)}</div>
      <div class="cred-numero">${esc(t.numero || 'Sin emitir')}</div>
      <dl class="cred-datos">
        <div><dt>Ingreso</dt><dd>${fecha(t.ingreso)}</dd></div>
        <div><dt>Vence</dt><dd>${fecha(t.vencimiento)}</dd></div>
        <div class="cred-os"><dt>Obra social de origen</dt><dd>${esc(t.obraSocialOrigen || '—')}</dd></div>
      </dl>
      ${valida ? '' : `<span class="cred-sello">${esc(C.etiqueta(t.estado))}</span>`}
      ${valida && t.provisoria ? `<span class="cred-sello is-provisoria">Provisoria<small>${esc(faltan(t.provisoria.dias))}</small></span>` : ''}
    </article>`;
  }

  /* ---------- Carrusel apilado ---------- */
  /**
   * @param {HTMLElement} el contenedor
   * @param {object[]} tarjetas
   * @param {{empresa?: string, inicio?: number, onCambio?: (i, t) => void}} opts
   */
  function carrusel(el, tarjetas, { empresa = '', inicio = 0, onCambio } = {}) {
    const n = tarjetas.length;
    if (!n) { el.innerHTML = ui.empty('No hay integrantes con credencial.', 'id-card'); return null; }
    let actual = ((inicio % n) + n) % n;
    el.innerHTML = `<div class="cred-carrusel${n === 1 ? ' es-unica' : ''}" tabindex="0" role="region" aria-roledescription="carrusel" aria-label="Credenciales del grupo familiar. Flechas izquierda y derecha para cambiar.">
        <div class="cred-pila">${tarjetas.map((t, i) => tarjeta(t, { empresa, i, total: n })).join('')}</div>
        ${n > 1 ? `<div class="cred-nav">
          <button type="button" class="btn btn-icon btn-sm btn-ghost" data-cred="anterior" aria-label="Integrante anterior">${icon('chevron-left')}</button>
          <span class="cred-puntos" role="tablist">${tarjetas.map((t, i) => `<button type="button" class="cred-punto" data-cred-ir="${i}" role="tab" aria-label="${esc(t.parentesco)}: ${esc(t.nombre)}"></button>`).join('')}</span>
          <button type="button" class="btn btn-icon btn-sm btn-ghost" data-cred="siguiente" aria-label="Integrante siguiente">${icon('chevron-right')}</button>
        </div>
        <p class="cred-ayuda">${icon('swap', 'i-sm')} Deslizá a la izquierda para ver al siguiente integrante</p>` : ''}
        <p class="cred-vivo" aria-live="polite"></p>
      </div>`;
    const raiz = el.querySelector('.cred-carrusel');
    const pila = el.querySelector('.cred-pila');
    const cards = Array.from(el.querySelectorAll('.cred-card'));
    let ocupado = false;

    function posicionar() {
      cards.forEach((c, i) => {
        const pos = (i - actual + n) % n;
        c.style.setProperty('--pos', String(pos));
        c.dataset.pos = String(pos);
        c.style.zIndex = String(n - pos);
        c.toggleAttribute('inert', pos !== 0);
        c.setAttribute('aria-hidden', pos !== 0 ? 'true' : 'false');
      });
      el.querySelectorAll('.cred-punto').forEach((p, i) => { p.classList.toggle('is-activo', i === actual); p.setAttribute('aria-selected', String(i === actual)); });
      el.querySelector('.cred-vivo').textContent = `${tarjetas[actual].parentesco}: ${tarjetas[actual].nombre} (${actual + 1} de ${n})`;
      if (onCambio) onCambio(actual, tarjetas[actual]);
    }
    const esperar = (ms) => new Promise((r) => setTimeout(r, reducido() ? 0 : ms));
    /** Adelante → atrás de la pila: aparece el siguiente integrante (al final, vuelve el titular). */
    async function siguiente() {
      if (ocupado || n < 2) return;
      ocupado = true;
      const frente = cards[actual];
      frente.style.transform = '';
      frente.classList.add('is-saliendo');
      await esperar(260);
      actual = (actual + 1) % n;
      frente.classList.remove('is-saliendo');
      posicionar();
      await esperar(200);
      ocupado = false;
    }
    /** La última de la pila vuelve adelante entrando desde la izquierda. */
    async function anterior() {
      if (ocupado || n < 2) return;
      ocupado = true;
      const previa = cards[(actual - 1 + n) % n];
      previa.classList.add('sin-transicion', 'is-saliendo');
      previa.style.zIndex = String(n + 1);
      void previa.offsetWidth; // aplica la posición de salida antes de animar la entrada
      previa.classList.remove('sin-transicion', 'is-saliendo');
      actual = (actual - 1 + n) % n;
      posicionar();
      await esperar(420);
      ocupado = false;
    }
    function ir(i) {
      if (i === actual || ocupado) return;
      actual = ((i % n) + n) % n;
      posicionar();
    }

    // Arrastre (mouse, dedo o lápiz) sobre la tarjeta de adelante
    let ini = null;
    pila.addEventListener('pointerdown', (e) => {
      const c = e.target.closest('.cred-card');
      if (!c || c.dataset.pos !== '0' || ocupado || e.button !== 0) return;
      ini = { x: e.clientX, y: e.clientY, c, id: e.pointerId, dx: 0 };
      c.classList.add('is-arrastrando');
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* nada */ }
    });
    pila.addEventListener('pointermove', (e) => {
      if (!ini || e.pointerId !== ini.id) return;
      ini.dx = e.clientX - ini.x;
      const dy = (e.clientY - ini.y) * 0.15;
      ini.c.style.transform = `translate3d(${ini.dx}px, ${dy}px, 0) rotateY(${ini.dx * 0.04}deg) rotateZ(${ini.dx * 0.03}deg)`;
    });
    const soltar = (e) => {
      if (!ini || (e && e.pointerId !== ini.id)) return;
      const { c, dx } = ini;
      ini = null;
      c.classList.remove('is-arrastrando');
      if (n > 1 && dx < -70) { siguiente(); return; }
      if (n > 1 && dx > 70) { c.style.transform = ''; anterior(); return; }
      c.style.transform = '';
    };
    pila.addEventListener('pointerup', soltar);
    pila.addEventListener('pointercancel', soltar);
    raiz.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cred]');
      if (b) { if (b.dataset.cred === 'siguiente') siguiente(); else anterior(); return; }
      const p = e.target.closest('[data-cred-ir]');
      if (p) ir(Number(p.dataset.credIr));
    });
    raiz.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); if (e.key === 'ArrowRight') siguiente(); else anterior(); }
    });
    posicionar();
    return { siguiente, anterior, ir, get actual() { return actual; } };
  }

  /* ---------- QR ---------- */
  function qrSvg(texto) {
    let q;
    try { q = root.qrcode(0, 'M'); q.addData(texto, 'Alphanumeric'); q.make(); } catch (e) { q = root.qrcode(0, 'M'); q.addData(texto); q.make(); }
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return `<svg class="cred-qr-svg" viewBox="-3 -3 ${n + 6} ${n + 6}" shape-rendering="crispEdges" role="img" aria-label="Código QR de la credencial"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#071012"/></svg>`;
  }
  const cacheQR = new Map(); // credId → último QR (se reutiliza mientras no venza)
  /** QR que se renueva solo al vencer. Se detiene cuando el elemento sale de la pantalla. */
  function qrVivo(el, credId) {
    let reloj = null;
    let actual = null;
    const vivo = () => doc.body.contains(el);
    function pintarTiempo() {
      if (!actual || !actual.texto) return;
      const quedan = Math.max(0, Math.ceil((Date.parse(actual.venceEn) - Date.now()) / 1000));
      const t = el.querySelector('.cred-qr-tiempo');
      const arco = el.querySelector('.cred-qr-arco');
      if (t) t.textContent = `Se renueva en ${quedan} s`;
      if (arco) arco.style.strokeDashoffset = String(100 - (quedan / actual.pasoSeg) * 100);
    }
    async function refrescar() {
      if (!vivo()) return;
      try {
        const cache = cacheQR.get(credId);
        actual = cache && Date.parse(cache.venceEn) - Date.now() > 1500 ? cache : await SALUD.credServicio.qr(credId);
        if (actual.texto) cacheQR.set(credId, actual);
      } catch (e) {
        el.innerHTML = `<div class="cred-qr-aviso">${icon('wifi', 'i-sm')} ${esc(e.message || 'Sin conexión: el QR necesita conexión para renovarse.')}</div>`;
        clearTimeout(reloj); reloj = setTimeout(refrescar, 10000);
        return;
      }
      if (!vivo()) return;
      if (!actual.texto) { el.innerHTML = `<div class="cred-qr-aviso">${icon('lock', 'i-sm')} Credencial ${esc(C.etiqueta(actual.estado).toLowerCase())}: sin QR.</div>`; return; }
      el.innerHTML = `<div class="cred-qr">${qrSvg(actual.texto)}</div>
        <div class="cred-qr-pie"><svg class="cred-qr-reloj" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9" pathLength="100"/><circle class="cred-qr-arco" cx="18" cy="18" r="15.9" pathLength="100"/></svg><span class="cred-qr-tiempo"></span></div>
        <code class="cred-qr-texto" title="Contenido del QR (lo lee el prestador)">${esc(actual.texto)}</code>`;
      pintarTiempo();
      clearTimeout(reloj);
      const ms = Math.max(800, Date.parse(actual.venceEn) - Date.now() + 250);
      reloj = setTimeout(refrescar, ms);
    }
    const tic = setInterval(() => { if (!vivo()) { clearInterval(tic); clearTimeout(reloj); return; } if (!doc.hidden) pintarTiempo(); }, 1000);
    refrescar();
    return { refrescar, detener() { clearInterval(tic); clearTimeout(reloj); } };
  }

  /* ---------- Token numérico ---------- */
  const tokens = new Map(); // credId → { codigo, venceEn, minutos } (solo en memoria: no se guarda)
  function token(el, credId, { valida = true, conexion = true } = {}) {
    const vivo = () => doc.body.contains(el);
    function pintar() {
      if (!vivo()) return;
      const t = tokens.get(credId);
      const vigente = t && Date.parse(t.venceEn) > Date.now();
      if (!valida) { el.innerHTML = `<div class="cred-token is-off">${icon('lock', 'i-sm')} La credencial no está vigente: no se pueden generar tokens.</div>`; return; }
      if (!conexion) { el.innerHTML = `<div class="cred-token is-off">${icon('wifi', 'i-sm')} El token necesita conexión. La credencial se sigue viendo sin señal.</div>`; return; }
      if (!vigente) {
        el.innerHTML = `<div class="cred-token">${t ? `<p class="small muted">El token anterior venció.</p>` : '<p class="small muted">Para validar una prestación en la farmacia o el consultorio, sin escanear el QR.</p>'}
          <button type="button" class="btn btn-primary" data-token="generar">${icon('lock', 'i-sm')} Generar token de seguridad</button></div>`;
        return;
      }
      const quedan = Math.max(0, Date.parse(t.venceEn) - Date.now());
      const mm = Math.floor(quedan / 60000); const ss = Math.floor((quedan % 60000) / 1000);
      el.innerHTML = `<div class="cred-token is-activo">
          <span class="cred-token-label">Token de seguridad</span>
          <strong class="cred-token-codigo" aria-live="polite">${esc(C.formatoToken(t.codigo))}</strong>
          <span class="cred-token-barra"><span style="width:${(quedan / (t.minutos * 60000)) * 100}%"></span></span>
          <span class="small muted">Vence en ${mm}:${String(ss).padStart(2, '0')} · sirve una sola vez</span>
          <div class="cred-token-acc"><button type="button" class="btn btn-sm btn-ghost" data-token="copiar">${icon('copy', 'i-sm')} Copiar</button><button type="button" class="btn btn-sm btn-ghost" data-token="generar">${icon('refresh', 'i-sm')} Generar otro</button></div>
        </div>`;
    }
    el.onclick = async (e) => {
      const b = e.target.closest('[data-token]');
      if (!b) return;
      if (b.dataset.token === 'copiar') {
        const t = tokens.get(credId);
        try { await root.navigator.clipboard.writeText(t.codigo); ui.toast('Token copiado.'); } catch (err) { ui.toast(`Token: ${C.formatoToken(t.codigo)}`); }
        return;
      }
      b.disabled = true;
      try {
        const r = await SALUD.credServicio.token(credId);
        tokens.set(credId, r);
      } catch (err) { ui.toast(err.message, 'warn'); }
      pintar();
    };
    // Cada segundo solo se actualizan el tiempo y la barra (redibujar todo haría perder clics)
    const tic = setInterval(() => {
      if (!vivo()) { clearInterval(tic); return; }
      const t = tokens.get(credId);
      if (!t || doc.hidden) return;
      const quedan = Date.parse(t.venceEn) - Date.now();
      const caja = el.querySelector('.cred-token.is-activo');
      if (quedan <= 0) { if (!t.vencidoMostrado) { t.vencidoMostrado = true; pintar(); } return; }
      if (!caja) return;
      caja.querySelector('.cred-token-barra span').style.width = `${(quedan / (t.minutos * 60000)) * 100}%`;
      caja.querySelector('.small.muted').textContent = `Vence en ${Math.floor(quedan / 60000)}:${String(Math.floor((quedan % 60000) / 1000)).padStart(2, '0')} · sirve una sola vez`;
    }, 1000);
    pintar();
  }

  SALUD.credUI = { tarjeta, carrusel, qrSvg, qrVivo, token, fecha, tokens };
})(window);
