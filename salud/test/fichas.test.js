/* Pruebas del Módulo Comercial (Fichas): cotización por unidad y plan, enrutamiento
   condicional de los estados 1 a 4, documentación obligatoria y opcional, motivos
   estandarizados, override gerencial, SLA, edad calculada de la fecha de nacimiento,
   domicilio completo, Clave Fiscal en el Estado 4 (la pide Administración, la carga
   el broker), lista negra, pre-dictamen, cadena de firmas, corrección de una Ficha
   observada, trazabilidad del legajo con nombres y, en el servidor, el circuito
   completo: DNI subido antes de guardar la Ficha, aislamiento entre brokers, solo
   video para el broker, Clave Fiscal cifrada (AES-256-GCM), legajo inmutable, QR de
   ARCA, bot de avisos en el chat privado del broker, cierre con sus disparadores
   (padrón, credenciales, comisiones y webhook firmado) y la Rechazada con su bloqueo.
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
  assert.deepEqual(paso('pmo'), paso('hibrido'), 'Celius y MyC (PMO): llamada, Contrato PMO y DDJJ, y QR de ARCA');
  assert.deepEqual(V.fasesDe(fichaBase({ modalidad: 'directo' })).map((x) => x.id), ['carga', 'ingreso', 'enrutamiento', 'medica', 'cierre']);
  // Documentación: obligatoria para enviar a auditoría vs. opcional / diferida
  assert.deepEqual(V.documentacion(fichaBase({ modalidad: 'directo', familiares: [] })), { obligatoria: ['dni_frente', 'dni_dorso'], opcional: ['consentimiento', 'ddjj', 'otro'] });
  assert.deepEqual(V.documentacion(fichaBase()), { obligatoria: ['dni_frente', 'dni_dorso', 'partida', 'codem', 'sabana', 'cdil', 'cert_negativa'], opcional: ['dni_familiar', 'consentimiento', 'ddjj', 'otro'] }, 'con familiares: partidas obligatorias, DNI de los familiares opcional');
  assert.equal(V.TIPOS_DOC.consentimiento.nombre, 'Videollamada de respaldo (solo video)');
  // El broker sube lo suyo solo en carga; una vez enviada, nada (salvo lo que Auditoría habilite al observarla)
  assert.equal(V.brokerPuedeSubir(fichaBase(), 'consentimiento'), true);
  assert.equal(V.brokerPuedeSubir(fichaBase(), 'grabacion_auditoria'), false, 'la grabación de la auditoría telefónica es interna');
  assert.equal(V.brokerPuedeSubir(fichaBase({ estado: 'traspaso' }), 'dni_familiar'), false, 'después del envío, el DNI de los familiares lo suma el equipo');
  assert.equal(V.brokerPuedeSubir(fichaBase({ estado: 'traspaso' }), 'partida'), false);
  const obsDoc = fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-partida', permisos: ['doc:partida'] } });
  assert.equal(V.brokerPuedeSubir(obsDoc, 'partida'), true, 'observada: sube el documento que habilitó Auditoría');
  assert.equal(V.brokerPuedeSubir(obsDoc, 'codem'), false, 'y ningún otro');
  assert.equal(V.brokerPuedeSubir(obsDoc, 'dni_frente'), false);
  assert.equal(V.brokerPuedeSubir(fichaBase({ estado: 'observada', observacion: { permisos: ['dni'] } }), 'dni_dorso'), true, 'el DNI del titular se habilita con frente y dorso juntos');
  assert.equal(V.brokerPuedeSubir(fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-doc' } }), 'partida'), false, 'una observación sin permisos no habilita nada');
  assert.equal(V.brokerPuedeSubir(fichaBase({ estado: 'rechazada' }), 'dni_familiar'), false);
  assert.equal(V.brokerPuedeSubir(fichaBase({ familiares: [] }), 'dni_familiar'), false, 'sin familiares no corresponde');
  // Control del Estado 1: con aportes, los aportes; con familiares, los vínculos
  assert.deepEqual(V.checklistIngreso(fichaBase()).map((x) => x[0]), ['documentos', 'identidad', 'aportes', 'vinculos', 'ddjj', 'predictamen']);
  assert.deepEqual(V.checklistIngreso(fichaBase({ modalidad: 'directo', familiares: [] })).map((x) => x[0]), ['documentos', 'identidad', 'ddjj', 'predictamen']);
  // Contratos por unidad y plan: el Plan Único no lleva contrato comercial
  const db = modelo.baseVacia();
  assert.equal(V.plantillaContrato(fichaBase({ modalidad: 'unico' }), db), null);
  assert.match(V.plantillaContrato(fichaBase({ unidad: 'celius', modalidad: 'pmo' }), db).titulo, /PMO/);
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
  // La edad no se tipea: sale de la fecha de nacimiento (titular y cada familiar)
  assert.equal(V.edadGuardada(nac(35), hoy), 35);
  assert.equal(V.edadGuardada(fechas.sumarDias(hoy, 3), hoy), '', 'una fecha futura no da edad');
  assert.equal(V.edadGuardada('31/12/1990', hoy), '', 'solo fechas AAAA-MM-DD');
  assert.equal(V.edadGuardada('2023-02-30', hoy), '', 'ni fechas imposibles');
  const sinNac = V.validarEnvio(db, fichaBase({ familiares: [{ id: 'fam1', nombre: 'Juan', apellido: 'Fernández', dni: '50123456', edad: 8, vinculo: 'Hijo/a' }] }), hoy);
  assert.ok(sinNac.includes('Indicá la fecha de nacimiento del familiar 1 (Juan).'), 'la edad tipeada no reemplaza la fecha');
  assert.ok(V.validarEnvio(db, fichaBase({ titular: Object.assign({}, fichaBase().titular, { nacimiento: fechas.sumarDias(hoy, 3) }) }), hoy).includes('La fecha de nacimiento del titular es posterior a hoy.'));
  // Domicilio completo: provincia de la lista y código postal (4 números o el CPA); País «Argentina» por defecto
  const dom = { nacionalidad: 'Argentina', domicilio: 'Av. Rivadavia 1234', localidad: 'CABA', provincia: 'Ciudad Autónoma de Buenos Aires', codigoPostal: 'C1406GLN' };
  const domicilio = (t) => V.validarEnvio(db, fichaBase({ titular: Object.assign({}, fichaBase().titular, dom, t) }), hoy).filter((x) => /domicilio|provincia|código postal/i.test(x));
  assert.deepEqual(domicilio({}), []);
  assert.deepEqual(domicilio({ codigoPostal: '1406' }), []);
  assert.deepEqual(domicilio({ provincia: 'Capital' }), ['Elegí la provincia del domicilio del titular.']);
  assert.equal(domicilio({ codigoPostal: '14' }).length, 1);
  assert.equal(domicilio({ localidad: '' }).length, 1);
  assert.deepEqual(domicilio({ pais: 'Uruguay', provincia: 'Montevideo', codigoPostal: '11200' }), [], 'fuera de la Argentina, provincia y código postal libres');
  assert.equal(V.domicilioTexto(Object.assign({ pais: 'Argentina' }, dom)), 'Av. Rivadavia 1234, CABA (C1406GLN), Ciudad Autónoma de Buenos Aires, Argentina');
});

test('Clave Fiscal en el Estado 4: la pide Administración, la carga el broker y se destruye si se vuelve a pedir', () => {
  const adm = { id: 'u1', nombre: 'Ana Gómez', rol: 'auditor' };
  const bro = { id: 'b1', nombre: 'Broker Uno', rol: 'broker' };
  const f = fichaBase({ estado: 'firma_medico', broker: { id: 'b1', nombre: 'Broker Uno' } });
  assert.equal(V.estadoArca(f), 'no_solicitada');
  assert.equal(V.estadoArca(fichaBase({ modalidad: 'directo' })), null, 'el Directo no usa ARCA');
  assert.throws(() => V.solicitarClave(f, adm), /Cierre y emisión de QR/, 'antes de la aprobación médica no se pide');
  assert.throws(() => V.solicitarClave(fichaBase({ modalidad: 'directo', estado: 'traspaso' }), adm), /no lleva traspaso/);
  f.estado = 'traspaso';
  assert.throws(() => V.cargarClave(f, bro, { autogestion: true }), /todavía no pidió/, 'el broker no la carga si no se la pidieron');
  const r = V.solicitarClave(f, adm, { comentario: '  Para el traspaso  ' });
  assert.equal(f.estado, 'clave_fiscal');
  assert.equal(V.estadoArca(f), 'solicitada');
  assert.equal(f.arca.comentario, 'Para el traspaso');
  assert.equal(f.arca.solicitadaPor.nombre, 'Ana Gómez');
  assert.equal(r.habiaClave, false);
  assert.equal(r.aviso.brokerId, 'b1', 'el aviso le llega al broker de la Ficha');
  assert.match(r.aviso.texto, /Nuevo Estado: 🔵 Clave Fiscal solicitada: completala$/);
  assert.throws(() => V.cargarClave(f, bro, {}), /Cargá la Clave Fiscal/);
  V.cargarClave(f, bro, { cifrada: { alg: 'AES-256-GCM', datos: 'x' } });
  assert.equal(f.estado, 'traspaso', 'vuelve a Administración para el QR');
  assert.equal(V.estadoArca(f), 'cargada');
  assert.equal(f.arca.tieneClave, true);
  assert.equal(f.arca.cargadaPor.nombre, 'Broker Uno');
  assert.equal(V.mensajeQrArca(f).conAvisoClave, true);
  // Si la clave no sirvió, se vuelve a pedir: la anterior se destruye
  assert.equal(V.solicitarClave(f, adm).habiaClave, true);
  assert.equal(f.arca.clave, null);
  assert.ok(f.arca.purgadaEn);
  assert.equal(f.arca.solicitudes.length, 2);
  V.cargarClave(f, bro, { autogestion: true });
  assert.equal(f.arca.autogestion, true);
  assert.equal(f.arca.clave, null);
  assert.equal(V.mensajeQrArca(f).conAvisoClave, false, 'autogestión: sin aviso de cambio de clave');
  assert.deepEqual(f.transiciones.map((x) => x.a), ['clave_fiscal', 'traspaso', 'clave_fiscal', 'traspaso']);
  Object.assign(f.arca, { estado: 'finalizada', qr: { enviadoEn: new Date().toISOString() } });
  assert.throws(() => V.solicitarClave(f, adm), /ya se envió/);
  // Fichas del circuito anterior (traían la clave desde la carga): cuentan como «cargada»
  assert.equal(V.estadoArca(fichaBase({ estado: 'traspaso', arca: { autogestion: false, tieneClave: true } })), 'cargada');
  assert.equal(V.SLA_HORAS.clave_fiscal, 48);
  assert.equal(V.sla(Object.assign(fichaBase({ estado: 'clave_fiscal' }), { estadoDesde: new Date().toISOString() })).responsable, 'Broker');
});

test('trazabilidad del legajo con nombres; el broker no ve nombres internos ni secretos', () => {
  const db = modelo.baseVacia();
  const sha = (c) => c.repeat(64);
  const f = fichaBase({
    estado: 'firma_medico', broker: { id: 'b1', nombre: 'Broker Uno' }, creadoEn: '2026-12-01T10:00:00.000Z',
    auditoria: { resultado: 'aprobada', auditora: { id: 'a1', nombre: 'Ana Gómez' }, aprobadaEn: '2026-12-02T10:00:00.000Z', hashDocumento: sha('a') },
    telefonica: { origen: 'broker', medio: 'videollamada', videoId: 'v1', videoSha256: sha('b'), aportadaPor: { id: 'b1', nombre: 'Broker Uno' }, auditora: { id: 'a2', nombre: 'Carla Ruiz' }, resultado: 'conforme', en: '2026-12-03T10:00:00.000Z' },
    documentos: [{ id: 'v1', tipo: 'consentimiento', nombre: 'videollamada.mp4', subidoPor: 'Broker Uno', subidoPorId: 'b1', subidoEn: '2026-12-01T11:00:00.000Z', sha256: sha('b') }, { id: 'v2', tipo: 'consentimiento', nombre: 'otra.mp4', subidoPor: 'Broker Uno', subidoPorId: 'b1', subidoEn: '2026-12-01T12:00:00.000Z', sha256: sha('c') }]
  });
  db.fichas.push(f);
  const fila = (t, id) => t.find((x) => x.id === id);
  let t = V.trazabilidad(db, f);
  assert.equal(fila(t, 'documental').texto, 'Documentación aprobada por: Ana Gómez');
  assert.equal(fila(t, 'documental').hash, sha('a'));
  assert.equal(fila(t, 'telefonica').texto, 'Videollamada aportada por el broker (Broker Uno)');
  assert.match(fila(t, 'telefonica').detalle, /^Auditada por: Carla Ruiz/);
  assert.equal(fila(t, 'telefonica').hash, sha('b'));
  assert.equal(fila(t, 'video-v1'), undefined, 'la videollamada que fue la validación no se repite');
  assert.equal(fila(t, 'video-v2').texto, 'Videollamada aportada por el broker (Broker Uno)');
  assert.equal(fila(t, 'medico').pendiente, true);
  // Override gerencial del Administrador Principal
  db.firmasFicha.push({ fichaId: 'f1', etapa: 'override', orden: 3, firmante: { nombre: 'Diego Andrés Romano' }, firmadoEn: '2026-12-04T10:00:00.000Z', hashEslabon: sha('d'), evidencia: { motivo: { texto: 'Fuera del horario del Médico Auditor' } } });
  f.telefonica = { origen: 'interna', medio: 'telefono', auditora: { nombre: 'Carla Ruiz' }, resultado: 'conforme', grabacionSha256: sha('e'), en: '2026-12-03T10:00:00.000Z' };
  t = V.trazabilidad(db, f);
  assert.equal(fila(t, 'telefonica').texto, 'Auditoría telefónica realizada por: Carla Ruiz');
  assert.equal(fila(t, 'medico').texto, 'Aprobado por Diego Andrés Romano — Gerencia');
  assert.equal(fila(t, 'medico').hash, sha('d'));
  db.firmasFicha[0].etapa = 'medico';
  db.firmasFicha[0].firmante = { nombre: 'Dra. Paula Méndez', matricula: 'MN 12.345' };
  assert.equal(fila(V.trazabilidad(db, f), 'medico').texto, 'Aprobado por el Médico Auditor: Dra. Paula Méndez (MN 12.345)');

  // Lo que ve el broker: lo suyo con su nombre, lo interno como «Equipo Comercial», sin secretos ni el override
  f.historial = [
    { en: 'x', por: 'Broker Uno', porId: 'b1', accion: 'Ficha creada' },
    { en: 'x', por: 'Ana Gómez', porId: 'a1', accion: 'Observada', detalle: 'Falta la partida' },
    { en: 'x', por: 'Diego Andrés Romano', porId: 'd1', accion: 'Override gerencial', detalle: 'Fuera de horario' },
    { en: 'x', por: 'Ana Gómez', porId: 'a1', accion: 'Clave Fiscal solicitada', detalle: 'Para el traspaso' },
    { en: 'x', por: 'Sistema', accion: 'Contrato y DDJJ enviados al afiliado', detalle: 'email' }
  ];
  f.firmaAfiliado = { estado: 'enviada', tokenHash: 'secreto', otp: { alg: 'hmac', hash: 'h', sal: 's', canal: 'sms', destino: '***', vence: 'x', intentos: 0 }, vence: 'x' };
  f.arca = { estado: 'cargada', clave: { alg: 'AES-256-GCM', datos: 'x' }, tieneClave: true, autogestion: false };
  const vb = modelo.fichaParaBroker(f, { id: 'b1', nombre: 'Broker Uno', rol: 'broker' });
  assert.deepEqual(vb.historial.map((h) => `${h.accion} · ${h.por}`), ['Ficha creada · Broker Uno', 'Observada · Equipo Comercial', 'Clave Fiscal solicitada · Equipo Comercial', 'Contrato y DDJJ enviados al afiliado · Sistema']);
  assert.equal(vb.historial[2].detalle, 'Para el traspaso');
  assert.equal(vb.historial[3].detalle, '', 'sin detalles internos');
  const texto = JSON.stringify(vb);
  ['Ana Gómez', 'Carla Ruiz', 'Diego', 'secreto', 'AES-256-GCM'].forEach((x) => assert.ok(!texto.includes(x), `el broker no recibe «${x}»`));
  assert.deepEqual(vb.telefonica, { fecha: undefined, medio: 'telefono', origen: 'interna' });
  assert.equal(vb.arca.estado, 'cargada');
  assert.equal(vb.arca.tieneClave, true);
  assert.equal(vb.documentos[0].subidoPor, 'Broker Uno');
  // Lo interno tampoco lleva los secretos de la firma (código, enlace) ni la clave
  const vi = modelo.sinSecretosFicha(f);
  assert.equal(vi.firmaAfiliado.tokenHash, undefined);
  assert.deepEqual(vi.firmaAfiliado.otp, { canal: 'sms', destino: '***', vence: 'x', intentos: 0 });
  assert.equal(vi.arca.clave, undefined);
  assert.ok(f.arca.clave && f.firmaAfiliado.tokenHash, 'el original no se toca');
});

test('observada: el broker corrige; con datos nuevos vuelve al Estado 1 y lo firmado se vuelve a firmar', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const ver = (fr) => fr.valor === crypto.createHash('sha256').update(fr.texto).digest('hex');
  const firma = (e) => { const fr = Object.assign(e, { id: `ffi${e.orden}`, valor: crypto.createHash('sha256').update(e.texto).digest('hex') }); fr.hashEslabon = V.hashEslabon(fr); db.firmasFicha.push(fr); };
  const armar = () => {
    db.firmasFicha = [];
    const f = fichaBase({ estado: 'firma_afiliado', broker: { id: 'b1', nombre: 'Broker Uno' }, auditoria: { resultado: 'aprobada', auditora: { nombre: 'Ana Gómez' } } });
    db.fichas = [f];
    firma(V.eslabon(db, f, 'afiliado', { evidencia: { ip: '1.2.3.4' } }));
    f.estado = 'firma_auditora';
    V.observar(db, f, { id: 'a1', nombre: 'Ana Gómez', rol: 'auditor' }, { motivoId: 'obs-doc', permisos: ['titular', 'ddjj'] });
    return f;
  };
  let f = armar();
  assert.equal(V.brokerEditaDatos(f), true, 'la administrativa habilitó los datos del titular y la DDJJ: se corrigen');
  assert.deepEqual(f.observacion.permisos, ['titular', 'ddjj']);
  assert.equal(V.brokerPuedeCorregir(f, 'laboral'), false, 'lo que no tildó queda bloqueado');
  assert.equal(V.brokerPuedeCorregir(f, 'unidad'), false, 'la unidad y el plan, nunca');
  assert.deepEqual(V.destinoReenvio(db, f, ver), { destino: 'firma_auditora', anular: false, motivo: '' }, 'sin cambios vuelve al mismo paso');
  // Cambió la DDJJ que firmó el afiliado: se vuelve a firmar desde el principio
  let antes = V.huellaPartes(f);
  f.ddjj.personas.titular.patologias = ['Asma'];
  V.marcarCorreccion(f, antes);
  let r = V.destinoReenvio(db, f, ver);
  assert.equal(r.destino, 'firma_afiliado');
  assert.equal(r.anular, true);
  // Cambiaron datos: vuelve al Estado 1
  f = armar();
  antes = V.huellaPartes(f);
  f.titular = Object.assign({}, f.titular, { domicilio: 'Otra calle 123' });
  assert.ok(V.marcarCorreccion(f, antes).datos);
  r = V.destinoReenvio(db, f, ver);
  assert.equal(r.destino, 'en_auditoria');
  assert.equal(V.anularFirmas(db, f, { nombre: 'Broker Uno' }), 1);
  assert.equal(db.firmasFicha[0].estado, 'anulada', 'la firma anulada queda en el legajo');
  V.reenviar(f, { id: 'b1', nombre: 'Broker Uno', rol: 'broker' }, { destino: r.destino });
  assert.equal(f.estado, 'en_auditoria');
  assert.equal(f.correccion, undefined);
  assert.equal(f.correcciones.length, 1);
  // La edad que sale de la fecha no cuenta como corrección
  f = armar();
  antes = V.huellaPartes(f);
  f.titular = Object.assign({}, f.titular, { edad: 99 });
  assert.equal(V.marcarCorreccion(f, antes), null);
  // Sin permisos (también las observaciones anteriores a este cambio), el broker no cambia nada: solo la reenvía
  assert.equal(V.brokerEditaDatos(Object.assign(fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-doc' } }), { estadoAntesDeObservar: 'traspaso' })), false);
  assert.equal(V.brokerEditaDatos(fichaBase({ estado: 'en_auditoria' })), false, 'enviada: no se edita');
  assert.equal(V.brokerEditaDatos(fichaBase()), true, 'en carga, todo');
});

test('observada: la administrativa tilda qué corrige el broker; lo demás queda como estaba', () => {
  const db = modelo.baseVacia();
  const aud = { id: 'a1', nombre: 'Ana Gómez', rol: 'auditor' };
  const f = fichaBase({ estado: 'en_auditoria' });
  // Opciones: datos (los laborales solo con aportes) y documentos de esa Ficha
  const ops = V.opcionesCorreccion(f).map((o) => o.id);
  assert.deepEqual(ops.slice(0, 5), ['titular', 'grupo', 'laboral', 'ddjj', 'dni']);
  assert.ok(ops.includes('doc:codem') && ops.includes('doc:partida') && ops.includes('doc:dni_familiar'));
  assert.ok(!V.opcionesCorreccion(fichaBase({ modalidad: 'directo', familiares: [] })).some((o) => o.id === 'laboral' || o.id === 'doc:codem'), 'el Directo no tiene aportes');
  // Habilitar el grupo familiar arrastra su DDJJ, las partidas y el DNI de los familiares; lo inválido se descarta
  assert.deepEqual(V.normalizarPermisos(f, ['grupo', 'cualquiera', 'unidad']), ['grupo', 'ddjj', 'doc:partida', 'doc:dni_familiar']);
  assert.deepEqual(V.permisosSugeridos(f, 'obs-aportes'), ['laboral', 'doc:sabana'], 'cada motivo trae lo sugerido');
  V.observar(db, f, aud, { motivoId: 'obs-sabana', permisos: ['laboral', 'doc:sabana'] });
  assert.equal(V.textoCorrecciones(f), 'Datos laborales y aporte y Sábana de aportes');
  assert.equal(V.brokerCorrigeDocs(f), true);
  // Al guardar, de lo que llega solo se toma lo habilitado; la unidad, el plan y el medio de pago no cambian
  const d = V.fusionarCorreccion(f, Object.assign(fichaBase(), { unidad: 'myc', modalidad: 'directo', planId: 'pd', titular: Object.assign({}, f.titular, { nombre: 'Otro' }), laboral: Object.assign({}, f.laboral, { aportePerCapita: 52000 }), familiares: [] }));
  assert.deepEqual([d.unidad, d.modalidad, d.planId], ['care', 'hibrido', 'ph']);
  assert.equal(d.titular.nombre, 'Laura', 'el titular no estaba habilitado');
  assert.equal(d.familiares.length, 1, 'el grupo familiar tampoco');
  assert.equal(d.laboral.aportePerCapita, 52000, 'el aporte sí');
  // Al reenviar, solo se exige lo que el broker puede arreglar (más la lista negra, siempre)
  f.laboral.aportePerCapita = 0;
  f.familiares[0].nacimiento = '';
  const p = V.validarEnvio(db, f, hoy);
  assert.ok(p.some((x) => /aporte/i.test(x)), 'el aporte habilitado se exige');
  assert.ok(!p.some((x) => /Juan/.test(x)), 'lo del grupo familiar (no habilitado) no le frena el reenvío');
  // «Cambiar lo que puede corregir»: queda quién y cuándo; con la Ficha fuera de Observada, no
  const r = V.habilitarCorrecciones(f, aud, ['titular'], { ahora: '2026-01-02T10:00:00.000Z' });
  assert.deepEqual([r.antes, r.nuevos], [['laboral', 'doc:sabana'], ['titular']]);
  assert.deepEqual([f.observacion.permisosPor.nombre, f.observacion.permisosEn], ['Ana Gómez', '2026-01-02T10:00:00.000Z']);
  assert.throws(() => V.habilitarCorrecciones(fichaBase({ estado: 'traspaso' }), aud, ['titular']), /no está observada/);
  // El titular no queda sin nombre ni con un CUIT de otro DNI
  assert.match(V.problemaIdentidadTitular(Object.assign({}, f.titular, { apellido: ' ' })), /no pueden quedar vacíos/);
  assert.match(V.problemaIdentidadTitular(Object.assign({}, f.titular, { dni: '12' })), /DNI del titular no es válido/);
  assert.match(V.problemaIdentidadTitular(Object.assign({}, f.titular, { cuit: cuit('20', '99888777') })), /no corresponde a su DNI/);
  assert.equal(V.problemaIdentidadTitular(f.titular), '');
});

test('aporte mínimo PMO: $17.000 por defecto, lo cambian Comercial y Dirección, frena el envío como PMO', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  assert.deepEqual([V.aporteMinimoPmo(db).monto, V.aporteMinimoPmo(db).porDefecto], [17000, true]);
  // Aplica al Plan Único de Care Salud y al PMO de Celius y de MyC; no a los Génesis
  assert.deepEqual(['unico', 'pmo', 'hibrido', 'directo'].map((m) => V.esPmo(fichaBase({ modalidad: m }))), [true, true, false, false]);
  const unico = fichaBase({ modalidad: 'unico', planId: 'pu', laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 15000 } });
  assert.match(V.problemaAporteMinimo(db, unico), /no alcanza el mínimo exigido para el Plan Único \(\$\s?17\.000\)/);
  assert.match(V.problemaAporteMinimo(db, unico), /Génesis Híbrido .* Génesis Directo/, 'en Care Salud sugiere los Génesis');
  assert.ok(V.validarEnvio(db, unico, hoy).some((x) => /mínimo exigido/.test(x)), 'frena el envío');
  assert.equal(V.problemaAporteMinimo(db, Object.assign({}, unico, { laboral: { aportePerCapita: 17000 } })), '', 'el mínimo justo alcanza');
  assert.equal(V.problemaAporteMinimo(db, Object.assign({}, unico, { modalidad: 'hibrido', planId: 'ph' })), '', 'el Híbrido completa de bolsillo');
  const myc = fichaBase({ unidad: 'myc', modalidad: 'pmo', laboral: { aportePerCapita: 9000 } });
  assert.match(V.problemaAporteMinimo(db, myc), /PMO de MyC/);
  assert.doesNotMatch(V.problemaAporteMinimo(db, myc), /Génesis/, 'MyC no tiene los Génesis');
  // Solo Comercial y ventas y Dirección lo cambian; queda quién y cuándo
  assert.throws(() => V.fijarAporteMinimo(db, 20000, { id: 'b1', nombre: 'Broker', rol: 'broker' }), /solo Comercial y ventas y Dirección/);
  assert.throws(() => V.fijarAporteMinimo(db, 20000, { id: 'a1', nombre: 'Auditora', rol: 'auditor' }), /solo Comercial y ventas y Dirección/);
  assert.throws(() => V.fijarAporteMinimo(db, -5, { id: 'c1', nombre: 'Comercial', rol: 'comercial' }), /monto/i);
  assert.deepEqual(V.fijarAporteMinimo(db, '$ 20.000', { id: 'c1', nombre: 'Comercial', rol: 'comercial' }, { ahora: '2026-03-01T12:00:00.000Z' }), { anterior: 17000, monto: 20000 });
  const a = V.aporteMinimoPmo(db);
  assert.deepEqual([a.monto, a.actualizadoPor.nombre, a.actualizadoEn, a.porDefecto], [20000, 'Comercial', '2026-03-01T12:00:00.000Z', false]);
  assert.match(V.problemaAporteMinimo(db, Object.assign({}, unico, { laboral: { aportePerCapita: 17000 } })), /20\.000/, 'rige el valor nuevo');
  V.fijarAporteMinimo(db, 18000, { id: 'ad', nombre: 'Dirección', rol: 'admin' });
  assert.deepEqual(V.aporteMinimoPmo(db).historial.map((x) => [x.anterior, x.monto]), [[17000, 20000], [20000, 18000]]);
});

test('correcciones después de la revisión: posterior al médico solo documentos, lo cambiado sigue contando, el monto se lee como se escribe', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const aud = { id: 'a1', nombre: 'Ana Gómez', rol: 'auditor' };
  const bro = { id: 'b1', nombre: 'Broker Uno', rol: 'broker' };
  // El DNI de los familiares lo suma el equipo en cualquier etapa, también aprobada (es para la credencial); rechazada o desistida, no
  assert.deepEqual(['en_auditoria', 'traspaso', 'por_aprobar', 'aprobada', 'rechazada', 'desistida'].map((e) => V.subeDiferidoInterno(fichaBase({ estado: e }))), [true, true, true, true, false, false]);
  // Observada en el Estado 4 (después del médico): los datos ya no se habilitan, solo documentos
  const e4 = fichaBase({ estado: 'traspaso' });
  assert.equal(V.observacionPosMedica(e4), true);
  assert.equal(V.observacionPosMedica(fichaBase({ estado: 'firma_medico' })), false, 'antes de la firma del médico, sí se habilitan datos');
  assert.ok(!V.opcionesCorreccion(e4).some((o) => o.grupo === 'datos'), 'sin secciones de datos');
  assert.ok(V.opcionesCorreccion(e4).some((o) => o.id === 'doc:codem'), 'los documentos, sí');
  assert.deepEqual(V.normalizarPermisos(e4, ['titular', 'grupo', 'laboral', 'ddjj', 'doc:codem']), ['doc:codem'], 'ni el grupo arrastra su DDJJ');
  V.observar(db, e4, aud, { motivoId: 'obs-doc', permisos: ['titular', 'doc:codem'] });
  assert.deepEqual(e4.observacion.permisos, ['doc:codem']);
  assert.equal(V.brokerEditaDatos(e4), false);
  // Un permiso viejo que nombre datos tampoco los habilita después del médico
  const vieja = Object.assign(fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-doc', permisos: ['titular', 'doc:codem'] } }), { estadoAntesDeObservar: 'por_aprobar' });
  assert.equal(V.brokerPuedeCorregir(vieja, 'titular'), false);
  assert.equal(V.brokerPuedeCorregir(vieja, 'doc:codem'), true);
  // Si se vuelve a firmar después de enviar el QR de ARCA, sigue al cierre (la gestión de ARCA ya terminó)
  assert.equal(V.siguiente(fichaBase({ estado: 'firma_medico', arca: { estado: 'finalizada' } })), 'por_aprobar');
  assert.equal(V.siguiente(fichaBase({ estado: 'firma_medico', arca: { estado: 'cargada' } })), 'traspaso');
  assert.equal(V.siguiente(fichaBase({ estado: 'firma_medico' })), 'traspaso');
  // DNI del titular repetido con un familiar: cuenta si se habilitó cualquiera de las dos secciones
  const dup = (permisos) => Object.assign(fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-doc', permisos }, titular: Object.assign(fichaBase().titular, { dni: '50123456', cuit: cuit('27', '50123456') }) }), { estadoAntesDeObservar: 'en_auditoria' });
  const repite = (permisos) => V.validarEnvio(db, dup(permisos), hoy).some((x) => /se repite con el titular/.test(x));
  assert.deepEqual([repite(['titular']), repite(['grupo']), repite(['doc:codem'])], [true, true, false]);
  // Lo que el broker cambió en esta observación sigue frenando el reenvío aunque después le saquen el permiso
  const u = fichaBase({ modalidad: 'unico', planId: 'pu', estado: 'en_auditoria', laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 42000 } });
  V.observar(db, u, aud, { motivoId: 'obs-sabana', permisos: ['laboral', 'doc:sabana'] });
  const antes = V.huellaPartes(u);
  u.laboral = Object.assign({}, u.laboral, { aportePerCapita: 5000 });
  assert.deepEqual(V.marcarCorreccion(u, antes, { por: bro }).partes, ['laboral']);
  V.habilitarCorrecciones(u, aud, ['doc:sabana']);
  assert.equal(V.brokerPuedeCorregir(u, 'laboral'), false);
  assert.ok(V.validarEnvio(db, u, hoy).some((x) => /mínimo exigido/.test(x)), 'el aporte que bajó sigue frenando el reenvío');
  // Al reenviarla, lo corregido queda en el historial y la próxima observación empieza de cero
  u.laboral.aportePerCapita = 43000;
  V.reenviar(u, bro, { destino: 'en_auditoria' });
  assert.equal(u.correccion, undefined);
  assert.deepEqual(u.correcciones[0].partes, ['laboral']);
  // El monto del mínimo, como lo escribe la gente: «17.000» son diecisiete mil, no 17
  assert.deepEqual(['17.000', '$ 17.000', '17000', '17.000,50', '17000,50', '17000.50', '1.250.000', 17000].map(V.leerPesos), [17000, 17000, 17000, 17000.5, 17000.5, 17000.5, 1250000, 17000]);
  assert.ok(Number.isNaN(V.leerPesos('diecisiete mil')) && Number.isNaN(V.leerPesos('')));
  assert.equal(V.validarAporteMinimo('17.000'), 17000);
  assert.throws(() => V.validarAporteMinimo('17'), /no puede ser menor a \$\s?1\.000/, 'menos de $ 1.000 es un error de tipeo');
  assert.throws(() => V.validarAporteMinimo('diecisiete mil'), /Indicá el monto en pesos/);
  assert.throws(() => V.validarAporteMinimo('17.000.000'), /demasiado alto/);
  // El broker recibe solo la regla (el monto): ni quién la cambió ni el historial
  db.usuarios = [{ id: 'b1', usuario: 'bro1', rol: 'broker', nombre: 'Broker Uno' }];
  V.fijarAporteMinimo(db, '18.000', { id: 'c1', nombre: 'Comercial', rol: 'comercial' }, { ahora: '2026-03-01T12:00:00.000Z' });
  assert.deepEqual(modelo.filtrar(db, 'broker', db.usuarios[0]).config.ventas.aporteMinimoPmo, { monto: 18000 });
  assert.equal(modelo.filtrar(db, 'comercial').config.ventas.aporteMinimoPmo.actualizadoPor.nombre, 'Comercial', 'Comercial ve quién y cuándo');
  assert.equal(db.config.ventas.aporteMinimoPmo.historial.length, 1, 'filtrar no toca la base');
});

test('correcciones, tercera revisión: al volver a firmar retoma la Clave Fiscal donde estaba y el formulario de traspaso cierra los datos', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const aud = { id: 'a1', nombre: 'Ana Gómez', rol: 'auditor' };
  const bro = { id: 'b1', nombre: 'Broker Uno', rol: 'broker' };
  const pedida = '2026-03-01T12:00:00.000Z';
  // Después de la última firma, la gestión de ARCA sigue donde había quedado
  const tras = (arca) => V.siguiente(fichaBase({ modalidad: 'unico', planId: 'pu', estado: 'firma_medico', arca }));
  assert.equal(tras(undefined), 'traspaso', 'sin pedir: Administración la pide');
  assert.equal(tras({ estado: 'solicitada', solicitadaEn: pedida }), 'clave_fiscal', 'pedida y sin cargar: vuelve a esperar al broker');
  assert.equal(tras({ estado: 'cargada', solicitadaEn: pedida, autogestion: true }), 'traspaso', 'recibida: Administración carga el QR');
  assert.equal(tras({ estado: 'finalizada', solicitadaEn: pedida, qr: { enviadoEn: pedida } }), 'por_aprobar', 'con el QR enviado, al cierre');
  assert.equal(V.siguiente(fichaBase({ modalidad: 'directo', planId: 'pd', estado: 'firma_medico' })), 'por_aprobar', 'el Directo no lleva QR');
  // …y el broker puede cargar la clave que le habían pedido
  const f = fichaBase({ modalidad: 'unico', planId: 'pu', estado: 'firma_medico', arca: { estado: 'solicitada', solicitadaEn: pedida } });
  V.transicion(f, V.siguiente(f), aud);
  V.cargarClave(f, bro, { autogestion: true });
  assert.equal(f.estado, 'traspaso');
  assert.equal(V.estadoArca(f), 'cargada');
  // El formulario de traspaso lleva impresos los datos: con él generado (o presentado), solo documentos
  const form = fichaBase({ estado: 'firma_auditora', traspaso: { estado: 'formulario', formularioId: 'd1', historial: [] } });
  assert.equal(V.arcaIniciada(form), true);
  assert.equal(V.observacionPosMedica(form), true);
  assert.equal(V.arcaIniciada(fichaBase({ estado: 'firma_auditora', traspaso: { estado: 'en_tramite', numeroTramite: 'T-1' } })), true);
  assert.equal(V.arcaIniciada(fichaBase({ estado: 'firma_auditora', traspaso: { estado: 'pendiente', historial: [] } })), false, 'sin formulario, no empezó');
  V.observar(db, form, aud, { motivoId: 'obs-dni', permisos: ['titular', 'grupo', 'dni', 'doc:codem'] });
  assert.deepEqual(form.observacion.permisos, ['dni', 'doc:codem']);
  // La copia del broker trae solo el estado del traspaso: alcanza para lo mismo
  const copia = modelo.fichaParaBroker(Object.assign({}, form, { broker: { id: 'b1', nombre: 'Broker Uno' } }), bro);
  assert.deepEqual(copia.traspaso, { estado: 'formulario' });
  assert.equal(V.arcaIniciada(copia), true);
  assert.equal(V.brokerPuedeCorregir(copia, 'titular'), false);
});

test('correcciones, segunda revisión: con la gestión de ARCA empezada solo documentos, lo que arrastra el grupo y la confirmación de la DDJJ siguen contando, el mismo mínimo no se registra', () => {
  const db = modelo.baseVacia();
  db.planes.push(...planes());
  const aud = { id: 'a1', nombre: 'Ana Gómez', rol: 'auditor' };
  const bro = { id: 'b1', nombre: 'Broker Uno', rol: 'broker' };
  // Si la Ficha vuelve a firmarse después de empezar la gestión de ARCA, sigue siendo posterior al médico
  const qr = { estado: 'finalizada', solicitadaEn: '2026-03-01T12:00:00.000Z', qr: { enviadoEn: '2026-03-02T12:00:00.000Z' } };
  const refirma = fichaBase({ estado: 'firma_auditora', arca: qr });
  assert.equal(V.arcaIniciada(refirma), true);
  assert.equal(V.observacionPosMedica(refirma), true, 'volvió a firmarse con el QR ya enviado');
  assert.equal(V.observacionPosMedica(fichaBase({ estado: 'firma_auditora', arca: { estado: 'cargada', solicitadaEn: '2026-03-01T12:00:00.000Z' } })), true, 'con la clave ya pedida, también');
  // Una Ficha anterior que traía la clave desde la carga no empezó la gestión por eso
  assert.equal(V.observacionPosMedica(fichaBase({ estado: 'firma_auditora', arca: { autogestion: true } })), false);
  assert.equal(V.arcaIniciada(fichaBase({ modalidad: 'directo', planId: 'pd', arca: qr })), false, 'el Génesis Directo no hace la gestión de ARCA');
  V.observar(db, refirma, aud, { motivoId: 'obs-dni', permisos: ['titular', 'laboral', 'dni', 'doc:codem'] });
  assert.deepEqual(refirma.observacion.permisos, ['dni', 'doc:codem'], 'solo documentos');
  assert.equal(V.brokerEditaDatos(refirma), false);
  // Un permiso de datos que ya estaba guardado tampoco sirve
  const vieja = Object.assign(fichaBase({ estado: 'observada', arca: qr, observacion: { motivoId: 'obs-dni', permisos: ['titular', 'doc:codem'] } }), { estadoAntesDeObservar: 'firma_auditora' });
  assert.equal(V.brokerPuedeCorregir(vieja, 'titular'), false);
  // La copia del broker trae `solicitadaEn` y `qrEnviadoEn` (no el QR): da lo mismo
  const copiaBroker = modelo.fichaParaBroker(Object.assign({}, vieja, { broker: { id: 'b1', nombre: 'Broker Uno' } }), bro);
  assert.equal(copiaBroker.arca.qr, undefined);
  assert.equal(V.brokerPuedeCorregir(copiaBroker, 'titular'), false);
  assert.equal(V.brokerPuedeCorregir(copiaBroker, 'doc:codem'), true);

  // Grupo familiar: un familiar nuevo necesita su DDJJ y su partida, aunque después le saquen el permiso
  const g = fichaBase({ estado: 'en_auditoria', familiares: [], ddjj: { completada: true, personas: { titular: { respuestas: Object.fromEntries(V.PREGUNTAS_DDJJ.map((q) => [q.id, { si: false }])) } } } });
  V.observar(db, g, aud, { motivoId: 'obs-doc', permisos: ['grupo'] });
  assert.deepEqual(g.observacion.permisos, ['grupo', 'ddjj', 'doc:partida', 'doc:dni_familiar']);
  let antes = V.huellaPartes(g);
  g.familiares = [{ id: 'fam9', nombre: 'Tomás', apellido: 'Fernández', dni: '51222333', nacimiento: nac(6), vinculo: 'Hijo/a' }];
  assert.deepEqual(V.marcarCorreccion(g, antes, { por: bro }).partes, ['grupo']);
  V.habilitarCorrecciones(g, aud, []);
  assert.deepEqual(V.partesCambiadas(g), ['grupo', 'ddjj', 'doc:partida', 'doc:dni_familiar']);
  assert.deepEqual(V.partesCambiadas(g, { arrastre: false }), ['grupo']);
  const pend = V.validarEnvio(db, g, hoy);
  assert.ok(pend.includes('DDJJ: Respondé las 11 preguntas que faltan de Tomás Fernández.'), 'la DDJJ del familiar nuevo');
  assert.ok(pend.some((x) => /Falta subir: Partidas/.test(x)), 'y su partida');
  assert.ok(!pend.some((x) => /CODEM/.test(x)), 'lo demás ya lo controló Auditoría');
  // El broker también lo sabe: su copia trae qué secciones cambió (sin cuándo ni quién)
  const cb = modelo.fichaParaBroker(Object.assign({}, g, { broker: { id: 'b1', nombre: 'Broker Uno' } }), bro);
  assert.deepEqual(cb.correccion, { datos: true, ddjj: false, partes: ['grupo'] });
  assert.deepEqual(V.validarEnvio(db, cb, hoy), pend, 'el formulario del broker frena lo mismo que el servidor');

  // Destildar «revisó la pre-auditoría» también es un cambio de la DDJJ (aunque no anula firmas)
  const d = fichaBase({ estado: 'en_auditoria', ddjj: { completada: true, personas: { titular: { respuestas: Object.fromEntries(V.PREGUNTAS_DDJJ.map((q) => [q.id, { si: false }])) }, fam1: { respuestas: Object.fromEntries(V.PREGUNTAS_DDJJ.map((q) => [q.id, { si: false }])) } } } });
  V.observar(db, d, aud, { motivoId: 'obs-ddjj', permisos: ['ddjj'] });
  antes = V.huellaPartes(d);
  d.ddjj = Object.assign({}, d.ddjj, { completada: false });
  const c = V.marcarCorreccion(d, antes, { por: bro });
  assert.deepEqual([c.partes, !!c.datos, !!c.ddjj], [['ddjj'], false, false]);
  V.habilitarCorrecciones(d, aud, []);
  assert.ok(V.validarEnvio(db, d, hoy).some((x) => /revisó la pre-auditoría/.test(x)), 'sin confirmar no se reenvía');
  assert.equal(V.destinoReenvio(db, d).anular, false, 'confirmar o no la revisión no cambia lo firmado');
  // Guardar sin cambiar nada no deja marca
  const n = fichaBase({ estado: 'en_auditoria' });
  V.observar(db, n, aud, { motivoId: 'obs-ddjj', permisos: ['ddjj'] });
  assert.equal(V.marcarCorreccion(n, V.huellaPartes(n), { por: bro }), null);
  // Una corrección anterior a este registro (sin secciones) cuenta como si hubiera cambiado los datos
  const leg = Object.assign(fichaBase({ estado: 'observada', observacion: { motivoId: 'obs-doc', permisos: [] }, correccion: { datos: true, en: '2026-01-01T00:00:00.000Z' }, titular: Object.assign(fichaBase().titular, { email: 'mal' }) }), { estadoAntesDeObservar: 'en_auditoria' });
  assert.deepEqual(V.partesCambiadas(leg), ['unidad', 'titular', 'grupo', 'laboral', 'ddjj', 'doc:partida', 'doc:dni_familiar']);
  assert.ok(V.validarEnvio(db, leg, hoy).includes('El email del titular no es válido.'));
  antes = V.huellaPartes(leg);
  leg.laboral = Object.assign({}, leg.laboral, { aportePerCapita: 41000 });
  assert.deepEqual(V.marcarCorreccion(leg, antes, { por: bro }).partes, ['unidad', 'titular', 'grupo', 'laboral'], 'conserva lo que ya traía');

  // Auditoría sacó el permiso de la sección abierta: el aviso nombra la sección
  assert.equal(V.seccionYaNoHabilitada('laboral'), 'Auditoría cambió lo que podés corregir: «Datos laborales y aporte» ya no está habilitada. Lo que cambiaste ahí no se guardó.');
  assert.match(V.seccionYaNoHabilitada('docs'), /«Documentación»/);

  // Aporte mínimo: se redondea antes de controlar; lo que no es texto ni número no se interpreta
  assert.equal(V.validarAporteMinimo('999,5'), 1000);
  assert.throws(() => V.validarAporteMinimo('999,4'), /no puede ser menor a/);
  assert.ok([null, undefined, ['17000'], { monto: 17000 }, true].every((x) => Number.isNaN(V.leerPesos(x))));
  // El mismo monto no es un cambio: no entra al historial ni pisa quién y cuándo lo cambió
  const com = { id: 'c1', nombre: 'Comercial', rol: 'comercial' };
  V.fijarAporteMinimo(db, '18.000', com, { ahora: '2026-03-01T12:00:00.000Z' });
  const igual = V.fijarAporteMinimo(db, '$ 18.000', { id: 'x9', nombre: 'Otra persona', rol: 'admin' }, { ahora: '2026-03-05T12:00:00.000Z' });
  assert.deepEqual(igual, { anterior: 18000, monto: 18000, sinCambios: true });
  const am = db.config.ventas.aporteMinimoPmo;
  assert.deepEqual([am.historial.length, am.actualizadoPor.nombre, am.actualizadoEn], [1, 'Comercial', '2026-03-01T12:00:00.000Z']);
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

test('Celius y MyC (antes Celsius y MIC): los códigos anteriores siguen valiendo y las firmas hechas antes del cambio verifican', () => {
  assert.deepEqual(Object.values(V.UNIDADES).map((u) => u.nombre), ['Care Salud', 'Celius', 'MyC']);
  assert.equal(V.unidadDe({ unidad: 'celsius' }).nombre, 'Celius');
  assert.equal(V.unidadDe({ unidad: 'mic' }).nombre, 'MyC');
  assert.equal(V.idUnidad('mic'), 'myc');
  assert.equal(V.planCorto({ unidad: 'celsius', modalidad: 'pmo' }), 'Celius · PMO');
  const db = modelo.baseVacia();
  assert.equal(V.plantillaContrato({ unidad: 'mic', modalidad: 'pmo' }, db).titulo, 'Contrato PMO · MyC');
  assert.equal(V.plantillaContrato({ unidad: 'celius', modalidad: 'pmo' }, db).titulo, 'Contrato PMO · Celius');
  // Un plan guardado con el código anterior sigue siendo de la misma unidad (sin aviso de «otra unidad»)
  db.planes.push({ id: 'pc', nombre: 'Celius · PMO', unidad: 'celsius', modalidad: 'pmo', precios: PRECIOS });
  assert.ok(!V.cotizar(db, fichaBase({ unidad: 'celius', modalidad: 'pmo', planId: 'pc' }), hoy).avisos.some((x) => /otra unidad/.test(x)));
  // Firmada antes del cambio (guardada como «celsius»): verifica igual si la Ficha queda con el código anterior o con el nuevo
  const f = fichaBase({ unidad: 'celsius', modalidad: 'pmo', planId: 'pc', estado: 'firma_afiliado' });
  db.fichas.push(f);
  const firma = (e) => { const fr = Object.assign(e, { id: `ffi${e.orden}`, valor: crypto.createHash('sha256').update(e.texto).digest('hex') }); fr.hashEslabon = V.hashEslabon(fr); db.firmasFicha.push(fr); };
  const ver = (fr) => fr.valor === crypto.createHash('sha256').update(fr.texto).digest('hex');
  firma(V.eslabon(db, f, 'afiliado'));
  firma(V.eslabon(db, f, 'auditora'));
  firma(V.eslabon(db, f, 'medico'));
  assert.equal(V.verificarCadena(db, f, ver).valida, true);
  f.unidad = 'celius';
  assert.equal(V.verificarCadena(db, f, ver).valida, true, 'el nombre nuevo no invalida lo firmado');
  assert.equal(V.hashFicha(db, Object.assign({}, f, { unidad: 'celsius' }), 2), V.hashFicha(db, f, 2), 'también el documento v2');
  // Otra unidad sí cambia lo firmado
  assert.notEqual(V.hashFicha(db, Object.assign({}, f, { unidad: 'myc' })), V.hashFicha(db, f));
});

test('datos de ejemplo: todas las Fichas tienen titular, DNI, CUIT, unidad, plan y broker (en todos los estados)', () => {
  const demo = require('../js/core/demo.js');
  const db = demo.generar({ hoy: '2026-12-01' });
  assert.ok(db.fichas.length >= 20);
  const estados = new Set();
  db.fichas.forEach((f) => {
    const t = f.titular || {};
    estados.add(f.estado);
    assert.ok(t.nombre && t.apellido, `${f.numero}: nombre y apellido`);
    assert.ok(V.dniValido(t.dni) && V.cuitValido(t.cuit) && V.dniDeCuit(t.cuit) === V.dniNorm(t.dni), `${f.numero}: DNI y CUIT`);
    assert.ok(V.UNIDADES[f.unidad], `${f.numero}: unidad ${f.unidad}`);
    assert.ok(V.MODALIDADES[f.modalidad] && V.UNIDADES[f.unidad].modalidades.includes(f.modalidad), `${f.numero}: plan`);
    assert.ok(db.planes.some((p) => p.id === f.planId && p.unidad === f.unidad), `${f.numero}: plan de su unidad`);
    assert.ok(f.broker && f.broker.nombre, `${f.numero}: broker`);
    assert.ok(V.ESTADOS[f.estado], `${f.numero}: estado ${f.estado}`);
  });
  assert.ok(estados.size >= 10, 'cubre los estados del circuito');
  assert.ok(!JSON.stringify(db.planes.concat(db.fichas)).match(/celsius|"mic"|\bMIC\b|Celsius/), 'sin los nombres anteriores (MIC como palabra: «GASTRONÓMICO» no cuenta)');
});

test('Fichas firmadas con el documento anterior (v2): siguen verificando al pedir, cargar y destruir la Clave Fiscal', () => {
  const adm = { id: 'u1', nombre: 'Ana Gómez', rol: 'auditor' };
  const bro = { id: 'b1', nombre: 'Broker Uno', rol: 'broker' };
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const ver = (fr) => fr.valor === sha(fr.texto);
  // Las dos formas del circuito anterior: autogestión tildada, o la clave cargada desde el inicio
  const viejas = [{ autogestion: true }, { autogestion: false, tieneClave: true, clave: { alg: 'AES-256-GCM', datos: 'vieja' } }];
  for (const arca of viejas) {
    const db = modelo.baseVacia();
    db.planes.push(...planes());
    const f = fichaBase({ estado: 'traspaso', broker: { id: 'b1', nombre: 'Broker Uno' }, enviadaEn: '2026-10-20T12:00:00.000Z', arca: JSON.parse(JSON.stringify(arca)) });
    // En el circuito anterior la edad se tipeaba y entraba en lo firmado
    f.titular.edad = 35;
    f.familiares[0].edad = 8;
    db.fichas.push(f);
    // Eslabones como los guardaba la versión anterior: sin «docVersion», sobre el documento v2
    let anterior = '0'.repeat(64);
    ['afiliado', 'auditora', 'medico'].forEach((etapa, i) => {
      const datos = { fichaId: f.id, etapa, hashDocumento: V.hashFicha(db, f, 2), hashEvidencia: V.hashEvidencia(null), hashAnterior: anterior, firmadoEn: `2026-11-0${i + 1}T10:00:00.000Z` };
      const fr = Object.assign(datos, { id: `v2-${i + 1}`, orden: i + 1, texto: V.textoFirma(datos), evidencia: null });
      fr.valor = sha(fr.texto);
      fr.hashEslabon = V.hashEslabon(fr);
      db.firmasFicha.push(fr);
      anterior = fr.hashEslabon;
    });
    const valida = (msg) => { const v = V.verificarCadena(db, f, ver); assert.equal(v.valida, true, `${msg} (${arca.autogestion ? 'autogestión' : 'con clave'})`); return v; };
    assert.ok(valida('recién firmada').eslabones.every((x) => x.docVersion === 2));
    // Administración pide la Clave Fiscal: se guarda lo que se firmó y la clave vieja se destruye
    assert.equal(V.solicitarClave(f, adm).habiaClave, !arca.autogestion);
    assert.equal(f.arca.autogestionFirmada, arca.autogestion);
    assert.equal(f.arca.clave, null);
    valida('después de pedir la clave');
    // El broker contesta lo contrario de lo que se firmó: lo firmado no cambia
    V.cargarClave(f, bro, arca.autogestion ? { cifrada: { alg: 'AES-256-GCM', datos: 'nueva' } } : { autogestion: true });
    assert.equal(f.arca.autogestion, !arca.autogestion);
    valida('después de cargarla');
    // Se envía el QR: la clave se destruye y la gestión termina
    Object.assign(f.arca, { clave: null, tieneClave: false, purgadaEn: '2026-11-05T10:00:00.000Z', estado: 'finalizada', qr: { enviadoEn: '2026-11-05T10:00:00.000Z' } });
    valida('después del QR');
    // Lo que sí estaba firmado en la v2 (por ejemplo, la edad tipeada) sigue protegido
    f.titular.edad = 36;
    assert.equal(V.verificarCadena(db, f, ver).valida, false, 'un cambio en lo firmado invalida la cadena');
    f.titular.edad = 35;
    valida('vuelto atrás');
  }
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
let server, chat, credenciales, eventos, esperarRegistro, _db;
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
/** Ficha tal como la carga el broker en el portal (titular con domicilio completo, familia, DDJJ Sí/No). Sin Clave Fiscal: se pide en el Estado 4. */
function fichaCarga(o = {}) {
  const titular = Object.assign({ nombre: 'Laura', apellido: 'Fernández', dni: '30111222', cuit: cuit('27', '30111222'), nacimiento: nac(35), nacionalidad: 'Argentina', domicilio: 'Av. Rivadavia 1234', localidad: 'CABA', provincia: 'Ciudad Autónoma de Buenos Aires', codigoPostal: 'C1406GLN', email: 'laura@example.com', celular: '11 4226-8639' }, o.titular || {});
  const familiares = o.familiares || [{ id: 'fam1', nombre: 'Juan', apellido: 'Fernández', dni: '50123456', nacimiento: nac(8), vinculo: 'Hijo/a' }];
  const personas = { titular: { respuestas: respuestas(o.siTitular || {}) } };
  familiares.forEach((x) => { personas[x.id] = { respuestas: respuestas() }; });
  const base = { unidad: 'care', modalidad: 'hibrido', planId: 'ph', modalidadPago: 'debito_credito', laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 40000, obraSocialActual: 'OSDE' } };
  const r = Object.assign(base, o, { titular, familiares, ddjj: { completada: true, personas } });
  delete r.siTitular;
  return r;
}
/* MP4 mínimo (ISO BMFF): con una pista de video es una videollamada; solo con audio, no */
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const caja = (tipo, ...hijos) => { const cuerpo = Buffer.concat(hijos); return Buffer.concat([u32(8 + cuerpo.length), Buffer.from(tipo, 'latin1'), cuerpo]); };
const pistaMp4 = (manejador) => caja('trak', caja('mdia', caja('hdlr', Buffer.alloc(8), Buffer.from(manejador, 'latin1'), Buffer.alloc(12)), caja('minf', caja(manejador === 'vide' ? 'vmhd' : 'smhd', Buffer.alloc(12)))));
const mp4 = (manejador, relleno = Buffer.alloc(64, 1)) => Buffer.concat([caja('ftyp', Buffer.from('isom', 'latin1'), u32(512), Buffer.from('isomiso2mp41', 'latin1')), caja('moov', caja('mvhd', Buffer.alloc(100)), pistaMp4(manejador)), caja('mdat', relleno)]);
const JPG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
/** Control completo del Estado 1 (el servidor exige el que corresponde a cada Ficha). */
const CONTROL = { documentos: true, identidad: true, aportes: true, vinculos: true, ddjj: true, predictamen: true };
const TEL = require('../js/core/telefonica.js');
/** El cuestionario completo de la auditoría telefónica: control «Verificado»; salud, lo que declara la DDJJ. */
const respuestasTel = (f) => {
  const vig = V.ddjjVigente(f);
  const declara = (temas) => V.personasDe(f).some((p) => { const r = (((vig.personas || {})[p.clave]) || {}).respuestas || {}; return temas.some((q) => r[q] && r[q].si); });
  const out = {};
  TEL.preguntasPara(f, TEL.config({})).forEach((q) => { out[q.id] = { valor: q.tipo === 'salud' ? (declara(q.ddjj || []) ? 'si' : 'no') : 'verificado', aclaracion: '' }; });
  return out;
};
const chatNucleo = require('../js/core/chat.js');

