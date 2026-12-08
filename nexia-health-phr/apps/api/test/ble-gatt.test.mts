/**
 * Equipos Bluetooth (funciones puras): medfloat de 16 y 32 bits, fechas del
 * reloj del equipo, características GATT de glucosa, contexto, peso,
 * composición corporal, presión, temperatura y frecuencia cardíaca, el
 * comando del Record Access Control Point y la conversión a mediciones.
 * Los bytes se arman a mano según la GATT Specification Supplement.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  comandoRacpRegistros,
  decodificarComposicion,
  decodificarContextoGlucosa,
  decodificarFrecuencia,
  decodificarGlucosa,
  decodificarMedfloat16,
  decodificarMedfloat32,
  decodificarPeso,
  decodificarPresion,
  decodificarTemperatura,
  ErrorGatt,
} from '../dist/modulos/biometria/ble/gatt.js';
import { instanteLocal } from '../dist/modulos/biometria/ble/hora-local.js';
import { interpretarLecturas, type Lectura } from '../dist/modulos/biometria/ble/lecturas.js';

const ZONA = 'America/Argentina/Buenos_Aires';
const b = (...bytes: number[]) => Uint8Array.from(bytes);
/** Date Time: año (uint16), mes, día, hora, minuto, segundo. */
const fecha = (anio: number, mes: number, dia: number, hora: number, minuto: number, segundo = 0) => [
  anio & 0xff,
  anio >> 8,
  mes,
  dia,
  hora,
  minuto,
  segundo,
];
const u16 = (valor: number) => [valor & 0xff, valor >> 8];

// 2026-12-08 07:30 en Buenos Aires (UTC−3) = 10:30 UTC.
const GLUCOSA_110 = b(0x13, ...u16(7), ...fecha(2026, 12, 8, 7, 30), ...u16(0), 0x6e, 0xb0, 0x11);
const CONTEXTO_7 = b(0x03, ...u16(7), 0x01, 0x2d, 0xd0, 0x01);

describe('medfloat', () => {
  it('decodifica SFLOAT con exponente negativo y positivo', () => {
    assert.equal(decodificarMedfloat16(0xb06e), 0.0011); // 110 × 10^−5
    assert.equal(decodificarMedfloat16(0x0080), 128);
    assert.equal(decodificarMedfloat16(0xf0ab), 17.1);
    assert.equal(decodificarMedfloat16(0x1005), 50); // 5 × 10^1
    assert.equal(decodificarMedfloat16(0x0ffb), -5); // mantisa negativa
  });

  it('informa los valores especiales de SFLOAT', () => {
    assert.equal(decodificarMedfloat16(0x07ff), 'no_es_numero');
    assert.equal(decodificarMedfloat16(0x0800), 'sin_resolucion');
    assert.equal(decodificarMedfloat16(0x07fe), 'infinito');
    assert.equal(decodificarMedfloat16(0x0802), 'infinito');
    assert.equal(decodificarMedfloat16(0x0801), 'reservado');
  });

  it('decodifica FLOAT y sus valores especiales', () => {
    assert.equal(decodificarMedfloat32(0xff00017a), 37.8);
    assert.equal(decodificarMedfloat32(0x007fffff), 'no_es_numero');
    assert.equal(decodificarMedfloat32(0x00800000), 'sin_resolucion');
  });
});

