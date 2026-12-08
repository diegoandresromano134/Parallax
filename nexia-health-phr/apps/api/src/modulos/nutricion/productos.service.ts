import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { Ficha } from './fichas.js';
import type { Sello } from './nutrientes.js';

export interface Producto extends Ficha {
  id: string;
  gtin: string;
  nombre: string;
  fuente: 'semilla' | 'open_food_facts' | 'comunidad';
  /** provisorio: datos sin confirmar; verificado: dos personas confirmaron esta versión. */
  estado: 'provisorio' | 'verificado';
  confirmaciones: number;
  version: number;
  actualizadoEn: Date;
  /** Obligatoria para los datos de Open Food Facts (licencia ODbL). */
  atribucion: { fuente: string; licencia: string; url: string } | null;
}

type FilaProducto = Omit<Producto, 'atribucion'> & { fuenteId: string | null };

const COLUMNAS = sql`
  p.id,
  p.gtin,
  p.nombre,
  p.marca,
  p.es_liquido as "esLiquido",
  p.porcion_cantidad::float8 as "porcionCantidad",
  p.porcion_descripcion as "porcionDescripcion",
  p.ingredientes,
  p.alergenos,
  p.trazas,
  p.sin_tacc as "sinTacc",
  p.sellos::text[] as sellos,
  p.nutrientes,
  p.fuente,
  p.fuente_id as "fuenteId",
  p.estado,
  p.confirmaciones,
  p.version,
  p.actualizado_en as "actualizadoEn"`;

function aProducto({ fuenteId, ...fila }: FilaProducto): Producto {
  return {
    ...fila,
    sellos: fila.sellos as Sello[],
    atribucion:
      fila.fuente === 'open_food_facts'
        ? {
            fuente: 'Open Food Facts',
            licencia: 'ODbL 1.0',
            url: `https://world.openfoodfacts.org/product/${fuenteId ?? fila.gtin}`,
          }
        : null,
  };
}

/**
 * Base nutricional de alimentos envasados: dato de referencia, sin datos de
 * personas. Se lee sin contexto de usuario.
 */
@Injectable()
export class ProductosService {
  constructor(private readonly db: ContextoDb) {}

  /** Por código de barras: EAN-13 y el mismo código con ceros adelante son el mismo producto. */
  async porGtin(gtin: string, trx?: Trx, bloquear = false): Promise<Producto | null> {
    const { rows } = await sql<FilaProducto>`
      select ${COLUMNAS}
        from nutricion.productos p
       where lpad(p.gtin, 14, '0') = lpad(${gtin}, 14, '0')
       ${bloquear ? sql`for update` : sql``}`.execute(trx ?? this.db.sistema);
    return rows[0] ? aProducto(rows[0]) : null;
  }

  async obtener(id: string, trx?: Trx, bloquear = false): Promise<Producto> {
    const { rows } = await sql<FilaProducto>`
      select ${COLUMNAS}
        from nutricion.productos p
       where p.id = ${id}
       ${bloquear ? sql`for update` : sql``}`.execute(trx ?? this.db.sistema);
    if (!rows[0]) {
      throw new NotFoundException({ codigo: 'producto_no_encontrado' });
    }
    return aProducto(rows[0]);
  }

  /** Por nombre o marca, sin acentos y tolerante a errores de tipeo; primero los que empiezan igual. */
  async buscar(texto: string, limite: number): Promise<Producto[]> {
    const { rows } = await sql<FilaProducto>`
      with q as (select vademecum.normalizar(${texto}) as t)
      select ${COLUMNAS}
        from nutricion.productos p, q
       where q.t <> ''
         and (p.nombre_normalizado like '%' || q.t || '%' or q.t operator(public.<%) p.nombre_normalizado)
       order by p.nombre_normalizado like q.t || '%' desc,
                public.word_similarity(q.t, p.nombre_normalizado) desc,
                p.estado = 'verificado' desc,
                p.nombre,
                p.id
       limit ${limite}`.execute(this.db.sistema);
    return rows.map(aProducto);
  }
}
