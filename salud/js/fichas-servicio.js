/* ==========================================================================
   Sistema de Gestión en Salud · Fichas: servicio del panel (Módulo Comercial)
   ---------------------------------------------------------------------------
   SALUD.fichasServicio: carga del broker, documentos (con la lectura del DNI),
   máquina de estados (1 a 4, Observada y Rechazada), motivos, override
   gerencial, QR de ARCA, Clave Fiscal cifrada, SLA, eventos y normativa.
   · Con el servidor: /api/fichas, /api/eventos y /api/normativa. El servidor
     hace cumplir todas las reglas y dispara el bot del chat del broker.
   · En la demostración: el mismo núcleo (SALUD.ventas) sobre la base del
     navegador, con el mismo orden de pasos. Las firmas son HMAC «de
     demostración», la Clave Fiscal se cifra con AES-256-GCM del navegador
     (WebCrypto) y el aviso del bot llega por el chat de la demostración.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const V = SALUD.ventas;
  const C = SALUD.credenciales;
  const N = SALUD.normativa;
  const modelo = SALUD.modelo;
  const hoy = () => SALUD.calculos.fechas.hoy();

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/${ruta}`, opts);
  const enc = encodeURIComponent;
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  /** Subida con progreso (audios y videos pesados van directo, sin pasar por memoria del servidor). */
  function subirServidor(id, tipo, archivo, onProgreso) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', `/api/fichas/${enc(id)}/documentos?tipo=${enc(tipo)}&nombre=${enc(archivo.name)}`);
      x.setRequestHeader('Content-Type', archivo.type || 'application/octet-stream');
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgreso) onProgreso(e.loaded / e.total); };
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { d = {}; } if (x.status >= 200 && x.status < 300) resolve(d); else reject(Object.assign(new Error(d.error || `Error ${x.status}`), { problemas: d.problemas })); };
      x.onerror = () => reject(new Error('Se cortó la conexión mientras se subía el archivo.'));
      x.send(archivo);
    }).then(async (r) => { await datos.recargar(); return r; });
  }
  const servidor = {
    demo: false,
    crear: (d) => conRecarga(api('fichas', { json: d })),
    guardar: (id, d) => conRecarga(api(`fichas/${enc(id)}`, { method: 'PUT', json: d })),
    subir: subirServidor,
    quitarDoc: (id, docId) => conRecarga(api(`fichas/${enc(id)}/documentos/${enc(docId)}`, { method: 'DELETE' })),
    urlDoc: async (id, docId) => `/api/fichas/${enc(id)}/documentos/${enc(docId)}`,
    enviar: (id) => conRecarga(api(`fichas/${enc(id)}/enviar`, { json: {} })),
    verificarIdentidad: (b) => api('fichas/verificar', { json: b }),
    accion: (id, accion, b = {}) => conRecarga(api(`fichas/${enc(id)}/${accion}`, { json: b })),
    verificar: (id) => api(`fichas/${enc(id)}/verificar`),
    verClave: (id, motivo) => api(`fichas/${enc(id)}/clave-arca`, { json: { motivo } }),
    motivos: () => api('fichas/motivos'),
    crearMotivo: (b) => api('fichas/motivos', { json: b }),
    editarMotivo: (id, b) => api(`fichas/motivos/${enc(id)}`, { method: 'PUT', json: b }),
    sla: () => api('fichas/sla'),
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
  const falla = (m, status, extra) => Object.assign(new Error(m), { status }, extra || {});
  const ficha = (id) => L('fichas').find((f) => f.id === id);
  const esBroker = () => !!(modelo.rolDe(datos.rol) || {}).broker;
  const audita = () => modelo.firmaAuditoria(datos.rol) || datos.rol === 'admin';
  const esMedico = () => modelo.firmaMedica(datos.rol);
  const esAdminPrincipal = () => modelo.firmaOverride(datos.rol);
  const evento = (f, accion, detalle = '', interno = false) => { const e = { en: ahora(), por: u().nombre || u().usuario || 'sistema', accion, detalle: String(detalle || '').slice(0, 500) }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  const exigir = (f, estados, msg) => { if (!estados.includes(f.estado)) throw falla(msg || `La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`, 409); };
  const recalcular = (f) => V.recalcular(db(), f, hoy());
  const listo = (r) => { datos.refrescar(); return r; };
  /** Bot de avisos: cada cambio de estado llega al chat privado del broker (y al tablero en vivo). */
  function avisar(aviso) {
    if (!aviso || !aviso.brokerId) return;
    try { if (SALUD.chat && SALUD.chat.avisoFicha) SALUD.chat.avisoFicha(aviso.brokerId, aviso); } catch (e) { /* el chat no está abierto */ }
    try { root.dispatchEvent(new CustomEvent('salud:aviso-ficha', { detail: aviso })); } catch (e) { /* navegador viejo */ }
  }
  const mover = (f, nuevo, detalle) => { const a = V.transicion(f, nuevo, quien(), { detalle }); avisar(a); return a; };
  const UNICOS = ['dni_frente', 'dni_dorso', 'dni', 'codem', 'sabana', 'cdil', 'cert_negativa', 'qr_arca'];
  const SELLO_DEMO = C.hex(C.sha256('sello:demostracion:fichas'));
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
  /** Igual que el servidor: con autogestión no se pide ni se guarda la clave; sin autogestión, se guarda cifrada. */
  async function aplicarArca(f, a) {
    if (!V.usaArca(f)) { f.arca = null; return; }
    a = a || {};
    const prev = f.arca || {};
    const autogestion = !!a.autogestion;
    const arca = Object.assign({}, prev, { autogestion, avisarCambioClave: !autogestion, clave: null, tieneClave: false });
    if (!autogestion) {
      const nueva = typeof a.clave === 'string' && a.clave !== '' ? a.clave : null;
      if (nueva) {
        const p = V.validarClaveArca(nueva);
        if (p) throw falla(p, 400);
        Object.assign(arca, { clave: await cifrarDemo(nueva, `arca:${f.id}`), guardadaEn: ahora(), guardadaPor: yo() });
      } else if (prev.clave && !prev.autogestion) arca.clave = prev.clave;
      arca.tieneClave = !!arca.clave;
    } else { delete arca.guardadaEn; delete arca.guardadaPor; }
    f.arca = arca;
  }
  /** Los mismos datos que acepta el servidor (nada más). */
  function datosDe(b) {
    const persona = (p = {}) => ({ nombre: String(p.nombre || '').trim().slice(0, 80), apellido: String(p.apellido || '').trim().slice(0, 80), dni: V.dniNorm(p.dni), nacimiento: /^\d{4}-\d{2}-\d{2}$/.test(p.nacimiento || '') ? p.nacimiento : '', edad: p.edad === '' || p.edad == null ? '' : Math.max(0, Math.min(120, Math.round(Number(p.edad) || 0))), sexo: ['F', 'M', 'X'].includes(p.sexo) ? p.sexo : '' });
    const bt = b.titular || {};
    const t = Object.assign(persona(bt), { cuit: String(bt.cuit || '').replace(/\D/g, '').slice(0, 11), nacionalidad: String(bt.nacionalidad || '').trim().slice(0, 60), email: String(bt.email || '').trim().slice(0, 120), celular: String(bt.celular || '').trim().slice(0, 30), domicilio: String(bt.domicilio || '').trim().slice(0, 120), localidad: String(bt.localidad || '').trim().slice(0, 80) });
    const familiares = (Array.isArray(b.familiares) ? b.familiares : []).slice(0, 12).map((x, i) => Object.assign(persona(x), { id: String(x.id || `fam${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `fam${i + 1}`, vinculo: V.VINCULOS.includes(x.vinculo) ? x.vinculo : 'Otro' }));
    const lab = b.laboral || {};
    const unidad = V.UNIDADES[b.unidad] ? b.unidad : 'care';
    const mods = V.UNIDADES[unidad].modalidades;
    const ddjj = Object.assign(V.limpiarDdjj(b.ddjj, { titular: t, familiares }), { completada: !!(b.ddjj && b.ddjj.completada) });
    return {
      unidad, modalidad: mods.includes(b.modalidad) ? b.modalidad : mods[0], planId: String(b.planId || ''), titular: t, familiares,
      laboral: { cuitEmpleador: String(lab.cuitEmpleador || '').replace(/\D/g, '').slice(0, 11), razonSocialEmpleador: String(lab.razonSocialEmpleador || '').slice(0, 120), aportePerCapita: Math.max(0, Number(lab.aportePerCapita) || 0), obraSocialActual: String(lab.obraSocialActual || '').slice(0, 120) },
      ddjj, medioPago: String(b.medioPago || '').slice(0, 60)
    };
  }

  /* Lectura de documentos en la demostración: en el simulador de claude.ai, Claude lee la foto del DNI; si no, se simula */
  const fechaAR = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  function lecturaSimulada(f, tipo) {
    const t = f.titular || {};
    const lab = f.laboral || {};
    const cap = V.personasDe(f).length;
    const F = SALUD.calculos.fechas;
    if (tipo === 'dni_frente') return { dni: Number(V.dniNorm(t.dni) || 0).toLocaleString('es-AR'), apellido: String(t.apellido || '').toUpperCase(), nombre: String(t.nombre || '').toUpperCase(), sexo: t.sexo || '', nacionalidad: String(t.nacionalidad || '').toUpperCase(), nacimiento: fechaAR(t.nacimiento), vencimiento: fechaAR(F.sumarDias(hoy(), 900)), ejemplar: 'B' };
    if (tipo === 'dni_dorso') return { cuil: V.formatoCuit(t.cuit), domicilio: [t.domicilio, t.localidad].filter(Boolean).join(', '), lugar_nacimiento: '' };
    if (tipo === 'codem') return { cuil: t.cuit, nombre: `${t.nombre} ${t.apellido}`, obra_social_codigo: '', obra_social_nombre: lab.obraSocialActual, empleador_cuit: lab.cuitEmpleador, grupo_familiar: (f.familiares || []).map((x) => ({ nombre: x.nombre, dni: x.dni, cuil: '', parentesco: x.vinculo })) };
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
  async function leerDocumento(f, tipo, archivo) {
    const cl = datos.claude;
    if (PEDIDO_DNI[tipo] && cl && datos.ia && datos.ia.imagenes && /^image\//.test(archivo.type)) {
      try { const x = await cl.sample.json(PEDIDO_DNI[tipo], { images: [archivo] }); if (x && typeof x === 'object') return { lectura: x, estado: 'leido', conIA: true }; } catch (e) { /* sigue con la simulada */ }
    }
    const x = lecturaSimulada(f, tipo);
    return { lectura: x, estado: x ? 'leido' : 'sin_ia', conIA: false };
  }
  async function sha256Archivo(archivo) {
    if (root.crypto && root.crypto.subtle && archivo.size < 200 * 1024 * 1024) return Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256', await archivo.arrayBuffer()))).map((b) => b.toString(16).padStart(2, '0')).join('');
    return C.hex(C.sha256(`${archivo.name}:${archivo.size}:${archivo.lastModified}`));
  }
  /** Estado 4: QR de ARCA al afiliado; el aviso de cambio de Clave Fiscal va solo si NO hubo autogestión. */
  function enviarQr(f, d) {
    const t = f.titular || {};
    const link = `${location.origin}/api/qr-arca/demo-${d.id}`;
    const msj = V.mensajeQrArca(f, { link, empresa: V.unidadDe(f).nombre });
    const canales = [t.celular ? 'whatsapp' : '', t.email ? 'email' : ''].filter(Boolean);
    f.arca = Object.assign(f.arca || { autogestion: false }, { qr: { docId: d.id, sha256: d.sha256, subidoEn: d.subidoEn, enviadoEn: ahora(), enviadoPor: yo(), canales, conAvisoClave: msj.conAvisoClave, demo: true, mensaje: msj.texto } });
    if (f.arca.clave) { f.arca.clave = null; f.arca.tieneClave = false; f.arca.purgadaEn = ahora(); evento(f, 'Clave Fiscal destruida', 'Gestión en ARCA terminada', true); }
    evento(f, 'QR de ARCA enviado al afiliado', `${canales.join(' y ') || 'sin contacto'} (demostración)${msj.conAvisoClave ? ' · con el aviso para cambiar la Clave Fiscal' : ' · autogestión: sin aviso de Clave Fiscal'}`);
    mover(f, 'por_aprobar', `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
    return { link, canales, conAvisoClave: msj.conAvisoClave, asunto: msj.asunto, texto: msj.texto };
  }
  function aprobarDemo(f) {
    const ev = { id: nuevoId('evt'), tipo: 'ficha.aprobada', payload: { fichaId: f.id, numero: f.numero, unidad: f.unidad, modalidad: f.modalidad }, creadoEn: ahora(), entregas: [] };
    const entrega = (destino, fn) => { try { ev.entregas.push({ destino, estado: 'ok', intentos: 1, resultado: fn(), entregadoEn: ahora() }); } catch (e) { ev.entregas.push({ destino, estado: 'error', intentos: 1, ultimoError: e.message }); } };
    entrega('interno:padron', () => { const a = V.afiliadoDesde(db(), f, { nuevoId, hoy: hoy() }); L('afiliados').push(a); f.afiliadoId = a.id; return { afiliadoId: a.id, numero: a.numero }; });
    entrega('interno:credenciales', () => { const r = C.opsEmitir(db(), { hoy: hoy(), afiliadoIds: [f.afiliadoId], nuevoId, usuario: 'sistema' }); r.ops.forEach((op) => { if (op.op === 'insert') L(op.col).push(op.rec); else { const x = L(op.col).find((y) => y.id === op.id); if (x) Object.assign(x, op.patch); } }); return { emitidas: r.emitidas }; });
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
      await aplicarArca(f, b.arca);
      evento(f, 'Ficha creada');
      L('fichas').push(f);
      return listo({ ficha: f });
    },
    async guardar(id, b) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (f.estado !== 'borrador') throw falla('Una vez enviada, la Ficha no se puede editar: seguila en el tablero.', 409);
      const d = datosDe(b);
      if (V.enListaNegra(db(), V.identificadores(d)).length) throw falla('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.', 403);
      Object.assign(f, d, { actualizadoEn: ahora() });
      await aplicarArca(f, b.arca);
      recalcular(f);
      return listo({ ficha: f });
    },
    async subir(id, tipo, archivo, onProgreso) {
      const f = ficha(id);
      const T = V.TIPOS_DOC[tipo];
      if (!f || !T || T.generado) throw falla('Tipo de documento inválido.', 400);
      if (esBroker()) {
        if (T.interno) throw falla('Ese documento lo sube Auditoría.', 403);
        exigir(f, ['borrador', 'observada'], 'Solo se suben documentos mientras se carga o si Auditoría la observó.');
      } else if (!audita()) throw falla('Solo Auditoría y Administración agregan documentos a una Ficha enviada.', 403);
      else if (tipo === 'qr_arca') exigir(f, ['traspaso'], 'El QR de ARCA se carga en la etapa 4, después de la aprobación médica.');
      else if (!['borrador', 'enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica', 'traspaso'].includes(f.estado)) throw falla('En esta etapa no se agregan documentos: cambiarían lo que ya se firmó.', 409);
      const multimedia = /^(audio|video)\//.test(archivo.type);
      if (T.multimedia && !multimedia) throw falla('Subí un audio o un video.', 400);
      if (!multimedia && !/^(application\/pdf|image\/)/.test(archivo.type)) throw falla('Subí un PDF o una foto (JPG, PNG, WEBP o HEIC).', 400);
      if (archivo.size > (multimedia ? 600 : 25) * 1024 * 1024) throw falla(`El archivo supera el máximo de ${multimedia ? 600 : 25} MB.`, 400);
      if (onProgreso) onProgreso(0.25);
      const d = { id: nuevoId('fdo'), tipo, nombre: archivo.name, mime: archivo.type, tamano: archivo.size, sha256: await sha256Archivo(archivo), subidoPor: u().nombre || u().usuario, subidoEn: ahora(), interno: !!T.interno };
      try { await datos.archivosLocales.guardar(`ficha:${d.id}`, archivo); } catch (e) { d.soloMetadatos = true; }
      if (onProgreso) onProgreso(0.55);
      if (T.ia) { const r = await leerDocumento(f, tipo, archivo); d.lectura = r.lectura; d.estadoLectura = r.estado; d.lecturaDemo = !r.conIA; d.leidoConIA = r.conIA; }
      f.documentos.push(d);
      if (UNICOS.includes(tipo)) f.documentos.forEach((x) => { if (x !== d && x.tipo === tipo && V.vigente(x)) Object.assign(x, { vigente: false, reemplazadoPor: d.id, reemplazadoEn: ahora() }); });
      if (V.esPermanente(d)) d.permanente = true;
      evento(f, 'Documento subido', `${T.nombre}: ${d.nombre}`, d.interno);
      recalcular(f);
      const qr = tipo === 'qr_arca' ? enviarQr(f, d) : null;
      if (onProgreso) onProgreso(1);
      return listo({ documento: d, qr, ficha: f });
    },
    async quitarDoc(id, docId) {
      const f = ficha(id);
      const d = f && f.documentos.find((x) => x.id === docId && !x.eliminado);
      if (!d) throw falla('Documento no encontrado.', 404);
      if (V.esPermanente(d) || d.generado || d.permanente) { evento(f, 'Intento de borrar un documento del legajo', d.nombre, true); throw falla('Este documento forma parte del legajo de la Ficha: no se puede borrar ni reemplazar.', 403); }
      if (f.estado !== 'borrador') throw falla('Solo se quitan documentos mientras la Ficha está en carga.', 403);
      d.eliminado = true;
      recalcular(f);
      return listo({ ok: true });
    },
    async urlDoc(id, docId) { try { const b = await datos.archivosLocales.leer(`ficha:${docId}`); return b ? URL.createObjectURL(b) : null; } catch (e) { return null; } },
    async enviar(id) {
      const f = ficha(id);
      exigir(f, ['borrador', 'observada'], 'La Ficha ya está en Auditoría.');
      recalcular(f);
      const p = V.validarEnvio(db(), f, hoy());
      if (p.length) throw falla(p[0], 400, { problemas: p });
      if (f.estado === 'observada') { avisar(V.reenviar(f, quien())); evento(f, 'Reenviada con lo pedido'); } else {
        const aud = [{ id: 'demo-auditor', nombre: datos.DEMO_USUARIOS.auditor.nombre, turno: V.turnoDe() }, { id: 'demo-aud-tarde', nombre: 'Lic. Romina Sosa', turno: V.turnoDe() === 'manana' ? 'tarde' : 'manana' }];
        const a = V.asignar(db(), aud, ahora());
        mover(f, 'enviada', 'Ingresada');
        Object.assign(f, { enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, 'Ingresada: enviada a Administración de Auditoría', `Turno ${V.TURNOS[a.turno]}${a.auditor ? ` · ${a.auditor.nombre}` : ''}`);
      }
      return listo({ ficha: f });
    },
    async verificarIdentidad(b) { const bl = V.enListaNegra(db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (b.dnis || []).map((x) => ({ dni: x })) })); return { bloqueado: bl.length > 0, mensaje: bl.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' }; },
    async accion(id, accion, b = {}) {
      const f = ficha(id);
      if (!f) throw falla('No existe esa Ficha.', 404);
      if (esBroker()) throw falla('Esta acción es interna.', 403);
      if (accion === 'tomar') {
        if (!audita()) throw falla('Solo Auditoría toma Fichas.', 403);
        exigir(f, ['enviada', 'en_auditoria']);
        if (f.estado === 'enviada') mover(f, 'en_auditoria', 'Tomada por Administración de Auditoría');
        Object.assign(f, { asignadaA: { id: u().id, nombre: u().nombre }, tomadaEn: ahora() });
        evento(f, 'Tomada por Auditoría');
      } else if (accion === 'predictamen') recalcular(f);
      else if (accion === 'fase1' || accion === 'ingreso') {
        if (!audita()) throw falla('El control de documentación y aportes es de Administración de Auditoría.', 403);
        exigir(f, ['enviada', 'en_auditoria', 'auditoria_medica']);
        recalcular(f);
        if (b.resultado === 'observar') { avisar(V.observar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario })); evento(f, 'Observada', f.observacion.motivo); }
        else if (b.resultado === 'aprobar') {
          if (V.faltantes(f).length) throw falla(`Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`, 400);
          if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw falla('Hay datos en la lista negra.', 409);
          f.auditoria = Object.assign(f.auditoria || {}, { checklist: b.checklist || {}, auditora: yo(), resultado: 'aprobada', aprobadaEn: ahora() });
          if (f.estado === 'enviada') mover(f, 'en_auditoria', 'Tomada por Administración de Auditoría');
          mover(f, V.siguiente(f), 'Documentación y aportes controlados');
          evento(f, 'Estado 1 aprobado', `Pasa a: ${V.ESTADOS[f.estado].nombre}`);
        } else throw falla('Resultado inválido.', 400);
      } else if (accion === 'observar') {
        if (!(audita() || esMedico())) throw falla('Observan una Ficha Auditoría o el Médico Auditor.', 403);
        avisar(V.observar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario }));
        evento(f, 'Observada', f.observacion.motivo);
      } else if (accion === 'rechazar') {
        if (!(audita() || esMedico())) throw falla('Solo Auditoría o el Médico Auditor rechazan una Ficha.', 403);
        if (b.confirmar !== 'RECHAZAR') throw falla('Para confirmar, escribí RECHAZAR.', 400);
        const r = V.rechazar(db(), f, quien(), { motivoId: b.motivoId, comentario: b.comentario, nuevoId });
        L('listaNegra').push(...r.entradas);
        avisar(r.aviso);
        evento(f, 'Rechazada', f.rechazo.motivo);
        evento(f, 'Lista negra', `${r.entradas.length} identificadores: ${r.entradas.map((x) => `${x.tipo} ${x.valor}`).join(', ')}`, true);
        return listo({ listaNegra: r.entradas, ficha: f });
      } else if (accion === 'desistir') {
        if (!audita()) throw falla('Solo Auditoría.', 403);
        if (V.ESTADOS[f.estado].final) throw falla('La Ficha ya está cerrada.', 409);
        mover(f, 'desistida', String(b.motivo || '').slice(0, 300));
        f.cerradaEn = ahora();
        evento(f, 'Desistida', b.motivo || '');
      } else if (accion === 'telefonica') {
        if (!audita()) throw falla('La auditoría telefónica es de Auditoría.', 403);
        exigir(f, ['auditoria_telefonica']);
        const g = f.documentos.find((d) => d.id === b.grabacionId && d.tipo === 'grabacion_auditoria' && !d.eliminado);
        if (!g) throw falla('Subí la grabación de la llamada o videollamada.', 400);
        const ck = b.checklist || {};
        const PREG = ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'];
        if (b.resultado === 'conforme' && !PREG.every((k) => ck[k] === true)) throw falla('Para que sea conforme, tienen que estar todos los puntos del guion confirmados.', 400);
        f.telefonica = { medio: b.medio === 'videollamada' ? 'videollamada' : 'telefono', fecha: ahora(), duracionSeg: Number(b.duracionSeg) || null, checklist: PREG.reduce((a2, k) => Object.assign(a2, { [k]: ck[k] === true }), {}), resultado: b.resultado === 'conforme' ? 'conforme' : 'no_conforme', notas: String(b.notas || '').slice(0, 1500), grabacionId: g.id, grabacionSha256: g.sha256, auditora: yo(), en: ahora() };
        if (f.telefonica.resultado === 'conforme') mover(f, V.siguiente(f), 'Auditoría telefónica conforme');
        else avisar(V.observar(db(), f, quien(), { motivo: V.motivoPorCodigo(db(), 'telefonica_no_conforme'), comentario: b.comentarioBroker || '' }));
        evento(f, 'Auditoría telefónica', f.telefonica.resultado === 'conforme' ? `Conforme · pasa a ${V.ESTADOS[f.estado].nombre}` : 'No conforme');
      } else if (accion === 'enviar-firma') {
        if (!audita()) throw falla('Solo Auditoría envía el contrato y la DDJJ.', 403);
        exigir(f, ['firma_afiliado'], 'La Ficha no está esperando la firma del afiliado.');
        const t = f.titular;
        const canales = [t.celular ? 'whatsapp' : '', t.email ? 'email' : ''].filter(Boolean);
        f.firmaAfiliado = { estado: 'enviada', enviadoEn: ahora(), enviadoPor: yo(), hashFicha: V.hashFicha(db(), f), canales, demo: true, documentos: [], vence: new Date(Date.now() + 72 * 3600000).toISOString() };
        evento(f, 'Contrato y DDJJ enviados al afiliado', `${canales.join(' y ') || 'enlace generado'} (demostración)`);
        return listo({ link: null, demo: true, canales });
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
        evento(f, 'Firmó el afiliado', `trazo de ${puntos.length} puntos (demostración)`);
        recalcular(f);
        mover(f, V.siguiente(f), 'Firmó el afiliado (contrato y DDJJ)');
      } else if (accion === 'firmar') {
        const etapa = f.estado === 'firma_auditora' ? 'auditora' : f.estado === 'firma_medico' ? 'medico' : null;
        if (!etapa) throw falla('La Ficha no está esperando un sello de Auditoría Médica.', 409);
        if (etapa === 'auditora' && !modelo.firmaAuditoria(datos.rol)) throw falla('Este sello corresponde a una auditora de Fichas.', 403);
        if (etapa === 'medico' && !esMedico()) throw falla('Esta aprobación corresponde al Médico Auditor (o al override del Administrador Principal).', 403);
        let evidencia;
        if (etapa === 'medico') {
          if (!['apto', 'apto_preexistencias'].includes(b.dictamen)) throw falla('Elegí el dictamen: apto o apto con preexistencias.', 400);
          evidencia = { dictamen: b.dictamen, notas: String(b.notas || '').slice(0, 1500) };
        } else evidencia = { revision: String(b.nota || '').slice(0, 500) || 'Papeles y llamada revisados', llamada: f.telefonica ? f.telefonica.resultado : 'no corresponde' };
        const fr = await firmaPersonal(f, etapa, String(b.pin || ''), evidencia, { cargo: etapa === 'medico' ? 'Médico Auditor' : 'Auditora' });
        if (etapa === 'medico') f.medico = Object.assign({}, evidencia, { en: fr.firmadoEn, por: yo(), hash: fr.hashEslabon });
        const acc = etapa === 'medico' ? 'Aprobación del Médico Auditor (hash)' : 'Sello de la auditora (hash)';
        evento(f, acc, `huella ${fr.huella}`);
        mover(f, V.siguiente(f), acc);
      } else if (accion === 'override') {
        if (!esAdminPrincipal()) throw falla('El override lo hace solo el Administrador Principal.', 403);
        const m = V.validarOverride(f, quien(), { motivoId: b.motivoId });
        const comentario = String(b.comentario || '').trim().slice(0, 500);
        const evidencia = { motivo: { id: m.id, texto: m.texto }, comentario, reemplaza: 'medico', firmante: u().nombre, cargo: 'Administrador Principal' };
        const fr = await firmaPersonal(f, 'override', String(b.pin || ''), evidencia, { tipo: 'override', cargo: 'Administrador Principal' });
        f.override = { motivo: evidencia.motivo, comentario, en: fr.firmadoEn, por: yo(), hash: fr.hashEslabon, huella: fr.huella };
        evento(f, 'Override gerencial: aprobó el Administrador Principal (hash)', `${m.texto}${comentario ? ` · ${comentario}` : ''}`);
        mover(f, V.siguiente(f), 'Override gerencial en lugar del Médico Auditor');
      } else if (accion === 'reiniciar-firmas') {
        if (!(audita() || esMedico())) throw falla('Solo Auditoría.', 403);
        exigir(f, ['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar']);
        if (String(b.motivo || '').trim().length < 5) throw falla('Explicá por qué se reinician las firmas.', 400);
        L('firmasFicha').filter((x) => x.fichaId === f.id && x.estado !== 'anulada').forEach((x) => Object.assign(x, { estado: 'anulada', anuladaEn: ahora(), anuladaPor: yo() }));
        f.firmaAfiliado = null;
        if (f.ddjj) delete f.ddjj.afiliado;
        delete f.override; delete f.medico;
        mover(f, V.ESTADO_FIRMA[V.etapasFirma(f)[0]], 'Firmas reiniciadas');
        evento(f, 'Firmas reiniciadas', b.motivo);
      } else if (accion === 'aprobar') {
        if (!audita()) throw falla('El cierre definitivo es de Administración.', 403);
        exigir(f, ['por_aprobar'], 'La Ficha todavía no completó todas las etapas.');
        if (V.enListaNegra(db(), V.identificadores(f)).length) throw falla('Hay datos de esta Ficha en la lista negra: no se puede aprobar.', 409);
        const v = V.verificarCadena(db(), f, verificarFirmaDemo);
        if (!v.valida) throw falla(`La cadena de firmas no es válida${v.faltan.length ? ` (faltan: ${v.faltan.join(', ')})` : ' (el documento cambió o una firma no verifica)'}.`, 409);
        if (V.modalidadDe(f).traspaso && !(f.arca && f.arca.qr && f.arca.qr.enviadoEn)) throw falla('Falta cargar y enviar el QR de ARCA.', 409);
        mover(f, 'aprobada', 'Cierre definitivo');
        Object.assign(f, { aprobadaEn: ahora(), aprobadaPor: yo() });
        evento(f, 'Cierre definitivo', 'Alta en el padrón, credenciales y comisión');
        return listo({ ficha: f, evento: aprobarDemo(f) });
      } else throw falla('Acción desconocida.', 404);
      return listo({ ficha: f });
    },
    async verificar(id) { return V.verificarCadena(db(), ficha(id), verificarFirmaDemo); },
    async verClave(id, motivo) {
      const f = ficha(id);
      if (!audita()) throw falla('La Clave Fiscal la ve solo Administración.', 403);
      if (String(motivo || '').trim().length < 5) throw falla('Indicá para qué necesitás ver la Clave Fiscal.', 400);
      if (!f.arca || !f.arca.clave) throw falla(f.arca && f.arca.purgadaEn ? 'La Clave Fiscal ya se destruyó (se envió el QR de ARCA).' : 'La Ficha no tiene Clave Fiscal guardada.', 404);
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
