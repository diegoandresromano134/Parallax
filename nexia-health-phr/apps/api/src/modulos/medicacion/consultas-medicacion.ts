import { UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { CondicionParametro, ItemMedicacion, PrincipioDeItem, ReglaInteraccion, ReglaPatologia, SeveridadCatalogo } from './motor-interacciones.js';

/**
 * Consultas del módulo que usan varios servicios: la medicación como la ve
 * el motor de interacciones y las reglas del catálogo que le corresponden.
 */

/** Principios (con sus clases) de lo que se toma: componentes del producto o el genérico. */
const PRINCIPIOS_JSON = (medicamento: string, principio: string) => sql<PrincipioDeItem[]>`
  coalesce((
    select json_agg(json_build_object('codigo', pd.codigo, 'nombre', pd.nombre, 'clases', pd.clases) order by pd.codigo)
      from vademecum.principios_de(${sql.ref(medicamento)}, ${sql.ref(principio)}) as x(principio_id)
      join vademecum.principios_detalle pd on pd.id = x.principio_id
  ), '[]'::json)`;

export const principiosDeTratamiento = () => PRINCIPIOS_JSON('t.medicamento_id', 't.principio_activo_id');

/** Tratamientos vigentes que el actor ve (RLS), como items del motor. */
export async function itemsVigentes(trx: Trx, pacienteId: string): Promise<ItemMedicacion[]> {
  const { rows } = await sql<{
    id: string;
    nombre: string;
    principios: PrincipioDeItem[];
    excipientes: string[] | null;
    enVademecum: boolean;
    confirmadas: { clave: string }[];
  }>`
    select t.id,
           coalesce(m.nombre_comercial, pa.nombre, t.nombre_libre) as nombre,
           ${principiosDeTratamiento()} as principios,
           m.excipientes,
           t.nombre_libre is null as "enVademecum",
           t.interacciones_confirmadas as confirmadas
      from clinica.tratamientos t
      left join vademecum.medicamentos m on m.id = t.medicamento_id
      left join vademecum.principios_activos pa on pa.id = t.principio_activo_id
     where t.paciente_id = ${pacienteId}
       and clinica.tratamiento_vigente(t)
     order by t.creado_en, t.id`.execute(trx);
  return rows.map(({ confirmadas, ...item }) => ({ ...item, confirmadas: confirmadas.map((c) => c.clave) }));
}

export interface MedicamentoACargar {
  medicamentoId: string | null;
  principioActivoId: string | null;
  nombreLibre: string | null;
  /** Algún principio es sensible (psicofármacos): el tratamiento nace reservado. */
  sensible: boolean;
  item: ItemMedicacion;
}

/** Resuelve lo que se quiere tomar (producto, genérico o nombre libre) como candidato del motor. */
export async function resolverMedicamento(
  trx: Trx,
  datos: { medicamentoId?: string; principioActivo?: string; nombreLibre?: string },
  id: string,
): Promise<MedicamentoACargar> {
  if (datos.nombreLibre !== undefined) {
    return {
      medicamentoId: null,
      principioActivoId: null,
      nombreLibre: datos.nombreLibre,
      sensible: false,
      item: { id, nombre: datos.nombreLibre, principios: [], excipientes: null, enVademecum: false, confirmadas: [] },
    };
  }

  const { rows } = await sql<{
    medicamentoId: string | null;
    principioActivoId: string | null;
    nombre: string;
    excipientes: string[] | null;
    principios: PrincipioDeItem[];
    sensible: boolean;
  }>`
    with elegido as (
      select m.id as medicamento_id, null::uuid as principio_activo_id, m.nombre_comercial as nombre, m.excipientes
        from vademecum.medicamentos m
       where m.id = ${datos.medicamentoId ?? null}::uuid
      union all
      select null, p.id, p.nombre, null::text[]
        from vademecum.principios_activos p
       where p.codigo = ${datos.principioActivo ?? null} and p.activo
    )
    select e.medicamento_id as "medicamentoId",
           e.principio_activo_id as "principioActivoId",
           e.nombre,
           e.excipientes,
           ${PRINCIPIOS_JSON('e.medicamento_id', 'e.principio_activo_id')} as principios,
           coalesce((select bool_or(p.es_sensible)
                       from vademecum.principios_de(e.medicamento_id, e.principio_activo_id) as x(principio_id)
                       join vademecum.principios_activos p on p.id = x.principio_id), false) as sensible
      from elegido e`.execute(trx);

  const fila = rows[0];
  if (!fila) {
    throw new UnprocessableEntityException({
      codigo: datos.medicamentoId !== undefined ? 'medicamento_no_encontrado' : 'principio_activo_no_encontrado',
    });
  }
  return {
    medicamentoId: fila.medicamentoId,
    principioActivoId: fila.principioActivoId,
    nombreLibre: null,
    sensible: fila.sensible,
    item: { id, nombre: fila.nombre, principios: fila.principios, excipientes: fila.excipientes, enVademecum: true, confirmadas: [] },
  };
}

export interface ReglasDelCatalogo {
  interacciones: ReglaInteraccion[];
  interaccionesPatologia: ReglaPatologia[];
  clasesDuplicidad: Record<string, string>;
}

/**
 * Reglas activas que pueden aplicar a estos principios, sus clases y estas
 * patologías (id → código, resueltos con el catálogo del módulo B).
 */
export async function reglasDelCatalogo(
  trx: Trx,
  items: ItemMedicacion[],
  patologias: Map<string, string>,
): Promise<ReglasDelCatalogo> {
  const principios = [...new Set(items.flatMap((i) => i.principios.map((p) => p.codigo)))];
  const clases = [...new Set(items.flatMap((i) => i.principios.flatMap((p) => p.clases)))];
  if (principios.length === 0) {
    return { interacciones: [], interaccionesPatologia: [], clasesDuplicidad: {} };
  }

  const interacciones = await sql<{
    codigo: string;
    principioA: string | null;
    claseA: string | null;
    principioB: string | null;
    claseB: string | null;
    severidad: SeveridadCatalogo;
    efecto: string;
    recomendacion: string;
    fuente: string;
  }>`
    select i.codigo, pa.codigo as "principioA", ca.codigo as "claseA", pb.codigo as "principioB", cb.codigo as "claseB",
           i.severidad, i.efecto, i.recomendacion, i.fuente
      from vademecum.interacciones i
      left join vademecum.principios_activos pa on pa.id = i.principio_a_id
      left join vademecum.clases ca on ca.id = i.clase_a_id
      left join vademecum.principios_activos pb on pb.id = i.principio_b_id
      left join vademecum.clases cb on cb.id = i.clase_b_id
     where i.activa
       and (pa.codigo = any (${principios}::text[]) or ca.codigo = any (${clases}::text[]))
       and (pb.codigo = any (${principios}::text[]) or cb.codigo = any (${clases}::text[]))`.execute(trx);

  const conPatologias = await sql<{
    codigo: string;
    principio: string | null;
    clase: string | null;
    patologiaId: string;
    condicion: CondicionParametro | null;
    severidad: SeveridadCatalogo;
    efecto: string;
    recomendacion: string;
    fuente: string;
  }>`
    select r.codigo, p.codigo as principio, c.codigo as clase, r.patologia_id as "patologiaId", r.condicion,
           r.severidad, r.efecto, r.recomendacion, r.fuente
      from vademecum.interacciones_patologia r
      left join vademecum.principios_activos p on p.id = r.principio_id
      left join vademecum.clases c on c.id = r.clase_id
     where r.activa
       and r.patologia_id = any (${[...patologias.keys()]}::uuid[])
       and (p.codigo = any (${principios}::text[]) or c.codigo = any (${clases}::text[]))`.execute(trx);

  const duplicidad = await sql<{ codigo: string; nombre: string }>`
    select codigo, nombre from vademecum.clases
     where alerta_duplicidad and codigo = any (${clases}::text[])`.execute(trx);

  return {
    interacciones: interacciones.rows.map(({ principioA, claseA, principioB, claseB, ...r }) => ({
      ...r,
      a: { principio: principioA, clase: claseA },
      b: { principio: principioB, clase: claseB },
    })),
    interaccionesPatologia: conPatologias.rows.map(({ principio, clase, patologiaId, ...r }) => ({
      ...r,
      agente: { principio, clase },
      patologia: patologias.get(patologiaId)!,
    })),
    clasesDuplicidad: Object.fromEntries(duplicidad.rows.map((c) => [c.codigo, c.nombre])),
  };
}
