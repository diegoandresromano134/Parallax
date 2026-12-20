/* ==========================================================================
   Sistema de Gestión en Salud · Módulo Comercial: Fichas (núcleo)
   ---------------------------------------------------------------------------
   La «Ficha» es la solicitud de alta de un titular que carga el broker. Este
   núcleo tiene las reglas; lo usan el servidor (que las hace cumplir) y el
   navegador (demostración y pantallas):
   · Unidades de negocio y planes, cada uno con su contrato:
       Care Salud: Plan Único (PMO, solo aportes · RENAS), Génesis Híbrido
       (aportes RENAS + diferencia de bolsillo por edad) y Génesis Directo
       (prepago puro · RENEM). Celius y MyC: Contrato PMO (aportes · RENAS).
   · Máquina de estados en 4 etapas, con enrutamiento según el plan:
       1 Ingresada / Administración de Auditoría (documentos y aportes)
       2 Auditoría telefónica y/o contrato + DDJJ firmados por el afiliado
       3 Auditoría Médica: sello (hash) de la auditora y aprobación con hash
         del Médico Auditor, o el override del Administrador Principal
       4 Vuelta a Administración: en los planes con traspaso de aportes,
         Administración le pide la Clave Fiscal al broker (recién ahora: no
         tiene sentido pedirla antes de la aprobación médica), el broker la
         carga cifrada o marca la autogestión, y se envía el QR de ARCA.
         El Directo no lleva QR. Después, el cierre definitivo.
     Observada (amarillo) y Rechazada (rojo) con motivos de un catálogo.
   · La edad sale siempre de la fecha de nacimiento (nadie la tipea).
   · Documentación «obligatoria para enviar a auditoría» y «opcional /
     diferida» (el DNI de los familiares se pide después, para la credencial).
     El broker solo aporta videollamadas (nunca audios de llamadas: la
     auditoría telefónica la hacen las auditoras internas).
   · Trazabilidad del legajo: quién hizo cada paso, con nombre y apellido,
     fecha y hora y el hash que corresponda.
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
    celius: { id: 'celius', nombre: 'Celius', modalidades: ['pmo'] },
    myc: { id: 'myc', nombre: 'MyC', modalidades: ['pmo'] }
  };
  /**
   * Códigos con los que se guardaron las Fichas y los planes antes del cambio de nombre (Celsius → Celius,
   * MIC → MyC): siguen funcionando. En el documento firmado (versiones 2 y 3) la unidad se identifica con
   * su código original, para que las firmas anteriores al cambio de nombre sigan verificando.
   */
  const UNIDADES_ANTERIORES = { celsius: 'celius', mic: 'myc' };
  const CODIGO_FIRMADO = { celius: 'celsius', myc: 'mic' };
  const idUnidad = (u) => UNIDADES_ANTERIORES[u] || u || '';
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
  const unidadDe = (f) => UNIDADES[idUnidad(f && f.unidad)] || UNIDADES.care;
  const modalidadDe = (f) => MODALIDADES[f && f.modalidad] || MODALIDADES.directo;
  /** «Care Salud · Génesis Híbrido», «Celius · PMO». */
  const planCorto = (f) => `${unidadDe(f).nombre} · ${modalidadDe(f).corto}`;
  const VINCULOS = ['Cónyuge', 'Concubino/a', 'Hijo/a', 'Hijo/a del cónyuge', 'Menor a cargo', 'Otro'];
  const NACIONALIDADES = ['Argentina', 'Boliviana', 'Brasileña', 'Chilena', 'Colombiana', 'Paraguaya', 'Peruana', 'Uruguaya', 'Venezolana', 'Otra'];
  /* ---------- Domicilio del titular ---------- */
  /** Las 24 jurisdicciones (23 provincias y la Ciudad Autónoma de Buenos Aires). */
  const PROVINCIAS = ['Buenos Aires', 'Ciudad Autónoma de Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego, Antártida e Islas del Atlántico Sur', 'Tucumán'];
  const PAIS_DEFECTO = 'Argentina';
  const PAISES = ['Argentina', 'Bolivia', 'Brasil', 'Chile', 'Colombia', 'Paraguay', 'Perú', 'Uruguay', 'Venezuela', 'España', 'Italia', 'Estados Unidos'];
  const esArgentina = (pais) => norm(pais || PAIS_DEFECTO) === 'argentina';
  /** Código postal argentino: el de 4 números (1414) o el CPA de 8 caracteres (C1414AAB). */
  const cpValido = (cp, pais = PAIS_DEFECTO) => { const c = String(cp || '').replace(/\s+/g, '').toUpperCase(); return esArgentina(pais) ? /^\d{4}$/.test(c) || /^[A-HJ-NP-Z]\d{4}[A-Z]{3}$/.test(c) : c.length >= 3 && c.length <= 12; };
  /** «Av. Corrientes 1234, CABA (C1043), Ciudad Autónoma de Buenos Aires, Argentina». */
  const domicilioTexto = (t = {}) => [t.domicilio, t.localidad && `${t.localidad}${t.codigoPostal ? ` (${t.codigoPostal})` : ''}`, t.provincia, t.pais].filter(Boolean).join(', ');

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
    'celius:pmo': { id: 'celius-pmo', titulo: 'Contrato PMO · Celius', registro: 'RENAS', clausulas: ['Cobertura: Programa Médico Obligatorio vigente (Resolución 201/2002 MS y sus actualizaciones).'].concat(CLAUSULAS_APORTES, ['Cuota: sin cuota de bolsillo; los aportes cubren el PMO.'], CLAUSULAS_COMUNES) },
    'myc:pmo': { id: 'myc-pmo', titulo: 'Contrato PMO · MyC', registro: 'RENAS', clausulas: ['Cobertura: Programa Médico Obligatorio vigente (Resolución 201/2002 MS y sus actualizaciones).'].concat(CLAUSULAS_APORTES, ['Cuota: sin cuota de bolsillo; los aportes cubren el PMO.'], CLAUSULAS_COMUNES) }
  };
  /** Plantilla de contrato de la Ficha (null si el plan no lleva contrato, como el Plan Único). Dirección puede reemplazarla en config.ventas.plantillas. */
  function plantillaContrato(f, db) {
    if (!modalidadDe(f).contrato) return null;
    const clave = `${unidadDe(f).id}:${modalidadDe(f).id}`;
    const base = PLANTILLAS_CONTRATO[clave];
    const propia = (((db || {}).config || {}).ventas || {}).plantillas;
    // Una plantilla propia guardada con el código anterior de la unidad también vale
    const anterior = `${CODIGO_FIRMADO[unidadDe(f).id] || unidadDe(f).id}:${modalidadDe(f).id}`;
    return base ? Object.assign({ clave, unidad: unidadDe(f).nombre }, base, (propia && (propia[clave] || propia[anterior])) || {}) : null;
  }

  /**
   * Edad a una fecha. Sale de la fecha de nacimiento: el campo «Edad» de la Ficha es de solo
   * lectura y se recalcula al guardar. (Las Fichas viejas sin fecha usan la edad que tenían.)
   */
  const edadDe = (p, hoy) => (p && p.nacimiento ? fechas.edad(p.nacimiento, hoy) : p && p.edad != null && p.edad !== '' ? num(p.edad) : null);
  const fechaIsoValida = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false; const d = new Date(`${s}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
  /** '' si la fecha de nacimiento sirve; si no, el problema. `deQuien`: «del titular», «del familiar 2 (Mateo)». */
  function problemaNacimiento(nac, deQuien, hoy = fechas.hoy()) {
    if (!nac) return `Indicá la fecha de nacimiento ${deQuien}.`;
    if (!fechaIsoValida(nac)) return `La fecha de nacimiento ${deQuien} no es válida.`;
    if (nac > hoy) return `La fecha de nacimiento ${deQuien} es posterior a hoy.`;
    if (fechas.edad(nac, hoy) > 120) return `Revisá la fecha de nacimiento ${deQuien}: da más de 120 años.`;
    return '';
  }
  /** Edad que se guarda (derivada): número o '' si no hay una fecha válida. */
  const edadGuardada = (nac, hoy = fechas.hoy()) => (fechaIsoValida(nac) && nac <= hoy ? fechas.edad(nac, hoy) : '');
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
    if (plan && plan.unidad && idUnidad(plan.unidad) !== unidadDe(f).id) avisos.push(`El plan «${plan.nombre}» es de otra unidad de negocio.`);
    return { modalidad: m.id, unidad: unidadDe(f).id, plan: plan ? plan.nombre : '', detalle, capitas, precio, aportes, bolsillo, avisos };
  }

  /* ---------- Documentos ---------- */
  /**
   * `permanente`: queda en el legajo y nadie lo puede borrar ni sobrescribir (las versiones nuevas se suman).
   * `soloVideo`: el broker sube únicamente videollamadas (nunca audios de llamadas: la auditoría
   * telefónica la hacen las auditoras internas). `diferido`: se puede pedir después del envío
   * (el DNI de los familiares, para la credencial) y no forma parte de lo que se firma.
   */
  const TIPOS_DOC = {
    dni_frente: { nombre: 'DNI del titular · frente', ia: true },
    dni_dorso: { nombre: 'DNI del titular · dorso', ia: true },
    dni: { nombre: 'DNI del titular (frente y dorso)', ia: true },
    dni_familiar: { nombre: 'DNI de los familiares', ia: true, diferido: true, ayuda: 'Opcional: no frena el envío. Si no lo subís ahora, el equipo lo pide después del QR y lo suma al legajo, para la credencial.' },
    partida: { nombre: 'Partidas (nacimiento, matrimonio o convivencia)', ayuda: 'Obligatorias si hay familiares a cargo: validan el vínculo.' },
    codem: { nombre: 'CODEM', ia: true },
    sabana: { nombre: 'Sábana de aportes', ia: true, ayuda: 'Podés subir más de un archivo (por ejemplo, un PDF por período).' },
    cdil: { nombre: 'CDIL', ia: true },
    cert_negativa: { nombre: 'Certificación negativa', ia: true },
    ddjj: { nombre: 'DDJJ de salud en papel (escaneada)', ia: true, ayuda: 'Opcional: la DDJJ que vale es la que firma el afiliado.' },
    consentimiento: { nombre: 'Videollamada de respaldo (solo video)', multimedia: true, soloVideo: true, ayuda: 'Solo videollamadas grabadas (MP4, MOV, WEBM, MKV…). No se aceptan audios de llamadas: la auditoría telefónica la hacen nuestras auditoras.' },
    grabacion_auditoria: { nombre: 'Grabación de la auditoría telefónica', multimedia: true, interno: true, permanente: true },
    contrato: { nombre: 'Contrato', generado: true, permanente: true },
    ddjj_firmada: { nombre: 'DDJJ de salud', generado: true, permanente: true },
    formulario_traspaso: { nombre: 'Formulario de traspaso con QR', generado: true, permanente: true },
    qr_arca: { nombre: 'QR de ARCA', interno: true, permanente: true },
    comprobante_traspaso: { nombre: 'Constancia de la opción de cambio' },
    otro: { nombre: 'Otro documento' }
  };
  const esPermanente = (d) => !!d && (!!(TIPOS_DOC[d.tipo] || {}).permanente || /^evidencia/.test(d.tipo));
  /**
   * Documentación «obligatoria para enviar a auditoría», según la modalidad y el grupo familiar:
   * el DNI del titular, las partidas si hay familiares a cargo y, con aportes, CODEM, sábana, CDIL
   * y certificación negativa. El DNI de los familiares, la DDJJ en papel y la videollamada son opcionales.
   */
  function requeridos(f) {
    const m = modalidadDe(f);
    const r = ['dni_frente', 'dni_dorso'];
    if ((f.familiares || []).length) r.push('partida');
    if (m.aportes) r.push('codem', 'sabana', 'cdil', 'cert_negativa');
    return r;
  }
  /** «Opcional / diferida»: no frena el envío. */
  function opcionales(f) {
    const r = [];
    if ((f.familiares || []).length) r.push('dni_familiar');
    r.push('consentimiento', 'ddjj', 'otro');
    return r;
  }
  const GRUPOS_DOC = { obligatoria: 'Obligatoria para enviar a auditoría', opcional: 'Opcional / Diferida' };
  /** Las dos listas de la sección de documentación, en orden. */
  const documentacion = (f) => ({ obligatoria: requeridos(f), opcional: opcionales(f) });
  /** Tipos que el broker puede subir en esa Ficha (los internos y los generados, nunca). */
  const subeBroker = (f, tipo) => requeridos(f).concat(opcionales(f)).includes(tipo);
  /**
   * ¿El broker puede agregar ese documento ahora? En carga, todos los suyos. Después del envío, nada:
   * solo si Auditoría la observó y la administrativa habilitó ese documento (ver «Correcciones habilitadas»).
   * El DNI de los familiares que se pide para la credencial lo agrega el equipo interno.
   */
  function brokerPuedeSubir(f, tipo) {
    const T = TIPOS_DOC[tipo];
    if (!f || !T || T.interno || T.generado || !subeBroker(f, tipo)) return false;
    if (f.estado === 'borrador') return true;
    return brokerPuedeCorregir(f, parteDeDoc(tipo));
  }
  /**
   * Lo diferido (el DNI de los familiares, para la credencial) lo suma el equipo interno en cualquier etapa,
   * también con la Ficha aprobada: no forma parte de lo firmado. En una Ficha rechazada o desistida, no.
   */
  const subeDiferidoInterno = (f) => !!f && !esRechazada(f) && f.estado !== 'desistida';
  /** Permiso que cubre un tipo de documento: el DNI del titular es «dni»; el resto, «doc:<tipo>». */
  const parteDeDoc = (tipo) => (/^dni(_frente|_dorso)?$/.test(tipo) ? 'dni' : `doc:${tipo}`);

  /* ---------- Correcciones habilitadas en una Ficha observada ---------- */
  /**
   * El broker edita la Ficha solo en carga (borrador). Una vez enviada no cambia nada, salvo que
   * Auditoría la observe: entonces la administrativa comercial tilda qué puede corregir (secciones de
   * datos y documentos puntuales) y el broker solo toca eso. La unidad, el plan y el medio de pago, nunca.
   */
  const SECCIONES_CORREGIBLES = { titular: 'Datos del titular', grupo: 'Grupo familiar', laboral: 'Datos laborales y aporte', ddjj: 'Pre-auditoría de la DDJJ de salud', dni: 'DNI del titular (fotos de frente y dorso)' };
  /** Lo que habilitar el grupo familiar arrastra: la DDJJ y la documentación de los familiares que se sumen. */
  const ARRASTRA_GRUPO = ['ddjj', 'doc:partida', 'doc:dni_familiar'];
  const SECCIONES_DATOS = ['titular', 'grupo', 'laboral', 'ddjj'];
  /** ¿Se generó (o se presentó) el formulario de traspaso? Lleva impresos los datos de la Ficha. */
  const traspasoIniciado = (f) => !!f && !!f.traspaso && (!!f.traspaso.formularioId || !!f.traspaso.numeroTramite || ['formulario', 'en_tramite', 'rechazado'].includes(f.traspaso.estado));
  /**
   * ¿Ya empezó la gestión de ARCA? (Administración pidió la Clave Fiscal, se envió el QR o se generó el
   * formulario de traspaso). Una Ficha anterior que traía la clave desde la carga no la empezó por eso. Sirve
   * igual con la copia del broker, que trae `solicitadaEn`, `qrEnviadoEn` y el estado del traspaso.
   */
  const arcaIniciada = (f) => !!f && usaArca(f) && ((!!f.arca && (!!f.arca.solicitadaEn || !!f.arca.qrEnviadoEn || !!(f.arca.qr && f.arca.qr.enviadoEn))) || traspasoIniciado(f));
  /**
   * ¿La observación es (o sería) posterior a la aprobación médica? En el Estado 4 los datos ya no se cambian:
   * lo firmaron la auditora y el Médico Auditor (o el override) y ya empezó la gestión de ARCA. Solo documentos.
   * También si la Ficha volvió a firmarse después de empezar la gestión de ARCA (por ejemplo, un documento
   * nuevo tras una observación del Estado 4): el QR salió con esos datos y no se pueden cambiar.
   */
  const observacionPosMedica = (f) => !!f && (num((ESTADOS[f.estado === 'observada' ? f.estadoAntesDeObservar : f.estado] || {}).etapa) >= 4 || arcaIniciada(f));
  const SIN_DATOS_POS_MEDICA = 'La observación es posterior a la aprobación médica: los datos ya no se cambian. Solo se pueden habilitar documentos.';
  /** Opciones que tilda la administrativa en esa Ficha: [{ id, nombre, grupo: 'datos' | 'docs' }]. */
  function opcionesCorreccion(f) {
    const datos = (observacionPosMedica(f) ? [] : SECCIONES_DATOS).filter((s) => s !== 'laboral' || modalidadDe(f).aportes).map((s) => ({ id: s, nombre: SECCIONES_CORREGIBLES[s], grupo: 'datos' }));
    const tipos = requeridos(f).concat(opcionales(f)).filter((t) => parteDeDoc(t) !== 'dni');
    return datos.concat([{ id: 'dni', nombre: SECCIONES_CORREGIBLES.dni, grupo: 'docs' }], tipos.map((t) => ({ id: `doc:${t}`, nombre: TIPOS_DOC[t].nombre, grupo: 'docs' })));
  }
  /** Deja solo permisos válidos para esa Ficha, en orden. Habilitar el grupo familiar suma su DDJJ y sus partidas. */
  function normalizarPermisos(f, lista) {
    const pedidos = new Set((Array.isArray(lista) ? lista : []).map(String));
    const validos = opcionesCorreccion(f).map((o) => o.id);
    if (pedidos.has('grupo') && validos.includes('grupo')) ARRASTRA_GRUPO.forEach((x) => { pedidos.add(x); if (!validos.includes(x)) validos.push(x); });
    return validos.filter((x) => pedidos.has(x));
  }
  /** Permisos vigentes de la observación (una observación sin permisos no habilita nada). */
  const permisosObservacion = (f) => (f && f.estado === 'observada' && f.observacion && Array.isArray(f.observacion.permisos) ? f.observacion.permisos : []);
  /**
   * ¿El broker puede corregir esa parte? `parte`: unidad, titular, dni, laboral, grupo, ddjj o «doc:<tipo>».
   * En carga, todo; observada, solo lo habilitado (la unidad y el plan, nunca); en cualquier otro estado, nada.
   */
  function brokerPuedeCorregir(f, parte) {
    if (!f) return false;
    if (f.estado === 'borrador') return true;
    if (f.estado !== 'observada' || parte === 'unidad') return false;
    // Después de la aprobación médica, los datos no (aunque un permiso viejo los nombre)
    if (SECCIONES_DATOS.includes(parte) && observacionPosMedica(f)) return false;
    return permisosObservacion(f).includes(parte);
  }
  /**
   * Secciones que el broker cambió en esta observación (las guarda marcarCorreccion). Una corrección anterior
   * a este registro solo dice si cambió datos o la DDJJ: cuenta como si hubiera cambiado todo eso.
   */
  const partesDeCorreccion = (c) => (Array.isArray(c.partes) ? c.partes : (c.datos ? ['unidad', 'titular', 'grupo', 'laboral'] : []).concat(c.ddjj ? ['ddjj'] : []));
  /**
   * Lo que el broker cambió en esta observación, con lo que arrastra el grupo familiar (un familiar nuevo
   * necesita su DDJJ y su partida). Sus problemas frenan el reenvío aunque después le saquen el permiso.
   * `arrastre: false`: solo las secciones que tocó (para mostrarlas).
   */
  function partesCambiadas(f, { arrastre = true } = {}) {
    const r = new Set(partesDeCorreccion((f && f.correccion) || {}));
    if (arrastre && r.has('grupo')) ARRASTRA_GRUPO.forEach((x) => r.add(x));
    return Array.from(r);
  }
  /** ¿Habilitaron algún documento? (la sección Documentación muestra el lápiz). */
  const brokerCorrigeDocs = (f) => !!f && (f.estado === 'borrador' || permisosObservacion(f).some((x) => /^doc:/.test(x)));
  /** Nombres de los permisos, para mostrarlos: «Datos del titular, CODEM y Sábana de aportes». */
  function textoPermisos(f, lista) {
    const ops = opcionesCorreccion(f);
    const nombres = (lista || []).map((id) => (ops.find((o) => o.id === id) || {}).nombre || SECCIONES_CORREGIBLES[id] || (TIPOS_DOC[String(id).replace(/^doc:/, '')] || {}).nombre || '').filter(Boolean);
    return nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}` : nombres[0] || '';
  }
  /** Para el legajo y el historial: qué quedó habilitado en la observación. */
  const textoCorrecciones = (f) => textoPermisos(f, permisosObservacion(f)) || 'Ninguna: el broker no cambia datos ni documentos';
  const SIN_DATOS_HABILITADOS = 'En esta observación Auditoría no te habilitó cambios en los datos: corregí solo lo habilitado y reenviala, o consultá por el chat.';
  const SIN_DOC_HABILITADO = 'Una vez enviada, solo se suben los documentos que Auditoría habilita al observarla.';
  /** Auditoría sacó el permiso de la sección que el broker estaba editando: lo de esa sección no se guarda. */
  const seccionYaNoHabilitada = (s) => `Auditoría cambió lo que podés corregir: «${SECCIONES_CORREGIBLES[s] || { unidad: 'Unidad de negocio y plan', docs: 'Documentación' }[s] || 'esa sección'}» ya no está habilitada. Lo que cambiaste ahí no se guardó.`;
  /** El titular no puede quedar sin nombre ni con un DNI o un CUIL/CUIT que no sirvan ('' si está bien). */
  function problemaIdentidadTitular(t) {
    const x = t || {};
    if (!String(x.nombre || '').trim() || !String(x.apellido || '').trim()) return 'El nombre y el apellido del titular no pueden quedar vacíos.';
    if (!dniValido(x.dni)) return 'El DNI del titular no es válido (7 u 8 números).';
    if (!cuitValido(x.cuit)) return 'El CUIL/CUIT del titular no es válido.';
    if (dniDeCuit(x.cuit) !== dniNorm(x.dni)) return 'El CUIL/CUIT del titular no corresponde a su DNI.';
    return '';
  }
  /** Lo que se tilda solo al elegir el motivo (la administrativa lo puede cambiar). */
  const PERMISOS_SUGERIDOS = { 'obs-dni': ['titular', 'dni'], 'obs-codem': ['doc:codem'], 'obs-sabana': ['doc:sabana'], 'obs-aportes': ['laboral', 'doc:sabana'], 'obs-partida': ['doc:partida'], 'obs-ddjj': ['ddjj'] };
  const permisosSugeridos = (f, motivoId) => normalizarPermisos(f, PERMISOS_SUGERIDOS[motivoId] || []);
  /**
   * Al guardar una Ficha observada, de lo que mandó el broker solo se toma lo habilitado; el resto queda
   * como estaba. La unidad, el plan y la modalidad de pago no cambian, y lo que firmó el afiliado se conserva.
   */
  function fusionarCorreccion(f, d) {
    if (!f || f.estado !== 'observada') return d;
    const copia = (x) => JSON.parse(JSON.stringify(x));
    const ok = (s) => brokerPuedeCorregir(f, s);
    const r = Object.assign({}, d, { unidad: unidadDe(f).id, modalidad: f.modalidad, planId: f.planId, modalidadPago: f.modalidadPago || '', medioPago: f.medioPago || '', notasBroker: f.notasBroker || '' });
    if (!ok('titular')) r.titular = copia(f.titular || {});
    if (!ok('grupo')) r.familiares = copia(f.familiares || []);
    if (!ok('laboral')) r.laboral = copia(f.laboral || {});
    if (!ok('ddjj')) r.ddjj = copia(f.ddjj || {});
    else {
      // La DDJJ se limpia contra el grupo que queda de verdad (no contra el que mandó el cliente)
      r.ddjj = Object.assign(limpiarDdjj(d.ddjj, { titular: r.titular, familiares: r.familiares }), { completada: !!(d.ddjj && d.ddjj.completada) });
      if (f.ddjj && f.ddjj.afiliado) r.ddjj.afiliado = f.ddjj.afiliado;
    }
    return r;
  }
  /** «Cambiar lo que puede corregir»: Auditoría ajusta los permisos de una Ficha que ya está observada. */
  function habilitarCorrecciones(f, quien, permisos, { ahora = new Date().toISOString() } = {}) {
    if (f.estado !== 'observada' || !f.observacion) throw falla(409, 'La Ficha no está observada.');
    const antes = permisosObservacion(f);
    const nuevos = normalizarPermisos(f, permisos);
    Object.assign(f.observacion, { permisos: nuevos, permisosPor: quienDe(quien), permisosEn: ahora });
    return { antes, nuevos };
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
  /** DNI argentino: 7 u 8 números (un CUIL de 11 no es un DNI). */
  const dniValido = (d) => /^\d{7,8}$/.test(dniNorm(d));
  const formatoCuit = (c) => { const d = dig(c); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d[10]}` : String(c || ''); };

  /* ---------- Lista negra ---------- */
  /** Identificadores de una Ficha: CUIT del titular (y su DNI interno), DNI del titular y de cada familiar. */
  function identificadores(f) {
    const out = [];
    const t = f.titular || {};
    // Primero el DNI declarado; el que está adentro del CUIT solo suma si es distinto (CUIT ajeno: señal de fraude)
    if (dniNorm(t.dni)) out.push({ tipo: 'dni', valor: dniNorm(t.dni), de: 'Titular' });
    if (dig(t.cuit)) out.push({ tipo: 'cuit', valor: dig(t.cuit), de: 'Titular' }, { tipo: 'dni', valor: dniDeCuit(t.cuit), de: 'Titular (DNI del CUIT)' });
    // Un CUIL cargado en el lugar del DNI también se revisa por el DNI que tiene adentro
    (f.familiares || []).forEach((x) => { const d = dniNorm(x.dni); if (d) out.push({ tipo: 'dni', valor: d.length === 11 && cuitValido(d) ? dniDeCuit(d) : d, de: `${x.vinculo || 'Familiar'}: ${nombreDe(x)}` }); });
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
  /** Las etapas del circuito con un nombre que se entiende a simple vista y una línea que dice qué pasa ahí. */
  const FASES = [
    { id: 'carga', n: 0, nombre: 'Borrador (En carga)', corto: 'Borrador', sub: 'El broker la está completando' },
    { id: 'ingreso', n: 1, nombre: '1. Revisión administrativa', corto: 'Revisión administrativa', sub: 'Control de DNI, CODEM, sábanas y aportes' },
    { id: 'enrutamiento', n: 2, nombre: '2. Auditoría telefónica / Contratos', corto: 'Telefónica / Contratos', sub: 'Llamada de auditoría (PMO/Híbrido) y firma de contrato + DDJJ' },
    { id: 'medica', n: 3, nombre: '3. Auditoría médica / Gerencia', corto: 'Médica / Gerencia', sub: 'Aprobación del Médico Auditor o Diego Andrés Romano' },
    { id: 'cierre', n: 4, nombre: '4. Cierre y emisión de QR', corto: 'Cierre y QR', sub: 'Vuelta a Administración para OK final y traspaso ARCA' }
  ];
  /** `color`: el del semáforo del estado (lo usan la etiqueta, el tablero del broker y el bot). */
  const ESTADOS = {
    borrador: { fase: 'carga', etapa: 0, nombre: 'Borrador', color: 'gris', broker: 'En carga' },
    enviada: { fase: 'ingreso', etapa: 1, nombre: 'Ingresada', color: 'azul', broker: 'Ingresada' },
    en_auditoria: { fase: 'ingreso', etapa: 1, nombre: 'En Administración de Auditoría', color: 'azul', broker: 'En Administración de Auditoría' },
    auditoria_medica: { fase: 'ingreso', etapa: 1, nombre: 'En auditoría médica (DDJJ)', color: 'azul', broker: 'En auditoría médica' },
    auditoria_telefonica: { fase: 'enrutamiento', etapa: 2, nombre: 'Auditoría telefónica', color: 'azul', broker: 'Auditoría telefónica' },
    firma_afiliado: { fase: 'enrutamiento', etapa: 2, nombre: 'Contrato y DDJJ: firma del afiliado', color: 'azul', broker: 'Esperando la firma del afiliado' },
    firma_auditora: { fase: 'medica', etapa: 3, nombre: 'Auditoría Médica: sello de la auditora', color: 'azul', broker: 'En Auditoría Médica: revisión de las auditoras' },
    firma_medico: { fase: 'medica', etapa: 3, nombre: 'Auditoría Médica: aprobación del Médico Auditor', color: 'azul', broker: 'En Auditoría Médica: Médico Auditor' },
    traspaso: { fase: 'cierre', etapa: 4, nombre: 'Administración: Clave Fiscal y QR de ARCA', color: 'azul', broker: 'En Administración: QR de ARCA' },
    clave_fiscal: { fase: 'cierre', etapa: 4, nombre: 'Administración: Clave Fiscal pedida al broker', color: 'azul', broker: 'Clave Fiscal solicitada: completala', accionBroker: true },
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
  /** Las 5 fases (carga y las 4 etapas) con su nombre fijo; `detalle`: lo que lleva en este plan. */
  const fasesDe = (f) => FASES.map((x) => (x.id === 'enrutamiento' ? Object.assign({}, x, { detalle: nombreEnrutamiento(f) }) : x.id === 'cierre' ? Object.assign({}, x, { detalle: modalidadDe(f).traspaso ? 'Clave Fiscal, QR de ARCA y cierre' : 'Cierre (sin QR de ARCA)' }) : x));
  /** Etapas de firma que exige la modalidad, en orden. Sin contrato: no firma el afiliado. El Médico Auditor (o el override) siempre al final. */
  const etapasFirma = (f) => (modalidadDe(f).contrato ? ['afiliado', 'auditora', 'medico'] : ['auditora', 'medico']);
  const ESTADO_FIRMA = { afiliado: 'firma_afiliado', auditora: 'firma_auditora', medico: 'firma_medico', override: 'firma_medico' };
  const ETAPA_NOMBRE = { afiliado: 'Afiliado', auditora: 'Auditora', medico: 'Médico Auditor', override: 'Override gerencial' };

  /**
   * Enrutamiento condicional: a qué estado pasa la Ficha cuando termina el paso actual.
   * Es la única fuente de verdad del orden; el servidor rechaza cualquier otro salto.
   *   Único:   1 → telefónica → 3 auditora → médico → 4 Clave Fiscal → QR → cierre
   *   Híbrido: 1 → telefónica → contrato y DDJJ → 3 → 4 Clave Fiscal → QR → cierre
   *   Directo: 1 → contrato y DDJJ → 3 → 4 cierre (sin Clave Fiscal ni QR)
   *   PMO (Celius y MyC): igual que el Híbrido, con el Contrato PMO.
   * En la etapa 4, «traspaso» es Administración: pide la Clave Fiscal («clave_fiscal», la completa
   * el broker y vuelve a «traspaso») y después carga el QR, que la pasa a «por_aprobar». Si la Ficha
   * vuelve a firmarse en la etapa 4, retoma la gestión de ARCA donde había quedado.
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
      // Después de la última firma, Administración retoma la gestión de ARCA donde había quedado (si se volvió
      // a firmar en el Estado 4, por ejemplo por un documento nuevo tras una observación): con la Clave Fiscal
      // pedida y sin cargar, vuelve a esperar al broker; con el QR ya enviado, la gestión terminó y sigue al cierre
      if (!m.traspaso) return 'por_aprobar';
      const arca = estadoArca(f);
      return arca === 'finalizada' ? 'por_aprobar' : arca === 'solicitada' ? 'clave_fiscal' : 'traspaso';
    }
    if (e === 'clave_fiscal') return 'traspaso';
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
    return fases.map((x, i) => ({ id: x.id, n: x.n, nombre: x.nombre, corto: x.corto, sub: x.sub, detalle: x.detalle || '', estado: f.estado === 'aprobada' || (actual >= 0 && i < actual) ? 'hecha' : i === actual ? (f.estado === 'observada' ? 'observada' : 'actual') : 'pendiente' }));
  }

  /**
   * Etapas tal como las ve el equipo y el broker (tarjetas, filtros, bandeja y tablero): agrupan los estados
   * internos con el nombre claro de su fase. Observada, Rechazada, Aprobada y Desistida van aparte.
   */
  const ETAPAS = [
    { id: 'borrador', fase: 'carga', color: 'gris', estados: ['borrador'] },
    { id: 'revision', fase: 'ingreso', color: 'azul', estados: ['enviada', 'en_auditoria', 'auditoria_medica'] },
    { id: 'telefonica', fase: 'enrutamiento', color: 'azul', estados: ['auditoria_telefonica', 'firma_afiliado'] },
    { id: 'medica', fase: 'medica', color: 'azul', estados: ['firma_auditora', 'firma_medico'] },
    { id: 'cierre', fase: 'cierre', color: 'azul', estados: ['traspaso', 'clave_fiscal', 'por_aprobar'] },
    { id: 'observada', nombre: 'Observada (Falta corregir)', corto: 'Observada', sub: 'Devuelta al broker por dato o papel faltante', color: 'amarillo', estados: ['observada'] },
    { id: 'rechazada', nombre: 'Rechazada (Lista negra)', corto: 'Rechazada', sub: 'Rechazada y bloqueada', color: 'rojo', estados: ['rechazada', 'no_aprobada'] },
    { id: 'aprobada', nombre: 'Aprobada', corto: 'Aprobada', sub: 'Lista para padrón, credencial y comisión', color: 'verde', estados: ['aprobada'] },
    { id: 'desistida', nombre: 'Desistida', corto: 'Desistida', sub: 'Dada de baja: no sigue el trámite', color: 'gris', estados: ['desistida'] }
  ].map((x) => { const fz = FASES.find((y) => y.id === x.fase); return fz ? Object.assign({ n: fz.n, nombre: fz.nombre, corto: fz.corto, sub: fz.sub }, x) : x; });
  /** La etapa de una Ficha (la del borrador si el estado no se conoce). */
  const etapaDe = (f) => ETAPAS.find((x) => x.estados.includes((f && f.estado) || 'borrador')) || ETAPAS[0];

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
    // La Clave Fiscal incorrecta no se observa: Administración la vuelve a pedir (Estado 4)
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
  /** Observar (amarillo): motivo del catálogo + comentario opcional + lo que el broker puede corregir. Lo corrige y la reenvía. */
  function observar(db, f, quien, { motivoId, comentario = '', ahora = new Date().toISOString(), motivo: m0, permisos = [] } = {}) {
    if ((ESTADOS[f.estado] || {}).final || ['borrador', 'observada'].includes(f.estado)) throw falla(409, 'Esta Ficha no se puede observar ahora.');
    const m = m0 || resolverMotivo(db, 'observada', motivoId);
    const c = String(comentario || '').trim().slice(0, 1000);
    // `permisos`: lo que la administrativa habilita al broker para corregir (sin permisos, no toca nada)
    f.observacion = { motivoId: m.id, motivo: m.texto, comentario: c, permisos: normalizarPermisos(f, permisos), por: quienDe(quien), en: ahora };
    f.auditoria = Object.assign(f.auditoria || {}, { observacion: `${m.texto}${c ? `: ${c}` : ''}` });
    f.estadoAntesDeObservar = f.estado === 'enviada' ? 'en_auditoria' : f.estado;
    return transicion(f, 'observada', quien, { ahora, detalle: m.texto });
  }
  /**
   * Reenvío del broker después de una observación: vuelve al paso en el que estaba, o al que
   * indique `destino` (ver destinoReenvio: si corrigió datos o cambió lo firmado, no vuelve igual).
   */
  function reenviar(f, quien, { ahora = new Date().toISOString(), destino = null, detalle = '' } = {}) {
    if (f.estado !== 'observada') throw falla(409, 'La Ficha no está observada.');
    f.observacionAnterior = f.observacion;
    f.observacion = null;
    if (f.correccion) f.correcciones = (f.correcciones || []).concat([Object.assign({}, f.correccion, { reenviadaEn: ahora })]).slice(-20);
    delete f.correccion;
    return transicion(f, destino || f.estadoAntesDeObservar || 'en_auditoria', quien, { ahora, detalle: detalle || 'Reenviada con lo pedido' });
  }
  /** ¿El broker puede guardar datos? En carga, sí; observada, si la administrativa habilitó alguna sección de datos. */
  const brokerEditaDatos = (f) => !!f && (f.estado === 'borrador' || ['titular', 'grupo', 'laboral', 'ddjj'].some((s) => brokerPuedeCorregir(f, s)));
  /** Partes que se comparan al guardar una Ficha observada (la edad no: sale de la fecha). */
  const sinEdad = (p) => { const x = Object.assign({}, p || {}); delete x.edad; return x; };
  const huellaPartes = (f) => ({
    datos: F.hashDe({ unidad: idUnidad(f.unidad), modalidad: f.modalidad || '', planId: f.planId || '', titular: sinEdad(f.titular), familiares: (f.familiares || []).map(sinEdad), laboral: f.laboral || {}, medioPago: f.medioPago || '', modalidadPago: f.modalidadPago || '' }),
    ddjj: F.hashDe({ personas: (f.ddjj || {}).personas || {}, observaciones: (f.ddjj || {}).observaciones || '' }),
    // Una huella por sección, para saber cuáles tocó el broker (la de la DDJJ incluye la confirmación)
    ddjjSeccion: F.hashDe({ personas: (f.ddjj || {}).personas || {}, observaciones: (f.ddjj || {}).observaciones || '', completada: !!(f.ddjj || {}).completada }),
    titular: F.hashDe(sinEdad(f.titular)),
    grupo: F.hashDe((f.familiares || []).map(sinEdad)),
    laboral: F.hashDe(f.laboral || {})
  });
  /**
   * Marca qué corrigió el broker en una Ficha observada (comparando antes y después de guardar). `partes`:
   * las secciones que tocó en esta observación; sus problemas frenan el reenvío aunque después la
   * administrativa le saque el permiso (ver validarEnvio).
   */
  function marcarCorreccion(f, antes, { ahora = new Date().toISOString(), por = null } = {}) {
    const despues = huellaPartes(f);
    const c = f.correccion || {};
    // Lo que ya venía marcado (también una corrección anterior, que no guardaba las secciones)
    const partes = new Set(partesDeCorreccion(c));
    let cambio = false;
    if (antes.datos !== despues.datos) { c.datos = true; cambio = true; }
    if (antes.ddjj !== despues.ddjj) { c.ddjj = true; cambio = true; }
    SECCIONES_DATOS.forEach((k) => {
      const h = k === 'ddjj' ? 'ddjjSeccion' : k;
      if (antes[h] !== undefined && antes[h] !== despues[h]) { partes.add(k); cambio = true; }
    });
    if (partes.size) c.partes = ['unidad'].concat(SECCIONES_DATOS).filter((k) => partes.has(k));
    if (cambio) f.correccion = Object.assign(c, { en: ahora, por });
    return f.correccion || null;
  }
  /**
   * Adónde vuelve una Ficha observada cuando el broker la reenvía:
   * · corrigió datos (titular, familia, laboral): vuelve al Estado 1, a controlarse de nuevo;
   * · cambió la DDJJ o un documento que ya estaba firmado: se anulan las firmas y se vuelve a firmar;
   * · si no: al mismo paso en el que estaba.
   */
  function destinoReenvio(db, f, verificarFirma) {
    const c = f.correccion || {};
    const firmas = firmasDe(db, f.id);
    if (c.datos) return { destino: 'en_auditoria', anular: firmas.length > 0, motivo: 'Se corrigieron datos: vuelve a «1. Revisión administrativa» para controlarse de nuevo.' };
    const rota = firmas.length > 0 && !verificarCadena(db, f, verificarFirma).eslabones.every((x) => x.valida);
    if (firmas.length && (c.ddjj || rota)) return { destino: ESTADO_FIRMA[etapasFirma(f)[0]], anular: true, motivo: 'Cambió lo que ya estaba firmado: se vuelve a firmar.' };
    return { destino: f.estadoAntesDeObservar || 'en_auditoria', anular: false, motivo: '' };
  }
  /** Anula todas las firmas vigentes de la Ficha (quedan registradas) y lo que dependía de ellas. */
  function anularFirmas(db, f, por, ahora = new Date().toISOString()) {
    const n = firmasDe(db, f.id).map((x) => Object.assign(x, { estado: 'anulada', anuladaEn: ahora, anuladaPor: por })).length;
    f.firmaAfiliado = null;
    if (f.ddjj) delete f.ddjj.afiliado;
    delete f.override;
    delete f.medico;
    return n;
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
    // «Caso simple» solo si nada pide al Médico Auditor: ni la DDJJ de la Ficha ni lo que la IA leyó en la DDJJ en papel
    if (m.id === 'caso_simple' && (patologiasDeclaradas(f).length || (f.preDictamen && f.preDictamen.requiereMedico))) throw falla(400, 'La DDJJ declara preexistencias (o la DDJJ en papel menciona patologías): no es un caso simple. Elegí otro motivo o esperá al Médico Auditor.');
    return m;
  }

  /* ---------- SLA: demoras por estado ---------- */
  /** Horas máximas en cada estado (Dirección las cambia en config.ventas.sla). `responsable`: quién la tiene que mover. */
  const SLA_HORAS = { enviada: 4, en_auditoria: 24, auditoria_medica: 24, auditoria_telefonica: 48, firma_afiliado: 72, firma_auditora: 24, firma_medico: 24, traspaso: 240, clave_fiscal: 48, por_aprobar: 24, observada: 72 };
  const RESPONSABLE = { enviada: 'Auditoría', en_auditoria: 'Auditoría', auditoria_medica: 'Médico Auditor', auditoria_telefonica: 'Auditoría', firma_afiliado: 'Afiliado', firma_auditora: 'Auditoría', firma_medico: 'Médico Auditor', traspaso: 'Administración', clave_fiscal: 'Broker', por_aprobar: 'Administración', observada: 'Broker' };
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
   * En qué punto está la Clave Fiscal (null si el plan no la usa):
   *   no_solicitada → (Administración: «Solicitar Clave Fiscal», Estado 4) → solicitada
   *   → (el broker la carga cifrada o marca la autogestión) → cargada → (se envía el QR) → finalizada.
   * Las Fichas anteriores a este circuito, que la traían desde la carga, cuentan como «cargada».
   */
  function estadoArca(f) {
    if (!usaArca(f)) return null;
    const a = f.arca || {};
    if (a.estado) return a.estado;
    if (a.qr && a.qr.enviadoEn) return 'finalizada';
    return a.autogestion || a.clave || a.tieneClave ? 'cargada' : 'no_solicitada';
  }
  const ESTADOS_ARCA = { no_solicitada: 'Sin pedir', solicitada: 'Pedida al broker', cargada: 'Recibida', finalizada: 'QR enviado' };
  /** «WhatsApp y email»: los canales por los que salió un aviso, como se leen. */
  const canalesTexto = (cs) => { const l = (cs || []).map((c) => ({ whatsapp: 'WhatsApp', email: 'email', sms: 'SMS', app: 'la App' }[c] || c)); return l.length > 2 ? `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}` : l.join(' y '); };
  /**
   * Administración le pide la Clave Fiscal al broker. Recién en el Estado 4, después de la aprobación
   * del Médico Auditor (o del override). Si ya había una clave (por ejemplo, no funcionó), se destruye:
   * el que llama lo registra. Devuelve el aviso del bot y si había una clave guardada.
   */
  function solicitarClave(f, quien, { comentario = '', ahora = new Date().toISOString() } = {}) {
    if (!usaArca(f)) throw falla(409, 'Este plan no lleva traspaso de aportes: no hace falta la Clave Fiscal.');
    if (f.estado !== 'traspaso') throw falla(409, 'La Clave Fiscal se pide en «4. Cierre y emisión de QR», cuando la Ficha ya tiene la aprobación del Médico Auditor (o el override).');
    if (estadoArca(f) === 'finalizada') throw falla(409, 'El QR de ARCA ya se envió: la gestión con la Clave Fiscal terminó.');
    const a = Object.assign({}, f.arca || {});
    // Firmas viejas (documento v2) incluían la autogestión: se conserva la que se firmó
    if (!('autogestionFirmada' in a)) a.autogestionFirmada = !!a.autogestion;
    const habiaClave = !!a.clave;
    const c = String(comentario || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const pedido = { en: ahora, por: quienDe(quien), comentario: c };
    f.arca = Object.assign(a, { estado: 'solicitada', solicitudes: (a.solicitudes || []).concat([pedido]).slice(-20), solicitadaEn: ahora, solicitadaPor: pedido.por, comentario: c, autogestion: false, avisarCambioClave: true, clave: null, tieneClave: false, cargadaEn: null, cargadaPor: null });
    if (habiaClave) f.arca.purgadaEn = ahora;
    return { aviso: transicion(f, 'clave_fiscal', quien, { ahora, detalle: c ? `Clave Fiscal solicitada al broker: ${c}` : 'Clave Fiscal solicitada al broker' }), habiaClave };
  }
  /**
   * El broker completa lo que pidió Administración: la Clave Fiscal (ya cifrada con AES-256 por quien
   * llama: el servidor o el navegador de la demostración) o «Autogestión realizada por el afiliado»,
   * que marca la Ficha para NO mandar el aviso de cambio de clave. Vuelve a Administración para el QR.
   */
  function cargarClave(f, quien, { autogestion = false, cifrada = null, ahora = new Date().toISOString() } = {}) {
    if (f.estado !== 'clave_fiscal' || estadoArca(f) !== 'solicitada') throw falla(409, 'Administración todavía no pidió la Clave Fiscal de esta Ficha (o ya la recibió).');
    if (!autogestion && !cifrada) throw falla(400, 'Cargá la Clave Fiscal de ARCA o tildá «Autogestión realizada por el afiliado».');
    Object.assign(f.arca, { estado: 'cargada', autogestion: !!autogestion, avisarCambioClave: !autogestion, clave: autogestion ? null : cifrada, tieneClave: !autogestion, cargadaEn: ahora, cargadaPor: quienDe(quien) });
    return transicion(f, 'traspaso', quien, { ahora, detalle: autogestion ? 'Autogestión realizada por el afiliado: sin Clave Fiscal' : 'Clave Fiscal cargada (cifrada)' });
  }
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
      // «del titular» o «de Juan Pérez»
      const de = p.titular ? 'del titular' : `de ${nombreDe(p) || p.vinculo}`;
      const sin = PREGUNTAS_DDJJ.filter((q) => !r[q.id] || typeof r[q.id].si !== 'boolean');
      if (sin.length) faltan.push(`Respondé las ${sin.length} preguntas que faltan ${de}.`);
      PREGUNTAS_DDJJ.filter((q) => r[q.id] && r[q.id].si && String(r[q.id].detalle || '').trim().length < 3).forEach((q) => faltan.push(`Contá el detalle de «${q.corto}» ${de}.`));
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

  /* ---------- Aporte mínimo PMO ---------- */
  /**
   * Aporte per cápita mínimo para los planes PMO de las tres unidades: el Plan Único de Care Salud y el
   * PMO de Celius y de MyC. Lo cambian solo Comercial y ventas y Dirección (config.ventas.aporteMinimoPmo,
   * con quién y cuándo); el broker ve la regla y nunca el ajuste.
   */
  const APORTE_MINIMO_PMO = 17000;
  const MODALIDADES_PMO = ['unico', 'pmo'];
  const esPmo = (f) => MODALIDADES_PMO.includes(modalidadDe(f).id);
  const ROLES_APORTE_MINIMO = ['comercial', 'admin'];
  const ajustaAporteMinimo = (u) => !!u && ROLES_APORTE_MINIMO.includes(u.rol);
  /** Mínimo vigente: { monto, actualizadoPor, actualizadoEn, historial, porDefecto }. */
  function aporteMinimoPmo(db) {
    const c = (((db || {}).config || {}).ventas || {}).aporteMinimoPmo;
    const x = c && typeof c === 'object' ? c : { monto: c };
    const propio = num(x.monto) > 0;
    return { monto: propio ? Math.round(num(x.monto)) : APORTE_MINIMO_PMO, actualizadoPor: propio ? x.actualizadoPor || null : null, actualizadoEn: propio ? x.actualizadoEn || null : null, historial: Array.isArray(x.historial) ? x.historial : [], porDefecto: !propio };
  }
  /** Nombre del plan PMO de la Ficha: «Plan Único», «PMO de Celius». */
  const nombrePmo = (f) => (modalidadDe(f).id === 'unico' ? 'Plan Único' : `PMO de ${unidadDe(f).nombre}`);
  /** '' si el aporte alcanza (o no es PMO, o todavía no se cargó); si no, el problema. En Care Salud sugiere el Génesis. */
  function problemaAporteMinimo(db, f) {
    if (!esPmo(f)) return '';
    const aporte = num((f.laboral || {}).aportePerCapita);
    const minimo = aporteMinimoPmo(db).monto;
    if (!(aporte > 0) || aporte >= minimo) return '';
    // El plan se cambia solo en carga: después del envío, la unidad y el plan quedan fijos
    const enCarga = !f.estado || f.estado === 'borrador';
    const salida = !enCarga ? ' La unidad y el plan no se cambian después del envío: si el aporte estaba mal cargado, corregilo; si no, consultá con la administrativa comercial.' : unidadDe(f).id === 'care' ? ' Pasala al Génesis Híbrido (aportes + diferencia de bolsillo) o al Génesis Directo (100 % de bolsillo).' : '';
    return `El aporte per cápita (${pesos(aporte)}) no alcanza el mínimo exigido para el ${nombrePmo(f)} (${pesos(minimo)}).${salida}`;
  }
  /**
   * Un monto en pesos escrito como lo escribe la gente: «17.000», «$ 17.000», «17.000,50» o «17000,50».
   * El punto es de miles solo delante de grupos de 3 cifras («17000.50» es 17000,5). NaN si no se entiende.
   */
  function leerPesos(x) {
    if (typeof x === 'number') return x;
    if (typeof x !== 'string') return NaN;
    let s = x.replace(/[$\s\u00a0]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  /** Piso del mínimo: frena los errores de tipeo (17 en lugar de 17.000). */
  const APORTE_MINIMO_PISO = 1000;
  /** Monto nuevo: entero entre $ 1.000 y $ 10.000.000 (se redondea al peso antes de controlarlo). */
  function validarAporteMinimo(monto) {
    const n = leerPesos(monto);
    if (!Number.isFinite(n) || n <= 0) throw falla(400, 'Indicá el monto en pesos, por ejemplo 17.000.');
    const r = Math.round(n);
    if (r < APORTE_MINIMO_PISO) throw falla(400, `El aporte mínimo no puede ser menor a ${pesos(APORTE_MINIMO_PISO)}: revisá el monto (por ejemplo, 17.000).`);
    if (r > 10000000) throw falla(400, 'El monto es demasiado alto.');
    return r;
  }
  /** Guarda el mínimo nuevo con quién y cuándo (y los últimos 20 cambios). Solo Comercial y ventas y Dirección. */
  function fijarAporteMinimo(db, monto, quien, { ahora = new Date().toISOString() } = {}) {
    if (!ajustaAporteMinimo(quien)) throw falla(403, 'El aporte mínimo PMO lo cambian solo Comercial y ventas y Dirección.');
    const n = validarAporteMinimo(monto);
    const ant = aporteMinimoPmo(db);
    // El mismo monto no es un cambio: no se registra ni pisa quién y cuándo lo cambió
    if (n === ant.monto) return { anterior: ant.monto, monto: n, sinCambios: true };
    const por = quienDe(quien);
    db.config = db.config || {};
    db.config.ventas = db.config.ventas || {};
    db.config.ventas.aporteMinimoPmo = { monto: n, actualizadoPor: por, actualizadoEn: ahora, historial: ant.historial.concat([{ monto: n, anterior: ant.monto, por, en: ahora }]).slice(-20) };
    return { anterior: ant.monto, monto: n };
  }

  /* ---------- Obra social actual (padrón RNAS) ---------- */
  /**
   * La obra social que declaró el broker en «Datos laborales», normalizada con el padrón RNAS (buscador:
   * js/core/rnas.js): { tipo, codigo, sigla, nombre, texto, corto }. `tipo`: 'rnas' (con código de 6
   * dígitos), 'fuera' (provincial o de régimen propio, sin código RNAS), 'particular' (sin obra social),
   * 'texto' (Ficha anterior al buscador: texto libre) o '' (sin cargar).
   */
  function obraSocialDe(f) {
    const l = (f && f.laboral) || {};
    const r = (tipo, codigo, sigla, nombre, texto, corto) => ({ tipo, codigo, sigla, nombre, texto, corto });
    if (l.rnas_tipo === 'particular') return r('particular', '', '', '', 'Sin obra social / Particular', 'Particular');
    if (l.rnas_tipo === 'rnas' && /^\d{6}$/.test(String(l.rnas_codigo || ''))) {
      const n = l.rnas_nombre || '';
      return r('rnas', l.rnas_codigo, l.rnas_sigla || '', n, l.rnas_sigla ? `${l.rnas_codigo} · ${l.rnas_sigla} — ${n}` : `${l.rnas_codigo} — ${n}`, l.rnas_sigla || n || l.rnas_codigo);
    }
    if (l.rnas_tipo === 'fuera' && l.rnas_sigla) return r('fuera', '', l.rnas_sigla, l.rnas_nombre || '', `${l.rnas_sigla} — ${l.rnas_nombre || ''} (sin código RNAS)`, l.rnas_sigla);
    const vieja = String(l.obraSocialActual || '').trim();
    return vieja ? r('texto', '', '', vieja, vieja, vieja) : r('', '', '', '', '', '');
  }
  /**
   * '' si sirve para el plan. Los planes con traspaso de aportes (Plan Único, Génesis Híbrido y PMO de Celius
   * y MyC) exigen la obra social de origen del padrón RNAS; en el Génesis Directo es opcional (también
   * «Sin obra social / Particular»).
   */
  function problemaObraSocial(f) {
    const m = modalidadDe(f);
    if (!m.aportes) return '';
    const os = obraSocialDe(f);
    if (os.tipo === 'rnas') return '';
    const plan = m.id === 'pmo' ? `PMO de ${unidadDe(f).nombre}` : m.corto;
    const enCarga = !f.estado || f.estado === 'borrador';
    if (os.tipo === 'fuera') return `${os.sigla} no está inscripta en el RNAS: con esa obra social no se pueden traspasar aportes al ${plan}.${enCarga && unidadDe(f).id === 'care' ? ' Revisá la obra social del titular o pasá la Ficha al Génesis Directo (100 % de bolsillo).' : ' Revisá la obra social actual del titular.'}`;
    if (os.tipo === 'particular') return `El ${plan} traspasa aportes: «Sin obra social / Particular» corresponde solo al Génesis Directo. Elegí la obra social actual del titular en el padrón RNAS.`;
    return 'Elegí la obra social actual del titular en el padrón RNAS (buscala por código, sigla o nombre).';
  }

  /* ---------- Medio de pago de la cuota (solo Génesis) ---------- */
  /**
   * Modalidad que eligió el afiliado para la cuota de bolsillo (Génesis Híbrido y Génesis Directo). El broker
   * SOLO indica la modalidad: nunca carga números de tarjeta, códigos de seguridad ni CBU. Recién con la
   * Ficha Aprobada el afiliado recibe un enlace seguro para adherir su medio de pago o descargar su cupón.
   * `padron`: cómo queda en el padrón de afiliados; `accion`: lo que hace el afiliado con el enlace.
   */
  const MODALIDADES_PAGO = [
    { id: 'debito_credito', nombre: 'Débito automático — Tarjeta de Crédito', padron: 'Tarjeta de crédito', accion: 'adherir tu tarjeta de crédito al débito automático' },
    { id: 'debito_debito', nombre: 'Débito automático — Tarjeta de Débito', padron: 'Tarjeta de débito', accion: 'adherir tu tarjeta de débito al débito automático' },
    { id: 'debito_cbu', nombre: 'Débito automático — CBU / Cuenta Bancaria', padron: 'Débito automático', accion: 'adherir tu cuenta bancaria al débito automático' },
    { id: 'mercado_pago', nombre: 'Mercado Pago', padron: 'Mercado Pago', accion: 'vincular tu cuenta de Mercado Pago' },
    { id: 'cupon', nombre: 'Rapipago / Pago Fácil (cupón / código de pago)', padron: 'Efectivo', accion: 'descargar tu cupón o código de pago (Rapipago / Pago Fácil)' },
    { id: 'transferencia', nombre: 'Transferencia bancaria', padron: 'Transferencia', accion: 'ver los datos para pagar por transferencia bancaria' }
  ];
  const AVISO_SIN_CUOTA = 'Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)';
  const NOTA_PAGO_SEGURO = 'Por seguridad, el broker solo indica la modalidad. Recién cuando la ficha queda Aprobada, el afiliado recibe un enlace seguro (por mail/WhatsApp o en la App) para adherir su medio de pago o descargar su cupón.';
  /** ¿Tiene cuota de bolsillo? Solo los Génesis (Híbrido y Directo); el Plan Único y los PMO, no. */
  const pagaCuota = (f) => !!modalidadDe(f).bolsillo;
  const modalidadPagoPorId = (id) => MODALIDADES_PAGO.find((x) => x.id === id) || null;
  const modalidadPagoDe = (f) => (pagaCuota(f) ? modalidadPagoPorId(f && f.modalidadPago) : null);
  /** Lo que se guarda: el código de la modalidad (en los planes sin cuota, vacío). */
  const limpiarModalidadPago = (modalidad, valor) => ((MODALIDADES[modalidad] || {}).bolsillo && modalidadPagoPorId(valor) ? valor : '');
  /** Para mostrar: la modalidad; en los planes por aportes, el aviso; en una Ficha anterior al cambio, lo que se cargó. */
  function textoModalidadPago(f) {
    if (!pagaCuota(f)) return AVISO_SIN_CUOTA;
    const mp = modalidadPagoDe(f);
    if (mp) return mp.nombre;
    return f && f.medioPago ? `${f.medioPago} (Ficha anterior: sin la modalidad detallada)` : '';
  }
  const PASOS_ADHESION = ['Pendiente de aprobación', 'Enlace seguro enviado', 'Medio de pago adherido'];
  const TEXTO_ADHESION = { pendiente_aprobacion: 'Pendiente de aprobación', listo_para_enviar: 'Ficha aprobada: falta enviar el enlace seguro', enlace_enviado: 'Enlace seguro enviado', adherido: 'Medio de pago adherido', no_corresponde: 'No corresponde: la Ficha no se aprobó' };
  /**
   * Adhesión del medio de pago (solo Génesis): «Pendiente de aprobación» → «Enlace seguro enviado» →
   * «Medio de pago adherido». El enlace se envía recién con la Ficha Aprobada; no se mezcla con la Clave
   * Fiscal de ARCA (Estado 4), que ya terminó.
   */
  function adhesionPago(f) {
    if (!pagaCuota(f)) return { corresponde: false, estado: 'no_corresponde', texto: AVISO_SIN_CUOTA, modalidad: null, pasos: [], puedeEnviar: false, puedeAdherir: false };
    const a = (f && f.adhesionPago) || {};
    const aprobada = f.estado === 'aprobada';
    const cerrada = !aprobada && !!(ESTADOS[f.estado] || {}).final;
    const mp = modalidadPagoDe(f);
    const estado = a.adheridoEn ? 'adherido' : a.enviadoEn ? 'enlace_enviado' : cerrada ? 'no_corresponde' : aprobada ? 'listo_para_enviar' : 'pendiente_aprobacion';
    const paso = (i, hecho, actual, detalle = '') => ({ nombre: PASOS_ADHESION[i], estado: hecho ? 'hecho' : actual ? 'actual' : 'pendiente', detalle });
    return {
      corresponde: true, estado, texto: TEXTO_ADHESION[estado], modalidad: mp,
      enviado: a.enviadoEn ? { en: a.enviadoEn, por: a.enviadoPor || null, canales: a.canales || [], envios: a.envios || 1, simulado: !!a.simulado } : null,
      adherido: a.adheridoEn ? { en: a.adheridoEn, por: a.adheridoPor || null, simulado: !!a.simulado } : null,
      puedeEnviar: aprobada && !!mp && !a.adheridoEn,
      puedeAdherir: aprobada && !!a.enviadoEn && !a.adheridoEn,
      pasos: cerrada ? [] : [paso(0, aprobada, !aprobada, aprobada ? 'Ficha aprobada' : 'Se habilita con el cierre definitivo'), paso(1, !!a.enviadoEn, aprobada && !a.enviadoEn), paso(2, !!a.adheridoEn, !!a.enviadoEn && !a.adheridoEn)]
    };
  }
  /** Lo que recibe el afiliado (WhatsApp, email o la App). Nunca le pide los datos de la tarjeta ni el CBU por mensaje. */
  function mensajeEnlacePago(f, { link = '[enlace seguro]', empresa } = {}) {
    const mp = modalidadPagoDe(f);
    const t = (f && f.titular) || {};
    const emp = empresa || unidadDe(f).nombre;
    return {
      asunto: `Tu medio de pago · ${emp}`,
      texto: `Hola, ${t.nombre || ''}. Tu afiliación a ${emp} fue aprobada. Para ${mp ? mp.accion : 'elegir tu medio de pago'}, entrá a este enlace seguro: ${link} (también lo tenés en la App). Nunca te vamos a pedir los datos de tu tarjeta ni tu CBU por WhatsApp, por teléfono ni por email.`
    };
  }
  /**
   * «Enviar enlace seguro» (Administración, con la Ficha Aprobada). Por ahora es una simulación: queda
   * registrado quién y cuándo, y por qué canales saldría; todavía no hay una pasarela de pago conectada.
   */
  function enviarEnlacePago(f, quien, { ahora = new Date().toISOString(), empresa } = {}) {
    if (!pagaCuota(f)) throw falla(409, `${AVISO_SIN_CUOTA}: no hay medio de pago para adherir.`);
    if (f.estado !== 'aprobada') throw falla(409, 'El enlace seguro se envía recién cuando la Ficha está Aprobada.');
    const mp = modalidadPagoDe(f);
    if (!mp) throw falla(409, 'La Ficha no tiene la modalidad de pago elegida por el afiliado.');
    const a = f.adhesionPago = f.adhesionPago || {};
    if (a.adheridoEn) throw falla(409, 'El afiliado ya adhirió su medio de pago.');
    const t = f.titular || {};
    const canales = [t.celular ? 'whatsapp' : '', t.email ? 'email' : '', 'app'].filter(Boolean);
    const reenvio = !!a.enviadoEn;
    Object.assign(a, { modalidad: mp.id, enviadoEn: ahora, enviadoPor: quienDe(quien), canales, envios: (a.envios || 0) + 1, simulado: true });
    return { reenvio, canales, mensaje: mensajeEnlacePago(f, { empresa }) };
  }
  /** «El afiliado adhirió su medio de pago» (simulado hasta conectar la pasarela, que lo va a avisar sola). */
  function registrarAdhesion(f, quien, { ahora = new Date().toISOString() } = {}) {
    if (!pagaCuota(f)) throw falla(409, `${AVISO_SIN_CUOTA}: no hay medio de pago para adherir.`);
    const a = f.adhesionPago || {};
    if (f.estado !== 'aprobada' || !a.enviadoEn) throw falla(409, 'Primero hay que enviar el enlace seguro al afiliado (con la Ficha Aprobada).');
    if (a.adheridoEn) throw falla(409, 'El medio de pago ya está adherido.');
    Object.assign(a, { adheridoEn: ahora, adheridoPor: quienDe(quien) });
    return a;
  }

  /* ---------- Validaciones de la Ficha ---------- */
  /**
   * Problemas que impiden enviarla a Auditoría, con la parte de la Ficha a la que tocan:
   * unidad, titular, dni, laboral, grupo, ddjj, «doc:<tipo>» o «siempre» (la lista negra).
   */
  function problemasEnvio(db, f, hoy = fechas.hoy()) {
    const p = [];
    // `tambien`: otra sección que lo puede haber causado (el problema cuenta si se puede corregir cualquiera de las dos)
    const add = (parte, texto, tambien = '') => p.push(tambien ? { parte, texto, tambien } : { parte, texto });
    const t = f.titular || {};
    const m = modalidadDe(f);
    if (!(unidadDe(f).modalidades || []).includes(m.id)) add('unidad', `${unidadDe(f).nombre} no tiene el plan ${m.corto}.`);
    if (!t.nombre || !t.apellido) add('titular', 'Completá el nombre y el apellido del titular.');
    if (!dniValido(t.dni)) add('titular', 'El DNI del titular no es válido (7 u 8 números).');
    if (!cuitValido(t.cuit)) add('titular', 'El CUIL/CUIT del titular no es válido.');
    else if (dniDeCuit(t.cuit) !== dniNorm(t.dni)) add('titular', 'El CUIL/CUIT del titular no corresponde a su DNI.');
    // La edad no se tipea: sale de la fecha de nacimiento
    const pn = problemaNacimiento(t.nacimiento, 'del titular', hoy);
    if (pn) add('titular', pn);
    if (!t.nacionalidad) add('titular', 'Indicá la nacionalidad del titular.');
    // Domicilio completo: lo necesitan el padrón y la credencial
    const pais = t.pais || PAIS_DEFECTO;
    if (!String(t.domicilio || '').trim() || !String(t.localidad || '').trim()) add('titular', 'Completá el domicilio y la localidad del titular.');
    if (esArgentina(pais) && !PROVINCIAS.includes(t.provincia)) add('titular', 'Elegí la provincia del domicilio del titular.');
    else if (!esArgentina(pais) && !String(t.provincia || '').trim()) add('titular', 'Indicá la provincia, estado o región del domicilio del titular.');
    if (!cpValido(t.codigoPostal, pais)) add('titular', esArgentina(pais) ? 'El código postal no es válido: 4 números (1414) o el CPA de 8 caracteres (C1414AAB).' : 'Indicá el código postal del domicilio del titular.');
    // El contrato, la DDJJ y el QR de ARCA le llegan por WhatsApp o email
    if (!String(t.celular || '').trim() && !String(t.email || '').trim()) add('titular', 'Cargá el celular o el email del titular: por ahí le llegan el contrato, la DDJJ y el QR de ARCA.');
    if (String(t.email || '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(t.email).trim())) add('titular', 'El email del titular no es válido.');
    if (!f.planId) add('unidad', 'Elegí el plan.');
    // Génesis: la modalidad de pago que eligió el afiliado (solo la modalidad: nada de tarjetas ni CBU)
    if (pagaCuota(f) && !modalidadPagoDe(f)) p.push({ parte: 'unidad', texto: 'Indicá la modalidad de pago elegida por el afiliado para la cuota.', falta: 'indicar la modalidad de pago de la cuota' });
    const vistos = new Map([[dniNorm(t.dni), 'el titular']]);
    (f.familiares || []).forEach((x, i) => {
      const quien = `del familiar ${i + 1}${x.nombre ? ` (${x.nombre})` : ''}`;
      if (!x.nombre || !x.apellido) add('grupo', `Completá el nombre y apellido del familiar ${i + 1}.`);
      if (!dniValido(x.dni)) add('grupo', `El DNI del familiar ${i + 1} no es válido (7 u 8 números; no el CUIL).`);
      // Repetido con el titular: lo puede haber causado un cambio en cualquiera de las dos secciones
      else if (vistos.has(dniNorm(x.dni))) add('grupo', `El DNI del familiar ${i + 1} se repite con ${vistos.get(dniNorm(x.dni))}.`, vistos.get(dniNorm(x.dni)) === 'el titular' ? 'titular' : '');
      else vistos.set(dniNorm(x.dni), `el familiar ${i + 1}`);
      const pf = problemaNacimiento(x.nacimiento, quien, hoy);
      if (pf) add('grupo', pf);
    });
    if (m.aportes) {
      if (!cuitValido((f.laboral || {}).cuitEmpleador)) add('laboral', 'El CUIT del empleador no es válido.');
      if (!(num((f.laboral || {}).aportePerCapita) > 0)) add('laboral', 'Indicá el aporte per cápita.');
      // Plan Único y PMO: el aporte per cápita tiene que alcanzar el mínimo vigente
      const pa = problemaAporteMinimo(db, f);
      if (pa) add('laboral', pa);
      // La obra social de origen, del padrón RNAS (de ahí salen los aportes)
      const po = problemaObraSocial(f);
      if (po) p.push({ parte: 'laboral', texto: po, falta: 'elegir la obra social actual del padrón RNAS' });
    }
    // La Clave Fiscal de ARCA ya no se pide en la carga: la pide Administración en el Estado 4
    estadoDdjj(f, { d: f.ddjj || {} }).faltan.forEach((x) => add('ddjj', `DDJJ: ${x}`));
    if (!f.ddjj || !f.ddjj.completada) add('ddjj', 'Confirmá que el titular revisó la pre-auditoría de salud de todo el grupo.');
    faltantes(f).forEach((t2) => add(parteDeDoc(t2), `Falta subir: ${TIPOS_DOC[t2].nombre}.`));
    if (enListaNegra(db, identificadores(f)).length) add('siempre', 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
    return p;
  }
  /**
   * Problemas que impiden enviarla (el broker los ve). En una Ficha observada cuentan los de lo que la
   * administrativa habilitó, los de lo que el broker cambió en esta observación (aunque después le hayan
   * sacado el permiso) y la lista negra. Lo demás ya lo controló Auditoría y el broker no lo puede tocar.
   */
  function validarEnvio(db, f, hoy = fechas.hoy()) {
    if (f.estado !== 'observada') return problemasEnvio(db, f, hoy).map((x) => x.texto);
    const cambiadas = partesCambiadas(f);
    const cuenta = (parte) => !!parte && (brokerPuedeCorregir(f, parte) || cambiadas.includes(parte));
    return problemasEnvio(db, f, hoy).filter((x) => x.parte === 'siempre' || cuenta(x.parte) || cuenta(x.tambien)).map((x) => x.texto);
  }

  /* ---------- Qué falta (en concreto) ---------- */
  /** Para meter un nombre dentro de una frase: «Sábana de aportes» → «sábana de aportes» (CODEM y CDIL quedan igual). */
  const minuscula = (s) => { const t = String(s || ''); return /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t; };
  const PARTE_FALTA = { unidad: 'completar la unidad de negocio y el plan', titular: 'completar los datos del titular', grupo: 'completar el grupo familiar', laboral: 'completar los datos laborales y el aporte', ddjj: 'completar la DDJJ de salud' };
  /** Cómo se nombra cada documento dentro de «Falta subir …». */
  const DOC_EN_FRASE = { partida: 'las partidas', codem: 'el CODEM', sabana: 'la sábana de aportes', cdil: 'el CDIL', cert_negativa: 'la certificación negativa' };
  /** «Falta subir …» con los documentos obligatorios que no están (el DNI del titular, por lado). '' si están todos. */
  function faltaSubir(f) {
    const fl = faltantes(f);
    if (!fl.length) return '';
    const dni = fl.filter((t) => t === 'dni_frente' || t === 'dni_dorso');
    const l = (dni.length === 2 ? ['el DNI del titular'] : dni.map((t) => (t === 'dni_frente' ? 'el frente del DNI' : 'el dorso del DNI')))
      .concat(fl.filter((t) => !dni.includes(t)).map((t) => DOC_EN_FRASE[t] || minuscula((TIPOS_DOC[t] || {}).nombre || t)));
    if (l.length <= 2) return `Falta subir ${l.join(' y ')}`;
    return `Falta subir ${l.slice(0, 2).join(', ')} y ${l.length - 2} ${l.length === 3 ? 'documento' : 'documentos'} más`;
  }
  /**
   * Qué le falta a la Ficha para avanzar, dicho en concreto: «Falta subir sábana de aportes», «Falta aprobar
   * revisión administrativa», «Falta firma de contrato y DDJJ del afiliado», «Falta aprobación del Médico
   * Auditor»… '' si ya no espera nada (aprobada, rechazada o desistida). `broker`: dicho para el broker.
   */
  /**
   * La auditoría telefónica vigente de la Ficha (la arma js/core/telefonica.js). Una auditoría cerrada antes de la
   * última vez que la Ficha entró a la etapa ya no vale (la observaron y volvió): hace falta una nueva.
   */
  function telefonicaVigente(f) {
    const r = f && f.auditoriaTelefonica;
    if (!r || !r.estado) return null;
    const t = ((f && f.transiciones) || []).filter((x) => x.a === 'auditoria_telefonica').slice(-1)[0];
    if (r.estado === 'cerrada' && r.cierre && t && r.cierre.en < t.en) return null;
    return r;
  }
  function queFalta(db, f, { broker = false, hoy } = {}) {
    if (!f) return '';
    const clave = broker ? 'Falta que cargues la Clave Fiscal o informes la autogestión' : 'Falta que el broker cargue la Clave Fiscal o informe la autogestión';
    switch (f.estado) {
      case 'borrador': {
        const p = problemasEnvio(db || {}, f, hoy || fechas.hoy()).filter((x) => x.parte !== 'siempre');
        const dato = p.find((x) => PARTE_FALTA[x.parte]);
        if (dato) return `Falta ${dato.falta || PARTE_FALTA[dato.parte]}`;
        const docs = faltaSubir(f);
        if (docs) return docs;
        if (problemasEnvio(db || {}, f, hoy || fechas.hoy()).some((x) => x.parte === 'siempre')) return 'No se puede enviar: consultá con Auditoría';
        return broker ? 'Falta que la envíes a Auditoría' : 'Falta que el broker la envíe a Auditoría';
      }
      case 'enviada': return faltaSubir(f) || 'Falta aprobar revisión administrativa (todavía nadie la tomó)';
      case 'en_auditoria':
      case 'auditoria_medica': return faltaSubir(f) || 'Falta aprobar revisión administrativa';
      case 'auditoria_telefonica': {
        const r = telefonicaVigente(f);
        if (r && r.estado === 'cerrada' && r.cierre && r.cierre.resultado === 'no_conforme' && !r.decision) return 'Falta decidir sobre la auditoría telefónica no conforme';
        if (r && r.estado === 'en_curso') return 'Falta cerrar la auditoría telefónica';
        return 'Falta hacer la auditoría telefónica';
      }
      case 'firma_afiliado': return f.firmaAfiliado ? 'Falta firma de contrato y DDJJ del afiliado' : 'Falta enviar el contrato y la DDJJ al afiliado';
      case 'firma_auditora': return 'Falta el sello de la auditora';
      case 'firma_medico': return 'Falta aprobación del Médico Auditor';
      case 'traspaso': {
        const a = estadoArca(f);
        if (a === 'no_solicitada') return 'Falta solicitar la Clave Fiscal al broker';
        if (a === 'solicitada') return clave;
        if (a === 'cargada') return 'Falta cargar y enviar el QR de ARCA';
        return 'Falta el OK final de Administración (cierre definitivo)';
      }
      case 'clave_fiscal': return clave;
      case 'por_aprobar': return 'Falta el OK final de Administración (cierre definitivo)';
      case 'observada': {
        const m = motivoParaBroker(f);
        const que = m && m.motivo ? `: ${minuscula(m.motivo)}` : '';
        return broker ? `Falta que corrijas lo observado${que}` : `Falta que el broker corrija lo observado${que}`;
      }
      default: return '';
    }
  }

  /* ---------- Controles que tilda Auditoría (el servidor exige todos) ---------- */
  /** Estado 1: control de documentación y aportes antes de aprobar. Con familiares, las partidas acreditan el vínculo. */
  function checklistIngreso(f) {
    return [['documentos', 'Documentación obligatoria completa y legible'], ['identidad', 'DNI y CUIL/CUIT verificados (cruce con el DNI leído)']]
      .concat(modalidadDe(f).aportes ? [['aportes', 'Aportes: CODEM, sábana, CDIL y certificación negativa']] : [])
      .concat((f.familiares || []).length ? [['vinculos', 'Vínculos acreditados con las partidas (quién ingresa y quién no)']] : [])
      .concat([['ddjj', 'Pre-auditoría de la DDJJ revisada'], ['predictamen', 'Pre-dictamen de la IA revisado']]);
  }
  /** Estado 2: guion de la auditoría telefónica (o de la videollamada del broker que audita la auditora). */
  const GUION_TELEFONICA = [['identidad', 'Confirmó su identidad'], ['plan', 'Conoce el plan y la cobertura'], ['precio', 'Está de acuerdo con el precio y los aportes'], ['ddjj', 'Ratificó la DDJJ de salud'], ['traspaso', 'Sabe que se hace el traspaso de aportes'], ['grabacion', 'Consintió la grabación']];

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
    // Aportes y obra social (solo modalidades con aportes)
    if (m.aportes) {
      const codem = lecturas.codem;
      const sab = lecturas.sabana;
      if (codem) {
        if (codem.cuil && dig(codem.cuil) !== dig(t.cuit)) add('critica', 'CODEM_CUIL', `El CUIL del CODEM (${codem.cuil}) no es el del titular.`, 'CODEM');
        if (codem.empleador_cuit && lab.cuitEmpleador && dig(codem.empleador_cuit) !== dig(lab.cuitEmpleador)) add('alerta', 'EMPLEADOR', `El empleador del CODEM (${codem.empleador_cuit}) no es el declarado (${lab.cuitEmpleador}).`, 'CODEM');
        const os = obraSocialDe(f);
        const codCodem = dig(codem.obra_social_codigo);
        const leida = `${codCodem ? `${codCodem.padStart(6, '0')} ` : ''}${codem.obra_social_nombre ? `«${codem.obra_social_nombre}»` : ''}`.trim();
        if (os.tipo === 'rnas' && codCodem.length >= 4 && codCodem.length <= 6) {
          if (codCodem.padStart(6, '0') !== os.codigo) add('alerta', 'OBRA_SOCIAL', `El CODEM dice obra social ${leida} y se declaró ${os.texto}.`, 'CODEM');
        } else if (codem.obra_social_nombre && os.texto) {
          const l = norm(codem.obra_social_nombre);
          if (![os.sigla, os.nombre].filter(Boolean).map(norm).some((d) => l.includes(d.slice(0, 8)) || d.includes(l.slice(0, 8)))) add('alerta', 'OBRA_SOCIAL', `El CODEM dice obra social ${leida} y se declaró ${os.texto}.`, 'CODEM');
        }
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
  /** Lecturas de la IA por tipo de documento (las vigentes). Las sábanas de varios archivos suman sus períodos. */
  function lecturasDe(f) {
    const out = {};
    (f.documentos || []).filter((d) => d.lectura && vigente(d) && d.tipo !== 'dni_familiar').forEach((d) => {
      const prev = out[d.tipo] || {};
      out[d.tipo] = Object.assign({}, prev, d.lectura);
      if (d.tipo === 'sabana') {
        const per = new Map();
        (prev.periodos || []).concat(d.lectura.periodos || []).forEach((x) => { if (x && x.periodo) per.set(String(x.periodo).slice(0, 7), x); });
        out.sabana.periodos = [...per.values()];
      }
    });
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
  /**
   * Documentos que forman parte de lo firmado: los de la carga y la grabación de la auditoría (no lo generado,
   * la evidencia, el QR, el traspaso ni lo diferido que el broker agrega después del envío, como el DNI de los familiares).
   */
  const firmable = (d) => vigente(d) && !d.generado && !d.diferido && !/^evidencia/.test(d.tipo) && !['comprobante_traspaso', 'formulario_traspaso', 'contrato', 'ddjj_firmada', 'qr_arca'].includes(d.tipo);
  /** Versión del documento firmado que usan las firmas nuevas (cada eslabón guarda la suya). */
  const DOC_VERSION = 3;
  /**
   * Lo que se firma: datos de la Ficha, cotización, DDJJ, huella de cada documento
   * y el resultado de las auditorías. Si algo de esto cambia, las firmas quedan invalidadas.
   * Versión 3: sin la Clave Fiscal (se pide después de la aprobación médica) y sin la edad (sale de la
   * fecha de nacimiento); suma el origen de la validación telefónica (auditora interna o videollamada
   * del broker). La versión 2 se sigue calculando para verificar las firmas anteriores.
   */
  function documentoFicha(db, f, { version = DOC_VERSION } = {}) {
    const v2 = version === 2;
    const p = (x) => Object.assign({ nombre: x.nombre || '', apellido: x.apellido || '', dni: dniNorm(x.dni), nacimiento: x.nacimiento || '' }, v2 ? { edad: x.edad === '' || x.edad == null ? null : num(x.edad) } : {}, { vinculo: x.vinculo || 'Titular' });
    const cot = cotizar(db, f, f.enviadaEn ? String(f.enviadaEn).slice(0, 10) : fechas.hoy());
    const a = f.arca || {};
    const tel = f.telefonica;
    return Object.assign({
      version: v2 ? 'SGS-FICHA-DOC-2' : `SGS-FICHA-DOC-${version}`, ficha: f.numero, unidad: CODIGO_FIRMADO[unidadDe(f).id] || unidadDe(f).id, modalidad: f.modalidad, plan: cot.plan,
      titular: Object.assign(p(f.titular || {}), { cuit: dig((f.titular || {}).cuit), nacionalidad: (f.titular || {}).nacionalidad || '' }),
      familiares: (f.familiares || []).map(p),
      laboral: modalidadDe(f).aportes ? { cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), aportePerCapita: num((f.laboral || {}).aportePerCapita) } : null
    }, v2 ? { arca: usaArca(f) ? { autogestion: !!('autogestionFirmada' in a ? a.autogestionFirmada : a.autogestion) } : null } : {}, {
      cotizacion: { precio: cot.precio, aportes: cot.aportes, bolsillo: cot.bolsillo, capitas: cot.capitas },
      ddjj: { personas: (f.ddjj && f.ddjj.personas) || {}, observaciones: (f.ddjj && f.ddjj.observaciones) || '', afiliado: (f.ddjj && f.ddjj.afiliado) || null },
      documentos: (f.documentos || []).filter(firmable).map((d) => ({ tipo: d.tipo, sha256: d.sha256 })).sort((x, y) => (x.tipo + x.sha256).localeCompare(y.tipo + y.sha256)),
      // v3: siempre el mismo formato (una observación posterior no cambia lo firmado)
      auditoria: v2 ? (f.auditoria ? { fase1: f.auditoria.resultado || null } : null) : { fase1: (f.auditoria && f.auditoria.resultado) || null },
      telefonica: tel ? Object.assign(v2 ? {} : { origen: tel.origen === 'broker' ? 'broker' : 'interna' }, { medio: tel.medio, fecha: tel.fecha, resultado: tel.resultado, checklist: tel.checklist, grabacion: tel.grabacionSha256 || tel.videoSha256 || null }) : null
    });
  }
  const hashFicha = (db, f, version = DOC_VERSION) => F.hashDe(documentoFicha(db, f, { version }));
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
    const datos = { fichaId: f.id, etapa, hashDocumento: hashFicha(db, f, DOC_VERSION), hashEvidencia: hashEvidencia(evidencia), hashAnterior: previas.length ? previas[previas.length - 1].hashEslabon : CERO, firmadoEn };
    return Object.assign(datos, { orden: previas.length + 1, docVersion: DOC_VERSION, texto: textoFirma(datos), evidencia });
  }
  /**
   * Verifica la cadena: cada eslabón firma el documento ACTUAL, encadena con el anterior y está en el orden
   * que pide la modalidad. `verificarFirma(fr)` comprueba la firma criptográfica (Ed25519 o la de demostración).
   */
  function verificarCadena(db, f, verificarFirma) {
    const fs = firmasDe(db, f.id);
    const etapas = etapasFirma(f);
    const actual = hashFicha(db, f);
    // Cada eslabón se compara con el documento en la versión con la que se firmó (las firmas viejas, v2)
    const hashes = { [DOC_VERSION]: actual };
    const actualV = (v) => { if (!(v in hashes)) hashes[v] = hashFicha(db, f, v); return hashes[v]; };
    const res = fs.map((fr, i) => {
      const docActual = actualV(Number(fr.docVersion) || 2);
      const enOrden = encaja(fr.etapa, etapas[i]);
      const anterior = i ? fs[i - 1].hashEslabon : CERO;
      const encadena = fr.hashAnterior === anterior && fr.hashEslabon === hashEslabon(fr);
      const texto = fr.texto === textoFirma(fr);
      const evidencia = fr.hashEvidencia === hashEvidencia(fr.evidencia);
      const firma = verificarFirma ? !!verificarFirma(fr) : null;
      return { etapa: fr.etapa, firmante: fr.firmante, firmadoEn: fr.firmadoEn, enOrden, encadena, texto, evidencia, documento: fr.hashDocumento === docActual, docVersion: Number(fr.docVersion) || 2, firma, valida: enOrden && encadena && texto && evidencia && fr.hashDocumento === docActual && firma !== false };
    });
    const completa = fs.length === etapas.length;
    return { hashActual: actual, eslabones: res, completa, valida: completa && res.every((x) => x.valida), faltan: etapas.slice(fs.length), override: fs.some((x) => x.etapa === 'override') };
  }

  /* ---------- Trazabilidad del legajo (interna) ---------- */
  const nombrePor = (x) => (x && typeof x === 'object' ? x.nombre || x.usuario || '' : String(x || ''));
  const RESULTADO_TEL = { conforme: 'conforme', no_conforme: 'no conforme' };
  const DICTAMEN = { apto: 'Apto', apto_preexistencias: 'Apto con preexistencias' };
  /**
   * Quién hizo cada paso de la Ficha, con su nombre y apellido, la fecha y hora y el hash que
   * corresponda (firma encadenada, grabación, video, QR o documento aprobado). Lo ve el legajo interno.
   * Filas: { id, etapa, texto, nombre, detalle, en, hash, hashTipo, tono, pendiente }.
   */
  function trazabilidad(db, f) {
    const filas = [];
    const add = (o) => filas.push(Object.assign({ nombre: '', detalle: '', en: '', hash: '', hashTipo: '', tono: 'gris', pendiente: false }, o));
    const m = modalidadDe(f);
    const abierta = !(ESTADOS[f.estado] || {}).final && f.estado !== 'borrador';
    const vig = firmasDe(db, f.id);
    const fr = (etapa) => vig.filter((x) => x.etapa === etapa).slice(-1)[0];
    const tr = f.transiciones || [];
    const firmante = (x) => (x && x.firmante ? x.firmante.nombre || '' : '');
    // Carga del broker
    add({ id: 'carga', etapa: 'Borrador (En carga)', texto: `Ficha cargada por el broker: ${nombrePor(f.broker)}`, nombre: nombrePor(f.broker), en: f.creadoEn, tono: 'azul' });
    tr.filter((t) => t.a === 'enviada').forEach((t, i) => add({ id: `envio-${i}`, etapa: 'Borrador (En carga)', texto: 'Enviada a Auditoría', nombre: nombrePor(t.por) || nombrePor(f.broker), en: t.en, tono: 'azul' }));
    // Estado 1: auditoría documental y administrativa
    const au = f.auditoria || {};
    if (au.resultado === 'aprobada') add({ id: 'documental', etapa: '1. Revisión administrativa', texto: `Documentación aprobada por: ${nombrePor(au.auditora)}`, nombre: nombrePor(au.auditora), detalle: 'Control de documentación y aportes', en: au.aprobadaEn, hash: au.hashDocumento || '', hashTipo: au.hashDocumento ? 'Ficha aprobada' : '', tono: 'verde' });
    else if (abierta) add({ id: 'documental', etapa: '1. Revisión administrativa', texto: 'Falta aprobar revisión administrativa', nombre: f.asignadaA ? nombrePor(f.asignadaA) : '', detalle: f.asignadaA ? `La tiene: ${nombrePor(f.asignadaA)}` : 'Todavía nadie la tomó', pendiente: true });
    // Estado 2: validación telefónica (auditora interna) o videollamada aportada por el broker. Al cerrarla queda el
    // hash del cierre (js/core/telefonica.js): quién la hizo, el origen, la fecha y hora y todo lo auditado
    const atel = f.auditoriaTelefonica || {};
    const vigTel = telefonicaVigente(f);
    // Volvió a la etapa (la observaron y la reenviaron): la auditoría de la vuelta anterior queda como antecedente
    const telVieja = f.estado === 'auditoria_telefonica' && !(vigTel && vigTel.estado === 'cerrada');
    const tel = telVieja ? null : f.telefonica;
    const ORIGEN_TEL = { auditora_humana: 'Auditora humana', videollamada_broker: 'Videollamada broker', asistente_ia: 'Asistente IA' };
    const SEMAFORO_TEL = { consistente: 'Consistente', revisar: 'Revisar puntos', inconsistencias: 'Inconsistencias detectadas' };
    const tonoTel = (x) => (x.resultado === 'conforme' ? 'verde' : 'amarillo');
    const detalleTel = (x) => [x.origenAuditoria ? `Origen: ${ORIGEN_TEL[x.origenAuditoria] || x.origenAuditoria}` : '', RESULTADO_TEL[x.resultado] || x.resultado, x.semaforoIA ? `Informe IA (orientativo): ${SEMAFORO_TEL[x.semaforoIA] || x.semaforoIA}` : ''].filter(Boolean).join(' · ');
    const hashTel = (x, otro, tipo) => (x.hashCierre ? { hash: x.hashCierre, hashTipo: 'Cierre de la auditoría telefónica' } : { hash: otro || '', hashTipo: otro ? tipo : '' });
    const desdeE1 = (au.aprobadaEn || f.enviadaEn || f.creadoEn || '') + '~';
    // Auditorías anteriores (de una vuelta previa, o la no conforme por la que se pidió una nueva): quedan en el legajo
    const anteriores = (atel.anteriores || []).concat(atel.estado === 'cerrada' && !vigTel ? [atel] : []).filter((x) => x.cierre);
    anteriores.forEach((x, i) => add({ id: `telefonica-anterior-${i}`, etapa: '2. Auditoría telefónica', texto: `Auditoría telefónica anterior realizada por: ${nombrePor(x.cierre.por)}`, nombre: nombrePor(x.cierre.por), detalle: [`Origen: ${ORIGEN_TEL[x.cierre.origenAuditoria] || '—'}`, RESULTADO_TEL[x.cierre.resultado] || x.cierre.resultado, x.decision && x.decision.accion === 'repetir' ? `Nueva auditoría pedida por: ${nombrePor(x.decision.por)}` : ''].filter(Boolean).join(' · '), en: x.cierre.en, hash: x.cierre.hash || '', hashTipo: x.cierre.hash ? 'Cierre de la auditoría telefónica' : '', tono: 'gris' }));
    if (telVieja && f.telefonica && !f.telefonica.hashCierre) add({ id: 'telefonica-anterior', etapa: '2. Auditoría telefónica', texto: `Auditoría telefónica anterior realizada por: ${nombrePor(f.telefonica.auditora)}`, nombre: nombrePor(f.telefonica.auditora), detalle: RESULTADO_TEL[f.telefonica.resultado] || f.telefonica.resultado || '', en: f.telefonica.en || f.telefonica.fecha, tono: 'gris' });
    if (!m.llamada) add({ id: 'telefonica', etapa: '2. Auditoría telefónica', texto: `${m.corto}: no lleva auditoría telefónica`, ordenEn: desdeE1 });
    else if (tel && tel.origen === 'broker') add(Object.assign({ id: 'telefonica', etapa: '2. Auditoría telefónica', texto: `Videollamada aportada por el broker (${nombrePor(tel.aportadaPor) || nombrePor(f.broker)})`, nombre: nombrePor(tel.auditora), detalle: `Auditada por: ${nombrePor(tel.auditora)} · ${detalleTel(tel)}`, en: tel.en || tel.fecha, tono: tonoTel(tel) }, hashTel(tel, tel.videoSha256, 'Video')));
    else if (tel) add(Object.assign({ id: 'telefonica', etapa: '2. Auditoría telefónica', texto: `Auditoría telefónica realizada por: ${nombrePor(tel.auditora)}`, nombre: nombrePor(tel.auditora), detalle: `${tel.medio === 'videollamada' ? 'Videollamada' : 'Llamada'} de la auditora · ${detalleTel(tel)}`, en: tel.en || tel.fecha, tono: tonoTel(tel) }, hashTel(tel, tel.grabacionSha256, 'Grabación')));
    else if (abierta && vigTel && vigTel.estado === 'en_curso') add({ id: 'telefonica', etapa: '2. Auditoría telefónica', texto: 'Falta cerrar la auditoría telefónica', nombre: nombrePor(vigTel.iniciadaPor), detalle: [vigTel.iniciadaPor ? `En curso: ${nombrePor(vigTel.iniciadaPor)}` : 'En curso', `${(vigTel.intentos || []).length || vigTel.cantidadIntentos || 0} intento(s) de llamado`].join(' · '), pendiente: true });
    else if (abierta) add({ id: 'telefonica', etapa: '2. Auditoría telefónica', texto: 'Falta hacer la auditoría telefónica', detalle: atel.pedidoNuevo ? `Nueva auditoría pedida por: ${nombrePor(atel.pedidoNuevo.por)}` : '', pendiente: true });
    // Sobre la auditoría no conforme decide Auditoría comercial (seguir, nueva auditoría, observar o rechazar)
    if (tel && vigTel && vigTel.cierre && vigTel.cierre.resultado === 'no_conforme') {
      if (vigTel.decision) add({ id: 'telefonica-decision', etapa: '2. Auditoría telefónica', texto: `Decisión sobre la auditoría no conforme: ${vigTel.decision.accion === 'continuar' ? 'sigue' : 'nueva auditoría'}`, nombre: nombrePor(vigTel.decision.por), detalle: `Decidió: ${nombrePor(vigTel.decision.por)}`, en: vigTel.decision.en, tono: 'azul' });
      else if (f.estado === 'auditoria_telefonica') add({ id: 'telefonica-decision', etapa: '2. Auditoría telefónica', texto: 'Falta decidir sobre la auditoría telefónica no conforme', detalle: 'Auditoría comercial: seguir, pedir una nueva auditoría, observar o rechazar', pendiente: true });
    }
    // Videollamadas del broker que no fueron la validación (quedan como respaldo, con quién las subió)
    docsDe(f, 'consentimiento').filter((d) => !(tel && tel.origen === 'broker' && tel.videoId === d.id)).forEach((d) => add({ id: `video-${d.id}`, etapa: '2. Auditoría telefónica', texto: `Videollamada aportada por el broker (${d.subidoPor || nombrePor(f.broker)})`, nombre: d.subidoPor || nombrePor(f.broker), detalle: !m.llamada ? 'Respaldo: el plan no lleva auditoría telefónica.' : tel ? 'Respaldo: la validación fue la auditoría telefónica interna.' : 'Todavía no se auditó.', en: d.subidoEn, hash: d.sha256 || '', hashTipo: 'Video', tono: 'azul' }));
    // Contrato y DDJJ firmados por el afiliado (con la IP, el dispositivo y la hora en el hash)
    if (m.contrato) {
      const x = fr('afiliado');
      if (x) add({ id: 'afiliado', etapa: '2. Contrato y DDJJ', texto: `Contrato y DDJJ firmados por el afiliado: ${firmante(x)}`, nombre: firmante(x), detalle: (x.evidencia && x.evidencia.ip) ? `Código y trazo · IP ${x.evidencia.ip}` : 'Código y trazo', en: x.firmadoEn, hash: x.hashEslabon, hashTipo: 'Firma encadenada', tono: 'verde' });
      else if (abierta) add({ id: 'afiliado', etapa: '2. Contrato y DDJJ', texto: f.firmaAfiliado ? 'Falta firma de contrato y DDJJ del afiliado' : 'Falta enviar el contrato y la DDJJ al afiliado', pendiente: true });
    }
    // Estado 3: sello de la auditora y aprobación del Médico Auditor (o el override gerencial)
    const sa = fr('auditora');
    if (sa) add({ id: 'auditora', etapa: '3. Auditoría médica / Gerencia', texto: `Sello de la auditora: ${firmante(sa)}`, nombre: firmante(sa), detalle: (sa.evidencia && sa.evidencia.revision) || 'Papeles y llamada revisados', en: sa.firmadoEn, hash: sa.hashEslabon, hashTipo: 'Firma encadenada', tono: 'verde' });
    else if (abierta) add({ id: 'auditora', etapa: '3. Auditoría médica / Gerencia', texto: 'Falta el sello de la auditora', pendiente: true });
    const ov = fr('override');
    const med = fr('medico');
    if (ov) add({ id: 'medico', etapa: '3. Auditoría médica / Gerencia', texto: `Aprobado por ${firmante(ov)} — Gerencia`, nombre: firmante(ov), detalle: `Override gerencial en lugar del Médico Auditor${ov.evidencia && ov.evidencia.motivo ? ` · ${ov.evidencia.motivo.texto}` : ''}${ov.evidencia && ov.evidencia.comentario ? ` · ${ov.evidencia.comentario}` : ''}`, en: ov.firmadoEn, hash: ov.hashEslabon, hashTipo: 'Firma encadenada', tono: 'violeta' });
    else if (med) add({ id: 'medico', etapa: '3. Auditoría médica / Gerencia', texto: `Aprobado por el Médico Auditor: ${firmante(med)}${med.firmante && med.firmante.matricula ? ` (${med.firmante.matricula})` : ''}`, nombre: firmante(med), detalle: (med.evidencia && DICTAMEN[med.evidencia.dictamen]) || '', en: med.firmadoEn, hash: med.hashEslabon, hashTipo: 'Firma encadenada', tono: 'verde' });
    else if (abierta) add({ id: 'medico', etapa: '3. Auditoría médica / Gerencia', texto: 'Falta aprobación del Médico Auditor', detalle: 'O el override de Diego Andrés Romano — Gerencia', pendiente: true });
    // Firmas anuladas (quedan en el legajo)
    L(db, 'firmasFicha').filter((x) => x.fichaId === f.id && x.estado === 'anulada').forEach((x) => add({ id: `anulada-${x.id || x.orden}`, etapa: 'Firmas', texto: `Firma anulada: ${ETAPA_NOMBRE[x.etapa] || x.etapa} (${firmante(x)})`, nombre: nombrePor(x.anuladaPor), detalle: x.anuladaPor ? `Anulada por: ${nombrePor(x.anuladaPor)}` : '', en: x.anuladaEn || x.firmadoEn, hash: x.hashEslabon || '', hashTipo: 'Firma anulada', tono: 'gris' }));
    // Estado 4: Clave Fiscal y QR de ARCA
    if (usaArca(f)) {
      const a = f.arca || {};
      (a.solicitudes || []).forEach((s, i) => add({ id: `clave-pedido-${i}`, etapa: '4. Clave Fiscal', texto: `Clave Fiscal solicitada por: ${nombrePor(s.por)}`, nombre: nombrePor(s.por), detalle: s.comentario || 'Aviso al broker por el tablero y el chat', en: s.en, tono: 'azul' }));
      if (a.cargadaEn) add({ id: 'clave-carga', etapa: '4. Clave Fiscal', texto: a.autogestion ? `Autogestión realizada por el afiliado (informada por el broker ${nombrePor(a.cargadaPor)})` : `Clave Fiscal cargada por el broker (${nombrePor(a.cargadaPor)})`, nombre: nombrePor(a.cargadaPor), detalle: a.autogestion ? 'Sin Clave Fiscal: no se manda el aviso de cambio de clave.' : 'Guardada cifrada con AES-256-GCM.', en: a.cargadaEn, tono: 'verde' });
      else if (a.guardadaEn && !a.estado) add({ id: 'clave-carga', etapa: '4. Clave Fiscal', texto: `Clave Fiscal cargada por el broker (${nombrePor(a.guardadaPor)})`, nombre: nombrePor(a.guardadaPor), detalle: 'Circuito anterior: vino con la carga de la Ficha.', en: a.guardadaEn, tono: 'verde' });
      (f.historialInterno || []).filter((e) => e.accion === 'Clave Fiscal consultada').forEach((e, i) => add({ id: `clave-vista-${i}`, etapa: '4. Clave Fiscal', texto: `Clave Fiscal consultada por: ${nombrePor(e.por)}`, nombre: nombrePor(e.por), detalle: e.detalle || '', en: e.en, tono: 'azul' }));
      if (a.purgadaEn) add({ id: 'clave-purga', etapa: '4. Clave Fiscal', texto: 'Clave Fiscal destruida', detalle: a.qr && a.qr.enviadoEn ? 'Se borró al enviar el QR de ARCA.' : 'Se borró al volver a pedirla.', en: a.purgadaEn });
      const q = a.qr;
      if (q && q.enviadoEn) add({ id: 'qr', etapa: '4. QR de ARCA', texto: `QR de ARCA enviado por: ${nombrePor(q.enviadoPor)}`, nombre: nombrePor(q.enviadoPor), detalle: `${canalesTexto(q.canales) || 'sin WhatsApp ni email'}${q.conAvisoClave ? ' · con el aviso de cambio de Clave Fiscal' : ' · sin aviso de Clave Fiscal (autogestión)'}`, en: q.enviadoEn, hash: q.sha256 || '', hashTipo: 'QR', tono: 'verde' });
      else if (abierta) add({ id: 'qr', etapa: '4. QR de ARCA', texto: { no_solicitada: 'Falta solicitar la Clave Fiscal al broker', solicitada: 'Falta que el broker cargue la Clave Fiscal o informe la autogestión' }[estadoArca(f)] || 'Falta cargar y enviar el QR de ARCA', pendiente: true });
    }
    // Cierre definitivo
    if (f.aprobadaEn) add({ id: 'cierre', etapa: '4. Cierre definitivo', texto: `Cierre definitivo aprobado por: ${nombrePor(f.aprobadaPor)}`, nombre: nombrePor(f.aprobadaPor), detalle: 'Alta en el padrón, credenciales y comisión', en: f.aprobadaEn, hash: f.hashCierre || '', hashTipo: f.hashCierre ? 'Ficha cerrada' : '', tono: 'verde' });
    else if (abierta) add({ id: 'cierre', etapa: '4. Cierre definitivo', texto: 'Falta el OK final de Administración (cierre definitivo)', pendiente: true });
    // Medio de pago de la cuota (Génesis): enlace seguro y adhesión, con quién los hizo
    const ap = pagaCuota(f) ? f.adhesionPago || {} : {};
    if (ap.enviadoEn) add({ id: 'pago-enlace', etapa: 'Medio de pago', texto: `Enlace seguro de pago enviado por: ${nombrePor(ap.enviadoPor)}`, nombre: nombrePor(ap.enviadoPor), detalle: `${(modalidadPagoDe(f) || {}).nombre || 'Modalidad sin detalle'} · ${canalesTexto(ap.canales)}${ap.simulado ? ' (simulado)' : ''}`, en: ap.enviadoEn, tono: 'azul' });
    if (ap.adheridoEn) add({ id: 'pago-adhesion', etapa: 'Medio de pago', texto: 'Medio de pago adherido por el afiliado', nombre: nombrePor(ap.adheridoPor), detalle: `${ap.simulado ? 'Simulado' : 'Registrado'} por: ${nombrePor(ap.adheridoPor)}`, en: ap.adheridoEn, tono: 'verde' });
    // Observaciones, rechazo, desistimiento y firmas reiniciadas
    tr.forEach((t, i) => {
      if (t.a === 'observada') add({ id: `obs-${i}`, etapa: 'Observada', texto: `Observada por: ${nombrePor(t.por)}`, nombre: nombrePor(t.por), detalle: t.detalle || '', en: t.en, tono: 'amarillo' });
      else if (t.a === 'rechazada' || t.a === 'no_aprobada') add({ id: `rec-${i}`, etapa: 'Rechazada', texto: `Rechazada por: ${nombrePor(t.por)}`, nombre: nombrePor(t.por), detalle: t.detalle || '', en: t.en, tono: 'rojo' });
      else if (t.a === 'desistida') add({ id: `des-${i}`, etapa: 'Desistida', texto: `Marcada como desistida por: ${nombrePor(t.por)}`, nombre: nombrePor(t.por), detalle: t.detalle || '', en: t.en });
      else if (t.de === 'observada') add({ id: `reenvio-${i}`, etapa: 'Observada', texto: 'Reenviada por el broker', nombre: nombrePor(t.por), detalle: t.detalle || '', en: t.en, tono: 'azul' });
      else if (/^Firmas reiniciadas/.test(t.detalle || '')) add({ id: `reinicio-${i}`, etapa: 'Firmas', texto: `Firmas reiniciadas por: ${nombrePor(t.por)}`, nombre: nombrePor(t.por), en: t.en });
    });
    // En orden de tiempo; lo pendiente, al final y en el orden del circuito
    const clave = (x) => x.en || x.ordenEn || '~';
    return filas.map((x, i) => Object.assign(x, { i })).sort((a, b) => (clave(a) < clave(b) ? -1 : clave(a) > clave(b) ? 1 : a.i - b.i)).map((x) => { delete x.i; delete x.ordenEn; return x; });
  }

  /* ---------- Aprobación: lo que disparan los eventos ---------- */
  /** Afiliado nuevo para el padrón de activos, desde la Ficha aprobada. */
  function afiliadoDesde(db, f, { nuevoId, hoy = fechas.hoy() }) {
    const max = L(db, 'afiliados').reduce((m, a) => Math.max(m, Number(dig(a.numero)) || 0), 10000);
    const t = f.titular || {};
    const id = nuevoId('afi');
    return {
      id, numero: `AF-${String(max + 1).padStart(6, '0')}`, nombre: t.nombre, apellido: t.apellido, sexo: t.sexo || '', dni: dniNorm(t.dni), cuit: dig(t.cuit), nacimiento: t.nacimiento || '', nacionalidad: t.nacionalidad || '',
      telefono: t.celular || t.telefono || '', email: t.email || '', domicilio: t.domicilio || '', localidad: t.localidad || '', provincia: t.provincia || '', codigoPostal: t.codigoPostal || '', pais: t.pais || PAIS_DEFECTO, planId: f.planId, alta: hoy, baja: '', motivoBaja: '', estado: 'activo',
      medioPago: modalidadDe(f).bolsillo ? ((modalidadPagoDe(f) || {}).padron || f.medioPago || 'Débito automático') : 'Aportes', bonificacion: 0, cuotaFija: 0, capitas: 0,
      integrantes: (f.familiares || []).map((x, k) => ({ id: `${id}-m${k}`, nombre: nombreDe(x), vinculo: x.vinculo, dni: dniNorm(x.dni), nacimiento: x.nacimiento || '', edad: edadDe(x, hoy) })),
      unidad: unidadDe(f).id, modalidad: f.modalidad, registro: modalidadDe(f).registro, aportePerCapita: num((f.laboral || {}).aportePerCapita), cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), fichaId: f.id, origen: 'ficha',
      vendedorId: f.broker ? f.broker.id : null, obraSocialOrigen: modalidadDe(f).aportes ? (obraSocialDe(f).corto || 'Derivación de aportes') : 'Sin derivación de aportes',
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
    UNIDADES, UNIDADES_ANTERIORES, idUnidad, MODALIDADES, unidadDe, modalidadDe, planCorto, VINCULOS, NACIONALIDADES, PROVINCIAS, PAISES, PAIS_DEFECTO, esArgentina, cpValido, domicilioTexto, PATOLOGIAS, PREGUNTAS_DDJJ, TIPOS_DOC, TURNOS, FASES, ESTADOS, ESTADO_FIRMA, ETAPA_NOMBRE, COLORES, CERO,
    PLANTILLAS_CONTRATO, plantillaContrato, esPermanente, vigente,
    edadDe, edadGuardada, problemaNacimiento, fechaIsoValida, personasDe, cotizar, requeridos, opcionales, documentacion, GRUPOS_DOC, subeBroker, brokerPuedeSubir, subeDiferidoInterno, parteDeDoc, docsDe, faltantes, cuitValido, dniDeCuit, dniNorm, dniValido, formatoCuit,
    identificadores, enListaNegra, entradasListaNegra, fasesDe, nombreEnrutamiento, etapasFirma, siguiente, stepper, turnoDe, asignar, esRechazada,
    MOTIVOS_BASE, TIPOS_MOTIVO, AVISO_SIN_COMENTARIO, motivos, resolverMotivo, motivoPorCodigo, validarMotivo, motivoParaBroker,
    quienDe, avisoBroker, transicion, observar, reenviar, rechazar, brokerEditaDatos, SECCIONES_CORREGIBLES, SECCIONES_DATOS, arcaIniciada, observacionPosMedica, SIN_DATOS_POS_MEDICA, partesCambiadas, seccionYaNoHabilitada, opcionesCorreccion, normalizarPermisos, permisosObservacion, brokerPuedeCorregir, brokerCorrigeDocs, textoPermisos, textoCorrecciones, SIN_DATOS_HABILITADOS, SIN_DOC_HABILITADO, problemaIdentidadTitular, PERMISOS_SUGERIDOS, permisosSugeridos, fusionarCorreccion, habilitarCorrecciones, huellaPartes, marcarCorreccion, destinoReenvio, anularFirmas, MOTIVOS_OVERRIDE, validarOverride,
    SLA_HORAS, sla, demoradas, validarClaveArca, usaArca, estadoArca, ESTADOS_ARCA, solicitarClave, cargarClave, mensajeQrArca,
    estadoDdjj, ddjjVigente, diferenciasDdjj, limpiarDdjj, cruceDni, fechaLeida, lecturasDe, recalcular,
    obraSocialDe, problemaObraSocial, MODALIDADES_PAGO, AVISO_SIN_CUOTA, NOTA_PAGO_SEGURO, pagaCuota, modalidadPagoPorId, modalidadPagoDe, limpiarModalidadPago, textoModalidadPago, PASOS_ADHESION, adhesionPago, mensajeEnlacePago, enviarEnlacePago, registrarAdhesion,
    APORTE_MINIMO_PMO, APORTE_MINIMO_PISO, MODALIDADES_PMO, esPmo, ROLES_APORTE_MINIMO, ajustaAporteMinimo, aporteMinimoPmo, nombrePmo, problemaAporteMinimo, leerPesos, validarAporteMinimo, fijarAporteMinimo,
    problemasEnvio, validarEnvio, ETAPAS, etapaDe, telefonicaVigente, queFalta, faltaSubir, minuscula, checklistIngreso, GUION_TELEFONICA, canalesTexto, patologiasDeclaradas, preDictamen, DOC_VERSION, documentoFicha, hashFicha, textoFirma, hashEslabon, hashEvidencia, firmasDe, eslabon, verificarCadena,
    trazabilidad, afiliadoDesde, comisionDe, pesos
  };
});
