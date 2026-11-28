/* ==========================================================================
   PARALLAX Suite · Pruebas del servidor multi-tenant
   Levantan el servidor real en modo Suite, con Mercado Pago y ARCA SIMULADOS
   por servidores locales. Verifican aislamiento, suscripción, webhook firmado
   y facturación con el certificado propio de cada cuenta.
   Uso:  node --test test/
   ========================================================================== */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WEBHOOK_SECRET = 'secreto-de-prueba';

/* ---------- Servidores simulados ---------- */
function servidor(handler) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => handler(req, res, Buffer.concat(chunks).toString('utf8')));
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

const mpEstado = { suscripciones: {}, cobros: {}, llamadas: [] };
async function mockMP() {
  return servidor((req, res, body) => {
    mpEstado.llamadas.push(`${req.method} ${req.url}`);
    const j = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== 'Bearer TOKEN-MP') return j(401, { message: 'invalid token' });
    if (req.method === 'POST' && req.url === '/preapproval') {
      const b = JSON.parse(body);
      const id = `pre_${Object.keys(mpEstado.suscripciones).length + 1}`;
      mpEstado.suscripciones[id] = { id, status: 'pending', external_reference: b.external_reference, auto_recurring: b.auto_recurring, back_url: b.back_url, payer_email: b.payer_email };
      return j(201, { id, init_point: `https://mp.test/checkout/${id}`, status: 'pending' });
    }
    let m = req.url.match(/^\/preapproval\/([\w-]+)$/);
    if (m && req.method === 'GET') return mpEstado.suscripciones[m[1]] ? j(200, mpEstado.suscripciones[m[1]]) : j(404, { message: 'not found' });
    if (m && req.method === 'PUT') { Object.assign(mpEstado.suscripciones[m[1]], JSON.parse(body)); return j(200, mpEstado.suscripciones[m[1]]); }
    m = req.url.match(/^\/authorized_payments\/([\w-]+)$/);
    if (m && req.method === 'GET') return mpEstado.cobros[m[1]] ? j(200, mpEstado.cobros[m[1]]) : j(404, { message: 'not found' });
    j(404, { message: 'ruta' });
  });
}

