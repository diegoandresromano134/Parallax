/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Autorizaciones (Prestacional)
   ---------------------------------------------------------------------------
   Dos pestañas:

   1. Auditoría IA (#autorizaciones) · «humano en el medio»
      Un motor de IA lee la foto de cada orden médica y la clasifica:
        · Verde:    rutina que cruza bien con el PMO → se autoriza sola.
        · Rojo:     no cubierta o con falta de pago → se rechaza sola.
        · Amarillo: alta complejidad, medicación oncológica o foto dudosa →
                    va a la bandeja y decide una persona (la autorizadora).
      Pantalla:
        · Arriba, tres contadores del día (autorizadas, pendientes, rechazadas).
        · La bandeja de casos amarillos. Al abrir uno, la consola se parte
          50/50: la foto original con zoom a la izquierda, y lo que leyó la IA a
          la derecha, editable, con los campos de confianza baja marcados.
        · Aprobar solo se habilita cuando la lista «Antes de aprobar» está
          completa.
        · Abajo, el historial de solo lectura (lo que resolvió la IA y lo que
          resolvió auditoría, con las correcciones hechas a mano).
      Los casos son DE DEMOSTRACIÓN: salen de cargarDatosPendientes() y
      cargarHistorial(). Son el único punto a reemplazar para conectar la
      consola con datos reales (ver el final del archivo).

   2. Mesa de entradas (#autorizaciones-entradas)
      Los pedidos reales que llegan desde la App, el mostrador, los
      prestadores y el asistente telefónico (colección «autorizaciones»).
      Auditoría los aprueba (con vigencia), los observa o los rechaza; el
      afiliado ve el estado en la App y el asistente telefónico lo informa.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, datos, h } = SALUD;
  const A = SALUD.atencion;
  const fx = SALUD.calculos.fechas;
  const esc = h.esc;

  /* ======================================================================
     1. Configuración
     ====================================================================== */

  /** Debajo de este valor, un campo es «de confianza baja» y la auditora tiene que revisarlo. */
  const UMBRAL_CONFIANZA = 0.8;
  /** Vigencia de una orden médica desde que se emite. */
  const VIGENCIA_DIAS = 30;
  /** Tamaño de la imagen de la orden (las fotos de demostración miden 800 × 1100). */
  const HOJA = { ancho: 800, alto: 1100 };
  const ZOOM = { min: 0.2, max: 6, paso: 1.25 };

  /** Campos que extrae la IA, en el orden del formulario. */
  const CAMPOS = [
    { id: 'diagnostico', label: 'Diagnóstico', tipo: 'text', placeholder: 'Diagnóstico y código CIE-10' },
    { id: 'codigo', label: 'Código de prestación', tipo: 'text', placeholder: 'Código del nomenclador', teclado: 'numeric' },
    { id: 'fecha', label: 'Fecha de la orden', tipo: 'date' },
    { id: 'dni', label: 'DNI del afiliado', tipo: 'text', placeholder: 'Solo números', teclado: 'numeric' }
  ];

  /** Nomenclador de ejemplo. En producción sale del nomenclador vigente de cada plan. */
  const NOMENCLADOR = {
    990301: 'Medicación oncológica · provisión e infusión',
    340201: 'Resonancia magnética de rodilla',
    340105: 'Tomografía computada de tórax con contraste',
    110402: 'Colecistectomía laparoscópica',
    170630: 'Cinecoronariografía con angioplastia y stent',
    250110: 'Kinesiología · sesión de rehabilitación'
  };

  const SEMAFORO = {
    verde: 'Autorizada',
    amarillo: 'Pendiente de revisión',
    rojo: 'Rechazada',
    espera: 'Esperando al afiliado'
  };

  const MOTIVOS_RECHAZO = [
    'Práctica no cubierta por el PMO ni por el plan',
    'Orden ilegible o incompleta',
    'Orden vencida',
    'Los datos no corresponden al afiliado',
    'Falta de pago (cobertura suspendida)',
    'Corresponde otra vía (internación o urgencia)',
    'Otro'
  ];
  const PEDIDOS_INFO = [
    'Una foto más nítida, sin reflejos',
    'La orden completa (que se vean la firma y el sello)',
    'Una orden con fecha actualizada',
    'Resumen de historia clínica',
    'Estudios previos',
    'Presupuesto del prestador'
  ];

  /* ---------- Formatos ---------- */
  /** «Hace m minutos», sin salir del día de hoy (de madrugada, los horarios de la demostración se comprimen). */
  const haceMin = (m) => {
    const inicio = new Date(); inicio.setHours(0, 0, 0, 0);
    const delDia = (Date.now() - inicio.getTime()) / 60000;
    return new Date(Date.now() - m * Math.min(1, Math.max(0.02, (delDia - 2) / 260)) * 60000).toISOString();
  };
  const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const dniTexto = (d) => dig(d).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const pct = (c) => `${Math.round(c * 100)} %`;
  const hora = (iso) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const hace = (iso) => {
    const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
    if (m < 60) return `hace ${m} min`;
    return `hace ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  };
  const fechaCorta = (iso) => { const [y, m, d] = String(iso).split('-'); return d ? `${d}/${m}/${y}` : String(iso || ''); };
  const textoValor = (id, v) => (id === 'dni' ? dniTexto(v) : id === 'fecha' ? fechaCorta(v) : String(v || ''));
  const dudoso = (campo) => campo.confianza < UMBRAL_CONFIANZA;
  const confianzaMedia = (caso) => CAMPOS.reduce((s, c) => s + caso.campos[c.id].confianza, 0) / CAMPOS.length;
  const camposDudosos = (caso) => CAMPOS.filter((c) => dudoso(caso.campos[c.id]));
  const puedeDecidir = () => datos.escribe('autorizaciones');

  /* ======================================================================
     2. Datos de demostración
     ====================================================================== */

  /**
   * «Foto» de una orden médica en SVG, para la demostración: recetario con
   * membrete, letra manuscrita, firma y sello. Puede salir torcida, movida o
   * con un reflejo, como las fotos reales.
   * En producción, en su lugar va la URL de la foto que subió el afiliado.
   */
  function fotoOrden(o) {
    const x = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const MANO = `font-family="'Segoe Script','Bradley Hand','Brush Script MT','Comic Sans MS',cursive" font-style="italic" fill="#1f3a8f"`;
    const IMP = `font-family="Georgia,'Times New Roman',serif" fill="#26302d"`;
    const borrosa = o.calidad === 'borrosa';
    const s = Object.assign({ x: 120, y: 952, giro: -4 }, o.sello || {});
    const lineas = o.lineas.map((l, i) => `<text x="120" y="${525 + i * 56}" font-size="30" ${MANO}>${x(l)}</text>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${HOJA.ancho}" height="${HOJA.alto}" viewBox="0 0 800 1100">
  <defs>
    <filter id="sombra" x="-5%" y="-5%" width="110%" height="110%"><feDropShadow dx="0" dy="6" stdDeviation="9" flood-opacity=".45"/></filter>
    ${borrosa ? '<filter id="movida"><feGaussianBlur stdDeviation="1.8"/></filter>' : ''}
    <radialGradient id="luz" cx="35%" cy="25%" r="85%"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${borrosa ? 0.4 : 0.16}"/></radialGradient>
    <radialGradient id="reflejo"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".55" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="1100" fill="#3b3531"/>
  <g transform="rotate(${o.giro || 0} 400 550)"${borrosa ? ' filter="url(#movida)"' : ''}>
    <rect x="28" y="24" width="744" height="1052" rx="4" fill="#fbf9f2" filter="url(#sombra)"/>
    <text x="80" y="98" font-size="30" font-weight="700" ${IMP}>${x(o.medico)}</text>
    <text x="80" y="128" font-size="17" ${IMP}>${x(o.especialidad)} · ${x(o.matricula)}</text>
    <text x="80" y="152" font-size="14" opacity=".75" ${IMP}>${x(o.direccion)}</text>
    <line x1="80" y1="172" x2="720" y2="172" stroke="#26302d" stroke-width="1.5"/>
    <text x="80" y="232" font-size="18" ${IMP}>Paciente:</text>
    <text x="190" y="234" font-size="30" ${MANO}>${x(o.paciente)}</text>
    <text x="80" y="292" font-size="18" ${IMP}>DNI:</text>
    <text x="150" y="294" font-size="31" ${MANO}>${x(o.dni)}</text>
    <text x="80" y="348" font-size="18" ${IMP}>Cobertura:</text>
    <text x="200" y="350" font-size="26" ${MANO}>${x(o.cobertura)}</text>
    <text x="80" y="446" font-size="56" font-weight="700" ${MANO}>Rp/</text>
    ${lineas}
    ${o.codigo ? `<text x="120" y="692" font-size="28" ${MANO}>Cód. ${x(o.codigo)}</text>` : ''}
    <text x="80" y="792" font-size="18" ${IMP}>Dx:</text>
    <text x="130" y="794" font-size="28" ${MANO}>${x(o.diagnostico)}</text>
    <text x="700" y="902" font-size="30" text-anchor="end" ${MANO}>${x(o.fecha)}</text>
    ${o.mancha ? '<ellipse cx="689" cy="891" rx="19" ry="16" fill="#1f3a8f" opacity=".62"/><ellipse cx="701" cy="899" rx="7" ry="5" fill="#1f3a8f" opacity=".45"/>' : ''}
    <path d="M190 1000c18-46 40-50 32-4s26-34 48-14 18 34 42-6 38-12 58 6c12 10 30-8 54-16" fill="none" stroke="#1f3a8f" stroke-width="2.6" stroke-linecap="round"/>
    <g transform="rotate(${s.giro} ${s.x + 165} ${s.y + 37})" opacity=".72">
      <rect x="${s.x}" y="${s.y}" width="330" height="74" rx="6" fill="none" stroke="#2546a8" stroke-width="2.5"/>
      <text x="${s.x + 165}" y="${s.y + 32}" font-size="19" font-weight="700" text-anchor="middle" font-family="Arial,sans-serif" fill="#2546a8">${x(o.medico)}</text>
      <text x="${s.x + 165}" y="${s.y + 56}" font-size="15" text-anchor="middle" font-family="Arial,sans-serif" fill="#2546a8">${x(o.especialidad)} · ${x(o.matricula)}</text>
    </g>
    <text x="80" y="1050" font-size="13" opacity=".6" ${IMP}>Receta válida por 30 días desde su emisión.</text>
  </g>
  <rect width="800" height="1100" fill="url(#luz)"/>
  ${o.reflejo ? `<ellipse cx="${o.reflejo.x}" cy="${o.reflejo.y}" rx="${o.reflejo.rx || 240}" ry="${o.reflejo.ry || 110}" fill="url(#reflejo)"/>` : ''}
</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  /** Dónde está cada dato en la foto (fracciones del ancho y del alto): el visor lo marca y hace zoom ahí. */
  const REGION = {
    dni: { x: 0.17, y: 0.238, w: 0.3, h: 0.05 },
    codigo: { x: 0.13, y: 0.603, w: 0.32, h: 0.048 },
    codigoInferido: { x: 0.13, y: 0.44, w: 0.76, h: 0.17 },
    diagnostico: { x: 0.09, y: 0.69, w: 0.82, h: 0.05 },
    fecha: { x: 0.64, y: 0.788, w: 0.27, h: 0.048 }
  };

  /**
   * Casos amarillos: lo que la IA leyó y derivó a una persona.
   * DATOS DE DEMOSTRACIÓN (hardcodeados). Para conectar la consola, esta
   * función tiene que devolver lo mismo desde el servidor.
   * Cada caso: { id, numero, recibidaEn, origen, urgente, afiliado, practica,
   *   motivo, motivoDetalle, imagen, campos: { diagnostico | codigo | fecha | dni:
   *   { valor, confianza (0 a 1), nota?, region } }, controles?: [texto] }
   */
  function cargarDatosPendientes() {
    const hoy = h.hoy();
    const minutos = haceMin;
    const dia = (n) => fx.sumarDias(hoy, -n);
    const enReceta = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
    const unAnioAntes = (iso) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;
    const cobertura = (plan) => `${((datos.config().empresa || {}).nombre || 'Prepaga').slice(0, 22)} · ${plan}`;
    return [
      {
        id: 'aia-1842', numero: 'AUT-1842', recibidaEn: minutos(38), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Laura Fernández', dni: '30111222', numero: 'AF-010233', plan: 'Génesis 310' },
        practica: 'Trastuzumab 440 mg EV · 6 ciclos cada 21 días',
        motivo: 'Medicación oncológica',
        motivoDetalle: 'La lectura es buena, pero la medicación oncológica siempre la valida una persona: tiene cobertura del 100 % (PMO) y es de alto costo.',
        imagen: fotoOrden({ medico: 'Dra. Paula Méndez', especialidad: 'Oncología clínica', matricula: 'M.N. 98.410', direccion: 'Av. Córdoba 2350 · CABA', paciente: 'Laura Fernández', dni: '30.111.222', cobertura: cobertura('Génesis 310'), lineas: ['Trastuzumab 440 mg EV', 'Carga 8 mg/kg, luego 6 mg/kg', '6 ciclos cada 21 días'], codigo: '990301', diagnostico: 'Ca. de mama HER2 + (C50.9)', fecha: enReceta(dia(2)), giro: -0.8 }),
        campos: {
          diagnostico: { valor: 'Carcinoma de mama HER2 positivo (C50.9)', confianza: 0.94, region: REGION.diagnostico },
          codigo: { valor: '990301', confianza: 0.9, region: REGION.codigo },
          fecha: { valor: dia(2), confianza: 0.97, region: REGION.fecha },
          dni: { valor: '30111222', confianza: 0.96, region: REGION.dni }
        },
        controles: ['El esquema y la dosis corresponden al diagnóstico', 'La indica una médica con especialidad en oncología']
      },
      {
        id: 'aia-1845', numero: 'AUT-1845', recibidaEn: minutos(64), origen: 'WhatsApp', urgente: false,
        afiliado: { nombre: 'Jorge Benítez', dni: '27845903', numero: 'AF-008871', plan: 'Génesis 210' },
        practica: 'Resonancia magnética de rodilla derecha con contraste',
        motivo: 'Alta complejidad',
        motivoDetalle: 'Diagnóstico por imágenes de alta complejidad. Además, la fecha tiene una mancha: si el año fuera 2025, la orden estaría vencida.',
        imagen: fotoOrden({ medico: 'Dr. Hernán Quiroga', especialidad: 'Traumatología', matricula: 'M.N. 120.334', direccion: 'Av. Rivadavia 4870 · CABA', paciente: 'Jorge Benítez', dni: '27.845.903', cobertura: cobertura('Génesis 210'), lineas: ['RMN de rodilla derecha', 'con contraste (gadolinio)', 'Dolor y bloqueo articular, 3 semanas'], diagnostico: 'Lesión meniscal (S83.2)', fecha: enReceta(dia(6)), mancha: true, giro: 1.1 }),
        campos: {
          diagnostico: { valor: 'Desgarro de menisco (S83.2)', confianza: 0.91, region: REGION.diagnostico },
          codigo: { valor: '340201', confianza: 0.72, nota: 'La orden no trae el código: lo deduje de «RMN de rodilla derecha con contraste».', region: REGION.codigoInferido },
          fecha: { valor: unAnioAntes(dia(6)), confianza: 0.58, nota: 'Una mancha de tinta tapa el último dígito del año: leí «25», pero puede ser «26».', region: REGION.fecha },
          dni: { valor: '27845903', confianza: 0.96, region: REGION.dni }
        }
      },
      {
        id: 'aia-1849', numero: 'AUT-1849', recibidaEn: minutos(81), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Marta Giménez', dni: '14336981', numero: 'AF-002114', plan: 'Génesis 410' },
        practica: 'Colecistectomía laparoscópica programada · internación 24 h',
        motivo: 'Cirugía programada',
        motivoDetalle: 'Cirugía con internación: la autoriza una persona. Además, la IA no está segura de la palabra del diagnóstico.',
        imagen: fotoOrden({ medico: 'Dr. Gustavo Ferrari', especialidad: 'Cirugía general', matricula: 'M.N. 76.552', direccion: 'Sanatorio del Parque · Mendoza 3001', paciente: 'Marta Giménez', dni: '14.336.981', cobertura: cobertura('Génesis 410'), lineas: ['Colecistectomía laparoscópica', 'Internación 24 h', 'Prequirúrgicos al día'], codigo: '110402', diagnostico: 'Litiasis vesicular sintomática', fecha: enReceta(dia(4)), giro: -0.5 }),
        campos: {
          diagnostico: { valor: 'Lipidosis vesicular (K82.4)', confianza: 0.57, nota: 'Letra poco clara: «litiasis» o «lipidosis». Cambia el código CIE-10 (K80.2 o K82.4).', region: REGION.diagnostico },
          codigo: { valor: '110402', confianza: 0.88, region: REGION.codigo },
          fecha: { valor: dia(4), confianza: 0.93, region: REGION.fecha },
          dni: { valor: '14336981', confianza: 0.91, region: REGION.dni }
        },
        controles: ['El prestador es de cartilla para cirugía laparoscópica']
      },
      {
        id: 'aia-1851', numero: 'AUT-1851', recibidaEn: minutos(22), origen: 'Prestador', urgente: true,
        afiliado: { nombre: 'Ricardo Sosa', dni: '22917405', numero: 'AF-004590', plan: 'Génesis 310' },
        practica: 'Cinecoronariografía y eventual angioplastia con stent',
        motivo: 'Alta complejidad · urgente',
        motivoDetalle: 'Hemodinamia marcada como urgente por el médico. La IA no está segura del DNI: si no coincide con el afiliado, no se puede aprobar.',
        imagen: fotoOrden({ medico: 'Dra. Silvia Arce', especialidad: 'Cardiología intervencionista', matricula: 'M.N. 101.267', direccion: 'Instituto Cardiovascular · Av. Pueyrredón 1640', paciente: 'Ricardo Sosa', dni: '22.917.405', cobertura: cobertura('Génesis 310'), lineas: ['Cinecoronariografía', 'y eventual angioplastia con stent', 'URGENTE · angor progresivo'], codigo: '170630', diagnostico: 'Enf. coronaria (I25.1)', fecha: enReceta(dia(0)), giro: 0.6 }),
        campos: {
          diagnostico: { valor: 'Enfermedad coronaria aterosclerótica (I25.1)', confianza: 0.9, region: REGION.diagnostico },
          codigo: { valor: '170630', confianza: 0.86, region: REGION.codigo },
          fecha: { valor: dia(0), confianza: 0.95, region: REGION.fecha },
          dni: { valor: '22917450', confianza: 0.61, nota: 'Los dos últimos dígitos son ambiguos: «05» o «50».', region: REGION.dni }
        },
        controles: ['La urgencia está justificada en la orden']
      },
      {
        id: 'aia-1853', numero: 'AUT-1853', recibidaEn: minutos(97), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Valentina Ruiz', dni: '41208776', numero: 'AF-011902', plan: 'Génesis 110' },
        practica: 'Kinesiología · 20 sesiones',
        motivo: 'Foto dudosa',
        motivoDetalle: 'La foto está movida y tiene un reflejo sobre el código: 4 campos con confianza baja. Si no se lee bien, pedí una foto nueva.',
        imagen: fotoOrden({ medico: 'Dr. Martín Lagos', especialidad: 'Traumatología', matricula: 'M.N. 88.903', direccion: 'Consultorios Belgrano · Cabildo 2245', paciente: 'Valentina Ruiz', dni: '41.208.776', cobertura: cobertura('Génesis 110'), lineas: ['Kinesiología', '20 sesiones', 'Fisiokinesioterapia lumbar'], codigo: '250110', diagnostico: 'Lumbalgia c/ radiculopatía (M51.1)', fecha: enReceta(dia(3)), calidad: 'borrosa', giro: 2.6, reflejo: { x: 250, y: 690, rx: 250, ry: 105 } }),
        campos: {
          diagnostico: { valor: 'Lumbalgia con radiculopatía (M51.1)', confianza: 0.69, nota: 'La foto está movida: «radiculopatía» se lee a medias.', region: REGION.diagnostico },
          codigo: { valor: '250118', confianza: 0.55, nota: 'Hay un reflejo sobre el código: el último dígito puede ser 0 u 8.', region: REGION.codigo },
          fecha: { valor: dia(3), confianza: 0.74, nota: 'Foto movida en la zona de la fecha.', region: REGION.fecha },
          dni: { valor: '41208776', confianza: 0.52, nota: 'Foto movida: confirmalo contra la imagen.', region: REGION.dni }
        }
      },
      {
        id: 'aia-1858', numero: 'AUT-1858', recibidaEn: minutos(12), origen: 'Mostrador', urgente: false,
        afiliado: { nombre: 'Andrés Molina', dni: '33560118', numero: 'AF-007345', plan: 'Génesis 210' },
        practica: 'Tomografía computada de tórax con contraste',
        motivo: 'Orden posiblemente vencida',
        motivoDetalle: 'Alta complejidad, y la orden tiene 34 días (la vigencia es de 30). Si la fecha está bien leída, hace falta una orden nueva.',
        imagen: fotoOrden({ medico: 'Dra. Carolina Paz', especialidad: 'Neumonología', matricula: 'M.N. 112.078', direccion: 'Hospital Privado · Av. Santa Fe 3290', paciente: 'Andrés Molina', dni: '33.560.118', cobertura: cobertura('Génesis 210'), lineas: ['TC de tórax con contraste', 'Control de nódulo pulmonar', 'Comparar con estudio previo'], codigo: '340105', diagnostico: 'Nódulo pulmonar en estudio (R91)', fecha: enReceta(dia(34)), giro: -1.2 }),
        campos: {
          diagnostico: { valor: 'Nódulo pulmonar en estudio (R91)', confianza: 0.89, region: REGION.diagnostico },
          codigo: { valor: '340105', confianza: 0.9, region: REGION.codigo },
          fecha: { valor: dia(34), confianza: 0.93, region: REGION.fecha },
          dni: { valor: '33560118', confianza: 0.95, region: REGION.dni }
        }
      }
    ];
  }

  /**
   * Lo que la IA resolvió sola en el día (verdes y rojas). DATOS DE DEMOSTRACIÓN.
   * Cada registro: { id, numero, en, afiliado, dni, practica, diagnostico,
   *   semaforo: 'verde' | 'rojo' | 'espera', resolvio: 'ia' | 'humano', confianza, detalle }
   */
  function cargarHistorial() {
    const minutos = haceMin;
    const r = (n, m, afiliado, dni, practica, diagnostico, semaforo, confianza, detalle) => ({ id: `aia-h${n}`, numero: `AUT-${n}`, en: minutos(m), afiliado, dni, practica, diagnostico, semaforo, resolvio: 'ia', confianza, detalle });
    return [
      r(1857, 18, 'Sofía Herrera', '38771204', 'TSH y T4 libre', 'Hipotiroidismo (E03.9)', 'verde', 0.98, 'Laboratorio de rutina · PMO'),
      r(1855, 31, 'Miguel Ángel Ortiz', '20554317', 'Consulta nutricional', 'Obesidad (E66.9)', 'rojo', 0.95, 'Orden vencida: emitida hace 47 días (vigencia 30)'),
      r(1854, 44, 'Lucía Romero', '36118902', 'Fonoaudiología · 8 sesiones', 'Trastorno de la pronunciación (F80.0)', 'verde', 0.93, 'Dentro del tope anual del plan'),
      r(1852, 63, 'Graciela Núñez', '16903448', 'Mamografía bilateral', 'Control (Z12.3)', 'verde', 0.97, 'Prevención · PMO'),
      r(1850, 79, 'Pablo Acosta', '29337610', 'Depilación láser', 'Sin diagnóstico', 'rojo', 0.96, 'No cubierta: práctica estética'),
      r(1848, 92, 'Daniela Vega', '32450981', 'Ecografía tiroidea', 'Nódulo tiroideo (E04.1)', 'verde', 0.94, 'Diagnóstico por imágenes de baja complejidad · PMO'),
      r(1847, 108, 'Ernesto Molina', '12884503', 'Vacuna antigripal', 'Inmunización (Z25.1)', 'verde', 0.99, 'Calendario de vacunación · PMO'),
      r(1846, 121, 'Carla Benítez', '35902377', 'Papanicolaou y colposcopía', 'Control (Z12.4)', 'verde', 0.96, 'Prevención · PMO'),
      r(1844, 140, 'Héctor Luna', '17550832', 'Resonancia de columna lumbar', 'Lumbalgia (M54.5)', 'rojo', 0.97, 'Falta de pago: 3 cuotas adeudadas, cobertura suspendida'),
      r(1843, 156, 'Rosa Martínez', '11240776', 'Insulina glargina 100 UI/ml · 3 lapiceras', 'Diabetes tipo 2 (E11.9)', 'verde', 0.95, 'Diabetes: cobertura del 100 % (Ley 23.753)'),
      r(1841, 171, 'Federico Ríos', '31667045', 'Electrocardiograma', 'Dolor en el pecho (R07.4)', 'verde', 0.98, 'Rutina · PMO'),
      r(1840, 188, 'Ana Paula Sosa', '40122586', 'Radiografía de tórax frente', 'Tos (R05)', 'verde', 0.97, 'Rutina · PMO'),
      r(1839, 203, 'Gabriel Torres', '25980114', 'Toxina botulínica (fines estéticos)', 'Sin diagnóstico', 'rojo', 0.94, 'No cubierta: práctica estética'),
      r(1838, 219, 'Julieta Medina', '37805233', 'Consulta con cardiología', 'Hipertensión (I10)', 'verde', 0.99, 'Consulta con especialista · PMO'),
      r(1837, 236, 'Norberto Álvarez', '13662918', 'Ecografía abdominal', 'Dolor abdominal (R10.4)', 'verde', 0.96, 'Diagnóstico por imágenes de baja complejidad · PMO'),
      r(1836, 251, 'Camila Ponce', '39004128', 'Hemograma, glucemia y perfil lipídico', 'Control (Z00.0)', 'verde', 0.99, 'Laboratorio de rutina · PMO')
    ];
  }

  /* ======================================================================
     3. Estado de la consola (en memoria, mientras dura la sesión)
     ====================================================================== */
  let consola = null;
  function estado() {
    if (!consola) consola = { pendientes: cargarDatosPendientes(), historial: cargarHistorial() };
    return consola;
  }
  /** Urgentes primero; después, los que más esperan. */
  const ordenar = (l) => l.slice().sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.recibidaEn).localeCompare(String(b.recibidaEn)));
  const casoAbierto = (st) => (st.casoId ? estado().pendientes.find((x) => x.id === st.casoId) || null : null);

  /** Lo que la auditora va cambiando en cada caso (sobrevive a los re-render). */
  function trabajo(st, caso) {
    st.trabajo = st.trabajo || {};
    if (!st.trabajo[caso.id]) st.trabajo[caso.id] = { valores: {}, confirmados: {}, controles: {}, notas: '' };
    return st.trabajo[caso.id];
  }
  const valores = (caso, w) => CAMPOS.reduce((o, c) => Object.assign(o, { [c.id]: w.valores[c.id] != null ? w.valores[c.id] : caso.campos[c.id].valor }), {});
  const normal = (id, v) => (id === 'dni' || id === 'codigo' ? dig(v) : String(v == null ? '' : v).trim());
  const corregido = (caso, w, id) => w.valores[id] != null && normal(id, w.valores[id]) !== normal(id, caso.campos[id].valor);
  const revisado = (caso, w, id) => !!w.confirmados[id] || corregido(caso, w, id);

  /* ======================================================================
     4. Reglas antes de aprobar (el «humano en el medio»)
     ====================================================================== */
  /**
   * Valida lo que quedó en el formulario y arma la lista «Antes de aprobar».
   * Aprobar se habilita solo si todo está en orden:
   *   · cada campo de confianza baja fue confirmado o corregido a mano;
   *   · el DNI coincide con el del afiliado; la orden está vigente;
   *   · el código existe en el nomenclador; hay diagnóstico;
   *   · los controles propios del caso (p. ej. oncología) están tildados.
   */
  function revisar(caso, w) {
    const v = valores(caso, w);
    const hoy = h.hoy();
    const err = {};
    err.diagnostico = String(v.diagnostico).trim().length < 4 ? 'Escribí el diagnóstico.' : '';
    const nom = NOMENCLADOR[dig(v.codigo)] || null;
    err.codigo = !dig(v.codigo) ? 'Falta el código.' : !nom ? 'Ese código no está en el nomenclador del plan.' : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.fecha || '')) err.fecha = 'Fecha inválida.';
    else {
      const d = fx.dias(v.fecha, hoy);
      err.fecha = d < 0 ? 'La fecha es posterior a hoy.' : d > VIGENCIA_DIAS ? `Orden vencida: tiene ${d} días (la vigencia es de ${VIGENCIA_DIAS}).` : '';
    }
    err.dni = dig(v.dni).length < 7 ? 'DNI incompleto.' : dig(v.dni) !== dig(caso.afiliado.dni) ? `No coincide con el DNI del afiliado (${dniTexto(caso.afiliado.dni)}).` : '';
    const dudosos = camposDudosos(caso);
    const listos = dudosos.filter((c) => revisado(caso, w, c.id));
    const lista = [
      { ok: listos.length === dudosos.length, texto: dudosos.length ? `Campos con confianza baja revisados (${listos.length} de ${dudosos.length})` : 'La IA leyó todos los campos con confianza alta' },
      { ok: !err.dni, texto: 'El DNI coincide con el del afiliado' },
      { ok: !err.fecha, texto: `Orden vigente (hasta ${VIGENCIA_DIAS} días)` },
      { ok: !err.codigo, texto: nom ? `Código válido: ${nom}` : 'Código de prestación válido' },
      { ok: !err.diagnostico, texto: 'Diagnóstico completo' }
    ].concat((caso.controles || []).map((t, i) => ({ ok: !!w.controles[i], texto: t, control: i })));
    return { err, nom, lista, puedeAprobar: lista.every((x) => x.ok) };
  }

  /* ======================================================================
     5. Visor de la orden: zoom, desplazamiento, rotación y marcas de la IA
     ====================================================================== */
  // Se manipula el DOM directo (sin re-render) para que el zoom sea fluido.
  // La transformación usa el centro de la hoja: pantalla = centro + (x, y) + giro · zoom · punto.
  function aplicarVisor(st, animar) {
    const hoja = document.getElementById('au-hoja');
    if (!hoja || !st.visor) return;
    const v = st.visor;
    hoja.classList.toggle('is-animada', !!animar);
    hoja.style.transform = `translate(${v.x}px, ${v.y}px) rotate(${v.r}deg) scale(${v.z})`;
    const n = document.getElementById('au-zoom-n');
    if (n) n.textContent = `${Math.round(v.z * 100)} %`;
  }
  /** Zoom para que la orden entre entera en el visor. */
  function zoomAjuste(st) {
    const l = document.getElementById('au-lienzo');
    if (!l) return 1;
    const acostada = Math.abs(st.visor.r % 180) === 90;
    const w = acostada ? HOJA.alto : HOJA.ancho;
    const alto = acostada ? HOJA.ancho : HOJA.alto;
    return Math.max(ZOOM.min, Math.min((l.clientWidth - 32) / w, (l.clientHeight - 32) / alto));
  }
  function ajustar(st, animar) { Object.assign(st.visor, { z: zoomAjuste(st), x: 0, y: 0 }); aplicarVisor(st, animar); }
  /** Zoom manteniendo quieto el punto (cx, cy), medido desde el centro del visor. */
  function zoomEn(st, factor, cx = 0, cy = 0, animar = false) {
    const v = st.visor;
    const z = Math.min(ZOOM.max, Math.max(ZOOM.min, v.z * factor));
    const k = z / v.z;
    Object.assign(v, { x: cx - k * (cx - v.x), y: cy - k * (cy - v.y), z });
    aplicarVisor(st, animar);
  }
  /** Lleva el visor a la zona donde la IA leyó el dato y la agranda. */
  function ubicar(st, region) {
    const l = document.getElementById('au-lienzo');
    if (!l || !region) return;
    const v = st.visor;
    const p = { x: (region.x + region.w / 2 - 0.5) * HOJA.ancho, y: (region.y + region.h / 2 - 0.5) * HOJA.alto };
    const z = Math.min(3, Math.max(zoomAjuste(st), Math.min((l.clientWidth * 0.85) / (region.w * HOJA.ancho), (l.clientHeight * 0.45) / (region.h * HOJA.alto))));
    const a = (v.r * Math.PI) / 180;
    Object.assign(v, { z, x: -z * (p.x * Math.cos(a) - p.y * Math.sin(a)), y: -z * (p.x * Math.sin(a) + p.y * Math.cos(a)) });
    aplicarVisor(st, true);
  }
  /** Resalta en la foto la zona de un campo (al pasar el mouse o al escribir en él). */
  function marcarRegion(id) {
    document.querySelectorAll('.au-region').forEach((r) => r.classList.toggle('is-activa', r.dataset.region === id));
  }

  /* ======================================================================
     6. Pantalla de la consola
     ====================================================================== */
  const punto = (tono) => `<span class="au-punto is-${tono}" aria-hidden="true"></span>`;

  /** Sección 1: tres contadores del día. Cada tarjeta lleva a su lista. */
  function tarjetas(s) {
    const cuenta = (sem, quien) => s.historial.filter((x) => x.semaforo === sem && (!quien || x.resolvio === quien)).length;
    const urgentes = s.pendientes.filter((x) => x.urgente).length;
    const enEspera = cuenta('espera');
    const tarjeta = (tono, label, n, detalle, attrs) => `<button type="button" class="au-kpi is-${tono}" ${attrs}>
        <span class="au-kpi-cab">${punto(tono)}${esc(label)}</span>
        <strong class="au-kpi-n">${n}</strong>
        <span class="au-kpi-det">${esc(detalle)}</span>
      </button>`;
    const dia = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<p class="au-eyebrow">Hoy · ${esc(dia)}</p>
      <div class="au-kpis">
        ${tarjeta('verde', 'Autorizadas', cuenta('verde'), `${cuenta('verde', 'ia')} automáticas · ${cuenta('verde', 'humano')} por auditoría`, 'data-action="filtro-hist" data-f="verde"')}
        ${tarjeta('amarillo', 'Pendientes de revisión', s.pendientes.length, [urgentes ? `${urgentes} urgente${urgentes > 1 ? 's' : ''}` : 'Sin urgentes', enEspera ? `${enEspera} esperando al afiliado` : ''].filter(Boolean).join(' · '), 'data-action="ir-bandeja"')}
        ${tarjeta('rojo', 'Rechazadas', cuenta('rojo'), `${cuenta('rojo', 'ia')} automáticas · ${cuenta('rojo', 'humano')} por auditoría`, 'data-action="filtro-hist" data-f="rojo"')}
      </div>`;
  }

  /** Bandeja: la fila de casos amarillos (cuando no hay ninguno abierto). */
  function bandeja(pend) {
    if (!pend.length) {
      return `<div class="au-vacia">${icon('check-circle', 'i-lg')}<div><strong>Bandeja al día</strong><p>No quedan casos para revisar. Los nuevos amarillos aparecen acá.</p></div></div>`;
    }
    return `<ol class="au-cola">${pend.map((p) => {
      const n = camposDudosos(p).length;
      const c = confianzaMedia(p);
      return `<li><button type="button" class="au-caso" data-action="abrir" data-id="${esc(p.id)}">
          <span class="au-caso-hora"><strong>${hora(p.recibidaEn)}</strong><small>${hace(p.recibidaEn)}</small></span>
          <span class="au-caso-quien"><strong>${esc(p.afiliado.nombre)}</strong><small>DNI ${dniTexto(p.afiliado.dni)} · ${esc(p.afiliado.plan)}</small></span>
          <span class="au-caso-que"><strong>${esc(p.practica)}</strong><small>${punto('amarillo')}${esc(p.motivo)}${p.urgente ? ` · <b class="au-urgente">Urgente</b>` : ''}</small></span>
          <span class="au-caso-ia"><span class="au-barra" aria-hidden="true"><span style="width:${Math.round(c * 100)}%"></span></span><small>Lectura ${pct(c)} · ${n ? `${n} campo${n > 1 ? 's' : ''} dudoso${n > 1 ? 's' : ''}` : 'sin campos dudosos'}</small></span>
          <span class="au-caso-ir">Revisar ${icon('chevron-right', 'i-sm')}</span>
        </button></li>`;
    }).join('')}</ol>`;
  }

  /** Franja de casos sobre la pantalla partida: para saltar de un caso a otro sin volver. */
  function franja(pend, caso) {
    const i = pend.findIndex((x) => x.id === caso.id);
    return `<div class="au-franja">
      <button type="button" class="btn btn-sm btn-ghost" data-action="cerrar" title="Volver a la bandeja (Esc)">${icon('chevron-left', 'i-sm')} Bandeja</button>
      <ol class="au-chips">${pend.map((p) => `<li><button type="button" class="au-chip${p.id === caso.id ? ' is-on' : ''}" data-action="abrir" data-id="${esc(p.id)}"${p.id === caso.id ? ' aria-current="true"' : ''}>${punto('amarillo')}${esc(p.afiliado.nombre.split(' ').slice(-1)[0])}<small>${esc(p.motivo)}</small>${p.urgente ? '<b class="au-urgente">!</b>' : ''}</button></li>`).join('')}</ol>
      <span class="au-pos">Caso ${i + 1} de ${pend.length}</span>
      ${ui.iconBtn('anterior', 'chevron-left', 'Caso anterior (K)')}${ui.iconBtn('siguiente', 'chevron-right', 'Caso siguiente (J)')}
    </div>`;
  }

  /** Columna izquierda: la foto original con zoom y las marcas de dónde leyó la IA. */
  function visorHTML(caso, st) {
    const marcas = st.marcas !== false;
    const regiones = CAMPOS.map((c) => {
      const f = caso.campos[c.id];
      const r = f.region;
      if (!r) return '';
      return `<div class="au-region${dudoso(f) ? ' is-dudosa' : ''}" data-region="${c.id}" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%"><span>${esc(c.label)} · ${pct(f.confianza)}</span></div>`;
    }).join('');
    return `<section class="au-visor" aria-label="Orden médica original">
      <div class="au-visor-barra">
        ${ui.iconBtn('zoom-menos', 'zoom-out', 'Alejar (−)')}
        <span class="au-zoom-n" id="au-zoom-n" aria-live="polite">100 %</span>
        ${ui.iconBtn('zoom-mas', 'zoom-in', 'Acercar (+)')}
        <button type="button" class="btn btn-sm btn-ghost" data-action="ajustar" title="Ver la orden entera (0)">${icon('maximize', 'i-sm')} Ajustar</button>
        <button type="button" class="btn btn-sm btn-ghost" data-action="real" title="Tamaño real">1:1</button>
        ${ui.iconBtn('rotar', 'rotate', 'Rotar 90°')}
        <button type="button" class="btn btn-sm btn-ghost au-marcas" data-action="marcas" aria-pressed="${marcas}" title="Mostrar u ocultar dónde leyó la IA">${icon('scan', 'i-sm')} Marcas IA</button>
      </div>
      <div class="au-visor-lienzo" id="au-lienzo" tabindex="0" aria-label="Foto de la orden. Ctrl + rueda para zoom, arrastrá para moverla.">
        <div class="au-visor-hoja${marcas ? '' : ' sin-marcas'}" id="au-hoja" style="width:${HOJA.ancho}px;height:${HOJA.alto}px;margin:-${HOJA.alto / 2}px 0 0 -${HOJA.ancho / 2}px">
          <img src="${caso.imagen}" alt="Foto de la orden médica de ${esc(caso.afiliado.nombre)}" draggable="false">
          ${regiones}
        </div>
      </div>
      <p class="au-visor-pie">${icon('camera', 'i-sm')} Enviada por ${esc(caso.origen)} a las ${hora(caso.recibidaEn)} · Ctrl + rueda o pellizco: zoom · arrastrá para mover · doble clic: acercar</p>
    </section>`;
  }

  function clasesCampo(caso, id, w, r) {
    const f = caso.campos[id];
    return [dudoso(f) ? (revisado(caso, w, id) ? 'is-revisado' : 'is-dudoso') : '', corregido(caso, w, id) ? 'is-corregido' : '', r.err[id] ? 'is-error' : ''].filter(Boolean).join(' ');
  }
  /** Debajo de cada campo: la nota de la IA, el error de validación y si se corrigió a mano. */
  function estadoCampo(caso, id, w, r) {
    const f = caso.campos[id];
    const partes = [];
    if (f.nota) partes.push(`<p class="au-nota">${icon('sparkles', 'i-xs')}<span>${esc(f.nota)}</span></p>`);
    if (id === 'codigo' && r.nom) partes.push(`<p class="au-ok">${icon('check', 'i-xs')}<span>${esc(r.nom)}</span></p>`);
    if (r.err[id]) partes.push(`<p class="au-error">${icon('alert', 'i-xs')}<span>${esc(r.err[id])}</span></p>`);
    if (corregido(caso, w, id)) partes.push(`<p class="au-corregido">${icon('edit', 'i-xs')}<span>Corregido a mano · la IA leyó «${esc(textoValor(id, f.valor))}»</span> <button type="button" class="au-link" data-action="restaurar" data-campo="${id}">Volver a la lectura</button></p>`);
    return partes.join('');
  }
  function botonConfirmar(caso, id, w) {
    if (corregido(caso, w, id)) return `${icon('edit', 'i-sm')} Corregido`;
    return `${icon('check', 'i-sm')} ${w.confirmados[id] ? 'Confirmado' : 'Confirmar'}`;
  }
  function campoHTML(caso, c, w, r, soloVer) {
    const f = caso.campos[c.id];
    const v = valores(caso, w)[c.id];
    const bajo = dudoso(f);
    return `<div class="au-campo ${clasesCampo(caso, c.id, w, r)}" id="au-campo-${c.id}" data-campo="${c.id}">
      <div class="au-campo-cab">
        <label for="au-in-${c.id}">${esc(c.label)}</label>
        <span class="au-conf${bajo ? ' is-baja' : ''}" title="Confianza de la lectura de la IA">${bajo ? icon('alert', 'i-xs') : ''}${pct(f.confianza)}${bajo ? ' · baja' : ''}</span>
        ${f.region ? `<button type="button" class="au-link au-ubicar" data-action="ubicar" data-campo="${c.id}" title="Ver dónde lo leyó en la orden">${icon('eye', 'i-xs')} Ver en la orden</button>` : ''}
      </div>
      <div class="au-campo-ctl">
        <input class="input" id="au-in-${c.id}" type="${c.tipo}" value="${esc(v)}" data-input="campo-${c.id}" data-campo="${c.id}"${c.teclado ? ` inputmode="${c.teclado}"` : ''}${c.placeholder ? ` placeholder="${esc(c.placeholder)}"` : ''} aria-describedby="au-estado-${c.id}"${soloVer ? ' readonly' : ''} autocomplete="off">
        ${bajo && !soloVer ? `<button type="button" class="btn btn-sm au-confirmar" data-action="confirmar" data-campo="${c.id}" aria-pressed="${revisado(caso, w, c.id)}"${corregido(caso, w, c.id) ? ' disabled' : ''}>${botonConfirmar(caso, c.id, w)}</button>` : ''}
      </div>
      <div class="au-campo-estado" id="au-estado-${c.id}">${estadoCampo(caso, c.id, w, r)}</div>
    </div>`;
  }
  function checklist(r, soloVer) {
    return `<p class="au-check-tit">Antes de aprobar</p>
      <ul class="au-check-lista">${r.lista.map((x) => `<li class="${x.ok ? 'is-ok' : ''}">${x.control != null
        ? `<label><input type="checkbox" data-change="control" data-i="${x.control}"${x.ok ? ' checked' : ''}${soloVer ? ' disabled' : ''}><span>${esc(x.texto)}</span></label>`
        : `${icon(x.ok ? 'check-circle' : 'clock', 'i-sm')}<span>${esc(x.texto)}</span>`}</li>`).join('')}</ul>`;
  }

  /** Columna derecha: datos del pedido, lectura de la IA editable, lista de control y acciones. */
  function lecturaHTML(caso, st) {
    const w = trabajo(st, caso);
    const r = revisar(caso, w);
    const soloVer = !puedeDecidir();
    const c = confianzaMedia(caso);
    const n = camposDudosos(caso).length;
    return `<section class="au-lectura" aria-label="Lectura de la IA y decisión">
      <header class="au-lectura-cab">
        <div>
          <p class="au-num">${esc(caso.numero)} · ${esc(caso.origen)} · ${hora(caso.recibidaEn)} (${hace(caso.recibidaEn)})</p>
          <h3>${esc(caso.afiliado.nombre)}${caso.urgente ? ' <b class="au-urgente">Urgente</b>' : ''}</h3>
          <p class="au-sub">${esc(caso.afiliado.numero)} · ${esc(caso.afiliado.plan)} · DNI ${dniTexto(caso.afiliado.dni)}</p>
        </div>
      </header>
      <div class="au-practica"><span>Práctica pedida</span><strong>${esc(caso.practica)}</strong></div>
      <div class="au-motivo">${icon('alert', 'i-sm')}<div><strong>Por qué la revisa una persona: ${esc(caso.motivo)}</strong><p>${esc(caso.motivoDetalle)}</p></div></div>
      <div class="au-confianza">
        <span>${icon('sparkles', 'i-sm')} Lectura de la IA</span>
        <span class="au-barra" aria-hidden="true"><span style="width:${Math.round(c * 100)}%"></span></span>
        <strong>${pct(c)}</strong>
        <small>${n ? `${n} campo${n > 1 ? 's' : ''} con confianza baja (menos de ${pct(UMBRAL_CONFIANZA)})` : 'Todos los campos con confianza alta'}</small>
      </div>
      <div class="au-campos" role="group" aria-label="Datos que leyó la IA">${CAMPOS.map((cp) => campoHTML(caso, cp, w, r, soloVer)).join('')}</div>
      <label class="au-notas"><span>Notas de auditoría <small>(opcional, quedan en el registro)</small></span>
        <textarea class="textarea" id="au-notas" rows="2" data-input="notas" placeholder="Por ejemplo: se habló con el prestador…"${soloVer ? ' readonly' : ''}>${esc(w.notas)}</textarea></label>
      <div class="au-check" id="au-check">${checklist(r, soloVer)}</div>
      <div class="au-acciones">
        ${soloVer ? `<p class="au-solover">${icon('lock', 'i-sm')} Tu rol ve la consola en solo lectura.</p>` : ''}
        <button type="button" class="au-btn au-btn-aprobar" data-action="aprobar"${r.puedeAprobar && !soloVer ? '' : ' disabled'} aria-describedby="au-check">${icon('check', 'i-sm')} Aprobar práctica <kbd>A</kbd></button>
        <button type="button" class="au-btn au-btn-rechazar" data-action="rechazar"${soloVer ? ' disabled' : ''}>${icon('x', 'i-sm')} Rechazar <kbd>R</kbd></button>
        <button type="button" class="au-btn au-btn-info" data-action="pedir-info"${soloVer ? ' disabled' : ''}>${icon('camera', 'i-sm')} Solicitar nueva foto / Más info <kbd>F</kbd></button>
      </div>
    </section>`;
  }

  /** Actualiza validaciones y lista de control sin re-renderizar (así no se pierde el foco al escribir). */
  function refrescar(st) {
    const caso = casoAbierto(st);
    if (!caso) return;
    const w = trabajo(st, caso);
    const r = revisar(caso, w);
    CAMPOS.forEach((c) => {
      const el = document.getElementById(`au-campo-${c.id}`);
      if (!el) return;
      el.className = `au-campo ${clasesCampo(caso, c.id, w, r)}`;
      document.getElementById(`au-estado-${c.id}`).innerHTML = estadoCampo(caso, c.id, w, r);
      const b = el.querySelector('.au-confirmar');
      if (b) { b.innerHTML = botonConfirmar(caso, c.id, w); b.disabled = corregido(caso, w, c.id); b.setAttribute('aria-pressed', String(revisado(caso, w, c.id))); }
    });
    const ck = document.getElementById('au-check');
    if (ck) ck.innerHTML = checklist(r, !puedeDecidir());
    const ap = document.querySelector('.au-btn-aprobar');
    if (ap) ap.disabled = !r.puedeAprobar || !puedeDecidir();
  }

  /** Historial de solo lectura: lo resuelto por la IA y por auditoría. */
  function historialHTML(s, st) {
    const f = st.hist || 'todas';
    const n = (sem) => s.historial.filter((x) => x.semaforo === sem).length;
    const filtros = [['todas', 'Todas', s.historial.length], ['verde', 'Autorizadas', n('verde')], ['rojo', 'Rechazadas', n('rojo')], ['espera', 'Esperando al afiliado', n('espera')]];
    const filas = s.historial.filter((x) => f === 'todas' || x.semaforo === f).slice().sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return `<section class="au-historial" id="au-historial" aria-label="Historial del día">
      <header class="au-seccion-cab"><div><h2>Historial del día</h2><p>Lo que la IA resolvió sola (verde y rojo) y lo que decidió auditoría. Solo lectura.</p></div></header>
      <div class="au-filtros" role="group" aria-label="Filtrar el historial">${filtros.map(([k, t, c]) => `<button type="button" class="au-filtro${f === k ? ' is-on' : ''}" data-action="filtro-hist" data-f="${k}" aria-pressed="${f === k}">${k !== 'todas' ? punto(k) : ''}${esc(t)} <span>${c}</span></button>`).join('')}</div>
      ${ui.table({
        cols: [
          { label: 'Hora', cell: (x) => `<span class="mono">${hora(x.en)}</span><span class="sub-line">${esc(x.numero)}</span>` },
          { label: 'Afiliado', primary: true, cell: (x) => `<strong>${esc(x.afiliado)}</strong><span class="sub-line">DNI ${dniTexto(x.dni)}</span>` },
          { label: 'Práctica', cell: (x) => `${esc(x.practica)}<span class="sub-line">${esc(x.diagnostico || '')}</span>` },
          { label: 'Resultado', cell: (x) => `<span class="au-resultado">${punto(x.semaforo)}${esc(SEMAFORO[x.semaforo])}</span>` },
          { label: 'Resolvió', cell: (x) => (x.resolvio === 'ia'
            ? `<span class="au-quien">${icon('sparkles', 'i-sm')} IA automática</span><span class="sub-line">Confianza ${pct(x.confianza)}</span>`
            : `<span class="au-quien is-humano">${icon('user-check', 'i-sm')} ${esc(x.por)}</span><span class="sub-line">${x.correcciones.length ? `${x.correcciones.length} corrección${x.correcciones.length > 1 ? 'es' : ''}: ${esc(x.correcciones.map((c) => `${c.campo} «${c.ia}» → «${c.final}»`).join(' · '))}` : 'Sin correcciones a la lectura'}</span>`) },
          { label: 'Detalle', cell: (x) => `${esc(x.motivo ? `${x.motivo}. ` : '')}${esc(x.detalle || '')}${x.notas ? `<span class="sub-line">Nota: ${esc(x.notas)}</span>` : ''}` }
        ],
        rows: filas,
        empty: 'No hay casos con ese filtro.',
        emptyIcon: 'history'
      })}
    </section>`;
  }

  function consolaHTML(ctx) {
    const st = ctx.state;
    const s = estado();
    const pend = ordenar(s.pendientes);
    const caso = casoAbierto(st);
    if (!caso) st.casoId = null;
    return `<div class="au">
      ${tarjetas(s)}
      <section class="au-consola" id="au-consola" aria-label="Bandeja de auditoría">
        <header class="au-seccion-cab">
          <div><h2>Bandeja de auditoría</h2><p>${punto('amarillo')}Casos que la IA derivó a una persona: alta complejidad, medicación oncológica o fotos dudosas.${datos.modo === 'servidor' ? ' <strong>Casos de ejemplo:</strong> la lectura automática todavía no está conectada a esta consola.' : ''}</p></div>
          <p class="au-atajos" aria-label="Atajos de teclado"><kbd>A</kbd> aprobar · <kbd>R</kbd> rechazar · <kbd>F</kbd> pedir foto · <kbd>J</kbd>/<kbd>K</kbd> casos · <kbd>+</kbd>/<kbd>−</kbd> zoom · <kbd>Esc</kbd> volver</p>
        </header>
        ${caso ? `${franja(pend, caso)}<div class="au-split">${visorHTML(caso, st)}${lecturaHTML(caso, st)}</div>` : bandeja(pend)}
      </section>
      ${historialHTML(s, st)}
    </div>`;
  }

  /* ======================================================================
     7. Decisiones
     ====================================================================== */
  /**
   * Cierra el caso: lo pasa al historial con la decisión, quién la tomó y las
   * correcciones hechas a la lectura de la IA (sirven de auditoría y para
   * mejorar el motor). Después abre el próximo caso de la bandeja.
   * Para conectarla: acá va el POST al servidor con este mismo registro.
   */
  function cerrarCaso(ctx, caso, resultado, extra = {}) {
    const s = estado();
    const st = ctx.state;
    const w = trabajo(st, caso);
    const v = valores(caso, w);
    const correcciones = CAMPOS.filter((c) => corregido(caso, w, c.id)).map((c) => ({ campo: c.label, ia: textoValor(c.id, caso.campos[c.id].valor), final: textoValor(c.id, v[c.id]) }));
    s.historial.push({
      id: caso.id, numero: caso.numero, en: new Date().toISOString(), afiliado: caso.afiliado.nombre, dni: caso.afiliado.dni,
      practica: caso.practica, diagnostico: v.diagnostico, semaforo: resultado, resolvio: 'humano',
      por: (datos.usuario && (datos.usuario.nombre || datos.usuario.usuario)) || 'Auditoría', confianza: confianzaMedia(caso),
      correcciones, motivo: extra.motivo || '', detalle: extra.detalle || '', notas: w.notas.trim()
    });
    s.pendientes = s.pendientes.filter((x) => x.id !== caso.id);
    delete st.trabajo[caso.id];
    const sig = ordenar(s.pendientes)[0];
    st.casoId = sig ? sig.id : null;
    st.visor = null;
    const que = { verde: 'autorizada', rojo: 'rechazada', espera: 'en espera: se le pidió más información al afiliado' }[resultado];
    ui.toast(`${caso.numero} ${que}. ${sig ? 'Sigue el próximo caso.' : 'La bandeja quedó al día.'}`);
    ctx.render();
    mostrarConsola();
  }
  /** Lleva la consola a la vista si quedó arriba de la pantalla. */
  function mostrarConsola() {
    const c = document.getElementById('au-consola');
    if (c && c.getBoundingClientRect().top < 0) c.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function rechazar(ctx, caso) {
    ui.modal({
      title: 'Rechazar la autorización',
      sub: `${esc(caso.numero)} · ${esc(caso.practica)} · ${esc(caso.afiliado.nombre)}`,
      size: 'narrow',
      danger: true,
      submitLabel: 'Rechazar',
      body: ui.form([
        { name: 'motivo', label: 'Motivo', type: 'select', required: true, placeholder: 'Elegí el motivo', options: MOTIVOS_RECHAZO },
        { name: 'detalle', label: 'Explicación para el afiliado', type: 'textarea', required: true, placeholder: 'Qué pasó y qué puede hacer (lo ve en la App)', span: 2 }
      ]),
      onSubmit: (v) => {
        if (String(v.detalle || '').trim().length < 10) { ui.toast('Explicale al afiliado el motivo (al menos 10 caracteres).', 'warn'); return false; }
        cerrarCaso(ctx, caso, 'rojo', { motivo: v.motivo, detalle: v.detalle.trim() });
        return undefined;
      }
    });
  }

  function pedirInfo(ctx, caso) {
    const sugerido = caso.campos && camposDudosos(caso).length >= 3 ? ['Una foto más nítida, sin reflejos'] : revisar(caso, trabajo(ctx.state, caso)).err.fecha ? ['Una orden con fecha actualizada'] : [];
    ui.modal({
      title: 'Solicitar nueva foto o más información',
      sub: `${esc(caso.numero)} · ${esc(caso.afiliado.nombre)}. El caso queda en espera hasta que responda.`,
      size: 'narrow',
      submitLabel: 'Enviar pedido',
      body: ui.form([
        { name: 'pedidos', label: 'Qué necesitamos', type: 'checks', options: PEDIDOS_INFO },
        { name: 'mensaje', label: 'Mensaje para el afiliado (opcional)', type: 'textarea', placeholder: 'Se suma a la lista de arriba', span: 2 },
        { name: 'canal', label: 'Por dónde se lo pedimos', type: 'select', options: ['App y WhatsApp', 'App y email', 'Solo la App'] }
      ], { pedidos: sugerido, canal: 'App y WhatsApp' }),
      onSubmit: (v) => {
        const pedidos = v.pedidos || [];
        if (!pedidos.length && !String(v.mensaje || '').trim()) { ui.toast('Marcá qué necesitás o escribí un mensaje.', 'warn'); return false; }
        cerrarCaso(ctx, caso, 'espera', { motivo: `Pedido por ${v.canal}`, detalle: [pedidos.join(', '), String(v.mensaje || '').trim()].filter(Boolean).join('. ') });
        return undefined;
      }
    });
  }

  function abrir(ctx, id) {
    ctx.state.casoId = id;
    ctx.state.visor = null;
    ctx.render();
    mostrarConsola();
  }
  function moverCaso(ctx, paso) {
    const pend = ordenar(estado().pendientes);
    if (!pend.length) return;
    const i = pend.findIndex((x) => x.id === ctx.state.casoId);
    abrir(ctx, pend[(i + paso + pend.length) % pend.length].id);
  }

  /* ======================================================================
     8. Mesa de entradas: pedidos reales de la App, el mostrador, los
        prestadores y el asistente telefónico (colección «autorizaciones»)
     ====================================================================== */
  const prestador = (id) => { const p = id && datos.get('prestadores', id); return p ? p.nombreFantasia || p.razonSocial : ''; };
  const badgeMesa = (x) => { const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente; return ui.badge(e.nombre, e.tono); };
  const ABIERTAS = ['pendiente', 'en_auditoria', 'observada'];

  function resolverMesa(x, estadoNuevo) {
    const titulos = { en_auditoria: 'Pasar a auditoría médica', aprobada: 'Aprobar la autorización', observada: 'Observar: pedir lo que falta', rechazada: 'Rechazar la autorización' };
    const campos = estadoNuevo === 'aprobada' ? [{ name: 'vence', label: 'Vigente hasta', type: 'date', required: true }] : estadoNuevo === 'en_auditoria' ? [] : [{ name: 'observacion', label: estadoNuevo === 'observada' ? 'Qué falta (lo ve el afiliado)' : 'Motivo (lo ve el afiliado)', type: 'textarea', required: true }];
    const aplicar = (v = {}) => {
      const ahora = new Date().toISOString();
      datos.update('autorizaciones', x.id, { estado: estadoNuevo, vence: estadoNuevo === 'aprobada' ? v.vence : x.vence || null, observacion: v.observacion != null ? v.observacion : estadoNuevo === 'aprobada' ? '' : x.observacion, resueltaEn: ['aprobada', 'rechazada'].includes(estadoNuevo) ? ahora : x.resueltaEn, historial: (x.historial || []).concat([{ estado: estadoNuevo, en: ahora, por: datos.usuario.nombre || datos.usuario.usuario }]) });
      ui.toast(`${x.numero}: ${A.ESTADOS_AUT[estadoNuevo].nombre.toLowerCase()}.`);
    };
    if (!campos.length) return aplicar();
    return ui.modal({ title: titulos[estadoNuevo], sub: `${esc(x.numero)} · ${esc(x.practica)} · ${esc(x.beneficiario)}`, size: 'narrow', body: ui.form(campos, { vence: fx.sumarDias(h.hoy(), 60) }), onSubmit: (v) => aplicar(v) });
  }

  function mesaHTML(ctx) {
    const st = ctx.state;
    const filtro = st.filtro || 'abiertas';
    const todas = datos.all('autorizaciones');
    const l = todas.filter((x) => (filtro === 'todas' || (filtro === 'abiertas' ? ABIERTAS.includes(x.estado) : x.estado === filtro)) && h.coincide(st.q || '', x.numero, x.practica, x.beneficiario, prestador(x.prestadorId)))
      .sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
    const n = (e) => todas.filter((x) => x.estado === e).length;
    return `<div class="grid grid-kpi">
        ${ui.kpi({ label: 'Recibidas', value: h.num(n('pendiente')), hint: 'Sin revisar', ic: 'inbox', tone: n('pendiente') ? 'magenta' : '' })}
        ${ui.kpi({ label: 'En auditoría', value: h.num(n('en_auditoria')), hint: 'Revisión médica', ic: 'stethoscope' })}
        ${ui.kpi({ label: 'Observadas', value: h.num(n('observada')), hint: 'Esperando documentación', ic: 'alert' })}
        ${ui.kpi({ label: 'Urgentes abiertas', value: h.num(todas.filter((x) => x.urgente && ABIERTAS.includes(x.estado)).length), hint: 'Se resuelven en el día', ic: 'siren' })}
      </div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, práctica, afiliado o prestador…')}
        <select class="select sm" data-change="filtro" aria-label="Estado">${[['abiertas', 'Abiertas'], ['pendiente', 'Recibidas'], ['en_auditoria', 'En auditoría'], ['observada', 'Observadas'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas'], ['todas', 'Todas']].map(([k, t]) => `<option value="${k}"${filtro === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      ${ui.table({
        cols: [
          { label: 'Pedido', primary: true, cell: (x) => `<strong>${esc(x.practica)}</strong>${x.urgente ? ` ${ui.badge('Urgente', 'magenta')}` : ''}${x.area === 'Legales' ? ` ${ui.badge('Caso en Legales', 'magenta')}` : ''}<span class="sub-line">${esc(x.numero)} · ${esc(A.ORIGENES_AUT[x.origen] || x.origen)} · ${h.fecha(String(x.solicitadaEn).slice(0, 10))} (hace ${A.diasDesde(x.solicitadaEn, h.hoy())} días)</span>` },
          { label: 'Para', cell: (x) => esc(x.beneficiario) },
          { label: 'Prestador', cell: (x) => esc(prestador(x.prestadorId) || '—') },
          { label: 'Estado', cell: (x) => `${badgeMesa(x)}${x.observacion ? `<span class="sub-line">${esc(x.observacion)}</span>` : ''}${x.estado === 'aprobada' && x.vence ? `<span class="sub-line">Vigente hasta ${h.fecha(x.vence)}</span>` : ''}` },
          { label: '', cls: 'num', cell: (x) => (datos.escribe('autorizaciones') && ABIERTAS.includes(x.estado) ? `<div class="row nowrap">${x.estado === 'pendiente' ? `<button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="en_auditoria">Auditoría</button>` : ''}<button class="btn btn-xs btn-primary" data-action="estado" data-id="${esc(x.id)}" data-e="aprobada">Aprobar</button><button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="observada">Observar</button><button class="btn btn-xs btn-ghost" data-action="estado" data-id="${esc(x.id)}" data-e="rechazada">Rechazar</button></div>` : '') }
        ],
        rows: l.slice(0, 300),
        empty: 'No hay autorizaciones con ese filtro.',
        emptyIcon: 'file-check'
      })}`;
  }

  /* ======================================================================
     9. Atajos de teclado (solo con la consola abierta y sin escribir)
     ====================================================================== */
  const ATAJOS = { a: 'aprobar', r: 'rechazar', f: 'pedir-info', j: 'siguiente', k: 'anterior', '+': 'zoom-mas', '=': 'zoom-mas', '-': 'zoom-menos', 0: 'ajustar', Escape: 'cerrar' };
  document.addEventListener('keydown', (e) => {
    const split = document.querySelector('.au-split');
    if (!split || e.ctrlKey || e.metaKey || e.altKey) return;
    const modal = document.getElementById('modal');
    if (modal && modal.open) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const accion = ATAJOS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    const b = accion && document.querySelector(`.au [data-action="${accion}"]`);
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });

  /* ======================================================================
     10. Vista
     ====================================================================== */
  const casoDe = (ctx) => casoAbierto(ctx.state);
  const conCaso = (fn) => (el, e, ctx) => { const caso = casoDe(ctx); if (caso) fn(caso, ctx, el, e); };
  const conVisor = (fn) => (el, e, ctx) => { if (ctx.state.visor) fn(ctx.state, el); };

  SALUD.vistas.autorizaciones = {
    titulo: 'Autorizaciones',
    modulo: 'prestacional',
    render(ctx) {
      const enMesa = ctx.sub === 'entradas';
      const abiertasMesa = datos.all('autorizaciones').filter((x) => ABIERTAS.includes(x.estado)).length;
      return `${h.pagina({ titulo: 'Autorizaciones', sub: enMesa ? 'Pedidos de la App, el mostrador, los prestadores y el asistente telefónico. El afiliado sigue el estado en la App y por teléfono.' : 'Auditoría de la lectura automática de órdenes médicas: la IA resuelve lo simple y deriva a una persona lo complejo o dudoso.' })}
        ${h.avisoDemo()}
        ${ui.tabs([{ id: '', label: 'Auditoría IA', href: '#autorizaciones', n: estado().pendientes.length || null }, { id: 'entradas', label: 'Mesa de entradas', href: '#autorizaciones-entradas', n: abiertasMesa || null }], enMesa ? 'entradas' : '')}
        ${enMesa ? mesaHTML(ctx) : consolaHTML(ctx)}`;
    },

    /** Después de cada render: visor (zoom y arrastre) y vínculo campo ↔ zona de la foto. */
    montar(ctx) {
      const st = ctx.state;
      const lienzo = document.getElementById('au-lienzo');
      if (!lienzo) return;
      if (!st.visor || st.visor.id !== st.casoId) { st.visor = { id: st.casoId, z: 1, x: 0, y: 0, r: 0 }; ajustar(st, false); } else aplicarVisor(st, false);
      const centro = (e) => { const r = lienzo.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
      // Ctrl + rueda (y el pellizco del touchpad) hace zoom donde está el puntero
      lienzo.addEventListener('wheel', (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        zoomEn(st, Math.exp(-e.deltaY * 0.0022), ...centro(e));
      }, { passive: false });
      lienzo.addEventListener('dblclick', (e) => zoomEn(st, 2, ...centro(e), true));
      // Arrastrar (mouse o un dedo) mueve la foto; pellizcar (dos dedos) hace zoom
      const punteros = new Map();
      let arrastre = null;
      let pellizco = null;
      const desde = (pt) => ({ x: pt.x, y: pt.y, vx: st.visor.x, vy: st.visor.y });
      const dosDedos = () => {
        const [a, b] = Array.from(punteros.values());
        return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, c: centro({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }) };
      };
      lienzo.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
        lienzo.setPointerCapture(e.pointerId);
        if (punteros.size === 1) { arrastre = desde({ x: e.clientX, y: e.clientY }); lienzo.classList.add('is-arrastrando'); } else { arrastre = null; pellizco = dosDedos(); }
      });
      lienzo.addEventListener('pointermove', (e) => {
        if (!punteros.has(e.pointerId)) return;
        punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pellizco && punteros.size >= 2) {
          const ahora = dosDedos();
          // zoom alrededor del punto medio, y el punto medio sigue a los dedos
          zoomEn(st, ahora.d / pellizco.d, ...pellizco.c);
          st.visor.x += ahora.c[0] - pellizco.c[0];
          st.visor.y += ahora.c[1] - pellizco.c[1];
          aplicarVisor(st, false);
          pellizco = ahora;
        } else if (arrastre) {
          st.visor.x = arrastre.vx + (e.clientX - arrastre.x);
          st.visor.y = arrastre.vy + (e.clientY - arrastre.y);
          aplicarVisor(st, false);
        }
      });
      const soltar = (e) => {
        punteros.delete(e.pointerId);
        pellizco = null;
        // si queda un dedo apoyado, sigue arrastrando desde donde está
        const queda = Array.from(punteros.values())[0];
        arrastre = queda ? desde(queda) : null;
        if (!queda) lienzo.classList.remove('is-arrastrando');
      };
      lienzo.addEventListener('pointerup', soltar);
      lienzo.addEventListener('pointercancel', soltar);
      // Flechas con el visor enfocado: mover
      lienzo.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
        if (!d) return;
        e.preventDefault();
        st.visor.x += d[0]; st.visor.y += d[1];
        aplicarVisor(st, true);
      });
      // Pasar por un campo marca en la foto dónde lo leyó la IA
      document.querySelectorAll('.au-campo').forEach((el) => {
        el.addEventListener('mouseenter', () => marcarRegion(el.dataset.campo));
        el.addEventListener('focusin', () => marcarRegion(el.dataset.campo));
        el.addEventListener('mouseleave', () => { if (!el.contains(document.activeElement)) marcarRegion(null); });
      });
    },

    acciones: {
      // Bandeja y navegación
      abrir: (el, e, ctx) => abrir(ctx, el.dataset.id),
      cerrar: (el, e, ctx) => { ctx.state.casoId = null; ctx.render(); },
      siguiente: (el, e, ctx) => moverCaso(ctx, 1),
      anterior: (el, e, ctx) => moverCaso(ctx, -1),
      'ir-bandeja': (el, e, ctx) => { const c = document.getElementById('au-consola'); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
      'filtro-hist': (el, e, ctx) => {
        ctx.state.hist = el.dataset.f;
        ctx.render();
        const hs = document.getElementById('au-historial');
        if (hs && el.classList.contains('au-kpi')) hs.scrollIntoView({ block: 'start', behavior: 'smooth' });
      },
      // Visor
      'zoom-mas': conVisor((st) => zoomEn(st, ZOOM.paso, 0, 0, true)),
      'zoom-menos': conVisor((st) => zoomEn(st, 1 / ZOOM.paso, 0, 0, true)),
      ajustar: conVisor((st) => ajustar(st, true)),
      real: conVisor((st) => { Object.assign(st.visor, { z: 1, x: 0, y: 0 }); aplicarVisor(st, true); }),
      rotar: conVisor((st) => { st.visor.r = (st.visor.r + 90) % 360; ajustar(st, true); }),
      marcas: conVisor((st, el) => {
        st.marcas = st.marcas === false;
        el.setAttribute('aria-pressed', String(st.marcas));
        document.getElementById('au-hoja').classList.toggle('sin-marcas', !st.marcas);
      }),
      ubicar: conCaso((caso, ctx, el) => {
        const id = el.dataset.campo;
        if (ctx.state.marcas === false) { ctx.state.marcas = true; document.getElementById('au-hoja').classList.remove('sin-marcas'); const b = document.querySelector('.au-marcas'); if (b) b.setAttribute('aria-pressed', 'true'); }
        marcarRegion(id);
        ubicar(ctx.state, caso.campos[id].region);
      }),
      // Lectura de la IA
      confirmar: conCaso((caso, ctx, el) => {
        const w = trabajo(ctx.state, caso);
        w.confirmados[el.dataset.campo] = !w.confirmados[el.dataset.campo];
        refrescar(ctx.state);
      }),
      restaurar: conCaso((caso, ctx, el) => {
        const id = el.dataset.campo;
        const w = trabajo(ctx.state, caso);
        delete w.valores[id];
        const inp = document.getElementById(`au-in-${id}`);
        if (inp) inp.value = caso.campos[id].valor;
        refrescar(ctx.state);
      }),
      // Decisiones
      aprobar: conCaso((caso, ctx) => {
        if (!puedeDecidir()) return;
        const r = revisar(caso, trabajo(ctx.state, caso));
        if (!r.puedeAprobar) { ui.toast('Completá la lista «Antes de aprobar».', 'warn'); return; }
        cerrarCaso(ctx, caso, 'verde', { detalle: `${r.nom} · autorizada por auditoría` });
      }),
      rechazar: conCaso((caso, ctx) => { if (puedeDecidir()) rechazar(ctx, caso); }),
      'pedir-info': conCaso((caso, ctx) => { if (puedeDecidir()) pedirInfo(ctx, caso); }),
      // Mesa de entradas
      estado: (el) => { const x = datos.get('autorizaciones', el.dataset.id); if (x) resolverMesa(x, el.dataset.e); }
    },

    cambios: {
      control: (el, e, ctx) => {
        const caso = casoDe(ctx);
        if (!caso) return;
        trabajo(ctx.state, caso).controles[el.dataset.i] = el.checked;
        refrescar(ctx.state);
      },
      filtro: (el, e, ctx) => { ctx.state.filtro = el.value; ctx.render(); }
    },

    entradas: Object.assign(
      // Un manejador por campo: así la espera entre teclas de uno no pisa la de otro
      CAMPOS.reduce((o, c) => Object.assign(o, {
        [`campo-${c.id}`]: (el, e, ctx) => {
          const caso = casoDe(ctx);
          if (!caso) return;
          trabajo(ctx.state, caso).valores[c.id] = el.value;
          refrescar(ctx.state);
        }
      }), {}),
      {
        notas: (el, e, ctx) => { const caso = casoDe(ctx); if (caso) trabajo(ctx.state, caso).notas = el.value; },
        buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); }
      }
    )
  };

  /* ======================================================================
     Cómo conectarla a datos reales
     ----------------------------------------------------------------------
     1. cargarDatosPendientes(): devolver los casos amarillos del servidor,
        con el mismo formato (imagen = URL de la foto; region opcional, si el
        motor devuelve las coordenadas de cada dato).
     2. cargarHistorial(): las verdes y rojas automáticas del día.
     3. cerrarCaso(): enviar el registro (decisión, correcciones, notas) al
        servidor y, con eso, actualizar la autorización que ve el afiliado en
        la App. Las correcciones sirven para medir y mejorar el motor.
     ====================================================================== */
})(window);
