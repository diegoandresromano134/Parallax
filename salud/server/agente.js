/* ==========================================================================
   Gestión Salud · Asistente de IA (Claude)
   ---------------------------------------------------------------------------
   · Agente de consulta: responde preguntas, arma estadísticas, hace cuentas
     y da recomendaciones usando herramientas que leen la base del sistema.
     Solo lee: nunca modifica datos.
   · Cada herramienta pertenece a un módulo (finanzas, personal, comercial)
     y solo se ofrece a los usuarios cuyo rol puede ver ese módulo.
   · Las cifras salen del mismo motor de cálculos que el tablero
     (js/core/calculos.js), así las respuestas coinciden con la pantalla.
   · Extracción de comprobantes: lee una factura (PDF o foto) y devuelve los
     datos para precargar el formulario de gastos.

   Usa la API de Claude con el SDK oficial (@anthropic-ai/sdk), con el bucle
   de herramientas en este servidor: los datos de la empresa no salen del
   servidor salvo lo que cada herramienta devuelve para responder.
   ========================================================================== */
'use strict';

const modelo = require('../js/core/modelo.js');
const calc = require('../js/core/calculos.js');

let Anthropic = null;
try { Anthropic = require('@anthropic-ai/sdk'); } catch (e) { /* SDK no instalado: IA deshabilitada */ }

const MODELO = process.env.SALUD_IA_MODELO || 'claude-opus-5-5';
const ESFUERZO = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.SALUD_IA_ESFUERZO) ? process.env.SALUD_IA_ESFUERZO : 'medium';
const MAX_ITERACIONES = 12;
const BETAS = ['server-side-fallback-2026-07-01'];

const { fechas, r2 } = calc;
let cliente = null;

function disponible() {
  if (!Anthropic) return { disponible: false, motivo: 'Falta instalar el SDK de Anthropic: ejecutá «npm install» dentro de la carpeta salud.' };
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN && process.env.SALUD_IA !== '1') {
    return { disponible: false, motivo: 'Definí la variable de entorno ANTHROPIC_API_KEY en el servidor para activar el asistente.' };
  }
  return { disponible: true, modelo: MODELO, esfuerzo: ESFUERZO };
}

function api() {
  if (!cliente) cliente = new Anthropic({ maxRetries: 3, timeout: 5 * 60 * 1000 });
  return cliente;
}

/* ======================================================================
   Instrucciones del sistema (estables: se cachean entre consultas)
   ====================================================================== */
