/* Pruebas del bloque Prestacional / Médico separado en 5 sectores:
   Prestadores y convenios, Autorizaciones (ambulatorio), Internaciones y cirugías, Liquidación de facturas y
   Dirección médica / Auditoría médica. Permisos de cada uno, cobertura a la fecha de la práctica, Buscador de
   valores y consumo por zona, internaciones (derivación, ingreso, prórroga, egreso), cobertura puntual por DNI
   o CUIL/CUIT y las rutas del servidor.
   Ejecutar desde la carpeta salud:  npm test */
'use strict';

process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const modelo = require('../js/core/modelo.js');
const P = require('../js/core/prestacional.js');
const I = require('../js/core/internaciones.js');
const VZ = require('../js/core/valores-zona.js');
const demo = require('../js/core/demo.js');
const { fechas } = require('../js/core/calculos.js');

const HOY = '2026-12-20';
const AHORA = '2026-12-20T15:00:00.000Z';
const copia = (x) => JSON.parse(JSON.stringify(x));
let n = 0;
const nuevoId = (p) => `${p}_t${++n}`;
/** Aplica las operaciones { op, col, id, rec | patch } como lo hace el servidor. */
function aplicar(db, ops) {
  ops.forEach((o) => {
    const lista = db[o.col] = db[o.col] || [];
    if (o.op === 'insert') lista.push(copia(o.rec));
    else if (o.op === 'update') Object.assign(lista.find((y) => y.id === o.id), copia(o.patch));
  });
}

/* ---------- Roles y permisos ---------- */
const COLS = ['prestadores', 'contratosPrest', 'listasValores', 'habilitaciones', 'autorizaciones', 'internaciones', 'liquidaciones', 'auditorias', 'consumosPrest', 'firmas'];
const SECTORES = ['prestaciones', 'autorizaciones', 'internaciones', 'liquidacion', 'medico'];

test('roles: cinco sectores separados, cada uno con lo que ve y lo que opera', () => {
  assert.deepEqual(SECTORES.map((r) => modelo.ROLES[r].nombre), ['Prestadores y convenios', 'Autorizaciones (ambulatorio)', 'Internaciones y cirugías', 'Liquidación de facturas', 'Dirección médica / Auditoría médica']);
  assert.deepEqual(modelo.areasDe('prestaciones'), ['red']);
  assert.deepEqual(modelo.areasDe('autorizaciones'), ['autorizaciones']);
  assert.deepEqual(modelo.areasDe('internaciones'), ['internaciones']);
  assert.equal(modelo.areasDe('admin'), null, 'Dirección y administración ve todas las áreas');

  const escribe = (r) => COLS.filter((c) => modelo.puedeEscribir(r, c));
  assert.deepEqual(escribe('prestaciones'), ['prestadores', 'contratosPrest', 'listasValores', 'habilitaciones'], 'Prestadores y convenios: alta y edición de prestadores, convenios, valores y habilitaciones');
  assert.deepEqual(escribe('autorizaciones'), ['autorizaciones'], 'Autorizaciones: solo sus pedidos, sin convenios, liquidaciones ni débitos');
  assert.deepEqual(escribe('internaciones'), [], 'Internaciones: todo pasa por el servidor, con historial');
  assert.equal(modelo.operaArea('internaciones', 'internaciones'), true);
  assert.deepEqual(escribe('liquidacion'), ['liquidaciones'], 'Liquidación de facturas: no edita convenios ni valores');
  assert.deepEqual(escribe('medico'), ['auditorias'], 'Dirección médica: la auditoría de débitos y no conformes');
  assert.equal(modelo.operaArea('medico', 'internaciones'), false, 'el Monitor de internaciones es solo lectura');
  assert.equal(modelo.operaArea('medico', 'red'), false, 'Dirección médica no edita convenios');

  // Padrón general (listado abierto), Buscador de valores y validador del token en vivo
  SECTORES.forEach((r) => {
    assert.equal(modelo.vePadronGeneral(r), false, `${r} no ve el listado del Padrón general`);
    assert.equal(modelo.usaValidador(r), false, `${r} no valida la credencial con el token en vivo`);
  });
  assert.deepEqual(['admin', 'credenciales'].map(modelo.vePadronGeneral), [true, true]);
  assert.deepEqual(['admin', 'prestaciones', 'medico', 'autorizaciones', 'internaciones', 'liquidacion'].map(modelo.veBuscadorValores), [true, true, true, false, false, false]);

  // Lo que recibe cada uno
  const db = demo.generar({ hoy: HOY });
  const ve = (r) => { const v = modelo.filtrar(db, r); return COLS.filter((c) => Array.isArray(v[c])); };
  const tiene = (r, cs) => cs.forEach((c) => assert.ok(ve(r).includes(c), `${r} ve ${c}`));
  const notiene = (r, cs) => cs.forEach((c) => assert.ok(!ve(r).includes(c), `${r} no ve ${c}`));
  tiene('prestaciones', ['prestadores', 'contratosPrest', 'listasValores', 'habilitaciones', 'consumosPrest']);
  notiene('prestaciones', ['autorizaciones', 'internaciones', 'liquidaciones', 'auditorias', 'firmas']);
  tiene('autorizaciones', ['autorizaciones']);
  notiene('autorizaciones', ['contratosPrest', 'listasValores', 'liquidaciones', 'auditorias', 'internaciones']);
  tiene('internaciones', ['internaciones']);
  notiene('internaciones', ['autorizaciones', 'liquidaciones', 'auditorias', 'listasValores']);
  tiene('liquidacion', ['liquidaciones', 'auditorias', 'listasValores']);
  notiene('liquidacion', ['autorizaciones', 'internaciones']);
  tiene('medico', ['internaciones', 'auditorias', 'listasValores', 'consumosPrest']);
});

