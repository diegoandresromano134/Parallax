import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { email, uuid } from '../../nucleo/validacion/esquemas.js';

export const esquemaNuevoPermiso = z
  .object({
    /** Por defecto, la propia persona; si no, un dependiente a cargo. */
    sujetoUsuarioId: uuid.optional(),
    emailBeneficiario: email,
    alcance: z.enum(['lectura', 'lectura_escritura']).default('lectura'),
    /** Datos reservados (p. ej. salud mental): solo con indicación expresa. */
    incluyeReservados: z.boolean().default(false),
    vigenteHasta: z.iso.datetime({ offset: true }).optional(),
    motivo: z.string().trim().max(500).optional(),
  })
  .refine((p) => !p.vigenteHasta || new Date(p.vigenteHasta) > new Date(), {
    path: ['vigenteHasta'],
    message: 'debe ser futura',
  });

/**
 * Delegación explícita de acceso a la historia clínica (p. ej. la madre
 * comparte la del hijo con el padre, que tiene su propia familia). La base
 * verifica que otorgue la propia persona o su custodio y que el beneficiario
 * tenga cuenta propia; RLS aplica el permiso en cada consulta clínica.
 */
@Injectable()
export class PermisosService {
  constructor(private readonly db: ContextoDb) {}

  otorgar(actorId: string, datos: z.infer<typeof esquemaNuevoPermiso>) {
    return this.db.comoUsuario(actorId, async (trx) => {
      const beneficiario = await trx
        .selectFrom('identidad.usuarios')
        .select('id')
        .where('email', '=', datos.emailBeneficiario)
        .where('tipo_cuenta', '=', 'autonoma')
        .where('estado', '=', 'activo')
        .executeTakeFirst();
      if (!beneficiario) {
        throw new NotFoundException({ codigo: 'beneficiario_no_encontrado' });
      }
      return trx
        .insertInto('identidad.permisos_acceso')
        .values({
          sujeto_usuario_id: datos.sujetoUsuarioId ?? actorId,
          beneficiario_usuario_id: beneficiario.id,
          otorgado_por_usuario_id: actorId,
          alcance: datos.alcance,
          incluye_reservados: datos.incluyeReservados,
          vigente_hasta: datos.vigenteHasta ?? null,
          motivo: datos.motivo ?? null,
        })
        .returning(['id', 'alcance', 'incluye_reservados as incluyeReservados', 'vigente_hasta as vigenteHasta'])
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Permisos vigentes que la persona dio (sobre sí misma o sobre sus
   * dependientes) y los que recibió.
   */
  listar(actorId: string) {
    return this.db.comoUsuario(actorId, async (trx) => {
      const base = trx
        .selectFrom('identidad.permisos_acceso as p')
        .innerJoin('identidad.usuarios as s', 's.id', 'p.sujeto_usuario_id')
        .innerJoin('identidad.usuarios as b', 'b.id', 'p.beneficiario_usuario_id')
        .select([
          'p.id',
          'p.sujeto_usuario_id as sujetoUsuarioId',
          sql<string>`s.nombre || ' ' || s.apellido`.as('sujeto'),
          'p.beneficiario_usuario_id as beneficiarioUsuarioId',
          sql<string>`b.nombre || ' ' || b.apellido`.as('beneficiario'),
          'p.alcance',
          'p.incluye_reservados as incluyeReservados',
          'p.vigente_desde as vigenteDesde',
          'p.vigente_hasta as vigenteHasta',
          'p.motivo',
        ])
        .where('p.revocado_en', 'is', null)
        .where((eb) => eb.or([eb('p.vigente_hasta', 'is', null), eb('p.vigente_hasta', '>', sql<Date>`now()`)]))
        .orderBy('p.creado_en');

      const otorgados = await base
        .where((eb) =>
          eb.or([
            eb('p.sujeto_usuario_id', '=', actorId),
            eb(sql<boolean>`identidad.es_custodio(${actorId}::uuid, p.sujeto_usuario_id)`, '=', true),
          ]),
        )
        .execute();
      const recibidos = await base.where('p.beneficiario_usuario_id', '=', actorId).execute();
      return { otorgados, recibidos };
    });
  }

  /** Revoca la propia persona, su custodio o el beneficiario (renuncia). */
  async revocar(actorId: string, permisoId: string): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      const resultado = await trx
        .updateTable('identidad.permisos_acceso as p')
        .set({ revocado_en: sql<Date>`now()`, revocado_por_usuario_id: actorId })
        .where('p.id', '=', permisoId)
        .where('p.revocado_en', 'is', null)
        .where((eb) =>
          eb.or([
            eb('p.sujeto_usuario_id', '=', actorId),
            eb('p.beneficiario_usuario_id', '=', actorId),
            eb(sql<boolean>`identidad.es_custodio(${actorId}::uuid, p.sujeto_usuario_id)`, '=', true),
          ]),
        )
        .executeTakeFirst();
      if (resultado.numUpdatedRows === 0n) {
        throw new NotFoundException({ codigo: 'permiso_no_encontrado' });
      }
    });
  }
}
