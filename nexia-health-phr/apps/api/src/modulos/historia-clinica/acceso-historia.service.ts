import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';

/** Qué puede hacer el actor con la historia de una persona (lo mismo que aplica RLS). */
export interface AccesoPaciente {
  usuarioId: string;
  /** Seudónimo clínico. Uso interno: nunca sale en las respuestas. */
  pacienteId: string;
  /** El actor es la propia persona. */
  propio: boolean;
  /** La propia persona o su custodio: ve el historial de cambios y el registro de accesos. */
  controlPleno: boolean;
  escritura: boolean;
  /** Ve los datos reservados (p. ej. salud mental). */
  reservados: boolean;
  escrituraReservados: boolean;
}

/** Acciones que quedan en trazabilidad.registro_accesos. */
export type AccionHistoria =
  | 'clinica.historia.lectura'
  | 'clinica.historia.escritura'
  | 'clinica.estudio.carga'
  | 'clinica.estudio.descarga';

interface Pedido {
  accion: AccionHistoria;
  /** Exige permiso de escritura (403 si solo puede leer). */
  escritura?: boolean;
  /** Exige control pleno: historial de cambios y registro de accesos. */
  controlPleno?: boolean;
  origen: Origen;
  recursoId?: string;
  detalle?: Record<string, unknown>;
}

type MotivoDenegado = 'sin_acceso' | 'sin_permiso_de_escritura' | 'requiere_control_pleno';

class AccesoDenegado extends Error {
  constructor(
    readonly pacienteId: string,
    readonly motivo: MotivoDenegado,
  ) {
    super(motivo);
  }
}

const PERFIL_ACCESO = sql<{
  usuarioId: string;
  pacienteId: string;
  controlPleno: boolean;
  lectura: boolean;
  escritura: boolean;
  reservados: boolean;
  escrituraReservados: boolean;
}>`
  u.id as "usuarioId",
  u.paciente_id as "pacienteId",
  u.paciente_id = any (a.a_cargo) as "controlPleno",
  u.paciente_id = any (a.lectura) as "lectura",
  u.paciente_id = any (a.escritura) as "escritura",
  u.paciente_id = any (a.reservados) as "reservados",
  u.paciente_id = any (a.escritura_reservados) as "escrituraReservados"`;

const ACCESOS_DEL_ACTOR = sql`
  select identidad.pacientes_a_cargo() as a_cargo,
         identidad.pacientes_accesibles(false, false) as lectura,
         identidad.pacientes_accesibles(true, false) as escritura,
         identidad.pacientes_accesibles(false, true) as reservados,
         identidad.pacientes_accesibles(true, true) as escritura_reservados`;

/**
 * Puerta de entrada a la historia clínica de una persona.
 *
 * Resuelve qué puede hacer el actor (las mismas funciones que usa RLS),
 * registra el acceso cuando el actor no es la propia persona y ejecuta el
 * trabajo en la misma transacción. Si el actor no tiene acceso responde 404
 * (no revela si la persona existe) y deja el intento denegado registrado.
 */
@Injectable()
export class AccesoHistoria {
  constructor(private readonly db: ContextoDb) {}

