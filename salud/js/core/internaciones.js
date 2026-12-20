/* ==========================================================================
   Sistema de Gestión en Salud · Internaciones y cirugías (núcleo)
   ---------------------------------------------------------------------------
   El sector que opera con hospitales y sanatorios de Care Salud, Celius y MyC.
   · Cada internación nace de un pedido que deriva Autorizaciones (lo que
     requiere internación o cirugía no se autoriza como ambulatorio) o la carga
     el sector cuando el sanatorio avisa un ingreso por guardia.
   · Recorrido: pedido derivado → cirugía programada → internado → egresado
     (o cancelada). En el camino: sector y habitación, médico tratante,
     diagnóstico, días autorizados y prórrogas, materiales y prótesis.
   · Cuando el pedido vino de Autorizaciones, programar la cirugía o registrar
     el ingreso deja la autorización aprobada (el afiliado lo ve en la App), y
     cancelarla, rechazada con el motivo.
   · Cobertura puntual por DNI o CUIL/CUIT (Autorizaciones e Internaciones):
     confirma a una persona sin mostrar el listado del padrón.
   · Estadísticas del Monitor (Dirección médica, solo lectura).
   Todas las escrituras devuelven operaciones { op, col, id, rec | patch } que
   aplica el servidor (o la demostración, con la base completa), con su
   historial: quién, cuándo y qué.
   Sirve en el navegador (SALUD.internaciones) y en Node (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./prestacional.js'), require('./credenciales.js'), require('./app-buscar.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.internaciones = factory(root.SALUD.calculos, root.SALUD.prestacional, root.SALUD.credenciales, root.SALUD.appBuscar);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, P, C, B) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const txt = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);
  const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

  /* ---------- Catálogos ---------- */
  const ESTADOS = {
    derivada: { nombre: 'Pedido derivado', tono: 'grad', abierta: true },
    programada: { nombre: 'Cirugía programada', tono: 'cyan', abierta: true },
    internado: { nombre: 'Internado', tono: 'magenta', abierta: true },
    egresado: { nombre: 'Egresado', tono: 'outline', abierta: false },
    cancelada: { nombre: 'Cancelada', tono: 'outline', abierta: false }
  };
  const TIPOS = ['Internación clínica', 'Internación por urgencia', 'Cirugía programada', 'Cirugía de urgencia'];
  const SECTORES = ['Habitación (piso)', 'Terapia intensiva (UTI)', 'Unidad coronaria (UCO)', 'Neonatología', 'Guardia / observación'];
  const EGRESOS = ['Alta médica', 'Alta voluntaria', 'Derivación a otro centro', 'Internación domiciliaria', 'Fallecimiento'];
  const ESTADOS_MATERIAL = ['Solicitado', 'Autorizado', 'Entregado', 'Rechazado'];
  /** Vigencia de la autorización que queda aprobada al programar la cirugía o registrar el ingreso. */
  const VIGENCIA_DIAS = 60;

  const esCirugia = (x) => /cirug/i.test((x && x.tipo) || '');
  const enCuidadosCriticos = (x) => /UTI|UCO|intensiva|coronaria|neonat/i.test((x && x.sector) || '');
  const abierta = (x) => !!(ESTADOS[x && x.estado] || {}).abierta;
  /**
   * Días de internación: mientras está internado, el día que cursa (el del ingreso es el día 1); con el egreso, los días
   * que estuvo (del ingreso al egreso, mínimo 1). 0 si todavía no ingresó.
   */
  function diaInternacion(x, hoy = fechas.hoy()) {
    if (!x || !esFecha(x.ingreso)) return 0;
    if (x.egreso && esFecha(x.egreso.fecha)) return Math.max(1, fechas.dias(x.ingreso, x.egreso.fecha));
    return Math.max(1, fechas.dias(x.ingreso, hoy) + 1);
  }
  /** Días autorizados: los del ingreso más las prórrogas. */
  const diasAutorizados = (x) => num(x && x.diasAutorizados) + (x && x.prorrogas ? x.prorrogas : []).reduce((s, p) => s + num(p.dias), 0);
  /** ¿Está internado más días que los autorizados (hay que pedir o cargar la prórroga)? */
  const prorrogaVencida = (x, hoy = fechas.hoy()) => !!x && x.estado === 'internado' && diasAutorizados(x) > 0 && diaInternacion(x, hoy) > diasAutorizados(x);

  /* ---------- Qué pedidos son de internación o cirugía (no los autoriza Ambulatorio) ---------- */
  // «stent» cuenta solo como palabra entera, e «internación» no sigue de largo: «persistente», «asistente» o «resistente»
  // no son un stent, ni «internacional» una internación («reinternación» sí). El borde se arma con las letras del
  // castellano porque \b de JavaScript no considera letras a las que llevan tilde (y sin «lookbehind», que los
  // Safari viejos no entienden).
  const RE_INTERNACION = /internaci[oó]n(?:es)?(?![a-záéíóúüñ])|cirug[ií]a|quir[uú]rg|quir[oó]fano|\bUTI\b|terapia intensiva|unidad coronaria|pr[oó]tesis|hemodinamia|angioplastia|cinecoronariograf|(?:^|[^a-záéíóúüñ])stents?(?![a-záéíóúüñ])|colecistectom|apendicectom|artroplast|artroscop|ces[aá]rea|laparosc|laparotom|histerectom|hernioplast|bypass|by-pass|marcapasos|trasplante/i;
  /** Textos de un pedido (autorización real o caso de ejemplo de la consola) donde buscar la internación o la cirugía. */
  function textosDe(x) {
    if (!x) return [];
    const t = [x.practica, x.motivo, x.motivoDetalle, x.diagnostico, x.observacion];
    (x.items || []).forEach((i) => t.push(i.texto, i.interpretacion));
    (x.practicas || []).forEach((p) => t.push(p.nombre));
    if (x.lectura && x.lectura.practicas) x.lectura.practicas.forEach((p) => t.push(p.nombre || p.texto));
    return t.filter(Boolean).map(String);
  }
  /** ¿Requiere internación o cirugía? Devuelve la frase que lo delata, o '' si es ambulatorio. */
  function requiereInternacion(x) {
    for (const t of textosDe(x)) { const m = t.match(RE_INTERNACION); if (m) return t.length > 90 ? `${t.slice(0, 87)}…` : t; }
    if ((x && x.items ? x.items : []).some((i) => /^M\d{3}$/i.test(String(i.codigo || '')))) return 'Módulo de internación';
    return '';
  }
  const pareceCirugia = (t) => /cirug|quir|ectom|plast|ces[aá]rea|laparo|angioplastia|hemodinamia|(?:^|[^a-záéíóúüñ])stents?(?![a-záéíóúüñ])|artroscop|bypass|by-pass|marcapasos|trasplante/i.test(String(t || ''));

  /* ---------- Cobertura puntual por DNI o CUIL/CUIT ---------- */
  const nombreTitular = (a) => `${a.nombre || ''} ${a.apellido || ''}`.trim();
  /**
   * Busca a una sola persona por su DNI o CUIL/CUIT (nunca por nombre: con miles de afiliados trae homónimos) y dice si
   * se puede emitir la orden. Solo lo que hace falta para decidir: nombre, vínculo, documento, empresa, plan y la
   * cobertura de hoy; sin cuotas, contacto ni el resto del grupo familiar.
   */
  function coberturaPuntual(db, texto, hoy = fechas.hoy()) {
    const r = B.buscar(db, texto);
    if (!r.ok) return { ok: false, motivo: r.motivo, texto: r.texto, ayuda: r.ayuda || '' };
    const a = r.afiliado;
    const res = B.resumen(db, a, r.miembroId, hoy) || {};
    const plan = L(db, 'planes').find((p) => p.id === a.planId);
    const m = C.miembros(a).find((x) => x.miembroId === r.miembroId) || {};
    const nac = m.titular ? a.nacimiento : (m.datos || {}).nacimiento;
    const cob = res.cobertura || { clave: 'sin_dato', texto: 'Sin dato', tono: 'gris', habilitado: false };
    const provisoria = /provisori/i.test(cob.clave || '') || /provisori/i.test(cob.texto || '');
    const puede = !!cob.habilitado;
    return {
      ok: true, afiliadoId: a.id, miembroId: r.miembroId, titular: !!res.titular, vinculo: res.vinculo || (r.titular ? 'Titular' : 'Familiar'),
      nombre: res.nombre || nombreTitular(a), titularNombre: res.titularNombre || nombreTitular(a), numero: a.numero || '',
      cuit: res.cuit || '', dni: res.dni || '', edad: esFecha(nac) ? fechas.edad(nac, hoy) : null,
      unidadId: P.empresaAfiliado(db, a), unidad: P.nombreEmpresa(P.empresaAfiliado(db, a)) || res.unidad || '', plan: plan ? plan.nombre : '',
      cobertura: { clave: cob.clave, texto: cob.texto, tono: cob.tono, habilitado: puede, detalle: cob.detalle || '' },
      puede,
      veredicto: puede
        ? { tono: provisoria ? 'ambar' : 'verde', titulo: provisoria ? 'Cobertura provisoria: se puede emitir la orden' : 'Cobertura activa: se puede emitir la orden', texto: provisoria ? `${cob.texto}. Si la credencial vence antes de la práctica, volvé a verificar.` : `${cob.texto} al ${hoy.split('-').reverse().join('/')}.` }
        : { tono: 'rojo', titulo: 'Sin cobertura: no emitas la orden', texto: `${cob.texto}${cob.detalle ? ` · ${cob.detalle}` : ''}. Derivá la consulta a Credenciales o a Comercial.` },
      por: r.por || ''
    };
  }

  /* ---------- Datos del paciente ---------- */
  function pacienteDe(db, afiliadoId, miembroId, hoy = fechas.hoy()) {
    const a = L(db, 'afiliados').find((x) => x.id === afiliadoId);
    if (!a) return null;
    const m = C.miembros(a).find((x) => x.miembroId === (miembroId || a.id)) || C.miembros(a)[0];
    if (!m) return null;
    const datos = m.titular ? a : (m.datos || {});
    const plan = L(db, 'planes').find((p) => p.id === a.planId);
    return {
      nombre: m.titular ? nombreTitular(a) : m.nombre, dni: String(m.dni || datos.dni || ''), cuit: String(datos.cuit || ''),
      vinculo: m.titular ? 'Titular' : (m.vinculo || 'Familiar'), titular: nombreTitular(a), numeroAfiliado: a.numero || '',
      plan: plan ? plan.nombre : '', edad: esFecha(datos.nacimiento) ? fechas.edad(datos.nacimiento, hoy) : null
    };
  }
  function numeroNuevo(db) {
    const n = L(db, 'internaciones').reduce((mx, x) => Math.max(mx, Number(String(x.numero || '').replace(/\D/g, '')) || 0), 0);
    return `INT-${String(n + 1).padStart(6, '0')}`;
  }
  const nombrePrestador = (db, id) => { const p = id && L(db, 'prestadores').find((x) => x.id === id); return p ? P.nombre(p) : ''; };
  const entrada = (en, por, texto) => ({ en, por, texto });

  /* ---------- Derivación desde Autorizaciones ---------- */
  const ABIERTAS_AUT = ['pendiente', 'en_auditoria', 'observada'];
  /**
   * Deriva una autorización abierta a Internaciones y cirugías: crea el pedido (con el paciente, la práctica, el
   * diagnóstico y el médico de la orden) y la autorización queda en auditoría del sector, fuera de las bandejas de
   * Autorizaciones (ambulatorio).
   */
  function opsDerivar(db, autId, { usuario = '', hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId, notas = '' } = {}) {
    const aut = L(db, 'autorizaciones').find((x) => x.id === autId);
    if (!aut) return { error: 'No se encontró la autorización.' };
    if (aut.area === 'Internaciones' || aut.derivada) return { error: 'Ese pedido ya está en Internaciones y cirugías.' };
    if (aut.area === 'Legales') return { error: 'Ese pedido lo sigue Legales.' };
    if (!ABIERTAS_AUT.includes(aut.estado)) return { error: 'Solo se derivan pedidos abiertos (pendientes, en auditoría u observados).' };
    const a = L(db, 'afiliados').find((x) => x.id === aut.afiliadoId);
    const id = nuevoId('int');
    const numero = numeroNuevo(db);
    const lect = aut.lectura || {};
    const practica = txt(aut.practica || (aut.practicas || []).map((p) => p.nombre).join(' · '), 200);
    const urgente = !!aut.urgente;
    const cirugia = pareceCirugia([practica, aut.motivo, aut.diagnostico].join(' '));
    const rec = {
      id, numero, estado: 'derivada', tipo: cirugia ? (urgente ? 'Cirugía de urgencia' : 'Cirugía programada') : (urgente ? 'Internación por urgencia' : 'Internación clínica'), urgente,
      unidad: P.empresaAfiliado(db, a), afiliadoId: aut.afiliadoId || '', miembroId: aut.miembroId || aut.afiliadoId || '',
      paciente: pacienteDe(db, aut.afiliadoId, aut.miembroId, hoy) || { nombre: aut.beneficiario || '', dni: '', vinculo: '', plan: '' },
      prestadorId: aut.prestadorId || '', sanatorio: nombrePrestador(db, aut.prestadorId) || txt(aut.lugar || '', 120),
      sector: '', habitacion: '', medicoTratante: txt(aut.medico || lect.medico || '', 120), diagnostico: txt(aut.diagnostico || (aut.auditoriaIA || {}).diagnostico || lect.diagnostico || '', 200),
      procedimiento: practica, cirugia: null, ingreso: '', diasAutorizados: 0, prorrogas: [], materiales: [], egreso: null,
      autorizacionId: aut.id, origen: 'Autorizaciones',
      pedido: { numero: aut.numero || '', practica, recibidaEn: aut.solicitadaEn || '', urgente, derivadaPor: usuario, derivadaEn: ahora, notas: txt(notas, 500) },
      historial: [entrada(ahora, usuario, `Pedido derivado por Autorizaciones (${aut.numero || 'sin número'})${notas ? `: ${txt(notas, 200)}` : ''}.`)],
      creadoEn: ahora, creadoPor: usuario
    };
    const patch = {
      area: 'Internaciones', estado: aut.estado === 'pendiente' ? 'en_auditoria' : aut.estado,
      derivada: { en: ahora, por: usuario, internacionId: id, numero },
      historial: (aut.historial || []).concat([{ estado: aut.estado === 'pendiente' ? 'en_auditoria' : aut.estado, en: ahora, por: usuario, nota: `Derivada a Internaciones y cirugías (${numero})` }])
    };
    return { ops: [{ op: 'insert', col: 'internaciones', rec }, { op: 'update', col: 'autorizaciones', id: aut.id, patch }], internacion: rec };
  }
  /**
   * Pedido de internación desde un caso de ejemplo de la consola de Autorizaciones (solo en la demostración): con el
   * paciente del padrón si su DNI figura, y si no, con los datos de la orden.
   */
  function opsDerivarEjemplo(db, caso, { usuario = '', hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId } = {}) {
    if (!caso) return { error: 'No se encontró el caso.' };
    const af = caso.afiliado || {};
    const r = af.dni ? B.buscar(db, af.dni) : { ok: false };
    const a = r.ok ? r.afiliado : null;
    const id = nuevoId('int');
    const numero = numeroNuevo(db);
    const practica = txt(caso.practica, 200);
    const urgente = !!caso.urgente || /urgent/i.test(caso.motivo || '');
    const cirugia = pareceCirugia([practica, caso.motivo, caso.motivoDetalle].join(' '));
    const campos = caso.campos || {};
    const rec = {
      id, numero, estado: 'derivada', tipo: cirugia ? (urgente ? 'Cirugía de urgencia' : 'Cirugía programada') : (urgente ? 'Internación por urgencia' : 'Internación clínica'), urgente,
      unidad: P.empresaAfiliado(db, a), afiliadoId: a ? a.id : '', miembroId: r.ok ? r.miembroId : '',
      paciente: (a && pacienteDe(db, a.id, r.miembroId, hoy)) || { nombre: af.nombre || '', dni: String(af.dni || ''), vinculo: '', plan: af.plan || '', numeroAfiliado: af.numero || '' },
      prestadorId: '', sanatorio: txt(caso.lugar || '', 120), sector: '', habitacion: '',
      medicoTratante: txt((caso.lectura || {}).medico || '', 120), diagnostico: txt((campos.diagnostico || {}).valor || '', 200),
      procedimiento: practica, cirugia: null, ingreso: '', diasAutorizados: 0, prorrogas: [], materiales: [], egreso: null,
      autorizacionId: '', origen: 'Autorizaciones',
      pedido: { numero: caso.numero || '', practica, recibidaEn: caso.recibidaEn || '', urgente, derivadaPor: usuario, derivadaEn: ahora, notas: txt(caso.motivoDetalle || '', 500), ejemplo: true },
      historial: [entrada(ahora, usuario, `Pedido derivado por Autorizaciones (${caso.numero || 'caso de ejemplo'}).`)],
      creadoEn: ahora, creadoPor: usuario
    };
    return { ops: [{ op: 'insert', col: 'internaciones', rec }], internacion: rec };
  }

  /* ---------- Acciones del sector ---------- */
  /** La autorización de origen acompaña: aprobada al programar o internar, rechazada al cancelar. */
  function opAutorizacion(db, x, accion, d, { usuario, hoy, ahora }) {
    if (!x.autorizacionId) return null;
    const aut = L(db, 'autorizaciones').find((y) => y.id === x.autorizacionId);
    if (!aut) return null;
    const lugar = x.sanatorio || nombrePrestador(db, x.prestadorId);
    if ((accion === 'programar' || accion === 'ingreso') && !['aprobada', 'rechazada'].includes(aut.estado)) {
      const que = accion === 'programar' ? `cirugía programada para el ${String(d.fecha).split('-').reverse().join('/')}` : `ingreso el ${String(d.fecha).split('-').reverse().join('/')}`;
      return { op: 'update', col: 'autorizaciones', id: aut.id, patch: { estado: 'aprobada', resolvio: 'humano', resueltaEn: ahora, vence: fechas.sumarDias(hoy, VIGENCIA_DIAS), observacion: `Autorizada por Internaciones y cirugías: ${que}${lugar ? ` en ${lugar}` : ''} (${x.numero}).`, historial: (aut.historial || []).concat([{ estado: 'aprobada', en: ahora, por: usuario, nota: `Internaciones y cirugías (${x.numero})` }]) } };
    }
    if (accion === 'cancelar' && !['aprobada', 'rechazada'].includes(aut.estado)) {
      return { op: 'update', col: 'autorizaciones', id: aut.id, patch: { estado: 'rechazada', resolvio: 'humano', resueltaEn: ahora, motivoRechazo: 'Internación o cirugía cancelada', observacion: `Internaciones y cirugías canceló el pedido: ${txt(d.motivo, 300)}`, historial: (aut.historial || []).concat([{ estado: 'rechazada', en: ahora, por: usuario, nota: `Cancelada en Internaciones y cirugías (${x.numero})` }]) } };
    }
    return null;
  }
  const ACCIONES = ['programar', 'ingreso', 'prorroga', 'sector', 'editar', 'material', 'material-estado', 'egreso', 'cancelar'];
  /**
   * Una acción sobre una internación. Valida el estado y los datos y devuelve las operaciones (la internación con su
   * historial y, si corresponde, la autorización de origen).
   */
  function opsAccion(db, id, accion, d0, { usuario = '', hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = (p) => `${p}_${Date.now().toString(36)}` } = {}) {
    const d = d0 || {};
    const x = L(db, 'internaciones').find((y) => y.id === id);
    if (!x) return { error: 'No se encontró la internación.' };
    if (!ACCIONES.includes(accion)) return { error: 'Acción desconocida.' };
    const ctx = { usuario, hoy, ahora };
    const patch = {};
    let texto = '';
    const lugarDe = () => { const pid = txt(d.prestadorId, 60); const nom = nombrePrestador(db, pid); return { prestadorId: nom ? pid : (pid ? '' : x.prestadorId || ''), sanatorio: nom || txt(d.sanatorio, 120) || x.sanatorio || '' }; };
    if (accion === 'programar') {
      if (!['derivada', 'programada'].includes(x.estado)) return { error: 'Solo se programa una cirugía de un pedido derivado o ya programado.' };
      if (!esFecha(d.fecha)) return { error: 'Indicá la fecha de la cirugía.' };
      if (d.fecha < fechas.sumarDias(hoy, -1)) return { error: 'La fecha de la cirugía no puede ser anterior a hoy.' };
      const lugar = lugarDe();
      if (!lugar.sanatorio) return { error: 'Elegí el sanatorio u hospital.' };
      Object.assign(patch, lugar, { estado: 'programada', tipo: /urgencia/i.test(x.tipo) ? 'Cirugía de urgencia' : 'Cirugía programada', cirugia: { fecha: d.fecha, procedimiento: txt(d.procedimiento, 200) || x.procedimiento || '' }, medicoTratante: txt(d.medicoTratante, 120) || x.medicoTratante || '', diasAutorizados: Math.max(0, Math.round(num(d.diasAutorizados))) || x.diasAutorizados || 0 });
      texto = `Cirugía programada para el ${d.fecha.split('-').reverse().join('/')} en ${patch.sanatorio}.`;
    } else if (accion === 'ingreso') {
      if (!['derivada', 'programada'].includes(x.estado)) return { error: 'El ingreso se registra en un pedido derivado o en una cirugía programada.' };
      if (!esFecha(d.fecha)) return { error: 'Indicá la fecha de ingreso.' };
      if (d.fecha > hoy) return { error: 'La fecha de ingreso no puede ser posterior a hoy.' };
      const lugar = lugarDe();
      if (!lugar.sanatorio) return { error: 'Elegí el sanatorio u hospital.' };
      const dias = Math.round(num(d.diasAutorizados));
      if (dias < 1) return { error: 'Indicá los días de internación autorizados (al menos 1).' };
      if (!SECTORES.includes(d.sector)) return { error: 'Elegí el sector (piso, UTI, unidad coronaria…).' };
      Object.assign(patch, lugar, { estado: 'internado', ingreso: d.fecha, sector: d.sector, habitacion: txt(d.habitacion, 40), diasAutorizados: dias, medicoTratante: txt(d.medicoTratante, 120) || x.medicoTratante || '', diagnostico: txt(d.diagnostico, 200) || x.diagnostico || '' });
      texto = `Ingreso el ${d.fecha.split('-').reverse().join('/')} en ${patch.sanatorio} · ${d.sector}${patch.habitacion ? ` · hab. ${patch.habitacion}` : ''} · ${dias} día${dias === 1 ? '' : 's'} autorizado${dias === 1 ? '' : 's'}.`;
    } else if (accion === 'prorroga') {
      if (x.estado !== 'internado') return { error: 'La prórroga es para un paciente internado.' };
      const dias = Math.round(num(d.dias));
      if (dias < 1 || dias > 60) return { error: 'Indicá los días de prórroga (entre 1 y 60).' };
      if (txt(d.motivo).length < 4) return { error: 'Escribí el motivo de la prórroga (lo que indica el médico tratante).' };
      patch.prorrogas = (x.prorrogas || []).concat([{ en: ahora, dias, motivo: txt(d.motivo, 300), por: usuario }]);
      texto = `Prórroga de ${dias} día${dias === 1 ? '' : 's'}: ${txt(d.motivo, 200)}.`;
    } else if (accion === 'sector') {
      if (x.estado !== 'internado') return { error: 'El pase de sector es para un paciente internado.' };
      if (!SECTORES.includes(d.sector)) return { error: 'Elegí el sector.' };
      Object.assign(patch, { sector: d.sector, habitacion: txt(d.habitacion, 40) });
      texto = `Pase a ${d.sector}${patch.habitacion ? ` · hab. ${patch.habitacion}` : ''}.`;
    } else if (accion === 'editar') {
      if (!abierta(x)) return { error: 'La internación ya está cerrada.' };
      const cambios = [];
      [['medicoTratante', 'médico tratante', 120], ['diagnostico', 'diagnóstico', 200], ['procedimiento', 'procedimiento', 200]].forEach(([k, n, max]) => {
        if (d[k] !== undefined && txt(d[k], max) !== (x[k] || '')) { patch[k] = txt(d[k], max); cambios.push(n); }
      });
      if (d.prestadorId !== undefined || d.sanatorio !== undefined) { const lugar = lugarDe(); if (lugar.sanatorio && lugar.sanatorio !== x.sanatorio) { Object.assign(patch, lugar); cambios.push('sanatorio'); } }
      if (d.tipo !== undefined && TIPOS.includes(d.tipo) && d.tipo !== x.tipo) { patch.tipo = d.tipo; cambios.push('tipo'); }
      if (!cambios.length) return { error: 'No hay cambios para guardar.' };
      texto = `Datos actualizados: ${cambios.join(', ')}.`;
    } else if (accion === 'material') {
      if (!abierta(x)) return { error: 'La internación ya está cerrada.' };
      if (txt(d.descripcion).length < 3) return { error: 'Describí el material o la prótesis.' };
      const cant = Math.max(1, Math.round(num(d.cantidad)) || 1);
      const est = ESTADOS_MATERIAL.includes(d.estado) ? d.estado : 'Solicitado';
      patch.materiales = (x.materiales || []).concat([{ id: nuevoId('mat'), descripcion: txt(d.descripcion, 200), cantidad: cant, proveedor: txt(d.proveedor, 120), estado: est, en: ahora, por: usuario }]);
      texto = `Material o prótesis: ${txt(d.descripcion, 120)} × ${cant} (${est.toLowerCase()}).`;
    } else if (accion === 'material-estado') {
      const mat = (x.materiales || []).find((m) => m.id === d.materialId);
      if (!mat) return { error: 'No se encontró ese material.' };
      if (!ESTADOS_MATERIAL.includes(d.estado) || d.estado === mat.estado) return { error: 'Elegí otro estado para el material.' };
      patch.materiales = (x.materiales || []).map((m) => (m.id === mat.id ? Object.assign({}, m, { estado: d.estado, actualizadoEn: ahora, actualizadoPor: usuario }) : m));
      texto = `${mat.descripcion}: ${d.estado.toLowerCase()}.`;
    } else if (accion === 'egreso') {
      if (x.estado !== 'internado') return { error: 'El egreso es para un paciente internado.' };
      if (!esFecha(d.fecha)) return { error: 'Indicá la fecha de egreso.' };
      if (d.fecha < x.ingreso) return { error: 'El egreso no puede ser anterior al ingreso.' };
      if (d.fecha > hoy) return { error: 'La fecha de egreso no puede ser posterior a hoy.' };
      if (!EGRESOS.includes(d.tipo)) return { error: 'Elegí el tipo de egreso.' };
      Object.assign(patch, { estado: 'egresado', egreso: { fecha: d.fecha, tipo: d.tipo, nota: txt(d.nota, 300), por: usuario, en: ahora } });
      texto = `Egreso el ${d.fecha.split('-').reverse().join('/')}: ${d.tipo}.`;
    } else if (accion === 'cancelar') {
      if (!['derivada', 'programada'].includes(x.estado)) return { error: 'Solo se cancela un pedido derivado o una cirugía programada.' };
      if (txt(d.motivo).length < 4) return { error: 'Escribí el motivo de la cancelación.' };
      Object.assign(patch, { estado: 'cancelada', cancelacion: { motivo: txt(d.motivo, 300), por: usuario, en: ahora } });
      texto = `Cancelada: ${txt(d.motivo, 200)}.`;
    }
    patch.historial = (x.historial || []).concat([entrada(ahora, usuario, texto)]);
    patch.actualizadoEn = ahora;
    const ops = [{ op: 'update', col: 'internaciones', id: x.id, patch }];
    const opAut = opAutorizacion(db, x, accion, d, ctx);
    if (opAut) ops.push(opAut);
    return { ops, texto };
  }

  /**
   * Internación nueva cargada por el sector (el sanatorio avisa un ingreso por guardia o se programa una cirugía sin
   * pedido previo). El paciente sale de la cobertura puntual (afiliadoId y miembroId).
   */
  function opsNueva(db, d0, { usuario = '', hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = (p) => `${p}_${Date.now().toString(36)}` } = {}) {
    const d = d0 || {};
    const a = L(db, 'afiliados').find((x) => x.id === d.afiliadoId);
    if (!a) return { error: 'Buscá primero al paciente por su DNI o CUIL/CUIT.' };
    const pac = pacienteDe(db, a.id, d.miembroId, hoy);
    if (!pac) return { error: 'No se encontró a esa persona en el grupo familiar.' };
    if (!TIPOS.includes(d.tipo)) return { error: 'Elegí el tipo (internación clínica, por urgencia o cirugía).' };
    const programada = d.tipo === 'Cirugía programada' && !d.ingresa;
    const pid = txt(d.prestadorId, 60);
    const sanatorio = nombrePrestador(db, pid) || txt(d.sanatorio, 120);
    if (!sanatorio) return { error: 'Elegí el sanatorio u hospital.' };
    if (!esFecha(d.fecha)) return { error: programada ? 'Indicá la fecha de la cirugía.' : 'Indicá la fecha de ingreso.' };
    if (!programada && d.fecha > hoy) return { error: 'La fecha de ingreso no puede ser posterior a hoy.' };
    if (programada && d.fecha < fechas.sumarDias(hoy, -1)) return { error: 'La fecha de la cirugía no puede ser anterior a hoy.' };
    const dias = Math.round(num(d.diasAutorizados));
    if (!programada && dias < 1) return { error: 'Indicá los días de internación autorizados (al menos 1).' };
    if (!programada && !SECTORES.includes(d.sector)) return { error: 'Elegí el sector (piso, UTI, unidad coronaria…).' };
    if (txt(d.diagnostico).length < 3) return { error: 'Indicá el diagnóstico.' };
    const cob = coberturaPuntual(db, pac.dni || pac.cuit, hoy);
    const id = nuevoId('int');
    const numero = numeroNuevo(db);
    const rec = {
      id, numero, estado: programada ? 'programada' : 'internado', tipo: d.tipo, urgente: /urgencia/i.test(d.tipo),
      unidad: P.empresaAfiliado(db, a), afiliadoId: a.id, miembroId: d.miembroId || a.id, paciente: pac,
      prestadorId: nombrePrestador(db, pid) ? pid : '', sanatorio, sector: programada ? '' : d.sector, habitacion: programada ? '' : txt(d.habitacion, 40),
      medicoTratante: txt(d.medicoTratante, 120), diagnostico: txt(d.diagnostico, 200), procedimiento: txt(d.procedimiento, 200),
      cirugia: /cirug/i.test(d.tipo) ? { fecha: d.fecha, procedimiento: txt(d.procedimiento, 200) } : null,
      ingreso: programada ? '' : d.fecha, diasAutorizados: Math.max(0, dias), prorrogas: [], materiales: [], egreso: null,
      autorizacionId: '', origen: /urgencia/i.test(d.tipo) ? 'Aviso del sanatorio (guardia)' : 'Carga directa del sector',
      coberturaAlCargar: cob.ok ? { texto: cob.cobertura.texto, habilitado: cob.puede } : null,
      historial: [entrada(ahora, usuario, programada ? `Cirugía programada para el ${d.fecha.split('-').reverse().join('/')} en ${sanatorio}.` : `Ingreso el ${d.fecha.split('-').reverse().join('/')} en ${sanatorio} · ${d.sector} · ${dias} día${dias === 1 ? '' : 's'} autorizado${dias === 1 ? '' : 's'}.`)],
      creadoEn: ahora, creadoPor: usuario
    };
    return { ops: [{ op: 'insert', col: 'internaciones', rec }], internacion: rec };
  }

  /* ---------- Monitor (Dirección médica): estadísticas en solo lectura ---------- */
  function estadisticas(db, hoy = fechas.hoy()) {
    const xs = L(db, 'internaciones');
    const activos = xs.filter((x) => x.estado === 'internado');
    const programadas = xs.filter((x) => x.estado === 'programada');
    const porEmpresa = P.EMPRESAS.map((e) => ({ id: e.id, nombre: e.nombre, internados: activos.filter((x) => P.idEmpresa(x.unidad) === e.id).length, programadas: programadas.filter((x) => P.idEmpresa(x.unidad) === e.id).length }));
    const mapa = new Map();
    activos.forEach((x) => { const k = x.sanatorio || 'Sin sanatorio'; const v = mapa.get(k) || { nombre: k, internados: 0, criticos: 0 }; v.internados += 1; if (enCuidadosCriticos(x)) v.criticos += 1; mapa.set(k, v); });
    const porSanatorio = Array.from(mapa.values()).sort((a, b) => b.internados - a.internados || a.nombre.localeCompare(b.nombre, 'es'));
    const semana = fechas.sumarDias(hoy, 7);
    const dias = activos.map((x) => diaInternacion(x, hoy));
    return {
      internados: activos.length,
      criticos: activos.filter(enCuidadosCriticos).length,
      porEmpresa, porSanatorio,
      programadas: programadas.length,
      programadasSemana: programadas.filter((x) => x.cirugia && x.cirugia.fecha >= hoy && x.cirugia.fecha <= semana).length,
      derivadas: xs.filter((x) => x.estado === 'derivada').length,
      prorrogasVencidas: activos.filter((x) => prorrogaVencida(x, hoy)).length,
      egresosMes: xs.filter((x) => x.estado === 'egresado' && x.egreso && String(x.egreso.fecha).slice(0, 7) === hoy.slice(0, 7)).length,
      promedioDias: dias.length ? Math.round((dias.reduce((s, n) => s + n, 0) / dias.length) * 10) / 10 : 0
    };
  }

  /**
   * Del Padrón General (filas ya calculadas), solo las personas de los pedidos y las internaciones que ve el sector:
   * Autorizaciones e Internaciones no reciben el listado abierto del padrón, solo la cobertura de sus propios casos.
   */
  function padronDelSector(db, filas, areas) {
    const ver = Array.isArray(areas) ? areas : [];
    const pares = new Set();
    const agregar = (x) => { if (x && x.afiliadoId) pares.add(`${x.afiliadoId}|${x.miembroId || x.afiliadoId}`); };
    if (ver.includes('autorizaciones')) L(db, 'autorizaciones').forEach(agregar);
    if (ver.includes('internaciones')) L(db, 'internaciones').forEach(agregar);
    return (Array.isArray(filas) ? filas : []).filter((f) => pares.has(`${f.afiliadoId}|${f.miembroId}`));
  }

  return {
    ESTADOS, TIPOS, SECTORES, EGRESOS, ESTADOS_MATERIAL, VIGENCIA_DIAS, ACCIONES, padronDelSector,
    esCirugia, enCuidadosCriticos, abierta, diaInternacion, diasAutorizados, prorrogaVencida,
    requiereInternacion, coberturaPuntual, pacienteDe, numeroNuevo,
    opsDerivar, opsDerivarEjemplo, opsAccion, opsNueva, estadisticas
  };
});
