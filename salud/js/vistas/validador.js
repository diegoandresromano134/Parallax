/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Validar credencial (lado del prestador)
   ---------------------------------------------------------------------------
   · QR: con un lector de mano (los lectores «tipean» el contenido y Enter),
     con la cámara (si el navegador tiene BarcodeDetector) o pegando el texto.
   · Token: número de afiliado + token de 6 dígitos que genera la App.
   · Resultado grande y claro: válida (nombre, plan, parentesco, DNI parcial)
     o rechazada con el motivo. Cada validación queda registrada.
   · Accesos de prestadores a la API (/api/validacion/v1) con clave propia.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const C = SALUD.credenciales;
  const esc = h.esc;
  const svc = () => SALUD.credServicio;
  let camara = null; // { stream, timer }

  const puedeValidar = () => datos.rolInfo.escritura && (datos.puede('comercial') || datos.puede('prestacional'));
  const gestionaAccesos = () => datos.rol === 'admin' || datos.escribe('prestadores');
  const nombrePrest = (p) => p.nombreFantasia || p.razonSocial || 'Prestador';

  function resultado(r) {
    if (!r) return `<div class="val-resultado is-vacio">${icon('scan')}<p>Escaneá el QR del afiliado o ingresá su número y el token.</p></div>`;
    if (r.valida) {
      const a = r.afiliado;
      return `<div class="val-resultado is-ok" role="status">
        <div class="val-icono">${icon('check')}</div>
        <div class="val-texto"><strong>Credencial válida</strong><span>${esc(r.motivo)}</span></div>
        <dl class="kv val-datos">
          <dt>Afiliado</dt><dd><strong>${esc(a.nombre)}</strong></dd>
          <dt>N.º</dt><dd class="mono">${esc(a.numero)}</dd>
          <dt>Plan</dt><dd>${esc(a.plan)}</dd>
          <dt>Parentesco</dt><dd>${esc(a.parentesco)}</dd>
          <dt>Vence</dt><dd>${h.fecha(a.vencimiento)}</dd>
          ${a.cobertura && SALUD.credAltaUI ? `<dt>Cobertura</dt><dd>${SALUD.credAltaUI.chipCobertura(a.cobertura)}</dd>` : ''}
          ${a.dni ? `<dt>DNI</dt><dd class="mono">${esc(a.dni)} <span class="muted small">(compará con el documento)</span></dd>` : ''}
        </dl></div>`;
    }
    const cob = r.cobertura && SALUD.credAltaUI ? `<div class="val-datos"><span class="small muted">Cobertura en el Padrón General:</span> ${SALUD.credAltaUI.chipCobertura(r.cobertura, { detalle: false })}</div>` : '';
    return `<div class="val-resultado is-error" role="alert"><div class="val-icono">${icon('x')}</div><div class="val-texto"><strong>No se pudo validar</strong><span>${esc(r.motivo)}</span></div>${cob}</div>`;
  }

  async function validar(ctx, entrada) {
    const st = ctx.state;
    st.validando = true;
    ctx.render();
    try { st.resultado = await svc().validar(Object.assign({ prestadorId: st.prestadorId || null }, entrada)); } catch (e) { st.resultado = { valida: false, motivo: e.message }; }
    st.validando = false;
    if (st.resultado && st.resultado.valida) { st.numero = ''; st.token = ''; }
    ctx.render();
    const q = document.getElementById('val-qr');
    if (q && st.modo !== 'token') { q.value = ''; q.focus(); }
  }

  function detenerCamara() {
    if (!camara) return;
    clearInterval(camara.timer);
    camara.stream.getTracks().forEach((t) => t.stop());
    camara = null;
  }
  async function iniciarCamara(ctx) {
    if (!('BarcodeDetector' in root)) { ui.toast('Este navegador no lee QR con la cámara. Usá un lector de mano o pegá el contenido.', 'warn'); return; }
    let stream;
    try { stream = await root.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch (e) { ui.toast('No se pudo usar la cámara: permitila en el navegador.', 'warn'); return; }
    const video = document.getElementById('val-video');
    if (!video) { stream.getTracks().forEach((t) => t.stop()); return; }
    video.srcObject = stream;
    await video.play().catch(() => {});
    const detector = new root.BarcodeDetector({ formats: ['qr_code'] });
    camara = { stream, timer: setInterval(async () => {
      if (!document.body.contains(video)) { detenerCamara(); return; }
      try {
        const cods = await detector.detect(video);
        if (cods[0] && C.leerQR(cods[0].rawValue)) { const txt = cods[0].rawValue; detenerCamara(); ctx.state.camara = false; validar(ctx, { qr: txt }); }
      } catch (e) { /* sigue intentando */ }
    }, 350) };
  }

  /* ---------- Accesos de prestadores (API) ---------- */
  function accesos(st) {
    if (!gestionaAccesos()) return '';
    const prest = datos.all('prestadores');
    const lista = st.accesos || [];
    const nombre = (id) => { const p = prest.find((x) => x.id === id); return p ? nombrePrest(p) : '—'; };
    return h.tarjeta({ titulo: 'Acceso de prestadores a la API de validación', ic: 'lock', cuerpo: `
      <p class="small">Cada farmacia, clínica o consultorio puede validar desde su propio sistema con una clave propia (se muestra una sola vez y se puede revocar). Ejemplo:</p>
      <pre class="cred-codigo">curl -X POST https://tu-servidor/api/validacion/v1 \\
  -H "Authorization: Bearer pv_xxxxxxxx_…" -H "Content-Type: application/json" \\
  -d '{"qr":"SGS1.AF01023100.59123456.12345678"}'
# o bien: -d '{"numero":"AF-010231/00","token":"482913"}'</pre>
      ${st.claveNueva ? `<div class="note mb">${icon('lock', 'i-sm')}<div class="grow"><strong>Clave para ${esc(st.claveNueva.prestador)}</strong> (copiala ahora: no se vuelve a mostrar)<br><code class="mono cred-clave">${esc(st.claveNueva.clave)}</code></div><button class="btn btn-sm" data-action="copiar-clave">${icon('copy', 'i-sm')} Copiar</button></div>` : ''}
      <div class="toolbar"><select class="select sm" id="acc-prest" aria-label="Prestador"><option value="">Elegí un prestador…</option>${prest.map((p) => `<option value="${esc(p.id)}">${esc(nombrePrest(p))}</option>`).join('')}</select><button class="btn btn-sm btn-primary" data-action="crear-acceso">${icon('plus', 'i-sm')} Generar clave</button></div>
      ${datos.modo === 'servidor' ? ui.table({
        cols: [
          { label: 'Prestador', primary: true, cell: (a) => `${esc(nombre(a.prestadorId))}<span class="sub-line mono">${esc(a.prefijo)}…</span>` },
          { label: 'Creada', cell: (a) => `${h.fecha(h.dia(a.creadoEn))}<span class="sub-line">${esc(a.creadoPor || '')}</span>` },
          { label: 'Último uso', cell: (a) => (a.ultimoUso ? h.fechaHora(a.ultimoUso) : '<span class="muted">Nunca</span>') },
          { label: 'Estado', cell: (a) => (a.activo ? ui.badge('Activa', 'cyan') : ui.badge('Revocada', 'outline')) },
          { label: '', cls: 'acciones', cell: (a) => (a.activo ? `<button class="btn btn-sm btn-ghost" data-action="revocar" data-prefijo="${esc(a.prefijo)}">Revocar</button>` : '') }
        ],
        rows: lista,
        empty: 'Todavía no hay claves de prestadores.',
        emptyIcon: 'lock'
      }) : '<p class="small muted">En la demostración no se generan claves: se habilitan con el servidor instalado.</p>'}` });
  }

  SALUD.vistas.validador = {
    titulo: 'Validar credencial',
    modulo: null, // la usan Prestacional y Comercial: el permiso se revisa adentro
    // Los sectores de Prestacional no validan con el token en vivo: confirman la cobertura con su buscador
    // puntual (Autorizaciones, Internaciones) o por la fecha de la práctica (Liquidación de facturas)
    accesible: () => SALUD.modelo.usaValidador(datos.rol),
    sinAcceso: 'Los sectores de Prestacional no validan la credencial con el token en vivo: confirman la cobertura con el buscador por DNI o CUIL/CUIT, o por la fecha de la práctica.',
    render(ctx) {
      const st = ctx.state;
      st.modo = st.modo || 'qr';
      if (!puedeValidar()) return `${h.pagina({ titulo: 'Validar credencial' })}${ui.empty('Tu usuario no valida credenciales.', 'lock')}`;
      const prest = datos.all('prestadores');
      const recientes = datos.all('validacionesCredencial').slice().sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))).slice(0, 8);
      return `
        ${h.pagina({ titulo: 'Validar credencial', sub: 'Lo que usa el prestador (farmacia, consultorio, clínica) para validar la identidad del afiliado antes de la prestación. Sin tipeo con el QR, o con el número y el token de 6 dígitos.' })}
        <div class="val-grid">
          <section class="pcard"><div class="pcard-body">
            <div class="segs" role="radiogroup" aria-label="Método">
              <label class="seg"><input type="radio" name="val-modo" value="qr" data-change="modo"${st.modo === 'qr' ? ' checked' : ''}><span>${icon('scan', 'i-sm')} Código QR</span></label>
              <label class="seg"><input type="radio" name="val-modo" value="token" data-change="modo"${st.modo === 'token' ? ' checked' : ''}><span>${icon('lock', 'i-sm')} N.º + token</span></label>
            </div>
            ${prest.length ? `<label class="field mt"><span class="label">Prestador que valida</span><select class="select" data-change="prestador"><option value="">${datos.usuario ? esc(`Personal de la empresa (${datos.usuario.nombre || datos.usuario.usuario})`) : 'Personal de la empresa'}</option>${prest.map((p) => `<option value="${esc(p.id)}"${st.prestadorId === p.id ? ' selected' : ''}>${esc(nombrePrest(p))}</option>`).join('')}</select></label>` : ''}
            ${st.modo === 'qr' ? `
              <label class="field mt"><span class="label">Contenido del QR</span>
                <input class="input mono" id="val-qr" placeholder="Escaneá con el lector o pegá el código (SGS1.…)" autocomplete="off" spellcheck="false" data-enter="validar-qr"></label>
              <div class="toolbar mt"><button class="btn btn-primary" data-action="validar-qr"${st.validando ? ' disabled' : ''}>${icon('check', 'i-sm')} Validar</button>
                <button class="btn" data-action="camara">${icon('camera', 'i-sm')} ${st.camara ? 'Cerrar cámara' : 'Usar la cámara'}</button></div>
              ${st.camara ? '<video id="val-video" class="val-video" playsinline muted></video>' : ''}
              <p class="small muted mt">${icon('info', 'i-sm')} El QR cambia cada ${C.config(datos.db).qrSegundos} segundos y sirve en un solo prestador: una foto o captura vieja no pasa.</p>` : `
              <div class="form-grid mt">
                <div class="field"><label for="val-num">N.º de afiliado</label><input class="input mono" id="val-num" value="${esc(st.numero || '')}" placeholder="AF-010231/00" autocomplete="off" data-input="numero"></div>
                <div class="field"><label for="val-tok">Token</label><input class="input mono val-token-input" id="val-tok" value="${esc(st.token || '')}" placeholder="000 000" inputmode="numeric" maxlength="7" autocomplete="one-time-code" data-input="token" data-enter="validar-token"></div>
              </div>
              <button class="btn btn-primary mt" data-action="validar-token"${st.validando ? ' disabled' : ''}>${icon('check', 'i-sm')} Validar</button>
              <p class="small muted mt">${icon('info', 'i-sm')} El afiliado genera el token en la App: dura ${C.config(datos.db).tokenMinutos} minutos y sirve una sola vez.</p>`}
          </div></section>
          <section>${st.validando ? `<div class="val-resultado is-vacio"><span class="chat-spinner"></span><p>Validando…</p></div>` : resultado(st.resultado)}</section>
        </div>
        ${h.tarjeta({ titulo: 'Últimas validaciones', ic: 'history', flush: true, cuerpo: ui.table({
          cols: [
            { label: 'Hora', cell: (v) => h.fechaHora(v.fecha) },
            { label: 'Credencial', cell: (v) => `<span class="mono">${esc(v.numero || '—')}</span>` },
            { label: 'Quién', cell: (v) => esc(v.prestadorNombre || v.usuario || '') },
            { label: 'Método', cell: (v) => (v.metodo === 'qr' ? 'QR' : 'Token') },
            { label: 'Resultado', primary: true, cell: (v) => `${v.resultado === 'aprobada' ? ui.badge('Aprobada', 'cyan') : ui.badge('Rechazada', 'magenta')}<span class="sub-line">${esc(v.motivo || '')}</span>` }
          ],
          rows: recientes,
          empty: 'Sin validaciones todavía.',
          emptyIcon: 'scan'
        }) })}
        ${accesos(st)}`;
    },
    montar(ctx) {
      const st = ctx.state;
      if (st.modo === 'qr') { const q = document.getElementById('val-qr'); if (q && !st.validando) q.focus({ preventScroll: true }); }
      if (st.camara && !camara) iniciarCamara(ctx);
      if (!st.camara) detenerCamara();
      if (gestionaAccesos() && datos.modo === 'servidor' && !st.accesosPedidos) {
        st.accesosPedidos = true;
        svc().accesos.listar().then((l) => { st.accesos = l; ctx.render(); }).catch(() => {});
      }
    },
    acciones: {
      'validar-qr': (el, e, ctx) => {
        const v = (document.getElementById('val-qr') || {}).value || '';
        if (!v.trim()) { ui.toast('Escaneá o pegá el código del QR.', 'warn'); return; }
        validar(ctx, { qr: v.trim() });
      },
      'validar-token': (el, e, ctx) => {
        const st = ctx.state;
        st.numero = document.getElementById('val-num').value.trim();
        st.token = document.getElementById('val-tok').value;
        if (!st.numero || C.limpiarToken(st.token).length !== C.TOKEN_DIGITOS) { ui.toast('Completá el número de afiliado y los 6 dígitos del token.', 'warn'); return; }
        validar(ctx, { numero: st.numero, token: C.limpiarToken(st.token) });
      },
      camara: (el, e, ctx) => { ctx.state.camara = !ctx.state.camara; if (!ctx.state.camara) detenerCamara(); ctx.render(); },
      'crear-acceso': async (el, e, ctx) => {
        const id = document.getElementById('acc-prest').value;
        if (!id) { ui.toast('Elegí el prestador.', 'warn'); return; }
        try { ctx.state.claveNueva = await svc().accesos.crear(id); ctx.state.accesosPedidos = false; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); }
      },
      'copiar-clave': async (el, e, ctx) => { try { await navigator.clipboard.writeText(ctx.state.claveNueva.clave); ui.toast('Clave copiada.'); } catch (err) { ui.toast('Seleccioná la clave y copiala.', 'warn'); } },
      revocar: async (el, e, ctx) => {
        const ok = await ui.confirm({ title: 'Revocar la clave', message: 'El prestador ya no va a poder validar desde su sistema con esta clave.', confirmLabel: 'Revocar', danger: true });
        if (!ok) return;
        try { await svc().accesos.revocar(el.dataset.prefijo); ctx.state.accesosPedidos = false; ctx.state.claveNueva = null; ctx.render(); ui.toast('Clave revocada.'); } catch (err) { ui.toast(err.message, 'warn'); }
      }
    },
    cambios: {
      modo: (el, e, ctx) => { ctx.state.modo = el.value; ctx.state.resultado = null; ctx.state.camara = false; detenerCamara(); ctx.render(); },
      prestador: (el, e, ctx) => { ctx.state.prestadorId = el.value || null; }
    },
    entradas: {
      numero: (el, e, ctx) => { ctx.state.numero = el.value; },
      token: (el, e, ctx) => { ctx.state.token = el.value; }
    }
  };
})(window);
