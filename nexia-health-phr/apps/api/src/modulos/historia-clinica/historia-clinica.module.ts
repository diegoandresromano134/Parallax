import { Module } from '@nestjs/common';
import { TareasModule } from '../../nucleo/tareas/tareas.module.js';
import { AccesoHistoria } from './acceso-historia.service.js';
import { CronicidadController } from './cronicidad.controller.js';
import { CronicidadService } from './cronicidad.service.js';
import { EstudiosController } from './estudios.controller.js';
import { EstudiosService } from './estudios.service.js';
import { EventosController } from './eventos.controller.js';
import { EventosService } from './eventos.service.js';
import { HistoriasController } from './historias.controller.js';
import { HistoriasService } from './historias.service.js';
import { MotorReglasService } from './motor-reglas.service.js';
import { PurgaArchivosService } from './purga-archivos.service.js';
import { ValidadorParametros } from './validador-parametros.js';

/**
 * Módulo B · Historia clínica: perfil de cronicidad (toggles) y motor de
 * reglas, eventos médicos y repositorio de estudios.
 *
 * Exporta AccesoHistoria y MotorReglasService para los módulos que aplican
 * las reglas (D, E y F).
 */
@Module({
  imports: [TareasModule],
  controllers: [HistoriasController, CronicidadController, EventosController, EstudiosController],
  providers: [
    AccesoHistoria,
    ValidadorParametros,
    MotorReglasService,
    HistoriasService,
    CronicidadService,
    EventosService,
    EstudiosService,
    PurgaArchivosService,
  ],
  exports: [AccesoHistoria, MotorReglasService],
})
export class HistoriaClinicaModule {}
