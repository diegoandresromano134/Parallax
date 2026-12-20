/* ==========================================================================
   Sistema de Gestión en Salud · Fichas: servicio del panel (Módulo Comercial)
   ---------------------------------------------------------------------------
   SALUD.fichasServicio: carga del broker (con archivos «en espera»: el DNI se
   sube y la IA lo lee desde la Ficha nueva, sin guardar el borrador),
   documentos, máquina de estados (1 a 4, Observada y Rechazada), motivos,
   override gerencial, Clave Fiscal pedida en el Estado 4 (cifrada), QR de
   ARCA, SLA, eventos y normativa.
   · Con el servidor: /api/fichas, /api/eventos y /api/normativa. El servidor
     hace cumplir todas las reglas y dispara el bot del chat del broker.
   · En la demostración: el mismo núcleo (SALUD.ventas) sobre la base del
     navegador, con las mismas reglas y el mismo orden de pasos. Las firmas son
     HMAC «de demostración», la Clave Fiscal se cifra con AES-256-GCM del
     navegador (WebCrypto) y el aviso del bot llega por el chat de la demostración.
   · La obra social de origen sale del padrón RNAS (SALUD.rnas, con el catálogo
     aparte) y del medio de pago se guarda solo la modalidad (Génesis): el enlace
     seguro al afiliado está simulado, sin pasarela de pago conectada.
   · Auditoría telefónica (SALUD.telefonica): el guardado en vivo de la pantalla de
     la auditora no vuelve a dibujar la pantalla (no pisa lo que se está escribiendo);
     el informe orientativo lo arma Claude (servidor o simulador) o, sin IA, las
     reglas de la empresa.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const V = SALUD.ventas;
  const R = SALUD.rnas;
  const C = SALUD.credenciales;
  const N = SALUD.normativa;
  const modelo = SALUD.modelo;
  const T = SALUD.telefonica;
  const hoy = () => SALUD.calculos.fechas.hoy();

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/${ruta}`, opts);
  const enc = encodeURIComponent;
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  /** Cambia la Ficha en los datos del panel sin volver a dibujar la pantalla (guardado en vivo de la auditoría telefónica). */
  function reemplazarLocal(f) {
    const lista = f && f.id && datos.db && Array.isArray(datos.db.fichas) ? datos.db.fichas : null;
    if (!lista) return;
    const i = lista.findIndex((x) => x.id === f.id);
    if (i >= 0) lista[i] = f;
  }
  /** Subida con progreso (los videos pesados van directo, sin pasar por la memoria del servidor). */
  function subirXhr(url, archivo, onProgreso) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('Content-Type', archivo.type || 'application/octet-stream');
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgreso) onProgreso(e.loaded / e.total); };
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { d = {}; } if (x.status >= 200 && x.status < 300) resolve(d); else reject(Object.assign(new Error(d.error || `Error ${x.status}`), { status: x.status, problemas: d.problemas })); };
      x.onerror = () => reject(new Error('Se cortó la conexión mientras se subía el archivo.'));
      x.send(archivo);
    });
  }
  const servidor = {
    demo: false,
    crear: (d) => conRecarga(api('fichas', { json: d })),
    guardar: (id, d) => conRecarga(api(`fichas/${enc(id)}`, { method: 'PUT', json: d })),
    subir: (id, tipo, archivo, onProgreso) => conRecarga(subirXhr(`/api/fichas/${enc(id)}/documentos?tipo=${enc(tipo)}&nombre=${enc(archivo.name)}`, archivo, onProgreso)),
    // Archivos «en espera»: el DNI se sube y la IA lo lee antes de guardar; se adjuntan al guardar
    subirPrevio: (tipo, archivo, onProgreso) => subirXhr(`/api/fichas/previos?tipo=${enc(tipo)}&nombre=${enc(archivo.name)}`, archivo, onProgreso).then((r) => r.previo),
    previo: (id) => api(`fichas/previos/${enc(id)}`).then((r) => r.previo),
    quitarPrevio: (id) => api(`fichas/previos/${enc(id)}`, { method: 'DELETE' }),
    adjuntar: (id, b) => conRecarga(api(`fichas/${enc(id)}/previos`, { json: b })),
    quitarDoc: (id, docId) => conRecarga(api(`fichas/${enc(id)}/documentos/${enc(docId)}`, { method: 'DELETE' })),
    urlDoc: async (id, docId) => `/api/fichas/${enc(id)}/documentos/${enc(docId)}`,
    enviar: (id) => conRecarga(api(`fichas/${enc(id)}/enviar`, { json: {} })),
    // Estado 4: el broker carga la Clave Fiscal que pidió Administración (o informa la autogestión)
    claveFiscal: (id, b) => conRecarga(api(`fichas/${enc(id)}/clave-fiscal`, { json: b })),
    verificarIdentidad: (b) => api('fichas/verificar', { json: b }),
    accion: (id, accion, b = {}) => conRecarga(api(`fichas/${enc(id)}/${accion}`, { json: b })),
    verificar: (id) => api(`fichas/${enc(id)}/verificar`),
    verClave: (id, motivo) => api(`fichas/${enc(id)}/clave-arca`, { json: { motivo } }),
    motivos: () => api('fichas/motivos'),
    crearMotivo: (b) => api('fichas/motivos', { json: b }),
    editarMotivo: (id, b) => api(`fichas/motivos/${enc(id)}`, { method: 'PUT', json: b }),
    sla: () => api('fichas/sla'),
    // Aporte mínimo PMO: lo cambian solo Comercial y ventas y Dirección
    aporteMinimo: (monto) => conRecarga(api('fichas/aporte-minimo', { method: 'PUT', json: { monto } })),
    // Auditoría telefónica: el guardado en vivo no recarga todo (la pantalla tiene lo que se escribe); el resto va por accion()
    telGuardar: (id, b) => api(`fichas/${enc(id)}/tel-guardar`, { json: b }).then((r) => { reemplazarLocal(r.ficha); return r; }),
    // Fórmula de preguntas y parámetros del análisis con IA: los edita solo Dirección
    telConfig: () => api('fichas/telefonica/config'),
    guardarTelConfig: (b) => conRecarga(api('fichas/telefonica/config', { method: 'PUT', json: b })),
    eventos: () => api('eventos'),
    reintentar: (id) => conRecarga(api(`eventos/${enc(id)}/reintentar`, { json: {} })),
    normativa: () => api('normativa'),
    agregarNormativa: (b) => api('normativa', { json: b }),
    quitarNormativa: (id) => api(`normativa/${enc(id)}`, { method: 'DELETE' }),
    preguntar: (q) => api('normativa/preguntar', { json: { pregunta: q } })
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const ahora = () => new Date().toISOString();
  const u = () => datos.usuario || {};
  const yo = () => ({ id: u().id, nombre: u().nombre || u().usuario, usuario: u().usuario });
  const quien = () => ({ id: u().id, nombre: u().nombre || u().usuario, rol: datos.rol });
  const SISTEMA = { id: 'sistema', nombre: 'Sistema', usuario: 'sistema' };
  const falla = (m, status, extra) => Object.assign(new Error(m), { status }, extra || {});
  const ficha = (id) => L('fichas').find((f) => f.id === id);
  const esBroker = () => !!(modelo.rolDe(datos.rol) || {}).broker;
  const audita = () => modelo.firmaAuditoria(datos.rol) || datos.rol === 'admin';
  const esMedico = () => modelo.firmaMedica(datos.rol);
  const esAdminPrincipal = () => modelo.firmaOverride(datos.rol);
  const propia = (f) => !!(f && f.broker && u().id && f.broker.id === u().id);
  const esTelefonica = () => !!(modelo.rolDe(datos.rol) || {}).telefonica;
  /** La entrevista la hacen las auditoras telefónicas, y también Auditoría comercial y Dirección. */
  const auditaTel = () => esTelefonica() || audita();
  /** Novedad del historial con el nombre de quien la hizo (`interno`: solo la ve el equipo, nunca el broker). */
  const evento = (f, accion, detalle = '', interno = false, por = null) => { const p = por || yo(); const e = { en: ahora(), por: p.nombre || p.usuario || 'sistema', porId: p.id || undefined, accion, detalle: String(detalle || '').slice(0, 500) }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  const exigir = (f, estados, msg) => { if (!f) throw falla('No existe esa Ficha.', 404); if (!estados.includes(f.estado)) throw falla(msg || `La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`, 409); };
  const recalcular = (f) => V.recalcular(db(), f, hoy());
  const listo = (r) => { datos.refrescar(); return r; };
  /** Bot de avisos: cada cambio de estado llega al chat privado del broker (y al tablero en vivo). */
  function avisar(aviso) {
    if (!aviso || !aviso.brokerId) return;
    try { if (SALUD.chat && SALUD.chat.avisoFicha) SALUD.chat.avisoFicha(aviso.brokerId, aviso); } catch (e) { /* el chat no está abierto */ }
    try { root.dispatchEvent(new CustomEvent('salud:aviso-ficha', { detail: aviso })); } catch (e) { /* navegador viejo */ }
  }
  const mover = (f, nuevo, detalle) => { const a = V.transicion(f, nuevo, quien(), { detalle }); avisar(a); return a; };
  // Igual que el servidor: una versión nueva de estos documentos deja la anterior en el legajo (no vigente)
  const UNICOS = ['dni_frente', 'dni_dorso', 'dni', 'codem', 'cdil', 'cert_negativa', 'qr_arca'];
  const reemplazar = (f, d) => f.documentos.forEach((x) => { if (x !== d && x.tipo === d.tipo && V.vigente(x)) Object.assign(x, { vigente: false, reemplazadoPor: d.id, reemplazadoEn: ahora() }); });
  const SELLO_DEMO = C.hex(C.sha256('sello:demostracion:fichas'));

  /* ---------- Auditoría telefónica (igual que el servidor) ---------- */
  const TEL_ACCIONES = ['tel-guardar', 'tel-intento', 'tel-analisis', 'telefonica'];
  /** La auditora telefónica ve solo su bandeja y hace solo lo de la entrevista. */
  function guardiaTel(f, accion) {
    if (!f) throw falla('No existe esa Ficha.', 404);
    if (esTelefonica() && !modelo.visibleTelefonica(f, u())) throw falla('No existe esa Ficha.', 404);
    if (esTelefonica() && !TEL_ACCIONES.includes(accion)) throw falla('Tu rol ve solo la bandeja de la auditoría telefónica.', 403);
    if (TEL_ACCIONES.includes(accion) && !auditaTel()) throw falla('La auditoría telefónica la hacen las auditoras telefónicas y Auditoría.', 403);
  }
  function iniciarTel(f) {
    if (T.vigente(f)) return T.vigente(f);
    const r = T.iniciar(db(), f, quien(), { ahora: ahora() });
    evento(f, 'Auditoría telefónica iniciada', `Fórmula de preguntas versión ${r.formula.version}`, true);
    return r;
  }
  /**
   * Informe orientativo: en el simulador de claude.ai lo arma Claude (con la cuenta de quien abre la página); si no
   * puede, las reglas de la empresa, y el informe lo dice en la cabecera.
   */
  async function analizarDemo(f) {
    const e = T.entradasAnalisis(db(), f);
    const porReglas = (motivo) => T.normalizarInforme(T.analisisPorReglas(e), e, { fuente: 'reglas', motivoSinIA: motivo, ahora: ahora(), por: quien() });
    const cl = datos.claude;
    if (!(cl && cl.sample && typeof cl.sample.json === 'function')) return porReglas('En esta demostración no hay IA conectada: el informe salió con las reglas de la empresa. Con el servidor (o en el simulador de claude.ai) lo arma Claude.');
    try {
      const raw = await cl.sample.json(T.pedidoJsonIA(e), { cache: false });
      if (!raw || typeof raw !== 'object') throw new Error('respuesta vacía');
      return T.normalizarInforme(raw, e, { fuente: 'ia', modelo: 'Claude (simulador)', ahora: ahora(), por: quien() });
    } catch (x) {
      return porReglas(`Claude no respondió desde el simulador (${String((x && (x.message || x.code)) || x).slice(0, 120)}): se aplicaron las reglas de la empresa.`);
    }
  }
  const nombreSemaforo = (inf) => `${T.SEMAFORO[inf.semaforo].nombre} · ${inf.fuente === 'ia' ? 'con IA' : 'sin IA (reglas de la empresa)'}`;
  /**
   * Audio de ejemplo de una llamada (WAV, 8 kHz, mono): tramos de «voz» y silencios. Para la demostración: el audio
   * que se simula y las grabaciones de los datos de ejemplo (que no tienen archivo).
   */
  function audioEjemplo(semilla = 'llamada', segundos = 8) {
    const sr = 8000;
    const n = sr * segundos;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const str = (o, x) => { for (let i = 0; i < x.length; i += 1) v.setUint8(o + i, x.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    let h = 7;
    String(semilla).split('').forEach((c) => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
    for (let i = 0; i < n; i += 1) {
      const t = i / sr;
      const tramo = Math.floor(t / 0.55);
      const habla = tramo % 6 !== 5 && ((h >>> (tramo % 23)) & 3) !== 0;
      const f0 = 150 + ((h >>> (tramo % 19)) & 7) * 22 + 18 * Math.sin(2 * Math.PI * 3 * t);
      const env = habla ? Math.pow(Math.sin(Math.PI * ((t % 0.55) / 0.55)), 0.6) : 0;
      const x = env * (0.55 * Math.sin(2 * Math.PI * f0 * t) + 0.25 * Math.sin(4 * Math.PI * f0 * t) + 0.12 * Math.sin(6 * Math.PI * f0 * t));
      v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, x * 0.5)) * 32767), true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }
  const verificarFirmaDemo = (fr) => (/HMAC/.test(fr.algoritmo || '') ? C.hex(C.hmacSha256(fr.claveDemo || '', fr.texto)) === fr.valor : null);

  /* Clave Fiscal: AES-256-GCM con WebCrypto (la clave maestra de la demostración vive en este navegador) */
  const B64 = { a: (u8) => root.btoa(String.fromCharCode.apply(null, Array.from(u8))), de: (s) => Uint8Array.from(root.atob(s), (c) => c.charCodeAt(0)) };
  const te = new TextEncoder();
  async function maestraDemo() {
    const s = root.crypto && root.crypto.subtle;
    if (!s) throw falla('Este navegador no puede cifrar la Clave Fiscal (hace falta HTTPS).', 400);
    let raw = null;
    try { raw = root.localStorage.getItem('gestion-salud.fichas.aes'); } catch (e) { raw = null; }
    if (!raw) { raw = B64.a(root.crypto.getRandomValues(new Uint8Array(32))); try { root.localStorage.setItem('gestion-salud.fichas.aes', raw); } catch (e) { /* sin almacenamiento: dura esta sesión */ } }
    return s.importKey('raw', B64.de(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function cifrarDemo(texto, aad) {
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await root.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, await maestraDemo(), te.encode(texto)));
    return { alg: 'AES-256-GCM', kid: 'demo-navegador', iv: B64.a(iv), tag: B64.a(ct.slice(-16)), datos: B64.a(ct.slice(0, -16)) };
  }
  async function descifrarDemo(x, aad) {
    if (!x || x.alg !== 'AES-256-GCM') throw falla('No hay una clave cifrada.', 409);
    if (x.kid !== 'demo-navegador') return '(clave de ejemplo de la demostración: no tiene un valor real)';
    const todo = new Uint8Array([...B64.de(x.datos), ...B64.de(x.tag)]);
    return new TextDecoder().decode(await root.crypto.subtle.decrypt({ name: 'AES-GCM', iv: B64.de(x.iv), additionalData: te.encode(aad) }, await maestraDemo(), todo));
  }
  /** Si había una Clave Fiscal guardada, se destruye (rechazo, desistimiento o QR enviado) y queda registrado. */
  function purgarClave(f, motivo) {
    if (!f.arca || !f.arca.clave) return false;
    Object.assign(f.arca, { clave: null, tieneClave: false, purgadaEn: ahora() });
    evento(f, 'Clave Fiscal destruida', motivo, true);
    return true;
  }

  /* Los mismos datos que acepta el servidor (nada más). La edad no se tipea: sale de la fecha de nacimiento. */
  const limpio = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
  const limpiarPersona = (p = {}) => {
    const nacimiento = V.fechaIsoValida(p.nacimiento) ? p.nacimiento : '';
    return { nombre: String(p.nombre || '').trim().slice(0, 80), apellido: String(p.apellido || '').trim().slice(0, 80), dni: V.dniNorm(p.dni), nacimiento, edad: V.edadGuardada(nacimiento, hoy()), sexo: ['F', 'M', 'X'].includes(p.sexo) ? p.sexo : '' };
  };
  /**
   * Obra social del padrón RNAS: { rnas_tipo, rnas_codigo, rnas_sigla, rnas_nombre } (del catálogo, no del
   * formulario). Un código que ya no está en el catálogo se acepta solo si la Ficha ya lo tenía guardado.
   */
  function obraSocialDe(lab, previa) {
    const r = R.seleccion(lab);
    if (!r.error) return r.valor;
    const pl = (previa && previa.laboral) || {};
    if (pl.rnas_tipo && pl.rnas_tipo === lab.rnas_tipo && (pl.rnas_codigo || '') === R.codigoRnas(lab.rnas_codigo) && (pl.rnas_tipo === 'rnas' || pl.rnas_sigla === lab.rnas_sigla)) return { rnas_tipo: pl.rnas_tipo, rnas_codigo: pl.rnas_codigo || '', rnas_sigla: pl.rnas_sigla || '', rnas_nombre: pl.rnas_nombre || '' };
    throw falla(r.error, 400);
  }
  function datosDe(b, previa = null) {
    const bt = b.titular || {};
    const pais = limpio(bt.pais, 60) || V.PAIS_DEFECTO;
    const provincia = limpio(bt.provincia, 80);
    const t = Object.assign(limpiarPersona(bt), {
      cuit: String(bt.cuit || '').replace(/\D/g, '').slice(0, 11), nacionalidad: limpio(bt.nacionalidad, 60), email: limpio(bt.email, 120), celular: limpio(bt.celular, 30),
      domicilio: limpio(bt.domicilio, 120), localidad: limpio(bt.localidad, 80),
      // En la Argentina, la provincia sale de la lista oficial (lo que no coincide queda vacío y el envío lo pide)
      provincia: V.esArgentina(pais) ? (V.PROVINCIAS.find((x) => x.toLowerCase() === provincia.toLowerCase()) || '') : provincia,
      codigoPostal: limpio(bt.codigoPostal, 16).replace(/\s+/g, '').toUpperCase().slice(0, 12), pais
    });
    const familiares = (Array.isArray(b.familiares) ? b.familiares : []).slice(0, 12).map((x, i) => Object.assign(limpiarPersona(x), { id: String(x.id || `fam${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `fam${i + 1}`, vinculo: V.VINCULOS.includes(x.vinculo) ? x.vinculo : 'Otro' }));
    const lab = b.laboral || {};
    const unidad = V.UNIDADES[V.idUnidad(b.unidad)] ? V.idUnidad(b.unidad) : 'care';
    const mods = V.UNIDADES[unidad].modalidades;
    const ddjj = Object.assign(V.limpiarDdjj(b.ddjj, { titular: t, familiares }), { completada: !!(b.ddjj && b.ddjj.completada) });
    const modalidad = mods.includes(b.modalidad) ? b.modalidad : mods[0];
    const os = obraSocialDe(lab, previa);
    return {
      unidad, modalidad, planId: String(b.planId || ''), titular: t, familiares,
      // El texto libre de antes (obraSocialActual) queda solo en las Fichas viejas que no eligieron del padrón
      laboral: Object.assign({ cuitEmpleador: String(lab.cuitEmpleador || '').replace(/\D/g, '').slice(0, 11), razonSocialEmpleador: String(lab.razonSocialEmpleador || '').slice(0, 120), aportePerCapita: Math.max(0, Number(lab.aportePerCapita) || 0) }, os, { obraSocialActual: os.rnas_tipo ? '' : String(lab.obraSocialActual || '').slice(0, 120) }),
      // Solo la modalidad (Génesis): nunca números de tarjeta, códigos de seguridad ni CBU
      ddjj, modalidadPago: V.limpiarModalidadPago(modalidad, b.modalidadPago), notasBroker: String(b.notasBroker || '').slice(0, 1000)
    };
  }

  /* Archivos: las mismas reglas que el servidor */
  const MB = 1024 * 1024;
  const MIME_VIDEO = { mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', ogg: 'video/ogg', flv: 'video/x-flv', mpg: 'video/mpeg', wmv: 'video/x-ms-wmv' };
  const nombreArchivo = (archivo, tipo) => String(archivo.name || tipo).replace(/[\\/\r\n"]/g, '_').slice(0, 160);
  /**
   * La videollamada del broker: solo video (se mira el contenido, no la extensión; un audio no pasa);
   * la grabación de la auditoría: audio o video; el resto: PDF o foto (y si la lee la IA, no HEIC).
   * Devuelve el tipo final del archivo.
   */
  async function reglasDemo(tipo, archivo) {
    const T = V.TIPOS_DOC[tipo];
    const mime = String(archivo.type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    if (T.soloVideo) {
      if (/^audio\//.test(mime)) throw falla('Es un audio: el broker solo puede subir videollamadas grabadas. Las auditorías telefónicas las hacen nuestras auditoras.', 400);
      if (!/^video\//.test(mime) && mime !== 'application/octet-stream') throw falla(`Subí la videollamada grabada (${SALUD.medios.FORMATOS_VIDEO}).`, 400);
      if (archivo.size > 600 * MB) throw falla('El archivo supera el máximo de 600 MB.', 413);
      const md = SALUD.medios;
      let a;
      try { a = await md.analizar(md.lectorBlob(archivo), archivo.size); } catch (e) { throw falla('No se pudo leer el archivo: probá de nuevo.', 400); }
      const v = md.veredicto(a, mime);
      if (!v.ok) throw falla(v.motivo, 400);
      return mime === 'application/octet-stream' ? MIME_VIDEO[a.formato] || 'video/mp4' : mime;
    }
    if (T.multimedia) {
      if (!/^(audio|video)\//.test(mime)) throw falla('Subí la grabación en audio o video.', 400);
      if (archivo.size > 600 * MB) throw falla('El archivo supera el máximo de 600 MB.', 413);
      return mime;
    }
    if (/^(audio|video)\//.test(mime)) throw falla(`${T.nombre}: subí un PDF o una foto, no un audio ni un video.`, 400);
    if (!/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(mime)) throw falla('Subí un PDF o una foto (JPG, PNG, WEBP o HEIC).', 400);
    if (T.ia && /^image\/hei[cf]$/.test(mime)) throw falla('La IA no lee fotos HEIC: subila en JPG o PNG (en el iPhone: Ajustes › Cámara › Formatos › «Más compatible»).', 400);
    if (archivo.size > 25 * MB) throw falla('El archivo supera el máximo de 25 MB.', 413);
    return mime;
  }

  /* Lectura de documentos en la demostración: en el simulador de claude.ai, Claude lee la foto del DNI; si no, se simula */
  const fechaAR = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  function lecturaSimulada(f, tipo) {
    const t = f.titular || {};
    const lab = f.laboral || {};
    const cap = V.personasDe(f).length;
    const F = SALUD.calculos.fechas;
    if (tipo === 'dni_frente') return { dni: Number(V.dniNorm(t.dni) || 0).toLocaleString('es-AR'), apellido: String(t.apellido || '').toUpperCase(), nombre: String(t.nombre || '').toUpperCase(), sexo: t.sexo || '', nacionalidad: String(t.nacionalidad || '').toUpperCase(), nacimiento: fechaAR(t.nacimiento), vencimiento: fechaAR(F.sumarDias(hoy(), 900)), ejemplar: 'B' };
    if (tipo === 'dni_dorso') return { cuil: V.formatoCuit(t.cuit), domicilio: [t.domicilio, t.localidad, t.provincia].filter(Boolean).join(', '), lugar_nacimiento: '' };
    if (tipo === 'codem') return { cuil: t.cuit, nombre: `${t.nombre} ${t.apellido}`, obra_social_codigo: lab.rnas_codigo || '', obra_social_nombre: lab.rnas_nombre || lab.rnas_sigla || lab.obraSocialActual || '', empleador_cuit: lab.cuitEmpleador, grupo_familiar: (f.familiares || []).map((x) => ({ nombre: x.nombre, dni: x.dni, cuil: '', parentesco: x.vinculo })) };
    if (tipo === 'sabana') return { cuil: t.cuit, empleador_cuit: lab.cuitEmpleador, periodos: [1, 2, 3, 4, 5, 6].map((k) => ({ periodo: F.sumarMeses(F.periodo(hoy()), -k), remuneracion: 0, aporte_os: (lab.aportePerCapita * cap) * 0.4, contribucion_os: (lab.aportePerCapita * cap) * 0.6 })) };
    if (tipo === 'ddjj') return { firmada: true, patologias: V.patologiasDeclaradas(f).map((x) => x.que.split(':')[0]) };
    if (tipo === 'cdil') return { cuil: t.cuit, empleador_cuit: lab.cuitEmpleador, fecha_alta: '', situacion: 'Relación de dependencia' };
    if (tipo === 'cert_negativa') return { cuil: t.cuit, tiene_relacion_laboral: V.modalidadDe(f).aportes, fecha_emision: hoy() };
    return null;
  }
  const PEDIDO_DNI = {
    dni_frente: 'La imagen es el FRENTE de un DNI argentino. Leé los datos tal como aparecen impresos. Respondé solo con un objeto JSON con estas claves (texto; vacío si no se lee): dni, apellido, nombre, sexo (F, M o X), nacionalidad, nacimiento (como aparece), vencimiento (como aparece), ejemplar.',
    dni_dorso: 'La imagen es el DORSO de un DNI argentino. Leé los datos tal como aparecen impresos. Respondé solo con un objeto JSON con estas claves (texto; vacío si no se lee): cuil, domicilio, lugar_nacimiento.'
  };
  /** Claude lee la foto del DNI (simulador de claude.ai); devuelve null si no puede. */
  async function leerDniConIA(tipo, archivo) {
    const cl = datos.claude;
    if (!(PEDIDO_DNI[tipo] && cl && datos.ia && datos.ia.imagenes && archivo && /^image\//.test(archivo.type))) return null;
    try { const x = await cl.sample.json(PEDIDO_DNI[tipo], { images: [archivo] }); return x && typeof x === 'object' ? x : null; } catch (e) { return null; }
  }
  async function leerDocumento(f, tipo, archivo) {
    const ia = await leerDniConIA(tipo, archivo);
    if (ia) return { lectura: ia, estado: 'leido', conIA: true };
    const x = lecturaSimulada(f, tipo);
    return { lectura: x, estado: x ? 'leido' : 'sin_ia', conIA: false };
  }
  async function sha256Archivo(archivo) {
    if (root.crypto && root.crypto.subtle && archivo.size < 200 * 1024 * 1024) return Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256', await archivo.arrayBuffer()))).map((b) => b.toString(16).padStart(2, '0')).join('');
    return C.hex(C.sha256(`${archivo.name}:${archivo.size}:${archivo.lastModified}`));
  }

  /* Archivos «en espera» (Ficha nueva o sección que se edita): quedan en este navegador hasta guardar */
  const previosDemo = new Map();
  const previoPublico = (p) => ({ id: p.id, tipo: p.tipo, nombre: p.nombre, mime: p.mime, tamano: p.tamano, sha256: p.sha256, subidoEn: p.subidoEn, estadoLectura: p.estadoLectura || '', lectura: p.lectura || null, leidoConIA: !!p.leidoConIA, lecturaDemo: !!p.lecturaDemo, simulada: !!p.simulada });
  /** Adjunta a la Ficha los archivos en espera (todos o ninguno: primero controla cada uno), como el servidor. */
  async function adjuntarDemo(f, ids) {
    const elegidos = [...new Set(Array.isArray(ids) ? ids.map(String) : [])].slice(0, 40).map((id) => {
      const p = previosDemo.get(id);
      if (!p || p.usuarioId !== u().id) throw falla('Uno de los archivos ya no está disponible: volvé a subirlo.', 400);
      if (esBroker() && !V.brokerPuedeSubir(f, p.tipo)) throw falla(`${V.TIPOS_DOC[p.tipo].nombre}: no corresponde a esta Ficha o no se puede agregar en esta etapa.`, 409);
      return p;
    });
    const nuevos = [];
    for (const p of elegidos) {
      previosDemo.delete(p.id);
      const T = V.TIPOS_DOC[p.tipo];
      const d = { id: p.id, tipo: p.tipo, nombre: p.nombre, mime: p.mime, tamano: p.tamano, sha256: p.sha256, subidoPor: u().nombre || u().usuario, subidoPorId: u().id, subidoEn: p.subidoEn, interno: false };
      // Lo diferido que llega después del envío (DNI de los familiares) no cambia lo que se firmó
      if (T.diferido && f.estado !== 'borrador') d.diferido = true;
      try { await datos.archivosLocales.guardar(`ficha:${d.id}`, p.archivo); } catch (e) { d.soloMetadatos = true; }
      if (T.ia) {
        // Lo que leyó la IA se conserva; lo simulado se congela con los datos de la Ficha guardada
        if (p.estadoLectura && !p.simulada) Object.assign(d, { lectura: p.lectura, estadoLectura: p.estadoLectura, leidoConIA: !!p.leidoConIA, lecturaDemo: !p.leidoConIA });
        else { const x = lecturaSimulada(f, p.tipo); Object.assign(d, { lectura: x, estadoLectura: x ? 'leido' : 'sin_ia', leidoConIA: false, lecturaDemo: true }); }
      }
      f.documentos.push(d);
      if (UNICOS.includes(d.tipo)) reemplazar(f, d);
      if (V.esPermanente(d)) d.permanente = true;
      evento(f, 'Documento subido', `${T.nombre}: ${d.nombre}`);
      nuevos.push(d);
    }
    return nuevos;
  }

  /**
   * Estado 2: el contrato y la DDJJ salen solos apenas la Ficha llega a la firma del afiliado (como en el
   * servidor). No se reenvían si ya hay un envío vigente para el mismo contenido, salvo que Auditoría lo pida.
   */
  function contratoDemo(f, { por = SISTEMA, forzar = false } = {}) {
    if (f.estado !== 'firma_afiliado') return null;
    const fa = f.firmaAfiliado;
    if (!forzar && fa && fa.estado !== 'firmada' && Date.parse(fa.vence) > Date.now() && fa.hashFicha === V.hashFicha(db(), f)) return null;
    const t = f.titular;
    const canales = [t.celular ? 'whatsapp' : '', t.email ? 'email' : ''].filter(Boolean);
    f.firmaAfiliado = { estado: 'enviada', enviadoEn: ahora(), enviadoPor: { id: por.id, nombre: por.nombre, usuario: por.usuario }, hashFicha: V.hashFicha(db(), f), canales, demo: true, documentos: [], vence: new Date(Date.now() + 72 * 3600000).toISOString() };
    evento(f, 'Contrato y DDJJ enviados al afiliado', `${V.canalesTexto(canales) || 'enlace generado'} (demostración)`, false, por);
    return { link: null, canales, documentos: [], demo: true };
  }
  /** Estado 4: QR de ARCA al afiliado; el aviso de cambio de Clave Fiscal va solo si NO hubo autogestión. */
  function enviarQr(f, d) {
    const t = f.titular || {};
    const link = `${location.origin}/api/qr-arca/demo-${d.id}`;
    const msj = V.mensajeQrArca(f, { link, empresa: V.unidadDe(f).nombre });
    const canales = [t.celular ? 'whatsapp' : '', t.email ? 'email' : ''].filter(Boolean);
    f.arca = Object.assign(f.arca || { autogestion: false }, { estado: 'finalizada', qr: { docId: d.id, sha256: d.sha256, subidoEn: d.subidoEn, enviadoEn: ahora(), enviadoPor: yo(), canales, conAvisoClave: msj.conAvisoClave, demo: true, mensaje: msj.texto } });
    // Seguridad: terminada la gestión en ARCA, la Clave Fiscal cifrada se destruye
    purgarClave(f, 'Gestión en ARCA terminada: se envió el QR');
    evento(f, 'QR de ARCA enviado al afiliado', `${V.canalesTexto(canales) || 'sin contacto'} (demostración)${msj.conAvisoClave ? ' · con el aviso para cambiar la Clave Fiscal' : ' · autogestión: sin aviso de Clave Fiscal'}`);
    mover(f, 'por_aprobar', `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
    return { link, canales, conAvisoClave: msj.conAvisoClave, asunto: msj.asunto, texto: msj.texto };
  }
  function aprobarDemo(f) {
    const ev = { id: nuevoId('evt'), tipo: 'ficha.aprobada', payload: { fichaId: f.id, numero: f.numero, unidad: V.unidadDe(f).id, modalidad: f.modalidad }, creadoEn: ahora(), entregas: [] };
    const entrega = (destino, fn) => { try { ev.entregas.push({ destino, estado: 'ok', intentos: 1, resultado: fn(), entregadoEn: ahora() }); } catch (e) { ev.entregas.push({ destino, estado: 'error', intentos: 1, ultimoError: e.message }); } };
    entrega('interno:padron', () => { const a = V.afiliadoDesde(db(), f, { nuevoId, hoy: hoy() }); L('afiliados').push(a); f.afiliadoId = a.id; return { afiliadoId: a.id, numero: a.numero }; });
    entrega('interno:credenciales', () => { if (SALUD.credServicio && SALUD.credAlta) return SALUD.credServicio.altaDesdeFichaDemo(f); const r = C.opsEmitir(db(), { hoy: hoy(), afiliadoIds: [f.afiliadoId], nuevoId, usuario: 'sistema' }); r.ops.forEach((op) => { if (op.op === 'insert') L(op.col).push(op.rec); else { const x = L(op.col).find((y) => y.id === op.id); if (x) Object.assign(x, op.patch); } }); return { emitidas: r.emitidas }; });
    entrega('interno:comisiones', () => { const c = V.comisionDe(db(), f, { nuevoId, hoy: hoy() }); L('comisiones').push(c); f.comision = { id: c.id, monto: c.monto, estado: c.estado }; return { comisionId: c.id, monto: c.monto }; });
    L('eventos').push(ev);
    f.triggers = { eventoId: ev.id, entregas: ev.entregas.map((x) => ({ destino: x.destino, estado: x.estado, resultado: x.resultado || null })) };
    return ev;
  }
  /** Sello de la auditora, aprobación del Médico Auditor u override: firma personal con PIN (HMAC en la demostración). */
  async function firmaPersonal(f, etapa, pin, evidencia, extra) {
    const e = V.eslabon(db(), f, etapa, { evidencia });
    const s = await SALUD.firmaServicio.firmarTexto(pin, e.texto);
    const fr = Object.assign(e, { id: nuevoId('ffi'), algoritmo: s.algoritmo, valor: s.valor, claveDemo: s.claveDemo, huella: s.huella, firmante: Object.assign({ tipo: etapa, nombre: s.nombre || u().nombre, usuario: u().usuario, userId: u().id, matricula: s.matricula || '' }, extra || {}), estado: 'valida' });
    fr.hashEslabon = V.hashEslabon(fr);
    L('firmasFicha').push(fr);
    return fr;
  }
  const materializarMotivos = () => { const l = L('motivosFicha'); if (!l.length) V.MOTIVOS_BASE.forEach((m, i) => l.push(Object.assign({ activo: true, orden: i, creadoEn: ahora(), creadoPor: 'sistema' }, m))); return l; };

  const demo = {
    demo: true,
    async crear(b) {
      if (!(esBroker() || datos.rol === 'admin')) throw falla('Cargan Fichas los brokers.', 403);
      const d = datosDe(b);
      if (V.enListaNegra(db(), V.identificadores(d)).length) throw falla('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.', 403);
      const n = L('fichas').reduce((m, f) => Math.max(m, Number(String(f.numero).replace(/\D/g, '')) || 0), 0) + 1;
      const f = Object.assign({ id: nuevoId('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', broker: yo(), documentos: [], historial: [], historialInterno: [], transiciones: [], creadoEn: ahora(), estadoDesde: ahora() }, d);
      evento(f, 'Ficha creada');
      // El DNI y la documentación que se subieron en espera pasan a ser de la Ficha
      await adjuntarDemo(f, b.previos);
      L('fichas').push(f);
      recalcular(f);
      return listo({ ficha: f });
    },
    /** Edición del broker: en carga, todo; observada, solo lo que habilitó la administrativa (el plan, nunca). */
    async guardar(id, b) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (!propia(f) && datos.rol !== 'admin') throw falla('Solo el broker que la cargó la edita.', 403);
      const observada = f.estado === 'observada';
      // La sección que el broker estaba editando ya no está habilitada (Auditoría cambió lo que puede corregir): no se guarda
      const sec = b && typeof b.seccion === 'string' ? b.seccion : '';
      if (observada && ['unidad'].concat(V.SECCIONES_DATOS).includes(sec) && !V.brokerPuedeCorregir(f, sec)) throw falla(V.seccionYaNoHabilitada(sec), 409);
      if (!V.brokerEditaDatos(f)) throw falla(observada ? V.SIN_DATOS_HABILITADOS : 'Una vez enviada, la Ficha no se puede editar: seguila en el tablero.', 409);
      // Observada: de lo que llega solo se toma lo habilitado; el resto (y lo que firmó el afiliado) queda como estaba
      const d = V.fusionarCorreccion(f, datosDe(b, f));
      if (observada) {
        const pi = V.problemaIdentidadTitular(d.titular);
        if (pi) throw falla(pi, 400);
      }
      if (V.enListaNegra(db(), V.identificadores(d)).length) throw falla('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.', 403);
      const antes = V.huellaPartes(f);
      Object.assign(f, d, { actualizadoEn: ahora() });
      const despues = V.huellaPartes(f);
      if (observada) {
        // Qué secciones tocó (también la confirmación de la DDJJ): sus problemas frenan el reenvío
        V.marcarCorreccion(f, antes, { ahora: ahora(), por: quien() });
        if (antes.datos !== despues.datos || antes.ddjj !== despues.ddjj) evento(f, 'Datos corregidos tras la observación', [antes.datos !== despues.datos ? 'datos' : '', antes.ddjj !== despues.ddjj ? 'pre-auditoría de la DDJJ' : ''].filter(Boolean).join(' y '));
      }
      recalcular(f);
      return listo({ ficha: f });
    },
    // Archivos en espera: el DNI se sube (y se lee) desde la Ficha nueva, sin guardar el borrador
    async subirPrevio(tipo, archivo, onProgreso) {
      if (!(esBroker() || datos.rol === 'admin')) throw falla('Cargan Fichas los brokers.', 403);
      const T = V.TIPOS_DOC[tipo];
      if (!T || T.interno || T.generado || /^evidencia/.test(tipo)) throw falla('Tipo de documento inválido.', 400);
      if ([...previosDemo.values()].filter((p) => p.usuarioId === u().id).length >= 60) throw falla('Tenés muchos archivos sin guardar: guardá la Ficha o quitá alguno.', 429);
      const mime = await reglasDemo(tipo, archivo);
      if (onProgreso) onProgreso(0.3);
      const p = { id: nuevoId('fdo'), usuarioId: u().id, tipo, nombre: nombreArchivo(archivo, tipo), mime, tamano: archivo.size, sha256: await sha256Archivo(archivo), subidoEn: ahora(), archivo };
      if (onProgreso) onProgreso(0.6);
      if (/^dni_(frente|dorso)$/.test(tipo)) {
        const ia = await leerDniConIA(tipo, archivo);
        // Sin IA, la lectura se simula con los datos del formulario (y se congela al guardar)
        Object.assign(p, ia ? { estadoLectura: 'leido', lectura: ia, leidoConIA: true } : { estadoLectura: 'leido', lectura: null, lecturaDemo: true, simulada: true });
      }
      previosDemo.set(p.id, p);
      if (onProgreso) onProgreso(1);
      return previoPublico(p);
    },
    async previo(id) { const p = previosDemo.get(id); if (!p || p.usuarioId !== u().id) throw falla('Ese archivo ya no está en espera.', 404); return previoPublico(p); },
    async quitarPrevio(id) { const p = previosDemo.get(id); if (p && p.usuarioId === u().id) previosDemo.delete(id); return { ok: true }; },
    lecturaSimulada: (f, tipo) => lecturaSimulada(f, tipo),
    /** «Guardar cambios» de la sección DNI o Documentación: adjunta lo que está en espera y quita lo marcado. */
    async adjuntar(id, b) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (!propia(f) && datos.rol !== 'admin') throw falla('Solo el broker que la cargó la edita.', 403);
      exigir(f, ['borrador', 'observada'], 'Una vez enviada, la Ficha no se puede editar: seguila en el tablero.');
      const quitar = [...new Set(Array.isArray(b.quitar) ? b.quitar.map(String) : [])].slice(0, 40);
      if (quitar.length && f.estado !== 'borrador') throw falla('Solo se quitan documentos mientras la Ficha está en carga.', 403);
      const qs = quitar.map((x) => {
        const d = f.documentos.find((y) => y.id === x && !y.eliminado);
        if (!d || d.interno) throw falla('Documento no encontrado.', 404);
        if (V.esPermanente(d) || d.generado || d.permanente) throw falla('Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.', 403);
        return d;
      });
      const nuevos = await adjuntarDemo(f, b.ids);
      qs.forEach((d) => Object.assign(d, { eliminado: true, eliminadoEn: ahora(), eliminadoPor: yo() }));
      recalcular(f);
      return listo({ agregados: nuevos.length, quitados: qs.length, ficha: f });
    },
    async subir(id, tipo, archivo, onProgreso) {
      const f = ficha(id);
      if (!f || (esTelefonica() && !modelo.visibleTelefonica(f, u()))) throw falla('No existe esa Ficha.', 404);
      const T = V.TIPOS_DOC[tipo];
      if (!T || T.generado || /^evidencia/.test(tipo)) throw falla('Tipo de documento inválido.', 400);
      if (esBroker()) {
        if (!propia(f)) throw falla('No es tu Ficha.', 403);
        if (T.interno) throw falla('Ese documento lo sube Auditoría.', 403);
        if (!V.brokerPuedeSubir(f, tipo)) throw falla(!V.subeBroker(f, tipo) ? 'Ese documento no corresponde a esta Ficha.' : (V.ESTADOS[f.estado] || {}).final ? 'La Ficha ya está cerrada.' : V.SIN_DOC_HABILITADO, 409);
      } else if (esTelefonica() && tipo !== 'grabacion_auditoria') throw falla('Desde la auditoría telefónica se carga solo el audio de la llamada.', 403);
      else if (!auditaTel()) throw falla('Solo Auditoría y Administración agregan documentos a una Ficha enviada.', 403);
      else if (tipo === 'grabacion_auditoria' && (esTelefonica() || f.estado === 'auditoria_telefonica')) {
        exigir(f, ['auditoria_telefonica'], 'El audio de la llamada se carga en «2. Auditoría telefónica / Contratos».');
        if (!SALUD.telefonica.corresponde(f)) throw falla('Este plan no lleva auditoría telefónica.', 409);
        if (SALUD.telefonica.estadoDe(f) === 'cerrada') throw falla('La auditoría telefónica ya se cerró: su grabación quedó en el legajo.', 409);
      } else if (tipo === 'qr_arca') {
        exigir(f, ['traspaso'], 'El QR de ARCA se carga en «4. Cierre y emisión de QR», después de la aprobación médica.');
        const ea = V.estadoArca(f);
        if (ea !== 'cargada') throw falla(ea === 'solicitada' ? 'El broker todavía no cargó la Clave Fiscal ni informó la autogestión.' : 'Primero pedile la Clave Fiscal al broker: «Solicitar Clave Fiscal».', 409);
        const v = V.verificarCadena(db(), f, verificarFirmaDemo);
        if (!v.valida) throw falla(`La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ''}: revisala antes de enviar el QR.`, 409);
      } else if (T.diferido) { if (!V.subeDiferidoInterno(f)) throw falla('La Ficha está rechazada o desistida.', 409); }
      else if (['traspaso', 'clave_fiscal'].includes(f.estado) ? tipo !== 'comprobante_traspaso' : !['borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica'].includes(f.estado)) throw falla('En esta etapa no se agregan documentos: cambiarían lo que ya se firmó.', 409);
      const mime = await reglasDemo(tipo, archivo);
      if (onProgreso) onProgreso(0.25);
      const d = { id: nuevoId('fdo'), tipo, nombre: nombreArchivo(archivo, tipo), mime, tamano: archivo.size, sha256: await sha256Archivo(archivo), subidoPor: u().nombre || u().usuario, subidoPorId: u().id, subidoEn: ahora(), interno: !!T.interno };
      if (T.diferido && f.estado !== 'borrador') d.diferido = true;
      try { await datos.archivosLocales.guardar(`ficha:${d.id}`, archivo); } catch (e) { d.soloMetadatos = true; }
      if (onProgreso) onProgreso(0.55);
      if (T.ia) { const r = await leerDocumento(f, tipo, archivo); Object.assign(d, { lectura: r.lectura, estadoLectura: r.estado, lecturaDemo: !r.conIA, leidoConIA: r.conIA }); }
      f.documentos.push(d);
      if (UNICOS.includes(tipo)) reemplazar(f, d);
      if (V.esPermanente(d)) d.permanente = true;
      evento(f, 'Documento subido', `${T.nombre}: ${d.nombre}`, d.interno);
      // El audio de la llamada pasa a ser la grabación de la auditoría telefónica en curso (y no se puede borrar)
      if (tipo === 'grabacion_auditoria' && f.estado === 'auditoria_telefonica' && SALUD.telefonica.corresponde(f)) { iniciarTel(f); SALUD.telefonica.vincularGrabacion(f, d, quien(), { ahora: ahora() }); }
      recalcular(f);
      const qr = tipo === 'qr_arca' ? enviarQr(f, d) : null;
      if (onProgreso) onProgreso(1);
      return listo({ documento: d, qr, ficha: f });
    },
    async quitarDoc(id, docId) {
      const f = ficha(id);
      const d = f && f.documentos.find((x) => x.id === docId && !x.eliminado);
      if (!d || (esBroker() && d.interno)) throw falla('Documento no encontrado.', 404);
      if (V.esPermanente(d) || d.generado || d.permanente) { evento(f, 'Intento de borrar un documento del legajo', d.nombre, true); throw falla('Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.', 403); }
      if (!(propia(f) && f.estado === 'borrador')) throw falla('Solo se quitan documentos mientras la Ficha está en carga.', 403);
      Object.assign(d, { eliminado: true, eliminadoEn: ahora(), eliminadoPor: yo() });
      recalcular(f);
      return listo({ ok: true });
    },
    async urlDoc(id, docId) {
      try { const b = await datos.archivosLocales.leer(`ficha:${docId}`); if (b) return URL.createObjectURL(b); } catch (e) { /* sin archivo en este navegador */ }
      // Datos de ejemplo (sin archivo): una grabación y una videollamada de muestra, para escucharlas y verlas
      const f = ficha(id);
      const d = f && (f.documentos || []).find((x) => x.id === docId);
      if (d && d.demo && d.tipo === 'grabacion_auditoria') return URL.createObjectURL(audioEjemplo(d.sha256 || d.id));
      if (d && d.demo && d.tipo === 'consentimiento' && SALUD.videoEjemplo) return SALUD.videoEjemplo;
      return null;
    },
    /** Audio de ejemplo para «Simular el audio de la llamada» (demostración). */
    audioEjemplo(semilla) { return audioEjemplo(semilla, 9); },
    /** Guardado en vivo de la auditoría telefónica: no vuelve a dibujar la pantalla. */
    async telGuardar(id, b) {
      const f = ficha(id);
      guardiaTel(f, 'tel-guardar');
      exigir(f, ['auditoria_telefonica']);
      const nueva = !T.vigente(f);
      iniciarTel(f);
      T.guardarAvance(f, b || {}, quien(), { ahora: ahora() });
      // La primera vez se dibuja de nuevo (aparece «en curso»); después, sin tocar lo que se está escribiendo
      datos.refrescar(nueva ? undefined : { silencioso: true });
      return { ficha: f, desactualizado: T.desactualizado(db(), f), nueva };
    },
    async telConfig() {
      if (!modelo.veInformeTelefonico(datos.rol)) throw falla('La fórmula de la auditoría telefónica es del equipo de Auditoría.', 403);
      const c = T.config(db());
      return { config: datos.rol === 'admin' ? c : Object.assign({}, c, { parametros: [], parametrosOcultos: true, versiones: [] }) };
    },
    async guardarTelConfig(b) {
      if (datos.rol !== 'admin') throw falla('La fórmula de preguntas y los parámetros del análisis los edita solo Dirección y administración.', 403);
      const r = T.guardarConfig(db(), b || {}, quien(), { ahora: ahora(), nuevoId });
      return listo({ config: T.config(db()), resultado: r });
    },
    /** Envío a Auditoría (y reenvío después de una observación). */
    async enviar(id) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (!propia(f) && datos.rol !== 'admin') throw falla('Envía la Ficha el broker que la cargó.', 403);
      exigir(f, ['borrador', 'observada'], 'La Ficha ya está en Auditoría.');
      recalcular(f);
      const p = V.validarEnvio(db(), f, hoy());
      if (p.length) throw falla(p[0], 400, { problemas: p });
      if (f.estado === 'observada') {
        // Adónde vuelve: si corrigió datos, al Estado 1; si cambió lo firmado, a firmar de nuevo; si no, al mismo paso
        const r = V.destinoReenvio(db(), f, verificarFirmaDemo);
        if (r.anular) {
          const n = V.anularFirmas(db(), f, yo(), ahora());
          if (n) evento(f, 'Firmas anuladas por la corrección', `${n} firma(s): ${r.motivo}`, true);
        }
        if (r.destino === 'en_auditoria' && f.auditoria && f.auditoria.resultado) f.auditoria = { observacion: f.auditoria.observacion || '', anterior: { auditora: f.auditoria.auditora, aprobadaEn: f.auditoria.aprobadaEn, hashDocumento: f.auditoria.hashDocumento } };
        avisar(V.reenviar(f, quien(), { destino: r.destino, detalle: r.motivo || 'Reenviada con lo pedido' }));
        evento(f, 'Reenviada con lo pedido', r.motivo);
        contratoDemo(f);
      } else {
        const aud = [{ id: 'demo-auditor', nombre: datos.DEMO_USUARIOS.auditor.nombre, turno: V.turnoDe() }, { id: 'demo-aud-tarde', nombre: 'Lic. Romina Sosa', turno: V.turnoDe() === 'manana' ? 'tarde' : 'manana' }];
        const a = V.asignar(db(), aud, ahora());
        mover(f, 'enviada', 'Ingresada');
        Object.assign(f, { enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, 'Ingresada: enviada a Administración de Auditoría', `Turno ${V.TURNOS[a.turno]}`);
        evento(f, 'Asignada por turno', a.auditor ? a.auditor.nombre : 'sin auditora del turno', true);
      }
      return listo({ ficha: f });
    },
    /** Estado 4: el broker carga la Clave Fiscal que pidió Administración (o informa la autogestión del afiliado). */
    async claveFiscal(id, b) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (!propia(f) && datos.rol !== 'admin') throw falla('La Clave Fiscal la carga el broker de la Ficha.', 403);
      const autogestion = !!(b && b.autogestion === true);
      let cifrada = null;
      if (!autogestion) {
        const problema = V.validarClaveArca(b && b.clave);
        if (problema) throw falla(problema, 400);
      }
      // Primero el control de etapa (no se cifra nada si no corresponde)
      if (f.estado !== 'clave_fiscal' || V.estadoArca(f) !== 'solicitada') throw falla('Administración todavía no pidió la Clave Fiscal de esta Ficha (o ya la recibió).', 409);
      if (!autogestion) cifrada = await cifrarDemo(String(b.clave), `arca:${f.id}`);
      const aviso = V.cargarClave(f, quien(), { autogestion, cifrada, ahora: ahora() });
      evento(f, autogestion ? 'Autogestión informada por el broker' : 'Clave Fiscal cargada', autogestion ? 'Autogestión realizada por el afiliado: no se manda el aviso de cambio de clave' : 'Guardada cifrada (AES-256-GCM)');
      avisar(aviso);
      return listo({ ficha: f });
    },
    async verificarIdentidad(b) { const bl = V.enListaNegra(db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (b.dnis || []).map((x) => ({ dni: x })) })); return { bloqueado: bl.length > 0, mensaje: bl.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' }; },
    async accion(id, accion, b = {}) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (esBroker()) throw falla('Esta acción es interna.', 403);
      guardiaTel(f, accion);
      let firma = null;
      if (accion === 'tel-guardar') {
        exigir(f, ['auditoria_telefonica']);
        iniciarTel(f);
        T.guardarAvance(f, b, quien(), { ahora: ahora() });
        return listo({ ficha: f, desactualizado: T.desactualizado(db(), f) });
      }
      if (accion === 'tel-intento') {
        // Enchufe 2: cada intento de llamado (fecha y hora, canal, resultado y preaviso por WhatsApp)
        exigir(f, ['auditoria_telefonica']);
        iniciarTel(f);
        const i = T.registrarIntento(db(), f, b, quien(), { ahora: ahora() });
        const nom = (T.RESULTADOS_INTENTO.find((x) => x.id === i.resultado) || {}).nombre || i.resultado;
        evento(f, 'Intento de llamado', `${i.numero}.º intento · ${nom}${i.preaviso === 'enviado' ? ' · preaviso por WhatsApp' : ''}${i.reprogramadoPara ? ` · reprogramado para el ${SALUD.calculos.fechas.fechaHora(i.reprogramadoPara)}` : ''}${i.fueraDeFranja ? ' · fuera de la franja' : ''}`, true);
        return listo({ intento: i, ficha: f });
      }
      if (accion === 'tel-analisis') {
        // Informe de análisis IA (orientativo): cruza el audio (su transcripción), la DDJJ y lo que marcó la auditora
        exigir(f, ['auditoria_telefonica']);
        const r = T.vigente(f);
        if (!r || r.estado !== 'en_curso') throw falla(r ? 'La auditoría telefónica ya se cerró: el informe quedó en el legajo.' : 'Primero empezá la auditoría.', 409);
        const inf = await analizarDemo(f);
        T.guardarInforme(f, inf);
        evento(f, 'Informe orientativo de la auditoría telefónica', nombreSemaforo(inf), true);
        return listo({ informe: inf, ficha: f });
      }
      if (accion === 'tel-decidir') {
        // Sobre una auditoría no conforme decide Auditoría comercial: seguir (con el motivo) o pedir una nueva
        if (!audita()) throw falla('Sobre una auditoría telefónica no conforme decide Auditoría comercial o Dirección.', 403);
        const d = T.decidir(f, b, quien(), { ahora: ahora() });
        if (d.accion === 'continuar') {
          mover(f, V.siguiente(f), 'Auditoría telefónica no conforme: Auditoría comercial decidió seguir');
          evento(f, 'Decisión sobre la auditoría telefónica', `Sigue: ${d.motivo}`, true);
          firma = contratoDemo(f);
        } else evento(f, 'Decisión sobre la auditoría telefónica', `Nueva auditoría pedida: ${d.motivo}`, true);
        return listo({ ficha: f, decision: d, firma });
      }
      if (accion === 'tomar') {
        if (!audita()) throw falla('Solo Auditoría toma Fichas.', 403);
        exigir(f, ['enviada', 'en_auditoria']);
        if (f.estado === 'enviada') mover(f, 'en_auditoria', 'Tomada por Administración de Auditoría');
        Object.assign(f, { asignadaA: { id: u().id, nombre: u().nombre }, tomadaEn: ahora() });
        evento(f, 'Tomada por Auditoría', '', true);
      } else if (accion === 'predictamen') {
        if (!audita() && !esMedico()) throw falla('Solo Auditoría.', 403);
        recalcular(f);
      } else if (accion === 'fase1' || accion === 'ingreso') {
        // Estado 1: control de documentación y aportes → enrutamiento según el plan
        if (!audita()) throw falla('El control de documentación y aportes es de Administración de Auditoría.', 403);
        exigir(f, ['enviada', 'en_auditoria', 'auditoria_medica']);
        recalcular(f);
        if (b.resultado === 'observar') { avisar(V.observar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario, permisos: b.permisos })); evento(f, 'Observada', f.observacion.motivo); evento(f, 'Correcciones habilitadas', V.textoCorrecciones(f)); }
        else if (b.resultado === 'aprobar') {
          if (V.faltantes(f).length) throw falla(`Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`, 400);
          if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw falla('Hay datos en la lista negra.', 409);
          const ck = b.checklist || {};
          const control = V.checklistIngreso(f);
          const falta = control.filter(([k]) => ck[k] !== true);
          if (falta.length) throw falla(`Para aprobar, tildá todo el control: ${falta.map((x) => x[1]).join(' · ')}.`, 400);
          if (f.estado === 'enviada') mover(f, 'en_auditoria', 'Tomada por Administración de Auditoría');
          // Quién aprobó los papeles, cuándo y la huella de la Ficha que aprobó (trazabilidad del legajo)
          f.auditoria = Object.assign(f.auditoria || {}, { checklist: control.reduce((a, [k]) => Object.assign(a, { [k]: true }), {}), auditora: yo(), resultado: 'aprobada', aprobadaEn: ahora() });
          delete f.auditoria.anterior;
          f.auditoria.hashDocumento = V.hashFicha(db(), f);
          mover(f, V.siguiente(f), 'Documentación y aportes controlados');
          evento(f, 'Revisión administrativa aprobada', `Documentación aprobada · pasa a: ${V.etapaDe(f).nombre} (${V.ESTADOS[f.estado].nombre})`);
          firma = contratoDemo(f);
        } else throw falla('Resultado inválido.', 400);
      } else if (accion === 'observar') {
        if (!(audita() || esMedico())) throw falla('Observan una Ficha Auditoría o el Médico Auditor.', 403);
        avisar(V.observar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario, permisos: b.permisos }));
        evento(f, 'Observada', f.observacion.motivo);
        evento(f, 'Correcciones habilitadas', V.textoCorrecciones(f));
      } else if (accion === 'permisos') {
        // Observada: la administrativa cambia lo que el broker puede corregir (secciones y documentos)
        if (!(audita() || esMedico())) throw falla('Lo que puede corregir el broker lo habilita Auditoría.', 403);
        exigir(f, ['observada'], 'La Ficha no está observada.');
        V.habilitarCorrecciones(f, quien(), b.permisos, { ahora: ahora() });
        evento(f, 'Correcciones habilitadas', V.textoCorrecciones(f));
      } else if (accion === 'rechazar' || accion === 'no-aprobar') {
        if (!(audita() || esMedico())) throw falla('Solo Auditoría o el Médico Auditor rechazan una Ficha.', 403);
        if (!['RECHAZAR', 'NO APROBAR'].includes(b.confirmar)) throw falla('Para confirmar, escribí RECHAZAR.', 400);
        const r = V.rechazar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario, nuevoId });
        L('listaNegra').push(...r.entradas);
        avisar(r.aviso);
        purgarClave(f, 'Ficha rechazada');
        evento(f, 'Rechazada', f.rechazo.motivo);
        evento(f, 'Lista negra', `${r.entradas.length} identificadores: ${r.entradas.map((x) => `${x.tipo} ${x.valor}`).join(', ')}`, true);
        return listo({ listaNegra: r.entradas, ficha: f });
      } else if (accion === 'desistir') {
        if (!audita()) throw falla('Solo Auditoría.', 403);
        if (V.ESTADOS[f.estado].final) throw falla('La Ficha ya está cerrada.', 409);
        mover(f, 'desistida', String(b.motivo || '').slice(0, 300));
        f.cerradaEn = ahora();
        purgarClave(f, 'Ficha desistida');
        evento(f, 'Desistida', String(b.motivo || '').slice(0, 300));
      } else if (accion === 'telefonica') {
        // Estado 2: cierre de la auditoría telefónica (llamada grabada de la auditora o videollamada del broker).
        // Queda quién la hizo, el origen, la fecha y hora y el hash; el informe IA va adjunto. Conforme: sigue sola;
        // no conforme: queda en la etapa y decide Auditoría comercial
        exigir(f, ['auditoria_telefonica']);
        const r0 = T.vigente(f);
        if (!r0 || r0.estado !== 'en_curso') throw falla(r0 ? 'La auditoría telefónica ya se cerró.' : 'Primero completá la auditoría en la pantalla de la auditora.', 409);
        if (b.avance && typeof b.avance === 'object') T.guardarAvance(f, b.avance, quien(), { ahora: ahora() });
        const pr = T.problemasCierre(f, b.resultado);
        if (pr.length) throw falla(pr[0], 400, { problemas: pr });
        if (!r0.informeIA || T.desactualizado(db(), f)) {
          const inf = await analizarDemo(f);
          T.guardarInforme(f, inf);
          evento(f, 'Informe orientativo de la auditoría telefónica', nombreSemaforo(inf), true);
        }
        const c = T.cerrar(f, { resultado: b.resultado }, quien(), { ahora: ahora() });
        const broker = c.origenAuditoria === 'videollamada_broker';
        if (c.resultado === 'conforme') mover(f, V.siguiente(f), broker ? 'Videollamada del broker auditada: conforme' : 'Auditoría telefónica conforme');
        evento(f, 'Auditoría telefónica', `${broker ? `Videollamada aportada por el broker (${f.telefonica.aportadaPor.nombre})` : 'Llamada de la auditora'} · ${c.resultado === 'conforme' ? `conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'no conforme · decide Auditoría comercial'} · hash ${c.hash.slice(0, 12)}…`, true);
        if (c.resultado === 'conforme') firma = contratoDemo(f);
        return listo({ ficha: f, cierre: c, firma });
      } else if (accion === 'enviar-firma') {
        // Salen solos al llegar a la firma; esto los reenvía
        if (!audita()) throw falla('Solo Auditoría envía el contrato y la DDJJ.', 403);
        exigir(f, ['firma_afiliado'], 'La Ficha no está esperando la firma del afiliado.');
        return listo(contratoDemo(f, { por: yo(), forzar: true }));
      } else if (accion === 'firma-afiliado-demo') {
        exigir(f, ['firma_afiliado']);
        if (!f.firmaAfiliado) throw falla('Primero enviá el contrato y la DDJJ al afiliado.', 409);
        const aclaracion = String(b.aclaracion || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (aclaracion.length < 5) throw falla('Escribí el nombre y apellido como aclaración de la firma.', 400);
        const dj = Object.assign(V.limpiarDdjj(b.ddjj || {}, f), { aclaracion });
        const est = V.estadoDdjj(f, { exigirObservaciones: true, d: dj });
        if (!est.completa) throw falla(est.faltan[0], 400, { problemas: est.faltan });
        const puntos = (b.trazo && b.trazo.puntos) || [];
        if (puntos.length < 20) throw falla('Dibujá la firma en el recuadro.', 400);
        if (V.hashFicha(db(), f) !== f.firmaAfiliado.hashFicha) throw falla('La Ficha cambió desde que se envió a firmar. Auditoría tiene que reenviarla.', 409);
        f.ddjj.afiliado = Object.assign(dj, { firmadaEn: ahora() });
        const evidencia = { ip: '203.0.113.24 (demostración)', userAgent: navigator.userAgent.slice(0, 200), dispositivo: b.dispositivo || {}, geo: null, codigo: { canal: 'sms', destino: '+54 9 11 ****-**21', verificadoEn: ahora() }, biometria: { trazoSha256: C.hex(C.sha256(JSON.stringify(puntos))), puntos: puntos.length, duracionMs: Math.round(puntos[puntos.length - 1][2] - puntos[0][2]), conPresion: puntos.some((p) => p[3] > 0 && p[3] !== 0.5), selfieSha256: null }, aclaracion, ddjjSha256: C.hex(C.sha256(JSON.stringify(f.ddjj.afiliado))), documentos: [], acepto: 'Leí y acepto el contrato y la declaración jurada de salud.', servidorEn: ahora() };
        const e = V.eslabon(db(), f, 'afiliado', { evidencia });
        const fr = Object.assign(e, { id: nuevoId('ffi'), algoritmo: 'HMAC-SHA256 (demostración)', valor: C.hex(C.hmacSha256(SELLO_DEMO, e.texto)), claveDemo: SELLO_DEMO, huella: 'sello de demostración', firmante: { tipo: 'afiliado', nombre: `${f.titular.nombre} ${f.titular.apellido}`, dni: f.titular.dni, aclaracion }, estado: 'valida' });
        fr.hashEslabon = V.hashEslabon(fr);
        L('firmasFicha').push(fr);
        Object.assign(f.firmaAfiliado, { estado: 'firmada', firmadaEn: ahora(), hashEslabon: fr.hashEslabon });
        const dif = V.diferenciasDdjj(f);
        if (dif.length) evento(f, 'El afiliado cambió la DDJJ al firmar', dif.join('; '), true);
        evento(f, 'Firmó el afiliado', `trazo de ${puntos.length} puntos (demostración)`, false, { id: null, nombre: `${f.titular.nombre} ${f.titular.apellido}` });
        recalcular(f);
        mover(f, V.siguiente(f), 'Firmó el afiliado (contrato y DDJJ)');
      } else if (accion === 'firmar') {
        const etapa = f.estado === 'firma_auditora' ? 'auditora' : f.estado === 'firma_medico' ? 'medico' : null;
        if (!etapa) throw falla('La Ficha no está esperando un sello de Auditoría Médica.', 409);
        if (etapa === 'auditora' && !modelo.firmaAuditoria(datos.rol)) throw falla('Este sello corresponde a una auditora de Fichas.', 403);
        if (etapa === 'medico' && !esMedico()) throw falla('Esta aprobación corresponde al Médico Auditor (o al override del Administrador Principal).', 403);
        let evidencia;
        if (etapa === 'medico') {
          if (!['apto', 'apto_preexistencias'].includes(b.dictamen)) throw falla('Elegí el dictamen: apto o apto con preexistencias. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).', 400);
          evidencia = { dictamen: b.dictamen, notas: String(b.notas || '').slice(0, 1500) };
        } else evidencia = { revision: String(b.nota || '').slice(0, 500) || 'Papeles y llamada revisados', llamada: f.telefonica ? f.telefonica.resultado : 'no corresponde' };
        const fr = await firmaPersonal(f, etapa, String(b.pin || ''), evidencia, { cargo: etapa === 'medico' ? 'Médico Auditor' : 'Auditora' });
        if (etapa === 'medico') f.medico = Object.assign({}, evidencia, { en: fr.firmadoEn, por: yo(), hash: fr.hashEslabon });
        const acc = etapa === 'medico' ? 'Aprobación del Médico Auditor (hash)' : 'Sello de la auditora (hash)';
        evento(f, acc, `huella ${fr.huella}`);
        mover(f, V.siguiente(f), acc);
        return listo({ firma: fr, ficha: f });
      } else if (accion === 'override') {
        if (!esAdminPrincipal()) throw falla('El override lo hace solo el Administrador Principal.', 403);
        const m = V.validarOverride(f, quien(), { motivoId: b.motivoId });
        const comentario = String(b.comentario || '').trim().slice(0, 500);
        const evidencia = { motivo: { id: m.id, texto: m.texto }, comentario, reemplaza: 'medico', firmante: u().nombre, cargo: 'Administrador Principal' };
        const fr = await firmaPersonal(f, 'override', String(b.pin || ''), evidencia, { tipo: 'override', cargo: 'Administrador Principal' });
        f.override = { motivo: evidencia.motivo, comentario, en: fr.firmadoEn, por: yo(), hash: fr.hashEslabon, huella: fr.huella };
        evento(f, 'Override gerencial: aprobó el Administrador Principal (hash)', `${m.texto}${comentario ? ` · ${comentario}` : ''}`);
        mover(f, V.siguiente(f), 'Override gerencial en lugar del Médico Auditor');
        return listo({ firma: fr, ficha: f });
      } else if (accion === 'reiniciar-firmas') {
        // Si el contenido cambió (la verificación lo muestra), las firmas se anulan (quedan en el legajo) y se vuelve a la primera etapa
        if (!(audita() || esMedico())) throw falla('Solo Auditoría.', 403);
        exigir(f, ['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'clave_fiscal', 'por_aprobar']);
        if (f.override && !esAdminPrincipal()) throw falla('La aprobó el Administrador Principal (override): solo él reinicia esas firmas.', 403);
        if (String(b.motivo || '').trim().length < 5) throw falla('Explicá por qué se reinician las firmas.', 400);
        V.anularFirmas(db(), f, yo(), ahora());
        mover(f, V.ESTADO_FIRMA[V.etapasFirma(f)[0]], 'Firmas reiniciadas');
        evento(f, 'Firmas reiniciadas', String(b.motivo).slice(0, 300), true);
        firma = contratoDemo(f);
      } else if (accion === 'solicitar-clave') {
        // Estado 4: Administración pide la Clave Fiscal al broker (después del Médico Auditor o del override)
        if (!audita()) throw falla('La Clave Fiscal la pide Administración.', 403);
        const r = V.solicitarClave(f, quien(), { comentario: b.comentario, ahora: ahora() });
        if (r.habiaClave) evento(f, 'Clave Fiscal destruida', 'Se volvió a pedir: la anterior se borró.', true);
        evento(f, 'Clave Fiscal solicitada', f.arca.comentario || 'Completala en la Ficha: la Clave Fiscal de ARCA o la autogestión del afiliado.');
        avisar(r.aviso);
      } else if (accion === 'enlace-pago') {
        // Medio de pago (solo Génesis, con la Ficha Aprobada): enlace seguro al afiliado. Simulado: no hay pasarela conectada
        if (!audita()) throw falla('El enlace de pago lo envía Administración.', 403);
        const r = V.enviarEnlacePago(f, quien(), { ahora: ahora() });
        evento(f, r.reenvio ? 'Enlace seguro de pago reenviado' : 'Enlace seguro de pago enviado', `${V.modalidadPagoDe(f).nombre} · ${V.canalesTexto(r.canales)} (simulado: sin pasarela de pago conectada)`);
        return listo({ ficha: f, canales: r.canales, mensaje: r.mensaje, simulado: true });
      } else if (accion === 'adhesion-pago') {
        if (!audita()) throw falla('La adhesión del medio de pago la registra Administración.', 403);
        V.registrarAdhesion(f, quien(), { ahora: ahora() });
        evento(f, 'Medio de pago adherido', `${V.modalidadPagoDe(f) ? V.modalidadPagoDe(f).nombre : 'Modalidad sin detalle'} (simulado)`);
        return listo({ ficha: f, simulado: true });
      } else if (accion === 'aprobar') {
        if (!audita()) throw falla('El cierre definitivo es de Administración.', 403);
        exigir(f, ['por_aprobar'], 'La Ficha todavía no completó todas las etapas.');
        if (V.enListaNegra(db(), V.identificadores(f)).length) throw falla('Hay datos de esta Ficha en la lista negra: no se puede aprobar.', 409);
        const v = V.verificarCadena(db(), f, verificarFirmaDemo);
        if (!v.valida) throw falla(`La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ' (el documento cambió o una firma no verifica)'}.`, 409);
        if (V.modalidadDe(f).traspaso && !(f.arca && f.arca.qr && f.arca.qr.enviadoEn)) throw falla('Falta cargar y enviar el QR de ARCA.', 409);
        mover(f, 'aprobada', 'Cierre definitivo');
        Object.assign(f, { aprobadaEn: ahora(), aprobadaPor: yo(), hashCierre: v.hashActual });
        evento(f, 'Cierre definitivo', 'Alta en el padrón, credenciales y comisión');
        return listo({ ficha: f, evento: aprobarDemo(f) });
      } else throw falla('Acción desconocida.', 404);
      return listo({ ficha: f, firma });
    },
    async verificar(id) { return V.verificarCadena(db(), ficha(id), verificarFirmaDemo); },
    async verClave(id, motivo) {
      const f = ficha(id);
      if (!audita()) throw falla('La Clave Fiscal la ve solo Administración.', 403);
      if (String(motivo || '').trim().length < 5) throw falla('Indicá para qué necesitás ver la Clave Fiscal.', 400);
      if (!f || !f.arca || !f.arca.clave) throw falla(f && f.arca && f.arca.purgadaEn ? 'La Clave Fiscal ya se destruyó.' : f && f.arca && f.arca.autogestion ? 'El afiliado hizo la autogestión: no hay Clave Fiscal.' : 'La Ficha no tiene Clave Fiscal guardada.', 404);
      const clave = await descifrarDemo(f.arca.clave, `arca:${f.id}`);
      evento(f, 'Clave Fiscal consultada', String(motivo).slice(0, 200), true);
      listo(null);
      return { clave };
    },
    async motivos() { return { motivos: V.motivos(db(), null, { todos: true }), override: V.MOTIVOS_OVERRIDE }; },
    async crearMotivo(b) {
      if (!esAdminPrincipal()) throw falla('El catálogo de motivos lo edita solo el Administrador Principal.', 403);
      const lista = materializarMotivos();
      const m = Object.assign({ id: nuevoId('mot') }, V.validarMotivo(b, db(), null), { creadoEn: ahora(), creadoPor: yo() });
      lista.push(m);
      return listo({ motivo: m });
    },
    async editarMotivo(id, b) {
      if (!esAdminPrincipal()) throw falla('El catálogo de motivos lo edita solo el Administrador Principal.', 403);
      const m = materializarMotivos().find((x) => x.id === id);
      if (!m) throw falla('No existe ese motivo.', 404);
      Object.assign(m, V.validarMotivo(Object.assign({ texto: m.texto, activo: m.activo, orden: m.orden }, b), db(), m), { actualizadoEn: ahora(), actualizadoPor: yo() });
      return listo({ motivo: m });
    },
    async sla() { return { demoradas: V.demoradas(db()).map((f) => ({ id: f.id, numero: f.numero, estado: f.estado, sla: V.sla(f, { db: db() }) })) }; },
    /** Aporte mínimo PMO: lo cambian solo Comercial y ventas y Dirección (queda quién y cuándo). */
    async aporteMinimo(monto) {
      const r = V.fijarAporteMinimo(db(), monto, quien(), { ahora: ahora() });
      return listo({ aporteMinimo: V.aporteMinimoPmo(db()), sinCambios: !!r.sinCambios });
    },
    async eventos() { return { eventos: L('eventos').slice(-200).reverse() }; },
    async reintentar() { return { ok: true }; },
    async normativa() { return { documentos: L('normativa').map((d) => ({ id: d.id, titulo: d.titulo, fuente: d.fuente, tipo: d.tipo, orientativo: !!d.orientativo, fragmentos: (d.fragmentos || []).length, creadoEn: d.creadoEn, cargadoPor: d.cargadoPor })), vectorial: false, modelo: null }; },
    async agregarNormativa(b) {
      const texto = String(b.texto || '').trim();
      if (!String(b.titulo || '').trim() || texto.length < 80) throw falla('Escribí un título y pegá el texto (al menos 80 caracteres).', 400);
      L('normativa').push({ id: nuevoId('nor'), titulo: b.titulo, fuente: b.fuente || '', tipo: b.tipo || 'manual', texto, fragmentos: N.fragmentar(texto), activo: true, creadoEn: ahora(), cargadoPor: u().nombre });
      return listo({ ok: true });
    },
    async quitarNormativa(id) { const i = L('normativa').findIndex((d) => d.id === id); if (i >= 0) L('normativa').splice(i, 1); return listo({ ok: true }); },
    /** En la demostración busca con BM25; en el simulador de claude.ai, Claude responde citando los fragmentos. */
    async preguntar(q) {
      const frags = N.buscar(N.indexar(L('normativa')), q, 6);
      if (!frags.length) return { respuesta: 'No encontré nada en la base normativa sobre eso.', citas: [], fragmentos: [], modo: 'bm25' };
      const cl = datos.claude;
      if (!cl) return { respuesta: null, sinIA: 'En la demostración se muestran los fragmentos más relevantes. Con el servidor (o en el simulador de claude.ai), Claude responde citándolos.', fragmentos: frags, citas: [], modo: 'bm25' };
      const fuentes = frags.map((f, i) => `[${i + 1}] ${f.titulo}${f.orientativo ? ' (resumen orientativo)' : ''} · ${f.fuente}\n${f.texto}`).join('\n\n');
      try {
        const r = await cl.sample([{ role: 'user', content: `${N.SISTEMA}\n\nCitá con [n] el número de la fuente al final de cada afirmación.\n\nFuentes:\n${fuentes}\n\nPregunta: ${q}` }], { cache: false });
        const usadas = [...new Set((r.text.match(/\[(\d+)\]/g) || []).map((x) => Number(x.slice(1, -1))))].filter((n) => frags[n - 1]);
        return { respuesta: r.text, citas: usadas.map((n) => ({ indice: n - 1, titulo: frags[n - 1].titulo, fuente: frags[n - 1].fuente, texto: frags[n - 1].texto.slice(0, 300) })), fragmentos: frags, modo: 'bm25', numeradas: true };
      } catch (e) { return { respuesta: null, sinIA: 'No se pudo consultar a Claude desde el simulador.', fragmentos: frags, citas: [], modo: 'bm25' }; }
    }
  };

  SALUD.fichasServicio = new Proxy({}, { get: (t, k) => (datos.modo === 'servidor' ? servidor : demo)[k] });
})(window);
