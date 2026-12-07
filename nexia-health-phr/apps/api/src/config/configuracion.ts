import { z } from 'zod';

/**
 * Variables de entorno validadas al arrancar: si falta algo, la API no levanta.
 * Los secretos (credenciales de base, claves KMS) llegan desde el gestor de
 * secretos del proveedor cloud, nunca desde el repositorio.
 */
export const esquemaConfiguracion = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PUERTO: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  AUTH_JWKS_URL: z.url({ protocol: /^https?$/ }),
  AUTH_EMISOR: z.string().min(1),
  AUTH_AUDIENCIA: z.string().min(1),

  CORS_ORIGENES: z
    .string()
    .default('')
    .transform((valor) => valor.split(',').map((o) => o.trim()).filter(Boolean)),
});

export type Configuracion = z.infer<typeof esquemaConfiguracion>;

export function validarConfiguracion(entorno: Record<string, unknown>): Configuracion {
  const resultado = esquemaConfiguracion.safeParse(entorno);
  if (!resultado.success) {
    throw new Error(`Configuración inválida:\n${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}
