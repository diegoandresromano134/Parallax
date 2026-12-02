/* ==========================================================================
   Sistema de Gestión en Salud · Envío de códigos por email y SMS
   ---------------------------------------------------------------------------
   · Email por SMTP (nodemailer): sirve con Gmail / Google Workspace (con
     contraseña de aplicación), Outlook / Microsoft 365 o el servidor de
     correo de la empresa.
   · SMS por Twilio (API REST, sin dependencias).
   · Si un canal no está configurado, el mensaje se escribe en la consola
     del servidor (modo puesta en marcha) y el estado lo informa.

   Variables de entorno
     SALUD_SMTP_HOST, SALUD_SMTP_PORT (587), SALUD_SMTP_SEGURO (1 = SSL, puerto 465)
     SALUD_SMTP_USUARIO, SALUD_SMTP_CLAVE, SALUD_SMTP_REMITENTE
     TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_FROM (número) o
     TWILIO_MESSAGING_SERVICE_SID
   ========================================================================== */
'use strict';

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (e) { /* sin nodemailer: email por consola */ }

const NOMBRE = 'Sistema de Gestión en Salud';
const env = process.env;

const smtp = () => ({
  host: env.SALUD_SMTP_HOST || '',
  port: Number(env.SALUD_SMTP_PORT) || (env.SALUD_SMTP_SEGURO === '1' ? 465 : 587),
  secure: env.SALUD_SMTP_SEGURO === '1',
  usuario: env.SALUD_SMTP_USUARIO || '',
  clave: env.SALUD_SMTP_CLAVE || '',
  remitente: env.SALUD_SMTP_REMITENTE || env.SALUD_SMTP_USUARIO || ''
});
const twilio = () => ({
  sid: env.TWILIO_ACCOUNT_SID || '',
  token: env.TWILIO_AUTH_TOKEN || '',
  from: env.TWILIO_FROM || '',
  servicio: env.TWILIO_MESSAGING_SERVICE_SID || ''
});

const emailConfigurado = () => { const c = smtp(); return !!(nodemailer && c.host && c.remitente); };
const smsConfigurado = () => { const t = twilio(); return !!(t.sid && t.token && (t.from || t.servicio)); };

function estado() {
  const c = smtp();
  return {
    email: emailConfigurado() ? { configurado: true, detalle: `SMTP ${c.host}:${c.port} · remitente ${c.remitente}` } : { configurado: false, detalle: nodemailer ? 'Falta configurar SALUD_SMTP_HOST y SALUD_SMTP_REMITENTE.' : 'Falta instalar dependencias (npm install).' },
    sms: smsConfigurado() ? { configurado: true, detalle: `Twilio · ${twilio().from || 'servicio de mensajería'}` } : { configurado: false, detalle: 'Falta configurar TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_FROM.' }
  };
}

