import { StandardSchemaValidationPipe, UnprocessableEntityException } from '@nestjs/common';

/**
 * Validación global con los esquemas Zod declarados en cada parámetro
 * (`@Body({ schema })`, `@Param('id', { schema })`). Responde 422 con la
 * lista de campos inválidos, sin devolver los valores recibidos.
 */
export function crearPipeValidacion(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (problemas) =>
      new UnprocessableEntityException({
        codigo: 'datos_invalidos',
        errores: problemas.map((problema) => ({
          campo: (problema.path ?? [])
            .map((parte) => (typeof parte === 'object' ? parte.key : parte))
            .map(String)
            .join('.'),
          mensaje: problema.message,
        })),
      }),
  });
}
