/* ==========================================================================
   PARALLAX · Contabilidad: formularios compartidos
   Gasto con comprobante, movimiento de tesorería, transferencia entre
   cuentas, cuentas, reglas de reserva de impuestos y arqueo de caja chica.
   ========================================================================== */
(function (root) {
  'use strict';

  const PLX = root.PLX;
  const { util, store, ui, backend, icon } = PLX;
  const K = PLX.contable;
  const esc = util.esc;
  const money = util.money;

  /** Crea las cuentas de tesorería iniciales la primera vez que se usa el módulo. */
  function ensure() {
    if (store.all('cuentasFin').length) return;
    K.cuentasIniciales(`${new Date().getFullYear()}-01-01`).forEach((c) => store.insert('cuentasFin', c, 'cf'));
  }
  const cuentas = () => K.cuentasFin(store.db);
  const cuentasOpts = (pred = () => true) => cuentas().filter((c) => c.activa !== false && pred(c)).map((c) => ({ value: c.id, label: c.nombre }));
  const nombreCuenta = (id) => { const c = K.cuentaFin(store.db, id); return c ? c.nombre : '(cuenta eliminada)'; };

  /** Achica las fotos de tickets (celulares) antes de guardarlas. */
  function reducirImagen(file, max = 1600) {
    if (!/^image\/(jpeg|png|webp)/.test(file.type)) return Promise.resolve(file);
    return new Promise((resolve) => {
      const fr = new FileReader();
      fr.onerror = () => resolve(file);
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => resolve(file);
        img.onload = () => {
          const k = Math.min(1, max / Math.max(img.width, img.height));
          if (k === 1 && file.size < 900 * 1024) return resolve(file);
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((b) => resolve(b ? new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.82);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ---------- Gasto o compra con comprobante ---------- */
  PLX.forms.gasto = (id, preset = {}) => {
    ensure();
    const g = id ? store.get('gastos', id) : null;
    const v = g || Object.assign({ fecha: util.todayStr(), tipoComprobante: 'ticket', alicuota: 21, rubro: 'insumos', cuentaId: K.cfg(store.db).cuentaCajaId, otros: 0 }, preset);
    const ri = K.esRI(store.db);
    ui.modal({
      title: g ? 'Editar gasto' : 'Nuevo gasto o compra',
      sub: 'Cargá el comprobante para descontar el IVA. Solo la Factura A a nombre de tu empresa da crédito fiscal.',
      size: 'wide',
      submitLabel: g ? 'Guardar cambios' : 'Guardar gasto',
      body: ui.form([
        { name: 'fecha', label: 'Fecha del comprobante', type: 'date', required: true },
        { name: 'proveedor', label: 'Proveedor', required: true, maxlength: 120, placeholder: 'Ej.: Librería Central' },
        { name: 'tipoComprobante', label: 'Tipo de comprobante', type: 'select', options: K.TIPOS_COMPROBANTE.map((t) => ({ value: t.id, label: t.nombre })) },
        { name: 'cuitProveedor', label: 'CUIT del proveedor', maxlength: 13, placeholder: '30-12345678-1', hint: 'Obligatorio para tomar el IVA.' },
        { name: 'puntoVenta', label: 'Punto de venta', maxlength: 5, placeholder: '0001' },
        { name: 'numero', label: 'Número de comprobante', maxlength: 12, placeholder: '00001234' },
        { name: 'total', label: 'Total pagado (con IVA)', type: 'number', min: 0.01, step: 0.01, required: true },
        { name: 'alicuota', label: 'Alícuota de IVA', type: 'select', options: K.ALICUOTAS.map((a) => ({ value: a, label: a === 0 ? 'Exento / 0 %' : `${a} %` })) },
        { name: 'otros', label: 'Percepciones u otros tributos', type: 'number', min: 0, step: 0.01, hint: 'Incluidos en el total (percepciones de IVA, IIBB, etc.).' },
        { name: 'rubro', label: 'Rubro', type: 'select', options: K.RUBROS.map((r) => ({ value: r.id, label: r.nombre })) },
        { name: 'cuentaId', label: 'Se pagó desde', type: 'select', options: cuentasOpts() },
        { name: 'descripcion', label: 'Detalle', maxlength: 160, placeholder: 'Qué se compró' },
        { type: 'html', span: 2, html: '<div id="gs-prev" class="gs-prev" aria-live="polite"></div>' },
        { type: 'html', span: 2, html: `<div class="field"><label for="gs-file">Foto o archivo del comprobante</label><input class="input" id="gs-file" type="file" accept="image/*,application/pdf"><span class="hint">${g && g.docId ? 'Ya tiene un archivo adjunto; elegí otro para reemplazarlo.' : 'Sacale una foto al ticket o factura. Se guarda reducida para que pese poco.'}</span></div>` }
      ], v),
      onMount(d, form) {
        const prev = d.querySelector('#gs-prev');
        const calc = () => {
          const f = form.elements;
          const r = K.desglosarGasto({ tipo: f.tipoComprobante.value, total: Number(f.total.value) || 0, alicuota: Number(f.alicuota.value), otros: Number(f.otros.value) || 0, cuitProveedor: f.cuitProveedor.value, emisorRI: ri });
          const sinIva = f.tipoComprobante.value !== 'A';
          f.alicuota.disabled = sinIva;
          prev.innerHTML = `<div class="gs-cols"><div><small>Neto</small><b>${money(r.neto)}</b></div><div><small>IVA</small><b>${money(r.iva)}</b></div><div><small>Otros tributos</small><b>${money(r.otros)}</b></div><div class="${r.computaIva ? 'is-ok' : ''}"><small>Crédito fiscal</small><b>${r.computaIva ? money(r.iva) : '—'}</b></div></div>${r.aviso ? `<p class="gs-aviso">${icon('info', 'i-sm')} ${esc(r.aviso)}</p>` : ''}`;
        };
        ['total', 'tipoComprobante', 'alicuota', 'otros', 'cuitProveedor'].forEach((n) => form.elements[n].addEventListener('input', calc));
        form.elements.tipoComprobante.addEventListener('change', calc);
        calc();
      },
      onSubmit(d, form) {
        if (d.cuitProveedor && !util.isCuit(d.cuitProveedor)) { ui.toast('El CUIT del proveedor no es válido (11 dígitos).', 'warn'); return false; }
        if (d.tipoComprobante === 'A' && !d.cuitProveedor) { ui.toast('Para una Factura A cargá el CUIT del proveedor.', 'warn'); return false; }
        const r = K.desglosarGasto({ tipo: d.tipoComprobante, total: d.total, alicuota: Number(d.alicuota), otros: d.otros || 0, cuitProveedor: d.cuitProveedor, emisorRI: ri });
        const dup = d.numero && store.all('gastos').find((x) => x.id !== (g && g.id) && x.cuitProveedor === d.cuitProveedor && x.tipoComprobante === d.tipoComprobante && x.puntoVenta === d.puntoVenta && x.numero === d.numero);
        if (dup) { ui.toast(`Ese comprobante ya está cargado (${util.fmtDate(dup.fecha)}, ${money(dup.total)}).`, 'warn'); return false; }
        const rec = {
          fecha: d.fecha, proveedor: d.proveedor, cuitProveedor: util.isCuit(d.cuitProveedor) ? d.cuitProveedor : '', tipoComprobante: d.tipoComprobante,
          puntoVenta: d.puntoVenta, numero: d.numero, rubro: d.rubro, cuentaId: d.cuentaId, descripcion: d.descripcion,
          neto: r.neto, iva: r.iva, otros: r.otros, total: r.total, alicuota: r.alicuota, computaIva: r.computaIva
        };
        const cta = K.cuentaFin(store.db, d.cuentaId);
        const saldoPrevio = cta && !g ? K.saldoCuenta(store.db, d.cuentaId, '9999-12-31') : null;
        const guardado = g ? store.update('gastos', g.id, rec) : store.insert('gastos', rec, 'gst');
        if (saldoPrevio !== null && saldoPrevio - r.total < 0) ui.toast(`Aviso: ${cta.nombre} queda con saldo negativo. Repone la caja o cargá el gasto en otra cuenta.`, 'warn');
        const file = form.querySelector('#gs-file').files[0];
        ui.toast(`Gasto de ${money(r.total)} guardado${r.computaIva ? ` · crédito fiscal ${money(r.iva)}` : ''}.`);
        if (file) {
          reducirImagen(file).then((f) => backend.files.upload(f, { gastoId: guardado.id, categoria: 'Comprobante de gasto', visibleMiembro: false }))
            .then((doc) => { store.update('gastos', guardado.id, { docId: doc.id }); ui.toast('Comprobante adjuntado.'); })
            .catch((e) => ui.toast(`El gasto se guardó, pero no se pudo adjuntar el archivo: ${e.message}`, 'warn'));
        }
      }
    });
  };

  async function verComprobante(docId) {
    const doc = store.get('documentos', docId);
    if (!doc) return ui.toast('El comprobante no está disponible.', 'warn');
    try { root.open(await backend.files.url(doc), '_blank', 'noopener'); } catch (e) { ui.toast(e.message, 'warn'); }
  }

  /* ---------- Movimientos de tesorería ---------- */
  const TIPOS_MOV = [
    { id: 'aporte', nombre: 'Aporte del socio', signo: 'ingreso' },
    { id: 'retiro', nombre: 'Retiro del socio', signo: 'egreso' },
    { id: 'impuesto', nombre: 'Pago de impuesto', signo: 'egreso' },
    { id: 'comision', nombre: 'Comisión o gasto bancario', signo: 'egreso' },
    { id: 'manual-in', nombre: 'Otro ingreso (intereses, devoluciones)', signo: 'ingreso' },
    { id: 'manual-out', nombre: 'Otro egreso', signo: 'egreso' }
  ];
  const IMPUESTOS = [{ value: 'iva', label: 'IVA' }, { value: 'iibb', label: 'Ingresos Brutos' }, { value: 'ganancias', label: 'Ganancias' }, { value: 'municipal', label: 'Tasas municipales' }, { value: 'otro', label: 'Otro impuesto o tasa (va a gasto)' }];

  PLX.forms.movimiento = (preset = {}) => {
    ensure();
    ui.modal({
      title: 'Registrar movimiento', sub: 'Entradas y salidas de dinero que no son cobros de clientes ni gastos con comprobante.',
      size: 'narrow', submitLabel: 'Registrar',
      body: ui.form([
        { name: 'tipoMov', label: 'Tipo de movimiento', type: 'select', options: TIPOS_MOV.map((t) => ({ value: t.id, label: t.nombre })), value: preset.tipoMov || 'aporte', span: 2 },
        { type: 'html', span: 2, html: `<div class="field" id="mv-imp" hidden><label for="mv-rubro">Impuesto</label><select class="select" id="mv-rubro" name="rubro">${IMPUESTOS.map((o) => `<option value="${o.value}"${o.value === preset.rubro ? ' selected' : ''}>${o.label}</option>`).join('')}</select></div>` },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true, value: util.todayStr() },
        { name: 'cuentaId', label: 'Cuenta', type: 'select', options: cuentasOpts(), value: preset.cuentaId || K.cfg(store.db).cuentaBancoId },
        { name: 'importe', label: 'Importe (ARS)', type: 'number', min: 0.01, step: 0.01, required: true, value: preset.importe },
        { name: 'concepto', label: 'Concepto', maxlength: 140, placeholder: 'Ej.: Pago de IVA de febrero', value: preset.concepto, span: 2 }
      ]),
      onMount(d, form) {
        const sync = () => { d.querySelector('#mv-imp').hidden = form.elements.tipoMov.value !== 'impuesto'; };
        form.elements.tipoMov.addEventListener('change', sync); sync();
      },
      onSubmit(d) {
        const t = TIPOS_MOV.find((x) => x.id === d.tipoMov);
        const origen = d.tipoMov === 'manual-in' || d.tipoMov === 'manual-out' ? 'manual' : d.tipoMov;
        const cuenta = K.cuentaFin(store.db, d.cuentaId);
        if (t.signo === 'egreso' && cuenta && K.saldoCuenta(store.db, d.cuentaId) < d.importe) ui.toast(`Aviso: ${cuenta.nombre} queda con saldo negativo.`, 'warn');
        store.insert('movimientos', { fecha: d.fecha, cuentaId: d.cuentaId, tipo: t.signo, importe: util.round2(d.importe), concepto: d.concepto || t.nombre, origen, rubro: d.tipoMov === 'impuesto' ? (d.rubro || 'iva') : undefined }, 'mov');
        ui.toast(`${t.nombre} registrado.`);
      }
    });
  };

  PLX.forms.transferencia = (preset = {}) => {
    ensure();
    const opts = cuentasOpts();
    if (opts.length < 2) return ui.toast('Necesitás al menos dos cuentas para transferir.', 'warn');
    ui.modal({
      title: 'Transferir entre cuentas', sub: 'Mueve dinero entre tus propias cuentas (por ejemplo, del banco a la caja chica).',
      size: 'narrow', submitLabel: 'Transferir',
      body: ui.form([
        { name: 'origenId', label: 'Desde', type: 'select', options: opts, value: preset.origenId || K.cfg(store.db).cuentaBancoId },
        { name: 'destinoId', label: 'Hacia', type: 'select', options: opts, value: preset.destinoId || K.cfg(store.db).cuentaCajaId },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true, value: util.todayStr() },
        { name: 'importe', label: 'Importe (ARS)', type: 'number', min: 0.01, step: 0.01, required: true, value: preset.importe },
        { name: 'concepto', label: 'Concepto', maxlength: 140, span: 2, placeholder: 'Opcional' }
      ]),
      onSubmit(d) {
        if (d.origenId === d.destinoId) { ui.toast('Elegí dos cuentas distintas.', 'warn'); return false; }
        const transferId = util.uid('trf');
        const base = { fecha: d.fecha, importe: util.round2(d.importe), concepto: d.concepto || `Transferencia ${nombreCuenta(d.origenId)} → ${nombreCuenta(d.destinoId)}`, origen: 'transferencia', transferId };
        store.insert('movimientos', Object.assign({ cuentaId: d.origenId, tipo: 'egreso' }, base), 'mov');
        store.insert('movimientos', Object.assign({ cuentaId: d.destinoId, tipo: 'ingreso' }, base), 'mov');
        ui.toast(`Transferencia de ${money(d.importe)} registrada.`);
      }
    });
  };

  PLX.forms.cuenta = (id) => {
    ensure();
    const c = id ? store.get('cuentasFin', id) : null;
    const todas = cuentas();
    ui.modal({
      title: c ? 'Editar cuenta' : 'Nueva cuenta', size: 'narrow', submitLabel: 'Guardar',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, maxlength: 60, placeholder: 'Ej.: Banco · cuenta de Ingresos Brutos', span: 2 },
        { name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'caja', label: 'Caja (efectivo)' }, { value: 'banco', label: 'Cuenta bancaria' }, { value: 'impuestos', label: 'Cuenta para impuestos' }, { value: 'otra', label: 'Otra' }] },
        { name: 'banco', label: 'Banco', maxlength: 60 },
        { name: 'cbu', label: 'CBU', maxlength: 22, hint: 'Se muestra al transferir la reserva de impuestos.' },
        { name: 'alias', label: 'Alias', maxlength: 40 },
        { name: 'saldoInicial', label: 'Saldo inicial (ARS)', type: 'number', step: 0.01, value: c ? c.saldoInicial : 0 },
        { name: 'fechaSaldo', label: 'Saldo al día', type: 'date', required: true, value: c ? c.fechaSaldo : `${new Date().getFullYear()}-01-01`, hint: 'Los movimientos anteriores a esta fecha no se cuentan.' }
      ], c || { tipo: 'banco' }),
      onSubmit(d) {
        const rec = { nombre: d.nombre, tipo: d.tipo, banco: d.banco, cbu: d.cbu, alias: d.alias, saldoInicial: d.saldoInicial || 0, fechaSaldo: d.fechaSaldo, activa: true };
        if (c) store.update('cuentasFin', c.id, rec);
        else {
          const n = todas.length + 1;
          store.insert('cuentasFin', Object.assign(rec, { codigo: `1.1.${String(n).padStart(2, '0')}` }), 'cf');
        }
        ui.toast('Cuenta guardada.');
      }
    });
  };

  /* ---------- Reglas de reserva de impuestos ---------- */
  PLX.forms.regla = (id) => {
    ensure();
    const cfg = K.cfg(store.db);
    const r = id ? cfg.reservas.find((x) => x.id === id) : null;
    ui.modal({
      title: r ? 'Editar regla' : 'Nueva regla de reserva', size: 'narrow', submitLabel: 'Guardar',
      sub: 'De cada cobro se separa este porcentaje y se deriva a la cuenta que elijas.',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, maxlength: 60, placeholder: 'Ej.: Ingresos Brutos', span: 2 },
        { name: 'base', label: 'Se calcula sobre', type: 'select', options: [{ value: 'iva', label: 'El IVA del cobro' }, { value: 'neto', label: 'El neto (sin IVA)' }, { value: 'total', label: 'El total cobrado' }] },
        { name: 'porcentaje', label: 'Porcentaje', type: 'number', min: 0, max: 100, step: 0.01, required: true },
        { name: 'cuentaId', label: 'Se transfiere a', type: 'select', options: cuentasOpts(), span: 2 },
        { name: 'tipo', label: 'Cómo se registra', type: 'select', options: [{ value: 'iva', label: 'IVA débito fiscal (no es gasto)' }, { value: 'impuesto', label: 'Impuesto sobre los ingresos (es gasto)' }], span: 2 },
        { name: 'activa', label: 'Regla activa', type: 'switch', span: 2 }
      ], r || { base: 'neto', porcentaje: 0, tipo: 'impuesto', activa: true, cuentaId: cfg.cuentaImpuestosId }),
      onSubmit(d) {
        const reglas = cfg.reservas.map((x) => Object.assign({}, x));
        const nueva = { id: r ? r.id : util.uid('rs'), nombre: d.nombre, base: d.base, porcentaje: d.porcentaje, cuentaId: d.cuentaId, tipo: d.tipo, activa: !!d.activa };
        const i = reglas.findIndex((x) => x.id === nueva.id);
        if (i >= 0) reglas[i] = nueva; else reglas.push(nueva);
        store.setConfig({ contable: { reservas: reglas } });
        ui.toast('Regla guardada. Se aplica a los cobros que todavía no se transfirieron.');
      }
    });
  };

  /* ---------- Arqueo y cierre semanal de caja chica ---------- */
  PLX.forms.arqueo = (cuentaId, semana) => {
    ensure();
    const cfg = K.cfg(store.db);
    const res = K.cajaResumen(store.db, cuentaId, semana.desde, semana.hasta);
    const cuenta = nombreCuenta(cuentaId);
    ui.modal({
      title: `Cerrar la semana · ${cuenta}`, sub: `${util.fmtDate(semana.desde)} al ${util.fmtDate(semana.hasta)}`,
      size: 'narrow', submitLabel: 'Cerrar semana',
      body: `<div class="arq">
        <div class="arq-fila"><span>Saldo según el sistema</span><b>${money(res.saldoFinal)}</b></div>
        ${ui.form([{ name: 'conteo', label: 'Efectivo contado en la caja (ARS)', type: 'number', min: 0, step: 0.01, required: true, value: res.saldoFinal }])}
        <div class="arq-fila"><span>Diferencia</span><b id="aq-dif">—</b></div>
        <div class="arq-fila"><span>Fondo fijo de la caja</span><b>${money(cfg.fondoCajaChica)}</b></div>
        <div class="arq-fila"><span>A reponer desde ${esc(nombreCuenta(cfg.cuentaBancoId))}</span><b id="aq-repo">—</b></div>
        <div class="field"><label for="aq-nota">Nota</label><input class="input" id="aq-nota" name="nota" maxlength="160" placeholder="Opcional"></div>
        <p class="tiny muted">Si hay diferencia se registra como sobrante o faltante de caja. La reposición deja la caja en el fondo fijo para la semana siguiente.</p>
      </div>`,
      onMount(d, form) {
        const calc = () => {
          const c = util.round2(Number(form.elements.conteo.value) || 0);
          const dif = util.round2(c - res.saldoFinal);
          d.querySelector('#aq-dif').textContent = dif === 0 ? 'Sin diferencia' : `${dif > 0 ? 'Sobrante' : 'Faltante'} ${money(Math.abs(dif))}`;
          d.querySelector('#aq-dif').className = dif === 0 ? '' : 'is-bad';
          d.querySelector('#aq-repo').textContent = money(Math.max(0, cfg.fondoCajaChica - c));
        };
        form.elements.conteo.addEventListener('input', calc); calc();
      },
      onSubmit(d) {
        const plan = K.planCierreCaja(store.db, { cuentaId, desde: semana.desde, hasta: semana.hasta, conteo: d.conteo, fecha: util.todayStr() <= semana.hasta ? util.todayStr() : semana.hasta, nota: d.nota, uid: (p) => util.uid(p) });
        plan.movimientos.forEach((m) => store.insert('movimientos', m, 'mov'));
        store.insert('rendiciones', plan.rendicion, 'rnd');
        ui.toast(`Semana cerrada${plan.rendicion.reposicion ? ` · se repuso ${money(plan.rendicion.reposicion)}` : ''}.`);
      }
    });
  };

  PLX.contabilidad = { ensure, cuentas, cuentasOpts, nombreCuenta, verComprobante, reducirImagen, TIPOS_MOV };
})(window);
