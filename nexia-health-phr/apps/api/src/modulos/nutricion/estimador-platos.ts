import type { Restricciones } from '../historia-clinica/motor-reglas.js';
import { type AlertaNutricional, type Diccionario, normalizar, UMBRAL_APORTE_ALTO } from './analizador-etiquetas.js';
import { type EstimacionPlato, type MejoraReemplazo, NUTRIENTES_PLATO } from './instrucciones-ia.js';
import { convertir, esNutriente, nombreNutriente, type RangosNutrientes, redondear, UNIDAD_NUTRIENTE } from './nutrientes.js';

/**
 * Personalización determinista de la estimación de un plato.
 *
 * La IA estima a partir de la foto sola (sin datos de la persona). Acá se
 * cruzan sus resultados con el motor de reglas:
 * - ingredientes probables de cada alimento contra los que la persona evita
 *   (precaución: una foto no confirma, p. ej., si la milanesa lleva pan rallado);
 * - el total del plato (rango) contra los límites diarios;
 * - los reemplazos: se descartan los que contienen algo a evitar y se ordenan
 *   primero los que mejoran lo que vigilan sus reglas;
 * - siempre, que la estimación es aproximada y no sirve para dosificar insulina.
 */

export interface PlatoPersonalizado {
  veredicto: 'evitar' | 'precaucion' | 'apto';
  alertas: AlertaNutricional[];
  alimentos: {
    nombre: string;
    porcion: string;
    gramos: { min: number; max: number };
    ingredientesProbables: string[];
    nutrientes: RangosNutrientes;
  }[];
  total: RangosNutrientes;
  reemplazos: { enLugarDe: string; sugerencia: string; mejoras: MejoraReemplazo[]; motivo: string; relevante: boolean }[];
  limites: {
    nutriente: string;
    unidad: string;
    maximo: number;
    aporte: { min: number; max: number } | null;
    patologias: string[];
    medicamentos: string[];
  }[];
  confianza: number;
  problemas: string[];
}

/** Qué mejoras de un reemplazo le sirven a cada regla. */
const MEJORA_POR_NUTRIENTE: Record<string, MejoraReemplazo> = {
  azucares: 'menos_azucar',
  azucares_agregados: 'menos_azucar',
  carbohidratos: 'menos_carbohidratos',
  sodio: 'menos_sodio',
  grasas_saturadas: 'menos_grasas_saturadas',
  grasas_trans: 'menos_grasas_saturadas',
  energia: 'menos_calorias',
  fibra: 'mas_fibra',
};
const MEJORA_POR_INGREDIENTE: Record<string, MejoraReemplazo> = {
  gluten: 'sin_gluten',
  lactosa: 'sin_lactosa',
  alcohol: 'sin_alcohol',
};

const PESO = { evitar: 2, precaucion: 1, info: 0 } as const;

/** Ingredientes del motor que aparecen en un texto libre (nombre de un alimento, una sugerencia). */
export function ingredientesEn(texto: string, diccionario: Diccionario): Map<string, Set<string>> {
  const encontrados = new Map<string, Set<string>>();
  for (const { terminos } of diccionario.buscar(normalizar(texto))) {
    for (const termino of terminos) {
      if (termino.categoria !== 'ingrediente' || !termino.ingrediente) continue;
      const lista = encontrados.get(termino.ingrediente) ?? new Set<string>();
      lista.add(termino.termino);
      encontrados.set(termino.ingrediente, lista);
    }
  }
  return encontrados;
}

