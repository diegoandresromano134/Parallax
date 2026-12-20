/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · Auditorías
   Auditorías de terreno y compartidas, vinculadas al prestador y al período
   de facturación. Sus débitos se aplican solos en la liquidación del
   período; las internaciones sin auditoría compartida no se pueden liquidar.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, prestacional: P } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const puede = () => datos.escribe('auditorias');

  const lineasDebitos = (txt) => String(txt || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x.some(Boolean)).map(([codigo, concepto, importe, motivo]) => ({ codigo: codigo || '', concepto: concepto || '', importe: util.round2(P.importe(importe) || 0), motivo: motivo || 'Débito de auditoría' })).filter((d) => d.importe > 0);
  const textoDebitos = (ds) => (ds || []).map((d) => `${d.codigo || ''} | ${d.concepto || ''} | ${d.importe} | ${d.motivo || ''}`).join('\n');
  const totalDebitos = (a) => (a.debitos || []).reduce((s, d) => s + (Number(d.importe) || 0), 0);

  SALUD.forms.auditoria = function (id, preset = {}) {
    if (!puede()) return ui.toast('Tu usuario no puede cargar auditorías.', 'warn');
    const a = id ? datos.get('auditorias', id) : null;
    const v = Object.assign({ tipo: 'Compartida', fecha: h.hoy(), periodo: h.hoy().slice(0, 7), ambito: 'Internación', resultado: 'Conforme', auditor: datos.usuario.nombre || datos.usuario.usuario }, a || {}, preset);
    const internacion = v.internacion || {};
    const afiliados = datos.all('afiliados').slice(0, 2000).map((x) => `${x.numero || ''} · ${x.apellido || ''}, ${x.nombre || ''}`.trim());
    ui.modal({
      title: a ? 'Editar auditoría' : 'Nueva auditoría',
      sub: 'Los débitos se aplican en la liquidación del prestador para ese período de facturación.',
      size: 'wide',
      body: ui.form([
        { name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'Terreno', label: 'Auditoría de terreno' }, { value: 'Compartida', label: 'Auditoría compartida (con el prestador)' }] },
        { name: 'prestadorId', label: 'Prestador', type: 'select', options: SALUD.prestUI.opcionesPrestadores(), required: true },
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'periodo', label: 'Período de facturación', type: 'month', required: true, hint: 'Mes cuya facturación revisa' },
        { name: 'ambito', label: 'Ámbito', type: 'select', options: ['Internación', 'Ambulatorio'] },
        { name: 'afiliado', label: 'Afiliado', attrs: 'list="dl-afiliados" autocomplete="off"', placeholder: 'N.º y nombre', hint: `Si es una internación, es obligatorio para liquidarla.<datalist id="dl-afiliados">${afiliados.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` },
        { type: 'section', label: 'Internación' },
        { name: 'int_ingreso', label: 'Ingreso', type: 'date' }, { name: 'int_egreso', label: 'Egreso', type: 'date' },
        { name: 'int_diagnostico', label: 'Diagnóstico', span: 2 },
        { name: 'int_diasFacturados', label: 'Días facturados', type: 'number', min: 0 }, { name: 'int_diasReconocidos', label: 'Días reconocidos', type: 'number', min: 0 },
        { type: 'section', label: 'Resultado' },
        { name: 'auditor', label: 'Auditor/a de la Empresa', required: true }, { name: 'auditorPrestador', label: 'Auditor/a del prestador (compartida)' },
        { name: 'resultado', label: 'Resultado', type: 'select', options: P.RESULTADOS_AUDITORIA },
        { name: 'hallazgos', label: 'Hallazgos', type: 'textarea', span: 2 },
        { name: 'debitos', label: 'Débitos · «código | concepto | importe | motivo» (uno por línea)', type: 'textarea', span: 2, attrs: 'rows="4" style="font-family:var(--font-mono);font-size:13px"', placeholder: 'M001 | 1 día de internación no justificado | 410000 | Días de internación no justificados' },
        { name: 'observaciones', label: 'Observaciones', span: 2 }
      ], Object.assign({}, v, { int_ingreso: internacion.ingreso, int_egreso: internacion.egreso, int_diagnostico: internacion.diagnostico, int_diasFacturados: internacion.diasFacturados, int_diasReconocidos: internacion.diasReconocidos, debitos: textoDebitos(v.debitos) })),
      onSubmit(val) {
        if (a && a.liquidacionId) { const q = datos.get('liquidaciones', a.liquidacionId); if (q && q.estado === 'Aprobada') { ui.toast('Esta auditoría ya se aplicó en una liquidación aprobada: no se puede modificar.', 'warn'); return false; } }
        if (val.tipo === 'Compartida' && val.ambito === 'Internación' && !String(val.afiliado || '').trim()) { ui.toast('Indicá el afiliado: la auditoría compartida de una internación lo necesita para liquidarla.', 'warn'); return false; }
        const rec = {
          tipo: val.tipo, prestadorId: val.prestadorId, fecha: val.fecha, periodo: val.periodo, ambito: val.ambito, afiliado: val.afiliado, auditor: val.auditor, auditorPrestador: val.auditorPrestador,
          resultado: val.resultado, hallazgos: val.hallazgos, observaciones: val.observaciones, debitos: lineasDebitos(val.debitos),
          internacion: val.ambito === 'Internación' ? { ingreso: val.int_ingreso, egreso: val.int_egreso, diagnostico: val.int_diagnostico, diasFacturados: val.int_diasFacturados, diasReconocidos: val.int_diasReconocidos } : null
        };
        if (a) datos.update('auditorias', a.id, rec); else datos.insert('auditorias', Object.assign({ actaId: null, liquidacionId: null }, rec), 'aud');
        ui.toast(`Auditoría guardada${rec.debitos.length ? ` con ${rec.debitos.length} débito${rec.debitos.length > 1 ? 's' : ''} (${h.$$(rec.debitos.reduce((s, d) => s + d.importe, 0))})` : ''}.`);
        return undefined;
      }
    });
    return undefined;
  };

  function tabla(lista, { conPrestador = true } = {}) {
    const editable = puede();
    return ui.table({
      cols: [
        { label: 'Fecha', primary: true, cell: (a) => `${h.fecha(a.fecha)}<span class="sub-line">${a.tipo === 'Terreno' ? 'De terreno' : 'Compartida'} · ${esc(a.ambito || '')}</span>` },
        conPrestador ? { label: 'Prestador', cell: (a) => { const p = datos.get('prestadores', a.prestadorId); return p ? `<a class="link" href="#prestadores-${p.id}">${esc(P.nombre(p))}</a>` : '—'; } } : null,
        { label: 'Afiliado', cell: (a) => `${esc(a.afiliado || '—')}${a.internacion && a.internacion.ingreso ? `<span class="sub-line">Internación ${h.fecha(a.internacion.ingreso)}${a.internacion.egreso ? ` → ${h.fecha(a.internacion.egreso)}` : ''}${a.internacion.diasFacturados ? ` · ${a.internacion.diasReconocidos ?? '?'} de ${a.internacion.diasFacturados} días` : ''}</span>` : ''}` },
        { label: 'Período', cell: (a) => h.mes(a.periodo) },
        { label: 'Resultado', cell: (a) => `${ui.badge(a.resultado || '—', a.resultado === 'Conforme' ? 'cyan' : a.resultado === 'No conforme' ? 'magenta' : 'grad', true)}<span class="sub-line">${esc(a.auditor || '')}${a.auditorPrestador ? ` · ${esc(a.auditorPrestador)}` : ''}</span>` },
        { label: 'Débitos', cls: 'num', cell: (a) => (totalDebitos(a) ? `${h.$$(totalDebitos(a))}<span class="sub-line">${a.liquidacionId ? '<span class="ok">Aplicados</span>' : 'Sin aplicar'}</span>` : '<span class="muted">—</span>') },
        { label: 'Acta', cell: (a) => (a.actaId && datos.get('documentos', a.actaId) ? `<button type="button" class="foto-chip" data-doc="ver" data-doc-id="${a.actaId}">${icon('eye', 'i-sm')} Ver acta</button>` : editable ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} Subir acta<input type="file" hidden data-acta="${a.id}" accept="application/pdf,image/*"></label>` : '<span class="muted small">—</span>') },
        { label: '', cls: 'right', mlabel: '', cell: (a) => (editable ? `<span class="tiny-btns">${ui.iconBtn('aud-editar', 'edit', 'Editar', `data-id="${a.id}"`)}${a.liquidacionId ? '' : ui.iconBtn('aud-borrar', 'trash', 'Eliminar', `data-id="${a.id}"`)}</span>` : '') }
      ].filter(Boolean),
      rows: lista,
      empty: 'Sin auditorías registradas.', emptyIcon: 'stethoscope'
    });
  }
  function conectarActas() {
    document.querySelectorAll('#view input[data-acta]').forEach((inp) => inp.addEventListener('change', async () => {
      if (!inp.files.length) return;
      const a = datos.get('auditorias', inp.dataset.acta);
      try {
        const d = await datos.subirArchivo(inp.files[0], { entidad: 'prestador', entidadId: a.prestadorId, categoria: 'Acta de auditoría' });
        datos.update('auditorias', a.id, { actaId: d.id });
        ui.toast('Acta guardada.');
      } catch (e) { ui.toast(e.message, 'warn'); }
    }));
  }
  const acciones = {
    'aud-nueva': () => SALUD.forms.auditoria(null),
    'aud-editar': (el) => SALUD.forms.auditoria(el.dataset.id),
    'aud-borrar': async (el) => { if (await ui.confirm({ title: 'Eliminar auditoría', message: 'Se eliminará la auditoría y sus débitos.', confirmLabel: 'Eliminar', danger: true })) datos.remove('auditorias', el.dataset.id); }
  };
  SALUD.auditoriasUI = { tabla, conectarActas, acciones, totalDebitos };

  SALUD.vistas.auditorias = {
    titulo: 'Auditoría de débitos y no conformes',
    modulo: 'prestacional',
    accesible: () => datos.veArea('auditoria'),
    sinAcceso: 'La auditoría de débitos y no conformes es de Dirección médica / Auditoría médica (Liquidación de facturas la consulta para el pase a pago).',
    render(ctx) {
      const st = ctx.state;
      const todas = datos.all('auditorias');
      const lista = todas.filter((a) => (!st.tipo || a.tipo === st.tipo) && (!st.prestador || a.prestadorId === st.prestador) && (!st.periodo || a.periodo === st.periodo) && (!st.pend || (!a.liquidacionId && totalDebitos(a)))
        && h.coincide(st.q, a.afiliado, a.auditor, a.hallazgos, P.nombre(datos.get('prestadores', a.prestadorId)))).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
      const mes = h.hoy().slice(0, 7);
      const delMes = todas.filter((a) => a.fecha && a.fecha.slice(0, 7) === mes);
      const sinAplicar = todas.filter((a) => !a.liquidacionId && totalDebitos(a));
      const periodos = Array.from(new Set(todas.map((a) => a.periodo).filter(Boolean))).sort().reverse();
      return `${h.pagina({ titulo: 'Auditoría de débitos y no conformes', sub: 'Auditorías de terreno y compartidas. Son insumo obligatorio de la liquidación: sus débitos se aplican solos y las internaciones sin auditoría compartida no se pueden aprobar.', acciones: h.btn('auditorias', 'aud-nueva', 'Nueva auditoría', 'plus') })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Auditorías del mes', value: h.num(delMes.length), hint: `${delMes.filter((a) => a.tipo === 'Terreno').length} de terreno · ${delMes.filter((a) => a.tipo === 'Compartida').length} compartidas`, ic: 'stethoscope' })}
          ${ui.kpi({ label: 'Débitos del mes', value: h.M(delMes.reduce((s, a) => s + totalDebitos(a), 0)), hint: `${delMes.filter((a) => a.resultado !== 'Conforme').length} con observaciones`, ic: 'scale' })}
          ${ui.kpi({ label: 'Débitos sin aplicar', value: h.M(sinAplicar.reduce((s, a) => s + totalDebitos(a), 0)), hint: `${sinAplicar.length} auditorías esperan su liquidación`, ic: 'clock', tone: sinAplicar.length ? 'magenta' : '' })}
          ${ui.kpi({ label: 'No conformes (12 meses)', value: h.num(todas.filter((a) => a.resultado === 'No conforme' && a.fecha >= SALUD.calculos.fechas.sumarDias(h.hoy(), -365)).length), ic: 'alert' })}
        </div>
        <div class="toolbar">
          ${h.buscador(st.q, 'Buscar afiliado, auditor o hallazgo…')}
          <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Terreno y compartidas</option><option value="Terreno"${st.tipo === 'Terreno' ? ' selected' : ''}>De terreno</option><option value="Compartida"${st.tipo === 'Compartida' ? ' selected' : ''}>Compartidas</option></select>
          <select class="select sm" data-change="prestador" aria-label="Prestador"><option value="">Todos los prestadores</option>${SALUD.prestUI.opcionesPrestadores().map((o) => `<option value="${o.value}"${st.prestador === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
          <select class="select sm" data-change="periodo" aria-label="Período"><option value="">Todos los períodos</option>${periodos.map((p) => `<option value="${p}"${st.periodo === p ? ' selected' : ''}>${esc(h.mes(p))}</option>`).join('')}</select>
          <label class="check"><input type="checkbox" data-change="pend"${st.pend ? ' checked' : ''}><span>Con débitos sin aplicar</span></label>
        </div>
        ${tabla(lista)}`;
    },
    montar: () => conectarActas(),
    acciones,
    cambios: {
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      prestador: (el, e, ctx) => { ctx.state.prestador = el.value; ctx.render(); },
      periodo: (el, e, ctx) => { ctx.state.periodo = el.value; ctx.render(); },
      pend: (el, e, ctx) => { ctx.state.pend = el.checked; ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
