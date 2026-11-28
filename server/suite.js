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
     MAIL_URL · MAIL_FROM        Correo saliente (ver server/correo.js)
     SUITE_ARCA_CUIT · SUITE_ARCA_CERT · SUITE_ARCA_KEY · SUITE_ARCA_PUNTO_VENTA
     · SUITE_ARCA_PRODUCCION     Facturación PROPIA del servicio (la factura que
                                 PARALLAX Suite le emite a cada suscriptor)
     SUITE_EMISOR_IVA            Condición del operador (Responsable Inscripto)
     SUITE_IVA                   Alícuota de IVA incluida en el precio (21)
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { abrirCuenta, readJson, writeJsonAtomic, hashPassword, uid } = require('./cuenta.js');
const arcaLib = require('./arca.js');
const mercadopago = require('./mercadopago.js');
const correoLib = require('./correo.js');
const reglas = require('../assets/js/core/reglas.js');

const DAY = 86400000;
const TRIAL_DIAS = 14;
const GRACIA_DIAS = 3;
const MAX_ABONOS_BASE = 5;
const RE_ID = /^t_[a-f0-9]{16}$/;
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Versión vigente de los Términos y la Política de Privacidad (ver terminos.html y privacidad.html). */
const LEGAL_VERSION = '2026-11';
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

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

  const correo = correoLib.crear({ dataDir });
  const EMISOR_IVA = process.env.SUITE_EMISOR_IVA || 'Responsable Inscripto';
  const IVA = process.env.SUITE_IVA === undefined ? 21 : Number(process.env.SUITE_IVA);

  /** Facturación propia del servicio: el CUIT, el certificado y el punto de venta son los del OPERADOR. */
  const leer = (f) => { try { return f ? fs.readFileSync(f, 'utf8') : ''; } catch (e) { return ''; } };
  const arcaPlataforma = arcaLib.crear(() => ({
    cuit: String(process.env.SUITE_ARCA_CUIT || '').replace(/\D/g, ''),
    certPem: leer(process.env.SUITE_ARCA_CERT),
    keyPem: leer(process.env.SUITE_ARCA_KEY),
    ptoVta: Number(process.env.SUITE_ARCA_PUNTO_VENTA) || 0,
    produccion: process.env.SUITE_ARCA_PRODUCCION === '1'
  }));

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
  const resumenFactura = (f) => ({
    id: f.id, numero: f.numero, fecha: f.fecha, total: f.total, estado: f.estado, error: f.estado === 'error' ? f.error : undefined,
    letra: f.factura ? f.factura.letra : null, puntoVenta: f.factura ? f.factura.puntoVenta : null, comprobante: f.factura ? f.factura.numero : null,
    cae: f.factura ? f.factura.cae : null, entorno: f.factura ? f.factura.entorno : null
  });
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
      emailVerificado: c.emailVerificado !== false,
      legal: { versionVigente: LEGAL_VERSION, aceptada: (c.aceptoTerminos && c.aceptoTerminos.version) || null },
      facturacion: c.facturacion || {},
      facturasServicio: (c.facturasServicio || []).slice().reverse().slice(0, 24).map(resumenFactura),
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

  /* ---------- Códigos de un solo uso (verificación de email y recuperación) ---------- */
  function nuevoCodigo(horas) {
    const token = crypto.randomBytes(32).toString('base64url');
    return { token, h: sha(token), exp: Date.now() + horas * 3600000 };
  }
  function guardarCodigo(c, tipo, cod) {
    c.codigos = c.codigos || {};
    c.codigos[tipo] = { h: cod.h, exp: cod.exp };
    guardarRegistro();
  }
  function cuentaPorCodigo(tipo, token) {
    if (!token) return null;
    const h = sha(token);
    return registro.find((c) => c.codigos && c.codigos[tipo] && c.codigos[tipo].h === h && c.codigos[tipo].exp > Date.now()) || null;
  }
  const origenDe = (req) => BASE_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;

  async function enviarVerificacion(c, origen) {
    const cod = nuevoCodigo(24 * 7);
    guardarCodigo(c, 'verif', cod);
    const url = `${origen}/suite.html?verificar=${cod.token}`;
    const parrafos = [`Hola ${c.duenio}, creaste la cuenta de ${c.nombre} en PARALLAX Suite.`, 'Confirmá tu email para poder activar el Plan Ejecutivo y conectar la facturación AFIP. El enlace vale 7 días.'];
    return correo.enviar({
      to: c.email, subject: 'Confirmá tu email · PARALLAX Suite',
      text: `${parrafos.join('\n\n')}\n\nConfirmar mi email: ${url}\n\nSi no fuiste vos, ignorá este mensaje.`,
      html: correoLib.plantilla({ titulo: 'Confirmá tu email', parrafos, boton: { texto: 'Confirmar mi email', url } })
    });
  }

  async function enviarRecuperacion(c, origen) {
    const cod = nuevoCodigo(1);
    guardarCodigo(c, 'reset', cod);
    const url = `${origen}/suite.html?restablecer=${cod.token}`;
    const parrafos = [`Recibimos un pedido para restablecer la contraseña de ${c.nombre} en PARALLAX Suite.`, 'El enlace vale 1 hora y se puede usar una sola vez.'];
    return correo.enviar({
      to: c.email, subject: 'Restablecer tu contraseña · PARALLAX Suite',
      text: `${parrafos.join('\n\n')}\n\nElegir una contraseña nueva: ${url}\n\nSi no fuiste vos, ignorá este mensaje: tu contraseña no cambia.`,
      html: correoLib.plantilla({ titulo: 'Restablecer tu contraseña', parrafos, boton: { texto: 'Elegir una contraseña nueva', url }, pie: 'Si no fuiste vos, ignorá este mensaje: tu contraseña no cambia.' })
    });
  }

  function crearCuenta({ coworking, duenio, email, password, acepto, ip }) {
    if (acepto !== true) throw Object.assign(new Error('Para crear la cuenta tenés que aceptar los Términos y la Política de Privacidad.'), { status: 400 });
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
      creado: iso(ahora), pagos: [], tickets: [], mp: {}, arca: {},
      emailVerificado: false, aceptoTerminos: { version: LEGAL_VERSION, fecha: iso(ahora), ip: String(ip || '').slice(0, 64) },
      facturacion: {}, facturasServicio: []
    };
    registro.push(rec);
    guardarRegistro();
    const T = cuenta(id);
    const duenioUser = Object.assign({ id: uid('usr'), usuario: e, rol: 'admin', nombre: rec.duenio, activo: true, creadoEn: iso(ahora) }, hashPassword(password));
    T.users.push(duenioUser);
    rec.duenioUserId = duenioUser.id;
    guardarRegistro();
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
    const pago = { id: `pg_${crypto.randomBytes(4).toString('hex')}`, fecha: fecha || iso(Date.now()), concepto: 'Suscripción Plan Ejecutivo', ars: monto || PRECIO, usd: 15, medio: 'Mercado Pago', mpId: mpId ? String(mpId) : null, estado: estado || 'acreditado' };
    c.pagos.unshift(pago);
    crearFacturaServicio(c, pago);
    procesarFacturas(c).catch((e) => console.error('[factura del servicio]', e.message));
  }

  /* ---------- Facturación propia del servicio ---------- */
  const r2 = (n) => Math.round(Number(n) * 100) / 100;
  const enProceso = new Set();

  function crearFacturaServicio(c, pago) {
    c.facturasServicio = c.facturasServicio || [];
    if (c.facturasServicio.some((f) => f.pagoId === pago.id)) return null;
    const n = c.facturasServicio.length + 1;
    const total = r2(pago.ars);
    const rec = {
      id: `fs_${crypto.randomBytes(6).toString('hex')}`, numero: `FS-${String(n).padStart(4, '0')}`, fecha: new Date().toISOString().slice(0, 10),
      concepto: 'Suscripción mensual PARALLAX Suite · Plan Ejecutivo', total, pagoId: pago.id, estado: 'pendiente-datos', creadoEn: iso(Date.now())
    };
    c.facturasServicio.push(rec);
    guardarRegistro();
    return rec;
  }

  /** Emite las facturas pendientes de una cuenta (si ya cargó sus datos fiscales y el operador configuró ARCA). */
  async function procesarFacturas(c, origen) {
    const f = c.facturacion || {};
    for (const rec of (c.facturasServicio || [])) {
      if (rec.estado === 'emitida' || enProceso.has(rec.id)) continue;
      if (!f.cuit || !f.razonSocial) { rec.estado = 'pendiente-datos'; continue; }
      if (arcaPlataforma.estado().configurado === false) { rec.estado = 'pendiente-emision'; rec.error = 'El operador todavía no configuró su certificado de ARCA.'; continue; }
      enProceso.add(rec.id);
      try {
        const emisorRI = EMISOR_IVA === 'Responsable Inscripto';
        const total = rec.total;
        const neto = emisorRI ? r2(total / (1 + IVA / 100)) : total;
        const iva = emisorRI ? r2(total - neto) : 0;
        const d = new Date(`${rec.fecha}T12:00:00`);
        const desde = `${rec.fecha.slice(0, 8)}01`;
        const hasta = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
        const loc = { id: c.id, nombreComercial: c.nombre, razonSocial: f.razonSocial, cuit: f.cuit, condicionIva: f.condicionIva || 'Responsable Inscripto', domicilio: f.domicilio || '' };
        const db = { config: { prestador: { nombre: 'PARALLAX Suite', condicionIva: EMISOR_IVA, cuit: String(process.env.SUITE_ARCA_CUIT || '').replace(/\D/g, '') }, cobros: { diaVencimiento: 10 } }, locatarios: [loc], resumenes: [] };
        const resumen = { id: rec.id, estado: 'emitido', periodo: rec.fecha.slice(0, 7), locatarioId: c.id, snapshot: { locatario: loc, desde, hasta, totales: { subtotal: neto, iva, total, alicuota: IVA } } };
        rec.factura = await arcaPlataforma.facturar(db, resumen, { id: rec.id });
        rec.estado = 'emitida';
        delete rec.error;
        guardarRegistro();
        if (origen !== null) {
          const fa = rec.factura;
          const nro = `${String(fa.puntoVenta).padStart(4, '0')}-${String(fa.numero).padStart(8, '0')}`;
          const parrafos = [`Emitimos la Factura ${fa.letra} ${nro} por ${rec.concepto}.`, `Importe: $ ${rec.total.toLocaleString('es-AR', { minimumFractionDigits: 2 })} · CAE ${fa.cae}.`, 'Podés verla y descargarla desde «Suscripción y marca» en tu panel.'];
          correo.enviar({ to: c.email, subject: `Factura ${fa.letra} ${nro} · PARALLAX Suite`, text: parrafos.join('\n\n'), html: correoLib.plantilla({ titulo: 'Tu factura está lista', parrafos }) });
        }
      } catch (e) {
        rec.estado = 'error';
        rec.error = e.message;
        guardarRegistro();
      } finally { enProceso.delete(rec.id); }
    }
  }

  // Reintenta cada hora las facturas pendientes o con error
  const reintentos = setInterval(() => { registro.forEach((c) => { if ((c.facturasServicio || []).some((x) => x.estado === 'error' || x.estado === 'pendiente-emision')) procesarFacturas(c).catch(() => {}); }); }, 3600000);
  reintentos.unref();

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
    const { req, res, url, p, ses, ip, json, fail, readJsonBody, limited, createSession, cookieHeader, SESSION_TTL, revocarSesiones } = x;
    const ruta = p.replace(/^suite\//, '');
    const m = req.method;

    // Públicas
    if (ruta === 'registro' && m === 'POST') {
      if (limited(`registro:${ip}`, 6, 60 * 60000)) return fail(res, 429, 'Demasiados registros desde tu conexión. Probá más tarde.');
      const b = await readJsonBody(req, 16 * 1024);
      try {
        const T = crearCuenta({ coworking: b.coworking, duenio: b.duenio, email: b.email, password: b.password, acepto: b.acepto, ip });
        const admin = T.users[0];
        enviarVerificacion(reg(T.id), origenDe(req)).catch(() => {});
        return json(res, 201, { cuenta: cuentaPublica(T), usuario: x.publicUser(admin) }, { 'Set-Cookie': cookieHeader(createSession(T, admin.id), SESSION_TTL / 1000) });
      } catch (e) { return fail(res, e.status || 400, e.message); }
    }

    // Confirmación de email (enlace del correo)
    if (ruta === 'verificar' && m === 'POST') {
      if (limited(`verificar:${ip}`, 30, 60 * 60000)) return fail(res, 429, 'Demasiados intentos. Probá más tarde.');
      const b = await readJsonBody(req, 4 * 1024);
      const c = cuentaPorCodigo('verif', b.token);
      if (!c) return fail(res, 400, 'El enlace no es válido o venció. Pedí uno nuevo desde tu panel.');
      c.emailVerificado = true;
      delete c.codigos.verif;
      guardarRegistro();
      return json(res, 200, { ok: true });
    }

    // Recuperación de contraseña: la respuesta es siempre la misma, exista o no la cuenta
    if (ruta === 'recuperar' && m === 'POST') {
      const b = await readJsonBody(req, 4 * 1024);
      const e = String(b.email || '').trim().toLowerCase();
      if (limited(`recuperar:${ip}`, 10, 60 * 60000) || limited(`recuperar:${e}`, 3, 60 * 60000)) return fail(res, 429, 'Pediste demasiados enlaces. Probá más tarde.');
      const c = registro.find((x) => x.email.toLowerCase() === e);
      if (c) enviarRecuperacion(c, origenDe(req)).catch(() => {});
      return json(res, 200, { ok: true });
    }
    if (ruta === 'restablecer' && m === 'POST') {
      if (limited(`restablecer:${ip}`, 20, 60 * 60000)) return fail(res, 429, 'Demasiados intentos. Probá más tarde.');
      const b = await readJsonBody(req, 4 * 1024);
      if (String(b.password || '').length < 8) return fail(res, 400, 'La contraseña debe tener al menos 8 caracteres.');
      const c = cuentaPorCodigo('reset', b.token);
      if (!c) return fail(res, 400, 'El enlace no es válido o venció. Pedí uno nuevo.');
      const T = cuenta(c.id);
      const u = T.users.find((x) => x.id === c.duenioUserId) || T.users.find((x) => x.rol === 'admin');
      Object.assign(u, hashPassword(b.password));
      T.saveUsers();
      delete c.codigos.reset;
      c.emailVerificado = true; // recibió el correo: queda verificado
      guardarRegistro();
      revocarSesiones(c.id, u.id); // cierra cualquier sesión abierta con la contraseña anterior
      return json(res, 200, { ok: true });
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
    if (ruta === 'verificacion/reenviar' && m === 'POST') {
      if (c.emailVerificado !== false) return json(res, 200, { ok: true, yaVerificado: true });
      if (limited(`reenviar:${c.id}`, 3, 60 * 60000)) return fail(res, 429, 'Ya pediste varios correos. Revisá tu bandeja o probá más tarde.');
      const r = await enviarVerificacion(c, origenDe(req));
      return json(res, 200, { ok: true, enviado: r.enviado, desarrollo: !!r.desarrollo });
    }

    // Datos fiscales del suscriptor para recibir la factura del servicio
    if (ruta === 'facturacion/datos' && m === 'POST') {
      const b = await readJsonBody(req, 8 * 1024);
      const cuit = String(b.cuit || '').replace(/\D/g, '');
      if (cuit.length !== 11) return fail(res, 400, 'El CUIT debe tener 11 dígitos.');
      const razonSocial = String(b.razonSocial || '').trim().slice(0, 120);
      if (razonSocial.length < 2) return fail(res, 400, 'Ingresá la razón social.');
      const cond = ['Responsable Inscripto', 'Monotributo', 'Exento', 'Consumidor Final'].includes(b.condicionIva) ? b.condicionIva : 'Responsable Inscripto';
      c.facturacion = { cuit, razonSocial, condicionIva: cond, domicilio: String(b.domicilio || '').trim().slice(0, 160) };
      guardarRegistro();
      await procesarFacturas(c, origenDe(req));
      return json(res, 200, { cuenta: cuentaPublica(T) });
    }
    const mFac = ruta.match(/^facturas\/(fs_[a-f0-9]+)$/);
    if (mFac && m === 'GET') {
      const f = (c.facturasServicio || []).find((x) => x.id === mFac[1]);
      if (!f) return fail(res, 404, 'Comprobante no encontrado.');
      return json(res, 200, { factura: f, receptor: c.facturacion || {}, emisor: { nombre: 'PARALLAX Suite', condicionIva: EMISOR_IVA, cuit: String(process.env.SUITE_ARCA_CUIT || '') } });
    }
    if (ruta === 'facturas/reintentar' && m === 'POST') {
      await procesarFacturas(c, origenDe(req));
      return json(res, 200, { cuenta: cuentaPublica(T) });
    }

    if (ruta === 'suscripcion/iniciar' && m === 'POST') {
      if (c.emailVerificado === false) return fail(res, 403, 'Confirmá tu email antes de activar el Plan Ejecutivo. Te enviamos un enlace al registrarte.');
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
      if (c.emailVerificado === false) return fail(res, 403, 'Confirmá tu email antes de conectar la facturación AFIP.');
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
  return { cuenta, cuentaPublica, cuentaParaIngreso, arcaDe, guardia, contarAbonos, validarOps, handle, efectivo, LEGAL_VERSION, _reg: reg, _registro: () => registro, _procesarAviso: procesarAviso, _procesarFacturas: procesarFacturas };
}

module.exports = { crear };
