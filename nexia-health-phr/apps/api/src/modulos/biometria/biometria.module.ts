import { Module } from '@nestjs/common';
import { TareasModule } from '../../nucleo/tareas/tareas.module.js';
import { HistoriaClinicaModule } from '../historia-clinica/historia-clinica.module.js';
import { DispositivosController } from './dispositivos.controller.js';
import { DispositivosService } from './dispositivos.service.js';
import { ParticionesBiometriaService } from './particiones-biometria.service.js';
import { RegistrosBiometricosController } from './registros.controller.js';
import { RegistrosBiometricosService } from './registros.service.js';
import { SincronizacionController } from './sincronizacion.controller.js';
import { SincronizacionService } from './sincronizacion.service.js';

/**
 * Módulo E · IoT y biometría: registros biométricos (manuales, de Apple
 * Salud, de Health Connect y de equipos Bluetooth), evaluación frente al
 * objetivo de la persona, resúmenes y avisos de valores críticos.
 *
 * Usa del módulo B el acceso a la historia y los rangos objetivo del motor
 * de reglas.
 */
@Module({
  imports: [HistoriaClinicaModule, TareasModule],
  controllers: [RegistrosBiometricosController, SincronizacionController, DispositivosController],
  providers: [RegistrosBiometricosService, SincronizacionService, DispositivosService, ParticionesBiometriaService],
})
export class BiometriaModule {}
