import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';
import { AccesoHistoria, exigirEscrituraReservados } from '../historia-clinica/acceso-historia.service.js';
import { historialDe } from '../historia-clinica/historial-cambios.js';
import { MotorReglasService } from '../historia-clinica/motor-reglas.service.js';
import type { CambioRegistro, NuevoRegistro } from './esquemas-nutricion.js';
import {
  convertir,
  escalar,
  esNutriente,
  type Nutriente,
  type RangosNutrientes,
  redondear,
  UNIDAD_NUTRIENTE,
} from './nutrientes.js';
import { type Producto, ProductosService } from './productos.service.js';

export interface RegistroDiario {
  id: string;
  consumidoEn: Date;
  zonaHoraria: string;
  momento: string | null;
  descripcion: string;
  origen: 'manual' | 'codigo_barras' | 'etiqueta' | 'foto_plato';
  producto: { id: string; nombre: string; marca: string | null } | null;
  cantidad: number | null;
  unidad: string | null;
  /** Rangos (min = max si el valor es exacto). */
  nutrientes: RangosNutrientes;
  nota: string | null;
  esReservado: boolean;
  version: number;
  creadoEn: Date;
  actualizadoEn: Date;
}

type FilaRegistro = Omit<RegistroDiario, 'producto'> & {
  productoId: string | null;
  productoNombre: string | null;
  productoMarca: string | null;
};

const COLUMNAS = sql`
  d.id,
  d.consumido_en as "consumidoEn",
  d.zona_horaria as "zonaHoraria",
  d.momento,
  d.descripcion,
  d.origen,
  d.producto_id as "productoId",
  p.nombre as "productoNombre",
  p.marca as "productoMarca",
  d.cantidad::float8 as cantidad,
  d.unidad,
  d.nutrientes,
  d.nota,
  d.es_reservado as "esReservado",
  d.version,
  d.creado_en as "creadoEn",
  d.actualizado_en as "actualizadoEn"`;

/** Una ingesta que alcanza este porcentaje de un límite diario se informa como "cerca". */
const CERCA_DEL_LIMITE = 0.8;

export type EstadoLimite = 'dentro' | 'cerca' | 'posible_exceso' | 'excedido';

/**
 * Diario nutricional (clinica.diario_nutricional): qué comió la persona,
 * cuándo y cuánto aportó. Es parte de la historia clínica: mismo control de
 * acceso, RLS, datos reservados, historial de versiones y baja lógica.
 *
 * Con un producto de la base y una cantidad, los nutrientes se calculan con
 * la ficha; las estimaciones por foto se guardan como rangos.
 */
