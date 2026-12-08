import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Motor de reglas determinístico (sin IA).
 *
 * Cada patología del catálogo trae una lista de reglas declarativas
 * (clinica.patologias.reglas). El motor toma los toggles ACTIVOS del paciente,
 * resuelve los parámetros personales de cada uno y combina todo en un único
 * conjunto de restricciones, siempre hacia lo más restrictivo:
 *
 * - `evitar_ingrediente`: unión de ingredientes; si alguna patología pide
 *   evitar trazas, se evitan trazas.
 * - `limite_diario`: por nutriente y unidad, el máximo más bajo.
 * - `rango_objetivo`: por medida y unidad, la intersección de los rangos.
 *   Si queda vacía, `conflicto: true` (lo resuelve un profesional).
 * - `vigilar`: nutrientes a señalar aunque no tengan un límite numérico.
 * - `advertencia`: textos fijos para mostrar y para el contexto de la IA.
 *
 * Toda regla admite `si`: el nombre de un parámetro booleano del toggle que
 * la habilita. Los valores numéricos pueden ser literales o
 * `{"parametro": "<nombre>"}`; si el parámetro no tiene valor, ese límite se
 * omite.
 *
 * Las restricciones dependen de los toggles activos, no del consentimiento
 * para IA: son reglas de seguridad del paciente y se aplican siempre.
 */

const referencia = z.object({ parametro: z.string().min(1) }).strict();
const valor = z.union([z.number(), referencia]);
const condicion = { si: z.string().min(1).optional() };

export const esquemaRegla = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal('evitar_ingrediente'),
      ingrediente: z.string().min(1),
      trazas: z.union([z.boolean(), referencia]).optional(),
      ...condicion,
    })
    .strict(),
  z
    .object({ tipo: z.literal('limite_diario'), nutriente: z.string().min(1), unidad: z.string().min(1), maximo: valor, ...condicion })
    .strict(),
  z
    .object({
      tipo: z.literal('rango_objetivo'),
      medida: z.string().min(1),
      unidad: z.string().min(1),
      minimo: valor.optional(),
      maximo: valor.optional(),
      ...condicion,
    })
    .strict(),
  z.object({ tipo: z.literal('vigilar'), nutriente: z.string().min(1), ...condicion }).strict(),
  z.object({ tipo: z.literal('advertencia'), codigo: z.string().min(1), texto: z.string().min(1), ...condicion }).strict(),
]);

export const esquemaReglas = z.array(esquemaRegla);

export type Regla = z.infer<typeof esquemaRegla>;

export interface EntradaMotor {
  /** Código de la patología. */
  patologia: string;
  reglas: Regla[];
  /** Parámetros del toggle, con los valores por defecto del esquema ya aplicados. */
  parametros: Record<string, unknown>;
}

export interface Restricciones {
  ingredientesEvitados: { ingrediente: string; incluyeTrazas: boolean; patologias: string[] }[];
  limitesDiarios: { nutriente: string; unidad: string; maximo: number; patologias: string[] }[];
  rangosObjetivo: {
    medida: string;
    unidad: string;
    minimo: number | null;
    maximo: number | null;
    conflicto: boolean;
    patologias: string[];
  }[];
  nutrientesVigilados: { nutriente: string; patologias: string[] }[];
  advertencias: { codigo: string; texto: string; patologia: string }[];
}

