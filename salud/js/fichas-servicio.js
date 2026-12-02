/* ==========================================================================
   Sistema de Gestión en Salud · Fichas: servicio del panel
   ---------------------------------------------------------------------------
   SALUD.fichasServicio: carga, documentos, embudo, firmas, traspaso,
   aprobación, eventos y base normativa.
   · Con el servidor: /api/fichas, /api/eventos y /api/normativa (el servidor
     hace cumplir todas las reglas).
   · En la demostración: el mismo núcleo (SALUD.ventas) sobre la base del
     navegador. Las firmas son HMAC «de demostración» y los archivos quedan
     en este navegador; con el servidor, Ed25519 y archivos en el servidor.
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
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  /** Subida con progreso (audios y videos pesados van directo, sin pasar por memoria del servidor). */
  function subirServidor(id, tipo, archivo, onProgreso) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', `/api/fichas/${encodeURIComponent(id)}/documentos?tipo=${encodeURIComponent(tipo)}&nombre=${encodeURIComponent(archivo.name)}`);
      x.setRequestHeader('Content-Type', archivo.type || 'application/octet-stream');
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgreso) onProgreso(e.loaded / e.total); };
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { d = {}; } if (x.status >= 200 && x.status < 300) resolve(d); else reject(new Error(d.error || `Error ${x.status}`)); };
      x.onerror = () => reject(new Error('Se cortó la conexión mientras se subía el archivo.'));
      x.send(archivo);
    }).then(async (r) => { await datos.recargar(); return r; });
  }
  const servidor = {
    demo: false,
    crear: (d) => conRecarga(api('fichas', { json: d })),
    guardar: (id, d) => conRecarga(api(`fichas/${encodeURIComponent(id)}`, { method: 'PUT', json: d })),
    subir: subirServidor,
    quitarDoc: (id, docId) => conRecarga(api(`fichas/${encodeURIComponent(id)}/documentos/${encodeURIComponent(docId)}`, { method: 'DELETE' })),
    urlDoc: async (id, docId) => `/api/fichas/${encodeURIComponent(id)}/documentos/${encodeURIComponent(docId)}`,
    enviar: (id) => conRecarga(api(`fichas/${encodeURIComponent(id)}/enviar`, { json: {} })),
    verificarIdentidad: (b) => api('fichas/verificar', { json: b }),
    accion: (id, accion, b = {}) => conRecarga(api(`fichas/${encodeURIComponent(id)}/${accion}`, { json: b })),
    verificar: (id) => api(`fichas/${encodeURIComponent(id)}/verificar`),
    eventos: () => api('eventos'),
    reintentar: (id) => conRecarga(api(`eventos/${encodeURIComponent(id)}/reintentar`, { json: {} })),
    normativa: () => api('normativa'),
    agregarNormativa: (b) => api('normativa', { json: b }),
    quitarNormativa: (id) => api(`normativa/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    preguntar: (q) => api('normativa/preguntar', { json: { pregunta: q } })
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const ahora = () => new Date().toISOString();
  const u = () => datos.usuario || {};
  const yo = () => ({ id: u().id, nombre: u().nombre || u().usuario, usuario: u().usuario });
  const falla = (m, extra) => Promise.reject(Object.assign(new Error(m), extra || {}));
  const ficha = (id) => L('fichas').find((f) => f.id === id);
  const esBroker = () => !!(modelo.rolDe(datos.rol) || {}).broker;
  const audita = () => modelo.firmaAuditoria(datos.rol) || datos.rol === 'admin';
  const esMedico = () => modelo.firmaMedica(datos.rol);
  const evento = (f, accion, detalle = '', interno = false) => { const e = { en: ahora(), por: u().nombre || u().usuario || 'sistema', accion, detalle }; (interno ? (f.historialInterno = f.historialInterno || []) : (f.historial = f.historial || [])).push(e); };
  const recalcular = (f) => { const lec = {}; (f.documentos || []).filter((d) => d.lectura && !d.eliminado && d.tipo !== 'dni_familiar').forEach((d) => { lec[d.tipo] = Object.assign({}, lec[d.tipo] || {}, d.lectura); }); f.preDictamen = V.preDictamen(db(), f, lec); };
  const SELLO_DEMO = C.hex(C.sha256('sello:demostracion:fichas'));
  const listo = (r) => { datos.refrescar(); return r; };
  /** Lectura «simulada» de la IA en la demostración: lo que dice el documento coincide con lo declarado. */
  function lecturaDemo(f, tipo) {
    const t = f.titular || {};
    const lab = f.laboral || {};
    const cap = V.personasDe(f).length;
    if (tipo === 'dni') return { dni: t.dni, apellido: t.apellido, nombre: t.nombre, nacimiento: t.nacimiento };
    if (tipo === 'codem') return { cuil: t.cuit, nombre: `${t.nombre} ${t.apellido}`, obra_social_codigo: '', obra_social_nombre: lab.obraSocialActual, empleador_cuit: lab.cuitEmpleador, grupo_familiar: (f.familiares || []).map((x) => ({ nombre: x.nombre, dni: x.dni, cuil: '', parentesco: x.vinculo })) };
    if (tipo === 'sabana') return { cuil: t.cuit, empleador_cuit: lab.cuitEmpleador, periodos: [1, 2, 3, 4, 5, 6].map((k) => ({ periodo: SALUD.calculos.fechas.sumarMeses(SALUD.calculos.fechas.periodo(hoy()), -k), remuneracion: 0, aporte_os: (lab.aportePerCapita * cap) * 0.4, contribucion_os: (lab.aportePerCapita * cap) * 0.6 })) };
    if (tipo === 'ddjj') return { firmada: true, patologias: V.patologiasDeclaradas(f).filter((x) => !/^(Medicación|Internaciones)/.test(x.que)).map((x) => x.que), medicacion: '', internaciones: '' };
    if (tipo === 'cdil') return { cuil: t.cuit, empleador_cuit: lab.cuitEmpleador, fecha_alta: '', situacion: 'Relación de dependencia' };
    if (tipo === 'cert_negativa') return { cuil: t.cuit, tiene_relacion_laboral: V.modalidadDe(f).aportes, fecha_emision: hoy() };
    return null;
  }
  const verificarFirmaDemo = (fr) => (/HMAC/.test(fr.algoritmo || '') ? C.hex(C.hmacSha256(fr.claveDemo || '', fr.texto)) === fr.valor : null);
  function aprobarDemo(f) {
    const ev = { id: nuevoId('evt'), tipo: 'ficha.aprobada', payload: { fichaId: f.id, numero: f.numero, modalidad: f.modalidad }, creadoEn: ahora(), entregas: [] };
    const entrega = (destino, fn) => { try { ev.entregas.push({ destino, estado: 'ok', intentos: 1, resultado: fn(), entregadoEn: ahora() }); } catch (e) { ev.entregas.push({ destino, estado: 'error', intentos: 1, ultimoError: e.message }); } };
    entrega('interno:padron', () => { const a = V.afiliadoDesde(db(), f, { nuevoId, hoy: hoy() }); L('afiliados').push(a); f.afiliadoId = a.id; return { afiliadoId: a.id, numero: a.numero }; });
    entrega('interno:credenciales', () => { const r = C.opsEmitir(db(), { hoy: hoy(), afiliadoIds: [f.afiliadoId], nuevoId, usuario: 'sistema' }); r.ops.forEach((op) => { if (op.op === 'insert') L(op.col).push(op.rec); else { const x = L(op.col).find((y) => y.id === op.id); if (x) Object.assign(x, op.patch); } }); return { emitidas: r.emitidas }; });
    entrega('interno:contable', () => { const c = V.comisionDe(db(), f, { nuevoId, hoy: hoy() }); L('comisiones').push(c); f.comision = { id: c.id, monto: c.monto, estado: c.estado }; return { comisionId: c.id, monto: c.monto }; });
    L('eventos').push(ev);
    f.triggers = { eventoId: ev.id, entregas: ev.entregas.map((x) => ({ destino: x.destino, estado: x.estado, resultado: x.resultado || null })) };
    return ev;
  }
  async function sha256Archivo(archivo) {
    if (root.crypto && root.crypto.subtle && archivo.size < 200 * 1024 * 1024) return Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256', await archivo.arrayBuffer()))).map((b) => b.toString(16).padStart(2, '0')).join('');
    return C.hex(C.sha256(`${archivo.name}:${archivo.size}:${archivo.lastModified}`));
  }

  const demo = {
    demo: true,
    async crear(d) {
      if (!(esBroker() || datos.rol === 'admin')) return falla('Cargan Fichas los brokers y asesores.');
      if (V.enListaNegra(db(), V.identificadores(d)).length) return falla('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
      const n = L('fichas').reduce((m, f) => Math.max(m, Number(String(f.numero).replace(/\D/g, '')) || 0), 0) + 1;
      const f = Object.assign({ id: nuevoId('fic'), numero: `FI-${String(n).padStart(6, '0')}`, estado: 'borrador', broker: yo(), documentos: [], historial: [], historialInterno: [], creadoEn: ahora() }, d);
      evento(f, 'Ficha creada');
      L('fichas').push(f);
      return listo({ ficha: f });
    },
    async guardar(id, d) {
      const f = ficha(id);
      if (f.estado !== 'borrador') return falla('Una vez enviada a Auditoría, la Ficha no se puede editar.');
      if (V.enListaNegra(db(), V.identificadores(d)).length) return falla('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
      Object.assign(f, d, { actualizadoEn: ahora() });
      recalcular(f);
      return listo({ ficha: f });
    },
    async subir(id, tipo, archivo, onProgreso) {
      const f = ficha(id);
      if (esBroker() && !['borrador', 'observada'].includes(f.estado)) return falla('Solo se suben documentos mientras se carga o si Auditoría la observó.');
      const multimedia = /^(audio|video)\//.test(archivo.type);
      if (V.TIPOS_DOC[tipo].multimedia && !multimedia) return falla('Subí un audio o un video.');
      if (!multimedia && !/^(application\/pdf|image\/)/.test(archivo.type)) return falla('Subí un PDF o una foto.');
      if (archivo.size > (multimedia ? 600 : 25) * 1024 * 1024) return falla(`El archivo supera el máximo de ${multimedia ? 600 : 25} MB.`);
      if (onProgreso) onProgreso(0.3);
      const d = { id: nuevoId('fdo'), tipo, nombre: archivo.name, mime: archivo.type, tamano: archivo.size, sha256: await sha256Archivo(archivo), subidoPor: u().nombre || u().usuario, subidoEn: ahora(), interno: !!V.TIPOS_DOC[tipo].interno };
      try { await datos.archivosLocales.guardar(`ficha:${d.id}`, archivo); } catch (e) { d.soloMetadatos = true; }
      if (V.TIPOS_DOC[tipo].ia) { d.lectura = lecturaDemo(f, tipo); d.estadoLectura = d.lectura ? 'leido' : 'sin_ia'; d.lecturaDemo = true; }
      f.documentos.push(d);
      evento(f, 'Documento subido', `${V.TIPOS_DOC[tipo].nombre}: ${d.nombre}`, d.interno);
      recalcular(f);
      if (onProgreso) onProgreso(1);
      return listo({ documento: d });
    },
    async quitarDoc(id, docId) { const f = ficha(id); const d = f.documentos.find((x) => x.id === docId); if (f.estado !== 'borrador' || !d || d.generado) return falla('Solo se quitan documentos mientras la Ficha está en carga.'); d.eliminado = true; recalcular(f); return listo({ ok: true }); },
    async urlDoc(id, docId) { try { const b = await datos.archivosLocales.leer(`ficha:${docId}`); return b ? URL.createObjectURL(b) : null; } catch (e) { return null; } },
    async enviar(id) {
      const f = ficha(id);
      if (!['borrador', 'observada'].includes(f.estado)) return falla('La Ficha ya está en Auditoría.');
      const p = V.validarEnvio(db(), f);
      if (p.length) return falla(p[0], { problemas: p });
      if (f.estado === 'observada') { f.estado = f.estadoAntesDeObservar || 'en_auditoria'; evento(f, 'Reenviada con la documentación pedida'); } else {
        const aud = [{ id: 'demo-auditor', nombre: datos.DEMO_USUARIOS.auditor.nombre, turno: V.turnoDe() }, { id: 'demo-aud-tarde', nombre: 'Lic. Romina Sosa (tarde)', turno: V.turnoDe() === 'manana' ? 'tarde' : 'manana' }];
        const a = V.asignar(db(), aud, ahora());
        Object.assign(f, { estado: 'enviada', enviadaEn: ahora(), turno: a.turno, asignadaA: a.auditor });
        evento(f, 'Enviada a Auditoría', `Turno ${V.TURNOS[a.turno]}${a.auditor ? ` · ${a.auditor.nombre}` : ''}`);
      }
      recalcular(f);
      return listo({ ficha: f });
    },
    async verificarIdentidad(b) { const bl = V.enListaNegra(db(), V.identificadores({ titular: { cuit: b.cuit, dni: b.dni }, familiares: (b.dnis || []).map((x) => ({ dni: x })) })); return { bloqueado: bl.length > 0, mensaje: bl.length ? 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.' : '' }; },
    async accion(id, accion, b = {}) {
      const f = ficha(id);
      const exige = (estados) => { if (!estados.includes(f.estado)) throw new Error(`La Ficha está en «${V.ESTADOS[f.estado].nombre}»: esa acción no corresponde ahora.`); };
      try {
        if (esBroker()) throw new Error('Esta acción es de Auditoría.');
        if (accion === 'tomar') { if (!audita()) throw new Error('Solo Auditoría toma Fichas.'); exige(['enviada', 'en_auditoria']); Object.assign(f, { estado: 'en_auditoria', asignadaA: { id: u().id, nombre: u().nombre }, tomadaEn: ahora() }); evento(f, 'Tomada por Auditoría'); }
        else if (accion === 'predictamen') recalcular(f);
        else if (accion === 'fase1') {
          if (!audita()) throw new Error('La auditoría documental es de Auditoría.');
          exige(['enviada', 'en_auditoria', 'auditoria_medica']);
          recalcular(f);
          const aud = f.auditoria = Object.assign(f.auditoria || {}, { checklist: b.checklist || {}, auditora: yo() });
          if (b.resultado === 'medico') { f.estado = 'auditoria_medica'; aud.requiereMedico = true; evento(f, 'Derivada al Médico Auditor', b.nota || ''); }
          else if (b.resultado === 'observar') { if (!String(b.observacion || '').trim()) throw new Error('Escribí qué tiene que corregir o subir el broker.'); aud.observacion = b.observacion; f.estadoAntesDeObservar = f.estado === 'enviada' ? 'en_auditoria' : f.estado; f.estado = 'observada'; evento(f, 'Observada', b.observacion); }
          else if (b.resultado === 'aprobar') {
            if (V.faltantes(f).length) throw new Error(`Faltan documentos: ${V.faltantes(f).map((t) => V.TIPOS_DOC[t].nombre).join(', ')}.`);
            if ((f.preDictamen.requiereMedico || aud.requiereMedico) && !aud.dictamenMedico) throw new Error('La DDJJ declara patologías: falta el dictamen del Médico Auditor.');
            if (f.preDictamen.alertas.some((x) => x.codigo === 'LISTA_NEGRA')) throw new Error('Hay datos en la lista negra.');
            aud.resultado = 'aprobada';
            f.estado = V.siguiente(f);
            evento(f, 'Fase 1 aprobada', `Pasa a: ${V.ESTADOS[f.estado].nombre}`);
          }
        } else if (accion === 'dictamen-medico') {
          if (!esMedico()) throw new Error('El dictamen es del Médico Auditor.');
          exige(['auditoria_medica', 'en_auditoria', 'enviada']);
          f.auditoria = Object.assign(f.auditoria || {}, { dictamenMedico: { resultado: b.resultado, notas: b.notas || '', medico: yo(), en: ahora() } });
          f.estado = 'en_auditoria';
          evento(f, 'Dictamen del Médico Auditor', b.resultado === 'apto' ? 'Apto' : 'Apto con preexistencias');
        } else if (accion === 'no-aprobar') {
          if (!(audita() || esMedico())) throw new Error('Solo Auditoría o el Médico Auditor.');
          if (String(b.motivo || '').trim().length < 10) throw new Error('Explicá el motivo con al menos 10 caracteres.');
          if (b.confirmar !== 'NO APROBAR') throw new Error('Para confirmar, escribí NO APROBAR.');
          const e = V.entradasListaNegra(db(), f, { motivo: b.motivo, por: yo(), nuevoId });
          L('listaNegra').push(...e);
          Object.assign(f, { estado: 'no_aprobada', cerradaEn: ahora() });
          f.auditoria = Object.assign(f.auditoria || {}, { motivoNoAprobada: b.motivo });
          evento(f, 'No aprobada', 'Lista negra');
          evento(f, 'Lista negra', `${e.length} identificadores · ${b.motivo}`, true);
        } else if (accion === 'desistir') { if (V.ESTADOS[f.estado].final) throw new Error('La Ficha ya está cerrada.'); f.estado = 'desistida'; evento(f, 'Desistida', b.motivo || ''); }
        else if (accion === 'telefonica') {
          exige(['auditoria_telefonica']);
          const g = f.documentos.find((d) => d.id === b.grabacionId && d.tipo === 'grabacion_auditoria' && !d.eliminado);
          if (!g) throw new Error('Subí la grabación de la llamada o videollamada.');
          const PREG = ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'];
          if (b.resultado === 'conforme' && !PREG.every((k) => (b.checklist || {})[k] === true)) throw new Error('Para que sea conforme, tienen que estar todos los puntos del guion confirmados.');
          f.telefonica = { medio: b.medio, fecha: b.fecha || ahora(), duracionSeg: Number(b.duracionSeg) || null, checklist: b.checklist, resultado: b.resultado, notas: b.notas || '', grabacionId: g.id, grabacionSha256: g.sha256, auditora: yo(), en: ahora() };
          if (b.resultado === 'conforme') f.estado = V.siguiente(f); else { f.estadoAntesDeObservar = 'auditoria_telefonica'; f.estado = 'observada'; f.auditoria = Object.assign(f.auditoria || {}, { observacion: `Auditoría telefónica no conforme: ${b.notas || ''}` }); }
          evento(f, 'Auditoría telefónica', b.resultado === 'conforme' ? 'Conforme' : 'No conforme');
        } else if (accion === 'enviar-firma') {
          exige(['firma_afiliado']);
          f.firmaAfiliado = { estado: 'enviada', enviadoEn: ahora(), enviadoPor: yo(), hashFicha: V.hashFicha(db(), f), canales: [], demo: true, documentos: [] };
          evento(f, 'Enviada a firma del afiliado', 'demostración');
          return listo({ link: null, demo: true, canales: [] });
        } else if (accion === 'firma-afiliado-demo') {
          exige(['firma_afiliado']);
          const puntos = (b.trazo && b.trazo.puntos) || [];
          if (puntos.length < 20) throw new Error('Dibujá la firma en el recuadro.');
          const evidencia = { ip: 'demostración', userAgent: navigator.userAgent.slice(0, 200), dispositivo: b.dispositivo || {}, geo: null, codigo: { canal: 'sms', destino: 'demostración', verificadoEn: ahora() }, biometria: { trazoSha256: C.hex(C.sha256(JSON.stringify(puntos))), puntos: puntos.length, duracionMs: Math.round(puntos[puntos.length - 1][2] - puntos[0][2]), conPresion: puntos.some((p) => p[3] > 0 && p[3] !== 0.5), selfieSha256: null }, documentos: [], acepto: 'Leí y acepto el contrato y la declaración jurada de salud.', servidorEn: ahora() };
          const e = V.eslabon(db(), f, 'afiliado', { evidencia });
          const fr = Object.assign(e, { id: nuevoId('ffi'), algoritmo: 'HMAC-SHA256 (demostración)', valor: C.hex(C.hmacSha256(SELLO_DEMO, e.texto)), claveDemo: SELLO_DEMO, huella: 'sello de demostración', firmante: { tipo: 'afiliado', nombre: `${f.titular.nombre} ${f.titular.apellido}`, dni: f.titular.dni }, estado: 'valida' });
          fr.hashEslabon = V.hashEslabon(fr);
          L('firmasFicha').push(fr);
          Object.assign(f.firmaAfiliado || (f.firmaAfiliado = {}), { estado: 'firmada', firmadaEn: ahora() });
          f.estado = V.siguiente(f);
          evento(f, 'Firmó el afiliado', `trazo de ${puntos.length} puntos (demostración)`);
        } else if (accion === 'firmar') {
          const etapa = f.estado === 'firma_auditora' ? 'auditora' : f.estado === 'firma_medico' ? 'medico' : null;
          if (!etapa) throw new Error('La Ficha no está esperando una firma interna.');
          if (etapa === 'auditora' && !modelo.firmaAuditoria(datos.rol)) throw new Error('Esta firma corresponde a una auditora de Fichas.');
          if (etapa === 'medico' && !esMedico()) throw new Error('Esta firma corresponde al Médico Auditor.');
          const e = V.eslabon(db(), f, etapa);
          const s = await SALUD.firmaServicio.firmarTexto(b.pin, e.texto);
          const fr = Object.assign(e, { id: nuevoId('ffi'), algoritmo: s.algoritmo, valor: s.valor, claveDemo: s.claveDemo, huella: s.huella, firmante: { tipo: etapa, nombre: s.nombre || u().nombre, usuario: u().usuario, userId: u().id, matricula: s.matricula || '' }, estado: 'valida' });
          fr.hashEslabon = V.hashEslabon(fr);
          L('firmasFicha').push(fr);
          f.estado = V.siguiente(f);
          evento(f, etapa === 'medico' ? 'Validación del Médico Auditor (hash)' : 'Firma de la auditora (hash)', `huella ${s.huella}`);
        } else if (accion === 'reiniciar-firmas') {
          if (String(b.motivo || '').trim().length < 5) throw new Error('Explicá por qué se reinician las firmas.');
          L('firmasFicha').filter((x) => x.fichaId === f.id && x.estado !== 'anulada').forEach((x) => Object.assign(x, { estado: 'anulada', anuladaEn: ahora() }));
          f.firmaAfiliado = null;
          f.estado = V.ESTADO_FIRMA[V.etapasFirma(f)[0]];
          evento(f, 'Firmas reiniciadas', b.motivo);
        } else if (accion === 'traspaso') {
          exige(['traspaso']);
          const tr = f.traspaso = f.traspaso || { estado: 'pendiente', historial: [] };
          const paso = (estado, detalle) => { tr.estado = estado; tr.historial.push({ estado, en: ahora(), por: u().nombre, detalle }); };
          if (b.accion === 'generar') { const h = V.hashFicha(db(), f); Object.assign(tr, { codigo: h.slice(0, 12), qr: `${location.origin}/api/verificar/ficha/${f.numero}?c=${h.slice(0, 12)}`, obraSocialOrigen: (f.laboral || {}).obraSocialActual || '' }); paso('formulario', 'Formulario con QR generado'); }
          else if (b.accion === 'presentado') { if (!String(b.numeroTramite || '').trim()) throw new Error('Indicá el número de trámite.'); tr.numeroTramite = b.numeroTramite; paso('en_tramite', `Trámite ${b.numeroTramite}`); }
          else if (b.accion === 'aprobado') { if (!tr.numeroTramite) throw new Error('Primero registrá el número de trámite.'); tr.fechaEfectiva = b.fechaEfectiva || hoy(); paso('aprobado', `Efectivo desde ${tr.fechaEfectiva}`); f.estado = V.siguiente(f); }
          else if (b.accion === 'rechazado') { paso('rechazado', b.motivo || ''); f.estado = 'observada'; f.auditoria = Object.assign(f.auditoria || {}, { observacion: `Traspaso rechazado: ${b.motivo || ''}` }); }
          evento(f, 'Traspaso', tr.estado);
        } else if (accion === 'aprobar') {
          exige(['por_aprobar']);
          if (V.enListaNegra(db(), V.identificadores(f)).length) throw new Error('Hay datos de esta Ficha en la lista negra: no se puede aprobar.');
          const v = V.verificarCadena(db(), f, verificarFirmaDemo);
          if (!v.valida) throw new Error('La cadena de firmas no es válida (el documento cambió o falta una firma).');
          if (V.modalidadDe(f).traspaso && !(f.traspaso && f.traspaso.estado === 'aprobado')) throw new Error('Falta el traspaso aprobado.');
          Object.assign(f, { estado: 'aprobada', aprobadaEn: ahora(), aprobadaPor: yo() });
          evento(f, 'Aprobación definitiva');
          const ev = aprobarDemo(f);
          return listo({ ficha: f, evento: ev });
        } else throw new Error('Acción desconocida.');
        return listo({ ficha: f });
      } catch (e) { return falla(e.message); }
    },
    async verificar(id) { return V.verificarCadena(db(), ficha(id), verificarFirmaDemo); },
    async eventos() { return { eventos: L('eventos').slice(-200).reverse() }; },
    async reintentar() { return { ok: true }; },
    async normativa() { return { documentos: L('normativa').map((d) => ({ id: d.id, titulo: d.titulo, fuente: d.fuente, tipo: d.tipo, orientativo: !!d.orientativo, fragmentos: (d.fragmentos || []).length, creadoEn: d.creadoEn, cargadoPor: d.cargadoPor })), vectorial: false, modelo: null }; },
    async agregarNormativa(b) {
      const texto = String(b.texto || '').trim();
      if (!String(b.titulo || '').trim() || texto.length < 80) return falla('Escribí un título y pegá el texto (al menos 80 caracteres).');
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
