import { z } from 'zod';
import { hoyEn, ZONA_HORARIA_ARGENTINA, zonaHoraria } from '../medicacion/esquemas-medicacion.js';
import { CARACTERISTICAS_LECTURA } from './ble/gatt.js';
import { esquemaMuestraHealthConnect } from './plataformas/health-connect.js';
import { esquemaMuestraHealthKit } from './plataformas/healthkit.js';
import {
  COMIDAS,
  LUGARES_PRESION,
  LUGARES_TEMPERATURA,
  MOMENTOS_GLUCEMIA,
  MUESTRAS_GLUCEMIA,
  ORIGENES_BIOMETRICOS,
  POSICIONES_CUERPO,
  TIPOS_BIOMETRICOS,
  type TipoBiometrico,
  valorPlausible,
} from './tipos-biometricos.js';

const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;

const instante = z.iso.datetime({ offset: true, error: 'debe ser una fecha y hora ISO 8601 con zona' });
const fecha = z.iso.date({ error: 'debe tener el formato AAAA-MM-DD' });
const texto = (maximo: number) => z.string().trim().min(1, 'obligatorio').max(maximo);
const nota = z.string().trim().max(500).nullable();

/** Momento de la medición: hasta un día en el futuro (relojes y zonas horarias) y desde 2000. */
const medidoEn = instante
  .refine((valor) => Date.parse(valor) <= Date.now() + DIA_MS, 'no puede ser futura')
  .refine((valor) => new Date(valor).getUTCFullYear() >= 2000, 'fecha demasiado antigua');

// -----------------------------------------------------------------------------
// Carga manual
// -----------------------------------------------------------------------------

/** Detalle aceptado en la carga manual, por tipo (los demás tipos no llevan detalle). */
const DETALLE_MANUAL: Partial<Record<TipoBiometrico, z.ZodType>> = {
  glucemia: z
    .object({
      momento: z.enum(MOMENTOS_GLUCEMIA),
      comida: z.enum(COMIDAS),
      muestra: z.enum(MUESTRAS_GLUCEMIA),
    })
    .partial()
    .strict(),
  presion_arterial: z
    .object({
      pulso: z.number().int().min(20).max(300),
      posicion: z.enum(POSICIONES_CUERPO),
      lugar: z.enum(LUGARES_PRESION),
    })
    .partial()
    .strict(),
  temperatura: z.object({ lugar: z.enum(LUGARES_TEMPERATURA) }).partial().strict(),
};

const detalleLibre = z.record(z.string().max(40), z.unknown());

/** Esquema del detalle de una carga manual según el tipo. */
export function esquemaDetalleManual(tipo: TipoBiometrico): z.ZodType {
  return DETALLE_MANUAL[tipo] ?? z.object({}).strict();
}

function validarDetalleManual(tipo: TipoBiometrico, detalle: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const resultado = esquemaDetalleManual(tipo).safeParse(detalle);
  for (const problema of resultado.error?.issues ?? []) {
    ctx.addIssue({ code: 'custom', path: ['detalle', ...problema.path.map(String)], message: problema.message });
  }
}

