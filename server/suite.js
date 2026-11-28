/* ==========================================================================
   PARALLAX Suite · Núcleo multi-tenant del servidor
   ---------------------------------------------------------------------------
   · Registro de cuentas (suscriptores), una carpeta aislada por cuenta.
   · Alta, ingreso y estado de la suscripción (Trial / Activa / Impaga).
   · Cobro mensual con Mercado Pago (server/mercadopago.js) y webhook firmado.
   · Certificado y clave de ARCA/AFIP propios de cada cuenta; la clave privada
     se guarda cifrada (AES-256-GCM) y nunca sale del servidor.
   · Reglas del plan aplicadas en el servidor (suspensión, factura AFIP y
     límite de abonos del Plan Base).

   Variables de entorno (además de las de server.js):
     PARALLAX_MODE=suite         Activa este modo
     SUITE_SECRET                Clave para cifrar las claves privadas de ARCA
                                 (si falta se genera en DATA_DIR/suite/secreto.key)
     SUITE_BASE_URL              URL pública (https) para los retornos de pago
     SUITE_PRECIO_ARS            Precio mensual del Plan Ejecutivo (20000)
     MP_ACCESS_TOKEN · MP_WEBHOOK_SECRET   Mercado Pago
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { abrirCuenta, readJson, writeJsonAtomic, hashPassword, uid } = require('./cuenta.js');
const arcaLib = require('./arca.js');
const mercadopago = require('./mercadopago.js');

const DAY = 86400000;
const TRIAL_DIAS = 14;
const GRACIA_DIAS = 3;
const MAX_ABONOS_BASE = 5;
const RE_ID = /^t_[a-f0-9]{16}$/;
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const slugDe = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'coworking';
const iso = (ms) => new Date(ms).toISOString();
const hoy0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const diasHasta = (f) => Math.ceil((new Date(f).getTime() - hoy0()) / DAY);

function crear({ dataDir, cookieSecure }) {
  const base = path.join(dataDir, 'suite');
  const cuentasDir = path.join(base, 'cuentas');
  const regFile = path.join(base, 'cuentas.json');
  fs.mkdirSync(cuentasDir, { recursive: true });

  const PRECIO = Number(process.env.SUITE_PRECIO_ARS) || 20000;
  const BASE_URL = (process.env.SUITE_BASE_URL || '').replace(/\/$/, '');
  const mp = mercadopago.crear({
    accessToken: process.env.MP_ACCESS_TOKEN || '',
    webhookSecret: process.env.MP_WEBHOOK_SECRET || '',
    apiUrl: process.env.MP_API_URL || ''
  });

  /* ---------- Clave de cifrado de claves privadas ---------- */
  function claveMaestra() {
    let secreto = process.env.SUITE_SECRET || '';
    if (!secreto) {
      const f = path.join(base, 'secreto.key');
      if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
      secreto = fs.readFileSync(f, 'utf8').trim();
    }
    return crypto.scryptSync(secreto, 'parallax-suite-arca-v1', 32);
  }
  const MASTER = claveMaestra();
  function cifrar(texto) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', MASTER, iv);
    const enc = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
  }
  function descifrar(b64) {
    const b = Buffer.from(b64, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', MASTER, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }

  /* ---------- Registro de cuentas ---------- */
  let registro = readJson(regFile, []);
  const guardarRegistro = () => writeJsonAtomic(regFile, registro, 0o600);
  const reg = (id) => registro.find((c) => c.id === id) || null;

  const abiertas = new Map(); // id → cuenta abierta (T)
  function cuenta(id) {
    if (!RE_ID.test(String(id || '')) || !reg(id)) return null;
    if (!abiertas.has(id)) abiertas.set(id, abrirCuenta(path.join(cuentasDir, id), { id }));
    return abiertas.get(id);
  }

  /** Estado efectivo (mismas reglas que el panel): vencimientos por fecha. */
  function efectivo(c) {
    let estado = c.estado;
    let motivo = '';
    if (estado === 'trial' && diasHasta(c.trialHasta) < 0) { estado = 'impaga'; motivo = 'La prueba gratuita terminó.'; }
    if (estado === 'activa' && c.plan === 'ejecutivo' && c.proximoCobro && diasHasta(c.proximoCobro) < -GRACIA_DIAS) { estado = 'impaga'; motivo = 'El cobro mensual no se acreditó.'; }
    if (estado === 'impaga' && !motivo) motivo = c.motivoImpago || 'El cobro mensual no se acreditó.';
    return { estado, motivo, plan: estado === 'trial' ? 'ejecutivo' : c.plan, bloqueada: estado === 'impaga' };
  }

  function arcaPublico(c) {
    const a = c.arca || {};
    return {
      cuit: a.cuit || '', razonSocial: a.razonSocial || '', puntoVenta: a.puntoVenta || null, entorno: a.produccion ? 'produccion' : 'homologacion',
      tieneClave: !!a.keyEnc, tieneCertificado: !!a.certPem, certificadoVence: a.certVence || null, certificadoSujeto: a.certSujeto || '',
      solicitudPendiente: !!a.keyEnc && !a.certPem, conexionProbada: a.probadoEn || null, conexionOk: !!a.probadoOk
    };
  }
  /** Datos de la cuenta que se envían al navegador (sin secretos). */
  function cuentaPublica(T) {
    const c = reg(T.id);
    if (!c) return null;
    const ef = efectivo(c);
    return {
      id: c.id, slug: c.slug, nombre: c.nombre, duenio: c.duenio, email: c.email, demo: false,
      plan: c.plan, estado: c.estado, estadoEfectivo: ef.estado, motivo: ef.motivo,
      trialHasta: c.trialHasta || null, proximoCobro: c.proximoCobro || null, creado: c.creado,
      pagos: (c.pagos || []).slice(0, 24), tickets: (c.tickets || []).slice(-20),
      cobro: { disponible: mp.configurado(), precioArs: PRECIO, suscripcionMp: !!(c.mp && c.mp.preapprovalId), estadoMp: (c.mp && c.mp.status) || null },
      arca: arcaPublico(c)
    };
  }

  /* ---------- ARCA por cuenta ---------- */
  const arcas = new Map();
  function configArca(T) {
    const c = reg(T.id);
    const a = (c && c.arca) || {};
    let keyPem = '';
    try { keyPem = a.keyEnc ? descifrar(a.keyEnc) : ''; } catch (e) { keyPem = ''; }
    return { cuit: String(a.cuit || '').replace(/\D/g, ''), certPem: a.certPem || '', keyPem, ptoVta: Number(a.puntoVenta) || 0, produccion: !!a.produccion };
  }
  function arcaDe(T) {
    if (!arcas.has(T.id)) arcas.set(T.id, arcaLib.crear(() => configArca(T)));
    return arcas.get(T.id);
  }

  /* ---------- Reglas del plan en el servidor ---------- */
  function contarAbonos(db) {
    const h = new Date(hoy0()).toISOString().slice(0, 10);
    return (db.contratos || []).filter((c) => c.estado === 'vigente' && (!c.fechaFin || c.fechaFin >= h)).length;
  }
  function guardia(T, p, metodo) {
    const c = reg(T.id);
    if (!c) return { status: 401, error: 'Cuenta inexistente.' };
    const ef = efectivo(c);
    if (ef.bloqueada) return { status: 402, error: 'Suscripción impaga: la Gestoría del panel está suspendida. Regularizá el pago o pasá al Plan Base.' };
    if (ef.plan === 'base' && p === 'arca/facturar') return { status: 403, error: 'La facturación AFIP está disponible en el Plan Ejecutivo.' };
    return null;
  }
  function validarOps(T, abonosAntes) {
    const c = reg(T.id);
    if (!c || efectivo(c).plan !== 'base') return null;
    const despues = contarAbonos(T.db);
    if (despues > MAX_ABONOS_BASE && despues > abonosAntes) return `El Plan Base admite hasta ${MAX_ABONOS_BASE} abonos de membresía vigentes. Pasá al Plan Ejecutivo para cargar más.`;
    return null;
  }

  /* ---------- Alta e ingreso ---------- */
  function cuentaParaIngreso(usuario, slug) {
    const u = String(usuario || '').trim().toLowerCase();
    let c = null;
    if (slug) c = registro.find((x) => x.slug === String(slug).toLowerCase());
    else c = registro.find((x) => x.email.toLowerCase() === u);
    return c ? cuenta(c.id) : null;
  }

  function crearCuenta({ coworking, duenio, email, password }) {
    const e = String(email || '').trim().toLowerCase();
    const nombre = String(coworking || '').trim().slice(0, 80);
    if (nombre.length < 2) throw Object.assign(new Error('Ingresá el nombre de tu coworking.'), { status: 400 });
    if (!RE_EMAIL.test(e)) throw Object.assign(new Error('Ingresá un email válido.'), { status: 400 });
    if (String(password || '').length < 8) throw Object.assign(new Error('La contraseña debe tener al menos 8 caracteres.'), { status: 400 });
    if (registro.some((c) => c.email.toLowerCase() === e)) throw Object.assign(new Error('Ya existe una cuenta con ese email. Ingresá con tu contraseña.'), { status: 409 });

    const id = `t_${crypto.randomBytes(8).toString('hex')}`;
    let slug = slugDe(nombre);
    while (registro.some((c) => c.slug === slug)) slug = `${slugDe(nombre).slice(0, 32)}-${crypto.randomBytes(2).toString('hex')}`;
    const ahora = Date.now();
    const rec = {
      id, slug, nombre, duenio: String(duenio || '').trim().slice(0, 80) || nombre, email: e,
      plan: 'ejecutivo', estado: 'trial', trialHasta: iso(hoy0() + TRIAL_DIAS * DAY), proximoCobro: null,
      creado: iso(ahora), pagos: [], tickets: [], mp: {}, arca: {}
    };
    registro.push(rec);
    guardarRegistro();
    const T = cuenta(id);
    T.users.push(Object.assign({ id: uid('usr'), usuario: e, rol: 'admin', nombre: rec.duenio, activo: true, creadoEn: iso(ahora) }, hashPassword(password)));
    T.saveUsers();
    // Configuración inicial: el nombre comercial ya queda cargado
    T.db.config = { prestador: { nombre, razonSocial: '', cuit: '', condicionIva: 'Responsable Inscripto', domicilio: '', email: e }, inicializado: false };
    T.saveDb();
    return T;
  }

  /* ---------- Mercado Pago: sincronizar el estado real ---------- */
  function registrarPago(c, { mpId, monto, fecha, estado }) {
    c.pagos = c.pagos || [];
    if (mpId && c.pagos.some((p) => p.mpId === String(mpId))) return;
    c.pagos.unshift({ id: `pg_${crypto.randomBytes(4).toString('hex')}`, fecha: fecha || iso(Date.now()), concepto: 'Suscripción Plan Ejecutivo', ars: monto || PRECIO, usd: 15, medio: 'Mercado Pago', mpId: mpId ? String(mpId) : null, estado: estado || 'acreditado' });
  }

  /** Aplica a la cuenta el estado que informa Mercado Pago para su suscripción. */
  function aplicarSuscripcion(c, s) {
    c.mp = Object.assign(c.mp || {}, { preapprovalId: String(s.id), status: s.status });
    if (s.status === 'authorized') {
      c.plan = 'ejecutivo';
      c.estado = 'activa';
      c.trialHasta = null;
      c.motivoImpago = '';
      c.proximoCobro = s.next_payment_date ? iso(new Date(s.next_payment_date).getTime()) : iso(hoy0() + 30 * DAY);
    } else if (s.status === 'paused' || s.status === 'cancelled') {
      if (c.plan === 'ejecutivo') {
        c.estado = 'impaga';
        c.motivoImpago = s.status === 'cancelled' ? 'La suscripción en Mercado Pago fue cancelada.' : 'La suscripción en Mercado Pago está pausada.';
      }
    }
    guardarRegistro();
  }

  async function sincronizar(c) {
    if (!c.mp || !c.mp.preapprovalId) return c;
    const s = await mp.obtenerSuscripcion(c.mp.preapprovalId);
    if (String(s.external_reference || '') !== c.id) throw new Error('La suscripción no corresponde a esta cuenta.');
    aplicarSuscripcion(c, s);
    return c;
  }

  async function procesarAviso(tipo, dataId) {
    if (/preapproval/.test(tipo) && !/payment/.test(tipo)) {
      const s = await mp.obtenerSuscripcion(dataId);
      const c = reg(String(s.external_reference || ''));
      if (!c || !c.mp || c.mp.preapprovalId !== String(s.id)) return 'ignorado';
      aplicarSuscripcion(c, s);
      return 'suscripcion';
    }
    if (/authorized_payment/.test(tipo)) {
      const cobro = await mp.obtenerCobro(dataId);
      const s = await mp.obtenerSuscripcion(cobro.preapproval_id);
      const c = reg(String(s.external_reference || ''));
      if (!c || !c.mp || c.mp.preapprovalId !== String(s.id)) return 'ignorado';
      const pagado = cobro.status === 'processed' && (!cobro.payment || cobro.payment.status === 'approved');
      if (pagado) registrarPago(c, { mpId: (cobro.payment && cobro.payment.id) || cobro.id, monto: cobro.transaction_amount, fecha: cobro.debit_date || cobro.date_created });
      aplicarSuscripcion(c, s);
      return pagado ? 'cobro-acreditado' : 'cobro-pendiente';
    }
    return 'ignorado';
  }

  /* ---------- Rutas /api/suite/* ---------- */
  async function handle(x) {
    const { req, res, url, p, ses, ip, json, fail, readJsonBody, limited, createSession, cookieHeader, SESSION_TTL } = x;
    const ruta = p.replace(/^suite\//, '');
    const m = req.method;

    // Públicas
    if (ruta === 'registro' && m === 'POST') {
      if (limited(`registro:${ip}`, 6, 60 * 60000)) return fail(res, 429, 'Demasiados registros desde tu conexión. Probá más tarde.');
      const b = await readJsonBody(req, 16 * 1024);
      try {
        const T = crearCuenta({ coworking: b.coworking, duenio: b.duenio, email: b.email, password: b.password });
        const admin = T.users[0];
        return json(res, 201, { cuenta: cuentaPublica(T), usuario: x.publicUser(admin) }, { 'Set-Cookie': cookieHeader(createSession(T, admin.id), SESSION_TTL / 1000) });
      } catch (e) { return fail(res, e.status || 400, e.message); }
    }

    if (ruta === 'webhook/mercadopago' && m === 'POST') {
      const q = url.searchParams;
      let cuerpo = {};
      try { cuerpo = await readJsonBody(req, 64 * 1024); } catch (e) { /* algunos avisos vienen sin cuerpo */ }
      const dataId = String(q.get('data.id') || (cuerpo.data && cuerpo.data.id) || '');
      const tipo = String(q.get('type') || cuerpo.type || cuerpo.topic || '');
      if (!mp.webhookConfigurado()) return fail(res, 503, 'Webhook sin configurar (MP_WEBHOOK_SECRET).');
      if (!dataId || !mp.firmaValida(req.headers, dataId)) return fail(res, 401, 'Firma inválida.');
      try {
        const r = await procesarAviso(tipo, dataId);
        return json(res, 200, { ok: true, resultado: r });
      } catch (e) {
        // Un error nuestro o de Mercado Pago: respondemos 5xx para que reintente
        console.error('[webhook mercadopago]', e.message);
        return fail(res, 500, 'No se pudo procesar el aviso.');
      }
    }

    // Autenticadas (dueño de la cuenta)
    if (!ses) return fail(res, 401, 'Iniciá sesión para continuar.');
    if (ses.user.rol !== 'admin') return fail(res, 403, 'Solo el dueño de la cuenta puede hacer esto.');
    const T = ses.T;
    const c = reg(T.id);

    if (ruta === 'cuenta' && m === 'GET') return json(res, 200, { cuenta: cuentaPublica(T) });
    if (ruta === 'cuenta' && m === 'POST') {
      const b = await readJsonBody(req, 16 * 1024);
      const nombre = String(b.nombre || '').trim().slice(0, 80);
      if (nombre.length < 2) return fail(res, 400, 'Ingresá un nombre de al menos 2 letras.');
      c.nombre = nombre;
      guardarRegistro();
      return json(res, 200, { cuenta: cuentaPublica(T) });
    }

    // Suscripción
    if (ruta === 'suscripcion/iniciar' && m === 'POST') {
      if (!mp.configurado()) return fail(res, 503, 'El cobro no está configurado en este servidor (falta MP_ACCESS_TOKEN).');
      const b = await readJsonBody(req, 16 * 1024);
      const email = String(b.emailMercadoPago || c.email).trim();
      if (!RE_EMAIL.test(email)) return fail(res, 400, 'Ingresá un email válido.');
      const origen = BASE_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;
      try {
        const s = await mp.crearSuscripcion({ cuentaId: c.id, email, monto: PRECIO, razon: `PARALLAX Suite · Plan Ejecutivo · ${c.nombre}`.slice(0, 100), backUrl: `${origen}/suite-panel.html?pago=ok` });
        c.mp = { preapprovalId: s.id, status: 'pending', creado: iso(Date.now()) };
        guardarRegistro();
        return json(res, 200, { url: s.url });
      } catch (e) { return fail(res, e.status || 502, e.message); }
    }
    if (ruta === 'suscripcion/sincronizar' && m === 'POST') {
      try { await sincronizar(c); } catch (e) { return fail(res, 502, e.message); }
      return json(res, 200, { cuenta: cuentaPublica(T) });
    }
    if (ruta === 'suscripcion/base' && m === 'POST') {
      if (c.mp && c.mp.preapprovalId && c.mp.status !== 'cancelled') {
        try { await mp.cancelarSuscripcion(c.mp.preapprovalId); c.mp.status = 'cancelled'; } catch (e) { return fail(res, 502, `No se pudo cancelar el débito en Mercado Pago: ${e.message}`); }
      }
      Object.assign(c, { plan: 'base', estado: 'activa', trialHasta: null, proximoCobro: null, motivoImpago: '' });
      guardarRegistro();
      return json(res, 200, { cuenta: cuentaPublica(T) });
    }

    // Asesoría técnica (Plan Ejecutivo)
    if (ruta === 'asesoria' && m === 'POST') {
      if (efectivo(c).plan !== 'ejecutivo') return fail(res, 403, 'La Asesoría técnica está incluida en el Plan Ejecutivo.');
      const b = await readJsonBody(req, 32 * 1024);
      const asunto = String(b.asunto || '').trim().slice(0, 140);
      const detalle = String(b.detalle || '').trim().slice(0, 4000);
      if (asunto.length < 3 || detalle.length < 5) return fail(res, 400, 'Completá el asunto y el detalle.');
      c.tickets = c.tickets || [];
      const t = { id: `AT-${String(c.tickets.length + 1).padStart(4, '0')}`, fecha: iso(Date.now()), asunto, detalle, estado: 'recibida' };
      c.tickets.push(t);
      guardarRegistro();
      return json(res, 201, { ticket: { id: t.id, fecha: t.fecha, asunto: t.asunto }, cuenta: cuentaPublica(T) });
    }

    // Conexión con ARCA/AFIP de esta cuenta
    if (ruta.startsWith('arca/')) {
      const ef = efectivo(c);
      if (ef.bloqueada) return fail(res, 402, 'Suscripción impaga: Gestoría suspendida.');
      if (ef.plan !== 'ejecutivo') return fail(res, 403, 'La facturación AFIP está disponible en el Plan Ejecutivo.');
      c.arca = c.arca || {};
      const a = c.arca;
      const sub = ruta.slice(5);

      if (sub === 'estado' && m === 'GET') return json(res, 200, { arca: arcaPublico(c), estado: arcaDe(T).estado() });

      // Paso 1: datos fiscales + clave privada y pedido de certificado (CSR)
      if (sub === 'solicitud' && m === 'POST') {
        const b = await readJsonBody(req, 16 * 1024);
        const cuit = String(b.cuit || '').replace(/\D/g, '');
        const pv = Number(b.puntoVenta);
        if (cuit.length !== 11) return fail(res, 400, 'El CUIT debe tener 11 dígitos.');
        if (!(pv >= 1 && pv <= 99999)) return fail(res, 400, 'Indicá el número de punto de venta.');
        if (a.certPem && !b.reemplazar) return fail(res, 409, 'Ya hay un certificado cargado. Para generar una clave nueva, confirmá el reemplazo.');
        try {
          const { keyPem, csrPem } = arcaLib.generarClaveYCsr({ cuit, razonSocial: b.razonSocial || c.nombre, alias: c.slug });
          Object.assign(a, { cuit, razonSocial: String(b.razonSocial || '').slice(0, 120), puntoVenta: pv, produccion: b.entorno === 'produccion', keyEnc: cifrar(keyPem), certPem: '', certVence: null, certSujeto: '', probadoEn: null, probadoOk: false });
          a.csrPem = csrPem;
          guardarRegistro();
          return json(res, 200, { csr: csrPem, arca: arcaPublico(c) });
        } catch (e) { return fail(res, 500, e.message); }
      }
      if (sub === 'solicitud' && m === 'GET') {
        if (!a.csrPem || !a.keyEnc) return fail(res, 404, 'No hay un pedido de certificado generado.');
        return json(res, 200, { csr: a.csrPem });
      }

      // Paso 2: certificado emitido por ARCA
      if (sub === 'certificado' && m === 'POST') {
        const b = await readJsonBody(req, 64 * 1024);
        if (!a.keyEnc) return fail(res, 400, 'Primero generá el pedido de certificado (paso 1).');
        try {
          const info = arcaLib.verificarCertificado(String(b.certificado || ''), descifrar(a.keyEnc));
          Object.assign(a, { certPem: String(b.certificado).trim() + '\n', certVence: info.vence, certSujeto: info.sujeto, probadoEn: null, probadoOk: false });
          guardarRegistro();
          return json(res, 200, { arca: arcaPublico(c) });
        } catch (e) { return fail(res, 400, e.message); }
      }

      // Cambiar punto de venta / entorno
      if (sub === 'configuracion' && m === 'POST') {
        const b = await readJsonBody(req, 16 * 1024);
        const pv = Number(b.puntoVenta);
        if (!(pv >= 1 && pv <= 99999)) return fail(res, 400, 'Indicá el número de punto de venta.');
        Object.assign(a, { puntoVenta: pv, produccion: b.entorno === 'produccion', probadoEn: null, probadoOk: false });
        guardarRegistro();
        return json(res, 200, { arca: arcaPublico(c) });
      }

      // Paso 3: probar la conexión con ARCA
      if (sub === 'probar' && m === 'POST') {
        if (limited(`arca-probar:${c.id}`, 10, 10 * 60000)) return fail(res, 429, 'Demasiadas pruebas seguidas. Esperá unos minutos.');
        try {
          const r = await arcaDe(T).probar();
          a.probadoEn = iso(Date.now()); a.probadoOk = true;
          guardarRegistro();
          return json(res, 200, { ok: true, resultado: r, arca: arcaPublico(c) });
        } catch (e) {
          a.probadoEn = iso(Date.now()); a.probadoOk = false;
          guardarRegistro();
          return fail(res, 502, e.message);
        }
      }

      if (sub === '' && m === 'DELETE') {
        c.arca = {};
        guardarRegistro();
        return json(res, 200, { arca: arcaPublico(c) });
      }
    }

    return fail(res, 404, 'Ruta no encontrada.');
  }

  void cookieSecure;
  return { cuenta, cuentaPublica, cuentaParaIngreso, arcaDe, guardia, contarAbonos, validarOps, handle, efectivo, _reg: reg, _registro: () => registro, _procesarAviso: procesarAviso };
}

module.exports = { crear };
