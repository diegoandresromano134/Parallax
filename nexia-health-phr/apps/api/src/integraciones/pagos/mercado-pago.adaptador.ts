import { randomUUID } from 'node:crypto';
import { BadGatewayException, Logger } from '@nestjs/common';
import type { EstadoCobro } from '../../nucleo/base-de-datos/tipos-db.js';
import { verificarFirmaMercadoPago } from './firma-mercado-pago.js';
import type {
  CobroSuscripcionProveedor,
  EstadoSuscripcionProveedor,
  NotificacionPago,
  NotificacionRecibida,
  PagoProveedor,
  PedidoPagoUnico,
  PedidoSuscripcion,
  ProveedorPagos,
  SuscripcionProveedor,
  TipoNotificacion,
} from './puerto-pagos.js';

export interface OpcionesMercadoPago {
  accessToken: string;
  secretoWebhook: string | undefined;
  urlBase?: string;
  tiempoMaximoMs?: number;
}

const TIPOS: Record<string, TipoNotificacion> = {
  subscription_preapproval: 'suscripcion',
  subscription_authorized_payment: 'cobro_suscripcion',
  payment: 'pago',
};

const ESTADOS_SUSCRIPCION: Record<string, EstadoSuscripcionProveedor> = {
  pending: 'pendiente',
  authorized: 'autorizada',
  paused: 'pausada',
  cancelled: 'cancelada',
};

/** Estado de un pago de Mercado Pago (también el de cada débito de una suscripción). */
function estadoDePago(estado: string | undefined): EstadoCobro {
  switch (estado) {
    case 'approved':
      return 'aprobado';
    case 'rejected':
    case 'cancelled':
      return 'rechazado';
    case 'refunded':
    case 'charged_back':
      return 'reembolsado';
    default:
      return 'pendiente'; // pending, in_process, authorized, in_mediation o aún sin pago
  }
}

function texto(valor: unknown): string | undefined {
  if (typeof valor === 'string' && valor.length > 0) return valor;
  if (typeof valor === 'number') return String(valor);
  return undefined;
}

function primero(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}

/**
 * Adaptador de la API REST de Mercado Pago:
 *  - suscripciones sin plan asociado (POST/PUT/GET /preapproval) con estado
 *    "pending": la persona carga el medio de pago en `init_point`;
 *  - débitos de la suscripción (GET /authorized_payments/{id});
 *  - Checkout Pro para pagos únicos (POST /checkout/preferences, GET /v1/payments/{id}).
 * Las notificaciones (Webhooks) se configuran en el panel de la aplicación con
 * los tópicos payment, subscription_preapproval y subscription_authorized_payment.
 */
export class MercadoPagoAdaptador implements ProveedorPagos {
  private readonly logger = new Logger('MercadoPago');
  private readonly urlBase: string;
  private readonly tiempoMaximoMs: number;

  constructor(private readonly opciones: OpcionesMercadoPago) {
    this.urlBase = opciones.urlBase ?? 'https://api.mercadopago.com';
    this.tiempoMaximoMs = opciones.tiempoMaximoMs ?? 10_000;
  }

