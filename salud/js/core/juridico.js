/* ==========================================================================
   Sistema de Gestión en Salud · Legales: expedientes y buzón (núcleo)
   ---------------------------------------------------------------------------
   · Expedientes: amparos de salud, medidas cautelares, juicios laborales,
     penales y civiles (mala praxis), reclamos ante la Superintendencia,
     defensa del consumidor, mediaciones e intimaciones.
   · Partes vinculadas: afiliado (y el integrante del grupo), empleado
     (legajo de RR. HH.), prestador (módulo de convenios) o terceros.
   · Buzón de notificaciones: emails, cartas documento, cédulas y oficios.
     Detecta en el texto el tipo, el afiliado (DNI o N.º), el prestador (CUIT
     o nombre) y el empleado, y lo deriva al equipo de Legales.
   · Estado legal del afiliado: «alerta» (hay un caso abierto) o «bloqueo»
     (medida cautelar vigente: no se puede suspender, dar de baja ni cambiar
     de plan). Lo usan el legajo, la App, el asistente telefónico y el
     servidor (que rechaza esas operaciones).
   Sirve en el navegador (SALUD.juridico) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.juridico = factory(root.SALUD.calculos);
  }
})(typeof self !== 'undefined' ? self : this, function (calc) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const digitos = (s) => String(s || '').replace(/\D/g, '');

  /* ---------- Catálogos ---------- */
  const TIPOS = {
    amparo: { nombre: 'Amparo de salud', bloquea: true, prioridad: 'alta', partes: ['afiliado', 'prestador'] },
    cautelar: { nombre: 'Medida cautelar', bloquea: true, prioridad: 'alta', partes: ['afiliado', 'prestador'] },
    laboral: { nombre: 'Juicio laboral', bloquea: false, prioridad: 'alta', partes: ['personal'] },
    penal: { nombre: 'Causa penal', bloquea: false, prioridad: 'alta', partes: ['afiliado', 'prestador', 'personal'] },
    civil: { nombre: 'Juicio civil · mala praxis', bloquea: false, prioridad: 'media', partes: ['afiliado', 'prestador'] },
    sss: { nombre: 'Reclamo ante la Superintendencia de Servicios de Salud', bloquea: false, prioridad: 'alta', partes: ['afiliado'] },
    consumidor: { nombre: 'Defensa del consumidor', bloquea: false, prioridad: 'media', partes: ['afiliado'] },
    mediacion: { nombre: 'Mediación prejudicial', bloquea: false, prioridad: 'media', partes: ['afiliado', 'prestador', 'personal'] },
    intimacion: { nombre: 'Intimación (carta documento)', bloquea: false, prioridad: 'media', partes: ['afiliado', 'prestador', 'personal'] },
    otro: { nombre: 'Otro', bloquea: false, prioridad: 'baja', partes: ['afiliado', 'prestador', 'personal'] }
  };
  const ESTADOS = ['Iniciado', 'En trámite', 'Con medida cautelar', 'Con sentencia', 'Apelado', 'Cerrado'];
  const ORIGENES = { email: 'Email', carta_documento: 'Carta documento', cedula: 'Cédula judicial', oficio: 'Oficio', mesa_entradas: 'Mesa de entradas', telefono: 'Asistente telefónico', app: 'App del afiliado' };
  const ESTADOS_NOTIF = { nueva: 'Nueva', en_curso: 'En curso', vinculada: 'Vinculada a un expediente', archivada: 'Archivada' };
  const PREVISION = ['Probable', 'Posible', 'Remota'];

  /* ---------- Detección en el texto de una notificación ---------- */
  const REGLAS = [
    ['cautelar', /medida cautelar|cautelar(?:mente)?|innovativa/],
    ['amparo', /\bamparo\b|accion de amparo|ley 16\.?986/],
    ['laboral', /despido|indemnizaci|ley de contrato de trabajo|\blct\b|juzgado nacional de primera instancia del trabajo|fuero laboral|diferencias salariales/],
    ['penal', /\bpenal\b|denuncia penal|querella|fiscalia|juzgado (?:nacional )?en lo criminal|estafa|falsificaci/],
    ['civil', /mala praxis|danos y perjuicios|responsabilidad medica/],
    ['sss', /superintendencia de servicios de salud|\bsssalud\b|\bsss\b/],
    ['consumidor', /defensa del consumidor|ley 24\.?240|\bcopreci\b/],
    ['mediacion', /mediacion|audiencia de mediacion|mediador/],
    ['intimacion', /carta documento|intimo|intimamos|\bintim/]
  ];
  /** Tipo probable según las palabras del texto (la primera regla que coincide). */
  function tipoDetectado(texto) {
    const t = sinTildes(texto);
    const r = REGLAS.find(([, re]) => re.test(t));
    return r ? r[0] : 'otro';
  }
  /** Busca DNI (7-8 dígitos), N.º de afiliado (AF-…), CUIT y nombres conocidos en el texto. */
  function partesDetectadas(db, texto) {
    const t = String(texto || '');
    const tn = sinTildes(t);
    const out = { afiliadoId: null, miembroId: null, prestadorId: null, personalId: null, coincidencias: [] };
    const dnis = new Set((t.match(/\b\d{1,2}\.?\d{3}\.?\d{3}\b/g) || []).map(digitos).filter((d) => d.length >= 7 && d.length <= 8));
    const cuits = new Set((t.match(/\b\d{2}-?\d{8}-?\d\b/g) || []).map(digitos));
    const nros = new Set((t.match(/\bAF-?\s?\d{4,8}\b/gi) || []).map((x) => `AF-${digitos(x).padStart(6, '0')}`));
    // Afiliado: por N.º, por DNI del titular o de un integrante del grupo
    for (const a of L(db, 'afiliados')) {
      if (nros.has(a.numero)) { Object.assign(out, { afiliadoId: a.id, miembroId: a.id }); out.coincidencias.push({ por: 'numero', valor: a.numero }); break; }
      if (a.dni && dnis.has(digitos(a.dni))) { Object.assign(out, { afiliadoId: a.id, miembroId: a.id }); out.coincidencias.push({ por: 'dni', valor: a.dni }); break; }
      const k = (a.integrantes || []).findIndex((x) => x.dni && dnis.has(digitos(x.dni)));
      if (k >= 0) { Object.assign(out, { afiliadoId: a.id, miembroId: a.integrantes[k].id || `${a.id}-m${k}` }); out.coincidencias.push({ por: 'dni', valor: a.integrantes[k].dni }); break; }
    }
    if (!out.afiliadoId) {
      // Por nombre completo del titular (solo si hay una única coincidencia)
      const porNombre = L(db, 'afiliados').filter((a) => a.nombre && a.apellido && a.nombre !== 'Convenio' && (tn.includes(sinTildes(`${a.nombre} ${a.apellido}`)) || tn.includes(sinTildes(`${a.apellido}, ${a.nombre}`))));
      if (porNombre.length === 1) { Object.assign(out, { afiliadoId: porNombre[0].id, miembroId: porNombre[0].id }); out.coincidencias.push({ por: 'nombre', valor: `${porNombre[0].apellido}, ${porNombre[0].nombre}` }); }
    }
    // Prestador: por CUIT o por nombre
    const p = L(db, 'prestadores').find((x) => (x.cuit && cuits.has(digitos(x.cuit))) || [x.nombreFantasia, x.razonSocial].filter(Boolean).some((n) => n.length > 6 && tn.includes(sinTildes(n).replace(/\s*\(demo\)/, ''))));
    if (p) { out.prestadorId = p.id; out.coincidencias.push({ por: 'prestador', valor: p.nombreFantasia || p.razonSocial }); }
    // Empleado: por DNI o CUIL o por nombre completo
    const e = L(db, 'personal').find((x) => (x.dni && dnis.has(digitos(x.dni))) || (x.cuil && cuits.has(digitos(x.cuil))) || (x.nombre && x.apellido && (tn.includes(sinTildes(`${x.nombre} ${x.apellido}`)) || tn.includes(sinTildes(`${x.apellido}, ${x.nombre}`)))));
    if (e) { out.personalId = e.id; out.coincidencias.push({ por: 'empleado', valor: `${e.apellido}, ${e.nombre}` }); }
    return out;
  }
  /** Plazo que menciona el texto («dentro del plazo de 5 días»). */
  function plazoDetectado(texto, desde) {
    const m = sinTildes(texto).match(/(?:plazo de|dentro de(?:l plazo de)?|en el termino de)\s+(\w+)\s*(?:\(\d+\)\s*)?(dias|horas)/);
    if (!m) return null;
    const NUM = { un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, diez: 10, quince: 15, veinte: 20, treinta: 30, cuarenta: 40 };
    const n = Number(m[1]) || NUM[m[1]] || null;
    if (!n) return null;
    return fechas.sumarDias(desde, m[2] === 'horas' ? Math.max(1, Math.ceil(n / 24)) : n);
  }

  /**
   * Notificación nueva del buzón (email, carta documento, cédula, oficio…), con todo lo detectado.
   * Si involucra a un afiliado, queda marcada para Legales y el afiliado pasa a «alerta».
   */
  function nuevaNotificacion(db, entrada, { nuevoId, ahora = new Date().toISOString() } = {}) {
    const texto = `${entrada.asunto || ''}\n${entrada.texto || ''}`;
    const tipo = entrada.tipo && TIPOS[entrada.tipo] ? entrada.tipo : tipoDetectado(texto);
    const partes = partesDetectadas(db, texto);
    ['afiliadoId', 'prestadorId', 'personalId'].forEach((k) => { if (entrada[k]) partes[k] = entrada[k]; });
    if (entrada.afiliadoId && !entrada.miembroId) partes.miembroId = entrada.afiliadoId;
    return {
      id: nuevoId('ntl'),
      origen: ORIGENES[entrada.origen] ? entrada.origen : 'email',
      recibidaEn: entrada.recibidaEn || ahora,
      remitente: String(entrada.remitente || '').slice(0, 200),
      asunto: String(entrada.asunto || '').slice(0, 300),
      texto: String(entrada.texto || '').slice(0, 20000),
      numero: String(entrada.numero || '').slice(0, 60),
      tipo,
      afiliadoId: partes.afiliadoId, miembroId: partes.miembroId, prestadorId: partes.prestadorId, personalId: partes.personalId,
      coincidencias: partes.coincidencias,
      prioridad: (TIPOS[tipo] || TIPOS.otro).prioridad,
      plazoRespuesta: entrada.plazoRespuesta || plazoDetectado(texto, fechas.hoy(new Date(ahora))),
      estado: 'nueva',
      area: 'Legales',
      asignadoA: null,
      expedienteId: null,
      adjuntos: entrada.adjuntos || [],
      historial: [{ evento: 'recibida', en: ahora, por: entrada.cargadoPor || 'sistema', detalle: ORIGENES[entrada.origen] || 'Email' }]
    };
  }

  /* ---------- Estado legal del afiliado (alerta o bloqueo) ---------- */
  const medidaVigente = (e, hoy) => e.medida && e.medida.tipo === 'bloqueo' && (!e.medida.desde || e.medida.desde <= hoy) && (!e.medida.hasta || e.medida.hasta >= hoy);
  /**
   * @returns {{nivel: 'ninguno'|'alerta'|'bloqueo', motivo: string, expedientes: object[], notificaciones: object[]}}
   */
  function estadoAfiliado(db, afiliadoId, hoy = fechas.hoy()) {
    const exps = L(db, 'expedientes').filter((e) => e.partes && e.partes.afiliadoId === afiliadoId && e.estado !== 'Cerrado');
    const nots = L(db, 'notificacionesLegales').filter((n) => n.afiliadoId === afiliadoId && ['nueva', 'en_curso'].includes(n.estado));
    const bloqueo = exps.find((e) => medidaVigente(e, hoy));
    if (bloqueo) return { nivel: 'bloqueo', motivo: `${(TIPOS[bloqueo.tipo] || TIPOS.otro).nombre}${bloqueo.numero ? ` · Expte. ${bloqueo.numero}` : ''}: ${bloqueo.medida.detalle || 'medida cautelar vigente'}`, expedientes: exps, notificaciones: nots };
    if (exps.length || nots.length) {
      const e = exps[0];
      return { nivel: 'alerta', motivo: e ? `${(TIPOS[e.tipo] || TIPOS.otro).nombre} en curso${e.numero ? ` · Expte. ${e.numero}` : ''}` : `${nots.length} ${nots.length === 1 ? 'notificación legal sin resolver' : 'notificaciones legales sin resolver'}`, expedientes: exps, notificaciones: nots };
    }
    return { nivel: 'ninguno', motivo: '', expedientes: [], notificaciones: [] };
  }
  /** Motivo sin detalles del caso, para las áreas que no son Legales, la App y el asistente telefónico. */
  const motivoPublico = (e) => (e.nivel === 'bloqueo' ? 'Medida cautelar judicial vigente' : e.nivel === 'alerta' ? 'Caso en curso en el área de Legales' : '');
  /** ¿Se puede aplicar este cambio al afiliado? Con medida cautelar no se suspende, no se da de baja ni se cambia de plan. */
  function cambioBloqueado(db, afiliado, patch, hoy = fechas.hoy()) {
    if (!afiliado || !patch) return null;
    const e = estadoAfiliado(db, afiliado.id, hoy);
    if (e.nivel !== 'bloqueo') return null;
    if (patch.estado && patch.estado !== afiliado.estado && ['suspendido', 'baja'].includes(patch.estado)) return `Medida cautelar vigente (${e.motivo}): no se puede ${patch.estado === 'baja' ? 'dar de baja' : 'suspender'} al afiliado. Consultá con Legales.`;
    if (patch.planId && patch.planId !== afiliado.planId) return `Medida cautelar vigente (${e.motivo}): no se puede cambiar el plan del afiliado. Consultá con Legales.`;
    return null;
  }

  /* ---------- Plazos y alertas ---------- */
  function plazos(db, hoy = fechas.hoy()) {
    const out = [];
    L(db, 'expedientes').filter((e) => e.estado !== 'Cerrado').forEach((e) => (e.plazos || []).filter((p) => !p.cumplido).forEach((p) => out.push({ expediente: e, plazo: p, dias: fechas.dias(hoy, p.fecha) })));
    L(db, 'notificacionesLegales').filter((n) => ['nueva', 'en_curso'].includes(n.estado) && n.plazoRespuesta).forEach((n) => out.push({ notificacion: n, plazo: { fecha: n.plazoRespuesta, descripcion: `Responder: ${n.asunto || ORIGENES[n.origen]}` }, dias: fechas.dias(hoy, n.plazoRespuesta) }));
    return out.sort((a, b) => a.dias - b.dias);
  }
  function alertas(db, hoy = fechas.hoy()) {
    const out = [];
    const nuevas = L(db, 'notificacionesLegales').filter((n) => n.estado === 'nueva');
    if (nuevas.length) out.push({ nivel: nuevas.some((n) => n.prioridad === 'alta') ? 'alta' : 'media', modulo: 'legal', ruta: 'expedientes-buzon', texto: `${nuevas.length} ${nuevas.length === 1 ? 'notificación legal nueva' : 'notificaciones legales nuevas'} en el buzón${nuevas.some((n) => n.afiliadoId) ? ', con afiliados involucrados' : ''}.` });
    plazos(db, hoy).filter((x) => x.dias <= 5).forEach((x) => out.push({ nivel: x.dias <= 2 ? 'alta' : 'media', modulo: 'legal', ruta: x.expediente ? `expedientes-${x.expediente.id}` : 'expedientes-buzon', texto: `${x.dias < 0 ? 'Vencido' : x.dias === 0 ? 'Vence hoy' : `Vence en ${x.dias} ${x.dias === 1 ? 'día' : 'días'}`}: ${x.plazo.descripcion}${x.expediente ? ` (${x.expediente.caratula || TIPOS[x.expediente.tipo].nombre})` : ''}.` }));
    return out;
  }
  function resumen(db, hoy = fechas.hoy()) {
    const ex = L(db, 'expedientes');
    const abiertos = ex.filter((e) => e.estado !== 'Cerrado');
    return {
      abiertos: abiertos.length,
      amparos: abiertos.filter((e) => e.tipo === 'amparo' || e.tipo === 'cautelar').length,
      conBloqueo: abiertos.filter((e) => medidaVigente(e, hoy)).length,
      laborales: abiertos.filter((e) => e.tipo === 'laboral').length,
      nuevas: L(db, 'notificacionesLegales').filter((n) => n.estado === 'nueva').length,
      plazos7: plazos(db, hoy).filter((x) => x.dias <= 7).length,
      contingencia: abiertos.filter((e) => e.prevision === 'Probable').reduce((s, e) => s + (Number(e.montoReclamado) || 0), 0)
    };
  }

  /** Expediente nuevo a partir de una notificación (tipo, partes y plazo ya detectados). */
  function expedienteDesde(n, { nuevoId, usuario = '', hoy = fechas.hoy() } = {}) {
    const t = TIPOS[n.tipo] || TIPOS.otro;
    return {
      // El N.º de la carta documento o de la cédula no es el del expediente: queda en la actuación
      // El inicio es el día local en que llegó la notificación (recortar el instante UTC daba el día siguiente entre las 21 y las 24 h)
      id: nuevoId('exp'), tipo: n.tipo, caratula: `${t.nombre} · ${n.remitente || n.asunto || ORIGENES[n.origen] || ''}`.replace(/ · $/, ''), numero: '', fuero: '', juzgado: '', estado: 'Iniciado', fechaInicio: fechas.dia(n.recibidaEn) || hoy,
      partes: { afiliadoId: n.afiliadoId || null, miembroId: n.miembroId || null, prestadorId: n.prestadorId || null, personalId: n.personalId || null, contraparte: n.remitente || '' },
      objeto: '', medida: { tipo: t.bloquea ? 'bloqueo' : 'alerta', desde: hoy, hasta: '', detalle: t.bloquea ? 'Mantener la cobertura sin cambios hasta nueva orden.' : '' },
      responsable: usuario, montoReclamado: 0, prevision: 'Posible',
      plazos: n.plazoRespuesta ? [{ id: nuevoId('plz'), fecha: n.plazoRespuesta, descripcion: 'Contestar la notificación', cumplido: false }] : [],
      actuaciones: [{ fecha: hoy, tipo: 'Inicio', detalle: `Se abre a partir de ${ORIGENES[n.origen] || 'una notificación'}${n.numero ? ` ${n.numero}` : ''}: ${n.asunto || ''}`.trim(), por: usuario }],
      notificacionIds: [n.id], creadoEn: new Date().toISOString()
    };
  }

  return { TIPOS, ESTADOS, ORIGENES, ESTADOS_NOTIF, PREVISION, tipoDetectado, partesDetectadas, plazoDetectado, nuevaNotificacion, estadoAfiliado, motivoPublico, cambioBloqueado, medidaVigente, plazos, alertas, resumen, expedienteDesde };
});
