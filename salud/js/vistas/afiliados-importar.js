/* ==========================================================================
   Sistema de Gestión en Salud · Afiliados: Importar Altas y Bajas (ARCA / SSS)
   ---------------------------------------------------------------------------
   Pestaña del módulo Afiliados (#afiliados-importar):
   · Carga: unidad de negocio, período (mes y año), tipo de padrón y el archivo
     (TXT separado o de ancho fijo, CSV o Excel), o el archivo de ejemplo.
   · Resumen y previsualización: el cruce con el padrón y las Fichas aprobadas
     antes de aplicar nada (tarjetas de cálculo y tabla por pestañas).
   · Confirmar y aplicar al Padrón, e historial de importaciones con el detalle
     de cada lote.
   Opera Dirección y administración; Contabilidad y finanzas la ve en modo
   consulta (historial y detalle de cada lote). Como el resto de Afiliados, los
   demás roles no la ven.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, util } = SALUD;
  const { datos, h, calculos: calc } = SALUD;
  const esc = h.esc;
  const P = SALUD.padron;
  const V = SALUD.ventas;
  const svc = () => SALUD.padronServicio;
  const fechas = calc.fechas;

  const UNIDADES = ['care', 'celius', 'myc'];
  const PESTANAS = [
    { id: 'todas', nombre: 'Todas' },
    { id: 'alta', nombre: 'Altas nuevas' },
    { id: 'baja', nombre: 'Bajas' },
    { id: 'continua', nombre: 'Continúan / Cambio de aporte' },
    { id: 'error', nombre: 'Errores' }
  ];
  const EXTENSIONES = ['txt', 'csv', 'xlsx', 'xls'];
  const opera = () => P.puedeImportar(datos.rol);
  const mayuscula = (s) => { const t = String(s || ''); return t.charAt(0).toUpperCase() + t.slice(1); };
  const plural = (n, uno, varios) => `${h.num(n)} ${n === 1 ? uno : varios}`;
  /** «5 altas nuevas · 1 alta con Ficha confirmada · 4 bajas · 18 aportes actualizados» */
  const textoAplicado = (ap) => [
    ap.altas ? plural(ap.altas, 'alta nueva', 'altas nuevas') : '',
    ap.confirmadas ? plural(ap.confirmadas, 'alta con Ficha confirmada', 'altas con Ficha confirmadas') : '',
    ap.reingresos ? plural(ap.reingresos, 'reingreso', 'reingresos') : '',
    ap.bajas ? plural(ap.bajas, 'baja', 'bajas') : '',
    ap.aportes ? plural(ap.aportes, 'aporte actualizado', 'aportes actualizados') : ''
  ].filter(Boolean).join(' · ');

  /** Estado de la pestaña (vive junto al del padrón, en ctx.state.imp). */
  function estado(ctx) {
    const st = ctx.state;
    if (!st.imp) st.imp = { unidad: 'care', periodo: fechas.periodo(h.hoy()), tipo: 'consolidado', previa: null, pestana: 'todas', q: '', limite: 200, cargando: false, aplicando: false, error: '', hecho: null };
    return st.imp;
  }

  /* ---------- Piezas ---------- */
  const segs = (nombre, opciones, valor, deshabilitado, etiqueta) => `<div class="segs is-neutro" role="radiogroup" aria-label="${esc(etiqueta)}">${opciones.map(([v, t]) => `<label class="seg"><input type="radio" name="${nombre}" value="${esc(v)}" data-change="${nombre}"${v === valor ? ' checked' : ''}${deshabilitado ? ' disabled' : ''}><span>${esc(t)}</span></label>`).join('')}</div>`;
  const idPersona = (f) => {
    if (f.cuil) return `<span class="imp-id">${esc(V.formatoCuit(f.cuil))}</span>${f.dni ? `<span class="sub-line">DNI ${esc(f.dni)}</span>` : ''}`;
    const mal = f.cuilArchivo ? `<span class="imp-id">${esc(f.cuilArchivo)}</span><span class="sub-line">CUIL inválido${f.dni ? ` · DNI ${esc(f.dni)}` : ''}</span>` : '';
    return mal || (f.dni ? `<span class="imp-id">DNI ${esc(f.dni)}</span>` : '<span class="muted">Sin CUIL ni DNI</span>');
  };
  const insignia = (t) => {
    const x = String(t || '');
    if (/^Activo/.test(x)) return ui.badge(x, 'cyan');
    if (/^Baja/.test(x)) return ui.badge(x, 'magenta', true);
    if (/^Suspendido/.test(x)) return ui.badge(x, 'magenta', true);
    return ui.badge(x || '—', 'outline');
  };
  const movimiento = (f) => `<span class="imp-mov">${insignia(f.antes)}<span class="flecha" aria-label="pasa a">→</span>${insignia(f.despues)}</span>`;
  const aporte = (f) => {
    if (f.aporte == null) return '<span class="muted">—</span>';
    const cap = Number(f.capitasCalc || f.capitas) || 0;
    return `${h.plata0(f.aporte)}${cap > 1 && f.porCapita != null ? `<span class="sub-line">${cap} cápitas · ${esc(h.$(f.porCapita))} c/u</span>` : ''}`;
  };
  const observacion = (f) => `<span class="imp-obs${f.clase === 'error' ? ' is-error' : ''}">${esc(f.observacion || '')}${f.linea ? `<span class="sub-line">Línea ${esc(f.linea)}${f.hoja ? ` · hoja «${esc(f.hoja)}»` : ''}</span>` : ''}</span>`;

  /** Tabla de filas (vista previa y detalle del lote). */
  function tabla(filas, limite) {
    return ui.table({
      cols: [
        { label: 'CUIL / DNI', cell: idPersona },
        { label: 'Nombre y Apellido', primary: true, cell: (f) => `${esc(f.nombre || '—')}${f.numero ? `<span class="sub-line">${esc(f.numero)}</span>` : ''}` },
        { label: 'Unidad / Plan', cell: (f) => esc(f.plan || '—') },
        { label: 'Aporte informado', cls: 'num', cell: aporte },
        { label: 'Estado anterior → nuevo', cell: movimiento },
        { label: 'Observación del cruce', cell: observacion }
      ],
      rows: filas.slice(0, limite),
      empty: 'No hay registros en esta pestaña.',
      emptyIcon: 'list'
    });
  }
  const filtrar = (filas, pestana, q) => filas.filter((f) => (pestana === 'todas' || f.clase === pestana) && (!q || h.coincide(q, f.nombre, f.cuil, f.dni, f.numero, f.plan, f.observacion)));
  const cuentas = (filas) => { const c = { todas: filas.length }; filas.forEach((f) => { c[f.clase] = (c[f.clase] || 0) + 1; }); return c; };
  function pestanas(filas, activa, accion) {
    const c = cuentas(filas);
    return `<div class="imp-pestanas" role="tablist">${PESTANAS.map((p) => `<button type="button" class="imp-pestana${p.id === activa ? ' is-active' : ''}${p.id === 'error' ? ' is-error' : ''}" role="tab" aria-selected="${p.id === activa}" ${accion}="imp-pestana" data-id="${p.id}">${esc(p.nombre)} <span class="n">${h.num(c[p.id] || 0)}</span></button>`).join('')}</div>`;
  }

  /** Variación neta: «+14 afiliados / +3,2 %» (verde si sube, rojo si baja). */
  function variacion(v) {
    const n = Number(v.neta) || 0;
    const signo = n > 0 ? '+' : n < 0 ? '−' : '';
    const pct = v.pct == null ? '' : ` / ${signo}${h.pct(Math.abs(v.pct) * 100)}`;
    return `<span class="imp-variacion${n > 0 ? ' is-pos' : n < 0 ? ' is-neg' : ''}">${signo}${h.num(Math.abs(n))} <small>${Math.abs(n) === 1 ? 'afiliado' : 'afiliados'}${pct}</small></span>`;
  }
  const lista = (items) => items.filter(Boolean).map((x) => `<span class="imp-desglose">${x}</span>`).join('');

  /** Las seis tarjetas de cálculo (vista previa y detalle del lote). */
  function tarjetas(r, unidadNombre) {
    const a = r.altas, b = r.bajas, c = r.continuan, e = r.errores, ap = r.aportes, v = r.variacion;
    return `<div class="grid grid-kpi imp-kpis">
      ${ui.kpi({ label: 'Registros leídos', value: h.num(r.leidos), hint: lista([`${plural(a.total, 'alta', 'altas')} · ${plural(b.total, 'baja', 'bajas')} · ${plural(c.total, 'continúa', 'continúan')}`, e.total ? `${h.num(e.total)} con error` : 'Sin errores']), ic: 'file' })}
      ${ui.kpi({ label: 'Altas nuevas', value: h.num(a.total), hint: lista([plural(a.ficha, 'con Ficha «Aprobada» lista para activar', 'con Ficha «Aprobada» listas para activar'), `${h.num(a.sinFicha)} alta${a.sinFicha === 1 ? '' : 's'} sin ficha previa`, a.reingreso ? `${h.num(a.reingreso)} reingreso${a.reingreso === 1 ? '' : 's'} (estaban de baja)` : '']), ic: 'user-plus' })}
      ${ui.kpi({ label: 'Bajas detectadas', value: h.num(b.total), hint: b.total ? lista(b.motivos.map((m) => `${esc(m.nombre)}: ${h.num(m.cantidad)}`).concat(b.yaBaja ? [`${h.num(b.yaBaja)} ya estaba${b.yaBaja === 1 ? '' : 'n'} de baja`] : [])) : 'Ninguna baja en el archivo.', ic: 'logout', tone: b.efectivas ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Variación neta del padrón', value: variacion(v), hint: lista([`De ${h.num(v.antes)} a ${plural(v.despues, 'afiliado activo', 'afiliados activos')} en ${esc(unidadNombre)}`, a.ficha ? 'Las altas con Ficha ya estaban activas: no cambian el total.' : '']), ic: v.neta < 0 ? 'trend-down' : 'trend-up', tone: v.neta < 0 ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Aportes del lote', value: ap.registros ? h.$(ap.total) : '—', hint: !ap.registros ? 'El archivo no informa aportes.' : lista([`Promedio per cápita ${esc(h.$(ap.promedio))} · ${plural(ap.capitas, 'cápita', 'cápitas')}`, ap.bajoMinimo ? `<span class="imp-alerta">${icon('alert', 'i-sm')} ${h.num(ap.bajoMinimo)} afiliado${ap.bajoMinimo === 1 ? '' : 's'} PMO por debajo del aporte mínimo (${esc(h.$(ap.minimo))})</span>` : `<span class="imp-ok">Ningún PMO por debajo del mínimo (${esc(h.$(ap.minimo))})</span>`]), ic: 'coins', tone: ap.bajoMinimo ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Registros con error', value: h.num(e.total), hint: e.total ? lista(e.porTipo.map((x) => `${esc(x.nombre)}: ${h.num(x.cantidad)}`).concat(['Se muestran aparte y no frenan el resto.'])) : 'Todos los registros se pudieron cruzar.', ic: 'alert', tone: e.total ? 'magenta' : '' })}
    </div>`;
  }
  const avisos = (lista) => (lista && lista.length ? `<div class="imp-avisos">${lista.map((a) => `<div class="note">${icon('info', 'i-sm')}<div>${esc(a)}</div></div>`).join('')}</div>` : '');
  /** Cuántos cambios aplica el lote (altas, bajas efectivas y aportes de los que continúan). */
  const aplicables = (filas) => filas.filter((f) => (f.clase === 'alta') || (f.clase === 'baja' && f.subtipo === 'efectiva') || (f.clase === 'continua' && f.subtipo !== 'integrante' && f.aporte != null)).length;

  /* ---------- Pantalla ---------- */
  function cabecera() {
    // La pestaña «Padrón de afiliados» solo para quien puede abrir Afiliados (Dirección y Contabilidad)
    const padron = SALUD.modelo.veAfiliados(datos.rol);
    return `${h.pagina({ titulo: padron ? 'Afiliados' : 'Altas y bajas del padrón', sub: 'Importá el padrón de altas y bajas que informan ARCA o la Superintendencia de Servicios de Salud: el sistema lo cruza por CUIL/DNI con el padrón y las Fichas aprobadas, y te muestra el resultado antes de aplicar nada.' })}
      ${padron ? `<nav class="tabs" role="tablist"><a class="tab" role="tab" aria-selected="false" href="#afiliados">${icon('users', 'i-sm')} Padrón de afiliados</a><a class="tab tab-padron is-active" role="tab" aria-selected="true" href="#afiliados-importar">${icon('upload', 'i-sm')} Importar Altas y Bajas (ARCA / SSS)</a></nav>` : ''}`;
  }

  function carga(im) {
    const consulta = !opera();
    const dis = consulta || im.cargando || im.aplicando ? ' disabled' : '';
    const [anio, mes] = im.periodo.split('-').map(Number);
    const actual = Number(h.hoy().slice(0, 4));
    const anios = []; for (let y = actual - 3; y <= actual + 1; y++) anios.push(y);
    const cuerpo = `
      <div class="imp-campos">
        <div class="imp-campo"><span class="lbl">Unidad de negocio</span>${segs('imp-unidad', UNIDADES.map((u) => [u, P.nombreUnidad(u)]), im.unidad, consulta, 'Unidad de negocio')}</div>
        <div class="imp-campo"><span class="lbl">Período</span><div class="imp-periodo">
          <select class="select" data-change="imp-mes" aria-label="Mes del período"${consulta ? ' disabled' : ''}>${fechas.MESES.map((m, i) => `<option value="${i + 1}"${i + 1 === mes ? ' selected' : ''}>${esc(mayuscula(m))}</option>`).join('')}</select>
          <select class="select" data-change="imp-anio" aria-label="Año del período"${consulta ? ' disabled' : ''}>${anios.map((y) => `<option value="${y}"${y === anio ? ' selected' : ''}>${y}</option>`).join('')}</select>
        </div></div>
        <div class="imp-campo"><span class="lbl">Tipo de padrón</span>${segs('imp-tipo', P.TIPOS.map((t) => [t.id, t.nombre]), im.tipo, consulta, 'Tipo de padrón')}</div>
      </div>
      <div class="imp-drop${im.cargando ? ' is-ocupado' : ''}${consulta ? ' is-consulta' : ''}" id="imp-drop">
        ${icon(im.cargando ? 'refresh' : 'file-up')}
        <div class="titulo">${im.cargando ? 'Leyendo el archivo y cruzándolo con el padrón…' : consulta ? 'Subir y aplicar archivos es solo para Dirección y administración' : 'Arrastrá acá el archivo del padrón o elegilo desde tu computadora'}</div>
        <div class="formatos">TXT separado por «;», «|» o tabulación, o de ancho fijo de ARCA/SSS · CSV · Excel (.xlsx o .xls) · hasta 15 MB. El formato se reconoce solo.</div>
        <div class="acciones">
          <button type="button" class="btn btn-primary btn-sm" data-action="imp-elegir"${dis}>${icon('upload', 'i-sm')} Elegir archivo</button>
          <button type="button" class="btn btn-sm" data-action="imp-ejemplo"${dis}>${icon('sparkles', 'i-sm')} Probar con archivo de ejemplo ARCA/SSS</button>
        </div>
      </div>
      <div class="imp-pie"><button type="button" class="link" data-action="imp-diseno">${icon('list', 'i-sm')} Ver el diseño de registro del ancho fijo</button><span>Nada cambia en el padrón hasta que confirmás.</span></div>
      ${im.error ? `<div class="note is-magenta" role="alert">${icon('alert', 'i-sm')}<div>${esc(im.error)}</div></div>` : ''}`;
    return h.tarjeta({ titulo: 'Cargar el padrón de ARCA / SSS', sub: 'Elegí la unidad, el período y el tipo de padrón; después subí el archivo o probá con el de ejemplo.', ic: 'database', cuerpo }).replace('class="pcard"', 'class="pcard imp-carga"');
  }

  function previsualizacion(im) {
    const pv = im.previa;
    if (!pv) return '';
    const r = pv.resultado.resumen;
    const filas = pv.resultado.filas;
    const unidadNombre = P.nombreUnidad(pv.unidad);
    const vista = filtrar(filas, im.pestana, im.q);
    const n = aplicables(filas);
    const tipo = P.tipoPorId(pv.tipo);
    return `<section class="imp-previa" aria-labelledby="imp-previa-t">
      <div class="imp-sec-head"><div>
        <h2 id="imp-previa-t">${icon('eye', 'i-sm')} Resumen y previsualización</h2>
        <p>${esc(unidadNombre)} · ${esc(P.etiquetaPeriodo(pv.periodo))} · ${esc(tipo ? tipo.nombre : '')}${pv.ejemplo ? ' · <strong>archivo de ejemplo</strong>' : ''}</p>
      </div><div class="imp-archivo"><span>Archivo: <strong>${esc(pv.archivo.nombre)}</strong></span><span>${esc(util.fmtBytes(pv.archivo.tamano))}</span><span>${esc(pv.lectura.detalle || '')}</span></div></div>
      ${avisos(pv.resultado.avisos)}
      ${tarjetas(r, unidadNombre)}
      <div class="imp-filtros">${pestanas(filas, im.pestana, 'data-action')}
        <label class="search">${icon('search', 'i-sm')}<input class="input" id="imp-buscar" type="search" placeholder="Buscar por CUIL, DNI o nombre…" value="${esc(im.q)}" data-input="imp-buscar" autocomplete="off"></label></div>
      ${tabla(vista, im.limite)}
      ${vista.length > im.limite ? `<div class="center mt"><button type="button" class="btn btn-sm" data-action="imp-mas">Mostrar más (${h.num(vista.length - im.limite)})</button></div>` : ''}
      ${opera() ? `<div class="imp-confirmar">
        <span class="resumen">${n ? `Se aplican <strong>${h.num(n)}</strong> ${n === 1 ? 'cambio' : 'cambios'} al padrón de ${esc(unidadNombre)}.${r.errores.total ? (r.errores.total === 1 ? ' El registro con error queda afuera.' : ` Los ${h.num(r.errores.total)} registros con error quedan afuera.`) : ''}` : 'Este archivo no tiene cambios para aplicar.'}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-action="imp-descartar"${im.aplicando ? ' disabled' : ''}>${icon('x', 'i-sm')} Descartar</button>
        <button type="button" class="btn btn-primary" data-action="imp-aplicar"${!n || im.aplicando ? ' disabled' : ''}>${icon('check-circle', 'i-sm')} ${im.aplicando ? 'Aplicando…' : 'Confirmar y aplicar al Padrón'}</button>
      </div>` : ''}
    </section>`;
  }

  function hecho(im) {
    const l = im.hecho ? datos.all('importacionesPadron').find((x) => x.id === im.hecho) : null;
    if (!l) return '';
    return `<div class="note imp-hecho" role="status">${icon('check-circle', 'i-sm')}<div><strong>Lote ${esc(l.numero)} aplicado al padrón de ${esc(l.unidadNombre)}.</strong> ${esc(textoAplicado(l.aplicado || {}) || 'Sin cambios.')}
      <div class="row mt-sm"><button type="button" class="btn btn-sm" data-action="imp-ver-padron" data-id="${esc(l.id)}">${icon('users', 'i-sm')} Ver estos afiliados en el padrón</button><button type="button" class="btn btn-sm btn-ghost" data-action="imp-lote" data-id="${esc(l.id)}">${icon('eye', 'i-sm')} Ver detalle del lote</button></div></div></div>`;
  }

  function historial() {
    const lotes = datos.all('importacionesPadron').slice().sort((a, z) => String(z.creadoEn).localeCompare(String(a.creadoEn)));
    const neta = (v) => { const n = Number(v && v.neta) || 0; return `<span class="money imp-neta${n > 0 ? ' is-pos' : n < 0 ? ' is-neg' : ''}">${n > 0 ? '+' : n < 0 ? '−' : ''}${h.num(Math.abs(n))}</span>${v && v.pct != null ? `<span class="sub-line">${n > 0 ? '+' : n < 0 ? '−' : ''}${h.pct(Math.abs(v.pct) * 100)}</span>` : ''}`; };
    return `<section class="imp-historial" aria-labelledby="imp-hist-t">
      <div class="imp-sec-head"><div><h2 id="imp-hist-t">${icon('history', 'i-sm')} Historial de importaciones</h2><p>Cada lote aplicado, con quién lo importó, cuándo y qué cambió.</p></div></div>
      ${ui.table({
        cols: [
          { label: 'Fecha y hora', cell: (l) => `${esc(util.fmtDateTime(l.creadoEn))}<span class="sub-line">${esc(l.numero)}</span>` },
          { label: 'Usuario que importó', primary: true, cell: (l) => `${esc((l.usuario && l.usuario.nombre) || '—')}${l.usuario && l.usuario.usuario ? `<span class="sub-line">${esc(l.usuario.usuario)}</span>` : ''}` },
          { label: 'Unidad de negocio', cell: (l) => esc(l.unidadNombre || P.nombreUnidad(l.unidad)) },
          { label: 'Período', cell: (l) => `${esc(l.periodoNombre || P.etiquetaPeriodo(l.periodo))}<span class="sub-line">${esc(l.tipoNombre || '')}</span>` },
          { label: 'Archivo', cell: (l) => `<span class="imp-archivo-nombre">${esc((l.archivo && l.archivo.nombre) || '—')}</span>${l.archivo && l.archivo.tamano ? `<span class="sub-line">${esc(util.fmtBytes(l.archivo.tamano))}</span>` : ''}` },
          { label: 'Altas', cls: 'num', cell: (l) => h.num(l.resumen.altas.total) },
          { label: 'Bajas', cls: 'num', cell: (l) => h.num(l.resumen.bajas.total) },
          { label: 'Variación neta', cls: 'num', cell: (l) => neta(l.resumen.variacion) },
          { label: '', cls: 'right', mlabel: '', cell: (l) => `<button type="button" class="btn btn-sm" data-action="imp-lote" data-id="${esc(l.id)}">${icon('eye', 'i-sm')} Ver detalle del lote</button>` }
        ],
        rows: lotes,
        empty: 'Todavía no se importó ningún padrón.',
        emptyIcon: 'history'
      })}
    </section>`;
  }

  function render(ctx) {
    const im = estado(ctx);
    return `${cabecera()}
      ${opera() ? '' : `<div class="note imp-nota">${icon('eye', 'i-sm')}<div><strong>Modo consulta.</strong> Ves el historial y el detalle de cada lote importado. Subir archivos y aplicarlos al padrón lo hace Dirección y administración.</div></div>`}
      ${carga(im)}
      ${hecho(im)}
      ${previsualizacion(im)}
      ${historial()}`;
  }

  /* ---------- Cargar y recalcular ---------- */
  async function cargar(ctx, fuente, ejemplo) {
    const im = estado(ctx);
    if (!opera() || im.cargando) return;
    const nombre = String((fuente && (fuente.name || fuente.nombre)) || '');
    const ext = (nombre.match(/\.([a-z0-9]+)$/i) || [])[1];
    if (!ejemplo && (!ext || !EXTENSIONES.includes(ext.toLowerCase()))) {
      im.error = `«${nombre || 'El archivo'}» no es un formato admitido: subí un .txt, .csv, .xlsx o .xls.`;
      ctx.render();
      return;
    }
    im.cargando = true; im.error = ''; im.hecho = null;
    ctx.render();
    try {
      const archivo = await svc().leer(fuente);
      const previa = await svc().vistaPrevia({ archivo, unidad: im.unidad, periodo: im.periodo, tipo: im.tipo });
      previa.ejemplo = !!ejemplo;
      Object.assign(im, { previa, pestana: 'todas', q: '', limite: 200 });
    } catch (e) {
      im.previa = null;
      im.error = (e && e.message) || 'No se pudo leer el archivo.';
    } finally {
      im.cargando = false;
      ctx.render();
    }
  }
  function ejemplo(ctx) {
    const im = estado(ctx);
    try {
      const ej = svc().ejemplo({ unidad: im.unidad, periodo: im.periodo, tipo: im.tipo });
      cargar(ctx, { nombre: ej.nombre, texto: ej.texto }, true);
    } catch (e) { im.error = e.message; ctx.render(); }
  }
  /** Cambió la unidad, el período o el tipo: el ejemplo se arma de nuevo; un archivo propio se vuelve a cruzar. */
  function recalcular(ctx) {
    const im = estado(ctx);
    im.hecho = null;
    if (!im.previa) { im.error = ''; ctx.render(); return; }
    if (im.previa.ejemplo) { im.previa = null; ejemplo(ctx); return; }
    try {
      im.previa = Object.assign(svc().recalcular(im.previa, { unidad: im.unidad, periodo: im.periodo, tipo: im.tipo }), { ejemplo: false });
      im.error = '';
    } catch (e) { im.error = e.message; }
    ctx.render();
  }

  async function aplicar(ctx) {
    const im = estado(ctx);
    const pv = im.previa;
    if (!pv || !opera() || im.aplicando) return;
    const r = pv.resultado.resumen;
    const unidadNombre = P.nombreUnidad(pv.unidad);
    const ok = await ui.confirm({
      title: 'Confirmar y aplicar al Padrón',
      message: [
        `Se aplican al padrón de <strong>${esc(unidadNombre)}</strong> (${esc(P.etiquetaPeriodo(pv.periodo))}): ${plural(r.altas.total, 'alta', 'altas')}, ${plural(r.bajas.efectivas, 'baja', 'bajas')} y los aportes de ${plural(r.continuan.total, 'afiliado que continúa', 'afiliados que continúan')}.`,
        r.bajas.efectivas ? (r.bajas.efectivas === 1 ? 'La baja queda con «Pendiente baja de credencial».' : 'Las bajas quedan con «Pendiente baja de credencial».') : '',
        r.errores.total ? (r.errores.total === 1 ? 'El registro con error no se aplica.' : `Los ${h.num(r.errores.total)} registros con error no se aplican.`) : ''
      ].filter(Boolean).join(' '),
      confirmLabel: 'Confirmar y aplicar'
    });
    if (!ok) return;
    im.aplicando = true;
    ctx.render();
    try {
      const lote = await svc().aplicar({ archivo: pv.archivo, unidad: pv.unidad, periodo: pv.periodo, tipo: pv.tipo });
      Object.assign(im, { previa: null, hecho: lote.id, error: '' });
      ui.toast(`Lote ${lote.numero} aplicado al padrón de ${unidadNombre}.`);
    } catch (e) {
      im.error = (e && e.message) || 'No se pudo aplicar el lote.';
      ui.toast(im.error, 'warn');
    } finally {
      im.aplicando = false;
      ctx.render();
    }
  }

  /* ---------- Detalle del lote ---------- */
  function verLote(id) {
    const l = datos.all('importacionesPadron').find((x) => x.id === id);
    if (!l) { ui.toast('No se encontró ese lote.', 'warn'); return; }
    let pestana = 'todas', q = '';
    const aplicado = textoAplicado(l.aplicado || {}) || 'sin cambios';
    const d = ui.modal({
      title: `Lote ${l.numero} · ${l.unidadNombre} · ${l.periodoNombre}`,
      sub: `${esc(l.tipoNombre || '')} · importado por <strong>${esc((l.usuario && l.usuario.nombre) || '—')}</strong> el ${esc(util.fmtDateTime(l.creadoEn))}`,
      size: 'wide',
      noFooter: true,
      body: `
        <div class="imp-lote-meta">
          <span>Archivo: <strong>${esc((l.archivo && l.archivo.nombre) || '—')}</strong>${l.archivo && l.archivo.tamano ? ` · ${esc(util.fmtBytes(l.archivo.tamano))}` : ''}${l.archivo && l.archivo.detalle ? ` · ${esc(l.archivo.detalle)}` : ''}</span>
          <span>Aplicado: ${esc(aplicado)}.</span>
          ${l.archivo && l.archivo.hash ? `<span>Huella SHA-256 del archivo: <code>${esc(l.archivo.hash)}</code></span>` : ''}
        </div>
        ${avisos(l.avisos)}
        ${tarjetas(l.resumen, l.unidadNombre)}
        <div class="imp-filtros"><div id="imp-lote-pestanas">${pestanas(l.filas || [], pestana, 'data-maction')}</div>
          <label class="search">${icon('search', 'i-sm')}<input class="input" id="imp-lote-buscar" type="search" placeholder="Buscar por CUIL, DNI o nombre…" autocomplete="off"></label></div>
        <div id="imp-lote-tabla">${tabla(filtrar(l.filas || [], pestana, q), 500)}</div>
        ${l.recortadas ? `<p class="muted small mt">El detalle guarda ${h.num((l.filas || []).length)} registros: primero los que cambiaron y los errores. ${l.recortadas === 1 ? 'Otro siguió' : `Otros ${h.num(l.recortadas)} siguieron`} sin cambios.</p>` : ''}
        <div class="row mt"><button type="button" class="btn btn-sm" data-maction="imp-lote-csv">${icon('download', 'i-sm')} Descargar el detalle (CSV)</button></div>`,
      onAction: {
        'imp-pestana': (a) => { pestana = a.dataset.id; actualizar(); },
        'imp-lote-csv': () => h.csv(`lote-${l.numero}-${l.unidad}-${String(l.periodo).replace('-', '')}.csv`, [['Línea', 'Clase', 'Detalle', 'CUIL', 'DNI', 'Nombre y Apellido', 'Unidad / Plan', 'Aporte informado', 'Estado anterior', 'Estado nuevo', 'Observación del cruce', 'Número de afiliado']].concat((l.filas || []).map((f) => [f.linea, f.clase, f.subtipo, f.cuil || f.cuilArchivo || '', f.dni, f.nombre, f.plan, f.aporte == null ? '' : h.csvNum(f.aporte), f.antes, f.despues, f.observacion, f.numero])))
      },
      onMount: (dlg) => {
        const inp = dlg.querySelector('#imp-lote-buscar');
        if (inp) inp.addEventListener('input', () => { q = inp.value; actualizar(); });
      }
    });
    function actualizar() {
      const p = d.querySelector('#imp-lote-pestanas');
      const t = d.querySelector('#imp-lote-tabla');
      if (p) p.innerHTML = pestanas(l.filas || [], pestana, 'data-maction');
      if (t) t.innerHTML = tabla(filtrar(l.filas || [], pestana, q), 500);
    }
  }

  /** Cómo viene cada dato en el ancho fijo. */
  const FORMATO = {
    cuil: '11 dígitos, sin guiones',
    tipoDoc: 'Código del tipo de documento',
    dni: 'Números, sin puntos',
    apellidoNombre: 'Texto, completado con espacios',
    sexo: 'F, M o X',
    parentesco: '00 titular; otro código, familiar',
    cuitEmpleador: '11 dígitos, sin guiones',
    movimiento: 'A alta · B baja · M o vacío, continúa',
    capitas: 'Cantidad de integrantes'
  };
  const FECHA = { AAAAMMDD: 'Año, mes y día (AAAAMMDD)', AAAAMM: 'Año y mes (AAAAMM)' };
  const formatoDe = (c) => {
    if (c.campo === 'motivo') return P.MOTIVOS_BAJA.map((m) => `${String(m.codigos[0]).padStart(2, '0')} ${m.nombre.toLowerCase()}`).join(' · ');
    if (c.formato) return FECHA[c.formato] || c.formato;
    if (c.decimales) return `Importe con ${c.decimales} decimales, sin coma (000001850000 = $ 18.500,00)`;
    return FORMATO[c.campo] || '—';
  };

  /** Diseño de registro del ancho fijo (el de fábrica y los propios de config.padron.disenos). */
  function diseno() {
    const lista = P.disenosDe(datos.db);
    ui.modal({
      title: 'Diseño de registro del ancho fijo',
      sub: 'Cómo se leen los TXT de ancho fijo. No es un diseño oficial: si el archivo de ARCA o de la SSS viene con otras posiciones, se carga uno propio en la configuración, sin tocar código.',
      size: 'wide',
      noFooter: true,
      body: lista.map((dz) => `<h3 class="ficha-title">${icon('list', 'i-sm')} ${esc(dz.nombre || dz.id)} · ${h.num(dz.largo)} caracteres por línea</h3>
        <div class="imp-diseno">${ui.table({ cols: [{ label: 'Dato', primary: true, cell: (c) => esc(P.nombreCampo(c.campo)) }, { label: 'Desde', cls: 'num', cell: (c) => h.num(c.desde) }, { label: 'Largo', cls: 'num', cell: (c) => h.num(c.largo) }, { label: 'Formato', cell: (c) => esc(formatoDe(c)) }], rows: dz.campos })}</div>`).join('')
        + '<p class="muted small mt">También se leen los archivos con columnas separadas por «;», «|», tabulación o coma (con o sin encabezado) y los Excel: ahí las columnas se reconocen por su nombre (CUIL, DNI, Apellido y nombre, Movimiento, Fecha, Motivo, Aporte…).</p>'
    });
  }

  /* ---------- Para la vista de Afiliados ---------- */
  SALUD.afiliadosImportar = {
    render,
    /** Arrastrar y soltar el archivo sobre la zona de carga. */
    montar(ctx) {
      const z = root.document.getElementById('imp-drop');
      if (!z || !opera()) return;
      ['dragenter', 'dragover'].forEach((t) => z.addEventListener(t, (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; z.classList.add('is-sobre'); }));
      ['dragleave', 'dragend'].forEach((t) => z.addEventListener(t, (e) => { if (!z.contains(e.relatedTarget)) z.classList.remove('is-sobre'); }));
      z.addEventListener('drop', (e) => {
        e.preventDefault();
        z.classList.remove('is-sobre');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) cargar(ctx, f, false);
      });
    },
    acciones: {
      'imp-elegir': async (el, e, ctx) => { const f = await h.elegirArchivo('.txt,.csv,.xlsx,.xls'); if (f) cargar(ctx, f, false); },
      'imp-ejemplo': (el, e, ctx) => ejemplo(ctx),
      'imp-descartar': (el, e, ctx) => { const im = estado(ctx); Object.assign(im, { previa: null, error: '' }); ctx.render(); },
      'imp-aplicar': (el, e, ctx) => aplicar(ctx),
      'imp-pestana': (el, e, ctx) => { const im = estado(ctx); im.pestana = el.dataset.id; im.limite = 200; ctx.render(); },
      'imp-mas': (el, e, ctx) => { estado(ctx).limite += 300; ctx.render(); },
      'imp-lote': (el) => verLote(el.dataset.id),
      'imp-diseno': () => diseno(),
      'imp-ver-padron': (el, e, ctx) => { Object.assign(ctx.state, { lote: el.dataset.id, estado: '', plan: '', tipo: '', deuda: false, q: '', limite: 100 }); ctx.ir('#afiliados'); }
    },
    cambios: {
      'imp-unidad': (el, e, ctx) => { estado(ctx).unidad = el.value; recalcular(ctx); },
      'imp-tipo': (el, e, ctx) => { estado(ctx).tipo = el.value; recalcular(ctx); },
      'imp-mes': (el, e, ctx) => { const im = estado(ctx); im.periodo = `${im.periodo.slice(0, 4)}-${String(el.value).padStart(2, '0')}`; recalcular(ctx); },
      'imp-anio': (el, e, ctx) => { const im = estado(ctx); im.periodo = `${el.value}-${im.periodo.slice(5, 7)}`; recalcular(ctx); }
    },
    entradas: {
      'imp-buscar': (el, e, ctx) => { const im = estado(ctx); im.q = el.value; im.limite = 200; ctx.render(); }
    }
  };
})(window);