@Injectable()
export class DiarioService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly motor: MotorReglasService,
    private readonly productos: ProductosService,
  ) {}

  listar(
    actorId: string,
    usuarioId: string,
    filtro: { desde: string; hasta: string; zonaHoraria: string },
    origen: Origen,
  ) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'diario_nutricional' } },
      (trx, acceso) => this.consultar(trx, acceso.pacienteId, filtro),
    );
  }

  obtener(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId: registroId, detalle: { recurso: 'diario_nutricional' } },
      (trx, acceso) => this.buscar(trx, acceso.pacienteId, registroId),
    );
  }

  registrar(actorId: string, usuarioId: string, datos: NuevoRegistro, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.escritura', escritura: true, origen, detalle: { recurso: 'diario_nutricional', operacion: 'alta' } },
      async (trx, acceso) => {
        exigirEscrituraReservados(acceso, datos.esReservado);
        const producto = datos.productoId ? await this.productos.obtener(datos.productoId, trx) : null;
        const nutrientes = producto
          ? datos.cantidad !== undefined && datos.unidad !== undefined
            ? nutrientesDeProducto(producto, datos.cantidad, datos.unidad)
            : {}
          : (datos.nutrientes ?? {});
        const { id } = await trx
          .insertInto('clinica.diario_nutricional')
          .values({
            paciente_id: acceso.pacienteId,
            consumido_en: datos.consumidoEn,
            zona_horaria: datos.zonaHoraria,
            momento: datos.momento,
            descripcion: datos.descripcion ?? descripcionDe(producto!),
            origen: datos.origen ?? (producto ? 'codigo_barras' : 'manual'),
            producto_id: producto?.id ?? null,
            cantidad: datos.cantidad ?? null,
            unidad: datos.unidad ?? null,
            nutrientes: comoJson(nutrientes),
            nota: datos.nota,
            es_reservado: datos.esReservado,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return this.buscar(trx, acceso.pacienteId, id);
      },
    );
  }

  actualizar(actorId: string, usuarioId: string, registroId: string, datos: CambioRegistro, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'diario_nutricional', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, registroId, datos.version);
        exigirEscrituraReservados(acceso, actual.es_reservado || datos.esReservado === true);

        let nutrientes = datos.nutrientes;
        if (actual.producto_id) {
          if (nutrientes !== undefined) {
            throw new UnprocessableEntityException({ codigo: 'nutrientes_calculados_del_producto' });
          }
          if (datos.cantidad !== undefined) {
            nutrientes =
              datos.cantidad === null || datos.unidad === null || datos.unidad === undefined
                ? {}
                : nutrientesDeProducto(await this.productos.obtener(actual.producto_id, trx), datos.cantidad, datos.unidad);
          }
        }

        await trx
          .updateTable('clinica.diario_nutricional')
          .set({
            consumido_en: datos.consumidoEn,
            zona_horaria: datos.zonaHoraria,
            momento: datos.momento,
            descripcion: datos.descripcion,
            cantidad: datos.cantidad,
            unidad: datos.unidad,
            nutrientes: nutrientes === undefined ? undefined : comoJson(nutrientes),
            nota: datos.nota,
            es_reservado: datos.esReservado,
          })
          .where('id', '=', actual.id)
          .execute();
        return this.buscar(trx, acceso.pacienteId, actual.id);
      },
    );
  }

  /** Baja lógica de un registro (queda en el historial de cambios). */
  eliminar(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'diario_nutricional', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, registroId);
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx
          .updateTable('clinica.diario_nutricional')
          .set({ eliminado_en: sql<Date>`now()` })
          .where('id', '=', actual.id)
          .execute();
      },
    );
  }

  historial(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.lectura',
        controlPleno: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'diario_nutricional.historial' },
      },
      (trx, acceso) => historialDe(trx, acceso.pacienteId, 'diario_nutricional', registroId),
    );
  }

  /**
   * Totales de un día frente a los límites diarios y los nutrientes vigilados
   * de la persona. Los totales son rangos: suman mínimos y máximos.
   */
  resumen(actorId: string, usuarioId: string, filtro: { fecha: string; zonaHoraria: string }, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'diario_nutricional.resumen' } },
      async (trx, acceso) => {
        const registros = await this.consultar(trx, acceso.pacienteId, {
          desde: filtro.fecha,
          hasta: filtro.fecha,
          zonaHoraria: filtro.zonaHoraria,
        });
        const { restricciones } = await this.motor.reglasDe(trx, acceso);

        const total: RangosNutrientes = {};
        for (const registro of registros) {
          for (const [nutriente, rango] of Object.entries(registro.nutrientes) as [Nutriente, { min: number; max: number }][]) {
            const previo = total[nutriente] ?? { min: 0, max: 0 };
            total[nutriente] = { min: previo.min + rango.min, max: previo.max + rango.max };
          }
        }
        for (const [nutriente, rango] of Object.entries(total) as [Nutriente, { min: number; max: number }][]) {
          total[nutriente] = { min: redondear(nutriente, rango.min), max: redondear(nutriente, rango.max) };
        }

        const consumo = (nutriente: string, unidad: string) => {
          const rango = esNutriente(nutriente) ? total[nutriente] : undefined;
          if (!rango || !esNutriente(nutriente)) return null;
          const min = convertir(rango.min, UNIDAD_NUTRIENTE[nutriente], unidad);
          const max = convertir(rango.max, UNIDAD_NUTRIENTE[nutriente], unidad);
          return min === null || max === null ? null : { min: Math.round(min * 10) / 10, max: Math.round(max * 10) / 10 };
        };

        return {
          fecha: filtro.fecha,
          zonaHoraria: filtro.zonaHoraria,
          registros: registros.length,
          /** Registros sin valores nutricionales (no suman a los totales). */
          registrosSinDatos: registros.filter((r) => Object.keys(r.nutrientes).length === 0).length,
          total,
          limites: restricciones.limitesDiarios.map(({ nutriente, unidad, maximo, patologias, medicamentos }) => {
            const consumido = consumo(nutriente, unidad);
            return {
              nutriente,
              unidad,
              maximo,
              consumido,
              estado: consumido ? estadoLimite(consumido, maximo) : null,
              patologias,
              medicamentos,
            };
          }),
          vigilados: restricciones.nutrientesVigilados.map(({ nutriente, patologias, medicamentos }) => ({
            nutriente,
            consumido: esNutriente(nutriente) ? (total[nutriente] ?? null) : null,
            unidad: esNutriente(nutriente) ? UNIDAD_NUTRIENTE[nutriente] : null,
            patologias,
            medicamentos,
          })),
        };
      },
    );
  }

  // ---------------------------------------------------------------------------

  private async bloquear(trx: Trx, pacienteId: string, registroId: string, version?: number) {
    const actual = await trx
      .selectFrom('clinica.diario_nutricional')
      .selectAll()
      .where('id', '=', registroId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!actual) {
      throw new NotFoundException({ codigo: 'registro_no_encontrado' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, registroId: string): Promise<RegistroDiario> {
    const [registro] = await this.consultar(trx, pacienteId, { id: registroId });
    if (!registro) {
      throw new NotFoundException({ codigo: 'registro_no_encontrado' });
    }
    return registro;
  }

  private async consultar(
    trx: Trx,
    pacienteId: string,
    filtro: { id: string } | { desde: string; hasta: string; zonaHoraria: string },
  ): Promise<RegistroDiario[]> {
    const condicion =
      'id' in filtro
        ? sql`and d.id = ${filtro.id}`
        : sql`and (d.consumido_en at time zone ${filtro.zonaHoraria})::date between ${filtro.desde}::date and ${filtro.hasta}::date`;
    const { rows } = await sql<FilaRegistro>`
      select ${COLUMNAS}
        from clinica.diario_nutricional d
        left join nutricion.productos p on p.id = d.producto_id
       where d.paciente_id = ${pacienteId}
         and d.eliminado_en is null
         ${condicion}
       order by d.consumido_en, d.id`.execute(trx);
    return rows.map(({ productoId, productoNombre, productoMarca, ...registro }) => ({
      ...registro,
      producto: productoId && productoNombre ? { id: productoId, nombre: productoNombre, marca: productoMarca } : null,
    }));
  }
}

function descripcionDe(producto: Producto): string {
  return (producto.marca ? `${producto.nombre} (${producto.marca})` : producto.nombre).slice(0, 300);
}

/** Nutrientes que aporta una cantidad de un producto, según su ficha (cada 100 g/ml). */
export function nutrientesDeProducto(
  producto: Pick<Producto, 'nutrientes' | 'porcionCantidad'>,
  cantidad: number,
  unidad: string,
): RangosNutrientes {
  let gramos: number;
  if (unidad === 'g' || unidad === 'ml') {
    gramos = cantidad;
  } else if (unidad === 'porcion') {
    if (!producto.porcionCantidad) {
      throw new UnprocessableEntityException({ codigo: 'producto_sin_porcion' });
    }
    gramos = cantidad * producto.porcionCantidad;
  } else {
    throw new UnprocessableEntityException({ codigo: 'unidad_no_calculable' });
  }
  const valores = escalar(producto.nutrientes, gramos / 100);
  return Object.fromEntries(Object.entries(valores).map(([clave, valor]) => [clave, { min: valor, max: valor }]));
}

export function estadoLimite(consumido: { min: number; max: number }, maximo: number): EstadoLimite {
  if (consumido.min >= maximo) return 'excedido';
  if (consumido.max >= maximo) return 'posible_exceso';
  if (consumido.max >= maximo * CERCA_DEL_LIMITE) return 'cerca';
  return 'dentro';
}