const SISTEMA = `Sos el asistente de gestión de una empresa de salud argentina que trabaja en medicina prepaga, administración de consultorios médicos y venta de planes de salud. Trabajás exclusivamente dentro de su sistema de gestión contable, administrativa y comercial.

Para qué estás:
- Responder consultas sobre los datos del sistema: ingresos y egresos, gastos fijos y variables, facturas, cobranzas, saldos de cajas y bancos, flujo de fondos, personal y haberes, afiliados, planes, CRM y consultorios.
- Armar estadísticas y hacer cuentas: comparaciones entre meses, variaciones, promedios, proyecciones, punto de equilibrio, márgenes y escenarios.
- Dar consejos financieros y de gestión concretos y accionables, basados en los números de la empresa.

Cómo trabajás:
- Toda cifra que menciones sale de las herramientas. No inventes datos ni completes con supuestos sin decirlo. Si una herramienta no devuelve algo, decí qué falta.
- Consultá las herramientas antes de responder; podés llamar varias en paralelo cuando sean independientes.
- Si el usuario no indica el período, usá el último mes cerrado y aclaralo. El mes en curso está incompleto: no lo compares como si fuera un mes entero.
- Las herramientas que ves dependen del rol del usuario. Si pide algo de un módulo al que no tiene acceso, explicá que su usuario no tiene permiso y que lo consulte con la administración.
- Solo leés datos: no podés crear, modificar ni borrar registros. Si te piden cargar algo, indicá en qué pantalla del sistema se hace.
- Respetá la privacidad: no muestres datos personales (DNI, CBU, domicilios, datos de salud) salvo que la consulta lo necesite.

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
          legajo: p.legajo, nombre: `${p.nombre} ${p.apellido}`, puesto: p.puesto, area: calc.unidadNombre(db, p.area), modalidad: p.modalidad, convenio: p.convenio, categoria: p.categoria,
          ingreso: p.ingreso, egreso: p.egreso || null, antiguedad: calc.antiguedad(p.ingreso, p.egreso || ctx.hoy).texto, carga_horaria_semanal: p.cargaHoraria,
          remuneracion_basica: p.basico, edad: fechas.edad(p.nacimiento, ctx.hoy), matricula: p.matricula || null, matricula_vence: p.matriculaVence || null,
          vacaciones_anio: { corresponden: calc.diasVacaciones(p.ingreso, anio), tomadas: calc.diasTomados(p, anio) },
          licencias_recientes: (p.licencias || []).slice(-5), novedades: (p.novedades || []).slice(-5),
          ultimos_recibos: L(db, 'recibos').filter((r) => r.personalId === p.id).sort((a, b) => b.periodo.localeCompare(a.periodo)).slice(0, 4).map((r) => ({ periodo: r.periodo, tipo: r.tipo, bruto: r.bruto, neto: r.neto, costo_total: r.costoTotal, firmado: !!r.firmado }))
        }))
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
    description: 'Indicadores comerciales de un mes: afiliados activos y suspendidos, cápitas, altas, bajas y tasa de bajas, motivos de baja, facturación mensual estimada, cuota promedio por cápita, distribución por plan y embudo del CRM (oportunidades por etapa, pipeline, conversión, ciclo de venta y ventas por asesor).',
    input_schema: { type: 'object', properties: { periodo: P }, additionalProperties: false },
    run(db, i, ctx) {
      const r = calc.resumenComercial(db, i.periodo || fechas.periodo(ctx.hoy), ctx.hoy);
      const pv = {};
      Object.entries(r.embudo.porVendedor).forEach(([k, v]) => (pv[nombrePersona(db, k) || 'Sin asignar'] = v));
      r.embudo.porVendedor = pv;
      return r;
    }
  },
  {
    name: 'buscar_afiliados',
    modulo: 'comercial',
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

/** Herramientas habilitadas para un rol (definición para la API). */
function herramientasPara(rol) {
  return HERRAMIENTAS.filter((h) => h.modulo == null || modelo.puede(rol, h.modulo)).map((h) => ({
    name: h.name,
    description: h.description,
    input_schema: h.input_schema,
    eager_input_streaming: true
  }));
}

function ejecutarHerramienta(bloque, db, ctx) {
  const h = POR_NOMBRE[bloque.name];
  if (!h || (h.modulo && !modelo.puede(ctx.rol, h.modulo))) {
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

/* ======================================================================
   Conversación con streaming
   ====================================================================== */
/**
 * Procesa un mensaje del usuario dentro de una conversación.
 * conv: { mensajes: [...API], vista: [...], uso: {...} } (se modifica en el lugar)
 * emit(evento, datos): envía eventos al navegador (SSE).
 * Si algo falla o el modelo declina, la conversación vuelve al estado previo
 * a este mensaje (solo se descarta el final que se agregó en este turno).
 */
async function conversar({ conv, texto, db, usuario, rol, empresa, emit, signal }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const hoy = fechas.hoy();
  const ctx = { hoy, rol };
  const tools = herramientasPara(rol);
  const largoInicial = conv.mensajes.length;
  const modulos = modelo.ROLES[rol] ? modelo.ROLES[rol].modulos.map((m) => modelo.MODULOS[m].nombre).join(', ') : '';
  const contexto = `[Contexto del sistema · hoy: ${hoy} (${fechas.etiqueta(fechas.periodo(hoy))} en curso) · empresa: ${empresa || 'sin nombre'} · usuario: ${usuario} · rol: ${(modelo.ROLES[rol] || {}).nombre || rol} · módulos habilitados: ${modulos}]`;
  conv.mensajes.push({ role: 'user', content: [{ type: 'text', text: `${contexto}\n\n${texto}` }] });

  const usadas = [];
  let respuesta = '';
  let reintentos = 0;
  try {
    for (let vuelta = 0; vuelta < MAX_ITERACIONES; vuelta++) {
      const stream = api().beta.messages.stream({
        model: MODELO,
        max_tokens: 32000,
        system: [{ type: 'text', text: SISTEMA }],
        tools,
        messages: conv.mensajes,
        output_config: { effort: ESFUERZO },
        cache_control: { type: 'ephemeral' },
        betas: BETAS,
        fallbacks: 'default'
      }, { signal });
      let textoVuelta = '';
      stream.on('text', (delta) => { textoVuelta += delta; emit('texto', { t: delta }); });

      let msg;
      try {
        msg = await stream.finalMessage();
        reintentos = 0;
      } catch (err) {
        // Entrada de herramienta ilegible o conexión cortada: se reintenta el turno (los errores de la API se propagan)
        if ((Anthropic && err instanceof Anthropic.APIError) || signal && signal.aborted || reintentos++ >= 2) throw err;
        if (textoVuelta) emit('reinicio', {});
        continue;
      }
      acumularUso(conv, msg.usage);

      if (msg.stop_reason === 'refusal') {
        const e = new Error('El modelo no pudo responder esta consulta. Probá reformularla.');
        e.rechazo = true;
        throw e;
      }
      conv.mensajes.push({ role: 'assistant', content: msg.content });
      if (msg.stop_reason === 'pause_turn') continue;

      const textoMsg = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (textoMsg) respuesta += (respuesta ? '\n\n' : '') + textoMsg;
      const usos = msg.content.filter((b) => b.type === 'tool_use');
      if (!usos.length) {
        if (msg.stop_reason === 'max_tokens') respuesta += '\n\n_(La respuesta se cortó por su extensión. Pedí que continúe o acotá la consulta.)_';
        break;
      }
      if (msg.stop_reason === 'max_tokens') throw new Error('La respuesta se cortó antes de terminar. Acotá la consulta y volvé a intentar.');

      const resultados = usos.map((b) => {
        const h = POR_NOMBRE[b.name];
        emit('herramienta', { nombre: b.name, etiqueta: h ? h.etiqueta : b.name });
        usadas.push(h ? h.etiqueta : b.name);
        return ejecutarHerramienta(b, db, ctx);
      });
      conv.mensajes.push({ role: 'user', content: resultados });
      if (vuelta === MAX_ITERACIONES - 1) respuesta = 'Hice muchas consultas sin llegar a una respuesta final. Probá acotar la pregunta.';
    }
  } catch (e) {
    conv.mensajes.length = largoInicial; // descartar solo lo agregado en este turno
    throw e;
  }
  const fecha = new Date().toISOString();
  conv.vista.push({ rol: 'usuario', texto, fecha });
  conv.vista.push({ rol: 'asistente', texto: respuesta, herramientas: [...new Set(usadas)], fecha });
  conv.actualizada = fecha;
  if (!conv.titulo || conv.titulo === 'Nueva consulta') conv.titulo = texto.slice(0, 80);
  return { texto: respuesta, herramientas: [...new Set(usadas)] };
}

function acumularUso(conv, u) {
  if (!u) return;
  const x = (conv.uso = conv.uso || { entrada: 0, salida: 0, cacheLeido: 0, cacheEscrito: 0, llamadas: 0 });
  x.entrada += u.input_tokens || 0;
  x.salida += u.output_tokens || 0;
  x.cacheLeido += u.cache_read_input_tokens || 0;
  x.cacheEscrito += u.cache_creation_input_tokens || 0;
  x.llamadas += 1;
}

/* ======================================================================
   Extracción de comprobantes (PDF o imagen)
   ====================================================================== */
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

const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

async function extraerComprobante({ buffer, mime, db }) {
  const estado = disponible();
  if (!estado.disponible) throw new Error(estado.motivo);
  const data = buffer.toString('base64');
  let bloque;
  if (mime === 'application/pdf') bloque = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  else if (TIPOS_IMAGEN.includes(mime)) bloque = { type: 'image', source: { type: 'base64', media_type: mime, data } };
  else throw Object.assign(new Error('Subí un PDF o una imagen (JPG, PNG, WEBP).'), { status: 400 });

  const categorias = (db.config.categorias || []).filter((c) => c.tipo === 'egreso').map((c) => `${c.id}: ${c.nombre} (${c.naturaleza})`).join('\n');
  const instrucciones = `Extraé los datos de este comprobante de gasto de una empresa de salud argentina. Es un comprobante recibido de un proveedor (la empresa es la compradora).
