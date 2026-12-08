import { z } from 'zod';
import {
  calcularSellos,
  type Diccionario,
  leerIngredientes,
  normalizar,
  redondearNutrientes,
} from './analizador-etiquetas.js';
import { CAMPOS_TABLA, type LecturaEtiqueta } from './instrucciones-ia.js';
import {
  ALERGENOS,
  esquemaNutrientes,
  type Nutriente,
  SELLOS,
  type Sello,
  UNIDAD_NUTRIENTE,
  type ValoresNutrientes,
} from './nutrientes.js';

/**
 * Ficha de un alimento envasado: lo que dice el rótulo. Es lo que se guarda
 * en nutricion.productos, lo que se propone a la base comunitaria y lo que
 * recibe el analizador. Nutrientes cada 100 g (o 100 ml si es líquido).
 */
export interface Ficha {
  nombre: string | null;
  marca: string | null;
  esLiquido: boolean;
  porcionCantidad: number | null;
  porcionDescripcion: string | null;
  ingredientes: string | null;
  alergenos: string[];
  trazas: string[];
  sinTacc: boolean;
  sellos: Sello[];
  nutrientes: ValoresNutrientes;
}

/** Lo que se observó de una ficha (una foto puede mostrar solo una cara del envase). */
export type FichaParcial = Partial<Ficha>;

const sinRepetir = <T>(lista: T[]) => [...new Set(lista)];
const textoOpcional = (maximo: number) => z.string().trim().min(1).max(maximo).nullable().default(null);

/** Ficha cargada a mano (análisis sin foto o propuesta a la base comunitaria). */
export const esquemaFicha = z
  .object({
    nombre: z.string().trim().min(1, 'obligatorio').max(200),
    marca: textoOpcional(120),
    esLiquido: z.boolean().default(false),
    porcionCantidad: z.number().positive().max(5000).nullable().default(null),
    porcionDescripcion: textoOpcional(120),
    ingredientes: textoOpcional(4000),
    alergenos: z.array(z.enum(ALERGENOS)).max(ALERGENOS.length).default([]).transform(sinRepetir),
    trazas: z.array(z.enum(ALERGENOS)).max(ALERGENOS.length).default([]).transform(sinRepetir),
    sinTacc: z.boolean().default(false),
    sellos: z.array(z.enum(SELLOS)).max(SELLOS.length).default([]).transform(sinRepetir),
    nutrientes: esquemaNutrientes.default({}),
  })
  .strict();

// -----------------------------------------------------------------------------
// Conversión desde la lectura de la IA
// -----------------------------------------------------------------------------

export interface FichaLeida {
  ficha: Ficha;
  /** Solo los campos que se vieron en la foto. */
  observado: FichaParcial;
  gtin: string | null;
  /** La tabla venía por porción y no se pudo pasar a 100 g/ml (falta la porción). */
  tablaSinBase: boolean;
}

export function fichaDesdeLectura(lectura: LecturaEtiqueta): FichaLeida {
  const esLiquido = lectura.es_liquido ?? lectura.porcion?.unidad === 'ml';
  let nutrientes: ValoresNutrientes = {};
  let tablaSinBase = false;
  if (lectura.tabla) {
    const factor = lectura.tabla.base === '100' ? 1 : lectura.porcion ? 100 / lectura.porcion.cantidad : null;
    if (factor === null) {
      tablaSinBase = true;
    } else {
      for (const [campo, nutriente] of Object.entries(CAMPOS_TABLA) as [keyof typeof CAMPOS_TABLA, Nutriente][]) {
        const valor = lectura.tabla.valores[campo];
        if (valor !== null) nutrientes[nutriente] = Math.min(valor * factor, 100_000);
      }
      nutrientes = redondearNutrientes(nutrientes);
    }
  }

  const ficha: Ficha = {
    nombre: lectura.nombre,
    marca: lectura.marca,
    esLiquido,
    porcionCantidad: lectura.porcion?.cantidad ?? null,
    porcionDescripcion: lectura.porcion?.descripcion ?? null,
    ingredientes: lectura.ingredientes,
    alergenos: lectura.alergenos,
    trazas: lectura.trazas,
    sinTacc: lectura.sin_tacc,
    sellos: lectura.sellos,
    nutrientes,
  };

  const observado: FichaParcial = {};
  if (lectura.nombre) observado.nombre = lectura.nombre;
  if (lectura.marca) observado.marca = lectura.marca;
  if (lectura.es_liquido !== null) observado.esLiquido = lectura.es_liquido;
  if (lectura.porcion) {
    observado.porcionCantidad = lectura.porcion.cantidad;
    observado.porcionDescripcion = lectura.porcion.descripcion;
  }
  if (lectura.ingredientes) {
    // Las declaraciones de alérgenos y trazas van junto a la lista.
    observado.ingredientes = lectura.ingredientes;
    observado.alergenos = lectura.alergenos;
    observado.trazas = lectura.trazas;
  }
  if (lectura.sin_tacc) observado.sinTacc = true;
  if (lectura.sellos.length > 0) observado.sellos = lectura.sellos;
  if (Object.keys(nutrientes).length > 0) observado.nutrientes = nutrientes;

  return { ficha, observado, gtin: lectura.gtin, tablaSinBase };
}

