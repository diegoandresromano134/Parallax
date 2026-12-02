/* ==========================================================================
   Sistema de Gestión en Salud · Ventas y Auditoría de Fichas (núcleo)
   ---------------------------------------------------------------------------
   La «Ficha» es la solicitud de alta que carga el broker o asesor. Este núcleo
   tiene las reglas; lo usan el servidor (que las hace cumplir) y el navegador
   (demostración y pantallas):
   · Modalidades: Plan Único (PMO vía RENAS, solo aportes), Génesis Híbrido
     (aportes per cápita + diferencia de bolsillo) y Génesis Directo (prepago
     puro). Cotizador por franja de edad.
   · Embudo con enrutamiento condicional:
       Fase 1 auditoría documental y médica → Fase 2 auditoría telefónica
       (Único e Híbrido; el Directo la saltea) → Fase 3 firmas (afiliado si hay
       contrato: Híbrido y Directo; auditora; Médico Auditor siempre) →
       Fase 4 traspaso (Único e Híbrido) → Fase 5 aprobación con disparadores.
   · Lista negra: una Ficha «No aprobada» manda el CUIT del titular y el DNI
     de todos los integrantes a la lista; se bloquea cualquier Ficha futura con
     esos datos (también el DNI que está adentro de un CUIT).
   · Pre-dictamen: cruza lo declarado con lo que la IA leyó de los documentos.
   · Documento canónico y cadena de firmas (afiliado → auditora → médico).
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
  const W = (db, c) => { if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const dig = (s) => String(s || '').replace(/\D/g, '');
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const pesos = (n) => `$ ${Math.round(num(n)).toLocaleString('es-AR')}`;
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  /* ---------- Modalidades ---------- */
  const MODALIDADES = {
    unico: { id: 'unico', nombre: 'Plan Único (PMO vía RENAS)', corto: 'Plan Único', aportes: true, bolsillo: false, llamada: true, contrato: false, traspaso: true, descripcion: 'Solo aportes de ley: cobertura PMO, sin cuota de bolsillo.' },
    hibrido: { id: 'hibrido', nombre: 'Plan Génesis Híbrido (RENAS + prepago)', corto: 'Génesis Híbrido', aportes: true, bolsillo: true, llamada: true, contrato: true, traspaso: true, descripcion: 'Aporte per cápita más la diferencia que paga de bolsillo.' },
    directo: { id: 'directo', nombre: 'Plan Génesis Directo (prepago puro)', corto: 'Génesis Directo', aportes: false, bolsillo: true, llamada: false, contrato: true, traspaso: false, descripcion: '100 % de bolsillo, sin aportes.' }
  };
  const modalidadDe = (f) => MODALIDADES[f && f.modalidad] || MODALIDADES.directo;
  const VINCULOS = ['Cónyuge', 'Concubino/a', 'Hijo/a', 'Hijo/a del cónyuge', 'Menor a cargo', 'Otro'];

  /** Edad a una fecha (acepta edad declarada si no hay fecha de nacimiento). */
  const edadDe = (p, hoy) => (p && p.nacimiento ? fechas.edad(p.nacimiento, hoy) : p && p.edad != null && p.edad !== '' ? num(p.edad) : null);
  const personasDe = (f) => [Object.assign({ vinculo: 'Titular', titular: true }, f.titular || {})].concat((f.familiares || []).map((x) => Object.assign({ titular: false }, x)));
  function precioFranja(plan, edad) {
    const fr = (plan && plan.precios) || [];
    const x = fr.find((p) => edad != null && edad >= num(p.desde) && edad <= (p.hasta === '' || p.hasta == null ? 200 : num(p.hasta)));
    return num(x ? x.precio : plan && plan.precioBase);
  }
  /**
   * Cotización por franja de edad y modalidad.
   * Único: cubre el aporte (bolsillo 0). Híbrido: bolsillo = precio − aportes (mínimo 0). Directo: todo de bolsillo.
   */
  function cotizar(db, f, hoy = fechas.hoy()) {
    const m = modalidadDe(f);
    const plan = L(db, 'planes').find((p) => p.id === f.planId);
    const detalle = personasDe(f).map((p) => { const edad = edadDe(p, hoy); return { nombre: [p.nombre, p.apellido].filter(Boolean).join(' '), vinculo: p.vinculo, edad, precio: r2(precioFranja(plan, edad)) }; });
    const capitas = detalle.length;
    const precio = r2(detalle.reduce((s, d) => s + d.precio, 0));
    const aportes = m.aportes ? r2(num((f.laboral || {}).aportePerCapita) * capitas) : 0;
    const bolsillo = m.id === 'unico' ? 0 : m.id === 'hibrido' ? r2(Math.max(0, precio - aportes)) : precio;
    const avisos = [];
    if (m.aportes && !num((f.laboral || {}).aportePerCapita)) avisos.push('Falta el aporte per cápita.');
    if (m.id === 'unico' && precio && aportes < precio) avisos.push(`Los aportes (${pesos(aportes)}) no alcanzan el valor de referencia del plan (${pesos(precio)}): conviene el Génesis Híbrido.`);
    if (plan && plan.modalidad && plan.modalidad !== m.id) avisos.push(`El plan «${plan.nombre}» es de otra modalidad.`);
    return { modalidad: m.id, plan: plan ? plan.nombre : '', detalle, capitas, precio, aportes, bolsillo, avisos };
  }

  /* ---------- Documentos ---------- */
  const TIPOS_DOC = {
    dni: { nombre: 'DNI del titular (frente y dorso)', ia: true },
    dni_familiar: { nombre: 'DNI de los familiares', ia: true },
    partida: { nombre: 'Partidas (nacimiento, matrimonio o convivencia)' },
    codem: { nombre: 'CODEM', ia: true },
    sabana: { nombre: 'Sábana de aportes', ia: true },
    cdil: { nombre: 'CDIL', ia: true },
    cert_negativa: { nombre: 'Certificación negativa', ia: true },
    ddjj: { nombre: 'Declaración jurada de salud firmada', ia: true },
    consentimiento: { nombre: 'Consentimiento (audio o video)', multimedia: true },
    grabacion_auditoria: { nombre: 'Grabación de la auditoría telefónica', multimedia: true, interno: true },
    contrato: { nombre: 'Contrato firmado', generado: true },
    ddjj_firmada: { nombre: 'DDJJ firmada por el afiliado', generado: true },
    formulario_traspaso: { nombre: 'Formulario de traspaso con QR', generado: true },
    comprobante_traspaso: { nombre: 'Constancia de la opción de cambio' },
    otro: { nombre: 'Otro documento' }
  };
  /** Qué documentos pide cada Ficha según la modalidad y el grupo familiar. */
  function requeridos(f) {
    const m = modalidadDe(f);
    const r = ['dni', 'ddjj', 'consentimiento'];
    if ((f.familiares || []).length) r.push('dni_familiar', 'partida');
    if (m.aportes) r.push('codem', 'sabana', 'cdil');
    return r;
  }
  const docsDe = (f, tipo) => (f.documentos || []).filter((d) => d.tipo === tipo && !d.eliminado);
  const faltantes = (f) => requeridos(f).filter((t) => !docsDe(f, t).length);

  /* ---------- CUIT ---------- */
  function cuitValido(c) {
    const d = dig(c);
    if (d.length !== 11) return false;
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0);
    let v = 11 - (s % 11);
    if (v === 11) v = 0;
    if (v === 10) v = 9;
    return v === Number(d[10]);
  }
  const dniDeCuit = (c) => { const d = dig(c); return d.length === 11 ? String(Number(d.slice(2, 10))) : ''; };
  const dniNorm = (d) => { const x = dig(d); return x ? String(Number(x)) : ''; };

  /* ---------- Lista negra ---------- */
  /** Identificadores de una Ficha: CUIT del titular (y su DNI interno), DNI del titular y de cada familiar. */
  function identificadores(f) {
    const out = [];
    const t = f.titular || {};
    // Primero el DNI declarado; el que está adentro del CUIT solo suma si es distinto (CUIT ajeno: señal de fraude)
    if (dniNorm(t.dni)) out.push({ tipo: 'dni', valor: dniNorm(t.dni), de: 'Titular' });
    if (dig(t.cuit)) out.push({ tipo: 'cuit', valor: dig(t.cuit), de: 'Titular' }, { tipo: 'dni', valor: dniDeCuit(t.cuit), de: 'Titular (DNI del CUIT)' });
    (f.familiares || []).forEach((x) => { if (dniNorm(x.dni)) out.push({ tipo: 'dni', valor: dniNorm(x.dni), de: `${x.vinculo || 'Familiar'}: ${[x.nombre, x.apellido].filter(Boolean).join(' ')}` }); });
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
  /** Entradas nuevas para la lista negra cuando la Ficha es «No aprobada» (bloqueo permanente). */
  function entradasListaNegra(db, f, { motivo, por, nuevoId, ahora = new Date().toISOString() }) {
    const ya = new Set(L(db, 'listaNegra').map((x) => `${x.tipo}:${x.valor}`));
    return identificadores(f).filter((i) => !ya.has(`${i.tipo}:${i.valor}`))
      .map((i) => ({ id: nuevoId('lng'), tipo: i.tipo, valor: i.valor, de: i.de, fichaId: f.id, fichaNumero: f.numero, motivo: String(motivo || '').slice(0, 500), por, en: ahora, permanente: true }));
  }

  /* ---------- Embudo ---------- */
  const FASES = [
    { id: 'carga', n: 0, nombre: 'Carga' },
    { id: 'auditoria', n: 1, nombre: 'Auditoría documental y médica' },
    { id: 'telefonica', n: 2, nombre: 'Auditoría telefónica' },
    { id: 'firmas', n: 3, nombre: 'Firmas digitales' },
    { id: 'traspaso', n: 4, nombre: 'Traspaso' },
    { id: 'aprobacion', n: 5, nombre: 'Aprobación' }
  ];
  const ESTADOS = {
    borrador: { fase: 'carga', nombre: 'Borrador', semaforo: 'gris', broker: 'En carga' },
    enviada: { fase: 'auditoria', nombre: 'Enviada: espera auditoría', semaforo: 'amarillo', broker: 'Recibida por Auditoría' },
    en_auditoria: { fase: 'auditoria', nombre: 'En auditoría documental', semaforo: 'amarillo', broker: 'En auditoría documental' },
    auditoria_medica: { fase: 'auditoria', nombre: 'En auditoría médica (DDJJ)', semaforo: 'amarillo', broker: 'En auditoría médica' },
    observada: { fase: 'auditoria', nombre: 'Observada: falta documentación', semaforo: 'amarillo', broker: 'Observada: subí lo que falta' },
    auditoria_telefonica: { fase: 'telefonica', nombre: 'Auditoría telefónica pendiente', semaforo: 'amarillo', broker: 'Auditoría telefónica' },
    firma_afiliado: { fase: 'firmas', nombre: 'Firma del afiliado pendiente', semaforo: 'amarillo', broker: 'Esperando la firma del afiliado' },
    firma_auditora: { fase: 'firmas', nombre: 'Firma de la auditora', semaforo: 'amarillo', broker: 'En firma de Auditoría' },
    firma_medico: { fase: 'firmas', nombre: 'Validación del Médico Auditor', semaforo: 'amarillo', broker: 'Validación médica' },
    traspaso: { fase: 'traspaso', nombre: 'Gestión de traspaso', semaforo: 'amarillo', broker: 'Traspaso en trámite' },
    por_aprobar: { fase: 'aprobacion', nombre: 'Lista para la aprobación definitiva', semaforo: 'amarillo', broker: 'Por aprobar' },
    aprobada: { fase: 'aprobacion', nombre: 'Aprobada', semaforo: 'verde', broker: 'Aprobada', final: true },
    no_aprobada: { fase: 'cerrada', nombre: 'No aprobada · lista negra', semaforo: 'rojo', broker: 'No aprobada', final: true },
    desistida: { fase: 'cerrada', nombre: 'Desistida', semaforo: 'gris', broker: 'Desistida', final: true }
  };
  /** Fases por las que pasa esta Ficha (el Directo no tiene llamada ni traspaso). */
  const fasesDe = (f) => { const m = modalidadDe(f); return FASES.filter((x) => (x.id !== 'telefonica' || m.llamada) && (x.id !== 'traspaso' || m.traspaso)); };
  /** Etapas de firma que exige la modalidad, en orden. Único: sin contrato ni firma del afiliado. */
  const etapasFirma = (f) => (modalidadDe(f).contrato ? ['afiliado', 'auditora', 'medico'] : ['auditora', 'medico']);
  const ESTADO_FIRMA = { afiliado: 'firma_afiliado', auditora: 'firma_auditora', medico: 'firma_medico' };

  /**
   * Enrutamiento condicional: a qué estado pasa la Ficha cuando termina el paso actual.
   * Es la única fuente de verdad del orden; el servidor rechaza cualquier otro salto.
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

  /** Stepper para el broker: cada fase con su estado (hecha, actual, pendiente) sin datos internos. */
  function stepper(f) {
    const e = ESTADOS[f.estado] || ESTADOS.borrador;
    const fases = fasesDe(f);
    const actual = e.fase === 'cerrada' ? -1 : fases.findIndex((x) => x.id === e.fase);
    return fases.map((x, i) => ({ id: x.id, nombre: x.nombre, estado: f.estado === 'aprobada' || (actual >= 0 && i < actual) ? 'hecha' : i === actual ? (f.estado === 'observada' ? 'observada' : 'actual') : 'pendiente' }));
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

  /* ---------- Validaciones de la Ficha ---------- */
  /** Problemas que impiden enviarla a auditoría (el broker los ve). */
  function validarEnvio(db, f, hoy = fechas.hoy()) {
    const p = [];
    const t = f.titular || {};
    const m = modalidadDe(f);
    if (!t.nombre || !t.apellido) p.push('Completá el nombre y el apellido del titular.');
    if (dniNorm(t.dni).length < 7) p.push('El DNI del titular no es válido.');
    if (!cuitValido(t.cuit)) p.push('El CUIT del titular no es válido.');
    else if (dniDeCuit(t.cuit) !== dniNorm(t.dni)) p.push('El CUIT del titular no corresponde a su DNI.');
    if (!t.nacimiento && (t.edad == null || t.edad === '')) p.push('Indicá la fecha de nacimiento o la edad del titular.');
    if (!f.planId) p.push('Elegí el plan.');
    (f.familiares || []).forEach((x, i) => { if (dniNorm(x.dni).length < 7) p.push(`El DNI del familiar ${i + 1} no es válido.`); });
    if (m.aportes) {
      if (!cuitValido((f.laboral || {}).cuitEmpleador)) p.push('El CUIT del empleador no es válido.');
      if (!(num((f.laboral || {}).aportePerCapita) > 0)) p.push('Indicá el aporte per cápita.');
    }
    if (!f.ddjj || !f.ddjj.completada) p.push('Completá la declaración jurada de salud de todo el grupo.');
    faltantes(f).forEach((t2) => p.push(`Falta subir: ${TIPOS_DOC[t2].nombre}.`));
    if (enListaNegra(db, identificadores(f)).length) p.push('Alguno de estos datos no puede afiliarse. Consultá con Auditoría.');
    return p;
  }
  /** DDJJ: ¿algún integrante declara patologías, medicación crónica o internaciones? → Médico Auditor. */
  function patologiasDeclaradas(f) {
    const out = [];
    Object.entries((f.ddjj && f.ddjj.personas) || {}).forEach(([k, d]) => {
      const quien = k === 'titular' ? 'Titular' : (personasDe(f).find((p) => p.id === k) || {}).nombre || k;
      (d.patologias || []).forEach((x) => out.push({ quien, que: x }));
      if (d.internaciones) out.push({ quien, que: `Internaciones o cirugías: ${d.internaciones}` });
      if (d.medicacion) out.push({ quien, que: `Medicación: ${d.medicacion}` });
    });
    return out;
  }

  /* ---------- Pre-dictamen: cruce de lo declarado con lo que leyó la IA ---------- */
  const PATOLOGIAS = ['Diabetes', 'Hipertensión', 'Cardiopatía', 'Enfermedad oncológica', 'Enfermedad renal', 'Enfermedad respiratoria crónica', 'Embarazo en curso', 'Discapacidad (CUD)', 'Salud mental', 'Otra'];
  /**
   * `lecturas`: { tipo: datos extraídos } de los documentos (CODEM, sábana, DDJJ, DNI, CDIL, certificación negativa).
   * Devuelve el dictamen preliminar interno: semáforo, alertas con su evidencia y si va al Médico Auditor.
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
    const otras = L(db, 'fichas').filter((x) => x.id !== f.id && !['no_aprobada', 'desistida'].includes(x.estado) && identificadores(x).some((i) => identificadores(f).some((j) => j.tipo === i.tipo && j.valor === i.valor)));
    if (otras.length) add('alerta', 'DUPLICADA', `Hay otra Ficha abierta con los mismos datos: ${otras.map((x) => x.numero).join(', ')}.`);
    if (L(db, 'afiliados').some((x) => x.estado !== 'baja' && x.fichaId !== f.id && dniNorm(x.dni) === dniNorm(t.dni))) add('alerta', 'YA_AFILIADO', 'El titular ya figura como afiliado activo.');
    // Identidad
    if (t.cuit && !cuitValido(t.cuit)) add('critica', 'CUIT_INVALIDO', 'El CUIT del titular no es válido (dígito verificador).');
    else if (t.cuit && dniDeCuit(t.cuit) !== dniNorm(t.dni)) add('critica', 'CUIT_DNI', 'El CUIT del titular no contiene su DNI.');
    const dni = lecturas.dni;
    if (dni) {
      if (dni.dni && dniNorm(dni.dni) !== dniNorm(t.dni)) add('critica', 'DNI_TITULAR', `El DNI del documento (${dni.dni}) no coincide con el declarado (${t.dni}).`, 'DNI');
      if (dni.apellido && t.apellido && !norm(dni.apellido).includes(norm(t.apellido).split(' ')[0])) add('alerta', 'NOMBRE_TITULAR', `El apellido del DNI («${dni.apellido}») no coincide con el declarado.`, 'DNI');
      if (dni.nacimiento && t.nacimiento && dni.nacimiento !== t.nacimiento) add('alerta', 'NACIMIENTO', `La fecha de nacimiento del DNI (${dni.nacimiento}) no coincide con la declarada.`, 'DNI');
    }
    if (t.nacimiento && t.edad != null && t.edad !== '' && Math.abs(fechas.edad(t.nacimiento, hoy) - num(t.edad)) > 1) add('alerta', 'EDAD', 'La edad declarada no coincide con la fecha de nacimiento.');
    // Aportes y obra social (solo modalidades con aportes)
    if (m.aportes) {
      const codem = lecturas.codem;
      const sab = lecturas.sabana;
      if (codem) {
        if (codem.cuil && dig(codem.cuil) !== dig(t.cuit)) add('critica', 'CODEM_CUIL', `El CUIL del CODEM (${codem.cuil}) no es el del titular.`, 'CODEM');
        if (codem.empleador_cuit && lab.cuitEmpleador && dig(codem.empleador_cuit) !== dig(lab.cuitEmpleador)) add('alerta', 'EMPLEADOR', `El empleador del CODEM (${codem.empleador_cuit}) no es el declarado (${lab.cuitEmpleador}).`, 'CODEM');
        if (codem.obra_social_nombre && lab.obraSocialActual && !norm(codem.obra_social_nombre).includes(norm(lab.obraSocialActual).slice(0, 8))) add('alerta', 'OBRA_SOCIAL', `El CODEM dice obra social «${codem.obra_social_nombre}» y se declaró «${lab.obraSocialActual}».`, 'CODEM');
        const enCodem = new Set((codem.grupo_familiar || []).map((x) => dniNorm(x.dni || dniDeCuit(x.cuil))));
        const declarados = (f.familiares || []).map((x) => dniNorm(x.dni));
        const sinCodem = declarados.filter((d) => d && !enCodem.has(d));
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
        // Meses sin aportes en el último año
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
      if (leida.firmada === false) add('alerta', 'DDJJ_SIN_FIRMA', 'La DDJJ de salud subida no está firmada.', 'DDJJ');
      const enDoc = (leida.patologias || []).map(norm);
      const declTxt = decl.map((x) => norm(x.que)).join(' ');
      const ocultas = enDoc.filter((x) => x && !declTxt.includes(x.slice(0, 6)));
      if (ocultas.length) add('critica', 'DDJJ_DIFERENCIA', `La DDJJ firmada menciona patologías que no se declararon en la Ficha: ${(leida.patologias || []).join(', ')}.`, 'DDJJ');
    }
    const requiereMedico = decl.length > 0 || !!(leida && (leida.patologias || []).length);
    if (requiereMedico) add('info', 'MEDICO', `Declara patologías o tratamientos: se etiqueta para el Médico Auditor (${decl.map((x) => `${x.quien}: ${x.que}`).slice(0, 4).join('; ') || 'según la DDJJ'}).`);
    // Documentos
    faltantes(f).forEach((tp) => add('alerta', 'DOC_FALTANTE', `Falta: ${TIPOS_DOC[tp].nombre}.`));
    const sinLeer = (f.documentos || []).filter((d) => TIPOS_DOC[d.tipo] && TIPOS_DOC[d.tipo].ia && !d.eliminado && !d.lectura).length;
    const semaforo = a.some((x) => x.nivel === 'critica') ? 'rojo' : a.some((x) => x.nivel === 'alerta') ? 'amarillo' : 'verde';
    const resumen = semaforo === 'verde' ? 'Sin inconsistencias entre lo declarado y los documentos leídos.' : `${a.filter((x) => x.nivel === 'critica').length} críticas y ${a.filter((x) => x.nivel === 'alerta').length} alertas para revisar.`;
    return { semaforo, alertas: a, requiereMedico, resumen, documentosSinLeer: sinLeer, generadoEn: new Date().toISOString(), interno: true };
  }

  /* ---------- Documento canónico y cadena de firmas ---------- */
  /** Documentos que forman parte de lo firmado: los de la carga y la grabación de la auditoría (no lo generado, la evidencia ni el traspaso). */
  const firmable = (d) => !d.eliminado && !d.generado && !/^evidencia/.test(d.tipo) && !['comprobante_traspaso', 'formulario_traspaso', 'contrato', 'ddjj_firmada'].includes(d.tipo);
  /**
   * Lo que se firma: datos de la Ficha, cotización, DDJJ, huella de cada documento
   * y el resultado de las auditorías. Si algo de esto cambia, las firmas quedan invalidadas.
   */
  function documentoFicha(db, f) {
    const p = (x) => ({ nombre: x.nombre || '', apellido: x.apellido || '', dni: dniNorm(x.dni), nacimiento: x.nacimiento || '', vinculo: x.vinculo || 'Titular' });
    const cot = cotizar(db, f, f.enviadaEn ? String(f.enviadaEn).slice(0, 10) : fechas.hoy());
    return {
      version: 'SGS-FICHA-DOC-1', ficha: f.numero, modalidad: f.modalidad, plan: cot.plan,
      titular: Object.assign(p(f.titular || {}), { cuit: dig((f.titular || {}).cuit) }),
      familiares: (f.familiares || []).map(p),
      laboral: modalidadDe(f).aportes ? { cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), aportePerCapita: num((f.laboral || {}).aportePerCapita) } : null,
      cotizacion: { precio: cot.precio, aportes: cot.aportes, bolsillo: cot.bolsillo, capitas: cot.capitas },
      ddjj: (f.ddjj && f.ddjj.personas) || {},
      documentos: (f.documentos || []).filter(firmable).map((d) => ({ tipo: d.tipo, sha256: d.sha256 })).sort((x, y) => (x.tipo + x.sha256).localeCompare(y.tipo + y.sha256)),
      auditoria: f.auditoria ? { fase1: f.auditoria.resultado || null, medico: f.auditoria.dictamenMedico ? f.auditoria.dictamenMedico.resultado : null } : null,
      telefonica: f.telefonica ? { medio: f.telefonica.medio, fecha: f.telefonica.fecha, resultado: f.telefonica.resultado, checklist: f.telefonica.checklist, grabacion: f.telefonica.grabacionSha256 || null } : null
    };
  }
  const hashFicha = (db, f) => F.hashDe(documentoFicha(db, f));
  const CERO = '0'.repeat(64);
  /** Texto exacto que se firma en cada eslabón. */
  const textoFirma = ({ fichaId, etapa, hashDocumento, hashEvidencia, hashAnterior, firmadoEn }) => `SGS-FICHA-1|${fichaId}|${etapa}|${hashDocumento}|${hashEvidencia || CERO}|${hashAnterior}|${firmadoEn}`;
  /** Huella del eslabón: la usa el siguiente como «hashAnterior» (así nadie puede sacar ni reordenar firmas). */
  const hashEslabon = (fr) => C.hex(C.sha256(`${fr.texto}|${fr.valor}`));
  /** Evidencia del afiliado, canonizada y con hash (IP, dispositivo, código, trazo, selfie, hora del servidor). */
  const hashEvidencia = (ev) => (ev ? F.hashDe(ev) : CERO);
  const firmasDe = (db, fichaId) => L(db, 'firmasFicha').filter((x) => x.fichaId === fichaId && x.estado !== 'anulada').sort((a, b) => a.orden - b.orden);
  /** Prepara el próximo eslabón (el servidor lo firma con Ed25519; la demostración, con HMAC). */
  function eslabon(db, f, etapa, { firmadoEn = new Date().toISOString(), evidencia = null } = {}) {
    const previas = firmasDe(db, f.id);
    const etapas = etapasFirma(f);
    if (etapas[previas.length] !== etapa) throw Object.assign(new Error(`Ahora corresponde la firma de: ${{ afiliado: 'el afiliado', auditora: 'la auditora', medico: 'el Médico Auditor' }[etapas[previas.length]] || 'nadie'}.`), { status: 409 });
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
      const enOrden = fr.etapa === etapas[i];
      const anterior = i ? fs[i - 1].hashEslabon : CERO;
      const encadena = fr.hashAnterior === anterior && fr.hashEslabon === hashEslabon(fr);
      const texto = fr.texto === textoFirma(fr);
      const evidencia = fr.hashEvidencia === hashEvidencia(fr.evidencia);
      const firma = verificarFirma ? !!verificarFirma(fr) : null;
      return { etapa: fr.etapa, firmante: fr.firmante, firmadoEn: fr.firmadoEn, enOrden, encadena, texto, evidencia, documento: fr.hashDocumento === actual, firma, valida: enOrden && encadena && texto && evidencia && fr.hashDocumento === actual && firma !== false };
    });
    const completa = fs.length === etapas.length;
    return { hashActual: actual, eslabones: res, completa, valida: completa && res.every((x) => x.valida), faltan: etapas.slice(fs.length) };
  }

  /* ---------- Aprobación: lo que disparan los eventos ---------- */
  /** Afiliado nuevo para el padrón, desde la Ficha aprobada. */
  function afiliadoDesde(db, f, { nuevoId, hoy = fechas.hoy() }) {
    const max = L(db, 'afiliados').reduce((m, a) => Math.max(m, Number(dig(a.numero)) || 0), 10000);
    const t = f.titular || {};
    const id = nuevoId('afi');
    return {
      id, numero: `AF-${String(max + 1).padStart(6, '0')}`, nombre: t.nombre, apellido: t.apellido, sexo: t.sexo || '', dni: dniNorm(t.dni), cuit: dig(t.cuit), nacimiento: t.nacimiento || '',
      telefono: t.celular || t.telefono || '', email: t.email || '', domicilio: t.domicilio || '', localidad: t.localidad || '', planId: f.planId, alta: hoy, baja: '', motivoBaja: '', estado: 'activo',
      medioPago: modalidadDe(f).bolsillo ? (f.medioPago || 'Débito automático') : 'Aportes', bonificacion: 0, cuotaFija: 0, capitas: 0,
      integrantes: (f.familiares || []).map((x, k) => ({ id: `${id}-m${k}`, nombre: [x.nombre, x.apellido].filter(Boolean).join(' '), vinculo: x.vinculo, dni: dniNorm(x.dni), nacimiento: x.nacimiento || '' })),
      modalidad: f.modalidad, aportePerCapita: num((f.laboral || {}).aportePerCapita), cuitEmpleador: dig((f.laboral || {}).cuitEmpleador), fichaId: f.id, origen: 'ficha',
      vendedorId: f.broker ? f.broker.id : null, obraSocialOrigen: modalidadDe(f).aportes ? ((f.laboral || {}).obraSocialActual || 'Derivación de aportes') : 'Sin derivación de aportes',
      empresa: '', notas: `Alta por la Ficha ${f.numero}.`, creadoEn: new Date().toISOString()
    };
  }
  /** Comisión del broker según la modalidad (config.ventas.comisiones). */
  function comisionDe(db, f, { nuevoId, hoy = fechas.hoy() }) {
    const cfg = Object.assign({ unico: { porCapita: 18000 }, hibrido: { pctPrimeraCuota: 80, porCapita: 8000 }, directo: { pctPrimeraCuota: 100 } }, ((db.config || {}).ventas || {}).comisiones || {});
    const r = cfg[f.modalidad] || {};
    const cot = cotizar(db, f, hoy);
    const monto = r2(num(r.porCapita) * cot.capitas + (num(r.pctPrimeraCuota) / 100) * cot.bolsillo);
    return { id: nuevoId('com'), fichaId: f.id, fichaNumero: f.numero, brokerId: f.broker ? f.broker.id : null, broker: f.broker ? f.broker.nombre : '', modalidad: f.modalidad, capitas: cot.capitas, base: cot.bolsillo, monto, regla: r, periodo: fechas.periodo(hoy), estado: 'a_liquidar', creadoEn: new Date().toISOString() };
  }

  /** Lo que ve el broker de su Ficha: sin pre-dictamen, notas internas ni grabaciones de auditoría. */
  function vistaBroker(f) {
    const x = Object.assign({}, f);
    delete x.preDictamen; delete x.lecturas;
    if (x.auditoria) x.auditoria = { observacion: x.auditoria.observacion || '' };
    if (x.telefonica) x.telefonica = { fecha: x.telefonica.fecha, medio: x.telefonica.medio };
    x.documentos = (x.documentos || []).filter((d) => !(TIPOS_DOC[d.tipo] || {}).interno && !/^evidencia/.test(d.tipo)).map((d) => { const y = Object.assign({}, d); delete y.lectura; return y; });
    if (x.estado === 'no_aprobada') x.motivoCierre = 'No aprobada por Auditoría.';
    return x;
  }

  return {
    MODALIDADES, modalidadDe, VINCULOS, PATOLOGIAS, TIPOS_DOC, TURNOS, FASES, ESTADOS, ESTADO_FIRMA, CERO,
    edadDe, personasDe, cotizar, requeridos, docsDe, faltantes, cuitValido, dniDeCuit, dniNorm,
    identificadores, enListaNegra, entradasListaNegra, fasesDe, etapasFirma, siguiente, stepper, turnoDe, asignar,
    validarEnvio, patologiasDeclaradas, preDictamen, documentoFicha, hashFicha, textoFirma, hashEslabon, hashEvidencia, firmasDe, eslabon, verificarCadena,
    afiliadoDesde, comisionDe, vistaBroker
  };
});
