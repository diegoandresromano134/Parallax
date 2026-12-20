/* Pruebas de credenciales digitales: núcleo (grupo familiar, estados, TOTP RFC 6238,
   vencimientos, renovación) y servidor (emisión, token, QR, validación, revisión con
   avisos, App del afiliado, API de prestadores, webhook de WhatsApp y permisos).
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('../js/core/credenciales.js');
const { fechas } = require('../js/core/calculos.js');
const modelo = require('../js/core/modelo.js');

const hmac = async (k, m) => new Uint8Array(crypto.createHmac('sha256', Buffer.from(k)).update(Buffer.from(m)).digest());
const hoy = fechas.hoy();

function base() {
  const db = modelo.baseVacia();
  db.planes.push({ id: 'pl1', nombre: 'Plan Oro' });
  db.afiliados.push({
    id: 'af1', numero: 'AF-010231', nombre: 'Juan', apellido: 'García', dni: '30123456', estado: 'activo', planId: 'pl1', alta: '2024-03-01', email: 'juan@example.com', telefono: '11 2345-6789', obraSocialOrigen: 'OSECAC (Empleados de Comercio)',
    integrantes: [
      { id: 'h2', nombre: 'Tomás García', vinculo: 'Hijo/a', nacimiento: '2015-05-01' },
      { id: 'c1', nombre: 'Laura Pérez', vinculo: 'Cónyuge', nacimiento: '1990-01-01' },
      { id: 'h1', nombre: 'Sofía García', vinculo: 'Hijo/a', nacimiento: '2012-02-01' }
    ]
  });
  db.afiliados.push({ id: 'corp', numero: 'AF-C00001', nombre: 'Convenio', apellido: 'Empresa S.A.', capitas: 40, estado: 'activo', planId: 'pl1', integrantes: [] });
  return db;
}
let n = 0;
const nuevoId = (p) => `${p}_${(n += 1)}`;
const aplicar = (db, ops) => ops.forEach((op) => { if (op.op === 'insert') db[op.col].push(op.rec); else Object.assign(db[op.col].find((x) => x.id === op.id), op.patch); });

/* ---------- Núcleo ---------- */
test('TOTP cumple los vectores de RFC 6238 (SHA-256, 8 dígitos)', async () => {
  const k = new TextEncoder().encode('12345678901234567890123456789012');
  for (const [t, esperado] of [[59, '46119246'], [1111111109, '68084774'], [1234567890, '91819424'], [2000000000, '90698825']]) {
    assert.equal((await C.totp(k, { tiempo: t * 1000, hmac })).codigo, esperado);
    assert.equal((await C.totp(k, { tiempo: t * 1000, hmac: async (a, b) => C.hmacSha256(a, b) })).codigo, esperado, 'la versión en JavaScript del navegador da lo mismo');
  }
  const { codigo, paso } = await C.totp(k, { hmac });
  assert.equal(await C.verificarTotp(k, codigo, { hmac, pasoIndicado: paso }), paso);
  assert.equal(await C.verificarTotp(k, codigo, { hmac, pasoIndicado: paso - 5 }), null, 'un QR viejo no sirve');
});

test('grupo familiar en orden de tarjeta; los convenios por cápita no llevan credencial', () => {
  const db = base();
  const m = C.miembros(db.afiliados[0]);
  assert.deepEqual(m.map((x) => x.parentesco), ['Titular', 'Cónyuge', 'Hijo/a 1', 'Hijo/a 2']);
  assert.equal(m[2].nombre, 'Sofía García', 'el hijo mayor es Hijo/a 1');
  assert.equal(C.miembros(db.afiliados[1]).length, 0);
});

test('emisión numera /00 al titular y /01… al grupo; no duplica', () => {
  const db = base();
  const r = C.opsEmitir(db, { hoy, nuevoId });
  assert.equal(r.emitidas, 4);
  aplicar(db, r.ops);
  const nums = db.credenciales.map((c) => c.numero).sort();
  assert.deepEqual(nums, ['AF-010231/00', 'AF-010231/01', 'AF-010231/02', 'AF-010231/03']);
  assert.equal(C.opsEmitir(db, { hoy, nuevoId }).emitidas, 0);
  const t = C.tarjetas(db, db.afiliados[0], hoy);
  assert.equal(t[0].obraSocialOrigen, 'OSECAC (Empleados de Comercio)');
  assert.equal(t[0].plan, 'Plan Oro');
  assert.ok(t.every((x) => x.estado === 'activa'));
  assert.equal(C.porNumero(db, 'af01023102').numero, 'AF-010231/02', 'se encuentra sin barras ni guiones');
});

