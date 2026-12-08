import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson, comoJsonLista } from '../../nucleo/base-de-datos/tipos-db.js';
import { AccesoHistoria, exigirEscrituraReservados } from '../historia-clinica/acceso-historia.service.js';
import { CatalogoPatologias } from '../historia-clinica/catalogo-patologias.js';
import { historialDe } from '../historia-clinica/historial-cambios.js';
import { principiosDeTratamiento, resolverMedicamento } from './consultas-medicacion.js';
import {
  type CambioTratamiento,
  hoyEn,
  type MOTIVOS_FINALIZACION,
  type NuevoTratamiento,
  type Pauta,
} from './esquemas-medicacion.js';
import { InteraccionesService } from './interacciones.service.js';
import { type Alerta, CANDIDATO, esBloqueante, type PrincipioDeItem, type Severidad, sinConfirmar } from './motor-interacciones.js';

export interface Tratamiento {
  id: string;
  /** Producto del vademécum, si se eligió uno. */
  medicamento: {
    id: string;
    nombreComercial: string;
    laboratorio: string | null;
    formaFarmaceutica: string;
    concentracion: string | null;
    presentacion: string | null;
  } | null;
  /** Código del principio activo, si se indicó por nombre genérico. */
  principioActivo: string | null;
  nombreLibre: string | null;
  /** Para mostrar: nombre comercial, genérico o libre. */
  nombre: string;
  principios: PrincipioDeItem[];
  dosis: { cantidad: number; unidad: string };
  pauta: Pauta;
  zonaHoraria: string;
  fechaInicio: string;
  fechaFin: string | null;
  indicaciones: string | null;
  prescriptor: string | null;
  patologia: string | null;
  /** No finalizado y sin fecha de fin pasada. */
  vigente: boolean;
  finalizadoEn: Date | null;
  motivoFinalizacion: (typeof MOTIVOS_FINALIZACION)[number] | null;
  alarmas: { activas: boolean; repetirCadaMinutos: number; repeticionesMaximas: number };
  avisarOmision: boolean;
  toleranciaMinutos: number;
  /** Alertas graves o contraindicadas aceptadas al registrarlo. */
  interaccionesConfirmadas: { clave: string; severidad: Severidad; titulo: string }[];
  esReservado: boolean;
  compartirConIa: boolean;
  origen: string;
  version: number;
  creadoEn: Date;
  actualizadoEn: Date;
}

type FilaTratamiento = Omit<Tratamiento, 'patologia'> & { patologiaId: string | null };

const COLUMNAS = sql`
  t.id,
  case when m.id is null then null else json_build_object(
    'id', m.id,
    'nombreComercial', m.nombre_comercial,
    'laboratorio', m.laboratorio,
    'formaFarmaceutica', m.forma_farmaceutica,
    'concentracion', m.concentracion,
    'presentacion', m.presentacion) end as medicamento,
  pa.codigo as "principioActivo",
  t.nombre_libre as "nombreLibre",
  coalesce(m.nombre_comercial, pa.nombre, t.nombre_libre) as nombre,
  ${principiosDeTratamiento()} as principios,
  json_build_object('cantidad', t.dosis_cantidad::float8, 'unidad', t.dosis_unidad) as dosis,
  t.pauta,
  t.zona_horaria as "zonaHoraria",
  t.fecha_inicio as "fechaInicio",
  t.fecha_fin as "fechaFin",
  t.indicaciones,
  t.prescriptor,
  t.patologia_id as "patologiaId",
  clinica.tratamiento_vigente(t) as vigente,
  t.finalizado_en as "finalizadoEn",
  t.motivo_finalizacion as "motivoFinalizacion",
  json_build_object(
    'activas', t.alarmas_activas,
    'repetirCadaMinutos', t.repetir_cada_minutos,
    'repeticionesMaximas', t.repeticiones_maximas) as alarmas,
  t.avisar_omision as "avisarOmision",
  t.tolerancia_minutos as "toleranciaMinutos",
  t.interacciones_confirmadas as "interaccionesConfirmadas",
  t.es_reservado as "esReservado",
  t.compartir_con_ia as "compartirConIa",
  t.origen,
  t.version,
  t.creado_en as "creadoEn",
  t.actualizado_en as "actualizadoEn"`;