/** Interpreta las reglas guardadas en el catálogo. Una regla mal formada es un error: el motor no la ignora. */
export function leerReglas(patologia: string, reglas: unknown): Regla[] {
  const resultado = esquemaReglas.safeParse(reglas);
  if (!resultado.success) {
    throw new Error(`Reglas inválidas en la patología ${patologia}: ${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}

export function evaluarReglas(entradas: EntradaMotor[]): Restricciones {
  const ingredientes = new Map<string, { incluyeTrazas: boolean; patologias: Set<string> }>();
  const limites = new Map<string, { nutriente: string; unidad: string; maximo: number; patologias: Set<string> }>();
  const rangos = new Map<
    string,
    { medida: string; unidad: string; minimo: number | null; maximo: number | null; patologias: Set<string> }
  >();
  const vigilados = new Map<string, Set<string>>();
  const advertencias: Restricciones['advertencias'] = [];

  for (const { patologia, reglas, parametros } of entradas) {
    const numero = (v: z.infer<typeof valor> | undefined): number | null => {
      if (v === undefined) return null;
      if (typeof v === 'number') return v;
      const resuelto = parametros[v.parametro];
      return typeof resuelto === 'number' ? resuelto : null;
    };

    for (const regla of reglas) {
      if (regla.si !== undefined && parametros[regla.si] !== true) {
        continue;
      }
      switch (regla.tipo) {
        case 'evitar_ingrediente': {
          const trazas =
            regla.trazas === undefined
              ? false
              : typeof regla.trazas === 'boolean'
                ? regla.trazas
                : parametros[regla.trazas.parametro] === true;
          const actual = ingredientes.get(regla.ingrediente) ?? { incluyeTrazas: false, patologias: new Set<string>() };
          actual.incluyeTrazas ||= trazas;
          actual.patologias.add(patologia);
          ingredientes.set(regla.ingrediente, actual);
          break;
        }
        case 'limite_diario': {
          const maximo = numero(regla.maximo);
          if (maximo === null) break;
          const clave = `${regla.nutriente}|${regla.unidad}`;
          const actual = limites.get(clave);
          if (!actual) {
            limites.set(clave, { nutriente: regla.nutriente, unidad: regla.unidad, maximo, patologias: new Set([patologia]) });
          } else {
            actual.maximo = Math.min(actual.maximo, maximo);
            actual.patologias.add(patologia);
          }
          break;
        }
        case 'rango_objetivo': {
          const minimo = numero(regla.minimo);
          const maximo = numero(regla.maximo);
          if (minimo === null && maximo === null) break;
          const clave = `${regla.medida}|${regla.unidad}`;
          const actual = rangos.get(clave) ?? {
            medida: regla.medida,
            unidad: regla.unidad,
            minimo: null,
            maximo: null,
            patologias: new Set<string>(),
          };
          if (minimo !== null) actual.minimo = actual.minimo === null ? minimo : Math.max(actual.minimo, minimo);
          if (maximo !== null) actual.maximo = actual.maximo === null ? maximo : Math.min(actual.maximo, maximo);
          actual.patologias.add(patologia);
          rangos.set(clave, actual);
          break;
        }
        case 'vigilar': {
          const actual = vigilados.get(regla.nutriente) ?? new Set<string>();
          actual.add(patologia);
          vigilados.set(regla.nutriente, actual);
          break;
        }
        case 'advertencia':
          advertencias.push({ codigo: regla.codigo, texto: regla.texto, patologia });
          break;
      }
    }
  }

  const ordenadas = (patologias: Set<string>) => [...patologias].sort();
  const porClave = <T>(mapa: Map<string, T>) => [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b));

  return {
    ingredientesEvitados: porClave(ingredientes).map(([ingrediente, v]) => ({
      ingrediente,
      incluyeTrazas: v.incluyeTrazas,
      patologias: ordenadas(v.patologias),
    })),
    limitesDiarios: porClave(limites).map(([, v]) => ({ ...v, patologias: ordenadas(v.patologias) })),
    rangosObjetivo: porClave(rangos).map(([, v]) => ({
      ...v,
      conflicto: v.minimo !== null && v.maximo !== null && v.minimo > v.maximo,
      patologias: ordenadas(v.patologias),
    })),
    nutrientesVigilados: porClave(vigilados).map(([nutriente, patologias]) => ({ nutriente, patologias: ordenadas(patologias) })),
    advertencias: advertencias.sort((a, b) => `${a.patologia}|${a.codigo}`.localeCompare(`${b.patologia}|${b.codigo}`)),
  };
}

/**
 * Huella del resultado (SHA-256 hex). Los clientes la usan para saber si sus
 * reglas en caché siguen vigentes (también va como ETag). El resultado se
 * construye siempre con el mismo orden de claves, así que JSON.stringify es
 * determinístico.
 */
export function huella(contenido: unknown): string {
  return createHash('sha256').update(JSON.stringify(contenido)).digest('hex');
}
