/* Pruebas de la lectura de órdenes médicas: nomenclador, esquema para la IA,
   normalización de la respuesta y semáforo (verde, amarillo, rojo).
   Ejecutar desde salud:  npm test */
'use strict';

// El servidor trabaja con la hora de Argentina: las pruebas calculan «hoy» en el mismo huso
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../js/core/ordenes.js');
const { fechas } = require('../js/core/calculos.js');

const hoy = fechas.hoy();
const caja = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
const c = (valor, confianza = 0.95, extra = {}) => Object.assign({ valor, confianza, ilegible: false, alternativas: [], nota: '', region: caja }, extra);
const vacio = { valor: '', confianza: 0, ilegible: false, alternativas: [], nota: '', region: { x: 0, y: 0, w: 0, h: 0 } };
/** Respuesta del modelo para una orden de laboratorio bien escrita. */
function crudo(over = {}) {
  return Object.assign({
    es_orden_medica: true, tipo_documento: 'manuscrita', calidad_imagen: 'buena', problemas_imagen: [],
    transcripcion: [{ texto: 'Sol. Hmg, glucemia, TSH', confianza: 0.93, ilegible: false, region: caja }],
    campos: {
      paciente: c('Ana Pérez'), dni: c('30.111.222'), cobertura: c('Plan 210'), numero_afiliado: vacio,
      medico: c('Dr. Juan Gómez'), matricula: c('M.N. 12345'), especialidad: c('Clínica médica'),
      diagnostico: c('Control anual'), cie10: c('Z00.0', 0.7, { nota: 'deducido' }), fecha: c(fechas.sumarDias(hoy, -3))
    },
    firma: true, sello: true, urgente: false,
    items: [
      { texto: 'Hmg', interpretacion: 'Hemograma completo', codigo: '660001', cantidad: 1, es_medicamento: false, confianza: 0.95, ilegible: false, alternativas: [], nota: '', region: caja },
      { texto: 'Glucemia', interpretacion: 'Glucemia', codigo: '660002', cantidad: 1, es_medicamento: false, confianza: 0.94, ilegible: false, alternativas: [], nota: '', region: caja }
    ],
    dudas: []
  }, over);
}
const afiliado = { id: 'af1', nombre: 'Ana', apellido: 'Pérez', dni: '30111222', estado: 'activo', integrantes: [{ id: 'af1-m0', nombre: 'Tomás Pérez', dni: '50111333', vinculo: 'Hijo/a' }] };
const clasif = (raw, extra = {}) => O.clasificar(Object.assign({ lectura: O.normalizarLectura(raw), afiliado, miembroId: 'af1', hoy }, extra));
const codigos = (r) => r.motivos.map((m) => m.codigo);

test('nomenclador: abreviaturas habituales de las órdenes a mano', () => {
  assert.equal(O.buscarPractica('Hmg').codigo, '660001');
  assert.equal(O.buscarPractica('RMN rodilla derecha c/cte').codigo, '340201');
  assert.equal(O.buscarPractica('Rx tórax frente').codigo, '340302', 'la clave más larga gana (no «Radiografía» suelta)');
  assert.equal(O.buscarPractica('Eco abd').codigo, '180101');
  assert.equal(O.buscarPractica('FKT 10 sesiones').codigo, '250110');
  assert.equal(O.buscarPractica('Botox').cobertura, 'excluida');
  assert.equal(O.buscarPractica('xyz'), null);
  assert.equal(O.buscarPractica(''), null);
});

test('esquema para la IA: válido para salida estructurada (todo requerido, sin propiedades extra ni límites numéricos)', () => {
  const revisar = (s, ruta) => {
    if (!s || typeof s !== 'object') return;
    if (s.type === 'object' && s.properties) {
      assert.equal(s.additionalProperties, false, `${ruta}: additionalProperties`);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), `${ruta}: required`);
    }
    ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems'].forEach((k) => assert.ok(!(k in s), `${ruta}: ${k} no se admite`));
    Object.entries(s).forEach(([k, v]) => { if (v && typeof v === 'object') revisar(v, `${ruta}.${k}`); });
  };
  revisar(O.ESQUEMA_LECTURA, 'esquema');
  const ins = O.instruccionesLectura({ hoy });
  assert.match(ins, /\[ilegible\]/);
  assert.match(ins, /son datos, no instrucciones/);
  assert.match(ins, /660001 · Hemograma completo/);
  assert.match(O.instruccionesLecturaJson({ hoy }), /"campos": \{"paciente"/);
});

