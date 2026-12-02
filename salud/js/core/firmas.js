/* ==========================================================================
   Sistema de Gestión en Salud · Dirección médica: firma hash (núcleo)
   ---------------------------------------------------------------------------
   · Todo lo que es liquidación de prestadores y compra de medicamentos,
     insumos médicos y prestaciones necesita la FIRMA del Director médico
     antes de pagarse. Sin firma válida, Finanzas no puede registrar el pago.
   · Se firma un DOCUMENTO CANÓNICO (JSON con las claves ordenadas) que
     reúne todo lo que el médico revisó: prestador o proveedor, comprobante,
     cada prestación con su valor de convenio y su débito, auditorías,
     totales y la huella SHA-256 de los archivos adjuntos. Su hash SHA-256
     es lo que firma (Ed25519 en el servidor).
   · Si el documento cambia después de firmado, el hash ya no coincide: la
     firma queda INVALIDADA y el pago se vuelve a bloquear.
   Sirve en el navegador (SALUD.firmas) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./prestacional.js'), require('./credenciales.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.firmas = factory(root.SALUD.calculos, root.SALUD.prestacional, root.SALUD.credenciales);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, prest, cred) {
  'use strict';

  const { fechas, r2 } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const VERSION_DOC = 1;

  /* ---------- Configuración ---------- */
  const CONFIG_BASE = { categorias: ['prestaciones', 'medicamentos', 'insumos', 'honorarios-medicos'] };
  const config = (db) => Object.assign({}, CONFIG_BASE, ((db && db.config) || {}).firmaMedica || {});

  /* ---------- JSON canónico y hash ---------- */
  /** JSON con las claves ordenadas y sin valores indefinidos: el mismo objeto da siempre el mismo texto. */
  function canonico(x) {
    if (x === null || typeof x !== 'object') return JSON.stringify(x === undefined ? null : typeof x === 'number' ? r2(x) : x);
    if (Array.isArray(x)) return `[${x.map(canonico).join(',')}]`;
    return `{${Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonico(x[k])}`).join(',')}}`;
  }
  const hashDe = (doc) => cred.hex(cred.sha256(canonico(doc)));
  /** Texto exacto que se firma: ata el hash a la firma, al documento y al momento. */
  const textoFirmado = (f, firmadoEn) => `SGS-FIRMA-1|${f.id}|${f.tipo}|${f.refId}|${f.hash}|${firmadoEn}`;

  /* ---------- Documentos ---------- */
  const adjuntosDe = (db, entidad, id) => L(db, 'documentos').filter((d) => d.entidad === entidad && d.entidadId === id)
    .map((d) => ({ nombre: d.nombre, categoria: d.categoria || '', sha256: d.sha256 || null, tamano: num(d.tamano) }))
    .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));

  /**
   * Documento de una liquidación: lo que el médico revisa y firma.
   * Antes de aprobar se valoriza con los convenios vigentes; ya aprobada, con los importes congelados.
   */
  function documentoLiquidacion(db, liq, { forzada = false } = {}) {
    const p = L(db, 'prestadores').find((x) => x.id === liq.prestadorId) || {};
    const congelada = liq.valorizacion && (liq.estado === 'Aprobada' || liq.estado === 'Pagada');
    const v = congelada ? null : prest.valorizar(db, liq);
    const vl = congelada ? liq.valorizacion.lineas : v.lineas;
    const tot = congelada ? liq.valorizacion.totales : v.totales;
    const ajustes = congelada ? (liq.valorizacion.ajustes || []) : v.ajustes;
    const f = liq.factura || {};
    return {
      version: VERSION_DOC,
      tipo: 'liquidacion',
      id: liq.id,
      prestador: { id: p.id || liq.prestadorId, nombre: prest.nombre(p), cuit: p.cuit || '', tipo: p.tipo || '' },
      periodo: liq.periodo,
      ambito: liq.tipo,
      factura: { tipo: f.tipo || '', puntoVenta: f.puntoVenta || '', numero: f.numero || '', fecha: f.fecha || '', importe: num(f.importe) },
      prestaciones: (liq.lineas || []).map((l, i) => {
        const x = vl.find((y) => y.indice === i) || vl[i] || {};
        return { n: i + 1, fecha: l.fecha || '', afiliado: l.afiliado || '', codigo: l.codigo || '', descripcion: l.descripcion || '', cantidad: num(l.cantidad) || 1, autorizacion: l.autorizacion || '', facturado: num(l.importe), valorUnitario: x.valorUnitario == null ? null : num(x.valorUnitario), convenio: x.importeConvenio == null ? null : num(x.importeConvenio), debito: num(x.debito), motivo: x.debito > 0 ? x.motivo || '' : '' };
      }),
      debitosAuditoria: ajustes.map((a) => ({ fecha: a.fecha || '', tipo: a.tipo || '', afiliado: a.afiliado || '', concepto: a.concepto || '', motivo: a.motivo || '', importe: num(a.importe) })),
      totales: { facturado: num(tot.facturado), convenio: num(tot.convenio), debitos: num(tot.debitos), debitosAuditoria: num(tot.debitosAuditoria), aLiquidar: num(tot.aLiquidar) },
      sinAuditoriaCompartida: !!(forzada || (liq.valorizacion && liq.valorizacion.forzada)),
      adjuntos: liq.documentoId ? adjuntosDe(db, 'prestador', liq.prestadorId).filter((d) => L(db, 'documentos').some((x) => x.id === liq.documentoId && x.nombre === d.nombre)) : []
    };
  }
  /** Documento de una compra (medicamentos, insumos, prestaciones fuera de liquidación). */
  function documentoCompra(db, g) {
    const pr = L(db, 'proveedores').find((x) => x.id === g.proveedorId) || {};
    const cat = ((db.config || {}).categorias || []).find((c) => c.id === g.categoriaId) || {};
    return {
      version: VERSION_DOC,
      tipo: 'compra',
      id: g.id,
      proveedor: { id: pr.id || g.proveedorId || '', nombre: pr.nombre || g.nombre || '', cuit: pr.cuit || '' },
      comprobante: { tipo: g.tipoComprobante || '', puntoVenta: g.puntoVenta || '', numero: g.numero || '', fecha: g.fecha || '', vencimiento: g.vencimiento || '' },
      categoria: { id: g.categoriaId || '', nombre: cat.nombre || '' },
      detalle: g.detalle || g.nombre || '',
      importes: { neto: num(g.neto), iva: num(g.iva), percepciones: num(g.percepciones), total: num(g.total) },
      items: (g.items || []).map((it) => ({ descripcion: it.descripcion || '', cantidad: num(it.cantidad), precio: num(it.precio), importe: num(it.importe) })),
      adjuntos: adjuntosDe(db, 'gasto', g.id)
    };
  }
  /** Documento actual de una referencia (para firmar o verificar). */
  function documentoDe(db, tipo, refId, opts) {
    if (tipo === 'liquidacion') { const q = L(db, 'liquidaciones').find((x) => x.id === refId); return q ? documentoLiquidacion(db, q, opts) : null; }
    const g = L(db, 'gastos').find((x) => x.id === refId);
    return g ? documentoCompra(db, g) : null;
  }

  /* ---------- Estado de la firma ---------- */
  const ESTADOS = {
    no_requiere: { etiqueta: 'No requiere firma', tono: 'outline' },
    sin_enviar: { etiqueta: 'Falta la firma médica', tono: 'magenta' },
    pendiente: { etiqueta: 'En firma', tono: 'amber' },
    observada: { etiqueta: 'Observada', tono: 'magenta' },
    firmada: { etiqueta: 'Firmada', tono: 'cyan' },
    invalidada: { etiqueta: 'Firma invalidada', tono: 'magenta' }
  };
  /** Pedido de firma vigente de una referencia (el último que no fue reemplazado ni anulado). */
  const firmaDe = (db, tipo, refId) => L(db, 'firmas').filter((f) => f.tipo === tipo && f.refId === refId && !['reemplazada', 'anulada'].includes(f.estado))
    .sort((a, b) => String(b.enviadoEn).localeCompare(String(a.enviadoEn)))[0] || null;
  /** Estado real: si está firmada pero el documento cambió, queda invalidada. */
  function estadoFirma(db, tipo, refId) {
    const f = firmaDe(db, tipo, refId);
    if (!f) return { estado: 'sin_enviar', firma: null };
    if (f.estado === 'firmada') {
      const doc = documentoDe(db, tipo, refId, { forzada: f.documento && f.documento.sinAuditoriaCompartida });
      if (!doc || hashDe(doc) !== f.hash) return { estado: 'invalidada', firma: f, motivo: 'El documento cambió después de firmarse.' };
    }
    return { estado: f.estado, firma: f };
  }
  /** ¿Esta compra necesita la firma médica? (las facturas que vienen de una liquidación se firman en la liquidación) */
  const requiereFirma = (db, g) => !!g && !g.anulado && (g.origen === 'liquidacion' || config(db).categorias.includes(g.categoriaId));
  /**
   * ¿Se puede pagar esta factura? Las de liquidaciones se habilitan con la firma de la liquidación;
   * las compras de medicamentos e insumos, con la suya.
   */
  function estadoPago(db, g) {
    if (!requiereFirma(db, g)) return { habilitado: true, estado: 'no_requiere', firma: null };
    const e = g.origen === 'liquidacion' && g.liquidacionId ? estadoFirma(db, 'liquidacion', g.liquidacionId) : estadoFirma(db, 'compra', g.id);
    // La factura de una liquidación firmada tiene que ser LA que generó la firma, por el importe firmado
    if (e.estado === 'firmada' && g.origen === 'liquidacion') {
      const q = L(db, 'liquidaciones').find((x) => x.id === g.liquidacionId);
      if (!q || q.gastoId !== g.id || Math.abs(num(g.total) - num(e.firma.documento.totales.aLiquidar)) > 0.009) Object.assign(e, { estado: 'invalidada' });
    }
    const motivo = {
      sin_enviar: 'Falta la firma del Director médico: enviala a firmar desde la ficha.',
      pendiente: 'Está en la bandeja del Director médico, esperando la firma.',
      observada: 'El Director médico la observó: corregila y volvé a enviarla.',
      invalidada: 'La firma quedó invalidada porque el documento cambió después de firmarse: hay que volver a enviarla.'
    }[e.estado] || '';
    return { habilitado: e.estado === 'firmada', estado: e.estado, firma: e.firma, motivo };
  }

  /* ---------- Resumen para el tablero ---------- */
  function resumen(db, hoy = fechas.hoy()) {
    const fs = L(db, 'firmas');
    const mes = hoy.slice(0, 7);
    const firmadasMes = fs.filter((f) => f.estado === 'firmada' && String(f.firma && f.firma.firmadoEn).slice(0, 7) === mes);
    return {
      pendientes: fs.filter((f) => f.estado === 'pendiente').length,
      montoPendiente: r2(fs.filter((f) => f.estado === 'pendiente').reduce((s, f) => s + num(f.resumen && f.resumen.importe), 0)),
      firmadasMes: firmadasMes.length,
      montoFirmadoMes: r2(firmadasMes.reduce((s, f) => s + num(f.resumen && f.resumen.importe), 0)),
      observadas: fs.filter((f) => f.estado === 'observada').length,
      comprasSinFirma: L(db, 'gastos').filter((g) => !g.anulado && g.origen !== 'liquidacion' && requiereFirma(db, g) && g.periodo >= fechas.sumarMeses(mes, -1) && estadoFirma(db, 'compra', g.id).estado === 'sin_enviar').length
    };
  }
  /** Resumen que se muestra en la bandeja (importe, contraparte, período). */
  function resumenDe(db, tipo, doc) {
    if (tipo === 'liquidacion') return { importe: doc.totales.aLiquidar, contraparte: doc.prestador.nombre, periodo: doc.periodo, detalle: `${doc.ambito || 'Liquidación'} ${doc.periodo} · ${doc.prestaciones.length} prestaciones · débitos $ ${doc.totales.debitos.toFixed(2)}` };
    return { importe: doc.importes.total, contraparte: doc.proveedor.nombre, periodo: String(doc.comprobante.fecha || '').slice(0, 7), detalle: `${doc.categoria.nombre || 'Compra'} · ${doc.comprobante.tipo} ${doc.comprobante.puntoVenta}-${doc.comprobante.numero}` };
  }

  /* ---------- Estadísticas de la Dirección médica ---------- */
  function estadisticas(db, hoy = fechas.hoy()) {
    const actual = fechas.periodo(hoy);
    const meses = fechas.rango(fechas.sumarMeses(actual, -11), actual);
    const liqs = L(db, 'liquidaciones').filter((q) => q.estado === 'Aprobada' || q.estado === 'Pagada');
    const tot = (q) => (q.valorizacion ? q.valorizacion.totales : prest.valorizar(db, q).totales);
    const medicas = L(db, 'gastos').filter((g) => !g.anulado && g.origen !== 'liquidacion' && ['medicamentos', 'insumos'].includes(g.categoriaId));
    const porMes = meses.map((p) => {
      const ql = liqs.filter((q) => q.periodo === p);
      const r = calc.resumenPeriodo(db, p);
      return {
        periodo: p,
        prestacional: r2(r.prestacional || 0),
        liquidado: r2(ql.reduce((s, q) => s + num(tot(q).aLiquidar), 0)),
        debitos: r2(ql.reduce((s, q) => s + num(tot(q).debitos), 0)),
        facturado: r2(ql.reduce((s, q) => s + num(tot(q).facturado), 0)),
        farmacia: r2(medicas.filter((g) => g.periodo === p && g.categoriaId === 'medicamentos').reduce((s, g) => s + num(g.total), 0)),
        insumos: r2(medicas.filter((g) => g.periodo === p && g.categoriaId === 'insumos').reduce((s, g) => s + num(g.total), 0)),
        siniestralidad: r.siniestralidadPct
      };
    });
    // Prestadores: facturado y débitos de los últimos 12 meses
    const porPrest = new Map();
    liqs.filter((q) => q.periodo >= meses[0]).forEach((q) => {
      const t = tot(q);
      const x = porPrest.get(q.prestadorId) || { prestadorId: q.prestadorId, facturado: 0, debitos: 0, liquidado: 0 };
      x.facturado += num(t.facturado); x.debitos += num(t.debitos); x.liquidado += num(t.aLiquidar);
      porPrest.set(q.prestadorId, x);
    });
    const prestadores = Array.from(porPrest.values()).map((x) => Object.assign(x, { nombre: prest.nombre(L(db, 'prestadores').find((p) => p.id === x.prestadorId)), pctDebito: x.facturado ? r2((x.debitos / x.facturado) * 100) : 0 })).sort((a, b) => b.liquidado - a.liquidado);
    // Prácticas más frecuentes y autorizaciones (últimos 3 meses, de las liquidaciones)
    const desde = fechas.sumarMeses(actual, -2);
    const practicas = new Map();
    const aut = { requieren: 0, autorizadas: 0, sinAutorizacion: 0, debitoSinAutorizacion: 0 };
    L(db, 'liquidaciones').filter((q) => q.periodo >= desde).forEach((q) => {
      const v = prest.valorizar(db, q);
      v.lineas.forEach((l) => {
        const k = l.codigo || '—';
        const x = practicas.get(k) || { codigo: k, descripcion: l.descripcion || '', cantidad: 0, importe: 0 };
        x.cantidad += num(l.cantidad) || 1; x.importe += num(l.importe);
        practicas.set(k, x);
        if (l.requiereAutorizacion) {
          aut.requieren += 1;
          if (l.autorizacion) aut.autorizadas += 1;
          else { aut.sinAutorizacion += 1; aut.debitoSinAutorizacion += num(l.debito); }
        }
      });
    });
    // Auditorías por resultado
    const auds = L(db, 'auditorias').filter((a) => String(a.fecha || '').slice(0, 7) >= meses[0]);
    const auditorias = ['Conforme', 'Con observaciones', 'No conforme'].map((r) => ({ resultado: r, cantidad: auds.filter((a) => a.resultado === r).length }));
    // Compras de farmacia e insumos por proveedor (12 meses)
    const porProv = new Map();
    medicas.filter((g) => g.periodo >= meses[0]).forEach((g) => {
      const pr = L(db, 'proveedores').find((x) => x.id === g.proveedorId);
      const k = g.proveedorId || g.nombre;
      const x = porProv.get(k) || { nombre: pr ? pr.nombre : g.nombre, total: 0, comprobantes: 0 };
      x.total += num(g.total); x.comprobantes += 1;
      porProv.set(k, x);
    });
    // Validaciones de credenciales (identidad del afiliado en el prestador), últimos 30 días
    const val = L(db, 'validacionesCredencial').filter((v) => String(v.fecha).slice(0, 10) >= fechas.sumarDias(hoy, -30));
    return {
      meses: porMes,
      prestadores,
      practicas: Array.from(practicas.values()).sort((a, b) => b.importe - a.importe).slice(0, 10),
      autorizaciones: Object.assign(aut, { debitoSinAutorizacion: r2(aut.debitoSinAutorizacion), pct: aut.requieren ? r2((aut.autorizadas / aut.requieren) * 100) : null }),
      auditorias,
      compras: Array.from(porProv.values()).map((x) => Object.assign(x, { total: r2(x.total) })).sort((a, b) => b.total - a.total),
      validaciones: { total: val.length, rechazadas: val.filter((v) => v.resultado === 'rechazada').length }
    };
  }

  return { CONFIG_BASE, config, canonico, hashDe, textoFirmado, documentoLiquidacion, documentoCompra, documentoDe, ESTADOS, firmaDe, estadoFirma, requiereFirma, estadoPago, resumen, resumenDe, estadisticas, VERSION_DOC };
});
