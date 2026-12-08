import { z } from 'zod';
import { zonaHoraria } from '../../medicacion/esquemas-medicacion.js';
import {
  fahrenheitACelsius,
  lbAKg,
  MUESTRAS_GLUCEMIA,
  mmolAMgDl,
  sinVacios,
  type TipoBiometrico,
} from '../tipos-biometricos.js';
import { armarMedicion, type Conversiones, identidad, type OpcionesPlataforma, type ResultadoMuestra } from './comun.js';

/**
 * Apple Salud (HealthKit). La app de iOS lee las muestras con una consulta
 * de anclaje (HKAnchoredObjectQuery) y manda las nuevas y los objetos
 * borrados (HKDeletedObject) desde el último ancla. HealthKit solo informa
 * los borrados a quien consulta con ancla, y no los guarda para siempre: la
 * app debe consultar seguido (observador con entrega en segundo plano).
 *
 * Contrato de cada muestra:
 * - `uuid`: HKObject.uuid. Para los pasos, `dia:AAAA-MM-DD` con el total del
 *   día, calculado en el teléfono con HKStatisticsCollectionQuery (suma
 *   acumulada de todas las fuentes, para no sumar dos veces lo que registran
 *   el teléfono y el reloj).
 * - `tipo`: identificador del tipo (HKQuantityTypeIdentifier… o, para la
 *   presión, HKCorrelationTypeIdentifierBloodPressure).
 * - `valor` en `unidad`, leído con doubleValue(for:) en una de las unidades
 *   aceptadas para ese tipo. Los porcentajes van como los devuelve
 *   HKUnit.percent(): de 0,0 a 1,0.
 * - Presión: `sistolica` y `diastolica` (las dos muestras de la correlación) en mmHg.
 * - Metadatos con nombre propio: `zonaHoraria` (HKMetadataKeyTimeZone),
 *   `ingresadoPorUsuario` (HKMetadataKeyWasUserEntered), `momentoComida`
 *   (HKMetadataKeyBloodGlucoseMealTime, por el nombre del caso).
 * - `muestra`: tipo de muestra de una glucemia, si la app lo sabe (p. ej.
 *   `intersticial` cuando la fuente es la app de un monitor continuo).
 * - `app` (HKSource: bundleIdentifier y nombre) y `dispositivo` (HKDevice).
 *
 * La frecuencia cardíaca continua (HKQuantityTypeIdentifierHeartRate) no se
 * guarda: es mucho volumen y el seguimiento usa la de reposo.
 */

const texto = (maximo: number) => z.string().trim().min(1).max(maximo);
const instante = z.iso.datetime({ offset: true, error: 'debe ser una fecha y hora ISO 8601 con zona' });

export const esquemaMuestraHealthKit = z
  .object({
    uuid: texto(100),
    tipo: texto(100),
    inicio: instante,
    fin: instante.optional(),
    valor: z.number().finite().optional(),
    unidad: texto(20).optional(),
    sistolica: z.number().finite().optional(),
    diastolica: z.number().finite().optional(),
    zonaHoraria: zonaHoraria.optional(),
    ingresadoPorUsuario: z.boolean().optional(),
    momentoComida: z.enum(['preprandial', 'postprandial']).optional(),
    muestra: z.enum(MUESTRAS_GLUCEMIA).optional(),
    app: z.object({ id: texto(200), nombre: texto(200).optional() }).strict().optional(),
    dispositivo: z
      .object({
        nombre: texto(100),
        fabricante: texto(100),
        modelo: texto(100),
        versionHardware: texto(50),
        versionFirmware: texto(50),
        versionSoftware: texto(50),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

export type MuestraHealthKit = z.output<typeof esquemaMuestraHealthKit>;

const MASA: Conversiones = { kg: identidad, g: (g) => g / 1000, lb: lbAKg };
/** HKUnit.percent() va de 0,0 a 1,0. */
const FRACCION: Conversiones = { '%': (fraccion) => fraccion * 100 };

export const TIPOS_HEALTHKIT: Readonly<Record<string, { tipo: TipoBiometrico; unidades: Conversiones }>> = {
  HKQuantityTypeIdentifierBloodGlucose: { tipo: 'glucemia', unidades: { 'mg/dL': identidad, 'mmol/L': mmolAMgDl } },
  HKQuantityTypeIdentifierBodyMass: { tipo: 'peso', unidades: MASA },
  HKQuantityTypeIdentifierBodyMassIndex: { tipo: 'imc', unidades: { count: identidad } },
  HKQuantityTypeIdentifierBodyFatPercentage: { tipo: 'grasa_corporal', unidades: FRACCION },
  HKQuantityTypeIdentifierLeanBodyMass: { tipo: 'masa_magra', unidades: MASA },
  HKQuantityTypeIdentifierRestingHeartRate: { tipo: 'frecuencia_cardiaca_reposo', unidades: { 'count/min': identidad } },
  HKQuantityTypeIdentifierOxygenSaturation: { tipo: 'saturacion_oxigeno', unidades: FRACCION },
  HKQuantityTypeIdentifierBodyTemperature: { tipo: 'temperatura', unidades: { degC: identidad, degF: fahrenheitACelsius } },
  HKQuantityTypeIdentifierStepCount: { tipo: 'pasos', unidades: { count: identidad } },
  HKCorrelationTypeIdentifierBloodPressure: { tipo: 'presion_arterial', unidades: { mmHg: identidad } },
};

const MOMENTO_COMIDA = { preprandial: 'antes_comida', postprandial: 'despues_comida' } as const;

export function desdeHealthKit(muestra: MuestraHealthKit, opciones: OpcionesPlataforma): ResultadoMuestra {
  if (muestra.app && opciones.appsPropias.has(muestra.app.id)) return { descarte: 'app_propia' };
  const definicion = TIPOS_HEALTHKIT[muestra.tipo];
  if (!definicion) return { descarte: 'tipo_no_soportado' };
  const { tipo, unidades } = definicion;
  const presion = tipo === 'presion_arterial';

  return armarMedicion(
    tipo,
    {
      id: muestra.uuid,
      inicio: muestra.inicio,
      fin: muestra.fin,
      zonaHoraria: muestra.zonaHoraria ?? opciones.zonaHoraria,
      valor: presion ? muestra.sistolica : muestra.valor,
      secundario: presion ? muestra.diastolica : undefined,
      unidad: presion ? (muestra.unidad ?? 'mmHg') : muestra.unidad,
      conversiones: unidades,
      fuente: sinVacios({
        app: muestra.app?.id,
        appNombre: muestra.app?.nombre,
        dispositivo: muestra.dispositivo && Object.keys(muestra.dispositivo).length > 0 ? muestra.dispositivo : undefined,
        metodo: muestra.ingresadoPorUsuario ? 'manual' : undefined,
      }),
      detalle:
        tipo === 'glucemia'
          ? sinVacios({
              momento: muestra.momentoComida ? MOMENTO_COMIDA[muestra.momentoComida] : undefined,
              muestra: muestra.muestra,
            })
          : {},
    },
    opciones.ahora ?? new Date(),
  );
}
