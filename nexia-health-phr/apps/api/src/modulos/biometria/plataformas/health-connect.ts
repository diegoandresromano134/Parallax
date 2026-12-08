import { z } from 'zod';
import { zonaHoraria } from '../../medicacion/esquemas-medicacion.js';
import {
  type Comida,
  fahrenheitACelsius,
  LUGARES_PRESION,
  type MetodoRegistro,
  type MomentoGlucemia,
  type MuestraGlucemia,
  mmolAMgDl,
  POSICIONES_CUERPO,
  sinVacios,
  type TipoBiometrico,
} from '../tipos-biometricos.js';
import { armarMedicion, type Conversiones, identidad, type OpcionesPlataforma, type ResultadoMuestra } from './comun.js';

/**
 * Health Connect (Android). La app lee los cambios con un token de cambios
 * (getChanges): altas y modificaciones (UpsertionChange) y borrados
 * (DeletionChange, que solo trae el id). El token vence a los 30 días sin
 * uso: si vence, la app vuelve a leer todo y el servidor no duplica, porque
 * identifica cada registro por su id. Los cambios que hizo la propia app de
 * Nexia se descartan en el teléfono y, por las dudas, también acá.
 *
 * Contrato de cada muestra:
 * - `id`: metadata.id. Para los pasos, `dia:AAAA-MM-DD` con el total del día
 *   calculado con aggregate (que quita los solapamientos entre apps según
 *   la prioridad de fuentes que eligió la persona).
 * - `tipo`: nombre de la clase del registro (BloodGlucoseRecord, …).
 * - `valor` en `unidad` (p. ej. level.inMilligramsPerDeciliter → `mg/dL`).
 *   Los porcentajes van de 0 a 100, como Percentage.value.
 * - Presión: `sistolica` y `diastolica` en mmHg.
 * - Constantes enteras tal como las define Health Connect: `metodoRegistro`
 *   (recordingMethod), `fuenteMuestra` (specimenSource), `relacionComida`
 *   (relationToMeal), `tipoComida` (mealType), `posicionCuerpo`
 *   (bodyPosition) y `lugarMedicion` (measurementLocation).
 * - `app` (dataOrigin.packageName), `modificadoEn` (lastModifiedTime),
 *   `versionCliente` (clientRecordVersion) y `dispositivo` (Device).
 *
 * HeartRateRecord (series de frecuencia cardíaca) no se guarda: es mucho
 * volumen y el seguimiento usa la de reposo (RestingHeartRateRecord).
 */

const texto = (maximo: number) => z.string().trim().min(1).max(maximo);
const instante = z.iso.datetime({ offset: true, error: 'debe ser una fecha y hora ISO 8601 con zona' });
const entero = (maximo: number) => z.number().int().min(0).max(maximo);

export const esquemaMuestraHealthConnect = z
  .object({
    id: texto(100),
    tipo: texto(100),
    inicio: instante,
    fin: instante.optional(),
    valor: z.number().finite().optional(),
    unidad: texto(20).optional(),
    sistolica: z.number().finite().optional(),
    diastolica: z.number().finite().optional(),
    zonaHoraria: zonaHoraria.optional(),
    metodoRegistro: entero(3).optional(),
    fuenteMuestra: entero(6).optional(),
    relacionComida: entero(4).optional(),
    tipoComida: entero(4).optional(),
    posicionCuerpo: entero(4).optional(),
    lugarMedicion: entero(10).optional(),
    app: z.object({ id: texto(200), nombre: texto(200).optional() }).strict().optional(),
    modificadoEn: instante.optional(),
    versionCliente: z.number().int().min(0).optional(),
    dispositivo: z
      .object({ tipo: entero(31), fabricante: texto(100), modelo: texto(100) })
      .partial()
      .strict()
      .optional(),
  })
  .strict();

export type MuestraHealthConnect = z.output<typeof esquemaMuestraHealthConnect>;

const KG: Conversiones = { kg: identidad };
const PORCENTAJE: Conversiones = { '%': identidad };

