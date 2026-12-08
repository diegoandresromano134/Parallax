import { z } from 'zod';
import { ALERGENOS, SELLOS } from './nutrientes.js';

/**
 * Instrucciones fijas y esquemas de salida de las funciones con visión.
 *
 * Al modelo solo viajan la imagen depurada y estas instrucciones: ningún dato
 * de la persona. Lo que el modelo devuelve se valida con Zod (los JSON Schema
 * de salida estructurada no admiten mínimos ni máximos) y después se
 * personaliza con reglas deterministas del lado de Nexia.
 */

const nulo = <T extends Record<string, unknown>>(esquema: T) => ({ anyOf: [esquema, { type: 'null' }] });
const objeto = (propiedades: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(propiedades),
  properties: propiedades,
});

// -----------------------------------------------------------------------------
// Lectura de etiquetas
// -----------------------------------------------------------------------------

/** Valores de la tabla nutricional, como están impresos. */
const VALORES_TABLA = {
  energia_kcal: 'energia',
  carbohidratos_g: 'carbohidratos',
  azucares_g: 'azucares',
  azucares_agregados_g: 'azucares_agregados',
  proteinas_g: 'proteinas',
  grasas_totales_g: 'grasas_totales',
  grasas_saturadas_g: 'grasas_saturadas',
  grasas_trans_g: 'grasas_trans',
  fibra_g: 'fibra',
  sodio_mg: 'sodio',
  potasio_mg: 'potasio',
  fosforo_mg: 'fosforo',
} as const;

export const CAMPOS_TABLA = VALORES_TABLA;

export const PROBLEMAS_IMAGEN = ['borrosa', 'recortada', 'reflejos', 'tabla_incompleta', 'lista_incompleta'] as const;

export const INSTRUCCIONES_ETIQUETA = `Sos un lector de rótulos de alimentos envasados de Argentina. Recibís la foto de un envase (frente, dorso, lista de ingredientes o tabla nutricional) y transcribís lo que está impreso, sin completar ni suponer nada.

Reglas:
- Si la imagen no muestra el rótulo de un alimento, respondé "legible": false y el resto vacío o null.
- Un dato que no se ve o no se puede leer con seguridad va en null (o lista vacía). Nunca lo estimes.
- "ingredientes": la lista de ingredientes completa y textual, con aditivos y códigos INS. Incluí al final, tal como figuran, las frases de alérgenos y de contaminación cruzada ("Contiene...", "Puede contener...", "Elaborado en una planta que procesa...").
- "alergenos": los alérgenos que el rótulo declara presentes ("Contiene: ..."). "trazas": los que declara como posibles ("Puede contener..."). Usá solo los códigos permitidos.
- "sin_tacc": true solo si se ve el logo o la leyenda "Sin TACC".
- "sellos": los octógonos negros de advertencia ("EXCESO EN AZÚCARES", "EXCESO EN SODIO", etc.) y las leyendas precautorias de edulcorantes o cafeína que se vean impresos.
- "tabla": los valores de la tabla nutricional. "base" es "100" si la columna es cada 100 g o 100 ml, o "porcion" si es por porción; si hay ambas, usá la de 100. Energía en kcal (no kJ), sodio, potasio y fósforo en mg, el resto en gramos. "azucares_agregados_g" solo si el rótulo lo informa aparte.
- "porcion": la porción declarada en g o ml (para bebidas, ml) y su descripción casera ("3 galletitas", "1 vaso").
- "gtin": los dígitos impresos bajo el código de barras, solo si se leen completos.
- "es_liquido": true si es una bebida o se mide en ml.
- "confianza": de 0 a 1, qué tan seguro estás de la transcripción completa.
- "problemas": lo que dificultó la lectura.`;

const esquemaJsonTabla = objeto(
  Object.fromEntries(Object.keys(VALORES_TABLA).map((clave) => [clave, nulo({ type: 'number' })])),
);

