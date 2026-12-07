import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validarConfiguracion } from './config/configuracion.js';
import { CifradoModule } from './integraciones/cifrado/cifrado.module.js';
import { PagosModule } from './integraciones/pagos/pagos.module.js';
import { CuentasModule } from './modulos/cuentas/cuentas.module.js';
import { FacturacionModule } from './modulos/facturacion/facturacion.module.js';
import { FamiliasModule } from './modulos/familias/familias.module.js';
import { GuardAutenticacion } from './nucleo/autenticacion/guard-autenticacion.js';
import { BaseDeDatosModule } from './nucleo/base-de-datos/base-de-datos.module.js';
import { MonitoreoController } from './nucleo/monitoreo/monitoreo.controller.js';
import { TareasModule } from './nucleo/tareas/tareas.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validarConfiguracion }),
    BaseDeDatosModule,
    TareasModule,
    // Integraciones (puertos y adaptadores)
    CifradoModule,
    PagosModule,
    // Módulo A · núcleo de usuarios
    CuentasModule,
    FamiliasModule,
    FacturacionModule,
    // Módulos B-F: historia-clinica, medicacion, nutricion, biometria, laboratorio
  ],
  controllers: [MonitoreoController],
  providers: [{ provide: APP_GUARD, useClass: GuardAutenticacion }],
})
export class AppModule {}
