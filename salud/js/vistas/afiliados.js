/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Afiliados (padrón de socios)
   Titular, grupo familiar, plan, cuota por franja de edad, convenios
   corporativos, medio de pago, estado de cuenta, altas y bajas.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const L = modelo.LISTAS;
  const IMP = SALUD.afiliadosImportar;
  const P = SALUD.padron;
  const veImportador = () => !!(IMP && P && P.veImportador(datos.rol));
  /** Convenio corporativo. En los afiliados que vienen de una Ficha, «empresa» guarda la unidad de negocio: no son convenios. */
  const convenio = (a) => (a.empresa && a.origen !== 'ficha' ? a.empresa : '');
  /** Afiliados que tocó un lote del padrón ARCA/SSS (altas, bajas y los que continúan). */
  function afiliadosDelLote(loteId) {
    const l = datos.all('importacionesPadron').find((x) => x.id === loteId);
    if (!l) return null;
    const aplica = (f) => f.afiliadoId && (f.clase === 'alta' || (f.clase === 'baja' && f.subtipo === 'efectiva') || (f.clase === 'continua' && f.subtipo !== 'integrante'));
    return { lote: l, ids: new Set((l.filas || []).filter(aplica).map((f) => f.afiliadoId)) };
  }
  /** Estado en la tabla: la baja muestra el motivo y, si la informó el padrón, la credencial pendiente de baja. */
  const estadoCelda = (a) => {
    if (a.estado === 'activo') return ui.badge('Activo', 'cyan');
    if (a.estado === 'suspendido') return ui.badge('Suspendido', 'magenta', true);
    return `<span class="afi-estado">${ui.badge(`Baja ${h.fecha(a.baja)}`, 'outline')}${a.motivoBaja ? `<span class="sub-line">${esc(a.motivoBaja)}</span>` : ''}${a.pendienteBajaCredencial ? '<span class="badge badge-amber">Pendiente baja de credencial</span>' : ''}</span>`;
  };
  /** Lo que informó el padrón de ARCA/SSS: confirmación, último aporte y baja. */
  function padronInfo(a) {
    const pa = a.padronArca, ua = a.ultimoAporte, bp = a.bajaPadron;
    if (!pa && !ua && !bp && !a.pendienteBajaCredencial) return '';
    const periodo = (x) => (P && x ? P.etiquetaPeriodo(x) : x || '');
    const partes = [];
    if (pa && pa.estado === 'confirmado') partes.push(`Confirmado por el padrón · lote ${esc(pa.lote || '')} (${esc(periodo(pa.periodo))})`);
    if (ua && ua.monto != null) partes.push(`Último aporte informado: <strong class="money">${h.$(ua.monto)}</strong>${ua.capitas > 1 && ua.porCapita != null ? ` · ${h.$(ua.porCapita)} por cápita` : ''} · ${esc(periodo(ua.periodo))}`);
    if (bp) partes.push(`Baja informada por el padrón el ${h.fecha(bp.fecha)} · ${esc(bp.motivo || '')}${bp.textoArchivo ? ` («${esc(bp.textoArchivo)}»)` : ''} · lote ${esc(bp.lote || '')}`);
    if (a.pendienteBajaCredencial) partes.push('<span class="badge badge-amber">Pendiente baja de credencial</span>');
    return `<dt>Padrón ARCA/SSS</dt><dd>${partes.join('<br>')}</dd>`;
  }

  function proximoNumero() {
    const n = Math.max(10000, ...datos.all('afiliados').map((a) => Number(String(a.numero || '').replace(/\D/g, '')) || 0).filter((x) => x < 900000)) + 1;
    return `AF-${String(n).padStart(6, '0')}`;
  }

  /** Fila del grupo familiar. El id oculto mantiene la identidad del integrante (y de su credencial digital). */
  const filaIntegrante = (x = {}, k = 0, afiliadoId = '') => `<tr>
      <td><input type="hidden" data-k="id" value="${esc(x.id || (afiliadoId ? `${afiliadoId}-m${k}` : ''))}"><input class="input" data-k="nombre" value="${esc(x.nombre || '')}" placeholder="Nombre y apellido" aria-label="Nombre"></td>
      <td><select class="select" data-k="vinculo" aria-label="Vínculo">${L.vinculos.map((v) => `<option${x.vinculo === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
      <td><input class="input" data-k="dni" value="${esc(x.dni || '')}" placeholder="DNI" inputmode="numeric" aria-label="DNI"></td>
      <td><input class="input" type="date" data-k="nacimiento" value="${esc(x.nacimiento || '')}" aria-label="Nacimiento"></td>
      <td><button type="button" class="btn btn-icon btn-sm btn-ghost" data-maction="quitar-int" aria-label="Quitar">${icon('x', 'i-sm')}</button></td>
    </tr>`;

  /* ---------- Alta y edición ---------- */
  SALUD.forms.afiliado = function (id, preset = {}) {
    const a = id ? datos.get('afiliados', id) : null;
    const v = Object.assign({ numero: proximoNumero(), alta: h.hoy(), estado: 'activo', medioPago: 'Débito automático', bonificacion: 0, sexo: 'F', integrantes: [] }, preset, a || {});
    const corporativo = () => document.querySelector('#modal [name=empresa]').value.trim() !== '';
    ui.modal({
      title: a ? `Editar afiliado ${a.numero}` : 'Nuevo afiliado',
      sub: 'Titular y grupo familiar. Para convenios con empresas, completá la empresa y la cuota pactada.',
      size: 'wide',
      body: ui.form([
        { type: 'section', label: 'Titular' },
        { name: 'numero', label: 'N.º de afiliado', required: true },
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'apellido', label: 'Apellido (o razón social del convenio)', required: true },
        { name: 'dni', label: 'DNI', attrs: 'inputmode="numeric"' },
        { name: 'nacimiento', label: 'Fecha de nacimiento', type: 'date' },
        { name: 'sexo', label: 'Sexo', type: 'select', options: [{ value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'X' }, { value: '', label: '—' }] },
        { name: 'telefono', label: 'Teléfono / WhatsApp' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'domicilio', label: 'Domicilio' },
        { name: 'localidad', label: 'Localidad' },
        { name: 'obraSocialOrigen', label: 'Obra social de origen', type: 'select', options: L.obrasSocialesOrigen, hint: 'Figura en la credencial digital. Si deriva aportes, la obra social de la que vienen.' },
        { type: 'section', label: 'Plan y cobro' },
        { name: 'planId', label: 'Plan', type: 'select', options: h.op.planes(), required: true, placeholder: 'Elegí el plan' },
        { name: 'alta', label: 'Fecha de alta', type: 'date', required: true },
        { name: 'estado', label: 'Estado', type: 'select', options: [{ value: 'activo', label: 'Activo' }, { value: 'suspendido', label: 'Suspendido (falta de pago u otro)' }, { value: 'baja', label: 'Baja' }] },
        { name: 'medioPago', label: 'Medio de pago', type: 'select', options: L.mediosPago },
        { name: 'bonificacion', label: 'Bonificación (%)', type: 'number', min: 0, max: 100, step: 0.5 },
        { name: 'vendedorId', label: 'Asesor que vendió', type: 'select', options: h.op.vendedores(), placeholder: 'Sin asignar' },
        { type: 'section', label: 'Convenio corporativo (opcional)' },
        { name: 'empresa', label: 'Empresa' },
        { name: 'capitas', label: 'Cápitas contratadas', type: 'number', min: 0, step: 1 },
        { name: 'cuotaFija', label: 'Cuota mensual pactada ($)', type: 'number', min: 0, step: '0.01', hint: 'Si se completa, reemplaza el cálculo por franja de edad.' },
        { type: 'html', span: 2, html: `<div class="form-section">Grupo familiar</div><div class="table-wrap"><table class="tbl" id="tabla-int"><thead><tr><th>Nombre</th><th>Vínculo</th><th>DNI</th><th>Nacimiento</th><th></th></tr></thead><tbody>${(v.integrantes || []).map((x, k) => filaIntegrante(x, k, a && a.id)).join('')}</tbody></table></div><button type="button" class="btn btn-xs mt" data-maction="agregar-int">${icon('plus', 'i-sm')} Agregar integrante</button><p class="small mt" id="cuota-prev"></p>` },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onMount(d) {
        d._originales = (a && a.integrantes) || [];
        d._afiliadoId = a ? a.id : '';
        const prev = () => {
          const tmp = leer(d, {});
          const c = calc.cuotaAfiliado(datos.db, tmp);
          d.querySelector('#cuota-prev').innerHTML = `Cuota mensual: <strong class="money">${h.$$(c.total)}</strong> · ${c.capitas} ${c.capitas === 1 ? 'cápita' : 'cápitas'}${c.bonificacion ? ` · bonificación ${h.$$(c.bonificacion)}` : ''}${c.detalle && c.detalle.length > 1 ? ` · ${c.detalle.map((x) => `${esc(x.vinculo || '')} ${x.edad != null ? `${x.edad} a.` : ''}: ${h.$(x.precio)}`).join(' · ')}` : ''}`;
        };
        d.addEventListener('input', prev);
        d.addEventListener('change', prev);
        d._prev = prev;
        prev();
        void corporativo;
      },
      onAction: {
        'agregar-int': () => { document.querySelector('#tabla-int tbody').insertAdjacentHTML('beforeend', filaIntegrante()); document.getElementById('modal')._prev(); },
        'quitar-int': (b) => { b.closest('tr').remove(); document.getElementById('modal')._prev(); }
      },
      onSubmit(val, form) {
        if (datos.all('afiliados').some((x) => x.id !== (a && a.id) && x.numero === val.numero)) { ui.toast('Ese número de afiliado ya existe.', 'warn'); return false; }
        const rec = leer(form.closest('dialog'), val);
        if (rec.estado === 'baja' && !rec.baja) rec.baja = h.hoy();
        if (rec.estado !== 'baja') { rec.baja = ''; rec.motivoBaja = ''; }
        if (a) { const motivo = bloqueoLegal(a, rec); if (motivo) { ui.toast(motivo, 'warn'); return false; } datos.update('afiliados', a.id, rec); ui.toast('Afiliado actualizado.'); return undefined; }
        const nuevo = datos.insert('afiliados', rec, 'afi');
        if (preset._oportunidadId && datos.escribe('oportunidades')) datos.update('oportunidades', preset._oportunidadId, { afiliadoId: nuevo.id });
        ui.toast('Afiliado dado de alta.');
        return undefined;
      }
    });
  };

  /** Con medida cautelar vigente no se suspende, no se da de baja ni se cambia el plan (salvo Legales). */
  function bloqueoLegal(a, patch) {
    if (!a || !SALUD.juridico || datos.puede('legal')) return null;
    return SALUD.juridico.cambioBloqueado(datos.completa || datos.db, a, patch, h.hoy());
  }

  function leer(d, val) {
    const get = (n) => { const el = d.querySelector(`[name=${n}]`); return el ? el.value : ''; };
    const originales = d._originales || [];
    const integrantes = Array.from(d.querySelectorAll('#tabla-int tbody tr')).map((tr) => {
      const o = {};
      tr.querySelectorAll('[data-k]').forEach((el) => (o[el.dataset.k] = el.value.trim()));
      if (!o.id) { o.id = `int_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; tr.querySelector('[data-k="id"]').value = o.id; }
      // Conserva lo que el formulario no muestra (salud declarada, fecha de ingreso propia, etc.)
      const previo = originales.find((x, k) => (x.id || `${d._afiliadoId}-m${k}`) === o.id);
      return Object.assign({}, previo || {}, o);
    }).filter((x) => x.nombre);
    const base = Object.keys(val).length ? val : { numero: get('numero'), nombre: get('nombre'), apellido: get('apellido'), nacimiento: get('nacimiento'), planId: get('planId'), bonificacion: Number(get('bonificacion')) || 0, cuotaFija: Number(get('cuotaFija')) || 0, capitas: Number(get('capitas')) || 0, empresa: get('empresa') };
    return Object.assign({}, base, { integrantes, bonificacion: Number(base.bonificacion) || 0, cuotaFija: util.round2(Number(base.cuotaFija) || 0), capitas: Number(base.capitas) || 0 });
  }

  /* ---------- Ficha ---------- */
  function ficha(id) {
    const a = datos.get('afiliados', id);
    const c = calc.cuotaAfiliado(datos.db, a);
    const ant = calc.antiguedad(a.alta, a.baja || h.hoy());
    const fin = datos.puede('finanzas');
    const ventas = fin ? datos.where('ventas', (v) => v.terceroTipo === 'afiliado' && v.terceroId === id).sort((x, y) => y.fecha.localeCompare(x.fecha)) : [];
    const idx = fin ? calc.indexarAplicaciones(datos.db) : null;
    const items = ventas.map((v) => ({ v, e: calc.estadoVenta(datos.db, v, h.hoy(), idx) }));
    const deuda = util.sum(items.filter((x) => x.e.estado === 'vencido'), (x) => x.e.saldo);
    const puede = datos.escribe('afiliados');
    /** Sección «Credenciales» del legajo: tildes de alta/baja por integrante (solo quien ve el módulo de Credenciales). */
    const verCred = !!(SALUD.credAltaUI && SALUD.modelo.veCredenciales(datos.rol));
    ui.modal({
      title: convenio(a) || `${a.apellido}, ${a.nombre}`,
      sub: `${esc(a.numero)} · ${esc(h.nombre.plan(a.planId))} · ${c.capitas} ${c.capitas === 1 ? 'cápita' : 'cápitas'} · afiliado hace ${esc(ant.texto)}`,
      size: 'wide',
      noFooter: true,
      body: `
        ${SALUD.juridicoUI ? SALUD.juridicoUI.aviso(a.id) : ''}
        <div class="grid grid-3">
          ${ui.kpi({ label: 'Cuota mensual', value: h.$(c.total), hint: c.bonificacion ? `Incluye bonificación de ${h.$(c.bonificacion)}` : a.cuotaFija ? 'Cuota pactada' : 'Según franjas de edad', ic: 'coins' })}
          ${fin ? ui.kpi({ label: 'Deuda vencida', value: h.$(deuda), hint: `${items.filter((x) => x.e.estado === 'vencido').length} cuotas vencidas`, ic: 'alert', tone: deuda ? 'magenta' : '' }) : ''}
          ${ui.kpi({ label: 'Estado', value: a.estado === 'activo' ? 'Activo' : a.estado === 'suspendido' ? 'Suspendido' : 'Baja', hint: a.baja ? `Baja ${h.fecha(a.baja)} · ${esc(a.motivoBaja || '')}` : `Alta ${h.fecha(a.alta)}`, ic: 'heart', tone: a.estado !== 'activo' ? 'magenta' : '' })}
        </div>
        <dl class="kv mt"><dt>Contacto</dt><dd>${esc([a.telefono, a.email].filter(Boolean).join(' · ') || '—')}</dd><dt>Domicilio</dt><dd>${esc([a.domicilio, a.localidad].filter(Boolean).join(', ') || '—')}</dd><dt>Medio de pago</dt><dd>${esc(a.medioPago || '—')}</dd>${padronInfo(a)}<dt>Asesor</dt><dd>${esc(h.nombre.persona(a.vendedorId) || '—')}</dd>${a.notas ? `<dt>Notas</dt><dd>${esc(a.notas)}</dd>` : ''}</dl>
        ${c.detalle && !a.cuotaFija ? `<h3 class="ficha-title mt">${icon('users', 'i-sm')} Grupo y cuota por integrante</h3><ul class="mini-list">${c.detalle.map((x) => `<li><span>${esc(x.nombre)} · ${esc(x.vinculo || '')}${x.edad != null ? ` · ${x.edad} años` : ''}</span><span class="money">${h.$$(x.precio)}</span></li>`).join('')}</ul>` : ''}
        ${verCred ? `<h3 class="ficha-title mt">${icon('id-card', 'i-sm')} Credenciales</h3>${SALUD.credAltaUI.seccionLegajo(a, { attr: 'data-maction', historial: 10 })}` : ''}
        ${fin ? `<h3 class="ficha-title mt">${icon('receipt', 'i-sm')} Cuenta corriente</h3>${ui.table({ cols: [{ label: 'Período', cell: (x) => esc(h.mes(calc.periodoDe(x.v))) }, { label: 'Concepto', primary: true, cell: (x) => esc(x.v.concepto) }, { label: 'Vence', cell: (x) => h.fecha(x.v.vencimiento) }, { label: 'Total', cls: 'num', cell: (x) => h.plata(x.v.total) }, { label: 'Saldo', cls: 'num', cell: (x) => h.plata(x.e.saldo) }, { label: 'Estado', cell: (x) => h.estado(x.e, 'venta') }], rows: items.slice(0, 18), empty: 'Sin comprobantes.' })}` : ''}
        ${h.adjuntos({ entidad: 'afiliado', id })}
        <div class="row mt">${puede ? `<button class="btn btn-sm" data-maction="editar">${icon('edit', 'i-sm')} Editar</button>${a.estado !== 'baja' ? `<button class="btn btn-sm btn-danger" data-maction="baja">${icon('logout', 'i-sm')} Dar de baja</button>` : ''}` : ''}</div>`,
      onAction: Object.assign({}, verCred ? SALUD.credAltaUI.acciones(() => ficha(id)) : {}, {
        editar: () => SALUD.forms.afiliado(id),
        baja: () => ui.modal({
          title: 'Baja del afiliado', size: 'narrow',
          body: ui.form([{ name: 'baja', label: 'Fecha de baja', type: 'date', required: true }, { name: 'motivoBaja', label: 'Motivo', type: 'select', options: L.motivosBaja }], { baja: h.hoy() }),
          submitLabel: 'Registrar baja', danger: true,
          onSubmit(v) { const motivo = bloqueoLegal(a, { estado: 'baja' }); if (motivo) { ui.toast(motivo, 'warn'); return false; } datos.update('afiliados', id, { estado: 'baja', baja: v.baja, motivoBaja: v.motivoBaja }); ui.toast('Baja registrada.'); return undefined; }
        })
      })
    });
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.afiliados = {
    titulo: 'Afiliados',
    modulo: 'comercial',
    /**
     * Solo Dirección y administración y Contabilidad y finanzas (cuotas, altas y bajas, facturación estimada y
     * exportación). El resto no la ve en el menú y, si la abre por dirección o por un enlace, ve el aviso.
     * La pestaña del importador: la opera Dirección y la consulta Contabilidad.
     */
    accesible: (sub) => modelo.veAfiliados(datos.rol) && (sub !== 'importar' || veImportador()),
    sinAcceso: 'Afiliados (cuotas, altas y bajas del mes, facturación estimada y exportación del padrón) es solo para Dirección y administración y Contabilidad y finanzas.',
    render(ctx) {
      if (ctx.sub === 'importar' && IMP) return IMP.render(ctx);
      const st = ctx.state;
      st.estado = st.estado == null ? 'activo' : st.estado;
      st.limite = st.limite || 100;
      const db = datos.db;
      const rc = calc.resumenComercial(db, h.periodoActual());
      const fin = datos.puede('finanzas');
      const deuda = {};
      if (fin) calc.porCobrar(db).items.forEach(({ v, estado }) => { if (v.terceroTipo === 'afiliado' && estado.estado === 'vencido') deuda[v.terceroId] = (deuda[v.terceroId] || 0) + estado.saldo; });
      const delLote = st.lote ? afiliadosDelLote(st.lote) : null;
      if (st.lote && !delLote) st.lote = '';
      const lista = datos.all('afiliados').filter((a) => (!st.estado || a.estado === st.estado) && (!st.plan || a.planId === st.plan) && (!st.deuda || deuda[a.id] > 0) && (!st.tipo || (st.tipo === 'corp' ? !!convenio(a) : !convenio(a))) && (!delLote || delLote.ids.has(a.id))
        && h.coincide(st.q, a.nombre, a.apellido, `${a.nombre} ${a.apellido}`, a.numero, a.dni, a.cuit, a.empresa, a.telefono)).sort((x, y) => String(convenio(x) || x.apellido).localeCompare(String(convenio(y) || y.apellido), 'es'));
      const puede = datos.escribe('afiliados');
      return `
        ${h.pagina({ titulo: 'Afiliados', sub: 'Padrón de socios de la prepaga: titulares, grupos familiares y convenios con empresas.', acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar padrón</button>${h.btn('afiliados', 'nuevo', 'Nuevo afiliado', 'user-plus')}` })}
        ${veImportador() ? `<nav class="tabs" role="tablist"><a class="tab is-active" role="tab" aria-selected="true" href="#afiliados">${icon('users', 'i-sm')} Padrón de afiliados</a><a class="tab tab-padron" role="tab" aria-selected="false" href="#afiliados-importar">${icon('upload', 'i-sm')} Importar Altas y Bajas (ARCA / SSS)</a></nav>` : ''}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Afiliados activos', value: h.num(rc.afiliadosActivos), hint: `${h.num(rc.capitas)} cápitas · ${rc.suspendidos} suspendidos`, ic: 'heart' })}
          ${ui.kpi({ label: `Altas · ${h.mesCorto(h.periodoActual())}`, value: h.num(rc.altas), hint: `${rc.capitasAlta} cápitas`, ic: 'user-plus' })}
          ${ui.kpi({ label: 'Bajas del mes', value: h.num(rc.bajas), hint: rc.tasaBajasPct != null ? `Tasa de bajas ${h.pct(rc.tasaBajasPct)}` : '', ic: 'logout', tone: rc.bajas ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Cuota promedio por cápita', value: h.$(rc.cuotaPromedioPorCapita), hint: `Facturación mensual estimada ${h.M(rc.facturacionMensualEstimada)}`, ic: 'coins' })}
        </div>
        <div class="toolbar">
          ${h.buscador(st.q, 'Buscar por nombre, número, DNI, CUIL o empresa…')}
          <select class="select sm" data-change="estado" aria-label="Estado"><option value="">Todos los estados</option>${[['activo', 'Activos'], ['suspendido', 'Suspendidos'], ['baja', 'Bajas']].map(([k, n]) => `<option value="${k}"${st.estado === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
          <select class="select sm" data-change="plan" aria-label="Plan"><option value="">Todos los planes</option>${h.op.planes().map((o) => `<option value="${o.value}"${st.plan === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
          <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Individuales y convenios</option><option value="ind"${st.tipo === 'ind' ? ' selected' : ''}>Individuales y familiares</option><option value="corp"${st.tipo === 'corp' ? ' selected' : ''}>Convenios corporativos</option></select>
          ${fin ? `<label class="check"><input type="checkbox" data-change="deuda"${st.deuda ? ' checked' : ''}><span>Solo con deuda</span></label>` : ''}
        </div>
        ${delLote ? `<div class="chips"><span class="chip is-on">${icon('history', 'i-sm')} Afiliados del lote <strong>${esc(delLote.lote.numero)}</strong> · ${esc(delLote.lote.unidadNombre)} · ${esc(delLote.lote.periodoNombre)}</span><button type="button" class="chip" data-action="sin-lote">${icon('x', 'i-sm')} Ver todo el padrón</button></div>` : ''}
        ${ui.table({
          cols: [
            { label: 'Afiliado', primary: true, cell: (a) => `<button class="link" data-action="ficha" data-id="${a.id}">${esc(convenio(a) || `${a.apellido}, ${a.nombre}`)}</button><span class="sub-line">${esc(a.numero)}${convenio(a) ? ' · convenio' : a.nacimiento ? ` · ${calc.fechas.edad(a.nacimiento)} años` : ''}</span>` },
            { label: 'Plan', cell: (a) => `${esc(h.nombre.plan(a.planId))}<span class="sub-line">${calc.capitasDe(a)} ${calc.capitasDe(a) === 1 ? 'cápita' : 'cápitas'}</span>` },
            { label: 'Cuota', cls: 'num', cell: (a) => h.plata0(calc.cuotaAfiliado(db, a).total) },
            { label: 'Alta', cell: (a) => `${h.fecha(a.alta)}<span class="sub-line">${esc(a.medioPago || '')}</span>` },
            fin ? { label: 'Deuda vencida', cls: 'num', cell: (a) => (deuda[a.id] ? h.plata0(deuda[a.id], 'neg') : '<span class="muted">—</span>') } : null,
            { label: 'Estado', cell: estadoCelda },
            { label: '', cls: 'right', mlabel: '', cell: (a) => `<span class="tiny-btns">${ui.iconBtn('ficha', 'eye', 'Ficha', `data-id="${a.id}"`)}${puede ? ui.iconBtn('editar', 'edit', 'Editar', `data-id="${a.id}"`) : ''}</span>` }
          ].filter(Boolean),
          rows: lista.slice(0, st.limite),
          empty: 'No hay afiliados con estos filtros.',
          emptyIcon: 'heart'
        })}
        ${lista.length > st.limite ? `<div class="center mt"><button class="btn btn-sm" data-action="mas">Mostrar más (${lista.length - st.limite})</button></div>` : `<p class="muted small mt">${lista.length} afiliados.</p>`}`;
    },
    acciones: Object.assign({
      nuevo: () => SALUD.forms.afiliado(),
      editar: (el) => SALUD.forms.afiliado(el.dataset.id),
      ficha: (el) => ficha(el.dataset.id),
      mas: (el, e, ctx) => { ctx.state.limite += 200; ctx.render(); },
      'sin-lote': (el, e, ctx) => { ctx.state.lote = ''; ctx.state.estado = 'activo'; ctx.render(); },
      exportar: () => h.csv('padron-de-afiliados.csv', [['Número', 'Apellido / razón social', 'Nombre', 'DNI', 'Nacimiento', 'Plan', 'Cápitas', 'Cuota mensual', 'Alta', 'Baja', 'Motivo de baja', 'Estado', 'Medio de pago', 'Teléfono', 'Email', 'Empresa']].concat(datos.all('afiliados').map((a) => [a.numero, a.apellido, a.nombre, a.dni || '', a.nacimiento ? h.fecha(a.nacimiento) : '', h.nombre.plan(a.planId), calc.capitasDe(a), h.csvNum(calc.cuotaAfiliado(datos.db, a).total), h.fecha(a.alta), a.baja ? h.fecha(a.baja) : '', a.motivoBaja || '', a.estado, a.medioPago || '', a.telefono || '', a.email || '', a.empresa || ''])))
    }, IMP ? IMP.acciones : {}),
    cambios: Object.assign({
      estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); },
      plan: (el, e, ctx) => { ctx.state.plan = el.value; ctx.render(); },
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      deuda: (el, e, ctx) => { ctx.state.deuda = el.checked; ctx.render(); }
    }, IMP ? IMP.cambios : {}),
    entradas: Object.assign({ buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }, IMP ? IMP.entradas : {}),
    /** Arrastrar y soltar el archivo en la pestaña del importador. */
    montar(ctx) { if (ctx.sub === 'importar' && IMP) IMP.montar(ctx); }
  };
})(window);