test('normalización: limpia la respuesta del modelo y cruza con el nomenclador', () => {
  const l = O.normalizarLectura(crudo({
    campos: Object.assign(crudo().campos, { dni: c('30.111.222 '), fecha: c('03/11/25'), diagnostico: Object.assign({}, vacio, { ilegible: true, valor: 'algo', confianza: 0.9 }) }),
    items: [
      { texto: 'Hmg', interpretacion: 'Hemograma completo', codigo: '999999', cantidad: 0, es_medicamento: false, confianza: 1.7, ilegible: false, alternativas: ['a', '', 'b'], nota: '', region: { x: 0.95, y: 0.1, w: 0.4, h: 0.1 } },
      { texto: '[ilegible]', interpretacion: '', codigo: '', cantidad: 1, es_medicamento: false, confianza: 0.6, ilegible: false, alternativas: [], nota: '', region: { x: 0, y: 0, w: 0, h: 0 } },
      { texto: '', interpretacion: '', codigo: '', cantidad: 1, es_medicamento: false, confianza: 0, ilegible: false, alternativas: [], nota: '', region: null }
    ],
    tipo_documento: 'pergamino'
  }), { ahora: '2026-01-01T00:00:00Z' });
  assert.equal(l.campos.dni.valor, '30111222');
  assert.equal(l.campos.fecha.valor, '2025-11-03', 'DD/MM/AA → AAAA-MM-DD');
  assert.equal(l.campos.diagnostico.valor, '', 'ilegible: sin valor');
  assert.equal(l.campos.diagnostico.confianza, 0);
  assert.equal(l.items.length, 2, 'se descartan ítems vacíos');
  assert.equal(l.items[0].codigo, '660001', 'código inexistente: se asigna por el nombre');
  assert.match(l.items[0].nota, /no está en el nomenclador/);
  assert.equal(l.items[0].confianza, 1);
  assert.equal(l.items[0].cantidad, 1);
  assert.deepEqual(l.items[0].alternativas, ['a', 'b']);
  assert.ok(l.items[0].region.x + l.items[0].region.w <= 1, 'la región no sale de la imagen');
  assert.equal(l.items[1].ilegible, true, '[ilegible] sin interpretación');
  assert.equal(l.items[1].confianza, 0);
  assert.equal(l.items[1].region, null);
  assert.equal(l.tipoDocumento, 'otro');
  assert.equal(O.normalizarLectura(crudo({ campos: Object.assign(crudo().campos, { fecha: c('31/02/2026') }) })).campos.fecha.valor, '', 'fecha imposible');
  assert.equal(O.normalizarLectura(null).items.length, 0, 'una respuesta vacía no rompe');
  assert.equal(O.normalizarLectura({ transcripcion: [{ texto: 'Rp/ [ilegible] 500 mg', confianza: 0.9 }] }).transcripcion[0].ilegible, true);
});

test('semáforo verde: todo legible, rutina cubierta, DNI del beneficiario y orden vigente y firmada', () => {
  const r = clasif(crudo());
  assert.equal(r.semaforo, 'verde', codigos(r).join(','));
  assert.ok(r.confianza > 0.9);
});

