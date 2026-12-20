/* ==========================================================================
   Pruebas · Credenciales digitales: circuito de altas
   Alta automática por plan, provisorias de 15 días para la familia, papeles
   por vínculo, robot de avisos (mail + WhatsApp), enlace seguro del afiliado,
   validación de papeles, tilde manual de alta/baja, bajas del padrón ARCA/SSS
   y Padrón General para Prestaciones, Telemedicina y Liquidaciones.
   ========================================================================== */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../js/core/credenciales.js');
const CA = require('../js/core/credenciales-alta.js');
const modelo = require('../js/core/modelo.js');
const demo = require('../js/core/demo.js');
const O = require('../js/core/ordenes.js');
const I = require('../js/core/internaciones.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
let sec = 0;
const nuevoId = (p) => `${p}_prueba${++sec}`;
const ahora = () => new Date().toISOString();
const usuario = { id: 'u-prueba', nombre: 'Operadora de Prueba' };
function aplicar(db, ops) {
  ops.forEach((op) => {
    if (op.op === 'insert') (db[op.col] = db[op.col] || []).push(op.rec);
    else { const r = (db[op.col] || []).find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); }
  });
}
// Familias de los datos de ejemplo (por DNI del titular)
const AGUIRRE = '31245678'; // Plan Único: titular activo, familia con provisorias
const OJEDA = '29876123'; // PMO: familia suspendida por documentación vencida
const PONCE = '33445566'; // PMO: hijo con provisoria a 2 días de vencer
const BENITEZ = '31987321'; // Génesis Híbrido: espera la 1.ª cuota
const SOSA = '30222999'; // PMO sin familia
const DELGADO = '38654321'; // Génesis Directo: espera la 1.ª cuota
const titular = (db, dni) => db.afiliados.find((a) => String(a.dni) === dni);
const familiar = (a, nombre) => C.miembros(a).find((m) => !m.titular && m.nombre.startsWith(nombre));

test('reglas: el alta automática del titular depende del plan', () => {
  assert.deepEqual(CA.reglaDe('unico').requisitos, ['ficha', 'qr', 'aporte']);
  assert.deepEqual(CA.reglaDe('pmo').requisitos, ['ficha', 'qr', 'aporte'], 'Celius y MyC (PMO) igual que el Plan Único');
  assert.deepEqual(CA.reglaDe('hibrido').requisitos, ['ficha', 'qr', 'contrato', 'cuota']);
  assert.deepEqual(CA.reglaDe('directo').requisitos, ['ficha', 'contrato', 'cuota'], 'el prepago no lleva QR');
});

test('papeles obligatorios según el vínculo de cada familiar', () => {
  const req = (vinculo) => CA.papelesRequeridos({ titular: false, vinculo });
  assert.deepEqual(req('Hijo/a'), ['dni', 'partida_nacimiento']);
  assert.deepEqual(req('Cónyuge'), ['dni', 'partida_matrimonio']);
  assert.deepEqual(req('Concubino/a'), ['dni', 'convivencia']);
  assert.deepEqual(req('Conviviente'), ['dni', 'convivencia']);
  ['Sobrino a cargo', 'Madre a cargo', 'Padre a cargo', 'Menor con guarda'].forEach((v) => assert.deepEqual(req(v), ['dni', 'a_cargo'], v));
  assert.deepEqual(CA.papelesRequeridos({ titular: true }), [], 'el titular ya validó todo en la Ficha');
});

