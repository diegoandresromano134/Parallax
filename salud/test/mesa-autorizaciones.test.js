/* Pruebas de la Mesa de entradas de Autorizaciones (ambulatorio):
   · toma exclusiva entre las dos auditoras (la compañera ve el candado y no puede tomar, resolver ni liberar);
   · resolución trazable (quién, hora de toma y de resolución, decisión y motivo), bono con 30 días de vigencia;
   · observar con lo que falta, derivar al Médico Auditor, rechazar con motivo concreto;
   · canal de ingreso (App, Mail, Web), topes anuales con consumo previo y lo que ve el afiliado;
   · la Auditoría IA viene desactivada: el pedido con foto va directo a la Mesa;
   · datos de ejemplo completos en cada tarjeta.
   Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../js/core/mesa-autorizaciones.js');
const I = require('../js/core/internaciones.js');
const modelo = require('../js/core/modelo.js');
const demo = require('../js/core/demo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
const SOFIA = { id: 'u-sofia', nombre: 'Sofía Méndez' };
const CAMILA = { id: 'u-camila', nombre: 'Camila Rojas' };
const pedido = (extra = {}) => Object.assign({
  id: 'au1', numero: 'AUT-000001', afiliadoId: 'af1', miembroId: 'af1', beneficiario: 'Ana Pérez', practica: 'Ecografía abdominal', codigo: '180101',
  practicas: [{ codigo: '180101', nombre: 'Ecografía abdominal', cantidad: 1 }], estado: 'pendiente', origen: 'app', urgente: false,
  solicitadaEn: '2026-12-20T12:00:00.000Z', historial: [{ estado: 'pendiente', en: '2026-12-20T12:00:00.000Z', por: 'App del afiliado' }]
}, extra);
const aplicar = (aut, r) => { assert.ok(r.patch, r.error); Object.assign(aut, r.patch); return aut; };

/* ---------- Núcleo ---------- */
test('mesa: tarjetas, filtros y canal de ingreso', () => {
  assert.deepEqual(M.TARJETAS.map((t) => [t.id, t.label, t.hint]), [
    ['pendiente', 'Recibidas a autorizar', 'En espera de toma / autorización'],
    ['en_auditoria', 'En auditoría', 'En revisión (auditora o auditoría médica)'],
    ['observada', 'Observadas', 'Esperando documentación'],
    ['urgentes', 'Urgentes abiertas', 'Se resuelven en el día']
  ]);
  const lista = [pedido(), pedido({ id: 'b', estado: 'en_auditoria', urgente: true }), pedido({ id: 'c', estado: 'observada' }), pedido({ id: 'd', estado: 'aprobada', urgente: true }), pedido({ id: 'e', area: 'Internaciones' })];
  assert.deepEqual(M.contadores(lista), { pendiente: 1, en_auditoria: 1, observada: 1, urgentes: 1 });
  assert.deepEqual(lista.filter((x) => M.pasaFiltro(x, 'urgentes')).map((x) => x.id), ['b'], 'urgentes abiertas: sin las resueltas');
  assert.deepEqual(lista.filter((x) => M.pasaFiltro(x, 'derivadas')).map((x) => x.id), ['e']);
  assert.deepEqual(lista.filter((x) => M.pasaFiltro(x, 'abiertas')).map((x) => x.id), ['au1', 'b', 'c'], 'lo derivado a Internaciones no queda en la bandeja');
  // Canal: el ingreso manda; si no hay, el origen
  assert.equal(M.canalDe(pedido({ ingreso: { canal: 'mail' } })), 'mail');
  assert.equal(M.canalDe(pedido({ origen: 'web' })), 'web');
  assert.equal(M.canalDe(pedido({ origen: 'prestador' })), 'mail');
  assert.equal(M.canalDe(pedido({ origen: 'mostrador' })), 'app');
  assert.match(M.envioPorCanal(pedido({ ingreso: { canal: 'mail', remitente: 'ana@example.com' } })).destino, /Respuesta por mail a ana@example\.com/);
  assert.match(M.envioPorCanal(pedido({ ingreso: { canal: 'web', email: 'ana@example.com' } })).destino, /portal web.*ana@example\.com/);
  assert.match(M.envioPorCanal(pedido()).destino, /App del afiliado/);
});

