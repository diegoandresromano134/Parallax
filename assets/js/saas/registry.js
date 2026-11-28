/* ==========================================================================
   PARALLAX Suite · Registro de suscriptores (multi-tenant)
   ---------------------------------------------------------------------------
   Cada dueño de coworking que se suscribe es un «tenant»: tiene su propio
   espacio de datos (contratos, locatarios, consumos, resúmenes y facturas),
   su plan y el estado de su suscripción.

   · Landing (suite.html) y panel (suite-panel.html) comparten este registro.
   · Los datos de cada tenant viven bajo el prefijo `plxsaas.<id>.` del
     almacenamiento del navegador (ver PLX_NS en store.js y backend.js).
   · Es una DEMOSTRACIÓN: el registro, el inicio de sesión y el cobro de la
     suscripción son ilustrativos. En producción los resuelve un servidor
     con base de datos por tenant y una pasarela de pago.

   Debe cargarse ANTES que store.js / backend.js, porque define PLX_NS.
   ========================================================================== */
(function (root) {
  'use strict';

  const REG_KEY = 'plxsaas.registro.v1';
  const SES_KEY = 'plxsaas.sesion.v1';
  const TRIAL_DIAS = 14;
  const DAY = 86400000;

  const PLANES = {
    base: {
      id: 'base', nombre: 'Plan Base', usd: 0, ars: 0, maxAbonos: 5,
      incluye: ['Hasta 5 abonos de membresía', 'Gestoría básica en pantalla', 'Resumen con marca de agua'],
      limites: ['Sin exportación contable', 'Sin facturación AFIP', 'Historial de 3 meses', 'Sin marca propia']
    },
    ejecutivo: {
      id: 'ejecutivo', nombre: 'Plan Ejecutivo', usd: 15, ars: 20000, maxAbonos: Infinity,
      incluye: ['Locatarios ilimitados', 'Historial completo', 'Facturación AFIP activada', 'Exportación a Excel/CSV', 'Soporte y Asesoría técnica', 'Panel «White Label» con tu propio logo']
    }
  };

  /* ---------- Utilidades ---------- */
  const ls = {
    get(k) { try { return JSON.parse(root.localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { root.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { root.localStorage.removeItem(k); } catch (e) { /* nada */ } }
  };
  const iso = (d) => new Date(d).toISOString();
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const diasHasta = (fecha) => Math.ceil((new Date(fecha).getTime() - today0()) / DAY);
  const uid = () => `t_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
  const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'coworking';

  async function hash(password, salt) {
    const data = new TextEncoder().encode(`${salt}:${password}`);
    if (root.crypto && root.crypto.subtle) {
      const buf = await root.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) { h ^= data[i]; h = Math.imul(h, 16777619); }
    return `fnv-${(h >>> 0).toString(16)}`;
  }

  /* ---------- Registro ---------- */
  const lista = () => ls.get(REG_KEY) || [];
  const guardar = (l) => ls.set(REG_KEY, l);

  const DEMOS = [
    { id: 't_parallax', nombre: 'Parallax Coworking', duenio: 'Administración Parallax', email: 'demo@parallax.example', plan: 'ejecutivo', estado: 'activa', cobroEn: 5, lite: false, nota: 'Tres unidades de negocio conviviendo en simultáneo' },
    { id: 't_nodo', nombre: 'Nodo Norte Cowork', duenio: 'Lucía Benítez', email: 'base@nodonorte.example', plan: 'base', estado: 'activa', cobroEn: null, lite: true, nota: 'Plan Base: hasta 5 abonos, resumen con marca de agua' },
    { id: 't_delta', nombre: 'Estudio Delta', duenio: 'Marcos Ibarra', email: 'trial@estudiodelta.example', plan: 'ejecutivo', estado: 'trial', trialEn: 3, lite: true, nota: 'Prueba gratuita: quedan pocos días' },
    { id: 't_faro', nombre: 'Faro Hub', duenio: 'Sofía Arce', email: 'impago@farohub.example', plan: 'ejecutivo', estado: 'impaga', cobroEn: -9, lite: true, nota: 'Suscripción impaga: Gestoría suspendida' }
  ];
  const DEMO_PASS = 'demo1234';

  async function ensureDemo() {
    let l = lista();
    let cambio = false;
    for (const d of DEMOS) {
      if (l.some((t) => t.id === d.id)) continue;
      const salt = uid();
      const t = {
        id: d.id, nombre: d.nombre, duenio: d.duenio, email: d.email, demo: true, lite: d.lite, nota: d.nota,
        plan: d.plan, estado: d.estado, salt, hash: await hash(DEMO_PASS, salt), creado: iso(Date.now() - 120 * DAY)
      };
      if (d.estado === 'trial') t.trialHasta = iso(today0() + d.trialEn * DAY);
      if (d.cobroEn != null) t.proximoCobro = iso(today0() + d.cobroEn * DAY);
      t.pagos = d.plan === 'ejecutivo' && d.estado !== 'trial'
        ? [1, 2, 3].map((n) => ({ id: `pg_${d.id}_${n}`, fecha: iso(today0() - (n * 30 - (d.cobroEn || 0)) * DAY), concepto: 'Suscripción Plan Ejecutivo', usd: 15, ars: 20000, medio: 'Tarjeta •••• 4242' }))
        : [];
      l.push(t);
      cambio = true;
    }
    if (cambio) guardar(l);
    return l;
  }

  /** Estado efectivo de la suscripción (la fuente de verdad del bloqueo). */
  function efectivo(t) {
    if (!t) return null;
    let estado = t.estado;
    let motivo = '';
    if (estado === 'trial' && diasHasta(t.trialHasta) < 0) { estado = 'impaga'; motivo = 'La prueba gratuita terminó.'; }
    if (estado === 'activa' && t.plan === 'ejecutivo' && t.proximoCobro && diasHasta(t.proximoCobro) < -3) { estado = 'impaga'; motivo = 'El cobro mensual no se acreditó.'; }
    if (estado === 'impaga' && !motivo) motivo = t.plan === 'ejecutivo' ? 'El cobro mensual no se acreditó.' : '';
    const diasTrial = t.estado === 'trial' ? Math.max(0, diasHasta(t.trialHasta)) : null;
    const diasCobro = t.proximoCobro ? diasHasta(t.proximoCobro) : null;
    // Durante la prueba se usan todas las funciones del Plan Ejecutivo
    const plan = estado === 'trial' ? 'ejecutivo' : t.plan;
    return {
      plan, planDef: PLANES[plan], planContratado: t.plan, estado, motivo, diasTrial, diasCobro,
      bloqueada: estado === 'impaga',
      avisoCobro: estado === 'activa' && t.plan === 'ejecutivo' && diasCobro != null && diasCobro <= 7
    };
  }

  /* ---------- Sesión ---------- */
  const sesion = () => {
    const s = ls.get(SES_KEY);
    return s && s.exp > Date.now() ? s : null;
  };
  /* ---------- Modo servidor (PARALLAX_MODE=suite) ----------
     Con el servidor Suite en marcha, el registro, el ingreso, la suscripción
     y el certificado de ARCA son reales: viven en el servidor. Sin servidor,
     todo es la demostración local de más abajo. */
  const srv = { detectado: false, activo: false, estado: null, cuenta: null };

  async function llamar(ruta, { metodo = 'GET', cuerpo } = {}) {
    const r = await fetch(ruta, {
      method: metodo, credentials: 'same-origin', cache: 'no-store',
      headers: cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined
    });
    let j = null;
    try { j = await r.json(); } catch (e) { /* sin cuerpo */ }
    if (!r.ok) throw Object.assign(new Error((j && j.error) || `Error ${r.status}`), { status: r.status });
    return j;
  }

  let detectando = null;
  function detectar() {
    // Una sola consulta: si dos partes preguntan a la vez, ambas esperan el mismo resultado
    if (!detectando) detectando = detectarAhora();
    return detectando;
  }
  async function detectarAhora() {
    srv.detectado = true;
    try {
      const r = await fetch('api/estado', { credentials: 'same-origin', cache: 'no-store' });
      if (r.ok && r.headers.get('X-Parallax') === 'servidor') {
        const j = await r.json();
        if (j.suite) { srv.activo = true; srv.estado = j; srv.cuenta = j.cuenta || null; }
      }
    } catch (e) { /* sin servidor: demostración local */ }
    return srv.estado;
  }

  const deServidor = (c) => ({
    id: c.id, nombre: c.nombre, duenio: c.duenio, email: c.email, demo: false, lite: false, slug: c.slug,
    plan: c.plan, estado: c.estado, trialHasta: c.trialHasta, proximoCobro: c.proximoCobro, pagos: c.pagos || [], tickets: c.tickets || [],
    cobro: c.cobro, arca: c.arca, servidor: true, emailVerificado: c.emailVerificado !== false,
    facturacion: c.facturacion || {}, facturasServicio: c.facturasServicio || []
  });

  const tenantActual = () => {
    if (srv.activo && srv.cuenta) return deServidor(srv.cuenta);
    const s = sesion();
    return s ? lista().find((t) => t.id === s.tenantId) || null : null;
  };

  const conCuenta = (r) => { if (r && r.cuenta) srv.cuenta = r.cuenta; return r; };
  const servidorApi = {
    get activo() { return srv.activo; },
    get sesion() { return srv.activo && !!srv.cuenta; },
    detectar,
    async ingresar(email, password) {
      const r = await llamar('api/ingresar', { metodo: 'POST', cuerpo: { usuario: email, password } });
      ls.del(SES_KEY);
      srv.estado = null; srv.detectado = false; detectando = null; await detectar();
      return r;
    },
    async registrar(datos) {
      const r = await llamar('api/suite/registro', { metodo: 'POST', cuerpo: datos });
      ls.del(SES_KEY);
      return conCuenta(r);
    },
    async refrescar() { return conCuenta(await llamar('api/suite/cuenta')); },
    verificarEmail: (token) => llamar('api/suite/verificar', { metodo: 'POST', cuerpo: { token } }),
    reenviarVerificacion: () => llamar('api/suite/verificacion/reenviar', { metodo: 'POST', cuerpo: {} }),
    recuperar: (email) => llamar('api/suite/recuperar', { metodo: 'POST', cuerpo: { email } }),
    restablecer: (token, password) => llamar('api/suite/restablecer', { metodo: 'POST', cuerpo: { token, password } }),
    async guardarFacturacion(datos) { return conCuenta(await llamar('api/suite/facturacion/datos', { metodo: 'POST', cuerpo: datos })); },
    async reintentarFacturas() { return conCuenta(await llamar('api/suite/facturas/reintentar', { metodo: 'POST', cuerpo: {} })); },
    factura: (id) => llamar(`api/suite/facturas/${encodeURIComponent(id)}`),
    async sincronizar() { return conCuenta(await llamar('api/suite/suscripcion/sincronizar', { metodo: 'POST', cuerpo: {} })); },
    async iniciarPago(emailMercadoPago) { return llamar('api/suite/suscripcion/iniciar', { metodo: 'POST', cuerpo: { emailMercadoPago } }); },
    async pasarABase() { return conCuenta(await llamar('api/suite/suscripcion/base', { metodo: 'POST', cuerpo: {} })); },
    async guardarNombre(nombre) { return conCuenta(await llamar('api/suite/cuenta', { metodo: 'POST', cuerpo: { nombre } })); },
    async asesoria(asunto, detalle) { return conCuenta(await llamar('api/suite/asesoria', { metodo: 'POST', cuerpo: { asunto, detalle } })); },
    arca: {
      async estado() { const r = await llamar('api/suite/arca/estado'); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; },
      async solicitud(datos) { const r = await llamar('api/suite/arca/solicitud', { metodo: 'POST', cuerpo: datos }); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; },
      async csr() { return llamar('api/suite/arca/solicitud'); },
      async certificado(pem) { const r = await llamar('api/suite/arca/certificado', { metodo: 'POST', cuerpo: { certificado: pem } }); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; },
      async configuracion(datos) { const r = await llamar('api/suite/arca/configuracion', { metodo: 'POST', cuerpo: datos }); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; },
      async probar() { const r = await llamar('api/suite/arca/probar', { metodo: 'POST', cuerpo: {} }); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; },
      async desconectar() { const r = await llamar('api/suite/arca', { metodo: 'DELETE' }); if (srv.cuenta) srv.cuenta.arca = r.arca; return r; }
    }
  };
  const pub = (t) => t && { id: t.id, nombre: t.nombre, duenio: t.duenio, email: t.email, plan: t.plan, estado: t.estado, demo: !!t.demo, nota: t.nota || '' };

  function entrar(id) {
    ls.set(SES_KEY, { tenantId: id, exp: Date.now() + 12 * 3600000 });
  }

  async function ingresar(email, password) {
    const l = await ensureDemo();
    const e = String(email || '').trim().toLowerCase();
    const t = l.find((x) => x.email.toLowerCase() === e);
    if (!t || (await hash(password, t.salt)) !== t.hash) throw new Error('Email o contraseña incorrectos.');
    entrar(t.id);
    return t;
  }

  async function registrar({ coworking, duenio, email, password }) {
    const l = await ensureDemo();
    const e = String(email || '').trim().toLowerCase();
    if (!coworking || coworking.trim().length < 2) throw new Error('Ingresá el nombre de tu coworking.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Ingresá un email válido.');
    if (String(password || '').length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
    if (l.some((x) => x.email.toLowerCase() === e)) throw new Error('Ya existe una cuenta con ese email. Ingresá con tu contraseña.');
    const salt = uid();
    const t = {
      id: uid(), nombre: coworking.trim(), duenio: (duenio || '').trim() || coworking.trim(), email: e, demo: false, lite: false,
      plan: 'ejecutivo', estado: 'trial', trialHasta: iso(today0() + TRIAL_DIAS * DAY), salt, hash: await hash(password, salt),
      creado: iso(Date.now()), pagos: []
    };
    l.push(t);
    guardar(l);
    entrar(t.id);
    return t;
  }

  function actualizar(id, patch) {
    const l = lista();
    const t = l.find((x) => x.id === id);
    if (!t) return null;
    Object.assign(t, patch);
    guardar(l);
    return t;
  }

  /** Cobro simulado de la suscripción: deja la cuenta Activa y fija el próximo cobro. */
  function pagar(id, medio = 'Tarjeta •••• 4242') {
    const l = lista();
    const t = l.find((x) => x.id === id);
    if (!t) throw new Error('Cuenta inexistente.');
    t.plan = 'ejecutivo';
    t.estado = 'activa';
    delete t.trialHasta;
    t.proximoCobro = iso(today0() + 30 * DAY);
    t.pagos = [{ id: `pg_${Date.now().toString(36)}`, fecha: iso(Date.now()), concepto: 'Suscripción Plan Ejecutivo', usd: 15, ars: 20000, medio }].concat(t.pagos || []);
    guardar(l);
    return t;
  }

  function pasarABase(id) {
    return actualizar(id, { plan: 'base', estado: 'activa', trialHasta: null, proximoCobro: null });
  }

  /* ---------- Espacio de datos del tenant en curso ---------- */
  const actual = tenantActual();
  if (actual) root.PLX_NS = `plxsaas.${actual.id}`;

  /** Usuario de administración equivalente para el panel (sin contraseña propia por tenant). */
  function usuario() {
    const t = tenantActual();
    return t ? { id: `own_${t.id}`, usuario: t.email, rol: 'admin', locatarioId: null, nombre: t.duenio || t.nombre, activo: true, ultimoIngreso: null } : null;
  }

  function salir() {
    ls.del(SES_KEY);
    if (srv.activo && srv.cuenta) {
      llamar('api/salir', { metodo: 'POST', cuerpo: {} }).catch(() => {}).then(() => { root.location.href = 'suite.html'; });
      return;
    }
    root.location.href = 'suite.html';
  }

  /** Borra los datos del tenant y vuelve a sembrarlos al abrir el panel. */
  function restablecerDatos(id) {
    try {
      const pref = `plxsaas.${id}.`;
      Object.keys(root.localStorage).filter((k) => k.indexOf(pref) === 0).forEach((k) => root.localStorage.removeItem(k));
    } catch (e) { /* nada */ }
  }

  root.PLX_SAAS = {
    PLANES, TRIAL_DIAS, DEMO_PASS, DEMOS, slug,
    lista, ensureDemo, efectivo, ingresar, registrar, actualizar, pagar, pasarABase, entrar, salir, usuario, restablecerDatos,
    sesion, tenant: tenantActual, publico: pub,
    srv: servidorApi
  };
})(window);
