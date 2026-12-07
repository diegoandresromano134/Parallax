import { Module } from '@nestjs/common';
import { CreditosIaService } from './creditos-ia.service.js';
import { NotificacionesPagoService } from './notificaciones-pago.service.js';
import { PagosController } from './pagos.controller.js';
import { PagosService } from './pagos.service.js';
import { PlanesController } from './planes.controller.js';
import { SuscripcionesService } from './suscripciones.service.js';

/**
 * Módulo A · Planes, suscripciones (Mercado Pago), paquetes de créditos y
 * medidor de créditos de IA. El proveedor de pagos llega por PagosModule.
 */
@Module({
  controllers: [PlanesController, PagosController],
  providers: [CreditosIaService, SuscripcionesService, PagosService, NotificacionesPagoService],
  exports: [CreditosIaService, SuscripcionesService],
})
export class FacturacionModule {}
