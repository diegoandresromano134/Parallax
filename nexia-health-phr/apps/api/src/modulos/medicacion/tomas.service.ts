import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { AccesoHistoria, exigirEscrituraReservados } from '../historia-clinica/acceso-historia.service.js';
import type { CambioToma, esquemaFiltroTomas, NuevaToma, Pauta } from './esquemas-medicacion.js';

const MINUTO_MS = 60_000;
/** Se puede responder a un horario hasta 12 h antes (p. ej. al viajar); no a uno más lejano. */
const ANTICIPACION_MAXIMA_MS = 12 * 60 * MINUTO_MS;
/** Margen para relojes de dispositivos algo adelantados. */
const TOLERANCIA_RELOJ_MS = 5 * MINUTO_MS;

export interface Toma {
  id: string;
  tratamientoId: string;
  /** Horario de la agenda; null = a demanda o fuera de agenda. */
  programadaPara: Date | null;
  estado: 'tomada' | 'omitida';
  tomadaEn: Date | null;
  dosisCantidad: number | null;
  motivoOmision: string | null;
  nota: string | null;
  version: number;
  creadoEn: Date;
  actualizadoEn: Date;
}

export interface Advertencia {
  codigo: 'maximo_diario_superado' | 'intervalo_minimo_no_respetado';
  mensaje: string;
}

/**
 * Agenda, registro de tomas ("Tomado", "Omitido") y adherencia.
 *
 * La agenda se calcula de las pautas (clinica.tomas_programadas): cada
 * horario es un instante concreto que la app programa como alarma local. La
 * respuesta a un horario es idempotente: si la alarma se responde dos veces
 * (dos dispositivos, un reintento sin conexión), queda una sola toma.
 */
@Injectable()
export class TomasService {
  constructor(private readonly acceso: AccesoHistoria) {}

