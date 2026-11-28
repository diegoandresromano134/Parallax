/* ==========================================================================
   PARALLAX · Factura electrónica ARCA (WSAA + WSFEv1)
   ---------------------------------------------------------------------------
   Solicita el CAE de cada resumen emitido usando los servicios web de ARCA.

   Cada «instancia» de ARCA tiene su propio CUIT, certificado, clave privada y
   punto de venta. Hay dos formas de crearla:

   · Un solo prestador (server.js clásico): `require('./arca.js')` usa las
     variables de entorno ARCA_CUIT, ARCA_CERT, ARCA_KEY, ARCA_PUNTO_VENTA y
     ARCA_PRODUCCION.
   · PARALLAX Suite (multi-tenant): `arca.crear(() => config)` por cada cuenta,
     con el certificado y la clave de ESA cuenta (ver server/suite.js).

   Pasos en ARCA (una sola vez por CUIT):
     1. Generar clave privada y pedido de certificado (CSR).
     2. Subir el CSR en «Administración de Certificados Digitales» y descargar
        el certificado.
     3. Asociar el certificado al servicio «wsfe» desde el
        «Administrador de Relaciones de Clave Fiscal».
     4. Dar de alta un punto de venta para «Factura electrónica · Web Services».
   Primero se prueba en homologación (testing); después, en producción.
   Requiere el programa openssl instalado en el servidor (firma del pedido).
   ========================================================================== */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const reglas = require('../assets/js/core/reglas.js');

const QR_BASE = process.env.ARCA_QR_URL || 'https://www.afip.gob.ar/fe/qr/';
const NS = 'http://ar.gov.afip.dif.FEV1/';