describe('glucosa', () => {
  it('decodifica la medición con fecha, concentración, tipo y lugar', () => {
    const m = decodificarGlucosa(GLUCOSA_110);
    assert.equal(m.secuencia, 7);
    assert.deepEqual(m.fechaBase, { anio: 2026, mes: 12, dia: 8, hora: 7, minuto: 30, segundo: 0 });
    assert.equal(m.concentracion, 0.0011);
    assert.equal(m.unidad, 'kg/L');
    assert.equal(m.tipoMuestra, 1);
    assert.equal(m.lugar, 1);
    assert.equal(m.sigueContexto, true);
    assert.deepEqual(m.estado, []);
  });

  it('decodifica el estado del sensor', () => {
    const m = decodificarGlucosa(b(0x0a, ...u16(8), ...fecha(2026, 12, 8, 8, 0), 0x6e, 0xb0, 0x11, ...u16(0b10_0000_0001)));
    assert.deepEqual(m.estado, ['bateria_baja', 'lectura_interrumpida']);
  });

  it('decodifica el contexto y arma el comando del RACP', () => {
    const c = decodificarContextoGlucosa(CONTEXTO_7);
    assert.equal(c.secuencia, 7);
    assert.deepEqual(c.carbohidratos, { comida: 1, cantidad: 0.045 });
    assert.equal(c.comida, 1);
    assert.deepEqual([...comandoRacpRegistros()], [0x01, 0x01]);
    assert.deepEqual([...comandoRacpRegistros(0x0102)], [0x01, 0x03, 0x01, 0x02, 0x01]);
  });

  it('rechaza un paquete corto', () => {
    assert.throws(() => decodificarGlucosa(b(0x02, 0x07)), ErrorGatt);
  });
});

describe('balanza, composición, presión, temperatura y frecuencia', () => {
  it('peso con fecha, usuario, IMC y altura', () => {
    const m = decodificarPeso(b(0x0e, ...u16(14500), ...fecha(2026, 12, 8, 7, 0), 0x01, ...u16(237), ...u16(1750)));
    assert.equal(m.peso, 72.5);
    assert.equal(m.usuario, 1);
    assert.equal(m.imc, 23.7);
    assert.equal(m.altura, 1.75);
    assert.equal(decodificarPeso(b(0x00, 0xff, 0xff)).peso, null);
    assert.equal(decodificarPeso(b(0x01, ...u16(16000))).peso, 160); // 160 lb
  });

  it('composición corporal con peso', () => {
    const m = decodificarComposicion(b(...u16(0x0402), ...u16(253), ...fecha(2026, 12, 8, 7, 0), ...u16(14500)));
    assert.equal(m.grasaPorcentaje, 25.3);
    assert.equal(m.peso, 72.5);
    assert.equal(m.continua, false);
  });

  it('presión con pulso y estado, en mmHg y en kPa', () => {
    const m = decodificarPresion(b(0x16, ...u16(128), ...u16(82), ...u16(97), ...fecha(2026, 12, 8, 9, 0), ...u16(70), ...u16(0b100)));
    assert.deepEqual([m.sistolica, m.diastolica, m.media, m.pulso], [128, 82, 97, 70]);
    assert.deepEqual(m.avisos, ['pulso_irregular']);
    const kpa = decodificarPresion(b(0x01, 0xab, 0xf0, 0x6d, 0xf0, 0x81, 0xf0));
    assert.equal(kpa.kpa, true);
    assert.equal(kpa.sistolica, 17.1);
  });

  it('temperatura en °C con lugar y en °F', () => {
    const c = decodificarTemperatura(b(0x04, 0x7a, 0x01, 0x00, 0xff, 0x01));
    assert.deepEqual([c.valor, c.fahrenheit, c.lugar], [37.8, false, 1]);
    const f = decodificarTemperatura(b(0x01, 0xec, 0x03, 0x00, 0xff));
    assert.deepEqual([f.valor, f.fahrenheit], [100.4, true]);
  });

  it('frecuencia cardíaca con contacto e intervalos RR', () => {
    const m = decodificarFrecuencia(b(0x16, 72, ...u16(1024), ...u16(512)));
    assert.equal(m.lpm, 72);
    assert.equal(m.contacto, true);
    assert.deepEqual(m.intervalosRrMs, [1000, 500]);
    assert.equal(decodificarFrecuencia(b(0x04, 70)).contacto, false);
    assert.equal(decodificarFrecuencia(b(0x01, ...u16(300))).lpm, 300);
  });
});

