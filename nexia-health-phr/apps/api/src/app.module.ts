import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validarConfiguracion } from './config/configuracion.js';
import { AlmacenamientoModule } from './integraciones/almacenamiento/almacenamiento.module.js';
import { CifradoModule } from './integraciones/cifrado/cifrado.module.js';
import { PagosModule } from './integraciones/pagos/pagos.module.js';
import { VisionModule } from './integraciones/vision/vision.module.js';
import { BiometriaModule } from './modulos/biometria/biometria.module.js';
import { CuentasModule } from './modulos/cuentas/cuentas.module.js';
import { FacturacionModule } from './modulos/facturacion/facturacion.module.js';
import { FamiliasModule } from './modulos/familias/familias.module.js';
import { HistoriaClinicaModule } from './modulos/historia-clinica/historia-clinica.module.js';
import { MedicacionModule } from './modulos/medicacion/medicacion.module.js';
import { NutricionModule } from './modulos/nutricion/nutricion.module.js';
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
    AlmacenamientoModule,
    CifradoModule,
    PagosModule,
    VisionModule,
    // Módulo A · núcleo de usuarios
    CuentasModule,
    FamiliasModule,
    FacturacionModule,
    // Módulo B · historia clínica
    HistoriaClinicaModule,
    // Módulo C · vademécum y adherencia
    MedicacionModule,
    // Módulo D · motor metabólico y nutricional
    NutricionModule,
    // Módulo E · IoT y biometría
    BiometriaModule,
    // Módulo F: laboratorio
  ],
  controllers: [MonitoreoController],
  providers: [{ provide: APP_GUARD, useClass: GuardAutenticacion }],
})
export class AppModule {}
