/* ==========================================================================
   Sistema de Gestión en Salud · Chat interno (reglas compartidas)
   ---------------------------------------------------------------------------
   Lo usan el servidor (server/chat.js), el widget del navegador (js/chat.js)
   y la demostración, para que las reglas sean exactamente las mismas:
   · Presencia: 🟢 activo · 🟡 no molestar (solo si la persona lo elige) ·
     🔴 inactivo (sin actividad) / desconectado.
   · Permisos: crear y editar grupos es exclusivo del Administrador
     Principal (rol «admin», Dirección). Ningún grupo se elimina, para
     nadie: el historial queda completo. En un grupo, cada integrante es
     «miembro» (lee y escribe) o «lector» (solo lee).
   · Brokers: aislamiento total. Cada broker tiene un único canal privado
     con el equipo Comercial y no ve a nadie más.
   · Validación de mensajes, grupos y archivos (tipo real por su firma, no
     por la extensión).
   Sirve en el navegador (SALUD.chatNucleo) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.chatNucleo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Límites ---------- */
  const LIMITES = {
    texto: 4000,              // caracteres por mensaje
    archivoMB: 15,            // tamaño máximo de un adjunto
    audioSeg: 300,            // duración máxima de una nota de voz (5 minutos)
    nombreGrupo: 40,
    descripcionGrupo: 160,
    porPagina: 50             // mensajes por página del historial
  };
  const TIEMPOS = {
    inactivoMin: 10,          // sin actividad → 🔴 Inactivo (aunque tenga el sistema abierto)
    graciaSeg: 8              // recargar la página no cuenta como desconexión
  };

  /* ---------- Presencia ----------
     Cada color tiene un solo significado: 🟢 Activo, 🟡 No molestar (solo
     cuando la persona lo elige) y 🔴 Inactivo (sin actividad, o sin ninguna
     pestaña abierta: «Desconectado»). La inactividad nunca se ve amarilla. */
  const PRESENCIA = {
    activo: { color: 'verde', etiqueta: 'Activo', orden: 0 },
    ocupado: { color: 'amarillo', etiqueta: 'No molestar', orden: 1 },
    inactivo: { color: 'rojo', etiqueta: 'Inactivo', orden: 2 },
    desconectado: { color: 'rojo', etiqueta: 'Desconectado', orden: 3 }
  };

  /**
   * Estado de presencia de una persona.
   * @param {{conectado:boolean, manual:'auto'|'ocupado', ultimaActividad:number, ahora:number, inactivoMs?:number}} p
   */
  function calcularPresencia(p) {
    if (!p || !p.conectado) return 'desconectado';
    if (p.manual === 'ocupado') return 'ocupado'; // «No molestar» manda mientras esté conectado
    const inactivoMs = p.inactivoMs || TIEMPOS.inactivoMin * 60000;
    const quieto = Math.max(0, (p.ahora || Date.now()) - (p.ultimaActividad || 0));
    return quieto >= inactivoMs ? 'inactivo' : 'activo';
  }
  const colorDe = (estado) => (PRESENCIA[estado] || PRESENCIA.desconectado).color;
  const etiquetaDe = (estado) => (PRESENCIA[estado] || PRESENCIA.desconectado).etiqueta;
  const ordenDe = (estado) => (PRESENCIA[estado] || PRESENCIA.desconectado).orden;

  /* ---------- Conversaciones y permisos ---------- */
  const esAdministrador = (rol) => rol === 'admin';
  const puedeGestionarGrupos = esAdministrador;
  /** Identificador estable del chat entre dos personas (el mismo para las dos). */
  const idDirecto = (a, b) => `dm_${[String(a), String(b)].sort().join('_')}`;
  const miembroDe = (conv, userId) => (conv && Array.isArray(conv.miembros) ? conv.miembros.find((m) => m.userId === userId) : null) || null;
  const esMiembro = (conv, userId) => !!miembroDe(conv, userId);
  /** ¿Puede escribir en la conversación? En un grupo, los «lectores» solo leen. */
  function puedeEscribir(conv, user) {
    const m = miembroDe(conv, user && user.id);
    if (!m) return false;
    if (conv.tipo !== 'grupo') return true;
    return m.rol !== 'lector' || esAdministrador(user.rol);
  }
  /** Mensajes sin leer: los posteriores a lo último que leyó, sin contar los propios (ya marcados como leídos al enviarlos). */
  const noLeidos = (conv, leido) => Math.max(0, Number(conv && conv.seq || 0) - Number(leido || 0));
  const otroDe = (conv, userId) => {
    const m = conv && conv.tipo === 'directo' ? conv.miembros.find((x) => x.userId !== userId) : null;
    return m ? m.userId : null;
  };

  /* ---------- Brokers: un único canal privado con el equipo Comercial ----------
     El broker no ve empleados, grupos ni otros brokers. Al abrir la burbuja
     tiene un solo chat, con «Equipo Comercial» (quien le responda aparece con
     ese nombre). Del lado interno, Comercial y el Administrador Principal ven
     un chat separado por cada broker. El bot de Fichas escribe en ese canal. */
  const ROLES_EQUIPO = ['comercial', 'admin'];
  const esBroker = (rol) => rol === 'broker';
  const esEquipoComercial = (rol) => ROLES_EQUIPO.includes(rol);
  const idCanalBroker = (brokerId) => `brk_${String(brokerId).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const EQUIPO = { id: 'equipo-comercial', nombre: 'Equipo Comercial', usuario: 'comercial', rol: 'comercial', rolNombre: 'Comercial', area: 'Comercial', activo: true };
  const BOT = { id: 'bot-fichas', nombre: 'Avisos de Fichas', usuario: 'avisos', rol: 'bot', rolNombre: 'Aviso automático', area: '', activo: true };
  /** Integrantes del canal: el broker y el equipo Comercial activo (se recalcula cuando cambian los usuarios). */
  function miembrosCanalBroker(brokerId, usuarios) {
    return [{ userId: brokerId, rol: 'broker' }].concat((usuarios || [])
      .filter((u) => u.activo !== false && esEquipoComercial(u.rol) && u.id !== brokerId)
      .map((u) => ({ userId: u.id, rol: 'equipo' })));
  }
  /** Presencia del equipo que ve el broker: la mejor entre sus integrantes. */
  function presenciaEquipo(estados) {
    let mejor = 'desconectado';
    (estados || []).forEach((e) => { if (ordenDe(e) < ordenDe(mejor)) mejor = e; });
    return mejor;
  }
  /** Autor que ve el broker: él mismo, el bot o «Equipo Comercial» (nunca el nombre del empleado). */
  const autorParaBroker = (autor, brokerId) => (autor === brokerId || autor === BOT.id ? autor : EQUIPO.id);
  /** ¿Pueden hablar estas dos personas por chat individual? Nadie le escribe por privado a un broker ni un broker a nadie. */
  const puedenChatear = (a, b) => !!a && !!b && a.id !== b.id && !esBroker(a.rol) && !esBroker(b.rol);

  /* ---------- Grupos ---------- */
  const COLORES_GRUPO = ['turquesa', 'violeta', 'rosa', 'ambar', 'azul', 'verde', 'naranja', 'gris'];
  const ICONOS_GRUPO = {
    grupo: 'Grupo', credencial: 'Credenciales', autorizacion: 'Autorizaciones', recepcion: 'Recepción',
    auditoria: 'Auditoría', facturacion: 'Facturación', direccion: 'Dirección', guardia: 'Guardia'
  };
  const GRUPOS_SUGERIDOS = [
    { nombre: 'Credenciales', icono: 'credencial', color: 'turquesa', descripcion: 'Altas, bajas y reimpresión de credenciales.' },
    { nombre: 'Autorizaciones', icono: 'autorizacion', color: 'violeta', descripcion: 'Órdenes, prácticas e internaciones para autorizar.' },
    { nombre: 'Recepción', icono: 'recepcion', color: 'ambar', descripcion: 'Atención al público, turnos y mesa de entradas.' },
    { nombre: 'Auditoría', icono: 'auditoria', color: 'rosa', descripcion: 'Auditoría médica, de terreno y compartida.' },
    { nombre: 'Facturación', icono: 'facturacion', color: 'azul', descripcion: 'Liquidación de prestadores y cobranzas.' }
  ];
  const limpiarLinea = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

  /**
   * Valida y normaliza un grupo. Lanza un Error con un mensaje para mostrar.
   * @param {object} g datos enviados
   * @param {{usuariosValidos:Set<string>, nombresUsados?:string[]}} ctx
   */
  function validarGrupo(g, ctx) {
    const nombre = limpiarLinea(g && g.nombre, LIMITES.nombreGrupo);
    if (nombre.length < 2) throw new Error('Poné un nombre para el grupo.');
    const clave = nombre.toLowerCase();
    if ((ctx.nombresUsados || []).some((n) => String(n).toLowerCase() === clave)) throw new Error(`Ya existe un grupo llamado «${nombre}».`);
    const vistos = new Set();
    const miembros = (Array.isArray(g.miembros) ? g.miembros : []).map((m) => ({ userId: String(m && m.userId || ''), rol: m && m.rol === 'lector' ? 'lector' : 'miembro' }))
      .filter((m) => ctx.usuariosValidos.has(m.userId) && !vistos.has(m.userId) && vistos.add(m.userId));
    if (!miembros.length) throw new Error('Elegí al menos un integrante.');
    return {
      nombre,
      descripcion: limpiarLinea(g.descripcion, LIMITES.descripcionGrupo),
      color: COLORES_GRUPO.includes(g.color) ? g.color : 'turquesa',
      icono: g.icono in ICONOS_GRUPO ? g.icono : 'grupo',
      miembros
    };
  }

  /* ---------- Mensajes ---------- */
  /** Texto del mensaje: sin caracteres de control (salvo salto de línea y tabulación), recortado al máximo. */
  const limpiarTexto = (t) => String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, LIMITES.texto);
  const duracionTexto = (seg) => { const s = Math.max(0, Math.round(Number(seg) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const tamanoTexto = (b) => { const n = Number(b) || 0; return n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; };
  /** Resumen de una línea para la lista de chats. */
  function vistaPrevia(m) {
    if (!m) return '';
    if (m.eliminado) return 'Mensaje eliminado';
    if (m.tipo === 'sistema') return m.texto || '';
    if (m.tipo === 'bot' && m.ficha) return `${m.ficha.afiliado || 'Ficha'} · ${(m.ficha.estado && m.ficha.estado.etiqueta) || 'cambió de estado'}`;
    const t = String(m.texto || '').replace(/\s+/g, ' ').trim();
    if (m.tipo === 'audio') return `Nota de voz${m.adjunto && m.adjunto.duracion ? ` (${duracionTexto(m.adjunto.duracion)})` : ''}`;
    if (m.tipo === 'imagen') return t ? `Foto · ${t}` : 'Foto';
    if (m.tipo === 'archivo') return t || (m.adjunto ? m.adjunto.nombre : 'Archivo');
    return t;
  }
  const resumenUltimo = (m) => (m ? { seq: m.seq, autor: m.autor, tipo: m.tipo, texto: vistaPrevia(m).slice(0, 120), fecha: m.fecha } : null);

  /* ---------- Archivos: tipo real por su firma ---------- */
  const asc = (b, i, j) => { let s = ''; for (let k = i; k < j && k < b.length; k++) s += String.fromCharCode(b[k]); return s; };
  const ZIP = (b) => b[0] === 0x50 && b[1] === 0x4b;
  const OLE = (b) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  const TEXTO = (b) => { for (let i = 0; i < Math.min(b.length, 4096); i++) if (b[i] === 0) return false; return true; };
  const TIPOS = [
    { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], clase: 'imagen', firma: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { mime: 'image/png', ext: ['png'], clase: 'imagen', firma: (b) => b[0] === 0x89 && asc(b, 1, 4) === 'PNG' },
    { mime: 'image/webp', ext: ['webp'], clase: 'imagen', firma: (b) => asc(b, 0, 4) === 'RIFF' && asc(b, 8, 12) === 'WEBP' },
    { mime: 'image/gif', ext: ['gif'], clase: 'imagen', firma: (b) => asc(b, 0, 4) === 'GIF8' },
    { mime: 'application/pdf', ext: ['pdf'], clase: 'archivo', firma: (b) => asc(b, 0, 5) === '%PDF-' },
    { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'], clase: 'archivo', firma: ZIP },
    { mime: 'application/vnd.ms-excel', ext: ['xls'], clase: 'archivo', firma: OLE },
    { mime: 'application/vnd.oasis.opendocument.spreadsheet', ext: ['ods'], clase: 'archivo', firma: ZIP },
    { mime: 'text/csv', ext: ['csv'], clase: 'archivo', firma: TEXTO },
    { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'], clase: 'archivo', firma: ZIP },
    { mime: 'application/msword', ext: ['doc'], clase: 'archivo', firma: OLE },
    { mime: 'application/vnd.oasis.opendocument.text', ext: ['odt'], clase: 'archivo', firma: ZIP },
    { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: ['pptx'], clase: 'archivo', firma: ZIP },
    { mime: 'text/plain', ext: ['txt'], clase: 'archivo', firma: TEXTO },
    { mime: 'audio/webm', ext: ['webm', 'weba'], clase: 'audio', firma: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
    { mime: 'audio/ogg', ext: ['ogg', 'oga', 'opus'], clase: 'audio', firma: (b) => asc(b, 0, 4) === 'OggS' },
    { mime: 'audio/mp4', ext: ['m4a', 'mp4', 'aac'], clase: 'audio', firma: (b) => asc(b, 4, 8) === 'ftyp' },
    { mime: 'audio/mpeg', ext: ['mp3'], clase: 'audio', firma: (b) => asc(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
    { mime: 'audio/wav', ext: ['wav'], clase: 'audio', firma: (b) => asc(b, 0, 4) === 'RIFF' && asc(b, 8, 12) === 'WAVE' }
  ];
  const ALIAS = {
    'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/aac': 'audio/mp4',
    'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/mp3': 'audio/mpeg', 'video/webm': 'audio/webm', 'video/mp4': 'audio/mp4',
    'application/csv': 'text/csv', 'text/comma-separated-values': 'text/csv', 'application/x-pdf': 'application/pdf'
  };
  const ACEPTA = TIPOS.map((t) => t.ext.map((e) => `.${e}`).join(',')).join(',') + ',' + TIPOS.map((t) => t.mime).join(',');
  /**
   * Tipo real del archivo. Devuelve { mime, clase, ext } o null si no se acepta.
   * Se mira primero el tipo declarado y la extensión, y siempre se confirma con la firma del contenido.
   * @param {Uint8Array} bytes primeros bytes (o el archivo completo)
   */
  function detectarTipo(bytes, mimeDeclarado, nombre) {
    const b = bytes || new Uint8Array(0);
    if (!b.length) return null;
    let mime = String(mimeDeclarado || '').split(';')[0].trim().toLowerCase();
    mime = ALIAS[mime] || mime;
    const ext = (String(nombre || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';
    const candidatos = [TIPOS.find((t) => t.mime === mime), TIPOS.find((t) => t.ext.includes(ext))].filter(Boolean);
    const t = candidatos.find((c) => c.firma(b));
    return t ? { mime: t.mime, clase: t.clase, ext: t.ext[0] } : null;
  }
  /** Nombre de archivo seguro para mostrar y descargar. */
  const nombreArchivo = (n) => String(n || 'archivo').replace(/[\\/\u0000-\u001f\u007f"<>|:*?]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 140) || 'archivo';

  return {
    LIMITES, TIEMPOS, PRESENCIA, calcularPresencia, colorDe, etiquetaDe, ordenDe,
    esAdministrador, puedeGestionarGrupos, idDirecto, miembroDe, esMiembro, puedeEscribir, noLeidos, otroDe,
    ROLES_EQUIPO, esBroker, esEquipoComercial, idCanalBroker, EQUIPO, BOT, miembrosCanalBroker, presenciaEquipo, autorParaBroker, puedenChatear,
    COLORES_GRUPO, ICONOS_GRUPO, GRUPOS_SUGERIDOS, validarGrupo,
    limpiarTexto, duracionTexto, tamanoTexto, vistaPrevia, resumenUltimo,
    TIPOS, ACEPTA, detectarTipo, nombreArchivo
  };
});
