import { z } from 'zod';
import { uuid } from '../../nucleo/validacion/esquemas.js';
import { codigoPatologia } from '../historia-clinica/esquemas-historia.js';

export const ZONA_HORARIA_ARGENTINA = 'America/Argentina/Buenos_Aires';

/** Fecha de hoy en una zona horaria, 'AAAA-MM-DD'. */
export function hoyEn(zona: string, ahora = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona }).format(ahora);
}

const DIA_MS = 86_400_000;

const textoCorto = z.string().trim().min(1, 'obligatorio').max(200);
const version = z.number().int().min(1).optional();
const unicos = <T>(lista: T[]) => new Set(lista).size === lista.length;

export const codigoCatalogo = z.string().regex(/^[a-z0-9_]{2,60}$/, 'código inválido');

/** Zona horaria IANA (p. ej. America/Argentina/Buenos_Aires). Sin desplazamientos fijos: PostgreSQL invierte su signo. */
export const zonaHoraria = z
  .string()
  .max(64)
  .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/, 'debe ser una zona horaria IANA, p. ej. America/Argentina/Buenos_Aires')
  .refine((zona) => {
    try {
      new Intl.DateTimeFormat('es-AR', { timeZone: zona });
      return true;
    } catch {
      return false;
    }
  }, 'zona horaria desconocida');

/** Fecha de un tratamiento: puede ser futura (hasta un año). */
const fechaTratamiento = z.iso
  .date({ error: 'debe tener el formato AAAA-MM-DD' })
  .refine((fecha) => fecha >= '1900-01-01', 'fecha demasiado antigua')
  .refine((fecha) => fecha <= hoyEn(ZONA_HORARIA_ARGENTINA, new Date(Date.now() + 366 * DIA_MS)), 'a más de un año');

// -----------------------------------------------------------------------------
// Pauta (se guarda como jsonb; claves en snake_case, como los parámetros)
// -----------------------------------------------------------------------------
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'debe tener el formato HH:MM');
const horarios = z
  .array(hora)
  .min(1)
  .max(24)
  .refine(unicos, 'hay horarios repetidos')
  .transform((lista) => [...lista].sort());

export const esquemaPauta = z.discriminatedUnion('tipo', [
  /** Todos los días a estas horas. */
  z.object({ tipo: z.literal('diaria'), horarios }).strict(),
  /** Ciertos días de la semana (ISO: 1 = lunes … 7 = domingo). */
  z
    .object({
      tipo: z.literal('dias_semana'),
      dias: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .refine(unicos, 'hay días repetidos')
        .transform((lista) => [...lista].sort((a, b) => a - b)),
      horarios,
    })
    .strict(),
  /** Cada N días desde la fecha de inicio (p. ej. semanal = 7). */
  z.object({ tipo: z.literal('cada_dias'), cada: z.number().int().min(2).max(90), horarios }).strict(),
  /** Cada N horas desde una hora; N divide el día en partes iguales. */
  z
    .object({
      tipo: z.literal('cada_horas'),
      cada: z
        .number()
        .int()
        .refine((n) => [1, 2, 3, 4, 6, 8, 12].includes(n), 'debe ser 1, 2, 3, 4, 6, 8 o 12'),
      desde: hora,
    })
    .strict(),
  /** A demanda: sin agenda ni alarmas; límites opcionales para avisar. */
  z
    .object({
      tipo: z.literal('segun_necesidad'),
      maximo_diario: z.number().int().min(1).max(24).optional(),
      intervalo_minimo_horas: z.number().min(0.5).max(72).optional(),
    })
    .strict(),
]);

export type Pauta = z.infer<typeof esquemaPauta>;

// -----------------------------------------------------------------------------
// Tratamientos
// -----------------------------------------------------------------------------
export const UNIDADES_DOSIS = [
  'comprimido',
  'capsula',
  'gota',
  'ml',
  'mg',
  'g',
  'mcg',
  'ui',
  'aplicacion',
  'inhalacion',
  'sobre',
  'parche',
  'supositorio',
  'ampolla',
  'unidad',
] as const;

const cantidad = z
  .number()
  .max(100_000)
  .transform((n) => Math.round(n * 1000) / 1000)
  .refine((n) => n > 0, 'debe ser mayor que 0 (hasta 3 decimales)');

