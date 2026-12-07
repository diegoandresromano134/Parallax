import { Module } from '@nestjs/common';
import { CuentasModule } from '../cuentas/cuentas.module.js';
import { FacturacionModule } from '../facturacion/facturacion.module.js';
import { FamiliasController } from './familias.controller.js';
import { FamiliasService } from './familias.service.js';
import { InvitacionesController } from './invitaciones.controller.js';
import { InvitacionesService } from './invitaciones.service.js';
import { PermisosController } from './permisos.controller.js';
import { PermisosService } from './permisos.service.js';

/**
 * Módulo A · Nodos familiares: familias, dependientes, integrantes,
 * invitaciones (y emancipación) y permisos de acceso a la historia clínica.
 */
@Module({
  imports: [CuentasModule, FacturacionModule],
  controllers: [FamiliasController, InvitacionesController, PermisosController],
  providers: [FamiliasService, InvitacionesService, PermisosService],
})
export class FamiliasModule {}
