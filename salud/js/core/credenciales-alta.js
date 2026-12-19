/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales digitales: altas, provisorias y robot
   ---------------------------------------------------------------------------
   Circuito operativo alrededor de la credencial (la tarjeta y el token no
   cambian: viven en js/core/credenciales.js y js/credencial-ui.js).

   · Alta automática del titular según el plan de la Ficha aprobada:
       - Plan Único (Care Salud) y PMO (Celius y MyC): Ficha Aprobada con QR
         de ARCA y aporte validado. No lleva cuota de bolsillo.
       - Génesis Híbrido: QR + contrato firmado + 1.ª cuota paga confirmada.
       - Génesis Directo (prepago): contrato firmado + 1.ª cuota paga.
     El titular queda con credencial ACTIVA DEFINITIVA: ya validó su
     documentación en la Ficha.
   · Grupo familiar: al activarse el titular, cada familiar con papeles
     pendientes recibe una credencial PROVISORIA por 15 días corridos. Los
     papeles dependen del vínculo (DNI frente y dorso para todos, y la partida
     o la constancia que corresponda). Al día 15 sin papeles validados, la
     provisoria se suspende sola y el token queda bloqueado.
   · Robot de seguimiento: kit de bienvenida (día 1), recordatorio (día 7),
     alerta urgente (día 12) y aviso de suspensión (día 15), por mail y
     WhatsApp, con la lista exacta de papeles y el enlace seguro de carga.
   · Enlace seguro: el titular carga los papeles sin usuario ni clave (valida
     con su DNI). Credenciales los aprueba (la provisoria pasa a definitiva)
     u observa (el robot avisa de nuevo).
   · Alta y baja manual (tilde del legajo) con motivo obligatorio y
     trazabilidad; mandan sobre las reglas automáticas.
   · Bajas del padrón ARCA/SSS: las marcadas «Pendiente baja de credencial»
     en Afiliados se ejecutan acá (solo se leen; el importador no cambia).
   · Cobertura para el Padrón General (Prestaciones, Telemedicina y
     Liquidaciones): Activo definitivo, Provisorio (X días restantes),
     Suspendido — falta documentación, Baja manual o Baja.
   Todas las funciones devuelven operaciones ({ op, col, id, patch | rec });
   las aplica el servidor (o la demostración del navegador).
   Sirve en el navegador (SALUD.credAlta) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./credenciales.js'), require('./ventas.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.credAlta = factory(root.SALUD.calculos, root.SALUD.credenciales, root.SALUD.ventas);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, C, V) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (db && Array.isArray(db[c]) ? db[c] : []);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const falla = (status, message) => Object.assign(new Error(message), { status });
  const nombrePor = (x) => (x && typeof x === 'object' ? x.nombre || x.usuario || '' : String(x || ''));
  const quien = (u) => (u && typeof u === 'object' ? { id: u.id || null, nombre: u.nombre || u.usuario || 'sistema' } : { id: null, nombre: String(u || 'sistema') });
  const fechaTxt = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const idDefecto = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  /* ---------- Reglas ---------- */
  /** Días corridos de la credencial provisoria del grupo familiar. */
  const PROVISORIA_DIAS = 15;
  /** Secuencia del robot: día desde la activación del titular (el día 1 es el de la activación). */
  const ETAPAS_ROBOT = [
    { id: 'bienvenida', dia: 0, nombre: 'Día 1 · Kit de bienvenida', corto: 'Bienvenida', quedan: 15 },
    { id: 'recordatorio', dia: 7, nombre: 'Día 7 · Recordatorio', corto: 'Recordatorio', quedan: 8 },
    { id: 'urgente', dia: 12, nombre: 'Día 12 · Alerta urgente', corto: 'Alerta urgente', quedan: 3 },
    { id: 'suspension', dia: 15, nombre: 'Día 15 · Aviso de suspensión', corto: 'Suspensión', quedan: 0 }
  ];
  const ETAPA_NOMBRE = Object.assign({ observado: 'Papel observado' }, ...ETAPAS_ROBOT.map((e) => ({ [e.id]: e.nombre })));

  /** Papeles del grupo familiar (el titular ya los presentó en la Ficha). */
  const PAPELES = {
    dni: { id: 'dni', nombre: 'DNI frente y dorso', corto: 'DNI', caras: ['frente', 'dorso'] },
    partida_nacimiento: { id: 'partida_nacimiento', nombre: 'Partida de nacimiento', corto: 'Partida de nacimiento' },
    partida_matrimonio: { id: 'partida_matrimonio', nombre: 'Partida de matrimonio', corto: 'Partida de matrimonio' },
    convivencia: { id: 'convivencia', nombre: 'Certificado de concubinato / unión convivencial', corto: 'Certificado de convivencia' },
    a_cargo: { id: 'a_cargo', nombre: 'Documentación de tenencia, guarda judicial o constancia de familiar a cargo', corto: 'Tenencia, guarda o constancia a cargo' }
  };
  /** La Ficha ya trae «Partidas (nacimiento, matrimonio o convivencia)», validadas en la revisión administrativa. */
  const PAPELES_DE_FICHA = ['partida_nacimiento', 'partida_matrimonio', 'convivencia'];
  /** Papel que prueba el vínculo: hijo/a → nacimiento; cónyuge → matrimonio; concubino/a → convivencia; otros a cargo → tenencia o guarda. */
  function papelVinculo(vinculo) {
    const v = norm(vinculo);
    if (/^hij/.test(v)) return 'partida_nacimiento';
    if (/conyuge|espos/.test(v)) return 'partida_matrimonio';
    if (/concubin|convivien|union convivencial/.test(v)) return 'convivencia';
    return 'a_cargo'; // sobrino/a a cargo, padre o madre a cargo, menor con guarda, otro
  }
  const papelesRequeridos = (m) => (!m || m.titular ? [] : ['dni', papelVinculo(m.vinculo || m.parentesco)]);
  const CARAS = { frente: 'Frente', dorso: 'Dorso' };

  /** Requisitos del alta del titular. */
  const REQUISITOS = {
    ficha: { id: 'ficha', nombre: 'Ficha Aprobada', falta: 'Esperando la aprobación de la Ficha' },
    qr: { id: 'qr', nombre: 'QR de ARCA', falta: 'Esperando el QR de ARCA' },
    aporte: { id: 'aporte', nombre: 'Aporte validado', falta: 'Esperando la validación del aporte' },
    contrato: { id: 'contrato', nombre: 'Contrato firmado', falta: 'Esperando la firma del contrato' },
    cuota: { id: 'cuota', nombre: '1.ª cuota paga', falta: 'Esperando acreditación de 1.ª cuota' }
  };
  const PMO = { requisitos: ['ficha', 'qr', 'aporte'], texto: 'Ficha Aprobada con QR y aporte validado (sin cuota de bolsillo)', habilitado: 'Habilitado: Ficha Aprobada con QR y aporte validado' };
  /** Regla de disparo por plan. */
  const REGLAS = {
    unico: PMO,
    pmo: PMO,
    hibrido: { requisitos: ['ficha', 'qr', 'contrato', 'cuota'], texto: 'QR + contrato firmado + 1.ª cuota paga confirmada', habilitado: 'Habilitado: QR, contrato firmado y 1.ª cuota acreditada' },
    directo: { requisitos: ['ficha', 'contrato', 'cuota'], texto: 'Contrato firmado + 1.ª cuota paga confirmada (prepago)', habilitado: 'Habilitado: contrato firmado y 1.ª cuota acreditada' }
  };
  const reglaDe = (modalidad) => REGLAS[modalidad] || REGLAS.directo;

  /** Motivos del tilde manual (también se puede escribir otro). */
  const MOTIVOS_MANUAL = ['Decisión administrativa / gerencia', 'Error del sistema', 'Excepción autorizada', 'Baja manual sin causa'];
  /** Motivos para observar un papel (más un detalle opcional). */
  const MOTIVOS_OBSERVACION = ['La imagen está borrosa o no se lee', 'Falta una cara del DNI', 'El documento no corresponde a ese familiar', 'El documento está incompleto o cortado', 'El documento no prueba el vínculo declarado'];
  /** Medios para confirmar la 1.ª cuota (los mismos de la Ficha, más la caja). */
  const MEDIOS_CUOTA = V.MODALIDADES_PAGO.map((m) => m.nombre).concat(['Pago en caja']);

  const ACCIONES = {
    alta_pendiente: 'Alta registrada: esperando requisitos',
    activacion: 'Credencial activa definitiva (alta automática)',
    provisoria: 'Credencial provisoria (15 días corridos)',
    definitiva: 'Pasó a Activa definitiva',
    reactivacion: 'Reactivada al validar los papeles',
    suspension_doc: 'Suspendida por documentación vencida',
    papel_recibido: 'Papel recibido',
    papel_aprobado: 'Papel aprobado',
    papel_observado: 'Papel observado',
    cuota_confirmada: '1.ª cuota confirmada',
    alta_manual: 'Alta manual',
    baja_manual: 'Baja manual',
    baja_padron: 'Baja de credencial por el padrón ARCA/SSS',
    enlace: 'Enlace seguro generado',
    simulacion: 'Simulación de paso de días'
  };

  /* ---------- Consultas ---------- */
  const altaDe = (db, afiliadoId) => L(db, 'altasCredencial').find((x) => x.afiliadoId === afiliadoId) || null;
  const altaPorId = (db, id) => L(db, 'altasCredencial').find((x) => x.id === id) || null;
  const fichaDe = (db, alta) => (alta ? L(db, 'fichas').find((f) => f.id === alta.fichaId) || null : null);
  const papelesDe = (db, afiliadoId, miembroId = null) => L(db, 'papelesCredencial').filter((p) => p.afiliadoId === afiliadoId && (miembroId == null || p.miembroId === miembroId));
  const historialDe = (db, afiliadoId) => L(db, 'historialCredencial').filter((h) => h.afiliadoId === afiliadoId).sort((a, b) => String(b.en).localeCompare(String(a.en)));
  const hist = (nuevoId, { afiliadoId, miembroId = null, credencialId = null, accion, detalle = '', motivo = '', por, ahora, origen = 'panel', ref = null }) => ({
    op: 'insert', col: 'historialCredencial',
    rec: Object.assign({ id: nuevoId('hcr'), afiliadoId, miembroId, credencialId, accion, detalle, motivo, por: por.nombre, porId: por.id, en: ahora, origen }, ref ? { ref } : {})
  });

  /** 1.ª cuota cobrada en la cuenta corriente del afiliado (Contabilidad: solo se lee). */
  function cuotaCobrada(db, afiliadoId, hoy = fechas.hoy()) {
    if (typeof calc.estadoVenta !== 'function') return null;
    const v = L(db, 'ventas')
      .filter((x) => x.terceroTipo === 'afiliado' && x.terceroId === afiliadoId && !x.anulado)
      .sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')))
      .find((x) => calc.estadoVenta(db, x, hoy).estado === 'saldado');
    if (!v) return null;
    const pago = L(db, 'movimientos').filter((m) => m.tipo === 'ingreso' && m.ventaId === v.id).sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || ''))).pop();
    return { en: (pago && pago.fecha) || v.fecha || hoy, por: 'Cobranza', medio: (pago && pago.medio) || v.medio || '', referencia: v.numero || v.concepto || '', origen: 'cobranza', ventaId: v.id };
  }

  /**
   * Cómo está cada requisito del alta (se evalúan todos; la regla del plan dice cuáles cuentan).
   * Quien ve Credenciales sin ver las Fichas (o sin las cobranzas de Finanzas) no tiene esos datos: el
   * servidor le manda esa parte ya calculada en db.requisitosAltas (ver requisitosParaRol).
   */
  function requisitosDe(db, alta, hoy = fechas.hoy()) {
    const pre = (db && db.requisitosAltas && db.requisitosAltas[alta.id]) || null;
    const sinFichas = !!pre && !Array.isArray(db.fichas);
    const sinCobros = !!pre && !Array.isArray(db.movimientos);
    const f = fichaDe(db, alta) || {};
    const au = f.auditoria || {};
    const qr = (f.arca && f.arca.qr) || {};
    const firma = f.id ? V.firmasDe(db, f.id).find((x) => x.etapa === 'afiliado' && x.firmadoEn) : null;
    const cobro = alta.cuota ? null : sinCobros ? (pre.cuota && pre.cuota.auto) || null : cuotaCobrada(db, alta.afiliadoId, hoy);
    const cuota = alta.cuota || cobro;
    if (sinFichas) {
      const r = requisitosDe({ fichas: [], firmasFicha: [], movimientos: [], ventas: [] }, Object.assign({}, alta, { cuota: cuota || null }), hoy);
      ['ficha', 'qr', 'aporte', 'contrato'].forEach((k) => { r[k] = pre[k]; });
      if (!alta.cuota && cobro) r.cuota.auto = cobro;
      return r;
    }
    return {
      ficha: { ok: f.estado === 'aprobada', en: f.aprobadaEn || '', por: nombrePor(f.aprobadaPor), detalle: f.numero ? `Ficha ${f.numero}` : '' },
      qr: { ok: !!qr.enviadoEn, en: qr.enviadoEn || '', por: nombrePor(qr.enviadoPor), detalle: qr.enviadoEn ? 'QR de ARCA enviado al afiliado' : '' },
      aporte: { ok: au.resultado === 'aprobada', en: au.aprobadaEn || '', por: nombrePor(au.auditora), detalle: au.resultado === 'aprobada' ? 'Documentación y aportes aprobados en la revisión administrativa' : '' },
      contrato: { ok: !!firma, en: firma ? firma.firmadoEn : '', por: firma && firma.firmante ? firma.firmante.nombre || '' : '', detalle: firma ? 'Contrato y DDJJ firmados por el afiliado' : '' },
      cuota: cuota ? { ok: true, en: cuota.en || '', por: cuota.por || '', detalle: [cuota.medio, cuota.referencia].filter(Boolean).join(' · ') || (cuota.origen === 'cobranza' ? 'Acreditada en la cobranza' : 'Confirmada por Credenciales'), origen: cuota.origen || 'operador', auto: alta.cuota ? null : cobro } : { ok: false, en: '', por: '', detalle: '' }
    };
  }

  /**
   * Situación del alta: requisitos de la regla del plan, si está lista para activarse y, si no, qué falta
   * (por ejemplo «Esperando acreditación de 1.ª cuota»). Ya activada, el motivo dice por qué está habilitado.
   */
  function estadoAlta(db, alta, hoy = fechas.hoy()) {
    const regla = reglaDe(alta.modalidad);
    const req = requisitosDe(db, alta, hoy);
    const requisitos = regla.requisitos.map((id) => Object.assign({ id, nombre: REQUISITOS[id].nombre, falta: REQUISITOS[id].falta }, req[id]));
    const pendiente = requisitos.find((r) => !r.ok) || null;
    const activa = !!alta.activadaEn;
    return {
      alta, regla, requisitos, listo: !pendiente, activa,
      falta: activa || !pendiente ? '' : pendiente.falta,
      motivo: activa ? alta.motivoActivacion || regla.habilitado : pendiente ? pendiente.falta : regla.habilitado,
      cuotaAuto: req.cuota.auto || null
    };
  }

  /** Archivos vigentes de un papel (los observados o reemplazados quedan en el historial). */
  const vigentes = (reg) => ((reg && reg.archivos) || []).filter((x) => x.vigente !== false);
  /** ¿Los archivos vigentes completan el papel? El DNI pide frente y dorso. */
  const completa = (papel, archivos) => (papel === 'dni' ? PAPELES.dni.caras.every((c) => archivos.some((x) => x.cara === c)) : archivos.length > 0);
  /** Estado para mostrar: falta, parcial (una cara del DNI), recibido (pendiente de validar), observado o aprobado. */
  const estadoPapel = (reg) => (reg ? reg.estado || 'falta' : 'falta');
  const ESTADO_PAPEL = {
    falta: { texto: 'Falta', tono: 'rojo' },
    parcial: { texto: 'Falta una cara', tono: 'ambar' },
    recibido: { texto: 'Documentación recibida — Pendiente de validar', corto: 'Pendiente de validar', tono: 'ambar' },
    observado: { texto: 'Observado: hay que volver a cargarlo', corto: 'Observado', tono: 'rojo' },
    aprobado: { texto: 'Aprobado', tono: 'verde' }
  };

  /** Papeles de un familiar: qué pide su vínculo y cómo está cada uno. */
  function situacionMiembro(db, a, m, hoy = fechas.hoy()) {
    const regs = papelesDe(db, a.id, m.miembroId);
    const papeles = papelesRequeridos(m).map((id) => {
      const reg = regs.find((p) => p.papel === id) || null;
      const arch = vigentes(reg);
      return {
        id, nombre: PAPELES[id].nombre, corto: PAPELES[id].corto, estado: estadoPapel(reg), registro: reg,
        caras: id === 'dni' ? PAPELES.dni.caras.map((c) => ({ id: c, nombre: CARAS[c], cargada: arch.some((x) => x.cara === c) })) : null,
        observacion: reg && reg.estado === 'observado' ? reg.observacion || '' : ''
      };
    });
    const cred = C.credencialDe(db, a.id, m.miembroId);
    const estado = C.estadoEfectivo(db, cred, hoy);
    return {
      miembro: m, papeles, credencial: cred, estado,
      completo: papeles.every((p) => p.estado === 'aprobado'),
      faltan: papeles.filter((p) => ['falta', 'parcial', 'observado'].includes(p.estado)),
      enValidacion: papeles.filter((p) => p.estado === 'recibido'),
      provisoria: C.esProvisoria(cred) ? { desde: cred.provisoria.desde, vence: cred.provisoria.vence, dias: C.diasProvisoria(cred, hoy), suspendidaEn: cred.provisoria.suspendidaEn || null } : null
    };
  }
  /** Familiares (sin el titular) con su situación de papeles. */
  const situacionFamilia = (db, a, hoy = fechas.hoy()) => C.miembros(a).filter((m) => !m.titular).map((m) => situacionMiembro(db, a, m, hoy));
  /** Familiares que el robot sigue: credencial provisoria (vigente o suspendida) y papeles sin aprobar. */
  const pendientesRobot = (db, a, hoy = fechas.hoy()) => situacionFamilia(db, a, hoy).filter((s) => (s.estado === 'provisoria' || s.estado === 'suspendida_doc') && !s.completo);

  /* ---------- Alta del titular ---------- */
  const normCuota = (c) => (c ? { en: c.en, registradaEn: new Date().toISOString(), por: c.por || 'Cobranza', porId: null, medio: c.medio || '', referencia: c.referencia || '', origen: c.origen || 'cobranza', ventaId: c.ventaId || null } : null);

  /**
   * Activa el alta: credencial ACTIVA DEFINITIVA del titular y, para cada familiar, definitiva si ya tiene
   * todos sus papeles aprobados o PROVISORIA por 15 días corridos si le falta alguno. Las partidas que la
   * Ficha ya validó en la revisión administrativa cuentan como aprobadas. Deja marcado el kit de bienvenida.
   */
  function opsActivar(db, alta, { hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto, usuario = null, cuota = null, nuevo = false } = {}) {
    const a = C.titularDe(db, alta.afiliadoId);
    if (!a || !C.esPersona(a)) throw falla(404, 'No se encontró el afiliado.');
    const por = quien(usuario || { nombre: 'Alta automática' });
    const regla = reglaDe(alta.modalidad);
    const f = fichaDe(db, alta) || {};
    const au = f.auditoria || {};
    const partidas = au.resultado === 'aprobada' && Array.isArray(f.documentos) ? V.docsDe(f, 'partida') : [];
    const ops = [];
    const vence = fechas.sumarDias(hoy, PROVISORIA_DIAS);
    const tipo = {};
    C.miembros(a).filter((m) => !m.titular).forEach((m) => {
      const regs = papelesDe(db, a.id, m.miembroId);
      const aprobados = new Set(regs.filter((p) => p.estado === 'aprobado').map((p) => p.papel));
      papelesRequeridos(m).forEach((id) => {
        if (aprobados.has(id) || !PAPELES_DE_FICHA.includes(id) || !partidas.length || regs.some((p) => p.papel === id)) return;
        const validador = nombrePor(au.auditora) || 'Revisión administrativa';
        ops.push({ op: 'insert', col: 'papelesCredencial', rec: {
          id: nuevoId('pap'), afiliadoId: a.id, miembroId: m.miembroId, papel: id, estado: 'aprobado', origen: 'ficha',
          archivos: partidas.map((d) => ({ docId: d.id, nombre: d.nombre || V.TIPOS_DOC.partida.nombre, ficha: true, vigente: true })),
          recibidoEn: au.aprobadaEn || ahora, recibidoPor: `Ficha ${f.numero || ''}`.trim(), validadoEn: au.aprobadaEn || ahora, validadoPor: validador, observacion: '',
          historial: [{ accion: 'aprobado', en: au.aprobadaEn || ahora, por: validador, detalle: `Validada en la revisión administrativa de la Ficha ${f.numero || ''}`.trim() }]
        } });
        aprobados.add(id);
      });
      tipo[m.miembroId] = papelesRequeridos(m).every((id) => aprobados.has(id)) ? 'definitiva' : 'provisoria';
    });
    const emitidas = C.opsEmitirMiembros(db, a, {
      hoy, nuevoId, usuario: por.nombre,
      extra: (m) => (m.titular || tipo[m.miembroId] === 'definitiva'
        ? { tipo: 'definitiva', altaId: alta.id }
        : { tipo: 'provisoria', altaId: alta.id, provisoria: { desde: hoy, vence, dias: PROVISORIA_DIAS, suspendidaEn: null, definitivaEn: null, definitivaPor: null } })
    });
    ops.push(...emitidas);
    const recs = emitidas.map((o) => o.rec);
    const provisorias = recs.filter((c) => c.tipo === 'provisoria');
    const credTitular = recs.find((c) => c.miembroId === a.id) || C.credencialDe(db, a.id, a.id);
    ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: a.id, credencialId: credTitular ? credTitular.id : null, accion: 'activacion', detalle: regla.habilitado, por, ahora, origen: 'automatica' }));
    provisorias.forEach((c) => ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: c.miembroId, credencialId: c.id, accion: 'provisoria', detalle: `Provisoria por ${PROVISORIA_DIAS} días corridos: si los papeles no se validan, se suspende el ${fechaTxt(vence)}.`, por, ahora, origen: 'automatica' })));
    recs.filter((c) => c.tipo === 'definitiva' && c.miembroId !== a.id).forEach((c) => ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: c.miembroId, credencialId: c.id, accion: 'definitiva', detalle: 'Papeles ya validados: credencial activa definitiva desde el alta.', por, ahora, origen: 'automatica' })));
    const patchAlta = {
      activadaEn: ahora, activadaEl: hoy, activadaPor: por.nombre, motivoActivacion: regla.habilitado,
      provisorias: provisorias.length, completaEn: provisorias.length ? null : ahora,
      // El kit de bienvenida sale con la activación (aunque no haya papeles pendientes)
      robot: Object.assign({}, alta.robot || {}, { bienvenida: ahora })
    };
    if (cuota && !alta.cuota) {
      patchAlta.cuota = cuota;
      ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: a.id, accion: 'cuota_confirmada', detalle: `Acreditada en la cobranza${cuota.referencia ? ` (${cuota.referencia})` : ''}${cuota.medio ? ` · ${cuota.medio}` : ''}.`, por: { id: null, nombre: 'Cobranza' }, ahora, origen: 'automatica' }));
    }
    if (!nuevo) ops.push({ op: 'update', col: 'altasCredencial', id: alta.id, patch: patchAlta });
    return { ops, patchAlta, emitidas: recs.length, provisorias, credTitular: credTitular || null };
  }

  /**
   * Alta desde una Ficha aprobada (evento «ficha.aprobada»): registra el alta y, si la regla del plan ya se
   * cumple (Plan Único y PMO: Ficha Aprobada con QR y aporte validado), la activa en el acto.
   */
  function opsAltaDesdeFicha(db, f, { hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto, usuario = null } = {}) {
    if (!f || !f.afiliadoId) throw falla(409, 'Falta el alta en el padrón.');
    const a = C.titularDe(db, f.afiliadoId);
    if (!a) throw falla(404, 'No se encontró el afiliado de la Ficha.');
    const ya = altaDe(db, a.id);
    if (ya) return { ops: [], alta: ya, activada: false, emitidas: 0, provisorias: [], ya: true };
    const por = quien(usuario || { nombre: 'Aprobación de Ficha' });
    const alta = {
      id: nuevoId('alc'), afiliadoId: a.id, fichaId: f.id, fichaNumero: f.numero || '', unidad: V.unidadDe(f).id, modalidad: f.modalidad || 'directo',
      creadoEn: ahora, creadoPor: por.nombre, cuota: null, activadaEn: null, activadaEl: null, activadaPor: null, motivoActivacion: '',
      provisorias: 0, completaEn: null, robot: {}, enlaces: []
    };
    const ops = [{ op: 'insert', col: 'altasCredencial', rec: alta }];
    const est = estadoAlta(db, alta, hoy);
    if (!est.listo) {
      ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: a.id, accion: 'alta_pendiente', detalle: `${est.falta}. Regla del plan: ${est.regla.texto}.`, por, ahora, origen: 'ficha' }));
      return { ops, alta, activada: false, emitidas: 0, provisorias: [], falta: est.falta };
    }
    const r = opsActivar(db, alta, { hoy, ahora, nuevoId, usuario: por, cuota: normCuota(est.cuotaAuto), nuevo: true });
    Object.assign(alta, r.patchAlta);
    return { ops: ops.concat(r.ops), alta, activada: true, emitidas: r.emitidas, provisorias: r.provisorias };
  }

  /** Confirma la 1.ª cuota (Génesis Híbrido y Directo) y, si ya se cumple la regla, activa el alta. */
  function opsCuota(db, afiliadoId, { fecha = null, medio = '', referencia = '', usuario = null, hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto } = {}) {
    const alta = altaDe(db, afiliadoId);
    if (!alta) throw falla(404, 'Ese afiliado no entró por una Ficha: no tiene un alta pendiente.');
    if (!reglaDe(alta.modalidad).requisitos.includes('cuota')) throw falla(409, 'Su plan no lleva cuota de bolsillo: no hace falta confirmar la 1.ª cuota.');
    if (alta.cuota) throw falla(409, 'La 1.ª cuota ya está confirmada.');
    const f = String(fecha || hoy).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || f > hoy) throw falla(400, 'La fecha de acreditación no puede ser futura.');
    const por = quien(usuario);
    const cuota = { en: f, registradaEn: ahora, por: por.nombre, porId: por.id, medio: String(medio || '').slice(0, 80), referencia: String(referencia || '').trim().slice(0, 80), origen: 'operador', ventaId: null };
    const ops = [
      { op: 'update', col: 'altasCredencial', id: alta.id, patch: { cuota } },
      hist(nuevoId, { afiliadoId, miembroId: afiliadoId, accion: 'cuota_confirmada', detalle: `Acreditada el ${fechaTxt(f)}${cuota.medio ? ` · ${cuota.medio}` : ''}${cuota.referencia ? ` · ${cuota.referencia}` : ''}.`, por, ahora })
    ];
    const alta2 = Object.assign({}, alta, { cuota });
    const est = estadoAlta(db, alta2, hoy);
    const a = C.titularDe(db, afiliadoId);
    if (est.listo && !alta.activadaEn && a && a.estado === 'activo') {
      const r = opsActivar(db, alta2, { hoy, ahora, nuevoId, usuario: { id: null, nombre: 'Alta automática' } });
      return { ops: ops.concat(r.ops), activada: true, alta: Object.assign(alta2, r.patchAlta), provisorias: r.provisorias, falta: '' };
    }
    return { ops, activada: false, alta: alta2, provisorias: [], falta: est.falta };
  }

  /* ---------- Papeles del grupo familiar ---------- */
  function miembroDe(db, afiliadoId, miembroId) {
    const a = C.titularDe(db, afiliadoId);
    if (!a || !C.esPersona(a)) throw falla(404, 'No se encontró el afiliado.');
    const m = C.miembros(a).find((x) => x.miembroId === miembroId);
    if (!m) throw falla(404, 'Ese integrante ya no está en el grupo familiar.');
    return { a, m };
  }

  /**
   * Carga de un papel (desde el enlace seguro o por un operador). archivos: [{ docId, nombre, tipo, tamano, cara }].
   * Del DNI, cada cara reemplaza a la anterior. Completo, queda «Documentación recibida — Pendiente de validar».
   */
  function opsRecibirPapel(db, { afiliadoId, miembroId, papel, archivos = [], origen = 'operador', usuario = null, ahora = new Date().toISOString(), nuevoId = idDefecto }) {
    const { a, m } = miembroDe(db, afiliadoId, miembroId);
    if (m.titular) throw falla(400, 'El titular ya presentó su documentación en la Ficha.');
    const alta = altaDe(db, a.id);
    if (!alta || !alta.activadaEn) throw falla(409, 'La carga de papeles se habilita cuando la credencial del titular está activa.');
    if (!papelesRequeridos(m).includes(papel)) throw falla(400, 'Ese papel no corresponde al vínculo de ese familiar.');
    if (!Array.isArray(archivos) || !archivos.length) throw falla(400, 'Falta el archivo.');
    if (papel === 'dni' && archivos.some((x) => !CARAS[x.cara])) throw falla(400, 'Indicá si la foto es del frente o del dorso del DNI.');
    const reg = papelesDe(db, a.id, m.miembroId).find((p) => p.papel === papel) || null;
    if (reg && reg.estado === 'aprobado') throw falla(409, 'Ese papel ya está aprobado.');
    const por = quien(usuario || { nombre: origen === 'enlace' ? `${`${a.nombre || ''} ${a.apellido || ''}`.trim() || 'Titular'} (titular, enlace seguro)` : 'Operador' });
    const lista = ((reg && reg.archivos) || []).map((x) => Object.assign({}, x));
    archivos.forEach((x) => {
      if (papel === 'dni') lista.forEach((p) => { if (p.vigente !== false && p.cara === x.cara) p.vigente = false; });
      lista.push({ docId: x.docId || null, nombre: String(x.nombre || 'archivo').slice(0, 120), tipo: x.tipo || '', tamano: Number(x.tamano) || 0, cara: papel === 'dni' ? x.cara : null, en: ahora, origen, vigente: true });
    });
    const estado = completa(papel, lista.filter((x) => x.vigente !== false)) ? 'recibido' : 'parcial';
    const detalleArch = archivos.map((x) => (papel === 'dni' ? `${CARAS[x.cara]} del DNI` : x.nombre || PAPELES[papel].corto)).join(', ');
    const patch = {
      estado, archivos: lista.slice(-30), origen, recibidoEn: ahora, recibidoPor: por.nombre,
      observacion: estado === 'recibido' ? '' : (reg && reg.observacion) || '',
      historial: ((reg && reg.historial) || []).concat([{ accion: estado, en: ahora, por: por.nombre, origen, detalle: detalleArch }]).slice(-40)
    };
    const ops = [reg
      ? { op: 'update', col: 'papelesCredencial', id: reg.id, patch }
      : { op: 'insert', col: 'papelesCredencial', rec: Object.assign({ id: nuevoId('pap'), afiliadoId: a.id, miembroId: m.miembroId, papel, validadoEn: null, validadoPor: null }, patch) }];
    const via = origen === 'enlace' ? 'cargado por el afiliado desde el enlace seguro' : 'carga manual por operador';
    ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, accion: 'papel_recibido', detalle: `${PAPELES[papel].nombre} de ${m.nombre} (${detalleArch}): ${via}${estado === 'parcial' ? '. Falta la otra cara.' : '. Pendiente de validar.'}`, por, ahora, origen }));
    return { ops, estado, papelId: reg ? reg.id : ops[0].rec.id };
  }

  /** ¿Con este papel aprobado, el familiar queda con todo? */
  function completoCon(db, a, m, papelAprobado) {
    const ok = new Set(papelesDe(db, a.id, m.miembroId).filter((p) => p.estado === 'aprobado').map((p) => p.papel));
    if (papelAprobado) ok.add(papelAprobado);
    return papelesRequeridos(m).every((id) => ok.has(id));
  }

  /**
   * Aprueba un papel recibido. Si el familiar ya tiene todos, su provisoria pasa al instante a ACTIVA
   * DEFINITIVA (desaparece la cuenta regresiva y el robot deja de reclamarle); si estaba suspendida, se reactiva.
   */
  function opsAprobarPapel(db, { papelId, usuario = null, hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto }) {
    const reg = L(db, 'papelesCredencial').find((p) => p.id === papelId);
    if (!reg) throw falla(404, 'No se encontró ese papel.');
    if (reg.estado === 'aprobado') throw falla(409, 'Ese papel ya está aprobado.');
    if (reg.estado !== 'recibido') throw falla(409, reg.estado === 'parcial' ? 'Falta la otra cara del DNI: todavía no se puede validar.' : 'Ese papel no está pendiente de validar.');
    const { a, m } = miembroDe(db, reg.afiliadoId, reg.miembroId);
    const por = quien(usuario);
    const ops = [
      { op: 'update', col: 'papelesCredencial', id: reg.id, patch: { estado: 'aprobado', validadoEn: ahora, validadoPor: por.nombre, observacion: '', historial: (reg.historial || []).concat([{ accion: 'aprobado', en: ahora, por: por.nombre }]).slice(-40) } },
      hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, accion: 'papel_aprobado', detalle: `${PAPELES[reg.papel].nombre} de ${m.nombre}.`, por, ahora })
    ];
    let definitiva = false;
    let reactivada = false;
    const alta = altaDe(db, a.id);
    if (completoCon(db, a, m, reg.papel)) {
      const cred = C.credencialDe(db, a.id, m.miembroId);
      if (cred && C.esProvisoria(cred)) {
        reactivada = C.estadoEfectivo(db, cred, hoy) === 'suspendida_doc';
        ops.push({ op: 'update', col: 'credenciales', id: cred.id, patch: { tipo: 'definitiva', provisoria: Object.assign({}, cred.provisoria, { definitivaEn: ahora, definitivaPor: por.nombre }) } });
        ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, credencialId: cred.id, accion: reactivada ? 'reactivacion' : 'definitiva', detalle: reactivada ? 'Papeles validados: la credencial suspendida se reactivó como Activa definitiva (token habilitado).' : 'Papeles validados: la credencial provisoria pasó a Activa definitiva.', por, ahora }));
        definitiva = true;
      } else if (!cred && alta && alta.activadaEn) {
        const em = C.opsEmitirMiembros(db, a, { hoy, nuevoId, usuario: por.nombre, miembroIds: [m.miembroId], extra: () => ({ tipo: 'definitiva', altaId: alta.id }) });
        ops.push(...em);
        if (em[0]) ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, credencialId: em[0].rec.id, accion: 'definitiva', detalle: 'Papeles validados: credencial activa definitiva.', por, ahora }));
        definitiva = !!em.length;
      }
      if (alta && !alta.completaEn && C.miembros(a).filter((x) => !x.titular).every((x) => (x.miembroId === m.miembroId ? true : completoCon(db, a, x, null)))) {
        ops.push({ op: 'update', col: 'altasCredencial', id: alta.id, patch: { completaEn: ahora } });
      }
    }
    return { ops, definitiva, reactivada, miembro: m, afiliado: a };
  }

  /** Observa un papel: queda para volver a cargar y el robot le avisa al titular por mail y WhatsApp. */
  function opsObservarPapel(db, { papelId, motivo, detalle = '', usuario = null, ahora = new Date().toISOString(), nuevoId = idDefecto }) {
    const reg = L(db, 'papelesCredencial').find((p) => p.id === papelId);
    if (!reg) throw falla(404, 'No se encontró ese papel.');
    if (!['recibido', 'parcial'].includes(reg.estado)) throw falla(409, reg.estado === 'aprobado' ? 'Ese papel ya está aprobado.' : 'Ese papel no está pendiente de validar.');
    const mot = String(motivo || '').trim().slice(0, 160);
    if (!mot) throw falla(400, 'Indicá el motivo de la observación.');
    const texto = [mot, String(detalle || '').trim().slice(0, 300)].filter(Boolean).join(' — ');
    const { a, m } = miembroDe(db, reg.afiliadoId, reg.miembroId);
    const por = quien(usuario);
    const ops = [
      { op: 'update', col: 'papelesCredencial', id: reg.id, patch: { estado: 'observado', observacion: texto, observadoEn: ahora, observadoPor: por.nombre, archivos: (reg.archivos || []).map((x) => Object.assign({}, x, { vigente: false })), historial: (reg.historial || []).concat([{ accion: 'observado', en: ahora, por: por.nombre, detalle: texto }]).slice(-40) } },
      hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, accion: 'papel_observado', detalle: `${PAPELES[reg.papel].nombre} de ${m.nombre}: ${texto}`, motivo: mot, por, ahora })
    ];
    return { ops, afiliado: a, miembro: m, papel: reg.papel, observacion: texto };
  }

  /* ---------- Alta y baja manual (tilde del legajo) ---------- */
  /**
   * Alta o baja manual de la credencial de un integrante, en cualquier momento y por encima de las reglas
   * automáticas y del plazo de 15 días. Motivo obligatorio. Alta: «Activa» con la etiqueta «Habilitación
   * manual» (si no tenía credencial, se emite). Baja: «Baja manual» y token bloqueado.
   */
  function opsManual(db, { afiliadoId, miembroId, accion, motivo, detalle = '', usuario = null, hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto }) {
    if (!['alta', 'baja'].includes(accion)) throw falla(400, 'Elegí alta o baja.');
    const { a, m } = miembroDe(db, afiliadoId, miembroId);
    const mot = String(motivo || '').trim().slice(0, 120);
    if (!mot) throw falla(400, 'Elegí o escribí el motivo del cambio.');
    const por = quien(usuario);
    const cred = C.credencialDe(db, a.id, m.miembroId);
    const antes = C.estadoEfectivo(db, cred, hoy);
    const manual = { estado: accion, en: ahora, por: por.nombre, porId: por.id, motivo: mot, detalle: String(detalle || '').trim().slice(0, 300) };
    const ops = [];
    let credencialId = cred ? cred.id : null;
    if (accion === 'baja') {
      if (!cred || !C.valida(antes)) throw falla(409, 'La credencial ya figura sin cobertura: no hay nada que dar de baja.');
      ops.push({ op: 'update', col: 'credenciales', id: cred.id, patch: { manual, historialManual: (cred.historialManual || []).concat([manual]).slice(-50) } });
    } else {
      if (cred && C.valida(antes)) throw falla(409, 'La credencial ya está habilitada.');
      if (cred) ops.push({ op: 'update', col: 'credenciales', id: cred.id, patch: { manual, historialManual: (cred.historialManual || []).concat([manual]).slice(-50) } });
      else {
        const alta = altaDe(db, a.id);
        const em = C.opsEmitirMiembros(db, a, { hoy, nuevoId, usuario: por.nombre, miembroIds: [m.miembroId], extra: () => Object.assign({ tipo: 'definitiva', manual, historialManual: [manual] }, alta ? { altaId: alta.id } : {}) });
        if (!em.length) throw falla(409, 'No se pudo emitir la credencial de ese integrante.');
        ops.push(...em);
        credencialId = em[0].rec.id;
      }
    }
    const despues = accion === 'baja' ? 'Baja manual' : 'Activa (habilitación manual)';
    ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: m.miembroId, credencialId, accion: accion === 'baja' ? 'baja_manual' : 'alta_manual', detalle: `${m.nombre}: ${C.etiqueta(antes)} → ${despues}${manual.detalle ? ` · ${manual.detalle}` : ''}`, motivo: mot, por, ahora }));
    return { ops, credencialId, anular: accion === 'baja' && credencialId ? [credencialId] : [], antes, despues };
  }

  /* ---------- Bajas del padrón ARCA/SSS ---------- */
  /** Identifica la baja del padrón (el lote que la trajo) para no ejecutarla dos veces. */
  const refBaja = (a) => String((a && a.bajaPadron && (a.bajaPadron.loteId || a.bajaPadron.lote || a.bajaPadron.en)) || (a && a.baja) || 'baja');
  const bajaEjecutada = (db, a) => L(db, 'historialCredencial').some((h) => h.afiliadoId === a.id && h.accion === 'baja_padron' && h.ref === refBaja(a));
  /** Afiliados dados de baja por el importador (marcados «Pendiente baja de credencial») que esperan la baja de su credencial. */
  const bajasPendientes = (db) => L(db, 'afiliados').filter((a) => a.pendienteBajaCredencial === true && a.estado === 'baja' && !bajaEjecutada(db, a));

  /** Ejecuta la baja de credencial de todo el grupo (token bloqueado al instante), con fecha, usuario y motivo. */
  function opsEjecutarBaja(db, afiliadoId, { motivo = '', usuario = null, ahora = new Date().toISOString(), nuevoId = idDefecto } = {}) {
    const a = C.titularDe(db, afiliadoId);
    if (!a) throw falla(404, 'No se encontró el afiliado.');
    if (!(a.pendienteBajaCredencial === true && a.estado === 'baja')) throw falla(409, 'Ese afiliado no tiene una baja del padrón pendiente.');
    if (bajaEjecutada(db, a)) throw falla(409, 'La baja de esa credencial ya se ejecutó.');
    const por = quien(usuario);
    const bp = a.bajaPadron || {};
    const mot = String(motivo || bp.motivo || a.motivoBaja || 'Baja en el padrón ARCA/SSS').trim().slice(0, 160);
    const ref = refBaja(a);
    const ops = [];
    const creds = C.credencialesDe(db, a.id).filter((c) => c.estado !== 'anulada' && c.estado !== 'baja');
    creds.forEach((c) => {
      ops.push({ op: 'update', col: 'credenciales', id: c.id, patch: { estado: 'baja', baja: { en: ahora, por: por.nombre, porId: por.id, motivo: mot, origen: 'padron', ref } } });
    });
    ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: a.id, accion: 'baja_padron', detalle: `${plural(creds.length, 'credencial dada de baja', 'credenciales dadas de baja')} (titular y grupo familiar)${bp.lote ? ` · lote ${bp.lote}` : ''}${bp.fecha || a.baja ? ` · baja del ${fechaTxt(bp.fecha || a.baja)}` : ''}. Token bloqueado.`, motivo: mot, por, ahora, ref }));
    return { ops, anular: creds.map((c) => c.id), cantidad: creds.length };
  }

  /* ---------- Robot de seguimiento ---------- */
  /** Día del circuito (0 = el de la activación) y fecha de suspensión de las provisorias. */
  function calendario(alta, hoy = fechas.hoy()) {
    const desde = alta.activadaEl || String(alta.activadaEn || '').slice(0, 10) || hoy;
    const dia = Math.max(0, fechas.dias(desde, hoy));
    return { desde, dia, vence: fechas.sumarDias(desde, PROVISORIA_DIAS), quedan: Math.max(0, PROVISORIA_DIAS - dia) };
  }

  /**
   * Barrido automático: activa las altas que ya cumplen su regla (también detecta la 1.ª cuota cobrada),
   * suspende las provisorias que llegaron al día 15 sin papeles validados (token bloqueado) y programa el
   * aviso que toca a cada familia (bienvenida, recordatorio, urgente o suspensión; uno por barrido).
   * Devuelve las operaciones, los tokens a anular y los avisos a mandar.
   */
  function planBarrido(db, { hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto, usuario = null } = {}) {
    const por = quien(usuario || { nombre: 'Robot de seguimiento' });
    const ops = [];
    const activadas = [];
    const suspendidas = [];
    const avisos = [];
    const anular = [];
    L(db, 'altasCredencial').forEach((alta) => {
      const a = C.titularDe(db, alta.afiliadoId);
      if (!a || !C.esPersona(a) || a.estado !== 'activo') return;
      if (!alta.activadaEn) {
        const est = estadoAlta(db, alta, hoy);
        if (!est.listo) return;
        const r = opsActivar(db, alta, { hoy, ahora, nuevoId, usuario: { id: null, nombre: 'Alta automática' }, cuota: normCuota(est.cuotaAuto) });
        ops.push(...r.ops);
        const nueva = Object.assign({}, alta, r.patchAlta);
        activadas.push({ altaId: alta.id, afiliadoId: a.id, provisorias: r.provisorias.length });
        avisos.push({ altaId: alta.id, afiliadoId: a.id, etapa: 'bienvenida', alta: nueva, credenciales: r.ops.filter((o) => o.col === 'credenciales' && o.op === 'insert').map((o) => o.rec) });
        return;
      }
      C.credencialesDe(db, a.id).forEach((c) => {
        if (!C.esProvisoria(c) || c.provisoria.suspendidaEn || c.manual || hoy < c.provisoria.vence) return;
        ops.push({ op: 'update', col: 'credenciales', id: c.id, patch: { provisoria: Object.assign({}, c.provisoria, { suspendidaEn: ahora }) } });
        const m = C.miembros(a).find((x) => x.miembroId === c.miembroId);
        ops.push(hist(nuevoId, { afiliadoId: a.id, miembroId: c.miembroId, credencialId: c.id, accion: 'suspension_doc', detalle: `${m ? m.nombre : 'Familiar'}: pasaron ${PROVISORIA_DIAS} días corridos sin papeles validados. Suspendida y con el token bloqueado.`, por, ahora, origen: 'automatica' }));
        suspendidas.push({ credencialId: c.id, afiliadoId: a.id, miembroId: c.miembroId });
        anular.push(c.id);
      });
      const pend = pendientesRobot(db, a, hoy);
      if (!pend.length) return;
      const { dia } = calendario(alta, hoy);
      const robot = Object.assign({}, alta.robot || {});
      const debida = ETAPAS_ROBOT.slice().reverse().find((e) => dia >= e.dia && !robot[e.id]);
      if (!debida) return;
      // A la familia que le faltan papeles le toca el aviso de la etapa; si solo esperan validación, no se la molesta (salvo la suspensión)
      if (debida.id !== 'suspension' && !pend.some((s) => s.faltan.length)) return;
      ETAPAS_ROBOT.forEach((e) => { if (e.dia < debida.dia && !robot[e.id]) robot[e.id] = 'omitida'; });
      robot[debida.id] = ahora;
      ops.push({ op: 'update', col: 'altasCredencial', id: alta.id, patch: { robot } });
      avisos.push({ altaId: alta.id, afiliadoId: a.id, etapa: debida.id, alta: Object.assign({}, alta, { robot }), dia });
    });
    return { ops, activadas, suspendidas, avisos, anular };
  }

  /** Cola del robot: familias con papeles pendientes, día del circuito y próximo aviso programado. */
  function colaRobot(db, hoy = fechas.hoy()) {
    return L(db, 'altasCredencial').filter((x) => x.activadaEn).map((alta) => {
      const a = C.titularDe(db, alta.afiliadoId);
      if (!a || a.estado !== 'activo') return null;
      const pend = pendientesRobot(db, a, hoy);
      if (!pend.length) return null;
      const cal = calendario(alta, hoy);
      const robot = alta.robot || {};
      const etapas = ETAPAS_ROBOT.map((e) => ({
        id: e.id, nombre: e.nombre, corto: e.corto, dia: e.dia, fecha: fechas.sumarDias(cal.desde, e.dia),
        estado: robot[e.id] === 'omitida' ? 'omitida' : robot[e.id] ? 'enviada' : cal.dia >= e.dia ? 'pendiente' : 'programada',
        enviadaEn: robot[e.id] && robot[e.id] !== 'omitida' ? robot[e.id] : null
      }));
      const proxima = etapas.find((e) => e.estado === 'pendiente' || e.estado === 'programada') || null;
      return { alta, afiliado: a, dia: cal.dia, vence: cal.vence, quedan: cal.quedan, etapas, proxima, pendientes: pend };
    }).filter(Boolean).sort((x, y) => x.quedan - y.quedan);
  }

  /** Lista de papeles para el mensaje: «• Lucía (Hija): DNI frente y dorso; Partida de nacimiento». */
  function listaPapeles(familia) {
    return familia.map((s) => {
      const falta = s.faltan.map((p) => (p.id === 'dni' && p.caras ? `DNI ${p.caras.filter((c) => !c.cargada).map((c) => c.nombre.toLowerCase()).join(' y ') || 'frente y dorso'}` : p.nombre) + (p.estado === 'observado' && p.observacion ? ` (observado: ${p.observacion})` : ''));
      const validando = s.enValidacion.map((p) => p.corto);
      return `• ${s.miembro.nombre} (${s.miembro.parentesco}): ${falta.length ? falta.join('; ') : 'nada por cargar'}${validando.length ? ` · en validación: ${validando.join(', ')}` : ''}`;
    }).join('\n');
  }

  /**
   * Datos del mensaje de una etapa para la familia (destinatario: el titular). `familia` sale de
   * pendientesRobot; en la bienvenida también van los familiares que ya quedaron definitivos.
   */
  function datosMensaje(db, alta, etapa, { hoy = fechas.hoy(), enlace = '', empresa = 'Tu prepaga', observado = null } = {}) {
    const a = C.titularDe(db, alta.afiliadoId);
    const cal = calendario(alta, hoy);
    const credT = C.credencialDe(db, a.id, a.id);
    const familia = pendientesRobot(db, a, hoy);
    return { etapa, titular: a, empresa, enlace, vence: cal.vence, quedan: cal.quedan, numero: credT ? credT.numero : '', familia, observado, papeles: familia.map((s) => ({ miembroId: s.miembro.miembroId, nombre: s.miembro.nombre, faltan: s.faltan.map((p) => p.id), enValidacion: s.enValidacion.map((p) => p.id) })) };
  }

  /** Mensaje (mail + plantilla de WhatsApp) de cada etapa del robot y del aviso de papel observado. */
  function mensajeRobot(etapa, { titular = {}, empresa = 'Tu prepaga', enlace = '', vence = '', quedan = 0, numero = '', familia = [], observado = null }) {
    const nombre = String(titular.nombre || '').trim() || 'afiliado/a';
    const lista = listaPapeles(familia);
    const link = enlace || 'el enlace seguro que te mandamos';
    const hasta = fechaTxt(vence);
    const firma = `\n\n${empresa}`;
    const cargar = `Cargalos acá, sin usuario ni clave (solo te pedimos tu DNI): ${link}`;
    let asunto;
    let texto;
    let plantilla;
    let parametros;
    if (etapa === 'bienvenida') {
      asunto = `¡Bienvenido/a a ${empresa}! Tu credencial digital ya está activa`;
      texto = `Hola ${nombre}:\n\n¡Te damos la bienvenida! Tu credencial digital ya está activa${numero ? ` (N.º ${numero})` : ''}: la ves en la App del afiliado y sirve para atenderte desde hoy.`
        + (familia.length ? `\n\nTu grupo familiar tiene credenciales PROVISORIAS válidas por 15 días corridos (hasta el ${hasta}). Para que pasen a definitivas, necesitamos estos papeles:\n${lista}\n\n${cargar}\n\nSi no los recibimos y validamos antes del ${hasta}, las credenciales provisorias se suspenden.` : '\n\nTu grupo familiar no tiene papeles pendientes.')
        + firma;
      plantilla = 'credencial_bienvenida';
      parametros = [nombre, numero || '-', familia.length ? hasta : '-', familia.length ? link : '-'];
    } else if (etapa === 'recordatorio') {
      asunto = `Recordatorio: faltan papeles de tu grupo familiar · ${empresa}`;
      texto = `Hola ${nombre}:\n\nTodavía faltan estos papeles para que las credenciales provisorias de tu grupo familiar pasen a definitivas:\n${lista}\n\nQuedan ${plural(quedan, 'día', 'días')}: se suspenden el ${hasta}. ${cargar}${firma}`;
      plantilla = 'credencial_papeles_recordatorio';
      parametros = [nombre, String(quedan), hasta, link];
    } else if (etapa === 'urgente') {
      asunto = `Urgente: en ${plural(quedan, 'día', 'días')} se suspenden las credenciales provisorias · ${empresa}`;
      texto = `Hola ${nombre}:\n\nURGENTE: en ${plural(quedan, 'día', 'días')} (el ${hasta}) se suspenden las credenciales provisorias de tu grupo familiar porque faltan estos papeles:\n${lista}\n\n${cargar}${firma}`;
      plantilla = 'credencial_papeles_urgente';
      parametros = [nombre, String(quedan), hasta, link];
    } else if (etapa === 'suspension') {
      asunto = `Se suspendieron las credenciales provisorias de tu grupo familiar · ${empresa}`;
      texto = `Hola ${nombre}:\n\nPasaron 15 días corridos sin que pudiéramos validar estos papeles, así que las credenciales provisorias se suspendieron y por ahora no sirven para atenderse:\n${lista}\n\nApenas los cargues y los validemos, se reactivan: ${link}${firma}`;
      plantilla = 'credencial_suspendida_documentacion';
      parametros = [nombre, link];
    } else {
      const o = observado || {};
      asunto = `Hay que volver a cargar un papel de tu grupo familiar · ${empresa}`;
      texto = `Hola ${nombre}:\n\nRevisamos los papeles que cargaste y hay que volver a cargar:\n• ${o.papel || 'Un papel'} de ${o.miembro || 'tu familiar'}: ${o.motivo || 'no se pudo validar'}.\n\n${hasta && quedan > 0 ? `Tenés tiempo hasta el ${hasta}. ` : ''}Cargalo de nuevo acá (solo te pedimos tu DNI): ${link}${firma}`;
      plantilla = 'credencial_papel_observado';
      parametros = [nombre, o.miembro || '-', o.papel || '-', o.motivo || '-', link];
    }
    return { asunto, texto, whatsapp: { plantilla, parametros } };
  }

  /**
   * Lo que ve el titular en la página del enlace seguro (sin usuario ni clave): solo los familiares con papeles
   * sin aprobar y, de cada uno, los casilleros que faltan (o que esperan la validación de Credenciales).
   */
  function vistaEnlace(db, alta, { hoy = fechas.hoy(), empresa = 'Tu prepaga' } = {}) {
    const a = C.titularDe(db, alta.afiliadoId);
    const cal = calendario(alta, hoy);
    const familia = a ? situacionFamilia(db, a, hoy).filter((s) => s.papeles.some((p) => p.estado !== 'aprobado')) : [];
    return {
      empresa,
      titular: String((a && a.nombre) || '').trim().split(' ')[0] || 'Titular',
      vence: cal.vence, quedan: cal.quedan,
      familia: familia.map((s) => ({
        miembroId: s.miembro.miembroId, nombre: s.miembro.nombre, parentesco: s.miembro.parentesco,
        suspendida: s.estado === 'suspendida_doc', dias: s.provisoria ? s.provisoria.dias : null,
        papeles: s.papeles.filter((p) => p.estado !== 'aprobado').map((p) => ({ id: p.id, nombre: p.nombre, estado: p.estado, texto: (ESTADO_PAPEL[p.estado] || {}).texto || p.estado, caras: p.caras, observacion: p.observacion }))
      }))
    };
  }

  /* ---------- Avisos del robot (mail + WhatsApp) ---------- */
  const mascara = (canal, x) => (canal === 'email' ? String(x).trim().replace(/^(.).*(@.*)$/, '$1•••$2') : `+54 9 •••• ${String(x).replace(/\D/g, '').slice(-4)}`);
  /** Destinos del titular por canal (el real solo lo usa el servidor para mandar; se guarda enmascarado). */
  function destinosAviso(a, canales = { email: true, whatsapp: true }) {
    const out = [];
    if (canales.email !== false) out.push({ canal: 'email', real: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(a.email || '').trim()) ? String(a.email).trim() : '' });
    if (canales.whatsapp !== false) { const d = String(a.telefono || a.celular || '').replace(/\D/g, ''); out.push({ canal: 'whatsapp', real: d.length >= 10 ? d : '' }); }
    return out.map((x) => Object.assign(x, { destino: x.real ? mascara(x.canal, x.real) : '' }));
  }
  /**
   * Registros de aviso de una etapa (uno por canal), con los papeles reclamados a cada familiar. Quedan en
   * «avisosCredencial» marcados como del robot; el servidor los manda y la demostración los simula.
   */
  function avisosEtapa(db, alta, etapa, { hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId = idDefecto, canales = { email: true, whatsapp: true }, observado = null, empresa = 'Tu prepaga', enlace = '' } = {}) {
    const a = C.titularDe(db, alta.afiliadoId);
    if (!a) return { avisos: [], mensaje: null, destinos: [] };
    const datos = datosMensaje(db, alta, etapa, { hoy, enlace, empresa, observado });
    const mensaje = mensajeRobot(etapa, datos);
    const credencialIds = (etapa === 'bienvenida' ? C.credencialesDe(db, a.id).filter((c) => c.estado !== 'anulada') : datos.familia.map((s) => s.credencial).filter(Boolean)).map((c) => c.id);
    const destinos = destinosAviso(a, canales);
    const avisos = destinos.map((d) => ({
      id: nuevoId('avi'), robot: true, tipo: etapa, etapaNombre: ETAPA_NOMBRE[etapa] || etapa, canal: d.canal, afiliadoId: a.id, altaId: alta.id, credencialIds,
      destino: d.destino, asunto: mensaje.asunto, papeles: datos.papeles, observado: observado || null,
      estado: d.real ? 'pendiente' : 'sin_destino', detalle: d.real ? '' : d.canal === 'email' ? 'El titular no tiene email cargado.' : 'El titular no tiene un celular válido para WhatsApp.',
      mensajeId: '', intentos: d.real ? 0 : 1, fecha: ahora, ultimoIntento: d.real ? null : ahora
    }));
    return { avisos, mensaje, destinos };
  }
  /** «Lucía: DNI · Mateo: DNI, Partida de nacimiento» (para el historial de envíos). */
  const textoPapeles = (papeles) => (papeles || []).filter((p) => (p.faltan || []).length || (p.enValidacion || []).length).map((p) => `${String(p.nombre || '').split(' ')[0]}: ${(p.faltan || []).map((id) => (PAPELES[id] || {}).corto || id).join(', ') || 'en validación'}`).join(' · ');

  /* ---------- Cobertura y Padrón General ---------- */
  /** Cobertura de una persona (titular o familiar) para Prestaciones, Telemedicina y Liquidaciones. */
  function coberturaPersona(db, a, miembroId, hoy = fechas.hoy()) {
    if (!a) return C.coberturaDe(db, null, hoy);
    const cred = C.credencialDe(db, a.id, miembroId);
    if (cred) return C.coberturaDe(db, cred, hoy);
    const alta = altaDe(db, a.id);
    if (alta && !alta.activadaEn && a.estado === 'activo') return { clave: 'pendiente', texto: 'Pendiente de alta', tono: 'gris', habilitado: false, manual: false, detalle: estadoAlta(db, alta, hoy).falta };
    if (a.estado === 'baja') return { clave: 'baja', texto: 'Baja', tono: 'rojo', habilitado: false, manual: false, detalle: '' };
    return C.coberturaDe(db, null, hoy);
  }
  const nombreUnidad = (a) => ((V.UNIDADES[V.idUnidad(a && a.unidad)] || V.UNIDADES.care).nombre);

  /**
   * ¿La credencial de esta persona la deja sin prestaciones? Solo los tres rojos del Padrón General:
   * suspendida por documentación vencida, baja manual (tilde) o baja. null si puede atenderse (o si
   * todavía no tiene credencial: eso no bloquea, porque el afiliado puede ser anterior al circuito).
   */
  function bloqueoPrestaciones(db, a, miembroId, hoy = fechas.hoy()) {
    if (!a) return null;
    const cred = C.credencialDe(db, a.id, miembroId || a.id);
    if (!cred) return null;
    const e = C.estadoEfectivo(db, cred, hoy);
    if (e === 'suspendida_doc') return { clave: 'suspendida_doc', texto: 'Suspendido — falta documentación' };
    if (e === 'baja_manual') return { clave: 'baja_manual', texto: 'Baja manual' };
    if (e === 'baja') return { clave: 'baja', texto: 'Baja' };
    return null;
  }

  /**
   * Cobertura de quien pide una prestación (Autorizaciones, Prestacional): con las filas del Padrón General
   * ya calculadas por el servidor si las hay (roles sin Afiliados) o calculada con los datos del padrón.
   */
  function coberturaDeCaso(db, afiliadoId, miembroId, hoy = fechas.hoy()) {
    if (!afiliadoId) return null;
    const mid = miembroId || afiliadoId;
    if (Array.isArray(db && db.padronCobertura)) {
      const f = db.padronCobertura.find((x) => x.afiliadoId === afiliadoId && x.miembroId === mid);
      return f ? f.cobertura : null;
    }
    const a = C.titularDe(db, afiliadoId);
    return a ? coberturaPersona(db, a, mid, hoy) : null;
  }

  /** Padrón General: una fila por persona (titular y familiares) con su cobertura. */
  function padronGeneral(db, hoy = fechas.hoy()) {
    const filas = [];
    L(db, 'afiliados').filter((a) => C.esPersona(a)).forEach((a) => {
      const p = C.plan(db, a);
      C.miembros(a).forEach((m) => {
        const cred = C.credencialDe(db, a.id, m.miembroId);
        if (a.estado !== 'activo' && !cred) return;
        filas.push({
          afiliadoId: a.id, miembroId: m.miembroId, numeroAfiliado: a.numero || '', titular: m.titular, titularNombre: `${a.apellido || ''}, ${a.nombre || ''}`.replace(/^, |, $/g, ''),
          nombre: m.nombre, dni: m.dni || '', parentesco: m.parentesco, unidad: nombreUnidad(a), plan: p ? p.nombre : '', estadoPadron: a.estado,
          credencial: cred ? cred.numero : '', cobertura: coberturaPersona(db, a, m.miembroId, hoy)
        });
      });
    });
    return filas;
  }

  /**
   * Padrón General para los roles que no tienen Afiliados: Prestacional lo recibe completo (filas ya
   * calculadas, con la cobertura de cada persona) y Telemedicina, solo con los pacientes de su cola.
   * Los roles con Comercial lo calculan en el navegador con los datos que ya tienen (devuelve null).
   */
  function padronParaRol(db, modulos = [], hoy = fechas.hoy()) {
    const mods = Array.isArray(modulos) ? modulos : [];
    if (mods.includes('comercial')) return null;
    if (mods.includes('prestacional')) return padronGeneral(db, hoy);
    if (mods.includes('telemedicina')) {
      const pares = new Set(L(db, 'consultasTele').filter((c) => !c.servicio || c.servicio === 'humano').map((c) => `${c.afiliadoId}|${c.pacienteId}`));
      return padronGeneral(db, hoy).filter((f) => pares.has(`${f.afiliadoId}|${f.miembroId}`));
    }
    return null;
  }

  /**
   * Requisitos de cada alta para quien ve Credenciales sin las Fichas o sin Finanzas (el área operativa de
   * Credenciales, Contable, Legales, Consulta; Comercial, sin las cobranzas): se mandan ya calculados, solo
   * lo que dice cada requisito (cumplido, cuándo, quién y un detalle), sin el resto de la Ficha.
   * null si el rol no ve el módulo o tiene todo para calcularlos.
   */
  function requisitosParaRol(db, { modulos = [], ve = false } = {}, hoy = fechas.hoy()) {
    const mods = Array.isArray(modulos) ? modulos : [];
    if (!ve || (mods.includes('ventas') && mods.includes('finanzas'))) return null;
    const out = {};
    L(db, 'altasCredencial').forEach((alta) => { out[alta.id] = requisitosDe(db, alta, hoy); });
    return out;
  }

  /** ¿Por qué el titular está habilitado o qué le falta? (indicador del listado). */
  function indicadorTitular(db, a, hoy = fechas.hoy()) {
    const alta = altaDe(db, a.id);
    const cred = C.credencialDe(db, a.id, a.id);
    const cob = coberturaPersona(db, a, a.id, hoy);
    if (cred && cred.manual) return { ok: cob.habilitado, texto: cob.habilitado ? `Habilitación manual: ${cred.manual.motivo}` : `Baja manual: ${cred.manual.motivo}`, tono: cob.habilitado ? 'verde' : 'rojo' };
    if (alta && !alta.activadaEn) { const e = estadoAlta(db, alta, hoy); return { ok: false, texto: a.estado === 'activo' ? e.falta : `Afiliado ${a.estado}`, tono: 'ambar' }; }
    if (alta) return { ok: cob.habilitado, texto: cob.habilitado ? alta.motivoActivacion || reglaDe(alta.modalidad).habilitado : cob.texto, tono: cob.habilitado ? 'verde' : 'rojo' };
    if (!cred) return { ok: false, texto: a.estado === 'activo' ? 'Credencial sin emitir (alta anterior al circuito de Fichas)' : cob.texto, tono: 'gris' };
    return { ok: cob.habilitado, texto: cob.habilitado ? 'Habilitado: credencial emitida desde el padrón' : cob.texto, tono: cob.habilitado ? 'verde' : 'rojo' };
  }

  /** Números para las tarjetas del módulo. */
  function resumen(db, hoy = fechas.hoy()) {
    const creds = L(db, 'credenciales').filter((c) => c.estado !== 'anulada');
    const est = creds.map((c) => ({ c, e: C.estadoEfectivo(db, c, hoy) }));
    const prov = est.filter((x) => x.e === 'provisoria');
    return {
      altasPendientes: L(db, 'altasCredencial').filter((x) => !x.activadaEn && (C.titularDe(db, x.afiliadoId) || {}).estado === 'activo').length,
      provisorias: prov.length,
      provisoriasPorVencer: prov.filter((x) => C.diasProvisoria(x.c, hoy) <= 3).length,
      suspendidasDoc: est.filter((x) => x.e === 'suspendida_doc').length,
      papelesPorValidar: L(db, 'papelesCredencial').filter((p) => p.estado === 'recibido').length,
      bajasPendientes: bajasPendientes(db).length,
      habilitacionesManuales: est.filter((x) => x.c.manual && x.c.manual.estado === 'alta' && x.e === 'activa').length,
      bajasManuales: est.filter((x) => x.e === 'baja_manual').length
    };
  }

  /* ---------- Simulador ---------- */
  /**
   * Solo para el simulador: adelanta el reloj del circuito N días (corre hacia atrás la fecha de activación
   * y la de las provisorias). Con 'vencimiento', lleva cada familia al día 15. Después conviene un barrido.
   */
  function opsSimularDias(db, dias, { altaIds = null, hoy = fechas.hoy() } = {}) {
    const ops = [];
    L(db, 'altasCredencial').filter((x) => x.activadaEn && (!altaIds || altaIds.includes(x.id))).forEach((alta) => {
      const cal = calendario(alta, hoy);
      const n = dias === 'vencimiento' ? Math.max(0, PROVISORIA_DIAS - cal.dia) : Math.max(0, Math.min(60, Number(dias) || 0));
      if (!n) return;
      ops.push({ op: 'update', col: 'altasCredencial', id: alta.id, patch: { activadaEl: fechas.sumarDias(cal.desde, -n) } });
      C.credencialesDe(db, alta.afiliadoId).forEach((c) => {
        if (!C.esProvisoria(c)) return;
        ops.push({ op: 'update', col: 'credenciales', id: c.id, patch: { provisoria: Object.assign({}, c.provisoria, { desde: fechas.sumarDias(c.provisoria.desde, -n), vence: fechas.sumarDias(c.provisoria.vence, -n) }) } });
      });
    });
    return { ops };
  }

  /** Para la tarjeta: «Provisoria · Faltan 9 días». */
  const textoProvisoria = (dias) => (dias == null ? 'Provisoria' : dias <= 0 ? 'Provisoria · vence hoy' : `Provisoria · ${dias === 1 ? 'Falta 1 día' : `Faltan ${dias} días`}`);

  return {
    PROVISORIA_DIAS, ETAPAS_ROBOT, ETAPA_NOMBRE, PAPELES, PAPELES_DE_FICHA, CARAS, papelVinculo, papelesRequeridos, REQUISITOS, REGLAS, reglaDe,
    MOTIVOS_MANUAL, MOTIVOS_OBSERVACION, MEDIOS_CUOTA, ACCIONES, ESTADO_PAPEL,
    altaDe, altaPorId, fichaDe, papelesDe, historialDe, cuotaCobrada, requisitosDe, estadoAlta,
    vigentes, completa, situacionMiembro, situacionFamilia, pendientesRobot,
    opsActivar, opsAltaDesdeFicha, opsCuota, opsRecibirPapel, opsAprobarPapel, opsObservarPapel, opsManual,
    refBaja, bajaEjecutada, bajasPendientes, opsEjecutarBaja,
    calendario, planBarrido, colaRobot, listaPapeles, datosMensaje, mensajeRobot, destinosAviso, avisosEtapa, textoPapeles, vistaEnlace,
    coberturaPersona, padronGeneral, padronParaRol, requisitosParaRol, indicadorTitular, resumen, opsSimularDias, textoProvisoria, nombreUnidad,
    bloqueoPrestaciones, coberturaDeCaso
  };
});
