/* ==========================================================================
   Sistema de Gestión en Salud · Firma del afiliado (página pública)
   ---------------------------------------------------------------------------
   El afiliado llega por el enlace de WhatsApp o email (firma.html#<token>):
   1. Ve sus documentos (contrato y DDJJ en PDF) con la huella de la Ficha.
   2. Pide el código: le llega por SMS o email.
   3. Dibuja su firma (se guarda el trazo con tiempos y presión), puede sumar
      una selfie y su ubicación, y acepta.
   4. El servidor arma la evidencia (IP, dispositivo, código, trazo, hora) y la
      sella con Ed25519. Recibe la constancia con los hashes.
   El token va en el «#» de la URL: no queda en los registros de ningún servidor.
   ========================================================================== */
(function () {
  'use strict';

  const raiz = document.getElementById('firma');
  const token = (location.hash || '').slice(1);
  const api = (ruta, opts = {}) => fetch(`/api/firma-afiliado/${encodeURIComponent(token)}${ruta}`, Object.assign({ headers: opts.body ? { 'Content-Type': 'application/json' } : {} }, opts)).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status }); return d; });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plata = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const st = { info: null, codigo: null, abiertos: new Set(), selfie: null, geo: null, enviando: false };

  function error(msg) { raiz.innerHTML = `<div class="firma-error"><h1>No pudimos abrir la firma</h1><p>${esc(msg)}</p></div>`; }
  function pintar() {
    const i = st.info;
    const todosVistos = i.documentos.every((d) => st.abiertos.has(d.id));
    raiz.innerHTML = `
      <header class="firma-cab"><img src="img/icono.svg" alt="" width="34" height="34"><div><small>${esc(i.empresa)}</small><h1>Firmá tu alta</h1></div></header>
      <p class="firma-intro">Hola, <strong>${esc(i.titular)}</strong>. Revisá tu contrato y tu declaración jurada de salud y firmalos desde acá. Ficha <span class="mono">${esc(i.numero)}</span>.</p>
      <dl class="firma-datos"><div><dt>Plan</dt><dd>${esc(i.modalidad)}${i.plan ? ` · ${esc(i.plan)}` : ''}</dd></div><div><dt>Grupo</dt><dd>${i.capitas} ${i.capitas === 1 ? 'persona' : 'personas'}</dd></div><div><dt>Cuota de bolsillo</dt><dd>${plata(i.bolsillo)}</dd></div></dl>
      <section class="firma-paso"><h2><span>1</span> Leé los documentos</h2>
        <ul class="firma-docs">${i.documentos.map((d) => `<li><a href="/api/firma-afiliado/${encodeURIComponent(token)}/pdf/${encodeURIComponent(d.id)}" target="_blank" rel="noopener" data-doc="${esc(d.id)}">${esc(d.nombre)}</a>${st.abiertos.has(d.id) ? ' <span class="firma-ok">✓ abierto</span>' : ''}<small class="mono">SHA-256 ${esc(d.sha256.slice(0, 20))}…</small></li>`).join('')}</ul></section>
      <section class="firma-paso${todosVistos ? '' : ' is-bloqueado'}"><h2><span>2</span> Pedí tu código</h2>
        ${st.codigo ? `<p>Te mandamos un código a <strong>${esc(st.codigo.destino)}</strong>.</p><label class="firma-campo">Código<input id="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 números"></label><button class="firma-link" data-a="codigo">Mandármelo de nuevo</button>` : `<button class="firma-btn" data-a="codigo"${todosVistos ? '' : ' disabled'}>Mandame el código</button>${todosVistos ? '' : '<p class="firma-nota">Primero abrí los dos documentos.</p>'}`}</section>
      <section class="firma-paso${st.codigo ? '' : ' is-bloqueado'}"><h2><span>3</span> Firmá</h2>
        <canvas id="trazo" class="firma-trazo" width="640" height="220" aria-label="Recuadro para dibujar tu firma"></canvas>
        <div class="firma-fila"><button class="firma-link" data-a="borrar">Borrar la firma</button><span class="firma-nota" id="puntos"></span></div>
        <div class="firma-extras">
          <button class="firma-btn-sec" data-a="selfie">${st.selfie ? 'Volver a sacar la selfie' : 'Sumar una selfie (opcional)'}</button>
          <video id="camara" autoplay muted playsinline hidden></video>${st.selfie ? `<img class="firma-selfie" src="${st.selfie}" alt="Tu selfie">` : ''}
          <label class="firma-check"><input type="checkbox" id="geo"${st.geo ? ' checked' : ''}><span>Compartir mi ubicación (opcional)</span></label>
        </div>
        <label class="firma-check"><input type="checkbox" id="acepto"><span>Leí y acepto el contrato y la declaración jurada de salud. Sé que mi firma electrónica queda registrada con el código, mi trazo, la fecha y hora, la IP y el dispositivo.</span></label>
        <button class="firma-btn" data-a="firmar"${st.enviando ? ' disabled' : ''}>${st.enviando ? 'Firmando…' : 'Firmar'}</button>
      </section>
      <p class="firma-pie">Huella de tu Ficha: <span class="mono">${esc(i.hashFicha)}</span><br>El enlace vence el ${new Date(i.vence).toLocaleString('es-AR')}.</p>`;
    preparar();
  }
  /** Trazo con dinámica: x, y, milisegundos y presión del lápiz o el dedo. */
  function preparar() {
    const c = document.getElementById('trazo');
    if (!c) return;
    const ctx = c.getContext('2d');
    c._puntos = c._puntos || [];
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#3ee6c4';
    let abajo = false;
    const t0 = performance.now();
    const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    const punto = (e) => { const [x, y] = pos(e); c._puntos.push([Math.round(x), Math.round(y), Math.round(performance.now() - t0), Number((e.pressure || 0.5).toFixed(2))]); document.getElementById('puntos').textContent = `${c._puntos.length} puntos`; return [x, y]; };
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); abajo = true; c.setPointerCapture(e.pointerId); const [x, y] = punto(e); ctx.beginPath(); ctx.moveTo(x, y); });
    c.addEventListener('pointermove', (e) => { if (!abajo) return; const [x, y] = punto(e); ctx.lineTo(x, y); ctx.stroke(); });
    ['pointerup', 'pointercancel'].forEach((ev) => c.addEventListener(ev, () => { abajo = false; }));
  }
  async function selfie() {
    const v = document.getElementById('camara');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      v.srcObject = s; v.hidden = false;
      await new Promise((r) => setTimeout(r, 1200));
      const cv = document.createElement('canvas');
      cv.width = 480; cv.height = Math.round(480 * (v.videoHeight / v.videoWidth || 0.75));
      cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
      st.selfie = cv.toDataURL('image/jpeg', 0.8);
      s.getTracks().forEach((t) => t.stop());
      pintar();
    } catch (e) { alertar('No pudimos usar la cámara. Podés firmar igual sin la selfie.'); }
  }
  function alertar(m) { let n = document.getElementById('aviso'); if (!n) { n = document.createElement('p'); n.id = 'aviso'; n.className = 'firma-aviso'; raiz.prepend(n); } n.textContent = m; n.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  async function ubicacion() {
    if (!document.getElementById('geo').checked || !navigator.geolocation) return null;
    return new Promise((r) => navigator.geolocation.getCurrentPosition((p) => r({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy }), () => r(null), { timeout: 8000 }));
  }
  async function firmar() {
    const c = document.getElementById('trazo');
    const codigo = (document.getElementById('codigo') || {}).value || '';
    if (codigo.replace(/\D/g, '').length !== 6) return alertar('Escribí el código de 6 números.');
    if ((c._puntos || []).length < 20) return alertar('Dibujá tu firma en el recuadro.');
    if (!document.getElementById('acepto').checked) return alertar('Tenés que aceptar el contrato y la declaración jurada.');
    st.enviando = true;
    const trazo = { ancho: c.width, alto: c.height, puntos: c._puntos };
    const geo = await ubicacion();
    try {
      const r = await api('/firmar', { method: 'POST', body: JSON.stringify({ codigo, acepto: true, trazo, selfie: st.selfie, geo, dispositivo: { plataforma: navigator.userAgentData ? navigator.userAgentData.platform : navigator.platform, pantalla: `${screen.width}x${screen.height}`, idioma: navigator.language, zona: Intl.DateTimeFormat().resolvedOptions().timeZone, tactil: 'ontouchstart' in window } }) });
      raiz.innerHTML = `<div class="firma-listo"><div class="firma-check-grande">✓</div><h1>¡Listo, firmaste!</h1><p>Recibimos tu firma el ${new Date(r.firmadoEn).toLocaleString('es-AR')}. Auditoría termina el alta y te avisamos cuando tu credencial esté activa.</p>
        <dl class="firma-constancia"><dt>Huella de la Ficha</dt><dd class="mono">${esc(r.hashFicha)}</dd><dt>Huella de la evidencia</dt><dd class="mono">${esc(r.hashEvidencia)}</dd><dt>Sello del sistema</dt><dd class="mono">${esc(r.huellaSello)}</dd></dl>
        <p class="firma-nota">Guardá esta pantalla como constancia.</p></div>`;
    } catch (e) { st.enviando = false; pintar(); alertar(e.message); }
    return undefined;
  }
  raiz.addEventListener('click', async (e) => {
    const doc = e.target.closest('[data-doc]');
    if (doc) { st.abiertos.add(doc.dataset.doc); setTimeout(pintar, 300); return; }
    const a = e.target.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'codigo') { try { st.codigo = await api('/codigo', { method: 'POST', body: '{}' }); pintar(); } catch (err) { alertar(err.message); } }
    if (a.dataset.a === 'borrar') { const c = document.getElementById('trazo'); c.getContext('2d').clearRect(0, 0, c.width, c.height); c._puntos = []; document.getElementById('puntos').textContent = ''; }
    if (a.dataset.a === 'selfie') selfie();
    if (a.dataset.a === 'firmar') firmar();
  });

  if (!token) error('El enlace está incompleto. Abrilo de nuevo desde el mensaje que te mandamos.');
  else api('').then((i) => { st.info = i; if (i.codigo) st.codigo = i.codigo; pintar(); }).catch((e) => error(e.status === 410 ? 'El enlace venció o ya se usó. Pedile uno nuevo a tu asesor.' : e.message));
})();
