/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Legajos del personal (Recursos humanos)
   Padrón y legajo completo de cada persona: foto, datos personales, contacto
   y domicilio, emergencias y salud (contactos, persona de confianza,
   cobertura médica, datos para una emergencia), planilla de ausencias con
   certificados médicos leídos por IA, selección e ingreso (entrevista y
   currículum), contratación, remuneración, recibos de haberes, licencias y
   vacaciones (LCT, art. 150), documentación e historial de novedades.
   Solo Recursos humanos modifica los legajos. Los datos de salud y los
   certificados los ven Recursos humanos y Dirección.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo, rrhh } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const L = modelo.LISTAS;

  const MOTIVOS_EGRESO = ['', 'Renuncia', 'Despido sin causa', 'Despido con causa', 'Mutuo acuerdo', 'Fin de contrato', 'Fin del período de prueba', 'Abandono de trabajo', 'Jubilación', 'Fallecimiento', 'Otro'];
  const SECTORES = ['Dirección', 'Administración', 'Recepción', 'Enfermería', 'Atención al afiliado', 'Comercial', 'Control de prestaciones', 'Sistemas', 'Maestranza'];
  const opcionesConvenio = () => rrhh.convenios(datos.db).map((c) => ({ value: c.id, label: c.nombre })).concat(rrhh.SIN_CONVENIO.map((c) => ({ value: c.id, label: c.nombre })));
  const PROVINCIAS = ['', 'CABA', 'Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán'];
  const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

  const activo = (p, hoy = h.hoy()) => !p.egreso || p.egreso > hoy;
  const enLicencia = (p, hoy = h.hoy()) => (p.licencias || []).find((l) => l.desde <= hoy && (l.hasta || l.desde) >= hoy);
  const esPrestador = (p) => /monotributo|honorarios/i.test(p.modalidad || '');
  const ausenciasDe = (pid) => datos.where('ausencias', (a) => a.personalId === pid).sort((a, b) => String(b.desde).localeCompare(String(a.desde)));
  const ausenteHoy = (p, hoy = h.hoy()) => calc.ausenteEn(datos.all('ausencias'), p.id, hoy);
  const veSalud = () => modelo.veSalud(datos.rol);
  const editaLegajo = () => datos.escribe('personal');
  const nombreCompleto = (p) => `${p.nombre || ''} ${p.apellido || ''}`.trim();
  /** Contactos de emergencia (incluye el contacto único de legajos anteriores). */
  const contactosDe = (p) => (Array.isArray(p.contactos) ? p.contactos : p.emergenciaNombre ? [{ nombre: p.emergenciaNombre, vinculo: p.emergenciaVinculo || '', telefono: p.emergenciaTelefono || '' }] : []);
  const tel = (n) => (n ? `<a class="link tel" href="tel:${esc(String(n).replace(/[^\d+]/g, ''))}">${icon('phone', 'i-sm')} ${esc(n)}</a>` : '');
  const fechaCorta = (iso) => (iso ? `${DIAS_SEMANA[new Date(`${iso}T12:00:00`).getDay()]} ${h.fecha(iso)}` : '');
  const docDe = (id) => (id ? datos.get('documentos', id) : null);
  const esPdf = (d) => /pdf/.test((d && d.tipo) || '');
  const diasTxt = (n) => `${n} ${n === 1 ? 'día' : 'días'}`;

  function proximoLegajo() {
    const n = Math.max(0, ...datos.all('personal').map((p) => Number(String(p.legajo || '').replace(/\D/g, '')) || 0)) + 1;
    return `LP-${String(n).padStart(4, '0')}`;
  }

  /** Foto del legajo (o iniciales). */
  function avatar(p, cls = '') {
    const d = docDe(p.fotoId);
    return `<span class="avatar ${cls}" data-sin-imagen><span class="avatar-ini">${esc(util.initials(nombreCompleto(p)))}</span>${d ? `<img data-archivo="${d.id}" alt="Foto de ${esc(nombreCompleto(p))}">` : ''}</span>`;
  }

  /* ======================================================================
     Formularios del legajo (por secciones)
     Los campos con prefijo «sal__» van a p.salud y los «ent__» a p.entrevista.
     ====================================================================== */
  const SECCIONES = {
    personales: 'Datos personales',
    contacto: 'Contacto y domicilio',
    ingreso: 'Selección e ingreso',
    fechas: 'Fechas de ingreso y egreso',
    contratacion: 'Contratación',
    remuneracion: 'Remuneración y cobro',
    formacion: 'Formación y matrícula',
    salud: 'Cobertura médica y salud',
    notas: 'Observaciones'
  };
  function campos(seccion) {
    switch (seccion) {
      case 'personales': return [
        { name: 'legajo', label: 'N.º de legajo', required: true },
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'apellido', label: 'Apellido', required: true },
        { name: 'dni', label: 'DNI', attrs: 'inputmode="numeric"' },
        { name: 'cuil', label: 'CUIL', attrs: 'data-validate="cuit" inputmode="numeric"', placeholder: '27-12345678-9' },
        { name: 'nacimiento', label: 'Fecha de nacimiento', type: 'date' },
        { name: 'sexo', label: 'Sexo', type: 'select', options: [{ value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'No binario / X' }] },
        { name: 'estadoCivil', label: 'Estado civil', type: 'select', options: ['Soltero/a', 'Casado/a', 'Unión convivencial', 'Divorciado/a', 'Viudo/a'] },
        { name: 'nacionalidad', label: 'Nacionalidad' }
      ];
      case 'contacto': return [
        { name: 'celular', label: 'Celular', type: 'tel', placeholder: '11 2345-6789' },
        { name: 'telefono', label: 'Otro teléfono', type: 'tel' },
        { name: 'email', label: 'Email personal', type: 'email', span: 2 },
        { name: 'domicilio', label: 'Calle y número', span: 2 },
        { name: 'pisoDepto', label: 'Piso / departamento' },
        { name: 'entreCalles', label: 'Entre calles', placeholder: 'Ayuda a encontrar la casa en una emergencia' },
        { name: 'localidad', label: 'Localidad / barrio' },
        { name: 'partido', label: 'Partido / departamento' },
        { name: 'provincia', label: 'Provincia', type: 'select', options: PROVINCIAS },
        { name: 'cp', label: 'Código postal' }
      ];
      case 'ingreso': return [
        { name: 'ent__fecha', label: 'Fecha de la entrevista', type: 'date' },
        { name: 'ent__entrevistador', label: 'Quién lo/la entrevistó' },
        { name: 'ent__fuente', label: 'Cómo llegó', type: 'select', options: L.fuentesIngreso },
        { name: 'ent__referido', label: 'Referido por' },
        { name: 'ent__notas', label: 'Notas de la entrevista', type: 'textarea', span: 2, hint: 'El currículum que trajo se adjunta en esta misma sección del legajo.' }
      ];
      case 'fechas': return [
        { name: 'ingreso', label: 'Fecha de ingreso', type: 'date', required: true },
        { name: 'egreso', label: 'Fecha de egreso (día de la partida)', type: 'date', hint: 'Solo si dejó de trabajar en la empresa.' },
        { name: 'motivoEgreso', label: 'Motivo del egreso', type: 'select', options: MOTIVOS_EGRESO }
      ];
      case 'contratacion': {
        const sectores = Array.from(new Set(datos.all('personal').map((x) => x.sector).filter(Boolean).concat(SECTORES))).sort((a, b) => a.localeCompare(b, 'es'));
        return [
          { name: 'puesto', label: 'Puesto', required: true },
          { name: 'sector', label: 'Sector', attrs: 'list="dl-sectores" autocomplete="off"', hint: `Las vacaciones no se superponen dentro del mismo sector.<datalist id="dl-sectores">${sectores.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` },
          { name: 'area', label: 'Unidad de negocio', type: 'select', options: h.op.unidades() },
          { name: 'modalidad', label: 'Modalidad de contratación', type: 'select', options: L.modalidades },
          { name: 'convenio', label: 'Convenio colectivo', type: 'select', options: opcionesConvenio() },
          { name: 'categoria', label: 'Categoría', attrs: 'list="dl-categorias" autocomplete="off"', hint: '<datalist id="dl-categorias"></datalist>' },
          { name: 'cargaHoraria', label: 'Carga horaria semanal (h)', type: 'number', min: 1, max: 60 }
        ];
      }
      case 'remuneracion': return [
        { name: 'basico', label: 'Remuneración bruta mensual ($)', type: 'number', step: '0.01', min: 0, hint: 'Para prestadores: honorario mensual.' },
        { name: 'noRemunerativo', label: 'Sumas no remunerativas ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'obraSocial', label: 'Obra social (aportes)' },
        { name: 'banco', label: 'Banco de acreditación' },
        { name: 'cbu', label: 'CBU / CVU', maxlength: 22 }
      ];
      case 'formacion': return [
        { name: 'nivelEstudios', label: 'Nivel de estudios', type: 'select', options: L.nivelesEstudio },
        { name: 'idiomas', label: 'Idiomas' },
        { name: 'titulo', label: 'Título / formación', span: 2 },
        { name: 'matricula', label: 'Matrícula profesional', placeholder: 'MN 12.345 / MP 3.456' },
        { name: 'matriculaVence', label: 'Vencimiento de la matrícula', type: 'date' },
        { name: 'talle', label: 'Talle de uniforme' }
      ];
      case 'salud': return [
        { type: 'section', label: 'Cobertura médica' },
        { name: 'sal__cobertura', label: 'Obra social o prepaga' },
        { name: 'sal__plan', label: 'Plan' },
        { name: 'sal__afiliado', label: 'N.º de afiliado' },
        { name: 'sal__emergencias', label: 'Servicio de emergencias de su cobertura' },
        { name: 'sal__emergenciasTel', label: 'Teléfono de emergencias', type: 'tel' },
        { type: 'section', label: 'Para atenderla bien en una emergencia' },
        { name: 'sal__grupo', label: 'Grupo y factor sanguíneo', type: 'select', options: L.gruposSanguineos },
        { name: 'sal__alergias', label: 'Alergias', placeholder: 'Medicamentos, alimentos, látex…' },
        { name: 'sal__condiciones', label: 'Condiciones a tener en cuenta', type: 'textarea', span: 2, hint: 'Por ejemplo: diabetes, asma, epilepsia, marcapasos. Solo lo necesario para una emergencia.' },
        { name: 'sal__medicacion', label: 'Medicación habitual', span: 2 },
        { name: 'sal__medico', label: 'Médico de cabecera' },
        { name: 'sal__medicoTel', label: 'Teléfono del médico', type: 'tel' },
        { type: 'section', label: 'Controles' },
        { name: 'sal__apto', label: 'Examen preocupacional (fecha)', type: 'date' },
        { name: 'sal__vacunas', label: 'Vacunas', placeholder: 'Hepatitis B, doble adultos, antigripal…' }
      ];
      case 'notas': return [{ name: 'notas', label: 'Observaciones', type: 'textarea', span: 2 }];
      default: return [];
    }
  }
  const aplanar = (p) => {
    const v = Object.assign({}, p);
    const c = rrhh.convenioDe(datos.db, p);
    v.convenio = c ? c.id : '';
    Object.entries(p.salud || {}).forEach(([k, x]) => (v[`sal__${k}`] = x));
    Object.entries(p.entrevista || {}).forEach(([k, x]) => (v[`ent__${k}`] = x));
    return v;
  };
  function armar(val, p) {
    const rec = {};
    const salud = Object.assign({}, (p && p.salud) || {});
    const entrevista = Object.assign({}, (p && p.entrevista) || {});
    let tocaSalud = false, tocaEnt = false;
    Object.entries(val).forEach(([k, x]) => {
      if (k.startsWith('sal__')) { salud[k.slice(5)] = x; tocaSalud = true; } else if (k.startsWith('ent__')) { entrevista[k.slice(5)] = x; tocaEnt = true; } else if (!k.startsWith('em__')) rec[k] = x;
    });
    if (tocaSalud) rec.salud = salud;
    if (tocaEnt) rec.entrevista = entrevista;
    if ('cuil' in rec) rec.cuil = String(rec.cuil || '').replace(/\D/g, '');
    if ('basico' in rec) rec.basico = util.round2(rec.basico || 0);
    if ('noRemunerativo' in rec) rec.noRemunerativo = util.round2(rec.noRemunerativo || 0);
    return rec;
  }

  /** Alta o edición del legajo. Con «seccion», solo esa parte. */
  SALUD.forms.legajo = function (id, seccion) {
    if (!editaLegajo()) return ui.toast('Solo Recursos humanos puede modificar los legajos.', 'warn');
    const p = id ? datos.get('personal', id) : null;
    const v = Object.assign({ legajo: proximoLegajo(), nacionalidad: 'Argentina', estadoCivil: 'Soltero/a', sexo: 'F', area: 'general', modalidad: L.modalidades[0], convenio: 'sanidad-108-75', cargaHoraria: 40, ingreso: h.hoy(), provincia: 'CABA' }, p ? aplanar(p) : {});
    const orden = seccion ? [seccion] : ['personales', 'contacto', 'fechas', 'contratacion', 'remuneracion', 'formacion', 'ingreso', 'salud', 'notas'];
    const lista = [];
    orden.forEach((s) => {
      if (!seccion) lista.push({ type: 'section', label: SECCIONES[s] });
      lista.push(...campos(s));
      if (!p && s === 'contacto') lista.push({ type: 'section', label: 'Contacto de emergencia' }, { name: 'em__nombre', label: 'Nombre y apellido' }, { name: 'em__vinculo', label: 'Vínculo', type: 'select', options: L.vinculosContacto }, { name: 'em__telefono', label: 'Teléfono', type: 'tel' });
    });
    ui.modal({
      title: p ? (seccion ? `${SECCIONES[seccion]} · ${p.apellido}, ${p.nombre}` : `Editar legajo ${p.legajo}`) : 'Nuevo legajo',
      sub: seccion === 'salud' ? 'Datos sensibles: solo los ven Recursos humanos y Dirección.' : p ? '' : 'Después podés sumar la foto, más contactos de emergencia, el currículum y la documentación.',
      size: 'wide',
      body: ui.form(lista, v),
      onMount(d, form) {
        // Categorías del convenio elegido
        const sel = form.querySelector('[name=convenio]');
        const dl = form.querySelector('#dl-categorias');
        if (!sel || !dl) return;
        const llenar = () => { const c = rrhh.convenios(datos.db).find((x) => x.id === sel.value); dl.innerHTML = ((c && c.categorias) || []).map((x) => `<option value="${esc(x.nombre)}">`).join(''); };
        sel.addEventListener('change', llenar);
        llenar();
      },
      onSubmit(val) {
        const todos = datos.all('personal');
        if (val.egreso && val.ingreso && val.egreso < val.ingreso) { ui.toast('La fecha de egreso es anterior al ingreso.', 'warn'); return false; }
        if ('legajo' in val && todos.some((x) => x.id !== (p && p.id) && x.legajo === val.legajo)) { ui.toast('Ese número de legajo ya existe.', 'warn'); return false; }
        if (val.dni && todos.some((x) => x.id !== (p && p.id) && x.dni && x.dni.replace(/\D/g, '') === val.dni.replace(/\D/g, ''))) { ui.toast('Ya hay un legajo con ese DNI.', 'warn'); return false; }
        const rec = armar(val, p);
        if (p) {
          const novedades = (p.novedades || []).slice();
          if ('basico' in rec && Number(p.basico) !== rec.basico && rec.basico) novedades.push({ fecha: h.hoy(), tipo: 'Aumento', detalle: `Remuneración de ${h.$(p.basico)} a ${h.$(rec.basico)}` });
          if ('puesto' in rec && p.puesto !== rec.puesto) novedades.push({ fecha: h.hoy(), tipo: 'Cambio de puesto', detalle: `${p.puesto || '—'} → ${rec.puesto}` });
          if ('egreso' in rec && !p.egreso && rec.egreso) novedades.push({ fecha: rec.egreso, tipo: 'Baja', detalle: rec.motivoEgreso || '' });
          datos.update('personal', p.id, Object.assign(rec, { novedades }));
          ui.toast('Legajo actualizado.');
        } else {
          const contactos = val.em__nombre ? [{ nombre: val.em__nombre, vinculo: val.em__vinculo || '', telefono: val.em__telefono || '', confianza: true }] : [];
          const n = datos.insert('personal', Object.assign(rec, { contactos, familia: [], licencias: [], novedades: [{ fecha: rec.ingreso, tipo: 'Alta', detalle: `Ingreso como ${rec.puesto}` }] }), 'per');
          ui.toast('Legajo creado. Sumale la foto y el currículum.');
          root.location.hash = `#personal-${n.id}`;
        }
        return undefined;
      }
    });
    return undefined;
  };

  /* ---------- Sub-registros del legajo (listas) ---------- */
  function editarLista(pid, campo, idx, lista0, campos0, titulo, valores = {}) {
    const p = datos.get('personal', pid);
    const lista = lista0.slice();
    const actual = idx != null ? lista[idx] : null;
    ui.modal({
      title: actual ? `Editar ${titulo}` : `Agregar ${titulo}`,
      body: ui.form(campos0, Object.assign({}, valores, actual || {})),
      onSubmit(val) {
        if (campo === 'licencias') {
          if (val.hasta && val.hasta < val.desde) { ui.toast('La fecha de fin es anterior al inicio.', 'warn'); return false; }
          val.dias = val.dias || (calc.fechas.dias(val.desde, val.hasta || val.desde) + 1);
        }
        if (actual) lista[idx] = val; else lista.push(val);
        if (campo !== 'contactos') lista.sort((a, b) => String(a.desde || a.fecha || a.nacimiento || '').localeCompare(String(b.desde || b.fecha || b.nacimiento || '')));
        const patch = { [campo]: lista };
        if (campo === 'contactos') Object.assign(patch, { emergenciaNombre: '', emergenciaVinculo: '', emergenciaTelefono: '' });
        datos.update('personal', p.id, patch);
        ui.toast('Legajo actualizado.');
        return undefined;
      }
    });
  }
  const CAMPOS = {
    familia: [{ name: 'nombre', label: 'Nombre y apellido', required: true }, { name: 'vinculo', label: 'Vínculo', type: 'select', options: L.vinculos }, { name: 'dni', label: 'DNI' }, { name: 'nacimiento', label: 'Nacimiento', type: 'date' }, { name: 'aCargo', label: 'A cargo (asignaciones / deducciones)', type: 'switch' }],
    contactos: [
      { name: 'nombre', label: 'Nombre y apellido', required: true },
      { name: 'vinculo', label: 'Vínculo', type: 'select', options: L.vinculosContacto },
      { name: 'telefono', label: 'Teléfono', type: 'tel', required: true },
      { name: 'telefonoAlt', label: 'Otro teléfono', type: 'tel' },
      { name: 'confianza', label: 'Persona de confianza: se le puede avisar y dar información', type: 'switch', span: 2 },
      { name: 'convive', label: 'Vive con la persona', type: 'switch', span: 2 },
      { name: 'notas', label: 'Notas', span: 2, placeholder: 'Horarios para llamar, dirección, otra información útil' }
    ],
    licencias: [{ name: 'tipo', label: 'Tipo', type: 'select', options: L.tiposLicencia.filter((t) => t !== 'Vacaciones') }, { name: 'desde', label: 'Desde', type: 'date', required: true }, { name: 'hasta', label: 'Hasta', type: 'date' }, { name: 'dias', label: 'Días (se calcula solo)', type: 'number', min: 0 }, { name: 'nota', label: 'Observaciones', span: 2 }],
    novedades: [{ name: 'fecha', label: 'Fecha', type: 'date', required: true }, { name: 'tipo', label: 'Tipo', type: 'select', options: L.tiposNovedad }, { name: 'detalle', label: 'Detalle', type: 'textarea', span: 2, required: true }]
  };
  const listaDe = (p, campo) => (campo === 'contactos' ? contactosDe(p) : p[campo] || []);

  /* ---------- Egreso (día de la partida) ---------- */
  function registrarEgreso(pid) {
    const p = datos.get('personal', pid);
    ui.modal({
      title: `Registrar egreso · ${p.apellido}, ${p.nombre}`,
      sub: 'El legajo queda en el padrón de bajas con toda su historia.',
      body: ui.form([
        { name: 'egreso', label: 'Día de la partida (último día trabajado)', type: 'date', required: true },
        { name: 'motivoEgreso', label: 'Motivo', type: 'select', options: MOTIVOS_EGRESO.filter(Boolean), required: true },
        { name: 'preaviso', label: 'Preaviso', type: 'select', options: ['', 'Otorgado (trabajó el preaviso)', 'No otorgado (se paga la indemnización sustitutiva)', 'No corresponde'] },
        { name: 'notasEgreso', label: 'Observaciones', type: 'textarea', span: 2, placeholder: 'Por ejemplo: renuncia por telegrama del 10/11, entrega de uniforme y llaves, certificado de trabajo (art. 80 LCT)…' }
      ], { egreso: h.hoy(), motivoEgreso: 'Renuncia' }),
      onSubmit(val) {
        if (val.egreso < p.ingreso) { ui.toast('La fecha de egreso es anterior al ingreso.', 'warn'); return false; }
        datos.update('personal', pid, Object.assign({}, val, { novedades: (p.novedades || []).concat({ fecha: val.egreso, tipo: 'Baja', detalle: val.motivoEgreso }) }));
        ui.toast('Egreso registrado. Recordá la liquidación final, el certificado de trabajo (art. 80 LCT) y la baja en ARCA.');
        return undefined;
      }
    });
  }

  /* ---------- Foto del legajo ---------- */
  async function cambiarFoto(pid) {
    const f = await h.elegirArchivo('image/*');
    if (!f) return;
    if (!/^image\//.test(f.type)) return ui.toast('Elegí una imagen (JPG o PNG).', 'warn');
    const p = datos.get('personal', pid);
    try {
      const chica = await h.redimensionarImagen(f, { max: 520, cuadrado: true, calidad: 0.88 });
      const archivo = new File([chica], `foto-${p.legajo || 'legajo'}.jpg`, { type: chica.type || 'image/jpeg' });
      const doc = await datos.subirArchivo(archivo, { entidad: 'personal', entidadId: pid, categoria: 'Foto del legajo' });
      const vieja = docDe(p.fotoId);
      datos.update('personal', pid, { fotoId: doc.id });
      if (vieja) datos.eliminarArchivo(vieja).catch(() => {});
      ui.toast('Foto actualizada.');
    } catch (e) { ui.toast(e.message, 'warn'); }
  }
  async function quitarFoto(pid) {
    const p = datos.get('personal', pid);
    const d = docDe(p.fotoId);
    if (!(await ui.confirm({ title: 'Quitar la foto', message: 'El legajo va a mostrar las iniciales.', confirmLabel: 'Quitar', danger: true }))) return;
    datos.update('personal', pid, { fotoId: null });
    if (d) datos.eliminarArchivo(d).catch(() => {});
  }

  /* ======================================================================
     Ausencias y certificados médicos
     ====================================================================== */
  let leyendo = 0; // certificados que se están leyendo

  async function leerCertificado(file, doc, pid) {
    if (datos.modo === 'servidor') {
      if (!datos.ia || !datos.ia.disponible) return { error: (datos.ia && datos.ia.motivo) || 'El asistente de IA no está activo.' };
      try { return { datos: (await datos.api('/api/ia/certificado', { json: { documentoId: doc.id, personalId: pid } })).datos }; } catch (e) { return { error: e.message }; }
    }
    if (datos.claude && datos.ia && datos.ia.imagenes && /^image\//.test(file.type)) {
      const H = SALUD.herramientas;
      const props = H.ESQUEMA_CERTIFICADO.properties;
      const forma = Object.keys(props).map((k) => `- ${k}: ${props[k].type}${props[k].enum ? ` (uno de: ${props[k].enum.join(' | ')})` : ''}${props[k].description ? ` · ${props[k].description}` : ''}`).join('\n');
      try {
        const x = await datos.claude.sample.json(`${H.instruccionesCertificado(h.hoy())}\n\nLa imagen adjunta es el certificado. Respondé solo con un objeto JSON con exactamente estas claves:\n${forma}`, { images: [file] });
        if (!x || typeof x !== 'object') return { error: 'No se pudieron interpretar los datos del certificado.' };
        const p = datos.get('personal', pid);
        const partes = (t) => util.normalize(t).split(/[^a-zñ]+/).filter((s) => s.length > 2);
        const cert = partes(x.paciente_nombre);
        x.coincide_paciente = cert.length ? partes(p.apellido).some((a) => cert.includes(a)) : null;
        return { datos: x };
      } catch (e) { return { error: 'No se pudo leer el certificado con Claude.' }; }
    }
    return { error: 'La lectura automática de certificados necesita el asistente de IA (en tu servidor, con la clave de la API de Claude).' };
  }

  /** Crea (o completa) la ausencia con lo que se leyó del certificado. */
  function registrarCertificado(p, doc, x, ausId) {
    const hoy = h.hoy();
    const valida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
    const desde = valida(x.desde) ? x.desde : valida(x.fecha_emision) ? x.fecha_emision : hoy;
    let hasta = valida(x.hasta) && x.hasta >= desde ? x.hasta : '';
    if (!hasta) hasta = x.dias > 1 ? calc.fechas.sumarDias(desde, Math.min(365, x.dias) - 1) : desde;
    const dias = calc.fechas.dias(desde, hasta) + 1;
    const obs = [x.observaciones];
    if (x.coincide_paciente === false) obs.push(`El certificado está a nombre de «${x.paciente_nombre}».`);
    if (!valida(x.desde)) obs.push('No se leyó la fecha de inicio: revisala.');
    const datosCert = {
      desde, hasta, dias, tipo: x.tipo || 'Enfermedad', justificada: true, certificadoId: doc.id,
      medico: x.medico || '', matricula: x.matricula || '', institucion: x.institucion || '', fechaCertificado: valida(x.fecha_emision) ? x.fecha_emision : '',
      diagnostico: x.diagnostico || '', origen: 'ia', revisar: x.confianza !== 'alta' || x.coincide_paciente === false || !valida(x.desde),
      observaciones: obs.filter(Boolean).join(' ')
    };
    const propias = ausenciasDe(p.id);
    const destino = ausId ? propias.find((a) => a.id === ausId) : propias.find((a) => !a.certificadoId && a.desde <= hasta && (a.hasta || a.desde) >= desde);
    if (destino) {
      datos.update('ausencias', destino.id, Object.assign(datosCert, ausId ? {} : { tipo: destino.tipo !== 'Sin aviso' ? destino.tipo : datosCert.tipo }));
      return { aus: datos.get('ausencias', destino.id), vinculada: true };
    }
    return { aus: datos.insert('ausencias', Object.assign({ personalId: p.id }, datosCert), 'aus'), vinculada: false };
  }

  /** Sube uno o varios certificados: se leen con IA y quedan en la planilla. */
  async function procesarCertificados(pid, archivos, st, ausId = null) {
    const validos = archivos.filter((f) => /^image\//.test(f.type) || f.type === 'application/pdf');
    if (!validos.length) return ui.toast('Subí la foto (JPG o PNG) o el PDF del certificado.', 'warn');
    const p = datos.get('personal', pid);
    leyendo = validos.length;
    SALUD.app.render();
    const hechos = [], manuales = [];
    for (const f0 of validos) {
      try {
        const f = await h.redimensionarImagen(f0, { max: 2200 });
        const doc = await datos.subirArchivo(f, { entidad: 'ausencia', entidadId: pid, categoria: 'Certificado médico' });
        const r = await leerCertificado(f, doc, pid);
        if (r.datos && r.datos.es_certificado !== false) hechos.push(registrarCertificado(p, doc, r.datos, ausId));
        else manuales.push({ doc, motivo: r.datos ? 'El archivo no parece un certificado médico: revisalo y completá los datos.' : r.error });
      } catch (e) { ui.toast(e.message, 'warn'); }
      leyendo = Math.max(0, leyendo - 1);
      SALUD.app.render();
    }
    leyendo = 0;
    if (hechos.length) {
      st.ausAnio = String(hechos[0].aus.desde).slice(0, 4);
      st.ausFiltro = 'todas';
      const a = hechos[0].aus;
      ui.toast(hechos.length === 1
        ? `Certificado leído: ${a.tipo.toLowerCase()} del ${h.fecha(a.desde)}${a.hasta !== a.desde ? ` al ${h.fecha(a.hasta)}` : ''} (${a.dias} ${a.dias === 1 ? 'día' : 'días'}), ${hechos[0].vinculada ? 'vinculado a la ausencia que ya estaba cargada' : 'registrado como justificado'}.${a.revisar ? ' Revisalo: hay datos dudosos.' : ''}`
        : `${hechos.length} certificados leídos y registrados en la planilla.${hechos.some((x) => x.aus.revisar) ? ' Algunos tienen datos para revisar.' : ''}`);
    }
    if (manuales.length === 1 && !hechos.length) {
      const m = manuales[0];
      formAusencia(pid, ausId, { certificadoId: m.doc.id, justificada: true }, m.motivo);
    } else if (manuales.length) {
      manuales.forEach((m) => {
        if (ausId) datos.update('ausencias', ausId, { certificadoId: m.doc.id, justificada: true, revisar: true, observaciones: m.motivo });
        else datos.insert('ausencias', { personalId: pid, desde: h.hoy(), hasta: h.hoy(), dias: 1, tipo: 'Enfermedad', justificada: true, certificadoId: m.doc.id, origen: 'manual', revisar: true, observaciones: `Completar las fechas. ${m.motivo}` }, 'aus');
      });
      ui.toast(`${manuales.length} certificados quedaron marcados «Revisar»: completá sus fechas.`, 'warn');
    }
    SALUD.app.render();
  }

  /** Registro o edición manual de una ausencia. */
  function formAusencia(pid, id, preset = {}, aviso = '') {
    if (!datos.escribe('ausencias')) return;
    const a = id ? datos.get('ausencias', id) : null;
    const v = Object.assign({ desde: h.hoy(), tipo: 'Sin aviso', justificada: false }, a || {}, preset);
    const cert = docDe(v.certificadoId);
    const lista = [
      { name: 'desde', label: 'Desde', type: 'date', required: true },
      { name: 'hasta', label: 'Hasta (si fue más de un día)', type: 'date' },
      { name: 'tipo', label: 'Motivo', type: 'select', options: L.tiposAusencia },
      { name: 'justificada', label: 'Trajo justificativo (certificado o constancia)', type: 'switch' },
      { type: 'section', label: 'Certificado' },
      { type: 'html', span: 2, html: cert ? `<div class="cert-adjunto">${esPdf(cert) ? `<span class="cert-ico">${icon('contract')}</span>` : `<img data-archivo="${cert.id}" alt="Certificado" title="Clic para agrandar" data-maction="zoom-cert">`}<div class="grow"><strong class="small">${esc(cert.nombre)}</strong><div class="muted tiny">${esPdf(cert) ? 'PDF' : 'Clic en la imagen para agrandarla'}</div></div>${esPdf(cert) && !cert.demo ? `<button type="button" class="btn btn-xs" data-maction="abrir-cert">${icon('external', 'i-sm')} Abrir</button>` : ''}</div>` : '<p class="muted small">Sin foto del certificado. Podés subirla desde la planilla: la IA completa los datos.</p>' },
      { name: 'fechaCertificado', label: 'Fecha del certificado', type: 'date' },
      { name: 'medico', label: 'Profesional' },
      { name: 'matricula', label: 'Matrícula' },
      { name: 'institucion', label: 'Centro médico' },
      { name: 'diagnostico', label: 'Diagnóstico o motivo médico', type: 'textarea', span: 2, hint: 'Dato sensible: solo lo ven Recursos humanos y Dirección. Cargalo solo si hace falta.' },
      { name: 'observaciones', label: 'Observaciones', span: 2 }
    ];
    if (a && a.revisar) lista.push({ name: 'revisado', label: 'Revisé los datos', type: 'switch', span: 2 });
    ui.modal({
      title: a ? 'Editar ausencia' : 'Registrar ausencia',
      sub: aviso ? `<span class="warn">${esc(aviso)}</span>` : 'Si trae el certificado, subí la foto desde la planilla: la IA lo lee y completa todo.',
      size: 'wide',
      body: ui.form(lista, v),
      onMount: (d) => h.pintarImagenes(d),
      onAction: {
        'zoom-cert': (el) => el.closest('.cert-adjunto').classList.toggle('is-grande'),
        'abrir-cert': () => cert && datos.abrirArchivo(cert).catch((e) => ui.toast(e.message, 'warn'))
      },
      onSubmit(val) {
        if (val.hasta && val.hasta < val.desde) { ui.toast('La fecha «hasta» es anterior a «desde».', 'warn'); return false; }
        const hasta = val.hasta || val.desde;
        const rec = Object.assign({}, val, { hasta, dias: calc.fechas.dias(val.desde, hasta) + 1, certificadoId: v.certificadoId || null });
        if (rec.revisado) rec.revisar = false;
        delete rec.revisado;
        if (a) datos.update('ausencias', a.id, rec);
        else datos.insert('ausencias', Object.assign({ personalId: pid, origen: 'manual', revisar: false }, rec), 'aus');
        ui.toast(a ? 'Ausencia actualizada.' : 'Ausencia registrada.');
        return undefined;
      }
    });
    return undefined;
  }

  function detalleCertificado(a) {
    const fila = (k, x) => (x ? `<dt>${esc(k)}</dt><dd>${x}</dd>` : '');
    return `<h3 class="ficha-title">${icon('calendar-x', 'i-sm')} Ausencia</h3>
      <dl class="kv">${fila('Fecha', `${fechaCorta(a.desde)}${a.hasta && a.hasta !== a.desde ? ` → ${fechaCorta(a.hasta)}` : ''}`)}${fila('Días', String(calc.diasAusencia(a)))}${fila('Motivo', esc(a.tipo))}${fila('Justificativo', a.justificada ? 'Sí' : 'No')}</dl>
      <h3 class="ficha-title mt">${icon('stethoscope', 'i-sm')} Certificado</h3>
      <dl class="kv">${fila('Profesional', esc(a.medico))}${fila('Matrícula', esc(a.matricula))}${fila('Centro médico', esc(a.institucion))}${fila('Emitido', a.fechaCertificado ? h.fecha(a.fechaCertificado) : '')}${fila('Diagnóstico', esc(a.diagnostico))}</dl>
      ${a.origen === 'ia' ? `<p class="small mt">${icon('sparkles', 'i-sm')} Datos leídos con IA${a.revisar ? ' · <strong class="warn">para revisar</strong>' : ''}.</p>` : ''}
      ${a.observaciones ? `<p class="muted small mt">${esc(a.observaciones)}</p>` : ''}`;
  }

  function planillaAusencias(p, st) {
    const salud = veSalud();
    const puede = datos.escribe('ausencias');
    const todas = ausenciasDe(p.id);
    const anioActual = h.hoy().slice(0, 4);
    const anios = Array.from(new Set([anioActual].concat(todas.map((a) => String(a.desde).slice(0, 4))))).sort().reverse();
    const anio = st.ausAnio || anioActual;
    const delAnio = anio === 'todos' ? todas : todas.filter((a) => String(a.desde).startsWith(anio));
    const r = calc.resumenAusencias(delAnio);
    const tieneFoto = (a) => !!docDe(a.certificadoId);
    const filtro = st.ausFiltro || 'todas';
    const filtros = { todas: () => true, just: (a) => a.justificada, sin: (a) => !a.justificada, foto: (a) => tieneFoto(a) || a.conCertificado, sinfoto: (a) => !tieneFoto(a) && !a.conCertificado };
    const filas = delAnio.filter(filtros[filtro]);
    const nombresFiltro = [['todas', 'Todas'], ['just', 'Justificadas'], ['sin', 'Sin justificar'], ['foto', 'Con foto'], ['sinfoto', 'Sin foto']];
    const celdaFoto = (a) => {
      const d = docDe(a.certificadoId);
      if (d) return `<button type="button" class="foto-chip" data-action="ver-cert" data-id="${a.id}" title="Ver el certificado">${icon(esPdf(d) ? 'contract' : 'image', 'i-sm')} Ver ${esPdf(d) ? 'PDF' : 'foto'}</button>`;
      if (a.conCertificado) return `<span class="foto-chip is-off" title="El certificado lo ven Recursos humanos y Dirección">${icon('lock', 'i-sm')} Presentado</span>`;
      return `<span class="foto-chip is-off">${icon('image', 'i-sm')} Sin foto</span>${puede ? ` <label class="btn btn-xs" title="Subir la foto del certificado">${icon('camera', 'i-sm')} Subir<input type="file" hidden data-cert data-aus="${a.id}" accept="image/*,application/pdf"></label>` : ''}`;
    };
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: anio === 'todos' ? 'Ausencias (todas)' : `Ausencias ${anio}`, value: diasTxt(r.dias), hint: `${r.ausencias} ${r.ausencias === 1 ? 'ausencia' : 'ausencias'}`, ic: 'calendar-x' })}
        ${ui.kpi({ label: 'Justificadas', value: diasTxt(r.diasJustificados), hint: `${r.justificadas} con justificativo`, ic: 'check-circle' })}
        ${ui.kpi({ label: 'Sin justificar', value: diasTxt(r.diasSinJustificar), hint: `${r.sinJustificar} sin justificativo`, ic: 'alert', tone: r.sinJustificar ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Con certificado', value: h.num(r.conCertificado), hint: r.ausencias ? `${Math.round((r.conCertificado / r.ausencias) * 100)} % de las ausencias` : 'Sin ausencias', ic: 'image' })}
      </div>
      ${puede ? `<label class="cert-zona${leyendo ? ' is-leyendo' : ''}" data-cert-drop>
          <span class="cert-zona-ico">${leyendo ? '<span class="spinner"></span>' : icon('sparkles')}</span>
          <span class="grow"><strong>${leyendo ? `Leyendo ${leyendo === 1 ? 'el certificado' : `${leyendo} certificados`} con IA…` : 'Subí la foto o el PDF del certificado médico'}</strong>
          <span class="small muted">${leyendo ? 'Se registra solo en la planilla en unos segundos.' : 'La IA lee las fechas, los días de reposo y el profesional, y registra la ausencia sola. Si la falta ya estaba cargada, le adjunta el certificado.'}</span></span>
          <span class="btn btn-sm btn-primary">${icon('camera', 'i-sm')} Subir certificado</span>
          <input type="file" hidden multiple data-cert accept="image/*,application/pdf"${leyendo ? ' disabled' : ''}>
        </label>` : ''}
      <div class="toolbar">
        <select class="select sm" data-change="aus-anio" aria-label="Año">${anios.map((x) => `<option value="${x}"${x === anio ? ' selected' : ''}>${x}</option>`).join('')}<option value="todos"${anio === 'todos' ? ' selected' : ''}>Todos los años</option></select>
        <div class="segs" role="radiogroup" aria-label="Filtrar ausencias">${nombresFiltro.map(([k, t]) => `<label class="seg"><input type="radio" name="aus-filtro" value="${k}" data-change="aus-filtro"${filtro === k ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <span class="grow"></span>
        <button class="btn btn-sm" data-action="exportar-ausencias">${icon('download', 'i-sm')} Exportar</button>
        ${puede ? `<button class="btn btn-sm" data-action="nueva-ausencia">${icon('plus', 'i-sm')} Registrar falta</button>` : ''}
      </div>
      ${ui.table({
        cols: [
          { label: 'Fecha', primary: true, cell: (a) => `${esc(fechaCorta(a.desde))}${a.hasta && a.hasta !== a.desde ? `<span class="sub-line">hasta ${esc(fechaCorta(a.hasta))}</span>` : ''}` },
          { label: 'Días', cls: 'num', cell: (a) => calc.diasAusencia(a) },
          { label: 'Motivo', cell: (a) => `${esc(a.tipo || '')}${salud && (a.medico || a.institucion) ? `<span class="sub-line">${esc([a.medico, a.institucion].filter(Boolean).join(' · '))}</span>` : ''}${a.origen === 'ia' ? ` <span class="ia-tag" title="Registrado con IA a partir del certificado">${icon('sparkles', 'i-sm')} IA</span>` : ''}${a.revisar ? ` <span title="${esc(a.observaciones || 'Revisar los datos')}">${ui.badge('Revisar', 'magenta', true)}</span>` : ''}` },
          { label: 'Justificativo', cell: (a) => (puede ? `<label class="switch just" title="¿Trajo justificativo?"><input type="checkbox" data-change="justificada" data-id="${a.id}"${a.justificada ? ' checked' : ''}><span class="track"></span><span>${a.justificada ? 'Sí' : 'No'}</span></label>` : a.justificada ? ui.badge('Sí', 'cyan', true) : ui.badge('No', 'magenta', true)) },
          { label: 'Foto del certificado', cell: celdaFoto },
          { label: '', cls: 'right', mlabel: '', cell: (a) => (puede ? `<span class="tiny-btns">${ui.iconBtn('editar-ausencia', 'edit', 'Editar', `data-id="${a.id}"`)}${ui.iconBtn('borrar-ausencia', 'trash', 'Eliminar', `data-id="${a.id}"`)}</span>` : '') }
        ],
        rows: filas,
        empty: todas.length ? 'No hay ausencias con ese filtro.' : 'Sin ausencias registradas. Cuando traiga un certificado, subí la foto y se registra sola.',
        emptyIcon: 'calendar-x'
      })}
      ${salud ? '' : `<p class="muted small mt">${icon('lock', 'i-sm')} Los certificados y los datos médicos los ven Recursos humanos y Dirección.</p>`}`;
  }

  /* ---------- Ficha de emergencia ---------- */
  function fichaEmergencia(p) {
    const s = p.salud || {};
    const e = datos.config().empresa || {};
    const contactos = contactosDe(p);
    const caja = (t, x, cls = '') => `<div class="em-caja ${cls}"><span>${esc(t)}</span><strong>${x || '<span class="muted">Sin dato</span>'}</strong></div>`;
    ui.modal({
      title: 'Ficha de emergencia',
      sub: 'Para actuar rápido si le pasa algo dentro de la empresa. Tocá un teléfono para llamar.',
      size: 'wide',
      noFooter: true,
      body: `<div class="emergencia">
        <div class="em-head">${avatar(p, 'is-md')}<div><div class="legajo-name">${esc(p.apellido)}, ${esc(p.nombre)}</div><div class="legajo-meta"><span class="mono">${esc(p.legajo)}</span><span>${esc(p.puesto || '')}</span>${p.nacimiento ? `<span>${calc.fechas.edad(p.nacimiento, h.hoy())} años</span>` : ''}${p.dni ? `<span>DNI ${esc(util.fmtDni(p.dni))}</span>` : ''}</div></div></div>
        <div class="em-grid">${caja('Grupo sanguíneo', esc(s.grupo || ''), 'is-rojo')}${caja('Alergias', esc(s.alergias || ''))}${caja('Condiciones', esc(s.condiciones || ''))}${caja('Medicación', esc(s.medicacion || ''))}</div>
        <h3 class="ficha-title mt">${icon('users', 'i-sm')} A quién llamar</h3>
        ${contactos.length ? `<ul class="em-contactos">${contactos.map((c, i) => `<li><div><strong>${esc(c.nombre)}</strong> <span class="muted">· ${esc(c.vinculo || '')}</span>${i === 0 ? ` ${ui.badge('Llamar primero', 'cyan')}` : ''}${c.confianza ? ` ${ui.badge('De confianza', 'grad')}` : ''}</div><div class="em-tels">${tel(c.telefono)}${tel(c.telefonoAlt)}</div></li>`).join('')}</ul>` : '<p class="muted small">No hay contactos de emergencia cargados.</p>'}
        <div class="grid grid-2 mt">
          <div><h3 class="ficha-title">${icon('heart', 'i-sm')} Cobertura médica</h3><p>${esc([s.cobertura, s.plan].filter(Boolean).join(' · ') || 'Sin dato')}${s.afiliado ? `<br><span class="mono">Afiliado ${esc(s.afiliado)}</span>` : ''}</p>${s.emergenciasTel ? `<p class="mt-s">${esc(s.emergencias || 'Emergencias')}: ${tel(s.emergenciasTel)}</p>` : ''}${s.medico ? `<p class="small muted">Médico de cabecera: ${esc(s.medico)} ${tel(s.medicoTel)}</p>` : ''}</div>
          <div><h3 class="ficha-title">${icon('siren', 'i-sm')} En la empresa</h3>${e.emergenciasTelefono ? `<p>${esc(e.emergencias || 'Servicio de emergencias')}: ${tel(e.emergenciasTelefono)}</p>` : '<p class="small muted">Cargá el servicio de emergencias de la empresa (área protegida) en Configuración › Empresa.</p>'}
            <p class="mt-s"><strong>Accidente de trabajo:</strong> ${e.art ? `${esc(e.art)}${e.artPoliza ? ` · póliza ${esc(e.artPoliza)}` : ''} ${tel(e.artTelefono)}` : '<span class="small muted">Cargá la ART en Configuración › Empresa.</span>'}</p></div>
        </div>
        <p class="small muted mt">${icon('map-pin', 'i-sm')} ${esc([p.domicilio, p.pisoDepto, p.localidad, p.partido, p.provincia].filter(Boolean).join(', ') || 'Domicilio sin cargar')}${p.entreCalles ? ` · entre ${esc(p.entreCalles)}` : ''}</p>
      </div>`,
      onMount: (d) => h.pintarImagenes(d)
    });
  }

  /* ======================================================================
     Ficha completa
     ====================================================================== */
  function legajo(p, st) {
    const hoy = h.hoy();
    const anio = Number(hoy.slice(0, 4));
    const ant = calc.antiguedad(p.ingreso, p.egreso || hoy);
    const edad = calc.fechas.edad(p.nacimiento, hoy);
    const lic = enLicencia(p, hoy);
    const aus = ausenteHoy(p, hoy);
    const tasas = datos.config().haberes || {};
    const costo = esPrestador(p) ? null : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas);
    const conv = rrhh.convenioDe(datos.db, p);
    const periodoVac = Number(hoy.slice(5, 7)) <= 4 ? anio - 1 : anio;
    const vac = rrhh.diasVacaciones(datos.db, p, periodoVac);
    const tomadas = calc.diasTomados(p, periodoVac);
    const finPrueba = esPrestador(p) ? null : rrhh.finPrueba(datos.db, p);
    const contratos = datos.documentosDe('personal', p.id).filter((d) => d.categoria === 'Contrato');
    const contratosGen = datos.where('legales', (r) => r.personalId === p.id && r.clase === 'contrato');
    const recibos = datos.where('recibos', (r) => r.personalId === p.id).sort((a, b) => b.periodo.localeCompare(a.periodo) || String(a.tipo).localeCompare(String(b.tipo)));
    const puede = editaLegajo();
    const puedeR = datos.escribe('recibos');
    const salud = veSalud();
    const dato = (k, v, cls = '') => `<div class="dato ${cls}"><span>${esc(k)}</span><strong>${v == null || v === '' ? '<span class="muted">—</span>' : v}</strong></div>`;
    const editar = (sec) => (puede ? `<button class="btn btn-xs" data-action="editar-seccion" data-seccion="${sec}">${icon('edit', 'i-sm')} Editar</button>` : '');
    const cabecera = (ic, titulo, sec, extra = '') => `<div class="ficha-head"><h3 class="ficha-title">${icon(ic, 'i-sm')} ${esc(titulo)}</h3><span class="row" style="gap:6px">${extra}${sec ? editar(sec) : ''}</span></div>`;
    const matVencida = p.matriculaVence && p.matriculaVence < hoy;
    const matProx = p.matriculaVence && !matVencida && p.matriculaVence <= calc.fechas.sumarDias(hoy, (datos.config().alertas || {}).diasMatricula || 60);
    const ausAnio = calc.resumenAusencias(ausenciasDe(p.id), anio);
    const contactos = contactosDe(p);
    const s = p.salud || {};
    const ent = p.entrevista || {};
    const cvs = datos.documentosDe('personal', p.id).filter((d) => d.categoria === 'CV');

    const badges = [
      !activo(p, hoy) ? ui.badge(`Baja ${h.fecha(p.egreso)}`, 'outline') : aus ? ui.badge(`Ausente hoy · ${aus.tipo}`, 'magenta', true) : lic ? ui.badge(`De licencia · ${lic.tipo}`, 'grad', true) : ui.badge('Activo', 'cyan', true),
      /prueba/i.test(p.modalidad || '') ? ui.badge('Período de prueba', 'magenta') : '',
      matVencida ? ui.badge('Matrícula vencida', 'magenta', true) : matProx ? ui.badge(`Matrícula vence ${h.fecha(p.matriculaVence)}`, 'magenta') : ''
    ].join(' ');

    const secciones = {
      datos: () => `
        <div class="ficha">
          <div class="ficha-sec">${cabecera('user', 'Datos personales', 'personales')}<div class="grid ficha-grid">
            ${dato('Nombre completo', esc(nombreCompleto(p)))}${dato('DNI', esc(util.fmtDni(p.dni)))}${dato('CUIL', esc(util.fmtCuit(p.cuil)))}${dato('Nacimiento', p.nacimiento ? `${h.fecha(p.nacimiento)} · ${edad} años` : '')}
            ${dato('Sexo', esc({ F: 'Femenino', M: 'Masculino', X: 'X' }[p.sexo] || ''))}${dato('Estado civil', esc(p.estadoCivil))}${dato('Nacionalidad', esc(p.nacionalidad))}${dato('N.º de legajo', `<span class="mono">${esc(p.legajo)}</span>`)}
          </div></div>
          <div class="ficha-sec">${cabecera('map-pin', 'Contacto y domicilio', 'contacto')}<div class="grid ficha-grid">
            ${dato('Celular', tel(p.celular))}${dato('Otro teléfono', tel(p.telefono))}${dato('Email personal', p.email ? `<a class="link" href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : '')}
            ${dato('Domicilio', esc([p.domicilio, p.pisoDepto].filter(Boolean).join(', ')))}${dato('Entre calles', esc(p.entreCalles))}${dato('Localidad', esc([p.localidad, p.partido].filter(Boolean).join(', ')))}${dato('Provincia', esc([p.provincia, p.cp ? `CP ${p.cp}` : ''].filter(Boolean).join(' · ')))}
          </div></div>
          <div class="ficha-sec">${cabecera('users', 'Grupo familiar', null, puede ? `<button class="btn btn-xs" data-action="sub" data-campo="familia">${icon('plus', 'i-sm')} Agregar</button>` : '')}
            ${(p.familia || []).length ? `<ul class="mini-list">${p.familia.map((f, i) => `<li><span>${esc(f.nombre)} · ${esc(f.vinculo || '')}${f.nacimiento ? ` · ${calc.fechas.edad(f.nacimiento, hoy)} años` : ''}${f.aCargo ? ' · a cargo' : ''}</span>${puede ? `<span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="familia" data-i="${i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="familia" data-i="${i}"`)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Sin familiares cargados.</p>'}
          </div>
          <div class="ficha-sec">${cabecera('shield', 'Formación y matrícula', 'formacion')}<div class="grid ficha-grid">
            ${dato('Nivel de estudios', esc(p.nivelEstudios))}${dato('Título / formación', esc(p.titulo))}${dato('Matrícula', esc(p.matricula))}${dato('Vencimiento', p.matriculaVence ? `<span class="${matVencida ? 'neg' : matProx ? 'warn' : ''}">${h.fecha(p.matriculaVence)}</span>` : '')}
            ${dato('Idiomas', esc(p.idiomas))}${dato('Talle de uniforme', esc(p.talle))}
          </div></div>
          <div class="ficha-sec">${cabecera('info', 'Observaciones', 'notas')}${p.notas ? `<p class="small">${esc(p.notas)}</p>` : '<p class="muted small">Sin observaciones.</p>'}</div>
        </div>`,
      emergencias: () => `
        <div class="ficha">
          <div class="ficha-sec">${cabecera('users', 'Contactos de emergencia', null, `${salud ? `<button class="btn btn-xs" data-action="emergencia">${icon('siren', 'i-sm')} Ficha de emergencia</button>` : ''}${puede ? `<button class="btn btn-xs" data-action="sub" data-campo="contactos">${icon('plus', 'i-sm')} Agregar</button>` : ''}`)}
            ${contactos.length ? `<div class="contactos">${contactos.map((c, i) => `<div class="contacto">
                <div class="contacto-cab"><strong>${esc(c.nombre)}</strong><span class="small muted">${esc(c.vinculo || '')}</span></div>
                ${i === 0 || c.confianza || c.convive ? `<div class="contacto-badges">${i === 0 ? ui.badge('Llamar primero', 'cyan') : ''}${c.confianza ? ui.badge('De confianza', 'grad') : ''}${c.convive ? ui.badge('Convive', 'outline') : ''}</div>` : ''}
                <div class="contacto-tels">${tel(c.telefono)}${tel(c.telefonoAlt)}</div>
                ${c.notas ? `<div class="small">${esc(c.notas)}</div>` : ''}
                ${puede ? `<span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="contactos" data-i="${i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="contactos" data-i="${i}"`)}</span>` : ''}
              </div>`).join('')}</div>` : `<p class="muted small">Sin contactos de emergencia. ${puede ? 'Cargá al menos uno y marcá quién es la persona de confianza.' : ''}</p>`}
          </div>
          ${salud ? `
          <div class="ficha-sec">${cabecera('heart', 'Cobertura médica', 'salud')}<div class="grid ficha-grid">
            ${dato('Obra social o prepaga', esc(s.cobertura))}${dato('Plan', esc(s.plan))}${dato('N.º de afiliado', s.afiliado ? `<span class="mono">${esc(s.afiliado)}</span>` : '')}${dato('Emergencias de su cobertura', s.emergenciasTel ? `${esc(s.emergencias || '')} ${tel(s.emergenciasTel)}` : esc(s.emergencias))}
          </div></div>
          <div class="ficha-sec">${cabecera('droplet', 'Para una emergencia', 'salud')}<div class="grid ficha-grid">
            ${dato('Grupo sanguíneo', esc(s.grupo))}${dato('Alergias', esc(s.alergias))}${dato('Condiciones', esc(s.condiciones))}${dato('Medicación habitual', esc(s.medicacion))}
            ${dato('Médico de cabecera', s.medico ? `${esc(s.medico)} ${tel(s.medicoTel)}` : '')}${dato('Examen preocupacional', s.apto ? h.fecha(s.apto) : '')}${dato('Vacunas', esc(s.vacunas))}
          </div></div>` : `<div class="note mt">${icon('lock', 'i-sm')}<div>La cobertura médica y los datos de salud los ven Recursos humanos y Dirección.</div></div>`}
          ${(() => { const e = datos.config().empresa || {}; return `<div class="ficha-sec">${cabecera('siren', 'Si le pasa algo en la empresa', null)}<div class="grid ficha-grid">
            ${dato('Servicio de emergencias (área protegida)', e.emergenciasTelefono ? `${esc(e.emergencias || '')} ${tel(e.emergenciasTelefono)}` : '<span class="muted small">Cargalo en Configuración › Empresa</span>')}
            ${dato('ART (accidente de trabajo)', e.art ? `${esc(e.art)}${e.artPoliza ? ` · póliza ${esc(e.artPoliza)}` : ''} ${tel(e.artTelefono)}` : '<span class="muted small">Cargala en Configuración › Empresa</span>')}
          </div></div>`; })()}
        </div>`,
      ausencias: () => planillaAusencias(p, st),
      contratacion: () => `
        <div class="ficha">
          <div class="ficha-sec">${cabecera('calendar', 'Fechas del vínculo', 'fechas')}
            <div class="fechas-vinculo">
              <div class="fv"><span>Ingreso</span><strong>${h.fecha(p.ingreso) || '—'}</strong><em>${esc(ant.texto)} de antigüedad</em></div>
              <div class="fv${finPrueba && finPrueba >= hoy && !p.egreso ? ' is-prueba' : ''}"><span>Período de prueba</span><strong>${finPrueba ? `hasta ${h.fecha(finPrueba)}` : '—'}</strong><em>${!finPrueba ? 'No corresponde' : p.egreso ? '' : finPrueba >= hoy ? `En curso · faltan ${calc.fechas.dias(hoy, finPrueba)} días (${rrhh.mesesPrueba(datos.db, p)} meses, art. 92 bis LCT)` : 'Cumplido'}</em></div>
              <div class="fv${p.egreso ? ' is-baja' : ''}"><span>Egreso · día de la partida</span><strong>${p.egreso ? h.fecha(p.egreso) : 'Sigue en la empresa'}</strong><em>${p.egreso ? esc([p.motivoEgreso, p.preaviso].filter(Boolean).join(' · ')) : ''}</em></div>
            </div>
            ${p.notasEgreso ? `<p class="small mt">${esc(p.notasEgreso)}</p>` : ''}
            ${puede ? `<div class="row mt" style="gap:8px">${p.egreso ? `<button class="btn btn-sm" data-action="deshacer-egreso">${icon('refresh', 'i-sm')} Anular el egreso</button>` : `<button class="btn btn-sm" data-action="registrar-egreso">${icon('logout', 'i-sm')} Registrar egreso</button>`}</div>` : ''}
          </div>
          <div class="ficha-sec">${cabecera('contract', 'Contrato de trabajo', null, puede ? `<button class="btn btn-xs" data-action="generar-contrato">${icon('sparkles', 'i-sm')} Generar con plantilla</button><label class="btn btn-xs">${icon('upload', 'i-sm')} Subir contrato firmado<input type="file" hidden data-contrato accept=".pdf,image/*,.doc,.docx"></label>` : '')}
            <div class="grid ficha-grid">
              ${dato('Modalidad', esc(p.modalidad))}${dato('Convenio', conv ? `${esc(conv.nombre)}${conv.sinConvenio ? '' : ` <a class="link small" href="#convenios-${esc(conv.id)}">ver</a>`}` : '')}${dato('Categoría', esc(p.categoria))}${(() => { const cat = conv && (conv.categorias || []).find((x) => x.nombre === p.categoria); return dato('Básico de convenio', cat && cat.basico ? h.plata(cat.basico) : '<span class="muted small">Cargalo en Convenios</span>'); })()}
            </div>
            <div class="contratos mt">${contratos.map((d) => `<div class="contrato-fila">${icon('contract', 'i-sm')}<span class="grow"><strong class="small">${esc(d.nombre)}</strong><span class="muted tiny"> · subido ${util.fmtDateTime(d.subidoEn)}</span></span><button type="button" class="btn btn-xs" data-doc="ver" data-doc-id="${d.id}">${icon('eye', 'i-sm')} Ver</button></div>`).join('')}${contratosGen.map((r) => `<div class="contrato-fila">${icon('sparkles', 'i-sm')}<span class="grow"><strong class="small">Contrato generado el ${h.fecha(r.fecha)}</strong><span class="muted tiny"> · ${esc(r.firma || 'Pendiente')} de firma</span></span><button type="button" class="btn btn-xs" data-action="legal-ver" data-id="${r.id}">${icon('printer', 'i-sm')} Ver e imprimir</button></div>`).join('')}${!contratos.length && !contratosGen.length ? '<p class="muted small">Todavía no hay contrato cargado. Generalo con la plantilla o subí el firmado.</p>' : ''}</div>
          </div>
          <div class="ficha-sec">${cabecera('user-check', 'Selección e ingreso', 'ingreso')}<div class="grid ficha-grid">
            ${dato('Entrevista', ent.fecha ? h.fecha(ent.fecha) : '')}${dato('Entrevistó', esc(ent.entrevistador))}${dato('Cómo llegó', esc([ent.fuente, ent.referido ? `por ${ent.referido}` : ''].filter(Boolean).join(' ')))}${dato('Ingreso', h.fecha(p.ingreso))}
          </div>
            ${ent.notas ? `<p class="small mt">${esc(ent.notas)}</p>` : ''}
            <div class="cv-fila mt">${cvs.length ? cvs.map((d) => `<button type="button" class="btn btn-sm" data-doc="ver" data-doc-id="${d.id}">${icon('contract', 'i-sm')} Ver currículum <span class="muted small">· ${util.fmtDateTime(d.subidoEn)}</span></button>`).join('') : '<span class="muted small">Sin currículum cargado.</span>'}
              ${puede ? `<label class="btn btn-sm">${icon('upload', 'i-sm')} ${cvs.length ? 'Subir otra versión' : 'Subir el currículum'}<input type="file" hidden data-cv accept=".pdf,.doc,.docx,image/*"></label>` : ''}</div>
          </div>
          <div class="ficha-sec">${cabecera('briefcase', 'Puesto y sector', 'contratacion')}<div class="grid ficha-grid">
            ${dato('Puesto', esc(p.puesto))}${dato('Sector', esc(calc.sectorDe(datos.db, p)))}${dato('Unidad de negocio', esc(h.nombre.unidad(p.area)))}${dato('Carga horaria', p.cargaHoraria ? `${p.cargaHoraria} h semanales` : '')}
          </div></div>
          <div class="ficha-sec">${cabecera('wallet', 'Remuneración y costo mensual', 'remuneracion')}
            ${costo ? `<div class="grid ficha-grid">
              ${dato('Remuneración bruta', h.plata(p.basico))}${dato('No remunerativo', h.plata(p.noRemunerativo || 0))}${dato('Aportes (estimados)', h.plata(costo.aportes.total))}${dato('Neto estimado', h.plata(costo.neto))}
              ${dato('Contribuciones (estimadas)', h.plata(costo.contribuciones.total))}${dato('Costo total para la empresa', `<span class="money">${h.$$(costo.costoTotal)}</span>`)}${dato('Obra social (aportes)', esc(p.obraSocial))}${dato('Acreditación', esc([p.banco, p.cbu ? `CBU ${p.cbu}` : ''].filter(Boolean).join(' · ')))}
            </div><p class="muted small mt">Estimación con las tasas de Configuración (aportes ${tasas.jubilacion + tasas.ley19032 + tasas.obraSocial + (tasas.sindicato || 0)} %, contribuciones ${tasas.contribuciones + tasas.contribucionesOS + tasas.art} %). La liquidación real es la del recibo.</p>`
              : `<div class="grid ficha-grid">${dato('Honorario mensual', h.plata(p.basico))}${dato('Facturación', 'El prestador factura sus honorarios: se cargan en Facturas de gastos.')}</div>`}
          </div>
          <div class="ficha-sec">${cabecera('history', 'Historial de novedades', null, puede ? `<button class="btn btn-xs" data-action="sub" data-campo="novedades">${icon('plus', 'i-sm')} Agregar</button>` : '')}
            <div class="timeline">${(p.novedades || []).slice().reverse().map((n, ri) => { const i = p.novedades.length - 1 - ri; return `<div class="timeline-item"><span class="dot">${icon(n.tipo === 'Alta' ? 'user-plus' : n.tipo === 'Baja' ? 'logout' : n.tipo === 'Aumento' ? 'trend-up' : 'edit', 'i-sm')}</span><div><strong class="small">${esc(n.tipo)}</strong> <span class="meta">· ${h.fecha(n.fecha)}</span>${puede ? ` <span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="novedades" data-i="${i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="novedades" data-i="${i}"`)}</span>` : ''}<div class="small">${esc(n.detalle || '')}</div></div></div>`; }).join('') || '<p class="muted small">Sin novedades.</p>'}</div>
          </div>
        </div>`,
      recibos: () => `
        <div class="toolbar"><span class="muted small">${recibos.length} recibos · ${recibos.filter((r) => datos.documentosDe('recibo', r.id).length).length} con PDF adjunto · ${recibos.filter((r) => !r.firmado).length} sin firmar</span><span class="grow"></span>${puedeR && !esPrestador(p) ? `<button class="btn btn-sm btn-primary" data-action="nuevo-recibo">${icon('plus', 'i-sm')} Cargar recibo</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Período', primary: true, cell: (r) => `${esc(h.mes(r.periodo))}<span class="sub-line">${esc(r.tipo)}${r.fechaPago ? ` · pagado ${h.fecha(r.fechaPago)}` : ''}</span>` },
            { label: 'Bruto', cls: 'num', cell: (r) => h.plata(r.bruto) },
            { label: 'Aportes', cls: 'num', cell: (r) => h.plata(r.aportes) },
            { label: 'Neto', cls: 'num', cell: (r) => h.plata(r.neto) },
            { label: 'Costo total', cls: 'num', cell: (r) => h.plata(r.costoTotal) },
            { label: 'Recibo', cell: (r) => SALUD.haberes.celdaArchivo(r) },
            { label: 'Firma', cell: (r) => (puedeR ? `<label class="switch" title="Firmado por la persona"><input type="checkbox" data-change="firmado" data-id="${r.id}"${r.firmado ? ' checked' : ''}><span class="track"></span></label>` : r.firmado ? ui.badge('Firmado', 'cyan') : ui.badge('Pendiente', 'outline')) },
            { label: '', cls: 'right', mlabel: '', cell: (r) => (puedeR ? `<span class="tiny-btns">${ui.iconBtn('editar-recibo', 'edit', 'Editar', `data-id="${r.id}"`)}${ui.iconBtn('borrar-recibo', 'trash', 'Eliminar', `data-id="${r.id}"`)}</span>` : '') }
          ],
          rows: recibos,
          empty: esPrestador(p) ? 'Prestador de servicios: no tiene recibos de haberes (factura sus honorarios).' : 'Todavía no hay recibos cargados.',
          emptyIcon: 'file-check'
        })}`,
      licencias: () => `
        <div class="grid grid-kpi">
          ${ui.kpi({ label: `Vacaciones ${periodoVac}`, value: vac == null ? '—' : `${vac} días`, hint: vac == null ? 'Menos de 6 meses: 1 día cada 20 trabajados (LCT, art. 153)' : `Según antigüedad al 31/12 · ${conv ? esc(conv.nombre) : 'LCT'}`, ic: 'calendar' })}
          ${ui.kpi({ label: 'Programadas o tomadas', value: `${tomadas} días`, hint: vac ? `Le quedan ${Math.max(0, vac - tomadas)} días` : '', ic: 'check-circle' })}
          ${ui.kpi({ label: 'Otras licencias en el año', value: `${util.sum((p.licencias || []).filter((l) => l.tipo !== 'Vacaciones' && String(l.desde).startsWith(String(anio))), (l) => l.dias)} días`, ic: 'clock' })}
        </div>
        <div class="toolbar"><span class="muted small">Las vacaciones se programan en el <a class="link" href="#vacaciones">calendario</a> (sin superponerse en el sector). Las faltas por enfermedad van en <a class="link" href="#" data-action="ir-ausencias">Ausencias</a>.</span><span class="grow"></span>${puede ? `<button class="btn btn-sm btn-primary" data-action="programar-vacaciones">${icon('calendar', 'i-sm')} Programar vacaciones</button><button class="btn btn-sm" data-action="sub" data-campo="licencias">${icon('plus', 'i-sm')} Registrar otra licencia</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Tipo', primary: true, cell: (l) => `${esc(l.tipo)}${l.nota ? `<span class="sub-line">${esc(l.nota)}</span>` : ''}` },
            { label: 'Desde', cell: (l) => h.fecha(l.desde) },
            { label: 'Hasta', cell: (l) => h.fecha(l.hasta || l.desde) },
            { label: 'Días', cls: 'num', cell: (l) => l.dias },
            { label: '', cls: 'right', mlabel: '', cell: (l) => (puede ? `<span class="tiny-btns">${l.tipo === 'Vacaciones' ? ui.iconBtn('editar-vacaciones', 'edit', 'Editar', `data-i="${l._i}"`) : ui.iconBtn('sub', 'edit', 'Editar', `data-campo="licencias" data-i="${l._i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="licencias" data-i="${l._i}"`)}</span>` : '') }
          ],
          rows: (p.licencias || []).map((l, i) => Object.assign({ _i: i }, l)).reverse(),
          empty: 'Sin licencias registradas.',
          emptyIcon: 'calendar'
        })}
        ${conv && !conv.sinConvenio && (conv.licencias || []).length ? `<div class="ficha-sec mt"><h3 class="ficha-title">${icon('contract', 'i-sm')} Licencias especiales · ${esc(conv.nombre)}</h3><ul class="mini-list">${conv.licencias.map((l) => `<li><span>${esc(l.tipo)}<span class="sub-line">${esc(l.nota || '')}</span></span><strong>${l.dias} ${Number(l.dias) === 1 ? 'día' : 'días'}</strong></li>`).join('')}</ul></div>` : ''}`,
      legales: () => `${SALUD.juridicoUI ? SALUD.juridicoUI.vinculados('personalId', p.id) : ''}${SALUD.legales.seccion(p)}`,
      documentos: () => `${h.adjuntos({ entidad: 'personal', id: p.id, titulo: 'Documentación del legajo', vacio: 'Sin documentos. Adjuntá DNI, CUIL, título, matrícula, contrato, alta temprana, estudios médicos, etc.' })}
        <p class="muted small mt">${icon('info', 'i-sm')} Los certificados médicos se suben en <a class="link" href="#" data-action="ir-ausencias">Ausencias</a>: la IA los lee y quedan registrados solos.</p>`
    };

    const tabs = [
      { id: 'datos', label: 'Datos personales' },
      { id: 'emergencias', label: 'Emergencias y salud' },
      { id: 'ausencias', label: 'Ausencias', n: ausAnio.ausencias || null },
      { id: 'contratacion', label: 'Ingreso y contratación' },
      salud || datos.rolInfo.juridico ? { id: 'legales', label: 'Legales', n: (datos.where('legales', (r) => r.personalId === p.id).length + datos.where('expedientes', (x) => x.partes && x.partes.personalId === p.id).length) || null } : null,
      { id: 'recibos', label: 'Recibos de haberes', n: recibos.length },
      { id: 'licencias', label: 'Licencias y vacaciones' },
      { id: 'documentos', label: 'Documentación', n: datos.documentosDe('personal', p.id).filter((d) => d.categoria !== 'Foto del legajo').length }
    ].filter(Boolean).map((t) => Object.assign(t, { href: `#personal-${p.id}` }));
    st._tabs = tabs.map((t) => t.id);
    const tab = st._tabs.includes(st.tabLegajo) ? st.tabLegajo : 'datos';

    return `
      <a class="btn btn-sm btn-ghost mb" href="#personal">${icon('chevron-left', 'i-sm')} Volver al padrón</a>
      <div class="legajo-head">
        <div class="legajo-foto">
          ${avatar(p, 'is-lg')}
          ${puede ? `<button type="button" class="foto-btn" data-action="foto" title="${p.fotoId ? 'Cambiar la foto' : 'Agregar la foto'}" aria-label="${p.fotoId ? 'Cambiar la foto' : 'Agregar la foto'}">${icon('camera', 'i-sm')}</button>` : ''}
        </div>
        <div style="flex:1;min-width:240px">
          <div class="legajo-name">${esc(p.apellido)}, ${esc(p.nombre)}</div>
          <div class="legajo-meta"><span class="mono">${esc(p.legajo)}</span><span>${esc(p.puesto || '')}</span><span>${esc(h.nombre.unidad(p.area))}</span><span>${esc(ant.texto)} de antigüedad</span></div>
          <div class="row mt" style="gap:6px">${badges}</div>
        </div>
        <div class="page-actions">
          <button class="btn btn-sm${tab === 'ausencias' ? ' btn-primary' : ''}" data-action="ir-ausencias">${icon('calendar-x', 'i-sm')} Planilla de ausencias${ausAnio.ausencias ? ` <span class="n-chip">${ausAnio.ausencias}</span>` : ''}</button>
          ${salud ? `<button class="btn btn-sm" data-action="emergencia">${icon('siren', 'i-sm')} Emergencia</button>` : ''}
          ${puede ? `<button class="btn btn-sm" data-action="editar" data-id="${p.id}">${icon('edit', 'i-sm')} Editar legajo</button>` : ''}
          <button class="btn btn-sm btn-icon" data-action="imprimir" title="Imprimir" aria-label="Imprimir">${icon('printer', 'i-sm')}</button>
        </div>
      </div>
      ${!puede && datos.puede('personal') ? `<p class="muted small mb">${icon('lock', 'i-sm')} Solo Recursos humanos modifica este legajo.</p>` : ''}
      ${ui.tabs(tabs, tab)}
      <div id="legajo-cuerpo">${secciones[tab]()}</div>`;
  }

  /* ---------- Padrón ---------- */
  function padron(st) {
    const hoy = h.hoy();
    const anio = hoy.slice(0, 4);
    const lista = datos.all('personal').filter((p) => (st.bajas ? !activo(p, hoy) : activo(p, hoy)) && (!st.area || p.area === st.area) && (!st.modalidad || p.modalidad === st.modalidad)
      && h.coincide(st.q, p.nombre, p.apellido, `${p.nombre} ${p.apellido}`, p.legajo, p.puesto, p.dni, p.cuil)).sort((a, b) => a.apellido.localeCompare(b.apellido, 'es'));
    const rp = calc.resumenPersonal(datos.db, hoy);
    const tasas = datos.config().haberes;
    const aus = datos.all('ausencias');
    const delMes = aus.filter((a) => String(a.desde).slice(0, 7) === hoy.slice(0, 7));
    const rMes = calc.resumenAusencias(delMes);
    const ausentes = datos.all('personal').filter((p) => activo(p, hoy) && calc.ausenteEn(aus, p.id, hoy));
    const revisar = aus.filter((a) => a.revisar).length;
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Personal activo', value: h.num(rp.activos), hint: Object.entries(rp.porModalidad).map(([k, v]) => `${v} ${k.split(' · ')[0]}`).join(' · '), ic: 'users' })}
        ${ui.kpi({ label: 'Ausencias del mes', value: diasTxt(rMes.dias), hint: `${ausentes.length ? `${ausentes.length} ausente${ausentes.length > 1 ? 's' : ''} hoy · ` : ''}${rMes.sinJustificar} sin justificar${revisar ? ` · ${revisar} para revisar` : ''}`, ic: 'calendar-x', tone: rMes.sinJustificar ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Costo mensual estimado', value: h.M(rp.costoMensualEstimado), hint: 'Remuneración + contribuciones + honorarios', ic: 'wallet' })}
        ${ui.kpi({ label: 'Matrículas por vencer', value: h.num(rp.matriculasPorVencer.length), hint: rp.matriculasPorVencer.map((m) => `${m.nombre} (${h.fecha(m.vence)})`).join(' · ') || 'Todas vigentes', ic: 'shield', tone: rp.matriculasPorVencer.length ? 'magenta' : '' })}
      </div>
      <div class="toolbar">
        ${h.buscador(st.q, 'Buscar por nombre, legajo, DNI o puesto…')}
        <select class="select sm" data-change="area" aria-label="Área"><option value="">Todas las áreas</option>${h.op.unidades().map((o) => `<option value="${o.value}"${st.area === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <select class="select sm" data-change="modalidad" aria-label="Modalidad"><option value="">Todas las modalidades</option>${L.modalidades.map((m) => `<option${st.modalidad === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="bajas"${st.bajas ? ' checked' : ''}><span>Ver bajas</span></label>
      </div>
      ${ui.table({
        cols: [
          { label: 'Persona', primary: true, cell: (p) => `<a class="persona" href="#personal-${p.id}">${avatar(p, 'is-sm')}<span><span class="link">${esc(p.apellido)}, ${esc(p.nombre)}</span><span class="sub-line">${esc(p.legajo)} · DNI ${esc(util.fmtDni(p.dni) || '—')}</span></span></a>` },
          { label: 'Puesto', cell: (p) => `${esc(p.puesto || '—')}<span class="sub-line">${esc(h.nombre.unidad(p.area))}</span>` },
          { label: 'Modalidad', cell: (p) => `${esc(p.modalidad || '')}<span class="sub-line">${esc(calc.antiguedad(p.ingreso, p.egreso || hoy).texto)} de antigüedad</span>` },
          { label: `Ausencias ${anio}`, cls: 'num', cell: (p) => { const r = calc.resumenAusencias(aus.filter((a) => a.personalId === p.id), anio); return r.ausencias ? `${diasTxt(r.dias)}<span class="sub-line">${r.sinJustificar ? `<span class="warn">${r.sinJustificar} sin justificar</span>` : 'todas justificadas'}</span>` : '<span class="muted">—</span>'; } },
          { label: 'Costo mensual', cls: 'num', cell: (p) => h.plata0(esPrestador(p) ? p.basico : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas).costoTotal) },
          { label: 'Estado', cell: (p) => { const lic = enLicencia(p, hoy); const a = calc.ausenteEn(aus, p.id, hoy); const mv = p.matriculaVence && p.matriculaVence <= calc.fechas.sumarDias(hoy, 60); return `${!activo(p, hoy) ? ui.badge('Baja', 'outline') : a ? ui.badge(`Ausente · ${a.tipo}`, 'magenta') : lic ? ui.badge(lic.tipo, 'grad') : ui.badge('Activo', 'cyan')}${mv ? ` ${ui.badge('Matrícula', 'magenta', true)}` : ''}`; } },
          { label: '', cls: 'right', mlabel: '', cell: (p) => `<a class="btn btn-xs" href="#personal-${p.id}">Legajo ${icon('chevron-right', 'i-sm')}</a>` }
        ],
        rows: lista,
        empty: st.bajas ? 'No hay bajas registradas.' : 'Todavía no hay legajos. Cargá el primero con «Nuevo legajo».',
        emptyIcon: 'users'
      })}`;
  }

  /* ---------- Vista ---------- */
  function irAusencias(ctx) {
    ctx.state.tabLegajo = 'ausencias';
    ctx.render();
    const t = document.querySelector('#view .tabs');
    if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  SALUD.vistas.personal = {
    titulo: 'Legajos del personal',
    modulo: 'personal',
    render(ctx) {
      const st = ctx.state;
      const p = ctx.sub ? datos.get('personal', ctx.sub) : null;
      if (ctx.sub && !p) return `${h.pagina({ titulo: 'Legajo no encontrado' })}<a class="btn btn-sm" href="#personal">Volver al padrón</a>`;
      if (p) {
        if (st.legajoActual !== p.id) { st.legajoActual = p.id; st.tabLegajo = 'datos'; st.ausAnio = null; st.ausFiltro = 'todas'; }
        return legajo(p, st);
      }
      return `
        ${h.pagina({ titulo: 'Legajos del personal', sub: `Padrón completo: datos y foto, emergencias y salud, ausencias con sus certificados, contratación, recibos de haberes, licencias y documentación.${editaLegajo() ? '' : ' Los legajos los modifica Recursos humanos.'}`, acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar padrón</button>${h.btn('personal', 'nuevo', 'Nuevo legajo', 'user-plus')}` })}
        ${padron(st)}`;
    },
    montar(ctx) {
      h.pintarImagenes(document.getElementById('view'));
      if (!ctx.sub) return;
      // Las pestañas del legajo cambian la sección sin cambiar de ruta
      document.querySelectorAll('#view .tabs .tab').forEach((a, i) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          ctx.state.tabLegajo = (ctx.state._tabs || [])[i] || 'datos';
          ctx.render();
        });
      });
      // Certificados: elegir archivos o arrastrarlos
      document.querySelectorAll('#view input[data-cert]').forEach((inp) => inp.addEventListener('change', () => {
        if (inp.files.length) procesarCertificados(ctx.sub, Array.from(inp.files), ctx.state, inp.dataset.aus || null);
      }));
      const zona = document.querySelector('#view [data-cert-drop]');
      if (zona) {
        ['dragover', 'dragleave', 'drop'].forEach((tipo) => zona.addEventListener(tipo, (e) => {
          e.preventDefault();
          zona.classList.toggle('is-drag', tipo === 'dragover');
          if (tipo === 'drop' && e.dataTransfer.files.length && !leyendo) procesarCertificados(ctx.sub, Array.from(e.dataTransfer.files), ctx.state);
        }));
      }
      SALUD.legales.montar(ctx);
      const contrato = document.querySelector('#view input[data-contrato]');
      if (contrato) contrato.addEventListener('change', async () => {
        if (!contrato.files.length) return;
        try { await datos.subirArchivo(contrato.files[0], { entidad: 'personal', entidadId: ctx.sub, categoria: 'Contrato' }); ui.toast('Contrato guardado en el legajo.'); } catch (e) { ui.toast(e.message, 'warn'); }
      });
      const cv = document.querySelector('#view input[data-cv]');
      if (cv) cv.addEventListener('change', async () => {
        if (!cv.files.length) return;
        try { await datos.subirArchivo(cv.files[0], { entidad: 'personal', entidadId: ctx.sub, categoria: 'CV' }); ui.toast('Currículum guardado en el legajo.'); } catch (e) { ui.toast(e.message, 'warn'); }
      });
    },
    acciones: Object.assign({}, SALUD.legales.acciones, {
      'registrar-egreso': (el, e, ctx) => registrarEgreso(ctx.sub),
      'deshacer-egreso': async (el, e, ctx) => {
        const p = datos.get('personal', ctx.sub);
        if (!(await ui.confirm({ title: 'Anular el egreso', message: `Se quitará el egreso del ${h.fecha(p.egreso)} y ${p.nombre} vuelve a figurar como activo/a.`, confirmLabel: 'Anular' }))) return;
        datos.update('personal', p.id, { egreso: '', motivoEgreso: '', preaviso: '', notasEgreso: '', novedades: (p.novedades || []).concat({ fecha: h.hoy(), tipo: 'Otra', detalle: `Se anuló el egreso registrado para el ${h.fecha(p.egreso)}` }) });
      },
      'generar-contrato': (el, e, ctx) => SALUD.legales.generar(ctx.sub, 'contrato'),
      'programar-vacaciones': (el, e, ctx) => SALUD.forms.vacaciones(ctx.sub),
      'editar-vacaciones': (el, e, ctx) => SALUD.forms.vacaciones(ctx.sub, Number(el.dataset.i)),
      nuevo: () => SALUD.forms.legajo(),
      editar: (el) => SALUD.forms.legajo(el.dataset.id),
      'editar-seccion': (el, e, ctx) => SALUD.forms.legajo(ctx.sub, el.dataset.seccion),
      imprimir: () => root.print(),
      foto: (el, e, ctx) => {
        const p = datos.get('personal', ctx.sub);
        if (!p.fotoId) return cambiarFoto(ctx.sub);
        ui.modal({
          title: 'Foto del legajo', size: 'narrow', noFooter: true,
          body: `<div class="foto-grande">${avatar(p, 'is-xl')}</div><div class="row mt" style="justify-content:center;gap:8px"><button type="button" class="btn btn-sm btn-primary" data-maction="cambiar">${icon('camera', 'i-sm')} Cambiar la foto</button><button type="button" class="btn btn-sm btn-ghost" data-maction="quitar">${icon('trash', 'i-sm')} Quitarla</button></div>`,
          onMount: (d) => h.pintarImagenes(d),
          onAction: { cambiar: () => { ui.close(); cambiarFoto(ctx.sub); }, quitar: () => quitarFoto(ctx.sub) }
        });
        return undefined;
      },
      emergencia: (el, e, ctx) => fichaEmergencia(datos.get('personal', ctx.sub)),
      'ir-ausencias': (el, e, ctx) => { e.preventDefault(); irAusencias(ctx); },
      sub: (el, e, ctx) => {
        const i = el.dataset.i != null ? Number(el.dataset.i) : null;
        const campo = el.dataset.campo;
        const p = datos.get('personal', ctx.sub);
        editarLista(ctx.sub, campo, i, listaDe(p, campo), CAMPOS[campo], { familia: 'familiar', contactos: 'contacto de emergencia', licencias: 'licencia', novedades: 'novedad' }[campo], campo === 'novedades' ? { fecha: h.hoy() } : campo === 'licencias' ? { desde: h.hoy(), tipo: 'Enfermedad' } : campo === 'contactos' ? { vinculo: 'Cónyuge' } : {});
      },
      'sub-borrar': async (el, e, ctx) => {
        if (!(await ui.confirm({ title: 'Quitar registro', message: 'Se quitará este registro del legajo.', confirmLabel: 'Quitar', danger: true }))) return;
        const p = datos.get('personal', ctx.sub);
        const campo = el.dataset.campo;
        const lista = listaDe(p, campo).slice();
        lista.splice(Number(el.dataset.i), 1);
        datos.update('personal', p.id, Object.assign({ [campo]: lista }, campo === 'contactos' ? { emergenciaNombre: '', emergenciaVinculo: '', emergenciaTelefono: '' } : {}));
      },
      'nueva-ausencia': (el, e, ctx) => formAusencia(ctx.sub, null),
      'editar-ausencia': (el, e, ctx) => formAusencia(ctx.sub, el.dataset.id),
      'borrar-ausencia': async (el) => {
        const a = datos.get('ausencias', el.dataset.id);
        const d = docDe(a.certificadoId);
        if (!(await ui.confirm({ title: 'Eliminar ausencia', message: d ? 'Se eliminará la ausencia y la foto de su certificado.' : 'Se eliminará la ausencia de la planilla.', confirmLabel: 'Eliminar', danger: true }))) return;
        datos.remove('ausencias', a.id);
        if (d) datos.eliminarArchivo(d).catch(() => {});
        ui.toast('Ausencia eliminada.');
      },
      'ver-cert': (el) => {
        const a = datos.get('ausencias', el.dataset.id);
        const d = a && docDe(a.certificadoId);
        if (d) h.verDocumento(d, { titulo: `Certificado · ${h.fecha(a.desde)}`, detalle: detalleCertificado(a) }).catch((ex) => ui.toast(ex.message, 'warn'));
      },
      'exportar-ausencias': (el, e, ctx) => {
        const p = datos.get('personal', ctx.sub);
        const salud = veSalud();
        const cab = ['Desde', 'Hasta', 'Días', 'Motivo', 'Justificada', 'Certificado'].concat(salud ? ['Profesional', 'Matrícula', 'Centro médico'] : []).concat(['Observaciones']);
        h.csv(`ausencias-${p.legajo}-${util.slug(p.apellido)}.csv`, [cab].concat(ausenciasDe(p.id).map((a) => [h.fecha(a.desde), h.fecha(a.hasta || a.desde), calc.diasAusencia(a), a.tipo, a.justificada ? 'Sí' : 'No', a.certificadoId || a.conCertificado ? 'Sí' : 'No'].concat(salud ? [a.medico || '', a.matricula || '', a.institucion || ''] : []).concat([a.observaciones || '']))));
      },
      'nuevo-recibo': (el, e, ctx) => SALUD.forms.recibo(null, { personalId: ctx.sub }),
      'editar-recibo': (el) => SALUD.forms.recibo(el.dataset.id),
      'borrar-recibo': (el) => SALUD.haberes.borrar(el.dataset.id),
      exportar: () => {
        const tasas = datos.config().haberes;
        const anio = h.hoy().slice(0, 4);
        const aus = datos.all('ausencias');
        h.csv('padron-del-personal.csv', [['Legajo', 'Apellido', 'Nombre', 'DNI', 'CUIL', 'Nacimiento', 'Puesto', 'Área', 'Modalidad', 'Convenio', 'Categoría', 'Ingreso', 'Egreso', 'Antigüedad', 'Remuneración bruta', 'Costo mensual estimado', 'Matrícula', 'Vence', 'Celular', 'Email', 'Domicilio', 'Localidad', `Días de ausencia ${anio}`, `Ausencias sin justificar ${anio}`]].concat(datos.all('personal').map((p) => {
          const r = calc.resumenAusencias(aus.filter((a) => a.personalId === p.id), anio);
          return [p.legajo, p.apellido, p.nombre, p.dni || '', util.fmtCuit(p.cuil || ''), p.nacimiento ? h.fecha(p.nacimiento) : '', p.puesto || '', h.nombre.unidad(p.area), p.modalidad || '', (rrhh.convenioDe(datos.db, p) || {}).nombre || '', p.categoria || '', h.fecha(p.ingreso), p.egreso ? h.fecha(p.egreso) : '', calc.antiguedad(p.ingreso, p.egreso || h.hoy()).texto, h.csvNum(p.basico), h.csvNum(esPrestador(p) ? p.basico : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas).costoTotal), p.matricula || '', p.matriculaVence ? h.fecha(p.matriculaVence) : '', p.celular || p.telefono || '', p.email || '', [p.domicilio, p.pisoDepto].filter(Boolean).join(', '), p.localidad || '', r.dias, r.sinJustificar];
        })));
      }
    }),
    cambios: Object.assign({}, SALUD.legales.cambios, {
      area: (el, e, ctx) => { ctx.state.area = el.value; ctx.render(); },
      modalidad: (el, e, ctx) => { ctx.state.modalidad = el.value; ctx.render(); },
      bajas: (el, e, ctx) => { ctx.state.bajas = el.checked; ctx.render(); },
      firmado: (el) => datos.update('recibos', el.dataset.id, { firmado: el.checked, firmadoEn: el.checked ? new Date().toISOString() : null }),
      justificada: (el) => datos.update('ausencias', el.dataset.id, { justificada: el.checked }),
      'aus-anio': (el, e, ctx) => { ctx.state.ausAnio = el.value; ctx.render(); },
      'aus-filtro': (el, e, ctx) => { ctx.state.ausFiltro = el.value; ctx.render(); }
    }),
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
