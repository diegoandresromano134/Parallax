/* ==========================================================================
   Sistema de Gestión en Salud · Firma del afiliado (página pública)
   ---------------------------------------------------------------------------
   El afiliado llega por el enlace de WhatsApp o email (firma.html#<token>):
   1. Lee el contrato de su plan (cláusulas y PDF) y la DDJJ en PDF.
   2. Revisa su Declaración Jurada de Salud: preguntas Sí/No por cada
      integrante (vienen precargadas por el broker y las puede corregir), con
      detalle obligatorio en cada «Sí», y completa «Otras declaraciones /
      Observaciones» (obligatorio).
   3. Pide el código: le llega por SMS o email.
   4. Dibuja su firma, escribe la aclaración, puede sumar selfie y ubicación,
      y acepta. El servidor arma la evidencia (IP, dispositivo, código, trazo,
      hora, DDJJ) y la sella; vuelve la constancia con los hashes.
   El token va en el «#» de la URL: no queda en los registros de ningún servidor.
   ========================================================================== */
(function () {
  'use strict';

  const raiz = document.getElementById('firma');
  const token = (location.hash || '').slice(1);
  const api = (ruta, opts = {}) => fetch(`/api/firma-afiliado/${encodeURIComponent(token)}${ruta}`, Object.assign({ headers: opts.body ? { 'Content-Type': 'application/json' } : {} }, opts)).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status, problemas: d.problemas }); return d; });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plata = (n) => `$ ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fechaAR = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s || ''); };
  const st = { info: null, codigo: null, abiertos: new Set(), selfie: null, geo: false, enviando: false, dj: { personas: {}, observaciones: '' }, aclaracion: '', persona: 0, puntos: [], acepto: false };

  function error(msg) { raiz.innerHTML = `<div class="firma-error"><h1>No pudimos abrir la firma</h1><p>${esc(msg)}</p></div>`; }

  /* ---------- DDJJ ---------- */
  const respuestas = (clave) => { st.dj.personas[clave] = st.dj.personas[clave] || { respuestas: {} }; return st.dj.personas[clave].respuestas; };
  function faltanDe(p) {
    const r = respuestas(p.clave);
    const preg = st.info.ddjj.preguntas;
    const sin = preg.filter((q) => !r[q.id] || typeof r[q.id].si !== 'boolean').length;
    const det = preg.filter((q) => r[q.id] && r[q.id].si && String(r[q.id].detalle || '').trim().length < 3).length;
    return { sin, det, ok: !sin && !det };
  }
  const ddjjCompleta = () => st.info.ddjj.personas.every((p) => faltanDe(p).ok) && st.dj.observaciones.trim().length >= 2;
  const quien = (p) => (p.clave === 'titular' ? 'Titular' : p.vinculo || 'Familiar');

  function pintarDdjj() {
    const i = st.info;
    const p = i.ddjj.personas[st.persona] || i.ddjj.personas[0];
    const r = respuestas(p.clave);
    return `
      <div class="firma-dj-cab"><span>Fecha <strong>${esc(fechaAR(i.fecha))}</strong></span><span>Titular <strong>${esc(i.titular)}</strong></span></div>
      <div class="firma-tabs" role="tablist">${i.ddjj.personas.map((x, n) => { const f = faltanDe(x); return `<button type="button" role="tab" aria-selected="${n === st.persona}" class="firma-tab${n === st.persona ? ' is-on' : ''}" data-a="persona" data-n="${n}"><small>${esc(quien(x))}</small><strong>${esc(x.nombre || '—')}</strong><span class="${f.ok ? 'is-ok' : ''}">${f.ok ? '✓ Completa' : `Faltan ${f.sin + f.det}`}</span></button>`; }).join('')}</div>
      <div class="firma-dj-persona"><strong>${esc(p.nombre || '—')}</strong> · DNI <span class="mono">${esc(p.dni || '—')}</span>${p.edad != null && p.edad !== '' ? ` · ${esc(p.edad)} años` : ''}</div>
      <ol class="firma-preguntas">${i.ddjj.preguntas.map((q) => { const x = r[q.id] || {}; const id = `q-${p.clave}-${q.id}`; return `<li class="${x.si === true ? 'is-si' : ''}"><p id="${id}-t">${esc(q.texto)}</p>
        <div class="firma-sino" role="radiogroup" aria-labelledby="${id}-t"><label><input type="radio" name="${id}" value="si" data-q="${esc(q.id)}"${x.si === true ? ' checked' : ''}><span>Sí</span></label><label><input type="radio" name="${id}" value="no" data-q="${esc(q.id)}"${x.si === false ? ' checked' : ''}><span>No</span></label></div>
        <input class="firma-input firma-det" id="${id}-d" data-det="${esc(q.id)}" maxlength="300" placeholder="Contá cuál, desde cuándo y el tratamiento" value="${esc(x.detalle || '')}" aria-label="Detalle: ${esc(q.corto)}"></li>`; }).join('')}</ol>
      <label class="firma-campo-texto">Otras declaraciones / Observaciones <em>(obligatorio)</em>
        <textarea id="obs" rows="3" maxlength="1500" placeholder="Si no tenés nada más para declarar, escribí «Ninguna».">${esc(st.dj.observaciones)}</textarea></label>`;
  }

  function pintar() {
    const i = st.info;
    const vistos = i.documentos.every((d) => st.abiertos.has(d.id));
    const completa = ddjjCompleta();
    const puedeCodigo = vistos && completa;
    const falta = [!vistos && 'abrí los documentos', !completa && 'completá la declaración jurada'].filter(Boolean);
    raiz.innerHTML = `
      <header class="firma-cab"><img src="img/icono.svg" alt="" width="34" height="34"><div><small>${esc(i.empresa)}</small><h1>Firmá tu alta</h1></div></header>
      <p class="firma-intro">Hola, <strong>${esc(i.titular)}</strong>. Revisá tu contrato y tu declaración jurada de salud y firmalos desde acá. Ficha <span class="mono">${esc(i.numero)}</span>.</p>
      <dl class="firma-datos"><div><dt>Plan</dt><dd>${esc(i.modalidad)}${i.plan ? ` · ${esc(i.plan)}` : ''}</dd></div><div><dt>Grupo</dt><dd>${i.capitas} ${i.capitas === 1 ? 'persona' : 'personas'}</dd></div><div><dt>Cuota de bolsillo</dt><dd>${plata(i.bolsillo)}</dd></div></dl>
      <section class="firma-paso"><h2><span>1</span> Leé los documentos</h2>
        ${i.contrato ? `<details class="firma-contrato"><summary>${esc(i.contrato.titulo)} · ${i.contrato.clausulas.length} cláusulas</summary><ol>${i.contrato.clausulas.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : ''}
        <ul class="firma-docs">${i.documentos.map((d) => `<li><a href="/api/firma-afiliado/${encodeURIComponent(token)}/pdf/${encodeURIComponent(d.id)}" target="_blank" rel="noopener" data-doc="${esc(d.id)}">${esc(d.nombre)}</a>${st.abiertos.has(d.id) ? ' <span class="firma-ok">✓ abierto</span>' : ''}<small class="mono">SHA-256 ${esc(d.sha256.slice(0, 20))}…</small></li>`).join('')}</ul></section>
      <section class="firma-paso"><h2><span>2</span> Tu declaración jurada de salud</h2>
        <p class="firma-nota">Tu asesor ya cargó las respuestas. Revisalas para cada integrante y corregí lo que haga falta: declarar todo evita problemas con la cobertura.</p>
        <div id="ddjj">${pintarDdjj()}</div></section>
      <section class="firma-paso${puedeCodigo ? '' : ' is-bloqueado'}" id="paso-codigo"><h2><span>3</span> Pedí tu código</h2>
        ${st.codigo ? `<p>Te mandamos un código a <strong>${esc(st.codigo.destino)}</strong>.</p><label class="firma-campo">Código<input id="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 números"></label><button class="firma-link" data-a="codigo">Mandármelo de nuevo</button>` : `<button class="firma-btn" data-a="codigo"${puedeCodigo ? '' : ' disabled'}>Mandame el código</button><p class="firma-nota" id="falta-codigo"${falta.length ? '' : ' hidden'}>Antes: ${esc(falta.join(' y '))}.</p>`}</section>
      <section class="firma-paso${st.codigo ? '' : ' is-bloqueado'}"><h2><span>4</span> Firmá</h2>
        <canvas id="trazo" class="firma-trazo" width="640" height="220" aria-label="Recuadro para dibujar tu firma"></canvas>
        <div class="firma-fila"><button class="firma-link" data-a="borrar">Borrar la firma</button><span class="firma-nota" id="puntos">${st.puntos.length ? `${st.puntos.length} puntos` : ''}</span></div>
        <label class="firma-campo-texto">Aclaración (tu nombre y apellido)<input class="firma-input" id="aclaracion" autocomplete="name" maxlength="120" value="${esc(st.aclaracion)}" placeholder="${esc(i.titular)}"></label>
        <div class="firma-extras">
          <button class="firma-btn-sec" data-a="selfie">${st.selfie ? 'Volver a sacar la selfie' : 'Sumar una selfie (opcional)'}</button>
          <video id="camara" autoplay muted playsinline hidden></video>${st.selfie ? `<img class="firma-selfie" src="${st.selfie}" alt="Tu selfie">` : ''}
          <label class="firma-check"><input type="checkbox" id="geo"${st.geo ? ' checked' : ''}><span>Compartir mi ubicación (opcional)</span></label>
        </div>
        <label class="firma-check"><input type="checkbox" id="acepto"${st.acepto ? ' checked' : ''}><span>Leí y acepto el contrato y la declaración jurada de salud. Sé que mi firma electrónica queda registrada con el código, mi trazo, la aclaración, la fecha y hora, la IP y el dispositivo.</span></label>
        <button class="firma-btn" data-a="firmar"${st.enviando ? ' disabled' : ''}>${st.enviando ? 'Firmando…' : 'Firmar'}</button>
      </section>
      <p class="firma-pie">Huella de tu Ficha: <span class="mono">${esc(i.hashFicha)}</span><br>El enlace vence el ${new Date(i.vence).toLocaleString('es-AR')}.</p>`;
    preparar();
  }

  /** Repinta solo la DDJJ y el paso del código (no borra la firma ni lo que se está escribiendo). */
  function refrescarDdjj(foco) {
    const caja = document.getElementById('ddjj');
    if (caja) caja.innerHTML = pintarDdjj();
    if (foco) { const el = document.getElementById(foco); if (el) el.focus(); }
    actualizarCodigo();
  }
  /** Sin tocar los campos: el contador de la pestaña activa y el botón del código. */
  function actualizarContadores() {
    const p = st.info.ddjj.personas[st.persona];
    const f = faltanDe(p);
    const tab = document.querySelector(`.firma-tab[data-n="${st.persona}"] span`);
    if (tab) { tab.textContent = f.ok ? '✓ Completa' : `Faltan ${f.sin + f.det}`; tab.className = f.ok ? 'is-ok' : ''; }
    actualizarCodigo();
  }
  function actualizarCodigo() {
    if (st.codigo) return;
    const vistos = st.info.documentos.every((d) => st.abiertos.has(d.id));
    const completa = ddjjCompleta();
    const paso = document.getElementById('paso-codigo');
    if (!paso) return;
    paso.classList.toggle('is-bloqueado', !(vistos && completa));
    paso.querySelector('[data-a=codigo]').disabled = !(vistos && completa);
    const falta = [!vistos && 'abrí los documentos', !completa && 'completá la declaración jurada'].filter(Boolean);
    const n = document.getElementById('falta-codigo');
    n.hidden = !falta.length;
    n.textContent = falta.length ? `Antes: ${falta.join(' y ')}.` : '';
  }

  /** Trazo con dinámica: x, y, milisegundos y presión del lápiz o el dedo. Sobrevive a los repintados. */
  function preparar() {
    const c = document.getElementById('trazo');
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#3ee6c4';
    // Redibuja lo que ya estaba firmado (cada trazo empieza donde hay un corte de tiempo marcado con presión -1)
    let nuevo = true;
    st.puntos.forEach((p) => { if (p[4] === 1 || nuevo) { ctx.beginPath(); ctx.moveTo(p[0], p[1]); nuevo = false; } else { ctx.lineTo(p[0], p[1]); ctx.stroke(); } });
    let abajo = false;
    const t0 = performance.now() - (st.puntos.length ? st.puntos[st.puntos.length - 1][2] + 400 : 0);
    const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    const punto = (e, inicio) => { const [x, y] = pos(e); const p = [Math.round(x), Math.round(y), Math.round(performance.now() - t0), Number((e.pressure || 0.5).toFixed(2))]; if (inicio) p.push(1); st.puntos.push(p); document.getElementById('puntos').textContent = `${st.puntos.length} puntos`; return [x, y]; };
    c.addEventListener('pointerdown', (e) => { e.preventDefault(); abajo = true; c.setPointerCapture(e.pointerId); const [x, y] = punto(e, true); ctx.beginPath(); ctx.moveTo(x, y); });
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
  function alertar(m, lista) {
    let n = document.getElementById('aviso');
    if (!n) { n = document.createElement('div'); n.id = 'aviso'; n.className = 'firma-aviso'; n.setAttribute('role', 'alert'); raiz.prepend(n); }
    n.innerHTML = `<p>${esc(m)}</p>${lista && lista.length > 1 ? `<ul>${lista.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
    n.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  async function ubicacion() {
    if (!st.geo || !navigator.geolocation) return null;
    return new Promise((r) => navigator.geolocation.getCurrentPosition((p) => r({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy }), () => r(null), { timeout: 8000 }));
  }
  async function firmar() {
    const codigo = (document.getElementById('codigo') || {}).value || '';
    if (!ddjjCompleta()) return alertar('Falta completar la declaración jurada de salud.');
    if (codigo.replace(/\D/g, '').length !== 6) return alertar('Escribí el código de 6 números.');
    if (st.puntos.length < 20) return alertar('Dibujá tu firma en el recuadro.');
    if (st.aclaracion.trim().length < 5) return alertar('Escribí tu nombre y apellido como aclaración de la firma.');
    if (!st.acepto) return alertar('Tenés que aceptar el contrato y la declaración jurada.');
    st.enviando = true;
    const c = document.getElementById('trazo');
    const trazo = { ancho: c.width, alto: c.height, puntos: st.puntos.map((p) => p.slice(0, 4)) };
    const geo = await ubicacion();
    try {
      const r = await api('/firmar', { method: 'POST', body: JSON.stringify({ codigo, acepto: true, aclaracion: st.aclaracion, ddjj: st.dj, trazo, selfie: st.selfie, geo, dispositivo: { plataforma: navigator.userAgentData ? navigator.userAgentData.platform : navigator.platform, pantalla: `${screen.width}x${screen.height}`, idioma: navigator.language, zona: Intl.DateTimeFormat().resolvedOptions().timeZone, tactil: 'ontouchstart' in window } }) });
      raiz.innerHTML = `<div class="firma-listo"><div class="firma-check-grande">✓</div><h1>¡Listo, firmaste!</h1><p>Recibimos tu firma el ${new Date(r.firmadoEn).toLocaleString('es-AR')}. Auditoría termina el alta y te avisamos cuando tu credencial esté activa.</p>
        <dl class="firma-constancia"><dt>Aclaración</dt><dd>${esc(st.aclaracion)}</dd><dt>Huella de la Ficha</dt><dd class="mono">${esc(r.hashFicha)}</dd><dt>Huella de la evidencia (IP, dispositivo, fecha y hora)</dt><dd class="mono">${esc(r.hashEvidencia)}</dd><dt>Sello del sistema</dt><dd class="mono">${esc(r.huellaSello)}</dd></dl>
        <p class="firma-nota">Guardá esta pantalla como constancia.</p></div>`;
    } catch (e) { st.enviando = false; pintar(); alertar(e.message, e.problemas); }
    return undefined;
  }

  raiz.addEventListener('click', async (e) => {
    const doc = e.target.closest('[data-doc]');
    if (doc) { st.abiertos.add(doc.dataset.doc); setTimeout(pintar, 300); return; }
    const a = e.target.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'persona') { st.persona = Number(a.dataset.n) || 0; refrescarDdjj(); return; }
    if (a.dataset.a === 'codigo') { try { st.codigo = await api('/codigo', { method: 'POST', body: '{}' }); pintar(); } catch (err) { alertar(err.message); } }
    if (a.dataset.a === 'borrar') { const c = document.getElementById('trazo'); c.getContext('2d').clearRect(0, 0, c.width, c.height); st.puntos = []; document.getElementById('puntos').textContent = ''; }
    if (a.dataset.a === 'selfie') selfie();
    if (a.dataset.a === 'firmar') firmar();
  });
  raiz.addEventListener('change', (e) => {
    const t = e.target;
    const p = st.info && st.info.ddjj.personas[st.persona];
    if (t.dataset.q && p) {
      const r = respuestas(p.clave);
      const si = t.value === 'si';
      r[t.dataset.q] = { si, detalle: si ? ((r[t.dataset.q] || {}).detalle || '') : '' };
      refrescarDdjj(si ? `q-${p.clave}-${t.dataset.q}-d` : null);
    }
    if (t.id === 'geo') st.geo = t.checked;
    if (t.id === 'acepto') st.acepto = t.checked;
  });
  raiz.addEventListener('input', (e) => {
    const t = e.target;
    const p = st.info && st.info.ddjj.personas[st.persona];
    if (t.dataset.det && p) { const r = respuestas(p.clave); r[t.dataset.det] = Object.assign(r[t.dataset.det] || { si: true }, { detalle: t.value }); actualizarContadores(); }
    if (t.id === 'obs') { st.dj.observaciones = t.value; actualizarCodigo(); }
    if (t.id === 'aclaracion') st.aclaracion = t.value;
  });
  if (!token) error('El enlace está incompleto. Abrilo de nuevo desde el mensaje que te mandamos.');
  else {
    api('').then((i) => {
      st.info = i;
      if (i.codigo) st.codigo = i.codigo;
      // Precarga: lo que cargó el broker (el afiliado lo puede corregir)
      (i.ddjj.personas || []).forEach((p) => { const r = {}; Object.entries(p.respuestas || {}).forEach(([q, x]) => { if (x && typeof x.si === 'boolean') r[q] = { si: x.si, detalle: x.detalle || '' }; }); st.dj.personas[p.clave] = { respuestas: r }; });
      pintar();
    }).catch((e) => error(e.status === 410 ? 'El enlace venció o ya se usó. Pedile uno nuevo a tu asesor.' : e.message));
  }
})();
