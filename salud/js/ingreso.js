/* ==========================================================================
   Gestión Salud · Página de ingreso
   ========================================================================== */
(function (root) {
  'use strict';
  const { datos } = root.SALUD;
  const $ = (s) => document.querySelector(s);
  const form = $('#login-form');
  const err = $('#lg-error');
  const btn = $('#lg-submit');

  const params = new URLSearchParams(root.location.search);
  if (params.get('expirada')) {
    const m = $('#login-msg');
    m.hidden = false;
    m.textContent = 'Tu sesión expiró. Volvé a ingresar.';
  }

  datos.detectar().then((modo) => {
    if (datos.usuario) { root.location.replace('panel.html'); return; }
    if (modo === 'demo') {
      $('#login-demo').hidden = false;
      form.hidden = true;
      $('#login-sub').textContent = 'Estás viendo el sistema sin servidor.';
    } else {
      $('#lg-usuario').focus();
    }
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-demo]');
    if (!b) return;
    datos.ingresarDemo(b.dataset.demo);
    root.location.href = 'panel.html';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const usuario = form.usuario.value.trim();
    const password = form.password.value;
    if (!usuario || !password) { err.textContent = 'Completá usuario y contraseña.'; err.hidden = false; return; }
    btn.disabled = true;
    try {
      await datos.ingresar(usuario, password);
      root.location.href = 'panel.html';
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      form.password.value = '';
      form.password.focus();
    } finally {
      btn.disabled = false;
    }
  });
})(window);
