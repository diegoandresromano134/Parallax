import type { Restricciones } from '../historia-clinica/motor-reglas.js';
import type { TipoBiometrico } from './tipos-biometricos.js';

/**
 * Evaluación determinista de una medición frente al objetivo de la persona
 * (rangos de las reglas del motor, según sus patologías activas) o, si no
 * tiene uno, frente a una referencia general. No usa IA.
 *
 * Referencias (punto de partida conservador; deben revisarlas profesionales
 * de la salud antes del lanzamiento):
 * - Glucemia: consenso internacional de tiempo en rango (2019): < 54 mg/dL
 *   hipoglucemia nivel 2, 54–69 nivel 1, 70–180 en rango, 181–250
 *   hiperglucemia nivel 1, > 250 nivel 2.
 * - Presión en domicilio: >= 135/85 mmHg es alta (umbral de las guías
 *   europeas para mediciones en casa); >= 180 o >= 120 es muy alta;
 *   < 90/60 es baja. Los objetivos de presión se expresan como "menor que"
 *   (p. ej. < 130/80), así que alcanzar el máximo ya es alto.
 * - Saturación de oxígeno: < 90 % muy baja, 90–94 % baja.
 * - Temperatura: < 35 °C muy baja, >= 37,5 °C alta, >= 40 °C muy alta.
 * - Frecuencia cardíaca en reposo: < 40 muy baja, < 50 baja, > 100 alta,
 *   > 120 muy alta.
 *
 * Los niveles "muy_" son críticos: los mismos umbrales están en la base
 * (clinica.nivel_critico_biometrico), que publica el evento de aviso.
 */

export const NIVELES = ['muy_bajo', 'bajo', 'en_rango', 'alto', 'muy_alto'] as const;
export type Nivel = (typeof NIVELES)[number];

export type RangoObjetivo = Restricciones['rangosObjetivo'][number];

export interface Evaluacion {
  /** null: el tipo no se evalúa (peso, pasos, composición corporal). */
  nivel: Nivel | null;
  critico: boolean;
  /** Contra qué se evaluó. */
  objetivo: {
    minimo: number | null;
    maximo: number | null;
    /** Para la presión: [sistólica, diastólica]. */
    maximoSecundario?: number | null;
    fuente: 'personal' | 'referencia';
    patologias: string[];
  } | null;
}

export const GLUCEMIA = { muyBajo: 54, minimo: 70, maximo: 180, muyAlto: 250 } as const;
export const PRESION_DOMICILIO = { sistolica: 135, diastolica: 85 } as const;

/** Nivel crítico, o null. Igual que clinica.nivel_critico_biometrico. */
export function nivelCritico(tipo: TipoBiometrico, valor: number, secundario: number | null): 'muy_bajo' | 'muy_alto' | null {
  switch (tipo) {
    case 'glucemia':
      return valor < GLUCEMIA.muyBajo ? 'muy_bajo' : valor > GLUCEMIA.muyAlto ? 'muy_alto' : null;
    case 'presion_arterial':
      return valor >= 180 || (secundario ?? 0) >= 120 ? 'muy_alto' : null;
    case 'saturacion_oxigeno':
      return valor < 90 ? 'muy_bajo' : null;
    case 'temperatura':
      return valor < 35 ? 'muy_bajo' : valor >= 40 ? 'muy_alto' : null;
    case 'frecuencia_cardiaca_reposo':
      return valor < 40 ? 'muy_bajo' : valor > 120 ? 'muy_alto' : null;
    default:
      return null;
  }
}

/** Rango personal vigente para una medida del motor (si no está en conflicto). */
function rangoPersonal(rangos: readonly RangoObjetivo[], medida: string, unidad: string) {
  const rango = rangos.find((r) => r.medida === medida && r.unidad === unidad);
  return rango && !rango.conflicto ? rango : undefined;
}