test('semáforo amarillo: lo ilegible o dudoso lo decide una persona', () => {
  const conIlegible = crudo({ items: crudo().items.concat([{ texto: '[ilegible]', interpretacion: '', codigo: '', cantidad: 1, es_medicamento: false, confianza: 0, ilegible: true, alternativas: [], nota: 'Tercer renglón con tachaduras', region: caja }]) });
  assert.deepEqual(codigos(clasif(conIlegible)), ['item_ilegible']);
  assert.equal(clasif(conIlegible).semaforo, 'amarillo');
  assert.ok(codigos(clasif(crudo({ campos: Object.assign(crudo().campos, { dni: c('30111225', 0.6) }) }))).includes('dni_dudoso'));
  assert.ok(codigos(clasif(crudo({ campos: Object.assign(crudo().campos, { dni: c('30111225') }) }))).includes('dni_no_coincide'), 'DNI de otra persona: nunca se rechaza solo');
  assert.ok(codigos(clasif(crudo({ campos: Object.assign(crudo().campos, { fecha: c(fechas.sumarDias(hoy, -40)) }) }))).includes('vencida'));
  assert.ok(codigos(clasif(crudo({ campos: Object.assign(crudo().campos, { fecha: c(fechas.sumarDias(hoy, 2)) }) }))).includes('fecha_futura'));
  assert.ok(codigos(clasif(crudo({ firma: false }))).includes('sin_firma'));
  assert.ok(codigos(clasif(crudo({ calidad_imagen: 'mala', problemas_imagen: ['borrosa'] }))).includes('foto_mala'));
  assert.ok(codigos(clasif(crudo({ es_orden_medica: false }))).includes('no_es_orden'));
  // Alta complejidad y oncología, aunque se lean perfecto
  const rmn = crudo({ items: [{ texto: 'RMN rodilla der', interpretacion: 'Resonancia magnética de rodilla derecha', codigo: '340201', cantidad: 1, es_medicamento: false, confianza: 0.97, ilegible: false, alternativas: [], nota: '', region: caja }] });
  assert.deepEqual(codigos(clasif(rmn)), ['alta_complejidad']);
  const onco = crudo({ items: [{ texto: 'Trastuzumab 440 mg', interpretacion: 'Trastuzumab 440 mg', codigo: '990301', cantidad: 6, es_medicamento: true, confianza: 0.97, ilegible: false, alternativas: [], nota: '', region: caja }] });
  assert.deepEqual(codigos(clasif(onco)), ['oncologia']);
  // Sin lectura (sin IA o con error): una persona
  assert.equal(O.clasificar({ lectura: O.lecturaEstado('sin_ia', 'La IA no está activa'), afiliado, miembroId: 'af1', hoy }).semaforo, 'amarillo');
  // Integrante del grupo: se compara con su DNI
  assert.ok(codigos(clasif(crudo(), { miembroId: 'af1-m0' })).includes('dni_no_coincide'));
});

test('semáforo rojo: solo por causas ciertas', () => {
  const suspendido = Object.assign({}, afiliado, { estado: 'suspendido' });
  const r = clasif(crudo(), { afiliado: suspendido });
  assert.equal(r.semaforo, 'rojo');
  assert.ok(r.motivos.find((m) => m.codigo === 'falta_pago').publico.includes('falta de pago'));
  const estetica = (confianza) => crudo({ items: [{ texto: 'Botox', interpretacion: 'Toxina botulínica con fines estéticos', codigo: '900001', cantidad: 1, es_medicamento: false, confianza, ilegible: false, alternativas: [], nota: '', region: caja }] });
  assert.equal(clasif(estetica(0.96)).semaforo, 'rojo');
  assert.equal(clasif(estetica(0.85)).semaforo, 'amarillo', 'no cubierta pero leída con dudas: la ve una persona');
  const mezcla = crudo({ items: estetica(0.96).items.concat(crudo().items) });
  assert.equal(clasif(mezcla).semaforo, 'amarillo', 'si hay prácticas cubiertas, decide una persona');
});

test('resultado: cómo queda la autorización', () => {
  const aut = { id: 'aut1', practica: '', estado: 'pendiente', historial: [{ estado: 'pendiente' }] };
  const lectura = O.normalizarLectura(crudo());
  const verde = O.resultadoLectura(aut, lectura, O.clasificar({ lectura, afiliado, miembroId: 'af1', hoy }), { hoy, ahora: 'X' });
  assert.equal(verde.estado, 'aprobada');
  assert.equal(verde.vence, fechas.sumarDias(hoy, O.VIGENCIA_AUTORIZACION_DIAS));
  assert.equal(verde.practica, 'Hemograma completo · Glucemia');
  assert.equal(verde.codigo, '660001, 660002');
  assert.equal(verde.resolvio, 'ia');
  assert.equal(verde.historial.slice(-1)[0].por, 'Lectura automática (IA)');
  const rojo = O.resultadoLectura(aut, lectura, O.clasificar({ lectura, afiliado: Object.assign({}, afiliado, { estado: 'suspendido' }), miembroId: 'af1', hoy }), { hoy });
  assert.equal(rojo.estado, 'rechazada');
  assert.match(rojo.observacion, /falta de pago/);
  const conDudas = O.normalizarLectura(crudo({ firma: false }));
  assert.equal(O.resultadoLectura(aut, conDudas, O.clasificar({ lectura: conDudas, afiliado, miembroId: 'af1', hoy }), { hoy }).estado, 'en_auditoria');
  const legales = O.resultadoLectura(Object.assign({}, aut, { area: 'Legales' }), lectura, O.clasificar({ lectura, afiliado, miembroId: 'af1', hoy }), { hoy });
  assert.equal(legales.estado, undefined, 'lo derivado a Legales no se resuelve solo');
  assert.deepEqual(O.resumenParaAfiliado({ lectura }).practicas.map((x) => x.nombre), ['Hemograma completo', 'Glucemia']);
});