const esquemaDosis = z.object({ cantidad, unidad: z.enum(UNIDADES_DOSIS) }).strict();

const esquemaAlarmas = z
  .object({
    /** Las programa el dispositivo como notificaciones locales con "Tomado" y "Omitido". */
    activas: z.boolean(),
    /** Se repiten hasta que la persona responde. */
    repetirCadaMinutos: z.number().int().min(1).max(60),
    repeticionesMaximas: z.number().int().min(0).max(24),
  })
  .partial()
  .strict();

/** Qué se toma: exactamente uno. */
const camposMedicamento = {
  medicamentoId: uuid.optional(),
  /** Código del principio activo: prescripción por nombre genérico. */
  principioActivo: codigoCatalogo.optional(),
  /** Fuera del vademécum: no se validan sus interacciones. */
  nombreLibre: textoCorto.optional(),
};

function exigirUnMedicamento(datos: { medicamentoId?: string; principioActivo?: string; nombreLibre?: string }, ctx: z.RefinementCtx) {
  const indicados = [datos.medicamentoId, datos.principioActivo, datos.nombreLibre].filter((v) => v !== undefined).length;
  if (indicados !== 1) {
    ctx.addIssue({ code: 'custom', path: ['medicamentoId'], message: 'indicar uno solo: medicamentoId, principioActivo o nombreLibre' });
  }
}

export const esquemaNuevoTratamiento = z
  .object({
    ...camposMedicamento,
    dosis: esquemaDosis,
    pauta: esquemaPauta,
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
    /** Por defecto, hoy en la zona del tratamiento. */
    fechaInicio: fechaTratamiento.optional(),
    fechaFin: fechaTratamiento.nullable().optional(),
    indicaciones: z.string().trim().max(1000).nullable().optional(),
    prescriptor: textoCorto.nullable().optional(),
    /** Patología que trata; si es sensible, el tratamiento nace reservado. */
    patologia: codigoPatologia.nullable().optional(),
    alarmas: esquemaAlarmas.optional(),
    /** Avisar (al cuidador) si nadie registra la toma pasada la tolerancia. */
    avisarOmision: z.boolean().optional(),
    toleranciaMinutos: z.number().int().min(15).max(720).optional(),
    /** Por defecto: reservado si el principio activo o la patología son sensibles. */
    esReservado: z.boolean().optional(),
    /** Por defecto: lo contrario de esReservado. */
    compartirConIa: z.boolean().optional(),
    /** Claves de las alertas graves o contraindicadas que se aceptan (vienen en el 409). */
    confirmarInteracciones: z.array(z.string().min(1).max(300)).max(50).default([]),
  })
  .strict()
  .superRefine(exigirUnMedicamento);

export const esquemaCambioTratamiento = z
  .object({
    dosis: esquemaDosis.optional(),
    pauta: esquemaPauta.optional(),
    zonaHoraria: zonaHoraria.optional(),
    fechaInicio: fechaTratamiento.optional(),
    fechaFin: fechaTratamiento.nullable().optional(),
    indicaciones: z.string().trim().max(1000).nullable().optional(),
    prescriptor: textoCorto.nullable().optional(),
    patologia: codigoPatologia.nullable().optional(),
    alarmas: esquemaAlarmas.optional(),
    avisarOmision: z.boolean().optional(),
    toleranciaMinutos: z.number().int().min(15).max(720).optional(),
    esReservado: z.boolean().optional(),
    compartirConIa: z.boolean().optional(),
    version,
  })
  .strict();

export const MOTIVOS_FINALIZACION = ['completado', 'indicacion_profesional', 'efecto_adverso', 'decision_propia', 'otro'] as const;

export const esquemaFinalizacion = z.object({ motivo: z.enum(MOTIVOS_FINALIZACION), version }).strict();

export const esquemaFiltroTratamientos = z
  .object({ estado: z.enum(['vigentes', 'finalizados', 'todos']).default('vigentes') })
  .strict();

export const esquemaVerificacion = z.object(camposMedicamento).strict().superRefine(exigirUnMedicamento);

export type NuevoTratamiento = z.infer<typeof esquemaNuevoTratamiento>;
export type CambioTratamiento = z.infer<typeof esquemaCambioTratamiento>;
export type Verificacion = z.infer<typeof esquemaVerificacion>;

