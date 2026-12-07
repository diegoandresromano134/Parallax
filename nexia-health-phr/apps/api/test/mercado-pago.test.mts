/**
 * Adaptador de Mercado Pago contra un servidor HTTP simulado: forma de los
 * pedidos, interpretación de respuestas y verificación de la firma x-signature.
 * (No reemplaza una prueba contra el sandbox con credenciales de prueba.)
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { MercadoPagoAdaptador } from '../dist/integraciones/pagos/mercado-pago.adaptador.js';
import { verificarFirmaMercadoPago } from '../dist/integraciones/pagos/firma-mercado-pago.js';

const SECRETO = 'secreto-de-prueba';
const recibidos: Array<{ metodo: string; ruta: string; encabezados: IncomingMessage['headers']; cuerpo: any }> = [];
const respuestas: Record<string, { estado?: number; cuerpo: unknown }> = {
  'POST /preapproval': { cuerpo: { id: 'pre_abc', init_point: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1', status: 'pending' } },
  'PUT /preapproval/pre_abc': { cuerpo: { id: 'pre_abc', status: 'cancelled' } },
  'GET /preapproval/pre_abc': { cuerpo: { id: 'pre_abc', external_reference: 'suscripcion:x', status: 'authorized' } },
  'GET /authorized_payments/7001': {
    cuerpo: { id: 7001, preapproval_id: 'pre_abc', transaction_amount: '24.5', currency_id: 'ARS', status: 'processed', payment: { id: 99, status: 'approved' } },
  },
  'POST /checkout/preferences': { cuerpo: { id: 'pref_1', init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref_1' } },
  'GET /v1/payments/555': { cuerpo: { id: 555, external_reference: 'compra:y', status: 'rejected' } },
  'GET /v1/payments/500': { estado: 500, cuerpo: { message: 'error interno con datos del pagador' } },
};

let servidor: Server;
let adaptador: InstanceType<typeof MercadoPagoAdaptador>;

before(async () => {
  servidor = createServer((solicitud, respuesta) => {
    let datos = '';
    solicitud.on('data', (parte) => (datos += parte));
    solicitud.on('end', () => {
      const clave = `${solicitud.method} ${solicitud.url}`;
      recibidos.push({ metodo: solicitud.method!, ruta: solicitud.url!, encabezados: solicitud.headers, cuerpo: datos ? JSON.parse(datos) : undefined });
      const r = respuestas[clave] ?? { estado: 404, cuerpo: {} };
      respuesta.writeHead(r.estado ?? 200, { 'content-type': 'application/json' });
      respuesta.end(JSON.stringify(r.cuerpo));
    });
  });
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
  adaptador = new MercadoPagoAdaptador({
    accessToken: 'TEST-token',
    secretoWebhook: SECRETO,
    urlBase: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`,
  });
});

after(() => new Promise((listo) => servidor.close(listo)));

describe('API de Mercado Pago', () => {
  it('crea la suscripción pendiente con débito mensual y fecha de inicio', async () => {
    const inicio = new Date('2027-01-15T12:00:00Z');
    const r = await adaptador.crearSuscripcion({
      referencia: 'suscripcion:abc',
      motivo: 'Nexia Health · Familia',
      emailPagador: 'tita@ejemplo.test',
      monto: '15000.00',
      moneda: 'ARS',
      inicio,
      urlRetorno: 'https://app.nexia.prueba/familias/1/suscripcion',
    });
    assert.deepEqual(r, { id: 'pre_abc', urlPago: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1' });

    const pedido = recibidos.at(-1)!;
    assert.equal(pedido.encabezados.authorization, 'Bearer TEST-token');
    assert.match(String(pedido.encabezados['x-idempotency-key']), /^[0-9a-f-]{36}$/);
    assert.deepEqual(pedido.cuerpo, {
      reason: 'Nexia Health · Familia',
      external_reference: 'suscripcion:abc',
      payer_email: 'tita@ejemplo.test',
      back_url: 'https://app.nexia.prueba/familias/1/suscripcion',
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: 15000,
        currency_id: 'ARS',
        start_date: '2027-01-15T12:00:00.000Z',
      },
    });
  });

  it('cancela y consulta suscripciones y débitos', async () => {
    await adaptador.cancelarSuscripcion('pre_abc');
    assert.deepEqual(recibidos.at(-1)!.cuerpo, { status: 'cancelled' });
    assert.equal(recibidos.at(-1)!.encabezados['x-idempotency-key'], undefined);

    assert.deepEqual(await adaptador.obtenerSuscripcion('pre_abc'), { id: 'pre_abc', referencia: 'suscripcion:x', estado: 'autorizada' });
    assert.deepEqual(await adaptador.obtenerCobroSuscripcion('7001'), {
      id: '7001',
      suscripcionId: 'pre_abc',
      estado: 'aprobado',
      monto: '24.50',
      moneda: 'ARS',
    });
  });

  it('crea la preferencia de Checkout Pro y lee el pago', async () => {
    const r = await adaptador.crearPagoUnico({
      referencia: 'compra:y',
      titulo: 'Nexia Health · 500 créditos',
      emailPagador: 'tita@ejemplo.test',
      monto: '2500.00',
      moneda: 'ARS',
      urlRetorno: 'https://app.nexia.prueba/creditos',
    });
    assert.equal(r.id, 'pref_1');
    const { cuerpo } = recibidos.at(-1)!;
    assert.equal(cuerpo.external_reference, 'compra:y');
    assert.deepEqual(cuerpo.items, [{ id: 'compra:y', title: 'Nexia Health · 500 créditos', quantity: 1, unit_price: 2500, currency_id: 'ARS' }]);

    assert.deepEqual(await adaptador.obtenerPago('555'), { id: '555', referencia: 'compra:y', estado: 'rechazado' });
  });

  it('un error del proveedor se traduce a 502 sin exponer su respuesta', async () => {
    await assert.rejects(adaptador.obtenerPago('500'), (error: any) => {
      assert.equal(error.getStatus(), 502);
      assert.deepEqual(error.getResponse(), { codigo: 'proveedor_pagos_error' });
      return true;
    });
  });
});

describe('firma de las notificaciones (x-signature)', () => {
  const firmar = (manifiesto: string, secreto = SECRETO) => createHmac('sha256', secreto).update(manifiesto).digest('hex');

  it('acepta la firma del manifiesto id;request-id;ts y pasa data.id a minúsculas', () => {
    const v1 = firmar('id:abc123;request-id:req-1;ts:1704908010;');
    const notificacion = adaptador.interpretarNotificacion({
      encabezados: { 'x-signature': `ts=1704908010,v1=${v1}`, 'x-request-id': 'req-1' },
      consulta: { 'data.id': 'ABC123', type: 'payment' },
      cuerpo: { id: 12345, type: 'payment', action: 'payment.updated', data: { id: 'ABC123' } },
    });
    assert.deepEqual(notificacion, { eventoId: '12345', tipo: 'pago', tipoProveedor: 'payment', recursoId: 'ABC123' });
  });

  it('rechaza firmas alteradas, de otro secreto o ausentes', () => {
    const base = { idSolicitud: 'req-1', idDato: '42' };
    const ok = firmar('id:42;request-id:req-1;ts:1;');
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: SECRETO, firma: `ts=1,v1=${ok}` }), true);
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: SECRETO, firma: `ts=2,v1=${ok}` }), false);
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: 'otro', firma: `ts=1,v1=${ok}` }), false);
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: SECRETO, firma: undefined }), false);
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: '', firma: `ts=1,v1=${ok}` }), false);
    assert.equal(verificarFirmaMercadoPago({ ...base, secreto: SECRETO, firma: 'ts=1,v1=zz' }), false);
  });

  it('omite del manifiesto las partes ausentes', () => {
    const v1 = firmar('id:42;ts:9;');
    assert.equal(verificarFirmaMercadoPago({ secreto: SECRETO, firma: `ts=9,v1=${v1}`, idSolicitud: undefined, idDato: '42' }), true);
  });
});
