/* ==========================================================================
   PARALLAX Suite · Envío de correos
   ---------------------------------------------------------------------------
   Cliente SMTP mínimo, sin dependencias (TLS directo o STARTTLS, AUTH PLAIN).
   Funciona con cualquier proveedor que ofrezca SMTP: Amazon SES, Mailgun,
   SendGrid, Brevo, Google Workspace, el correo de tu hosting, etc.

   Variables de entorno:
     MAIL_URL    smtps://usuario:clave@smtp.proveedor.com:465   (TLS directo)
                 smtp://usuario:clave@smtp.proveedor.com:587    (STARTTLS)
                 Usuario y clave codificados como URL (%40 para «@»).
     MAIL_FROM   Remitente, por ejemplo: PARALLAX Suite <no-responder@tudominio.com>

   Sin MAIL_URL, los correos NO se envían: se escriben en la consola y en
   DATA_DIR/suite/correos.log (modo de desarrollo). Así el alta y la
   recuperación de contraseña se pueden probar sin configurar nada.
   ========================================================================== */
'use strict';

const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const cabecera = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const lineas76 = (s) => s.replace(/(.{76})/g, '$1\r\n');
const soloDireccion = (s) => { const m = String(s).match(/<([^>]+)>/); return (m ? m[1] : String(s)).trim(); };

