/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales digitales (núcleo)
   ---------------------------------------------------------------------------
   · Lee el padrón del módulo Comercial: titulares en estado «activo» y su
     grupo familiar (cónyuge, hijos…). Los convenios corporativos por cápita
     no son personas y no llevan credencial.
   · Estado efectivo de cada credencial: activa, por vencer, vencida,
     suspendida (afiliado suspendido), baja o anulada. Con el circuito de
     altas (js/core/credenciales-alta.js) suma: provisoria (15 días corridos
     para que el familiar presente sus papeles), suspendida por documentación
     vencida y baja manual. El alta o la baja manual (tilde del legajo) mandan
     sobre las reglas automáticas.
   · Emisión, revisión diaria de vencimientos (qué vence y a quién avisar) y
     renovación por validación: una credencial vencida NO se renueva sola;
     se reactiva cuando el afiliado valida y actualiza sus datos.
   · Seguridad: código QR dinámico con TOTP (RFC 6238, HMAC-SHA-256, pasos de
     30 s) y token numérico de un solo uso que emite el servidor.
   Las funciones de HMAC y hash se inyectan: el servidor usa node:crypto y el
   navegador WebCrypto. Sirve en el navegador (SALUD.credenciales) y en el
   servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.credenciales = factory(root.SALUD.calculos);
  }
})(typeof self !== 'undefined' ? self : this, function (calc) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const pad2 = (n) => String(n).padStart(2, '0');

  /* ---------- Configuración (editable en Configuración → Credenciales) ---------- */
  const CONFIG_BASE = {
    vigenciaMeses: 12,      // vigencia de cada credencial al emitirla o renovarla
    avisoPrevioDias: 15,    // aviso de «por vencer»
    tokenMinutos: 5,        // validez del token numérico
    qrSegundos: 30,         // cada cuánto cambia el QR
    canales: { email: true, whatsapp: true }
  };
  const config = (db) => {
    const c = Object.assign({}, CONFIG_BASE, ((db && db.config) || {}).credenciales || {});
    c.canales = Object.assign({}, CONFIG_BASE.canales, c.canales || {});
    return c;
  };

  /* ---------- Estados ---------- */
  const ESTADOS = {
    activa: { etiqueta: 'Activa', valida: true, tono: 'cyan' },
    por_vencer: { etiqueta: 'Por vencer', valida: true, tono: 'amber' },
    vencida: { etiqueta: 'Vencida', valida: false, tono: 'magenta' },
    suspendida: { etiqueta: 'Suspendida', valida: false, tono: 'magenta' },
    baja: { etiqueta: 'Dada de baja', valida: false, tono: 'neutral' },
    anulada: { etiqueta: 'Anulada', valida: false, tono: 'neutral' },
    sin_emitir: { etiqueta: 'Sin emitir', valida: false, tono: 'outline' },
    // Circuito de altas: el familiar con papeles pendientes recibe una provisoria por 15 días corridos
    provisoria: { etiqueta: 'Provisoria', valida: true, tono: 'amber' },
    suspendida_doc: { etiqueta: 'Suspendida por documentación vencida', valida: false, tono: 'magenta' },
    baja_manual: { etiqueta: 'Baja manual', valida: false, tono: 'magenta' }
  };
  const valida = (estado) => !!(ESTADOS[estado] || {}).valida;
  const etiqueta = (estado) => (ESTADOS[estado] || ESTADOS.sin_emitir).etiqueta;
  /** Lo que lee el prestador cuando la credencial no habilita prestaciones. */
  const NO_HABILITA = {
    vencida: 'Credencial vencida: no habilita prestaciones.',
    suspendida: 'Credencial suspendida: no habilita prestaciones.',
    suspendida_doc: 'Credencial provisoria suspendida por documentación vencida: no habilita prestaciones hasta que se validen los papeles.',
    baja_manual: 'Credencial dada de baja en forma manual: no habilita prestaciones.',
    baja: 'Credencial dada de baja: no habilita prestaciones.',
    anulada: 'Credencial anulada: no habilita prestaciones.',
    sin_emitir: 'La credencial no está emitida: no habilita prestaciones.'
  };
  const motivoNoValida = (estado) => NO_HABILITA[estado] || `Credencial ${etiqueta(estado).toLowerCase()}: no habilita prestaciones.`;

  /* ---------- Padrón y grupo familiar ---------- */
  /** Persona del padrón (no un convenio corporativo por cápita). */
  const esPersona = (a) => !!a && !(Number(a.capitas) > 0) && a.nombre !== 'Convenio';
  const ORDEN_VINCULO = { 'Cónyuge': 1, 'Conviviente': 1, 'Hijo/a': 2, 'Padre': 3, 'Madre': 3, 'Otro': 4 };
  /** Identificador estable de un integrante (los viejos sin id usan su posición). */
  const idIntegrante = (afiliado, x, k) => (x && x.id) || `${afiliado.id}-m${k}`;
  /**
   * Titular y grupo familiar en el orden de la tarjeta: titular, cónyuge, hijos del mayor al menor, otros.
   * Devuelve [{ miembroId, titular, parentesco, nombre, dni, nacimiento, datos }].
   */
  function miembros(afiliado) {
    if (!esPersona(afiliado)) return [];
    const titular = { miembroId: afiliado.id, titular: true, parentesco: 'Titular', nombre: `${afiliado.nombre || ''} ${afiliado.apellido || ''}`.trim(), dni: afiliado.dni || '', nacimiento: afiliado.nacimiento || '', datos: afiliado };
    const resto = (afiliado.integrantes || []).map((x, k) => ({ miembroId: idIntegrante(afiliado, x, k), titular: false, vinculo: x.vinculo || 'Otro', nombre: String(x.nombre || '').trim(), dni: x.dni || '', nacimiento: x.nacimiento || '', datos: x }))
      .filter((x) => x.nombre)
      .sort((a, b) => (ORDEN_VINCULO[a.vinculo] || 9) - (ORDEN_VINCULO[b.vinculo] || 9) || String(a.nacimiento || '9999').localeCompare(String(b.nacimiento || '9999')));
    let hijo = 0;
    resto.forEach((x) => { x.parentesco = x.vinculo === 'Hijo/a' ? `Hijo/a ${(hijo += 1)}` : x.vinculo; });
    return [titular].concat(resto);
  }
  const titularDe = (db, afiliadoId) => L(db, 'afiliados').find((a) => a.id === afiliadoId) || null;
  const plan = (db, afiliado) => L(db, 'planes').find((p) => p.id === (afiliado && afiliado.planId)) || null;

  /* ---------- Credenciales ---------- */
  const credencialesDe = (db, afiliadoId) => L(db, 'credenciales').filter((c) => c.afiliadoId === afiliadoId);
  /** La credencial vigente (no anulada) de un integrante. */
  const credencialDe = (db, afiliadoId, miembroId) => credencialesDe(db, afiliadoId).filter((c) => c.miembroId === miembroId && c.estado !== 'anulada').sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null;
  const compacto = (numero) => String(numero || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  /** Busca por número de afiliado (acepta «AF-010231/01», «af01023101», etc.). */
  const porNumero = (db, numero) => { const k = compacto(numero); return k ? L(db, 'credenciales').filter((c) => c.estado !== 'anulada' && compacto(c.numero) === k).sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null : null; };
  const numeroCredencial = (afiliado, sufijo) => `${afiliado.numero}/${pad2(sufijo)}`;

  /** ¿El integrante sigue en el grupo familiar? */
  const sigueEnGrupo = (afiliado, miembroId) => miembros(afiliado).some((m) => m.miembroId === miembroId);

  /** ¿La baja del padrón es posterior al alta manual? Entonces manda la baja (la última novedad gana). */
  const bajaPosterior = (a, man) => a.estado === 'baja' && String((a.bajaPadron && a.bajaPadron.en) || a.baja || '') > String((man && man.en) || '');
  /** Días corridos que le quedan a una provisoria (0 el día que se suspende). */
  const diasProvisoria = (cred, hoy = fechas.hoy()) => (cred && cred.provisoria && cred.provisoria.vence ? Math.max(0, fechas.dias(hoy, cred.provisoria.vence)) : null);
  /** ¿Es una provisoria que todavía no pasó a definitiva? */
  const esProvisoria = (cred) => !!cred && cred.tipo === 'provisoria' && !!cred.provisoria && !cred.provisoria.definitivaEn;

  /**
   * Estado real de la credencial, combinando la credencial, el afiliado y la fecha.
   * Orden: la baja manual manda sobre todo; el alta manual («Habilitación manual») manda sobre las reglas
   * automáticas (provisoria vencida, baja del padrón anterior, vencimiento); después, la baja ejecutada,
   * el padrón, el vencimiento y, para las provisorias, los 15 días corridos.
   */
  function estadoEfectivo(db, cred, hoy = fechas.hoy()) {
    if (!cred) return 'sin_emitir';
    if (cred.estado === 'anulada') return 'anulada';
    const man = cred.manual || null;
    if (man && man.estado === 'baja') return 'baja_manual';
    const a = titularDe(db, cred.afiliadoId);
    if (!a || !sigueEnGrupo(a, cred.miembroId)) return 'baja';
    if (man && man.estado === 'alta' && !bajaPosterior(a, man)) return 'activa';
    if (cred.estado === 'baja' || a.estado === 'baja') return 'baja';
    if (a.estado === 'suspendido') return 'suspendida';
    if (cred.estado === 'vencida' || cred.vencimiento < hoy) return 'vencida';
    if (esProvisoria(cred)) return hoy >= cred.provisoria.vence ? 'suspendida_doc' : 'provisoria';
    if (fechas.dias(hoy, cred.vencimiento) <= config(db).avisoPrevioDias) return 'por_vencer';
    return 'activa';
  }
  /** ¿La habilitó alguien a mano (y sigue así)? Para la etiqueta discreta «Habilitación manual». */
  const habilitacionManual = (db, cred, hoy = fechas.hoy()) => !!(cred && cred.manual && cred.manual.estado === 'alta') && estadoEfectivo(db, cred, hoy) === 'activa';

  /**
   * Cobertura de una persona para el Padrón General (Prestaciones, Telemedicina y Liquidaciones):
   * verde «Activo definitivo» (con «Habilitación manual» si corresponde), ámbar «Provisorio (X días
   * restantes)» o rojo (suspendido por documentación, baja manual, baja): bloqueado y sin token.
   */
  function coberturaDe(db, cred, hoy = fechas.hoy()) {
    const e = estadoEfectivo(db, cred, hoy);
    const manual = habilitacionManual(db, cred, hoy);
    if (e === 'activa' || e === 'por_vencer') return { clave: 'definitivo', texto: 'Activo definitivo', tono: 'verde', habilitado: true, manual, detalle: manual ? 'Habilitación manual' : '' };
    if (e === 'provisoria') { const d = diasProvisoria(cred, hoy); return { clave: 'provisorio', texto: `Provisorio (${d} ${d === 1 ? 'día restante' : 'días restantes'})`, tono: 'ambar', habilitado: true, manual: false, dias: d, detalle: '' }; }
    if (e === 'suspendida_doc') return { clave: 'suspendido', texto: 'Suspendido — falta documentación', tono: 'rojo', habilitado: false, manual: false, detalle: '' };
    if (e === 'baja_manual') return { clave: 'baja_manual', texto: 'Baja manual', tono: 'rojo', habilitado: false, manual: true, detalle: '' };
    if (e === 'baja' || e === 'anulada') return { clave: 'baja', texto: 'Baja', tono: 'rojo', habilitado: false, manual: false, detalle: '' };
    if (e === 'suspendida') return { clave: 'suspendido', texto: 'Suspendido', tono: 'rojo', habilitado: false, manual: false, detalle: 'Afiliado suspendido en el padrón' };
    if (e === 'vencida') return { clave: 'vencida', texto: 'Credencial vencida', tono: 'rojo', habilitado: false, manual: false, detalle: 'Se reactiva al validar los datos' };
    return { clave: 'sin_credencial', texto: 'Sin credencial emitida', tono: 'gris', habilitado: false, manual: false, detalle: '' };
  }

  /** Datos de cada tarjeta del grupo familiar, en orden, para el carrusel y para la App. */
  function tarjetas(db, afiliado, hoy = fechas.hoy()) {
    const p = plan(db, afiliado);
    return miembros(afiliado).map((m) => {
      const c = credencialDe(db, afiliado.id, m.miembroId);
      return {
        credencialId: c ? c.id : null,
        afiliadoId: afiliado.id,
        miembroId: m.miembroId,
        titular: m.titular,
        parentesco: m.parentesco,
        nombre: m.nombre,
        numero: c ? c.numero : '',
        plan: p ? p.nombre : '',
        planClave: p ? String(p.nombre).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '') : '',
        ingreso: (m.datos && m.datos.alta) || afiliado.alta || '',
        obraSocialOrigen: (m.datos && m.datos.obraSocialOrigen) || afiliado.obraSocialOrigen || 'Sin derivación de aportes',
        vencimiento: c ? c.vencimiento : '',
        version: c ? c.version : 0,
        estado: estadoEfectivo(db, c, hoy),
        // Circuito de altas: cuenta regresiva de la provisoria y el alta o la baja manual (para las pantallas)
        provisoria: esProvisoria(c) ? { desde: c.provisoria.desde, vence: c.provisoria.vence, dias: diasProvisoria(c, hoy) } : null,
        manual: c && c.manual ? { estado: c.manual.estado, en: c.manual.en, por: c.manual.por || '', motivo: c.manual.motivo || '' } : null
      };
    });
  }

  /** Titulares del padrón con su situación de credenciales (para la lista del panel). */
  function padron(db, hoy = fechas.hoy()) {
    return L(db, 'afiliados').filter((a) => esPersona(a) && (a.estado === 'activo' || credencialesDe(db, a.id).length)).map((a) => {
      const t = tarjetas(db, a, hoy);
      const peor = ['vencida', 'suspendida_doc', 'suspendida', 'baja_manual', 'por_vencer', 'provisoria', 'sin_emitir', 'activa', 'baja', 'anulada'].find((e) => t.some((x) => x.estado === e)) || 'sin_emitir';
      const proximo = t.map((x) => x.vencimiento).filter(Boolean).sort()[0] || '';
      return { afiliado: a, tarjetas: t, estado: a.estado !== 'activo' && peor !== 'sin_emitir' && !t.some((x) => valida(x.estado)) ? (a.estado === 'suspendido' ? 'suspendida' : 'baja') : peor, vencimiento: proximo, sinEmitir: a.estado === 'activo' && !gestionadaPorAlta(db, a.id) ? t.filter((x) => x.estado === 'sin_emitir').length : 0 };
    });
  }

  /* ---------- Emisión ---------- */
  /**
   * Emite las credenciales que faltan para los afiliados activos (todos o los indicados).
   * @returns {{ops: object[], emitidas: number}}
   */
  /**
   * Los afiliados que entraron por una Ficha tienen su circuito de altas (colección altasCredencial):
   * sus credenciales las emiten las reglas de cada plan (y las provisorias de la familia), no «Emitir».
   */
  const gestionadaPorAlta = (db, afiliadoId) => L(db, 'altasCredencial').some((x) => x.afiliadoId === afiliadoId);
  /**
   * Credenciales nuevas para los integrantes indicados de un grupo (los que ya tienen, no se tocan).
   * extra(m) agrega campos a cada credencial (por ejemplo, tipo 'provisoria' y sus 15 días).
   */
  function opsEmitirMiembros(db, a, { hoy = fechas.hoy(), nuevoId, usuario = 'sistema', miembroIds = null, extra = null, vencimiento = null } = {}) {
    const ops = [];
    const vence = vencimiento || vencimientoDesde(db, hoy);
    // Sufijos ya usados por el grupo (también los de credenciales anuladas: un número no se reutiliza)
    const usados = new Set(credencialesDe(db, a.id).map((c) => Number(String(c.numero).split('/')[1])).filter((n) => Number.isFinite(n)));
    const libre = () => { let n = 1; while (usados.has(n)) n += 1; return n; };
    miembros(a).forEach((m) => {
      if (miembroIds && !miembroIds.includes(m.miembroId)) return;
      if (credencialDe(db, a.id, m.miembroId)) return;
      const sufijo = m.titular && !usados.has(0) ? 0 : libre();
      usados.add(sufijo);
      ops.push({ op: 'insert', col: 'credenciales', rec: Object.assign({ id: nuevoId('cre'), afiliadoId: a.id, miembroId: m.miembroId, numero: numeroCredencial(a, sufijo), version: 1, estado: 'activa', emitidaEn: hoy, vencimiento: vence, vencidaEn: null, avisoPrevioEn: null, avisoVencidaEn: null, renovaciones: [], creadoPor: usuario, creadoEn: new Date().toISOString() }, extra ? extra(m) || {} : {}) });
    });
    return ops;
  }
  function opsEmitir(db, { hoy = fechas.hoy(), afiliadoIds = null, nuevoId, usuario = 'sistema' } = {}) {
    const ops = [];
    L(db, 'afiliados').filter((a) => esPersona(a) && a.estado === 'activo' && (!afiliadoIds || afiliadoIds.includes(a.id)) && !gestionadaPorAlta(db, a.id)).forEach((a) => {
      ops.push(...opsEmitirMiembros(db, a, { hoy, nuevoId, usuario }));
    });
    return { ops, emitidas: ops.length };
  }
  /** Vencimiento de una credencial emitida o renovada hoy. */
  const vencimientoDesde = (db, hoy) => {
    const meses = config(db).vigenciaMeses;
    const [y, m, d] = hoy.split('-').map(Number);
    const objetivo = new Date(Date.UTC(y, m - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(objetivo.getUTCFullYear(), objetivo.getUTCMonth() + 1, 0)).getUTCDate();
    return `${objetivo.getUTCFullYear()}-${pad2(objetivo.getUTCMonth() + 1)}-${pad2(Math.min(d, ultimo))}`;
  };

  /* ---------- Revisión diaria de vencimientos (el «cron») ---------- */
  /**
   * Detecta lo vencido y lo que está por vencer. Es idempotente: cada aviso se marca en la credencial
   * (avisoVencidaEn / avisoPrevioEn) y no se repite. Devuelve las operaciones y los avisos a enviar,
   * agrupados por titular (un solo mensaje por familia).
   */
  function revisar(db, hoy = fechas.hoy()) {
    const cfg = config(db);
    const ops = [];
    const porTitular = new Map();
    const avisar = (tipo, cred) => {
      const clave = `${tipo}:${cred.afiliadoId}`;
      if (!porTitular.has(clave)) porTitular.set(clave, { tipo, afiliadoId: cred.afiliadoId, credencialIds: [] });
      porTitular.get(clave).credencialIds.push(cred.id);
    };
    L(db, 'credenciales').forEach((c) => {
      if (c.estado === 'anulada' || c.estado === 'baja' || c.manual) return; // la baja ejecutada y el alta o la baja manual no vencen solas
      const a = titularDe(db, c.afiliadoId);
      const activo = !!a && a.estado === 'activo' && sigueEnGrupo(a, c.miembroId);
      if (c.estado === 'activa' && c.vencimiento < hoy) {
        const patch = { estado: 'vencida', vencidaEn: hoy };
        if (activo && !c.avisoVencidaEn) { patch.avisoVencidaEn = hoy; avisar('vencida', c); }
        ops.push({ op: 'update', col: 'credenciales', id: c.id, patch });
      } else if (c.estado === 'activa' && activo && !c.avisoPrevioEn && fechas.dias(hoy, c.vencimiento) <= cfg.avisoPrevioDias) {
        ops.push({ op: 'update', col: 'credenciales', id: c.id, patch: { avisoPrevioEn: hoy } });
        avisar('por_vencer', c);
      }
    });
    return { ops, avisos: Array.from(porTitular.values()) };
  }

  /* ---------- Renovación por validación ---------- */
  const CAMPOS_CONTACTO = ['telefono', 'email', 'domicilio', 'localidad'];
  const CAMPOS_SALUD = ['condiciones', 'medicacion', 'alergias'];
  /**
   * Renueva todas las credenciales del grupo familiar después de validar los datos.
   * datos: { contacto: {telefono, email, domicilio, localidad}, salud: { [miembroId]: {condiciones, medicacion, alergias} }, validadoPor, medio }
   * No hay renovación «automática»: exige que los datos se hayan revisado (datos.validado === true).
   */
  function opsRenovar(db, afiliadoId, datos, { hoy = fechas.hoy(), usuario = 'sistema', origen = 'panel', solicitudId = null, nuevoId } = {}) {
    const a = titularDe(db, afiliadoId);
    if (!a || !esPersona(a)) return { error: 'No se encontró el titular.' };
    if (a.estado !== 'activo') return { error: `El afiliado está ${a.estado === 'suspendido' ? 'suspendido' : 'dado de baja'}: primero hay que regularizar su situación en el padrón.` };
    if (!datos || datos.validado !== true) return { error: 'La renovación exige validar los datos de contacto y de salud del grupo familiar.' };
    const c = datos.contacto || {};
    if (!String(c.telefono || '').trim() && !String(c.email || '').trim()) return { error: 'Falta un teléfono o un email de contacto.' };
    const ops = [];
    const ahora = new Date().toISOString();
    const patchAfiliado = {};
    CAMPOS_CONTACTO.forEach((k) => { if (c[k] != null) patchAfiliado[k] = String(c[k]).trim(); });
    const salud = datos.salud || {};
    const limpiar = (s) => Object.assign(...CAMPOS_SALUD.map((k) => ({ [k]: String((s || {})[k] || '').trim().slice(0, 500) })), { actualizadoEn: hoy });
    if (salud[a.id]) patchAfiliado.salud = limpiar(salud[a.id]);
    patchAfiliado.integrantes = (a.integrantes || []).map((x, k) => { const id = idIntegrante(a, x, k); return Object.assign({}, x, { id }, salud[id] ? { salud: limpiar(salud[id]) } : {}); });
    patchAfiliado.datosValidadosEn = hoy;
    ops.push({ op: 'update', col: 'afiliados', id: a.id, patch: patchAfiliado });
    const vence = vencimientoDesde(db, hoy);
    // Las credenciales actuales se renuevan con una versión nueva (el QR anterior deja de servir)
    const emitir = opsEmitir(Object.assign({}, db, { afiliados: L(db, 'afiliados').map((x) => (x.id === a.id ? Object.assign({}, x, patchAfiliado) : x)) }), { hoy, afiliadoIds: [a.id], nuevoId, usuario }).ops;
    miembros(Object.assign({}, a, patchAfiliado)).forEach((m) => {
      const cred = credencialDe(db, a.id, m.miembroId);
      if (!cred) return;
      ops.push({
        op: 'update', col: 'credenciales', id: cred.id,
        patch: { estado: 'activa', version: (cred.version || 1) + 1, vencimiento: vence, vencidaEn: null, avisoPrevioEn: null, avisoVencidaEn: null, renovaciones: (cred.renovaciones || []).concat([{ fecha: hoy, por: usuario, origen, solicitudId, vencimientoAnterior: cred.vencimiento, medio: datos.medio || '' }]).slice(-20) }
      });
    });
    emitir.forEach((o) => { o.rec.vencimiento = vence; ops.push(o); });
    if (solicitudId) ops.push({ op: 'update', col: 'renovacionesCredencial', id: solicitudId, patch: { estado: 'aprobada', revisadoPor: usuario, revisadoEn: ahora } });
    return { ops, vencimiento: vence };
  }

  /* ---------- Mensajes de aviso ---------- */
  function mensajeAviso(tipo, { titular, credenciales, empresa = 'Tu prepaga', portal = '' }) {
    const nombre = String(titular.nombre || '').trim() || 'afiliado/a';
    const lista = credenciales.map((c) => `• ${c.nombre} (${c.numero}) · ${tipo === 'vencida' ? 'venció' : 'vence'} el ${c.vencimiento.split('-').reverse().join('/')}`).join('\n');
    const vencida = tipo === 'vencida';
    const asunto = vencida ? `Tu credencial digital venció · ${empresa}` : `Tu credencial digital vence pronto · ${empresa}`;
    const texto = vencida
      ? `Hola ${nombre}:\n\nLa credencial digital de tu grupo familiar venció:\n${lista}\n\nPara reactivarla necesitamos que valides y actualices tus datos de contacto y de salud. Podés hacerlo desde la App${portal ? ` o en ${portal}` : ''}, o comunicándote con nosotros. Mientras tanto, la credencial no sirve para validar prestaciones.\n\n${empresa}`
      : `Hola ${nombre}:\n\nTe recordamos que la credencial digital de tu grupo familiar vence pronto:\n${lista}\n\nPara renovarla, validá y actualizá tus datos desde la App${portal ? ` o en ${portal}` : ''} antes del vencimiento.\n\n${empresa}`;
    return {
      asunto, texto,
      // Plantilla de WhatsApp (debe estar aprobada en Meta con estas variables)
      whatsapp: { plantilla: vencida ? 'credencial_vencida' : 'credencial_por_vencer', parametros: [nombre, credenciales.map((c) => c.nombre.split(' ')[0]).join(', '), credenciales[0] ? credenciales[0].vencimiento.split('-').reverse().join('/') : ''] }
    };
  }

  /* ---------- QR dinámico: TOTP (RFC 6238) ---------- */
  const QR_PREFIJO = 'SGS1';
  const QR_DIGITOS = 8;
  /** Contador TOTP de 8 bytes (big-endian) para un instante. */
  function contador(paso) {
    const b = new Uint8Array(8);
    let x = paso;
    for (let i = 7; i >= 0; i--) { b[i] = x % 256; x = Math.floor(x / 256); }
    return b;
  }
  /**
   * Código TOTP. hmac(clave: Uint8Array, mensaje: Uint8Array) → Promise<Uint8Array> (HMAC-SHA-256).
   * @returns {Promise<{codigo: string, paso: number}>}
   */
  async function totp(secreto, { tiempo = Date.now(), pasoSeg = 30, digitos = QR_DIGITOS, hmac, paso } = {}) {
    const n = paso != null ? paso : Math.floor(tiempo / 1000 / pasoSeg);
    const h = await hmac(secreto, contador(n));
    const o = h[h.length - 1] & 0x0f;
    const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return { codigo: String(bin % 10 ** digitos).padStart(digitos, '0'), paso: n };
  }
  /** Verifica un código TOTP tolerando ±ventana pasos de diferencia de reloj. Devuelve el paso o null. */
  async function verificarTotp(secreto, codigo, { tiempo = Date.now(), pasoSeg = 30, digitos = QR_DIGITOS, ventana = 1, hmac, pasoIndicado = null } = {}) {
    const actual = Math.floor(tiempo / 1000 / pasoSeg);
    const candidatos = [];
    for (let d = -ventana; d <= ventana; d++) candidatos.push(actual + d);
    if (pasoIndicado != null && !candidatos.includes(Number(pasoIndicado))) return null; // el QR es de otro momento
    for (const p of pasoIndicado != null ? [Number(pasoIndicado)] : candidatos) {
      const { codigo: c } = await totp(secreto, { paso: p, digitos, hmac });
      if (igualSeguro(c, String(codigo))) return p;
    }
    return null;
  }
  /** Comparación en tiempo constante de dos textos. */
  function igualSeguro(a, b) {
    a = String(a); b = String(b);
    let r = a.length ^ b.length;
    for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return r === 0;
  }
  /** Contenido del QR. Solo letras, números y puntos: lo leen bien los lectores que «tipean» con cualquier teclado. */
  const textoQR = (numero, paso, codigo) => `${QR_PREFIJO}.${compacto(numero)}.${paso}.${codigo}`;
  function leerQR(texto) {
    const m = /^\s*SGS1[.\-;,:|]([A-Z0-9]{4,40})[.\-;,:|](\d{6,12})[.\-;,:|](\d{6,10})\s*$/i.exec(String(texto || ''));
    return m ? { numero: m[1].toUpperCase(), paso: Number(m[2]), codigo: m[3] } : null;
  }

  /* ---------- Token numérico ---------- */
  const TOKEN_DIGITOS = 6;
  const formatoToken = (t) => String(t || '').replace(/\D/g, '').replace(/^(\d{3})(\d{3})$/, '$1 $2');
  const limpiarToken = (t) => String(t || '').replace(/\D/g, '').slice(0, TOKEN_DIGITOS);
  /** Texto que se firma para guardar un token (nunca se guarda el código en claro). */
  const mensajeToken = (credencialId, codigo) => `token:${credencialId}:${limpiarToken(codigo)}`;

  /* ---------- Base32 (RFC 4648), para entregar el secreto TOTP a la App ---------- */
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  function base32(bytes) {
    let bits = 0; let valor = 0; let out = '';
    for (const b of bytes) { valor = (valor << 8) | b; bits += 8; while (bits >= 5) { out += B32[(valor >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
    return out;
  }
  function deBase32(texto) {
    const s = String(texto || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
    const out = []; let bits = 0; let valor = 0;
    for (const ch of s) { valor = (valor << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((valor >>> (bits - 8)) & 255); bits -= 8; } }
    return new Uint8Array(out);
  }

  /* ---------- SHA-256 y HMAC en JavaScript (para la demostración en el navegador) ---------- */
  const K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  const bytes = (x) => (x instanceof Uint8Array ? x : typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x));
  function sha256(datos) {
    const m = bytes(datos);
    const largo = m.length;
    const total = Math.ceil((largo + 9) / 64) * 64;
    const b = new Uint8Array(total);
    b.set(m); b[largo] = 0x80;
    const bits = largo * 8;
    for (let i = 0; i < 8; i++) b[total - 1 - i] = Math.floor(bits / 2 ** (8 * i)) & 0xff;
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const w = new Uint32Array(64);
    const rot = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = (b[o + 4 * i] << 24) | (b[o + 4 * i + 1] << 16) | (b[o + 4 * i + 2] << 8) | b[o + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, bb, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + bb) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    const out = new Uint8Array(32);
    H.forEach((x, i) => { out[4 * i] = x >>> 24; out[4 * i + 1] = (x >>> 16) & 0xff; out[4 * i + 2] = (x >>> 8) & 0xff; out[4 * i + 3] = x & 0xff; });
    return out;
  }
  function hmacSha256(clave, mensaje) {
    let k = bytes(clave);
    if (k.length > 64) k = sha256(k);
    const ki = new Uint8Array(64); const ko = new Uint8Array(64);
    for (let i = 0; i < 64; i++) { ki[i] = (k[i] || 0) ^ 0x36; ko[i] = (k[i] || 0) ^ 0x5c; }
    const m = bytes(mensaje);
    const interno = new Uint8Array(64 + m.length); interno.set(ki); interno.set(m, 64);
    const externo = new Uint8Array(96); externo.set(ko); externo.set(sha256(interno), 64);
    return sha256(externo);
  }
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

  /** Datos que ve el prestador al validar (lo mínimo para identificar a la persona; nada de salud). */
  function datosPrestador(db, cred, hoy = fechas.hoy()) {
    const a = titularDe(db, cred.afiliadoId);
    const t = a ? tarjetas(db, a, hoy).find((x) => x.miembroId === cred.miembroId) : null;
    const m = a ? miembros(a).find((x) => x.miembroId === cred.miembroId) : null;
    const dni = String((m && m.dni) || '').replace(/\D/g, '');
    return {
      nombre: t ? t.nombre : '', numero: cred.numero, plan: t ? t.plan : '', parentesco: t ? t.parentesco : '',
      vencimiento: cred.vencimiento, estado: estadoEfectivo(db, cred, hoy),
      cobertura: coberturaDe(db, cred, hoy),
      dni: dni ? `${'•'.repeat(Math.max(0, dni.length - 3))}${dni.slice(-3)}` : ''
    };
  }

  /** Etiqueta de cobertura para un rechazo del validador: solo si la credencial no habilita (sin datos personales). */
  function coberturaBloqueada(db, cred, hoy = fechas.hoy()) {
    const c = coberturaDe(db, cred, hoy);
    return c && !c.habilitado ? { clave: c.clave, texto: c.texto, tono: c.tono, habilitado: false } : null;
  }

  /* ---------- Alertas para el inicio y la agenda ---------- */
  function resumen(db, hoy = fechas.hoy()) {
    const p = padron(db, hoy);
    const todas = p.flatMap((x) => x.tarjetas);
    return {
      titulares: p.length,
      activas: todas.filter((t) => t.estado === 'activa').length,
      porVencer: todas.filter((t) => t.estado === 'por_vencer').length,
      vencidas: todas.filter((t) => t.estado === 'vencida').length,
      provisorias: todas.filter((t) => t.estado === 'provisoria').length,
      suspendidasDoc: todas.filter((t) => t.estado === 'suspendida_doc').length,
      bajasManuales: todas.filter((t) => t.estado === 'baja_manual').length,
      sinEmitir: p.reduce((s, x) => s + x.sinEmitir, 0),
      renovacionesPendientes: L(db, 'renovacionesCredencial').filter((r) => r.estado === 'pendiente').length
    };
  }

  /** Alertas para el inicio: renovaciones por revisar, vencidas y por vencer, sin emitir. */
  function alertas(db, hoy = fechas.hoy()) {
    const r = resumen(db, hoy);
    const out = [];
    if (r.renovacionesPendientes) out.push({ nivel: 'alta', modulo: 'comercial', ruta: 'credenciales-renovaciones', texto: `${r.renovacionesPendientes} ${r.renovacionesPendientes === 1 ? 'pedido de renovación de credencial espera' : 'pedidos de renovación de credenciales esperan'} la validación de datos.` });
    if (r.vencidas) out.push({ nivel: 'alta', modulo: 'comercial', ruta: 'credenciales', texto: `${r.vencidas} ${r.vencidas === 1 ? 'credencial digital vencida' : 'credenciales digitales vencidas'}: se reactivan cuando el afiliado valida sus datos.` });
    if (r.porVencer) out.push({ nivel: 'media', modulo: 'comercial', ruta: 'credenciales', texto: `${r.porVencer} ${r.porVencer === 1 ? 'credencial vence' : 'credenciales vencen'} en los próximos ${config(db).avisoPrevioDias} días.` });
    if (r.sinEmitir) out.push({ nivel: 'media', modulo: 'comercial', ruta: 'credenciales', texto: `${r.sinEmitir} ${r.sinEmitir === 1 ? 'afiliado activo no tiene' : 'afiliados activos no tienen'} credencial digital emitida.` });
    return out;
  }

  return {
    alertas,
    CONFIG_BASE, config, ESTADOS, valida, etiqueta,
    esPersona, miembros, idIntegrante, titularDe, plan, credencialesDe, credencialDe, porNumero, compacto, numeroCredencial,
    estadoEfectivo, tarjetas, padron, opsEmitir, opsEmitirMiembros, gestionadaPorAlta, vencimientoDesde, revisar, opsRenovar, CAMPOS_CONTACTO, CAMPOS_SALUD, mensajeAviso,
    NO_HABILITA, motivoNoValida, esProvisoria, diasProvisoria, habilitacionManual, coberturaDe, coberturaBloqueada, sigueEnGrupo,
    QR_PREFIJO, QR_DIGITOS, totp, verificarTotp, igualSeguro, textoQR, leerQR,
    TOKEN_DIGITOS, formatoToken, limpiarToken, mensajeToken, base32, deBase32, datosPrestador, resumen,
    sha256, hmacSha256, hex
  };
});
