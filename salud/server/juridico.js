/* ==========================================================================
   Sistema de Gestión en Salud · Legales: buzón de notificaciones (servidor)
   ---------------------------------------------------------------------------
   · POST /api/legales/buzon: webhook de correo entrante. Sirve con el
     «inbound» de Postmark (JSON) o con cualquier reenvío que mande
     { de, asunto, texto, html, adjuntos: [{ nombre, tipo, contenido (base64) }] }.
     Autenticación: Bearer, usuario:clave en la URL (Basic) o ?clave=, con
     SALUD_LEGALES_BUZON_SECRETO. Los adjuntos se guardan como archivos.
   · La notificación se clasifica sola (tipo, afiliado, prestador, empleado,
     plazo) y queda en el buzón de Legales; si involucra a un afiliado, su
     legajo, la App y el asistente telefónico pasan a mostrar la alerta.
   · El bloqueo de cambios del afiliado con medida cautelar lo aplica
     server.js con juridico.cambioBloqueado().
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const J = require('../js/core/juridico.js');

/**
 * @param {object} o { db: () => db, guardar(), registrar(), uid, limitado, guardarArchivo(buffer, meta) → documento, http: { json, fail, readJsonBody } }
 */
function crearJuridico(o) {
  const { json, fail, readJsonBody } = o.http;
  const L = (c) => { const db = o.db(); if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const secreto = () => process.env.SALUD_LEGALES_BUZON_SECRETO || '';
  const iguales = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  function autorizado(req, url) {
    const s = secreto();
    if (!s) return false;
    const h = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(h) && iguales(h.replace(/^Bearer\s+/i, ''), s)) return true;
    if (/^Basic\s+/i.test(h)) { const [, clave = ''] = Buffer.from(h.replace(/^Basic\s+/i, ''), 'base64').toString('utf8').split(':'); if (iguales(clave, s)) return true; }
    const q = url.searchParams.get('clave');
    return !!q && iguales(q, s);
  }
  const sinHtml = (h) => String(h || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').trim();

  /** Registra una notificación (webhook, carga manual, asistente telefónico o App). */
  function recibir(entrada, { quien = null } = {}) {
    const n = J.nuevaNotificacion(o.db(), entrada, { nuevoId: o.uid });
    L('notificacionesLegales').push(n);
    o.guardar();
    o.registrar(quien, 'notificación legal recibida', { coleccion: 'notificacionesLegales', id: n.id, registro: `${J.ORIGENES[n.origen]} · ${J.TIPOS[n.tipo].nombre}${n.afiliadoId ? ' · afiliado identificado' : ''}`.slice(0, 120) });
    return n;
  }

  async function apiPublica(req, res, url, ruta) {
    if (ruta !== 'legales/buzon') return false;
    if (req.method !== 'POST') { fail(res, 405, 'Método no permitido.'); return true; }
    if (!autorizado(req, url)) { fail(res, 401, secreto() ? 'Clave del buzón incorrecta.' : 'El buzón no está configurado (SALUD_LEGALES_BUZON_SECRETO).'); return true; }
    if (o.limitado('buzon-legales', 600, 60 * 60000)) { fail(res, 429, 'Demasiados mensajes.'); return true; }
    const b = await readJsonBody(req, 30 * 1024 * 1024);
    const messageId = String(b.MessageID || b.messageId || b.idMensaje || '').slice(0, 200);
    if (messageId) {
      const ya = L('notificacionesLegales').find((n) => n.messageId === messageId);
      if (ya) { json(res, 200, { id: ya.id, duplicado: true }); return true; }
    }
    const remitente = b.From || b.from || b.de || (b.FromFull && b.FromFull.Email) || '';
    const asunto = b.Subject || b.subject || b.asunto || '';
    const texto = b.TextBody || b.text || b.texto || sinHtml(b.HtmlBody || b.html || '');
    const adjuntos = (b.Attachments || b.attachments || b.adjuntos || []).slice(0, 20);
    const n = recibir({ origen: /carta documento|\bCD\s?\d{6,}/i.test(`${asunto} ${texto}`) ? 'carta_documento' : /c[eé]dula/i.test(asunto) ? 'cedula' : /oficio/i.test(asunto) ? 'oficio' : 'email', remitente, asunto, texto });
    n.messageId = messageId || null;
    for (const a of adjuntos) {
      const contenido = a.Content || a.content || a.contenido;
      if (!contenido) continue;
      const buf = Buffer.from(String(contenido), 'base64');
      if (!buf.length || buf.length > 15 * 1024 * 1024) continue;
      const doc = o.guardarArchivo(buf, { entidad: 'notificacionLegal', entidadId: n.id, nombre: String(a.Name || a.filename || a.nombre || 'adjunto').slice(0, 160), tipo: String(a.ContentType || a.contentType || a.tipo || 'application/octet-stream').slice(0, 100), categoria: 'Notificación legal', subidoPor: 'buzón' });
      n.adjuntos.push(doc.id);
    }
    o.guardar();
    json(res, 200, { id: n.id, tipo: n.tipo, afiliado: !!n.afiliadoId, prioridad: n.prioridad });
    return true;
  }

  return { apiPublica, recibir };
}

module.exports = { crearJuridico };