/**
 * Gestor de tratamientos: qué toma la persona, cuánto, cuándo y hasta cuándo.
 *
 * Al registrar un tratamiento se validan las interacciones con la medicación
 * vigente; las alertas graves y contraindicadas hay que confirmarlas
 * (`confirmarInteracciones`) y quedan guardadas con el tratamiento. El
 * medicamento no se cambia: otro medicamento es otro tratamiento.
 */
@Injectable()
export class TratamientosService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly patologias: CatalogoPatologias,
    private readonly interacciones: InteraccionesService,
  ) {}

  listar(actorId: string, usuarioId: string, estado: 'vigentes' | 'finalizados' | 'todos', origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'tratamientos' } },
      (trx, acceso) => this.consultar(trx, acceso.pacienteId, { estado }),
    );
  }

  obtener(actorId: string, usuarioId: string, tratamientoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId: tratamientoId, detalle: { recurso: 'tratamiento' } },
      (trx, acceso) => this.buscar(trx, acceso.pacienteId, tratamientoId),
    );
  }

  /**
   * Alta con validación de interacciones. Si hay alertas bloqueantes sin
   * confirmar responde 409 `interacciones_sin_confirmar` con las alertas y las
   * claves a confirmar; con ellas en `confirmarInteracciones`, se registra.
   */
  crear(actorId: string, usuarioId: string, datos: NuevoTratamiento, origen: Origen): Promise<{ tratamiento: Tratamiento; alertas: Alerta[] }> {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.escritura', escritura: true, origen, detalle: { recurso: 'tratamiento', operacion: 'alta' } },
      async (trx, acceso) => {
        // Un alta a la vez por persona: dos altas simultáneas no se saltean la validación entre sí.
        await sql`select pg_advisory_xact_lock(hashtext(${`nexia_tratamientos_${acceso.pacienteId}`}))`.execute(trx);

        const medicamento = await resolverMedicamento(trx, datos, CANDIDATO);
        const patologia = datos.patologia ? await this.patologias.exigir(trx, datos.patologia) : null;
        const esReservado = datos.esReservado ?? (medicamento.sensible || patologia?.esSensible === true);
        exigirEscrituraReservados(acceso, esReservado);
        const fechaInicio = datos.fechaInicio ?? hoyEn(datos.zonaHoraria);
        validarFechas(fechaInicio, datos.fechaFin ?? null);

        const alertas = await this.interacciones.alertasDelCandidato(trx, acceso, {
          ...medicamento.item,
          confirmadas: datos.confirmarInteracciones,
        });
        const pendientes = sinConfirmar(alertas);
        if (pendientes.length > 0) {
          throw new ConflictException({ codigo: 'interacciones_sin_confirmar', requierenConfirmacion: pendientes, alertas });
        }

        const { id } = await trx
          .insertInto('clinica.tratamientos')
          .values({
            paciente_id: acceso.pacienteId,
            medicamento_id: medicamento.medicamentoId,
            principio_activo_id: medicamento.principioActivoId,
            nombre_libre: medicamento.nombreLibre,
            dosis_cantidad: String(datos.dosis.cantidad),
            dosis_unidad: datos.dosis.unidad,
            pauta: comoJson(datos.pauta),
            zona_horaria: datos.zonaHoraria,
            fecha_inicio: fechaInicio,
            fecha_fin: datos.fechaFin ?? null,
            indicaciones: datos.indicaciones ?? null,
            prescriptor: datos.prescriptor ?? null,
            patologia_id: patologia?.id ?? null,
            ...(datos.alarmas?.activas !== undefined && { alarmas_activas: datos.alarmas.activas }),
            ...(datos.alarmas?.repetirCadaMinutos !== undefined && { repetir_cada_minutos: datos.alarmas.repetirCadaMinutos }),
            ...(datos.alarmas?.repeticionesMaximas !== undefined && { repeticiones_maximas: datos.alarmas.repeticionesMaximas }),
            ...(datos.avisarOmision !== undefined && { avisar_omision: datos.avisarOmision }),
            ...(datos.toleranciaMinutos !== undefined && { tolerancia_minutos: datos.toleranciaMinutos }),
            interacciones_confirmadas: comoJsonLista(
              alertas.filter((a) => esBloqueante(a.severidad)).map(({ clave, severidad, titulo }) => ({ clave, severidad, titulo })),
            ),
            es_reservado: esReservado,
            compartir_con_ia: datos.compartirConIa ?? !esReservado,
          })
          .returning('id')
          .executeTakeFirstOrThrow();

        return { tratamiento: await this.buscar(trx, acceso.pacienteId, id), alertas };
      },
    );
  }

  /** Cambia la indicación (dosis, pauta, fechas, alarmas...): la agenda futura usa la nueva, la pasada conserva la anterior. */
  actualizar(actorId: string, usuarioId: string, tratamientoId: string, datos: CambioTratamiento, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: tratamientoId,
        detalle: { recurso: 'tratamiento', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, tratamientoId, datos.version);
        if (actual.finalizado_en !== null) {
          throw new ConflictException({ codigo: 'tratamiento_finalizado' });
        }
        const patologia =
          datos.patologia === undefined ? undefined : datos.patologia === null ? null : await this.patologias.exigir(trx, datos.patologia);
        // Vincularlo a una patología sensible lo reserva, salvo indicación expresa.
        const esReservado = datos.esReservado ?? (actual.es_reservado || patologia?.esSensible === true);
        exigirEscrituraReservados(acceso, actual.es_reservado || esReservado);
        // Al pasar a reservado deja de compartirse con la IA, salvo indicación expresa.
        const compartirConIa = datos.compartirConIa ?? (esReservado && !actual.es_reservado ? false : actual.compartir_con_ia);
        validarFechas(datos.fechaInicio ?? actual.fecha_inicio, datos.fechaFin === undefined ? actual.fecha_fin : datos.fechaFin);

        await trx
          .updateTable('clinica.tratamientos')
          .set({
            es_reservado: esReservado,
            compartir_con_ia: compartirConIa,
            ...(datos.dosis !== undefined && { dosis_cantidad: String(datos.dosis.cantidad), dosis_unidad: datos.dosis.unidad }),
            ...(datos.pauta !== undefined && { pauta: comoJson(datos.pauta) }),
            ...(datos.zonaHoraria !== undefined && { zona_horaria: datos.zonaHoraria }),
            ...(datos.fechaInicio !== undefined && { fecha_inicio: datos.fechaInicio }),
            ...(datos.fechaFin !== undefined && { fecha_fin: datos.fechaFin }),
            ...(datos.indicaciones !== undefined && { indicaciones: datos.indicaciones }),
            ...(datos.prescriptor !== undefined && { prescriptor: datos.prescriptor }),
            ...(patologia !== undefined && { patologia_id: patologia?.id ?? null }),
            ...(datos.alarmas?.activas !== undefined && { alarmas_activas: datos.alarmas.activas }),
            ...(datos.alarmas?.repetirCadaMinutos !== undefined && { repetir_cada_minutos: datos.alarmas.repetirCadaMinutos }),
            ...(datos.alarmas?.repeticionesMaximas !== undefined && { repeticiones_maximas: datos.alarmas.repeticionesMaximas }),
            ...(datos.avisarOmision !== undefined && { avisar_omision: datos.avisarOmision }),
            ...(datos.toleranciaMinutos !== undefined && { tolerancia_minutos: datos.toleranciaMinutos }),
          })
          .where('id', '=', actual.id)
          .execute();
        return this.buscar(trx, acceso.pacienteId, tratamientoId);
      },
    );
  }

  /** Termina el tratamiento ahora: deja de estar vigente y de generar agenda. Es definitivo. */
  finalizar(
    actorId: string,
    usuarioId: string,
    tratamientoId: string,
    datos: { motivo: (typeof MOTIVOS_FINALIZACION)[number]; version?: number },
    origen: Origen,
  ) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: tratamientoId,
        detalle: { recurso: 'tratamiento', operacion: 'finalizacion' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, tratamientoId, datos.version);
        if (actual.finalizado_en !== null) {
          throw new ConflictException({ codigo: 'tratamiento_finalizado' });
        }
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx
          .updateTable('clinica.tratamientos')
          .set({ finalizado_en: sql<Date>`now()`, motivo_finalizacion: datos.motivo })
          .where('id', '=', actual.id)
          .execute();
        return this.buscar(trx, acceso.pacienteId, tratamientoId);
      },
    );
  }

  /** Eliminación lógica de un registro erróneo (para dejar de tomarlo: finalizar). */
  eliminar(actorId: string, usuarioId: string, tratamientoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: tratamientoId,
        detalle: { recurso: 'tratamiento', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, tratamientoId);
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx
          .updateTable('clinica.tratamientos')
          .set({ eliminado_en: sql<Date>`now()` })
          .where('id', '=', actual.id)
          .execute();
      },
    );
  }

  historial(actorId: string, usuarioId: string, tratamientoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.lectura',
        controlPleno: true,
        origen,
        recursoId: tratamientoId,
        detalle: { recurso: 'tratamiento.historial' },
      },
      (trx, acceso) => historialDe(trx, acceso.pacienteId, 'tratamientos', tratamientoId),
    );
  }

  /** Tratamiento no eliminado, bloqueado para modificarlo; 409 si la versión del cliente quedó vieja. */
  private async bloquear(trx: Trx, pacienteId: string, tratamientoId: string, version?: number) {
    const actual = await trx
      .selectFrom('clinica.tratamientos')
      .selectAll()
      .where('id', '=', tratamientoId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!actual) {
      throw new NotFoundException({ codigo: 'tratamiento_no_encontrado' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, tratamientoId: string): Promise<Tratamiento> {
    const [tratamiento] = await this.consultar(trx, pacienteId, { id: tratamientoId });
    if (!tratamiento) {
      throw new NotFoundException({ codigo: 'tratamiento_no_encontrado' });
    }
    return tratamiento;
  }

  private async consultar(
    trx: Trx,
    pacienteId: string,
    filtro: { id?: string; estado?: 'vigentes' | 'finalizados' | 'todos' },
  ): Promise<Tratamiento[]> {
    const { rows } = await sql<FilaTratamiento>`
      select ${COLUMNAS}
        from clinica.tratamientos t
        left join vademecum.medicamentos m on m.id = t.medicamento_id
        left join vademecum.principios_activos pa on pa.id = t.principio_activo_id
       where t.paciente_id = ${pacienteId}
         and t.eliminado_en is null
         ${filtro.id === undefined ? sql`` : sql`and t.id = ${filtro.id}`}
         ${filtro.estado === 'vigentes' ? sql`and clinica.tratamiento_vigente(t)` : sql``}
         ${filtro.estado === 'finalizados' ? sql`and not clinica.tratamiento_vigente(t)` : sql``}
       order by clinica.tratamiento_vigente(t) desc, t.fecha_inicio desc, t.id desc`.execute(trx);

    const patologias = await this.patologias.porIds(
      trx,
      rows.flatMap((t) => (t.patologiaId ? [t.patologiaId] : [])),
    );
    return rows.map(({ patologiaId, ...t }) => ({ ...t, patologia: patologiaId ? (patologias.get(patologiaId)?.codigo ?? null) : null }));
  }
}

function validarFechas(fechaInicio: string, fechaFin: string | null): void {
  if (fechaFin !== null && fechaFin < fechaInicio) {
    throw new UnprocessableEntityException({
      codigo: 'datos_invalidos',
      errores: [{ campo: 'fechaFin', mensaje: 'no puede ser anterior a la fecha de inicio' }],
    });
  }
}
