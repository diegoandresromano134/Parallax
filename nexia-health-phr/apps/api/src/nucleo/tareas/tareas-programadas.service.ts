import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { type RawBuilder, sql } from 'kysely';
import type { Configuracion } from '../../config/configuracion.js';
import { ContextoDb } from '../base-de-datos/contexto-db.service.js';

/**
 * Mantenimiento periódico. Corre en todas las instancias de la API, pero un
 * advisory lock por tarea garantiza que una sola la ejecute a la vez; las
 * funciones SQL son idempotentes, así que una ejecución perdida no hace daño.
 */
@Injectable()
export class TareasProgramadasService {
  private readonly logger = new Logger(TareasProgramadasService.name);
  private readonly habilitadas: boolean;

  constructor(
    private readonly db: ContextoDb,
    config: ConfigService<Configuracion, true>,
  ) {
    this.habilitadas = config.get('TAREAS_PROGRAMADAS', { infer: true });
  }

  /** Reservas de créditos de IA que quedaron abiertas (p. ej. la API se reinició a mitad de una llamada). */
  @Cron(CronExpression.EVERY_5_MINUTES)
  liberarReservasVencidas(): Promise<number | null> {
    return this.programada('liberar_reservas_vencidas', sql<number>`select facturacion.liberar_reservas_vencidas() as n`);
  }

  /** Prueba terminada, cancelación al fin del período, mora y expiración. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  vencerSuscripciones(): Promise<number | null> {
    return this.programada('vencer_suscripciones', sql<number>`select facturacion.vencer_suscripciones() as n`);
  }

  @Cron(CronExpression.EVERY_HOUR)
  vencerInvitaciones(): Promise<number | null> {
    return this.programada('vencer_invitaciones', sql<number>`select identidad.vencer_invitaciones() as n`);
  }

  /** Ejecuta todas las tareas ahora, aunque la programación esté deshabilitada (operación y pruebas). */
  async ejecutarTodas(): Promise<Record<string, number | null>> {
    return {
      liberar_reservas_vencidas: await this.ejecutar('liberar_reservas_vencidas', sql<number>`select facturacion.liberar_reservas_vencidas() as n`),
      vencer_suscripciones: await this.ejecutar('vencer_suscripciones', sql<number>`select facturacion.vencer_suscripciones() as n`),
      vencer_invitaciones: await this.ejecutar('vencer_invitaciones', sql<number>`select identidad.vencer_invitaciones() as n`),
    };
  }

  private programada(nombre: string, consulta: RawBuilder<number>): Promise<number | null> {
    return this.habilitadas ? this.ejecutar(nombre, consulta) : Promise.resolve(null);
  }

  /** Ejecuta la tarea si ninguna otra instancia la está corriendo; null si no le tocó. */
  async ejecutar(nombre: string, consulta: RawBuilder<number>): Promise<number | null> {
    try {
      return await this.db.sistema.transaction().execute(async (trx) => {
        const { rows } = await sql<{ libre: boolean }>`
          select pg_try_advisory_xact_lock(hashtext(${`nexia_tarea_${nombre}`})) as libre`.execute(trx);
        if (!rows[0]?.libre) {
          return null;
        }
        const resultado = await consulta.execute(trx);
        const cantidad = Number((resultado.rows[0] as { n?: number } | undefined)?.n ?? 0);
        if (cantidad > 0) {
          this.logger.log(`${nombre}: ${cantidad}`);
        }
        return cantidad;
      });
    } catch (error) {
      this.logger.error(`${nombre} falló: ${error instanceof Error ? error.message : error}`);
      return null;
    }
  }
}
