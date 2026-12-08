import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';
import { AccesoHistoria, exigirEscrituraReservados } from './acceso-historia.service.js';
import {
  type CambioEvento,
  DETALLES_POR_TIPO,
  type esquemaFiltroEventos,
  type NuevoEvento,
  type TipoEvento,
} from './esquemas-historia.js';
import { historialDe } from './historial-cambios.js';

/**
 * Historial de eventos médicos: cirugías, internaciones, vacunas,
 * accidentes, consultas y diagnósticos. Se eliminan en forma lógica.
 */
@Injectable()
export class EventosService {
  constructor(private readonly acceso: AccesoHistoria) {}

  listar(actorId: string, usuarioId: string, filtro: z.infer<typeof esquemaFiltroEventos>, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'eventos' } },
      (trx, acceso) => {
        let consulta = this.consultar(trx, acceso.pacienteId);
        if (filtro.tipo) consulta = consulta.where('e.tipo', '=', filtro.tipo);
        if (filtro.desde) consulta = consulta.where('e.fecha', '>=', filtro.desde);
        if (filtro.hasta) consulta = consulta.where('e.fecha', '<=', filtro.hasta);
        return consulta.orderBy('e.fecha', 'desc').orderBy('e.id', 'desc').execute();
      },
    );
  }

  obtener(actorId: string, usuarioId: string, eventoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId: eventoId, detalle: { recurso: 'evento' } },
      (trx, acceso) => this.buscar(trx, acceso.pacienteId, eventoId),
    );
  }

  crear(actorId: string, usuarioId: string, datos: NuevoEvento, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.escritura', escritura: true, origen, detalle: { recurso: 'evento', operacion: 'alta' } },
      async (trx, acceso) => {
        const patologia = datos.patologia ? await buscarPatologia(trx, datos.patologia) : null;
        const esReservado = datos.esReservado ?? patologia?.es_sensible ?? false;
        exigirEscrituraReservados(acceso, esReservado);
        const detalles = validarEvento(datos.tipo, datos.fecha, datos.precisionFecha, datos.fechaFin ?? null, datos.detalles);

        const { id } = await trx
          .insertInto('clinica.eventos_medicos')
          .values({
            paciente_id: acceso.pacienteId,
            tipo: datos.tipo,
            titulo: datos.titulo,
            fecha: datos.fecha,
            precision_fecha: datos.precisionFecha,
            fecha_fin: datos.fechaFin ?? null,
            descripcion: datos.descripcion ?? null,
            profesional: datos.profesional ?? null,
            institucion: datos.institucion ?? null,
            detalles: comoJson(detalles),
            patologia_id: patologia?.id ?? null,
            es_reservado: esReservado,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return this.buscar(trx, acceso.pacienteId, id);
      },
    );
  }

  actualizar(actorId: string, usuarioId: string, eventoId: string, datos: CambioEvento, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: eventoId,
        detalle: { recurso: 'evento', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.vigente(trx, acceso.pacienteId, eventoId, datos.version);
        const patologia =
          datos.patologia === undefined ? undefined : datos.patologia === null ? null : await buscarPatologia(trx, datos.patologia);
        // Vincularlo a una patología sensible lo reserva, salvo indicación expresa.
        const esReservado = datos.esReservado ?? (actual.es_reservado || patologia?.es_sensible === true);
        exigirEscrituraReservados(acceso, actual.es_reservado || esReservado);

        const tipo = datos.tipo ?? actual.tipo;
        const detalles = validarEvento(
          tipo,
          datos.fecha ?? actual.fecha,
          datos.precisionFecha ?? actual.precision_fecha,
          datos.fechaFin === undefined ? actual.fecha_fin : datos.fechaFin,
          datos.detalles ?? (datos.tipo && datos.tipo !== actual.tipo ? {} : (actual.detalles as Record<string, unknown>)),
        );

        await trx
          .updateTable('clinica.eventos_medicos')
          .set({
            tipo,
            detalles: comoJson(detalles),
            es_reservado: esReservado,
            ...(datos.titulo !== undefined && { titulo: datos.titulo }),
            ...(datos.fecha !== undefined && { fecha: datos.fecha }),
            ...(datos.precisionFecha !== undefined && { precision_fecha: datos.precisionFecha }),
            ...(datos.fechaFin !== undefined && { fecha_fin: datos.fechaFin }),
            ...(datos.descripcion !== undefined && { descripcion: datos.descripcion }),
            ...(datos.profesional !== undefined && { profesional: datos.profesional }),
            ...(datos.institucion !== undefined && { institucion: datos.institucion }),
            ...(patologia !== undefined && { patologia_id: patologia?.id ?? null }),
          })
          .where('id', '=', actual.id)
          .execute();
        return this.buscar(trx, acceso.pacienteId, eventoId);
      },
    );
  }

  /** Eliminación lógica. Los estudios vinculados se conservan (quedan sin evento). */
  eliminar(actorId: string, usuarioId: string, eventoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: eventoId,
        detalle: { recurso: 'evento', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.vigente(trx, acceso.pacienteId, eventoId);
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx
          .updateTable('clinica.eventos_medicos')
          .set({ eliminado_en: sql<Date>`now()` })
          .where('id', '=', actual.id)
          .execute();
      },
    );
  }

  historial(actorId: string, usuarioId: string, eventoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.lectura',
        controlPleno: true,
        origen,
        recursoId: eventoId,
        detalle: { recurso: 'evento.historial' },
      },
      (trx, acceso) => historialDe(trx, acceso.pacienteId, 'eventos_medicos', eventoId),
    );
  }

  /** Evento vigente (no eliminado) y bloqueado para modificarlo; 409 si la versión del cliente quedó vieja. */
  private async vigente(trx: Trx, pacienteId: string, eventoId: string, version?: number) {
    const actual = await trx
      .selectFrom('clinica.eventos_medicos')
      .selectAll()
      .where('id', '=', eventoId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!actual) {
      throw new NotFoundException({ codigo: 'evento_no_encontrado' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, eventoId: string) {
    const evento = await this.consultar(trx, pacienteId).where('e.id', '=', eventoId).executeTakeFirst();
    if (!evento) {
      throw new NotFoundException({ codigo: 'evento_no_encontrado' });
    }
    return evento;
  }

  private consultar(trx: Trx, pacienteId: string) {
    return trx
      .selectFrom('clinica.eventos_medicos as e')
      .leftJoin('clinica.patologias as p', 'p.id', 'e.patologia_id')
      .select((eb) => [
        'e.id',
        'e.tipo',
        'e.titulo',
        'e.fecha',
        'e.precision_fecha as precisionFecha',
        'e.fecha_fin as fechaFin',
        'e.descripcion',
        'e.profesional',
        'e.institucion',
        'e.detalles',
        'p.codigo as patologia',
        'e.es_reservado as esReservado',
        'e.origen',
        'e.version',
        'e.creado_en as creadoEn',
        'e.actualizado_en as actualizadoEn',
        // Estudios vinculados que el actor puede ver (RLS).
        eb
          .selectFrom('clinica.estudios as s')
          .select(sql<number>`count(*)::int`.as('n'))
          .whereRef('s.evento_medico_id', '=', 'e.id')
          .where('s.eliminado_en', 'is', null)
          .as('cantidadEstudios'),
      ])
      .where('e.paciente_id', '=', pacienteId)
      .where('e.eliminado_en', 'is', null)
      .$castTo<EventoMedico>();
  }
}

export interface EventoMedico {
  id: string;
  tipo: TipoEvento;
  titulo: string;
  fecha: string;
  precisionFecha: 'dia' | 'mes' | 'anio';
  fechaFin: string | null;
  descripcion: string | null;
  profesional: string | null;
  institucion: string | null;
  detalles: Record<string, unknown>;
  patologia: string | null;
  esReservado: boolean;
  origen: string;
  version: number;
  creadoEn: Date;
  actualizadoEn: Date;
  cantidadEstudios: number;
}

async function buscarPatologia(trx: Trx, codigo: string) {
  const patologia = await trx
    .selectFrom('clinica.patologias')
    .select(['id', 'es_sensible'])
    .where('codigo', '=', codigo)
    .executeTakeFirst();
  if (!patologia) {
    throw new UnprocessableEntityException({ codigo: 'patologia_no_encontrada' });
  }
  return patologia;
}

/**
 * Coherencia del evento completo (también al modificar una parte): fecha
 * según su precisión, fin posterior al inicio y detalles válidos para el tipo.
 */
function validarEvento(
  tipo: TipoEvento,
  fecha: string,
  precision: 'dia' | 'mes' | 'anio',
  fechaFin: string | null,
  detalles: Record<string, unknown>,
): Record<string, unknown> {
  const errores: { campo: string; mensaje: string }[] = [];
  if (precision === 'mes' && !fecha.endsWith('-01')) {
    errores.push({ campo: 'fecha', mensaje: 'con precisión mes debe ser el día 1 (AAAA-MM-01)' });
  }
  if (precision === 'anio' && !fecha.endsWith('-01-01')) {
    errores.push({ campo: 'fecha', mensaje: 'con precisión anio debe ser el 1 de enero (AAAA-01-01)' });
  }
  if (fechaFin !== null && fechaFin < fecha) {
    errores.push({ campo: 'fechaFin', mensaje: 'no puede ser anterior a la fecha del evento' });
  }
  const resultado = DETALLES_POR_TIPO[tipo].safeParse(detalles);
  if (!resultado.success) {
    for (const issue of resultado.error.issues) {
      const ruta = issue.code === 'unrecognized_keys' ? [...issue.path, ...issue.keys] : issue.path;
      errores.push({ campo: ['detalles', ...ruta.map(String)].join('.'), mensaje: issue.message });
    }
  }
  if (errores.length > 0) {
    throw new UnprocessableEntityException({ codigo: 'datos_invalidos', errores });
  }
  return resultado.data ?? {};
}