function urlsDe(prod) {
  return {
    wsaa: process.env.ARCA_WSAA_URL || (prod ? 'https://wsaa.afip.gov.ar/ws/services/LoginCms' : 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms'),
    wsfe: process.env.ARCA_WSFE_URL || (prod ? 'https://servicios1.afip.gov.ar/wsfev1/service.asmx' : 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx')
  };
}

/** Configuración desde variables de entorno (modo de un solo prestador). */
function configDesdeEntorno() {
  const certPath = process.env.ARCA_CERT || '';
  const keyPath = process.env.ARCA_KEY || '';
  return {
    cuit: String(process.env.ARCA_CUIT || '').replace(/\D/g, ''),
    certPem: certPath && fs.existsSync(certPath) ? fs.readFileSync(certPath, 'utf8') : '',
    keyPem: keyPath && fs.existsSync(keyPath) ? fs.readFileSync(keyPath, 'utf8') : '',
    certFalta: !certPath || !fs.existsSync(certPath),
    keyFalta: !keyPath || !fs.existsSync(keyPath),
    ptoVta: Number(process.env.ARCA_PUNTO_VENTA) || 0,
    produccion: process.env.ARCA_PRODUCCION === '1'
  };
}

/* ---------- SOAP ---------- */
function post(url, soapAction, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: soapAction, 'Content-Length': Buffer.byteLength(body) },
      timeout: 30000
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('timeout', () => req.destroy(new Error('ARCA no respondió a tiempo.')));
    req.on('error', reject);
    req.end(body);
  });
}
const tag = (xml, name) => {
  const m = String(xml).match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`));
  return m ? m[1].trim() : '';
};
const todos = (xml, name) => Array.from(String(xml).matchAll(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g')), (m) => m[1]);
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const yyyymmdd = (s) => String(s).slice(0, 10).replace(/-/g, '');
const num = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2);

const sobre = (inner) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}"><soapenv:Header/><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>`;
const auth = (t, cuit) => `<ar:Auth><ar:Token>${t.token}</ar:Token><ar:Sign>${t.sign}</ar:Sign><ar:Cuit>${cuit}</ar:Cuit></ar:Auth>`;

function errores(xml) {
  const errs = todos(xml, 'Err').map((e) => `${tag(e, 'Code')}: ${decode(tag(e, 'Msg'))}`);
  if (errs.length) throw new Error(errs.join(' · '));
  const fault = tag(xml, 'faultstring');
  if (fault) throw new Error(decode(fault));
}

function pedidoCAE(t, f, nro, cfg) {
  const iva = f.tipo === 11 ? '' : `<ar:Iva><ar:AlicIva><ar:Id>${f.alicuotaId}</ar:Id><ar:BaseImp>${num(f.neto)}</ar:BaseImp><ar:Importe>${num(f.iva)}</ar:Importe></ar:AlicIva></ar:Iva>`;
  return sobre(`<ar:FECAESolicitar>${auth(t, cfg.cuit)}<ar:FeCAEReq>
    <ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${cfg.ptoVta}</ar:PtoVta><ar:CbteTipo>${f.tipo}</ar:CbteTipo></ar:FeCabReq>
    <ar:FeDetReq><ar:FECAEDetRequest>
      <ar:Concepto>${f.concepto}</ar:Concepto><ar:DocTipo>${f.docTipo}</ar:DocTipo><ar:DocNro>${esc(f.docNro)}</ar:DocNro>
      <ar:CbteDesde>${nro}</ar:CbteDesde><ar:CbteHasta>${nro}</ar:CbteHasta><ar:CbteFch>${yyyymmdd(f.fecha)}</ar:CbteFch>
      <ar:ImpTotal>${num(f.total)}</ar:ImpTotal><ar:ImpTotConc>0.00</ar:ImpTotConc><ar:ImpNeto>${num(f.neto)}</ar:ImpNeto>
      <ar:ImpOpEx>0.00</ar:ImpOpEx><ar:ImpTrib>0.00</ar:ImpTrib><ar:ImpIVA>${num(f.iva)}</ar:ImpIVA>
      <ar:FchServDesde>${yyyymmdd(f.servDesde)}</ar:FchServDesde><ar:FchServHasta>${yyyymmdd(f.servHasta)}</ar:FchServHasta><ar:FchVtoPago>${yyyymmdd(f.vtoPago)}</ar:FchVtoPago>
      <ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz>
      <ar:CondicionIVAReceptorId>${f.condicionIvaReceptor}</ar:CondicionIVAReceptorId>
      ${iva}
    </ar:FECAEDetRequest></ar:FeDetReq>
  </ar:FeCAEReq></ar:FECAESolicitar>`);
}

/* ---------- Claves y certificados (openssl) ---------- */
function openssl(args, opts = {}) {
  try {
    return execFileSync('openssl', args, Object.assign({ stdio: ['pipe', 'pipe', 'pipe'] }, opts));
  } catch (e) {
    const detalle = e.stderr ? String(e.stderr).trim().split('\n').pop() : e.message;
    throw new Error(`openssl: ${detalle}`);
  }
}
function conTemporales(archivos, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-arca-'));
  fs.chmodSync(dir, 0o700);
  try {
    const rutas = {};
    Object.keys(archivos).forEach((k) => {
      rutas[k] = path.join(dir, k);
      fs.writeFileSync(rutas[k], archivos[k], { mode: 0o600 });
    });
    rutas.dir = dir;
    return fn(rutas);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Genera clave privada RSA 2048 y el pedido de certificado (CSR) para subir a ARCA. */
function generarClaveYCsr({ cuit, razonSocial, alias }) {
  const c = String(cuit || '').replace(/\D/g, '');
  if (c.length !== 11) throw new Error('El CUIT debe tener 11 dígitos.');
  const org = String(razonSocial || 'Contribuyente').replace(/[^\w .&-]/g, '').slice(0, 60) || 'Contribuyente';
  const cn = String(alias || 'parallax-suite').replace(/[^\w-]/g, '').slice(0, 30) || 'parallax-suite';
  return conTemporales({}, (r) => {
    const keyPath = path.join(r.dir, 'cuenta.key');
    const csrPath = path.join(r.dir, 'cuenta.csr');
    openssl(['genrsa', '-out', keyPath, '2048']);
    openssl(['req', '-new', '-key', keyPath, '-subj', `/C=AR/O=${org}/CN=${cn}/serialNumber=CUIT ${c}`, '-out', csrPath]);
    return { keyPem: fs.readFileSync(keyPath, 'utf8'), csrPem: fs.readFileSync(csrPath, 'utf8') };
  });
}

/** Verifica que el certificado sea válido y corresponda a la clave privada. */
function verificarCertificado(certPem, keyPem) {
  if (!/-----BEGIN CERTIFICATE-----/.test(certPem || '')) throw new Error('El archivo no parece un certificado (.crt / .pem).');
  return conTemporales({ 'c.crt': certPem, 'k.key': keyPem }, (r) => {
    const pubCert = openssl(['x509', '-in', r['c.crt'], '-noout', '-pubkey']).toString();
    const pubKey = openssl(['pkey', '-in', r['k.key'], '-pubout']).toString();
    if (pubCert.trim() !== pubKey.trim()) throw new Error('El certificado no corresponde a la clave privada generada. Usá el certificado que ARCA emitió para el CSR de esta cuenta.');
    const fin = openssl(['x509', '-in', r['c.crt'], '-noout', '-enddate']).toString().trim().replace('notAfter=', '');
    const sujeto = openssl(['x509', '-in', r['c.crt'], '-noout', '-subject']).toString().trim().replace(/^subject=\s*/, '');
    const vence = new Date(fin);
    if (vence.getTime() < Date.now()) throw new Error('El certificado está vencido.');
    return { vence: vence.toISOString(), sujeto };
  });
}

/* ---------- Instancia por cuenta ---------- */
/**
 * obtenerConfig(): { cuit, certPem, keyPem, ptoVta, produccion }
 * Se invoca en cada operación para tomar siempre la configuración vigente.
 */
function crear(obtenerConfig) {
  let ticket = null;
  let ticketDe = '';

  const cfg = () => obtenerConfig() || {};

  function estado() {
    const c = cfg();
    const faltan = [];
    if (String(c.cuit || '').length !== 11) faltan.push('CUIT');
    if (!c.certPem) faltan.push('certificado');
    if (!c.keyPem) faltan.push('clave privada');
    if (!c.ptoVta) faltan.push('punto de venta');
    return { configurado: !faltan.length, faltan, entorno: c.produccion ? 'produccion' : 'homologacion', cuit: c.cuit || null, puntoVenta: c.ptoVta || null };
  }

  async function login() {
    const c = cfg();
    const URLS = urlsDe(c.produccion);
    const clave = `${c.cuit}:${c.produccion ? 'p' : 'h'}:${(c.certPem || '').length}`;
    if (ticket && ticketDe === clave && ticket.exp > Date.now() + 120000) return ticket;
    const now = Date.now();
    const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(now / 1000)}</uniqueId><generationTime>${new Date(now - 600000).toISOString()}</generationTime><expirationTime>${new Date(now + 600000).toISOString()}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;
    let cms;
    try {
      cms = conTemporales({ 'tra.xml': tra, 'c.crt': c.certPem, 'k.key': c.keyPem }, (r) =>
        openssl(['cms', '-sign', '-in', r['tra.xml'], '-signer', r['c.crt'], '-inkey', r['k.key'], '-nodetach', '-outform', 'DER', '-binary']).toString('base64'));
    } catch (e) {
      throw new Error('No se pudo firmar el pedido de acceso. Revisá el certificado, la clave y que openssl esté instalado.');
    }
    const xml = await post(URLS.wsaa, '', `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`);
    const ret = decode(tag(xml, 'loginCmsReturn'));
    if (!ret) throw new Error(decode(tag(xml, 'faultstring')) || 'Respuesta inválida del servicio de autenticación.');
    ticket = { token: tag(ret, 'token'), sign: tag(ret, 'sign'), exp: Date.parse(tag(ret, 'expirationTime')) || now + 3600000 };
    ticketDe = clave;
    return ticket;
  }

  async function ultimoAutorizado(t, tipo) {
    const c = cfg();
    const xml = await post(urlsDe(c.produccion).wsfe, `${NS}FECompUltimoAutorizado`, sobre(`<ar:FECompUltimoAutorizado>${auth(t, c.cuit)}<ar:PtoVta>${c.ptoVta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo></ar:FECompUltimoAutorizado>`));
    errores(xml);
    return Number(tag(xml, 'CbteNro')) || 0;
  }

  /** Prueba la conexión: autentica y verifica que el punto de venta exista y emita por web service. */
  async function probar() {
    const est = estado();
    if (!est.configurado) throw new Error(`Falta configurar: ${est.faltan.join(', ')}.`);
    const c = cfg();
    const t = await login();
    const xml = await post(urlsDe(c.produccion).wsfe, `${NS}FEParamGetPtosVenta`, sobre(`<ar:FEParamGetPtosVenta>${auth(t, c.cuit)}</ar:FEParamGetPtosVenta>`));
    const fault = tag(xml, 'faultstring');
    if (fault) throw new Error(decode(fault));
    const ptos = todos(xml, 'PtoVenta').map((p) => ({ nro: Number(tag(p, 'Nro')), tipo: decode(tag(p, 'EmisionTipo')), bloqueado: tag(p, 'Bloqueado') === 'S' }));
    const errs = todos(xml, 'Err').map((e) => `${tag(e, 'Code')}: ${decode(tag(e, 'Msg'))}`);
    // Código 602 = «sin resultados»: el CUIT no tiene puntos de venta para web services
    if (errs.length && !ptos.length) throw new Error(errs.join(' · '));
    const mio = ptos.find((p) => p.nro === Number(c.ptoVta));
    if (!mio) throw new Error(`El punto de venta ${c.ptoVta} no existe o no está habilitado para Factura electrónica · Web Services. Puntos habilitados: ${ptos.map((p) => p.nro).join(', ') || 'ninguno'}.`);
    if (mio.bloqueado) throw new Error(`El punto de venta ${c.ptoVta} está bloqueado en ARCA.`);
    return { ok: true, entorno: est.entorno, puntosVenta: ptos };
  }

  /** Solicita el CAE para un resumen emitido y devuelve el registro de la factura. */
  async function facturar(db, resumen, { id }) {
    const est = estado();
    if (!est.configurado) throw new Error(`Falta configurar en ARCA: ${est.faltan.join(', ')}.`);
    const c = cfg();
    const f = reglas.factura.armar(db, resumen);
    if (f.avisos.length && f.tipo === 1 && f.docTipo !== 80) throw new Error(f.avisos[0]);
    const t = await login();
    const nro = (await ultimoAutorizado(t, f.tipo)) + 1;
    const xml = await post(urlsDe(c.produccion).wsfe, `${NS}FECAESolicitar`, pedidoCAE(t, f, nro, c));
    errores(xml);
    const resultado = tag(xml, 'Resultado');
    const obs = todos(xml, 'Obs').map((o) => `${tag(o, 'Code')}: ${decode(tag(o, 'Msg'))}`);
    if (resultado !== 'A') throw new Error(obs.join(' · ') || 'Comprobante rechazado.');
    const factura = Object.assign({}, f, {
      id, resumenId: resumen.id, locatarioId: resumen.locatarioId, puntoVenta: c.ptoVta, numero: nro,
      cae: tag(xml, 'CAE'), caeVto: tag(xml, 'CAEFchVto'), estado: 'autorizada', entorno: est.entorno,
      observaciones: obs, creadoEn: new Date().toISOString()
    });
    delete factura.avisos;
    factura.qr = reglas.factura.qr(QR_BASE, factura, c.cuit);
    return factura;
  }

  return { estado, facturar, probar };
}

/* ---------- Instancia por defecto (variables de entorno) ---------- */
const porDefecto = crear(configDesdeEntorno);
const estadoEntorno = () => {
  const e = porDefecto.estado();
  const c = configDesdeEntorno();
  // Mantiene los nombres de variable en el aviso, como antes
  const faltan = [];
  if (c.cuit.length !== 11) faltan.push('ARCA_CUIT');
  if (c.certFalta) faltan.push('ARCA_CERT');
  if (c.keyFalta) faltan.push('ARCA_KEY');
  if (!c.ptoVta) faltan.push('ARCA_PUNTO_VENTA');
  return Object.assign(e, { faltan, configurado: !faltan.length });
};

module.exports = {
  estado: estadoEntorno,
  facturar: porDefecto.facturar,
  probar: porDefecto.probar,
  crear,
  generarClaveYCsr,
  verificarCertificado,
  _pedidoCAE: (t, f, nro) => pedidoCAE(t, f, nro, configDesdeEntorno())
};