export const esquemaNuevoRegistro = z
  .object({
    tipo: z.enum(TIPOS_BIOMETRICOS),
    medidoEn,
    /** Fin del intervalo (obligatorio para pasos: el total de un período de hasta 25 horas). */
    medidoHasta: instante.optional(),
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
    /** En la unidad del tipo (mg/dL, kg, mmHg, °C…). Presión: la sistólica. */
    valor: z.number().finite(),
    /** Solo presión: la diastólica. */
    valorSecundario: z.number().finite().nullable().default(null),
    detalle: detalleLibre.default({}),
    nota: nota.default(null),
    esReservado: z.boolean().default(false),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (!valorPlausible(d.tipo, d.valor, d.valorSecundario)) {
      ctx.addIssue({
        code: 'custom',
        path: [d.tipo === 'presion_arterial' && d.valorSecundario === null ? 'valorSecundario' : 'valor'],
        message: 'valor fuera del rango posible para el tipo (revisar la unidad)',
      });
    }
    if (d.medidoHasta !== undefined) {
      const duracion = Date.parse(d.medidoHasta) - Date.parse(d.medidoEn);
      if (duracion < 0 || duracion > 25 * HORA_MS) {
        ctx.addIssue({ code: 'custom', path: ['medidoHasta'], message: 'debe ser posterior a medidoEn y dentro de 25 horas' });
      }
    } else if (d.tipo === 'pasos') {
      ctx.addIssue({ code: 'custom', path: ['medidoHasta'], message: 'obligatorio para pasos' });
    }
    validarDetalleManual(d.tipo, d.detalle, ctx);
  });

export type NuevoRegistroBiometrico = z.output<typeof esquemaNuevoRegistro>;

/**
 * Cambio de un registro. De las mediciones sincronizadas o de equipos solo
 * se cambian la nota y la reserva; el valor es el del origen. La fecha no se
 * cambia: para corregirla se da de baja y se carga de nuevo.
 */
export const esquemaCambioRegistro = z
  .object({
    version: z.number().int().min(1).optional(),
    valor: z.number().finite().optional(),
    valorSecundario: z.number().finite().nullable().optional(),
    detalle: detalleLibre.optional(),
    nota: nota.optional(),
    esReservado: z.boolean().optional(),
  })
  .strict();

export type CambioRegistroBiometrico = z.output<typeof esquemaCambioRegistro>;

export const esquemaFiltroRegistros = z
  .object({
    desde: instante,
    hasta: instante,
    tipo: z.enum(TIPOS_BIOMETRICOS).optional(),
    origen: z.enum(ORIGENES_BIOMETRICOS).optional(),
    /** Incluir las mediciones repetidas que llegaron por otro origen. */
    incluirDuplicados: z.stringbool().default(false),
    limite: z.coerce.number().int().min(1).max(2000).default(500),
    /** Para seguir un listado: el `siguiente` de la página anterior. */
    cursor: z
      .string()
      .max(200)
      .regex(/^[A-Za-z0-9_-]+$/, 'cursor inválido')
      .optional(),
  })
  .strict()
  .refine(({ desde, hasta }) => Date.parse(hasta) > Date.parse(desde), { path: ['hasta'], message: 'debe ser posterior a desde' })
  .refine(({ desde, hasta }) => Date.parse(hasta) - Date.parse(desde) <= 31 * DIA_MS, {
    path: ['hasta'],
    message: 'la ventana es de hasta 31 días',
  });

export type FiltroRegistros = z.output<typeof esquemaFiltroRegistros>;

/** Resumen de un tipo en días locales, de `desde` a `hasta` inclusive (hasta 90 días). */
export const esquemaResumen = z
  .object({
    tipo: z.enum(TIPOS_BIOMETRICOS),
    desde: fecha.optional(),
    hasta: fecha.optional(),
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
  })
  .strict()
  .transform((f) => {
    const hasta = f.hasta ?? hoyEn(f.zonaHoraria);
    const desde = f.desde ?? new Date(Date.parse(hasta) - 13 * DIA_MS).toISOString().slice(0, 10);
    return { tipo: f.tipo, desde, hasta, zonaHoraria: f.zonaHoraria };
  })
  .refine((f) => f.desde <= f.hasta, { message: 'desde no puede ser posterior a hasta', path: ['desde'] })
  .refine((f) => Date.parse(f.hasta) - Date.parse(f.desde) <= 89 * DIA_MS, {
    message: 'hasta 90 días por consulta',
    path: ['hasta'],
  });

export type FiltroResumen = z.output<typeof esquemaResumen>;

// -----------------------------------------------------------------------------
// Sincronización con Apple Salud y Health Connect
// -----------------------------------------------------------------------------

