/* ==========================================================================
   Sistema de Gestión en Salud · WhatsApp (avisos a afiliados)
   ---------------------------------------------------------------------------
   · Proveedor principal: WhatsApp Cloud API de Meta. Los mensajes que inicia
     la empresa (fuera de una conversación abierta) tienen que usar una
     PLANTILLA aprobada en el WhatsApp Manager. El sistema usa:
       credencial_vencida     {{1}} nombre · {{2}} integrantes · {{3}} fecha
       credencial_por_vencer  {{1}} nombre · {{2}} integrantes · {{3}} fecha
   · Alternativa: WhatsApp por Twilio (TWILIO_WHATSAPP_FROM).
   · Sin configurar: el mensaje se escribe en la consola (puesta en marcha).
   · Webhook de estados (enviado, entregado, leído, fallido) con verificación
     de la firma X-Hub-Signature-256.

   Variables de entorno
     SALUD_WHATSAPP_TOKEN         token de acceso permanente (usuario del sistema de Meta)
     SALUD_WHATSAPP_PHONE_ID      id del número de teléfono de WhatsApp Business
     SALUD_WHATSAPP_VERSION       versión de la Graph API (por defecto v26.0)
     SALUD_WHATSAPP_IDIOMA        idioma de las plantillas (por defecto es_AR)
     SALUD_WHATSAPP_VERIFY_TOKEN  texto para verificar el webhook
     SALUD_WHATSAPP_APP_SECRET    secreto de la app de Meta (firma del webhook)
     TWILIO_WHATSAPP_FROM         alternativa: número de WhatsApp en Twilio (+1415…)
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const env = process.env;

const meta = () => ({
  token: env.SALUD_WHATSAPP_TOKEN || '',
  telefonoId: env.SALUD_WHATSAPP_PHONE_ID || '',
  version: env.SALUD_WHATSAPP_VERSION || 'v26.0',
  idioma: env.SALUD_WHATSAPP_IDIOMA || 'es_AR',
  verificar: env.SALUD_WHATSAPP_VERIFY_TOKEN || '',
  secreto: env.SALUD_WHATSAPP_APP_SECRET || ''
});
const twilio = () => ({ sid: env.TWILIO_ACCOUNT_SID || '', token: env.TWILIO_AUTH_TOKEN || '', from: env.TWILIO_WHATSAPP_FROM || '' });
const metaConfigurado = () => { const m = meta(); return !!(m.token && m.telefonoId); };
const twilioConfigurado = () => { const t = twilio(); return !!(t.sid && t.token && t.from); };

function estado() {
  if (metaConfigurado()) return { configurado: true, proveedor: 'meta', detalle: `WhatsApp Cloud API (${meta().version}) · plantillas en ${meta().idioma}${meta().secreto ? ' · webhook firmado' : ' · falta SALUD_WHATSAPP_APP_SECRET para el webhook'}` };
  if (twilioConfigurado()) return { configurado: true, proveedor: 'twilio', detalle: `Twilio WhatsApp · ${twilio().from}` };
  return { configurado: false, proveedor: null, detalle: 'Falta configurar SALUD_WHATSAPP_TOKEN y SALUD_WHATSAPP_PHONE_ID (o TWILIO_WHATSAPP_FROM). Mientras tanto, los avisos se escriben en la consola.' };
}

/**
 * Envía una plantilla de WhatsApp.
 * @param {string} destino celular en formato internacional (+5491123456789)
 * @param {{plantilla: string, parametros: string[]}} p
 * @param {string} textoAlternativo texto completo (para Twilio y la consola)
 * @returns {Promise<{modo: 'whatsapp'|'consola', proveedor?: string, id?: string}>}
 */
async function enviarPlantilla(destino, { plantilla, parametros = [] }, textoAlternativo = '') {
  const numero = String(destino || '').replace(/[^\d]/g, '');
  if (!/^\d{10,15}$/.test(numero)) throw new Error('El número de WhatsApp no es válido.');
  if (metaConfigurado()) {
    const m = meta();
    const r = await fetch(`https://graph.facebook.com/${encodeURIComponent(m.version)}/${encodeURIComponent(m.telefonoId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${m.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: numero,
        type: 'template',
        template: { name: plantilla, language: { code: m.idioma }, components: [{ type: 'body', parameters: parametros.map((t) => ({ type: 'text', text: String(t).slice(0, 200) })) }] }
      }),
      signal: AbortSignal.timeout(20000)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`WhatsApp rechazó el envío${j.error && j.error.message ? `: ${j.error.message}` : ` (${r.status})`}.`);
    return { modo: 'whatsapp', proveedor: 'meta', id: j.messages && j.messages[0] ? j.messages[0].id : '' };
  }
  if (twilioConfigurado()) {
    const t = twilio();
    const cuerpo = new URLSearchParams({ From: `whatsapp:${t.from}`, To: `whatsapp:+${numero}`, Body: textoAlternativo.slice(0, 1500) });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo,
      signal: AbortSignal.timeout(20000)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Twilio rechazó el WhatsApp${j.message ? `: ${j.message}` : ` (${r.status})`}.`);
    return { modo: 'whatsapp', proveedor: 'twilio', id: j.sid || '' };
  }
  console.log(`\n  [WhatsApp no configurado · puesta en marcha] Para: +${numero} · plantilla ${plantilla}\n  ${String(textoAlternativo).replace(/\n/g, '\n  ')}\n`);
  return { modo: 'consola' };
}

/* ---------- Webhook (Meta) ---------- */
/** Verificación del webhook (GET): devuelve el desafío si el token coincide. */
function verificarSuscripcion(q) {
  const m = meta();
  if (!m.verificar) return null;
  return q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === m.verificar ? String(q.get('hub.challenge') || '') : null;
}
/** Firma X-Hub-Signature-256 = sha256=HMAC(app secret, cuerpo exacto). */
function firmaValida(cuerpo, cabecera) {
  const m = meta();
  if (!m.secreto) return false;
  const esperado = Buffer.from(`sha256=${crypto.createHmac('sha256', m.secreto).update(cuerpo).digest('hex')}`);
  const recibido = Buffer.from(String(cabecera || ''));
  return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
}
const ESTADOS = { sent: 'enviado', delivered: 'entregado', read: 'leido', failed: 'error' };
/** Estados de mensajes que trae el webhook: [{ id, estado, error }]. */
function estadosDelWebhook(json) {
  const out = [];
  ((json && json.entry) || []).forEach((e) => (e.changes || []).forEach((c) => ((c.value && c.value.statuses) || []).forEach((s) => {
    if (s.id && ESTADOS[s.status]) out.push({ id: s.id, estado: ESTADOS[s.status], error: s.errors && s.errors[0] ? `${s.errors[0].code} · ${s.errors[0].title || s.errors[0].message || ''}` : '' });
  })));
  return out;
}

module.exports = { estado, enviarPlantilla, verificarSuscripcion, firmaValida, estadosDelWebhook };
