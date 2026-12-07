import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import {
  leerReferencia,
  type NotificacionPago,
  PROVEEDOR_PAGOS,
  type ProveedorPagos,
} from '../../integraciones/pagos/puerto-pagos.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { ESTADOS_SUSCRIPCION_VIGENTE } from '../../nucleo/base-de-datos/tipos-db.js';

const PROVEEDOR = 'mercado_pago' as const;

/**
 * Procesa las notificaciones del proveedor de pagos. Idempotente: cada
 * notificación se registra una vez (facturacion.eventos_pago) y los cambios
 * de estado los aplican funciones SQL idempotentes. Si algo falla, se
 * registra el error y se responde 500 para que el proveedor reintente.
 */
@Injectable()
export class NotificacionesPagoService {
  private readonly logger = new Logger(NotificacionesPagoService.name);

  constructor(
    private readonly db: ContextoDb,
    @Inject(PROVEEDOR_PAGOS) private readonly proveedor: ProveedorPagos,
  ) {}

  async procesar(notificacion: NotificacionPago): Promise<void> {
    const evento = await this.db.sistema
      .insertInto('facturacion.eventos_pago')
      .values({
        proveedor_pago: PROVEEDOR,
        evento_id: notificacion.eventoId.slice(0, 200),
        tipo: notificacion.tipoProveedor.slice(0, 80),
        recurso_id: notificacion.recursoId.slice(0, 120),
      })
      .onConflict((oc) =>
        oc.columns(['proveedor_pago', 'evento_id']).doUpdateSet((eb) => ({ intentos: eb('facturacion.eventos_pago.intentos', '+', 1) })),
      )
      .returning(['id', 'procesado_en'])
      .executeTakeFirstOrThrow();
    if (evento.procesado_en) {
      return; // reintento de una notificación ya aplicada
    }

    try {
      switch (notificacion.tipo) {
        case 'suscripcion':
          await this.alCambiarSuscripcion(notificacion.recursoId);
          break;
        case 'cobro_suscripcion':
          await this.alCobrarSuscripcion(notificacion.recursoId);
          break;
        case 'pago':
          await this.alCambiarPago(notificacion.recursoId);
          break;
        case 'otro':
          break;
      }
      await this.db.sistema
        .updateTable('facturacion.eventos_pago')
        .set({ procesado_en: sql<Date>`now()`, ultimo_error: null })
        .where('id', '=', evento.id)
        .execute();
    } catch (error) {
      const mensaje = error instanceof Error ? error.message : String(error);
      await this.db.sistema
        .updateTable('facturacion.eventos_pago')
        .set({ ultimo_error: mensaje.slice(0, 500) })
        .where('id', '=', evento.id)
        .execute();
      throw error;
    }
  }

  /** La persona autorizó (o canceló) el débito automático. */
  private async alCambiarSuscripcion(proveedorSuscripcionId: string): Promise<void> {
    const externa = await this.proveedor.obtenerSuscripcion(proveedorSuscripcionId);
    if (externa.estado === 'autorizada') {
      await this.vincular(externa.id, externa.referencia);
    } else if (externa.estado === 'cancelada') {
      await this.db.sistema
        .updateTable('facturacion.suscripciones')
        .set({ cancelar_al_fin_periodo: true })
        .where('proveedor_pago', '=', PROVEEDOR)
        .where('proveedor_suscripcion_id', '=', externa.id)
        .where('estado', 'in', ESTADOS_SUSCRIPCION_VIGENTE)
        .execute();
    }
  }

  /** Débito mensual: aprobado renueva el período; rechazado puede dejarla en mora. */
  private async alCobrarSuscripcion(cobroId: string): Promise<void> {
    const cobro = await this.proveedor.obtenerCobroSuscripcion(cobroId);
    let suscripcionId = await this.suscripcionVinculada(cobro.suscripcionId);
    if (!suscripcionId) {
      // El débito puede llegar antes que la notificación de autorización.
      const externa = await this.proveedor.obtenerSuscripcion(cobro.suscripcionId);
      suscripcionId = await this.vincular(externa.id, externa.referencia);
    }
    if (!suscripcionId) {
      this.logger.warn(`Débito ${cobro.id} de una suscripción externa sin vínculo vigente`);
      return;
    }
    await sql`select facturacion.registrar_cobro_suscripcion(
      ${suscripcionId}::uuid, ${PROVEEDOR}::facturacion.proveedor_pago, ${cobro.id},
      ${cobro.estado}::facturacion.estado_cobro, ${cobro.monto}::numeric, ${cobro.moneda}::char(3)
    )`.execute(this.db.sistema);
  }

  /** Pago único: hoy, paquetes de créditos. */
  private async alCambiarPago(pagoId: string): Promise<void> {
    const pago = await this.proveedor.obtenerPago(pagoId);
    const compraId = leerReferencia(pago.referencia, 'compra');
    if (!compraId) {
      return; // p. ej. el pago que respalda un débito de suscripción: se procesa por su propio tópico
    }
    if (pago.estado === 'aprobado') {
      await sql`select facturacion.acreditar_compra(${compraId}::uuid, ${pago.id})`.execute(this.db.sistema);
    } else if (pago.estado === 'rechazado') {
      await this.db.sistema
        .updateTable('facturacion.compras_creditos')
        .set({ estado: 'rechazada' })
        .where('id', '=', compraId)
        .where('estado', '=', 'pendiente')
        .execute();
    } else if (pago.estado === 'reembolsado') {
      this.logger.warn(`Reembolso del pago de la compra ${compraId}: requiere revisión manual de créditos`);
    }
  }

  private async suscripcionVinculada(proveedorSuscripcionId: string): Promise<string | null> {
    const fila = await this.db.sistema
      .selectFrom('facturacion.suscripciones')
      .select('id')
      .where('proveedor_pago', '=', PROVEEDOR)
      .where('proveedor_suscripcion_id', '=', proveedorSuscripcionId)
      .executeTakeFirst();
    return fila?.id ?? null;
  }

  /**
   * Asocia la suscripción externa autorizada con la propia (por su referencia).
   * Si la propia ya tiene otro medio de pago o dejó de estar vigente, la
   * externa se cancela para que no haya débitos duplicados ni huérfanos.
   */
  private async vincular(proveedorSuscripcionId: string, referenciaExterna: string | null): Promise<string | null> {
    const suscripcionId = leerReferencia(referenciaExterna, 'suscripcion');
    if (!suscripcionId) {
      return null;
    }
    const resultado = await this.db.sistema
      .updateTable('facturacion.suscripciones')
      .set({ proveedor_pago: PROVEEDOR, proveedor_suscripcion_id: proveedorSuscripcionId })
      .where('id', '=', suscripcionId)
      .where('estado', 'in', ESTADOS_SUSCRIPCION_VIGENTE)
      .where('proveedor_suscripcion_id', 'is', null)
      .executeTakeFirst();
    if (resultado.numUpdatedRows > 0n) {
      return suscripcionId;
    }
    const yaVinculada = await this.suscripcionVinculada(proveedorSuscripcionId);
    if (yaVinculada) {
      return yaVinculada;
    }
    this.logger.warn(`Suscripción externa sin destino vigente (${suscripcionId}): se cancela`);
    await this.proveedor.cancelarSuscripcion(proveedorSuscripcionId);
    return null;
  }
}
