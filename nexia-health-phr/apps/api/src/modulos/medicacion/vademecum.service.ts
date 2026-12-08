import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';

export interface MedicamentoVademecum {
  id: string;
  nombreComercial: string;
  laboratorio: string | null;
  formaFarmaceutica: string;
  concentracion: string | null;
  presentacion: string | null;
  viaAdministracion: string | null;
  gtin: string | null;
  certificadoAnmat: string | null;
  troquel: string | null;
  condicionVenta: string | null;
  /** Excipientes de declaración relevante; null = sin datos. */
  excipientes: string[] | null;
  comercializado: boolean;
  fuente: string;
  principios: { codigo: string; nombre: string; cantidad: number | null; unidad: string | null; clases: string[] }[];
}

const COLUMNAS_MEDICAMENTO = sql`
  m.id,
  m.nombre_comercial as "nombreComercial",
  m.laboratorio,
  m.forma_farmaceutica as "formaFarmaceutica",
  m.concentracion,
  m.presentacion,
  m.via_administracion as "viaAdministracion",
  m.gtin,
  m.certificado_anmat as "certificadoAnmat",
  m.troquel,
  m.condicion_venta as "condicionVenta",
  m.excipientes,
  m.comercializado,
  m.fuente,
  coalesce((
    select json_agg(json_build_object(
             'codigo', pd.codigo, 'nombre', pd.nombre, 'cantidad', c.cantidad::float8, 'unidad', c.unidad, 'clases', pd.clases)
             order by pd.nombre)
      from vademecum.componentes c
      join vademecum.principios_detalle pd on pd.id = c.principio_id
     where c.medicamento_id = m.id
  ), '[]'::json) as principios`;

/**
 * Buscador del vademécum: por nombre comercial o principio activo (sin
 * acentos y tolerante a errores de tipeo) o por el código de barras de la caja.
 * Es dato de referencia: se lee sin contexto de usuario. Requiere sesión, porque
 * las bases licenciadas no permiten publicar su contenido.
 */
@Injectable()
export class VademecumService {
  constructor(private readonly db: ContextoDb) {}

  /**
   * Presentaciones comercializadas cuyo nombre comercial o alguno de sus
   * principios activos coincide con el texto; primero las que empiezan igual.
   * Las dos ramas usan los índices de trigramas (LIKE y `<%`).
   */
  async buscarPorNombre(texto: string, limite: number): Promise<MedicamentoVademecum[]> {
    const { rows } = await sql<MedicamentoVademecum>`
      with q as (select vademecum.normalizar(${texto}) as t),
      por_nombre as (
        select m.id,
               public.word_similarity(q.t, m.nombre_normalizado) as similitud,
               m.nombre_normalizado like q.t || '%' as prefijo
          from vademecum.medicamentos m, q
         where q.t <> ''
           and (m.nombre_normalizado like '%' || q.t || '%' or q.t operator(public.<%) m.nombre_normalizado)
      ),
      por_principio as (
        select c.medicamento_id as id,
               public.word_similarity(q.t, p.nombre_normalizado) as similitud,
               false as prefijo
          from vademecum.principios_activos p
          join vademecum.componentes c on c.principio_id = p.id, q
         where q.t <> ''
           and (p.nombre_normalizado like '%' || q.t || '%' or q.t operator(public.<%) p.nombre_normalizado)
      ),
      candidatos as (
        select id, max(similitud) as similitud, bool_or(prefijo) as prefijo
          from (select * from por_nombre union all select * from por_principio) x
         group by id
      )
      select ${COLUMNAS_MEDICAMENTO}
        from candidatos k
        join vademecum.medicamentos m on m.id = k.id
       where m.comercializado
       order by k.prefijo desc, k.similitud desc, m.nombre_comercial, m.concentracion nulls first, m.id
       limit ${limite}`.execute(this.db.sistema);
    return rows;
  }

  /**
   * Por código de barras (EAN-13 o GTIN-14 con ceros adelante): incluye
   * presentaciones discontinuadas, que pueden seguir en el botiquín.
   */
  async buscarPorGtin(gtin: string): Promise<MedicamentoVademecum[]> {
    const { rows } = await sql<MedicamentoVademecum>`
      select ${COLUMNAS_MEDICAMENTO}
        from vademecum.medicamentos m
       where m.gtin is not null
         and lpad(m.gtin, 14, '0') = lpad(${gtin}, 14, '0')`.execute(this.db.sistema);
    return rows;
  }

  async obtener(id: string): Promise<MedicamentoVademecum> {
    const { rows } = await sql<MedicamentoVademecum>`
      select ${COLUMNAS_MEDICAMENTO} from vademecum.medicamentos m where m.id = ${id}`.execute(this.db.sistema);
    const medicamento = rows[0];
    if (!medicamento) {
      throw new NotFoundException({ codigo: 'medicamento_no_encontrado' });
    }
    return medicamento;
  }

  /** Principios activos (para indicar un tratamiento por nombre genérico). */
  async buscarPrincipios(texto: string, limite: number) {
    const { rows } = await sql<{ codigo: string; nombre: string; atc: string | null; clases: string[] }>`
      with q as (select vademecum.normalizar(${texto}) as t)
      select pd.codigo, pd.nombre, pd.atc, pd.clases
        from vademecum.principios_detalle pd
        join vademecum.principios_activos p on p.id = pd.id, q
       where pd.activo
         and q.t <> ''
         and (p.nombre_normalizado like '%' || q.t || '%' or q.t operator(public.<%) p.nombre_normalizado)
       order by p.nombre_normalizado like q.t || '%' desc,
                public.word_similarity(q.t, p.nombre_normalizado) desc,
                pd.nombre
       limit ${limite}`.execute(this.db.sistema);
    return rows;
  }
}
