import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { ESTADOS_SUSCRIPCION_VIGENTE } from '../../nucleo/base-de-datos/tipos-db.js';

/** Plazo para completar el primer pago de una suscripción nueva antes de que expire. */
export const VENTANA_PRIMER_PAGO = '2 days';

@Injectable()
export class SuscripcionesService {
  /** Última versión activa y pública de un plan. */
  async planVigente(trx: Trx, codigo: string) {
    const plan = await trx
      .selectFrom('facturacion.planes')
      .selectAll()
      .where('codigo', '=', codigo)
      .where('activo', '=', true)
      .where('publico', '=', true)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (!plan) {
      throw new UnprocessableEntityException({ codigo: 'plan_inexistente' });
    }
    return plan;
  }

  /**
   * Primera suscripción de una familia nueva: período de prueba con los
   * créditos del plan, o pendiente de pago si el plan no tiene prueba.
   */
  async iniciar(trx: Trx, familiaId: string, plan: { id: string; dias_prueba: number }): Promise<void> {
    if (plan.dias_prueba > 0) {
      const { id } = await trx
        .insertInto('facturacion.suscripciones')
        .values({
          familia_id: familiaId,
          plan_id: plan.id,
          estado: 'prueba',
          periodo_actual_inicio: sql<Date>`now()`,
          periodo_actual_fin: sql<Date>`now() + make_interval(days => ${plan.dias_prueba})`,
          prueba_hasta: sql<Date>`now() + make_interval(days => ${plan.dias_prueba})`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await sql`select facturacion.abrir_periodo_creditos(${id}::uuid)`.execute(trx);
      return;
    }
    await this.crearPendienteDePago(trx, familiaId, plan.id);
  }

  /** Suscripción que espera la confirmación del primer cobro. */
  async crearPendienteDePago(trx: Trx, familiaId: string, planId: string) {
    return trx
      .insertInto('facturacion.suscripciones')
      .values({
        familia_id: familiaId,
        plan_id: planId,
        estado: 'pendiente_pago',
        periodo_actual_inicio: sql<Date>`now()`,
        periodo_actual_fin: sql<Date>`now() + ${VENTANA_PRIMER_PAGO}::interval`,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** Suscripción vigente de la familia, si tiene. */
  vigente(trx: Trx, familiaId: string) {
    return trx
      .selectFrom('facturacion.suscripciones')
      .selectAll()
      .where('familia_id', '=', familiaId)
      .where('estado', 'in', ESTADOS_SUSCRIPCION_VIGENTE)
      .executeTakeFirst();
  }

  /** Resumen para mostrar en la app (sin identificadores del proveedor de pago). */
  async resumen(trx: Trx, familiaId: string) {
    const fila = await trx
      .selectFrom('facturacion.suscripciones as s')
      .innerJoin('facturacion.planes as p', 'p.id', 's.plan_id')
      .select((eb) => [
        's.estado',
        'p.codigo as plan',
        'p.nombre as nombrePlan',
        'p.max_cuentas_autonomas as maxCuentasPropias',
        'p.max_dependientes as maxDependientes',
        's.periodo_actual_fin as periodoActualFin',
        's.prueba_hasta as pruebaHasta',
        's.cancelar_al_fin_periodo as cancelarAlFinPeriodo',
        eb('s.proveedor_suscripcion_id', 'is not', null).as('medioDePagoCargado'),
      ])
      .where('s.familia_id', '=', familiaId)
      .where('s.estado', 'in', ESTADOS_SUSCRIPCION_VIGENTE)
      .executeTakeFirst();
    return fila ?? null;
  }
}