// -----------------------------------------------------------------------------
// Agenda, tomas y adherencia
// -----------------------------------------------------------------------------
const instante = z.iso.datetime({ offset: true, error: 'debe ser una fecha y hora ISO 8601 con zona' });

const ventana = (maximoDias: number) =>
  z
    .object({ desde: instante, hasta: instante })
    .strict()
    .refine(({ desde, hasta }) => Date.parse(hasta) > Date.parse(desde), { path: ['hasta'], message: 'debe ser posterior a desde' })
    .refine(({ desde, hasta }) => Date.parse(hasta) - Date.parse(desde) <= maximoDias * DIA_MS, {
      path: ['hasta'],
      message: `la ventana es de hasta ${maximoDias} días`,
    });

export const esquemaVentanaAgenda = ventana(31);
export const esquemaVentanaAdherencia = ventana(366);

export const MOTIVOS_OMISION = ['olvido', 'efecto_adverso', 'sin_medicacion', 'indicacion_profesional', 'otro'] as const;

const nota = z.string().trim().max(500).nullable();

export const esquemaNuevaToma = z
  .object({
    tratamientoId: uuid,
    /** Horario de la agenda al que responde; sin él, toma a demanda o fuera de agenda. */
    programadaPara: instante.optional(),
    estado: z.enum(['tomada', 'omitida']),
    /** Por defecto, ahora. */
    tomadaEn: instante.optional(),
    /** Por defecto, la dosis indicada en ese momento. */
    dosisCantidad: cantidad.optional(),
    motivoOmision: z.enum(MOTIVOS_OMISION).optional(),
    nota: nota.optional(),
  })
  .strict()
  .superRefine((datos, ctx) => {
    if (datos.estado === 'omitida') {
      if (datos.tomadaEn !== undefined) ctx.addIssue({ code: 'custom', path: ['tomadaEn'], message: 'una toma omitida no tiene hora' });
      if (datos.dosisCantidad !== undefined) ctx.addIssue({ code: 'custom', path: ['dosisCantidad'], message: 'una toma omitida no tiene dosis' });
      if (datos.programadaPara === undefined) {
        ctx.addIssue({ code: 'custom', path: ['programadaPara'], message: 'solo se omite un horario de la agenda' });
      }
    } else if (datos.motivoOmision !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['motivoOmision'], message: 'solo para tomas omitidas' });
    }
  });

export const esquemaCambioToma = z
  .object({
    estado: z.enum(['tomada', 'omitida']).optional(),
    tomadaEn: instante.optional(),
    dosisCantidad: cantidad.optional(),
    motivoOmision: z.enum(MOTIVOS_OMISION).nullable().optional(),
    nota: nota.optional(),
    version,
  })
  .strict();

export const esquemaFiltroTomas = z
  .object({
    tratamientoId: uuid.optional(),
    desde: instante.optional(),
    hasta: instante.optional(),
    limite: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();

export type NuevaToma = z.infer<typeof esquemaNuevaToma>;
export type CambioToma = z.infer<typeof esquemaCambioToma>;

// -----------------------------------------------------------------------------
// Vademécum
// -----------------------------------------------------------------------------

/** GTIN-8, 12, 13 o 14 con dígito verificador GS1 (módulo 10), igual que vademecum.gtin_valido. */
export function gtinValido(gtin: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(gtin)) return false;
  const suma = [...gtin.padStart(14, '0')].reduce((total, digito, i) => total + Number(digito) * (i % 2 === 0 ? 3 : 1), 0);
  return suma % 10 === 0;
}

export const esquemaBusquedaMedicamentos = z
  .object({
    /** Nombre comercial o principio activo (al menos 3 letras). */
    q: z.string().trim().min(3, 'al menos 3 caracteres').max(100).optional(),
    /** Código de barras de la caja. */
    gtin: z
      .string()
      .regex(/^(\d{8}|\d{12,14})$/, 'GTIN de 8, 12, 13 o 14 dígitos')
      .refine(gtinValido, 'dígito verificador incorrecto')
      .optional(),
    limite: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine((f) => (f.q === undefined) !== (f.gtin === undefined), { path: ['q'], message: 'indicar q o gtin (uno solo)' });

export const esquemaBusquedaPrincipios = z
  .object({
    q: z.string().trim().min(2, 'al menos 2 caracteres').max(100),
    limite: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
