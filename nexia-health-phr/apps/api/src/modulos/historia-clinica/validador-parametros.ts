import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Ajv, type ValidateFunction } from 'ajv';

interface PatologiaConEsquema {
  codigo: string;
  versionReglas: number;
  esquemaParametros: unknown;
}

/**
 * Valida los parámetros personales de un toggle contra el JSON Schema de su
 * patología (clinica.patologias.esquema_parametros) y completa los valores
 * por defecto. Los validadores compilados se guardan por (patología, versión
 * de reglas): una versión nueva del catálogo compila uno nuevo.
 */
@Injectable()
export class ValidadorParametros {
  private readonly ajv = new Ajv({ useDefaults: true, allErrors: true, strict: true });
  private readonly compilados = new Map<string, ValidateFunction>();

  /** Devuelve una copia con los valores por defecto aplicados; 422 si no cumple el esquema. */
  validar(patologia: PatologiaConEsquema, parametros: unknown): Record<string, unknown> {
    const copia = structuredClone(parametros ?? {}) as Record<string, unknown>;
    const validar = this.compilado(patologia);
    if (!validar(copia)) {
      throw new UnprocessableEntityException({
        codigo: 'datos_invalidos',
        errores: (validar.errors ?? []).map((error) => ({
          campo: ['parametros', ...error.instancePath.split('/').filter(Boolean), error.params?.additionalProperty]
            .filter(Boolean)
            .join('.'),
          mensaje: error.message ?? 'valor inválido',
        })),
      });
    }
    return copia;
  }

  /**
   * Igual que `validar`, pero para parámetros ya guardados: si un cambio de
   * esquema los dejó inválidos, se usan igual (con los valores por defecto
   * nuevos) en lugar de cortar el cálculo de las reglas.
   */
  conValoresPorDefecto(patologia: PatologiaConEsquema, parametros: unknown): Record<string, unknown> {
    const copia = structuredClone(parametros ?? {}) as Record<string, unknown>;
    this.compilado(patologia)(copia);
    return copia;
  }

  private compilado({ codigo, versionReglas, esquemaParametros }: PatologiaConEsquema): ValidateFunction {
    const clave = `${codigo}@${versionReglas}`;
    let validar = this.compilados.get(clave);
    if (!validar) {
      validar = this.ajv.compile(esquemaParametros as object);
      this.compilados.set(clave, validar);
    }
    return validar;
  }
}
