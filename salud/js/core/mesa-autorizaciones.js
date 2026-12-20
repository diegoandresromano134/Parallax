/* ==========================================================================
   Sistema de Gestión en Salud · Mesa de entradas de Autorizaciones (núcleo)
   ---------------------------------------------------------------------------
   Reglas que comparten el servidor (server/atencion.js) y la demostración:
   · Canal de ingreso de cada pedido: App del afiliado, Mail (la casilla de
     autorizaciones de Care Salud, Celius o MyC) o Web (el portal oficial).
   · Toma exclusiva: trabajan dos auditoras por empresa. Quien toma un pedido
     lo deja a su nombre («En atención por …»); la compañera ve el candado y
     no puede tomarlo, autorizarlo, observarlo ni rechazarlo. Lo libera quien
     lo tomó, o lo reasigna Dirección. Sin tomarlo, no se resuelve.
   · Resolución trazable: autorizar (bono con vigencia de 30 días, enviado al
     afiliado por su canal), observar (qué falta, exactamente), pasar a
     auditoría médica (con nota) o rechazar (motivo concreto). Cada paso deja
     en el historial nombre y apellido, hora de la toma, hora de la
     resolución, decisión y motivo. El historial solo crece: no se borra ni
     se reescribe.
   · Topes anuales del PMO (kinesiología, fonoaudiología, psicoterapia) con
     lo que la persona ya usó en el año.
   · La Auditoría IA queda desactivada por defecto
     (config.autorizaciones.auditoriaIA): los pedidos los toman y los
     resuelven las auditoras.
   Sirve en el navegador (SALUD.mesaAut) y en Node (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./credenciales.js'), require('./credenciales-alta.js'), require('./prestacional.js'), require('./ordenes.js'), require('./ventas.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.mesaAut = factory(root.SALUD.calculos, root.SALUD.credenciales, root.SALUD.credAlta, root.SALUD.prestacional, root.SALUD.ordenes, root.SALUD.ventas);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, C, CA, P, O, V) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const txt = (v, max = 500) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const fechaTxt = (d) => (d ? String(d).split('-').reverse().join('/') : '');
  const miles = (d) => dig(d).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  /* ---------- Configuración ---------- */
  /** Vigencia del bono o código de autorización, desde el día en que se emite. */
  const VIGENCIA_BONO_DIAS = 30;
  /** La Auditoría IA (lectura automática de la orden y semáforo) está desactivada salvo que Dirección la active. */
  const iaActiva = (db) => !!(db && db.config && db.config.autorizaciones && db.config.autorizaciones.auditoriaIA === true);

  /* ---------- Canal de ingreso ---------- */
  const CANALES = {
    app: { id: 'app', nombre: 'App', largo: 'App del afiliado' },
    mail: { id: 'mail', nombre: 'Mail', largo: 'Casilla de autorizaciones' },
    web: { id: 'web', nombre: 'Web', largo: 'Portal web' }
  };
  /**
   * Canal de un pedido. Los anteriores a la Mesa (sin «ingreso») se ubican por su origen: el portal web es Web, lo que
   * mandó un prestador entra por la casilla (Mail) y el resto (App, mostrador y asistente telefónico, que cargan el
   * pedido en nombre del afiliado) por la App.
   */
  function canalDe(aut) {
    const c = aut && aut.ingreso && aut.ingreso.canal;
    if (CANALES[c]) return c;
    const o = aut && aut.origen;
    if (o === 'web') return 'web';
    if (o === 'mail' || o === 'prestador') return 'mail';
    return 'app';
  }
  /** Cómo le llega la respuesta al afiliado: por el mismo canal por el que pidió. */
  function envioPorCanal(aut, ahora) {
    const canal = canalDe(aut);
    const ing = (aut && aut.ingreso) || {};
    const destino = canal === 'mail' ? (ing.remitente ? `Respuesta por mail a ${ing.remitente}` : 'Respuesta por mail al remitente')
      : canal === 'web' ? `Aviso en el portal web${ing.email ? ` y por mail a ${ing.email}` : ''}`
        : 'Notificación en la App del afiliado';
    return { canal, destino, en: ahora };
  }

  /* ---------- Bandeja, tarjetas y filtros ---------- */
  const ABIERTAS = ['pendiente', 'en_auditoria', 'observada'];
  const derivadaInt = (x) => !!x && x.area === 'Internaciones';
  /** Las cuatro tarjetas de arriba: cada una filtra la tabla. */
  const TARJETAS = [
    { id: 'pendiente', label: 'Recibidas a autorizar', hint: 'En espera de toma / autorización', ic: 'inbox' },
    { id: 'en_auditoria', label: 'En auditoría', hint: 'En revisión (auditora o auditoría médica)', ic: 'stethoscope' },
    { id: 'observada', label: 'Observadas', hint: 'Esperando documentación', ic: 'alert' },
    { id: 'urgentes', label: 'Urgentes abiertas', hint: 'Se resuelven en el día', ic: 'siren' }
  ];
  /** Opciones del desplegable de la bandeja (las cuatro de las tarjetas están acá también). */
  const FILTROS = [
    ['abiertas', 'Abiertas'], ['pendiente', 'Recibidas a autorizar'], ['en_auditoria', 'En auditoría'], ['observada', 'Observadas'], ['urgentes', 'Urgentes abiertas'],
    ['aprobada', 'Autorizadas'], ['rechazada', 'Rechazadas'], ['derivadas', 'Derivadas a Internaciones'], ['todas', 'Todas']
  ];
  /** ¿El pedido entra en el filtro? Lo derivado a Internaciones sale de las bandejas del ambulatorio (queda en «Derivadas»). */
  function pasaFiltro(x, f) {
    if (f === 'derivadas') return derivadaInt(x);
    if (f === 'todas') return true;
    if (derivadaInt(x)) return false;
    if (f === 'abiertas' || !f) return ABIERTAS.includes(x.estado);
    if (f === 'urgentes') return !!x.urgente && ABIERTAS.includes(x.estado);
    return x.estado === f;
  }
  /** Lo que cuenta cada tarjeta. */
  function contadores(lista) {
    const amb = (lista || []).filter((x) => !derivadaInt(x));
    const n = (e) => amb.filter((x) => x.estado === e).length;
    return { pendiente: n('pendiente'), en_auditoria: n('en_auditoria'), observada: n('observada'), urgentes: amb.filter((x) => x.urgente && ABIERTAS.includes(x.estado)).length };
  }

  /* ---------- Toma exclusiva ---------- */
  /** Quién lo tiene tomado, o null. */
  const tomaDe = (aut) => (aut && aut.toma && aut.toma.porId ? aut.toma : null);
  /** Persona que opera: { id, nombre }. */
  const persona = (u) => ({ id: String((u && (u.id || u.usuario)) || ''), nombre: txt(u && (u.nombre || u.usuario), 120) });
  /** Agrega un paso al historial (sin tocar los anteriores) y deja afuera los datos vacíos. */
  function agregar(aut, paso) {
    const limpio = {};
    Object.keys(paso).forEach((k) => { if (paso[k] !== '' && paso[k] != null) limpio[k] = paso[k]; });
    return (Array.isArray(aut.historial) ? aut.historial : []).concat([limpio]);
  }
  /** El pedido se puede operar desde la Mesa (abierto y no derivado a Internaciones). */
  function errorOperar(aut) {
    if (!aut) return 'No se encontró el pedido.';
    if (derivadaInt(aut)) return 'El pedido ya lo sigue Internaciones y cirugías.';
    if (!ABIERTAS.includes(aut.estado)) return 'El pedido ya está resuelto.';
    return '';
  }
  function errorTomar(aut, yo) {
    const e = errorOperar(aut);
    if (e) return e;
    const t = tomaDe(aut);
    if (t && t.porId === yo.id) return 'Ya tenés tomado este pedido.';
    if (t) return `Lo tomó ${t.por} a las ${fechas.hora(t.en)}: queda bloqueado para esa auditora hasta que lo libere o Dirección lo reasigne.`;
    return '';
  }
  /** Tomar el pedido: queda a nombre de quien lo toma, con la hora. */
  function tomar(aut, yo, { ahora = new Date().toISOString() } = {}) {
    const e = errorTomar(aut, yo);
    if (e) return { error: e };
    return { patch: { toma: { porId: yo.id, por: yo.nombre, en: ahora }, historial: agregar(aut, { estado: aut.estado, en: ahora, por: yo.nombre, porId: yo.id, accion: 'toma', nota: `En atención por ${yo.nombre}.` }) } };
  }
  /** Liberar: solo quien lo tomó (Dirección lo reasigna). */
  function liberar(aut, yo, { ahora = new Date().toISOString(), motivo = '' } = {}) {
    const e = errorOperar(aut);
    if (e) return { error: e };
    const t = tomaDe(aut);
    if (!t) return { error: 'El pedido no está tomado.' };
    if (t.porId !== yo.id) return { error: `Solo ${t.por} puede liberarlo (o Dirección, reasignándolo).` };
    return { patch: { toma: null, historial: agregar(aut, { estado: aut.estado, en: ahora, por: yo.nombre, porId: yo.id, accion: 'libera', tomadaEn: t.en, motivo: txt(motivo, 300), nota: 'Vuelve a la bandeja sin tomar.' }) } };
  }
  /**
   * Reasignar (solo Dirección: lo controla quien llama). destino { id, nombre } deja el pedido a nombre de esa auditora;
   * destino null lo libera.
   */
  function reasignar(aut, yo, destino, { ahora = new Date().toISOString(), motivo = '' } = {}) {
    const e = errorOperar(aut);
    if (e) return { error: e };
    const t = tomaDe(aut);
    if (!destino && !t) return { error: 'El pedido no está tomado.' };
    if (destino && (!destino.id || !destino.nombre)) return { error: 'Elegí a quién se le asigna.' };
    if (destino && t && t.porId === destino.id) return { error: `Ya lo tiene ${destino.nombre}.` };
    const nota = destino ? `Dirección lo reasignó a ${destino.nombre}${t ? ` (lo tenía ${t.por})` : ''}.` : `Dirección lo liberó (lo tenía ${t.por}).`;
    return {
      patch: {
        toma: destino ? { porId: String(destino.id), por: txt(destino.nombre, 120), en: ahora, asignadoPor: yo.nombre } : null,
        historial: agregar(aut, { estado: aut.estado, en: ahora, por: yo.nombre, porId: yo.id, accion: 'reasigna', tomadaEn: t ? t.en : '', motivo: txt(motivo, 300), nota })
      }
    };
  }

  /* ---------- Resolución ---------- */
  const DECISIONES = {
    autorizar: { estado: 'aprobada', nombre: 'Autorizada', final: true },
    observar: { estado: 'observada', nombre: 'Observada: pide documentación', final: false },
    auditoria_medica: { estado: 'en_auditoria', nombre: 'Derivada a Auditoría Médica', final: false },
    rechazar: { estado: 'rechazada', nombre: 'Rechazada', final: true }
  };
  /** Lo que más falta en un pedido (se tilda; también se puede escribir). */
  const FALTANTES = [
    'Orden sin firma del médico', 'Orden sin sello o matrícula', 'Falta diagnóstico', 'Falta estudio previo', 'Falta resumen de historia clínica',
    'Orden vencida (más de 30 días)', 'Foto ilegible: hace falta una nueva', 'Falta la cantidad de sesiones'
  ];
  const MOTIVOS_RECHAZO = [
    'Práctica no cubierta por el PMO ni por el plan', 'Supera el tope anual de sesiones', 'Orden vencida', 'Los datos no corresponden al afiliado',
    'Sin cobertura a la fecha (credencial suspendida o de baja)', 'Pedido duplicado', 'Otro'
  ];
  /** Código de cada empresa en el bono. */
  const PREFIJO_BONO = { care: 'CS', celius: 'CE', myc: 'MY' };
  const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  /** Bono o código de autorización: empresa, día y cinco caracteres al azar (sin repetir los que ya existen). */
  function bonoNuevo(db, empresa, hoy, azar = Math.random) {
    const usados = new Set(L(db, 'autorizaciones').map((x) => x.bono && x.bono.codigo).filter(Boolean));
    for (let i = 0; i < 20; i++) {
      let s = '';
      for (let k = 0; k < 5; k++) s += ALFABETO[Math.floor(azar() * ALFABETO.length) % ALFABETO.length];
      const codigo = `${PREFIJO_BONO[empresa] || 'CS'}-${String(hoy).replace(/-/g, '')}-${s}`;
      if (!usados.has(codigo)) return codigo;
    }
    throw new Error('No se pudo generar el código del bono.');
  }

  /**
   * Resuelve el pedido. Solo quien lo tomó. Devuelve { patch } o { error }.
   * decision: autorizar | observar | auditoria_medica | rechazar
   * d: autorizar { nota, vistoBueno } · observar { faltantes[], detalle } · auditoria_medica { nota } · rechazar { motivo, detalle }
   * ctx: { yo, ahora, hoy, bloqueo (texto si la credencial está bloqueada), requiere (frase si es internación o cirugía),
   *        consumo (de consumo()), bono() → código nuevo }
   */
  function resolver(aut, decision, d0, ctx) {
    const d = d0 || {};
    const { yo } = ctx;
    const ahora = ctx.ahora || new Date().toISOString();
    const hoy = ctx.hoy || fechas.hoy();
    const def = DECISIONES[decision];
    if (!def) return { error: 'Decisión desconocida.' };
    const e = errorOperar(aut);
    if (e) return { error: e };
    const t = tomaDe(aut);
    if (!t) return { error: 'Tomá el pedido antes de resolverlo: así tu compañera sabe que lo estás atendiendo.' };
    if (t.porId !== yo.id) return { error: `Lo tiene tomado ${t.por}: solo esa auditora puede resolverlo.` };
    const paso = { en: ahora, por: yo.nombre, porId: yo.id, tomadaEn: t.en, decision };

    if (decision === 'autorizar') {
      if (ctx.bloqueo) return { error: `No se puede autorizar: ${ctx.bloqueo}.` };
      if (ctx.requiere) return { error: `Requiere internación o cirugía («${ctx.requiere}»): derivalo a Internaciones y Cirugías.` };
      const nota = txt(d.nota, 500);
      const c = ctx.consumo;
      if (c && c.excede && nota.length < 10) return { error: `${c.texto}: con este pedido supera el tope anual. Explicá la excepción (al menos 10 caracteres).` };
      const vence = fechas.sumarDias(hoy, VIGENCIA_BONO_DIAS);
      const codigo = ctx.bono();
      const envio = envioPorCanal(aut, ahora);
      const vistoBueno = txt(d.vistoBueno, 120);
      const resolucion = { decision, nombre: def.nombre, por: yo.nombre, porId: yo.id, tomadaEn: t.en, resueltaEn: ahora, motivo: nota, bono: codigo, vence, envio, vistoBueno };
      return {
        patch: {
          estado: 'aprobada', resueltaEn: ahora, resolvio: 'humano', vence, observacion: '', pedidos: [],
          bono: { codigo, vence, emitidoEn: ahora, vigenciaDias: VIGENCIA_BONO_DIAS }, resolucion, aviso: envio, toma: null,
          historial: agregar(aut, Object.assign({ estado: 'aprobada', accion: 'resuelve', motivo: nota, nota: `Bono ${codigo} vigente hasta el ${fechaTxt(vence)}. ${envio.destino}.${vistoBueno ? ` Visto bueno de ${vistoBueno}.` : ''}` }, paso))
        }
      };
    }

    if (decision === 'observar') {
      const faltan = (Array.isArray(d.faltantes) ? d.faltantes : []).map((x) => txt(x, 120)).filter(Boolean).slice(0, 12);
      const detalle = txt(d.detalle, 600);
      if (!faltan.length && detalle.length < 5) return { error: 'Marcá o escribí exactamente qué falta.' };
      const envio = envioPorCanal(aut, ahora);
      const observacion = txt(`Pedido observado${faltan.length ? `: ${faltan.join(' · ')}.` : '.'}${detalle ? ` ${detalle}` : ''}`, 800);
      return {
        patch: {
          estado: 'observada', observacion, pedidos: faltan, observadaEn: ahora, aviso: envio,
          historial: agregar(aut, Object.assign({ estado: 'observada', accion: 'observa', motivo: faltan.join(' · ') || detalle, nota: `${faltan.length && detalle ? `${detalle} ` : ''}${envio.destino}.` }, paso))
        }
      };
    }

    if (decision === 'auditoria_medica') {
      if (aut.estado === 'en_auditoria') return { error: 'El pedido ya está en auditoría médica.' };
      const nota = txt(d.nota, 600);
      if (nota.length < 10) return { error: 'Dejale una nota al Médico Auditor (al menos 10 caracteres): qué tiene que mirar.' };
      return {
        patch: {
          estado: 'en_auditoria', auditoriaMedica: { derivadaEn: ahora, por: yo.nombre, porId: yo.id, nota },
          historial: agregar(aut, Object.assign({ estado: 'en_auditoria', accion: 'deriva_medico', motivo: nota, nota: 'Necesita el visto bueno del Médico Auditor.' }, paso))
        }
      };
    }

    // Rechazar: motivo concreto (de la lista); con «Otro», explicado
    const motivo = txt(d.motivo, 160);
    if (!MOTIVOS_RECHAZO.includes(motivo)) return { error: 'Elegí el motivo concreto del rechazo.' };
    const detalle = txt(d.detalle, 600);
    if (motivo === 'Otro' && detalle.length < 10) return { error: 'Con «Otro», explicá el motivo (al menos 10 caracteres).' };
    const envio = envioPorCanal(aut, ahora);
    const final = motivo === 'Otro' ? detalle : motivo;
    const observacion = txt(motivo === 'Otro' ? detalle : `${motivo}${detalle ? `: ${detalle}` : '.'}`, 800);
    const resolucion = { decision, nombre: def.nombre, por: yo.nombre, porId: yo.id, tomadaEn: t.en, resueltaEn: ahora, motivo: final, detalle: motivo === 'Otro' ? '' : detalle, envio, bono: null, vence: null };
    return {
      patch: {
        estado: 'rechazada', resueltaEn: ahora, resolvio: 'humano', motivoRechazo: motivo, observacion, pedidos: [], resolucion, aviso: envio, toma: null,
        historial: agregar(aut, Object.assign({ estado: 'rechazada', accion: 'resuelve', motivo: final, nota: `${motivo !== 'Otro' && detalle ? `${detalle} ` : ''}${envio.destino}.` }, paso))
      }
    };
  }

  /* ---------- Topes anuales y consumo previo ---------- */
  /** Topes anuales de sesiones del PMO por persona. */
  const TOPES = [
    { id: 'kinesiologia', nombre: 'Kinesiología', codigos: ['250110'], patron: /kinesi|fisiokinesi|\bfkt\b/i, tope: 25 },
    { id: 'fonoaudiologia', nombre: 'Fonoaudiología', codigos: ['250120'], patron: /fonoaudi/i, tope: 25 },
    { id: 'psicoterapia', nombre: 'Psicoterapia', codigos: ['250130'], patron: /psicoterap|psicolog/i, tope: 30 }
  ];
  /** «Kinesiología (10 sesiones)» → 10. */
  const cantidadDeTexto = (s) => { const m = String(s || '').match(/(\d{1,3})\s*sesi/i); return m ? Number(m[1]) : 1; };
  /** Prácticas del pedido: las cargadas una por una o, en los pedidos viejos, la del texto. */
  const practicasDe = (aut) => (Array.isArray(aut && aut.practicas) && aut.practicas.length
    ? aut.practicas
    : [{ codigo: dig(aut && aut.codigo).slice(0, 6), nombre: (aut && aut.practica) || '', cantidad: cantidadDeTexto(aut && aut.practica) }]);
  const topeDe = (p) => TOPES.find((t) => t.codigos.includes(dig(p && p.codigo)) || t.patron.test(String((p && p.nombre) || ''))) || null;
  const sesionesDe = (aut, t) => practicasDe(aut).filter((p) => topeDe(p) === t).reduce((s, p) => s + (Number(p.cantidad) > 0 ? Number(p.cantidad) : 1), 0);
  /**
   * Consumo del año para el tope del pedido (si tiene): sesiones ya autorizadas a la misma persona este año, las que
   * pide ahora y si se pasa del tope. null si ninguna práctica tiene tope.
   */
  function consumo(db, aut, hoy = fechas.hoy()) {
    const t = practicasDe(aut).map(topeDe).find(Boolean);
    if (!t) return null;
    const anio = String(hoy).slice(0, 4);
    const quien = aut.miembroId || aut.afiliadoId;
    const usadas = L(db, 'autorizaciones')
      .filter((x) => x.id !== aut.id && x.estado === 'aprobada' && (x.miembroId || x.afiliadoId) === quien && x.afiliadoId === aut.afiliadoId && fechas.dia(x.resueltaEn || x.solicitadaEn).slice(0, 4) === anio)
      .reduce((s, x) => s + sesionesDe(x, t), 0);
    const pedidas = sesionesDe(aut, t);
    return {
      id: t.id, nombre: t.nombre, tope: t.tope, usadas, pedidas, quedan: Math.max(0, t.tope - usadas), excede: usadas + pedidas > t.tope,
      texto: `${t.nombre}: ${usadas} ${usadas === 1 ? 'sesión usada' : 'sesiones usadas'} de ${t.tope} anuales`
    };
  }

  /* ---------- Afiliado, empresa y cobertura del pedido ---------- */
  const filaPadron = (db, aut) => (Array.isArray(db && db.padronCobertura) ? db.padronCobertura.find((f) => f.afiliadoId === aut.afiliadoId && f.miembroId === (aut.miembroId || aut.afiliadoId)) || null : null);
  /** Empresa del pedido (care, celius o myc): la del afiliado; sin el padrón, la de su fila de cobertura. */
  function empresaDe(db, aut) {
    if (!aut) return 'care';
    if (aut.empresa && P.idEmpresa(aut.empresa)) return P.idEmpresa(aut.empresa);
    const a = L(db, 'afiliados').find((x) => x.id === aut.afiliadoId);
    if (a) return P.empresaAfiliado(db, a);
    const f = filaPadron(db, aut);
    return (f && P.idEmpresa(f.unidad)) || 'care';
  }
  const minuscula = (s) => (/^DNI/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  const unir = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`);
  /** Papeles del grupo familiar que le faltan a la persona (el titular los presentó con la Ficha). */
  function faltantesDe(db, a, m, hoy) {
    if (!a || !m || m.titular || !CA) return [];
    const s = CA.situacionMiembro(db, a, m, hoy);
    return s.faltan.map((p) => ({ papel: p.nombre, estado: (CA.ESTADO_PAPEL[p.estado] || {}).texto || 'Falta' }))
      .concat(s.enValidacion.map((p) => ({ papel: p.nombre, estado: 'Pendiente de validar' })));
  }
  /**
   * Datos del afiliado para el detalle del pedido: nombre, DNI, CUIL, empresa, plan, cobertura de hoy y, si la
   * cobertura tiene una alerta, qué documento falta exactamente. Con el padrón completo (servidor y demostración).
   */
  function pacienteDe(db, aut, hoy = fechas.hoy()) {
    const a = L(db, 'afiliados').find((x) => x.id === (aut && aut.afiliadoId));
    if (!a) {
      const f = aut ? filaPadron(db, aut) : null;
      if (!f) return { ok: false, nombre: (aut && aut.beneficiario) || '', texto: 'No se encontró a la persona en el padrón.' };
      return { ok: true, parcial: true, nombre: f.nombre, vinculo: f.titular ? 'Titular' : f.parentesco || 'Familiar', titular: f.titularNombre || '', numero: f.numeroAfiliado || '', dni: miles(f.dni), cuil: '', empresa: P.idEmpresa(f.unidad) || 'care', empresaNombre: f.unidad || '', plan: f.plan || '', cobertura: f.cobertura || null, faltantes: [], alerta: '' };
    }
    const ms = C.miembros(a);
    const m = ms.find((x) => x.miembroId === (aut.miembroId || a.id)) || ms[0];
    const x = m.titular ? a : (m.datos || {});
    const cuil = dig(x.cuit || x.cuil);
    const plan = C.plan(db, a);
    const cob = CA ? CA.coberturaPersona(db, a, m.miembroId, hoy) : C.coberturaDe(db, C.credencialDe(db, a.id, m.miembroId), hoy);
    const faltantes = faltantesDe(db, a, m, hoy);
    const papeles = unir(faltantes.filter((f) => f.estado !== 'Pendiente de validar').map((f) => minuscula(f.papel)));
    let alerta = '';
    if (cob && cob.clave === 'suspendido' && faltantes.length) alerta = papeles ? `Falta ${papeles} — provisoria vencida` : 'Papeles en validación — provisoria vencida';
    else if (cob && cob.clave === 'provisorio' && papeles) alerta = `Falta ${papeles} — provisoria: ${cob.dias === 1 ? 'queda 1 día' : `quedan ${cob.dias} días`}`;
    const empresa = P.empresaAfiliado(db, a);
    return {
      ok: true, nombre: m.nombre, vinculo: m.titular ? 'Titular' : (m.parentesco || m.vinculo || 'Familiar'), titular: `${a.nombre || ''} ${a.apellido || ''}`.trim(), numero: a.numero || '',
      dni: miles(m.dni || x.dni), cuil: cuil.length === 11 && V ? V.formatoCuit(cuil) : (cuil ? cuil : ''),
      empresa, empresaNombre: P.nombreEmpresa(empresa), plan: plan ? plan.nombre : '',
      cobertura: cob ? { clave: cob.clave, texto: cob.texto, tono: cob.tono, habilitado: !!cob.habilitado, dias: cob.dias != null ? cob.dias : null, detalle: cob.detalle || '' } : null,
      faltantes, alerta
    };
  }
  /** Texto del bloqueo para autorizar (credencial suspendida por documentación, baja manual o baja), o ''. */
  function bloqueoDe(db, aut, hoy = fechas.hoy()) {
    const a = L(db, 'afiliados').find((x) => x.id === (aut && aut.afiliadoId));
    if (a && CA) { const b = CA.bloqueoPrestaciones(db, a, aut.miembroId, hoy); return b ? `la credencial está bloqueada en el Padrón General (${b.texto})` : ''; }
    const f = aut ? filaPadron(db, aut) : null;
    const cob = f && f.cobertura;
    return cob && !cob.habilitado && ['suspendido', 'baja_manual', 'baja'].includes(cob.clave) ? `la credencial está bloqueada en el Padrón General (${cob.texto})` : '';
  }

  /* ---------- Escrituras por la vía general (POST /api/ops) ---------- */
  /** ¿El historial nuevo conserva el anterior tal cual y solo agrega al final? */
  function soloAgrega(antes, despues) {
    const a = Array.isArray(antes) ? antes : [];
    if (!Array.isArray(despues) || despues.length < a.length) return false;
    return a.every((x, i) => JSON.stringify(x) === JSON.stringify(despues[i]));
  }
  /** Campos que solo escribe la Mesa (toma y resolución trazable) o que identifican el pedido. */
  const PROTEGIDOS = ['toma', 'resolucion', 'bono', 'aviso', 'auditoriaMedica', 'ingreso', 'documentacion', 'medicoSolicitante', 'numero', 'afiliadoId', 'miembroId', 'solicitadaEn', 'empresa'];
  /**
   * Valida una operación sobre «autorizaciones» que llega por la vía general. Devuelve el error, o ''.
   * · No se borran: quedan con su historial.
   * · Altas: solo Dirección (los pedidos entran por la App, el mail o la web).
   * · Cambios: la toma y la resolución van por la Mesa (rutas propias); por acá, solo la consola de Auditoría IA cuando
   *   está activada, sin pisar la toma de otra auditora. Dirección puede corregir datos. El historial solo crece.
   */
  function validarOp(db, op, user) {
    const admin = !!user && user.rol === 'admin';
    if (op.op === 'remove') return 'Los pedidos de autorización no se borran: quedan con su historial.';
    if (op.op === 'insert') return admin ? '' : 'Los pedidos entran por la App, el mail o la web: no se cargan desde acá.';
    if (op.op !== 'update') return 'Operación inválida.';
    const aut = L(db, 'autorizaciones').find((x) => x.id === op.id);
    if (!aut) return '';
    const p = op.patch && typeof op.patch === 'object' ? op.patch : {};
    if (PROTEGIDOS.some((k) => Object.prototype.hasOwnProperty.call(p, k))) return 'La toma y la resolución de los pedidos se registran desde la Mesa de entradas.';
    if (Object.prototype.hasOwnProperty.call(p, 'historial') && !soloAgrega(aut.historial, p.historial)) return 'El historial del pedido no se borra ni se reescribe.';
    if (admin) return '';
    if (!Object.prototype.hasOwnProperty.call(p, 'auditoriaIA') || !iaActiva(db)) return 'Los pedidos se toman y se resuelven desde la Mesa de entradas.';
    const t = tomaDe(aut);
    if (t && t.porId !== String(user.id || user.usuario || '')) return `Lo tiene tomado ${t.por}: no se puede resolver desde la consola.`;
    return '';
  }

  /**
   * Lo que ve el afiliado de su pedido (App): sin la toma, sin la nota para el Médico Auditor ni los datos internos de
   * la resolución, y sin los pasos internos de la Mesa (toma, liberación, reasignación) en el historial.
   */
  function paraAfiliado(aut) {
    if (!aut) return aut;
    const x = Object.assign({}, aut);
    delete x.toma; delete x.auditoriaMedica; delete x.documentacion;
    if (x.resolucion) x.resolucion = { decision: x.resolucion.decision, nombre: x.resolucion.nombre, resueltaEn: x.resolucion.resueltaEn, bono: x.resolucion.bono || null, vence: x.resolucion.vence || null };
    x.historial = (Array.isArray(aut.historial) ? aut.historial : [])
      .filter((h) => !['toma', 'libera', 'reasigna'].includes(h.accion))
      .map((h) => (h.accion ? { estado: h.estado, en: h.en, por: 'Mesa de autorizaciones' } : h));
    return x;
  }

  /* ---------- Pedidos de ejemplo (demostración y «Simular ingreso») ---------- */
  /** Las dos auditoras de cada empresa en la demostración (selector «Operando como»). */
  const AUDITORAS_DEMO = [
    { id: 'aud-sofia-mendez', nombre: 'Sofía Méndez', etiqueta: 'Auditora 1' },
    { id: 'aud-camila-rojas', nombre: 'Camila Rojas', etiqueta: 'Auditora 2' }
  ];
  /** Casilla y portal de cada empresa en la demostración (dominios de ejemplo). */
  const CASILLAS_DEMO = { care: 'autorizaciones@caresalud-demo.com.ar', celius: 'autorizaciones@celius-demo.com.ar', myc: 'autorizaciones@myc-demo.com.ar' };
  const PORTALES_DEMO = { care: 'caresalud-demo.com.ar/autorizaciones', celius: 'celius-demo.com.ar/autorizaciones', myc: 'myc-demo.com.ar/autorizaciones' };
  /**
   * Prácticas ambulatorias de ejemplo, con el médico que las pide, el diagnóstico y lo que suele venir adjunto.
   * [clave, práctica, [[código, cantidad]], especialidad, diagnóstico, adjuntos extra (historia, estudio, derivacion)]
   */
  const CASOS_DEMO = [
    ['laboratorio', 'Laboratorio de control anual', [['660001', 1], ['660002', 1], ['660005', 1], ['660007', 1]], 'Clínica médica', 'Control de salud anual (Z00.0)', ['historia']],
    ['rx', 'Radiografía de tórax frente y perfil', [['340302', 1]], 'Neumonología', 'Tos de más de 3 semanas de evolución (R05)', ['estudio']],
    ['eco_abd', 'Ecografía abdominal', [['180101', 1]], 'Gastroenterología', 'Dolor abdominal recurrente (R10.4)', ['historia']],
    ['kine', 'Kinesiología (10 sesiones)', [['250110', 10]], 'Traumatología', 'Lumbalgia mecánica (M54.5)', ['estudio', 'derivacion']],
    ['especialista', 'Consulta con especialista en cardiología', [['420201', 1]], 'Cardiología', 'Palpitaciones a estudiar (R00.2)', ['derivacion']],
    ['mamografia', 'Mamografía bilateral', [['340501', 1]], 'Ginecología', 'Control mamario anual (Z12.3)', ['estudio']],
    ['ergometria', 'Ergometría', [['170102', 1]], 'Cardiología', 'Hipertensión arterial en control (I10)', ['historia', 'estudio']],
    ['rmn', 'Resonancia magnética de rodilla', [['340201', 1]], 'Traumatología', 'Gonalgia derecha con derrame (M25.46)', ['estudio', 'historia']],
    ['holter', 'Holter de 24 horas', [['170103', 1]], 'Cardiología', 'Arritmia a estudiar (I49.9)', ['estudio']],
    ['fono', 'Fonoaudiología (8 sesiones)', [['250120', 8]], 'Otorrinolaringología', 'Disfonía funcional (R49.0)', ['derivacion']],
    ['psico', 'Psicoterapia (12 sesiones)', [['250130', 12]], 'Psiquiatría', 'Trastorno de ansiedad (F41.1)', ['historia']],
    ['eco_tir', 'Ecografía tiroidea', [['180102', 1]], 'Endocrinología', 'Nódulo tiroideo en seguimiento (E04.1)', ['estudio']]
  ];
  const MEDICOS_DEMO = [
    ['Dra. Laura Benítez', 'MN 84.213'], ['Dr. Hernán Quiroga', 'MN 77.902'], ['Dra. Paula Ferraro', 'MP 45.118'], ['Dr. Gustavo Ledesma', 'MN 69.330'],
    ['Dra. Verónica Aguirre', 'MN 102.447'], ['Dr. Martín Sosa Ibarra', 'MP 38.761'], ['Dra. Natalia Correa', 'MN 91.054'], ['Dr. Ignacio Pereyra', 'MN 73.286']
  ];
  const CONSULTORIOS_DEMO = ['Av. Cabildo 2150, CABA', 'Av. Santa Fe 3312, CABA', 'Av. Rivadavia 6120, CABA', 'Av. Mitre 1450, Avellaneda', 'Av. Maipú 2033, Vicente López', 'Belgrano 780, Morón'];
  /**
   * Arma los datos completos de un pedido de ejemplo: prácticas del nomenclador, médico, diagnóstico, canal (con el
   * mail o la web de la empresa) y los adjuntos (la orden y lo que la acompaña). rnd: generador de números [0, 1).
   */
  function datosEjemplo({ caso, canal, empresa, paciente, dni, cobertura, fecha, fechaOrden = '', rnd = Math.random, emailAfiliado = '', sinFirma = false, sinEstudio = false }) {
    // caso: la clave de un caso de CASOS_DEMO o el caso armado ([clave, práctica, [[código, cantidad]], especialidad, diagnóstico, adjuntos])
    const c = Array.isArray(caso) ? caso : CASOS_DEMO.find((x) => x[0] === caso) || CASOS_DEMO[0];
    const [nombreMed, matricula] = MEDICOS_DEMO[Math.floor(rnd() * MEDICOS_DEMO.length) % MEDICOS_DEMO.length];
    const practicas = c[2].map(([codigo, cantidad]) => { const n = O.POR_CODIGO[codigo]; return { codigo, nombre: n ? n.nombre : c[1], cantidad }; });
    const medico = { nombre: nombreMed, matricula, especialidad: c[3] };
    const lineasOrden = practicas.map((p) => `${p.nombre}${p.cantidad > 1 ? ` x ${p.cantidad}` : ''}`);
    const ingreso = { canal };
    if (canal === 'mail') Object.assign(ingreso, { casilla: CASILLAS_DEMO[empresa] || CASILLAS_DEMO.care, remitente: emailAfiliado || 'afiliado@correo-demo.com.ar', asunto: `Pedido de autorización: ${c[1]} — ${paciente}`, adjuntos: 1 + c[5].length });
    if (canal === 'web') Object.assign(ingreso, { portal: PORTALES_DEMO[empresa] || PORTALES_DEMO.care, email: emailAfiliado || '', formulario: 'Formulario «Pedir una autorización»' });
    const docs = [{ tipo: 'orden', nombre: 'Orden médica', origen: 'afiliado', fecha: fechaOrden || fecha,
      datos: { medico: nombreMed, especialidad: c[3], matricula, direccion: CONSULTORIOS_DEMO[Math.floor(rnd() * CONSULTORIOS_DEMO.length) % CONSULTORIOS_DEMO.length], paciente, dni, cobertura, lineas: lineasOrden, codigo: practicas.map((p) => p.codigo).join(' / '), diagnostico: c[4].replace(/\s*\([^)]*\)\s*$/, ''), fecha: fechaTxt(fechaOrden || fecha), giro: Math.round((rnd() * 6 - 3) * 10) / 10, sinFirma: !!sinFirma } }];
    c[5].filter((tipo) => !(sinEstudio && tipo === 'estudio')).forEach((tipo) => {
      if (tipo === 'historia') docs.push({ tipo, nombre: 'Resumen de historia clínica', origen: 'medico', fecha, datos: { medico: nombreMed, matricula, especialidad: c[3], paciente, dni, diagnostico: c[4], fecha } });
      if (tipo === 'estudio') docs.push({ tipo, nombre: 'Estudio previo', origen: 'afiliado', fecha: fechas.sumarDias(fecha, -Math.round(30 + rnd() * 120)), datos: { paciente, dni, practica: c[1], diagnostico: c[4] } });
      if (tipo === 'derivacion') docs.push({ tipo, nombre: 'Captura de derivación', origen: 'afiliado', fecha, datos: { medico: nombreMed, especialidad: c[3], paciente, practica: c[1] } });
    });
    return { practica: c[1], codigo: practicas.map((p) => p.codigo).join(', '), practicas, medicoSolicitante: medico, diagnostico: c[4], ingreso, documentacion: docs.map((d, i) => Object.assign({ id: `doc${i + 1}` }, d)) };
  }

  return {
    VIGENCIA_BONO_DIAS, iaActiva, CANALES, canalDe, envioPorCanal,
    ABIERTAS, derivadaInt, TARJETAS, FILTROS, pasaFiltro, contadores,
    tomaDe, persona, agregar, errorOperar, errorTomar, tomar, liberar, reasignar,
    DECISIONES, FALTANTES, MOTIVOS_RECHAZO, PREFIJO_BONO, bonoNuevo, resolver,
    TOPES, cantidadDeTexto, practicasDe, topeDe, consumo,
    empresaDe, faltantesDe, pacienteDe, bloqueoDe,
    soloAgrega, PROTEGIDOS, validarOp, paraAfiliado,
    AUDITORAS_DEMO, CASILLAS_DEMO, PORTALES_DEMO, CASOS_DEMO, MEDICOS_DEMO, datosEjemplo
  };
});
