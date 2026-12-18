/* Pruebas del Módulo Comercial (Fichas): cotización por unidad y plan, enrutamiento
   condicional de los estados 1 a 4, motivos estandarizados, override gerencial,
   SLA, aviso condicional de la Clave Fiscal, lista negra, pre-dictamen, cadena de
   firmas y, en el servidor, el circuito completo con aislamiento entre brokers,
   Clave Fiscal cifrada (AES-256-GCM), legajo inmutable, QR de ARCA, bot de avisos
   en el chat privado del broker, cierre con sus disparadores (padrón, credenciales,
   comisiones y webhook firmado) y la Rechazada con su bloqueo permanente.
   Ejecutar desde salud:  npm test */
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
  assert.deepEqual(paso('pmo'), paso('hibrido'), 'Celsius y MIC (PMO): llamada, Contrato PMO y DDJJ, y QR de ARCA');
  assert.deepEqual(V.fasesDe(fichaBase({ modalidad: 'directo' })).map((x) => x.id), ['carga', 'ingreso', 'enrutamiento', 'medica', 'cierre']);
  assert.deepEqual(V.requeridos(fichaBase({ modalidad: 'directo', familiares: [] })), ['dni_frente', 'dni_dorso', 'consentimiento']);
  assert.ok(['codem', 'sabana', 'cdil', 'cert_negativa', 'partida'].every((x) => V.requeridos(fichaBase()).includes(x)));
  // Contratos por unidad y plan: el Plan Único no lleva contrato comercial
  const db = modelo.baseVacia();
  assert.equal(V.plantillaContrato(fichaBase({ modalidad: 'unico' }), db), null);
  assert.match(V.plantillaContrato(fichaBase({ unidad: 'celsius', modalidad: 'pmo' }), db).titulo, /PMO/);
  assert.match(V.plantillaContrato(fichaBase({ unidad: 'care', modalidad: 'directo' }), db).registro, /RENEM/);
  assert.equal(V.usaArca(fichaBase({ modalidad: 'directo' })), false, 'el Directo salta el QR de ARCA');
});

test('motivos estandarizados, aviso del bot y override gerencial', () => {
  const db = modelo.baseVacia();
  const f = fichaBase({ estado: 'en_auditoria', broker: { id: 'b1', nombre: 'Broker' } });
  const yo = { id: 'u1', nombre: 'Auditora', rol: 'auditor' };
  assert.throws(() => V.observar(db, f, yo, { motivoId: 'texto libre' }), /Elegí un motivo de la lista/);
  const a = V.observar(db, f, yo, { motivoId: 'obs-sabana' });
  assert.equal(a.brokerId, 'b1');
  assert.equal(a.texto, `Afiliado: Laura Fernández\nCUIT: ${V.formatoCuit(f.titular.cuit)}\nNuevo Estado: 🟡 Observada\nMotivo / Detalle: Sábana de aportes incompleta o con meses sin aportes · ${V.AVISO_SIN_COMENTARIO}`);
  assert.deepEqual(f.transiciones.map((x) => [x.de, x.a, x.por.nombre]), [['en_auditoria', 'observada', 'Auditora']], 'registro de auditoría: quién, cuándo y de qué a qué');
  V.reenviar(f, { id: 'b1', nombre: 'Broker', rol: 'broker' });
  assert.equal(f.estado, 'en_auditoria');
  const sinMotivo = V.transicion(f, 'auditoria_telefonica', yo);
  assert.equal(sinMotivo.texto.split('\n').length, 3, 'sin «Motivo / Detalle» si no es Observada ni Rechazada');
  const r = V.rechazar(db, f, yo, { motivoId: 'rec-adulterada', comentario: 'El DNI tiene la foto cambiada', nuevoId: (p) => `${p}_1` });
  assert.match(r.aviso.texto, /Nuevo Estado: 🔴 Rechazada\nMotivo \/ Detalle: Documentación adulterada o apócrifa · El DNI tiene la foto cambiada$/);
  assert.equal(r.entradas.length, 3, 'CUIT del titular y DNI de todos');
  assert.throws(() => V.rechazar(db, fichaBase({ estado: 'en_auditoria' }), yo, { motivoId: 'obs-doc' }), /Elegí un motivo de la lista/, 'un motivo de observación no sirve para rechazar');
  // Override: solo el Administrador Principal, en la etapa del Médico Auditor; «caso simple» no si hay preexistencias
  const g = fichaBase({ estado: 'firma_medico' });
  assert.throws(() => V.validarOverride(g, yo, { motivoId: 'fuera_horario' }), /solo el Administrador Principal/);
  assert.throws(() => V.validarOverride(fichaBase({ estado: 'firma_auditora' }), { rol: 'admin' }, { motivoId: 'fuera_horario' }), /Médico Auditor/);
  assert.equal(V.validarOverride(g, { rol: 'admin' }, { motivoId: 'caso_simple' }).id, 'caso_simple');
  g.ddjj = { completada: true, personas: { titular: { respuestas: { cardio: { si: true, detalle: 'Hipertensión' } } } } };
  assert.throws(() => V.validarOverride(g, { rol: 'admin' }, { motivoId: 'caso_simple' }), /preexistencias/);
});

