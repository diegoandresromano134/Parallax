import { Module } from '@nestjs/common';
import { TareasModule } from '../../nucleo/tareas/tareas.module.js';
import { HistoriaClinicaModule } from '../historia-clinica/historia-clinica.module.js';
import { AvisosTomasService } from './avisos-tomas.service.js';
import { FuenteMedicacionService } from './fuente-medicacion.service.js';
import { InteraccionesController } from './interacciones.controller.js';
import { InteraccionesService } from './interacciones.service.js';
import { TomasController } from './tomas.controller.js';
import { TomasService } from './tomas.service.js';
import { TratamientosController } from './tratamientos.controller.js';
import { TratamientosService } from './tratamientos.service.js';
import { VademecumController } from './vademecum.controller.js';
import { VademecumService } from './vademecum.service.js';

/**
 * Módulo C · Vademécum y adherencia: buscador del vademécum, gestor de
 * tratamientos con alarmas, registro de tomas y adherencia, y motor de
 * interacciones medicamentosas.
 *
 * Usa del módulo B el acceso a la historia, los toggles y el catálogo de
 * patologías, y le aporta al motor de reglas la medicación vigente.
 */
@Module({
  imports: [HistoriaClinicaModule, TareasModule],
  controllers: [VademecumController, TratamientosController, InteraccionesController, TomasController],
  providers: [
    VademecumService,
    InteraccionesService,
    TratamientosService,
    TomasService,
    FuenteMedicacionService,
    AvisosTomasService,
  ],
})
export class MedicacionModule {}
