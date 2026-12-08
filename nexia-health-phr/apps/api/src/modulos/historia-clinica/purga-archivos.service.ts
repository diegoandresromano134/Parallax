import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'kysely';
import type { Configuracion } from '../../config/configuracion.js';
import { ALMACEN_ESTUDIOS, type AlmacenEstudios } from '../../integraciones/almacenamiento/puerto-almacen.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { TareasProgramadasService } from '../../nucleo/tareas/tareas-programadas.service.js';

const LOTE = 100;

/**
 * Limpieza del repositorio de estudios:
 *   1. descarta las cargas iniciadas y no confirmadas en 24 h (liberan cupo);
 *   2. borra del almacenamiento los objetos de estudios eliminados o
 *      descartados, y los marca como purgados.
 * Las llamadas al almacenamiento se hacen fuera de toda transacción. Si dos
 * instancias purgan a la vez, a lo sumo borran dos veces el mismo objeto
 * (es idempotente).
 */
@Injectable()
export class PurgaArchivosService {
  private readonly logger = new Logger(PurgaArchivosService.name);
  private readonly habilitada: boolean;

  constructor(
    private readonly db: ContextoDb,
    private readonly tareas: TareasProgramadasService,
    @Inject(ALMACEN_ESTUDIOS) private readonly almacen: AlmacenEstudios,
    config: ConfigService<Configuracion, true>,
  ) {
    this.habilitada = config.get('TAREAS_PROGRAMADAS', { infer: true });
  }

  @Cron(CronExpression.EVERY_HOUR)
  async programada(): Promise<void> {
    if (this.habilitada) {
      await this.ejecutar();
    }
  }

  async ejecutar(): Promise<{ descartadas: number; purgados: number }> {
    const descartadas =
      (await this.tareas.ejecutar('descartar_cargas_vencidas', sql<number>`select clinica.descartar_cargas_vencidas() as n`)) ?? 0;
    if (!this.almacen.configurado) {
      return { descartadas, purgados: 0 };
    }

    let purgados = 0;
    for (;;) {
      const { rows } = await sql<{ estudio_id: string; clave_objeto: string }>`
        select estudio_id, clave_objeto from clinica.archivos_para_purgar(${LOTE})`.execute(this.db.sistema);
      const listos: string[] = [];
      for (const { estudio_id, clave_objeto } of rows) {
        try {
          await this.almacen.eliminar(clave_objeto);
          listos.push(estudio_id);
        } catch (error) {
          this.logger.error(`No se pudo purgar el archivo del estudio ${estudio_id}: ${error instanceof Error ? error.message : error}`);
        }
      }
      if (listos.length > 0) {
        await sql`select clinica.marcar_archivos_purgados(${listos}::uuid[])`.execute(this.db.sistema);
        purgados += listos.length;
      }
      // Lote incompleto o con errores: se sigue en la próxima ejecución.
      if (rows.length < LOTE || listos.length < rows.length) {
        break;
      }
    }
    if (purgados > 0) {
      this.logger.log(`archivos purgados: ${purgados}`);
    }
    return { descartadas, purgados };
  }
}
