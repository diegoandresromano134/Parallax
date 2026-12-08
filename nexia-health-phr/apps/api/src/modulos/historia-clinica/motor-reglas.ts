import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Motor de reglas determinístico (sin IA).
 *
 * Cada patología del catálogo trae una lista de reglas declarativas
 * (clinica.patologias.reglas), y cada principio activo del vademécum también
 * (vademecum.principios_activos.reglas: alimentos a evitar o vigilar con ese
 * medicamento). El motor toma los toggles ACTIVOS y la medicación VIGENTE del
 * paciente, resuelve los parámetros personales de cada toggle y combina todo
 * en un único conjunto de restricciones, siempre hacia lo más restrictivo:
 *
 * - `evitar_ingrediente`: unión de ingredientes; si alguna patología pide
 *   evitar trazas, se evitan trazas.
 * - `limite_diario`: por nutriente y unidad, el máximo más bajo.
 * - `rango_objetivo`: por medida y unidad, la intersección de los rangos.
 *   Si queda vacía, `conflicto: true` (lo resuelve un profesional).
 * - `vigilar`: nutrientes a señalar aunque no tengan un límite numérico.
 * - `advertencia`: textos fijos para mostrar y para el contexto de la IA; la
 *   misma advertencia (mismo código) se informa una vez, con todos sus orígenes.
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

/** De dónde sale una regla: el toggle de una patología o un medicamento vigente (código de su principio activo). */
export type EntradaMotor = {
  reglas: Regla[];
  /** Parámetros del toggle, con los valores por defecto del esquema ya aplicados ({} para un medicamento). */
  parametros: Record<string, unknown>;
} & ({ patologia: string; medicamento?: never } | { medicamento: string; patologia?: never });

/** Orígenes de cada restricción, para explicarla ("por tu hipertensión", "por la warfarina"). */
interface Origenes {
  patologias: string[];
  medicamentos: string[];
}

export interface Restricciones {
  ingredientesEvitados: ({ ingrediente: string; incluyeTrazas: boolean } & Origenes)[];
  limitesDiarios: ({ nutriente: string; unidad: string; maximo: number } & Origenes)[];
  rangosObjetivo: ({
    medida: string;
    unidad: string;
    minimo: number | null;
    maximo: number | null;
    conflicto: boolean;
  } & Origenes)[];
  nutrientesVigilados: ({ nutriente: string } & Origenes)[];
  advertencias: ({ codigo: string; texto: string } & Origenes)[];
}

/** Acumula orígenes sin repetir; al final se ordenan. */
class ConjuntoOrigenes {
  private readonly patologias = new Set<string>();
  private readonly medicamentos = new Set<string>();

  agregar(entrada: EntradaMotor): this {
    if (entrada.patologia !== undefined) this.patologias.add(entrada.patologia);
    else this.medicamentos.add(entrada.medicamento);
    return this;
  }

  ordenados(): Origenes {
    return { patologias: [...this.patologias].sort(), medicamentos: [...this.medicamentos].sort() };
  }
}

/**
 * Interpreta las reglas guardadas en el catálogo. Una regla mal formada es un
 * error: el motor no la ignora. `origen` solo identifica el error (p. ej.
 * "patología celiaquia").
 */
export function leerReglas(origen: string, reglas: unknown): Regla[] {
  const resultado = esquemaReglas.safeParse(reglas);
  if (!resultado.success) {
    throw new Error(`Reglas inválidas (${origen}): ${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}

export function evaluarReglas(entradas: EntradaMotor[]): Restricciones {
  const ingredientes = new Map<string, { incluyeTrazas: boolean; origenes: ConjuntoOrigenes }>();
  const limites = new Map<string, { nutriente: string; unidad: string; maximo: number; origenes: ConjuntoOrigenes }>();
  const rangos = new Map<
    string,
    { medida: string; unidad: string; minimo: number | null; maximo: number | null; origenes: ConjuntoOrigenes }
  >();
  const vigilados = new Map<string, ConjuntoOrigenes>();
  const advertencias = new Map<string, { texto: string; origenes: ConjuntoOrigenes }>();

  for (const entrada of entradas) {
    const { reglas, parametros } = entrada;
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
          const actual = ingredientes.get(regla.ingrediente) ?? { incluyeTrazas: false, origenes: new ConjuntoOrigenes() };
          actual.incluyeTrazas ||= trazas;
          actual.origenes.agregar(entrada);
          ingredientes.set(regla.ingrediente, actual);
          break;
        }
        case 'limite_diario': {
          const maximo = numero(regla.maximo);
          if (maximo === null) break;
          const clave = `${regla.nutriente}|${regla.unidad}`;
          const actual = limites.get(clave);
          if (!actual) {
            limites.set(clave, {
              nutriente: regla.nutriente,
              unidad: regla.unidad,
              maximo,
              origenes: new ConjuntoOrigenes().agregar(entrada),
            });
          } else {
            actual.maximo = Math.min(actual.maximo, maximo);
            actual.origenes.agregar(entrada);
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
            origenes: new ConjuntoOrigenes(),
          };
          if (minimo !== null) actual.minimo = actual.minimo === null ? minimo : Math.max(actual.minimo, minimo);
          if (maximo !== null) actual.maximo = actual.maximo === null ? maximo : Math.min(actual.maximo, maximo);
          actual.origenes.agregar(entrada);
          rangos.set(clave, actual);
          break;
        }
        case 'vigilar': {
          vigilados.set(regla.nutriente, (vigilados.get(regla.nutriente) ?? new ConjuntoOrigenes()).agregar(entrada));
          break;
        }
        case 'advertencia': {
          const actual = advertencias.get(regla.codigo) ?? { texto: regla.texto, origenes: new ConjuntoOrigenes() };
          actual.origenes.agregar(entrada);
          advertencias.set(regla.codigo, actual);
          break;
        }
      }
    }
  }

  const porClave = <T>(mapa: Map<string, T>) => [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b));

  return {
    ingredientesEvitados: porClave(ingredientes).map(([ingrediente, v]) => ({
      ingrediente,
      incluyeTrazas: v.incluyeTrazas,
      ...v.origenes.ordenados(),
    })),
    limitesDiarios: porClave(limites).map(([, { origenes, ...v }]) => ({ ...v, ...origenes.ordenados() })),
    rangosObjetivo: porClave(rangos).map(([, { origenes, ...v }]) => ({
      ...v,
      conflicto: v.minimo !== null && v.maximo !== null && v.minimo > v.maximo,
      ...origenes.ordenados(),
    })),
    nutrientesVigilados: porClave(vigilados).map(([nutriente, origenes]) => ({ nutriente, ...origenes.ordenados() })),
    advertencias: porClave(advertencias).map(([codigo, v]) => ({ codigo, texto: v.texto, ...v.origenes.ordenados() })),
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