- Importes como números, sin separadores de miles y con punto decimal.
- Si el IVA no está discriminado (facturas B o C, tickets), poné iva 0 y neto igual al total menos percepciones.
- Fechas en formato AAAA-MM-DD; si no figuran, dejá el texto vacío. El período es el mes al que corresponde el servicio (si no se indica, el mes de la fecha de emisión).
- Elegí categoria_id de esta lista:
${categorias}
- Si algo no se lee bien, indicalo en observaciones y bajá la confianza.`;

  const resp = await api().beta.messages.create({
    model: MODELO,
    max_tokens: 8000,
    betas: BETAS,
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_COMPROBANTE } },
    messages: [{ role: 'user', content: [bloque, { type: 'text', text: instrucciones }] }]
  });
  if (resp.stop_reason === 'refusal') throw new Error('No se pudo leer el comprobante.');
  const txt = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let datos;
  try { datos = JSON.parse(txt); } catch (e) { throw new Error('La lectura del comprobante no devolvió datos válidos. Cargalo a mano.'); }
  const cuit = String(datos.proveedor_cuit || '').replace(/\D/g, '');
  const prov = cuit ? L(db, 'proveedores').find((p) => String(p.cuit || '').replace(/\D/g, '') === cuit) : L(db, 'proveedores').find((p) => norm(p.nombre) === norm(datos.proveedor_nombre));
  datos.proveedor_id = prov ? prov.id : null;
  if (!(db.config.categorias || []).some((c) => c.id === datos.categoria_id)) datos.categoria_id = prov ? prov.categoriaId || '' : '';
  return datos;
}

module.exports = { disponible, conversar, extraerComprobante, herramientasPara, ejecutarHerramienta, validar, HERRAMIENTAS, SISTEMA };
