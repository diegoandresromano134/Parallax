/* ==========================================================================
   Sistema de Gestión en Salud · Chat interno en tiempo real (servidor)
   ---------------------------------------------------------------------------
   · WebSocket propio (biblioteca «ws») en /api/chat/ws, en el mismo servidor
     y el mismo puerto que el sistema: nada sale de la empresa.
   · Solo entra quien tiene la sesión iniciada (la misma cookie HttpOnly del
     sistema) y desde el mismo origen (evita el secuestro de WebSocket entre
     sitios).
   · Presencia en tiempo real (el amarillo es solo «No molestar»):
       🟢 activo        conectado y con actividad en los últimos 10 minutos
       🟡 ocupado       marcó «No molestar»
       🔴 inactivo      conectado, sin actividad hace más de 10 minutos
       🔴 desconectado  sin ninguna pestaña abierta (8 s de gracia al recargar)
     Cada cambio se difunde a todos al instante.
   · Brokers (aislamiento total): cada broker tiene un único canal privado
     con el equipo Comercial (Comercial + Administrador Principal). No ve
     empleados, grupos ni otros brokers; de la empresa solo ve «Equipo
     Comercial» (nombre y presencia agregada). Nadie le escribe por privado.
   · Bot de Fichas: cada cambio de estado de una Ficha llega a ese canal en
     tiempo real (avisoFicha), con la plantilla fija del núcleo comercial.
   · Mensajes, archivos e historial: ver docs/chat-interno.md.
   · Datos en data/chat/:
       conversaciones.json   grupos y chats individuales (integrantes y roles)
       mensajes/<conv>.jsonl historial (un renglón por mensaje; los borrados
                             se agregan como evento, el original queda)
       archivos/<id>         adjuntos (imágenes, documentos, notas de voz)
       adjuntos.json         datos de cada adjunto
       lecturas.json         hasta qué mensaje leyó cada persona
       preferencias.json     «No molestar» y última conexión
       eliminados/           historial de grupos eliminados (para auditoría)
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const nucleo = require('../js/core/chat.js');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } };
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');
const uid = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o
 * @param {string} o.dir                 carpeta de datos del chat
 * @param {(req)=>({user, token}|null)} o.autenticar   sesión a partir de la cookie
 * @param {(token, userId)=>boolean} o.sesionVigente   ¿sigue abierta la sesión?
 * @param {()=>object[]} o.usuarios      usuarios del sistema
 * @param {(rol)=>string} o.rolNombre
 * @param {(user, accion, detalle)=>void} o.registrar   registro de actividad
 * @param {(clave, max, ms)=>boolean} o.limitado        límite de frecuencia
 * @param {object} o.http                { json, fail, readBody, readJsonBody, SECURITY_HEADERS }
 */