/* ---------- Cobertura a la fecha de la práctica (Liquidación de facturas) ---------- */
test('cobertura a la fecha de la práctica: se mira el alta y la baja del padrón, no el token de hoy', () => {
  const personas = [
    { id: 'a1', numero: 'AF-000101', apellido: 'Pérez', nombre: 'Ana', dni: '30111222', cuit: '27-30111222-4', alta: '2025-03-01', baja: '', estado: 'activo', integrantes: [{ nombre: 'Tomás Pérez', dni: '50111222' }] },
    { id: 'a2', numero: 'AF-000102', apellido: 'Gómez', nombre: 'Luis', dni: '28999888', alta: '2024-01-10', baja: '2026-11-10', motivoBaja: 'Cambio de obra social', estado: 'baja' },
    { id: 'a3', numero: 'AF-000103', apellido: 'Sosa', nombre: 'Marta', dni: '31555444', alta: '2026-12-01', estado: 'activo' }
  ];
  const c = (texto, fecha) => P.coberturaEnFecha(personas, texto, fecha);
  const activo = c('AF-000101 · Pérez, Ana', '2026-11-14');
  assert.deepEqual([activo.texto, activo.tono, activo.debitar], ['Activo el 14/11/2026', 'verde', false]);
  const baja = c('DNI 28.999.888', '2026-11-14');
  assert.deepEqual([baja.texto, baja.tono, baja.debitar], ['Baja previa — Debitar', 'rojo', true]);
  assert.match(baja.detalle, /10\/11\/2026.*Cambio de obra social/);
  assert.equal(c('AF-000102', '2026-11-10').texto, 'Activo el 10/11/2026', 'el día de la baja todavía tenía cobertura');
  assert.equal(c('AF-000102', '2026-10-20').debitar, false, 'antes de la baja, se paga');
  assert.deepEqual([c('Sosa Marta', '2026-11-20').texto, c('Sosa Marta', '2026-11-20').debitar], ['Sin alta a esa fecha — Debitar', true]);
  const familiar = c('50.111.222', '2026-11-14');
  assert.equal(familiar.estado, 'activo');
  assert.match(familiar.quien, /Tomás Pérez/);
  assert.equal(c('27-30111222-4', '2026-11-14').por, 'CUIL/CUIT');
  assert.deepEqual([c('AF-999999', '2026-11-14').texto, c('AF-999999', '2026-11-14').debitar], ['No identificado — Revisar', false]);
  assert.equal(c('AF-000101', '').texto, 'Sin fecha de práctica — Revisar');
  assert.ok(P.MOTIVOS_DEBITO.includes(P.MOTIVO_SIN_COBERTURA));

  // Liquidación de ejemplo en Borrador: casos de cada tipo, y el historial mínimo da lo mismo que el padrón completo
  const db = demo.generar({ hoy: HOY });
  const borrador = db.liquidaciones.find((q) => q.estado === 'Borrador' && P.coberturaLineas(db, q).some((x) => x.debitar));
  assert.ok(borrador, 'hay una liquidación de ejemplo con prácticas sin cobertura a la fecha');
  const conPadron = P.coberturaLineas(db, borrador, db.afiliados).map((x) => x.texto);
  assert.ok(conPadron.some((t) => t === 'Baja previa — Debitar'));
  assert.ok(conPadron.some((t) => t === 'Sin alta a esa fecha — Debitar'));
  assert.ok(conPadron.some((t) => /^Activo el \d{2}\/\d{2}\/\d{4}$/.test(t)));
  const historial = P.historialCoberturaPara(db);
  const permitidos = new Set(['id', 'numero', 'apellido', 'nombre', 'dni', 'cuit', 'alta', 'baja', 'motivoBaja', 'estado', 'integrantes']);
  historial.forEach((a) => Object.keys(a).forEach((k) => assert.ok(permitidos.has(k), `el historial no lleva ${k} (sin cuotas ni contacto)`)));
  assert.ok(historial.length < db.afiliados.length, 'solo las personas de las facturas');
  assert.deepEqual(P.coberturaLineas({ historialCobertura: historial }, borrador).map((x) => x.texto), conPadron);
});