test('SLA, Clave Fiscal y DNI: demoras, aviso condicional y cruce con lo tipeado', () => {
  const db = modelo.baseVacia();
  const f = fichaBase({ estado: 'en_auditoria', estadoDesde: new Date(Date.now() - 30 * 3600e3).toISOString() });
  db.fichas.push(f, fichaBase({ id: 'f2', estado: 'en_auditoria', estadoDesde: new Date().toISOString() }));
  const s = V.sla(f, { db });
  assert.equal(s.vencida, true);
  assert.equal(s.horas, 24);
  assert.deepEqual(V.demoradas(db).map((x) => x.id), ['f1']);
  assert.equal(V.mensajeQrArca(fichaBase({ arca: { autogestion: false } })).conAvisoClave, true);
  const auto = V.mensajeQrArca(fichaBase({ arca: { autogestion: true } }));
  assert.equal(auto.conAvisoClave, false);
  assert.ok(!/Clave Fiscal/.test(auto.texto), 'con autogestión no se avisa el cambio de clave');
  assert.ok(V.validarClaveArca('corta'));
  assert.ok(!V.validarClaveArca('ClaveFiscal2026'));
  const c = V.cruceDni(fichaBase(), { dni: '30.111.222', apellido: 'FERNANDEZ', nombre: 'LAURA', nacimiento: '01/01/1970' }, {}, hoy);
  assert.equal(c.estado, 'discrepancias');
  assert.equal(c.items.find((x) => x.campo === 'nacimiento').estado, 'difiere');
  assert.equal(c.items.find((x) => x.campo === 'dni').estado, 'ok');
  assert.ok(V.validarEnvio(db, fichaBase({ titular: Object.assign(fichaBase().titular, { edad: 50 }) }), hoy).some((x) => /no coincide con su fecha de nacimiento/.test(x)));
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
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1', SALUD_ADMIN_NOMBRE: 'Diego Andrés Romano', SALUD_WEBHOOKS_SECRETO: SECRETO_WH });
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

/** Respuestas Sí/No de la DDJJ: todo «No» salvo lo indicado ({ id: detalle }). */
const respuestas = (si = {}) => Object.fromEntries(V.PREGUNTAS_DDJJ.map((q) => [q.id, si[q.id] ? { si: true, detalle: si[q.id] } : { si: false }]));
/** Ficha tal como la carga el broker en el portal (titular, familia con edad, DDJJ Sí/No, ARCA). */
function fichaCarga(o = {}) {
  const titular = Object.assign({ nombre: 'Laura', apellido: 'Fernández', dni: '30111222', cuit: cuit('27', '30111222'), nacimiento: nac(35), edad: 35, nacionalidad: 'Argentina', email: 'laura@example.com', celular: '11 4226-8639' }, o.titular || {});
  const familiares = o.familiares || [{ id: 'fam1', nombre: 'Juan', apellido: 'Fernández', dni: '50123456', nacimiento: nac(8), edad: 8, vinculo: 'Hijo/a' }];
  const personas = { titular: { respuestas: respuestas(o.siTitular || {}) } };
  familiares.forEach((x) => { personas[x.id] = { respuestas: respuestas() }; });
  const base = { unidad: 'care', modalidad: 'hibrido', planId: 'ph', laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 40000, obraSocialActual: 'OSDE' }, arca: { autogestion: false, clave: 'ClaveFiscal2026' } };
  const r = Object.assign(base, o, { titular, familiares, ddjj: { completada: true, personas } });
  delete r.siTitular;
  return r;
}
const chatNucleo = require('../js/core/chat.js');

test('servidor: Híbrido de punta a punta con override, Directo con el Médico Auditor, Rechazada con lista negra y bot en el chat del broker', async (t) => {
  await new Promise((r) => receptor.listen(0, '127.0.0.1', r));
  process.env.SALUD_WEBHOOKS_URLS = `http://127.0.0.1:${receptor.address().port}/care`;
  ({ server, chat, credenciales, eventos, _db } = require('../server/server.js'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { chat.cerrar(); credenciales.cerrar(); eventos.cerrar(); server.closeAllConnections(); server.close(); receptor.close(); fs.rmSync(DATA, { recursive: true, force: true }); });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const ids = {};
  for (const [u, rol, nombre, turno] of [['bro1', 'broker', 'Broker Uno'], ['bro2', 'broker', 'Broker Dos'], ['aud1', 'auditor', 'Auditora Mañana', 'manana'], ['aud2', 'auditor', 'Auditora Tarde', 'tarde'], ['med1', 'medico', 'Dra. Médica Auditora'], ['com1', 'comercial', 'Comercial']]) {
    const r = await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, turno, email: `${u}@example.com` } });
    assert.equal(r.status, 200, u);
    ids[u] = r.data.usuario.id;
  }
  const bro1 = await ingresar('bro1', 'clave-bro1-12345');
  const bro2 = await ingresar('bro2', 'clave-bro2-12345');
  const aud = await ingresar('aud1', 'clave-aud1-12345');
  const med = await ingresar('med1', 'clave-med1-12345');
  const com = await ingresar('com1', 'clave-com1-12345');
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: planes().map((rec) => ({ op: 'insert', col: 'planes', rec: Object.assign({ unidad: 'care' }, rec) })) } })).status, 200);
  /** Avisos del bot que el broker ve en su canal privado. */
  const avisos = async (cookie, brokerId) => (await pedir(cookie, `/api/chat/conversaciones/${chatNucleo.idCanalBroker(brokerId)}/mensajes?limite=200`)).data.mensajes.filter((m) => m.tipo === 'bot');
  const docs = async (cookie, id, tipos) => { for (const tipo of tipos) assert.equal((await subir(cookie, id, tipo, pdf(tipo))).status, 201, tipo); };

  // 1. El broker carga la Ficha: Clave Fiscal cifrada, edad contra nacimiento y documentación obligatoria
  const c = await pedir(bro1, '/api/fichas', { json: fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { edad: 40 } }) });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const id = c.data.ficha.id;
  assert.equal(c.data.ficha.numero, 'FI-000001');
  assert.deepEqual(c.data.ficha.arca, { autogestion: false, tieneClave: true }, 'el broker sabe que la clave está cargada, nunca la ve');
  const interna = _db().fichas[0];
  assert.equal(typeof interna.arca.clave, 'object');
  assert.equal(interna.arca.clave.alg, 'AES-256-GCM');
  assert.ok(!JSON.stringify(_db()).includes('ClaveFiscal2026'), 'la clave no queda en texto plano en la base');
  assert.equal((await pedir(com, '/api/datos')).data.fichas[0].arca.clave, undefined, 'ni Comercial la recibe en sus datos');
  assert.equal((await pedir(com, '/api/fichas', { json: fichaCarga() })).status, 403, 'Comercial ve el embudo pero no carga Fichas');
  const sinDocs = await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} });
  assert.match(sinDocs.data.error, /edad del titular \(40\) no coincide/);
  assert.ok(sinDocs.data.problemas.includes('Falta subir: Certificación negativa.'));
  assert.equal((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, arca: { autogestion: false, clave: '' } }) })).status, 200);
  assert.ok(_db().fichas[0].arca.tieneClave, 'una clave vacía conserva la anterior');
  await docs(bro1, id, ['dni_frente', 'dni_dorso', 'dni_familiar', 'partida', 'codem', 'sabana', 'cdil', 'cert_negativa']);
  assert.equal((await subir(bro1, id, 'consentimiento', pdf('no es audio'))).status, 400, 'el respaldo es audio o video');
  const video = crypto.randomBytes(3 * 1024 * 1024);
  const sv = await subir(bro1, id, 'consentimiento', video, 'video/mp4');
  assert.equal(sv.status, 201);
  assert.equal(sv.data.documento.sha256, crypto.createHash('sha256').update(video).digest('hex'), 'archivo pesado por streaming con su hash');
  assert.equal((await subir(bro1, id, 'grabacion_auditoria', video, 'video/mp4')).status, 403, 'la grabación de auditoría no la sube el broker');
  assert.equal((await subir(bro1, id, 'qr_arca', pdf('qr'))).status, 403, 'el QR de ARCA tampoco');
  assert.equal((await pedir(bro2, `/api/fichas/${id}`)).status, 404, 'otro broker no la ve');

  // 2. Ingresada: bloqueada para el broker, asignada por turno, y el bot le avisa en su canal privado
  const env = await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} });
  assert.equal(env.status, 200, JSON.stringify(env.data));
  assert.equal(env.data.ficha.estado, 'enviada');
  assert.equal(env.data.ficha.preDictamen, undefined, 'el broker no ve el pre-dictamen');
  assert.ok(_db().fichas[0].asignadaA, 'asignada por turno');
  assert.equal((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga() })).status, 409, 'enviada: no se edita');
  const vistaBroker = (await pedir(bro1, '/api/datos')).data;
  assert.equal(vistaBroker.fichas.length, 1);
  assert.equal(vistaBroker.listaNegra.length, 0);
  assert.equal(vistaBroker.motivosFicha.length, 0, 'el catálogo de motivos es interno');
  assert.equal((await pedir(bro2, '/api/datos')).data.fichas.length, 0);
  let av = await avisos(bro1, ids.bro1);
  assert.equal(av.length, 1);
  assert.equal(av[0].autor, chatNucleo.BOT.id);
  assert.equal(av[0].texto, `Afiliado: Laura Fernández\nCUIT: ${V.formatoCuit(cuit('27', '30111222'))}\nNuevo Estado: 🔵 Ingresada`);
  assert.equal(av[0].ficha.estado.color, 'azul');
  assert.equal((await pedir(bro2, `/api/chat/conversaciones/${chatNucleo.idCanalBroker(ids.bro1)}/mensajes`)).status, 404, 'el canal de un broker no lo ve otro broker');
  assert.equal((await avisos(com, ids.bro1)).length, 1, 'Comercial ve el chat de cada broker');

  // 3. Estado 1: motivos estandarizados (el catálogo lo edita solo el Administrador Principal)
  assert.equal((await pedir(aud, `/api/fichas/${id}/tomar`, { json: {} })).data.ficha.estado, 'en_auditoria');
  assert.equal((await pedir(com, '/api/fichas/motivos', { json: { tipo: 'observada', texto: 'Otro motivo' } })).status, 403);
  assert.equal((await pedir(bro1, '/api/fichas/motivos')).status, 403);
  const nm = await pedir(admin, '/api/fichas/motivos', { json: { tipo: 'observada', texto: 'Falta el recibo de sueldo' } });
  assert.equal(nm.status, 201);
  assert.equal((await pedir(aud, '/api/fichas/motivos')).data.motivos.filter((x) => x.tipo === 'observada').length, 11);
  assert.equal((await pedir(admin, `/api/fichas/motivos/${nm.data.motivo.id}`, { method: 'DELETE' })).status, 405, 'los motivos no se borran, se desactivan');
  assert.match((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'observar', motivo: 'Escribo cualquier cosa' } })).data.error, /Elegí un motivo de la lista/);
  assert.equal((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'observar', motivoId: nm.data.motivo.id } })).data.ficha.estado, 'observada');
  const obs = (await pedir(bro1, `/api/fichas/${id}`)).data.ficha;
  assert.deepEqual(Object.keys(obs.observacion).sort(), ['comentario', 'en', 'motivo', 'motivoId'], 'el broker ve el motivo, no quién observó');
  av = await avisos(bro1, ids.bro1);
  assert.equal(av.at(-1).texto.split('\n').at(-1), `Motivo / Detalle: Falta el recibo de sueldo · ${V.AVISO_SIN_COMENTARIO}`);
  assert.equal((await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} })).data.ficha.estado, 'en_auditoria', 'reenviada: vuelve al paso en que estaba');
  assert.equal((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'aprobar' } })).data.ficha.estado, 'auditoria_telefonica', 'Híbrido: lleva auditoría telefónica');

  // 4. Estado 2: auditoría telefónica con la grabación, que queda en el legajo para siempre
  const g = await subir(aud, id, 'grabacion_auditoria', crypto.randomBytes(200000), 'audio/mpeg');
  assert.equal(g.status, 201);
  const guion = { identidad: true, plan: true, precio: true, ddjj: true, traspaso: true, grabacion: true };
  assert.match((await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { grabacionId: g.data.documento.id, resultado: 'conforme', checklist: Object.assign({}, guion, { precio: false }) } })).data.error, /todos los puntos/);
  assert.equal((await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { grabacionId: g.data.documento.id, medio: 'videollamada', resultado: 'conforme', checklist: guion } })).data.ficha.estado, 'firma_afiliado');
  assert.equal((await pedir(admin, `/api/fichas/${id}/documentos/${g.data.documento.id}`, { method: 'DELETE' })).status, 403, 'nadie borra la grabación, ni Dirección');

  // 5. Contrato + DDJJ al afiliado: Sí/No por integrante, «Otras declaraciones» obligatoria, aclaración y hash con IP y dispositivo
  const ef = await pedir(aud, `/api/fichas/${id}/enviar-firma`, { json: {} });
  assert.equal(ef.status, 200);
  assert.deepEqual(ef.data.canales, ['email']);
  const token = ef.data.link.split('#')[1];
  assert.match(emails.at(-1).texto, /firma\.html#/);
  assert.equal((await pedir(admin, `/api/fichas/${id}/documentos/${ef.data.documentos[0].id}`, { method: 'DELETE' })).status, 403, 'el contrato no se borra');
  const info = await pedir(null, `/api/firma-afiliado/${token}`, { sinOrigen: true });
  assert.equal(info.data.numero, 'FI-000001');
  assert.equal(info.data.documentos.length, 2);
  assert.match(info.data.contrato.titulo, /Génesis Híbrido/);
  assert.deepEqual(info.data.ddjj.personas.map((x) => `${x.nombre} · ${x.dni}`), ['Laura Fernández · 30111222', 'Juan Fernández · 50123456'], 'pre-completada con todo el grupo');
  assert.equal(info.data.ddjj.preguntas.length, V.PREGUNTAS_DDJJ.length);
  assert.ok(info.data.fecha);
  const pdfC = await pedir(null, `/api/firma-afiliado/${token}/pdf/${info.data.documentos[0].id}`, { sinOrigen: true });
  assert.equal(pdfC.tipo, 'application/pdf');
  assert.equal(crypto.createHash('sha256').update(pdfC.data).digest('hex'), info.data.documentos[0].sha256, 'el PDF que ve es el que se firma');
  assert.equal((await pedir(null, `/api/firma-afiliado/${token}/codigo`, { method: 'POST', json: {}, sinOrigen: true })).status, 200);
  const trazo = { ancho: 300, alto: 120, puntos: Array.from({ length: 40 }, (_, i) => [10 + i * 5, 60 + Math.sin(i / 3) * 20, i * 25, 0.4 + (i % 5) / 10]) };
  const disp = { plataforma: 'iPhone', pantalla: '390x844', idioma: 'es-AR', zona: 'America/Argentina/Buenos_Aires', tactil: true };
  const ddjjAfiliado = { personas: { titular: { respuestas: respuestas({ cardio: 'Hipertensión controlada' }) }, fam1: { respuestas: respuestas() } }, observaciones: '' };
  const firmar = (extra) => pedir(null, `/api/firma-afiliado/${token}/firmar`, { json: Object.assign({ codigo: ultimoCodigo, acepto: true, trazo, dispositivo: disp, ddjj: ddjjAfiliado, aclaracion: 'Laura Fernández' }, extra), sinOrigen: true, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' } });
  assert.match((await firmar({ aclaracion: '' })).data.error, /aclaración/);
  assert.match((await firmar({})).data.error, /Otras declaraciones/);
  const fa = await firmar({ ddjj: Object.assign({}, ddjjAfiliado, { observaciones: 'Ninguna' }) });
  assert.equal(fa.status, 200, JSON.stringify(fa.data));
  assert.equal((await pedir(null, `/api/firma-afiliado/${token}`, { sinOrigen: true })).status, 410, 'el enlace se usa una sola vez');
  const fr0 = _db().firmasFicha[0];
  assert.equal(fr0.evidencia.dispositivo.plataforma, 'iPhone');
  assert.equal(fr0.evidencia.aclaracion, 'Laura Fernández');
  assert.ok(fr0.evidencia.ip && fr0.firmadoEn && fr0.hashEslabon.length === 64, 'hash con IP, dispositivo y fecha y hora');
  assert.equal(_db().fichas[0].ddjj.afiliado.observaciones, 'Ninguna');
  assert.equal(_db().fichas[0].estado, 'firma_auditora');
  const vistaB = (await pedir(bro1, `/api/fichas/${id}`)).data.ficha;
  assert.equal(vistaB.documentos.some((d) => /^evidencia/.test(d.tipo) || d.tipo === 'grabacion_auditoria'), false, 'el broker no ve la evidencia ni la grabación');

  // 6. Estado 3: sello de la auditora y override del Administrador Principal (con su hash, a su nombre)
  assert.equal((await pedir(aud, '/api/firmas/clave', { json: { pin: '246810' } })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '000000' } })).status, 400, 'PIN incorrecto');
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(aud, `/api/fichas/${id}/override`, { json: { pin: '246810', motivoId: 'fuera_horario' } })).status, 403, 'el override es solo del Administrador Principal');
  assert.equal((await pedir(admin, '/api/firmas/clave', { json: { pin: '975310' } })).status, 200);
  assert.match((await pedir(admin, `/api/fichas/${id}/override`, { json: { pin: '975310', motivoId: 'caso_simple' } })).data.error, /preexistencias/);
  const ov = await pedir(admin, `/api/fichas/${id}/override`, { json: { pin: '975310', motivoId: 'fuera_horario', comentario: 'Médico de licencia hasta el lunes' } });
  assert.equal(ov.status, 200, JSON.stringify(ov.data));
  assert.equal(ov.data.ficha.estado, 'traspaso', 'Estado 4: vuelve a Administración para el QR de ARCA');
  assert.equal(ov.data.firma.firmante.nombre, 'Diego Andrés Romano');
  assert.equal(ov.data.firma.etapa, 'override');
  const ver = await pedir(aud, `/api/fichas/${id}/verificar`);
  assert.equal(ver.data.valida, true);
  assert.equal(ver.data.override, true);
  assert.deepEqual(ver.data.eslabones.map((x) => x.etapa), ['afiliado', 'auditora', 'override']);

  // 7. Estado 4: Clave Fiscal (solo Administración, con motivo) y QR de ARCA con el aviso de cambio de clave
  assert.equal((await pedir(com, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Para el trámite' } })).status, 403);
  assert.equal((await pedir(aud, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Gestión del traspaso en ARCA' } })).data.clave, 'ClaveFiscal2026');
  const qr = await subir(aud, id, 'qr_arca', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png');
  assert.equal(qr.status, 201, JSON.stringify(qr.data));
  assert.equal(qr.data.qr.conAvisoClave, true);
  assert.equal(qr.data.ficha.estado, 'por_aprobar');
  assert.match(emails.at(-1).texto, /Ya podés cambiar tu Clave Fiscal/);
  const linkQr = emails.at(-1).texto.match(/\/api\/qr-arca\/[\w-]+/)[0];
  assert.equal((await fetch(BASE + linkQr)).status, 200, 'el afiliado abre su QR');
  assert.equal(_db().fichas[0].arca.clave, null, 'terminada la gestión, la clave cifrada se destruye');
  assert.match((await pedir(aud, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Consulta posterior' } })).data.error, /ya se destruyó/);

  // 8. Si alguien toca los datos firmados, no se puede cerrar
  const f0 = _db().fichas[0];
  f0.laboral.aportePerCapita = 99999;
  assert.match((await pedir(aud, `/api/fichas/${id}/aprobar`, { json: {} })).data.error, /cadena de firmas no es válida/);
  f0.laboral.aportePerCapita = 40000;

  // 9. Cierre definitivo → padrón, credenciales, comisiones y webhook firmado
  const ap = await pedir(aud, `/api/fichas/${id}/aprobar`, { json: {} });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.deepEqual(ap.data.evento.entregas.filter((x) => x.destino.startsWith('interno:')).map((x) => `${x.destino}:${x.estado}`), ['interno:padron:ok', 'interno:credenciales:ok', 'interno:comisiones:ok']);
  const afi = _db().afiliados.find((a) => a.fichaId === id);
  assert.ok(afi && afi.estado === 'activo' && afi.integrantes.length === 1 && afi.modalidad === 'hibrido' && afi.unidad === 'care');
  assert.ok(_db().credenciales.filter((x) => x.afiliadoId === afi.id).length >= 2, 'credenciales del titular y del hijo');
  const com1 = _db().comisiones.find((x) => x.fichaId === id);
  assert.equal(com1.monto, 8000 * 2 + 0.8 * 80000, 'Híbrido: $ 8.000 por cápita + 80 % de la primera cuota de bolsillo');
  for (let i = 0; i < 40 && !recibidos.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(recibidos.length, 1, 'webhook externo entregado');
  const wh = recibidos[0];
  assert.equal(wh.headers['x-care-evento'], 'ficha.aprobada');
  const [, t0, v1] = wh.headers['x-care-firma'].match(/t=(\d+),v1=([0-9a-f]+)/);
  assert.equal(crypto.createHmac('sha256', SECRETO_WH).update(`${t0}.${wh.cuerpo}`).digest('hex'), v1, 'firma HMAC verificable por el receptor');
  assert.equal(JSON.parse(wh.cuerpo).datos.override, true);
  await pedir(admin, `/api/eventos/${ap.data.evento.id}/reintentar`, { json: {} });
  assert.equal(_db().afiliados.filter((a) => a.fichaId === id).length, 1, 'reintentar no duplica el alta');
  assert.equal(_db().comisiones.filter((x) => x.fichaId === id).length, 1);
  // Registro de auditoría completo y avisos del bot en cada cambio
  const tr = _db().fichas[0].transiciones;
  assert.deepEqual(tr.map((x) => x.a), ['enviada', 'en_auditoria', 'observada', 'en_auditoria', 'auditoria_telefonica', 'firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar', 'aprobada']);
  assert.ok(tr.every((x) => x.en && x.por && x.por.nombre));
  av = await avisos(bro1, ids.bro1);
  assert.equal(av.length, tr.length, 'un aviso del bot por cada cambio de estado');
  assert.match(av.at(-1).texto, /Nuevo Estado: 🟢 Aprobada$/);
  assert.equal((await pedir(bro1, `/api/fichas/${id}`)).data.ficha.override, undefined, 'el broker no ve el override');

  // 10. Rechazada (rojo): motivo del catálogo; el CUIT y los DNI del grupo pasan a la lista negra, para siempre
  const otra = fichaCarga({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Pedro', apellido: 'Falso', dni: '28999888', cuit: cuit('20', '28999888'), nacimiento: nac(40), edad: 40, email: 'p@example.com', celular: '' }, familiares: [{ id: 'fam1', nombre: 'Ana', apellido: 'Falso', dni: '41222333', nacimiento: nac(38), edad: 38, vinculo: 'Cónyuge' }], laboral: {}, arca: null });
  const c2 = await pedir(bro2, '/api/fichas', { json: otra });
  assert.equal(c2.status, 201, JSON.stringify(c2.data));
  const id2 = c2.data.ficha.id;
  assert.equal(c2.data.ficha.arca, null, 'el Directo no pasa por ARCA');
  await docs(bro2, id2, ['dni_frente', 'dni_dorso', 'dni_familiar', 'partida']);
  await subir(bro2, id2, 'consentimiento', crypto.randomBytes(1000), 'audio/mpeg');
  assert.equal((await pedir(bro2, `/api/fichas/${id2}/enviar`, { json: {} })).status, 200);
  assert.match((await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivoId: 'rec-adulterada', confirmar: 'no' } })).data.error, /RECHAZAR/);
  assert.match((await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivo: 'texto libre', confirmar: 'RECHAZAR' } })).data.error, /Elegí un motivo de la lista/);
  const na = await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivoId: 'rec-adulterada', comentario: 'La foto del DNI está editada', confirmar: 'RECHAZAR' } });
  assert.equal(na.status, 200);
  assert.deepEqual(_db().listaNegra.map((x) => `${x.tipo}:${x.valor}`).sort(), [`cuit:${cuit('20', '28999888')}`, 'dni:28999888', 'dni:41222333'].sort());
  const av2 = await avisos(bro2, ids.bro2);
  assert.equal(av2.at(-1).texto, `Afiliado: Pedro Falso\nCUIT: ${V.formatoCuit(cuit('20', '28999888'))}\nNuevo Estado: 🔴 Rechazada\nMotivo / Detalle: Documentación adulterada o apócrifa · La foto del DNI está editada`);
  assert.ok((await avisos(bro1, ids.bro1)).every((m) => m.ficha.fichaId === id), 'cada broker recibe solo los avisos de sus Fichas');
  const reintento = fichaCarga({ titular: { nombre: 'Ana', apellido: 'Falso', dni: '41222333', cuit: cuit('27', '41222333'), nacimiento: nac(38), edad: 38 }, familiares: [] });
  assert.equal((await pedir(bro1, '/api/fichas', { json: reintento })).status, 403, 'bloqueado aunque sea otra persona del grupo y otro broker');
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { cuit: cuit('23', '28999888') } })).data.bloqueado, true, 'el DNI dentro de otro CUIT');
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { dni: '12345678' } })).data.bloqueado, false);
  assert.equal((await pedir(bro2, '/api/datos')).data.fichas[0].estado, 'rechazada');
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'remove', col: 'listaNegra', id: _db().listaNegra[0].id }] } })).status === 200, false, 'nadie borra la lista negra por la API');

  // 11. Génesis Directo: sin llamada, contrato + DDJJ, aprobación del Médico Auditor y cierre sin QR
  const dir = fichaCarga({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Sol', apellido: 'Paz', dni: '35111999', cuit: cuit('27', '35111999'), nacimiento: nac(30), edad: 30, email: 's@example.com', celular: '' }, familiares: [], laboral: {}, arca: null });
  const id3 = (await pedir(bro1, '/api/fichas', { json: dir })).data.ficha.id;
  await docs(bro1, id3, ['dni_frente', 'dni_dorso']);
  await subir(bro1, id3, 'consentimiento', crypto.randomBytes(1000), 'audio/mpeg');
  assert.equal((await pedir(bro1, `/api/fichas/${id3}/enviar`, { json: {} })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id3}/fase1`, { json: { resultado: 'aprobar' } })).data.ficha.estado, 'firma_afiliado', 'Directo: sin auditoría telefónica');
  const ef3 = await pedir(aud, `/api/fichas/${id3}/enviar-firma`, { json: {} });
  const tk3 = ef3.data.link.split('#')[1];
  assert.match((await pedir(null, `/api/firma-afiliado/${tk3}`, { sinOrigen: true })).data.contrato.titulo, /Génesis Directo/);
  await pedir(null, `/api/firma-afiliado/${tk3}/codigo`, { method: 'POST', json: {}, sinOrigen: true });
  const fa3 = await pedir(null, `/api/firma-afiliado/${tk3}/firmar`, { json: { codigo: ultimoCodigo, acepto: true, trazo, dispositivo: disp, aclaracion: 'Sol Paz', ddjj: { personas: { titular: { respuestas: respuestas() } }, observaciones: 'Ninguna' } }, sinOrigen: true });
  assert.equal(fa3.status, 200, JSON.stringify(fa3.data));
  assert.equal((await pedir(aud, `/api/fichas/${id3}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, '/api/firmas/clave', { json: { pin: '135790', matricula: 'MN 99.999' } })).status, 200);
  assert.match((await pedir(med, `/api/fichas/${id3}/firmar`, { json: { pin: '135790' } })).data.error, /dictamen/);
  assert.equal((await pedir(med, `/api/fichas/${id3}/firmar`, { json: { pin: '135790', dictamen: 'apto' } })).data.ficha.estado, 'por_aprobar', 'Directo: salta el QR de ARCA');
  assert.equal((await subir(aud, id3, 'qr_arca', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png')).status, 409);
  assert.equal((await pedir(aud, `/api/fichas/${id3}/aprobar`, { json: {} })).data.ficha.estado, 'aprobada');
  assert.deepEqual((await pedir(aud, `/api/fichas/${id3}/verificar`)).data.eslabones.map((x) => x.etapa), ['afiliado', 'auditora', 'medico']);
});
