import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';

export interface PatologiaCatalogo {
  id: string;
  codigo: string;
  nombre: string;
  esSensible: boolean;
}

/**
 * Consulta del catálogo de patologías para otros módulos (p. ej. medicación
 * vincula un tratamiento a una patología y cruza reglas medicamento-patología):
 * así no leen la tabla de este módulo.
 */
@Injectable()
export class CatalogoPatologias {
  /** Por código; 422 `patologia_no_encontrada` si no existe. */
  async exigir(trx: Trx, codigo: string): Promise<PatologiaCatalogo> {
    const patologia = (await this.porCodigos(trx, [codigo])).get(codigo);
    if (!patologia) {
      throw new UnprocessableEntityException({ codigo: 'patologia_no_encontrada' });
    }
    return patologia;
  }

  porCodigos(trx: Trx, codigos: string[]): Promise<Map<string, PatologiaCatalogo>> {
    return this.buscar(trx, 'codigo', codigos, (p) => p.codigo);
  }

  porIds(trx: Trx, ids: string[]): Promise<Map<string, PatologiaCatalogo>> {
    return this.buscar(trx, 'id', ids, (p) => p.id);
  }

  private async buscar(
    trx: Trx,
    columna: 'id' | 'codigo',
    valores: string[],
    clave: (p: PatologiaCatalogo) => string,
  ): Promise<Map<string, PatologiaCatalogo>> {
    const unicos = [...new Set(valores)];
    if (unicos.length === 0) return new Map();
    const filas = await trx
      .selectFrom('clinica.patologias')
      .select(['id', 'codigo', 'nombre', 'es_sensible as esSensible'])
      .where(columna, 'in', unicos)
      .execute();
    return new Map(filas.map((p) => [clave(p), p]));
  }
}