const arcaLog = { cms: [], acciones: [] };
async function mockARCA(dirTmp) {
  return servidor((req, res, body) => {
    const xml = (s) => { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(s); };
    if (req.url.startsWith('/wsaa')) {
      const cms = (body.match(/<wsaa:in0>([^<]+)<\/wsaa:in0>/) || [])[1] || '';
      const f = path.join(dirTmp, `cms-${arcaLog.cms.length}.der`);
      fs.writeFileSync(f, Buffer.from(cms, 'base64'));
      arcaLog.cms.push(f);
      const ta = `<loginTicketResponse><credentials><token>TOKEN123</token><sign>SIGN456</sign></credentials><header><expirationTime>${new Date(Date.now() + 3600000).toISOString()}</expirationTime></header></loginTicketResponse>`;
      return xml(`<soap:Envelope xmlns:soap="x"><soap:Body><loginCmsResponse><loginCmsReturn>${ta.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</loginCmsReturn></loginCmsResponse></soap:Body></soap:Envelope>`);
    }
    const accion = String(req.headers.soapaction || '').replace(/"/g, '').split('/').pop();
    arcaLog.acciones.push({ accion, cuit: (body.match(/<ar:Cuit>(\d+)<\/ar:Cuit>/) || [])[1], pto: (body.match(/<ar:PtoVta>(\d+)<\/ar:PtoVta>/) || [])[1] });
    if (accion === 'FEParamGetPtosVenta') return xml('<s><ar:ResultGet xmlns:ar="x"><ar:PtoVenta><ar:Nro>7</ar:Nro><ar:EmisionTipo>CAE</ar:EmisionTipo><ar:Bloqueado>N</ar:Bloqueado></ar:PtoVenta></ar:ResultGet></s>');
    if (accion === 'FECompUltimoAutorizado') return xml('<s><ar:CbteNro xmlns:ar="x">41</ar:CbteNro></s>');
    if (accion === 'FECAESolicitar') return xml(`<s><ar:Resultado xmlns:ar="x">A</ar:Resultado><ar:CAE xmlns:ar="x">74123456789012</ar:CAE><ar:CAEFchVto xmlns:ar="x">20991231</ar:CAEFchVto><n>${(body.match(/<ar:CbteDesde>(\d+)</) || [])[1]}</n></s>`);
    xml('<s><faultstring>acción desconocida</faultstring></s>');
  });
}

/* ---------- Servidor de PARALLAX Suite ---------- */
let proc, base, mp, afip, dataDir, tmp;
const jar = () => {
  let cookie = '';
  return async (ruta, { metodo = 'GET', cuerpo, headers = {}, raw } = {}) => {
    const r = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: Object.assign({}, cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}, cookie ? { Cookie: cookie } : {}, headers),
      body: raw !== undefined ? raw : cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let data = null;
    try { data = await r.json(); } catch (e) { /* sin cuerpo */ }
    return { status: r.status, data };
  };
};

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-test-'));
  dataDir = path.join(tmp, 'data');
  mp = await mockMP();
  afip = await mockARCA(tmp);
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(ROOT, 'server/server.js')], {
    env: Object.assign({}, process.env, {
      PARALLAX_MODE: 'suite', PORT: String(port), PARALLAX_DATA_DIR: dataDir, SUITE_SECRET: 'clave-de-prueba', SUITE_BASE_URL: 'https://suite.test',
      MP_ACCESS_TOKEN: 'TOKEN-MP', MP_WEBHOOK_SECRET: WEBHOOK_SECRET, MP_API_URL: mp.url,
      ARCA_WSAA_URL: `${afip.url}/wsaa`, ARCA_WSFE_URL: `${afip.url}/wsfe`
    }), stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { if (String(d).includes('en http')) resolve(); });
    proc.stderr.on('data', (d) => process.stderr.write(d));
    proc.on('exit', (c) => reject(new Error(`servidor terminó (${c})`)));
    setTimeout(() => reject(new Error('el servidor no arrancó')), 8000);
  });
});
test.after(() => { if (proc) proc.kill(); if (mp) mp.s.close(); if (afip) afip.s.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const firmaWebhook = (dataId, { secret = WEBHOOK_SECRET, ts = Date.now() } = {}) => {
  const reqId = crypto.randomUUID();
  const v1 = crypto.createHmac('sha256', secret).update(`id:${String(dataId).toLowerCase()};request-id:${reqId};ts:${ts};`).digest('hex');
  return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': reqId };
};

const A = { coworking: 'Cowork Alfa', duenio: 'Ana', email: 'ana@alfa.example', password: 'clave-alfa-123' };
const B = { coworking: 'Cowork Beta', duenio: 'Beto', email: 'beto@beta.example', password: 'clave-beta-123' };
let a, b;

test('registro crea una cuenta en prueba gratuita y abre sesión', async () => {
  a = jar(); b = jar();
  const r = await a('/api/suite/registro', { metodo: 'POST', cuerpo: A });
  assert.equal(r.status, 201);
  assert.equal(r.data.cuenta.estado, 'trial');
  assert.equal(r.data.cuenta.plan, 'ejecutivo');
  assert.equal(r.data.cuenta.slug, 'cowork-alfa');
  const e = await a('/api/estado');
  assert.equal(e.data.suite, true);
  assert.equal(e.data.usuario.usuario, A.email);
  assert.ok(!JSON.stringify(e.data).includes('hash'));
  assert.equal((await b('/api/suite/registro', { metodo: 'POST', cuerpo: B })).status, 201);
  // email repetido, contraseña corta
  assert.equal((await jar()('/api/suite/registro', { metodo: 'POST', cuerpo: A })).status, 409);
  assert.equal((await jar()('/api/suite/registro', { metodo: 'POST', cuerpo: { ...B, email: 'otro@x.example', password: 'corta' } })).status, 400);
});

test('ingreso con email y contraseña; contraseña incorrecta se rechaza', async () => {
  const c = jar();
  assert.equal((await c('/api/ingresar', { metodo: 'POST', cuerpo: { usuario: A.email, password: 'mala' } })).status, 401);
  const ok = await c('/api/ingresar', { metodo: 'POST', cuerpo: { usuario: A.email, password: A.password } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.usuario.rol, 'admin');
});

test('aislamiento: cada cuenta ve solo sus datos y archivos', async () => {
  const insertar = (cli, id, nombre) => cli('/api/ops', { metodo: 'POST', cuerpo: { ops: [{ op: 'insert', col: 'locatarios', rec: { id, nombreComercial: nombre, numeroCliente: 'CL-0001', condicionIva: 'Responsable Inscripto' } }] } });
  assert.equal((await insertar(a, 'loc_a', 'Cliente de Alfa')).status, 200);
  assert.equal((await insertar(b, 'loc_b', 'Cliente de Beta')).status, 200);
  const da = (await a('/api/datos')).data;
  const db = (await b('/api/datos')).data;
  assert.deepEqual(da.locatarios.map((l) => l.id), ['loc_a']);
  assert.deepEqual(db.locatarios.map((l) => l.id), ['loc_b']);
  // archivo de Alfa: Beta no puede leerlo aunque conozca el id
  const up = await a('/api/archivos?locatarioId=loc_a&nombre=contrato.pdf', { metodo: 'POST', raw: 'PDF-ALFA', headers: { 'Content-Type': 'application/pdf' } });
  assert.equal(up.status, 201);
  assert.equal((await b(`/api/archivos/${up.data.documento.id}`)).status, 404);
  assert.equal((await b('/api/archivos?locatarioId=loc_a&nombre=x', { metodo: 'POST', raw: 'x' })).status, 400); // loc_a no existe en Beta
  // carpetas separadas en disco
  const dirs = fs.readdirSync(path.join(dataDir, 'suite/cuentas'));
  assert.equal(dirs.length, 2);
});

test('el miembro ingresa con la cuenta (slug) de su coworking y solo ve lo suyo', async () => {
  const cr = await a('/api/usuarios', { metodo: 'POST', cuerpo: { usuario: 'CL-0001', password: 'miembro-1234', rol: 'miembro', locatarioId: 'loc_a', nombre: 'Cliente de Alfa' } });
  assert.equal(cr.status, 200);
  const m = jar();
  // sin indicar la cuenta no se puede (el usuario no es un email)
  assert.equal((await m('/api/ingresar', { metodo: 'POST', cuerpo: { usuario: 'CL-0001', password: 'miembro-1234' } })).status, 401);
  // con la cuenta equivocada tampoco
  assert.equal((await m('/api/ingresar', { metodo: 'POST', cuerpo: { usuario: 'CL-0001', password: 'miembro-1234', cuenta: 'cowork-beta' } })).status, 401);
  assert.equal((await m('/api/ingresar', { metodo: 'POST', cuerpo: { usuario: 'CL-0001', password: 'miembro-1234', cuenta: 'cowork-alfa' } })).status, 200);
  const d = (await m('/api/datos')).data;
  assert.deepEqual(d.locatarios.map((l) => l.id), ['loc_a']);
  assert.equal((await m('/api/ops', { metodo: 'POST', cuerpo: { ops: [] } })).status, 403);
});

test('cobro: iniciar suscripción crea el débito en Mercado Pago con la cuenta como referencia', async () => {
  const r = await a('/api/suite/suscripcion/iniciar', { metodo: 'POST', cuerpo: {} });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/mp\.test\/checkout\/pre_/);
  const s = Object.values(mpEstado.suscripciones)[0];
  assert.equal(s.auto_recurring.transaction_amount, 20000);
  assert.equal(s.auto_recurring.currency_id, 'ARS');
  assert.equal(s.auto_recurring.frequency_type, 'months');
  assert.equal(s.payer_email, A.email);
  assert.equal(s.back_url, 'https://suite.test/suite-panel.html?pago=ok');
  const c = (await a('/api/suite/cuenta')).data.cuenta;
  assert.equal(c.estado, 'trial'); // todavía no autorizó
});

test('webhook: firma inválida o vieja se rechaza y no cambia nada', async () => {
  const id = Object.keys(mpEstado.suscripciones)[0];
  mpEstado.suscripciones[id].status = 'authorized';
  const w = (h) => jar()(`/api/suite/webhook/mercadopago?type=subscription_preapproval&data.id=${id}`, { metodo: 'POST', cuerpo: {}, headers: h });
  assert.equal((await w({})).status, 401);
  assert.equal((await w(firmaWebhook(id, { secret: 'otra' }))).status, 401);
  assert.equal((await w(firmaWebhook(id, { ts: Date.now() - 3600000 }))).status, 401);
  assert.equal((await a('/api/suite/cuenta')).data.cuenta.estado, 'trial');
});

test('webhook firmado: consulta a Mercado Pago y activa la suscripción', async () => {
  const id = Object.keys(mpEstado.suscripciones)[0];
  mpEstado.suscripciones[id].status = 'authorized';
  mpEstado.suscripciones[id].next_payment_date = new Date(Date.now() + 30 * 86400000).toISOString();
  const r = await jar()(`/api/suite/webhook/mercadopago?type=subscription_preapproval&data.id=${id}`, { metodo: 'POST', cuerpo: {}, headers: firmaWebhook(id) });
  assert.equal(r.status, 200);
  const c = (await a('/api/suite/cuenta')).data.cuenta;
  assert.equal(c.estado, 'activa');
  assert.equal(c.estadoEfectivo, 'activa');
  assert.equal(c.plan, 'ejecutivo');
  assert.ok(diasHasta(c.proximoCobro) >= 29);
  // la otra cuenta no se vio afectada
  assert.equal((await b('/api/suite/cuenta')).data.cuenta.estado, 'trial');
});

const diasHasta = (f) => Math.round((new Date(f).getTime() - Date.now()) / 86400000);

test('webhook de cobro mensual: registra el pago una sola vez (idempotente)', async () => {
  const id = Object.keys(mpEstado.suscripciones)[0];
  mpEstado.cobros.ap_1 = { id: 'ap_1', preapproval_id: id, status: 'processed', transaction_amount: 20000, debit_date: new Date().toISOString(), payment: { id: 998877, status: 'approved' } };
  for (let i = 0; i < 2; i++) {
    const r = await jar()('/api/suite/webhook/mercadopago?type=subscription_authorized_payment&data.id=ap_1', { metodo: 'POST', cuerpo: {}, headers: firmaWebhook('ap_1') });
    assert.equal(r.status, 200);
    assert.equal(r.data.resultado, 'cobro-acreditado');
  }
  const pagos = (await a('/api/suite/cuenta')).data.cuenta.pagos;
  assert.equal(pagos.length, 1);
  assert.equal(pagos[0].ars, 20000);
});

test('webhook no puede activar una cuenta con una suscripción ajena', async () => {
  // Suscripción creada por otra cuenta, pero cuya referencia apunta a Beta sin haberla iniciado Beta
  mpEstado.suscripciones.pre_falsa = { id: 'pre_falsa', status: 'authorized', external_reference: (await b('/api/suite/cuenta')).data.cuenta.id };
  const r = await jar()('/api/suite/webhook/mercadopago?type=subscription_preapproval&data.id=pre_falsa', { metodo: 'POST', cuerpo: {}, headers: firmaWebhook('pre_falsa') });
  assert.equal(r.status, 200);
  assert.equal(r.data.resultado, 'ignorado');
  assert.equal((await b('/api/suite/cuenta')).data.cuenta.estado, 'trial');
});

test('suscripción cancelada en Mercado Pago bloquea la cuenta en el servidor', async () => {
  const id = Object.keys(mpEstado.suscripciones)[0];
  mpEstado.suscripciones[id].status = 'cancelled';
  await jar()(`/api/suite/webhook/mercadopago?type=subscription_preapproval&data.id=${id}`, { metodo: 'POST', cuerpo: {}, headers: firmaWebhook(id) });
  const c = (await a('/api/suite/cuenta')).data.cuenta;
  assert.equal(c.estadoEfectivo, 'impaga');
  const d = await a('/api/datos');
  assert.equal(d.status, 402);
  assert.equal((await a('/api/ops', { metodo: 'POST', cuerpo: { ops: [] } })).status, 402);
  // aun bloqueada puede pasar al Plan Base y recuperar el acceso
  const base = await a('/api/suite/suscripcion/base', { metodo: 'POST', cuerpo: {} });
  assert.equal(base.status, 200);
  assert.equal(base.data.cuenta.plan, 'base');
  assert.equal((await a('/api/datos')).status, 200);
  // y reactivar el Plan Ejecutivo: vuelve a aprobarse
  mpEstado.suscripciones[id].status = 'authorized';
});

test('Plan Base: límite de 5 abonos y sin factura AFIP, aplicados en el servidor', async () => {
  const contrato = (n) => ({ op: 'insert', col: 'contratos', rec: { id: `con_${n}`, numero: `C-${n}`, locatarioId: 'loc_a', estado: 'vigente', fechaInicio: '2026-01-01' } });
  assert.equal((await a('/api/ops', { metodo: 'POST', cuerpo: { ops: [1, 2, 3, 4, 5].map(contrato) } })).status, 200);
  const sexto = await a('/api/ops', { metodo: 'POST', cuerpo: { ops: [contrato(6)] } });
  assert.equal(sexto.status, 403);
  assert.match(sexto.data.error, /Plan Base/);
  assert.equal((await a('/api/datos')).data.contratos.length, 5); // la operación rechazada no dejó nada
  const f = await a('/api/arca/facturar', { metodo: 'POST', cuerpo: { resumenId: 'x' } });
  assert.equal(f.status, 403);
  assert.equal((await a('/api/suite/arca/estado')).status, 403);
});

test('ARCA por cuenta: CSR → certificado → prueba → factura con el CUIT y el punto de venta de la cuenta', async () => {
  // Beta (en prueba gratuita = funciones del Plan Ejecutivo) conecta su propio CUIT
  const sol = await b('/api/suite/arca/solicitud', { metodo: 'POST', cuerpo: { cuit: '30-71234567-1', razonSocial: 'Beta S.A.', puntoVenta: 7, entorno: 'homologacion' } });
  assert.equal(sol.status, 200);
  assert.match(sol.data.csr, /BEGIN CERTIFICATE REQUEST/);
  assert.equal(sol.data.arca.solicitudPendiente, true);
  assert.ok(!JSON.stringify(sol.data).includes('PRIVATE KEY'));

  // La clave privada está cifrada en disco: no aparece en texto plano
  const todos = fs.readFileSync(path.join(dataDir, 'suite/cuentas.json'), 'utf8');
  assert.ok(!todos.includes('PRIVATE KEY'));

  // «ARCA» emite el certificado para ese CSR (CA de prueba)
  const csr = path.join(tmp, 'beta.csr'), caKey = path.join(tmp, 'ca.key'), caCrt = path.join(tmp, 'ca.crt'), crt = path.join(tmp, 'beta.crt');
  fs.writeFileSync(csr, sol.data.csr);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCrt, '-subj', '/CN=CA de prueba', '-days', '30'], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-req', '-in', csr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', crt, '-days', '365'], { stdio: 'ignore' });

  // un certificado que no corresponde a la clave se rechaza
  const otroKey = path.join(tmp, 'otro.key'), otroCrt = path.join(tmp, 'otro.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', otroKey, '-out', otroCrt, '-subj', '/CN=otro', '-days', '30'], { stdio: 'ignore' });
  const mal = await b('/api/suite/arca/certificado', { metodo: 'POST', cuerpo: { certificado: fs.readFileSync(otroCrt, 'utf8') } });
  assert.equal(mal.status, 400);
  assert.match(mal.data.error, /no corresponde a la clave/);

  const ok = await b('/api/suite/arca/certificado', { metodo: 'POST', cuerpo: { certificado: fs.readFileSync(crt, 'utf8') } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.arca.tieneCertificado, true);

  const prueba = await b('/api/suite/arca/probar', { metodo: 'POST', cuerpo: {} });
  assert.equal(prueba.status, 200, JSON.stringify(prueba.data));
  // el pedido de acceso se firmó con el certificado de Beta (CMS verificable)
  const der = arcaLog.cms[arcaLog.cms.length - 1];
  execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-in', der, '-noverify', '-out', path.join(tmp, 'tra.out')], { stdio: 'ignore' });
  assert.match(fs.readFileSync(path.join(tmp, 'tra.out'), 'utf8'), /<service>wsfe<\/service>/);
  assert.equal(arcaLog.acciones.find((x) => x.accion === 'FEParamGetPtosVenta').cuit, '30712345671');

  // Emitir factura: resumen emitido de un cliente de Beta
  const resumen = { id: 'rsm_1', estado: 'emitido', periodo: '2026-10', locatarioId: 'loc_b', numero: 'RG-202610-0001', snapshot: { locatario: { id: 'loc_b', nombreComercial: 'Cliente de Beta', condicionIva: 'Responsable Inscripto', cuit: '20-12345678-6' }, desde: '2026-10-01', hasta: '2026-10-31', totales: { subtotal: 100000, iva: 21000, total: 121000, alicuota: 21 } } };
  const cfg = { op: 'config', config: { prestador: { nombre: 'Cowork Beta', condicionIva: 'Responsable Inscripto', cuit: '30712345671' }, cobros: { diaVencimiento: 10 }, inicializado: true } };
  assert.equal((await b('/api/ops', { metodo: 'POST', cuerpo: { ops: [cfg, { op: 'insert', col: 'resumenes', rec: resumen }] } })).status, 200);
  const fac = await b('/api/arca/facturar', { metodo: 'POST', cuerpo: { resumenId: 'rsm_1' } });
  assert.equal(fac.status, 201, JSON.stringify(fac.data));
  assert.equal(fac.data.factura.estado, 'autorizada');
  assert.equal(fac.data.factura.cae, '74123456789012');
  assert.equal(fac.data.factura.numero, 42);
  assert.equal(fac.data.factura.puntoVenta, 7);
  const ultima = arcaLog.acciones.filter((x) => x.accion === 'FECAESolicitar').pop();
  assert.equal(ultima.cuit, '30712345671');
  assert.equal(ultima.pto, '7');
  // Alfa (Plan Base, sin ARCA) no puede usar la conexión de Beta
  assert.equal((await a('/api/arca/facturar', { metodo: 'POST', cuerpo: { resumenId: 'rsm_1' } })).status, 403);
});

