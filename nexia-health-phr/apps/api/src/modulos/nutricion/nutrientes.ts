import { z } from 'zod';

/**
 * Nutrientes de una ficha (por 100 g, o por 100 ml si es líquido) y de un
 * registro del diario. Mismo vocabulario que nutricion.nutriente_valido()
 * y que las reglas de las patologías (limite_diario, vigilar).
 */
export const UNIDAD_NUTRIENTE = {
  energia: 'kcal',
  carbohidratos: 'g',
  azucares: 'g',
  azucares_agregados: 'g',
  proteinas: 'g',
  grasas_totales: 'g',
  grasas_saturadas: 'g',
  grasas_trans: 'g',
  fibra: 'g',
  sodio: 'mg',
  potasio: 'mg',
  fosforo: 'mg',
} as const;

export type Nutriente = keyof typeof UNIDAD_NUTRIENTE;

/** Para los mensajes. Las reglas pueden vigilar nutrientes sin dato en la ficha (p. ej. vitamina K). */
export const NOMBRE_NUTRIENTE: Record<string, string> = {
  energia: 'calorías',
  carbohidratos: 'carbohidratos',
  azucares: 'azúcares',
  azucares_agregados: 'azúcares agregados',
  proteinas: 'proteínas',
  grasas_totales: 'grasas totales',
  grasas_saturadas: 'grasas saturadas',
  grasas_trans: 'grasas trans',
  fibra: 'fibra',
  sodio: 'sodio',
  potasio: 'potasio',
  fosforo: 'fósforo',
  vitamina_k: 'vitamina K',
};

export const nombreNutriente = (clave: string): string => NOMBRE_NUTRIENTE[clave] ?? clave.replaceAll('_', ' ');

export const NUTRIENTES = Object.keys(UNIDAD_NUTRIENTE) as [Nutriente, ...Nutriente[]];

export const esNutriente = (clave: string): clave is Nutriente => Object.hasOwn(UNIDAD_NUTRIENTE, clave);

export type ValoresNutrientes = Partial<Record<Nutriente, number>>;

/** Rango estimado (foto de un plato) o exacto (min = max, ficha con cantidad). */
export interface Rango {
  min: number;
  max: number;
}

export type RangosNutrientes = Partial<Record<Nutriente, Rango>>;

const cantidad = z.number().min(0).max(100_000);

export const esquemaNutrientes = z.partialRecord(z.enum(NUTRIENTES), cantidad);

export const esquemaRangos = z.partialRecord(
  z.enum(NUTRIENTES),
  z
    .object({ min: cantidad, max: cantidad })
    .strict()
    .refine((r) => r.min <= r.max, 'min no puede superar a max'),
);

/** Convierte entre g y mg; null si las unidades no son comparables. */
export function convertir(valor: number, de: string, a: string): number | null {
  if (de === a) return valor;
  if (de === 'g' && a === 'mg') return valor * 1000;
  if (de === 'mg' && a === 'g') return valor / 1000;
  return null;
}

/** Redondeo para mostrar: 1 decimal (sodio, potasio y fósforo en mg, enteros). */
export function redondear(nutriente: Nutriente, valor: number): number {
  return UNIDAD_NUTRIENTE[nutriente] === 'mg' || nutriente === 'energia'
    ? Math.round(valor)
    : Math.round(valor * 10) / 10;
}

export function escalar(valores: ValoresNutrientes, factor: number): ValoresNutrientes {
  const resultado: ValoresNutrientes = {};
  for (const [clave, valor] of Object.entries(valores) as [Nutriente, number][]) {
    resultado[clave] = redondear(clave, valor * factor);
  }
  return resultado;
}

/** Nutrientes que tienen un sello de advertencia asociado (Ley 27.642). */
export const SELLO_DE_NUTRIENTE: Partial<Record<string, Sello>> = {
  azucares_agregados: 'exceso_azucares',
  azucares: 'exceso_azucares',
  grasas_totales: 'exceso_grasas_totales',
  grasas_saturadas: 'exceso_grasas_saturadas',
  sodio: 'exceso_sodio',
  energia: 'exceso_calorias',
};

export const SELLOS = [
  'exceso_azucares',
  'exceso_grasas_totales',
  'exceso_grasas_saturadas',
  'exceso_sodio',
  'exceso_calorias',
  'contiene_edulcorantes',
  'contiene_cafeina',
] as const;

export type Sello = (typeof SELLOS)[number];

/** Alérgenos de declaración obligatoria en el rótulo (Código Alimentario Argentino). */
export const ALERGENOS = [
  'gluten',
  'crustaceos',
  'huevo',
  'pescado',
  'mani',
  'soja',
  'leche',
  'frutos_secos',
  'sulfitos',
] as const;

export type Alergeno = (typeof ALERGENOS)[number];
