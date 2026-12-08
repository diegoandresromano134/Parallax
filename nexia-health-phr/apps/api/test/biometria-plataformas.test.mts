/**
 * Biometría (funciones puras): adaptadores de Apple Salud (HealthKit) y
 * Health Connect (tipos, unidades, metadatos, descartes), evaluación frente
 * al objetivo de la persona o la referencia, niveles críticos y resumen
 * (estadísticas, distribución por nivel, pasos por día y GMI).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluar, indicadorGestionGlucosa, nivelCritico } from '../dist/modulos/biometria/evaluacion.js';
import { desdeHealthConnect } from '../dist/modulos/biometria/plataformas/health-connect.js';
import { desdeHealthKit } from '../dist/modulos/biometria/plataformas/healthkit.js';
import { resumir } from '../dist/modulos/biometria/registros.service.js';

const ZONA = 'America/Argentina/Buenos_Aires';
const opciones = { zonaHoraria: ZONA, appsPropias: new Set(['ar.nexia.app']), ahora: new Date('2026-12-08T15:00:00Z') };
const medicion = <T extends object>(resultado: T) => {
  assert.ok('medicion' in resultado, `se esperaba una medición y llegó ${JSON.stringify(resultado)}`);
  return (resultado as { medicion: Record<string, unknown> }).medicion;
};

describe('Apple Salud (HealthKit)', () => {
  const base = { uuid: 'A1', inicio: '2026-12-08T10:00:00Z' };

  it('glucemia en mmol/L con momento de la comida y app de origen', () => {
    const m = medicion(
      desdeHealthKit(
        {
          ...base,
          tipo: 'HKQuantityTypeIdentifierBloodGlucose',
          valor: 5.5,
          unidad: 'mmol/L',
          momentoComida: 'postprandial',
          app: { id: 'com.ejemplo.glucometro', nombre: 'Glucómetro' },
          ingresadoPorUsuario: true,
        },
        opciones,
      ),
    );
    assert.equal(m['tipo'], 'glucemia');
    assert.equal(m['valor'], 99); // 5,5 × 18,0156 = 99,09
    assert.equal(m['zonaHoraria'], ZONA);
    assert.equal(m['medidoHasta'], null);
    assert.deepEqual(m['detalle'], { momento: 'despues_comida' });
    assert.deepEqual(m['fuente'], { app: 'com.ejemplo.glucometro', appNombre: 'Glucómetro', metodo: 'manual' });
  });

  it('porcentajes como fracción, libras, Fahrenheit y presión', () => {
    const tipo = (t: string) => `HKQuantityTypeIdentifier${t}`;
    assert.equal(medicion(desdeHealthKit({ ...base, tipo: tipo('OxygenSaturation'), valor: 0.97, unidad: '%' }, opciones))['valor'], 97);
    assert.equal(medicion(desdeHealthKit({ ...base, tipo: tipo('BodyFatPercentage'), valor: 0.253, unidad: '%' }, opciones))['valor'], 25.3);
    assert.equal(medicion(desdeHealthKit({ ...base, tipo: tipo('BodyMass'), valor: 160, unidad: 'lb' }, opciones))['valor'], 72.57);
    assert.equal(medicion(desdeHealthKit({ ...base, tipo: tipo('BodyTemperature'), valor: 100.4, unidad: 'degF' }, opciones))['valor'], 38);
    const presion = medicion(
      desdeHealthKit({ ...base, tipo: 'HKCorrelationTypeIdentifierBloodPressure', sistolica: 128, diastolica: 82 }, opciones),
    );
    assert.deepEqual([presion['valor'], presion['valorSecundario']], [128, 82]);
  });

  it('descarta lo que no corresponde', () => {
    const descarte = (muestra: Record<string, unknown>) =>
      (desdeHealthKit({ ...base, ...muestra } as never, opciones) as { descarte?: string }).descarte;
    assert.equal(descarte({ tipo: 'HKQuantityTypeIdentifierHeartRate', valor: 80, unidad: 'count/min' }), 'tipo_no_soportado');
    assert.equal(descarte({ tipo: 'HKQuantityTypeIdentifierBloodGlucose', valor: 100, unidad: 'g/L' }), 'unidad_invalida');
    // Saturación mandada como 97 en vez de 0,97: 9700 %.
    assert.equal(descarte({ tipo: 'HKQuantityTypeIdentifierOxygenSaturation', valor: 97, unidad: '%' }), 'valor_fuera_de_rango');
    assert.equal(
      descarte({ tipo: 'HKQuantityTypeIdentifierBodyMass', valor: 70, unidad: 'kg', app: { id: 'ar.nexia.app' } }),
      'app_propia',
    );
    assert.equal(
      descarte({ tipo: 'HKQuantityTypeIdentifierBodyMass', valor: 70, unidad: 'kg', inicio: '2026-12-10T10:00:00Z' }),
      'fecha_futura',
    );
    assert.equal(descarte({ tipo: 'HKCorrelationTypeIdentifierBloodPressure', sistolica: 120 }), 'datos_incompletos');
    // Pasos: solo totales diarios con id dia:AAAA-MM-DD.
    assert.equal(
      descarte({ tipo: 'HKQuantityTypeIdentifierStepCount', valor: 500, unidad: 'count', fin: '2026-12-08T10:30:00Z' }),
      'datos_incompletos',
    );
  });

  it('pasos del día', () => {
    const m = medicion(
      desdeHealthKit(
        {
          uuid: 'dia:2026-12-07',
          tipo: 'HKQuantityTypeIdentifierStepCount',
          inicio: '2026-12-07T03:00:00Z',
          fin: '2026-12-08T03:00:00Z',
          valor: 8421,
          unidad: 'count',
        },
        opciones,
      ),
    );
    assert.equal(m['valor'], 8421);
    assert.equal((m['medidoHasta'] as Date).toISOString(), '2026-12-08T03:00:00.000Z');
  });
});

describe('Health Connect', () => {
  it('glucemia con las constantes de Health Connect', () => {
    const m = medicion(
      desdeHealthConnect(
        {
          id: 'hc-1',
          tipo: 'BloodGlucoseRecord',
          inicio: '2026-12-08T10:00:00Z',
          valor: 182,
          unidad: 'mg/dL',
          fuenteMuestra: 1,
          relacionComida: 4,
          tipoComida: 2,
          metodoRegistro: 2,
          app: { id: 'com.ejemplo.cgm' },
          modificadoEn: '2026-12-08T10:05:00Z',
          dispositivo: { tipo: 1 },
        },
        opciones,
      ),
    );
    assert.deepEqual(m['detalle'], { momento: 'despues_comida', comida: 'almuerzo', muestra: 'intersticial' });
    assert.deepEqual(m['fuente'], {
      app: 'com.ejemplo.cgm',
      dispositivo: { tipo: 1 },
      metodo: 'automatico',
      modificadoEn: '2026-12-08T10:05:00.000Z',
    });
  });

  it('presión con posición y lugar; porcentajes de 0 a 100; series de frecuencia no soportadas', () => {
    const p = medicion(
      desdeHealthConnect(
        { id: 'hc-2', tipo: 'BloodPressureRecord', inicio: '2026-12-08T10:00:00Z', sistolica: 140, diastolica: 90, posicionCuerpo: 2, lugarMedicion: 3 },
        opciones,
      ),
    );
    assert.deepEqual(p['detalle'], { posicion: 'sentado', lugar: 'brazo_izquierdo' });
    assert.equal(
      medicion(desdeHealthConnect({ id: 'hc-3', tipo: 'OxygenSaturationRecord', inicio: '2026-12-08T10:00:00Z', valor: 96, unidad: '%' }, opciones))['valor'],
      96,
    );
    assert.deepEqual(
      desdeHealthConnect({ id: 'hc-4', tipo: 'HeartRateRecord', inicio: '2026-12-08T10:00:00Z' }, opciones),
      { descarte: 'tipo_no_soportado' },
    );
  });
});

describe('evaluación', () => {
  const diabetes = [
    { medida: 'glucemia', unidad: 'mg/dL', minimo: 80, maximo: 160, conflicto: false, patologias: ['diabetes_tipo_2'], medicamentos: [] },
  ];

  it('glucemia: referencia de tiempo en rango u objetivo personal', () => {
    assert.equal(evaluar('glucemia', 175, null).nivel, 'en_rango');
    assert.equal(evaluar('glucemia', 175, null, diabetes).nivel, 'alto');
    assert.equal(evaluar('glucemia', 75, null, diabetes).nivel, 'bajo');
    assert.equal(evaluar('glucemia', 75, null, diabetes).objetivo?.fuente, 'personal');
    assert.deepEqual(evaluar('glucemia', 50, null, diabetes), {
      nivel: 'muy_bajo',
      critico: true,
      objetivo: { minimo: 80, maximo: 160, fuente: 'personal', patologias: ['diabetes_tipo_2'] },
    });
    // Un rango en conflicto (lo resuelve un profesional) no se usa.
    assert.equal(evaluar('glucemia', 175, null, [{ ...diabetes[0]!, minimo: 200, conflicto: true }]).objetivo?.fuente, 'referencia');
  });

  it('presión: referencia domiciliaria 135/85 u objetivo "menor que"', () => {
    assert.equal(evaluar('presion_arterial', 130, 80).nivel, 'en_rango');
    assert.equal(evaluar('presion_arterial', 135, 80).nivel, 'alto');
    const hipertension = [
      { medida: 'presion_sistolica', unidad: 'mmHg', minimo: null, maximo: 130, conflicto: false, patologias: ['hipertension'], medicamentos: [] },
      { medida: 'presion_diastolica', unidad: 'mmHg', minimo: null, maximo: 80, conflicto: false, patologias: ['hipertension'], medicamentos: [] },
    ];
    assert.equal(evaluar('presion_arterial', 128, 80, hipertension).nivel, 'alto');
    assert.equal(evaluar('presion_arterial', 128, 79, hipertension).nivel, 'en_rango');
    assert.equal(evaluar('presion_arterial', 185, 95, hipertension).nivel, 'muy_alto');
    assert.equal(evaluar('presion_arterial', 85, 55).nivel, 'bajo');
  });

  it('niveles críticos y tipos sin evaluación', () => {
    assert.equal(nivelCritico('saturacion_oxigeno', 89, null), 'muy_bajo');
    assert.equal(evaluar('saturacion_oxigeno', 93, null).nivel, 'bajo');
    assert.equal(evaluar('temperatura', 38.2, null).nivel, 'alto');
    assert.equal(evaluar('frecuencia_cardiaca_reposo', 45, null).nivel, 'bajo');
    assert.deepEqual(evaluar('peso', 80, null), { nivel: null, critico: false, objetivo: null });
    assert.equal(indicadorGestionGlucosa(154), 7);
  });
});

describe('resumen', () => {
  const filtro = { tipo: 'glucemia' as const, desde: '2026-11-25', hasta: '2026-12-08', zonaHoraria: ZONA };

  it('estadísticas, distribución por nivel y GMI con monitor continuo', () => {
    const dias = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 10, 25 + i)).toISOString().slice(0, 10));
    const filas = dias.flatMap((fecha) =>
      [100, 150, 200, 50].map((valor) => ({ valor, secundario: null, fecha, muestra: 'intersticial' })),
    );
    const r = resumir(filtro, filas, []);
    assert.equal(r.mediciones, 56);
    assert.equal(r.diasConDatos, 14);
    assert.equal(r.estadisticas?.promedio, 125);
    assert.deepEqual(r.distribucion, { muy_bajo: 25, bajo: 0, en_rango: 50, alto: 25, muy_alto: 0 });
    assert.deepEqual(r.gmi, { valor: indicadorGestionGlucosa(125), promedio: 125, diasConDatos: 14 });
  });

  it('sin GMI con glucómetro capilar o con pocos días', () => {
    const filas = [{ valor: 120, secundario: null, fecha: '2026-12-08', muestra: 'capilar' }];
    assert.equal(resumir(filtro, filas, []).gmi, null);
    assert.equal(resumir({ ...filtro, desde: '2026-12-01' }, filas.map((f) => ({ ...f, muestra: 'intersticial' })), []).gmi, null);
  });

  it('pasos: totales por día', () => {
    const r = resumir(
      { ...filtro, tipo: 'pasos' },
      [
        { valor: 4000, secundario: null, fecha: '2026-12-07', muestra: null },
        { valor: 3000, secundario: null, fecha: '2026-12-07', muestra: null },
        { valor: 9000, secundario: null, fecha: '2026-12-08', muestra: null },
      ],
      [],
    );
    assert.deepEqual(r.porDia, [
      { fecha: '2026-12-07', mediciones: 2, total: 7000 },
      { fecha: '2026-12-08', mediciones: 1, total: 9000 },
    ]);
    assert.equal(r.estadisticas?.promedio, 8000);
    assert.equal(r.distribucion, null);
  });
});