/* ---------- Buscador de valores y consumo por zona ---------- */
test('buscador de valores por zona: consumo, ranking del más económico al más caro y ahorro por derivación', () => {
  const db = demo.generar({ hoy: HOY });
  const antes = JSON.stringify([db.prestadores, db.listasValores, db.consumosPrest]);
  const a = (o) => VZ.analizar(db, Object.assign({ hoy: HOY, periodo: '3m' }, o));

  // Datos de ejemplo: al menos 4 prestadores comparables por práctica en las zonas del conurbano y CABA
  ['CABA', 'Zona Sur', 'Zona Oeste', 'Zona Norte'].forEach((zona) => P.PRACTICAS_ZONA.forEach((pr) => assert.ok(a({ zona, practica: pr.id }).ranking.length >= 4, `${zona} · ${pr.nombre}`)));

  const r = a({ zona: 'Zona Sur', practica: 'rx' });
  assert.equal(r.zonaNombre, 'Zona Sur');
  assert.ok(r.enZona.cantidad > 0 && r.enZona.gasto > 0);
  assert.equal(r.enZona.promedio, Math.round(r.enZona.gasto / r.enZona.cantidad));
  assert.ok(r.general.cantidad > r.enZona.cantidad, 'el total general suma todas las zonas');
  assert.ok(r.ranking.every((x, i, l) => !i || l[i - 1].valor <= x.valor), 'del más económico al más caro');
  assert.ok(r.ranking.every((x) => x.zona === 'Zona Sur'));
  assert.deepEqual(r.ranking.map((x) => x.masEconomico), r.ranking.map((x, i) => i === 0), 'la etiqueta «Más económico en la zona» va en el primer puesto');
  assert.equal(r.masEconomico.valor, r.minimo);
  assert.ok(r.ranking[0].difPct < 0 && r.ranking[r.ranking.length - 1].difPct > 0, 'diferencia contra el promedio');
  assert.equal(r.ranking[0].sobrecostoMes, 0);
  assert.ok(r.ahorroMensual > 0, 'oportunidad de ahorro al derivar al más económico');
  assert.equal(r.ahorroMensual, Math.round(r.ranking.reduce((s, x) => s + x.sobrecostoMes, 0)));
  assert.equal(r.ahorroAnual, Math.round(r.ahorroMensual * 12));

  // Empresa y período
  const porEmpresa = ['care', 'celius', 'myc'].map((u) => a({ zona: 'Zona Sur', practica: 'rx', unidad: u }));
  assert.equal(porEmpresa.reduce((s, x) => s + x.enZona.cantidad, 0), r.enZona.cantidad, 'Care Salud + Celius + MyC = todas');
  porEmpresa.forEach((x) => assert.ok(x.ranking.every((f) => f.unidades.includes(x.unidad)), `${x.unidadNombre}: solo prestadores que la atienden`));
  const cant = ['mes', '3m', '6m', 'anio'].map((periodo) => a({ zona: 'Zona Sur', practica: 'lab', periodo }).enZona.cantidad);
  assert.ok(cant.every((x, i) => !i || cant[i - 1] < x), `más meses, más prácticas: ${cant.join(' < ')}`);

  // Todas las zonas: cada prestador se compara con el más económico de su propia zona
  const todas = a({ zona: '', practica: 'lab' });
  assert.equal(todas.zonaNombre, 'Todas las zonas (General)');
  todas.ranking.forEach((x) => assert.equal(x.valorMasEconomicoZona, Math.min(...todas.ranking.filter((y) => y.zona === x.zona).map((y) => y.valor))));
  assert.ok(todas.ahorroMensual > 0);
  assert.equal(JSON.stringify([db.prestadores, db.listasValores, db.consumosPrest]), antes, 'el buscador solo lee');
});

