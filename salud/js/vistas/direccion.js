/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Dirección médica
   ---------------------------------------------------------------------------
   #direccion               tablero: firmas pendientes y estadísticas (costo
                            prestacional, siniestralidad, débitos, prestadores,
                            prácticas, autorizaciones, auditorías, farmacia)
   #direccion-firmas        bandeja de firmas, historial y «Mi firma»
   #direccion-<firmaId>     revisión completa del documento y firma con PIN
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf } = SALUD;
  const F = SALUD.firmas;
  const esc = h.esc;
  const svc = () => SALUD.firmaServicio;
  const FU = () => SALUD.firmaUI;
  const TIPO = { liquidacion: 'Liquidación de prestador', compra: 'Compra' };
  const esMedico = () => SALUD.modelo.firmaMedica(datos.rol);

  async function ejecutar(fn, ok) { try { const r = await fn(); if (ok) ui.toast(typeof ok === 'function' ? ok(r) : ok); return r; } catch (e) { ui.toast(e.message, 'warn'); return null; } }

  /* ---------- Tablero ---------- */
  function tablero(st) {
    const hoy = h.hoy();
    const r = F.resumen(datos.db, hoy);
    const e = F.estadisticas(datos.db, hoy);
    const ult = e.meses[e.meses.length - 2] || e.meses[e.meses.length - 1];
    const doce = e.meses;
    const fact12 = util.sum(doce, (m) => m.facturado);
    const deb12 = util.sum(doce, (m) => m.debitos);
    const pend = datos.all('firmas').filter((f) => f.estado === 'pendiente').sort((a, b) => String(a.enviadoEn).localeCompare(String(b.enviadoEn)));
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Pendientes de firma', value: h.num(r.pendientes), hint: r.pendientes ? `${h.$(r.montoPendiente)} esperando tu firma` : 'Bandeja al día', ic: 'lock', tone: r.pendientes ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Firmado este mes', value: h.$(r.montoFirmadoMes), hint: `${h.num(r.firmadasMes)} documentos`, ic: 'check-circle' })}
        ${ui.kpi({ label: `Siniestralidad ${h.mesCorto(ult.periodo)}`, value: h.pct(ult.siniestralidad), hint: 'Costo prestacional / cuotas', ic: 'heart', tone: ult.siniestralidad > ((datos.config().alertas || {}).siniestralidadMax || 85) ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Débitos (12 meses)', value: h.pct(fact12 ? (deb12 / fact12) * 100 : null), hint: `${h.$(deb12)} sobre ${h.$(fact12)} facturado`, ic: 'scale' })}
        ${ui.kpi({ label: 'Autorizaciones previas', value: h.pct(e.autorizaciones.pct), hint: `${e.autorizaciones.sinAutorizacion} prácticas sin autorización (3 meses)`, ic: 'file-check', tone: e.autorizaciones.sinAutorizacion ? 'magenta' : '' })}
      </div>
      ${h.tarjeta({ titulo: 'Para firmar', ic: 'lock', sub: pend.length ? 'Ordenados por antigüedad: lo más viejo primero.' : '', flush: true, acciones: `<a class="btn btn-sm btn-ghost" href="#direccion-firmas">Bandeja completa ${icon('chevron-right', 'i-sm')}</a>`, cuerpo: tablaBandeja(pend.slice(0, 6)) })}
      <div class="grid grid-2">
        ${h.tarjeta({ titulo: 'Costo prestacional y compras médicas', ic: 'chart', sub: 'Últimos 12 meses · liquidaciones aprobadas, farmacia e insumos', cuerpo: graf.columnas({ etiquetas: doce.map((m) => h.mesCorto(m.periodo)), series: [{ nombre: 'Liquidaciones', valores: doce.map((m) => m.liquidado), n: 1 }, { nombre: 'Farmacia', valores: doce.map((m) => m.farmacia), n: 2 }, { nombre: 'Insumos', valores: doce.map((m) => m.insumos), n: 3 }], apilado: true, formato: h.$ }) })}
        ${h.tarjeta({ titulo: 'Siniestralidad mensual', ic: 'heart', sub: 'Costo prestacional sobre cuotas cobradas', cuerpo: graf.lineas({ etiquetas: doce.map((m) => h.mesCorto(m.periodo)), series: [{ nombre: 'Siniestralidad', valores: doce.map((m) => m.siniestralidad || 0), n: 4 }], formato: (v) => `${util.num(v)} %`, umbral: { valor: (datos.config().alertas || {}).siniestralidadMax || 85, nombre: 'Máximo recomendado' } }) })}
        ${h.tarjeta({ titulo: 'Prestadores · 12 meses', ic: 'office', sub: 'Liquidado y porcentaje de débito', cuerpo: graf.barrasH({ items: e.prestadores.slice(0, 8).map((p) => ({ nombre: p.nombre, valor: p.liquidado, sub: `Débitos ${util.num(p.pctDebito)} %` })), formato: h.$, vacio: 'Sin liquidaciones aprobadas.' }) })}
        ${h.tarjeta({ titulo: 'Prácticas más facturadas · 3 meses', ic: 'stethoscope', cuerpo: graf.barrasH({ items: e.practicas.map((x) => ({ nombre: `${x.codigo} · ${x.descripcion}`, valor: x.importe, sub: `${util.num(x.cantidad)} prestaciones` })), formato: h.$, n: 3, vacio: 'Sin prestaciones liquidadas.' }) })}
        ${h.tarjeta({ titulo: 'Autorizaciones y auditorías', ic: 'file-check', cuerpo: `
          <dl class="kv"><dt>Prácticas que requieren autorización</dt><dd>${h.num(e.autorizaciones.requieren)}</dd><dt>Con autorización</dt><dd>${h.num(e.autorizaciones.autorizadas)} · ${h.pct(e.autorizaciones.pct)}</dd><dt>Sin autorización (debitadas)</dt><dd>${h.num(e.autorizaciones.sinAutorizacion)} · ${h.$(e.autorizaciones.debitoSinAutorizacion)}</dd><dt>Validaciones de identidad (30 días)</dt><dd>${h.num(e.validaciones.total)}${e.validaciones.rechazadas ? ` · ${e.validaciones.rechazadas} rechazadas` : ''}</dd></dl>
          <div class="mt">${graf.anillo({ items: e.auditorias.map((a, i) => ({ nombre: a.resultado, valor: a.cantidad, n: [1, 4, 2][i] })), centro: String(util.sum(e.auditorias, (a) => a.cantidad)), sub: 'auditorías', formato: (v) => `${v}` })}</div>` })}
        ${h.tarjeta({ titulo: 'Compras de farmacia e insumos · 12 meses', ic: 'package', cuerpo: graf.barrasH({ items: e.compras.slice(0, 8).map((c) => ({ nombre: c.nombre, valor: c.total, sub: `${c.comprobantes} comprobantes` })), formato: h.$, n: 2, vacio: 'Sin compras médicas.' }) })}
      </div>
      <p class="muted small mt">${icon('info', 'i-sm')} La autorización de prácticas se mide sobre las prestaciones liquidadas que la exigen según el convenio. Cuando la App del afiliado incorpore la gestión de autorizaciones, se suman acá.</p>`;
    void st;
  }

  /* ---------- Bandeja ---------- */
  function tablaBandeja(lista, conEstado = false) {
    return ui.table({
      cols: [
        { label: 'Documento', primary: true, cell: (f) => `<a class="link" href="#direccion-${esc(f.id)}">${esc(TIPO[f.tipo])}</a><span class="sub-line">${esc(f.resumen.detalle || '')}</span>` },
        { label: 'Prestador o proveedor', cell: (f) => esc(f.resumen.contraparte) },
        { label: 'Importe', cls: 'num', cell: (f) => h.$$(f.resumen.importe) },
        { label: 'Enviado', cell: (f) => `${FU().fechaHora(f.enviadoEn)}<span class="sub-line">${esc(f.enviadoPor.nombre)}</span>` },
        conEstado ? { label: 'Estado', cell: (f) => `${FU().badge(f.estado)}${f.firma ? `<span class="sub-line">${esc(f.firma.firmante.nombre)} · ${FU().fechaHora(f.firma.firmadoEn)}</span>` : f.observacion ? `<span class="sub-line">${esc(f.observacion.texto.slice(0, 60))}</span>` : ''}` } : null,
        { label: '', cls: 'acciones', cell: (f) => `<a class="btn btn-sm ${f.estado === 'pendiente' && esMedico() ? 'btn-primary' : 'btn-ghost'}" href="#direccion-${esc(f.id)}">${f.estado === 'pendiente' && esMedico() ? `${icon('lock', 'i-sm')} Revisar y firmar` : `${icon('eye', 'i-sm')} Ver`}</a>` }
      ].filter(Boolean),
      rows: lista,
      empty: 'No hay documentos esperando la firma.',
      emptyIcon: 'check-circle'
    });
  }
  function bandeja(st) {
    const todas = datos.all('firmas').filter((f) => !['reemplazada', 'anulada'].includes(f.estado));
    const pend = todas.filter((f) => f.estado === 'pendiente').sort((a, b) => String(a.enviadoEn).localeCompare(String(b.enviadoEn)));
    const hist = todas.filter((f) => f.estado !== 'pendiente').sort((a, b) => String((b.firma && b.firma.firmadoEn) || (b.observacion && b.observacion.en) || b.enviadoEn).localeCompare(String((a.firma && a.firma.firmadoEn) || (a.observacion && a.observacion.en) || a.enviadoEn)));
    const filtro = st.filtro || '';
    return `${miFirma(st)}
      ${h.tarjeta({ titulo: `Pendientes de firma (${pend.length})`, ic: 'lock', flush: true, cuerpo: tablaBandeja(pend) })}
      ${h.tarjeta({ titulo: 'Firmadas y observadas', ic: 'history', flush: true, acciones: `<select class="select sm" data-change="filtro" aria-label="Filtrar"><option value="">Todas</option><option value="liquidacion"${filtro === 'liquidacion' ? ' selected' : ''}>Liquidaciones</option><option value="compra"${filtro === 'compra' ? ' selected' : ''}>Compras</option></select>`, cuerpo: tablaBandeja(hist.filter((f) => !filtro || f.tipo === filtro).slice(0, 80), true) })}`;
  }
  function miFirma(st) {
    if (!esMedico()) return '';
    const k = st.clave;
    if (!k) return `<div class="note mb">${icon('lock', 'i-sm')}<div>Consultando tu firma…</div></div>`;
    if (!k.tiene) return `<div class="note mb is-magenta">${icon('lock', 'i-sm')}<div class="grow"><strong>Todavía no creaste tu firma.</strong> Elegí un PIN de firma (al menos 6 caracteres, distinto de tu contraseña) e indicá tu matrícula. Tu clave privada queda cifrada con ese PIN: nadie más puede firmar por vos.</div><button class="btn btn-sm btn-primary" data-action="crear-firma">${icon('plus', 'i-sm')} Crear mi firma</button></div>`;
    return `<div class="note mb">${icon('check-circle', 'i-sm')}<div class="grow">Tu firma: <strong>${esc(k.nombre)}</strong> · ${esc(k.matricula)} · huella <span class="mono">${esc(k.huella)}</span> · creada el ${h.fecha(String(k.creada).slice(0, 10))}</div><button class="btn btn-xs btn-ghost" data-action="crear-firma">Cambiar PIN</button></div>`;
  }

  /* ---------- Revisión del documento ---------- */
  function revision(f, st) {
    const d = f.documento;
    const ver = st.verif && st.verif.id === f.id ? st.verif.r : null;
    const firmable = f.estado === 'pendiente' && esMedico();
    const cuerpo = f.tipo === 'liquidacion' ? docLiquidacion(d) : docCompra(d);
    const hist = (f.historial || []).map((x) => `<li><span class="mono small">${FU().fechaHora(x.en)}</span> · ${esc({ enviado: 'Enviado a firma', firmado: 'Firmado', observado: 'Observado', retirado: 'Retirado' }[x.evento] || x.evento)} por ${esc(x.por)}${x.detalle ? ` · <span class="muted">${esc(x.detalle)}</span>` : ''}</li>`).join('');
    return `
      <a class="btn btn-sm btn-ghost mb" href="#direccion-firmas">${icon('chevron-left', 'i-sm')} Bandeja de firmas</a>
      ${h.pagina({ titulo: `${TIPO[f.tipo]} · ${f.resumen.contraparte}`, sub: `${esc(f.resumen.detalle)} · ${FU().badge(f.estado)}`, acciones: `${f.tipo === 'liquidacion' ? `<a class="btn btn-sm" href="#liquidaciones-${esc(f.refId)}">${icon('external', 'i-sm')} Abrir la liquidación</a>` : ''}<button class="btn btn-sm" data-action="constancia">${icon('printer', 'i-sm')} Constancia</button>${firmable ? `<button class="btn btn-sm" data-action="observar">${icon('reply', 'i-sm')} Observar</button><button class="btn btn-sm btn-primary" data-action="firmar">${icon('lock', 'i-sm')} Firmar</button>` : ''}` })}
      <div class="firma-cabecera">
        <div><span class="label">Importe</span><strong class="money">${h.$$(f.resumen.importe)}</strong></div>
        <div><span class="label">Enviado por</span><strong>${esc(f.enviadoPor.nombre)}</strong><span class="small muted">${FU().fechaHora(f.enviadoEn)}</span></div>
        <div class="firma-hash-caja"><span class="label">Hash SHA-256 del documento</span><code class="mono firma-hash">${esc(f.hash)}</code></div>
      </div>
      ${f.mensaje ? `<div class="note mb">${icon('message', 'i-sm')}<div><strong>Mensaje de ${esc(f.enviadoPor.nombre)}:</strong> ${esc(f.mensaje)}</div></div>` : ''}
      ${f.observacion ? `<div class="note mb is-magenta">${icon('reply', 'i-sm')}<div><strong>Observación de ${esc(f.observacion.nombre || f.observacion.por)}</strong> (${FU().fechaHora(f.observacion.en)}): ${esc(f.observacion.texto)}</div></div>` : ''}
      ${f.firma ? `<section class="firma-sello">
          <div class="firma-sello-ic">${icon('check')}</div>
          <div><strong>Firmado por ${esc(f.firma.firmante.nombre)}</strong>${f.firma.firmante.matricula ? ` · ${esc(f.firma.firmante.matricula)}` : ''}<br><span class="small">${FU().fechaHora(f.firma.firmadoEn)} · ${esc(f.firma.algoritmo)} · huella <span class="mono">${esc(f.firma.huella || '')}</span></span><br><code class="mono small firma-valor">${esc(String(f.firma.valor).slice(0, 64))}…</code></div>
          <button class="btn btn-sm" data-action="verificar">${icon('shield', 'i-sm')} Verificar firma</button>
        </section>` : ''}
      ${ver ? `<div class="note mb ${ver.firmaValida !== false && ver.coincideConLoActual ? '' : 'is-magenta'}">${icon(ver.firmaValida !== false && ver.coincideConLoActual ? 'check-circle' : 'alert', 'i-sm')}<div>
          ${ver.firmaValida == null ? '' : ver.firmaValida ? '<strong>Firma válida:</strong> la firma corresponde a este hash y a la clave del firmante.' : '<strong>Firma NO válida.</strong>'}
          ${ver.coincideConLoActual ? ' Los datos actuales coinciden con lo que se firmó.' : ` <strong>Los datos actuales NO coinciden</strong> con lo firmado (hash actual <span class="mono">${esc(String(ver.hashActual || '—').slice(0, 16))}…</span>): el pago queda bloqueado.`}</div></div>` : ''}
      ${cuerpo}
      ${h.tarjeta({ titulo: 'Historial', ic: 'history', cuerpo: `<ul class="firma-hist">${hist}</ul>` })}
      ${firmable ? `<div class="firma-pie"><span class="muted small">Al firmar declarás que revisaste el documento completo. ${f.tipo === 'liquidacion' ? 'La liquidación se aprueba y pasa a Facturas de gastos habilitada para pagar.' : 'La compra queda habilitada para pagar.'}</span><button class="btn" data-action="observar">${icon('reply', 'i-sm')} Observar y devolver</button><button class="btn btn-primary" data-action="firmar">${icon('lock', 'i-sm')} Firmar con mi PIN</button></div>` : ''}`;
  }
  function docLiquidacion(d) {
    const t = d.totales;
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Facturado', value: h.$(t.facturado), hint: `${esc(d.factura.tipo || 'Factura')} ${esc(d.factura.puntoVenta)}-${esc(d.factura.numero)}${d.factura.importe ? ` por ${h.$(d.factura.importe)}` : ''}`, ic: 'receipt' })}
        ${ui.kpi({ label: 'Según convenio', value: h.$(t.convenio), hint: 'Valores aprobados vigentes', ic: 'list' })}
        ${ui.kpi({ label: 'Débitos', value: h.$(t.debitos), hint: `${t.facturado ? util.num((t.debitos / t.facturado) * 100) : 0} % · ${h.$(t.debitosAuditoria)} de auditorías`, ic: 'scale', tone: t.debitos ? 'magenta' : '' })}
        ${ui.kpi({ label: 'A liquidar', value: `<strong>${h.$(t.aLiquidar)}</strong>`, hint: `${esc(d.ambito || '')} · ${esc(h.mes(d.periodo))}`, ic: 'wallet' })}
      </div>
      ${d.sinAuditoriaCompartida ? `<div class="note mb is-magenta">${icon('alert', 'i-sm')}<div>Se envió <strong>sin todas las auditorías compartidas</strong> de internación (autorizado por Dirección).</div></div>` : ''}
      ${h.tarjeta({ titulo: `Prestaciones (${d.prestaciones.length})`, ic: 'list', flush: true, cuerpo: ui.table({
        cols: [
          { label: '#', cell: (l) => l.n },
          { label: 'Fecha', primary: true, cell: (l) => `${h.fecha(l.fecha)}<span class="sub-line">${esc(l.afiliado)}</span>` },
          { label: 'Práctica', cell: (l) => `<span class="mono">${esc(l.codigo)}</span><span class="sub-line">${esc(l.descripcion)}${l.autorizacion ? ` · Aut. ${esc(l.autorizacion)}` : ''}</span>` },
          { label: 'Cant.', cls: 'num', cell: (l) => l.cantidad },
          { label: 'Facturado', cls: 'num', cell: (l) => h.$$(l.facturado) },
          { label: 'Convenio', cls: 'num', cell: (l) => (l.convenio == null ? '<span class="muted">Sin valor</span>' : `${h.$$(l.convenio)}<span class="sub-line">${h.$$(l.valorUnitario)} c/u</span>`) },
          { label: 'Débito', cls: 'num', cell: (l) => (l.debito ? `<strong class="neg">${h.$$(l.debito)}</strong><span class="sub-line">${esc(l.motivo)}</span>` : '—') }
        ],
        rows: d.prestaciones
      }) })}
      ${d.debitosAuditoria.length ? h.tarjeta({ titulo: 'Débitos de auditorías', ic: 'stethoscope', flush: true, cuerpo: ui.table({ cols: [{ label: 'Auditoría', primary: true, cell: (x) => `${x.tipo === 'Terreno' ? 'De terreno' : 'Compartida'} · ${h.fecha(x.fecha)}<span class="sub-line">${esc(x.afiliado)}</span>` }, { label: 'Concepto', cell: (x) => esc(x.concepto) }, { label: 'Motivo', cell: (x) => esc(x.motivo) }, { label: 'Débito', cls: 'num', cell: (x) => `<strong class="neg">${h.$$(x.importe)}</strong>` }], rows: d.debitosAuditoria }) }) : ''}`;
  }
  function docCompra(d) {
    const adj = d.adjuntos || [];
    const docs = datos.all('documentos').filter((x) => x.entidad === 'gasto' && x.entidadId === d.id);
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Comprobante', ic: 'receipt', cuerpo: `<dl class="kv"><dt>Proveedor</dt><dd>${esc(d.proveedor.nombre)}${d.proveedor.cuit ? ` · CUIT ${esc(d.proveedor.cuit)}` : ''}</dd><dt>Comprobante</dt><dd>${esc(d.comprobante.tipo)} ${esc(d.comprobante.puntoVenta)}-${esc(d.comprobante.numero)}</dd><dt>Fecha</dt><dd>${h.fecha(d.comprobante.fecha)}</dd><dt>Vencimiento</dt><dd>${h.fecha(d.comprobante.vencimiento)}</dd><dt>Categoría</dt><dd>${esc(d.categoria.nombre || d.categoria.id)}</dd><dt>Detalle</dt><dd>${esc(d.detalle)}</dd></dl>` })}
      ${h.tarjeta({ titulo: 'Importes', ic: 'coins', cuerpo: `<dl class="kv"><dt>Neto</dt><dd class="money">${h.$$(d.importes.neto)}</dd><dt>IVA</dt><dd class="money">${h.$$(d.importes.iva)}</dd><dt>Percepciones</dt><dd class="money">${h.$$(d.importes.percepciones)}</dd><dt>Total</dt><dd class="money"><strong>${h.$$(d.importes.total)}</strong></dd></dl>
        ${d.items.length ? ui.table({ cols: [{ label: 'Ítem', primary: true, cell: (x) => esc(x.descripcion) }, { label: 'Cant.', cls: 'num', cell: (x) => x.cantidad }, { label: 'Importe', cls: 'num', cell: (x) => h.$$(x.importe) }], rows: d.items }) : ''}` })}
    </div>
    ${h.tarjeta({ titulo: 'Archivos adjuntos', ic: 'paperclip', sub: 'La huella SHA-256 de cada archivo forma parte de lo que se firma.', cuerpo: adj.length ? `<ul class="firma-adjuntos">${adj.map((a) => { const doc = docs.find((x) => x.nombre === a.nombre); return `<li>${icon('file', 'i-sm')} <span class="grow">${esc(a.nombre)}<span class="sub-line mono">${a.sha256 ? `SHA-256 ${esc(a.sha256.slice(0, 24))}…` : 'sin huella (cargado en la demostración)'}</span></span>${doc ? `<button class="btn btn-xs" data-doc="ver" data-doc-id="${esc(doc.id)}">${icon('eye', 'i-sm')} Ver</button>` : ''}</li>`; }).join('')}</ul>` : '<p class="muted small">Sin archivos adjuntos. Podés observarla y pedir la factura o el remito.</p>' })}`;
  }
  function constancia(f) {
    const d = f.documento;
    return `<article class="doc-legal">
      <h1>Constancia de firma · Dirección médica</h1>
      <p><strong>${esc(TIPO[f.tipo])}</strong> · ${esc(f.resumen.contraparte)} · ${esc(f.resumen.detalle)}</p>
      <p>Importe: <strong>${util.money(f.resumen.importe)}</strong></p>
      <p>Enviado por ${esc(f.enviadoPor.nombre)} el ${FU().fechaHora(f.enviadoEn)}.</p>
      <p>Hash SHA-256 del documento:<br><code>${esc(f.hash)}</code></p>
      ${f.firma ? `<p>Firmado por <strong>${esc(f.firma.firmante.nombre)}</strong>${f.firma.firmante.matricula ? ` (${esc(f.firma.firmante.matricula)})` : ''} el ${FU().fechaHora(f.firma.firmadoEn)}.<br>Algoritmo: ${esc(f.firma.algoritmo)} · huella de la clave: ${esc(f.firma.huella || '')}<br>Texto firmado: <code>${esc(f.firma.texto)}</code><br>Firma: <code style="word-break:break-all">${esc(f.firma.valor)}</code></p>` : `<p>Estado: ${esc((F.ESTADOS[f.estado] || {}).etiqueta || f.estado)}</p>`}
      <p class="small">El documento firmado es el JSON canónico (claves ordenadas) de ${f.tipo === 'liquidacion' ? `la liquidación ${esc(d.periodo)} de ${esc(d.prestador.nombre)} con ${d.prestaciones.length} prestaciones` : `la compra ${esc(d.comprobante.tipo)} ${esc(d.comprobante.puntoVenta)}-${esc(d.comprobante.numero)}`}. Cualquier cambio posterior produce otro hash e invalida la firma.</p>
    </article>`;
  }

  /* ---------- Ventanas ---------- */
  function formCrearFirma(ctx) {
    const tiene = ctx.state.clave && ctx.state.clave.tiene;
    ui.modal({
      title: tiene ? 'Cambiar el PIN de firma' : 'Crear mi firma',
      sub: 'Se genera tu par de claves de firma. La privada queda cifrada con tu PIN: sin el PIN no se puede firmar, ni siquiera desde Dirección.',
      submitLabel: tiene ? 'Cambiar' : 'Crear firma',
      body: ui.form([
        tiene ? { name: 'pinActual', label: 'PIN actual', type: 'password', required: true, attrs: 'autocomplete="off" inputmode="numeric"' } : null,
        { name: 'pin', label: 'PIN de firma (mínimo 6)', type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="6" inputmode="numeric"' },
        { name: 'pin2', label: 'Repetí el PIN', type: 'password', required: true, attrs: 'autocomplete="new-password" inputmode="numeric"' },
        { name: 'matricula', label: 'Matrícula', required: true, placeholder: 'MN 123456 o MP 4567', value: (ctx.state.clave && ctx.state.clave.matricula) || '' }
      ].filter(Boolean)),
      onSubmit(v) {
        if (v.pin !== v.pin2) { ui.toast('Los PIN no coinciden.', 'warn'); return false; }
        ejecutar(() => svc().crearClave(v.pin, v.matricula, v.pinActual), 'Firma lista.').then((k) => { if (k) { ctx.state.clave = Object.assign({ firmaMedica: true }, k); ctx.render(); } });
        return undefined;
      }
    });
  }
  function formFirmar(f, ctx) {
    if (!ctx.state.clave || !ctx.state.clave.tiene) { ui.toast('Primero creá tu firma (PIN y matrícula).', 'warn'); formCrearFirma(ctx); return; }
    ui.modal({
      title: 'Firmar el documento',
      sub: `${TIPO[f.tipo]} · ${f.resumen.contraparte} · ${util.money(f.resumen.importe)}`,
      submitLabel: 'Firmar',
      body: `<p class="small">Se firma el hash <span class="mono firma-hash">${esc(f.hash)}</span>.${datos.modo === 'demo' ? ' <strong>Demostración:</strong> la firma es HMAC de prueba; con el servidor es Ed25519.' : ''}</p>${ui.form([
        { name: 'revise', label: 'Revisé el documento completo y lo apruebo', type: 'checkbox', span: 2 },
        { name: 'pin', label: 'PIN de firma', type: 'password', required: true, attrs: 'autocomplete="off" inputmode="numeric" autofocus' }
      ])}`,
      onSubmit(v) {
        if (!v.revise) { ui.toast('Marcá que revisaste el documento.', 'warn'); return false; }
        ejecutar(() => svc().firmar(f.id, v.pin), (r) => (f.tipo === 'liquidacion' ? 'Firmada: la liquidación pasó a Facturas de gastos habilitada para pagar.' : 'Firmada: la compra quedó habilitada para pagar.')).then((r) => { if (!r) formFirmar(f, ctx); });
        return undefined;
      }
    });
  }

  SALUD.vistas.direccion = {
    titulo: 'Dirección médica',
    modulo: 'direccionMedica',
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      if (sub && sub !== 'firmas') {
        const f = datos.all('firmas').find((x) => x.id === sub);
        if (!f) return `${h.pagina({ titulo: 'Documento no encontrado' })}<a class="btn btn-sm" href="#direccion-firmas">Volver a la bandeja</a>`;
        return revision(f, st);
      }
      const pend = datos.all('firmas').filter((f) => f.estado === 'pendiente').length;
      return `${h.pagina({ titulo: 'Dirección médica', sub: 'Estadísticas prestacionales, liquidaciones, autorizaciones y compras de farmacia. Todo lo que se paga a prestadores y en medicamentos e insumos pasa por tu firma.' })}
        ${h.avisoDemo()}
        ${ui.tabs([{ id: '', label: 'Tablero', href: '#direccion' }, { id: 'firmas', label: 'Bandeja de firmas', href: '#direccion-firmas', n: pend || null }], sub)}
        <div class="mt">${sub === 'firmas' ? bandeja(st) : tablero(st)}</div>`;
    },
    montar(ctx) {
      const st = ctx.state;
      if (esMedico() && !st.clavePedida) { st.clavePedida = true; svc().clave().then((k) => { st.clave = k; ctx.render(); }).catch(() => {}); }
    },
    acciones: {
      'crear-firma': (el, e, ctx) => formCrearFirma(ctx),
      firmar: (el, e, ctx) => formFirmar(datos.all('firmas').find((x) => x.id === ctx.sub), ctx),
      observar: (el, e, ctx) => ui.modal({
        title: 'Observar y devolver',
        sub: 'El documento vuelve al área que lo envió con tu observación. No se paga hasta que lo corrijan y lo firmes.',
        submitLabel: 'Devolver con observación',
        body: ui.form([{ name: 'texto', label: 'Qué hay que corregir', type: 'textarea', required: true, placeholder: 'Ej.: la práctica 18.01.07 no tiene autorización; falta el remito firmado.' }]),
        onSubmit: (v) => { ejecutar(() => svc().observar(ctx.sub, v.texto), 'Devuelto con tu observación.'); }
      }),
      verificar: async (el, e, ctx) => { const r = await ejecutar(() => svc().verificar(ctx.sub)); if (r) { ctx.state.verif = { id: ctx.sub, r }; ctx.render(); } },
      constancia: (el, e, ctx) => SALUD.legales.imprimir(constancia(datos.all('firmas').find((x) => x.id === ctx.sub)))
    },
    cambios: { filtro: (el, e, ctx) => { ctx.state.filtro = el.value; ctx.render(); } }
  };
})(window);