function crearChat(o) {
  const DIR = o.dir;
  const MSG_DIR = path.join(DIR, 'mensajes');
  const FILES = path.join(DIR, 'archivos');
  const BORRADOS = path.join(DIR, 'eliminados');
  [MSG_DIR, FILES, BORRADOS].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const F = {
    convs: path.join(DIR, 'conversaciones.json'),
    adjuntos: path.join(DIR, 'adjuntos.json'),
    lecturas: path.join(DIR, 'lecturas.json'),
    prefs: path.join(DIR, 'preferencias.json')
  };
  const { json, fail, readBody, readJsonBody, SECURITY_HEADERS } = o.http;
  // Minutos sin actividad para pasar a 🔴 Inactivo. SALUD_CHAT_AUSENTE_MIN (el umbral del viejo «Ausente») se sigue aceptando.
  const INACTIVO_MS = ([process.env.SALUD_CHAT_INACTIVO_MIN, process.env.SALUD_CHAT_AUSENTE_MIN].map(Number).find((n) => n > 0) || nucleo.TIEMPOS.inactivoMin) * 60000;
  const GRACIA_MS = o.graciaMs != null ? o.graciaMs : (process.env.SALUD_CHAT_GRACIA_SEG != null ? Number(process.env.SALUD_CHAT_GRACIA_SEG) : nucleo.TIEMPOS.graciaSeg) * 1000;
  const LATIDO_MS = o.latidoMs || 30000;
  const PRESENCIA_MS = o.presenciaMs || 15000;
  const MAX_ARCHIVO = nucleo.LIMITES.archivoMB * 1024 * 1024;

  /* ---------- Persistencia ---------- */
  const convs = new Map(readJson(F.convs, []).map((c) => [c.id, c]));
  const adjuntos = new Map(readJson(F.adjuntos, []).map((a) => [a.id, a]));
  const lecturas = readJson(F.lecturas, {});
  const prefs = readJson(F.prefs, {});
  const archivoMensajes = (convId) => path.join(MSG_DIR, `${safeId(convId)}.jsonl`);
  const guardarConvs = () => writeJsonAtomic(F.convs, Array.from(convs.values()));
  const guardarAdjuntos = () => writeJsonAtomic(F.adjuntos, Array.from(adjuntos.values()));
  const diferidos = {};
  const diferir = (clave, fn, ms = 1500) => { if (diferidos[clave]) return; diferidos[clave] = setTimeout(() => { diferidos[clave] = null; fn(); }, ms); };
  const guardarLecturas = () => diferir('lecturas', () => writeJsonAtomic(F.lecturas, lecturas));
  const guardarPrefs = () => diferir('prefs', () => writeJsonAtomic(F.prefs, prefs));

  // Historial en memoria por conversación (se lee del disco la primera vez que se pide)
  const cache = new Map();
  function leerHistorial(convId) {
    if (cache.has(convId)) return cache.get(convId);
    const lista = [];
    const porId = new Map();
    try {
      fs.readFileSync(archivoMensajes(convId), 'utf8').split('\n').forEach((linea) => {
        if (!linea.trim()) return;
        let r;
        try { r = JSON.parse(linea); } catch (e) { return; } // renglón dañado: se saltea
        if (r.op === 'borrar') { const m = porId.get(r.id); if (m) Object.assign(m, { eliminado: true, eliminadoEn: r.fecha }); return; }
        porId.set(r.id, r);
        lista.push(r);
      });
    } catch (e) { /* sin mensajes todavía */ }
    cache.set(convId, lista);
    return lista;
  }
  // Si el servidor se cortó entre escribir el mensaje y la conversación, se corrige el contador
  convs.forEach((c) => {
    const lista = leerHistorial(c.id);
    const ultimo = lista[lista.length - 1];
    if (ultimo && ultimo.seq > (c.seq || 0)) { c.seq = ultimo.seq; c.ultimo = nucleo.resumenUltimo(publico(ultimo)); }
    cache.delete(c.id);
  });

  /** Versión de un mensaje que ven los clientes (los eliminados no muestran contenido). */
  function publico(m) {
    if (!m.eliminado) return m;
    return { id: m.id, conv: m.conv, seq: m.seq, autor: m.autor, tipo: m.tipo === 'sistema' ? 'sistema' : 'texto', texto: '', adjunto: null, fecha: m.fecha, eliminado: true };
  }
  function agregarMensaje(conv, datos) {
    conv.seq = (conv.seq || 0) + 1;
    const m = Object.assign({ id: uid('msg'), conv: conv.id, seq: conv.seq, fecha: new Date().toISOString() }, datos);
    const lista = leerHistorial(conv.id); // antes de escribir: si no estaba en memoria, se lee sin el mensaje nuevo
    fs.appendFileSync(archivoMensajes(conv.id), `${JSON.stringify(m)}\n`);
    lista.push(m);
    conv.ultimo = nucleo.resumenUltimo(m);
    conv.actualizadoEn = m.fecha;
    guardarConvs();
    return m;
  }

  /* ---------- Usuarios ---------- */
  const usuario = (id) => o.usuarios().find((u) => u.id === id) || null;
  const nombreDe = (id) => { const u = usuario(id); return u ? u.nombre || u.usuario : 'Usuario eliminado'; };
  const activos = () => o.usuarios().filter((u) => u.activo !== false);
  const esBrokerId = (id) => { const u = usuario(id); return !!u && nucleo.esBroker(u.rol); };
  const EQUIPO_ID = nucleo.EQUIPO.id;
  const BOT_ID = nucleo.BOT.id;

  /* ---------- Presencia ---------- */
  const clientes = new Map();  // userId → Set de conexiones (una por pestaña)
  const presencia = new Map(); // userId → { manual, ultimaActividad, estado, vistoEn, gracia }
  function presenciaDe(userId) {
    let p = presencia.get(userId);
    if (!p) {
      const pr = prefs[userId] || {};
      p = { manual: pr.manual === 'ocupado' ? 'ocupado' : 'auto', ultimaActividad: 0, estado: 'desconectado', vistoEn: pr.vistoEn || null, gracia: null };
      presencia.set(userId, p);
    }
    return p;
  }
  const conectado = (userId) => (clientes.get(userId) || new Set()).size > 0;
  function estadoActual(userId) {
    const p = presenciaDe(userId);
    return nucleo.calcularPresencia({ conectado: conectado(userId) || !!p.gracia, manual: p.manual, ultimaActividad: p.ultimaActividad, ahora: Date.now(), inactivoMs: INACTIVO_MS });
  }
  function presenciaPublica(userId) {
    const p = presenciaDe(userId);
    return { userId, estado: p.estado, manual: p.manual, vistoEn: p.vistoEn, actividad: p.ultimaActividad ? new Date(p.ultimaActividad).toISOString() : null };
  }
  /** Recalcula el estado y, si cambió, lo avisa a todos. */
  function actualizarPresencia(userId, forzar = false) {
    const p = presenciaDe(userId);
    const nuevo = estadoActual(userId);
    if (nuevo === p.estado && !forzar) return;
    if (nuevo === 'desconectado' && p.estado !== 'desconectado') {
      p.vistoEn = new Date().toISOString();
      prefs[userId] = Object.assign({}, prefs[userId], { vistoEn: p.vistoEn });
      guardarPrefs();
    }
    p.estado = nuevo;
    difundirPresencia(userId);
  }
  /** Presencia agregada del equipo Comercial: lo único que un broker ve de la empresa. */
  function presenciaEquipoPublica() {
    const equipo = activos().filter((u) => nucleo.esEquipoComercial(u.rol));
    const vistos = equipo.map((u) => presenciaDe(u.id).vistoEn).filter(Boolean).sort();
    return { userId: EQUIPO_ID, estado: nucleo.presenciaEquipo(equipo.map((u) => presenciaDe(u.id).estado)), manual: 'auto', vistoEn: vistos[vistos.length - 1] || null, actividad: null };
  }
  /**
   * Cada cambio de presencia va a quien corresponde:
   *   · un broker recibe solo la suya y la del «Equipo Comercial» (agregada);
   *   · la presencia de un broker la ven él mismo y el equipo Comercial;
   *   · el resto de los empleados se ven entre sí como siempre.
   */
  let equipoAnterior = null;
  function difundirPresencia(userId) {
    const u = usuario(userId);
    const propio = JSON.stringify({ t: 'presencia', ...presenciaPublica(userId) });
    let equipo = null;
    if (u && nucleo.esEquipoComercial(u.rol)) {
      const e = presenciaEquipoPublica();
      if (e.estado !== equipoAnterior) { equipoAnterior = e.estado; equipo = JSON.stringify({ t: 'presencia', ...e }); }
    }
    const deBroker = !!u && nucleo.esBroker(u.rol);
    clientes.forEach((set, destino) => {
      const d = usuario(destino);
      let texto = null;
      if (d && nucleo.esBroker(d.rol)) texto = destino === userId ? propio : equipo;
      else if (!deBroker || (d && nucleo.esEquipoComercial(d.rol))) texto = propio;
      if (texto) set.forEach((ws) => { if (ws.readyState === 1) ws.send(texto); });
    });
  }

  /* ---------- Envío por WebSocket ---------- */
  const enviar = (ws, datos) => { if (ws.readyState === 1) ws.send(JSON.stringify(datos)); };
  const aUsuario = (userId, datos, excepto) => (clientes.get(userId) || new Set()).forEach((ws) => { if (ws !== excepto) enviar(ws, datos); });
  const aMiembros = (conv, fn) => conv.miembros.forEach((m) => { if (!accesible(conv, m.userId)) return; const d = fn(m.userId); if (d) aUsuario(m.userId, d); });

  /* ---------- Aislamiento de brokers ---------- */
  /**
   * ¿Puede esta persona ver la conversación? Además de ser integrante:
   *   · un broker solo accede a su propio canal (aunque figure en un grupo o chat viejo);
   *   · los chats individuales con un broker quedan cerrados para todos.
   */
  function accesible(conv, userId) {
    if (!conv || !nucleo.esMiembro(conv, userId)) return false;
    if (esBrokerId(userId)) return conv.tipo === 'broker' && conv.id === nucleo.idCanalBroker(userId);
    if (conv.tipo === 'directo') return !conv.miembros.some((x) => esBrokerId(x.userId));
    return true;
  }
  /** Canal privado del broker: se crea solo y sus integrantes se recalculan (broker + equipo Comercial activo). */
  function canalBroker(brokerId) {
    const b = usuario(brokerId);
    if (!b || !nucleo.esBroker(b.rol)) return null;
    const id = nucleo.idCanalBroker(b.id);
    const miembros = nucleo.miembrosCanalBroker(b.id, o.usuarios());
    let c = convs.get(id);
    if (!c) {
      c = { id, tipo: 'broker', brokerId: b.id, miembros, seq: 0, creadoEn: new Date().toISOString() };
      convs.set(id, c);
      guardarConvs();
      aMiembros(c, (uidM) => (uidM === b.id ? null : { t: 'conversacion', conv: resumen(c, uidM) })); // el equipo ve el chat nuevo al instante
      return c;
    }
    if (JSON.stringify(c.miembros) !== JSON.stringify(miembros)) { c.antes = c.miembros; c.miembros = miembros; guardarConvs(); }
    return c;
  }
  /** Al cambiar los usuarios: un canal por cada broker y el equipo al día en todos (con aviso a quien entra o sale). */
  function refrescarCanales() {
    o.usuarios().filter((u) => nucleo.esBroker(u.rol)).forEach((b) => {
      const c = canalBroker(b.id);
      if (!c || !c.antes) return;
      const ahora = new Set(c.miembros.map((m) => m.userId));
      c.antes.filter((m) => !ahora.has(m.userId)).forEach((m) => aUsuario(m.userId, { t: 'conversacion-eliminada', id: c.id, motivo: 'Ya no formás parte del equipo Comercial.' }));
      delete c.antes;
      aMiembros(c, (id) => ({ t: 'conversacion', conv: resumen(c, id) }));
    });
    guardarConvs();
  }
  /** Lo último que leyó el equipo en el canal (para el «visto» que ve el broker). */
  const leidoEquipo = (conv) => conv.miembros.filter((m) => m.userId !== conv.brokerId).reduce((max, m) => Math.max(max, leidoPor(m.userId, conv.id)), 0);
  /** Cómo ve un mensaje cada persona: el broker nunca ve el nombre del empleado que le respondió. */
  function vistaMensaje(m, userId) {
    const v = publico(m);
    if (!esBrokerId(userId)) return v;
    const autor = nucleo.autorParaBroker(v.autor, userId);
    return autor === v.autor ? v : Object.assign({}, v, { autor });
  }

  /* ---------- Conversaciones ---------- */
  const leidoPor = (userId, convId) => ((lecturas[userId] || {})[convId]) || 0;
  function marcarLeido(userId, conv, seq) {
    const s = Math.min(Number(seq) || 0, conv.seq || 0);
    if (s <= leidoPor(userId, conv.id)) return false;
    lecturas[userId] = Object.assign(lecturas[userId] || {}, { [conv.id]: s });
    guardarLecturas();
    return true;
  }
  function resumen(conv, userId) {
    const leido = leidoPor(userId, conv.id);
    const u = usuario(userId);
    const r = {
      id: conv.id, tipo: conv.tipo, nombre: conv.nombre || '', descripcion: conv.descripcion || '', color: conv.color || null, icono: conv.icono || null,
      miembros: conv.miembros, seq: conv.seq || 0, ultimo: conv.ultimo || null, creadoEn: conv.creadoEn, actualizadoEn: conv.actualizadoEn || conv.creadoEn,
      leido, noLeidos: nucleo.noLeidos(conv, leido),
      lecturas: Object.fromEntries(conv.miembros.map((m) => [m.userId, leidoPor(m.userId, conv.id)])),
      puedoEscribir: !!u && nucleo.puedeEscribir(conv, u)
    };
    if (conv.tipo !== 'broker') return r;
    r.brokerId = conv.brokerId;
    if (userId !== conv.brokerId) return Object.assign(r, { nombre: nombreDe(conv.brokerId), descripcion: 'Canal privado con el broker' });
    // El broker ve un chat de dos: él y «Equipo Comercial»
    return Object.assign(r, {
      nombre: nucleo.EQUIPO.nombre, descripcion: 'Tu canal privado con el equipo Comercial',
      miembros: [{ userId, rol: 'broker' }, { userId: EQUIPO_ID, rol: 'equipo' }],
      lecturas: { [userId]: leido, [EQUIPO_ID]: leidoEquipo(conv) },
      ultimo: conv.ultimo ? Object.assign({}, conv.ultimo, { autor: nucleo.autorParaBroker(conv.ultimo.autor, userId) }) : null
    });
  }
  function conversacionesDe(userId) {
    if (esBrokerId(userId)) { const c = canalBroker(userId); return c ? [c] : []; }
    return Array.from(convs.values()).filter((c) => accesible(c, userId));
  }
  function directo(a, b) {
    const id = nucleo.idDirecto(a, b);
    let c = convs.get(id);
    let nueva = false;
    if (!c) {
      c = { id, tipo: 'directo', miembros: [{ userId: a, rol: 'miembro' }, { userId: b, rol: 'miembro' }], seq: 0, creadoEn: new Date().toISOString() };
      convs.set(id, c);
      nueva = true;
    }
    return { conv: c, nueva };
  }
  const fila = (u) => Object.assign({
    id: u.id, nombre: u.nombre || u.usuario, usuario: u.usuario, rol: u.rol, rolNombre: o.rolNombre(u.rol), area: u.area || '', activo: u.activo !== false, broker: nucleo.esBroker(u.rol)
  }, presenciaPublica(u.id));
  const bot = () => Object.assign({}, nucleo.BOT, { bot: true, userId: BOT_ID, estado: 'activo', manual: 'auto', vistoEn: null, actividad: null });
  /**
   * Directorio que recibe cada persona:
   *   · broker: él, «Equipo Comercial» y el bot de avisos (nada más);
   *   · equipo Comercial: todos los empleados y los brokers (cada uno con su canal);
   *   · resto de los empleados: solo empleados.
   */
  function listaUsuarios(viewer) {
    if (viewer && nucleo.esBroker(viewer.rol)) return [fila(viewer), Object.assign({}, nucleo.EQUIPO, { equipo: true }, presenciaEquipoPublica()), bot()];
    const veBrokers = !!viewer && nucleo.esEquipoComercial(viewer.rol);
    return o.usuarios().filter((u) => veBrokers || !nucleo.esBroker(u.rol)).map(fila).concat(veBrokers ? [bot()] : []);
  }
  function hola(user) {
    return {
      t: 'hola', yo: user.id, admin: nucleo.puedeGestionarGrupos(user.rol),
      broker: nucleo.esBroker(user.rol), equipoComercial: nucleo.esEquipoComercial(user.rol),
      usuarios: listaUsuarios(user),
      conversaciones: conversacionesDe(user.id).map((c) => resumen(c, user.id)),
      config: { inactivoMin: INACTIVO_MS / 60000, archivoMB: nucleo.LIMITES.archivoMB, audioSeg: nucleo.LIMITES.audioSeg, texto: nucleo.LIMITES.texto, porPagina: nucleo.LIMITES.porPagina }
    };
  }

  /* ---------- Mensajes entrantes por WebSocket ---------- */
  const escribiendoUlt = new Map();
  function manejar(ws, m) {
    const user = usuario(ws.usuarioId);
    if (!user || user.activo === false || !o.sesionVigente(ws.token, ws.usuarioId)) { ws.close(4001, 'Sesión cerrada'); return; }
    const p = presenciaDe(user.id);
    const actividad = () => { p.ultimaActividad = Date.now(); actualizarPresencia(user.id); };
    try {
      switch (m && m.t) {
        case 'ping': enviar(ws, { t: 'pong' }); return;
        case 'actividad': actividad(); return;
        case 'estado':
          p.manual = m.manual === 'ocupado' ? 'ocupado' : 'auto';
          prefs[user.id] = Object.assign({}, prefs[user.id], { manual: p.manual });
          guardarPrefs();
          p.ultimaActividad = Date.now();
          actualizarPresencia(user.id, true);
          return;
        case 'mensaje': actividad(); return recibirMensaje(ws, user, m);
        case 'leido': {
          const conv = convs.get(String(m.conv || ''));
          if (!accesible(conv, user.id)) return;
          actividad();
          if (marcarLeido(user.id, conv, m.seq)) {
            aMiembros(conv, (dest) => (conv.tipo === 'broker' && dest === conv.brokerId && user.id !== dest
              ? { t: 'leido', conv: conv.id, userId: EQUIPO_ID, seq: leidoEquipo(conv) }
              : { t: 'leido', conv: conv.id, userId: user.id, seq: leidoPor(user.id, conv.id) }));
          }
          return;
        }
        case 'escribiendo': {
          const conv = convs.get(String(m.conv || ''));
          if (!accesible(conv, user.id) || !nucleo.puedeEscribir(conv, user)) return;
          const clave = `${user.id}:${conv.id}`;
          if (Date.now() - (escribiendoUlt.get(clave) || 0) < 2000) return;
          escribiendoUlt.set(clave, Date.now());
          actividad();
          aMiembros(conv, (dest) => (dest === user.id ? null : { t: 'escribiendo', conv: conv.id, userId: esBrokerId(dest) ? nucleo.autorParaBroker(user.id, dest) : user.id }));
          return;
        }
        case 'borrar': return borrarMensaje(user, m);
        default: return;
      }
    } catch (e) {
      enviar(ws, { t: 'error', mensaje: e.status ? e.message : 'No se pudo completar la acción.', tmp: m && m.tmp });
      if (!e.status) console.error('[chat]', e);
    }
  }

  function recibirMensaje(ws, user, m) {
    if (o.limitado(`chat-msj:${user.id}`, 40, 20000)) throw err(429, 'Estás enviando mensajes muy rápido. Esperá unos segundos.');
    let conv;
    let nueva = false;
    if (m.para) {
      if (String(m.para) === user.id && !nucleo.esBroker(user.rol)) throw err(400, 'No podés escribirte a vos mismo.');
      const otro = usuario(String(m.para));
      // Aislamiento: un broker solo habla en su canal con el equipo Comercial; nadie le escribe por privado.
      // La respuesta es la misma exista o no la persona: el chat no sirve para averiguar qué usuarios hay.
      if (!nucleo.puedenChatear(user, otro)) throw err(403, 'Ese chat no está disponible.');
      if (otro.activo === false) throw err(400, 'Esa persona ya no tiene usuario en el sistema.');
      ({ conv, nueva } = directo(user.id, otro.id));
    } else {
      conv = convs.get(String(m.conv || ''));
      if (conv && conv.tipo === 'broker') conv = canalBroker(conv.brokerId) || conv;
    }
    if (!accesible(conv, user.id)) throw err(404, 'La conversación no existe o ya no sos integrante.');
    if (!nucleo.puedeEscribir(conv, user)) throw err(403, 'En este grupo solo podés leer.');
    if (conv.tipo === 'directo' && conv.miembros.some((x) => { const u = usuario(x.userId); return !u || u.activo === false; })) throw err(400, 'Esa persona ya no tiene usuario en el sistema.');
    const texto = nucleo.limpiarTexto(m.texto);
    let adjunto = null;
    if (m.adjunto) {
      const a = adjuntos.get(String(m.adjunto));
      if (!a || a.subidoPor !== user.id || a.conv) throw err(400, 'El archivo ya no está disponible. Volvé a adjuntarlo.');
      a.conv = conv.id;
      guardarAdjuntos();
      adjunto = adjuntoPublico(a);
    }
    if (!texto && !adjunto) throw err(400, 'El mensaje está vacío.');
    const msg = agregarMensaje(conv, { autor: user.id, tipo: adjunto ? adjunto.clase : 'texto', texto, adjunto });
    marcarLeido(user.id, conv, msg.seq);
    conv.miembros.forEach((x) => {
      if (!accesible(conv, x.userId)) return;
      (clientes.get(x.userId) || new Set()).forEach((destino) => enviar(destino, { t: 'mensaje', mensaje: vistaMensaje(msg, x.userId), conv: resumen(conv, x.userId), nueva, tmp: destino === ws ? m.tmp : undefined }));
    });
  }

  /* ---------- Bot de Fichas ---------- */
  /**
   * Cada cambio de estado de una Ficha se avisa en el canal privado de su broker,
   * en tiempo real, con la plantilla fija (Afiliado, CUIT, Nuevo Estado y, si
   * corresponde, Motivo / Detalle). Para el equipo es un registro: no le suma
   * «sin leer» a quien estaba al día; al broker le llega como mensaje nuevo
   * (contador rojo y sonido).
   * @param {string} brokerId
   * @param {{texto:string, ficha:object}} aviso  de SALUD.ventas.avisoBroker
   */
  function avisoFicha(brokerId, aviso) {
    if (!brokerId || !aviso || !aviso.texto) return null;
    const conv = canalBroker(String(brokerId));
    if (!conv) return null;
    const antes = conv.seq || 0;
    const msg = agregarMensaje(conv, { autor: BOT_ID, tipo: 'bot', texto: nucleo.limpiarTexto(aviso.texto), ficha: aviso.ficha || null });
    conv.miembros.forEach((x) => { if (x.userId !== conv.brokerId && leidoPor(x.userId, conv.id) >= antes) marcarLeido(x.userId, conv, msg.seq); });
    aMiembros(conv, (dest) => ({ t: 'mensaje', mensaje: vistaMensaje(msg, dest), conv: resumen(conv, dest) }));
    return msg;
  }

  const BORRAR_MIN = 60;
  function borrarMensaje(user, m) {
    const conv = convs.get(String(m.conv || ''));
    if (!accesible(conv, user.id)) throw err(404, 'La conversación no existe.');
    const msg = leerHistorial(conv.id).find((x) => x.id === m.id);
    if (!msg || msg.eliminado) return;
    if (msg.autor !== user.id) throw err(403, 'Solo podés eliminar tus propios mensajes.');
    if (Date.now() - Date.parse(msg.fecha) > BORRAR_MIN * 60000) throw err(400, `Solo se pueden eliminar mensajes de los últimos ${BORRAR_MIN} minutos.`);
    const fecha = new Date().toISOString();
    fs.appendFileSync(archivoMensajes(conv.id), `${JSON.stringify({ op: 'borrar', id: msg.id, por: user.id, fecha })}\n`);
    Object.assign(msg, { eliminado: true, eliminadoEn: fecha });
    if (msg.adjunto) { const a = adjuntos.get(msg.adjunto.id); if (a) { a.eliminado = true; guardarAdjuntos(); } }
    if (conv.ultimo && conv.ultimo.seq === msg.seq) { conv.ultimo = nucleo.resumenUltimo(publico(msg)); guardarConvs(); }
    aMiembros(conv, (uidM) => ({ t: 'borrado', conv: conv.id, id: msg.id, seq: msg.seq, resumen: resumen(conv, uidM) }));
  }

  /* ---------- Conexión WebSocket ---------- */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  function rechazar(socket, status) {
    try { socket.write(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch (e) { /* conexión cerrada */ }
    socket.destroy();
  }
  /** Para server.on('upgrade'): valida ruta, origen y sesión antes de aceptar. */
  function upgrade(req, socket, head) {
    socket.on('error', () => {});
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { return rechazar(socket, 400); }
    if (url.pathname !== '/api/chat/ws') return rechazar(socket, 404);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let origen = '';
    try { origen = new URL(req.headers.origin).host; } catch (e) { /* sin origen */ }
    if (!origen || origen !== host) return rechazar(socket, 403);
    const a = o.autenticar(req);
    if (!a || !a.user) return rechazar(socket, 401);
    if ((clientes.get(a.user.id) || new Set()).size >= 12) return rechazar(socket, 429);
    wss.handleUpgrade(req, socket, head, (ws) => conectar(ws, a.user, a.token));
    return undefined;
  }
  function conectar(ws, user, token) {
    Object.assign(ws, { usuarioId: user.id, token, vivo: true });
    if (!clientes.has(user.id)) clientes.set(user.id, new Set());
    clientes.get(user.id).add(ws);
    const p = presenciaDe(user.id);
    if (p.gracia) { clearTimeout(p.gracia); p.gracia = null; }
    p.ultimaActividad = Date.now();
    enviar(ws, hola(user));
    actualizarPresencia(user.id);
    ws.on('pong', () => { ws.vivo = true; });
    ws.on('message', (data, binario) => {
      if (binario) return;
      let m;
      try { m = JSON.parse(data.toString('utf8')); } catch (e) { return; }
      manejar(ws, m);
    });
    ws.on('close', () => desconectar(ws));
    ws.on('error', () => {});
  }
  function desconectar(ws) {
    const set = clientes.get(ws.usuarioId);
    if (!set || !set.delete(ws)) return;
    if (set.size) return;
    clientes.delete(ws.usuarioId);
    const p = presenciaDe(ws.usuarioId);
    if (p.gracia) clearTimeout(p.gracia);
    // Unos segundos de gracia: recargar la página o cambiar de red no debe mostrarlo «desconectado»
    p.gracia = setTimeout(() => { p.gracia = null; actualizarPresencia(ws.usuarioId); }, GRACIA_MS);
    if (p.gracia.unref) p.gracia.unref();
  }

  // Latido: corta conexiones muertas y sesiones vencidas o cerradas
  const latido = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!o.sesionVigente(ws.token, ws.usuarioId)) { ws.close(4001, 'Sesión cerrada'); return; }
      if (!ws.vivo) { ws.terminate(); return; }
      ws.vivo = false;
      try { ws.ping(); } catch (e) { /* cerrada */ }
    });
  }, LATIDO_MS);
  // Pasaje por inactividad (activo → inactivo)
  const reloj = setInterval(() => presencia.forEach((p, id) => actualizarPresencia(id)), PRESENCIA_MS);
  // Adjuntos que se subieron pero nunca se enviaron
  const limpieza = setInterval(() => {
    const limite = Date.now() - 2 * 3600 * 1000;
    let cambio = false;
    adjuntos.forEach((a, id) => {
      if (!a.conv && Date.parse(a.subidoEn) < limite) { adjuntos.delete(id); fs.rm(path.join(FILES, safeId(id)), { force: true }, () => {}); cambio = true; }
    });
    if (cambio) guardarAdjuntos();
  }, 30 * 60000);
  [latido, reloj, limpieza].forEach((t) => t.unref && t.unref());

  /** Cierra las conexiones de una sesión (al salir) o de una persona (baja, desactivación, cambio de clave). */
  function desconectarToken(token) { wss.clients.forEach((ws) => { if (ws.token === token) ws.close(4001, 'Sesión cerrada'); }); }
  function desconectarUsuario(userId) { wss.clients.forEach((ws) => { if (ws.usuarioId === userId) ws.close(4001, 'Sesión cerrada'); }); }
  /** Avisar cuando cambia la lista de usuarios (alta, nombre, área, rol, baja). */
  function usuariosCambiaron() {
    refrescarCanales();
    sacarBrokersDeGrupos();
    clientes.forEach((set, id) => {
      const u = usuario(id);
      if (!u) return;
      const s = JSON.stringify({ t: 'usuarios', usuarios: listaUsuarios(u) });
      set.forEach((ws) => { if (ws.readyState === 1) ws.send(s); });
    });
  }

  /* ---------- Grupos (solo el Administrador Principal) ---------- */
  /** Los avisos del sistema («X creó el grupo», «X agregó a…») no cuentan como «sin leer» para quien estaba al día. */
  function avisoSistema(conv, user, texto) {
    const antes = conv.seq || 0;
    const m = agregarMensaje(conv, { autor: user.id, tipo: 'sistema', texto });
    conv.miembros.forEach((x) => { if (leidoPor(x.userId, conv.id) >= antes) marcarLeido(x.userId, conv, m.seq); });
    return m;
  }
  /** Avisa que alguien dejó de ver un grupo. A quien hoy es broker no se le dice ni el nombre del grupo ni el motivo (aislamiento). */
  function avisarSalida(userId, conv, motivo) {
    aUsuario(userId, esBrokerId(userId) || !motivo ? { t: 'conversacion-eliminada', id: conv.id } : { t: 'conversacion-eliminada', id: conv.id, motivo });
  }
  /**
   * Quien pasó a ser broker sale de los grupos internos (un broker nunca integra un grupo).
   * El resto del grupo lo ve con un aviso; al broker no le llega nada del grupo.
   */
  function sacarBrokersDeGrupos() {
    convs.forEach((c) => {
      if (c.tipo !== 'grupo') return;
      const fuera = c.miembros.filter((m) => esBrokerId(m.userId));
      if (!fuera.length) return;
      c.miembros = c.miembros.filter((m) => !esBrokerId(m.userId));
      fuera.forEach((m) => {
        avisarSalida(m.userId, c);
        avisoSistema(c, { id: m.userId }, `${nombreDe(m.userId)} ya no integra el grupo.`); // también guarda los integrantes nuevos
      });
      aMiembros(c, (id) => ({ t: 'conversacion', conv: resumen(c, id) }));
    });
  }
  function aplicarGrupo(user, datos, existente) {
    const validos = new Set(activos().filter((u) => !nucleo.esBroker(u.rol)).map((u) => u.id)); // los brokers nunca integran grupos
    const g = nucleo.validarGrupo(datos, {
      usuariosValidos: validos,
      nombresUsados: Array.from(convs.values()).filter((c) => c.tipo === 'grupo' && (!existente || c.id !== existente.id)).map((c) => c.nombre)
    });
    if (!existente) {
      const conv = Object.assign({ id: uid('grp'), tipo: 'grupo', seq: 0, creadoEn: new Date().toISOString(), creadoPor: user.id }, g);
      convs.set(conv.id, conv);
      avisoSistema(conv, user, `${nombreDe(user.id)} creó el grupo «${conv.nombre}»`);
      aMiembros(conv, (id) => ({ t: 'conversacion', conv: resumen(conv, id) }));
      o.registrar(user, 'chat · alta de grupo', { registro: `${conv.nombre} · ${conv.miembros.length} integrantes` });
      return conv;
    }
    const antes = new Map(existente.miembros.map((m) => [m.userId, m]));
    const ahora = new Map(g.miembros.map((m) => [m.userId, m]));
    const agregados = g.miembros.filter((m) => !antes.has(m.userId));
    const quitados = existente.miembros.filter((m) => !ahora.has(m.userId));
    const renombrado = existente.nombre !== g.nombre;
    Object.assign(existente, g, { actualizadoPor: user.id });
    const avisos = [];
    if (renombrado) avisos.push(`${nombreDe(user.id)} cambió el nombre del grupo a «${g.nombre}»`);
    if (agregados.length) avisos.push(`${nombreDe(user.id)} agregó a ${agregados.map((m) => nombreDe(m.userId)).join(', ')}`);
    if (quitados.length) avisos.push(`${nombreDe(user.id)} quitó a ${quitados.map((m) => nombreDe(m.userId)).join(', ')}`);
    avisos.forEach((texto) => avisoSistema(existente, user, texto));
    guardarConvs();
    quitados.forEach((m) => avisarSalida(m.userId, existente, 'Ya no sos integrante de este grupo.'));
    aMiembros(existente, (id) => ({ t: 'conversacion', conv: resumen(existente, id) }));
    o.registrar(user, 'chat · modificación de grupo', { registro: `${existente.nombre}${agregados.length ? ` · +${agregados.length}` : ''}${quitados.length ? ` · −${quitados.length}` : ''}` });
    return existente;
  }
  function eliminarGrupo(user, conv) {
    convs.delete(conv.id);
    guardarConvs();
    const marca = new Date().toISOString().replace(/[:.]/g, '-');
    try { if (fs.existsSync(archivoMensajes(conv.id))) fs.renameSync(archivoMensajes(conv.id), path.join(BORRADOS, `${safeId(conv.id)}-${marca}.jsonl`)); } catch (e) { console.error('[chat] mover historial:', e.message); }
    writeJsonAtomic(path.join(BORRADOS, `${safeId(conv.id)}-${marca}.json`), Object.assign({}, conv, { eliminadoPor: user.id, eliminadoEn: new Date().toISOString() }));
    cache.delete(conv.id);
    Object.keys(lecturas).forEach((u) => { if (lecturas[u][conv.id] != null) delete lecturas[u][conv.id]; });
    guardarLecturas();
    conv.miembros.forEach((m) => avisarSalida(m.userId, conv, `Dirección eliminó el grupo «${conv.nombre}».`));
    o.registrar(user, 'chat · baja de grupo', { registro: conv.nombre });
  }

  /* ---------- Adjuntos ---------- */
  const adjuntoPublico = (a) => ({ id: a.id, nombre: a.nombre, mime: a.mime, clase: a.clase, tamano: a.tamano, duracion: a.duracion || null });
  async function subirAdjunto(req, url, user) {
    if (o.limitado(`chat-archivo:${user.id}`, 80, 60 * 60000)) throw err(429, 'Enviaste muchos archivos seguidos. Probá en un rato.');
    const buf = await readBody(req, MAX_ARCHIVO);
    if (!buf.length) throw err(400, 'El archivo está vacío.');
    const nombre = nucleo.nombreArchivo(url.searchParams.get('nombre'));
    const tipo = nucleo.detectarTipo(new Uint8Array(buf.buffer, buf.byteOffset, Math.min(buf.length, 8192)), req.headers['content-type'], nombre);
    if (!tipo) throw err(415, 'Ese tipo de archivo no se puede enviar por el chat. Se aceptan PDF, planillas (Excel, CSV), documentos de texto, imágenes JPG o PNG y notas de voz.');
    const duracion = tipo.clase === 'audio' ? Math.min(nucleo.LIMITES.audioSeg + 5, Math.max(0, Math.round(Number(url.searchParams.get('duracion')) || 0))) : null;
    const a = {
      id: uid('adj'), nombre, mime: tipo.mime, clase: tipo.clase, tamano: buf.length, duracion,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'), subidoPor: user.id, subidoEn: new Date().toISOString(), conv: null
    };
    fs.writeFileSync(path.join(FILES, a.id), buf);
    adjuntos.set(a.id, a);
    guardarAdjuntos();
    return adjuntoPublico(a);
  }
  function servirAdjunto(req, res, url, user, id) {
    const a = adjuntos.get(id);
    const conv = a && a.conv ? convs.get(a.conv) : null;
    if (!a || a.eliminado || !accesible(conv, user.id)) return fail(res, 404, 'Archivo no encontrado.');
    const file = path.join(FILES, safeId(a.id));
    let st;
    try { st = fs.statSync(file); } catch (e) { return fail(res, 404, 'Archivo no encontrado.'); }
    const enLinea = !url.searchParams.get('descargar') && (a.clase === 'imagen' || a.clase === 'audio' || a.mime === 'application/pdf');
    const cab = Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': a.mime,
      'Content-Disposition': `${enLinea ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
      'Cache-Control': 'private, max-age=86400, immutable',
      'Accept-Ranges': 'bytes'
    });
    // Un archivo subido nunca puede ejecutar código en el sistema (el visor de PDF necesita quedar afuera del sandbox)
    if (a.mime !== 'application/pdf') cab['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";
    // Rangos de bytes: Safari los exige para reproducir audio
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (rango && (rango[1] || rango[2])) {
      let ini = rango[1] ? Number(rango[1]) : Math.max(0, st.size - Number(rango[2]));
      let fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), st.size - 1) : st.size - 1;
      if (ini >= st.size || ini > fin) { res.writeHead(416, Object.assign(cab, { 'Content-Range': `bytes */${st.size}` })); return res.end(); }
      res.writeHead(206, Object.assign(cab, { 'Content-Range': `bytes ${ini}-${fin}/${st.size}`, 'Content-Length': fin - ini + 1 }));
      return fs.createReadStream(file, { start: ini, end: fin }).pipe(res);
    }
    res.writeHead(200, Object.assign(cab, { 'Content-Length': st.size }));
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file).pipe(res);
  }

  /* ---------- Rutas REST (/api/chat/…) ---------- */
  async function api(req, res, url, ruta, user) {
    const esAdmin = nucleo.puedeGestionarGrupos(user.rol);

    const mHist = ruta.match(/^conversaciones\/([a-zA-Z0-9_-]+)\/mensajes$/);
    if (mHist && req.method === 'GET') {
      const conv = convs.get(mHist[1]);
      if (!accesible(conv, user.id)) return fail(res, 404, 'Conversación no encontrada.');
      const lista = leerHistorial(conv.id);
      const antes = Number(url.searchParams.get('antes')) || Infinity;
      const limite = Math.min(200, Math.max(1, Number(url.searchParams.get('limite')) || nucleo.LIMITES.porPagina));
      let fin = lista.length;
      while (fin > 0 && lista[fin - 1].seq >= antes) fin -= 1;
      const ini = Math.max(0, fin - limite);
      return json(res, 200, { mensajes: lista.slice(ini, fin).map((x) => vistaMensaje(x, user.id)), completo: ini === 0, conv: resumen(conv, user.id) });
    }

    if (ruta === 'archivos' && req.method === 'POST') return json(res, 201, { adjunto: await subirAdjunto(req, url, user) });
    const mArch = ruta.match(/^archivos\/([a-zA-Z0-9_-]+)$/);
    if (mArch && (req.method === 'GET' || req.method === 'HEAD')) return servirAdjunto(req, res, url, user, mArch[1]);

    if (ruta === 'grupos' && req.method === 'GET') {
      if (!esAdmin) return fail(res, 403, 'Solo el Administrador Principal administra los grupos.');
      const grupos = Array.from(convs.values()).filter((c) => c.tipo === 'grupo').map((c) => ({ id: c.id, nombre: c.nombre, descripcion: c.descripcion, color: c.color, icono: c.icono, miembros: c.miembros, creadoEn: c.creadoEn, actualizadoEn: c.actualizadoEn, mensajes: c.seq || 0 }));
      return json(res, 200, { grupos });
    }
    if (ruta === 'grupos' && req.method === 'POST') {
      if (!esAdmin) return fail(res, 403, 'Solo el Administrador Principal puede crear grupos.');
      const b = await readJsonBody(req);
      try { return json(res, 201, { grupo: resumen(aplicarGrupo(user, b, null), user.id) }); } catch (e) { return fail(res, 400, e.message); }
    }
    const mGrupo = ruta.match(/^grupos\/([a-zA-Z0-9_-]+)$/);
    if (mGrupo && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!esAdmin) return fail(res, 403, `Solo el Administrador Principal puede ${req.method === 'PUT' ? 'editar' : 'eliminar'} grupos.`);
      const conv = convs.get(mGrupo[1]);
      if (!conv || conv.tipo !== 'grupo') return fail(res, 404, 'Grupo no encontrado.');
      if (req.method === 'DELETE') { eliminarGrupo(user, conv); return json(res, 200, { ok: true }); }
      const b = await readJsonBody(req);
      try { return json(res, 200, { grupo: resumen(aplicarGrupo(user, b, conv), user.id) }); } catch (e) { return fail(res, 400, e.message); }
    }
    return fail(res, 404, 'Ruta no encontrada.');
  }

  function cerrar() {
    [latido, reloj, limpieza].forEach(clearInterval);
    Object.values(diferidos).forEach((t) => t && clearTimeout(t));
    try { writeJsonAtomic(F.lecturas, lecturas); writeJsonAtomic(F.prefs, prefs); } catch (e) { /* nada */ }
    wss.clients.forEach((ws) => ws.terminate());
  }

  refrescarCanales();
  sacarBrokersDeGrupos(); // por si un rol cambió con el servidor apagado
  return { upgrade, api, desconectarToken, desconectarUsuario, usuariosCambiaron, avisoFicha, cerrar, _estado: { presencia, clientes, convs } };
}

module.exports = { crearChat };
