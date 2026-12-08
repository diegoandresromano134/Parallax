import type { Restricciones } from '../historia-clinica/motor-reglas.js';
import {
  convertir,
  escalar,
  esNutriente,
  type Nutriente,
  nombreNutriente,
  redondear,
  SELLO_DE_NUTRIENTE,
  SELLOS,
  type Sello,
  UNIDAD_NUTRIENTE,
  type ValoresNutrientes,
} from './nutrientes.js';

/**
 * Analizador de etiquetas determinístico (sin IA y sin créditos).
 *
 * Recibe una ficha (la de la base, o la que se leyó de una foto) y las
 * restricciones del motor de reglas de la persona, y responde:
 *
 * - Ingredientes a evitar presentes en la lista o declarados como alérgenos,
 *   y los que aparecen solo como trazas ("puede contener...", "elaborado en
 *   una planta que procesa..."). Las trazas cuentan solo si la regla lo pide
 *   (p. ej. celiaquía). Para el gluten con trazas, sin el logo "Sin TACC"
 *   (Ley 26.588) el producto queda en precaución.
 * - Azúcares agregados, señalando los "ocultos" (dextrosa, jarabe de maíz de
 *   alta fructosa, maltodextrina...), edulcorantes y cafeína.
 * - Los sellos de advertencia que corresponden por la Ley 27.642 (Decreto
 *   151/2022, Tabla 1, segunda etapa), para comparar con los del envase.
 * - Lo que aporta una porción frente a los límites diarios de la persona.
 *
 * Las coincidencias son de palabras completas, sin acentos, y gana siempre el
 * término más largo del diccionario ("harina de arroz" sobre "harina", "sin
 * azúcar" sobre "azúcar"). Ante la duda, el resultado es el más prudente.
 */

export type CategoriaTermino =
  | 'ingrediente'
  | 'azucar_agregado'
  | 'edulcorante'
  | 'cafeina'
  | 'sodio_agregado'
  | 'grasa_agregada'
  | 'neutro';

export interface TerminoDiccionario {
  termino: string;
  categoria: CategoriaTermino;
  /** Código del ingrediente del motor de reglas (solo en la categoría `ingrediente`). */
  ingrediente: string | null;
  /** Azúcar agregado con un nombre que no dice "azúcar". */
  oculto: boolean;
}

// -----------------------------------------------------------------------------
// Normalización y diccionario
// -----------------------------------------------------------------------------

