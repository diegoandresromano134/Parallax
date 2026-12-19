/* ==========================================================================
   Sistema de Gestión en Salud · Chat interno (widget flotante)
   ---------------------------------------------------------------------------
   · Burbuja flotante tipo WhatsApp, abajo a la derecha. Se arrastra a
     cualquier lugar de la pantalla (mouse, dedo o flechas del teclado) y
     recuerda la posición de cada usuario. Un clic abre el panel.
   · Panel con «Personas» (todos los usuarios del sistema) y «Grupos de
     trabajo», con el puntito de estado en tiempo real:
       🟢 Activo · 🟡 No molestar · 🔴 Inactivo / Desconectado
   · Mensajes de texto, archivos (PDF, planillas, documentos), imágenes y
     notas de voz grabadas con el micrófono.
   · Con el servidor: WebSocket propio (/api/chat/ws). En la demostración:
     todo queda en este navegador y las pestañas abiertas se hablan entre sí.
   · Los grupos los crea, edita y elimina solo el Administrador Principal.
   · Brokers (aislamiento total): el broker abre la burbuja y ve un único
     chat, con «Equipo Comercial»; no ve empleados, grupos ni otros brokers.
     Comercial y el Administrador Principal tienen la pestaña «Brokers», con
     un chat separado por broker. Ahí llegan también los avisos automáticos
     de cada cambio de estado de una Ficha (con color y acceso a la Ficha).
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { util, ui, icon, datos } = SALUD;
  const N = SALUD.chatNucleo;
  const doc = root.document;
  const esc = util.esc;
  const ls = {
    get(k) { try { return JSON.parse(root.localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { root.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin espacio o bloqueado */ } }
  };

  /* ---------- Apariencia ---------- */
  const COLORES = { turquesa: '#3ee6c4', violeta: '#8d9bff', rosa: '#f0718a', ambar: '#f2c063', azul: '#5aa9ff', verde: '#5ee08a', naranja: '#ff9f5a', gris: '#9aa8aa' };
  const ICONOS = { grupo: 'users', credencial: 'id-card', autorizacion: 'check-circle', recepcion: 'desk', auditoria: 'stethoscope', facturacion: 'receipt', direccion: 'shield', guardia: 'siren' };
  const PALETA = Object.values(COLORES);
  const colorPersona = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETA[h % PALETA.length]; };
  const iniciales = (n) => String(n || '?').replace(/\(.*?\)/g, '').replace(/^(dr|dra|lic)\.?\s+/i, '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const p2 = (n) => String(n).padStart(2, '0');
  const diaClave = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const hora = (iso) => { const d = new Date(iso); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  function diasAtras(iso) {
    const d = new Date(iso); const h = new Date();
    return Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  }
  function fechaCorta(iso) {
    if (!iso) return '';
    const n = diasAtras(iso); const d = new Date(iso);
    if (n <= 0) return hora(iso);
    if (n === 1) return 'Ayer';
    if (n < 7) return DIAS[d.getDay()].replace(/^./, (c) => c.toUpperCase());
    return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`;
  }
  function diaLargo(iso) {
    const n = diasAtras(iso); const d = new Date(iso);
    if (n <= 0) return 'Hoy';
    if (n === 1) return 'Ayer';
    return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` de ${d.getFullYear()}` : ''}`;
  }
  function hace(iso) {
    if (!iso) return '';
    const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (min < 1) return 'hace instantes';
    if (min < 60) return `hace ${min} min`;
    if (min < 24 * 60) return `hace ${Math.round(min / 60)} h`;
    const dias = Math.round(min / 1440);
    return dias === 1 ? 'ayer' : `hace ${dias} días`;
  }
  /** Texto escapado con los enlaces activos (http/https). */
  const enlazar = (t) => esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

  /* ---------- Estado ---------- */
  const E = {
    t: null, yo: null, admin: false, broker: false, equipo: false, canal: null, conexion: 'conectando',
    config: { inactivoMin: N.TIEMPOS.inactivoMin, archivoMB: N.LIMITES.archivoMB, audioSeg: N.LIMITES.audioSeg, texto: N.LIMITES.texto, porPagina: N.LIMITES.porPagina },
    usuarios: new Map(), convs: new Map(), hist: new Map(), adjuntos: new Map(),
    abierto: false, convId: null, para: null, pestana: 'personas', busqueda: '', info: false,
    escribiendo: new Map(), pendientes: new Map(), borradores: new Map(),
    sonido: true, menu: false, primerHola: true
  };
  let R = {}; // referencias al DOM

  const usuario = (id) => E.usuarios.get(id) || null;
  const nombre = (id) => { const u = usuario(id); return u ? u.nombre : 'Usuario eliminado'; };
  const nombreCorto = (id) => (id === E.yo ? 'Vos' : nombre(id).replace(/\s*\(.*?\)\s*/g, ' ').trim().split(/\s+/).slice(0, /^(dr|dra)\.?$/i.test(nombre(id).split(/\s+/)[0]) ? 2 : 1).join(' '));
  const miEstado = () => { const u = usuario(E.yo); return u ? u.estado : 'desconectado'; };
  const yoUsuario = () => usuario(E.yo) || { id: E.yo, rol: datos.usuario && datos.usuario.rol };
  const totalNoLeidos = (filtro) => Array.from(E.convs.values()).filter((c) => !filtro || filtro(c)).reduce((s, c) => s + (c.noLeidos || 0), 0);
  /** «Área · Rol», sin repetir cuando el área y el rol se llaman igual. */
  const subtituloPersona = (u) => Array.from(new Set([u.area, u.rolNombre].filter(Boolean).map((x) => String(x).trim()))).join(' · ');
  const tituloConv = (c) => (c.tipo === 'grupo' || c.tipo === 'broker' ? c.nombre : nombre(N.otroDe(c, E.yo)));
  /** Con quién se habla en un chat de a dos: la otra persona, el broker (para el equipo) o «Equipo Comercial» (para el broker). */
  const otroEn = (c) => (!c ? null : c.tipo === 'broker' ? (E.broker ? N.EQUIPO.id : c.brokerId) : c.tipo === 'directo' ? N.otroDe(c, E.yo) : null);
  /** ¿Es una persona del directorio interno? (no brokers, no el bot ni el equipo). */
  const esPersona = (u) => !u.broker && !u.bot && !u.equipo;

  /* ====================================================================
     Transporte con el servidor (WebSocket + REST)
     ==================================================================== */
  function transporteServidor() {
    let ws = null; let intentos = 0; let espera = null; let cerrado = false; let h = null;
    const latidoApp = setInterval(() => enviar({ t: 'ping' }), 25000); // mantiene viva la conexión a través de proxies
    function abrir() {
      if (cerrado) return;
      const url = `${root.location.protocol === 'https:' ? 'wss' : 'ws'}://${root.location.host}/api/chat/ws`;
      try { ws = new root.WebSocket(url); } catch (e) { programar(); return; }
      ws.onopen = () => { intentos = 0; h.estado('conectado'); };
      ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } h.evento(m); };
      ws.onclose = (e) => {
        ws = null;
        if (cerrado) return;
        if (e.code === 4001) { h.estado('sesion'); return; } // la sesión terminó: no reintentar
        h.estado('desconectado');
        programar();
      };
      ws.onerror = () => {};
    }
    function programar() {
      clearTimeout(espera);
      const ms = Math.min(30000, 1000 * 2 ** Math.min(intentos, 5)) + Math.random() * 800;
      intentos += 1;
      espera = setTimeout(abrir, ms);
    }
    function enviar(m) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; }
    return {
      conectar(handlers) { h = handlers; abrir(); },
      enviar,
      reconectar() { if (!ws && !cerrado) { clearTimeout(espera); intentos = 0; abrir(); } },
      async historial(convId, antes) {
        return datos.api(`/api/chat/conversaciones/${encodeURIComponent(convId)}/mensajes?limite=${E.config.porPagina}${antes ? `&antes=${antes}` : ''}`);
      },
      async subir(file, { duracion } = {}) {
        const q = `nombre=${encodeURIComponent(file.name || 'archivo')}${duracion ? `&duracion=${Math.round(duracion)}` : ''}`;
        const r = await datos.api(`/api/chat/archivos?${q}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
        return r.adjunto;
      },
      urlSync: (id) => `/api/chat/archivos/${encodeURIComponent(id)}`,
      async url(id) { return `/api/chat/archivos/${encodeURIComponent(id)}`; },
      grupos: {
        listar: () => datos.api('/api/chat/grupos').then((r) => r.grupos),
        guardar: (id, g) => datos.api(id ? `/api/chat/grupos/${encodeURIComponent(id)}` : '/api/chat/grupos', { method: id ? 'PUT' : 'POST', json: g }),
        eliminar: (id) => datos.api(`/api/chat/grupos/${encodeURIComponent(id)}`, { method: 'DELETE' })
      },
      cerrar() { cerrado = true; clearTimeout(espera); clearInterval(latidoApp); if (ws) ws.close(1000); }
    };
  }

  /* ====================================================================
     Transporte de la demostración: un «servidor» dentro del navegador.
     Las pestañas abiertas se comunican por BroadcastChannel.
     ==================================================================== */
  function transporteDemo() {
    const KEY = 'gestion-salud.chat.v2';
    const yo = datos.usuario;
    const AREA = { admin: 'Dirección', contable: 'Administración contable', rrhh: 'Recursos humanos', comercial: 'Comercial', prestaciones: 'Prestaciones médicas', medico: 'Dirección médica', legales: 'Legales', telemedico: 'Guardia virtual', broker: 'Ventas · brokers', auditor: 'Auditoría comercial', consulta: 'Mesa de ayuda' };
    const ROLES = (SALUD.modelo && SALUD.modelo.ROLES) || {};
    const FICT = [
      { id: 'demo-emp-lucia', nombre: 'Lucía Fernández', rol: 'prestaciones', area: 'Credenciales', estado: 'activo', min: 1 },
      { id: 'demo-emp-martin', nombre: 'Martín Gómez', rol: 'prestaciones', area: 'Autorizaciones', estado: 'activo', min: 2 },
      { id: 'demo-emp-carla', nombre: 'Carla Méndez', rol: 'prestaciones', area: 'Autorizaciones', estado: 'activo', min: 4 },
      { id: 'demo-emp-sofia', nombre: 'Sofía Herrera', rol: 'consulta', area: 'Recepción', estado: 'ocupado', min: 3 },
      { id: 'demo-emp-ines', nombre: 'Inés Castro', rol: 'comercial', area: 'Comercial · Brokers', estado: 'activo', min: 2 },
      { id: 'demo-emp-pablo', nombre: 'Dr. Pablo Ruiz', rol: 'prestaciones', area: 'Auditoría médica', estado: 'inactivo', min: 16 },
      { id: 'demo-emp-jorge', nombre: 'Jorge Ibáñez', rol: 'prestaciones', area: 'Auditoría médica', estado: 'activo', min: 6 },
      { id: 'demo-emp-nicolas', nombre: 'Nicolás Paz', rol: 'consulta', area: 'Recepción', estado: 'inactivo', min: 85 },
      { id: 'demo-emp-valeria', nombre: 'Valeria Sosa', rol: 'prestaciones', area: 'Credenciales', estado: 'desconectado', min: 190 },
      // Brokers ficticios (los mismos de las Fichas de la demostración)
      { id: 'brk-lucas', nombre: 'Lucas Benítez', rol: 'broker', area: 'Broker', estado: 'activo', min: 3 },
      { id: 'brk-valeria', nombre: 'Valeria Ortiz', rol: 'broker', area: 'Broker', estado: 'desconectado', min: 300 }
    ];
    // Aislamiento de brokers: el broker solo ve su canal con el equipo Comercial
    const esBrokerYo = N.esBroker(yo.rol);
    const esEquipoYo = N.esEquipoComercial(yo.rol);
    const esFict = (id) => FICT.some((f) => f.id === id);
    const rolesDemo = Object.keys(datos.DEMO_USUARIOS || {});
    const idRol = (r) => `demo-${r}`;
    const ahora = Date.now();
    const presF = new Map(FICT.map((f) => [f.id, { estado: f.estado, manual: f.estado === 'ocupado' ? 'ocupado' : 'auto', actividad: new Date(ahora - f.min * 60000).toISOString(), vistoEn: f.estado === 'desconectado' ? new Date(ahora - f.min * 60000).toISOString() : null }]));
    const pestanas = new Map(); // presencia de otros roles abiertos en otras pestañas: userId → { estado, manual, actividad, hasta }
    const propio = { manual: 'auto', ultimaActividad: Date.now(), estado: 'activo' };
    let h = null; const timers = [];
    let canal = null;
    try { canal = 'BroadcastChannel' in root ? new root.BroadcastChannel('gestion-salud-chat') : null; } catch (e) { canal = null; }
    const blobs = new Map(); const urls = new Map();

    const iso = (minAtras) => new Date(Date.now() - minAtras * 60000).toISOString();
    const leer = () => ls.get(KEY);
    /** «rev» numera cada guardado: así otra pestaña sabe si ya ve este cambio en localStorage. */
    const guardar = (db) => { db.rev = Math.max(Date.now(), (Number(db.rev) || 0) + 1); ls.set(KEY, db); };
    function nuevoId(p) { return `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; }
    function agregar(db, conv, datosMsg, fecha) {
      conv.seq = (conv.seq || 0) + 1;
      const m = Object.assign({ id: nuevoId('msg'), conv: conv.id, seq: conv.seq, fecha: fecha || new Date().toISOString() }, datosMsg);
      (db.mensajes[conv.id] = db.mensajes[conv.id] || []).push(m);
      conv.ultimo = N.resumenUltimo(m);
      conv.actualizadoEn = m.fecha;
      return m;
    }
    /** Archivos de ejemplo (una foto y un PDF), generados en el navegador y guardados como data URL. */
    function archivosEjemplo() {
      const out = {};
      try {
        const cv = doc.createElement('canvas'); cv.width = 520; cv.height = 320;
        const g = cv.getContext('2d');
        const fondo = g.createLinearGradient(0, 0, 520, 320); fondo.addColorStop(0, '#0f3d36'); fondo.addColorStop(1, '#12a58b');
        g.fillStyle = fondo; g.beginPath(); g.roundRect(10, 10, 500, 300, 22); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.arc(470, 40, 120, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#e9fff9'; g.font = '600 20px sans-serif'; g.fillText('Mi empresa de salud', 40, 62);
        g.font = '500 15px sans-serif'; g.fillStyle = '#bff3e6'; g.fillText('PLAN ORO · CREDENCIAL DE AFILIADO', 40, 92);
        g.fillStyle = '#ffffff'; g.font = '700 30px sans-serif'; g.fillText('GARCÍA, JUAN', 40, 170);
        g.font = '500 18px monospace'; g.fillText('N° 004512/01', 40, 205);
        g.font = '400 15px sans-serif'; g.fillStyle = '#d6fbf2'; g.fillText('DNI 30.123.456 · Vence 12/2027', 40, 240);
        g.fillStyle = '#f2c063'; g.beginPath(); g.roundRect(40, 262, 64, 30, 6); g.fill();
        out.foto = { nombre: 'credencial-garcia-juan.jpg', mime: 'image/jpeg', clase: 'imagen', dataUrl: cv.toDataURL('image/jpeg', 0.86) };
      } catch (e) { /* sin lienzo */ }
      try {
        const lineas = ['ORDEN MEDICA - Ejemplo del simulador', '', 'Afiliada: Perez, Maria   N. 004873/02', 'Plan: Oro', 'Practica: Resonancia magnetica de rodilla derecha', 'Codigo: 18.01.07', 'Caracter: URGENTE', '', 'Dr. Andres Molina - Traumatologia'];
        const texto = `BT /F1 13 Tf 56 770 Td ${lineas.map((l, i) => `${i ? '0 -22 Td ' : ''}(${l.replace(/[()\\]/g, '\\$&')}) Tj`).join(' ')} ET`;
        const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${texto.length} >>\nstream\n${texto}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
        let pdf = '%PDF-1.4\n'; const offs = [];
        objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
        const xref = pdf.length;
        pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
        out.pdf = { nombre: 'orden-resonancia-perez.pdf', mime: 'application/pdf', clase: 'archivo', dataUrl: `data:application/pdf;base64,${root.btoa(pdf)}` };
      } catch (e) { /* sin PDF */ }
      Object.values(out).forEach((a) => { a.tamano = Math.round((a.dataUrl.length - a.dataUrl.indexOf(',') - 1) * 0.75); });
      return out;
    }
    function sembrar() {
      const db = { version: 2, convs: {}, mensajes: {}, lecturas: {}, prefs: {}, adjuntos: {} };
      const ej = archivosEjemplo();
      const adj = (clave, autor) => {
        const a = ej[clave];
        if (!a) return null;
        const id = `adj_demo_${clave}`;
        db.adjuntos[id] = Object.assign({ id, subidoPor: autor, subidoEn: iso(200), duracion: null }, a);
        return { id, nombre: a.nombre, mime: a.mime, clase: a.clase, tamano: a.tamano, duracion: null };
      };
      const todosRoles = rolesDemo.filter((r) => !N.esBroker(r)).map((r) => ({ userId: idRol(r), rol: r === 'consulta' ? 'lector' : 'miembro' })); // los brokers nunca integran grupos
      const grupo = (g, fict, guion) => {
        const conv = Object.assign({ id: `grp_demo_${g.icono}`, tipo: 'grupo', seq: 0, creadoEn: iso(60 * 24 * 20), creadoPor: idRol('admin') }, g, { miembros: todosRoles.concat(fict.map((f) => ({ userId: f, rol: 'miembro' }))) });
        db.convs[conv.id] = conv;
        agregar(db, conv, { autor: idRol('admin'), tipo: 'sistema', texto: `Diego Andrés Romano creó el grupo «${conv.nombre}»` }, iso(60 * 24 * 20));
        guion.forEach(([autor, texto, min, clave]) => {
          const a = clave ? adj(clave, autor) : null;
          if (a) db.adjuntos[a.id].conv = conv.id;
          agregar(db, conv, { autor, tipo: a ? a.clase : 'texto', texto, adjunto: a }, iso(min));
        });
        // Cada rol leyó todo menos los últimos mensajes: así se ven los «sin leer»
        rolesDemo.filter((r) => !N.esBroker(r)).forEach((r) => { (db.lecturas[idRol(r)] = db.lecturas[idRol(r)] || {})[conv.id] = Math.max(1, conv.seq - (guion.length > 2 ? 2 : 1)); });
        fict.forEach((f) => { (db.lecturas[f] = db.lecturas[f] || {})[conv.id] = conv.seq; });
      };
      const S = N.GRUPOS_SUGERIDOS;
      grupo(S[0], ['demo-emp-lucia', 'demo-emp-valeria'], [
        ['demo-emp-lucia', 'Buen día. Hoy salen 14 credenciales nuevas del plan Oro.', 190],
        ['demo-emp-valeria', 'Ya están impresas las de Construcciones del Sur. Las llevo a Recepción.', 150],
        ['demo-emp-valeria', 'Así quedan las nuevas del plan Oro.', 149, 'foto'],
        ['demo-emp-lucia', 'Ojo con el afiliado García, Juan: cambió el DNI en el padrón, hay que reimprimir la credencial.', 22]
      ]);
      grupo(S[1], ['demo-emp-martin', 'demo-emp-carla', 'demo-emp-pablo'], [
        ['demo-emp-martin', 'Entró una orden de resonancia de rodilla con carácter urgente.', 95],
        ['demo-emp-martin', '', 94, 'pdf'],
        ['demo-emp-pablo', 'La vi: corresponde. Autoricen con el código 18.01.07.', 80],
        ['demo-emp-carla', 'Autorizada. Le avisé al afiliado por WhatsApp.', 12]
      ]);
      grupo(S[2], ['demo-emp-sofia', 'demo-emp-nicolas'], [
        ['demo-emp-sofia', 'Hay demora en la mesa de entradas, ¿alguien puede cubrir de 13 a 14?', 70],
        ['demo-emp-nicolas', 'Voy yo.', 64]
      ]);
      // Un canal privado por broker con el equipo Comercial, con los avisos de sus Fichas
      const lista = todos();
      const fichas = ((datos.db || {}).fichas || []).filter((f) => f.broker && f.estado !== 'borrador' && SALUD.ventas);
      const charla = {
        'demo-broker': [['demo-emp-ines', 'Hola, soy Inés, del equipo Comercial. Por este chat te avisamos cada cambio de tus Fichas y te respondemos las dudas.', 60 * 24 * 4], ['demo-broker', '¡Gracias, Inés! Cualquier cosa les escribo por acá.', 60 * 24 * 4 - 12]],
        'brk-lucas': [['brk-lucas', '¿La Ficha de los Acosta necesita la partida de matrimonio o alcanza con el certificado de convivencia?', 50], ['demo-emp-ines', 'Alcanza con el certificado de convivencia. Subilo como «Partidas».', 44]],
        'brk-valeria': [['brk-valeria', 'Mañana cargo dos Fichas de Celsius.', 60 * 26]]
      };
      lista.filter((u) => u.broker).forEach((b) => {
        const conv = { id: N.idCanalBroker(b.id), tipo: 'broker', brokerId: b.id, nombre: b.nombre, miembros: N.miembrosCanalBroker(b.id, lista), seq: 0, creadoEn: iso(60 * 24 * 30) };
        db.convs[conv.id] = conv;
        const eventos = (charla[b.id] || []).map(([autor, texto, min]) => ({ fecha: iso(min), datos: { autor, tipo: 'texto', texto } }))
          .concat(fichas.filter((f) => f.broker.id === b.id).map((f) => { const a = SALUD.ventas.avisoBroker(f, { ahora: f.estadoDesde || f.creadoEn }); return { fecha: a.ficha.en, datos: { autor: N.BOT.id, tipo: 'bot', texto: a.texto, ficha: a.ficha } }; }))
          .sort((x, y) => String(x.fecha).localeCompare(String(y.fecha)));
        eventos.forEach((e) => agregar(db, conv, e.datos, e.fecha));
        // El equipo está al día; el broker tiene los últimos avisos sin leer
        conv.miembros.forEach((m) => { (db.lecturas[m.userId] = db.lecturas[m.userId] || {})[conv.id] = m.userId === b.id ? Math.max(0, conv.seq - 2) : conv.seq; });
      });
      grupo(S[3], ['demo-emp-pablo', 'demo-emp-jorge'], [
        ['demo-emp-jorge', 'Subí el informe de la auditoría de terreno del Sanatorio del Sol.', 240],
        ['demo-emp-pablo', 'Lo reviso a la tarde. Hay dos internaciones para auditar en forma compartida.', 35]
      ]);
      return db;
    }
    function db() {
      let d = leer();
      if (!d || d.version !== 2) { d = sembrar(); guardar(d); }
      // Bienvenida personal para cada rol (un mensaje sin leer de Lucía)
      d.prefs[yo.id] = d.prefs[yo.id] || {};
      if (!d.prefs[yo.id].bienvenida && !esBrokerYo) {
        d.prefs[yo.id].bienvenida = true;
        const id = N.idDirecto(yo.id, 'demo-emp-lucia');
        if (!d.convs[id]) {
          const conv = { id, tipo: 'directo', miembros: [{ userId: yo.id, rol: 'miembro' }, { userId: 'demo-emp-lucia', rol: 'miembro' }], seq: 0, creadoEn: iso(30) };
          d.convs[id] = conv;
          agregar(d, conv, { autor: 'demo-emp-lucia', tipo: 'texto', texto: '¡Hola! Te escribo por el chat interno: ¿me confirmás si ya está aprobado el alta de los afiliados de la empresa Textil Norte?' }, iso(9));
          agregar(d, conv, { autor: 'demo-emp-lucia', tipo: 'texto', texto: 'Así les imprimo las credenciales hoy.' }, iso(8));
        }
        guardar(d);
      }
      return d;
    }
    /** Todos los usuarios de la demostración (sin filtrar). */
    function todos() {
      const lista = rolesDemo.map((r) => {
        const id = idRol(r);
        const p = id === yo.id ? { estado: propio.estado, manual: propio.manual, actividad: new Date(propio.ultimaActividad).toISOString(), vistoEn: null } : (pestanas.get(id) || { estado: 'desconectado', manual: 'auto', actividad: null, vistoEn: null });
        return { id, userId: id, nombre: datos.DEMO_USUARIOS[r].nombre, usuario: datos.DEMO_USUARIOS[r].usuario, rol: r, rolNombre: (ROLES[r] || {}).nombre || r, area: AREA[r] || '', activo: true, broker: N.esBroker(r), estado: p.estado, manual: p.manual, actividad: p.actividad, vistoEn: p.vistoEn };
      });
      return lista.concat(FICT.map((f) => Object.assign({ id: f.id, userId: f.id, nombre: f.nombre, usuario: f.id, rol: f.rol, rolNombre: (ROLES[f.rol] || {}).nombre || f.rol, area: f.area, activo: true, broker: N.esBroker(f.rol) }, presF.get(f.id))));
    }
    const rolDe = (id) => (todos().find((u) => u.id === id) || {}).rol;
    const esBrokerId = (id) => N.esBroker(rolDe(id));
    const esEquipoId = (id) => N.esEquipoComercial(rolDe(id));
    /** «Equipo Comercial» tal como lo ve el broker: un solo contacto con la presencia agregada. */
    function equipoPublico(lista) {
      const eq = (lista || todos()).filter((u) => N.esEquipoComercial(u.rol));
      return Object.assign({}, N.EQUIPO, { equipo: true, userId: N.EQUIPO.id, estado: N.presenciaEquipo(eq.map((u) => u.estado)), manual: 'auto', actividad: null, vistoEn: null });
    }
    const botPublico = () => Object.assign({}, N.BOT, { bot: true, userId: N.BOT.id, estado: 'activo', manual: 'auto', actividad: null, vistoEn: null });
    /** Directorio que ve esta persona (las mismas reglas que el servidor). */
    function usuarios() {
      const lista = todos();
      if (esBrokerYo) return [lista.find((u) => u.id === yo.id), equipoPublico(lista), botPublico()].filter(Boolean);
      return lista.filter((u) => esEquipoYo || !u.broker).concat(esEquipoYo ? [botPublico()] : []);
    }
    /** ¿Ve esta persona la conversación? El broker, solo su canal; nadie, chats individuales con brokers. */
    const visible = (c) => !!c && N.esMiembro(c, yo.id) && (esBrokerYo ? c.tipo === 'broker' && c.brokerId === yo.id : !(c.tipo === 'directo' && c.miembros.some((m) => esBrokerId(m.userId))));
    const leidoEquipo = (d, c) => c.miembros.filter((m) => m.userId !== c.brokerId).reduce((mx, m) => Math.max(mx, lecturaDe(d, m.userId, c.id)), 0);
    const vistaMsj = (m) => (esBrokerYo && m && m.autor !== yo.id && m.autor !== N.BOT.id ? Object.assign({}, m, { autor: N.EQUIPO.id }) : m);
    /** Presencia que le llega a esta persona: el broker solo la suya y la del equipo (agregada). */
    function presenciaPara(ev) {
      if (!esBrokerYo) return !esEquipoYo && esBrokerId(ev.userId) ? null : ev;
      if (ev.userId === yo.id) return ev;
      return esEquipoId(ev.userId) ? Object.assign({ t: 'presencia' }, equipoPublico()) : null;
    }
    const darPresencia = (ev) => { const x = presenciaPara(ev); if (x && h) h.evento(x); };
    const lecturaDe = (d, userId, convId) => ((d.lecturas[userId] || {})[convId]) || 0;
    function resumen(d, conv) {
      const leido = lecturaDe(d, yo.id, conv.id);
      const r = Object.assign({}, conv, {
        leido, noLeidos: N.noLeidos(conv, leido),
        lecturas: Object.fromEntries(conv.miembros.map((m) => [m.userId, lecturaDe(d, m.userId, conv.id)])),
        puedoEscribir: N.puedeEscribir(conv, { id: yo.id, rol: yo.rol })
      });
      if (conv.tipo !== 'broker') return r;
      if (yo.id !== conv.brokerId) return Object.assign(r, { descripcion: 'Canal privado con el broker' });
      return Object.assign(r, {
        nombre: N.EQUIPO.nombre, descripcion: 'Tu canal privado con el equipo Comercial',
        miembros: [{ userId: yo.id, rol: 'broker' }, { userId: N.EQUIPO.id, rol: 'equipo' }],
        lecturas: { [yo.id]: leido, [N.EQUIPO.id]: leidoEquipo(d, conv) },
        ultimo: conv.ultimo ? Object.assign({}, conv.ultimo, { autor: N.autorParaBroker(conv.ultimo.autor, yo.id) }) : null
      });
    }
    /**
     * Foto que viaja con cada evento a las otras pestañas: la conversación y sus lecturas tal como quedaron guardadas.
     * En Chrome con varias ventanas, el aviso del BroadcastChannel puede llegar antes que el cambio de localStorage.
     */
    function foto(d, convId) {
      const c = d && convId ? d.convs[convId] : null;
      return c ? { rev: d.rev || 0, conv: c, lecturas: Object.fromEntries(c.miembros.map((m) => [m.userId, lecturaDe(d, m.userId, convId)])) } : null;
    }
    /** Si esta pestaña todavía no ve en localStorage el cambio que avisó otra, usa la foto que vino con el aviso (sin guardarla). */
    function conFoto(d, f) {
      if (!f || !f.conv) return d;
      const id = f.conv.id;
      const c = d.convs[id];
      const seq = f.conv.seq || 0;
      if (!c || seq > (c.seq || 0) || (seq === (c.seq || 0) && (f.rev || 0) > (d.rev || 0))) d.convs[id] = f.conv;
      Object.keys(f.lecturas || {}).forEach((u) => {
        const l = (d.lecturas[u] = d.lecturas[u] || {});
        l[id] = Math.max(l[id] || 0, f.lecturas[u] || 0); // las lecturas solo avanzan
      });
      return d;
    }
    /** Entrega un evento a esta pestaña (si corresponde) y a las demás. «d»: el chat recién guardado (para la foto). */
    function emitir(ev, miembros, d) {
      canal && canal.postMessage({ tipo: 'evento', ev, miembros, foto: foto(d, ev.convId) });
      entregar(ev, miembros);
    }
    function entregar(ev, miembros, f) {
      if (miembros && !miembros.includes(yo.id)) return;
      const d = conFoto(leer() || db(), f);
      const out = Object.assign({}, ev);
      if (ev.convId) { const c = d.convs[ev.convId]; if (c) out.conv = resumen(d, c); else if (ev.t !== 'conversacion-eliminada') return; }
      if (ev.t === 'borrado' && out.conv) out.resumen = out.conv;
      if (ev.t === 'borrado' || ev.t === 'leido' || ev.t === 'escribiendo') out.conv = ev.convId;
      if (ev.t === 'mensaje' && ev.tmpDe !== yo.id) delete out.tmp;
      if (ev.convId && d.convs[ev.convId] && !visible(d.convs[ev.convId])) return;
      if (esBrokerYo && ev.t === 'mensaje') out.mensaje = vistaMsj(ev.mensaje);
      if (esBrokerYo && (ev.t === 'escribiendo' || ev.t === 'leido') && ev.userId !== yo.id) {
        out.userId = N.EQUIPO.id;
        if (ev.t === 'leido') out.seq = leidoEquipo(d, d.convs[ev.convId]);
      }
      setTimeout(() => h && h.evento(out), 30);
    }
    function presenciaPropia(forzar) {
      const nuevo = N.calcularPresencia({ conectado: true, manual: propio.manual, ultimaActividad: propio.ultimaActividad, ahora: Date.now(), inactivoMs: E.config.inactivoMin * 60000 });
      if (nuevo === propio.estado && !forzar) return;
      propio.estado = nuevo;
      const ev = { t: 'presencia', userId: yo.id, estado: nuevo, manual: propio.manual, actividad: new Date(propio.ultimaActividad).toISOString(), vistoEn: null };
      canal && canal.postMessage({ tipo: 'presencia', ev });
      h && h.evento(ev);
    }
    function anunciar() { canal && canal.postMessage({ tipo: 'presencia', ev: { t: 'presencia', userId: yo.id, estado: propio.estado, manual: propio.manual, actividad: new Date(propio.ultimaActividad).toISOString(), vistoEn: null } }); }

    // Respuestas automáticas de los compañeros ficticios (para que la demostración se sienta viva)
    const RESP_EQUIPO = ['Recibido: lo vemos con Auditoría y te avisamos por acá.', 'Ya la tenemos. Apenas cambie de estado te llega el aviso.', 'Dale, lo consultamos y te respondemos en un rato.', 'Perfecto, gracias. Cualquier novedad te escribimos.'];
    const RESP_BROKER = ['¡Gracias! Ya le aviso al afiliado.', 'Perfecto, lo completo hoy.', 'Dale, quedo atento.', 'Buenísimo, gracias por avisar.'];
    const RESPUESTAS = ['¡Dale! Lo reviso y te aviso.', 'Perfecto, gracias por avisar.', 'Ya lo veo, dame unos minutos.', 'Listo, quedó resuelto.', 'Te lo paso apenas lo tenga.', 'Ok, lo cargo en el sistema.', '¿Me pasás el número de afiliado?', 'Buenísimo, gracias.'];
    function quizasResponder(convId) {
      const d = leer(); const conv = d && d.convs[convId];
      if (!conv) return;
      const canalB = conv.tipo === 'broker';
      // En el canal de un broker responde el equipo (si escribe el broker) o el broker (si escribe el equipo)
      const disponibles = conv.miembros.map((m) => m.userId).filter((id) => esFict(id) && presF.get(id).estado === 'activo' && (!canalB || (esBrokerYo ? id !== conv.brokerId : id === conv.brokerId)));
      const quien = conv.tipo === 'directo' || canalB ? disponibles[0] : (Math.random() < 0.5 ? disponibles[Math.floor(Math.random() * disponibles.length)] : null);
      const frases = canalB ? (esBrokerYo ? RESP_EQUIPO : RESP_BROKER) : RESPUESTAS;
      const lectores = conv.miembros.map((m) => m.userId).filter((id) => esFict(id) && presF.get(id).estado !== 'desconectado' && presF.get(id).estado !== 'inactivo');
      timers.push(setTimeout(() => {
        const d2 = leer(); const c2 = d2 && d2.convs[convId];
        if (!c2) return;
        const miembros = c2.miembros.map((m) => m.userId);
        lectores.forEach((id) => { (d2.lecturas[id] = d2.lecturas[id] || {})[convId] = c2.seq; });
        guardar(d2); // antes de avisar: esta pestaña también lee las lecturas nuevas
        lectores.forEach((id) => emitir({ t: 'leido', convId, userId: id, seq: c2.seq }, miembros, d2));
        if (quien) emitir({ t: 'escribiendo', convId, userId: quien }, miembros, d2);
      }, 1400));
      if (!quien) return;
      timers.push(setTimeout(() => {
        const d3 = leer(); const c3 = d3 && d3.convs[convId];
        if (!c3) return;
        const m = agregar(d3, c3, { autor: quien, tipo: 'texto', texto: frases[Math.floor(Math.random() * frases.length)] });
        (d3.lecturas[quien] = d3.lecturas[quien] || {})[convId] = c3.seq;
        guardar(d3);
        emitir({ t: 'mensaje', convId, mensaje: m }, c3.miembros.map((x) => x.userId), d3);
      }, 3400 + Math.random() * 2600));
    }
    // Los compañeros ficticios cambian de estado de vez en cuando
    function rotarPresencia() {
      const f = FICT[Math.floor(Math.random() * FICT.length)];
      const p = presF.get(f.id);
      const siguiente = { activo: ['inactivo', 'ocupado', 'activo'], ocupado: ['activo'], inactivo: ['activo', 'desconectado'], desconectado: ['activo'] }[p.estado] || ['activo'];
      const nuevo = siguiente[Math.floor(Math.random() * siguiente.length)];
      if (nuevo === p.estado) return;
      if (nuevo === 'activo') p.actividad = new Date().toISOString();
      // Inactivo = sin actividad hace al menos el tiempo configurado (así lo dice también «sin actividad hace N min»)
      if (nuevo === 'inactivo') p.actividad = new Date(Math.min(Date.parse(p.actividad) || Date.now(), Date.now() - E.config.inactivoMin * 60000)).toISOString();
      if (nuevo === 'desconectado') p.vistoEn = new Date().toISOString();
      Object.assign(p, { estado: nuevo, manual: nuevo === 'ocupado' ? 'ocupado' : 'auto' });
      darPresencia(Object.assign({ t: 'presencia', userId: f.id }, p));
    }

    function alCanal(e) {
      const m = e.data || {};
      if (m.tipo === 'evento') entregar(m.ev, m.miembros, m.foto);
      if (m.tipo === 'presencia' && m.ev.userId !== yo.id) {
        const p = Object.assign({}, m.ev, { hasta: Date.now() + 45000 });
        pestanas.set(m.ev.userId, p);
        darPresencia(m.ev);
      }
      if (m.tipo === 'hola-pestana' && m.userId !== yo.id) anunciar();
      if (m.tipo === 'adios' && m.userId !== yo.id) {
        pestanas.delete(m.userId);
        darPresencia({ t: 'presencia', userId: m.userId, estado: 'desconectado', manual: 'auto', vistoEn: new Date().toISOString() });
      }
    }
    const despedirse = () => canal && canal.postMessage({ tipo: 'adios', userId: yo.id });
    /** Otra pestaña guardó el chat: se recalculan los resúmenes (y con ellos el contador) con lo que quedó guardado. */
    function alGuardarOtra(e) {
      if (e.key !== KEY || !h) return;
      const d = leer();
      if (d && d.convs) h.evento({ t: 'resumenes', conversaciones: Object.values(d.convs).filter(visible).map((c) => resumen(d, c)) });
    }

    function validarDestino(d, m) {
      let conv;
      if (m.para) {
        const otro = todos().find((u) => u.id === m.para);
        if (!N.puedenChatear({ id: yo.id, rol: yo.rol }, otro)) throw new Error('Ese chat no está disponible.');
        const id = N.idDirecto(yo.id, m.para);
        conv = d.convs[id];
        if (!conv) { conv = { id, tipo: 'directo', miembros: [{ userId: yo.id, rol: 'miembro' }, { userId: m.para, rol: 'miembro' }], seq: 0, creadoEn: new Date().toISOString() }; d.convs[id] = conv; }
      } else conv = d.convs[m.conv];
      if (!visible(conv)) throw new Error('La conversación no existe o ya no sos integrante.');
      if (!N.puedeEscribir(conv, { id: yo.id, rol: yo.rol })) throw new Error('En este grupo solo podés leer.');
      return conv;
    }

    return {
      conectar(handlers) {
        h = handlers;
        if (canal) { canal.onmessage = alCanal; canal.postMessage({ tipo: 'hola-pestana', userId: yo.id }); }
        root.addEventListener('pagehide', despedirse);
        root.addEventListener('storage', alGuardarOtra);
        const d = db();
        propio.manual = (d.prefs[yo.id] && d.prefs[yo.id].manual) || 'auto';
        presenciaPropia(true);
        setTimeout(() => {
          h.estado('conectado');
          h.evento({ t: 'hola', yo: yo.id, admin: N.puedeGestionarGrupos(yo.rol), broker: esBrokerYo, equipoComercial: esEquipoYo, usuarios: usuarios(), conversaciones: Object.values(d.convs).filter(visible).map((c) => resumen(d, c)), config: E.config, demo: true });
          anunciar();
        }, 60);
        timers.push(setInterval(() => presenciaPropia(), 15000));
        timers.push(setInterval(anunciar, 15000));
        timers.push(setInterval(() => { pestanas.forEach((p, id) => { if (p.hasta < Date.now()) { pestanas.delete(id); darPresencia({ t: 'presencia', userId: id, estado: 'desconectado', manual: 'auto', vistoEn: new Date().toISOString() }); } }); }, 10000));
        timers.push(setInterval(rotarPresencia, 75000));
      },
      enviar(m) {
        try {
          if (m.t === 'actividad') { propio.ultimaActividad = Date.now(); presenciaPropia(); return true; }
          if (m.t === 'ping') return true;
          if (m.t === 'estado') {
            propio.manual = m.manual === 'ocupado' ? 'ocupado' : 'auto';
            propio.ultimaActividad = Date.now();
            const d = db(); d.prefs[yo.id] = Object.assign({}, d.prefs[yo.id], { manual: propio.manual }); guardar(d);
            presenciaPropia(true);
            return true;
          }
          if (m.t === 'mensaje') {
            propio.ultimaActividad = Date.now();
            const d = db();
            const conv = validarDestino(d, m);
            const texto = N.limpiarTexto(m.texto);
            let adjunto = null;
            if (m.adjunto) {
              const a = d.adjuntos[m.adjunto];
              if (!a || a.subidoPor !== yo.id || a.conv) throw new Error('El archivo ya no está disponible. Volvé a adjuntarlo.');
              a.conv = conv.id;
              adjunto = { id: a.id, nombre: a.nombre, mime: a.mime, clase: a.clase, tamano: a.tamano, duracion: a.duracion || null };
            }
            if (!texto && !adjunto) throw new Error('El mensaje está vacío.');
            const nuevo = agregar(d, conv, { autor: yo.id, tipo: adjunto ? adjunto.clase : 'texto', texto, adjunto });
            (d.lecturas[yo.id] = d.lecturas[yo.id] || {})[conv.id] = conv.seq;
            guardar(d);
            emitir({ t: 'mensaje', convId: conv.id, mensaje: nuevo, tmp: m.tmp, tmpDe: yo.id }, conv.miembros.map((x) => x.userId), d);
            if (conv.miembros.some((x) => esFict(x.userId))) quizasResponder(conv.id);
            return true;
          }
          if (m.t === 'leido') {
            const d = db(); const conv = d.convs[m.conv];
            if (!visible(conv)) return true;
            const s = Math.min(Number(m.seq) || 0, conv.seq);
            if (s <= lecturaDe(d, yo.id, conv.id)) return true;
            (d.lecturas[yo.id] = d.lecturas[yo.id] || {})[conv.id] = s;
            guardar(d);
            emitir({ t: 'leido', convId: conv.id, userId: yo.id, seq: s }, conv.miembros.map((x) => x.userId), d);
            return true;
          }
          if (m.t === 'escribiendo') {
            const d = leer(); const conv = d && d.convs[m.conv];
            if (conv) canal && canal.postMessage({ tipo: 'evento', ev: { t: 'escribiendo', convId: conv.id, userId: yo.id }, miembros: conv.miembros.map((x) => x.userId).filter((x) => x !== yo.id), foto: foto(d, conv.id) });
            return true;
          }
          if (m.t === 'borrar') {
            const d = db(); const conv = d.convs[m.conv];
            const msg = conv && (d.mensajes[conv.id] || []).find((x) => x.id === m.id);
            if (!msg || msg.eliminado) return true;
            if (msg.autor !== yo.id) throw new Error('Solo podés eliminar tus propios mensajes.');
            if (Date.now() - Date.parse(msg.fecha) > 60 * 60000) throw new Error('Solo se pueden eliminar mensajes de los últimos 60 minutos.');
            Object.assign(msg, { eliminado: true, texto: '', adjunto: null });
            if (conv.ultimo && conv.ultimo.seq === msg.seq) conv.ultimo = N.resumenUltimo(msg);
            guardar(d);
            emitir({ t: 'borrado', convId: conv.id, id: msg.id, seq: msg.seq }, conv.miembros.map((x) => x.userId), d);
            return true;
          }
        } catch (e) {
          setTimeout(() => h.evento({ t: 'error', mensaje: e.message, tmp: m.tmp }), 30);
        }
        return true;
      },
      reconectar() {},
      /** Bot de Fichas (demostración): el aviso queda en el canal del broker y llega a todas las pestañas. */
      avisoFicha(brokerId, aviso) {
        if (!brokerId || !aviso || !aviso.texto) return null;
        const d = db(); const conv = d.convs[N.idCanalBroker(brokerId)];
        if (!conv) return null;
        const antes = conv.seq || 0;
        const m = agregar(d, conv, { autor: N.BOT.id, tipo: 'bot', texto: N.limpiarTexto(aviso.texto), ficha: aviso.ficha || null });
        conv.miembros.forEach((x) => { if (x.userId !== conv.brokerId && lecturaDe(d, x.userId, conv.id) >= antes) (d.lecturas[x.userId] = d.lecturas[x.userId] || {})[conv.id] = m.seq; });
        guardar(d);
        emitir({ t: 'mensaje', convId: conv.id, mensaje: m }, conv.miembros.map((x) => x.userId), d);
        return m;
      },
      async historial(convId, antes) {
        const d = db(); const conv = d.convs[convId];
        if (!visible(conv)) throw new Error('Conversación no encontrada.');
        const lista = (d.mensajes[convId] || []).filter((m) => !antes || m.seq < antes);
        const ini = Math.max(0, lista.length - E.config.porPagina);
        return { mensajes: lista.slice(ini).map(vistaMsj), completo: ini === 0, conv: resumen(d, conv) };
      },
      async subir(file, { duracion } = {}) {
        const cabeza = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
        const tipo = N.detectarTipo(cabeza, file.type, file.name);
        if (!tipo) throw new Error('Ese tipo de archivo no se puede enviar por el chat. Se aceptan PDF, planillas (Excel, CSV), documentos de texto, imágenes JPG o PNG y notas de voz.');
        const id = nuevoId('adj');
        blobs.set(id, file);
        try { await datos.archivosLocales.guardar(`chat-${id}`, file); } catch (e) { /* queda solo en esta sesión */ }
        const d = db();
        d.adjuntos[id] = { id, nombre: N.nombreArchivo(file.name), mime: tipo.mime, clase: tipo.clase, tamano: file.size, duracion: tipo.clase === 'audio' ? Math.round(duracion || 0) : null, subidoPor: yo.id, subidoEn: new Date().toISOString(), conv: null };
        guardar(d);
        const a = d.adjuntos[id];
        return { id, nombre: a.nombre, mime: a.mime, clase: a.clase, tamano: a.tamano, duracion: a.duracion };
      },
      urlSync: (id) => urls.get(id) || ((leer() || {}).adjuntos || {})[id]?.dataUrl || null,
      async blob(id) {
        let b = blobs.get(id);
        if (!b) { try { b = await datos.archivosLocales.leer(`chat-${id}`); } catch (e) { b = null; } }
        const du = !b && (((leer() || {}).adjuntos || {})[id] || {}).dataUrl;
        if (du) {
          const bin = root.atob(du.slice(du.indexOf(',') + 1));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          b = new root.Blob([bytes], { type: du.slice(5, du.indexOf(';')) });
        }
        if (!b) throw new Error('El archivo quedó en el navegador de quien lo envió.');
        blobs.set(id, b);
        return b;
      },
      async url(id) {
        if (urls.has(id)) return urls.get(id);
        const du = (((leer() || {}).adjuntos || {})[id] || {}).dataUrl;
        if (du && !blobs.has(id)) return du;
        const u = root.URL.createObjectURL(await this.blob(id));
        urls.set(id, u);
        return u;
      },
      grupos: {
        async listar() {
          if (!N.puedeGestionarGrupos(yo.rol)) throw new Error('Solo el Administrador Principal administra los grupos.');
          const d = db();
          return Object.values(d.convs).filter((c) => c.tipo === 'grupo').map((c) => ({ id: c.id, nombre: c.nombre, descripcion: c.descripcion, color: c.color, icono: c.icono, miembros: c.miembros, creadoEn: c.creadoEn, actualizadoEn: c.actualizadoEn, mensajes: c.seq }));
        },
        async guardar(id, g) {
          if (!N.puedeGestionarGrupos(yo.rol)) throw new Error('Solo el Administrador Principal puede crear o editar grupos.');
          const d = db();
          const validos = new Set(todos().filter((u) => !u.broker).map((u) => u.id));
          const v = N.validarGrupo(g, { usuariosValidos: validos, nombresUsados: Object.values(d.convs).filter((c) => c.tipo === 'grupo' && c.id !== id).map((c) => c.nombre) });
          const nom = (x) => (todos().find((u) => u.id === x) || {}).nombre || x;
          let conv = id ? d.convs[id] : null;
          const antes = conv ? conv.miembros.map((m) => m.userId) : [];
          // Los avisos del sistema no cuentan como «sin leer» para quien estaba al día
          const aviso = (texto) => {
            const previo = conv.seq || 0;
            const m = agregar(d, conv, { autor: yo.id, tipo: 'sistema', texto });
            conv.miembros.forEach((x) => { if (lecturaDe(d, x.userId, conv.id) >= previo) (d.lecturas[x.userId] = d.lecturas[x.userId] || {})[conv.id] = m.seq; });
          };
          if (!conv) {
            conv = Object.assign({ id: nuevoId('grp'), tipo: 'grupo', seq: 0, creadoEn: new Date().toISOString(), creadoPor: yo.id }, v);
            d.convs[conv.id] = conv;
            aviso(`${nom(yo.id)} creó el grupo «${conv.nombre}»`);
          } else {
            const renombrado = conv.nombre !== v.nombre;
            Object.assign(conv, v);
            const agregados = v.miembros.filter((m) => !antes.includes(m.userId)).map((m) => nom(m.userId));
            const quitados = antes.filter((x) => !v.miembros.some((m) => m.userId === x));
            if (renombrado) aviso(`${nom(yo.id)} cambió el nombre del grupo a «${v.nombre}»`);
            if (agregados.length) aviso(`${nom(yo.id)} agregó a ${agregados.join(', ')}`);
            if (quitados.length) aviso(`${nom(yo.id)} quitó a ${quitados.map(nom).join(', ')}`);
            if (quitados.length) emitir({ t: 'conversacion-eliminada', id: conv.id, motivo: 'Ya no sos integrante de este grupo.' }, quitados);
          }
          guardar(d);
          emitir({ t: 'conversacion', convId: conv.id }, conv.miembros.map((m) => m.userId), d);
          return { grupo: resumen(d, conv) };
        },
        async eliminar(id) {
          if (!N.puedeGestionarGrupos(yo.rol)) throw new Error('Solo el Administrador Principal puede eliminar grupos.');
          const d = db(); const conv = d.convs[id];
          if (!conv) return { ok: true };
          delete d.convs[id]; delete d.mensajes[id];
          guardar(d);
          emitir({ t: 'conversacion-eliminada', id, motivo: `Dirección eliminó el grupo «${conv.nombre}».` }, conv.miembros.map((m) => m.userId));
          return { ok: true };
        }
      },
      cerrar() {
        despedirse();
        timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
        root.removeEventListener('pagehide', despedirse);
        root.removeEventListener('storage', alGuardarOtra);
        if (canal) { canal.onmessage = null; try { canal.close(); } catch (e) { /* nada */ } }
        urls.forEach((u) => root.URL.revokeObjectURL(u));
        h = null;
      }
    };
  }

  /* ====================================================================
     Eventos que llegan (iguales para el servidor y la demostración)
     ==================================================================== */
  function alEvento(m) {
    switch (m.t) {
      case 'hola': {
        E.yo = m.yo; E.admin = !!m.admin; E.broker = !!m.broker; E.equipo = !!m.equipoComercial;
        Object.assign(E.config, m.config || {});
        E.usuarios = new Map(m.usuarios.map((u) => [u.id, u]));
        E.convs = new Map(m.conversaciones.map((c) => [c.id, c]));
        // El broker tiene un solo chat: se abre directo, sin lista ni pestañas
        E.canal = E.broker ? (m.conversaciones.find((c) => c.tipo === 'broker') || {}).id || null : null;
        if (E.broker && E.canal && !E.convId) { E.convId = E.canal; if (E.abierto) cargarHistorial(E.canal); }
        R.burbuja.title = E.broker ? 'Chat con el equipo Comercial · arrastrala para moverla' : 'Chat interno · arrastrala para moverla';
        // Al reconectar: se vuelve a pedir el historial de la conversación abierta
        const abierta = E.convId;
        E.hist.forEach((v, k) => { if (k !== abierta) E.hist.delete(k); });
        if (abierta && E.convs.has(abierta)) cargarHistorial(abierta, null, true);
        if (abierta && !E.convs.has(abierta) && !E.para) volverALista();
        E.sonido = ls.get(`gestion-salud.chat.sonido.${E.yo}`) !== false;
        ubicarBurbuja();
        pintarTodo();
        E.primerHola = false;
        break;
      }
      case 'presencia': {
        const u = usuario(m.userId);
        if (!u) return;
        Object.assign(u, { estado: m.estado, manual: m.manual, vistoEn: m.vistoEn !== undefined ? m.vistoEn : u.vistoEn, actividad: m.actividad !== undefined ? m.actividad : u.actividad });
        programarPintar();
        break;
      }
      case 'usuarios': {
        E.usuarios = new Map(m.usuarios.map((u) => [u.id, u]));
        programarPintar();
        break;
      }
      case 'mensaje': {
        const c = m.conv;
        const msg = m.mensaje;
        // Un resumen atrasado nunca esconde el mensaje que acaba de llegar (contador y vista previa al día)
        if ((c.seq || 0) < (msg.seq || 0)) {
          Object.assign(c, { seq: msg.seq, ultimo: N.resumenUltimo(msg), actualizadoEn: msg.fecha });
          if (msg.autor === E.yo) c.leido = Math.max(c.leido || 0, msg.seq);
          c.noLeidos = N.noLeidos(c, c.leido || 0);
        }
        E.convs.set(c.id, c);
        const h = E.hist.get(c.id);
        if (h) {
          const i = m.tmp ? h.lista.findIndex((x) => x.tmp === m.tmp) : -1;
          if (i >= 0) h.lista[i] = msg;
          else if (!h.lista.some((x) => x.id === msg.id)) h.lista.push(msg);
        }
        if (m.tmp) E.pendientes.delete(m.tmp);
        quitarEscribiendo(c.id, msg.autor);
        if (msg.autor !== E.yo) {
          const viendo = E.abierto && E.convId === c.id && !doc.hidden;
          // Al broker, el aviso del bot siempre le suena. Para el equipo es un registro: suena solo si le suma «sin leer».
          const avisoAlBroker = msg.tipo === 'bot' && E.broker;
          if (viendo && cercaDelFinal()) { marcarLeido(c.id); if (avisoAlBroker) sonar(); }
          else if (msg.tipo !== 'sistema' && (msg.tipo !== 'bot' || avisoAlBroker || c.noLeidos)) sonar();
        }
        // Aviso de una Ficha: el tablero del broker se actualiza en tiempo real
        if (msg.tipo === 'bot' && msg.ficha) {
          if (datos.modo === 'servidor' && datos.recargar) datos.recargar();
          try { root.dispatchEvent(new root.CustomEvent('salud:aviso-ficha', { detail: msg.ficha })); } catch (e) { /* navegador viejo */ }
        }
        programarPintar(c.id === E.convId);
        break;
      }
      case 'resumenes': {
        // Demostración: otra pestaña guardó el chat. Nunca se vuelve atrás: con el mismo seq queda lo que ya llegó por
        // el canal y solo se suman las lecturas; con uno mayor, manda lo guardado. Lo leído solo avanza.
        (m.conversaciones || []).forEach((r) => {
          const c = E.convs.get(r.id);
          if (!c || (r.seq || 0) < (c.seq || 0)) return;
          const base = (r.seq || 0) > (c.seq || 0) ? r : c;
          const leido = Math.max(r.leido || 0, c.leido || 0);
          const lecturas = Object.fromEntries(Object.entries(base.lecturas || {}).map(([k, v]) => [k, Math.max(v || 0, (r.lecturas || {})[k] || 0, (c.lecturas || {})[k] || 0)]));
          E.convs.set(r.id, Object.assign({}, base, { leido, noLeidos: N.noLeidos(base, leido), lecturas }));
        });
        programarPintar(); // recalcula el contador de la burbuja y el «(n)» del título
        break;
      }
      case 'leido': {
        const c = E.convs.get(m.conv);
        if (!c) return;
        c.lecturas = Object.assign({}, c.lecturas, { [m.userId]: Math.max(m.seq, (c.lecturas || {})[m.userId] || 0) });
        if (m.userId === E.yo) { c.leido = Math.max(c.leido || 0, m.seq); c.noLeidos = N.noLeidos(c, c.leido); }
        programarPintar(m.conv === E.convId);
        break;
      }
      case 'escribiendo': {
        if (!E.escribiendo.has(m.conv)) E.escribiendo.set(m.conv, new Map());
        E.escribiendo.get(m.conv).set(m.userId, Date.now() + 4500);
        programarPintar();
        setTimeout(programarPintar, 4700);
        break;
      }
      case 'conversacion': {
        const nueva = !E.convs.has(m.conv.id);
        E.convs.set(m.conv.id, m.conv);
        if (nueva && m.conv.tipo === 'grupo' && !E.primerHola) ui.toast(`Te sumaron al grupo «${m.conv.nombre}» del chat interno.`);
        if (E.convId === m.conv.id && E.hist.has(m.conv.id)) cargarHistorial(m.conv.id, null, true);
        programarPintar(true);
        break;
      }
      case 'conversacion-eliminada': {
        E.convs.delete(m.id);
        E.hist.delete(m.id);
        if (E.convId === m.id) { volverALista(); if (m.motivo) ui.toast(m.motivo, 'warn'); }
        programarPintar();
        break;
      }
      case 'borrado': {
        if (m.resumen) E.convs.set(m.resumen.id, m.resumen);
        const h = E.hist.get(m.conv);
        const x = h && h.lista.find((y) => y.id === m.id);
        if (x) Object.assign(x, { eliminado: true, texto: '', adjunto: null });
        programarPintar(m.conv === E.convId);
        break;
      }
      case 'error': {
        if (m.tmp) marcarError(m.tmp);
        ui.toast(m.mensaje || 'No se pudo enviar.', 'warn');
        break;
      }
      default: break;
    }
  }
  function alEstado(estado) {
    E.conexion = estado;
    if (estado === 'sesion') ui.toast('Tu sesión terminó: el chat se desconectó.', 'warn');
    programarPintar();
  }

  /* ====================================================================
     Burbuja flotante arrastrable
     ==================================================================== */
  const MARGEN = 12;
  const claveBurbuja = () => `gestion-salud.chat.burbuja.${E.yo || (datos.usuario && datos.usuario.id) || 'x'}`;
  const tam = () => R.burbuja.offsetWidth || 60;
  function ubicarBurbuja() {
    const g = ls.get(claveBurbuja());
    const w = root.innerWidth; const hh = root.innerHeight; const s = tam();
    let x; let y;
    if (g && Number.isFinite(g.fx) && Number.isFinite(g.fy)) { x = g.fx * (w - s); y = g.fy * (hh - s); } else { x = w - s - 24; y = hh - s - 24; }
    moverBurbuja(x, y);
  }
  function moverBurbuja(x, y) {
    const s = tam();
    const nx = Math.min(Math.max(MARGEN, x), Math.max(MARGEN, root.innerWidth - s - MARGEN));
    const ny = Math.min(Math.max(MARGEN, y), Math.max(MARGEN, root.innerHeight - s - MARGEN));
    R.burbuja.style.left = `${nx}px`;
    R.burbuja.style.top = `${ny}px`;
    if (E.abierto) ubicarPanel();
  }
  function guardarPosicion() {
    const r = R.burbuja.getBoundingClientRect(); const s = tam();
    ls.set(claveBurbuja(), { fx: r.left / Math.max(1, root.innerWidth - s), fy: r.top / Math.max(1, root.innerHeight - s) });
  }
  function instalarArrastre() {
    const b = R.burbuja;
    let ini = null; let movio = false; let ignorarClic = false;
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = b.getBoundingClientRect();
      ini = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, id: e.pointerId };
      movio = false;
      try { b.setPointerCapture(e.pointerId); } catch (err) { /* nada */ }
    });
    b.addEventListener('pointermove', (e) => {
      if (!ini || e.pointerId !== ini.id) return;
      const dx = e.clientX - ini.x; const dy = e.clientY - ini.y;
      if (!movio && Math.hypot(dx, dy) < 6) return; // por debajo de 6 px es un clic, no un arrastre
      movio = true;
      b.classList.add('is-arrastrando');
      moverBurbuja(ini.left + dx, ini.top + dy);
    });
    const soltar = (e) => {
      if (!ini || (e && e.pointerId !== ini.id)) return;
      try { b.releasePointerCapture(ini.id); } catch (err) { /* nada */ }
      ini = null;
      b.classList.remove('is-arrastrando');
      if (movio) { ignorarClic = true; guardarPosicion(); setTimeout(() => { ignorarClic = false; }, 0); }
    };
    b.addEventListener('pointerup', soltar);
    b.addEventListener('pointercancel', soltar);
    b.addEventListener('click', (e) => {
      if (ignorarClic) { e.preventDefault(); ignorarClic = false; return; }
      alternarPanel();
    });
    // Teclado: flechas para moverla (Mayús = más rápido)
    b.addEventListener('keydown', (e) => {
      const paso = e.shiftKey ? 80 : 20;
      const d = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] }[e.key];
      if (!d) return;
      e.preventDefault();
      const r = b.getBoundingClientRect();
      moverBurbuja(r.left + d[0], r.top + d[1]);
      guardarPosicion();
    });
    root.addEventListener('resize', () => { ubicarBurbuja(); });
  }

  /* ====================================================================
     Panel
     ==================================================================== */
  const esMovil = () => root.innerWidth <= 640;
  function ubicarPanel() {
    const p = R.panel;
    if (esMovil()) { p.classList.add('is-pantalla'); p.style.cssText = ''; return; }
    p.classList.remove('is-pantalla');
    const b = R.burbuja.getBoundingClientRect();
    const vw = root.innerWidth; const vh = root.innerHeight;
    const W = Math.min(400, vw - 2 * MARGEN); const H = Math.min(620, vh - 2 * MARGEN);
    const derecha = b.left + b.width / 2 > vw / 2;
    const abajo = b.top + b.height / 2 > vh / 2;
    let left = derecha ? b.right - W : b.left;
    let top = abajo ? b.top - 12 - H : b.bottom + 12;
    // Si no entra arriba/abajo de la burbuja, se pone al costado
    if (top < MARGEN || top + H > vh - MARGEN) { top = Math.min(Math.max(MARGEN, b.top + b.height / 2 - H / 2), vh - H - MARGEN); left = derecha ? b.left - 12 - W : b.right + 12; }
    left = Math.min(Math.max(MARGEN, left), vw - W - MARGEN);
    top = Math.min(Math.max(MARGEN, top), vh - H - MARGEN);
    Object.assign(p.style, { left: `${left}px`, top: `${top}px`, width: `${W}px`, height: `${H}px`, transformOrigin: `${derecha ? 'right' : 'left'} ${abajo ? 'bottom' : 'top'}` });
  }
  function alternarPanel(abrir = !E.abierto) {
    E.abierto = abrir;
    R.panel.hidden = !abrir;
    R.burbuja.setAttribute('aria-expanded', String(abrir));
    R.raiz.classList.toggle('is-abierto', abrir);
    E.menu = false;
    if (abrir) {
      ubicarPanel();
      if (E.broker && E.canal && E.convId !== E.canal) { abrirConv(E.canal); return; }
      pintarTodo();
      if (E.convId) { marcarLeido(E.convId); setTimeout(() => R.texto && !R.texto.disabled && R.texto.focus(), 30); } else setTimeout(() => R.buscar.focus(), 30);
      if (E.conexion === 'desconectado' && E.t) E.t.reconectar();
    } else {
      R.burbuja.focus({ preventScroll: true });
    }
  }

  function montar() {
    R.raiz = doc.createElement('div');
    R.raiz.className = 'chat-raiz';
    R.raiz.innerHTML = `
      <button type="button" class="chat-burbuja" aria-label="Chat interno" aria-expanded="false" aria-controls="chat-panel" title="Chat interno · arrastrala para moverla">
        ${icon('message', 'chat-burbuja-ic')}
        <span class="chat-burbuja-badge" hidden></span>
        <span class="chat-punto chat-burbuja-punto is-rojo"></span>
      </button>
      <section class="chat-panel" id="chat-panel" role="dialog" aria-label="Chat interno" hidden>
        <div class="chat-vista chat-vista-lista">
          <header class="chat-cab" data-zona="cab"></header>
          <div class="chat-aviso" hidden></div>
          <label class="chat-buscar">${icon('search', 'i-sm')}<input type="search" placeholder="Buscar persona, área o grupo" aria-label="Buscar en el chat" autocomplete="off"></label>
          <div class="chat-pestanas" role="tablist">
            <button type="button" role="tab" data-pestana="personas">${icon('user', 'i-sm')} Personas <span class="chat-badge" hidden></span></button>
            <button type="button" role="tab" data-pestana="grupos">${icon('users', 'i-sm')} Grupos <span class="chat-badge" hidden></span></button>
            <button type="button" role="tab" data-pestana="brokers" hidden>${icon('briefcase', 'i-sm')} Brokers <span class="chat-badge" hidden></span></button>
          </div>
          <div class="chat-lista" role="list"></div>
          <footer class="chat-leyenda" aria-label="Referencia de estados">
            <span><i class="chat-punto is-verde"></i>Activo</span><span><i class="chat-punto is-amarillo"></i>No molestar</span><span><i class="chat-punto is-rojo"></i>Inactivo · Desconectado</span>
          </footer>
        </div>
        <div class="chat-vista chat-vista-conv" hidden>
          <header class="chat-cab chat-cab-conv" data-zona="cab-conv"></header>
          <div class="chat-aviso" hidden></div>
          <div class="chat-info" hidden></div>
          <div class="chat-mensajes" role="log" aria-live="polite" aria-label="Mensajes"></div>
          <div class="chat-escribe" aria-live="polite"></div>
          <div class="chat-pie-conv">
            <div class="chat-compositor">
              <button type="button" class="chat-ib" data-c="adjuntar" title="Adjuntar documento o imagen" aria-label="Adjuntar archivo">${icon('paperclip')}</button>
              <textarea class="chat-texto" rows="1" placeholder="Escribí un mensaje" aria-label="Mensaje" maxlength="${N.LIMITES.texto}"></textarea>
              <button type="button" class="chat-ib chat-accion" data-c="grabar" title="Grabar nota de voz" aria-label="Grabar nota de voz">${icon('mic')}</button>
              <input type="file" class="chat-archivo-input" multiple hidden accept="${esc(N.ACEPTA)}">
            </div>
            <div class="chat-grabando" hidden>
              <button type="button" class="chat-ib" data-c="cancelar-audio" title="Descartar" aria-label="Descartar nota de voz">${icon('trash')}</button>
              <span class="chat-rec"><i class="chat-rec-punto"></i><span class="chat-rec-tiempo">0:00</span><span class="chat-rec-onda"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></span>
              <button type="button" class="chat-ib chat-accion is-enviar" data-c="enviar-audio" title="Enviar nota de voz" aria-label="Enviar nota de voz">${icon('send')}</button>
            </div>
            <div class="chat-solo-lectura" hidden>${icon('eye', 'i-sm')} En este grupo solo podés leer.</div>
          </div>
          <div class="chat-soltar" hidden>${icon('upload')} Soltá los archivos para enviarlos</div>
        </div>
      </section>
      <div class="chat-visor" hidden role="dialog" aria-label="Imagen"></div>`;
    doc.body.appendChild(R.raiz);
    const q = (s) => R.raiz.querySelector(s);
    Object.assign(R, {
      burbuja: q('.chat-burbuja'), badge: q('.chat-burbuja-badge'), puntoBurbuja: q('.chat-burbuja-punto'), panel: q('.chat-panel'),
      vLista: q('.chat-vista-lista'), vConv: q('.chat-vista-conv'), cab: q('[data-zona="cab"]'), cabConv: q('[data-zona="cab-conv"]'),
      avisos: R.raiz.querySelectorAll('.chat-aviso'), buscar: q('.chat-buscar input'), lista: q('.chat-lista'), pestanas: q('.chat-pestanas'),
      info: q('.chat-info'), mensajes: q('.chat-mensajes'), escribe: q('.chat-escribe'), compositor: q('.chat-compositor'), texto: q('.chat-texto'),
      accion: q('.chat-compositor .chat-accion'), archivo: q('.chat-archivo-input'), grabando: q('.chat-grabando'), recTiempo: q('.chat-rec-tiempo'),
      soloLectura: q('.chat-solo-lectura'), soltar: q('.chat-soltar'), visor: q('.chat-visor')
    });
    instalarArrastre();
    instalarEventos();
  }

  /* ---------- Pintado ---------- */
  let pendientePintar = 0; let pintarMsjs = false;
  function programarPintar(mensajes) {
    if (mensajes) pintarMsjs = true;
    // Pestaña oculta: el navegador no pinta cuadros hasta volver, pero el contador y el «(n)» del título se actualizan ya
    if (doc.hidden && R.raiz) actualizarTotal();
    if (pendientePintar) return;
    pendientePintar = requestAnimationFrame(() => { pendientePintar = 0; const m = pintarMsjs; pintarMsjs = false; pintarTodo(m); });
  }
  function pintarTodo(conMensajes = true) {
    if (!R.raiz) return;
    actualizarTotal();
    const mio = miEstado();
    R.puntoBurbuja.className = `chat-punto chat-burbuja-punto is-${N.colorDe(mio)}`;
    R.puntoBurbuja.title = N.etiquetaDe(mio);
    if (!E.abierto) return;
    const aviso = E.conexion === 'desconectado' ? `${icon('wifi', 'i-sm')} Sin conexión con el servidor. Reconectando…` : E.conexion === 'sesion' ? 'La sesión terminó. Volvé a ingresar al sistema.' : E.conexion === 'conectando' ? 'Conectando…' : '';
    R.avisos.forEach((a) => { a.hidden = !aviso; a.innerHTML = aviso; });
    if (E.broker && !E.convId) {
      // Sin canal todavía (conectando): un aviso en lugar de la lista
      R.vLista.hidden = false; R.vConv.hidden = true; pintarCabecera();
      R.pestanas.hidden = true; R.buscar.parentNode.hidden = true;
      R.lista.innerHTML = `<div class="chat-vacio">${icon('message')}<p>${E.conexion === 'conectado' ? 'Tu canal con el equipo Comercial no está disponible. Volvé a ingresar al sistema.' : 'Conectando con el equipo Comercial…'}</p></div>`;
      return;
    }
    if (E.convId) pintarConv(conMensajes); else pintarLista();
  }

  function avatar(id, extra = '') {
    const u = usuario(id);
    const est = u ? u.estado : 'desconectado';
    return `<span class="chat-avatar ${extra}" style="--c:${colorPersona(id)}" aria-hidden="true">${esc(iniciales(u ? u.nombre : '?'))}<i class="chat-punto is-${N.colorDe(est)}" title="${esc(N.etiquetaDe(est))}"></i></span>`;
  }
  const avatarEquipo = (extra = '') => { const u = usuario(N.EQUIPO.id); const est = u ? u.estado : 'desconectado'; return `<span class="chat-avatar es-grupo es-equipo ${extra}" style="--c:${COLORES.turquesa}" aria-hidden="true">${icon('briefcase')}<i class="chat-punto is-${N.colorDe(est)}" title="${esc(N.etiquetaDe(est))}"></i></span>`; };
  const avatarDe = (id, extra = '') => (id === N.EQUIPO.id ? avatarEquipo(extra) : avatar(id, extra));
  const avatarGrupo = (c, extra = '') => `<span class="chat-avatar es-grupo ${extra}" style="--c:${COLORES[c.color] || COLORES.turquesa}" aria-hidden="true">${icon(ICONOS[c.icono] || 'users')}</span>`;
  function textoPresencia(u) {
    if (!u) return '';
    const e = u.estado;
    if (e === 'activo') return 'Activo ahora';
    if (e === 'ocupado') return 'No molestar';
    if (e === 'inactivo') return `Inactivo · sin actividad ${hace(u.actividad)}`;
    return u.vistoEn ? `Desconectado · ${diasAtras(u.vistoEn) <= 0 ? `visto hoy a las ${hora(u.vistoEn)}` : diasAtras(u.vistoEn) === 1 ? `visto ayer a las ${hora(u.vistoEn)}` : `visto el ${fechaCorta(u.vistoEn)}`}` : 'Desconectado';
  }
  function quienesEscriben(convId) {
    const m = E.escribiendo.get(convId);
    if (!m) return [];
    const ahora = Date.now();
    m.forEach((hasta, id) => { if (hasta < ahora) m.delete(id); });
    return Array.from(m.keys()).filter((id) => id !== E.yo);
  }
  function quitarEscribiendo(convId, userId) { const m = E.escribiendo.get(convId); if (m) m.delete(userId); }
  const textoEscriben = (ids, grupo) => (!ids.length ? '' : !grupo ? 'escribiendo…' : ids.length === 1 ? `${nombreCorto(ids[0])} está escribiendo…` : `${ids.slice(0, 2).map(nombreCorto).join(' y ')} están escribiendo…`);

  function pintarCabecera() {
    const yo = usuario(E.yo);
    const est = miEstado();
    R.cab.innerHTML = `
      <div class="chat-yo">
        ${E.yo ? avatar(E.yo, 'is-sm') : ''}
        <div class="chat-yo-txt">
          <strong>Chat interno</strong>
          <button type="button" class="chat-estado-btn" data-c="menu" aria-haspopup="menu" aria-expanded="${E.menu}">
            <i class="chat-punto is-${N.colorDe(est)}"></i>${esc(yo ? N.etiquetaDe(est) : 'Conectando…')}${icon('chevron-down', 'i-sm')}
          </button>
        </div>
      </div>
      <div class="chat-cab-acc">
        ${E.admin ? `<button type="button" class="chat-ib" data-c="grupos" title="Administrar grupos de trabajo" aria-label="Administrar grupos">${icon('sliders')}</button>` : ''}
        <button type="button" class="chat-ib" data-c="sonido" title="${E.sonido ? 'Silenciar avisos' : 'Activar sonido de avisos'}" aria-label="${E.sonido ? 'Silenciar avisos' : 'Activar sonido'}">${icon(E.sonido ? 'volume' : 'volume-off')}</button>
        <button type="button" class="chat-ib" data-c="cerrar" title="Cerrar (Esc)" aria-label="Cerrar chat">${icon('x')}</button>
      </div>
      ${E.menu ? `<div class="chat-menu" role="menu">
        <button type="button" role="menuitemradio" aria-checked="${yo && yo.manual !== 'ocupado'}" data-c="estado-auto"><i class="chat-punto is-verde"></i><span><strong>Disponible</strong><small>Automático: pasa a rojo (Inactivo) tras ${E.config.inactivoMin} min sin actividad o al salir.</small></span></button>
        <button type="button" role="menuitemradio" aria-checked="${!!yo && yo.manual === 'ocupado'}" data-c="estado-ocupado"><i class="chat-punto is-amarillo"></i><span><strong>No molestar</strong><small>Te ven en amarillo y no suenan los avisos.</small></span></button>
        <hr>
        <button type="button" role="menuitem" data-c="reubicar">${icon('move', 'i-sm')}<span>Volver la burbuja a su lugar</span></button>
      </div>` : ''}`;
  }

  function pintarLista() {
    R.vLista.hidden = false; R.vConv.hidden = true;
    pintarCabecera();
    const q = E.busqueda.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const coincide = (...t) => !q || t.join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q);
    const convs = Array.from(E.convs.values());
    R.pestanas.hidden = false; R.buscar.parentNode.hidden = false;
    if (E.pestana === 'brokers' && !E.equipo) E.pestana = 'personas';
    const nP = totalNoLeidos((c) => c.tipo === 'directo'); const nG = totalNoLeidos((c) => c.tipo === 'grupo'); const nB = totalNoLeidos((c) => c.tipo === 'broker');
    R.pestanas.classList.toggle('con-brokers', E.equipo);
    R.pestanas.querySelectorAll('[data-pestana]').forEach((b) => {
      if (b.dataset.pestana === 'brokers') b.hidden = !E.equipo;
      const on = b.dataset.pestana === E.pestana;
      b.classList.toggle('is-activa', on); b.setAttribute('aria-selected', String(on));
      const n = b.dataset.pestana === 'personas' ? nP : b.dataset.pestana === 'grupos' ? nG : nB;
      const badge = b.querySelector('.chat-badge'); badge.hidden = !n; badge.textContent = n > 99 ? '99+' : n;
    });
    let html = '';
    if (E.pestana === 'personas') {
      const gente = Array.from(E.usuarios.values()).filter((u) => u.id !== E.yo && u.activo !== false && esPersona(u) && coincide(u.nombre, u.area, u.rolNombre, u.usuario))
        .map((u) => ({ u, c: E.convs.get(N.idDirecto(E.yo, u.id)) || null }))
        .sort((a, b) => ((b.c && b.c.noLeidos ? 1 : 0) - (a.c && a.c.noLeidos ? 1 : 0)) || (N.ordenDe(a.u.estado) - N.ordenDe(b.u.estado)) || a.u.nombre.localeCompare(b.u.nombre, 'es'));
      const enLinea = gente.filter((x) => x.u.estado === 'activo').length;
      html = gente.length ? `<p class="chat-sub-lista">${gente.length} ${gente.length === 1 ? 'persona' : 'personas'} · ${enLinea} ${enLinea === 1 ? 'activa' : 'activas'} ahora</p>` + gente.map(({ u, c }) => {
        const esc2 = quienesEscriben(c && c.id);
        const sub = esc2.length ? `<em>escribiendo…</em>` : c && c.ultimo ? `${c.ultimo.autor === E.yo ? 'Vos: ' : ''}${esc(c.ultimo.texto)}` : esc(subtituloPersona(u));
        return `<button type="button" class="chat-item${c && c.noLeidos ? ' is-sin-leer' : ''}" role="listitem" data-abrir="${esc(N.idDirecto(E.yo, u.id))}" data-para="${esc(u.id)}" title="${esc(textoPresencia(u))}">
          ${avatar(u.id)}
          <span class="chat-item-cuerpo">
            <span class="chat-item-fila"><strong>${esc(u.nombre)}</strong>${c && c.ultimo ? `<time>${esc(fechaCorta(c.ultimo.fecha))}</time>` : `<small class="chat-estado-txt is-${N.colorDe(u.estado)}">${esc(N.etiquetaDe(u.estado))}</small>`}</span>
            <span class="chat-item-fila"><span class="chat-item-sub">${sub}</span>${c && c.noLeidos ? `<span class="chat-badge">${c.noLeidos > 99 ? '99+' : c.noLeidos}</span>` : ''}</span>
          </span>
        </button>`;
      }).join('') : `<div class="chat-vacio">${icon('search')}<p>${q ? 'No hay personas con ese nombre.' : 'Todavía no hay otros usuarios en el sistema.'}</p></div>`;
    } else if (E.pestana === 'brokers') {
      // Un chat separado por cada broker (con los avisos automáticos de sus Fichas)
      const lista = convs.filter((c) => c.tipo === 'broker' && coincide(c.nombre, (usuario(c.brokerId) || {}).usuario))
        .sort((a, b) => ((b.noLeidos ? 1 : 0) - (a.noLeidos ? 1 : 0)) || String(b.actualizadoEn || '').localeCompare(String(a.actualizadoEn || '')));
      html = lista.length ? `<p class="chat-sub-lista">Cada broker ve solo su chat con el equipo Comercial. Ahí le llegan los avisos de sus Fichas.</p>` + lista.map((c) => {
        const u = usuario(c.brokerId);
        const ult = c.ultimo;
        const esc2 = quienesEscriben(c.id);
        const sub = esc2.length ? '<em>escribiendo…</em>' : ult ? `${ult.autor === N.BOT.id ? `${icon('bell', 'i-xs')} ` : ult.autor === E.yo ? 'Vos: ' : ult.autor !== c.brokerId ? `${esc(nombreCorto(ult.autor))}: ` : ''}${esc(ult.texto)}` : 'Sin mensajes todavía';
        return `<button type="button" class="chat-item${c.noLeidos ? ' is-sin-leer' : ''}" role="listitem" data-abrir="${esc(c.id)}" title="${esc(textoPresencia(u))}">
          ${avatar(c.brokerId)}
          <span class="chat-item-cuerpo">
            <span class="chat-item-fila"><strong>${esc(c.nombre)}</strong>${ult ? `<time>${esc(fechaCorta(ult.fecha))}</time>` : `<small class="chat-estado-txt is-${N.colorDe(u ? u.estado : 'desconectado')}">${esc(N.etiquetaDe(u ? u.estado : 'desconectado'))}</small>`}</span>
            <span class="chat-item-fila"><span class="chat-item-sub">${sub}</span>${c.noLeidos ? `<span class="chat-badge">${c.noLeidos > 99 ? '99+' : c.noLeidos}</span>` : ''}</span>
          </span>
        </button>`;
      }).join('') : `<div class="chat-vacio">${icon('briefcase')}<p>${q ? 'No hay brokers con ese nombre.' : 'Todavía no hay brokers con usuario en el sistema.'}</p></div>`;
    } else {
      const grupos = convs.filter((c) => c.tipo === 'grupo' && coincide(c.nombre, c.descripcion)).sort((a, b) => String(b.actualizadoEn || '').localeCompare(String(a.actualizadoEn || '')));
      html = grupos.map((c) => {
        const esc2 = quienesEscriben(c.id);
        const ult = c.ultimo;
        const sub = esc2.length ? `<em>${esc(textoEscriben(esc2, true))}</em>` : ult ? `${ult.tipo === 'sistema' ? '' : `${esc(nombreCorto(ult.autor))}: `}${esc(ult.texto)}` : esc(c.descripcion || '');
        return `<button type="button" class="chat-item${c.noLeidos ? ' is-sin-leer' : ''}" role="listitem" data-abrir="${esc(c.id)}">
          ${avatarGrupo(c)}
          <span class="chat-item-cuerpo">
            <span class="chat-item-fila"><strong>${esc(c.nombre)}${c.puedoEscribir ? '' : ` <span class="chat-etq">Solo lectura</span>`}</strong>${ult ? `<time>${esc(fechaCorta(ult.fecha))}</time>` : ''}</span>
            <span class="chat-item-fila"><span class="chat-item-sub">${sub}</span>${c.noLeidos ? `<span class="chat-badge">${c.noLeidos > 99 ? '99+' : c.noLeidos}</span>` : ''}</span>
          </span>
        </button>`;
      }).join('') || `<div class="chat-vacio">${icon('users')}<p>${q ? 'No hay grupos con ese nombre.' : E.admin ? 'Todavía no hay grupos de trabajo.' : 'Todavía no te sumaron a ningún grupo. Los grupos los crea Dirección.'}</p>${E.admin && !q ? `<button type="button" class="btn btn-sm btn-primary" data-c="nuevo-grupo">${icon('plus', 'i-sm')} Crear grupo</button>` : ''}</div>`;
      if (E.admin && grupos.length) html += `<button type="button" class="chat-item chat-item-nuevo" data-c="nuevo-grupo">${icon('plus')}<span>Nuevo grupo de trabajo</span></button>`;
    }
    R.lista.innerHTML = html;
  }

  /* ---------- Conversación ---------- */
  function convActual() {
    if (!E.convId) return null;
    const c = E.convs.get(E.convId);
    if (c) return c;
    if (E.para) return { id: E.convId, tipo: 'directo', miembros: [{ userId: E.yo, rol: 'miembro' }, { userId: E.para, rol: 'miembro' }], seq: 0, lecturas: {}, puedoEscribir: true, nueva: true };
    return null;
  }
  function pintarConv(conMensajes = true) {
    const c = convActual();
    if (!c) { volverALista(); return; }
    R.vLista.hidden = true; R.vConv.hidden = false;
    const grupo = c.tipo === 'grupo';
    const canal = c.tipo === 'broker';
    const otro = grupo ? null : otroEn(c);
    const u = otro ? usuario(otro) : null;
    const esc2 = quienesEscriben(c.id);
    const online = grupo ? c.miembros.filter((m) => m.userId !== E.yo && (usuario(m.userId) || {}).estado === 'activo').length : 0;
    const sub = esc2.length ? `<em>${esc(textoEscriben(esc2, grupo || (canal && !E.broker)))}</em>` : grupo ? esc(`${c.miembros.length} integrantes · ${online} ${online === 1 ? 'activo' : 'activos'} ahora`)
      : canal && E.broker ? esc(`${textoPresencia(u)} · canal privado`) : canal ? esc(`Broker · ${textoPresencia(u)}`) : esc(textoPresencia(u));
    R.cabConv.innerHTML = `
      ${E.broker ? '' : `<button type="button" class="chat-ib" data-c="volver" title="Volver (Esc)" aria-label="Volver a la lista">${icon('chevron-left')}</button>`}
      <button type="button" class="chat-conv-titulo" data-c="info" aria-expanded="${E.info}" title="${grupo ? 'Ver integrantes' : canal ? 'Sobre este canal' : 'Ver datos de contacto'}">
        ${grupo ? avatarGrupo(c, 'is-sm') : avatarDe(otro, 'is-sm')}
        <span><strong>${esc(tituloConv(c))}</strong><small>${sub}</small></span>
      </button>
      <div class="chat-cab-acc">
        ${grupo && E.admin ? `<button type="button" class="chat-ib" data-c="editar-grupo" title="Editar grupo" aria-label="Editar grupo">${icon('edit')}</button>` : ''}
        ${E.broker ? `<button type="button" class="chat-ib" data-c="sonido" title="${E.sonido ? 'Silenciar avisos' : 'Activar sonido de avisos'}" aria-label="${E.sonido ? 'Silenciar avisos' : 'Activar sonido'}">${icon(E.sonido ? 'volume' : 'volume-off')}</button>` : ''}
        <button type="button" class="chat-ib" data-c="cerrar" title="Cerrar" aria-label="Cerrar chat">${icon('x')}</button>
      </div>`;
    R.info.hidden = !E.info;
    if (E.info && canal) {
      R.info.innerHTML = E.broker
        ? `<p class="chat-info-desc">${icon('lock', 'i-sm')} Canal privado entre vos y el equipo Comercial. Nadie más lo ve: ni otros brokers ni el resto de la empresa.</p><p class="chat-info-desc">${icon('bell', 'i-sm')} Acá te llegan los avisos automáticos de cada cambio de estado de tus Fichas.</p>`
        : `<dl class="chat-info-dl"><dt>Broker</dt><dd>${esc(c.nombre)}</dd><dt>Usuario</dt><dd class="mono">${esc((u || {}).usuario || '')}</dd><dt>Estado</dt><dd><i class="chat-punto is-${N.colorDe(u ? u.estado : 'desconectado')}"></i> ${esc(textoPresencia(u))}</dd><dt>Quiénes lo ven</dt><dd>El broker y el equipo Comercial. El broker ve las respuestas como «Equipo Comercial».</dd></dl>`;
    } else if (E.info) {
      R.info.innerHTML = grupo
        ? `${c.descripcion ? `<p class="chat-info-desc">${esc(c.descripcion)}</p>` : ''}<ul>${c.miembros.slice().sort((a, b) => N.ordenDe((usuario(a.userId) || {}).estado) - N.ordenDe((usuario(b.userId) || {}).estado)).map((m) => {
          const x = usuario(m.userId);
          return `<li>${avatar(m.userId, 'is-xs')}<span><strong>${esc(m.userId === E.yo ? `${nombre(m.userId)} (vos)` : nombre(m.userId))}</strong><small>${esc(textoPresencia(x))}</small></span>${m.rol === 'lector' ? '<span class="chat-etq">Solo lectura</span>' : ''}</li>`;
        }).join('')}</ul>`
        : u ? `<dl class="chat-info-dl"><dt>Área</dt><dd>${esc(u.area || '—')}</dd><dt>Rol en el sistema</dt><dd>${esc(u.rolNombre || '')}</dd><dt>Usuario</dt><dd class="mono">${esc(u.usuario || '')}</dd><dt>Estado</dt><dd><i class="chat-punto is-${N.colorDe(u.estado)}"></i> ${esc(textoPresencia(u))}</dd></dl>` : '';
    }
    // Indicador de «escribiendo» debajo de los mensajes
    R.escribe.innerHTML = esc2.length ? `<span class="chat-puntos"><i></i><i></i><i></i></span> ${esc(grupo ? textoEscriben(esc2, true) : `${nombreCorto(esc2[0])} está escribiendo…`)}` : '';
    const puede = c.puedoEscribir !== false && E.conexion !== 'sesion';
    R.compositor.hidden = !puede || !!grab;
    R.grabando.hidden = !grab;
    R.soloLectura.hidden = puede;
    R.soloLectura.innerHTML = `${icon('eye', 'i-sm')} ${c.puedoEscribir === false ? 'En este grupo solo podés leer. Dirección define quién escribe.' : 'La sesión terminó.'}`;
    actualizarAccion();
    if (conMensajes) pintarMensajes(c);
  }

  function tildes(m, c) {
    if (m._estado === 'enviando') return `<span class="chat-tilde" title="Enviando">${icon('clock')}</span>`;
    if (m._estado === 'error') return `<span class="chat-tilde is-error" title="No se envió">${icon('alert')}</span>`;
    const otros = c.tipo === 'broker' && !E.broker ? [{ userId: c.brokerId }] : c.miembros.filter((x) => x.userId !== E.yo);
    const vistos = otros.filter((x) => ((c.lecturas || {})[x.userId] || 0) >= m.seq).length;
    const todos = otros.length > 0 && vistos === otros.length;
    const titulo = todos ? (c.tipo === 'grupo' ? 'Leído por todos' : 'Leído') : c.tipo === 'grupo' && vistos ? `Leído por ${vistos} de ${otros.length}` : 'Enviado';
    return `<span class="chat-tilde${todos ? ' is-leido' : ''}" title="${esc(titulo)}">${icon(vistos ? 'checks' : 'check')}</span>`;
  }
  function adjuntoHtml(a) {
    if (!a) return '';
    E.adjuntos.set(a.id, a);
    if (a.subiendo) return `<div class="chat-archivo is-subiendo">${icon(a.clase === 'audio' ? 'mic' : a.clase === 'imagen' ? 'image' : 'file')}<div><strong>${esc(a.nombre)}</strong><small>Enviando · ${esc(N.tamanoTexto(a.tamano))}</small></div><span class="chat-spinner"></span></div>`;
    const src = E.t.urlSync(a.id);
    if (a.clase === 'imagen') return `<button type="button" class="chat-img" data-c="ver-img" data-adj="${esc(a.id)}" aria-label="Ver imagen ${esc(a.nombre)}"><img alt="${esc(a.nombre)}" loading="lazy" ${src ? `src="${esc(src)}"` : `data-adj-src="${esc(a.id)}"`}></button>`;
    if (a.clase === 'audio') {
      const sonando = audio.id === a.id && audio.el && !audio.el.paused;
      return `<div class="chat-audio" data-audio="${esc(a.id)}"><button type="button" class="chat-audio-play" data-c="play" data-adj="${esc(a.id)}" aria-label="${sonando ? 'Pausar' : 'Reproducir'} nota de voz">${icon(sonando ? 'pause' : 'play')}</button><span class="chat-audio-barra"><span style="width:${audio.id === a.id ? audio.pct : 0}%"></span></span><span class="chat-audio-tiempo">${N.duracionTexto(a.duracion)}</span>${icon('mic', 'i-sm chat-audio-mic')}</div>`;
    }
    const ext = (String(a.nombre).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'archivo';
    return `<div class="chat-archivo">${icon('file')}<div><strong title="${esc(a.nombre)}">${esc(a.nombre)}</strong><small>${esc(ext.toUpperCase())} · ${esc(N.tamanoTexto(a.tamano))}</small></div>
      ${a.mime === 'application/pdf' ? `<button type="button" class="chat-ib" data-c="abrir-adj" data-adj="${esc(a.id)}" title="Ver" aria-label="Ver ${esc(a.nombre)}">${icon('eye')}</button>` : ''}
      <button type="button" class="chat-ib" data-c="bajar" data-adj="${esc(a.id)}" title="Descargar" aria-label="Descargar ${esc(a.nombre)}">${icon('download')}</button></div>`;
  }
  /** Aviso automático de una Ficha (plantilla fija): Afiliado, CUIT, Nuevo Estado con color y, si corresponde, Motivo / Detalle. */
  function htmlBot(m) {
    const f = m.ficha || {};
    const e = f.estado || {};
    const fila = (k, v) => `<div class="chat-bot-fila"><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
    const motivo = f.motivo ? `${esc(f.motivo)}${f.comentario ? `<span class="chat-bot-det">${esc(f.comentario)}</span>` : `<span class="chat-bot-det is-std">${esc(f.detalle || '')}</span>`}` : '';
    const cuerpo = f.estado
      ? `<dl>${fila('Afiliado', esc(f.afiliado || ''))}${fila('CUIT', `<span class="mono">${esc(f.cuit || '')}</span>`)}${fila('Nuevo Estado', `<span class="chat-bot-estado is-${esc(e.color || 'azul')}"><i></i>${esc(e.etiqueta || '')}</span>`)}${motivo ? fila('Motivo / Detalle', motivo) : ''}</dl>`
      : `<p class="chat-msj-texto">${enlazar(m.texto || '')}</p>`;
    return `<div class="chat-bot is-${esc(e.color || 'azul')}" data-id="${esc(m.id)}">
      <header>${icon('bell', 'i-sm')}<strong>Aviso automático</strong>${f.numero ? `<span class="mono">Ficha ${esc(f.numero)}</span>` : ''}<time datetime="${esc(m.fecha)}">${hora(m.fecha)}</time></header>
      ${cuerpo}
      ${f.fichaId ? `<button type="button" class="chat-bot-ver" data-c="ver-ficha" data-ficha="${esc(f.fichaId)}">${icon('eye', 'i-sm')} Ver Ficha</button>` : ''}
    </div>`;
  }
  function htmlMensaje(m, prev, c) {
    if (m.tipo === 'sistema') return `<div class="chat-sistema">${esc(m.eliminado ? 'Mensaje eliminado' : m.texto)}</div>`;
    if (m.tipo === 'bot') return htmlBot(m);
    const mio = m.autor === E.yo;
    const seguido = prev && prev.tipo !== 'sistema' && prev.tipo !== 'bot' && prev.autor === m.autor && Date.parse(m.fecha) - Date.parse(prev.fecha) < 5 * 60000;
    const conNombre = c.tipo === 'grupo' || (c.tipo === 'broker' && !E.broker && m.autor !== c.brokerId); // el equipo ve quién de sus compañeros respondió
    const autor = conNombre && !mio && !seguido ? `<span class="chat-msj-autor" style="color:${colorPersona(m.autor)}">${esc(nombre(m.autor))}</span>` : '';
    const cuerpo = m.eliminado
      ? `<p class="chat-msj-texto is-eliminado">${icon('x', 'i-sm')} ${mio ? 'Eliminaste este mensaje' : 'Mensaje eliminado'}</p>`
      : `${adjuntoHtml(m.adjunto)}${m.texto ? `<p class="chat-msj-texto">${enlazar(m.texto)}</p>` : ''}`;
    const borrable = mio && !m.eliminado && !m._estado && Date.now() - Date.parse(m.fecha) < 60 * 60000;
    return `<div class="chat-msj${mio ? ' es-mio' : ''}${seguido ? ' es-seguido' : ''}${m._estado ? ` is-${m._estado}` : ''}" data-id="${esc(m.id)}">
      ${autor}<div class="chat-msj-globo">${cuerpo}<span class="chat-msj-meta"><time datetime="${esc(m.fecha)}">${hora(m.fecha)}</time>${mio && !m.eliminado ? tildes(m, c) : ''}</span></div>
      ${borrable ? `<button type="button" class="chat-msj-borrar" data-c="borrar" data-id="${esc(m.id)}" title="Eliminar para todos" aria-label="Eliminar mensaje">${icon('trash', 'i-sm')}</button>` : ''}
      ${m._estado === 'error' ? `<button type="button" class="chat-reintentar" data-c="reintentar" data-tmp="${esc(m.tmp)}">${icon('refresh', 'i-sm')} Reintentar</button>` : ''}
    </div>`;
  }
  function cercaDelFinal() { const el = R.mensajes; return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80; }
  function pintarMensajes(c) {
    const el = R.mensajes;
    const h = E.hist.get(c.id);
    const abajo = cercaDelFinal() || el.dataset.conv !== c.id;
    const alto = el.scrollHeight; const desde = el.scrollTop;
    if (!h || (h.cargando && !h.lista.length)) { el.innerHTML = `<div class="chat-cargando"><span class="chat-spinner"></span> Cargando mensajes…</div>`; el.dataset.conv = c.id; return; }
    const vacio = c.tipo === 'grupo' ? 'Todavía no hay mensajes en el grupo.' : c.tipo === 'broker' ? (E.broker ? 'Escribile al equipo Comercial: te responden por acá. También vas a ver los avisos de tus Fichas.' : `Todavía no hay mensajes con ${esc(c.nombre)}.`) : `Empezá la conversación con ${esc(nombreCorto(N.otroDe(c, E.yo)))}.`;
    let html = h.completo ? (h.lista.length ? '' : `<div class="chat-vacio chat-vacio-conv">${icon('message')}<p>${vacio}</p></div>`)
      : `<button type="button" class="chat-mas" data-c="mas">${h.cargando ? '<span class="chat-spinner"></span> Cargando…' : 'Ver mensajes anteriores'}</button>`;
    let prev = null; let dia = '';
    const marca = E.marcaNuevos && E.marcaNuevos.conv === c.id ? E.marcaNuevos : null;
    let marcaPuesta = false;
    h.lista.forEach((m) => {
      const d = diaClave(new Date(m.fecha));
      if (d !== dia) { dia = d; html += `<div class="chat-dia"><span>${esc(diaLargo(m.fecha))}</span></div>`; prev = null; }
      if (marca && !marcaPuesta && m.seq >= marca.desde && m.autor !== E.yo) { html += `<div class="chat-nuevos"><span>${marca.n} ${marca.n === 1 ? 'mensaje nuevo' : 'mensajes nuevos'}</span></div>`; marcaPuesta = true; }
      html += htmlMensaje(m, prev, c);
      prev = m;
    });
    const mismaConv = el.dataset.conv === c.id;
    el.innerHTML = html;
    el.dataset.conv = c.id;
    hidratar(el);
    if (!mismaConv || abajo) el.scrollTop = el.scrollHeight;
    else if (h.prepend) { el.scrollTop = el.scrollHeight - alto + desde; }
    else el.scrollTop = desde;
    h.prepend = false;
  }
  /** En la demostración, las imágenes se leen del navegador. */
  function hidratar(el) {
    el.querySelectorAll('img[data-adj-src]').forEach((img) => {
      const id = img.dataset.adjSrc;
      img.removeAttribute('data-adj-src');
      E.t.url(id).then((u) => { img.src = u; }).catch(() => { img.closest('.chat-img').classList.add('is-perdida'); img.alt = 'Imagen no disponible en este navegador'; });
    });
  }

  async function cargarHistorial(convId, antes, reemplazar) {
    let h = E.hist.get(convId);
    if (!h) { h = { lista: [], completo: false, cargando: false }; E.hist.set(convId, h); }
    if (h.cargando) return;
    h.cargando = true;
    programarPintar(true);
    try {
      const r = await E.t.historial(convId, antes);
      if (r.conv) E.convs.set(convId, r.conv);
      const pend = h.lista.filter((m) => m._estado);
      if (reemplazar) h.lista = r.mensajes.concat(pend);
      else {
        const ids = new Set(h.lista.map((m) => m.id));
        h.lista = r.mensajes.filter((m) => !ids.has(m.id)).concat(h.lista);
        if (antes) h.prepend = true;
      }
      h.completo = !!r.completo;
    } catch (e) {
      if (e.status === 404) { E.convs.delete(convId); E.hist.delete(convId); if (E.convId === convId) volverALista(); }
      else ui.toast(`No se pudieron cargar los mensajes: ${e.message}`, 'warn');
    } finally {
      h.cargando = false;
      programarPintar(true);
      if (E.convId === convId && !antes) setTimeout(() => marcarLeido(convId), 50);
    }
  }

  function abrirConv(id, para) {
    if (E.convId && R.texto.value.trim()) E.borradores.set(E.convId, R.texto.value);
    E.convId = id; E.para = para || null; E.info = false; E.menu = false;
    const c = E.convs.get(id);
    E.marcaNuevos = c && c.noLeidos ? { conv: id, desde: (c.leido || 0) + 1, n: c.noLeidos } : null; // separador «N mensajes nuevos»
    R.mensajes.dataset.conv = '';
    R.texto.value = E.borradores.get(id) || '';
    autoAltura();
    if (E.convs.has(id) && !E.hist.has(id)) cargarHistorial(id);
    else if (!E.hist.has(id)) E.hist.set(id, { lista: [], completo: true, cargando: false });
    pintarTodo();
    marcarLeido(id);
    setTimeout(() => { if (!R.compositor.hidden) R.texto.focus(); }, 30);
  }
  function volverALista() {
    if (E.broker) { if (E.convId !== E.canal) { E.convId = E.canal; pintarTodo(); } else alternarPanel(false); return; }
    if (E.convId && R.texto.value.trim()) E.borradores.set(E.convId, R.texto.value); else if (E.convId) E.borradores.delete(E.convId);
    if (grab) detenerGrabacion(false);
    E.convId = null; E.para = null; E.info = false;
    R.mensajes.dataset.conv = '';
    pintarTodo();
    setTimeout(() => R.buscar && R.buscar.focus({ preventScroll: true }), 20);
  }
  function marcarLeido(convId) {
    const c = E.convs.get(convId);
    if (!c || !E.abierto || E.convId !== convId || doc.hidden) return;
    if ((c.leido || 0) >= (c.seq || 0)) return;
    E.t.enviar({ t: 'leido', conv: convId, seq: c.seq });
    c.leido = c.seq; c.noLeidos = 0;
    actualizarTotal();
  }

  /* ---------- Envío ---------- */
  let contTmp = 0;
  const nuevoTmp = () => `tmp_${Date.now().toString(36)}_${(contTmp += 1)}`;
  function destino() {
    const c = E.convs.get(E.convId);
    return c ? { conv: c.id } : { para: E.para };
  }
  function agregarLocal(msg) {
    let h = E.hist.get(E.convId);
    if (!h) { h = { lista: [], completo: true, cargando: false }; E.hist.set(E.convId, h); }
    h.lista.push(msg);
    E.pendientes.set(msg.tmp, msg);
    R.mensajes.scrollTop = R.mensajes.scrollHeight;
    programarPintar(true);
    setTimeout(() => { if (msg._estado === 'enviando' && !msg.adjunto) marcarError(msg.tmp); }, 15000);
  }
  function marcarError(tmp) {
    const m = E.pendientes.get(tmp);
    if (m) { m._estado = 'error'; if (m.adjunto) m.adjunto.subiendo = false; programarPintar(true); }
  }
  function enviarTexto() {
    const texto = N.limpiarTexto(R.texto.value);
    if (!texto || !E.convId) return;
    const tmp = nuevoTmp();
    E.marcaNuevos = null;
    const msg = { id: tmp, tmp, autor: E.yo, tipo: 'texto', texto, fecha: new Date().toISOString(), _estado: 'enviando', _destino: destino(), _conv: E.convId };
    agregarLocal(msg);
    if (!E.t.enviar(Object.assign({ t: 'mensaje', texto, tmp }, msg._destino))) marcarError(tmp);
    R.texto.value = '';
    E.borradores.delete(E.convId);
    autoAltura();
    actualizarAccion();
    R.texto.focus();
  }
  function reintentar(tmp) {
    const m = E.pendientes.get(tmp);
    if (!m) return;
    m._estado = 'enviando';
    programarPintar(true);
    if (m._archivo) { const h = E.hist.get(m._conv); if (h) h.lista = h.lista.filter((x) => x !== m); E.pendientes.delete(tmp); enviarArchivo(m._archivo, m._extra); return; }
    if (!E.t.enviar(Object.assign({ t: 'mensaje', texto: m.texto, tmp }, m._destino))) marcarError(tmp);
    setTimeout(() => { if (m._estado === 'enviando') marcarError(tmp); }, 15000);
  }
  function claseDe(file) { return /^image\//.test(file.type) ? 'imagen' : /^audio\//.test(file.type) ? 'audio' : 'archivo'; }
  async function enviarArchivo(file, extra = {}) {
    if (!E.convId) return;
    const max = E.config.archivoMB * 1024 * 1024;
    if (file.size > max) { ui.toast(`«${file.name}» supera los ${E.config.archivoMB} MB permitidos.`, 'warn'); return; }
    if (!file.size) { ui.toast(`«${file.name}» está vacío.`, 'warn'); return; }
    const tmp = nuevoTmp();
    const dest = destino();
    const msg = { id: tmp, tmp, autor: E.yo, tipo: claseDe(file), texto: '', fecha: new Date().toISOString(), _estado: 'enviando', _destino: dest, _conv: E.convId, _archivo: file, _extra: extra, adjunto: { id: tmp, nombre: file.name, tamano: file.size, clase: claseDe(file), subiendo: true } };
    agregarLocal(msg);
    try {
      const adj = await E.t.subir(file, extra);
      msg.adjunto = Object.assign({}, adj, { subiendo: true });
      if (!E.t.enviar(Object.assign({ t: 'mensaje', adjunto: adj.id, tmp }, dest))) throw new Error('Sin conexión con el servidor.');
      setTimeout(() => { if (msg._estado === 'enviando') marcarError(tmp); }, 15000);
    } catch (e) {
      marcarError(tmp);
      ui.toast(e.message, 'warn');
    }
  }
  function enviarArchivos(lista) { Array.from(lista || []).slice(0, 10).forEach((f) => enviarArchivo(f)); }

  /* ---------- Notas de voz ---------- */
  let grab = null;
  async function iniciarGrabacion() {
    const sinMicSimulador = 'En el simulador, el visor no deja usar el micrófono. Las notas de voz se graban en el sistema instalado; acá podés enviar texto, fotos y documentos.';
    if (!root.navigator.mediaDevices || !root.navigator.mediaDevices.getUserMedia || !root.MediaRecorder) { ui.toast(datos.simulador ? sinMicSimulador : 'Este navegador no permite grabar notas de voz.', 'warn'); return; }
    let stream;
    try { stream = await root.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) {
      ui.toast(datos.simulador ? sinMicSimulador : e && e.name === 'NotAllowedError' ? 'Para grabar notas de voz, permití el uso del micrófono en el navegador.' : 'No se encontró un micrófono disponible.', 'warn');
      return;
    }
    const tipos = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
    const mime = tipos.find((t) => root.MediaRecorder.isTypeSupported && root.MediaRecorder.isTypeSupported(t)) || '';
    let rec;
    try { rec = new root.MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); } catch (e) { stream.getTracks().forEach((t) => t.stop()); ui.toast('No se pudo empezar a grabar.', 'warn'); return; }
    grab = { rec, stream, partes: [], inicio: Date.now(), enviar: false, conv: E.convId };
    rec.ondataavailable = (e) => { if (e.data && e.data.size) grab.partes.push(e.data); };
    rec.onstop = () => {
      const g = grab; grab = null;
      g.stream.getTracks().forEach((t) => t.stop());
      clearInterval(g.reloj);
      if (g.enviar && E.convId === g.conv) {
        const dur = (Date.now() - g.inicio) / 1000;
        const tipo = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const ext = /ogg/.test(tipo) ? 'ogg' : /mp4|m4a|aac/.test(tipo) ? 'm4a' : 'webm';
        if (dur < 1) ui.toast('La nota de voz es muy corta: mantené la grabación al menos un segundo.', 'warn');
        else {
          const d = new Date();
          enviarArchivo(new root.File(g.partes, `nota-de-voz-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.${ext}`, { type: tipo }), { duracion: Math.min(dur, E.config.audioSeg) });
        }
      }
      programarPintar();
    };
    rec.start(250);
    grab.reloj = setInterval(() => {
      const s = (Date.now() - grab.inicio) / 1000;
      R.recTiempo.textContent = N.duracionTexto(s);
      if (s >= E.config.audioSeg) { ui.toast(`Las notas de voz pueden durar hasta ${Math.round(E.config.audioSeg / 60)} minutos: se envió la grabación.`); detenerGrabacion(true); }
    }, 250);
    R.recTiempo.textContent = '0:00';
    R.compositor.hidden = true; R.grabando.hidden = false;
    E.t.enviar({ t: 'escribiendo', conv: E.convId });
  }
  function detenerGrabacion(enviar) {
    if (!grab) return;
    grab.enviar = enviar;
    try { grab.rec.stop(); } catch (e) { /* ya detenida */ }
    R.grabando.hidden = true;
    R.compositor.hidden = false;
  }

  /* ---------- Reproductor de notas de voz (uno a la vez) ---------- */
  const audio = { el: null, id: null, pct: 0 };
  async function reproducir(id) {
    if (audio.id === id && audio.el) { if (audio.el.paused) audio.el.play().catch(() => {}); else audio.el.pause(); return; }
    if (audio.el) { audio.el.pause(); audio.el = null; }
    let url;
    try { url = await E.t.url(id); } catch (e) { ui.toast(e.message, 'warn'); return; }
    const a = new root.Audio(url);
    Object.assign(audio, { el: a, id, pct: 0 });
    const meta = E.adjuntos.get(id) || {};
    const ui2 = () => {
      const caja = R.raiz.querySelector(`[data-audio="${CSS.escape(id)}"]`);
      if (!caja) return;
      const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : meta.duracion || 0;
      audio.pct = dur ? Math.min(100, (a.currentTime / dur) * 100) : 0;
      caja.querySelector('.chat-audio-barra span').style.width = `${audio.pct}%`;
      caja.querySelector('.chat-audio-tiempo').textContent = N.duracionTexto(a.paused && !a.currentTime ? dur : a.currentTime);
      const b = caja.querySelector('.chat-audio-play');
      b.innerHTML = icon(a.paused ? 'play' : 'pause');
      b.setAttribute('aria-label', `${a.paused ? 'Reproducir' : 'Pausar'} nota de voz`);
      caja.classList.toggle('is-sonando', !a.paused);
    };
    ['timeupdate', 'play', 'pause'].forEach((ev) => a.addEventListener(ev, ui2));
    a.addEventListener('ended', () => { a.currentTime = 0; audio.pct = 0; ui2(); audio.el = null; audio.id = null; });
    a.play().catch(() => ui.toast('No se pudo reproducir la nota de voz en este navegador.', 'warn'));
  }

  /* ---------- Imágenes y descargas ---------- */
  async function verImagen(id) {
    const a = E.adjuntos.get(id) || { nombre: 'imagen' };
    let url;
    try { url = await E.t.url(id); } catch (e) { ui.toast(e.message, 'warn'); return; }
    R.visor.innerHTML = `<div class="chat-visor-barra"><span>${esc(a.nombre)}</span><button type="button" class="chat-ib" data-c="bajar-visor" data-adj="${esc(id)}" title="Descargar" aria-label="Descargar">${icon('download')}</button><button type="button" class="chat-ib" data-c="cerrar-visor" title="Cerrar (Esc)" aria-label="Cerrar">${icon('x')}</button></div><img src="${esc(url)}" alt="${esc(a.nombre)}">`;
    R.visor.hidden = false;
    R.visor.querySelector('[data-c="cerrar-visor"]').focus();
  }
  async function bajar(id, abrir) {
    const a = E.adjuntos.get(id) || { nombre: 'archivo' };
    // En el simulador de claude.ai, el visor guarda el archivo (la página no puede descargar directo)
    if (SALUD.descargas && E.t.blob) {
      try { await SALUD.descargas.save({ filename: a.nombre, data: await E.t.blob(id) }); } catch (e) {
        if (!e || e.code !== 'declined') ui.toast(e && e.code === 'rejected_extension' ? 'Este visor no permite descargar ese tipo de archivo; en el sistema instalado se descarga sin problema.' : (e && e.message) || 'No se pudo descargar el archivo.', 'warn');
      }
      return;
    }
    let url;
    try { url = await E.t.url(id); } catch (e) { ui.toast(e.message, 'warn'); return; }
    const link = doc.createElement('a');
    link.href = abrir || !url.startsWith('/api/') ? url : `${url}?descargar=1`;
    if (abrir) { link.target = '_blank'; link.rel = 'noopener'; } else link.download = a.nombre;
    doc.body.appendChild(link); link.click(); link.remove();
  }

  /* ---------- Administración de grupos (solo el Administrador Principal) ---------- */
  async function administrarGrupos() {
    let grupos;
    try { grupos = await E.t.grupos.listar(); } catch (e) { ui.toast(e.message, 'warn'); return; }
    grupos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    ui.modal({
      title: 'Grupos de trabajo del chat',
      sub: 'Solo el Administrador Principal crea, edita y elimina grupos. El resto de los usuarios ve los grupos que integra y participa.',
      size: 'wide',
      noFooter: true,
      body: `<div class="chat-adm">
        <div class="chat-adm-barra"><span class="muted small">${grupos.length} ${grupos.length === 1 ? 'grupo' : 'grupos'}</span><button type="button" class="btn btn-sm btn-primary" data-g="nuevo">${icon('plus', 'i-sm')} Nuevo grupo</button></div>
        ${grupos.length ? `<ul class="chat-adm-lista">${grupos.map((g) => `<li>
          ${avatarGrupo(g)}
          <div><strong>${esc(g.nombre)}</strong><small>${esc(g.descripcion || 'Sin descripción')}</small><small>${g.miembros.length} integrantes${g.miembros.some((m) => m.rol === 'lector') ? ` · ${g.miembros.filter((m) => m.rol === 'lector').length} solo lectura` : ''} · ${g.mensajes || 0} mensajes</small></div>
          <span class="chat-adm-caras">${g.miembros.slice(0, 5).map((m) => avatar(m.userId, 'is-xs')).join('')}${g.miembros.length > 5 ? `<span class="chat-adm-mas">+${g.miembros.length - 5}</span>` : ''}</span>
          <button type="button" class="btn btn-icon btn-sm btn-ghost" data-g="editar" data-id="${esc(g.id)}" title="Editar" aria-label="Editar ${esc(g.nombre)}">${icon('edit', 'i-sm')}</button>
          <button type="button" class="btn btn-icon btn-sm btn-ghost" data-g="eliminar" data-id="${esc(g.id)}" title="Eliminar" aria-label="Eliminar ${esc(g.nombre)}">${icon('trash', 'i-sm')}</button>
        </li>`).join('')}</ul>` : `<div class="empty">${icon('users')}<p>Todavía no hay grupos. Creá el primero: por ejemplo Credenciales, Autorizaciones, Recepción o Auditoría.</p></div>`}
      </div>`,
      onMount(d) {
        d.querySelector('.chat-adm').addEventListener('click', async (e) => {
          const b = e.target.closest('[data-g]');
          if (!b) return;
          const g = grupos.find((x) => x.id === b.dataset.id);
          if (b.dataset.g === 'nuevo') formGrupo(null);
          if (b.dataset.g === 'editar') formGrupo(g);
          if (b.dataset.g === 'eliminar') {
            const ok = await ui.confirm({ title: `Eliminar el grupo «${g.nombre}»`, message: `Deja de aparecer para sus ${g.miembros.length} integrantes. El historial queda guardado en el servidor por si hace falta para una auditoría.`, confirmLabel: 'Eliminar grupo', danger: true });
            if (!ok) { administrarGrupos(); return; }
            try { await E.t.grupos.eliminar(g.id); ui.toast(`Grupo «${g.nombre}» eliminado.`); } catch (err) { ui.toast(err.message, 'warn'); }
            administrarGrupos();
          }
        });
      }
    });
  }
  /** Alta o edición de un grupo. «previo»: lo que se había cargado, si el guardado falló. */
  function formGrupo(g, previo) {
    const nuevo = !g;
    const base = Object.assign({ nombre: '', descripcion: '', color: 'turquesa', icono: 'grupo', miembros: [{ userId: E.yo, rol: 'miembro' }] }, g || {}, previo || {});
    const rolDe = new Map(base.miembros.map((m) => [m.userId, m.rol]));
    const gente = Array.from(E.usuarios.values()).filter((u) => u.activo !== false).sort((a, b) => (a.id === E.yo ? -1 : b.id === E.yo ? 1 : 0) || String(a.area || '').localeCompare(String(b.area || ''), 'es') || a.nombre.localeCompare(b.nombre, 'es'));
    ui.modal({
      title: nuevo ? 'Nuevo grupo de trabajo' : `Editar «${g.nombre}»`,
      size: 'wide',
      submitLabel: nuevo ? 'Crear grupo' : 'Guardar cambios',
      footLeft: `<button type="button" class="btn btn-ghost btn-sm" data-g="volver">${icon('chevron-left', 'i-sm')} Grupos</button>`,
      body: `<div class="chat-gform">
        ${nuevo ? `<div class="chat-sugeridos"><span class="muted small">Sugeridos:</span>${N.GRUPOS_SUGERIDOS.map((s, i) => `<button type="button" class="chip" data-g="sugerido" data-i="${i}">${icon(ICONOS[s.icono], 'i-sm')} ${esc(s.nombre)}</button>`).join('')}</div>` : ''}
        <div class="form-grid">
          <div class="field"><label for="cg-nombre">Nombre del grupo<span class="req">*</span></label><input class="input" id="cg-nombre" name="nombre" required maxlength="${N.LIMITES.nombreGrupo}" value="${esc(base.nombre)}" placeholder="Ej.: Autorizaciones"></div>
          <div class="field"><label for="cg-desc">Descripción</label><input class="input" id="cg-desc" name="descripcion" maxlength="${N.LIMITES.descripcionGrupo}" value="${esc(base.descripcion || '')}" placeholder="Para qué se usa el grupo"></div>
          <div class="field"><span class="label">Ícono</span><div class="chat-opciones">${Object.entries(N.ICONOS_GRUPO).map(([k, t]) => `<label class="chat-op" title="${esc(t)}"><input type="radio" name="icono" value="${k}"${base.icono === k ? ' checked' : ''}><span>${icon(ICONOS[k])}</span></label>`).join('')}</div></div>
          <div class="field"><span class="label">Color</span><div class="chat-opciones">${N.COLORES_GRUPO.map((k) => `<label class="chat-op chat-op-color" title="${esc(k)}"><input type="radio" name="color" value="${k}"${base.color === k ? ' checked' : ''}><span style="--c:${COLORES[k]}"></span></label>`).join('')}</div></div>
        </div>
        <div class="chat-gm-cab"><span class="label">Integrantes</span><span class="chat-gm-cuenta"></span>
          <input class="input input-sm" type="search" data-g="filtro" placeholder="Buscar persona o área" aria-label="Buscar integrante">
          <button type="button" class="btn btn-ghost btn-sm" data-g="todos">Todos</button><button type="button" class="btn btn-ghost btn-sm" data-g="ninguno">Ninguno</button></div>
        <ul class="chat-gm">${gente.map((u) => `<li data-busca="${esc(`${u.nombre} ${u.area || ''} ${u.rolNombre || ''}`.toLowerCase())}">
          <label class="check"><input type="checkbox" name="miembro" value="${esc(u.id)}"${rolDe.has(u.id) ? ' checked' : ''}>${avatar(u.id, 'is-xs')}<span><strong>${esc(u.nombre)}${u.id === E.yo ? ' (vos)' : ''}</strong><small>${esc(subtituloPersona(u))}</small></span></label>
          <select class="select select-sm" data-rol="${esc(u.id)}" aria-label="Permiso de ${esc(u.nombre)}"><option value="miembro"${rolDe.get(u.id) !== 'lector' ? ' selected' : ''}>Lee y escribe</option><option value="lector"${rolDe.get(u.id) === 'lector' ? ' selected' : ''}>Solo lectura</option></select>
        </li>`).join('')}</ul>
        <p class="muted small">«Solo lectura» sirve para grupos de avisos: esas personas ven los mensajes pero no escriben. Los cambios se avisan dentro del grupo.</p>
      </div>`,
      onMount(d) {
        const cuenta = () => { const n = d.querySelectorAll('input[name="miembro"]:checked').length; d.querySelector('.chat-gm-cuenta').textContent = `${n} ${n === 1 ? 'elegido' : 'elegidos'}`; };
        cuenta();
        d.querySelector('.chat-gform').addEventListener('change', cuenta);
        d.querySelector('[data-g="filtro"]').addEventListener('input', (e) => {
          const q = e.target.value.trim().toLowerCase();
          d.querySelectorAll('.chat-gm li').forEach((li) => { li.hidden = !!q && !li.dataset.busca.includes(q); });
        });
        d.addEventListener('click', (e) => {
          const b = e.target.closest('[data-g]');
          if (!b) return;
          if (b.dataset.g === 'todos' || b.dataset.g === 'ninguno') { d.querySelectorAll('.chat-gm li:not([hidden]) input[name="miembro"]').forEach((c) => { c.checked = b.dataset.g === 'todos'; }); cuenta(); }
          if (b.dataset.g === 'volver') administrarGrupos();
          if (b.dataset.g === 'sugerido') {
            const s = N.GRUPOS_SUGERIDOS[Number(b.dataset.i)];
            d.querySelector('[name="nombre"]').value = s.nombre;
            d.querySelector('[name="descripcion"]').value = s.descripcion;
            const ic = d.querySelector(`[name="icono"][value="${s.icono}"]`); if (ic) ic.checked = true;
            const co = d.querySelector(`[name="color"][value="${s.color}"]`); if (co) co.checked = true;
          }
        });
      },
      onSubmit(v, form) {
        const miembros = Array.from(form.querySelectorAll('input[name="miembro"]:checked')).map((c) => ({ userId: c.value, rol: form.querySelector(`[data-rol="${CSS.escape(c.value)}"]`).value }));
        const datosG = { nombre: form.querySelector('[name="nombre"]').value, descripcion: form.querySelector('[name="descripcion"]').value, icono: (form.querySelector('[name="icono"]:checked') || {}).value, color: (form.querySelector('[name="color"]:checked') || {}).value, miembros };
        try { N.validarGrupo(datosG, { usuariosValidos: new Set(gente.map((u) => u.id)) }); } catch (e) { ui.toast(e.message, 'warn'); return false; }
        E.t.grupos.guardar(nuevo ? null : g.id, datosG)
          .then((r) => {
            ui.toast(nuevo ? `Grupo «${datosG.nombre.trim()}» creado.` : 'Cambios guardados.');
            if (r && r.grupo) {
              E.convs.set(r.grupo.id, r.grupo);
              if (!N.esMiembro(r.grupo, E.yo)) E.convs.delete(r.grupo.id);
            }
            administrarGrupos();
          })
          .catch((e) => { ui.toast(e.message, 'warn'); formGrupo(g, datosG); });
        return undefined;
      }
    });
  }

  /* ---------- Avisos: insignia, título y sonido ---------- */
  function actualizarTotal() {
    const n = totalNoLeidos();
    R.badge.hidden = !n;
    R.badge.textContent = n > 99 ? '99+' : String(n);
    R.burbuja.setAttribute('aria-label', `Chat interno${n ? `, ${n} ${n === 1 ? 'mensaje sin leer' : 'mensajes sin leer'}` : ''}`);
    R.burbuja.classList.toggle('tiene-nuevos', !!n);
    const base = doc.title.replace(/^\(\d+\+?\)\s/, '');
    const titulo = n ? `(${n > 99 ? '99+' : n}) ${base}` : base;
    if (doc.title !== titulo) doc.title = titulo;
  }
  /* Los navegadores dejan el audio «suspendido» hasta que la persona toca la página o una tecla:
     cada toque lo habilita si hace falta (despertarAudio) y sonar() lo reanuda. Sin audio quedan
     el latido de la burbuja, el contador y el «(n)» del título. */
  let actx = null;
  function contextoAudio() {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!actx && AC) actx = new AC();
    return actx;
  }
  /** resume() devuelve una promesa en los navegadores actuales; en los viejos puede no devolver nada. */
  function reanudar(ctx) {
    try { return Promise.resolve(ctx.resume && ctx.resume()).catch(() => {}); } catch (e) { return Promise.resolve(); }
  }
  const enMarcha = (ctx) => !ctx.state || ctx.state === 'running';
  /** En cada toque o tecla (cuenta como gesto de la persona): crea el contexto de audio o lo reanuda. */
  function despertarAudio() {
    if (!E.sonido) return;
    try { const ctx = contextoAudio(); if (ctx && !enMarcha(ctx) && ctx.state !== 'closed') reanudar(ctx); } catch (e) { /* sin audio */ }
  }
  function tono(ctx) {
    try {
      const t = ctx.currentTime;
      [[740, 0], [1110, 0.1]].forEach(([f, d]) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.07, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.2);
        o.connect(g); g.connect(ctx.destination); o.start(t + d); o.stop(t + d + 0.22);
      });
    } catch (e) { /* sin audio */ }
  }
  function sonar() {
    if (!E.sonido || miEstado() === 'ocupado') return;
    R.burbuja.classList.remove('is-latido'); void R.burbuja.offsetWidth; R.burbuja.classList.add('is-latido');
    let ctx = null;
    try { ctx = contextoAudio(); } catch (e) { return; }
    if (!ctx) return;
    if (enMarcha(ctx)) { tono(ctx); return; }
    // Suspendido: se pide reanudar y suena solo si se pudo enseguida (nunca un aviso atrasado minutos después)
    const pedido = Date.now();
    reanudar(ctx).then(() => { if (enMarcha(ctx) && Date.now() - pedido < 1500) tono(ctx); });
  }

  /* ---------- Compositor ---------- */
  function autoAltura() { const t = R.texto; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 132)}px`; }
  function actualizarAccion() {
    const hay = !!R.texto.value.trim();
    R.accion.dataset.c = hay ? 'enviar' : 'grabar';
    R.accion.classList.toggle('is-enviar', hay);
    R.accion.innerHTML = icon(hay ? 'send' : 'mic');
    R.accion.title = hay ? 'Enviar (Enter)' : 'Grabar nota de voz';
    R.accion.setAttribute('aria-label', R.accion.title);
  }

  /* ---------- Eventos del widget ---------- */
  function instalarEventos() {
    R.panel.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-pestana]');
      if (tab) { E.pestana = tab.dataset.pestana; pintarLista(); return; }
      const item = e.target.closest('[data-abrir]');
      if (item) { abrirConv(item.dataset.abrir, item.dataset.para); return; }
      const b = e.target.closest('[data-c]');
      if (!b) { if (E.menu && !e.target.closest('.chat-menu')) { E.menu = false; pintarCabecera(); } return; }
      const c = b.dataset.c;
      if (c === 'cerrar') alternarPanel(false);
      else if (c === 'volver') volverALista();
      else if (c === 'menu') { E.menu = !E.menu; pintarCabecera(); }
      else if (c === 'estado-auto' || c === 'estado-ocupado') {
        E.t.enviar({ t: 'estado', manual: c === 'estado-ocupado' ? 'ocupado' : 'auto' });
        E.menu = false; pintarCabecera();
        ui.toast(c === 'estado-ocupado' ? 'Estás en «No molestar»: te ven en amarillo y no suenan los avisos.' : 'Volviste a «Disponible».');
      } else if (c === 'reubicar') { try { root.localStorage.removeItem(claveBurbuja()); } catch (err) { /* nada */ } E.menu = false; ubicarBurbuja(); pintarCabecera(); }
      else if (c === 'sonido') { E.sonido = !E.sonido; ls.set(`gestion-salud.chat.sonido.${E.yo}`, E.sonido); despertarAudio(); if (E.convId) pintarConv(false); else pintarCabecera(); }
      else if (c === 'grupos') administrarGrupos();
      else if (c === 'nuevo-grupo') formGrupo(null);
      else if (c === 'editar-grupo') { const cv = convActual(); if (cv) formGrupo(cv); }
      else if (c === 'info') { E.info = !E.info; pintarConv(false); }
      else if (c === 'enviar') enviarTexto();
      else if (c === 'grabar') iniciarGrabacion();
      else if (c === 'cancelar-audio') detenerGrabacion(false);
      else if (c === 'enviar-audio') detenerGrabacion(true);
      else if (c === 'adjuntar') R.archivo.click();
      else if (c === 'mas') { const h = E.hist.get(E.convId); if (h && h.lista.length) cargarHistorial(E.convId, h.lista.find((m) => m.seq) ? h.lista.find((m) => m.seq).seq : undefined); }
      else if (c === 'play') reproducir(b.dataset.adj);
      else if (c === 'ver-img') verImagen(b.dataset.adj);
      else if (c === 'bajar') bajar(b.dataset.adj, false);
      else if (c === 'abrir-adj') bajar(b.dataset.adj, !SALUD.descargas);
      else if (c === 'reintentar') reintentar(b.dataset.tmp);
      else if (c === 'ver-ficha') { root.location.hash = `#fichas-${b.dataset.ficha}`; if (esMovil()) alternarPanel(false); }
      else if (c === 'borrar') {
        if (!b.classList.contains('is-confirmar')) { b.classList.add('is-confirmar'); b.title = 'Hacé clic otra vez para eliminarlo para todos'; setTimeout(() => b.classList.remove('is-confirmar'), 3500); return; }
        E.t.enviar({ t: 'borrar', conv: E.convId, id: b.dataset.id });
      }
    });
    R.visor.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c="bajar-visor"]');
      if (b) { bajar(b.dataset.adj, false); return; }
      if (e.target === R.visor || e.target.closest('[data-c="cerrar-visor"]')) R.visor.hidden = true;
    });
    R.buscar.addEventListener('input', () => { E.busqueda = R.buscar.value; pintarLista(); });
    let ultEscribiendo = 0;
    R.texto.addEventListener('input', () => {
      autoAltura(); actualizarAccion();
      if (E.convs.has(E.convId) && R.texto.value.trim() && Date.now() - ultEscribiendo > 2500) { ultEscribiendo = Date.now(); E.t.enviar({ t: 'escribiendo', conv: E.convId }); }
    });
    R.texto.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviarTexto(); }
    });
    R.texto.addEventListener('paste', (e) => {
      const files = Array.from((e.clipboardData && e.clipboardData.files) || []);
      if (files.length) { e.preventDefault(); enviarArchivos(files); }
    });
    R.archivo.addEventListener('change', () => { enviarArchivos(R.archivo.files); R.archivo.value = ''; });
    // Arrastrar archivos a la conversación
    let arrastres = 0;
    R.vConv.addEventListener('dragenter', (e) => { if (!Array.from(e.dataTransfer.types || []).includes('Files') || R.compositor.hidden) return; e.preventDefault(); arrastres += 1; R.soltar.hidden = false; });
    R.vConv.addEventListener('dragover', (e) => { if (!R.soltar.hidden) e.preventDefault(); });
    R.vConv.addEventListener('dragleave', () => { arrastres = Math.max(0, arrastres - 1); if (!arrastres) R.soltar.hidden = true; });
    R.vConv.addEventListener('drop', (e) => { if (R.soltar.hidden) return; e.preventDefault(); arrastres = 0; R.soltar.hidden = true; enviarArchivos(e.dataTransfer.files); });
    // Historial: al llegar arriba se cargan los mensajes anteriores; al llegar abajo, se marca como leído
    R.mensajes.addEventListener('scroll', () => {
      const h = E.hist.get(E.convId);
      if (h && !h.completo && !h.cargando && R.mensajes.scrollTop < 40 && h.lista.length) { const primero = h.lista.find((m) => m.seq); if (primero) cargarHistorial(E.convId, primero.seq); }
      if (cercaDelFinal()) marcarLeido(E.convId);
    }, { passive: true });
    // Escape: cerrar el visor, volver a la lista o cerrar el panel
    R.raiz.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!R.visor.hidden) { R.visor.hidden = true; e.stopPropagation(); return; }
      if (E.menu) { E.menu = false; pintarCabecera(); return; }
      if (grab) { detenerGrabacion(false); return; }
      if (E.convId) volverALista(); else alternarPanel(false);
    });
    // Actividad de la persona: define si está activa o inactiva
    let ultInteraccion = Date.now(); let ultReporte = Date.now();
    const tocar = () => { ultInteraccion = Date.now(); };
    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'].forEach((ev) => doc.addEventListener(ev, tocar, { passive: true, capture: true }));
    // Sonido: el primer toque o tecla en la página habilita el audio (y lo vuelve a habilitar si el navegador lo suspende)
    ['pointerdown', 'pointerup', 'touchend', 'keydown'].forEach((ev) => doc.addEventListener(ev, despertarAudio, { passive: true, capture: true }));
    setInterval(() => {
      if (!E.t || doc.hidden || ultInteraccion <= ultReporte) return;
      ultReporte = Date.now();
      E.t.enviar({ t: 'actividad' });
    }, 20000);
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden || !E.t) return;
      ultInteraccion = ultReporte = Date.now();
      E.t.enviar({ t: 'actividad' });
      if (E.conexion === 'desconectado') E.t.reconectar();
      if (E.convId && cercaDelFinal()) marcarLeido(E.convId);
    });
    // Los textos «hace X min» se refrescan solos
    setInterval(() => { if (E.abierto) programarPintar(); }, 30000);
    root.addEventListener('hashchange', () => setTimeout(actualizarTotal, 0));
    root.addEventListener('online', () => E.t && E.t.reconectar());
  }

  /* ====================================================================
     Arranque
     ==================================================================== */
  function iniciar() {
    if (E.t || !datos.usuario || !N) return;
    if (!R.raiz) montar();
    // Las pantallas con barras o menús abajo a la derecha dejan lugar a la burbuja
    root.document.body.classList.add('con-chat');
    E.yo = datos.usuario.id;
    E.conexion = 'conectando';
    ubicarBurbuja();
    E.t = datos.modo === 'servidor' ? transporteServidor() : transporteDemo();
    E.t.conectar({ evento: alEvento, estado: alEstado });
    pintarTodo();
  }
  /** En la demostración, al cambiar de rol: el chat se vuelve a conectar como la otra persona. */
  function reiniciar() {
    if (E.t) E.t.cerrar();
    if (grab) detenerGrabacion(false);
    if (audio.el) { audio.el.pause(); audio.el = null; audio.id = null; }
    Object.assign(E, { t: null, yo: null, admin: false, broker: false, equipo: false, canal: null, convId: null, para: null, info: false, menu: false, primerHola: true, pestana: 'personas' });
    E.usuarios = new Map(); E.convs = new Map(); E.hist = new Map(); E.escribiendo = new Map(); E.pendientes = new Map(); E.borradores = new Map();
    iniciar();
  }

  SALUD.chatWidget = { iniciar, reiniciar, abrir: () => alternarPanel(true), _estado: E };
  /**
   * Bot de avisos de Fichas. Con el servidor lo dispara el backend (WebSocket);
   * en la demostración lo llama el servicio de Fichas en cada cambio de estado.
   */
  SALUD.chat = Object.assign(SALUD.chat || {}, {
    avisoFicha(brokerId, aviso) { return E.t && E.t.avisoFicha ? E.t.avisoFicha(brokerId, aviso) : null; }
  });
})(window);