export const MAXIMO_MUESTRAS = 500;
const MAXIMO_ELIMINADAS = 1000;

const lote = <T extends z.ZodType>(plataforma: 'healthkit' | 'health_connect', muestra: T) =>
  z
    .object({
      plataforma: z.literal(plataforma),
      /** Zona del teléfono: la de cada muestra si no trae la suya. */
      zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
      muestras: z.array(muestra).max(MAXIMO_MUESTRAS, `hasta ${MAXIMO_MUESTRAS} muestras por envío`).default([]),
      /** Identificadores que la plataforma informó como borrados. */
      eliminadas: z.array(texto(100)).max(MAXIMO_ELIMINADAS, `hasta ${MAXIMO_ELIMINADAS} por envío`).default([]),
    })
    .strict();

export const esquemaSincronizacion = z
  .discriminatedUnion('plataforma', [lote('healthkit', esquemaMuestraHealthKit), lote('health_connect', esquemaMuestraHealthConnect)])
  .refine((p) => p.muestras.length + p.eliminadas.length > 0, { message: 'el envío está vacío', path: ['muestras'] });

export type PedidoSincronizacion = z.output<typeof esquemaSincronizacion>;

// -----------------------------------------------------------------------------
// Equipos Bluetooth
// -----------------------------------------------------------------------------

export const SERVICIOS_BLUETOOTH = [
  'glucosa',
  'balanza',
  'composicion_corporal',
  'presion_arterial',
  'termometro',
  'frecuencia_cardiaca',
] as const;

export type ServicioBluetooth = (typeof SERVICIOS_BLUETOOTH)[number];

const datosEquipo = {
  nombre: texto(80),
  /** Identificador que da el sistema operativo al equipo (para reconocerlo). */
  identificadorLocal: texto(200).optional(),
  fabricante: texto(100).optional(),
  modelo: texto(100).optional(),
  numeroSerie: texto(100).optional(),
  firmware: texto(50).optional(),
  /** Usuario de la persona en un equipo multiusuario (balanzas, tensiómetros). */
  usuarioEquipo: z.number().int().min(0).max(254).optional(),
};

export const esquemaNuevoDispositivo = z.object({ servicio: z.enum(SERVICIOS_BLUETOOTH), ...datosEquipo }).strict();

export type NuevoDispositivo = z.output<typeof esquemaNuevoDispositivo>;

export const esquemaCambioDispositivo = z
  .object({
    nombre: datosEquipo.nombre.optional(),
    fabricante: texto(100).nullable().optional(),
    modelo: texto(100).nullable().optional(),
    numeroSerie: texto(100).nullable().optional(),
    firmware: texto(50).nullable().optional(),
    usuarioEquipo: z.number().int().min(0).max(254).nullable().optional(),
    /** Volver a pedir todos los registros del glucómetro (p. ej. si se reinició y su numeración volvió a empezar). */
    reiniciarSecuencia: z.literal(true).optional(),
  })
  .strict();

export type CambioDispositivo = z.output<typeof esquemaCambioDispositivo>;

const base64 = z
  .string()
  .max(700)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'debe estar en base64')
  .transform((valor) => Buffer.from(valor, 'base64'))
  .refine((datos) => datos.length >= 1 && datos.length <= 512, 'entre 1 y 512 bytes');

export const esquemaLecturas = z
  .object({
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
    lecturas: z
      .array(
        z
          .object({
            /** Característica GATT de la que llegó la notificación o indicación (UUID de 16 bits). */
            caracteristica: z.enum(CARACTERISTICAS_LECTURA),
            /** Valor tal como lo mandó el equipo. */
            datos: base64,
            /** Cuándo la recibió el teléfono (los equipos sin reloj no informan la hora). */
            recibidaEn: medidoEn,
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict();

export type PedidoLecturas = z.output<typeof esquemaLecturas>;