// -----------------------------------------------------------------------------
// Coherencia (moderación automática de lo que entra a la base)
// -----------------------------------------------------------------------------

export interface ObservacionFicha {
  codigo:
    | 'energia_incoherente'
    | 'azucares_superan_carbohidratos'
    | 'agregados_superan_azucares'
    | 'grasas_parciales_superan_totales'
    | 'macronutrientes_superan_100'
    | 'sellos_no_coinciden'
    | 'sin_tabla_nutricional'
    | 'sin_ingredientes';
  /** Una observación grave impide que la ficha entre a la base sin revisión. */
  grave: boolean;
}

/** Tolerancia de la energía declarada frente a la calculada (redondeos, polioles, ácidos orgánicos). */
const TOLERANCIA_ENERGIA = 0.25;

export function revisarCoherencia(ficha: FichaParcial, diccionario: Diccionario): ObservacionFicha[] {
  const observaciones: ObservacionFicha[] = [];
  const n = ficha.nutrientes ?? {};
  const excede = (a: number | undefined, b: number | undefined, margen = 0.5) =>
    a !== undefined && b !== undefined && a > b + margen;

  const { energia, carbohidratos, proteinas, grasas_totales: grasas, fibra } = n;
  if (energia !== undefined && carbohidratos !== undefined && proteinas !== undefined && grasas !== undefined) {
    const calculada = 4 * carbohidratos + 4 * proteinas + 9 * grasas + 2 * (fibra ?? 0);
    const mayor = Math.max(energia, calculada);
    if (mayor > 20 && Math.abs(energia - calculada) / mayor > TOLERANCIA_ENERGIA) {
      observaciones.push({ codigo: 'energia_incoherente', grave: true });
    }
  }
  if (excede(n.azucares, n.carbohidratos)) observaciones.push({ codigo: 'azucares_superan_carbohidratos', grave: true });
  if (excede(n.azucares_agregados, n.azucares)) observaciones.push({ codigo: 'agregados_superan_azucares', grave: true });
  if (excede((n.grasas_saturadas ?? 0) + (n.grasas_trans ?? 0), grasas)) {
    observaciones.push({ codigo: 'grasas_parciales_superan_totales', grave: true });
  }
  const macros = (carbohidratos ?? 0) + (proteinas ?? 0) + (grasas ?? 0) + (fibra ?? 0);
  if (macros > (ficha.esLiquido ? 110 : 102)) observaciones.push({ codigo: 'macronutrientes_superan_100', grave: true });

  if (Object.keys(n).length === 0) observaciones.push({ codigo: 'sin_tabla_nutricional', grave: false });
  if (!ficha.ingredientes) observaciones.push({ codigo: 'sin_ingredientes', grave: false });

  if (ficha.ingredientes && ficha.sellos && ficha.sellos.length > 0 && Object.keys(n).length > 0) {
    const lectura = leerIngredientes(ficha.ingredientes, diccionario);
    const { sellos, faltan } = calcularSellos({
      nutrientes: n,
      esLiquido: ficha.esLiquido ?? false,
      porcion: ficha.porcionCantidad ?? null,
      agregados: lectura.agregados,
      edulcorantes: lectura.edulcorantes.length > 0,
      cafeina: lectura.cafeina.length > 0,
    });
    const declarados = new Set(ficha.sellos);
    const iguales = faltan.length > 0 || (sellos.length === declarados.size && sellos.every((s) => declarados.has(s)));
    if (!iguales) observaciones.push({ codigo: 'sellos_no_coinciden', grave: false });
  }
  return observaciones;
}

// -----------------------------------------------------------------------------
// Comparación (confirmar una ficha o detectar qué cambió)
// -----------------------------------------------------------------------------

export const CAMPOS_FICHA = [
  'nombre',
  'marca',
  'esLiquido',
  'porcion',
  'ingredientes',
  'alergenos',
  'trazas',
  'sinTacc',
  'sellos',
] as const;

/** Tolerancia absoluta por unidad (los rótulos redondean) y relativa del 5 %. */
const TOLERANCIA_UNIDAD: Record<string, number> = { kcal: 5, g: 0.5, mg: 10 };
const TOLERANCIA_RELATIVA = 0.05;
/** Proporción mínima de palabras en común para considerar iguales dos listas de ingredientes. */
const SIMILITUD_INGREDIENTES = 0.85;

export function valoresIguales(nutriente: Nutriente, a: number, b: number): boolean {
  const tolerancia = Math.max(TOLERANCIA_UNIDAD[UNIDAD_NUTRIENTE[nutriente]] ?? 0.5, TOLERANCIA_RELATIVA * Math.max(a, b));
  return Math.abs(a - b) <= tolerancia;
}

