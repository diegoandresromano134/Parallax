/* ==========================================================================
   PARALLAX Suite · Capa SaaS del Panel de Gestoría
   ---------------------------------------------------------------------------
   Se carga después de las vistas y antes de panel/app.js. Sobre el panel
   completo de PARALLAX agrega lo propio de una suscripción:

   · Datos iniciales por tenant (el coworking de PARALLAX, un coworking
     chico, o una base vacía con inventario de ejemplo).
   · Estado de la suscripción (Activa / Trial / Impaga), avisos y bloqueo.
   · Límites del Plan Base y funciones del Plan Ejecutivo.
   · Marca blanca (logo y nombre propios) y Asesoría técnica.
   · Vistas nuevas: «Cierre Mensual» y «Suscripción».
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const S = root.PLX_SAAS;
  const doc = document;
  const $ = (s) => doc.querySelector(s);

  PLX.saas = true;
  if (!S) return;
  // Sin sesión, backend.boot() redirige al ingreso. Con el servidor Suite la cuenta se carga al arrancar.
  const srv = () => S.srv.sesion;

  const { util, store, ui, backend, h, billing, icon } = PLX;
  const esc = util.esc;
  const tid = () => S.tenant().id;
  const E = () => S.efectivo(S.tenant());
  const esBase = () => E().plan === 'base';
  const MAX_BASE = S.PLANES.base.maxAbonos;
  PLX.slug = () => S.slug(PLX.marca());

  /* ======================================================================
     1 · Datos iniciales por tenant
     ====================================================================== */
  const TABLAS_LOC = ['contratos', 'personas', 'accesos', 'consumos', 'resumenes', 'documentos', 'reservas', 'pagos', 'facturas'];

  function renombrar(db, nombre) {
    // Los textos de ejemplo mencionan a PARALLAX: se reemplazan por el nombre del tenant
    return JSON.parse(JSON.stringify(db).replace(/PARALLAX/g, nombre.replace(/["\\]/g, '')));
  }

  function seedTenant() {
    const t = S.tenant();
    const original = PLX.seedOriginal;
    if (t.id === 't_parallax') {
      const db = original();
      return db;
    }
    if (t.lite) {
      // Coworking chico: solo dos clientes de ejemplo (sin las tres unidades corporativas de PARALLAX)
      const db = original();
      const keep = new Set(['loc_kora', 'loc_leiva']);
      db.locatarios = db.locatarios.filter((l) => keep.has(l.id)).map((l) => Object.assign(l, { principal: false }));
      TABLAS_LOC.forEach((c) => { db[c] = (db[c] || []).filter((x) => keep.has(x.locatarioId)); });
      db.consultas = [];
      db.contratos.forEach((c) => { delete c.firma; });
      db.config.secuenciaCliente = 5;
      db.config.prestador = Object.assign({}, db.config.prestador, { nombre: t.nombre, razonSocial: '', email: t.email });
      return renombrar(db, t.nombre);
    }
    // Cuenta nueva: base vacía con las modalidades y un inventario de ejemplo para empezar
    const base = PLX.seedBase();
    base.insumos = PLX.seedInventario();
    base.config = { prestador: { nombre: t.nombre, razonSocial: '', cuit: '', condicionIva: 'Responsable Inscripto', domicilio: '', email: t.email } };
    base.meta = { seeded: true, demo: false };
    return base;
  }
  PLX.seedOriginal = PLX.seed;
  PLX.seed = seedTenant;

  /* ======================================================================
     2 · Funciones según plan
     ====================================================================== */
  function upsell(titulo, texto) {
    ui.modal({
      title: titulo,
      size: 'narrow',
      body: `<div class="saas-upsell">
        <div class="saas-upsell-ic">${icon('spark')}</div>
        <p class="text-2">${texto}</p>
        <ul class="saas-mini-list">
          <li>${icon('check', 'i-sm')} Locatarios ilimitados e historial completo</li>
          <li>${icon('check', 'i-sm')} Facturación AFIP y exportación a Excel/CSV</li>
          <li>${icon('check', 'i-sm')} Panel «White Label» con tu propio logo</li>
        </ul>
        <p class="tiny muted">Plan Ejecutivo: USD 15 / ARS 20.000 por mes.</p>
      </div>`,
      cancelLabel: 'Ahora no',
      submitLabel: 'Ver Plan Ejecutivo',
      onSubmit: () => { root.location.hash = '#suscripcion'; }
    });
  }
  PLX.saasUpsell = upsell;

  // Exportación contable: solo Plan Ejecutivo (el respaldo completo de datos siempre está disponible)
  const downloadOrig = util.download;
  util.download = function (nombre, contenido, mime) {
    const contable = /\.(csv|zip)$/i.test(nombre) || /^resumen.*\.json$/i.test(nombre);
    if (contable && esBase()) {
      upsell('Exportación contable', 'La exportación a Excel/CSV y el archivo de resumen contable forman parte del <strong>Plan Ejecutivo</strong>. En el Plan Base los resúmenes se ven en pantalla y se imprimen con marca de agua.');
      return;
    }
    return downloadOrig.call(util, nombre, contenido, mime);
  };

  // Libros y balance, y el paquete del contador: solo Plan Ejecutivo
  if (PLX.views.libros) {
    const render0 = PLX.views.libros.render;
    PLX.views.libros.render = function (ctx) {
      if (!esBase()) return render0.call(this, ctx);
      return `<div class="page-head"><div><h1 class="page-title">Libros y balance</h1><p class="page-sub">Balance, libros de IVA, libro diario y el paquete para el contador.</p></div></div>
        <section class="pcard"><div class="pcard-body"><div class="locked-box">${icon('shield')}<div><strong>Libros y balance · Plan Ejecutivo</strong><p class="small text-2">La caja chica, los gastos con IVA, la tesorería y la reserva de impuestos están disponibles en todos los planes. Los libros contables, el balance anual y el paquete para el contador forman parte del Plan Ejecutivo.</p><button type="button" class="btn btn-sm btn-outline-cyan" data-saas="pagar">Activar Plan Ejecutivo</button></div></div></div></section>`;
    };
  }

  // Facturación AFIP / ARCA: solo Plan Ejecutivo
  const facturarOrig = backend.arca.facturar;
  backend.arca.facturar = function (resumenId) {
    if (esBase()) return Promise.reject(new Error('La facturación AFIP está disponible en el Plan Ejecutivo.'));
    return facturarOrig.call(backend.arca, resumenId);
  };
  const vf = PLX.views.facturacion;
  if (vf && vf.actions && vf.actions.facturar) {
    const f0 = vf.actions.facturar;
    vf.actions.facturar = function (el, e, ctx) {
      if (esBase()) return upsell('Facturación AFIP integrada', 'Emitir facturas electrónicas desde el panel está incluido en el <strong>Plan Ejecutivo</strong>.');
      return f0.call(this, el, e, ctx);
    };
  }

  // Abonos de membresía: el Plan Base admite hasta 5 vigentes
  function abonosVigentes() {
    return store.all('contratos').filter((c) => { const e = billing.estadoContrato(c).id; return e === 'vigente' || e === 'por-vencer'; }).length;
  }
  const contratoOrig = PLX.forms.contrato;
  PLX.forms.contrato = function (id, preset) {
    if (!id && esBase() && abonosVigentes() >= MAX_BASE) {
      return upsell('Llegaste al límite del Plan Base', `El Plan Base admite hasta <strong>${MAX_BASE} abonos de membresía</strong> vigentes y ya tenés ${abonosVigentes()}. Pasá al Plan Ejecutivo para cargar locatarios ilimitados.`);
    }
    return contratoOrig.call(this, id, preset);
  };

  // Historial: el Plan Base muestra el mes en curso y los dos anteriores
  const navOrig = ui.periodNav;
  ui.periodNav = function (periodo, action = 'period') {
    if (!esBase()) return navOrig.call(ui, periodo, action);
    const min = util.shiftPeriod(util.periodOf(), -2);
    let html = navOrig.call(ui, periodo, action);
    html = html.replace(/<option value="(\d{4}-\d{2})"[^>]*>[^<]*<\/option>/g, (m, v) => (v < min ? '' : m));
    if (periodo <= min) html = html.replace(`data-action="${action}-prev"`, `data-action="${action}-prev" disabled`);
    return html;
  };

  // Marca blanca: el logo propio solo se usa en el Plan Ejecutivo
  PLX.logo = () => {
    const p = store.config().prestador || {};
    return E().plan === 'ejecutivo' && p.logo ? p.logo : 'assets/img/favicon.svg';
  };

  /* ======================================================================
     3 · Banner de suscripción, bloqueo y marca
     ====================================================================== */
  function fechaCorta(iso) { return util.fmtDate(util.localDateOfIso(iso)); }

  function tonoEstado(est) {
    return est === 'activa' ? 'cyan' : est === 'trial' ? 'grad' : 'magenta';
  }
  const NOMBRE_ESTADO = { activa: 'Activa', trial: 'Trial', impaga: 'Impaga' };

  function selectorDemo(t, ef) {
    if (!t.demo) return '';
    const b = (id, label) => `<button type="button" class="seg-btn${ef.estado === id ? ' is-on' : ''}" data-saas="simular" data-estado="${id}">${label}</button>`;
    return `<span class="sub-sim" title="Solo en la demostración: cambia el estado de esta cuenta para ver cada caso"><span class="sub-sim-l">Simular</span>${b('activa', 'Activa')}${b('trial', 'Trial')}${b('impaga', 'Impaga')}</span>`;
  }

  function renderBanner() {
    const t = S.tenant();
    const ef = E();
    const box = $('#sub-banner');
    let tono = 'is-ok', ic = 'shield', msg = '', cta = '';
    if (ef.estado === 'trial') {
      tono = 'is-trial'; ic = 'clock';
      msg = `<strong>Prueba gratuita · Plan Ejecutivo.</strong> Te ${ef.diasTrial === 1 ? 'queda 1 día' : `quedan ${ef.diasTrial} días`}. Si no abonás los USD 15 al terminar la prueba, se suspenderá la Gestoría del panel.`;
      cta = `<button type="button" class="btn btn-xs btn-primary" data-saas="pagar">Activar por USD 15/mes</button>`;
    } else if (ef.estado === 'impaga') {
      tono = 'is-bad'; ic = 'alert';
      msg = `<strong>Suscripción impaga.</strong> ${esc(ef.motivo)} La Gestoría del panel está suspendida hasta regularizar los USD 15.`;
      cta = `<button type="button" class="btn btn-xs btn-primary" data-saas="pagar">Regularizar ahora</button>`;
    } else if (ef.avisoCobro) {
      tono = 'is-warn'; ic = 'clock';
      msg = `<strong>Suscripción activa.</strong> ${ef.diasCobro < 0 ? 'Tu cobro está vencido' : ef.diasCobro === 0 ? 'Hoy vence tu cobro' : `Tu próximo cobro vence en ${ef.diasCobro} ${ef.diasCobro === 1 ? 'día' : 'días'}`} (${fechaCorta(t.proximoCobro)}). Si no abonás los USD 15, se suspenderá la Gestoría del panel.`;
      cta = `<button type="button" class="btn btn-xs btn-primary" data-saas="pagar">Pagar ahora</button>`;
    } else if (ef.plan === 'base') {
      ic = 'layers';
      const n = abonosVigentes();
      msg = `<strong>Plan Base · sin costo.</strong> Abonos de membresía: ${n} de ${MAX_BASE}. Facturación AFIP y exportación contable se activan con el Plan Ejecutivo.`;
      cta = `<a class="btn btn-xs btn-outline-cyan" href="#suscripcion">Ver Plan Ejecutivo</a>`;
    } else {
      msg = `<strong>Suscripción activa · Plan Ejecutivo.</strong> Próximo cobro el ${fechaCorta(t.proximoCobro)} (USD 15 / ARS 20.000).`;
      cta = `<a class="btn btn-xs btn-ghost" href="#suscripcion">Ver suscripción</a>`;
    }
    box.className = `sub-banner ${tono}`;
    box.innerHTML = `<span class="sub-ic">${icon(ic, 'i-sm')}</span><div class="sub-msg">${msg}</div><div class="sub-act">${selectorDemo(t, ef)}${cta}</div>`;
  }

  /** Aviso (solo con servidor) cuando el email todavía no fue confirmado. */
  function renderVerif() {
    let b = $('#verif-banner');
    const t = S.tenant();
    const falta = srv() && t && t.emailVerificado === false;
    if (!falta) { if (b) b.remove(); return; }
    if (!b) {
      b = doc.createElement('div');
      b.id = 'verif-banner';
      b.className = 'sub-banner is-warn';
      $('#sub-banner').insertAdjacentElement('afterend', b);
    }
    b.innerHTML = `<span class="sub-ic">${icon('mail', 'i-sm')}</span><div class="sub-msg"><strong>Confirmá tu email.</strong> Te enviamos un enlace a ${esc(t.email)}. Hasta confirmarlo no podés activar el Plan Ejecutivo ni conectar la facturación AFIP.</div><div class="sub-act"><button type="button" class="btn btn-xs btn-primary" data-saas="reenviar">Reenviar correo</button></div>`;
  }

  function renderLock() {
    const ef = E();
    const app = $('.app');
    let lock = $('#sub-lock');
    if (!ef.bloqueada) {
      if (lock) lock.remove();
      if (app) app.inert = false;
      doc.body.classList.remove('is-locked');
      return;
    }
    doc.body.classList.add('is-locked');
    if (app) app.inert = true;
    if (!lock) {
      lock = doc.createElement('div');
      lock.id = 'sub-lock';
      lock.className = 'sub-lock';
      lock.setAttribute('role', 'alertdialog');
      lock.setAttribute('aria-modal', 'true');
      lock.setAttribute('aria-labelledby', 'lock-title');
      doc.body.appendChild(lock);
    }
    const t = S.tenant();
    lock.innerHTML = `
      <div class="sub-lock-card">
        <div class="sub-lock-ic">${icon('shield')}</div>
        <p class="eyebrow">Suscripción ${esc(NOMBRE_ESTADO[ef.estado])}</p>
        <h2 id="lock-title" class="display">Gestoría suspendida</h2>
        <p class="text-2">${esc(ef.motivo || 'No se registró el pago de tu suscripción.')} Mientras tanto, el panel de <strong>${esc(t.nombre)}</strong> permanece bloqueado: tus datos están a salvo y vuelven a estar disponibles apenas se regularicen los <strong>USD 15</strong> del Plan Ejecutivo.</p>
        <div class="sub-lock-actions">
          <button type="button" class="btn btn-primary btn-lg" data-saas="pagar">${icon('receipt')} Regularizar suscripción · USD 15</button>
          <button type="button" class="btn" data-saas="base">Continuar con el Plan Base · $0</button>
          <button type="button" class="btn btn-ghost" data-saas="salir">${icon('logout', 'i-sm')} Cerrar sesión</button>
        </div>
        <p class="tiny muted">Con el Plan Base conservás hasta 5 abonos de membresía y la Gestoría básica en pantalla.</p>
      </div>`;
    const first = lock.querySelector('button');
    if (first && !doc.querySelector('dialog[open]')) first.focus();
  }

  function renderMarca() {
    const t = S.tenant();
    const ef = E();
    const nombre = PLX.marca();
    $('#brand-name').textContent = nombre;
    const logo = $('#brand-logo');
    logo.src = PLX.logo();
    logo.style.objectFit = 'contain';
    $('#tenant-name').textContent = t.nombre;
    const pl = $('#tenant-plan');
    pl.textContent = ef.estado === 'trial' ? 'Trial' : ef.plan === 'base' ? 'Base' : 'Ejecutivo';
    pl.className = `badge ${ef.plan === 'base' ? 'badge-outline' : 'badge-cyan'}`;
    const st = $('#tenant-state');
    st.title = `Suscripción ${NOMBRE_ESTADO[ef.estado].toLowerCase()}`;
    st.className = `state-dot is-${tonoEstado(ef.estado)}`;
    $('#side-powered').hidden = ef.plan === 'ejecutivo';
    doc.body.classList.toggle('plan-base', ef.plan === 'base');
    doc.body.classList.toggle('is-whitelabel', ef.plan === 'ejecutivo' && !!(store.config().prestador || {}).logo);
    doc.title = `${PLX.marca()} · Gestoría`;
  }

  function refrescar() {
    renderMarca();
    renderBanner();
    renderVerif();
    renderLock();
    if (PLX.app) PLX.app.render();
  }

  /* Acciones del banner, del bloqueo y de la vista de suscripción */
  function modalPago() {
    const t = S.tenant();
    if (srv()) return modalPagoServidor(t);
    ui.modal({
      title: 'Suscripción al Plan Ejecutivo',
      sub: 'USD 15 / ARS 20.000 por mes',
      size: 'narrow',
      body: `
        <div class="note is-magenta" style="margin-bottom:14px">${icon('info', 'i-sm')}<div><strong>Simulación.</strong> En esta demostración no se realiza ningún cobro ni se piden datos de tarjeta. Con el servidor Suite, el pago lo procesa Mercado Pago.</div></div>
        ${ui.form([
          { name: 'medio', label: 'Medio de pago', type: 'select', options: ['Tarjeta (simulado)', 'Mercado Pago (simulado)', 'Transferencia bancaria (simulado)'] },
          { type: 'html', span: 2, html: `<p class="small text-2">Se activará el Plan Ejecutivo para <strong>${esc(t.nombre)}</strong> y el próximo cobro quedará a 30 días.</p>` }
        ])}`,
      submitLabel: 'Confirmar pago simulado',
      onSubmit: (v) => {
        S.pagar(t.id, v.medio);
        refrescar();
        ui.toast('Suscripción activa. ¡Gracias! Gestoría habilitada.');
      }
    });
  }

  /** Pago real: Mercado Pago autoriza un débito mensual y avisa al servidor por webhook. */
  function modalPagoServidor(t) {
    const cobro = t.cobro || {};
    if (!cobro.disponible) {
      ui.modal({ title: 'Cobro no disponible', size: 'narrow', cancelLabel: 'Cerrar', body: `<div class="note is-magenta">${icon('alert', 'i-sm')}<div>El cobro con Mercado Pago todavía no está configurado en este servidor. Quien administra PARALLAX Suite debe definir <span class="mono">MP_ACCESS_TOKEN</span>.</div></div>` });
      return;
    }
    ui.modal({
      title: 'Suscripción al Plan Ejecutivo',
      sub: `${util.money0(cobro.precioArs)} por mes · débito automático`,
      size: 'narrow',
      body: `
        <p class="small text-2" style="margin-bottom:12px">Te llevamos a <strong>Mercado Pago</strong> para autorizar el débito mensual. PARALLAX Suite nunca ve los datos de tu tarjeta. Podés cancelar cuando quieras desde Mercado Pago o pasando al Plan Base.</p>
        ${ui.form([{ name: 'emailMp', label: 'Email de tu cuenta de Mercado Pago', type: 'email', required: true, value: t.email, span: 2 }])}`,
      submitLabel: 'Continuar a Mercado Pago',
      onSubmit: (v) => {
        S.srv.iniciarPago(v.emailMp).then((r) => { root.location.href = r.url; }).catch((e) => ui.toast(e.message, 'warn'));
        return false;
      }
    });
  }

  async function pasarBase() {
    const n = abonosVigentes();
    const ok = await ui.confirm({
      title: 'Continuar con el Plan Base',
      message: `Pasás al Plan Base (sin costo). Se pierden la facturación AFIP, la exportación contable, el historial completo y la marca propia.${n > MAX_BASE ? `<br><br>Tenés ${n} abonos vigentes: se conservan, pero no podrás cargar nuevos hasta quedar por debajo de ${MAX_BASE}.` : ''}`,
      confirmLabel: 'Pasar al Plan Base'
    });
    if (!ok) return;
    try {
      if (srv()) { await S.srv.pasarABase(); root.location.reload(); return; }
      S.pasarABase(tid());
    } catch (e) { return ui.toast(e.message, 'warn'); }
    refrescar();
    ui.toast('Ahora estás en el Plan Base.');
  }

  function simular(estado) {
    const t = S.tenant();
    const DAY = 86400000;
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const en = (n) => new Date(d0.getTime() + n * DAY).toISOString();
    if (estado === 'activa') S.actualizar(t.id, { plan: t.plan === 'base' ? 'base' : 'ejecutivo', estado: 'activa', trialHasta: null, proximoCobro: t.plan === 'base' ? null : en(5) });
    if (estado === 'trial') S.actualizar(t.id, { plan: 'ejecutivo', estado: 'trial', trialHasta: en(3), proximoCobro: null });
    if (estado === 'impaga') S.actualizar(t.id, { plan: 'ejecutivo', estado: 'impaga', trialHasta: null, proximoCobro: en(-9) });
    refrescar();
  }

  doc.addEventListener('click', (e) => {
    const a = e.target.closest('[data-saas]');
    if (!a) return;
    const act = a.dataset.saas;
    if (act === 'pagar') modalPago();
    else if (act === 'base') pasarBase();
    else if (act === 'salir') S.salir();
    else if (act === 'simular') simular(a.dataset.estado);
    else if (act === 'reenviar') {
      S.srv.reenviarVerificacion()
        .then((r) => ui.toast(r.yaVerificado ? 'Tu email ya está confirmado.' : r.desarrollo ? 'Servidor en modo desarrollo: el correo se escribió en la consola del servidor.' : 'Te reenviamos el correo de confirmación.'))
        .catch((e) => ui.toast(e.message, 'warn'));
    }
  });

  /* ======================================================================
     4 · Vista: Cierre Mensual
     ====================================================================== */
  const PV = (n) => String(n || 1).padStart(4, '0');
  const NRO = (n) => String(n || 0).padStart(8, '0');

  function facturaDe(resumenId) {
    return store.all('facturas').filter((f) => f.resumenId === resumenId).sort((a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn))).pop() || null;
  }

  function filasCierre(p) {
    return billing.computeAll(store.db, p).map((res) => {
      const em = billing.emitido(store.db, res.locatario.id, p);
      return { res, em, f: em ? facturaDe(em.id) : null, l: h.loc(res.locatario.id) };
    }).sort((a, b) => b.res.totales.total - a.res.totales.total);
  }

  const paso = (hecho, titulo, detalle, bloqueado) =>
    `<span class="step ${hecho ? 'is-done' : bloqueado ? 'is-locked' : ''}"><i>${hecho ? icon('check', 'i-sm') : bloqueado ? icon('shield', 'i-sm') : ''}</i><span><strong>${esc(titulo)}</strong>${detalle ? `<small>${detalle}</small>` : ''}</span></span>`;

  async function cerrarUno(locId, p) {
    const base = esBase();
    let em = billing.emitido(store.db, locId, p);
    if (!em) em = await PLX.facturacion.emitir(locId, p, { silent: true });
    if (!em) return { emitido: false };
    let f = facturaDe(em.id);
    if (!base && !f) {
      try { f = await backend.arca.facturar(em.id); } catch (err) { return { emitido: true, error: err.message }; }
    }
    return { emitido: true, facturado: !!f };
  }

  function csvDe(row) {
    const { res, em } = row;
    return billing.toCsv([em ? { res: em.snapshot, numero: em.numero, fecha: em.emitidoEn } : { res, numero: '', fecha: '' }]);
  }

  PLX.views.cierre = {
    title: 'Cierre Mensual',

    render(ctx) {
      const st = ctx.state;
      st.periodo = st.periodo || util.periodOf();
      const p = st.periodo;
      const base = esBase();
      const rows = filasCierre(p);
      const emitidos = rows.filter((r) => r.em).length;
      const facturados = rows.filter((r) => r.f).length;
      const total = util.sum(rows, (r) => r.res.totales.total);
      const hecho = rows.length ? Math.round(((emitidos + (base ? emitidos : facturados)) / (rows.length * 2)) * 100) : 0;
      const cur = util.periodOf();
      const pend = rows.filter((r) => !r.em || (!base && !r.f)).length;

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Cierre Mensual</h1>
            <p class="page-sub">Tres pasos por locatario: emitir el resumen de gastos, facturar en ARCA/AFIP y descargar el archivo contable.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-sm" data-action="descargar-todo" ${rows.length ? '' : 'disabled'}>${icon('download', 'i-sm')} CSV de todos${base ? ' · Ejecutivo' : ''}</button>
            <button class="btn btn-primary btn-sm" data-action="cerrar-mes" ${pend ? '' : 'disabled'}>${icon('file-check', 'i-sm')} Cerrar el mes (${pend})</button>
          </div>
        </div>

        <div class="toolbar">${ui.periodNav(p)}</div>

        ${p >= cur ? `<div class="note is-magenta" style="margin-bottom:16px">${icon('clock', 'i-sm')}<div><strong>${util.periodLabel(p)} está en curso.</strong> Podés cerrar ahora y volver a emitir al terminar el mes: el número del resumen se conserva y la versión se actualiza.</div></div>` : ''}

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Locatarios del período', value: rows.length, hint: `Total con IVA ${util.money0(total)}`, ic: 'users' })}
          ${ui.kpi({ label: 'Resúmenes emitidos', value: `${emitidos} / ${rows.length}`, hint: emitidos === rows.length && rows.length ? 'Todos emitidos' : `${rows.length - emitidos} por emitir`, ic: 'file-check' })}
          ${ui.kpi({ label: 'Facturas ARCA', value: base ? '—' : `${facturados} / ${rows.length}`, hint: base ? 'Disponible en el Plan Ejecutivo' : `${rows.length - facturados} por facturar`, ic: 'receipt', tone: 'magenta' })}
          ${ui.kpi({ label: 'Avance del cierre', value: `${hecho}%`, hint: pend ? `${pend} locatarios con pasos pendientes` : 'Cierre completo', ic: 'chart', tone: pend ? '' : 'magenta' })}
        </div>

        <section class="pcard">
          <header class="pcard-head">
            <div>
              <h2 class="pcard-title">${icon('receipt', 'i-sm')} Cierre por locatario · ${util.periodLabel(p)}</h2>
              <p class="pcard-sub">Cada fila muestra en qué paso está el locatario. «Cerrar» hace los pasos que falten.</p>
            </div>
          </header>
          <div class="pcard-body flush">
            ${ui.table({
              rows,
              empty: `Sin abonos ni consumos en ${util.periodLabel(p)}.`,
              emptyIcon: 'receipt',
              cols: [
                { label: 'Locatario', primary: true, cell: ({ res, l }) => `<span class="strong">${esc(res.locatario.nombreComercial)}</span><span class="sub mono">${esc(res.locatario.numeroCliente || '')}</span>${l && (!l.cuit || !l.razonSocial) ? '<span class="sub" style="color:#f0a0fa">Faltan CUIT o razón social</span>' : ''}` },
                { label: 'Total con IVA', cls: 'num', cell: ({ res }) => `<span class="strong">${util.money(res.totales.total)}</span>` },
                { label: '1 · Resumen', cell: ({ em }) => paso(!!em, em ? 'Emitido' : 'Pendiente', em ? `<span class="mono">${esc(em.numero)}</span>` : '') },
                {
                  label: '2 · Factura ARCA', cell: ({ em, f }) => base
                    ? paso(false, 'Plan Ejecutivo', '', true)
                    : f ? paso(true, f.estado === 'autorizada' ? `Factura ${f.letra}` : `Simulada · ${f.letra}`, f.estado === 'autorizada' ? `CAE ${esc(f.cae)}` : 'Sin CAE · demostración')
                      : paso(false, em ? 'Por facturar' : 'Requiere resumen', '')
                },
                { label: '3 · Archivo contable', cell: ({ em }) => paso(!!em, base ? 'Plan Ejecutivo' : 'CSV listo', em && !base ? 'Un archivo por locatario' : '', base) },
                {
                  label: '', cls: 'actions', cell: ({ res, em, f }) =>
                    ui.iconBtn('ver', 'eye', 'Ver resumen', `data-loc="${res.locatario.id}"`) +
                    ui.iconBtn('csv', 'download', 'Descargar resumen contable (CSV)', `data-loc="${res.locatario.id}"`) +
                    (f ? ui.iconBtn('ver-factura', 'receipt', 'Ver factura', `data-id="${f.id}"`) : '') +
                    `<button type="button" class="btn btn-xs ${em && (f || base) ? '' : 'btn-outline-cyan'}" data-action="cerrar" data-loc="${res.locatario.id}">${em && (f || base) ? 'Re-cerrar' : 'Cerrar'}</button>`
                }
              ]
            })}
          </div>
        </section>

        <div class="note" style="margin-top:16px">${icon('receipt', 'i-sm')}<div><strong>Facturación electrónica.</strong> Con el servidor conectado y el certificado de ARCA/AFIP de tu cuenta, «Cerrar» solicita el CAE de cada factura. En esta demostración el comprobante se arma y queda marcado como <em>Simulación</em>, sin validez fiscal. El archivo contable usa separador «;» y coma decimal, con una línea por concepto y su cuenta.</div></div>`;
    },

    changes: {
      'period-set'(el, e, ctx) { if (el.value) { ctx.state.periodo = el.value; ctx.render(); } }
    },

    actions: {
      'period-prev'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, -1); ctx.render(); },
      'period-next'(el, e, ctx) { ctx.state.periodo = util.shiftPeriod(ctx.state.periodo, 1); ctx.render(); },
      ver(el, e, ctx) { PLX.facturacion.verResumen({ locId: el.dataset.loc, periodo: ctx.state.periodo }); },
      'ver-factura'(el) { PLX.facturacion.verFactura(el.dataset.id); },
      csv(el, e, ctx) {
        const p = ctx.state.periodo;
        const row = filasCierre(p).find((r) => r.res.locatario.id === el.dataset.loc);
        if (!row) return;
        util.download(`${PLX.slug()}-resumen-${util.slug(row.res.locatario.nombreComercial)}-${p}.csv`, csvDe(row), 'text/csv;charset=utf-8');
        ui.toast(`Archivo de ${row.res.locatario.nombreComercial} descargado.`);
      },
      async cerrar(el, e, ctx) {
        el.disabled = true;
        const r = await cerrarUno(el.dataset.loc, ctx.state.periodo);
        if (r.error) ui.toast(r.error, 'warn');
        else if (r.emitido) ui.toast(esBase() ? 'Resumen emitido.' : 'Resumen emitido y factura generada.');
        ctx.render();
      },
      async 'cerrar-mes'(el, e, ctx) {
        const p = ctx.state.periodo;
        const rows = filasCierre(p);
        const base = esBase();
        const sinResumen = rows.filter((r) => !r.em).length;
        const sinFactura = base ? 0 : rows.filter((r) => !r.f).length;
        const ok = await ui.confirm({
          title: `Cerrar ${util.periodLabel(p)}`,
          message: `Se van a ${base ? 'emitir' : 'emitir y facturar'} los pasos pendientes de <strong>${rows.length}</strong> locatarios:<br>• ${sinResumen} resúmenes por emitir${base ? '' : `<br>• ${sinFactura} facturas ARCA por generar`}${base ? '<br><br>La facturación AFIP y los archivos contables requieren el Plan Ejecutivo.' : ''}${p >= util.periodOf() ? '<br><br>El período todavía está en curso.' : ''}`,
          confirmLabel: 'Cerrar el mes'
        });
        if (!ok) return;
        let n = 0, fa = 0, err = '';
        for (const r of rows) {
          const x = await cerrarUno(r.res.locatario.id, p);
          if (x.emitido) n++;
          if (x.facturado) fa++;
          if (x.error) err = x.error;
        }
        ui.toast(`Cierre de ${util.periodLabel(p)}: ${n} resúmenes${base ? '' : ` y ${fa} facturas`}.`, err ? 'warn' : 'ok');
        ctx.render();
      },
      'descargar-todo'(el, e, ctx) {
        const p = ctx.state.periodo;
        const list = filasCierre(p).map(({ res, em }) => (em ? { res: em.snapshot, numero: em.numero, fecha: em.emitidoEn } : { res, numero: '', fecha: '' }));
        util.download(`${PLX.slug()}-cierre-${p}.csv`, billing.toCsv(list), 'text/csv;charset=utf-8');
        if (!esBase()) ui.toast('Archivo contable del cierre descargado.');
      }
    }
  };

  /* ======================================================================
     5 · Vista: Suscripción y marca
     ====================================================================== */
  const TK = () => `${root.PLX_NS}.asesoria.v1`;
  const tickets = () => { try { return JSON.parse(root.localStorage.getItem(TK())) || []; } catch (e) { return []; } };
  const guardarTickets = (l) => { try { root.localStorage.setItem(TK(), JSON.stringify(l)); } catch (e) { /* nada */ } };

  const CMP = [
    ['Abonos de membresía', 'Hasta 5', 'Ilimitados'],
    ['Gestoría en pantalla (contratos, consumos, accesos)', true, true],
    ['Resumen de gastos', 'Con marca de agua', 'Sin marca de agua'],
    ['Historial', '3 meses', 'Completo'],
    ['Facturación AFIP / ARCA', false, true],
    ['Exportación a Excel / CSV', false, true],
    ['Panel «White Label» (tu logo)', false, true],
    ['Soporte y Asesoría técnica', false, true]
  ];
  const celda = (v) => (v === true ? `<span class="yes">${icon('check', 'i-sm')}</span>` : v === false ? '<span class="no">—</span>' : esc(v));

  function redimensionar(file, max = 256) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('Elegí una imagen (PNG, JPG, SVG o WebP).'));
      if (file.size > 3 * 1024 * 1024) return reject(new Error('La imagen supera los 3 MB.'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('La imagen no es válida.'));
        img.onload = () => {
          const k = Math.min(1, max / Math.max(img.width, img.height));
          const c = doc.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k));
          c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  function mostrarCsr(csr) {
    ui.modal({
      title: 'Pedido de certificado (CSR)', size: 'wide', cancelLabel: 'Cerrar',
      sub: 'Subilo en ARCA → Administración de Certificados Digitales.',
      body: `<textarea class="textarea mono" rows="12" readonly id="csr-texto">${esc(csr)}</textarea>`,
      footLeft: `<button type="button" class="btn btn-sm" data-maction="bajar">${icon('download', 'i-sm')} Descargar .csr</button><button type="button" class="btn btn-sm" data-maction="copiar">${icon('copy', 'i-sm')} Copiar</button>`,
      onAction: {
        bajar: () => util.download(`pedido-certificado-${PLX.slug()}.csr`, csr, 'text/plain;charset=utf-8'),
        copiar: () => { try { root.navigator.clipboard.writeText(csr); ui.toast('Pedido copiado.'); } catch (e) { /* nada */ } }
      }
    });
  }

  /* ---------- Conexión con ARCA/AFIP de esta cuenta ---------- */
  function arcaCard(t, ef) {
    const cabecera = (sub) => `<header class="pcard-head"><div><h2 class="pcard-title">${icon('receipt', 'i-sm')} Facturación AFIP / ARCA de tu coworking</h2><p class="pcard-sub">${sub}</p></div></header>`;
    if (!srv()) {
      return `<section class="pcard" style="margin-top:16px">${cabecera('Tu propio CUIT, certificado y punto de venta.')}<div class="pcard-body"><div class="note">${icon('info', 'i-sm')}<div>En esta demostración la factura se <strong>simula</strong> (sin CAE ni validez fiscal). Con el servidor PARALLAX Suite conectás el CUIT y el certificado de ARCA de <em>tu</em> coworking desde acá, en tres pasos.</div></div></div></section>`;
    }
    if (ef.plan !== 'ejecutivo') {
      return `<section class="pcard" style="margin-top:16px">${cabecera('Tu propio CUIT, certificado y punto de venta.')}<div class="pcard-body"><div class="locked-box">${icon('shield')}<div><strong>Facturación AFIP · Plan Ejecutivo</strong><p class="small text-2">Conectá tu CUIT y emití facturas electrónicas desde el panel.</p><button type="button" class="btn btn-sm btn-outline-cyan" data-saas="pagar">Activar Plan Ejecutivo</button></div></div></div></section>`;
    }
    const a = t.arca || {};
    const paso = (n, hecho, titulo, cuerpo) => `<li class="arca-paso${hecho ? ' is-done' : ''}"><span class="n">${hecho ? icon('check', 'i-sm') : n}</span><div><strong>${titulo}</strong>${cuerpo ? `<div class="arca-cuerpo">${cuerpo}</div>` : ''}</div></li>`;

    const p1 = a.tieneClave
      ? `CUIT <span class="mono">${esc(a.cuit)}</span> · punto de venta <span class="mono">${esc(a.puntoVenta)}</span> · ${a.entorno === 'produccion' ? 'producción' : 'homologación (pruebas)'}${a.solicitudPendiente ? ` <button type="button" class="btn btn-xs btn-ghost" data-action="arca-ver-csr">Ver pedido de certificado</button>` : ''}`
      : `<div class="form-grid arca-form">
           <div class="field"><label for="ar-cuit">CUIT del contribuyente</label><input class="input" id="ar-cuit" inputmode="numeric" placeholder="30-12345678-1" maxlength="13"></div>
           <div class="field"><label for="ar-rs">Razón social</label><input class="input" id="ar-rs" placeholder="Mi Coworking S.A." maxlength="100"></div>
           <div class="field"><label for="ar-pv">N.º de punto de venta</label><input class="input num" id="ar-pv" type="number" min="1" max="99999" placeholder="1"></div>
           <div class="field"><label for="ar-ent">Entorno</label><select class="select" id="ar-ent"><option value="homologacion">Homologación (pruebas)</option><option value="produccion">Producción</option></select></div>
         </div>
         <button type="button" class="btn btn-sm btn-primary" data-action="arca-solicitar">Generar pedido de certificado</button>`;
    const p2 = !a.tieneClave ? '' : a.tieneCertificado
      ? `Certificado cargado · vence el ${esc(util.fmtDate(util.localDateOfIso(a.certificadoVence)))}`
      : `<ol class="arca-sub"><li>En ARCA entrá con tu clave fiscal a <strong>Administración de Certificados Digitales</strong>, subí el pedido (CSR) y descargá el certificado (.crt).</li><li>En el <strong>Administrador de Relaciones de Clave Fiscal</strong>, asociá ese certificado al servicio <strong>wsfe</strong> y dá de alta un punto de venta <em>Factura electrónica · Web Services</em>.</li><li>Pegá acá el certificado:</li></ol>
         <textarea class="textarea mono" id="ar-crt" rows="5" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
         <div style="margin-top:8px"><button type="button" class="btn btn-sm btn-primary" data-action="arca-cert">Guardar certificado</button></div>`;
    const p3 = a.tieneCertificado
      ? `${a.conexionProbada ? (a.conexionOk ? `${ui.badge('Conexión verificada', 'cyan', true)} <span class="small text-2">${esc(util.fmtDateTime(a.conexionProbada))}</span>` : `${ui.badge('Falló la última prueba', 'magenta', true)}`) : '<span class="small text-2">Todavía no probaste la conexión.</span>'}
         <div class="arca-acciones"><button type="button" class="btn btn-sm btn-primary" data-action="arca-probar">Probar conexión</button><button type="button" class="btn btn-sm" data-action="arca-config">Punto de venta o entorno</button><button type="button" class="btn btn-sm btn-ghost" data-action="arca-reemplazar">Generar clave nueva</button><button type="button" class="btn btn-sm btn-ghost" data-action="arca-desconectar">Desconectar</button></div>`
      : '';
    const vence = a.certificadoVence && (new Date(a.certificadoVence).getTime() - Date.now()) < 60 * 86400000
      ? `<div class="note is-magenta" style="margin-bottom:14px">${icon('alert', 'i-sm')}<div>Tu certificado de ARCA vence pronto. Generá una clave nueva y pedí otro certificado antes de esa fecha.</div></div>` : '';
    return `<section class="pcard" style="margin-top:16px">${cabecera('Cada cuenta factura con su propio CUIT y certificado. La clave privada se guarda cifrada y nunca sale del servidor.')}
      <div class="pcard-body">${vence}<ol class="arca-pasos">
        ${paso(1, a.tieneClave, 'Datos fiscales y pedido de certificado', p1)}
        ${paso(2, a.tieneCertificado, 'Certificado de ARCA', p2)}
        ${paso(3, a.tieneCertificado && a.conexionOk, 'Probar la conexión', p3)}
      </ol></div></section>`;
  }

  /* ---------- Facturas que PARALLAX Suite le emite al suscriptor ---------- */
  const ESTADO_FS = {
    emitida: ['Emitida', 'cyan'], 'pendiente-datos': ['Faltan tus datos fiscales', 'magenta'],
    'pendiente-emision': ['En preparación', 'outline'], error: ['Reintentando', 'magenta']
  };
  function facturacionServicioCard(t) {
    if (!srv()) return '';
    const f = t.facturacion || {};
    const lista = t.facturasServicio || [];
    const pend = lista.some((x) => x.estado !== 'emitida');
    return `<section class="pcard" style="margin-top:16px">
      <header class="pcard-head"><div><h2 class="pcard-title">${icon('file-check', 'i-sm')} Facturas de tu suscripción</h2><p class="pcard-sub">Por cada cobro te emitimos la factura electrónica con estos datos fiscales.</p></div>${pend ? `<button type="button" class="btn btn-xs" data-action="reintentar-facturas">${icon('refresh', 'i-sm')} Reintentar</button>` : ''}</header>
      <div class="pcard-body">
        <div class="form-grid arca-form">
          <div class="field"><label for="fs-cuit">CUIT</label><input class="input" id="fs-cuit" inputmode="numeric" maxlength="13" value="${esc(f.cuit || '')}" placeholder="30-12345678-1"></div>
          <div class="field"><label for="fs-rs">Razón social</label><input class="input" id="fs-rs" maxlength="100" value="${esc(f.razonSocial || '')}"></div>
          <div class="field"><label for="fs-iva">Condición frente al IVA</label><select class="select" id="fs-iva">${['Responsable Inscripto', 'Monotributo', 'Exento', 'Consumidor Final'].map((c) => `<option${c === (f.condicionIva || 'Responsable Inscripto') ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="field"><label for="fs-dom">Domicilio fiscal</label><input class="input" id="fs-dom" maxlength="150" value="${esc(f.domicilio || '')}"></div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" data-action="guardar-facturacion">Guardar datos fiscales</button>
      </div>
      ${lista.length ? `<div class="pcard-body flush">${ui.table({
        rows: lista,
        cols: [
          { label: 'Comprobante', primary: true, cell: (x) => `<span class="strong mono">${x.estado === 'emitida' ? `${esc(x.letra)} ${String(x.puntoVenta).padStart(4, '0')}-${String(x.comprobante).padStart(8, '0')}` : esc(x.numero)}</span><span class="sub">${esc(util.fmtDate(x.fecha))}</span>` },
          { label: 'Importe', cls: 'num', cell: (x) => util.money(x.total) },
          { label: 'Estado', cell: (x) => `${ui.badge((ESTADO_FS[x.estado] || ['—'])[0], (ESTADO_FS[x.estado] || [0, 'outline'])[1], true)}${x.error ? `<span class="sub" title="${esc(x.error)}">${esc(x.error.slice(0, 60))}</span>` : ''}` },
          { label: '', cls: 'actions', cell: (x) => (x.estado === 'emitida' ? ui.iconBtn('ver-factura-servicio', 'eye', 'Ver comprobante', `data-id="${x.id}"`) : '') }
        ]
      })}</div>` : ''}
    </section>`;
  }

  function enlaceLocatarios(t) {
    if (!srv() || !t.slug) return '';
    const url = new URL(`ingresar.html?cuenta=${encodeURIComponent(t.slug)}`, root.location.href).href;
    return `<section class="pcard" style="margin-top:16px"><header class="pcard-head"><div><h2 class="pcard-title">${icon('users', 'i-sm')} Enlace de ingreso para tus locatarios</h2><p class="pcard-sub">Compartilo con tus clientes: ingresan al Área de Miembros de tu coworking con el usuario que les crees en su legajo.</p></div></header><div class="pcard-body"><div class="inline-form"><input class="input mono" id="enlace-miembros" readonly value="${esc(url)}"><button type="button" class="btn btn-sm" data-action="copiar-enlace">${icon('copy', 'i-sm')} Copiar</button></div></div></section>`;
  }

  PLX.views.suscripcion = {
    title: 'Suscripción y marca',

    render() {
      const t = S.tenant();
      const ef = E();
      const p = store.config().prestador || {};
      const n = abonosVigentes();
      const base = ef.plan === 'base';
      const pct = base ? Math.min(100, Math.round((n / MAX_BASE) * 100)) : 0;
      const pagos = (t.pagos || []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
      const tks = (srv() ? (t.tickets || []) : tickets()).slice().reverse();

      const estadoTexto = ef.estado === 'trial'
        ? `Prueba gratuita · ${ef.diasTrial} ${ef.diasTrial === 1 ? 'día restante' : 'días restantes'}`
        : ef.estado === 'impaga' ? 'Suspendida por falta de pago'
          : ef.plan === 'base' ? 'Sin costo' : `Próximo cobro el ${fechaCorta(t.proximoCobro)}`;

      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Suscripción y marca</h1>
            <p class="page-sub">Tu plan, el estado de la cuenta, la marca de tu coworking y el soporte técnico.</p>
          </div>
          <div class="page-actions">
            ${ef.plan === 'ejecutivo' && ef.estado === 'activa' ? '' : `<button class="btn btn-primary btn-sm" data-saas="pagar">${icon('receipt', 'i-sm')} ${ef.plan === 'base' ? 'Pasar al Plan Ejecutivo' : 'Activar Plan Ejecutivo'}</button>`}
            ${ef.plan === 'ejecutivo' ? `<button class="btn btn-sm" data-saas="base">Pasar al Plan Base</button>` : ''}
          </div>
        </div>

        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Estado', value: NOMBRE_ESTADO[ef.estado], hint: estadoTexto, ic: 'shield', tone: ef.estado === 'impaga' ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Plan', value: ef.plan === 'base' ? 'Base' : 'Ejecutivo', hint: ef.estado === 'trial' ? 'Prueba con todas las funciones' : ef.plan === 'base' ? '$0 por mes' : 'USD 15 · ARS 20.000 por mes', ic: 'layers' })}
          ${ui.kpi({ label: 'Abonos vigentes', value: base ? `${n} / ${MAX_BASE}` : n, hint: base ? 'Límite del Plan Base' : 'Sin límite en el Plan Ejecutivo', ic: 'contract', tone: base && n >= MAX_BASE ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Cuenta', value: `<span class="kpi-small">${esc(t.nombre)}</span>`, hint: esc(t.email), ic: 'office' })}
        </div>
        ${base ? `<div class="meter" role="img" aria-label="${n} de ${MAX_BASE} abonos usados"><i style="width:${pct}%"></i></div>` : ''}

        <section class="pcard" style="margin-top:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('layers', 'i-sm')} Comparativa de planes</h2><p class="pcard-sub">Tu plan actual está resaltado.</p></div></header>
          <div class="pcard-body flush">
            <div class="table-wrap"><table class="tbl cmp">
              <thead><tr><th>Función</th><th class="${base ? 'is-cur' : ''}">Plan Base · $0</th><th class="${!base ? 'is-cur' : ''}">Plan Ejecutivo · USD 15 / ARS 20.000</th></tr></thead>
              <tbody>${CMP.map((r) => `<tr><td class="primary">${esc(r[0])}</td><td class="${base ? 'is-cur' : ''}">${celda(r[1])}</td><td class="${!base ? 'is-cur' : ''}">${celda(r[2])}</td></tr>`).join('')}</tbody>
            </table></div>
          </div>
        </section>

        ${arcaCard(t, ef)}
        ${enlaceLocatarios(t)}
        ${facturacionServicioCard(t)}

        <div class="grid grid-3-2" style="margin-top:16px">
          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('badge', 'i-sm')} Marca de tu coworking · White Label</h2><p class="pcard-sub">Tu nombre y tu logo en el panel, en los resúmenes y en los contratos.</p></div></header>
            <div class="pcard-body">
              ${ef.plan === 'ejecutivo' ? `
                <div class="brand-edit">
                  <div class="brand-prev"><img src="${esc(PLX.logo())}" alt="Logo actual" width="64" height="64"></div>
                  <div class="brand-form">
                    <label class="small text-2" for="mk-nombre">Nombre comercial</label>
                    <div class="inline-form">
                      <input class="input" id="mk-nombre" value="${esc(p.nombre || t.nombre)}" maxlength="60" data-enter="guardar-nombre">
                      <button type="button" class="btn btn-sm btn-primary" data-action="guardar-nombre">Guardar</button>
                    </div>
                    <div class="inline-form" style="margin-top:12px">
                      <label class="btn btn-sm" style="cursor:pointer">${icon('upload', 'i-sm')} Subir logo<input type="file" accept="image/*" hidden data-change="logo"></label>
                      ${p.logo ? `<button type="button" class="btn btn-sm btn-ghost" data-action="quitar-logo">Quitar logo</button>` : ''}
                    </div>
                    <p class="tiny muted" style="margin-top:8px">PNG, JPG, SVG o WebP de hasta 3 MB. Se ajusta a 256 px.</p>
                  </div>
                </div>` : `
                <div class="locked-box">${icon('shield')}<div><strong>Marca propia · Plan Ejecutivo</strong><p class="small text-2">En el Plan Base el panel muestra la marca PARALLAX Suite. Pasá al Plan Ejecutivo para subir tu logo.</p><button type="button" class="btn btn-sm btn-outline-cyan" data-saas="pagar">Activar Plan Ejecutivo</button></div></div>`}
            </div>
          </section>

          <section class="pcard">
            <header class="pcard-head"><div><h2 class="pcard-title">${icon('inbox', 'i-sm')} Soporte y Asesoría técnica</h2><p class="pcard-sub">Consultas sobre tu cuenta, carga de datos o facturación.</p></div>
              ${ef.plan === 'ejecutivo' ? `<button class="btn btn-xs btn-primary" data-action="nuevo-ticket">${icon('plus', 'i-sm')} Nueva consulta</button>` : ''}</header>
            <div class="pcard-body ${tks.length ? 'flush' : ''}">
              ${ef.plan !== 'ejecutivo'
                ? `<div class="locked-box">${icon('shield')}<div><strong>Incluido en el Plan Ejecutivo</strong><p class="small text-2">Asesoría técnica para implementar tu coworking, importar tus locatarios y configurar ARCA/AFIP.</p></div></div>`
                : tks.length ? `<div class="list">${tks.slice(0, 6).map((k) => `<div class="list-item"><span class="avatar">${icon('inbox', 'i-sm')}</span><div class="grow"><div class="title">${esc(k.asunto)}</div><div class="meta">${util.fmtDateTime(k.fecha)} · ${esc(k.id)}</div></div>${ui.badge('Recibida', 'cyan', true)}</div>`).join('')}</div>`
                  : ui.empty('Todavía no enviaste consultas.', 'inbox')}
            </div>
          </section>
        </div>

        <section class="pcard" style="margin-top:16px">
          <header class="pcard-head"><div><h2 class="pcard-title">${icon('receipt', 'i-sm')} Pagos de la suscripción</h2><p class="pcard-sub">Comprobantes de PARALLAX Suite a tu cuenta.</p></div></header>
          <div class="pcard-body flush">
            ${ui.table({
              rows: pagos,
              empty: ef.plan === 'base' ? 'El Plan Base no genera cobros.' : 'Todavía no hay pagos registrados.',
              emptyIcon: 'receipt',
              cols: [
                { label: 'Fecha', primary: true, cell: (x) => `<span class="strong">${fechaCorta(x.fecha)}</span>` },
                { label: 'Concepto', cell: (x) => esc(x.concepto) },
                { label: 'Medio', cell: (x) => esc(x.medio) },
                { label: 'Importe', cls: 'num', cell: (x) => `USD ${x.usd} · ${util.money0(x.ars)}` },
                { label: 'Estado', cell: () => ui.badge('Acreditado', 'cyan', true) }
              ]
            })}
          </div>
        </section>`;
    },

    changes: {
      async logo(el) {
        const f = el.files && el.files[0];
        if (!f) return;
        try {
          const url = await redimensionar(f);
          store.setConfig({ prestador: { logo: url } });
          refrescar();
          ui.toast('Logo actualizado. Ya se ve en el panel y en los resúmenes.');
        } catch (e) { ui.toast(e.message, 'warn'); }
        el.value = '';
      }
    },

    actions: {
      async 'guardar-facturacion'() {
        try {
          await S.srv.guardarFacturacion({ cuit: $('#fs-cuit').value, razonSocial: $('#fs-rs').value, condicionIva: $('#fs-iva').value, domicilio: $('#fs-dom').value });
          ui.toast('Datos fiscales guardados.');
          PLX.app.render();
        } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'reintentar-facturas'() {
        try { await S.srv.reintentarFacturas(); ui.toast('Se reintentó la emisión.'); PLX.app.render(); } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'ver-factura-servicio'(el) {
        try {
          const r = await S.srv.factura(el.dataset.id);
          const fa = r.factura.factura || {};
          const nro = `${String(fa.puntoVenta).padStart(4, '0')}-${String(fa.numero).padStart(8, '0')}`;
          ui.modal({
            title: `Factura ${fa.letra} ${nro}`, sub: r.factura.concepto, size: 'narrow', cancelLabel: 'Cerrar',
            body: `<dl class="dl">
              <div><dt>Emisor</dt><dd>${esc(r.emisor.nombre)}${r.emisor.cuit ? ` · CUIT ${esc(r.emisor.cuit)}` : ''}<br>${esc(r.emisor.condicionIva)}</dd></div>
              <div><dt>Receptor</dt><dd>${esc(r.receptor.razonSocial || '')} · CUIT ${esc(r.receptor.cuit || '')}<br>${esc(r.receptor.condicionIva || '')}</dd></div>
              <div><dt>Fecha</dt><dd>${esc(util.fmtDate(fa.fecha || r.factura.fecha))}</dd></div>
              <div><dt>Importe total</dt><dd><strong>${util.money(r.factura.total)}</strong>${fa.iva ? ` · IVA ${util.money(fa.iva)}` : ''}</dd></div>
              <div><dt>CAE</dt><dd class="mono">${esc(fa.cae || '')} · vence ${esc(fa.caeVto || '')}</dd></div>
              <div><dt>Entorno</dt><dd>${fa.entorno === 'produccion' ? 'Producción' : 'Homologación (sin validez fiscal)'}</dd></div>
            </dl>${fa.qr ? `<p style="margin-top:14px"><a class="btn btn-sm" href="${esc(fa.qr)}" target="_blank" rel="noopener">${icon('external', 'i-sm')} Verificar en ARCA (QR)</a></p>` : ''}`
          });
        } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'arca-solicitar'() {
        const cuit = ($('#ar-cuit').value || '').replace(/\D/g, '');
        const pv = Number($('#ar-pv').value);
        if (cuit.length !== 11) return ui.toast('El CUIT debe tener 11 dígitos.', 'warn');
        if (!(pv >= 1)) return ui.toast('Indicá el número de punto de venta.', 'warn');
        try {
          const r = await S.srv.arca.solicitud({ cuit, razonSocial: $('#ar-rs').value, puntoVenta: pv, entorno: $('#ar-ent').value });
          ui.toast('Pedido de certificado generado. Seguí con el paso 2.');
          mostrarCsr(r.csr);
          PLX.app.render();
        } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'arca-ver-csr'() {
        try { mostrarCsr((await S.srv.arca.csr()).csr); } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'arca-cert'() {
        const pem = ($('#ar-crt').value || '').trim();
        if (!pem) return ui.toast('Pegá el certificado que descargaste de ARCA.', 'warn');
        try { await S.srv.arca.certificado(pem); ui.toast('Certificado guardado. Probá la conexión.'); PLX.app.render(); } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'arca-probar'(el) {
        el.disabled = true;
        try { await S.srv.arca.probar(); ui.toast('Conexión con ARCA verificada.'); } catch (e) { ui.toast(e.message, 'warn'); }
        PLX.app.render();
      },
      'arca-config'() {
        const a = (S.tenant().arca) || {};
        ui.modal({
          title: 'Punto de venta y entorno', size: 'narrow',
          body: ui.form([
            { name: 'puntoVenta', label: 'N.º de punto de venta', type: 'number', required: true, min: 1, value: a.puntoVenta },
            { name: 'entorno', label: 'Entorno', type: 'select', options: [{ value: 'homologacion', label: 'Homologación (pruebas)' }, { value: 'produccion', label: 'Producción' }], value: a.entorno },
            { type: 'html', span: 2, html: '<p class="tiny muted">El certificado de homologación no sirve en producción: para facturar en producción pedí el certificado en el entorno de producción de ARCA.</p>' }
          ]),
          submitLabel: 'Guardar',
          onSubmit: (v) => { S.srv.arca.configuracion({ puntoVenta: v.puntoVenta, entorno: v.entorno }).then(() => { ui.toast('Datos actualizados. Probá la conexión.'); PLX.app.render(); }).catch((e) => ui.toast(e.message, 'warn')); }
        });
      },
      async 'arca-reemplazar'() {
        const a = (S.tenant().arca) || {};
        const ok = await ui.confirm({ title: 'Generar una clave nueva', message: 'Se crea una clave privada y un pedido de certificado nuevos. Hasta que cargues el nuevo certificado no vas a poder facturar.', confirmLabel: 'Generar clave nueva', danger: true });
        if (!ok) return;
        try {
          const r = await S.srv.arca.solicitud({ cuit: a.cuit, razonSocial: a.razonSocial, puntoVenta: a.puntoVenta, entorno: a.entorno, reemplazar: true });
          mostrarCsr(r.csr);
          PLX.app.render();
        } catch (e) { ui.toast(e.message, 'warn'); }
      },
      async 'arca-desconectar'() {
        const ok = await ui.confirm({ title: 'Desconectar ARCA', message: 'Se borran el CUIT, la clave y el certificado de esta cuenta. Las facturas ya emitidas se conservan.', confirmLabel: 'Desconectar', danger: true });
        if (!ok) return;
        try { await S.srv.arca.desconectar(); ui.toast('ARCA desconectado.'); PLX.app.render(); } catch (e) { ui.toast(e.message, 'warn'); }
      },
      'copiar-enlace'() {
        const i = $('#enlace-miembros');
        i.select();
        try { root.navigator.clipboard.writeText(i.value); ui.toast('Enlace copiado.'); } catch (e) { doc.execCommand && doc.execCommand('copy'); }
      },
      'guardar-nombre'() {
        const v = ($('#mk-nombre').value || '').trim();
        if (v.length < 2) return ui.toast('Ingresá un nombre de al menos 2 letras.', 'warn');
        store.setConfig({ prestador: { nombre: v } });
        if (srv()) S.srv.guardarNombre(v).catch((e) => ui.toast(e.message, 'warn'));
        else S.actualizar(tid(), { nombre: v });
        refrescar();
        ui.toast('Nombre comercial actualizado.');
      },
      'quitar-logo'() {
        store.setConfig({ prestador: { logo: '' } });
        refrescar();
        ui.toast('Se volvió al emblema por defecto.');
      },
      'nuevo-ticket'() {
        ui.modal({
          title: 'Consulta a Asesoría técnica',
          sub: 'Te respondemos por email en el próximo día hábil.',
          size: 'narrow',
          body: ui.form([
            { name: 'asunto', label: 'Asunto', required: true, span: 2, placeholder: 'Ej.: Importar locatarios desde Excel' },
            { name: 'detalle', label: 'Detalle', type: 'textarea', required: true, span: 2 }
          ]),
          submitLabel: 'Enviar consulta',
          onSubmit: (v) => {
            if (srv()) {
              S.srv.asesoria(v.asunto, v.detalle).then(() => { ui.toast('Consulta enviada a Asesoría técnica.'); PLX.app.render(); }).catch((e) => ui.toast(e.message, 'warn'));
              return;
            }
            const l = tickets();
            l.push({ id: `AT-${String(l.length + 1).padStart(4, '0')}`, fecha: new Date().toISOString(), asunto: v.asunto, detalle: v.detalle });
            guardarTickets(l);
            ui.toast('Consulta enviada a Asesoría técnica.');
            PLX.app.render();
          }
        });
      }
    }
  };

  /* ======================================================================
     6 · Arranque
     ====================================================================== */
  /* Con el servidor, si la suscripción está impaga el servidor no entrega los datos (402):
     se muestra el bloqueo en vez del error de carga. */
  let arranqueBloqueado = false;
  PLX.onBootError = (e) => {
    if (e && e.status === 402 && srv() && E().bloqueada) {
      arranqueBloqueado = true;
      renderLock();
      return true;
    }
    return false;
  };

  /* Regreso desde Mercado Pago: el aviso (webhook) puede tardar unos segundos. */
  async function verificarPago() {
    const q = new URLSearchParams(root.location.search);
    if (q.get('pago') !== 'ok') return;
    await S.srv.detectar();
    if (!S.srv.sesion) return;
    ui.toast('Verificando tu pago con Mercado Pago…');
    for (let i = 0; i < 12; i++) {
      try { await S.srv.sincronizar(); } catch (e) { /* se reintenta */ }
      if (S.tenant().estado === 'activa' && S.tenant().plan === 'ejecutivo') {
        root.history.replaceState(null, '', `suite-panel.html${root.location.hash}`);
        if (arranqueBloqueado) { root.location.reload(); return; }
        refrescar();
        ui.toast('Suscripción activa. ¡Gracias! Gestoría habilitada.');
        return;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    ui.toast('Mercado Pago todavía no confirmó el pago. Se actualizará solo apenas llegue el aviso.', 'warn');
  }
  verificarPago();

  store.on(() => { renderMarca(); renderBanner(); });
  // Se espera a que el panel termine de cargar los datos
  const t0 = setInterval(() => {
    if (!doc.body.classList.contains('is-ready')) return;
    clearInterval(t0);
    refrescar();
  }, 60);
  // El estado puede cambiar por fecha o por un pago/cancelación: se revisa periódicamente
  setInterval(async () => {
    if (srv()) {
      try {
        await S.srv.refrescar();
        if (arranqueBloqueado && !E().bloqueada) { root.location.reload(); return; }
      } catch (e) { /* sin conexión: se reintenta */ }
    }
    if (doc.body.classList.contains('is-ready')) { renderMarca(); renderBanner(); renderVerif(); renderLock(); } else if (arranqueBloqueado) renderLock();
  }, 60000);
})(window);
