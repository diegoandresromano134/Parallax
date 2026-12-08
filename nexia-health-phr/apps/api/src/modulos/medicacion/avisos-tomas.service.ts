import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'kysely';
import type { Configuracion } from '../../config/configuracion.js';
import { TareasProgramadasService } from '../../nucleo/tareas/tareas-programadas.service.js';

/**
 * Escalamiento de tomas sin registrar: en los tratamientos con
 * `avisarOmision`, cada horario cuya tolerancia vence sin respuesta publica
 * `clinica.toma.sin_registrar` en el outbox (una sola vez por horario). El
 * relay del outbox lo convierte en una notificación push para la persona y
 * sus custodios (adaptador pendiente: ver docs/decisiones.md, D17).
 *
 * Las alarmas de cada horario no pasan por acá: las programa el dispositivo
 * como notificaciones locales, que suenan aunque no haya conexión.
 */
@Injectable()
export class AvisosTomasService {
  private readonly habilitada: boolean;

  constructor(
    private readonly tareas: TareasProgramadasService,
    config: ConfigService<Configuracion, true>,
  ) {
    this.habilitada = config.get('TAREAS_PROGRAMADAS', { infer: true });
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async programada(): Promise<void> {
    if (this.habilitada) {
      await this.ejecutar();
    }
  }

  /** Cantidad de avisos publicados; null si otra instancia la estaba corriendo. */
  ejecutar(): Promise<number | null> {
    return this.tareas.ejecutar('avisar_tomas_sin_registrar', sql<number>`select clinica.avisar_tomas_sin_registrar() as n`);
  }
}
