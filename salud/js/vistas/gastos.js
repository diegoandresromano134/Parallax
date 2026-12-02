/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Facturas de gastos (cuentas por pagar)
   Carga de comprobantes de proveedores y obligaciones, lectura automática
   con IA (PDF o foto), pagos parciales o totales y libro IVA Compras.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const ALICUOTAS = [{ value: '0', label: 'Sin IVA discriminado' }, { value: '10.5', label: '10,5 %' }, { value: '21', label: '21 %' }, { value: '27', label: '27 %' }];

  /* ---------- Formulario de gasto ---------- */
  SALUD.forms.gasto = function (id, preset = {}) {
    const g = id ? datos.get('gastos', id) : null;
    const v = Object.assign({ fecha: h.hoy(), periodo: h.periodoActual(), tipoComprobante: 'Factura A', unidad: 'general', naturaleza: '', alicuota: '21', percepciones: 0 }, preset, g || {});
    if (g) v.alicuota = g.neto ? String(Math.round((g.iva / g.neto) * 1000) / 10) : '0';
    if (!ALICUOTAS.some((a) => a.value === String(v.alicuota))) v.alicuota = '0';
    let archivoIA = preset._archivo || null;
    const puede = datos.escribe('gastos');
    const iaBtn = !g && puede ? `<div class="note mb">${icon('sparkles', 'i-sm')}<div class="grow"><strong>Cargá la factura con IA.</strong> Subí ${datos.simulador ? 'una foto' : 'el PDF o una foto'} y el asistente completa proveedor, número, fechas, importes y categoría. Revisá los datos antes de guardar.</div><button type="button" class="btn btn-sm btn-ia" data-maction="leer-ia">${icon('file-up', 'i-sm')} Leer comprobante</button></div><div id="ia-estado"></div>` : '';
    const provOpts = [{ value: '', label: 'Sin proveedor / organismo' }].concat(h.op.proveedores());
    ui.modal({
      title: g ? `${puede ? 'Editar' : 'Ver'} comprobante de gasto` : 'Cargar factura de gasto',
      sub: 'Facturas de proveedores, servicios, impuestos y otras obligaciones. Se imputan al período (devengado) y se pagan desde «Pagos».',
      size: 'wide',
      submitLabel: g ? 'Guardar cambios' : 'Guardar comprobante',
      body: iaBtn + ui.form([
        { type: 'section', label: 'Comprobante' },
        { name: 'proveedorId', label: 'Proveedor', type: 'select', options: provOpts },
        { name: 'nombre', label: 'Nombre (si no está en el padrón)', placeholder: 'Ej.: Distribuidora eléctrica' },
        { name: 'tipoComprobante', label: 'Tipo de comprobante', type: 'select', options: modelo.LISTAS.tiposComprobante },
        { name: 'puntoVenta', label: 'Punto de venta', placeholder: '00003', maxlength: 5 },
        { name: 'numero', label: 'Número', placeholder: '00012345', maxlength: 12 },
        { name: 'cae', label: 'CAE (opcional)', maxlength: 20 },
        { name: 'fecha', label: 'Fecha de emisión', type: 'date', required: true },
        { name: 'vencimiento', label: 'Vencimiento de pago', type: 'date' },
        { name: 'periodo', label: 'Período al que corresponde', type: 'month', required: true, hint: 'Mes en el que se imputa el gasto (devengado).' },
        { type: 'section', label: 'Clasificación' },
        { name: 'categoriaId', label: 'Categoría', type: 'select', groups: h.op.categorias('egreso'), required: true, placeholder: 'Elegí la categoría' },
        { name: 'naturaleza', label: 'Fijo o variable', type: 'select', options: [{ value: '', label: 'Según la categoría' }, { value: 'fijo', label: 'Fijo' }, { value: 'variable', label: 'Variable' }] },
        { name: 'unidad', label: 'Unidad de negocio', type: 'select', options: h.op.unidades() },
        { type: 'section', label: 'Importes' },
        { name: 'neto', label: 'Importe neto gravado ($)', type: 'number', step: '0.01', min: 0, required: true },
        { name: 'alicuota', label: 'Alícuota de IVA', type: 'select', options: ALICUOTAS },
        { name: 'iva', label: 'IVA ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'percepciones', label: 'Percepciones y otros tributos ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'total', label: 'Total del comprobante ($)', type: 'number', step: '0.01', min: 0.01, required: true },
        { name: 'detalle', label: 'Detalle', type: 'textarea', span: 2, placeholder: 'Qué se compró o qué servicio se facturó' }
      ], v) + (g ? firmaDeGasto(g, puede) + h.adjuntos({ entidad: 'gasto', id: g.id, titulo: 'Factura y comprobantes de pago' }) + historialPagos(g) : '<p class="muted small mt">Después de guardar vas a poder adjuntar el PDF de la factura y registrar el pago.</p>'),
      onMount(d) {
        const $ = (n) => d.querySelector(`[name=${n}]`);
        const recalcular = (desde) => {
          const neto = Number($('neto').value) || 0;
          const alic = Number($('alicuota').value) || 0;
          if (desde !== 'iva') $('iva').value = alic ? util.round2((neto * alic) / 100) : 0;
          const iva = Number($('iva').value) || 0;
          if (desde !== 'total') $('total').value = util.round2(neto + iva + (Number($('percepciones').value) || 0)) || '';
        };
        ['neto', 'alicuota', 'percepciones'].forEach((n) => $(n).addEventListener('input', () => recalcular(n)));
        $('alicuota').addEventListener('change', () => recalcular('alicuota'));
        $('iva').addEventListener('input', () => recalcular('iva'));
        $('proveedorId').addEventListener('change', () => {
          const p = datos.get('proveedores', $('proveedorId').value);
          if (p && p.categoriaId && !$('categoriaId').value) $('categoriaId').value = p.categoriaId;
          if (p) $('nombre').value = '';
          if (p && p.condicionIva !== 'Responsable Inscripto' && $('tipoComprobante').value === 'Factura A') { $('tipoComprobante').value = 'Factura C'; $('alicuota').value = '0'; recalcular('alicuota'); }
        });
        if (!g && !v.total) recalcular();
        d._aplicarIA = (x) => {
          if (x.proveedor_id) $('proveedorId').value = x.proveedor_id; else if (x.proveedor_nombre) $('nombre').value = x.proveedor_nombre + (x.proveedor_cuit ? ` (CUIT ${util.fmtCuit(x.proveedor_cuit)})` : '');
          if (modelo.LISTAS.tiposComprobante.includes(x.tipo_comprobante)) $('tipoComprobante').value = x.tipo_comprobante;
          if (x.punto_venta) $('puntoVenta').value = x.punto_venta;
          if (x.numero) $('numero').value = x.numero;
          if (x.cae) $('cae').value = x.cae;
          if (/^\d{4}-\d{2}-\d{2}$/.test(x.fecha)) $('fecha').value = x.fecha;
          if (/^\d{4}-\d{2}-\d{2}$/.test(x.vencimiento)) $('vencimiento').value = x.vencimiento;
          if (/^\d{4}-\d{2}$/.test(x.periodo)) $('periodo').value = x.periodo;
          if (x.categoria_id) $('categoriaId').value = x.categoria_id;
          $('neto').value = x.neto || '';
          const alic = x.neto ? Math.round((x.iva / x.neto) * 1000) / 10 : 0;
          $('alicuota').value = ALICUOTAS.some((a) => Number(a.value) === alic) ? String(alic) : '0';
          $('iva').value = x.iva || 0;
          $('percepciones').value = x.percepciones || 0;
          $('total').value = x.total || '';
          if (x.detalle) $('detalle').value = x.detalle;
        };
      },
      onAction: {
        'leer-ia': async (btn) => {
          if (!datos.ia.disponible) { ui.toast(datos.ia.motivo || 'El asistente de IA no está disponible.', 'warn'); return; }
          if (datos.simulador && !datos.ia.imagenes) { ui.toast('Este visor no permite enviarle imágenes a Claude. En tu servidor la lectura de facturas funciona con PDF e imágenes.', 'warn'); return; }
          const file = await h.elegirArchivo(datos.simulador ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png,image/webp');
          if (!file) return;
          const est = document.getElementById('ia-estado');
          btn.disabled = true;
          est.innerHTML = `<div class="note mb"><span class="cursor"></span><div>Leyendo «${esc(file.name)}»…</div></div>`;
          try {
            const x = datos.simulador ? await leerConClaude(file) : await leerEnServidor(file);
            if (!x.es_comprobante) throw new Error('El archivo no parece un comprobante de gasto.');
            document.getElementById('modal')._aplicarIA(x);
            archivoIA = file;
            est.innerHTML = `<div class="note ${x.confianza === 'alta' ? '' : 'is-magenta'} mb">${icon(x.confianza === 'alta' ? 'check' : 'alert', 'i-sm')}<div>Datos leídos con confianza <strong>${esc(x.confianza)}</strong>. ${esc(x.observaciones || 'Revisalos antes de guardar.')} El archivo se adjuntará al guardar.</div></div>`;
          } catch (e) {
            est.innerHTML = `<div class="note is-magenta mb">${icon('alert', 'i-sm')}<div>${esc(e.message)}</div></div>`;
          } finally { btn.disabled = false; }
        }
      },
      onSubmit(val) {
        if (!puede) return undefined;
        if (!val.proveedorId && !val.nombre) { ui.toast('Elegí un proveedor o escribí el nombre.', 'warn'); return false; }
        const total = util.round2(val.total);
        const rec = {
          proveedorId: val.proveedorId || null, nombre: val.proveedorId ? h.nombre.proveedor(val.proveedorId) : val.nombre,
          tipoComprobante: val.tipoComprobante, puntoVenta: val.puntoVenta, numero: val.numero, cae: val.cae,
          fecha: val.fecha, vencimiento: val.vencimiento || val.fecha, periodo: val.periodo, categoriaId: val.categoriaId, naturaleza: val.naturaleza || null, unidad: val.unidad,
          neto: util.round2(val.neto), iva: util.round2(val.iva || 0), percepciones: util.round2(val.percepciones || 0), total, detalle: val.detalle, estimado: false
        };
        const dup = datos.all('gastos').find((x) => x.id !== (g && g.id) && x.numero && x.numero === rec.numero && x.puntoVenta === rec.puntoVenta && (x.proveedorId || x.nombre) === (rec.proveedorId || rec.nombre));
        if (dup) { ui.toast(`Ese comprobante ya está cargado (${h.fecha(dup.fecha)}).`, 'warn'); return false; }
        if (g) { datos.update('gastos', g.id, rec); ui.toast('Comprobante actualizado.'); return undefined; }
        const nuevo = datos.insert('gastos', Object.assign(rec, { origen: preset.origen || 'factura', recurrenteId: preset.recurrenteId || null }), 'gto');
        if (archivoIA) datos.subirArchivo(archivoIA, { entidad: 'gasto', entidadId: nuevo.id, categoria: 'Factura' }).catch((e) => ui.toast(e.message, 'warn'));
        ui.toast('Comprobante guardado.');
        return undefined;
      }
    });
  };

  async function leerEnServidor(file) {
    const r = await fetch('/api/ia/extraer', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/pdf' }, body: file });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j.datos;
  }

  /** Simulador: la foto de la factura va a Claude desde la página (cuenta de quien mira). */
  async function leerConClaude(file) {
    const H = SALUD.herramientas;
    const props = H.ESQUEMA_COMPROBANTE.properties;
    const forma = Object.keys(props).map((k) => `- ${k}: ${props[k].type}${props[k].enum ? ` (uno de: ${props[k].enum.join(' | ')})` : ''}${props[k].description ? ` · ${props[k].description}` : ''}`).join('\n');
    let x;
    try {
      x = await datos.claude.sample.json(`${H.instruccionesComprobante(datos.db)}\n\nLa imagen adjunta es el comprobante. Respondé solo con un objeto JSON con exactamente estas claves:\n${forma}`, { images: [file] });
    } catch (e) {
      throw new Error({ not_granted: 'No se dio permiso para usar Claude en esta página.', image_rejected: 'La imagen no se pudo leer: probá con otra foto (JPG o PNG).', rate_limited: 'Se alcanzó el límite de consultas por ahora.', invalid_json: 'No se pudieron interpretar los datos de la factura. Probá con una foto más nítida.' }[e && e.code] || 'No se pudo leer el comprobante.');
    }
    if (!x || typeof x !== 'object') throw new Error('No se pudieron interpretar los datos de la factura.');
    const cuit = String(x.proveedor_cuit || '').replace(/\D/g, '');
    const prov = datos.all('proveedores').find((p) => (cuit && String(p.cuit || '').replace(/\D/g, '') === cuit) || util.normalize(p.nombre) === util.normalize(x.proveedor_nombre));
    x.proveedor_id = prov ? prov.id : null;
    ['neto', 'iva', 'percepciones', 'total'].forEach((k) => (x[k] = Number(x[k]) || 0));
    if (!(datos.config().categorias || []).some((c) => c.id === x.categoria_id)) x.categoria_id = prov ? prov.categoriaId || '' : '';
    if (x.es_comprobante === undefined) x.es_comprobante = true;
    return x;
  }

  function historialPagos(g) {
    const pagos = datos.where('movimientos', (m) => m.tipo === 'egreso' && m.gastoId === g.id).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const e = calc.estadoGasto(datos.db, g);
    return `<div class="ficha-sec mt"><div class="ficha-head"><h3 class="ficha-title">${icon('wallet', 'i-sm')} Pagos</h3>${h.estado(e)}</div>
      ${pagos.length ? `<ul class="mini-list">${pagos.map((m) => `<li><span>${h.fecha(m.fecha)} · ${esc(h.nombre.cuenta(m.cuentaId))} · ${esc(m.medio || '')}</span><span class="money">${h.$$(m.importe)}</span></li>`).join('')}</ul>` : '<p class="muted small">Sin pagos registrados.</p>'}
      <p class="small mt">Saldo pendiente: <strong class="money">${h.$$(e.saldo)}</strong></p></div>`;
  }

  /* ---------- Firma de la Dirección médica ---------- */
  const firmaPago = (g) => (SALUD.firmas ? SALUD.firmas.estadoPago(datos.db, g) : { habilitado: true, estado: 'no_requiere' });
  /** Recuadro de firma en la ficha de una compra de medicamentos, insumos o prestaciones. */
  function firmaDeGasto(g, puede) {
    const e = firmaPago(g);
    if (e.estado === 'no_requiere' || !SALUD.firmaUI) return '';
    if (g.origen === 'liquidacion') return SALUD.firmaUI.recuadro('liquidacion', g.liquidacionId, { puedeEnviar: false }).replace('</header>', `</header><p class="small">Viene de la <a class="link" href="#liquidaciones-${esc(g.liquidacionId)}">liquidación del prestador</a>: se firma allá.</p>`);
    return SALUD.firmaUI.recuadro('compra', g.id, { puedeEnviar: puede, accionEnviar: 'enviar-firma-gasto', accionRetirar: 'retirar-firma-gasto' });
  }
  // Acciones del recuadro dentro de la ventana del comprobante
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('#modal [data-action="enviar-firma-gasto"], #modal [data-action="retirar-firma-gasto"], [data-action="enviar-firma-gasto"]');
    if (!b) return;
    ev.preventDefault();
    if (b.dataset.action === 'enviar-firma-gasto') SALUD.firmaUI.dialogoEnviar('compra', b.dataset.id);
    else { try { await SALUD.firmaServicio.anular(b.dataset.firma); ui.toast('Retirada de la bandeja de firmas.'); ui.close(); } catch (err) { ui.toast(err.message, 'warn'); } }
  });

  /* ---------- Pago ---------- */
  SALUD.forms.pagarGasto = function (id) {
    const g = datos.get('gastos', id);
    if (!g) return;
    const fp = firmaPago(g);
    if (!fp.habilitado) return ui.toast(fp.motivo || 'Falta la firma del Director médico.', 'warn');
    const e = calc.estadoGasto(datos.db, g);
    if (e.saldo <= 0) return ui.toast('Ese comprobante ya está pagado.', 'warn');
    if (!datos.all('cuentas').length) return ui.toast('Primero creá una caja o cuenta bancaria.', 'warn');
    ui.modal({
      title: 'Registrar pago',
      sub: `${esc(g.nombre || h.nombre.proveedor(g.proveedorId))} · ${esc(g.tipoComprobante)} ${esc(g.puntoVenta || '')}${g.numero ? `-${esc(g.numero)}` : ''} · saldo ${h.$$(e.saldo)}`,
      body: ui.form([
        { name: 'fecha', label: 'Fecha de pago', type: 'date', required: true },
        { name: 'importe', label: 'Importe pagado ($)', type: 'number', step: '0.01', min: 0.01, max: e.saldo, required: true, hint: 'Podés registrar pagos parciales.' },
        { name: 'cuentaId', label: 'Desde la cuenta', type: 'select', options: h.op.cuentas(), required: true },
        { name: 'medio', label: 'Medio de pago', type: 'select', options: modelo.LISTAS.mediosPago },
        { name: 'referencia', label: 'Referencia / N.º de operación', span: 2 }
      ], { fecha: h.hoy(), importe: e.saldo, medio: 'Transferencia', cuentaId: (datos.all('cuentas').find((c) => c.tipo === 'banco') || {}).id }),
      submitLabel: 'Registrar pago',
      onSubmit(val) {
        datos.insert('movimientos', {
          tipo: 'egreso', fecha: val.fecha, cuentaId: val.cuentaId, importe: util.round2(val.importe), categoriaId: g.categoriaId, unidad: g.unidad,
          concepto: `Pago · ${g.nombre || h.nombre.proveedor(g.proveedorId)}${g.numero ? ` · ${g.tipoComprobante} ${g.puntoVenta || ''}-${g.numero}` : ''}`, medio: val.medio, referencia: val.referencia,
          gastoId: g.id, terceroTipo: 'proveedor', terceroId: g.proveedorId, origen: 'pago', conciliado: false
        }, 'mov');
        ui.toast('Pago registrado.');
      }
    });
  };

  /** Pago de varios comprobantes de una vez. */
  async function pagarVarios(ids) {
    const todos = ids.map((id) => datos.get('gastos', id)).filter(Boolean).map((g) => ({ g, e: calc.estadoGasto(datos.db, g) })).filter((x) => x.e.saldo > 0);
    const items = todos.filter((x) => firmaPago(x.g).habilitado);
    if (todos.length > items.length) ui.toast(`${todos.length - items.length} ${todos.length - items.length === 1 ? 'comprobante queda afuera' : 'comprobantes quedan afuera'}: ${todos.length - items.length === 1 ? 'le falta' : 'les falta'} la firma del Director médico.`, 'warn');
    if (!items.length) return ui.toast('Seleccioná comprobantes con saldo pendiente y firma médica.', 'warn');
    const total = util.sum(items, (x) => x.e.saldo);
    ui.modal({
      title: `Pagar ${items.length} comprobantes`,
      sub: `Total ${h.$$(total)}. Se registra un pago por cada comprobante, por su saldo.`,
      body: ui.form([
        { name: 'fecha', label: 'Fecha de pago', type: 'date', required: true },
        { name: 'cuentaId', label: 'Desde la cuenta', type: 'select', options: h.op.cuentas(), required: true },
        { name: 'medio', label: 'Medio', type: 'select', options: modelo.LISTAS.mediosPago }
      ], { fecha: h.hoy(), medio: 'Transferencia' }) + `<ul class="mini-list mt">${items.map((x) => `<li><span>${esc(x.g.nombre || h.nombre.proveedor(x.g.proveedorId))}</span><span class="money">${h.$$(x.e.saldo)}</span></li>`).join('')}</ul>`,
      submitLabel: 'Registrar pagos',
      onSubmit(val) {
        datos.lote(() => items.forEach(({ g, e }) => datos.insert('movimientos', { tipo: 'egreso', fecha: val.fecha, cuentaId: val.cuentaId, importe: e.saldo, categoriaId: g.categoriaId, unidad: g.unidad, concepto: `Pago · ${g.nombre || h.nombre.proveedor(g.proveedorId)}${g.numero ? ` · ${g.tipoComprobante} ${g.puntoVenta || ''}-${g.numero}` : ''}`, medio: val.medio, gastoId: g.id, terceroTipo: 'proveedor', terceroId: g.proveedorId, origen: 'pago', conciliado: false }, 'mov')));
        SALUD.app.estado.gastos.sel = new Set();
        ui.toast(`${items.length} pagos registrados.`);
      }
    });
  }

  async function borrar(id) {
    const g = datos.get('gastos', id);
    const pagos = datos.where('movimientos', (m) => m.gastoId === id);
    const ok = await ui.confirm({ title: 'Eliminar comprobante', message: `Se eliminará el comprobante de «${esc(g.nombre || h.nombre.proveedor(g.proveedorId))}» por ${h.$$(g.total)}.${pagos.length ? ` También se eliminarán sus ${pagos.length} pagos registrados.` : ''}`, confirmLabel: 'Eliminar', danger: true });
    if (!ok) return;
    datos.lote(() => { pagos.forEach((m) => datos.remove('movimientos', m.id)); datos.remove('gastos', id); });
    ui.toast('Comprobante eliminado.');
  }

  function libroIva(periodo) {
    const db = datos.db;
    const rows = datos.all('gastos').filter((g) => calc.fechas.periodo(g.fecha) === periodo && !g.anulado).sort((a, b) => a.fecha.localeCompare(b.fecha));
    h.csv(`libro-iva-compras-${periodo}.csv`, [['Fecha', 'Tipo', 'Punto de venta', 'Número', 'Proveedor', 'CUIT', 'Condición IVA', 'Neto gravado', 'IVA', 'Percepciones y otros', 'Total', 'Categoría', 'Período imputado']].concat(rows.map((g) => {
      const p = datos.get('proveedores', g.proveedorId) || {};
      const s = calc.esNotaCredito(g) ? -1 : 1;
      return [h.fecha(g.fecha), g.tipoComprobante, g.puntoVenta || '', g.numero || '', g.nombre || p.nombre || '', util.fmtCuit(p.cuit || ''), p.condicionIva || '', h.csvNum(s * g.neto), h.csvNum(s * g.iva), h.csvNum(s * (g.percepciones || 0)), h.csvNum(s * g.total), calc.categoriaNombre(db, g.categoriaId), g.periodo || ''];
    })));
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.gastos = {
    titulo: 'Facturas de gastos',
    modulo: 'finanzas',
    render(ctx) {
      const st = ctx.state;
      st.sel = st.sel || new Set();
      st.limite = st.limite || 100;
      const db = datos.db;
      const hoy = h.hoy();
      const tab = ['pendientes', 'vencidos', 'pagados', 'todos'].includes(ctx.sub) ? ctx.sub : 'pendientes';
      const idx = calc.indexarAplicaciones(db);
      const todos = datos.all('gastos').map((g) => ({ g, e: calc.estadoGasto(db, g, hoy, idx) }));
      const pp = calc.porPagar(db, hoy);
      const st_ = (x) => x.e.estado;
      const lista = todos.filter((x) => {
        if (tab === 'pendientes' && !['pendiente', 'parcial', 'vencido'].includes(st_(x))) return false;
        if (tab === 'vencidos' && st_(x) !== 'vencido') return false;
        if (tab === 'pagados' && st_(x) !== 'saldado') return false;
        if (st.periodo && calc.periodoDe(x.g) !== st.periodo) return false;
        if (st.categoria && x.g.categoriaId !== st.categoria) return false;
        if (st.naturaleza && calc.naturaleza(db, x.g) !== st.naturaleza) return false;
        return h.coincide(st.q, x.g.nombre, h.nombre.proveedor(x.g.proveedorId), x.g.numero, x.g.detalle, h.nombre.categoria(x.g.categoriaId));
      }).sort((a, b) => (tab === 'pagados' || tab === 'todos' ? String(b.g.fecha).localeCompare(String(a.g.fecha)) : String(a.g.vencimiento || a.g.fecha).localeCompare(String(b.g.vencimiento || b.g.fecha))));
      const puede = datos.escribe('gastos');
      const periodoDev = st.periodo || h.periodoActual();
      const dev = calc.resumenPeriodo(db, periodoDev);

      const cols = [
        puede && tab !== 'pagados' ? { label: '', mlabel: 'Seleccionar', cell: (x) => (x.e.saldo > 0 ? `<label class="check"><input type="checkbox" data-change="sel" data-id="${x.g.id}"${st.sel.has(x.g.id) ? ' checked' : ''} aria-label="Seleccionar"><span></span></label>` : '') } : null,
        { label: 'Fecha', cell: (x) => `${h.fecha(x.g.fecha)}<span class="sub-line">Vence ${h.fecha(x.g.vencimiento)}</span>` },
        { label: 'Proveedor y comprobante', primary: true, cell: (x) => `<button class="link" data-action="ver" data-id="${x.g.id}">${esc(x.g.nombre || h.nombre.proveedor(x.g.proveedorId) || 'Sin proveedor')}</button><span class="sub-line">${esc(x.g.tipoComprobante || '')} ${esc(x.g.puntoVenta || '')}${x.g.numero ? `-${esc(x.g.numero)}` : ''}${x.g.estimado ? ' · importe estimado' : ''}${datos.documentosDe('gasto', x.g.id).length ? ` · ${icon('paperclip', 'i-sm')}` : ''}</span>` },
        { label: 'Categoría', cell: (x) => `${esc(h.nombre.categoria(x.g.categoriaId))}<span class="sub-line">${calc.naturaleza(db, x.g) === 'fijo' ? 'Fijo' : 'Variable'} · ${esc(h.mes(calc.periodoDe(x.g)))}</span>` },
        { label: 'Total', cls: 'num', cell: (x) => h.plata(x.g.total) },
        { label: 'Saldo', cls: 'num', cell: (x) => (x.e.saldo > 0 ? h.plata(x.e.saldo, x.e.estado === 'vencido' ? 'neg' : '') : '<span class="muted">—</span>') },
        { label: 'Estado', cell: (x) => { const fp = x.e.saldo > 0 ? firmaPago(x.g) : null; return `${h.estado(x.e)}${fp && fp.estado !== 'no_requiere' ? `<span class="sub-line">${SALUD.firmaUI.badge(fp.estado)}</span>` : ''}`; } },
        { label: '', cls: 'right', mlabel: '', cell: (x) => { const fp = x.e.saldo > 0 ? firmaPago(x.g) : null; return `<span class="tiny-btns">${puede && x.e.saldo > 0 && datos.escribe('movimientos') ? (fp.habilitado ? `<button class="btn btn-xs" data-action="pagar" data-id="${x.g.id}">${icon('wallet', 'i-sm')} Pagar</button>` : x.g.origen !== 'liquidacion' && ['sin_enviar', 'observada', 'invalidada'].includes(fp.estado) ? `<button class="btn btn-xs" data-action="enviar-firma-gasto" data-id="${x.g.id}" title="${esc(fp.motivo)}">${icon('send', 'i-sm')} A firma</button>` : `<span class="muted small" title="${esc(fp.motivo)}">${icon('lock', 'i-sm')}</span>`) : ''}${ui.iconBtn('ver', puede ? 'edit' : 'eye', puede ? 'Editar' : 'Ver', `data-id="${x.g.id}"`)}${puede ? ui.iconBtn('borrar', 'trash', 'Eliminar', `data-id="${x.g.id}"`) : ''}</span>`; } }
      ].filter(Boolean);
      const selTotal = util.sum(todos.filter((x) => st.sel.has(x.g.id)), (x) => x.e.saldo);

      return `
        ${h.pagina({ titulo: 'Facturas de gastos', sub: 'Comprobantes de proveedores, servicios, impuestos y obligaciones: lo que se debe, cuándo vence y lo que ya se pagó.', acciones: `<button class="btn btn-sm" data-action="libro-iva">${icon('download', 'i-sm')} Libro IVA Compras</button>${h.btn('gastos', 'nuevo', 'Cargar factura')}` })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Total por pagar', value: h.M(pp.total), hint: `${pp.items.length} comprobantes con saldo`, ic: 'receipt' })}
          ${ui.kpi({ label: 'Vencido', value: h.M(pp.vencido), hint: pp.tramos.filter((t) => t.id !== 'a-vencer' && t.importe > 0).map((t) => `${t.nombre}: ${h.M(t.importe)}`).join(' · ') || 'Nada vencido', ic: 'alert', tone: pp.vencido > 0 ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Vence en 7 días', value: h.M(pp.proximos7), hint: `En 30 días: ${h.M(pp.proximos30)}`, ic: 'calendar' })}
          ${ui.kpi({ label: `Gastos devengados · ${h.mesCorto(periodoDev)}`, value: h.M(dev.egresos), hint: `Fijos ${h.M(dev.fijos)} · variables ${h.M(dev.variables)}`, ic: 'scale' })}
        </div>
        ${ui.tabs([
          { id: 'pendientes', label: 'Pendientes de pago', href: '#gastos-pendientes', n: todos.filter((x) => ['pendiente', 'parcial', 'vencido'].includes(x.e.estado)).length },
          { id: 'vencidos', label: 'Vencidos', href: '#gastos-vencidos', n: todos.filter((x) => x.e.estado === 'vencido').length },
          { id: 'pagados', label: 'Pagados', href: '#gastos-pagados' },
          { id: 'todos', label: 'Todos', href: '#gastos-todos', n: todos.length }
        ], tab)}
        <div class="toolbar">
          ${h.buscador(st.q, 'Buscar proveedor, número, detalle…')}
          <select class="select sm" data-change="periodo" aria-label="Período"><option value="">Todos los períodos</option>${Array.from({ length: 24 }, (_, i) => calc.fechas.sumarMeses(h.periodoActual(), 1 - i)).map((p) => `<option value="${p}"${st.periodo === p ? ' selected' : ''}>${h.mes(p)}</option>`).join('')}</select>
          <select class="select sm" data-change="categoria" aria-label="Categoría"><option value="">Todas las categorías</option>${h.op.categorias('egreso').map((g) => `<optgroup label="${esc(g.label)}">${g.options.map((o) => `<option value="${o.value}"${st.categoria === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</optgroup>`).join('')}</select>
          <select class="select sm" data-change="naturaleza" aria-label="Naturaleza"><option value="">Fijos y variables</option><option value="fijo"${st.naturaleza === 'fijo' ? ' selected' : ''}>Solo fijos</option><option value="variable"${st.naturaleza === 'variable' ? ' selected' : ''}>Solo variables</option></select>
          <span class="grow"></span>
          ${st.sel.size ? `<button class="btn btn-sm btn-primary" data-action="pagar-sel">${icon('wallet', 'i-sm')} Pagar ${st.sel.size} · ${h.$(selTotal)}</button>` : ''}
        </div>
        ${ui.table({ cols, rows: lista.slice(0, st.limite), empty: tab === 'pendientes' ? 'No hay pagos pendientes.' : 'No hay comprobantes con estos filtros.', emptyIcon: 'receipt', rowAttr: (x) => (x.e.estado === 'vencido' ? 'class="is-alert"' : ''), foot: lista.length ? `<tr><td colspan="${cols.length - 4}">${lista.length} comprobantes</td><td class="num">${h.plata(util.sum(lista, (x) => x.g.total))}</td><td class="num">${h.plata(util.sum(lista, (x) => x.e.saldo))}</td><td colspan="2"></td></tr>` : '' })}
        ${lista.length > st.limite ? `<div class="center mt"><button class="btn btn-sm" data-action="mas">Mostrar más (${lista.length - st.limite})</button></div>` : ''}`;
    },
    acciones: {
      nuevo: () => SALUD.forms.gasto(),
      ver: (el) => SALUD.forms.gasto(el.dataset.id),
      pagar: (el) => SALUD.forms.pagarGasto(el.dataset.id),
      borrar: (el) => borrar(el.dataset.id),
      'pagar-sel': (el, e, ctx) => pagarVarios([...ctx.state.sel]),
      mas: (el, e, ctx) => { ctx.state.limite += 200; ctx.render(); },
      'libro-iva': (el, e, ctx) => {
        ui.modal({
          title: 'Libro IVA Compras', size: 'narrow', submitLabel: 'Descargar CSV',
          body: ui.form([{ name: 'periodo', label: 'Mes de emisión', type: 'month', required: true }], { periodo: ctx.state.periodo || h.ultimoCerrado() }) + '<p class="muted small mt">CSV con separador «;» y coma decimal, listo para tu planilla o para el estudio contable. Las notas de crédito van en negativo.</p>',
          onSubmit: (v) => libroIva(v.periodo)
        });
      }
    },
    cambios: {
      periodo: (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      categoria: (el, e, ctx) => { ctx.state.categoria = el.value; ctx.render(); },
      naturaleza: (el, e, ctx) => { ctx.state.naturaleza = el.value; ctx.render(); },
      sel: (el, e, ctx) => { if (el.checked) ctx.state.sel.add(el.dataset.id); else ctx.state.sel.delete(el.dataset.id); ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