test('consumo de cada prestador: sin las liquidaciones (Prestadores y convenios) sale del consumo por zona', () => {
  const db = demo.generar({ hoy: HOY });
  const pid = db.consumosPrest.find((c) => c.practica === 'rx').prestadorId;
  const vista = modelo.filtrar(db, 'prestaciones');
  assert.equal(vista.liquidaciones, undefined);
  const { porCodigo } = P.consumoPorCodigo(vista, pid, 6, HOY);
  assert.ok(porCodigo['320101'] > 0, 'radiografías del prestador, en el código de referencia 32.01.01');
  const desde = fechas.sumarMeses(fechas.periodo(HOY), -6);
  const esperado = db.consumosPrest.filter((c) => c.prestadorId === pid && c.practica === 'rx' && c.periodo >= desde).reduce((s, c) => s + c.cantidad, 0);
  assert.equal(porCodigo['320101'], esperado);
});

/* ---------- Internaciones y cirugías ---------- */
test('internaciones: «stent» e «internación» cuentan solo como palabra entera', () => {
  // Palabras que solo contienen el término no piden internación ni cirugía.
  const comunes = ['Tos persistente (R05)', 'Dolor persistente en rodilla derecha', 'Consulta con asistente social',
    'Infección resistente a antibióticos', 'Patología preexistente', 'Certificado internacional de vacunación',
    'Clasificación Internacional de Enfermedades (CIE-10)', 'TOS PERSISTENTE'];
  for (const t of comunes) {
    assert.equal(I.requiereInternacion({ practica: t }), '', `práctica «${t}»`);
    assert.equal(I.requiereInternacion({ diagnostico: t }), '', `diagnóstico «${t}»`);
    assert.equal(I.requiereInternacion({ items: [{ texto: t, codigo: '' }] }), '', `ítem «${t}»`);
  }
  // Las cirugías e internaciones de siempre se siguen detectando, también con el término al principio, al final,
  // en mayúsculas, en plural o entre signos.
  const quirurgicas = ['Colocación de stent coronario', 'Angioplastia', 'Colecistectomía laparoscópica', 'STENT',
    'Angioplastia con 2 stents', 'Control de stent (I25.1)', 'Cinecoronariografía con angioplastia y stent',
    'Internación clínica', 'Internaciones programadas', 'Reinternación', 'INTERNACIÓN', 'Internación en UTI',
    'Prótesis de cadera', 'Artroscopía de rodilla', 'Cirugía de cataratas', 'Bypass coronario'];
  for (const t of quirurgicas) assert.ok(I.requiereInternacion({ practica: t }), `«${t}» requiere internación o cirugía`);

  // Al derivar, «persistente» tampoco convierte una internación clínica en cirugía.
  const db = demo.generar({ hoy: HOY });
  const ctx = { usuario: 'Lucía Fernández', hoy: HOY, ahora: AHORA, nuevoId };
  const abiertas = db.autorizaciones.filter((x) => x.estado === 'pendiente' && !x.derivada && !['Legales', 'Internaciones'].includes(x.area));
  assert.ok(abiertas.length >= 2, 'hay pedidos abiertos para derivar');
  const derivar = (aut, campos) => {
    Object.assign(aut, { urgente: false, motivo: '', practicas: [] }, campos);
    const d = I.opsDerivar(db, aut.id, ctx);
    assert.ok(!d.error, d.error);
    return d.internacion.tipo;
  };
  assert.equal(derivar(abiertas[0], { practica: 'Internación clínica para estudio', diagnostico: 'Neumonía con tos persistente' }), 'Internación clínica');
  assert.equal(derivar(abiertas[1], { practica: 'Colocación de stent coronario', diagnostico: 'Angina inestable' }), 'Cirugía programada');
});

