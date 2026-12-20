/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · Buscador de valores y consumo
   por zona (inteligencia de derivación)
   ---------------------------------------------------------------------------
   #valores  Lo ven Prestadores y convenios, Dirección médica (solo lectura) y
             Dirección y administración. Solo consulta: no cambia convenios ni
             valores (se editan en el legajo de cada prestador).
   · Filtros combinables en vivo: zona, práctica (con buscador por texto),
     empresa y período.
   · Bloque 1: prácticas realizadas, gasto total y valor promedio pagado en la
     zona elegida y en general.
   · Bloque 2: ranking de prestadores por el valor convenido vigente (del más
     económico al más caro) y la oportunidad de ahorro por derivación.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, util } = SALUD;
  const { datos, h } = SALUD;
  const P = SALUD.prestacional;
  const VZ = SALUD.valoresZona;
  const PUI = () => SALUD.prestacionalUI;
  const esc = h.esc;

  const soloLectura = () => !datos.escribe('listasValores');
  const pctTxt = (n) => `${n > 0 ? '+' : ''}${String(n).replace('.', ',')} %`;
  const cant = (n) => Number(n || 0).toLocaleString('es-AR');

  function estado(st) {
    if (st.zona === undefined) st.zona = 'Zona Sur';
    if (!st.practica || !P.practicaZona(st.practica)) st.practica = 'rx';
    if (!VZ.PERIODOS.some((p) => p.id === st.periodo)) st.periodo = 'mes';
    if (st.unidad === undefined) st.unidad = '';
    return st;
  }
  const analizar = (st) => VZ.analizar(datos.db, { zona: st.zona, practica: st.practica, unidad: st.unidad, periodo: st.periodo, hoy: h.hoy() });

  function filtros(st) {
    const coinciden = P.buscarPracticas(st.qp || '');
    const lista = coinciden.length ? coinciden : P.PRACTICAS_ZONA;
    return `<div class="pcard"><div class="pcard-body">
      <div class="vz-filtros">
        <div class="field"><label for="vz-zona">Zona geográfica</label><select class="select" id="vz-zona" data-change="vz-zona"><option value=""${!st.zona ? ' selected' : ''}>Todas (General)</option>${P.ZONAS.map((z) => `<option${st.zona === z ? ' selected' : ''}>${esc(z)}</option>`).join('')}</select></div>
        <div class="field"><label for="vz-qp">Práctica o prestación</label><input class="input" id="vz-qp" type="search" autocomplete="off" placeholder="Buscar: radiografía, laboratorio, eco, 34.04…" value="${esc(st.qp || '')}" data-input="vz-qp" data-enter="vz-qp-enter"></div>
        <div class="field"><label for="vz-unidad">Unidad de negocio</label><select class="select" id="vz-unidad" data-change="vz-unidad"><option value="">Todas</option>${P.EMPRESAS.map((e) => `<option value="${e.id}"${st.unidad === e.id ? ' selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select></div>
        <div class="field"><label for="vz-periodo">Período</label><select class="select" id="vz-periodo" data-change="vz-periodo">${VZ.PERIODOS.map((p) => `<option value="${p.id}"${st.periodo === p.id ? ' selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></div>
      </div>
      <div class="vz-practicas" role="radiogroup" aria-label="Práctica">${lista.map((x) => `<button type="button" role="radio" aria-checked="${st.practica === x.id}" class="${st.practica === x.id ? 'is-on' : ''}" data-action="vz-practica" data-id="${x.id}">${esc(x.nombre)}</button>`).join('')}</div>
      ${st.qp && !coinciden.length ? `<p class="muted small mt">Ninguna práctica coincide con «${esc(st.qp)}»: se muestran todas.</p>` : ''}
    </div></div>`;
  }

  function bloqueConsumo(r) {
    const z = r.enZona;
    const g = r.general;
    const titular = `${esc(r.zonaNombre)} · ${esc(r.practica.nombre)}: <span class="mono">${cant(z.cantidad)}</span> práctica${z.cantidad === 1 ? '' : 's'} realizada${z.cantidad === 1 ? '' : 's'}`;
    return h.tarjeta({
      titulo: 'Consumo en la zona', ic: 'chart',
      sub: `${esc(r.unidadNombre)} · ${esc(r.periodo.nombre)} (${esc(r.meses.texto)}).`,
      cuerpo: `<p class="vz-titular">${titular}</p>
        <div class="grid grid-kpi mt">
          ${ui.kpi({ label: 'Prácticas realizadas', value: cant(z.cantidad), hint: r.zona ? `En general: ${cant(g.cantidad)}` : 'Todas las zonas', ic: 'pulse' })}
          ${ui.kpi({ label: 'Gasto total', value: h.M(z.gasto), hint: r.zona ? `En general: ${h.M(g.gasto)}` : `${h.M(r.gastoMensual)} por mes`, ic: 'wallet' })}
          ${ui.kpi({ label: 'Valor promedio pagado', value: z.cantidad ? h.$(z.promedio) : '—', hint: r.zona ? `En general: ${g.cantidad ? h.$(g.promedio) : '—'} por práctica` : 'Por práctica', ic: 'scale' })}
        </div>
        <div class="vz-zonas mt" role="group" aria-label="Elegir zona">${r.porZona.map((x) => `<button type="button" class="vz-zona${r.zona === x.zona ? ' is-on' : ''}" data-action="vz-zona" data-zona="${esc(x.zona)}"><span class="nombre">${esc(x.zona)}</span><span class="n">${cant(x.cantidad)}</span><span class="g">${h.M(x.gasto)} · ${x.cantidad ? h.$(x.promedio) : '—'} c/u</span></button>`).join('')}</div>`
    });
  }

  function bloqueAhorro(r) {
    const mas = r.masEconomico;
    if (!r.ranking.length) return '';
    if (!r.ahorroMensual) {
      return `<div class="vz-ahorro is-cero"><span class="cifra">$ 0</span><p><strong>Sin oportunidad de ahorro en este filtro.</strong> ${r.ranking.length === 1 ? 'Hay un solo prestador con valor convenido para la práctica.' : 'Lo derivado ya va al prestador más económico de cada zona.'}</p></div>`;
    }
    const zonaTxt = r.zona
      ? `Si el volumen de <strong>${esc(r.zona)}</strong> se derivara a <strong>${esc(mas.nombre)}</strong> (${h.$(mas.valor)}), o si los demás convenios se renegociaran tomando ese valor de referencia`
      : 'Si en cada zona el volumen se derivara a su prestador más económico (o los demás convenios se renegociaran a ese valor, sin mover pacientes de una zona a otra)';
    return `<div class="vz-ahorro"><span class="cifra">${h.$(r.ahorroMensual)}<small class="muted"> /mes</small></span>
      <p><strong>Oportunidad de ahorro / derivación.</strong> ${zonaTxt}, se ahorrarían unos <strong>${h.$(r.ahorroMensual)} por mes</strong> (${String(r.ahorroPct).replace('.', ',')} % del gasto de la práctica; <strong>${h.M(r.ahorroAnual)}</strong> al año). ${r.derivables} prestador${r.derivables === 1 ? '' : 'es'} cobra${r.derivables === 1 ? '' : 'n'} más que el más económico de su zona${r.brechaPct ? `; entre el más barato y el más caro hay ${String(r.brechaPct).replace('.', ',')} % de diferencia` : ''}.</p></div>`;
  }

  function bloqueRanking(r) {
    const conLink = datos.veArea('red');
    const tabla = ui.table({
      cols: [
        { label: '#', cls: 'num', cell: (x) => `<span class="mono">${x.puesto}</span>` },
        { label: 'Prestador', primary: true, cell: (x) => `${conLink ? `<a class="link" href="#prestadores-${esc(x.prestadorId)}">${esc(x.nombre)}</a>` : esc(x.nombre)}<span class="sub-line">${esc(x.tipo)} · ${esc(x.codigo)}</span>${PUI().empresas(x.unidades)}${x.masEconomico && r.zona ? ` <span class="vz-mas">${icon('star', 'i-sm')} Más económico en la zona</span>` : x.masEconomicoZona ? ` <span class="vz-mas${x.masEconomico ? '' : ' is-zona'}">${icon('star', 'i-sm')} Más económico en ${esc(x.zona)}</span>` : ''}` },
        { label: 'Zona / localidad', cell: (x) => `${esc(x.zona)}<span class="sub-line">${esc(x.localidad || '')}</span>` },
        { label: 'Valor convenido vigente', cls: 'num', cell: (x) => `<strong>${h.$$(x.valor)}</strong>${x.vigenciaDesde ? `<span class="sub-line">desde ${h.fecha(x.vigenciaDesde)}</span>` : ''}` },
        { label: 'Prácticas derivadas', cls: 'num', cell: (x) => `${cant(x.cantidad)}<span class="sub-line">${h.M(x.gasto)}</span>` },
        { label: 'Diferencia vs. el promedio', cls: 'num', cell: (x) => `<strong class="vz-dif ${x.difPct < 0 ? 'is-bajo' : x.difPct > 0 ? 'is-alto' : ''}">${pctTxt(x.difPct)}</strong>${x.difVsMin > 0 ? `<span class="sub-line">+${h.$(x.difVsMin)} vs. el más económico${r.zona ? '' : ' de su zona'}</span>` : ''}` },
        { label: 'Sobrecosto por mes', cls: 'num', cell: (x) => (x.sobrecostoMes ? h.$(x.sobrecostoMes) : '<span class="muted">—</span>') }
      ],
      rows: r.ranking,
      rowAttr: (x) => (x.masEconomico ? 'class="vz-primero"' : ''),
      empty: 'No hay prestadores con valor convenido para esta práctica en el filtro elegido.', emptyIcon: 'office'
    });
    return h.tarjeta({
      titulo: 'Ranking de prestadores por valor', ic: 'list', flush: true,
      sub: `Del más económico al más caro, con el valor vigente hoy de la práctica de referencia (<span class="mono">${esc(r.practica.referencia)}</span> · ${esc(r.practica.referenciaNombre)}). Promedio de la red: <strong>${r.promedioValor ? h.$(r.promedioValor) : '—'}</strong>.`,
      acciones: r.ranking.length ? `<button class="btn btn-sm" data-action="vz-exportar">${icon('download', 'i-sm')} Exportar</button>` : '',
      cuerpo: `${tabla}${r.sinValor.length ? `<p class="muted small vz-nota" style="padding:12px 16px">Con consumo en el período pero sin valor aprobado para la práctica de referencia: ${r.sinValor.map((x) => esc(x.nombre)).join(', ')}.</p>` : ''}`
    });
  }

  SALUD.vistas.valores = {
    titulo: 'Buscador de valores por zona',
    modulo: 'prestacional',
    accesible: () => SALUD.modelo.veBuscadorValores(datos.rol),
    sinAcceso: 'El Buscador de valores y consumo por zona lo usan Prestadores y convenios, Dirección médica y Dirección.',
    render(ctx) {
      const st = estado(ctx.state);
      const r = analizar(st);
      return `
        ${h.pagina({
          titulo: 'Buscador de valores y consumo por zona',
          sub: 'Inteligencia de derivación: cuánto se consume de cada práctica en cada zona, cuánto se paga y qué prestador tiene el valor convenido más bajo. Solo consulta: los valores se cambian en el legajo de cada prestador.',
          acciones: soloLectura() ? `<span class="int-solo-lectura">${icon('lock', 'i-sm')} Solo lectura</span>` : `<a class="btn btn-sm" href="#prestadores">${icon('office', 'i-sm')} Prestadores y convenios</a>`
        })}
        ${filtros(st)}
        ${bloqueConsumo(r)}
        ${bloqueAhorro(r)}
        ${bloqueRanking(r)}
        <p class="muted small mt">Cómo se calcula: el consumo sale de las liquidaciones de prestadores aprobadas (lo pagado, sin los débitos); el mes en curso se cuenta hasta hoy. El ranking usa el valor vigente de cada convenio para la práctica de referencia, y el ahorro aplica esa relación de precios a lo que se le pagó a cada prestador en el período.</p>`;
    },
    acciones: {
      'vz-practica': (el, e, ctx) => { ctx.state.practica = el.dataset.id; ctx.render(); },
      'vz-zona': (el, e, ctx) => { ctx.state.zona = ctx.state.zona === el.dataset.zona ? '' : el.dataset.zona; ctx.render(); },
      'vz-qp-enter': (el, e, ctx) => { const m = P.buscarPracticas(el.value); if (m.length) { ctx.state.practica = m[0].id; ctx.render(); } },
      'vz-exportar': (el, e, ctx) => {
        const r = analizar(estado(ctx.state));
        h.csv(`valores-${util.slug(r.zonaNombre)}-${r.practica.id}-${r.periodo.id}.csv`, [['Puesto', 'Prestador', 'Código', 'Zona', 'Localidad', 'Empresas', 'Valor convenido vigente', 'Prácticas derivadas', 'Importe pagado', 'Diferencia vs. promedio %', 'Sobrecosto por mes']]
          .concat(r.ranking.map((x) => [x.puesto, x.nombre, x.codigo, x.zona, x.localidad, x.unidades.map(P.nombreEmpresa).join(' / '), h.csvNum(x.valor), x.cantidad, h.csvNum(x.gasto), h.csvNum(x.difPct), h.csvNum(x.sobrecostoMes)])));
      }
    },
    cambios: {
      'vz-zona': (el, e, ctx) => { ctx.state.zona = el.value; ctx.render(); },
      'vz-unidad': (el, e, ctx) => { ctx.state.unidad = el.value; ctx.render(); },
      'vz-periodo': (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); }
    },
    entradas: {
      'vz-qp': (el, e, ctx) => {
        ctx.state.qp = el.value;
        const m = P.buscarPracticas(el.value);
        if (el.value.trim() && m.length === 1) ctx.state.practica = m[0].id;
        ctx.render();
      }
    }
  };
})(window);
