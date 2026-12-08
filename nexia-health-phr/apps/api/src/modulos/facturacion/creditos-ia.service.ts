import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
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

  /**
   * Familia que paga una función de IA que el actor usa sobre la historia de
   * `usuarioId`: una familia con suscripción en prueba o activa de la que el
   * actor es integrante activo (no dependiente). Si hay varias, primero la que
   * también integra la persona, después la que el actor titulariza y por
   * último la más antigua. 402 `suscripcion_no_habilitada` si no hay ninguna.
   */
  async familiaQuePaga(actorId: string, usuarioId: string): Promise<string> {
    const { rows } = await sql<{ familiaId: string }>`
      select m.familia_id as "familiaId"
        from identidad.miembros_familia m
        join facturacion.suscripciones s on s.familia_id = m.familia_id and s.estado in ('prueba', 'activa')
       where m.usuario_id = ${actorId}
         and m.estado = 'activa'
         and m.rol <> 'dependiente'
       order by exists (
                  select 1 from identidad.miembros_familia p
                   where p.familia_id = m.familia_id and p.usuario_id = ${usuarioId} and p.estado = 'activa'
                ) desc,
                m.rol = 'titular' desc,
                m.alta_en,
                m.familia_id
       limit 1`.execute(this.db.sistema);
    const familia = rows[0];
    if (!familia) {
      throw new HttpException({ codigo: 'suscripcion_no_habilitada' }, HttpStatus.PAYMENT_REQUIRED);
    }
    return familia.familiaId;
  }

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
