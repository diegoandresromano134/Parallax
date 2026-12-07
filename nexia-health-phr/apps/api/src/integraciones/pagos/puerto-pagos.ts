import type { EstadoCobro } from '../../nucleo/base-de-datos/tipos-db.js';

/**
 * Proveedor de pagos visto desde el dominio. Hoy: Mercado Pago (Argentina).
 *
 * Reglas de la integración:
 * - El dominio nunca confía en el contenido de una notificación: solo la usa
 *   para saber QUÉ recurso cambió y lo vuelve a consultar al proveedor.
 * - Las referencias externas identifican el recurso propio:
 *   `suscripcion:<uuid>` y `compra:<uuid>`.
 * - Nunca se llama al proveedor con una transacción de base abierta.
 */
export interface ProveedorPagos {
  /** Suscripción con débito mensual; la persona autoriza el medio de pago en `urlPago`. */
  crearSuscripcion(pedido: PedidoSuscripcion): Promise<{ id: string; urlPago: string }>;
  cancelarSuscripcion(id: string): Promise<void>;
  /** Pago único (paquete de créditos) por checkout. */
  crearPagoUnico(pedido: PedidoPagoUnico): Promise<{ id: string; urlPago: string }>;

  /** Verifica la firma y extrae qué recurso cambió; null si la firma no es válida. */
  interpretarNotificacion(notificacion: NotificacionRecibida): NotificacionPago | null;

  obtenerSuscripcion(id: string): Promise<SuscripcionProveedor>;
  obtenerCobroSuscripcion(id: string): Promise<CobroSuscripcionProveedor>;
  obtenerPago(id: string): Promise<PagoProveedor>;
}

export const PROVEEDOR_PAGOS = Symbol('PROVEEDOR_PAGOS');

export interface PedidoSuscripcion {
  referencia: string;
  motivo: string;
  emailPagador: string;
  /** Monto mensual en texto decimal ('15000.00'), tal como sale de la base. */
  monto: string;
  moneda: string;
  /** Primer débito; null = ahora. */
  inicio: Date | null;
  urlRetorno: string;
}

export interface PedidoPagoUnico {
  referencia: string;
  titulo: string;
  emailPagador: string;
  monto: string;
  moneda: string;
  urlRetorno: string;
}

export interface NotificacionRecibida {
  encabezados: Record<string, string | string[] | undefined>;
  consulta: Record<string, unknown>;
  cuerpo: unknown;
}

export type TipoNotificacion = 'suscripcion' | 'cobro_suscripcion' | 'pago' | 'otro';

export interface NotificacionPago {
  /** Identificador de la notificación, para deduplicar reintentos. */
  eventoId: string;
  tipo: TipoNotificacion;
  /** Tipo tal como lo informa el proveedor (rastro). */
  tipoProveedor: string;
  recursoId: string;
}

export type EstadoSuscripcionProveedor = 'pendiente' | 'autorizada' | 'pausada' | 'cancelada';

export interface SuscripcionProveedor {
  id: string;
  referencia: string | null;
  estado: EstadoSuscripcionProveedor;
}

export interface CobroSuscripcionProveedor {
  id: string;
  suscripcionId: string;
  estado: EstadoCobro;
  monto: string;
  moneda: string;
}

export interface PagoProveedor {
  id: string;
  referencia: string | null;
  estado: EstadoCobro;
}

/** Referencias externas: `<tipo>:<uuid>`. */
export function referencia(tipo: 'suscripcion' | 'compra', id: string): string {
  return `${tipo}:${id}`;
}

export function leerReferencia(valor: string | null, tipo: 'suscripcion' | 'compra'): string | null {
  const coincidencia = valor?.match(/^(suscripcion|compra):([0-9a-f-]{36})$/i);
  return coincidencia && coincidencia[1] === tipo ? coincidencia[2]! : null;
}