test('servidor: Híbrido de punta a punta con override y Clave Fiscal tardía, Directo con el Médico Auditor, Único con la videollamada del broker y autogestión, Rechazada con lista negra y bot en el chat del broker', async (t) => {
  await new Promise((r) => receptor.listen(0, '127.0.0.1', r));
  process.env.SALUD_WEBHOOKS_URLS = `http://127.0.0.1:${receptor.address().port}/care`;
  ({ server, chat, credenciales, eventos, esperarRegistro, _db } = require('../server/server.js'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); eventos.cerrar(); server.closeAllConnections(); server.close(); receptor.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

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
  // Aporte mínimo PMO: lo ven todos (el broker, la regla); lo cambian solo Comercial y ventas y Dirección, con quién y cuándo
  assert.equal((await pedir(bro1, '/api/fichas/aporte-minimo')).data.aporteMinimo.monto, 17000, 'por defecto, $ 17.000');
  assert.equal((await pedir(bro1, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 1000 } })).status, 403, 'el broker no lo cambia');
  assert.equal((await pedir(aud, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 1000 } })).status, 403, 'Auditoría tampoco');
  assert.equal((await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 0 } })).status, 400);
  const am = await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 18500 } });
  assert.equal(am.status, 200, JSON.stringify(am.data));
  assert.deepEqual([am.data.aporteMinimo.monto, am.data.aporteMinimo.actualizadoPor.nombre, !!am.data.aporteMinimo.actualizadoEn], [18500, 'Comercial', true]);
  const cfg = JSON.parse(JSON.stringify(_db().config));
  cfg.ventas = Object.assign({}, cfg.ventas, { aporteMinimoPmo: 1 });
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'config', config: cfg }] } })).status, 200);
  assert.equal((await pedir(bro1, '/api/datos')).data.config.ventas.aporteMinimoPmo.monto, 18500, 'guardar la configuración general no lo pisa; el broker ve el vigente');
  assert.equal((await pedir(admin, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 17000 } })).data.aporteMinimo.actualizadoPor.nombre, 'Diego Andrés Romano', 'Dirección también lo cambia');
  // El broker recibe solo la regla: ni quién la cambió ni el historial (tampoco con los datos generales)
  assert.deepEqual((await pedir(bro1, '/api/fichas/aporte-minimo')).data.aporteMinimo, { monto: 17000 });
  assert.deepEqual((await pedir(bro1, '/api/datos')).data.config.ventas.aporteMinimoPmo, { monto: 17000 });
  assert.ok((await pedir(com, '/api/fichas/aporte-minimo')).data.aporteMinimo.historial.length >= 2, 'Comercial ve el historial');
  // «17.000» son diecisiete mil; 17 es un error de tipeo
  assert.equal((await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: '17.000' } })).data.aporteMinimo.monto, 17000);
  assert.equal((await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: 17 } })).status, 400);
  // Sin cuerpo, un error que se entiende (no un error del servidor); el mismo monto no se registra ni pisa quién lo cambió
  assert.match((await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: null })).data.error, /Indicá el monto en pesos/);
  const am0 = JSON.parse(JSON.stringify(_db().config.ventas.aporteMinimoPmo));
  const amIgual = await pedir(com, '/api/fichas/aporte-minimo', { method: 'PUT', json: { monto: '$ 17.000' } });
  assert.equal(amIgual.data.sinCambios, true);
  assert.deepEqual(_db().config.ventas.aporteMinimoPmo, am0, 'sin cambios: ni historial nuevo ni otra fecha');
  /** Avisos del bot que el broker ve en su canal privado. */
  const avisos = async (cookie, brokerId) => (await pedir(cookie, `/api/chat/conversaciones/${chatNucleo.idCanalBroker(brokerId)}/mensajes?limite=200`)).data.mensajes.filter((m) => m.tipo === 'bot');
  const docs = async (cookie, id, tipos) => { for (const tipo of tipos) assert.equal((await subir(cookie, id, tipo, pdf(tipo))).status, 201, tipo); };
  const previo = (cookie, tipo, buf, mime = 'image/jpeg') => pedir(cookie, `/api/fichas/previos?tipo=${tipo}&nombre=${tipo}.jpg`, { method: 'POST', body: buf, headers: { 'Content-Type': mime } });

  // 1. Nueva Ficha: el DNI (frente y dorso) se sube y se lee ANTES de guardar; queda en espera, a nombre del broker
  const pf = await previo(bro1, 'dni_frente', JPG);
  assert.equal(pf.status, 201, JSON.stringify(pf.data));
  const pd = await previo(bro1, 'dni_dorso', JPG);
  assert.equal((await previo(bro1, 'grabacion_auditoria', JPG)).status, 400, 'lo interno no se sube en espera');
  assert.match((await previo(bro1, 'consentimiento', crypto.randomBytes(500), 'audio/mpeg')).data.error, /Es un audio/);
  assert.equal((await pedir(bro2, `/api/fichas/previos/${pf.data.previo.id}`)).status, 404, 'otro broker no ve el archivo en espera');
  for (let i = 0; i < 40; i++) { if ((await pedir(bro1, `/api/fichas/previos/${pf.data.previo.id}`)).data.previo.estadoLectura !== 'pendiente') break; await new Promise((r) => setTimeout(r, 25)); }
  assert.equal((await pedir(bro1, `/api/fichas/previos/${pf.data.previo.id}`)).data.previo.estadoLectura, 'sin_ia', 'sin IA configurada, lo dice (no queda «leyendo»)');
  assert.match((await pedir(bro2, '/api/fichas', { json: fichaCarga({ titular: { dni: '31222333', cuit: cuit('20', '31222333') }, previos: [pf.data.previo.id] }) })).data.error, /ya no está disponible/, 'nadie adjunta archivos de otro broker');
  // Alta: edad calculada (la tipeada no cuenta), sin Clave Fiscal (un cliente viejo que la manda se ignora) y el DNI adjunto
  const c = await pedir(bro1, '/api/fichas', { json: fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { edad: 40 }, arca: { autogestion: false, clave: 'ClaveFiscal2026' }, previos: [pf.data.previo.id, pd.data.previo.id], tarjeta: { numero: '4111111111111111', cvv: '123' }, cbu: '0170099220000067797370' }) });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const id = c.data.ficha.id;
  assert.equal(c.data.ficha.numero, 'FI-000001');
  assert.deepEqual(c.data.ficha.documentos.map((d) => `${d.tipo}:${d.estadoLectura}`), ['dni_frente:sin_ia', 'dni_dorso:sin_ia']);
  assert.equal((await pedir(bro1, `/api/fichas/previos/${pf.data.previo.id}`)).status, 404, 'ya no está en espera: es de la Ficha');
  const interna = _db().fichas[0];
  assert.equal(interna.titular.edad, 35, 'la edad sale de la fecha de nacimiento');
  assert.equal(interna.familiares[0].edad, 8);
  assert.deepEqual([interna.titular.provincia, interna.titular.codigoPostal, interna.titular.pais], ['Ciudad Autónoma de Buenos Aires', 'C1406GLN', 'Argentina'], 'País «Argentina» por defecto');
  assert.equal(interna.arca, undefined, 'la Clave Fiscal no se pide en la carga');
  assert.ok(!JSON.stringify(_db()).includes('ClaveFiscal2026'));
  // Medio de pago: solo la modalidad (ni tarjeta, ni código de seguridad, ni CBU); obra social: la del padrón RNAS
  assert.ok(!/4111111111111111|0170099220000067797370/.test(JSON.stringify(_db())), 'el broker solo indica la modalidad: ni tarjeta ni CBU se guardan');
  assert.equal(interna.modalidadPago, 'debito_credito');
  assert.deepEqual([interna.laboral.rnas_tipo, interna.laboral.rnas_codigo, interna.laboral.rnas_sigla], ['rnas', '400800', 'OSDE'], 'el texto «OSDE» de un cliente anterior se normaliza al padrón');
  const osMala = await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga({ laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 40000, rnas_tipo: 'rnas', rnas_codigo: '999999' } }) });
  assert.deepEqual([osMala.status, /no está en el padrón RNAS/.test(osMala.data.error)], [400, true], 'un código que no está en el padrón no se acepta');
  assert.equal(_db().fichas[0].laboral.rnas_codigo, '400800', 'y no se guardó nada');
  assert.equal((await pedir(aud, `/api/fichas/${id}/enlace-pago`, { json: {} })).status, 409, 'el enlace de pago, recién con la Ficha Aprobada');
  assert.equal(V.estadoArca(c.data.ficha), 'no_solicitada', 'el bloque de la Clave Fiscal todavía no se muestra');
  assert.equal((await pedir(com, '/api/fichas', { json: fichaCarga() })).status, 403, 'Comercial ve el embudo pero no carga Fichas');
  const sinDocs = await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} });
  assert.equal(sinDocs.status, 400);
  assert.deepEqual(sinDocs.data.problemas, ['Falta subir: Partidas (nacimiento, matrimonio o convivencia).', 'Falta subir: CODEM.', 'Falta subir: Sábana de aportes.', 'Falta subir: CDIL.', 'Falta subir: Certificación negativa.'], 'ni el DNI de los familiares ni la videollamada frenan el envío');
  await docs(bro1, id, ['partida', 'codem', 'sabana', 'sabana', 'cdil', 'cert_negativa']);
  // Videollamada de respaldo: solo video (se mira el contenido, no la extensión)
  assert.match((await subir(bro1, id, 'consentimiento', pdf('no es video'))).data.error, /videollamada grabada/);
  assert.match((await subir(bro1, id, 'consentimiento', crypto.randomBytes(2000), 'audio/mpeg')).data.error, /Es un audio/);
  assert.match((await subir(bro1, id, 'consentimiento', mp4('soun'), 'video/mp4')).data.error, /no tiene imagen/, 'un audio con formato de video no pasa');
  assert.match((await subir(bro1, id, 'consentimiento', crypto.randomBytes(5000), 'video/mp4')).data.error, /No se reconoce como video/);
  const video = mp4('vide', crypto.randomBytes(3 * 1024 * 1024));
  const sv = await subir(bro1, id, 'consentimiento', video, 'video/mp4');
  assert.equal(sv.status, 201, JSON.stringify(sv.data));
  assert.equal(sv.data.documento.sha256, crypto.createHash('sha256').update(video).digest('hex'), 'archivo pesado por streaming con su hash');
  assert.equal((await subir(bro1, id, 'consentimiento', mp4('vide'), 'application/octet-stream')).data.documento.mime, 'video/mp4', 'sin tipo declarado: se deduce del contenido');
  assert.equal((await subir(bro1, id, 'grabacion_auditoria', video, 'video/mp4')).status, 403, 'la grabación de auditoría no la sube el broker');
  assert.equal((await subir(bro1, id, 'qr_arca', pdf('qr'))).status, 403, 'el QR de ARCA tampoco');
  assert.equal((await subir(bro1, id, 'codem', crypto.randomBytes(100), 'audio/mpeg')).status, 400, 'un audio no es un CODEM');
  assert.equal((await pedir(bro2, `/api/fichas/${id}`)).status, 404, 'otro broker no la ve');

  // 2. Ingresada: bloqueada para el broker, asignada por turno, y el bot le avisa en su canal privado
  const env = await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} });
  assert.equal(env.status, 200, JSON.stringify(env.data));
  assert.equal(env.data.ficha.estado, 'enviada');
  assert.equal(env.data.ficha.preDictamen, undefined, 'el broker no ve el pre-dictamen');
  assert.ok(_db().fichas[0].asignadaA, 'asignada por turno');
  assert.ok(!JSON.stringify(env.data.ficha).includes('Auditora'), 'el broker no ve a qué auditora se asignó');
  assert.equal((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga() })).status, 409, 'enviada: no se edita');
  const vistaBroker = (await pedir(bro1, '/api/datos')).data;
  assert.equal(vistaBroker.fichas.length, 1);
  assert.equal(vistaBroker.listaNegra.length, 0);
  assert.equal(vistaBroker.motivosFicha.length, 0, 'el catálogo de motivos es interno');
  assert.equal((await pedir(admin, '/api/datos')).data.previosFicha, undefined, 'los archivos en espera no viajan con los datos');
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
  assert.equal((await pedir(aud, '/api/fichas/motivos')).data.motivos.filter((x) => x.tipo === 'observada').length, 10, '9 precargados (sin «Clave Fiscal incorrecta»: se vuelve a pedir) + 1');
  assert.equal((await pedir(admin, `/api/fichas/motivos/${nm.data.motivo.id}`, { method: 'DELETE' })).status, 405, 'los motivos no se borran, se desactivan');
  assert.match((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'observar', motivo: 'Escribo cualquier cosa' } })).data.error, /Elegí un motivo de la lista/);
  // Al observar, la administrativa tilda qué puede corregir el broker (lo inválido se descarta)
  assert.equal((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'observar', motivoId: nm.data.motivo.id, permisos: ['titular', 'ddjj', 'unidad', 'inventado'] } })).data.ficha.estado, 'observada');
  assert.deepEqual(_db().fichas[0].observacion.permisos, ['titular', 'ddjj'], 'la unidad y el plan no se habilitan nunca');
  assert.ok(_db().fichas[0].historial.some((h) => h.accion === 'Correcciones habilitadas' && h.detalle === 'Datos del titular y Pre-auditoría de la DDJJ de salud'));
  const obs = (await pedir(bro1, `/api/fichas/${id}`)).data.ficha;
  assert.deepEqual(Object.keys(obs.observacion).sort(), ['comentario', 'en', 'motivo', 'motivoId', 'permisos'], 'el broker ve el motivo y qué puede corregir, no quién observó');
  assert.deepEqual(obs.observacion.permisos, ['titular', 'ddjj']);
  assert.ok(obs.historial.some((h) => h.accion === 'Correcciones habilitadas' && h.por === 'Equipo Comercial' && /Datos del titular/.test(h.detalle)), 'el broker ve qué le habilitaron, sin el nombre de la administrativa');
  av = await avisos(bro1, ids.bro1);
  assert.equal(av.at(-1).texto.split('\n').at(-1), `Motivo / Detalle: Falta el recibo de sueldo · ${V.AVISO_SIN_COMENTARIO}`);
  // Observada: lo no habilitado queda bloqueado (un documento que no tildaron, el titular sin nombre o con un CUIT ajeno)
  assert.equal((await subir(bro1, id, 'codem', pdf('otro codem'))).status, 409, 'el CODEM no estaba habilitado');
  assert.match((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { nombre: '' } }) })).data.error, /no pueden quedar vacíos/);
  assert.match((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { cuit: cuit('20', '99888777') } }) })).data.error, /no corresponde a su DNI/);
  assert.equal(_db().fichas[0].titular.nombre, 'Laura', 'el rechazo no tocó nada');
  // Corrige lo habilitado; de lo demás que mande no se toma nada (ni el plan, ni la familia, ni el aporte)
  const corr = await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: fichaCarga({ modalidad: 'directo', planId: 'pd', siTitular: { cardio: 'Hipertensión controlada' }, titular: { domicilio: 'Av. Rivadavia 4321' }, laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 99999, obraSocialActual: 'OSDE' }, familiares: [{ id: 'fam1', nombre: 'Juana', apellido: 'Fernández', dni: '50123456', nacimiento: nac(8), vinculo: 'Hijo/a' }] }) });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  assert.equal(corr.data.ficha.modalidad, 'hibrido', 'en una corrección el plan no cambia');
  assert.deepEqual([_db().fichas[0].titular.domicilio, _db().fichas[0].laboral.aportePerCapita, _db().fichas[0].familiares[0].nombre], ['Av. Rivadavia 4321', 40000, 'Juan'], 'solo cambió lo habilitado');
  // «Cambiar lo que puede corregir»: Auditoría sí; el broker y Comercial, no
  assert.equal((await pedir(bro1, `/api/fichas/${id}/permisos`, { json: { permisos: ['grupo'] } })).status, 403);
  assert.equal((await pedir(com, `/api/fichas/${id}/permisos`, { json: { permisos: ['grupo'] } })).status, 403);
  const cp = await pedir(aud, `/api/fichas/${id}/permisos`, { json: { permisos: ['titular', 'ddjj', 'doc:codem'] } });
  assert.equal(cp.status, 200, JSON.stringify(cp.data));
  assert.deepEqual(cp.data.ficha.observacion.permisos, ['titular', 'ddjj', 'doc:codem']);
  assert.equal(cp.data.ficha.observacion.permisosPor.nombre, 'Auditora Mañana');
  assert.equal((await subir(bro1, id, 'codem', pdf('codem nuevo'))).status, 201, 'ahora sí: lo habilitaron');
  // Si Auditoría sacó el permiso de la sección que el broker tenía abierta, lo de esa sección no se guarda y se le avisa
  const ya = await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: Object.assign(fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { domicilio: 'Av. Rivadavia 4321' }, laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 41000, obraSocialActual: 'OSDE' } }), { seccion: 'laboral' }) });
  assert.equal(ya.status, 409);
  assert.equal(ya.data.error, V.seccionYaNoHabilitada('laboral'));
  assert.equal(_db().fichas[0].laboral.aportePerCapita, 40000);
  assert.equal((await pedir(bro1, `/api/fichas/${id}`, { method: 'PUT', json: Object.assign(fichaCarga({ siTitular: { cardio: 'Hipertensión controlada' }, titular: { domicilio: 'Av. Rivadavia 4321' } }), { seccion: 'titular' }) })).status, 200, 'la que sigue habilitada, sí');
  assert.ok(corr.data.ficha.historial.some((h) => h.accion === 'Datos corregidos tras la observación' && h.por === 'Broker Uno'));
  assert.equal((await pedir(bro1, `/api/fichas/${id}/enviar`, { json: {} })).data.ficha.estado, 'en_auditoria', 'reenviada con datos corregidos: vuelve al Estado 1');
  // Aprobar el Estado 1 exige el control completo; queda quién lo aprobó y la huella de lo aprobado
  assert.match((await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'aprobar', checklist: { documentos: true } } })).data.error, /tildá todo el control/);
  const e1 = await pedir(aud, `/api/fichas/${id}/fase1`, { json: { resultado: 'aprobar', checklist: CONTROL } });
  assert.equal(e1.data.ficha.estado, 'auditoria_telefonica', 'Híbrido: lleva auditoría telefónica');
  assert.equal(e1.data.firma, null, 'el contrato sale después de la llamada');
  assert.equal(e1.data.ficha.auditoria.auditora.nombre, 'Auditora Mañana');
  assert.match(e1.data.ficha.auditoria.hashDocumento, /^[0-9a-f]{64}$/);

  // 4. Estado 2: auditoría telefónica con el cuestionario de la empresa y la grabación, que queda en el legajo para siempre
  const g = await subir(aud, id, 'grabacion_auditoria', crypto.randomBytes(200000), 'audio/mpeg');
  assert.equal(g.status, 201);
  const fTel = () => _db().fichas.find((x) => x.id === id);
  const resp = respuestasTel(fTel());
  const unaMenos = Object.assign({}, resp);
  delete unaMenos[Object.keys(unaMenos)[0]];
  assert.equal((await pedir(aud, `/api/fichas/${id}/tel-guardar`, { json: { origenAuditoria: 'auditora_humana', respuestas: unaMenos, comentarios: 'Respondió sin dudas.' } })).status, 200);
  assert.match((await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { resultado: 'conforme' } })).data.error, /Respondé la pregunta que falta/);
  const tel = await pedir(aud, `/api/fichas/${id}/telefonica`, { json: { resultado: 'conforme', avance: { respuestas: resp } } });
  assert.equal(tel.status, 200, JSON.stringify(tel.data));
  assert.equal(tel.data.ficha.estado, 'firma_afiliado');
  assert.match(tel.data.cierre.hash, /^[0-9a-f]{64}$/);
  assert.equal(tel.data.cierre.por.nombre, 'Auditora Mañana');
  assert.equal(tel.data.cierre.evidenciaId, g.data.documento.id, 'la grabación queda sellada en el cierre');
  assert.equal(TEL.verificarCierre(fTel()).valido, true);
  assert.ok(TEL.vigente(fTel()).informeIA, 'el informe orientativo queda adjunto al cerrar');
  assert.equal((await pedir(admin, `/api/fichas/${id}/documentos/${g.data.documento.id}`, { method: 'DELETE' })).status, 403, 'nadie borra la grabación, ni Dirección');

  // 5. Contrato + DDJJ: salen solos al afiliado; Sí/No por integrante, «Otras declaraciones» obligatoria, aclaración y hash con IP y dispositivo
  assert.deepEqual(tel.data.firma.canales, ['email'], 'envío automático');
  const token = tel.data.firma.link.split('#')[1];
  assert.match(emails.at(-1).texto, /firma\.html#/);
  assert.ok(_db().fichas[0].historial.some((h) => h.accion === 'Contrato y DDJJ enviados al afiliado' && h.por === 'Sistema'));
  assert.equal((await pedir(admin, `/api/fichas/${id}/documentos/${tel.data.firma.documentos[0].id}`, { method: 'DELETE' })).status, 403, 'el contrato no se borra');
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
  const fi = (await pedir(aud, `/api/fichas/${id}`)).data.ficha.firmaAfiliado;
  assert.ok(fi.tokenHash === undefined && fi.otp.hash === undefined && fi.otp.sal === undefined, 'ni Auditoría recibe el código ni el enlace');
  assert.equal(_db().fichas[0].firmaAfiliado.otp.alg, 'hmac', 'el código se guarda con HMAC (no se puede probar fuera del servidor)');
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
  assert.equal(vistaB.telefonica.auditora, undefined, 'ni quién hizo la llamada');

  // 6. Estado 3: sello de la auditora y override del Administrador Principal (con su hash, a su nombre)
  assert.equal((await pedir(aud, '/api/firmas/clave', { json: { pin: '246810' } })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '000000' } })).status, 400, 'PIN incorrecto');
  assert.equal((await pedir(aud, `/api/fichas/${id}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(aud, `/api/fichas/${id}/override`, { json: { pin: '246810', motivoId: 'fuera_horario' } })).status, 403, 'el override es solo del Administrador Principal');
  assert.equal((await pedir(admin, '/api/firmas/clave', { json: { pin: '975310' } })).status, 200);
  assert.match((await pedir(admin, `/api/fichas/${id}/override`, { json: { pin: '975310', motivoId: 'caso_simple' } })).data.error, /preexistencias/);
  const ov = await pedir(admin, `/api/fichas/${id}/override`, { json: { pin: '975310', motivoId: 'fuera_horario', comentario: 'Médico de licencia hasta el lunes' } });
  assert.equal(ov.status, 200, JSON.stringify(ov.data));
  assert.equal(ov.data.ficha.estado, 'traspaso', 'Estado 4: vuelve a Administración');
  assert.equal(ov.data.firma.firmante.nombre, 'Diego Andrés Romano');
  assert.equal(ov.data.firma.etapa, 'override');
  const ver = await pedir(aud, `/api/fichas/${id}/verificar`);
  assert.equal(ver.data.valida, true);
  assert.equal(ver.data.override, true);
  assert.deepEqual(ver.data.eslabones.map((x) => x.etapa), ['afiliado', 'auditora', 'override']);

  // 7. Estado 4: Administración pide la Clave Fiscal; el broker recibe el aviso y recién ahí la carga
  assert.match((await subir(aud, id, 'qr_arca', PNG, 'image/png')).data.error, /Solicitar Clave Fiscal/, 'sin la clave no hay QR');
  assert.match((await pedir(bro1, `/api/fichas/${id}/clave-fiscal`, { json: { clave: 'ClaveFiscal2026' } })).data.error, /todavía no pidió/, 'el broker no la carga si no se la pidieron');
  assert.equal((await pedir(com, `/api/fichas/${id}/solicitar-clave`, { json: {} })).status, 403, 'la pide Administración');
  const sc = await pedir(aud, `/api/fichas/${id}/solicitar-clave`, { json: { comentario: 'Necesitamos la clave para el traspaso' } });
  assert.equal(sc.status, 200, JSON.stringify(sc.data));
  assert.equal(sc.data.ficha.estado, 'clave_fiscal');
  av = await avisos(bro1, ids.bro1);
  assert.match(av.at(-1).texto, /Nuevo Estado: 🔵 Clave Fiscal solicitada: completala$/, 'aviso en el chat del broker');
  const enClave = (await pedir(bro1, `/api/fichas/${id}`)).data.ficha;
  assert.equal(enClave.arca.estado, 'solicitada', 'se habilita el bloque en la Ficha del broker');
  assert.equal(enClave.arca.comentario, 'Necesitamos la clave para el traspaso');
  assert.ok(enClave.historial.some((h) => h.accion === 'Clave Fiscal solicitada' && h.por === 'Equipo Comercial'));
  assert.equal((await pedir(bro2, `/api/fichas/${id}/clave-fiscal`, { json: { clave: 'ClaveFiscal2026' } })).status, 404, 'otro broker no');
  assert.match((await pedir(bro1, `/api/fichas/${id}/clave-fiscal`, { json: { clave: 'corta' } })).data.error, /entre 8 y 64/);
  const cl = await pedir(bro1, `/api/fichas/${id}/clave-fiscal`, { json: { clave: 'ClaveFiscal2026' } });
  assert.equal(cl.status, 200, JSON.stringify(cl.data));
  assert.equal(cl.data.ficha.estado, 'traspaso', 'vuelve a Administración para el QR');
  assert.equal(cl.data.ficha.arca.estado, 'cargada');
  assert.equal(cl.data.ficha.arca.tieneClave, true, 'el broker sabe que la cargó, nunca la ve');
  assert.equal(cl.data.ficha.arca.clave, undefined);
  assert.equal(_db().fichas[0].arca.clave.alg, 'AES-256-GCM');
  assert.ok(!JSON.stringify(_db()).includes('ClaveFiscal2026'), 'la clave no queda en texto plano en la base');
  assert.equal((await pedir(com, '/api/datos')).data.fichas[0].arca.clave, undefined, 'ni Comercial la recibe en sus datos');
  assert.equal((await pedir(bro1, `/api/fichas/${id}/clave-fiscal`, { json: { autogestion: true } })).status, 409, 'una vez enviada, no se cambia (Administración la puede volver a pedir)');
  // Consulta (solo Administración, con motivo) y QR de ARCA con el aviso de cambio de clave
  assert.equal((await pedir(com, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Para el trámite' } })).status, 403);
  assert.equal((await pedir(aud, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Gestión del traspaso en ARCA' } })).data.clave, 'ClaveFiscal2026');
  const qr = await subir(aud, id, 'qr_arca', PNG, 'image/png');
  assert.equal(qr.status, 201, JSON.stringify(qr.data));
  assert.equal(qr.data.qr.conAvisoClave, true);
  assert.equal(qr.data.ficha.estado, 'por_aprobar');
  assert.match(emails.at(-1).texto, /Ya podés cambiar tu Clave Fiscal/);
  const linkQr = emails.at(-1).texto.match(/\/api\/qr-arca\/[\w-]+/)[0];
  assert.equal((await fetch(BASE + linkQr)).status, 200, 'el afiliado abre su QR');
  assert.equal(_db().fichas[0].arca.clave, null, 'terminada la gestión, la clave cifrada se destruye');
  assert.equal(_db().fichas[0].arca.estado, 'finalizada');
  assert.match((await pedir(aud, `/api/fichas/${id}/clave-arca`, { json: { motivo: 'Consulta posterior' } })).data.error, /ya se destruyó/);
  assert.match((await pedir(aud, `/api/fichas/${id}/reiniciar-firmas`, { json: { motivo: 'Quiero reiniciar' } })).data.error, /override/, 'las firmas del override las reinicia solo el Administrador Principal');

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
  // Génesis Híbrido: la credencial espera QR + contrato + 1.ª cuota. Sin la cuota, el alta queda pendiente
  assert.equal(_db().credenciales.filter((x) => x.afiliadoId === afi.id).length, 0, 'sin la 1.ª cuota todavía no hay credenciales');
  assert.equal(ap.data.evento.entregas.find((x) => x.destino === 'interno:credenciales').resultado.falta, 'Esperando acreditación de 1.ª cuota');
  assert.equal((await pedir(aud, `/api/credenciales/altas/${afi.id}/cuota`, { json: {} })).status, 403, 'Auditoría comercial no opera Credenciales');
  const cuota = await pedir(admin, `/api/credenciales/altas/${afi.id}/cuota`, { json: { medio: 'Mercado Pago', referencia: 'MP-0001' } });
  assert.equal(cuota.status, 200, JSON.stringify(cuota.data));
  assert.equal(cuota.data.activada, true, 'con la 1.ª cuota confirmada se activa el alta');
  const credsAfi = _db().credenciales.filter((x) => x.afiliadoId === afi.id);
  assert.ok(credsAfi.length >= 2, 'credenciales del titular y del hijo');
  assert.equal(credsAfi.find((x) => x.miembroId === afi.id).tipo, 'definitiva', 'el titular queda activo definitivo');
  assert.ok(credsAfi.some((x) => x.miembroId !== afi.id && x.tipo === 'provisoria' && x.provisoria.dias === 15), 'el hijo, provisoria por 15 días (le falta el DNI)');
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
  // Comisiones: las crea la aprobación y no se borran. Desde la API general solo se liquidan, de a un paso
  const opsCom = (ops) => pedir(admin, '/api/ops', { json: { ops } });
  const comAntes = JSON.stringify(_db().comisiones);
  assert.equal((await opsCom([{ op: 'insert', col: 'comisiones', rec: { id: 'com-trucha', fichaId: id, monto: 1, estado: 'a_liquidar' } }])).status, 400, 'nadie crea una comisión a mano');
  assert.equal((await opsCom([{ op: 'remove', col: 'comisiones', id: com1.id }])).status, 400, 'nadie borra una comisión');
  assert.equal((await opsCom([{ op: 'update', col: 'comisiones', id: com1.id, patch: { monto: 1 } }])).status, 400, 'el monto no se toca');
  assert.equal((await opsCom([{ op: 'update', col: 'comisiones', id: com1.id, patch: { estado: 'pagada' } }])).status, 400, 'no se paga sin liquidar');
  assert.equal(JSON.stringify(_db().comisiones), comAntes, 'los intentos rechazados no cambian nada');
  const liq = await opsCom([{ op: 'update', col: 'comisiones', id: com1.id, patch: { estado: 'liquidada', gastoId: 'g-com-1', liquidadaEn: '2026-12-19', actualizadoEn: new Date().toISOString() } }]);
  assert.equal(liq.status, 200, JSON.stringify(liq.data));
  assert.equal((await opsCom([{ op: 'update', col: 'comisiones', id: com1.id, patch: { estado: 'a_liquidar' } }])).status, 400, 'una liquidada no vuelve atrás');
  assert.equal((await opsCom([{ op: 'update', col: 'comisiones', id: com1.id, patch: { estado: 'pagada' } }])).status, 200, 'de liquidada a pagada');
  assert.equal(_db().comisiones.find((x) => x.id === com1.id).estado, 'pagada');
  assert.equal(_db().comisiones.find((x) => x.id === com1.id).monto, 8000 * 2 + 0.8 * 80000);
  // Registro de auditoría completo y avisos del bot en cada cambio
  const tr = _db().fichas[0].transiciones;
  assert.deepEqual(tr.map((x) => x.a), ['enviada', 'en_auditoria', 'observada', 'en_auditoria', 'auditoria_telefonica', 'firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'clave_fiscal', 'traspaso', 'por_aprobar', 'aprobada']);
  assert.ok(tr.every((x) => x.en && x.por && x.por.nombre));
  av = await avisos(bro1, ids.bro1);
  assert.equal(av.length, tr.length, 'un aviso del bot por cada cambio de estado');
  assert.match(av.at(-1).texto, /Nuevo Estado: 🟢 Aprobada$/);
  const fin = (await pedir(bro1, `/api/fichas/${id}`)).data;
  assert.equal(fin.ficha.override, undefined, 'el broker no ve el override');
  assert.equal(fin.trazabilidad, null, 'la trazabilidad con nombres es interna');
  assert.ok(!JSON.stringify(fin.ficha.historial).includes('Diego Andrés Romano'));
  // Trazabilidad del legajo: nombre y apellido de quien hizo cada cosa, fecha y hora, y hash
  const traz = (await pedir(aud, `/api/fichas/${id}`)).data.trazabilidad;
  const fila = (tz, fid) => tz.find((x) => x.id === fid) || {};
  assert.equal(fila(traz, 'carga').texto, 'Ficha cargada por el broker: Broker Uno');
  assert.equal(fila(traz, 'documental').texto, 'Documentación aprobada por: Auditora Mañana');
  assert.equal(fila(traz, 'documental').hash, e1.data.ficha.auditoria.hashDocumento);
  assert.equal(fila(traz, 'telefonica').texto, 'Auditoría telefónica realizada por: Auditora Mañana');
  assert.equal(fila(traz, 'telefonica').hash, tel.data.cierre.hash, 'el hash del cierre de la auditoría');
  assert.equal(fila(traz, `video-${sv.data.documento.id}`).texto, 'Videollamada aportada por el broker (Broker Uno)');
  assert.equal(fila(traz, 'afiliado').texto, 'Contrato y DDJJ firmados por el afiliado: Laura Fernández');
  assert.equal(fila(traz, 'auditora').texto, 'Sello de la auditora: Auditora Mañana');
  assert.equal(fila(traz, 'medico').texto, 'Aprobado por Diego Andrés Romano — Gerencia');
  assert.equal(fila(traz, 'medico').hash, ov.data.firma.hashEslabon);
  assert.equal(fila(traz, 'clave-pedido-0').texto, 'Clave Fiscal solicitada por: Auditora Mañana');
  assert.equal(fila(traz, 'clave-carga').texto, 'Clave Fiscal cargada por el broker (Broker Uno)');
  assert.equal(fila(traz, 'clave-vista-0').texto, 'Clave Fiscal consultada por: Auditora Mañana');
  assert.equal(fila(traz, 'qr').texto, 'QR de ARCA enviado por: Auditora Mañana');
  assert.equal(fila(traz, 'cierre').texto, 'Cierre definitivo aprobado por: Auditora Mañana');
  assert.equal(fila(traz, 'cierre').hash, _db().fichas[0].hashCierre);
  assert.ok(traz.filter((x) => !x.pendiente && x.id !== 'clave-purga').every((x) => x.en && x.nombre), 'cada paso con nombre y fecha');
  // Medio de pago (Génesis): con la Ficha Aprobada, Administración envía el enlace seguro (simulado); no toca ARCA
  const arcaAntes = JSON.stringify(_db().fichas[0].arca);
  assert.equal((await pedir(bro1, `/api/fichas/${id}/enlace-pago`, { json: {} })).status, 403, 'el broker no lo envía');
  assert.equal((await pedir(aud, `/api/fichas/${id}/adhesion-pago`, { json: {} })).status, 409, 'primero el enlace');
  const ep = await pedir(aud, `/api/fichas/${id}/enlace-pago`, { json: {} });
  assert.equal(ep.status, 200, JSON.stringify(ep.data));
  assert.deepEqual([ep.data.simulado, ep.data.canales, V.adhesionPago(ep.data.ficha).estado], [true, ['whatsapp', 'email', 'app'], 'enlace_enviado']);
  assert.match(ep.data.mensaje.texto, /Nunca te vamos a pedir los datos de tu tarjeta ni tu CBU/);
  assert.equal(JSON.stringify(_db().fichas[0].arca), arcaAntes, 'no toca la Clave Fiscal ni el QR de ARCA');
  assert.equal(V.adhesionPago((await pedir(aud, `/api/fichas/${id}/adhesion-pago`, { json: {} })).data.ficha).estado, 'adherido');
  assert.equal((await pedir(aud, `/api/fichas/${id}/enlace-pago`, { json: {} })).status, 409, 'ya adherido');
  const trazPago = (await pedir(aud, `/api/fichas/${id}`)).data.trazabilidad;
  assert.equal(fila(trazPago, 'pago-enlace').texto, 'Enlace seguro de pago enviado por: Auditora Mañana');
  const pagoBroker = (await pedir(bro1, '/api/datos')).data.fichas.find((x) => x.id === id);
  assert.deepEqual([V.adhesionPago(pagoBroker).estado, JSON.stringify(pagoBroker.adhesionPago).includes('Auditora')], ['adherido', false], 'el broker ve el paso, no quién del equipo');

  // 10. Rechazada (rojo): motivo del catálogo; el CUIT y los DNI del grupo pasan a la lista negra, para siempre
  const otra = fichaCarga({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Pedro', apellido: 'Falso', dni: '28999888', cuit: cuit('20', '28999888'), nacimiento: nac(40), email: 'p@example.com', celular: '' }, familiares: [{ id: 'fam1', nombre: 'Ana', apellido: 'Falso', dni: '41222333', nacimiento: nac(38), vinculo: 'Cónyuge' }], laboral: {} });
  const c2 = await pedir(bro2, '/api/fichas', { json: otra });
  assert.equal(c2.status, 201, JSON.stringify(c2.data));
  const id2 = c2.data.ficha.id;
  assert.equal(V.estadoArca(c2.data.ficha), null, 'el Directo no pasa por ARCA');
  await docs(bro2, id2, ['dni_frente', 'dni_dorso', 'dni_familiar', 'partida']);
  assert.equal((await pedir(bro2, `/api/fichas/${id2}/enviar`, { json: {} })).status, 200);
  assert.match((await pedir(aud, `/api/fichas/${id2}/solicitar-clave`, { json: {} })).data.error, /no lleva traspaso/);
  assert.match((await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivoId: 'rec-adulterada', confirmar: 'no' } })).data.error, /RECHAZAR/);
  assert.match((await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivo: 'texto libre', confirmar: 'RECHAZAR' } })).data.error, /Elegí un motivo de la lista/);
  const na = await pedir(aud, `/api/fichas/${id2}/rechazar`, { json: { motivoId: 'rec-adulterada', comentario: 'La foto del DNI está editada', confirmar: 'RECHAZAR' } });
  assert.equal(na.status, 200);
  assert.deepEqual(_db().listaNegra.map((x) => `${x.tipo}:${x.valor}`).sort(), [`cuit:${cuit('20', '28999888')}`, 'dni:28999888', 'dni:41222333'].sort());
  const av2 = await avisos(bro2, ids.bro2);
  assert.equal(av2.at(-1).texto, `Afiliado: Pedro Falso\nCUIT: ${V.formatoCuit(cuit('20', '28999888'))}\nNuevo Estado: 🔴 Rechazada\nMotivo / Detalle: Documentación adulterada o apócrifa · La foto del DNI está editada`);
  assert.ok((await avisos(bro1, ids.bro1)).every((m) => m.ficha.fichaId === id), 'cada broker recibe solo los avisos de sus Fichas');
  const reintento = fichaCarga({ titular: { nombre: 'Ana', apellido: 'Falso', dni: '41222333', cuit: cuit('27', '41222333'), nacimiento: nac(38) }, familiares: [] });
  assert.equal((await pedir(bro1, '/api/fichas', { json: reintento })).status, 403, 'bloqueado aunque sea otra persona del grupo y otro broker');
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { cuit: cuit('23', '28999888') } })).data.bloqueado, true, 'el DNI dentro de otro CUIT');
  assert.equal((await pedir(bro1, '/api/fichas/verificar', { json: { dni: '12345678' } })).data.bloqueado, false);
  assert.equal((await pedir(bro2, '/api/datos')).data.fichas[0].estado, 'rechazada');
  assert.equal((await subir(bro2, id2, 'dni_familiar', pdf('tarde'))).status, 409, 'rechazada: no se agrega nada');
  assert.equal((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'remove', col: 'listaNegra', id: _db().listaNegra[0].id }] } })).status === 200, false, 'nadie borra la lista negra por la API');

  // 11. Génesis Directo: sin llamada; el contrato + DDJJ sale solo; aprobación del Médico Auditor y cierre sin QR
  const dir = fichaCarga({ modalidad: 'directo', planId: 'pd', titular: { nombre: 'Sol', apellido: 'Paz', dni: '35111999', cuit: cuit('27', '35111999'), nacimiento: nac(30), email: 's@example.com', celular: '' }, familiares: [], laboral: {} });
  const id3 = (await pedir(bro1, '/api/fichas', { json: dir })).data.ficha.id;
  await docs(bro1, id3, ['dni_frente', 'dni_dorso']);
  assert.equal((await pedir(bro1, `/api/fichas/${id3}/enviar`, { json: {} })).status, 200, 'sin videollamada: es opcional');
  const e3 = await pedir(aud, `/api/fichas/${id3}/fase1`, { json: { resultado: 'aprobar', checklist: { documentos: true, identidad: true, ddjj: true, predictamen: true } } });
  assert.equal(e3.data.ficha.estado, 'firma_afiliado', 'Directo: sin auditoría telefónica');
  const tk3 = e3.data.firma.link.split('#')[1];
  assert.match((await pedir(null, `/api/firma-afiliado/${tk3}`, { sinOrigen: true })).data.contrato.titulo, /Génesis Directo/);
  await pedir(null, `/api/firma-afiliado/${tk3}/codigo`, { method: 'POST', json: {}, sinOrigen: true });
  const fa3 = await pedir(null, `/api/firma-afiliado/${tk3}/firmar`, { json: { codigo: ultimoCodigo, acepto: true, trazo, dispositivo: disp, aclaracion: 'Sol Paz', ddjj: { personas: { titular: { respuestas: respuestas() } }, observaciones: 'Ninguna' } }, sinOrigen: true });
  assert.equal(fa3.status, 200, JSON.stringify(fa3.data));
  assert.equal((await pedir(aud, `/api/fichas/${id3}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, '/api/firmas/clave', { json: { pin: '135790', matricula: 'MN 99.999' } })).status, 200);
  assert.match((await pedir(med, `/api/fichas/${id3}/firmar`, { json: { pin: '135790' } })).data.error, /dictamen/);
  assert.equal((await pedir(med, `/api/fichas/${id3}/firmar`, { json: { pin: '135790', dictamen: 'apto' } })).data.ficha.estado, 'por_aprobar', 'Directo: salta el QR de ARCA');
  assert.equal((await subir(aud, id3, 'qr_arca', PNG, 'image/png')).status, 409);
  assert.equal((await pedir(aud, `/api/fichas/${id3}/aprobar`, { json: {} })).data.ficha.estado, 'aprobada');
  assert.deepEqual((await pedir(aud, `/api/fichas/${id3}/verificar`)).data.eslabones.map((x) => x.etapa), ['afiliado', 'auditora', 'medico']);
  const traz3 = (await pedir(aud, `/api/fichas/${id3}`)).data.trazabilidad;
  assert.equal(fila(traz3, 'medico').texto, 'Aprobado por el Médico Auditor: Dra. Médica Auditora (MN 99.999)');
  assert.match(fila(traz3, 'telefonica').texto, /no lleva auditoría telefónica/);
  // Una vez enviada, el broker ya no suma documentos (el DNI de los familiares lo suma el equipo)
  assert.equal((await subir(bro1, id3, 'dni_familiar', pdf('dni'))).status, 409, 'sin familiares no corresponde');

  // 12. Plan Único: la videollamada del broker como validación (la audita una auditora) y autogestión del afiliado
  const unico = fichaCarga({ modalidad: 'unico', planId: 'pu', titular: { nombre: 'Rosa', apellido: 'Díaz', dni: '33444555', cuit: cuit('27', '33444555'), nacimiento: nac(45), email: 'r@example.com', celular: '' } });
  const c4 = await pedir(bro1, '/api/fichas', { json: unico });
  assert.equal(c4.status, 201, JSON.stringify(c4.data));
  const id4 = c4.data.ficha.id;
  await docs(bro1, id4, ['dni_frente', 'dni_dorso', 'partida', 'codem', 'sabana', 'cdil', 'cert_negativa']);
  const v4 = await subir(bro1, id4, 'consentimiento', mp4('vide'), 'video/mp4');
  assert.equal(v4.status, 201);
  assert.equal((await pedir(bro1, `/api/fichas/${id4}/enviar`, { json: {} })).status, 200);
  assert.equal((await pedir(aud, `/api/fichas/${id4}/fase1`, { json: { resultado: 'aprobar', checklist: CONTROL } })).data.ficha.estado, 'auditoria_telefonica');
  assert.match((await pedir(aud, `/api/fichas/${id4}/tel-guardar`, { json: { origenAuditoria: 'videollamada_broker', videoId: 'otro' } })).data.error, /Elegí una videollamada que haya aportado el broker/);
  const t4 = await pedir(aud, `/api/fichas/${id4}/telefonica`, { json: { resultado: 'conforme', avance: { origenAuditoria: 'videollamada_broker', videoId: v4.data.documento.id, respuestas: respuestasTel(_db().fichas.find((x) => x.id === id4)) } } });
  assert.equal(t4.status, 200, JSON.stringify(t4.data));
  assert.equal(t4.data.cierre.origenAuditoria, 'videollamada_broker');
  assert.equal(t4.data.cierre.evidenciaId, v4.data.documento.id);
  assert.equal(t4.data.ficha.estado, 'firma_auditora', 'Plan Único: sin contrato comercial');
  assert.equal(t4.data.firma, null);
  assert.equal(t4.data.ficha.telefonica.aportadaPor.nombre, 'Broker Uno');
  // Después del envío el broker no suma nada; el DNI del familiar lo agrega el equipo (diferido: no cambia lo que se firma)
  assert.match((await subir(bro1, id4, 'dni_familiar', pdf('dni del hijo'))).data.error, /solo se suben los documentos que Auditoría habilita/);
  assert.equal((await subir(bro1, id4, 'partida', pdf('tarde'))).status, 409, 'después del envío, nada');
  const df = await subir(aud, id4, 'dni_familiar', pdf('dni del hijo'));
  assert.equal(df.status, 201, JSON.stringify(df.data));
  assert.equal(_db().fichas.find((x) => x.id === id4).documentos.find((d) => d.tipo === 'dni_familiar').diferido, true);
  assert.equal((await pedir(aud, `/api/fichas/${id4}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, `/api/fichas/${id4}/firmar`, { json: { pin: '135790', dictamen: 'apto' } })).data.ficha.estado, 'traspaso');
  assert.equal((await pedir(aud, `/api/fichas/${id4}/solicitar-clave`, { json: {} })).data.ficha.estado, 'clave_fiscal');
  // La observan con la clave pedida: el CODEM nuevo obliga a volver a firmar y, al terminar, vuelve a esperar la clave
  const o4c = await pedir(aud, `/api/fichas/${id4}/observar`, { json: { motivoId: 'obs-codem', permisos: ['titular', 'doc:codem'] } });
  assert.deepEqual(o4c.data.ficha.observacion.permisos, ['doc:codem'], 'con la gestión de ARCA empezada, solo documentos');
  assert.equal((await subir(bro1, id4, 'codem', pdf('codem nuevo'))).status, 201);
  assert.equal((await pedir(bro1, `/api/fichas/${id4}/enviar`, { json: {} })).data.ficha.estado, 'firma_auditora');
  // Firma la otra auditora: cada usuario tiene un tope de 5 intentos con el PIN cada 15 minutos
  const aud2 = await ingresar('aud2', 'clave-aud2-12345');
  assert.equal((await pedir(aud2, '/api/firmas/clave', { json: { pin: '864200' } })).status, 200);
  assert.equal((await pedir(aud2, `/api/fichas/${id4}/firmar`, { json: { pin: '864200' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, `/api/fichas/${id4}/firmar`, { json: { pin: '135790', dictamen: 'apto' } })).data.ficha.estado, 'clave_fiscal', 'la clave sigue pedida: no queda trabada en Administración');
  const ag = await pedir(bro1, `/api/fichas/${id4}/clave-fiscal`, { json: { autogestion: true } });
  assert.equal(ag.status, 200, JSON.stringify(ag.data));
  assert.equal(ag.data.ficha.arca.autogestion, true);
  assert.equal(ag.data.ficha.arca.tieneClave, false);
  const qr4 = await subir(aud, id4, 'qr_arca', PNG, 'image/png');
  assert.equal(qr4.data.qr.conAvisoClave, false);
  assert.ok(!/Clave Fiscal/.test(emails.at(-1).texto), 'autogestión: sin aviso de cambio de clave');
  // Con el QR ya enviado, Auditoría la observa por el CODEM: el broker sube uno nuevo y, como cambió lo firmado, se vuelve a firmar
  const o4 = await pedir(aud, `/api/fichas/${id4}/observar`, { json: { motivoId: 'obs-codem', permisos: ['titular', 'laboral', 'doc:codem'] } });
  assert.deepEqual(o4.data.ficha.observacion.permisos, ['doc:codem'], 'después del médico, solo documentos');
  assert.equal((await subir(bro1, id4, 'codem', pdf('codem corregido'))).status, 201);
  assert.equal((await pedir(bro1, `/api/fichas/${id4}/enviar`, { json: {} })).data.ficha.estado, 'firma_auditora');
  // Si la vuelven a observar mientras se firma de nuevo, los datos siguen cerrados: el QR salió con esos datos
  const o4b = await pedir(aud, `/api/fichas/${id4}/observar`, { json: { motivoId: 'obs-dni', permisos: ['titular', 'laboral', 'dni'] } });
  assert.equal(o4b.data.ficha.estadoAntesDeObservar, 'firma_auditora');
  assert.deepEqual(o4b.data.ficha.observacion.permisos, ['dni']);
  const put4 = await pedir(bro1, `/api/fichas/${id4}`, { method: 'PUT', json: Object.assign({}, unico, { titular: Object.assign({}, unico.titular, { dni: '33444556', cuit: cuit('27', '33444556') }) }) });
  assert.equal(put4.status, 409);
  assert.equal(_db().fichas.find((x) => x.id === id4).titular.dni, '33444555');
  assert.equal((await pedir(bro1, `/api/fichas/${id4}/enviar`, { json: {} })).data.ficha.estado, 'firma_auditora');
  assert.equal((await pedir(aud, `/api/fichas/${id4}/firmar`, { json: { pin: '246810' } })).data.ficha.estado, 'firma_medico');
  assert.equal((await pedir(med, `/api/fichas/${id4}/firmar`, { json: { pin: '135790', dictamen: 'apto' } })).data.ficha.estado, 'por_aprobar', 'el QR ya salió: sigue al cierre');
  assert.equal((await pedir(aud, `/api/fichas/${id4}/aprobar`, { json: {} })).data.ficha.estado, 'aprobada');
  assert.match((await pedir(aud, `/api/fichas/${id4}/enlace-pago`, { json: {} })).data.error, /Plan cubierto 100% por aportes de ley \(sin cuota de bolsillo\)/, 'el Plan Único no tiene medio de pago');
  const traz4 = (await pedir(aud, `/api/fichas/${id4}`)).data.trazabilidad;
  assert.equal(fila(traz4, 'telefonica').texto, 'Videollamada aportada por el broker (Broker Uno)');
  assert.match(fila(traz4, 'telefonica').detalle, /^Auditada por: Auditora Mañana/);
  assert.equal(fila(traz4, 'telefonica').hash, t4.data.cierre.hash);
  assert.equal(fila(traz4, 'clave-carga').texto, 'Autogestión realizada por el afiliado (informada por el broker Broker Uno)');
  assert.equal(fila(traz4, 'afiliado').id, undefined, 'el Plan Único no lleva contrato');

  // 13. La verificación contra la lista negra tiene límite (no sirve para averiguar DNIs)
  let ultimo = 0;
  for (let i = 0; i < 61; i++) ultimo = (await pedir(bro2, '/api/fichas/verificar', { json: { dni: String(20000000 + i) } })).status;
  assert.equal(ultimo, 429);
});