export function personalizarPlato(
  estimacion: EstimacionPlato,
  diccionario: Diccionario,
  restricciones: Restricciones,
): PlatoPersonalizado {
  const alertas: AlertaNutricional[] = [];

  // --- Total del plato -----------------------------------------------------------
  const total: RangosNutrientes = {};
  for (const nutriente of NUTRIENTES_PLATO) {
    let min = 0;
    let max = 0;
    for (const alimento of estimacion.alimentos) {
      min += alimento.nutrientes[nutriente].min;
      max += alimento.nutrientes[nutriente].max;
    }
    if (estimacion.alimentos.length > 0) {
      total[nutriente] = { min: redondear(nutriente, min), max: redondear(nutriente, max) };
    }
  }

  // --- Ingredientes a evitar -------------------------------------------------------
  for (const evitado of restricciones.ingredientesEvitados) {
    const terminos = new Set<string>();
    const alimentos: string[] = [];
    for (const alimento of estimacion.alimentos) {
      const texto = [alimento.nombre, ...alimento.ingredientes_probables].join(', ');
      const hallados = ingredientesEn(texto, diccionario).get(evitado.ingrediente);
      if (hallados) {
        hallados.forEach((t) => terminos.add(t));
        alimentos.push(alimento.nombre);
      }
    }
    if (alimentos.length > 0) {
      alertas.push({
        nivel: 'precaucion',
        codigo: 'probable_ingrediente_evitado',
        mensaje: `Por la foto, ${alimentos.join(', ')} probablemente tiene ${evitado.ingrediente} (${[...terminos].join(', ')}). Confirmá cómo se preparó.`,
        ingrediente: evitado.ingrediente,
        terminos: [...terminos],
        patologias: evitado.patologias,
        medicamentos: evitado.medicamentos,
      });
    }
  }

  // --- Límites diarios -------------------------------------------------------------
  const limites: PlatoPersonalizado['limites'] = [];
  for (const { nutriente, unidad, maximo, patologias, medicamentos } of restricciones.limitesDiarios) {
    const rango = esNutriente(nutriente) ? total[nutriente] : undefined;
    const min = rango && esNutriente(nutriente) ? convertir(rango.min, UNIDAD_NUTRIENTE[nutriente], unidad) : null;
    const max = rango && esNutriente(nutriente) ? convertir(rango.max, UNIDAD_NUTRIENTE[nutriente], unidad) : null;
    const aporte = min === null || max === null ? null : { min: Math.round(min * 10) / 10, max: Math.round(max * 10) / 10 };
    limites.push({ nutriente, unidad, maximo, aporte, patologias, medicamentos });
    if (!aporte || maximo <= 0) continue;
    const texto = `El plato aporta entre ${aporte.min} y ${aporte.max} ${unidad} de ${nombreNutriente(nutriente)}`;
    if (aporte.min >= maximo) {
      alertas.push({
        nivel: 'evitar',
        codigo: 'supera_limite_diario',
        mensaje: `${texto}: supera tu límite diario de ${maximo} ${unidad}.`,
        nutriente,
        patologias,
        medicamentos,
      });
    } else if (aporte.max >= maximo * UMBRAL_APORTE_ALTO) {
      alertas.push({
        nivel: 'precaucion',
        codigo: 'aporte_alto_limite_diario',
        mensaje: `${texto} (tu límite diario es ${maximo} ${unidad}).`,
        nutriente,
        patologias,
        medicamentos,
      });
    }
  }

  // --- Advertencia fija ----------------------------------------------------------
  const vigilaCarbohidratos = [...restricciones.nutrientesVigilados, ...restricciones.limitesDiarios].filter(
    (r) => r.nutriente === 'carbohidratos',
  );
  alertas.push({
    nivel: vigilaCarbohidratos.length > 0 ? 'precaucion' : 'info',
    codigo: 'estimacion_aproximada',
    mensaje: 'Es una estimación aproximada a partir de una foto: no la uses para calcular dosis de insulina.',
    patologias: [...new Set(vigilaCarbohidratos.flatMap((r) => r.patologias))].sort(),
    medicamentos: [...new Set(vigilaCarbohidratos.flatMap((r) => r.medicamentos))].sort(),
  });

  // --- Reemplazos ------------------------------------------------------------------
  const evitados = new Set(restricciones.ingredientesEvitados.map((e) => e.ingrediente));
  const buscadas = new Set<MejoraReemplazo>();
  for (const { nutriente } of [...restricciones.limitesDiarios, ...restricciones.nutrientesVigilados]) {
    const mejora = MEJORA_POR_NUTRIENTE[nutriente];
    if (mejora) buscadas.add(mejora);
  }
  for (const ingrediente of evitados) {
    const mejora = MEJORA_POR_INGREDIENTE[ingrediente];
    if (mejora) buscadas.add(mejora);
  }
  const reemplazos = estimacion.reemplazos
    .filter((r) => ![...ingredientesEn(r.sugerencia, diccionario).keys()].some((i) => evitados.has(i)))
    .map((r) => {
      const coincidencias = r.mejoras.filter((m) => buscadas.has(m)).length;
      return {
        enLugarDe: r.en_lugar_de,
        sugerencia: r.sugerencia,
        mejoras: r.mejoras,
        motivo: r.motivo,
        relevante: coincidencias > 0,
        coincidencias,
      };
    })
    .sort((a, b) => b.coincidencias - a.coincidencias)
    .map(({ coincidencias: _, ...r }) => r);

  alertas.sort((a, b) => PESO[b.nivel] - PESO[a.nivel]);
  const veredicto = alertas.some((a) => a.nivel === 'evitar')
    ? 'evitar'
    : alertas.some((a) => a.nivel === 'precaucion' && a.codigo !== 'estimacion_aproximada')
      ? 'precaucion'
      : 'apto';

  return {
    veredicto,
    alertas,
    alimentos: estimacion.alimentos.map((a) => ({
      nombre: a.nombre,
      porcion: a.porcion,
      gramos: a.gramos,
      ingredientesProbables: a.ingredientes_probables,
      nutrientes: Object.fromEntries(
        NUTRIENTES_PLATO.map((n) => [n, { min: redondear(n, a.nutrientes[n].min), max: redondear(n, a.nutrientes[n].max) }]),
      ),
    })),
    total,
    reemplazos,
    limites,
    confianza: estimacion.confianza,
    problemas: estimacion.problemas,
  };
}