export function evaluar(
  tipo: TipoBiometrico,
  valor: number,
  secundario: number | null,
  rangos: readonly RangoObjetivo[] = [],
): Evaluacion {
  const critico = nivelCritico(tipo, valor, secundario);
  const resultado = (nivel: Nivel, objetivo: Evaluacion['objetivo']): Evaluacion => ({
    nivel,
    critico: nivel === 'muy_bajo' || nivel === 'muy_alto',
    objetivo,
  });

  switch (tipo) {
    case 'glucemia': {
      const personal = rangoPersonal(rangos, 'glucemia', 'mg/dL');
      const minimo = personal?.minimo ?? GLUCEMIA.minimo;
      const maximo = personal?.maximo ?? GLUCEMIA.maximo;
      const objetivo = {
        minimo,
        maximo,
        fuente: personal && (personal.minimo !== null || personal.maximo !== null) ? ('personal' as const) : ('referencia' as const),
        patologias: personal?.patologias ?? [],
      };
      if (critico) return resultado(critico, objetivo);
      if (valor < minimo) return resultado('bajo', objetivo);
      if (valor > maximo) return resultado('alto', objetivo);
      return resultado('en_rango', objetivo);
    }

    case 'presion_arterial': {
      const sistolica = rangoPersonal(rangos, 'presion_sistolica', 'mmHg');
      const diastolica = rangoPersonal(rangos, 'presion_diastolica', 'mmHg');
      const maxSistolica = sistolica?.maximo ?? PRESION_DOMICILIO.sistolica;
      const maxDiastolica = diastolica?.maximo ?? PRESION_DOMICILIO.diastolica;
      const objetivo = {
        minimo: null,
        maximo: maxSistolica,
        maximoSecundario: maxDiastolica,
        fuente: sistolica?.maximo != null || diastolica?.maximo != null ? ('personal' as const) : ('referencia' as const),
        patologias: [...new Set([...(sistolica?.patologias ?? []), ...(diastolica?.patologias ?? [])])].sort(),
      };
      if (critico) return resultado(critico, objetivo);
      if (valor >= maxSistolica || (secundario ?? 0) >= maxDiastolica) return resultado('alto', objetivo);
      if (valor < 90 || (secundario ?? Infinity) < 60) return resultado('bajo', objetivo);
      return resultado('en_rango', objetivo);
    }

    case 'saturacion_oxigeno': {
      const objetivo = { minimo: 95, maximo: 100, fuente: 'referencia' as const, patologias: [] };
      if (critico) return resultado(critico, objetivo);
      return resultado(valor < 95 ? 'bajo' : 'en_rango', objetivo);
    }

    case 'temperatura': {
      const objetivo = { minimo: 35, maximo: 37.4, fuente: 'referencia' as const, patologias: [] };
      if (critico) return resultado(critico, objetivo);
      return resultado(valor >= 37.5 ? 'alto' : 'en_rango', objetivo);
    }

    case 'frecuencia_cardiaca_reposo': {
      const objetivo = { minimo: 50, maximo: 100, fuente: 'referencia' as const, patologias: [] };
      if (critico) return resultado(critico, objetivo);
      if (valor < 50) return resultado('bajo', objetivo);
      if (valor > 100) return resultado('alto', objetivo);
      return resultado('en_rango', objetivo);
    }

    default:
      return { nivel: null, critico: false, objetivo: null };
  }
}

/**
 * Indicador de gestión de la glucosa (GMI, %): estima la HbA1c a partir del
 * promedio de un monitor continuo (Bergenstal y col., 2018). No reemplaza a
 * la HbA1c de laboratorio.
 */
export function indicadorGestionGlucosa(promedioMgDl: number): number {
  return Math.round((3.31 + 0.02392 * promedioMgDl) * 10) / 10;
}

/** Datos mínimos para informar el GMI: 14 días de monitor continuo con datos en al menos el 70 % de ellos. */
export const GMI_DIAS_MINIMOS = 14;
export const GMI_COBERTURA_MINIMA = 0.7;