test('estados: por vencer, vencida, suspendida y baja de un integrante', () => {
  const db = base();
  aplicar(db, C.opsEmitir(db, { hoy, nuevoId }).ops);
  const [c0, c1] = db.credenciales;
  c0.vencimiento = fechas.sumarDias(hoy, 5);
  assert.equal(C.estadoEfectivo(db, c0, hoy), 'por_vencer');
  c0.vencimiento = fechas.sumarDias(hoy, -1);
  assert.equal(C.estadoEfectivo(db, c0, hoy), 'vencida');
  db.afiliados[0].estado = 'suspendido';
  assert.equal(C.estadoEfectivo(db, c1, hoy), 'suspendida');
  db.afiliados[0].estado = 'activo';
  db.afiliados[0].integrantes = db.afiliados[0].integrantes.filter((x) => x.id !== c1.miembroId);
  assert.equal(C.estadoEfectivo(db, c1, hoy), 'baja');
});

test('revisión diaria: marca vencidas, avisa una vez por familia y es idempotente', () => {
  const db = base();
  aplicar(db, C.opsEmitir(db, { hoy, nuevoId }).ops);
  db.credenciales.forEach((c) => { c.vencimiento = fechas.sumarDias(hoy, -1); });
  const r = C.revisar(db, hoy);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].tipo, 'vencida');
  assert.equal(r.avisos[0].credencialIds.length, 4);
  aplicar(db, r.ops);
  assert.ok(db.credenciales.every((c) => c.estado === 'vencida'));
  const r2 = C.revisar(db, hoy);
  assert.equal(r2.avisos.length, 0);
  assert.equal(r2.ops.length, 0);
});

test('renovación: exige validar los datos; versión nueva y vencimiento nuevo', () => {
  const db = base();
  aplicar(db, C.opsEmitir(db, { hoy, nuevoId }).ops);
  aplicar(db, C.revisar(Object.assign(db, { credenciales: db.credenciales.map((c) => Object.assign(c, { vencimiento: fechas.sumarDias(hoy, -3) })) }), hoy).ops);
  assert.match(C.opsRenovar(db, 'af1', { contacto: { telefono: '11 5555-0000' } }, { hoy, nuevoId }).error, /validar/);
  const r = C.opsRenovar(db, 'af1', { validado: true, medio: 'Teléfono', contacto: { telefono: '11 5555-0000', email: 'nuevo@example.com' }, salud: { c1: { condiciones: 'Asma', medicacion: '', alergias: 'Penicilina' } } }, { hoy, nuevoId, usuario: 'comercial' });
  assert.ok(!r.error);
  aplicar(db, r.ops);
  assert.ok(db.credenciales.every((c) => c.estado === 'activa' && c.version === 2 && c.vencimiento > hoy));
  assert.equal(db.afiliados[0].email, 'nuevo@example.com');
  assert.equal(db.afiliados[0].integrantes.find((x) => x.id === 'c1').salud.alergias, 'Penicilina');
  assert.equal(db.credenciales[0].renovaciones.length, 1);
});

test('permisos: las credenciales las escribe solo el servidor; el hash del token no viaja al navegador', () => {
  ['admin', 'comercial'].forEach((rol) => modelo.SOLO_SERVIDOR.forEach((c) => assert.equal(modelo.puedeEscribir(rol, c), false)));
  const db = base();
  db.tokensCredencial.push({ id: 't', codigoHash: 'secreto' });
  assert.equal(modelo.filtrar(db, 'comercial').tokensCredencial[0].codigoHash, undefined);
  assert.equal(modelo.filtrar(db, 'rrhh').credenciales, undefined, 'RR. HH. no ve credenciales');
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-cred-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_WHATSAPP_VERIFY_TOKEN: 'verificar-123', SALUD_WHATSAPP_APP_SECRET: 'secreto-app' });
const mensajeria = require('../server/mensajeria.js');
let ultimoCodigo = null;
mensajeria.enviarCodigo = async (x) => { ultimoCodigo = x.codigo; return { modo: 'consola' }; };
const avisosEnviados = [];
mensajeria.enviarEmail = async (para, msg) => { avisosEnviados.push({ canal: 'email', para, asunto: msg.asunto }); return { modo: 'consola' }; };
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');

let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  if (!opts.sinOrigen) headers.Origin = BASE;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, data: tipo.includes('json') ? await r.json() : await r.text() };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}