function similitudTextos(a: string, b: string): number {
  const palabrasA = new Set(normalizar(a).split(' ').filter(Boolean));
  const palabrasB = new Set(normalizar(b).split(' ').filter(Boolean));
  if (palabrasA.size === 0 && palabrasB.size === 0) return 1;
  const comunes = [...palabrasA].filter((p) => palabrasB.has(p)).length;
  return comunes / (palabrasA.size + palabrasB.size - comunes);
}

const mismoConjunto = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * Campos de `observado` que no coinciden con `actual`. Solo se comparan los
 * campos observados; los nutrientes, uno por uno (`nutrientes.sodio`). El
 * nombre y la marca se comparan sin acentos ni signos.
 */
export function diferenciasFicha(actual: Ficha, observado: FichaParcial): string[] {
  const diferencias: string[] = [];
  const texto = (a: string | null, b: string | null) => normalizar(a ?? '') === normalizar(b ?? '');

  if (observado.nombre !== undefined && !texto(actual.nombre, observado.nombre)) diferencias.push('nombre');
  if (observado.marca !== undefined && !texto(actual.marca, observado.marca)) diferencias.push('marca');
  if (observado.esLiquido !== undefined && observado.esLiquido !== actual.esLiquido) diferencias.push('esLiquido');
  if (observado.porcionCantidad !== undefined) {
    const [a, b] = [actual.porcionCantidad, observado.porcionCantidad];
    if (!(a === b || (a !== null && b !== null && Math.abs(a - b) <= 1))) diferencias.push('porcion');
  }
  if (observado.ingredientes !== undefined) {
    const [a, b] = [actual.ingredientes, observado.ingredientes];
    if (!(a === b || (a !== null && b !== null && similitudTextos(a, b) >= SIMILITUD_INGREDIENTES))) {
      diferencias.push('ingredientes');
    }
  }
  if (observado.alergenos !== undefined && !mismoConjunto(actual.alergenos, observado.alergenos)) diferencias.push('alergenos');
  if (observado.trazas !== undefined && !mismoConjunto(actual.trazas, observado.trazas)) diferencias.push('trazas');
  if (observado.sinTacc !== undefined && observado.sinTacc !== actual.sinTacc) diferencias.push('sinTacc');
  if (observado.sellos !== undefined && !mismoConjunto(actual.sellos, observado.sellos)) diferencias.push('sellos');
  for (const [nutriente, valor] of Object.entries(observado.nutrientes ?? {}) as [Nutriente, number][]) {
    const previo = actual.nutrientes[nutriente];
    if (previo === undefined || !valoresIguales(nutriente, previo, valor)) diferencias.push(`nutrientes.${nutriente}`);
  }
  return diferencias;
}

/** Ficha resultante de aplicar lo observado sobre la actual. */
export function combinarFicha(actual: Ficha, observado: FichaParcial): Ficha {
  return {
    ...actual,
    ...Object.fromEntries(Object.entries(observado).filter(([, valor]) => valor !== undefined)),
    nutrientes: { ...actual.nutrientes, ...observado.nutrientes },
  };
}

/** Ficha vacía, para combinar lo observado de un producto que no está en la base. */
export const FICHA_VACIA: Ficha = {
  nombre: null,
  marca: null,
  esLiquido: false,
  porcionCantidad: null,
  porcionDescripcion: null,
  ingredientes: null,
  alergenos: [],
  trazas: [],
  sinTacc: false,
  sellos: [],
  nutrientes: {},
};

// -----------------------------------------------------------------------------
// jsonb de las propuestas (claves en snake_case, como las columnas)
// -----------------------------------------------------------------------------

const CLAVES_JSON: Record<keyof Ficha, string> = {
  nombre: 'nombre',
  marca: 'marca',
  esLiquido: 'es_liquido',
  porcionCantidad: 'porcion_cantidad',
  porcionDescripcion: 'porcion_descripcion',
  ingredientes: 'ingredientes',
  alergenos: 'alergenos',
  trazas: 'trazas',
  sinTacc: 'sin_tacc',
  sellos: 'sellos',
  nutrientes: 'nutrientes',
};

export function fichaAJson(ficha: FichaParcial): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(ficha)
      .filter(([, valor]) => valor !== undefined)
      .map(([clave, valor]) => [CLAVES_JSON[clave as keyof Ficha], valor]),
  );
}

export function fichaDesdeJson(json: unknown): FichaParcial {
  const datos = (json ?? {}) as Record<string, unknown>;
  const ficha: Record<string, unknown> = {};
  for (const [clave, columna] of Object.entries(CLAVES_JSON)) {
    if (datos[columna] !== undefined) ficha[clave] = datos[columna];
  }
  return ficha as FichaParcial;
}
