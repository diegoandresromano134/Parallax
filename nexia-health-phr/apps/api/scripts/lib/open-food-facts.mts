/**
 * Conversión de un producto de Open Food Facts a una fila de
 * nutricion.productos (función pura, sin dependencias de la API).
 *
 * - Nutrientes: los campos `*_100g` (OFF los calcula aunque el rótulo informe
 *   por porción). Sodio, potasio y fósforo vienen en gramos: se pasan a mg.
 *   Sin `energy-kcal_100g`, la energía sale de `energy_100g` (kJ / 4,184).
 * - Alérgenos y trazas: de las etiquetas `en:*` de OFF a los códigos del CAA.
 * - "Sin TACC": solo con la etiqueta argentina (`es:sin-tacc`); un "gluten
 *   free" genérico no es el logo de la Ley 26.588.
 * - Sellos: no se importan; el analizador los calcula con la tabla.
 *
 * Los datos de OFF se publican con licencia ODbL: la API muestra la
 * atribución en cada ficha importada (fuente `open_food_facts`).
 */

export interface FilaProductoOff {
  gtin: string;
  nombre: string;
  marca: string | null;
  es_liquido: boolean;
  porcion_cantidad: number | null;
  porcion_descripcion: string | null;
  ingredientes: string | null;
  alergenos: string[];
  trazas: string[];
  sin_tacc: boolean;
  nutrientes: Record<string, number>;
  fuente_id: string;
}

export type ResultadoOff =
  | { fila: FilaProductoOff }
  | { descartado: 'codigo_invalido' | 'fuera_de_argentina' | 'sin_nombre' | 'sin_datos' };

const ALERGENOS_OFF: Record<string, string> = {
  'en:gluten': 'gluten',
  'en:crustaceans': 'crustaceos',
  'en:eggs': 'huevo',
  'en:fish': 'pescado',
  'en:peanuts': 'mani',
  'en:soybeans': 'soja',
  'en:milk': 'leche',
  'en:nuts': 'frutos_secos',
  'en:sulphur-dioxide-and-sulphites': 'sulfitos',
};

const ETIQUETAS_SIN_TACC = new Set(['es:sin-tacc', 'en:sin-tacc', 'es:sin-t-a-c-c']);

/** Campo de OFF -> [nutriente, factor] (g -> mg para minerales). */
const NUTRIENTES_OFF: Record<string, [string, number]> = {
  'energy-kcal_100g': ['energia', 1],
  carbohydrates_100g: ['carbohidratos', 1],
  sugars_100g: ['azucares', 1],
  'added-sugars_100g': ['azucares_agregados', 1],
  proteins_100g: ['proteinas', 1],
  fat_100g: ['grasas_totales', 1],
  'saturated-fat_100g': ['grasas_saturadas', 1],
  'trans-fat_100g': ['grasas_trans', 1],
  fiber_100g: ['fibra', 1],
  sodium_100g: ['sodio', 1000],
  potassium_100g: ['potasio', 1000],
  phosphorus_100g: ['fosforo', 1000],
};

const MG = new Set(['sodio', 'potasio', 'fosforo', 'energia']);

export function gtinValido(codigo: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(codigo)) return false;
  const suma = [...codigo.padStart(14, '0')].reduce((total, digito, i) => total + Number(digito) * (i % 2 === 0 ? 3 : 1), 0);
  return suma % 10 === 0;
}

const texto = (valor: unknown, maximo: number): string | null => {
  if (typeof valor !== 'string') return null;
  const limpio = valor.replace(/\s+/g, ' ').trim();
  return limpio ? limpio.slice(0, maximo) : null;
};

const numero = (valor: unknown): number | null => {
  const n = typeof valor === 'string' ? Number(valor.replace(',', '.')) : valor;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};

const etiquetas = (valor: unknown): string[] => (Array.isArray(valor) ? valor.filter((v) => typeof v === 'string') : []);

export function convertirProductoOff(producto: Record<string, unknown>, soloArgentina = true): ResultadoOff {
  const gtin = typeof producto.code === 'string' ? producto.code.trim() : '';
  if (!gtinValido(gtin)) return { descartado: 'codigo_invalido' };
  if (soloArgentina && !etiquetas(producto.countries_tags).includes('en:argentina')) {
    return { descartado: 'fuera_de_argentina' };
  }
  const nombre = texto(producto.product_name_es, 200) ?? texto(producto.product_name, 200);
  if (!nombre) return { descartado: 'sin_nombre' };

  const nutrientes: Record<string, number> = {};
  const nutriments = (producto.nutriments ?? {}) as Record<string, unknown>;
  for (const [campo, [nutriente, factor]] of Object.entries(NUTRIENTES_OFF)) {
    const valor = numero(nutriments[campo]);
    if (valor !== null) nutrientes[nutriente] = valor * factor;
  }
  if (nutrientes.energia === undefined) {
    const kj = numero(nutriments.energy_100g);
    if (kj !== null) nutrientes.energia = kj / 4.184;
  }
  for (const [clave, valor] of Object.entries(nutrientes)) {
    const acotado = Math.min(valor, 100_000);
    nutrientes[clave] = MG.has(clave) ? Math.round(acotado) : Math.round(acotado * 10) / 10;
  }

  const ingredientes = texto(producto.ingredients_text_es, 4000) ?? texto(producto.ingredients_text, 4000);
  if (!ingredientes && Object.keys(nutrientes).length === 0) return { descartado: 'sin_datos' };

  const mapear = (lista: unknown) => [...new Set(etiquetas(lista).flatMap((t) => (ALERGENOS_OFF[t] ? [ALERGENOS_OFF[t]] : [])))].sort();
  const cantidad = typeof producto.quantity === 'string' ? producto.quantity : '';
  const porcion = numero(producto.serving_quantity);

  return {
    fila: {
      gtin,
      nombre,
      marca: texto(typeof producto.brands === 'string' ? producto.brands.split(',')[0] : null, 120),
      es_liquido:
        /\d\s*(ml|cl|l|cc)\b/i.test(cantidad) || etiquetas(producto.categories_tags).includes('en:beverages'),
      porcion_cantidad: porcion !== null && porcion > 0 && porcion <= 5000 ? Math.round(porcion * 100) / 100 : null,
      porcion_descripcion: texto(producto.serving_size, 120),
      ingredientes,
      alergenos: mapear(producto.allergens_tags),
      trazas: mapear(producto.traces_tags),
      sin_tacc: etiquetas(producto.labels_tags).some((t) => ETIQUETAS_SIN_TACC.has(t)),
      nutrientes,
      fuente_id: gtin,
    },
  };
}
