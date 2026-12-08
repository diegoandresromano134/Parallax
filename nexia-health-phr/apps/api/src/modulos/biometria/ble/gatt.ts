/**
 * Decodificadores de las características GATT estándar de los equipos de
 * salud Bluetooth (formatos de la GATT Specification Supplement del
 * Bluetooth SIG). Son funciones puras: reciben los bytes tal como los mandó
 * el equipo (little-endian) y devuelven los campos en unidades del equipo.
 * La conversión a mediciones de Nexia está en lecturas.ts.
 *
 * Servicios y características:
 *   Glucose 0x1808: Glucose Measurement 0x2A18, Glucose Measurement
 *     Context 0x2A34, Record Access Control Point 0x2A52.
 *   Weight Scale 0x181D: Weight Measurement 0x2A9D.
 *   Body Composition 0x181B: Body Composition Measurement 0x2A9C.
 *   Blood Pressure 0x1810: Blood Pressure Measurement 0x2A35.
 *   Health Thermometer 0x1809: Temperature Measurement 0x2A1C.
 *   Heart Rate 0x180D: Heart Rate Measurement 0x2A37.
 *
 * El oxímetro de pulso (0x1822) no está: sus características no figuran en
 * la versión del suplemento que se usó como fuente.
 */

export const CARACTERISTICAS_LECTURA = ['2A18', '2A34', '2A9D', '2A9C', '2A35', '2A1C', '2A37'] as const;
export type Caracteristica = (typeof CARACTERISTICAS_LECTURA)[number];

export class ErrorGatt extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorGatt';
  }
}

/** Fecha y hora del reloj del equipo, sin zona (Date Time, 7 bytes). */
export interface FechaHoraEquipo {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

/** Valor de un medfloat: número, o la razón por la que el equipo no informó uno. */
export type ValorMedico = number | 'no_es_numero' | 'sin_resolucion' | 'infinito' | 'reservado';

class Lector {
  private posicion = 0;

  constructor(private readonly datos: Uint8Array) {}

  private exigir(bytes: number): void {
    if (this.posicion + bytes > this.datos.length) {
      throw new ErrorGatt(`faltan bytes: se esperaban ${bytes} en la posición ${this.posicion}`);
    }
  }

  u8(): number {
    this.exigir(1);
    return this.datos[this.posicion++]!;
  }

  u16(): number {
    this.exigir(2);
    const valor = this.datos[this.posicion]! | (this.datos[this.posicion + 1]! << 8);
    this.posicion += 2;
    return valor;
  }

  s16(): number {
    const valor = this.u16();
    return valor >= 0x8000 ? valor - 0x10000 : valor;
  }

  u32(): number {
    const bajo = this.u16();
    const alto = this.u16();
    return bajo + alto * 0x10000;
  }

  medfloat16(): ValorMedico {
    return decodificarMedfloat16(this.u16());
  }

  medfloat32(): ValorMedico {
    return decodificarMedfloat32(this.u32());
  }

  fechaHora(): FechaHoraEquipo | null {
    const anio = this.u16();
    const [mes, dia, hora, minuto, segundo] = [this.u8(), this.u8(), this.u8(), this.u8(), this.u8()];
    // Año, mes o día en 0: el equipo no conoce la fecha.
    if (anio === 0 || mes === 0 || dia === 0) return null;
    if (anio < 1582 || anio > 9999 || mes > 12 || dia > 31 || hora > 23 || minuto > 59 || segundo > 59) {
      throw new ErrorGatt('fecha y hora fuera de rango');
    }
    return { anio, mes, dia, hora, minuto, segundo };
  }