test('mesa: toma exclusiva entre las dos auditoras (tomar, liberar, reasignar)', () => {
  const aut = pedido();
  aplicar(aut, M.tomar(aut, CAMILA, { ahora: '2026-12-20T12:10:00.000Z' }));
  assert.deepEqual(aut.toma, { porId: 'u-camila', por: 'Camila Rojas', en: '2026-12-20T12:10:00.000Z' });
  assert.equal(aut.estado, 'pendiente', 'tomarlo no cambia el estado');
  assert.ok(M.tomar(aut, SOFIA).error.startsWith(`Lo tomó Camila Rojas a las ${fechas.hora('2026-12-20T12:10:00.000Z')}: queda bloqueado`));
  assert.equal(M.tomar(aut, CAMILA).error, 'Ya tenés tomado este pedido.');
  assert.match(M.liberar(aut, SOFIA).error, /Solo Camila Rojas puede liberarlo/);
  for (const d of ['autorizar', 'observar', 'auditoria_medica', 'rechazar']) {
    assert.match(M.resolver(aut, d, {}, { yo: SOFIA, bono: () => 'X' }).error, /Lo tiene tomado Camila Rojas: solo esa auditora puede resolverlo/, d);
  }
  aplicar(aut, M.liberar(aut, CAMILA, { ahora: '2026-12-20T12:20:00.000Z', motivo: 'Me voy a almorzar' }));
  assert.equal(aut.toma, null);
  assert.match(M.resolver(aut, 'autorizar', {}, { yo: SOFIA, bono: () => 'X' }).error, /^Tomá el pedido antes de resolverlo/);
  // Dirección reasigna (a otra auditora o lo libera)
  aplicar(aut, M.tomar(aut, SOFIA, { ahora: '2026-12-20T12:30:00.000Z' }));
  aplicar(aut, M.reasignar(aut, { id: 'admin', nombre: 'Dirección' }, CAMILA, { ahora: '2026-12-20T12:40:00.000Z', motivo: 'Sofía está de licencia' }));
  assert.equal(aut.toma.por, 'Camila Rojas');
  assert.equal(aut.toma.asignadoPor, 'Dirección');
  assert.match(M.reasignar(aut, { id: 'admin', nombre: 'Dirección' }, CAMILA).error, /Ya lo tiene Camila Rojas/);
  assert.deepEqual(aut.historial.map((h) => h.accion || 'ingreso'), ['ingreso', 'toma', 'libera', 'toma', 'reasigna']);
  assert.equal(aut.historial[2].motivo, 'Me voy a almorzar');
  assert.match(aut.historial[4].nota, /Dirección lo reasignó a Camila Rojas \(lo tenía Sofía Méndez\)/);
});

test('mesa: autorizar deja el bono por 30 días y la resolución completa', () => {
  const aut = pedido({ ingreso: { canal: 'mail', remitente: 'ana@example.com' } });
  aplicar(aut, M.tomar(aut, SOFIA, { ahora: '2026-12-20T12:05:00.000Z' }));
  const ctx = { yo: SOFIA, ahora: '2026-12-20T12:30:00.000Z', hoy: '2026-12-20', bono: () => 'CS-20261220-AB2CD' };
  assert.match(M.resolver(aut, 'autorizar', {}, Object.assign({}, ctx, { bloqueo: 'la credencial está suspendida' })).error, /^No se puede autorizar: la credencial está suspendida/);
  assert.match(M.resolver(aut, 'autorizar', {}, Object.assign({}, ctx, { requiere: 'Colecistectomía' })).error, /derivalo a Internaciones y Cirugías/);
  const tope = { texto: 'Kinesiología: 20 sesiones usadas de 25 anuales', excede: true };
  assert.match(M.resolver(aut, 'autorizar', { nota: 'ok' }, Object.assign({}, ctx, { consumo: tope })).error, /supera el tope anual. Explicá la excepción/);
  aplicar(aut, M.resolver(aut, 'autorizar', { vistoBueno: 'Dr. Pablo Ríos' }, ctx));
  assert.equal(aut.estado, 'aprobada');
  assert.equal(aut.vence, '2027-01-19');
  assert.deepEqual(aut.bono, { codigo: 'CS-20261220-AB2CD', vence: '2027-01-19', emitidoEn: '2026-12-20T12:30:00.000Z', vigenciaDias: 30 });
  assert.equal(aut.toma, null);
  const r = aut.resolucion;
  assert.deepEqual([r.decision, r.por, r.tomadaEn, r.resueltaEn, r.bono, r.vistoBueno], ['autorizar', 'Sofía Méndez', '2026-12-20T12:05:00.000Z', '2026-12-20T12:30:00.000Z', 'CS-20261220-AB2CD', 'Dr. Pablo Ríos']);
  assert.match(aut.aviso.destino, /Respuesta por mail a ana@example\.com/);
  const ultimo = aut.historial[aut.historial.length - 1];
  assert.deepEqual([ultimo.estado, ultimo.accion, ultimo.por, ultimo.tomadaEn, ultimo.decision], ['aprobada', 'resuelve', 'Sofía Méndez', '2026-12-20T12:05:00.000Z', 'autorizar']);
  assert.match(ultimo.nota, /Bono CS-20261220-AB2CD vigente hasta el 19\/01\/2027/);
  assert.equal(M.tomar(aut, CAMILA).error, 'El pedido ya está resuelto.');
  // El código del bono: empresa, día y 5 caracteres, sin repetir
  const db = { autorizaciones: [aut] };
  let i = 0;
  const azar = () => [0, 0.1, 0.2, 0.3, 0.4][i++ % 5];
  assert.match(M.bonoNuevo(db, 'celius', '2026-12-20', azar), /^CE-20261220-[A-Z2-9]{5}$/);
  assert.match(M.bonoNuevo(db, 'myc', '2026-12-20'), /^MY-20261220-[A-Z2-9]{5}$/);
});

