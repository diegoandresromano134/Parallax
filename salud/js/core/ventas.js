/* ==========================================================================
   Sistema de Gestión en Salud · Módulo Comercial: Fichas (núcleo)
   ---------------------------------------------------------------------------
   La «Ficha» es la solicitud de alta de un titular que carga el broker. Este
   núcleo tiene las reglas; lo usan el servidor (que las hace cumplir) y el
   navegador (demostración y pantallas):
   · Unidades de negocio y planes, cada uno con su contrato:
       Care Salud: Plan Único (PMO, solo aportes · RENAS), Génesis Híbrido
       (aportes RENAS + diferencia de bolsillo por edad) y Génesis Directo
       (prepago puro · RENEM). Celsius y MIC: Contrato PMO (aportes · RENAS).
   · Máquina de estados en 4 etapas, con enrutamiento según el plan:
       1 Ingresada / Administración de Auditoría (documentos y aportes)
       2 Auditoría telefónica y/o contrato + DDJJ firmados por el afiliado
       3 Auditoría Médica: sello (hash) de la auditora y aprobación con hash
         del Médico Auditor, o el override del Administrador Principal
       4 Vuelta a Administración: QR de ARCA (no en el Directo) y cierre.
     Observada (amarillo) y Rechazada (rojo) con motivos de un catálogo.
   · Cada cambio de estado queda en el registro de auditoría y genera el
     aviso del bot para el chat privado del broker.
   · Lista negra: una Ficha Rechazada manda el CUIT del titular y el DNI de
     todo el grupo a la lista; se bloquea cualquier Ficha futura con esos
     datos (también el DNI que está adentro de un CUIT).
   · Pre-dictamen interno (la IA lee CODEM, sábana, DDJJ y DNI) y cruce del
     DNI leído contra lo que tipeó el broker (eso sí lo ve el broker).
   · SLA por estado, mensaje del QR de ARCA con el aviso condicional de la
     Clave Fiscal y documento canónico con la cadena de firmas.
   Sirve en el navegador (SALUD.ventas) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./firmas.js'), require('./credenciales.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.ventas = factory(root.SALUD.calculos, root.SALUD.firmas, root.SALUD.credenciales);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, F, C) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const dig = (s) => String(s || '').replace(/\D/g, '');
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const pesos = (n) => `$ ${Math.round(num(n)).toLocaleString('es-AR')}`;
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const falla = (status, message) => Object.assign(new Error(message), { status });
  const nombreDe = (p) => [p && p.nombre, p && p.apellido].filter(Boolean).join(' ');

  /* ---------- Unidades de negocio y modalidades ---------- */
  const UNIDADES = {
    care: { id: 'care', nombre: 'Care Salud', modalidades: ['unico', 'hibrido', 'directo'] },
    celsius: { id: 'celsius', nombre: 'Celsius', modalidades: ['pmo'] },
    mic: { id: 'mic', nombre: 'MIC', modalidades: ['pmo'] }
  };
  /**
   * Cada modalidad define el recorrido: llamada (auditoría telefónica), contrato (contrato + DDJJ
   * que firma el afiliado) y traspaso (QR de ARCA en la etapa 4). El Directo no lleva QR.
   */
  const MODALIDADES = {
    unico: { id: 'unico', nombre: 'Plan Único (PMO · solo aportes)', corto: 'Plan Único', registro: 'RENAS', aportes: true, bolsillo: false, llamada: true, contrato: false, traspaso: true, descripcion: 'Solo aportes de ley (RENAS): cobertura PMO, sin cuota de bolsillo ni contrato comercial.' },
    hibrido: { id: 'hibrido', nombre: 'Plan Génesis Híbrido (RENAS + bolsillo)', corto: 'Génesis Híbrido', registro: 'RENAS', aportes: true, bolsillo: true, llamada: true, contrato: true, traspaso: true, descripcion: 'Aportes (RENAS) más la diferencia de bolsillo según la categoría de edad.' },
    directo: { id: 'directo', nombre: 'Plan Génesis Directo (prepago · RENEM)', corto: 'Génesis Directo', registro: 'RENEM', aportes: false, bolsillo: true, llamada: false, contrato: true, traspaso: false, descripcion: 'Prepago puro (RENEM): 100 % de bolsillo, sin aportes.' },
    pmo: { id: 'pmo', nombre: 'Contrato PMO (aportes · RENAS)', corto: 'PMO', registro: 'RENAS', aportes: true, bolsillo: false, llamada: true, contrato: true, traspaso: true, descripcion: 'Cobertura PMO con los aportes de ley y Contrato PMO de la unidad.' }
  };
  const unidadDe = (f) => UNIDADES[f && f.unidad] || UNIDADES.care;
  const modalidadDe = (f) => MODALIDADES[f && f.modalidad] || MODALIDADES.directo;
  /** «Care Salud · Génesis Híbrido», «Celsius · PMO». */
  const planCorto = (f) => `${unidadDe(f).nombre} · ${modalidadDe(f).corto}`;
  const VINCULOS = ['Cónyuge', 'Concubino/a', 'Hijo/a', 'Hijo/a del cónyuge', 'Menor a cargo', 'Otro'];
  const NACIONALIDADES = ['Argentina', 'Boliviana', 'Brasileña', 'Chilena', 'Colombiana', 'Paraguaya', 'Peruana', 'Uruguaya', 'Venezolana', 'Otra'];

  /* ---------- Contratos por unidad y plan ---------- */
  const CLAUSULAS_COMUNES = [
    'Preexistencias: se declaran en la DDJJ de salud y no son motivo de rechazo; la Superintendencia de Servicios de Salud puede autorizar valores diferenciales (Ley 26.682, art. 10).',
    'Falsedad: ocultar o falsear datos de la declaración jurada de salud es causa de rescisión.',
    'Datos personales: los datos de salud se tratan con confidencialidad y solo para la prestación del servicio (Ley 25.326).',
    'Firma electrónica: el Afiliado firma con un código enviado a su celular o email y su trazo; se registran la IP, el dispositivo, la fecha y hora y la huella (hash) de este documento.'
  ];
  const CLAUSULAS_APORTES = [
    'Aportes: la Entidad recibe los aportes y contribuciones de ley derivados por la opción de cambio (Ley 23.660 y Decreto 504/98), inscripta en el RENAS.',
    'Opción de cambio: el traspaso se gestiona ante ARCA y la Superintendencia de Servicios de Salud; el Afiliado recibe el QR de ARCA para completarlo.'
  ];
  const PLANTILLAS_CONTRATO = {
    'care:hibrido': { id: 'care-genesis-hibrido', titulo: 'Contrato de adhesión · Plan Génesis Híbrido', registro: 'RENAS', clausulas: ['Cobertura: Programa Médico Obligatorio más las prestaciones de la cartilla Génesis.'].concat(CLAUSULAS_APORTES, ['Cuota de bolsillo: la diferencia entre el valor del plan, según la categoría de edad de cada integrante, y los aportes derivados. Se actualiza con los aumentos que autoriza la Superintendencia.', 'Rescisión: el Afiliado puede rescindir en cualquier momento, sin penalidad, avisando con 30 días de anticipación. La Entidad solo puede rescindir por falta de pago de tres cuotas consecutivas o por falsedad en la DDJJ (Ley 26.682).'], CLAUSULAS_COMUNES) },
    'care:directo': { id: 'care-genesis-directo', titulo: 'Contrato de adhesión · Plan Génesis Directo', registro: 'RENEM', clausulas: ['Cobertura: Programa Médico Obligatorio más las prestaciones de la cartilla Génesis.', 'Modalidad: prepago puro, inscripto en el RENEM. El Afiliado paga la cuota completa, según la categoría de edad de cada integrante, por el medio de pago elegido; no hay derivación de aportes.', 'Aumentos: solo los que autoriza la Superintendencia de Servicios de Salud (Ley 26.682, art. 17).', 'Rescisión: el Afiliado puede rescindir en cualquier momento, sin penalidad, avisando con 30 días de anticipación. La Entidad solo puede rescindir por falta de pago de tres cuotas consecutivas o por falsedad en la DDJJ (Ley 26.682).'].concat(CLAUSULAS_COMUNES) },
    'celsius:pmo': { id: 'celsius-pmo', titulo: 'Contrato PMO · Celsius', registro: 'RENAS', clausulas: ['Cobertura: Programa Médico Obligatorio vigente (Resolución 201/2002 MS y sus actualizaciones).'].concat(CLAUSULAS_APORTES, ['Cuota: sin cuota de bolsillo; los aportes cubren el PMO.'], CLAUSULAS_COMUNES) },
    'mic:pmo': { id: 'mic-pmo', titulo: 'Contrato PMO · MIC', registro: 'RENAS', clausulas: ['Cobertura: Programa Médico Obligatorio vigente (Resolución 201/2002 MS y sus actualizaciones).'].concat(CLAUSULAS_APORTES, ['Cuota: sin cuota de bolsillo; los aportes cubren el PMO.'], CLAUSULAS_COMUNES) }
  };
  /** Plantilla de contrato de la Ficha (null si el plan no lleva contrato, como el Plan Único). Dirección puede reemplazarla en config.ventas.plantillas. */
  function plantillaContrato(f, db) {
    if (!modalidadDe(f).contrato) return null;
    const clave = `${unidadDe(f).id}:${modalidadDe(f).id}`;
    const base = PLANTILLAS_CONTRATO[clave];
    const propia = (((db || {}).config || {}).ventas || {}).plantillas;
    return base ? Object.assign({ clave, unidad: unidadDe(f).nombre }, base, (propia && propia[clave]) || {}) : null;
  }

  /** Edad a una fecha (acepta edad declarada si no hay fecha de nacimiento). */
  const edadDe = (p, hoy) => (p && p.nacimiento ? fechas.edad(p.nacimiento, hoy) : p && p.edad != null && p.edad !== '' ? num(p.edad) : null);
  const personasDe = (f) => [Object.assign({ vinculo: 'Titular', titular: true, clave: 'titular' }, f.titular || {})].concat((f.familiares || []).map((x) => Object.assign({ titular: false, clave: x.id }, x)));
  function precioFranja(plan, edad) {
    const fr = (plan && plan.precios) || [];
    const x = fr.find((p) => edad != null && edad >= num(p.desde) && edad <= (p.hasta === '' || p.hasta == null ? 200 : num(p.hasta)));
    return num(x ? x.precio : plan && plan.precioBase);
  }
  /**
   * Cotización por categoría de edad y modalidad.
   * Único y PMO: cubre el aporte (bolsillo 0). Híbrido: bolsillo = precio − aportes (mínimo 0). Directo: todo de bolsillo.
   */
  function cotizar(db, f, hoy = fechas.hoy()) {
    const m = modalidadDe(f);
    const plan = L(db, 'planes').find((p) => p.id === f.planId);
    const detalle = personasDe(f).map((p) => { const edad = edadDe(p, hoy); return { nombre: nombreDe(p), vinculo: p.vinculo, edad, precio: r2(precioFranja(plan, edad)) }; });
    const capitas = detalle.length;
    const precio = r2(detalle.reduce((s, d) => s + d.precio, 0));
    const aportes = m.aportes ? r2(num((f.laboral || {}).aportePerCapita) * capitas) : 0;
    const bolsillo = !m.bolsillo ? 0 : m.aportes ? r2(Math.max(0, precio - aportes)) : precio;
    const avisos = [];
    if (m.aportes && !num((f.laboral || {}).aportePerCapita)) avisos.push('Falta el aporte per cápita.');
    if (!m.bolsillo && precio && aportes < precio) avisos.push(`Los aportes (${pesos(aportes)}) no alcanzan el valor de referencia del plan (${pesos(precio)})${unidadDe(f).id === 'care' ? ': conviene el Génesis Híbrido' : ''}.`);
    if (plan && plan.modalidad && plan.modalidad !== m.id) avisos.push(`El plan «${plan.nombre}» es de otra modalidad.`);
    if (plan && plan.unidad && plan.unidad !== unidadDe(f).id) avisos.push(`El plan «${plan.nombre}» es de otra unidad de negocio.`);
    return { modalidad: m.id, unidad: unidadDe(f).id, plan: plan ? plan.nombre : '', detalle, capitas, precio, aportes, bolsillo, avisos };
  }

  /* ---------- Documentos ---------- */
  /** `permanente`: queda en el legajo y nadie lo puede borrar ni sobrescribir (las versiones nuevas se suman). */
  const TIPOS_DOC = {
    dni_frente: { nombre: 'DNI del titular · frente', ia: true },
    dni_dorso: { nombre: 'DNI del titular · dorso', ia: true },
    dni: { nombre: 'DNI del titular (frente y dorso)', ia: true },
    dni_familiar: { nombre: 'DNI de los familiares', ia: true },
    partida: { nombre: 'Partidas (nacimiento, matrimonio o convivencia)' },
    codem: { nombre: 'CODEM', ia: true },
    sabana: { nombre: 'Sábana de aportes', ia: true },
    cdil: { nombre: 'CDIL', ia: true },
    cert_negativa: { nombre: 'Certificación negativa', ia: true },
    ddjj: { nombre: 'DDJJ de salud en papel (escaneada)', ia: true },
    consentimiento: { nombre: 'Audio o video de respaldo', multimedia: true },
    grabacion_auditoria: { nombre: 'Grabación de la auditoría telefónica', multimedia: true, interno: true, permanente: true },
    contrato: { nombre: 'Contrato', generado: true, permanente: true },
    ddjj_firmada: { nombre: 'DDJJ de salud', generado: true, permanente: true },
    formulario_traspaso: { nombre: 'Formulario de traspaso con QR', generado: true, permanente: true },
    qr_arca: { nombre: 'QR de ARCA', interno: true, permanente: true },
    comprobante_traspaso: { nombre: 'Constancia de la opción de cambio' },
    otro: { nombre: 'Otro documento' }
  };
  const esPermanente = (d) => !!d && (!!(TIPOS_DOC[d.tipo] || {}).permanente || /^evidencia/.test(d.tipo));
  /** Qué documentos pide cada Ficha según la modalidad y el grupo familiar. */
  function requeridos(f) {
    const m = modalidadDe(f);
    const r = ['dni_frente', 'dni_dorso', 'consentimiento'];
    if ((f.familiares || []).length) r.push('dni_familiar', 'partida');
    if (m.aportes) r.push('codem', 'sabana', 'cdil', 'cert_negativa');
    return r;
  }
  const vigente = (d) => !d.eliminado && d.vigente !== false;
  const docsDe = (f, tipo) => (f.documentos || []).filter((d) => d.tipo === tipo && vigente(d));
  const faltantes = (f) => requeridos(f).filter((t) => !docsDe(f, t).length);

  /* ---------- CUIT ---------- */
  function cuitValido(c) {
    const d = dig(c);
    if (d.length !== 11) return false;
    const ps = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const s = ps.reduce((a, p, i) => a + p * Number(d[i]), 0);
    let v = 11 - (s % 11);
    if (v === 11) v = 0;
    if (v === 10) v = 9;
    return v === Number(d[10]);
  }
  const dniDeCuit = (c) => { const d = dig(c); return d.length === 11 ? String(Number(d.slice(2, 10))) : ''; };
  const dniNorm = (d) => { const x = dig(d); return x ? String(Number(x)) : ''; };
  const formatoCuit = (c) => { const d = dig(c); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d[10]}` : String(c || ''); };

  /* ---------- Lista negra ---------- */
  /** Identificadores de una Ficha: CUIT del titular (y su DNI interno), DNI del titular y de cada familiar. */
  function identificadores(f) {
    const out = [];
    const t = f.titular || {};
    // Primero el DNI declarado; el que está adentro del CUIT solo suma si es distinto (CUIT ajeno: señal de fraude)
    if (dniNorm(t.dni)) out.push({ tipo: 'dni', valor: dniNorm(t.dni), de: 'Titular' });
    if (dig(t.cuit)) out.push({ tipo: 'cuit', valor: dig(t.cuit), de: 'Titular' }, { tipo: 'dni', valor: dniDeCuit(t.cuit), de: 'Titular (DNI del CUIT)' });
    (f.familiares || []).forEach((x) => { if (dniNorm(x.dni)) out.push({ tipo: 'dni', valor: dniNorm(x.dni), de: `${x.vinculo || 'Familiar'}: ${nombreDe(x)}` }); });
    const vistos = new Set();
    return out.filter((x) => x.valor && !vistos.has(`${x.tipo}:${x.valor}`) && vistos.add(`${x.tipo}:${x.valor}`));
  }
  /** ¿Alguno de esos identificadores está en la lista negra? Un CUIT bloqueado bloquea también su DNI. */
  function enListaNegra(db, idents) {
    const ln = L(db, 'listaNegra');
    const cuits = new Set(ln.filter((x) => x.tipo === 'cuit').map((x) => x.valor));
    const dnis = new Set(ln.filter((x) => x.tipo === 'dni').map((x) => x.valor).concat([...cuits].map(dniDeCuit)));
    return idents.filter((i) => (i.tipo === 'cuit' ? cuits.has(i.valor) || dnis.has(dniDeCuit(i.valor)) : dnis.has(i.valor)));
  }
  /** Entradas nuevas para la lista negra cuando la Ficha es Rechazada (bloqueo permanente). */
  function entradasListaNegra(db, f, { motivo, motivoId = null, por, nuevoId, ahora = new Date().toISOString() }) {
    const ya = new Set(L(db, 'listaNegra').map((x) => `${x.tipo}:${x.valor}`));
    return identificadores(f).filter((i) => !ya.has(`${i.tipo}:${i.valor}`))
      .map((i) => ({ id: nuevoId('lng'), tipo: i.tipo, valor: i.valor, de: i.de, fichaId: f.id, fichaNumero: f.numero, motivoId, motivo: String(motivo || '').slice(0, 500), por, en: ahora, permanente: true }));
  }

  /* ---------- Estados (4 etapas) ---------- */
  const FASES = [
    { id: 'carga', n: 0, nombre: 'Carga del broker' },
    { id: 'ingreso', n: 1, nombre: 'Ingresada · Administración de Auditoría' },
    { id: 'enrutamiento', n: 2, nombre: 'Telefónica · contrato y DDJJ' },
    { id: 'medica', n: 3, nombre: 'Auditoría Médica' },
    { id: 'cierre', n: 4, nombre: 'Administración · cierre' }
  ];
  /** `color`: el del semáforo del estado (lo usan la etiqueta, el tablero del broker y el bot). */
  const ESTADOS = {
    borrador: { fase: 'carga', etapa: 0, nombre: 'Borrador', color: 'gris', broker: 'En carga' },
    enviada: { fase: 'ingreso', etapa: 1, nombre: 'Ingresada', color: 'azul', broker: 'Ingresada' },
    en_auditoria: { fase: 'ingreso', etapa: 1, nombre: 'En Administración de Auditoría', color: 'azul', broker: 'En Administración de Auditoría' },
    auditoria_medica: { fase: 'ingreso', etapa: 1, nombre: 'En auditoría médica (DDJJ)', color: 'azul', broker: 'En auditoría médica' },
    auditoria_telefonica: { fase: 'enrutamiento', etapa: 2, nombre: 'Auditoría telefónica', color: 'azul', broker: 'Auditoría telefónica' },
    firma_afiliado: { fase: 'enrutamiento', etapa: 2, nombre: 'Contrato y DDJJ: firma del afiliado', color: 'azul', broker: 'Esperando la firma del afiliado' },
    firma_auditora: { fase: 'medica', etapa: 3, nombre: 'Auditoría Médica: sello de la auditora', color: 'azul', broker: 'En Auditoría Médica' },
    firma_medico: { fase: 'medica', etapa: 3, nombre: 'Auditoría Médica: aprobación del Médico Auditor', color: 'azul', broker: 'En Auditoría Médica' },
    traspaso: { fase: 'cierre', etapa: 4, nombre: 'Administración: QR de ARCA', color: 'azul', broker: 'En Administración: QR de ARCA' },
    por_aprobar: { fase: 'cierre', etapa: 4, nombre: 'Administración: cierre definitivo', color: 'azul', broker: 'En Administración: cierre' },
    aprobada: { fase: 'cierre', etapa: 4, nombre: 'Aprobada', color: 'verde', broker: 'Aprobada', final: true },
    observada: { fase: null, etapa: null, nombre: 'Observada', color: 'amarillo', broker: 'Observada' },
    rechazada: { fase: 'cerrada', etapa: null, nombre: 'Rechazada · lista negra', color: 'rojo', broker: 'Rechazada', final: true },
    desistida: { fase: 'cerrada', etapa: null, nombre: 'Desistida', color: 'gris', broker: 'Desistida', final: true }
  };
  // Nombre anterior de «Rechazada» (datos viejos)
  ESTADOS.no_aprobada = Object.assign({}, ESTADOS.rechazada);
  Object.values(ESTADOS).forEach((e) => { e.semaforo = e.color; });
  const esRechazada = (f) => f && (f.estado === 'rechazada' || f.estado === 'no_aprobada');
  const COLORES = { verde: { emoji: '🟢', nombre: 'Verde' }, amarillo: { emoji: '🟡', nombre: 'Amarillo' }, rojo: { emoji: '🔴', nombre: 'Rojo' }, azul: { emoji: '🔵', nombre: 'Azul' }, gris: { emoji: '⚪', nombre: 'Gris' } };
  /** Nombre de la etapa 2 según el plan (qué lleva el enrutamiento). */
  function nombreEnrutamiento(f) {
    const m = modalidadDe(f);
    const contrato = m.contrato ? `${m.id === 'pmo' ? 'Contrato PMO' : 'Contrato'} y DDJJ` : '';
    return [m.llamada ? 'Auditoría telefónica' : '', contrato].filter(Boolean).join(' + ');
  }
  /** Las 5 fases (carga y las 4 etapas) con el nombre que corresponde a este plan. */
  const fasesDe = (f) => FASES.map((x) => (x.id === 'enrutamiento' ? Object.assign({}, x, { nombre: nombreEnrutamiento(f) }) : x.id === 'cierre' && !modalidadDe(f).traspaso ? Object.assign({}, x, { nombre: 'Administración · cierre (sin QR)' }) : x));
  /** Etapas de firma que exige la modalidad, en orden. Sin contrato: no firma el afiliado. El Médico Auditor (o el override) siempre al final. */
  const etapasFirma = (f) => (modalidadDe(f).contrato ? ['afiliado', 'auditora', 'medico'] : ['auditora', 'medico']);
  const ESTADO_FIRMA = { afiliado: 'firma_afiliado', auditora: 'firma_auditora', medico: 'firma_medico', override: 'firma_medico' };
  const ETAPA_NOMBRE = { afiliado: 'Afiliado', auditora: 'Auditora', medico: 'Médico Auditor', override: 'Override gerencial' };

  /**
   * Enrutamiento condicional: a qué estado pasa la Ficha cuando termina el paso actual.
   * Es la única fuente de verdad del orden; el servidor rechaza cualquier otro salto.
   *   Único:   1 → telefónica → 3 auditora → médico → 4 QR → cierre
   *   Híbrido: 1 → telefónica → contrato y DDJJ → 3 → 4 QR → cierre
   *   Directo: 1 → contrato y DDJJ → 3 → 4 cierre (sin QR)
   *   PMO (Celsius y MIC): igual que el Híbrido, con el Contrato PMO.
   */
  function siguiente(f) {
    const m = modalidadDe(f);
    const e = f.estado;
    const primeraFirma = () => ESTADO_FIRMA[etapasFirma(f)[0]];
    if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) return m.llamada ? 'auditoria_telefonica' : primeraFirma();
    if (e === 'auditoria_telefonica') return primeraFirma();
    if (e.startsWith('firma_')) {
      const etapas = etapasFirma(f);
      const i = etapas.indexOf(e.slice(6));
      if (i >= 0 && i < etapas.length - 1) return ESTADO_FIRMA[etapas[i + 1]];
      return m.traspaso ? 'traspaso' : 'por_aprobar';
    }
    if (e === 'traspaso') return 'por_aprobar';
    if (e === 'por_aprobar') return 'aprobada';
    return null;
  }

  /** Stepper (broker y Auditoría): cada fase con su estado (hecha, actual, pendiente), sin datos internos. */
  function stepper(f) {
    const e = ESTADOS[f.estado] || ESTADOS.borrador;
    const fases = fasesDe(f);
    const fase = f.estado === 'observada' ? (ESTADOS[f.estadoAntesDeObservar] || ESTADOS.en_auditoria).fase : e.fase;
    const actual = fase === 'cerrada' ? -1 : fases.findIndex((x) => x.id === fase);
    return fases.map((x, i) => ({ id: x.id, nombre: x.nombre, estado: f.estado === 'aprobada' || (actual >= 0 && i < actual) ? 'hecha' : i === actual ? (f.estado === 'observada' ? 'observada' : 'actual') : 'pendiente' }));
  }

  /* ---------- Catálogo de motivos (Observada y Rechazada) ---------- */
  /** Los carga el sistema la primera vez; después los edita solo el Administrador Principal. `codigo`: los usa el sistema. */
  const MOTIVOS_BASE = [
    { id: 'obs-doc', tipo: 'observada', texto: 'Documentación incompleta o ilegible' },
    { id: 'obs-dni', tipo: 'observada', texto: 'El DNI no coincide con los datos cargados' },
    { id: 'obs-codem', tipo: 'observada', texto: 'CODEM con inconsistencias' },
    { id: 'obs-sabana', tipo: 'observada', texto: 'Sábana de aportes incompleta o con meses sin aportes' },
    { id: 'obs-aportes', tipo: 'observada', texto: 'Los aportes declarados no coinciden con la sábana' },
    { id: 'obs-partida', tipo: 'observada', texto: 'Falta la partida del grupo familiar' },
    { id: 'obs-ddjj', tipo: 'observada', texto: 'DDJJ de salud incompleta' },
    { id: 'obs-arca', tipo: 'observada', texto: 'Clave Fiscal de ARCA incorrecta o faltante' },
    { id: 'obs-telefonica', tipo: 'observada', texto: 'Auditoría telefónica no conforme', codigo: 'telefonica_no_conforme' },
    { id: 'obs-traspaso', tipo: 'observada', texto: 'Traspaso rechazado por ARCA o la Superintendencia', codigo: 'traspaso_rechazado' },
    { id: 'rec-ddjj', tipo: 'rechazada', texto: 'Falsedad en la declaración jurada de salud' },
    { id: 'rec-adulterada', tipo: 'rechazada', texto: 'Documentación adulterada o apócrifa' },
    { id: 'rec-identidad', tipo: 'rechazada', texto: 'Identidad no verificable o suplantación de identidad' },
    { id: 'rec-aportes', tipo: 'rechazada', texto: 'Relación laboral o aportes simulados' },
    { id: 'rec-fraude', tipo: 'rechazada', texto: 'Antecedentes de fraude con la Entidad' }
  ];
  const TIPOS_MOTIVO = { observada: 'Observada', rechazada: 'Rechazada' };
  /** Aviso que ve el broker si Auditoría no escribió un comentario. */
  const AVISO_SIN_COMENTARIO = 'Para más detalle, consultá con la administrativa comercial.';
  /** Catálogo vigente: la colección motivosFicha (si está vacía, el precargado). */
  function motivos(db, tipo, { todos = false } = {}) {
    const propios = L(db, 'motivosFicha');
    const lista = propios.length ? propios : MOTIVOS_BASE.map((m, i) => Object.assign({ activo: true, orden: i }, m));
    return lista.filter((m) => (!tipo || m.tipo === tipo) && (todos || m.activo !== false)).sort((a, b) => num(a.orden) - num(b.orden) || String(a.texto).localeCompare(String(b.texto)));
  }
  /** Motivo elegido del desplegable (sin texto libre). */
  function resolverMotivo(db, tipo, motivoId) {
    const m = motivos(db, tipo).find((x) => x.id === motivoId);
    if (!m) throw falla(400, `Elegí un motivo de la lista (${TIPOS_MOTIVO[tipo]}).`);
    return m;
  }
  const motivoPorCodigo = (db, codigo) => motivos(db, null, { todos: true }).find((x) => x.codigo === codigo) || MOTIVOS_BASE.find((x) => x.codigo === codigo);
  /** Valida un motivo nuevo o editado (solo el Administrador Principal). */
  function validarMotivo(b, db, existente) {
    const texto = String((b && b.texto) || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (texto.length < 4) throw falla(400, 'Escribí el motivo (al menos 4 letras).');
    const tipo = existente ? existente.tipo : b.tipo;
    if (!TIPOS_MOTIVO[tipo]) throw falla(400, 'El motivo es de «Observada» o de «Rechazada».');
    if (motivos(db, tipo, { todos: true }).some((m) => m.id !== (existente || {}).id && norm(m.texto) === norm(texto))) throw falla(400, 'Ese motivo ya está en la lista.');
    return { texto, tipo, activo: b.activo !== false, orden: Number.isFinite(Number(b.orden)) ? Number(b.orden) : (existente ? existente.orden : 99) };
  }
  /** Motivo y detalle tal como los ve el broker (comentario opcional o el aviso estándar). */
  function motivoParaBroker(f) {
    const m = f.estado === 'observada' ? f.observacion : esRechazada(f) ? f.rechazo : null;
    if (!m) return null;
    return { motivo: m.motivo || '', comentario: m.comentario || '', detalle: m.comentario || AVISO_SIN_COMENTARIO };
  }

  /* ---------- Motor: cambio de estado, registro de auditoría y aviso del bot ---------- */
  const quienDe = (u) => (u ? { id: u.id || null, nombre: u.nombre || u.usuario || 'sistema', rol: u.rol || '' } : { id: null, nombre: 'sistema', rol: 'sistema' });
  /**
   * Aviso del bot para el chat privado del broker (plantilla fija):
   *   Afiliado · CUIT · Nuevo Estado (con color) · Motivo / Detalle (solo Observada o Rechazada).
   */
  function avisoBroker(f, { ahora = new Date().toISOString() } = {}) {
    const e = ESTADOS[f.estado] || ESTADOS.borrador;
    const t = f.titular || {};
    const mb = motivoParaBroker(f);
    const ficha = {
      fichaId: f.id, numero: f.numero, afiliado: nombreDe(t) || 'Sin nombre', cuit: formatoCuit(t.cuit),
      estado: { id: f.estado === 'no_aprobada' ? 'rechazada' : f.estado, etiqueta: e.broker, color: e.color },
      motivo: mb ? mb.motivo : '', comentario: mb ? mb.comentario : '', detalle: mb ? mb.detalle : '', en: ahora
    };
    const lineas = [`Afiliado: ${ficha.afiliado}`, `CUIT: ${ficha.cuit}`, `Nuevo Estado: ${COLORES[e.color].emoji} ${e.broker}`];
    if (mb) lineas.push(`Motivo / Detalle: ${mb.motivo}${mb.comentario ? ` · ${mb.comentario}` : ` · ${AVISO_SIN_COMENTARIO}`}`);
    return { brokerId: f.broker ? f.broker.id : null, texto: lineas.join('\n'), ficha };
  }
  /**
   * Cambia el estado: guarda en el registro de auditoría quién, cuándo y de qué a qué
   * (f.transiciones), reinicia el reloj del SLA y devuelve el aviso del bot.
   */
  function transicion(f, nuevo, quien, { ahora = new Date().toISOString(), detalle = '' } = {}) {
    if (!ESTADOS[nuevo]) throw falla(400, `Estado desconocido: ${nuevo}.`);
    const de = f.estado;
    f.estado = nuevo;
    f.estadoDesde = ahora;
    delete f.slaAlertadaEn;
    (f.transiciones = f.transiciones || []).push({ de, a: nuevo, en: ahora, por: quienDe(quien), detalle: String(detalle || '').slice(0, 300) || undefined });
    return avisoBroker(f, { ahora });
  }
  /** Observar (amarillo): motivo del catálogo + comentario opcional. El broker sube lo que falta y la reenvía. */
  function observar(db, f, quien, { motivoId, comentario = '', ahora = new Date().toISOString(), motivo: m0 } = {}) {
    if ((ESTADOS[f.estado] || {}).final || ['borrador', 'observada'].includes(f.estado)) throw falla(409, 'Esta Ficha no se puede observar ahora.');
    const m = m0 || resolverMotivo(db, 'observada', motivoId);
    const c = String(comentario || '').trim().slice(0, 1000);
    f.observacion = { motivoId: m.id, motivo: m.texto, comentario: c, por: quienDe(quien), en: ahora };
    f.auditoria = Object.assign(f.auditoria || {}, { observacion: `${m.texto}${c ? `: ${c}` : ''}` });
    f.estadoAntesDeObservar = f.estado === 'enviada' ? 'en_auditoria' : f.estado;
    return transicion(f, 'observada', quien, { ahora, detalle: m.texto });
  }
  /** Reenvío del broker después de una observación: vuelve al paso en el que estaba. */
  function reenviar(f, quien, { ahora = new Date().toISOString() } = {}) {
    if (f.estado !== 'observada') throw falla(409, 'La Ficha no está observada.');
    f.observacionAnterior = f.observacion;
    f.observacion = null;
    return transicion(f, f.estadoAntesDeObservar || 'en_auditoria', quien, { ahora, detalle: 'Reenviada con lo pedido' });
  }
  /** Rechazar (rojo): motivo del catálogo, comentario opcional y lista negra permanente de todo el grupo. */
  function rechazar(db, f, quien, { motivoId, comentario = '', nuevoId, ahora = new Date().toISOString() } = {}) {
    if ((ESTADOS[f.estado] || {}).final || f.estado === 'borrador') throw falla(409, 'Esta Ficha no se puede rechazar ahora.');
    const m = resolverMotivo(db, 'rechazada', motivoId);
    const c = String(comentario || '').trim().slice(0, 1000);
    const entradas = entradasListaNegra(db, f, { motivo: `${m.texto}${c ? `: ${c}` : ''}`, motivoId: m.id, por: quienDe(quien), nuevoId, ahora });
    f.rechazo = { motivoId: m.id, motivo: m.texto, comentario: c, por: quienDe(quien), en: ahora, listaNegra: entradas.map((x) => `${x.tipo}:${x.valor}`) };
    f.cerradaEn = ahora;
    return { aviso: transicion(f, 'rechazada', quien, { ahora, detalle: m.texto }), entradas };
  }

  /* ---------- Override gerencial del Administrador Principal ---------- */
  const MOTIVOS_OVERRIDE = [
    { id: 'fuera_horario', texto: 'Fuera del horario del Médico Auditor' },
    { id: 'caso_simple', texto: 'Caso simple: la DDJJ no declara preexistencias' },
    { id: 'ausencia', texto: 'Médico Auditor ausente o de licencia' },
    { id: 'urgencia', texto: 'Urgencia comercial autorizada por Dirección' }
  ];
  /** Valida el override: solo el Administrador Principal (rol admin), solo en la aprobación médica y con un motivo de la lista. */
  function validarOverride(f, quien, { motivoId } = {}) {
    if (!quien || quien.rol !== 'admin') throw falla(403, 'El override lo hace solo el Administrador Principal.');
    if (f.estado !== 'firma_medico') throw falla(409, 'El override reemplaza la aprobación del Médico Auditor: la Ficha tiene que estar en Auditoría Médica, con el sello de la auditora.');
    const m = MOTIVOS_OVERRIDE.find((x) => x.id === motivoId);
    if (!m) throw falla(400, 'Elegí el motivo del override.');
    if (m.id === 'caso_simple' && patologiasDeclaradas(f).length) throw falla(400, 'La DDJJ declara preexistencias: no es un caso simple. Elegí otro motivo o esperá al Médico Auditor.');
    return m;
  }

  /* ---------- SLA: demoras por estado ---------- */
  /** Horas máximas en cada estado (Dirección las cambia en config.ventas.sla). `responsable`: quién la tiene que mover. */
  const SLA_HORAS = { enviada: 4, en_auditoria: 24, auditoria_medica: 24, auditoria_telefonica: 48, firma_afiliado: 72, firma_auditora: 24, firma_medico: 24, traspaso: 240, por_aprobar: 24, observada: 72 };
  const RESPONSABLE = { enviada: 'Auditoría', en_auditoria: 'Auditoría', auditoria_medica: 'Médico Auditor', auditoria_telefonica: 'Auditoría', firma_afiliado: 'Afiliado', firma_auditora: 'Auditoría', firma_medico: 'Médico Auditor', traspaso: 'Administración', por_aprobar: 'Administración', observada: 'Broker' };
  const desdeDe = (f) => f.estadoDesde || ((f.transiciones || []).slice(-1)[0] || {}).en || f.enviadaEn || f.creadoEn;
  function sla(f, { ahora = Date.now(), db } = {}) {
    const horas = Object.assign({}, SLA_HORAS, ((((db || {}).config || {}).ventas || {}).sla) || {})[f.estado];
    if (!horas || (ESTADOS[f.estado] || {}).final || f.estado === 'borrador') return null;
    const desde = Date.parse(desdeDe(f));
    if (!Number.isFinite(desde)) return null;
    const transcurridas = Math.max(0, (num(ahora) - desde) / 3600000);
    return { horas, transcurridas: Math.round(transcurridas * 10) / 10, vence: new Date(desde + horas * 3600000).toISOString(), vencida: transcurridas > horas, porVencer: transcurridas <= horas && transcurridas > horas * 0.75, pct: Math.min(1, transcurridas / horas), responsable: RESPONSABLE[f.estado] || 'Auditoría' };
  }
  const demoradas = (db, ahora = Date.now()) => L(db, 'fichas').filter((f) => { const s = sla(f, { ahora, db }); return s && s.vencida; });

  /* ---------- Clave Fiscal de ARCA y QR ---------- */
  /** Requisitos de la Clave Fiscal que carga el broker (se guarda cifrada con AES-256 en el servidor). */
  function validarClaveArca(clave) {
    const c = String(clave || '');
    if (c.length < 8 || c.length > 64) return 'La Clave Fiscal tiene que tener entre 8 y 64 caracteres.';
    if (!/[a-zA-Z]/.test(c) || !/\d/.test(c)) return 'La Clave Fiscal tiene letras y números.';
    return '';
  }
  /** ¿La Ficha necesita la gestión con ARCA? Solo los planes con QR (traspaso de aportes). */
  const usaArca = (f) => modalidadDe(f).traspaso;
  /**
   * Mensaje del QR de ARCA para el afiliado (email y WhatsApp). Solo si NO tildó
   * «Autogestión realizada por el afiliado» se agrega el aviso de que ya puede cambiar su Clave Fiscal.
   */
  function mensajeQrArca(f, { link = '', empresa = '' } = {}) {
    const t = f.titular || {};
    const conAvisoClave = !(f.arca && f.arca.autogestion);
    const marca = empresa || unidadDe(f).nombre;
    let texto = `Hola, ${t.nombre || ''}. Tu alta en ${unidadDe(f).nombre} está casi lista: te enviamos el QR de ARCA para completar el traspaso de tus aportes${link ? `: ${link}` : '.'}`;
    if (conAvisoClave) texto += '\n\nYa podés cambiar tu Clave Fiscal: terminamos la gestión en ARCA con la clave que nos diste. Por tu seguridad, cambiala hoy desde arca.gob.ar.';
    return { asunto: `${marca} · QR de ARCA de tu traspaso (Ficha ${f.numero})`, texto, conAvisoClave };
  }

  /* ---------- DDJJ de salud: preguntas Sí/No por integrante ---------- */
  const PREGUNTAS_DDJJ = [
    { id: 'cardio', corto: 'Cardiovascular', texto: '¿Tiene o tuvo enfermedades del corazón o presión alta (hipertensión, infarto, arritmias)?' },
    { id: 'metabolica', corto: 'Diabetes o metabólica', texto: '¿Tiene diabetes, problemas de tiroides u otra enfermedad metabólica u hormonal?' },
    { id: 'oncologica', corto: 'Oncológica', texto: '¿Tiene o tuvo cáncer, tumores o tratamientos oncológicos?' },
    { id: 'respiratoria', corto: 'Respiratoria crónica', texto: '¿Tiene asma, EPOC u otra enfermedad respiratoria crónica?' },
    { id: 'renal', corto: 'Renal, hepática o digestiva', texto: '¿Tiene enfermedades de los riñones, el hígado o el aparato digestivo?' },
    { id: 'neuro', corto: 'Neurológica o salud mental', texto: '¿Tiene enfermedades neurológicas o de salud mental en tratamiento?' },
    { id: 'discapacidad', corto: 'Discapacidad (CUD)', texto: '¿Tiene alguna discapacidad o Certificado Único de Discapacidad (CUD)?' },
    { id: 'embarazo', corto: 'Embarazo en curso', texto: '¿Está embarazada actualmente?' },
    { id: 'internaciones', corto: 'Internaciones o cirugías', texto: '¿Estuvo internado/a u operado/a en los últimos 5 años?' },
    { id: 'medicacion', corto: 'Medicación habitual', texto: '¿Toma medicación en forma habitual?' },
    { id: 'pendientes', corto: 'Tratamientos pendientes', texto: '¿Tiene estudios, tratamientos o cirugías indicados y pendientes?' }
  ];
  const PATOLOGIAS = PREGUNTAS_DDJJ.map((p) => p.corto);
  /** Respuestas vigentes: las que firmó el afiliado (si firmó) o la pre-auditoría del broker. */
  const ddjjVigente = (f) => ((f.ddjj || {}).afiliado && f.ddjj.afiliado.personas ? f.ddjj.afiliado : f.ddjj || {});
  /** ¿Está completa? Cada integrante responde cada pregunta; cada «Sí» lleva el detalle. */
  function estadoDdjj(f, { exigirObservaciones = false, d = null } = {}) {
    const dj = d || ddjjVigente(f);
    const faltan = [];
    personasDe(f).forEach((p) => {
      const r = ((dj.personas || {})[p.clave] || {}).respuestas || {};
      const quien = p.titular ? 'el titular' : nombreDe(p) || p.vinculo;
      const sin = PREGUNTAS_DDJJ.filter((q) => !r[q.id] || typeof r[q.id].si !== 'boolean');
      if (sin.length) faltan.push(`Respondé las ${sin.length} preguntas que faltan de ${quien}.`);
      PREGUNTAS_DDJJ.filter((q) => r[q.id] && r[q.id].si && String(r[q.id].detalle || '').trim().length < 3).forEach((q) => faltan.push(`Contá el detalle de «${q.corto}» de ${quien}.`));
    });
    if (exigirObservaciones && String(dj.observaciones || '').trim().length < 2) faltan.push('Completá «Otras declaraciones / Observaciones» (si no hay nada, escribí «Ninguna»).');
    return { completa: !faltan.length, faltan };
  }
  /** Lo declarado («Sí») de cada integrante, para el Médico Auditor y el pre-dictamen. */
  function patologiasDeclaradas(f, d = null) {
    const dj = d || ddjjVigente(f);
    const out = [];
    personasDe(f).forEach((p) => {
      const x = (dj.personas || {})[p.clave] || {};
      const quien = p.titular ? 'Titular' : nombreDe(p) || p.vinculo || p.clave;
      PREGUNTAS_DDJJ.forEach((q) => { const r = (x.respuestas || {})[q.id]; if (r && r.si) out.push({ quien, que: `${q.corto}${r.detalle ? `: ${r.detalle}` : ''}`, pregunta: q.id }); });
      // Formato anterior (lista de patologías, medicación e internaciones)
      (x.patologias || []).forEach((y) => out.push({ quien, que: y }));
      if (x.internaciones) out.push({ quien, que: `Internaciones o cirugías: ${x.internaciones}` });
      if (x.medicacion) out.push({ quien, que: `Medicación: ${x.medicacion}` });
    });
    return out;
  }
  /** Diferencias entre la pre-auditoría del broker y lo que firmó el afiliado. */
  function diferenciasDdjj(f) {
    const dj = f.ddjj || {};
    if (!dj.afiliado || !dj.afiliado.personas) return [];
    const out = [];
    personasDe(f).forEach((p) => {
      const a = ((dj.personas || {})[p.clave] || {}).respuestas || {};
      const b = ((dj.afiliado.personas || {})[p.clave] || {}).respuestas || {};
      PREGUNTAS_DDJJ.forEach((q) => { if (!!(a[q.id] || {}).si !== !!(b[q.id] || {}).si) out.push(`${p.titular ? 'Titular' : nombreDe(p)}: «${q.corto}» ${(b[q.id] || {}).si ? 'Sí' : 'No'} (el broker cargó ${(a[q.id] || {}).si ? 'Sí' : 'No'})`); });
    });
    return out;
  }
  /** Respuestas limpias que llegan del navegador (broker o afiliado). */
  function limpiarDdjj(b, f) {
    const personas = {};
    const claves = new Set(personasDe(f).map((p) => p.clave));
    Object.entries((b && b.personas) || {}).forEach(([k, d]) => {
      if (!claves.has(k)) return;
      const r = {};
      PREGUNTAS_DDJJ.forEach((q) => { const x = ((d || {}).respuestas || {})[q.id]; if (x && typeof x.si === 'boolean') r[q.id] = { si: x.si, detalle: x.si ? String(x.detalle || '').trim().slice(0, 300) : '' }; });
      personas[k] = { respuestas: r };
    });
    return { personas, observaciones: String((b && b.observaciones) || '').trim().slice(0, 1500) };
  }

  /* ---------- Cruce del DNI leído (frente y dorso) contra lo que tipeó el broker ---------- */
  const mismoNombre = (a, b) => { const x = norm(a).split(' ').filter(Boolean); const y = new Set(norm(b).split(' ').filter(Boolean)); return x.length > 0 && x.every((p) => y.has(p)); };
  /** Fecha AAAA-MM-DD a partir de lo que leyó la IA (acepta DD/MM/AAAA o «12 MAR 1988»). */
  function fechaLeida(s) {
    const t = String(s || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const MESES = { ENE: 1, JAN: 1, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, DEC: 12 };
    const w = norm(t).toUpperCase().match(/^(\d{1,2})\s+([A-Z]{3})\w*(?:\/\s*[A-Z]{3})?\s+(\d{4})$/);
    if (w && MESES[w[2]]) return `${w[3]}-${String(MESES[w[2]]).padStart(2, '0')}-${w[1].padStart(2, '0')}`;
    return '';
  }
  /**
   * Compara campo por campo. Lo ve el broker (alerta de discrepancias), a diferencia del pre-dictamen.
   * `frente`: { dni, apellido, nombre, sexo, nacionalidad, nacimiento, vencimiento }; `dorso`: { cuil, domicilio }.
   */
  function cruceDni(f, frente, dorso, hoy = fechas.hoy()) {
    const t = f.titular || {};
    const items = [];
    const add = (campo, etiqueta, declarado, leido, ok) => items.push({ campo, etiqueta, declarado: declarado == null ? '' : String(declarado), leido: leido == null ? '' : String(leido), estado: leido == null || leido === '' ? 'sin_dato' : !declarado ? 'sin_cargar' : ok ? 'ok' : 'difiere' });
    if (frente) {
      add('dni', 'DNI', t.dni, frente.dni, dniNorm(frente.dni) === dniNorm(t.dni));
      add('apellido', 'Apellido', t.apellido, frente.apellido, mismoNombre(t.apellido, frente.apellido) || mismoNombre(frente.apellido, t.apellido));
      add('nombre', 'Nombre', t.nombre, frente.nombre, mismoNombre(t.nombre, frente.nombre) || mismoNombre(frente.nombre, t.nombre));
      const nac = fechaLeida(frente.nacimiento);
      add('nacimiento', 'Fecha de nacimiento', t.nacimiento, nac || frente.nacimiento, nac === t.nacimiento);
      if (frente.sexo) add('sexo', 'Sexo', t.sexo, frente.sexo, String(frente.sexo).trim().toUpperCase().slice(0, 1) === String(t.sexo || '').toUpperCase());
      if (frente.nacionalidad) add('nacionalidad', 'Nacionalidad', t.nacionalidad, frente.nacionalidad, norm(frente.nacionalidad).slice(0, 5) === norm(t.nacionalidad).slice(0, 5));
      const vence = fechaLeida(frente.vencimiento);
      if (vence) items.push({ campo: 'vencimiento', etiqueta: 'Vencimiento del DNI', declarado: '', leido: vence, estado: vence < hoy ? 'difiere' : 'ok', nota: vence < hoy ? 'El DNI está vencido.' : '' });
    }
    if (dorso && dorso.cuil) add('cuil', 'CUIL (dorso)', formatoCuit(t.cuit), formatoCuit(dorso.cuil), dig(dorso.cuil) === dig(t.cuit));
    const difieren = items.filter((x) => x.estado === 'difiere');
    return { estado: !frente && !dorso ? 'sin_lectura' : difieren.length ? 'discrepancias' : 'coincide', items, discrepancias: difieren.length, frente: !!frente, dorso: !!dorso };
  }

  /* ---------- Validaciones de la Ficha ---------- */
  /** Problemas que impiden enviarla a Auditoría (el broker los ve). */
  function validarEnvio(db, f, hoy = fechas.hoy()) {
    const p = [];
    const t = f.titular || {};
    const m = modalidadDe(f);
    if (!(unidadDe(f).modalidades || []).includes(m.id)) p.push(`${unidadDe(f).nombre} no tiene el plan ${m.corto}.`);
    if (!t.nombre || !t.apellido) p.push('Completá el nombre y el apellido del titular.');
    if (dniNorm(t.dni).length < 7) p.push('El DNI del titular no es válido.');
    if (!cuitValido(t.cuit)) p.push('El CUIL/CUIT del titular no es válido.');
    else if (dniDeCuit(t.cuit) !== dniNorm(t.dni)) p.push('El CUIL/CUIT del titular no corresponde a su DNI.');
    if (!t.nacimiento) p.push('Indicá la fecha de nacimiento del titular.');
    if (t.edad === '' || t.edad == null) p.push('Indicá la edad del titular.');
    else if (t.nacimiento && fechas.edad(t.nacimiento, hoy) !== num(t.edad)) p.push(`La edad del titular (${t.edad}) no coincide con su fecha de nacimiento (${fechas.edad(t.nacimiento, hoy)} años).`);
    if (!t.nacionalidad) p.push('Indicá la nacionalidad del titular.');
    if (!f.planId) p.push('Elegí el plan.');
    (f.familiares || []).forEach((x, i) => {
      if (!x.nombre || !x.apellido) p.push(`Completá el nombre y apellido del familiar ${i + 1}.`);
      if (dniNorm(x.dni).length < 7) p.push(`El DNI del familiar ${i + 1} no es válido.`);
      if (x.edad === '' || x.edad == null) p.push(`Indicá la edad del familiar ${i + 1}.`);
    });
    if (m.aportes) {
      if (!cuitValido((f.laboral || {}).cuitEmpleador)) p.push('El CUIT del empleador no es válido.');
      if (!(num((f.laboral || {}).aportePerCapita) > 0)) p.push('Indicá el aporte per cápita.');
    }
    if (usaArca(f)) {
      const a = f.arca || {};
      if (!a.autogestion && !a.tieneClave) p.push('Cargá la Clave Fiscal de ARCA o tildá «Autogestión realizada por el afiliado».');
    }
    estadoDdjj(f, { d: f.ddjj || {} }).faltan.forEach((x) => p.push(`DDJJ: ${x}`));
    if (!f.ddjj || !f.ddjj.completada) p.push('Confirmá que el titular revisó la pre-auditoría de salud de todo el grupo.');
    faltantes(f).forEach((t2) => p.push(`Falta subir: ${TIPOS_DOC[t2].nombre}.`));
    if (enListaNegra(db, identificadores(f)).length) p.push('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
    return p;
  }

  /* ---------- Turnos de auditoría ---------- */
  /** Mañana 7 a 14 h, tarde 14 a 21 h (Buenos Aires). Fuera de horario, la Ficha espera al turno mañana. */
  function turnoDe(iso = new Date().toISOString()) {
    const h = new Date(Date.parse(iso) - 3 * 3600000).getUTCHours();
    return h >= 7 && h < 14 ? 'manana' : h >= 14 && h < 21 ? 'tarde' : 'manana';
  }
  const TURNOS = { manana: 'Mañana (7 a 14 h)', tarde: 'Tarde (14 a 21 h)' };
  /** Asigna a la auditora del turno con menos Fichas abiertas. `auditores`: [{ id, nombre, turno }]. */
  function asignar(db, auditores, iso) {
    const turno = turnoDe(iso);
    const delTurno = auditores.filter((a) => a.turno === turno);
    const candidatos = delTurno.length ? delTurno : auditores;
    if (!candidatos.length) return { turno, auditor: null };
    const carga = (id) => L(db, 'fichas').filter((f) => f.asignadaA && f.asignadaA.id === id && !(ESTADOS[f.estado] || {}).final).length;
    const a = candidatos.slice().sort((x, y) => carga(x.id) - carga(y.id) || String(x.nombre).localeCompare(String(y.nombre)))[0];
    return { turno, auditor: { id: a.id, nombre: a.nombre } };
  }

  /* ---------- Pre-dictamen interno: cruce de lo declarado con lo que leyó la IA ---------- */
  /**
   * `lecturas`: { tipo: datos extraídos } de los documentos (CODEM, sábana, DDJJ, DNI, CDIL, certificación negativa).
   * Devuelve el dictamen preliminar interno: semáforo, alertas con su evidencia y si requiere atención del Médico Auditor.
   * El broker nunca lo ve.
   */
  function preDictamen(db, f, lecturas = {}, { hoy = fechas.hoy(), tolerancia = 0.15 } = {}) {
    const a = [];
    const add = (nivel, codigo, texto, evidencia = '') => a.push({ nivel, codigo, texto, evidencia });
    const t = f.titular || {};
    const m = modalidadDe(f);
    const lab = f.laboral || {};
    const capitas = personasDe(f).length;
    // Lista negra y duplicados
    const ln = enListaNegra(db, identificadores(f));
    if (ln.length) add('critica', 'LISTA_NEGRA', `Hay datos en la lista negra: ${ln.map((x) => `${x.tipo.toUpperCase()} ${x.valor} (${x.de})`).join(', ')}.`);
    const otras = L(db, 'fichas').filter((x) => x.id !== f.id && !esRechazada(x) && x.estado !== 'desistida' && identificadores(x).some((i) => identificadores(f).some((j) => j.tipo === i.tipo && j.valor === i.valor)));
    if (otras.length) add('alerta', 'DUPLICADA', `Hay otra Ficha abierta con los mismos datos: ${otras.map((x) => x.numero).join(', ')}.`);
    if (L(db, 'afiliados').some((x) => x.estado !== 'baja' && x.fichaId !== f.id && dniNorm(x.dni) === dniNorm(t.dni))) add('alerta', 'YA_AFILIADO', 'El titular ya figura como afiliado activo.');
    // Identidad
    if (t.cuit && !cuitValido(t.cuit)) add('critica', 'CUIT_INVALIDO', 'El CUIT del titular no es válido (dígito verificador).');
    else if (t.cuit && dniDeCuit(t.cuit) !== dniNorm(t.dni)) add('critica', 'CUIT_DNI', 'El CUIT del titular no contiene su DNI.');
    const frente = lecturas.dni_frente || lecturas.dni;
    if (frente || lecturas.dni_dorso) {
      cruceDni(f, frente, lecturas.dni_dorso, hoy).items.filter((x) => x.estado === 'difiere').forEach((x) => add(['dni', 'cuil'].includes(x.campo) ? 'critica' : 'alerta', `DNI_${x.campo.toUpperCase()}`, x.nota || `${x.etiqueta}: el DNI dice «${x.leido}» y se cargó «${x.declarado}».`, 'DNI'));
    }
    if (t.nacimiento && t.edad != null && t.edad !== '' && Math.abs(fechas.edad(t.nacimiento, hoy) - num(t.edad)) > 0) add('alerta', 'EDAD', 'La edad declarada no coincide con la fecha de nacimiento.');
    // Aportes y obra social (solo modalidades con aportes)
    if (m.aportes) {
      const codem = lecturas.codem;
      const sab = lecturas.sabana;
      if (codem) {
        if (codem.cuil && dig(codem.cuil) !== dig(t.cuit)) add('critica', 'CODEM_CUIL', `El CUIL del CODEM (${codem.cuil}) no es el del titular.`, 'CODEM');
        if (codem.empleador_cuit && lab.cuitEmpleador && dig(codem.empleador_cuit) !== dig(lab.cuitEmpleador)) add('alerta', 'EMPLEADOR', `El empleador del CODEM (${codem.empleador_cuit}) no es el declarado (${lab.cuitEmpleador}).`, 'CODEM');
        if (codem.obra_social_nombre && lab.obraSocialActual && !norm(codem.obra_social_nombre).includes(norm(lab.obraSocialActual).slice(0, 8))) add('alerta', 'OBRA_SOCIAL', `El CODEM dice obra social «${codem.obra_social_nombre}» y se declaró «${lab.obraSocialActual}».`, 'CODEM');
        const enCodem = new Set((codem.grupo_familiar || []).map((x) => dniNorm(x.dni || dniDeCuit(x.cuil))));
        const sinCodem = (f.familiares || []).map((x) => dniNorm(x.dni)).filter((d) => d && !enCodem.has(d));
        if ((codem.grupo_familiar || []).length && sinCodem.length) add('alerta', 'GRUPO', `Familiares declarados que no figuran en el CODEM: ${sinCodem.join(', ')}.`, 'CODEM');
      }
      if (sab && (sab.periodos || []).length) {
        const ps = sab.periodos.slice().sort((x, y) => String(y.periodo).localeCompare(String(x.periodo)));
        const ult = ps.slice(0, 3);
        const prom = ult.reduce((s, p) => s + num(p.aporte_os) + num(p.contribucion_os), 0) / ult.length;
        const perCapita = prom / capitas;
        const declarado = num(lab.aportePerCapita);
        if (declarado && Math.abs(perCapita - declarado) / declarado > tolerancia) add('alerta', 'APORTES', `La sábana no coincide con los aportes declarados: promedio de los últimos ${ult.length} meses ${pesos(perCapita)} por cápita contra ${pesos(declarado)} declarado.`, 'Sábana');
        if (sab.empleador_cuit && lab.cuitEmpleador && dig(sab.empleador_cuit) !== dig(lab.cuitEmpleador)) add('alerta', 'SABANA_EMPLEADOR', 'El empleador de la sábana no es el declarado.', 'Sábana');
        const pers = new Set(ps.map((p) => String(p.periodo).slice(0, 7)));
        const hueco = [];
        for (let k = 1; k <= 6; k++) { const p = fechas.sumarMeses(fechas.periodo(hoy), -k); if (!pers.has(p)) hueco.push(p); }
        if (hueco.length >= 2) add('alerta', 'SABANA_HUECOS', `La sábana no tiene aportes en ${hueco.length} de los últimos 6 meses (${hueco.slice(0, 3).join(', ')}…).`, 'Sábana');
      } else if (docsDe(f, 'sabana').length && !sab) add('info', 'SABANA_SIN_LEER', 'La sábana todavía no se leyó.');
      const neg = lecturas.cert_negativa;
      if (neg && neg.tiene_relacion_laboral === false) add('alerta', 'NEGATIVA', 'La certificación negativa dice que no tiene relación laboral registrada, pero la modalidad requiere aportes.', 'Certificación negativa');
    }
    // DDJJ de salud
    const decl = patologiasDeclaradas(f);
    const leida = lecturas.ddjj;
    if (leida) {
      if (leida.firmada === false) add('alerta', 'DDJJ_SIN_FIRMA', 'La DDJJ de salud en papel no está firmada.', 'DDJJ');
      const declTxt = decl.map((x) => norm(x.que)).join(' ');
      const ocultas = (leida.patologias || []).map(norm).filter((x) => x && !declTxt.includes(x.slice(0, 6)));
      if (ocultas.length) add('critica', 'DDJJ_DIFERENCIA', `La DDJJ en papel menciona patologías que no se declararon en la Ficha: ${(leida.patologias || []).join(', ')}.`, 'DDJJ');
    }
    const dif = diferenciasDdjj(f);
    if (dif.length) add('alerta', 'DDJJ_AFILIADO', `El afiliado cambió respuestas de la DDJJ al firmar: ${dif.slice(0, 4).join('; ')}.`, 'DDJJ firmada');
    const requiereMedico = decl.length > 0 || !!(leida && (leida.patologias || []).length);
    if (requiereMedico) add('info', 'MEDICO', `Declara patologías o tratamientos: atención del Médico Auditor (${decl.map((x) => `${x.quien}: ${x.que}`).slice(0, 4).join('; ') || 'según la DDJJ'}).`);
    faltantes(f).forEach((tp) => add('alerta', 'DOC_FALTANTE', `Falta: ${TIPOS_DOC[tp].nombre}.`));
    const sinLeer = (f.documentos || []).filter((d) => TIPOS_DOC[d.tipo] && TIPOS_DOC[d.tipo].ia && vigente(d) && !d.lectura).length;
    const semaforo = a.some((x) => x.nivel === 'critica') ? 'rojo' : a.some((x) => x.nivel === 'alerta') ? 'amarillo' : 'verde';
    const resumen = semaforo === 'verde' ? 'Sin inconsistencias entre lo declarado y los documentos leídos.' : `${a.filter((x) => x.nivel === 'critica').length} críticas y ${a.filter((x) => x.nivel === 'alerta').length} alertas para revisar.`;
    return { semaforo, alertas: a, requiereMedico, resumen, documentosSinLeer: sinLeer, generadoEn: new Date().toISOString(), interno: true };
  }
  /** Lecturas de la IA por tipo de documento (las vigentes). */
  function lecturasDe(f) {
    const out = {};
    (f.documentos || []).filter((d) => d.lectura && vigente(d) && d.tipo !== 'dni_familiar').forEach((d) => { out[d.tipo] = Object.assign({}, out[d.tipo] || {}, d.lectura); });
    return out;
  }
  /** Recalcula lo derivado de las lecturas: el pre-dictamen (interno) y el cruce del DNI (lo ve el broker). */
  function recalcular(db, f, hoy = fechas.hoy()) {
    const lec = lecturasDe(f);
    f.preDictamen = preDictamen(db, f, lec, { hoy });
    const frente = lec.dni_frente || lec.dni;
    f.cruceDni = frente || lec.dni_dorso ? Object.assign(cruceDni(f, frente, lec.dni_dorso, hoy), { calculadoEn: new Date().toISOString() }) : null;
    return f;
  }

  /* ---------- Documento canónico y cadena de firmas ---------- */
  /** Documentos que forman parte de lo firmado: los de la carga y la grabación de la auditoría (no lo generado, la evidencia, el QR ni el traspaso). */
  const firmable = (d) => vigente(d) && !d.generado && !/^evidencia/.test(d.tipo) && !['comprobante_traspaso', 'formulario_traspaso', 'contrato', 'ddjj_firmada', 'qr_arca'].includes(d.tipo);
  /**
   * Lo que se firma: datos de la Ficha, cotización, DDJJ, huella de cada documento
   * y el resultado de las auditorías. Si algo de esto cambia, las firmas quedan invalidadas.
   * La Clave Fiscal NO forma parte (solo si hubo autogestión).
   */
  function documentoFicha(db, f) {
    const p = (x) => ({ nombre: x.nombre || '', apellido: x.apellido || '', dni: dniNorm(x.dni), nacimiento: x.nacimiento || '', edad: x.edad === '' || x.edad == null ? null : num(x.edad), vinculo: x.vinculo || 'Titular' });
    const cot = cotizar(db, f, f.enviadaEn ? String(f.enviadaEn).slice(0, 10) : fechas.hoy());
    return {
      version: 'SGS-FICHA-DOC-2', ficha: f.numero, unidad: unidadDe(f).id, modalidad: f.modalidad, plan: cot.plan,
      titular: Object.assign(p(f.titular || {}), { cuit: dig((f.titular || {}).cuit), nacionalidad: (f.titular || {}).nacionalidad || '' }),
      familiares: (f.familiares || []).map(p),
      laboral: modalidadDe(f).aportes ? { cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), aportePerCapita: num((f.laboral || {}).aportePerCapita) } : null,
      arca: usaArca(f) ? { autogestion: !!(f.arca || {}).autogestion } : null,
      cotizacion: { precio: cot.precio, aportes: cot.aportes, bolsillo: cot.bolsillo, capitas: cot.capitas },
      ddjj: { personas: (f.ddjj && f.ddjj.personas) || {}, observaciones: (f.ddjj && f.ddjj.observaciones) || '', afiliado: (f.ddjj && f.ddjj.afiliado) || null },
      documentos: (f.documentos || []).filter(firmable).map((d) => ({ tipo: d.tipo, sha256: d.sha256 })).sort((x, y) => (x.tipo + x.sha256).localeCompare(y.tipo + y.sha256)),
      auditoria: f.auditoria ? { fase1: f.auditoria.resultado || null } : null,
      telefonica: f.telefonica ? { medio: f.telefonica.medio, fecha: f.telefonica.fecha, resultado: f.telefonica.resultado, checklist: f.telefonica.checklist, grabacion: f.telefonica.grabacionSha256 || null } : null
    };
  }
  const hashFicha = (db, f) => F.hashDe(documentoFicha(db, f));
  const CERO = '0'.repeat(64);
  /** Texto exacto que se firma en cada eslabón. */
  const textoFirma = ({ fichaId, etapa, hashDocumento, hashEvidencia, hashAnterior, firmadoEn }) => `SGS-FICHA-1|${fichaId}|${etapa}|${hashDocumento}|${hashEvidencia || CERO}|${hashAnterior}|${firmadoEn}`;
  /** Huella del eslabón: la usa el siguiente como «hashAnterior» (así nadie puede sacar ni reordenar firmas). */
  const hashEslabon = (fr) => C.hex(C.sha256(`${fr.texto}|${fr.valor}`));
  /** Evidencia canonizada con hash: del afiliado (IP, dispositivo, código, trazo, hora), del médico (dictamen) o del override (motivo). */
  const hashEvidencia = (ev) => (ev ? F.hashDe(ev) : CERO);
  const firmasDe = (db, fichaId) => L(db, 'firmasFicha').filter((x) => x.fichaId === fichaId && x.estado !== 'anulada').sort((a, b) => a.orden - b.orden);
  /** ¿Ese eslabón ocupa el lugar que espera la modalidad? El override ocupa el del Médico Auditor. */
  const encaja = (etapa, esperada) => etapa === esperada || (etapa === 'override' && esperada === 'medico');
  /** Prepara el próximo eslabón (el servidor lo firma con Ed25519; la demostración, con HMAC). */
  function eslabon(db, f, etapa, { firmadoEn = new Date().toISOString(), evidencia = null } = {}) {
    const previas = firmasDe(db, f.id);
    const etapas = etapasFirma(f);
    const esperada = etapas[previas.length];
    if (!encaja(etapa, esperada)) throw Object.assign(new Error(`Ahora corresponde la firma de: ${{ afiliado: 'el afiliado', auditora: 'la auditora', medico: 'el Médico Auditor (o el override del Administrador Principal)' }[esperada] || 'nadie'}.`), { status: 409 });
    const datos = { fichaId: f.id, etapa, hashDocumento: hashFicha(db, f), hashEvidencia: hashEvidencia(evidencia), hashAnterior: previas.length ? previas[previas.length - 1].hashEslabon : CERO, firmadoEn };
    return Object.assign(datos, { orden: previas.length + 1, texto: textoFirma(datos), evidencia });
  }
  /**
   * Verifica la cadena: cada eslabón firma el documento ACTUAL, encadena con el anterior y está en el orden
   * que pide la modalidad. `verificarFirma(fr)` comprueba la firma criptográfica (Ed25519 o la de demostración).
   */
  function verificarCadena(db, f, verificarFirma) {
    const fs = firmasDe(db, f.id);
    const etapas = etapasFirma(f);
    const actual = hashFicha(db, f);
    const res = fs.map((fr, i) => {
      const enOrden = encaja(fr.etapa, etapas[i]);
      const anterior = i ? fs[i - 1].hashEslabon : CERO;
      const encadena = fr.hashAnterior === anterior && fr.hashEslabon === hashEslabon(fr);
      const texto = fr.texto === textoFirma(fr);
      const evidencia = fr.hashEvidencia === hashEvidencia(fr.evidencia);
      const firma = verificarFirma ? !!verificarFirma(fr) : null;
      return { etapa: fr.etapa, firmante: fr.firmante, firmadoEn: fr.firmadoEn, enOrden, encadena, texto, evidencia, documento: fr.hashDocumento === actual, firma, valida: enOrden && encadena && texto && evidencia && fr.hashDocumento === actual && firma !== false };
    });
    const completa = fs.length === etapas.length;
    return { hashActual: actual, eslabones: res, completa, valida: completa && res.every((x) => x.valida), faltan: etapas.slice(fs.length), override: fs.some((x) => x.etapa === 'override') };
  }

  /* ---------- Aprobación: lo que disparan los eventos ---------- */
  /** Afiliado nuevo para el padrón de activos, desde la Ficha aprobada. */
  function afiliadoDesde(db, f, { nuevoId, hoy = fechas.hoy() }) {
    const max = L(db, 'afiliados').reduce((m, a) => Math.max(m, Number(dig(a.numero)) || 0), 10000);
    const t = f.titular || {};
    const id = nuevoId('afi');
    return {
      id, numero: `AF-${String(max + 1).padStart(6, '0')}`, nombre: t.nombre, apellido: t.apellido, sexo: t.sexo || '', dni: dniNorm(t.dni), cuit: dig(t.cuit), nacimiento: t.nacimiento || '', nacionalidad: t.nacionalidad || '',
      telefono: t.celular || t.telefono || '', email: t.email || '', domicilio: t.domicilio || '', localidad: t.localidad || '', planId: f.planId, alta: hoy, baja: '', motivoBaja: '', estado: 'activo',
      medioPago: modalidadDe(f).bolsillo ? (f.medioPago || 'Débito automático') : 'Aportes', bonificacion: 0, cuotaFija: 0, capitas: 0,
      integrantes: (f.familiares || []).map((x, k) => ({ id: `${id}-m${k}`, nombre: nombreDe(x), vinculo: x.vinculo, dni: dniNorm(x.dni), nacimiento: x.nacimiento || '', edad: x.edad === '' ? null : x.edad })),
      unidad: unidadDe(f).id, modalidad: f.modalidad, registro: modalidadDe(f).registro, aportePerCapita: num((f.laboral || {}).aportePerCapita), cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), fichaId: f.id, origen: 'ficha',
      vendedorId: f.broker ? f.broker.id : null, obraSocialOrigen: modalidadDe(f).aportes ? ((f.laboral || {}).obraSocialActual || 'Derivación de aportes') : 'Sin derivación de aportes',
      empresa: unidadDe(f).nombre, notas: `Alta por la Ficha ${f.numero}.`, creadoEn: new Date().toISOString()
    };
  }
  /** Comisión del broker según la modalidad (config.ventas.comisiones): entra a la cola de liquidación. */
  function comisionDe(db, f, { nuevoId, hoy = fechas.hoy() }) {
    const cfg = Object.assign({ unico: { porCapita: 18000 }, pmo: { porCapita: 18000 }, hibrido: { pctPrimeraCuota: 80, porCapita: 8000 }, directo: { pctPrimeraCuota: 100 } }, ((db.config || {}).ventas || {}).comisiones || {});
    const r = cfg[f.modalidad] || {};
    const cot = cotizar(db, f, hoy);
    const monto = r2(num(r.porCapita) * cot.capitas + (num(r.pctPrimeraCuota) / 100) * cot.bolsillo);
    return { id: nuevoId('com'), fichaId: f.id, fichaNumero: f.numero, brokerId: f.broker ? f.broker.id : null, broker: f.broker ? f.broker.nombre : '', unidad: unidadDe(f).id, modalidad: f.modalidad, capitas: cot.capitas, base: cot.bolsillo, monto, regla: r, periodo: fechas.periodo(hoy), estado: 'a_liquidar', creadoEn: new Date().toISOString() };
  }

  return {
    UNIDADES, MODALIDADES, unidadDe, modalidadDe, planCorto, VINCULOS, NACIONALIDADES, PATOLOGIAS, PREGUNTAS_DDJJ, TIPOS_DOC, TURNOS, FASES, ESTADOS, ESTADO_FIRMA, ETAPA_NOMBRE, COLORES, CERO,
    PLANTILLAS_CONTRATO, plantillaContrato, esPermanente, vigente,
    edadDe, personasDe, cotizar, requeridos, docsDe, faltantes, cuitValido, dniDeCuit, dniNorm, formatoCuit,
    identificadores, enListaNegra, entradasListaNegra, fasesDe, nombreEnrutamiento, etapasFirma, siguiente, stepper, turnoDe, asignar, esRechazada,
    MOTIVOS_BASE, TIPOS_MOTIVO, AVISO_SIN_COMENTARIO, motivos, resolverMotivo, motivoPorCodigo, validarMotivo, motivoParaBroker,
    quienDe, avisoBroker, transicion, observar, reenviar, rechazar, MOTIVOS_OVERRIDE, validarOverride,
    SLA_HORAS, sla, demoradas, validarClaveArca, usaArca, mensajeQrArca,
    estadoDdjj, ddjjVigente, diferenciasDdjj, limpiarDdjj, cruceDni, fechaLeida, lecturasDe, recalcular,
    validarEnvio, patologiasDeclaradas, preDictamen, documentoFicha, hashFicha, textoFirma, hashEslabon, hashEvidencia, firmasDe, eslabon, verificarCadena,
    afiliadoDesde, comisionDe
  };
});
