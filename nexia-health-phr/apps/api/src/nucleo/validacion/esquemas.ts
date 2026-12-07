import { z } from 'zod';

/** Esquemas reutilizables. Los mensajes van en castellano: los ve la app. */

export const uuid = z.uuid({ error: 'debe ser un identificador válido' });

export const email = z
  .email({ error: 'email inválido' })
  .max(254)
  .transform((valor) => valor.toLowerCase());

export const nombrePropio = z.string().trim().min(1, 'obligatorio').max(100);

/** Fecha calendario 'AAAA-MM-DD' (sin hora ni zona), no futura y desde 1900. */
export const fechaPasada = z.iso
  .date({ error: 'debe tener el formato AAAA-MM-DD' })
  .refine((fecha) => fecha >= '1900-01-01', 'fecha demasiado antigua')
  .refine((fecha) => fecha <= new Date().toISOString().slice(0, 10), 'no puede ser futura');

export const sexoBiologico = z.enum(['femenino', 'masculino', 'intersexual', 'no_informado']);

export const parentesco = z.enum([
  'conyuge',
  'hijo_a',
  'padre_madre',
  'hermano_a',
  'abuelo_a',
  'nieto_a',
  'otro_familiar',
  'cuidador_a',
  'otro',
]);

/** Parámetro de ruta con un UUID. */
export const conUuid = { schema: uuid };
