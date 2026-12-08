/**
 * Tipos de medición, unidades y conversiones del módulo de biometría.
 * Cada tipo se guarda en una sola unidad (la de las reglas del motor); las
 * plataformas y los equipos mandan otras y se convierten al recibirlas.
 */

export const TIPOS_BIOMETRICOS = [
  'glucemia',
  'peso',
  'imc',
  'grasa_corporal',
  'masa_muscular',
  'masa_magra',
  'presion_arterial',
  'frecuencia_cardiaca',
  'frecuencia_cardiaca_reposo',
  'saturacion_oxigeno',
  'temperatura',
  'pasos',
] as const;

export type TipoBiometrico = (typeof TIPOS_BIOMETRICOS)[number];

export const ORIGENES_BIOMETRICOS = ['manual', 'healthkit', 'health_connect', 'bluetooth'] as const;
export type OrigenBiometrico = (typeof ORIGENES_BIOMETRICOS)[number];

/** Unidad en la que se guarda y se informa cada tipo. */
export const UNIDAD_BIOMETRICA: Record<TipoBiometrico, string> = {
  glucemia: 'mg/dL',
  peso: 'kg',
  imc: 'kg/m2',
  grasa_corporal: '%',
  masa_muscular: 'kg',
  masa_magra: 'kg',
  presion_arterial: 'mmHg',
  frecuencia_cardiaca: 'lpm',
  frecuencia_cardiaca_reposo: 'lpm',
  saturacion_oxigeno: '%',
  temperatura: '°C',
  pasos: 'pasos',
};

/** Decimales con que se guarda cada tipo (la precisión que aportan los equipos). */
export const DECIMALES_BIOMETRICOS: Record<TipoBiometrico, number> = {
  glucemia: 0,
  peso: 2,
  imc: 1,
  grasa_corporal: 1,
  masa_muscular: 2,
  masa_magra: 2,
  presion_arterial: 0,
  frecuencia_cardiaca: 0,
  frecuencia_cardiaca_reposo: 0,
  saturacion_oxigeno: 0,
  temperatura: 1,
  pasos: 0,
};

export function redondearBiometrico(tipo: TipoBiometrico, valor: number): number {
  const factor = 10 ** DECIMALES_BIOMETRICOS[tipo];
  return Math.round(valor * factor) / factor;
}

/**
 * Rango físicamente plausible (no clínico): descarta errores de unidad o de
 * carga. Es el mismo que exige la base (clinica.valor_biometrico_plausible).
 */
const PLAUSIBLE: Record<Exclude<TipoBiometrico, 'presion_arterial'>, [number, number]> = {
  glucemia: [10, 1000],
  peso: [0.5, 500],
  imc: [5, 150],
  grasa_corporal: [0.5, 90],
  masa_muscular: [0.5, 300],
  masa_magra: [0.5, 300],
  frecuencia_cardiaca: [20, 300],
  frecuencia_cardiaca_reposo: [20, 300],
  saturacion_oxigeno: [30, 100],
  temperatura: [25, 45],
  pasos: [0, 200_000],
};

export function valorPlausible(tipo: TipoBiometrico, valor: number, secundario: number | null): boolean {
  if (!Number.isFinite(valor)) return false;
  if (tipo === 'presion_arterial') {
    return (
      secundario !== null &&
      Number.isFinite(secundario) &&
      valor >= 20 &&
      valor <= 300 &&
      secundario >= 10 &&
      secundario <= 300 &&
      valor >= secundario
    );
  }
  const [minimo, maximo] = PLAUSIBLE[tipo];
  return secundario === null && valor >= minimo && valor <= maximo && (tipo !== 'pasos' || Number.isInteger(valor));
}

// -----------------------------------------------------------------------------
// Conversiones
// -----------------------------------------------------------------------------

/** mg/dL por mmol/L de glucosa (masa molar 180,156 g/mol). */
export const MG_DL_POR_MMOL_L = 18.0156;
const KG_POR_LB = 0.45359237;

export const mmolAMgDl = (mmol: number) => mmol * MG_DL_POR_MMOL_L;
export const lbAKg = (libras: number) => libras * KG_POR_LB;
export const fahrenheitACelsius = (f: number) => ((f - 32) * 5) / 9;
/** kPa → mmHg (1 mmHg = 133,322 Pa). */
export const kpaAMmHg = (kpa: number) => (kpa * 1000) / 133.322387415;

// -----------------------------------------------------------------------------
// Vocabulario común del detalle (lo usan la carga manual, las plataformas y los equipos)
// -----------------------------------------------------------------------------

/** Momento de una glucemia respecto de las comidas. */
export const MOMENTOS_GLUCEMIA = ['ayunas', 'antes_comida', 'despues_comida', 'al_acostarse', 'general'] as const;
export type MomentoGlucemia = (typeof MOMENTOS_GLUCEMIA)[number];

/** Comida a la que se refiere una glucemia (mismo vocabulario que el diario nutricional). */
export const COMIDAS = ['desayuno', 'almuerzo', 'merienda', 'cena', 'colacion'] as const;
export type Comida = (typeof COMIDAS)[number];

/** Tipo de muestra de una glucemia. `intersticial` = monitor continuo. */
export const MUESTRAS_GLUCEMIA = [
  'capilar',
  'intersticial',
  'plasma',
  'suero',
  'sangre_venosa',
  'sangre_arterial',
  'sangre_entera',
  'lagrima',
] as const;
export type MuestraGlucemia = (typeof MUESTRAS_GLUCEMIA)[number];

export const POSICIONES_CUERPO = ['de_pie', 'sentado', 'acostado', 'reclinado'] as const;
export const LUGARES_PRESION = ['muneca_izquierda', 'muneca_derecha', 'brazo_izquierdo', 'brazo_derecho'] as const;
export const LUGARES_TEMPERATURA = [
  'axila',
  'boca',
  'oido',
  'timpano',
  'frente',
  'arteria_temporal',
  'recto',
  'dedo',
  'pie',
  'muneca',
  'vagina',
  'tracto_digestivo',
  'cuerpo',
] as const;

/** Cómo se registró la medición en el origen. */
export type MetodoRegistro = 'automatico' | 'activo' | 'manual' | 'desconocido';

/** Una medición lista para guardar, venga de donde venga. */
export interface MedicionEntrante {
  tipo: TipoBiometrico;
  medidoEn: Date;
  medidoHasta: Date | null;
  zonaHoraria: string;
  valor: number;
  valorSecundario: number | null;
  /** Identificador en el origen (null solo en la carga manual). */
  origenId: string;
  dispositivoId: string | null;
  fuente: Record<string, unknown>;
  detalle: Record<string, unknown>;
}

/** Quita las claves sin valor (undefined o null) de un objeto plano. */
export function sinVacios<T extends Record<string, unknown>>(objeto: T): Partial<T> {
  return Object.fromEntries(Object.entries(objeto).filter(([, valor]) => valor !== undefined && valor !== null)) as Partial<T>;
}