test('internaciones: lo que requiere internación o cirugía se deriva; el sector programa, interna, prorroga y da el egreso', () => {
  assert.ok(I.requiereInternacion({ practica: 'Colecistectomía laparoscópica' }));
  assert.ok(I.requiereInternacion({ items: [{ texto: 'Internación en UTI', codigo: '' }] }));
  assert.equal(I.requiereInternacion({ items: [{ texto: 'x', codigo: 'M001' }] }), 'Módulo de internación');
  assert.equal(I.requiereInternacion({ practica: 'Hemograma completo · Glucemia' }), '');
  assert.equal(I.requiereInternacion({ practica: 'Ecografía abdominal' }), '');

  const db = demo.generar({ hoy: HOY });
  const ctx = { usuario: 'Lucía Fernández', hoy: HOY, ahora: AHORA, nuevoId };
  const aut = db.autorizaciones.find((x) => x.numero === 'AUT-000052');
  assert.equal(aut.estado, 'pendiente');
  assert.ok(I.requiereInternacion(aut), 'el pedido de ejemplo requiere internación o cirugía');
  const d = I.opsDerivar(db, aut.id, ctx);
  assert.ok(!d.error, d.error);
  aplicar(db, d.ops);
  const x0 = db.internaciones.find((y) => y.id === d.internacion.id);
  assert.equal(x0.estado, 'derivada');
  assert.equal(x0.autorizacionId, aut.id);
  assert.equal(x0.pedido.derivadaPor, 'Lucía Fernández');
  assert.ok(P.EMPRESAS.some((e) => e.id === x0.unidad), 'con su empresa');
  assert.deepEqual([aut.area, aut.estado, aut.derivada.numero], ['Internaciones', 'en_auditoria', x0.numero]);
  assert.match(I.opsDerivar(db, aut.id, ctx).error, /ya está en Internaciones/);
  assert.match(I.opsDerivar(db, db.autorizaciones.find((y) => y.estado === 'aprobada').id, ctx).error, /abiertos/);

  const ctxInt = Object.assign({}, ctx, { usuario: 'Martín Ríos' });
  const san = db.prestadores.find((p) => /sanatorio/i.test(P.nombre(p)));
  const acc = (accion, datos) => { const r = I.opsAccion(db, x0.id, accion, datos, ctxInt); if (!r.error) aplicar(db, r.ops); return r; };
  assert.match(acc('programar', { fecha: '2026-12-01', prestadorId: san.id }).error, /anterior a hoy/);
  assert.ok(!acc('programar', { fecha: '2026-12-28', prestadorId: san.id, medicoTratante: 'Dr. Pablo Vera' }).error);
  assert.equal(x0.estado, 'programada');
  assert.equal(x0.sanatorio, P.nombre(san));
  assert.deepEqual([aut.estado, aut.vence], ['aprobada', fechas.sumarDias(HOY, I.VIGENCIA_DIAS)], 'el afiliado ve su pedido aprobado');
  assert.match(acc('ingreso', { fecha: '2026-12-21', prestadorId: san.id, diasAutorizados: 3, sector: 'Habitación (piso)' }).error, /posterior a hoy/);
  assert.match(acc('ingreso', { fecha: '2026-12-18', prestadorId: san.id, diasAutorizados: 3, sector: 'Pasillo' }).error, /sector/);
  assert.ok(!acc('ingreso', { fecha: '2026-12-18', prestadorId: san.id, diasAutorizados: 2, sector: 'Terapia intensiva (UTI)', habitacion: '4B' }).error);
  assert.deepEqual([x0.estado, x0.ingreso, I.diaInternacion(x0, HOY)], ['internado', '2026-12-18', 3]);
  assert.equal(I.prorrogaVencida(x0, HOY), true, 'cursa el día 3 con 2 autorizados');
  assert.match(acc('prorroga', { dias: 3, motivo: 'no' }).error, /motivo/);
  assert.ok(!acc('prorroga', { dias: 3, motivo: 'Evolución postoperatoria' }).error);
  assert.deepEqual([I.diasAutorizados(x0), I.prorrogaVencida(x0, HOY)], [5, false]);
  assert.ok(!acc('material', { descripcion: 'Malla de polipropileno', cantidad: 1 }).error);
  assert.match(acc('cancelar', { motivo: 'Ya no hace falta' }).error, /Solo se cancela/);
  assert.match(acc('egreso', { fecha: '2026-12-17', tipo: 'Alta médica' }).error, /anterior al ingreso/);
  assert.ok(!acc('egreso', { fecha: '2026-12-20', tipo: 'Alta médica' }).error);
  assert.deepEqual([x0.estado, I.diaInternacion(x0, HOY), x0.egreso.por], ['egresado', 2, 'Martín Ríos']);
  assert.deepEqual(x0.historial.map((h) => h.por), ['Lucía Fernández', 'Martín Ríos', 'Martín Ríos', 'Martín Ríos', 'Martín Ríos', 'Martín Ríos'], 'cada paso con el nombre de quien lo hizo');

  // Ingreso por guardia cargado por el sector, con la cobertura del paciente
  const af = db.afiliados.find((a) => a.estado === 'activo' && a.dni);
  assert.match(I.opsNueva(db, { tipo: 'Internación por urgencia' }, ctxInt).error, /Buscá primero/);
  const nueva = I.opsNueva(db, { afiliadoId: af.id, miembroId: af.id, tipo: 'Internación por urgencia', prestadorId: san.id, fecha: HOY, diasAutorizados: 2, sector: 'Guardia / observación', diagnostico: 'Dolor abdominal agudo' }, ctxInt);
  assert.ok(!nueva.error, nueva.error);
  assert.deepEqual([nueva.internacion.estado, nueva.internacion.origen], ['internado', 'Aviso del sanatorio (guardia)']);
  assert.ok(nueva.internacion.coberturaAlCargar);

  // Monitor: los totales cierran por empresa y por sanatorio
  const est = I.estadisticas(db, HOY);
  assert.ok(est.internados > 0);
  assert.equal(est.porEmpresa.reduce((s, e) => s + e.internados, 0), est.internados);
  assert.equal(est.porEmpresa.reduce((s, e) => s + e.programadas, 0), est.programadas);
  assert.equal(est.porSanatorio.reduce((s, e) => s + e.internados, 0), est.internados);
  assert.deepEqual(est.porEmpresa.map((e) => e.nombre), ['Care Salud', 'Celius', 'MyC']);
});