  /** Horarios entre `desde` y `hasta`, con su estado y la configuración de la alarma. */
  agenda(actorId: string, usuarioId: string, ventana: { desde: string; hasta: string }, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'agenda' } },
      async (trx, acceso) => {
        const { rows } = await sql<{
          tratamientoId: string;
          nombre: string;
          programadaPara: Date;
          fechaLocal: string;
          horaLocal: string;
          zonaHoraria: string;
          dosis: { cantidad: number; unidad: string };
          indicaciones: string | null;
          estado: 'tomada' | 'omitida' | 'programada' | 'pendiente' | 'sin_registrar';
          toma: Toma | null;
          alarma: { activa: boolean; repetirCadaMinutos: number; repeticionesMaximas: number };
          toleranciaMinutos: number;
        }>`
          select a.tratamiento_id as "tratamientoId",
                 coalesce(m.nombre_comercial, pa.nombre, t.nombre_libre) as nombre,
                 a.programada_para as "programadaPara",
                 to_char(a.programada_para at time zone a.zona_horaria, 'YYYY-MM-DD') as "fechaLocal",
                 to_char(a.programada_para at time zone a.zona_horaria, 'HH24:MI') as "horaLocal",
                 a.zona_horaria as "zonaHoraria",
                 json_build_object('cantidad', a.dosis_cantidad::float8, 'unidad', a.dosis_unidad) as dosis,
                 t.indicaciones,
                 case when tm.id is not null then tm.estado::text
                      when a.programada_para > now() then 'programada'
                      when a.programada_para + make_interval(mins => t.tolerancia_minutos) > now() then 'pendiente'
                      else 'sin_registrar' end as estado,
                 case when tm.id is null then null else json_build_object(
                   'id', tm.id,
                   'tratamientoId', tm.tratamiento_id,
                   'programadaPara', tm.programada_para,
                   'estado', tm.estado,
                   'tomadaEn', tm.tomada_en,
                   'dosisCantidad', tm.dosis_cantidad::float8,
                   'motivoOmision', tm.motivo_omision,
                   'nota', tm.nota,
                   'version', tm.version,
                   'creadoEn', tm.creado_en,
                   'actualizadoEn', tm.actualizado_en) end as toma,
                 json_build_object(
                   'activa', t.alarmas_activas,
                   'repetirCadaMinutos', t.repetir_cada_minutos,
                   'repeticionesMaximas', t.repeticiones_maximas) as alarma,
                 t.tolerancia_minutos as "toleranciaMinutos"
            from clinica.tomas_programadas(${acceso.pacienteId}, ${ventana.desde}::timestamptz, ${ventana.hasta}::timestamptz) a
            join clinica.tratamientos t on t.id = a.tratamiento_id
            left join vademecum.medicamentos m on m.id = t.medicamento_id
            left join vademecum.principios_activos pa on pa.id = t.principio_activo_id
            left join clinica.tomas tm
                   on tm.tratamiento_id = a.tratamiento_id
                  and tm.programada_para = a.programada_para
                  and tm.eliminado_en is null
           order by a.programada_para, nombre, a.tratamiento_id`.execute(trx);
        // Las fechas dentro de json_build_object llegan como texto.
        const horarios = rows.map((h) => ({ ...h, toma: h.toma ? tomaDesdeJson(h.toma) : null }));
        return { desde: new Date(ventana.desde), hasta: new Date(ventana.hasta), horarios };
      },
    );
  }

  listar(actorId: string, usuarioId: string, filtro: z.infer<typeof esquemaFiltroTomas>, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'tomas' } },
      (trx, acceso) => {
        let consulta = this.consultar(trx, acceso.pacienteId);
        if (filtro.tratamientoId) consulta = consulta.where('tm.tratamiento_id', '=', filtro.tratamientoId);
        if (filtro.desde) consulta = consulta.where(sql`coalesce(tm.programada_para, tm.tomada_en)`, '>=', filtro.desde);
        if (filtro.hasta) consulta = consulta.where(sql`coalesce(tm.programada_para, tm.tomada_en)`, '<', filtro.hasta);
        return consulta
          .orderBy(sql`coalesce(tm.programada_para, tm.tomada_en)`, 'desc')
          .orderBy('tm.id', 'desc')
          .limit(filtro.limite)
          .execute();
      },
    );
  }

  /**
   * Registra la respuesta a un horario de la agenda ("Tomado" u "Omitido") o
   * una toma a demanda. Repetir la misma respuesta devuelve la toma existente
   * (`creada: false`); una respuesta distinta para el mismo horario es 409
   * `toma_ya_registrada` (se corrige con PATCH).
   */
  registrar(
    actorId: string,
    usuarioId: string,
    datos: NuevaToma,
    origen: Origen,
  ): Promise<{ creada: boolean; toma: Toma; advertencias: Advertencia[] }> {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: datos.tratamientoId,
        detalle: { recurso: 'toma', operacion: 'alta' },
      },
      async (trx, acceso) => {
        const tratamiento = await this.bloquearTratamiento(trx, acceso.pacienteId, datos.tratamientoId);
        exigirEscrituraReservados(acceso, tratamiento.es_reservado);

        const tomadaEn = datos.estado === 'tomada' ? (datos.tomadaEn ?? new Date().toISOString()) : null;
        exigirNoFutura(tomadaEn);
        let dosis = datos.dosisCantidad ?? null;

        if (datos.programadaPara !== undefined) {
          if (Date.parse(datos.programadaPara) > Date.now() + ANTICIPACION_MAXIMA_MS) {
            throw datosInvalidos('programadaPara', 'falta más de 12 horas para ese horario');
          }
          const { rows } = await sql<{ dosis: number }>`
            select a.dosis_cantidad::float8 as dosis
              from clinica.tomas_programadas(${acceso.pacienteId}, ${datos.programadaPara}::timestamptz,
                                             ${datos.programadaPara}::timestamptz + interval '1 second') a
             where a.tratamiento_id = ${tratamiento.id}`.execute(trx);
          const horario = rows[0];
          if (!horario) {
            throw new UnprocessableEntityException({ codigo: 'toma_fuera_de_agenda' });
          }

          const existente = await this.consultar(trx, acceso.pacienteId)
            .where('tm.tratamiento_id', '=', tratamiento.id)
            .where('tm.programada_para', '=', new Date(datos.programadaPara))
            .executeTakeFirst();
          if (existente) {
            if (existente.estado === datos.estado) {
              return { creada: false, toma: existente, advertencias: [] };
            }
            throw new ConflictException({ codigo: 'toma_ya_registrada', toma: existente });
          }
          if (datos.estado === 'tomada') dosis ??= horario.dosis;
        } else {
          if (tratamiento.finalizado_en !== null) {
            throw new ConflictException({ codigo: 'tratamiento_finalizado' });
          }
          dosis ??= Number(tratamiento.dosis_cantidad);
        }

        const { id } = await trx
          .insertInto('clinica.tomas')
          .values({
            paciente_id: acceso.pacienteId,
            tratamiento_id: tratamiento.id,
            programada_para: datos.programadaPara ?? null,
            estado: datos.estado,
            tomada_en: tomadaEn,
            dosis_cantidad: dosis === null ? null : String(dosis),
            motivo_omision: datos.motivoOmision ?? null,
            nota: datos.nota ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();

        const advertencias =
          tomadaEn !== null ? await this.limitesADemanda(trx, tratamiento, id, tomadaEn) : [];
        return { creada: true, toma: await this.buscar(trx, acceso.pacienteId, id), advertencias };
      },
    );
  }

  /** Corrige una toma (estado, hora, dosis, motivo o nota). El horario y el tratamiento no cambian. */
  actualizar(actorId: string, usuarioId: string, tomaId: string, datos: CambioToma, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: tomaId,
        detalle: { recurso: 'toma', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, tomaId, datos.version);
        exigirEscrituraReservados(acceso, actual.es_reservado);

        const estado = datos.estado ?? actual.estado;
        let cambios: { tomada_en: string | Date | null; dosis_cantidad: string | null; motivo_omision: CambioToma['motivoOmision'] };
        if (estado === 'tomada') {
          if (datos.motivoOmision) throw datosInvalidos('motivoOmision', 'solo para tomas omitidas');
          const tomadaEn = datos.tomadaEn ?? actual.tomada_en ?? new Date().toISOString();
          exigirNoFutura(tomadaEn);
          const dosis = datos.dosisCantidad ?? (actual.dosis_cantidad === null ? Number(actual.dosis_tratamiento) : Number(actual.dosis_cantidad));
          cambios = { tomada_en: tomadaEn, dosis_cantidad: String(dosis), motivo_omision: null };
        } else {
          if (actual.programada_para === null) throw datosInvalidos('estado', 'solo se omite un horario de la agenda');
          if (datos.tomadaEn !== undefined) throw datosInvalidos('tomadaEn', 'una toma omitida no tiene hora');
          if (datos.dosisCantidad !== undefined) throw datosInvalidos('dosisCantidad', 'una toma omitida no tiene dosis');
          cambios = {
            tomada_en: null,
            dosis_cantidad: null,
            motivo_omision: datos.motivoOmision === undefined ? actual.motivo_omision : datos.motivoOmision,
          };
        }

        await trx
          .updateTable('clinica.tomas')
          .set({ estado, ...cambios, ...(datos.nota !== undefined && { nota: datos.nota }) })
          .where('id', '=', actual.id)
          .execute();
        return this.buscar(trx, acceso.pacienteId, tomaId);
      },
    );
  }

  /** Eliminación lógica (registro erróneo): el horario vuelve a quedar sin respuesta. */
  eliminar(actorId: string, usuarioId: string, tomaId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: tomaId,
        detalle: { recurso: 'toma', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, tomaId);
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx.updateTable('clinica.tomas').set({ eliminado_en: sql<Date>`now()` }).where('id', '=', actual.id).execute();
      },
    );
  }

  /**
   * Adherencia por tratamiento y total en una ventana. Cuentan los horarios
   * ya resueltos: con respuesta, o sin ella y con la tolerancia vencida. Las
   * tomas a demanda se informan aparte (no tienen horario).
   */
  adherencia(actorId: string, usuarioId: string, ventana: { desde: string; hasta: string }, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'adherencia' } },
      async (trx, acceso) => {
        const { rows } = await sql<{
          tratamientoId: string;
          nombre: string;
          programadas: number;
          tomadas: number;
          omitidas: number;
          sinRegistrar: number;
          aDemanda: number;
        }>`
          with agenda as (
            select a.tratamiento_id, a.programada_para, t.tolerancia_minutos
              from clinica.tomas_programadas(${acceso.pacienteId}, ${ventana.desde}::timestamptz,
                                             least(${ventana.hasta}::timestamptz, now())) a
              join clinica.tratamientos t on t.id = a.tratamiento_id
          ),
          resueltos as (
            select ag.tratamiento_id, tm.estado
              from agenda ag
              left join clinica.tomas tm
                     on tm.tratamiento_id = ag.tratamiento_id
                    and tm.programada_para = ag.programada_para
                    and tm.eliminado_en is null
             where tm.id is not null
                or ag.programada_para + make_interval(mins => ag.tolerancia_minutos) <= now()
          ),
          por_agenda as (
            select tratamiento_id,
                   count(*)::int as programadas,
                   count(*) filter (where estado = 'tomada')::int as tomadas,
                   count(*) filter (where estado = 'omitida')::int as omitidas,
                   count(*) filter (where estado is null)::int as sin_registrar
              from resueltos
             group by tratamiento_id
          ),
          a_demanda as (
            select tm.tratamiento_id, count(*)::int as n
              from clinica.tomas tm
             where tm.paciente_id = ${acceso.pacienteId}
               and tm.programada_para is null
               and tm.eliminado_en is null
               and tm.tomada_en >= ${ventana.desde}::timestamptz
               and tm.tomada_en < ${ventana.hasta}::timestamptz
             group by tm.tratamiento_id
          )
          select t.id as "tratamientoId",
                 coalesce(m.nombre_comercial, pa.nombre, t.nombre_libre) as nombre,
                 coalesce(pg.programadas, 0) as programadas,
                 coalesce(pg.tomadas, 0) as tomadas,
                 coalesce(pg.omitidas, 0) as omitidas,
                 coalesce(pg.sin_registrar, 0) as "sinRegistrar",
                 coalesce(d.n, 0) as "aDemanda"
            from clinica.tratamientos t
            left join por_agenda pg on pg.tratamiento_id = t.id
            left join a_demanda d on d.tratamiento_id = t.id
            left join vademecum.medicamentos m on m.id = t.medicamento_id
            left join vademecum.principios_activos pa on pa.id = t.principio_activo_id
           where t.paciente_id = ${acceso.pacienteId}
             and t.eliminado_en is null
             and (pg.tratamiento_id is not null or d.tratamiento_id is not null)
           order by nombre, t.id`.execute(trx);

        const tratamientos = rows.map((r) => ({ ...r, porcentaje: porcentaje(r.tomadas, r.programadas) }));
        const suma = (campo: 'programadas' | 'tomadas' | 'omitidas' | 'sinRegistrar' | 'aDemanda') =>
          tratamientos.reduce((total, t) => total + t[campo], 0);
        const total = {
          programadas: suma('programadas'),
          tomadas: suma('tomadas'),
          omitidas: suma('omitidas'),
          sinRegistrar: suma('sinRegistrar'),
          aDemanda: suma('aDemanda'),
        };
        return {
          desde: new Date(ventana.desde),
          hasta: new Date(ventana.hasta),
          total: { ...total, porcentaje: porcentaje(total.tomadas, total.programadas) },
          tratamientos,
        };
      },
    );
  }

  /** Avisos de una toma a demanda respecto de los límites de la pauta. No bloquean: la toma ya ocurrió. */
  private async limitesADemanda(
    trx: Trx,
    tratamiento: { id: string; pauta: unknown; zona_horaria: string },
    tomaId: string,
    tomadaEn: string,
  ): Promise<Advertencia[]> {
    const pauta = tratamiento.pauta as Pauta;
    if (pauta.tipo !== 'segun_necesidad') return [];
    const advertencias: Advertencia[] = [];

    if (pauta.maximo_diario !== undefined) {
      const { rows } = await sql<{ n: number }>`
        select count(*)::int as n
          from clinica.tomas
         where tratamiento_id = ${tratamiento.id}
           and estado = 'tomada'
           and eliminado_en is null
           and (tomada_en at time zone ${tratamiento.zona_horaria})::date
               = (${tomadaEn}::timestamptz at time zone ${tratamiento.zona_horaria})::date`.execute(trx);
      const n = rows[0]?.n ?? 0;
      if (n > pauta.maximo_diario) {
        advertencias.push({
          codigo: 'maximo_diario_superado',
          mensaje: `Van ${n} tomas en el día y el máximo indicado es ${pauta.maximo_diario}.`,
        });
      }
    }

    if (pauta.intervalo_minimo_horas !== undefined) {
      const { rows } = await sql<{ cerca: boolean }>`
        select exists (
          select 1 from clinica.tomas
           where tratamiento_id = ${tratamiento.id}
             and id <> ${tomaId}
             and estado = 'tomada'
             and eliminado_en is null
             and abs(extract(epoch from tomada_en - ${tomadaEn}::timestamptz)) < ${pauta.intervalo_minimo_horas * 3600}
        ) as cerca`.execute(trx);
      if (rows[0]?.cerca) {
        advertencias.push({
          codigo: 'intervalo_minimo_no_respetado',
          mensaje: `Pasaron menos de ${pauta.intervalo_minimo_horas} horas desde otra toma.`,
        });
      }
    }
    return advertencias;
  }

  /** Tratamiento no eliminado, bloqueado: serializa las respuestas a sus horarios. */
  private async bloquearTratamiento(trx: Trx, pacienteId: string, tratamientoId: string) {
    const tratamiento = await trx
      .selectFrom('clinica.tratamientos')
      .select(['id', 'pauta', 'zona_horaria', 'dosis_cantidad', 'es_reservado', 'finalizado_en'])
      .where('id', '=', tratamientoId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!tratamiento) {
      throw new NotFoundException({ codigo: 'tratamiento_no_encontrado' });
    }
    return tratamiento;
  }

  /** Toma vigente de un tratamiento no eliminado, bloqueada; 409 si la versión del cliente quedó vieja. */
  private async bloquear(trx: Trx, pacienteId: string, tomaId: string, version?: number) {
    const actual = await trx
      .selectFrom('clinica.tomas as tm')
      .innerJoin('clinica.tratamientos as t', 't.id', 'tm.tratamiento_id')
      .select([
        'tm.id',
        'tm.estado',
        'tm.programada_para',
        'tm.tomada_en',
        'tm.dosis_cantidad',
        'tm.motivo_omision',
        'tm.version',
        't.es_reservado',
        't.dosis_cantidad as dosis_tratamiento',
      ])
      .where('tm.id', '=', tomaId)
      .where('tm.paciente_id', '=', pacienteId)
      .where('tm.eliminado_en', 'is', null)
      .where('t.eliminado_en', 'is', null)
      .forUpdate('tm')
      .executeTakeFirst();
    if (!actual) {
      throw new NotFoundException({ codigo: 'toma_no_encontrada' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, tomaId: string): Promise<Toma> {
    const toma = await this.consultar(trx, pacienteId).where('tm.id', '=', tomaId).executeTakeFirst();
    if (!toma) {
      throw new NotFoundException({ codigo: 'toma_no_encontrada' });
    }
    return toma;
  }

  private consultar(trx: Trx, pacienteId: string) {
    return trx
      .selectFrom('clinica.tomas as tm')
      .innerJoin('clinica.tratamientos as t', 't.id', 'tm.tratamiento_id')
      .select([
        'tm.id',
        'tm.tratamiento_id as tratamientoId',
        'tm.programada_para as programadaPara',
        'tm.estado',
        'tm.tomada_en as tomadaEn',
        sql<number | null>`tm.dosis_cantidad::float8`.as('dosisCantidad'),
        'tm.motivo_omision as motivoOmision',
        'tm.nota',
        'tm.version',
        'tm.creado_en as creadoEn',
        'tm.actualizado_en as actualizadoEn',
      ])
      .where('tm.paciente_id', '=', pacienteId)
      .where('tm.eliminado_en', 'is', null)
      .where('t.eliminado_en', 'is', null)
      .$castTo<Toma>();
  }
}

function porcentaje(tomadas: number, programadas: number): number | null {
  return programadas === 0 ? null : Math.round((tomadas / programadas) * 1000) / 10;
}

function exigirNoFutura(instante: string | Date | null): void {
  if (instante !== null && new Date(instante).getTime() > Date.now() + TOLERANCIA_RELOJ_MS) {
    throw datosInvalidos('tomadaEn', 'no puede ser futura');
  }
}

function datosInvalidos(campo: string, mensaje: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ codigo: 'datos_invalidos', errores: [{ campo, mensaje }] });
}

const comoFecha = (valor: unknown): Date | null => (valor === null || valor === undefined ? null : new Date(valor as string));

function tomaDesdeJson(toma: Toma): Toma {
  return {
    ...toma,
    programadaPara: comoFecha(toma.programadaPara),
    tomadaEn: comoFecha(toma.tomadaEn),
    creadoEn: comoFecha(toma.creadoEn)!,
    actualizadoEn: comoFecha(toma.actualizadoEn)!,
  };
}