export const TIPOS_HEALTH_CONNECT: Readonly<Record<string, { tipo: TipoBiometrico; unidades: Conversiones }>> = {
  BloodGlucoseRecord: { tipo: 'glucemia', unidades: { 'mg/dL': identidad, 'mmol/L': mmolAMgDl } },
  WeightRecord: { tipo: 'peso', unidades: KG },
  LeanBodyMassRecord: { tipo: 'masa_magra', unidades: KG },
  BodyFatRecord: { tipo: 'grasa_corporal', unidades: PORCENTAJE },
  RestingHeartRateRecord: { tipo: 'frecuencia_cardiaca_reposo', unidades: { 'count/min': identidad } },
  OxygenSaturationRecord: { tipo: 'saturacion_oxigeno', unidades: PORCENTAJE },
  BodyTemperatureRecord: { tipo: 'temperatura', unidades: { degC: identidad, degF: fahrenheitACelsius } },
  StepsRecord: { tipo: 'pasos', unidades: { count: identidad } },
  BloodPressureRecord: { tipo: 'presion_arterial', unidades: { mmHg: identidad } },
};

// Constantes de Health Connect (0 = desconocido en todas).
const METODO: Record<number, MetodoRegistro> = { 0: 'desconocido', 1: 'activo', 2: 'automatico', 3: 'manual' };
const MUESTRA: Record<number, MuestraGlucemia> = {
  1: 'intersticial',
  2: 'capilar',
  3: 'plasma',
  4: 'suero',
  5: 'lagrima',
  6: 'sangre_entera',
};
const RELACION_COMIDA: Record<number, MomentoGlucemia> = { 1: 'general', 2: 'ayunas', 3: 'antes_comida', 4: 'despues_comida' };
const COMIDA: Record<number, Comida> = { 1: 'desayuno', 2: 'almuerzo', 3: 'cena', 4: 'colacion' };
const POSICION: Record<number, (typeof POSICIONES_CUERPO)[number]> = { 1: 'de_pie', 2: 'sentado', 3: 'acostado', 4: 'reclinado' };
const LUGAR_PRESION: Record<number, (typeof LUGARES_PRESION)[number]> = {
  1: 'muneca_izquierda',
  2: 'muneca_derecha',
  3: 'brazo_izquierdo',
  4: 'brazo_derecho',
};
const LUGAR_TEMPERATURA: Record<number, string> = {
  1: 'axila',
  2: 'dedo',
  3: 'frente',
  4: 'boca',
  5: 'recto',
  6: 'arteria_temporal',
  7: 'pie',
  8: 'oido',
  9: 'muneca',
  10: 'vagina',
};

const de = <T>(tabla: Record<number, T>, valor: number | undefined) => (valor === undefined ? undefined : tabla[valor]);

function detalleDe(tipo: TipoBiometrico, muestra: MuestraHealthConnect): Record<string, unknown> {
  switch (tipo) {
    case 'glucemia':
      return sinVacios({
        momento: de(RELACION_COMIDA, muestra.relacionComida),
        comida: de(COMIDA, muestra.tipoComida),
        muestra: de(MUESTRA, muestra.fuenteMuestra),
      });
    case 'presion_arterial':
      return sinVacios({ posicion: de(POSICION, muestra.posicionCuerpo), lugar: de(LUGAR_PRESION, muestra.lugarMedicion) });
    case 'temperatura':
      return sinVacios({ lugar: de(LUGAR_TEMPERATURA, muestra.lugarMedicion) });
    default:
      return {};
  }
}

export function desdeHealthConnect(muestra: MuestraHealthConnect, opciones: OpcionesPlataforma): ResultadoMuestra {
  if (muestra.app && opciones.appsPropias.has(muestra.app.id)) return { descarte: 'app_propia' };
  const definicion = TIPOS_HEALTH_CONNECT[muestra.tipo];
  if (!definicion) return { descarte: 'tipo_no_soportado' };
  const { tipo, unidades } = definicion;
  const presion = tipo === 'presion_arterial';

  return armarMedicion(
    tipo,
    {
      id: muestra.id,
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
        metodo: de(METODO, muestra.metodoRegistro),
        modificadoEn: muestra.modificadoEn ? new Date(muestra.modificadoEn).toISOString() : undefined,
        version: muestra.versionCliente,
      }),
      detalle: detalleDe(tipo, muestra),
    },
    opciones.ahora ?? new Date(),
  );
}
