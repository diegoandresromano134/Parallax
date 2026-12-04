/* Pruebas de Ventas y Auditoría de Fichas: cotización por modalidad, enrutamiento
   condicional, lista negra (con el DNI dentro del CUIT), pre-dictamen, cadena de
   firmas (afiliado con evidencia, auditora y Médico Auditor) y, en el servidor, el
   circuito completo de un Génesis Híbrido hasta la aprobación con sus disparadores
   (padrón, credenciales, comisión y webhook firmado), más la No aprobada con su
   bloqueo permanente. Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const V = require('../js/core/ventas.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
/** CUIT válido para un DNI (calcula el dígito verificador). */
function cuit(pref, dni) {
  const base = `${pref}${String(dni).padStart(8, '0')}`;
  const s = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((a, p, i) => a + p * Number(base[i]), 0);
  let v = 11 - (s % 11);
  if (v === 11) v = 0;
  if (v === 10) v = 9;
  return `${base}${v}`;
}
const PRECIOS = [{ desde: 0, hasta: 17, precio: 60000 }, { desde: 18, hasta: 39, precio: 100000 }, { desde: 40, hasta: '', precio: 150000 }];
const planes = () => [{ id: 'pu', nombre: 'Plan Único PMO', modalidad: 'unico', precios: PRECIOS }, { id: 'ph', nombre: 'Génesis Híbrido', modalidad: 'hibrido', precios: PRECIOS }, { id: 'pd', nombre: 'Génesis Directo', modalidad: 'directo', precios: PRECIOS }];
const nac = (edad) => fechas.sumarDias(hoy, -Math.round(edad * 365.25 + 40));
function fichaBase(o = {}) {
  return Object.assign({
    id: 'f1', numero: 'FI-000001', modalidad: 'hibrido', planId: 'ph', estado: 'borrador',
    titular: { nombre: 'Laura', apellido: 'Fernández', dni: '30111222', cuit: cuit('27', '30111222'), nacimiento: nac(35), email: 'laura@example.com', celular: '11 4226-8639' },
    familiares: [{ id: 'fam1', nombre: 'Juan', apellido: 'Fernández', dni: '50123456', nacimiento: nac(8), vinculo: 'Hijo/a' }],
    laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 40000, obraSocialActual: 'OSDE' },
    ddjj: { completada: true, personas: { titular: { patologias: [] }, fam1: { patologias: [] } } }, documentos: []
  }, o);
}

/* ---------- Núcleo ---------- */
test('cotización: Único sin bolsillo, Híbrido paga la diferencia, Directo paga todo', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const h = V.cotizar(db, fichaBase(), hoy);
  assert.equal(h.precio, 160000, 'titular 35 años 100.000 + hijo 8 años 60.000');
  assert.equal(h.aportes, 80000, '40.000 por cápita × 2');
  assert.equal(h.bolsillo, 80000);
  assert.equal(V.cotizar(db, fichaBase({ modalidad: 'unico', planId: 'pu' }), hoy).bolsillo, 0);
  const d = V.cotizar(db, fichaBase({ modalidad: 'directo', planId: 'pd' }), hoy);
  assert.equal(d.aportes, 0);
  assert.equal(d.bolsillo, 160000);
});

