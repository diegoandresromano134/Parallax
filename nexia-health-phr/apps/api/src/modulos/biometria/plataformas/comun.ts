import type { MedicionEntrante, TipoBiometrico } from '../tipos-biometricos.js';
import { redondearBiometrico, valorPlausible } from '../tipos-biometricos.js';

const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;
const MINIMO = Date.UTC(2000, 0, 1);

export const MOTIVOS_DESCARTE = [
  /** La plataforma lo informa pero Nexia no lo guarda (p. ej. la serie de frecuencia cardíaca). */
  'tipo_no_soportado',
  'unidad_invalida',
  'valor_fuera_de_rango',
  'datos_incompletos',
  'intervalo_invalido',
  'fecha_futura',
  'fecha_antigua',
  /** Lo escribió la propia app de Nexia: ya está guardado con su origen real. */
  'app_propia',
] as const;

export type MotivoDescarte = (typeof MOTIVOS_DESCARTE)[number];

export type ResultadoMuestra = { medicion: Omit<MedicionEntrante, 'dispositivoId'> } | { descarte: MotivoDescarte };

/** Conversión de la unidad que manda la plataforma a la unidad de Nexia. */
export type Conversiones = Readonly<Record<string, (valor: number) => number>>;

export const identidad = (valor: number) => valor;

export interface OpcionesPlataforma {
  /** Zona horaria del lote (la del teléfono), si la muestra no trae la suya. */
  zonaHoraria: string;
  /** Apps cuyas muestras se descartan (la propia app de Nexia). */
  appsPropias: ReadonlySet<string>;
  ahora?: Date;
}

/** Pasos: la app manda el total de cada día, calculado con la agregación de la plataforma (combina las fuentes). */
export const ID_DIA = /^dia:\d{4}-\d{2}-\d{2}$/;

/**
 * Valida fechas, convierte y redondea. Devuelve el descarte si algo no
 * cierra; nunca lanza: una muestra mala no frena el lote.
 */
export function armarMedicion(
  tipo: TipoBiometrico,
  datos: {
    id: string;
    inicio: string;
    fin?: string | undefined;
    zonaHoraria: string;
    valor: number | undefined;
    secundario?: number | undefined;
    unidad: string | undefined;
    conversiones: Conversiones;
    fuente: Record<string, unknown>;
    detalle: Record<string, unknown>;
  },
  ahora: Date,
): ResultadoMuestra {
  const inicio = new Date(datos.inicio);
  const fin = datos.fin === undefined ? inicio : new Date(datos.fin);
  if (inicio.getTime() < MINIMO) return { descarte: 'fecha_antigua' };
  if (inicio.getTime() > ahora.getTime() + DIA_MS) return { descarte: 'fecha_futura' };
  if (fin < inicio || fin.getTime() - inicio.getTime() > 25 * HORA_MS) return { descarte: 'intervalo_invalido' };
  if (tipo === 'pasos' && (!ID_DIA.test(datos.id) || fin <= inicio)) return { descarte: 'datos_incompletos' };

  if (datos.valor === undefined || (tipo === 'presion_arterial' && datos.secundario === undefined)) {
    return { descarte: 'datos_incompletos' };
  }
  const convertir = datos.unidad === undefined ? undefined : datos.conversiones[datos.unidad];
  if (!convertir) return { descarte: 'unidad_invalida' };

  const valor = redondearBiometrico(tipo, convertir(datos.valor));
  const secundario = tipo === 'presion_arterial' ? redondearBiometrico(tipo, convertir(datos.secundario!)) : null;
  if (!valorPlausible(tipo, valor, secundario)) return { descarte: 'valor_fuera_de_rango' };

  return {
    medicion: {
      tipo,
      medidoEn: inicio,
      medidoHasta: fin > inicio ? fin : null,
      zonaHoraria: datos.zonaHoraria,
      valor,
      valorSecundario: secundario,
      origenId: datos.id,
      fuente: datos.fuente,
      detalle: datos.detalle,
    },
  };
}