test('provisoria de 15 días: aprobar el papel la vuelve definitiva; observar lo devuelve y avisa sin guardar el enlace', () => {
  const db = demo.generar();
  const A = titular(db, AGUIRRE);
  const alta = CA.altaDe(db, A.id);
  assert.ok(alta && alta.activadaEn, 'Plan Único: activa al aprobar la Ficha con QR');
  assert.equal(CA.coberturaPersona(db, A, A.id, hoy).clave, 'definitivo');
  const benja = familiar(A, 'Benjamín');
  const cob = CA.coberturaPersona(db, A, benja.miembroId, hoy);
  assert.equal(cob.clave, 'provisorio');
  assert.match(cob.texto, /^Provisorio \(\d+ días? restantes?\)$/);
  assert.equal(cob.habilitado, true, 'la provisoria habilita prestaciones hasta el vencimiento');
  const dni = CA.situacionMiembro(db, A, benja, hoy).papeles.find((p) => p.id === 'dni');
  assert.equal(dni.estado, 'recibido', 'Documentación recibida — Pendiente de validar');

  // Observar: vuelve a faltar y el robot arma el aviso por mail y WhatsApp (sin guardar el enlace)
  const db2 = demo.generar();
  const A2 = titular(db2, AGUIRRE);
  const dni2 = CA.situacionMiembro(db2, A2, familiar(A2, 'Benjamín'), hoy).papeles.find((p) => p.id === 'dni');
  const obs = CA.opsObservarPapel(db2, { papelId: dni2.registro.id, motivo: 'La imagen está borrosa o no se lee', detalle: 'Sacala con luz', usuario, ahora: ahora(), nuevoId });
  aplicar(db2, obs.ops);
  assert.equal(CA.situacionMiembro(db2, A2, familiar(A2, 'Benjamín'), hoy).papeles.find((p) => p.id === 'dni').estado, 'observado');
  const enlace = `https://prepaga.example/papeles.html#${'Q'.repeat(32)}`;
  const av = CA.avisosEtapa(db2, CA.altaDe(db2, A2.id), 'observado', { hoy, ahora: ahora(), nuevoId, empresa: 'Prepaga de prueba', canales: { email: true, whatsapp: true }, enlace, observado: { papel: 'DNI', miembro: 'Benjamín', motivo: obs.observacion } });
  assert.deepEqual(av.avisos.map((x) => x.canal).sort(), ['email', 'whatsapp']);
  assert.match(av.mensaje.texto || JSON.stringify(av.mensaje), /borrosa/);
  assert.ok(!JSON.stringify(av.avisos).includes('Q'.repeat(32)), 'el enlace seguro no queda guardado en el registro del aviso');

  // Aprobar: la provisoria pasa al instante a Activa definitiva y sale de la cola del robot
  const r = CA.opsAprobarPapel(db, { papelId: dni.registro.id, usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, r.ops);
  assert.equal(r.definitiva, true);
  const despues = CA.coberturaPersona(db, A, benja.miembroId, hoy);
  assert.equal(despues.clave, 'definitivo');
  assert.equal(C.esProvisoria(C.credencialDe(db, A.id, benja.miembroId)), false, 'sin contador de 15 días');
  const cola = CA.colaRobot(db, hoy).find((x) => x.afiliado.id === A.id);
  assert.ok(!cola || !cola.pendientes.some((s) => s.miembro.miembroId === benja.miembroId), 'el robot deja de reclamarle');
  const h = CA.historialDe(db, A.id)[0];
  assert.equal(h.accion, 'papel_aprobado');
  assert.equal(h.por, 'Operadora de Prueba');
});

test('día 15 sin papeles validados: la provisoria se suspende sola, el token se bloquea y se reactiva al aprobar', () => {
  const db = demo.generar();
  const P = titular(db, PONCE);
  const alta = CA.altaDe(db, P.id);
  const joaquin = familiar(P, 'Joaquín');
  const cred = C.credencialDe(db, P.id, joaquin.miembroId);
  assert.equal(CA.coberturaPersona(db, P, joaquin.miembroId, hoy).clave, 'provisorio');

  aplicar(db, CA.opsSimularDias(db, 'vencimiento', { altaIds: [alta.id], hoy }).ops);
  const b = CA.planBarrido(db, { hoy, ahora: ahora(), nuevoId });
  aplicar(db, b.ops);
  assert.ok(b.suspendidas.length >= 1);
  assert.ok(b.anular.includes(cred.id), 'el barrido pide anular los tokens de la provisoria vencida');
  assert.ok(b.avisos.some((x) => x.etapa === 'suspension' && (x.altaId || (x.alta || {}).id) === alta.id), 'aviso del día 15 con el enlace para reactivarla');
  const cob = CA.coberturaPersona(db, P, joaquin.miembroId, hoy);
  assert.equal(cob.clave, 'suspendido');
  assert.equal(cob.texto, 'Suspendido — falta documentación');
  assert.equal(cob.habilitado, false);
  assert.equal(C.estadoEfectivo(db, C.credencialDe(db, P.id, joaquin.miembroId), hoy), 'suspendida_doc');
  assert.match(C.motivoNoValida('suspendida_doc'), /documentación vencida/);

  // Regulariza: completa el DNI y la validación la reactiva como Activa definitiva
  const rec = CA.opsRecibirPapel(db, { afiliadoId: P.id, miembroId: joaquin.miembroId, papel: 'dni', archivos: [{ docId: 'doc-frente', nombre: 'frente.jpg', tipo: 'image/jpeg', tamano: 2000, cara: 'frente' }, { docId: 'doc-dorso', nombre: 'dorso.jpg', tipo: 'image/jpeg', tamano: 2000, cara: 'dorso' }], origen: 'enlace', usuario, ahora: ahora(), nuevoId });
  aplicar(db, rec.ops);
  assert.equal(rec.estado, 'recibido');
  const ap = CA.opsAprobarPapel(db, { papelId: rec.papelId, usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, ap.ops);
  assert.equal(ap.reactivada, true);
  assert.equal(CA.coberturaPersona(db, P, joaquin.miembroId, hoy).clave, 'definitivo');
});

test('tilde manual: la baja bloquea al instante, el alta manual reactiva con la etiqueta interna y el robot no la pisa', () => {
  const db = demo.generar();
  const A = titular(db, AGUIRRE);
  const lucia = familiar(A, 'Lucía');
  assert.throws(() => CA.opsManual(db, { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'baja', motivo: '   ', usuario, hoy, nuevoId }), /motivo/);
  const baja = CA.opsManual(db, { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'baja', motivo: 'Decisión administrativa / gerencia', usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, baja.ops);
  assert.deepEqual(baja.anular, [C.credencialDe(db, A.id, lucia.miembroId).id], 'token bloqueado');
  let cob = CA.coberturaPersona(db, A, lucia.miembroId, hoy);
  assert.equal(cob.clave, 'baja_manual');
  assert.equal(cob.habilitado, false);
  assert.equal(C.valida(C.estadoEfectivo(db, C.credencialDe(db, A.id, lucia.miembroId), hoy)), false);
  const h = CA.historialDe(db, A.id)[0];
  assert.equal(h.accion, 'baja_manual');
  assert.equal(h.motivo, 'Decisión administrativa / gerencia');
  assert.equal(h.por, 'Operadora de Prueba');
  assert.match(h.en, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'fecha y hora');

  const alta = CA.opsManual(db, { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'alta', motivo: 'Error del sistema', usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, alta.ops);
  cob = CA.coberturaPersona(db, A, lucia.miembroId, hoy);
  assert.equal(cob.clave, 'definitivo');
  assert.equal(cob.manual, true, 'etiqueta interna «Habilitación manual»');
  const fila = CA.padronGeneral(db, hoy).find((f) => f.afiliadoId === A.id && f.miembroId === lucia.miembroId);
  assert.equal(fila.cobertura.habilitado, true, 'habilitada en el Padrón General');

  // Una suspendida por documentación se puede habilitar a mano, por encima del plazo de 15 días
  const O = titular(db, OJEDA);
  const dani = familiar(O, 'Daniela');
  assert.equal(CA.coberturaPersona(db, O, dani.miembroId, hoy).clave, 'suspendido');
  aplicar(db, CA.opsManual(db, { afiliadoId: O.id, miembroId: dani.miembroId, accion: 'alta', motivo: 'Excepción autorizada', usuario, hoy, ahora: ahora(), nuevoId }).ops);
  assert.equal(CA.coberturaPersona(db, O, dani.miembroId, hoy).habilitado, true);
  aplicar(db, CA.planBarrido(db, { hoy, ahora: ahora(), nuevoId }).ops);
  assert.equal(CA.coberturaPersona(db, O, dani.miembroId, hoy).habilitado, true, 'el barrido automático no pisa la habilitación manual');
});

test('1.ª cuota: Génesis Directo e Híbrido se activan recién con la cuota acreditada', () => {
  const db = demo.generar();
  const S = titular(db, DELGADO);
  assert.equal(CA.coberturaPersona(db, S, S.id, hoy).clave, 'pendiente');
  assert.match(CA.indicadorTitular(db, S, hoy).texto, /1\.ª cuota/);
  assert.throws(() => CA.opsCuota(db, S.id, { fecha: fechas.sumarDias(hoy, 1), usuario, hoy, nuevoId }), /futura/);
  const r = CA.opsCuota(db, S.id, { fecha: hoy, medio: 'Mercado Pago', referencia: 'OP-1', usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, r.ops);
  assert.equal(r.activada, true);
  assert.equal(CA.coberturaPersona(db, S, S.id, hoy).clave, 'definitivo');
  assert.throws(() => CA.opsCuota(db, S.id, { fecha: hoy, usuario, hoy, nuevoId }), /ya está confirmada/);

  const B = titular(db, BENITEZ);
  const pablo = familiar(B, 'Pablo');
  assert.equal(CA.coberturaPersona(db, B, pablo.miembroId, hoy).clave, 'pendiente');
  const rb = CA.opsCuota(db, B.id, { fecha: hoy, medio: 'Transferencia bancaria', usuario, hoy, ahora: ahora(), nuevoId });
  aplicar(db, rb.ops);
  assert.equal(rb.activada, true);
  assert.equal(rb.provisorias.length, 1, 'el cónyuge recibe su provisoria');
  const cob = CA.coberturaPersona(db, B, pablo.miembroId, hoy);
  assert.equal(cob.clave, 'provisorio');
  assert.equal(cob.texto, 'Provisorio (15 días restantes)');

  const So = titular(db, SOSA);
  assert.throws(() => CA.opsCuota(db, So.id, { fecha: hoy, usuario, hoy, nuevoId }), /no lleva cuota/, 'PMO: cubierto por aportes');
});

test('bajas del padrón ARCA/SSS: ejecutar la baja bloquea al grupo y queda con fecha, usuario y motivo', () => {
  const db = demo.generar();
  const pend = CA.bajasPendientes(db);
  assert.ok(pend.length >= 1, 'hay bajas marcadas «Pendiente baja de credencial» en Afiliados');
  const a = pend.find((x) => C.credencialesDe(db, x.id).length) || pend[0];
  const r = CA.opsEjecutarBaja(db, a.id, { motivo: 'Cambio de obra social', usuario, ahora: ahora(), nuevoId });
  aplicar(db, r.ops);
  assert.equal(CA.bajasPendientes(db).length, pend.length - 1);
  assert.equal(r.anular.length, r.cantidad);
  C.miembros(a).forEach((m) => assert.equal(CA.coberturaPersona(db, a, m.miembroId, hoy).habilitado, false, m.nombre));
  const h = CA.historialDe(db, a.id)[0];
  assert.equal(h.accion, 'baja_padron');
  assert.equal(h.por, 'Operadora de Prueba');
  assert.equal(h.motivo, 'Cambio de obra social');
  assert.throws(() => CA.opsEjecutarBaja(db, a.id, { motivo: 'otra vez', usuario, nuevoId }), /ya se ejecutó/);
});

test('Padrón General: el listado abierto es de Dirección y Credenciales; los sectores de Prestacional solo sus pacientes; Telemedicina solo los suyos', () => {
  const db = demo.generar();
  assert.equal(CA.padronParaRol(db, modelo.ROLES.comercial.modulos, hoy), null, 'Comercial lo calcula en el navegador');
  assert.deepEqual(modelo.PADRON_GENERAL_ROLES.slice().sort(), ['admin', 'credenciales']);
  ['prestaciones', 'autorizaciones', 'internaciones', 'liquidacion', 'medico'].forEach((r) => assert.equal(modelo.vePadronGeneral(r), false, `${r} no ve el listado abierto`));
  // Prestadores y convenios y Liquidación no reciben personas; Autorizaciones e Internaciones, solo las de sus pedidos
  const general = CA.padronParaRol(db, modelo.ROLES.prestaciones.modulos, hoy);
  const sector = (rol) => I.padronDelSector(db, general, modelo.areasDe(rol));
  assert.equal(sector('prestaciones').length, 0);
  assert.equal(sector('liquidacion').length, 0);
  const deAut = new Set(db.autorizaciones.map((x) => `${x.afiliadoId}|${x.miembroId || x.afiliadoId}`));
  const aut = sector('autorizaciones');
  assert.ok(aut.length > 0 && aut.length < general.length && aut.every((f) => deAut.has(`${f.afiliadoId}|${f.miembroId}`)));
  const deInt = new Set(db.internaciones.map((x) => `${x.afiliadoId}|${x.miembroId || x.afiliadoId}`));
  const int = sector('internaciones');
  assert.ok(int.length > 0 && int.every((f) => deInt.has(`${f.afiliadoId}|${f.miembroId}`)));
  // El padrón completo (Dirección y Credenciales)
  const pres = CA.padronGeneral(db, hoy);
  assert.ok(pres.length > 10);
  const claves = new Set(pres.map((f) => f.cobertura.clave));
  ['definitivo', 'provisorio', 'suspendido', 'baja_manual'].forEach((k) => assert.ok(claves.has(k), `etiqueta ${k}`));
  assert.ok(pres.filter((f) => f.cobertura.clave !== 'definitivo' && f.cobertura.clave !== 'provisorio').every((f) => !f.cobertura.habilitado), 'rojo = bloqueado');
  const tele = CA.padronParaRol(db, modelo.ROLES.telemedico.modulos, hoy);
  const pares = new Set(db.consultasTele.filter((c) => !c.servicio || c.servicio === 'humano').map((c) => `${c.afiliadoId}|${c.pacienteId}`));
  assert.ok(tele.length > 0 && tele.length < pres.length);
  assert.ok(tele.every((f) => pares.has(`${f.afiliadoId}|${f.miembroId}`)));

  assert.equal(modelo.veCredenciales('auditor'), false, 'oculto para Auditoría comercial');
  assert.equal(modelo.veCredenciales('admin'), true);
  const vAud = modelo.filtrar(db, 'auditor');
  ['altasCredencial', 'papelesCredencial', 'historialCredencial'].forEach((c) => assert.equal((vAud[c] || []).length, 0, c));
  assert.equal(modelo.operaCredenciales({ rol: 'admin' }), true);
  assert.equal(modelo.operaCredenciales({ rol: 'comercial' }), false, 'Comercial lo ve en modo lectura');
  assert.equal(modelo.operaCredenciales({ rol: 'comercial', permisos: { credenciales: true } }), true, 'con permiso explícito');
  assert.equal(modelo.operaCredenciales({ rol: 'auditor', permisos: { credenciales: true } }), false);
});

test('rol «Credenciales digitales (operativo)»: opera el circuito, entra directo al módulo y ve los requisitos sin ver las Fichas', () => {
  const r = modelo.ROLES.credenciales;
  assert.ok(r, 'existe el rol del área operativa');
  assert.equal(r.inicio, 'credenciales');
  // Su menú: Credenciales digitales (con «Ver como la App»), Padrón general (cobertura) y Agenda y tareas. Sin Afiliados
  assert.deepEqual(r.menu.map((g) => g.items), [['credenciales', 'padron'], ['vencimientos']]);
  assert.equal(modelo.operaCredenciales({ rol: 'credenciales' }), true, 'opera sin permiso extra');
  assert.equal(modelo.veCredenciales('credenciales'), true);
  assert.equal(modelo.puede('credenciales', 'ventas'), false, 'no ve las Fichas');
  assert.equal(modelo.puede('credenciales', 'finanzas'), false);

  const db = demo.generar();
  const v = modelo.filtrar(db, 'credenciales', { id: 'u', rol: 'credenciales' });
  assert.equal(v.fichas, undefined, 'las Fichas no viajan');
  assert.ok(v.altasCredencial.length >= 5);
  // Sin las Fichas, los requisitos del alta se calculan mal: llegan ya calculados
  const req = CA.requisitosParaRol(db, { modulos: r.modulos, ve: true }, hoy);
  assert.equal(Object.keys(req).length, db.altasCredencial.length);
  assert.ok(v.altasCredencial.some((alta) => CA.estadoAlta(v, alta, hoy).falta !== CA.estadoAlta(db, alta, hoy).falta), 'sin los requisitos calculados, el estado sale mal');
  v.requisitosAltas = req;
  v.altasCredencial.forEach((alta) => {
    const a = CA.estadoAlta(db, alta, hoy), b = CA.estadoAlta(v, alta, hoy);
    assert.equal(b.falta, a.falta);
    assert.equal(b.motivo, a.motivo);
    assert.deepEqual(b.requisitos.map((x) => [x.id, x.ok, x.detalle]), a.requisitos.map((x) => [x.id, x.ok, x.detalle]));
  });
  const delgado = CA.altaDe(db, titular(db, DELGADO).id);
  assert.equal(CA.estadoAlta(v, delgado, hoy).falta, 'Esperando acreditación de 1.ª cuota');
  // Nadie más recibe los requisitos: ni quien no ve el módulo ni quien ya tiene todo para calcularlos
  assert.equal(CA.requisitosParaRol(db, { modulos: modelo.ROLES.auditor.modulos, ve: modelo.veCredenciales('auditor') }, hoy), null);
  assert.equal(CA.requisitosParaRol(db, { modulos: modelo.ROLES.admin.modulos, ve: true }, hoy), null);
  assert.ok(CA.requisitosParaRol(db, { modulos: modelo.ROLES.comercial.modulos, ve: true }, hoy), 'Comercial no ve las cobranzas');
});

test('Autorizaciones: la credencial suspendida o dada de baja en el Padrón General frena la prestación', () => {
  const db = demo.generar();
  const B = titular(db, OJEDA);
  const daniela = familiar(B, 'Daniela');
  const P = titular(db, PONCE);
  const joaquin = familiar(P, 'Joaquín');
  const bloqueo = CA.bloqueoPrestaciones(db, B, daniela.miembroId, hoy);
  assert.equal(bloqueo.clave, 'suspendida_doc');
  assert.equal(CA.bloqueoPrestaciones(db, P, joaquin.miembroId, hoy), null, 'la provisoria vigente sigue habilitada');
  assert.equal(CA.bloqueoPrestaciones(db, B, B.id, hoy), null, 'el titular, activo definitivo');
  assert.equal(CA.coberturaDeCaso(db, B.id, daniela.miembroId, hoy).clave, 'suspendido');
  assert.equal(CA.coberturaDeCaso(db, P.id, joaquin.miembroId, hoy).clave, 'provisorio');
  // Rojo seguro: la orden de Daniela se rechaza sola, con el aviso para el afiliado
  const r = O.clasificar({ lectura: O.lecturaEstado('sin_ia', 'La IA no está activa'), afiliado: B, miembroId: daniela.miembroId, hoy, bloqueo });
  assert.equal(r.semaforo, 'rojo');
  const m = r.motivos.find((x) => x.codigo === 'credencial_bloqueada');
  assert.match(m.texto, /Daniela/);
  assert.match(m.publico, /enlace/);
  // Baja manual del titular (activo definitivo): también queda bloqueado
  aplicar(db, CA.opsManual(db, { afiliadoId: B.id, miembroId: B.id, accion: 'baja', motivo: 'Baja manual sin causa', usuario, hoy, nuevoId }).ops);
  assert.equal(CA.bloqueoPrestaciones(db, B, B.id, hoy).clave, 'baja_manual');
  assert.equal(O.clasificar({ lectura: O.lecturaEstado('sin_ia', 'x'), afiliado: B, miembroId: B.id, hoy, bloqueo: CA.bloqueoPrestaciones(db, B, B.id, hoy) }).semaforo, 'rojo');
  // Sin bloqueo, la misma orden va a una persona (amarillo)
  assert.equal(O.clasificar({ lectura: O.lecturaEstado('sin_ia', 'x'), afiliado: P, miembroId: joaquin.miembroId, hoy, bloqueo: null }).semaforo, 'amarillo');
  // Los pedidos de ejemplo de hoy: el de Daniela y el de Joaquín, en la mesa de entradas
  const pedidos = db.autorizaciones.filter((x) => x.estado === 'pendiente' && [B.id, P.id].includes(x.afiliadoId));
  assert.deepEqual(pedidos.map((x) => x.beneficiario).sort(), ['Daniela Suárez', 'Joaquín Ponce']);
});

/* ---------- Servidor ---------- */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salud-calta-'));
Object.assign(process.env, { SALUD_DATA_DIR: DATA, SALUD_DOS_PASOS: '0', SALUD_ADMIN_PASSWORD: 'clave-de-prueba-1' });
const mensajeria = require('../server/mensajeria.js');
const mails = [];
mensajeria.enviarEmail = async (para, msg) => { mails.push({ para, asunto: msg.asunto, texto: msg.texto || '' }); return { modo: 'consola' }; };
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
  return { status: r.status, data: tipo.includes('json') ? await r.json() : await r.text() };
}
async function ingresar(u, password) {
  const r = await fetch(`${BASE}/api/ingresar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ usuario: u, password }) });
  assert.equal(r.status, 200, `ingreso de ${u}`);
  return r.headers.get('set-cookie').split(';')[0];
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 7)]);

test('servidor: permisos, enlace seguro con DNI, carga y validación de papeles, tilde manual, barrido, bajas y Padrón General', async (t) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { chat.cerrar(); credenciales.cerrar(); server.closeAllConnections(); server.close(); await esperarRegistro(); fs.rmSync(DATA, { recursive: true, force: true }); });

  // Base con el circuito de ejemplo
  const d = demo.generar();
  const db = _db();
  ['planes', 'afiliados', 'fichas', 'ventas', 'credenciales', 'tokensCredencial', 'altasCredencial', 'papelesCredencial', 'historialCredencial', 'avisosCredencial', 'consultasTele'].forEach((c) => { db[c] = d[c] || []; });

  const admin = await ingresar('admin', 'clave-de-prueba-1');
  const alta = async (u, rol, extra) => assert.equal((await pedir(admin, '/api/usuarios', { json: Object.assign({ usuario: u, password: `clave-de-prueba-${u}`, rol, nombre: `Usuario ${u}`, email: `${u}@example.com` }, extra || {}) })).status, 200, u);
  await alta('ventas', 'comercial');
  await alta('opera', 'comercial', { nombre: 'Operadora Credenciales', permisos: { credenciales: true } });
  await alta('pres', 'prestaciones');
  await alta('audi', 'auditor');
  await alta('area', 'credenciales', { nombre: 'Sabrina Área Credenciales' });
  const ventas = await ingresar('ventas', 'clave-de-prueba-ventas');
  const opera = await ingresar('opera', 'clave-de-prueba-opera');
  const pres = await ingresar('pres', 'clave-de-prueba-pres');
  const audi = await ingresar('audi', 'clave-de-prueba-audi');
  const area = await ingresar('area', 'clave-de-prueba-area');

  // Permisos: Dirección y los usuarios con permiso explícito de Credenciales; el resto, lectura
  assert.equal((await pedir(ventas, '/api/credenciales/altas/barrido', { json: {} })).status, 403, 'Comercial sin permiso: solo lectura');
  assert.equal((await pedir(audi, '/api/credenciales/altas/barrido', { json: {} })).status, 403, 'Auditoría comercial no opera');
  const barrido = await pedir(opera, '/api/credenciales/altas/barrido', { json: {} });
  assert.equal(barrido.status, 200);
  assert.equal(typeof barrido.data.barrido.avisos, 'number');
  // El área operativa de Credenciales (su propio rol) opera sin permiso extra y ve los requisitos sin las Fichas
  assert.equal((await pedir(area, '/api/credenciales/altas/barrido', { json: {} })).status, 200);
  const vArea = await pedir(area, '/api/datos');
  assert.equal(vArea.data.fichas, undefined);
  assert.ok(vArea.data.requisitosAltas && Object.keys(vArea.data.requisitosAltas).length === _db().altasCredencial.length);
  assert.equal((await pedir(audi, '/api/datos')).data.requisitosAltas, undefined, 'Auditoría comercial no recibe nada del circuito');

  // Enlace seguro: el token no queda guardado en claro y la página no muestra datos antes del DNI
  const A = titular(db, AGUIRRE);
  const enl = await pedir(opera, `/api/credenciales/altas/${A.id}/enlace`, { json: {} });
  assert.equal(enl.status, 200);
  const token = enl.data.token;
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  assert.ok(!JSON.stringify(_db()).includes(token), 'solo se guarda el hash del enlace');
  const info = await pedir(null, `/api/papeles-afiliado/${token}`, { sinOrigen: true });
  assert.equal(info.status, 200);
  assert.ok(!JSON.stringify(info.data).includes('Aguirre'), 'sin datos personales antes de validar el DNI');
  assert.equal((await pedir(null, `/api/papeles-afiliado/${'x'.repeat(32)}`, { sinOrigen: true })).status, 410);
  assert.equal((await pedir(null, `/api/papeles-afiliado/${token}/ingresar`, { json: { dni: '11222333' }, sinOrigen: true })).status, 400, 'DNI equivocado');
  const ses = await pedir(null, `/api/papeles-afiliado/${token}/ingresar`, { json: { dni: A.dni }, sinOrigen: true });
  assert.equal(ses.status, 200);
  const nombres = ses.data.datos.familia.map((x) => x.nombre);
  assert.ok(nombres.some((n) => n.startsWith('Martín')) && !nombres.some((n) => n.startsWith('Lucía')), 'solo quien tiene papeles pendientes');
  assert.equal((await pedir(null, `/api/papeles-afiliado/${token}/estado`, { sinOrigen: true })).status, 401, 'sin sesión no hay datos');
  const sesion = { 'X-Sesion': ses.data.sesion };
  const martin = familiar(A, 'Martín');
  const subir = (q, body) => pedir(null, `/api/papeles-afiliado/${token}/subir?${new URLSearchParams(q)}`, { method: 'POST', body, headers: Object.assign({ 'Content-Type': 'application/octet-stream' }, sesion), sinOrigen: true });
  assert.equal((await subir({ miembroId: martin.miembroId, papel: 'dni', cara: 'frente' }, Buffer.from('esto no es una imagen'))).status, 415, 'se revisan los bytes, no la extensión');
  assert.equal((await subir({ miembroId: martin.miembroId, papel: 'partida_nacimiento' }, PNG)).status, 400, 'papel que no corresponde al vínculo');
  const frente = await subir({ miembroId: martin.miembroId, papel: 'dni', cara: 'frente' }, PNG);
  assert.equal(frente.status, 200);
  assert.equal(frente.data.estado, 'parcial');
  const dorso = await subir({ miembroId: martin.miembroId, papel: 'dni', cara: 'dorso' }, PNG);
  assert.equal(dorso.data.estado, 'recibido', 'Documentación recibida — Pendiente de validar');

  // Validación interna: Aprobar → Activa definitiva
  const papel = _db().papelesCredencial.find((p) => p.afiliadoId === A.id && p.miembroId === martin.miembroId && p.papel === 'dni' && p.estado === 'recibido');
  assert.equal((await pedir(ventas, `/api/credenciales/papeles/${papel.id}/aprobar`, { json: {} })).status, 403);
  const apr = await pedir(opera, `/api/credenciales/papeles/${papel.id}/aprobar`, { json: {} });
  assert.equal(apr.status, 200);
  assert.equal(apr.data.definitiva, true);
  assert.equal(CA.coberturaPersona(_db(), A, martin.miembroId, hoy).clave, 'definitivo');

  // Observar → aviso al titular
  const benja = familiar(A, 'Benjamín');
  const pb = _db().papelesCredencial.find((p) => p.afiliadoId === A.id && p.miembroId === benja.miembroId && p.estado === 'recibido');
  const obs = await pedir(opera, `/api/credenciales/papeles/${pb.id}/observar`, { json: { motivo: 'La imagen está borrosa o no se lee' } });
  assert.equal(obs.status, 200);
  assert.ok(obs.data.avisos.length >= 1);

  // Tilde manual: motivo obligatorio, baja inmediata (token bloqueado) y alta con «Habilitación manual»
  const lucia = familiar(A, 'Lucía');
  const credLucia = C.credencialDe(_db(), A.id, lucia.miembroId);
  assert.equal((await pedir(ventas, '/api/credenciales/manual', { json: { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'baja', motivo: 'Baja manual sin causa' } })).status, 403);
  assert.equal((await pedir(opera, '/api/credenciales/manual', { json: { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'baja', motivo: '' } })).status, 400);
  const tk = await pedir(opera, `/api/credenciales/${credLucia.id}/token`, { json: {} });
  assert.equal(tk.status, 200);
  const baja = await pedir(opera, '/api/credenciales/manual', { json: { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'baja', motivo: 'Baja manual sin causa' } });
  assert.equal(baja.status, 200);
  assert.equal((await pedir(pres, '/api/credenciales/validar', { json: { numero: credLucia.numero, token: tk.data.codigo } })).status, 403, 'Prestadores y convenios no valida el token en vivo');
  const val = await pedir(area, '/api/credenciales/validar', { json: { numero: credLucia.numero, token: tk.data.codigo } });
  assert.equal(val.data.valida, false, 'el token se bloqueó al instante');
  assert.equal(val.data.afiliado, null);
  assert.equal(val.data.cobertura.clave, 'baja_manual', 'el prestador ve la etiqueta roja, sin datos personales');
  assert.equal((await pedir(opera, `/api/credenciales/${credLucia.id}/token`, { json: {} })).status, 409, 'sin tokens nuevos');
  const reAlta = await pedir(opera, '/api/credenciales/manual', { json: { afiliadoId: A.id, miembroId: lucia.miembroId, accion: 'alta', motivo: 'Error del sistema' } });
  assert.equal(reAlta.status, 200);
  const tk2 = await pedir(opera, `/api/credenciales/${credLucia.id}/token`, { json: {} });
  const val2 = await pedir(area, '/api/credenciales/validar', { json: { numero: credLucia.numero, token: tk2.data.codigo } });
  assert.equal(val2.data.valida, true);
  assert.equal(val2.data.afiliado.cobertura.clave, 'definitivo');
  assert.equal((await pedir(area, `/api/credenciales/${credLucia.id}/token`, { json: {} })).status, 200, 'el área operativa también genera el token');
  const hist = CA.historialDe(_db(), A.id).filter((x) => x.miembroId === lucia.miembroId);
  assert.deepEqual(hist.slice(0, 2).map((x) => [x.accion, x.por, x.motivo]), [['alta_manual', 'Operadora Credenciales', 'Error del sistema'], ['baja_manual', 'Operadora Credenciales', 'Baja manual sin causa']]);

  // Barrido del día 15: la provisoria sin papeles se suspende sola
  const P = titular(_db(), PONCE);
  const joaquin = familiar(P, 'Joaquín');
  aplicar(_db(), CA.opsSimularDias(_db(), 'vencimiento', { altaIds: [CA.altaDe(_db(), P.id).id], hoy }).ops);
  const b2 = await pedir(opera, '/api/credenciales/altas/barrido', { json: {} });
  assert.ok(b2.data.barrido.suspendidas >= 1);
  assert.equal(CA.coberturaPersona(_db(), P, joaquin.miembroId, hoy).clave, 'suspendido');

  // Bajas del padrón (Afiliados las marca «Pendiente baja de credencial")
  const pend = CA.bajasPendientes(_db());
  assert.ok(pend.length >= 1);
  const ej = await pedir(opera, `/api/credenciales/bajas/${pend[0].id}/ejecutar`, { json: { motivo: 'Cambio de obra social' } });
  assert.equal(ej.status, 200);
  assert.equal(CA.bajasPendientes(_db()).length, pend.length - 1);
  assert.equal((await pedir(opera, `/api/credenciales/bajas/${pend[0].id}/ejecutar`, { json: { motivo: 'otra vez' } })).status, 409);

  // Padrón General: el listado abierto no llega a Prestadores y convenios (ni Afiliados)
  const vp = await pedir(pres, '/api/datos');
  assert.ok(Array.isArray(vp.data.padronCobertura));
  assert.equal(vp.data.padronCobertura.length, 0, 'sin listado abierto del padrón');
  assert.equal(vp.data.afiliados, undefined);
  // El área de Credenciales lo arma con los afiliados: el familiar sin papeles figura suspendido
  const vc = await pedir(area, '/api/datos');
  assert.ok(Array.isArray(vc.data.afiliados) && vc.data.afiliados.length > 0);
  const filaJ = CA.padronGeneral(vc.data, hoy).find((f) => f.afiliadoId === P.id && f.miembroId === joaquin.miembroId);
  assert.equal(filaJ.cobertura.texto, 'Suspendido — falta documentación');
  const va = await pedir(audi, '/api/datos');
  ['altasCredencial', 'papelesCredencial', 'historialCredencial'].forEach((c) => assert.equal((va.data[c] || []).length, 0, `Auditoría comercial no ve ${c}`));
  assert.equal(va.data.padronCobertura, undefined);
});
