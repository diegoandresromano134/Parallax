/**
 * Motor de interacciones determinístico (sin IA y sin créditos).
 *
 * Recibe la medicación (los tratamientos vigentes y, si se está por agregar
 * uno, el candidato), las reglas curadas del vademécum, los toggles activos y
 * los ingredientes que el motor de reglas indica evitar. Detecta:
 *
 * - `interaccion`: medicamento-medicamento, por principio o por clase.
 * - `duplicidad`: el mismo principio activo en dos tratamientos (grave: suele
 *   ser una dosis repetida) o dos de una clase con alerta de duplicidad.
 * - `patologia`: medicamento-patología con un toggle activo; la regla puede
 *   depender de un parámetro del toggle (p. ej. estadio de la enfermedad renal).
 * - `excipiente`: el producto declara un ingrediente que la persona debe evitar
 *   (p. ej. gluten con celiaquía); `excipientes_sin_datos` si no se sabe.
 * - `sin_validar`: medicamento cargado con nombre libre, que no se puede verificar.
 *
 * Por cada par de tratamientos (o tratamiento y patología) se informa la regla
 * más severa. Las alertas graves y contraindicadas son bloqueantes: para
 * registrar el tratamiento hay que confirmarlas (ver TratamientosService).
 */

export const SEVERIDADES = ['contraindicada', 'grave', 'moderada', 'leve', 'informativa'] as const;
export type Severidad = (typeof SEVERIDADES)[number];
export type SeveridadCatalogo = Exclude<Severidad, 'informativa'>;

const PESO: Record<Severidad, number> = { contraindicada: 4, grave: 3, moderada: 2, leve: 1, informativa: 0 };

export const esBloqueante = (severidad: Severidad): boolean => PESO[severidad] >= PESO.grave;

export const masSevera = (a: Severidad, b: Severidad): Severidad => (PESO[a] >= PESO[b] ? a : b);

/** Id del medicamento que se está por agregar (todavía no tiene id). */
export const CANDIDATO = 'candidato';

/** Clave del aviso de interacción con medicación reservada que el actor no ve. */
export const CLAVE_RESERVADA = 'interaccion_reservada';

export type TipoAlerta =
  | 'interaccion'
  | 'interaccion_reservada'
  | 'duplicidad'
  | 'patologia'
  | 'excipiente'
  | 'excipientes_sin_datos'
  | 'sin_validar';

/** Un lado de una regla: un principio activo o una clase terapéutica (códigos). */
export interface Agente {
  principio: string | null;
  clase: string | null;
}

export interface ReglaInteraccion {
  codigo: string;
  a: Agente;
  b: Agente;
  severidad: SeveridadCatalogo;
  efecto: string;
  recomendacion: string;
  fuente: string;
}

export interface CondicionParametro {
  parametro: string;
  minimo?: number;
  maximo?: number;
}

export interface ReglaPatologia {
  codigo: string;
  agente: Agente;
  patologia: string;
  condicion: CondicionParametro | null;
  severidad: SeveridadCatalogo;
  efecto: string;
  recomendacion: string;
  fuente: string;
}

export interface PrincipioDeItem {
  codigo: string;
  nombre: string;
  clases: string[];
}

export interface ItemMedicacion {
  /** Id del tratamiento, o CANDIDATO. */
  id: string;
  nombre: string;
  /** Vacío si está fuera del vademécum. */
  principios: PrincipioDeItem[];
  /** Excipientes declarados por el producto; null = sin datos (un genérico depende del producto que se compre). */
  excipientes: string[] | null;
  /** false: cargado con nombre libre. */
  enVademecum: boolean;
  /** Claves de las alertas confirmadas al registrarlo (para el candidato: las que confirma el pedido). */
  confirmadas: string[];
}

export interface EntradaInteracciones {
  items: ItemMedicacion[];
  interacciones: ReglaInteraccion[];
  interaccionesPatologia: ReglaPatologia[];
  /** Clases con alerta de duplicidad: código → nombre. */
  clasesDuplicidad: Record<string, string>;
  patologias: { patologia: string; nombre: string; parametros: Record<string, unknown> }[];
  /** Ingredientes a evitar según los toggles activos (motor de reglas). */
  ingredientesEvitados: { ingrediente: string; patologias: string[] }[];
}

export interface Alerta {
  /** Identifica la alerta para confirmarla. Con perspectiva, es relativa al candidato. */
  clave: string;
  tipo: TipoAlerta;
  severidad: Severidad;
  titulo: string;
  descripcion: string;
  recomendacion: string;
  /** Código de la regla del catálogo, si la hay. */
  regla: string | null;
  /** Tratamientos involucrados (sin el candidato). */
  tratamientos: string[];
  principios: string[];
  patologia: string | null;
  ingrediente: string | null;
  fuente: string | null;
  /** Ya confirmada al registrar alguno de los tratamientos (o en el pedido, para el candidato). */
  confirmada: boolean;
}