  restantes(): number {
    return this.datos.length - this.posicion;
  }
}

/** Número con la precisión que declara su exponente (evita 1.2000000000000002). */
function escalar(mantisa: number, exponente: number): number {
  const valor = mantisa * 10 ** exponente;
  return exponente < 0 ? Number(valor.toFixed(-exponente)) : valor;
}

/** medfloat16 (SFLOAT de IEEE 11073-20601): exponente de 4 bits y mantisa de 12, ambos con signo. */
export function decodificarMedfloat16(crudo: number): ValorMedico {
  switch (crudo) {
    case 0x07ff:
      return 'no_es_numero';
    case 0x0800:
      return 'sin_resolucion';
    case 0x07fe:
    case 0x0802:
      return 'infinito';
    case 0x0801:
      return 'reservado';
  }
  let mantisa = crudo & 0x0fff;
  if (mantisa >= 0x0800) mantisa -= 0x1000;
  let exponente = crudo >> 12;
  if (exponente >= 0x8) exponente -= 0x10;
  return escalar(mantisa, exponente);
}

/** medfloat32 (FLOAT de IEEE 11073-20601): exponente de 8 bits y mantisa de 24, ambos con signo. */
export function decodificarMedfloat32(crudo: number): ValorMedico {
  switch (crudo) {
    case 0x007fffff:
      return 'no_es_numero';
    case 0x00800000:
      return 'sin_resolucion';
    case 0x007ffffe:
    case 0x00800002:
      return 'infinito';
    case 0x00800001:
      return 'reservado';
  }
  let mantisa = crudo & 0xffffff;
  if (mantisa >= 0x800000) mantisa -= 0x1000000;
  let exponente = Math.floor(crudo / 0x1000000);
  if (exponente >= 0x80) exponente -= 0x100;
  return escalar(mantisa, exponente);
}

const bit = (flags: number, n: number) => (flags & (1 << n)) !== 0;
const bitsActivos = (valor: number, nombres: Readonly<Record<number, string>>) =>
  Object.entries(nombres)
    .filter(([n]) => bit(valor, Number(n)))
    .map(([, nombre]) => nombre);

// -----------------------------------------------------------------------------
// Glucosa
// -----------------------------------------------------------------------------

/** Glucose Measurement: bits del Sensor Status Annunciation. */
export const ESTADO_SENSOR_GLUCOSA: Readonly<Record<number, string>> = {
  0: 'bateria_baja',
  1: 'falla_del_sensor',
  2: 'muestra_insuficiente',
  3: 'error_de_insercion_de_tira',
  4: 'tira_incorrecta',
  5: 'resultado_mayor_al_rango',
  6: 'resultado_menor_al_rango',
  7: 'temperatura_alta',
  8: 'temperatura_baja',
  9: 'lectura_interrumpida',
  10: 'falla_general',
  11: 'falla_de_hora',
};

export interface MedicionGlucosa {
  secuencia: number;
  fechaBase: FechaHoraEquipo | null;
  /** Minutos que se suman a la fecha base (ajustes del reloj del equipo). */
  desfaseMinutos: number;
  /** Concentración en la unidad que informa el equipo; null si no la trae. */
  concentracion: ValorMedico | null;
  unidad: 'kg/L' | 'mol/L';
  /** Type (nibble bajo): 1 capilar sangre entera … 9 intersticial, 0xA solución de control. */
  tipoMuestra: number | null;
  /** Sample Location (nibble alto): 1 dedo, 2 sitio alternativo, 3 lóbulo, 4 solución de control, 0xF no disponible. */
  lugar: number | null;
  estado: string[];
  sigueContexto: boolean;
}

export function decodificarGlucosa(datos: Uint8Array): MedicionGlucosa {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const secuencia = lector.u16();
  const fechaBase = lector.fechaHora();
  const desfaseMinutos = bit(flags, 0) ? lector.s16() : 0;
  let concentracion: ValorMedico | null = null;
  let tipoMuestra: number | null = null;
  let lugar: number | null = null;
  if (bit(flags, 1)) {
    concentracion = lector.medfloat16();
    const tipoLugar = lector.u8();
    tipoMuestra = tipoLugar & 0x0f;
    lugar = tipoLugar >> 4;
  }
  const estado = bit(flags, 3) ? bitsActivos(lector.u16(), ESTADO_SENSOR_GLUCOSA) : [];
  return {
    secuencia,
    fechaBase,
    desfaseMinutos,
    concentracion,
    unidad: bit(flags, 2) ? 'mol/L' : 'kg/L',
    tipoMuestra,
    lugar,
    estado,
    sigueContexto: bit(flags, 4),
  };
}

export interface ContextoGlucosa {
  secuencia: number;
  carbohidratos: { comida: number; cantidad: ValorMedico } | null;
  /** 1 antes de comer, 2 después, 3 ayunas, 4 casual, 5 al acostarse. */
  comida: number | null;
  /** Tester (nibble bajo) y Health (nibble alto). */
  quienMidio: number | null;
  salud: number | null;
  ejercicio: { duracionSegundos: number | null; intensidadPorcentaje: number } | null;
  medicacion: { tipo: number; cantidad: ValorMedico; unidad: 'kg' | 'L' } | null;
  hba1c: ValorMedico | null;
}

export function decodificarContextoGlucosa(datos: Uint8Array): ContextoGlucosa {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const secuencia = lector.u16();
  if (bit(flags, 7)) lector.u8(); // Extended Flags (reservados)
  const carbohidratos = bit(flags, 0) ? { comida: lector.u8(), cantidad: lector.medfloat16() } : null;
  const comida = bit(flags, 1) ? lector.u8() : null;
  let quienMidio: number | null = null;
  let salud: number | null = null;
  if (bit(flags, 2)) {
    const valor = lector.u8();
    quienMidio = valor & 0x0f;
    salud = valor >> 4;
  }
  let ejercicio: ContextoGlucosa['ejercicio'] = null;
  if (bit(flags, 3)) {
    const duracion = lector.u16();
    // 0xFFFF: el ejercicio superó el máximo que puede informar el campo.
    ejercicio = { duracionSegundos: duracion === 0xffff ? null : duracion, intensidadPorcentaje: lector.u8() };
  }
  const medicacion = bit(flags, 4)
    ? { tipo: lector.u8(), cantidad: lector.medfloat16(), unidad: bit(flags, 5) ? ('L' as const) : ('kg' as const) }
    : null;
  const hba1c = bit(flags, 6) ? lector.medfloat16() : null;
  return { secuencia, carbohidratos, comida, quienMidio, salud, ejercicio, medicacion, hba1c };
}

/**
 * Record Access Control Point: pedido de registros guardados. Con
 * `desdeSecuencia`, solo los de número de secuencia mayor o igual (operador
 * 0x03 con filtro 0x01); sin él, todos (operador 0x01).
 */
export function comandoRacpRegistros(desdeSecuencia?: number): Uint8Array {
  if (desdeSecuencia === undefined) return Uint8Array.of(0x01, 0x01);
  if (!Number.isInteger(desdeSecuencia) || desdeSecuencia < 0 || desdeSecuencia > 0xffff) {
    throw new RangeError('número de secuencia fuera de rango');
  }
  return Uint8Array.of(0x01, 0x03, 0x01, desdeSecuencia & 0xff, desdeSecuencia >> 8);
}

// -----------------------------------------------------------------------------
// Balanza y composición corporal
// -----------------------------------------------------------------------------

/**
 * 0xFFFF en el peso o la grasa: la medición no se pudo completar (lo definen
 * las especificaciones de los servicios Weight Scale y Body Composition).
 */
const MEDICION_FALLIDA = 0xffff;

export interface MedicionPeso {
  /** kg (o lb si `imperial`); null si la medición falló. */
  peso: number | null;
  imperial: boolean;
  fecha: FechaHoraEquipo | null;
  /** 0xFF = usuario desconocido. */
  usuario: number | null;
  imc: number | null;
  /** m (o pulgadas si `imperial`). */
  altura: number | null;
}

export function decodificarPeso(datos: Uint8Array): MedicionPeso {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const imperial = bit(flags, 0);
  const crudo = lector.u16();
  const fecha = bit(flags, 1) ? lector.fechaHora() : null;
  const usuario = bit(flags, 2) ? lector.u8() : null;
  let imc: number | null = null;
  let altura: number | null = null;
  if (bit(flags, 3)) {
    imc = escalar(lector.u16(), -1);
    altura = imperial ? escalar(lector.u16(), -1) : escalar(lector.u16(), -3);
  }
  return {
    peso: crudo === MEDICION_FALLIDA ? null : imperial ? escalar(crudo, -2) : Number((crudo * 0.005).toFixed(3)),
    imperial,
    fecha,
    usuario,
    imc,
    altura,
  };
}

export interface MedicionComposicion {
  /** %; null si la medición falló. */
  grasaPorcentaje: number | null;
  imperial: boolean;
  fecha: FechaHoraEquipo | null;
  usuario: number | null;
  metabolismoBasalKj: number | null;
  musculoPorcentaje: number | null;
  /** Masas en kg (o lb si `imperial`). */
  masaMuscular: number | null;
  masaLibreDeGrasa: number | null;
  masaMagraBlanda: number | null;
  aguaCorporal: number | null;
  impedanciaOhm: number | null;
  peso: number | null;
  /** m (o pulgadas si `imperial`). */
  altura: number | null;
  /** La medición sigue en el próximo paquete. */
  continua: boolean;
}

export function decodificarComposicion(datos: Uint8Array): MedicionComposicion {
  const lector = new Lector(datos);
  const flags = lector.u16();
  const imperial = bit(flags, 0);
  const masa = (crudo: number) => (imperial ? escalar(crudo, -2) : Number((crudo * 0.005).toFixed(3)));
  const si = <T>(n: number, leer: () => T): T | null => (bit(flags, n) ? leer() : null);

  const grasa = lector.u16();
  const fecha = si(1, () => lector.fechaHora());
  const usuario = si(2, () => lector.u8());
  const metabolismoBasalKj = si(3, () => lector.u16());
  const musculoPorcentaje = si(4, () => escalar(lector.u16(), -1));
  const masaMuscular = si(5, () => masa(lector.u16()));
  const masaLibreDeGrasa = si(6, () => masa(lector.u16()));
  const masaMagraBlanda = si(7, () => masa(lector.u16()));
  const aguaCorporal = si(8, () => masa(lector.u16()));
  const impedanciaOhm = si(9, () => escalar(lector.u16(), -1));
  const pesoCrudo = si(10, () => lector.u16());
  const altura = si(11, () => (imperial ? escalar(lector.u16(), -1) : escalar(lector.u16(), -3)));

  return {
    grasaPorcentaje: grasa === MEDICION_FALLIDA ? null : escalar(grasa, -1),
    imperial,
    fecha: fecha ?? null,
    usuario,
    metabolismoBasalKj,
    musculoPorcentaje,
    masaMuscular,
    masaLibreDeGrasa,
    masaMagraBlanda,
    aguaCorporal,
    impedanciaOhm,
    peso: pesoCrudo === null || pesoCrudo === MEDICION_FALLIDA ? null : masa(pesoCrudo),
    altura,
    continua: bit(flags, 12),
  };
}

// -----------------------------------------------------------------------------
// Presión, temperatura y frecuencia cardíaca
// -----------------------------------------------------------------------------

export interface MedicionPresion {
  /** mmHg (o kPa si `kpa`). */
  sistolica: ValorMedico;
  diastolica: ValorMedico;
  media: ValorMedico;
  kpa: boolean;
  fecha: FechaHoraEquipo | null;
  pulso: ValorMedico | null;
  usuario: number | null;
  avisos: string[];
}

export function decodificarPresion(datos: Uint8Array): MedicionPresion {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const [sistolica, diastolica, media] = [lector.medfloat16(), lector.medfloat16(), lector.medfloat16()];
  const fecha = bit(flags, 1) ? lector.fechaHora() : null;
  const pulso = bit(flags, 2) ? lector.medfloat16() : null;
  const usuario = bit(flags, 3) ? lector.u8() : null;
  const avisos: string[] = [];
  if (bit(flags, 4)) {
    const estado = lector.u16();
    avisos.push(...bitsActivos(estado, { 0: 'movimiento', 1: 'manguito_flojo', 2: 'pulso_irregular', 5: 'posicion_incorrecta' }));
    const rangoPulso = (estado >> 3) & 0b11;
    if (rangoPulso === 0b01) avisos.push('pulso_sobre_el_rango');
    if (rangoPulso === 0b10) avisos.push('pulso_bajo_el_rango');
  }
  return { sistolica, diastolica, media, kpa: bit(flags, 0), fecha, pulso, usuario, avisos };
}

export interface MedicionTemperatura {
  /** °C (o °F si `fahrenheit`). */
  valor: ValorMedico;
  fahrenheit: boolean;
  fecha: FechaHoraEquipo | null;
  /** Temperature Type: 1 axila, 2 cuerpo, 3 oído, 4 dedo, 5 tracto digestivo, 6 boca, 7 recto, 8 dedo del pie, 9 tímpano. */
  lugar: number | null;
}

export function decodificarTemperatura(datos: Uint8Array): MedicionTemperatura {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const valor = lector.medfloat32();
  const fecha = bit(flags, 1) ? lector.fechaHora() : null;
  const lugar = bit(flags, 2) ? lector.u8() : null;
  return { valor, fahrenheit: bit(flags, 0), fecha, lugar };
}

export interface MedicionFrecuencia {
  lpm: number;
  /** false: el sensor informa que no está en contacto con la piel. null: no lo informa. */
  contacto: boolean | null;
  /** Energía gastada acumulada, en joules. */
  energiaJ: number | null;
  /** Intervalos RR en milisegundos, del más viejo al más nuevo. */
  intervalosRrMs: number[];
}

export function decodificarFrecuencia(datos: Uint8Array): MedicionFrecuencia {
  const lector = new Lector(datos);
  const flags = lector.u8();
  const lpm = bit(flags, 0) ? lector.u16() : lector.u8();
  const contacto = bit(flags, 2) ? bit(flags, 1) : null;
  const energiaJ = bit(flags, 3) ? lector.u16() : null;
  const intervalosRrMs: number[] = [];
  if (bit(flags, 4)) {
    while (lector.restantes() >= 2) {
      intervalosRrMs.push(Math.round((lector.u16() * 1000) / 1024));
    }
  }
  return { lpm, contacto, energiaJ, intervalosRrMs };
}