test('ARCA: cada cuenta usa su propio CUIT (no se mezclan credenciales)', async () => {
  // Alfa vuelve al Plan Ejecutivo y conecta otro CUIT
  const srv = await a('/api/suite/suscripcion/iniciar', { metodo: 'POST', cuerpo: {} });
  const id = srv.data.url.split('/').pop();
  mpEstado.suscripciones[id].status = 'authorized';
  await jar()(`/api/suite/webhook/mercadopago?type=subscription_preapproval&data.id=${id}`, { metodo: 'POST', cuerpo: {}, headers: firmaWebhook(id) });
  assert.equal((await a('/api/suite/cuenta')).data.cuenta.plan, 'ejecutivo');
  const sol = await a('/api/suite/arca/solicitud', { metodo: 'POST', cuerpo: { cuit: '20111111112', razonSocial: 'Alfa', puntoVenta: 3 } });
  assert.equal(sol.status, 200);
  const est = await a('/api/arca/estado');
  assert.equal(est.data.cuit, '20111111112');
  assert.equal(est.data.configurado, false); // falta el certificado
  assert.equal((await b('/api/arca/estado')).data.cuit, '30712345671');
});

test('modo clásico sigue funcionando (un solo prestador)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plx-clasico-'));
  const port = 40000 + Math.floor(Math.random() * 10000);
  const p = spawn(process.execPath, [path.join(ROOT, 'server/server.js')], { env: Object.assign({}, process.env, { PORT: String(port), PARALLAX_DATA_DIR: dir, PARALLAX_ADMIN_PASSWORD: 'clave-clasica-1', PARALLAX_MODE: '' }), stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 1200));
    const c = async (ruta, o = {}) => (await fetch(`http://127.0.0.1:${port}${ruta}`, o));
    const lg = await c('/api/ingresar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', password: 'clave-clasica-1' }) });
    assert.equal(lg.status, 200);
    const ck = lg.headers.get('set-cookie').split(';')[0];
    const d = await c('/api/datos', { headers: { Cookie: ck } });
    assert.equal(d.status, 200);
    assert.equal((await d.json()).version, 2);
    const est = await (await c('/api/estado')).json();
    assert.equal(est.suite, undefined);
    assert.ok([401, 404].includes((await c('/api/suite/cuenta')).status)); // no existe en modo clásico
  } finally { p.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