describe('hora del equipo', () => {
  it('interpreta la hora local en la zona de la persona', () => {
    const f = { anio: 2026, mes: 12, dia: 8, hora: 7, minuto: 30, segundo: 0 };
    assert.equal(instanteLocal(f, ZONA).toISOString(), '2026-12-08T10:30:00.000Z');
    assert.equal(instanteLocal(f, ZONA, 15).toISOString(), '2026-12-08T10:45:00.000Z');
    // Horario de verano europeo (UTC+2).
    assert.equal(instanteLocal({ ...f, mes: 7, dia: 1, hora: 12, minuto: 0 }, 'Europe/Madrid').toISOString(), '2026-07-01T10:00:00.000Z');
  });
});

describe('lecturas → mediciones', () => {
  const glucometro = { id: '84000000-0000-7000-8000-000000000001', servicio: 'glucosa' as const, usuarioEquipo: null, ultimaSecuencia: 6 };
  const lectura = (caracteristica: Lectura['caracteristica'], datos: Uint8Array, recibidaEn = '2026-12-08T10:31:00Z'): Lectura => ({
    caracteristica,
    datos,
    recibidaEn,
  });

  it('une la glucemia con su contexto y avanza la secuencia', () => {
    const r = interpretarLecturas(glucometro, [lectura('2A18', GLUCOSA_110), lectura('2A34', CONTEXTO_7)], ZONA);
    assert.deepEqual(r.descartes, []);
    assert.equal(r.ultimaSecuencia, 7);
    assert.equal(r.mediciones.length, 1);
    const [m] = r.mediciones;
    assert.equal(m!.tipo, 'glucemia');
    assert.equal(m!.valor, 110);
    assert.equal(m!.medidoEn.toISOString(), '2026-12-08T10:30:00.000Z');
    assert.equal(m!.origenId, `${glucometro.id}:glucosa:7:20261208T073000`);
    assert.deepEqual(m!.detalle, {
      secuencia: 7,
      muestra: 'capilar',
      lugar: 'dedo',
      momento: 'antes_comida',
      comida: 'desayuno',
      carbohidratosG: 45,
    });
  });

  it('convierte mmol/L y descarta solución de control, errores, relojes adelantados y contextos sueltos', () => {
    const mmol = b(0x06, ...u16(9), ...fecha(2026, 12, 8, 7, 40), 0x3d, 0xc0, 0x11); // 0,0061 mol/L = 6,1 mmol/L
    const control = b(0x02, ...u16(10), ...fecha(2026, 12, 8, 7, 45), 0x6e, 0xb0, 0x4a);
    const tira = b(0x0a, ...u16(11), ...fecha(2026, 12, 8, 7, 50), 0x6e, 0xb0, 0x11, ...u16(1 << 3));
    const adelantado = b(0x02, ...u16(12), ...fecha(2026, 12, 8, 9, 0), 0x6e, 0xb0, 0x11);
    const contextoSuelto = b(0x02, ...u16(99), 0x03);
    const r = interpretarLecturas(
      glucometro,
      [mmol, control, tira, adelantado].map((d) => lectura('2A18', d)).concat(lectura('2A34', contextoSuelto)),
      ZONA,
    );
    assert.deepEqual(
      r.mediciones.map((m) => m.valor),
      [110],
    );
    assert.deepEqual(r.descartes, [
      { indice: 1, motivo: 'solucion_control' },
      { indice: 2, motivo: 'error_del_equipo' },
      { indice: 3, motivo: 'hora_invalida' },
      { indice: 4, motivo: 'contexto_sin_medicion' },
    ]);
    assert.equal(r.ultimaSecuencia, 12);
  });

  it('guarda un resultado fuera del rango del equipo con su límite', () => {
    // 600 mg/dL con "resultado mayor al rango".
    const alto = b(0x0a, ...u16(13), ...fecha(2026, 12, 8, 7, 25), ...u16(0xb258), 0x11, ...u16(1 << 5));
    const [m] = interpretarLecturas(glucometro, [lectura('2A18', alto)], ZONA).mediciones;
    assert.equal(m!.valor, 600);
    assert.equal(m!.detalle['limiteDelEquipo'], 'mayor_que');
  });

  it('balanza multiusuario: solo el usuario de la persona; IMC aparte', () => {
    const balanza = { id: '84000000-0000-7000-8000-000000000002', servicio: 'balanza' as const, usuarioEquipo: 1, ultimaSecuencia: null };
    const propia = b(0x0e, ...u16(14500), ...fecha(2026, 12, 8, 7, 0), 0x01, ...u16(237), ...u16(1750));
    const ajena = b(0x06, ...u16(16000), ...fecha(2026, 12, 8, 7, 5), 0x02);
    const r = interpretarLecturas(balanza, [lectura('2A9D', propia), lectura('2A9D', ajena), lectura('2A18', GLUCOSA_110)], ZONA);
    assert.deepEqual(
      r.mediciones.map((m) => [m.tipo, m.valor, m.detalle]),
      [
        ['peso', 72.5, { alturaM: 1.75 }],
        ['imc', 23.7, {}],
      ],
    );
    assert.deepEqual(r.descartes, [
      { indice: 1, motivo: 'otro_usuario' },
      { indice: 2, motivo: 'caracteristica_no_corresponde' },
    ]);
  });

  it('presión en kPa a mmHg, con la hora de recepción si el equipo no la informa', () => {
    const tensiometro = { id: '84000000-0000-7000-8000-000000000003', servicio: 'presion_arterial' as const, usuarioEquipo: null, ultimaSecuencia: null };
    const r = interpretarLecturas(tensiometro, [lectura('2A35', b(0x01, 0xab, 0xf0, 0x6d, 0xf0, 0x81, 0xf0), '2026-12-08T12:00:00Z')], ZONA);
    const [m] = r.mediciones;
    assert.equal(m!.valor, 128);
    assert.equal(m!.valorSecundario, 82);
    assert.equal(m!.medidoEn.toISOString(), '2026-12-08T12:00:00.000Z');
  });

  it('frecuencia cardíaca: un registro por minuto y sin las lecturas sin contacto', () => {
    const banda = { id: '84000000-0000-7000-8000-000000000004', servicio: 'frecuencia_cardiaca' as const, usuarioEquipo: null, ultimaSecuencia: null };
    const r = interpretarLecturas(
      banda,
      [
        lectura('2A37', b(0x06, 70), '2026-12-08T12:00:05Z'),
        lectura('2A37', b(0x06, 80), '2026-12-08T12:00:35Z'),
        lectura('2A37', b(0x04, 150), '2026-12-08T12:00:50Z'),
        lectura('2A37', b(0x06, 90), '2026-12-08T12:01:10Z'),
      ],
      ZONA,
    );
    assert.deepEqual(
      r.mediciones.map((m) => [m.medidoEn.toISOString(), m.valor, m.detalle]),
      [
        ['2026-12-08T12:00:00.000Z', 75, { minimo: 70, maximo: 80, muestras: 2 }],
        ['2026-12-08T12:01:00.000Z', 90, { minimo: 90, maximo: 90, muestras: 1 }],
      ],
    );
    assert.deepEqual(r.descartes, [{ indice: 2, motivo: 'sin_contacto' }]);
  });

  it('marca como inválido un paquete mal formado sin frenar el resto', () => {
    const r = interpretarLecturas(glucometro, [lectura('2A18', b(0x02, 0x07)), lectura('2A18', GLUCOSA_110)], ZONA);
    assert.deepEqual(r.descartes, [{ indice: 0, motivo: 'formato_invalido' }]);
    assert.equal(r.mediciones.length, 1);
  });
});
