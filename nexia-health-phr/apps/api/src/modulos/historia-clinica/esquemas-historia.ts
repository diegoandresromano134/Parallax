import { z } from 'zod';
import { uuid } from '../../nucleo/validacion/esquemas.js';
import { hoyEnArgentina } from '../cuentas/reglas-edad.js';

/** Fecha de la historia clínica: 'AAAA-MM-DD', desde 1900 y no posterior a hoy (hora argentina). */
export const fechaClinica = z.iso
  .date({ error: 'debe tener el formato AAAA-MM-DD' })
  .refine((fecha) => fecha >= '1900-01-01', 'fecha demasiado antigua')
  .refine((fecha) => fecha <= hoyEnArgentina(), 'no puede ser futura');

const textoCorto = z.string().trim().min(1, 'obligatorio').max(200);
const textoLargo = z.string().trim().max(4000);

/** Versión conocida por el cliente (bloqueo optimista): si no coincide, 409 conflicto_de_version. */
const version = z.number().int().min(1).optional();

// -----------------------------------------------------------------------------
// Cronicidad (toggles)
// -----------------------------------------------------------------------------
export const codigoPatologia = z.string().regex(/^[a-z0-9_]{2,60}$/, 'código de patología inválido');

export const esquemaCronicidad = z
  .object({
    /** El toggle. Por defecto, true al crear. */
    activo: z.boolean().optional(),
    estadoClinico: z.enum(['sospecha', 'confirmada', 'en_remision', 'resuelta']).optional(),
    severidad: z.enum(['leve', 'moderada', 'severa']).nullable().optional(),
    fechaDiagnostico: fechaClinica.nullable().optional(),
    /** Parámetros personales; se validan con el JSON Schema de la patología. */
    parametros: z.record(z.string(), z.unknown()).optional(),
    /** Por defecto, el de la patología (las sensibles nacen reservadas). */
    esReservado: z.boolean().optional(),
    /** Por defecto, false en las patologías sensibles y true en el resto. */
    compartirConIa: z.boolean().optional(),
    notas: textoLargo.nullable().optional(),
    version,
  })
  .strict();

export type DatosCronicidad = z.infer<typeof esquemaCronicidad>;

// -----------------------------------------------------------------------------
// Eventos médicos
// -----------------------------------------------------------------------------
export const TIPOS_EVENTO = ['cirugia', 'internacion', 'vacuna', 'accidente', 'consulta', 'diagnostico', 'otro'] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

/** Datos propios de cada tipo de evento (claves en snake_case, como los parámetros). */
export const DETALLES_POR_TIPO: Record<TipoEvento, z.ZodType<Record<string, unknown>>> = {
  vacuna: z
    .object({
      dosis: z.string().trim().min(1).max(60).optional(),
      lote: z.string().trim().min(1).max(60).optional(),
    })
    .strict(),
  cirugia: z.object({ anestesia: z.enum(['general', 'regional', 'local', 'sedacion']).optional() }).strict(),
  internacion: z.object({ terapia_intensiva: z.boolean().optional() }).strict(),
  accidente: z.object({}).strict(),
  consulta: z.object({}).strict(),
  diagnostico: z.object({}).strict(),
  otro: z.object({}).strict(),
};

const camposEvento = {
  tipo: z.enum(TIPOS_EVENTO),
  titulo: textoCorto,
  /** Primer día del período si la precisión es mes o año (p. ej. 2015-01-01 con precisión anio). */
  fecha: fechaClinica,
  precisionFecha: z.enum(['dia', 'mes', 'anio']),
  fechaFin: fechaClinica.nullable(),
  descripcion: textoLargo.nullable(),
  profesional: textoCorto.nullable(),
  institucion: textoCorto.nullable(),
  detalles: z.record(z.string(), z.unknown()),
  /** Código de la patología relacionada; si es sensible, el evento nace reservado. */
  patologia: codigoPatologia.nullable(),
  esReservado: z.boolean(),
};

