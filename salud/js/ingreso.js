/* ==========================================================================
   Sistema de Gestión en Salud · Pantalla de ingreso
   ---------------------------------------------------------------------------
   Pasos: usuario y contraseña → código de verificación (email o SMS)
          → panel. Si el usuario todavía no tiene email ni celular, primero
          activa la verificación en 2 pasos. «¿Olvidaste tu contraseña?»
          envía un código para elegir una nueva.
   Con servidor todo pasa por la API; sin servidor (demostración) el flujo
   es el mismo con usuarios de ejemplo y el código se muestra en pantalla.
   ========================================================================== */
(function (root) {
  'use strict';

  const { datos } = root.SALUD;
  const doc = document;
  const $ = (s, el = doc) => el.querySelector(s);
  const $$ = (s, el = doc) => Array.from(el.querySelectorAll(s));

  const DEMO_CLAVE = 'demo1234';
  const ESPERA_REENVIO = 30;
  const estado = { paso: 'ingreso', desafio: null, tipo: null, canal: 'email', destino: '', canales: [], demo: null };
  let temporizador = null;

  /* ---------- Utilidades de interfaz ---------- */
  function ir(paso) {
    estado.paso = paso;
    $$('.paso').forEach((el) => { el.hidden = el.id !== `paso-${paso}`; });
    $$('.paso p.error').forEach((e) => { e.hidden = true; });
    const actual = $(`#paso-${paso}`);
    const foco = $('input:not([type=radio]):not([hidden]), button.btn', actual);
    if (foco) setTimeout(() => foco.focus({ preventScroll: true }), 30);
    if (paso !== 'codigo' && paso !== 'nueva') detenerTemporizador();
  }
  function error(paso, msg) {
    const e = $(`#paso-${paso} p.error`);
    e.textContent = msg;
    e.hidden = !msg;
  }
  function ocupado(form, si) {
    const b = $('button[type=submit]', form);
    if (b) { b.setAttribute('aria-busy', si ? 'true' : 'false'); b.disabled = !!si; }
  }
  async function api(ruta, json) {
    const r = await fetch(`/api/${ruta}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status });
    return j;
  }
  const alPanel = () => root.location.replace('panel.html');
  const codigoDemo = () => String(Math.floor(100000 + Math.random() * 900000));

  /* ---------- Código de 6 casillas ---------- */
  function armarOtp(cont) {
    cont.innerHTML = Array.from({ length: 6 }, (_, i) => `<input inputmode="numeric" pattern="[0-9]*" maxlength="1" ${i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"'} aria-label="Dígito ${i + 1} de 6">`).join('');
    const cajas = $$('input', cont);
    const llenar = (desde, texto) => {
      const digitos = texto.replace(/\D/g, '').slice(0, 6 - desde).split('');
      digitos.forEach((d, k) => { cajas[desde + k].value = d; cajas[desde + k].classList.add('lleno'); });
      const sig = cajas[Math.min(5, desde + digitos.length)];
      sig.focus();
      cont.classList.remove('con-error');
      if (leerOtp(cont).length === 6 && cont.dataset.otp === 'codigo') $('#paso-codigo').requestSubmit();
    };
    cajas.forEach((c, i) => {
      c.addEventListener('input', () => {
        const v = c.value.replace(/\D/g, '');
        c.value = '';
        c.classList.remove('lleno');
        if (v) llenar(i, v);
      });
      c.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !c.value && i > 0) { cajas[i - 1].value = ''; cajas[i - 1].classList.remove('lleno'); cajas[i - 1].focus(); e.preventDefault(); }
        if (e.key === 'ArrowLeft' && i > 0) cajas[i - 1].focus();
        if (e.key === 'ArrowRight' && i < 5) cajas[i + 1].focus();
      });
      c.addEventListener('paste', (e) => {
        const t = (e.clipboardData || root.clipboardData).getData('text');
        if (/\d/.test(t)) { e.preventDefault(); llenar(i, t); }
      });
      c.addEventListener('focus', () => c.select());
    });
  }
  const leerOtp = (cont) => $$('input', cont).map((c) => c.value).join('');
  function limpiarOtp(cont, conError) {
    $$('input', cont).forEach((c) => { c.value = ''; c.classList.remove('lleno'); });
    cont.classList.toggle('con-error', !!conError);
    if (conError) setTimeout(() => cont.classList.remove('con-error'), 400);
    $('input', cont).focus();
  }

  /* ---------- Reenvío con cuenta regresiva ---------- */
  function detenerTemporizador() { clearInterval(temporizador); temporizador = null; }
  function cuentaRegresiva(boton) {
    detenerTemporizador();
    let s = ESPERA_REENVIO;
    const pintar = () => { boton.disabled = s > 0; boton.textContent = s > 0 ? `Reenviar código (${s} s)` : 'Reenviar código'; };
    pintar();
    temporizador = setInterval(() => { s -= 1; pintar(); if (s <= 0) detenerTemporizador(); }, 1000);
  }

  function mostrarCodigo() {
    const nombreCanal = estado.canal === 'sms' ? 'por SMS al' : 'por email a';
    $('#codigo-destino').innerHTML = `Te enviamos un código de 6 dígitos ${nombreCanal} <strong></strong>. Vence en 10 minutos.`;
    $('#codigo-destino strong').textContent = estado.destino;
    const otro = estado.canales.find((c) => c.id !== estado.canal);
    const bOtro = $('#otro-canal');
    bOtro.hidden = !otro || estado.tipo !== 'ingreso';
    if (otro) bOtro.textContent = otro.id === 'sms' ? 'Enviarlo por SMS' : 'Enviarlo por email';
    $('#cambiar-destino').hidden = estado.tipo !== 'alta';
    const demo = $('#codigo-demo');
    demo.hidden = !estado.demo;
    if (estado.demo) demo.innerHTML = `Demostración: el código es <strong>${estado.demo}</strong>`;
    limpiarOtp($('[data-otp=codigo]'));
    ir('codigo');
    cuentaRegresiva($('#reenviar'));
  }

  /* ---------- Paso 1: usuario y contraseña ---------- */
  $('#paso-ingreso').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const usuario = $('#usuario').value.trim();
    const clave = $('#clave').value;
    $('#usuario').setAttribute('aria-invalid', String(!usuario));
    $('#clave').setAttribute('aria-invalid', String(!clave));
    if (!usuario || !clave) return error('ingreso', 'Completá el usuario y la contraseña.');
    error('ingreso', '');
    ocupado(form, true);
    try {
      if (datos.modo === 'demo') {
        const rol = Object.keys(datos.DEMO_USUARIOS).find((k) => datos.DEMO_USUARIOS[k].usuario === usuario.toLowerCase());
        if (!rol || clave !== DEMO_CLAVE) throw new Error('Usuario o contraseña incorrectos.');
        Object.assign(estado, { tipo: 'ingreso', rolDemo: rol, canal: 'email', destino: `${usuario.toLowerCase()}@empresa-demo.com.ar`, canales: [{ id: 'email' }, { id: 'sms' }], demo: codigoDemo() });
        return mostrarCodigo();
      }
      const r = await api('ingresar', { usuario, password: clave });
      if (r.usuario) return alPanel(); // servidor sin verificación en 2 pasos
      $('#clave').value = '';
      if (r.paso === 'alta') { Object.assign(estado, { desafio: r.desafio, tipo: 'alta', demo: null }); return ir('alta'); }
      Object.assign(estado, { desafio: r.desafio, tipo: 'ingreso', canal: r.canal, destino: r.destino, canales: r.canales || [], demo: null });
      mostrarCodigo();
    } catch (ex) {
      error('ingreso', ex.message);
      $('#clave').value = '';
      $('#clave').focus();
    } finally { ocupado(form, false); }
  });

  /* ---------- Paso 2: código ---------- */
  $('#paso-codigo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const otp = $('[data-otp=codigo]');
    const codigo = leerOtp(otp);
    if (codigo.length !== 6) return error('codigo', 'Escribí los 6 dígitos del código.');
    error('codigo', '');
    ocupado(form, true);
    try {
      if (estado.demo) {
        if (codigo !== estado.demo) throw new Error('Código incorrecto.');
        datos.ingresarDemo(estado.rolDemo || 'admin');
        return alPanel();
      }
      await api('ingresar/codigo', { desafio: estado.desafio, codigo });
      alPanel();
    } catch (ex) {
      error('codigo', ex.message);
      if (ex.status === 410 || ex.status === 429 && /empezar/.test(ex.message)) { estado.desafio = null; setTimeout(() => { ir('ingreso'); error('ingreso', ex.message); }, 1600); }
      else limpiarOtp(otp, true);
    } finally { ocupado(form, false); }
  });

  async function reenviar(canal) {
    error('codigo', '');
    try {
      if (estado.demo) {
        estado.demo = codigoDemo();
        if (canal) estado.canal = canal;
        estado.destino = estado.canal === 'sms' ? '+54 ••• •••-1234 (demostración)' : estado.destino.replace(/^\+.*$/, 'demo@empresa-demo.com.ar');
        return mostrarCodigo();
      }
      const r = await api('ingresar/reenviar', { desafio: estado.desafio, canal: canal || estado.canal });
      if (r.canal) Object.assign(estado, { canal: r.canal, destino: r.destino });
      mostrarCodigo();
    } catch (ex) {
      error('codigo', ex.message);
      if (ex.status === 410) setTimeout(() => ir('ingreso'), 1600);
    }
  }
  $('#reenviar').addEventListener('click', () => reenviar());
  $('#otro-canal').addEventListener('click', () => reenviar((estado.canales.find((c) => c.id !== estado.canal) || {}).id));

  /* ---------- Alta del segundo paso ---------- */
  function syncCanalAlta() {
    const sms = $('input[name=canal]:checked', $('#paso-alta')).value === 'sms';
    const inp = $('#destino');
    $('#destino-label').textContent = sms ? 'Tu celular' : 'Tu email';
    inp.type = sms ? 'tel' : 'email';
    inp.autocomplete = sms ? 'tel' : 'email';
    inp.placeholder = sms ? '11 2345-6789' : 'nombre@empresa.com.ar';
    inp.inputMode = sms ? 'tel' : 'email';
    $('#destino-icono').innerHTML = `<use href="#i-${sms ? 'phone' : 'mail'}"/>`;
  }
  $$('input[name=canal]').forEach((r) => r.addEventListener('change', () => { syncCanalAlta(); $('#destino').value = ''; $('#destino').focus(); }));
  syncCanalAlta();
  $('#paso-alta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const canal = $('input[name=canal]:checked', form).value;
    const destino = $('#destino').value.trim();
    if (!destino) return error('alta', canal === 'sms' ? 'Escribí tu celular.' : 'Escribí tu email.');
    ocupado(form, true);
    try {
      const r = await api('ingresar/alta', { desafio: estado.desafio, canal, destino });
      Object.assign(estado, { tipo: 'alta', canal: r.canal, destino: r.destino, canales: [] });
      mostrarCodigo();
    } catch (ex) {
      error('alta', ex.message);
      if (ex.status === 410) setTimeout(() => ir('ingreso'), 1600);
    } finally { ocupado(form, false); }
  });

  /* ---------- ¿Olvidaste tu contraseña? ---------- */
  $('#paso-recuperar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const usuario = $('#recuperar-usuario').value.trim();
    if (!usuario) return error('recuperar', 'Escribí tu usuario o tu email.');
    ocupado(form, true);
    try {
      if (datos.modo === 'demo') estado.demo = codigoDemo();
      else { const r = await api('recuperar', { usuario }); Object.assign(estado, { desafio: r.desafio, tipo: 'recuperar', demo: null }); }
      const nota = $('#nueva-demo');
      nota.hidden = !estado.demo;
      if (estado.demo) nota.innerHTML = `Demostración: el código es <strong>${estado.demo}</strong>`;
      $('#nueva-clave').value = '';
      $('#repetir-clave').value = '';
      medirFuerza();
      limpiarOtp($('[data-otp=nueva]'));
      ir('nueva');
      cuentaRegresiva($('#reenviar-recuperar'));
    } catch (ex) { error('recuperar', ex.message); } finally { ocupado(form, false); }
  });
  $('#reenviar-recuperar').addEventListener('click', async () => {
    try {
      if (estado.demo) { estado.demo = codigoDemo(); $('#nueva-demo').innerHTML = `Demostración: el código es <strong>${estado.demo}</strong>`; }
      else await api('ingresar/reenviar', { desafio: estado.desafio });
      cuentaRegresiva($('#reenviar-recuperar'));
    } catch (ex) { error('nueva', ex.message); }
  });

  function medirFuerza() {
    const v = $('#nueva-clave').value;
    let n = 0;
    if (v.length >= 10) n++;
    if (/[a-z]/i.test(v) && /\d/.test(v)) n++;
    if (/[^a-z0-9]/i.test(v) || /[A-Z]/.test(v) && /[a-z]/.test(v)) n++;
    if (v.length >= 14) n++;
    if (v.length && v.length < 10) n = 1;
    $('.fuerza').dataset.nivel = v ? Math.max(1, n) : '0';
    $('#fuerza-texto').textContent = !v ? 'Al menos 10 caracteres. Combiná letras, números y símbolos.' : v.length < 10 ? `Faltan ${10 - v.length} caracteres.` : ['', 'Débil', 'Aceptable', 'Buena', 'Muy buena'][Math.max(1, n)];
  }
  $('#nueva-clave').addEventListener('input', medirFuerza);

  $('#paso-nueva').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const otp = $('[data-otp=nueva]');
    const codigo = leerOtp(otp);
    const nueva = $('#nueva-clave').value;
    if (codigo.length !== 6) return error('nueva', 'Escribí los 6 dígitos del código.');
    if (nueva.length < 10) return error('nueva', 'La contraseña debe tener al menos 10 caracteres.');
    if (nueva !== $('#repetir-clave').value) return error('nueva', 'Las contraseñas no coinciden.');
    ocupado(form, true);
    try {
      if (estado.demo) {
        if (codigo !== estado.demo) throw new Error('Código incorrecto.');
        $('#listo-texto').textContent = 'En la demostración las contraseñas no cambian: seguí usando demo1234. Con el servidor, la nueva contraseña queda guardada y se cierran las sesiones abiertas.';
      } else {
        await api('recuperar/confirmar', { desafio: estado.desafio, codigo, nueva });
      }
      ir('listo');
    } catch (ex) {
      error('nueva', ex.message);
      if (ex.status === 410) setTimeout(() => ir('recuperar'), 1600); else limpiarOtp(otp, true);
    } finally { ocupado(form, false); }
  });

  /* ---------- Navegación y detalles ---------- */
  doc.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ir]');
    if (b) { e.preventDefault(); ir(b.dataset.ir); }
    const v = e.target.closest('[data-ver]');
    if (v) {
      const inp = doc.getElementById(v.dataset.ver);
      const ver = inp.type === 'password';
      inp.type = ver ? 'text' : 'password';
      v.setAttribute('aria-pressed', String(ver));
      v.setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Mostrar contraseña');
      inp.focus();
    }
  });
  $$('[data-otp]').forEach(armarOtp);

  const params = new URLSearchParams(root.location.search);
  if (params.get('expirada')) {
    const a = $('#aviso');
    a.textContent = 'Tu sesión venció por seguridad. Volvé a ingresar.';
    a.hidden = false;
  }

  datos.detectar().then((modo) => {
    if (datos.usuario) return alPanel();
    if (modo === 'demo') {
      const d = $('#acceso-demo');
      d.hidden = false;
      d.innerHTML = 'Demostración sin servidor · usuario <strong>direccion</strong>, <strong>contable</strong>, <strong>rrhh</strong>, <strong>prestaciones</strong>, <strong>medico</strong>, <strong>legales</strong>, <strong>telemedicina</strong>, <strong>broker</strong>, <strong>auditoria</strong>, <strong>comercial</strong> o <strong>consulta</strong> · contraseña <strong>demo1234</strong>';
    }
    $('#usuario').focus();
  });
})(window);
