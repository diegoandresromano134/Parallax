import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { AccesoHistoria } from './acceso-historia.service.js';

/** Vista general de las historias clínicas y su registro de accesos. */
@Injectable()
export class HistoriasService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly db: ContextoDb,
  ) {}

  /** Historias que el actor puede abrir: la propia, las de sus dependientes y las compartidas con él. */
  accesibles(actorId: string) {
    return this.acceso.accesibles(actorId);
  }

  catalogoPatologias() {
    return this.db.sistema
      .selectFrom('clinica.patologias')
      .select([
        'codigo',
        'nombre',
        'categoria',
        'cie10',
        'snomed_ct as snomedCt',
        'es_sensible as esSensible',
        'esquema_parametros as esquemaParametros',
        'reglas',
        'version_reglas as versionReglas',
      ])
      .where('activa', '=', true)
      .orderBy('categoria')
      .orderBy('nombre')
      .execute();
  }

  resumen(actorId: string, usuarioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'resumen' } },
      async (trx, acceso) => {
        const persona = await trx
          .selectFrom('identidad.usuarios as u')
          .innerJoin('clinica.pacientes as p', 'p.id', 'u.paciente_id')
          .select(['u.id as usuarioId', 'u.nombre', 'u.apellido', 'u.fecha_nacimiento as fechaNacimiento', 'p.sexo_biologico as sexoBiologico'])
          .where('u.id', '=', acceso.usuarioId)
          .executeTakeFirstOrThrow();

        const cronicidadActiva = await trx
          .selectFrom('clinica.perfil_cronicidad as pc')
          .innerJoin('clinica.patologias as pa', 'pa.id', 'pc.patologia_id')
          .select(['pa.codigo as patologia', 'pa.nombre', 'pc.estado_clinico as estadoClinico', 'pc.es_reservado as esReservado'])
          .where('pc.paciente_id', '=', acceso.pacienteId)
          .where('pc.activo', '=', true)
          .orderBy('pa.nombre')
          .execute();

        const { rows } = await sql<{ eventos: number; estudios: number; bytes: string; disponible: string | null }>`
          select (select count(*)::int from clinica.eventos_medicos
                   where paciente_id = ${acceso.pacienteId} and eliminado_en is null) as eventos,
                 (select count(*)::int from clinica.estudios
                   where paciente_id = ${acceso.pacienteId} and eliminado_en is null) as estudios,
                 (select coalesce(sum(tamanio_bytes), 0) from clinica.estudios
                   where paciente_id = ${acceso.pacienteId} and eliminado_en is null) as bytes,
                 facturacion.almacenamiento_disponible(${acceso.pacienteId}::uuid) as disponible`.execute(trx);
        const conteos = rows[0]!;

        return {
          persona,
          acceso: {
            relacion: acceso.propio ? 'propia' : acceso.controlPleno ? 'a_cargo' : 'permiso',
            escritura: acceso.escritura,
            reservados: acceso.reservados,
            controlPleno: acceso.controlPleno,
          },
          cronicidadActiva,
          eventos: conteos.eventos,
          estudios: conteos.estudios,
          almacenamiento: {
            // Lo que ve el actor (sin reservados si no tiene acceso a ellos).
            usadoBytes: Number(conteos.bytes),
            // Cupo libre de la familia; null sin suscripción vigente.
            disponibleBytes: conteos.disponible === null ? null : Math.max(0, Number(conteos.disponible)),
          },
        };
      },
    );
  }

  /** Quién accedió a la historia (solo la propia persona o su custodio). Sin IP: es dato del actor. */
  accesos(actorId: string, usuarioId: string, limite: number, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', controlPleno: true, origen, detalle: { recurso: 'accesos' } },
      async (trx, acceso) => {
        const filas = await trx
          .selectFrom('trazabilidad.registro_accesos as r')
          .leftJoin('identidad.usuarios as u', 'u.id', 'r.actor_usuario_id')
          .select([
            'r.ocurrido_en as ocurridoEn',
            'r.accion',
            'r.resultado',
            'r.recurso_id as recursoId',
            'r.detalle',
            'u.id as actorId',
            'u.nombre as actorNombre',
            'u.apellido as actorApellido',
          ])
          .where('r.paciente_id', '=', acceso.pacienteId)
          .orderBy('r.ocurrido_en', 'desc')
          .limit(limite)
          .execute();
        return filas.map(({ actorId: id, actorNombre, actorApellido, ...resto }) => ({
          ...resto,
          actor: id ? { usuarioId: id, nombre: actorNombre, apellido: actorApellido } : null,
        }));
      },
    );
  }
}
