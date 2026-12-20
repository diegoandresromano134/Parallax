/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · Liquidación de facturas
   Factura del prestador (ambulatorio o internación) → detalle de prestaciones
   (leído con IA, pegado desde Excel o cargado a mano) → valorización contra
   el valor de convenio APROBADO vigente a la fecha de cada prestación →
   débitos (valor superior, sin convenio, sin autorización, duplicados y
   auditorías) → aprobación: la factura neta de débitos pasa a «Facturas de
   gastos» para pagarla y entra en el costo prestacional y la siniestralidad.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, prestacional: P } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const puede = () => datos.escribe('liquidaciones');
  const editableLiq = (q) => puede() && !['Aprobada', 'Pagada', 'En firma'].includes(q.estado);
  const tonoEstado = (e) => (e === 'Aprobada' || e === 'Pagada' ? 'cyan' : e === 'En revisión' ? 'grad' : e === 'Observada' ? 'magenta' : 'outline');
  const pctTxt = (n) => `${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`;
  const abiertaLiq = (q) => !['Aprobada', 'Pagada'].includes(q.estado);
  /** Cobertura de cada línea a la fecha de la práctica (alta y baja en el padrón, no el token de hoy). */
  const coberturas = (q) => P.coberturaLineas(datos.db, q, P.personasCobertura(datos.db));
  /** Líneas de afiliados sin cobertura a la fecha que todavía no se debitaron completas. */
  const sinCoberturaPendientes = (q, cobs, v) => (q.lineas || []).map((l, i) => i).filter((i) => cobs[i] && cobs[i].debitar && !(v.lineas[i] && v.lineas[i].debito >= v.lineas[i].importe - 0.005));
  const TONO_COB = { verde: 'cyan', rojo: 'magenta', gris: 'outline' };
  const chipCobertura = (c) => (c ? `${ui.badge(c.texto, TONO_COB[c.tono] || 'outline', c.tono !== 'gris')}${c.detalle || c.quien ? `<span class="sub-line">${esc([c.quien, c.detalle].filter(Boolean).join(' · '))}</span>` : ''}` : '<span class="muted">—</span>');

  SALUD.forms.liquidacion = function (preset = {}) {
    if (!puede()) return ui.toast('Tu usuario no puede cargar liquidaciones.', 'warn');
    const prev = calc.fechas.sumarMeses(h.hoy().slice(0, 7), -1);
    ui.modal({
      title: 'Nueva liquidación', sub: 'Cargá los datos de la factura del prestador. Después subís el detalle de prestaciones y el sistema la valoriza con el convenio.',
      body: ui.form([
        { name: 'prestadorId', label: 'Prestador', type: 'select', options: SALUD.prestUI.opcionesPrestadores(), required: true },
        { name: 'periodo', label: 'Período facturado', type: 'month', required: true },
        { name: 'tipo', label: 'Tipo', type: 'select', options: ['Ambulatorio', 'Internación'] },
        { name: 'facturaTipo', label: 'Comprobante', type: 'select', options: ['Factura A', 'Factura B', 'Factura C', 'Recibo'] },
        { name: 'puntoVenta', label: 'Punto de venta' }, { name: 'numero', label: 'Número' },
        { name: 'fecha', label: 'Fecha de la factura', type: 'date' }, { name: 'importe', label: 'Importe total facturado ($)', type: 'number', step: '0.01', min: 0 }
      ], Object.assign({ periodo: prev, tipo: 'Ambulatorio', facturaTipo: 'Factura B', fecha: h.hoy() }, preset)),
      onSubmit(val) {
        const dup = datos.all('liquidaciones').find((q) => q.prestadorId === val.prestadorId && q.factura && val.numero && q.factura.numero === val.numero && q.factura.puntoVenta === val.puntoVenta);
        if (dup) { ui.toast('Esa factura ya está cargada.', 'warn'); return false; }
        const contrato = datos.where('contratosPrest', (c) => c.prestadorId === val.prestadorId && c.estado !== 'Rescindido')[0];
        const presentacionTarde = contrato && contrato.plazoPresentacionDias && val.fecha > calc.fechas.sumarDias(`${calc.fechas.sumarMeses(val.periodo, 1)}-01`, contrato.plazoPresentacionDias - 1);
        const q = datos.insert('liquidaciones', { prestadorId: val.prestadorId, periodo: val.periodo, tipo: val.tipo, estado: 'Borrador', factura: { tipo: val.facturaTipo, puntoVenta: val.puntoVenta, numero: val.numero, fecha: val.fecha, importe: Number(val.importe) || 0 }, lineas: [], documentoId: null, observaciones: presentacionTarde ? `Presentada fuera del plazo de ${contrato.plazoPresentacionDias} días del contrato.` : '' }, 'liq');
        root.location.hash = `#liquidaciones-${q.id}`;
        return undefined;
      }
    });
    return undefined;
  };

  function tabla(lista, { conPrestador = true } = {}) {
    return ui.table({
      cols: [
        conPrestador ? { label: 'Prestador', primary: true, cell: (q) => { const p = datos.get('prestadores', q.prestadorId); return `<a class="link" href="#liquidaciones-${q.id}">${esc(P.nombre(p))}</a><span class="sub-line">${esc(q.tipo)} · ${esc((q.factura && `${q.factura.tipo} ${q.factura.puntoVenta || ''}-${q.factura.numero || ''}`) || '')}</span>`; } } : { label: 'Factura', primary: true, cell: (q) => `<a class="link" href="#liquidaciones-${q.id}">${esc((q.factura && `${q.factura.tipo} ${q.factura.puntoVenta || ''}-${q.factura.numero || ''}`) || 'Sin número')}</a><span class="sub-line">${esc(q.tipo)}</span>` },
        { label: 'Período', cell: (q) => h.mes(q.periodo) },
        { label: 'Facturado', cls: 'num', cell: (q) => h.plata0(tot(q).facturado) },
        { label: 'Débitos', cls: 'num', cell: (q) => { const t = tot(q); return t.debitos ? `${h.plata0(t.debitos)}<span class="sub-line">${pctTxt(t.pctDebito)}</span>` : '<span class="muted">—</span>'; } },
        { label: 'A liquidar', cls: 'num', cell: (q) => `<strong>${h.plata0(tot(q).aLiquidar)}</strong>` },
        { label: 'Estado', cell: (q) => { if (!abiertaLiq(q)) return ui.badge(q.estado, tonoEstado(q.estado), true); const n = sinCoberturaPendientes(q, coberturas(q), P.valorizar(datos.db, q)).length; return `${ui.badge(q.estado, tonoEstado(q.estado), true)}${n ? `<span class="sub-line neg">${n} ${n === 1 ? 'práctica' : 'prácticas'} sin cobertura a la fecha</span>` : ''}`; } },
        { label: '', cls: 'right', mlabel: '', cell: (q) => `<a class="btn btn-xs" href="#liquidaciones-${q.id}">Abrir ${icon('chevron-right', 'i-sm')}</a>` }
      ].filter(Boolean),
      rows: lista, empty: 'Sin liquidaciones.', emptyIcon: 'receipt'
    });
  }
  /** Totales: congelados si está aprobada; si no, se recalculan con el convenio vigente. */
  const tot = (q) => (q.valorizacion && (q.estado === 'Aprobada' || q.estado === 'Pagada') ? q.valorizacion.totales : P.valorizar(datos.db, q).totales);

  /* ---------- Carga del detalle ---------- */
  async function subirDetalle(q, files) {
    SALUD.prestUI.marcarLeyendo('factura');
    const r = await SALUD.prestUI.leerDocumento('factura', q.prestadorId, files[0], 'Detalle de facturación').catch((e) => ({ error: e.message }));
    SALUD.prestUI.leyendo = null;
    if (r.datos && r.datos.es_factura !== false && (r.datos.lineas || []).length) {
      const d = r.datos;
      const lineas = (q.lineas || []).length && !(await ui.confirm({ title: 'Reemplazar el detalle', message: `La liquidación ya tiene ${q.lineas.length} líneas. ¿Las reemplazo por las ${d.lineas.length} leídas? (Si no, se agregan.)`, confirmLabel: 'Reemplazar' })) ? q.lineas.concat(d.lineas) : d.lineas;
      const factura = Object.assign({}, q.factura, ...[['tipo', d.tipo_comprobante], ['puntoVenta', d.punto_venta], ['numero', d.numero], ['fecha', d.fecha], ['importe', d.importe_total]].filter(([k, val]) => val && !(q.factura || {})[k]).map(([k, val]) => ({ [k]: val })));
      datos.update('liquidaciones', q.id, { lineas, documentoId: r.doc.id, factura, estado: 'En revisión' });
      const v = P.valorizar(datos.db, datos.get('liquidaciones', q.id));
      ui.toast(`Detalle leído: ${d.lineas.length} prestaciones. Valorizado con el convenio: débitos ${h.$$(v.totales.debitos)} (${pctTxt(v.totales.pctDebito)}).`);
    } else ui.toast(r.error || 'No se encontraron prestaciones en el archivo.', 'warn');
    SALUD.app.render();
  }
  function pegarDesdeExcel(q) {
    ui.modal({
      title: 'Pegar el detalle desde Excel', size: 'wide',
      sub: 'Copiá las columnas de la planilla (con los encabezados) y pegalas acá: fecha, afiliado, código, descripción, cantidad, importe y autorización.',
      body: ui.form([{ name: 'texto', label: 'Detalle', type: 'textarea', span: 2, required: true, attrs: 'rows="12" style="font-family:var(--font-mono);font-size:12.5px"' }]),
      onSubmit(val) {
        const filas = P.leerCsv(val.texto);
        const m = P.detectarColumnas(filas, ['codigo', 'descripcion', 'valor', 'fecha', 'afiliado', 'cantidad', 'autorizacion']);
        if (!m) { ui.toast('No reconocí las columnas: incluí la fila de encabezados (Código, Importe…).', 'warn'); return false; }
        const lineas = P.lineasDesdeFilas(filas, m);
        datos.update('liquidaciones', q.id, { lineas: (q.lineas || []).concat(lineas), estado: 'En revisión' });
        ui.toast(`${lineas.length} prestaciones agregadas.`);
        return undefined;
      }
    });
  }
  function editarLinea(q, idx) {
    const l = idx != null ? q.lineas[idx] : null;
    ui.modal({
      title: l ? 'Editar prestación' : 'Agregar prestación', size: 'wide',
      body: ui.form([
        { name: 'fecha', label: 'Fecha', type: 'date', required: true }, { name: 'afiliado', label: 'Afiliado', required: q.tipo === 'Internación' },
        { name: 'codigo', label: 'Código', required: true }, { name: 'descripcion', label: 'Descripción' },
        { name: 'cantidad', label: 'Cantidad', type: 'number', min: 0, step: 'any' }, { name: 'importe', label: 'Importe facturado ($)', type: 'number', step: '0.01', min: 0, required: true },
        { name: 'autorizacion', label: 'N.º de autorización' }
      ], Object.assign({ fecha: `${q.periodo}-01`, cantidad: 1 }, l || {})),
      footLeft: l ? `<button type="button" class="btn btn-sm btn-ghost" data-maction="quitar">${icon('trash', 'i-sm')} Quitar</button>` : '',
      onAction: { quitar: () => { const lineas = q.lineas.slice(); lineas.splice(idx, 1); datos.update('liquidaciones', q.id, { lineas }); ui.close(); } },
      onSubmit(val) {
        const lineas = (q.lineas || []).slice();
        const rec = Object.assign({}, l || {}, val);
        if (l) lineas[idx] = rec; else lineas.push(rec);
        datos.update('liquidaciones', q.id, { lineas });
        return undefined;
      }
    });
  }

  /* ---------- Informe de débitos (para enviar al prestador) ---------- */
  function informeDebitos(q, v, p) {
    const e = datos.config().empresa || {};
    const filas = v.lineas.filter((l) => l.debito > 0);
    return `<article class="doc-legal"><header class="doc-cab"><strong>${esc(e.razonSocial || e.nombre || '')}</strong><span>Liquidación de prestaciones · informe de débitos</span></header>
      <p class="doc-fecha">${esc(SALUD.rrhh.fechaLarga(h.hoy()))}</p>
      <p class="doc-dest">${esc(p.razonSocial || P.nombre(p))}${p.cuit ? `<br>CUIT ${esc(util.fmtCuit(p.cuit))}` : ''}</p>
      <h1 class="doc-titulo">INFORME DE DÉBITOS</h1>
      <p>Factura ${esc((q.factura && `${q.factura.tipo} ${q.factura.puntoVenta || ''}-${q.factura.numero || ''}`) || '')} · período ${esc(h.mes(q.periodo))} · ${esc(String(q.tipo).toLowerCase())}. Facturado: ${h.$$(v.totales.facturado)}. Débitos: ${h.$$(v.totales.debitos)} (${pctTxt(v.totales.pctDebito)}). Importe a liquidar: <strong>${h.$$(v.totales.aLiquidar)}</strong>.</p>
      <table class="doc-tabla"><thead><tr><th>Fecha</th><th>Afiliado</th><th>Código</th><th>Facturado</th><th>Convenio</th><th>Débito</th><th>Motivo</th></tr></thead><tbody>
        ${filas.map((l) => `<tr><td>${h.fecha(l.fecha)}</td><td>${esc(l.afiliado || '')}</td><td>${esc(l.codigo)}</td><td style="text-align:right">${h.$$(l.importe)}</td><td style="text-align:right">${l.importeConvenio == null ? '—' : h.$$(l.importeConvenio)}</td><td style="text-align:right">${h.$$(l.debito)}</td><td>${esc(l.motivo)}</td></tr>`).join('')}
        ${v.ajustes.map((a) => `<tr><td>${h.fecha(a.fecha)}</td><td>${esc(a.afiliado)}</td><td>${esc(a.codigo)}</td><td></td><td></td><td style="text-align:right">${h.$$(a.importe)}</td><td>Auditoría ${a.tipo === 'Terreno' ? 'de terreno' : 'compartida'}: ${esc(a.concepto || a.motivo)}</td></tr>`).join('')}
      </tbody></table>
      <p class="small">Los valores de convenio corresponden a la lista aprobada vigente a la fecha de cada prestación. Podrá presentar su descargo dentro del plazo previsto en el contrato.</p></article>`;
  }

  /* ---------- Detalle ---------- */
  function detalle(q, st) {
    const p = datos.get('prestadores', q.prestadorId);
    const aprobada = q.estado === 'Aprobada' || q.estado === 'Pagada';
    const v = P.valorizar(datos.db, q);
    const t = aprobada && q.valorizacion ? q.valorizacion.totales : v.totales;
    const editar = editableLiq(q);
    const a = v.alertas;
    const gasto = q.gastoId && datos.get('gastos', q.gastoId);
    const filas = v.lineas.filter((l) => !st.soloDebitos || l.debito > 0);
    const cobs = coberturas(q);
    const aDebitar = aprobada ? [] : sinCoberturaPendientes(q, cobs, v);
    const noIdent = aprobada ? 0 : cobs.filter((c) => c.tono === 'gris').length;
    const conBaja = cobs.filter((c) => c.debitar).length;
    return `
      <a class="btn btn-sm btn-ghost mb" href="#liquidaciones">${icon('chevron-left', 'i-sm')} Volver a liquidaciones</a>
      ${h.pagina({ titulo: `${P.nombre(p)} · ${h.mes(q.periodo)}`, sub: `${esc(q.tipo)} · ${esc((q.factura && `${q.factura.tipo} ${q.factura.puntoVenta || ''}-${q.factura.numero || ''}`) || 'Sin número')}${q.factura && q.factura.fecha ? ` del ${h.fecha(q.factura.fecha)}` : ''} · ${ui.badge(q.estado, tonoEstado(q.estado), true)}`, acciones: `${v.lineas.some((l) => l.debito > 0) || v.ajustes.length ? `<button class="btn btn-sm" data-action="informe-debitos">${icon('printer', 'i-sm')} Informe de débitos</button>` : ''}<button class="btn btn-sm" data-action="exportar-liq">${icon('download', 'i-sm')} CSV</button>${editar ? `<button class="btn btn-sm btn-primary" data-action="enviar-firma">${icon('send', 'i-sm')} Enviar a firma del Director médico</button>` : ''}` })}
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Facturado', value: h.$(t.facturado), hint: q.factura && q.factura.importe ? `Factura: ${h.$(q.factura.importe)}` : `${v.lineas.length} prestaciones`, ic: 'receipt' })}
        ${ui.kpi({ label: 'Según convenio', value: h.$(t.convenio), hint: 'Valores aprobados vigentes a cada fecha', ic: 'list' })}
        ${ui.kpi({ label: 'Débitos', value: h.$(t.debitos), hint: `${pctTxt(t.pctDebito)} · ${h.$(t.debitosAuditoria)} de Auditoría médica`, ic: 'scale', tone: t.debitos ? 'magenta' : '' })}
        ${ui.kpi({ label: 'A liquidar', value: `<strong>${h.$(t.aLiquidar)}</strong>`, hint: gasto ? `<a class="link" href="#gastos">En Facturas de gastos · vence ${h.fecha(gasto.vencimiento)}</a>` : 'Pasa a pagos con la firma del Director médico', ic: 'wallet' })}
      </div>
      ${SALUD.firmaUI ? SALUD.firmaUI.recuadro('liquidacion', q.id, { puedeEnviar: puede() && !aprobada }) : ''}
      ${q.observaciones ? `<div class="note mb">${icon('info', 'i-sm')}<div>${esc(q.observaciones)}</div></div>` : ''}
      ${v.lineas.length ? `<div class="liq-cobertura${aDebitar.length ? ' is-alerta' : ''}">
        ${icon(aDebitar.length ? 'alert' : 'calendar', 'i-sm')}
        <div><strong>Cobertura a la fecha de la práctica</strong>
          <p>${aDebitar.length ? `${aDebitar.length} ${aDebitar.length === 1 ? 'práctica es' : 'prácticas son'} de afiliados que no tenían cobertura ese día (baja previa o sin alta): se debitan.` : conBaja ? `Las ${conBaja} prácticas sin cobertura a la fecha ya están debitadas.` : 'Todas las prácticas identificadas eran de afiliados activos el día en que se hicieron.'}${noIdent ? ` ${noIdent} ${noIdent === 1 ? 'línea no se pudo identificar' : 'líneas no se pudieron identificar'} en el padrón: revisalas.` : ''} Se mira el alta y la baja del padrón en esa fecha, no el token de hoy.</p></div>
        ${aDebitar.length && editar ? `<button type="button" class="btn btn-sm btn-primary" data-action="debitar-sin-cobertura">${icon('scale', 'i-sm')} Debitar las prácticas sin cobertura</button>` : ''}
      </div>` : ''}
      ${!aprobada && (a.sinAuditoria.length || a.sinConvenio || a.sinAutorizacion || a.duplicadas || a.diferenciaFactura) ? `<div class="alertas-liq">
        ${a.sinAuditoria.length ? `<div class="vac-bloqueo">${icon('alert', 'i-sm')}<div><strong>Internaciones sin auditoría compartida:</strong> ${a.sinAuditoria.map(esc).join(', ')}. No se puede aprobar hasta cargarlas. ${puede() ? `<button class="btn btn-xs" data-action="aud-faltante" data-afiliado="${esc(a.sinAuditoria[0])}">Cargar auditoría</button>` : ''}</div></div>` : ''}
        ${a.sinConvenio ? `<div class="vac-avisos"><li>${icon('info', 'i-sm')} ${a.sinConvenio} prestaciones sin valor de convenio: se debitan completas salvo que las ajustes.</li></div>` : ''}
        ${a.sinAutorizacion ? `<div class="vac-avisos"><li>${icon('info', 'i-sm')} ${a.sinAutorizacion} prestaciones requieren autorización previa y no la informan.</li></div>` : ''}
        ${a.duplicadas ? `<div class="vac-avisos"><li>${icon('info', 'i-sm')} ${a.duplicadas} prestaciones duplicadas (mismo afiliado, código y fecha).</li></div>` : ''}
        ${a.diferenciaFactura ? `<div class="vac-avisos"><li>${icon('info', 'i-sm')} El detalle suma ${h.$$(t.facturado)} y la factura dice ${h.$$(q.factura.importe)} (diferencia ${h.$$(a.diferenciaFactura)}).</li></div>` : ''}
      </div>` : ''}
      ${editar ? `<div class="grid grid-2 mb">${SALUD.prestUI.zonaIA({ id: 'factura', titulo: 'Subí el detalle de la factura', ayuda: 'PDF, foto, Excel o CSV. La IA arma las líneas y el sistema las valoriza con el convenio vigente a cada fecha.', accept: '.xlsx,.xls,.csv,.txt,application/pdf,image/*', leyendo: SALUD.prestUI.leyendo === 'factura' })}
        <div class="valores-acciones"><button class="btn btn-sm" data-action="pegar-excel">${icon('copy', 'i-sm')} Pegar desde Excel</button><button class="btn btn-sm" data-action="linea-nueva">${icon('plus', 'i-sm')} Agregar prestación</button>${q.documentoId && datos.get('documentos', q.documentoId) ? `<button class="btn btn-sm" data-doc="ver" data-doc-id="${q.documentoId}">${icon('paperclip', 'i-sm')} Detalle original</button>` : ''}</div></div>` : ''}
      <div class="toolbar"><h3 class="ficha-title">${icon('list', 'i-sm')} Prestaciones (${v.lineas.length})</h3><span class="grow"></span><label class="check"><input type="checkbox" data-change="solo-debitos"${st.soloDebitos ? ' checked' : ''}><span>Solo con débito</span></label></div>
      ${ui.table({
        cols: [
          { label: 'Fecha', primary: true, cell: (l) => `${h.fecha(l.fecha)}<span class="sub-line">${esc(l.afiliado || '')}</span>` },
          { label: 'Práctica', cell: (l) => `<span class="mono">${esc(l.codigo)}</span>${l.descripcion ? `<span class="sub-line">${esc(l.descripcion)}</span>` : ''}${l.autorizacion ? `<span class="sub-line">Aut. ${esc(l.autorizacion)}</span>` : ''}` },
          { label: 'Cobertura a la fecha', cell: (l) => chipCobertura(cobs[l.indice]) },
          { label: 'Cant.', cls: 'num', cell: (l) => l.cantidad },
          { label: 'Facturado', cls: 'num', cell: (l) => h.$$(l.importe) },
          { label: 'Convenio', cls: 'num', cell: (l) => (l.importeConvenio == null ? '<span class="muted">Sin valor</span>' : `${h.$$(l.importeConvenio)}<span class="sub-line">${h.$$(l.valorUnitario)} c/u · ${esc(l.listaNombre || '')}</span>`) },
          { label: 'Débito', cls: 'num', cell: (l) => (editar ? `<input class="input num input-debito" type="number" min="0" step="0.01" value="${(l.debito || 0).toFixed(2)}" data-change="debito" data-i="${l.indice}" aria-label="Débito">` : l.debito ? `<strong class="neg">${h.$$(l.debito)}</strong>` : '—') },
          { label: 'Motivo', cell: (l) => (l.debito > 0 ? (editar ? `<select class="select sm" data-change="motivo" data-i="${l.indice}" aria-label="Motivo">${P.MOTIVOS_DEBITO.map((m) => `<option${l.motivo === m ? ' selected' : ''}>${m}</option>`).join('')}</select>` : esc(l.motivo)) : '<span class="muted small">—</span>') },
          { label: '', cls: 'right', mlabel: '', cell: (l) => (editar ? ui.iconBtn('linea-editar', 'edit', 'Editar', `data-i="${l.indice}"`) : '') }
        ],
        rows: filas.slice(0, st.verTodo ? 20000 : 400),
        empty: editar ? 'Subí el detalle de la factura, pegalo desde Excel o agregá las prestaciones.' : 'Sin prestaciones.', emptyIcon: 'receipt'
      })}
      ${filas.length > 400 && !st.verTodo ? `<button class="btn btn-sm mt" data-action="ver-todo">Ver las ${filas.length} prestaciones</button>` : ''}
      ${v.ajustes.length ? `<h3 class="ficha-title mt">${icon('stethoscope', 'i-sm')} Débitos y no conformes resueltos por Auditoría médica</h3><p class="muted small">Los resuelve Auditoría médica: acá se leen para el pase a pago (no se editan).</p>${ui.table({
        cols: [
          { label: 'Auditoría', primary: true, cell: (x) => `<a class="link" href="#auditorias">${x.tipo === 'Terreno' ? 'De terreno' : 'Compartida'} · ${h.fecha(x.fecha)}</a><span class="sub-line">${esc(x.afiliado)}</span>` },
          { label: 'Concepto', cell: (x) => `${esc(x.concepto || '')}${x.codigo ? `<span class="sub-line mono">${esc(x.codigo)}</span>` : ''}` },
          { label: 'Motivo', cell: (x) => esc(x.motivo) },
          { label: 'Débito', cls: 'num', cell: (x) => `<strong class="neg">${h.$$(x.importe)}</strong>` }
        ], rows: v.ajustes
      })}` : ''}
      ${aprobada ? `<p class="muted small mt">${icon('check', 'i-sm')} Aprobada por ${esc(q.aprobadaPor || '')} el ${util.fmtDateTime(q.aprobadaEn)}. Los importes quedan congelados aunque después cambien los valores del convenio.${q.valorizacion && q.valorizacion.forzada ? ' Se aprobó sin todas las auditorías compartidas (autorizado por Dirección).' : ''}</p>` : ''}`;
  }

  SALUD.liquidacionesUI = { tabla };

  SALUD.vistas.liquidaciones = {
    titulo: 'Liquidación de facturas',
    modulo: 'prestacional',
    accesible: () => datos.veArea('liquidacion'),
    sinAcceso: 'Las facturas de prestadores las controla Liquidación de facturas (y las consulta Dirección médica).',
    render(ctx) {
      const st = ctx.state;
      const q = ctx.sub ? datos.get('liquidaciones', ctx.sub) : null;
      if (ctx.sub && !q) return `${h.pagina({ titulo: 'Liquidación no encontrada' })}<a class="btn btn-sm" href="#liquidaciones">Volver</a>`;
      if (q) { if (st.actual !== q.id) { st.actual = q.id; st.soloDebitos = false; st.verTodo = false; } return detalle(q, st); }
      const todas = datos.all('liquidaciones');
      const lista = todas.filter((x) => (!st.prestador || x.prestadorId === st.prestador) && (!st.periodo || x.periodo === st.periodo) && (!st.estado || x.estado === st.estado) && (!st.tipo || x.tipo === st.tipo)).sort((a, b) => String(b.periodo).localeCompare(String(a.periodo)) || P.nombre(datos.get('prestadores', a.prestadorId)).localeCompare(P.nombre(datos.get('prestadores', b.prestadorId)), 'es'));
      const periodos = Array.from(new Set(todas.map((x) => x.periodo))).sort().reverse();
      const ult = periodos[0];
      const delUlt = todas.filter((x) => x.periodo === ult);
      const sum = (arr, k) => arr.reduce((s, x) => s + (tot(x)[k] || 0), 0);
      const fact = sum(delUlt, 'facturado');
      const deb = sum(delUlt, 'debitos');
      return `${h.pagina({ titulo: 'Liquidación de facturas', sub: 'Facturas de prestadores, ambulatorio e internación: cruce automático con el valor convenido vigente a la fecha de cada prestación, cobertura del afiliado en esa fecha (alta y baja del padrón, no el token de hoy) y los débitos que resolvió Auditoría médica. Con la firma del Director médico pasan a Facturas de gastos para pagarlas.', acciones: h.btn('liquidaciones', 'liq-nueva', 'Nueva liquidación', 'plus') })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: `Facturado ${ult ? h.mes(ult) : ''}`, value: h.M(fact), hint: `${delUlt.length} facturas`, ic: 'receipt' })}
          ${ui.kpi({ label: 'Débitos', value: h.M(deb), hint: fact ? `${pctTxt((deb / fact) * 100)} de lo facturado` : '', ic: 'scale', tone: deb ? 'magenta' : '' })}
          ${ui.kpi({ label: 'A liquidar', value: h.M(fact - deb), ic: 'wallet' })}
          ${ui.kpi({ label: 'Sin aprobar', value: h.num(todas.filter((x) => ['Borrador', 'En revisión', 'Observada'].includes(x.estado)).length), hint: `${todas.filter((x) => x.estado === 'En firma').length} en la bandeja del Director médico`, ic: 'clock' })}
        </div>
        <div class="toolbar">
          <select class="select sm" data-change="prestador" aria-label="Prestador"><option value="">Todos los prestadores</option>${SALUD.prestUI.opcionesPrestadores().map((o) => `<option value="${o.value}"${st.prestador === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
          <select class="select sm" data-change="periodo" aria-label="Período"><option value="">Todos los períodos</option>${periodos.map((p) => `<option value="${p}"${st.periodo === p ? ' selected' : ''}>${esc(h.mes(p))}</option>`).join('')}</select>
          <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Ambulatorio e internación</option><option${st.tipo === 'Ambulatorio' ? ' selected' : ''}>Ambulatorio</option><option${st.tipo === 'Internación' ? ' selected' : ''}>Internación</option></select>
          <select class="select sm" data-change="estado" aria-label="Estado"><option value="">Todos los estados</option>${['Borrador', 'En revisión', 'En firma', 'Observada', 'Aprobada', 'Pagada'].map((e) => `<option${st.estado === e ? ' selected' : ''}>${e}</option>`).join('')}</select>
        </div>
        ${tabla(lista)}`;
    },
    montar(ctx) {
      if (!ctx.sub) return;
      SALUD.prestUI.conectarZonas({ factura: (files) => subirDetalle(datos.get('liquidaciones', ctx.sub), files) });
    },
    acciones: {
      'liq-nueva': () => SALUD.forms.liquidacion(),
      'debitar-sin-cobertura': async (el, e, ctx) => {
        const q = datos.get('liquidaciones', ctx.sub);
        if (!q || !editableLiq(q)) return;
        const v = P.valorizar(datos.db, q);
        const idx = sinCoberturaPendientes(q, coberturas(q), v);
        if (!idx.length) return ui.toast('No quedan prácticas sin cobertura por debitar.');
        if (!(await ui.confirm({ title: 'Debitar las prácticas sin cobertura', message: `Se debitan completas ${idx.length} ${idx.length === 1 ? 'práctica' : 'prácticas'} de afiliados que no tenían cobertura el día en que se hicieron, con el motivo «${P.MOTIVO_SIN_COBERTURA}».`, confirmLabel: 'Debitar' }))) return;
        const lineas = q.lineas.slice();
        idx.forEach((i) => { lineas[i] = Object.assign({}, lineas[i], { debitoManual: v.lineas[i].importe, motivoManual: P.MOTIVO_SIN_COBERTURA }); });
        datos.update('liquidaciones', q.id, { lineas });
        ui.toast(`${idx.length} ${idx.length === 1 ? 'práctica debitada' : 'prácticas debitadas'}: no tenían cobertura a la fecha.`);
      },
      'pegar-excel': (el, e, ctx) => pegarDesdeExcel(datos.get('liquidaciones', ctx.sub)),
      'linea-nueva': (el, e, ctx) => editarLinea(datos.get('liquidaciones', ctx.sub), null),
      'linea-editar': (el, e, ctx) => editarLinea(datos.get('liquidaciones', ctx.sub), Number(el.dataset.i)),
      'ver-todo': (el, e, ctx) => { ctx.state.verTodo = true; ctx.render(); },
      'aud-faltante': (el, e, ctx) => { const q = datos.get('liquidaciones', ctx.sub); SALUD.forms.auditoria(null, { prestadorId: q.prestadorId, periodo: q.periodo, tipo: 'Compartida', ambito: 'Internación', afiliado: el.dataset.afiliado }); },
      'enviar-firma': async (el, e, ctx) => {
        const q = datos.get('liquidaciones', ctx.sub);
        const v = P.valorizar(datos.db, q);
        if (!v.lineas.length) return ui.toast('Cargá las prestaciones antes de enviarla a firmar.', 'warn');
        let forzar = false;
        if (v.alertas.sinAuditoria.length) {
          if (datos.rol !== 'admin') return ui.toast(`Faltan auditorías compartidas de: ${v.alertas.sinAuditoria.join(', ')}.`, 'warn');
          if (!(await ui.confirm({ title: 'Enviar sin auditorías compartidas', message: `Faltan las auditorías compartidas de ${v.alertas.sinAuditoria.join(', ')}. Como Dirección podés enviarla igual: el Director médico lo va a ver en el documento.`, confirmLabel: 'Enviar igual', danger: true }))) return undefined;
          forzar = true;
        }
        SALUD.firmaUI.dialogoEnviar('liquidacion', q.id, { forzar });
        return undefined;
      },
      'retirar-firma': async (el) => {
        if (!(await ui.confirm({ title: 'Retirar de la firma', message: 'La liquidación sale de la bandeja del Director médico y vuelve a «En revisión» para corregirla.', confirmLabel: 'Retirar' }))) return;
        try { await SALUD.firmaServicio.anular(el.dataset.firma); ui.toast('Retirada de la bandeja de firmas.'); } catch (err) { ui.toast(err.message, 'warn'); }
      },
      'informe-debitos': (el, e, ctx) => { const q = datos.get('liquidaciones', ctx.sub); SALUD.legales.imprimir(informeDebitos(q, P.valorizar(datos.db, q), datos.get('prestadores', q.prestadorId))); },
      'exportar-liq': (el, e, ctx) => {
        const q = datos.get('liquidaciones', ctx.sub);
        const v = P.valorizar(datos.db, q);
        h.csv(`liquidacion-${util.slug(P.nombre(datos.get('prestadores', q.prestadorId)))}-${q.periodo}.csv`, [['Fecha', 'Afiliado', 'Código', 'Descripción', 'Cantidad', 'Facturado', 'Valor convenio', 'Importe convenio', 'Débito', 'Motivo', 'A pagar', 'Autorización']].concat(v.lineas.map((l) => [h.fecha(l.fecha), l.afiliado || '', l.codigo, l.descripcion || '', l.cantidad, h.csvNum(l.importe), l.valorUnitario == null ? '' : h.csvNum(l.valorUnitario), l.importeConvenio == null ? '' : h.csvNum(l.importeConvenio), h.csvNum(l.debito), l.motivo || '', h.csvNum(l.aPagar), l.autorizacion || ''])));
      }
    },
    cambios: {
      prestador: (el, e, ctx) => { ctx.state.prestador = el.value; ctx.render(); },
      periodo: (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); },
      'solo-debitos': (el, e, ctx) => { ctx.state.soloDebitos = el.checked; ctx.render(); },
      debito: (el, e, ctx) => {
        const q = datos.get('liquidaciones', ctx.sub);
        const lineas = q.lineas.slice();
        const i = Number(el.dataset.i);
        const v = P.valorizar(datos.db, q).lineas[i];
        const n = Math.max(0, Number(el.value) || 0);
        lineas[i] = Object.assign({}, lineas[i], Math.abs(n - v.debitoSugerido) < 0.005 ? { debitoManual: null, motivoManual: null } : { debitoManual: n, motivoManual: n ? lineas[i].motivoManual || v.motivoSugerido || 'Ajuste manual' : 'Ajuste manual' });
        datos.update('liquidaciones', q.id, { lineas });
      },
      motivo: (el, e, ctx) => {
        const q = datos.get('liquidaciones', ctx.sub);
        const lineas = q.lineas.slice();
        const i = Number(el.dataset.i);
        const v = P.valorizar(datos.db, q).lineas[i];
        lineas[i] = Object.assign({}, lineas[i], { debitoManual: v.debito, motivoManual: el.value });
        datos.update('liquidaciones', q.id, { lineas });
      }
    }
  };
})(window);
