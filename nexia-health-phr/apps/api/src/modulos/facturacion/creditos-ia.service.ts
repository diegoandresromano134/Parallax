import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { FuncionalidadIa } from '../../nucleo/base-de-datos/tipos-db.js';
import type { UsoIa } from '../../integraciones/llm/puerto-llm.js';

export interface PedidoCreditos {
  familiaId: string;
  usuarioId: string;
  funcionalidad: FuncionalidadIa;
  /** Estimación conservadora; se cobra lo real al confirmar. */
  creditosEstimados: number;
}

/**
 * Medidor de créditos de IA: envuelve cada llamada a un proveedor de IA con
 * reservar -> llamar -> confirmar/liberar. Cada paso es una transacción corta
 * propia: nunca se mantiene una transacción abierta durante la llamada externa.
 *
 * La falta de créditos (NX402) la traduce FiltroErrores a HTTP 402 con
 * `codigo: creditos_insuficientes`, que la app usa para mostrar el up-sell.
 */
@Injectable()
export class CreditosIaService {
  private readonly logger = new Logger(CreditosIaService.name);

  constructor(private readonly db: ContextoDb) {}

  async ejecutarConCreditos<T>(
    pedido: PedidoCreditos,
    llamada: (solicitudId: string) => Promise<{ resultado: T; uso: UsoIa }>,
  ): Promise<{ resultado: T; creditosCobrados: number }> {
    const solicitudId = randomUUID();

    await sql`select facturacion.reservar_creditos(
      ${pedido.familiaId}::uuid, ${pedido.usuarioId}::uuid, ${solicitudId}::uuid,
      ${pedido.funcionalidad}::facturacion.funcionalidad_ia, ${pedido.creditosEstimados}::integer
    )`.execute(this.db.sistema);

    let salida: { resultado: T; uso: UsoIa };
    try {
      salida = await llamada(solicitudId);
    } catch (error) {
      await this.liberar(solicitudId, 'fallo_proveedor');
      throw error;
    }

    // Si la confirmación falla, la reserva NO se libera: el costo ya existió.
    // Queda "reservada" y un proceso de conciliación la confirma o la libera.
    const { rows } = await sql<{ creditos: number }>`select facturacion.confirmar_consumo(
      ${solicitudId}::uuid, ${salida.uso.proveedor}, ${salida.uso.modelo},
      ${salida.uso.tokensEntrada ?? 0}::integer, ${salida.uso.tokensSalida ?? 0}::integer,
      ${salida.uso.tokensCache ?? 0}::integer, ${salida.uso.unidades ?? 0}::integer,
      ${salida.uso.costoUsd ?? null}::numeric, ${salida.uso.latenciaMs ?? null}::integer
    ) as creditos`.execute(this.db.sistema);

    return { resultado: salida.resultado, creditosCobrados: rows[0]?.creditos ?? 0 };
  }

  private async liberar(solicitudId: string, motivo: string): Promise<void> {
    try {
      await sql`select facturacion.liberar_reserva(${solicitudId}::uuid, ${motivo})`.execute(this.db.sistema);
    } catch {
      // El recolector facturacion.liberar_reservas_vencidas() la liberará más tarde.
      this.logger.warn(`No se pudo liberar la reserva ${solicitudId}`);
    }
  }
}
