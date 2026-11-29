/* ==========================================================================
   PARALLAX · Vista: Libros y balance
   Balance general, estado de resultados, libros de IVA, posición de IVA,
   libro diario, mayor, sumas y saldos, y el paquete para el contador.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, icon, backend } = PLX;
  const K = PLX.contable;
  const esc = util.esc;
  const num = K.util.num;
  const m = (n) => util.money(n);

  const TABS = [
    { id: 'balance', label: 'Balance general' },
    { id: 'resultados', label: 'Estado de resultados' },
    { id: 'ivaventas', label: 'IVA ventas' },
    { id: 'ivacompras', label: 'IVA compras' },
    { id: 'posicion', label: 'Posición de IVA' },
    { id: 'diario', label: 'Libro diario' },
    { id: 'mayor', label: 'Mayor' },
    { id: 'sumas', label: 'Sumas y saldos' },
    { id: 'contador', label: 'Para el contador' }
  ];

  const rango = (anio) => ({ desde: `${anio}-01-01`, hasta: `${anio}-12-31` });
  const tipoNombre = (id) => (K.TIPOS_COMPROBANTE.find((t) => t.id === id) || { nombre: id }).nombre;
  const rubroNombre = (id) => (K.RUBROS.find((r) => r.id === id) || { nombre: id }).nombre;
  const ahora = () => util.todayStr();
  const alDefault = (anio) => (Number(anio) === new Date().getFullYear() ? ahora() : `${anio}-12-31`);

  /* ---------- Tablas exportables (las usa cada pestaña y el paquete) ---------- */
  function tablas(anio, al) {
    const db = store.db;
    const { desde, hasta } = rango(anio);
    const T = {};
    const bal = K.balance(db, al || hasta);
    T['balance-general'] = [['Rubro', 'Cuenta', 'Nombre', 'Saldo']]
      .concat(bal.activo.map((x) => ['Activo', x.cuenta, x.nombre, num(x.saldo)]), [['Activo', '', 'TOTAL ACTIVO', num(bal.totalActivo)]],
        bal.pasivo.map((x) => ['Pasivo', x.cuenta, x.nombre, num(x.saldo)]), [['Pasivo', '', 'TOTAL PASIVO', num(bal.totalPasivo)]],
        bal.patrimonio.map((x) => ['Patrimonio neto', x.cuenta, x.nombre, num(x.saldo)]), [['Patrimonio neto', '', 'TOTAL PATRIMONIO NETO', num(bal.totalPatrimonio)]]);
    const er = K.estadoResultados(db, { desde, hasta });
    T['estado-de-resultados'] = [['Tipo', 'Cuenta', 'Nombre', 'Importe']]
      .concat(er.ingresos.map((x) => ['Ingresos', x.cuenta, x.nombre, num(x.importe)]), [['Ingresos', '', 'TOTAL INGRESOS', num(er.totalIngresos)]],
        er.gastos.map((x) => ['Gastos', x.cuenta, x.nombre, num(x.importe)]), [['Gastos', '', 'TOTAL GASTOS', num(er.totalGastos)], ['Resultado', '', 'RESULTADO DEL EJERCICIO', num(er.resultado)]]);
    T['libro-iva-ventas'] = [['Fecha', 'Comprobante', 'Resumen', 'Cliente', 'CUIT', 'Condición IVA', 'Neto gravado', 'IVA', 'Total', 'CAE', 'Facturado en ARCA']]
      .concat(K.ivaVentas(db, { desde, hasta }).map((x) => [x.fecha, x.comprobante, x.resumen, x.cliente, x.cuit, x.condicionIva, num(x.neto), num(x.iva), num(x.total), x.cae, x.facturado ? 'Sí' : 'No']));
    T['libro-iva-compras'] = [['Fecha', 'Comprobante', 'Proveedor', 'CUIT', 'Neto gravado', 'IVA', 'Otros tributos', 'Total']]
      .concat(K.ivaCompras(db, { desde, hasta }).map((x) => [x.fecha, x.comprobante, x.proveedor, x.cuit, num(x.neto), num(x.iva), num(x.otros), num(x.total)]));
    T['posicion-iva'] = [['Período', 'IVA débito', 'IVA crédito', 'Saldo a favor anterior', 'IVA a pagar', 'Saldo a favor', 'Pagado en el mes']]
      .concat(K.posicionIva(db, Number(anio)).map((x) => [x.periodo, num(x.debito), num(x.credito), num(x.saldoFavorAnterior), num(x.aPagar), num(x.saldoFavor), num(x.pagadoEnElMes)]));
    const filasDiario = [['Asiento', 'Fecha', 'Glosa', 'Cuenta', 'Nombre de la cuenta', 'Debe', 'Haber']];
    K.asientos(db, { desde, hasta }).forEach((a) => a.lineas.forEach((l) => filasDiario.push([a.n, a.fecha, a.glosa, l.cuenta, K.nombreCuenta(db, l.cuenta), num(l.debe), num(l.haber)])));
    T['libro-diario'] = filasDiario;
    const ss = K.sumasYSaldos(db, { desde, hasta });
    T['sumas-y-saldos'] = [['Cuenta', 'Nombre', 'Debe', 'Haber', 'Saldo deudor', 'Saldo acreedor']]
      .concat(ss.filas.map((f) => [f.cuenta, f.nombre, num(f.debe), num(f.haber), num(f.saldoDeudor), num(f.saldoAcreedor)]), [['', 'TOTALES', num(ss.totalDebe), num(ss.totalHaber), '', '']]);
    const filasMayor = [['Cuenta', 'Nombre', 'Fecha', 'Asiento', 'Glosa', 'Debe', 'Haber', 'Saldo']];
    ss.filas.forEach((f) => { const my = K.mayor(db, f.cuenta, { desde, hasta }); filasMayor.push([f.cuenta, f.nombre, '', '', 'Saldo anterior', '', '', num(my.saldoInicial)]); my.filas.forEach((x) => filasMayor.push([f.cuenta, f.nombre, x.fecha, x.asiento, x.glosa, num(x.debe), num(x.haber), num(x.saldo)])); });
    T['mayor'] = filasMayor;
    T['gastos-detalle'] = [['Fecha', 'Proveedor', 'CUIT', 'Comprobante', 'Número', 'Rubro', 'Cuenta contable', 'Neto', 'IVA', 'Otros tributos', 'Total', 'Crédito fiscal', 'Pagado desde', 'Detalle', 'Archivo adjunto']]
      .concat(store.all('gastos').filter((g) => g.fecha >= desde && g.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha)).map((g) => [g.fecha, g.proveedor, g.cuitProveedor || '', tipoNombre(g.tipoComprobante), [g.puntoVenta, g.numero].filter(Boolean).join('-'), rubroNombre(g.rubro), (K.RUBROS.find((r) => r.id === g.rubro) || {}).cuenta || '', num(g.neto), num(g.iva), num(g.otros || 0), num(g.total), g.computaIva ? 'Sí' : 'No', PLX.contabilidad.nombreCuenta(g.cuentaId), g.descripcion || '', g.docId ? 'Sí' : 'No']));
    T['cobros'] = [['Fecha', 'Cliente', 'Resumen', 'Medio', 'Cuenta de ingreso', 'Importe', 'IVA incluido', 'A separar para impuestos', 'Libre', 'Reserva']]
      .concat(K.reservasDe(db).filter((x) => x.pago.fecha >= desde && x.pago.fecha <= hasta).map((x) => [x.pago.fecha, x.locatario, x.resumen, x.pago.medio || '', PLX.contabilidad.nombreCuenta(x.cuentaOrigenId), num(x.importe), num(x.iva), num(x.aSeparar), num(x.libre), x.estado === 'transferida' ? `Transferida ${x.fechaTransferencia}` : 'Pendiente']));
    T['reserva-por-contrato'] = (() => { const rows = K.reservaPorContrato(db, { desde, hasta }); const reglas = [...new Set(rows.flatMap((r) => Object.keys(r.porRegla)))]; return [['Contrato', 'Cliente', 'Cobrado', ...reglas, 'A separar', 'Libre']].concat(rows.map((r) => [r.contrato, r.cliente, num(r.cobrado), ...reglas.map((k) => num(r.porRegla[k] || 0)), num(r.aSeparar), num(r.libre)])); })();
    T['movimientos-de-tesoreria'] = [['Fecha', 'Cuenta', 'Concepto', 'Origen', 'Entrada', 'Salida']]
      .concat(K.movimientosDe(db).filter((x) => x.fecha >= desde && x.fecha <= hasta).map((x) => [x.fecha, PLX.contabilidad.nombreCuenta(x.cuentaId), x.concepto || '', x.origen || '', x.tipo === 'ingreso' ? num(x.importe) : '', x.tipo === 'egreso' ? num(x.importe) : '']));
    T['caja-chica-cierres'] = [['Desde', 'Hasta', 'Saldo inicial', 'Entradas', 'Salidas', 'Según sistema', 'Contado', 'Diferencia', 'Repuesto']]
      .concat(store.all('rendiciones').filter((r) => r.hasta >= desde && r.hasta <= hasta).sort((a, b) => a.hasta.localeCompare(b.hasta)).map((r) => [r.desde, r.hasta, num(r.saldoInicial), num(r.ingresos), num(r.egresos), num(r.saldoSistema), num(r.conteo), num(r.diferencia), num(r.reposicion)]));
    const cobrar = (db.locatarios || []).map((l) => { const e = PLX.reglas.cuenta.estado(db, l.id); return [l.numeroCliente || '', l.nombreComercial, l.cuit || '', num(e.deuda), num(e.vencido), num(e.intereses)]; }).filter((r) => r[3] !== '0,00');
    T['cuentas-a-cobrar'] = [['N° cliente', 'Cliente', 'CUIT', 'Saldo', 'Vencido', 'Intereses por mora']].concat(cobrar);
    return T;
  }
  const NOMBRES_ARCHIVO = {
    'balance-general': '01-balance-general', 'estado-de-resultados': '02-estado-de-resultados', 'libro-iva-ventas': '03-libro-iva-ventas', 'libro-iva-compras': '04-libro-iva-compras',
    'posicion-iva': '05-posicion-iva', 'libro-diario': '06-libro-diario', 'mayor': '07-mayor', 'sumas-y-saldos': '08-sumas-y-saldos', 'gastos-detalle': '09-gastos-detalle',
    'cobros': '10-cobros-y-reserva', 'reserva-por-contrato': '11-reserva-por-contrato', 'movimientos-de-tesoreria': '12-movimientos-de-tesoreria', 'caja-chica-cierres': '13-caja-chica-cierres', 'cuentas-a-cobrar': '14-cuentas-a-cobrar'
  };

  function leeme(anio, al) {
    const p = store.config().prestador || {};
    return `PAQUETE PARA EL CONTADOR · EJERCICIO ${anio}
${p.razonSocial || p.nombre || ''}${p.cuit ? ` · CUIT ${p.cuit}` : ''}
Generado el ${util.fmtDate(ahora())} · balance al ${util.fmtDate(al)}

Todos los archivos .csv usan «;» como separador y coma decimal (se abren directo en Excel).

CONTENIDO
01 Balance general al ${util.fmtDate(al)}.
02 Estado de resultados del ejercicio.
03 Libro de IVA ventas: un renglón por resumen emitido; indica si tiene factura electrónica de ARCA.
04 Libro de IVA compras: solo comprobantes que dan crédito fiscal (Factura A con CUIT del proveedor).
05 Posición de IVA mes a mes, con el saldo a favor que se arrastra.
06 Libro diario: todos los asientos, generados desde los datos del sistema.
07 Mayor de cada cuenta.
08 Balance de sumas y saldos.
09 Detalle de gastos con su comprobante.
10 Cobros con la reserva de impuestos de cada uno.
11 Reserva de impuestos por contrato.
12 Movimientos de tesorería (caja chica, bancos, cuenta de impuestos).
13 Cierres semanales de la caja chica (arqueos).
14 Cuentas a cobrar al día de hoy.
comprobantes/  Fotos y archivos de los gastos (si se incluyeron).

CRITERIOS
· Las ventas se registran por lo devengado: al emitir el resumen de gastos de cada cliente (Debe Deudores / Haber Ingresos e IVA débito fiscal). Los cobros cancelan Deudores.
· El IVA de los gastos solo es crédito fiscal en Facturas A con CUIT del proveedor; en los demás comprobantes el IVA es parte del costo.
· Los porcentajes de Ingresos Brutos y otros impuestos sobre los ingresos son los configurados en «Impuestos y reserva» y se devengan sobre el neto de cada venta.
· Las liquidaciones mensuales de IVA, las amortizaciones de bienes de uso y los ajustes por inflación no se generan automáticamente: los practica el contador.
· Los intereses por mora no están en los asientos (se informan en cuentas a cobrar).
· Este paquete no reemplaza el Libro IVA Digital ni las declaraciones juradas: sirve de base para armarlos.
`;
  }

  async function paquete(anio, al, conAdjuntos) {
    const T = tablas(anio, al);
    const archivos = [{ nombre: 'LEEME.txt', datos: leeme(anio, al) }];
    Object.keys(T).forEach((k) => archivos.push({ nombre: `${NOMBRES_ARCHIVO[k]}.csv`, datos: K.util.csv(T[k]) }));
    let fallidos = 0;
    if (conAdjuntos) {
      const { desde, hasta } = rango(anio);
      const gs = store.all('gastos').filter((g) => g.docId && g.fecha >= desde && g.fecha <= hasta).slice(0, 80);
      for (const g of gs) {
        try {
          const doc = store.get('documentos', g.docId);
          const r = await fetch(await backend.files.url(doc), { credentials: 'same-origin' });
          if (!r.ok) throw new Error('no disponible');
          const ext = (doc.nombre.match(/\.\w+$/) || [''])[0];
          archivos.push({ nombre: `comprobantes/${g.fecha}-${util.slug(g.proveedor)}-${g.id}${ext}`, datos: new Uint8Array(await r.arrayBuffer()) });
        } catch (e) { fallidos++; }
      }
    }
    return { bytes: PLX.zip.zip(archivos), cantidad: archivos.length, fallidos };
  }

  /* ---------- Pestañas ---------- */
  function tabla(rows, cols, opts = {}) { return ui.table(Object.assign({ rows, cols }, opts)); }

  function pestana(sub, st) {
    const db = store.db;
    const { desde, hasta } = rango(st.anio);
    const al = st.al || alDefault(st.anio);

    if (sub === 'balance') {
      const b = K.balance(db, al);
      const bloque = (titulo, filas, total) => `<section class="pcard"><header class="pcard-head"><h2 class="pcard-title">${titulo}</h2><strong>${m(total)}</strong></header><div class="pcard-body flush">${tabla(filas, [{ label: 'Cuenta', cell: (x) => `<span class="mono small">${esc(x.cuenta)}</span>` }, { label: 'Nombre', primary: true, cell: (x) => esc(x.nombre) }, { label: 'Saldo', cls: 'num', cell: (x) => m(x.saldo) }], { empty: 'Sin saldos.' })}</div></section>`;
      return `<div class="toolbar"><label class="small" for="al">Balance al</label><input class="input" id="al" type="date" value="${al}" data-change="al" style="max-width:170px"></div>
        ${b.cuadra ? '' : `<div class="note is-magenta" style="margin-bottom:16px">${icon('alert', 'i-sm')}<div>El balance no cuadra. Revisá los asientos en el libro diario.</div></div>`}
        <div class="grid grid-kpi">${ui.kpi({ label: 'Activo', value: util.money0(b.totalActivo), hint: 'Lo que tenés y te deben', ic: 'database' })}${ui.kpi({ label: 'Pasivo', value: util.money0(b.totalPasivo), hint: 'Lo que debés (incluye IVA)', ic: 'receipt', tone: 'magenta' })}${ui.kpi({ label: 'Patrimonio neto', value: util.money0(b.totalPatrimonio), hint: `Resultado del ejercicio ${util.money0(b.resultadoEjercicio)}`, ic: 'chart' })}${ui.kpi({ label: 'Control', value: b.cuadra ? 'Cuadra' : 'No cuadra', hint: 'Activo = pasivo + patrimonio', ic: b.cuadra ? 'check' : 'alert', tone: b.cuadra ? '' : 'magenta' })}</div>
        <div class="grid grid-2">${bloque('Activo', b.activo, b.totalActivo)}<div class="col-grid">${bloque('Pasivo', b.pasivo, b.totalPasivo)}${bloque('Patrimonio neto', b.patrimonio, b.totalPatrimonio)}</div></div>`;
    }
    if (sub === 'resultados') {
      const er = K.estadoResultados(db, { desde, hasta });
      const ant = K.estadoResultados(db, { desde: `${st.anio - 1}-01-01`, hasta: `${st.anio - 1}-12-31` });
      const prev = (lista, c) => (lista.find((x) => x.cuenta === c) || { importe: 0 }).importe;
      const fila = (x, lista) => `<tr><td class="mono small">${esc(x.cuenta)}</td><td>${esc(x.nombre)}</td><td class="num">${m(x.importe)}</td><td class="num muted">${m(prev(lista, x.cuenta))}</td></tr>`;
      return `<div class="grid grid-kpi">${ui.kpi({ label: 'Ingresos', value: util.money0(er.totalIngresos), hint: `Año anterior ${util.money0(ant.totalIngresos)}`, ic: 'chart' })}${ui.kpi({ label: 'Gastos', value: util.money0(er.totalGastos), hint: `Año anterior ${util.money0(ant.totalGastos)}`, ic: 'receipt', tone: 'magenta' })}${ui.kpi({ label: 'Resultado', value: util.money0(er.resultado), hint: `Año anterior ${util.money0(ant.resultado)}`, ic: 'pulse', tone: er.resultado < 0 ? 'magenta' : '' })}${ui.kpi({ label: 'Margen', value: `${util.num(er.margen)} %`, hint: 'Resultado sobre ingresos', ic: 'sliders' })}</div>
        <section class="pcard"><div class="pcard-body flush"><div class="table-wrap"><table class="tbl"><thead><tr><th>Cuenta</th><th>Concepto</th><th class="num">${st.anio}</th><th class="num">${st.anio - 1}</th></tr></thead><tbody>
          <tr class="grp"><td colspan="4"><strong>Ingresos</strong></td></tr>${er.ingresos.map((x) => fila(x, ant.ingresos)).join('') || '<tr><td colspan="4" class="muted">Sin ingresos.</td></tr>'}
          <tr class="tot"><td></td><td><strong>Total ingresos</strong></td><td class="num"><strong>${m(er.totalIngresos)}</strong></td><td class="num muted">${m(ant.totalIngresos)}</td></tr>
          <tr class="grp"><td colspan="4"><strong>Gastos</strong></td></tr>${er.gastos.map((x) => fila(x, ant.gastos)).join('') || '<tr><td colspan="4" class="muted">Sin gastos.</td></tr>'}
          <tr class="tot"><td></td><td><strong>Total gastos</strong></td><td class="num"><strong>${m(er.totalGastos)}</strong></td><td class="num muted">${m(ant.totalGastos)}</td></tr>
          <tr class="tot"><td></td><td><strong>Resultado del ejercicio</strong></td><td class="num"><strong>${m(er.resultado)}</strong></td><td class="num muted">${m(ant.resultado)}</td></tr>
        </tbody></table></div></div></section>`;
    }
    if (sub === 'ivaventas') {
      const rows = K.ivaVentas(db, { desde, hasta });
      const sinFac = rows.filter((r) => !r.facturado).length;
      return `${sinFac ? `<div class="note is-magenta" style="margin-bottom:16px">${icon('alert', 'i-sm')}<div><strong>${sinFac} ${sinFac === 1 ? 'resumen no tiene' : 'resúmenes no tienen'} factura electrónica.</strong> Facturalos desde <a href="#cierre" style="color:var(--cyan)">Cierre Mensual</a> o <a href="#facturacion" style="color:var(--cyan)">Gastos y Facturación</a> antes de presentar el IVA.</div></div>` : ''}
        <section class="pcard"><div class="pcard-body flush">${tabla(rows, [
          { label: 'Fecha', cell: (x) => `<span class="mono small">${util.fmtDate(x.fecha)}</span>` },
          { label: 'Comprobante', primary: true, cell: (x) => (x.comprobante ? `<span class="strong mono">${esc(x.comprobante)}</span><span class="sub mono">CAE ${esc(x.cae)}</span>` : `<span class="strong mono">${esc(x.resumen)}</span><span class="sub is-bad">Sin factura</span>`) },
          { label: 'Cliente', cell: (x) => `${esc(x.cliente)}<span class="sub mono">${esc(x.cuit || 'sin CUIT')}</span>` },
          { label: 'Neto', cls: 'num', cell: (x) => m(x.neto) }, { label: 'IVA', cls: 'num', cell: (x) => m(x.iva) }, { label: 'Total', cls: 'num', cell: (x) => `<strong>${m(x.total)}</strong>` }
        ], { empty: 'Sin ventas en el ejercicio.', foot: rows.length ? `<tr><td colspan="3" data-label="">Totales</td><td class="num" data-label="Neto">${m(util.sum(rows, (x) => x.neto))}</td><td class="num" data-label="IVA">${m(util.sum(rows, (x) => x.iva))}</td><td class="num" data-label="Total">${m(util.sum(rows, (x) => x.total))}</td></tr>` : '' })}</div></section>`;
    }
    if (sub === 'ivacompras') {
      const rows = K.ivaCompras(db, { desde, hasta });
      return `<section class="pcard"><div class="pcard-body flush">${tabla(rows, [
        { label: 'Fecha', cell: (x) => `<span class="mono small">${util.fmtDate(x.fecha)}</span>` },
        { label: 'Proveedor', primary: true, cell: (x) => `<span class="strong">${esc(x.proveedor)}</span><span class="sub mono">${esc(x.cuit)}</span>` },
        { label: 'Comprobante', cell: (x) => `<span class="mono small">${esc(x.comprobante)}</span>` },
        { label: 'Neto', cls: 'num', cell: (x) => m(x.neto) }, { label: 'IVA', cls: 'num', cell: (x) => m(x.iva) }, { label: 'Otros', cls: 'num', cell: (x) => (x.otros ? m(x.otros) : '—') }, { label: 'Total', cls: 'num', cell: (x) => `<strong>${m(x.total)}</strong>` }
      ], { empty: 'Sin compras con crédito fiscal en el ejercicio.', foot: rows.length ? `<tr><td colspan="3" data-label="">Totales</td><td class="num" data-label="Neto">${m(util.sum(rows, (x) => x.neto))}</td><td class="num" data-label="IVA">${m(util.sum(rows, (x) => x.iva))}</td><td class="num" data-label="Otros">${m(util.sum(rows, (x) => x.otros))}</td><td class="num" data-label="Total">${m(util.sum(rows, (x) => x.total))}</td></tr>` : '' })}</div></section>
        <div class="note" style="margin-top:16px">${icon('info', 'i-sm')}<div>Solo figuran las Facturas A con CUIT del proveedor. El IVA de tickets y de Facturas B o C no es crédito fiscal.</div></div>`;
    }
    if (sub === 'posicion') {
      const rows = K.posicionIva(db, Number(st.anio));
      return `<section class="pcard"><div class="pcard-body flush">${tabla(rows, [
        { label: 'Período', primary: true, cell: (x) => `<span class="strong">${util.periodLabel(x.periodo)}</span>` },
        { label: 'IVA débito', cls: 'num', cell: (x) => m(x.debito) }, { label: 'IVA crédito', cls: 'num', cell: (x) => m(x.credito) },
        { label: 'Saldo a favor anterior', cls: 'num', cell: (x) => (x.saldoFavorAnterior ? m(x.saldoFavorAnterior) : '—') },
        { label: 'IVA a pagar', cls: 'num', cell: (x) => (x.aPagar ? `<strong class="is-bad">${m(x.aPagar)}</strong>` : '—') },
        { label: 'Saldo a favor', cls: 'num', cell: (x) => (x.saldoFavor ? `<span class="is-ok">${m(x.saldoFavor)}</span>` : '—') },
        { label: 'Pagado', cls: 'num', cell: (x) => (x.pagadoEnElMes ? m(x.pagadoEnElMes) : '—') }
      ])}</div></section>`;
    }
    if (sub === 'diario') {
      const as = K.asientos(db, { desde, hasta });
      const lim = st.limite || 120;
      const vista = as.slice(0, lim);
      return `<p class="small muted" style="margin-bottom:10px">${as.length} asientos generados desde los datos del sistema. Si corregís un cobro o un gasto, el asiento se actualiza solo.</p>
        <section class="pcard"><div class="pcard-body flush"><div class="table-wrap"><table class="tbl"><thead><tr><th>N°</th><th>Fecha</th><th>Cuenta</th><th class="num">Debe</th><th class="num">Haber</th></tr></thead><tbody>
        ${vista.map((a) => `<tr class="grp"><td class="mono small">${a.n}</td><td class="mono small">${util.fmtDate(a.fecha)}</td><td colspan="3"><strong>${esc(a.glosa)}</strong></td></tr>${a.lineas.map((l) => `<tr><td></td><td></td><td><span class="mono small">${esc(l.cuenta)}</span> ${esc(K.nombreCuenta(db, l.cuenta))}</td><td class="num">${l.debe ? m(l.debe) : ''}</td><td class="num">${l.haber ? m(l.haber) : ''}</td></tr>`).join('')}`).join('') || '<tr><td colspan="5" class="muted">Sin asientos en el ejercicio.</td></tr>'}
        </tbody></table></div></div></section>${as.length > lim ? `<p style="margin-top:12px"><button class="btn btn-sm" data-action="mas">Mostrar más asientos</button></p>` : ''}`;
    }
    if (sub === 'mayor') {
      const ss = K.sumasYSaldos(db, { desde, hasta });
      const cta = st.cuenta && ss.filas.some((f) => f.cuenta === st.cuenta) ? st.cuenta : (ss.filas[0] || {}).cuenta;
      const my = cta ? K.mayor(db, cta, { desde, hasta }) : null;
      return `<div class="toolbar"><label class="small" for="cta-mayor">Cuenta</label><select class="select" id="cta-mayor" data-change="cuenta">${ss.filas.map((f) => `<option value="${f.cuenta}"${f.cuenta === cta ? ' selected' : ''}>${esc(f.cuenta)} · ${esc(f.nombre)}</option>`).join('')}</select></div>
        ${my ? `<section class="pcard"><header class="pcard-head"><div><h2 class="pcard-title">${esc(my.cuenta)} · ${esc(my.nombre)}</h2><p class="pcard-sub">Saldo anterior ${m(my.saldoInicial)}</p></div><strong>${m(my.saldoFinal)}</strong></header><div class="pcard-body flush">${tabla(my.filas, [
          { label: 'Fecha', cell: (x) => `<span class="mono small">${util.fmtDate(x.fecha)}</span>` }, { label: 'Asiento', cell: (x) => `<span class="mono small">${x.asiento}</span>` }, { label: 'Glosa', primary: true, cell: (x) => esc(x.glosa) },
          { label: 'Debe', cls: 'num', cell: (x) => (x.debe ? m(x.debe) : '') }, { label: 'Haber', cls: 'num', cell: (x) => (x.haber ? m(x.haber) : '') }, { label: 'Saldo', cls: 'num', cell: (x) => m(x.saldo) }
        ], { empty: 'Sin movimientos.' })}</div></section>` : ui.empty('Sin cuentas con movimientos.', 'database')}`;
    }
    if (sub === 'sumas') {
      const ss = K.sumasYSaldos(db, { desde, hasta });
      return `<section class="pcard"><div class="pcard-body flush">${tabla(ss.filas, [
        { label: 'Cuenta', cell: (x) => `<span class="mono small">${esc(x.cuenta)}</span>` }, { label: 'Nombre', primary: true, cell: (x) => esc(x.nombre) },
        { label: 'Debe', cls: 'num', cell: (x) => m(x.debe) }, { label: 'Haber', cls: 'num', cell: (x) => m(x.haber) },
        { label: 'Saldo deudor', cls: 'num', cell: (x) => (x.saldoDeudor ? m(x.saldoDeudor) : '') }, { label: 'Saldo acreedor', cls: 'num', cell: (x) => (x.saldoAcreedor ? m(x.saldoAcreedor) : '') }
      ], { foot: `<tr><td colspan="2" data-label="">Totales</td><td class="num" data-label="Debe">${m(ss.totalDebe)}</td><td class="num" data-label="Haber">${m(ss.totalHaber)}</td><td colspan="2" data-label="">${ss.totalDebe === ss.totalHaber ? ui.badge('Debe = Haber', 'cyan', true) : ui.badge('Descuadre', 'magenta', true)}</td></tr>` })}</div></section>`;
    }
    // Para el contador
    const items = K.preCierre(db, st.anio, ahora());
    const malos = items.filter((i) => i.gravedad !== 'ok').length;
    const adj = store.all('gastos').filter((g) => g.docId && g.fecha >= desde && g.fecha <= hasta).length;
    return `<section class="pcard"><header class="pcard-head"><div><h2 class="pcard-title">${icon('check', 'i-sm')} Antes de cerrar ${st.anio}</h2><p class="pcard-sub">${malos ? `${malos} puntos para revisar antes de entregar` : 'Todo en orden'}</p></div></header>
      <div class="pcard-body flush"><div class="list">${items.map((i) => `<a class="list-item" href="${i.ruta}"><span class="avatar">${icon(i.gravedad === 'ok' ? 'check' : 'alert', 'i-sm')}</span><div class="grow"><div class="title">${esc(i.titulo)}</div><div class="meta">${esc(i.detalle)}</div></div>${ui.badge(i.gravedad === 'ok' ? 'Bien' : String(i.cantidad), i.gravedad === 'error' ? 'magenta' : i.gravedad === 'aviso' ? 'outline' : 'cyan', i.gravedad !== 'ok')}</a>`).join('')}</div></div></section>
      <section class="pcard" style="margin-top:16px"><header class="pcard-head"><div><h2 class="pcard-title">${icon('download', 'i-sm')} Paquete para el contador</h2><p class="pcard-sub">Un archivo .zip con los 14 libros y planillas del ejercicio ${st.anio}, más un instructivo.</p></div></header>
      <div class="pcard-body"><label class="check" style="margin-bottom:12px"><input type="checkbox" id="con-adj" checked><span>Incluir las fotos de los comprobantes (${adj})</span></label>
        <button class="btn btn-primary" data-action="paquete">${icon('download', 'i-sm')} Descargar paquete del contador (.zip)</button>
        <p class="tiny muted" style="margin-top:10px">Cada tabla también se puede bajar por separado desde su pestaña. Los asientos y balances son una base: el contador hace las liquidaciones, amortizaciones y ajustes que correspondan.</p></div></section>`;
  }

  const FUENTE = { balance: 'balance-general', resultados: 'estado-de-resultados', ivaventas: 'libro-iva-ventas', ivacompras: 'libro-iva-compras', posicion: 'posicion-iva', diario: 'libro-diario', mayor: 'mayor', sumas: 'sumas-y-saldos' };

  PLX.views.libros = {
    title: 'Libros y balance',

    render(ctx) {
      PLX.contabilidad.ensure();
      const st = ctx.state;
      st.anio = st.anio || new Date().getFullYear();
      const sub = TABS.some((t) => t.id === ctx.sub) ? ctx.sub : 'balance';
      const anios = []; for (let a = new Date().getFullYear() + 1; a >= new Date().getFullYear() - 6; a--) anios.push(a);
      return `
        <div class="page-head">
          <div>
            <h1 class="page-title">Libros y balance</h1>
            <p class="page-sub">La contabilidad completa, generada sola desde los cobros, los gastos y la tesorería. Todo lo que pide el contador para el balance anual.</p>
          </div>
          <div class="page-actions">
            <select class="select" data-change="anio" aria-label="Ejercicio">${anios.map((a) => `<option value="${a}"${a === Number(st.anio) ? ' selected' : ''}>Ejercicio ${a}</option>`).join('')}</select>
            ${FUENTE[sub] ? `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} CSV</button>` : ''}
          </div>
        </div>
        ${ui.tabs(TABS.map((t) => ({ id: t.id, label: t.label, href: `#libros-${t.id}` })), sub)}
        <div style="margin-top:16px">${pestana(sub, st)}</div>`;
    },

    changes: {
      anio(el, e, ctx) { ctx.state.anio = Number(el.value); ctx.state.al = null; ctx.state.limite = 0; ctx.render(); },
      al(el, e, ctx) { ctx.state.al = el.value; ctx.render(); },
      cuenta(el, e, ctx) { ctx.state.cuenta = el.value; ctx.render(); }
    },
    actions: {
      mas(el, e, ctx) { ctx.state.limite = (ctx.state.limite || 120) + 200; ctx.render(); },
      exportar(el, e, ctx) {
        const k = FUENTE[ctx.sub] || 'balance-general';
        const T = tablas(ctx.state.anio, ctx.state.al || alDefault(ctx.state.anio));
        util.download(`${PLX.slug ? PLX.slug() : 'parallax'}-${k}-${ctx.state.anio}.csv`, K.util.csv(T[k]), 'text/csv;charset=utf-8');
      },
      async paquete(el, e, ctx) {
        el.disabled = true;
        ui.toast('Armando el paquete…');
        try {
          const adj = document.getElementById('con-adj');
          const r = await paquete(ctx.state.anio, ctx.state.al || alDefault(ctx.state.anio), adj ? adj.checked : false);
          util.download(`${PLX.slug ? PLX.slug() : 'parallax'}-paquete-contador-${ctx.state.anio}.zip`, r.bytes, 'application/zip');
          ui.toast(`Paquete listo: ${r.cantidad} archivos${r.fallidos ? ` (${r.fallidos} comprobantes no se pudieron incluir)` : ''}.`, r.fallidos ? 'warn' : 'ok');
        } catch (err) { ui.toast(`No se pudo armar el paquete: ${err.message}`, 'warn'); }
        el.disabled = false;
      }
    }
  };
  PLX.libros = { tablas, paquete };
})(window);
