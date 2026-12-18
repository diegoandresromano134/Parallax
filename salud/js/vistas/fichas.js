/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Módulo Comercial · Fichas
   ---------------------------------------------------------------------------
   Portal del broker (solo ve sus propias Fichas: el servidor las filtra):
     #fichas            Tablero de Estados: buscador por DNI o nombre, filtros por
                        color y avance en tiempo real (cada aviso del bot lo mueve)
     #fichas-nueva      carga: unidad de negocio y plan, titular (edad y fecha de
                        nacimiento validadas entre sí), DNI con visor flip 3D y
                        lectura con IA, Clave Fiscal ARCA o autogestión, grupo
                        familiar, pre-auditoría de DDJJ por integrante y documentos
     #fichas-<id>       en carga se edita · enviada: solo lectura
   Interno (Administración de Auditoría, Médico Auditor, Comercial, Dirección):
     #fichas            bandeja por estado (1 a 4) con SLA
     #fichas-<id>       acciones del estado, pre-dictamen IA (interno), DDJJ,
                        cadena de hashes (afiliado, auditora, médico u override),
                        legajo inmutable y registro de auditoría
     #fichas-demoradas · #fichas-motivos · #fichas-listanegra
     #fichas-normativa · #fichas-integraciones
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon } = SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.ventas;
  const esc = h.esc;
  const svc = () => SALUD.fichasServicio;
  const M = () => SALUD.modelo;
  const TABS = ['demoradas', 'motivos', 'listanegra', 'normativa', 'integraciones', 'nueva'];
  const esBroker = () => !!(M().rolDe(datos.rol) || {}).broker;
  const esAuditora = () => !!M().firmaAuditoria(datos.rol);
  const audita = () => esAuditora() || datos.rol === 'admin';
  const esMedico = () => !!M().firmaMedica(datos.rol);
  const esAdminPrincipal = () => !!M().firmaOverride(datos.rol);
  const TZ = 'America/Argentina/Buenos_Aires';
  const fechaHora = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—');
  const nombre = (p) => [p && p.nombre, p && p.apellido].filter(Boolean).join(' ');
  const plata = (n) => h.$$(n || 0);
  const estadoDe = (id) => V.ESTADOS[id] || V.ESTADOS.borrador;
  const chipEstado = (id, broker = esBroker()) => { const e = estadoDe(id); return `<span class="fi-chip is-${e.color}">${esc(broker ? e.broker : e.nombre)}</span>`; };
  const chip = (f) => chipEstado(f.estado);
  const punto = (s) => `<span class="fi-punto is-${esc(s || 'gris')}" title="Pre-dictamen: ${esc(s || 'sin datos')}"></span>`;
  const accept = (tipo) => (V.TIPOS_DOC[tipo] && V.TIPOS_DOC[tipo].multimedia ? 'audio/*,video/*' : 'application/pdf,image/*');
  const fichaPorId = (id) => datos.all('fichas').find((x) => x.id === id);
  const horasTxt = (x) => (x >= 48 ? `${Math.round(x / 24)} días` : x >= 1 ? `${Math.round(x)} h` : `${Math.max(1, Math.round(x * 60))} min`);
  const cap = (n) => `${n} ${n === 1 ? 'cápita' : 'cápitas'}`;
  const fechaVer = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? h.fecha(v) : v);
  const rolNombre = (r) => ((M().rolDe(r) || {}).nombre || r || '');
  const DESTINOS = { 'interno:padron': 'Padrón de Afiliados Activos', 'interno:credenciales': 'Módulo de Credenciales', 'interno:comisiones': 'Liquidación de Comisiones', 'interno:contable': 'Comisión' };
  const volver = (txt) => `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} ${txt}</a>`;
  const boton = (accion, txt, ic, clase = '', extra = '') => `<button class="btn btn-sm ${clase}" data-action="${accion}"${extra}>${icon(ic, 'i-sm')} ${txt}</button>`;

  /* ---------- Piezas comunes ---------- */
  function stepper(f, { compacto = false } = {}) {
    const pasos = V.stepper(f);
    const cerrada = V.esRechazada(f) || f.estado === 'desistida';
    return `<ol class="fi-stepper${cerrada ? ' is-cerrada' : ''}${compacto ? ' is-compacto' : ''}" aria-label="Avance de la Ficha">${pasos.map((p, i) => `<li class="is-${p.estado}" title="${i ? `Estado ${i} · ` : ''}${esc(p.nombre)}"><span class="fi-paso">${p.estado === 'hecha' ? icon('check', 'i-sm') : i || icon('edit', 'i-sm')}</span><span class="fi-paso-nombre">${i ? `<small>Estado ${i}</small>` : ''}${esc(p.nombre)}</span></li>`).join('')}</ol>
      ${cerrada && !compacto ? `<p class="fi-cierre is-${estadoDe(f.estado).color}">${icon('lock', 'i-sm')} ${esc(estadoDe(f.estado).broker)}</p>` : ''}`;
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
    return `<div class="fi-alerta is-${rojo ? 'rojo' : 'amarillo'} mb">${icon(rojo ? 'lock' : 'alert', 'i-sm')}<div><strong>${rojo ? 'Rechazada' : 'Observada'}</strong><dl class="fi-motivo-dl"><dt>Motivo</dt><dd>${esc(m.motivo)}</dd><dt>Detalle</dt><dd class="${m.comentario ? '' : 'muted'}">${esc(m.detalle)}</dd></dl>${!broker && reg && reg.por ? `<span class="sub-line">${esc(reg.por.nombre)} · ${fechaHora(reg.en)}</span>` : ''}</div></div>`;
  }
  const LECTURA = { pendiente: 'Leyendo con IA…', leido: 'Leído', sin_ia: 'Sin IA: lo revisa Auditoría', error: 'No se pudo leer: subí una foto más nítida', formato: 'Formato no legible por la IA' };
  function estadoLectura(d) {
    if (!d) return '';
    const e = d.estadoLectura || 'sin_ia';
    return `<span class="fi-lectura is-${esc(e)}">${e === 'pendiente' ? '<span class="fi-girando" aria-hidden="true"></span>' : ''}${esc(LECTURA[e] || 'Sin leer')}${e === 'leido' ? (d.leidoConIA ? ' por IA' : d.lecturaDemo ? ' (simulado)' : '') : ''}</span>`;
  }

  /* ---------- Documentación y legajo ---------- */
  function documentos(st, f, { subir = () => false, interno = false, quitar = false, excluir = [], titulo = 'Documentación' } = {}) {
    const req = V.requeridos(f);
    const extra = interno ? ['ddjj', 'cert_negativa', 'grabacion_auditoria', 'comprobante_traspaso', 'otro'] : ['ddjj', 'cert_negativa', 'otro'];
    const tipos = [...new Set(req.concat(extra))].filter((t) => !excluir.includes(t) && V.TIPOS_DOC[t]);
    const docs = (f.documentos || []).filter((d) => !d.eliminado && (interno || !d.interno));
    const tam = (d) => (d.tamano ? `${(d.tamano / 1048576).toFixed(d.tamano > 1048576 ? 1 : 2)} MB` : '');
    const candado = (d) => (V.esPermanente(d) || d.permanente ? ` <span class="fi-candado" title="Queda en el legajo: nadie lo puede borrar ni sobrescribir">${icon('lock', 'i-sm')} legajo</span>` : '');
    const fila = (tipo) => {
      const ds = docs.filter((d) => d.tipo === tipo);
      const ok = ds.some(V.vigente);
      const sub = st.subiendo && st.subiendo.tipo === tipo ? `<span class="fi-progreso"><span style="width:${Math.round(st.subiendo.pct * 100)}%"></span></span>` : '';
      return `<li class="${ok ? 'is-ok' : req.includes(tipo) ? 'is-falta' : ''}"><div class="fi-doc-tipo">${ok ? icon('check-circle', 'i-sm') : req.includes(tipo) ? icon('alert', 'i-sm') : icon('file', 'i-sm')} <strong>${esc(V.TIPOS_DOC[tipo].nombre)}</strong>${req.includes(tipo) ? '' : ' <span class="muted small">(opcional)</span>'}</div>
        <div class="fi-doc-lista">${ds.map((d) => `<span class="fi-doc${V.vigente(d) ? '' : ' is-anterior'}"><button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button> <span class="muted small">${tam(d)}${V.vigente(d) ? '' : ' · versión anterior'}${d.estadoLectura && (interno || /^dni/.test(d.tipo)) ? ` · ${esc(LECTURA[d.estadoLectura] || '')}` : ''}</span>${candado(d)}${quitar && f.estado === 'borrador' && !d.generado && !V.esPermanente(d) && V.vigente(d) ? ` <button class="btn btn-xs btn-ghost" data-action="quitar-doc" data-id="${esc(d.id)}" aria-label="Quitar ${esc(d.nombre)}">${icon('x', 'i-sm')}</button>` : ''}</span>`).join('')}${sub}</div>
        ${subir(tipo) ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} Subir<input type="file" hidden accept="${accept(tipo)}" data-change="subir" data-tipo="${tipo}"></label>` : '<span></span>'}</li>`;
    };
    const generados = docs.filter((d) => d.generado || (/^evidencia/.test(d.tipo) && interno));
    return h.tarjeta({ titulo, ic: 'paperclip', sub: interno ? 'Las grabaciones de la auditoría telefónica, los contratos, las DDJJ y el QR quedan en el legajo: nadie los puede borrar ni sobrescribir (las versiones nuevas se suman).' : 'CODEM, sábanas de aportes, partidas, CDIL, certificación negativa y audios o videos de respaldo (hasta 600 MB).', cuerpo: `<ul class="fi-docs">${tipos.map(fila).join('')}</ul>${generados.length ? `<p class="small mt"><strong>Generados por el sistema:</strong> ${generados.map((d) => `<button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button>${candado(d)}`).join(' · ')}</p>` : ''}` });
  }

  /* ---------- DNI: visor flip 3D y cruce con lo que cargó el broker ---------- */
  function cruceVivo(st, f) {
    const lec = V.lecturasDe(f);
    const frente = lec.dni_frente || lec.dni;
    if (!(frente || lec.dni_dorso)) return f.cruceDni || null;
    const base = st.edit && st.editId === f.id ? Object.assign({}, f, st.edit) : f;
    return V.cruceDni(base, frente, lec.dni_dorso, h.hoy());
  }
  function caraDni(st, d, lado, c) {
    if (!d) return `<div class="fi-dni-vacio">${icon('id-card')}<strong>Falta el ${lado}</strong><span>Foto nítida, sin reflejos y con los cuatro bordes.</span></div>`;
    const url = (st.urls || {})[d.id];
    if (url && /^image\//.test(d.mime || '')) return `<img src="${esc(url)}" alt="DNI del titular · ${lado}" draggable="false">`;
    if (url) return `<div class="fi-dni-vacio">${icon('file')}<strong>${esc(d.nombre)}</strong><span>Es un PDF: abrilo desde la lista de documentos.</span></div>`;
    // Ficha de ejemplo sin archivo: tarjeta con lo que se leyó del DNI
    const lec = d.lectura || {};
    const item = (k) => (((c && c.items) || []).find((x) => x.campo === k) || {}).leido;
    const v = (k) => esc(fechaVer(lec[k] || item(k) || '—'));
    if (lado === 'frente') {
      return `<div class="fi-dni-ej"><header><span>DNI · frente</span><small>Ejemplo sin foto</small></header><div class="fi-dni-ej-cuerpo"><span class="fi-dni-ej-foto">${icon('user')}</span><dl><dt>Apellido</dt><dd>${v('apellido')}</dd><dt>Nombre</dt><dd>${v('nombre')}</dd><dt>Nacimiento</dt><dd>${v('nacimiento')}</dd><dt>Vence</dt><dd>${v('vencimiento')}</dd></dl></div><footer class="mono">${v('dni')}</footer></div>`;
    }
    return `<div class="fi-dni-ej is-dorso"><header><span>DNI · dorso</span><small>Ejemplo sin foto</small></header><dl><dt>CUIL</dt><dd class="mono">${v('cuil')}</dd><dt>Domicilio</dt><dd>${v('domicilio')}</dd></dl><span class="fi-dni-ej-codigo" aria-hidden="true"></span></div>`;
  }
  function visorDni(st, f, { subir = false } = {}) {
    const fr = V.docsDe(f, 'dni_frente')[0] || V.docsDe(f, 'dni')[0];
    const ds = V.docsDe(f, 'dni_dorso')[0];
    const c = cruceVivo(st, f);
    const dorso = !!(st.dniDorso || {})[f.id];
    const sube = st.subiendo && /^dni_/.test(st.subiendo.tipo) ? `<span class="fi-progreso"><span style="width:${Math.round(st.subiendo.pct * 100)}%"></span></span>` : '';
    const cargar = (tipo, txt) => (subir ? `<label class="btn btn-xs">${icon('camera', 'i-sm')} ${txt}<input type="file" hidden accept="image/*,application/pdf" data-change="subir" data-tipo="${tipo}"></label>` : '');
    return `<div class="fi-dni">
      <div class="fi-dni-escena">
        <div class="fi-dni-carta${dorso ? ' is-dorso' : ''}" data-action="dni-girar" data-id="${esc(f.id)}" title="Tocá para girar el DNI">
          <div class="fi-dni-cara is-frente">${caraDni(st, fr, 'frente', c)}</div>
          <div class="fi-dni-cara is-dorso">${caraDni(st, ds, 'dorso', c)}</div>
        </div>
      </div>
      <div class="fi-dni-controles">
        <button class="btn btn-xs" data-action="dni-girar" data-id="${esc(f.id)}" aria-label="Girar el DNI para ver el ${dorso ? 'frente' : 'dorso'}">${icon('rotate', 'i-sm')} Girar</button>
        <div class="fi-dni-lado"><span>Frente</span>${estadoLectura(fr)}${cargar('dni_frente', fr ? 'Cambiar' : 'Subir el frente')}</div>
        <div class="fi-dni-lado"><span>Dorso</span>${estadoLectura(ds)}${cargar('dni_dorso', ds ? 'Cambiar' : 'Subir el dorso')}</div>
        ${sube}
      </div>
    </div>`;
  }
  function tablaCruce(c, { broker }) {
    if (!c || c.estado === 'sin_lectura') return `<p class="small muted mt-sm">${icon('sparkles', 'i-sm')} Al subir el frente y el dorso, la IA lee el DNI y lo compara con lo que ${broker ? 'cargaste' : 'cargó el broker'}.</p>`;
    const ICONO = { ok: 'check-circle', difiere: 'alert', sin_dato: 'info', sin_cargar: 'info' };
    const NOTA = { ok: 'Coincide', difiere: 'No coincide', sin_dato: 'No se leyó', sin_cargar: 'Sin cargar' };
    return `${c.discrepancias ? `<div class="fi-alerta is-amarillo mt-sm">${icon('alert', 'i-sm')}<div><strong>${c.discrepancias === 1 ? 'Hay 1 diferencia' : `Hay ${c.discrepancias} diferencias`} entre el DNI y lo que ${broker ? 'cargaste' : 'cargó el broker'}.</strong> ${broker ? 'Corregí los datos o subí una foto más nítida antes de enviarla.' : 'Revisalo antes de aprobar el Estado 1.'}</div></div>` : `<div class="fi-alerta is-verde mt-sm">${icon('check-circle', 'i-sm')}<div>El DNI leído coincide con lo cargado.</div></div>`}
      <div class="fi-tabla-scroll"><table class="fi-cruce"><thead><tr><th>Dato</th><th>${broker ? 'Cargaste' : 'Cargó el broker'}</th><th>Leído del DNI</th><th>Resultado</th></tr></thead><tbody>${c.items.map((x) => `<tr class="is-${x.estado}"><td>${esc(x.etiqueta)}</td><td>${esc(fechaVer(x.declarado) || '—')}</td><td>${esc(fechaVer(x.leido) || '—')}</td><td>${icon(ICONO[x.estado] || 'info', 'i-sm')} ${esc(x.nota || NOTA[x.estado] || '')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  /* ====================================================================
     Broker: carga de la Ficha
     ==================================================================== */
  const vacia = () => ({
    unidad: 'care', modalidad: 'hibrido', planId: '',
    titular: { nombre: '', apellido: '', dni: '', cuit: '', nacimiento: '', edad: '', nacionalidad: 'Argentina', sexo: '', email: '', celular: '', domicilio: '', localidad: '' },
    familiares: [], laboral: { cuitEmpleador: '', razonSocialEmpleador: '', aportePerCapita: '', obraSocialActual: '' },
    ddjj: { completada: false, observaciones: '', personas: { titular: { respuestas: {} } } }, medioPago: 'Débito automático', arca: { autogestion: false, clave: '' }
  });
  function copia(f) {
    const x = JSON.parse(JSON.stringify({ unidad: f.unidad || 'care', modalidad: f.modalidad, planId: f.planId, titular: f.titular, familiares: f.familiares || [], laboral: f.laboral || {}, ddjj: f.ddjj || {}, medioPago: f.medioPago || '' }));
    delete x.ddjj.afiliado;
    x.ddjj.personas = x.ddjj.personas || {};
    x.titular.edad = x.titular.edad == null ? '' : String(x.titular.edad);
    x.arca = { autogestion: !!(f.arca && f.arca.autogestion), clave: '' };
    return x;
  }
  const idCampo = (ruta) => `fi-${ruta.replace(/\./g, '-')}`;
  const valor = (o, ruta) => ruta.split('.').reduce((a, k) => (a == null ? '' : a[k]), o);
  function campo(st, ruta, etiqueta, o = {}) {
    const v = valor(st.edit, ruta);
    const attrs = `id="${idCampo(ruta)}" data-change="campo" data-ruta="${ruta}"${o.attrs ? ` ${o.attrs}` : ''}`;
    const control = o.opciones
      ? `<select class="input" ${attrs}>${o.opciones.map((x) => (typeof x === 'string' ? { value: x, label: x } : x)).map((x) => `<option value="${esc(x.value)}"${String(v) === String(x.value) ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`
      : `<input class="input" ${attrs} type="${o.tipo || 'text'}" value="${esc(v == null ? '' : v)}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${o.inputmode ? ` inputmode="${o.inputmode}"` : ''}${o.mal ? ' aria-invalid="true"' : ''}>`;
    return `<label class="field${o.ancho ? ' fi-ancho' : ''}"><span class="label">${esc(etiqueta)}</span>${control}${o.ayuda ? `<span class="hint${o.mal ? ' neg' : ''}">${o.ayuda}</span>` : ''}</label>`;
  }
  const planesDe = (x) => datos.all('planes').filter((p) => p.activo !== false && p.modalidad === x.modalidad && (!p.unidad || p.unidad === x.unidad));
  function autoPlan(x) { const ps = planesDe(x); if (!ps.some((p) => p.id === x.planId)) x.planId = ps.length === 1 ? ps[0].id : ''; }
  /** La Ficha tal como quedaría al guardar (para validar en vivo, sin mandar la clave). */
  function fusion(st, f) {
    const e = st.edit;
    const prev = (f && f.arca) || {};
    const conClave = !e.arca.autogestion && ((prev.tieneClave && !prev.autogestion) || (!!e.arca.clave && !V.validarClaveArca(e.arca.clave)));
    return Object.assign({}, f || { documentos: [] }, e, { arca: V.usaArca(e) ? { autogestion: !!e.arca.autogestion, tieneClave: conClave } : null });
  }

  function seccionUnidad(st, n) {
    const e = st.edit;
    const un = V.unidadDe(e);
    const m = V.modalidadDe(e);
    const planes = planesDe(e);
    const cot = V.cotizar(datos.db, e);
    const pl = V.plantillaContrato(e, datos.db);
    return h.tarjeta({ titulo: `${n}. Unidad de negocio y plan`, ic: 'shield', cuerpo: `
      <div class="fi-unidades" role="radiogroup" aria-label="Unidad de negocio">${Object.values(V.UNIDADES).map((u) => `<label class="fi-unidad${e.unidad === u.id ? ' is-on' : ''}"><input type="radio" name="fi-unidad" value="${u.id}" data-change="unidad"${e.unidad === u.id ? ' checked' : ''}><strong>${esc(u.nombre)}</strong><small>${u.modalidades.map((x) => esc(x === 'pmo' ? 'Contrato PMO' : V.MODALIDADES[x].corto)).join(' · ')}</small></label>`).join('')}</div>
      <div class="fi-modalidades${un.modalidades.length === 1 ? ' is-una' : ''}" role="radiogroup" aria-label="Plan de ${esc(un.nombre)}">${un.modalidades.map((id) => V.MODALIDADES[id]).map((x) => `<label class="fi-modalidad${e.modalidad === x.id ? ' is-on' : ''}"><input type="radio" name="fi-mod" value="${x.id}" data-change="modalidad"${e.modalidad === x.id ? ' checked' : ''}><strong>${esc(x.id === 'pmo' ? `Contrato PMO · ${un.nombre}` : x.corto)}</strong><span>${esc(x.descripcion)}</span><small>${esc(x.registro)} · ${[x.llamada ? 'Auditoría telefónica' : 'Sin llamada', x.contrato ? 'Contrato y DDJJ' : 'Sin contrato comercial', x.traspaso ? 'QR de ARCA' : 'Sin QR'].join(' · ')}</small></label>`).join('')}</div>
      <div class="grid grid-2 mt">${campo(st, 'planId', 'Plan', { opciones: [{ value: '', label: planes.length ? 'Elegí el plan' : 'No hay planes cargados para esta opción' }].concat(planes.map((p) => ({ value: p.id, label: p.nombre }))) })}${m.bolsillo ? campo(st, 'medioPago', 'Medio de pago de la cuota', { opciones: ['Débito automático', 'Tarjeta de crédito', 'Transferencia'] }) : ''}</div>
      <p class="fi-recorrido">${icon('arrow-right', 'i-sm')} <span><strong>Recorrido:</strong> Estado 1 · Administración → ${esc(V.nombreEnrutamiento(e))} → Auditoría Médica → ${m.traspaso ? 'QR de ARCA y cierre' : 'cierre (sin QR)'}<br><strong>Contrato:</strong> ${pl ? esc(pl.titulo) : 'sin contrato comercial (solo aportes)'}</span></p>
      <div class="fi-cotizacion">${cot.detalle.map((d) => `<div><span>${esc(d.vinculo)} · ${esc(d.nombre || '—')}${d.edad != null ? ` · ${d.edad} años` : ''}</span><strong>${plata(d.precio)}</strong></div>`).join('')}
        <div class="fi-cot-total"><span>Valor del plan (${cap(cot.capitas)})</span><strong>${plata(cot.precio)}</strong></div>
        ${m.aportes ? `<div><span>Aportes de ley (RENAS)</span><strong>− ${plata(cot.aportes)}</strong></div>` : ''}
        <div class="fi-cot-bolsillo"><span>Cuota de bolsillo</span><strong>${plata(cot.bolsillo)}</strong></div>
        ${cot.avisos.map((a) => `<p class="small muted">${icon('info', 'i-sm')} ${esc(a)}</p>`).join('')}</div>` });
  }
  function seccionTitular(st, n) {
    const t = st.edit.titular;
    const cuitOk = !t.cuit || V.cuitValido(t.cuit);
    const cuitDni = t.cuit && t.dni && V.cuitValido(t.cuit) && V.dniDeCuit(t.cuit) !== V.dniNorm(t.dni);
    const edadNac = t.nacimiento ? V.edadDe({ nacimiento: t.nacimiento }, h.hoy()) : null;
    const edadMal = edadNac != null && t.edad !== '' && t.edad != null && Number(t.edad) !== edadNac;
    return h.tarjeta({ titulo: `${n}. Datos del titular`, ic: 'user', cuerpo: `<div class="grid grid-2">
      ${campo(st, 'titular.nombre', 'Nombre')}${campo(st, 'titular.apellido', 'Apellido')}
      ${campo(st, 'titular.dni', 'DNI', { inputmode: 'numeric' })}
      ${campo(st, 'titular.cuit', 'CUIL / CUIT personal', { inputmode: 'numeric', placeholder: '20-12345678-3', ayuda: !cuitOk ? 'El CUIL/CUIT no es válido.' : cuitDni ? 'El CUIL/CUIT no corresponde a este DNI.' : '', mal: !cuitOk || !!cuitDni })}
      ${campo(st, 'titular.nacimiento', 'Fecha de nacimiento', { tipo: 'date' })}
      ${campo(st, 'titular.edad', 'Edad', { tipo: 'number', inputmode: 'numeric', attrs: 'min="0" max="120"', ayuda: edadMal ? `No coincide con la fecha de nacimiento (${edadNac} años).` : edadNac != null ? 'Coincide con la fecha de nacimiento.' : 'Se completa sola con la fecha de nacimiento.', mal: edadMal })}
      ${campo(st, 'titular.nacionalidad', 'Nacionalidad', { opciones: [{ value: '', label: 'Elegí' }].concat(V.NACIONALIDADES) })}
      ${campo(st, 'titular.sexo', 'Sexo (como figura en el DNI)', { opciones: [{ value: '', label: '—' }, { value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'X' }] })}
      ${campo(st, 'titular.celular', 'Celular (WhatsApp del contrato y el QR)', { inputmode: 'tel' })}${campo(st, 'titular.email', 'Email', { tipo: 'email' })}
      ${campo(st, 'titular.domicilio', 'Domicilio')}${campo(st, 'titular.localidad', 'Localidad')}</div>` });
  }
  function seccionDni(st, f, n) {
    return h.tarjeta({ titulo: `${n}. DNI del titular · frente y dorso`, ic: 'id-card', sub: 'Tocá el DNI para girarlo. La IA lo lee y avisa si algo no coincide con lo que cargaste.', cuerpo: f ? `${visorDni(st, f, { subir: true })}${tablaCruce(cruceVivo(st, f), { broker: true })}` : `<div class="fi-dni-espera">${icon('id-card')}<p>Guardá el borrador para subir el frente y el dorso del DNI.</p></div>` });
  }
  function seccionArca(st, f, n) {
    const a = st.edit.arca;
    const prev = (f && f.arca) || {};
    const guardada = prev.tieneClave && !prev.autogestion;
    const err = a.clave ? V.validarClaveArca(a.clave) : '';
    return h.tarjeta({ titulo: `${n}. Clave Fiscal de ARCA`, ic: 'lock', sub: 'Para el traspaso de aportes y el QR de ARCA.', cuerpo: `
      <label class="check fi-autogestion"><input type="checkbox" data-change="arca-auto"${a.autogestion ? ' checked' : ''}><span><strong>Autogestión realizada por el afiliado</strong><br><span class="small muted">El afiliado hace la gestión en ARCA con su propia clave.</span></span></label>
      ${a.autogestion ? `<div class="fi-alerta is-gris mt-sm">${icon('info', 'i-sm')}<div>No se pide ni se guarda la Clave Fiscal, y al afiliado <strong>no</strong> se le envía el aviso de cambio de clave junto con el QR.</div></div>` : `
        ${guardada ? `<div class="fi-alerta is-verde mt-sm">${icon('lock', 'i-sm')}<div>Clave guardada cifrada (AES-256)${prev.guardadaEn ? ` el ${fechaHora(prev.guardadaEn)}` : ''}. Escribí otra solo si querés reemplazarla.</div></div>` : ''}
        <label class="field mt-sm"><span class="label">Clave Fiscal ARCA${guardada ? ' (nueva, opcional)' : ''}</span><span class="fi-clave"><input class="input" id="fi-arca-clave" type="${st.verClave ? 'text' : 'password'}" autocomplete="off" spellcheck="false" data-change="arca-clave" value="${esc(a.clave || '')}"${err ? ' aria-invalid="true"' : ''}><button class="btn btn-sm btn-ghost" type="button" data-action="arca-ver" aria-label="${st.verClave ? 'Ocultar' : 'Mostrar'} la clave">${icon('eye', 'i-sm')}</button></span>${err ? `<span class="hint neg">${esc(err)}</span>` : ''}</label>
        <p class="small muted">${icon('shield', 'i-sm')} Se guarda cifrada con AES-256. Solo Administración la puede ver (queda registrado quién y para qué) y se destruye cuando se envía el QR de ARCA, junto con el aviso al afiliado de que ya puede cambiarla.</p>`}` });
  }
  function seccionLaboral(st, n) {
    const l = st.edit.laboral;
    return h.tarjeta({ titulo: `${n}. Datos laborales`, ic: 'briefcase', cuerpo: `<div class="grid grid-2">${campo(st, 'laboral.cuitEmpleador', 'CUIT del empleador', { inputmode: 'numeric', ayuda: l.cuitEmpleador && !V.cuitValido(l.cuitEmpleador) ? 'El CUIT no es válido.' : '', mal: !!(l.cuitEmpleador && !V.cuitValido(l.cuitEmpleador)) })}${campo(st, 'laboral.razonSocialEmpleador', 'Razón social del empleador')}${campo(st, 'laboral.aportePerCapita', 'Aporte per cápita ($)', { tipo: 'number', ayuda: 'Por integrante. Auditoría lo cruza con la sábana de aportes.' })}${campo(st, 'laboral.obraSocialActual', 'Obra social actual')}</div>` });
  }
  function seccionGrupo(st, n) {
    const fam = st.edit.familiares;
    return h.tarjeta({ titulo: `${n}. Grupo familiar`, ic: 'users', acciones: `<button class="btn btn-xs" data-action="familiar-agregar">${icon('plus', 'i-sm')} Familiar</button>`, cuerpo: `
      <p class="fi-nota-grupo">${icon('info', 'i-sm')} Completar solo datos de familiares. El titular siempre suma 1 automáticamente.</p>
      ${fam.map((x, i) => `<div class="fi-familiar">${campo(st, `familiares.${i}.vinculo`, 'Vínculo', { opciones: V.VINCULOS })}${campo(st, `familiares.${i}.nombre`, 'Nombre')}${campo(st, `familiares.${i}.apellido`, 'Apellido')}${campo(st, `familiares.${i}.dni`, 'DNI', { inputmode: 'numeric' })}${campo(st, `familiares.${i}.edad`, 'Edad', { tipo: 'number', inputmode: 'numeric', attrs: 'min="0" max="120"' })}<button class="btn btn-xs btn-ghost" data-action="familiar-quitar" data-i="${i}" aria-label="Quitar a ${esc(nombre(x) || `familiar ${i + 1}`)}">${icon('x', 'i-sm')}</button></div>`).join('')}
      <p class="fi-capitas"><strong>${cap(1 + fam.length)}</strong> · titular (1)${fam.length ? ` + ${fam.length} ${fam.length === 1 ? 'familiar' : 'familiares'}` : ''}</p>` });
  }
  /** Pre-auditoría de salud: un formulario Sí/No por integrante, que se arma solo con el grupo cargado. */
  function seccionDdjj(st, n) {
    const e = st.edit;
    const personas = V.personasDe(e);
    if (!personas.some((p) => p.clave === st.ddjjPersona)) st.ddjjPersona = 'titular';
    const total = V.PREGUNTAS_DDJJ.length;
    const resp = (p) => ((e.ddjj.personas || {})[p.clave] || {}).respuestas || {};
    const cuenta = (p) => { const r = resp(p); return { hechas: V.PREGUNTAS_DDJJ.filter((q) => r[q.id] && typeof r[q.id].si === 'boolean').length, si: V.PREGUNTAS_DDJJ.filter((q) => r[q.id] && r[q.id].si).length }; };
    const p = personas.find((x) => x.clave === st.ddjjPersona);
    const r = resp(p);
    const est = V.estadoDdjj(e, { d: e.ddjj });
    return h.tarjeta({ titulo: `${n}. Pre-auditoría de la DDJJ de salud`, ic: 'heart', sub: 'Un formulario por integrante. El afiliado lo revisa y lo firma con el contrato.', cuerpo: `
      <div class="fi-ddjj-tabs" role="tablist" aria-label="Integrantes">${personas.map((x) => { const c = cuenta(x); return `<button class="fi-ddjj-tab${x.clave === p.clave ? ' is-on' : ''}" role="tab" aria-selected="${x.clave === p.clave}" data-action="ddjj-persona" data-persona="${esc(x.clave)}"><span>${esc(x.vinculo)}</span><strong>${esc(nombre(x) || 'Sin nombre')}</strong><small class="${c.hechas === total ? 'is-ok' : ''}">${c.hechas}/${total}${c.si ? ` · ${c.si} «Sí»` : ''}</small></button>`; }).join('')}</div>
      <div class="fi-ddjj-panel" role="tabpanel">
        <div class="fi-ddjj-cabecera"><span>${esc(p.vinculo)} · <strong>${esc(nombre(p) || 'Sin nombre')}</strong>${p.dni ? ` · DNI ${esc(p.dni)}` : ''}</span>${cuenta(p).hechas < total ? `<button class="btn btn-xs btn-ghost" data-action="ddjj-todo-no" data-persona="${esc(p.clave)}">Responder «No» en las que faltan</button>` : ''}</div>
        <ol class="fi-preguntas">${V.PREGUNTAS_DDJJ.map((q) => { const x = r[q.id]; const nm = `dj-${p.clave}-${q.id}`; return `<li class="fi-preg${x && x.si ? ' is-si' : ''}"><span class="fi-preg-txt">${esc(q.texto)}</span>
          <span class="fi-sino" role="radiogroup" aria-label="${esc(q.corto)}"><label><input type="radio" name="${nm}" value="si" data-change="ddjj-resp" data-persona="${esc(p.clave)}" data-q="${q.id}"${x && x.si === true ? ' checked' : ''}><span>Sí</span></label><label><input type="radio" name="${nm}" value="no" data-change="ddjj-resp" data-persona="${esc(p.clave)}" data-q="${q.id}"${x && x.si === false ? ' checked' : ''}><span>No</span></label></span>
          ${x && x.si ? `<input class="input fi-preg-det" id="${nm}-det" data-change="ddjj-det" data-persona="${esc(p.clave)}" data-q="${q.id}" placeholder="Detalle: diagnóstico, desde cuándo, tratamiento" value="${esc(x.detalle || '')}">` : ''}</li>`; }).join('')}</ol>
      </div>
      <label class="field mt"><span class="label">Otras declaraciones / Observaciones</span><textarea class="input" id="fi-ddjj-obs" rows="2" data-change="ddjj-obs" placeholder="Opcional en la pre-auditoría. El afiliado lo completa al firmar.">${esc(e.ddjj.observaciones || '')}</textarea></label>
      <label class="check mt-sm"><input type="checkbox" data-change="ddjj-completa"${e.ddjj.completada ? ' checked' : ''}><span>El titular revisó la pre-auditoría de salud de todo el grupo.</span></label>
      ${est.completa ? '' : `<p class="small muted mt-sm">${icon('info', 'i-sm')} ${esc(est.faltan[0])}</p>`}
      <p class="small muted">Las preexistencias no son motivo de rechazo (Ley 26.682). Ocultarlas, sí.</p>` });
  }
  function formulario(st, f) {
    const e = st.edit;
    const m = V.modalidadDe(e);
    let n = 0;
    const sec = () => ++n;
    const problemas = f ? V.validarEnvio(datos.db, fusion(st, f)) : [];
    return `<div class="fi-form">
      ${st.bloqueo ? `<div class="fi-alerta is-rojo">${icon('lock', 'i-sm')}<div>${esc(st.bloqueo)}</div></div>` : ''}
      ${seccionUnidad(st, sec())}
      ${seccionTitular(st, sec())}
      ${seccionDni(st, f, sec())}
      ${V.usaArca(e) ? seccionArca(st, f, sec()) : ''}
      ${m.aportes ? seccionLaboral(st, sec()) : ''}
      ${seccionGrupo(st, sec())}
      ${seccionDdjj(st, sec())}
      ${f ? documentos(st, f, { subir: (t) => !(V.TIPOS_DOC[t] || {}).interno, quitar: true, excluir: ['dni_frente', 'dni_dorso', 'dni'], titulo: `${sec()}. Documentación obligatoria` }) : `<div class="note">${icon('info', 'i-sm')}<div>Guardá el borrador para subir el DNI y la documentación.</div></div>`}
      <div class="fi-barra">
        ${f && problemas.length ? `<details class="fi-problemas"><summary>${problemas.length} ${problemas.length === 1 ? 'cosa falta' : 'cosas faltan'} para enviar</summary><ul>${problemas.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>` : f ? `<span class="fi-listo">${icon('check-circle', 'i-sm')} Lista para enviar</span>` : '<span class="grow"></span>'}
        <button class="btn" data-action="guardar">${icon('check', 'i-sm')} Guardar borrador</button>
        ${f ? `<button class="btn btn-primary" data-action="enviar"${problemas.length ? ' disabled' : ''}>${icon('send', 'i-sm')} Enviar a Auditoría</button>` : ''}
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
    const fam = f.familiares || [];
    return h.tarjeta({ titulo: 'Datos de la Ficha', ic: 'user', cuerpo: `<dl class="kv">
      <dt>Unidad y plan</dt><dd>${esc(V.planCorto(f))} · ${esc(m.registro)}${cot.plan && cot.plan !== V.planCorto(f) ? `<span class="sub-line">${esc(cot.plan)}</span>` : ''}</dd>
      <dt>Contrato</dt><dd>${pl ? esc(pl.titulo) : 'Sin contrato comercial (Plan Único)'}</dd>
      <dt>Titular</dt><dd>${esc(nombre(t))}<span class="sub-line">DNI ${esc(t.dni || '—')} · CUIL/CUIT ${esc(V.formatoCuit(t.cuit) || '—')}</span><span class="sub-line">${t.nacimiento ? `${h.fecha(t.nacimiento)} · ` : ''}${t.edad !== '' && t.edad != null ? `${esc(t.edad)} años` : ''}${t.nacionalidad ? ` · ${esc(t.nacionalidad)}` : ''}</span></dd>
      <dt>Contacto</dt><dd>${esc([t.celular, t.email].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Grupo familiar</dt><dd>${cap(1 + fam.length)}${fam.map((x) => `<span class="sub-line">${esc(x.vinculo)}: ${esc(nombre(x))} · DNI ${esc(x.dni || '—')}${x.edad !== '' && x.edad != null ? ` · ${esc(x.edad)} años` : ''}</span>`).join('')}</dd>
      ${m.aportes ? `<dt>Laborales</dt><dd>Empleador ${esc(V.formatoCuit(lab.cuitEmpleador) || '—')}${lab.razonSocialEmpleador ? ` · ${esc(lab.razonSocialEmpleador)}` : ''}<span class="sub-line">Aporte per cápita ${plata(lab.aportePerCapita)}${lab.obraSocialActual ? ` · viene de ${esc(lab.obraSocialActual)}` : ''}</span></dd>` : ''}
      <dt>Cotización</dt><dd>${plata(cot.precio)}${m.aportes ? ` − aportes ${plata(cot.aportes)}` : ''} = <strong>${plata(cot.bolsillo)}</strong> de bolsillo</dd>
      ${V.usaArca(f) ? `<dt>ARCA</dt><dd>${arcaTexto(f, interno)}</dd>` : ''}</dl>` });
  }
  function arcaTexto(f) {
    const a = f.arca || {};
    if (a.autogestion) return 'Autogestión realizada por el afiliado: sin Clave Fiscal y sin aviso de cambio de clave.';
    if (a.tieneClave) return `Clave Fiscal guardada cifrada (AES-256)${a.guardadaEn ? ` el ${fechaHora(a.guardadaEn)}` : ''}. Con el QR se le avisa que la cambie.`;
    if (a.purgadaEn) return `Clave Fiscal destruida el ${fechaHora(a.purgadaEn)}, al enviar el QR de ARCA.`;
    return '<span class="neg">Falta la Clave Fiscal o marcar la autogestión.</span>';
  }
  function vistaBroker(st, f) {
    const tr = (f.transiciones || []).slice().reverse();
    const obs = f.estado === 'observada';
    return `${volver('Tablero de Estados')}
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.planCorto(f))} · ${chip(f)}${f.enviadaEn ? ` · enviada el ${fechaHora(f.enviadaEn)}` : ''}` })}
      <p class="fi-solo-lectura">${icon('lock', 'i-sm')} Solo lectura: una vez enviada, la Ficha no se edita.${obs ? ' Podés subir lo que pidió Auditoría y reenviarla.' : ''}</p>
      ${stepper(f)}
      ${cajaMotivo(f, { broker: true })}
      ${obs ? `<div class="fi-acciones mb"><button class="btn btn-primary" data-action="enviar">${icon('send', 'i-sm')} Reenviar a Auditoría</button></div>` : ''}
      ${f.comision ? `<div class="note mb">${icon('coins', 'i-sm')}<div>Comisión: <strong>${plata(f.comision.monto)}</strong> · ${esc({ a_liquidar: 'en la cola de liquidación', liquidada: 'liquidada', pagada: 'pagada' }[f.comision.estado] || f.comision.estado)}</div></div>` : ''}
      <div class="fi-columnas">
        <div class="grid">${tarjetaDatos(f)}${h.tarjeta({ titulo: 'DNI del titular', ic: 'id-card', sub: 'Tocá el DNI para girarlo.', cuerpo: `${visorDni(st, f, { subir: obs })}${tablaCruce(cruceVivo(st, f), { broker: true })}` })}</div>
        <div class="grid">${h.tarjeta({ titulo: 'Novedades', ic: 'bell', sub: 'También te llegan al chat con el equipo Comercial.', cuerpo: tr.length ? `<ol class="fi-registro">${tr.map((x) => `<li><span class="fi-registro-cuando">${fechaHora(x.en)}</span>${chipEstado(x.a, true)}</li>`).join('')}</ol>` : '<p class="muted small">—</p>' })}
          ${documentos(st, f, { subir: (t) => obs && !(V.TIPOS_DOC[t] || {}).interno, excluir: ['dni_frente', 'dni_dorso', 'dni'] })}</div>
      </div>`;
  }
  const FILTROS = [
    { id: '', nombre: 'Todas' },
    { id: 'carga', nombre: 'En carga', color: 'gris', es: (f) => f.estado === 'borrador' },
    { id: 'curso', nombre: 'En curso', color: 'azul', es: (f) => estadoDe(f.estado).color === 'azul' },
    { id: 'observada', nombre: 'Observadas', color: 'amarillo', es: (f) => f.estado === 'observada' },
    { id: 'aprobada', nombre: 'Aprobadas', color: 'verde', es: (f) => f.estado === 'aprobada' },
    { id: 'rechazada', nombre: 'Rechazadas', color: 'rojo', es: (f) => V.esRechazada(f) },
    { id: 'desistida', nombre: 'Desistidas', color: 'gris', es: (f) => f.estado === 'desistida' }
  ];
  function tarjetaBroker(f, nueva) {
    const mb = V.motivoParaBroker(f);
    const color = estadoDe(f.estado).color;
    return `<a class="pcard fi-tarjeta is-${color}${nueva ? ' is-nueva' : ''}" href="#fichas-${esc(f.id)}"><header><div><strong>${esc(nombre(f.titular) || 'Sin titular')}</strong><span class="sub-line">${esc(f.numero)} · DNI ${esc((f.titular || {}).dni || '—')}</span></div>${chip(f)}</header>
      <p class="muted small">${esc(V.planCorto(f))} · ${cap(V.personasDe(f).length)} · actualizada ${fechaHora(f.estadoDesde || f.creadoEn)}</p>
      ${mb ? `<p class="fi-tarjeta-motivo is-${color}">${icon('alert', 'i-sm')} <span><strong>${esc(mb.motivo)}</strong><br>${esc(mb.detalle)}</span></p>` : ''}
      ${f.estado === 'borrador' ? `<p class="small fi-tarjeta-carga">${icon('edit', 'i-sm')} <span>En carga: completala y enviala a Auditoría.</span></p>` : stepper(f, { compacto: true })}</a>`;
  }
  function tablero(st) {
    const todas = datos.all('fichas').slice().sort((a, b) => String(b.estadoDesde || b.creadoEn).localeCompare(String(a.estadoDesde || a.creadoEn)));
    const filtro = FILTROS.find((x) => x.id === (st.fb || '')) || FILTROS[0];
    const l = todas.filter((f) => (!filtro.es || filtro.es(f)) && h.coincide(st.q || '', f.numero, nombre(f.titular), (f.titular || {}).dni, (f.titular || {}).cuit));
    const nueva = st.ultimoAviso && Date.now() - st.ultimoAviso.en < 10000 ? st.ultimoAviso.fichaId : null;
    return `${h.pagina({ titulo: 'Tablero de Estados', sub: 'Tus Fichas en tiempo real. Cada cambio de estado también te llega al chat con el equipo Comercial. Una vez enviada, la Ficha no se edita.', acciones: `<a class="btn btn-primary" href="#fichas-nueva">${icon('plus', 'i-sm')} Nueva Ficha</a>` })}
      ${h.avisoDemo()}
      <div class="fi-contadores" role="group" aria-label="Filtrar por estado">${FILTROS.map((x) => `<button class="fi-contador${x.color ? ` is-${x.color}` : ''}${filtro.id === x.id ? ' is-on' : ''}" data-action="filtro" data-f="${x.id}" aria-pressed="${filtro.id === x.id}"><strong>${h.num(x.es ? todas.filter(x.es).length : todas.length)}</strong><span>${esc(x.nombre)}</span></button>`).join('')}</div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar por DNI, nombre o N.º de Ficha…')}<span class="fi-vivo" title="Se actualiza sola con cada aviso del bot">En vivo</span></div>
      ${l.length ? `<div class="fi-tarjetas">${l.map((f) => tarjetaBroker(f, f.id === nueva)).join('')}</div>` : ui.empty(todas.length ? 'No hay Fichas con ese filtro.' : 'Todavía no cargaste Fichas.', 'file')}`;
  }

  /* ====================================================================
     Interno: bandeja, demoradas y catálogo de motivos
     ==================================================================== */
  const GRUPOS = {
    abiertas: { nombre: 'Todas las abiertas', es: (f) => !estadoDe(f.estado).final && f.estado !== 'borrador' },
    e1: { nombre: 'Estado 1 · Ingresada / Administración', es: (f) => ['enviada', 'en_auditoria', 'auditoria_medica'].includes(f.estado) },
    e2: { nombre: 'Estado 2 · Telefónica / contrato y DDJJ', es: (f) => ['auditoria_telefonica', 'firma_afiliado'].includes(f.estado) },
    e3: { nombre: 'Estado 3 · Auditoría Médica', es: (f) => ['firma_auditora', 'firma_medico'].includes(f.estado) },
    e4: { nombre: 'Estado 4 · Administración: QR y cierre', es: (f) => ['traspaso', 'por_aprobar'].includes(f.estado) },
    observada: { nombre: 'Observadas', es: (f) => f.estado === 'observada' },
    aprobada: { nombre: 'Aprobadas', es: (f) => f.estado === 'aprobada' },
    rechazada: { nombre: 'Rechazadas', es: (f) => V.esRechazada(f) },
    desistida: { nombre: 'Desistidas', es: (f) => f.estado === 'desistida' }
  };
  function bandeja(st) {
    const g = GRUPOS[st.grupo] ? st.grupo : esMedico() && !audita() ? 'e3' : 'abiertas';
    const todas = datos.all('fichas').filter((f) => f.estado !== 'borrador');
    const yo = (datos.usuario || {}).id;
    const l = todas.filter((f) => GRUPOS[g].es(f) && (!st.unidad || f.unidad === st.unidad) && (!st.turno || f.turno === st.turno) && (!st.mias || (f.asignadaA && f.asignadaA.id === yo)) && (!st.soloDemoradas || (slaDe(f) || {}).vencida) && h.coincide(st.q || '', f.numero, nombre(f.titular), (f.titular || {}).dni, (f.titular || {}).cuit, f.broker && f.broker.nombre))
      .sort((a, b) => String(a.estadoDesde || a.enviadaEn || a.creadoEn).localeCompare(String(b.estadoDesde || b.enviadaEn || b.creadoEn)));
    const n = (k) => todas.filter(GRUPOS[k].es).length;
    const dem = todas.filter((f) => (slaDe(f) || {}).vencida).length;
    return `<div class="grid grid-kpi">
        ${ui.kpi({ label: 'Estado 1', value: h.num(n('e1')), hint: `${todas.filter((f) => f.estado === 'enviada').length} sin tomar · documentación y aportes`, ic: 'inbox' })}
        ${ui.kpi({ label: 'Estado 2', value: h.num(n('e2')), hint: `${todas.filter((f) => f.estado === 'auditoria_telefonica').length} en telefónica · ${todas.filter((f) => f.estado === 'firma_afiliado').length} esperan al afiliado`, ic: 'phone' })}
        ${ui.kpi({ label: 'Estado 3', value: h.num(n('e3')), hint: `${todas.filter((f) => f.estado === 'firma_medico').length} esperan al Médico Auditor`, ic: 'stethoscope' })}
        ${ui.kpi({ label: 'Estado 4', value: h.num(n('e4')), hint: `${todas.filter((f) => f.estado === 'traspaso').length} esperan el QR de ARCA`, ic: 'check-circle' })}
        ${ui.kpi({ label: 'Observadas', value: h.num(n('observada')), hint: 'Esperan al broker', ic: 'alert' })}
        ${ui.kpi({ label: 'Demoradas', value: h.num(dem), hint: 'Fuera del plazo (SLA)', ic: 'clock-alert', tone: dem ? 'magenta' : '' })}
      </div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, titular, DNI, CUIT o broker…')}
        <select class="select sm" data-change="grupo" aria-label="Estado">${Object.entries(GRUPOS).map(([k, x]) => `<option value="${k}"${g === k ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select>
        <select class="select sm" data-change="unidad-f" aria-label="Unidad de negocio"><option value="">Las 3 unidades</option>${Object.values(V.UNIDADES).map((u) => `<option value="${u.id}"${st.unidad === u.id ? ' selected' : ''}>${esc(u.nombre)}</option>`).join('')}</select>
        <select class="select sm" data-change="turno" aria-label="Turno"><option value="">Los dos turnos</option>${Object.entries(V.TURNOS).map(([k, t]) => `<option value="${k}"${st.turno === k ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="mias"${st.mias ? ' checked' : ''}><span>Asignadas a mí</span></label>
        <label class="check"><input type="checkbox" data-change="solo-demoradas"${st.soloDemoradas ? ' checked' : ''}><span>Solo demoradas</span></label></div>
      ${ui.table({
        cols: [
          { label: 'Ficha', primary: true, cell: (f) => `${punto(f.preDictamen && f.preDictamen.semaforo)} <a class="link" href="#fichas-${esc(f.id)}">${esc(f.numero)} · ${esc(nombre(f.titular))}</a><span class="sub-line">${esc(V.planCorto(f))} · ${cap(V.personasDe(f).length)} · broker ${esc((f.broker || {}).nombre || '')}</span>` },
          { label: 'Estado', cell: (f) => `${chip(f)}${f.estado === 'firma_medico' && esAdminPrincipal() ? ` ${ui.badge('Override disponible', 'outline')}` : ''}` },
          { label: 'Pre-dictamen IA', cell: (f) => (f.preDictamen ? `<span class="small">${esc(f.preDictamen.resumen)}</span>` : '—') },
          { label: 'SLA', cell: (f) => slaBarra(f) },
          { label: 'Turno', cell: (f) => `${esc(f.turno ? V.TURNOS[f.turno].split(' ')[0] : '—')}<span class="sub-line">${esc((f.asignadaA || {}).nombre || 'Sin asignar')}</span>` }
        ],
        rows: l,
        empty: 'No hay Fichas con ese filtro.',
        emptyIcon: 'inbox'
      })}`;
  }
  function demoradas() {
    const todas = datos.all('fichas').map((f) => ({ f, s: slaDe(f) })).filter((x) => x.s && (x.s.vencida || x.s.porVencer)).sort((a, b) => (b.s.transcurridas - b.s.horas) - (a.s.transcurridas - a.s.horas));
    const plazos = Object.assign({}, V.SLA_HORAS, (((datos.config ? datos.config() : {}) || {}).ventas || {}).sla || {});
    return `<div class="fi-columnas">
      <div>${ui.table({
        cols: [
          { label: 'Ficha', primary: true, cell: (x) => `<a class="link" href="#fichas-${esc(x.f.id)}">${esc(x.f.numero)} · ${esc(nombre(x.f.titular))}</a><span class="sub-line">${esc(V.planCorto(x.f))} · broker ${esc((x.f.broker || {}).nombre || '')}</span>` },
          { label: 'Estado', cell: (x) => `${chip(x.f)}<span class="sub-line">desde ${fechaHora(x.f.estadoDesde)}</span>` },
          { label: 'Responsable', cell: (x) => esc(x.s.responsable) },
          { label: 'SLA', cell: (x) => slaBarra(x.f) }
        ],
        rows: todas,
        empty: 'No hay Fichas demoradas ni por vencer.',
        emptyIcon: 'clock'
      })}</div>
      <div>${h.tarjeta({ titulo: 'Plazos por estado', ic: 'clock', sub: 'Pasado el plazo, la Ficha se marca como demorada y se avisa al equipo. Dirección los cambia en la configuración.', cuerpo: `<dl class="kv">${Object.entries(plazos).map(([k, hs]) => `<dt>${esc(estadoDe(k).nombre)}</dt><dd>${hs} h</dd>`).join('')}</dl>` })}</div></div>`;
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
  function acciones(st, f) {
    const e = f.estado;
    const b = [];
    let titulo = estadoDe(e).nombre;
    let cuerpo = '';
    const m = V.modalidadDe(f);
    if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) {
      titulo = 'Estado 1 · Administración de Auditoría';
      const ck = ckDe(st, f);
      const items = [['documentos', 'Documentación completa y legible'], ['identidad', 'DNI y CUIL/CUIT verificados (cruce con el DNI leído)']]
        .concat(m.aportes ? [['aportes', 'Aportes: CODEM, sábana, CDIL y certificación negativa']] : [])
        .concat([['ddjj', 'Pre-auditoría de la DDJJ revisada'], ['predictamen', 'Pre-dictamen de la IA revisado']]);
      const todo = items.every(([k]) => ck[k]);
      cuerpo = `<p class="small">Control de documentación y aportes. Al aprobar pasa a <strong>${esc(estadoDe(V.siguiente(f)).nombre)}</strong> (${esc(m.corto)}: ${esc(V.nombreEnrutamiento(f))}).</p>
        ${audita() ? `<div class="fi-checklist">${items.map(([k, t]) => `<label class="check"><input type="checkbox" data-change="check" data-k="${k}"${ck[k] ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>` : ''}`;
      if (audita()) {
        if (e === 'enviada') b.push(boton('tomar', 'Tomarla', 'user-check'));
        b.push(boton('ingreso-aprobar', 'Aprobar Estado 1', 'check', 'btn-primary', todo ? '' : ' disabled title="Tildá todo el control"'));
      }
    } else if (e === 'auditoria_telefonica') {
      titulo = 'Estado 2 · Auditoría telefónica';
      const g = (f.documentos || []).filter((d) => d.tipo === 'grabacion_auditoria' && !d.eliminado);
      // Lo que se va tildando queda en el estado de la pantalla: subir la grabación no lo borra
      if (!st.tel || st.tel.id !== f.id) st.tel = { id: f.id, ck: {}, medio: 'telefono', dur: '', grab: '', notas: '' };
      const tl = st.tel;
      if (!g.some((d) => d.id === tl.grab)) tl.grab = g.length ? g[g.length - 1].id : '';
      const opc = (v, txt, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(txt)}</option>`;
      cuerpo = `<p class="small">Llamada o videollamada grabada. ${m.contrato ? 'Si es conforme, sigue el contrato y la DDJJ.' : 'El Plan Único no lleva contrato comercial: si es conforme, pasa a Auditoría Médica.'} Guion obligatorio:</p>
        <div class="fi-checklist">${[['identidad', 'Confirmó su identidad'], ['plan', 'Conoce el plan y la cobertura'], ['precio', 'Está de acuerdo con el precio y los aportes'], ['ddjj', 'Ratificó la DDJJ de salud'], ['traspaso', 'Sabe que se hace el traspaso de aportes'], ['grabacion', 'Consintió la grabación']].map(([k, t]) => `<label class="check"><input type="checkbox" id="tel-${k}" data-change="tel" data-k="${k}"${tl.ck[k] ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <div class="grid grid-2 mt"><label class="field"><span class="label">Medio</span><select class="input" id="tel-medio" data-change="tel" data-k="medio">${opc('telefono', 'Teléfono', tl.medio)}${opc('videollamada', 'Videollamada', tl.medio)}</select></label><label class="field"><span class="label">Duración (minutos)</span><input class="input" id="tel-dur" type="number" min="1" data-input="tel-dur" data-change="tel" data-k="dur" value="${esc(tl.dur)}"></label>
        <label class="field"><span class="label">Grabación</span><select class="input" id="tel-grab" data-change="tel" data-k="grab">${g.length ? g.map((d) => opc(d.id, d.nombre, tl.grab)).join('') : '<option value="">Subí la grabación</option>'}</select></label><label class="field"><span class="label">Notas internas</span><input class="input" id="tel-notas" data-input="tel-notas" data-change="tel" data-k="notas" value="${esc(tl.notas)}"></label></div>
        ${audita() ? `<p class="mt-sm"><label class="btn btn-xs">${icon('mic', 'i-sm')} Subir la grabación<input type="file" hidden accept="audio/*,video/*" data-change="subir" data-tipo="grabacion_auditoria"></label> <span class="small muted">Queda en el legajo: no se puede borrar ni reemplazar.</span></p>` : ''}`;
      if (audita()) b.push(boton('telefonica-conforme', 'Conforme', 'check', 'btn-primary'), boton('telefonica-no', 'No conforme', 'alert'));
    } else if (e === 'firma_afiliado') {
      titulo = 'Estado 2 · Contrato y DDJJ del afiliado';
      const fa = f.firmaAfiliado;
      const pl = V.plantillaContrato(f, datos.db);
      const t = f.titular || {};
      cuerpo = `<p class="small">Se envía <strong>${esc(pl ? pl.titulo : 'el contrato')}</strong> con la DDJJ de salud precompletada (fecha, nombre, apellido y DNI de todo el grupo) por WhatsApp${t.celular ? ` (${esc(t.celular)})` : ''} y email${t.email ? ` (${esc(t.email)})` : ''}. El afiliado responde Sí/No, completa «Otras declaraciones», firma y aclara; el hash con su IP, dispositivo y hora vuelve a esta Ficha.</p>
        ${fa ? `<p>Enviado el ${fechaHora(fa.enviadoEn)}${(fa.canales || []).length ? ` por ${esc(fa.canales.join(' y '))}` : ''} · <strong>${esc({ enviada: 'enviado', vista: 'el afiliado lo abrió', firmada: 'firmado' }[fa.estado] || fa.estado)}</strong>${fa.vence ? ` · el enlace vence el ${fechaHora(fa.vence)}` : ''}</p>` : ''}
        ${st.link && st.link.id === f.id ? `<div class="fi-link"><input class="input" readonly value="${esc(st.link.url)}" id="fi-link"><button class="btn btn-sm" data-action="copiar-link">${icon('copy', 'i-sm')} Copiar</button></div>` : ''}
        ${pl ? `<details class="fi-contrato"><summary>${icon('contract', 'i-sm')} Ver las ${pl.clausulas.length} cláusulas de la plantilla</summary><ol>${pl.clausulas.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : ''}`;
      if (audita()) b.push(boton('enviar-firma', fa ? 'Reenviar el enlace' : 'Enviar contrato y DDJJ', 'send', fa ? '' : 'btn-primary'));
      if (svc().demo && fa && audita()) b.push(boton('firma-demo', 'Simular la firma del afiliado', 'edit', 'btn-primary'));
    } else if (e === 'firma_auditora') {
      titulo = 'Estado 3 · Auditoría Médica: sello de la auditora';
      cuerpo = `<p class="small">La auditora revisa los papeles${f.telefonica ? ' y la llamada' : ''} y estampa su hash. Después la aprueba el Médico Auditor (o el override del Administrador Principal).</p>${esAuditora() ? `<label class="field"><span class="label">Nota de la revisión</span><input class="input" id="fi-nota-aud" placeholder="Papeles${f.telefonica ? ' y llamada' : ''} revisados"></label>` : '<p class="small muted">Lo firma una auditora de Fichas con su PIN.</p>'}`;
      if (esAuditora()) b.push(boton('firmar-auditora', 'Estampar mi sello (PIN)', 'lock', 'btn-primary'));
    } else if (e === 'firma_medico') {
      titulo = 'Estado 3 · Aprobación del Médico Auditor';
      const decl = V.patologiasDeclaradas(f);
      cuerpo = `<p class="small">Falta la aprobación con hash del Médico Auditor. ${decl.length ? `La DDJJ declara ${decl.length} ${decl.length === 1 ? 'antecedente' : 'antecedentes'}: revisalos en la tarjeta de la DDJJ.` : 'La DDJJ no declara preexistencias.'}</p>
        ${esMedico() ? `<div class="grid grid-2"><label class="field"><span class="label">Dictamen</span><select class="input" id="fi-dictamen"><option value="">Elegí</option><option value="apto">Apto</option><option value="apto_preexistencias">Apto con preexistencias</option></select></label><label class="field"><span class="label">Notas</span><input class="input" id="fi-notas-med"></label></div><p class="small muted">Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).</p>` : ''}
        ${esAdminPrincipal() ? `<div class="fi-override">${icon('shield', 'i-sm')}<div><strong>Override gerencial</strong><span class="sub-line">Como Administrador Principal podés aprobarla en lugar del Médico Auditor (fuera de horario, ausencia, urgencia o caso simple). Se estampa un hash criptográfico a nombre de ${esc((datos.usuario || {}).nombre || 'quien firma')} y queda en la cadena de firmas.</span></div></div>` : ''}`;
      if (esMedico()) b.push(boton('firmar-medico', 'Aprobar con mi firma (PIN)', 'stethoscope', 'btn-primary'));
      if (esAdminPrincipal()) b.push(boton('override', 'Override gerencial', 'shield', 'btn-primary'));
    } else if (e === 'traspaso') {
      titulo = 'Estado 4 · QR de ARCA';
      const msj = V.mensajeQrArca(f, { link: '‹enlace al QR›' });
      cuerpo = `<p class="small">Con la aprobación ${f.override ? 'por override gerencial' : 'del Médico Auditor'}, la Ficha volvió a Administración. Cargá el QR de ARCA: se envía al afiliado por email y WhatsApp.</p>
        <p class="small"><strong>ARCA:</strong> ${arcaTexto(f)}</p>
        <div class="fi-mensaje"><span class="sub-line"><strong>Asunto:</strong> ${esc(msj.asunto)}</span><p>${esc(msj.texto).replace(/\n/g, '<br>')}</p>${msj.conAvisoClave ? '<span class="fi-chip is-amarillo">Con el aviso de cambio de Clave Fiscal</span>' : '<span class="fi-chip is-gris">Sin aviso de Clave Fiscal: autogestión del afiliado</span>'}</div>
        ${audita() ? `<p class="mt-sm"><label class="btn btn-sm btn-primary">${icon('upload', 'i-sm')} Cargar el QR y enviarlo<input type="file" hidden accept="image/*,application/pdf" data-change="subir" data-tipo="qr_arca"></label></p>` : ''}`;
      if (audita() && (f.arca || {}).tieneClave) b.push(boton('ver-clave', 'Ver Clave Fiscal', 'eye'));
    } else if (e === 'por_aprobar') {
      titulo = 'Estado 4 · Cierre definitivo';
      const q = (f.arca || {}).qr;
      cuerpo = `${m.traspaso ? (q ? `<p class="small">${icon('check-circle', 'i-sm')} QR de ARCA enviado el ${fechaHora(q.enviadoEn)}${(q.canales || []).length ? ` por ${esc(q.canales.join(' y '))}` : ''} · ${q.conAvisoClave ? 'con' : 'sin'} aviso de cambio de Clave Fiscal.</p>` : '') : '<p class="small">Génesis Directo: no lleva QR de ARCA.</p>'}
        <p class="small">Al cerrar: alta en el Padrón de Afiliados Activos, emisión en el Módulo de Credenciales y pase a la cola de Liquidación de Comisiones.</p>`;
      if (audita()) b.push(boton('aprobar', 'Cierre definitivo', 'check-circle', 'btn-primary'));
    } else if (e === 'aprobada') {
      const tg = f.triggers || {};
      const afi = f.afiliadoId ? datos.all('afiliados').find((a) => a.id === f.afiliadoId) : null;
      cuerpo = `<p class="small">Cerrada el ${fechaHora(f.aprobadaEn)}${f.aprobadaPor ? ` por ${esc(f.aprobadaPor.nombre)}` : ''}.</p><ul class="fi-triggers">${(tg.entregas || []).map((x) => `<li class="${x.estado === 'ok' ? 'is-ok' : 'is-error'}">${icon(x.estado === 'ok' ? 'check-circle' : 'alert', 'i-sm')} ${esc(DESTINOS[x.destino] || x.destino)}: ${esc(x.estado)}${x.resultado && x.resultado.numero ? ` · afiliado ${esc(x.resultado.numero)}` : ''}${x.resultado && x.resultado.emitidas != null ? ` · ${x.resultado.emitidas} credenciales` : ''}${x.resultado && x.resultado.monto != null ? ` · ${plata(x.resultado.monto)}` : ''}</li>`).join('')}</ul>${afi ? `<a class="link" href="#credenciales-${esc(afi.id)}">Ver las credenciales de ${esc(afi.numero)}</a>` : ''}`;
    } else if (e === 'observada') {
      cuerpo = `${cajaMotivo(f, { broker: false })}<p class="small">Espera que el broker suba lo pedido y la reenvíe. Vuelve a: <strong>${esc(estadoDe(f.estadoAntesDeObservar || 'en_auditoria').nombre)}</strong>.</p>`;
    } else if (V.esRechazada(f)) {
      const ln = datos.all('listaNegra').filter((x) => x.fichaId === f.id);
      cuerpo = `${cajaMotivo(f, { broker: false })}<p class="small"><strong>En la lista negra:</strong> ${ln.map((x) => `${x.tipo.toUpperCase()} ${esc(x.tipo === 'cuit' ? V.formatoCuit(x.valor) : x.valor)}`).join(' · ') || '—'}</p>`;
    } else if (e === 'desistida') {
      const ult = (f.transiciones || []).filter((x) => x.a === 'desistida').slice(-1)[0];
      cuerpo = `<p class="small">${ult && ult.detalle ? esc(ult.detalle) : 'Desistida.'}</p>`;
    }
    const abierta = !estadoDe(e).final && e !== 'borrador';
    if (abierta && e !== 'observada' && (audita() || esMedico())) b.push(boton('observar', 'Observar', 'alert', 'fi-btn-amarillo'));
    if (abierta && (audita() || esMedico())) b.push(boton('rechazar', 'Rechazar', 'lock', 'btn-danger'));
    if (abierta && audita()) b.push(boton('desistir', 'Desistida', 'x', 'btn-ghost'));
    if (['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar'].includes(e) && audita() && V.firmasDe(datos.db, f.id).length) b.push(boton('reiniciar-firmas', 'Reiniciar firmas', 'refresh', 'btn-ghost'));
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
      return `<li class="${fr ? 'is-ok' : ''}${ov ? ' is-override' : ''}"><strong>${esc(tit)}</strong>${ov ? ' <span class="fi-chip is-amarillo">en lugar del Médico Auditor</span>' : ''}${fr ? `<span class="sub-line">${esc((fr.firmante || {}).nombre || '')}${(fr.firmante || {}).cargo ? ` · ${esc(fr.firmante.cargo)}` : ''}${(fr.firmante || {}).matricula ? ` · ${esc(fr.firmante.matricula)}` : ''} · ${fechaHora(fr.firmadoEn)}</span><span class="sub-line mono" title="${esc(fr.hashEslabon || '')}">hash ${esc(corto(fr.hashEslabon))}</span><span class="sub-line mono" title="${esc(fr.hashDocumento || '')}">documento ${esc(corto(fr.hashDocumento))} · ${esc(fr.algoritmo || '')}</span><span class="sub-line">${evid(fr)}</span>${v ? `<span class="sub-line ${v.valida ? '' : 'neg'}">${v.valida ? `${icon('check', 'i-sm')} Verifica` : `${icon('alert', 'i-sm')} ${fallo(v)}`}</span>` : ''}` : '<span class="sub-line muted">Pendiente</span>'}</li>`;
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
  const ESTADOS_SUBIDA = ['enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica', 'traspaso'];
  function fichaInterna(st, f) {
    const s = slaDe(f);
    return `${volver('Bandeja')}
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.planCorto(f))} · ${chip(f)} · broker ${esc((f.broker || {}).nombre || '')}${f.turno ? ` · turno ${esc(V.TURNOS[f.turno])}` : ''}${f.asignadaA ? ` · ${esc(f.asignadaA.nombre)}` : ''}` })}
      ${s && (s.vencida || s.porVencer) ? `<div class="fi-alerta is-${s.vencida ? 'rojo' : 'amarillo'} mb">${icon('clock-alert', 'i-sm')}<div><strong>${s.vencida ? 'Demorada' : 'Por vencer'}:</strong> ${horasTxt(s.transcurridas)} en «${esc(estadoDe(f.estado).nombre)}» (plazo ${s.horas} h). Responsable: ${esc(s.responsable)}.</div></div>` : ''}
      ${stepper(f)}
      <div class="fi-columnas">
        <div class="grid">${acciones(st, f)}${tarjetaPreDictamen(f)}${tarjetaDdjj(f)}${tarjetaDatos(f, { interno: true })}</div>
        <div class="grid">${cadenaFirmas(st, f)}${h.tarjeta({ titulo: 'DNI del titular', ic: 'id-card', sub: 'Tocá el DNI para girarlo.', cuerpo: `${visorDni(st, f)}${tablaCruce(cruceVivo(st, f), { broker: false })}` })}
          ${documentos(st, f, { interno: true, titulo: 'Legajo y documentación', subir: (t) => audita() && t !== 'qr_arca' && ESTADOS_SUBIDA.includes(f.estado) })}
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
  function avisoQr(q) {
    ui.modal({ title: 'QR de ARCA enviado', size: 'narrow', submitLabel: 'Listo', onSubmit: () => undefined,
      sub: (q.canales || []).length ? `Por ${esc(q.canales.join(' y '))}.` : 'La Ficha no tiene celular ni email: mandale el enlace a mano.',
      body: `${q.asunto ? `<p class="small"><strong>Asunto:</strong> ${esc(q.asunto)}</p>` : ''}${q.texto ? `<div class="fi-mensaje"><p>${esc(q.texto).replace(/\n/g, '<br>')}</p></div>` : ''}<p class="mt-sm">${q.conAvisoClave ? '<span class="fi-chip is-amarillo">Incluye el aviso de cambio de Clave Fiscal</span> La Clave Fiscal guardada se destruyó.' : '<span class="fi-chip is-gris">Sin aviso de Clave Fiscal</span> El afiliado hizo la autogestión.'}</p><p class="small muted">La Ficha pasó a «Cierre definitivo».</p>` });
  }
  function mostrarClave(clave) {
    ui.modal({ title: 'Clave Fiscal de ARCA', size: 'narrow', noFooter: true,
      body: `<div class="fi-link"><input class="input mono" readonly id="fi-clave-vista" value="${esc(clave)}"><button class="btn btn-sm" data-maction="copiar">${icon('copy', 'i-sm')} Copiar</button></div><p class="small muted mt-sm">La consulta quedó registrada. La clave se destruye cuando se envía el QR de ARCA.</p>`,
      onAction: { copiar: async () => { const i = document.getElementById('fi-clave-vista'); try { await navigator.clipboard.writeText(i.value); ui.toast('Copiada.'); } catch (e) { i.select(); } } } });
  }
  function modalMotivo(ctx, tipo) {
    const f = fichaPorId(ctx.sub);
    const rojo = tipo === 'rechazada';
    const lista = motivosDe(ctx.state, tipo);
    const ids = rojo ? V.identificadores(f) : [];
    ui.modal({
      title: rojo ? 'Rechazar la Ficha' : 'Observar la Ficha',
      sub: rojo ? 'Rojo · cierre definitivo. El CUIT del titular y el DNI de todo el grupo pasan a la lista negra y no se pueden volver a cargar.' : 'Amarillo · el broker sube lo que falta y la reenvía; vuelve al mismo paso.',
      body: `${ui.form([{ name: 'motivoId', label: 'Motivo', type: 'select', required: true, span: 2, options: [{ value: '', label: 'Elegí el motivo de la lista' }].concat(lista.map((m) => ({ value: m.id, label: m.texto }))), hint: esAdminPrincipal() ? 'Editás la lista en la pestaña Motivos.' : 'La lista la edita el Administrador Principal.' }, { name: 'comentario', label: 'Comentarios / detalle adicional (opcional)', type: 'textarea', span: 2, hint: `Si lo dejás vacío, el broker ve el motivo y: «${esc(V.AVISO_SIN_COMENTARIO)}»` }].concat(rojo ? [{ name: 'confirmar', label: 'Para confirmar, escribí RECHAZAR', required: true, span: 2, attrs: 'autocomplete="off"' }] : []))}
        ${rojo ? `<div class="fi-alerta is-rojo mt-sm">${icon('lock', 'i-sm')}<div><strong>Pasan a la lista negra:</strong> ${ids.map((i) => `${i.tipo.toUpperCase()} ${esc(i.tipo === 'cuit' ? V.formatoCuit(i.valor) : i.valor)} <span class="muted">(${esc(i.de)})</span>`).join(' · ')}</div></div>` : ''}
        <p class="small muted mt-sm">${icon('message', 'i-sm')} El broker recibe el aviso en su chat privado: Afiliado, CUIT, Nuevo Estado y Motivo / Detalle.</p>`,
      submitLabel: rojo ? 'Rechazar' : 'Observar', danger: rojo,
      onSubmit: (v) => { if (!v.motivoId) { ui.toast('Elegí un motivo de la lista.', 'warn'); return false; } return accion(ctx, rojo ? 'rechazar' : 'observar', v, rojo ? 'Rechazada: el CUIT y los DNI quedaron en la lista negra.' : 'Observada: el broker recibió el aviso.'); }
    });
  }
  async function recargarMotivos(ctx) { try { ctx.state.motivos = await svc().motivos(); } catch (e) { ui.toast(e.message, 'warn'); } ctx.render(); }
  async function cambiarMotivo(ctx, id, cambios) {
    const m = motivosDe(ctx.state, null, true).find((x) => x.id === id);
    if (!m) return;
    try { await svc().editarMotivo(id, Object.assign({ texto: m.texto, activo: m.activo !== false, orden: m.orden }, cambios)); } catch (e) { ui.toast(e.message, 'warn'); }
  }

  /* ---------- Tiempo real y carga de fotos ---------- */
  let ctxVivo = null;
  let escuchando = false;
  let sondeo = null;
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

  /* ---------- Vista ---------- */
  SALUD.vistas.fichas = {
    titulo: 'Fichas',
    modulo: 'ventas',
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      if (esBroker()) {
        if (sub === 'nueva') {
          if (!st.edit || st.editId) Object.assign(st, { edit: vacia(), editId: null, bloqueo: '', ddjjPersona: 'titular' });
          autoPlan(st.edit);
          return `${volver('Tablero de Estados')}${h.pagina({ titulo: 'Nueva Ficha', sub: 'Completá los datos y guardá el borrador para subir el DNI y la documentación.' })}${formulario(st, null)}`;
        }
        if (sub) {
          const f = fichaPorId(sub);
          if (!f) return `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
          if (f.estado === 'borrador') {
            if (st.editId !== f.id) Object.assign(st, { edit: copia(f), editId: f.id, bloqueo: '', ddjjPersona: 'titular' });
            return `${volver('Tablero de Estados')}${h.pagina({ titulo: `${f.numero} · borrador`, sub: 'Cuando esté completa, enviala a Auditoría. Después ya no se puede editar.' })}${formulario(st, f)}`;
          }
          return vistaBroker(st, f);
        }
        return tablero(st);
      }
      if (sub && !TABS.includes(sub)) {
        const f = fichaPorId(sub);
        return f ? fichaInterna(st, f) : `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
      }
      const dem = datos.all('fichas').filter((f) => (slaDe(f) || {}).vencida).length;
      const cuerpo = { demoradas, motivos: catalogoMotivos, listanegra: listaNegra, normativa, integraciones }[sub] || bandeja;
      return `${h.pagina({ titulo: 'Fichas · Módulo Comercial', sub: 'Care Salud, Celsius y MIC. Estado 1 (documentación y aportes) → Estado 2 (telefónica y/o contrato y DDJJ, según el plan) → Estado 3 (Auditoría Médica con hash) → Estado 4 (QR de ARCA y cierre).' })}
        ${h.avisoDemo()}
        ${ui.tabs([{ id: '', label: 'Bandeja', href: '#fichas' }, { id: 'demoradas', label: 'Demoradas', href: '#fichas-demoradas', n: dem || null }, { id: 'motivos', label: 'Motivos', href: '#fichas-motivos' }, { id: 'listanegra', label: 'Lista negra', href: '#fichas-listanegra', n: datos.all('listaNegra').length || null }, { id: 'normativa', label: 'Consulta normativa', href: '#fichas-normativa' }, { id: 'integraciones', label: 'Integraciones', href: '#fichas-integraciones' }], sub)}
        <div class="mt">${cuerpo(st)}</div>`;
    },
    async montar(ctx) {
      const st = ctx.state;
      escuchar(ctx);
      const f = ctx.sub && !TABS.includes(ctx.sub) ? fichaPorId(ctx.sub) : null;
      if (f) cargarFotos(ctx, f);
      if (st.foco) { const x = document.getElementById(st.foco); st.foco = null; if (x) x.focus(); }
      // Con el servidor, la lectura del DNI es asíncrona: se consulta hasta que termina
      clearTimeout(sondeo);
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
      guardar: async (el, e, ctx) => { await guardar(ctx, { aviso: true }); },
      enviar: async (el, e, ctx) => {
        const st = ctx.state;
        const id = st.editId || ctx.sub;
        const f = fichaPorId(id);
        if (!f) return;
        try {
          if (f.estado === 'borrador' && st.editId === id && !(await guardar(ctx, { aviso: false }))) return;
          const re = f.estado === 'observada';
          if (!(await ui.confirm({ title: re ? 'Reenviar a Auditoría' : 'Enviar a Auditoría', message: re ? 'Vuelve al paso en el que estaba.' : 'Una vez enviada no se puede editar. Si Auditoría la observa, solo vas a poder agregar documentos.', confirmLabel: re ? 'Reenviar' : 'Enviar' }))) return;
          await svc().enviar(id);
          Object.assign(st, { edit: null, editId: null });
          ui.toast(re ? 'Reenviada a Auditoría.' : 'Enviada a Auditoría. Seguila en el tablero.');
          ctx.render();
        } catch (err) { ui.toast(err.message, 'warn'); }
      },
      'familiar-agregar': (el, e, ctx) => {
        const st = ctx.state;
        const n = st.edit.familiares.length + 1;
        const id = `fam${Date.now().toString(36)}`;
        st.edit.familiares.push({ id, vinculo: n === 1 ? 'Cónyuge' : 'Hijo/a', nombre: '', apellido: st.edit.titular.apellido || '', dni: '', edad: '' });
        st.edit.ddjj.personas[id] = { respuestas: {} };
        st.foco = idCampo(`familiares.${n - 1}.nombre`);
        ctx.render();
      },
      'familiar-quitar': (el, e, ctx) => { const st = ctx.state; const [x] = st.edit.familiares.splice(Number(el.dataset.i), 1); if (x) delete st.edit.ddjj.personas[x.id]; ctx.render(); },
      'quitar-doc': async (el, e, ctx) => { try { await svc().quitarDoc(ctx.state.editId || ctx.sub, el.dataset.id); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'ver-doc': async (el, e, ctx) => { const u = await svc().urlDoc(ctx.state.editId || ctx.sub, el.dataset.id); if (u) window.open(u, '_blank', 'noopener'); else ui.toast('En la demostración, este documento de ejemplo no tiene archivo.', 'warn'); },
      'dni-girar': (el, e, ctx) => {
        const st = ctx.state;
        const id = el.dataset.id;
        st.dniDorso = Object.assign({}, st.dniDorso, { [id]: !(st.dniDorso || {})[id] });
        // Sin repintar, para que se vea el giro
        document.querySelectorAll('.fi-dni-carta').forEach((c) => { if (c.dataset.id === id) c.classList.toggle('is-dorso', st.dniDorso[id]); });
      },
      'arca-ver': (el, e, ctx) => { ctx.state.verClave = !ctx.state.verClave; ctx.render(); },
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
      predictamen: (el, e, ctx) => accion(ctx, 'predictamen', {}, 'Pre-dictamen actualizado.'),
      'ingreso-aprobar': (el, e, ctx) => { const ck = Object.assign({}, ctx.state.ck); delete ck.id; return accion(ctx, 'fase1', { resultado: 'aprobar', checklist: ck }, 'Estado 1 aprobado.'); },
      observar: (el, e, ctx) => modalMotivo(ctx, 'observada'),
      rechazar: (el, e, ctx) => modalMotivo(ctx, 'rechazada'),
      desistir: (el, e, ctx) => ui.modal({ title: 'Marcar como desistida', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), onSubmit: (v) => accion(ctx, 'desistir', v, 'Desistida.') }),
      'telefonica-conforme': (el, e, ctx) => accion(ctx, 'telefonica', datosTelefonica('conforme'), 'Auditoría telefónica conforme.'),
      'telefonica-no': (el, e, ctx) => {
        const b = datosTelefonica('no_conforme');
        ui.modal({ title: 'Auditoría telefónica no conforme', sub: `La Ficha queda Observada con el motivo «${esc((V.motivoPorCodigo(datos.db, 'telefonica_no_conforme') || {}).texto || 'Auditoría telefónica no conforme')}».`, size: 'narrow', body: ui.form([{ name: 'comentarioBroker', label: 'Comentario para el broker (opcional)', type: 'textarea', hint: `Si lo dejás vacío, ve: «${esc(V.AVISO_SIN_COMENTARIO)}»` }]), submitLabel: 'Registrar', onSubmit: (v) => accion(ctx, 'telefonica', Object.assign(b, v), 'Registrada como no conforme: el broker recibió el aviso.') });
      },
      'enviar-firma': async (el, e, ctx) => { try { const r = await svc().accion(ctx.sub, 'enviar-firma'); if (r.link) ctx.state.link = { id: ctx.sub, url: r.link }; ui.toast(r.demo ? 'Listo para firmar (demostración).' : (r.canales || []).length ? `Enviado por ${r.canales.join(' y ')}.` : 'Enlace generado: copialo y mandalo al afiliado.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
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
      campo: (el, e, ctx) => {
        const st = ctx.state;
        const ruta = el.dataset.ruta.split('.');
        let o = st.edit;
        ruta.slice(0, -1).forEach((k) => { if (o[k] == null) o[k] = {}; o = o[k]; });
        o[ruta[ruta.length - 1]] = el.value;
        // La edad sale de la fecha de nacimiento (si después la cambian a mano, se marca la diferencia)
        if (el.dataset.ruta === 'titular.nacimiento' && /^\d{4}-\d{2}-\d{2}$/.test(el.value)) st.edit.titular.edad = String(V.edadDe({ nacimiento: el.value }, h.hoy()));
        if (/^(titular\.(dni|cuit)|familiares\.\d+\.dni)$/.test(el.dataset.ruta)) verificarIdentidad(ctx);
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
      'arca-auto': (el, e, ctx) => { const a = ctx.state.edit.arca; a.autogestion = el.checked; if (el.checked) a.clave = ''; ctx.render(); },
      'arca-clave': (el, e, ctx) => { ctx.state.edit.arca.clave = el.value; ctx.render(); },
      subir: async (el, e, ctx) => {
        const st = ctx.state;
        const archivo = el.files && el.files[0];
        if (!archivo) return;
        const id = st.editId || ctx.sub;
        const tipo = el.dataset.tipo;
        st.subiendo = { tipo, pct: 0 };
        ctx.render();
        let ultimo = 0;
        try {
          const r = await svc().subir(id, tipo, archivo, (p) => { if (p - ultimo > 0.05 || p === 1) { ultimo = p; st.subiendo = { tipo, pct: p }; ctx.render(); } });
          ui.toast(`${V.TIPOS_DOC[tipo].nombre}: subido.`);
          if (/^dni_/.test(tipo)) st.dniDorso = Object.assign({}, st.dniDorso, { [id]: tipo === 'dni_dorso' });
          if (r && r.qr) avisoQr(r.qr);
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
      'tel-notas': (el, e, ctx) => { if (ctx.state.tel) ctx.state.tel.notas = el.value; }
    }
  };

  /** Guarda el borrador (crea la Ficha la primera vez). La clave de ARCA viaja una sola vez y se guarda cifrada. */
  async function guardar(ctx, { aviso }) {
    const st = ctx.state;
    const e = st.edit;
    const cuerpo = Object.assign({}, e, { arca: V.usaArca(e) ? { autogestion: !!e.arca.autogestion, clave: e.arca.autogestion ? '' : e.arca.clave || '' } : null });
    try {
      if (st.editId) {
        await svc().guardar(st.editId, cuerpo);
        e.arca.clave = '';
        if (aviso) ui.toast('Borrador guardado.');
        ctx.render();
      } else {
        const r = await svc().crear(cuerpo);
        e.arca.clave = '';
        st.editId = r.ficha.id;
        ui.toast(`Ficha ${r.ficha.numero} creada. Ahora subí el DNI y la documentación.`);
        root.location.hash = `#fichas-${r.ficha.id}`;
      }
      return true;
    } catch (err) { ui.toast(err.message, 'warn'); return false; }
  }
  async function accion(ctx, nombreAccion, b, ok) {
    try { await svc().accion(ctx.sub, nombreAccion, b); if (ok) ui.toast(ok); ctx.state.verificacion = null; if (nombreAccion === 'telefonica') ctx.state.tel = null; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); return false; }
    return undefined;
  }
  function datosTelefonica(resultado) {
    const ck = {};
    ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'].forEach((k) => { ck[k] = !!(document.getElementById(`tel-${k}`) || {}).checked; });
    const v = (id) => (document.getElementById(id) || {}).value || '';
    return { resultado, checklist: ck, medio: v('tel-medio'), duracionSeg: (Number(v('tel-dur')) || 0) * 60, grabacionId: v('tel-grab'), notas: v('tel-notas') };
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
