import { Module } from '@nestjs/common';
import { CreditosIaService } from './creditos-ia.service.js';
import { PlanesController } from './planes.controller.js';

/**
 * Módulo A · Planes, suscripciones y créditos de IA.
 * Próximos casos de uso: alta/renovación de suscripción (webhooks del
 * proveedor de pago), compra de paquetes de créditos y recolector periódico
 * de reservas vencidas.
 */
@Module({
  controllers: [PlanesController],
  providers: [CreditosIaService],
  exports: [CreditosIaService],
})
export class FacturacionModule {}
