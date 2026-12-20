/* ==========================================================================
   Sistema de Gestión en Salud · Motor de cálculos (navegador, servidor y asistente de IA)
   ---------------------------------------------------------------------------
   Todas las cifras del sistema salen de estas funciones, así el tablero,
   los reportes y las respuestas del asistente de IA siempre coinciden.

   Criterios contables
   · Devengado: gastos (facturas y obligaciones) y ventas (cuotas,
     alquileres, servicios) se imputan al período que indican.
   · Percibido: los movimientos de caja y bancos (cobros y pagos reales).
   · Si la empresa es Responsable Inscripta, el resultado se calcula sin IVA
     ni percepciones (son crédito o débito fiscal); si no, con el total.
   · Fijos y variables: según la naturaleza de cada categoría (o del gasto,
     si se la cambió a mano).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.calculos = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ======================================================================
     Utilidades
     ====================================================================== */
  const pad = (n) => String(n).padStart(2, '0');
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const L = (db, c) => (db && Array.isArray(db[c]) ? db[c] : []);
  const sum = (arr, fn) => arr.reduce((a, x) => a + num(fn(x)), 0);

  const fechas = {
    hoy(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; },
    /* Los instantes se guardan en UTC («2026-12-20T01:55:00.000Z»). Para mostrarlos o compararlos
       con «hoy» se usa la hora local: en la Argentina, ese instante es el 19/12/2026 a las 22:55.
       Recortar el texto (slice) daría el día y la hora de Greenwich, 3 horas adelantados. */
    /** Date de un instante con hora; null si es una fecha simple («2026-12-19») o no es válido. */
    instante(x) {
      if (x instanceof Date) return Number.isNaN(x.getTime()) ? null : x;
      const s = x == null ? '' : String(x);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
      const d = new Date(s);
      return Number.isNaN(d.getTime()) ? null : d;
    },
    /** Día local (AAAA-MM-DD) de un instante; una fecha simple queda igual; vacío si no es una fecha. */
    dia(x) {
      const d = fechas.instante(x);
      if (d) return fechas.hoy(d);
      const s = x == null ? '' : String(x);
      return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
    },
    /** Hora local (HH:MM) de un instante; vacío si es una fecha sin hora. */
    hora(x) {
      const d = fechas.instante(x);
      return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
    },
    /** «19/12/2026 22:55»: fecha y hora locales de un instante (solo la fecha si no tiene hora; vacío si no hay fecha). */
    fechaHora(x) {
      const d = fechas.dia(x);
      if (!d) return '';
      const hh = fechas.hora(x);
      return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}${hh ? ` ${hh}` : ''}`;
    },
    periodo(f) {
      if (!f) return fechas.periodo(fechas.hoy());
      return typeof f === 'string' ? f.slice(0, 7) : `${f.getFullYear()}-${pad(f.getMonth() + 1)}`;
    },
    parse(s) {
      const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
      return new Date(y, (m || 1) - 1, d || 1);
    },
    sumarDias(s, n) {
      const d = fechas.parse(s);
      d.setDate(d.getDate() + n);
      return fechas.hoy(d);
    },
    dias(a, b) { return Math.round((fechas.parse(b) - fechas.parse(a)) / 86400000); },
    sumarMeses(p, n) {
      const [y, m] = p.split('-').map(Number);
      const d = new Date(y, m - 1 + n, 1);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    },
    rango(desde, hasta) {
      const out = [];
      for (let p = desde; p <= hasta && out.length < 240; p = fechas.sumarMeses(p, 1)) out.push(p);
      return out;
    },
    /** Día del mes ajustado al último día disponible (p. ej. 31 → 28 en febrero). */
    diaDelPeriodo(p, dia) {
      const [y, m] = p.split('-').map(Number);
      const ultimo = new Date(y, m, 0).getDate();
      return `${p}-${pad(Math.min(Math.max(1, Number(dia) || 1), ultimo))}`;
    },
    ultimoDia(p) {
      const [y, m] = p.split('-').map(Number);
      return `${p}-${pad(new Date(y, m, 0).getDate())}`;
    },
    edad(nac, hoy = fechas.hoy()) {
      if (!nac) return null;
      const n = fechas.parse(nac), h = fechas.parse(hoy);
      let e = h.getFullYear() - n.getFullYear();
      if (h.getMonth() < n.getMonth() || (h.getMonth() === n.getMonth() && h.getDate() < n.getDate())) e--;
      return e >= 0 && e < 130 ? e : null;
    },
    MESES: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
    etiqueta(p) {
      const [y, m] = p.split('-').map(Number);
      const n = fechas.MESES[m - 1] || '';
      return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${y}`;
    }
  };

  /* ======================================================================
     Configuración y categorías
     ====================================================================== */
  const cfg = (db) => (db && db.config) || {};
  const categoria = (db, id) => (cfg(db).categorias || []).find((c) => c.id === id) || null;
  const categoriaNombre = (db, id) => (categoria(db, id) || {}).nombre || id || 'Sin categoría';
  const unidadNombre = (db, id) => ((cfg(db).unidades || []).find((u) => u.id === id) || {}).nombre || id || 'Sin asignar';
  const discriminaIva = (db) => (cfg(db).empresa || {}).condicionIva === 'Responsable Inscripto';
  const esNotaCredito = (x) => /nota de cr[eé]dito/i.test(String(x && x.tipoComprobante || ''));
  const signo = (x) => (esNotaCredito(x) ? -1 : 1);

  /** Naturaleza efectiva (fijo / variable) de un gasto. */
  const naturaleza = (db, g) => g.naturaleza || (categoria(db, g.categoriaId) || {}).naturaleza || 'variable';
  /** Período de imputación (devengado). */
  const periodoDe = (x) => x.periodo || fechas.periodo(x.fecha);

  /** Importe económico de un comprobante (sin IVA ni percepciones si la empresa es RI). */
  function importeEconomico(db, x) {
    const total = num(x.total);
    const base = discriminaIva(db) ? total - num(x.iva) - num(x.percepciones) : total;
    return r2(signo(x) * base);
  }

  /* ======================================================================
     Estado de gastos (cuentas por pagar) y ventas (cuentas por cobrar)
     ====================================================================== */
  function indexarAplicaciones(db) {
    const pagos = {}, cobros = {};
    L(db, 'movimientos').forEach((m) => {
      if (m.tipo === 'egreso' && m.gastoId) pagos[m.gastoId] = (pagos[m.gastoId] || 0) + num(m.importe);
      if (m.tipo === 'ingreso' && m.ventaId) cobros[m.ventaId] = (cobros[m.ventaId] || 0) + num(m.importe);
    });
    return { pagos, cobros };
  }

  function estadoComprobante(total, aplicado, vencimiento, hoy, anulado) {
    if (anulado) return { aplicado: 0, saldo: 0, estado: 'anulado', diasVencido: 0 };
    const saldo = r2(num(total) - num(aplicado));
    let estado = saldo <= 0.009 ? 'saldado' : aplicado > 0.009 ? 'parcial' : 'pendiente';
    let diasVencido = 0;
    if (estado !== 'saldado' && vencimiento && vencimiento < hoy) {
      diasVencido = fechas.dias(vencimiento, hoy);
      estado = 'vencido';
    }
    return { aplicado: r2(aplicado), saldo: Math.max(0, saldo), estado, diasVencido };
  }

  function estadoGasto(db, g, hoy = fechas.hoy(), idx) {
    if (esNotaCredito(g)) return { aplicado: 0, saldo: 0, estado: 'nota-credito', diasVencido: 0 };
    const pagado = idx ? idx.pagos[g.id] || 0 : sum(L(db, 'movimientos').filter((m) => m.tipo === 'egreso' && m.gastoId === g.id), (m) => m.importe);
    return estadoComprobante(g.total, pagado, g.vencimiento, hoy, g.anulado);
  }
  function estadoVenta(db, v, hoy = fechas.hoy(), idx) {
    if (esNotaCredito(v)) return { aplicado: 0, saldo: 0, estado: 'nota-credito', diasVencido: 0 };
    const cobrado = idx ? idx.cobros[v.id] || 0 : sum(L(db, 'movimientos').filter((m) => m.tipo === 'ingreso' && m.ventaId === v.id), (m) => m.importe);
    return estadoComprobante(v.total, cobrado, v.vencimiento, hoy, v.anulado);
  }

  const TRAMOS = [
    { id: 'a-vencer', nombre: 'A vencer', desde: -Infinity, hasta: 0 },
    { id: '1-30', nombre: '1 a 30 días', desde: 1, hasta: 30 },
    { id: '31-60', nombre: '31 a 60 días', desde: 31, hasta: 60 },
    { id: '61-90', nombre: '61 a 90 días', desde: 61, hasta: 90 },
    { id: '90+', nombre: 'Más de 90 días', desde: 91, hasta: Infinity }
  ];

  function antiguedadSaldos(items) {
    const tramos = TRAMOS.map((t) => ({ id: t.id, nombre: t.nombre, importe: 0, cantidad: 0 }));
    items.forEach((it) => {
      const d = it.estado.diasVencido || 0;
      const t = TRAMOS.findIndex((x) => d >= x.desde && d <= x.hasta);
      tramos[t].importe = r2(tramos[t].importe + it.estado.saldo);
      tramos[t].cantidad += 1;
    });
    return tramos;
  }

  function porPagar(db, hoy = fechas.hoy()) {
    const idx = indexarAplicaciones(db);
    const items = L(db, 'gastos')
      .map((g) => ({ g, estado: estadoGasto(db, g, hoy, idx) }))
      .filter((x) => x.estado.saldo > 0.009)
      .sort((a, b) => String(a.g.vencimiento || a.g.fecha).localeCompare(String(b.g.vencimiento || b.g.fecha)));
    const en = (dias) => r2(sum(items.filter((x) => (x.g.vencimiento || x.g.fecha) <= fechas.sumarDias(hoy, dias)), (x) => x.estado.saldo));
    return {
      items,
      total: r2(sum(items, (x) => x.estado.saldo)),
      vencido: r2(sum(items.filter((x) => x.estado.estado === 'vencido'), (x) => x.estado.saldo)),
      proximos7: en(7),
      proximos30: en(30),
      tramos: antiguedadSaldos(items)
    };
  }

  function porCobrar(db, hoy = fechas.hoy()) {
    const idx = indexarAplicaciones(db);
    const items = L(db, 'ventas')
      .map((v) => ({ v, estado: estadoVenta(db, v, hoy, idx) }))
      .filter((x) => x.estado.saldo > 0.009)
      .sort((a, b) => String(a.v.vencimiento || a.v.fecha).localeCompare(String(b.v.vencimiento || b.v.fecha)));
    const deudores = {};
    items.filter((x) => x.estado.estado === 'vencido').forEach((x) => {
      const k = `${x.v.terceroTipo || 'otro'}:${x.v.terceroId || x.v.nombre}`;
      const d = (deudores[k] = deudores[k] || { terceroTipo: x.v.terceroTipo, terceroId: x.v.terceroId, nombre: x.v.nombre, saldo: 0, comprobantes: 0, diasMax: 0 });
      d.saldo = r2(d.saldo + x.estado.saldo);
      d.comprobantes += 1;
      d.diasMax = Math.max(d.diasMax, x.estado.diasVencido);
    });
    return {
      items,
      total: r2(sum(items, (x) => x.estado.saldo)),
      vencido: r2(sum(items.filter((x) => x.estado.estado === 'vencido'), (x) => x.estado.saldo)),
      tramos: antiguedadSaldos(items),
      morosos: Object.values(deudores).sort((a, b) => b.saldo - a.saldo)
    };
  }

  /* ======================================================================
     Resultado del período (devengado) y caja (percibido)
     ====================================================================== */
  function resumenPeriodo(db, periodo, { unidad = null } = {}) {
    const filtroU = (x) => !unidad || (x.unidad || 'general') === unidad;
    const gastos = L(db, 'gastos').filter((g) => !g.anulado && periodoDe(g) === periodo && filtroU(g));
    const ventas = L(db, 'ventas').filter((v) => !v.anulado && periodoDe(v) === periodo && filtroU(v));

    const porCatE = {}, porCatI = {}, porUnidad = {};
    let fijos = 0, variables = 0, prestacional = 0, ingresos = 0, cuotas = 0;
    gastos.forEach((g) => {
      const imp = importeEconomico(db, g);
      porCatE[g.categoriaId || 'otros-egresos'] = r2((porCatE[g.categoriaId || 'otros-egresos'] || 0) + imp);
      if (naturaleza(db, g) === 'fijo') fijos += imp; else variables += imp;
      if ((categoria(db, g.categoriaId) || {}).prestacional) prestacional += imp;
      const u = (porUnidad[g.unidad || 'general'] = porUnidad[g.unidad || 'general'] || { ingresos: 0, egresos: 0 });
      u.egresos = r2(u.egresos + imp);
    });
    ventas.forEach((v) => {
      const imp = importeEconomico(db, v);
      ingresos += imp;
      porCatI[v.categoriaId || 'otros-ingresos'] = r2((porCatI[v.categoriaId || 'otros-ingresos'] || 0) + imp);
      if ((categoria(db, v.categoriaId) || {}).cuota) cuotas += imp;
      const u = (porUnidad[v.unidad || 'general'] = porUnidad[v.unidad || 'general'] || { ingresos: 0, egresos: 0 });
      u.ingresos = r2(u.ingresos + imp);
    });
    Object.values(porUnidad).forEach((u) => (u.resultado = r2(u.ingresos - u.egresos)));

    const egresos = fijos + variables;
    const margen = ingresos - variables;
    const ratioVar = ingresos > 0 ? variables / ingresos : null;
    const movs = L(db, 'movimientos').filter((m) => fechas.periodo(m.fecha) === periodo && m.tipo !== 'transferencia' && filtroU(m));
    const entradas = sum(movs.filter((m) => m.tipo === 'ingreso'), (m) => m.importe);
    const salidas = sum(movs.filter((m) => m.tipo === 'egreso'), (m) => m.importe);

    return {
      periodo,
      unidad,
      ingresos: r2(ingresos),
      egresos: r2(egresos),
      fijos: r2(fijos),
      variables: r2(variables),
      resultado: r2(ingresos - egresos),
      margenContribucion: r2(margen),
      margenContribucionPct: ingresos > 0 ? r2((margen / ingresos) * 100) : null,
      rentabilidadPct: ingresos > 0 ? r2(((ingresos - egresos) / ingresos) * 100) : null,
      puntoEquilibrio: ratioVar != null && ratioVar < 1 ? r2(fijos / (1 - ratioVar)) : null,
      coberturaFijos: fijos > 0 ? r2(margen / fijos) : null,
      siniestralidadPct: cuotas > 0 ? r2((prestacional / cuotas) * 100) : null,
      costoPrestacional: r2(prestacional),
      ingresosCuotas: r2(cuotas),
      porCategoriaEgreso: porCatE,
      porCategoriaIngreso: porCatI,
      porUnidad,
      caja: { entradas: r2(entradas), salidas: r2(salidas), neto: r2(entradas - salidas) },
      comprobantes: { gastos: gastos.length, ventas: ventas.length }
    };
  }

  function serie(db, desde, hasta, opts) {
    return fechas.rango(desde, hasta).map((p) => resumenPeriodo(db, p, opts));
  }

  /** Matriz categoría × mes de egresos (para el análisis de fijos y variables). */
  function matrizGastos(db, desde, hasta, { unidad = null } = {}) {
    const periodos = fechas.rango(desde, hasta);
    const filas = {};
    L(db, 'gastos').forEach((g) => {
      if (g.anulado) return;
      const p = periodoDe(g);
      if (p < desde || p > hasta || (unidad && (g.unidad || 'general') !== unidad)) return;
      const id = g.categoriaId || 'otros-egresos';
      const f = (filas[id] = filas[id] || { categoriaId: id, nombre: categoriaNombre(db, id), naturaleza: (categoria(db, id) || {}).naturaleza || 'variable', meses: {}, total: 0 });
      const imp = importeEconomico(db, g);
      f.meses[p] = r2((f.meses[p] || 0) + imp);
      f.total = r2(f.total + imp);
    });
    const lista = Object.values(filas).map((f) => Object.assign(f, { promedio: r2(f.total / periodos.length) }));
    lista.sort((a, b) => (a.naturaleza === b.naturaleza ? b.total - a.total : a.naturaleza === 'fijo' ? -1 : 1));
    return { periodos, filas: lista };
  }

  function presupuestoVsReal(db, periodo, opts) {
    const r = resumenPeriodo(db, periodo, opts);
    return (cfg(db).categorias || [])
      .filter((c) => c.tipo === 'egreso' && (num(c.presupuesto) > 0 || r.porCategoriaEgreso[c.id]))
      .map((c) => {
        const real = num(r.porCategoriaEgreso[c.id]);
        const pres = num(c.presupuesto);
        return { categoriaId: c.id, nombre: c.nombre, naturaleza: c.naturaleza, presupuesto: pres, real, desvio: r2(real - pres), usoPct: pres > 0 ? r2((real / pres) * 100) : null };
      })
      .sort((a, b) => (b.usoPct || 0) - (a.usoPct || 0));
  }

  /** Simulación «qué pasaría si» sobre un período base. */
  function simular(db, periodo, { ingresosPct = 0, variablesPct = 0, fijosPct = 0, fijosExtra = 0, nuevosIngresos = 0 } = {}) {
    const base = resumenPeriodo(db, periodo);
    const ratioVar = base.ingresos > 0 ? base.variables / base.ingresos : 0;
    const ingresos = base.ingresos * (1 + num(ingresosPct) / 100) + num(nuevosIngresos);
    const variables = ingresos * ratioVar * (1 + num(variablesPct) / 100);
    const fijos = base.fijos * (1 + num(fijosPct) / 100) + num(fijosExtra);
    const rv = ingresos > 0 ? variables / ingresos : null;
    return {
      base: { ingresos: base.ingresos, variables: base.variables, fijos: base.fijos, resultado: base.resultado, puntoEquilibrio: base.puntoEquilibrio },
      escenario: {
        ingresos: r2(ingresos), variables: r2(variables), fijos: r2(fijos), resultado: r2(ingresos - variables - fijos),
        margenContribucionPct: ingresos > 0 ? r2(((ingresos - variables) / ingresos) * 100) : null,
        puntoEquilibrio: rv != null && rv < 1 ? r2(fijos / (1 - rv)) : null
      }
    };
  }

  /* ======================================================================
     Cuentas, saldos y flujo de fondos proyectado
     ====================================================================== */
  function saldos(db, hasta = fechas.hoy()) {
    const cuentas = L(db, 'cuentas').map((c) => ({ id: c.id, nombre: c.nombre, tipo: c.tipo, activa: c.activa !== false, saldo: num(c.saldoInicial), conciliado: num(c.saldoInicial), movimientos: 0 }));
    const byId = Object.fromEntries(cuentas.map((c) => [c.id, c]));
    L(db, 'movimientos').forEach((m) => {
      if (m.fecha > hasta) return;
      const ini = (L(db, 'cuentas').find((c) => c.id === m.cuentaId) || {}).fechaSaldoInicial;
      if (ini && m.fecha < ini) return;
      const imp = num(m.importe);
      const c = byId[m.cuentaId];
      if (m.tipo === 'ingreso' && c) { c.saldo += imp; if (m.conciliado) c.conciliado += imp; c.movimientos += 1; }
      if (m.tipo === 'egreso' && c) { c.saldo -= imp; if (m.conciliado) c.conciliado -= imp; c.movimientos += 1; }
      if (m.tipo === 'transferencia') {
        if (c) { c.saldo -= imp; if (m.conciliado) c.conciliado -= imp; c.movimientos += 1; }
        const d = byId[m.cuentaDestinoId];
        if (d) { d.saldo += imp; if (m.conciliado) d.conciliado += imp; d.movimientos += 1; }
      }
    });
    cuentas.forEach((c) => { c.saldo = r2(c.saldo); c.conciliado = r2(c.conciliado); });
    return { cuentas, total: r2(sum(cuentas, (c) => c.saldo)) };
  }

  /**
   * Flujo de fondos proyectado por semana.
   * Suma lo pendiente de cobro y de pago por fecha de vencimiento (lo vencido
   * cae en la primera semana) y estima los meses futuros que todavía no se
   * generaron (cuotas, alquileres, haberes, gastos recurrentes) repitiendo
   * el último período registrado.
   */
  function flujoProyectado(db, { dias = 90, hoy = fechas.hoy() } = {}) {
    const semanas = [];
    const n = Math.max(1, Math.ceil(dias / 7));
    for (let i = 0; i < n; i++) semanas.push({ desde: fechas.sumarDias(hoy, i * 7), hasta: fechas.sumarDias(hoy, i * 7 + 6), cobros: 0, pagos: 0, estimado: 0, detalle: [] });
    const fin = semanas[semanas.length - 1].hasta;
    const ubicar = (fecha) => (fecha <= semanas[0].hasta ? semanas[0] : semanas.find((s) => fecha >= s.desde && fecha <= s.hasta));
    const pc = porCobrar(db, hoy), pp = porPagar(db, hoy);
    pc.items.forEach(({ v, estado }) => { const s = ubicar(v.vencimiento || v.fecha); if (s) s.cobros += estado.saldo; });
    pp.items.forEach(({ g, estado }) => { const s = ubicar(g.vencimiento || g.fecha); if (s) s.pagos += estado.saldo; });

    // Estimación de meses aún no generados, por origen recurrente
    const ultimoPeriodo = (lista, origen) => lista.filter((x) => x.origen === origen && !x.anulado).map(periodoDe).sort().pop();
    const estimar = (lista, origen, tipo, etiqueta) => {
      const up = ultimoPeriodo(lista, origen);
      if (!up) return;
      const base = lista.filter((x) => x.origen === origen && periodoDe(x) === up && !x.anulado);
      const total = sum(base, (x) => signo(x) * num(x.total));
      const dia = Number(String((base[0] || {}).vencimiento || '').slice(8, 10)) || 10;
      for (let k = 1; k <= 4; k++) {
        const p = fechas.sumarMeses(up, k);
        const f = fechas.diaDelPeriodo(fechas.sumarMeses(p, (base[0] && base[0].vencimiento && fechas.periodo(base[0].vencimiento) > up) ? 1 : 0), dia);
        if (f < hoy || f > fin) continue;
        const s = ubicar(f);
        if (!s) continue;
        if (tipo === 'cobro') s.cobros += total; else s.pagos += total;
        s.estimado += tipo === 'cobro' ? total : -total;
        s.detalle.push(`${etiqueta} ${fechas.etiqueta(p)} (estimado)`);
      }
    };
    estimar(L(db, 'ventas'), 'cuotas', 'cobro', 'Cuotas');
    estimar(L(db, 'ventas'), 'consultorios', 'cobro', 'Consultorios');
    estimar(L(db, 'gastos'), 'haberes', 'pago', 'Haberes');
    estimar(L(db, 'gastos'), 'cargas', 'pago', 'Cargas sociales');
    // Gastos recurrentes activos aún no generados
    L(db, 'recurrentes').filter((r) => r.activo !== false).forEach((r) => {
      for (let k = 0; k <= 3; k++) {
        const p = fechas.sumarMeses(fechas.periodo(hoy), k);
        if (L(db, 'gastos').some((g) => g.recurrenteId === r.id && periodoDe(g) === p)) continue;
        const f = fechas.diaDelPeriodo(p, r.diaVencimiento || 10);
        if (f < hoy || f > fin) continue;
        const s = ubicar(f);
        s.pagos += num(r.importe);
        s.estimado -= num(r.importe);
        s.detalle.push(`${r.nombre} (estimado)`);
      }
    });

    const inicial = saldos(db, hoy).total;
    let acumulado = inicial;
    let minimo = { saldo: inicial, semana: null };
    semanas.forEach((s) => {
      s.cobros = r2(s.cobros); s.pagos = r2(s.pagos); s.estimado = r2(s.estimado);
      s.neto = r2(s.cobros - s.pagos);
      acumulado = r2(acumulado + s.neto);
      s.saldo = acumulado;
      if (s.saldo < minimo.saldo) minimo = { saldo: s.saldo, semana: s.desde };
    });
    return { saldoInicial: inicial, semanas, saldoFinal: acumulado, minimo };
  }

  /* ======================================================================
     Personal y haberes
     ====================================================================== */
  function antiguedad(ingreso, hasta = fechas.hoy()) {
    if (!ingreso) return { anios: 0, meses: 0, texto: '—' };
    const a = fechas.parse(ingreso), b = fechas.parse(hasta);
    let meses = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (b.getDate() < a.getDate()) meses--;
    meses = Math.max(0, meses);
    const anios = Math.floor(meses / 12), resto = meses % 12;
    const texto = anios ? `${anios} ${anios === 1 ? 'año' : 'años'}${resto ? ` y ${resto} ${resto === 1 ? 'mes' : 'meses'}` : ''}` : `${resto} ${resto === 1 ? 'mes' : 'meses'}`;
    return { anios, meses, texto };
  }

  /** Días de vacaciones del año según la antigüedad al 31/12 (LCT, art. 150). */
  /** Días de vacaciones del año según la antigüedad al 31/12 (escala del convenio o la de la LCT, art. 150). */
  function diasVacaciones(ingreso, anio, escala) {
    if (!ingreso) return 0;
    const ant = antiguedad(ingreso, `${anio}-12-31`);
    if (ant.meses < 6) return null; // menos de 6 meses: 1 día cada 20 trabajados (art. 153)
    const tramos = (escala && escala.length ? escala : [{ desdeAnios: 0, dias: 14 }, { desdeAnios: 5, dias: 21 }, { desdeAnios: 10, dias: 28 }, { desdeAnios: 20, dias: 35 }])
      .slice().sort((a, b) => num(b.desdeAnios) - num(a.desdeAnios));
    const t = tramos.find((x) => ant.anios >= num(x.desdeAnios));
    return t ? num(t.dias) : num(tramos[tramos.length - 1].dias);
  }

  /* ---------- Vacaciones por sector ---------- */
  const sectorDe = (db, p) => (p && p.sector) || unidadNombre(db, p && p.area);
  const vacacionesDe = (p) => (p.licencias || []).map((l, i) => Object.assign({ _i: i }, l)).filter((l) => l.tipo === 'Vacaciones');
  /**
   * ¿Las vacaciones propuestas se superponen con las de otras personas del mismo sector?
   * Hay choque si algún día ya hay «max» personas del sector de vacaciones.
   */
  function choquesVacaciones(db, { personalId, desde, hasta }, max = 1) {
    const p = L(db, 'personal').find((x) => x.id === personalId);
    if (!p || !desde) return { sector: '', choca: false, dias: [], con: [] };
    hasta = hasta || desde;
    const sector = sectorDe(db, p);
    const solapadas = [];
    L(db, 'personal').filter((o) => o.id !== personalId && sectorDe(db, o) === sector && (!o.egreso || o.egreso >= desde)).forEach((o) => {
      vacacionesDe(o).forEach((v) => {
        const vh = v.hasta || v.desde;
        if (v.desde <= hasta && vh >= desde) solapadas.push({ personalId: o.id, nombre: `${o.nombre} ${o.apellido}`, desde: v.desde, hasta: vh });
      });
    });
    const dias = [];
    for (let d = desde, n = 0; d <= hasta && n < 400; d = fechas.sumarDias(d, 1), n++) {
      if (solapadas.filter((s) => s.desde <= d && s.hasta >= d).length >= max) dias.push(d);
    }
    const con = solapadas.filter((s) => dias.some((d) => s.desde <= d && s.hasta >= d));
    return { sector, max, choca: dias.length > 0, dias, con };
  }

  /** Período vacacional de una licencia: las de enero a abril corresponden al año anterior (LCT, art. 154). */
  const periodoVacaciones = (l) => (l.periodo ? String(l.periodo) : (Number(String(l.desde || '').slice(5, 7)) <= 4 ? String(Number(String(l.desde).slice(0, 4)) - 1) : String(l.desde || '').slice(0, 4)));
  function diasTomados(p, anio, tipo = 'Vacaciones') {
    return sum((p.licencias || []).filter((l) => l.tipo === tipo && (tipo === 'Vacaciones' ? periodoVacaciones(l) : String(l.desde || '').slice(0, 4)) === String(anio)), (l) => l.dias);
  }

  /* ---------- Ausencias del personal ---------- */
  /** Días de una ausencia (corridos, con el día de inicio y el de fin incluidos). */
  const diasAusencia = (a) => num(a.dias) || (a.desde ? fechas.dias(a.desde, a.hasta || a.desde) + 1 : 0);
  /** Ausencias de una persona o de todo el personal en un año (o todas si anio es vacío). */
  function resumenAusencias(lista, anio) {
    const sel = (lista || []).filter((a) => !anio || String(a.desde || '').slice(0, 4) === String(anio));
    const porTipo = {};
    sel.forEach((a) => { porTipo[a.tipo || 'Otra'] = (porTipo[a.tipo || 'Otra'] || 0) + diasAusencia(a); });
    const just = sel.filter((a) => a.justificada);
    return {
      ausencias: sel.length,
      dias: sum(sel, diasAusencia),
      justificadas: just.length,
      diasJustificados: sum(just, diasAusencia),
      sinJustificar: sel.length - just.length,
      diasSinJustificar: sum(sel.filter((a) => !a.justificada), diasAusencia),
      conCertificado: sel.filter((a) => a.certificadoId || a.conCertificado).length,
      porTipo
    };
  }
  /** Ausencia vigente en una fecha (o null). */
  const ausenteEn = (lista, personalId, dia) => (lista || []).find((a) => a.personalId === personalId && a.desde <= dia && (a.hasta || a.desde) >= dia) || null;

  /** Aportes, neto, contribuciones y costo total de un recibo. */
  function calcularHaberes({ bruto = 0, noRemunerativo = 0, sindicato = true } = {}, tasas = {}) {
    const t = Object.assign({ jubilacion: 11, ley19032: 3, obraSocial: 3, sindicato: 2, contribuciones: 18, contribucionesOS: 6, art: 2.5 }, tasas);
    const b = num(bruto), nr = num(noRemunerativo);
    const ap = {
      jubilacion: r2((b * t.jubilacion) / 100),
      ley19032: r2((b * t.ley19032) / 100),
      obraSocial: r2((b * t.obraSocial) / 100),
      sindicato: sindicato ? r2(((b + nr) * t.sindicato) / 100) : 0
    };
    ap.total = r2(ap.jubilacion + ap.ley19032 + ap.obraSocial + ap.sindicato);
    const co = {
      seguridadSocial: r2((b * t.contribuciones) / 100),
      obraSocial: r2((b * t.contribucionesOS) / 100),
      art: r2(((b + nr) * t.art) / 100)
    };
    co.total = r2(co.seguridadSocial + co.obraSocial + co.art);
    const neto = r2(b + nr - ap.total);
    return { bruto: r2(b), noRemunerativo: r2(nr), aportes: ap, neto, contribuciones: co, costoTotal: r2(b + nr + co.total) };
  }

  function resumenPersonal(db, hoy = fechas.hoy()) {
    const activos = L(db, 'personal').filter((p) => !p.egreso || p.egreso > hoy);
    const porArea = {}, porModalidad = {};
    activos.forEach((p) => {
      porArea[p.area || 'general'] = (porArea[p.area || 'general'] || 0) + 1;
      porModalidad[p.modalidad || 'Sin dato'] = (porModalidad[p.modalidad || 'Sin dato'] || 0) + 1;
    });
    const tasas = cfg(db).haberes;
    const costoMensual = sum(activos.filter((p) => !/monotributo|honorarios/i.test(p.modalidad || '')), (p) => calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas).costoTotal)
      + sum(activos.filter((p) => /monotributo|honorarios/i.test(p.modalidad || '')), (p) => p.basico);
    const diasAlerta = num((cfg(db).alertas || {}).diasMatricula) || 60;
    const matriculas = activos
      .filter((p) => p.matriculaVence && p.matriculaVence <= fechas.sumarDias(hoy, diasAlerta))
      .map((p) => ({ id: p.id, nombre: `${p.apellido}, ${p.nombre}`, matricula: p.matricula, vence: p.matriculaVence, vencida: p.matriculaVence < hoy }));
    const enLicencia = activos.filter((p) => (p.licencias || []).some((l) => l.desde <= hoy && (l.hasta || l.desde) >= hoy));
    const recibos = L(db, 'recibos');
    const sinFirmar = recibos.filter((r) => !r.firmado && r.periodo >= fechas.sumarMeses(fechas.periodo(hoy), -3)).length;
    return {
      activos: activos.length,
      bajas: L(db, 'personal').length - activos.length,
      porArea,
      porModalidad,
      costoMensualEstimado: r2(costoMensual),
      antiguedadPromedioAnios: activos.length ? r2(sum(activos, (p) => antiguedad(p.ingreso, hoy).meses) / activos.length / 12) : 0,
      matriculasPorVencer: matriculas,
      enLicencia: enLicencia.map((p) => `${p.apellido}, ${p.nombre}`),
      recibosSinFirmar: sinFirmar
    };
  }

  /** Arma los gastos (devengado) de los haberes de un período a partir de los recibos. */
  function asientosHaberes(db, periodo) {
    const recibos = L(db, 'recibos').filter((r) => r.periodo === periodo);
    if (!recibos.length) return [];
    const h = cfg(db).haberes || {};
    const sig = fechas.sumarMeses(periodo, 1);
    const neto = r2(sum(recibos, (r) => r.neto));
    const cargas = r2(sum(recibos, (r) => num(r.aportes) + num(r.contribuciones)));
    const unidadMayor = (() => {
      const c = {};
      recibos.forEach((r) => { const p = L(db, 'personal').find((x) => x.id === r.personalId); const u = (p && p.area) || 'general'; c[u] = (c[u] || 0) + num(r.costoTotal); });
      return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || 'general';
    })();
    return [
      { origen: 'haberes', periodo, fecha: fechas.ultimoDia(periodo), vencimiento: fechas.diaDelPeriodo(sig, h.diaPago || 4), tipoComprobante: 'Sin comprobante', proveedorId: null, nombre: `Haberes netos ${fechas.etiqueta(periodo)}`, categoriaId: 'remuneraciones', naturaleza: 'fijo', unidad: unidadMayor, neto, iva: 0, percepciones: 0, total: neto, detalle: `${recibos.length} recibos de haberes` },
      { origen: 'cargas', periodo, fecha: fechas.ultimoDia(periodo), vencimiento: fechas.diaDelPeriodo(sig, h.diaVencimientoF931 || 10), tipoComprobante: 'Boleta / liquidación de impuestos', proveedorId: null, nombre: `Cargas sociales F.931 ${fechas.etiqueta(periodo)}`, categoriaId: 'cargas', naturaleza: 'fijo', unidad: unidadMayor, neto: cargas, iva: 0, percepciones: 0, total: cargas, detalle: 'Aportes retenidos + contribuciones a cargo de la empresa' }
    ];
  }

  /* ======================================================================
     Afiliados, planes y cuotas
     ====================================================================== */
  function precioPlan(plan, edad) {
    if (!plan) return 0;
    const franjas = plan.precios || [];
    const f = franjas.find((x) => edad != null && edad >= num(x.desde) && edad <= (x.hasta === '' || x.hasta == null ? 200 : num(x.hasta)));
    return num(f ? f.precio : plan.precioBase);
  }

  /** Cuota mensual de un afiliado: suma por integrante según la franja de edad, con bonificación. */
  function cuotaAfiliado(db, a, fecha = fechas.hoy()) {
    if (num(a.cuotaFija) > 0) return { total: r2(a.cuotaFija), bruto: r2(a.cuotaFija), bonificacion: 0, detalle: [{ nombre: 'Cuota pactada', precio: r2(a.cuotaFija) }], capitas: capitasDe(a) };
    const plan = L(db, 'planes').find((p) => p.id === a.planId);
    const personas = [{ nombre: `${a.nombre} ${a.apellido}`.trim(), nacimiento: a.nacimiento, vinculo: 'Titular' }].concat(a.integrantes || []);
    const detalle = personas.map((x) => {
      const edad = fechas.edad(x.nacimiento, fecha);
      return { nombre: x.nombre, vinculo: x.vinculo, edad, precio: r2(precioPlan(plan, edad)) };
    });
    const bruto = sum(detalle, (d) => d.precio);
    const bonif = r2((bruto * num(a.bonificacion)) / 100);
    return { total: r2(bruto - bonif), bruto: r2(bruto), bonificacion: bonif, detalle, capitas: personas.length };
  }

  /** Cápitas cubiertas: titular + integrantes, o las contratadas en un plan corporativo. */
  const capitasDe = (a) => (num(a.capitas) > 0 ? num(a.capitas) : 1 + (a.integrantes || []).length);
  const activoAfiliado = (a, fecha) => a.alta && a.alta <= fecha && (!a.baja || a.baja > fecha) && a.estado !== 'baja';

  function resumenComercial(db, periodo = fechas.periodo(), hoy = fechas.hoy()) {
    const ini = `${periodo}-01`, fin = fechas.ultimoDia(periodo);
    const afil = L(db, 'afiliados');
    const activos = afil.filter((a) => activoAfiliado(a, fin < hoy ? fin : hoy));
    const activosInicio = afil.filter((a) => a.alta && a.alta < ini && (!a.baja || a.baja >= ini));
    const altas = afil.filter((a) => a.alta >= ini && a.alta <= fin);
    const bajas = afil.filter((a) => a.baja && a.baja >= ini && a.baja <= fin);
    const capitas = sum(activos, capitasDe);
    const facturacion = sum(activos.filter((a) => a.estado !== 'suspendido'), (a) => cuotaAfiliado(db, a, fin).total);
    const porPlan = {};
    activos.forEach((a) => {
      const p = (L(db, 'planes').find((x) => x.id === a.planId) || {}).nombre || 'Sin plan';
      const o = (porPlan[p] = porPlan[p] || { afiliados: 0, capitas: 0 });
      o.afiliados += 1; o.capitas += capitasDe(a);
    });
    const motivos = {};
    bajas.forEach((a) => (motivos[a.motivoBaja || 'Sin dato'] = (motivos[a.motivoBaja || 'Sin dato'] || 0) + 1));
    return {
      periodo,
      afiliadosActivos: activos.length,
      suspendidos: activos.filter((a) => a.estado === 'suspendido').length,
      capitas,
      altas: altas.length,
      capitasAlta: sum(altas, capitasDe),
      bajas: bajas.length,
      tasaBajasPct: activosInicio.length ? r2((bajas.length / activosInicio.length) * 100) : null,
      motivosBaja: motivos,
      facturacionMensualEstimada: r2(facturacion),
      cuotaPromedioPorCapita: capitas ? r2(facturacion / capitas) : 0,
      porPlan,
      embudo: embudo(db, periodo)
    };
  }

  /* ======================================================================
     CRM
     ====================================================================== */
  const ETAPAS_PROB = { nuevo: 10, contactado: 25, cotizado: 50, negociacion: 75, ganado: 100, perdido: 0 };

  function embudo(db, periodo = fechas.periodo()) {
    const ops = L(db, 'oportunidades');
    const etapas = {};
    ops.forEach((o) => {
      const e = (etapas[o.etapa] = etapas[o.etapa] || { cantidad: 0, valorMensual: 0, ponderado: 0, capitas: 0 });
      e.cantidad += 1;
      e.valorMensual = r2(e.valorMensual + num(o.valorMensual));
      e.capitas += num(o.capitas) || 1;
      e.ponderado = r2(e.ponderado + (num(o.valorMensual) * (o.probabilidad != null ? num(o.probabilidad) : ETAPAS_PROB[o.etapa] || 0)) / 100);
    });
    const cerradas = ops.filter((o) => o.cerradaEn && fechas.dia(o.cerradaEn).slice(0, 7) === periodo);
    const ganadas = cerradas.filter((o) => o.etapa === 'ganado');
    const perdidas = cerradas.filter((o) => o.etapa === 'perdido');
    const abiertas = ops.filter((o) => o.etapa !== 'ganado' && o.etapa !== 'perdido');
    const porVendedor = {};
    ganadas.forEach((o) => {
      const v = (porVendedor[o.vendedorId || 'sin-asignar'] = porVendedor[o.vendedorId || 'sin-asignar'] || { ganadas: 0, capitas: 0, valorMensual: 0 });
      v.ganadas += 1; v.capitas += num(o.capitas) || 1; v.valorMensual = r2(v.valorMensual + num(o.valorMensual));
    });
    const ciclos = L(db, 'oportunidades').filter((o) => o.etapa === 'ganado' && o.cerradaEn && o.creadoEn).map((o) => fechas.dias(fechas.dia(o.creadoEn), fechas.dia(o.cerradaEn)));
    return {
      etapas,
      abiertas: abiertas.length,
      pipelineMensual: r2(sum(abiertas, (o) => o.valorMensual)),
      pipelinePonderado: r2(sum(abiertas, (o) => (num(o.valorMensual) * (o.probabilidad != null ? num(o.probabilidad) : ETAPAS_PROB[o.etapa] || 0)) / 100)),
      ganadasMes: ganadas.length,
      perdidasMes: perdidas.length,
      conversionPct: ganadas.length + perdidas.length ? r2((ganadas.length / (ganadas.length + perdidas.length)) * 100) : null,
      cicloPromedioDias: ciclos.length ? Math.round(sum(ciclos, (x) => x) / ciclos.length) : null,
      porVendedor,
      sinSeguimiento: abiertas.filter((o) => !o.proximaFecha || o.proximaFecha < fechas.hoy()).length
    };
  }

  /* ======================================================================
     Generadores (devuelven registros listos para insertar)
     ====================================================================== */
  function cuotasPorGenerar(db, periodo) {
    const c = cfg(db).cobranza || {};
    const fin = fechas.ultimoDia(periodo);
    const ya = new Set(L(db, 'ventas').filter((v) => v.origen === 'cuotas' && periodoDe(v) === periodo).map((v) => v.terceroId));
    return L(db, 'afiliados')
      .filter((a) => activoAfiliado(a, fin) && a.estado !== 'suspendido' && !ya.has(a.id))
      .map((a) => {
        const cuota = cuotaAfiliado(db, a, fin);
        const plan = L(db, 'planes').find((p) => p.id === a.planId) || {};
        const alic = plan.iva != null && plan.iva !== '' ? num(plan.iva) : num(c.ivaCuotas);
        const neto = r2(cuota.total / (1 + alic / 100));
        return {
          origen: 'cuotas', periodo, fecha: `${periodo}-01`, vencimiento: fechas.diaDelPeriodo(periodo, c.diaVencimiento || 10),
          terceroTipo: 'afiliado', terceroId: a.id, nombre: `${a.apellido}, ${a.nombre}`,
          concepto: `Cuota ${fechas.etiqueta(periodo)} · ${plan.nombre || 'plan'} · ${cuota.capitas} ${cuota.capitas === 1 ? 'cápita' : 'cápitas'}`,
          categoriaId: a.empresa ? 'planes-corporativos' : 'cuotas', unidad: 'prepaga', tipoComprobante: 'Factura B',
          neto, iva: r2(cuota.total - neto), percepciones: 0, total: cuota.total, medio: a.medioPago || ''
        };
      })
      .filter((v) => v.total > 0);
  }

  function alquileresPorGenerar(db, periodo) {
    const fin = fechas.ultimoDia(periodo), ini = `${periodo}-01`;
    const ya = new Set(L(db, 'ventas').filter((v) => v.origen === 'consultorios' && periodoDe(v) === periodo).map((v) => v.terceroId));
    return L(db, 'profesionales')
      .filter((p) => p.activo !== false && (!p.desde || p.desde <= fin) && (!p.hasta || p.hasta >= ini) && !ya.has(p.id) && p.modalidad !== 'porcentaje')
      .map((p) => {
        const total = p.modalidad === 'modulo' ? r2(num(p.modulosMes) * num(p.precioModulo)) : r2(num(p.monto));
        const ri = (cfg(db).empresa || {}).condicionIva === 'Responsable Inscripto';
        const neto = ri ? r2(total / 1.21) : total;
        return {
          origen: 'consultorios', periodo, fecha: `${periodo}-01`, vencimiento: fechas.diaDelPeriodo(periodo, p.diaVencimiento || 10),
          terceroTipo: 'profesional', terceroId: p.id, nombre: p.nombre,
          concepto: `${p.modalidad === 'modulo' ? `${num(p.modulosMes)} módulos` : 'Alquiler y administración'} de consultorio · ${fechas.etiqueta(periodo)}`,
          categoriaId: 'consultorios', unidad: 'consultorios', tipoComprobante: ri ? (p.condicionIva === 'Responsable Inscripto' ? 'Factura A' : 'Factura B') : 'Factura C',
          neto, iva: r2(total - neto), percepciones: 0, total, medio: ''
        };
      })
      .filter((v) => v.total > 0);
  }

  function recurrentesPorGenerar(db, periodo) {
    const ya = new Set(L(db, 'gastos').filter((g) => g.recurrenteId && periodoDe(g) === periodo).map((g) => g.recurrenteId));
    return L(db, 'recurrentes')
      .filter((r) => r.activo !== false && !ya.has(r.id) && (!r.desde || r.desde <= periodo) && (!r.hasta || r.hasta >= periodo))
      .map((r) => {
        const total = r2(num(r.importe));
        const ivaPct = num(r.iva);
        const neto = ivaPct ? r2(total / (1 + ivaPct / 100)) : total;
        return {
          origen: 'recurrente', recurrenteId: r.id, periodo, fecha: `${periodo}-01`, vencimiento: fechas.diaDelPeriodo(periodo, r.diaVencimiento || 10),
          proveedorId: r.proveedorId || null, nombre: r.nombre, tipoComprobante: r.tipoComprobante || 'Factura B',
          categoriaId: r.categoriaId, naturaleza: r.naturaleza || null, unidad: r.unidad || 'general',
          neto, iva: r2(total - neto), percepciones: 0, total, detalle: 'Generado desde gastos recurrentes (importe estimado: verificalo con la factura)', estimado: true
        };
      });
  }

  /* ======================================================================
     Alertas para el tablero y el asistente
     ====================================================================== */
  function alertas(db, hoy = fechas.hoy()) {
    const out = [];
    const a = cfg(db).alertas || {};
    const p = fechas.periodo(hoy);
    const money = (n) => `$ ${Math.round(n).toLocaleString('es-AR')}`;
    if (db.gastos) {
      const pp = porPagar(db, hoy);
      if (pp.vencido > 0) out.push({ nivel: 'alta', modulo: 'finanzas', ruta: 'gastos', texto: `Pagos vencidos por ${money(pp.vencido)} (${pp.items.filter((x) => x.estado.estado === 'vencido').length} comprobantes).` });
      const prox = pp.items.filter((x) => x.estado.estado !== 'vencido' && (x.g.vencimiento || '') <= fechas.sumarDias(hoy, num(a.diasVencimiento) || 7));
      if (prox.length) out.push({ nivel: 'media', modulo: 'finanzas', ruta: 'vencimientos', texto: `${prox.length} pagos vencen en los próximos ${num(a.diasVencimiento) || 7} días por ${money(sum(prox, (x) => x.estado.saldo))}.` });
      const rec = recurrentesPorGenerar(db, p);
      if (rec.length) out.push({ nivel: 'media', modulo: 'finanzas', ruta: 'fijos', texto: `Hay ${rec.length} gastos fijos recurrentes de ${fechas.etiqueta(p)} sin registrar.` });
    }
    if (db.ventas) {
      const pc = porCobrar(db, hoy);
      if (pc.vencido > 0) out.push({ nivel: 'alta', modulo: 'finanzas', ruta: 'ventas', texto: `Cobranzas vencidas por ${money(pc.vencido)} de ${pc.morosos.length} deudores.` });
      if (db.afiliados && cuotasPorGenerar(db, p).length && L(db, 'ventas').some((v) => v.origen === 'cuotas')) out.push({ nivel: 'media', modulo: 'finanzas', ruta: 'ventas', texto: `Faltan generar ${cuotasPorGenerar(db, p).length} cuotas de afiliados de ${fechas.etiqueta(p)}.` });
    }
    if (db.movimientos && db.cuentas) {
      const f = flujoProyectado(db, { dias: 60, hoy });
      if (f.minimo.semana && f.minimo.saldo < num(a.saldoMinimo)) out.push({ nivel: 'alta', modulo: 'finanzas', ruta: 'reportes-flujo', texto: `El flujo proyectado cae a ${money(f.minimo.saldo)} la semana del ${f.minimo.semana.split('-').reverse().join('/')}.` });
    }
    if (db.gastos && db.ventas) {
      const prev = resumenPeriodo(db, fechas.sumarMeses(p, -1));
      if (prev.siniestralidadPct != null && prev.siniestralidadPct > (num(a.siniestralidadMax) || 85)) out.push({ nivel: 'alta', modulo: 'finanzas', ruta: 'reportes', texto: `Siniestralidad de ${fechas.etiqueta(prev.periodo)}: ${prev.siniestralidadPct}% (máximo recomendado ${num(a.siniestralidadMax) || 85}%).` });
      const excedidas = presupuestoVsReal(db, p).filter((x) => x.usoPct != null && x.usoPct > 100);
      if (excedidas.length) out.push({ nivel: 'media', modulo: 'finanzas', ruta: 'fijos-presupuesto', texto: `${excedidas.length} categorías superan el presupuesto del mes: ${excedidas.slice(0, 3).map((x) => x.nombre).join(', ')}.` });
    }
    if (db.personal) {
      const rp = resumenPersonal(db, hoy);
      rp.matriculasPorVencer.forEach((m) => out.push({ nivel: m.vencida ? 'alta' : 'media', modulo: 'personal', ruta: 'personal', texto: `Matrícula de ${m.nombre} ${m.vencida ? 'vencida' : 'vence'} el ${m.vence.split('-').reverse().join('/')}.` }));
      const revisar = L(db, 'ausencias').filter((x) => x.revisar).length;
      if (revisar) out.push({ nivel: 'media', modulo: 'personal', ruta: 'personal', texto: `${revisar} ${revisar === 1 ? 'certificado médico leído con IA tiene' : 'certificados médicos leídos con IA tienen'} datos para revisar.` });
      if (db.recibos) {
        const prev = fechas.sumarMeses(p, -1);
        const activos = L(db, 'personal').filter((x) => x.ingreso <= fechas.ultimoDia(prev) && (!x.egreso || x.egreso > `${prev}-01`) && !/monotributo|honorarios/i.test(x.modalidad || ''));
        const faltan = activos.filter((x) => !L(db, 'recibos').some((r) => r.personalId === x.id && r.periodo === prev && r.tipo === 'Mensual'));
        if (faltan.length) out.push({ nivel: 'media', modulo: 'personal', ruta: 'haberes', texto: `Faltan ${faltan.length} recibos de haberes de ${fechas.etiqueta(prev)}.` });
        if (db.gastos && L(db, 'recibos').some((r) => r.periodo === prev) && !L(db, 'gastos').some((g) => g.origen === 'haberes' && g.periodo === prev)) out.push({ nivel: 'media', modulo: 'finanzas', ruta: 'haberes', texto: `Los haberes de ${fechas.etiqueta(prev)} no están contabilizados en gastos.` });
      }
    }
    if (db.profesionales) {
      L(db, 'profesionales').filter((x) => x.activo !== false && x.hasta && x.hasta >= hoy && x.hasta <= fechas.sumarDias(hoy, 45)).forEach((x) => out.push({ nivel: 'media', modulo: 'comercial', ruta: 'consultorios', texto: `El contrato de consultorio de ${x.nombre} vence el ${x.hasta.split('-').reverse().join('/')}.` }));
    }
    if (db.oportunidades) {
      const sin = L(db, 'oportunidades').filter((o) => o.etapa !== 'ganado' && o.etapa !== 'perdido' && o.proximaFecha && o.proximaFecha < hoy);
      if (sin.length) out.push({ nivel: 'media', modulo: 'comercial', ruta: 'crm', texto: `${sin.length} oportunidades con seguimiento atrasado.` });
    }
    const tareas = L(db, 'tareas').filter((t) => !t.hecha && t.fecha && t.fecha < hoy);
    if (tareas.length) out.push({ nivel: 'media', modulo: null, ruta: 'vencimientos', texto: `${tareas.length} tareas vencidas sin completar.` });
    return out.sort((x, y) => (x.nivel === y.nivel ? 0 : x.nivel === 'alta' ? -1 : 1));
  }

  return {
    fechas,
    r2,
    TRAMOS,
    categoria,
    categoriaNombre,
    unidadNombre,
    discriminaIva,
    esNotaCredito,
    naturaleza,
    periodoDe,
    importeEconomico,
    indexarAplicaciones,
    estadoGasto,
    estadoVenta,
    porPagar,
    porCobrar,
    resumenPeriodo,
    serie,
    matrizGastos,
    presupuestoVsReal,
    simular,
    saldos,
    flujoProyectado,
    antiguedad,
    diasVacaciones,
    diasTomados,
    periodoVacaciones,
    sectorDe,
    vacacionesDe,
    choquesVacaciones,
    calcularHaberes,
    diasAusencia,
    resumenAusencias,
    ausenteEn,
    resumenPersonal,
    asientosHaberes,
    precioPlan,
    cuotaAfiliado,
    capitasDe,
    activoAfiliado,
    resumenComercial,
    embudo,
    cuotasPorGenerar,
    alquileresPorGenerar,
    recurrentesPorGenerar,
    alertas
  };
});
