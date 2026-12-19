/* Obra social actual (padrón RNAS) y modalidad de pago de la cuota (solo Génesis).
   node --test test/rnas-pago.test.js */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const V = require('../js/core/ventas.js');
const R = require('../js/core/rnas.js');
const catalogo = require('../js/core/rnasCatalog.js');
const imp = require('../scripts/importar-rnas.js');
const modelo = require('../js/core/modelo.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
function cuit(pref, dni) {
  const base = `${pref}${String(dni).padStart(8, '0')}`;
  const s = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((a, p, i) => a + p * Number(base[i]), 0);
  let v = 11 - (s % 11);
  if (v === 11) v = 0;
  if (v === 10) v = 9;
  return `${base}${v}`;
}
const nac = (edad) => fechas.sumarDias(hoy, -Math.round(edad * 365.25 + 40));
/** Ficha mínima del plan indicado (la obra social y la modalidad de pago se pasan aparte). */
function ficha(unidad, modalidad, o = {}) {
  return Object.assign({
    id: 'f1', numero: 'FI-000001', unidad, modalidad, planId: 'p', estado: 'borrador',
    titular: { nombre: 'Laura', apellido: 'Fernández', dni: '30111222', cuit: cuit('27', '30111222'), nacimiento: nac(35), email: 'laura@example.com', celular: '11 4226-8639' },
    familiares: [], laboral: { cuitEmpleador: cuit('30', '71234567'), aportePerCapita: 40000 }, documentos: []
  }, o);
}
const conOs = (f, lab) => Object.assign({}, f, { laboral: Object.assign({}, f.laboral, lab) });
const OSECAC = R.seleccion({ rnas_codigo: '126205' }).valor;
const PLANES_APORTES = [['care', 'unico'], ['care', 'hibrido'], ['celius', 'pmo'], ['myc', 'pmo']];

/* ---------- Catálogo ---------- */
test('catálogo RNAS: código de 6 dígitos único, sigla y nombre oficial; las provinciales, sin código', () => {
  assert.ok(catalogo.obrasSociales.length >= 40, 'listado amplio');
  const codigos = new Set();
  catalogo.obrasSociales.forEach((e) => {
    assert.match(e.codigo, /^\d{6}$/, e.nombre);
    assert.ok(!codigos.has(e.codigo), `código repetido ${e.codigo}`);
    codigos.add(e.codigo);
    assert.ok(e.nombre && e.nombre.length > 8, e.codigo);
    assert.equal(typeof e.sigla, 'string');
  });
  catalogo.fueraDelRnas.forEach((e) => { assert.equal(e.codigo || '', '', e.sigla); assert.ok(e.sigla && e.nombre); });
  const siglas = new Set(catalogo.obrasSociales.map((e) => e.sigla).concat(catalogo.fueraDelRnas.map((e) => e.sigla)));
  ['OSECAC', 'OSUOMRA', 'OSUTHGRA', 'OSMATA', 'OSPE', 'OSDEPYM', 'OSPRERA', 'OSCHOCA', 'OSPEDYC', 'OSPLAD', 'OSPSA', 'OSSEG', 'OSFATUN', 'OSPM', 'OSPACA', 'OSPERYH', 'OSDE', 'PAMI', 'IOMA', 'OSPECON', 'OSPIP', 'OSPA']
    .forEach((s) => assert.ok(siglas.has(s), `falta ${s}`));
  assert.equal(R.porCodigo('400800').sigla, 'OSDE');
  assert.equal(R.porCodigo('126205').sigla, 'OSECAC');
  assert.equal(R.porCodigo('999999'), null);
  assert.ok(catalogo.actualizado && catalogo.fuente, 'dice de dónde sale y de cuándo es');
});

test('buscador: por código, sigla o cualquier palabra, sin mayúsculas ni tildes; «[código] · [sigla] — [nombre]»', () => {
  const primero = (q) => (R.buscar(q)[0] || {});
  assert.equal(primero('126205').sigla, 'OSECAC', 'código exacto');
  assert.equal(primero('12620').codigo, '126205', 'comienzo del código');
  assert.equal(primero('1-2620-5').codigo, '126205', 'código con guiones');
  assert.equal(primero('osecac').codigo, '126205', 'sigla en minúsculas');
  assert.equal(primero('OsEcAc').codigo, '126205');
  assert.equal(primero('comercio').sigla, 'OSECAC', 'una palabra del nombre');
  assert.equal(primero('gastronomicos').sigla, 'OSUTHGRA', 'sin tildes');
  assert.equal(primero('GASTRONÓMICOS').sigla, 'OSUTHGRA', 'con tildes y en mayúsculas');
  assert.equal(primero('construccion').sigla, 'OSPECON');
  assert.equal(primero('turismo hotelero').sigla, 'OSUTHGRA', 'varias palabras');
  assert.equal(primero('petroleros').sigla, 'OSPE', 'si empatan, la del nombre más parecido (no «Petroleros Privados»)');
  assert.deepEqual(R.buscar('zzzz no existe'), []);
  assert.ok(R.buscar('a', { limite: 5 }).length <= 5);
  assert.equal(R.formatear(R.porCodigo('126205')), '126205 · OSECAC — Obra Social de los Empleados de Comercio y Actividades Civiles');
  const sinSigla = catalogo.obrasSociales.find((e) => !e.sigla);
  if (sinSigla) assert.equal(R.formatear(R.porCodigo(sinSigla.codigo)), `${sinSigla.codigo} — ${sinSigla.nombre}`, 'sin sigla, sin el «·»');
  // Las provinciales y de régimen propio se encuentran, pero se marcan sin código RNAS
  const ioma = primero('ioma');
  assert.deepEqual([ioma.tipo, ioma.codigo], ['fuera', '']);
  assert.match(R.formatear(ioma), /^IOMA — .*\(sin código RNAS\)$/);
  assert.ok(!R.buscar('ioma', { incluirFuera: false }).some((e) => e.tipo === 'fuera'));
});

test('lo que se guarda: el código manda (sigla y nombre salen del catálogo); un código desconocido no se acepta', () => {
  const v = R.seleccion({ rnas_tipo: 'rnas', rnas_codigo: '126205', rnas_sigla: 'FALSA', rnas_nombre: 'Inventada' });
  assert.deepEqual(v.valor, { rnas_tipo: 'rnas', rnas_codigo: '126205', rnas_sigla: 'OSECAC', rnas_nombre: 'Obra Social de los Empleados de Comercio y Actividades Civiles' });
  assert.match(R.seleccion({ rnas_tipo: 'rnas', rnas_codigo: '999999' }).error, /no está en el padrón RNAS/);
  assert.match(R.seleccion({ rnas_tipo: 'fuera', rnas_sigla: 'NOEXISTE' }).error, /no está en el catálogo/);
  assert.deepEqual(R.seleccion({ rnas_tipo: 'particular', rnas_codigo: '126205' }).valor, { rnas_tipo: 'particular', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '' });
  assert.equal(R.seleccion({ rnas_tipo: 'fuera', rnas_sigla: 'ioma' }).valor.rnas_sigla, 'IOMA');
  assert.deepEqual(R.seleccion({}).valor, { rnas_tipo: '', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '' }, 'sin elegir');
  // Fichas anteriores: el texto libre se normaliza si coincide exacto con el catálogo
  assert.equal(R.seleccion({ obraSocialActual: 'OSDE' }).valor.rnas_codigo, '400800');
  assert.equal(R.seleccion({ obraSocialActual: '126205' }).valor.rnas_sigla, 'OSECAC');
  assert.equal(R.seleccion({ obraSocialActual: 'Una que no existe' }).valor.rnas_tipo, '');
  // Lo que muestran el legajo y la tabla
  const os = V.obraSocialDe(conOs(ficha('care', 'unico'), OSECAC));
  assert.deepEqual([os.tipo, os.texto, os.corto], ['rnas', '126205 · OSECAC — Obra Social de los Empleados de Comercio y Actividades Civiles', 'OSECAC']);
  assert.equal(V.obraSocialDe(conOs(ficha('care', 'directo'), { rnas_tipo: 'particular' })).texto, 'Sin obra social / Particular');
  assert.equal(V.obraSocialDe(conOs(ficha('care', 'unico'), { obraSocialActual: 'Texto viejo' })).texto, 'Texto viejo', 'Ficha anterior: se muestra lo que se cargó');
});

test('validación: obligatoria con traspaso de aportes (Único, Híbrido, PMO de Celius y MyC); opcional en el Génesis Directo, con «Particular»', () => {
  PLANES_APORTES.forEach(([u, m]) => {
    const f = ficha(u, m);
    assert.match(V.problemaObraSocial(f), /Elegí la obra social actual/, `${u} ${m}: sin elegir`);
    assert.equal(V.problemaObraSocial(conOs(f, OSECAC)), '', `${u} ${m}: del RNAS`);
    assert.match(V.problemaObraSocial(conOs(f, { rnas_tipo: 'particular' })), /corresponde solo al Génesis Directo/, `${u} ${m}: Particular no`);
    assert.match(V.problemaObraSocial(conOs(f, R.seleccion({ rnas_tipo: 'fuera', rnas_sigla: 'IOMA' }).valor)), /no está inscripta en el RNAS/, `${u} ${m}: provincial no traspasa`);
    assert.ok(V.problemasEnvio({ planes: [], fichas: [], listaNegra: [], config: {} }, f, hoy).some((p) => p.parte === 'laboral' && /obra social/.test(p.texto)), `${u} ${m}: frena el envío`);
  });
  const d = ficha('care', 'directo', { laboral: {} });
  [{}, { rnas_tipo: 'particular' }, OSECAC, R.seleccion({ rnas_tipo: 'fuera', rnas_sigla: 'IOMA' }).valor].forEach((lab) => {
    assert.equal(V.problemaObraSocial(conOs(d, lab)), '', `Directo: ${lab.rnas_tipo || 'sin elegir'}`);
  });
});

/* ---------- Modalidad de pago ---------- */
test('modalidad de pago: solo en los Génesis, con las 6 opciones; en los planes por aportes, el aviso', () => {
  assert.deepEqual(V.MODALIDADES_PAGO.map((x) => x.nombre), [
    'Débito automático — Tarjeta de Crédito',
    'Débito automático — Tarjeta de Débito',
    'Débito automático — CBU / Cuenta Bancaria',
    'Mercado Pago',
    'Rapipago / Pago Fácil (cupón / código de pago)',
    'Transferencia bancaria'
  ]);
  assert.equal(V.AVISO_SIN_CUOTA, 'Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)');
  assert.match(V.NOTA_PAGO_SEGURO, /^Por seguridad, el broker solo indica la modalidad\./);
  // Solo códigos de modalidad: nunca números de tarjeta, códigos de seguridad ni CBU
  V.MODALIDADES_PAGO.forEach((x) => assert.deepEqual(Object.keys(x).sort(), ['accion', 'id', 'nombre', 'padron']));
  [['care', 'unico'], ['celius', 'pmo'], ['myc', 'pmo']].forEach(([u, m]) => {
    const f = ficha(u, m, { modalidadPago: 'mercado_pago' });
    assert.equal(V.pagaCuota(f), false, `${u} ${m}`);
    assert.equal(V.textoModalidadPago(f), V.AVISO_SIN_CUOTA);
    assert.equal(V.modalidadPagoDe(f), null, 'aunque llegue una, no corresponde');
    assert.equal(V.limpiarModalidadPago(m, 'mercado_pago'), '', 'y no se guarda');
    assert.ok(!V.problemasEnvio({ planes: [], fichas: [], listaNegra: [], config: {} }, ficha(u, m), hoy).some((p) => /modalidad de pago/.test(p.texto)));
  });
  ['hibrido', 'directo'].forEach((m) => {
    assert.equal(V.pagaCuota(ficha('care', m)), true);
    const sin = V.problemasEnvio({ planes: [], fichas: [], listaNegra: [], config: {} }, ficha('care', m), hoy).find((p) => /modalidad de pago/.test(p.texto));
    assert.deepEqual([sin.parte, sin.texto], ['unidad', 'Indicá la modalidad de pago elegida por el afiliado para la cuota.'], `${m}: obligatoria`);
    assert.equal(V.limpiarModalidadPago(m, 'cupon'), 'cupon');
    assert.equal(V.limpiarModalidadPago(m, '4111111111111111'), '', 'lo que no es una modalidad no se guarda');
    assert.equal(V.textoModalidadPago(ficha('care', m, { modalidadPago: 'cupon' })), 'Rapipago / Pago Fácil (cupón / código de pago)');
  });
  assert.equal(V.textoModalidadPago(ficha('care', 'hibrido', { medioPago: 'Débito automático' })), 'Débito automático (Ficha anterior: sin la modalidad detallada)');
});

test('adhesión: «Pendiente de aprobación» → «Enlace seguro enviado» → «Medio de pago adherido»; el enlace, recién con la Ficha Aprobada y sin tocar ARCA', () => {
  const adm = { id: 'u1', nombre: 'Natalia Ferreyra', rol: 'auditor' };
  assert.equal(V.adhesionPago(ficha('care', 'unico')).corresponde, false, 'el Plan Único no tiene cuota');
  assert.throws(() => V.enviarEnlacePago(ficha('celius', 'pmo', { estado: 'aprobada' }), adm), /sin cuota de bolsillo/);

  const f = ficha('care', 'hibrido', { modalidadPago: 'debito_credito', estado: 'firma_medico' });
  let a = V.adhesionPago(f);
  assert.deepEqual([a.estado, a.texto, a.puedeEnviar], ['pendiente_aprobacion', 'Pendiente de aprobación', false]);
  assert.deepEqual(a.pasos.map((p) => `${p.nombre}:${p.estado}`), ['Pendiente de aprobación:actual', 'Enlace seguro enviado:pendiente', 'Medio de pago adherido:pendiente']);
  assert.throws(() => V.enviarEnlacePago(f, adm), /recién cuando la Ficha está Aprobada/);

  f.estado = 'aprobada';
  f.arca = { estado: 'finalizada', autogestion: false, tieneClave: false, qr: { enviadoEn: '2026-12-01T10:00:00.000Z' } };
  const arca = JSON.stringify(f.arca);
  a = V.adhesionPago(f);
  assert.deepEqual([a.estado, a.puedeEnviar, a.puedeAdherir], ['listo_para_enviar', true, false]);
  assert.throws(() => V.registrarAdhesion(f, adm), /Primero hay que enviar el enlace seguro/);
  const r = V.enviarEnlacePago(f, adm, { ahora: '2026-12-02T10:00:00.000Z' });
  assert.deepEqual([r.reenvio, r.canales], [false, ['whatsapp', 'email', 'app']]);
  assert.match(r.mensaje.texto, /adherir tu tarjeta de crédito al débito automático/);
  assert.match(r.mensaje.texto, /Nunca te vamos a pedir los datos de tu tarjeta ni tu CBU/);
  assert.equal(JSON.stringify(f.arca), arca, 'no toca la Clave Fiscal ni el QR de ARCA');
  a = V.adhesionPago(f);
  assert.deepEqual([a.estado, a.texto, a.enviado.por.nombre, a.enviado.simulado], ['enlace_enviado', 'Enlace seguro enviado', 'Natalia Ferreyra', true]);
  assert.equal(V.enviarEnlacePago(f, adm).reenvio, true, 'se puede reenviar');
  assert.equal(V.adhesionPago(f).enviado.envios, 2);
  V.registrarAdhesion(f, adm, { ahora: '2026-12-03T10:00:00.000Z' });
  a = V.adhesionPago(f);
  assert.deepEqual([a.estado, a.texto, a.puedeEnviar, a.puedeAdherir], ['adherido', 'Medio de pago adherido', false, false]);
  assert.deepEqual(a.pasos.map((p) => p.estado), ['hecho', 'hecho', 'hecho']);
  assert.throws(() => V.enviarEnlacePago(f, adm), /ya adhirió/);
  // Una Ficha rechazada o desistida no llega a la adhesión
  assert.equal(V.adhesionPago(ficha('care', 'directo', { modalidadPago: 'cupon', estado: 'rechazada' })).estado, 'no_corresponde');
  // En el legajo queda quién envió el enlace y cuándo adhirió
  const traz = V.trazabilidad({ firmas: [] }, f);
  assert.ok(traz.some((x) => x.id === 'pago-enlace' && /Natalia Ferreyra/.test(x.texto)));
  assert.ok(traz.some((x) => x.id === 'pago-adhesion'));
  // El broker ve en qué paso va, pero no quién del equipo lo hizo
  const vb = modelo.fichaParaBroker(f, { id: 'b1', rol: 'broker' });
  assert.deepEqual(Object.keys(vb.adhesionPago).sort(), ['adheridoEn', 'canales', 'enviadoEn', 'simulado']);
  assert.equal(V.adhesionPago(vb).estado, 'adherido');
});

/* ---------- Datos de ejemplo ---------- */
test('datos de ejemplo: toda obra social está en el catálogo y todo Génesis tiene su modalidad de pago', () => {
  const demo = require('../js/core/demo.js');
  const db = demo.generar({ hoy: '2026-12-01' });
  db.fichas.forEach((f) => {
    const os = V.obraSocialDe(f);
    assert.ok(['rnas', 'particular'].includes(os.tipo), `${f.numero}: obra social normalizada (${os.tipo})`);
    if (os.tipo === 'rnas') assert.ok(R.porCodigo(os.codigo), `${f.numero}: ${os.codigo} está en el catálogo`);
    if (os.tipo === 'particular') assert.equal(f.modalidad, 'directo', `${f.numero}: Particular solo en el Directo`);
    if (V.pagaCuota(f)) assert.ok(V.modalidadPagoDe(f), `${f.numero}: modalidad de pago`);
    else assert.equal(f.modalidadPago || '', '', `${f.numero}: sin cuota, sin modalidad`);
  });
  const estados = db.fichas.filter((f) => V.pagaCuota(f) && f.estado === 'aprobada').map((f) => V.adhesionPago(f).estado).sort();
  assert.deepEqual([...new Set(estados)], ['adherido', 'enlace_enviado', 'listo_para_enviar'], 'se ven los tres pasos de la adhesión');
});

/* ---------- Importar el padrón completo ---------- */
test('importar el padrón: CSV («;», tabulador, «|» o «,»), JSON y Latin-1; normaliza el código y descarta lo inválido', () => {
  const filas = imp.parsearCsv('Código RNAS;Sigla;Denominación\n1-2620-5;OSECAC;"Obra Social de los Empleados de Comercio; y Actividades Civiles"\n40080-0;OSDE;Organización de Servicios Directos Empresarios\n');
  const n = imp.normalizar(imp.objetosDeFilas(filas));
  assert.deepEqual(n.obrasSociales.map((x) => `${x.codigo}|${x.sigla}|${x.nombre}`), ['126205|OSECAC|Obra Social de los Empleados de Comercio; y Actividades Civiles', '400800|OSDE|Organización de Servicios Directos Empresarios'], 'ordenado por código; «;» entre comillas no corta');
  assert.equal(imp.codigoRnas('8803'), '008803', 'con menos de 6 dígitos, ceros adelante');
  // Sin títulos, por posición; con tabulador o «|»
  assert.equal(imp.normalizar(imp.objetosDeFilas(imp.parsearCsv('126205\tOSECAC\tObra Social de Comercio\n'))).obrasSociales[0].sigla, 'OSECAC');
  assert.equal(imp.normalizar(imp.objetosDeFilas(imp.parsearCsv('codigo|nombre\n400800|OSDE Binario\n'))).obrasSociales[0].nombre, 'OSDE Binario');
  // Filas que no sirven: se descartan con el motivo
  const mal = imp.normalizar([{ codigo: 'abc', nombre: 'X' }, { codigo: '126205', nombre: '' }, { codigo: '126205', nombre: 'A' }, { codigo: '126205', nombre: 'B' }]);
  assert.equal(mal.obrasSociales.length, 1);
  assert.deepEqual(mal.descartadas.map((d) => d.motivo.split(' ').slice(0, 2).join(' ')), ['código «abc»', 'el código', 'el código']);
  assert.equal(imp.nombreOficial('O.S. DEL PERSONAL DE PRUEBA'), 'OBRA SOCIAL DEL PERSONAL DE PRUEBA');
  // JSON con otros nombres de columna
  assert.deepEqual(imp.normalizar(imp.objetosDeJson(JSON.stringify([{ RNOS: '1-0540-8', Siglas: 'OSPECON', 'Razón social': 'Obra Social del Personal de la Construcción' }]))).obrasSociales[0], { codigo: '105408', sigla: 'OSPECON', nombre: 'Obra Social del Personal de la Construcción' });
  // El catálogo actual tiene exactamente el formato que escribe el importador
  assert.equal(imp.generar(catalogo), fs.readFileSync(path.join(__dirname, '..', 'js', 'core', 'rnasCatalog.js'), 'utf8'));
});

test('importar el padrón desde la línea de comandos: escribe el catálogo y conserva las provinciales', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rnas-'));
  try {
    const csv = path.join(dir, 'padron.csv');
    // Latin-1, como suele venir el padrón de la SSS
    fs.writeFileSync(csv, Buffer.from('Código;Sigla;Nombre\n105408;OSPECON;Obra Social del Personal de la Construcción\n126205;OSECAC;Obra Social de los Empleados de Comercio y Actividades Civiles\nxx;MAL;Sin código\n', 'latin1'));
    const salida = path.join(dir, 'rnasCatalog.js');
    const script = path.join(__dirname, '..', 'scripts', 'importar-rnas.js');
    const prueba = execFileSync(process.execPath, [script, csv, '--salida', salida, '--prueba'], { encoding: 'utf8' });
    assert.match(prueba, /2 obras sociales del RNAS, 1 filas descartadas/);
    assert.ok(!fs.existsSync(salida), '--prueba no escribe');
    execFileSync(process.execPath, [script, csv, '--salida', salida, '--fecha', '2027-01-15', '--fuente', 'Padrón de prueba'], { encoding: 'utf8' });
    const nuevo = require(salida);
    assert.deepEqual([nuevo.actualizado, nuevo.fuente, nuevo.obrasSociales.length], ['2027-01-15', 'Padrón de prueba', 2]);
    assert.equal(nuevo.obrasSociales[0].nombre, 'Obra Social del Personal de la Construcción', 'leído como Latin-1');
    assert.deepEqual(nuevo.fueraDelRnas, catalogo.fueraDelRnas, 'las provinciales y de régimen propio se conservan');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
