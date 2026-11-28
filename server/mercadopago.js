/* ==========================================================================
   PARALLAX Suite · Cobro de la suscripción con Mercado Pago
   ---------------------------------------------------------------------------
   Usa «Suscripciones» (API de preapproval): el dueño del coworking autoriza
   un débito mensual y Mercado Pago cobra cada mes. El servidor se entera por
   webhook y SIEMPRE consulta el estado real a la API (nunca confía en el
   contenido del aviso).

   Variables de entorno:
     MP_ACCESS_TOKEN     Access token de tu aplicación de Mercado Pago
     MP_WEBHOOK_SECRET   Clave secreta de los webhooks (firma x-signature)
     MP_API_URL          Solo para pruebas (por defecto https://api.mercadopago.com)

   Moneda: Mercado Pago cobra en la moneda de la cuenta vendedora. Para una
   cuenta argentina es ARS ($20.000 por mes); los USD 15 son una referencia
   comercial.
   ========================================================================== */
'use strict';

const https = require('https');
const http = require('http');
const crypto = require('crypto');

function crear({ accessToken, webhookSecret, apiUrl }) {
  const base = (apiUrl || 'https://api.mercadopago.com').replace(/\/$/, '');

  function llamar(metodo, ruta, cuerpo) {
    return new Promise((resolve, reject) => {
      if (!accessToken) return reject(Object.assign(new Error('El cobro no está configurado en este servidor (falta MP_ACCESS_TOKEN).'), { status: 503 }));
      const u = new URL(base + ruta);
      const lib = u.protocol === 'http:' ? http : https;
      const data = cuerpo ? JSON.stringify(cuerpo) : null;
      const req = lib.request(u, {
        method: metodo,
        headers: Object.assign({ Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
          data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        timeout: 20000
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* sin cuerpo */ }
          if (res.statusCode >= 200 && res.statusCode < 300) return resolve(j || {});
          const msg = (j && (j.message || j.error)) || `Mercado Pago respondió ${res.statusCode}.`;
          reject(Object.assign(new Error(`Mercado Pago: ${msg}`), { status: 502 }));
        });
      });
      req.on('timeout', () => req.destroy(new Error('Mercado Pago no respondió a tiempo.')));
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  return {
    configurado: () => !!accessToken,
    webhookConfigurado: () => !!webhookSecret,

    /** Crea una suscripción pendiente de autorización; devuelve { id, url }. */
    async crearSuscripcion({ cuentaId, email, monto, razon, backUrl }) {
      const r = await llamar('POST', '/preapproval', {
        reason: razon,
        external_reference: cuentaId,
        payer_email: email,
        back_url: backUrl,
        status: 'pending',
        auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: monto, currency_id: 'ARS' }
      });
      if (!r.id || !r.init_point) throw new Error('Mercado Pago no devolvió el enlace de autorización.');
      return { id: String(r.id), url: r.init_point };
    },

    obtenerSuscripcion: (id) => llamar('GET', `/preapproval/${encodeURIComponent(id)}`),
    cancelarSuscripcion: (id) => llamar('PUT', `/preapproval/${encodeURIComponent(id)}`, { status: 'cancelled' }),
    obtenerCobro: (id) => llamar('GET', `/authorized_payments/${encodeURIComponent(id)}`),

    /**
     * Valida la firma del webhook (cabecera x-signature):
     *   manifiesto = "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"  →  HMAC-SHA256 con la clave secreta.
     */
    firmaValida(headers, dataId) {
      if (!webhookSecret) return false;
      const sig = String(headers['x-signature'] || '');
      const reqId = String(headers['x-request-id'] || '');
      const partes = {};
      sig.split(',').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) partes[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); });
      if (!partes.ts || !partes.v1) return false;
      // Tolerancia de 10 minutos: evita repetir avisos viejos
      const ts = Number(partes.ts);
      const ms = ts < 1e12 ? ts * 1000 : ts;
      if (!Number.isFinite(ms) || Math.abs(Date.now() - ms) > 10 * 60000) return false;
      const id = /^[a-z0-9]+$/i.test(String(dataId)) ? String(dataId).toLowerCase() : String(dataId);
      const manifiesto = `id:${id};request-id:${reqId};ts:${partes.ts};`;
      const esperado = crypto.createHmac('sha256', webhookSecret).update(manifiesto).digest('hex');
      const a = Buffer.from(esperado, 'hex');
      let b;
      try { b = Buffer.from(partes.v1, 'hex'); } catch (e) { return false; }
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
  };
}

module.exports = { crear };
