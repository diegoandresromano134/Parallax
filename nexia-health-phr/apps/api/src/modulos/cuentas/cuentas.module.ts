import { Module } from '@nestjs/common';
import { CuentasController } from './cuentas.controller.js';
import { CuentasRepositorio } from './cuentas.repositorio.js';

/**
 * Módulo A · Cuentas y nodos familiares.
 * Próximos casos de uso: registro (titular + familia + suscripción de prueba),
 * alta de dependientes, invitaciones de co-admin, permisos de acceso,
 * transferencia de titularidad y emancipación de dependientes.
 */
@Module({
  controllers: [CuentasController],
  providers: [CuentasRepositorio],
  exports: [CuentasRepositorio],
})
export class CuentasModule {}
