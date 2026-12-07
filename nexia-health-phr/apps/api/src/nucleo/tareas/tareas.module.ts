import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TareasProgramadasService } from './tareas-programadas.service.js';

@Module({
  imports: [ScheduleModule.forRoot()],
  providers: [TareasProgramadasService],
  exports: [TareasProgramadasService],
})
export class TareasModule {}
