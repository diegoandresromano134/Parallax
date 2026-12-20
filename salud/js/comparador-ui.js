/* ==========================================================================
   Sistema de Gestión en Salud · Prestadores y convenios
   Solapa «Comparador entre empresas (IA)»
   ---------------------------------------------------------------------------
   SALUD.comparadorUI: la solapa que va a la derecha de MyC en Prestadores y
   convenios (#prestadores-comparador). Cruza los prestadores con convenio
   vigente en 2 o en las 3 empresas (Care Salud, Celius y MyC) y compara lo que
   paga cada una, práctica por práctica:
   · tarjetas de resumen (compartidos, prácticas con diferencia, ahorro);
   · filtros: prestador o práctica, zona y «Mostrar solo valores con diferencia»;
   · panel «Oportunidades detectadas por IA», desplegable por prestador, con la
     propuesta de negociación lista para copiar;
   · tabla comparativa con el estado de la renegociación (un clic lo avanza).
   La operan Prestadores y convenios y Dirección; Dirección médica la consulta
   en solo lectura. Los cálculos están en js/core/comparador-empresas.js.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, util } = SALUD;
  const { datos, h } = SALUD;
  const P = SALUD.prestacional;
  const C = SALUD.comparadorEmpresas;
  const esc = h.esc;
  const PUI = () => SALUD.prestacionalUI;
  const PASO = 40;

  const ve = () => SALUD.modelo.veComparadorEmpresas(datos.rol);
  const opera = () => SALUD.modelo.operaComparadorEmpresas(datos.rol) && datos.escribe('renegociaciones');
  const yo = () => (datos.usuario && (datos.usuario.nombre || datos.usuario.usuario)) || '';
  const nivelPct = (p) => (p >= C.UMBRAL_ROJO ? 'rojo' : 'ambar');
  const analizar = (st) => C.analizar(datos.db, { hoy: h.hoy(), zona: st.cmpZona || '', texto: st.cmpQ || '' });

  /* ---------- Solapas (las mismas de Prestadores y convenios, con la del comparador activa) ---------- */
  function solapas(st) {
    const activos = datos.all('prestadores').filter((p) => p.estado !== 'Baja');
    const conteos = { todas: activos.length };
    P.EMPRESAS.forEach((e) => { conteos[e.id] = activos.filter((p) => P.unidadesDe(p).includes(e.id)).length; });
    return PUI().solapasEmpresa(st, conteos, 'empresa', { comparador: true, enComparador: true });
  }

  /* ---------- Tarjetas de resumen ---------- */
  function tarjetas(r) {
    const s = r.resumen;
    const estados = [s.pendientes ? `${s.pendientes} pendiente${s.pendientes === 1 ? '' : 's'}` : '', s.enNegociacion ? `${s.enNegociacion} en negociación` : '', s.equiparados ? `${s.equiparados} equiparada${s.equiparados === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
    return `<div class="grid grid-kpi cmp-kpis">
      ${ui.kpi({ label: 'Prestadores compartidos', value: String(s.compartidos), hint: `Con convenio en 2 o más empresas · ${s.tresEmpresas} con las tres · ${s.prestadoresConDiferencia} con diferencias`, ic: 'office' })}
      ${ui.kpi({ label: 'Prácticas con diferencia de valor', value: String(s.practicasConDiferencia), hint: `De ${s.practicasComparadas} comparadas${estados ? ` · ${estados}` : ''}`, ic: 'scale', tone: s.practicasConDiferencia ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Ahorro mensual estimado', value: C.pesos(s.ahorroMes), hint: `${C.pesos(s.ahorroAnual)} por año si las empresas más caras igualan el mejor valor ya negociado${s.acordadoMes ? ` · ya acordado: ${C.pesos(s.acordadoMes)} por mes` : ''}`, ic: 'coins' })}
    </div>`;
  }

  /* ---------- Filtros ---------- */
  function filtros(st) {
    return `<div class="toolbar cmp-filtros">
      <label class="search">${icon('search', 'i-sm')}<input class="input" id="cmp-buscar" type="search" placeholder="Prestador, práctica o código" value="${esc(st.cmpQ || '')}" data-input="cmp-buscar" autocomplete="off" aria-label="Buscar por nombre de prestador o por práctica / nomenclador"></label>
      <select class="select" id="cmp-zona" data-change="cmp-zona" aria-label="Zona geográfica"><option value=""${!st.cmpZona ? ' selected' : ''}>Todas las zonas</option>${P.ZONAS.map((z) => `<option${st.cmpZona === z ? ' selected' : ''}>${esc(z)}</option>`).join('')}</select>
      <label class="switch cmp-solo"><input type="checkbox" id="cmp-solo-dif" data-change="cmp-solo-dif"${st.cmpTodo ? '' : ' checked'}><span class="track"></span>Mostrar solo valores con diferencia</label>
    </div>`;
  }

  /* ---------- Oportunidades detectadas por IA ---------- */
  const abierto = (st, pid, i) => (st.cmpAbiertos && Object.prototype.hasOwnProperty.call(st.cmpAbiertos, pid) ? st.cmpAbiertos[pid] : i === 0);

  function oportunidad(o, i, st) {
    const filas = o.filas;
    const refCuenta = filas.filter((f) => f.ref.includes(o.referencia)).length;
    const porEmpresa = P.EMPRESAS.filter((e) => o.porEmpresa[e.id] > 0).map((e) => `<span class="cmp-op-emp">${PUI().empresa(e.id)} <strong>${C.pesos(o.porEmpresa[e.id])}</strong> por mes</span>`).join('');
    const sinVol = filas.every((f) => f.sinVolumen);
    const pie = opera()
      ? `<button type="button" class="btn btn-sm btn-primary" data-action="cmp-propuesta" data-id="${esc(o.prestadorId)}">${icon('sparkles', 'i-sm')} Generar propuesta / argumento de negociación IA</button>`
      : `<span class="muted small cmp-solo-lectura">${icon('lock', 'i-sm')} Solo lectura: la propuesta y el estado de la renegociación los manejan Prestadores y convenios y Dirección.</span>`;
    return `<details class="cmp-op" data-op="${esc(o.prestadorId)}"${abierto(st, o.prestadorId, i) ? ' open' : ''}>
      <summary>
        <span class="cmp-op-nombre"><strong>${esc(o.nombre)}</strong><span class="sub-line">${esc([o.zona, o.localidad].filter(Boolean).join(' · '))}</span></span>
        <span class="cmp-op-datos">
          ${PUI().empresas(o.empresas)}
          <span class="cmp-op-n">${filas.length} práctica${filas.length === 1 ? '' : 's'} a equiparar${o.enNegociacion ? ` · ${o.enNegociacion} en negociación` : ''}</span>
          <span class="cmp-brecha is-${nivelPct(o.maxBrechaPct)}">hasta ${esc(C.pct(o.maxBrechaPct))}</span>
          <span class="cmp-op-ahorro">${o.ahorroMes > 0 ? `${C.pesos(o.ahorroMes)}<small> /mes</small>` : '<small>sin consumo registrado</small>'}</span>
        </span>
      </summary>
      <div class="cmp-op-cuerpo">
        <p class="cmp-op-ref">${icon('check', 'i-sm')} Valor de referencia: ${PUI().empresa(o.referencia)} tiene el mejor valor del grupo en ${refCuenta} de ${filas.length} práctica${filas.length === 1 ? '' : 's'}.</p>
        <ol class="cmp-op-filas">${filas.map((f) => `<li>
          <p class="cmp-frase">${esc(C.frase(f, { conPrestador: false }))}${f.estado === 'negociacion' ? ` ${ui.badge('En negociación', 'cyan')}` : ''}</p>
          <p class="cmp-reco">${icon('arrow-right', 'i-sm')}<span>${esc(C.recomendacion(f))}</span></p>
        </li>`).join('')}</ol>
        ${porEmpresa ? `<div class="cmp-op-ahorros"><span class="muted small">Ahorro estimado por empresa:</span>${porEmpresa}</div>` : sinVol ? '<p class="muted small">Sin consumo registrado de estos códigos en los últimos 6 meses: el ahorro no se estima.</p>' : ''}
        <div class="cmp-op-pie">${pie}</div>
      </div>
    </details>`;
  }

  function panelIA(r, st) {
    const ops = r.oportunidades;
    const otros = r.prestadores.length - ops.length;
    const total = ops.reduce((s, o) => s + o.ahorroMes, 0);
    const cuerpo = ops.length
      ? `<p class="cmp-ia-resumen"><strong>${ops.length} prestador${ops.length === 1 ? '' : 'es'} para renegociar</strong>${total > 0 ? ` · ahorro potencial de <strong>${C.pesos(total)} por mes</strong>` : ''}. Tocá cada uno para ver el análisis.</p>
        <div class="cmp-ops">${ops.map((o, i) => oportunidad(o, i, st)).join('')}</div>
        ${otros > 0 ? `<p class="muted small cmp-ia-otros">${otros === 1 ? 'El otro prestador compartido no tiene' : `Los otros ${otros} prestadores compartidos no tienen`} diferencias pendientes: las empresas pagan lo mismo o ya figuran como equiparadas.</p>` : ''}`
      : `<div class="empty">${icon('check-circle')}<span>No hay oportunidades con estos filtros: las empresas pagan lo mismo o ya está todo equiparado.</span></div>`;
    return `<section class="pcard cmp-ia">
      <header class="pcard-head"><div><h2 class="pcard-title">${icon('sparkles', 'i-sm')} Oportunidades detectadas por IA</h2><p class="pcard-sub">Qué empresa ya consiguió el valor más económico y cuáles deberían renegociar para igualarlo, con el ahorro de cada una. Análisis automático y orientativo: no cambia valores ni convenios; decide Prestadores y convenios.</p></div><span class="ia-tag">IA</span></header>
      <div class="pcard-body">${cuerpo}</div>
    </section>`;
  }

  /* ---------- Tabla comparativa ---------- */
  function valorCelda(f, g, e) {
    const v = f.valores[e];
    if (!v) return `<span class="muted" title="${g && g.empresas.includes(e) ? 'Sin valor cargado para esta práctica' : 'Sin convenio vigente con esta empresa'}">—</span>`;
    const caro = f.caras.find((c) => c.empresa === e);
    return `<span class="cmp-valor${caro ? '' : f.brecha > 0 ? ' is-min' : ''}" title="${esc(C.fuenteValor(v, e))}">${C.pesos(v.valor)}</span>${caro ? `<span class="cmp-dif is-${nivelPct(caro.difPct)}">${esc(C.pct(caro.difPct))}</span>` : ''}`;
  }
  function ultimoCambio(f) {
    const r = f.reneg;
    if (!r) return '';
    return `Último cambio: ${C.nombreEstado(r.estado)}${r.actualizadoPor ? `, por ${r.actualizadoPor}` : ''}${r.actualizadoEn ? ` el ${h.fecha(h.dia(r.actualizadoEn))}` : ''}.`;
  }
  function estadoCelda(f) {
    const nombre = C.nombreEstado(f.estado);
    if (f.brecha <= 0) return f.reneg ? `<span class="cmp-estado is-${esc(f.estado)} is-fijo" title="${esc(ultimoCambio(f))}">${esc(nombre)}</span>` : '<span class="muted small">Sin diferencia</span>';
    const nota = f.estado === 'equiparado' ? '<span class="sub-line">Acordado: falta cargar la lista nueva</span>' : '';
    if (!opera()) return `<span class="cmp-estado is-${esc(f.estado)} is-fijo"${f.reneg ? ` title="${esc(ultimoCambio(f))}"` : ''}>${esc(nombre)}</span>${nota}`;
    const sig = C.nombreEstado(C.siguienteEstado(f.estado));
    const titulo = `${ultimoCambio(f)} Tocá para pasar a «${sig}».`.trim();
    return `<button type="button" class="cmp-estado is-${esc(f.estado)}" data-action="cmp-estado" data-pid="${esc(f.prestadorId)}" data-codigo="${esc(f.codigo)}" title="${esc(titulo)}" aria-label="Estado de la renegociación: ${esc(nombre)}. Tocá para pasar a ${esc(sig)}.">${icon('refresh', 'i-sm')} ${esc(nombre)}</button>${nota}`;
  }
  const filasVisibles = (r, st) => (st.cmpTodo ? r.filas : r.filas.filter((f) => f.brecha > 0));

  function tabla(r, st) {
    const filas = filasVisibles(r, st);
    const limite = Math.max(PASO, st.cmpMas || 0);
    const vis = filas.slice(0, limite);
    const quedan = filas.length - vis.length;
    const grupos = new Map(r.prestadores.map((g) => [g.id, g]));
    const conLink = datos.veArea('red');
    const t = ui.table({
      cols: [
        { label: 'Prestador y zona', primary: true, cell: (f) => `${conLink ? `<a class="link" href="#prestadores-${esc(f.prestadorId)}">${esc(f.prestadorNombre)}</a>` : esc(f.prestadorNombre)}<span class="sub-line">${esc([f.zona, f.localidad].filter(Boolean).join(' · '))}</span>` },
        { label: 'Práctica / Nomenclador', mlabel: 'Práctica', cell: (f) => `${esc(f.descripcion)}<span class="sub-line mono">${esc(f.codigo)}</span>` },
        { label: 'Valor Care Salud', cls: 'num', cell: (f) => valorCelda(f, grupos.get(f.prestadorId), 'care') },
        { label: 'Valor Celius', cls: 'num', cell: (f) => valorCelda(f, grupos.get(f.prestadorId), 'celius') },
        { label: 'Valor MyC', cls: 'num', cell: (f) => valorCelda(f, grupos.get(f.prestadorId), 'myc') },
        { label: 'Mejor valor (empresa referencia)', mlabel: 'Mejor valor', cls: 'num', cell: (f) => (f.brecha > 0 ? `<span class="cmp-mejor">${C.pesos(f.min)}</span>${PUI().empresas(f.ref)}` : `<span class="cmp-mejor is-igual">${C.pesos(f.min)}</span><span class="sub-line">Mismo valor en ${f.empresas.length === 3 ? 'las tres' : 'las dos'}</span>`) },
        { label: 'Brecha máxima ($ y %)', mlabel: 'Brecha máxima', cls: 'num', cell: (f) => (f.brecha > 0 ? `<span class="cmp-brecha is-${f.nivel}"><strong>${C.pesos(f.brecha)}</strong> ${esc(C.pct(f.brechaPct))}</span>${f.ahorroMes > 0 ? `<span class="sub-line">Ahorro: ${C.pesos(f.ahorroMes)} por mes</span>` : f.sinVolumen ? '<span class="sub-line">Sin consumo registrado</span>' : ''}` : '<span class="muted">Sin diferencia</span>') },
        { label: 'Estado de renegociación', mlabel: 'Renegociación', cell: estadoCelda }
      ],
      rows: vis,
      rowAttr: (f) => `class="cmp-fila is-${f.nivel}"`,
      empty: st.cmpTodo || !r.filas.length ? 'Ningún prestador compartido coincide con la búsqueda o la zona.' : 'Con estos filtros no hay valores con diferencia. Destildá «Mostrar solo valores con diferencia» para ver todas las prácticas comparadas.',
      emptyIcon: 'scale'
    });
    const mas = quedan > 0 ? `<div class="cmp-mas"><button type="button" class="btn btn-sm" data-action="cmp-mas">Mostrar ${Math.min(PASO, quedan)} más (quedan ${quedan})</button></div>` : '';
    const sub = `${filas.length} práctica${filas.length === 1 ? '' : 's'} ${st.cmpTodo ? `comparada${filas.length === 1 ? '' : 's'}` : 'con diferencia de valor'}${r.zona ? ` en ${esc(r.zona)}` : ''}. Mejor valor en verde; brecha en ámbar hasta ${C.UMBRAL_ROJO} % y en rojo desde ${C.UMBRAL_ROJO} %.${opera() ? ' El estado cambia con un clic: Pendiente → En negociación → Equiparado.' : ''}`;
    return h.tarjeta({ titulo: 'Comparativa por prestador y práctica', ic: 'scale', sub, cuerpo: `<div class="cmp-tabla">${t}</div>${mas}`, flush: true });
  }

  /* ---------- Página ---------- */
  function pagina(st) {
    if (!ve()) return h.bloqueo('prestacional', 'El Comparador entre empresas lo usan Prestadores y convenios y Dirección y administración; Dirección médica lo consulta en solo lectura.');
    const r = analizar(st);
    return `${solapas(st)}
      <p class="cmp-intro">${icon('swap', 'i-sm')}<span>Cruza los prestadores con convenio vigente en 2 o en las 3 empresas y compara lo que paga cada una, práctica por práctica. Cada empresa usa su lista propia vigente o, si no tiene, la general del prestador. El ahorro se estima con lo derivado en los últimos ${C.MESES_VOLUMEN} meses completos.${opera() ? '' : ' <strong>Solo lectura.</strong>'}</span></p>
      ${tarjetas(r)}
      ${filtros(st)}
      ${panelIA(r, st)}
      ${tabla(r, st)}`;
  }

  /* ---------- Propuesta de negociación ---------- */
  async function copiar(texto, nodo) {
    try {
      await root.navigator.clipboard.writeText(texto);
      ui.toast('Copiado.');
    } catch (e) {
      if (nodo && typeof nodo.select === 'function') { nodo.focus(); nodo.select(); }
      else if (nodo && root.getSelection) { const rg = root.document.createRange(); rg.selectNodeContents(nodo); const s = root.getSelection(); s.removeAllRanges(); s.addRange(rg); }
      ui.toast('Este visor no deja copiar solo: el texto quedó seleccionado, copialo con Ctrl+C.', 'warn');
    }
  }

  function abrirPropuesta(pid) {
    const pr = C.propuesta(datos.db, pid, { hoy: h.hoy(), usuario: yo(), analisis: C.analizar(datos.db, { hoy: h.hoy() }) });
    if (!pr) { ui.toast('Este prestador ya no tiene diferencias pendientes de equiparar.', 'warn'); return; }
    const cl = datos.claude;
    const conIA = !!(cl && typeof cl.sample === 'function');
    ui.modal({
      title: 'Propuesta de negociación',
      sub: `${esc(pr.prestador)} · armada con los valores vigentes de cada empresa. Revisala antes de enviarla.`,
      size: 'wide',
      noFooter: true,
      body: `<div class="cmp-prop">
        <p class="cmp-prop-aviso"><span class="ia-tag">IA</span><span>Resumen orientativo generado automáticamente: el valor de referencia vigente dentro del grupo, la brecha y el volumen combinado de las empresas. Los números salen del sistema; podés editar el texto antes de copiarlo.</span></p>
        <section class="cmp-prop-sec">
          <h3>${icon('mail', 'i-sm')} Mail para el prestador</h3>
          <textarea class="input cmp-prop-mail" id="cmp-prop-mail" rows="15" spellcheck="false" aria-label="Mail para el prestador">${esc(pr.mail)}</textarea>
          <div class="cmp-prop-acc">
            <button type="button" class="btn btn-sm btn-primary" data-maction="copiar-mail">${icon('copy', 'i-sm')} Copiar mail</button>
            ${conIA ? `<button type="button" class="btn btn-sm" data-maction="redactar">${icon('sparkles', 'i-sm')} Mejorar la redacción con IA</button>` : ''}
            <span class="muted small" id="cmp-prop-estado" role="status"></span>
          </div>
        </section>
        <section class="cmp-prop-sec">
          <h3>${icon('list', 'i-sm')} Argumentos para la reunión</h3>
          <ol class="cmp-prop-puntos" id="cmp-prop-puntos">${pr.puntos.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
          <div class="cmp-prop-acc"><button type="button" class="btn btn-sm" data-maction="copiar-puntos">${icon('copy', 'i-sm')} Copiar argumentos</button></div>
        </section>
        <section class="cmp-prop-sec cmp-prop-interno">
          <h3>${icon('lock', 'i-sm')} Solo para uso interno</h3>
          <ul>${pr.interno.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </section>
      </div>`,
      onAction: {
        'copiar-mail': () => { const ta = root.document.getElementById('cmp-prop-mail'); copiar(ta.value, ta); },
        'copiar-puntos': () => copiar(pr.textoPuntos, root.document.getElementById('cmp-prop-puntos')),
        redactar: async (el) => {
          const ta = root.document.getElementById('cmp-prop-mail');
          const est = root.document.getElementById('cmp-prop-estado');
          el.disabled = true;
          est.textContent = 'Redactando con IA…';
          try {
            const res = await cl.sample(C.pedidoRedaccion(pr), { cache: false });
            const texto = String((res && res.text) || '').trim();
            const v = C.verificarRedaccion(texto, pr.mail);
            if (v.ok) {
              ta.value = texto;
              est.textContent = 'Redacción mejorada con IA. Los montos y porcentajes se verificaron contra el borrador.';
            } else {
              est.textContent = 'La IA cambió o dejó afuera algún número: quedó el borrador con los valores exactos.';
              ui.toast('La redacción con IA no respetó los números: quedó el borrador.', 'warn');
            }
          } catch (x) {
            est.textContent = x && x.code === 'not_granted' ? 'No se dio permiso para usar Claude en esta página: quedó el borrador.' : x && x.code === 'rate_limited' ? 'Claude está ocupado: probá de nuevo en unos minutos.' : 'Claude no respondió: quedó el borrador.';
          } finally {
            el.disabled = false;
          }
        }
      }
    });
  }

  /* ---------- Exportar lo que se ve ---------- */
  function exportar(st) {
    const r = analizar(st);
    const v = (f, e) => (f.valores[e] ? f.valores[e].valor : '');
    h.csv('comparador-entre-empresas.csv', [['Prestador', 'N.º prestador', 'Zona', 'Localidad', 'Código', 'Práctica', 'Valor Care Salud', 'Valor Celius', 'Valor MyC', 'Mejor valor', 'Empresa referencia', 'Brecha máxima $', 'Brecha máxima %', 'Prácticas por mes (6 meses)', 'Ahorro mensual estimado', 'Estado de renegociación']]
      .concat(filasVisibles(r, st).map((f) => [f.prestadorNombre, f.prestadorCodigo, f.zona, f.localidad, f.codigo, f.descripcion, v(f, 'care'), v(f, 'celius'), v(f, 'myc'), f.min, f.ref.map((e) => P.nombreEmpresa(e)).join(' / '), f.brecha, String(f.brechaPct).replace('.', ','), String(f.volumenTotal).replace('.', ','), f.ahorroMes, f.brecha > 0 || f.reneg ? C.nombreEstado(f.estado) : 'Sin diferencia'])));
  }

  /* ---------- Eventos ---------- */
  function montar(ctx) {
    const st = ctx.state;
    // Desde el comparador, cada solapa de empresa vuelve al padrón de esa empresa
    root.document.querySelectorAll('#view [data-emp-ir]').forEach((a) => a.addEventListener('click', () => { st.emp = a.dataset.empIr || ''; }));
    // En pantallas angostas la barra de solapas se desplaza: que se vea la solapa del comparador (solo de costado)
    const barra = root.document.querySelector('#view .emp-tabs');
    const activa = barra && barra.querySelector('.tab.is-active');
    if (activa && barra.scrollWidth > barra.clientWidth) {
      const b = barra.getBoundingClientRect();
      const a = activa.getBoundingClientRect();
      if (a.right > b.right || a.left < b.left) barra.scrollLeft += a.left - b.left - 8;
    }
    // Lo que se abre o se cierra del panel de IA queda así al volver a pintar
    root.document.querySelectorAll('#view details.cmp-op').forEach((d) => d.addEventListener('toggle', () => { st.cmpAbiertos = st.cmpAbiertos || {}; st.cmpAbiertos[d.dataset.op] = d.open; }));
  }

  const acciones = {
    'cmp-estado': (el) => {
      if (!opera()) return;
      const r = C.opsEstado(datos.db, { prestadorId: el.dataset.pid, codigo: el.dataset.codigo, usuario: yo(), nuevoId: (p) => util.uid(p) });
      if (r.error) { ui.toast(r.error, 'warn'); return; }
      if (!r.ops.length) return;
      try {
        datos.lote(() => r.ops.forEach((o) => (o.op === 'insert' ? datos.insert(o.col, o.rec) : datos.update(o.col, o.id, o.patch))));
      } catch (e) { ui.toast(e.message, 'warn'); return; }
      const p = datos.get('prestadores', el.dataset.pid);
      const reg = datos.where('renegociaciones', (x) => x.prestadorId === el.dataset.pid && P.normCodigo(x.codigo) === P.normCodigo(el.dataset.codigo))[0];
      ui.toast(`${(reg && reg.descripcion) || el.dataset.codigo} · ${p ? P.nombre(p) : ''}: ${C.nombreEstado(r.estado)}.`);
    },
    'cmp-propuesta': (el) => abrirPropuesta(el.dataset.id),
    'cmp-mas': (el, e, ctx) => { ctx.state.cmpMas = Math.max(PASO, ctx.state.cmpMas || 0) + PASO; ctx.render(); }
  };
  const cambios = {
    'cmp-zona': (el, e, ctx) => { ctx.state.cmpZona = el.value; ctx.state.cmpMas = 0; ctx.render(); },
    'cmp-solo-dif': (el, e, ctx) => { ctx.state.cmpTodo = !el.checked; ctx.state.cmpMas = 0; ctx.render(); }
  };
  const entradas = {
    'cmp-buscar': (el, e, ctx) => { ctx.state.cmpQ = el.value; ctx.state.cmpMas = 0; ctx.render(); }
  };

  SALUD.comparadorUI = { ve, opera, pagina, montar, exportar, acciones, cambios, entradas, abrirPropuesta };
})(window);
