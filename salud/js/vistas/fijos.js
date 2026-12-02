/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Gastos fijos y variables
   · Análisis: matriz categoría × mes, promedios y evolución.
   · Presupuesto: real contra presupuesto mensual por categoría.
   · Recurrentes: gastos fijos que se repiten cada mes (se generan solos).
   · Equilibrio: punto de equilibrio, margen de contribución y simulador.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  /* ---------- Recurrentes ---------- */
  SALUD.forms.recurrente = function (id) {
    const r = id ? datos.get('recurrentes', id) : null;
    const v = Object.assign({ diaVencimiento: 10, unidad: 'general', iva: 21, tipoComprobante: 'Factura A', activo: true }, r || {});
    ui.modal({
      title: r ? 'Editar gasto recurrente' : 'Nuevo gasto recurrente',
      sub: 'Gastos que se repiten todos los meses (alquiler, servicios, seguros, honorarios). El sistema los genera como comprobantes a pagar con el importe estimado.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, placeholder: 'Ej.: Alquiler de la sede' },
        { name: 'proveedorId', label: 'Proveedor', type: 'select', options: [{ value: '', label: 'Sin proveedor' }].concat(h.op.proveedores()) },
        { name: 'categoriaId', label: 'Categoría', type: 'select', groups: h.op.categorias('egreso'), required: true, placeholder: 'Elegí la categoría' },
        { name: 'naturaleza', label: 'Fijo o variable', type: 'select', options: [{ value: '', label: 'Según la categoría' }, { value: 'fijo', label: 'Fijo' }, { value: 'variable', label: 'Variable' }] },
        { name: 'importe', label: 'Importe mensual estimado, con IVA ($)', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'iva', label: 'IVA incluido (%)', type: 'select', options: [{ value: 0, label: 'Sin IVA' }, { value: 10.5, label: '10,5 %' }, { value: 21, label: '21 %' }, { value: 27, label: '27 %' }] },
        { name: 'tipoComprobante', label: 'Comprobante habitual', type: 'select', options: modelo.LISTAS.tiposComprobante },
        { name: 'diaVencimiento', label: 'Día de vencimiento', type: 'number', min: 1, max: 31, step: 1 },
        { name: 'unidad', label: 'Unidad de negocio', type: 'select', options: h.op.unidades() },
        { name: 'desde', label: 'Desde (mes)', type: 'month' },
        { name: 'hasta', label: 'Hasta (mes, opcional)', type: 'month' },
        { name: 'activo', label: 'Activo', type: 'switch' }
      ], v),
      onSubmit(val) {
        const rec = { nombre: val.nombre, proveedorId: val.proveedorId || null, categoriaId: val.categoriaId, naturaleza: val.naturaleza || null, importe: util.round2(val.importe), iva: Number(val.iva) || 0, tipoComprobante: val.tipoComprobante, diaVencimiento: val.diaVencimiento || 10, unidad: val.unidad, desde: val.desde || '', hasta: val.hasta || '', activo: !!val.activo };
        if (r) datos.update('recurrentes', r.id, rec); else datos.insert('recurrentes', rec, 'rec');
        ui.toast('Gasto recurrente guardado.');
      }
    });
  };

  function generarRecurrentes(periodo) {
    const lista = calc.recurrentesPorGenerar(datos.db, periodo);
    if (!lista.length) return ui.toast(`Los gastos recurrentes de ${h.mes(periodo)} ya están registrados.`, 'warn');
    ui.modal({
      title: `Registrar gastos fijos de ${h.mes(periodo)}`,
      sub: 'Se crean como comprobantes pendientes de pago con el importe estimado. Cuando llegue cada factura, editala para ajustar el importe y adjuntarla.',
      size: 'wide',
      body: `<ul class="mini-list">${lista.map((g) => `<li><span>${esc(g.nombre)} · vence ${h.fecha(g.vencimiento)}</span><span class="money">${h.$$(g.total)}</span></li>`).join('')}</ul><p class="mt"><strong>Total: <span class="money">${h.$$(util.sum(lista, (g) => g.total))}</span></strong></p>`,
      submitLabel: `Registrar ${lista.length} gastos`,
      onSubmit() {
        datos.lote(() => lista.forEach((g) => datos.insert('gastos', Object.assign(g, { nombre: g.nombre || h.nombre.proveedor(g.proveedorId) }), 'gto')));
        ui.toast(`${lista.length} gastos registrados.`);
      }
    });
  }

  /* ---------- Pestañas ---------- */
  function analisis(st) {
    const db = datos.db;
    const hasta = st.hasta || h.ultimoCerrado();
    const desde = calc.fechas.sumarMeses(hasta, -(Number(st.meses || 6) - 1));
    const m = calc.matrizGastos(db, desde, hasta, { unidad: st.unidad || null });
    const serie = calc.serie(db, desde, hasta, { unidad: st.unidad || null });
    const conDatos = serie.filter((s) => s.comprobantes.gastos > 0);
    const prom = (k) => (conDatos.length ? util.sum(conDatos, (s) => s[k]) / conDatos.length : 0);
    const fijosP = prom('fijos'), varP = prom('variables'), ingP = prom('ingresos');
    const fijas = m.filas.filter((f) => f.naturaleza === 'fijo');
    const variables = m.filas.filter((f) => f.naturaleza === 'variable');
    const max = Math.max(1, ...m.filas.flatMap((f) => Object.values(f.meses)));
    const heat = (v, nat) => (v ? `style="background:${nat === 'fijo' ? 'rgba(0,168,136,' : 'rgba(231,102,36,'}${(0.04 + (v / max) * 0.32).toFixed(3)})"` : '');
    const fila = (f) => {
      const ini = f.meses[m.periodos[0]] || 0, fin = f.meses[m.periodos[m.periodos.length - 1]] || 0;
      const varPct = ini ? ((fin - ini) / ini) * 100 : null;
      return `<tr><td title="${esc(f.nombre)}">${esc(f.nombre)}</td>${m.periodos.map((p) => `<td class="heat" ${heat(f.meses[p], f.naturaleza)}>${f.meses[p] ? h.M(f.meses[p]) : '<span class="muted">—</span>'}</td>`).join('')}<td>${h.M(f.promedio)}</td><td>${varPct == null ? '—' : `<span class="${varPct > 0 ? 'neg' : 'pos'}">${varPct > 0 ? '+' : ''}${util.num(Math.round(varPct))} %</span>`}</td></tr>`;
    };
    const subtotal = (nombre, filas) => `<tr class="grupo"><td>${esc(nombre)}</td>${m.periodos.map((p) => `<td>${h.M(util.sum(filas, (f) => f.meses[p] || 0))}</td>`).join('')}<td>${h.M(util.sum(filas, (f) => f.promedio))}</td><td></td></tr>`;
    const tabla = m.filas.length ? `<div class="matriz-wrap"><table class="matriz"><thead><tr><th>Categoría</th>${m.periodos.map((p) => `<th>${h.mesCorto(p)}</th>`).join('')}<th>Promedio</th><th>Var. %</th></tr></thead><tbody>
        ${subtotal('Gastos fijos', fijas)}${fijas.map(fila).join('')}
        ${subtotal('Gastos variables', variables)}${variables.map(fila).join('')}
        <tr class="total"><td>Total de egresos</td>${m.periodos.map((p) => `<td>${h.M(util.sum(m.filas, (f) => f.meses[p] || 0))}</td>`).join('')}<td>${h.M(util.sum(m.filas, (f) => f.promedio))}</td><td></td></tr>
      </tbody></table></div>` : ui.empty('No hay gastos en el período.', 'scale');

    return `
      <div class="toolbar">
        <select class="select sm" data-change="meses" aria-label="Cantidad de meses">${[3, 6, 12].map((n) => `<option value="${n}"${Number(st.meses || 6) === n ? ' selected' : ''}>Últimos ${n} meses</option>`).join('')}</select>
        <select class="select sm" data-change="hasta" aria-label="Hasta">${Array.from({ length: 18 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), -i)).map((p) => `<option value="${p}"${hasta === p ? ' selected' : ''}>Hasta ${h.mes(p)}${p === h.periodoActual() ? ' (en curso)' : ''}</option>`).join('')}</select>
        <select class="select sm" data-change="unidad" aria-label="Unidad de negocio"><option value="">Toda la empresa</option>${h.op.unidades().map((o) => `<option value="${o.value}"${st.unidad === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <span class="grow"></span>
        <button class="btn btn-sm" data-action="exportar-matriz">${icon('download', 'i-sm')} Exportar</button>
        <button class="btn btn-sm btn-ia" data-action="preguntar" data-q="Analizá mis gastos fijos y variables de los últimos ${Number(st.meses || 6)} meses: cuáles crecieron más, cuáles puedo reducir y qué impacto tendría en el resultado.">${icon('sparkles', 'i-sm')} Analizar con IA</button>
      </div>
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Gastos fijos · promedio mensual', value: h.M(fijosP), hint: `${h.pct((fijosP / (fijosP + varP || 1)) * 100)} de los egresos · estructura que se paga igual vendas o no`, ic: 'lock' })}
        ${ui.kpi({ label: 'Gastos variables · promedio mensual', value: h.M(varP), hint: `${h.pct(ingP ? (varP / ingP) * 100 : 0)} de los ingresos · se mueven con la actividad`, ic: 'pulse', tone: 'magenta' })}
        ${ui.kpi({ label: 'Margen de contribución', value: h.pct(ingP ? ((ingP - varP) / ingP) * 100 : null), hint: `De cada $ 100 que entran quedan $ ${ingP ? Math.round(((ingP - varP) / ingP) * 100) : 0} para cubrir fijos`, ic: 'percent' })}
        ${ui.kpi({ label: 'Punto de equilibrio promedio', value: ingP > varP ? h.M(fijosP / (1 - varP / ingP)) : '—', hint: `Ingresos promedio: ${h.M(ingP)}`, ic: 'scale' })}
      </div>
      ${h.tarjeta({ titulo: 'Fijos y variables por mes', ic: 'chart', sub: `${h.mes(desde)} a ${h.mes(hasta)}${calc.discriminaIva(db) ? ' · sin IVA' : ''}`, cuerpo: graf.columnas({ etiquetas: serie.map((s) => h.mesCorto(s.periodo)), series: [{ nombre: 'Fijos', valores: serie.map((s) => s.fijos), n: 1 }, { nombre: 'Variables', valores: serie.map((s) => s.variables), n: 2 }], apilado: true, formato: h.$, titulo: 'Gastos fijos y variables por mes' }) })}
      <div class="mt">${h.tarjeta({ titulo: 'Gastos por categoría y mes', ic: 'grid', sub: 'Color más intenso = mayor gasto · la variación compara el primer y el último mes', cuerpo: tabla })}</div>`;
  }

  function presupuesto(st) {
    const db = datos.db;
    const p = st.periodo || h.periodoActual();
    const lista = calc.presupuestoVsReal(db, p);
    const admin = datos.rolInfo.configuracion;
    const totP = util.sum(lista, (x) => x.presupuesto), totR = util.sum(lista, (x) => x.real);
    const enCurso = p === h.periodoActual();
    const avanceMes = enCurso ? Math.min(1, Number(h.hoy().slice(8, 10)) / calc.fechas.parse(calc.fechas.ultimoDia(p)).getDate()) : 1;
    return `
      <div class="toolbar">${h.periodo(p)}${enCurso ? `<span class="pill-mes">mes en curso · ${Math.round(avanceMes * 100)} % transcurrido</span>` : ''}<span class="grow"></span>${admin ? `<button class="btn btn-sm" data-action="editar-presupuesto">${icon('edit', 'i-sm')} Editar presupuesto</button>` : ''}</div>
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Presupuesto del mes', value: h.M(totP), hint: `${lista.filter((x) => x.presupuesto > 0).length} categorías presupuestadas`, ic: 'calculator' })}
        ${ui.kpi({ label: 'Gasto real', value: h.M(totR), hint: totP ? `${h.pct((totR / totP) * 100)} del presupuesto` : 'Sin presupuesto cargado', ic: 'receipt', tone: totR > totP && totP ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Desvío', value: `<span class="${totR - totP > 0 ? 'neg' : 'pos'}">${h.M(totR - totP)}</span>`, hint: 'Positivo = gastaste más de lo previsto', ic: 'scale' })}
      </div>
      ${ui.table({
        cols: [
          { label: 'Categoría', primary: true, cell: (x) => `${esc(x.nombre)}<span class="sub-line">${x.naturaleza === 'fijo' ? 'Fijo' : 'Variable'}</span>` },
          { label: 'Presupuesto', cls: 'num', cell: (x) => (x.presupuesto ? h.plata0(x.presupuesto) : '<span class="muted">Sin presupuesto</span>') },
          { label: 'Real', cls: 'num', cell: (x) => h.plata0(x.real) },
          { label: 'Desvío', cls: 'num', cell: (x) => (x.presupuesto ? `<span class="money ${x.desvio > 0 ? 'neg' : 'pos'}">${h.$(x.desvio)}</span>` : '') },
          { label: 'Uso', cell: (x) => (x.usoPct == null ? '' : `<div class="progress-row"><div class="progress ${x.usoPct > 100 ? 'is-over' : x.usoPct > avanceMes * 100 + 10 ? 'is-warn' : ''}"><span style="width:${Math.min(100, x.usoPct)}%"></span></div><span class="money small">${h.pct(x.usoPct)}</span></div>`) }
        ],
        rows: lista,
        empty: 'No hay presupuesto ni gastos en este mes.',
        emptyIcon: 'calculator'
      })}
      <p class="muted small mt">El presupuesto es mensual por categoría y se carga en Configuración → Categorías (o con «Editar presupuesto»). En el mes en curso, la barra se marca en ámbar si el gasto va más rápido que el mes.</p>`;
  }

  function recurrentes(st) {
    const p = st.periodoRec || h.periodoActual();
    const pend = calc.recurrentesPorGenerar(datos.db, p);
    const lista = datos.all('recurrentes').slice().sort((a, b) => (b.activo !== false) - (a.activo !== false) || a.nombre.localeCompare(b.nombre, 'es'));
    const total = util.sum(lista.filter((r) => r.activo !== false), (r) => r.importe);
    const puede = datos.escribe('recurrentes');
    return `
      <div class="note mb">${icon('info', 'i-sm')}<div class="grow">Los gastos recurrentes son tu <strong>estructura fija mensual</strong>: ${h.$(total)} estimados por mes en ${lista.filter((r) => r.activo !== false).length} conceptos. ${pend.length ? `Faltan registrar <strong>${pend.length}</strong> de ${h.mes(p)}.` : `Los de ${h.mes(p)} ya están registrados.`}</div>${pend.length && datos.escribe('gastos') ? `<button class="btn btn-xs btn-primary" data-action="generar-rec">Registrar los de ${h.mes(p)}</button>` : ''}</div>
      <div class="toolbar"><span class="grow"></span>${h.btn('recurrentes', 'nuevo-rec', 'Nuevo gasto recurrente')}</div>
      ${ui.table({
        cols: [
          { label: 'Gasto', primary: true, cell: (r) => `${esc(r.nombre)}<span class="sub-line">${esc(h.nombre.proveedor(r.proveedorId) || 'Sin proveedor')}</span>` },
          { label: 'Categoría', cell: (r) => `${esc(h.nombre.categoria(r.categoriaId))}<span class="sub-line">${(r.naturaleza || (calc.categoria(datos.db, r.categoriaId) || {}).naturaleza) === 'fijo' ? 'Fijo' : 'Variable'} · ${esc(h.nombre.unidad(r.unidad))}</span>` },
          { label: 'Vence', cell: (r) => `Día ${r.diaVencimiento || 10}` },
          { label: 'Importe estimado', cls: 'num', cell: (r) => h.plata(r.importe) },
          { label: 'Estado', cell: (r) => (r.activo !== false ? ui.badge('Activo', 'cyan') : ui.badge('Pausado', 'outline')) },
          { label: '', cls: 'right', mlabel: '', cell: (r) => (puede ? `<span class="tiny-btns">${ui.iconBtn('editar-rec', 'edit', 'Editar', `data-id="${r.id}"`)}${ui.iconBtn('borrar-rec', 'trash', 'Eliminar', `data-id="${r.id}"`)}</span>` : '') }
        ],
        rows: lista,
        empty: 'Todavía no cargaste gastos recurrentes. Empezá por alquiler, servicios, seguros y honorarios.',
        emptyIcon: 'history',
        foot: lista.length ? `<tr><td colspan="3">Total mensual activo</td><td class="num">${h.plata(total)}</td><td colspan="2"></td></tr>` : ''
      })}`;
  }

  function equilibrio(st) {
    const db = datos.db;
    const p = st.periodoEq || h.ultimoCerrado();
    const s = st.sim || (st.sim = { ingresosPct: 0, variablesPct: 0, fijosPct: 0, fijosExtra: 0, nuevosIngresos: 0 });
    const r = calc.resumenPeriodo(db, p);
    const sim = calc.simular(db, p, s);
    const rc = datos.puede('comercial') ? calc.resumenComercial(db, p) : null;
    const cuotaCapita = rc && rc.cuotaPromedioPorCapita ? rc.cuotaPromedioPorCapita / (1 + ((datos.config().cobranza || {}).ivaCuotas || 0) / 100) : 0;
    const margenPct = r.ingresos ? (r.ingresos - r.variables) / r.ingresos : 0;
    const capitasEq = cuotaCapita && margenPct > 0 ? Math.ceil(r.fijos / (cuotaCapita * margenPct)) : null;
    const slider = (k, label, min, max, paso, fmt) => `<div class="field"><label>${esc(label)}: <strong>${fmt(s[k])}</strong></label><input type="range" min="${min}" max="${max}" step="${paso}" value="${s[k]}" data-change="sim" data-k="${k}" class="w-full"></div>`;
    const fila = (k, a, b, costo) => `<tr><td>${esc(k)}</td><td class="num money">${h.$(a)}</td><td class="num money">${h.$(b)}</td><td class="num">${h.delta(b, a, { costo, sufijo: '' })}</td></tr>`;
    return `
      <div class="toolbar"><strong class="small">Mes base</strong>${h.periodo(p, 'peq')}</div>
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Punto de equilibrio', value: r.puntoEquilibrio ? h.M(r.puntoEquilibrio) : '—', hint: r.puntoEquilibrio ? `Facturaste ${h.M(r.ingresos)}: ${r.ingresos >= r.puntoEquilibrio ? `<span class="pos">${h.M(r.ingresos - r.puntoEquilibrio)} por encima</span>` : `<span class="neg">faltaron ${h.M(r.puntoEquilibrio - r.ingresos)}</span>`}` : 'Los variables superan a los ingresos', ic: 'scale' })}
        ${ui.kpi({ label: 'Margen de contribución', value: h.pct(r.margenContribucionPct), hint: `${h.M(r.margenContribucion)} para cubrir ${h.M(r.fijos)} de fijos`, ic: 'percent' })}
        ${ui.kpi({ label: 'Cobertura de fijos', value: r.coberturaFijos != null ? `${String(r.coberturaFijos).replace('.', ',')} ×` : '—', hint: 'Más de 1 = el margen cubre la estructura', ic: 'shield', tone: r.coberturaFijos < 1 ? 'magenta' : '' })}
        ${capitasEq ? ui.kpi({ label: 'Cápitas para cubrir fijos', value: util.num(capitasEq), hint: `Hoy: ${util.num(rc.capitas)} cápitas · cuota neta promedio ${h.$(cuotaCapita)}`, ic: 'heart', tone: capitasEq > rc.capitas ? 'magenta' : '' }) : ''}
      </div>
      <div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Simulador «qué pasaría si»', ic: 'calculator', sub: `Sobre ${h.mes(p)}. Mové los controles y mirá el resultado.`, cuerpo: `
          <div class="form-grid">
            ${slider('ingresosPct', 'Aumento de cuotas / ingresos', -20, 40, 1, (v) => `${v > 0 ? '+' : ''}${v} %`)}
            ${slider('variablesPct', 'Costo variable por peso vendido (siniestralidad)', -25, 25, 1, (v) => `${v > 0 ? '+' : ''}${v} %`)}
            ${slider('fijosPct', 'Gastos fijos', -25, 40, 1, (v) => `${v > 0 ? '+' : ''}${v} %`)}
            ${slider('fijosExtra', 'Nuevo gasto fijo mensual', 0, 10000000, 100000, (v) => h.$(v))}
            ${slider('nuevosIngresos', 'Nuevos ingresos mensuales (convenios, altas)', 0, 30000000, 250000, (v) => h.$(v))}
          </div>
          <button class="btn btn-xs mt" data-action="sim-reset">${icon('refresh', 'i-sm')} Restablecer</button>` })}
        ${h.tarjeta({ titulo: 'Resultado del escenario', ic: 'scale', sub: 'Base del mes real contra el escenario simulado', cuerpo: `
          <div class="table-wrap"><table class="tbl"><thead><tr><th>Concepto</th><th class="num">Base</th><th class="num">Escenario</th><th class="num">Variación</th></tr></thead><tbody>
            ${fila('Ingresos', sim.base.ingresos, sim.escenario.ingresos)}
            ${fila('Gastos variables', sim.base.variables, sim.escenario.variables, true)}
            ${fila('Gastos fijos', sim.base.fijos, sim.escenario.fijos, true)}
            <tr class="total"><td><strong>Resultado</strong></td><td class="num">${h.signo(sim.base.resultado)}</td><td class="num">${h.signo(sim.escenario.resultado)}</td><td class="num">${h.delta(sim.escenario.resultado, sim.base.resultado, { sufijo: '' })}</td></tr>
            ${fila('Punto de equilibrio', sim.base.puntoEquilibrio || 0, sim.escenario.puntoEquilibrio || 0, true)}
          </tbody></table></div>
          <button class="btn btn-sm btn-ia mt" data-action="preguntar" data-q="${esc(`Con base en ${h.mes(p)}, analizá este escenario: ingresos ${s.ingresosPct}%, costo variable ${s.variablesPct}%, fijos ${s.fijosPct}%, gasto fijo nuevo ${Math.round(s.fijosExtra)} y nuevos ingresos ${Math.round(s.nuevosIngresos)} por mes. ¿Es viable y qué recomendás?`)}">${icon('sparkles', 'i-sm')} Pedir opinión a la IA</button>` })}
      </div>
      <div class="note mt">${icon('info', 'i-sm')}<div><strong>Cómo se calcula.</strong> Margen de contribución = ingresos − gastos variables. Punto de equilibrio = gastos fijos ÷ (1 − variables ÷ ingresos): es lo mínimo que hay que facturar para no perder. En una prepaga, el principal variable es el costo prestacional: cada punto de siniestralidad que baja mejora el margen en la misma proporción.</div></div>`;
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.fijos = {
    titulo: 'Gastos fijos y variables',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      const tab = ['analisis', 'presupuesto', 'recurrentes', 'equilibrio'].includes(ctx.sub) ? ctx.sub : 'analisis';
      const cuerpo = { analisis, presupuesto, recurrentes, equilibrio }[tab](st);
      return `
        ${h.pagina({ titulo: 'Gastos fijos y variables', sub: 'Cuánto cuesta realmente sostener la empresa cada mes, qué parte depende de la actividad y cuánto hay que facturar para cubrirlo.' })}
        ${ui.tabs([
          { id: 'analisis', label: 'Análisis mensual', href: '#fijos-analisis' },
          { id: 'presupuesto', label: 'Presupuesto vs. real', href: '#fijos-presupuesto' },
          { id: 'recurrentes', label: 'Gastos recurrentes', href: '#fijos-recurrentes', n: datos.all('recurrentes').filter((r) => r.activo !== false).length },
          { id: 'equilibrio', label: 'Punto de equilibrio', href: '#fijos-equilibrio' }
        ], tab)}
        ${cuerpo}`;
    },
    acciones: {
      'nuevo-rec': () => SALUD.forms.recurrente(),
      'editar-rec': (el) => SALUD.forms.recurrente(el.dataset.id),
      'borrar-rec': async (el) => {
        const r = datos.get('recurrentes', el.dataset.id);
        if (!(await ui.confirm({ title: 'Eliminar gasto recurrente', message: `«${esc(r.nombre)}» dejará de generarse. Los comprobantes ya registrados no se borran.`, confirmLabel: 'Eliminar', danger: true }))) return;
        datos.remove('recurrentes', r.id);
      },
      'generar-rec': (el, e, ctx) => generarRecurrentes(ctx.state.periodoRec || h.periodoActual()),
      preguntar: (el) => SALUD.vistas.asistente.preguntar(el.dataset.q),
      'periodo-prev': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo || h.periodoActual(), -1); ctx.render(); },
      'periodo-next': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo || h.periodoActual(), 1); ctx.render(); },
      'peq-prev': (el, e, ctx) => { ctx.state.periodoEq = calc.fechas.sumarMeses(ctx.state.periodoEq || h.ultimoCerrado(), -1); ctx.render(); },
      'peq-next': (el, e, ctx) => { ctx.state.periodoEq = calc.fechas.sumarMeses(ctx.state.periodoEq || h.ultimoCerrado(), 1); ctx.render(); },
      'sim-reset': (el, e, ctx) => { ctx.state.sim = null; ctx.render(); },
      'exportar-matriz': (el, e, ctx) => {
        const st = ctx.state;
        const hasta = st.hasta || h.ultimoCerrado();
        const m = calc.matrizGastos(datos.db, calc.fechas.sumarMeses(hasta, -(Number(st.meses || 6) - 1)), hasta, { unidad: st.unidad || null });
        h.csv(`gastos-fijos-variables-${hasta}.csv`, [['Categoría', 'Naturaleza'].concat(m.periodos.map(h.mes), ['Total', 'Promedio'])].concat(m.filas.map((f) => [f.nombre, f.naturaleza].concat(m.periodos.map((p) => h.csvNum(f.meses[p] || 0)), [h.csvNum(f.total), h.csvNum(f.promedio)]))));
      },
      'editar-presupuesto': () => {
        const cats = (datos.config().categorias || []).filter((c) => c.tipo === 'egreso');
        ui.modal({
          title: 'Presupuesto mensual por categoría', size: 'wide',
          sub: 'Importe que esperás gastar por mes en cada categoría (sin IVA si sos Responsable Inscripto).',
          body: ui.form(cats.map((c) => ({ name: c.id, label: `${c.nombre} · ${c.naturaleza}`, type: 'number', min: 0, step: 1000, value: c.presupuesto || '' }))),
          onSubmit(val) {
            datos.setConfig({ categorias: (datos.config().categorias || []).map((c) => (c.tipo === 'egreso' ? Object.assign({}, c, { presupuesto: Number(val[c.id]) || 0 }) : c)) });
            ui.toast('Presupuesto actualizado.');
          }
        });
      }
    },
    cambios: {
      meses: (el, e, ctx) => { ctx.state.meses = el.value; ctx.render(); },
      hasta: (el, e, ctx) => { ctx.state.hasta = el.value; ctx.render(); },
      unidad: (el, e, ctx) => { ctx.state.unidad = el.value; ctx.render(); },
      'periodo-set': (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      'peq-set': (el, e, ctx) => { ctx.state.periodoEq = el.value; ctx.render(); },
      sim: (el, e, ctx) => { ctx.state.sim[el.dataset.k] = Number(el.value); ctx.render(); }
    }
  };
})(window);