export const esquemaNuevoEvento = z
  .object({
    ...camposEvento,
    precisionFecha: camposEvento.precisionFecha.default('dia'),
    fechaFin: camposEvento.fechaFin.optional(),
    descripcion: camposEvento.descripcion.optional(),
    profesional: camposEvento.profesional.optional(),
    institucion: camposEvento.institucion.optional(),
    detalles: camposEvento.detalles.default({}),
    patologia: camposEvento.patologia.optional(),
    esReservado: camposEvento.esReservado.optional(),
  })
  .strict();

export const esquemaCambioEvento = z
  .object({
    tipo: camposEvento.tipo.optional(),
    titulo: camposEvento.titulo.optional(),
    fecha: camposEvento.fecha.optional(),
    precisionFecha: camposEvento.precisionFecha.optional(),
    fechaFin: camposEvento.fechaFin.optional(),
    descripcion: camposEvento.descripcion.optional(),
    profesional: camposEvento.profesional.optional(),
    institucion: camposEvento.institucion.optional(),
    detalles: camposEvento.detalles.optional(),
    patologia: camposEvento.patologia.optional(),
    esReservado: camposEvento.esReservado.optional(),
    version,
  })
  .strict();

export type NuevoEvento = z.infer<typeof esquemaNuevoEvento>;
export type CambioEvento = z.infer<typeof esquemaCambioEvento>;

export const esquemaFiltroEventos = z
  .object({
    tipo: z.enum(TIPOS_EVENTO).optional(),
    desde: z.iso.date().optional(),
    hasta: z.iso.date().optional(),
  })
  .strict();

// -----------------------------------------------------------------------------
// Estudios
// -----------------------------------------------------------------------------
export const TIPOS_ESTUDIO = ['laboratorio', 'imagen', 'informe', 'receta', 'certificado', 'otro'] as const;

/** Formatos admitidos (la base tiene la misma lista). */
export const TIPOS_CONTENIDO = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/webp',
  'application/dicom',
] as const;

export const TAMANIO_MAXIMO_ESTUDIO = 50 * 1024 * 1024;

const nombreArchivo = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((nombre) => !/[/\\\u0000-\u001f\u007f]/.test(nombre), 'no puede contener barras ni caracteres de control');

export const esquemaNuevoEstudio = z
  .object({
    tipo: z.enum(TIPOS_ESTUDIO),
    titulo: textoCorto,
    fechaEstudio: fechaClinica.nullable().optional(),
    descripcion: textoLargo.nullable().optional(),
    eventoId: uuid.nullable().optional(),
    /** Por defecto, el del evento vinculado. Nunca menos reservado que su evento. */
    esReservado: z.boolean().optional(),
    archivo: z
      .object({
        nombre: nombreArchivo,
        tipoContenido: z.enum(TIPOS_CONTENIDO),
        tamanioBytes: z.number().int().min(1).max(TAMANIO_MAXIMO_ESTUDIO, 'el máximo es 50 MiB'),
        /** SHA-256 del archivo en hexadecimal: el almacenamiento rechaza otro contenido. */
        sha256: z
          .string()
          .regex(/^[0-9a-fA-F]{64}$/, 'debe ser un SHA-256 en hexadecimal')
          .transform((hex) => hex.toLowerCase()),
      })
      .strict(),
  })
  .strict();

export const esquemaCambioEstudio = z
  .object({
    tipo: z.enum(TIPOS_ESTUDIO).optional(),
    titulo: textoCorto.optional(),
    fechaEstudio: fechaClinica.nullable().optional(),
    descripcion: textoLargo.nullable().optional(),
    eventoId: uuid.nullable().optional(),
    esReservado: z.boolean().optional(),
    version,
  })
  .strict();

export type NuevoEstudio = z.infer<typeof esquemaNuevoEstudio>;
export type CambioEstudio = z.infer<typeof esquemaCambioEstudio>;

export const esquemaFiltroEstudios = z
  .object({
    tipo: z.enum(TIPOS_ESTUDIO).optional(),
    eventoId: uuid.optional(),
  })
  .strict();

export const esquemaDescarga = z
  .object({ disposicion: z.enum(['inline', 'attachment']).default('inline') })
  .strict();

export const esquemaLimite = z
  .object({ limite: z.coerce.number().int().min(1).max(200).default(50) })
  .strict();
