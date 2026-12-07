import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req, UnauthorizedException, Inject } from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import { PROVEEDOR_PAGOS, type ProveedorPagos } from '../../integraciones/pagos/puerto-pagos.js';
import { Publico, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { NotificacionesPagoService } from './notificaciones-pago.service.js';
import { esquemaCompraCreditos, esquemaPagoSuscripcion, PagosService } from './pagos.service.js';

@Controller()
export class PagosController {
  constructor(
    private readonly db: ContextoDb,
    private readonly pagos: PagosService,
    private readonly notificaciones: NotificacionesPagoService,
    @Inject(PROVEEDOR_PAGOS) private readonly proveedor: ProveedorPagos,
  ) {}

  /** Devuelve la URL del checkout donde el titular autoriza el débito mensual. */
  @Post('familias/:familiaId/suscripcion/pago')
  iniciarSuscripcion(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Body({ schema: esquemaPagoSuscripcion }) datos: z.infer<typeof esquemaPagoSuscripcion>,
  ) {
    return this.pagos.iniciarSuscripcion(actorId, familiaId, datos);
  }

  @Post('familias/:familiaId/suscripcion/cancelacion')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancelarSuscripcion(@UsuarioActual() actorId: string, @Param('familiaId', conUuid) familiaId: string): Promise<void> {
    await this.pagos.cancelarSuscripcion(actorId, familiaId);
  }

  /** Up-sell: compra de un paquete de créditos de IA (vencen con el período en curso). */
  @Post('familias/:familiaId/compras-creditos')
  comprarCreditos(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Body({ schema: esquemaCompraCreditos }) datos: z.infer<typeof esquemaCompraCreditos>,
  ) {
    return this.pagos.comprarCreditos(actorId, familiaId, datos);
  }

  @Publico()
  @Get('paquetes-creditos')
  paquetes() {
    return this.db.sistema
      .selectFrom('facturacion.paquetes_creditos')
      .select(['codigo', 'nombre', 'creditos', 'precio', 'moneda'])
      .where('activo', '=', true)
      .orderBy('creditos')
      .execute();
  }

  /** Webhook de Mercado Pago (firma x-signature). 200 = aplicada; 5xx = reintentar. */
  @Publico()
  @Post('pagos/notificaciones/mercado-pago')
  @HttpCode(HttpStatus.OK)
  async notificacionMercadoPago(@Req() solicitud: Request): Promise<{ recibida: true }> {
    const notificacion = this.proveedor.interpretarNotificacion({
      encabezados: solicitud.headers,
      consulta: solicitud.query as Record<string, unknown>,
      cuerpo: solicitud.body,
    });
    if (!notificacion) {
      throw new UnauthorizedException({ codigo: 'firma_invalida' });
    }
    await this.notificaciones.procesar(notificacion);
    return { recibida: true };
  }
}