test('mesa: observar con lo que falta, Médico Auditor con nota y rechazo con motivo concreto', () => {
  const aut = pedido();
  aplicar(aut, M.tomar(aut, CAMILA, { ahora: '2026-12-20T12:05:00.000Z' }));
  const ctx = { yo: CAMILA, ahora: '2026-12-20T12:15:00.000Z', hoy: '2026-12-20', bono: () => 'X' };
  assert.equal(M.resolver(aut, 'observar', {}, ctx).error, 'Marcá o escribí exactamente qué falta.');
  aplicar(aut, M.resolver(aut, 'observar', { faltantes: ['Orden sin firma del médico', 'Falta diagnóstico'] }, ctx));
  assert.equal(aut.estado, 'observada');
  assert.equal(aut.observacion, 'Pedido observado: Orden sin firma del médico · Falta diagnóstico.');
  assert.deepEqual(aut.pedidos, ['Orden sin firma del médico', 'Falta diagnóstico']);
  assert.equal(aut.toma.por, 'Camila Rojas', 'sigue a nombre de quien la observó');
  assert.match(M.resolver(aut, 'auditoria_medica', { nota: 'mirar' }, ctx).error, /Dejale una nota al Médico Auditor/);
  aplicar(aut, M.resolver(aut, 'auditoria_medica', { nota: 'Repite una ecografía de hace 2 meses.' }, ctx));
  assert.equal(aut.estado, 'en_auditoria');
  assert.equal(aut.auditoriaMedica.nota, 'Repite una ecografía de hace 2 meses.');
  assert.match(M.resolver(aut, 'auditoria_medica', { nota: 'Otra nota más larga.' }, ctx).error, /ya está en auditoría médica/);
  assert.equal(M.resolver(aut, 'rechazar', { motivo: 'Porque sí' }, ctx).error, 'Elegí el motivo concreto del rechazo.');
  assert.match(M.resolver(aut, 'rechazar', { motivo: 'Otro', detalle: 'corto' }, ctx).error, /explicá el motivo/);
  aplicar(aut, M.resolver(aut, 'rechazar', { motivo: 'Pedido duplicado', detalle: 'Es el mismo de AUT-000044.' }, ctx));
  assert.equal(aut.estado, 'rechazada');
  assert.equal(aut.motivoRechazo, 'Pedido duplicado');
  assert.deepEqual([aut.resolucion.por, aut.resolucion.motivo, aut.resolucion.detalle], ['Camila Rojas', 'Pedido duplicado', 'Es el mismo de AUT-000044.']);
  assert.deepEqual(aut.historial.map((h) => h.accion || 'ingreso'), ['ingreso', 'toma', 'observa', 'deriva_medico', 'resuelve']);
  assert.ok(aut.historial.slice(2).every((h) => h.por === 'Camila Rojas' && h.tomadaEn === '2026-12-20T12:05:00.000Z'), 'cada paso dice quién y desde cuándo la tenía');
});

