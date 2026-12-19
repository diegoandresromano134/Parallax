/* ==========================================================================
   Sistema de Gestión en Salud · Papeles del grupo familiar (enlace seguro)
   ---------------------------------------------------------------------------
   El titular llega por el enlace del mail o del WhatsApp del robot
   (papeles.html#<token>), pensado para el celular:
   1. Escribe el DNI del titular. No hace falta usuario ni clave.
   2. Ve solo los papeles que le faltan a cada familiar (DNI frente y dorso,
      partida o constancia según el vínculo) y los sube: foto o PDF, hasta 8 MB.
   3. Cada papel queda «Recibido — lo estamos revisando» hasta que Credenciales
      lo valida (la provisoria pasa a definitiva) o lo observa (el robot avisa).
   El token va en el «#» de la dirección: no queda en los registros de ningún
   servidor. La misma pantalla se monta en el panel como vista previa
   (PapelesAfiliado.montar con el adaptador del servidor o de la demostración).
   ========================================================================== */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fechaAR = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s || ''); };
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const MAX = 8 * 1024 * 1024;
  const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

  /** Adaptador para el servidor: la página pública y la vista previa del panel con el servidor instalado. */
  function adaptadorServidor(token) {
    let sesion = '';
    const pedir = async (ruta, opts = {}) => {
      const r = await fetch(`/api/papeles-afiliado/${encodeURIComponent(token)}${ruta}`, Object.assign({ cache: 'no-store', credentials: 'omit' }, opts));
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status });
      return d;
    };
    return {
      info: () => pedir(''),
      ingresar: (dni) => pedir('/ingresar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dni }) }).then((r) => { sesion = r.sesion; return r; }),
      estado: () => pedir('/estado', { headers: { 'X-Sesion': sesion } }),
      subir: ({ miembroId, papel, cara, file }) => pedir(`/subir?${new URLSearchParams({ miembroId, papel, cara: cara || '', nombre: file.name || '' })}`, { method: 'POST', headers: { 'X-Sesion': sesion, 'Content-Type': file.type || 'application/octet-stream' }, body: file })
    };
  }

  /** ¿Es una foto o un PDF de verdad? Mira los primeros bytes (igual que el servidor). */
  async function tipoReal(file) {
    try {
      const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const txt = (i, n) => String.fromCharCode(...b.slice(i, i + n));
      if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
      if (b[0] === 0x89 && txt(1, 3) === 'PNG') return 'image/png';
      if (txt(0, 4) === 'RIFF' && txt(8, 4) === 'WEBP') return 'image/webp';
      if (txt(0, 5) === '%PDF-') return 'application/pdf';
    } catch (e) { /* sin lectura: lo decide el servidor */ return file.type || ''; }
    return '';
  }

  /**
   * Monta la pantalla en `raiz`.
   * adaptador: { info(), ingresar(dni), estado(), subir({ miembroId, papel, cara, file }) }
   * opts.vistaPrevia: la abre un operador desde el panel (muestra el aviso y precarga el DNI).
   */
  function montar(raiz, adaptador, { vistaPrevia = false, dni = '', alCambiar = null } = {}) {
    const st = { info: null, datos: null, dni: vistaPrevia ? String(dni || '') : '', error: '', ok: '', subiendo: '', entrando: false };

    function cabecera() {
      const emp = (st.info && st.info.empresa) || (st.datos && st.datos.empresa) || 'Tu prepaga';
      return `<header class="pap-cab"><span class="pap-logo" aria-hidden="true">${esc(emp.slice(0, 1).toUpperCase())}</span><div><small>${esc(emp)}</small><h1>Papeles de tu grupo familiar</h1></div></header>
        ${vistaPrevia ? '<p class="pap-previa-aviso">Vista previa del operador: es exactamente lo que ve el titular al abrir el enlace. Lo que subas acá queda cargado como si lo hubiera subido él.</p>' : ''}`;
    }
    const avisos = () => `${st.error ? `<p class="pap-error" role="alert">${esc(st.error)}</p>` : ''}${st.ok ? `<p class="pap-ok" role="status">${esc(st.ok)}</p>` : ''}`;

    function pantallaDni() {
      return `${cabecera()}
        <section class="pap-paso">
          <p class="pap-intro">Hola. Para ver qué papeles faltan, escribí el <strong>DNI del titular</strong>. No hace falta usuario ni clave.</p>
          <div class="pap-dni">
            <label class="pap-campo">DNI del titular<input name="dni" inputmode="numeric" autocomplete="off" maxlength="11" placeholder="Solo números" value="${esc(st.dni)}" data-pap-dni></label>
            <button class="pap-btn" type="button" data-pap-entrar${st.entrando ? ' disabled' : ''}>${st.entrando ? 'Entrando…' : 'Entrar'}</button>
          </div>
          ${avisos()}
          <p class="pap-nota">Tus datos viajan cifrados y solo los ve el equipo de Credenciales.</p>
        </section>`;
    }

    function slot(m, p, cara) {
      const cargada = cara ? cara.cargada : p.estado === 'recibido';
      const clave = `${m.miembroId}|${p.id}|${cara ? cara.id : ''}`;
      const ocupado = st.subiendo === clave;
      const titulo = cara ? cara.nombre : 'Foto o PDF';
      return `<label class="pap-slot${cargada ? ' is-cargada' : ''}${ocupado ? ' is-subiendo' : ''}">
        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-pap-subir="${esc(clave)}"${st.subiendo ? ' disabled' : ''}>
        <span class="pap-slot-icono" aria-hidden="true">${ocupado ? '…' : cargada ? '✓' : '+'}</span>
        <span class="pap-slot-texto"><strong>${esc(titulo)}</strong><small>${ocupado ? 'Subiendo…' : cargada ? 'Cargada · tocá para cambiarla' : 'Tocá para sacar o elegir la foto'}</small></span>
      </label>`;
    }
    function papel(m, p) {
      const obs = p.estado === 'observado';
      const recibido = p.estado === 'recibido';
      return `<li class="pap-papel tono-${obs ? 'rojo' : recibido ? 'verde' : 'ambar'}">
        <div class="pap-papel-cab"><strong>${esc(p.nombre)}</strong><span>${esc(recibido ? 'Recibido: lo estamos revisando' : p.texto)}</span></div>
        ${obs && p.observacion ? `<p class="pap-obs">Hay que volver a cargarlo: ${esc(p.observacion)}</p>` : ''}
        <div class="pap-slots${p.caras ? ' is-dos' : ''}">${p.caras ? p.caras.map((c) => slot(m, p, c)).join('') : slot(m, p, null)}</div>
      </li>`;
    }
    function pantallaPapeles() {
      const d = st.datos;
      const susp = d.familia.some((f) => f.suspendida);
      const plazo = d.quedan > 0 ? `Tenés tiempo hasta el <strong>${esc(fechaAR(d.vence))}</strong> (${plural(d.quedan, 'día', 'días')}).` : '';
      return `${cabecera()}
        <section class="pap-paso">
          <p class="pap-intro">Hola, ${esc(d.titular)}. ${d.familia.length ? 'Estos son los papeles que faltan para que las credenciales de tu familia pasen a <strong>definitivas</strong>.' : ''}</p>
          ${d.familia.length && (plazo || susp) ? `<p class="pap-plazo${susp ? ' is-suspendida' : ''}">${susp ? 'Hay credenciales <strong>suspendidas</strong>: se reactivan apenas validemos los papeles. ' : ''}${plazo}</p>` : ''}
          ${avisos()}
        </section>
        ${d.familia.length ? d.familia.map((m) => `<section class="pap-persona">
            <header><div><strong>${esc(m.nombre)}</strong><small>${esc(m.parentesco)}</small></div>
              <span class="pap-chip ${m.suspendida ? 'is-rojo' : 'is-ambar'}">${m.suspendida ? 'Suspendida' : m.dias != null ? `Provisoria · ${m.dias <= 0 ? 'vence hoy' : m.dias === 1 ? 'falta 1 día' : `faltan ${m.dias} días`}` : 'Provisoria'}</span></header>
            <ul class="pap-papeles">${m.papeles.map((p) => papel(m, p)).join('')}</ul>
          </section>`).join('')
        : '<section class="pap-listo"><span class="pap-check" aria-hidden="true">✓</span><h2>¡Listo! No hay papeles pendientes</h2><p>Cuando los validemos, las credenciales quedan definitivas. No tenés que hacer nada más.</p></section>'}
        <p class="pap-nota">Fotos nítidas, con buena luz y sin flash. Aceptamos JPG, PNG, WEBP o PDF de hasta 8 MB. Podés volver a entrar con este mismo enlace.</p>`;
    }

    function pintar() {
      raiz.innerHTML = st.datos ? pantallaPapeles() : pantallaDni();
      const input = raiz.querySelector('[data-pap-dni]');
      if (input && !vistaPrevia && !st.entrando) input.focus();
    }

    // Sin <form>: dentro del panel la pantalla va en un modal que ya es un formulario (no se pueden anidar)
    async function entrar() {
      if (st.entrando) return;
      const input = raiz.querySelector('[data-pap-dni]');
      st.dni = String((input && input.value) || '').replace(/\D/g, '');
      if (st.dni.length < 6) { st.error = 'Escribí el DNI del titular, solo números.'; pintar(); return; }
      st.entrando = true; st.error = ''; pintar();
      try { const r = await adaptador.ingresar(st.dni); st.datos = r.datos; st.ok = ''; }
      catch (x) { st.error = x.message; }
      st.entrando = false;
      pintar();
    }
    raiz.addEventListener('click', (e) => { if (e.target.closest('[data-pap-entrar]')) { e.preventDefault(); entrar(); } });
    raiz.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-pap-dni]')) { e.preventDefault(); entrar(); } });
    raiz.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-pap-subir]');
      if (!inp || !inp.files || !inp.files[0]) return;
      const file = inp.files[0];
      const [miembroId, papelId, cara] = inp.dataset.papSubir.split('|');
      st.error = ''; st.ok = '';
      if (file.size > MAX) { st.error = 'El archivo supera los 8 MB. Probá con una foto más liviana.'; pintar(); return; }
      const tipo = await tipoReal(file);
      if (!TIPOS.includes(tipo)) { st.error = 'Subí una foto (JPG, PNG o WEBP) o un PDF.'; pintar(); return; }
      st.subiendo = inp.dataset.papSubir; pintar();
      try {
        const r = await adaptador.subir({ miembroId, papel: papelId, cara, file });
        st.datos = r.datos;
        const m = (st.datos.familia.find((x) => x.miembroId === miembroId) || {}).nombre || 'tu familiar';
        st.ok = r.estado === 'parcial' ? `Recibimos el ${cara === 'dorso' ? 'dorso' : 'frente'} del DNI de ${m}. Falta la otra cara.` : `¡Recibido! Ya tenemos el papel de ${m}: lo vamos a revisar.`;
        if (alCambiar) alCambiar();
      } catch (x) { st.error = x.status === 401 ? 'Tu sesión venció: volvé a escribir el DNI.' : x.message; if (x.status === 401) st.datos = null; }
      st.subiendo = '';
      pintar();
    });

    raiz.innerHTML = `${cabecera()}<p class="pap-nota">Cargando…</p>`;
    Promise.resolve(adaptador.info()).then((i) => { st.info = i; pintar(); }).catch((x) => {
      raiz.innerHTML = `${cabecera()}<section class="pap-listo is-error"><h2>No pudimos abrir el enlace</h2><p>${esc(x.message)}</p></section>`;
    });
    return { recargar: async () => { if (st.datos) { try { st.datos = (await adaptador.estado()).datos; pintar(); } catch (x) { /* nada */ } } } };
  }

  root.PapelesAfiliado = { montar, adaptadorServidor, tipoReal };

  /* ---------- Página pública (papeles.html#<token>) ---------- */
  const pagina = root.document && root.document.getElementById('papeles');
  if (pagina) {
    const token = (root.location.hash || '').slice(1);
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) pagina.innerHTML = '<section class="pap-listo is-error"><h1>Enlace incompleto</h1><p>Abrí el enlace completo que te mandamos por mail o WhatsApp.</p></section>';
    else montar(pagina, adaptadorServidor(token));
  }
})(typeof window !== 'undefined' ? window : this);
