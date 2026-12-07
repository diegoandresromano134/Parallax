import { Module } from '@nestjs/common';
import { ConsentimientosController } from './consentimientos.controller.js';
import { ConsentimientosService } from './consentimientos.service.js';
import { CuentasController } from './cuentas.controller.js';
import { CuentasRepositorio } from './cuentas.repositorio.js';
import { CuentasService } from './cuentas.service.js';

/**
 * Módulo A · Cuentas: registro, perfil y consentimientos (Ley 25.326).
 * Las familias, invitaciones y permisos viven en el módulo `familias`.
 */
@Module({
  controllers: [CuentasController, ConsentimientosController],
  providers: [CuentasService, CuentasRepositorio, ConsentimientosService],
  exports: [CuentasService, ConsentimientosService],
})
export class CuentasModule {}