test('cobertura puntual: una persona por DNI o CUIL/CUIT, nunca por nombre ni el padrón entero', () => {
  const db = demo.generar({ hoy: HOY });
  const af = db.afiliados.find((a) => a.estado === 'activo' && a.dni && a.cuit);
  const porDni = I.coberturaPuntual(db, af.dni, HOY);
  assert.equal(porDni.ok, true);
  assert.equal(porDni.afiliadoId, af.id);
  assert.ok(['verde', 'ambar', 'rojo'].includes(porDni.veredicto.tono));
  const conGuiones = I.coberturaPuntual(db, af.cuit, HOY);
  assert.equal(conGuiones.afiliadoId, af.id);
  assert.equal(I.coberturaPuntual(db, `${af.nombre} ${af.apellido}`, HOY).ok, false, 'no busca por nombre');
  ['cuota', 'email', 'telefono', 'integrantes', 'domicilio'].forEach((k) => assert.equal(porDni[k], undefined, `sin ${k}`));

  // Padrón del sector: solo las personas de sus propios pedidos e internaciones
  const filas = require('../js/core/credenciales-alta.js').padronGeneral(db, HOY);
  const pares = (xs) => new Set(xs.map((f) => `${f.afiliadoId}|${f.miembroId}`));
  const deAut = I.padronDelSector(db, filas, ['autorizaciones']);
  const esperado = pares(db.autorizaciones.map((x) => ({ afiliadoId: x.afiliadoId, miembroId: x.miembroId || x.afiliadoId })));
  assert.ok(deAut.length > 0 && deAut.length < filas.length);
  deAut.forEach((f) => assert.ok(esperado.has(`${f.afiliadoId}|${f.miembroId}`)));
  assert.ok(I.padronDelSector(db, filas, ['internaciones']).length < filas.length);
  assert.deepEqual(I.padronDelSector(db, filas, modelo.areasDe('prestaciones')), []);
  assert.deepEqual(I.padronDelSector(db, filas, modelo.areasDe('liquidacion')), []);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-sectores-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
const { server, chat, credenciales, esperarRegistro, _db } = require('../server/server.js');
let BASE = '';
async function pedir(cookie, ruta, opts = {}) {
  const headers = { Origin: BASE };
  if (cookie) headers.Cookie = cookie;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const r = await fetch(BASE + ruta, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
async function ingresar(usuario, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario, password }) });
  assert.equal(r.status, 200, usuario);
  return r.headers.get('set-cookie').split(';')[0];
}
const ops = (cookie, lista) => pedir(cookie, '/api/ops', { json: { ops: lista } });