  async ejecutar<T>(
    actorId: string,
    usuarioId: string,
    pedido: Pedido,
    trabajo: (trx: Trx, acceso: AccesoPaciente) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.db.comoUsuario(actorId, async (trx) => {
        const acceso = await this.resolver(trx, actorId, usuarioId);
        if (pedido.escritura && !acceso.escritura) {
          throw new AccesoDenegado(acceso.pacienteId, 'sin_permiso_de_escritura');
        }
        if (pedido.controlPleno && !acceso.controlPleno) {
          throw new AccesoDenegado(acceso.pacienteId, 'requiere_control_pleno');
        }
        if (!acceso.propio) {
          await this.registrar(trx, actorId, acceso.pacienteId, pedido, 'permitido');
        }
        return trabajo(trx, acceso);
      });
    } catch (error) {
      if (error instanceof AccesoDenegado) {
        // La transacción se revirtió: el intento se registra aparte.
        await this.registrar(this.db.sistema, actorId, error.pacienteId, pedido, 'denegado', { motivo: error.motivo });
        throw error.motivo === 'sin_acceso'
          ? new NotFoundException({ codigo: 'historia_no_encontrada' })
          : new ForbiddenException({ codigo: error.motivo });
      }
      throw error;
    }
  }

  /** Personas cuya historia puede ver el actor, empezando por la propia. */
  async accesibles(actorId: string) {
    return this.db.comoUsuario(actorId, async (trx) => {
      const { rows } = await sql<{
        usuarioId: string;
        nombre: string;
        apellido: string;
        fechaNacimiento: string;
        controlPleno: boolean;
        escritura: boolean;
        reservados: boolean;
      }>`
        with a as (${ACCESOS_DEL_ACTOR})
        select ${PERFIL_ACCESO}, u.nombre, u.apellido, u.fecha_nacimiento as "fechaNacimiento"
          from identidad.usuarios u cross join a
         where u.paciente_id = any (a.lectura)
           and u.eliminado_en is null
         order by u.id = ${actorId} desc, u.nombre, u.apellido`.execute(trx);
      return rows.map(({ usuarioId, nombre, apellido, fechaNacimiento, controlPleno, escritura, reservados }) => ({
        usuarioId,
        nombre,
        apellido,
        fechaNacimiento,
        relacion: usuarioId === actorId ? 'propia' : controlPleno ? 'a_cargo' : 'permiso',
        escritura,
        reservados,
      }));
    });
  }

  private async resolver(trx: Trx, actorId: string, usuarioId: string): Promise<AccesoPaciente> {
    const { rows } = await sql<{
      usuarioId: string;
      pacienteId: string;
      controlPleno: boolean;
      lectura: boolean;
      escritura: boolean;
      reservados: boolean;
      escrituraReservados: boolean;
    }>`
      with a as (${ACCESOS_DEL_ACTOR})
      select ${PERFIL_ACCESO}
        from identidad.usuarios u cross join a
       where u.id = ${usuarioId}
         and u.eliminado_en is null`.execute(trx);
    const fila = rows[0];
    if (!fila) {
      throw new NotFoundException({ codigo: 'historia_no_encontrada' });
    }
    if (!fila.lectura) {
      throw new AccesoDenegado(fila.pacienteId, 'sin_acceso');
    }
    return {
      usuarioId: fila.usuarioId,
      pacienteId: fila.pacienteId,
      propio: fila.usuarioId === actorId,
      controlPleno: fila.controlPleno,
      escritura: fila.escritura,
      reservados: fila.reservados,
      escrituraReservados: fila.escrituraReservados,
    };
  }

  private async registrar(
    db: Trx | ContextoDb['sistema'],
    actorId: string,
    pacienteId: string,
    pedido: Pedido,
    resultado: 'permitido' | 'denegado',
    detalle: Record<string, unknown> = {},
  ): Promise<void> {
    await db
      .insertInto('trazabilidad.registro_accesos')
      .values({
        actor_usuario_id: actorId,
        paciente_id: pacienteId,
        accion: pedido.accion,
        recurso_id: pedido.recursoId ?? null,
        resultado,
        ip: pedido.origen.ip,
        agente_usuario: pedido.origen.agenteUsuario,
        detalle: comoJson({ ...pedido.detalle, ...detalle }),
      })
      .execute();
  }
}

/** Para escribir datos reservados hace falta permiso explícito sobre ellos. */
export function exigirEscrituraReservados(acceso: AccesoPaciente, reservado: boolean): void {
  if (reservado && !acceso.escrituraReservados) {
    throw new ForbiddenException({ codigo: 'sin_acceso_a_datos_reservados' });
  }
}
