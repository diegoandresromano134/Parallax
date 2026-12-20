/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Inicio (tablero)
   Muestra solo los bloques de los módulos que el rol puede ver.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf, calculos: calc } = SALUD;
  const esc = h.esc;

  const SUGERENCIAS = {
    finanzas: [
      ['Resultado', '¿Cómo cerró el último mes y por qué cambió respecto del anterior?'],
      ['Fijos y variables', '¿Cuáles son mis gastos fijos y variables reales de los últimos 6 meses?'],
      ['Punto de equilibrio', '¿Cuánto necesito facturar para cubrir los gastos fijos?'],
      ['Caja', '¿Me alcanza la plata para los pagos de los próximos 30 días?']
    ],
    personal: [['Personal', '¿Cuánto me cuesta el personal por área y cómo evolucionó?']],
    comercial: [['Comercial', '¿Cómo vienen las altas, bajas y el embudo de ventas este mes?']]
  };
  // Los roles que no ven Afiliados (cuotas, altas y bajas, facturación) preguntan solo por el embudo del CRM
  const SUGERENCIAS_CRM = [['Comercial', '¿Cómo viene el embudo de ventas del CRM este mes?']];
  const veAfiliados = () => SALUD.modelo.veAfiliados(datos.rol);

  function alertasHtml(lista) {
    if (!lista.length) return ui.empty('Sin alertas: todo al día.', 'check');
    return lista.slice(0, 9).map((a) => `
      <div class="alerta ${a.nivel}">${icon(a.nivel === 'alta' ? 'alert' : 'clock-alert', 'i-sm')}
        <div class="grow">${esc(a.texto)}</div>
        <a href="#${a.ruta}">Ver ${icon('chevron-right', 'i-sm')}</a>
      </div>`).join('');
  }

  function bloqueFinanzas(db, p, hoy) {
    const r = calc.resumenPeriodo(db, p);
    const ant = calc.resumenPeriodo(db, calc.fechas.sumarMeses(p, -1));
    const sal = calc.saldos(db, hoy);
    const pc = calc.porCobrar(db, hoy);
    const pp = calc.porPagar(db, hoy);
    const enCurso = p === h.periodoActual();
    const desde = calc.fechas.sumarMeses(p, -11);
    const serie = calc.serie(db, desde, p);
    const flujo = calc.flujoProyectado(db, { dias: 56, hoy });
    const cats = Object.entries(r.porCategoriaEgreso).sort((a, b) => b[1] - a[1]).slice(0, 6);

    const kpis = `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Ingresos del mes', value: h.M(r.ingresos), hint: h.delta(r.ingresos, ant.ingresos), ic: 'trend-up' })}
      ${ui.kpi({ label: 'Egresos del mes', value: h.M(r.egresos), hint: h.delta(r.egresos, ant.egresos, { costo: true }), ic: 'trend-down', tone: 'magenta' })}
      ${ui.kpi({ label: 'Resultado', value: `<span class="${r.resultado < 0 ? 'neg' : 'pos'}">${h.M(r.resultado)}</span>`, hint: r.rentabilidadPct != null ? `Rentabilidad ${h.pct(r.rentabilidadPct)} sobre ingresos` : 'Sin ingresos en el período', ic: 'scale' })}
      ${ui.kpi({ label: 'Siniestralidad', value: h.pct(r.siniestralidadPct), hint: `Costo prestacional / cuotas · máx. ${(datos.config().alertas || {}).siniestralidadMax || 80} %`, ic: 'heart', tone: r.siniestralidadPct > ((datos.config().alertas || {}).siniestralidadMax || 80) ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Saldo en cajas y bancos', value: h.M(sal.total), hint: `${sal.cuentas.filter((c) => c.activa).length} cuentas · al ${h.fecha(hoy)}`, ic: 'bank' })}
      ${ui.kpi({ label: 'Por cobrar vencido', value: h.M(pc.vencido), hint: `${pc.morosos.length} deudores · total a cobrar ${h.M(pc.total)}`, ic: 'coins', tone: pc.vencido > 0 ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Pagos próximos 7 días', value: h.M(pp.proximos7), hint: pp.vencido > 0 ? `<span class="neg">${h.M(pp.vencido)} vencidos</span>` : 'Sin pagos vencidos', ic: 'calendar' })}
    </div>`;

    const evol = h.tarjeta({
      titulo: 'Ingresos y egresos devengados', ic: 'chart', sub: `${h.mes(desde)} a ${h.mes(p)}${calc.discriminaIva(db) ? ' · sin IVA' : ''}`,
      cuerpo: graf.columnas({ etiquetas: serie.map((s) => h.mesCorto(s.periodo)), series: [{ nombre: 'Ingresos', valores: serie.map((s) => s.ingresos), n: 1 }, { nombre: 'Egresos', valores: serie.map((s) => s.egresos), n: 2 }], formato: h.$, titulo: 'Ingresos y egresos por mes', resaltar: serie.length - 1 })
    });

    const composicion = h.tarjeta({
      titulo: 'Gastos fijos y variables', ic: 'scale', sub: `${h.mes(p)}${enCurso ? ' <span class="pill-mes">en curso</span>' : ''}`,
      acciones: '<a class="btn btn-xs" href="#fijos">Analizar</a>',
      cuerpo: `${graf.dividida([{ nombre: 'Fijos', valor: r.fijos, n: 1 }, { nombre: 'Variables', valor: r.variables, n: 2 }], h.$)}
        <dl class="kv mt">
          <dt>Gastos fijos</dt><dd class="money">${h.$(r.fijos)}</dd>
          <dt>Gastos variables</dt><dd class="money">${h.$(r.variables)}</dd>
          <dt>Margen de contribución</dt><dd class="money">${h.$(r.margenContribucion)} · ${h.pct(r.margenContribucionPct)}</dd>
          <dt>Punto de equilibrio</dt><dd class="money">${r.puntoEquilibrio ? h.$(r.puntoEquilibrio) : 'Sin margen positivo'}</dd>
          <dt>Cobertura de fijos</dt><dd>${r.coberturaFijos != null ? `${String(r.coberturaFijos).replace('.', ',')} veces` : '—'}</dd>
        </dl>
        <h3 class="small muted mt">Principales gastos del mes</h3>
        <ul class="mini-list mt">${cats.map(([id, v]) => `<li><span>${esc(h.nombre.categoria(id))}</span><span class="money">${h.$(v)}</span></li>`).join('') || '<li class="muted">Sin gastos registrados.</li>'}</ul>`
    });

    const flujoT = h.tarjeta({
      titulo: 'Flujo de fondos proyectado', ic: 'wallet', sub: 'Próximas 8 semanas · saldo de todas las cuentas',
      acciones: '<a class="btn btn-xs" href="#reportes-flujo">Detalle</a>',
      cuerpo: `${graf.lineas({ etiquetas: flujo.semanas.map((s) => h.fecha(s.desde).slice(0, 5)), series: [{ nombre: 'Saldo proyectado', valores: flujo.semanas.map((s) => s.saldo), n: 1 }], area: true, formato: h.$, alto: 200, umbral: { valor: (datos.config().alertas || {}).saldoMinimo || 0, nombre: 'Saldo mínimo' } })}
        <p class="small muted mt">Saldo mínimo proyectado: <strong class="${flujo.minimo.saldo < 0 ? 'neg' : ''}">${h.M(flujo.minimo.saldo)}</strong>${flujo.minimo.semana ? ` · semana del ${h.fecha(flujo.minimo.semana)}` : ''}. Incluye cuotas, haberes y gastos fijos estimados.</p>`
    });

    return { kpis, evol, composicion, flujoT, r };
  }

  function bloqueComercial(db, hoy) {
    const rc = calc.resumenComercial(db, h.periodoActual(), hoy);
    const pipeline = ui.kpi({ label: 'Pipeline del CRM', value: h.M(rc.embudo.pipelineMensual), hint: `${rc.embudo.abiertas} oportunidades abiertas · ponderado ${h.M(rc.embudo.pipelinePonderado)}`, ic: 'target' });
    // Afiliados activos, altas y bajas, facturación y cuota por cápita son de la pantalla Afiliados: solo Dirección y Contabilidad
    if (!veAfiliados()) return `<div class="grid grid-kpi">${pipeline}</div>`;
    return `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Afiliados activos', value: h.num(rc.afiliadosActivos), hint: `${h.num(rc.capitas)} cápitas · ${rc.suspendidos} suspendidos`, ic: 'heart' })}
      ${ui.kpi({ label: 'Altas del mes', value: h.num(rc.altas), hint: `${rc.capitasAlta} cápitas · ${rc.bajas} bajas`, ic: 'user-plus' })}
      ${pipeline}
      ${ui.kpi({ label: 'Facturación mensual estimada', value: h.M(rc.facturacionMensualEstimada), hint: `Cuota promedio por cápita ${h.$(rc.cuotaPromedioPorCapita)}`, ic: 'coins' })}
    </div>`;
  }

  function bloquePersonal(db, hoy) {
    const rp = calc.resumenPersonal(db, hoy);
    return `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Personal activo', value: h.num(rp.activos), hint: `Antigüedad promedio ${String(rp.antiguedadPromedioAnios).replace('.', ',')} años`, ic: 'users' })}
      ${ui.kpi({ label: 'Costo mensual estimado', value: h.M(rp.costoMensualEstimado), hint: 'Remuneraciones + contribuciones + honorarios', ic: 'wallet' })}
      ${ui.kpi({ label: 'Matrículas por vencer', value: h.num(rp.matriculasPorVencer.length), hint: rp.matriculasPorVencer.map((m) => m.nombre).join(' · ') || 'Todas vigentes', ic: 'shield', tone: rp.matriculasPorVencer.length ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Recibos sin firmar', value: h.num(rp.recibosSinFirmar), hint: 'Últimos 3 meses', ic: 'file-check' })}
    </div>`;
  }

  function bloqueLegal(db, hoy) {
    const r = SALUD.juridico.resumen(db, hoy);
    return `<div class="grid grid-kpi">
      ${ui.kpi({ label: 'Buzón legal: nuevas', value: `<a class="link" href="#expedientes-buzon">${h.num(r.nuevas)}</a>`, hint: 'Emails, cartas documento y cédulas sin tomar', ic: 'inbox', tone: r.nuevas ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Expedientes abiertos', value: h.num(r.abiertos), hint: `${r.amparos} amparos · ${r.laborales} laborales`, ic: 'scale' })}
      ${ui.kpi({ label: 'Afiliados con medida cautelar', value: h.num(r.conBloqueo), hint: 'Sin bajas, suspensiones ni cambio de plan', ic: 'lock', tone: r.conBloqueo ? 'magenta' : '' })}
      ${ui.kpi({ label: 'Plazos en 7 días', value: h.num(r.plazos7), hint: 'Vencimientos procesales', ic: 'calendar', tone: r.plazos7 ? 'magenta' : '' })}
    </div>`;
  }

  SALUD.vistas.inicio = {
    titulo: 'Inicio',
    modulo: null,
    render(ctx) {
      const st = ctx.state;
      const db = datos.db;
      const hoy = h.hoy();
      st.periodo = st.periodo || h.ultimoCerrado();
      const emp = datos.config().empresa || {};
      const partes = [];
      const fin = datos.puede('finanzas') ? bloqueFinanzas(db, st.periodo, hoy) : null;

      const acciones = [
        datos.escribe('gastos') ? `<button class="btn btn-sm" data-action="nuevo-gasto">${icon('receipt', 'i-sm')} Cargar factura</button>` : '',
        datos.escribe('movimientos') ? `<button class="btn btn-sm" data-action="nuevo-mov">${icon('swap', 'i-sm')} Registrar movimiento</button>` : '',
        datos.escribe('oportunidades') ? `<button class="btn btn-sm" data-action="nueva-op">${icon('target', 'i-sm')} Nueva oportunidad</button>` : '',
        `<a class="btn btn-sm btn-ia" href="#asistente">${icon('sparkles', 'i-sm')} Preguntale a la IA</a>`
      ].join('');

      partes.push(h.pagina({
        titulo: emp.nombre || 'Inicio',
        sub: `${esc(fechaLarga(hoy))} · Hola, ${esc((datos.usuario.nombre || datos.usuario.usuario).split(' ')[0])}`,
        acciones
      }));
      partes.push(h.avisoDemo());

      if (fin) {
        partes.push(`<div class="row between mb"><div class="row"><strong class="small">Período analizado</strong>${h.periodo(st.periodo)}${st.periodo === h.periodoActual() ? '<span class="pill-mes">mes en curso: datos parciales</span>' : ''}</div></div>`);
        partes.push(fin.kpis);
        partes.push(`<div class="grid grid-3-2">${fin.evol}${fin.composicion}</div>`);
      }
      if (datos.puede('comercial')) partes.push(`<h2 class="side-label" style="margin:22px 0 10px">Comercial</h2>${bloqueComercial(db, hoy)}`);
      if (datos.puede('personal')) partes.push(`<h2 class="side-label" style="margin:22px 0 10px">Recursos humanos</h2>${bloquePersonal(db, hoy)}`);
      if (datos.puede('legal') && SALUD.juridico) partes.push(`<h2 class="side-label" style="margin:22px 0 10px">Legales</h2>${bloqueLegal(db, hoy)}`);

      // Primero lo del área propia del rol (p. ej. Legales ve primero sus plazos)
      const orden = (a) => { const i = (datos.rolInfo.modulos || []).indexOf(a.modulo); return i < 0 ? 99 : i; };
      const alertas = calc.alertas(db, hoy).concat(datos.puede('prestacional') && SALUD.prestacional ? SALUD.prestacional.alertas(db, hoy) : [], datos.puede('comercial') && SALUD.credenciales && db.credenciales ? SALUD.credenciales.alertas(db, hoy) : [], datos.puede('legal') && SALUD.juridico ? SALUD.juridico.alertas(db, hoy) : []).filter((a) => !a.modulo || datos.puede(a.modulo)).sort((x, y) => (x.nivel === y.nivel ? orden(x) - orden(y) : x.nivel === 'alta' ? -1 : 1));
      const sugs = [].concat(...Object.keys(SUGERENCIAS).filter((m) => datos.puede(m)).map((m) => (m === 'comercial' && !veAfiliados() ? SUGERENCIAS_CRM : SUGERENCIAS[m]))).slice(0, 5);
      const ia = h.tarjeta({
        titulo: 'Preguntale al asistente', ic: 'sparkles', sub: 'Consultas, estadísticas, cuentas y consejos con tus datos',
        cuerpo: `<div class="ia-sugs">${sugs.map(([t, q]) => `<button type="button" class="ia-sug" data-action="preguntar" data-q="${esc(q)}"><strong>${esc(t)}</strong>${esc(q)}</button>`).join('')}</div>`
      });
      partes.push(`<div class="grid grid-3-2 mt">
        ${h.tarjeta({ titulo: 'Alertas y pendientes', ic: 'alert', sub: `${alertas.length} ${alertas.length === 1 ? 'alerta' : 'alertas'} · se calculan con los datos cargados`, cuerpo: alertasHtml(alertas), flush: true })}
        ${fin ? fin.flujoT : ia}
      </div>`);
      if (fin) partes.push(`<div class="mt">${ia}</div>`);
      return partes.join('');
    },
    acciones: Object.assign({
      'nuevo-gasto': () => SALUD.forms.gasto(),
      'nuevo-mov': () => SALUD.forms.movimiento(),
      'nueva-op': () => SALUD.forms.oportunidad(),
      preguntar: (el) => SALUD.vistas.asistente.preguntar(el.dataset.q)
    }, {
      'periodo-prev': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo, -1); ctx.render(); },
      'periodo-next': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo, 1); ctx.render(); }
    }),
    cambios: { 'periodo-set': (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); } }
  };

  function fechaLarga(s) {
    const t = root.SALUD.util.fmtDateLong(s);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
})(window);