export const ESQUEMA_LECTURA_ETIQUETA = objeto({
  legible: { type: 'boolean' },
  gtin: nulo({ type: 'string' }),
  nombre: nulo({ type: 'string' }),
  marca: nulo({ type: 'string' }),
  es_liquido: nulo({ type: 'boolean' }),
  porcion: nulo(
    objeto({
      cantidad: { type: 'number' },
      unidad: { type: 'string', enum: ['g', 'ml'] },
      descripcion: nulo({ type: 'string' }),
    }),
  ),
  ingredientes: nulo({ type: 'string' }),
  alergenos: { type: 'array', items: { type: 'string', enum: [...ALERGENOS] } },
  trazas: { type: 'array', items: { type: 'string', enum: [...ALERGENOS] } },
  sin_tacc: { type: 'boolean' },
  sellos: { type: 'array', items: { type: 'string', enum: [...SELLOS] } },
  tabla: nulo(objeto({ base: { type: 'string', enum: ['100', 'porcion'] }, valores: esquemaJsonTabla })),
  confianza: { type: 'number' },
  problemas: { type: 'array', items: { type: 'string', enum: [...PROBLEMAS_IMAGEN] } },
});

const numeroLeido = z.number().min(0).max(100_000).nullable();
const textoLeido = (maximo: number) =>
  z
    .string()
    .nullable()
    .transform((valor) => valor?.trim().slice(0, maximo) || null);

export const esquemaLecturaEtiqueta = z.object({
  legible: z.boolean(),
  gtin: z
    .string()
    .nullable()
    .transform((valor) => valor?.replace(/\D/g, '') || null),
  nombre: textoLeido(200),
  marca: textoLeido(120),
  es_liquido: z.boolean().nullable(),
  porcion: z
    .object({
      cantidad: z.number().positive().max(5000),
      unidad: z.enum(['g', 'ml']),
      descripcion: textoLeido(120),
    })
    .nullable()
    .catch(null),
  ingredientes: textoLeido(4000),
  alergenos: z.array(z.enum(ALERGENOS)).transform((lista) => [...new Set(lista)]),
  trazas: z.array(z.enum(ALERGENOS)).transform((lista) => [...new Set(lista)]),
  sin_tacc: z.boolean(),
  sellos: z.array(z.enum(SELLOS)).transform((lista) => [...new Set(lista)]),
  tabla: z
    .object({
      base: z.enum(['100', 'porcion']),
      valores: z.object(
        Object.fromEntries(Object.keys(VALORES_TABLA).map((clave) => [clave, numeroLeido])) as Record<
          keyof typeof VALORES_TABLA,
          typeof numeroLeido
        >,
      ),
    })
    .nullable(),
  confianza: z.number().min(0).max(1),
  problemas: z.array(z.enum(PROBLEMAS_IMAGEN)).transform((lista) => [...new Set(lista)]),
});

export type LecturaEtiqueta = z.infer<typeof esquemaLecturaEtiqueta>;

// -----------------------------------------------------------------------------
// Estimación de platos
// -----------------------------------------------------------------------------

/** Nutrientes que se estiman en un plato (los que una foto permite aproximar). */
export const NUTRIENTES_PLATO = [
  'energia',
  'carbohidratos',
  'azucares',
  'proteinas',
  'grasas_totales',
  'grasas_saturadas',
  'fibra',
  'sodio',
] as const;

/** Para qué sirve un reemplazo: se ordenan según las reglas de la persona. */
export const MEJORAS_REEMPLAZO = [
  'menos_calorias',
  'menos_azucar',
  'menos_carbohidratos',
  'menos_sodio',
  'menos_grasas_saturadas',
  'mas_fibra',
  'mas_proteinas',
  'sin_gluten',
  'sin_lactosa',
  'sin_alcohol',
] as const;

export type MejoraReemplazo = (typeof MEJORAS_REEMPLAZO)[number];

export const PROBLEMAS_PLATO = ['borrosa', 'oscura', 'porcion_dificil', 'alimentos_tapados', 'varios_platos'] as const;

