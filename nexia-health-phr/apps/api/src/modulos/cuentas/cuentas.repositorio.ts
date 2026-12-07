import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { ESTADOS_SUSCRIPCION_VIGENTE } from '../../nucleo/base-de-datos/tipos-db.js';

@Injectable()
export class CuentasRepositorio {
  /** Datos de la cuenta y de las familias activas del usuario (sin datos clínicos). */
  async obtenerPerfil(trx: Trx, usuarioId: string) {
    const usuario = await trx
      .selectFrom('identidad.usuarios')
      .select((eb) => [
        'id',
        'nombre',
        'apellido',
        'email',
        'fecha_nacimiento as fechaNacimiento',
        'tipo_cuenta as tipoCuenta',
        'zona_horaria as zonaHoraria',
        'idioma',
        eb('documento_hmac', 'is not', null).as('documentoCargado'),
      ])
      .where('id', '=', usuarioId)
      .executeTakeFirstOrThrow();

    const familias = await trx
      .selectFrom('identidad.miembros_familia as m')
      .innerJoin('identidad.familias as f', 'f.id', 'm.familia_id')
      .leftJoin('facturacion.suscripciones as s', (join) =>
        join.onRef('s.familia_id', '=', 'f.id').on('s.estado', 'in', ESTADOS_SUSCRIPCION_VIGENTE),
      )
      .leftJoin('facturacion.planes as p', 'p.id', 's.plan_id')
      .leftJoin('facturacion.saldos_ia as sa', (join) =>
        join
          .onRef('sa.familia_id', '=', 'f.id')
          .on((eb) => eb.and([eb('sa.periodo_inicio', '<=', sql<Date>`now()`), eb('sa.periodo_fin', '>', sql<Date>`now()`)])),
      )
      .select([
        'f.id as familiaId',
        'f.nombre as familia',
        'm.rol',
        's.estado as estadoSuscripcion',
        'p.codigo as plan',
        'sa.creditos_disponibles as creditosDisponibles',
        'sa.periodo_fin as creditosVencenEl',
      ])
      .where('m.usuario_id', '=', usuarioId)
      .where('m.estado', '=', 'activa')
      .where('f.estado', '=', 'activa')
      .orderBy('m.alta_en')
      .execute();

    return { ...usuario, familias };
  }
}
