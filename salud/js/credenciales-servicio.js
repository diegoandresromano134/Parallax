/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales digitales (servicio del navegador)
   ---------------------------------------------------------------------------
   Las pantallas usan SALUD.credServicio y no saben dónde corre la lógica:
   · Con el servidor: llama a /api/credenciales/… (emisión, token, QR,
     validación, renovación, revisión de vencimientos, accesos).
   · En la demostración y el simulador: aplica las MISMAS reglas del núcleo
     (js/core/credenciales.js y js/core/credenciales-alta.js) sobre la base
     del navegador, con TOTP y tokens de un solo uso calculados acá. No se
     envían mensajes reales: los avisos del robot quedan como «simulados».
   Circuito de altas: barrido del robot, 1.ª cuota, enlace seguro del afiliado,
   carga manual, validación de papeles, tilde manual y bajas del padrón.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const C = SALUD.credenciales;
  const CA = SALUD.credAlta;
  const F = SALUD.calculos.fechas;
  const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/credenciales/${ruta}`, opts);
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  const servidor = {
    demo: false,
    emitir: (afiliadoIds) => conRecarga(api('emitir', { json: { afiliadoIds: afiliadoIds || null } })),
    revisar: () => conRecarga(api('revisar', { json: {} })),
    token: (credId) => conRecarga(api(`${encodeURIComponent(credId)}/token`, { json: {} })),
    qr: (credId) => api(`${encodeURIComponent(credId)}/qr`),
    renovarClaves: (credId) => conRecarga(api(`${encodeURIComponent(credId)}/claves`, { json: {} })),
    validar: (entrada) => conRecarga(api('validar', { json: entrada })),
    renovar: (afiliadoId, d, solicitudId) => conRecarga(api('renovar', { json: { afiliadoId, datos: d, solicitudId: solicitudId || null } })),
    solicitar: (afiliadoId, d, origen = 'app') => conRecarga(api('renovaciones', { json: Object.assign({ afiliadoId, origen }, d) })),
    rechazar: (id, motivo) => conRecarga(api(`renovaciones/${encodeURIComponent(id)}/rechazar`, { json: { motivo } })),
    estado: () => api('estado'),
    /* Circuito de altas (solo Dirección y quien tenga permiso de Credenciales) */
    barrido: () => conRecarga(api('altas/barrido', { json: {} })).then((r) => r.barrido),
    confirmarCuota: (afiliadoId, d) => conRecarga(api(`altas/${encodeURIComponent(afiliadoId)}/cuota`, { json: d || {} })),
    async abrirEnlace(afiliadoId) {
      const r = await api(`altas/${encodeURIComponent(afiliadoId)}/enlace`, { json: {} });
      if (!TOKEN_RE.test(String(r.token || ''))) throw new Error('El servidor no devolvió un enlace válido.');
      return { url: r.url, vence: r.vence, adaptador: root.PapelesAfiliado.adaptadorServidor(r.token) };
    },
    subirPapel: (afiliadoId, { miembroId, papel, cara, file }) => conRecarga(api(`altas/${encodeURIComponent(afiliadoId)}/papeles?${new URLSearchParams({ miembroId, papel, cara: cara || '', nombre: file.name || '' })}`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file })),
    aprobarPapel: (papelId) => conRecarga(api(`papeles/${encodeURIComponent(papelId)}/aprobar`, { json: {} })),
    observarPapel: (papelId, d) => conRecarga(api(`papeles/${encodeURIComponent(papelId)}/observar`, { json: d || {} })),
    manual: (d) => conRecarga(api('manual', { json: d })),
    ejecutarBaja: (afiliadoId, motivo) => conRecarga(api(`bajas/${encodeURIComponent(afiliadoId)}/ejecutar`, { json: { motivo: motivo || '' } })),
    simularDias: () => Promise.reject(new Error('El paso de días se simula solo en la demostración: con el servidor, el robot corre todos los días.')),
    recargar: () => datos.recargar(),
    accesos: {
      listar: () => api('accesos').then((r) => r.accesos),
      crear: (prestadorId) => api('accesos', { json: { prestadorId } }),
      revocar: (prefijo) => api(`accesos/${encodeURIComponent(prefijo)}`, { method: 'DELETE' })
    }
  };

  /* ---------- Demostración (todo en el navegador) ---------- */
  const CLAVE_DEMO = 'demostracion-gestion-salud'; // en el servidor, la clave maestra es secreta y aleatoria
  const secretoQR = (cred) => C.hmacSha256(CLAVE_DEMO, `qr:${cred.id}:${cred.version || 1}`);
  const hashToken = (credId, codigo) => C.hex(C.hmacSha256(CLAVE_DEMO, C.mensajeToken(credId, codigo)));
  const hmac = async (k, m) => C.hmacSha256(k, m);
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const quien = () => (datos.usuario && datos.usuario.usuario) || 'demo';
  function aplicar(ops) {
    ops.forEach((op) => {
      if (op.op === 'insert') L(op.col).push(op.rec);
      else { const r = L(op.col).find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); }
    });
  }
  const credencial = (id) => L('credenciales').find((c) => c.id === id) || null;
  const anularTokens = (ids, motivo) => { const s = new Set(ids); L('tokensCredencial').forEach((t) => { if (s.has(t.credencialId) && t.estado === 'vigente') Object.assign(t, { estado: 'anulado', motivo }); }); };
  const azar6 = () => { const a = new Uint32Array(1); (root.crypto || {}).getRandomValues ? root.crypto.getRandomValues(a) : (a[0] = Math.floor(Math.random() * 4294967296)); return String(a[0] % 1000000).padStart(6, '0'); };
  const err = (m) => Promise.reject(new Error(m));
  const usadosQR = new Map();
  const cfg = () => C.config(db());

  function registrarAvisos(avisos) {
    avisos.forEach(({ tipo, afiliadoId, credencialIds }) => {
      const a = C.titularDe(db(), afiliadoId);
      if (!a) return;
      const canales = [];
      if (cfg().canales.email) canales.push(['email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(a.email || '').trim()) ? a.email : '']);
      if (cfg().canales.whatsapp) canales.push(['whatsapp', String(a.telefono || '').replace(/\D/g, '').length >= 10 ? a.telefono : '']);
      canales.forEach(([canal, destino]) => L('avisosCredencial').push({
        id: nuevoId('avi'), tipo, canal, afiliadoId, credencialIds, destino: destino ? (canal === 'email' ? destino.replace(/^(.).*(@.*)$/, '$1•••$2') : `•••• ${String(destino).replace(/\D/g, '').slice(-4)}`) : '',
        estado: destino ? 'simulado' : 'sin_destino', detalle: destino ? 'Demostración: el mensaje no se envía de verdad.' : canal === 'email' ? 'El titular no tiene email cargado.' : 'El titular no tiene un celular válido.',
        mensajeId: '', intentos: 1, fecha: new Date().toISOString(), ultimoIntento: new Date().toISOString()
      }));
    });
  }

  /* ---------- Ayudantes del circuito de altas (demostración) ---------- */
  const yo = () => ({ id: (datos.usuario && datos.usuario.id) || null, nombre: (datos.usuario && (datos.usuario.nombre || datos.usuario.usuario)) || 'demo' });
  const nombreYo = () => yo().nombre;
  const empresa = () => ((db().config || {}).empresa || {}).nombre || 'Tu prepaga';
  function exigirOpera() {
    if (!SALUD.modelo.operaCredenciales(datos.usuario)) throw new Error('Solo Dirección y los usuarios con permiso de Credenciales operan las altas, los papeles y los tildes.');
  }
  function intentar(fn) {
    try { return fn(); } catch (e) { throw new Error(e.message); }
  }
  const histEnlace = (afiliadoId) => ({ op: 'insert', col: 'historialCredencial', rec: { id: nuevoId('hcr'), afiliadoId, miembroId: afiliadoId, credencialId: null, accion: 'enlace', detalle: 'Enlace seguro abierto desde el panel (vista previa).', motivo: '', por: nombreYo(), porId: yo().id, en: new Date().toISOString(), origen: 'panel' } });
  /** Avisos del robot en la demostración: se registran con el texto real, pero no salen («simulado»). */
  function avisarEtapa(alta, etapa, o = {}) {
    if (!alta) return [];
    const r = CA.avisosEtapa(db(), alta, etapa, Object.assign({ hoy: F.hoy(), ahora: new Date().toISOString(), nuevoId, empresa: empresa(), canales: cfg().canales }, o));
    r.avisos.forEach((av) => {
      if (av.estado === 'pendiente') Object.assign(av, { estado: 'simulado', detalle: 'Demostración: el mensaje no se envía de verdad.' });
      L('avisosCredencial').push(av);
    });
    return r.avisos;
  }
  /** Un papel cargado (por el afiliado desde el enlace o por un operador): archivo en Documentos y papel «pendiente de validar». */
  async function recibirDemo(afiliadoId, { miembroId, papel, cara, file, origen }) {
    if (!file) throw new Error('Falta el archivo.');
    if (file.size > 8 * 1024 * 1024) throw new Error('El archivo supera los 8 MB.');
    const tipo = root.PapelesAfiliado ? await root.PapelesAfiliado.tipoReal(file) : file.type;
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(tipo)) throw new Error('Subí una foto (JPG, PNG o WEBP) o un PDF.');
    const a = C.titularDe(db(), afiliadoId);
    // Primero se prueba sin guardar nada (así un error no deja un archivo suelto)
    intentar(() => CA.opsRecibirPapel(db(), { afiliadoId, miembroId, papel, archivos: [{ docId: 'prueba', nombre: file.name, tipo, tamano: file.size, cara: papel === 'dni' ? cara : null }], origen, usuario: origen === 'enlace' ? null : yo(), nuevoId }));
    const m = a && C.miembros(a).find((x) => x.miembroId === miembroId);
    const doc = await datos.subirArchivo(file, { entidad: 'credencialPapel', entidadId: afiliadoId, categoria: `${(CA.PAPELES[papel] || {}).nombre || 'Papel'} · ${m ? m.nombre : ''}`.trim() });
    if (origen === 'enlace') doc.subidoPor = 'Titular (enlace seguro)';
    const r = intentar(() => CA.opsRecibirPapel(db(), { afiliadoId, miembroId, papel, archivos: [{ docId: doc.id, nombre: doc.nombre, tipo, tamano: doc.tamano, cara: papel === 'dni' ? cara : null }], origen, usuario: origen === 'enlace' ? null : yo(), ahora: new Date().toISOString(), nuevoId }));
    aplicar(r.ops);
    return { estado: r.estado, papelId: r.papelId };
  }
  /** La pantalla del enlace seguro en la demostración: valida el DNI del titular y carga en la base del navegador. */
  function adaptadorDemo(afiliadoId) {
    let entro = false;
    const vista = () => {
      const alta = CA.altaDe(db(), afiliadoId);
      if (!alta) throw new Error('El enlace venció o ya no es válido. Pedí uno nuevo a tu prepaga.');
      return CA.vistaEnlace(db(), alta, { hoy: F.hoy(), empresa: empresa() });
    };
    const sesion = () => { if (!entro) throw Object.assign(new Error('Tu sesión venció: volvé a escribir tu DNI.'), { status: 401 }); };
    return {
      info: async () => ({ empresa: empresa(), valido: true }),
      async ingresar(dni) {
        const a = C.titularDe(db(), afiliadoId);
        if (!a || String(a.dni || '').replace(/\D/g, '') !== String(dni || '').replace(/\D/g, '')) throw new Error('El DNI no coincide con el del titular.');
        entro = true;
        return { sesion: 'demo', minutos: 30, datos: vista() };
      },
      async estado() { sesion(); return { datos: vista() }; },
      async subir({ miembroId, papel, cara, file }) {
        sesion();
        const r = await recibirDemo(afiliadoId, { miembroId, papel, cara, file, origen: 'enlace' });
        datos.refrescar();
        return { estado: r.estado, datos: vista() };
      }
    };
  }

  const demo = {
    demo: true,
    async emitir(afiliadoIds) {
      const r = C.opsEmitir(db(), { hoy: F.hoy(), afiliadoIds: afiliadoIds || null, nuevoId, usuario: quien() });
      aplicar(r.ops);
      datos.refrescar();
      return { emitidas: r.emitidas };
    },
    async revisar() {
      const r = C.revisar(db(), F.hoy());
      aplicar(r.ops);
      const vencidas = r.ops.filter((x) => x.patch.estado === 'vencida').map((x) => x.id);
      anularTokens(vencidas, 'credencial vencida');
      const antes = L('avisosCredencial').length;
      registrarAvisos(r.avisos);
      const resumen = { fecha: new Date().toISOString(), motivo: 'manual', vencidas: vencidas.length, porVencer: r.avisos.filter((x) => x.tipo === 'por_vencer').reduce((s, x) => s + x.credencialIds.length, 0), avisos: L('avisosCredencial').length - antes, enviados: 0, errores: 0, reintentos: 0 };
      db().meta.revisionCredenciales = resumen;
      datos.refrescar();
      return resumen;
    },
    async token(credId) {
      const cred = credencial(credId);
      if (!cred) return err('Credencial no encontrada.');
      const estado = C.estadoEfectivo(db(), cred, F.hoy());
      if (!C.valida(estado)) return err(`La credencial está ${C.etiqueta(estado).toLowerCase()}: no se pueden generar tokens.`);
      anularTokens([cred.id], 'reemplazado por uno nuevo');
      const codigo = azar6();
      const ahora = Date.now();
      const t = { id: nuevoId('tok'), credencialId: cred.id, afiliadoId: cred.afiliadoId, numero: cred.numero, codigoHash: hashToken(cred.id, codigo), creadoEn: new Date(ahora).toISOString(), venceEn: new Date(ahora + cfg().tokenMinutos * 60000).toISOString(), estado: 'vigente', origen: 'panel', dispositivo: '', generadoPor: quien(), intentosFallidos: 0, usadoEn: null, usadoPor: null };
      L('tokensCredencial').push(t);
      datos.refrescar();
      return { codigo, venceEn: t.venceEn, minutos: cfg().tokenMinutos, tokenId: t.id };
    },
    async qr(credId) {
      const cred = credencial(credId);
      if (!cred) return err('Credencial no encontrada.');
      const estado = C.estadoEfectivo(db(), cred, F.hoy());
      if (!C.valida(estado)) return { estado, texto: null };
      const pasoSeg = cfg().qrSegundos;
      const { codigo, paso } = await C.totp(secretoQR(cred), { pasoSeg, hmac });
      return { estado, texto: C.textoQR(cred.numero, paso, codigo), pasoSeg, venceEn: new Date((paso + 1) * pasoSeg * 1000).toISOString() };
    },
    async renovarClaves(credId) {
      const cred = credencial(credId);
      if (!cred) return err('Credencial no encontrada.');
      cred.version = (cred.version || 1) + 1;
      anularTokens([cred.id], 'claves renovadas');
      datos.refrescar();
      return { version: cred.version };
    },
    async validar(entrada) {
      const d = db();
      const h = F.hoy();
      const p = entrada.prestadorId ? L('prestadores').find((x) => x.id === entrada.prestadorId) : null;
      const reg = { id: nuevoId('val'), fecha: new Date().toISOString(), metodo: entrada.qr ? 'qr' : 'token', prestadorId: p ? p.id : null, prestadorNombre: p ? (p.nombreFantasia || p.razonSocial) : '', usuario: quien(), ip: '' };
      const fin = (valida, motivo, cred, mostrar) => {
        Object.assign(reg, { resultado: valida ? 'aprobada' : 'rechazada', motivo, credencialId: cred ? cred.id : null, afiliadoId: cred ? cred.afiliadoId : null, numero: cred ? cred.numero : String(entrada.numero || '').slice(0, 30) });
        L('validacionesCredencial').push(reg);
        datos.refrescar();
        return { valida, motivo, metodo: reg.metodo, fecha: reg.fecha, afiliado: mostrar && cred ? C.datosPrestador(d, cred, h) : null, cobertura: !valida && cred ? C.coberturaBloqueada(d, cred, h) : null };
      };
      let cred; let q = null;
      if (entrada.qr) {
        q = C.leerQR(entrada.qr);
        if (!q) return fin(false, 'El código no es un QR de credencial del sistema.', null, false);
        cred = C.porNumero(d, q.numero);
      } else {
        if (!entrada.numero || !C.limpiarToken(entrada.token)) return err('Escribí el número de afiliado y el token.');
        cred = C.porNumero(d, entrada.numero);
      }
      if (!cred) return fin(false, 'No existe una credencial con ese número.', null, false);
      const estado = C.estadoEfectivo(d, cred, h);
      if (!C.valida(estado)) return fin(false, C.motivoNoValida(estado), cred, false);
      if (q) {
        const paso = await C.verificarTotp(secretoQR(cred), q.codigo, { pasoSeg: cfg().qrSegundos, ventana: 1, hmac, pasoIndicado: q.paso });
        if (paso == null) return fin(false, 'El QR venció o no es válido: pedile al afiliado que lo muestre de nuevo.', cred, false);
        const k = `${cred.id}:${paso}`; const yo = reg.prestadorId || reg.usuario;
        if (usadosQR.has(k) && usadosQR.get(k) !== yo) return fin(false, 'Ese QR ya se usó en otro prestador. Pedile al afiliado que espere el próximo.', cred, false);
        usadosQR.set(k, yo);
        return fin(true, 'Identidad validada con el QR.', cred, true);
      }
      const t = L('tokensCredencial').filter((x) => x.credencialId === cred.id && x.estado === 'vigente').sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)))[0];
      if (!t) return fin(false, 'No hay un token vigente para esa credencial: el afiliado tiene que generar uno.', cred, false);
      if (Date.parse(t.venceEn) < Date.now()) { t.estado = 'vencido'; return fin(false, 'El token venció: el afiliado tiene que generar uno nuevo.', cred, false); }
      if (!C.igualSeguro(t.codigoHash, hashToken(cred.id, entrada.token))) {
        t.intentosFallidos = (t.intentosFallidos || 0) + 1;
        if (t.intentosFallidos >= 5) Object.assign(t, { estado: 'anulado', motivo: 'demasiados intentos fallidos' });
        return fin(false, t.estado === 'anulado' ? 'Token incorrecto. Por seguridad se anuló: el afiliado tiene que generar uno nuevo.' : 'Token incorrecto.', cred, false);
      }
      Object.assign(t, { estado: 'usado', usadoEn: new Date().toISOString(), usadoPor: reg.prestadorNombre || reg.usuario });
      return fin(true, 'Identidad validada con el token.', cred, true);
    },
    async renovar(afiliadoId, d, solicitudId) {
      const r = C.opsRenovar(db(), afiliadoId, d, { hoy: F.hoy(), usuario: quien(), origen: 'panel', solicitudId: solicitudId || null, nuevoId });
      if (r.error) return err(r.error);
      const ids = C.credencialesDe(db(), afiliadoId).map((c) => c.id);
      aplicar(r.ops);
      anularTokens(ids, 'credencial renovada');
      datos.refrescar();
      return { vencimiento: r.vencimiento };
    },
    async solicitar(afiliadoId, d, origen = 'app') {
      const a = C.titularDe(db(), afiliadoId);
      if (!a) return err('Afiliado no encontrado.');
      const contacto = {}; C.CAMPOS_CONTACTO.forEach((k) => { contacto[k] = String(((d || {}).contacto || {})[k] || '').trim(); });
      if (!contacto.telefono && !contacto.email) return err('Indicá un teléfono o un email de contacto.');
      L('renovacionesCredencial').forEach((r) => { if (r.afiliadoId === afiliadoId && r.estado === 'pendiente') r.estado = 'reemplazada'; });
      const s = { id: nuevoId('ren'), afiliadoId, origen, estado: 'pendiente', contacto, salud: (d && d.salud) || {}, declaracion: !!(d && d.confirmo), creadoEn: new Date().toISOString(), creadoPor: quien(), revisadoPor: null, revisadoEn: null, motivoRechazo: '' };
      L('renovacionesCredencial').push(s);
      datos.refrescar();
      return { solicitud: s };
    },
    async rechazar(id, motivo) {
      const s = L('renovacionesCredencial').find((x) => x.id === id);
      if (!s || s.estado !== 'pendiente') return err('La solicitud no está pendiente.');
      Object.assign(s, { estado: 'rechazada', motivoRechazo: String(motivo || '').trim() || 'Datos incompletos o no verificados.', revisadoPor: quien(), revisadoEn: new Date().toISOString() });
      datos.refrescar();
      return { ok: true };
    },
    async estado() {
      return { demo: true, email: { configurado: false, detalle: 'Demostración: los avisos se registran pero no se envían.' }, whatsapp: { configurado: false, detalle: 'Demostración: los avisos se registran pero no se envían.' }, ultimaRevision: db().meta.revisionCredenciales || null };
    },
    /* ---------- Circuito de altas en la demostración ---------- */
    /**
     * Disparador del cierre definitivo de una Ficha (lo llama la aprobación, no un operador): crea el alta,
     * la activa si el plan ya cumple su regla y deja registrado el kit de bienvenida (simulado).
     */
    altaDesdeFichaDemo(f) {
      const r = CA.opsAltaDesdeFicha(db(), f, { hoy: F.hoy(), ahora: new Date().toISOString(), nuevoId, usuario: { id: null, nombre: 'Aprobación de Ficha' } });
      if (r.ya) return { emitidas: 0, activada: false, provisorias: 0, falta: '', ya: true };
      aplicar(r.ops);
      if (r.activada) avisarEtapa(CA.altaPorId(db(), r.alta.id) || r.alta, 'bienvenida');
      return { emitidas: r.emitidas, activada: r.activada, provisorias: r.provisorias.length, falta: r.falta || '' };
    },
    async barrido() {
      exigirOpera();
      const ahora = new Date().toISOString();
      const r = CA.planBarrido(db(), { hoy: F.hoy(), ahora, nuevoId });
      aplicar(r.ops);
      anularTokens(r.anular, 'Provisoria suspendida por documentación vencida');
      let avisos = 0;
      r.avisos.forEach((av) => { avisos += avisarEtapa(CA.altaPorId(db(), av.altaId) || av.alta, av.etapa).length; });
      const resumen = { fecha: ahora, motivo: 'manual', por: nombreYo(), usuario: nombreYo(), activadas: r.activadas.length, suspendidas: r.suspendidas.length, avisos, enviados: 0, errores: 0, sinDestino: 0, reintentos: 0, simulado: true };
      db().meta.barridoCredenciales = resumen;
      datos.refrescar();
      return resumen;
    },
    async confirmarCuota(afiliadoId, d) {
      exigirOpera();
      const r = intentar(() => CA.opsCuota(db(), afiliadoId, Object.assign({}, d || {}, { usuario: yo(), hoy: F.hoy(), ahora: new Date().toISOString(), nuevoId })));
      aplicar(r.ops);
      if (r.activada) avisarEtapa(CA.altaDe(db(), afiliadoId), 'bienvenida');
      datos.refrescar();
      return { activada: r.activada, provisorias: r.provisorias.length, falta: r.falta };
    },
    async abrirEnlace(afiliadoId) {
      exigirOpera();
      const alta = CA.altaDe(db(), afiliadoId);
      if (!alta) throw new Error('Ese afiliado no entró por una Ficha: no tiene un alta de credencial.');
      if (!alta.activadaEn) throw new Error('El enlace se habilita cuando la credencial del titular está activa.');
      aplicar([histEnlace(afiliadoId)]);
      datos.refrescar();
      return { url: 'papeles.html#(enlace de un solo uso por afiliado)', vence: F.sumarDias(F.hoy(), 30), adaptador: adaptadorDemo(afiliadoId) };
    },
    async subirPapel(afiliadoId, { miembroId, papel, cara, file }) {
      exigirOpera();
      const r = await recibirDemo(afiliadoId, { miembroId, papel, cara, file, origen: 'operador' });
      datos.refrescar();
      return r;
    },
    async aprobarPapel(papelId) {
      exigirOpera();
      const r = intentar(() => CA.opsAprobarPapel(db(), { papelId, usuario: yo(), hoy: F.hoy(), ahora: new Date().toISOString(), nuevoId }));
      aplicar(r.ops);
      datos.refrescar();
      return { definitiva: r.definitiva, reactivada: r.reactivada };
    },
    async observarPapel(papelId, d) {
      exigirOpera();
      const r = intentar(() => CA.opsObservarPapel(db(), { papelId, motivo: (d || {}).motivo, detalle: (d || {}).detalle, usuario: yo(), ahora: new Date().toISOString(), nuevoId }));
      aplicar(r.ops);
      const alta = CA.altaDe(db(), r.afiliado.id);
      const avisos = alta ? avisarEtapa(alta, 'observado', { observado: { papel: CA.PAPELES[r.papel].nombre, miembro: r.miembro.nombre, motivo: r.observacion } }) : [];
      datos.refrescar();
      return { avisos: avisos.map((x) => ({ canal: x.canal, estado: x.estado, destino: x.destino })) };
    },
    async manual(d) {
      exigirOpera();
      const r = intentar(() => CA.opsManual(db(), Object.assign({}, d, { usuario: yo(), hoy: F.hoy(), ahora: new Date().toISOString(), nuevoId })));
      aplicar(r.ops);
      if (r.anular.length) anularTokens(r.anular, 'baja manual de la credencial');
      datos.refrescar();
      return { credencialId: r.credencialId, antes: r.antes, despues: r.despues };
    },
    async ejecutarBaja(afiliadoId, motivo) {
      exigirOpera();
      const r = intentar(() => CA.opsEjecutarBaja(db(), afiliadoId, { motivo, usuario: yo(), ahora: new Date().toISOString(), nuevoId }));
      aplicar(r.ops);
      if (r.anular.length) anularTokens(r.anular, 'baja de credencial por el padrón ARCA/SSS');
      datos.refrescar();
      return { cantidad: r.cantidad };
    },
    /**
     * Solo en la demostración: adelanta el reloj de las altas activas (las corre hacia atrás N días, o hasta
     * el día 15) y corre el barrido, para ver cómo el robot avisa y cómo se suspenden solas las provisorias.
     */
    async simularDias(dias, altaIds) {
      exigirOpera();
      const r = CA.opsSimularDias(db(), dias, { altaIds: altaIds || null, hoy: F.hoy() });
      aplicar(r.ops);
      const b = await demo.barrido();
      return Object.assign({}, b, { movidas: r.ops.filter((o) => o.col === 'altasCredencial').length });
    },
    recargar: async () => null,
    accesos: {
      listar: async () => [],
      crear: () => err('Las claves de acceso para prestadores se generan con el servidor instalado.'),
      revocar: () => err('Disponible con el servidor instalado.')
    }
  };

  SALUD.credServicio = new Proxy({}, { get: (t, k) => (datos.modo === 'servidor' ? servidor : demo)[k] });
})(window);
