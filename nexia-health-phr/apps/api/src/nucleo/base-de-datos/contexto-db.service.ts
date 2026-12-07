import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import type { BaseDeDatos } from './tipos-db.js';

export const KYSELY = Symbol('KYSELY');

export type Trx = Transaction<BaseDeDatos>;

/**
 * Único punto de acceso a PostgreSQL.
 *
 * Regla de oro: todo acceso a datos clínicos pasa por `comoUsuario`, que abre
 * una transacción y fija `nexia.usuario_id` con alcance de transacción
 * (set_config(..., true)). Las políticas RLS usan ese valor, así que un error
 * de autorización en un endpoint no puede exponer la historia de otro paciente.
 * Es seguro con pools y con PgBouncer en modo transacción.
 *
 * Nunca mantener una transacción abierta mientras se llama a un servicio
 * externo (LLM, OCR, pagos): reservar, cerrar, llamar, y confirmar en otra.
 */
@Injectable()
export class ContextoDb implements OnModuleDestroy {
  constructor(@Inject(KYSELY) private readonly db: Kysely<BaseDeDatos>) {}

  comoUsuario<T>(usuarioId: string, trabajo: (trx: Trx) => Promise<T>): Promise<T> {
    return this.db.transaction().execute(async (trx) => {
      await sql`select set_config('nexia.usuario_id', ${usuarioId}, true)`.execute(trx);
      return trabajo(trx);
    });
  }

  /**
   * Operaciones sin usuario: catálogos públicos, resolución de la sesión,
   * webhooks de pago. Sin `nexia.usuario_id`, RLS no devuelve datos clínicos.
   */
  get sistema(): Kysely<BaseDeDatos> {
    return this.db;
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}
