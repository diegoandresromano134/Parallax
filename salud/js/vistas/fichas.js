/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Módulo Comercial · Fichas
   ---------------------------------------------------------------------------
   Portal del broker (solo ve sus propias Fichas: el servidor las filtra):
     #fichas            Tablero de Estados: buscador por DNI o nombre, filtros por
                        color y avance en tiempo real (cada aviso del bot lo mueve)
     #fichas-nueva      carga: unidad de negocio y plan, titular con domicilio
                        completo (la edad sale sola de la fecha de nacimiento), DNI
                        frente y dorso con visor flip 3D y lectura con IA desde el
                        primer momento (sin guardar antes), grupo familiar,
                        pre-auditoría de DDJJ por integrante y documentación
                        (obligatoria y opcional / diferida; videollamada: solo video)
     #fichas-<id>       en carga: todo en solo lectura; cada sección se corrige con
                        su lápiz («Editar» → «Guardar cambios» o «Cancelar»)
                        enviada: solo lectura. En «4. Cierre y emisión de QR», cuando Administración
                        pide la Clave Fiscal, se habilita el bloque para cargarla
                        (AES-256) o informar la autogestión del afiliado
   Interno (Administración de Auditoría, Médico Auditor, Comercial, Dirección):
     #fichas            bandeja por etapa (Borrador, 1 a 4, Observada, Rechazada,
                        Aprobada), con lo que falta en concreto y el SLA
     #fichas-<id>       acciones del estado, trazabilidad (nombre y apellido de
                        quien hizo cada paso, fecha, hora y hash), pre-dictamen IA
                        (interno), DDJJ, cadena de hashes (afiliado, auditora,
                        médico u override), legajo inmutable y registro de auditoría
     #fichas-demoradas · #fichas-motivos · #fichas-listanegra
     #fichas-normativa · #fichas-integraciones
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon } = SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.ventas;
  const R = SALUD.rnas;
  const esc = h.esc;
  const svc = () => SALUD.fichasServicio;
  const M = () => SALUD.modelo;
  const TABS = ['brokers', 'demoradas', 'motivos', 'listanegra', 'normativa', 'integraciones', 'nueva'];
  const esBroker = () => !!(M().rolDe(datos.rol) || {}).broker;
  const esAuditora = () => !!M().firmaAuditoria(datos.rol);
  const audita = () => esAuditora() || datos.rol === 'admin';
  const esMedico = () => !!M().firmaMedica(datos.rol);
  const esAdminPrincipal = () => !!M().firmaOverride(datos.rol);
  // Comercial y ventas sigue las Fichas en solo lectura; Comercial y Dirección ven el seguimiento por broker
  const esComercial = () => datos.rol === 'comercial';
  const veBrokers = () => datos.rol === 'comercial' || datos.rol === 'admin';
  const brokerClave = (f) => (f.broker && (f.broker.id || f.broker.usuario || f.broker.nombre)) || 'sin-broker';
  const TZ = 'America/Argentina/Buenos_Aires';
  const fechaHora = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—');
  const nombre = (p) => [p && p.nombre, p && p.apellido].filter(Boolean).join(' ');
  const plata = (n) => h.$$(n || 0);
  const estadoDe = (id) => V.ESTADOS[id] || V.ESTADOS.borrador;
  const chipEstado = (id, broker = esBroker()) => { const e = estadoDe(id); return `<span class="fi-chip is-${e.color}">${esc(broker ? e.broker : e.nombre)}</span>`; };
  const chip = (f) => chipEstado(f.estado);
  /** Etapa con nombre claro («1. Revisión administrativa», «Observada (Falta corregir)»…). `corto`: sin número. */
  const chipEtapa = (f, { corto = false } = {}) => { const e = V.etapaDe(f); return `<span class="fi-chip is-${e.color}" title="${esc(e.nombre)}: ${esc(e.sub)}">${esc(corto ? e.corto : e.nombre)}</span>`; };
  /** Lo que falta para que avance, en concreto («Falta subir la sábana de aportes»…). '' si ya no espera nada. */
  const falta = (f, broker = esBroker()) => V.queFalta(datos.db, f, { broker });
  const lineaFalta = (f, broker = esBroker()) => { const t = falta(f, broker); return t ? `<p class="fi-falta">${icon('alert', 'i-sm')} <span>${esc(t)}</span></p>` : ''; };
  const punto = (s) => `<span class="fi-punto is-${esc(s || 'gris')}" title="Pre-dictamen: ${esc(s || 'sin datos')}"></span>`;
  /** Qué acepta el selector: la videollamada del broker, solo video; lo que lee la IA, PDF o foto (sin HEIC). */
  const accept = (tipo) => {
    const T = V.TIPOS_DOC[tipo] || {};
    if (T.soloVideo) return SALUD.medios.ACCEPT_VIDEO;
    if (T.multimedia) return 'audio/*,video/*';
    return T.ia ? 'application/pdf,image/jpeg,image/png,image/webp' : 'application/pdf,image/*';
  };
  /** La videollamada del broker se revisa antes de subirla: un audio no pasa, aunque venga como .mp4. '' si está bien. */
  async function controlVideo(tipo, archivo) {
    if (!(V.TIPOS_DOC[tipo] || {}).soloVideo) return '';
    const md = SALUD.medios;
    try {
      const r = md.veredicto(await md.analizar(md.lectorBlob(archivo), archivo.size), archivo.type || 'application/octet-stream');
      return r.ok ? '' : r.motivo;
    } catch (e) { return 'No se pudo leer el archivo: probá de nuevo.'; }
  }
  const fichaPorId = (id) => datos.all('fichas').find((x) => x.id === id);
  const horasTxt = (x) => (x >= 48 ? `${Math.round(x / 24)} días` : x >= 1 ? `${Math.round(x)} h` : `${Math.max(1, Math.round(x * 60))} min`);
  const cap = (n) => `${n} ${n === 1 ? 'cápita' : 'cápitas'}`;
  const fechaVer = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? h.fecha(v) : v);
  const rolNombre = (r) => ((M().rolDe(r) || {}).nombre || r || '');
  const DESTINOS = { 'interno:padron': 'Padrón de Afiliados Activos', 'interno:credenciales': 'Módulo de Credenciales', 'interno:comisiones': 'Liquidación de Comisiones', 'interno:contable': 'Comisión' };
  const volver = (txt) => `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} ${txt}</a>`;
  const boton = (accion, txt, ic, clase = '', extra = '') => `<button class="btn btn-sm ${clase}" data-action="${accion}"${extra}>${icon(ic, 'i-sm')} ${txt}</button>`;

  /* ---------- Piezas comunes ---------- */
  const ICONO_FASE = { carga: 'edit', ingreso: 'file', enrutamiento: 'phone', medica: 'stethoscope', cierre: 'check-circle' };
  function stepper(f, { compacto = false } = {}) {
    const pasos = V.stepper(f);
    const cerrada = V.esRechazada(f) || f.estado === 'desistida';
    const et = V.etapaDe(f);
    const paso = (p) => `<li class="is-${p.estado}" title="${esc(p.nombre)}: ${esc(p.sub)}${p.detalle ? ` (en este plan: ${esc(p.detalle)})` : ''}"><span class="fi-paso">${p.estado === 'hecha' ? icon('check', 'i-sm') : icon(ICONO_FASE[p.id] || 'file', 'i-sm')}</span><span class="fi-paso-nombre">${compacto ? esc(p.corto) : `<strong>${esc(p.nombre)}</strong><small>${esc(p.sub)}</small>${p.detalle && p.estado !== 'hecha' ? `<em>${esc(p.detalle)}</em>` : ''}`}</span></li>`;
    const pasosHtml = `<ol class="fi-stepper${cerrada ? ' is-cerrada' : ''}${compacto ? ' is-compacto' : ''}" aria-label="Avance de la Ficha">${pasos.map(paso).join('')}</ol>`;
    if (compacto) {
      // Tarjeta del broker: la etapa en la que está, qué pasa ahí y qué falta (nada de círculos sin nombre)
      return `<div class="fi-avance is-${et.color}"><div class="fi-avance-cab"><strong>${esc(et.nombre)}</strong>${et.n ? `<span>Paso ${et.n} de 4</span>` : ''}</div><span class="fi-avance-sub">${esc(et.sub)}</span>${pasosHtml}${lineaFalta(f, true)}</div>`;
    }
    return `${pasosHtml}
      ${cerrada ? `<p class="fi-cierre is-${et.color}">${icon('lock', 'i-sm')} ${esc(et.nombre)}: ${esc(et.sub)}</p>` : ''}`;
  }
  const slaDe = (f) => V.sla(f, { db: datos.db });
  function slaBarra(f) {
    const s = slaDe(f);
    if (!s) return '<span class="muted small">—</span>';
    const txt = s.vencida ? `Demorada ${horasTxt(s.transcurridas - s.horas)}` : `Vence en ${horasTxt(s.horas - s.transcurridas)}`;
    return `<div class="fi-sla${s.vencida ? ' is-vencida' : s.porVencer ? ' is-por-vencer' : ''}" title="Plazo: ${s.horas} h en este estado"><span class="fi-sla-barra"><span style="width:${Math.round(s.pct * 100)}%"></span></span><span class="fi-sla-texto">${txt}<span class="sub-line">${esc(s.responsable)} · plazo ${s.horas} h</span></span></div>`;
  }
  /** Motivo de Observada o Rechazada: el del catálogo y el comentario (o el aviso estándar). */
  function cajaMotivo(f, { broker = esBroker() } = {}) {
    const m = V.motivoParaBroker(f);
    if (!m) return '';
    const rojo = V.esRechazada(f);
    const reg = rojo ? f.rechazo : f.observacion;
    // Observada: qué habilitó la administrativa (el broker solo corrige eso)
    const pm = rojo ? null : V.permisosObservacion(f);
    const corrige = rojo ? '' : `<dt>${broker ? 'Podés corregir' : 'Puede corregir'}</dt><dd>${pm.length ? esc(V.textoPermisos(f, pm)) : `<span class="muted">${broker ? 'Nada: consultá por el chat con el equipo Comercial' : 'Nada: solo puede reenviarla'}</span>`}</dd>`;
    return `<div class="fi-alerta is-${rojo ? 'rojo' : 'amarillo'} mb">${icon(rojo ? 'lock' : 'alert', 'i-sm')}<div><strong>${rojo ? 'Rechazada' : 'Observada'}</strong><dl class="fi-motivo-dl"><dt>Motivo</dt><dd>${esc(m.motivo)}</dd><dt>Detalle</dt><dd class="${m.comentario ? '' : 'muted'}">${esc(m.detalle)}</dd>${corrige}</dl>${!broker && reg && reg.por ? `<span class="sub-line">${esc(reg.por.nombre)} · ${fechaHora(reg.en)}</span>` : ''}</div></div>`;
  }
  const LECTURA = { pendiente: 'Leyendo con IA…', leido: 'Leído', sin_ia: 'Sin IA: lo revisa Auditoría', error: 'No se pudo leer: subí una foto más nítida', formato: 'Formato no legible por la IA' };
  function estadoLectura(d) {
    if (!d) return '';
    const e = d.estadoLectura || 'sin_ia';
    return `<span class="fi-lectura is-${esc(e)}">${e === 'pendiente' ? '<span class="fi-girando" aria-hidden="true"></span>' : ''}${esc(LECTURA[e] || 'Sin leer')}${e === 'leido' ? (d.leidoConIA ? ' por IA' : d.lecturaDemo ? ' (simulado)' : '') : ''}</span>`;
  }

  /* ---------- Documentación y legajo ---------- */
  const tam = (d) => (d && d.tamano ? `${(d.tamano / 1048576).toFixed(d.tamano > 1048576 ? 1 : 2)} MB` : '');
  const candado = (d) => (V.esPermanente(d) || d.permanente ? ` <span class="fi-candado" title="Queda en el legajo: nadie lo puede borrar ni sobrescribir">${icon('lock', 'i-sm')} legajo</span>` : '');
  const progreso = (st, tipo) => {
    if (!st.subiendo || st.subiendo.tipo !== tipo) return '';
    const pct = Math.round(st.subiendo.pct * 100);
    return `<span class="fi-progreso" role="progressbar" aria-label="Subiendo" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></span>`;
  };
  const ayudaDoc = (tipo) => ((V.TIPOS_DOC[tipo] || {}).ayuda ? `<span class="fi-doc-ayuda">${esc(V.TIPOS_DOC[tipo].ayuda)}</span>` : '');
  /** Los que se reemplazan al subir otro (como en el servidor). La sábana admite varios archivos. */
  const UNICO_DOC = ['dni_frente', 'dni_dorso', 'dni', 'codem', 'cdil', 'cert_negativa', 'qr_arca'];
  const TITULAR_DNI = ['dni_frente', 'dni_dorso', 'dni'];
  const INTERNOS_LEGAJO = ['grabacion_auditoria', 'comprobante_traspaso', 'qr_arca'];
  /** Las dos listas (obligatoria y opcional / diferida) y, para el equipo, lo que suma al legajo. */
  function gruposDoc(f, { interno = false } = {}) {
    const docs = (f.documentos || []).filter((d) => !d.eliminado && (interno || !d.interno));
    const hay = (t) => docs.some((d) => d.tipo === t);
    const dc = V.documentacion(f);
    const obligatoria = dc.obligatoria.filter((t) => interno || !TITULAR_DNI.includes(t));
    if (interno && hay('dni') && !obligatoria.includes('dni')) obligatoria.unshift('dni');
    // Lo que se subió y ya no corresponde (por ejemplo, partidas sin familiares) se sigue viendo
    const extra = [...new Set(docs.map((d) => d.tipo))].filter((t) => {
      const T = V.TIPOS_DOC[t];
      return T && !T.generado && !T.interno && !/^evidencia/.test(t) && !obligatoria.includes(t) && !dc.opcional.includes(t) && (interno || !TITULAR_DNI.includes(t));
    });
    const g = [{ id: 'obligatoria', titulo: V.GRUPOS_DOC.obligatoria, tipos: obligatoria }, { id: 'opcional', titulo: V.GRUPOS_DOC.opcional, tipos: dc.opcional.concat(extra) }];
    if (interno) g.push({ id: 'equipo', titulo: 'Del equipo (legajo)', tipos: INTERNOS_LEGAJO.filter((t) => hay(t) || t === 'grabacion_auditoria') });
    return g.filter((x) => x.tipos.length);
  }
  /** Documentación ya enviada (broker) o legajo completo (equipo). Lo nuevo se sube directo. */
  function documentos(st, f, { subir = () => false, interno = false, titulo = 'Documentación' } = {}) {
    const req = V.requeridos(f);
    const docs = (f.documentos || []).filter((d) => !d.eliminado && (interno || !d.interno));
    const fila = (tipo) => {
      const T = V.TIPOS_DOC[tipo];
      const ds = docs.filter((d) => d.tipo === tipo);
      const ok = ds.some(V.vigente);
      const obligatoria = req.includes(tipo);
      const datos1 = (d) => [tam(d), V.vigente(d) ? '' : 'versión anterior', d.estadoLectura && (interno || /^dni/.test(d.tipo)) ? LECTURA[d.estadoLectura] || '' : '', d.diferido ? 'agregado después del envío' : '', interno && d.subidoPor ? `subido por ${d.subidoPor}${d.subidoEn ? ` · ${fechaHora(d.subidoEn)}` : ''}` : ''].filter(Boolean).map(esc).join(' · ');
      return `<li class="${ok ? 'is-ok' : obligatoria ? 'is-falta' : ''}"><div class="fi-doc-tipo">${ok ? icon('check-circle', 'i-sm') : obligatoria ? icon('alert', 'i-sm') : icon(T.soloVideo ? 'play' : 'file', 'i-sm')} <strong>${esc(T.nombre)}</strong>${ayudaDoc(tipo)}</div>
        <div class="fi-doc-lista">${ds.map((d) => `<span class="fi-doc${V.vigente(d) ? '' : ' is-anterior'}"><button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button> <span class="muted small">${datos1(d)}</span>${candado(d)}</span>`).join('')}${progreso(st, tipo)}${ds.length ? '' : `<span class="small ${obligatoria ? 'neg' : 'muted'}">${obligatoria ? `Falta subir ${esc(V.minuscula(T.nombre))}` : 'Opcional: todavía sin cargar'}</span>`}</div>
        ${subir(tipo) ? `<label class="btn btn-xs">${icon(T.soloVideo ? 'play' : 'upload', 'i-sm')} ${T.soloVideo ? 'Subir video' : 'Subir'}<input type="file" hidden accept="${esc(accept(tipo))}" data-change="subir" data-tipo="${tipo}"></label>` : '<span></span>'}</li>`;
    };
    const generados = docs.filter((d) => d.generado || (/^evidencia/.test(d.tipo) && interno));
    const sub = interno ? 'Las grabaciones de la auditoría telefónica, los contratos, las DDJJ y el QR quedan en el legajo: nadie los puede borrar ni sobrescribir (las versiones nuevas se suman).' : 'La obligatoria se pidió para enviarla a Auditoría. Una vez enviada, solo se suman los documentos que Auditoría habilite al observarla; el DNI de los familiares para la credencial lo suma el equipo.';
    return h.tarjeta({ titulo, ic: 'paperclip', sub, cuerpo: `${gruposDoc(f, { interno }).map((g) => `<h3 class="fi-doc-grupo is-${g.id}">${esc(g.titulo)}</h3><ul class="fi-docs">${g.tipos.map(fila).join('')}</ul>`).join('')}${generados.length ? `<p class="small mt"><strong>Generados por el sistema:</strong> ${generados.map((d) => `<button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button>${candado(d)}`).join(' · ')}</p>` : ''}` });
  }

  /* ---------- DNI: visor flip 3D y cruce con lo que cargó el broker ---------- */
  const CAMPOS_FRENTE = ['dni', 'apellido', 'nombre', 'nacimiento', 'sexo', 'nacionalidad', 'vencimiento'];
  /** El broker no recibe la lectura cruda del DNI: se rearma con lo leído que trae el cruce. */
  function lecturaDesdeCruce(c, lado) {
    if (!c || !c[lado] || !Array.isArray(c.items)) return null;
    const o = {};
    c.items.filter((x) => x.leido && (lado === 'frente' ? CAMPOS_FRENTE.includes(x.campo) : x.campo === 'cuil')).forEach((x) => { o[x.campo] = x.leido; });
    return Object.keys(o).length ? o : null;
  }
  /**
   * Un lado del DNI del titular: lo que está por adjuntarse (en espera, ya leído por la IA) o lo guardado.
   * `fc` es el formulario del broker ({ edit, previos }); null en las vistas de solo lectura.
   */
  function ladoDni(fc, f, tipo) {
    const previo = ((fc && fc.previos) || []).filter((p) => p.tipo === tipo).slice(-1)[0];
    if (previo) return { doc: previo, previo: true, lectura: previo.lectura || null };
    if (!f) return { doc: null, previo: false, lectura: null };
    const d = V.docsDe(f, tipo)[0] || (tipo === 'dni_frente' ? V.docsDe(f, 'dni')[0] : null);
    if (!d) return { doc: null, previo: false, lectura: null };
    const lado = tipo === 'dni_dorso' ? 'dorso' : 'frente';
    const lec = V.lecturasDe(f);
    return { doc: d, previo: false, lectura: d.lectura || (lado === 'frente' ? lec.dni_frente || lec.dni : lec.dni_dorso) || lecturaDesdeCruce(f.cruceDni, lado) };
  }
  /** Cruce en vivo: lo leído del DNI contra lo que está escrito ahora en el formulario. */
  function cruceVivo(fc, f) {
    const fr = ladoDni(fc, f, 'dni_frente');
    const ds = ladoDni(fc, f, 'dni_dorso');
    const base = Object.assign({}, f || {}, (fc && fc.edit) || {});
    const lec = (l, tipo) => {
      if (l.lectura) return l.lectura;
      // Demostración sin IA: lectura simulada con los datos de la Ficha
      if (l.previo && l.doc.simulada && svc().lecturaSimulada) return svc().lecturaSimulada(base, tipo);
      return null;
    };
    const frente = lec(fr, 'dni_frente');
    const dorso = lec(ds, 'dni_dorso');
    if (!frente && !dorso) return !fr.previo && !ds.previo && f ? f.cruceDni || null : null;
    return V.cruceDni(base, frente, dorso, h.hoy());
  }
  function caraDni(st, l, lado, c) {
    const d = l.doc;
    if (!d) return `<div class="fi-dni-vacio">${icon('id-card')}<strong>Falta el ${lado}</strong><span>Foto nítida, sin reflejos y con los cuatro bordes.</span></div>`;
    const url = l.previo ? d.url : (st.urls || {})[d.id];
    if (url && /^image\//.test(d.mime || '')) return `<img src="${esc(url)}" alt="DNI del titular · ${lado}" draggable="false">`;
    if (url || /pdf/.test(d.mime || '')) return `<div class="fi-dni-vacio">${icon('file')}<strong>${esc(d.nombre)}</strong><span>Es un PDF.</span><button class="btn btn-xs" type="button" data-action="${l.previo ? 'ver-previo' : 'ver-doc'}" data-id="${esc(d.id)}">${icon('eye', 'i-sm')} Abrir</button></div>`;
    // Ficha de ejemplo sin archivo: tarjeta con lo que se leyó del DNI
    const lec = l.lectura || {};
    const item = (k) => (((c && c.items) || []).find((x) => x.campo === k) || {}).leido;
    const v = (k) => esc(fechaVer(lec[k] || item(k) || '—'));
    if (lado === 'frente') {
      return `<div class="fi-dni-ej"><header><span>DNI · frente</span><small>Ejemplo sin foto</small></header><div class="fi-dni-ej-cuerpo"><span class="fi-dni-ej-foto">${icon('user')}</span><dl><dt>Apellido</dt><dd>${v('apellido')}</dd><dt>Nombre</dt><dd>${v('nombre')}</dd><dt>Nacimiento</dt><dd>${v('nacimiento')}</dd><dt>Vence</dt><dd>${v('vencimiento')}</dd></dl></div><footer class="mono">${v('dni')}</footer></div>`;
    }
    return `<div class="fi-dni-ej is-dorso"><header><span>DNI · dorso</span><small>Ejemplo sin foto</small></header><dl><dt>CUIL</dt><dd class="mono">${v('cuil')}</dd><dt>Domicilio</dt><dd>${v('domicilio')}</dd></dl><span class="fi-dni-ej-codigo" aria-hidden="true"></span></div>`;
  }
  /** Visor flip 3D. Con `subir`, cada lado se carga (o se cambia) desde acá y la IA lo lee al instante. */
  function visorDni(st, f, fc, { subir = false } = {}) {
    const fr = ladoDni(fc, f, 'dni_frente');
    const ds = ladoDni(fc, f, 'dni_dorso');
    const c = cruceVivo(fc, f);
    const clave = f ? f.id : 'nueva';
    const dorso = !!(st.dniDorso || {})[clave];
    const sube = st.subiendo && /^dni_/.test(st.subiendo.tipo) ? progreso(st, st.subiendo.tipo) : '';
    const cargar = (tipo, txt) => (subir ? `<label class="btn btn-xs">${icon('camera', 'i-sm')} ${txt}<input type="file" hidden accept="${esc(accept(tipo))}" data-change="previo-subir" data-tipo="${tipo}"></label>` : '');
    const estado = (l) => `${estadoLectura(l.doc)}${l.previo ? ' <span class="fi-chip is-azul">nuevo</span>' : ''}`;
    return `<div class="fi-dni">
      <div class="fi-dni-escena">
        <div class="fi-dni-carta${dorso ? ' is-dorso' : ''}" data-action="dni-girar" data-id="${esc(clave)}" title="Tocá para girar el DNI">
          <div class="fi-dni-cara is-frente">${caraDni(st, fr, 'frente', c)}</div>
          <div class="fi-dni-cara is-dorso">${caraDni(st, ds, 'dorso', c)}</div>
        </div>
      </div>
      <div class="fi-dni-controles">
        <button class="btn btn-xs" data-action="dni-girar" data-id="${esc(clave)}" aria-label="Girar el DNI para ver el ${dorso ? 'frente' : 'dorso'}">${icon('rotate', 'i-sm')} Girar</button>
        <div class="fi-dni-lado"><span>Frente</span>${estado(fr)}${cargar('dni_frente', fr.doc ? 'Cambiar' : 'Subir el frente')}</div>
        <div class="fi-dni-lado"><span>Dorso</span>${estado(ds)}${cargar('dni_dorso', ds.doc ? 'Cambiar' : 'Subir el dorso')}</div>
        ${sube}
      </div>
    </div>`;
  }
  function tablaCruce(c, { broker }) {
    if (!c || c.estado === 'sin_lectura') return `<p class="small muted mt-sm fi-linea">${icon('sparkles', 'i-sm')} Al subir el frente y el dorso, la IA lee el DNI y lo compara con lo que ${broker ? 'cargaste' : 'cargó el broker'}.</p>`;
    const ICONO = { ok: 'check-circle', difiere: 'alert', sin_dato: 'info', sin_cargar: 'info' };
    const NOTA = { ok: 'Coincide', difiere: 'No coincide', sin_dato: 'No se leyó', sin_cargar: 'Sin cargar' };
    return `${c.discrepancias ? `<div class="fi-alerta is-amarillo mt-sm">${icon('alert', 'i-sm')}<div><strong>${c.discrepancias === 1 ? 'Hay 1 diferencia' : `Hay ${c.discrepancias} diferencias`} entre el DNI y lo que ${broker ? 'cargaste' : 'cargó el broker'}.</strong> ${broker ? 'Corregí los datos o subí una foto más nítida antes de enviarla.' : 'Revisalo antes de aprobar la revisión administrativa.'}</div></div>` : `<div class="fi-alerta is-verde mt-sm">${icon('check-circle', 'i-sm')}<div>El DNI leído coincide con lo cargado.</div></div>`}
      <div class="fi-tabla-scroll"><table class="fi-cruce"><thead><tr><th>Dato</th><th>${broker ? 'Cargaste' : 'Cargó el broker'}</th><th>Leído del DNI</th><th>Resultado</th></tr></thead><tbody>${c.items.map((x) => `<tr class="is-${x.estado}"><td>${esc(x.etiqueta)}</td><td>${esc(fechaVer(x.declarado) || '—')}</td><td>${esc(fechaVer(x.leido) || '—')}</td><td>${icon(ICONO[x.estado] || 'info', 'i-sm')} ${esc(x.nota || NOTA[x.estado] || '')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  /* ====================================================================
     Broker: carga de la Ficha
     ==================================================================== */
  const vacia = () => ({
    unidad: 'care', modalidad: 'hibrido', planId: '',
    titular: { nombre: '', apellido: '', dni: '', cuit: '', nacimiento: '', edad: '', nacionalidad: 'Argentina', sexo: '', email: '', celular: '', domicilio: '', localidad: '', provincia: '', codigoPostal: '', pais: V.PAIS_DEFECTO },
    familiares: [], laboral: { cuitEmpleador: '', razonSocialEmpleador: '', aportePerCapita: '', rnas_tipo: '', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '', obraSocialActual: '' },
    ddjj: { completada: false, observaciones: '', personas: { titular: { respuestas: {} } } }, modalidadPago: ''
  });
  const CAMPOS_LABORAL = ['cuitEmpleador', 'razonSocialEmpleador', 'aportePerCapita', 'rnas_tipo', 'rnas_codigo', 'rnas_sigla', 'rnas_nombre', 'obraSocialActual'];
  /** Lo editable de una Ficha guardada (sin la DDJJ firmada ni la Clave Fiscal). La edad siempre sale de la fecha de nacimiento. */
  function copia(f) {
    const x = JSON.parse(JSON.stringify({ unidad: V.unidadDe(f).id, modalidad: f.modalidad, planId: f.planId, titular: f.titular || {}, familiares: f.familiares || [], laboral: f.laboral || {}, ddjj: f.ddjj || {}, modalidadPago: f.modalidadPago || '' }));
    delete x.ddjj.afiliado;
    x.ddjj.personas = x.ddjj.personas || {};
    const t = x.titular;
    ['nombre', 'apellido', 'dni', 'cuit', 'nacimiento', 'sexo', 'email', 'celular', 'domicilio', 'localidad', 'provincia', 'codigoPostal'].forEach((k) => { if (t[k] == null) t[k] = ''; });
    if (!t.pais) t.pais = V.PAIS_DEFECTO;
    t.edad = V.edadGuardada(t.nacimiento, h.hoy());
    x.familiares.forEach((p) => { p.nacimiento = p.nacimiento || ''; p.edad = V.edadGuardada(p.nacimiento, h.hoy()); });
    CAMPOS_LABORAL.forEach((k) => { if (x.laboral[k] == null) x.laboral[k] = ''; });
    // Ficha anterior con la obra social en texto libre: si coincide con el padrón, ya aparece elegida (así se guarda)
    if (!x.laboral.rnas_tipo && x.laboral.obraSocialActual) {
      const r = R.seleccion({ obraSocialActual: x.laboral.obraSocialActual });
      if (r.valor && r.valor.rnas_tipo) Object.assign(x.laboral, r.valor, { obraSocialActual: '' });
    }
    return x;
  }
  const idCampo = (ruta) => `fi-${ruta.replace(/\./g, '-')}`;
  const valor = (o, ruta) => ruta.split('.').reduce((a, k) => (a == null ? '' : a[k]), o);
  const opcionesDe = (o) => o.opciones.map((x) => (typeof x === 'string' ? { value: x, label: x } : x));
  const emailMal = (v) => !!String(v || '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim());
  /** Un campo del formulario. Con `o.ro` (sección bloqueada) se muestra el valor, sin control para tocar. */
  function campo(st, ruta, etiqueta, o = {}) {
    const v = valor(st.edit, ruta);
    const vacio = v == null || v === '';
    if (o.ro) {
      const op = o.opciones && !o.mostrar ? opcionesDe(o).find((x) => String(x.value) === String(v)) : null;
      const txt = o.mostrar ? o.mostrar(v) : op ? (op.value === '' ? '' : op.label) : vacio ? '' : String(v);
      return `<div class="field is-ro${o.ancho ? ' fi-ancho' : ''}"><span class="label">${esc(etiqueta)}</span><span class="fi-valor${txt ? '' : ' is-vacio'}">${txt ? esc(txt) : '—'}</span>${o.mal && o.ayuda ? `<span class="hint neg">${o.ayuda}</span>` : ''}</div>`;
    }
    const attrs = `id="${idCampo(ruta)}" data-change="campo" data-ruta="${ruta}"${o.attrs ? ` ${o.attrs}` : ''}`;
    const control = o.opciones
      ? `<select class="input" ${attrs}>${opcionesDe(o).map((x) => `<option value="${esc(x.value)}"${String(v) === String(x.value) ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`
      : `<input class="input" ${attrs} type="${o.tipo || 'text'}" value="${esc(vacio ? '' : v)}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${o.inputmode ? ` inputmode="${o.inputmode}"` : ''}${o.auto ? ` autocomplete="${o.auto}"` : ''}${o.lista ? ` list="${o.lista}"` : ''}${o.mal ? ' aria-invalid="true"' : ''}>`;
    return `<label class="field${o.ancho ? ' fi-ancho' : ''}"><span class="label">${esc(etiqueta)}</span>${control}${o.ayuda ? `<span class="hint${o.mal ? ' neg' : ''}">${o.ayuda}</span>` : ''}</label>`;
  }
  const edadTexto = (e) => (e === '' || e == null ? '' : `${e} ${Number(e) === 1 ? 'año' : 'años'}`);
  /** La edad no se tipea: sale de la fecha de nacimiento (solo lectura) y se actualiza mientras se escribe la fecha. */
  function campoEdad(nac, id, { hint = true } = {}) {
    const e = V.edadGuardada(nac, h.hoy());
    return `<div class="field is-ro fi-edad"><span class="label">Edad</span><output class="fi-valor${e === '' ? ' is-vacio' : ''}" id="${id}" aria-live="polite">${e === '' ? '—' : esc(edadTexto(e))}</output>${hint ? '<span class="hint">Se calcula sola con la fecha de nacimiento.</span>' : ''}</div>`;
  }
  const planesDe = (x) => datos.all('planes').filter((p) => p.activo !== false && p.modalidad === x.modalidad && (!p.unidad || V.idUnidad(p.unidad) === V.idUnidad(x.unidad)));
  function autoPlan(x) { const ps = planesDe(x); if (!ps.some((p) => p.id === x.planId)) x.planId = ps.length === 1 ? ps[0].id : ''; }

  /* ---------- Secciones: en carga, todo en solo lectura; cada una se corrige con su lápiz ---------- */
  const SECCIONES = { unidad: 'Unidad de negocio y plan', titular: 'Datos del titular', dni: 'DNI del titular · frente y dorso', laboral: 'Datos laborales', grupo: 'Grupo familiar', ddjj: 'Pre-auditoría de la DDJJ de salud', docs: 'Documentación' };
  /**
   * ¿Se puede corregir? En carga, todo. Una vez enviada, nada; si Auditoría la observó, solo lo que
   * tildó la administrativa (la unidad y el plan, nunca). El servidor aplica la misma regla.
   */
  function seccionEditable(f, s) {
    if (!f || f.estado === 'borrador') return true;
    return s === 'docs' ? V.brokerCorrigeDocs(f) : V.brokerPuedeCorregir(f, s);
  }
  /** En la Ficha nueva todo está abierto; en una guardada, solo la sección del lápiz. */
  const editable = (st, f, s) => !f || st.seccion === s;
  /** El formulario y lo que está en espera de adjuntarse (lo que ve el DNI y la documentación). */
  const formCtx = (st) => ({ edit: st.edit, previos: st.previos || [] });
  function seccion(st, f, s, { n, ic, sub = '', cuerpo, acciones = '' }) {
    const enEdicion = !!f && st.seccion === s;
    let cabecera = acciones;
    if (enEdicion) cabecera = `${acciones}<span class="fi-chip is-azul">${icon('edit', 'i-sm')} Editando</span>`;
    else if (f && seccionEditable(f, s)) cabecera = `${f.estado === 'observada' ? '<span class="fi-chip is-amarillo">Habilitado por Auditoría</span>' : ''}<button class="btn btn-xs fi-lapiz" data-action="seccion-editar" data-s="${s}"${st.seccion ? ' disabled title="Primero guardá o cancelá la sección que estás editando"' : ''} aria-label="Editar: ${esc(SECCIONES[s])}">${icon('edit', 'i-sm')} Editar</button>`;
    else if (f) cabecera = `<span class="fi-sec-fija">${icon('lock', 'i-sm')} ${f.estado === 'observada' ? 'No habilitado en esta observación' : 'No se cambia en esta etapa'}</span>`;
    const pie = enEdicion ? `<div class="fi-seccion-pie"><button class="btn btn-sm" data-action="seccion-cancelar"${st.guardando ? ' disabled' : ''}>${icon('x', 'i-sm')} Cancelar</button><button class="btn btn-sm btn-primary" data-action="seccion-guardar"${st.guardando || st.subiendo ? ' disabled' : ''}>${icon('check', 'i-sm')} ${st.guardando ? 'Guardando…' : 'Guardar cambios'}</button></div>` : '';
    return `<div class="fi-seccion ${enEdicion ? 'is-editando' : f ? 'is-lectura' : 'is-nueva'}" id="fi-sec-${s}">${h.tarjeta({ titulo: `${n}. ${SECCIONES[s]}`, ic, sub, acciones: cabecera, cuerpo: cuerpo + pie })}</div>`;
  }

  function seccionUnidad(st, f, n) {
    const e = st.edit;
    const ed = editable(st, f, 'unidad');
    const un = V.unidadDe(e);
    const m = V.modalidadDe(e);
    const planes = planesDe(e);
    const cot = V.cotizar(datos.db, e);
    const pl = V.plantillaContrato(e, datos.db);
    const plan = datos.all('planes').find((p) => p.id === e.planId);
    const eleccion = ed ? `
      <div class="fi-unidades" role="radiogroup" aria-label="Unidad de negocio">${Object.values(V.UNIDADES).map((u) => `<label class="fi-unidad${e.unidad === u.id ? ' is-on' : ''}"><input type="radio" name="fi-unidad" value="${u.id}" data-change="unidad"${e.unidad === u.id ? ' checked' : ''}><strong>${esc(u.nombre)}</strong><small>${u.modalidades.map((x) => esc(x === 'pmo' ? 'Contrato PMO' : V.MODALIDADES[x].corto)).join(' · ')}</small></label>`).join('')}</div>
      <div class="fi-modalidades${un.modalidades.length === 1 ? ' is-una' : ''}" role="radiogroup" aria-label="Plan de ${esc(un.nombre)}">${un.modalidades.map((id) => V.MODALIDADES[id]).map((x) => `<label class="fi-modalidad${e.modalidad === x.id ? ' is-on' : ''}"><input type="radio" name="fi-mod" value="${x.id}" data-change="modalidad"${e.modalidad === x.id ? ' checked' : ''}><strong>${esc(x.id === 'pmo' ? `Contrato PMO · ${un.nombre}` : x.corto)}</strong><span>${esc(x.descripcion)}</span><small>${esc(x.registro)} · ${[x.llamada ? 'Auditoría telefónica' : 'Sin llamada', x.contrato ? 'Contrato y DDJJ' : 'Sin contrato comercial', x.traspaso ? 'QR de ARCA' : 'Sin QR'].join(' · ')}</small>${V.MODALIDADES_PMO.includes(x.id) ? `<em class="fi-minimo-pmo">Aporte mínimo: ${V.pesos(V.aporteMinimoPmo(datos.db).monto)} por cápita</em>` : ''}</label>`).join('')}</div>
      <div class="grid grid-2 mt">${campo(st, 'planId', 'Plan', { opciones: [{ value: '', label: planes.length ? 'Elegí el plan' : 'No hay planes cargados para esta opción' }].concat(planes.map((p) => ({ value: p.id, label: p.nombre }))) })}</div>`
      : `<dl class="fi-eleccion"><div><dt>Unidad de negocio</dt><dd>${esc(un.nombre)}</dd></div><div><dt>Plan</dt><dd>${esc(m.id === 'pmo' ? `Contrato PMO · ${un.nombre}` : m.corto)}<span class="sub-line">${esc(m.registro)} · ${plan ? esc(plan.nombre) : '<span class="neg">sin plan elegido</span>'}</span></dd></div></dl>`;
    return seccion(st, f, 'unidad', { n, ic: 'shield', cuerpo: `${eleccion}
      <p class="fi-recorrido">${icon('arrow-right', 'i-sm')} <span><strong>Recorrido:</strong> 1. Revisión administrativa → 2. ${esc(V.nombreEnrutamiento(e))} → 3. Auditoría médica / Gerencia → 4. ${m.traspaso ? 'Clave Fiscal (la pide Administración), QR de ARCA y cierre' : 'Cierre (sin QR de ARCA)'}<br><strong>Contrato:</strong> ${pl ? esc(pl.titulo) : 'sin contrato comercial (solo aportes)'}</span></p>
      <div class="fi-cotizacion">${cot.detalle.map((d) => `<div><span>${esc(d.vinculo)} · ${esc(d.nombre || '—')}${d.edad != null && d.edad !== '' ? ` · ${d.edad} años` : ''}</span><strong>${plata(d.precio)}</strong></div>`).join('')}
        <div class="fi-cot-total"><span>Valor del plan (${cap(cot.capitas)})</span><strong>${plata(cot.precio)}</strong></div>
        ${m.aportes ? `<div><span>Aportes de ley (RENAS)</span><strong>− ${plata(cot.aportes)}</strong></div>` : ''}
        <div class="fi-cot-bolsillo"><span>Cuota de bolsillo</span><strong>${plata(cot.bolsillo)}</strong></div>
        ${cot.avisos.map((a) => `<p class="small muted fi-linea">${icon('info', 'i-sm')} ${esc(a)}</p>`).join('')}</div>
      ${bloquePago(st, f, !ed)}` });
  }
  /**
   * «Medio de pago de la cuota». Plan Único de Care Salud y PMO de Celius y MyC: sin cuota (todo con aportes).
   * Génesis Híbrido y Directo: el broker indica solo la modalidad que eligió el afiliado (obligatoria). Nunca
   * números de tarjeta, códigos de seguridad ni CBU: el afiliado adhiere su medio de pago con un enlace seguro
   * recién cuando la Ficha queda Aprobada.
   */
  function bloquePago(st, f, ro) {
    const e = st.edit;
    const titulo = `<h3 class="fi-subtitulo">${icon('wallet', 'i-sm')} Medio de pago de la cuota</h3>`;
    if (!V.pagaCuota(e)) return `<div class="fi-pago">${titulo}<p class="fi-pago-aviso">${icon('check-circle', 'i-sm')} <span>${esc(V.AVISO_SIN_CUOTA)}</span></p></div>`;
    const mp = V.modalidadPagoPorId(e.modalidadPago);
    const etiqueta = 'Modalidad de pago elegida por el afiliado';
    // Ficha anterior: tenía un medio de pago suelto, sin la modalidad detallada
    const anterior = !mp && f && f.medioPago ? `Ficha anterior: «${f.medioPago}», sin la modalidad detallada.` : '';
    const control = ro
      ? `<div class="field is-ro"><span class="label">${esc(etiqueta)}</span><span class="fi-valor${mp ? '' : ' is-vacio'}">${mp ? esc(mp.nombre) : '<span class="neg">Sin indicar: es obligatoria para enviarla</span>'}</span>${anterior ? `<span class="hint">${esc(anterior)}</span>` : ''}</div>`
      : campo(st, 'modalidadPago', etiqueta, { opciones: [{ value: '', label: 'Elegí la modalidad' }].concat(V.MODALIDADES_PAGO.map((x) => ({ value: x.id, label: x.nombre }))), attrs: 'required aria-required="true"', ayuda: mp ? '' : esc(['Obligatoria en los planes Génesis.', anterior].filter(Boolean).join(' ')) });
    return `<div class="fi-pago">${titulo}<div class="grid grid-2">${control}</div><p class="fi-pago-nota">${icon('lock', 'i-sm')} <span>${esc(V.NOTA_PAGO_SEGURO)}</span></p></div>`;
  }
  function seccionTitular(st, f, n) {
    const t = st.edit.titular;
    const ro = !editable(st, f, 'titular');
    const hoy = h.hoy();
    const cuitOk = !t.cuit || V.cuitValido(t.cuit);
    const cuitDni = t.cuit && t.dni && V.cuitValido(t.cuit) && V.dniDeCuit(t.cuit) !== V.dniNorm(t.dni);
    const pn = t.nacimiento ? V.problemaNacimiento(t.nacimiento, 'del titular', hoy) : '';
    const ar = V.esArgentina(t.pais);
    const cpMal = !!String(t.codigoPostal || '').trim() && !V.cpValido(t.codigoPostal, t.pais);
    const prov = ar
      ? campo(st, 'titular.provincia', 'Provincia', { ro, opciones: [{ value: '', label: 'Elegí la provincia' }].concat(V.PROVINCIAS) })
      : campo(st, 'titular.provincia', 'Provincia, estado o región', { ro, auto: 'address-level1' });
    return seccion(st, f, 'titular', { n, ic: 'user', cuerpo: `<div class="grid grid-2">
      ${campo(st, 'titular.nombre', 'Nombre', { ro, auto: 'given-name' })}${campo(st, 'titular.apellido', 'Apellido', { ro, auto: 'family-name' })}
      ${campo(st, 'titular.dni', 'DNI', { ro, inputmode: 'numeric' })}
      ${campo(st, 'titular.cuit', 'CUIL / CUIT personal', { ro, inputmode: 'numeric', placeholder: '20-12345678-3', mostrar: (v) => V.formatoCuit(v) || v || '', ayuda: !cuitOk ? 'El CUIL/CUIT no es válido.' : cuitDni ? 'El CUIL/CUIT no corresponde a este DNI.' : '', mal: !cuitOk || !!cuitDni })}
      ${campo(st, 'titular.nacimiento', 'Fecha de nacimiento', { ro, tipo: 'date', attrs: `max="${hoy}" data-input="nacimiento" data-edad="fi-edad-titular"`, mostrar: (v) => (v ? h.fecha(v) : ''), ayuda: pn ? esc(pn) : '', mal: !!pn })}
      ${campoEdad(t.nacimiento, 'fi-edad-titular', { hint: !ro })}
      ${campo(st, 'titular.nacionalidad', 'Nacionalidad', { ro, opciones: [{ value: '', label: 'Elegí' }].concat(V.NACIONALIDADES) })}
      ${campo(st, 'titular.sexo', 'Sexo (como figura en el DNI)', { ro, opciones: [{ value: '', label: '—' }, { value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'X' }] })}
      ${campo(st, 'titular.celular', 'Celular (WhatsApp del contrato y el QR)', { ro, inputmode: 'tel', auto: 'tel' })}${campo(st, 'titular.email', 'Email', { ro, tipo: 'email', auto: 'email', ayuda: emailMal(t.email) ? 'El email no es válido.' : '', mal: emailMal(t.email) })}</div>
      <h3 class="fi-subtitulo">${icon('map-pin', 'i-sm')} Domicilio</h3>
      <div class="grid grid-2">
      ${campo(st, 'titular.domicilio', 'Domicilio (calle, número, piso y depto.)', { ro, auto: 'address-line1', ancho: true })}
      ${campo(st, 'titular.localidad', 'Localidad', { ro, auto: 'address-level2' })}${prov}
      ${campo(st, 'titular.codigoPostal', 'Código Postal', { ro, auto: 'postal-code', placeholder: ar ? '1414 o C1414AAB' : '', ayuda: cpMal ? (ar ? 'Tiene que ser de 4 números (1414) o el CPA de 8 caracteres (C1414AAB).' : 'Revisá el código postal.') : '', mal: cpMal })}
      ${campo(st, 'titular.pais', 'País', { ro, lista: 'fi-paises', auto: 'country-name' })}</div>
      ${ro ? '' : `<datalist id="fi-paises">${V.PAISES.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>`}` });
  }
  function seccionDni(st, f, n) {
    const fc = formCtx(st);
    const ed = editable(st, f, 'dni');
    const leyendo = ['dni_frente', 'dni_dorso'].some((t) => { const l = ladoDni(fc, f, t); return !!l.doc && l.doc.estadoLectura === 'pendiente'; });
    return seccion(st, f, 'dni', { n, ic: 'id-card', sub: ed ? 'Subí el frente y el dorso: la IA lee el DNI al instante y avisa si algo no coincide con lo que cargaste. Tocá el DNI para girarlo.' : 'Tocá el DNI para girarlo.', cuerpo: `${visorDni(st, f, fc, { subir: ed })}${leyendo ? `<p class="small muted mt-sm"><span class="fi-girando" aria-hidden="true"></span> La IA está leyendo el DNI…</p>` : ''}${tablaCruce(cruceVivo(fc, f), { broker: true })}` });
  }
  /**
   * Aporte mínimo PMO (Plan Único de Care Salud y PMO de Celius y MyC): el broker ve la regla vigente,
   * que fija Comercial, y una alerta si el aporte per cápita no llega. Así la Ficha no se envía como PMO.
   */
  function avisoAporteMinimo(st, f) {
    const v = virtual(st, f);
    if (!V.esPmo(v)) return '';
    const min = V.aporteMinimoPmo(datos.db);
    const regla = `<p class="fi-regla-minimo">${icon('shield', 'i-sm')} <span><strong>Aporte mínimo ${esc(V.nombrePmo(v))}: ${V.pesos(min.monto)} por cápita.</strong> Lo fija Comercial: con un aporte menor, la Ficha no se puede enviar como PMO.</span></p>`;
    const problema = V.problemaAporteMinimo(datos.db, v);
    // Ficha enviada y observada sin el aporte habilitado (ni cambiado en esta observación): no hay nada que hacer acá
    if (!problema || (f && f.estado !== 'borrador' && !V.brokerPuedeCorregir(f, 'laboral') && !V.partesCambiadas(f).includes('laboral'))) return regla;
    const care = V.unidadDe(v).id === 'care';
    let salida = '';
    if (care && (!f || st.seccion === 'unidad')) salida = `<div class="fi-alerta-botones">${['hibrido', 'directo'].map((x) => `<button class="btn btn-sm" type="button" data-action="pasar-modalidad" data-m="${x}">${icon('arrow-right', 'i-sm')} Pasar a ${esc(V.MODALIDADES[x].corto)}</button>`).join('')}</div>`;
    else if (care && f && f.estado === 'borrador' && !st.seccion) salida = `<div class="fi-alerta-botones"><button class="btn btn-sm" type="button" data-action="seccion-editar" data-s="unidad">${icon('edit', 'i-sm')} Cambiar el plan</button></div>`;
    return `${regla}<div class="fi-alerta is-rojo fi-alerta-minimo" role="alert">${icon('alert', 'i-sm')}<div><strong>No alcanza el aporte mínimo exigido.</strong> ${esc(problema)}${salida}</div></div>`;
  }
  /** La obra social elegida, como se muestra: «[Código RNAS] · [Sigla] — [Nombre completo]». */
  function textoOs(os) {
    if (os.tipo === 'particular') return `<strong>${esc(os.texto)}</strong>`;
    if (os.tipo === 'fuera') return `<strong>${esc(os.sigla || os.nombre)}</strong>${os.sigla ? ` — ${esc(os.nombre)}` : ''} <span class="fi-chip is-amarillo">sin código RNAS</span>`;
    if (os.tipo === 'texto') return `${esc(os.texto)} <span class="fi-chip is-amarillo">texto de una Ficha anterior</span>`;
    return `<span class="mono">${esc(os.codigo)}</span>${os.sigla ? ` · <strong>${esc(os.sigla)}</strong>` : ''} — ${esc(os.nombre)}`;
  }
  /** Los resultados del buscador (hasta 8), con el mismo formato. */
  function opcionesOs(lista, activa, aportes) {
    return lista.map((e, i) => `<li role="option" id="fi-os-op-${i}" class="fi-os-op${i === activa ? ' is-activa' : ''}" aria-selected="${i === activa}" data-i="${i}">${e.tipo === 'rnas'
      ? `<span class="mono">${esc(e.codigo)}</span>${e.sigla ? ` · <strong>${esc(e.sigla)}</strong>` : ''} — ${esc(e.nombre)}`
      : `<strong>${esc(e.sigla)}</strong> — ${esc(e.nombre)} <span class="fi-chip is-amarillo">${aportes ? 'sin código RNAS: no traspasa aportes' : 'sin código RNAS'}</span>`}</li>`).join('');
  }
  /**
   * «Obra social actual»: buscador del padrón RNAS (por código, sigla o cualquier palabra del nombre, sin
   * distinguir mayúsculas ni tildes). Se guarda normalizada (rnas_codigo, rnas_sigla y rnas_nombre, del
   * catálogo). Obligatoria con traspaso de aportes; en el Génesis Directo, opcional y con «Sin obra social / Particular».
   */
  function campoObraSocial(st, f, { ro, requerida }) {
    const os = V.obraSocialDe(st.edit);
    const etiqueta = `Obra social actual (padrón RNAS)${requerida ? '' : ' · opcional'}`;
    const problema = os.tipo ? V.problemaObraSocial(virtual(st, f)) : '';
    if (ro) {
      return `<div class="field is-ro fi-ancho"><span class="label">${esc(etiqueta)}</span><span class="fi-valor${os.tipo ? '' : ' is-vacio'}">${os.tipo ? textoOs(os) : requerida ? '<span class="neg">Sin elegir: es obligatoria para enviarla</span>' : '—'}</span>${problema ? `<span class="hint neg">${esc(problema)}</span>` : ''}</div>`;
    }
    const buscando = !os.tipo || !!st.osBuscando;
    const ayuda = problema || (!buscando ? '' : st.osBuscando && os.tipo ? 'Elegí otra del padrón, o tocá Escape para dejar la que estaba.' : requerida ? 'Obligatoria: de esta obra social salen los aportes que se traspasan.' : 'Opcional en el Génesis Directo.');
    const buscador = `<div class="fi-os-combo"><input class="input" id="fi-os-q" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="fi-os-lista" aria-labelledby="fi-os-label" aria-describedby="fi-os-ayuda" autocomplete="off" spellcheck="false" placeholder="Código RNAS, sigla o nombre (ej.: 126205, OSECAC, comercio)" value="${esc(st.osQ || '')}"${requerida ? ' aria-required="true"' : ''}><ul class="fi-os-lista" id="fi-os-lista" role="listbox" aria-labelledby="fi-os-label" hidden></ul><span class="sr-only" id="fi-os-estado" aria-live="polite"></span></div>${requerida || os.tipo === 'particular' ? '' : `<div class="fi-os-rapida"><button class="btn btn-xs" type="button" data-action="os-particular">${icon('user', 'i-sm')} Sin obra social / Particular</button></div>`}`;
    const elegida = `<div class="fi-os-elegida${problema ? ' is-mal' : ''}"><span class="fi-os-texto">${textoOs(os)}</span><span class="fi-os-botones"><button class="btn btn-xs" type="button" id="fi-os-cambiar" data-action="os-cambiar">${icon('search', 'i-sm')} Cambiar</button>${requerida ? '' : `<button class="btn btn-xs btn-ghost" type="button" data-action="os-quitar">${icon('x', 'i-sm')} Quitar</button>`}</span></div>`;
    return `<div class="field fi-ancho fi-os"><span class="label" id="fi-os-label">${esc(etiqueta)}</span>${buscando ? buscador : elegida}<span class="hint${problema ? ' neg' : ''}" id="fi-os-ayuda">${esc(ayuda)}</span></div>`;
  }
  function seccionLaboral(st, f, n) {
    const l = st.edit.laboral;
    const ro = !editable(st, f, 'laboral');
    const m = V.modalidadDe(st.edit);
    const mal = !!(l.cuitEmpleador && !V.cuitValido(l.cuitEmpleador));
    const os = campoObraSocial(st, f, { ro, requerida: m.aportes });
    // Génesis Directo: sin traspaso de aportes, solo la obra social actual (opcional)
    if (!m.aportes) return seccion(st, f, 'laboral', { n, ic: 'briefcase', cuerpo: `<p class="small muted fi-linea">${icon('info', 'i-sm')} <span>En el ${esc(m.corto)} no hay traspaso de aportes: no se piden el empleador ni el aporte, y la obra social actual es opcional.</span></p><div class="grid grid-2">${os}</div>` });
    return seccion(st, f, 'laboral', { n, ic: 'briefcase', cuerpo: `${avisoAporteMinimo(st, f)}<div class="grid grid-2">${campo(st, 'laboral.cuitEmpleador', 'CUIT del empleador', { ro, inputmode: 'numeric', mostrar: (v) => V.formatoCuit(v) || v || '', ayuda: mal ? 'El CUIT no es válido.' : '', mal })}${campo(st, 'laboral.razonSocialEmpleador', 'Razón social del empleador', { ro })}${campo(st, 'laboral.aportePerCapita', 'Aporte per cápita ($)', { ro, tipo: 'number', mostrar: (v) => (v === '' || v == null ? '' : plata(v)), ayuda: ro ? '' : 'Por integrante. Auditoría lo cruza con la sábana de aportes.' })}${os}</div>` });
  }
  function seccionGrupo(st, f, n) {
    const fam = st.edit.familiares;
    const ed = editable(st, f, 'grupo');
    const hoy = h.hoy();
    const filas = ed
      ? fam.map((x, i) => {
        const pf = x.nacimiento ? V.problemaNacimiento(x.nacimiento, `del familiar ${i + 1}`, hoy) : '';
        return `<div class="fi-familiar">${campo(st, `familiares.${i}.vinculo`, 'Vínculo', { opciones: V.VINCULOS })}${campo(st, `familiares.${i}.nombre`, 'Nombre')}${campo(st, `familiares.${i}.apellido`, 'Apellido')}${campo(st, `familiares.${i}.dni`, 'DNI', { inputmode: 'numeric' })}${campo(st, `familiares.${i}.nacimiento`, 'Fecha de nacimiento', { tipo: 'date', attrs: `max="${hoy}" data-input="nacimiento" data-edad="fi-edad-fam-${i}"`, ayuda: pf ? esc(pf) : '', mal: !!pf })}${campoEdad(x.nacimiento, `fi-edad-fam-${i}`, { hint: false })}<button class="btn btn-xs btn-ghost fi-quitar" data-action="familiar-quitar" data-i="${i}" aria-label="Quitar a ${esc(nombre(x) || `familiar ${i + 1}`)}">${icon('x', 'i-sm')}</button></div>`;
      }).join('')
      : fam.length ? `<ul class="fi-familiares-ro">${fam.map((x) => { const e = V.edadGuardada(x.nacimiento, hoy); return `<li><span class="fi-chip is-gris">${esc(x.vinculo || 'Familiar')}</span><strong>${esc(nombre(x) || 'Sin nombre')}</strong><span class="muted small">DNI ${esc(x.dni || '—')} · ${x.nacimiento ? `nació el ${esc(h.fecha(x.nacimiento))}` : '<span class="neg">sin fecha de nacimiento</span>'}${e === '' ? '' : ` · ${esc(edadTexto(e))}`}</span></li>`; }).join('')}</ul>` : '<p class="small muted">Sin familiares: solo el titular.</p>';
    return seccion(st, f, 'grupo', { n, ic: 'users', acciones: ed ? `<button class="btn btn-xs" data-action="familiar-agregar">${icon('plus', 'i-sm')} Familiar</button>` : '', cuerpo: `
      <p class="fi-nota-grupo">${icon('info', 'i-sm')} Completar solo datos de familiares. El titular siempre suma 1 automáticamente.</p>
      ${filas}
      <p class="fi-capitas"><strong>${cap(1 + fam.length)}</strong> · titular (1)${fam.length ? ` + ${fam.length} ${fam.length === 1 ? 'familiar' : 'familiares'}` : ''}</p>
      ${fam.length ? `<p class="small muted fi-linea">${icon('paperclip', 'i-sm')} Con familiares a cargo, las partidas (nacimiento, matrimonio o convivencia) son obligatorias para enviarla: acreditan el vínculo. El DNI de los familiares es opcional: si no lo subís ahora, el equipo lo pide después del QR, para la credencial.</p>` : ''}` });
  }
  /** Pre-auditoría de salud: un formulario Sí/No por integrante, que se arma solo con el grupo cargado. */
  function seccionDdjj(st, f, n) {
    const e = st.edit;
    const ed = editable(st, f, 'ddjj');
    const personas = V.personasDe(e);
    if (!personas.some((p) => p.clave === st.ddjjPersona)) st.ddjjPersona = 'titular';
    const total = V.PREGUNTAS_DDJJ.length;
    const resp = (p) => ((e.ddjj.personas || {})[p.clave] || {}).respuestas || {};
    const cuenta = (p) => { const r = resp(p); return { hechas: V.PREGUNTAS_DDJJ.filter((q) => r[q.id] && typeof r[q.id].si === 'boolean').length, si: V.PREGUNTAS_DDJJ.filter((q) => r[q.id] && r[q.id].si).length }; };
    const p = personas.find((x) => x.clave === st.ddjjPersona);
    const r = resp(p);
    const est = V.estadoDdjj(e, { d: e.ddjj });
    const preguntas = ed
      ? `<ol class="fi-preguntas">${V.PREGUNTAS_DDJJ.map((q) => { const x = r[q.id]; const nm = `dj-${p.clave}-${q.id}`; return `<li class="fi-preg${x && x.si ? ' is-si' : ''}"><span class="fi-preg-txt">${esc(q.texto)}</span>
          <span class="fi-sino" role="radiogroup" aria-label="${esc(q.corto)}"><label><input type="radio" name="${nm}" value="si" data-change="ddjj-resp" data-persona="${esc(p.clave)}" data-q="${q.id}"${x && x.si === true ? ' checked' : ''}><span>Sí</span></label><label><input type="radio" name="${nm}" value="no" data-change="ddjj-resp" data-persona="${esc(p.clave)}" data-q="${q.id}"${x && x.si === false ? ' checked' : ''}><span>No</span></label></span>
          ${x && x.si ? `<input class="input fi-preg-det" id="${nm}-det" data-change="ddjj-det" data-persona="${esc(p.clave)}" data-q="${q.id}" placeholder="Detalle: diagnóstico, desde cuándo, tratamiento" value="${esc(x.detalle || '')}">` : ''}</li>`; }).join('')}</ol>`
      : `<ol class="fi-preguntas is-ro">${V.PREGUNTAS_DDJJ.map((q) => { const x = r[q.id]; const marca = x && typeof x.si === 'boolean' ? (x.si ? '<span class="fi-chip is-amarillo">Sí</span>' : '<span class="fi-chip is-gris">No</span>') : '<span class="fi-chip is-rojo">Sin responder</span>'; return `<li class="fi-preg${x && x.si ? ' is-si' : ''}"><span class="fi-preg-txt">${esc(q.texto)}${x && x.si && x.detalle ? `<span class="sub-line">${esc(x.detalle)}</span>` : ''}</span>${marca}</li>`; }).join('')}</ol>`;
    const cierre = ed
      ? `<label class="field mt"><span class="label">Otras declaraciones / Observaciones</span><textarea class="input" id="fi-ddjj-obs" rows="2" data-change="ddjj-obs" placeholder="Opcional en la pre-auditoría. El afiliado lo completa al firmar.">${esc(e.ddjj.observaciones || '')}</textarea></label>
      <label class="check mt-sm"><input type="checkbox" data-change="ddjj-completa"${e.ddjj.completada ? ' checked' : ''}><span>El titular revisó la pre-auditoría de salud de todo el grupo.</span></label>`
      : `<dl class="kv mt"><dt>Otras declaraciones / Observaciones</dt><dd>${e.ddjj.observaciones ? esc(e.ddjj.observaciones) : '<span class="muted">—</span>'}</dd><dt>Revisión del titular</dt><dd>${e.ddjj.completada ? `${icon('check-circle', 'i-sm')} Revisó la pre-auditoría de todo el grupo.` : '<span class="neg">Falta confirmar que el titular la revisó.</span>'}</dd></dl>`;
    return seccion(st, f, 'ddjj', { n, ic: 'heart', sub: 'Un formulario por integrante. El afiliado lo revisa y lo firma con el contrato.', cuerpo: `
      <div class="fi-ddjj-tabs" role="tablist" aria-label="Integrantes">${personas.map((x) => { const c = cuenta(x); return `<button class="fi-ddjj-tab${x.clave === p.clave ? ' is-on' : ''}" role="tab" aria-selected="${x.clave === p.clave}" data-action="ddjj-persona" data-persona="${esc(x.clave)}"><span>${esc(x.vinculo)}</span><strong>${esc(nombre(x) || 'Sin nombre')}</strong><small class="${c.hechas === total ? 'is-ok' : ''}">${c.hechas}/${total}${c.si ? ` · ${c.si} «Sí»` : ''}</small></button>`; }).join('')}</div>
      <div class="fi-ddjj-panel" role="tabpanel">
        <div class="fi-ddjj-cabecera"><span>${esc(p.vinculo)} · <strong>${esc(nombre(p) || 'Sin nombre')}</strong>${p.dni ? ` · DNI ${esc(p.dni)}` : ''}</span>${ed && cuenta(p).hechas < total ? `<button class="btn btn-xs btn-ghost" data-action="ddjj-todo-no" data-persona="${esc(p.clave)}">Responder «No» en las que faltan</button>` : ''}</div>
        ${preguntas}
      </div>
      ${cierre}
      ${est.completa ? '' : `<p class="small muted mt-sm fi-linea">${icon('info', 'i-sm')} ${esc(est.faltan[0])}</p>`}
      <p class="small muted">Las preexistencias no son motivo de rechazo (Ley 26.682). Ocultarlas, sí.</p>` });
  }
  /** Archivos en espera que ya no corresponden a la Ficha (cambió el plan o ya no hay familiares): el servidor los rechazaría. */
  const sobrantes = (st, f) => (st.previos || []).filter((p) => !V.subeBroker(Object.assign({}, f || {}, st.edit), p.tipo));
  const avisoSobrantes = (ps) => ps.map((p) => `Quitá «${p.nombre}» (${(V.TIPOS_DOC[p.tipo] || {}).nombre || p.tipo}): ya no corresponde a esta Ficha.`);
  /** La Ficha tal como quedaría al guardar (con lo que está en espera y sin lo que se quita): para validar en vivo. */
  function virtual(st, f) {
    const quitar = st.quitar || [];
    const previos = st.previos || [];
    const reemplazados = previos.filter((p) => UNICO_DOC.includes(p.tipo)).map((p) => p.tipo);
    const docs = ((f && f.documentos) || []).filter((d) => !quitar.includes(d.id) && !(reemplazados.includes(d.tipo) && V.vigente(d)))
      .concat(previos.map((p) => ({ id: p.id, tipo: p.tipo, nombre: p.nombre, mime: p.mime, tamano: p.tamano, sha256: p.sha256, enEspera: true })));
    return Object.assign({}, f || { estado: 'borrador' }, st.edit, { documentos: docs });
  }
  /** Documentación de la carga: obligatoria y opcional / diferida. Lo que se sube queda en espera hasta guardar. */
  function seccionDocs(st, f, n, nDni) {
    const ed = editable(st, f, 'docs');
    const fc = formCtx(st);
    const v = virtual(st, f);
    const quitar = st.quitar || [];
    const docs = f ? (f.documentos || []).filter((d) => !d.eliminado && !d.interno && V.vigente(d)) : [];
    const previos = (fc.previos || []).filter((p) => !TITULAR_DNI.includes(p.tipo));
    const req = V.requeridos(v);
    const dc = V.documentacion(v);
    const extra = [...new Set(docs.map((d) => d.tipo).concat(previos.map((p) => p.tipo)))].filter((t) => V.TIPOS_DOC[t] && !V.TIPOS_DOC[t].generado && !TITULAR_DNI.includes(t) && !dc.obligatoria.includes(t) && !dc.opcional.includes(t));
    const sobra = sobrantes(st, f);
    const puedeSubir = (t) => ed && (f ? V.brokerPuedeSubir(Object.assign({}, f, st.edit), t) : V.subeBroker(st.edit, t));
    const filaDni = () => {
      const fr = ladoDni(fc, f, 'dni_frente');
      const ds = ladoDni(fc, f, 'dni_dorso');
      const ok = !!(fr.doc && ds.doc);
      return `<li class="${ok ? 'is-ok' : 'is-falta'}"><div class="fi-doc-tipo">${icon(ok ? 'check-circle' : 'alert', 'i-sm')} <strong>DNI del titular (frente y dorso)</strong><span class="fi-doc-ayuda">Se sube en la sección ${nDni}, donde la IA lo lee.</span></div><div class="fi-doc-lista"><span class="small${ok ? '' : ' neg'}">${fr.doc ? 'Frente: cargado' : 'Falta subir el frente del DNI'} · ${ds.doc ? 'Dorso: cargado' : 'Falta subir el dorso del DNI'}</span></div><button class="btn btn-xs btn-ghost" data-action="ir-dni">${icon('id-card', 'i-sm')} Ir al DNI</button></li>`;
    };
    const fila = (tipo) => {
      const T = V.TIPOS_DOC[tipo];
      const ds = docs.filter((d) => d.tipo === tipo);
      const ps = previos.filter((p) => p.tipo === tipo);
      const reemplaza = UNICO_DOC.includes(tipo) && ps.length > 0;
      const ok = ps.length > 0 || ds.some((d) => !quitar.includes(d.id));
      const obligatoria = req.includes(tipo);
      const filaDoc = (d) => {
        const sale = quitar.includes(d.id) || reemplaza;
        const puedeQuitar = ed && f && f.estado === 'borrador' && !d.generado && !V.esPermanente(d);
        const notas = [tam(d), d.diferido ? 'agregado después del envío' : '', sale ? (reemplaza ? 'se reemplaza al guardar' : 'se quita al guardar') : ''].filter(Boolean).map(esc).join(' · ');
        return `<span class="fi-doc${sale ? ' is-sale' : ''}"><button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button> <span class="muted small">${notas}</span>${candado(d)}${puedeQuitar && !reemplaza ? ` <button class="btn btn-xs btn-ghost" data-action="doc-quitar" data-id="${esc(d.id)}" aria-pressed="${quitar.includes(d.id)}" aria-label="${quitar.includes(d.id) ? 'No quitar' : 'Quitar'} ${esc(d.nombre)}" title="${quitar.includes(d.id) ? 'Deshacer' : 'Quitar'}">${icon(quitar.includes(d.id) ? 'refresh' : 'x', 'i-sm')}</button>` : ''}</span>`;
      };
      const filaPrevio = (p) => `<span class="fi-doc is-nuevo"><button class="link" data-action="ver-previo" data-id="${esc(p.id)}">${esc(p.nombre)}</button> ${sobra.includes(p) ? '<span class="fi-chip is-rojo">ya no corresponde: quitalo</span>' : '<span class="fi-chip is-azul">nuevo</span>'} <span class="muted small">${esc(tam(p))}</span> <button class="btn btn-xs btn-ghost" data-action="previo-quitar" data-id="${esc(p.id)}" aria-label="Quitar ${esc(p.nombre)}" title="Quitar">${icon('x', 'i-sm')}</button></span>`;
      return `<li class="${ok ? 'is-ok' : obligatoria ? 'is-falta' : ''}"><div class="fi-doc-tipo">${ok ? icon('check-circle', 'i-sm') : obligatoria ? icon('alert', 'i-sm') : icon(T.soloVideo ? 'play' : 'file', 'i-sm')} <strong>${esc(T.nombre)}</strong>${ayudaDoc(tipo)}</div>
        <div class="fi-doc-lista">${ds.map(filaDoc).join('')}${ps.map(filaPrevio).join('')}${progreso(st, tipo)}${ds.length || ps.length ? '' : `<span class="small ${obligatoria ? 'neg' : 'muted'}">${obligatoria ? `Falta subir ${esc(V.minuscula(T.nombre))}` : 'Opcional: todavía sin cargar'}</span>`}</div>
        ${puedeSubir(tipo) ? `<label class="btn btn-xs">${icon(T.soloVideo ? 'play' : 'upload', 'i-sm')} ${T.soloVideo ? 'Subir video' : 'Subir'}<input type="file" hidden accept="${esc(accept(tipo))}" data-change="previo-subir" data-tipo="${tipo}"></label>` : '<span></span>'}</li>`;
    };
    const grupo = (id, titulo, tipos, primero = '') => `<h3 class="fi-doc-grupo is-${id}">${esc(titulo)}</h3><ul class="fi-docs">${primero}${tipos.map(fila).join('')}</ul>`;
    return seccion(st, f, 'docs', { n, ic: 'paperclip', sub: 'La obligatoria se pide para enviarla a Auditoría. La opcional / diferida no frena el envío.', cuerpo: `${grupo('obligatoria', V.GRUPOS_DOC.obligatoria, dc.obligatoria.filter((t) => !TITULAR_DNI.includes(t)), filaDni())}${grupo('opcional', V.GRUPOS_DOC.opcional, dc.opcional.concat(extra))}
      <p class="small muted mt-sm fi-linea">${icon('play', 'i-sm')} Videollamada de respaldo: solo video (MP4, MOV, WEBM…), hasta 600 MB. No se aceptan audios de llamadas: las auditorías telefónicas las hacen nuestras auditoras.</p>${!f ? `<p class="small muted fi-linea">${icon('info', 'i-sm')} Lo que subas queda en espera y se adjunta cuando guardás el borrador o la enviás.</p>` : ''}` });
  }
  function formulario(st, f) {
    const m = V.modalidadDe(st.edit);
    let n = 0;
    const sec = () => ++n;
    const nU = sec();
    const nT = sec();
    const nD = sec();
    const nL = sec();
    const nG = sec();
    const nJ = sec();
    const nDoc = sec();
    const problemas = avisoSobrantes(sobrantes(st, f)).concat(V.validarEnvio(datos.db, virtual(st, f), h.hoy()));
    const borrador = !!f && f.estado === 'borrador';
    const obs = !!f && f.estado === 'observada';
    const ocupado = !!(st.seccion || st.guardando || st.subiendo);
    return `<div class="fi-form">
      ${st.bloqueo ? `<div class="fi-alerta is-rojo">${icon('lock', 'i-sm')}<div>${esc(st.bloqueo)}</div></div>` : ''}
      ${borrador ? `<div class="fi-alerta is-azul">${icon('eye', 'i-sm')}<div><strong>Revisá la Ficha antes de enviarla.</strong> Está en solo lectura para que nada se cambie sin querer: para corregir una sección, tocá «Editar» en su cabecera.</div></div>` : ''}
      ${seccionUnidad(st, f, nU)}
      ${seccionTitular(st, f, nT)}
      ${seccionDni(st, f, nD)}
      ${seccionLaboral(st, f, nL)}
      ${seccionGrupo(st, f, nG)}
      ${seccionDdjj(st, f, nJ)}
      ${seccionDocs(st, f, nDoc, nD)}
      ${m.traspaso ? `<div class="note">${icon('lock', 'i-sm')}<div><strong>La Clave Fiscal de ARCA no se pide ahora.</strong> Administración te la pide al final, cuando la Ficha ya tiene la aprobación del Médico Auditor: te llega el aviso al tablero y al chat.</div></div>` : ''}
      <div class="fi-barra">
        ${problemas.length ? `<details class="fi-problemas"><summary>${problemas.length} ${problemas.length === 1 ? 'cosa falta' : 'cosas faltan'} para enviar</summary><ul>${problemas.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>` : `<span class="fi-listo">${icon('check-circle', 'i-sm')} Lista para enviar</span>`}
        ${st.seccion ? '<span class="small muted">Guardá o cancelá la sección que estás editando.</span>' : ''}
        ${f ? '' : `<button class="btn" data-action="crear"${ocupado ? ' disabled' : ''}>${icon('check', 'i-sm')} ${st.guardando ? 'Guardando…' : 'Guardar borrador'}</button>`}
        <button class="btn btn-primary" data-action="enviar"${problemas.length || ocupado ? ' disabled' : ''}>${icon('send', 'i-sm')} ${obs ? 'Reenviar a Auditoría' : 'Enviar a Auditoría'}</button>
      </div>
    </div>`;
  }

  /* ---------- Broker: Ficha enviada (solo lectura) y Tablero de Estados ---------- */
  function tarjetaDatos(f, { interno = false } = {}) {
    const cot = V.cotizar(datos.db, f);
    const m = V.modalidadDe(f);
    const pl = V.plantillaContrato(f, datos.db);
    const t = f.titular || {};
    const lab = f.laboral || {};
    const os = V.obraSocialDe(f);
    const fam = f.familiares || [];
    const hoy = h.hoy();
    // La edad sale de la fecha de nacimiento (las Fichas viejas sin fecha muestran la que se guardó)
    const edadP = (p) => { const e = V.edadGuardada(p.nacimiento, hoy); return e === '' && p.edad !== '' && p.edad != null ? Number(p.edad) : e; };
    return h.tarjeta({ titulo: 'Datos de la Ficha', ic: 'user', cuerpo: `<dl class="kv">
      <dt>Unidad y plan</dt><dd>${esc(V.planCorto(f))} · ${esc(m.registro)}${cot.plan && cot.plan !== V.planCorto(f) ? `<span class="sub-line">${esc(cot.plan)}</span>` : ''}</dd>
      <dt>Contrato</dt><dd>${pl ? esc(pl.titulo) : 'Sin contrato comercial (Plan Único)'}</dd>
      <dt>Titular</dt><dd>${esc(nombre(t))}<span class="sub-line">DNI ${esc(t.dni || '—')} · CUIL/CUIT ${esc(V.formatoCuit(t.cuit) || '—')}</span><span class="sub-line">${[t.nacimiento ? `Nació el ${h.fecha(t.nacimiento)}` : '', edadTexto(edadP(t)), t.nacionalidad].filter(Boolean).map(esc).join(' · ')}</span></dd>
      <dt>Domicilio</dt><dd>${esc(V.domicilioTexto(t) || '—')}</dd>
      <dt>Contacto</dt><dd>${esc([t.celular, t.email].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Grupo familiar</dt><dd>${cap(1 + fam.length)}${fam.map((x) => `<span class="sub-line">${esc(x.vinculo)}: ${esc(nombre(x))} · DNI ${esc(x.dni || '—')}${x.nacimiento ? ` · nació el ${esc(h.fecha(x.nacimiento))}` : ''}${edadP(x) === '' ? '' : ` · ${esc(edadTexto(edadP(x)))}`}</span>`).join('')}</dd>
      ${m.aportes ? `<dt>Laborales</dt><dd>Empleador ${esc(V.formatoCuit(lab.cuitEmpleador) || '—')}${lab.razonSocialEmpleador ? ` · ${esc(lab.razonSocialEmpleador)}` : ''}<span class="sub-line">Aporte per cápita ${plata(lab.aportePerCapita)}</span></dd>` : ''}
      <dt>Obra social actual</dt><dd>${os.tipo ? esc(os.texto) : m.aportes ? '<span class="neg">Sin elegir</span>' : 'Sin indicar (opcional en el Génesis Directo)'}</dd>
      <dt>Medio de pago</dt><dd>${V.pagaCuota(f) ? `${esc((V.modalidadPagoDe(f) || {}).nombre || V.textoModalidadPago(f) || 'Sin indicar')}<span class="sub-line">${esc(V.adhesionPago(f).texto)}</span>` : esc(V.AVISO_SIN_CUOTA)}</dd>
      <dt>Cotización</dt><dd>${plata(cot.precio)}${m.aportes ? ` − aportes ${plata(cot.aportes)}` : ''} = <strong>${plata(cot.bolsillo)}</strong> de bolsillo</dd>
      ${V.usaArca(f) ? `<dt>Clave Fiscal (ARCA)</dt><dd>${arcaTexto(f, interno)}</dd>` : ''}</dl>` });
  }
  /** Dónde está la Clave Fiscal: se pide en «4. Cierre y emisión de QR», después de la aprobación del Médico Auditor (o el override). */
  function arcaTexto(f, interno = !esBroker()) {
    const a = f.arca || {};
    const est = V.estadoArca(f);
    const qrEn = a.qrEnviadoEn || (a.qr || {}).enviadoEn;
    const cargada = a.cargadaEn || a.guardadaEn;
    if (est === 'finalizada') return `QR de ARCA enviado${qrEn ? ` el ${fechaHora(qrEn)}` : ''}. ${a.autogestion ? 'Autogestión del afiliado: sin aviso de cambio de clave.' : `Clave Fiscal destruida${a.purgadaEn ? ` el ${fechaHora(a.purgadaEn)}` : ''} y aviso al afiliado de que ya puede cambiarla.`}`;
    if (est === 'cargada') return a.autogestion ? `Autogestión realizada por el afiliado${cargada ? ` (informada el ${fechaHora(cargada)})` : ''}: sin Clave Fiscal y sin aviso de cambio de clave.` : `Clave Fiscal recibida${cargada ? ` el ${fechaHora(cargada)}` : ''} y guardada cifrada (AES-256). Se destruye al enviar el QR de ARCA.`;
    if (est === 'solicitada') return `${interno ? 'Pedida al broker' : 'Administración te la pidió'}${a.solicitadaEn ? ` el ${fechaHora(a.solicitadaEn)}` : ''}: ${interno ? 'falta que la cargue o que informe la autogestión.' : 'cargala o informá la autogestión del afiliado.'}`;
    return 'Todavía no se pide: Administración la solicita en «4. Cierre y emisión de QR», después de la aprobación del Médico Auditor.';
  }
  const CLAVE_AYUDA = 'Se guarda cifrada con AES-256. Solo Administración la puede ver y queda registrado quién y para qué.';
  /** «4. Cierre y emisión de QR»: Administración pidió la Clave Fiscal. Recién ahora el broker la carga (cifrada) o informa la autogestión. */
  function bloqueClave(st, f) {
    if (st.claveDe !== f.id) Object.assign(st, { claveDe: f.id, claveArca: '', arcaAuto: false, verClave: false, enviandoClave: false });
    const a = f.arca || {};
    const err = st.claveArca ? V.validarClaveArca(st.claveArca) : '';
    const listo = st.arcaAuto || (!!st.claveArca && !err);
    return `<section class="pcard fi-clave-bloque" id="fi-clave"><header class="pcard-head"><div><h2 class="pcard-title">${icon('lock')} Clave Fiscal de ARCA</h2><p class="pcard-sub">Administración la pidió${a.solicitadaEn ? ` el ${fechaHora(a.solicitadaEn)}` : ''} para el traspaso de aportes y el QR de ARCA.</p></div></header><div class="pcard-body">
      ${a.comentario ? `<p class="fi-mensaje-admin">${icon('message', 'i-sm')} <span><strong>Administración:</strong> ${esc(a.comentario)}</span></p>` : ''}
      <label class="check fi-autogestion"><input type="checkbox" id="fi-arca-auto" data-change="arca-auto"${st.arcaAuto ? ' checked' : ''}><span><strong>Autogestión realizada por el afiliado</strong><br><span class="small muted">El afiliado hace la gestión en ARCA con su propia clave: no se pide la Clave Fiscal y no se le manda el aviso de cambio de clave.</span></span></label>
      ${st.arcaAuto ? '' : `<label class="field mt-sm"><span class="label">Clave Fiscal ARCA del titular</span><span class="fi-clave"><input class="input" id="fi-clave-arca" type="${st.verClave ? 'text' : 'password'}" autocomplete="off" spellcheck="false" data-input="clave-arca" value="${esc(st.claveArca || '')}"${err ? ' aria-invalid="true"' : ''} aria-describedby="fi-clave-hint"><button class="btn btn-sm btn-ghost" type="button" data-action="clave-ver" aria-label="${st.verClave ? 'Ocultar' : 'Mostrar'} la clave">${icon('eye', 'i-sm')}</button></span><span class="hint${err ? ' neg' : ''}" id="fi-clave-hint">${esc(err || CLAVE_AYUDA)}</span></label>`}
      <p class="small muted fi-linea">${icon('shield', 'i-sm')} Cuando se envía el QR de ARCA al afiliado, la clave se destruye${st.arcaAuto ? '' : ' y se le avisa que ya puede cambiarla'}.</p>
      <div class="fi-acciones"><button class="btn btn-primary" id="fi-clave-enviar" data-action="clave-enviar"${listo && !st.enviandoClave ? '' : ' disabled'}>${icon('send', 'i-sm')} ${st.enviandoClave ? 'Enviando…' : 'Enviar a Administración'}</button></div>
    </div></section>`;
  }
  function vistaBroker(st, f) {
    const tr = (f.transiciones || []).slice().reverse();
    const pideClave = f.estado === 'clave_fiscal' && V.estadoArca(f) === 'solicitada';
    return `${volver('Tablero de Estados')}
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.planCorto(f))} · ${chipEtapa(f)}${f.enviadaEn ? ` · enviada el ${fechaHora(f.enviadaEn)}` : ''}` })}
      <p class="fi-solo-lectura">${icon('lock', 'i-sm')} Solo lectura: una vez enviada, la Ficha no se edita.${pideClave ? ' Administración te pidió la Clave Fiscal: completala abajo.' : ''}</p>
      ${stepper(f)}
      ${lineaFalta(f, true)}
      ${cajaMotivo(f, { broker: true })}
      ${pideClave ? bloqueClave(st, f) : ''}
      ${f.comision ? `<div class="note mb">${icon('coins', 'i-sm')}<div>Comisión: <strong>${plata(f.comision.monto)}</strong> · ${esc({ a_liquidar: 'en la cola de liquidación', liquidada: 'liquidada', pagada: 'pagada' }[f.comision.estado] || f.comision.estado)}</div></div>` : ''}
      <div class="fi-columnas">
        <div class="grid">${tarjetaDatos(f)}${h.tarjeta({ titulo: 'DNI del titular', ic: 'id-card', sub: 'Tocá el DNI para girarlo.', cuerpo: `${visorDni(st, f, null)}${tablaCruce(cruceVivo(null, f), { broker: true })}` })}</div>
        <div class="grid">${h.tarjeta({ titulo: 'Novedades', ic: 'bell', sub: 'También te llegan al chat con el equipo Comercial.', cuerpo: tr.length ? `<ol class="fi-registro">${tr.map((x) => `<li><span class="fi-registro-cuando">${fechaHora(x.en)}</span>${chipEstado(x.a, true)}</li>`).join('')}</ol>` : '<p class="muted small">—</p>' })}
          ${documentos(st, f, { subir: (t) => V.brokerPuedeSubir(f, t) })}</div>
      </div>`;
  }
  /** Filtros del tablero del broker: todas y una por etapa, cada una con su nombre claro y qué pasa ahí. */
  const FILTROS = [{ id: '', nombre: 'Todas', sub: 'Todas tus Fichas, en cualquier etapa' }]
    .concat(V.ETAPAS.map((x) => ({ id: x.id, nombre: x.nombre, sub: x.sub, color: x.color, es: (f) => V.etapaDe(f).id === x.id })));
  /** Buscador por DNI, CUIT o N.º (con o sin puntos y guiones, también el DNI de los familiares) o por nombre. */
  function buscaFicha(q, f, ...extra) {
    const t = String(q || '').trim();
    if (!t) return true;
    const d = t.replace(/\D/g, '');
    if (d.length >= 3 && /^[\d\s.\-/]+$/.test(t)) return [(f.titular || {}).dni, (f.titular || {}).cuit, f.numero].concat(extra, (f.familiares || []).map((x) => x.dni)).some((x) => String(x || '').replace(/\D/g, '').includes(d));
    return h.coincide(t, f.numero, nombre(f.titular), (f.titular || {}).dni, (f.titular || {}).cuit, ...extra);
  }
  function tarjetaBroker(f, nueva) {
    const mb = V.motivoParaBroker(f);
    const color = estadoDe(f.estado).color;
    const pideClave = f.estado === 'clave_fiscal' && V.estadoArca(f) === 'solicitada';
    return `<a class="pcard fi-tarjeta is-${V.etapaDe(f).color}${nueva ? ' is-nueva' : ''}" href="#fichas-${esc(f.id)}"><header><div><strong>${esc(nombre(f.titular) || 'Sin titular')}</strong><span class="sub-line">${esc(f.numero)} · DNI ${esc((f.titular || {}).dni || '—')}</span></div>${chipEtapa(f, { corto: true })}</header>
      <p class="muted small">${esc(V.planCorto(f))} · ${cap(V.personasDe(f).length)} · actualizada ${fechaHora(f.estadoDesde || f.creadoEn)}</p>
      ${mb ? `<p class="fi-tarjeta-motivo is-${color}">${icon('alert', 'i-sm')} <span><strong>${esc(mb.motivo)}</strong><br>${esc(mb.detalle)}</span></p>` : ''}
      ${f.estado === 'observada' ? `<p class="fi-tarjeta-accion">${icon('edit', 'i-sm')} <span>${V.permisosObservacion(f).length ? `<strong>Podés corregir:</strong> ${esc(V.textoPermisos(f, V.permisosObservacion(f)))}.` : '<strong>Sin cambios habilitados:</strong> consultá por el chat y reenviala cuando te lo indiquen.'}</span></p>` : ''}
      ${pideClave ? `<p class="fi-tarjeta-accion">${icon('lock', 'i-sm')} <span><strong>Administración pidió la Clave Fiscal de ARCA.</strong><br>Entrá para cargarla o informar la autogestión del afiliado.</span></p>` : ''}
      ${stepper(f, { compacto: true })}</a>`;
  }
  function tablero(st) {
    const todas = datos.all('fichas').slice().sort((a, b) => String(b.estadoDesde || b.creadoEn).localeCompare(String(a.estadoDesde || a.creadoEn)));
    const filtro = FILTROS.find((x) => x.id === (st.fb || '')) || FILTROS[0];
    const l = todas.filter((f) => (!filtro.es || filtro.es(f)) && buscaFicha(st.q, f));
    const nueva = st.ultimoAviso && Date.now() - st.ultimoAviso.en < 10000 ? st.ultimoAviso.fichaId : null;
    const esperan = todas.filter((f) => f.estado === 'observada' || (f.estado === 'clave_fiscal' && V.estadoArca(f) === 'solicitada'));
    return `${h.pagina({ titulo: 'Tablero de Estados', sub: 'Tus Fichas en tiempo real. Cada cambio de estado también te llega al chat con el equipo Comercial. Una vez enviada, la Ficha no se edita: si Auditoría la observa, corregís solo lo que te habilite.', acciones: `<a class="btn btn-primary" href="#fichas-nueva">${icon('plus', 'i-sm')} Nueva Ficha</a>` })}
      ${h.avisoDemo()}
      ${esperan.length ? `<div class="fi-pendientes">${icon('bell', 'i-sm')}<span><strong>${esperan.length === 1 ? '1 Ficha espera algo de vos' : `${esperan.length} Fichas esperan algo de vos`}:</strong> ${esperan.slice(0, 4).map((f) => `<a class="link" href="#fichas-${esc(f.id)}">${esc(f.numero)} · ${f.estado === 'observada' ? 'observada' : 'Clave Fiscal'}</a>`).join(' · ')}${esperan.length > 4 ? ' …' : ''}</span></div>` : ''}
      <div class="fi-contadores" role="group" aria-label="Filtrar por etapa">${FILTROS.map((x) => `<button class="fi-contador${x.color ? ` is-${x.color}` : ''}${filtro.id === x.id ? ' is-on' : ''}" data-action="filtro" data-f="${x.id}" aria-pressed="${filtro.id === x.id}"><strong>${h.num(x.es ? todas.filter(x.es).length : todas.length)}</strong><span>${esc(x.nombre)}</span><small>${esc(x.sub)}</small></button>`).join('')}</div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar por DNI, CUIT, nombre o N.º de Ficha…')}<span class="fi-vivo" title="Se actualiza sola con cada aviso del bot">En vivo</span></div>
      ${l.length ? `<div class="fi-tarjetas">${l.map((f) => tarjetaBroker(f, f.id === nueva)).join('')}</div>` : ui.empty(todas.length ? 'No hay Fichas con ese filtro.' : 'Todavía no cargaste Fichas.', 'file')}`;
  }

  /* ====================================================================
     Interno: bandeja, demoradas y catálogo de motivos
     ==================================================================== */
  /** Grupos de la bandeja: las abiertas y una por etapa (con el borrador, que todavía está cargando el broker). */
  const GRUPOS = Object.assign({ abiertas: { nombre: 'Todas las abiertas (enviadas y sin cerrar)', es: (f) => !estadoDe(f.estado).final && f.estado !== 'borrador' }, todas: { nombre: 'Todas las Fichas (cualquier etapa)', es: () => true } },
    ...V.ETAPAS.map((x) => ({ [x.id]: { nombre: x.nombre, etapa: x, es: (f) => V.etapaDe(f).id === x.id } })));
  /**
   * Lo que muestra cada fila de la bandeja, nunca en blanco: si a la Ficha le falta un dato, se toma de lo que
   * leyó la IA (DNI o CODEM) o del CUIT; si tampoco está, la celda lo dice («Sin nombre cargado», «DNI sin cargar»).
   */
  const tituloPropio = (s) => String(s || '').toLowerCase().replace(/(^|[\s'-])(\S)/g, (m, a, b) => a + b.toUpperCase());
  function filaFicha(f) {
    const t = f.titular || {};
    const L = V.lecturasDe(f); // solo lo leído en documentos vigentes (no en los reemplazados ni en los borrados)
    const frente = L.dni_frente || L.dni || {}; // «dni»: frente y dorso en un solo archivo
    const dorso = L.dni_dorso || L.dni || {};
    const codem = L.codem || {};
    const cuit = t.cuit || dorso.cuil || codem.cuil || '';
    const plan = datos.all('planes').find((p) => p.id === f.planId);
    const mod = V.MODALIDADES[f.modalidad];
    return {
      titular: nombre(t) || tituloPropio([frente.nombre, frente.apellido].filter(Boolean).join(' ') || codem.nombre),
      dni: V.dniNorm(t.dni) || (V.cuitValido(cuit) ? V.dniDeCuit(cuit) : '') || V.dniNorm(frente.dni),
      cuit: cuit ? V.formatoCuit(cuit) : '',
      unidad: V.unidadDe(f).nombre,
      plan: mod ? mod.corto : (plan && plan.nombre) || 'Plan sin definir',
      broker: (f.broker && (f.broker.nombre || f.broker.usuario)) || 'Sin broker asignado'
    };
  }
  const sinDato = (txt) => `<span class="muted">${esc(txt)}</span>`;
  const celdaTitular = (x) => `${x.titular ? `<span class="strong">${esc(x.titular)}</span>` : sinDato('Sin nombre cargado')}<span class="sub-line fi-nw">${x.dni ? `DNI ${esc(x.dni)}` : 'DNI sin cargar'}</span><span class="sub-line fi-nw">${x.cuit ? `CUIT ${esc(x.cuit)}` : 'CUIT sin cargar'}</span>`;
  /**
   * Ajuste rápido del aporte mínimo PMO (Plan Único de Care Salud, PMO de Celius y de MyC): lo ve el equipo
   * en la bandeja; lo cambian solo Comercial y ventas y Dirección, y queda quién y cuándo.
   */
  function ajusteAporteMinimo() {
    const a = V.aporteMinimoPmo(datos.db);
    const puede = V.ajustaAporteMinimo({ rol: datos.rol });
    const ultimo = a.actualizadoEn ? `Último cambio: ${esc((a.actualizadoPor || {}).nombre || '—')} · ${fechaHora(a.actualizadoEn)}` : 'Valor por defecto: todavía nadie lo cambió';
    return `<div class="fi-ajuste" role="group" aria-label="Aporte mínimo PMO">
      <div class="fi-ajuste-dato">${icon('shield', 'i-sm')}<div><span class="fi-ajuste-titulo">Aporte mínimo PMO</span><strong>${V.pesos(a.monto)} <small>por cápita</small></strong></div></div>
      <div class="fi-ajuste-txt"><span>Plan Único (Care Salud) · PMO de Celius · PMO de MyC</span><span class="sub-line">${ultimo}</span></div>
      ${puede ? `<button class="btn btn-sm" data-action="aporte-minimo">${icon('edit', 'i-sm')} Cambiar</button>` : '<span class="small muted">Lo cambian Comercial y ventas o Dirección</span>'}
    </div>`;
  }
  function bandeja(st) {
    const g = GRUPOS[st.grupo] ? st.grupo : esMedico() && !audita() ? 'medica' : 'abiertas';
    const todas = datos.all('fichas');
    const yo = (datos.usuario || {}).id;
    const filas = new Map(todas.map((f) => [f, filaFicha(f)]));
    const l = todas.filter((f) => GRUPOS[g].es(f) && (!st.unidad || V.unidadDe(f).id === st.unidad) && (!st.turno || f.turno === st.turno) && (!st.mias || (f.asignadaA && f.asignadaA.id === yo)) && (!st.broker || brokerClave(f) === st.broker) && (!st.soloDemoradas || (slaDe(f) || {}).vencida) && buscaFicha(st.q, f, f.broker && f.broker.nombre, filas.get(f).titular, filas.get(f).dni, filas.get(f).cuit))
      .sort((a, b) => String(a.estadoDesde || a.enviadaEn || a.creadoEn).localeCompare(String(b.estadoDesde || b.enviadaEn || b.creadoEn)));
    const n = (k) => todas.filter(GRUPOS[k].es).length;
    const dem = todas.filter((f) => (slaDe(f) || {}).vencida).length;
    const est = (e) => todas.filter((f) => f.estado === e).length;
    const e4 = todas.filter((f) => f.estado === 'traspaso');
    const plural = (k, uno, varios) => `${k} ${k === 1 ? uno : varios}`;
    // Debajo de cada etapa, en qué paso están sus Fichas
    const extra = {
      borrador: 'Todavía no se enviaron a Auditoría',
      revision: `${plural(est('enviada'), 'sin tomar', 'sin tomar')} · ${plural(est('en_auditoria') + est('auditoria_medica'), 'en revisión', 'en revisión')}`,
      telefonica: `${plural(est('auditoria_telefonica'), 'espera la llamada', 'esperan la llamada')} · ${plural(est('firma_afiliado'), 'espera la firma', 'esperan la firma')}`,
      medica: `${plural(est('firma_auditora'), 'espera el sello', 'esperan el sello')} · ${plural(est('firma_medico'), 'espera al Médico Auditor', 'esperan al Médico Auditor')}`,
      cierre: `${e4.filter((f) => V.estadoArca(f) === 'no_solicitada').length} sin pedir la clave · ${est('clave_fiscal')} con el broker · ${e4.filter((f) => V.estadoArca(f) === 'cargada').length} para el QR · ${est('por_aprobar')} al OK final`,
      observada: 'Esperan que el broker corrija',
      rechazada: 'CUIT y DNI en la lista negra',
      aprobada: 'En el padrón, con credencial y comisión',
      desistida: 'No siguen el trámite'
    };
    const tarjetaEtapa = (x) => `<button class="fi-etapa is-${x.color}${g === x.id ? ' is-on' : ''}" data-action="etapa" data-g="${x.id}" aria-pressed="${g === x.id}"><span class="fi-etapa-cab"><span class="fi-etapa-nombre">${esc(x.nombre)}</span><strong class="fi-etapa-n">${h.num(n(x.id))}</strong></span><span class="fi-etapa-sub">${esc(x.sub)}</span><span class="fi-etapa-extra">${esc(extra[x.id] || '')}</span></button>`;
    return `<div class="fi-etapas" role="group" aria-label="Etapas de las Fichas: tocá una para ver sus Fichas">
        ${V.ETAPAS.map(tarjetaEtapa).join('')}
        <button class="fi-etapa is-rojo fi-etapa-dem${st.soloDemoradas ? ' is-on' : ''}" data-action="etapa-demoradas" aria-pressed="${!!st.soloDemoradas}"><span class="fi-etapa-cab"><span class="fi-etapa-nombre">Demoradas (fuera de plazo)</span><strong class="fi-etapa-n">${h.num(dem)}</strong></span><span class="fi-etapa-sub">Pasaron el plazo (SLA) de su etapa</span><span class="fi-etapa-extra">${st.soloDemoradas ? 'Mostrando solo las demoradas' : 'Tocá para ver solo las demoradas'}</span></button>
      </div>
      ${ajusteAporteMinimo()}
      <div class="toolbar">${st.broker ? `<span class="fi-filtro">${icon('briefcase', 'i-sm')} <span>Broker: <strong>${esc(st.brokerNombre || '')}</strong></span><button class="btn btn-icon btn-sm btn-ghost" data-action="quitar-broker" aria-label="Quitar el filtro de broker" title="Quitar el filtro de broker">${icon('x', 'i-sm')}</button></span>` : ''}${h.buscador(st.q || '', 'Buscar N.º, titular, DNI, CUIT o broker…')}
        <select class="select sm" data-change="grupo" aria-label="Etapa">${Object.entries(GRUPOS).map(([k, x]) => `<option value="${k}"${g === k ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select>
        <select class="select sm" data-change="unidad-f" aria-label="Unidad de negocio"><option value="">Las 3 unidades</option>${Object.values(V.UNIDADES).map((u) => `<option value="${u.id}"${st.unidad === u.id ? ' selected' : ''}>${esc(u.nombre)}</option>`).join('')}</select>
        <select class="select sm" data-change="turno" aria-label="Turno"><option value="">Los dos turnos</option>${Object.entries(V.TURNOS).map(([k, t]) => `<option value="${k}"${st.turno === k ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="mias"${st.mias ? ' checked' : ''}><span>Asignadas a mí</span></label>
        <label class="check"><input type="checkbox" data-change="solo-demoradas"${st.soloDemoradas ? ' checked' : ''}><span>Solo demoradas</span></label></div>
      <div class="fi-bandeja">${ui.table({
        cols: [
          { label: 'Ficha', primary: true, cell: (f) => `${punto(f.preDictamen && f.preDictamen.semaforo)} <a class="link fi-nw" href="#fichas-${esc(f.id)}">${esc(f.numero || 'Ficha sin número')}</a><span class="sub-line">${cap(V.personasDe(f).length)}</span>` },
          { label: 'Titular', cell: (f) => celdaTitular(filas.get(f)) },
          { label: 'Unidad y plan', cell: (f) => `<span class="fi-nw">${esc(filas.get(f).unidad)}</span><span class="sub-line fi-nw">${esc(filas.get(f).plan)}</span>` },
          { label: 'Broker', cell: (f) => esc(filas.get(f).broker) },
          { label: 'Estado', cls: 'fi-col-estado', cell: (f) => `${chipEtapa(f)}${falta(f, false) ? `<span class="sub-line fi-falta-linea">${esc(falta(f, false))}</span>` : `<span class="sub-line">${esc(V.etapaDe(f).sub)}</span>`}${f.estado === 'firma_medico' && esAdminPrincipal() ? ` ${ui.badge('Override disponible', 'outline')}` : ''}` },
          { label: 'Pre-dictamen IA', cls: 'fi-col-ia', cell: (f) => (f.preDictamen ? `<span class="small">${esc(f.preDictamen.resumen)}</span>` : '—') },
          { label: 'SLA', cell: (f) => slaBarra(f) },
          { label: 'Turno', cell: (f) => `${esc(f.turno ? V.TURNOS[f.turno].split(' ')[0] : '—')}<span class="sub-line">${esc((f.asignadaA || {}).nombre || 'Sin asignar')}</span>` }
        ],
        rows: l,
        empty: `No hay Fichas en «${esc(GRUPOS[g].nombre)}»${st.broker ? ` de ${esc(st.brokerNombre || 'ese broker')}` : ''}${st.q || st.unidad || st.turno || st.mias || st.soloDemoradas ? ' con estos filtros' : ''}.`,
        emptyIcon: 'inbox'
      })}</div>`;
  }
  /**
   * Comercial y Dirección: seguimiento de cada broker. Cuántas Fichas tiene en cada etapa y cuál fue su última
   * novedad. Solo lectura: «Ver sus Fichas» abre la bandeja con las Fichas de ese broker.
   */
  function brokers() {
    const porBroker = new Map();
    datos.all('fichas').forEach((f) => {
      const k = brokerClave(f);
      if (!porBroker.has(k)) porBroker.set(k, { id: k, nombre: filaFicha(f).broker, fichas: [] });
      porBroker.get(k).fichas.push(f);
    });
    const lista = Array.from(porBroker.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const en = (x, ids) => x.fichas.filter((f) => ids.includes(V.etapaDe(f).id)).length;
    const cuando = (f) => f.estadoDesde || f.enviadaEn || f.creadoEn || '';
    const ultima = (x) => x.fichas.slice().sort((a, b) => String(cuando(b)).localeCompare(String(cuando(a))))[0];
    const n = (k, tono) => (k ? `<strong class="fi-bk-n${tono ? ` is-${tono}` : ''}">${h.num(k)}</strong>` : '<span class="muted">0</span>');
    const obs = lista.reduce((t, x) => t + en(x, ['observada']), 0);
    return `<p class="fi-bk-intro">${icon('briefcase', 'i-sm')} <span>${h.num(lista.length)} ${lista.length === 1 ? 'broker' : 'brokers'} con Fichas cargadas${obs ? ` · ${h.num(obs)} ${obs === 1 ? 'Ficha observada espera' : 'Fichas observadas esperan'} que el broker corrija` : ''}. Para hablar con un broker, usá su chat en la burbuja (hay un chat por broker).</span></p>
      <div class="fi-bandeja">${ui.table({
        cols: [
          { label: 'Broker', primary: true, cell: (x) => `<span class="strong">${esc(x.nombre)}</span><span class="sub-line">${h.num(x.fichas.length)} ${x.fichas.length === 1 ? 'Ficha' : 'Fichas'} en total</span>` },
          { label: 'Borrador', cell: (x) => n(en(x, ['borrador'])) },
          { label: 'En auditoría (etapas 1 a 4)', cell: (x) => n(en(x, ['revision', 'telefonica', 'medica', 'cierre']), 'azul') },
          { label: 'Observadas', cell: (x) => n(en(x, ['observada']), 'amarillo') },
          { label: 'Aprobadas', cell: (x) => n(en(x, ['aprobada']), 'verde') },
          { label: 'Rechazadas', cell: (x) => n(en(x, ['rechazada']), 'rojo') },
          { label: 'Última novedad', cell: (x) => { const f = ultima(x); return f ? `<a class="link fi-nw" href="#fichas-${esc(f.id)}">${esc(f.numero || 'Ficha sin número')}</a> ${chipEtapa(f, { corto: true })}<span class="sub-line">${esc(fechaHora(cuando(f)))}</span>` : '—'; } },
          { label: 'Fichas', cell: (x) => `<button class="btn btn-sm" data-action="ver-broker" data-id="${esc(x.id)}" data-nombre="${esc(x.nombre)}">${icon('list', 'i-sm')} Ver sus Fichas</button>` }
        ],
        rows: lista,
        empty: 'Todavía ningún broker cargó Fichas.',
        emptyIcon: 'briefcase'
      })}</div>`;
  }
  function demoradas() {
    const todas = datos.all('fichas').map((f) => ({ f, s: slaDe(f) })).filter((x) => x.s && (x.s.vencida || x.s.porVencer)).sort((a, b) => (b.s.transcurridas - b.s.horas) - (a.s.transcurridas - a.s.horas));
    const plazos = Object.assign({}, V.SLA_HORAS, (((datos.config ? datos.config() : {}) || {}).ventas || {}).sla || {});
    return `<div class="fi-columnas">
      <div>${ui.table({
        cols: [
          { label: 'Ficha', primary: true, cell: (x) => { const r = filaFicha(x.f); return `<a class="link" href="#fichas-${esc(x.f.id)}">${esc(x.f.numero || 'Ficha sin número')} · ${r.titular ? esc(r.titular) : 'Sin nombre cargado'}</a><span class="sub-line">${r.dni ? `DNI ${esc(r.dni)}` : 'DNI sin cargar'} · ${esc(r.unidad)} · ${esc(r.plan)} · broker ${esc(r.broker)}</span>`; } },
          { label: 'Etapa', cell: (x) => `${chipEtapa(x.f)}<span class="sub-line">${esc(falta(x.f, false) || estadoDe(x.f.estado).nombre)} · desde ${fechaHora(x.f.estadoDesde)}</span>` },
          { label: 'Responsable', cell: (x) => esc(x.s.responsable) },
          { label: 'SLA', cell: (x) => slaBarra(x.f) }
        ],
        rows: todas,
        empty: 'No hay Fichas demoradas ni por vencer.',
        emptyIcon: 'clock'
      })}</div>
      <div>${h.tarjeta({ titulo: 'Plazos por estado', ic: 'clock', sub: 'Pasado el plazo, la Ficha se marca como demorada y se avisa al equipo. Dirección los cambia en la configuración.', cuerpo: `<dl class="kv">${Object.entries(plazos).map(([k, hs]) => `<dt>${esc(V.etapaDe({ estado: k }).nombre)}<span class="sub-line">${esc(estadoDe(k).nombre)}</span></dt><dd>${hs} h</dd>`).join('')}</dl>` })}</div></div>`;
  }
  const motivosDe = (st, tipo, todos = false) => ((st.motivos && st.motivos.motivos) || V.motivos(datos.db, null, { todos: true })).filter((m) => (!tipo || m.tipo === tipo) && (todos || m.activo !== false)).sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0));
  function catalogoMotivos(st) {
    const admin = esAdminPrincipal();
    const columna = (tipo) => {
      const l = motivosDe(st, tipo, true);
      return h.tarjeta({ titulo: tipo === 'observada' ? 'Observada (amarillo)' : 'Rechazada (rojo)', ic: tipo === 'observada' ? 'alert' : 'lock', sub: tipo === 'observada' ? 'El broker sube lo que falta y la reenvía.' : 'Cierre definitivo y lista negra del CUIT y los DNI del grupo.', acciones: admin ? `<button class="btn btn-xs" data-action="motivo-agregar" data-tipo="${tipo}">${icon('plus', 'i-sm')} Motivo</button>` : '', cuerpo: `<ol class="fi-motivos">${l.map((m, i) => `<li class="${m.activo === false ? 'is-inactivo' : ''}"><span class="fi-motivo-texto">${esc(m.texto)}${m.codigo ? ` ${ui.badge('lo usa el sistema', 'outline')}` : ''}${m.activo === false ? ` ${ui.badge('inactivo', 'outline')}` : ''}</span>${admin ? `<span class="fi-motivo-acc"><label class="switch" title="Activo"><input type="checkbox" data-change="motivo-activo" data-id="${esc(m.id)}"${m.activo !== false ? ' checked' : ''}><span class="track"></span></label><button class="btn btn-xs btn-ghost" data-action="motivo-mover" data-id="${esc(m.id)}" data-d="-1"${i ? '' : ' disabled'} aria-label="Subir" title="Subir">${icon('chevron-up', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="motivo-mover" data-id="${esc(m.id)}" data-d="1"${i < l.length - 1 ? '' : ' disabled'} aria-label="Bajar" title="Bajar">${icon('chevron-down', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="motivo-editar" data-id="${esc(m.id)}" aria-label="Editar">${icon('edit', 'i-sm')}</button></span>` : ''}</li>`).join('')}</ol>` });
    };
    return `<div class="note mb">${icon('info', 'i-sm')}<div>El motivo principal sale siempre de este desplegable: no hay texto libre. Auditoría puede sumar un comentario opcional; si lo deja vacío, el broker ve el motivo y «${esc(V.AVISO_SIN_COMENTARIO)}». ${admin ? 'Como Administrador Principal, sos quien edita esta lista (los motivos no se borran: se desactivan).' : '<strong>Solo el Administrador Principal edita esta lista.</strong>'}</div></div>
      <div class="grid grid-2">${columna('observada')}${columna('rechazada')}</div>
      <div class="mt">${h.tarjeta({ titulo: 'Motivos del override gerencial', ic: 'shield', sub: 'Lista fija. El override lo hace solo el Administrador Principal, en lugar del Médico Auditor.', cuerpo: `<ul class="fi-base">${V.MOTIVOS_OVERRIDE.map((m) => `<li><strong>${esc(m.texto)}</strong>${m.id === 'caso_simple' ? '<span class="sub-line">No se acepta si la DDJJ declara preexistencias.</span>' : ''}</li>`).join('')}</ul>` })}</div>`;
  }

  /* ====================================================================
     Interno: la Ficha
     ==================================================================== */
  const ckDe = (st, f) => ((st.ck && st.ck.id === f.id) ? st.ck : (st.ck = { id: f.id }));
  const nombreQuien = (x) => (!x ? '' : typeof x === 'string' ? x : x.nombre || x.usuario || '');
  const yoNombre = () => (datos.usuario || {}).nombre || 'vos';
  function acciones(st, f) {
    const e = f.estado;
    const b = [];
    let titulo = estadoDe(e).nombre;
    let cuerpo = '';
    const m = V.modalidadDe(f);
    const enLegajo = (txt) => `<p class="small muted mt-sm fi-linea">${icon('user-check', 'i-sm')} Queda en el legajo: ${txt}</p>`;
    if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) {
      titulo = '1. Revisión administrativa';
      const ck = ckDe(st, f);
      const items = V.checklistIngreso(f);
      const todo = items.every(([k]) => ck[k]);
      cuerpo = `<p class="small">Control de documentación y aportes. Al aprobar pasa a <strong>${esc(estadoDe(V.siguiente(f)).nombre)}</strong> (${esc(m.corto)}: ${esc(V.nombreEnrutamiento(f))}).</p>
        ${audita() ? `<div class="fi-checklist">${items.map(([k, t]) => `<label class="check"><input type="checkbox" data-change="check" data-k="${k}"${ck[k] ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>${enLegajo(`«Documentación aprobada por: ${esc(yoNombre())}», con fecha, hora y el hash de la Ficha.`)}` : ''}`;
      if (audita()) {
        if (e === 'enviada') b.push(boton('tomar', 'Tomarla', 'user-check'));
        b.push(boton('ingreso-aprobar', 'Aprobar revisión administrativa', 'check', 'btn-primary', todo ? '' : ' disabled title="Tildá todo el control"'));
      }
    } else if (e === 'auditoria_telefonica') {
      titulo = '2. Auditoría telefónica / Contratos · Llamada de auditoría';
      const g = (f.documentos || []).filter((d) => d.tipo === 'grabacion_auditoria' && !d.eliminado);
      const videos = V.docsDe(f, 'consentimiento');
      // Lo que se va tildando queda en el estado de la pantalla: subir la grabación no lo borra
      if (!st.tel || st.tel.id !== f.id) st.tel = { id: f.id, ck: {}, origen: 'interna', medio: 'telefono', dur: '', grab: '', video: '', notas: '' };
      const tl = st.tel;
      if (!videos.length) tl.origen = 'interna';
      if (!g.some((d) => d.id === tl.grab)) tl.grab = g.length ? g[g.length - 1].id : '';
      if (!videos.some((d) => d.id === tl.video)) tl.video = videos.length ? videos[videos.length - 1].id : '';
      const delBroker = tl.origen === 'broker';
      const opc = (v, txt, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(txt)}</option>`;
      const quienBroker = (f.broker || {}).nombre || 'el broker';
      cuerpo = `<p class="small">${m.contrato ? 'Si es conforme, sigue el contrato y la DDJJ.' : 'El Plan Único no lleva contrato comercial: si es conforme, pasa a Auditoría Médica.'}</p>
        ${videos.length ? `<div class="fi-origen" role="radiogroup" aria-label="Cómo se valida">
          <label class="check"><input type="radio" name="tel-origen" value="interna" data-change="tel-origen"${delBroker ? '' : ' checked'}><span><strong>Llamada de la auditora</strong><br><span class="small muted">La hace una auditora interna y sube la grabación.</span></span></label>
          <label class="check"><input type="radio" name="tel-origen" value="broker" data-change="tel-origen"${delBroker ? ' checked' : ''}><span><strong>Videollamada aportada por el broker</strong><br><span class="small muted">${videos.length === 1 ? '1 video' : `${videos.length} videos`} de ${esc(quienBroker)}: la auditora lo mira y lo valida con el mismo guion.</span></span></label></div>` : ''}
        <p class="small">Guion obligatorio:</p>
        <div class="fi-checklist">${V.GUION_TELEFONICA.map(([k, t]) => `<label class="check"><input type="checkbox" id="tel-${k}" data-change="tel" data-k="${k}"${tl.ck[k] ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
        <div class="grid grid-2 mt">
          ${delBroker ? `<label class="field"><span class="label">Videollamada del broker</span><select class="input" id="tel-video" data-change="tel" data-k="video">${videos.map((d) => opc(d.id, `${d.nombre}${d.subidoPor ? ` · ${d.subidoPor}` : ''}`, tl.video)).join('')}</select></label>` : `<label class="field"><span class="label">Medio</span><select class="input" id="tel-medio" data-change="tel" data-k="medio">${opc('telefono', 'Teléfono', tl.medio)}${opc('videollamada', 'Videollamada', tl.medio)}</select></label>`}
          <label class="field"><span class="label">Duración (minutos)</span><input class="input" id="tel-dur" type="number" min="1" data-input="tel-dur" data-change="tel" data-k="dur" value="${esc(tl.dur)}"></label>
          ${delBroker ? '' : `<label class="field"><span class="label">Grabación</span><select class="input" id="tel-grab" data-change="tel" data-k="grab">${g.length ? g.map((d) => opc(d.id, d.nombre, tl.grab)).join('') : '<option value="">Subí la grabación</option>'}</select></label>`}
          <label class="field"><span class="label">Notas internas</span><input class="input" id="tel-notas" data-input="tel-notas" data-change="tel" data-k="notas" value="${esc(tl.notas)}"></label></div>
        ${audita() && !delBroker ? `<p class="mt-sm"><label class="btn btn-xs">${icon('mic', 'i-sm')} Subir la grabación<input type="file" hidden accept="audio/*,video/*" data-change="subir" data-tipo="grabacion_auditoria"></label> <span class="small muted">Queda en el legajo: no se puede borrar ni reemplazar.</span></p>` : ''}
        ${audita() ? enLegajo(delBroker ? `«Videollamada aportada por el broker (${esc(quienBroker)})», auditada por ${esc(yoNombre())}.` : `«Auditoría telefónica realizada por: ${esc(yoNombre())}».`) : ''}`;
      if (audita()) b.push(boton('telefonica-conforme', 'Conforme', 'check', 'btn-primary'), boton('telefonica-no', 'No conforme', 'alert'));
    } else if (e === 'firma_afiliado') {
      titulo = '2. Auditoría telefónica / Contratos · Firma de contrato + DDJJ';
      const fa = f.firmaAfiliado;
      const pl = V.plantillaContrato(f, datos.db);
      const t = f.titular || {};
      cuerpo = `<p class="small">Se envía <strong>${esc(pl ? pl.titulo : 'el contrato')}</strong> con la DDJJ de salud precompletada (fecha, nombre, apellido y DNI de todo el grupo) por WhatsApp${t.celular ? ` (${esc(t.celular)})` : ''} y email${t.email ? ` (${esc(t.email)})` : ''}. El afiliado responde Sí/No, completa «Otras declaraciones», firma y aclara; el hash con su IP, dispositivo y hora vuelve a esta Ficha.</p>
        ${fa ? `<p>Enviado el ${fechaHora(fa.enviadoEn)}${(fa.canales || []).length ? ` por ${esc(V.canalesTexto(fa.canales))}` : ''} · <strong>${esc({ enviada: 'enviado', vista: 'el afiliado lo abrió', firmada: 'firmado' }[fa.estado] || fa.estado)}</strong>${fa.vence ? ` · el enlace vence el ${fechaHora(fa.vence)}` : ''}</p>` : ''}
        ${st.link && st.link.id === f.id ? `<div class="fi-link"><input class="input" readonly value="${esc(st.link.url)}" id="fi-link"><button class="btn btn-sm" data-action="copiar-link">${icon('copy', 'i-sm')} Copiar</button></div>` : ''}
        ${pl ? `<details class="fi-contrato"><summary>${icon('contract', 'i-sm')} Ver las ${pl.clausulas.length} cláusulas de la plantilla</summary><ol>${pl.clausulas.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : ''}`;
      if (audita()) b.push(boton('enviar-firma', fa ? 'Reenviar el enlace' : 'Enviar contrato y DDJJ', 'send', fa ? '' : 'btn-primary'));
      if (svc().demo && fa && audita()) b.push(boton('firma-demo', 'Simular la firma del afiliado', 'edit', 'btn-primary'));
    } else if (e === 'firma_auditora') {
      titulo = '3. Auditoría médica / Gerencia · Sello de la auditora';
      cuerpo = `<p class="small">La auditora revisa los papeles${f.telefonica ? ' y la llamada' : ''} y estampa su hash. Después la aprueba el Médico Auditor (o el override del Administrador Principal).</p>${esAuditora() ? `<label class="field"><span class="label">Nota de la revisión</span><input class="input" id="fi-nota-aud" placeholder="Papeles${f.telefonica ? ' y llamada' : ''} revisados"></label>` : '<p class="small muted">Lo firma una auditora de Fichas con su PIN.</p>'}`;
      if (esAuditora()) b.push(boton('firmar-auditora', 'Estampar mi sello (PIN)', 'lock', 'btn-primary'));
    } else if (e === 'firma_medico') {
      titulo = '3. Auditoría médica / Gerencia · Aprobación del Médico Auditor';
      const decl = V.patologiasDeclaradas(f);
      cuerpo = `<p class="small">Falta la aprobación con hash del Médico Auditor. ${decl.length ? `La DDJJ declara ${decl.length} ${decl.length === 1 ? 'antecedente' : 'antecedentes'}: revisalos en la tarjeta de la DDJJ.` : 'La DDJJ no declara preexistencias.'}</p>
        ${esMedico() ? `<div class="grid grid-2"><label class="field"><span class="label">Dictamen</span><select class="input" id="fi-dictamen"><option value="">Elegí</option><option value="apto">Apto</option><option value="apto_preexistencias">Apto con preexistencias</option></select></label><label class="field"><span class="label">Notas</span><input class="input" id="fi-notas-med"></label></div><p class="small muted">Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).</p>` : ''}
        ${esAdminPrincipal() ? `<div class="fi-override">${icon('shield', 'i-sm')}<div><strong>Override gerencial</strong><span class="sub-line">Como Administrador Principal podés aprobarla en lugar del Médico Auditor (fuera de horario, ausencia, urgencia o caso simple). Se estampa un hash criptográfico a nombre de ${esc(yoNombre())} y en el legajo queda «Aprobado por ${esc(yoNombre())} — Gerencia».</span></div></div>` : ''}`;
      if (esMedico()) b.push(boton('firmar-medico', 'Aprobar con mi firma (PIN)', 'stethoscope', 'btn-primary'));
      if (esAdminPrincipal()) b.push(boton('override', 'Override gerencial', 'shield', 'btn-primary'));
    } else if (e === 'traspaso') {
      const est = V.estadoArca(f);
      const a = f.arca || {};
      const aprobo = f.override ? 'Aprobada por override gerencial' : 'Aprobada por el Médico Auditor';
      if (est === 'no_solicitada') {
        titulo = '4. Cierre y emisión de QR · Solicitar la Clave Fiscal';
        cuerpo = `<p class="small">${aprobo}: la Ficha volvió a Administración. Para el traspaso de aportes y el QR de ARCA hace falta la Clave Fiscal del titular. Al pedirla, el broker recibe el aviso en su tablero y en el chat, y recién ahí puede cargarla (cifrada con AES-256) o informar la autogestión del afiliado.</p>
          ${audita() ? `<label class="field"><span class="label">Mensaje para el broker (opcional)</span><input class="input" id="fi-clave-coment" maxlength="300" placeholder="Ej.: la necesitamos para el traspaso de aportes"></label>` : ''}`;
        if (audita()) b.push(boton('solicitar-clave', 'Solicitar Clave Fiscal', 'send', 'btn-primary'));
      } else {
        titulo = '4. Cierre y emisión de QR · QR de ARCA';
        const msj = V.mensajeQrArca(f, { link: '‹enlace al QR›' });
        cuerpo = `<p class="small"><strong>Clave Fiscal:</strong> ${arcaTexto(f, true)}${a.cargadaPor ? `<span class="sub-line">${a.autogestion ? 'Informada' : 'Cargada'} por el broker ${esc(nombreQuien(a.cargadaPor))}</span>` : ''}</p>
          <p class="small">${aprobo}. Cargá el QR de ARCA: se envía al afiliado por email y WhatsApp.</p>
          <div class="fi-mensaje"><span class="sub-line"><strong>Asunto:</strong> ${esc(msj.asunto)}</span><p>${esc(msj.texto).replace(/\n/g, '<br>')}</p>${msj.conAvisoClave ? '<span class="fi-chip is-amarillo">Con el aviso de cambio de Clave Fiscal</span>' : '<span class="fi-chip is-gris">Sin aviso de Clave Fiscal: autogestión del afiliado</span>'}</div>
          ${audita() ? `<p class="mt-sm"><label class="btn btn-sm btn-primary">${icon('upload', 'i-sm')} Cargar el QR y enviarlo<input type="file" hidden accept="image/*,application/pdf" data-change="subir" data-tipo="qr_arca"></label></p>${enLegajo(`«QR de ARCA enviado por: ${esc(yoNombre())}»${a.autogestion ? '' : ' y la Clave Fiscal se destruye'}.`)}` : ''}`;
        if (audita() && a.tieneClave) b.push(boton('ver-clave', 'Ver Clave Fiscal', 'eye'));
        if (audita()) b.push(boton('solicitar-clave', 'Volver a pedirla', 'refresh', 'btn-ghost'));
      }
    } else if (e === 'clave_fiscal') {
      titulo = '4. Cierre y emisión de QR · Clave Fiscal pedida al broker';
      const a = f.arca || {};
      cuerpo = `<p class="small fi-linea">${icon('clock', 'i-sm')} Pedida${a.solicitadaPor ? ` por ${esc(nombreQuien(a.solicitadaPor))}` : ''}${a.solicitadaEn ? ` el ${fechaHora(a.solicitadaEn)}` : ''}. Falta que el broker ${esc((f.broker || {}).nombre || '')} la cargue o informe la autogestión del afiliado: le llegó el aviso al tablero y al chat.</p>${a.comentario ? `<p class="small"><strong>Mensaje:</strong> ${esc(a.comentario)}</p>` : ''}<p class="small muted">Cuando la cargue, vuelve a esta bandeja para el QR de ARCA.</p>`;
    } else if (e === 'por_aprobar') {
      titulo = '4. Cierre y emisión de QR · OK final (cierre definitivo)';
      const q = (f.arca || {}).qr;
      cuerpo = `${m.traspaso ? (q ? `<p class="small fi-linea">${icon('check-circle', 'i-sm')} QR de ARCA enviado el ${fechaHora(q.enviadoEn)}${q.enviadoPor ? ` por ${esc(nombreQuien(q.enviadoPor))}` : ''}${(q.canales || []).length ? ` · ${esc(V.canalesTexto(q.canales))}` : ''} · ${q.conAvisoClave ? 'con' : 'sin'} aviso de cambio de Clave Fiscal.</p>` : '') : '<p class="small">Génesis Directo: no lleva QR de ARCA.</p>'}
        <p class="small">Al cerrar: alta en el Padrón de Afiliados Activos, emisión en el Módulo de Credenciales y pase a la cola de Liquidación de Comisiones.</p>${audita() ? enLegajo(`«Cierre definitivo aprobado por: ${esc(yoNombre())}», con el hash de la Ficha.`) : ''}`;
      if (audita()) b.push(boton('aprobar', 'Cierre definitivo', 'check-circle', 'btn-primary'));
    } else if (e === 'aprobada') {
      const tg = f.triggers || {};
      const afi = f.afiliadoId ? datos.all('afiliados').find((a) => a.id === f.afiliadoId) : null;
      cuerpo = `<p class="small">Cerrada el ${fechaHora(f.aprobadaEn)}${f.aprobadaPor ? ` por ${esc(f.aprobadaPor.nombre)}` : ''}.</p><ul class="fi-triggers">${(tg.entregas || []).map((x) => `<li class="${x.estado === 'ok' ? 'is-ok' : 'is-error'}">${icon(x.estado === 'ok' ? 'check-circle' : 'alert', 'i-sm')} ${esc(DESTINOS[x.destino] || x.destino)}: ${esc(x.estado)}${x.resultado && x.resultado.numero ? ` · afiliado ${esc(x.resultado.numero)}` : ''}${x.resultado && x.resultado.emitidas != null ? (x.resultado.activada === false && x.resultado.falta ? ` · alta de la credencial pendiente: ${esc(x.resultado.falta)}` : ` · ${x.resultado.emitidas} ${x.resultado.emitidas === 1 ? 'credencial' : 'credenciales'}${x.resultado.provisorias ? ` (${x.resultado.provisorias} ${x.resultado.provisorias === 1 ? 'provisoria' : 'provisorias'} por 15 días)` : ''}`) : ''}${x.resultado && x.resultado.monto != null ? ` · ${plata(x.resultado.monto)}` : ''}</li>`).join('')}</ul>${afi && SALUD.modelo.veCredenciales(datos.rol) ? `<a class="link" href="#credenciales-${esc(afi.id)}">Ver las credenciales de ${esc(afi.numero)}</a>` : ''}`;
    } else if (e === 'observada') {
      // A dónde vuelve si la reenvía ahora: si el broker corrige datos, a «1. Revisión administrativa»; si cambió algo firmado, a firmar de nuevo
      let dr = { destino: f.estadoAntesDeObservar || 'en_auditoria', motivo: '' };
      try { dr = V.destinoReenvio(datos.db, f); } catch (err) { /* sin firmas para verificar */ }
      cuerpo = `${cajaMotivo(f, { broker: false })}<p class="small">Espera que el broker corrija lo habilitado y la reenvíe. Vuelve a: <strong>${esc(estadoDe(dr.destino).nombre)}</strong>.${dr.motivo ? ` ${esc(dr.motivo)}` : ''}</p>`;
      if (audita() || esMedico()) b.push(boton('permisos-editar', 'Cambiar lo que puede corregir', 'edit'));
    } else if (V.esRechazada(f)) {
      const ln = datos.all('listaNegra').filter((x) => x.fichaId === f.id);
      cuerpo = `${cajaMotivo(f, { broker: false })}<p class="small"><strong>En la lista negra:</strong> ${ln.map((x) => `${x.tipo.toUpperCase()} ${esc(x.tipo === 'cuit' ? V.formatoCuit(x.valor) : x.valor)}`).join(' · ') || '—'}</p>`;
    } else if (e === 'desistida') {
      const ult = (f.transiciones || []).filter((x) => x.a === 'desistida').slice(-1)[0];
      cuerpo = `<p class="small">${ult && ult.detalle ? esc(ult.detalle) : 'Desistida.'}</p>`;
    } else if (e === 'borrador') {
      cuerpo = `<p class="small">El broker ${esc((f.broker || {}).nombre || '')} la está completando: todavía no se envió a Auditoría, así que no hay nada para revisar.</p>`;
    }
    // Etapa con nombre claro y qué falta, en concreto, arriba de todo
    const et = V.etapaDe(f);
    if (['observada', 'aprobada', 'rechazada', 'desistida', 'borrador'].includes(et.id)) titulo = et.nombre;
    cuerpo = `<p class="fi-etapa-linea">${chipEtapa(f)} <span>${esc(et.sub)}</span></p>${lineaFalta(f, false)}${cuerpo}`;
    const abierta = !estadoDe(e).final && e !== 'borrador';
    if (abierta && e !== 'observada' && (audita() || esMedico())) b.push(boton('observar', 'Observar', 'alert', 'fi-btn-amarillo'));
    if (abierta && (audita() || esMedico())) b.push(boton('rechazar', 'Rechazar', 'lock', 'btn-danger'));
    if (abierta && audita()) b.push(boton('desistir', 'Desistida', 'x', 'btn-ghost'));
    // Un override solo lo puede anular el Administrador Principal (el servidor también lo controla)
    if (['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'clave_fiscal', 'por_aprobar'].includes(e) && audita() && V.firmasDe(datos.db, f.id).length && (!f.override || esAdminPrincipal())) b.push(boton('reiniciar-firmas', 'Reiniciar firmas', 'refresh', 'btn-ghost'));
    return h.tarjeta({ titulo, ic: 'sliders', cuerpo: `${cuerpo}${b.length ? `<div class="fi-acciones">${b.join('')}</div>` : ''}` });
  }
  function tarjetaPreDictamen(f) {
    const p = f.preDictamen;
    if (!p) return '';
    const orden = { critica: 0, alerta: 1, info: 2 };
    return h.tarjeta({ titulo: 'Pre-dictamen de la IA (interno)', ic: 'sparkles', sub: `${esc(p.resumen)}${p.documentosSinLeer ? ` · ${p.documentosSinLeer} documentos sin leer` : ''} · el broker no lo ve`, acciones: audita() ? `<button class="btn btn-xs" data-action="predictamen">${icon('refresh', 'i-sm')} Recalcular</button>` : '', cuerpo: `<div class="fi-semaforo is-${p.semaforo}">${punto(p.semaforo)} ${esc({ verde: 'Sin inconsistencias', amarillo: 'Revisar alertas', rojo: 'Inconsistencias graves' }[p.semaforo] || '')}</div>
      ${p.alertas.length ? `<ul class="fi-alertas">${p.alertas.slice().sort((a, b) => orden[a.nivel] - orden[b.nivel]).map((a) => `<li class="is-${a.nivel}">${icon(a.nivel === 'info' ? 'info' : 'alert', 'i-sm')}<div>${esc(a.texto)}${a.evidencia ? `<span class="sub-line">Fuente: ${esc(a.evidencia)}</span>` : ''}</div></li>`).join('')}</ul>` : ''}
      <p class="small muted mt-sm">Claude lee el CODEM, la sábana, la DDJJ y el DNI, y el sistema cruza los datos. Es preliminar: decide Auditoría.</p>` });
  }
  function tarjetaDdjj(f) {
    const vig = V.ddjjVigente(f);
    const firmada = !!(f.ddjj && f.ddjj.afiliado && f.ddjj.afiliado.personas);
    const dif = V.diferenciasDdjj(f);
    const est = V.estadoDdjj(f);
    const filas = V.personasDe(f).map((p) => {
      const r = ((vig.personas || {})[p.clave] || {}).respuestas || {};
      const si = V.PREGUNTAS_DDJJ.filter((q) => r[q.id] && r[q.id].si);
      return `<li><strong>${esc(p.vinculo)} · ${esc(nombre(p) || '—')}</strong> <span class="muted small">DNI ${esc(p.dni || '—')}</span>${si.length ? `<ul class="fi-decl">${si.map((q) => `<li><span class="fi-chip is-amarillo">Sí</span> ${esc(q.corto)}${r[q.id].detalle ? `: ${esc(r[q.id].detalle)}` : ''}</li>`).join('')}</ul>` : '<span class="sub-line">Respondió «No» a todo.</span>'}</li>`;
    }).join('');
    return h.tarjeta({ titulo: 'DDJJ de salud', ic: 'heart', sub: firmada ? `Firmada por el afiliado el ${fechaHora(f.ddjj.afiliado.firmadaEn)}${vig.aclaracion ? ` · aclaración: ${esc(vig.aclaracion)}` : ''}` : 'Pre-auditoría del broker: todavía sin la firma del afiliado', cuerpo: `<ul class="fi-ddjj-res">${filas}</ul>
      ${vig.observaciones ? `<p class="small mt-sm"><strong>Otras declaraciones / Observaciones:</strong> ${esc(vig.observaciones)}</p>` : ''}
      ${dif.length ? `<div class="fi-alerta is-amarillo mt-sm">${icon('alert', 'i-sm')}<div><strong>El afiliado cambió respuestas al firmar:</strong><ul>${dif.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>` : ''}
      ${est.completa ? '' : `<p class="small neg mt-sm">${esc(est.faltan[0])}</p>`}` });
  }
  function cadenaFirmas(st, f) {
    const fs = V.firmasDe(datos.db, f.id);
    const etapas = V.etapasFirma(f);
    const ver = st.verificacion && st.verificacion.id === f.id ? st.verificacion.datos : null;
    const corto = (x) => (x ? `${x.slice(0, 12)}…${x.slice(-6)}` : '—');
    const evid = (fr) => {
      const ev = fr.evidencia || {};
      if (fr.etapa === 'afiliado') return `IP ${esc(ev.ip || '—')} · ${esc((ev.dispositivo || {}).plataforma || 'dispositivo')} · código por ${esc((ev.codigo || {}).canal || '—')} · trazo de ${(ev.biometria || {}).puntos || 0} puntos${(fr.firmante || {}).aclaracion ? ` · aclaración «${esc(fr.firmante.aclaracion)}»` : ''}`;
      if (fr.etapa === 'auditora') return esc(ev.revision || '');
      if (fr.etapa === 'medico') return `${ev.dictamen === 'apto' ? 'Apto' : ev.dictamen ? 'Apto con preexistencias' : ''}${ev.notas ? ` · ${esc(ev.notas)}` : ''}`;
      if (fr.etapa === 'override') return `Motivo: ${esc((ev.motivo || {}).texto || '')}${ev.comentario ? ` · ${esc(ev.comentario)}` : ''}`;
      return '';
    };
    const fallo = (v) => (!v.documento ? 'El documento cambió' : !v.encadena ? 'La cadena no cierra' : !v.evidencia ? 'La evidencia fue alterada' : !v.enOrden ? 'Firma fuera de orden' : v.firma === false ? 'La firma no verifica' : 'No verifica');
    return h.tarjeta({ titulo: 'Cadena de firmas (hash)', ic: 'lock', sub: `${fs.length} de ${etapas.length} · ${etapas.map((x) => V.ETAPA_NOMBRE[x]).join(' → ')}`, acciones: fs.length ? `<button class="btn btn-xs" data-action="verificar">${icon('check-circle', 'i-sm')} Verificar</button>` : '', cuerpo: `<ol class="fi-cadena">${etapas.map((et, i) => {
      const fr = fs[i];
      const v = ver && ver.eslabones[i];
      const ov = fr && fr.etapa === 'override';
      const tit = ov ? `Override gerencial · ${(fr.firmante || {}).nombre || ''}` : V.ETAPA_NOMBRE[et];
      return `<li class="${fr ? 'is-ok' : ''}${ov ? ' is-override' : ''}"><strong>${esc(tit)}</strong>${ov ? ' <span class="fi-chip is-amarillo">en lugar del Médico Auditor</span>' : ''}${fr ? `<span class="sub-line">${esc((fr.firmante || {}).nombre || '')}${(fr.firmante || {}).cargo ? ` · ${esc(fr.firmante.cargo)}` : ''}${(fr.firmante || {}).matricula ? ` · ${esc(fr.firmante.matricula)}` : ''} · ${fechaHora(fr.firmadoEn)}</span><span class="sub-line mono" title="${esc(fr.hashEslabon || '')}">hash ${esc(corto(fr.hashEslabon))}</span><span class="sub-line mono" title="${esc(fr.hashDocumento || '')}">documento ${esc(corto(fr.hashDocumento))} · ${esc(fr.algoritmo || '')}</span><span class="sub-line">${evid(fr)}</span>${v ? `<span class="sub-line ${v.valida ? '' : 'neg'}">${v.valida ? `${icon('check', 'i-sm')} Verifica` : `${icon('alert', 'i-sm')} ${fallo(v)}`}</span>` : ''}` : `<span class="sub-line neg">${esc({ afiliado: 'Falta firma de contrato y DDJJ del afiliado', auditora: 'Falta el sello de la auditora', medico: 'Falta aprobación del Médico Auditor (o el override de Gerencia)' }[et] || 'Falta esta firma')}</span>`}</li>`;
    }).join('')}</ol>
      ${ver ? `<p class="small ${ver.valida ? '' : 'neg'}">${ver.valida ? 'La cadena completa verifica contra el contenido actual de la Ficha.' : ver.completa ? 'La cadena NO verifica: hay que reiniciar las firmas.' : 'Faltan firmas.'} · hash actual <span class="mono">${esc(String(ver.hashActual || '').slice(0, 24))}…</span></p>` : ''}` });
  }
  function registroAuditoria(f) {
    const tr = (f.transiciones || []).slice().reverse();
    return h.tarjeta({ titulo: 'Registro de auditoría', ic: 'history', sub: 'Cada cambio de estado con fecha, hora y usuario. No se edita ni se borra.', cuerpo: tr.length ? `<ol class="fi-registro">${tr.map((x) => `<li><span class="fi-registro-cuando">${fechaHora(x.en)}</span><span class="fi-registro-que">${x.de ? `${chipEstado(x.de, false)} ${icon('arrow-right', 'i-sm')} ` : ''}${chipEstado(x.a, false)}</span><span class="sub-line">${esc((x.por || {}).nombre || 'sistema')}${(x.por || {}).rol ? ` · ${esc(rolNombre(x.por.rol))}` : ''}${x.detalle ? ` · ${esc(x.detalle)}` : ''}</span></li>`).join('')}</ol>` : '<p class="muted small">Sin cambios de estado todavía.</p>' });
  }
  function historial(f) {
    const hist = (f.historial || []).concat((f.historialInterno || []).map((x) => Object.assign({ interno: true }, x))).sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return h.tarjeta({ titulo: 'Historial', ic: 'list', cuerpo: hist.length ? `<ul class="fi-historial">${hist.map((x) => `<li><span class="muted small">${fechaHora(x.en)} · ${esc(x.por)}</span> ${esc(x.accion)}${x.detalle ? ` · <span class="small">${esc(x.detalle)}</span>` : ''}${x.interno ? ` ${ui.badge('interno', 'outline')}` : ''}</li>`).join('')}</ul>` : '<p class="muted small">—</p>' });
  }
  /** Lo que el equipo puede sumar al legajo en esta etapa (lo mismo que controla el servidor). El QR va por su botón. */
  function subeInterno(f, t) {
    const T = V.TIPOS_DOC[t] || {};
    if (!audita() || t === 'qr_arca' || T.generado) return false;
    // El DNI de los familiares lo suma el equipo también con la Ficha aprobada (para la credencial)
    if (T.diferido) return V.subeDiferidoInterno(f);
    if (['traspaso', 'clave_fiscal'].includes(f.estado)) return t === 'comprobante_traspaso';
    return ['enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica'].includes(f.estado);
  }
  /** Quién hizo cada paso del legajo: nombre y apellido, fecha, hora y hash (y lo que falta). */
  function trazabilidadCard(f) {
    const filas = V.trazabilidad(datos.db, f);
    const corto = (x) => (x ? `${x.slice(0, 10)}…${x.slice(-6)}` : '');
    return h.tarjeta({ titulo: 'Trazabilidad del legajo', ic: 'user-check', sub: 'Cada paso con el nombre y apellido de quien lo hizo, la fecha, la hora y el hash.', cuerpo: `<ol class="fi-traza">${filas.map((x) => `<li class="is-${esc(x.tono || 'gris')}${x.pendiente ? ' is-pendiente' : ''}"><span class="fi-traza-etapa">${esc(x.etapa)}</span><strong class="fi-traza-texto">${esc(x.texto)}</strong>${x.detalle ? `<span class="sub-line">${esc(x.detalle)}</span>` : ''}${x.en ? `<span class="sub-line">${icon('clock', 'i-sm')} ${fechaHora(x.en)}</span>` : ''}${x.hash ? `<span class="sub-line mono" title="${esc(x.hash)}">${esc(x.hashTipo || 'Hash')}: ${esc(corto(x.hash))}</span>` : ''}</li>`).join('')}</ol>` });
  }
  /**
   * Medio de pago de la cuota (solo Génesis): la modalidad que eligió el afiliado y la adhesión
   * («Pendiente de aprobación» → «Enlace seguro enviado» → «Medio de pago adherido»). El enlace sale recién
   * con la Ficha Aprobada y no se mezcla con la Clave Fiscal ni el QR de ARCA. Simulado: no hay pasarela conectada.
   */
  function tarjetaPago(f) {
    if (!V.pagaCuota(f)) return '';
    const ad = V.adhesionPago(f);
    const mp = ad.modalidad;
    const IC = { hecho: 'check-circle', actual: 'clock', pendiente: 'dots' };
    const pasos = ad.pasos.length ? `<ol class="fi-pago-pasos">${ad.pasos.map((p) => `<li class="is-${p.estado}">${icon(IC[p.estado], 'i-sm')}<span>${esc(p.nombre)}${p.detalle ? `<small>${esc(p.detalle)}</small>` : ''}</span></li>`).join('')}</ol>` : '';
    const env = ad.enviado ? `<p class="small fi-linea">${icon('send', 'i-sm')} <span>Enlace seguro enviado por <strong>${esc((ad.enviado.por || {}).nombre || '—')}</strong> el ${fechaHora(ad.enviado.en)} · ${esc(V.canalesTexto(ad.enviado.canales))}${ad.enviado.envios > 1 ? ` · ${ad.enviado.envios} envíos` : ''}${ad.enviado.simulado ? ' (simulado)' : ''}</span></p>` : '';
    const adh = ad.adherido ? `<p class="small fi-linea">${icon('check-circle', 'i-sm')} <span>Medio de pago adherido · registrado por <strong>${esc((ad.adherido.por || {}).nombre || '—')}</strong> el ${fechaHora(ad.adherido.en)}${ad.adherido.simulado ? ' (simulado)' : ''}</span></p>` : '';
    const botones = audita() && ad.estado !== 'no_corresponde' && !ad.adherido ? `<div class="fi-acciones mt-sm">
        <button class="btn btn-sm${ad.enviado ? '' : ' btn-primary'}" data-action="pago-enlace"${ad.puedeEnviar ? '' : ' disabled'}>${icon('send', 'i-sm')} ${ad.enviado ? 'Reenviar el enlace seguro (simulado)' : 'Enviar enlace seguro al afiliado (simulado)'}</button>
        ${ad.enviado ? `<button class="btn btn-sm btn-primary" data-action="pago-adhesion"${ad.puedeAdherir ? '' : ' disabled'}>${icon('check', 'i-sm')} Simular la adhesión del afiliado</button>` : ''}
      </div>${ad.puedeEnviar ? '' : `<p class="small muted fi-linea">${icon('lock', 'i-sm')} <span>${mp ? 'El botón se habilita cuando la Ficha llega a «Aprobada».' : 'Falta la modalidad de pago elegida por el afiliado.'}</span></p>`}` : '';
    return h.tarjeta({ titulo: 'Medio de pago de la cuota', ic: 'wallet', sub: 'Solo la modalidad: acá nunca se cargan números de tarjeta, códigos de seguridad ni CBU.', cuerpo: `<dl class="kv"><dt>Modalidad elegida por el afiliado</dt><dd>${mp ? esc(mp.nombre) : `<span class="neg">${esc(V.textoModalidadPago(f) || 'Sin indicar')}</span>`}</dd><dt>Adhesión</dt><dd><strong>${esc(ad.texto)}</strong></dd></dl>${pasos}${env}${adh}${botones}
      <p class="small muted mt-sm">Simulado: todavía no hay una pasarela de pago conectada, así que no sale ningún mensaje. Queda registrado quién lo envió, cuándo y por qué canales saldría.</p>` });
  }
  function fichaInterna(st, f) {
    const s = slaDe(f);
    return `${volver('Bandeja')}
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.planCorto(f))} · ${chipEtapa(f)} · broker ${esc((f.broker || {}).nombre || '')}${f.turno ? ` · turno ${esc(V.TURNOS[f.turno])}` : ''}${f.asignadaA ? ` · ${esc(f.asignadaA.nombre)}` : ''}` })}
      ${s && (s.vencida || s.porVencer) ? `<div class="fi-alerta is-${s.vencida ? 'rojo' : 'amarillo'} mb">${icon('clock-alert', 'i-sm')}<div><strong>${s.vencida ? 'Demorada' : 'Por vencer'}:</strong> ${horasTxt(s.transcurridas)} en «${esc(V.etapaDe(f).nombre)}» · ${esc(estadoDe(f.estado).nombre)} (plazo ${s.horas} h). Responsable: ${esc(s.responsable)}.</div></div>` : ''}
      ${stepper(f)}
      <div class="fi-columnas">
        <div class="grid">${acciones(st, f)}${f.estado === 'aprobada' ? tarjetaPago(f) : ''}${tarjetaPreDictamen(f)}${tarjetaDdjj(f)}${tarjetaDatos(f, { interno: true })}${f.estado === 'aprobada' ? '' : tarjetaPago(f)}</div>
        <div class="grid">${trazabilidadCard(f)}${cadenaFirmas(st, f)}${h.tarjeta({ titulo: 'DNI del titular', ic: 'id-card', sub: 'Tocá el DNI para girarlo.', cuerpo: `${visorDni(st, f, null)}${tablaCruce(cruceVivo(null, f), { broker: false })}` })}
          ${documentos(st, f, { interno: true, titulo: 'Legajo y documentación', subir: (t) => subeInterno(f, t) })}
          ${registroAuditoria(f)}${historial(f)}</div>
      </div>`;
  }

  /* ---------- Lista negra, normativa e integraciones ---------- */
  function listaNegra(st) {
    const l = datos.all('listaNegra').filter((x) => h.coincide(st.qln || '', x.valor, x.fichaNumero, x.motivo, x.de)).slice().sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return `<div class="note mb">${icon('lock', 'i-sm')}<div>Bloqueo <strong>automático y permanente</strong>: cuando una Ficha pasa a Rechazada, el CUIT del titular y el DNI de todos los familiares entran acá y el sistema rechaza cualquier intento de volver a cargarlos (también el DNI que está dentro de un CUIT). No se puede borrar desde el sistema.</div></div>
      <div class="toolbar"><input class="input sm" type="search" placeholder="Buscar CUIT, DNI, Ficha o motivo…" value="${esc(st.qln || '')}" data-change="qln" aria-label="Buscar en la lista negra"></div>
      ${ui.table({ cols: [{ label: 'Identificador', primary: true, cell: (x) => `<span class="mono">${esc(x.tipo.toUpperCase())} ${esc(x.tipo === 'cuit' ? V.formatoCuit(x.valor) : x.valor)}</span><span class="sub-line">${esc(x.de || '')}</span>` }, { label: 'Ficha', cell: (x) => `<a class="link" href="#fichas-${esc(x.fichaId)}">${esc(x.fichaNumero || '')}</a>` }, { label: 'Motivo', cell: (x) => `<span class="small">${esc(x.motivo)}</span>` }, { label: 'Rechazó', cell: (x) => `${esc((x.por || {}).nombre || '')}<span class="sub-line">${fechaHora(x.en)}</span>` }], rows: l, empty: 'La lista negra está vacía.', emptyIcon: 'lock' })}`;
  }
  function normativa(st) {
    const n = st.normativa;
    const r = st.respuesta;
    const resp = r ? `<div class="pcard fi-respuesta"><div class="pcard-body">${r.respuesta ? `<div class="fi-respuesta-texto">${esc(r.respuesta).replace(/\n/g, '<br>').replace(/\[(\d+)\]/g, '<sup class="fi-cita">$1</sup>')}</div>` : `<p class="muted">${esc(r.sinIA || '')}</p>`}
      ${(r.citas || []).length ? `<h3 class="ficha-title mt">Citas</h3><ol class="fi-citas">${r.citas.map((c) => `<li><strong>${esc(c.titulo)}</strong> <span class="muted small">${esc(c.fuente || '')}</span><blockquote>${esc(String(c.texto || '').slice(0, 400))}</blockquote></li>`).join('')}</ol>` : ''}
      ${(r.fragmentos || []).length && !r.respuesta ? `<h3 class="ficha-title mt">Fragmentos más relevantes</h3><ol class="fi-citas">${r.fragmentos.map((x) => `<li><strong>${esc(x.titulo)}</strong>${x.orientativo ? ` ${ui.badge('resumen orientativo', 'outline')}` : ''}<blockquote>${esc(String(x.texto || '').slice(0, 600))}</blockquote></li>`).join('')}</ol>` : ''}
      <p class="small muted mt-sm">Recuperación ${r.modo === 'hibrido' ? 'híbrida (vectorial + BM25)' : 'BM25'}. No es asesoramiento legal: verificá con el texto oficial.</p></div></div>` : '';
    return `<div class="fi-normativa">
      <div>${h.tarjeta({ titulo: 'Consulta normativa (interna)', ic: 'scale', sub: 'Leyes y resoluciones de la Superintendencia de Servicios de Salud y manuales internos. La respuesta cita las fuentes.', cuerpo: `<form class="fi-pregunta" onsubmit="return false"><textarea class="input" id="fi-q" rows="2" placeholder="Ej.: ¿Se puede rechazar a alguien por una enfermedad preexistente?">${esc(st.ultimaPregunta || '')}</textarea><button class="btn btn-primary" data-action="preguntar"${st.preguntando ? ' disabled' : ''}>${icon('sparkles', 'i-sm')} ${st.preguntando ? 'Buscando…' : 'Preguntar'}</button></form>
        <div class="fi-sugerencias">${['¿Se puede rechazar una afiliación por preexistencias?', '¿Qué hago si la sábana no coincide con los aportes?', '¿Cuándo puede la prepaga rescindir el contrato?', '¿Qué valor legal tiene la firma electrónica del afiliado?'].map((q) => `<button class="app-chip is-boton" data-action="sugerencia" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` })}${resp}</div>
      <div>${h.tarjeta({ titulo: 'Base normativa', ic: 'database', sub: n ? `${n.documentos.length} documentos · ${n.vectorial ? `vectores ${esc(n.modelo)}` : 'búsqueda BM25 (agregá VOYAGE_API_KEY para la vectorial)'}` : 'Cargando…', acciones: audita() || esMedico() ? `<button class="btn btn-xs" data-action="normativa-agregar">${icon('plus', 'i-sm')} Agregar</button>` : '', cuerpo: n ? `<ul class="fi-base">${n.documentos.map((d) => `<li><strong>${esc(d.titulo)}</strong>${d.orientativo ? ` ${ui.badge('orientativo', 'outline')}` : ''}<span class="sub-line">${esc(d.fuente || d.tipo)} · ${d.fragmentos} fragmentos</span>${audita() ? `<button class="btn btn-xs btn-ghost" data-action="normativa-quitar" data-id="${esc(d.id)}" aria-label="Quitar">${icon('x', 'i-sm')}</button>` : ''}</li>`).join('')}</ul>` : '' })}</div></div>`;
  }
  function integraciones(st) {
    const ev = st.eventos;
    if (!ev) return '<p class="muted">Cargando…</p>';
    return `<div class="note mb">${icon('info', 'i-sm')}<div>Al cerrar una Ficha se emite el evento <code>ficha.aprobada</code>: alta en el Padrón de Afiliados Activos, emisión en el Módulo de Credenciales y pase a la cola de Liquidación de Comisiones (internos, en orden y sin duplicar), más los webhooks externos configurados (<code>SALUD_WEBHOOKS_URLS</code>), firmados con HMAC y con reintentos.</div></div>
      ${ui.table({ cols: [{ label: 'Evento', primary: true, cell: (x) => `<code>${esc(x.tipo)}</code><span class="sub-line">${fechaHora(x.creadoEn)} · ${esc((x.payload || {}).numero || '')}</span>` }, { label: 'Entregas', cell: (x) => (x.entregas || []).map((en) => ui.badge(`${DESTINOS[en.destino] || String(en.destino).replace(/^https?:\/\//, '').slice(0, 30)}: ${en.estado}${en.intentos > 1 ? ` (${en.intentos})` : ''}`, en.estado === 'ok' ? 'cyan' : en.estado === 'pendiente' ? 'outline' : 'magenta')).join(' ') }, { label: '', cls: 'num', cell: (x) => (datos.rol === 'admin' && (x.entregas || []).some((en) => en.estado !== 'ok') ? `<button class="btn btn-xs" data-action="reintentar" data-id="${esc(x.id)}">Reintentar</button>` : '') }], rows: ev.eventos, empty: 'Todavía no hay eventos.', emptyIcon: 'swap' })}`;
  }

  /* ---------- Firma del afiliado en la demostración (lo mismo que ve en firma.html) ---------- */
  function firmaAfiliadoModal(f, alFirmar) {
    const pl = V.plantillaContrato(f, datos.db);
    const dj = V.ddjjVigente(f);
    const personas = V.personasDe(f);
    const sel = (s) => (root.CSS && root.CSS.escape ? root.CSS.escape(s) : s);
    const fila = (p, q) => {
      const x = (((dj.personas || {})[p.clave] || {}).respuestas || {})[q.id] || {};
      const nm = `fa-${p.clave}-${q.id}`;
      return `<li class="fi-preg"><span class="fi-preg-txt">${esc(q.texto)}</span><span class="fi-sino"><label><input type="radio" name="${nm}" value="si"${x.si === true ? ' checked' : ''}><span>Sí</span></label><label><input type="radio" name="${nm}" value="no"${x.si === false ? ' checked' : ''}><span>No</span></label></span><input class="input fi-preg-det" id="${nm}-det" placeholder="Detalle: diagnóstico, desde cuándo, tratamiento" value="${esc(x.detalle || '')}"></li>`;
    };
    ui.modal({
      title: 'Firma del afiliado (demostración)', size: 'wide', noFooter: true,
      sub: `${esc(f.numero)} · ${esc(nombre(f.titular))}. Con el servidor, el afiliado abre el enlace de WhatsApp o email, recibe un código y firma desde su teléfono.`,
      body: `<div class="fi-firma-af">
        ${pl ? `<details class="fi-contrato"><summary>${icon('contract', 'i-sm')} ${esc(pl.titulo)} · ${pl.clausulas.length} cláusulas</summary><ol>${pl.clausulas.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : ''}
        <h3 class="ficha-title mt">Declaración jurada de salud · ${esc(h.fecha(h.hoy()))}</h3>
        <p class="small muted">Precompletada con el nombre, apellido y DNI de cada integrante y las respuestas de la pre-auditoría. Revisá y corregí lo que haga falta.</p>
        ${personas.map((p) => `<fieldset class="fi-ddjj-af"><legend>${esc(p.vinculo)} · ${esc(nombre(p))} · DNI ${esc(p.dni || '—')}</legend><ol class="fi-preguntas is-modal">${V.PREGUNTAS_DDJJ.map((q) => fila(p, q)).join('')}</ol></fieldset>`).join('')}
        <label class="field"><span class="label">Otras declaraciones / Observaciones (obligatorio)</span><textarea class="input" id="fa-obs" rows="2" placeholder="Si no hay nada más para declarar, escribí «Ninguna».">${esc(dj.observaciones || '')}</textarea></label>
        <div class="grid grid-2 mt-sm"><label class="field"><span class="label">Aclaración (nombre y apellido)</span><input class="input" id="fa-aclaracion" placeholder="${esc(nombre(f.titular))}"></label><div class="field"><span class="label">Código recibido por SMS</span><span class="mono fi-codigo">483 920</span></div></div>
        <p class="small mt-sm">Firma:</p><canvas id="fi-trazo" class="fi-trazo" width="560" height="180"></canvas>
        <label class="check mt-sm"><input type="checkbox" id="fi-acepto"><span>Leí y acepto el contrato, y declaro que la DDJJ de salud es verdadera y completa.</span></label>
        <div class="row mt"><button class="btn btn-ghost" data-maction="limpiar">Borrar la firma</button><span class="grow"></span><button class="btn btn-primary" data-maction="firmar">${icon('lock', 'i-sm')} Firmar</button></div></div>`,
      onAction: {
        limpiar: () => { const c = document.getElementById('fi-trazo'); c.getContext('2d').clearRect(0, 0, c.width, c.height); c._puntos = []; },
        firmar: async () => {
          if (!document.getElementById('fi-acepto').checked) return ui.toast('Tenés que aceptar el contrato y la DDJJ.', 'warn');
          const out = { personas: {}, observaciones: document.getElementById('fa-obs').value };
          personas.forEach((p) => {
            const r = {};
            V.PREGUNTAS_DDJJ.forEach((q) => {
              const nm = `fa-${p.clave}-${q.id}`;
              const x = document.querySelector(`input[name="${sel(nm)}"]:checked`);
              if (x) r[q.id] = { si: x.value === 'si', detalle: x.value === 'si' ? document.getElementById(`${nm}-det`).value : '' };
            });
            out.personas[p.clave] = { respuestas: r };
          });
          const c = document.getElementById('fi-trazo');
          try { await alFirmar({ ddjj: out, aclaracion: document.getElementById('fa-aclaracion').value, trazo: { ancho: c.width, alto: c.height, puntos: c._puntos || [] } }); ui.close(); } catch (e) { ui.toast(e.message, 'warn'); }
          return undefined;
        }
      }
    });
    setTimeout(() => trazar(document.getElementById('fi-trazo')), 30);
  }
  /** Captura del trazo con su dinámica: posición, tiempo y presión (la «biometría» de la firma). */
  function trazar(c) {
    if (!c) return;
    const ctx = c.getContext('2d');
    c._puntos = [];
    let abajo = false;
    const t0 = performance.now();
    const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    const punto0 = (e, x, y) => c._puntos.push([Math.round(x), Math.round(y), Math.round(performance.now() - t0), Number((e.pressure || 0.5).toFixed(2))]);
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = getComputedStyle(c).color || '#3ee6c4';
    c.addEventListener('pointerdown', (e) => { abajo = true; c.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); punto0(e, x, y); });
    c.addEventListener('pointermove', (e) => { if (!abajo) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); punto0(e, x, y); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => c.addEventListener(ev, () => { abajo = false; }));
  }
  function pedirPin(titulo, sub, alConfirmar) {
    ui.modal({ title: titulo, sub, size: 'narrow', body: ui.form([{ name: 'pin', label: 'PIN de firma', type: 'password', required: true, attrs: 'autocomplete="off" inputmode="numeric"' }]), submitLabel: 'Firmar', onSubmit: (v) => alConfirmar(v.pin) });
  }
  async function asegurarClave() {
    const k = await SALUD.firmaServicio.clave();
    if (k.tiene) return true;
    ui.modal({ title: 'Creá tu firma', sub: 'Una sola vez: elegí un PIN de firma (al menos 6 caracteres, distinto de tu contraseña).', size: 'narrow', body: ui.form([{ name: 'pin', label: 'PIN de firma', type: 'password', required: true }, { name: 'pin2', label: 'Repetí el PIN', type: 'password', required: true }].concat(esMedico() ? [{ name: 'matricula', label: 'Matrícula', required: true, placeholder: 'MN 123.456' }] : [])), submitLabel: 'Crear mi firma',
      onSubmit: async (v) => { if (v.pin !== v.pin2) { ui.toast('Los PIN no coinciden.', 'warn'); return false; } try { const r = await SALUD.firmaServicio.crearClave(v.pin, v.matricula || ''); ui.toast(`Firma creada · huella ${r.huella}. Volvé a tocar el botón para firmar.`); } catch (e) { ui.toast(e.message, 'warn'); return false; } return undefined; } });
    return false;
  }
  /** Resultado del envío del QR. Si no salió por ningún canal, se dice por qué y se muestra el enlace para mandarlo a mano. */
  function avisoQr(q, f) {
    const t = (f && f.titular) || {};
    const salio = (q.canales || []).length > 0;
    const sub = salio ? `Por ${esc(V.canalesTexto(q.canales))}.`
      : t.celular || t.email ? 'No salió por WhatsApp ni por email (la mensajería no está configurada o falló): mandale el enlace a mano.'
        : 'La Ficha no tiene celular ni email: mandale el enlace a mano.';
    ui.modal({ title: salio ? 'QR de ARCA enviado' : 'QR de ARCA listo para mandar', size: 'narrow', cancelLabel: 'Listo', sub,
      onAction: { copiar: async () => { const i = document.getElementById('fi-qr-link'); try { await navigator.clipboard.writeText(i.value); ui.toast('Enlace copiado.'); } catch (e) { i.select(); } } },
      body: `${!salio && q.link ? `<div class="fi-link"><input class="input mono" readonly id="fi-qr-link" aria-label="Enlace del QR de ARCA" value="${esc(q.link)}"><button class="btn btn-sm" type="button" data-maction="copiar">${icon('copy', 'i-sm')} Copiar</button></div><p class="small muted mt-sm">El enlace vence en 30 días.</p>` : ''}${q.asunto ? `<p class="small"><strong>Asunto:</strong> ${esc(q.asunto)}</p>` : ''}${q.texto ? `<div class="fi-mensaje"><p>${esc(q.texto).replace(/\n/g, '<br>')}</p></div>` : ''}<p class="mt-sm">${q.conAvisoClave ? '<span class="fi-chip is-amarillo">Incluye el aviso de cambio de Clave Fiscal</span> La Clave Fiscal guardada se destruyó.' : '<span class="fi-chip is-gris">Sin aviso de Clave Fiscal</span> El afiliado hizo la autogestión.'}</p><p class="small muted">La Ficha pasó a «Cierre definitivo».</p>` });
  }
  function mostrarClave(clave) {
    ui.modal({ title: 'Clave Fiscal de ARCA', size: 'narrow', noFooter: true,
      body: `<div class="fi-link"><input class="input mono" readonly id="fi-clave-vista" value="${esc(clave)}"><button class="btn btn-sm" data-maction="copiar">${icon('copy', 'i-sm')} Copiar</button></div><p class="small muted mt-sm">La consulta quedó registrada. La clave se destruye cuando se envía el QR de ARCA.</p>`,
      onAction: { copiar: async () => { const i = document.getElementById('fi-clave-vista'); try { await navigator.clipboard.writeText(i.value); ui.toast('Copiada.'); } catch (e) { i.select(); } } } });
  }
  /**
   * Casillas «Qué puede corregir el broker»: las tilda la administrativa al observar (o después). El broker
   * solo toca eso; el resto de la Ficha le queda bloqueado. `marcados`: lo que ya viene tildado.
   */
  function casillasPermisos(f, marcados) {
    const ops = V.opcionesCorreccion(f);
    // Lo que el broker ya cambió en esta observación se controla al reenviar, aunque se destilde
    const cambiadas = f.estado === 'observada' ? V.partesCambiadas(f, { arrastre: false }).filter((x) => V.SECCIONES_DATOS.includes(x)) : [];
    const yaCambio = cambiadas.length ? `<p class="small fi-linea">${icon('info', 'i-sm')} <span>El broker ya cambió: ${esc(V.textoPermisos(f, cambiadas))}. Aunque lo destildes, eso se controla igual cuando la reenvíe.</span></p>` : '';
    const grupo = (g, titulo) => `<div class="fi-permisos-grupo"><span class="label">${esc(titulo)}</span><div class="checks" data-checks="permisos">${ops.filter((o) => o.grupo === g).map((o) => `<label class="check"><input type="checkbox" name="permisos" value="${esc(o.id)}"${marcados.includes(o.id) ? ' checked' : ''}><span>${esc(o.nombre)}</span></label>`).join('')}</div></div>`;
    return `<fieldset class="fi-permisos"><legend>Qué puede corregir el broker</legend>
      <p class="small muted">Tildá solo lo que tiene que corregir: el resto de la Ficha le queda bloqueado. La unidad y el plan no se cambian nunca. Sin nada tildado, solo puede reenviarla.</p>
      ${V.observacionPosMedica(f) ? `<p class="small fi-linea">${icon('lock', 'i-sm')} ${esc(V.SIN_DATOS_POS_MEDICA)}</p>` : grupo('datos', 'Datos')}${grupo('docs', 'Documentos')}
      ${V.observacionPosMedica(f) ? '' : `<p class="small muted fi-linea">${icon('info', 'i-sm')} Habilitar el grupo familiar incluye su DDJJ, las partidas y el DNI de los familiares.</p>`}${yaCambio}</fieldset>`;
  }
  /**
   * Engancha las casillas al formulario del modal (que es nuevo cada vez): «Grupo familiar» tilda lo que
   * arrastra y, mientras nadie las haya tocado, cada motivo trae lo sugerido.
   */
  function engancharPermisos(form, f, { motivo = null } = {}) {
    let tocadas = false;
    const cajas = () => Array.from(form.querySelectorAll('input[name="permisos"]'));
    const marcar = (ids) => cajas().forEach((c) => { c.checked = ids.includes(c.value); });
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === 'permisos') {
        tocadas = true;
        if (t.value === 'grupo' && t.checked) cajas().forEach((c) => { if (['ddjj', 'doc:partida', 'doc:dni_familiar'].includes(c.value)) c.checked = true; });
      } else if (motivo && t.name === motivo && !tocadas) marcar(V.permisosSugeridos(f, t.value));
    });
  }
  function modalMotivo(ctx, tipo) {
    const f = fichaPorId(ctx.sub);
    const rojo = tipo === 'rechazada';
    const lista = motivosDe(ctx.state, tipo);
    const ids = rojo ? V.identificadores(f) : [];
    ui.modal({
      title: rojo ? 'Rechazar la Ficha' : 'Observar la Ficha',
      sub: rojo ? 'Rojo · cierre definitivo. El CUIT del titular y el DNI de todo el grupo pasan a la lista negra y no se pueden volver a cargar.' : 'Amarillo · el broker corrige solo lo que tildes abajo y la reenvía.',
      body: `${ui.form([{ name: 'motivoId', label: 'Motivo', type: 'select', required: true, span: 2, options: [{ value: '', label: 'Elegí el motivo de la lista' }].concat(lista.map((m) => ({ value: m.id, label: m.texto }))), hint: esAdminPrincipal() ? 'Editás la lista en la pestaña Motivos.' : 'La lista la edita el Administrador Principal.' }, { name: 'comentario', label: 'Comentarios / detalle adicional (opcional)', type: 'textarea', span: 2, hint: `Si lo dejás vacío, el broker ve el motivo y: «${esc(V.AVISO_SIN_COMENTARIO)}»` }].concat(rojo ? [{ name: 'confirmar', label: 'Para confirmar, escribí RECHAZAR', required: true, span: 2, attrs: 'autocomplete="off"' }] : []))}
        ${rojo ? `<div class="fi-alerta is-rojo mt-sm">${icon('lock', 'i-sm')}<div><strong>Pasan a la lista negra:</strong> ${ids.map((i) => `${i.tipo.toUpperCase()} ${esc(i.tipo === 'cuit' ? V.formatoCuit(i.valor) : i.valor)} <span class="muted">(${esc(i.de)})</span>`).join(' · ')}</div></div>` : casillasPermisos(f, [])}
        <p class="small muted mt-sm fi-linea">${icon('message', 'i-sm')} El broker recibe el aviso en su chat privado: Afiliado, CUIT, Nuevo Estado y Motivo / Detalle.</p>`,
      submitLabel: rojo ? 'Rechazar' : 'Observar', danger: rojo,
      onMount: rojo ? null : (d, form) => engancharPermisos(form, f, { motivo: 'motivoId' }),
      onSubmit: (v) => { if (!v.motivoId) { ui.toast('Elegí un motivo de la lista.', 'warn'); return false; } return accion(ctx, rojo ? 'rechazar' : 'observar', rojo ? v : Object.assign(v, { permisos: v.permisos || [] }), rojo ? 'Rechazada: el CUIT y los DNI quedaron en la lista negra.' : 'Observada: el broker recibió el aviso y ve qué puede corregir.'); }
    });
  }
  async function recargarMotivos(ctx) { try { ctx.state.motivos = await svc().motivos(); } catch (e) { ui.toast(e.message, 'warn'); } ctx.render(); }
  async function cambiarMotivo(ctx, id, cambios) {
    const m = motivosDe(ctx.state, null, true).find((x) => x.id === id);
    if (!m) return;
    try { await svc().editarMotivo(id, Object.assign({ texto: m.texto, activo: m.activo !== false, orden: m.orden }, cambios)); } catch (e) { ui.toast(e.message, 'warn'); }
  }

  /* ---------- Tiempo real, fotos y archivos en espera ---------- */
  let ctxVivo = null;
  let escuchando = false;
  let sondeo = null;
  let sondeoPrevios = null;
  /**
   * Buscador de la obra social (combobox): filtra mientras se escribe, sin repintar la pantalla. Flechas para
   * moverse, Enter para elegir, Escape para cerrar (o para dejar la que estaba). El mouse elige con un clic.
   */
  function engancharObraSocial(ctx) {
    const st = ctx.state;
    const inp = document.getElementById('fi-os-q');
    const lista = document.getElementById('fi-os-lista');
    const estado = document.getElementById('fi-os-estado');
    if (!inp || !lista || !st.edit) return;
    const aportes = V.modalidadDe(st.edit).aportes;
    let res = [];
    let activa = -1;
    const cerrar = () => { lista.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); activa = -1; };
    const pintarLista = () => {
      const q = inp.value.trim();
      res = q ? R.buscar(q, { limite: 8 }) : [];
      if (activa >= res.length) activa = res.length - 1;
      lista.innerHTML = opcionesOs(res, activa, aportes);
      lista.hidden = !res.length;
      inp.setAttribute('aria-expanded', String(res.length > 0));
      if (activa >= 0) inp.setAttribute('aria-activedescendant', `fi-os-op-${activa}`); else inp.removeAttribute('aria-activedescendant');
      if (estado) estado.textContent = !q ? '' : res.length ? `${res.length} ${res.length === 1 ? 'resultado' : 'resultados'}: elegí con las flechas y Enter.` : 'No está en el padrón cargado: probá con el código RNAS, la sigla u otra palabra del nombre.';
      const vacio = lista.parentNode.querySelector('.fi-os-sin');
      if (vacio) vacio.remove();
      if (q && !res.length) lista.insertAdjacentHTML('afterend', `<p class="fi-os-sin small">${icon('search', 'i-sm')} <span>No está en el padrón cargado. Probá con el código RNAS (6 números), la sigla u otra palabra del nombre.</span></p>`);
    };
    const elegir = (e) => {
      if (!e) return;
      Object.assign(st.edit.laboral, { rnas_tipo: e.tipo, rnas_codigo: e.codigo || '', rnas_sigla: e.sigla || '', rnas_nombre: e.nombre || '', obraSocialActual: '' });
      Object.assign(st, { osQ: '', osBuscando: false, foco: 'fi-os-cambiar' });
      ctx.render();
    };
    inp.addEventListener('input', () => { st.osQ = inp.value; activa = -1; pintarLista(); });
    inp.addEventListener('focus', () => { if (inp.value.trim()) pintarLista(); });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (lista.hidden) pintarLista();
        if (!res.length) return;
        activa = ev.key === 'ArrowDown' ? (activa + 1) % res.length : (activa <= 0 ? res.length - 1 : activa - 1);
        pintarLista();
        const op = document.getElementById(`fi-os-op-${activa}`);
        if (op) op.scrollIntoView({ block: 'nearest' });
      } else if (ev.key === 'Enter') {
        if (!res.length) return;
        ev.preventDefault();
        elegir(res[activa >= 0 ? activa : 0]);
      } else if (ev.key === 'Escape') {
        if (!lista.hidden) { ev.preventDefault(); ev.stopPropagation(); cerrar(); } else if (st.osBuscando && V.obraSocialDe(st.edit).tipo) { ev.preventDefault(); ev.stopPropagation(); Object.assign(st, { osBuscando: false, osQ: '', foco: 'fi-os-cambiar' }); ctx.render(); }
      }
    });
    // Un toque en el celular puede sacar el foco antes del clic: se cierra un rato después
    inp.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== inp) cerrar(); }, 200); });
    lista.addEventListener('mousedown', (ev) => ev.preventDefault());
    lista.addEventListener('click', (ev) => { const li = ev.target.closest('[data-i]'); if (li) elegir(res[Number(li.dataset.i)]); });
    if (document.activeElement === inp && inp.value.trim()) pintarLista();
  }
  function escuchar(ctx) {
    ctxVivo = ctx;
    if (escuchando) return;
    escuchando = true;
    root.addEventListener('salud:aviso-ficha', (ev) => {
      if (!ctxVivo || !/^#fichas/.test(root.location.hash)) return;
      const d = ev.detail || {};
      ctxVivo.state.ultimoAviso = { fichaId: d.fichaId, en: Date.now() };
      // Con el servidor, el chat ya pidió los datos nuevos: se repinta cuando llegan
      setTimeout(() => { if (/^#fichas/.test(root.location.hash)) ctxVivo.render(); }, datos.modo === 'servidor' ? 700 : 0);
    });
  }
  function cargarFotos(ctx, f) {
    const st = ctx.state;
    st.urls = st.urls || {};
    ['dni_frente', 'dni', 'dni_dorso'].forEach((t) => V.docsDe(f, t).slice(0, 1).forEach((d) => {
      if (d.id in st.urls) return;
      st.urls[d.id] = null;
      svc().urlDoc(f.id, d.id).then((u) => { if (u) { st.urls[d.id] = u; ctx.render(); } }).catch(() => {});
    }));
  }
  const liberar = (p) => { if (p && p.url) { try { URL.revokeObjectURL(p.url); } catch (e) { /* ya liberada */ } } };
  /** Lo subido que no se guardó (se canceló o se pasó a otra Ficha): se libera y el servidor lo borra. */
  function descartarPrevios(st) {
    (st.previos || []).forEach((p) => { liberar(p); svc().quitarPrevio(p.id).catch(() => {}); });
    st.previos = [];
  }
  /** Con el servidor, la IA lee el DNI en espera en segundo plano: se consulta hasta que termina. */
  function sondearPrevios(ctx) {
    clearTimeout(sondeoPrevios);
    const st = ctx.state;
    if (datos.modo !== 'servidor' || !(st.previos || []).some((p) => p.estadoLectura === 'pendiente')) return;
    const hash = root.location.hash;
    sondeoPrevios = setTimeout(async () => {
      let cambio = false;
      for (const p of (st.previos || []).filter((x) => x.estadoLectura === 'pendiente')) {
        p.intentos = (p.intentos || 0) + 1;
        try {
          const r = await svc().previo(p.id);
          if (r && r.estadoLectura !== 'pendiente') { Object.assign(p, { estadoLectura: r.estadoLectura || 'sin_ia', lectura: r.lectura || null }); cambio = true; }
        } catch (e) { /* sin conexión: se reintenta */ }
        if (p.estadoLectura === 'pendiente' && p.intentos > 90) { p.estadoLectura = 'error'; cambio = true; }
      }
      if (root.location.hash !== hash) return;
      if (cambio) ctx.render(); else sondearPrevios(ctx);
    }, 2000);
  }

  /** Portal del broker: Tablero de Estados, Ficha nueva, borrador u observada (formulario) y Ficha enviada. */
  function portalBroker(ctx, st) {
    const sub = ctx.sub || '';
    // La Clave Fiscal escrita y sin enviar no queda en memoria al salir de esa Ficha
    if (st.claveDe && st.claveDe !== sub) Object.assign(st, { claveDe: null, claveArca: '', arcaAuto: false, verClave: false });
    const reset = (formDe, edit) => { descartarPrevios(st); Object.assign(st, { formDe, edit, seccion: null, quitar: [], previos: [], bloqueo: '', ddjjPersona: 'titular', guardando: false, osQ: '', osBuscando: false }); };
    if (sub === 'nueva') {
      if (st.formDe !== 'nueva' || !st.edit) reset('nueva', vacia());
      autoPlan(st.edit);
      return `${volver('Tablero de Estados')}${h.pagina({ titulo: 'Nueva Ficha', sub: 'Completá los datos y subí el DNI y la documentación desde acá: la IA lee el DNI al instante. Guardala como borrador o enviala a Auditoría.' })}${formulario(st, null)}`;
    }
    if (sub) {
      const f = fichaPorId(sub);
      if (!f) return `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
      if (f.estado === 'borrador' || f.estado === 'observada') {
        if (st.formDe !== f.id) reset(f.id, copia(f));
        // Auditoría sacó el permiso de la sección que estaba abierta: se cierra (lo de esa sección no se guardó) y se avisa
        if (st.seccion && !st.guardando && !st.subiendo && !seccionEditable(f, st.seccion)) {
          const s = st.seccion;
          descartarPrevios(st);
          Object.assign(st, { seccion: null, quitar: [], bloqueo: '' });
          setTimeout(() => ui.toast(V.seccionYaNoHabilitada(s), 'warn'), 0);
        }
        // Sin una sección abierta, se muestra siempre lo último guardado (también si llegó un aviso)
        if (!st.seccion) st.edit = copia(f);
        const obs = f.estado === 'observada';
        return `${volver('Tablero de Estados')}${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular) || 'en carga'}`, sub: obs ? `${chip(f)} · corregí solo lo que habilitó Auditoría y reenviala.` : `${chip(f)} · en solo lectura: tocá «Editar» en la sección que quieras corregir. Una vez enviada, ya no se edita.` })}${obs ? `${stepper(f)}${cajaMotivo(f, { broker: true })}${avisoCorrecciones(f)}` : ''}${formulario(st, f)}`;
      }
      // Ya no se edita (se envió o cambió de estado): una sección que quedó abierta no sigue abierta si vuelve a observarse
      if (st.formDe === f.id && st.seccion && !st.guardando) { descartarPrevios(st); st.seccion = null; }
      return vistaBroker(st, f);
    }
    return tablero(st);
  }
  /** Broker, Ficha observada: qué hacer según lo que habilitó la administrativa (el detalle está en el motivo). */
  function avisoCorrecciones(f) {
    return V.permisosObservacion(f).length
      ? `<p class="fi-solo-lectura is-habilitado">${icon('edit', 'i-sm')} <span>Corregí solo lo habilitado, con el lápiz «Editar» de esa sección, y reenviala. El resto de la Ficha queda bloqueado: la unidad y el plan nunca se cambian.</span></p>`
      : `<p class="fi-solo-lectura">${icon('lock', 'i-sm')} <span>Auditoría no te habilitó cambios en esta observación: consultá por el chat con el equipo Comercial y reenviala cuando te lo indiquen.</span></p>`;
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.fichas = {
    titulo: 'Fichas',
    modulo: 'ventas',
    // Si la pantalla se actualiza mientras el broker escribe, primero se guarda lo escrito (ver js/app.js)
    confirmaLoEscrito: true,
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      // Portal del broker: tarjetas y textos más grandes (estilos de .fi-portal)
      if (esBroker()) return `<div class="fi-portal">${portalBroker(ctx, st)}</div>`;
      if (sub && !TABS.includes(sub)) {
        const f = fichaPorId(sub);
        return f ? fichaInterna(st, f) : `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
      }
      const dem = datos.all('fichas').filter((f) => (slaDe(f) || {}).vencida).length;
      const cuerpo = Object.assign({ demoradas, motivos: catalogoMotivos, listanegra: listaNegra, normativa, integraciones }, veBrokers() ? { brokers } : {})[sub] || bandeja;
      const recorrido = 'Recorrido: 1. Revisión administrativa → 2. Auditoría telefónica / Contratos → 3. Auditoría médica / Gerencia → 4. Cierre y emisión de QR.';
      const cabecera = esComercial()
        ? { titulo: 'Seguimiento de Fichas', sub: `Care Salud, Celius y MyC, en solo lectura: en qué etapa está cada Ficha, qué le falta y cómo viene cada broker. ${recorrido}` }
        : { titulo: 'Fichas y auditoría', sub: `Care Salud, Celius y MyC. ${recorrido} Tocá una etapa para ver sus Fichas y qué les falta.` };
      return `${h.pagina(cabecera)}
        ${h.avisoDemo()}
        ${ui.tabs([{ id: '', label: esComercial() ? 'Fichas' : 'Bandeja', href: '#fichas' }, veBrokers() ? { id: 'brokers', label: 'Brokers', href: '#fichas-brokers' } : null, { id: 'demoradas', label: 'Demoradas', href: '#fichas-demoradas', n: dem || null }, { id: 'motivos', label: 'Motivos', href: '#fichas-motivos' }, { id: 'listanegra', label: 'Lista negra', href: '#fichas-listanegra', n: datos.all('listaNegra').length || null }, { id: 'normativa', label: 'Consulta normativa', href: '#fichas-normativa' }, { id: 'integraciones', label: 'Integraciones', href: '#fichas-integraciones' }].filter(Boolean), sub)}
        <div class="mt">${cuerpo(st)}</div>`;
    },
    async montar(ctx) {
      const st = ctx.state;
      escuchar(ctx);
      const f = ctx.sub && !TABS.includes(ctx.sub) ? fichaPorId(ctx.sub) : null;
      if (f) cargarFotos(ctx, f);
      engancharObraSocial(ctx);
      if (st.foco) { const x = document.getElementById(st.foco); st.foco = null; if (x) x.focus(); }
      // Con el servidor, la lectura del DNI es asíncrona: se consulta hasta que termina (lo guardado y lo que está en espera)
      if (esBroker()) sondearPrevios(ctx);
      clearTimeout(sondeo);
      // Con el servidor, mientras la IA lee un documento se consulta cada 3 s. Lo que cambia Auditoría (por ejemplo,
      // lo que el broker puede corregir) llega con la sincronización general de cada 20 s, que repinta si hubo cambios.
      if (f && datos.modo === 'servidor' && (f.documentos || []).some((d) => d.estadoLectura === 'pendiente')) {
        sondeo = setTimeout(async () => { try { await datos.recargar(); } catch (e) { /* sin conexión */ } if (root.location.hash === `#fichas-${f.id}`) ctx.render(); }, 3000);
      }
      if (!esBroker() && !st.motivos && !st.cargandoM) { st.cargandoM = true; try { st.motivos = await svc().motivos(); } catch (e) { /* usa el catálogo local */ } st.cargandoM = false; if (ctx.sub === 'motivos') ctx.render(); }
      if (ctx.sub === 'normativa' && !st.normativa && !st.cargandoN) { st.cargandoN = true; try { st.normativa = await svc().normativa(); } catch (e) { ui.toast(e.message, 'warn'); } st.cargandoN = false; ctx.render(); }
      if (ctx.sub === 'integraciones' && (!st.eventos || st.recargarEventos)) { st.recargarEventos = false; try { st.eventos = await svc().eventos(); } catch (e) { ui.toast(e.message, 'warn'); } ctx.render(); }
    },
    acciones: {
      /* Broker */
      filtro: (el, e, ctx) => { ctx.state.fb = el.dataset.f; ctx.render(); },
      etapa: (el, e, ctx) => { ctx.state.grupo = ctx.state.grupo === el.dataset.g ? 'abiertas' : el.dataset.g; ctx.render(); },
      'etapa-demoradas': (el, e, ctx) => { ctx.state.soloDemoradas = !ctx.state.soloDemoradas; ctx.render(); },
      // Brokers: «Ver sus Fichas» abre la bandeja con todas las Fichas de ese broker (en cualquier etapa)
      'ver-broker': (el, e, ctx) => { Object.assign(ctx.state, { broker: el.dataset.id, brokerNombre: el.dataset.nombre, grupo: 'todas', q: '', unidad: '', turno: '', mias: false, soloDemoradas: false }); ctx.ir('#fichas'); },
      'quitar-broker': (el, e, ctx) => { Object.assign(ctx.state, { broker: '', brokerNombre: '' }); ctx.render(); },
      crear: (el, e, ctx) => crear(ctx, { enviar: false }),
      enviar: async (el, e, ctx) => {
        const st = ctx.state;
        if (ctx.sub === 'nueva') return crear(ctx, { enviar: true });
        const f = fichaPorId(ctx.sub);
        if (!f) return undefined;
        if (st.seccion) { ui.toast('Primero guardá o cancelá la sección que estás editando.', 'warn'); return undefined; }
        const re = f.estado === 'observada';
        if (!(await ui.confirm({ title: re ? 'Reenviar a Auditoría' : 'Enviar a Auditoría', message: re ? 'Vuelve a Auditoría con lo que corregiste.' : 'Una vez enviada no se puede editar. Si Auditoría la observa, vas a poder corregir lo que pida.', confirmLabel: re ? 'Reenviar' : 'Enviar' }))) return undefined;
        try {
          await svc().enviar(f.id);
          Object.assign(st, { formDe: null, edit: null, seccion: null, previos: [], quitar: [] });
          ui.toast(re ? 'Reenviada a Auditoría.' : 'Enviada a Auditoría. Seguila en el tablero.');
          root.location.hash = '#fichas';
        } catch (err) { ui.toast(err.message, 'warn'); }
        return undefined;
      },
      'seccion-editar': (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        const s = el.dataset.s;
        if (!f || st.seccion || !seccionEditable(f, s)) return;
        Object.assign(st, { seccion: s, edit: copia(f), quitar: [], previos: [], bloqueo: '', osQ: '', osBuscando: false });
        st.foco = { titular: idCampo('titular.nombre'), laboral: V.modalidadDe(f).aportes ? idCampo('laboral.cuitEmpleador') : (V.obraSocialDe(st.edit).tipo ? 'fi-os-cambiar' : 'fi-os-q'), grupo: (f.familiares || []).length ? idCampo('familiares.0.nombre') : '', unidad: idCampo('planId') }[s] || '';
        ctx.render();
      },
      'seccion-cancelar': (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        descartarPrevios(st);
        Object.assign(st, { seccion: null, quitar: [], bloqueo: '', edit: f ? copia(f) : st.edit, osQ: '', osBuscando: false });
        ctx.render();
      },
      'seccion-guardar': (el, e, ctx) => guardarSeccion(ctx),
      // Aporte menor al mínimo PMO en Care Salud: pasar al Génesis (en la Ficha nueva o con la sección del plan abierta)
      'pasar-modalidad': (el, e, ctx) => {
        const st = ctx.state;
        const f = ctx.sub && ctx.sub !== 'nueva' ? fichaPorId(ctx.sub) : null;
        if (!st.edit || (f && st.seccion !== 'unidad') || !V.UNIDADES[V.idUnidad(st.edit.unidad)].modalidades.includes(el.dataset.m)) return;
        Object.assign(st.edit, { modalidad: el.dataset.m, planId: '' });
        autoPlan(st.edit);
        ctx.render();
      },
      // Obra social: «Cambiar» abre el buscador (Escape deja la que estaba); en el Génesis Directo, también «Quitar» y «Particular»
      'os-cambiar': (el, e, ctx) => { if (!ctx.state.edit) return; Object.assign(ctx.state, { osBuscando: true, osQ: '', foco: 'fi-os-q' }); ctx.render(); },
      'os-quitar': (el, e, ctx) => {
        const st = ctx.state;
        if (!st.edit) return;
        Object.assign(st.edit.laboral, { rnas_tipo: '', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '', obraSocialActual: '' });
        Object.assign(st, { osBuscando: false, osQ: '', foco: 'fi-os-q' });
        ctx.render();
      },
      'os-particular': (el, e, ctx) => {
        const st = ctx.state;
        if (!st.edit || V.modalidadDe(st.edit).aportes) return;
        Object.assign(st.edit.laboral, { rnas_tipo: 'particular', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '', obraSocialActual: '' });
        Object.assign(st, { osBuscando: false, osQ: '', foco: 'fi-os-cambiar' });
        ctx.render();
      },
      'ir-dni': () => { const x = document.getElementById('fi-sec-dni'); if (x) x.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
      'familiar-agregar': (el, e, ctx) => {
        const st = ctx.state;
        const n = st.edit.familiares.length + 1;
        const id = `fam${Date.now().toString(36)}`;
        st.edit.familiares.push({ id, vinculo: n === 1 ? 'Cónyuge' : 'Hijo/a', nombre: '', apellido: st.edit.titular.apellido || '', dni: '', nacimiento: '', edad: '' });
        st.edit.ddjj.personas[id] = { respuestas: {} };
        st.foco = idCampo(`familiares.${n - 1}.nombre`);
        ctx.render();
      },
      'familiar-quitar': (el, e, ctx) => { const st = ctx.state; const [x] = st.edit.familiares.splice(Number(el.dataset.i), 1); if (x) delete st.edit.ddjj.personas[x.id]; ctx.render(); },
      // En carga se marca para quitar y se quita al guardar (lo del legajo y lo generado, nunca)
      'doc-quitar': (el, e, ctx) => { const st = ctx.state; const id = el.dataset.id; const q = st.quitar || []; st.quitar = q.includes(id) ? q.filter((x) => x !== id) : q.concat([id]); ctx.render(); },
      'previo-quitar': (el, e, ctx) => {
        const st = ctx.state;
        const p = (st.previos || []).find((x) => x.id === el.dataset.id);
        if (!p) return;
        st.previos = st.previos.filter((x) => x !== p);
        liberar(p);
        svc().quitarPrevio(p.id).catch(() => {});
        ctx.render();
      },
      'ver-previo': (el, e, ctx) => { const p = (ctx.state.previos || []).find((x) => x.id === el.dataset.id); if (p && p.url) window.open(p.url, '_blank', 'noopener'); else ui.toast('Ese archivo todavía no se puede abrir.', 'warn'); },
      'ver-doc': async (el, e, ctx) => { const u = await svc().urlDoc(ctx.sub, el.dataset.id); if (u) window.open(u, '_blank', 'noopener'); else ui.toast('En la demostración, este documento de ejemplo no tiene archivo.', 'warn'); },
      'dni-girar': (el, e, ctx) => {
        const st = ctx.state;
        const id = el.dataset.id;
        st.dniDorso = Object.assign({}, st.dniDorso, { [id]: !(st.dniDorso || {})[id] });
        // Sin repintar, para que se vea el giro
        document.querySelectorAll('.fi-dni-carta').forEach((c) => { if (c.dataset.id === id) c.classList.toggle('is-dorso', st.dniDorso[id]); });
      },
      'clave-ver': (el, e, ctx) => { const st = ctx.state; const i = document.getElementById('fi-clave-arca'); if (i) st.claveArca = i.value; st.verClave = !st.verClave; st.foco = 'fi-clave-arca'; ctx.render(); },
      'clave-enviar': async (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        if (!f || st.enviandoClave) return undefined;
        const auto = !!st.arcaAuto;
        const i = document.getElementById('fi-clave-arca');
        const clave = auto ? '' : (i ? i.value : st.claveArca || '');
        const err = auto ? '' : V.validarClaveArca(clave);
        if (err) { ui.toast(err, 'warn'); return undefined; }
        if (!(await ui.confirm({ title: 'Enviar a Administración', message: auto ? 'Informás que el afiliado hizo la gestión en ARCA con su propia clave. No se le va a mandar el aviso de cambio de Clave Fiscal.' : 'La Clave Fiscal viaja una sola vez y se guarda cifrada (AES-256). Se destruye cuando se envía el QR de ARCA.', confirmLabel: 'Enviar' }))) return undefined;
        st.enviandoClave = true;
        ctx.render();
        try {
          await svc().claveFiscal(f.id, auto ? { autogestion: true } : { clave });
          Object.assign(st, { claveDe: null, claveArca: '', arcaAuto: false, verClave: false });
          ui.toast(auto ? 'Autogestión informada: Administración sigue con el QR de ARCA.' : 'Clave Fiscal enviada cifrada: Administración sigue con el QR de ARCA.');
        } catch (er) { ui.toast(er.message, 'warn'); }
        st.enviandoClave = false;
        ctx.render();
        return undefined;
      },
      'ddjj-persona': (el, e, ctx) => { ctx.state.ddjjPersona = el.dataset.persona; ctx.render(); },
      'ddjj-todo-no': (el, e, ctx) => {
        const dj = ctx.state.edit.ddjj;
        const p = (dj.personas[el.dataset.persona] = dj.personas[el.dataset.persona] || { respuestas: {} });
        p.respuestas = p.respuestas || {};
        V.PREGUNTAS_DDJJ.forEach((q) => { if (!p.respuestas[q.id] || typeof p.respuestas[q.id].si !== 'boolean') p.respuestas[q.id] = { si: false, detalle: '' }; });
        ctx.render();
      },
      /* Interno */
      tomar: (el, e, ctx) => accion(ctx, 'tomar', {}, 'La tomaste.'),
      // Medio de pago (solo Génesis, con la Ficha Aprobada): enlace seguro al afiliado y adhesión, simulados
      'pago-enlace': async (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f) return undefined;
        const ad = V.adhesionPago(f);
        if (!ad.puedeEnviar) return undefined;
        const m = V.mensajeEnlacePago(f);
        const canales = V.canalesTexto([f.titular && f.titular.celular ? 'whatsapp' : '', f.titular && f.titular.email ? 'email' : '', 'app'].filter(Boolean));
        if (!(await ui.confirm({ title: ad.enviado ? 'Reenviar el enlace seguro' : 'Enviar el enlace seguro', message: `${esc(`Simulado: todavía no hay una pasarela de pago conectada, así que no sale ningún mensaje. Saldría por ${canales}:`)}<br><br>«${esc(m.texto)}»`, confirmLabel: ad.enviado ? 'Reenviar' : 'Enviar' }))) return undefined;
        return accion(ctx, 'enlace-pago', {}, `Enlace seguro ${ad.enviado ? 'reenviado' : 'enviado'} al afiliado (simulado) por ${canales}.`);
      },
      'pago-adhesion': (el, e, ctx) => accion(ctx, 'adhesion-pago', {}, 'Medio de pago adherido (simulado).'),
      predictamen: (el, e, ctx) => accion(ctx, 'predictamen', {}, 'Pre-dictamen actualizado.'),
      'ingreso-aprobar': (el, e, ctx) => { const ck = Object.assign({}, ctx.state.ck); delete ck.id; return accion(ctx, 'fase1', { resultado: 'aprobar', checklist: ck }, `Revisión administrativa aprobada: «Documentación aprobada por: ${yoNombre()}».`); },
      observar: (el, e, ctx) => modalMotivo(ctx, 'observada'),
      // Observada: la administrativa cambia lo que el broker puede corregir
      'permisos-editar': (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f || f.estado !== 'observada') return;
        ui.modal({ title: 'Qué puede corregir el broker', size: 'narrow', sub: `${esc(f.numero)} · Observada: ${esc((f.observacion || {}).motivo || '')}`, body: casillasPermisos(f, V.permisosObservacion(f)), submitLabel: 'Guardar',
          onMount: (d, form) => engancharPermisos(form, f),
          onSubmit: (v) => accion(ctx, 'permisos', { permisos: v.permisos || [] }, 'Listo: el broker ve en su tablero lo que puede corregir.') });
      },
      // Aporte mínimo PMO: lo cambian solo Comercial y ventas y Dirección
      'aporte-minimo': (el, e, ctx) => {
        if (!V.ajustaAporteMinimo({ rol: datos.rol })) return;
        const a = V.aporteMinimoPmo(datos.db);
        const hist = a.historial.slice(-5).reverse();
        // Se escribe como se lee («17.000»): el monto viaja como texto y lo interpreta el núcleo (un campo
        // numérico del navegador leería «17.000» como 17)
        const sinSigno = (n) => V.pesos(n).replace(/^\$\s*/, '');
        ui.modal({ title: 'Aporte mínimo PMO', size: 'narrow', submitLabel: 'Guardar',
          sub: 'Rige para el Plan Único de Care Salud y el PMO de Celius y de MyC. Con un aporte per cápita menor, el broker no puede enviar la Ficha como PMO.',
          body: `${ui.form([{ name: 'monto', label: 'Aporte mínimo por cápita ($)', type: 'text', cls: 'num', required: true, value: sinSigno(a.monto), placeholder: '17.000', attrs: 'inputmode="decimal" autocomplete="off" data-monto-minimo', hint: a.actualizadoEn ? `Último cambio: ${esc((a.actualizadoPor || {}).nombre || '—')} · ${fechaHora(a.actualizadoEn)}` : `Valor por defecto: ${V.pesos(V.APORTE_MINIMO_PMO)}.` }])}
            <p class="small fi-minimo-vista" data-minimo-vista aria-live="polite"></p>
            ${hist.length ? `<ul class="fi-ajuste-hist">${hist.map((x) => `<li>${V.pesos(x.anterior)} → <strong>${V.pesos(x.monto)}</strong> · ${esc((x.por || {}).nombre || '—')} · ${fechaHora(x.en)}</li>`).join('')}</ul>` : ''}`,
          // Muestra cómo queda el monto mientras se escribe, para que se vea si se interpretó bien
          onMount: (d) => {
            const inp = d.querySelector('[data-monto-minimo]');
            const vista = d.querySelector('[data-minimo-vista]');
            if (!inp || !vista) return;
            const pintar = () => {
              const n = V.leerPesos(inp.value);
              // Se redondea al peso, como al guardar
              const r = Math.round(n);
              let txt = '';
              let tono = 'muted';
              if (!String(inp.value).trim() || !Number.isFinite(n) || n <= 0) txt = 'Escribí el monto en pesos, por ejemplo 17.000.';
              else if (r < V.APORTE_MINIMO_PISO) { txt = `${V.pesos(r)} es menos de ${V.pesos(V.APORTE_MINIMO_PISO)}: revisá el monto.`; tono = 'warn'; }
              else if (r > 10000000) { txt = 'El monto es demasiado alto.'; tono = 'warn'; }
              else {
                const grande = r > a.monto * 1.5 || r < a.monto / 1.5;
                txt = `Queda en <strong>${V.pesos(r)}</strong> por cápita${r !== a.monto ? ` (antes, ${V.pesos(a.monto)})` : ' (sin cambios)'}.${grande ? ' Es un cambio grande: revisalo antes de guardar.' : ''}`;
                if (grande) tono = 'warn';
              }
              vista.innerHTML = txt;
              vista.classList.toggle('is-warn', tono === 'warn');
              vista.classList.toggle('muted', tono === 'muted');
            };
            inp.addEventListener('input', pintar);
            pintar();
          },
          onSubmit: (v) => {
            // Si el monto no sirve, la ventana queda abierta para corregirlo
            let r;
            try { r = V.validarAporteMinimo(v.monto); } catch (err) { ui.toast(err.message, 'warn'); return false; }
            // El mismo monto no es un cambio: no se guarda ni queda en el historial. Lo decide el servidor, que
            // tiene el valor vigente (el de esta pantalla puede estar atrasado si otro lo cambió recién)
            svc().aporteMinimo(v.monto).then((x) => {
              if (x && x.sinCambios) ui.toast(`No hubo cambios: el aporte mínimo sigue en ${V.pesos(x.aporteMinimo && x.aporteMinimo.monto ? x.aporteMinimo.monto : r)}.`);
              else ui.toast('Aporte mínimo PMO actualizado.');
              ctx.render();
            }, (err) => ui.toast(err.message, 'warn'));
            return undefined;
          } });
      },
      rechazar: (el, e, ctx) => modalMotivo(ctx, 'rechazada'),
      desistir: (el, e, ctx) => ui.modal({ title: 'Marcar como desistida', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), onSubmit: (v) => accion(ctx, 'desistir', v, 'Desistida.') }),
      'telefonica-conforme': (el, e, ctx) => accion(ctx, 'telefonica', datosTelefonica(ctx.state, 'conforme'), 'Validación telefónica conforme.'),
      'telefonica-no': (el, e, ctx) => {
        const b = datosTelefonica(ctx.state, 'no_conforme');
        const f = fichaPorId(ctx.sub);
        ui.modal({ title: 'Auditoría telefónica no conforme', sub: `La Ficha queda Observada con el motivo «${esc((V.motivoPorCodigo(datos.db, 'telefonica_no_conforme') || {}).texto || 'Auditoría telefónica no conforme')}».`, size: 'narrow', body: `${ui.form([{ name: 'comentarioBroker', label: 'Comentario para el broker (opcional)', type: 'textarea', hint: `Si lo dejás vacío, ve: «${esc(V.AVISO_SIN_COMENTARIO)}»` }])}${f ? casillasPermisos(f, []) : ''}`, submitLabel: 'Registrar', onMount: f ? (d, form) => engancharPermisos(form, f) : null, onSubmit: (v) => accion(ctx, 'telefonica', Object.assign(b, v, { permisos: v.permisos || [] }), 'Registrada como no conforme: el broker recibió el aviso.') });
      },
      // «4. Cierre y emisión de QR»: Administración pide la Clave Fiscal al broker (aviso al tablero y al chat)
      'solicitar-clave': (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f) return undefined;
        if (V.estadoArca(f) === 'no_solicitada') {
          const comentario = (document.getElementById('fi-clave-coment') || {}).value || '';
          return accion(ctx, 'solicitar-clave', { comentario }, 'Clave Fiscal solicitada: el broker recibió el aviso en su tablero y en el chat.');
        }
        const conClave = !!(f.arca && f.arca.tieneClave);
        ui.modal({ title: 'Volver a pedir la Clave Fiscal', size: 'narrow', danger: conClave, submitLabel: 'Pedirla de nuevo',
          sub: conClave ? 'La clave guardada se destruye ahora (queda registrado) y el broker tiene que cargarla otra vez.' : 'El broker recibe el aviso y tiene que cargarla o volver a informar la autogestión.',
          body: ui.form([{ name: 'comentario', label: 'Motivo para el broker', required: true, type: 'textarea', placeholder: 'Ej.: la clave no funcionó en ARCA' }]),
          onSubmit: (v) => accion(ctx, 'solicitar-clave', { comentario: v.comentario }, 'Clave Fiscal pedida de nuevo: el broker recibió el aviso.') });
        return undefined;
      },
      'enviar-firma': async (el, e, ctx) => { try { const r = await svc().accion(ctx.sub, 'enviar-firma'); if (r.link) ctx.state.link = { id: ctx.sub, url: r.link }; ui.toast(r.demo ? 'Listo para firmar (demostración).' : (r.canales || []).length ? `Enviado por ${V.canalesTexto(r.canales)}.` : 'Enlace generado: copialo y mandalo al afiliado.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'copiar-link': async () => { const i = document.getElementById('fi-link'); try { await navigator.clipboard.writeText(i.value); ui.toast('Enlace copiado.'); } catch (err) { i.select(); } },
      'firma-demo': (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        firmaAfiliadoModal(f, async (b) => {
          await svc().accion(ctx.sub, 'firma-afiliado-demo', Object.assign(b, { dispositivo: { plataforma: navigator.platform, pantalla: `${screen.width}x${screen.height}`, idioma: navigator.language, zona: Intl.DateTimeFormat().resolvedOptions().timeZone, tactil: 'ontouchstart' in window } }));
          ui.toast('Firmó el afiliado: el hash volvió a la Ficha.');
          ctx.render();
        });
      },
      'firmar-auditora': async (el, e, ctx) => {
        const nota = (document.getElementById('fi-nota-aud') || {}).value || '';
        if (!(await asegurarClave())) return;
        pedirPin('Sello de la auditora', 'Firmás el hash del contenido de la Ficha, encadenado con las firmas anteriores.', (pin) => accion(ctx, 'firmar', { pin, nota }, 'Sello estampado: pasa al Médico Auditor.'));
      },
      'firmar-medico': async (el, e, ctx) => {
        const dictamen = (document.getElementById('fi-dictamen') || {}).value || '';
        const notas = (document.getElementById('fi-notas-med') || {}).value || '';
        if (!dictamen) { ui.toast('Elegí el dictamen.', 'warn'); return; }
        if (!(await asegurarClave())) return;
        pedirPin('Aprobación del Médico Auditor', 'Tu dictamen queda dentro del hash firmado.', (pin) => accion(ctx, 'firmar', { pin, dictamen, notas }, 'Aprobada por el Médico Auditor: vuelve a Administración.'));
      },
      override: async (el, e, ctx) => {
        if (!(await asegurarClave())) return;
        const f = fichaPorId(ctx.sub);
        const decl = V.patologiasDeclaradas(f);
        const yo = (datos.usuario || {}).nombre || 'el Administrador Principal';
        ui.modal({
          title: 'Override gerencial', danger: false, submitLabel: 'Aprobar con override',
          sub: `Aprobás en lugar del Médico Auditor. Se estampa un hash criptográfico a nombre de ${esc(yo)} (Administrador Principal) y queda en la cadena de firmas y en el registro de auditoría.`,
          body: `${decl.length ? `<div class="fi-alerta is-amarillo mb">${icon('alert', 'i-sm')}<div><strong>La DDJJ declara:</strong> ${decl.map((x) => `${esc(x.quien)}: ${esc(x.que)}`).join(' · ')}</div></div>` : ''}${ui.form([{ name: 'motivoId', label: 'Motivo del override', type: 'select', required: true, span: 2, options: [{ value: '', label: 'Elegí el motivo' }].concat(V.MOTIVOS_OVERRIDE.map((m) => ({ value: m.id, label: m.id === 'caso_simple' && decl.length ? `${m.texto} (no aplica: hay preexistencias)` : m.texto }))) }, { name: 'comentario', label: 'Comentario (opcional)', type: 'textarea', span: 2 }, { name: 'pin', label: 'PIN de firma', type: 'password', required: true, attrs: 'autocomplete="off" inputmode="numeric"' }])}`,
          onSubmit: (v) => (v.motivoId ? accion(ctx, 'override', v, `Override gerencial: hash a nombre de ${yo}.`) : (ui.toast('Elegí el motivo.', 'warn'), false))
        });
      },
      'reiniciar-firmas': (el, e, ctx) => ui.modal({ title: 'Reiniciar las firmas', sub: 'Se anulan todas las firmas de esta Ficha (quedan registradas) y vuelve a la primera etapa de firma.', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), submitLabel: 'Reiniciar', danger: true, onSubmit: (v) => accion(ctx, 'reiniciar-firmas', v, 'Firmas reiniciadas.') }),
      verificar: async (el, e, ctx) => { try { ctx.state.verificacion = { id: ctx.sub, datos: await svc().verificar(ctx.sub) }; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'ver-clave': (el, e, ctx) => ui.modal({ title: 'Ver la Clave Fiscal de ARCA', sub: 'Queda registrado quién la vio, cuándo y para qué.', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Para qué la necesitás', required: true, placeholder: 'Ej.: cargar la opción de cambio en ARCA' }]), submitLabel: 'Ver la clave',
        onSubmit: async (v) => { try { const r = await svc().verClave(ctx.sub, v.motivo); setTimeout(() => { mostrarClave(r.clave); }, 60); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; } }),
      aprobar: async (el, e, ctx) => { if (await ui.confirm({ title: 'Cierre definitivo', message: 'Se da de alta en el Padrón de Afiliados Activos, se emiten las credenciales y la comisión pasa a la cola de liquidación.', confirmLabel: 'Cerrar y aprobar' })) accion(ctx, 'aprobar', {}, 'Aprobada: padrón, credenciales y comisiones.'); },
      'motivo-agregar': (el, e, ctx) => ui.modal({ title: `Nuevo motivo · ${V.TIPOS_MOTIVO[el.dataset.tipo]}`, size: 'narrow', body: ui.form([{ name: 'texto', label: 'Motivo', required: true, attrs: 'maxlength="140"' }]), submitLabel: 'Agregar',
        onSubmit: async (v) => { try { await svc().crearMotivo({ tipo: el.dataset.tipo, texto: v.texto }); ui.toast('Motivo agregado.'); recargarMotivos(ctx); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; } }),
      'motivo-editar': (el, e, ctx) => {
        const m = motivosDe(ctx.state, null, true).find((x) => x.id === el.dataset.id);
        if (!m) return;
        ui.modal({ title: 'Editar motivo', sub: m.codigo ? 'El sistema lo usa solo (por ejemplo, en la auditoría telefónica no conforme): podés cambiar el texto.' : '', size: 'narrow', body: ui.form([{ name: 'texto', label: 'Motivo', required: true, attrs: 'maxlength="140"' }, { name: 'activo', label: 'Activo (aparece en el desplegable)', type: 'checkbox' }], { texto: m.texto, activo: m.activo !== false }), submitLabel: 'Guardar',
          onSubmit: async (v) => { try { await svc().editarMotivo(m.id, { texto: v.texto, activo: !!v.activo, orden: m.orden }); ui.toast('Motivo actualizado.'); recargarMotivos(ctx); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; } });
      },
      'motivo-mover': async (el, e, ctx) => {
        const m = motivosDe(ctx.state, null, true).find((x) => x.id === el.dataset.id);
        if (!m) return;
        const l = motivosDe(ctx.state, m.tipo, true);
        const i = l.indexOf(m);
        const otro = l[i + Number(el.dataset.d)];
        if (!otro) return;
        // Ordenes consecutivos para poder intercambiarlos
        const orden = l.map((x, k) => k);
        orden[i] = i + Number(el.dataset.d);
        orden[i + Number(el.dataset.d)] = i;
        for (let k = 0; k < l.length; k++) if (Number(l[k].orden) !== orden[k]) await cambiarMotivo(ctx, l[k].id, { orden: orden[k] });
        recargarMotivos(ctx);
      },
      preguntar: async (el, e, ctx) => {
        const st = ctx.state;
        const q = document.getElementById('fi-q').value.trim();
        if (q.length < 5) return ui.toast('Escribí la pregunta.', 'warn');
        Object.assign(st, { preguntando: true, ultimaPregunta: q });
        ctx.render();
        try { st.respuesta = await svc().preguntar(q); } catch (err) { ui.toast(err.message, 'warn'); }
        st.preguntando = false;
        ctx.render();
        return undefined;
      },
      sugerencia: (el, e, ctx) => { document.getElementById('fi-q').value = el.dataset.q; SALUD.vistas.fichas.acciones.preguntar(el, e, ctx); },
      'normativa-agregar': (el, e, ctx) => ui.modal({ title: 'Agregar a la base normativa', sub: 'Pegá el texto oficial (ley, resolución, circular) o el manual. Se divide en fragmentos para la búsqueda.', size: 'wide', body: ui.form([{ name: 'titulo', label: 'Título', required: true }, { name: 'fuente', label: 'Fuente', placeholder: 'Boletín Oficial, InfoLEG, SSS, manual interno…' }, { name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'ley', label: 'Ley' }, { value: 'resolucion', label: 'Resolución' }, { value: 'circular', label: 'Circular' }, { value: 'manual', label: 'Manual interno' }] }, { name: 'texto', label: 'Texto', type: 'textarea', span: 2, required: true, attrs: 'rows="10"' }]), onSubmit: async (v) => { try { await svc().agregarNormativa(v); ctx.state.normativa = null; ui.toast('Agregado a la base.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; } }),
      'normativa-quitar': async (el, e, ctx) => { if (await ui.confirm({ title: 'Quitar de la base', message: 'Deja de usarse en las respuestas.', confirmLabel: 'Quitar' })) { await svc().quitarNormativa(el.dataset.id); ctx.state.normativa = null; ctx.render(); } },
      reintentar: async (el, e, ctx) => { try { await svc().reintentar(el.dataset.id); ctx.state.recargarEventos = true; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } }
    },
    cambios: {
      tel: (el, e, ctx) => { const t = ctx.state.tel; if (!t) return; if (el.type === 'checkbox') t.ck[el.dataset.k] = el.checked; else t[el.dataset.k] = el.value; },
      'tel-origen': (el, e, ctx) => { const t = ctx.state.tel; if (!t) return; t.origen = el.value === 'broker' ? 'broker' : 'interna'; ctx.render(); },
      campo: (el, e, ctx) => {
        const st = ctx.state;
        if (!st.edit) return;
        const r = el.dataset.ruta;
        const ruta = r.split('.');
        let o = st.edit;
        ruta.slice(0, -1).forEach((k) => { if (o[k] == null) o[k] = {}; o = o[k]; });
        o[ruta[ruta.length - 1]] = el.value;
        // La edad no se tipea: sale de la fecha de nacimiento
        if (/^(titular|familiares\.\d+)\.nacimiento$/.test(r)) o.edad = V.edadGuardada(el.value, h.hoy());
        if (r === 'titular.pais') {
          const t = st.edit.titular;
          if (!String(el.value || '').trim()) t.pais = V.PAIS_DEFECTO;
          // En la Argentina, la provincia sale de la lista
          if (V.esArgentina(t.pais) && t.provincia && !V.PROVINCIAS.includes(t.provincia)) t.provincia = '';
        }
        if (/^(titular\.(dni|cuit)|familiares\.\d+\.dni)$/.test(r)) verificarIdentidad(ctx);
        ctx.render();
      },
      unidad: (el, e, ctx) => {
        const x = ctx.state.edit;
        x.unidad = el.value;
        const mods = V.UNIDADES[el.value].modalidades;
        if (!mods.includes(x.modalidad)) x.modalidad = mods.includes('hibrido') ? 'hibrido' : mods[0];
        autoPlan(x);
        ctx.render();
      },
      modalidad: (el, e, ctx) => { const x = ctx.state.edit; x.modalidad = el.value; x.planId = ''; autoPlan(x); ctx.render(); },
      'ddjj-resp': (el, e, ctx) => {
        const st = ctx.state;
        const dj = st.edit.ddjj;
        const p = (dj.personas[el.dataset.persona] = dj.personas[el.dataset.persona] || { respuestas: {} });
        p.respuestas = p.respuestas || {};
        const si = el.value === 'si';
        p.respuestas[el.dataset.q] = { si, detalle: si ? (p.respuestas[el.dataset.q] || {}).detalle || '' : '' };
        if (si) st.foco = `dj-${el.dataset.persona}-${el.dataset.q}-det`;
        ctx.render();
      },
      'ddjj-det': (el, e, ctx) => { const p = ctx.state.edit.ddjj.personas[el.dataset.persona]; if (p && p.respuestas && p.respuestas[el.dataset.q]) p.respuestas[el.dataset.q].detalle = el.value; ctx.render(); },
      'ddjj-obs': (el, e, ctx) => { ctx.state.edit.ddjj.observaciones = el.value; },
      'ddjj-completa': (el, e, ctx) => { ctx.state.edit.ddjj.completada = el.checked; ctx.render(); },
      'arca-auto': (el, e, ctx) => { const st = ctx.state; st.arcaAuto = el.checked; if (el.checked) Object.assign(st, { claveArca: '', verClave: false }); ctx.render(); },
      /** Subida directa: el legajo del equipo (el broker, una vez enviada, solo corrige lo habilitado desde el formulario). */
      subir: async (el, e, ctx) => {
        const st = ctx.state;
        const archivo = el.files && el.files[0];
        if (!archivo) return;
        el.value = '';
        const tipo = el.dataset.tipo;
        const mal = await controlVideo(tipo, archivo);
        if (mal) { ui.toast(mal, 'warn'); return; }
        const id = ctx.sub;
        st.subiendo = { tipo, pct: 0 };
        ctx.render();
        let ultimo = 0;
        try {
          const r = await svc().subir(id, tipo, archivo, (p) => { if (p - ultimo > 0.05 || p === 1) { ultimo = p; st.subiendo = { tipo, pct: p }; ctx.render(); } });
          ui.toast(`${V.TIPOS_DOC[tipo].nombre}: subido.`);
          if (r && r.qr) avisoQr(r.qr, fichaPorId(id));
        } catch (err) { ui.toast(err.message, 'warn'); }
        st.subiendo = null;
        ctx.render();
      },
      /** Formulario del broker: el archivo queda en espera (el DNI, ya leído por la IA) y se adjunta al guardar. */
      'previo-subir': async (el, e, ctx) => {
        const st = ctx.state;
        const archivo = el.files && el.files[0];
        if (!archivo) return;
        el.value = '';
        const tipo = el.dataset.tipo;
        const mal = await controlVideo(tipo, archivo);
        if (mal) { ui.toast(mal, 'warn'); return; }
        const de = st.formDe;
        const sec = st.seccion;
        st.subiendo = { tipo, pct: 0 };
        ctx.render();
        let ultimo = 0;
        try {
          const p = await svc().subirPrevio(tipo, archivo, (x) => { if (x - ultimo > 0.05 || x === 1) { ultimo = x; st.subiendo = { tipo, pct: x }; ctx.render(); } });
          if (st.formDe !== de || st.seccion !== sec) { svc().quitarPrevio(p.id).catch(() => {}); st.subiendo = null; return; }
          p.url = URL.createObjectURL(archivo);
          // DNI, CODEM, CDIL y certificación negativa: el nuevo reemplaza al que estaba en espera
          const antes = (st.previos || []).filter((x) => UNICO_DOC.includes(tipo) && x.tipo === tipo);
          antes.forEach((x) => { liberar(x); svc().quitarPrevio(x.id).catch(() => {}); });
          st.previos = (st.previos || []).filter((x) => !antes.includes(x)).concat([p]);
          if (/^dni_/.test(tipo)) st.dniDorso = Object.assign({}, st.dniDorso, { [de]: tipo === 'dni_dorso' });
          ui.toast(`${V.TIPOS_DOC[tipo].nombre}: listo.${p.estadoLectura === 'pendiente' ? ' La IA lo está leyendo…' : ''}${de === 'nueva' || st.seccion ? ' Se adjunta al guardar.' : ''}`);
        } catch (err) { ui.toast(err.message, 'warn'); }
        st.subiendo = null;
        ctx.render();
      },
      check: (el, e, ctx) => { const f = fichaPorId(ctx.sub); if (f) { ckDe(ctx.state, f)[el.dataset.k] = el.checked; ctx.render(); } },
      grupo: (el, e, ctx) => { ctx.state.grupo = el.value; ctx.render(); },
      'unidad-f': (el, e, ctx) => { ctx.state.unidad = el.value; ctx.render(); },
      turno: (el, e, ctx) => { ctx.state.turno = el.value; ctx.render(); },
      mias: (el, e, ctx) => { ctx.state.mias = el.checked; ctx.render(); },
      'solo-demoradas': (el, e, ctx) => { ctx.state.soloDemoradas = el.checked; ctx.render(); },
      qln: (el, e, ctx) => { ctx.state.qln = el.value; ctx.render(); },
      'motivo-activo': async (el, e, ctx) => { await cambiarMotivo(ctx, el.dataset.id, { activo: el.checked }); recargarMotivos(ctx); }
    },
    entradas: {
      buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); },
      // Una entrada por campo: la demora del despachador es por nombre y no se pisan entre sí
      'tel-dur': (el, e, ctx) => { if (ctx.state.tel) ctx.state.tel.dur = el.value; },
      'tel-notas': (el, e, ctx) => { if (ctx.state.tel) ctx.state.tel.notas = el.value; },
      // La edad se actualiza mientras se escribe la fecha de nacimiento (sin repintar el formulario)
      nacimiento: (el) => {
        const o = document.getElementById(el.dataset.edad || '');
        if (!o) return;
        const ed = V.edadGuardada(el.value, h.hoy());
        o.textContent = ed === '' ? '—' : edadTexto(ed);
        o.classList.toggle('is-vacio', ed === '');
      },
      // La Clave Fiscal no se repinta en cada tecla: se valida en el lugar
      'clave-arca': (el, e, ctx) => {
        const st = ctx.state;
        st.claveArca = el.value;
        const err = el.value ? V.validarClaveArca(el.value) : '';
        const hint = document.getElementById('fi-clave-hint');
        if (hint) { hint.textContent = err || CLAVE_AYUDA; hint.classList.toggle('neg', !!err); }
        if (err) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
        const b = document.getElementById('fi-clave-enviar');
        if (b) b.disabled = !!st.enviandoClave || !(st.arcaAuto || (el.value && !err));
      }
    }
  };

  /** Nueva Ficha: crea el borrador con lo que está en espera (DNI y documentación) y, si se pidió, la envía a Auditoría. */
  async function crear(ctx, { enviar }) {
    const st = ctx.state;
    if (st.guardando || st.subiendo) return undefined;
    const sobra = sobrantes(st, null);
    if (sobra.length) { ui.toast(avisoSobrantes(sobra)[0], 'warn'); return undefined; }
    if (enviar && !(await ui.confirm({ title: 'Enviar a Auditoría', message: 'Se guarda y se envía. Una vez enviada no se puede editar: si Auditoría la observa, vas a poder corregir lo que pida.', confirmLabel: 'Enviar' }))) return undefined;
    st.guardando = true;
    ctx.render();
    const previos = (st.previos || []).slice();
    let f = null;
    try {
      const r = await svc().crear(Object.assign({}, st.edit, { previos: previos.map((p) => p.id) }));
      f = r.ficha;
    } catch (err) { st.guardando = false; ui.toast(err.message, 'warn'); ctx.render(); return undefined; }
    // Las fotos en espera ya son documentos de la Ficha (mismo id): se siguen viendo sin volver a bajarlas
    st.urls = st.urls || {};
    previos.forEach((p) => { if (p.url) st.urls[p.id] = p.url; });
    const dorso = (st.dniDorso || {}).nueva;
    st.dniDorso = Object.assign({}, st.dniDorso, { [f.id]: !!dorso, nueva: false });
    Object.assign(st, { formDe: f.id, edit: copia(f), previos: [], quitar: [], seccion: null, guardando: false });
    if (!enviar) {
      ui.toast(`Ficha ${f.numero} guardada en borrador. Queda en solo lectura: la corregís con el lápiz de cada sección.`);
      root.location.hash = `#fichas-${f.id}`;
      return undefined;
    }
    try {
      await svc().enviar(f.id);
      Object.assign(st, { formDe: null, edit: null });
      ui.toast(`Ficha ${f.numero} enviada a Auditoría. Seguila en el tablero.`);
      root.location.hash = '#fichas';
    } catch (err) {
      ui.toast(`Se guardó el borrador ${f.numero}, pero no se pudo enviar: ${err.message}`, 'warn');
      root.location.hash = `#fichas-${f.id}`;
    }
    return undefined;
  }
  /** Guarda la sección que se está editando y la vuelve a bloquear. */
  async function guardarSeccion(ctx) {
    const st = ctx.state;
    const f = fichaPorId(ctx.sub);
    const s = st.seccion;
    if (!f || !s || st.guardando || st.subiendo) return undefined;
    st.guardando = true;
    ctx.render();
    try {
      if (s === 'dni' || s === 'docs') {
        const sobra = sobrantes(st, f);
        if (sobra.length) throw new Error(avisoSobrantes(sobra)[0]);
        const previos = (st.previos || []).slice();
        const quitar = s === 'docs' ? (st.quitar || []).slice() : [];
        if (previos.length || quitar.length) {
          await svc().adjuntar(f.id, { ids: previos.map((p) => p.id), quitar });
          st.urls = st.urls || {};
          previos.forEach((p) => { if (p.url) st.urls[p.id] = p.url; });
        }
      } else {
        // Va con la sección: si Auditoría ya no la tiene habilitada, el servidor no la guarda y avisa
        await svc().guardar(f.id, Object.assign({}, st.edit, { seccion: s }));
      }
    } catch (err) {
      // Auditoría cambió lo que puede corregir mientras editaba: se trae lo vigente y, si esa sección ya no
      // está habilitada, se cierra con lo guardado. Si no, sigue editando: no se pierde lo cargado
      if (err.status === 409 && f.estado === 'observada') {
        try { await datos.recargar(); } catch (e) { /* lo trae la sincronización */ }
        const g = fichaPorId(f.id) || f;
        if (!seccionEditable(g, s)) { descartarPrevios(st); Object.assign(st, { seccion: null, quitar: [], bloqueo: '', edit: copia(g) }); }
      }
      st.guardando = false;
      ui.toast(err.message, 'warn');
      ctx.render();
      return undefined;
    }
    const g = fichaPorId(f.id) || f;
    Object.assign(st, { seccion: null, previos: [], quitar: [], guardando: false, bloqueo: '', edit: copia(g), osQ: '', osBuscando: false });
    ui.toast('Cambios guardados.');
    ctx.render();
    return undefined;
  }
  async function accion(ctx, nombreAccion, b, ok) {
    const st = ctx.state;
    let r;
    try { r = await svc().accion(ctx.sub, nombreAccion, b); } catch (err) { ui.toast(err.message, 'warn'); return false; }
    // El contrato y la DDJJ salen solos cuando la Ficha llega a esa etapa: un solo aviso
    const firma = r && r.firma && Array.isArray(r.firma.canales) ? r.firma : null;
    if (firma) {
      if (firma.link) st.link = { id: ctx.sub, url: firma.link };
      const canales = firma.canales.filter((c) => typeof c === 'string');
      const extra = firma.demo ? 'Contrato y DDJJ enviados al afiliado (en la demostración, la firma se simula).' : canales.length ? `Contrato y DDJJ enviados al afiliado por ${V.canalesTexto(canales)}.` : 'Contrato y DDJJ listos: copiá el link para el afiliado.';
      ui.toast([ok, extra].filter(Boolean).join(' '));
    } else if (ok) ui.toast(ok);
    st.verificacion = null;
    if (nombreAccion === 'telefonica') st.tel = null;
    ctx.render();
    return undefined;
  }
  /** Validación telefónica: la llamada de la auditora o la videollamada que aportó el broker. */
  function datosTelefonica(st, resultado) {
    const ck = {};
    V.GUION_TELEFONICA.forEach(([k]) => { ck[k] = !!(document.getElementById(`tel-${k}`) || {}).checked; });
    const v = (id) => (document.getElementById(id) || {}).value || '';
    const base = { resultado, checklist: ck, duracionSeg: (Number(v('tel-dur')) || 0) * 60, notas: v('tel-notas') };
    if (st.tel && st.tel.origen === 'broker') return Object.assign(base, { origen: 'broker', videoId: v('tel-video') });
    return Object.assign(base, { origen: 'interna', medio: v('tel-medio'), grabacionId: v('tel-grab') });
  }
  let espera = null;
  function verificarIdentidad(ctx) {
    clearTimeout(espera);
    espera = setTimeout(async () => {
      const e = ctx.state.edit;
      if (!e) return;
      try { const r = await svc().verificarIdentidad({ cuit: e.titular.cuit, dni: e.titular.dni, dnis: e.familiares.map((x) => x.dni) }); const antes = ctx.state.bloqueo; ctx.state.bloqueo = r.bloqueado ? r.mensaje : ''; if (antes !== ctx.state.bloqueo) ctx.render(); } catch (err) { /* sin conexión: lo revisa el servidor al guardar */ }
    }, 350);
  }
})(window);