export const INSTRUCCIONES_PLATO = `Sos un asistente de nutrición que estima, a partir de la foto de un plato de comida, qué alimentos hay y cuánto aportan. Trabajás con comidas habituales en Argentina.

Reglas:
- Si la imagen no muestra comida, respondé "es_comida": false y el resto vacío.
- Por cada alimento visible: nombre común en castellano rioplatense ("milanesa de carne", "puré de papas"), la porción en palabras ("1 milanesa mediana") y un rango de gramos.
- "ingredientes_probables": ingredientes que suele llevar la preparación aunque no se vean (pan rallado, harina de trigo, leche, manteca, queso, azúcar, sal, vino). Usá nombres simples.
- "nutrientes": rangos (min y max) para la porción que se ve: energía en kcal, sodio en mg, el resto en gramos. El rango debe reflejar la incertidumbre real de la foto: más amplio si la porción o la preparación no se distinguen bien.
- "reemplazos": hasta 4 cambios concretos y accesibles en Argentina para que el plato sea más saludable ("en_lugar_de" un alimento del plato, una "sugerencia"), con las mejoras que logran y un motivo breve. No recomiendes suplementos ni medicamentos.
- No hagas diagnósticos ni indicaciones médicas, y no menciones a la persona.
- "confianza": de 0 a 1. "problemas": lo que dificultó la estimación.`;

const RANGO_JSON = objeto({ min: { type: 'number' }, max: { type: 'number' } });

export const ESQUEMA_ESTIMACION_PLATO = objeto({
  es_comida: { type: 'boolean' },
  alimentos: {
    type: 'array',
    items: objeto({
      nombre: { type: 'string' },
      porcion: { type: 'string' },
      gramos: RANGO_JSON,
      ingredientes_probables: { type: 'array', items: { type: 'string' } },
      nutrientes: objeto(Object.fromEntries(NUTRIENTES_PLATO.map((n) => [n, RANGO_JSON]))),
    }),
  },
  reemplazos: {
    type: 'array',
    items: objeto({
      en_lugar_de: { type: 'string' },
      sugerencia: { type: 'string' },
      mejoras: { type: 'array', items: { type: 'string', enum: [...MEJORAS_REEMPLAZO] } },
      motivo: { type: 'string' },
    }),
  },
  confianza: { type: 'number' },
  problemas: { type: 'array', items: { type: 'string', enum: [...PROBLEMAS_PLATO] } },
});

/** Rango leído: se ordena si vino invertido y se limita a valores posibles. */
const rangoLeido = z
  .object({ min: z.number().min(0).max(100_000), max: z.number().min(0).max(100_000) })
  .transform(({ min, max }) => ({ min: Math.min(min, max), max: Math.max(min, max) }));

const textoPlato = (maximo: number) => z.string().trim().min(1).transform((valor) => valor.slice(0, maximo));

export const esquemaEstimacionPlato = z.object({
  es_comida: z.boolean(),
  alimentos: z
    .array(
      z.object({
        nombre: textoPlato(120),
        porcion: textoPlato(120),
        gramos: rangoLeido,
        ingredientes_probables: z.array(z.string().trim().max(80)).transform((lista) => lista.filter(Boolean).slice(0, 15)),
        nutrientes: z.object(
          Object.fromEntries(NUTRIENTES_PLATO.map((n) => [n, rangoLeido])) as Record<
            (typeof NUTRIENTES_PLATO)[number],
            typeof rangoLeido
          >,
        ),
      }),
    )
    .max(20),
  reemplazos: z
    .array(
      z.object({
        en_lugar_de: textoPlato(120),
        sugerencia: textoPlato(200),
        mejoras: z.array(z.enum(MEJORAS_REEMPLAZO)).transform((lista) => [...new Set(lista)]),
        motivo: textoPlato(300),
      }),
    )
    .transform((lista) => lista.slice(0, 6)),
  confianza: z.number().min(0).max(1),
  problemas: z.array(z.enum(PROBLEMAS_PLATO)).transform((lista) => [...new Set(lista)]),
});

export type EstimacionPlato = z.infer<typeof esquemaEstimacionPlato>;
