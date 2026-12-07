import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Configuracion } from '../../config/configuracion.js';
import { PROVEEDOR_PAGOS, type ProveedorPagos, referencia } from '../../integraciones/pagos/puerto-pagos.js';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { CON_CUENTA_PROPIA, exigirRol } from '../familias/autorizacion-familia.js';
import { SuscripcionesService } from './suscripciones.service.js';

const codigoCatalogo = z.string().regex(/^[a-z0-9_]{1,40}$/);

export const esquemaPagoSuscripcion = z.object({
  /** Solo para volver a suscribirse (sin suscripción vigente); si no, se usa el plan actual. */
  plan: codigoCatalogo.optional(),
});

export const esquemaCompraCreditos = z.object({ paquete: codigoCatalogo });

/**
 * Casos de uso de pago iniciados por la persona. Cada uno prepara el estado
 * en una transacción corta y recién después llama al proveedor: el resultado
 * real (autorización, cobro) llega por notificación.
 */
@Injectable()
export class PagosService {
  private readonly urlApp: string;

  constructor(
    private readonly db: ContextoDb,
    private readonly suscripciones: SuscripcionesService,
    @Inject(PROVEEDOR_PAGOS) private readonly proveedor: ProveedorPagos,
    config: ConfigService<Configuracion, true>,
  ) {
    this.urlApp = config.get('URL_PUBLICA_APP', { infer: true });
  }

  /**
   * El titular carga el medio de pago. Durante la prueba, el primer débito
   * ocurre al terminar la prueba; sin suscripción vigente, se crea una
   * pendiente de pago y el débito es inmediato.
   */
  async iniciarSuscripcion(actorId: string, familiaId: string, datos: z.infer<typeof esquemaPagoSuscripcion>) {
    const pedido = await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ['titular']);
      let suscripcion = await this.suscripciones.vigente(trx, familiaId);

      if (suscripcion?.proveedor_suscripcion_id) {
        throw new ConflictException({ codigo: 'medio_de_pago_ya_cargado' });
      }
      if (suscripcion && suscripcion.estado !== 'prueba' && suscripcion.estado !== 'pendiente_pago') {
        throw new ConflictException({ codigo: 'suscripcion_gestionada_manualmente' });
      }
      if (!suscripcion) {
        if (!datos.plan) {
          throw new UnprocessableEntityException({ codigo: 'plan_requerido' });
        }
        const plan = await this.suscripciones.planVigente(trx, datos.plan);
        suscripcion = await this.suscripciones.crearPendienteDePago(trx, familiaId, plan.id);
      }

      const plan = await trx
        .selectFrom('facturacion.planes')
        .select(['nombre', 'precio_mensual', 'moneda'])
        .where('id', '=', suscripcion.plan_id)
        .executeTakeFirstOrThrow();
      // En prueba, el primer débito es al terminarla (si todavía no terminó).
      const finPrueba = suscripcion.estado === 'prueba' ? suscripcion.periodo_actual_fin : null;
      return {
        suscripcionId: suscripcion.id,
        inicio: finPrueba && finPrueba > new Date() ? finPrueba : null,
        plan,
        email: await this.emailDe(trx, actorId),
      };
    });

    const { urlPago } = await this.proveedor.crearSuscripcion({
      referencia: referencia('suscripcion', pedido.suscripcionId),
      motivo: `Nexia Health · ${pedido.plan.nombre}`,
      emailPagador: pedido.email,
      monto: pedido.plan.precio_mensual,
      moneda: pedido.plan.moneda,
      inicio: pedido.inicio,
      urlRetorno: `${this.urlApp}/familias/${familiaId}/suscripcion`,
    });
    return { urlPago };
  }

  /**
   * Cancela al fin del período pagado: primero en el proveedor (para que no
   * haya más débitos) y después en la base. La familia conserva el acceso
   * hasta el fin del período; la historia clínica, siempre.
   */
  async cancelarSuscripcion(actorId: string, familiaId: string): Promise<void> {
    const suscripcion = await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ['titular']);
      return this.suscripciones.vigente(trx, familiaId);
    });
    if (!suscripcion || suscripcion.cancelar_al_fin_periodo) {
      throw new ConflictException({ codigo: 'sin_suscripcion_cancelable' });
    }
    if (suscripcion.proveedor_suscripcion_id) {
      await this.proveedor.cancelarSuscripcion(suscripcion.proveedor_suscripcion_id);
    }
    await this.db.sistema
      .updateTable('facturacion.suscripciones')
      .set({ cancelar_al_fin_periodo: true })
      .where('id', '=', suscripcion.id)
      .execute();
  }

  /** Cualquier integrante con cuenta propia puede comprar créditos para la familia. */
  async comprarCreditos(actorId: string, familiaId: string, datos: z.infer<typeof esquemaCompraCreditos>) {
    const compra = await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, CON_CUENTA_PROPIA);
      const periodoAbierto = await trx
        .selectFrom('facturacion.saldos_ia')
        .select('id')
        .where('familia_id', '=', familiaId)
        .where('periodo_inicio', '<=', sql<Date>`now()`)
        .where('periodo_fin', '>', sql<Date>`now()`)
        .executeTakeFirst();
      if (!periodoAbierto) {
        throw new ConflictException({ codigo: 'sin_periodo_de_creditos' });
      }
      const paquete = await trx
        .selectFrom('facturacion.paquetes_creditos')
        .selectAll()
        .where('codigo', '=', datos.paquete)
        .where('activo', '=', true)
        .executeTakeFirst();
      if (!paquete) {
        throw new UnprocessableEntityException({ codigo: 'paquete_inexistente' });
      }
      const { id } = await trx
        .insertInto('facturacion.compras_creditos')
        .values({
          familia_id: familiaId,
          paquete_id: paquete.id,
          comprador_usuario_id: actorId,
          creditos: paquete.creditos,
          precio: paquete.precio,
          moneda: paquete.moneda,
          proveedor_pago: 'mercado_pago',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { id, paquete, email: await this.emailDe(trx, actorId) };
    });

    const { urlPago } = await this.proveedor.crearPagoUnico({
      referencia: referencia('compra', compra.id),
      titulo: `Nexia Health · ${compra.paquete.nombre}`,
      emailPagador: compra.email,
      monto: compra.paquete.precio,
      moneda: compra.paquete.moneda,
      urlRetorno: `${this.urlApp}/familias/${familiaId}/creditos`,
    });
    return { compraId: compra.id, urlPago };
  }

  private async emailDe(trx: Trx, usuarioId: string): Promise<string> {
    const { email } = await trx
      .selectFrom('identidad.usuarios')
      .select('email')
      .where('id', '=', usuarioId)
      .executeTakeFirstOrThrow();
    return email!; // toda cuenta autónoma tiene email (restricción en la base)
  }
}
