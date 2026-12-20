/* ==========================================================================
   Sistema de Gestión en Salud · Asistente telefónico con IA (núcleo)
   ---------------------------------------------------------------------------
   · Dos agentes (Sofía y Martín, porteños de 47 años) que se alternan por llamada.
   · Identificación por el número que llama y verificación OBLIGATORIA:
     «Hola, soy Sofía, de …. Veo que te comunicás desde el número terminado en
     39. Antes de avanzar, ¿seguís viviendo en … y tu mail es …?»
     El estado de la verificación lo guarda el servidor por llamada: el modelo
     no puede saltearlo, porque las herramientas con datos personales se
     niegan a responder hasta que la verificación está hecha.
   · Herramientas en tiempo real contra la base: identificar por DNI, confirmar
     o actualizar los datos de contacto (se guardan al instante), estado de las
     autorizaciones, cartilla, vencimiento de credenciales y derivación a una
     persona o a Legales (con el ticket en el buzón de Legales).
   · Configuración lista para Vapi y Retell (prompt, herramientas, voces de
     ElevenLabs Flash v2.5 y transcripción en español).
   Sirve en el navegador (SALUD.voz) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./credenciales.js'), require('./juridico.js'), require('./atencion.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.voz = factory(root.SALUD.calculos, root.SALUD.credenciales, root.SALUD.juridico, root.SALUD.atencion);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, cred, J, A) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => { if (!Array.isArray(db[c])) db[c] = []; return db[c]; };
  const digitos = (s) => String(s || '').replace(/\D/g, '');
  const norm = A.norm;

  /* ---------- Agentes ---------- */
  const AGENTES = {
    mujer: {
      id: 'mujer', nombre: 'Sofía', genero: 'F',
      perfil: 'Mujer de 47 años, nacida y criada en Buenos Aires. Cálida, serena y resolutiva.',
      disenoVoz: 'Mujer argentina de 47 años, porteña, con acento rioplatense natural (la «ll» y la «y» suenan «sh»). Voz media, cálida y serena, ritmo pausado, entonación amable y empática de atención telefónica, con una sonrisa leve en la voz. Grabación de estudio, sin ruido.'
    },
    hombre: {
      id: 'hombre', nombre: 'Martín', genero: 'M',
      perfil: 'Hombre de 47 años, porteño. Tranquilo, cercano y seguro.',
      disenoVoz: 'Hombre argentino de 47 años, porteño, con acento rioplatense natural (la «ll» y la «y» suenan «sh»). Voz media-grave, cálida y tranquila, ritmo pausado, tono cercano, seguro y amable de atención telefónica. Grabación de estudio, sin ruido.'
    }
  };
  /** Se alternan: una llamada atiende Sofía y la siguiente Martín. */
  const agenteDeTurno = (n) => (Number(n) % 2 === 0 ? AGENTES.mujer : AGENTES.hombre);
  /** Texto de muestra para crear las voces con Voice Design de ElevenLabs (pide 100 caracteres o más). */
  const MUESTRA_VOZ = 'Hola, ¿cómo estás? Te habla Sofía, del equipo de atención al afiliado. Quedate tranquila, que lo vemos juntas: ya me fijo cómo viene tu autorización y te cuento.';

  /* ---------- Teléfonos ---------- */
  /** Clave de comparación: los últimos 10 dígitos sin +54, sin el 9 de celulares ni el 0 ni el 15. */
  function claveTelefono(s) {
    let d = digitos(s);
    if (d.startsWith('54')) d = d.slice(2);
    if (d.startsWith('9') && d.length === 11) d = d.slice(1);
    if (d.startsWith('0')) d = d.slice(1);
    // 011 15 4226-8639 → 11 4226-8639
    const m = d.match(/^(\d{2,4})15(\d{6,8})$/);
    if (m && (m[1].length + m[2].length) === 10) d = m[1] + m[2];
    return d.slice(-10);
  }
  const terminacion = (s) => claveTelefono(s).slice(-2);
  const enmascararTelefono = (s) => { const c = claveTelefono(s); return c ? `•••• ${c.slice(-4)}` : 'número oculto'; };

  /* ---------- Cómo se dicen las cosas ---------- */
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function fechaHablada(iso, hoy) {
    const dia = fechas.dia(iso); // un instante guardado en UTC se dice con su día local
    if (!dia) return '';
    const [y, m, d] = dia.split('-').map(Number);
    return `${d} de ${MESES[m - 1]}${hoy && String(hoy).slice(0, 4) === String(y) ? '' : ` de ${y}`}`;
  }
  /** «laura.fernandez@gmail.com» → «laura punto fernandez arroba gmail punto com» (la voz lo lee bien). */
  const emailHablado = (e) => String(e || '').toLowerCase().replace(/@/g, ' arroba ').replace(/\./g, ' punto ').replace(/_/g, ' guion bajo ').replace(/-/g, ' guion ').replace(/\s+/g, ' ').trim();
  const domicilioDe = (a) => [a && a.domicilio, a && a.localidad].filter(Boolean).join(', ');
  const nombreDe = (a) => (a ? `${a.nombre || ''} ${a.apellido || ''}`.trim() : '');
  const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || ''));

  /* ---------- Identificación ---------- */
  const activos = (db) => L(db, 'afiliados').filter((a) => a.estado !== 'baja' && a.nombre !== 'Convenio');
  /** Afiliados cuyo teléfono coincide con el que llama (puede haber más de uno: teléfono compartido). */
  function porTelefono(db, telefono) {
    const c = claveTelefono(telefono);
    if (c.length < 8) return [];
    return activos(db).filter((a) => [a.telefono, a.celular].some((t) => t && claveTelefono(t) === c));
  }
  /** Titular o integrante por DNI. */
  function porDni(db, dni) {
    const d = digitos(dni);
    if (d.length < 7) return null;
    for (const a of activos(db)) {
      if (digitos(a.dni) === d) return { afiliado: a, miembroId: a.id, nombre: nombreDe(a) };
      const i = (a.integrantes || []).findIndex((x) => digitos(x.dni) === d);
      if (i >= 0) return { afiliado: a, miembroId: a.integrantes[i].id || `${a.id}-m${i}`, nombre: a.integrantes[i].nombre };
    }
    return null;
  }
  const planDe = (db, a) => { const p = a && L(db, 'planes').find((x) => x.id === a.planId); return p ? p.nombre : ''; };
  const situacionLegal = (db, a, hoy) => { if (!a || !J) return ''; const e = J.estadoAfiliado(db, a.id, hoy); return e.nivel === 'ninguno' ? '' : J.motivoPublico(e); };

  /* ---------- La llamada ---------- */
  /** Registro de la llamada (colección «llamadas»): es también el estado de la verificación. */
  function nuevaLlamada(db, { proveedor = 'vapi', callId, desde = '', agente, nuevoId, ahora = new Date().toISOString(), hoy = fechas.hoy() }) {
    const cand = porTelefono(db, desde);
    const a = cand.length === 1 ? cand[0] : null;
    return {
      id: nuevoId('lla'), proveedor, callId: String(callId || ''), desde: enmascararTelefono(desde), terminacion: terminacion(desde), agente: (agente || AGENTES.mujer).id,
      inicio: ahora, fin: null, estado: 'en_curso',
      afiliadoId: a ? a.id : null, miembroId: a ? a.id : null, identificadoPor: a ? 'telefono' : null, candidatos: cand.length,
      dniConfirmado: false, verificado: false, verificadoPor: null, intentosDni: 0, situacionLegal: situacionLegal(db, a, hoy),
      herramientas: [], cambios: [], derivacion: null, resumen: '', transcript: '', grabacionUrl: '', motivoFin: '', duracionSeg: null
    };
  }
  const afiliadoDe = (db, ll) => (ll.afiliadoId ? L(db, 'afiliados').find((a) => a.id === ll.afiliadoId) : null);

  /** Variables para el prompt y el primer mensaje (Vapi «variableValues», Retell «dynamic_variables»: todo texto). */
  function variables(db, ll, { empresa = '', hoy = fechas.hoy() } = {}) {
    const a = afiliadoDe(db, ll);
    const ag = AGENTES[ll.agente] || AGENTES.mujer;
    const v = {
      empresa: empresa || 'la empresa de salud', agente: ag.nombre, terminacion: ll.terminacion || '',
      identificado: a ? 'sí' : 'no', nombre: a ? nombreDe(a) : '', plan: planDe(db, a),
      domicilio: domicilioDe(a), email: (a && a.email) || '', email_hablado: emailHablado(a && a.email),
      situacion_legal: (a && situacionLegal(db, a, hoy)) || 'ninguna', fecha_hoy: fechaHablada(hoy)
    };
    v.primer_mensaje = primerMensaje(v, ll);
    return v;
  }
  /** El saludo con la pregunta de verificación obligatoria. */
  function primerMensaje(v, ll) {
    const hola = `Hola, soy ${v.agente}, de ${v.empresa}.`;
    const desde = v.terminacion ? ` Veo que te comunicás desde el número terminado en ${v.terminacion}.` : '';
    if (v.identificado !== 'sí') return `${hola}${desde} No encuentro ese número en el padrón. ¿Me decís tu DNI, así te busco?`;
    if (ll && ll.candidatos > 1) return `${hola}${desde} ¿Me decís tu DNI, así sé con quién hablo?`;
    if (!v.domicilio && !v.email) return `${hola}${desde} Antes de avanzar, necesito completar tus datos: ¿me decís tu dirección y tu mail?`;
    if (!v.email) return `${hola}${desde} Antes de avanzar, ¿seguís viviendo en ${v.domicilio}? Y no tengo tu mail: ¿me lo pasás?`;
    if (!v.domicilio) return `${hola}${desde} Antes de avanzar, ¿tu mail sigue siendo ${v.email_hablado}? Y no tengo tu dirección: ¿me la decís?`;
    return `${hola}${desde} Antes de avanzar, ¿seguís viviendo en ${v.domicilio} y tu mail es ${v.email_hablado}?`;
  }

  /* ---------- Prompt (las {{variables}} las completa Vapi o Retell) ---------- */
  function instrucciones() {
    return `Sos {{agente}}, del equipo de atención al afiliado de {{empresa}}. Hablás como una persona porteña de 47 años: cálida, paciente y concreta, con voseo («vos», «tenés», «querés»), frases cortas y naturales, sin tecnicismos ni muletillas de robot. Escuchás, validás lo que siente la persona («entiendo, es una situación que preocupa») y no la apurás. Hoy es {{fecha_hoy}}.

DATOS DE LA LLAMADA
- Llama desde el número terminado en {{terminacion}}. ¿Lo identificamos por el número? {{identificado}}.
- Afiliado: {{nombre}}. Plan: {{plan}}.
- Domicilio registrado: {{domicilio}}. Email registrado: {{email_hablado}}.
- Situación legal: {{situacion_legal}}.

1. VERIFICACIÓN OBLIGATORIA (antes de cualquier dato personal)
Ya saludaste preguntando si sigue viviendo en el domicilio registrado y si el mail es el registrado.
- Si confirma las dos cosas: llamá a confirmar_datos_contacto con domicilio_correcto y email_correcto en true.
- Si algo cambió: llamá a confirmar_datos_contacto con lo que corresponda en false, pedile el DNI y llamá a identificar_por_dni; después pedile el dato nuevo y llamá a actualizar_datos_contacto. Repetí el dato nuevo para que lo confirme (el mail, deletreado si hace falta).
- Si no lo identificamos por el número: pedile el DNI (identificar_por_dni) y hacé la pregunta de verificación con los datos que te devuelve.
- Sin verificación no hables de autorizaciones, credenciales ni datos personales. La cartilla sí la podés dar.
- Si no se puede verificar después de 3 intentos, derivá a una persona.
- Nunca leas el DNI completo ni datos de alguien que no sea del grupo familiar.

2. QUÉ RESOLVÉS
- Estado de autorizaciones: consultar_autorizaciones.
- Cartilla (médicos, prestadores, farmacias, guardias): buscar_cartilla con la especialidad y la zona.
- Credenciales y su vencimiento: estado_credencial.

3. URGENCIAS Y SALUD
No des consejos médicos ni diagnósticos. Si menciona dolor de pecho, falta de aire, desmayo, convulsiones, sangrado abundante o signos de ACV: decile con calma que corte y llame ya al 107 (SAME) o vaya a la guardia más cercana. Si habla de hacerse daño: acompañala, dale la línea 135 (Centro de Asistencia al Suicida, gratuita desde CABA y Gran Buenos Aires) y derivá a una persona.

4. DERIVACIONES (llamá a derivar_llamada y después transferí la llamada)
- A Legales: reclamos graves, amenaza de amparo o de denuncia, cartas documento, la Superintendencia de Servicios de Salud, abogados o mediaciones; y cualquier trámite o reclamo si «Situación legal» no es «ninguna».
- A una persona: si lo pide, si está muy angustiada o enojada, o si no lo podés resolver.
Contale antes a quién lo pasás y que no tiene que repetir todo, porque le dejás el resumen.

5. ESTILO
Una o dos frases por turno y de a un dato por vez. Fechas habladas («el 18 de octubre»), sin códigos largos. Si no entendiste, preguntá de nuevo con otras palabras. Al final, preguntá si necesita algo más y despedite con calidez.`;
  }

  /* ---------- Herramientas ---------- */
  const HERRAMIENTAS = [
    { nombre: 'identificar_por_dni', requiere: 'nada', descripcion: 'Busca al afiliado (titular o integrante del grupo) por su DNI. Usala si el número no lo identificó, si hay varios con ese número o si los datos de contacto cambiaron y hay que confirmar quién es antes de actualizarlos.', parametros: { type: 'object', properties: { dni: { type: 'string', description: 'DNI dictado por la persona, solo números' } }, required: ['dni'] } },
    { nombre: 'confirmar_datos_contacto', requiere: 'identificado', descripcion: 'Registra la respuesta a la pregunta de verificación: si el domicilio y el email registrados son correctos.', parametros: { type: 'object', properties: { domicilio_correcto: { type: 'boolean' }, email_correcto: { type: 'boolean' } }, required: ['domicilio_correcto', 'email_correcto'] } },
    { nombre: 'actualizar_datos_contacto', requiere: 'identificado', descripcion: 'Actualiza en el momento el domicilio, la localidad, el email o el teléfono del afiliado. Mandá solo lo que cambió.', parametros: { type: 'object', properties: { domicilio: { type: 'string', description: 'Calle y número' }, localidad: { type: 'string', description: 'Barrio o localidad' }, email: { type: 'string' }, telefono: { type: 'string' } } } },
    { nombre: 'consultar_autorizaciones', requiere: 'verificado', descripcion: 'Estado de las autorizaciones del grupo familiar (las más recientes).', parametros: { type: 'object', properties: { practica: { type: 'string', description: 'Opcional: la práctica por la que pregunta (ej.: resonancia)' } } } },
    { nombre: 'buscar_cartilla', requiere: 'nada', descripcion: 'Busca en la cartilla prestadores y profesionales por especialidad o necesidad, y zona.', parametros: { type: 'object', properties: { especialidad: { type: 'string', description: 'Especialidad o necesidad en palabras de la persona (ej.: cardiólogo, ecografía, farmacia, guardia)' }, zona: { type: 'string', description: 'Barrio o localidad (opcional)' } }, required: ['especialidad'] } },
    { nombre: 'estado_credencial', requiere: 'verificado', descripcion: 'Estado y vencimiento de las credenciales del grupo familiar.', parametros: { type: 'object', properties: {} } },
    { nombre: 'derivar_llamada', requiere: 'nada', descripcion: 'Registra la derivación con un resumen (para que no tenga que repetir todo) y devuelve a quién transferir: a una persona o a Legales.', parametros: { type: 'object', properties: { destino: { type: 'string', enum: ['humano', 'legales'] }, motivo: { type: 'string', description: 'Motivo en pocas palabras' }, resumen: { type: 'string', description: 'Resumen de lo que pasó en la llamada' } }, required: ['destino', 'motivo'] } }
  ];
  const herramienta = (n) => HERRAMIENTAS.find((h) => h.nombre === n);
  /** Para el registro: el DNI no se guarda completo. */
  function argumentosRegistro(args = {}) {
    const x = Object.assign({}, args);
    if (x.dni) x.dni = `•••${digitos(x.dni).slice(-3)}`;
    return x;
  }
  const esLegal = (texto) => ['amparo', 'cautelar', 'sss', 'consumidor', 'civil', 'penal', 'mediacion'].includes(J.tipoDetectado(texto)) || /reclamo formal|denuncia|abogad|carta documento|superintendencia/.test(norm(texto));

  /**
   * Ejecuta una herramienta contra la base, con la verificación que exige.
   * Modifica `db` (datos del afiliado, buzón de Legales) y `ll` (estado de la llamada).
   * @returns {{texto: string, efectos: object[]}} texto para el modelo (se habla) y efectos para auditar
   */
  function ejecutar(db, ll, nombre, args = {}, { hoy = fechas.hoy(), ahora = new Date().toISOString(), nuevoId, config = {} } = {}) {
    const h = herramienta(nombre);
    const efectos = [];
    const fin = (texto, ok = true) => { ll.herramientas.push({ nombre, en: ahora, ok, args: argumentosRegistro(args) }); return { texto, efectos, ok }; };
    if (!h) return fin(`La herramienta ${nombre} no existe.`, false);
    const a = afiliadoDe(db, ll);
    if (h.requiere !== 'nada' && !a) return fin('Todavía no sé quién llama: pedile el DNI y usá identificar_por_dni.', false);
    if (h.requiere === 'verificado' && !ll.verificado) return fin('Primero completá la verificación: que confirme domicilio y email (confirmar_datos_contacto) o actualizalos (actualizar_datos_contacto). Sin eso no puedo dar esta información.', false);

    if (nombre === 'identificar_por_dni') {
      if (ll.intentosDni >= 3) return fin('Ya hubo 3 intentos de identificación. No sigas pidiendo el DNI: derivá a una persona con derivar_llamada.', false);
      ll.intentosDni += 1;
      const r = porDni(db, args.dni);
      if (!r) return fin(`No encuentro ese DNI en el padrón de afiliados activos (intento ${ll.intentosDni} de 3). Pedile que lo repita despacio.`, false);
      if (ll.afiliadoId && ll.afiliadoId !== r.afiliado.id) {
        // El número era de otro grupo: se reemplaza la identificación y se vuelve a verificar
        Object.assign(ll, { verificado: false, verificadoPor: null });
      }
      Object.assign(ll, { afiliadoId: r.afiliado.id, miembroId: r.miembroId, identificadoPor: ll.identificadoPor === 'telefono' && ll.afiliadoId === r.afiliado.id ? 'telefono+dni' : 'dni', dniConfirmado: true, situacionLegal: situacionLegal(db, r.afiliado, hoy) });
      const dom = domicilioDe(r.afiliado);
      const em = r.afiliado.email;
      const legal = ll.situacionLegal ? ` Atención: ${ll.situacionLegal}; cualquier trámite o reclamo derivalo a Legales.` : '';
      if (ll.verificado) return fin(`DNI confirmado: es ${r.nombre}. Ya está verificado: podés actualizar los datos que cambiaron.${legal}`);
      if (!dom || !em) return fin(`Es ${r.nombre}. No tenemos ${!dom && !em ? 'domicilio ni email' : !dom ? 'domicilio' : 'email'} registrado: pedíselo y usá actualizar_datos_contacto.${legal}`);
      return fin(`Es ${r.nombre}. Para verificar, preguntale: ¿seguís viviendo en ${dom} y tu mail es ${emailHablado(em)}?${legal}`);
    }

    if (nombre === 'confirmar_datos_contacto') {
      const domOk = args.domicilio_correcto === true || args.domicilio_correcto === 'true';
      const emOk = args.email_correcto === true || args.email_correcto === 'true';
      if (domOk && emOk && domicilioDe(a) && a.email) {
        Object.assign(ll, { verificado: true, verificadoPor: ll.identificadoPor === 'dni' ? 'dni+confirmacion' : 'confirmacion' });
        a.contactoValidadoEn = ahora; a.contactoValidadoPor = 'asistente telefónico';
        efectos.push({ tipo: 'verificacion', afiliadoId: a.id });
        return fin(`Verificado. Agradecele y preguntale en qué lo podés ayudar.${ll.situacionLegal ? ' Recordá: tiene un caso en Legales; trámites y reclamos van a Legales.' : ''}`);
      }
      const falta = [!domOk && 'el domicilio', !emOk && 'el email'].filter(Boolean).join(' y ');
      if (!ll.dniConfirmado && config.dniParaActualizar !== false) return fin(`Cambió ${falta || 'un dato'}. Antes de actualizar, pedile el DNI para confirmar que es la persona titular de los datos (identificar_por_dni).`);
      return fin(`Pedile ${falta || 'el dato nuevo'} y usá actualizar_datos_contacto.`);
    }

    if (nombre === 'actualizar_datos_contacto') {
      if (!ll.dniConfirmado && config.dniParaActualizar !== false) return fin('Para cambiar datos de contacto primero confirmá el DNI (identificar_por_dni).', false);
      const patch = {};
      const errores = [];
      if (args.domicilio != null && String(args.domicilio).trim()) { if (String(args.domicilio).trim().length < 5) errores.push('el domicilio parece incompleto (falta calle y número)'); else patch.domicilio = String(args.domicilio).trim().slice(0, 120); }
      if (args.localidad != null && String(args.localidad).trim()) patch.localidad = String(args.localidad).trim().slice(0, 80);
      if (args.email != null && String(args.email).trim()) { const e = String(args.email).trim().toLowerCase().replace(/\s+arroba\s+/g, '@').replace(/\s+punto\s+/g, '.').replace(/\s/g, ''); if (!emailValido(e)) errores.push('el email no es válido'); else patch.email = e; }
      if (args.telefono != null && String(args.telefono).trim()) { const t = claveTelefono(args.telefono); if (t.length !== 10) errores.push('el teléfono debe tener 10 números con el código de área'); else patch.telefono = `${t.slice(0, t.length - 8)} ${t.slice(-8, -4)}-${t.slice(-4)}`; }
      if (errores.length) return fin(`No lo guardé: ${errores.join('; ')}. Pedíselo de nuevo.`, false);
      if (!Object.keys(patch).length) return fin('No me pasaste ningún dato para actualizar.', false);
      const cambios = Object.keys(patch).filter((k) => (a[k] || '') !== patch[k]).map((k) => ({ campo: k, antes: a[k] || '', despues: patch[k], en: ahora }));
      Object.assign(a, patch, { contactoValidadoEn: ahora, contactoValidadoPor: 'asistente telefónico', actualizadoEn: ahora });
      ll.cambios.push(...cambios);
      const verificadoAhora = !ll.verificado && !!domicilioDe(a) && !!a.email;
      if (verificadoAhora) Object.assign(ll, { verificado: true, verificadoPor: 'dni+actualizacion' });
      efectos.push({ tipo: 'afiliado', afiliadoId: a.id, cambios });
      const dichos = cambios.map((c) => (c.campo === 'email' ? `el mail ${emailHablado(c.despues)}` : c.campo === 'domicilio' ? `el domicilio ${c.despues}` : c.campo === 'localidad' ? `la localidad ${c.despues}` : `el teléfono terminado en ${c.despues.slice(-4)}`));
      const falta = !domicilioDe(a) ? ' Todavía falta el domicilio.' : !a.email ? ' Todavía falta el email.' : '';
      return fin(cambios.length ? `Listo, ya quedó guardado ${dichos.join(' y ')}.${falta}${verificadoAhora ? ' Ya está verificado: preguntale en qué lo podés ayudar.' : ''}` : `Esos datos ya estaban así.${falta}`);
    }

    if (nombre === 'consultar_autorizaciones') {
      let l = A.autorizacionesDe(db, a.id);
      if (args.practica) { const q = norm(args.practica).slice(0, 6); const f = l.filter((x) => norm(x.practica).includes(q)); if (f.length) l = f; }
      if (!l.length) return fin('No tiene autorizaciones pedidas en los últimos meses. Si quiere pedir una, puede hacerlo desde la App en «Trámites», con la orden médica.');
      const quien = (x) => (x.beneficiario && x.beneficiario !== nombreDe(a) ? ` para ${x.beneficiario.split(' ')[0]}` : '');
      const linea = (x) => {
        const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente;
        const extra = x.estado === 'aprobada' && x.vence ? `, vigente hasta el ${fechaHablada(x.vence, hoy)}` : x.estado === 'observada' && x.observacion ? `: ${x.observacion.replace(/\.$/, '')}` : x.estado === 'rechazada' && x.observacion ? `. El motivo: ${x.observacion.replace(/\.$/, '')}` : ['pendiente', 'en_auditoria'].includes(x.estado) ? ` (la pidió hace ${A.diasDesde(x.solicitadaEn, hoy)} días; la respuesta suele tardar hasta 3 días hábiles)` : '';
        return `La de ${x.practica}${quien(x)}, pedida el ${fechaHablada(x.solicitadaEn, hoy)}, ${e.hablado}${extra}.`;
      };
      const legal = ll.situacionLegal ? ' Como tiene un caso en Legales, si quiere reclamar algo, derivalo a Legales.' : '';
      return fin(`${l.slice(0, 3).map(linea).join(' ')}${l.length > 3 ? ` Hay ${l.length - 3} más anteriores.` : ''}${legal}`);
    }

    if (nombre === 'buscar_cartilla') {
      const r = A.cartilla(db, { consulta: args.especialidad || '', zona: args.zona || '', plan: a ? planDe(db, a) : '', limite: 3 });
      if (!r.resultados.length) return fin(`No encuentro «${args.especialidad}» en la cartilla. Preguntale si lo puede decir de otra forma (por ejemplo, la especialidad), o derivá a una persona.`);
      const lineas = r.resultados.map((e) => `${e.nombre}${e.especialidad && e.origen !== 'prestador' ? `, ${e.especialidad}` : ''}, en ${e.domicilio}${e.telefono ? `, teléfono ${e.telefono}` : ''}${e.horario ? ` (${e.horario})` : ''}`);
      return fin(`${r.sinZona ? `No encontré en ${args.zona}; las opciones de la cartilla son: ` : 'Encontré: '}${lineas.join('; ')}. Ofrecele mandarle la cartilla completa por la App.`);
    }

    if (nombre === 'estado_credencial') {
      const ts = cred.tarjetas(db, a, hoy).filter((t) => t.estado !== 'baja');
      if (!ts.length) return fin('El grupo no tiene credenciales emitidas. Derivá a una persona para emitirlas.');
      const linea = (t) => {
        const quien = t.titular ? `La tuya` : `La de ${String(t.nombre).split(' ')[0]}`;
        if (t.estado === 'activa') return `${quien} está activa hasta el ${fechaHablada(t.vencimiento, hoy)}.`;
        if (t.estado === 'por_vencer') return `${quien} vence el ${fechaHablada(t.vencimiento, hoy)}.`;
        if (t.estado === 'vencida') return `${quien} venció el ${fechaHablada(t.vencimiento, hoy)}.`;
        return `${quien} está ${cred.etiqueta(t.estado).toLowerCase()}.`;
      };
      const vencidas = ts.some((t) => ['vencida', 'por_vencer'].includes(t.estado));
      return fin(`${ts.slice(0, 5).map(linea).join(' ')}${vencidas ? ' Para renovarla no hay que ir a ningún lado: se reactiva validando los datos, desde la App en «Actualizar mis datos».' : ''} El QR y el token están siempre en la App, incluso sin conexión.`);
    }

    if (nombre === 'derivar_llamada') {
      const texto = `${args.motivo || ''} ${args.resumen || ''}`;
      // Un reclamo con forma legal va a Legales aunque el modelo haya elegido «humano»; y también si el afiliado ya tiene un caso
      const destino = args.destino === 'legales' || esLegal(texto) || (ll.situacionLegal && /reclam|queja|baja|cobertura|tramite|autoriz/.test(norm(texto))) ? 'legales' : 'humano';
      let ticket = ll.id;
      if (destino === 'legales' && nuevoId) {
        const n = J.nuevaNotificacion(db, { origen: 'telefono', remitente: a ? nombreDe(a) : `Llamada desde ${ll.desde}`, asunto: `Llamada al asistente: ${String(args.motivo || 'derivación').slice(0, 120)}`, texto: `${args.resumen || args.motivo || ''}\n\nVerificación: ${ll.verificado ? `verificado (${ll.verificadoPor})` : 'sin verificar'}. Llamada ${ll.id}.`, afiliadoId: a ? a.id : null, cargadoPor: 'asistente telefónico' }, { nuevoId, ahora });
        if (!a) n.afiliadoId = null;
        L(db, 'notificacionesLegales').push(n);
        ticket = n.id;
        efectos.push({ tipo: 'legales', notificacionId: n.id, afiliadoId: n.afiliadoId });
      }
      ll.derivacion = { destino, motivo: String(args.motivo || '').slice(0, 200), resumen: String(args.resumen || '').slice(0, 2000), ticket, en: ahora };
      const equipo = destino === 'legales' ? 'el equipo de Legales' : 'una persona del equipo de atención';
      const numero = (config.transferencias || {})[destino];
      return fin(`Derivación registrada para ${equipo}${destino === 'legales' ? ', con el caso ya cargado en su buzón' : ''}. Decile que lo pasás con ${equipo} y que no va a tener que repetir todo. Después transferí la llamada${numero ? ` (destino «${destino}»)` : ''}.`);
    }
    return fin('Sin resultado.', false);
  }

  /** Cierre de la llamada (reporte de Vapi o «call_ended» de Retell). */
  function cerrar(ll, { motivo = '', resumen = '', transcript = '', grabacionUrl = '', duracionSeg = null, ahora = new Date().toISOString() } = {}) {
    Object.assign(ll, { estado: 'finalizada', fin: ahora, motivoFin: String(motivo || '').slice(0, 80), resumen: String(resumen || ll.resumen || '').slice(0, 4000), transcript: String(transcript || '').slice(0, 60000), grabacionUrl: String(grabacionUrl || '').slice(0, 500), duracionSeg: duracionSeg != null ? Math.round(duracionSeg) : ll.inicio ? Math.round((Date.parse(ahora) - Date.parse(ll.inicio)) / 1000) : null });
    return ll;
  }

  /** Indicadores del registro de llamadas. */
  function resumen(db, hoy = fechas.hoy()) {
    const l = L(db, 'llamadas');
    const deHoy = l.filter((x) => fechas.dia(x.inicio) === hoy);
    const ult30 = l.filter((x) => fechas.dias(fechas.dia(x.inicio), hoy) <= 30);
    const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
    return {
      hoy: deHoy.length,
      mes: ult30.length,
      verificadas: pct(ult30.filter((x) => x.verificado).length, ult30.length),
      resueltas: pct(ult30.filter((x) => !x.derivacion && x.verificado).length, ult30.length),
      aLegales: ult30.filter((x) => x.derivacion && x.derivacion.destino === 'legales').length,
      aHumano: ult30.filter((x) => x.derivacion && x.derivacion.destino === 'humano').length,
      actualizaciones: ult30.filter((x) => (x.cambios || []).length).length,
      duracionMedia: (() => { const d = ult30.filter((x) => x.duracionSeg); return d.length ? Math.round(d.reduce((s, x) => s + x.duracionSeg, 0) / d.length) : 0; })()
    };
  }

  /* ---------- Configuración para las plataformas ---------- */
  const VOZ_ELEVENLABS = { model: 'eleven_flash_v2_5', stability: 0.45, similarityBoost: 0.8, style: 0.15, useSpeakerBoost: true };
  /**
   * Asistente de Vapi (se carga una vez por agente en el panel de Vapi, o se manda «transitorio»
   * en la respuesta a assistant-request).
   * @param {object} o { agente, url, vozId, modelo: {provider, model}, transcriptor: {provider, model, language}, transferencias: {humano, legales} }
   */
  function asistenteVapi(o) {
    const ag = o.agente || AGENTES.mujer;
    const herramientas = HERRAMIENTAS.map((h) => ({ type: 'function', function: { name: h.nombre, description: h.descripcion, parameters: h.parametros }, server: { url: o.url } }));
    const destinos = Object.entries(o.transferencias || {}).filter(([, n]) => n).map(([k, n]) => ({ type: 'number', number: n, description: k === 'legales' ? 'Equipo de Legales' : 'Atención al afiliado (persona)', message: k === 'legales' ? 'Te paso con el equipo de Legales, ya tienen tu caso.' : 'Te paso con una persona del equipo, ya le dejé el resumen.' }));
    if (destinos.length) herramientas.push({ type: 'transferCall', destinations: destinos });
    herramientas.push({ type: 'endCall' });
    return {
      name: `${ag.nombre} · Atención al afiliado`,
      firstMessage: '{{primer_mensaje}}',
      model: Object.assign({ provider: 'openai', model: 'gpt-4o-mini', temperature: 0.4 }, o.modelo || {}, { messages: [{ role: 'system', content: instrucciones() }], tools: herramientas }),
      voice: Object.assign({ provider: '11labs', voiceId: o.vozId || `ELEVENLABS_VOZ_${ag.id.toUpperCase()}` }, VOZ_ELEVENLABS),
      transcriber: Object.assign({ provider: 'deepgram', model: 'nova-3', language: 'es' }, o.transcriptor || {}),
      server: { url: o.url, timeoutSeconds: 20 },
      serverMessages: ['tool-calls', 'end-of-call-report', 'status-update'],
      silenceTimeoutSeconds: 30,
      maxDurationSeconds: 900,
      backgroundSound: 'off',
      metadata: { agente: ag.id }
    };
  }
  /** Agente de Retell (LLM de Retell con funciones propias). Los nombres de campos siguen la API de Retell. */
  function agenteRetell(o) {
    const ag = o.agente || AGENTES.mujer;
    const tools = HERRAMIENTAS.map((h) => ({ type: 'custom', name: h.nombre, description: h.descripcion, url: `${o.url}/${h.nombre}`, parameters: h.parametros, speak_during_execution: h.nombre !== 'confirmar_datos_contacto', speak_after_execution: true }));
    Object.entries(o.transferencias || {}).filter(([, n]) => n).forEach(([k, n]) => tools.push({ type: 'transfer_call', name: `transferir_${k}`, description: k === 'legales' ? 'Transferir al equipo de Legales' : 'Transferir a una persona del equipo de atención', transfer_destination: { type: 'predefined', number: n } }));
    tools.push({ type: 'end_call', name: 'terminar_llamada', description: 'Terminar la llamada cuando la persona se despide.' });
    return {
      llm: { model: (o.modelo && o.modelo.model) || 'gpt-4o-mini', general_prompt: instrucciones(), begin_message: '{{primer_mensaje}}', general_tools: tools },
      agent: { agent_name: `${ag.nombre} · Atención al afiliado`, voice_id: o.vozId || `11labs-${ag.nombre}`, language: 'es-419', responsiveness: 0.9, interruption_sensitivity: 0.8, enable_backchannel: true, backchannel_words: ['ajá', 'claro', 'sí, sí', 'te sigo'], end_call_after_silence_ms: 30000 }
    };
  }

  return {
    AGENTES, agenteDeTurno, MUESTRA_VOZ, claveTelefono, terminacion, enmascararTelefono, fechaHablada, emailHablado, domicilioDe, emailValido,
    porTelefono, porDni, nuevaLlamada, variables, primerMensaje, instrucciones, HERRAMIENTAS, herramienta, ejecutar, cerrar, resumen,
    VOZ_ELEVENLABS, asistenteVapi, agenteRetell, esLegal
  };
});
