import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'kysely';
import type { Configuracion } from '../../config/configuracion.js';
import { TareasProgramadasService } from '../../nucleo/tareas/tareas-programadas.service.js';

/** Meses por delante con partición creada (la migración deja hasta fines de 2027). */
const DIAS_POR_DELANTE = 92;

/**
 * Mantiene creadas las particiones mensuales de clinica.registros_biometricos
 * para los próximos tres meses. Una medición sin partición fallaría, así que
 * la tarea corre todos los días aunque solo cree una partición por mes.
 */
@Injectable()
export class ParticionesBiometriaService {
  private readonly habilitada: boolean;

  constructor(
    private readonly tareas: TareasProgramadasService,
    config: ConfigService<Configuracion, true>,
  ) {
    this.habilitada = config.get('TAREAS_PROGRAMADAS', { infer: true });
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async programada(): Promise<void> {
    if (this.habilitada) {
      await this.ejecutar();
    }
  }

  /** Particiones creadas; null si otra instancia la estaba corriendo. */
  ejecutar(): Promise<number | null> {
    return this.tareas.ejecutar(
      'asegurar_particiones_biometria',
      sql<number>`select clinica.asegurar_particiones_biometria((current_date + ${DIAS_POR_DELANTE}::int)::date) as n`,
    );
  }
}