let transporte = null;
function transporteSmtp() {
  if (!transporte) {
    const c = smtp();
    transporte = nodemailer.createTransport({
      host: c.host,
      port: c.port,
      secure: c.secure,
      auth: c.usuario ? { user: c.usuario, pass: c.clave } : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000
    });
  }
  return transporte;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Arma el email con el código (texto y HTML). */
function emailCodigo({ codigo, motivo, nombre, minutos }) {
  const titulo = { recuperar: 'Restablecer tu contraseña', alta: 'Activar la verificación en 2 pasos', prueba: 'Prueba de envío' }[motivo] || 'Tu código de ingreso';
  const intro = {
    recuperar: 'Recibimos un pedido para restablecer la contraseña de tu usuario.',
    alta: 'Estás activando la verificación en 2 pasos de tu usuario.',
    prueba: 'Este es un mensaje de prueba enviado desde Configuración › Seguridad. No tenés que hacer nada con este código.'
  }[motivo] || 'Estás ingresando al sistema.';
  const texto = `${NOMBRE}\n\n${titulo}\n\nHola${nombre ? ` ${nombre}` : ''}. ${intro}\nTu código es: ${codigo}\nVence en ${minutos} minutos.\n\nSi no fuiste vos, no compartas este código y avisá a Dirección.`;
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#0b1112;font-family:Arial,Helvetica,sans-serif;color:#e9eff0">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" style="max-width:480px;background:#111819;border:1px solid #1f2b2c;border-radius:16px;padding:28px">
      <tr><td style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#3ee6c4;font-weight:bold">${esc(NOMBRE)}</td></tr>
      <tr><td style="padding-top:14px;font-size:20px;font-weight:bold;color:#ffffff">${esc(titulo)}</td></tr>
      <tr><td style="padding-top:10px;font-size:15px;line-height:1.5;color:#aab6b8">Hola${nombre ? ` ${esc(nombre)}` : ''}. ${esc(intro)} Ingresá este código:</td></tr>
      <tr><td style="padding:22px 0"><div style="font-family:'Courier New',monospace;font-size:34px;letter-spacing:10px;font-weight:bold;color:#ffffff;background:#0b1112;border:1px solid #2a3a3b;border-radius:12px;padding:16px;text-align:center">${esc(codigo)}</div></td></tr>
      <tr><td style="font-size:13px;line-height:1.5;color:#737f82">Vence en ${minutos} minutos. Si no fuiste vos, no lo compartas con nadie y avisá a Dirección.</td></tr>
    </table>
  </td></tr></table></body></html>`;
  return { asunto: motivo === 'prueba' ? `Prueba de envío · ${NOMBRE}` : `${codigo} es tu código · ${NOMBRE}`, texto, html };
}

async function enviarEmail(para, { asunto, texto, html }) {
  if (!emailConfigurado()) {
    console.log(`\n  [Email no configurado · puesta en marcha] Para: ${para}\n  ${texto.replace(/\n/g, '\n  ')}\n`);
    return { modo: 'consola' };
  }
  const c = smtp();
  await transporteSmtp().sendMail({ from: `"${NOMBRE}" <${c.remitente}>`, to: para, subject: asunto, text: texto, html });
  return { modo: 'email' };
}

async function enviarSms(para, texto) {
  if (!smsConfigurado()) {
    console.log(`\n  [SMS no configurado · puesta en marcha] Para: ${para}\n  ${texto}\n`);
    return { modo: 'consola' };
  }
  const t = twilio();
  const cuerpo = new URLSearchParams({ To: para, Body: texto });
  if (t.servicio) cuerpo.set('MessagingServiceSid', t.servicio); else cuerpo.set('From', t.from);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${t.sid}:${t.token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: cuerpo,
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(`El proveedor de SMS rechazó el envío${j.message ? `: ${j.message}` : ` (${r.status})`}.`);
  }
  return { modo: 'sms' };
}

/** Envía un código por el canal pedido. */
async function enviarCodigo({ canal, destino, codigo, motivo, nombre, minutos = 10 }) {
  if (canal === 'sms') {
    const texto = motivo === 'prueba'
      ? `${NOMBRE}: prueba de envío de SMS (${codigo}). Si lo recibiste, los códigos por SMS funcionan.`
      : `${NOMBRE}: ${motivo === 'recuperar' ? 'código para restablecer tu contraseña' : 'tu código de verificación'} es ${codigo}. Vence en ${minutos} min. No lo compartas.`;
    return enviarSms(destino, texto);
  }
  return enviarEmail(destino, emailCodigo({ codigo, motivo, nombre, minutos }));
}

/* ---------- Contactos: formato y enmascarado ---------- */
const emailValido = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim());

/** Celular argentino (u otro con +) en formato internacional: +5491123456789. */
function normalizarCelular(s) {
  let d = String(s || '').trim();
  const internacional = d.startsWith('+');
  d = d.replace(/\D/g, '');
  if (!d) return '';
  if (internacional && !d.startsWith('54')) return `+${d}`;
  if (d.startsWith('549')) d = d.slice(3);
  else if (d.startsWith('54')) d = d.slice(2);
  d = d.replace(/^0/, '');
  // Los números argentinos tienen 10 dígitos (código de área + número). Si se escribió el «15»
  // de celular después del código de área (011 15 2345-6789, 0351 15 555-1234), se quita.
  if (d.length === 12) {
    for (const k of [2, 3, 4]) {
      if (d.substr(k, 2) === '15') { d = d.slice(0, k) + d.slice(k + 2); break; }
    }
  }
  return `+549${d}`;
}
const celularValido = (s) => /^\+\d{10,15}$/.test(String(s || ''));

function enmascarar(canal, destino) {
  const v = String(destino || '');
  if (!v) return '';
  if (canal === 'sms') return v.length > 6 ? `${v.slice(0, 3)} ••• •••-${v.slice(-4)}` : '••••';
  const [u, dom] = v.split('@');
  if (!dom) return '••••';
  return `${u.charAt(0)}${'•'.repeat(Math.max(2, Math.min(6, u.length - 2)))}${u.length > 1 ? u.slice(-1) : ''}@${dom}`;
}

module.exports = { estado, enviarCodigo, enviarEmail, enviarSms, emailValido, normalizarCelular, celularValido, enmascarar, NOMBRE };