test('mesa: topes anuales con el consumo previo del año', () => {
  const db = modelo.baseVacia();
  db.afiliados.push({ id: 'af1', nombre: 'Joaquín', apellido: 'Ponce', dni: '52987654', estado: 'activo', integrantes: [] });
  const previo = (n, dia, estado = 'aprobada') => pedido({ id: `k${n}${dia}`, practica: `Kinesiología (${n} sesiones)`, practicas: [{ codigo: '250110', nombre: 'Kinesiología', cantidad: n }], estado, resueltaEn: `${dia}T15:00:00.000Z` });
  db.autorizaciones.push(previo(10, '2026-11-10'), previo(5, '2025-12-10'), previo(8, '2026-10-01', 'rechazada'));
  const nuevo = pedido({ id: 'kn', practica: 'Kinesiología (10 sesiones)', practicas: [{ codigo: '250110', nombre: 'Kinesiología', cantidad: 10 }] });
  db.autorizaciones.push(nuevo);
  const c = M.consumo(db, nuevo, '2026-12-20');
  assert.equal(c.texto, 'Kinesiología: 10 sesiones usadas de 25 anuales', 'solo lo aprobado de este año');
  assert.deepEqual([c.pedidas, c.quedan, c.excede], [10, 15, false]);
  db.autorizaciones.push(previo(10, '2026-06-01'));
  assert.equal(M.consumo(db, nuevo, '2026-12-20').excede, true, '20 usadas + 10 pedidas se pasa de 25');
  assert.equal(M.consumo(db, pedido(), '2026-12-20'), null, 'una ecografía no tiene tope');
});

test('mesa: lo que pasa por la vía general y lo que ve el afiliado', () => {
  const db = modelo.baseVacia();
  const aut = pedido({ toma: { porId: 'u-camila', por: 'Camila Rojas', en: '2026-12-20T12:10:00.000Z' } });
  db.autorizaciones.push(aut);
  const aud = { id: 'u-sofia', rol: 'autorizaciones' };
  const admin = { id: 'admin', rol: 'admin' };
  assert.match(M.validarOp(db, { op: 'remove', col: 'autorizaciones', id: 'au1' }, admin), /no se borran/);
  assert.match(M.validarOp(db, { op: 'insert', col: 'autorizaciones', rec: pedido({ id: 'x' }) }, aud), /entran por la App, el mail o la web/);
  assert.equal(M.validarOp(db, { op: 'insert', col: 'autorizaciones', rec: pedido({ id: 'x' }) }, admin), '');
  for (const k of ['toma', 'resolucion', 'bono', 'documentacion', 'ingreso']) {
    assert.match(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { [k]: null } }, admin), /desde la Mesa de entradas/, k);
  }
  assert.match(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { historial: [] } }, admin), /no se borra ni se reescribe/);
  assert.equal(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { urgente: true } }, admin), '', 'Dirección corrige datos');
  assert.match(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { estado: 'aprobada' } }, aud), /se toman y se resuelven desde la Mesa/);
  assert.match(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { estado: 'aprobada', auditoriaIA: {} } }, aud), /desde la Mesa/, 'la consola IA está apagada');
  db.config.autorizaciones = { auditoriaIA: true };
  assert.match(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { estado: 'aprobada', auditoriaIA: {} } }, aud), /Lo tiene tomado Camila Rojas/);
  assert.equal(M.validarOp(db, { op: 'update', col: 'autorizaciones', id: 'au1', patch: { estado: 'aprobada', auditoriaIA: {} } }, { id: 'u-camila', rol: 'autorizaciones' }), '');
  // El afiliado no ve la toma, la nota para el Médico Auditor ni los adjuntos internos; los pasos de la Mesa salen sin nombres
  const x = M.paraAfiliado(Object.assign({}, aut, {
    auditoriaMedica: { nota: 'interna' }, documentacion: [{ id: 'doc1' }], resolucion: { decision: 'autorizar', nombre: 'Autorizada', por: 'Sofía Méndez', porId: 'u-sofia', resueltaEn: 'x', bono: 'B', vence: 'v', motivo: 'interno' },
    historial: aut.historial.concat([{ estado: 'pendiente', en: 'a', por: 'Camila Rojas', accion: 'toma' }, { estado: 'aprobada', en: 'b', por: 'Camila Rojas', porId: 'u-camila', accion: 'resuelve', motivo: 'interno' }])
  }));
  assert.equal(x.toma, undefined);
  assert.equal(x.auditoriaMedica, undefined);
  assert.equal(x.documentacion, undefined);
  assert.deepEqual(x.resolucion, { decision: 'autorizar', nombre: 'Autorizada', resueltaEn: 'x', bono: 'B', vence: 'v' });
  assert.deepEqual(x.historial.slice(1), [{ estado: 'aprobada', en: 'b', por: 'Mesa de autorizaciones' }]);
});

