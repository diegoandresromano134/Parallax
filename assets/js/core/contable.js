/* ==========================================================================
   PARALLAX · Núcleo contable
   ---------------------------------------------------------------------------
   Todo lo que necesita un contador, calculado a partir de los datos del
   sistema (resúmenes emitidos, cobros, gastos y movimientos de tesorería):

   · Tesorería: cuentas (caja chica, bancos, cuenta de impuestos), saldos y
     transferencias.
   · Caja chica con cierre semanal (arqueo) y reposición del fondo fijo.
   · Gastos con comprobante, desglose de IVA y crédito fiscal.
   · Reserva de impuestos: de cada cobro, cuánto separar (IVA, Ingresos Brutos,
     etc.), por contrato y por cuenta de destino.
   · Libros de IVA ventas y compras, posición mensual de IVA.
   · Libro diario, mayor, sumas y saldos, estado de resultados y balance.
   · Estadísticas y lista de control previa al cierre del ejercicio.

   Es un módulo puro (sin pantalla ni almacenamiento): funciona igual en el
   navegador y en Node, así se puede probar de forma automática.
   Los asientos NO se guardan: se generan siempre desde los datos, de modo que
   una corrección en un gasto o un cobro se refleja sola en todos los libros.

   Las alícuotas y reglas por defecto son una guía: el contador debe
   confirmarlas para cada actividad y jurisdicción.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.PLX = root.PLX || {};
    root.PLX.contable = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Utilidades ---------- */
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const pad = (n) => String(n).padStart(2, '0');
  const hoyStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const partes = (s) => String(s).slice(0, 10).split('-').map(Number);
  const addDays = (s, n) => { const [y, m, d] = partes(s); return hoyStr(new Date(y, m - 1, d + n)); };
  const diaSemana = (s) => { const [y, m, d] = partes(s); return new Date(y, m - 1, d).getDay(); };
  const diffDias = (a, b) => { const [y1, m1, d1] = partes(a); const [y2, m2, d2] = partes(b); return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000); };
  const fechaLocal = (v) => (v && String(v).length > 10 ? hoyStr(new Date(v)) : String(v || '').slice(0, 10));
  const periodo = (fecha) => String(fecha).slice(0, 7);
  const mesesDe = (anio) => Array.from({ length: 12 }, (_, i) => `${anio}-${pad(i + 1)}`);
  const idGen = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const suma = (arr, fn = (x) => x) => r2(arr.reduce((a, x) => a + (Number(fn(x)) || 0), 0));
  const cuitLimpio = (s) => String(s || '').replace(/\D/g, '');

  /* ---------- Plan de cuentas ---------- */
  const RUBROS = [
    { id: 'alquiler', nombre: 'Alquiler del inmueble', cuenta: '5.1.01' },
    { id: 'servicios', nombre: 'Servicios (luz, gas, agua, internet)', cuenta: '5.1.02' },
    { id: 'limpieza', nombre: 'Limpieza y mantenimiento', cuenta: '5.1.03' },
    { id: 'insumos', nombre: 'Insumos y papelería', cuenta: '5.1.04' },
    { id: 'equipamiento', nombre: 'Equipamiento menor y mobiliario', cuenta: '5.1.05' },
    { id: 'honorarios', nombre: 'Honorarios profesionales', cuenta: '5.1.06' },
    { id: 'impuestos', nombre: 'Impuestos y tasas', cuenta: '5.1.07' },
    { id: 'bancarios', nombre: 'Comisiones y gastos bancarios', cuenta: '5.1.08' },
    { id: 'marketing', nombre: 'Publicidad y marketing', cuenta: '5.1.09' },
    { id: 'seguros', nombre: 'Seguros', cuenta: '5.1.10' },
    { id: 'cafeteria', nombre: 'Café y atención a clientes', cuenta: '5.1.11' },
    { id: 'transporte', nombre: 'Movilidad y mensajería', cuenta: '5.1.12' },
    { id: 'otros', nombre: 'Otros gastos', cuenta: '5.1.99' }
  ];
  const C = {
    deudores: '1.2.01', creditoIva: '1.2.02',
    ivaDebito: '2.1.01', impuestosPagar: '2.1.02',
    aportes: '3.1.01', patrimonioInicial: '3.1.02', retiros: '3.1.03',
    otrosIngresos: '4.2.01', impuestosVentas: '5.2.01', difCaja: '5.9.01'
  };
  const NOMBRES = {
    '1.2.01': 'Deudores por servicios', '1.2.02': 'IVA crédito fiscal',
    '2.1.01': 'IVA débito fiscal', '2.1.02': 'Impuestos y tasas a pagar',
    '3.1.01': 'Aportes de los socios', '3.1.02': 'Patrimonio neto inicial', '3.1.03': 'Retiros de los socios',
    '4.1.01': 'Abonos de Membresía', '4.1.02': 'Utilería y equipos', '4.1.03': 'Mobiliario', '4.1.04': 'Papelería',
    '4.1.05': 'Otros insumos', '4.1.06': 'Servicios y horas adicionales', '4.1.07': 'Espacios', '4.2.01': 'Otros ingresos',
    '5.2.01': 'Impuestos sobre los ingresos', '5.9.01': 'Diferencias de caja'
  };
  RUBROS.forEach((r) => { NOMBRES[r.cuenta] = r.nombre; });
  const TIPOS_COMPROBANTE = [
    { id: 'A', nombre: 'Factura A', ivaDiscriminado: true },
    { id: 'B', nombre: 'Factura B', ivaDiscriminado: false },
    { id: 'C', nombre: 'Factura C', ivaDiscriminado: false },
    { id: 'ticket', nombre: 'Ticket o comprobante simple', ivaDiscriminado: false },
    { id: 'sinComprobante', nombre: 'Sin comprobante', ivaDiscriminado: false }
  ];
  const ALICUOTAS = [21, 10.5, 27, 0];

  /* ---------- Configuración ---------- */
  function defaultContable() {
    return {
      inicioSemana: 1, // 1 = lunes
      fondoCajaChica: 50000,
      cuentaCajaId: 'cf_caja', cuentaBancoId: 'cf_banco', cuentaImpuestosId: 'cf_imp',
      reservas: [
        { id: 'rs_iva', nombre: 'IVA débito fiscal', tipo: 'iva', base: 'iva', porcentaje: 100, cuentaId: 'cf_imp', activa: true },
        { id: 'rs_iibb', nombre: 'Ingresos Brutos', tipo: 'impuesto', base: 'neto', porcentaje: 3, cuentaId: 'cf_imp', activa: true },
        { id: 'rs_gan', nombre: 'Impuesto a las Ganancias (estimado)', tipo: 'impuesto', base: 'neto', porcentaje: 0, cuentaId: 'cf_imp', activa: false },
        { id: 'rs_muni', nombre: 'Tasas municipales', tipo: 'impuesto', base: 'neto', porcentaje: 0, cuentaId: 'cf_imp', activa: false }
      ]
    };
  }
  function cfg(db) {
    const d = defaultContable();
    const c = ((db.config || {}).contable) || {};
    return Object.assign(d, c, { reservas: Array.isArray(c.reservas) ? c.reservas : d.reservas });
  }
  const esRI = (db) => (((db.config || {}).prestador || {}).condicionIva || 'Responsable Inscripto') === 'Responsable Inscripto';
  const ivaAlicuota = (db) => Number((db.config || {}).ivaAlicuota != null ? db.config.ivaAlicuota : 21) || 0;

  /* ---------- Cuentas de tesorería ---------- */
  function cuentasFin(db) {
    let n = 0;
    return (db.cuentasFin || []).map((c) => {
      n += 1;
      return Object.assign({}, c, { codigo: c.codigo || `1.1.${pad(n)}` });
    });
  }
  const cuentaFin = (db, id) => cuentasFin(db).find((c) => c.id === id) || null;
  function codigoFin(db, id) {
    const c = cuentaFin(db, id);
    return c ? c.codigo : '1.1.99';
  }

  function nombreCuenta(db, codigo) {
    if (NOMBRES[codigo]) return NOMBRES[codigo];
    const cf = cuentasFin(db).find((c) => c.codigo === codigo);
    return cf ? cf.nombre : codigo;
  }

  /** Todos los movimientos de dinero: los cargados a mano más los que salen de cobros y gastos. */
  function movimientosDe(db) {
    const out = [];
    const c = cfg(db);
    (db.movimientos || []).forEach((m) => out.push(Object.assign({ auto: false }, m)));
    (db.pagos || []).filter((p) => p.estado === 'confirmado').forEach((p) => {
      const loc = (db.locatarios || []).find((l) => l.id === p.locatarioId);
      out.push({
        id: `pago:${p.id}`, fecha: p.fecha, tipo: 'ingreso', importe: r2(p.importe), origen: 'cobro', refId: p.id, auto: true,
        cuentaId: p.cuentaId || (/efectivo/i.test(p.medio || '') ? c.cuentaCajaId : c.cuentaBancoId),
        concepto: `Cobro ${loc ? loc.nombreComercial : ''}`.trim()
      });
    });
    (db.gastos || []).forEach((g) => {
      out.push({
        id: `gasto:${g.id}`, fecha: g.fecha, tipo: 'egreso', importe: r2(g.total), origen: 'gasto', refId: g.id, auto: true,
        cuentaId: g.cuentaId || c.cuentaCajaId, concepto: g.proveedor || g.descripcion || 'Gasto'
      });
    });
    return out.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.id).localeCompare(String(b.id)));
  }

  function saldoCuenta(db, cuentaId, hasta = '9999-12-31', movs = null) {
    const cf = cuentaFin(db, cuentaId);
    if (!cf) return 0;
    const desde = cf.fechaSaldo || '0000-01-01';
    let s = Number(cf.saldoInicial) || 0;
    (movs || movimientosDe(db)).forEach((m) => {
      if (m.cuentaId !== cuentaId || m.fecha < desde || m.fecha > hasta) return;
      s += m.tipo === 'ingreso' ? m.importe : -m.importe;
    });
    return r2(s);
  }
  function saldos(db, hasta) {
    const movs = movimientosDe(db);
    return cuentasFin(db).map((c) => Object.assign({}, c, { saldo: saldoCuenta(db, c.id, hasta, movs) }));
  }

  /* ---------- Caja chica: semana y cierre (arqueo) ---------- */
  function semanaDe(fecha, inicio = 1) {
    const off = (diaSemana(fecha) - inicio + 7) % 7;
    const desde = addDays(fecha, -off);
    return { desde, hasta: addDays(desde, 6) };
  }

  function cajaResumen(db, cuentaId, desde, hasta) {
    const movs = movimientosDe(db);
    const enSemana = movs.filter((m) => m.cuentaId === cuentaId && m.fecha >= desde && m.fecha <= hasta);
    const ingresos = suma(enSemana.filter((m) => m.tipo === 'ingreso'), (m) => m.importe);
    const egresos = suma(enSemana.filter((m) => m.tipo === 'egreso'), (m) => m.importe);
    const saldoInicial = saldoCuenta(db, cuentaId, addDays(desde, -1), movs);
    return { desde, hasta, saldoInicial, ingresos, egresos, saldoFinal: r2(saldoInicial + ingresos - egresos), movimientos: enSemana };
  }

  /**
   * Cierre semanal de la caja chica. Devuelve lo que hay que guardar:
   * el ajuste por diferencia de arqueo, la reposición del fondo fijo desde el banco
   * y el registro de la rendición.
   */
  function planCierreCaja(db, { cuentaId, desde, hasta, conteo, fecha, nota = '', uid = idGen }) {
    const c = cfg(db);
    const res = cajaResumen(db, cuentaId, desde, hasta);
    const conteoN = r2(conteo);
    const diferencia = r2(conteoN - res.saldoFinal);
    const reposicion = Math.max(0, r2(c.fondoCajaChica - conteoN));
    const f = fecha || hasta;
    const movimientos = [];
    if (diferencia !== 0) {
      movimientos.push({ id: uid('mov'), fecha: f, cuentaId, tipo: diferencia > 0 ? 'ingreso' : 'egreso', importe: Math.abs(diferencia), concepto: `Diferencia de arqueo (${diferencia > 0 ? 'sobrante' : 'faltante'})`, origen: 'ajuste' });
    }
    let transferId = null;
    if (reposicion > 0 && c.cuentaBancoId && c.cuentaBancoId !== cuentaId) {
      transferId = uid('trf');
      movimientos.push({ id: uid('mov'), fecha: f, cuentaId: c.cuentaBancoId, tipo: 'egreso', importe: reposicion, concepto: 'Reposición de caja chica', origen: 'reposicion', transferId });
      movimientos.push({ id: uid('mov'), fecha: f, cuentaId, tipo: 'ingreso', importe: reposicion, concepto: 'Reposición de caja chica', origen: 'reposicion', transferId });
    }
    const rendicion = {
      id: uid('rnd'), cuentaId, desde, hasta, fecha: f, fondo: c.fondoCajaChica, ingresos: res.ingresos, egresos: res.egresos,
      saldoInicial: res.saldoInicial, saldoSistema: res.saldoFinal, conteo: conteoN, diferencia,
      reposicion: transferId ? reposicion : 0, estado: 'cerrada', nota
    };
    return { rendicion, movimientos, resumen: res };
  }

  /* ---------- Gastos: desglose de IVA ---------- */
  /**
   * Desglosa un gasto. `total` es lo que se pagó, `otros` son percepciones u otros
   * tributos incluidos en el total. Solo la Factura A discrimina IVA computable.
   */
  function desglosarGasto({ tipo, total, alicuota, otros = 0, cuitProveedor = '', emisorRI = true }) {
    const t = r2(total);
    const o = r2(otros);
    const base = r2(t - o);
    const a = Number(alicuota) || 0;
    const tipoDef = TIPOS_COMPROBANTE.find((x) => x.id === tipo) || TIPOS_COMPROBANTE[3];
    if (tipoDef.id === 'A' && a > 0) {
      const neto = r2(base / (1 + a / 100));
      const iva = r2(base - neto);
      const cuitOk = cuitLimpio(cuitProveedor).length === 11;
      return { neto, iva, otros: o, total: t, alicuota: a, computaIva: emisorRI && cuitOk, aviso: !emisorRI ? 'Tu condición frente al IVA no permite tomar crédito fiscal.' : !cuitOk ? 'Cargá el CUIT del proveedor para tomar el IVA.' : '' };
    }
    return {
      neto: base, iva: 0, otros: o, total: t, alicuota: 0, computaIva: false,
      aviso: tipoDef.id === 'A' ? '' : 'Este comprobante no da crédito fiscal: el IVA queda como parte del costo. Para recuperarlo pedí Factura A a nombre de la empresa, con su CUIT.'
    };
  }

  /* ---------- Reserva de impuestos ---------- */
  function contratosDelResumen(r) {
    const lineas = (r && r.snapshot && r.snapshot.lineas) || [];
    const abonos = lineas.filter((l) => l.tipo === 'abono');
    const total = suma(abonos, (l) => l.neto);
    if (!abonos.length || total <= 0) return [{ contrato: '(sin contrato)', peso: 1 }];
    const por = {};
    abonos.forEach((l) => { por[l.referencia || '(sin contrato)'] = (por[l.referencia || '(sin contrato)'] || 0) + (Number(l.neto) || 0); });
    return Object.keys(por).map((k) => ({ contrato: k, peso: por[k] / total }));
  }

  /** Cuánto separar de un cobro, por regla, y cómo se reparte entre los contratos. */
  function reservaDePago(db, pago) {
    const c = cfg(db);
    const ri = esRI(db);
    const r = (db.resumenes || []).find((x) => x.id === pago.resumenId);
    const imp = r2(pago.importe);
    let neto, iva;
    if (r && r.snapshot && r.snapshot.totales && r.snapshot.totales.total > 0) {
      const t = r.snapshot.totales;
      const ratio = imp / t.total;
      neto = r2(t.subtotal * ratio);
      iva = ri ? r2(t.iva * ratio) : 0;
      if (!ri) neto = imp;
    } else if (ri) {
      const a = ivaAlicuota(db);
      neto = r2(imp / (1 + a / 100));
      iva = r2(imp - neto);
    } else { neto = imp; iva = 0; }
    const lineas = c.reservas.filter((x) => x.activa && Number(x.porcentaje) > 0).map((x) => {
      const baseV = x.base === 'iva' ? iva : x.base === 'total' ? imp : neto;
      return { reglaId: x.id, nombre: x.nombre, tipo: x.tipo, porcentaje: Number(x.porcentaje), base: x.base, importe: r2((baseV * Number(x.porcentaje)) / 100), cuentaId: x.cuentaId || c.cuentaImpuestosId };
    }).filter((l) => l.importe > 0);
    const aSeparar = suma(lineas, (l) => l.importe);
    const contratos = contratosDelResumen(r);
    const porContrato = contratos.map((k) => ({
      contrato: k.contrato,
      importe: r2(imp * k.peso),
      aSeparar: r2(aSeparar * k.peso),
      libre: r2((imp - aSeparar) * k.peso),
      lineas: lineas.map((l) => ({ nombre: l.nombre, importe: r2(l.importe * k.peso) }))
    }));
    return { pagoId: pago.id, importe: imp, neto, iva, lineas, aSeparar, libre: r2(imp - aSeparar), porContrato };
  }

  /** Reserva de cada cobro confirmado: lo ya transferido queda fijo; lo pendiente se calcula con las reglas vigentes. */
  function reservasDe(db) {
    const guardadas = {};
    (db.reservasImpuestos || []).forEach((x) => { guardadas[x.pagoId] = x; });
    const movs = movimientosDe(db);
    return (db.pagos || []).filter((p) => p.estado === 'confirmado').map((p) => {
      const loc = (db.locatarios || []).find((l) => l.id === p.locatarioId);
      const res = (db.resumenes || []).find((x) => x.id === p.resumenId);
      const g = guardadas[p.id];
      const mov = movs.find((m) => m.id === `pago:${p.id}`);
      const calc = g ? { pagoId: p.id, importe: g.importe, neto: g.neto, iva: g.iva, lineas: g.lineas, aSeparar: g.aSeparar, libre: g.libre, porContrato: g.porContrato } : reservaDePago(db, p);
      return Object.assign({ pago: p, locatario: loc ? loc.nombreComercial : '', resumen: res ? res.numero : '', cuentaOrigenId: mov ? mov.cuentaId : cfg(db).cuentaBancoId, estado: g ? 'transferida' : 'pendiente', fechaTransferencia: g ? g.fecha : null }, calc);
    }).sort((a, b) => String(b.pago.fecha).localeCompare(String(a.pago.fecha)));
  }

  /** Qué hay que transferir y a qué cuenta, agrupando los cobros pendientes por cuenta de destino. */
  function pendientesPorCuenta(db) {
    const grupos = {};
    reservasDe(db).filter((x) => x.estado === 'pendiente').forEach((x) => {
      x.lineas.forEach((l) => {
        const k = `${x.cuentaOrigenId}>${l.cuentaId}`;
        const g = grupos[k] || (grupos[k] = { origenId: x.cuentaOrigenId, destinoId: l.cuentaId, importe: 0, cobros: new Set(), porRegla: {} });
        g.importe = r2(g.importe + l.importe);
        g.cobros.add(x.pago.id);
        g.porRegla[l.nombre] = r2((g.porRegla[l.nombre] || 0) + l.importe);
      });
    });
    return Object.values(grupos).map((g) => Object.assign(g, { cobros: g.cobros.size }));
  }

  /** Movimientos y registros a guardar al transferir la reserva de los cobros indicados. */
  function planTransferenciaReservas(db, pagoIds, { fecha = hoyStr(), uid = idGen } = {}) {
    const sel = reservasDe(db).filter((x) => x.estado === 'pendiente' && (!pagoIds || pagoIds.includes(x.pago.id)));
    const grupos = {};
    sel.forEach((x) => x.lineas.forEach((l) => {
      const k = `${x.cuentaOrigenId}>${l.cuentaId}`;
      (grupos[k] = grupos[k] || { origenId: x.cuentaOrigenId, destinoId: l.cuentaId, importe: 0, pagos: new Set() });
      grupos[k].importe = r2(grupos[k].importe + l.importe);
      grupos[k].pagos.add(x.pago.id);
    }));
    const movimientos = [];
    const porPago = {};
    Object.values(grupos).forEach((g) => {
      if (g.origenId === g.destinoId || g.importe <= 0) return;
      const transferId = uid('trf');
      movimientos.push({ id: uid('mov'), fecha, cuentaId: g.origenId, tipo: 'egreso', importe: g.importe, concepto: `Reserva de impuestos (${g.pagos.size} ${g.pagos.size === 1 ? 'cobro' : 'cobros'})`, origen: 'reserva', transferId });
      movimientos.push({ id: uid('mov'), fecha, cuentaId: g.destinoId, tipo: 'ingreso', importe: g.importe, concepto: `Reserva de impuestos (${g.pagos.size} ${g.pagos.size === 1 ? 'cobro' : 'cobros'})`, origen: 'reserva', transferId });
      g.pagos.forEach((p) => { (porPago[p] = porPago[p] || []).push(transferId); });
    });
    const reservas = sel.map((x) => ({
      id: uid('rsv'), pagoId: x.pago.id, estado: 'transferida', fecha, importe: x.importe, neto: x.neto, iva: x.iva, lineas: x.lineas,
      aSeparar: x.aSeparar, libre: x.libre, porContrato: x.porContrato, transferIds: porPago[x.pago.id] || []
    }));
    return { movimientos, reservas, total: suma(sel, (x) => x.aSeparar) };
  }

  /** Resumen por contrato: cuánto se cobró, cuánto hay que separar y cuánto queda libre. */
  function reservaPorContrato(db, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    const por = {};
    reservasDe(db).filter((x) => x.pago.fecha >= desde && x.pago.fecha <= hasta).forEach((x) => {
      x.porContrato.forEach((k) => {
        const e = por[k.contrato] || (por[k.contrato] = { contrato: k.contrato, cobrado: 0, aSeparar: 0, libre: 0, transferido: 0, porRegla: {} });
        e.cobrado = r2(e.cobrado + k.importe);
        e.aSeparar = r2(e.aSeparar + k.aSeparar);
        e.libre = r2(e.libre + k.libre);
        if (x.estado === 'transferida') e.transferido = r2(e.transferido + k.aSeparar);
        k.lineas.forEach((l) => { e.porRegla[l.nombre] = r2((e.porRegla[l.nombre] || 0) + l.importe); });
      });
    });
    return Object.values(por).map((e) => {
      const ct = (db.contratos || []).find((c) => c.numero === e.contrato);
      const loc = ct ? (db.locatarios || []).find((l) => l.id === ct.locatarioId) : null;
      return Object.assign(e, { cliente: loc ? loc.nombreComercial : '' });
    }).sort((a, b) => b.cobrado - a.cobrado);
  }

  /* ---------- Libros de IVA ---------- */
  function ivaVentas(db, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    const ri = esRI(db);
    return (db.resumenes || []).filter((r) => r.estado === 'emitido').map((r) => {
      const fac = (db.facturas || []).filter((f) => f.resumenId === r.id).sort((a, b) => String(a.creadoEn).localeCompare(String(b.creadoEn))).pop();
      const t = (r.snapshot || {}).totales || {};
      const l = (r.snapshot || {}).locatario || {};
      const neto = r2(t.subtotal != null ? t.subtotal : r.total);
      const iva = ri ? r2(t.iva || 0) : 0;
      return {
        resumenId: r.id, fecha: fechaLocal(r.emitidoEn), cliente: l.razonSocial || l.nombreComercial || '', cuit: l.cuit || '',
        condicionIva: l.condicionIva || '', resumen: r.numero,
        comprobante: fac && fac.numero ? `${fac.letra} ${String(fac.puntoVenta).padStart(4, '0')}-${String(fac.numero).padStart(8, '0')}` : '',
        cae: fac && fac.cae ? fac.cae : '', facturado: !!(fac && fac.estado === 'autorizada'),
        neto, iva, total: r2(neto + iva), alicuota: Number(t.alicuota) || 0
      };
    }).filter((x) => x.fecha >= desde && x.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.resumen.localeCompare(b.resumen));
  }

  function ivaCompras(db, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    return (db.gastos || []).filter((g) => g.computaIva && g.fecha >= desde && g.fecha <= hasta).map((g) => ({
      gastoId: g.id, fecha: g.fecha, proveedor: g.proveedor || '', cuit: g.cuitProveedor || '',
      comprobante: `${(TIPOS_COMPROBANTE.find((t) => t.id === g.tipoComprobante) || {}).nombre || ''} ${g.puntoVenta || ''}${g.puntoVenta && g.numero ? '-' : ''}${g.numero || ''}`.trim(),
      neto: r2(g.neto), iva: r2(g.iva), otros: r2(g.otros || 0), total: r2(g.total), alicuota: Number(g.alicuota) || 0
    })).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  /** Posición de IVA mes a mes: débito, crédito, saldo a pagar y saldo técnico a favor que se arrastra. */
  function posicionIva(db, anio) {
    const v = ivaVentas(db);
    const c = ivaCompras(db);
    const pagos = (db.movimientos || []).filter((m) => m.origen === 'impuesto' && m.rubro === 'iva' && m.tipo === 'egreso');
    let aFavor = 0;
    // El saldo a favor de meses anteriores al año pedido se arrastra
    const primeros = [...v.map((x) => periodo(x.fecha)), ...c.map((x) => periodo(x.fecha))].sort()[0];
    const desdeP = primeros && primeros < `${anio}-01` ? primeros : `${anio}-01`;
    const meses = [];
    for (let p = desdeP; p <= `${anio}-12`; p = (() => { const [y, m] = p.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`; })()) meses.push(p);
    const filas = meses.map((p) => {
      const debito = suma(v.filter((x) => periodo(x.fecha) === p), (x) => x.iva);
      const credito = suma(c.filter((x) => periodo(x.fecha) === p), (x) => x.iva);
      const anterior = aFavor;
      const neto = r2(debito - credito - anterior);
      const aPagar = Math.max(0, neto);
      aFavor = Math.max(0, r2(-neto));
      const pagado = suma(pagos.filter((m) => periodo(m.fecha) === p), (m) => m.importe);
      return { periodo: p, debito, credito, saldoFavorAnterior: anterior, aPagar, saldoFavor: aFavor, pagadoEnElMes: pagado };
    });
    return filas.filter((f) => f.periodo.startsWith(String(anio)));
  }

  /* ---------- Libro diario ---------- */
  function asientos(db, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    const lista = [];
    let orden = 0;
    const push = (fecha, glosa, origen, refId, lineas) => {
      const ls = lineas.filter((l) => (l.debe || 0) > 0.004 || (l.haber || 0) > 0.004).map((l) => ({ cuenta: l.cuenta, debe: r2(l.debe || 0), haber: r2(l.haber || 0) }));
      if (!ls.length) return;
      const d = suma(ls, (l) => l.debe), h = suma(ls, (l) => l.haber);
      // Diferencias de redondeo de centavos: se absorben en la última línea del haber
      const diff = r2(d - h);
      if (diff !== 0 && Math.abs(diff) <= 0.05) {
        const idx = ls.map((l, i) => (l.haber > 0 ? i : -1)).filter((i) => i >= 0).pop();
        if (idx !== undefined) ls[idx].haber = r2(ls[idx].haber + diff);
      }
      lista.push({ fecha, glosa, origen, refId, orden: orden++, lineas: ls });
    };
    const c = cfg(db);
    const ri = esRI(db);
    const cf = cuentasFin(db);
    const cod = (id) => codigoFin(db, id);

    // Apertura
    cf.forEach((x) => {
      const s = Number(x.saldoInicial) || 0;
      if (s) push(x.fechaSaldo || '0000-01-01', `Saldo inicial · ${x.nombre}`, 'apertura', x.id, s > 0 ? [{ cuenta: x.codigo, debe: s }, { cuenta: C.patrimonioInicial, haber: s }] : [{ cuenta: C.patrimonioInicial, debe: -s }, { cuenta: x.codigo, haber: -s }]);
    });

    // Ventas: resúmenes emitidos (devengado) y el impuesto sobre los ingresos
    (db.resumenes || []).filter((r) => r.estado === 'emitido').forEach((r) => {
      const snap = r.snapshot || {};
      const t = snap.totales || {};
      const fecha = fechaLocal(r.emitidoEn);
      const por = {};
      (snap.lineas || []).forEach((l) => { por[l.cuenta || '4.1.01'] = (por[l.cuenta || '4.1.01'] || 0) + (Number(l.neto) || 0); });
      const ls = Object.keys(por).sort().map((k) => ({ cuenta: k, haber: r2(por[k]) }));
      const iva = ri ? r2(t.iva || 0) : 0;
      if (iva) ls.push({ cuenta: C.ivaDebito, haber: iva });
      const total = suma(ls, (l) => l.haber);
      push(fecha, `Venta · ${r.numero} · ${(snap.locatario || {}).nombreComercial || ''}`, 'venta', r.id, [{ cuenta: C.deudores, debe: total }, ...ls]);
      const neto = r2(t.subtotal || 0);
      const imp = suma(c.reservas.filter((x) => x.activa && x.tipo === 'impuesto' && x.base === 'neto'), (x) => (neto * Number(x.porcentaje)) / 100);
      if (imp > 0) push(fecha, `Impuestos sobre los ingresos · ${r.numero}`, 'devengo-impuestos', r.id, [{ cuenta: C.impuestosVentas, debe: imp }, { cuenta: C.impuestosPagar, haber: imp }]);
    });

    // Cobros
    movimientosDe(db).filter((m) => m.origen === 'cobro').forEach((m) => push(m.fecha, m.concepto, 'cobro', m.refId, [{ cuenta: cod(m.cuentaId), debe: m.importe }, { cuenta: C.deudores, haber: m.importe }]));

    // Gastos
    (db.gastos || []).forEach((g) => {
      const rub = RUBROS.find((x) => x.id === g.rubro) || RUBROS[RUBROS.length - 1];
      const credito = g.computaIva ? r2(g.iva) : 0;
      const gasto = r2(g.total - credito);
      push(g.fecha, `Gasto · ${g.proveedor || g.descripcion || rub.nombre}`, 'gasto', g.id, [{ cuenta: rub.cuenta, debe: gasto }, ...(credito ? [{ cuenta: C.creditoIva, debe: credito }] : []), { cuenta: cod(g.cuentaId || c.cuentaCajaId), haber: r2(g.total) }]);
    });

    // Movimientos de tesorería cargados a mano
    const porTransfer = {};
    (db.movimientos || []).forEach((m) => {
      if (m.transferId) { (porTransfer[m.transferId] = porTransfer[m.transferId] || []).push(m); return; }
      const cu = cod(m.cuentaId);
      const imp = r2(m.importe);
      const ing = m.tipo === 'ingreso';
      let contra = m.contra;
      if (m.origen === 'aporte') contra = C.aportes;
      else if (m.origen === 'retiro') contra = C.retiros;
      else if (m.origen === 'impuesto') contra = m.rubro === 'iva' ? C.ivaDebito : m.rubro === 'otro' ? '5.1.07' : C.impuestosPagar;
      else if (m.origen === 'comision') contra = '5.1.08';
      else if (m.origen === 'ajuste') contra = C.difCaja;
      else if (!contra) contra = ing ? C.otrosIngresos : '5.1.99';
      push(m.fecha, m.concepto || m.origen, m.origen || 'manual', m.id, ing ? [{ cuenta: cu, debe: imp }, { cuenta: contra, haber: imp }] : [{ cuenta: contra, debe: imp }, { cuenta: cu, haber: imp }]);
    });
    // Transferencias entre cuentas propias: un asiento por cada par
    Object.keys(porTransfer).forEach((tid) => {
      const par = porTransfer[tid];
      const sale = par.find((m) => m.tipo === 'egreso'), entra = par.find((m) => m.tipo === 'ingreso');
      if (!sale || !entra) return;
      push(entra.fecha, entra.concepto || 'Transferencia entre cuentas', entra.origen || 'transferencia', tid, [{ cuenta: cod(entra.cuentaId), debe: r2(entra.importe) }, { cuenta: cod(sale.cuentaId), haber: r2(sale.importe) }]);
    });

    return lista.filter((a) => a.fecha >= desde && a.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden).map((a, i) => Object.assign(a, { n: i + 1 }));
  }

  /* ---------- Mayor, sumas y saldos ---------- */
  function sumasYSaldos(db, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    const por = {};
    asientos(db, { desde, hasta }).forEach((a) => a.lineas.forEach((l) => {
      const e = por[l.cuenta] || (por[l.cuenta] = { cuenta: l.cuenta, debe: 0, haber: 0 });
      e.debe = r2(e.debe + l.debe); e.haber = r2(e.haber + l.haber);
    }));
    const filas = Object.values(por).map((e) => Object.assign(e, { nombre: nombreCuenta(db, e.cuenta), saldoDeudor: Math.max(0, r2(e.debe - e.haber)), saldoAcreedor: Math.max(0, r2(e.haber - e.debe)) })).sort((a, b) => a.cuenta.localeCompare(b.cuenta));
    return { filas, totalDebe: suma(filas, (f) => f.debe), totalHaber: suma(filas, (f) => f.haber) };
  }

  function mayor(db, cuenta, { desde = '0000-01-01', hasta = '9999-12-31' } = {}) {
    let saldo = 0;
    asientos(db, { hasta: addDays(desde, -1) }).forEach((a) => a.lineas.forEach((l) => { if (l.cuenta === cuenta) saldo = r2(saldo + l.debe - l.haber); }));
    const inicial = saldo;
    const filas = [];
    asientos(db, { desde, hasta }).forEach((a) => a.lineas.forEach((l) => {
      if (l.cuenta !== cuenta) return;
      saldo = r2(saldo + l.debe - l.haber);
      filas.push({ fecha: a.fecha, asiento: a.n, glosa: a.glosa, debe: l.debe, haber: l.haber, saldo });
    }));
    return { cuenta, nombre: nombreCuenta(db, cuenta), saldoInicial: inicial, filas, saldoFinal: saldo };
  }

  /* ---------- Estado de resultados y balance ---------- */
  function estadoResultados(db, { desde, hasta }) {
    const ss = sumasYSaldos(db, { desde, hasta });
    const ingresos = ss.filas.filter((f) => f.cuenta[0] === '4').map((f) => ({ cuenta: f.cuenta, nombre: f.nombre, importe: r2(f.haber - f.debe) }));
    const gastos = ss.filas.filter((f) => f.cuenta[0] === '5').map((f) => ({ cuenta: f.cuenta, nombre: f.nombre, importe: r2(f.debe - f.haber) }));
    const totalIngresos = suma(ingresos, (x) => x.importe);
    const totalGastos = suma(gastos, (x) => x.importe);
    return { desde, hasta, ingresos, gastos, totalIngresos, totalGastos, resultado: r2(totalIngresos - totalGastos), margen: totalIngresos ? r2(((totalIngresos - totalGastos) / totalIngresos) * 100) : 0 };
  }

  function balance(db, hasta) {
    const anio = String(hasta).slice(0, 4);
    const ini = `${anio}-01-01`;
    const total = sumasYSaldos(db, { hasta }).filas;
    const previo = sumasYSaldos(db, { hasta: addDays(ini, -1) }).filas;
    const resultadoAnterior = r2(suma(previo.filter((f) => f.cuenta[0] === '4'), (f) => f.haber - f.debe) - suma(previo.filter((f) => f.cuenta[0] === '5'), (f) => f.debe - f.haber));
    const resultadoTotal = r2(suma(total.filter((f) => f.cuenta[0] === '4'), (f) => f.haber - f.debe) - suma(total.filter((f) => f.cuenta[0] === '5'), (f) => f.debe - f.haber));
    const resultadoEjercicio = r2(resultadoTotal - resultadoAnterior);
    const grupo = (pref, signo) => total.filter((f) => f.cuenta[0] === pref).map((f) => ({ cuenta: f.cuenta, nombre: f.nombre, saldo: r2(signo * (f.debe - f.haber)) })).filter((f) => Math.abs(f.saldo) >= 0.005);
    const activo = grupo('1', 1), pasivo = grupo('2', -1), patrimonio = grupo('3', -1);
    if (Math.abs(resultadoAnterior) >= 0.005) patrimonio.push({ cuenta: '3.9.01', nombre: 'Resultados de ejercicios anteriores', saldo: resultadoAnterior });
    patrimonio.push({ cuenta: '3.9.02', nombre: 'Resultado del ejercicio', saldo: resultadoEjercicio });
    const totalActivo = suma(activo, (x) => x.saldo), totalPasivo = suma(pasivo, (x) => x.saldo), totalPatrimonio = suma(patrimonio, (x) => x.saldo);
    return { hasta, activo, pasivo, patrimonio, totalActivo, totalPasivo, totalPatrimonio, cuadra: Math.abs(totalActivo - totalPasivo - totalPatrimonio) < 0.05, resultadoEjercicio };
  }

  /* ---------- Estadísticas ---------- */
  function estadisticas(db, anio) {
    const meses = mesesDe(anio);
    const ventas = ivaVentas(db);
    const movs = movimientosDe(db);
    const serie = meses.map((p) => {
      const v = ventas.filter((x) => periodo(x.fecha) === p);
      const g = (db.gastos || []).filter((x) => periodo(x.fecha) === p);
      const ingresos = suma(v, (x) => x.neto);
      const gastos = suma(g, (x) => (x.computaIva ? x.neto + (x.otros || 0) : x.total));
      const cobrado = suma(movs.filter((m) => m.origen === 'cobro' && periodo(m.fecha) === p), (m) => m.importe);
      return { periodo: p, ingresos, gastos, resultado: r2(ingresos - gastos), cobrado, ivaDebito: suma(v, (x) => x.iva), ivaCredito: suma(g.filter((x) => x.computaIva), (x) => x.iva) };
    });
    const porCliente = {};
    ventas.filter((x) => x.fecha.startsWith(String(anio))).forEach((x) => { porCliente[x.cliente] = r2((porCliente[x.cliente] || 0) + x.neto); });
    const clientes = Object.keys(porCliente).map((k) => ({ cliente: k, neto: porCliente[k] })).sort((a, b) => b.neto - a.neto);
    const rubros = RUBROS.map((r) => ({ rubro: r.nombre, id: r.id, total: suma((db.gastos || []).filter((g) => g.rubro === r.id && g.fecha.startsWith(String(anio))), (g) => (g.computaIva ? g.neto + (g.otros || 0) : g.total)) })).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
    const cats = {};
    (db.resumenes || []).filter((r) => r.estado === 'emitido' && fechaLocal(r.emitidoEn).startsWith(String(anio))).forEach((r) => ((r.snapshot || {}).lineas || []).forEach((l) => { cats[l.categoriaNombre || 'Otros'] = r2((cats[l.categoriaNombre || 'Otros'] || 0) + (Number(l.neto) || 0)); }));
    const categorias = Object.keys(cats).map((k) => ({ categoria: k, neto: cats[k] })).sort((a, b) => b.neto - a.neto);
    // Días promedio de cobro: de la emisión del resumen al pago
    const dias = [];
    (db.pagos || []).filter((p) => p.estado === 'confirmado').forEach((p) => {
      const r = (db.resumenes || []).find((x) => x.id === p.resumenId);
      if (r) dias.push(Math.max(0, diffDias(fechaLocal(r.emitidoEn), p.fecha)));
    });
    const totalIng = suma(serie, (s) => s.ingresos), totalGas = suma(serie, (s) => s.gastos);
    const aCobrar = suma((db.resumenes || []).filter((r) => r.estado === 'emitido'), (r) => r.total) - suma((db.pagos || []).filter((p) => p.estado === 'confirmado'), (p) => p.importe);
    return {
      anio, serie, clientes, rubros, categorias, totalIngresos: totalIng, totalGastos: totalGas, resultado: r2(totalIng - totalGas),
      margen: totalIng ? r2(((totalIng - totalGas) / totalIng) * 100) : 0,
      diasCobro: dias.length ? Math.round(dias.reduce((a, b) => a + b, 0) / dias.length) : null,
      aCobrar: Math.max(0, r2(aCobrar)), cantidadGastos: (db.gastos || []).filter((g) => g.fecha.startsWith(String(anio))).length
    };
  }

  /* ---------- Lista de control previa al cierre ---------- */
  function preCierre(db, anio, hoy = hoyStr()) {
    const y = String(anio);
    const gastos = (db.gastos || []).filter((g) => g.fecha.startsWith(y));
    const sinComp = gastos.filter((g) => g.tipoComprobante === 'sinComprobante');
    const sinAdj = gastos.filter((g) => g.tipoComprobante === 'A' && !g.docId);
    const descuadre = gastos.filter((g) => Math.abs(r2((g.neto || 0) + (g.iva || 0) + (g.otros || 0)) - r2(g.total)) > 0.02);
    const sinFactura = ivaVentas(db).filter((v) => v.fecha.startsWith(y) && !v.facturado);
    const reservaPend = reservasDe(db).filter((x) => x.estado === 'pendiente');
    const c = cfg(db);
    const rend = db.rendiciones || [];
    const sem = semanaDe(hoy, c.inicioSemana);
    const semanasSinCierre = [];
    const movCaja = movimientosDe(db).filter((m) => m.cuentaId === c.cuentaCajaId && m.fecha < sem.desde && m.fecha.startsWith(y));
    const semanasConMov = [...new Set(movCaja.map((m) => semanaDe(m.fecha, c.inicioSemana).hasta))];
    semanasConMov.forEach((h) => { if (!rend.some((r) => r.cuentaId === c.cuentaCajaId && r.hasta === h)) semanasSinCierre.push(h); });
    const informados = (db.pagos || []).filter((p) => p.estado === 'informado');
    const sinCuit = (db.locatarios || []).filter((l) => !cuitLimpio(l.cuit) && (db.resumenes || []).some((r) => r.locatarioId === l.id));
    const sinSaldo = cuentasFin(db).filter((x) => !x.fechaSaldo);
    const dif = rend.filter((r) => r.hasta.startsWith(y) && r.diferencia !== 0);
    const bal = balance(db, `${y}-12-31`);
    const items = [
      { id: 'balance', titulo: 'El balance cuadra', cantidad: bal.cuadra ? 0 : 1, detalle: bal.cuadra ? 'Activo = pasivo + patrimonio neto.' : 'El activo no es igual a pasivo + patrimonio. Revisá los asientos.', gravedad: bal.cuadra ? 'ok' : 'error', ruta: '#libros-balance' },
      { id: 'sinFactura', titulo: 'Resúmenes emitidos sin factura ARCA', cantidad: sinFactura.length, detalle: 'Cada resumen es una venta: si no tiene factura electrónica, no entra en el libro de IVA ventas oficial.', gravedad: sinFactura.length ? 'aviso' : 'ok', ruta: '#facturacion' },
      { id: 'informados', titulo: 'Pagos informados sin confirmar', cantidad: informados.length, detalle: 'Mientras no se confirmen, no figuran como cobrados.', gravedad: informados.length ? 'aviso' : 'ok', ruta: '#cobros' },
      { id: 'reserva', titulo: 'Reserva de impuestos sin transferir', cantidad: reservaPend.length, detalle: 'Cobros cuya parte de impuestos todavía no se pasó a la cuenta de impuestos.', gravedad: reservaPend.length ? 'aviso' : 'ok', ruta: '#impuestos' },
      { id: 'sinComp', titulo: 'Gastos sin comprobante', cantidad: sinComp.length, detalle: 'No dan crédito fiscal y pueden no ser deducibles.', gravedad: sinComp.length ? 'aviso' : 'ok', ruta: '#gastos' },
      { id: 'sinAdj', titulo: 'Facturas A sin foto o archivo adjunto', cantidad: sinAdj.length, detalle: 'Conviene guardar el comprobante de respaldo de cada crédito fiscal.', gravedad: sinAdj.length ? 'aviso' : 'ok', ruta: '#gastos' },
      { id: 'descuadre', titulo: 'Gastos con importes que no suman', cantidad: descuadre.length, detalle: 'Neto + IVA + otros tributos debe ser igual al total.', gravedad: descuadre.length ? 'error' : 'ok', ruta: '#gastos' },
      { id: 'semanas', titulo: 'Semanas de caja chica sin cierre', cantidad: semanasSinCierre.length, detalle: 'Hacé el arqueo de cada semana para dejar la caja conciliada.', gravedad: semanasSinCierre.length ? 'aviso' : 'ok', ruta: '#cajachica' },
      { id: 'difCaja', titulo: 'Diferencias de arqueo en el año', cantidad: dif.length, detalle: dif.length ? `Total: ${r2(suma(dif, (r) => r.diferencia))}.` : 'Sin diferencias.', gravedad: dif.length ? 'aviso' : 'ok', ruta: '#cajachica' },
      { id: 'sinCuit', titulo: 'Clientes facturados sin CUIT', cantidad: sinCuit.length, detalle: 'Hace falta el CUIT para la Factura A y para el libro de IVA.', gravedad: sinCuit.length ? 'aviso' : 'ok', ruta: '#legajos' },
      { id: 'saldos', titulo: 'Cuentas sin fecha de saldo inicial', cantidad: sinSaldo.length, detalle: 'Indicá con qué saldo arranca cada cuenta y desde qué fecha.', gravedad: sinSaldo.length ? 'aviso' : 'ok', ruta: '#tesoreria' }
    ];
    return items;
  }

  /* ---------- Cuentas por defecto ---------- */
  function cuentasIniciales(desde = hoyStr()) {
    return [
      { id: 'cf_caja', nombre: 'Caja chica', tipo: 'caja', codigo: '1.1.01', saldoInicial: 0, fechaSaldo: desde, activa: true },
      { id: 'cf_banco', nombre: 'Banco · cuenta operativa', tipo: 'banco', codigo: '1.1.02', banco: '', cbu: '', alias: '', saldoInicial: 0, fechaSaldo: desde, activa: true },
      { id: 'cf_imp', nombre: 'Banco · cuenta de impuestos', tipo: 'impuestos', codigo: '1.1.03', banco: '', cbu: '', alias: '', saldoInicial: 0, fechaSaldo: desde, activa: true }
    ];
  }

  /* ---------- Exportación ---------- */
  const num = (n) => r2(n || 0).toFixed(2).replace('.', ',');
  function csv(filas, sep = ';') {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[";\n\r]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return '﻿' + filas.map((f) => f.map(cell).join(sep)).join('\r\n');
  }

  return {
    RUBROS, TIPOS_COMPROBANTE, ALICUOTAS, CUENTAS: C, NOMBRES,
    util: { r2, hoyStr, addDays, diaSemana, diffDias, fechaLocal, periodo, mesesDe, num, csv, idGen, cuitLimpio },
    defaultContable, cfg, esRI, cuentasFin, cuentaFin, codigoFin, nombreCuenta, cuentasIniciales,
    movimientosDe, saldoCuenta, saldos, semanaDe, cajaResumen, planCierreCaja,
    desglosarGasto,
    reservaDePago, reservasDe, pendientesPorCuenta, planTransferenciaReservas, reservaPorContrato,
    ivaVentas, ivaCompras, posicionIva,
    asientos, sumasYSaldos, mayor, estadoResultados, balance,
    estadisticas, preCierre
  };
});
