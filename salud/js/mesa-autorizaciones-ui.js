/* ==========================================================================
   Sistema de Gestión en Salud · Mesa de entradas de Autorizaciones (pantalla)
   ---------------------------------------------------------------------------
   SALUD.mesaAutUI: la pestaña principal de «Autorizaciones (ambulatorio)».
   · Cuatro tarjetas que filtran la tabla (Recibidas a autorizar, En auditoría,
     Observadas, Urgentes abiertas), sincronizadas con el desplegable.
   · Canal de ingreso en cada fila (App, Mail, Web) y en el filtro.
   · Toma exclusiva: «Tomar pedido» lo deja a nombre de la auditora; la
     compañera ve el candado «Tomado por …» y no puede tomarlo, autorizarlo,
     observarlo ni rechazarlo. Lo libera quien lo tomó o lo reasigna Dirección.
   · Al tocar una fila (o «Abrir pedido»), el detalle completo: cabecera,
     afiliado y cobertura (con el papel exacto que falta), detalle médico con
     el tope anual, la orden y los estudios con vista ampliada, las acciones de
     quien lo tomó y la línea de tiempo (no se borra).
   · En el simulador: «Operando como» (Sofía Méndez / Camila Rojas) y
     «Simular ingreso (App / Mail / Web)».
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, datos, h } = SALUD;
  const M = SALUD.mesaAut;
  const A = SALUD.atencion;
  const S = () => SALUD.autorizacionesServicio;
  const esc = h.esc;
  const fx = SALUD.calculos.fechas;
  const INT = () => SALUD.internaciones;
  const requiereInt = (x) => (INT() ? INT().requiereInternacion(x) : '');
  const chipCob = (cob) => (cob && SALUD.credAltaUI ? SALUD.credAltaUI.chipCobertura(cob) : cob ? ui.badge(cob.texto, cob.habilitado ? 'cyan' : 'magenta') : '');
  const coberturaAut = (x) => (SALUD.credAlta && x && x.afiliadoId ? SALUD.credAlta.coberturaDeCaso(datos.db, x.afiliadoId, x.miembroId, h.hoy()) : null);
  const prestador = (id) => { const p = id && datos.get('prestadores', id); return p ? p.nombreFantasia || p.razonSocial : ''; };
  /** «hoy», «ayer» o «hace N días» desde que entró el pedido. */
  const haceDias = (iso) => { const n = A.diasDesde(iso, h.hoy()); return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`; };
  const iaActiva = () => M.iaActiva({ config: datos.config ? datos.config() : (datos.db && datos.db.config) });
  const cuando = (iso) => (iso ? `${h.fecha(h.dia(iso))} ${h.hora(iso)}` : '—');
  const ICONO_CANAL = { app: 'smartphone', mail: 'mail', web: 'globe' };

  /* ---------- Piezas chicas ---------- */
  const chipCanal = (x) => { const c = M.canalDe(x); return `<span class="mau-canal is-${c}" title="${esc(M.CANALES[c].largo)}">${icon(ICONO_CANAL[c], 'i-xs')}${esc(M.CANALES[c].nombre)}</span>`; };
  const empresaNombre = (x) => SALUD.prestacional.nombreEmpresa(M.empresaDe(datos.db, x));
  function badgeEstado(x) {
    if (M.derivadaInt(x) && M.ABIERTAS.includes(x.estado)) return ui.badge('Derivado a Internaciones', 'grad');
    const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente;
    if (x.estado === 'en_auditoria') return ui.badge(x.auditoriaMedica ? 'En auditoría médica' : 'En auditoría', e.tono);
    if (x.estado === 'aprobada') return ui.badge('Autorizada', e.tono);
    return ui.badge(x.estado === 'pendiente' ? 'Recibida a autorizar' : e.nombre, e.tono);
  }
  /** Quién opera, si tiene el pedido y si lo puede resolver. */
  function situacion(x) {
    const yo = S().operador();
    const t = M.tomaDe(x);
    const abierta = M.ABIERTAS.includes(x.estado) && !M.derivadaInt(x);
    const opera = S().opera();
    const mio = !!t && t.porId === yo.id;
    return { yo, t, abierta, opera, mio, otro: !!t && !mio, puedeTomar: opera && abierta && !t, puedeResolver: opera && abierta && mio, direccion: S().esDireccion() };
  }
  /** Celda «Atención»: sin tomar, en atención por quien opera o el candado de la compañera. */
  function celdaToma(x) {
    if (!M.ABIERTAS.includes(x.estado) || M.derivadaInt(x)) {
      const r = x.resolucion;
      return r ? `<span class="mau-toma is-cerrada">${icon('user-check', 'i-xs')}${esc(r.por)}</span><span class="sub-line">${h.hora(r.resueltaEn)} · ${h.fecha(h.dia(r.resueltaEn))}</span>` : '<span class="muted small">—</span>';
    }
    const s = situacion(x);
    if (!s.t) return `<span class="mau-toma is-libre">Sin tomar</span>`;
    if (s.mio) return `<span class="mau-toma is-mia">${icon('user-check', 'i-xs')}En atención por: ${esc(s.t.por)} · ${h.hora(s.t.en)}</span>`;
    return `<span class="mau-toma is-bloqueada" title="${esc(`Lo está atendiendo ${s.t.por}: no podés tomarlo, autorizarlo, observarlo ni rechazarlo.`)}">${icon('lock', 'i-xs')}Tomado por ${esc(s.t.por)}</span><span class="sub-line">Desde las ${h.hora(s.t.en)} · bloqueado para vos</span>`;
  }

  /* ---------- Bandeja ---------- */
  function tarjeta(t, n, activa) {
    const tono = t.id === 'pendiente' && n ? ' tone-magenta' : t.id === 'urgentes' && n ? ' tone-magenta' : '';
    return `<button type="button" class="pcard kpi mau-kpi${tono}${activa ? ' is-activa' : ''}" data-action="mesa-tarjeta" data-f="${t.id}" aria-pressed="${activa}" title="${esc(activa ? 'Mostrar todas las abiertas' : `Filtrar: ${t.label}`)}">
        <span class="kpi-label">${icon(t.ic, 'i-sm')} ${esc(t.label)}</span>
        <span class="kpi-value">${h.num(n)}</span>
        <span class="kpi-hint">${esc(t.hint)}</span>
      </button>`;
  }
  /** La acción de cada fila según quién opera y quién tiene el pedido. */
  function acciones(x) {
    if (M.derivadaInt(x)) return `<span class="muted small">${icon('bed', 'i-sm')} La sigue Internaciones y cirugías${x.derivada && x.derivada.numero ? ` (${esc(x.derivada.numero)})` : ''}</span>`;
    const s = situacion(x);
    const id = esc(x.id);
    const abrir = `<button class="btn btn-xs" data-action="mesa-abrir" data-id="${id}">${icon('eye', 'i-sm')} Abrir pedido</button>`;
    if (!s.abierta || !s.opera) return `<div class="row nowrap">${abrir}</div>`;
    const consola = iaActiva() && x.lectura && x.lectura.estado !== 'leyendo' && ['pendiente', 'en_auditoria'].includes(x.estado) && x.area !== 'Legales' ? `<a class="btn btn-xs" href="#autorizaciones-ia" data-action="ver-consola" data-id="${id}">${icon('scan', 'i-sm')} Consola</a>` : '';
    const bloqueo = s.otro ? `Tomado por ${s.t.por}: no podés tomarlo, autorizarlo, observarlo ni rechazarlo.` : 'Tomá el pedido primero: así tu compañera sabe que lo estás atendiendo.';
    const aDerivar = x.area !== 'Legales' && !!requiereInt(x);
    // Derivar a Internaciones y Cirugías: el mismo botón de siempre; si lo tiene tomado la compañera, queda bloqueado
    const derivar = x.area !== 'Legales'
      ? `<button class="btn btn-xs${aDerivar ? ' btn-primary' : ' btn-ghost'}" data-action="derivar-mesa" data-id="${id}" title="${esc(s.otro ? bloqueo : 'Lo que requiere internación o cirugía lo gestiona Internaciones y cirugías')}"${s.otro ? ' disabled' : ''}>${icon('bed', 'i-sm')} ${aDerivar ? 'Derivar a Internaciones y Cirugías' : 'Derivar'}</button>` : '';
    const resolver = (accion, txt, cls) => `<button class="btn btn-xs${cls}" data-action="mesa-resolver" data-id="${id}" data-panel="${accion}"${s.puedeResolver ? '' : ` disabled title="${esc(bloqueo)}"`}>${txt}</button>`;
    const toma = s.puedeTomar ? `<button class="btn btn-xs btn-primary" data-action="mesa-tomar" data-id="${id}">${icon('user-check', 'i-sm')} Tomar pedido</button>`
      : s.mio ? `<button class="btn btn-xs btn-ghost" data-action="mesa-liberar" data-id="${id}" title="Vuelve a la bandeja sin tomar">Liberar pedido</button>`
        : `<button class="btn btn-xs" disabled title="${esc(bloqueo)}">${icon('lock', 'i-sm')} Tomar pedido</button>`;
    const reasignar = s.direccion && s.t ? `<button class="btn btn-xs btn-ghost" data-action="mesa-reasignar" data-id="${id}" title="Dirección: reasignar o liberar">${icon('swap', 'i-sm')} Reasignar</button>` : '';
    return `<div class="row nowrap">${toma}${abrir}${consola}${derivar}${aDerivar ? '' : resolver('autorizar', 'Autorizar', ' btn-primary')}${resolver('observar', 'Observar', '')}${resolver('rechazar', 'Rechazar', ' btn-ghost')}${reasignar}</div>`;
  }

  function html(ctx) {
    const st = ctx.state;
    const filtro = st.filtro || 'abiertas';
    const canal = st.canal || '';
    const todas = datos.all('autorizaciones');
    const n = M.contadores(todas);
    const ambulatorio = todas.filter((x) => !M.derivadaInt(x));
    const aDerivar = ambulatorio.filter((x) => M.ABIERTAS.includes(x.estado) && x.area !== 'Legales' && requiereInt(x)).length;
    const l = todas.filter((x) => M.pasaFiltro(x, filtro) && (!canal || M.canalDe(x) === canal)
      && h.coincide(st.q || '', x.numero, x.practica, x.beneficiario, prestador(x.prestadorId), M.CANALES[M.canalDe(x)].nombre, x.ingreso && x.ingreso.remitente, x.ingreso && x.ingreso.asunto, x.toma && x.toma.por, x.bono && x.bono.codigo))
      .sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
    const opera = S().opera();
    const ops = S().operadores();
    const yo = S().operador();
    const cabecera = S().demo && opera
      ? `<div class="mau-cab">
          <label class="mau-operando">${icon('user-check', 'i-sm')}<span>Operando como</span>
            <select class="select sm" data-change="mesa-operador" aria-label="Operando como">${ops.map((o) => `<option value="${esc(o.id)}"${o.id === yo.id ? ' selected' : ''}>${esc(o.etiqueta === 'Dirección' ? o.nombre : `${o.etiqueta} — ${o.nombre}`)}</option>`).join('')}</select>
            <span class="mau-prueba">Simulador: cambiá de auditora para probar el bloqueo entre compañeras</span></label>
          <button type="button" class="btn btn-sm btn-ghost mau-simular" data-action="mesa-simular">${icon('inbox', 'i-sm')} Simular ingreso (App / Mail / Web)</button>
        </div>`
      : opera ? `<div class="mau-cab"><span class="mau-operando">${icon('user-check', 'i-sm')}<span>Operando como <strong>${esc(yo.nombre)}</strong></span></span></div>` : '';
    return `<div class="mau">${cabecera}${aDerivar ? `<div class="note mb">${icon('bed', 'i-sm')}<div><strong>${aDerivar === 1 ? '1 pedido requiere' : `${aDerivar} pedidos requieren`} internación o cirugía.</strong> No se autorizan como ambulatorio: derivalos con «Derivar a Internaciones y Cirugías».</div></div>` : ''}<div class="grid grid-kpi mau-kpis">
        ${M.TARJETAS.map((t) => tarjeta(t, n[t.id], filtro === t.id)).join('')}
      </div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, práctica, afiliado, prestador, remitente o bono…')}
        <select class="select sm" data-change="mesa-filtro" aria-label="Estado">${M.FILTROS.map(([k, t]) => `<option value="${k}"${filtro === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <select class="select sm" data-change="mesa-canal" aria-label="Canal de ingreso"><option value="">Todos los canales</option>${Object.values(M.CANALES).map((c) => `<option value="${c.id}"${canal === c.id ? ' selected' : ''}>${esc(c.nombre)} · ${esc(c.largo)}</option>`).join('')}</select></div>
      ${ui.table({
        cols: [
          { label: 'Pedido', primary: true, cell: (x) => `<strong>${esc(x.practica)}</strong>${x.urgente ? ` ${ui.badge('Urgente', 'magenta')}` : ''}${x.area === 'Legales' ? ` ${ui.badge('Caso en Legales', 'magenta')}` : ''}${!M.derivadaInt(x) && x.area !== 'Legales' && M.ABIERTAS.includes(x.estado) && requiereInt(x) ? ` ${ui.badge('Requiere internación o cirugía', 'magenta', true)}` : ''}<span class="sub-line">${esc(x.numero)} · ${cuando(x.solicitadaEn)} (${haceDias(x.solicitadaEn)})</span>` },
          { label: 'Canal', cell: (x) => chipCanal(x) },
          { label: 'Para', cell: (x) => { const cob = coberturaAut(x); return `${esc(x.beneficiario)}<span class="sub-line">${esc(empresaNombre(x))}</span>${cob ? `<span class="sub-line">${chipCob(cob)}</span>` : ''}`; } },
          { label: 'Prestador', cell: (x) => esc(prestador(x.prestadorId) || '—') },
          { label: 'Estado', cell: (x) => `${badgeEstado(x)}${x.observacion && x.estado !== 'aprobada' ? `<span class="sub-line">${esc(x.observacion)}</span>` : ''}${x.estado === 'aprobada' && x.bono ? `<span class="sub-line">Bono ${esc(x.bono.codigo)}</span>` : ''}${x.estado === 'aprobada' && x.vence ? `<span class="sub-line">Vigente hasta ${h.fecha(x.vence)}</span>` : ''}` },
          { label: 'Atención', cell: (x) => celdaToma(x) },
          { label: '', cls: 'num', cell: (x) => acciones(x) }
        ],
        rows: l.slice(0, 300),
        rowAttr: (x) => `class="mau-fila${M.tomaDe(x) && !situacion(x).mio && situacion(x).abierta ? ' is-bloqueada' : ''}" data-action="mesa-abrir" data-id="${esc(x.id)}" tabindex="0" title="Abrir el pedido completo"`,
        empty: 'No hay pedidos con ese filtro.',
        emptyIcon: 'file-check'
      })}</div>`;
  }

  /* ======================================================================
     Documentos de ejemplo: historia clínica, estudio previo y derivación
     ====================================================================== */
  const xs = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const svgUri = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const IMP = 'font-family="Georgia,\'Times New Roman\',serif" fill="#26302d"';
  const SANS = 'font-family="Arial,Helvetica,sans-serif" fill="#1f2a30"';
  function hoja(cuerpo, alto = 1100) {
    return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${alto}" viewBox="0 0 800 ${alto}"><rect width="800" height="${alto}" fill="#3b3531"/><rect x="28" y="24" width="744" height="${alto - 48}" rx="4" fill="#fbf9f2"/>${cuerpo}</svg>`);
  }
  /** Resumen de historia clínica (lo manda el médico). */
  function docHistoria(d) {
    const x = d.datos || {};
    const lineas = [
      `Paciente: ${x.paciente || ''} · DNI ${x.dni || ''}`,
      `Motivo de consulta: ${x.diagnostico || ''}.`,
      'Antecedentes: sin internaciones previas. Sin alergias conocidas.',
      'Examen físico: lúcido, normotenso, sin signos de alarma.',
      'Evolución: se indica el estudio solicitado para completar la evaluación',
      'y definir conducta. Control con resultados.',
      'Medicación habitual: según indicación del especialista.'
    ];
    return hoja(`<text x="80" y="100" font-size="28" font-weight="700" ${IMP}>Resumen de historia clínica</text>
      <text x="80" y="132" font-size="16" ${IMP}>${xs(x.medico)} · ${xs(x.especialidad)} · ${xs(x.matricula)}</text>
      <line x1="80" y1="152" x2="720" y2="152" stroke="#26302d" stroke-width="1.4"/>
      ${lineas.map((l, i) => `<text x="80" y="${210 + i * 46}" font-size="19" ${IMP}>${xs(l)}</text>`).join('')}
      <text x="80" y="620" font-size="16" opacity=".7" ${IMP}>Fecha: ${xs(String(x.fecha || '').split('-').reverse().join('/'))}</text>
      <path d="M470 700c18-40 36-44 30-6s24-30 44-12 16 30 38-6 34-10 52 6" fill="none" stroke="#1f3a8f" stroke-width="2.4" stroke-linecap="round"/>
      <text x="560" y="760" font-size="15" text-anchor="middle" ${IMP}>${xs(x.medico)} · ${xs(x.matricula)}</text>`, 840);
  }
  /** Estudio previo (informe de un estudio anterior que sube el afiliado). */
  function docEstudio(d) {
    const x = d.datos || {};
    const filas = [['Hemoglobina', '13,8 g/dL', '12 – 16'], ['Glucemia', '98 mg/dL', '70 – 110'], ['Colesterol total', '212 mg/dL', '< 200'], ['TSH', '2,4 µUI/mL', '0,4 – 4,0']];
    return hoja(`<text x="80" y="100" font-size="26" font-weight="700" ${SANS}>Laboratorio Central · Informe de estudio previo</text>
      <text x="80" y="134" font-size="16" ${SANS}>Paciente: ${xs(x.paciente)} · DNI ${xs(x.dni)}</text>
      <text x="80" y="160" font-size="16" ${SANS}>Fecha del estudio: ${xs(String(d.fecha || '').split('-').reverse().join('/'))}</text>
      <line x1="80" y1="180" x2="720" y2="180" stroke="#1f2a30" stroke-width="1.2"/>
      <text x="80" y="226" font-size="17" font-weight="700" ${SANS}>Determinación</text><text x="430" y="226" font-size="17" font-weight="700" ${SANS}>Resultado</text><text x="600" y="226" font-size="17" font-weight="700" ${SANS}>Referencia</text>
      ${filas.map((f, i) => `<text x="80" y="${270 + i * 40}" font-size="17" ${SANS}>${xs(f[0])}</text><text x="430" y="${270 + i * 40}" font-size="17" ${SANS}>${xs(f[1])}</text><text x="600" y="${270 + i * 40}" font-size="17" ${SANS}>${xs(f[2])}</text>`).join('')}
      <text x="80" y="470" font-size="16" ${SANS}>Indicación previa: ${xs(x.practica)}</text>
      <text x="80" y="500" font-size="16" ${SANS}>Presunción: ${xs(x.diagnostico)}</text>
      <text x="80" y="560" font-size="14" opacity=".65" ${SANS}>Informe adjuntado por el afiliado al pedir la autorización.</text>`, 640);
  }
  /** Captura de la derivación (mensaje del médico de cabecera, tal como lo fotografía el afiliado). */
  function docDerivacion(d) {
    const x = d.datos || {};
    return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="560" height="980" viewBox="0 0 560 980">
      <rect width="560" height="980" rx="44" fill="#14161a"/><rect x="18" y="18" width="524" height="944" rx="32" fill="#efe9e1"/>
      <rect x="18" y="18" width="524" height="96" rx="32" fill="#1f6f5c"/><rect x="18" y="80" width="524" height="34" fill="#1f6f5c"/>
      <circle cx="82" cy="70" r="26" fill="#d8efe8"/><text x="122" y="64" font-size="22" font-weight="700" fill="#fff" font-family="Arial,sans-serif">${xs(x.medico)}</text>
      <text x="122" y="92" font-size="16" fill="#cfe9e1" font-family="Arial,sans-serif">${xs(x.especialidad)}</text>
      <rect x="44" y="160" width="410" height="150" rx="16" fill="#fff"/>
      <text x="64" y="200" font-size="19" fill="#1f2a30" font-family="Arial,sans-serif">Hola ${xs(String(x.paciente || '').split(' ')[0])}, te derivo para</text>
      <text x="64" y="230" font-size="19" fill="#1f2a30" font-family="Arial,sans-serif">${xs(String(x.practica || '').slice(0, 34))}.</text>
      <text x="64" y="260" font-size="19" fill="#1f2a30" font-family="Arial,sans-serif">Pedí la autorización con la orden.</text>
      <text x="436" y="296" font-size="14" text-anchor="end" fill="#7b8a8f" font-family="Arial,sans-serif">10:12</text>
      <rect x="44" y="340" width="300" height="88" rx="16" fill="#fff"/>
      <rect x="62" y="356" width="64" height="56" rx="6" fill="#dfe6ea"/><text x="140" y="386" font-size="17" fill="#1f2a30" font-family="Arial,sans-serif">orden-medica.jpg</text>
      <text x="140" y="410" font-size="14" fill="#7b8a8f" font-family="Arial,sans-serif">Foto · 1,2 MB</text>
      <rect x="216" y="470" width="300" height="70" rx="16" fill="#d9fdd3"/>
      <text x="236" y="512" font-size="19" fill="#1f2a30" font-family="Arial,sans-serif">¡Gracias doctora!</text>
    </svg>`);
  }
  /** Imagen de un documento de ejemplo según su tipo. */
  function imagenDoc(d) {
    if (d.tipo === 'orden' && SALUD.consolaAutorizaciones && SALUD.consolaAutorizaciones.fotoOrden) return SALUD.consolaAutorizaciones.fotoOrden(Object.assign({ lineas: [] }, d.datos || {}));
    if (d.tipo === 'historia') return docHistoria(d);
    if (d.tipo === 'estudio') return docEstudio(d);
    if (d.tipo === 'derivacion') return docDerivacion(d);
    return '';
  }
  const ORIGEN_DOC = { afiliado: 'Lo envió el afiliado', medico: 'Lo envió el médico', operador: 'Lo cargó la Mesa' };
  /** Adjuntos del pedido: los de ejemplo (orden, historia, estudios, derivación) y los archivos reales subidos. */
  function adjuntosDe(x) {
    const ej = (Array.isArray(x.documentacion) ? x.documentacion : []).map((d) => ({ id: d.id, nombre: d.nombre, detalle: `${ORIGEN_DOC[d.origen] || ''}${d.fecha ? ` · ${h.fecha(d.fecha)}` : ''}`, src: imagenDoc(d) }));
    const reales = (x.adjuntos || []).map((id) => datos.get('documentos', id)).filter(Boolean)
      .map((doc) => ({ id: doc.id, nombre: doc.categoria || doc.nombre || 'Archivo', detalle: `${doc.nombre || ''}${doc.subidoPor ? ` · ${doc.subidoPor}` : ''}`, real: doc, pdf: doc.tipo === 'application/pdf' }));
    return ej.concat(reales);
  }

  /* ======================================================================
     Detalle del pedido
     ====================================================================== */
  const detalle = { id: null, panel: null, info: {}, ctx: null, urls: {}, aviso: null };
  let auditorasCache = null;
  let cargandoAuditoras = false;
  /** Lista de auditoras para «Reasignar» (Dirección): se pide una vez y repinta el panel. */
  function cargarAuditoras() {
    if (auditorasCache || cargandoAuditoras) return;
    cargandoAuditoras = true;
    Promise.resolve(S().auditoras())
      .then((l) => { auditorasCache = l || []; if (detalle.id && detalle.panel === 'reasignar') pintar(); })
      .catch((e) => { detalle.aviso = { tipo: 'warn', texto: e.message || 'No se pudo traer la lista de auditoras.' }; if (detalle.id) pintar(); })
      .then(() => { cargandoAuditoras = false; });
  }
  /** Resultado de la última acción, dentro del detalle: el aviso flotante queda detrás de la ventana. */
  function avisoDetalleHTML() {
    const a = detalle.aviso;
    if (!a) return '';
    const warn = a.tipo === 'warn';
    return `<div class="note${warn ? ' is-magenta' : ''} mau-alerta mau-aviso" role="${warn ? 'alert' : 'status'}">${icon(warn ? 'alert' : 'check', 'i-sm')}<div>${esc(a.texto)}</div></div>`;
  }

  function seccion(titulo, ic, cuerpo, cls = '') {
    return `<section class="mau-sec${cls}"><h3>${icon(ic, 'i-sm')} ${esc(titulo)}</h3>${cuerpo}</section>`;
  }
  const dato = (k, v) => `<div class="mau-dato"><dt>${esc(k)}</dt><dd>${v}</dd></div>`;

  function afiliadoHTML(x, info) {
    if (!info) return '<p class="muted small">Cargando los datos del afiliado…</p>';
    const p = info.paciente || {};
    if (!p.ok) return `<p class="muted small">${esc(p.texto || 'No se encontró a la persona en el padrón.')}</p>`;
    const cob = p.cobertura;
    const alerta = p.alerta ? `<div class="note is-magenta mau-alerta">${icon('alert', 'i-sm')}<div><strong>${esc(p.alerta)}</strong>${(p.faltantes || []).length ? `<ul>${p.faltantes.map((f) => `<li>${esc(f.papel)} · ${esc(f.estado)}</li>`).join('')}</ul>` : ''}</div></div>` : (p.faltantes || []).length ? `<div class="note mau-alerta">${icon('info', 'i-sm')}<div>Papeles del grupo familiar: ${p.faltantes.map((f) => `${esc(f.papel)} (${esc(f.estado)})`).join(' · ')}</div></div>` : '';
    return `<dl class="mau-datos">
        ${dato('Nombre', `<strong>${esc(p.nombre)}</strong>${p.vinculo ? ` · ${esc(p.vinculo)}` : ''}${p.vinculo !== 'Titular' && p.titular ? `<span class="sub-line">Titular: ${esc(p.titular)}</span>` : ''}`)}
        ${dato('DNI / CUIL', `${esc(p.dni || '—')}${p.cuil ? ` · ${esc(p.cuil)}` : ''}`)}
        ${dato('Empresa', esc(p.empresaNombre || empresaNombre(x)))}
        ${dato('Plan', esc(p.plan || '—'))}
        ${p.numero ? dato('N.º de afiliado', esc(p.numero)) : ''}
        ${dato('Cobertura', cob ? `${chipCob(cob)}${cob.detalle ? `<span class="sub-line">${esc(cob.detalle)}</span>` : ''}` : '<span class="muted">Sin datos</span>')}
      </dl>${alerta}${info.bloqueo ? `<div class="note is-magenta mau-alerta">${icon('lock', 'i-sm')}<div>No se puede autorizar: ${esc(info.bloqueo)}.</div></div>` : ''}`;
  }
  function medicoHTML(x, info) {
    const practicas = M.practicasDe(x);
    const med = x.medicoSolicitante || null;
    const c = info && info.consumo;
    const req = (info && info.requiere) || requiereInt(x);
    return `<div class="table-wrap"><table class="tbl mau-practicas"><thead><tr><th>Código</th><th>Práctica</th><th class="num">Cant.</th></tr></thead><tbody>${practicas.map((p) => `<tr><td class="mono">${esc(p.codigo || '—')}</td><td>${esc(p.nombre || x.practica)}</td><td class="num">${esc(p.cantidad || 1)}</td></tr>`).join('')}</tbody></table></div>
      <dl class="mau-datos">
        ${dato('Médico solicitante', med ? `${esc(med.nombre)}<span class="sub-line">${esc(med.especialidad || '')}${med.matricula ? ` · ${esc(med.matricula)}` : ''}</span>` : '<span class="muted">No figura en el pedido: mirá la orden adjunta.</span>')}
        ${dato('Diagnóstico / presunción', x.diagnostico ? esc(x.diagnostico) : '<span class="muted">No figura en el pedido: mirá la orden adjunta.</span>')}
        ${dato('Prestador', esc(prestador(x.prestadorId) || 'A elección del afiliado (sin prestador)'))}
        ${c ? dato('Tope anual', `<span class="mau-tope${c.excede ? ' is-excede' : ''}">${esc(c.texto)}</span><span class="sub-line">Pide ${c.pedidas} · ${c.excede ? `supera el tope por ${c.usadas + c.pedidas - c.tope}` : `quedan ${c.quedan - c.pedidas} después de este pedido`}</span>`) : ''}
        ${x.observacionAfiliado ? dato('Comentario del afiliado', esc(x.observacionAfiliado)) : ''}
      </dl>${req && x.area !== 'Legales' ? `<div class="note mau-alerta">${icon('bed', 'i-sm')}<div>Requiere internación o cirugía («${esc(req)}»): no se autoriza como ambulatorio. Derivalo a Internaciones y Cirugías.</div></div>` : ''}`;
  }
  function canalHTML(x) {
    const c = M.canalDe(x);
    const ing = x.ingreso || {};
    if (c === 'mail') {
      return `<dl class="mau-datos">${dato('Casilla', esc(ing.casilla || `Autorizaciones de ${empresaNombre(x)}`))}${dato('Remitente', esc(ing.remitente || '—'))}${dato('Asunto', esc(ing.asunto || x.practica))}${dato('Adjuntos', `${h.num(ing.adjuntos || adjuntosDe(x).length)} archivo${(ing.adjuntos || adjuntosDe(x).length) === 1 ? '' : 's'}`)}</dl>`;
    }
    if (c === 'web') return `<dl class="mau-datos">${dato('Portal', esc(ing.portal || `Portal web de ${empresaNombre(x)}`))}${dato('Formulario', esc(ing.formulario || 'Pedir una autorización'))}${ing.email ? dato('Email de contacto', esc(ing.email)) : ''}</dl>`;
    const quien = x.origen === 'mostrador' ? 'Atención al afiliado lo cargó en su nombre' : x.origen === 'telefono' ? 'El asistente telefónico lo cargó en su nombre' : 'El afiliado lo envió desde la App';
    return `<dl class="mau-datos">${dato('Ingreso', esc(quien))}${dato('Respuesta', 'Notificación en la App del afiliado')}</dl>`;
  }
  function adjuntosHTML(x) {
    const l = adjuntosDe(x);
    if (!l.length) return '<p class="muted small">El pedido no trae archivos adjuntos.</p>';
    return `<div class="mau-adjuntos">${l.map((d, i) => `<button type="button" class="mau-adjunto" data-maction="${d.pdf ? 'abrir-doc' : 'zoom'}" data-i="${i}" title="Ver «${esc(d.nombre)}» ampliado">
        <span class="mau-mini">${d.pdf ? `${icon('file', 'i-lg')}<em>PDF</em>` : `<img alt="" ${d.src ? `src="${esc(d.src)}"` : `data-real="${esc(d.id)}"`}>`}</span>
        <span class="mau-adjunto-txt"><strong>${esc(d.nombre)}</strong><small>${esc(d.detalle || '')}</small></span>
      </button>`).join('')}</div>`;
  }
  function pasoTexto(p) {
    const extra = (s) => (s ? ` — ${esc(s)}` : '');
    if (p.accion === 'toma') return `Tomado por <strong>${esc(p.por)}</strong>`;
    if (p.accion === 'libera') return `Liberado por <strong>${esc(p.por)}</strong>${p.tomadaEn ? ` (lo tenía desde las ${h.hora(p.tomadaEn)})` : ''}${extra(p.motivo)}`;
    if (p.accion === 'reasigna') return `${esc(p.nota || 'Reasignado por Dirección')}${extra(p.motivo)}`;
    if (p.accion === 'observa') return `Observado por <strong>${esc(p.por)}</strong>: ${esc(p.motivo || '')}`;
    if (p.accion === 'deriva_medico') return `Derivado a Auditoría Médica por <strong>${esc(p.por)}</strong>${extra(p.motivo)}`;
    if (p.accion === 'resuelve') return `${p.decision === 'rechazar' ? 'Rechazado' : 'Autorizado'} por <strong>${esc(p.por)}</strong>${extra(p.motivo)}`;
    const nombres = { pendiente: 'Recibido', en_auditoria: 'En auditoría', observada: 'Observado', aprobada: 'Autorizado', rechazada: 'Rechazado' };
    return `${nombres[p.estado] || esc(p.estado || 'Movimiento')}${p.por ? ` · ${esc(p.por)}` : ''}`;
  }
  function lineaTiempoHTML(x) {
    const l = (Array.isArray(x.historial) ? x.historial : []).slice().sort((a, b) => String(a.en).localeCompare(String(b.en)));
    return `<ol class="mau-tiempo">${l.map((p) => `<li class="is-${esc(p.accion || p.estado || 'paso')}"><time>${cuando(p.en)}</time><div>${pasoTexto(p)}${p.tomadaEn && p.accion && p.accion !== 'libera' && p.accion !== 'reasigna' ? `<span class="sub-line">Tomado ${cuando(p.tomadaEn)} · resuelto ${cuando(p.en)}</span>` : ''}${p.nota && p.accion !== 'reasigna' ? `<span class="sub-line">${esc(p.nota)}</span>` : ''}</div></li>`).join('')}</ol>
      <p class="muted small">${icon('lock', 'i-xs')} El historial no se borra ni se modifica: cada paso queda con nombre y apellido, fecha y hora.</p>`;
  }
  function resolucionHTML(x) {
    const r = x.resolucion;
    if (!r) return '';
    return seccion(r.decision === 'rechazar' ? 'Resolución: rechazado' : 'Resolución: autorizado', r.decision === 'rechazar' ? 'x' : 'check-circle', `<dl class="mau-datos mau-resolucion">
        ${dato('Auditora', `<strong>${esc(r.por)}</strong>`)}
        ${dato('Tomado', cuando(r.tomadaEn))}
        ${dato('Resuelto', cuando(r.resueltaEn))}
        ${dato('Decisión', esc(r.nombre || r.decision))}
        ${dato('Motivo / observaciones', esc(r.motivo || '—'))}
        ${r.bono ? dato('Bono / código de autorización', `<strong class="mono">${esc(r.bono)}</strong><span class="sub-line">Vigente hasta el ${h.fecha(r.vence)} (30 días)</span>`) : ''}
        ${r.vistoBueno ? dato('Visto bueno médico', esc(r.vistoBueno)) : ''}
        ${r.envio ? dato('Aviso al afiliado', `${esc(r.envio.destino)}<span class="sub-line">${cuando(r.envio.en)}</span>`) : ''}
      </dl>`, ' is-resolucion');
  }
  function panelHTML(x, info, s) {
    const p = detalle.panel;
    if (!p) return '';
    const cancelar = '<button type="button" class="btn btn-ghost" data-maction="panel" data-panel="">Cancelar</button>';
    if (p === 'reasignar') {
      const l = auditorasCache || [];
      return `<div class="mau-panel"><h4>Reasignar el pedido (Dirección)</h4>
        <label class="mau-campo"><span>A quién</span><select class="select" id="mau-destino"><option value="">Dejarlo sin tomar (liberar)</option>${l.filter((a) => !s.t || a.id !== s.t.porId).map((a) => `<option value="${esc(a.id)}">${esc(a.nombre)}</option>`).join('')}</select></label>
        <label class="mau-campo"><span>Motivo (opcional)</span><input class="input" id="mau-motivo" maxlength="300" placeholder="Ej.: licencia, reparto de la bandeja"></label>
        <div class="row">${'<button type="button" class="btn btn-primary" data-maction="confirmar-reasignar">Reasignar</button>'}${cancelar}</div></div>`;
    }
    if (!s.puedeResolver) return '';
    if (p === 'autorizar') {
      const c = info && info.consumo;
      const vence = fx.sumarDias(h.hoy(), M.VIGENCIA_BONO_DIAS);
      const bloqueo = info && info.bloqueo;
      const req = (info && info.requiere) || requiereInt(x);
      const envio = M.envioPorCanal(x, new Date().toISOString());
      const motivoNo = bloqueo ? `No se puede autorizar: ${bloqueo}.` : req ? 'Requiere internación o cirugía: derivalo a Internaciones y Cirugías.' : '';
      return `<div class="mau-panel"><h4>Autorizar y emitir el bono</h4>
        <p class="small">Se genera el número de bono o código de autorización, vigente ${M.VIGENCIA_BONO_DIAS} días (hasta el ${h.fecha(vence)}). ${esc(envio.destino)}.</p>
        ${c && c.excede ? `<div class="note is-magenta mau-alerta">${icon('alert', 'i-sm')}<div>${esc(c.texto)}. Con este pedido (${c.pedidas}) supera el tope: explicá la excepción en la nota.</div></div>` : ''}
        ${x.estado === 'en_auditoria' ? '<label class="mau-campo"><span>Visto bueno del Médico Auditor (nombre)</span><input class="input" id="mau-visto" maxlength="120" placeholder="Ej.: Dr. Pablo Ferreyra"></label>' : ''}
        <label class="mau-campo"><span>Nota ${c && c.excede ? '(obligatoria: al menos 10 caracteres)' : '(opcional)'}</span><textarea class="textarea" id="mau-nota" rows="2" maxlength="500"></textarea></label>
        ${motivoNo ? `<p class="small mau-error">${esc(motivoNo)}</p>` : ''}
        <div class="row"><button type="button" class="btn btn-primary" data-maction="confirmar" data-decision="autorizar"${motivoNo ? ' disabled' : ''}>${icon('check', 'i-sm')} Autorizar y emitir bono</button>${cancelar}</div></div>`;
    }
    if (p === 'observar') {
      return `<div class="mau-panel"><h4>Observar: pedir documentación</h4>
        <p class="small">Marcá exactamente qué falta. El afiliado recibe el aviso por ${esc(M.envioPorCanal(x, '').destino.replace(/^Respuesta por mail a /, 'mail a ').replace(/^Notificación en la /, 'la ').replace(/^Aviso en el /, 'el '))}.</p>
        <div class="mau-checks">${M.FALTANTES.map((f, i) => `<label class="check"><input type="checkbox" name="mau-falta" value="${esc(f)}" id="mau-falta-${i}"><span>${esc(f)}</span></label>`).join('')}</div>
        <label class="mau-campo"><span>Detalle para el afiliado (opcional si marcaste algo)</span><textarea class="textarea" id="mau-detalle" rows="2" maxlength="600" placeholder="Ej.: la orden tiene que decir la cantidad de sesiones"></textarea></label>
        <div class="row"><button type="button" class="btn btn-primary" data-maction="confirmar" data-decision="observar">${icon('send', 'i-sm')} Observar y avisar al afiliado</button>${cancelar}</div></div>`;
    }
    if (p === 'auditoria') {
      return `<div class="mau-panel"><h4>Derivar a Auditoría Médica</h4>
        <p class="small">Cuando la práctica excede el criterio administrativo y necesita el visto bueno del Médico Auditor. El pedido sigue a tu nombre: cuando llegue el visto bueno, lo autorizás vos.</p>
        <label class="mau-campo"><span>Nota para el Médico Auditor (al menos 10 caracteres)</span><textarea class="textarea" id="mau-nota" rows="2" maxlength="600" placeholder="Qué tiene que mirar"></textarea></label>
        <div class="row"><button type="button" class="btn btn-primary" data-maction="confirmar" data-decision="auditoria_medica">${icon('stethoscope', 'i-sm')} Derivar a Auditoría Médica</button>${cancelar}</div></div>`;
    }
    if (p === 'rechazar') {
      return `<div class="mau-panel is-rechazo"><h4>Rechazar el pedido</h4>
        <label class="mau-campo"><span>Motivo concreto</span><select class="select" id="mau-motivo"><option value="">Elegí el motivo</option>${M.MOTIVOS_RECHAZO.map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
        <label class="mau-campo"><span>Detalle para el afiliado (obligatorio con «Otro»)</span><textarea class="textarea" id="mau-detalle" rows="2" maxlength="600"></textarea></label>
        <div class="row"><button type="button" class="btn btn-danger" data-maction="confirmar" data-decision="rechazar">Rechazar</button>${cancelar}</div></div>`;
    }
    return '';
  }
  function accionesDetalleHTML(x, info, s) {
    if (!s.opera) return '<p class="muted small">Tu rol consulta la Mesa de entradas: no toma ni resuelve pedidos.</p>';
    if (M.derivadaInt(x)) return `<p class="small">${icon('bed', 'i-sm')} Lo sigue Internaciones y cirugías${x.derivada && x.derivada.numero ? ` (${esc(x.derivada.numero)})` : ''}.</p>`;
    if (!s.abierta) return '<p class="muted small">El pedido ya está resuelto: queda en el historial.</p>';
    const aviso = s.otro
      ? `<div class="note is-magenta mau-alerta">${icon('lock', 'i-sm')}<div><strong>Tomado por ${esc(s.t.por)} a las ${h.hora(s.t.en)}.</strong> Mientras lo tenga, no podés tomarlo, autorizarlo, observarlo ni rechazarlo. Lo libera ella o lo reasigna Dirección.</div></div>`
      : !s.t ? `<div class="note mau-alerta">${icon('info', 'i-sm')}<div>Tomá el pedido para resolverlo: queda a tu nombre y tu compañera lo ve bloqueado.</div></div>` : '';
    const dis = s.puedeResolver ? '' : ` disabled title="${esc(s.otro ? `Tomado por ${s.t.por}` : 'Tomá el pedido primero')}"`;
    const req = (info && info.requiere) || requiereInt(x);
    const boton = (panel, txt, ic, cls = '') => `<button type="button" class="btn btn-sm${cls}${detalle.panel === panel ? ' is-activo' : ''}" data-maction="panel" data-panel="${panel}"${dis}>${icon(ic, 'i-sm')} ${txt}</button>`;
    return `${aviso}<div class="mau-toma-barra">
        ${s.puedeTomar ? `<button type="button" class="btn btn-sm btn-primary" data-maction="tomar">${icon('user-check', 'i-sm')} Tomar pedido</button>` : ''}
        ${s.mio ? `<span class="mau-toma is-mia">${icon('user-check', 'i-xs')}En atención por: ${esc(s.t.por)} · ${h.hora(s.t.en)}</span><button type="button" class="btn btn-sm btn-ghost" data-maction="liberar">Liberar pedido</button>` : ''}
        ${s.direccion && s.t ? `<button type="button" class="btn btn-sm btn-ghost" data-maction="panel" data-panel="reasignar">${icon('swap', 'i-sm')} Reasignar (Dirección)</button>` : ''}
      </div>
      <div class="mau-acciones">
        ${req && x.area !== 'Legales' ? '' : boton('autorizar', 'Autorizar', 'check', ' btn-primary')}
        ${boton('observar', 'Observar / pedir documentación', 'send')}
        ${x.estado === 'en_auditoria' ? '' : boton('auditoria', 'Derivar a Auditoría Médica', 'stethoscope')}
        ${x.area !== 'Legales' ? `<button type="button" class="btn btn-sm${req ? ' btn-primary' : ''}" data-maction="derivar"${dis}>${icon('bed', 'i-sm')} Derivar a Internaciones y Cirugías</button>` : ''}
        ${boton('rechazar', 'Rechazar', 'x', ' btn-ghost')}
      </div>${panelHTML(x, info, s)}`;
  }
  function cuerpo(x, info) {
    const s = situacion(x);
    const ing = x.ingreso || {};
    const t = s.t;
    const bloqueoTxt = !s.abierta ? (x.resolucion ? `Resuelto por ${esc(x.resolucion.por)}` : '—') : !t ? 'Sin tomar' : s.mio ? `En atención por: ${esc(t.por)} · ${h.hora(t.en)}` : `${icon('lock', 'i-xs')} Tomado por ${esc(t.por)} · ${h.hora(t.en)}`;
    return `<div class="mau-detalle">
      <div class="mau-cabecera">
        ${dato('Código', `<strong class="mono">${esc(x.numero)}</strong>`)}
        ${dato('Canal de ingreso', chipCanal(x))}
        ${dato('Urgencia', x.urgente ? `${ui.badge('Urgente', 'magenta')}<span class="sub-line">Se resuelve en el día</span>` : 'Normal')}
        ${dato('Ingreso', cuando(x.solicitadaEn))}
        ${dato('Estado', badgeEstado(x))}
        ${dato('Atención', `<span class="mau-toma ${!s.abierta ? 'is-cerrada' : !t ? 'is-libre' : s.mio ? 'is-mia' : 'is-bloqueada'}">${bloqueoTxt}</span>`)}
      </div>
      ${x.observacion && x.estado === 'observada' ? `<div class="note is-magenta mau-alerta">${icon('alert', 'i-sm')}<div><strong>Observado:</strong> ${esc(x.observacion)}</div></div>` : ''}
      ${x.auditoriaMedica && x.estado === 'en_auditoria' ? `<div class="note mau-alerta">${icon('stethoscope', 'i-sm')}<div><strong>En auditoría médica</strong> desde ${cuando(x.auditoriaMedica.derivadaEn)} (${esc(x.auditoriaMedica.por)}): ${esc(x.auditoriaMedica.nota)}</div></div>` : ''}
      ${seccion('Resolver', 'file-check', accionesDetalleHTML(x, info, s) + avisoDetalleHTML(), ' is-resolver')}
      ${resolucionHTML(x)}
      <div class="mau-grid">
        ${seccion('Afiliado y cobertura', 'id-card', afiliadoHTML(x, info))}
        ${seccion('Detalle médico del pedido', 'stethoscope', medicoHTML(x, info))}
      </div>
      ${seccion(`Canal de ingreso: ${M.CANALES[M.canalDe(x)].largo}`, ICONO_CANAL[M.canalDe(x)], canalHTML(x, ing))}
      ${seccion('Adjuntos y estudios recibidos', 'paperclip', adjuntosHTML(x))}
      ${seccion('Línea de tiempo', 'history', lineaTiempoHTML(x))}
    </div>`;
  }

  /** Datos del afiliado para el detalle (con el servidor: /api/mesa/:id/paciente si opera; si no, lo que ve el rol). */
  async function infoDe(x) {
    if (S().demo || S().opera()) return S().paciente(x.id);
    const base = datos.db;
    const hoy = h.hoy();
    return { paciente: M.pacienteDe(base, x, hoy), consumo: M.consumo(base, x, hoy), bloqueo: M.bloqueoDe(base, x, hoy), requiere: requiereInt(x), empresa: M.empresaDe(base, x) };
  }
  function pintar() {
    const ctx = detalle.ctx;
    const x = datos.get('autorizaciones', detalle.id);
    if (!x) { ui.close(); return; }
    const d = document.getElementById('modal');
    const body = d && d.open ? d.querySelector('.modal-body') : null;
    const scroll = body && detalle.pintado === x.id ? body.scrollTop : 0;
    detalle.pintado = x.id;
    // ui.modal avisa «onClose» al modal anterior cuando lo reemplaza: al repintar el
    // mismo detalle no se cierra nada, así que el estado (pedido y panel) se conserva.
    detalle.repintando = true;
    try { abrirModal(x, ctx, scroll); } finally { detalle.repintando = false; }
  }
  function abrirModal(x, ctx, scroll) {
    ui.modal({
      title: `Pedido ${x.numero}`,
      sub: `${esc(x.practica)} · ${esc(x.beneficiario)} · ${esc(empresaNombre(x))}`,
      size: 'wide',
      noFooter: true,
      noAutofocus: true,
      body: cuerpo(x, detalle.info[x.id] || null),
      onClose: () => {
        if (detalle.repintando) return;
        cerrarZoom();
        detalle.id = null; detalle.panel = null; detalle.pintado = null; detalle.aviso = null;
      },
      onMount(dialog) {
        const b = dialog.querySelector('.modal-body');
        if (b && scroll) b.scrollTop = scroll;
        // Archivos reales (subidos desde la App): se piden y se muestran
        dialog.querySelectorAll('img[data-real]').forEach((img) => {
          const doc = datos.get('documentos', img.dataset.real);
          if (!doc) return;
          if (detalle.urls[doc.id]) { img.src = detalle.urls[doc.id]; return; }
          Promise.resolve(datos.urlArchivo(doc)).then((u) => { if (u) { detalle.urls[doc.id] = u; img.src = u; } }).catch(() => {});
        });
        const foco = dialog.querySelector('.mau-panel input, .mau-panel textarea, .mau-panel select');
        if (foco && detalle.enfocar) { foco.focus(); detalle.enfocar = false; }
      },
      onAction: {
        tomar: () => correr(S().tomar(x.id), 'Pedido tomado: queda a tu nombre.'),
        liberar: () => correr(S().liberar(x.id, ''), 'Pedido liberado: vuelve a la bandeja sin tomar.'),
        panel: (el) => {
          detalle.panel = el.dataset.panel === detalle.panel ? null : (el.dataset.panel || null);
          detalle.enfocar = !!detalle.panel;
          detalle.aviso = null;
          if (detalle.panel === 'reasignar') cargarAuditoras();
          pintar();
        },
        derivar: () => {
          if (SALUD.consolaAutorizaciones && SALUD.consolaAutorizaciones.derivarMesa) SALUD.consolaAutorizaciones.derivarMesa(ctx, x.id);
        },
        'confirmar-reasignar': () => {
          const dest = (document.getElementById('mau-destino') || {}).value || '';
          const motivo = (document.getElementById('mau-motivo') || {}).value || '';
          correr(S().reasignar(x.id, dest || null, motivo), dest ? 'Pedido reasignado.' : 'Pedido liberado por Dirección.', true);
        },
        confirmar: (el) => {
          const decision = el.dataset.decision;
          const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
          const d = decision === 'autorizar' ? { nota: v('mau-nota'), vistoBueno: v('mau-visto') }
            : decision === 'observar' ? { faltantes: Array.from(document.querySelectorAll('#modal input[name="mau-falta"]:checked')).map((i) => i.value), detalle: v('mau-detalle') }
              : decision === 'auditoria_medica' ? { nota: v('mau-nota') }
                : { motivo: v('mau-motivo'), detalle: v('mau-detalle') };
          const textos = { autorizar: 'Autorizado: bono emitido y aviso enviado al afiliado.', observar: 'Observado: se le avisó al afiliado qué falta.', auditoria_medica: 'Derivado a Auditoría Médica: sigue a tu nombre.', rechazar: 'Rechazado: se le avisó al afiliado el motivo.' };
          correr(S().resolver(x.id, decision, d), textos[decision], true);
        },
        zoom: (el) => abrirZoom(adjuntosDe(x)[Number(el.dataset.i)]),
        'abrir-doc': (el) => { const a = adjuntosDe(x)[Number(el.dataset.i)]; if (a && a.real) datos.abrirArchivo(a.real); },
        'zoom-mas': () => zoomPaso(1.25),
        'zoom-menos': () => zoomPaso(0.8),
        'zoom-ajustar': () => zoomPaso(0),
        'zoom-cerrar': () => cerrarZoom()
      }
    });
  }
  /** Ejecuta una acción del detalle: aviso, repinta la bandeja y el detalle. */
  function correr(p, okTexto, cerrarPanel) {
    return Promise.resolve(p).then(() => {
      ui.toast(okTexto);
      detalle.aviso = { tipo: 'ok', texto: okTexto };
      if (cerrarPanel) detalle.panel = null;
      if (detalle.ctx) detalle.ctx.render();
      return refrescarInfo();
    }).catch((e) => {
      const texto = e.message || 'No se pudo completar.';
      ui.toast(texto, 'warn');
      detalle.aviso = { tipo: 'warn', texto };
      if (detalle.ctx) detalle.ctx.render();
      if (detalle.id) pintar();
    });
  }
  function refrescarInfo() {
    const x = detalle.id && datos.get('autorizaciones', detalle.id);
    if (!x) return Promise.resolve();
    pintar();
    return infoDe(x).then((info) => { detalle.info[x.id] = info; if (detalle.id === x.id) pintar(); }).catch(() => {});
  }
  /** Abre el detalle completo de un pedido (panel: autorizar | observar | rechazar | auditoria para abrir con esa acción). */
  function abrir(ctx, id, panel) {
    detalle.ctx = ctx;
    if (detalle.id !== id) detalle.pintado = null;
    detalle.id = id;
    detalle.panel = panel || null;
    detalle.enfocar = !!panel;
    detalle.aviso = null;
    if (detalle.panel === 'reasignar') cargarAuditoras();
    refrescarInfo();
  }

  /* ---------- Vista ampliada de un adjunto (dentro del detalle) ---------- */
  const zoom = { z: 1 };
  function abrirZoom(a) {
    if (!a) return;
    const d = document.getElementById('modal');
    if (!d) return;
    cerrarZoom();
    const src = a.src || detalle.urls[a.id] || '';
    if (!src) { ui.toast('El archivo todavía se está cargando.', 'info'); return; }
    zoom.z = 1;
    const capa = document.createElement('div');
    capa.className = 'mau-zoom';
    capa.setAttribute('role', 'dialog');
    capa.setAttribute('aria-label', `Vista ampliada: ${a.nombre}`);
    capa.innerHTML = `<div class="mau-zoom-barra"><strong>${esc(a.nombre)}</strong><span class="mau-zoom-z">100%</span>
        <button type="button" class="btn btn-sm btn-ghost" data-maction="zoom-menos" aria-label="Alejar">${icon('zoom-out', 'i-sm')}</button>
        <button type="button" class="btn btn-sm btn-ghost" data-maction="zoom-mas" aria-label="Acercar">${icon('zoom-in', 'i-sm')}</button>
        <button type="button" class="btn btn-sm btn-ghost" data-maction="zoom-ajustar">${icon('maximize', 'i-sm')} Ajustar</button>
        <button type="button" class="btn btn-sm" data-maction="zoom-cerrar">${icon('x', 'i-sm')} Cerrar</button></div>
      <div class="mau-zoom-lienzo" tabindex="0"><img alt="${esc(a.nombre)}" src="${esc(src)}"></div>`;
    d.appendChild(capa);
    const lienzo = capa.querySelector('.mau-zoom-lienzo');
    lienzo.addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); zoomPaso(e.deltaY < 0 ? 1.15 : 0.87); }, { passive: false });
    lienzo.focus();
  }
  function zoomPaso(f) {
    const capa = document.querySelector('#modal .mau-zoom');
    if (!capa) return;
    zoom.z = f === 0 ? 1 : Math.min(5, Math.max(0.5, zoom.z * f));
    const img = capa.querySelector('img');
    img.style.width = `${Math.round(zoom.z * 100)}%`;
    img.style.maxWidth = zoom.z > 1 ? 'none' : '';
    capa.querySelector('.mau-zoom-z').textContent = `${Math.round(zoom.z * 100)}%`;
  }
  function cerrarZoom() {
    const capa = document.querySelector('#modal .mau-zoom');
    if (capa) capa.remove();
  }
  // Escape con la vista ampliada abierta: cierra solo la vista ampliada (no el detalle)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !document.querySelector('#modal .mau-zoom')) return;
    e.preventDefault();
    e.stopPropagation();
    cerrarZoom();
  }, true);

  /* ---------- Simular ingreso (solo el simulador) ---------- */
  function simular(ctx) {
    ui.modal({
      title: 'Simular ingreso de un pedido',
      sub: 'Entra a la Mesa como llegaría por la App del afiliado, la casilla de autorizaciones (Mail) o el portal web, con la orden adjunta.',
      size: 'narrow',
      submitLabel: 'Simular ingreso',
      body: ui.form([
        { name: 'canal', label: 'Canal de ingreso', type: 'select', required: true, options: Object.values(M.CANALES).map((c) => ({ value: c.id, label: `${c.nombre} · ${c.largo}` })) },
        { name: 'caso', label: 'Práctica', type: 'select', required: true, options: M.CASOS_DEMO.map((c) => ({ value: c[0], label: c[1] })) },
        { name: 'dni', label: 'DNI del afiliado (opcional: si lo dejás vacío se elige uno)', placeholder: 'Ej.: 30111222', span: 2 },
        { name: 'urgente', label: 'Es urgente (se resuelve en el día)', type: 'checkbox', span: 2 }
      ], { canal: 'mail', caso: 'kine' }),
      onSubmit(v) {
        S().simularIngreso({ canal: v.canal, caso: v.caso, dni: v.dni, urgente: !!v.urgente })
          .then((r) => {
            const a = r.autorizacion;
            ui.toast(`Entró ${a.numero} por ${M.CANALES[M.canalDe(a)].largo}${a.area === 'Legales' ? ' (lo gestiona Legales: el afiliado tiene un caso abierto)' : ''}.`);
            ctx.state.filtro = 'abiertas';
            ctx.render();
            abrir(ctx, a.id);
          })
          .catch((e) => ui.toast(e.message, 'warn'));
        return undefined;
      }
    });
  }

  /* ---------- Acciones de la bandeja (las llama la vista) ---------- */
  function conPedido(fn) {
    return (el, e, ctx) => { const x = datos.get('autorizaciones', el.dataset.id); if (x) fn(x, ctx, el, e); };
  }
  const acciones_ = {
    'mesa-tarjeta': (el, e, ctx) => {
      const f = el.dataset.f;
      ctx.state.filtro = ctx.state.filtro === f ? 'abiertas' : f;
      ctx.render();
    },
    'mesa-abrir': conPedido((x, ctx) => abrir(ctx, x.id)),
    'mesa-resolver': conPedido((x, ctx, el) => abrir(ctx, x.id, el.dataset.panel)),
    'mesa-tomar': conPedido((x, ctx) => {
      S().tomar(x.id).then(() => { ui.toast(`${x.numero}: tomado. Queda a tu nombre hasta que lo resuelvas o lo liberes.`); ctx.render(); })
        .catch((e) => { ui.toast(e.message, 'warn'); ctx.render(); });
    }),
    'mesa-liberar': conPedido((x, ctx) => {
      S().liberar(x.id, '').then(() => { ui.toast(`${x.numero}: liberado. Vuelve a la bandeja sin tomar.`); ctx.render(); })
        .catch((e) => { ui.toast(e.message, 'warn'); ctx.render(); });
    }),
    'mesa-reasignar': conPedido((x, ctx) => abrir(ctx, x.id, 'reasignar')),
    'mesa-simular': (el, e, ctx) => simular(ctx)
  };
  const cambios = {
    'mesa-filtro': (el, e, ctx) => { ctx.state.filtro = el.value; ctx.render(); },
    'mesa-canal': (el, e, ctx) => { ctx.state.canal = el.value; ctx.render(); },
    'mesa-operador': (el, e, ctx) => {
      S().elegir(el.value);
      const yo = S().operador();
      ui.toast(`Ahora operás como ${yo.nombre}.`, 'info');
      ctx.render();
    }
  };
  // «Tomar pedido» y «Abrir pedido» también con el teclado sobre la fila
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const tr = e.target && e.target.closest && e.target.closest('tr.mau-fila');
    if (tr && e.target === tr) { e.preventDefault(); tr.click(); }
  });

  SALUD.mesaAutUI = { html, abrir, acciones: acciones_, cambios, imagenDoc, adjuntosDe, situacion };
})(window);