test('servidor: cada sector usa solo sus rutas y recibe solo sus datos', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });
  const hoy = fechas.hoy();
  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const u = {};
  for (const [usuario, rol, nombre] of [['conv', 'prestaciones', 'Prestadores y convenios'], ['aut', 'autorizaciones', 'Lucía Fernández'], ['int', 'internaciones', 'Martín Ríos'], ['liq', 'liquidacion', 'Liquidación de facturas'], ['med', 'medico', 'Dra. Ana Torres'], ['cred', 'credenciales', 'Área Credenciales']]) {
    assert.equal((await pedir(admin, '/api/usuarios', { json: { usuario, password: `clave-${usuario}-12345`, rol, nombre, email: `${usuario}@example.com` } })).status, 200);
    u[usuario] = await ingresar(usuario, `clave-${usuario}-12345`);
  }
  const ayer = fechas.sumarDias(hoy, -1);
  assert.equal((await ops(admin, [
    { op: 'insert', col: 'planes', rec: { id: 'pl1', nombre: 'Plan Único', unidad: 'Care Salud', cuota: 0 } },
    { op: 'insert', col: 'afiliados', rec: { id: 'af1', numero: 'AF-000101', nombre: 'Ana', apellido: 'Pérez', dni: '30111222', cuit: '27-30111222-4', planId: 'pl1', estado: 'activo', alta: '2025-01-01', cuota: 1000, email: 'ana@example.com', integrantes: [] } },
    { op: 'insert', col: 'afiliados', rec: { id: 'af2', numero: 'AF-000102', nombre: 'Luis', apellido: 'Gómez', dni: '28999888', cuit: '20-28999888-3', planId: 'pl1', estado: 'activo', alta: '2025-01-01', cuota: 1000, integrantes: [] } },
    { op: 'insert', col: 'prestadores', rec: { id: 'pr1', nombreFantasia: 'Sanatorio Sur', cuit: '30-11111111-1', tipo: 'Sanatorio', zona: 'Zona Sur', unidades: ['care'] } },
    { op: 'insert', col: 'autorizaciones', rec: { id: 'au1', numero: 'AUT-000001', afiliadoId: 'af1', miembroId: 'af1', estado: 'pendiente', practica: 'Colecistectomía laparoscópica', solicitadaEn: `${ayer}T13:00:00.000Z`, historial: [] } },
    { op: 'insert', col: 'liquidaciones', rec: { id: 'lq1', prestadorId: 'pr1', periodo: hoy.slice(0, 7), tipo: 'Ambulatorio', estado: 'En revisión', lineas: [{ fecha: hoy, afiliado: 'AF-000101', codigo: '420101', descripcion: 'Consulta', cantidad: 1, importe: 1000 }] } }
  ])).status, 200);

  // Cobertura puntual: Autorizaciones, Internaciones y Dirección
  for (const quien of ['aut', 'int']) {
    const r = await pedir(u[quien], '/api/prestacional/cobertura?doc=30.111.222');
    assert.equal(r.status, 200, quien);
    assert.deepEqual([r.data.cobertura.ok, r.data.cobertura.nombre], [true, 'Ana Pérez']);
  }
  assert.equal((await pedir(admin, '/api/prestacional/cobertura?doc=27-30111222-4')).data.cobertura.afiliadoId, 'af1');
  assert.equal((await pedir(u.aut, `/api/prestacional/cobertura?doc=${encodeURIComponent('Ana Pérez')}`)).data.cobertura.ok, false, 'no busca por nombre');
  for (const quien of ['conv', 'liq', 'med', 'cred']) assert.equal((await pedir(u[quien], '/api/prestacional/cobertura?doc=30111222')).status, 403, quien);

  // Derivar: solo quien opera Autorizaciones
  for (const quien of ['conv', 'int', 'liq', 'med']) assert.equal((await pedir(u[quien], '/api/prestacional/internaciones/derivar', { json: { autorizacionId: 'au1' } })).status, 403, quien);
  const der = await pedir(u.aut, '/api/prestacional/internaciones/derivar', { json: { autorizacionId: 'au1', notas: 'Cirugía programada por el cirujano' } });
  assert.equal(der.status, 201);
  const intId = der.data.internacion.id;
  assert.deepEqual([der.data.internacion.estado, der.data.internacion.pedido.derivadaPor], ['derivada', 'Lucía Fernández']);
  assert.equal(_db().autorizaciones.find((x) => x.id === 'au1').area, 'Internaciones');
  assert.equal((await pedir(u.aut, '/api/prestacional/internaciones/derivar', { json: { autorizacionId: 'au1' } })).status, 409, 'ya derivado');

  // Operar internaciones: solo el sector (y Dirección); Dirección médica consulta el Monitor
  const accion = (cookie, a, datos) => pedir(cookie, '/api/prestacional/internaciones/accion', { json: { id: intId, accion: a, datos } });
  const enMed = await accion(u.med, 'programar', { fecha: fechas.sumarDias(hoy, 5), prestadorId: 'pr1' });
  assert.equal(enMed.status, 403);
  assert.match(enMed.data.error, /Monitor/);
  for (const quien of ['aut', 'conv', 'liq']) assert.equal((await accion(u[quien], 'programar', { fecha: fechas.sumarDias(hoy, 5), prestadorId: 'pr1' })).status, 403, quien);
  const prog = await accion(u.int, 'programar', { fecha: fechas.sumarDias(hoy, 5), prestadorId: 'pr1' });
  assert.equal(prog.status, 200);
  assert.deepEqual([prog.data.internacion.estado, prog.data.internacion.sanatorio], ['programada', 'Sanatorio Sur']);
  assert.equal(_db().autorizaciones.find((x) => x.id === 'au1').estado, 'aprobada');
  assert.equal((await accion(u.int, 'egreso', { fecha: hoy, tipo: 'Alta médica' })).status, 409, 'el egreso es para un internado');
  assert.equal((await accion(u.int, 'ingreso', { fecha: hoy, prestadorId: 'pr1', diasAutorizados: 2, sector: 'Habitación (piso)' })).status, 200);
  const nueva = await pedir(u.int, '/api/prestacional/internaciones/accion', { json: { accion: 'nueva', datos: { afiliadoId: 'af1', miembroId: 'af1', tipo: 'Internación clínica', prestadorId: 'pr1', fecha: hoy, diasAutorizados: 3, sector: 'Habitación (piso)', diagnostico: 'Neumonía' } } });
  assert.equal(nueva.status, 201);
  // Por la vía genérica no se escriben internaciones ni el consumo por zona
  assert.equal((await ops(u.int, [{ op: 'update', col: 'internaciones', id: intId, patch: { estado: 'egresado' } }])).status, 400);
  assert.equal((await ops(u.conv, [{ op: 'insert', col: 'consumosPrest', rec: { id: 'cx', periodo: hoy.slice(0, 7), prestadorId: 'pr1', practica: 'rx', cantidad: 1, importe: 1 } }])).status, 400);
  assert.equal((await ops(u.liq, [{ op: 'update', col: 'prestadores', id: 'pr1', patch: { zona: 'CABA' } }])).status, 400, 'Liquidación no edita prestadores');
  assert.equal((await ops(u.aut, [{ op: 'update', col: 'liquidaciones', id: 'lq1', patch: { observaciones: 'x' } }])).status, 400, 'Autorizaciones no toca liquidaciones');

  // Lo que recibe cada sector
  const datosDe = async (quien) => (await pedir(u[quien], '/api/datos')).data;
  const conv = await datosDe('conv');
  assert.deepEqual(conv.padronCobertura, [], 'Prestadores y convenios: sin listado del padrón');
  ['afiliados', 'autorizaciones', 'liquidaciones', 'internaciones'].forEach((c) => assert.equal(conv[c], undefined, `Prestadores y convenios no recibe ${c}`));
  const aut = await datosDe('aut');
  assert.equal(aut.afiliados, undefined);
  assert.deepEqual(aut.padronCobertura.map((f) => f.afiliadoId), ['af1'], 'Autorizaciones: solo la cobertura de sus pedidos');
  ['liquidaciones', 'listasValores', 'auditorias'].forEach((c) => assert.equal(aut[c], undefined, `Autorizaciones no recibe ${c}`));
  const int = await datosDe('int');
  assert.deepEqual(int.padronCobertura.map((f) => f.afiliadoId), ['af1']);
  assert.equal(int.internaciones.length, 2);
  const liq = await datosDe('liq');
  assert.equal(liq.afiliados, undefined);
  assert.deepEqual(liq.padronCobertura, []);
  assert.deepEqual(liq.historialCobertura.map((a) => a.id), ['af1'], 'Liquidación: el alta y la baja de quienes figuran en sus facturas');
  ['cuota', 'email', 'telefono'].forEach((k) => assert.equal(liq.historialCobertura[0][k], undefined, `sin ${k}`));
  const med = await datosDe('med');
  assert.equal(med.internaciones.length, 2, 'Dirección médica ve el Monitor');
  assert.ok(!med.padronCobertura.some((f) => f.afiliadoId === 'af2'), 'sin el listado abierto del padrón');
  const cred = await datosDe('cred');
  assert.ok(Array.isArray(cred.afiliados), 'Credenciales digitales arma el Padrón general');
});
