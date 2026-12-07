import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validarConfiguracion } from './config/configuracion.js';
import { CuentasModule } from './modulos/cuentas/cuentas.module.js';
import { FacturacionModule } from './modulos/facturacion/facturacion.module.js';
import { GuardAutenticacion } from './nucleo/autenticacion/guard-autenticacion.js';
import { BaseDeDatosModule } from './nucleo/base-de-datos/base-de-datos.module.js';
import { MonitoreoController } from './nucleo/monitoreo/monitoreo.controller.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validarConfiguracion }),
    BaseDeDatosModule,
    // Módulo A
    CuentasModule,
    FacturacionModule,
    // Módulos B-F: historia-clinica, medicacion, nutricion, biometria, laboratorio
  ],
  controllers: [MonitoreoController],
  providers: [{ provide: APP_GUARD, useClass: GuardAutenticacion }],
})
export class AppModule {}