/** Alerta antes de calcular su clave: `referencia` la distingue de otras del mismo tipo. */
type AlertaBase = Omit<Alerta, 'clave' | 'tratamientos' | 'confirmada'> & { items: string[]; referencia: string };

const DE_A_PARES = new Set<TipoAlerta>(['interaccion', 'duplicidad']);

/** Clave de la alerta vista desde un tratamiento: no depende del id del propio tratamiento. */
export function claveDesde(alerta: Pick<AlertaBase, 'tipo' | 'referencia' | 'items'>, itemId: string): string {
  const partes: string[] = [alerta.tipo];
  if (alerta.referencia) partes.push(alerta.referencia);
  if (DE_A_PARES.has(alerta.tipo)) partes.push(alerta.items.find((id) => id !== itemId) ?? '');
  return partes.join(':');
}

function claveCanonica(alerta: AlertaBase): string {
  return [alerta.tipo, alerta.referencia, ...[...alerta.items].sort()].filter(Boolean).join(':');
}

const coincide = (agente: Agente, item: ItemMedicacion): boolean =>
  item.principios.some(
    (p) => (agente.principio !== null && p.codigo === agente.principio) || (agente.clase !== null && p.clases.includes(agente.clase)),
  );

const principiosDe = (agente: Agente, item: ItemMedicacion): string[] =>
  item.principios
    .filter((p) => (agente.principio !== null && p.codigo === agente.principio) || (agente.clase !== null && p.clases.includes(agente.clase)))
    .map((p) => p.codigo);

function cumpleCondicion(condicion: CondicionParametro | null, parametros: Record<string, unknown>): boolean {
  if (condicion === null) return true;
  const valor = parametros[condicion.parametro];
  if (typeof valor !== 'number') return false;
  return (condicion.minimo === undefined || valor >= condicion.minimo) && (condicion.maximo === undefined || valor <= condicion.maximo);
}

/** La regla más severa; a igual severidad, la de código menor (resultado estable). */
function laMasSevera<T extends { severidad: SeveridadCatalogo; codigo: string }>(reglas: T[]): T | undefined {
  return [...reglas].sort((x, y) => PESO[y.severidad] - PESO[x.severidad] || x.codigo.localeCompare(y.codigo))[0];
}

function interaccionEntre(entrada: EntradaInteracciones, a: ItemMedicacion, b: ItemMedicacion): AlertaBase | null {
  const regla = laMasSevera(
    entrada.interacciones.filter((r) => (coincide(r.a, a) && coincide(r.b, b)) || (coincide(r.a, b) && coincide(r.b, a))),
  );
  if (!regla) return null;
  const principios = [...principiosDe(regla.a, a), ...principiosDe(regla.b, a), ...principiosDe(regla.a, b), ...principiosDe(regla.b, b)];
  return {
    tipo: 'interaccion',
    referencia: regla.codigo,
    items: [a.id, b.id],
    severidad: regla.severidad,
    titulo: `${a.nombre} + ${b.nombre}`,
    descripcion: regla.efecto,
    recomendacion: regla.recomendacion,
    regla: regla.codigo,
    principios: [...new Set(principios)].sort(),
    patologia: null,
    ingrediente: null,
    fuente: regla.fuente,
  };
}

function duplicidadEntre(entrada: EntradaInteracciones, a: ItemMedicacion, b: ItemMedicacion): AlertaBase | null {
  const deB = new Map(b.principios.map((p) => [p.codigo, p]));
  const compartidos = a.principios.filter((p) => deB.has(p.codigo)).sort((x, y) => x.codigo.localeCompare(y.codigo));
  const base = { items: [a.id, b.id], regla: null, patologia: null, ingrediente: null, fuente: null };
  const recomendacion = 'Verificar con el médico o el farmacéutico que no se trate de una dosis repetida.';

  const primero = compartidos[0];
  if (primero) {
    return {
      ...base,
      tipo: 'duplicidad',
      referencia: `principio:${primero.codigo}`,
      severidad: 'grave',
      titulo: `Duplicidad: ${primero.nombre}`,
      descripcion: `${a.nombre} y ${b.nombre} contienen ${primero.nombre}.`,
      recomendacion,
      principios: compartidos.map((p) => p.codigo),
    };
  }

  const clasesB = new Set(b.principios.flatMap((p) => p.clases));
  const clase = [...new Set(a.principios.flatMap((p) => p.clases))]
    .filter((c) => clasesB.has(c) && entrada.clasesDuplicidad[c] !== undefined)
    .sort()[0];
  if (!clase) return null;
  const nombreClase = entrada.clasesDuplicidad[clase]!;
  return {
    ...base,
    tipo: 'duplicidad',
    referencia: `clase:${clase}`,
    severidad: 'moderada',
    titulo: `Duplicidad: ${nombreClase}`,
    descripcion: `${a.nombre} y ${b.nombre} son de la misma clase (${nombreClase}).`,
    recomendacion,
    principios: [...a.principios, ...b.principios].filter((p) => p.clases.includes(clase)).map((p) => p.codigo).sort(),
  };
}

