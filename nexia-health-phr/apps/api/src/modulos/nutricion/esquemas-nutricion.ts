import { z } from 'zod';
import { gtin, uuid } from '../../nucleo/validacion/esquemas.js';
import { hoyEn, ZONA_HORARIA_ARGENTINA, zonaHoraria } from '../medicacion/esquemas-medicacion.js';
import { esquemaFicha } from './fichas.js';
import { NUTRIENTES } from './nutrientes.js';

const DIA_MS = 86_400_000;
const limite = (maximo: number, porDefecto: number) => z.coerce.number().int().min(1).max(maximo).default(porDefecto);
const fecha = z.iso.date({ error: 'debe tener el formato AAAA-MM-DD' });

// -----------------------------------------------------------------------------
// Base de alimentos y comunidad
// -----------------------------------------------------------------------------

export const esquemaBusquedaProductos = z
  .object({
    gtin: gtin.optional(),
    q: z.string().trim().min(2, 'al menos 2 caracteres').max(100).optional(),
    limite: limite(50, 20),
  })
  .strict()
  .refine((f) => (f.gtin === undefined) !== (f.q === undefined), 'indicar gtin o q (uno de los dos)');

export const esquemaConfirmacion = z.object({ version: z.number().int().min(1) }).strict();

export const esquemaPropuesta = z.object({ gtin, ficha: esquemaFicha }).strict();

export const esquemaFiltroPropuestas = z.object({ gtin: gtin.optional(), limite: limite(50, 20) }).strict();

export const esquemaVoto = z.object({ aFavor: z.boolean() }).strict();

// -----------------------------------------------------------------------------
// Escáneres
// -----------------------------------------------------------------------------

/** Para analizar sin foto, el nombre no hace falta. */
const fichaAnalisis = esquemaFicha.extend({ nombre: z.string().trim().min(1).max(200).nullable().default(null) });

export const esquemaAnalisis = z.union([
  z.object({ gtin }).strict(),
  z.object({ productoId: uuid }).strict(),
  z.object({ ficha: fichaAnalisis }).strict(),
]);

export type PedidoAnalisis = z.output<typeof esquemaAnalisis>;

/** El código que escaneó la app junto con la foto de la etiqueta (opcional). */
export const esquemaLecturaEtiquetaQuery = z.object({ gtin: gtin.optional() }).strict();

// -----------------------------------------------------------------------------
// Diario nutricional
// -----------------------------------------------------------------------------

export const MOMENTOS_COMIDA = ['desayuno', 'almuerzo', 'merienda', 'cena', 'colacion'] as const;
export const ORIGENES_REGISTRO = ['manual', 'codigo_barras', 'etiqueta', 'foto_plato'] as const;
export const UNIDADES_CANTIDAD = ['g', 'ml', 'porcion', 'unidad'] as const;

const cantidadNutriente = z.number().min(0).max(100_000);

/** Un valor exacto (se guarda como rango de un punto) o un rango estimado. */
const rangoEntrada = z.union([
  cantidadNutriente.transform((valor) => ({ min: valor, max: valor })),
  z
    .object({ min: cantidadNutriente, max: cantidadNutriente })
    .strict()
    .refine((r) => r.min <= r.max, 'min no puede superar a max'),
]);

const nutrientesDiario = z.partialRecord(z.enum(NUTRIENTES), rangoEntrada);

/** Momento del consumo: hasta un día en el futuro (zonas horarias) y desde 1900. */
const consumidoEn = z.iso
  .datetime({ offset: true, error: 'debe ser una fecha y hora ISO 8601 con zona, p. ej. 2026-12-08T13:30:00-03:00' })
  .refine((valor) => new Date(valor).getTime() <= Date.now() + DIA_MS, 'no puede ser futura')
  .refine((valor) => new Date(valor).getUTCFullYear() >= 1900, 'fecha demasiado antigua');

const descripcion = z.string().trim().min(1).max(300);
const nota = z.string().trim().max(500).nullable();
const ambasONinguna = (d: { cantidad?: number | null; unidad?: string | null }) =>
  (d.cantidad === undefined) === (d.unidad === undefined) && (d.cantidad === null) === (d.unidad === null);

export const esquemaNuevoRegistro = z
  .object({
    consumidoEn,
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
    momento: z.enum(MOMENTOS_COMIDA).nullable().default(null),
    descripcion: descripcion.optional(),
    origen: z.enum(ORIGENES_REGISTRO).optional(),
    /** Con producto y cantidad, los nutrientes se calculan con la ficha (no se envían). */
    productoId: uuid.optional(),
    cantidad: z.number().positive().max(10_000).optional(),
    unidad: z.enum(UNIDADES_CANTIDAD).optional(),
    nutrientes: nutrientesDiario.optional(),
    nota: nota.default(null),
    esReservado: z.boolean().default(false),
  })
  .strict()
  .refine(ambasONinguna, { message: 'cantidad y unidad van juntas', path: ['cantidad'] })
  .refine((d) => d.productoId !== undefined || d.descripcion !== undefined, {
    message: 'obligatoria si no se indica un producto',
    path: ['descripcion'],
  })
  .refine((d) => d.productoId === undefined || d.nutrientes === undefined, {
    message: 'con un producto, los nutrientes se calculan con su ficha',
    path: ['nutrientes'],
  })
  .refine((d) => d.productoId === undefined || d.origen === undefined || ['codigo_barras', 'etiqueta'].includes(d.origen), {
    message: 'un registro con producto viene del código de barras o de la etiqueta',
    path: ['origen'],
  })
  .refine((d) => d.productoId !== undefined || !['codigo_barras', 'etiqueta'].includes(d.origen ?? ''), {
    message: 'requiere productoId',
    path: ['origen'],
  });

export type NuevoRegistro = z.output<typeof esquemaNuevoRegistro>;

export const esquemaCambioRegistro = z
  .object({
    version: z.number().int().min(1).optional(),
    consumidoEn: consumidoEn.optional(),
    zonaHoraria: zonaHoraria.optional(),
    momento: z.enum(MOMENTOS_COMIDA).nullable().optional(),
    descripcion: descripcion.optional(),
    cantidad: z.number().positive().max(10_000).nullable().optional(),
    unidad: z.enum(UNIDADES_CANTIDAD).nullable().optional(),
    nutrientes: nutrientesDiario.optional(),
    nota: nota.optional(),
    esReservado: z.boolean().optional(),
  })
  .strict()
  .refine(ambasONinguna, { message: 'cantidad y unidad van juntas', path: ['cantidad'] });

export type CambioRegistro = z.output<typeof esquemaCambioRegistro>;

export const esquemaFiltroDiario = z
  .object({
    desde: fecha.optional(),
    hasta: fecha.optional(),
    zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA),
  })
  .strict()
  .transform((f) => {
    const hasta = f.hasta ?? hoyEn(f.zonaHoraria);
    return { desde: f.desde ?? hasta, hasta, zonaHoraria: f.zonaHoraria };
  })
  .refine((f) => f.desde <= f.hasta, { message: 'desde no puede ser posterior a hasta', path: ['desde'] })
  .refine((f) => Date.parse(f.hasta) - Date.parse(f.desde) <= 30 * DIA_MS, {
    message: 'hasta 31 días por consulta',
    path: ['hasta'],
  });

export const esquemaResumenDiario = z
  .object({ fecha: fecha.optional(), zonaHoraria: zonaHoraria.default(ZONA_HORARIA_ARGENTINA) })
  .strict()
  .transform((f) => ({ fecha: f.fecha ?? hoyEn(f.zonaHoraria), zonaHoraria: f.zonaHoraria }));