/** Arma el mensaje MIME (texto + HTML, ambos en base64 UTF-8). */
function armarMensaje({ from, to, subject, text, html }) {
  const limite = `plx_${crypto.randomBytes(8).toString('hex')}`;
  const dominio = (soloDireccion(from).split('@')[1] || 'localhost');
  const partes = [
    `From: ${from}`, `To: ${to}`, `Subject: ${cabecera(subject)}`, 'MIME-Version: 1.0',
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${dominio}>`,
    `Content-Type: multipart/alternative; boundary="${limite}"`, '',
    `--${limite}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', lineas76(b64(text)),
    `--${limite}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', lineas76(b64(html || text)),
    `--${limite}--`, ''
  ];
  return partes.join('\r\n');
}

/** Conversación SMTP. Devuelve cuando el servidor acepta el mensaje. */
function enviarSmtp(urlStr, { from, to, mensaje }) {
  const u = new URL(urlStr);
  const seguro = u.protocol === 'smtps:';
  const puerto = Number(u.port) || (seguro ? 465 : 587);
  const usuario = decodeURIComponent(u.username || '');
  const clave = decodeURIComponent(u.password || '');
  const permitirSinTls = process.env.MAIL_ALLOW_PLAIN === '1' || /^(localhost|127\.|\[?::1)/.test(u.hostname);

  return new Promise((resolve, reject) => {
    let sock;
    let buffer = '';
    let esperando = null;
    let terminado = false;
    const fin = (err) => { if (terminado) return; terminado = true; try { sock && sock.destroy(); } catch (e) { /* nada */ } err ? reject(err) : resolve(); };
    const timer = setTimeout(() => fin(new Error('El servidor de correo no respondió a tiempo.')), 30000);

    function alDato(d) {
      buffer += d.toString('utf8');
      // Una respuesta termina en una línea «NNN texto» (con espacio, no guion)
      const ls = buffer.split('\r\n');
      for (let i = 0; i < ls.length - 1; i++) {
        if (/^\d{3} /.test(ls[i]) || /^\d{3}$/.test(ls[i])) {
          const resp = ls.slice(0, i + 1).join('\n');
          buffer = ls.slice(i + 1).join('\r\n');
          const cb = esperando; esperando = null;
          if (cb) cb({ codigo: Number(ls[i].slice(0, 3)), texto: resp });
          return;
        }
      }
    }
    const leer = () => new Promise((r) => { esperando = r; alDato(Buffer.alloc(0)); });
    const cmd = async (linea, ok) => {
      sock.write(`${linea}\r\n`);
      const r = await leer();
      if (!ok.includes(r.codigo)) throw new Error(`Correo rechazado (${r.codigo}): ${r.texto.split('\n').pop().slice(0, 160)}`);
      return r;
    };
    const conectar = () => new Promise((res, rej) => {
      const opts = { host: u.hostname, port: puerto };
      const s = seguro ? tls.connect(Object.assign(opts, { servername: u.hostname }), () => res(s)) : net.connect(opts, () => res(s));
      s.on('error', rej);
    });

    (async () => {
      sock = await conectar();
      sock.on('data', alDato);
      sock.on('error', (e) => fin(e));
      let r = await leer();
      if (r.codigo !== 220) throw new Error(`El servidor de correo no está disponible (${r.codigo}).`);
      const nombre = 'parallax-suite';
      r = await cmd(`EHLO ${nombre}`, [250]);
      if (!seguro && /STARTTLS/i.test(r.texto)) {
        await cmd('STARTTLS', [220]);
        sock.removeAllListeners('data');
        sock = tls.connect({ socket: sock, servername: u.hostname });
        await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
        sock.on('data', alDato);
        sock.on('error', (e) => fin(e));
        buffer = '';
        r = await cmd(`EHLO ${nombre}`, [250]);
      } else if (!seguro && !permitirSinTls) {
        throw new Error('El servidor de correo no ofrece STARTTLS: no se envían credenciales sin cifrar.');
      }
      if (usuario) await cmd(`AUTH PLAIN ${b64(`\0${usuario}\0${clave}`)}`, [235]);
      await cmd(`MAIL FROM:<${soloDireccion(from)}>`, [250]);
      await cmd(`RCPT TO:<${soloDireccion(to)}>`, [250, 251]);
      await cmd('DATA', [354]);
      // Escape de puntos al inicio de línea (RFC 5321)
      sock.write(`${mensaje.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.\r\n`);
      r = await leer();
      if (r.codigo !== 250) throw new Error(`Correo rechazado (${r.codigo}).`);
      try { sock.write('QUIT\r\n'); } catch (e) { /* nada */ }
    })().then(() => { clearTimeout(timer); fin(); }, (e) => { clearTimeout(timer); fin(e); });
  });
}

function crear({ dataDir, registrar = () => {} }) {
  const url = process.env.MAIL_URL || '';
  const from = process.env.MAIL_FROM || 'PARALLAX Suite <no-responder@localhost>';
  const logFile = path.join(dataDir, 'suite', 'correos.log');

  return {
    configurado: () => !!url,
    /**
     * Envía un correo. Con MAIL_URL usa SMTP; sin él, lo escribe en el registro de desarrollo.
     * Devuelve { enviado: bool }. Nunca lanza: un correo caído no debe romper el alta.
     */
    async enviar({ to, subject, text, html }) {
      try {
        if (!url) {
          const linea = `[${new Date().toISOString()}] PARA: ${to}\nASUNTO: ${subject}\n${text}\n${'-'.repeat(60)}\n`;
          try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, linea, { mode: 0o600 }); } catch (e) { /* nada */ }
          console.log(`\n[correo · modo desarrollo] Para: ${to}\nAsunto: ${subject}\n${text}\n`);
          return { enviado: false, desarrollo: true };
        }
        await enviarSmtp(url, { from, to, mensaje: armarMensaje({ from, to, subject, text, html }) });
        return { enviado: true };
      } catch (e) {
        registrar(`[correo] no se pudo enviar a ${to}: ${e.message}`);
        console.error(`[correo] no se pudo enviar a ${to}: ${e.message}`);
        return { enviado: false, error: e.message };
      }
    }
  };
}

/** Plantilla HTML sencilla con la identidad de PARALLAX Suite. */
function plantilla({ titulo, parrafos, boton, pie }) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><html lang="es"><body style="margin:0;background:#0a0c10;font-family:Arial,Helvetica,sans-serif;color:#e9edf2">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="560" style="max-width:560px;background:#13161c;border:1px solid #232832;border-radius:16px">
<tr><td style="padding:28px 32px 8px;font-size:12px;letter-spacing:.3em;color:#3fe6f5">PARALLAX SUITE</td></tr>
<tr><td style="padding:0 32px"><h1 style="font-size:22px;margin:8px 0 16px;color:#fff">${esc(titulo)}</h1>
${parrafos.map((p) => `<p style="font-size:15px;line-height:1.6;color:#aab3bf;margin:0 0 14px">${esc(p)}</p>`).join('')}
${boton ? `<p style="margin:22px 0"><a href="${esc(boton.url)}" style="display:inline-block;padding:13px 22px;border-radius:999px;background:#3fe6f5;color:#06121a;font-weight:bold;text-decoration:none">${esc(boton.texto)}</a></p><p style="font-size:12px;color:#737d8c;word-break:break-all">Si el botón no funciona, copiá este enlace: ${esc(boton.url)}</p>` : ''}
</td></tr>
<tr><td style="padding:16px 32px 28px;font-size:12px;color:#737d8c">${esc(pie || 'Si no fuiste vos, ignorá este mensaje.')}</td></tr>
</table></td></tr></table></body></html>`;
}

module.exports = { crear, plantilla, armarMensaje, enviarSmtp };
