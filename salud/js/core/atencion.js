/* ==========================================================================
   Sistema de Gestión en Salud · Atención al afiliado (núcleo compartido)
   ---------------------------------------------------------------------------
   Lo usan la App del afiliado, el asistente telefónico con IA y el panel:
   · Cartilla: prestadores y profesionales por especialidad, zona y plan.
   · Autorizaciones: estado de los trámites del grupo familiar.
   · Telemedicina: triage con signos de alarma, prioridad y cola con
     tiempo estimado de espera (personas y mascotas).
   Sirve en el navegador (SALUD.atencion) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.atencion = factory(root.SALUD.calculos);
  }
})(typeof self !== 'undefined' ? self : this, function (calc) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const palabras = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !VACIAS.has(w));
  const VACIAS = new Set(['para', 'por', 'con', 'una', 'uno', 'los', 'las', 'del', 'que', 'busco', 'necesito', 'quiero', 'cerca', 'algun', 'alguna', 'turno', 'medico', 'medica', 'doctor', 'doctora', 'zona', 'barrio']);
  /** Raíz corta para comparar «cardiólogo» con «Cardiología» o «dentista» con «odontología» (vía sinónimos). */
  const raiz = (w) => w.slice(0, Math.min(6, w.length));

  /* ---------- Cartilla ---------- */
  /** Qué se busca con cada tipo de prestador, y sinónimos de especialidades. */
  const SINONIMOS = {
    laboratorio: ['analisis', 'laboratorio', 'sangre', 'orina', 'extraccion'],
    imagenes: ['radiografia', 'ecografia', 'resonancia', 'tomografia', 'imagenes', 'mamografia', 'placa', 'rayos', 'densitometria'],
    farmacia: ['farmacia', 'medicamento', 'remedio', 'receta'],
    odontologia: ['dentista', 'odontologo', 'odontologia', 'muela', 'diente', 'ortodoncia'],
    internacion: ['guardia', 'internacion', 'cirugia', 'operacion', 'urgencia', 'sanatorio', 'hospital', 'parto'],
    clinica: ['clinico', 'clinica medica', 'medico de cabecera', 'generalista', 'chequeo'],
    pediatria: ['pediatra', 'pediatria', 'nene', 'nena', 'hijo', 'hija', 'bebe'],
    cardiologia: ['cardiologo', 'cardiologia', 'corazon', 'presion'],
    ginecologia: ['ginecologo', 'ginecologia', 'obstetra', 'embarazo'],
    traumatologia: ['traumatologo', 'traumatologia', 'hueso', 'rodilla', 'fractura', 'columna'],
    dermatologia: ['dermatologo', 'dermatologia', 'piel', 'lunar'],
    psicologia: ['psicologo', 'psicologia', 'psiquiatra', 'salud mental', 'terapia'],
    nutricion: ['nutricionista', 'nutricion', 'dieta'],
    kinesiologia: ['kinesiologo', 'kinesiologia', 'rehabilitacion'],
    veterinaria: ['veterinario', 'veterinaria', 'perro', 'gato', 'mascota']
  };
  const TIPO_A_GRUPO = { Laboratorio: 'laboratorio', 'Centro de Imágenes': 'imagenes', 'Red de Farmacia': 'farmacia', 'Red de Odontología': 'odontologia', Sanatorio: 'internacion', Clínica: 'internacion', Hospital: 'internacion' };

  /** Qué grupos de la cartilla menciona el pedido («busco un cardiólogo» → cardiología). */
  function gruposDe(consulta) {
    const t = ` ${norm(consulta)} `;
    const ws = palabras(consulta).map(raiz);
    return Object.keys(SINONIMOS).filter((g) => SINONIMOS[g].some((s) => t.includes(` ${s} `) || t.includes(` ${s}s `) || ws.includes(raiz(s))));
  }
  /** Una entrada uniforme por prestador de convenio y por profesional de los consultorios propios. */
  function entradas(db) {
    const out = [];
    L(db, 'prestadores').filter((p) => (p.estado || 'Activo') === 'Activo').forEach((p) => {
      const nombre = p.nombreFantasia || p.razonSocial;
      const etiqueta = p.especialidad || p.tipo || '';
      // El nombre también dice qué hace («Centro de Imágenes», «Laboratorio…»): pesa más que el tipo genérico
      const porNombre = gruposDe(`${nombre} ${p.especialidad || ''}`);
      const especifico = porNombre.some((g) => ['imagenes', 'laboratorio', 'farmacia', 'odontologia'].includes(g));
      const grupos = new Set(porNombre.concat(especifico ? [] : [TIPO_A_GRUPO[p.tipo]]).filter(Boolean));
      out.push({ id: p.id, origen: 'prestador', nombre: String(nombre || '').replace(/\s*\(demo\)$/, ''), especialidad: etiqueta, tipo: p.tipo || '', grupos: [...grupos], domicilio: [p.domicilio, p.localidad].filter(Boolean).join(', '), zona: [p.localidad, p.zona, p.provincia].filter(Boolean).join(' '), telefono: (p.contacto || {}).telefono || p.telefono || '', planes: p.planes || [], guardia: ['Sanatorio', 'Clínica', 'Hospital'].includes(p.tipo), horario: p.horario || '', busqueda: norm(`${nombre} ${p.especialidad || ''}`) });
    });
    const emp = (db.config || {}).empresa || {};
    const dirSede = [emp.domicilio, emp.localidad].filter(Boolean).join(', ');
    const sede = (id) => { const c = L(db, 'consultorios').find((x) => x.id === id); return [c && c.sede, dirSede].filter(Boolean).join(', '); };
    L(db, 'profesionales').filter((p) => p.activo !== false).forEach((p) => out.push({ id: p.id, origen: 'consultorio', nombre: p.nombre, especialidad: p.especialidad || '', tipo: 'Consultorio propio', grupos: gruposDe(p.especialidad), domicilio: sede(p.consultorioId) || 'Consultorios propios', zona: [emp.localidad, emp.provincia].filter(Boolean).join(' '), telefono: p.telefono || '', planes: [], guardia: false, horario: p.dias || '', busqueda: norm(`${p.nombre} ${p.especialidad || ''}`) }));
    return out;
  }
  /**
   * Busca en la cartilla. `consulta` en lenguaje natural («cardiólogo», «me duele la rodilla»,
   * «una farmacia»), `zona` (barrio o localidad) y `plan` (nombre del plan del afiliado).
   * @returns {{resultados: object[], grupos: string[], sinZona: boolean}}
   */
  function cartilla(db, { consulta = '', zona = '', plan = '', limite = 5 } = {}) {
    const grupos = gruposDe(consulta);
    const ws = palabras(consulta);
    const z = norm(zona);
    let lista = entradas(db).filter((e) => !plan || !e.planes.length || e.planes.some((x) => norm(x) === norm(plan)));
    const puntaje = (e) => {
      let p = 0;
      if (grupos.some((g) => e.grupos.includes(g))) p += 10;
      ws.forEach((w) => { if (e.busqueda.includes(raiz(w))) p += 4; });
      return p;
    };
    lista = lista.map((e) => Object.assign({ puntaje: (grupos.length || ws.length) ? puntaje(e) : 1 }, e)).filter((e) => e.puntaje > 0);
    // La zona ordena (y, si hay coincidencias, filtra); si nadie está en esa zona, se ofrecen los más cercanos igual
    const enZona = z ? lista.filter((e) => norm(e.zona + ' ' + e.domicilio).includes(z)) : lista;
    const base = enZona.length ? enZona : lista;
    const propio = (e) => (e.origen === 'consultorio' ? 0 : 1);
    base.sort((a, b) => b.puntaje - a.puntaje || propio(a) - propio(b) || a.nombre.localeCompare(b.nombre, 'es'));
    return { resultados: base.slice(0, limite), grupos, sinZona: !!z && !enZona.length && !!lista.length };
  }

  /* ---------- Autorizaciones ---------- */
  const ESTADOS_AUT = {
    pendiente: { nombre: 'Recibida', hablado: 'la recibimos y está en la fila para revisión', tono: 'outline' },
    en_auditoria: { nombre: 'En auditoría médica', hablado: 'la está revisando auditoría médica', tono: 'grad' },
    observada: { nombre: 'Observada: falta documentación', hablado: 'está observada porque falta documentación', tono: 'magenta' },
    aprobada: { nombre: 'Aprobada', hablado: 'está aprobada', tono: 'cyan' },
    rechazada: { nombre: 'Rechazada', hablado: 'fue rechazada', tono: 'magenta' }
  };
  const ORIGENES_AUT = { app: 'App del afiliado', mostrador: 'Mostrador', prestador: 'Prestador', telefono: 'Asistente telefónico', web: 'Portal web' };
  /** Autorizaciones del grupo familiar, lo más reciente primero. */
  function autorizacionesDe(db, afiliadoId) {
    return L(db, 'autorizaciones').filter((x) => x.afiliadoId === afiliadoId).sort((a, b) => String(b.solicitadaEn).localeCompare(String(a.solicitadaEn)));
  }
  /** Días hábiles aproximados desde la solicitud (para «lleva 3 días en auditoría»). */
  const diasDesde = (iso, hoy) => Math.max(0, fechas.dias(String(iso).slice(0, 10), hoy));
  /** Nueva solicitud de autorización (App, mostrador, teléfono). */
  function nuevaAutorizacion(db, { afiliadoId, miembroId, beneficiario, practica, codigo = '', prestadorId = null, origen = 'app', observacionAfiliado = '', adjuntos = [], urgente = false }, { nuevoId, ahora = new Date().toISOString() }) {
    const n = L(db, 'autorizaciones').length + 1;
    return {
      id: nuevoId('aut'), numero: `AUT-${String(n).padStart(6, '0')}`, afiliadoId, miembroId: miembroId || afiliadoId, beneficiario: beneficiario || '',
      practica: String(practica || '').slice(0, 200), codigo, prestadorId, origen, urgente: !!urgente,
      estado: 'pendiente', solicitadaEn: ahora, resueltaEn: null, vence: null, observacion: '', observacionAfiliado: String(observacionAfiliado || '').slice(0, 1000),
      adjuntos, historial: [{ estado: 'pendiente', en: ahora, por: ORIGENES_AUT[origen] || origen }]
    };
  }

  /* ---------- Telemedicina: triage y cola ---------- */
  /**
   * Signos de alarma: si aparecen, no se espera la videollamada: guardia o 107 (SAME) ya.
   * Personas y mascotas tienen los suyos.
   */
  const ALARMAS = {
    humano: [
      { id: 'pecho', texto: 'Dolor de pecho opresivo, que se va al brazo o a la mandíbula', claves: ['dolor de pecho', 'dolor en el pecho', 'opresion en el pecho', 'infarto'] },
      { id: 'respirar', texto: 'Falta de aire importante o labios morados', claves: ['no puedo respirar', 'falta de aire', 'me ahogo', 'labios morados'] },
      { id: 'acv', texto: 'Cara torcida, brazo o pierna sin fuerza, o dificultad para hablar', claves: ['cara torcida', 'no puede hablar', 'no puedo hablar', 'perdio fuerza', 'acv', 'paralisis'] },
      { id: 'conciencia', texto: 'Desmayo, convulsión o confusión repentina', claves: ['desmay', 'convuls', 'inconsciente', 'no reacciona', 'perdi el conocimiento', 'perdio el conocimiento'] },
      { id: 'sangrado', texto: 'Sangrado abundante que no para', claves: ['sangrado abundante', 'no para de sangrar', 'hemorragia', 'vomito con sangre'] },
      { id: 'bebe', texto: 'Bebé de menos de 3 meses con fiebre', claves: [] },
      { id: 'suicidio', texto: 'Pensamientos de hacerse daño', claves: ['suicid', 'quitarme la vida', 'hacerme dano', 'matarme'] }
    ],
    mascota: [
      { id: 'respirar', texto: 'Le cuesta respirar o tiene las encías azuladas o muy pálidas', claves: ['no respira', 'le cuesta respirar', 'encias azules', 'encias palidas'] },
      { id: 'toxico', texto: 'Comió algo tóxico (veneno, chocolate, medicamentos, uvas)', claves: ['veneno', 'chocolate', 'raticida', 'comio pastillas', 'uvas', 'intoxic'] },
      { id: 'trauma', texto: 'Lo atropellaron o tuvo una caída fuerte', claves: ['atropell', 'lo pisaron', 'se cayo de', 'golpe fuerte'] },
      { id: 'convulsion', texto: 'Convulsiones o no se puede parar', claves: ['convulsion', 'no se puede parar', 'no se levanta'] },
      { id: 'abdomen', texto: 'Panza hinchada y dura con arcadas sin vomitar', claves: ['panza hinchada', 'abdomen hinchado', 'arcadas'] }
    ]
  };
  const MOTIVOS = {
    humano: ['Fiebre', 'Tos o dolor de garganta', 'Dolor de cabeza', 'Dolor abdominal', 'Diarrea o vómitos', 'Lesión o golpe leve', 'Piel (alergia, erupción)', 'Receta o control de un tratamiento', 'Salud mental', 'Otro'],
    mascota: ['Vómitos o diarrea', 'No quiere comer', 'Picazón o piel', 'Cojea', 'Ojos u oídos', 'Control o vacunas', 'Comportamiento', 'Otro']
  };
  const PRIORIDADES = { alarma: { orden: 0, nombre: 'Derivar a guardia' }, alta: { orden: 1, nombre: 'Alta' }, media: { orden: 2, nombre: 'Media' }, baja: { orden: 3, nombre: 'Baja' } };

  /**
   * Triage asincrónico (el bot de la App). Entrada: paciente (persona o mascota), motivo,
   * síntomas marcados, intensidad 1-10, desde cuándo, temperatura y texto libre.
   * @returns {{prioridad: 'alarma'|'alta'|'media'|'baja', alarmas: object[], recomendacion: string, resumen: string}}
   */
  function triage({ especie = 'humano', edadMeses = null, motivo = '', sintomas = [], intensidad = 0, desdeHoras = null, temperatura = null, texto = '', alarmasMarcadas = [], alarmas: alarmasIds = [] } = {}) {
    const tipo = especie === 'humano' ? 'humano' : 'mascota';
    const t = norm(`${motivo} ${sintomas.join(' ')} ${texto}`);
    // Las que marcó el afiliado (por id) y las que surgen del texto
    const marcadas = [].concat(alarmasMarcadas || [], Array.isArray(alarmasIds) ? alarmasIds.filter((x) => typeof x === 'string') : []);
    const alarmas = ALARMAS[tipo].filter((a) => marcadas.includes(a.id) || a.claves.some((k) => t.includes(k)));
    if (tipo === 'humano' && edadMeses != null && edadMeses < 3 && (Number(temperatura) >= 38 || /fiebre/.test(t)) && !alarmas.some((a) => a.id === 'bebe')) alarmas.push(ALARMAS.humano.find((a) => a.id === 'bebe'));
    let prioridad = 'baja';
    if (alarmas.length) prioridad = 'alarma';
    else if (Number(intensidad) >= 8 || Number(temperatura) >= 39.5 || (tipo === 'humano' && edadMeses != null && edadMeses < 24 && Number(temperatura) >= 38.5)) prioridad = 'alta';
    else if (Number(intensidad) >= 5 || Number(temperatura) >= 38 || (desdeHoras != null && desdeHoras >= 72)) prioridad = 'media';
    const recomendacion = prioridad === 'alarma'
      ? (tipo === 'humano' ? 'Por lo que contás, no esperes la videollamada: llamá al 107 (SAME) o andá a la guardia más cercana. Si podés, que alguien te acompañe.' : 'Por lo que contás, necesita atención presencial ya: llevalo a la guardia veterinaria más cercana.')
      : prioridad === 'alta' ? 'Te ubicamos con prioridad en la fila.' : 'Te ubicamos en la fila de la guardia virtual.';
    const resumen = [motivo, sintomas.length ? sintomas.join(', ') : '', intensidad ? `intensidad ${intensidad}/10` : '', temperatura ? `${String(temperatura).replace('.', ',')} °C` : '', desdeHoras != null ? (desdeHoras < 24 ? `desde hace ${desdeHoras} h` : `desde hace ${Math.round(desdeHoras / 24)} días`) : '', texto].filter(Boolean).join(' · ');
    return { prioridad, alarmas, recomendacion, resumen };
  }

  /** Minutos promedio de una videoconsulta (para estimar la espera). */
  const DURACION = { humano: 12, mascota: 15 };
  /**
   * Fila de la guardia virtual: primero la prioridad, después el orden de llegada.
   * Los turnos programados no entran en la fila espontánea.
   */
  function cola(db, servicio = 'humano') {
    return L(db, 'consultasTele').filter((c) => c.modalidad === 'espontanea' && c.servicio === servicio && c.estado === 'en_espera')
      .sort((a, b) => (PRIORIDADES[a.prioridad] || PRIORIDADES.baja).orden - (PRIORIDADES[b.prioridad] || PRIORIDADES.baja).orden || String(a.ingresoFila).localeCompare(String(b.ingresoFila)));
  }
  /**
   * Posición y tiempo estimado de una consulta en la fila.
   * ETA = (consultas antes ÷ profesionales conectados) × duración promedio, menos lo que ya lleva la consulta en curso.
   */
  function posicion(db, consultaId, { profesionales = null, ahora = new Date().toISOString() } = {}) {
    const c = L(db, 'consultasTele').find((x) => x.id === consultaId);
    if (!c) return null;
    if (c.estado !== 'en_espera') return { posicion: 0, delante: 0, minutos: 0, estado: c.estado };
    const fila = cola(db, c.servicio);
    const i = fila.findIndex((x) => x.id === c.id);
    const conectados = profesionales != null ? profesionales : Math.max(1, ((db.config || {}).telemedicina || {})[c.servicio === 'humano' ? 'medicosConectados' : 'veterinariosConectados'] || 1);
    const dur = DURACION[c.servicio] || 12;
    const enCurso = L(db, 'consultasTele').filter((x) => x.servicio === c.servicio && x.estado === 'en_curso');
    const restante = enCurso.length ? Math.max(0, dur - Math.round((Date.parse(ahora) - Date.parse(enCurso[0].inicioAtencion || ahora)) / 60000)) : 0;
    // Los primeros «conectados» de la fila entran apenas se libera un profesional; después, de a tandas
    const minutos = Math.max(1, Math.floor(i / conectados) * dur + (enCurso.length >= conectados ? restante : 0));
    return { posicion: i + 1, delante: i, minutos, estado: c.estado, conectados };
  }

  /* ---------- Pacientes, consentimiento, consultas y registros ---------- */
  const W = (db, c) => { if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const ESPECIES = { perro: 'Perro', gato: 'Gato', otro: 'Otra mascota' };
  const ESTADOS_TELE = {
    programada: { nombre: 'Turno programado', tono: 'outline' }, en_espera: { nombre: 'En sala de espera', tono: 'grad' }, en_curso: { nombre: 'En videollamada', tono: 'cyan' },
    finalizada: { nombre: 'Finalizada', tono: 'outline' }, derivada_guardia: { nombre: 'Derivada a guardia', tono: 'magenta' }, cancelada: { nombre: 'Cancelada', tono: 'outline' }, ausente: { nombre: 'No se conectó', tono: 'outline' }
  };
  const TIPOS_REGISTRO = { estudio: 'Estudio o análisis', receta: 'Receta', vacuna: 'Vacuna', alergia: 'Alergia', medicacion: 'Medicación habitual', antecedente: 'Antecedente', consulta: 'Consulta de telemedicina' };
  /** Versión del texto de consentimiento que acepta el afiliado (si cambia el texto, se vuelve a pedir). */
  const CONSENTIMIENTO_VERSION = 'salud-v1';
  const CONSENTIMIENTO_TEXTO = {
    ia: 'Autorizo que mis estudios y documentos de salud se lean con inteligencia artificial para ordenarlos y resumirlos. Se procesan solo para mí y para los profesionales que me atienden; no se usan para entrenar modelos ni se comparten con terceros. Puedo revocarlo cuando quiera (Ley 25.326 de Protección de Datos Personales).',
    telemedicina: 'Autorizo que el profesional que me atienda por telemedicina vea mis registros de salud y mis consultas anteriores, solo durante la consulta.'
  };
  function edadMeses(nacimiento, hoy) {
    if (!nacimiento) return null;
    const [y, m, d] = String(nacimiento).slice(0, 10).split('-').map(Number);
    const [hy, hm, hd] = String(hoy).slice(0, 10).split('-').map(Number);
    return Math.max(0, (hy - y) * 12 + (hm - m) - (hd < d ? 1 : 0));
  }
  const edadTexto = (meses) => (meses == null ? '' : meses < 24 ? `${meses} ${meses === 1 ? 'mes' : 'meses'}` : `${Math.floor(meses / 12)} años`);
  /** Personas del grupo y mascotas del afiliado (para elegir a quién atienden). */
  function pacientes(db, a, hoy = fechas.hoy()) {
    if (!a) return { humanos: [], mascotas: [] };
    const humanos = [{ id: a.id, nombre: `${a.nombre} ${a.apellido}`, parentesco: 'Titular', edadMeses: edadMeses(a.nacimiento, hoy), sexo: a.sexo || '' }]
      .concat((a.integrantes || []).map((x, k) => ({ id: x.id || `${a.id}-m${k}`, nombre: x.nombre, parentesco: x.vinculo || 'Integrante', edadMeses: edadMeses(x.nacimiento, hoy), sexo: x.sexo || '' })));
    const mascotas = L(db, 'mascotas').filter((m) => m.afiliadoId === a.id && m.activa !== false).map((m) => ({ id: m.id, nombre: m.nombre, especie: m.especie, raza: m.raza || '', edadMeses: edadMeses(m.nacimiento, hoy), sexo: m.sexo || '', peso: m.peso || null }));
    return { humanos, mascotas };
  }
  const consentimiento = (a) => Object.assign({ ia: false, telemedicina: false, en: null, version: null }, (a && a.consentimientoSalud) || {});
  /** Registra o revoca el consentimiento (queda la fecha y la versión del texto aceptado). */
  function consentir(a, { ia, telemedicina, origen = 'app' }, { ahora = new Date().toISOString() } = {}) {
    const antes = consentimiento(a);
    const c = { ia: !!ia, telemedicina: !!telemedicina, en: ahora, version: CONSENTIMIENTO_VERSION, origen, historial: (antes.historial || []).concat([{ ia: !!ia, telemedicina: !!telemedicina, en: ahora, origen }]).slice(-20) };
    a.consentimientoSalud = c;
    return c;
  }

  /** Consulta nueva (espontánea o programada). El triage lo recalcula siempre quien guarda (no se confía en el cliente). */
  function nuevaConsulta(db, a, { pacienteId, servicio = 'humano', modalidad = 'espontanea', turno = null, triage: t = {}, origen = 'app' }, { nuevoId, ahora = new Date().toISOString(), hoy = fechas.hoy() } = {}) {
    const ps = pacientes(db, a, hoy);
    const p = (servicio === 'humano' ? ps.humanos : ps.mascotas).find((x) => x.id === pacienteId);
    if (!p) throw Object.assign(new Error(servicio === 'humano' ? 'Elegí a una persona de tu grupo familiar.' : 'Elegí a una de tus mascotas.'), { status: 400 });
    const activa = L(db, 'consultasTele').find((c) => c.pacienteId === p.id && ['en_espera', 'en_curso'].includes(c.estado));
    if (activa && modalidad === 'espontanea' && !(t.alarmas || []).length) throw Object.assign(new Error(`${p.nombre} ya está en la sala de espera.`), { status: 409, consultaId: activa.id });
    const tr = triage(Object.assign({}, t, { especie: servicio === 'humano' ? 'humano' : p.especie, edadMeses: p.edadMeses }));
    // Con signos de alarma no hay turno ni fila: se deriva a la guardia
    if (tr.prioridad === 'alarma') modalidad = 'espontanea';
    if (modalidad === 'programada') {
      if (!turno || Date.parse(turno) <= Date.parse(ahora)) throw Object.assign(new Error('Elegí un turno disponible.'), { status: 400 });
      if (L(db, 'consultasTele').some((c) => c.servicio === servicio && c.estado === 'programada' && c.turno === turno)) throw Object.assign(new Error('Ese turno se acaba de ocupar. Elegí otro.'), { status: 409 });
    }
    const n = W(db, 'consultasTele').length + 1;
    return {
      id: nuevoId('tel'), numero: `TM-${String(n).padStart(6, '0')}`, servicio, modalidad, origen, afiliadoId: a.id, pacienteId: p.id,
      paciente: { nombre: p.nombre, parentesco: p.parentesco || '', edad: edadTexto(p.edadMeses), sexo: p.sexo || '', especie: p.especie || 'humano', raza: p.raza || '', peso: p.peso || null },
      triage: Object.assign({ motivo: t.motivo || '', sintomas: t.sintomas || [], intensidad: Number(t.intensidad) || 0, temperatura: t.temperatura != null && t.temperatura !== '' ? Number(t.temperatura) : null, desdeHoras: t.desdeHoras != null && t.desdeHoras !== '' ? Number(t.desdeHoras) : null, texto: String(t.texto || '').slice(0, 1000) }, { alarmas: tr.alarmas.map((x) => x.id), prioridad: tr.prioridad, resumen: tr.resumen, recomendacion: tr.recomendacion }),
      prioridad: tr.prioridad,
      estado: tr.prioridad === 'alarma' ? 'derivada_guardia' : modalidad === 'programada' ? 'programada' : 'en_espera',
      ingresoFila: modalidad === 'espontanea' && tr.prioridad !== 'alarma' ? ahora : null, turno: modalidad === 'programada' ? turno : null,
      compartirRegistros: consentimiento(a).telemedicina,
      profesional: null, inicioAtencion: null, finAtencion: null, sala: null, nota: null, calificacion: null,
      historial: [{ estado: tr.prioridad === 'alarma' ? 'derivada_guardia' : modalidad === 'programada' ? 'programada' : 'en_espera', en: ahora }], creadoEn: ahora
    };
  }
  const paso = (c, estado, ahora, extra = {}) => { c.estado = estado; c.historial = (c.historial || []).concat([Object.assign({ estado, en: ahora }, extra)]); return c; };
  /** El profesional toma la consulta (la siguiente de la fila o un turno programado que ya empieza). */
  function tomar(db, c, profesional, { ahora = new Date().toISOString() } = {}) {
    if (!c) throw Object.assign(new Error('No existe esa consulta.'), { status: 404 });
    const turnoListo = c.estado === 'programada' && Date.parse(c.turno) - Date.parse(ahora) <= 15 * 60000;
    if (c.estado !== 'en_espera' && !turnoListo) throw Object.assign(new Error(c.estado === 'en_curso' ? 'Esa consulta ya la está atendiendo otro profesional.' : c.estado === 'programada' ? 'El turno todavía no empezó.' : 'La consulta ya no está en la sala de espera.'), { status: 409 });
    c.profesional = { id: profesional.id, nombre: profesional.nombre, matricula: profesional.matricula || '' };
    c.inicioAtencion = ahora;
    c.sala = `sgs-${c.id}`;
    return paso(c, 'en_curso', ahora, { por: profesional.nombre });
  }
  function finalizar(c, profesionalId, { diagnostico = '', indicaciones = '', receta = '', derivacion = '', guardia = false } = {}, { ahora = new Date().toISOString() } = {}) {
    if (!c || c.estado !== 'en_curso') throw Object.assign(new Error('La consulta no está en curso.'), { status: 409 });
    if (c.profesional && profesionalId && c.profesional.id !== profesionalId) throw Object.assign(new Error('Solo la puede cerrar quien la atiende.'), { status: 403 });
    c.nota = { diagnostico: String(diagnostico).slice(0, 2000), indicaciones: String(indicaciones).slice(0, 4000), receta: String(receta).slice(0, 2000), derivacion: String(derivacion).slice(0, 500) };
    c.finAtencion = ahora;
    return paso(c, guardia ? 'derivada_guardia' : 'finalizada', ahora);
  }
  function cancelar(c, { ahora = new Date().toISOString(), por = 'afiliado', ausente = false } = {}) {
    if (!c || !(['en_espera', 'programada'].includes(c.estado) || (ausente && c.estado === 'en_curso'))) throw Object.assign(new Error('Esa consulta ya no se puede cancelar.'), { status: 409 });
    return paso(c, ausente ? 'ausente' : 'cancelada', ahora, { por });
  }
  /** Turnos libres de los próximos días (9 a 19 h de Buenos Aires; cada 20 min personas, cada 30 mascotas). */
  function turnos(db, servicio = 'humano', { ahora = new Date().toISOString(), dias = 3 } = {}) {
    const cada = servicio === 'humano' ? 20 : 30;
    const ocupados = new Set(L(db, 'consultasTele').filter((c) => c.servicio === servicio && c.estado === 'programada').map((c) => c.turno));
    const hoyAR = new Date(Date.parse(ahora) - 3 * 3600000).toISOString().slice(0, 10);
    const out = [];
    for (let k = 0; k < dias + 2 && out.length < dias * 8; k++) {
      const dia = fechas.sumarDias(hoyAR, k);
      const dow = new Date(`${dia}T12:00:00Z`).getUTCDay();
      if (dow === 0) continue; // domingo sin turnos programados (la guardia espontánea atiende siempre)
      const libres = [];
      for (let min = 9 * 60; min < 19 * 60; min += cada) {
        const iso = new Date(`${dia}T${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00-03:00`).toISOString();
        if (Date.parse(iso) > Date.parse(ahora) + 30 * 60000 && !ocupados.has(iso)) libres.push(iso);
      }
      // Se ofrecen algunos por día, repartidos
      const paso2 = Math.max(1, Math.floor(libres.length / 8));
      libres.filter((x, i) => i % paso2 === 0).slice(0, 8).forEach((x) => out.push(x));
    }
    return out;
  }
  /** Historia que ve el profesional durante la consulta (solo con el consentimiento del afiliado). */
  function historia(db, c) {
    if (!c.compartirRegistros) return { permitido: false, motivo: 'El afiliado no autorizó compartir sus registros de salud.', registros: [], consultas: [] };
    return {
      permitido: true,
      registros: L(db, 'registrosSalud').filter((r) => r.afiliadoId === c.afiliadoId && r.pacienteId === c.pacienteId).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))),
      consultas: L(db, 'consultasTele').filter((x) => x.pacienteId === c.pacienteId && x.id !== c.id && x.estado === 'finalizada').sort((x, y) => String(y.finAtencion).localeCompare(String(x.finAtencion))).slice(0, 10)
    };
  }
  /** Registro de salud que carga el afiliado (el archivo y la lectura con IA los agrega quien guarda). */
  function nuevoRegistro(db, a, { pacienteId, tipo = 'estudio', titulo = '', fecha = '', notas = '' }, { nuevoId, ahora = new Date().toISOString(), hoy = fechas.hoy() } = {}) {
    const p = pacientes(db, a, hoy);
    const pac = p.humanos.concat(p.mascotas).find((x) => x.id === pacienteId) || p.humanos[0];
    return { id: nuevoId('rsa'), afiliadoId: a.id, pacienteId: pac.id, paciente: pac.nombre, tipo: TIPOS_REGISTRO[tipo] ? tipo : 'estudio', titulo: String(titulo || TIPOS_REGISTRO[tipo] || 'Registro').slice(0, 160), fecha: fecha || hoy, notas: String(notas || '').slice(0, 1000), documentoId: null, extraido: null, procesadoConIA: false, cargadoEn: ahora, origen: 'app' };
  }
  /** Indicadores de la guardia virtual. */
  function resumenTele(db, hoy = fechas.hoy()) {
    const l = L(db, 'consultasTele');
    const deHoy = (iso) => iso && new Date(Date.parse(iso) - 3 * 3600000).toISOString().slice(0, 10) === hoy;
    const atendidas = l.filter((c) => c.estado === 'finalizada' && deHoy(c.finAtencion));
    const esperas = atendidas.filter((c) => c.ingresoFila && c.inicioAtencion).map((c) => (Date.parse(c.inicioAtencion) - Date.parse(c.ingresoFila)) / 60000);
    return {
      esperaHumano: cola(db, 'humano').length, esperaMascota: cola(db, 'mascota').length,
      enCurso: l.filter((c) => c.estado === 'en_curso').length,
      atendidasHoy: atendidas.length,
      guardiaHoy: l.filter((c) => c.estado === 'derivada_guardia' && deHoy(c.creadoEn)).length,
      programadasHoy: l.filter((c) => c.estado === 'programada' && deHoy(c.turno)).length,
      esperaMedia: esperas.length ? Math.round(esperas.reduce((s, x) => s + x, 0) / esperas.length) : 0
    };
  }

  return {
    norm, SINONIMOS, gruposDe, entradas, cartilla, ESTADOS_AUT, ORIGENES_AUT, autorizacionesDe, diasDesde, nuevaAutorizacion, ALARMAS, MOTIVOS, PRIORIDADES, triage, DURACION, cola, posicion,
    ESPECIES, ESTADOS_TELE, TIPOS_REGISTRO, CONSENTIMIENTO_VERSION, CONSENTIMIENTO_TEXTO, edadMeses, edadTexto, pacientes, consentimiento, consentir,
    nuevaConsulta, tomar, finalizar, cancelar, turnos, historia, nuevoRegistro, resumenTele
  };
});
