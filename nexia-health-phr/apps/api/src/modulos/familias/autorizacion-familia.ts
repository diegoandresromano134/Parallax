import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { RolFamiliar } from '../../nucleo/base-de-datos/tipos-db.js';

/** Titular y co-administradores: gestionan la familia y a sus dependientes. */
export const ADMINISTRADORES = ['titular', 'co_admin'] as const satisfies readonly RolFamiliar[];

/** Integrantes con app propia (los dependientes no inician sesión). */
export const CON_CUENTA_PROPIA = ['titular', 'co_admin', 'miembro'] as const satisfies readonly RolFamiliar[];

/**
 * Rol del usuario en una familia activa, exigiendo uno de los permitidos.
 * A quien no integra la familia se le responde 404 (no se revela que existe).
 */
export async function exigirRol(
  trx: Trx,
  familiaId: string,
  usuarioId: string,
  permitidos: readonly RolFamiliar[],
): Promise<RolFamiliar> {
  const fila = await trx
    .selectFrom('identidad.miembros_familia as m')
    .innerJoin('identidad.familias as f', 'f.id', 'm.familia_id')
    .select('m.rol')
    .where('m.familia_id', '=', familiaId)
    .where('m.usuario_id', '=', usuarioId)
    .where('m.estado', '=', 'activa')
    .where('f.estado', '=', 'activa')
    .executeTakeFirst();

  if (!fila) {
    throw new NotFoundException({ codigo: 'familia_no_encontrada' });
  }
  if (!permitidos.includes(fila.rol)) {
    throw new ForbiddenException({ codigo: 'rol_insuficiente' });
  }
  return fila.rol;
}

/** Membresía activa de otra persona en la familia, o 404. */
export async function integranteActivo(trx: Trx, familiaId: string, usuarioId: string) {
  const fila = await trx
    .selectFrom('identidad.miembros_familia as m')
    .innerJoin('identidad.usuarios as u', 'u.id', 'm.usuario_id')
    .select(['m.id', 'm.rol', 'm.parentesco', 'u.fecha_nacimiento as fechaNacimiento', 'u.tipo_cuenta as tipoCuenta'])
    .where('m.familia_id', '=', familiaId)
    .where('m.usuario_id', '=', usuarioId)
    .where('m.estado', '=', 'activa')
    .executeTakeFirst();
  if (!fila) {
    throw new NotFoundException({ codigo: 'integrante_no_encontrado' });
  }
  return fila;
}
