/* ==========================================================================
   Sistema de Gestión en Salud · Eventos y webhooks (patrón «outbox»)
   ---------------------------------------------------------------------------
   Cuando pasa algo importante (p. ej. «ficha.aprobada»), se guarda un evento en
   la colección «eventos» y se entrega a cada destino:
   · Internos (en el mismo servidor, en orden y con idempotencia):
       padron → alta del afiliado · credenciales → tarjeta digital · contable → comisión
   · Externos (opcional, SALUD_WEBHOOKS_URLS): POST JSON firmado
       X-Care-Evento: ficha.aprobada
       X-Care-Id: <id del evento>            (clave de idempotencia para el receptor)
       X-Care-Firma: t=<unix>,v1=<HMAC-SHA256(SALUD_WEBHOOKS_SECRETO, "<t>.<cuerpo>")>
     Reintentos con espera creciente (1 min, 5 min, 30 min, 2 h, 12 h); después
     queda «fallido» y se puede reintentar a mano desde el panel.
   Cada entrega guarda su estado, intentos, último error y resultado.
   ========================================================================== */
'use strict';

const crypto = require('crypto');

const ESPERAS = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 12 * 3600e3];

/** Firma de un webhook saliente (la misma cuenta hace el receptor para verificarlo). */
const firmar = (secreto, t, cuerpo) => crypto.createHmac('sha256', secreto).update(`${t}.${cuerpo}`).digest('hex');

/**
 * @param {object} o { db: () => db, guardar(), registrar(), uid, internos: { [nombre]: (evento) => resultado }, fetch? }
 */
function crearEventos(o) {
  const L = () => { const db = o.db(); if (!Array.isArray(db.eventos)) db.eventos = []; return db.eventos; };
  const destinosExternos = () => String(process.env.SALUD_WEBHOOKS_URLS || '').split(',').map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x));
  const secreto = () => process.env.SALUD_WEBHOOKS_SECRETO || '';
  const enviarHttp = o.fetch || ((...a) => fetch(...a));

  /** Ejecuta un destino interno. Los manejadores son idempotentes: si ya se hizo, devuelven lo hecho. */
  function entregarInterno(ev, en) {
    try {
      const r = o.internos[en.destino.slice('interno:'.length)](ev);
      Object.assign(en, { estado: 'ok', intentos: en.intentos + 1, resultado: r, ultimoError: '', entregadoEn: new Date().toISOString() });
    } catch (e) {
      Object.assign(en, { estado: 'error', intentos: en.intentos + 1, ultimoError: e.message, proximoIntento: new Date(Date.now() + ESPERAS[Math.min(en.intentos, ESPERAS.length - 1)]).toISOString() });
    }
  }
  async function entregarExterno(ev, en) {
    const cuerpo = JSON.stringify({ id: ev.id, tipo: ev.tipo, creadoEn: ev.creadoEn, datos: ev.payload });
    const t = Math.floor(Date.now() / 1000);
    try {
      if (!secreto()) throw new Error('Falta SALUD_WEBHOOKS_SECRETO para firmar el webhook.');
      const r = await enviarHttp(en.destino, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Care-Evento': ev.tipo, 'X-Care-Id': ev.id, 'X-Care-Firma': `t=${t},v1=${firmar(secreto(), t, cuerpo)}` }, body: cuerpo, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      Object.assign(en, { estado: 'ok', intentos: en.intentos + 1, ultimoError: '', entregadoEn: new Date().toISOString(), resultado: { http: r.status } });
    } catch (e) {
      const intentos = en.intentos + 1;
      Object.assign(en, intentos > ESPERAS.length ? { estado: 'fallido', intentos, ultimoError: e.message, proximoIntento: null } : { estado: 'error', intentos, ultimoError: e.message, proximoIntento: new Date(Date.now() + ESPERAS[intentos - 1]).toISOString() });
    }
  }

  /** Guarda el evento y entrega ya los internos, en orden. Los externos salen en segundo plano. */
  function emitir(tipo, payload, { internos = [], quien = null } = {}) {
    const ev = {
      id: o.uid('evt'), tipo, payload, creadoEn: new Date().toISOString(),
      entregas: internos.map((n) => ({ destino: `interno:${n}`, estado: 'pendiente', intentos: 0 })).concat(destinosExternos().map((u) => ({ destino: u, estado: 'pendiente', intentos: 0 })))
    };
    L().push(ev);
    // Los internos van en cadena: si uno falla, los siguientes esperan (credenciales necesita el padrón)
    for (const en of ev.entregas.filter((x) => x.destino.startsWith('interno:'))) { entregarInterno(ev, en); if (en.estado !== 'ok') break; }
    o.guardar();
    o.registrar(quien, `evento ${tipo}`, { coleccion: 'eventos', id: ev.id, registro: ev.entregas.map((x) => `${x.destino}: ${x.estado}`).join(' · ') });
    setImmediate(procesar);
    return ev;
  }

  let corriendo = false;
  /** Entrega lo pendiente (externos nuevos y reintentos que ya cumplieron su espera). */
  async function procesar() {
    if (corriendo) return;
    corriendo = true;
    try {
      const ahora = Date.now();
      let cambio = false;
      for (const ev of L()) {
        for (const en of ev.entregas) {
          const toca = en.estado === 'pendiente' || (en.estado === 'error' && en.proximoIntento && Date.parse(en.proximoIntento) <= ahora);
          if (!toca) continue;
          if (en.destino.startsWith('interno:')) {
            // Respeta el orden: solo si los internos anteriores están ok
            const previos = ev.entregas.slice(0, ev.entregas.indexOf(en)).filter((x) => x.destino.startsWith('interno:'));
            if (previos.some((x) => x.estado !== 'ok')) continue;
            entregarInterno(ev, en);
          } else await entregarExterno(ev, en);
          cambio = true;
        }
      }
      if (cambio) o.guardar();
    } finally { corriendo = false; }
  }
  /** Reintento manual (desde el panel). */
  function reintentar(id) {
    const ev = L().find((x) => x.id === id);
    if (!ev) throw Object.assign(new Error('No existe ese evento.'), { status: 404 });
    ev.entregas.forEach((en) => { if (en.estado !== 'ok') Object.assign(en, { estado: 'pendiente', proximoIntento: null }); });
    o.guardar();
    return procesar().then(() => ev);
  }
  const reloj = setInterval(() => { procesar().catch(() => {}); }, 30000);
  reloj.unref();
  return { emitir, procesar, reintentar, cerrar: () => clearInterval(reloj) };
}

module.exports = { crearEventos, firmar };