test('enrutamiento condicional: Directo sin llamada ni traspaso; Único sin firma del afiliado; el médico siempre firma último', () => {
  const paso = (mod) => { const f = fichaBase({ modalidad: mod }); const r = []; f.estado = 'en_auditoria'; while (f.estado && f.estado !== 'aprobada') { f.estado = V.siguiente(f); r.push(f.estado); } return r; };
  assert.deepEqual(paso('directo'), ['firma_afiliado', 'firma_auditora', 'firma_medico', 'por_aprobar', 'aprobada']);
  assert.deepEqual(paso('hibrido'), ['auditoria_telefonica', 'firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar', 'aprobada']);
  assert.deepEqual(paso('unico'), ['auditoria_telefonica', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar', 'aprobada']);
  assert.deepEqual(V.fasesDe(fichaBase({ modalidad: 'directo' })).map((x) => x.id), ['carga', 'auditoria', 'firmas', 'aprobacion']);
  assert.deepEqual(V.requeridos(fichaBase({ modalidad: 'directo', familiares: [] })), ['dni', 'ddjj', 'consentimiento']);
  assert.ok(V.requeridos(fichaBase()).includes('codem') && V.requeridos(fichaBase()).includes('sabana'));
});

test('lista negra: CUIT y DNI de todo el grupo; un CUIT bloqueado también bloquea su DNI', () => {
  const db = modelo.baseVacia();
  const f = fichaBase();
  const entradas = V.entradasListaNegra(db, f, { motivo: 'DNI adulterado', por: { nombre: 'Auditora' }, nuevoId: (p) => `${p}_1` });
  assert.deepEqual(entradas.map((x) => `${x.tipo}:${x.valor}`).sort(), ['cuit:' + f.titular.cuit, 'dni:30111222', 'dni:50123456'].sort());
  db.listaNegra.push(...entradas);
  assert.equal(V.enListaNegra(db, V.identificadores({ titular: { dni: '50123456', cuit: cuit('20', '50123456') } })).length, 2, 'el hijo no puede ser titular de otra Ficha');
  db.listaNegra = [{ tipo: 'cuit', valor: cuit('20', '28999888') }];
  assert.equal(V.enListaNegra(db, V.identificadores({ titular: { dni: '28.999.888' } })).length, 1, 'el DNI que está adentro del CUIT bloqueado');
  assert.equal(V.enListaNegra(db, V.identificadores({ titular: { dni: '11111111' } })).length, 0);
});

test('pre-dictamen: aportes, DDJJ oculta, CUIT y derivación al Médico Auditor', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const f = fichaBase({ ddjj: { completada: true, personas: { titular: { patologias: ['Hipertensión'] } } } });
  const periodos = [1, 2, 3].map((k) => ({ periodo: fechas.sumarMeses(fechas.periodo(hoy), -k), aporte_os: 20000, contribucion_os: 15000 }));
  const p = V.preDictamen(db, f, { sabana: { periodos }, ddjj: { firmada: true, patologias: ['Hipertensión', 'Diabetes tipo 2'] }, dni: { dni: '30111222', apellido: 'FERNANDEZ' } });
  const cod = p.alertas.map((x) => x.codigo);
  assert.ok(p.alertas.find((x) => x.codigo === 'APORTES').texto.startsWith('La sábana no coincide con los aportes declarados'), 'promedio 35.000 / 2 cápitas = 17.500 contra 40.000');
  assert.ok(cod.includes('DDJJ_DIFERENCIA'), 'la DDJJ firmada dice diabetes y la Ficha no');
  assert.equal(p.semaforo, 'rojo');
  assert.equal(p.requiereMedico, true);
  assert.ok(!cod.includes('DNI_TITULAR'), 'el DNI coincide');
  const mal = V.preDictamen(db, fichaBase({ titular: Object.assign(fichaBase().titular, { cuit: cuit('27', '99999999') }) }), {});
  assert.ok(mal.alertas.some((x) => x.codigo === 'CUIT_DNI'));
});

test('cadena de firmas: orden obligatorio, encadenada y atada al documento', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const f = fichaBase({ estado: 'firma_afiliado' });
  db.fichas.push(f);
  assert.throws(() => V.eslabon(db, f, 'auditora'), /corresponde la firma de: el afiliado/);
  const firma = (e) => { const fr = Object.assign(e, { id: `ffi${e.orden}`, valor: crypto.createHash('sha256').update(e.texto).digest('hex') }); fr.hashEslabon = V.hashEslabon(fr); db.firmasFicha.push(fr); };
  firma(V.eslabon(db, f, 'afiliado', { evidencia: { ip: '1.2.3.4', codigo: { verificadoEn: 'x' } } }));
  firma(V.eslabon(db, f, 'auditora'));
  firma(V.eslabon(db, f, 'medico'));
  const ver = (fr) => fr.valor === crypto.createHash('sha256').update(fr.texto).digest('hex');
  assert.equal(V.verificarCadena(db, f, ver).valida, true);
  // Si cambia un dato de la Ficha, todas las firmas quedan invalidadas
  f.laboral.aportePerCapita = 45000;
  const v = V.verificarCadena(db, f, ver);
  assert.equal(v.valida, false);
  assert.ok(v.eslabones.every((x) => !x.documento));
  f.laboral.aportePerCapita = 40000;
  // Si alguien altera la evidencia o saca un eslabón, la cadena no cierra
  db.firmasFicha[0].evidencia.ip = '9.9.9.9';
  assert.equal(V.verificarCadena(db, f, ver).eslabones[0].evidencia, false);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-fichas-'));
const recibidos = [];
const receptor = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { recibidos.push({ headers: req.headers, cuerpo: b }); res.writeHead(200); res.end('ok'); }); });
const SECRETO_WH = 'secreto-webhooks-123';
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_WEBHOOKS_SECRETO: SECRETO_WH });
const mensajeria = require('../server/mensajeria.js');
let ultimoCodigo = null;
const emails = [];
mensajeria.enviarCodigo = async (x) => { ultimoCodigo = x.codigo; return { modo: 'consola' }; };
mensajeria.enviarEmail = async (para, m) => { emails.push({ para, asunto: m.asunto, texto: m.texto }); return { modo: 'smtp' }; };
let server, chat, credenciales, eventos, _db;
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign(opts.sinOrigen ? {} : { Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body !== undefined ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, tipo, data: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
const subir = (cookie, id, tipo, buf, mime = 'application/pdf') => pedir(cookie, `/api/fichas/${id}/documentos?tipo=${tipo}&nombre=${tipo}.${mime.split('/')[1]}`, { method: 'POST', body: buf, headers: { 'Content-Type': mime } });
const pdf = (s) => Buffer.from(`%PDF-1.4 ${s}`);

test('servidor: Génesis Híbrido de punta a punta, No aprobada con lista negra y Directo sin llamada', async (t) => {
  await new Promise((r) => receptor.listen(0, '127.0.0.1', r));
  process.env.SALUD_WEBHOOKS_URLS = `http://127.0.0.1:${receptor.address().port}/care`;
  ({ server, chat, credenciales, eventos, _db } = require('../server/server.js'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { chat.cerrar(); credenciales.cerrar(); eventos.cerrar(); server.closeAllConnections(); server.close(); receptor.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol, nombre, turno] of [['bro1', 'broker', 'Broker Uno'], ['bro2', 'broker', 'Broker Dos'], ['aud1', 'auditor', 'Auditora Mañana', 'manana'], ['aud2', 'auditor', 'Auditora Tarde', 'tarde'], ['med1', 'medico', 'Dra. Médica Auditora'], ['com1', 'comercial', 'Comercial']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, turno, email: `${u}@example.com` } })).status, 200, u);
  }
  const bro1 = await ingresar('bro1', 'clave-bro1-12345');
  const bro2 = await ingresar('bro2', 'clave-bro2-12345');
  const aud = await ingresar('aud1', 'clave-aud1-12345');
  const med = await ingresar('med1', 'clave-med1-12345');
  const com = await ingresar('com1', 'clave-com1-12345');
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: planes().map((rec) => ({ op: 'insert', col: 'planes', rec })) } })).status, 200);

  // 1. El broker carga la Ficha y la documentación
  const base = fichaBase();
  base.ddjj.personas.titular.patologias = ['Hipertensión'];
  const c = await pedir(bro1, '/api/fichas', { json: base });
  assert.equal(c.status, 201);
  const id = c.data.ficha.id;
  assert.equal(c.data.ficha.numero, 'FI-000001');
  assert.equal((await pedir(com, '/api/fichas', { json: base })).status, 403, 'Comercial ve el embudo pero no carga Fichas');
  assert.equal((await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} })).data.error.startsWith('Falta subir'), true, 'sin documentos no se envía');
  for (const tipo of ['dni', 'ddjj', 'dni_familiar', 'partida', 'codem', 'sabana', 'cdil']) assert.equal((await subir(bro1, id, tipo, pdf(tipo))).status, 201, tipo);
  assert.equal((await subir(bro1, id, 'consentimiento', pdf('no es audio'))).status, 400, 'el consentimiento es audio o video');
  const video = crypto.randomBytes(3 * 1024 * 1024);
  const sv = await subir(bro1, id, 'consentimiento', video, 'video/mp4');
  assert.equal(sv.status, 201);
  assert.equal(sv.data.documento.sha256, crypto.createHash('sha256').update(video).digest('hex'), 'archivo pesado por streaming con su hash');
  assert.equal((await subir(bro1, id, 'grabacion_auditoria', video, 'video/mp4')).status, 403, 'la grabación de auditoría no la sube el broker');
  assert.equal((await pedir(bro2, `/api/fichas/${id}`)).status, 404, 'otro broker no la ve');

  // 2. Enviar: queda bloqueada para el broker y asignada a una auditora del turno
  const env = await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} });
  assert.equal(env.status, 200, JSON.stringify(env.data));
  assert.equal(env.data.ficha.estado, 'enviada');
  assert.equal(env.data.ficha.preDictamen, undefined, 'el broker no ve el pre-dictamen');
  assert.ok(_db().fichas[0].asignadaA, 'asignada por turno');
  assert.equal((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: base })).status, 409, 'enviada: no se edita');
  const vistaBroker = (await pedir(bro1, '/api/datos')).data;
  assert.equal(vistaBroker.fichas.length, 1);
  assert.equal(vistaBroker.listaNegra.length, 0);
  assert.equal((await pedir(bro2, '/api/datos')).data.fichas.length, 0);

  // 3. Fase 1: la DDJJ tiene patologías → Médico Auditor; después se aprueba
  assert.ok(_db().fichas[0].preDictamen.requiereMedico);
  assert.equal((await pedir(aud, `/api/fichas/${id}/tomar`, { json: {} })).status, 200);
  assert.match((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'aprobar' } })).data.error, /dictamen del Médico Auditor/);
  assert.equal((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'medico' } })).data.ficha.estado, 'auditoria_medica');
  assert.equal((await pedir(aud, `/api/fichas/${id}/dictamen-medico`, { json: { resultado: 'apto' } })).status, 403);
  assert.match((await pedir(med, `/api/fichas/${id}/dictamen-medico`, { json: { resultado: 'rechazado' } })).data.error, /Ley 26.682/);
  assert.equal((await pedir(med, `/api/fichas/${id}/dictamen-medico`, { json: { resultado: 'apto_preexistencias', notas: 'HTA controlada' } })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'aprobar' } })).data.ficha.estado, 'auditoria_telefonica');

  // 4. Fase 2: auditoría telefónica con grabación y guion completo
  const g = await subir(aud, id, 'grabacion_auditoria', crypto.randomBytes(200000), 'audio/mpeg');
  assert.equal(g.status, 201);
  const guion = { identidad: true, plan: true, precio: true, ddjj: true, traspaso: true, grabacion: true };
  assert.match((await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { grabacionId: g.data.documento.id, resultado: 'conforme', checklist: Object.assign({}, guion, { precio: false }) } })).data.error, /todos los puntos/);
  assert.equal((await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { grabacionId: g.data.documento.id, medio: 'videollamada', resultado: 'conforme', checklist: guion } })).data.ficha.estado, 'firma_afiliado');

  // 5. Fase 3a: firma del afiliado (enlace, PDF, código y trazo)
  const ef = await pedir(aud, `/api/fichas/${id}/enviar-firma`, { json: {} });
  assert.equal(ef.status, 200);
  assert.deepEqual(ef.data.canales, ['email']);
  const token = ef.data.link.split('#')[1];
  assert.match(emails.at(-1).texto, /firma\.html#/);
  const info = await pedir(null, `/api/firma-afiliado/${token}`, { sinOrigen: true });
  assert.equal(info.data.numero, 'FI-000001');
  assert.equal(info.data.documentos.length, 2);
  const pdfC = await pedir(null, `/api/firma-afiliado/${token}/pdf/${info.data.documentos[0].id}`, { sinOrigen: true });
  assert.equal(pdfC.tipo, 'application/pdf');
  assert.equal(pdfC.data.slice(0, 5).toString(), '%PDF-');
  assert.equal(crypto.createHash('sha256').update(pdfC.data).digest('hex'), info.data.documentos[0].sha256, 'el PDF que ve es el que se firma');
  assert.equal((await pedir(null, `/api/firma-afiliado/${token}/codigo`, { method: 'POST', json: {}, sinOrigen: true })).status, 200);
  const trazo = { ancho: 300, alto: 120, puntos: Array.from({ length: 40 }, (_, i) => [10 + i * 5, 60 + Math.sin(i / 3) * 20, i * 25, 0.4 + (i % 5) / 10]) };
  const disp = { plataforma: 'iPhone', pantalla: '390x844', idioma: 'es-AR', zona: 'America/Argentina/Buenos_Aires', tactil: true };
  assert.equal((await pedir(null, `/api/firma-afiliado/${token}/firmar`, { json: { codigo: '000000', acepto: true, trazo, dispositivo: disp }, sinOrigen: true })).status, 400);
  const fa = await pedir(null, `/api/firma-afiliado/${token}/firmar`, { json: { codigo: ultimoCodigo, acepto: true, trazo, dispositivo: disp }, sinOrigen: true, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' } });
  assert.equal(fa.status, 200, JSON.stringify(fa.data));
  assert.equal((await pedir(null, `/api/firma-afiliado/${token}`, { sinOrigen: true })).status, 410, 'el enlace se usa una sola vez');
  const vistaB = (await pedir(bro1, `/api/fichas/${id}`)).data.ficha;
  assert.equal(vistaB.documentos.some((d) => /^evidencia/.test(d.tipo) || d.tipo === 'grabacion_auditoria'), false, 'el broker no ve la evidencia de la firma ni la grabación');
  assert.equal((await pedir(aud, `/api/fichas/${id}`)).data.ficha.documentos.some((d) => d.tipo === 'evidencia_trazo'), true);
  const fr0 = _db().firmasFicha[0];
  assert.equal(fr0.evidencia.dispositivo.plataforma, 'iPhone');
  assert.equal(fr0.evidencia.biometria.puntos, 40);
  assert.ok(fr0.evidencia.ip);
  assert.equal(_db().fichas[0].estado, 'firma_auditora');

  // 6. Fase 3b y 3c: auditora y Médico Auditor con su clave (Ed25519 + PIN)
  assert.equal((await pedir(med, `/api/fichas/${id}/firmar`, { json: { pin: '123456' } })).status, 403, 'no le toca al médico todavía');
  assert.equal((await pedir(aud, '/api/firmas/clave', { json: { pin: '246810' } })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '000000' } })).status, 400, 'PIN incorrecto');
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, '/api/firmas/clave', { json: { pin: '135790', matricula: 'MN 99.999' } })).status, 200);
  assert.equal((await pedir(med, `/api/fichas/${id}/firmar`, { json: { pin: '135790' } })).data.ficha.estado, 'traspaso');
  const ver = await pedir(aud, `/api/fichas/${id}/verificar`);
  assert.equal(ver.data.valida, true);
  assert.deepEqual(ver.data.eslabones.map((x) => x.etapa), ['afiliado', 'auditora', 'medico']);
  assert.ok(ver.data.eslabones.every((x) => x.firma === true));

  // 7. Fase 4: traspaso con QR verificable
  const tq = await pedir(aud, `/api/fichas/${id}/traspaso`, { json: { accion: 'generar' } });
  assert.equal(tq.status, 200);
  const qr = new URL(tq.data.traspaso.qr);
  const pv = await fetch(`${BASE}${qr.pathname}${qr.search}`);
  assert.equal(pv.status, 200);
  assert.match(await pv.text(), /Ficha válida/);
  assert.match(await (await fetch(`${BASE}${qr.pathname}?c=000000000000`)).text(), /No se pudo verificar/);
  assert.match((await pedir(aud, `/api/fichas/${id}/traspaso`, { json: { accion: 'aprobado' } })).data.error, /número de trámite/);
  await pedir(aud, `/api/fichas/${id}/traspaso`, { json: { accion: 'presentado', numeroTramite: 'SSS-2026-0001' } });
  assert.equal((await pedir(aud, `/api/fichas/${id}/traspaso`, { json: { accion: 'aprobado', fechaEfectiva: hoy } })).data.ficha.estado, 'por_aprobar');

  // 8. Si alguien toca los datos firmados, no se puede aprobar
  const f0 = _db().fichas[0];
  f0.laboral.aportePerCapita = 99999;
  assert.match((await pedir(aud, `/api/fichas/${id}/aprobar`, { json: {} })).data.error, /cadena de firmas no es válida/);
  f0.laboral.aportePerCapita = 40000;

  // 9. Fase 5: aprobación → padrón, credenciales, comisión y webhook firmado
  const ap = await pedir(aud, `/api/fichas/${id}/aprobar`, { json: {} });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.deepEqual(ap.data.evento.entregas.filter((x) => x.destino.startsWith('interno:')).map((x) => `${x.destino}:${x.estado}`), ['interno:padron:ok', 'interno:credenciales:ok', 'interno:contable:ok']);
  const afi = _db().afiliados.find((a) => a.fichaId === id);
  assert.ok(afi && afi.estado === 'activo' && afi.integrantes.length === 1 && afi.modalidad === 'hibrido');
  assert.ok(_db().credenciales.filter((x) => x.afiliadoId === afi.id).length >= 2, 'credenciales del titular y del hijo');
  const com1 = _db().comisiones.find((x) => x.fichaId === id);
  assert.equal(com1.monto, 8000 * 2 + 0.8 * 80000, 'Híbrido: $ 8.000 por cápita + 80 % de la primera cuota de bolsillo');
  for (let i = 0; i < 40 && !recibidos.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(recibidos.length, 1, 'webhook externo entregado');
  const wh = recibidos[0];
  assert.equal(wh.headers['x-care-evento'], 'ficha.aprobada');
  const [, t0, v1] = wh.headers['x-care-firma'].match(/t=(\d+),v1=([0-9a-f]+)/);
  assert.equal(crypto.createHmac('sha256', SECRETO_WH).update(`${t0}.${wh.cuerpo}`).digest('hex'), v1, 'firma HMAC verificable por el receptor');
  assert.equal(JSON.parse(wh.cuerpo).datos.numero, 'FI-000001');
  // Idempotencia: reintentar no duplica el alta ni la comisión
  await pedir(admin, `/api/eventos/${ap.data.evento.id}/reintentar`, { json: {} });
  assert.equal(_db().afiliados.filter((a) => a.fichaId === id).length, 1);
  assert.equal(_db().comisiones.filter((x) => x.fichaId === id).length, 1);

  // 10. No aprobada: el CUIT y los DNI del grupo pasan a la lista negra, para siempre
  const otra = fichaBase({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Pedro', apellido: 'Falso', dni: '28999888', cuit: cuit('20', '28999888'), nacimiento: nac(40), email: 'p@example.com' }, familiares: [{ id: 'fam1', nombre: 'Ana', apellido: 'Falso', dni: '41222333', nacimiento: nac(38), vinculo: 'Cónyuge' }], laboral: {} });
  const id2 = (await pedir(bro2, '/api/fichas', { json: otra })).data.ficha.id;
  for (const tipo of ['dni', 'ddjj', 'dni_familiar', 'partida']) await subir(bro2, id2, tipo, pdf(tipo));
  await subir(bro2, id2, 'consentimiento', crypto.randomBytes(1000), 'audio/mpeg');
  assert.equal((await pedir(bro2, `/api/fichas/${id2}/enviar`, { json: {} })).status, 200);
  assert.match((await pedir(aud, `/api/fichas/${id2}/no-aprobar`, { json: { motivo: 'DNI adulterado y firma distinta', confirmar: 'no' } })).data.error, /NO APROBAR/);
  const na = await pedir(aud, `/api/fichas/${id2}/no-aprobar`, { json: { motivo: 'DNI adulterado y firma distinta', confirmar: 'NO APROBAR' } });
  assert.equal(na.status, 200);
  assert.deepEqual(_db().listaNegra.map((x) => `${x.tipo}:${x.valor}`).sort(), [`cuit:${cuit('20', '28999888')}`, 'dni:28999888', 'dni:41222333'].sort());
  // Cualquier intento futuro con esos datos (aunque sea otra persona del grupo, o con otro broker) se bloquea
  const reintento = fichaBase({ titular: { nombre: 'Ana', apellido: 'Falso', dni: '41222333', cuit: cuit('27', '41222333'), nacimiento: nac(38) }, familiares: [] });
  assert.equal((await pedir(bro1, '/api/fichas', { json: reintento })).status, 403);
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { cuit: cuit('23', '28999888') } })).data.bloqueado, true, 'el DNI dentro de otro CUIT');
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { dni: '12345678' } })).data.bloqueado, false);
  assert.equal((await pedir(bro2, '/api/datos')).data.fichas[0].estado, 'no_aprobada');
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'remove', col: 'listaNegra', id: _db().listaNegra[0].id }] } })).status === 200, false, 'nadie borra la lista negra por la API');

  // 11. Génesis Directo: de la auditoría documental pasa directo a firmas (sin llamada) y sin traspaso
  const dir = fichaBase({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Sol', apellido: 'Paz', dni: '35111999', cuit: cuit('27', '35111999'), nacimiento: nac(30), email: 's@example.com' }, familiares: [], laboral: {} });
  const id3 = (await pedir(bro1, '/api/fichas', { json: dir })).data.ficha.id;
  for (const tipo of ['dni', 'ddjj']) await subir(bro1, id3, tipo, pdf(tipo));
  await subir(bro1, id3, 'consentimiento', crypto.randomBytes(1000), 'audio/mpeg');
  await pedir(bro1, `/api/fichas/${id3}/enviar`, { json: {} });
  assert.equal((await pedir(aud, `/api/fichas/${id3}/fase1`, { json: { resultado: 'aprobar' } })).data.ficha.estado, 'firma_afiliado');
});