  async crearSuscripcion(pedido: PedidoSuscripcion): Promise<{ id: string; urlPago: string }> {
    const respuesta = await this.pedir<{ id: string; init_point: string }>('POST', '/preapproval', {
      reason: pedido.motivo,
      external_reference: pedido.referencia,
      payer_email: pedido.emailPagador,
      back_url: pedido.urlRetorno,
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: Number(pedido.monto),
        currency_id: pedido.moneda,
        ...(pedido.inicio ? { start_date: pedido.inicio.toISOString() } : {}),
      },
    });
    return { id: respuesta.id, urlPago: respuesta.init_point };
  }

  async cancelarSuscripcion(id: string): Promise<void> {
    await this.pedir('PUT', `/preapproval/${encodeURIComponent(id)}`, { status: 'cancelled' });
  }

  async crearPagoUnico(pedido: PedidoPagoUnico): Promise<{ id: string; urlPago: string }> {
    const respuesta = await this.pedir<{ id: string; init_point: string }>('POST', '/checkout/preferences', {
      items: [
        {
          id: pedido.referencia,
          title: pedido.titulo,
          quantity: 1,
          unit_price: Number(pedido.monto),
          currency_id: pedido.moneda,
        },
      ],
      payer: { email: pedido.emailPagador },
      external_reference: pedido.referencia,
      back_urls: { success: pedido.urlRetorno, pending: pedido.urlRetorno, failure: pedido.urlRetorno },
      auto_return: 'approved',
    });
    return { id: respuesta.id, urlPago: respuesta.init_point };
  }

  interpretarNotificacion({ encabezados, consulta, cuerpo }: NotificacionRecibida): NotificacionPago | null {
    const datos = (typeof cuerpo === 'object' && cuerpo !== null ? cuerpo : {}) as {
      id?: unknown;
      type?: unknown;
      data?: { id?: unknown };
    };
    const recursoId = texto(consulta['data.id']) ?? texto(datos.data?.id);
    const idSolicitud = primero(encabezados['x-request-id']);
    const firmaValida = verificarFirmaMercadoPago({
      secreto: this.opciones.secretoWebhook ?? '',
      firma: primero(encabezados['x-signature']),
      idSolicitud,
      idDato: texto(consulta['data.id']),
    });
    if (!firmaValida || !recursoId) {
      return null;
    }
    const tipoProveedor = texto(datos.type) ?? texto(consulta.type) ?? texto(consulta.topic) ?? 'desconocido';
    return {
      eventoId: texto(datos.id) ?? idSolicitud ?? `${tipoProveedor}:${recursoId}`,
      tipo: TIPOS[tipoProveedor] ?? 'otro',
      tipoProveedor,
      recursoId,
    };
  }

  async obtenerSuscripcion(id: string): Promise<SuscripcionProveedor> {
    const r = await this.pedir<{ id: string; external_reference?: string; status: string }>(
      'GET',
      `/preapproval/${encodeURIComponent(id)}`,
    );
    return { id: r.id, referencia: r.external_reference ?? null, estado: ESTADOS_SUSCRIPCION[r.status] ?? 'pendiente' };
  }

  async obtenerCobroSuscripcion(id: string): Promise<CobroSuscripcionProveedor> {
    const r = await this.pedir<{
      id: number | string;
      preapproval_id: string;
      transaction_amount: number | string;
      currency_id: string;
      payment?: { status?: string };
    }>('GET', `/authorized_payments/${encodeURIComponent(id)}`);
    return {
      id: String(r.id),
      suscripcionId: r.preapproval_id,
      estado: estadoDePago(r.payment?.status),
      monto: Number(r.transaction_amount).toFixed(2),
      moneda: r.currency_id,
    };
  }

  async obtenerPago(id: string): Promise<PagoProveedor> {
    const r = await this.pedir<{ id: number | string; external_reference?: string | null; status: string }>(
      'GET',
      `/v1/payments/${encodeURIComponent(id)}`,
    );
    return { id: String(r.id), referencia: r.external_reference ?? null, estado: estadoDePago(r.status) };
  }

  private async pedir<T = unknown>(metodo: 'GET' | 'POST' | 'PUT', ruta: string, cuerpo?: unknown): Promise<T> {
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.urlBase}${ruta}`, {
        method: metodo,
        headers: {
          authorization: `Bearer ${this.opciones.accessToken}`,
          ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
          ...(metodo === 'POST' ? { 'x-idempotency-key': randomUUID() } : {}),
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(this.tiempoMaximoMs),
      });
    } catch {
      this.logger.warn(`${metodo} ${ruta.split('/')[1]}: sin respuesta`);
      throw new BadGatewayException({ codigo: 'proveedor_pagos_no_disponible' });
    }
    if (!respuesta.ok) {
      // El cuerpo de error puede incluir datos del pagador: solo se registra el estado.
      this.logger.warn(`${metodo} ${ruta.split('/')[1]}: HTTP ${respuesta.status}`);
      throw new BadGatewayException({ codigo: 'proveedor_pagos_error' });
    }
    return (await respuesta.json()) as T;
  }
}
