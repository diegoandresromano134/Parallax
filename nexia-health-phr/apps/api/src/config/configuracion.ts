import { z } from 'zod';

/** Texto opcional: una variable vacía en el .env cuenta como ausente. */
const textoOpcional = z
  .string()
  .optional()
  .transform((valor) => valor?.trim() || undefined);

/** Clave simétrica de 256 bits en base64 (p. ej. `openssl rand -base64 32`). */
const claveBase64 = z
  .string()
  .refine((valor) => Buffer.from(valor, 'base64').length === 32, 'debe ser una clave de 32 bytes en base64');

/**
 * Variables de entorno validadas al arrancar: si falta algo, la API no levanta.
 * Los secretos (credenciales de base, claves, token de Mercado Pago) llegan
 * desde AWS Secrets Manager en producción, nunca desde el repositorio.
 */
export const esquemaConfiguracion = z
  .object({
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

    /** Base de los enlaces que se comparten (invitaciones) y de las vueltas del checkout. */
    URL_PUBLICA_APP: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, '')),

    /**
     * Cifrado de campos de identidad (documento). En producción el adaptador
     * usa AWS KMS; estas claves locales sirven para desarrollo y pruebas.
     */
    CIFRADO_CLAVE_DATOS: claveBase64,
    CIFRADO_CLAVE_INDICE: claveBase64,

    /** Mercado Pago. Sin token, los endpoints de pago responden 503 pagos_no_configurados. */
    PAGOS_MP_ACCESS_TOKEN: textoOpcional,
    PAGOS_MP_WEBHOOK_SECRETO: textoOpcional,

    /**
     * Repositorio de estudios en S3. Sin bucket, las operaciones con archivos
     * responden 503 almacenamiento_no_configurado. Las credenciales salen de la
     * cadena por defecto de AWS (rol IAM en producción, AWS_* en desarrollo).
     */
    ALMACEN_S3_BUCKET: textoOpcional,
    ALMACEN_S3_REGION: z.string().min(1).default('sa-east-1'),
    /** Solo para servicios compatibles con S3 (MinIO, LocalStack) en desarrollo. */
    ALMACEN_S3_ENDPOINT: textoOpcional.pipe(z.url({ protocol: /^https?$/ }).optional()),
    ALMACEN_S3_FORZAR_RUTA: z.stringbool().default(false),
    /** Vigencia de las URLs firmadas de carga y descarga. */
    ALMACEN_URL_VIGENCIA_SEGUNDOS: z.coerce.number().int().min(60).max(900).default(300),

    /**
     * Proveedor de IA (Claude en Amazon Bedrock, dentro de la cuenta de AWS).
     * Sin proveedor, las funciones con IA (lectura de etiquetas por foto,
     * estimación de platos) responden 503 ia_no_configurada; el análisis
     * determinista sigue funcionando.
     */
    IA_PROVEEDOR: z.enum(['ninguno', 'bedrock']).default('ninguno'),
    IA_BEDROCK_REGION: textoOpcional,
    IA_BEDROCK_MODELO: z.string().min(1).default('anthropic.claude-opus-5-5'),
    /**
     * Modelo que responde cuando el principal declina una solicitud (filtro de
     * seguridad). Vacío: se informa el rechazo (422 ia_no_analizo_la_imagen).
     * La tarifa de créditos se busca por el modelo que efectivamente respondió.
     */
    IA_BEDROCK_MODELO_RESPALDO: z
      .string()
      .optional()
      .transform((valor) => (valor === undefined ? 'anthropic.claude-opus-4-8' : valor.trim() || undefined)),

    /**
     * Identificadores de las apps de Nexia (bundle de iOS, paquete de Android),
     * separados por comas. Lo que esas apps escribieron en Apple Salud o
     * Health Connect se descarta al sincronizar: ya está guardado con su
     * origen real (carga manual o equipo Bluetooth).
     */
    BIOMETRIA_APPS_PROPIAS: z
      .string()
      .default('')
      .transform((valor) => valor.split(',').map((a) => a.trim()).filter(Boolean)),

    /** Tareas periódicas (vencimientos, reservas, purga de archivos). Una sola instancia las ejecuta por vez. */
    TAREAS_PROGRAMADAS: z.stringbool().default(true),
  })
  .superRefine((config, ctx) => {
    if (config.IA_PROVEEDOR === 'bedrock' && !config.IA_BEDROCK_REGION) {
      ctx.addIssue({ code: 'custom', path: ['IA_BEDROCK_REGION'], message: 'obligatoria con IA_PROVEEDOR=bedrock' });
    }
    if (config.NODE_ENV !== 'production') {
      return;
    }
    for (const clave of ['PAGOS_MP_ACCESS_TOKEN', 'PAGOS_MP_WEBHOOK_SECRETO', 'ALMACEN_S3_BUCKET'] as const) {
      if (!config[clave]) {
        ctx.addIssue({ code: 'custom', path: [clave], message: 'obligatoria en producción' });
      }
    }
    if (config.ALMACEN_S3_ENDPOINT) {
      ctx.addIssue({ code: 'custom', path: ['ALMACEN_S3_ENDPOINT'], message: 'en producción se usa S3 de AWS' });
    }
    if (config.CIFRADO_CLAVE_DATOS === config.CIFRADO_CLAVE_INDICE) {
      ctx.addIssue({ code: 'custom', path: ['CIFRADO_CLAVE_INDICE'], message: 'debe ser distinta de CIFRADO_CLAVE_DATOS' });
    }
  });

export type Configuracion = z.infer<typeof esquemaConfiguracion>;

export function validarConfiguracion(entorno: Record<string, unknown>): Configuracion {
  const resultado = esquemaConfiguracion.safeParse(entorno);
  if (!resultado.success) {
    throw new Error(`Configuración inválida:\n${z.prettifyError(resultado.error)}`);
  }
  return resultado.data;
}
