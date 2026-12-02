/* ==========================================================================
   Sistema de Gestión en Salud · Recursos humanos: convenios y plantillas
   ---------------------------------------------------------------------------
   · Convenios colectivos base de Sanidad (FATSA) y Comercio. Arrancan con
     los mínimos de la Ley de Contrato de Trabajo (vacaciones, licencias
     especiales, período de prueba), que un convenio solo puede mejorar, y
     se editan desde «Convenios y plantillas»: categorías y básicos, escala
     de vacaciones, licencias y adicionales según el texto vigente.
   · Plantillas legales (llamado de atención, apercibimiento, suspensión,
     sanción, intimación, notificación de vacaciones y contrato) con campos
     {{así}} que se completan con los datos del legajo. También editables.
   Los cambios del usuario se guardan en las colecciones «convenios» y
   «plantillas» con el mismo id que el original (o uno nuevo).
   Sirve en el navegador (SALUD.rrhh) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.rrhh = factory(root.SALUD.calculos);
  }
})(typeof self !== 'undefined' ? self : this, function (calc) {
  'use strict';

  const { fechas } = calc;
  const copia = (o) => JSON.parse(JSON.stringify(o));
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);

  /* ---------- Convenios ---------- */
  const LCT_VACACIONES = [{ desdeAnios: 0, dias: 14 }, { desdeAnios: 5, dias: 21 }, { desdeAnios: 10, dias: 28 }, { desdeAnios: 20, dias: 35 }];
  const LCT_LICENCIAS = [
    { tipo: 'Nacimiento de hijo/a', dias: 2, nota: 'Días corridos (LCT, art. 158)' },
    { tipo: 'Matrimonio', dias: 10, nota: 'Días corridos (LCT, art. 158)' },
    { tipo: 'Fallecimiento de cónyuge o conviviente, hijo/a o padres', dias: 3, nota: 'LCT, art. 158' },
    { tipo: 'Fallecimiento de hermano/a', dias: 1, nota: 'LCT, art. 158' },
    { tipo: 'Examen (enseñanza media o universitaria)', dias: 2, nota: 'Por examen, hasta 10 días por año (LCT, art. 158)' }
  ];
  const NOTA_BASE = 'Arranca con los mínimos de la Ley de Contrato de Trabajo, que el convenio solo puede mejorar. Verificá y completá categorías, básicos, adicionales y licencias con el texto vigente del convenio y sus últimos acuerdos.';
  const CAT_SANIDAD = ['Administrativo/a de 1.ª', 'Administrativo/a de 2.ª', 'Administrativo/a de 3.ª', 'Recepción', 'Enfermería profesional', 'Auxiliar de enfermería', 'Técnico/a', 'Mucama', 'Maestranza', 'Mantenimiento', 'Cocina'];
  const CAT_COMERCIO = ['Maestranza A', 'Maestranza B', 'Maestranza C', 'Administrativo A', 'Administrativo B', 'Administrativo C', 'Administrativo D', 'Administrativo E', 'Administrativo F', 'Cajero A', 'Cajero B', 'Cajero C', 'Vendedor A', 'Vendedor B', 'Vendedor C', 'Vendedor D'];
  const conv = (id, nombre, codigo, sindicato, ambito, categorias, fuente) => ({
    id, nombre, codigo, sindicato, ambito, fuente, base: true,
    categorias: categorias.map((n) => ({ nombre: n, basico: 0 })),
    vacaciones: copia(LCT_VACACIONES),
    licencias: copia(LCT_LICENCIAS),
    mesesPrueba: 6,
    antiguedad: '',
    notas: NOTA_BASE
  });
  const CONVENIOS_BASE = [
    conv('sanidad-122-75', 'Sanidad · CCT 122/75', 'CCT 122/75', 'FATSA', 'Clínicas, sanatorios y establecimientos de salud con internación.', CAT_SANIDAD, 'https://www2.sanidad.org.ar'),
    conv('sanidad-108-75', 'Sanidad · CCT 108/75', 'CCT 108/75', 'FATSA', 'Institutos médicos u odontológicos sin internación, laboratorios de análisis clínicos, diagnóstico por imágenes y otros establecimientos de salud sin internación.', CAT_SANIDAD, 'https://www2.sanidad.org.ar'),
    conv('sanidad-103-75', 'Sanidad · CCT 103/75', 'CCT 103/75', 'FATSA', 'Hospitales particulares. Su texto incluye al personal de cobranza de cuotas de planes de medicina prepaga.', CAT_SANIDAD, 'https://www2.sanidad.org.ar'),
    conv('sanidad-459-06', 'Sanidad · CCT 459/06', 'CCT 459/06', 'FATSA', 'Emergencias médicas, medicina domiciliaria y traslados sanitarios.', CAT_SANIDAD, 'https://www2.sanidad.org.ar'),
    conv('comercio-130-75', 'Comercio · CCT 130/75', 'CCT 130/75', 'FAECYS', 'Personal administrativo y de ventas encuadrado en comercio.', CAT_COMERCIO, 'https://www.faecys.org.ar')
  ];
  const SIN_CONVENIO = [{ id: 'fuera', nombre: 'Fuera de convenio', sinConvenio: true }, { id: 'no-aplica', nombre: 'No aplica (prestador de servicios)', sinConvenio: true }];

  /** Convenios vigentes: los base (con los cambios guardados) y los agregados. */
  function convenios(db) {
    const propios = L(db, 'convenios');
    const lista = CONVENIOS_BASE.map((b) => { const m = propios.find((x) => x.id === b.id); return m ? Object.assign(copia(b), m, { base: true }) : copia(b); });
    propios.filter((x) => !CONVENIOS_BASE.some((b) => b.id === x.id)).forEach((x) => lista.push(Object.assign({ categorias: [], vacaciones: copia(LCT_VACACIONES), licencias: copia(LCT_LICENCIAS), mesesPrueba: 6 }, x)));
    return lista.filter((c) => !c.eliminado);
  }
  /** Convenio de una persona (acepta el id o el nombre de legajos anteriores). */
  function convenioDe(db, p) {
    const v = String((p && p.convenio) || '');
    const todos = convenios(db).concat(SIN_CONVENIO);
    const directo = todos.find((c) => c.id === v || c.nombre === v);
    if (directo) return directo;
    const codigo = (v.match(/\d{3}\/\d{2}/) || [])[0];
    if (codigo) { const c = todos.find((x) => x.codigo && x.codigo.includes(codigo)); if (c) return c; }
    if (/fuera/i.test(v)) return SIN_CONVENIO[0];
    if (/no aplica/i.test(v) || /monotributo|honorarios/i.test((p && p.modalidad) || '')) return SIN_CONVENIO[1];
    return v ? { id: v, nombre: v, sinConvenio: true } : null;
  }
  const escalaVacaciones = (db, p) => { const c = convenioDe(db, p); return (c && c.vacaciones && c.vacaciones.length ? c.vacaciones : LCT_VACACIONES); };
  const diasVacaciones = (db, p, anio) => calc.diasVacaciones(p.ingreso, anio, escalaVacaciones(db, p));
  const mesesPrueba = (db, p) => { const c = convenioDe(db, p); return c && Number(c.mesesPrueba) > 0 ? Number(c.mesesPrueba) : 6; };
  function sumarMesesFecha(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const ult = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, ult)).padStart(2, '0')}`;
  }
  /** Último día del período de prueba (art. 92 bis LCT). */
  const finPrueba = (db, p) => (p && p.ingreso ? fechas.sumarDias(sumarMesesFecha(p.ingreso, mesesPrueba(db, p)), -1) : null);

  /** Límite de personas del mismo sector de vacaciones a la vez (1 si no se configuró otro). */
  const maxPorSector = (db, sector) => { const a = L(db, 'ajustes').find((x) => x.id === 'vacaciones'); const n = a && a.maxPorSector && Number(a.maxPorSector[sector]); return n > 0 ? n : 1; };

  /* ---------- Formatos para los documentos ---------- */
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const fechaLarga = (iso) => { if (!/^\d{4}-\d{2}-\d{2}/.test(String(iso || ''))) return ''; const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
  const miles = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fmtDni = (s) => { const d = String(s || '').replace(/\D/g, ''); return d ? miles(d) : ''; };
  const fmtCuit = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : d; };
  const plata = (n) => (Number(n) ? `$ ${Number(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}` : '');
  const NUMEROS = ['cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiún', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve', 'treinta'];
  const diasTexto = (n) => { n = Number(n) || 0; return `${n} (${NUMEROS[n] || n}) ${n === 1 ? 'día' : 'días'}`; };

  /** «LCT · tiempo indeterminado» → «por tiempo indeterminado». */
  function modalidadTexto(m) {
    const t = String(m || '').split('·').pop().trim().toLowerCase();
    if (/indeterminado/.test(t)) return 'por tiempo indeterminado';
    if (/prueba/.test(t)) return 'por tiempo indeterminado, con período de prueba';
    if (/plazo fijo/.test(t)) return 'a plazo fijo';
    if (/parcial/.test(t)) return 'a tiempo parcial';
    if (/eventual/.test(t)) return 'eventual';
    return t;
  }

  /* ---------- Plantillas ---------- */
  const CIERRE = 'Queda usted debidamente notificado/a.';
  const FACULTADES = 'La medida se aplica en ejercicio de las facultades disciplinarias previstas en los arts. 67 y 218 y siguientes de la Ley de Contrato de Trabajo{{convenio_texto}}.';
  const CUESTIONAR = 'Podrá cuestionarla dentro de los treinta (30) días de notificada (art. 67 de la Ley de Contrato de Trabajo).';
  const HECHOS = [{ name: 'fecha_hechos', label: 'Fecha de los hechos', type: 'date' }, { name: 'hechos', label: 'Qué pasó (hechos concretos, con lugar y hora si corresponde)', type: 'textarea', required: true, span: 2 }];
  const PLANTILLAS_BASE = [
    {
      id: 'llamado-atencion', nombre: 'Llamado de atención', tipo: 'Llamado de atención', clase: 'medida',
      descripcion: 'Advertencia por escrito, sin sanción. Queda en el legajo.',
      campos: [{ name: 'hechos', label: 'Qué pasó', type: 'textarea', required: true, span: 2 }],
      titulo: 'LLAMADO DE ATENCIÓN',
      cuerpo: `Por medio de la presente le comunicamos un llamado de atención por los siguientes hechos: {{hechos}}.

Le solicitamos ajustar su conducta a las pautas de la Empresa y a los deberes de diligencia y colaboración (arts. 62, 63 y 84 de la Ley de Contrato de Trabajo). Esta comunicación no constituye una sanción disciplinaria y se incorpora a su legajo.

${CIERRE}`
    },
    {
      id: 'apercibimiento', nombre: 'Apercibimiento', tipo: 'Apercibimiento', clase: 'medida',
      descripcion: 'Sanción disciplinaria leve, por escrito y con la causa.',
      campos: HECHOS,
      titulo: 'APERCIBIMIENTO',
      cuerpo: `Por medio de la presente le notificamos que se le aplica un APERCIBIMIENTO por los siguientes hechos, ocurridos el {{fecha_hechos}}: {{hechos}}.

${FACULTADES} Le hacemos saber que la reiteración de conductas como la descripta podrá dar lugar a sanciones más graves.

${CUESTIONAR}

${CIERRE}`
    },
    {
      id: 'suspension', nombre: 'Suspensión disciplinaria', tipo: 'Suspensión', clase: 'medida',
      descripcion: 'Días sin goce de haberes. Máximo 30 días en un año (art. 220 LCT).',
      campos: HECHOS.concat([{ name: 'dias', label: 'Días de suspensión', type: 'number', min: 1, max: 30, required: true }, { name: 'desde', label: 'Desde', type: 'date', required: true }]),
      titulo: 'SUSPENSIÓN DISCIPLINARIA',
      cuerpo: `Por medio de la presente le notificamos que se le aplica una SUSPENSIÓN DISCIPLINARIA de {{dias_texto}}, sin goce de haberes, por los siguientes hechos, ocurridos el {{fecha_hechos}}: {{hechos}}.

La suspensión se cumplirá desde el {{desde}} hasta el {{hasta}}, inclusive, y deberá reintegrarse a sus tareas el {{reintegro}}.

${FACULTADES.replace('arts. 67 y 218 y siguientes', 'arts. 67, 218, 219 y 220')} ${CUESTIONAR}

${CIERRE}`
    },
    {
      id: 'sancion', nombre: 'Sanción disciplinaria', tipo: 'Sanción', clase: 'medida',
      descripcion: 'Otra sanción, describiendo la medida que se aplica.',
      campos: HECHOS.concat([{ name: 'medida', label: 'Sanción que se aplica', required: true, span: 2 }]),
      titulo: 'SANCIÓN DISCIPLINARIA',
      cuerpo: `Por medio de la presente le notificamos que, por los hechos ocurridos el {{fecha_hechos}} que se detallan a continuación, se le aplica la siguiente sanción: {{medida}}.

Hechos: {{hechos}}.

${FACULTADES} ${CUESTIONAR}

${CIERRE}`
    },
    {
      id: 'intimacion', nombre: 'Intimación por inasistencias', tipo: 'Intimación', clase: 'notificacion',
      descripcion: 'Intima a justificar faltas sin aviso y a retomar tareas (art. 244 LCT).',
      campos: [{ name: 'fechas_ausencia', label: 'Días de las inasistencias', required: true, span: 2 }, { name: 'plazo_horas', label: 'Plazo (horas)', type: 'number', min: 24, max: 96 }],
      titulo: 'INTIMACIÓN',
      cuerpo: `Atento a sus inasistencias de los días {{fechas_ausencia}}, sin aviso ni justificación hasta la fecha, lo/la intimamos para que dentro de las {{plazo_horas}} horas de recibida la presente justifique dichas inasistencias y se reintegre a sus tareas habituales, bajo apercibimiento de considerar su conducta como abandono de trabajo (art. 244 de la Ley de Contrato de Trabajo).

${CIERRE}`
    },
    {
      id: 'vacaciones', nombre: 'Notificación de vacaciones', tipo: 'Notificación de vacaciones', clase: 'notificacion',
      descripcion: 'Aviso por escrito con 45 días de anticipación (art. 154 LCT).',
      campos: [{ name: 'periodo', label: 'Período vacacional (año)' }, { name: 'dias', label: 'Días corridos', type: 'number', min: 1, required: true }, { name: 'desde', label: 'Desde', type: 'date', required: true }],
      titulo: 'NOTIFICACIÓN DE VACACIONES',
      cuerpo: `Le notificamos que su licencia anual ordinaria correspondiente al período {{periodo}}, de {{dias}} días corridos, se otorgará desde el {{desde}} hasta el {{hasta}}, inclusive, y deberá reintegrarse a sus tareas el {{reintegro}}.

Esta comunicación se realiza con la anticipación prevista en el art. 154 de la Ley de Contrato de Trabajo. La remuneración de las vacaciones se abonará al comienzo de la licencia (art. 155 de la misma ley).

${CIERRE}`
    },
    {
      id: 'contrato', nombre: 'Contrato de trabajo (modelo)', tipo: 'Contrato', clase: 'contrato',
      descripcion: 'Modelo con los datos del legajo para revisar con el asesor legal y firmar.',
      campos: [{ name: 'fecha_inicio', label: 'Fecha de inicio', type: 'date', required: true }, { name: 'lugar_trabajo', label: 'Lugar de trabajo', span: 2 }],
      titulo: 'CONTRATO DE TRABAJO',
      cuerpo: `Entre {{razon_social}}, CUIT {{empresa_cuit}}, con domicilio en {{empresa_domicilio}}, en adelante «la Empresa», y {{nombre}}, DNI {{dni}}, CUIL {{cuil}}, con domicilio en {{domicilio}}, en adelante «el/la Trabajador/a», se celebra el presente contrato de trabajo, que se regirá por la Ley de Contrato de Trabajo n.º 20.744, el convenio colectivo aplicable ({{convenio}}) y las siguientes cláusulas:

PRIMERA. Tareas. El/la Trabajador/a se desempeñará como {{puesto}}, en el sector {{sector}}, con la categoría {{categoria}}, a partir del {{fecha_inicio}}.

SEGUNDA. Modalidad y carga horaria. La contratación es {{modalidad}}, con una carga horaria de {{carga_horaria}} horas semanales, distribuidas según la organización de turnos de la Empresa y dentro de los límites legales y del convenio.

TERCERA. Remuneración. Percibirá una remuneración mensual bruta de {{remuneracion}}, que se actualizará según las escalas del convenio aplicable, con los aportes y contribuciones de ley.

CUARTA. Período de prueba. Las partes acuerdan un período de prueba de {{meses_prueba}} meses, conforme al art. 92 bis de la Ley de Contrato de Trabajo.

QUINTA. Lugar de trabajo. Prestará tareas en {{lugar_trabajo}}.

SEXTA. Confidencialidad. Se compromete a guardar reserva sobre la información de la Empresa, de sus afiliados y de los pacientes, en especial sobre los datos de salud, que son datos sensibles protegidos por la Ley 25.326. Esta obligación continúa después de terminado el contrato.

SÉPTIMA. Domicilios. Las partes constituyen domicilio en los indicados, donde serán válidas todas las notificaciones.

En prueba de conformidad se firman dos ejemplares de un mismo tenor, en {{lugar}}, el {{fecha}}.`
    }
  ];

  /** Plantillas vigentes: las base (con los cambios guardados) y las nuevas. */
  function plantillas(db) {
    const propias = L(db, 'plantillas');
    const lista = PLANTILLAS_BASE.map((b) => { const m = propias.find((x) => x.id === b.id); return m ? Object.assign(copia(b), m, { base: true, campos: b.campos }) : copia(b); });
    propias.filter((x) => !PLANTILLAS_BASE.some((b) => b.id === x.id)).forEach((x) => lista.push(Object.assign({ clase: 'notificacion', campos: [{ name: 'hechos', label: 'Detalle', type: 'textarea', span: 2 }] }, x)));
    return lista.filter((t) => !t.eliminado);
  }
  const plantilla = (db, id) => plantillas(db).find((t) => t.id === id) || null;

  /** Datos para completar una plantilla: empresa, legajo y los campos cargados. */
  function contexto(db, p, valores = {}) {
    const e = (db.config && db.config.empresa) || {};
    const c = convenioDe(db, p);
    const v = Object.assign({}, valores);
    const dias = Number(v.dias) || 0;
    if (v.desde && dias) {
      v.hasta = v.hasta || fechas.sumarDias(v.desde, dias - 1);
      v.reintegro = fechas.sumarDias(v.hasta, 1);
    }
    const out = {
      empresa: e.nombre || '', razon_social: e.razonSocial || e.nombre || '', empresa_cuit: fmtCuit(e.cuit), empresa_domicilio: e.domicilio || '',
      nombre: `${p.nombre || ''} ${p.apellido || ''}`.trim(), apellido: p.apellido || '', dni: fmtDni(p.dni), cuil: fmtCuit(p.cuil), legajo: p.legajo || '',
      puesto: p.puesto || '', sector: p.sector || '', categoria: p.categoria || '', convenio: c ? c.nombre : '', ingreso: fechaLarga(p.ingreso),
      domicilio: [p.domicilio, p.pisoDepto, p.localidad, p.provincia].filter(Boolean).join(', '),
      modalidad: modalidadTexto(p.modalidad), carga_horaria: p.cargaHoraria || '', remuneracion: plata(p.basico), meses_prueba: mesesPrueba(db, p),
      convenio_texto: c && !c.sinConvenio ? ` y en el convenio colectivo aplicable (${c.nombre})` : '',
      lugar: v.lugar || 'Ciudad Autónoma de Buenos Aires', fecha: fechaLarga(v.fecha || fechas.hoy())
    };
    Object.keys(v).forEach((k) => {
      if (k === 'lugar' || k === 'fecha') return;
      const x = v[k];
      out[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? fechaLarga(x) : x == null ? '' : String(x);
    });
    if (dias) out.dias_texto = diasTexto(dias);
    return out;
  }
  /** Completa una plantilla: { titulo, parrafos } (los campos vacíos quedan como «______»). */
  function completar(t, ctx) {
    const llenar = (s) => String(s || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (ctx[k] != null && String(ctx[k]).trim() !== '' ? String(ctx[k]) : '______'));
    return { titulo: llenar(t.titulo), parrafos: llenar(t.cuerpo).split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, ' ').replace(/\.\./g, '.').trim()).filter(Boolean) };
  }
  /** Campos que admite una plantilla, para mostrar la ayuda en el editor. */
  const CAMPOS_COMUNES = ['empresa', 'razon_social', 'empresa_cuit', 'empresa_domicilio', 'nombre', 'apellido', 'dni', 'cuil', 'legajo', 'puesto', 'sector', 'categoria', 'convenio', 'ingreso', 'domicilio', 'modalidad', 'carga_horaria', 'remuneracion', 'meses_prueba', 'lugar', 'fecha'];

  return {
    LCT_VACACIONES, LCT_LICENCIAS, CONVENIOS_BASE, SIN_CONVENIO, PLANTILLAS_BASE, CAMPOS_COMUNES,
    convenios, convenioDe, escalaVacaciones, diasVacaciones, mesesPrueba, finPrueba, maxPorSector,
    plantillas, plantilla, contexto, completar, fechaLarga, diasTexto
  };
});