/** Igual que vademecum.normalizar() en la base: sin acentos, minúsculas, solo letras y números. */
export function normalizar(texto: string): string {
  return sinAcentos(texto)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sinAcentos(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Códigos de aditivos: "INS955", "INS-955", "E955" y "E 955" se leen como "ins 955". */
function normalizarCodigos(texto: string): string {
  return texto.replace(/\b(?:ins|e) ?(\d{3,4}[a-z]?)\b/g, 'ins $1');
}

export class Diccionario {
  private readonly porClave = new Map<string, TerminoDiccionario[]>();
  private readonly palabrasMaximas: number;

  constructor(terminos: readonly TerminoDiccionario[]) {
    let maximo = 1;
    for (const termino of terminos) {
      const clave = normalizarCodigos(normalizar(termino.termino));
      if (!clave) continue;
      const lista = this.porClave.get(clave) ?? [];
      lista.push(termino);
      this.porClave.set(clave, lista);
      maximo = Math.max(maximo, clave.split(' ').length);
    }
    this.palabrasMaximas = maximo;
  }

  get tamano(): number {
    return this.porClave.size;
  }

  /** Coincidencias de un texto ya normalizado, de izquierda a derecha y prefiriendo la más larga. */
  buscar(textoNormalizado: string): { clave: string; terminos: TerminoDiccionario[] }[] {
    const palabras = textoNormalizado.split(' ').filter(Boolean);
    const coincidencias: { clave: string; terminos: TerminoDiccionario[] }[] = [];
    let i = 0;
    while (i < palabras.length) {
      let avance = 1;
      for (let largo = Math.min(this.palabrasMaximas, palabras.length - i); largo >= 1; largo -= 1) {
        const clave = palabras.slice(i, i + largo).join(' ');
        const terminos = this.porClave.get(clave);
        if (terminos) {
          coincidencias.push({ clave, terminos });
          avance = largo;
          break;
        }
      }
      i += avance;
    }
    return coincidencias;
  }
}

// -----------------------------------------------------------------------------
// Lectura de la lista de ingredientes
// -----------------------------------------------------------------------------

/** Frases que abren una declaración de trazas o de contaminación cruzada. */
const DISPARADOR_TRAZAS = new RegExp(
  [
    'pued(?:e|en)\\s+contener',
    'podria(?:n)?\\s+contener',
    'contiene\\s+trazas',
    'trazas',
    '(?:elaborad|producid|fabricad|envasad)[oa]s?\\s+en\\s+(?:una\\s+|la\\s+misma\\s+|el\\s+mismo\\s+)?' +
      '(?:planta|lineas?|establecimiento|equipos?|instalaciones)',
    '(?:planta|linea|establecimiento)\\s+que\\s+(?:tambien\\s+)?(?:procesa|elabora|utiliza)',
  ]
    .map((patron) => `\\b${patron}\\b`)
    .join('|'),
  'g',
);

export interface LecturaIngredientes {
  /** Ingredientes del motor de reglas presentes, con los términos que los delatan. */
  contiene: Map<string, Set<string>>;
  /** Ingredientes que aparecen solo como posibles trazas. */
  trazas: Map<string, Set<string>>;
  azucares: { termino: string; oculto: boolean }[];
  edulcorantes: string[];
  cafeina: string[];
  agregados: { azucares: boolean; grasas: boolean; sodio: boolean };
  /** La lista dice "Sin TACC". */
  declaraSinTacc: boolean;
}

/**
 * Separa la lista de ingredientes de las declaraciones de trazas. Una
 * declaración termina con el punto que cierra la oración o, si empezó dentro
 * de un paréntesis, con ese paréntesis: "azúcar (puede contener trazas de
 * soja), harina de trigo" deja la harina de trigo como ingrediente.
 */
export function segmentar(texto: string): { ingredientes: string[]; trazas: string[] } {
  const base = sinAcentos(texto).replace(/\s+/g, ' ');
  const ingredientes: string[] = [];
  const trazas: string[] = [];
  let desde = 0;
  while (desde < base.length) {
    DISPARADOR_TRAZAS.lastIndex = desde;
    const coincidencia = DISPARADOR_TRAZAS.exec(base);
    if (!coincidencia) {
      ingredientes.push(base.slice(desde));
      break;
    }
    ingredientes.push(base.slice(desde, coincidencia.index));
    const fin = finDeDeclaracion(base, coincidencia.index);
    trazas.push(base.slice(coincidencia.index, fin));
    desde = fin;
  }
  const preparar = (partes: string[]) => partes.map((parte) => normalizarCodigos(normalizar(parte))).filter(Boolean);
  return { ingredientes: preparar(ingredientes), trazas: preparar(trazas) };
}

function finDeDeclaracion(texto: string, inicio: number): number {
  const esDigito = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
  let profundidad = 0;
  for (let j = inicio; j < texto.length; j += 1) {
    const c = texto[j];
    if (c === '(' || c === '[') profundidad += 1;
    else if (c === ')' || c === ']') {
      if (profundidad === 0) return j;
      profundidad -= 1;
    } else if (c === '.' && profundidad === 0 && !(esDigito(texto[j - 1]) && esDigito(texto[j + 1]))) {
      return j + 1;
    }
  }
  return texto.length;
}

export function leerIngredientes(texto: string, diccionario: Diccionario): LecturaIngredientes {
  const lectura: LecturaIngredientes = {
    contiene: new Map(),
    trazas: new Map(),
    azucares: [],
    edulcorantes: [],
    cafeina: [],
    agregados: { azucares: false, grasas: false, sodio: false },
    declaraSinTacc: false,
  };
  const agregar = (mapa: Map<string, Set<string>>, ingrediente: string, termino: string) => {
    const terminos = mapa.get(ingrediente) ?? new Set<string>();
    terminos.add(termino);
    mapa.set(ingrediente, terminos);
  };
  const sinRepetir = (lista: string[], valor: string) => {
    if (!lista.includes(valor)) lista.push(valor);
  };

  const { ingredientes, trazas } = segmentar(texto);
  for (const parte of ingredientes) {
    for (const { clave, terminos } of diccionario.buscar(parte)) {
      for (const termino of terminos) {
        switch (termino.categoria) {
          case 'ingrediente':
            agregar(lectura.contiene, termino.ingrediente!, termino.termino);
            break;
          case 'azucar_agregado':
            lectura.agregados.azucares = true;
            if (!lectura.azucares.some((a) => a.termino === termino.termino)) {
              lectura.azucares.push({ termino: termino.termino, oculto: termino.oculto });
            }
            break;
          case 'edulcorante':
            sinRepetir(lectura.edulcorantes, termino.termino);
            break;
          case 'cafeina':
            sinRepetir(lectura.cafeina, termino.termino);
            break;
          case 'sodio_agregado':
            lectura.agregados.sodio = true;
            break;
          case 'grasa_agregada':
            lectura.agregados.grasas = true;
            break;
          case 'neutro':
            if (clave === 'sin tacc') lectura.declaraSinTacc = true;
            break;
        }
      }
    }
  }
  for (const parte of trazas) {
    for (const { terminos } of diccionario.buscar(parte)) {
      for (const termino of terminos) {
        if (termino.categoria === 'ingrediente') agregar(lectura.trazas, termino.ingrediente!, termino.termino);
      }
    }
  }
  return lectura;
}

// -----------------------------------------------------------------------------
// Sellos de advertencia (Ley 27.642, Decreto 151/2022, Tabla 1, segunda etapa;
// criterios del manual de aplicación de ANMAT, Disposición 11362/2024)
// -----------------------------------------------------------------------------

export const UMBRALES_SELLOS = {
  /** Fracción de la energía que aportan los azúcares añadidos (4 kcal/g). */
  azucaresEnergia: 0.1,
  /** Fracción de la energía que aportan las grasas totales (9 kcal/g). */
  grasasTotalesEnergia: 0.3,
  /** Fracción de la energía que aportan las grasas saturadas (9 kcal/g). */
  grasasSaturadasEnergia: 0.1,
  /** mg de sodio por kcal. */
  sodioPorKcal: 1,
  /** mg de sodio cada 100 g o 100 ml, cualquiera sea la energía. */
  sodioPor100: 300,
  /** mg de sodio cada 100 ml en bebidas sin aporte energético. */
  sodioBebidaSinEnergia: 40,
  /** Una bebida no tiene aporte energético con hasta 4 kcal por porción. */
  bebidaSinEnergiaKcalPorcion: 4,
  /** En esas bebidas, hasta 0,5 g de azúcares añadidos por porción se toman como cero. */
  bebidaSinEnergiaAzucaresPorcion: 0.5,
  /** kcal cada 100 g (alimentos) o 100 ml (bebidas). */
  caloriasAlimento: 275,
  caloriasBebida: 25,
} as const;

export interface EntradaSellos {
  nutrientes: ValoresNutrientes;
  esLiquido: boolean;
  /** Porción declarada en g o ml (null si no se conoce: se toman 100). */
  porcion?: number | null;
  /** Qué se agregó en la elaboración; null si no hay lista de ingredientes. */
  agregados: { azucares: boolean; grasas: boolean; sodio: boolean } | null;
  edulcorantes: boolean;
  cafeina: boolean;
}

export interface ResultadoSellos {
  sellos: Sello[];
  /**
   * El cálculo supuso algo: sin lista de ingredientes se asume que se
   * agregaron azúcares, grasas y sodio, y sin azúcares añadidos declarados
   * se usan los azúcares totales (cota superior).
   */
  estimado: boolean;
  /** Nutrientes que faltan para evaluar algún sello. */
  faltan: Nutriente[];
}

/**
 * Cada nutriente crítico se evalúa solo si se agregó en la elaboración: con
 * azúcar agregado, el sello de azúcares (que mira solo los añadidos); con
 * grasas agregadas, los de grasas totales y saturadas; con sodio agregado, el
 * de sodio (los dos sobre el contenido total). El de calorías acompaña a un
 * sello de azúcares o de grasas. Las leyendas de edulcorantes y cafeína van
 * siempre que estén presentes.
 */
export function calcularSellos(entrada: EntradaSellos): ResultadoSellos {
  const { nutrientes: n, esLiquido, agregados } = entrada;
  const sellos = new Set<Sello>();
  const faltan = new Set<Nutriente>();
  let estimado = agregados === null;
  const u = UMBRALES_SELLOS;

  const conAzucar = agregados === null || agregados.azucares;
  const conGrasa = agregados === null || agregados.grasas;
  const conSodio = agregados === null || agregados.sodio;
  const energia = n.energia;
  if ((conAzucar || conGrasa) && energia === undefined) faltan.add('energia');

  const porcion = entrada.porcion ?? 100;
  const bebidaSinEnergia = esLiquido && energia !== undefined && (energia * porcion) / 100 <= u.bebidaSinEnergiaKcalPorcion;

  // Azúcares añadidos.
  if (conAzucar) {
    let azucares = n.azucares_agregados;
    if (azucares === undefined && n.azucares !== undefined) {
      azucares = n.azucares;
      estimado = true;
    }
    if (azucares !== undefined && bebidaSinEnergia && (azucares * porcion) / 100 <= u.bebidaSinEnergiaAzucaresPorcion) {
      azucares = 0;
    }
    if (azucares === undefined) faltan.add('azucares_agregados');
    else if (energia !== undefined && energia > 0 && (azucares * 4) / energia >= u.azucaresEnergia) {
      sellos.add('exceso_azucares');
    }
  }

  // Grasas totales y saturadas.
  if (conGrasa) {
    const porEnergia = (gramos: number | undefined, nutriente: Nutriente, umbral: number, sello: Sello) => {
      if (gramos === undefined) faltan.add(nutriente);
      else if (energia !== undefined && energia > 0 && (gramos * 9) / energia >= umbral) sellos.add(sello);
    };
    porEnergia(n.grasas_totales, 'grasas_totales', u.grasasTotalesEnergia, 'exceso_grasas_totales');
    porEnergia(n.grasas_saturadas, 'grasas_saturadas', u.grasasSaturadasEnergia, 'exceso_grasas_saturadas');
  }

  // Sodio: la condición que se cumpla primero.
  if (conSodio) {
    const sodio = n.sodio;
    if (sodio === undefined) faltan.add('sodio');
    else if (bebidaSinEnergia) {
      if (sodio >= u.sodioBebidaSinEnergia) sellos.add('exceso_sodio');
    } else if ((energia !== undefined && energia > 0 && sodio / energia >= u.sodioPorKcal) || sodio >= u.sodioPor100) {
      sellos.add('exceso_sodio');
    } else if (energia === undefined) {
      faltan.add('energia');
    }
  }

  // Calorías: solo junto a un sello de azúcares o grasas.
  const conSelloCritico =
    sellos.has('exceso_azucares') || sellos.has('exceso_grasas_totales') || sellos.has('exceso_grasas_saturadas');
  if (conSelloCritico && energia !== undefined && energia >= (esLiquido ? u.caloriasBebida : u.caloriasAlimento)) {
    sellos.add('exceso_calorias');
  }

  if (entrada.edulcorantes) sellos.add('contiene_edulcorantes');
  if (entrada.cafeina) sellos.add('contiene_cafeina');

  return { sellos: SELLOS.filter((s) => sellos.has(s)), estimado, faltan: [...faltan] };
}

// -----------------------------------------------------------------------------
// Análisis personalizado
// -----------------------------------------------------------------------------

export interface FichaAnalizable {
  ingredientes: string | null;
  alergenos: readonly string[];
  trazas: readonly string[];
  sinTacc: boolean;
  esLiquido: boolean;
  /** g o ml de una porción; sin dato, se informa cada 100. */
  porcionCantidad: number | null;
  /** Sellos impresos en el envase (o cargados en la ficha). */
  sellos: readonly Sello[];
  /** Cada 100 g o 100 ml. */
  nutrientes: ValoresNutrientes;
}

export type NivelAlerta = 'evitar' | 'precaucion' | 'info';
export type Veredicto = 'evitar' | 'precaucion' | 'apto';

export type CodigoAlerta =
  | 'contiene_ingrediente_evitado'
  | 'trazas_de_ingrediente_evitado'
  | 'puede_contener_lactosa'
  | 'sin_certificacion_sin_tacc'
  | 'sin_lista_de_ingredientes'
  | 'supera_limite_diario'
  | 'aporte_alto_limite_diario'
  | 'nutriente_vigilado_en_exceso'
  | 'azucares_ocultos'
  | 'contiene_edulcorantes'
  | 'contiene_cafeina'
  | 'sellos_no_coinciden'
  // Estimación de platos por foto
  | 'probable_ingrediente_evitado'
  | 'estimacion_aproximada';

export interface AlertaNutricional {
  nivel: NivelAlerta;
  codigo: CodigoAlerta;
  mensaje: string;
  ingrediente?: string;
  nutriente?: string;
  terminos?: string[];
  /** Por qué aplica a esta persona (vacío si es general). */
  patologias: string[];
  medicamentos: string[];
}

export interface AporteLimite {
  nutriente: string;
  unidad: string;
  maximo: number;
  /** Lo que aporta una porción (o 100 g/ml sin dato de porción); null si la ficha no trae el nutriente. */
  aporte: number | null;
  porcentaje: number | null;
  patologias: string[];
  medicamentos: string[];
}

export interface AnalisisEtiqueta {
  veredicto: Veredicto;
  alertas: AlertaNutricional[];
  ingredientes: {
    /** Hubo lista de ingredientes para leer. */
    leidos: boolean;
    contiene: { ingrediente: string; terminos: string[] }[];
    trazas: { ingrediente: string; terminos: string[] }[];
  };
  sinTacc: boolean;
  azucaresAgregados: { terminos: string[]; ocultos: string[] };
  edulcorantes: string[];
  cafeina: string[];
  sellos: { declarados: Sello[]; calculados: Sello[]; estimados: boolean; coinciden: boolean };
  porcion: { cantidad: number; unidad: 'g' | 'ml' } | null;
  nutrientes: { cada100: ValoresNutrientes; porPorcion: ValoresNutrientes | null };
  limites: AporteLimite[];
}

/** Una porción que aporta este porcentaje de un límite diario, o más, pide precaución. */
export const UMBRAL_APORTE_ALTO = 0.25;

const PESO: Record<NivelAlerta, number> = { evitar: 2, precaucion: 1, info: 0 };

const NOMBRE_INGREDIENTE: Record<string, string> = { mani: 'maní', crustaceos: 'crustáceos' };
const nombreIngrediente = (codigo: string) => NOMBRE_INGREDIENTE[codigo] ?? codigo.replaceAll('_', ' ');

/** Alérgenos declarados que equivalen a un ingrediente del motor (la leche, a la lactosa solo como posibilidad). */
const ALERGENO_PROBABLE: Record<string, string> = { leche: 'lactosa' };

export function analizarEtiqueta(
  ficha: FichaAnalizable,
  diccionario: Diccionario,
  restricciones: Restricciones,
): AnalisisEtiqueta {
  const lectura = ficha.ingredientes?.trim() ? leerIngredientes(ficha.ingredientes, diccionario) : null;
  const alertas: AlertaNutricional[] = [];
  const general = { patologias: [] as string[], medicamentos: [] as string[] };
  const sinTacc = ficha.sinTacc || (lectura?.declaraSinTacc ?? false);

  // --- Ingredientes a evitar --------------------------------------------------
  for (const evitado of restricciones.ingredientesEvitados) {
    const { ingrediente, incluyeTrazas, patologias, medicamentos } = evitado;
    const origen = { patologias, medicamentos };
    const nombre = nombreIngrediente(ingrediente);
    const enLista = [...(lectura?.contiene.get(ingrediente) ?? [])];
    const declarado = ficha.alergenos.includes(ingrediente);

    if (enLista.length > 0 || declarado) {
      const terminos = declarado && enLista.length === 0 ? [`${nombre} (alérgeno declarado)`] : enLista;
      alertas.push({
        nivel: 'evitar',
        codigo: 'contiene_ingrediente_evitado',
        mensaje: `Contiene ${nombre}: ${terminos.join(', ')}.`,
        ingrediente,
        terminos,
        ...origen,
      });
      continue;
    }

    const enTrazas = [...(lectura?.trazas.get(ingrediente) ?? [])];
    if (enTrazas.length > 0 || ficha.trazas.includes(ingrediente)) {
      alertas.push({
        nivel: incluyeTrazas ? 'evitar' : 'info',
        codigo: 'trazas_de_ingrediente_evitado',
        mensaje: `Puede contener trazas de ${nombre}.`,
        ingrediente,
        terminos: enTrazas.length > 0 ? enTrazas : [`${nombre} (trazas declaradas)`],
        ...origen,
      });
      continue;
    }

    if (ingrediente === 'gluten' && incluyeTrazas && !sinTacc) {
      alertas.push({
        nivel: 'precaucion',
        codigo: 'sin_certificacion_sin_tacc',
        mensaje: 'No se detecta gluten, pero el producto no tiene el logo "Sin TACC": puede tener trazas.',
        ingrediente,
        ...origen,
      });
      continue;
    }

    if (!lectura) {
      const probable = Object.entries(ALERGENO_PROBABLE).find(
        ([alergeno, equivalente]) => equivalente === ingrediente && ficha.alergenos.includes(alergeno),
      );
      if (probable) {
        alertas.push({
          nivel: 'precaucion',
          codigo: 'puede_contener_lactosa',
          mensaje: `Declara ${probable[0]} como alérgeno: salvo que sea deslactosado, contiene ${nombre}.`,
          ingrediente,
          ...origen,
        });
      } else if (!(ingrediente === 'gluten' && sinTacc)) {
        alertas.push({
          nivel: 'precaucion',
          codigo: 'sin_lista_de_ingredientes',
          mensaje: `Sin la lista de ingredientes no se puede confirmar que no tenga ${nombre}.`,
          ingrediente,
          ...origen,
        });
      }
    }
  }

  // --- Sellos ---------------------------------------------------------------------
  const calculo = calcularSellos({
    nutrientes: ficha.nutrientes,
    esLiquido: ficha.esLiquido,
    porcion: ficha.porcionCantidad,
    agregados: lectura?.agregados ?? null,
    edulcorantes: (lectura?.edulcorantes.length ?? 0) > 0,
    cafeina: (lectura?.cafeina.length ?? 0) > 0,
  });
  const declarados = SELLOS.filter((s) => ficha.sellos.includes(s));
  const conSello = new Set<Sello>([...declarados, ...calculo.sellos]);
  const coinciden =
    declarados.length === calculo.sellos.length && declarados.every((s) => calculo.sellos.includes(s));

  // --- Porción y límites diarios ------------------------------------------------
  const unidad = ficha.esLiquido ? 'ml' : 'g';
  const base = ficha.porcionCantidad ?? 100;
  const porPorcion = ficha.porcionCantidad ? escalar(ficha.nutrientes, ficha.porcionCantidad / 100) : null;
  const queAporta = ficha.porcionCantidad ? `Una porción (${ficha.porcionCantidad} ${unidad})` : `Cada 100 ${unidad}`;

  const limites: AporteLimite[] = [];
  for (const limite of restricciones.limitesDiarios) {
    const { nutriente, unidad: unidadLimite, maximo, patologias, medicamentos } = limite;
    const valor = esNutriente(nutriente) ? ficha.nutrientes[nutriente] : undefined;
    const aporteBruto =
      valor === undefined || !esNutriente(nutriente)
        ? null
        : convertir((valor * base) / 100, UNIDAD_NUTRIENTE[nutriente], unidadLimite);
    const aporte = aporteBruto === null ? null : Math.round(aporteBruto * 10) / 10;
    const fraccion = aporteBruto === null || maximo <= 0 ? null : aporteBruto / maximo;
    limites.push({
      nutriente,
      unidad: unidadLimite,
      maximo,
      aporte,
      porcentaje: fraccion === null ? null : Math.round(fraccion * 100),
      patologias,
      medicamentos,
    });
    if (fraccion === null) continue;
    const texto = `${queAporta} aporta ${aporte} ${unidadLimite} de ${nombreNutriente(nutriente)}`;
    if (fraccion >= 1) {
      alertas.push({
        nivel: 'evitar',
        codigo: 'supera_limite_diario',
        mensaje: `${texto}: supera tu límite diario de ${maximo} ${unidadLimite}.`,
        nutriente,
        patologias,
        medicamentos,
      });
    } else if (fraccion >= UMBRAL_APORTE_ALTO) {
      alertas.push({
        nivel: 'precaucion',
        codigo: 'aporte_alto_limite_diario',
        mensaje: `${texto}: el ${Math.round(fraccion * 100)} % de tu límite diario.`,
        nutriente,
        patologias,
        medicamentos,
      });
    }
  }

  // --- Nutrientes vigilados con sello de exceso --------------------------------
  for (const { nutriente, patologias, medicamentos } of restricciones.nutrientesVigilados) {
    const sello = SELLO_DE_NUTRIENTE[nutriente];
    if (sello && conSello.has(sello)) {
      alertas.push({
        nivel: 'precaucion',
        codigo: 'nutriente_vigilado_en_exceso',
        mensaje: `Tiene exceso de ${nombreNutriente(nutriente === 'azucares_agregados' ? 'azucares' : nutriente)}.`,
        nutriente,
        patologias,
        medicamentos,
      });
    }
  }

  // --- Azúcares ocultos, edulcorantes y cafeína ----------------------------------
  const ocultos = lectura?.azucares.filter((a) => a.oculto).map((a) => a.termino) ?? [];
  if (ocultos.length > 0) {
    const reglaAzucar = [...restricciones.limitesDiarios, ...restricciones.nutrientesVigilados].filter((r) =>
      ['azucares', 'azucares_agregados', 'carbohidratos'].includes(r.nutriente),
    );
    alertas.push({
      nivel: reglaAzucar.length > 0 ? 'precaucion' : 'info',
      codigo: 'azucares_ocultos',
      mensaje: `Tiene azúcares agregados con otro nombre: ${ocultos.join(', ')}.`,
      terminos: ocultos,
      patologias: [...new Set(reglaAzucar.flatMap((r) => r.patologias))].sort(),
      medicamentos: [...new Set(reglaAzucar.flatMap((r) => r.medicamentos))].sort(),
    });
  }
  if (conSello.has('contiene_edulcorantes')) {
    alertas.push({
      nivel: 'info',
      codigo: 'contiene_edulcorantes',
      mensaje: 'Contiene edulcorantes, no recomendable en niños/as.',
      ...(lectura?.edulcorantes.length ? { terminos: lectura.edulcorantes } : {}),
      ...general,
    });
  }
  if (conSello.has('contiene_cafeina')) {
    alertas.push({
      nivel: 'info',
      codigo: 'contiene_cafeina',
      mensaje: 'Contiene cafeína. Evitar en niños/as.',
      ...(lectura?.cafeina.length ? { terminos: lectura.cafeina } : {}),
      ...general,
    });
  }
  if (!coinciden && declarados.length > 0) {
    alertas.push({
      nivel: 'info',
      codigo: 'sellos_no_coinciden',
      mensaje: 'Los sellos del envase no coinciden con los que surgen de la tabla nutricional.',
      ...general,
    });
  }

  alertas.sort((a, b) => PESO[b.nivel] - PESO[a.nivel]);
  const veredicto: Veredicto = alertas.some((a) => a.nivel === 'evitar')
    ? 'evitar'
    : alertas.some((a) => a.nivel === 'precaucion')
      ? 'precaucion'
      : 'apto';

  const lista = (mapa: Map<string, Set<string>> | undefined) =>
    [...(mapa ?? new Map<string, Set<string>>())]
      .map(([ingrediente, terminos]) => ({ ingrediente, terminos: [...terminos] }))
      .sort((a, b) => a.ingrediente.localeCompare(b.ingrediente));

  return {
    veredicto,
    alertas,
    ingredientes: { leidos: lectura !== null, contiene: lista(lectura?.contiene), trazas: lista(lectura?.trazas) },
    sinTacc,
    azucaresAgregados: { terminos: lectura?.azucares.map((a) => a.termino) ?? [], ocultos },
    edulcorantes: lectura?.edulcorantes ?? [],
    cafeina: lectura?.cafeina ?? [],
    sellos: { declarados, calculados: calculo.sellos, estimados: calculo.estimado, coinciden },
    porcion: ficha.porcionCantidad ? { cantidad: ficha.porcionCantidad, unidad } : null,
    nutrientes: { cada100: ficha.nutrientes, porPorcion },
    limites,
  };
}

/** Para redondear valores de entrada (p. ej. lo que lee la IA) antes de guardarlos. */
export function redondearNutrientes(valores: ValoresNutrientes): ValoresNutrientes {
  const resultado: ValoresNutrientes = {};
  for (const [clave, valor] of Object.entries(valores) as [Nutriente, number][]) {
    resultado[clave] = redondear(clave, valor);
  }
  return resultado;
}