/* ---------- Datos de ejemplo ---------- */
test('mesa: datos de ejemplo completos en cada tarjeta, con canal, auditora y trazabilidad', () => {
  for (const dia of ['2026-12-20', '2026-03-02', hoy]) {
    const db = demo.generar({ hoy: dia });
    // «Ahora» de los datos: la hora real si la demo es de hoy; si no, las 20:00 de Buenos Aires de ese día
    const ahora = dia === hoy ? Date.now() : Date.parse(`${dia}T23:00:00.000Z`);
    for (const x of db.autorizaciones) {
      const doc = (x.documentacion || []).find((d) => d.tipo === 'orden');
      assert.ok(doc && doc.datos && doc.datos.medico && doc.datos.lineas.length, `${x.numero}: orden médica adjunta`);
      assert.ok(M.CANALES[(x.ingreso || {}).canal], `${x.numero}: canal`);
      assert.ok(x.practicas.length && x.practicas.every((p) => p.codigo && p.nombre && p.cantidad >= 1), `${x.numero}: prácticas`);
      assert.ok(x.medicoSolicitante && x.medicoSolicitante.matricula && x.diagnostico && x.empresa, `${x.numero}: médico, diagnóstico y empresa`);
      if (x.ingreso.canal === 'mail') assert.ok(x.ingreso.remitente && x.ingreso.asunto && x.ingreso.casilla, `${x.numero}: mail con remitente y asunto`);
      if (x.ingreso.canal === 'web') assert.ok(x.ingreso.portal, `${x.numero}: portal web`);
      const h = x.historial || [];
      for (let i = 1; i < h.length; i++) assert.ok(String(h[i].en) >= String(h[i - 1].en), `${x.numero}: historial en orden`);
      assert.ok(h.every((p) => Date.parse(p.en) <= ahora + 1000), `${x.numero}: nada en el futuro`);
      if (x.resolucion) {
        assert.ok(['Sofía Méndez', 'Camila Rojas'].includes(x.resolucion.por), `${x.numero}: resolvió una auditora`);
        assert.ok(Date.parse(x.resolucion.tomadaEn) < Date.parse(x.resolucion.resueltaEn), `${x.numero}: tomada antes de resuelta`);
      }
      if (x.estado === 'aprobada' && x.resolucion) assert.equal(x.vence, fechas.sumarDias(fechas.dia(x.resueltaEn), 30), `${x.numero}: bono por 30 días`);
      if (x.estado === 'observada') assert.ok(x.pedidos.length && x.toma && /^Pedido observado: /.test(x.observacion), `${x.numero}: observada con lo que falta`);
    }
    const abiertos = db.autorizaciones.filter((x) => M.pasaFiltro(x, 'abiertas'));
    const ambulatorio = (x) => !I.requiereInternacion(x);
    // Prestador elegido: lo ve el rol de Autorizaciones (directorio sin contratos ni valores) y hace esa práctica
    const vista = modelo.filtrar(db, 'autorizaciones');
    assert.ok(vista.prestadores.length && vista.prestadores.every((p) => p.directorio && p.cuit === undefined), 'directorio reducido de prestadores');
    assert.equal(vista.contratosPrest, undefined, 'sin contratos ni valores');
    const nombreP = (id) => { const p = vista.prestadores.find((y) => y.id === id); return p ? `${p.nombreFantasia || ''} ${p.razonSocial || ''}` : ''; };
    for (const x of abiertos) {
      assert.ok(nombreP(x.prestadorId), `${x.numero}: prestador elegido a la vista`);
      if (/laboratorio/i.test(x.practica)) assert.match(nombreP(x.prestadorId), /laborator|an[aá]lisis|bioqu/i, `${x.numero}: un laboratorio`);
      if (/radiograf|mamograf|ecograf|resonancia|tomograf/i.test(x.practica)) assert.match(nombreP(x.prestadorId), /im[aá]gen|rayos|radiolog/i, `${x.numero}: un centro de imágenes`);
      if (/kinesio|fonoaudio/i.test(x.practica)) assert.match(nombreP(x.prestadorId), /rehabilitaci/i, `${x.numero}: un centro de rehabilitación`);
    }
    for (const t of M.TARJETAS) assert.ok(abiertos.filter((x) => M.pasaFiltro(x, t.id) && ambulatorio(x)).length >= 2, `tarjeta ${t.label}: al menos 2 pedidos`);
    assert.deepEqual([...new Set(abiertos.map((x) => M.canalDe(x)))].sort(), ['app', 'mail', 'web']);
    const tomas = abiertos.filter((x) => x.toma).map((x) => x.toma.por);
    assert.ok(tomas.includes('Sofía Méndez') && tomas.includes('Camila Rojas'), 'hay pedidos tomados por cada auditora');
    assert.ok(abiertos.some((x) => x.estado === 'pendiente' && !x.toma), 'y recibidas sin tomar');
    const joaquin = db.autorizaciones.find((x) => /Joaquín Ponce/.test(x.beneficiario) && x.estado === 'pendiente');
    assert.equal(M.consumo(db, joaquin, dia).texto, 'Kinesiología: 10 sesiones usadas de 25 anuales', 'el ejemplo del tope');
    assert.ok(db.autorizaciones.some((x) => M.pasaFiltro(x, 'abiertas') && (M.consumo(db, x, dia) || {}).excede), 'y uno que se pasa del tope');
  }
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-mesa-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
const mensajeria = require('../server/mensajeria.js');
let ultimoCodigo = null;
mensajeria.enviarCodigo = async (x) => { ultimoCodigo = x.codigo; return { modo: 'consola' }; };
const agente = require('../server/agente.js');
const llamadasIA = [];
agente.disponible = () => ({ disponible: true, modelo: 'prueba' });
agente.leerOrden = async () => { llamadasIA.push(1); throw new Error('No debería leer: la Auditoría IA está desactivada.'); };
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');

let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = Object.assign(opts.sinOrigen ? {} : { Origin: BASE }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, data: tipo.includes('json') ? await r.json() : await r.arrayBuffer() };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}

test('mesa (servidor): dos auditoras, toma exclusiva, resolución trazable, Dirección reasigna y la IA apagada', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  for (const [u, rol, nombre] of [['sofia', 'autorizaciones', 'Sofía Méndez'], ['camila', 'autorizaciones', 'Camila Rojas'], ['com', 'comercial', 'Comercial']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario: u, password: `clave-${u}-12345`, rol, nombre, email: `${u}@example.com` } })).status, 200);
  }
  const sofia = await ingresar('sofia', 'clave-sofia-12345');
  const camila = await ingresar('camila', 'clave-camila-12345');
  const com = await ingresar('com', 'clave-com-12345');
  const ahora = new Date(Date.now() - 3600e3).toISOString();
  const rec = (id, extra = {}) => pedido(Object.assign({ id, numero: `AUT-${id.slice(-1).padStart(6, '0')}`, solicitadaEn: ahora, historial: [{ estado: 'pendiente', en: ahora, por: 'App del afiliado' }], ingreso: { canal: 'web', portal: 'caresalud-demo.com.ar/autorizaciones', email: 'ana@example.com' }, empresa: 'care' }, extra));
  const ops = [
    { op: 'insert', col: 'planes', rec: { id: 'pl1', nombre: 'Integral' } },
    { op: 'insert', col: 'afiliados', rec: { id: 'af1', numero: 'AF-1', nombre: 'Ana', apellido: 'Pérez', dni: '30111222', cuil: '27301112224', estado: 'activo', planId: 'pl1', email: 'ana@example.com', nacimiento: '1980-01-01', integrantes: [] } },
    { op: 'insert', col: 'autorizaciones', rec: rec('aut1') },
    { op: 'insert', col: 'autorizaciones', rec: rec('aut2') },
    { op: 'insert', col: 'autorizaciones', rec: rec('aut3', { practica: 'Colecistectomía laparoscópica', codigo: '110402', practicas: [{ codigo: '110402', nombre: 'Colecistectomía laparoscópica', cantidad: 1 }] }) },
    { op: 'insert', col: 'autorizaciones', rec: rec('aut4') }
  ];
  assert.equal((await pedir(admin, '/api/ops', { json: { ops } })).status, 200);
  const db = () => _db().autorizaciones;
  const una = (id) => db().find((x) => x.id === id);

  // Solo Autorizaciones (y Dirección) opera la Mesa
  assert.equal((await pedir(com, '/api/mesa/aut1/tomar', { json: {} })).status, 403);
  const pac = await pedir(sofia, '/api/mesa/aut1/paciente');
  assert.equal(pac.status, 200);
  assert.equal(pac.data.paciente.nombre, 'Ana Pérez');
  assert.equal(pac.data.paciente.dni, '30.111.222');

  // Camila lo toma: Sofía ve el candado y no puede tomarlo, resolverlo ni liberarlo
  const t1 = await pedir(camila, '/api/mesa/aut1/tomar', { json: {} });
  assert.equal(t1.status, 200);
  assert.equal(t1.data.autorizacion.toma.por, 'Camila Rojas');
  const otra = await pedir(sofia, '/api/mesa/aut1/tomar', { json: {} });
  assert.equal(otra.status, 409);
  assert.match(otra.data.error, /^Lo tomó Camila Rojas a las \d{2}:\d{2}/);
  assert.match((await pedir(sofia, '/api/mesa/aut1/resolver', { json: { decision: 'autorizar', datos: {} } })).data.error, /Lo tiene tomado Camila Rojas/);
  assert.match((await pedir(sofia, '/api/mesa/aut1/liberar', { json: {} })).data.error, /Solo Camila Rojas puede liberarlo/);
  assert.match((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'autorizar', datos: {} } })).data.error, /^Tomá el pedido antes de resolverlo/);
  // Por la vía general tampoco: ni la toma, ni el estado, ni borrar
  assert.notEqual((await pedir(sofia, '/api/ops', { json: { ops: [{ op: 'update', col: 'autorizaciones', id: 'aut1', patch: { toma: { porId: 'x', por: 'Sofía', en: ahora } } }] } })).status, 200);
  assert.notEqual((await pedir(sofia, '/api/ops', { json: { ops: [{ op: 'update', col: 'autorizaciones', id: 'aut1', patch: { estado: 'aprobada' } }] } })).status, 200);
  assert.notEqual((await pedir(admin, '/api/ops', { json: { ops: [{ op: 'remove', col: 'autorizaciones', id: 'aut1' }] } })).status, 200);
  assert.equal(una('aut1').toma.por, 'Camila Rojas');

  // Camila autoriza: bono por 30 días, aviso por el canal de origen y la resolución con nombre y horas
  const ok = await pedir(camila, '/api/mesa/aut1/resolver', { json: { decision: 'autorizar', datos: {} } });
  assert.equal(ok.status, 200);
  const a1 = una('aut1');
  assert.equal(a1.estado, 'aprobada');
  assert.match(a1.bono.codigo, new RegExp(`^CS-${hoy.replace(/-/g, '')}-[A-Z2-9]{5}$`));
  assert.equal(a1.vence, fechas.sumarDias(hoy, 30));
  assert.equal(a1.resolucion.por, 'Camila Rojas');
  assert.ok(Date.parse(a1.resolucion.tomadaEn) <= Date.parse(a1.resolucion.resueltaEn));
  assert.match(a1.aviso.destino, /portal web/);
  assert.equal(a1.toma, null);
  assert.match((await pedir(camila, '/api/mesa/aut1/tomar', { json: {} })).data.error, /ya está resuelto/);

  // Al mismo tiempo, una sola se lo queda
  const [x, y] = await Promise.all([pedir(sofia, '/api/mesa/aut4/tomar', { json: {} }), pedir(camila, '/api/mesa/aut4/tomar', { json: {} })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);

  // Dirección reasigna: el pedido de Camila pasa a Sofía, que lo observa, lo deriva al Médico Auditor y lo rechaza
  assert.equal((await pedir(camila, '/api/mesa/aut2/tomar', { json: {} })).status, 200);
  const auditoras = await pedir(admin, '/api/mesa/auditoras');
  assert.deepEqual(auditoras.data.auditoras.map((u) => u.nombre).sort(), ['Camila Rojas', 'Sofía Méndez']);
  assert.equal((await pedir(sofia, '/api/mesa/auditoras')).status, 403);
  const idSofia = auditoras.data.auditoras.find((u) => u.nombre === 'Sofía Méndez').id;
  assert.equal((await pedir(camila, '/api/mesa/aut2/reasignar', { json: { destino: idSofia } })).status, 403);
  assert.equal((await pedir(admin, '/api/mesa/aut2/reasignar', { json: { destino: idSofia, motivo: 'Camila está con la guardia' } })).status, 200);
  assert.equal(una('aut2').toma.por, 'Sofía Méndez');
  assert.equal((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'observar', datos: { faltantes: [] } } })).status, 409);
  assert.equal((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'observar', datos: { faltantes: ['Falta estudio previo'] } } })).status, 200);
  assert.equal(una('aut2').observacion, 'Pedido observado: Falta estudio previo.');
  assert.equal((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'auditoria_medica', datos: { nota: 'Repite el estudio: criterio médico.' } } })).status, 200);
  assert.equal(una('aut2').estado, 'en_auditoria');
  assert.equal((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'rechazar', datos: { motivo: 'cualquiera' } } })).status, 409);
  assert.equal((await pedir(sofia, '/api/mesa/aut2/resolver', { json: { decision: 'rechazar', datos: { motivo: 'Pedido duplicado' } } })).status, 200);
  const a2 = una('aut2');
  assert.deepEqual([a2.estado, a2.motivoRechazo, a2.resolucion.por, a2.toma], ['rechazada', 'Pedido duplicado', 'Sofía Méndez', null]);
  assert.deepEqual(a2.historial.map((h) => h.accion || 'ingreso'), ['ingreso', 'toma', 'reasigna', 'observa', 'deriva_medico', 'resuelve']);
  assert.match(a2.historial[2].nota, /Dirección lo reasignó a Sofía Méndez \(lo tenía Camila Rojas\)/);

  // Lo que requiere cirugía no se autoriza como ambulatorio
  assert.equal((await pedir(camila, '/api/mesa/aut3/tomar', { json: {} })).status, 200);
  assert.match((await pedir(camila, '/api/mesa/aut3/resolver', { json: { decision: 'autorizar', datos: {} } })).data.error, /Requiere internación o cirugía/);

  // Auditoría IA desactivada: el pedido con foto de la App va directo a la Mesa (sin lectura) y la consola no relee
  const cod = await pedir(null, '/api/app/v1/sesion/codigo', { json: { documento: '30111222' }, sinOrigen: true });
  const ses = await pedir(null, '/api/app/v1/sesion', { json: { desafio: cod.data.desafio, codigo: ultimoCodigo, dispositivo: 'Prueba' }, sinOrigen: true });
  const app = { Authorization: `Bearer ${ses.data.token}` };
  const foto = { nombre: 'orden.png', tipo: 'image/png', contenido: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(300)]).toString('base64') };
  const r = await pedir(null, '/api/app/v1/autorizaciones', { json: { practica: 'Ecografía abdominal', orden: foto }, headers: app, sinOrigen: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.autorizacion.lectura, undefined, 'sin IA no hay lectura');
  await new Promise((res) => setTimeout(res, 80));
  const nueva = una(r.data.autorizacion.id);
  assert.equal(nueva.estado, 'pendiente');
  assert.equal(llamadasIA.length, 0, 'no llama a la IA');
  assert.equal(M.canalDe(nueva), 'app');
  const relee = await pedir(sofia, `/api/atencion/autorizaciones/${nueva.id}/leer`, { json: {} });
  assert.equal(relee.status, 409);
  assert.match(relee.data.error, /Auditoría IA está desactivada/);

  // El afiliado ve su pedido sin la toma ni los nombres internos
  assert.equal((await pedir(sofia, `/api/mesa/${nueva.id}/tomar`, { json: {} })).status, 200);
  const lista = await pedir(null, '/api/app/v1/autorizaciones', { headers: app, sinOrigen: true });
  const visto = lista.data.autorizaciones.find((x) => x.id === nueva.id);
  assert.equal(visto.toma, undefined);
  assert.ok(visto.historial.every((h) => !h.accion && !/Sofía/.test(h.por || '')), 'sin los pasos internos de la Mesa');
  const resuelto = lista.data.autorizaciones.find((x) => x.id === 'aut1');
  assert.equal(resuelto.resolucion.bono, a1.bono.codigo, 've el bono');
  assert.equal(resuelto.resolucion.por, undefined, 'pero no quién lo resolvió');

  // La bitácora registra la toma y la resolución
  await esperarRegistro();
  const log = fs.readFileSync(path.join(DATA, 'actividad.jsonl'), 'utf8');
  assert.ok(log.includes('"autorización: pedido tomado"') && log.includes('"autorización: Autorizada"') && log.includes('pedido reasignado a Sofía Méndez'));
});