test('servidor: emisión, token, QR, validación, vencimientos, renovación, App, prestadores y webhook', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  await pedir(admin, '/api/usuarios', { json: { usuario: 'ventas', password: 'clave-de-prueba-2', rol: 'comercial', nombre: 'Ventas', email: 'v@example.com' } });
  // Valida con el token en vivo el área operativa de Credenciales; los sectores de Prestacional, no
  await pedir(admin, '/api/usuarios', { json: { usuario: 'audit', password: 'clave-de-prueba-3', rol: 'credenciales', nombre: 'Área Credenciales', email: 'a@example.com' } });
  await pedir(admin, '/api/usuarios', { json: { usuario: 'prest', password: 'clave-de-prueba-4', rol: 'prestaciones', nombre: 'Prestadores y convenios', email: 'p@example.com' } });
  const ventas = await ingresar('ventas', 'clave-de-prueba-2');
  const audit = await ingresar('audit', 'clave-de-prueba-3');
  const prest = await ingresar('prest', 'clave-de-prueba-4');
  const b = base();
  const ops = [{ op: 'insert', col: 'planes', rec: b.planes[0] }, { op: 'insert', col: 'afiliados', rec: b.afiliados[0] }, { op: 'insert', col: 'prestadores', rec: { id: 'pr1', nombreFantasia: 'Farmacia Central', tipo: 'Red de Farmacia' } }, { op: 'insert', col: 'prestadores', rec: { id: 'pr2', nombreFantasia: 'Clínica Norte', tipo: 'Clínica' } }];
  assert.equal((await pedir(admin, '/api/ops', { json: { ops } })).status, 200);

  // Nadie escribe credenciales por la vía genérica
  const trampa = await pedir(admin, '/api/ops', { json: { ops: [{ op: 'insert', col: 'credenciales', rec: { id: 'x', afiliadoId: 'af1', numero: 'AF-010231/99', estado: 'activa', vencimiento: '2099-01-01' } }] } });
  assert.equal(trampa.status, 400);

  // Emisión (Comercial)
  assert.equal((await pedir(prest, '/api/credenciales/emitir', { json: {} })).status, 403, 'Prestadores y convenios no emite');
  const em = await pedir(ventas, '/api/credenciales/emitir', { json: {} });
  assert.equal(em.data.emitidas, 4);
  const creds = _db().credenciales;
  const titular = creds.find((c) => c.numero.endsWith('/00'));

  // QR desde el panel → valida un prestador; otro prestador no puede reusar el mismo QR
  const qr = await pedir(ventas, `/api/credenciales/${titular.id}/qr`);
  assert.match(qr.data.texto, /^SGS1\.AF01023100\.\d+\.\d{8}$/);
  assert.equal((await pedir(prest, '/api/credenciales/validar', { json: { qr: qr.data.texto, prestadorId: 'pr1' } })).status, 403, 'Prestadores y convenios no valida el token en vivo');
  const v1 = await pedir(audit, '/api/credenciales/validar', { json: { qr: qr.data.texto, prestadorId: 'pr1' } });
  assert.equal(v1.data.valida, true);
  assert.equal(v1.data.afiliado.nombre, 'Juan García');
  assert.equal(v1.data.afiliado.dni, '•••••456', 'el DNI viaja enmascarado');
  const v2 = await pedir(audit, '/api/credenciales/validar', { json: { qr: qr.data.texto, prestadorId: 'pr2' } });
  assert.equal(v2.data.valida, false);
  assert.match(v2.data.motivo, /otro prestador/);
  const falso = await pedir(audit, '/api/credenciales/validar', { json: { qr: qr.data.texto.replace(/\d{8}$/, '00000000') } });
  assert.equal(falso.data.valida, false);

  // Token de un solo uso
  const tk = await pedir(ventas, `/api/credenciales/${titular.id}/token`, { json: {} });
  assert.match(tk.data.codigo, /^\d{6}$/);
  assert.ok(!JSON.stringify(_db().tokensCredencial).includes(`"${tk.data.codigo}"`), 'el código nunca se guarda en claro');
  const mal = await pedir(audit, '/api/credenciales/validar', { json: { numero: 'AF-010231/00', token: tk.data.codigo === '000000' ? '111111' : '000000' } });
  assert.equal(mal.data.valida, false);
  assert.equal(mal.data.afiliado, null, 'con un token incorrecto no se muestran datos');
  const bien = await pedir(audit, '/api/credenciales/validar', { json: { numero: 'af010231-00', token: tk.data.codigo } });
  assert.equal(bien.data.valida, true);
  const otraVez = await pedir(audit, '/api/credenciales/validar', { json: { numero: 'AF-010231/00', token: tk.data.codigo } });
  assert.equal(otraVez.data.valida, false, 'el token ya se usó');

  // App del afiliado: ingreso con código, credenciales, QR calculado en el teléfono y firma del modo sin conexión
  const cod = await pedir(null, '/api/app/v1/sesion/codigo', { json: { documento: '30.123.456' }, sinOrigen: true });
  assert.equal(cod.status, 200);
  assert.ok(ultimoCodigo);
  const otro = await pedir(null, '/api/app/v1/sesion/codigo', { json: { documento: '99999999' }, sinOrigen: true });
  assert.equal(otro.status, 200, 'misma respuesta para un DNI que no existe');
  const ses = await pedir(null, '/api/app/v1/sesion', { json: { desafio: cod.data.desafio, codigo: ultimoCodigo, dispositivo: 'Prueba' }, headers: { Origin: 'https://app.ejemplo.com' } });
  assert.equal(ses.status, 200, 'la App puede venir de otro origen: usa token, no cookies');
  const auth = { Authorization: `Bearer ${ses.data.token}` };
  const paquete = await pedir(null, '/api/app/v1/credenciales', { headers: auth, sinOrigen: true });
  assert.equal(paquete.data.tarjetas.length, 4);
  assert.deepEqual(paquete.data.tarjetas.map((x) => x.parentesco), ['Titular', 'Cónyuge', 'Hijo/a 1', 'Hijo/a 2']);
  assert.equal(paquete.headers.get('access-control-allow-origin'), '*');
  const sec = paquete.data.qr[titular.id];
  // La App muestra el QR siguiente (30 s después); el servidor tolera un paso de diferencia de reloj
  const actual = Math.floor(Date.now() / 1000 / sec.pasoSeg);
  const enTelefono = await C.totp(C.deBase32(sec.secreto), { paso: actual + 1, hmac });
  const pub = await pedir(null, '/api/app/v1/clave-publica', { sinOrigen: true });
  assert.ok(crypto.verify(null, Buffer.from(paquete.data.offline.datos), crypto.createPublicKey(pub.data.clave), Buffer.from(paquete.data.offline.firma, 'base64')), 'la firma Ed25519 del paquete sin conexión verifica');
  const adulterado = paquete.data.offline.datos.replace('Plan Oro', 'Plan Platino');
  assert.equal(crypto.verify(null, Buffer.from(adulterado), crypto.createPublicKey(pub.data.clave), Buffer.from(paquete.data.offline.firma, 'base64')), false);
  assert.equal((await pedir(null, '/api/app/v1/credenciales', { sinOrigen: true })).status, 401);

  // API de prestadores con clave propia
  assert.equal((await pedir(audit, '/api/credenciales/accesos', { json: { prestadorId: 'pr2' } })).status, 403, 'las claves de prestador las da Prestadores y convenios');
  const acc = await pedir(prest, '/api/credenciales/accesos', { json: { prestadorId: 'pr2' } });
  assert.equal(acc.status, 201);
  const conClave = { Authorization: `Bearer ${acc.data.clave}` };
  const vApp = await pedir(null, '/api/validacion/v1', { json: { qr: C.textoQR('AF-010231/00', enTelefono.paso, enTelefono.codigo) }, headers: conClave, sinOrigen: true });
  assert.equal(vApp.data.valida, true, `el QR que calcula la App lo valida el prestador: ${vApp.data.motivo}`);
  const tkApp = await pedir(null, `/api/app/v1/credenciales/${titular.id}/token`, { json: {}, headers: auth, sinOrigen: true });
  const vTok = await pedir(null, '/api/validacion/v1', { json: { numero: 'AF-010231/00', token: tkApp.data.codigo }, headers: conClave, sinOrigen: true });
  assert.equal(vTok.data.valida, true);
  assert.equal(_db().validacionesCredencial.at(-1).prestadorNombre, 'Clínica Norte');
  await pedir(prest, `/api/credenciales/accesos/${acc.data.prefijo}`, { method: 'DELETE' });
  assert.equal((await pedir(null, '/api/validacion/v1', { json: { numero: 'AF-010231/00', token: '123456' }, headers: conClave, sinOrigen: true })).status, 401, 'clave revocada');

  // Vencimiento: la revisión marca vencidas, avisa por email y WhatsApp una sola vez y anula tokens
  const tkVigente = await pedir(ventas, `/api/credenciales/${titular.id}/token`, { json: {} });
  _db().credenciales.forEach((c) => { c.vencimiento = fechas.sumarDias(hoy, -1); });
  const rev = await credenciales.revisarVencimientos({ motivo: 'prueba' });
  assert.equal(rev.vencidas, 4);
  const avisos = _db().avisosCredencial;
  assert.deepEqual(avisos.map((a) => a.canal).sort(), ['email', 'whatsapp']);
  assert.ok(avisos.every((a) => a.tipo === 'vencida' && a.estado === 'simulado'));
  assert.equal(avisosEnviados.length, 1);
  assert.match(avisosEnviados[0].asunto, /venció/);
  assert.equal((await credenciales.revisarVencimientos({ motivo: 'prueba' })).avisos, 0, 'no repite avisos');
  const vVenc = await pedir(audit, '/api/credenciales/validar', { json: { numero: 'AF-010231/00', token: tkVigente.data.codigo } });
  assert.equal(vVenc.data.valida, false);
  assert.match(vVenc.data.motivo, /vencida/);
  assert.equal((await pedir(ventas, `/api/credenciales/${titular.id}/token`, { json: {} })).status, 409, 'sin tokens para una credencial vencida');
  const estadoApp = await pedir(null, `/api/app/v1/credenciales/${titular.id}/estado`, { headers: auth, sinOrigen: true });
  assert.equal(estadoApp.data.estado, 'vencida');

  // Renovación por validación: la App pide, Comercial aprueba
  const sol = await pedir(null, '/api/app/v1/renovacion', { json: { confirmo: true, contacto: { telefono: '11 4444-5555', email: 'juan.nuevo@example.com', domicilio: 'Av. Siempre Viva 742', localidad: 'CABA' }, salud: { [titular.miembroId]: { condiciones: 'Hipertensión', medicacion: 'Enalapril', alergias: '' } } }, headers: auth, sinOrigen: true });
  assert.equal(sol.status, 201);
  assert.equal(_db().credenciales.find((c) => c.id === titular.id).estado, 'vencida', 'pedir la renovación no reactiva sola');
  const sinValidar = await pedir(ventas, '/api/credenciales/renovar', { json: { afiliadoId: 'af1', datos: { contacto: { telefono: '1' } } } });
  assert.equal(sinValidar.status, 400);
  const s = _db().renovacionesCredencial.find((x) => x.id === sol.data.solicitud.id);
  const ren = await pedir(ventas, '/api/credenciales/renovar', { json: { afiliadoId: 'af1', solicitudId: s.id, datos: { validado: true, medio: 'App del afiliado', contacto: s.contacto, salud: s.salud } } });
  assert.equal(ren.status, 200);
  assert.ok(_db().credenciales.every((c) => c.estado === 'activa' && c.version === 2));
  assert.equal(_db().renovacionesCredencial.find((x) => x.id === s.id).estado, 'aprobada');
  assert.equal(_db().afiliados[0].email, 'juan.nuevo@example.com');
  const vieja = await pedir(null, '/api/validacion/v1', { json: { qr: C.textoQR('AF-010231/00', enTelefono.paso, enTelefono.codigo) }, sinOrigen: true });
  assert.equal(vieja.status, 401);

  // Renovar claves (teléfono perdido): el QR de la versión anterior deja de servir
  const qrAntes = await pedir(ventas, `/api/credenciales/${titular.id}/qr`);
  await pedir(ventas, `/api/credenciales/${titular.id}/claves`, { json: {} });
  const vCambio = await pedir(audit, '/api/credenciales/validar', { json: { qr: qrAntes.data.texto, prestadorId: 'pr1' } });
  assert.equal(vCambio.data.valida, false);

  // Webhook de WhatsApp: verificación y estados firmados
  const ver = await pedir(null, '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verificar-123&hub.challenge=4242', { sinOrigen: true });
  assert.equal(ver.data, '4242');
  const aviso = _db().avisosCredencial.find((a) => a.canal === 'whatsapp');
  aviso.mensajeId = 'wamid.PRUEBA';
  const cuerpo = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.PRUEBA', status: 'delivered' }] } }] }] });
  const firma = `sha256=${crypto.createHmac('sha256', 'secreto-app').update(cuerpo).digest('hex')}`;
  assert.equal((await pedir(null, '/api/webhooks/whatsapp', { body: cuerpo, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=00' }, sinOrigen: true })).status, 401);
  assert.equal((await pedir(null, '/api/webhooks/whatsapp', { body: cuerpo, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': firma }, sinOrigen: true })).status, 200);
  assert.equal(_db().avisosCredencial.find((a) => a.id === aviso.id).estado, 'entregado');
});
