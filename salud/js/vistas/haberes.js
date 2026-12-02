/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Recibos de haberes
   · Carga de recibos por persona y período (bruto, aportes, neto,
     contribuciones y costo), con cálculo automático según las tasas.
   · PDF del recibo adjunto a cada uno; subida masiva que reconoce a cada
     persona por DNI, CUIL, legajo o apellido en el nombre del archivo.
   · Control de firma de los recibos.
   · Contabilización: pasa el costo del mes a Facturas de gastos (haberes
     netos y cargas sociales F.931) para el resultado y el flujo de fondos.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, graf, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const esPrestador = (p) => /monotributo|honorarios/i.test(p.modalidad || '');
  const activoEn = (p, periodo) => p.ingreso <= calc.fechas.ultimoDia(periodo) && (!p.egreso || p.egreso >= `${periodo}-01`);

  /* ---------- Formulario de recibo ---------- */
  SALUD.forms.recibo = function (id, preset = {}) {
    const r = id ? datos.get('recibos', id) : null;
    const p0 = datos.get('personal', (r || preset).personalId);
    const tasas = datos.config().haberes || {};
    const v = Object.assign({ periodo: h.ultimoCerrado(), tipo: 'Mensual', bruto: p0 ? p0.basico : 0, noRemunerativo: p0 ? p0.noRemunerativo || 0 : 0, sindicato: true, firmado: false }, preset, r || {});
    if (!r) v.fechaPago = calc.fechas.diaDelPeriodo(calc.fechas.sumarMeses(v.periodo, 1), tasas.diaPago || 4);
    let archivo = null;
    ui.modal({
      title: r ? 'Editar recibo de haberes' : 'Cargar recibo de haberes',
      sub: p0 ? `${esc(p0.apellido)}, ${esc(p0.nombre)} · ${esc(p0.legajo)} · ${esc(p0.puesto || '')}` : 'Elegí la persona',
      size: 'wide',
      body: ui.form([
        { name: 'personalId', label: 'Persona', type: 'select', options: h.op.personal((x) => !esPrestador(x)), required: true, placeholder: 'Elegí…' },
        { name: 'periodo', label: 'Período liquidado', type: 'month', required: true },
        { name: 'tipo', label: 'Tipo de liquidación', type: 'select', options: modelo.LISTAS.tiposRecibo },
        { name: 'fechaPago', label: 'Fecha de pago', type: 'date' },
        { type: 'section', label: 'Importes del recibo' },
        { name: 'bruto', label: 'Total remunerativo ($)', type: 'number', step: '0.01', min: 0, required: true },
        { name: 'noRemunerativo', label: 'No remunerativo ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'sindicato', label: 'Aplica cuota sindical', type: 'switch' },
        { name: 'aportes', label: 'Deducciones / aportes ($)', type: 'number', step: '0.01', min: 0, hint: 'Se calcula solo; corregilo con el recibo real.' },
        { name: 'neto', label: 'Neto a cobrar ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'contribuciones', label: 'Contribuciones a cargo de la empresa ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'costoTotal', label: 'Costo total para la empresa ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'firmado', label: 'Recibo firmado por la persona', type: 'switch' },
        { name: 'detalle', label: 'Detalle (horas extra, comisiones, adicionales)', type: 'textarea', span: 2 },
        r ? { type: 'html', span: 2, html: '' } : { type: 'html', span: 2, html: `<label class="btn btn-sm upload-btn">${icon('upload', 'i-sm')} Adjuntar PDF del recibo<input type="file" hidden accept="application/pdf,image/*" id="recibo-archivo"></label> <span class="muted small" id="recibo-archivo-nombre">Opcional</span>` }
      ], v) + (r ? h.adjuntos({ entidad: 'recibo', id: r.id, titulo: 'Recibo en PDF', categorias: ['Recibo de haberes', 'Recibo firmado', 'Otro'], vacio: 'Sin PDF adjunto.' }) : ''),
      onMount(d) {
        const $ = (n) => d.querySelector(`[name=${n}]`);
        const calcular = () => {
          const x = calc.calcularHaberes({ bruto: Number($('bruto').value) || 0, noRemunerativo: Number($('noRemunerativo').value) || 0, sindicato: $('sindicato').checked }, tasas);
          $('aportes').value = x.aportes.total;
          $('neto').value = x.neto;
          $('contribuciones').value = x.contribuciones.total;
          $('costoTotal').value = x.costoTotal;
        };
        ['bruto', 'noRemunerativo'].forEach((n) => $(n).addEventListener('input', calcular));
        $('sindicato').addEventListener('change', calcular);
        $('aportes').addEventListener('input', () => { $('neto').value = util.round2((Number($('bruto').value) || 0) + (Number($('noRemunerativo').value) || 0) - (Number($('aportes').value) || 0)); });
        $('contribuciones').addEventListener('input', () => { $('costoTotal').value = util.round2((Number($('bruto').value) || 0) + (Number($('noRemunerativo').value) || 0) + (Number($('contribuciones').value) || 0)); });
        $('personalId').addEventListener('change', () => { const p = datos.get('personal', $('personalId').value); if (p && !r) { $('bruto').value = p.basico || 0; $('noRemunerativo').value = p.noRemunerativo || 0; calcular(); } });
        $('periodo').addEventListener('change', () => { if (!r && $('periodo').value) $('fechaPago').value = calc.fechas.diaDelPeriodo(calc.fechas.sumarMeses($('periodo').value, 1), tasas.diaPago || 4); });
        if (!r) calcular();
        const inp = d.querySelector('#recibo-archivo');
        if (inp) inp.addEventListener('change', () => { archivo = inp.files[0] || null; d.querySelector('#recibo-archivo-nombre').textContent = archivo ? archivo.name : 'Opcional'; });
      },
      onSubmit(val) {
        const dup = datos.all('recibos').find((x) => x.id !== (r && r.id) && x.personalId === val.personalId && x.periodo === val.periodo && x.tipo === val.tipo);
        if (dup) { ui.toast('Ya hay un recibo de ese tipo para esa persona y período.', 'warn'); return false; }
        const rec = { personalId: val.personalId, periodo: val.periodo, tipo: val.tipo, fechaPago: val.fechaPago, bruto: util.round2(val.bruto), noRemunerativo: util.round2(val.noRemunerativo || 0), aportes: util.round2(val.aportes || 0), neto: util.round2(val.neto || 0), contribuciones: util.round2(val.contribuciones || 0), costoTotal: util.round2(val.costoTotal || 0), firmado: !!val.firmado, detalle: val.detalle };
        if (r) { datos.update('recibos', r.id, rec); ui.toast('Recibo actualizado.'); return undefined; }
        const nuevo = datos.insert('recibos', rec, 'rcb');
        if (archivo) datos.subirArchivo(archivo, { entidad: 'recibo', entidadId: nuevo.id, categoria: 'Recibo de haberes' }).then(() => ui.toast('PDF adjuntado.')).catch((e) => ui.toast(e.message, 'warn'));
        ui.toast('Recibo cargado.');
        return undefined;
      }
    });
  };

  /* ---------- Acciones compartidas con el legajo ---------- */
  SALUD.haberes = {
    celdaArchivo(r) {
      const docs = datos.documentosDe('recibo', r.id);
      if (docs.length) return `<button type="button" class="btn btn-xs" data-doc="ver" data-doc-id="${docs[0].id}">${icon('eye', 'i-sm')} Ver PDF</button>`;
      if (!datos.escribe('recibos')) return '<span class="muted small">Sin PDF</span>';
      return `<label class="btn btn-xs btn-ghost upload-btn">${icon('upload', 'i-sm')} Adjuntar<input type="file" hidden accept="application/pdf,image/*" data-subir="recibo" data-subir-id="${r.id}"></label>`;
    },
    async borrar(id) {
      const r = datos.get('recibos', id);
      if (!(await ui.confirm({ title: 'Eliminar recibo', message: `Se eliminará el recibo ${esc(r.tipo)} de ${esc(h.mes(r.periodo))} de ${esc(h.nombre.persona(r.personalId))}.`, confirmLabel: 'Eliminar', danger: true }))) return;
      const docs = datos.documentosDe('recibo', id);
      for (const d of docs) { try { await datos.eliminarArchivo(d); } catch (e) { /* seguir */ } }
      datos.remove('recibos', id);
      ui.toast('Recibo eliminado.');
    }
  };

  /** Genera los recibos del período con la remuneración del legajo (para ajustar después). */
  function generarMes(periodo) {
    const tasas = datos.config().haberes;
    const pend = datos.all('personal').filter((p) => !esPrestador(p) && activoEn(p, periodo) && !datos.all('recibos').some((r) => r.personalId === p.id && r.periodo === periodo && r.tipo === 'Mensual'));
    if (!pend.length) return ui.toast(`Todas las personas ya tienen recibo mensual de ${h.mes(periodo)}.`, 'warn');
    const filas = pend.map((p) => ({ p, x: calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas) }));
    ui.modal({
      title: `Cargar recibos de ${h.mes(periodo)}`,
      sub: 'Se crean con la remuneración de cada legajo y las tasas de Configuración. Después ajustá cada uno con el recibo real del estudio y adjuntá el PDF.',
      size: 'wide',
      body: `<div class="table-wrap"><table class="tbl"><thead><tr><th>Persona</th><th class="num">Bruto</th><th class="num">Neto</th><th class="num">Costo total</th></tr></thead><tbody>${filas.map(({ p, x }) => `<tr><td>${esc(p.apellido)}, ${esc(p.nombre)}</td><td class="num money">${h.$$(x.bruto + x.noRemunerativo)}</td><td class="num money">${h.$$(x.neto)}</td><td class="num money">${h.$$(x.costoTotal)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td class="num money">${h.$$(util.sum(filas, (f) => f.x.bruto + f.x.noRemunerativo))}</td><td class="num money">${h.$$(util.sum(filas, (f) => f.x.neto))}</td><td class="num money">${h.$$(util.sum(filas, (f) => f.x.costoTotal))}</td></tr></tfoot></table></div>`,
      submitLabel: `Crear ${filas.length} recibos`,
      onSubmit() {
        datos.lote(() => filas.forEach(({ p, x }) => datos.insert('recibos', { personalId: p.id, periodo, tipo: 'Mensual', fechaPago: calc.fechas.diaDelPeriodo(calc.fechas.sumarMeses(periodo, 1), tasas.diaPago || 4), bruto: x.bruto, noRemunerativo: x.noRemunerativo, aportes: x.aportes.total, neto: x.neto, contribuciones: x.contribuciones.total, costoTotal: x.costoTotal, firmado: false, detalle: 'Generado desde el legajo' }, 'rcb')));
        ui.toast(`${filas.length} recibos creados.`);
      }
    });
  }

  /** Reconoce a la persona por DNI, CUIL, legajo o apellido en el nombre del archivo. */
  function reconocer(nombre) {
    const n = util.normalize(nombre).replace(/[_.-]+/g, ' ');
    const dig = nombre.replace(/\D+/g, ' ');
    const per = datos.all('personal');
    return per.find((p) => p.cuil && dig.includes(String(p.cuil).replace(/\D/g, '')))
      || per.find((p) => p.dni && dig.split(' ').includes(String(p.dni).replace(/\D/g, '')))
      || per.find((p) => p.legajo && n.includes(util.normalize(p.legajo).replace(/-/g, ' ')))
      || per.filter((p) => n.includes(util.normalize(p.apellido))).sort((a, b) => (n.includes(util.normalize(b.nombre)) ? 1 : 0) - (n.includes(util.normalize(a.nombre)) ? 1 : 0))[0]
      || null;
  }

  function subidaMasiva(periodo) {
    const inp = document.getElementById('file-picker');
    inp.value = '';
    inp.accept = 'application/pdf,image/*';
    inp.multiple = true;
    inp.onchange = () => {
      const files = Array.from(inp.files);
      inp.multiple = false;
      if (!files.length) return;
      const asign = files.map((f) => {
        const p = reconocer(f.name);
        const r = p && datos.all('recibos').find((x) => x.personalId === p.id && x.periodo === periodo && x.tipo === 'Mensual');
        return { f, p, r };
      });
      ui.modal({
        title: `Adjuntar ${files.length} recibos de ${h.mes(periodo)}`,
        sub: 'Revisá a quién corresponde cada archivo. Se adjunta al recibo del período o, si no existe, a la documentación del legajo.',
        size: 'wide',
        body: `<div class="table-wrap"><table class="tbl"><thead><tr><th>Archivo</th><th>Persona</th><th>Destino</th></tr></thead><tbody>${asign.map((a, i) => `<tr><td class="small">${esc(a.f.name)}</td><td><select class="select" name="p${i}"><option value="">No adjuntar</option>${h.op.personal().map((o) => `<option value="${o.value}"${a.p && a.p.id === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></td><td class="small muted">${a.r ? 'Recibo del período' : 'Legajo'}</td></tr>`).join('')}</tbody></table></div>`,
        submitLabel: 'Adjuntar',
        onSubmit(val) {
          (async () => {
            let ok = 0;
            for (let i = 0; i < asign.length; i++) {
              const pid = val[`p${i}`];
              if (!pid) continue;
              const r = datos.all('recibos').find((x) => x.personalId === pid && x.periodo === periodo && x.tipo === 'Mensual');
              try {
                await datos.subirArchivo(asign[i].f, r ? { entidad: 'recibo', entidadId: r.id, categoria: 'Recibo de haberes' } : { entidad: 'personal', entidadId: pid, categoria: `Recibo de haberes ${h.mes(periodo)}` });
                ok++;
              } catch (e) { ui.toast(`${asign[i].f.name}: ${e.message}`, 'warn'); }
            }
            ui.toast(`${ok} archivos adjuntados.`);
          })();
        }
      });
    };
    inp.click();
  }

  function contabilizar(periodo) {
    const asientos = calc.asientosHaberes(datos.db, periodo);
    if (!asientos.length) return ui.toast(`No hay recibos de ${h.mes(periodo)} para contabilizar.`, 'warn');
    const previos = datos.where('gastos', (g) => (g.origen === 'haberes' || g.origen === 'cargas') && g.periodo === periodo);
    const pagados = previos.filter((g) => datos.all('movimientos').some((m) => m.gastoId === g.id));
    ui.modal({
      title: `Contabilizar haberes de ${h.mes(periodo)}`,
      sub: 'Pasa el costo del personal a Facturas de gastos, para que entre en el resultado, el flujo de fondos y los gastos fijos.',
      body: `<ul class="mini-list">${asientos.map((g) => `<li><span>${esc(g.nombre)} · vence ${h.fecha(g.vencimiento)}</span><span class="money">${h.$$(g.total)}</span></li>`).join('')}</ul>
        ${previos.length ? `<div class="note is-magenta mt">${icon('alert', 'i-sm')}<div>El período ya estaba contabilizado: se ${pagados.length ? 'actualizarán los importes (hay pagos registrados que se conservan)' : 'reemplazarán los asientos anteriores'}.</div></div>` : ''}`,
      submitLabel: previos.length ? 'Actualizar' : 'Contabilizar',
      onSubmit() {
        datos.lote(() => {
          asientos.forEach((g) => {
            const prev = previos.find((x) => x.origen === g.origen);
            if (prev) datos.update('gastos', prev.id, { neto: g.neto, total: g.total, detalle: g.detalle, unidad: g.unidad });
            else datos.insert('gastos', g, 'gto');
          });
        });
        ui.toast('Haberes contabilizados en gastos.');
      }
    });
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.haberes = {
    titulo: 'Recibos de haberes',
    modulo: 'personal',
    render(ctx) {
      const st = ctx.state;
      st.periodo = st.periodo || h.ultimoCerrado();
      const p = st.periodo;
      const recibos = datos.where('recibos', (r) => r.periodo === p && (!st.q || h.coincide(st.q, h.nombre.persona(r.personalId), r.tipo))).sort((a, b) => h.nombre.persona(a.personalId).localeCompare(h.nombre.persona(b.personalId), 'es') || String(a.tipo).localeCompare(String(b.tipo)));
      const faltan = datos.all('personal').filter((x) => !esPrestador(x) && activoEn(x, p) && !datos.all('recibos').some((r) => r.personalId === x.id && r.periodo === p && r.tipo === 'Mensual'));
      const conPdf = recibos.filter((r) => datos.documentosDe('recibo', r.id).length).length;
      const contab = datos.puede('finanzas') ? datos.where('gastos', (g) => g.origen === 'haberes' && g.periodo === p).length > 0 : null;
      const puede = datos.escribe('recibos');
      const meses = Array.from({ length: 12 }, (_, i) => calc.fechas.sumarMeses(h.ultimoCerrado(), i - 11));
      const porMes = meses.map((m) => { const rs = datos.where('recibos', (r) => r.periodo === m); return { neto: util.sum(rs, (r) => r.neto), aportes: util.sum(rs, (r) => r.aportes), contrib: util.sum(rs, (r) => r.contribuciones) }; });
      const tot = (k) => util.sum(recibos, (r) => r[k]);
      return `
        ${h.pagina({ titulo: 'Recibos de haberes', sub: 'Liquidaciones de cada mes con su PDF, control de firma y pase a contabilidad.', acciones: `${puede ? `<button class="btn btn-sm" data-action="masiva">${icon('upload', 'i-sm')} Subir PDFs</button><button class="btn btn-sm" data-action="generar">${icon('calculator', 'i-sm')} Cargar recibos del mes</button>` : ''}${datos.escribe('gastos') ? `<button class="btn btn-sm" data-action="contabilizar">${icon('receipt', 'i-sm')} Contabilizar en gastos</button>` : ''}${puede ? `<button class="btn btn-sm btn-primary" data-action="nuevo">${icon('plus', 'i-sm')} Nuevo recibo</button>` : ''}` })}
        <div class="toolbar">${h.periodo(p)}${h.buscador(st.q, 'Buscar persona…')}<span class="grow"></span><button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar</button></div>
        ${faltan.length ? `<div class="note is-magenta mb">${icon('alert', 'i-sm')}<div class="grow">Faltan recibos mensuales de ${h.mes(p)} de: ${faltan.map((x) => esc(`${x.nombre} ${x.apellido}`)).join(', ')}.</div>${puede ? '<button class="btn btn-xs" data-action="generar">Cargarlos</button>' : ''}</div>` : ''}
        ${contab === false && recibos.length ? `<div class="note mb">${icon('info', 'i-sm')}<div class="grow">Los haberes de ${h.mes(p)} todavía no están en Facturas de gastos (no impactan en el resultado ni en el flujo).</div>${datos.escribe('gastos') ? '<button class="btn btn-xs" data-action="contabilizar">Contabilizar</button>' : ''}</div>` : ''}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Recibos del período', value: h.num(recibos.length), hint: `${conPdf} con PDF · ${recibos.filter((r) => r.firmado).length} firmados`, ic: 'file-check' })}
          ${ui.kpi({ label: 'Remunerativo + no remunerativo', value: h.M(tot('bruto') + tot('noRemunerativo')), ic: 'wallet' })}
          ${ui.kpi({ label: 'Neto a pagar', value: h.M(tot('neto')), hint: `Aportes retenidos ${h.M(tot('aportes'))}`, ic: 'coins' })}
          ${ui.kpi({ label: 'Costo total para la empresa', value: h.M(tot('costoTotal')), hint: `Contribuciones ${h.M(tot('contribuciones'))}`, ic: 'scale', tone: 'magenta' })}
        </div>
        ${ui.table({
          cols: [
            { label: 'Persona', primary: true, cell: (r) => { const x = datos.get('personal', r.personalId) || {}; return `<a class="link" href="#personal-${x.id}">${esc(x.apellido || '')}, ${esc(x.nombre || '')}</a><span class="sub-line">${esc(x.legajo || '')} · ${esc(r.tipo)}</span>`; } },
            { label: 'Bruto', cls: 'num', cell: (r) => h.plata(r.bruto + (r.noRemunerativo || 0)) },
            { label: 'Aportes', cls: 'num', cell: (r) => h.plata(r.aportes) },
            { label: 'Neto', cls: 'num', cell: (r) => h.plata(r.neto) },
            { label: 'Contribuciones', cls: 'num', cell: (r) => h.plata(r.contribuciones) },
            { label: 'Costo total', cls: 'num', cell: (r) => h.plata(r.costoTotal) },
            { label: 'PDF', cell: (r) => SALUD.haberes.celdaArchivo(r) },
            { label: 'Firma', cell: (r) => (puede ? `<label class="switch" title="Firmado"><input type="checkbox" data-change="firmado" data-id="${r.id}"${r.firmado ? ' checked' : ''}><span class="track"></span></label>` : r.firmado ? ui.badge('Firmado', 'cyan') : ui.badge('Pendiente', 'outline')) },
            { label: '', cls: 'right', mlabel: '', cell: (r) => (puede ? `<span class="tiny-btns">${ui.iconBtn('editar', 'edit', 'Editar', `data-id="${r.id}"`)}${ui.iconBtn('borrar', 'trash', 'Eliminar', `data-id="${r.id}"`)}</span>` : '') }
          ],
          rows: recibos,
          empty: `No hay recibos de ${h.mes(p)}.`,
          emptyIcon: 'file-check',
          foot: recibos.length ? `<tr><td>Total</td><td class="num">${h.plata(tot('bruto') + tot('noRemunerativo'))}</td><td class="num">${h.plata(tot('aportes'))}</td><td class="num">${h.plata(tot('neto'))}</td><td class="num">${h.plata(tot('contribuciones'))}</td><td class="num">${h.plata(tot('costoTotal'))}</td><td colspan="3"></td></tr>` : ''
        })}
        <div class="mt">${h.tarjeta({ titulo: 'Costo de haberes por mes', ic: 'chart', sub: 'Neto pagado, aportes retenidos y contribuciones a cargo de la empresa', cuerpo: graf.columnas({ etiquetas: meses.map(h.mesCorto), series: [{ nombre: 'Neto', valores: porMes.map((m) => m.neto), n: 1 }, { nombre: 'Aportes', valores: porMes.map((m) => m.aportes), n: 3 }, { nombre: 'Contribuciones', valores: porMes.map((m) => m.contrib), n: 2 }], apilado: true, formato: h.$ }) })}</div>`;
    },
    acciones: {
      nuevo: (el, e, ctx) => SALUD.forms.recibo(null, { periodo: ctx.state.periodo }),
      editar: (el) => SALUD.forms.recibo(el.dataset.id),
      borrar: (el) => SALUD.haberes.borrar(el.dataset.id),
      generar: (el, e, ctx) => generarMes(ctx.state.periodo),
      masiva: (el, e, ctx) => subidaMasiva(ctx.state.periodo),
      contabilizar: (el, e, ctx) => contabilizar(ctx.state.periodo),
      'periodo-prev': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo, -1); ctx.render(); },
      'periodo-next': (el, e, ctx) => { ctx.state.periodo = calc.fechas.sumarMeses(ctx.state.periodo, 1); ctx.render(); },
      exportar: (el, e, ctx) => {
        const p = ctx.state.periodo;
        h.csv(`recibos-de-haberes-${p}.csv`, [['Legajo', 'Apellido y nombre', 'CUIL', 'Período', 'Tipo', 'Remunerativo', 'No remunerativo', 'Aportes', 'Neto', 'Contribuciones', 'Costo total', 'Firmado', 'PDF']].concat(datos.where('recibos', (r) => r.periodo === p).map((r) => { const x = datos.get('personal', r.personalId) || {}; return [x.legajo || '', `${x.apellido || ''}, ${x.nombre || ''}`, util.fmtCuit(x.cuil || ''), h.mes(r.periodo), r.tipo, h.csvNum(r.bruto), h.csvNum(r.noRemunerativo || 0), h.csvNum(r.aportes), h.csvNum(r.neto), h.csvNum(r.contribuciones), h.csvNum(r.costoTotal), r.firmado ? 'Sí' : 'No', datos.documentosDe('recibo', r.id).length ? 'Sí' : 'No']; })));
      }
    },
    cambios: {
      'periodo-set': (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      firmado: (el) => datos.update('recibos', el.dataset.id, { firmado: el.checked, firmadoEn: el.checked ? new Date().toISOString() : null })
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
