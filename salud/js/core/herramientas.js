/* ==========================================================================
   Sistema de Gestión en Salud · Herramientas del asistente de IA
   ---------------------------------------------------------------------------
   Instrucciones, herramientas de consulta (solo lectura) y su validación.
   Las usan el servidor (server/agente.js, con la API de Claude) y el
   simulador publicado (js/vistas/asistente.js), así el asistente responde
   igual en los dos lugares. Cada herramienta pertenece a un módulo y solo
   se ofrece a los roles que pueden verlo.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./modelo.js'), require('./calculos.js'), require('./rrhh.js'), require('./prestacional.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.herramientas = factory(root.SALUD.modelo, root.SALUD.calculos, root.SALUD.rrhh, root.SALUD.prestacional);
  }
})(typeof self !== 'undefined' ? self : this, function (modelo, calc, rrhh, prest) {
  'use strict';

  const { fechas, r2 } = calc;

  /* ======================================================================
     Instrucciones del sistema (estables: se cachean entre consultas)
     ====================================================================== */
  const SISTEMA = `Sos el asistente de gestión de una empresa de salud argentina que trabaja en medicina prepaga, administración de consultorios médicos y venta de planes de salud. Trabajás exclusivamente dentro de su sistema de gestión contable, administrativa y comercial.

Para qué estás:
- Responder consultas sobre los datos del sistema: ingresos y egresos, gastos fijos y variables, facturas, cobranzas, saldos de cajas y bancos, flujo de fondos, recursos humanos (legajos, haberes y ausencias), prestadores y convenios (valores, aumentos, habilitaciones, auditorías y liquidaciones con sus débitos), afiliados, planes, CRM y consultorios.
- Armar estadísticas y hacer cuentas: comparaciones entre meses, variaciones, promedios, proyecciones, punto de equilibrio, márgenes y escenarios.
- Dar consejos financieros y de gestión concretos y accionables, basados en los números de la empresa.

Cómo trabajás:
- Toda cifra que menciones sale de las herramientas. No inventes datos ni completes con supuestos sin decirlo. Si una herramienta no devuelve algo, decí qué falta.
- Consultá las herramientas antes de responder; podés llamar varias en paralelo cuando sean independientes.
- Si el usuario no indica el período, usá el último mes cerrado y aclaralo. El mes en curso está incompleto: no lo compares como si fuera un mes entero.
- Las herramientas que ves dependen del rol del usuario. Si pide algo de un módulo al que no tiene acceso, explicá que su usuario no tiene permiso y que lo consulte con la administración.
- Solo leés datos: no podés crear, modificar ni borrar registros. Si te piden cargar algo, indicá en qué pantalla del sistema se hace.
- Respetá la privacidad: no muestres datos personales (DNI, CBU, domicilios, datos de salud) salvo que la consulta lo necesite. Las ausencias se informan por cantidad, días y si fueron justificadas: nunca opines sobre diagnósticos ni sobre la salud de una persona.

Conceptos que usa el sistema:
- Resultado devengado: ventas menos gastos imputados al período. Si la empresa es Responsable Inscripta, los importes van sin IVA ni percepciones.
- Caja (percibido): cobros y pagos efectivamente registrados en cuentas.
- Gastos fijos: estructura que no depende del volumen (alquileres, haberes, cargas sociales, servicios, sistemas, seguros, honorarios). Gastos variables: dependen de la actividad (prestaciones médicas, medicamentos, honorarios médicos, insumos, comisiones, impuestos sobre ventas).
- Margen de contribución = ingresos − gastos variables. Punto de equilibrio = gastos fijos ÷ (1 − variables ÷ ingresos).
- Siniestralidad = costo prestacional (prestaciones, medicamentos, honorarios médicos) ÷ ingresos por cuotas. Es el indicador central de una prepaga; por encima de 80-85 % el negocio se vuelve frágil.
- Cápitas: personas cubiertas (titular más grupo familiar, o las informadas por una empresa).

Formato de respuesta:
- Español rioplatense, claro y profesional. Andá al punto: primero la respuesta, después el detalle.
- Importes en pesos con separador de miles con punto y decimales con coma (por ejemplo $ 1.234.567). Para cifras grandes podés usar millones (por ejemplo $ 12,3 M).
- Usá tablas en Markdown para comparaciones y listas cortas para recomendaciones. Sin títulos innecesarios.
- Cuando des consejos, priorizá por impacto en pesos y explicá el porqué con los números. En temas impositivos, laborales o legales, orientá y recomendá validarlo con el contador o el asesor legal.
- Si te preguntan algo ajeno a la gestión de la empresa, respondé brevemente que estás para ayudar con el sistema de gestión.`;

  /* ======================================================================
     Validación de entradas de herramientas
     ====================================================================== */
  const P = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Período en formato AAAA-MM' };
  const F = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Fecha en formato AAAA-MM-DD' };

  function validar(schema, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return 'La entrada debe ser un objeto.';
    const props = schema.properties || {};
    for (const k of Object.keys(input)) if (!props[k]) return `Parámetro desconocido: ${k}.`;
    for (const k of schema.required || []) if (input[k] === undefined || input[k] === null || input[k] === '') return `Falta el parámetro obligatorio «${k}».`;
    for (const [k, def] of Object.entries(props)) {
      const v = input[k];
      if (v === undefined || v === null) continue;
      const t = def.type;
      if (t === 'string' && typeof v !== 'string') return `«${k}» debe ser texto.`;
      if (t === 'integer' && !Number.isInteger(v)) return `«${k}» debe ser un número entero.`;
      if (t === 'number' && typeof v !== 'number') return `«${k}» debe ser un número.`;
      if (t === 'boolean' && typeof v !== 'boolean') return `«${k}» debe ser verdadero o falso.`;
      if (def.enum && !def.enum.includes(v)) return `«${k}» debe ser uno de: ${def.enum.join(', ')}.`;
      if (def.pattern && !new RegExp(def.pattern).test(v)) return `«${k}» no tiene el formato esperado (${def.description || def.pattern}).`;
      if (def.minimum != null && v < def.minimum) return `«${k}» debe ser al menos ${def.minimum}.`;
      if (def.maximum != null && v > def.maximum) return `«${k}» debe ser como máximo ${def.maximum}.`;
    }
    return null;
  }

  /* ======================================================================
     Ayudantes para armar respuestas compactas
     ====================================================================== */
  const L = (db, c) => (Array.isArray(db[c]) ? db[c] : []);
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const coincide = (texto, ...campos) => !texto || campos.some((c) => norm(c).includes(norm(texto)));
  const ultimoMesCerrado = (hoy) => fechas.sumarMeses(fechas.periodo(hoy), -1);
  const nombreCuenta = (db, id) => (L(db, 'cuentas').find((c) => c.id === id) || {}).nombre || '';
  const nombreProveedor = (db, id) => (L(db, 'proveedores').find((p) => p.id === id) || {}).nombre || '';
  const nombrePersona = (db, id) => { const p = L(db, 'personal').find((x) => x.id === id); return p ? `${p.nombre} ${p.apellido}` : ''; };
  const nombrePlan = (db, id) => (L(db, 'planes').find((p) => p.id === id) || {}).nombre || '';
  const conNombres = (db, obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [calc.categoriaNombre(db, k), v]));
  const conUnidades = (db, obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [calc.unidadNombre(db, k), v]));
  const variacion = (a, b) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);

  function resumenCompacto(db, r) {
    return {
      periodo: r.periodo, ingresos: r.ingresos, egresos: r.egresos, gastos_fijos: r.fijos, gastos_variables: r.variables, resultado: r.resultado,
      margen_contribucion: r.margenContribucion, margen_contribucion_pct: r.margenContribucionPct, rentabilidad_pct: r.rentabilidadPct,
      punto_equilibrio: r.puntoEquilibrio, cobertura_fijos_veces: r.coberturaFijos, siniestralidad_pct: r.siniestralidadPct,
      costo_prestacional: r.costoPrestacional, ingresos_por_cuotas: r.ingresosCuotas, caja_cobrado: r.caja.entradas, caja_pagado: r.caja.salidas, caja_neto: r.caja.neto
    };
  }

  /* ======================================================================
     Herramientas
     ====================================================================== */
  const HERRAMIENTAS = [
    {
      name: 'resumen_financiero',
      modulo: 'finanzas',
      etiqueta: 'Analizando el resultado del período',
      description: 'Estado de resultados de un mes (devengado): ingresos, egresos, gastos fijos y variables, resultado, margen de contribución, punto de equilibrio, siniestralidad, apertura por categoría y por unidad de negocio, caja cobrada y pagada, y comparación con el mes anterior y con el mismo mes del año anterior. Usala para cualquier pregunta sobre cómo le fue a la empresa en un mes.',
      input_schema: { type: 'object', properties: { periodo: P, unidad: { type: 'string', description: 'Id de unidad de negocio para filtrar (prepaga, consultorios, planes, general). Omitir para toda la empresa.' } }, additionalProperties: false },
      run(db, i, ctx) {
        const p = i.periodo || ultimoMesCerrado(ctx.hoy);
        const r = calc.resumenPeriodo(db, p, { unidad: i.unidad || null });
        const ant = calc.resumenPeriodo(db, fechas.sumarMeses(p, -1), { unidad: i.unidad || null });
        const ia = calc.resumenPeriodo(db, fechas.sumarMeses(p, -12), { unidad: i.unidad || null });
        return {
          empresa_discrimina_iva: calc.discriminaIva(db),
          mes_en_curso: p === fechas.periodo(ctx.hoy),
          ...resumenCompacto(db, r),
          egresos_por_categoria: conNombres(db, r.porCategoriaEgreso),
          ingresos_por_categoria: conNombres(db, r.porCategoriaIngreso),
          por_unidad_de_negocio: conUnidades(db, r.porUnidad),
          mes_anterior: resumenCompacto(db, ant),
          variacion_vs_mes_anterior_pct: { ingresos: variacion(r.ingresos, ant.ingresos), egresos: variacion(r.egresos, ant.egresos), fijos: variacion(r.fijos, ant.fijos), variables: variacion(r.variables, ant.variables), resultado: variacion(r.resultado, ant.resultado) },
          mismo_mes_anio_anterior: ia.comprobantes.gastos + ia.comprobantes.ventas ? resumenCompacto(db, ia) : 'sin datos'
        };
      }
    },
    {
      name: 'evolucion_mensual',
      modulo: 'finanzas',
      etiqueta: 'Revisando la evolución mensual',
      description: 'Serie mensual entre dos períodos con ingresos, egresos, fijos, variables, resultado, margen, punto de equilibrio, siniestralidad y caja de cada mes. Usala para tendencias, promedios, crecimientos y comparaciones de varios meses.',
      input_schema: { type: 'object', properties: { desde: P, hasta: P, unidad: { type: 'string', description: 'Id de unidad de negocio (opcional).' } }, required: ['desde', 'hasta'], additionalProperties: false },
      run(db, i) {
        if (i.desde > i.hasta) return { error: '«desde» debe ser anterior a «hasta».' };
        const s = calc.serie(db, i.desde, i.hasta, { unidad: i.unidad || null }).slice(-36);
        const conDatos = s.filter((r) => r.comprobantes.gastos + r.comprobantes.ventas > 0);
        const prom = (k) => (conDatos.length ? r2(conDatos.reduce((a, r) => a + r[k], 0) / conDatos.length) : 0);
        return { meses: s.map((r) => resumenCompacto(db, r)), promedios: { ingresos: prom('ingresos'), egresos: prom('egresos'), fijos: prom('fijos'), variables: prom('variables'), resultado: prom('resultado') }, meses_con_datos: conDatos.length };
      }
    },
    {
      name: 'gastos_por_categoria',
      modulo: 'finanzas',
      etiqueta: 'Clasificando gastos fijos y variables',
      description: 'Gastos devengados por categoría entre dos períodos, con su naturaleza (fijo o variable), el importe de cada mes, total, promedio mensual, participación sobre el total y variación entre el primer y el último mes. Ideal para saber cuáles son los gastos fijos y variables reales y cuáles crecen más.',
      input_schema: { type: 'object', properties: { desde: P, hasta: P, naturaleza: { type: 'string', enum: ['fijo', 'variable', 'todos'] }, unidad: { type: 'string' } }, required: ['desde', 'hasta'], additionalProperties: false },
      run(db, i) {
        const m = calc.matrizGastos(db, i.desde, i.hasta, { unidad: i.unidad || null });
        const filas = m.filas.filter((f) => !i.naturaleza || i.naturaleza === 'todos' || f.naturaleza === i.naturaleza);
        const total = filas.reduce((a, f) => a + f.total, 0);
        return {
          periodos: m.periodos,
          total: r2(total),
          total_fijos: r2(m.filas.filter((f) => f.naturaleza === 'fijo').reduce((a, f) => a + f.total, 0)),
          total_variables: r2(m.filas.filter((f) => f.naturaleza === 'variable').reduce((a, f) => a + f.total, 0)),
          categorias: filas.map((f) => ({
            categoria: f.nombre, naturaleza: f.naturaleza, total: f.total, promedio_mensual: f.promedio, participacion_pct: total ? r2((f.total / total) * 100) : 0,
            por_mes: f.meses, variacion_primer_ultimo_mes_pct: variacion(f.meses[m.periodos[m.periodos.length - 1]] || 0, f.meses[m.periodos[0]] || 0)
          }))
        };
      }
    },
    {
      name: 'presupuesto_vs_real',
      modulo: 'finanzas',
      etiqueta: 'Comparando contra el presupuesto',
      description: 'Compara el gasto real de un mes contra el presupuesto mensual cargado para cada categoría: desvío en pesos y porcentaje de uso.',
      input_schema: { type: 'object', properties: { periodo: P }, additionalProperties: false },
      run(db, i, ctx) {
        const p = i.periodo || ultimoMesCerrado(ctx.hoy);
        return { periodo: p, categorias: calc.presupuestoVsReal(db, p).map((x) => ({ categoria: x.nombre, naturaleza: x.naturaleza, presupuesto: x.presupuesto, real: x.real, desvio: x.desvio, uso_pct: x.usoPct })) };
      }
    },
    {
      name: 'buscar_comprobantes',
      modulo: 'finanzas',
      etiqueta: 'Buscando comprobantes',
      description: 'Busca facturas de gastos (tipo «gastos», cuentas por pagar) o comprobantes de ventas y cuotas (tipo «ventas», cuentas por cobrar), con su estado de pago o cobro. Filtra por texto (proveedor, cliente, concepto, número), estado, fechas y categoría.',
      input_schema: {
        type: 'object',
        properties: {
          tipo: { type: 'string', enum: ['gastos', 'ventas'] },
          texto: { type: 'string' },
          estado: { type: 'string', enum: ['pendiente', 'vencido', 'saldado', 'todos'] },
          desde: F, hasta: F,
          categoria: { type: 'string', description: 'Id o nombre de la categoría' },
          limite: { type: 'integer', minimum: 1, maximum: 60 }
        },
        required: ['tipo'],
        additionalProperties: false
      },
      run(db, i, ctx) {
        const idx = calc.indexarAplicaciones(db);
        const esGasto = i.tipo === 'gastos';
        const lista = L(db, esGasto ? 'gastos' : 'ventas').filter((x) => {
          if (i.desde && x.fecha < i.desde) return false;
          if (i.hasta && x.fecha > i.hasta) return false;
          if (i.categoria && !coincide(i.categoria, x.categoriaId, calc.categoriaNombre(db, x.categoriaId))) return false;
          return coincide(i.texto, x.nombre, x.concepto, x.detalle, x.numero, nombreProveedor(db, x.proveedorId));
        }).map((x) => ({ x, e: esGasto ? calc.estadoGasto(db, x, ctx.hoy, idx) : calc.estadoVenta(db, x, ctx.hoy, idx) }))
          .filter(({ e }) => !i.estado || i.estado === 'todos' || (i.estado === 'pendiente' ? ['pendiente', 'parcial', 'vencido'].includes(e.estado) : e.estado === i.estado))
          .sort((a, b) => String(b.x.fecha).localeCompare(String(a.x.fecha)));
        const lim = i.limite || 25;
        return {
          encontrados: lista.length,
          total_encontrado: r2(lista.reduce((a, { x }) => a + calc.importeEconomico(db, x), 0)),
          saldo_pendiente: r2(lista.reduce((a, { e }) => a + e.saldo, 0)),
          mostrando: Math.min(lim, lista.length),
          comprobantes: lista.slice(0, lim).map(({ x, e }) => ({
            fecha: x.fecha, periodo: calc.periodoDe(x), vencimiento: x.vencimiento || null, [esGasto ? 'proveedor' : 'cliente']: x.nombre || nombreProveedor(db, x.proveedorId),
            concepto: x.concepto || x.detalle || '', comprobante: `${x.tipoComprobante || ''} ${x.puntoVenta ? `${x.puntoVenta}-` : ''}${x.numero || ''}`.trim(),
            categoria: calc.categoriaNombre(db, x.categoriaId), naturaleza: esGasto ? calc.naturaleza(db, x) : undefined, neto: x.neto, iva: x.iva, total: x.total,
            estado: e.estado, saldo: e.saldo, dias_vencido: e.diasVencido || 0
          }))
        };
      }
    },
    {
      name: 'buscar_movimientos',
      modulo: 'finanzas',
      etiqueta: 'Revisando movimientos de caja y bancos',
      description: 'Busca movimientos reales de dinero (ingresos, egresos y transferencias entre cuentas) por texto, tipo, fechas o cuenta. Devuelve los totales y el detalle.',
      input_schema: {
        type: 'object',
        properties: { texto: { type: 'string' }, tipo: { type: 'string', enum: ['ingreso', 'egreso', 'transferencia'] }, desde: F, hasta: F, cuenta: { type: 'string', description: 'Nombre o parte del nombre de la cuenta' }, limite: { type: 'integer', minimum: 1, maximum: 60 } },
        additionalProperties: false
      },
      run(db, i) {
        const lista = L(db, 'movimientos').filter((m) => (!i.tipo || m.tipo === i.tipo) && (!i.desde || m.fecha >= i.desde) && (!i.hasta || m.fecha <= i.hasta)
          && (!i.cuenta || coincide(i.cuenta, nombreCuenta(db, m.cuentaId), nombreCuenta(db, m.cuentaDestinoId)))
          && coincide(i.texto, m.concepto, m.medio, calc.categoriaNombre(db, m.categoriaId))).sort((a, b) => b.fecha.localeCompare(a.fecha));
        const tot = (t) => r2(lista.filter((m) => m.tipo === t).reduce((a, m) => a + m.importe, 0));
        return {
          encontrados: lista.length, total_ingresos: tot('ingreso'), total_egresos: tot('egreso'), total_transferencias: tot('transferencia'),
          movimientos: lista.slice(0, i.limite || 25).map((m) => ({ fecha: m.fecha, tipo: m.tipo, cuenta: nombreCuenta(db, m.cuentaId), cuenta_destino: m.cuentaDestinoId ? nombreCuenta(db, m.cuentaDestinoId) : undefined, importe: m.importe, concepto: m.concepto, categoria: m.categoriaId ? calc.categoriaNombre(db, m.categoriaId) : undefined, medio: m.medio, conciliado: !!m.conciliado }))
        };
      }
    },
    {
      name: 'cuentas_por_pagar_y_cobrar',
      modulo: 'finanzas',
      etiqueta: 'Revisando deudas y cobranzas',
      description: 'Saldos pendientes de pago a proveedores y de cobro a afiliados y clientes, con antigüedad por tramos (a vencer, 1-30, 31-60, 61-90, más de 90 días), próximos vencimientos y principales deudores.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
      run(db, i, ctx) {
        const pp = calc.porPagar(db, ctx.hoy), pc = calc.porCobrar(db, ctx.hoy);
        return {
          por_pagar: { total: pp.total, vencido: pp.vencido, vence_7_dias: pp.proximos7, vence_30_dias: pp.proximos30, tramos: pp.tramos, proximos: pp.items.slice(0, 15).map(({ g, estado }) => ({ proveedor: g.nombre || nombreProveedor(db, g.proveedorId), vencimiento: g.vencimiento, saldo: estado.saldo, estado: estado.estado, categoria: calc.categoriaNombre(db, g.categoriaId) })) },
          por_cobrar: { total: pc.total, vencido: pc.vencido, tramos: pc.tramos, morosos: pc.morosos.slice(0, 12).map((m) => ({ nombre: m.nombre, tipo: m.terceroTipo, saldo_vencido: m.saldo, comprobantes: m.comprobantes, dias_max_atraso: m.diasMax })) }
        };
      }
    },
    {
      name: 'saldos_y_flujo_proyectado',
      modulo: 'finanzas',
      etiqueta: 'Proyectando el flujo de fondos',
      description: 'Saldo actual de cada caja, banco e inversión y flujo de fondos proyectado por semana (cobros y pagos pendientes por vencimiento, más estimaciones de cuotas, alquileres, haberes y gastos recurrentes todavía no generados). Indica la semana de saldo mínimo.',
      input_schema: { type: 'object', properties: { dias: { type: 'integer', minimum: 14, maximum: 180 } }, additionalProperties: false },
      run(db, i, ctx) {
        const s = calc.saldos(db, ctx.hoy);
        const f = calc.flujoProyectado(db, { dias: i.dias || 90, hoy: ctx.hoy });
        return {
          saldos: s.cuentas.map((c) => ({ cuenta: c.nombre, tipo: c.tipo, saldo: c.saldo, saldo_conciliado: c.conciliado })), saldo_total: s.total,
          proyeccion: { saldo_inicial: f.saldoInicial, saldo_final: f.saldoFinal, saldo_minimo: f.minimo, semanas: f.semanas.map((w) => ({ desde: w.desde, hasta: w.hasta, cobros: w.cobros, pagos: w.pagos, neto: w.neto, saldo: w.saldo, incluye_estimaciones: w.detalle.length ? w.detalle : undefined })) }
        };
      }
    },
    {
      name: 'ranking_proveedores',
      modulo: 'finanzas',
      etiqueta: 'Armando el ranking de proveedores',
      description: 'Proveedores ordenados por monto devengado entre dos períodos, con su categoría principal, cantidad de comprobantes y saldo pendiente.',
      input_schema: { type: 'object', properties: { desde: P, hasta: P, limite: { type: 'integer', minimum: 1, maximum: 40 } }, required: ['desde', 'hasta'], additionalProperties: false },
      run(db, i, ctx) {
        const idx = calc.indexarAplicaciones(db);
        const acc = {};
        L(db, 'gastos').forEach((g) => {
          const p = calc.periodoDe(g);
          if (g.anulado || p < i.desde || p > i.hasta) return;
          const k = g.proveedorId || g.nombre || 'Sin proveedor';
          const o = (acc[k] = acc[k] || { proveedor: nombreProveedor(db, g.proveedorId) || g.nombre || 'Sin proveedor', total: 0, comprobantes: 0, saldo_pendiente: 0, categorias: {} });
          const imp = calc.importeEconomico(db, g);
          o.total = r2(o.total + imp); o.comprobantes += 1;
          o.saldo_pendiente = r2(o.saldo_pendiente + calc.estadoGasto(db, g, ctx.hoy, idx).saldo);
          o.categorias[calc.categoriaNombre(db, g.categoriaId)] = r2((o.categorias[calc.categoriaNombre(db, g.categoriaId)] || 0) + imp);
        });
        const lista = Object.values(acc).sort((a, b) => b.total - a.total);
        const total = lista.reduce((a, x) => a + x.total, 0);
        return { total: r2(total), proveedores: lista.slice(0, i.limite || 15).map((x) => Object.assign(x, { participacion_pct: total ? r2((x.total / total) * 100) : 0 })) };
      }
    },
    {
      name: 'simular_escenario',
      modulo: 'finanzas',
      etiqueta: 'Simulando el escenario',
      description: 'Simula un escenario «qué pasaría si» sobre un mes base: variación porcentual de ingresos, de la proporción de gastos variables, de gastos fijos, un gasto fijo adicional o ingresos nuevos. Devuelve resultado y punto de equilibrio del escenario frente al base. Útil para aumentos de cuota, nuevas contrataciones o ahorros.',
      input_schema: {
        type: 'object',
        properties: {
          periodo_base: P,
          ingresos_pct: { type: 'number', description: 'Variación % de los ingresos (ej. 8 para un aumento de cuota del 8 %)' },
          variables_pct: { type: 'number', description: 'Variación % de los gastos variables por peso vendido (ej. -5 si baja la siniestralidad)' },
          fijos_pct: { type: 'number', description: 'Variación % de los gastos fijos' },
          fijos_extra: { type: 'number', description: 'Gasto fijo mensual adicional en pesos (ej. una nueva contratación)' },
          nuevos_ingresos: { type: 'number', description: 'Ingresos mensuales adicionales en pesos (ej. un nuevo convenio)' }
        },
        additionalProperties: false
      },
      run(db, i, ctx) {
        const p = i.periodo_base || ultimoMesCerrado(ctx.hoy);
        return Object.assign({ periodo_base: p }, calc.simular(db, p, { ingresosPct: i.ingresos_pct, variablesPct: i.variables_pct, fijosPct: i.fijos_pct, fijosExtra: i.fijos_extra, nuevosIngresos: i.nuevos_ingresos }));
      }
    },
    {
      name: 'resumen_personal',
      modulo: 'personal',
      etiqueta: 'Revisando el padrón del personal',
      description: 'Resumen del personal: cantidad activa por área y modalidad de contratación, costo mensual estimado (remuneración más contribuciones), antigüedad promedio, matrículas profesionales por vencer, personas de licencia y recibos sin firmar.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
      run(db, i, ctx) {
        const r = calc.resumenPersonal(db, ctx.hoy);
        return Object.assign({}, r, { porArea: conUnidades(db, r.porArea) });
      }
    },
    {
      name: 'buscar_legajo',
      modulo: 'personal',
      etiqueta: 'Consultando legajos',
      description: 'Busca legajos del personal por nombre, apellido, puesto, área o número de legajo y devuelve los datos de contratación, antigüedad, vacaciones del año, licencias, matrícula y los últimos recibos de haberes.',
      input_schema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'], additionalProperties: false },
      run(db, i, ctx) {
        const anio = Number(ctx.hoy.slice(0, 4));
        const lista = L(db, 'personal').filter((p) => coincide(i.texto, p.nombre, p.apellido, `${p.nombre} ${p.apellido}`, p.puesto, p.legajo, calc.unidadNombre(db, p.area), p.modalidad)).slice(0, 6);
        return {
          encontrados: lista.length,
          legajos: lista.map((p) => ({
            legajo: p.legajo, nombre: `${p.nombre} ${p.apellido}`, puesto: p.puesto, sector: calc.sectorDe(db, p), area: calc.unidadNombre(db, p.area), modalidad: p.modalidad, convenio: (rrhh.convenioDe(db, p) || {}).nombre || null, categoria: p.categoria,
            ingreso: p.ingreso, egreso: p.egreso || null, antiguedad: calc.antiguedad(p.ingreso, p.egreso || ctx.hoy).texto, carga_horaria_semanal: p.cargaHoraria,
            remuneracion_basica: p.basico, edad: fechas.edad(p.nacimiento, ctx.hoy), matricula: p.matricula || null, matricula_vence: p.matriculaVence || null,
            vacaciones_anio: { corresponden: rrhh.diasVacaciones(db, p, anio), programadas_o_tomadas: calc.diasTomados(p, anio), proximas: calc.vacacionesDe(p).filter((v) => (v.hasta || v.desde) >= ctx.hoy).map((v) => ({ desde: v.desde, hasta: v.hasta, dias: v.dias })) },
            licencias_recientes: (p.licencias || []).slice(-5), novedades: (p.novedades || []).slice(-5),
            ultimos_recibos: L(db, 'recibos').filter((r) => r.personalId === p.id).sort((a, b) => b.periodo.localeCompare(a.periodo)).slice(0, 4).map((r) => ({ periodo: r.periodo, tipo: r.tipo, bruto: r.bruto, neto: r.neto, costo_total: r.costoTotal, firmado: !!r.firmado }))
          }))
        };
      }
    },
    {
      name: 'ausencias_personal',
      modulo: 'personal',
      etiqueta: 'Revisando las ausencias del personal',
      description: 'Ausencias del personal en un año: por persona, cantidad de ausencias y días, cuántas fueron justificadas (con justificativo o certificado médico) y cuántas no, y totales por motivo. No incluye diagnósticos.',
      input_schema: { type: 'object', properties: { anio: { type: 'integer', description: 'Año, por ejemplo 2026. Por defecto, el año actual.' }, texto: { type: 'string', description: 'Opcional: nombre, apellido o legajo para ver una sola persona' } }, additionalProperties: false },
      run(db, i, ctx) {
        const anio = i.anio || Number(ctx.hoy.slice(0, 4));
        const personas = L(db, 'personal').filter((p) => !i.texto || coincide(i.texto, p.nombre, p.apellido, `${p.nombre} ${p.apellido}`, p.legajo));
        const aus = L(db, 'ausencias');
        const filas = personas.map((p) => {
          const propias = aus.filter((a) => a.personalId === p.id);
          const r = calc.resumenAusencias(propias, anio);
          return {
            persona: `${p.nombre} ${p.apellido}`, legajo: p.legajo, area: calc.unidadNombre(db, p.area), ausencias: r.ausencias, dias: r.dias,
            justificadas: r.justificadas, sin_justificar: r.sinJustificar, dias_sin_justificar: r.diasSinJustificar, con_certificado: r.conCertificado,
            ultimas: propias.filter((a) => String(a.desde).startsWith(String(anio))).sort((a, b) => b.desde.localeCompare(a.desde)).slice(0, 5).map((a) => ({ desde: a.desde, hasta: a.hasta || a.desde, dias: calc.diasAusencia(a), motivo: a.tipo, justificada: !!a.justificada }))
          };
        }).filter((f) => f.ausencias || i.texto).sort((a, b) => b.dias - a.dias);
        return { anio, total: calc.resumenAusencias(aus.filter((a) => personas.some((p) => p.id === a.personalId)), anio), por_persona: filas.slice(0, 40) };
      }
    },
    {
      name: 'resumen_prestacional',
      modulo: 'prestacional',
      etiqueta: 'Revisando la red de prestadores',
      description: 'Resumen del módulo prestacional: prestadores por tipo, habilitaciones vencidas o por vencer, contratos por vencer, listas de valores pendientes de aprobación, últimos aumentos aprobados por prestador (variación promedio y ponderada), y liquidaciones de facturas (facturado, débitos y porcentaje de débito por prestador en los últimos meses).',
      input_schema: { type: 'object', properties: { meses: { type: 'integer', description: 'Meses de liquidaciones a considerar (por defecto 6)' } }, additionalProperties: false },
      run(db, i, ctx) {
        const hoy = ctx.hoy;
        const meses = i.meses || 6;
        const desde = fechas.sumarMeses(fechas.periodo(hoy), -(meses - 1));
        const nombreP = (id) => prest.nombre(L(db, 'prestadores').find((p) => p.id === id));
        const porTipo = {};
        L(db, 'prestadores').filter((p) => p.estado !== 'Baja').forEach((p) => { porTipo[p.tipo] = (porTipo[p.tipo] || 0) + 1; });
        const liqs = L(db, 'liquidaciones').filter((q) => q.periodo >= desde);
        const porPrestador = {};
        liqs.forEach((q) => {
          const t = q.valorizacion && (q.estado === 'Aprobada' || q.estado === 'Pagada') ? q.valorizacion.totales : prest.valorizar(db, q).totales;
          const n = nombreP(q.prestadorId);
          const o = (porPrestador[n] = porPrestador[n] || { facturado: 0, debitos: 0, liquidaciones: 0 });
          o.facturado = r2(o.facturado + t.facturado); o.debitos = r2(o.debitos + t.debitos); o.liquidaciones += 1;
        });
        Object.values(porPrestador).forEach((o) => { o.pct_debito = o.facturado ? Math.round((o.debitos / o.facturado) * 10000) / 100 : 0; });
        return {
          prestadores_por_tipo: porTipo,
          alertas: prest.alertas(db, hoy).map((a) => a.texto),
          ultimos_aumentos: L(db, 'listasValores').filter((l) => l.estado === 'aprobada' && l.comparativo).sort((a, b) => b.vigenciaDesde.localeCompare(a.vigenciaDesde)).slice(0, 12).map((l) => ({ prestador: nombreP(l.prestadorId), lista: `${l.grupo} v${l.version}`, desde: l.vigenciaDesde, variacion_promedio_pct: l.comparativo.promedioPct, variacion_ponderada_pct: l.comparativo.ponderadoPct, items_suben: l.comparativo.subieron, items_bajan: l.comparativo.bajaron })),
          pendientes_de_aprobar: L(db, 'listasValores').filter((l) => l.estado === 'pendiente').map((l) => ({ prestador: nombreP(l.prestadorId), lista: `${l.grupo} v${l.version}`, desde: l.vigenciaDesde, variacion_promedio_pct: l.comparativo ? l.comparativo.promedioPct : null })),
          liquidaciones_desde: desde,
          liquidaciones_por_prestador: porPrestador
        };
      }
    },
    {
      name: 'valor_convenio',
      modulo: 'prestacional',
      etiqueta: 'Buscando valores de convenio',
      description: 'Valor de convenio vigente de una práctica (por código o por texto de la descripción) en un prestador, en una fecha, con la evolución del valor en las versiones aprobadas y su variación porcentual.',
      input_schema: { type: 'object', properties: { prestador: { type: 'string', description: 'Nombre o parte del nombre del prestador' }, practica: { type: 'string', description: 'Código o texto de la descripción' }, fecha: { type: 'string', description: 'AAAA-MM-DD, por defecto hoy' } }, required: ['prestador', 'practica'], additionalProperties: false },
      run(db, i, ctx) {
        const ps = L(db, 'prestadores').filter((p) => coincide(i.prestador, p.razonSocial, p.nombreFantasia, p.codigo)).slice(0, 3);
        if (!ps.length) return { error: 'No encontré ese prestador.' };
        const fecha = i.fecha || ctx.hoy;
        return {
          resultados: ps.map((p) => {
            const listas = prest.listasDe(db, p.id).filter((l) => l.estado === 'aprobada').sort((a, b) => a.vigenciaDesde.localeCompare(b.vigenciaDesde));
            const codigos = new Set();
            listas.forEach((l) => (l.items || []).forEach((it) => { if (prest.normCodigo(it.codigo) === prest.normCodigo(i.practica) || coincide(i.practica, it.descripcion)) codigos.add(prest.normCodigo(it.codigo)); }));
            return {
              prestador: prest.nombre(p),
              practicas: Array.from(codigos).slice(0, 5).map((c) => {
                const v = prest.valorVigente(db, p.id, c, fecha);
                let previo = null;
                const evolucion = listas.map((l) => { const it = (l.items || []).find((x) => prest.normCodigo(x.codigo) === c); if (!it) return null; const e = { lista: `${l.grupo} v${l.version}`, desde: l.vigenciaDesde, valor: it.valor, variacion_pct: previo ? Math.round((it.valor / previo - 1) * 10000) / 100 : null }; previo = it.valor; return e; }).filter(Boolean);
                return { codigo: c, descripcion: v ? v.item.descripcion : (evolucion.length ? '' : ''), valor_vigente: v ? v.valor : null, lista_vigente: v ? `${v.lista.grupo} v${v.lista.version}` : null, requiere_autorizacion: v ? !!v.item.requiereAutorizacion : null, evolucion };
              })
            };
          })
        };
      }
    },
    {
      name: 'costo_haberes',
      modulo: 'personal',
      etiqueta: 'Calculando el costo de haberes',
      description: 'Costo de haberes según los recibos cargados entre dos períodos: por mes (bruto, aportes, neto, contribuciones y costo total), por área y por persona.',
      input_schema: { type: 'object', properties: { desde: P, hasta: P }, required: ['desde', 'hasta'], additionalProperties: false },
      run(db, i) {
        const recibos = L(db, 'recibos').filter((r) => r.periodo >= i.desde && r.periodo <= i.hasta);
        const porMes = {}, porArea = {}, porPersona = {};
        recibos.forEach((r) => {
          const m = (porMes[r.periodo] = porMes[r.periodo] || { recibos: 0, bruto: 0, aportes: 0, neto: 0, contribuciones: 0, costo_total: 0 });
          m.recibos += 1; m.bruto = r2(m.bruto + r.bruto); m.aportes = r2(m.aportes + r.aportes); m.neto = r2(m.neto + r.neto); m.contribuciones = r2(m.contribuciones + r.contribuciones); m.costo_total = r2(m.costo_total + r.costoTotal);
          const per = L(db, 'personal').find((x) => x.id === r.personalId) || {};
          const a = calc.unidadNombre(db, per.area);
          porArea[a] = r2((porArea[a] || 0) + r.costoTotal);
          const n = nombrePersona(db, r.personalId) || 'Sin legajo';
          porPersona[n] = r2((porPersona[n] || 0) + r.costoTotal);
        });
        return { por_mes: porMes, por_area: porArea, por_persona: porPersona, total_costo: r2(recibos.reduce((a, r) => a + r.costoTotal, 0)) };
      }
    },
    {
      name: 'resumen_comercial',
      modulo: 'comercial',
      etiqueta: 'Analizando afiliados y ventas',
      description: 'Indicadores comerciales de un mes: afiliados activos y suspendidos, cápitas, altas, bajas y tasa de bajas, motivos de baja, facturación mensual estimada, cuota promedio por cápita, distribución por plan y embudo del CRM (oportunidades por etapa, pipeline, conversión, ciclo de venta y ventas por asesor). Los indicadores de afiliados solo llegan a Dirección y administración y a Contabilidad y finanzas; al resto, solo el embudo del CRM.',
      input_schema: { type: 'object', properties: { periodo: P }, additionalProperties: false },
      run(db, i, ctx) {
        const r = calc.resumenComercial(db, i.periodo || fechas.periodo(ctx.hoy), ctx.hoy);
        const pv = {};
        Object.entries(r.embudo.porVendedor).forEach(([k, v]) => (pv[nombrePersona(db, k) || 'Sin asignar'] = v));
        r.embudo.porVendedor = pv;
        // Afiliados activos, altas y bajas, cuotas y facturación son de la pantalla Afiliados: solo Dirección y Contabilidad
        if (!modelo.veAfiliados(ctx.rol)) return { periodo: r.periodo, embudo: r.embudo, nota: 'Los indicadores de afiliados (activos, altas y bajas, cuotas y facturación estimada) son solo para Dirección y administración y Contabilidad y finanzas.' };
        return r;
      }
    },
    {
      name: 'buscar_afiliados',
      modulo: 'comercial',
      soloAfiliados: true, // cuota, medio de pago y deuda de cada afiliado: lo de la pantalla Afiliados (Dirección y Contabilidad)
      etiqueta: 'Buscando afiliados',
      description: 'Busca afiliados por nombre, número, empresa o plan; filtra por estado y, si el usuario ve finanzas, por deuda vencida. Devuelve plan, cápitas, cuota mensual, antigüedad y deuda.',
      input_schema: {
        type: 'object',
        properties: { texto: { type: 'string' }, estado: { type: 'string', enum: ['activo', 'suspendido', 'baja', 'todos'] }, plan: { type: 'string' }, con_deuda: { type: 'boolean' }, limite: { type: 'integer', minimum: 1, maximum: 50 } },
        additionalProperties: false
      },
      run(db, i, ctx) {
        const deuda = {};
        if (db.ventas) calc.porCobrar(db, ctx.hoy).items.forEach(({ v, estado }) => { if (v.terceroTipo === 'afiliado' && estado.estado === 'vencido') deuda[v.terceroId] = r2((deuda[v.terceroId] || 0) + estado.saldo); });
        const lista = L(db, 'afiliados').filter((a) => (!i.estado || i.estado === 'todos' || a.estado === i.estado) && (!i.plan || coincide(i.plan, nombrePlan(db, a.planId)))
          && coincide(i.texto, a.nombre, a.apellido, `${a.nombre} ${a.apellido}`, a.numero, a.empresa) && (!i.con_deuda || deuda[a.id] > 0));
        return {
          encontrados: lista.length,
          afiliados: lista.slice(0, i.limite || 20).map((a) => {
            const c = calc.cuotaAfiliado(db, a, ctx.hoy);
            return { numero: a.numero, nombre: a.empresa || `${a.nombre} ${a.apellido}`, plan: nombrePlan(db, a.planId), estado: a.estado, alta: a.alta, baja: a.baja || null, capitas: c.capitas, cuota_mensual: c.total, medio_de_pago: a.medioPago, deuda_vencida: db.ventas ? deuda[a.id] || 0 : 'sin acceso a finanzas' };
          })
        };
      }
    },
    {
      name: 'oportunidades_crm',
      modulo: 'comercial',
      etiqueta: 'Revisando el CRM',
      description: 'Lista oportunidades del CRM filtrando por etapa o asesor: contacto, empresa, plan, cápitas, valor mensual, próxima acción y fecha, y última actividad.',
      input_schema: {
        type: 'object',
        properties: { etapa: { type: 'string', enum: modelo.ETAPAS.map((e) => e.id).concat('abiertas') }, asesor: { type: 'string' }, limite: { type: 'integer', minimum: 1, maximum: 50 } },
        additionalProperties: false
      },
      run(db, i, ctx) {
        const lista = L(db, 'oportunidades').filter((o) => (!i.etapa || (i.etapa === 'abiertas' ? !['ganado', 'perdido'].includes(o.etapa) : o.etapa === i.etapa)) && (!i.asesor || coincide(i.asesor, nombrePersona(db, o.vendedorId))))
          .sort((a, b) => String(a.proximaFecha || '9').localeCompare(String(b.proximaFecha || '9')));
        return {
          encontradas: lista.length,
          oportunidades: lista.slice(0, i.limite || 20).map((o) => {
            const ult = (o.actividades || [])[(o.actividades || []).length - 1];
            return { contacto: o.nombre, empresa: o.empresa || null, etapa: o.etapa, origen: o.origen, plan: nombrePlan(db, o.planId), capitas: o.capitas, valor_mensual: o.valorMensual, asesor: nombrePersona(db, o.vendedorId) || null, proxima_accion: o.proximaAccion || null, proxima_fecha: o.proximaFecha || null, atrasada: !!(o.proximaFecha && o.proximaFecha < ctx.hoy && !['ganado', 'perdido'].includes(o.etapa)), ultima_actividad: ult ? `${ult.fecha} · ${ult.tipo}: ${ult.detalle}` : null, motivo_perdida: o.motivoPerdida || undefined };
          })
        };
      }
    },
    {
      name: 'consultorios_y_profesionales',
      modulo: 'comercial',
      etiqueta: 'Revisando consultorios',
      description: 'Consultorios, profesionales que los usan, modalidad (alquiler mensual, módulos o porcentaje), monto mensual, vencimiento de contrato e ingresos facturados a cada profesional en los últimos meses (si el usuario ve finanzas).',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
      run(db, i, ctx) {
        const desde = fechas.sumarMeses(fechas.periodo(ctx.hoy), -6);
        return {
          consultorios: L(db, 'consultorios').map((c) => ({ consultorio: c.nombre, sede: c.sede, profesionales: L(db, 'profesionales').filter((p) => p.consultorioId === c.id && p.activo !== false).map((p) => `${p.nombre} (${p.especialidad})`) })),
          profesionales: L(db, 'profesionales').map((p) => ({
            nombre: p.nombre, especialidad: p.especialidad, activo: p.activo !== false, modalidad: p.modalidad, monto_mensual: p.modalidad === 'modulo' ? r2((p.modulosMes || 0) * (p.precioModulo || 0)) : p.modalidad === 'porcentaje' ? `${p.porcentaje} % de lo facturado` : p.monto,
            horarios: p.dias, contrato_desde: p.desde || null, contrato_hasta: p.hasta || null,
            facturado_ultimos_6_meses: db.ventas ? r2(L(db, 'ventas').filter((v) => v.terceroTipo === 'profesional' && v.terceroId === p.id && calc.periodoDe(v) >= desde).reduce((a, v) => a + v.total, 0)) : 'sin acceso a finanzas'
          }))
        };
      }
    },
    {
      name: 'alertas_y_pendientes',
      modulo: null,
      etiqueta: 'Revisando alertas y pendientes',
      description: 'Alertas del sistema (pagos y cobranzas vencidas, flujo proyectado negativo, siniestralidad alta, presupuesto excedido, matrículas por vencer, recibos faltantes, contratos por vencer, CRM atrasado) y tareas pendientes. Usala para preguntas como «¿qué tengo que atender?».',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
      run(db, i, ctx) {
        return {
          alertas: calc.alertas(db, ctx.hoy).map((a) => ({ prioridad: a.nivel, alerta: a.texto })),
          tareas_pendientes: L(db, 'tareas').filter((t) => !t.hecha).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).slice(0, 20).map((t) => ({ tarea: t.titulo, fecha: t.fecha, prioridad: t.prioridad, vencida: !!(t.fecha && t.fecha < ctx.hoy), asignada_a: t.asignado || null }))
        };
      }
    }
  ];

  const POR_NOMBRE = Object.fromEntries(HERRAMIENTAS.map((h) => [h.name, h]));

  /** Si un rol puede usar una herramienta: su módulo y, para las de Afiliados, que el rol vea Afiliados. */
  const habilitada = (h, rol) => (h.modulo == null || modelo.puede(rol, h.modulo)) && (!h.soloAfiliados || modelo.veAfiliados(rol));

  /** Herramientas habilitadas para un rol (definición para la API). */
  function herramientasPara(rol) {
    return HERRAMIENTAS.filter((h) => habilitada(h, rol)).map((h) => ({
      name: h.name,
      description: h.description,
      input_schema: h.input_schema,
      eager_input_streaming: true
    }));
  }

  function ejecutarHerramienta(bloque, db, ctx) {
    const h = POR_NOMBRE[bloque.name];
    if (!h || !habilitada(h, ctx.rol)) {
      return { type: 'tool_result', tool_use_id: bloque.id, is_error: true, content: 'Esta herramienta no está disponible para el rol del usuario.' };
    }
    const err = validar(h.input_schema, bloque.input);
    if (err) return { type: 'tool_result', tool_use_id: bloque.id, is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(bloque.input), error: err }) };
    try {
      const out = h.run(db, bloque.input || {}, ctx);
      return { type: 'tool_result', tool_use_id: bloque.id, content: JSON.stringify(out) };
    } catch (e) {
      return { type: 'tool_result', tool_use_id: bloque.id, is_error: true, content: `Error al calcular: ${e.message}` };
    }
  }


  /** Ejecuta una herramienta ya validada y devuelve sus datos (o lanza un error con el motivo). */
  function ejecutar(nombre, input, db, ctx) {
    const h = POR_NOMBRE[nombre];
    if (!h || !habilitada(h, ctx.rol)) throw new Error('Esta herramienta no está disponible para el rol del usuario.');
    const err = validar(h.input_schema, input || {});
    if (err) throw new Error(err);
    return h.run(db, input || {}, ctx);
  }

  const ESQUEMA_COMPROBANTE = {
    type: 'object',
    properties: {
      es_comprobante: { type: 'boolean', description: 'false si el archivo no es una factura, ticket, recibo o boleta' },
      proveedor_nombre: { type: 'string' },
      proveedor_cuit: { type: 'string', description: 'Solo dígitos, 11 caracteres, o vacío' },
      tipo_comprobante: { type: 'string', enum: modelo.LISTAS.tiposComprobante },
      punto_venta: { type: 'string' },
      numero: { type: 'string' },
      fecha: { type: 'string', description: 'AAAA-MM-DD o vacío' },
      vencimiento: { type: 'string', description: 'AAAA-MM-DD o vacío' },
      periodo: { type: 'string', description: 'Mes al que corresponde el gasto, AAAA-MM' },
      neto: { type: 'number' },
      iva: { type: 'number', description: 'Total de IVA discriminado (0 si no está discriminado)' },
      percepciones: { type: 'number', description: 'Percepciones de IVA e IIBB y otros tributos' },
      total: { type: 'number' },
      detalle: { type: 'string', description: 'Descripción breve de lo facturado' },
      categoria_id: { type: 'string', description: 'Id de la categoría de gasto más adecuada de la lista dada' },
      cae: { type: 'string' },
      confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
      observaciones: { type: 'string', description: 'Datos dudosos o ilegibles' }
    },
    required: ['es_comprobante', 'proveedor_nombre', 'proveedor_cuit', 'tipo_comprobante', 'punto_venta', 'numero', 'fecha', 'vencimiento', 'periodo', 'neto', 'iva', 'percepciones', 'total', 'detalle', 'categoria_id', 'cae', 'confianza', 'observaciones'],
    additionalProperties: false
  };

  /* ---------- Certificados médicos ---------- */
  const ESQUEMA_CERTIFICADO = {
    type: 'object',
    properties: {
      es_certificado: { type: 'boolean', description: 'false si el archivo no es un certificado médico, constancia de atención o justificativo' },
      paciente_nombre: { type: 'string', description: 'Nombre y apellido del paciente como figura' },
      fecha_emision: { type: 'string', description: 'AAAA-MM-DD o vacío' },
      desde: { type: 'string', description: 'Primer día de reposo o de ausencia justificada, AAAA-MM-DD' },
      hasta: { type: 'string', description: 'Último día de reposo, AAAA-MM-DD (igual a desde si es un solo día)' },
      dias: { type: 'integer', description: 'Días corridos de reposo o ausencia justificada (1 si es una constancia de atención)' },
      tipo: { type: 'string', enum: ['Enfermedad', 'Accidente de trabajo', 'Accidente fuera del trabajo', 'Enfermedad de un familiar', 'Consulta o estudio médico', 'Otra'] },
      medico: { type: 'string', description: 'Nombre del profesional que firma' },
      matricula: { type: 'string', description: 'Matrícula del profesional (MN, MP) o vacío' },
      institucion: { type: 'string', description: 'Centro médico, clínica, hospital o consultorio, o vacío' },
      diagnostico: { type: 'string', description: 'Diagnóstico o motivo tal como figura, o vacío si no figura' },
      confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
      observaciones: { type: 'string', description: 'Datos dudosos, ilegibles o que falten (firma, sello, fechas)' }
    },
    required: ['es_certificado', 'paciente_nombre', 'fecha_emision', 'desde', 'hasta', 'dias', 'tipo', 'medico', 'matricula', 'institucion', 'diagnostico', 'confianza', 'observaciones'],
    additionalProperties: false
  };
  /** Instrucciones para leer un certificado médico (PDF o foto). */
  function instruccionesCertificado(hoy) {
    return `Extraé los datos de este certificado médico o justificativo presentado en una empresa argentina para justificar una ausencia. Hoy es ${hoy}.
- Fechas en formato AAAA-MM-DD. En Argentina las fechas se escriben día/mes/año. Si falta el año, usá el más cercano anterior a hoy.
- Si indica reposo («reposo por 48 hs», «3 días de reposo a partir del…»), desde es el primer día de reposo (si no lo dice, la fecha de emisión) y hasta el último día; dias son los días corridos (48 hs = 2 días).
- Si es solo una constancia de atención o de un estudio, desde y hasta son la fecha de atención, dias 1 y tipo «Consulta o estudio médico».
- Si es por la enfermedad de un familiar (por ejemplo, un hijo), tipo «Enfermedad de un familiar».
- Si falta la firma o el sello del profesional, si hay tachaduras o enmiendas, o si algo no se lee bien, indicalo en observaciones y bajá la confianza.
- No inventes datos: si algo no figura, dejá el texto vacío.`;
  }

  /** Instrucciones para leer un comprobante de gasto (PDF o imagen). */
  function instruccionesComprobante(db) {
    const categorias = (db.config.categorias || []).filter((c) => c.tipo === 'egreso').map((c) => `${c.id}: ${c.nombre} (${c.naturaleza})`).join('\n');
    const instrucciones = `Extraé los datos de este comprobante de gasto de una empresa de salud argentina. Es un comprobante recibido de un proveedor (la empresa es la compradora).
- Importes como números, sin separadores de miles y con punto decimal.
- Si el IVA no está discriminado (facturas B o C, tickets), poné iva 0 y neto igual al total menos percepciones.
- Fechas en formato AAAA-MM-DD; si no figuran, dejá el texto vacío. El período es el mes al que corresponde el servicio (si no se indica, el mes de la fecha de emisión).
- Elegí categoria_id de esta lista:
${categorias}
- Si algo no se lee bien, indicalo en observaciones y bajá la confianza.`;
    return instrucciones;
  }

  return { SISTEMA, HERRAMIENTAS, POR_NOMBRE, validar, herramientasPara, ejecutarHerramienta, ejecutar, ESQUEMA_COMPROBANTE, instruccionesComprobante, ESQUEMA_CERTIFICADO, instruccionesCertificado };
});