function alertasDeItem(entrada: EntradaInteracciones, item: ItemMedicacion): AlertaBase[] {
  const alertas: AlertaBase[] = [];
  const base = { items: [item.id], fuente: null, regla: null, patologia: null, ingrediente: null, principios: item.principios.map((p) => p.codigo) };

  if (!item.enVademecum) {
    alertas.push({
      ...base,
      tipo: 'sin_validar',
      referencia: '',
      severidad: 'informativa',
      titulo: `${item.nombre}: fuera del vademécum`,
      descripcion: 'No se pueden verificar las interacciones de un medicamento cargado con nombre libre.',
      recomendacion: 'Si es posible, elegirlo del vademécum.',
    });
    return alertas;
  }

  // Medicamento-patología: por toggle, la regla más severa que se cumple.
  for (const toggle of entrada.patologias) {
    const regla = laMasSevera(
      entrada.interaccionesPatologia.filter(
        (r) => r.patologia === toggle.patologia && coincide(r.agente, item) && cumpleCondicion(r.condicion, toggle.parametros),
      ),
    );
    if (!regla) continue;
    alertas.push({
      ...base,
      tipo: 'patologia',
      referencia: regla.codigo,
      severidad: regla.severidad,
      titulo: `${item.nombre} y ${toggle.nombre}`,
      descripcion: regla.efecto,
      recomendacion: regla.recomendacion,
      regla: regla.codigo,
      principios: principiosDe(regla.agente, item),
      patologia: toggle.patologia,
      fuente: regla.fuente,
    });
  }

  // Excipientes contra los ingredientes que los toggles indican evitar.
  if (entrada.ingredientesEvitados.length > 0) {
    if (item.excipientes === null) {
      const lista = entrada.ingredientesEvitados.map((i) => i.ingrediente).join(', ');
      alertas.push({
        ...base,
        tipo: 'excipientes_sin_datos',
        referencia: '',
        severidad: 'informativa',
        titulo: `${item.nombre}: excipientes sin datos`,
        descripcion: `No hay información de excipientes para verificar: ${lista}.`,
        recomendacion: 'Revisar el prospecto o consultar al farmacéutico antes de tomarlo.',
      });
    } else {
      for (const evitado of entrada.ingredientesEvitados) {
        if (!item.excipientes.includes(evitado.ingrediente)) continue;
        alertas.push({
          ...base,
          tipo: 'excipiente',
          referencia: evitado.ingrediente,
          severidad: 'grave',
          titulo: `${item.nombre} contiene ${evitado.ingrediente}`,
          descripcion: `Declara ${evitado.ingrediente} entre sus excipientes, y las reglas activas indican evitarlo.`,
          recomendacion: 'Consultar con el médico o el farmacéutico por una presentación sin ese excipiente.',
          patologia: evitado.patologias[0] ?? null,
          ingrediente: evitado.ingrediente,
        });
      }
    }
  }
  return alertas;
}

/**
 * Alertas de la medicación. Con `perspectiva` (el id de un item, normalmente
 * CANDIDATO) solo devuelve las que lo involucran y sus claves son relativas a
 * él; sin perspectiva, devuelve todas con clave canónica.
 */
export function evaluarInteracciones(entrada: EntradaInteracciones, opciones: { perspectiva?: string } = {}): Alerta[] {
  const { perspectiva } = opciones;
  const items = entrada.items;
  const involucra = (ids: string[]) => perspectiva === undefined || ids.includes(perspectiva);
  const bases: AlertaBase[] = [];

  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    if (involucra([a.id])) bases.push(...alertasDeItem(entrada, a));
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!;
      if (!involucra([a.id, b.id])) continue;
      const duplicidad = duplicidadEntre(entrada, a, b);
      if (duplicidad) bases.push(duplicidad);
      const interaccion = interaccionEntre(entrada, a, b);
      if (interaccion) bases.push(interaccion);
    }
  }

  const porId = new Map(items.map((item) => [item.id, item]));
  return ordenarAlertas(
    bases.map(({ items: ids, referencia, ...resto }) => {
      const alerta = { ...resto, items: ids, referencia };
      const clave = perspectiva === undefined ? claveCanonica(alerta) : claveDesde(alerta, perspectiva);
      const confirmada = ids.some((id) => porId.get(id)?.confirmadas.includes(claveDesde(alerta, id)) ?? false);
      return { ...resto, clave, tratamientos: ids.filter((id) => id !== CANDIDATO), confirmada };
    }),
  );
}

/** De la más severa a la menos; a igual severidad, por título y clave (orden estable). */
export function ordenarAlertas(alertas: Alerta[]): Alerta[] {
  return [...alertas].sort(
    (x, y) => PESO[y.severidad] - PESO[x.severidad] || x.titulo.localeCompare(y.titulo) || x.clave.localeCompare(y.clave),
  );
}

/** Claves de las alertas bloqueantes (graves o contraindicadas) que todavía no se confirmaron. */
export function sinConfirmar(alertas: Alerta[]): string[] {
  return alertas.filter((a) => esBloqueante(a.severidad) && !a.confirmada).map((a) => a.clave);
}
