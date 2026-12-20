/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Autorizaciones (Prestacional)
   ---------------------------------------------------------------------------
   Dos pestañas:

   1. Auditoría IA (#autorizaciones) · «humano en el medio»
      El afiliado sube la foto de la orden o la receta desde la App (también
      manuscrita). Claude la pasa a texto, dato por dato y práctica por
      práctica, con la confianza de cada lectura; lo que no puede leer lo marca
      «no se pudo leer» y nunca lo completa a ojo (js/core/ordenes.js). Después
      el semáforo decide:
        · Verde:    legible, vigente y cubierta → se autoriza sola.
        · Rojo:     solo causas ciertas (cobertura suspendida, baja, práctica
                    excluida leída con confianza muy alta) → se rechaza sola.
        · Amarillo: todo lo demás (partes ilegibles, alta complejidad,
                    oncología, foto dudosa, DNI o fecha dudosos) → esta bandeja.
      Pantalla:
        · Arriba, tres contadores del día (autorizadas, pendientes, rechazadas).
        · La bandeja de casos amarillos. Al abrir uno, la consola se parte
          50/50: la foto original con zoom a la izquierda; a la derecha, la
          transcripción de la orden «pasada a máquina» (lo ilegible se ve en
          rojo y lleva a la zona de la foto), las prácticas pedidas una por
          una con su código del nomenclador, y los datos de la orden.
        · Aprobar solo se habilita cuando la lista «Antes de aprobar» está
          completa (lo ilegible y lo dudoso, revisado en la foto).
        · Abajo, el historial del día (lo que resolvió la IA y lo que
          resolvió auditoría, con las correcciones hechas a mano).
      Los casos reales salen de la colección «autorizaciones» (lectura y
      semáforo); en la demostración se suman casos de ejemplo, marcados como
      tales. Las decisiones se guardan en la autorización y el afiliado las
      ve en la App (con «Subir una foto nueva» si se le pidió).

   2. Mesa de entradas (#autorizaciones-entradas)
      Todos los pedidos (App, mostrador, prestadores y asistente telefónico),
      con o sin orden leída. Auditoría los aprueba (con vigencia), los observa
      o los rechaza; el afiliado ve el estado en la App y por teléfono.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, datos, h } = SALUD;
  const A = SALUD.atencion;
  const O = SALUD.ordenes;
  const fx = SALUD.calculos.fechas;
  /**
   * Cobertura de quien pide (Padrón General, módulo Credenciales): rojo = suspendida por documentación,
   * baja manual o baja → bloqueada para prestaciones (no se puede aprobar). null si no se sabe.
   */
  const PUI = () => SALUD.prestacionalUI;
  const INT = () => SALUD.internaciones;
  /** Lo que requiere internación o cirugía no se autoriza como ambulatorio: se deriva al sector (frase que lo delata, o ''). */
  const requiereInt = (x) => (INT() ? INT().requiereInternacion(x) : '');
  /** Fila del padrón de cobertura del sector (cuando el rol no ve la colección de afiliados). */
  const filaPadron = (afiliadoId, miembroId) => (Array.isArray(datos.db.padronCobertura) ? datos.db.padronCobertura.find((f) => f.afiliadoId === afiliadoId && f.miembroId === (miembroId || afiliadoId)) || null : null);
  const coberturaAut = (x) => (SALUD.credAlta && x && x.afiliadoId ? SALUD.credAlta.coberturaDeCaso(datos.db, x.afiliadoId, x.miembroId, h.hoy()) : null);
  const bloqueada = (cob) => !!(cob && !cob.habilitado && ['suspendido', 'baja_manual', 'baja'].includes(cob.clave));
  const chipCob = (cob) => (cob && SALUD.credAltaUI ? SALUD.credAltaUI.chipCobertura(cob) : '');
  const esc = h.esc;

  /* ======================================================================
     1. Configuración
     ====================================================================== */

  /** Debajo de este valor, un dato es «de confianza baja» y la auditora tiene que revisarlo. */
  const UMBRAL_CONFIANZA = O.UMBRAL;
  /** Vigencia de una orden médica desde que se emite. */
  const VIGENCIA_DIAS = O.VIGENCIA_ORDEN_DIAS;
  /** Tamaño de las fotos de ejemplo (las reales usan su tamaño propio). */
  const HOJA = { ancho: 800, alto: 1100 };
  const ZOOM = { min: 0.05, max: 6, paso: 1.25 };
  /** Cuántas prácticas por orden se pueden editar (un manejador de entrada por ítem). */
  const MAX_ITEMS = 30;

  /** Datos de la orden que se revisan además de las prácticas. */
  const CAMPOS = [
    { id: 'diagnostico', label: 'Diagnóstico', tipo: 'text', placeholder: 'Diagnóstico y código CIE-10' },
    { id: 'fecha', label: 'Fecha de la orden', tipo: 'date' },
    { id: 'dni', label: 'DNI del paciente', tipo: 'text', placeholder: 'Solo números', teclado: 'numeric' }
  ];

  const SEMAFORO = {
    verde: 'Autorizada',
    amarillo: 'Pendiente de revisión',
    rojo: 'Rechazada',
    espera: 'Esperando al afiliado',
    derivada: 'Derivada a Internaciones y cirugías'
  };
  /** Título corto de cada motivo del semáforo (el detalle viene de js/core/ordenes.js). */
  const MOTIVO_CORTO = {
    sin_lectura: 'Sin lectura automática', no_es_orden: 'No parece una orden', foto_mala: 'Foto dudosa', sin_practicas: 'Sin prácticas leídas',
    item_ilegible: 'Parte ilegible', item_dudoso: 'Práctica dudosa', sin_codigo: 'Práctica sin código', no_cubierta_parcial: 'Práctica no cubierta',
    alta_complejidad: 'Alta complejidad', cirugia: 'Cirugía programada', hemodinamia: 'Hemodinamia', oncologia: 'Medicación oncológica', alto_costo: 'Alto costo',
    credencial_bloqueada: 'Credencial bloqueada',
    dni_dudoso: 'DNI dudoso', dni_no_coincide: 'DNI no coincide', nombre_no_coincide: 'Paciente distinto', fecha_dudosa: 'Fecha dudosa', fecha_futura: 'Fecha posterior a hoy',
    vencida: 'Orden posiblemente vencida', diagnostico_dudoso: 'Diagnóstico dudoso', sin_firma: 'Sin firma', sin_matricula: 'Sin matrícula'
  };
  /** Cuál se muestra primero cuando hay varios. */
  const PRIORIDAD_MOTIVO = ['credencial_bloqueada', 'sin_lectura', 'item_ilegible', 'oncologia', 'hemodinamia', 'cirugia', 'alto_costo', 'alta_complejidad', 'no_es_orden', 'foto_mala', 'dni_no_coincide', 'nombre_no_coincide', 'vencida', 'fecha_futura', 'no_cubierta_parcial', 'item_dudoso', 'sin_codigo', 'dni_dudoso', 'fecha_dudosa', 'diagnostico_dudoso', 'sin_practicas', 'sin_firma', 'sin_matricula'];
  /** Controles que tilda la auditora según el tipo de práctica. */
  const CONTROLES = {
    oncologia: ['El esquema y la dosis corresponden al diagnóstico', 'La indica un médico con especialidad en oncología'],
    cirugia: ['El prestador es de cartilla para esta cirugía'],
    hemodinamia: ['La indicación (o la urgencia) está justificada en la orden'],
    alto_costo: ['La indicación y el costo están verificados'],
    alta_complejidad: ['La indicación corresponde al diagnóstico']
  };
  const COBERTURA = { pmo: 'PMO', plan: 'Plan', excluida: 'No cubierta' };
  const TIPO_DOC = { manuscrita: 'Manuscrita', impresa: 'Impresa', digital: 'Digital', mixta: 'Impresa y a mano', otro: 'Otro documento' };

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
    if (m < 1440) return `hace ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
    return `hace ${Math.floor(m / 1440)} d`;
  };
  const fechaCorta = (iso) => { const [y, m, d] = String(iso).split('-'); return d ? `${d}/${m}/${y}` : String(iso || ''); };
  const textoValor = (id, v) => (id === 'dni' ? dniTexto(v) : id === 'fecha' ? fechaCorta(v) : String(v || ''));
  const nomenclador = (cod) => (dig(cod) ? O.POR_CODIGO[dig(cod)] || null : null);
  const yo = () => (datos.usuario && (datos.usuario.nombre || datos.usuario.usuario)) || 'Auditoría';
  const puedeDecidir = () => datos.escribe('autorizaciones');
  /** «[ilegible]» dentro de una línea → marca roja que lleva a la foto. */
  const ILEGIBLE = /\[ilegible\]/gi;
  const marcaIlegible = (accion, attrs, txt = 'no se pudo leer') => `<button type="button" class="au-ilegible" data-action="${accion}" ${attrs} title="Ver esta parte en la foto">${icon('eye', 'i-xs')}${txt}</button>`;

  /* ======================================================================
     2. Casos de ejemplo (solo en la demostración)
     ====================================================================== */

  /**
   * «Foto» de una orden médica en SVG, para los ejemplos: recetario con
   * membrete, letra manuscrita, firma y sello. Puede salir torcida, movida,
   * con un reflejo o con una línea casi ilegible, como las fotos reales.
   */
  function fotoOrden(o) {
    const x = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const MANO = `font-family="'Segoe Script','Bradley Hand','Brush Script MT','Comic Sans MS',cursive" font-style="italic" fill="#1f3a8f"`;
    const IMP = `font-family="Georgia,'Times New Roman',serif" fill="#26302d"`;
    const borrosa = o.calidad === 'borrosa';
    const s = Object.assign({ x: 120, y: 952, giro: -4 }, o.sello || {});
    const paso = o.paso || 56;
    const tam = o.tamLinea || 30;
    const lineas = o.lineas.map((l, i) => {
      const y = 525 + i * paso;
      // La línea «ilegible»: corrida, inclinada y con un trazo encima (un humano la descifra mirando bien)
      if (i === o.ilegible) return `<g filter="url(#corrida)"><text x="120" y="${y}" font-size="${tam}" ${MANO} letter-spacing="-2" transform="skewX(-16) translate(${(y * 0.287).toFixed(1)} 0)">${x(l)}</text><path d="M114 ${y - 9}c26-16 48 12 80-3s42 14 72-1 44 10 70-5" fill="none" stroke="#1f3a8f" stroke-width="2.4" opacity=".7"/></g>`;
      return `<text x="120" y="${y}" font-size="${tam}" ${MANO}>${x(l)}</text>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${HOJA.ancho}" height="${HOJA.alto}" viewBox="0 0 800 1100">
  <defs>
    <filter id="sombra" x="-5%" y="-5%" width="110%" height="110%"><feDropShadow dx="0" dy="6" stdDeviation="9" flood-opacity=".45"/></filter>
    ${borrosa ? '<filter id="movida"><feGaussianBlur stdDeviation="1.8"/></filter>' : ''}
    ${o.ilegible != null ? '<filter id="corrida"><feGaussianBlur stdDeviation="1.15"/></filter>' : ''}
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

  /** Dónde está cada dato en las fotos de ejemplo (fracciones del ancho y del alto). */
  const REGION = {
    paciente: { x: 0.09, y: 0.183, w: 0.64, h: 0.05 },
    dni: { x: 0.17, y: 0.238, w: 0.3, h: 0.05 },
    cobertura: { x: 0.09, y: 0.29, w: 0.72, h: 0.046 },
    codigo: { x: 0.13, y: 0.603, w: 0.32, h: 0.048 },
    diagnostico: { x: 0.09, y: 0.69, w: 0.82, h: 0.05 },
    fecha: { x: 0.64, y: 0.788, w: 0.27, h: 0.048 },
    firma: { x: 0.14, y: 0.858, w: 0.46, h: 0.09 }
  };
  /** Zona de las líneas a..b del «Rp/» de una foto de ejemplo. */
  function zonaLineas(o, [a, b]) {
    const paso = o.paso || 56;
    const tam = o.tamLinea || 30;
    const arriba = 525 + a * paso - tam;
    const abajo = 525 + b * paso + tam * 0.4;
    return { x: 0.12, y: +(arriba / HOJA.alto).toFixed(4), w: 0.76, h: +((abajo - arriba) / HOJA.alto).toFixed(4) };
  }
  /** Transcripción «a máquina» de una foto de ejemplo, como la devuelve la IA. */
  function transcribir(o, caso) {
    const c = caso.campos;
    const L = (texto, confianza, region, ilegible = false) => ({ texto, confianza, ilegible, region });
    const t = [L(`Paciente: ${o.paciente}`, 0.95, REGION.paciente), L(`DNI: ${dniTexto(c.dni.valor)}`, c.dni.confianza, REGION.dni), L(`Cobertura: ${o.cobertura}`, 0.9, REGION.cobertura), L('Rp/', 0.99, null)];
    o.lineas.forEach((l, i) => {
      const ileg = i === o.ilegible;
      t.push(L(ileg ? '[ilegible]' : l, ileg ? 0.2 : (caso.confLineas || [])[i] || 0.93, zonaLineas(o, [i, i]), ileg));
    });
    if (o.codigo) t.push(L(`Cód. ${o.codigoLeido || o.codigo}`, o.codigoLeido ? 0.55 : 0.9, REGION.codigo));
    t.push(L(`Dx: ${c.diagnostico.valor}`, c.diagnostico.confianza, REGION.diagnostico));
    t.push(L(fechaCorta(c.fecha.valor), c.fecha.confianza, REGION.fecha));
    t.push(L(`Firma y sello: ${o.medico} · ${o.especialidad} · ${o.matricula}`, 0.9, REGION.firma));
    return t;
  }

  /**
   * Casos amarillos de ejemplo (hardcodeados), con el mismo formato que los
   * reales: lectura dato por dato, transcripción y prácticas por ítem.
   */
  function ejemplosPendientes() {
    const hoy = h.hoy();
    const dia = (n) => fx.sumarDias(hoy, -n);
    const enReceta = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
    const unAnioAntes = (iso) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;
    const cobertura = (plan) => `${((datos.config().empresa || {}).nombre || 'Prepaga').slice(0, 22)} · ${plan}`;
    const campo = (valor, confianza, extra = {}) => Object.assign({ valor, confianza, ilegible: false, nota: '' }, extra);
    const caso = (d) => {
      const o = d.foto;
      const items = d.items.map((x, k) => Object.assign({ id: `i${k}`, cantidad: 1, alternativas: [], nota: '', ilegible: false, esMedicamento: false, interpretacion: '' }, x, { region: zonaLineas(o, x.lineas) }));
      const campos = {
        diagnostico: Object.assign({ region: REGION.diagnostico }, d.campos.diagnostico),
        fecha: Object.assign({ region: REGION.fecha }, d.campos.fecha),
        dni: Object.assign({ region: REGION.dni }, d.campos.dni)
      };
      const c = Object.assign({}, d, {
        ejemplo: true, imagen: fotoOrden(o), items, campos,
        lectura: { estado: 'lista', tipo: 'manuscrita', calidad: o.calidad === 'borrosa' ? 'mala' : 'buena', problemas: o.calidad === 'borrosa' ? ['foto movida', 'reflejo'] : [], medico: `${o.medico} · ${o.matricula}`, firma: true, sello: true }
      });
      c.transcripcion = transcribir(o, c);
      delete c.foto;
      return c;
    };
    return [
      caso({
        id: 'aia-1860', numero: 'AUT-1860', recibidaEn: haceMin(9), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Ramiro Díaz', dni: '35447210', numero: 'AF-009154', plan: 'Génesis 210' },
        practica: 'Laboratorio · 6 determinaciones',
        motivo: 'Parte ilegible',
        motivoDetalle: 'Orden de laboratorio escrita a mano: la IA leyó 5 de las 6 prácticas. Una no la pudo leer y no la completó: mirala en la foto y cargá su código (o quitala si no se entiende).',
        foto: { medico: 'Dra. Inés Carrizo', especialidad: 'Medicina general', matricula: 'M.P. 44.120', direccion: 'Centro Médico Flores · Rivera Indarte 154', paciente: 'Ramiro Díaz', dni: '35.447.210', cobertura: cobertura('Génesis 210'), lineas: ['Hmg', 'Glucemia', 'Urea', 'Creat.', 'Hepatograma', 'TSH'], paso: 40, tamLinea: 27, ilegible: 4, diagnostico: 'Control anual (Z00.0)', fecha: enReceta(dia(1)), giro: 0.7 },
        confLineas: [0.95, 0.94, 0.9, 0.88, 0.2, 0.93],
        campos: { diagnostico: campo('Control anual (Z00.0)', 0.92), fecha: campo(dia(1), 0.95), dni: campo('35447210', 0.94) },
        items: [
          { lineas: [0, 0], texto: 'Hmg', interpretacion: 'Hemograma completo', codigo: '660001', confianza: 0.95 },
          { lineas: [1, 1], texto: 'Glucemia', interpretacion: 'Glucemia', codigo: '660002', confianza: 0.94 },
          { lineas: [2, 2], texto: 'Urea', interpretacion: 'Uremia', codigo: '660003', confianza: 0.9 },
          { lineas: [3, 3], texto: 'Creat.', interpretacion: 'Creatininemia', codigo: '660004', confianza: 0.88 },
          { lineas: [4, 4], texto: '[ilegible]', interpretacion: '', codigo: '', confianza: 0.2, ilegible: true, nota: 'Trazo corrido y tachado: no se lee con seguridad.', alternativas: ['Hepatograma', 'Hemoglobina glicosilada'] },
          { lineas: [5, 5], texto: 'TSH', interpretacion: 'TSH', codigo: '660007', confianza: 0.93 }
        ]
      }),
      caso({
        id: 'aia-1842', numero: 'AUT-1842', recibidaEn: haceMin(38), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Laura Fernández', dni: '30111222', numero: 'AF-010233', plan: 'Génesis 310' },
        practica: 'Trastuzumab 440 mg EV · 6 ciclos cada 21 días',
        motivo: 'Medicación oncológica',
        motivoDetalle: 'La lectura es buena, pero la medicación oncológica siempre la valida una persona: tiene cobertura del 100 % (PMO) y es de alto costo.',
        foto: { medico: 'Dra. Paula Méndez', especialidad: 'Oncología clínica', matricula: 'M.N. 98.410', direccion: 'Av. Córdoba 2350 · CABA', paciente: 'Laura Fernández', dni: '30.111.222', cobertura: cobertura('Génesis 310'), lineas: ['Trastuzumab 440 mg EV', 'Carga 8 mg/kg, luego 6 mg/kg', '6 ciclos cada 21 días'], codigo: '990301', diagnostico: 'Ca. de mama HER2 + (C50.9)', fecha: enReceta(dia(2)), giro: -0.8 },
        campos: { diagnostico: campo('Carcinoma de mama HER2 positivo (C50.9)', 0.94), fecha: campo(dia(2), 0.97), dni: campo('30111222', 0.96) },
        items: [{ lineas: [0, 3], texto: 'Trastuzumab 440 mg EV · 6 ciclos cada 21 días', interpretacion: 'Trastuzumab 440 mg EV, 6 ciclos', codigo: '990301', cantidad: 6, confianza: 0.9, esMedicamento: true }],
        controles: CONTROLES.oncologia
      }),
      caso({
        id: 'aia-1845', numero: 'AUT-1845', recibidaEn: haceMin(64), origen: 'WhatsApp', urgente: false,
        afiliado: { nombre: 'Jorge Benítez', dni: '27845903', numero: 'AF-008871', plan: 'Génesis 210' },
        practica: 'Resonancia magnética de rodilla derecha con contraste',
        motivo: 'Alta complejidad',
        motivoDetalle: 'Diagnóstico por imágenes de alta complejidad. Además, la fecha tiene una mancha: si el año fuera el anterior, la orden estaría vencida.',
        foto: { medico: 'Dr. Hernán Quiroga', especialidad: 'Traumatología', matricula: 'M.N. 120.334', direccion: 'Av. Rivadavia 4870 · CABA', paciente: 'Jorge Benítez', dni: '27.845.903', cobertura: cobertura('Génesis 210'), lineas: ['RMN de rodilla derecha', 'con contraste (gadolinio)', 'Dolor y bloqueo articular, 3 semanas'], diagnostico: 'Lesión meniscal (S83.2)', fecha: enReceta(dia(6)), mancha: true, giro: 1.1 },
        campos: {
          diagnostico: campo('Desgarro de menisco (S83.2)', 0.91),
          fecha: campo(unAnioAntes(dia(6)), 0.58, { nota: 'Una mancha de tinta tapa el último dígito del año: puede ser este año o el anterior.' }),
          dni: campo('27845903', 0.96)
        },
        items: [{ lineas: [0, 1], texto: 'RMN de rodilla derecha con contraste (gadolinio)', interpretacion: 'Resonancia magnética de rodilla derecha con contraste', codigo: '340201', confianza: 0.72, nota: 'La orden no trae el código: lo deduje de «RMN de rodilla derecha».' }],
        controles: CONTROLES.alta_complejidad
      }),
      caso({
        id: 'aia-1849', numero: 'AUT-1849', recibidaEn: haceMin(81), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Marta Giménez', dni: '14336981', numero: 'AF-002114', plan: 'Génesis 410' },
        practica: 'Colecistectomía laparoscópica programada · internación 24 h',
        motivo: 'Cirugía programada',
        motivoDetalle: 'Cirugía con internación: la autoriza una persona. Además, la IA no está segura de la palabra del diagnóstico.',
        foto: { medico: 'Dr. Gustavo Ferrari', especialidad: 'Cirugía general', matricula: 'M.N. 76.552', direccion: 'Sanatorio del Parque · Mendoza 3001', paciente: 'Marta Giménez', dni: '14.336.981', cobertura: cobertura('Génesis 410'), lineas: ['Colecistectomía laparoscópica', 'Internación 24 h', 'Prequirúrgicos al día'], codigo: '110402', diagnostico: 'Litiasis vesicular sintomática', fecha: enReceta(dia(4)), giro: -0.5 },
        campos: {
          diagnostico: campo('Lipidosis vesicular (K82.4)', 0.57, { nota: 'Letra poco clara: «litiasis» o «lipidosis». Cambia el código CIE-10 (K80.2 o K82.4).' }),
          fecha: campo(dia(4), 0.93),
          dni: campo('14336981', 0.91)
        },
        items: [{ lineas: [0, 1], texto: 'Colecistectomía laparoscópica · internación 24 h', interpretacion: 'Colecistectomía laparoscópica', codigo: '110402', confianza: 0.88 }],
        controles: CONTROLES.cirugia
      }),
      caso({
        id: 'aia-1851', numero: 'AUT-1851', recibidaEn: haceMin(22), origen: 'Prestador', urgente: true,
        afiliado: { nombre: 'Ricardo Sosa', dni: '22917405', numero: 'AF-004590', plan: 'Génesis 310' },
        practica: 'Cinecoronariografía y eventual angioplastia con stent',
        motivo: 'Hemodinamia · urgente',
        motivoDetalle: 'Hemodinamia marcada como urgente por el médico. La IA no está segura del DNI: si no coincide con el afiliado, no se puede aprobar.',
        foto: { medico: 'Dra. Silvia Arce', especialidad: 'Cardiología intervencionista', matricula: 'M.N. 101.267', direccion: 'Instituto Cardiovascular · Av. Pueyrredón 1640', paciente: 'Ricardo Sosa', dni: '22.917.405', cobertura: cobertura('Génesis 310'), lineas: ['Cinecoronariografía', 'y eventual angioplastia con stent', 'URGENTE · angor progresivo'], codigo: '170630', diagnostico: 'Enf. coronaria (I25.1)', fecha: enReceta(dia(0)), giro: 0.6 },
        campos: {
          diagnostico: campo('Enfermedad coronaria aterosclerótica (I25.1)', 0.9),
          fecha: campo(dia(0), 0.95),
          dni: campo('22917450', 0.61, { nota: 'Los dos últimos dígitos son ambiguos: «05» o «50».' })
        },
        items: [{ lineas: [0, 1], texto: 'Cinecoronariografía y eventual angioplastia con stent', interpretacion: 'Cinecoronariografía con angioplastia y stent', codigo: '170630', confianza: 0.86 }],
        controles: CONTROLES.hemodinamia
      }),
      caso({
        id: 'aia-1853', numero: 'AUT-1853', recibidaEn: haceMin(97), origen: 'App del afiliado', urgente: false,
        afiliado: { nombre: 'Valentina Ruiz', dni: '41208776', numero: 'AF-011902', plan: 'Génesis 110' },
        practica: 'Kinesiología · 20 sesiones',
        motivo: 'Foto dudosa',
        motivoDetalle: 'La foto está movida y tiene un reflejo sobre el código: varios datos con confianza baja. Si no se lee bien, pedí una foto nueva.',
        foto: { medico: 'Dr. Martín Lagos', especialidad: 'Traumatología', matricula: 'M.N. 88.903', direccion: 'Consultorios Belgrano · Cabildo 2245', paciente: 'Valentina Ruiz', dni: '41.208.776', cobertura: cobertura('Génesis 110'), lineas: ['Kinesiología', '20 sesiones', 'Fisiokinesioterapia lumbar'], codigo: '250110', codigoLeido: '250118', diagnostico: 'Lumbalgia c/ radiculopatía (M51.1)', fecha: enReceta(dia(3)), calidad: 'borrosa', giro: 2.6, reflejo: { x: 250, y: 690, rx: 250, ry: 105 } },
        confLineas: [0.8, 0.82, 0.71],
        campos: {
          diagnostico: campo('Lumbalgia con radiculopatía (M51.1)', 0.69, { nota: 'La foto está movida: «radiculopatía» se lee a medias.' }),
          fecha: campo(dia(3), 0.74, { nota: 'Foto movida en la zona de la fecha.' }),
          dni: campo('41208776', 0.52, { nota: 'Foto movida: confirmalo contra la imagen.' })
        },
        items: [{ lineas: [0, 3], texto: 'Kinesiología · 20 sesiones · Cód. 250118', interpretacion: 'Kinesiología · 20 sesiones', codigo: '250118', cantidad: 20, confianza: 0.55, nota: 'Hay un reflejo sobre el código: el último dígito puede ser 0 u 8.' }]
      }),
      caso({
        id: 'aia-1858', numero: 'AUT-1858', recibidaEn: haceMin(12), origen: 'Mostrador', urgente: false,
        afiliado: { nombre: 'Andrés Molina', dni: '33560118', numero: 'AF-007345', plan: 'Génesis 210' },
        practica: 'Tomografía computada de tórax con contraste',
        motivo: 'Orden posiblemente vencida',
        motivoDetalle: 'Alta complejidad, y la orden tiene 34 días (la vigencia es de 30). Si la fecha está bien leída, hace falta una orden nueva.',
        foto: { medico: 'Dra. Carolina Paz', especialidad: 'Neumonología', matricula: 'M.N. 112.078', direccion: 'Hospital Privado · Av. Santa Fe 3290', paciente: 'Andrés Molina', dni: '33.560.118', cobertura: cobertura('Génesis 210'), lineas: ['TC de tórax con contraste', 'Control de nódulo pulmonar', 'Comparar con estudio previo'], codigo: '340105', diagnostico: 'Nódulo pulmonar en estudio (R91)', fecha: enReceta(dia(34)), giro: -1.2 },
        campos: { diagnostico: campo('Nódulo pulmonar en estudio (R91)', 0.89), fecha: campo(dia(34), 0.93), dni: campo('33560118', 0.95) },
        items: [{ lineas: [0, 0], texto: 'TC de tórax con contraste', interpretacion: 'Tomografía computada de tórax con contraste', codigo: '340105', confianza: 0.9 }],
        controles: CONTROLES.alta_complejidad
      })
    ];
  }

  /** Lo que la IA resolvió sola en el día (verdes y rojas), de ejemplo. */
  function ejemplosHistorial() {
    const r = (n, m, afiliado, dni, practica, diagnostico, semaforo, confianza, detalle) => ({ id: `aia-h${n}`, numero: `AUT-${n}`, en: haceMin(m), afiliado, dni, practica, diagnostico, semaforo, resolvio: 'ia', confianza, detalle, correcciones: [] });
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
     3. Casos reales: la colección «autorizaciones» con su lectura
     ====================================================================== */
  const ABIERTAS_IA = ['pendiente', 'en_auditoria'];
  const ultimo = (l) => (l && l.length ? l[l.length - 1] : {});
  const deHoy = (iso) => !!iso && fx.hoy(new Date(iso)) === h.hoy();
  const docDe = (id) => (id ? datos.all('documentos').find((d) => d.id === id) || null : null);

  /** Un dato de la lectura, listo para la consola. */
  function campoLeido(x) {
    if (!x) return { valor: '', confianza: 0, ilegible: false, nota: 'Sin lectura automática: completalo mirando la orden.', region: null };
    const alt = x.alternativas && x.alternativas.length ? `Puede ser: ${x.alternativas.join(' · ')}.` : '';
    return { valor: x.ilegible ? '' : String(x.valor || ''), confianza: x.ilegible ? 0 : x.confianza, ilegible: !!x.ilegible, nota: [x.ilegible ? 'No se pudo leer: escribilo mirando la orden.' : '', x.nota, alt].filter(Boolean).join(' '), region: x.region || null };
  }

  /** Autorización con lectura → caso de la consola (mismo formato que los ejemplos). */
  function casoReal(aut) {
    const l = aut.lectura || {};
    const lista = l.estado === 'lista';
    const c = lista ? l.campos : {};
    const af = datos.get('afiliados', aut.afiliadoId);
    const fila = af ? null : filaPadron(aut.afiliadoId, aut.miembroId);
    const ben = af ? O.beneficiario(af, aut.miembroId) : { nombre: fila ? fila.nombre : '', dni: fila ? fila.dni : '' };
    const plan = af ? (datos.get('planes', af.planId) || {}).nombre || '' : (fila ? fila.plan : '');
    const docId = l.documentoId || ultimo(aut.adjuntos) || null;
    const doc = typeof docId === 'string' ? docDe(docId) : null;
    const motivos = (aut.semaforo && aut.semaforo.motivos) || [];
    const principal = PRIORIDAD_MOTIVO.find((k) => motivos.some((m) => m.codigo === k)) || (motivos[0] || {}).codigo;
    const diagnostico = campoLeido(c.diagnostico);
    if (lista && c.cie10 && c.cie10.valor && diagnostico.valor && !diagnostico.valor.includes(c.cie10.valor)) diagnostico.valor = `${diagnostico.valor} (${c.cie10.valor})`;
    const fecha = campoLeido(c.fecha);
    if (fecha.valor && !/^\d{4}-\d{2}-\d{2}$/.test(fecha.valor)) Object.assign(fecha, { nota: `La IA leyó «${fecha.valor}». ${fecha.nota}`.trim(), valor: '', confianza: Math.min(fecha.confianza, 0.5) });
    const items = lista ? l.items.map((x, i) => Object.assign({ id: `i${i}` }, x)) : [];
    const revisiones = Array.from(new Set(items.filter((x) => x.revision).map((x) => x.revision)));
    const controles = [].concat(...revisiones.map((r) => CONTROLES[r] || []));
    if (lista && !l.firma) controles.push('Se ve la firma del médico (o se verificó con el prestador)');
    const cobertura = coberturaAut(aut);
    return {
      cobertura, bloqueada: bloqueada(cobertura),
      id: aut.id, numero: aut.numero, real: true, recibidaEn: aut.solicitadaEn, origen: A.ORIGENES_AUT[aut.origen] || aut.origen || 'App del afiliado', urgente: !!aut.urgente || !!(lista && l.urgente),
      afiliado: { nombre: aut.beneficiario || ben.nombre, dni: ben.dni, numero: af ? af.numero : (fila ? fila.numeroAfiliado : ''), plan },
      practica: aut.practica, comentario: aut.observacionAfiliado || '',
      motivo: MOTIVO_CORTO[principal] || 'Revisión', motivoDetalle: motivos.map((m) => m.texto).join(' ') || 'La revisa una persona.',
      docId: doc ? doc.id : null, doc, esPdf: !!(doc && doc.tipo === 'application/pdf'), imagen: null,
      lectura: {
        estado: l.estado || 'sin_ia', motivo: l.motivo || '', modelo: l.modelo || '', tipo: l.tipoDocumento || '', calidad: l.calidad || '', problemas: l.problemas || [],
        medico: lista ? [c.medico && c.medico.valor, c.especialidad && c.especialidad.valor, c.matricula && c.matricula.valor].filter(Boolean).join(' · ') : '',
        firma: lista ? !!l.firma : null, sello: lista ? !!l.sello : null, dudas: (lista && l.dudas) || []
      },
      campos: { diagnostico, fecha, dni: campoLeido(c.dni) },
      items, transcripcion: lista ? l.transcripcion : [], controles
    };
  }

  /** Autorización resuelta hoy → fila del historial. */
  function filaReal(aut) {
    const l = aut.lectura || {};
    const a = aut.auditoriaIA || {};
    const u = ultimo(aut.historial);
    const semaforo = aut.estado === 'aprobada' ? 'verde' : aut.estado === 'rechazada' ? 'rojo' : 'espera';
    const ia = aut.resolvio === 'ia';
    const af = datos.get('afiliados', aut.afiliadoId);
    const fila = af ? null : filaPadron(aut.afiliadoId, aut.miembroId);
    const ben = af ? O.beneficiario(af, aut.miembroId) : { dni: fila ? fila.dni : '' };
    return {
      id: aut.id, numero: aut.numero, en: aut.resueltaEn || u.en || aut.solicitadaEn, afiliado: aut.beneficiario, dni: ben.dni || (l.campos ? l.campos.dni.valor : ''),
      practica: aut.practica, diagnostico: a.diagnostico || (l.estado === 'lista' ? l.campos.diagnostico.valor : ''), semaforo, resolvio: ia ? 'ia' : 'humano',
      por: a.por || u.por || 'Auditoría', confianza: (aut.semaforo && aut.semaforo.confianza) || 0, correcciones: a.correcciones || [],
      motivo: a.motivo || '', detalle: ia ? (semaforo === 'verde' ? 'Lectura automática: legible, vigente y cubierta' : aut.observacion) : (a.detalle || aut.observacion || ''), notas: a.notas || ''
    };
  }

  /** Autorización derivada hoy a Internaciones y cirugías → fila del historial. */
  function filaDerivada(aut) {
    const f = filaReal(aut);
    return Object.assign(f, { en: aut.derivada.en, semaforo: 'derivada', resolvio: 'humano', por: aut.derivada.por || f.por, motivo: '', detalle: `Requiere internación o cirugía: la sigue Internaciones y cirugías (${aut.derivada.numero || ''}).`, correcciones: [] });
  }

  /** Aviso y botón «Derivar a Internaciones y Cirugías» cuando la orden pide internación o cirugía. */
  function derivarHTML(caso, soloVer) {
    const motivo = requiereInt(caso);
    const puede = !soloVer && datos.escribe('autorizaciones');
    return `<div class="au-derivar${motivo ? ' is-requiere' : ''}">
        ${icon('bed', 'i-sm')}
        <div><strong>${motivo ? 'Este pedido requiere internación o cirugía: no se autoriza como ambulatorio' : 'Solo prácticas ambulatorias'}</strong>
          <p>${motivo ? `La orden dice «${esc(motivo)}». Derivalo a Internaciones y cirugías: ese sector lo gestiona con el sanatorio (ingreso, cirugía, días autorizados y prótesis).` : 'Laboratorios, consultas de especialistas, radiografías, ecografías y estudios. Si el pedido requiere internación o cirugía, derivalo.'}</p></div>
        ${puede ? `<button type="button" class="btn btn-sm${motivo ? ' btn-primary' : ''}" data-action="derivar-int">${icon('bed', 'i-sm')} Derivar a Internaciones y Cirugías</button>` : ''}
      </div>`;
  }
  /** Deriva el caso abierto (real o de ejemplo) y abre el próximo de la bandeja. */
  function derivar(ctx, caso) {
    const motivo = requiereInt(caso);
    ui.modal({
      title: 'Derivar a Internaciones y Cirugías',
      sub: `${esc(caso.numero)} · ${esc(caso.practica)} · ${esc(caso.afiliado.nombre)}`,
      size: 'narrow',
      submitLabel: 'Derivar',
      body: `${motivo ? `<p class="small">La orden pide <strong>${esc(motivo)}</strong>: no se autoriza como práctica ambulatoria.</p>` : '<p class="small">El pedido sale de la bandeja de Autorizaciones y lo gestiona Internaciones y cirugías con el sanatorio.</p>'}${ui.form([{ name: 'notas', label: 'Nota para el sector (opcional)', type: 'textarea', span: 2, placeholder: 'Por ejemplo: el sanatorio pide el ingreso para el lunes.' }])}`,
      onSubmit(v) {
        const svc = SALUD.internacionesServicio;
        const p = caso.real ? svc.derivar(caso.id, (v.notas || '').trim()) : svc.derivarEjemplo(caso);
        p.then((r) => {
          const n = (r && r.internacion && r.internacion.numero) || '';
          if (!caso.real) {
            ejemplos.historial.push({ id: caso.id, numero: caso.numero, en: new Date().toISOString(), afiliado: caso.afiliado.nombre, dni: caso.afiliado.dni, practica: caso.practica, diagnostico: (caso.campos.diagnostico || {}).valor || '', semaforo: 'derivada', resolvio: 'humano', por: yo(), confianza: confianzaMedia(caso), correcciones: [], motivo: '', detalle: `Requiere internación o cirugía: la sigue Internaciones y cirugías${n ? ` (${n})` : ''}.`, notas: (v.notas || '').trim() });
            ejemplos.pendientes = ejemplos.pendientes.filter((x) => x.id !== caso.id);
          }
          if (ctx.state.trabajo) delete ctx.state.trabajo[caso.id];
          const sig = ordenar(estado().pendientes.filter((x) => x.id !== caso.id))[0];
          ctx.state.casoId = sig ? sig.id : null;
          ctx.state.visor = null;
          ui.toast(`${caso.numero} derivada a Internaciones y cirugías${n ? ` (${n})` : ''}. ${sig ? 'Sigue el próximo caso.' : 'La bandeja quedó al día.'}`);
          ctx.render();
        }).catch((e) => ui.toast(e.message, 'warn'));
        return undefined;
      }
    });
  }
  /** Deriva un pedido desde la mesa de entradas. */
  function derivarMesa(ctx, id) {
    const aut = datos.get('autorizaciones', id);
    if (!aut) return;
    const motivo = requiereInt(aut);
    ui.modal({
      title: 'Derivar a Internaciones y Cirugías',
      sub: `${esc(aut.numero || '')} · ${esc(aut.practica || '')} · ${esc(aut.beneficiario || '')}`,
      size: 'narrow',
      submitLabel: 'Derivar',
      body: `${motivo ? `<p class="small">El pedido dice <strong>${esc(motivo)}</strong>: no se autoriza como práctica ambulatoria.</p>` : '<p class="small">El pedido sale de Autorizaciones y lo gestiona Internaciones y cirugías con el sanatorio.</p>'}${ui.form([{ name: 'notas', label: 'Nota para el sector (opcional)', type: 'textarea', span: 2 }])}`,
      onSubmit(v) {
        SALUD.internacionesServicio.derivar(id, (v.notas || '').trim())
          .then((r) => { ui.toast(`${aut.numero || 'El pedido'} derivado a Internaciones y cirugías${r && r.internacion ? ` (${r.internacion.numero})` : ''}.`); ctx.render(); })
          .catch((e) => ui.toast(e.message, 'warn'));
        return undefined;
      }
    });
  }

  function reales() {
    const todas = datos.all('autorizaciones').filter((x) => x.lectura && x.area !== 'Legales' && x.area !== 'Internaciones');
    return {
      pendientes: todas.filter((x) => ABIERTAS_IA.includes(x.estado) && x.lectura.estado !== 'leyendo').map(casoReal),
      leyendo: todas.filter((x) => ABIERTAS_IA.includes(x.estado) && x.lectura.estado === 'leyendo'),
      historial: todas.filter((x) => (['aprobada', 'rechazada'].includes(x.estado) && deHoy(x.resueltaEn)) || (x.estado === 'observada' && deHoy(ultimo(x.historial).en))).map(filaReal)
        .concat(datos.all('autorizaciones').filter((x) => x.lectura && x.area === 'Internaciones' && x.derivada && deHoy(x.derivada.en)).map(filaDerivada))
    };
  }

  /* ======================================================================
     4. Estado de la consola
     ====================================================================== */
  /** Ejemplos en memoria (solo la demostración); los reales se leen de los datos cada vez. */
  let ejemplos = null;
  function estado() {
    if (!ejemplos) ejemplos = datos.modo === 'servidor' ? { pendientes: [], historial: [] } : { pendientes: ejemplosPendientes(), historial: ejemplosHistorial() };
    const r = reales();
    return { pendientes: r.pendientes.concat(ejemplos.pendientes), historial: r.historial.concat(ejemplos.historial), leyendo: r.leyendo };
  }
  /** Casos amarillos (la entrada documentada para conectar otras fuentes). */
  const cargarDatosPendientes = () => estado().pendientes;
  /** Urgentes primero; después, los que más esperan. */
  const ordenar = (l) => l.slice().sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.recibidaEn).localeCompare(String(b.recibidaEn)));
  const casoAbierto = (st) => (st.casoId ? estado().pendientes.find((x) => x.id === st.casoId) || null : null);

  /** Lo que la auditora va cambiando en cada caso (sobrevive a los re-render). */
  function trabajo(st, caso) {
    st.trabajo = st.trabajo || {};
    if (!st.trabajo[caso.id]) st.trabajo[caso.id] = { valores: {}, confirmados: {}, controles: {}, notas: '', items: {}, extras: [] };
    return st.trabajo[caso.id];
  }
  /* ---------- Datos de la orden ---------- */
  const valores = (caso, w) => CAMPOS.reduce((o, c) => Object.assign(o, { [c.id]: w.valores[c.id] != null ? w.valores[c.id] : caso.campos[c.id].valor }), {});
  const normal = (id, v) => (id === 'dni' ? dig(v) : String(v == null ? '' : v).trim());
  const dudosoCampo = (f) => f.ilegible || f.confianza < UMBRAL_CONFIANZA;
  const corregido = (caso, w, id) => w.valores[id] != null && normal(id, w.valores[id]) !== normal(id, caso.campos[id].valor);
  const revisado = (caso, w, id) => (!caso.campos[id].ilegible && !!w.confirmados[id]) || corregido(caso, w, id);
  /* ---------- Prácticas ---------- */
  /** Las prácticas leídas más las que agregó la auditora. */
  const itemsDe = (caso, w) => caso.items.concat(w.extras.map((x) => ({ id: x.id, texto: '', interpretacion: '', codigo: '', cantidad: 1, confianza: 1, ilegible: false, agregado: true, alternativas: [], nota: '', region: null })));
  const tItem = (w, it) => w.items[it.id] || {};
  const codigoItem = (w, it) => (tItem(w, it).codigo != null ? tItem(w, it).codigo : it.codigo || '');
  const quitado = (w, it) => !!tItem(w, it).quitado;
  const dudosoItem = (it) => !it.agregado && (it.ilegible || it.confianza < UMBRAL_CONFIANZA || !it.codigo);
  const corregidoItem = (w, it) => tItem(w, it).codigo != null && dig(tItem(w, it).codigo) !== dig(it.codigo);
  const revisadoItem = (w, it) => quitado(w, it) || corregidoItem(w, it) || (!it.ilegible && !!tItem(w, it).confirmado && !!it.codigo);
  function errorItem(w, it) {
    if (quitado(w, it)) return '';
    const cod = codigoItem(w, it);
    if (!dig(cod)) return it.ilegible ? 'No se pudo leer: mirá la foto y cargá el código, o quitala.' : 'Falta el código.';
    const n = nomenclador(cod);
    if (!n) return 'Ese código no está en el nomenclador del plan.';
    if (n.cobertura === 'excluida') return 'No cubierta por el PMO ni por el plan: quitala o rechazá la autorización.';
    return '';
  }
  /* ---------- Resumen del caso ---------- */
  function confianzaMedia(caso) {
    const l = CAMPOS.map((c) => caso.campos[c.id].confianza).concat(caso.items.map((i) => (i.ilegible ? 0 : i.confianza)));
    return l.length ? l.reduce((s, x) => s + x, 0) / l.length : 0;
  }
  function dudas(caso) {
    const ilegibles = CAMPOS.filter((c) => caso.campos[c.id].ilegible).length + caso.items.filter((i) => i.ilegible).length;
    const dudosos = CAMPOS.filter((c) => !caso.campos[c.id].ilegible && dudosoCampo(caso.campos[c.id])).length + caso.items.filter((i) => !i.ilegible && dudosoItem(i)).length;
    return { ilegibles, dudosos };
  }
  const textoDudas = (d) => [d.ilegibles ? `${d.ilegibles} sin leer` : '', d.dudosos ? `${d.dudosos} dato${d.dudosos > 1 ? 's' : ''} dudoso${d.dudosos > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ') || 'sin datos dudosos';

  /* ======================================================================
     5. Reglas antes de aprobar (el «humano en el medio»)
     ====================================================================== */
  /**
   * Valida lo que quedó en el formulario y arma la lista «Antes de aprobar».
   * Aprobar se habilita solo si todo está en orden:
   *   · lo que la IA no pudo leer fue resuelto mirando la foto (cargado o quitado);
   *   · cada dato de confianza baja fue confirmado o corregido a mano;
   *   · cada práctica que queda tiene un código válido y está cubierta;
   *   · el DNI coincide; la orden está vigente; hay diagnóstico;
   *   · los controles propios del caso (oncología, cirugía…) están tildados.
   */
  function revisar(caso, w) {
    const v = valores(caso, w);
    const hoy = h.hoy();
    const err = {};
    err.diagnostico = String(v.diagnostico).trim().length < 4 ? 'Escribí el diagnóstico.' : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.fecha || '')) err.fecha = caso.campos.fecha.ilegible || !caso.campos.fecha.valor ? 'Cargá la fecha mirando la orden.' : 'Fecha inválida.';
    else {
      const d = fx.dias(v.fecha, hoy);
      err.fecha = d < 0 ? 'La fecha es posterior a hoy.' : d > VIGENCIA_DIAS ? `Orden vencida: tiene ${d} días (la vigencia es de ${VIGENCIA_DIAS}).` : '';
    }
    const dniAf = dig(caso.afiliado.dni);
    err.dni = dig(v.dni).length < 7 ? 'DNI incompleto.' : dniAf && dig(v.dni) !== dniAf ? `No coincide con el DNI del paciente (${dniTexto(dniAf)}).` : '';
    const items = itemsDe(caso, w);
    const activos = items.filter((it) => !quitado(w, it));
    const errItems = {};
    items.forEach((it) => { errItems[it.id] = errorItem(w, it); });
    const ileg = CAMPOS.filter((c) => caso.campos[c.id].ilegible).map((c) => revisado(caso, w, c.id)).concat(items.filter((it) => it.ilegible).map((it) => revisadoItem(w, it)));
    const dud = CAMPOS.filter((c) => !caso.campos[c.id].ilegible && dudosoCampo(caso.campos[c.id])).map((c) => revisado(caso, w, c.id)).concat(items.filter((it) => !it.ilegible && dudosoItem(it)).map((it) => revisadoItem(w, it)));
    const cuenta = (l) => l.filter(Boolean).length;
    const validas = activos.filter((it) => !errItems[it.id]).length;
    const lista = [];
    if (ileg.length) lista.push({ ok: cuenta(ileg) === ileg.length, texto: `Lo que la IA no pudo leer, resuelto mirando la foto (${cuenta(ileg)} de ${ileg.length})` });
    lista.push(
      { ok: cuenta(dud) === dud.length, texto: dud.length ? `Datos dudosos confirmados o corregidos (${cuenta(dud)} de ${dud.length})` : 'La IA leyó el resto con confianza alta' },
      { ok: activos.length > 0 && validas === activos.length, texto: activos.length ? `Prácticas con código válido y cubiertas (${validas} de ${activos.length})` : 'Al menos una práctica para autorizar' },
      { ok: !err.dni, texto: 'El DNI coincide con el del paciente' },
      { ok: !err.fecha, texto: `Orden vigente (hasta ${VIGENCIA_DIAS} días)` },
      { ok: !err.diagnostico, texto: 'Diagnóstico completo' }
    );
    (caso.controles || []).forEach((t, i) => lista.push({ ok: !!w.controles[i], texto: t, control: i }));
    // Padrón General: una credencial suspendida por documentación o dada de baja no habilita prestaciones
    if (caso.cobertura) lista.push({ ok: !caso.bloqueada, texto: caso.bloqueada ? `Credencial bloqueada en el Padrón General (${caso.cobertura.texto}): no se pueden autorizar prestaciones` : `Cobertura en el Padrón General: ${caso.cobertura.texto}` });
    // Solo ambulatorio: lo que requiere internación o cirugía no se aprueba acá, se deriva al sector
    if (requiereInt(caso)) lista.push({ ok: false, texto: 'Requiere internación o cirugía: no se autoriza como ambulatorio. Derivalo a Internaciones y cirugías' });
    return { err, errItems, activos, lista, puedeAprobar: lista.every((x) => x.ok) };
  }

  /* ======================================================================
     6. Visor de la orden: zoom, desplazamiento, rotación y marcas de la IA
     ====================================================================== */
  // Se manipula el DOM directo (sin re-render) para que el zoom sea fluido.
  // La transformación usa el centro de la hoja: pantalla = centro + (x, y) + giro · zoom · punto.
  /** URL y tamaño real de las fotos de los casos reales (se piden una vez). */
  const urls = {};
  const medidas = {};
  const hojaDe = (st) => { const c = casoAbierto(st); return (c && c.docId && medidas[c.docId]) || HOJA; };
  const imagenDe = (caso) => caso.imagen || (caso.docId ? urls[caso.docId] : null) || null;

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
    const H = hojaDe(st);
    const acostada = Math.abs(st.visor.r % 180) === 90;
    const w = acostada ? H.alto : H.ancho;
    const alto = acostada ? H.ancho : H.alto;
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
    if (!l || !region || !st.visor) return;
    const H = hojaDe(st);
    const v = st.visor;
    const p = { x: (region.x + region.w / 2 - 0.5) * H.ancho, y: (region.y + region.h / 2 - 0.5) * H.alto };
    const z = Math.min(3 * (HOJA.ancho / H.ancho) + 0.6, Math.max(zoomAjuste(st), Math.min((l.clientWidth * 0.85) / (region.w * H.ancho), (l.clientHeight * 0.45) / (region.h * H.alto))));
    const a = (v.r * Math.PI) / 180;
    Object.assign(v, { z, x: -z * (p.x * Math.cos(a) - p.y * Math.sin(a)), y: -z * (p.x * Math.sin(a) + p.y * Math.cos(a)) });
    aplicarVisor(st, true);
  }
  /** Resalta en la foto la zona de un dato (al pasar el mouse, al escribir o al pedir «ver en la orden»). */
  function marcarRegion(id) {
    document.querySelectorAll('.au-region').forEach((r) => r.classList.toggle('is-activa', r.dataset.region === id));
  }
  /** Zona de la foto de una clave «dni», «item:i3» o «linea:4». */
  function regionDe(caso, clave) {
    const [tipo, id] = String(clave).includes(':') ? String(clave).split(':') : ['campo', clave];
    if (tipo === 'item') { const it = caso.items.find((x) => x.id === id); return it ? it.region : null; }
    if (tipo === 'linea') { const l = caso.transcripcion[Number(id)]; return l ? l.region : null; }
    return caso.campos[id] ? caso.campos[id].region : null;
  }

  /* ======================================================================
     7. Pantalla de la consola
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
        ${tarjeta('amarillo', 'Pendientes de revisión', s.pendientes.length, [urgentes ? `${urgentes} urgente${urgentes > 1 ? 's' : ''}` : 'Sin urgentes', enEspera ? `${enEspera} esperando al afiliado` : '', s.leyendo.length ? `${s.leyendo.length} leyéndose` : ''].filter(Boolean).join(' · '), 'data-action="ir-bandeja"')}
        ${tarjeta('rojo', 'Rechazadas', cuenta('rojo'), `${cuenta('rojo', 'ia')} automáticas · ${cuenta('rojo', 'humano')} por auditoría`, 'data-action="filtro-hist" data-f="rojo"')}
      </div>`;
  }

  const chipOrigen = (p) => (p.ejemplo ? '<span class="au-tag">Ejemplo</span>' : p.lectura && TIPO_DOC[p.lectura.tipo] ? `<span class="au-tag is-real">${esc(TIPO_DOC[p.lectura.tipo])}</span>` : p.real ? '<span class="au-tag is-real">Sin leer</span>' : '');

  /** Bandeja: la fila de casos amarillos (cuando no hay ninguno abierto). */
  function bandeja(s) {
    const pend = ordenar(s.pendientes);
    const leyendo = s.leyendo.length ? `<p class="au-leyendo"><span class="au-girando" aria-hidden="true"></span>${s.leyendo.length === 1 ? 'Una orden se está leyendo' : `${s.leyendo.length} órdenes se están leyendo`} con IA (${s.leyendo.map((x) => esc(x.numero)).join(', ')}): si necesitan una persona, aparecen acá.</p>` : '';
    if (!pend.length) {
      return `${leyendo}<div class="au-vacia">${icon('check-circle', 'i-lg')}<div><strong>Bandeja al día</strong><p>No quedan casos para revisar. Las órdenes que la IA no pueda resolver sola aparecen acá.</p></div></div>`;
    }
    return `${leyendo}<ol class="au-cola">${pend.map((p) => {
      const c = confianzaMedia(p);
      return `<li><button type="button" class="au-caso" data-action="abrir" data-id="${esc(p.id)}">
          <span class="au-caso-hora"><strong>${hora(p.recibidaEn)}</strong><small>${hace(p.recibidaEn)}</small></span>
          <span class="au-caso-quien"><strong>${esc(p.afiliado.nombre)} ${chipOrigen(p)}</strong><small>${p.afiliado.dni ? `DNI ${dniTexto(p.afiliado.dni)}` : 'Sin DNI en el padrón'}${p.afiliado.plan ? ` · ${esc(p.afiliado.plan)}` : ''}</small></span>
          <span class="au-caso-que"><strong>${esc(p.practica)}</strong><small>${punto('amarillo')}${esc(p.motivo)}${p.urgente ? ` · <b class="au-urgente">Urgente</b>` : ''}</small></span>
          <span class="au-caso-ia"><span class="au-barra" aria-hidden="true"><span style="width:${Math.round(c * 100)}%"></span></span><small>Lectura ${p.lectura.estado === 'lista' ? pct(c) : 'manual'} · ${esc(p.lectura.estado === 'lista' ? textoDudas(dudas(p)) : 'la IA no la leyó')}</small></span>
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

  /** Marcas sobre la foto: datos, prácticas (las ilegibles en rojo) y las líneas de la transcripción (al pedirlas). */
  function regionesHTML(caso, w) {
    // En las fotos reales la etiqueta va al costado (afuera si hay lugar a la derecha): arriba taparía el renglón anterior.
    const lado = (r) => (!caso.real ? '' : r.x + r.w < 0.72 ? ' etq-afuera' : ' etq-dentro');
    const caja = (clave, r, txt, cls) => (r ? `<div class="au-region ${cls}${lado(r)}" data-region="${esc(clave)}" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%"><span>${esc(txt)}</span></div>` : '');
    const campos = CAMPOS.map((c) => { const f = caso.campos[c.id]; return caja(c.id, f.region, f.ilegible ? `${c.label} · no se pudo leer` : `${c.label} · ${pct(f.confianza)}`, f.ilegible ? 'is-ilegible' : dudosoCampo(f) ? 'is-dudosa' : ''); }).join('');
    const items = caso.items.map((it) => caja(`item:${it.id}`, it.region, it.ilegible ? 'No se pudo leer' : `${it.interpretacion || it.texto} · ${pct(it.confianza)}`, `is-item${it.ilegible ? ' is-ilegible' : dudosoItem(it) ? ' is-dudosa' : ''}`)).join('');
    const lineas = caso.transcripcion.map((l, i) => caja(`linea:${i}`, l.region, l.ilegible ? 'No se pudo leer' : 'Esta línea', `is-linea${l.ilegible ? ' is-ilegible' : ''}`)).join('');
    return campos + items + lineas;
  }

  /** Columna izquierda: la foto original con zoom y las marcas de dónde leyó la IA. */
  function visorHTML(caso, st) {
    const marcas = st.marcas !== false;
    const src = imagenDe(caso);
    const pie = `${icon('camera', 'i-sm')} Enviada por ${esc(caso.origen)} a las ${hora(caso.recibidaEn)}${caso.real ? ' · las marcas de la IA son aproximadas' : ''}`;
    if (caso.real && !caso.docId) {
      return `<section class="au-visor" aria-label="Orden médica original"><div class="au-visor-lienzo is-vacio"><p>${icon('alert', 'i-lg')}No se encontró la foto de la orden.<br>Pedile al afiliado que la vuelva a subir.</p></div><p class="au-visor-pie">${pie}</p></section>`;
    }
    if (caso.esPdf) {
      return `<section class="au-visor" aria-label="Orden médica original">
        <div class="au-visor-barra"><span class="au-visor-tit">${icon('file', 'i-sm')} Orden en PDF</span>${src ? `<a class="btn btn-sm btn-ghost" href="${esc(src)}" target="_blank" rel="noopener">${icon('external', 'i-sm')} Abrir en otra pestaña</a>` : ''}</div>
        <div class="au-visor-lienzo is-pdf">${src ? `<iframe class="au-pdf" src="${esc(src)}" title="Orden médica de ${esc(caso.afiliado.nombre)}"></iframe>` : '<p class="au-cargando">Cargando el PDF…</p>'}</div>
        <p class="au-visor-pie">${pie}</p></section>`;
    }
    const H = (caso.docId && medidas[caso.docId]) || HOJA;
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
        <div class="au-visor-hoja${marcas ? '' : ' sin-marcas'}${caso.real ? ' is-real' : ''}" id="au-hoja" style="width:${H.ancho}px;height:${H.alto}px;margin:-${H.alto / 2}px 0 0 -${H.ancho / 2}px;--au-k:${(H.ancho / HOJA.ancho).toFixed(3)}">
          ${src ? `<img src="${esc(src)}" alt="Foto de la orden médica de ${esc(caso.afiliado.nombre)}" draggable="false">` : '<p class="au-cargando">Cargando la foto…</p>'}
          ${regionesHTML(caso, trabajo(st, caso))}
        </div>
      </div>
      <p class="au-visor-pie">${pie} · Ctrl + rueda o pellizco: zoom · arrastrá para mover · doble clic: acercar</p>
    </section>`;
  }

  /* ---------- Transcripción «a máquina» ---------- */
  function transcripcionHTML(caso) {
    const l = caso.lectura;
    if (l.estado !== 'lista') {
      const porque = l.estado === 'sin_ia' ? l.motivo || 'La lectura con IA no está activa.' : l.motivo ? `La lectura falló: ${l.motivo}` : 'La lectura falló.';
      return `<div class="au-transc is-vacia">${icon('eye', 'i-sm')}<div><strong>La IA no leyó esta orden.</strong><p>${esc(porque)} Leela en la foto y cargá abajo las prácticas y los datos.</p></div></div>`;
    }
    if (!caso.transcripcion.length) return '';
    const sinLeer = caso.transcripcion.filter((x) => x.ilegible || ILEGIBLE.test(x.texto)).length;
    ILEGIBLE.lastIndex = 0;
    const linea = (x, i) => {
      const attrs = `data-campo="linea:${i}"`;
      const ver = x.region ? `<button type="button" class="au-link au-ver-linea" data-action="ubicar" ${attrs} title="Ver esta línea en la foto">${icon('eye', 'i-xs')}</button>` : '';
      const limpio = String(x.texto || '').replace(ILEGIBLE, '').trim();
      const txt = x.ilegible && !limpio ? marcaIlegible('ubicar', attrs) : esc(x.texto).replace(ILEGIBLE, () => marcaIlegible('ubicar', attrs));
      return `<li class="${x.ilegible ? 'is-ilegible' : x.confianza < UMBRAL_CONFIANZA ? 'is-dudosa' : ''}"><span class="au-transc-txt">${txt}</span>${!x.ilegible && x.confianza < UMBRAL_CONFIANZA ? `<span class="au-conf is-baja" title="Confianza de la lectura">${pct(x.confianza)}</span>` : ''}${ver}</li>`;
    };
    return `<details class="au-transc" open>
      <summary>${icon('file', 'i-sm')} Transcripción de la orden <small>lo que dice el papel, pasado a máquina${sinLeer ? ` · <b>${sinLeer} parte${sinLeer > 1 ? 's' : ''} sin leer</b>` : ''}</small></summary>
      <ol class="au-transc-lineas">${caso.transcripcion.map(linea).join('')}</ol>
      ${l.medico || l.firma != null ? `<p class="au-transc-pie">${l.medico ? `${icon('stethoscope', 'i-xs')} ${esc(l.medico)} · ` : ''}Firma ${l.firma ? 'sí' : '<b>no se ve</b>'} · Sello ${l.sello ? 'sí' : 'no'}${l.tipo ? ` · ${esc(TIPO_DOC[l.tipo] || l.tipo)}` : ''}${l.calidad === 'mala' ? ` · <b>foto de mala calidad${(l.problemas || []).length ? ` (${esc(l.problemas.join(', '))})` : ''}</b>` : ''}</p>` : ''}
      ${l.dudas && l.dudas.length ? `<ul class="au-transc-dudas">${l.dudas.map((d) => `<li>${icon('sparkles', 'i-xs')}${esc(d)}</li>`).join('')}</ul>` : ''}
    </details>`;
  }

  /* ---------- Prácticas pedidas, una por una ---------- */
  function claseItem(w, it, r) {
    return [quitado(w, it) ? 'is-quitado' : '', it.ilegible ? 'is-ilegible' : '', dudosoItem(it) ? (revisadoItem(w, it) ? 'is-revisado' : 'is-dudoso') : '', corregidoItem(w, it) ? 'is-corregido' : '', r.errItems[it.id] ? 'is-error' : ''].filter(Boolean).join(' ');
  }
  function estadoItem(w, it, r) {
    const partes = [];
    if (quitado(w, it)) return `<p class="au-nota">${icon('x', 'i-xs')}<span>Quitada: no se autoriza.</span></p>`;
    if (it.nota) partes.push(`<p class="au-nota">${icon('sparkles', 'i-xs')}<span>${esc(it.nota)}</span></p>`);
    const n = nomenclador(codigoItem(w, it));
    if (n && !r.errItems[it.id]) partes.push(`<p class="au-ok">${icon('check', 'i-xs')}<span>${esc(n.nombre)} · ${esc(COBERTURA[n.cobertura] || n.cobertura)}${n.complejidad === 'alta' ? ` · ${esc(O.REVISION[n.revision] || 'Alta complejidad')}` : ''}</span></p>`);
    if (r.errItems[it.id]) partes.push(`<p class="au-error">${icon('alert', 'i-xs')}<span>${esc(r.errItems[it.id])}</span></p>`);
    if (corregidoItem(w, it)) partes.push(`<p class="au-corregido">${icon('edit', 'i-xs')}<span>Corregido a mano · la IA ${it.codigo ? `leyó «${esc(it.codigo)}»` : 'no le puso código'}</span> <button type="button" class="au-link" data-action="item-restaurar" data-item="${esc(it.id)}">Volver a la lectura</button></p>`);
    return partes.join('');
  }
  function botonItem(w, it) {
    if (corregidoItem(w, it)) return `${icon('edit', 'i-sm')} Corregido`;
    return `${icon('check', 'i-sm')} ${tItem(w, it).confirmado ? 'Confirmado' : 'Confirmar'}`;
  }
  function itemHTML(caso, it, k, w, r, soloVer) {
    const fuera = quitado(w, it);
    const confirmable = dudosoItem(it) && !it.ilegible;
    const texto = it.agregado ? '<span class="au-item-nuevo">Agregada por auditoría</span>'
      : it.ilegible && !String(it.texto || '').replace(ILEGIBLE, '').trim() ? marcaIlegible('ubicar', `data-campo="item:${esc(it.id)}"`, 'No se pudo leer')
        : `«${esc(it.texto).replace(ILEGIBLE, () => marcaIlegible('ubicar', `data-campo="item:${esc(it.id)}"`))}»`;
    return `<div class="au-item ${claseItem(w, it, r)}" id="au-item-${esc(it.id)}" data-campo="item:${esc(it.id)}">
      <div class="au-campo-cab">
        <span class="au-item-n">${k + 1}</span>
        <span class="au-item-texto">${texto}</span>
        ${it.agregado ? '' : `<span class="au-conf${dudosoItem(it) ? ' is-baja' : ''}" title="Confianza de la lectura">${it.ilegible ? 'sin leer' : pct(it.confianza)}</span>`}
        ${it.region ? `<button type="button" class="au-link au-ubicar" data-action="ubicar" data-campo="item:${esc(it.id)}" title="Ver dónde está en la orden">${icon('eye', 'i-xs')} Ver en la orden</button>` : ''}
      </div>
      ${it.interpretacion && !it.ilegible ? `<p class="au-item-interp">${icon('sparkles', 'i-xs')} La IA entendió: <strong>${esc(it.interpretacion)}</strong>${it.cantidad > 1 ? ` · × ${it.cantidad}` : ''}${it.esMedicamento ? ' · medicamento' : ''}</p>` : ''}
      ${it.alternativas && it.alternativas.length && !soloVer && !fuera ? `<p class="au-alts">Puede ser: ${it.alternativas.map((a) => { const p = O.buscarPractica(a); return `<button type="button" class="au-alt" data-action="item-alt" data-item="${esc(it.id)}" data-alt="${esc(a)}"${p ? '' : ' disabled'}>${esc(a)}${p ? ` <small>${esc(p.codigo)}</small>` : ''}</button>`; }).join('')}</p>` : ''}
      <div class="au-campo-ctl">
        <input class="input au-item-cod" id="au-cod-${esc(it.id)}" type="text" inputmode="numeric" value="${esc(codigoItem(w, it))}" data-input="item-${k}" data-item="${esc(it.id)}" placeholder="Código del nomenclador" aria-label="Código del nomenclador de la práctica ${k + 1}" aria-describedby="au-item-estado-${esc(it.id)}"${soloVer || fuera ? ' readonly' : ''} autocomplete="off">
        ${confirmable && !soloVer && !fuera ? `<button type="button" class="btn btn-sm au-confirmar" data-action="item-confirmar" data-item="${esc(it.id)}" aria-pressed="${revisadoItem(w, it)}"${corregidoItem(w, it) ? ' disabled' : ''}>${botonItem(w, it)}</button>` : ''}
        ${soloVer ? '' : `<button type="button" class="btn btn-sm btn-ghost au-quitar" data-action="item-quitar" data-item="${esc(it.id)}">${fuera ? `${icon('reply', 'i-sm')} Volver a incluir` : `${icon('x', 'i-sm')} Quitar`}</button>`}
      </div>
      <div class="au-campo-estado" id="au-item-estado-${esc(it.id)}">${estadoItem(w, it, r)}</div>
    </div>`;
  }
  function itemsHTML(caso, w, r, soloVer) {
    const items = itemsDe(caso, w);
    return `<div class="au-items" role="group" aria-label="Prácticas pedidas">
      <div class="au-items-cab"><span>Prácticas pedidas <small>${items.length ? `${r.activos.length} para autorizar${items.length > r.activos.length ? ` · ${items.length - r.activos.length} quitada${items.length - r.activos.length > 1 ? 's' : ''}` : ''}` : 'ninguna leída'}</small></span>
        ${soloVer || items.length >= MAX_ITEMS ? '' : `<button type="button" class="au-link" data-action="item-agregar">${icon('plus', 'i-xs')} Agregar práctica</button>`}</div>
      ${items.length ? items.map((it, k) => itemHTML(caso, it, k, w, r, soloVer)).join('') : `<p class="au-items-vacio">No hay prácticas leídas. Mirá la orden y agregalas con su código.</p>`}
    </div>`;
  }

  /* ---------- Datos de la orden ---------- */
  function clasesCampo(caso, id, w, r) {
    const f = caso.campos[id];
    return [f.ilegible ? 'is-ilegible' : '', dudosoCampo(f) ? (revisado(caso, w, id) ? 'is-revisado' : 'is-dudoso') : '', corregido(caso, w, id) ? 'is-corregido' : '', r.err[id] ? 'is-error' : ''].filter(Boolean).join(' ');
  }
  /** Debajo de cada dato: la nota de la IA, el error de validación y si se corrigió a mano. */
  function estadoCampo(caso, id, w, r) {
    const f = caso.campos[id];
    const partes = [];
    if (f.nota) partes.push(`<p class="au-nota">${icon('sparkles', 'i-xs')}<span>${esc(f.nota)}</span></p>`);
    if (r.err[id]) partes.push(`<p class="au-error">${icon('alert', 'i-xs')}<span>${esc(r.err[id])}</span></p>`);
    if (corregido(caso, w, id)) partes.push(`<p class="au-corregido">${icon('edit', 'i-xs')}<span>Corregido a mano${f.valor ? ` · la IA leyó «${esc(textoValor(id, f.valor))}»` : ''}</span> <button type="button" class="au-link" data-action="restaurar" data-campo="${id}">Volver a la lectura</button></p>`);
    return partes.join('');
  }
  function botonConfirmar(caso, id, w) {
    if (corregido(caso, w, id)) return `${icon('edit', 'i-sm')} Corregido`;
    return `${icon('check', 'i-sm')} ${w.confirmados[id] ? 'Confirmado' : 'Confirmar'}`;
  }
  function campoHTML(caso, c, w, r, soloVer) {
    const f = caso.campos[c.id];
    const v = valores(caso, w)[c.id];
    const bajo = dudosoCampo(f);
    return `<div class="au-campo ${clasesCampo(caso, c.id, w, r)}" id="au-campo-${c.id}" data-campo="${c.id}">
      <div class="au-campo-cab">
        <label for="au-in-${c.id}">${esc(c.label)}</label>
        <span class="au-conf${bajo ? ' is-baja' : ''}" title="Confianza de la lectura de la IA">${caso.lectura.estado !== 'lista' ? 'a completar' : f.ilegible ? `${icon('alert', 'i-xs')}no se pudo leer` : `${bajo ? icon('alert', 'i-xs') : ''}${pct(f.confianza)}${bajo ? ' · baja' : ''}`}</span>
        ${f.region ? `<button type="button" class="au-link au-ubicar" data-action="ubicar" data-campo="${c.id}" title="Ver dónde está en la orden">${icon('eye', 'i-xs')} Ver en la orden</button>` : ''}
      </div>
      <div class="au-campo-ctl">
        <input class="input" id="au-in-${c.id}" type="${c.tipo}" value="${esc(v)}" data-input="campo-${c.id}" data-campo="${c.id}"${c.teclado ? ` inputmode="${c.teclado}"` : ''}${c.placeholder ? ` placeholder="${esc(c.placeholder)}"` : ''} aria-describedby="au-estado-${c.id}"${soloVer ? ' readonly' : ''} autocomplete="off">
        ${bajo && !f.ilegible && !soloVer ? `<button type="button" class="btn btn-sm au-confirmar" data-action="confirmar" data-campo="${c.id}" aria-pressed="${revisado(caso, w, c.id)}"${corregido(caso, w, c.id) ? ' disabled' : ''}>${botonConfirmar(caso, c.id, w)}</button>` : ''}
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
  /** ¿Se puede volver a leer con IA desde acá? (con el servidor, o en el simulador si Claude lee imágenes). */
  const puedeReleer = (caso) => caso.real && caso.docId && puedeDecidir() && !!(datos.ia && datos.ia.disponible && (datos.modo === 'servidor' || (datos.ia.imagenes && !caso.esPdf)));

  /** Columna derecha: pedido, transcripción, prácticas, datos, lista de control y acciones. */
  function lecturaHTML(caso, st) {
    const w = trabajo(st, caso);
    const r = revisar(caso, w);
    const soloVer = !puedeDecidir();
    const lista = caso.lectura.estado === 'lista';
    const c = confianzaMedia(caso);
    return `<section class="au-lectura" aria-label="Lectura de la IA y decisión">
      <header class="au-lectura-cab">
        <div>
          <p class="au-num">${esc(caso.numero)} · ${esc(caso.origen)} · ${hora(caso.recibidaEn)} (${hace(caso.recibidaEn)}) ${chipOrigen(caso)}</p>
          <h3>${esc(caso.afiliado.nombre)}${caso.urgente ? ' <b class="au-urgente">Urgente</b>' : ''}</h3>
          <p class="au-sub">${[caso.afiliado.numero, caso.afiliado.plan, caso.afiliado.dni ? `DNI ${dniTexto(caso.afiliado.dni)}` : 'Sin DNI en el padrón'].filter(Boolean).map(esc).join(' · ')}</p>
          ${caso.cobertura ? `<p class="au-sub au-cobertura">${chipCob(caso.cobertura)}${caso.bloqueada ? ' <span>Bloqueada para prestaciones: no se puede aprobar.</span>' : ''}</p>` : ''}
        </div>
      </header>
      <div class="au-practica"><span>Práctica pedida</span><strong>${esc(caso.practica)}</strong>${caso.comentario ? `<small>Comentario del afiliado: ${esc(caso.comentario)}</small>` : ''}</div>
      <div class="au-motivo">${icon('alert', 'i-sm')}<div><strong>Por qué la revisa una persona: ${esc(caso.motivo)}</strong><p>${esc(caso.motivoDetalle)}</p></div></div>
      ${derivarHTML(caso, soloVer)}
      <div class="au-confianza">
        <span>${icon('sparkles', 'i-sm')} Lectura de la IA</span>
        <span class="au-barra" aria-hidden="true"><span style="width:${Math.round(c * 100)}%"></span></span>
        <strong>${lista ? pct(c) : '—'}</strong>
        <small>${lista ? `${esc(textoDudas(dudas(caso)))} (confianza baja: menos de ${pct(UMBRAL_CONFIANZA)})` : 'Sin lectura automática: la orden la lee una persona'}${puedeReleer(caso) ? ` · <button type="button" class="au-link" data-action="releer">${icon('refresh', 'i-xs')} Volver a leer con IA</button>` : ''}</small>
      </div>
      ${transcripcionHTML(caso)}
      ${itemsHTML(caso, w, r, soloVer)}
      <div class="au-campos" role="group" aria-label="Datos de la orden">${CAMPOS.map((cp) => campoHTML(caso, cp, w, r, soloVer)).join('')}</div>
      <label class="au-notas"><span>Notas de auditoría <small>(opcional, quedan en el registro)</small></span>
        <textarea class="textarea" id="au-notas" rows="2" data-input="notas" placeholder="Por ejemplo: se habló con el prestador…"${soloVer ? ' readonly' : ''}>${esc(w.notas)}</textarea></label>
      <div class="au-check" id="au-check">${checklist(r, soloVer)}</div>
      <div class="au-acciones">
        ${soloVer ? `<p class="au-solover">${icon('lock', 'i-sm')} Tu rol ve la consola en solo lectura.</p>` : ''}
        <button type="button" class="au-btn au-btn-aprobar" data-action="aprobar"${r.puedeAprobar && !soloVer ? '' : ' disabled'} aria-describedby="au-check">${icon('check', 'i-sm')} Aprobar ${r.activos.length > 1 ? `${r.activos.length} prácticas` : 'práctica'} <kbd>A</kbd></button>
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
    itemsDe(caso, w).forEach((it) => {
      const el = document.getElementById(`au-item-${it.id}`);
      if (!el) return;
      el.className = `au-item ${claseItem(w, it, r)}`;
      document.getElementById(`au-item-estado-${it.id}`).innerHTML = estadoItem(w, it, r);
      const b = el.querySelector('.au-confirmar');
      if (b) { b.innerHTML = botonItem(w, it); b.disabled = corregidoItem(w, it); b.setAttribute('aria-pressed', String(revisadoItem(w, it))); }
    });
    const ck = document.getElementById('au-check');
    if (ck) ck.innerHTML = checklist(r, !puedeDecidir());
    const ap = document.querySelector('.au-btn-aprobar');
    if (ap) {
      ap.disabled = !r.puedeAprobar || !puedeDecidir();
      ap.innerHTML = `${icon('check', 'i-sm')} Aprobar ${r.activos.length > 1 ? `${r.activos.length} prácticas` : 'práctica'} <kbd>A</kbd>`;
    }
  }

  /** Historial de solo lectura: lo resuelto por la IA y por auditoría. */
  function historialHTML(s, st) {
    const f = st.hist || 'todas';
    const n = (sem) => s.historial.filter((x) => x.semaforo === sem).length;
    const filtros = [['todas', 'Todas', s.historial.length], ['verde', 'Autorizadas', n('verde')], ['rojo', 'Rechazadas', n('rojo')], ['espera', 'Esperando al afiliado', n('espera')]].concat(n('derivada') ? [['derivada', 'Derivadas a Internaciones', n('derivada')]] : []);
    const filas = s.historial.filter((x) => f === 'todas' || x.semaforo === f).slice().sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return `<section class="au-historial" id="au-historial" aria-label="Historial del día">
      <header class="au-seccion-cab"><div><h2>Historial del día</h2><p>Lo que la IA resolvió sola (verde y rojo) y lo que decidió auditoría. Solo lectura.</p></div></header>
      <div class="au-filtros" role="group" aria-label="Filtrar el historial">${filtros.map(([k, t, c]) => `<button type="button" class="au-filtro${f === k ? ' is-on' : ''}" data-action="filtro-hist" data-f="${k}" aria-pressed="${f === k}">${k !== 'todas' ? punto(k) : ''}${esc(t)} <span>${c}</span></button>`).join('')}</div>
      ${ui.table({
        cols: [
          { label: 'Hora', cell: (x) => `<span class="mono">${hora(x.en)}</span><span class="sub-line">${esc(x.numero)}</span>` },
          { label: 'Afiliado', primary: true, cell: (x) => `<strong>${esc(x.afiliado)}</strong><span class="sub-line">${x.dni ? `DNI ${dniTexto(x.dni)}` : ''}</span>` },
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
    const hayEjemplos = s.pendientes.some((x) => x.ejemplo);
    return `<div class="au">
      ${tarjetas(s)}
      <section class="au-consola" id="au-consola" aria-label="Bandeja de auditoría">
        <header class="au-seccion-cab">
          <div><h2>Bandeja de auditoría</h2><p>${punto('amarillo')}Órdenes que la IA derivó a una persona: partes que no pudo leer, alta complejidad, medicación oncológica o fotos dudosas.${hayEjemplos ? ' Los casos marcados <span class="au-tag">Ejemplo</span> son de demostración; las órdenes que se suben desde la App (Afiliados → App) aparecen acá con su lectura.' : ''}</p></div>
          <p class="au-atajos" aria-label="Atajos de teclado"><kbd>A</kbd> aprobar · <kbd>R</kbd> rechazar · <kbd>F</kbd> pedir foto · <kbd>J</kbd>/<kbd>K</kbd> casos · <kbd>+</kbd>/<kbd>−</kbd> zoom · <kbd>Esc</kbd> volver</p>
        </header>
        ${caso ? `${franja(pend, caso)}<div class="au-split">${visorHTML(caso, st)}${lecturaHTML(caso, st)}</div>` : bandeja(s)}
      </section>
      ${historialHTML(s, st)}
    </div>`;
  }

  /* ======================================================================
     8. Decisiones
     ====================================================================== */
  /** Qué cambió la auditora respecto de la lectura de la IA (sirve para auditar y para medir el motor). */
  function cambios(caso, w) {
    const v = valores(caso, w);
    const items = itemsDe(caso, w);
    const nombreItem = (it, k) => `Práctica ${k + 1}${it.texto && !it.ilegible ? ` «${it.texto.slice(0, 40)}»` : it.ilegible ? ' (no se pudo leer)' : ''}`;
    const correcciones = CAMPOS.filter((c) => corregido(caso, w, c.id)).map((c) => ({ campo: c.label, ia: caso.campos[c.id].ilegible ? 'no se pudo leer' : textoValor(c.id, caso.campos[c.id].valor), final: textoValor(c.id, v[c.id]) }))
      .concat(items.map((it, k) => [it, k]).filter(([it]) => !it.agregado && !quitado(w, it) && corregidoItem(w, it)).map(([it, k]) => ({ campo: nombreItem(it, k), ia: it.codigo || (it.ilegible ? 'no se pudo leer' : 'sin código'), final: dig(codigoItem(w, it)) })));
    const quitadas = items.filter((it) => quitado(w, it) && !it.agregado).map((it, k) => it.interpretacion || it.texto || `práctica ${k + 1}`);
    const activos = items.filter((it) => !quitado(w, it));
    const agregadas = activos.filter((it) => it.agregado).map((it) => dig(codigoItem(w, it)));
    const practicas = activos.map((it) => { const n = nomenclador(codigoItem(w, it)); return { codigo: dig(codigoItem(w, it)), nombre: n ? n.nombre : it.interpretacion || it.texto, cantidad: it.cantidad || 1 }; });
    return { v, correcciones, quitadas, agregadas, practicas };
  }

  /**
   * Cierra el caso. Los reales se guardan en la autorización (el afiliado lo
   * ve en la App); los de ejemplo, en el historial en memoria. Después abre el
   * próximo caso de la bandeja.
   */
  function cerrarCaso(ctx, caso, resultado, extra = {}) {
    const st = ctx.state;
    const w = trabajo(st, caso);
    const k = cambios(caso, w);
    const ahora = new Date().toISOString();
    if (caso.real) {
      const aut = datos.get('autorizaciones', caso.id);
      if (!aut) { ui.toast('Esa autorización ya no está.', 'warn'); return; }
      const estadoNuevo = { verde: 'aprobada', rojo: 'rechazada', espera: 'observada' }[resultado];
      const auditoriaIA = { por: yo(), en: ahora, semaforoIA: (aut.semaforo || {}).color || null, correcciones: k.correcciones, quitadas: k.quitadas, agregadas: k.agregadas, diagnostico: k.v.diagnostico, motivo: extra.motivo || '', detalle: extra.detalle || '', notas: w.notas.trim() };
      const patch = { estado: estadoNuevo, auditoriaIA, resolvio: 'humano', historial: (aut.historial || []).concat([{ estado: estadoNuevo, en: ahora, por: yo() }]) };
      if (resultado === 'verde') Object.assign(patch, { vence: fx.sumarDias(h.hoy(), O.VIGENCIA_AUTORIZACION_DIAS), resueltaEn: ahora, observacion: '', practicas: k.practicas, practica: k.practicas.map((p) => p.nombre).join(' · ').slice(0, 200), codigo: k.practicas.map((p) => p.codigo).join(', ') });
      if (resultado === 'rojo') Object.assign(patch, { resueltaEn: ahora, observacion: extra.detalle, motivoRechazo: extra.motivo });
      if (resultado === 'espera') Object.assign(patch, { observacion: extra.detalle, pedidos: extra.pedidos || [], canal: extra.canal || '' });
      datos.update('autorizaciones', caso.id, patch);
    } else {
      ejemplos.historial.push({
        id: caso.id, numero: caso.numero, en: ahora, afiliado: caso.afiliado.nombre, dni: caso.afiliado.dni,
        practica: resultado === 'verde' ? k.practicas.map((p) => p.nombre).join(' · ') : caso.practica, diagnostico: k.v.diagnostico, semaforo: resultado, resolvio: 'humano',
        por: yo(), confianza: confianzaMedia(caso), correcciones: k.correcciones, motivo: extra.motivo || '', detalle: extra.detalle || '', notas: w.notas.trim()
      });
      ejemplos.pendientes = ejemplos.pendientes.filter((x) => x.id !== caso.id);
    }
    delete st.trabajo[caso.id];
    const sig = ordenar(estado().pendientes.filter((x) => x.id !== caso.id))[0];
    st.casoId = sig ? sig.id : null;
    st.visor = null;
    const que = { verde: 'autorizada', rojo: 'rechazada', espera: 'en espera: se le pidió más información al afiliado' }[resultado];
    ui.toast(`${caso.numero} ${que}${caso.real ? ' (el afiliado lo ve en la App)' : ''}. ${sig ? 'Sigue el próximo caso.' : 'La bandeja quedó al día.'}`);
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
    const d = dudas(caso);
    const sugerido = caso.lectura.calidad === 'mala' || d.ilegibles + d.dudosos >= 3 ? ['Una foto más nítida, sin reflejos'] : revisar(caso, trabajo(ctx.state, caso)).err.fecha ? ['Una orden con fecha actualizada'] : caso.lectura.firma === false ? ['La orden completa (que se vean la firma y el sello)'] : [];
    ui.modal({
      title: 'Solicitar nueva foto o más información',
      sub: `${esc(caso.numero)} · ${esc(caso.afiliado.nombre)}. El caso queda en espera hasta que responda${caso.real ? ': en la App le aparece «Subir una foto nueva»' : ''}.`,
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
        const detalle = [pedidos.length ? `Necesitamos: ${pedidos.join(', ').toLowerCase()}.` : '', String(v.mensaje || '').trim()].filter(Boolean).join(' ');
        cerrarCaso(ctx, caso, 'espera', { motivo: `Pedido por ${v.canal}`, detalle, pedidos, canal: v.canal });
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
  /** Pide la URL de la foto de un caso real (en la demostración sale del navegador) y repinta. */
  async function cargarImagen(ctx, caso) {
    if (!caso.docId || urls[caso.docId] !== undefined) return;
    urls[caso.docId] = null;
    try { urls[caso.docId] = (await datos.urlArchivo(caso.doc)) || ''; } catch (e) { urls[caso.docId] = ''; }
    if (ctx.state.casoId === caso.id) ctx.render();
  }

  /* ======================================================================
     9. Mesa de entradas: todos los pedidos de la App, el mostrador, los
        prestadores y el asistente telefónico (colección «autorizaciones»)
     ====================================================================== */
  const prestador = (id) => { const p = id && datos.get('prestadores', id); return p ? p.nombreFantasia || p.razonSocial : ''; };
  const badgeMesa = (x) => { if (x.area === 'Internaciones' && x.derivada && ABIERTAS.includes(x.estado)) return ui.badge('Derivado a Internaciones', 'grad'); const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente; return ui.badge(e.nombre, e.tono); };
  const derivadaInt = (x) => x.area === 'Internaciones';
  const ABIERTAS = ['pendiente', 'en_auditoria', 'observada'];
  const lecturaMesa = (x) => {
    const l = x.lectura;
    if (!l) return '';
    if (l.estado === 'leyendo') return '<span class="sub-line">Leyendo la orden con IA…</span>';
    const sem = x.semaforo && x.semaforo.color;
    return `<span class="sub-line">${sem ? `${punto(sem)} ` : ''}${l.estado === 'lista' ? `Orden leída con IA${sem ? ` · semáforo ${sem}` : ''}` : 'Orden sin lectura automática'}${x.resolvio === 'ia' ? ' · resuelta sola' : ''}</span>`;
  };

  function resolverMesa(x, estadoNuevo) {
    const cob = coberturaAut(x);
    if (estadoNuevo === 'aprobada' && bloqueada(cob)) { ui.toast(`No se puede aprobar: la credencial de ${x.beneficiario} está bloqueada en el Padrón General (${cob.texto}).`, 'warn'); return null; }
    const titulos = { en_auditoria: 'Pasar a auditoría médica', aprobada: 'Aprobar la autorización', observada: 'Observar: pedir lo que falta', rechazada: 'Rechazar la autorización' };
    const campos = estadoNuevo === 'aprobada' ? [{ name: 'vence', label: 'Vigente hasta', type: 'date', required: true }] : estadoNuevo === 'en_auditoria' ? [] : [{ name: 'observacion', label: estadoNuevo === 'observada' ? 'Qué falta (lo ve el afiliado)' : 'Motivo (lo ve el afiliado)', type: 'textarea', required: true }];
    const aplicar = (v = {}) => {
      const ahora = new Date().toISOString();
      datos.update('autorizaciones', x.id, { estado: estadoNuevo, vence: estadoNuevo === 'aprobada' ? v.vence : x.vence || null, observacion: v.observacion != null ? v.observacion : estadoNuevo === 'aprobada' ? '' : x.observacion, resueltaEn: ['aprobada', 'rechazada'].includes(estadoNuevo) ? ahora : x.resueltaEn, resolvio: ['aprobada', 'rechazada'].includes(estadoNuevo) ? 'humano' : x.resolvio || null, historial: (x.historial || []).concat([{ estado: estadoNuevo, en: ahora, por: yo() }]) });
      ui.toast(`${x.numero}: ${A.ESTADOS_AUT[estadoNuevo].nombre.toLowerCase()}.`);
    };
    if (!campos.length) return aplicar();
    return ui.modal({ title: titulos[estadoNuevo], sub: `${esc(x.numero)} · ${esc(x.practica)} · ${esc(x.beneficiario)}`, size: 'narrow', body: ui.form(campos, { vence: fx.sumarDias(h.hoy(), O.VIGENCIA_AUTORIZACION_DIAS) }), onSubmit: (v) => aplicar(v) });
  }

  function mesaHTML(ctx) {
    const st = ctx.state;
    const filtro = st.filtro || 'abiertas';
    const todas = datos.all('autorizaciones');
    // Las derivadas a Internaciones y cirugías salen de las bandejas del ambulatorio (quedan en «Derivadas»)
    const ambulatorio = todas.filter((x) => !derivadaInt(x));
    const pasa = (x) => (filtro === 'derivadas' ? derivadaInt(x) : filtro === 'todas' ? true : !derivadaInt(x) && (filtro === 'abiertas' ? ABIERTAS.includes(x.estado) : x.estado === filtro));
    const l = todas.filter((x) => pasa(x) && h.coincide(st.q || '', x.numero, x.practica, x.beneficiario, prestador(x.prestadorId)))
      .sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
    const n = (e) => ambulatorio.filter((x) => x.estado === e).length;
    const aDerivar = ambulatorio.filter((x) => ABIERTAS.includes(x.estado) && x.area !== 'Legales' && requiereInt(x)).length;
    return `${aDerivar ? `<div class="note mb">${icon('bed', 'i-sm')}<div><strong>${aDerivar === 1 ? '1 pedido requiere' : `${aDerivar} pedidos requieren`} internación o cirugía.</strong> No se autorizan como ambulatorio: derivalos con «Derivar a Internaciones y Cirugías».</div></div>` : ''}<div class="grid grid-kpi">
        ${ui.kpi({ label: 'Recibidas', value: h.num(n('pendiente')), hint: 'Sin revisar', ic: 'inbox', tone: n('pendiente') ? 'magenta' : '' })}
        ${ui.kpi({ label: 'En auditoría', value: h.num(n('en_auditoria')), hint: 'Revisión médica', ic: 'stethoscope' })}
        ${ui.kpi({ label: 'Observadas', value: h.num(n('observada')), hint: 'Esperando documentación', ic: 'alert' })}
        ${ui.kpi({ label: 'Urgentes abiertas', value: h.num(ambulatorio.filter((x) => x.urgente && ABIERTAS.includes(x.estado)).length), hint: 'Se resuelven en el día', ic: 'siren' })}
      </div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, práctica, afiliado o prestador…')}
        <select class="select sm" data-change="filtro" aria-label="Estado">${[['abiertas', 'Abiertas'], ['pendiente', 'Recibidas'], ['en_auditoria', 'En auditoría'], ['observada', 'Observadas'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas'], ['derivadas', 'Derivadas a Internaciones'], ['todas', 'Todas']].map(([k, t]) => `<option value="${k}"${filtro === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      ${ui.table({
        cols: [
          { label: 'Pedido', primary: true, cell: (x) => `<strong>${esc(x.practica)}</strong>${x.urgente ? ` ${ui.badge('Urgente', 'magenta')}` : ''}${x.area === 'Legales' ? ` ${ui.badge('Caso en Legales', 'magenta')}` : ''}${!derivadaInt(x) && x.area !== 'Legales' && ABIERTAS.includes(x.estado) && requiereInt(x) ? ` ${ui.badge('Requiere internación o cirugía', 'magenta', true)}` : ''}<span class="sub-line">${esc(x.numero)} · ${esc(A.ORIGENES_AUT[x.origen] || x.origen)} · ${h.fecha(h.dia(x.solicitadaEn))} (hace ${A.diasDesde(x.solicitadaEn, h.hoy())} días)</span>${lecturaMesa(x)}` },
          { label: 'Para', cell: (x) => { const cob = coberturaAut(x); return `${esc(x.beneficiario)}${cob ? `<span class="sub-line">${chipCob(cob)}</span>` : ''}`; } },
          { label: 'Prestador', cell: (x) => esc(prestador(x.prestadorId) || '—') },
          { label: 'Estado', cell: (x) => `${badgeMesa(x)}${x.observacion ? `<span class="sub-line">${esc(x.observacion)}</span>` : ''}${x.estado === 'aprobada' && x.vence ? `<span class="sub-line">Vigente hasta ${h.fecha(x.vence)}</span>` : ''}` },
          { label: '', cls: 'num', cell: (x) => {
            if (derivadaInt(x)) return `<span class="muted small">${icon('bed', 'i-sm')} La sigue Internaciones y cirugías${x.derivada && x.derivada.numero ? ` (${esc(x.derivada.numero)})` : ''}</span>`;
            const abierta = ABIERTAS.includes(x.estado);
            const aDerivar = abierta && x.area !== 'Legales' && !!requiereInt(x);
            const opera = datos.escribe('autorizaciones') && abierta;
            const consola = x.lectura && x.lectura.estado !== 'leyendo' && ABIERTAS_IA.includes(x.estado) && x.area !== 'Legales' ? `<a class="btn btn-xs" href="#autorizaciones" data-action="ver-consola" data-id="${esc(x.id)}">${icon('scan', 'i-sm')} Consola</a>` : '';
            const derivarBtn = opera && x.area !== 'Legales' ? `<button class="btn btn-xs${aDerivar ? ' btn-primary' : ' btn-ghost'}" data-action="derivar-mesa" data-id="${esc(x.id)}" title="Lo que requiere internación o cirugía lo gestiona Internaciones y cirugías">${icon('bed', 'i-sm')} ${aDerivar ? 'Derivar a Internaciones y Cirugías' : 'Derivar'}</button>` : '';
            const aprobar = aDerivar ? '' : bloqueada(coberturaAut(x)) ? `<button class="btn btn-xs btn-primary" disabled title="${esc(`Credencial bloqueada en el Padrón General (${coberturaAut(x).texto}): no se pueden autorizar prestaciones.`)}">Aprobar</button>` : `<button class="btn btn-xs btn-primary" data-action="estado" data-id="${esc(x.id)}" data-e="aprobada">Aprobar</button>`;
            return `<div class="row nowrap">${consola}${opera ? `${x.estado === 'pendiente' && !aDerivar ? `<button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="en_auditoria">Auditoría</button>` : ''}${derivarBtn}${aprobar}<button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="observada">Observar</button><button class="btn btn-xs btn-ghost" data-action="estado" data-id="${esc(x.id)}" data-e="rechazada">Rechazar</button>` : ''}</div>`;
          } }
        ],
        rows: l.slice(0, 300),
        empty: 'No hay autorizaciones con ese filtro.',
        emptyIcon: 'file-check'
      })}`;
  }

  /* ======================================================================
     10. Atajos de teclado (solo con la consola abierta y sin escribir)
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
     11. Vista
     ====================================================================== */
  const casoDe = (ctx) => casoAbierto(ctx.state);
  const conCasoDerivar = (el, e, ctx) => { const caso = casoDe(ctx); if (caso) derivar(ctx, caso); };
  const conCaso = (fn) => (el, e, ctx) => { const caso = casoDe(ctx); if (caso) fn(caso, ctx, el, e); };
  const conVisor = (fn) => (el, e, ctx) => { if (ctx.state.visor) fn(ctx.state, el); };
  const itemDe = (caso, w, id) => itemsDe(caso, w).find((x) => x.id === id);
  /** Repinta conservando el visor (zoom y posición). */
  const repintar = (ctx) => ctx.render();
  let sondeo = null;

  SALUD.vistas.autorizaciones = {
    titulo: 'Autorizaciones ambulatorias',
    modulo: 'prestacional',
    accesible: () => datos.veArea('autorizaciones'),
    sinAcceso: 'Las autorizaciones ambulatorias las opera el sector de Autorizaciones. Lo que requiere internación o cirugía lo gestiona Internaciones y cirugías.',
    render(ctx) {
      const enMesa = ctx.sub === 'entradas';
      const abiertasMesa = datos.all('autorizaciones').filter((x) => ABIERTAS.includes(x.estado) && !derivadaInt(x)).length;
      const cobertura = PUI() ? PUI().tarjetaCobertura(ctx.state, { clave: 'aut', titulo: '¿Tiene cobertura? Buscar por DNI o CUIL/CUIT', ayuda: 'Confirmá la cobertura del paciente antes de emitir la orden. Aparece solo esa persona: el padrón no se lista acá.' }) : '';
      return `${h.pagina({ titulo: 'Autorizaciones ambulatorias', sub: enMesa ? 'Pedidos de la App, el mostrador, los prestadores y el asistente telefónico. El afiliado sigue el estado en la App y por teléfono.' : 'Órdenes y recetas leídas con IA (también manuscritas): la IA resuelve lo legible y simple, y deriva a una persona lo que no pudo leer o es complejo.' })}
        ${h.avisoDemo()}
        <div class="note mb au-ambulatorio">${icon('info', 'i-sm')}<div><strong>Solo ambulatorio:</strong> laboratorios, consultas de especialistas, radiografías, ecografías, estudios y prácticas sin internación ni cirugía. Lo que requiere internación o cirugía se deriva con «Derivar a Internaciones y Cirugías».</div></div>
        <div class="au-cobertura-top">${cobertura}</div>
        ${ui.tabs([{ id: '', label: 'Auditoría IA', href: '#autorizaciones', n: estado().pendientes.length || null }, { id: 'entradas', label: 'Mesa de entradas', href: '#autorizaciones-entradas', n: abiertasMesa || null }], enMesa ? 'entradas' : '')}
        ${enMesa ? mesaHTML(ctx) : consolaHTML(ctx)}`;
    },

    /** Después de cada render: visor (zoom y arrastre), foto real y vínculo dato ↔ zona de la foto. */
    montar(ctx) {
      const st = ctx.state;
      // Mientras haya órdenes leyéndose en el servidor, se consulta más seguido
      clearTimeout(sondeo);
      if (datos.modo === 'servidor' && ctx.sub !== 'entradas' && estado().leyendo.length) sondeo = setTimeout(() => datos.sincronizar(), 4000);
      const caso = casoAbierto(st);
      if (caso && caso.docId && urls[caso.docId] === undefined) cargarImagen(ctx, caso);
      const lienzo = document.getElementById('au-lienzo');
      if (!lienzo) return;
      if (!st.visor || st.visor.id !== st.casoId) { st.visor = { id: st.casoId, z: 1, x: 0, y: 0, r: 0 }; ajustar(st, false); } else aplicarVisor(st, false);
      // Foto real: se mide al cargar y se ajusta a su tamaño
      const img = lienzo.querySelector('img');
      if (img && caso && caso.docId && !medidas[caso.docId]) {
        const medir = () => {
          if (!img.naturalWidth) return;
          medidas[caso.docId] = { ancho: img.naturalWidth, alto: img.naturalHeight };
          const hoja = document.getElementById('au-hoja');
          if (hoja) { Object.assign(hoja.style, { width: `${img.naturalWidth}px`, height: `${img.naturalHeight}px`, margin: `-${img.naturalHeight / 2}px 0 0 -${img.naturalWidth / 2}px` }); hoja.style.setProperty('--au-k', (img.naturalWidth / HOJA.ancho).toFixed(3)); }
          ajustar(st, false);
        };
        if (img.complete) medir(); else img.addEventListener('load', medir, { once: true });
      }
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
      // Pasar por un dato o una práctica marca en la foto dónde lo leyó la IA
      document.querySelectorAll('.au-campo, .au-item').forEach((el) => {
        el.addEventListener('mouseenter', () => marcarRegion(el.dataset.campo));
        el.addEventListener('focusin', () => marcarRegion(el.dataset.campo));
        el.addEventListener('mouseleave', () => { if (!el.contains(document.activeElement)) marcarRegion(null); });
      });
    },

    acciones: {
      // Cobertura puntual y derivación a Internaciones y cirugías
      'cob-buscar': (el, e, ctx) => PUI().buscarCobertura(el, ctx),
      'cob-ejemplo': (el, e, ctx) => PUI().ejemploCobertura(el, ctx),
      'derivar-int': conCasoDerivar,
      'derivar-mesa': (el, e, ctx) => derivarMesa(ctx, el.dataset.id),
      // Bandeja y navegación
      abrir: (el, e, ctx) => abrir(ctx, el.dataset.id),
      cerrar: (el, e, ctx) => { ctx.state.casoId = null; ctx.render(); },
      siguiente: (el, e, ctx) => moverCaso(ctx, 1),
      anterior: (el, e, ctx) => moverCaso(ctx, -1),
      'ir-bandeja': () => { const c = document.getElementById('au-consola'); if (c) c.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
      'filtro-hist': (el, e, ctx) => {
        ctx.state.hist = el.dataset.f;
        ctx.render();
        const hs = document.getElementById('au-historial');
        if (hs && el.classList.contains('au-kpi')) hs.scrollIntoView({ block: 'start', behavior: 'smooth' });
      },
      'ver-consola': (el, e, ctx) => { Object.assign(ctx.state, { casoId: el.dataset.id, visor: null }); ctx.ir('autorizaciones'); },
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
        const clave = el.dataset.campo;
        if (ctx.state.marcas === false) { ctx.state.marcas = true; const hoja = document.getElementById('au-hoja'); if (hoja) hoja.classList.remove('sin-marcas'); const b = document.querySelector('.au-marcas'); if (b) b.setAttribute('aria-pressed', 'true'); }
        marcarRegion(clave);
        const r = regionDe(caso, clave);
        if (r) ubicar(ctx.state, r); else ui.toast('La IA no marcó dónde está: buscalo en la foto.', 'info');
        // En pantallas angostas el visor queda arriba: se lo trae a la vista
        const v = document.getElementById('au-lienzo');
        if (v && v.getBoundingClientRect().bottom < 80) v.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }),
      // Datos de la orden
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
      // Prácticas
      'item-confirmar': conCaso((caso, ctx, el) => {
        const w = trabajo(ctx.state, caso);
        const t = w.items[el.dataset.item] = w.items[el.dataset.item] || {};
        t.confirmado = !t.confirmado;
        refrescar(ctx.state);
      }),
      'item-quitar': conCaso((caso, ctx, el) => {
        const w = trabajo(ctx.state, caso);
        const id = el.dataset.item;
        const it = itemDe(caso, w, id);
        if (it && it.agregado) w.extras = w.extras.filter((x) => x.id !== id);
        else { const t = w.items[id] = w.items[id] || {}; t.quitado = !t.quitado; }
        repintar(ctx);
      }),
      'item-agregar': conCaso((caso, ctx) => {
        const w = trabajo(ctx.state, caso);
        const id = `x${Date.now().toString(36)}`;
        w.extras.push({ id });
        repintar(ctx);
        const inp = document.getElementById(`au-cod-${id}`);
        if (inp) inp.focus();
      }),
      'item-alt': conCaso((caso, ctx, el) => {
        const p = O.buscarPractica(el.dataset.alt);
        if (!p) return;
        const w = trabajo(ctx.state, caso);
        (w.items[el.dataset.item] = w.items[el.dataset.item] || {}).codigo = p.codigo;
        const inp = document.getElementById(`au-cod-${el.dataset.item}`);
        if (inp) inp.value = p.codigo;
        refrescar(ctx.state);
      }),
      'item-restaurar': conCaso((caso, ctx, el) => {
        const w = trabajo(ctx.state, caso);
        const id = el.dataset.item;
        if (w.items[id]) delete w.items[id].codigo;
        const it = itemDe(caso, w, id);
        const inp = document.getElementById(`au-cod-${id}`);
        if (inp && it) inp.value = it.codigo || '';
        refrescar(ctx.state);
      }),
      releer: conCaso(async (caso, ctx, el) => {
        if (!puedeReleer(caso)) return;
        el.disabled = true;
        el.textContent = 'Leyendo…';
        try {
          await SALUD.atencionServicio.releerOrden(caso.id);
          delete ctx.state.trabajo[caso.id];
          ui.toast('Listo: la orden se volvió a leer. Revisá la lectura nueva.');
        } catch (err) { ui.toast(err.message || 'No se pudo volver a leer.', 'warn'); }
        ctx.render();
      }),
      // Decisiones
      aprobar: conCaso((caso, ctx) => {
        if (!puedeDecidir()) return;
        const r = revisar(caso, trabajo(ctx.state, caso));
        if (!r.puedeAprobar) { ui.toast('Completá la lista «Antes de aprobar».', 'warn'); return; }
        const k = cambios(caso, trabajo(ctx.state, caso));
        cerrarCaso(ctx, caso, 'verde', { detalle: `${k.practicas.map((p) => `${p.codigo} ${p.nombre}`).join(' · ')} · autorizada por auditoría` });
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
      // Un manejador por dato y por práctica: así la espera entre teclas de uno no pisa la de otro
      CAMPOS.reduce((o, c) => Object.assign(o, {
        [`campo-${c.id}`]: (el, e, ctx) => {
          const caso = casoDe(ctx);
          if (!caso) return;
          trabajo(ctx.state, caso).valores[c.id] = el.value;
          refrescar(ctx.state);
        }
      }), {}),
      Array.from({ length: MAX_ITEMS }, (_, k) => k).reduce((o, k) => Object.assign(o, {
        [`item-${k}`]: (el, e, ctx) => {
          const caso = casoDe(ctx);
          if (!caso) return;
          const w = trabajo(ctx.state, caso);
          (w.items[el.dataset.item] = w.items[el.dataset.item] || {}).codigo = el.value;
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
     Cómo se conecta
     ----------------------------------------------------------------------
     · La App (o Atención al afiliado en su nombre) sube la foto de la orden:
       POST /api/app/v1/autorizaciones. El servidor la guarda, la lee con
       Claude en segundo plano (server/agente.js · leerOrden) y aplica el
       semáforo (js/core/ordenes.js · aplicarLectura).
     · Esta consola muestra las amarillas (estado pendiente o en_auditoria
       con lectura) y guarda cada decisión en la autorización, con
       «auditoriaIA»: quién, correcciones, prácticas quitadas y agregadas.
     · «Volver a leer con IA»: POST /api/atencion/autorizaciones/:id/leer
       (no resuelve sola: actualiza la lectura y la decisión sigue siendo
       de la persona).
     · cargarDatosPendientes() es el único punto a cambiar para sumar otra
       fuente (por ejemplo, órdenes que mandan los prestadores por correo).
     ====================================================================== */
  SALUD.consolaAutorizaciones = { cargarDatosPendientes, revisar, casoReal };
})(window);
