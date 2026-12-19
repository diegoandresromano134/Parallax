/* ==========================================================================
   Sistema de Gestión en Salud · Vista: CRM · Oportunidades de venta de planes
   Embudo (tablero por etapas con arrastrar y soltar), lista, actividades
   (llamadas, WhatsApp, cotizaciones), seguimiento y conversión a afiliado.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const ETAPAS = modelo.ETAPAS;
  const etapaNombre = (id) => (ETAPAS.find((e) => e.id === id) || {}).nombre || id;
  const cerrada = (o) => o.etapa === 'ganado' || o.etapa === 'perdido';

  function cambiarEtapa(id, etapa) {
    const o = datos.get('oportunidades', id);
    if (!o || o.etapa === etapa) return;
    const patch = { etapa, probabilidad: null };
    if (etapa === 'ganado' || etapa === 'perdido') patch.cerradaEn = new Date().toISOString(); else patch.cerradaEn = null;
    patch.actividades = (o.actividades || []).concat({ id: util.uid('act'), fecha: h.hoy(), tipo: 'Nota', detalle: `Etapa: ${etapaNombre(o.etapa)} → ${etapaNombre(etapa)}`, usuario: datos.usuario.usuario });
    if (etapa === 'perdido') {
      ui.modal({
        title: 'Oportunidad perdida', size: 'narrow',
        body: ui.form([{ name: 'motivoPerdida', label: 'Motivo', type: 'select', options: modelo.LISTAS.motivosPerdida }, { name: 'nota', label: 'Comentario', type: 'textarea' }]),
        onSubmit(v) { patch.motivoPerdida = v.motivoPerdida; if (v.nota) patch.actividades.push({ id: util.uid('act'), fecha: h.hoy(), tipo: 'Nota', detalle: v.nota, usuario: datos.usuario.usuario }); datos.update('oportunidades', id, patch); }
      });
      return;
    }
    datos.update('oportunidades', id, patch);
    if (etapa === 'ganado') {
      ui.toast('¡Venta ganada! Podés darla de alta como afiliado.');
      if (datos.escribe('afiliados') && !o.afiliadoId) setTimeout(() => convertir(id), 250);
    }
  }

  function convertir(id) {
    const o = datos.get('oportunidades', id);
    const [nombre, ...ap] = String(o.nombre || '').split(' ');
    SALUD.forms.afiliado(null, {
      nombre: o.empresa ? 'Convenio' : nombre, apellido: o.empresa || ap.join(' '), empresa: o.empresa || '', telefono: o.telefono, email: o.email,
      planId: o.planId, vendedorId: o.vendedorId, capitas: o.empresa ? o.capitas : 0, cuotaFija: o.empresa ? o.valorMensual : 0,
      _oportunidadId: o.id, notas: `Alta desde el CRM (${o.origen || 'sin origen'}).`
    });
  }

  /* ---------- Formulario ---------- */
  SALUD.forms.oportunidad = function (id) {
    const o = id ? datos.get('oportunidades', id) : null;
    const v = Object.assign({ etapa: 'nuevo', origen: modelo.LISTAS.origenes[0], capitas: 1, proximaFecha: calc.fechas.sumarDias(h.hoy(), 2), proximaAccion: 'Llamar para presentar planes' }, o || {});
    ui.modal({
      title: o ? 'Editar oportunidad' : 'Nueva oportunidad',
      sub: 'Personas, familias o empresas interesadas en un plan de salud.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Contacto', required: true, placeholder: 'Nombre y apellido' },
        { name: 'empresa', label: 'Empresa (si es un plan corporativo)' },
        { name: 'telefono', label: 'Teléfono / WhatsApp' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'origen', label: 'Origen', type: 'select', options: modelo.LISTAS.origenes },
        { name: 'etapa', label: 'Etapa', type: 'select', options: ETAPAS.map((e) => ({ value: e.id, label: e.nombre })) },
        { name: 'planId', label: 'Plan de interés', type: 'select', options: h.op.planes(), placeholder: 'A definir' },
        { name: 'capitas', label: 'Cápitas (personas a cubrir)', type: 'number', min: 1, step: 1 },
        { name: 'valorMensual', label: 'Valor mensual estimado ($)', type: 'number', min: 0, step: '0.01', hint: 'Se estima con el plan y las cápitas; ajustalo con la cotización.' },
        { name: 'vendedorId', label: 'Asesor', type: 'select', options: h.op.vendedores(), placeholder: 'Sin asignar' },
        { name: 'proximaAccion', label: 'Próxima acción' },
        { name: 'proximaFecha', label: 'Fecha de la próxima acción', type: 'date' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 }
      ], v),
      onMount(d) {
        const $ = (n) => d.querySelector(`[name=${n}]`);
        const estimar = () => {
          const pl = datos.get('planes', $('planId').value);
          if (!pl || (o && o.valorMensual && !d._tocado)) return;
          const base = pl.precios && pl.precios.length ? calc.precioPlan(pl, 35) : 195000;
          $('valorMensual').value = util.round2(base * (Number($('capitas').value) || 1));
        };
        ['planId', 'capitas'].forEach((n) => $(n).addEventListener('change', () => { d._tocado = true; estimar(); }));
        if (!o) estimar();
      },
      onSubmit(val) {
        const rec = Object.assign({}, val, { capitas: Number(val.capitas) || 1, valorMensual: util.round2(val.valorMensual || 0) });
        if (o) {
          const etapa = rec.etapa;
          delete rec.etapa;
          datos.update('oportunidades', o.id, rec);
          if (etapa !== o.etapa) cambiarEtapa(o.id, etapa);
        } else {
          rec.actividades = [{ id: util.uid('act'), fecha: h.hoy(), tipo: 'Nota', detalle: `Oportunidad creada · origen: ${rec.origen}`, usuario: datos.usuario.usuario }];
          if (cerrada(rec)) rec.cerradaEn = new Date().toISOString();
          datos.insert('oportunidades', rec, 'opo');
        }
        ui.toast('Oportunidad guardada.');
      }
    });
  };

  /* ---------- Ficha con actividades ---------- */
  function ficha(id) {
    const o = datos.get('oportunidades', id);
    const puede = datos.escribe('oportunidades');
    const tel = String(o.telefono || '').replace(/\D/g, '');
    const wa = tel ? `https://wa.me/${tel.startsWith('54') ? tel : `549${tel.replace(/^0/, '')}`}` : '';
    ui.modal({
      title: o.empresa ? `${o.empresa} · ${o.nombre}` : o.nombre,
      sub: `${esc(etapaNombre(o.etapa))} · ${esc(o.origen || '')} · ${esc(h.nombre.plan(o.planId))} · ${o.capitas || 1} cápitas · ${h.$(o.valorMensual)} / mes`,
      size: 'wide',
      noFooter: true,
      body: `
        <dl class="kv"><dt>Asesor</dt><dd>${esc(h.nombre.persona(o.vendedorId) || 'Sin asignar')}</dd><dt>Contacto</dt><dd>${esc([o.telefono, o.email].filter(Boolean).join(' · ') || '—')}</dd><dt>Próxima acción</dt><dd>${o.proximaAccion ? `${esc(o.proximaAccion)} · <span class="${o.proximaFecha < h.hoy() && !cerrada(o) ? 'neg' : ''}">${h.fecha(o.proximaFecha)}</span>` : '—'}</dd>${o.motivoPerdida ? `<dt>Motivo de pérdida</dt><dd>${esc(o.motivoPerdida)}</dd>` : ''}${o.afiliadoId ? `<dt>Afiliado</dt><dd><a class="link" href="#afiliados">${esc(h.nombre.afiliado(o.afiliadoId))}</a></dd>` : ''}${o.notas ? `<dt>Notas</dt><dd>${esc(o.notas)}</dd>` : ''}</dl>
        <div class="row mt">
          ${wa ? `<a class="btn btn-sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon('send', 'i-sm')} WhatsApp</a>` : ''}
          ${puede ? `<button class="btn btn-sm" data-maction="editar">${icon('edit', 'i-sm')} Editar</button>` : ''}
          ${puede && o.etapa === 'ganado' && !o.afiliadoId && datos.escribe('afiliados') ? `<button class="btn btn-sm btn-primary" data-maction="convertir">${icon('user-plus', 'i-sm')} Dar de alta como afiliado</button>` : ''}
        </div>
        ${puede ? `<div class="ficha-sec mt"><h3 class="ficha-title">${icon('plus', 'i-sm')} Registrar actividad</h3>
          <div class="form-grid"><div class="field"><label for="act-tipo">Tipo</label><select class="select" id="act-tipo">${modelo.LISTAS.tiposActividad.map((t) => `<option>${esc(t)}</option>`).join('')}</select></div>
          <div class="field"><label for="act-prox">Próxima acción (fecha)</label><input class="input" type="date" id="act-prox" value="${esc(o.proximaFecha || '')}"></div>
          <div class="field span-2"><label for="act-det">Detalle</label><textarea class="textarea" id="act-det" rows="2" placeholder="Qué se habló, qué se envió, qué quedó pendiente"></textarea></div></div>
          <button type="button" class="btn btn-sm btn-primary mt" data-maction="actividad">Guardar actividad</button></div>` : ''}
        <h3 class="ficha-title mt">${icon('history', 'i-sm')} Historial</h3>
        <div class="timeline">${(o.actividades || []).slice().reverse().map((a) => `<div class="timeline-item"><span class="dot">${icon({ Llamada: 'phone', WhatsApp: 'send', Email: 'mail', Reunión: 'users', Cotización: 'receipt' }[a.tipo] || 'edit', 'i-sm')}</span><div><strong class="small">${esc(a.tipo)}</strong> <span class="meta">· ${h.fecha(a.fecha)}${a.usuario ? ` · ${esc(a.usuario)}` : ''}</span><div class="small">${esc(a.detalle)}</div></div></div>`).join('') || '<p class="muted small">Sin actividades.</p>'}</div>
        ${h.adjuntos({ entidad: 'oportunidad', id, categorias: ['Cotización', 'Documentación', 'Otro'] })}`,
      onAction: {
        editar: () => SALUD.forms.oportunidad(id),
        convertir: () => convertir(id),
        actividad: () => {
          const det = document.getElementById('act-det').value.trim();
          if (!det) return ui.toast('Escribí el detalle de la actividad.', 'warn');
          const cur = datos.get('oportunidades', id);
          datos.update('oportunidades', id, { actividades: (cur.actividades || []).concat({ id: util.uid('act'), fecha: h.hoy(), tipo: document.getElementById('act-tipo').value, detalle: det, usuario: datos.usuario.usuario }), proximaFecha: document.getElementById('act-prox').value || cur.proximaFecha, etapa: cur.etapa === 'nuevo' ? 'contactado' : cur.etapa });
          ui.toast('Actividad registrada.');
          ficha(id);
        }
      }
    });
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.crm = {
    titulo: 'CRM · Oportunidades',
    modulo: 'comercial',
    render(ctx) {
      const st = ctx.state;
      const modo = ctx.sub === 'lista' ? 'lista' : 'tablero';
      const hoy = h.hoy();
      const emb = calc.embudo(datos.db, h.periodoActual());
      const meta = (datos.config().crm || {}).metaCapitasMes || 0;
      const capGanadas = util.sum(datos.where('oportunidades', (o) => o.etapa === 'ganado' && o.cerradaEn && calc.fechas.periodo(o.cerradaEn) === h.periodoActual()), (o) => o.capitas || 1);
      const ops = datos.all('oportunidades').filter((o) => (!st.vendedor || o.vendedorId === st.vendedor) && (!st.origen || o.origen === st.origen) && h.coincide(st.q, o.nombre, o.empresa, o.telefono, o.email, o.notas));
      const visibles = (etapa) => ops.filter((o) => o.etapa === etapa && (!cerrada(o) || !o.cerradaEn || o.cerradaEn.slice(0, 10) >= calc.fechas.sumarDias(hoy, -45)));
      const puede = datos.escribe('oportunidades');
      const card = (o) => `<button type="button" class="kcard${o.proximaFecha && o.proximaFecha < hoy && !cerrada(o) ? ' is-late' : ''}" data-action="ficha" data-id="${o.id}" draggable="${puede}" data-drag="${o.id}">
          <span class="t">${esc(o.empresa || o.nombre)}</span>
          <span class="m">${o.empresa ? `${esc(o.nombre)} · ` : ''}${esc(h.nombre.plan(o.planId))} · ${o.capitas || 1} cáp.</span>
          <span class="v">${h.$(o.valorMensual)} / mes</span>
          ${!cerrada(o) && o.proximaFecha ? `<span class="m ${o.proximaFecha < hoy ? 'neg' : ''}">${icon('clock', 'i-sm')} ${esc(o.proximaAccion || 'Seguimiento')} · ${h.fecha(o.proximaFecha)}</span>` : ''}
          ${o.etapa === 'perdido' && o.motivoPerdida ? `<span class="m">${esc(o.motivoPerdida)}</span>` : ''}
        </button>`;
      const tablero = `<div class="kanban">${ETAPAS.map((e) => { const l = visibles(e.id); return `<div class="kcol" data-etapa="${e.id}"><div class="kcol-head"><strong>${esc(e.nombre)}</strong><span>${l.length} · ${h.M(util.sum(l, (o) => o.valorMensual))}</span></div><div class="kcol-body">${l.map(card).join('') || '<span class="muted tiny">Arrastrá acá</span>'}</div></div>`; }).join('')}</div>
        <p class="muted small mt">Arrastrá las tarjetas entre columnas para cambiar la etapa. Las cerradas se muestran durante 45 días.</p>`;
      const lista = ui.table({
        cols: [
          { label: 'Contacto', primary: true, cell: (o) => `<button class="link" data-action="ficha" data-id="${o.id}">${esc(o.empresa || o.nombre)}</button><span class="sub-line">${o.empresa ? `${esc(o.nombre)} · ` : ''}${esc(o.origen || '')}</span>` },
          { label: 'Etapa', cell: (o) => ui.badge(etapaNombre(o.etapa), o.etapa === 'ganado' ? 'cyan' : o.etapa === 'perdido' ? 'outline' : 'grad') },
          { label: 'Plan', cell: (o) => `${esc(h.nombre.plan(o.planId))}<span class="sub-line">${o.capitas || 1} cápitas</span>` },
          { label: 'Valor mensual', cls: 'num', cell: (o) => h.plata0(o.valorMensual) },
          { label: 'Asesor', cell: (o) => esc(h.nombre.persona(o.vendedorId) || '—') },
          { label: 'Próxima acción', cell: (o) => (cerrada(o) ? '<span class="muted">—</span>' : `${esc(o.proximaAccion || '')}<span class="sub-line ${o.proximaFecha < hoy ? 'neg' : ''}">${h.fecha(o.proximaFecha)}</span>`) },
          { label: '', cls: 'right', mlabel: '', cell: (o) => (puede ? ui.iconBtn('editar', 'edit', 'Editar', `data-id="${o.id}"`) : '') }
        ],
        rows: ops.slice().sort((a, b) => (cerrada(a) - cerrada(b)) || String(a.proximaFecha || '9').localeCompare(String(b.proximaFecha || '9'))),
        empty: 'No hay oportunidades.',
        emptyIcon: 'target'
      });
      return `
        ${h.pagina({ titulo: 'CRM · Oportunidades', sub: 'El embudo de venta de planes: de la primera consulta al alta del afiliado.', acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar</button><button class="btn btn-sm btn-ia" data-action="preguntar" data-q="Revisá el CRM: qué oportunidades conviene priorizar esta semana, cuáles están estancadas y cómo viene la conversión por asesor.">${icon('sparkles', 'i-sm')} Priorizar con IA</button>${h.btn('oportunidades', 'nueva', 'Nueva oportunidad')}` })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Oportunidades abiertas', info: 'Son las personas interesadas con las que los asesores todavía están hablando. Todavía no compraron ni se cayeron.', value: h.num(emb.abiertas), hint: `${emb.sinSeguimiento} sin seguimiento al día`, ic: 'target', tone: emb.sinSeguimiento ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Pipeline mensual', info: 'Es la plata total estimada que entraría por mes en cuotas si se cerraran todas las ventas que hoy están en negociación.', value: h.M(emb.pipelineMensual), hint: `Ponderado por probabilidad: ${h.M(emb.pipelinePonderado)}`, ic: 'coins' })}
          ${ui.kpi({ label: 'Ganadas este mes', info: 'Cantidad de ventas que ya se cerraron y se aprobaron durante este mes.', value: h.num(emb.ganadasMes), hint: meta ? `${capGanadas} de ${meta} cápitas de la meta` : `${capGanadas} cápitas`, ic: 'check-circle' })}
          ${ui.kpi({ label: 'Conversión del mes', info: 'De cada 100 personas que consultaron este mes, cuántas terminaron afiliándose.', value: h.pct(emb.conversionPct), hint: emb.cicloPromedioDias ? `Ciclo de venta promedio: ${emb.cicloPromedioDias} días` : '', ic: 'percent' })}
        </div>
        ${meta ? `<div class="pcard mb"><div class="pcard-body pad-sm"><div class="progress-row"><div class="progress${capGanadas >= meta ? '' : ' is-warn'}"><span style="width:${Math.min(100, (capGanadas / meta) * 100).toFixed(1)}%"></span></div><span class="small">Meta del mes: ${capGanadas}/${meta} cápitas</span></div></div></div>` : ''}
        <div class="toolbar">
          ${h.buscador(st.q, 'Buscar contacto, empresa, teléfono…')}
          <select class="select sm" data-change="vendedor" aria-label="Asesor"><option value="">Todos los asesores</option>${h.op.personal((p) => datos.all('oportunidades').some((o) => o.vendedorId === p.id)).map((o) => `<option value="${o.value}"${st.vendedor === o.value ? ' selected' : ''}>${esc(o.label.split(' · ')[0])}</option>`).join('')}</select>
          <select class="select sm" data-change="origen" aria-label="Origen"><option value="">Todos los orígenes</option>${modelo.LISTAS.origenes.map((x) => `<option${st.origen === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <span class="grow"></span>
          <div class="segs" role="group" aria-label="Vista"><a class="btn btn-xs ${modo === 'tablero' ? 'btn-primary' : 'btn-ghost'}" href="#crm">${icon('kanban', 'i-sm')} Tablero</a><a class="btn btn-xs ${modo === 'lista' ? 'btn-primary' : 'btn-ghost'}" href="#crm-lista">${icon('list', 'i-sm')} Lista</a></div>
        </div>
        ${modo === 'tablero' ? tablero : lista}`;
    },
    montar() {
      if (!datos.escribe('oportunidades')) return;
      const view = document.getElementById('view');
      view.querySelectorAll('[data-drag]').forEach((c) => {
        c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', c.dataset.drag); c.classList.add('is-dragging'); });
        c.addEventListener('dragend', () => c.classList.remove('is-dragging'));
      });
      view.querySelectorAll('.kcol').forEach((col) => {
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('is-over'); });
        col.addEventListener('dragleave', () => col.classList.remove('is-over'));
        col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('is-over'); const id = e.dataTransfer.getData('text/plain'); if (id) cambiarEtapa(id, col.dataset.etapa); });
      });
    },
    acciones: {
      nueva: () => SALUD.forms.oportunidad(),
      editar: (el) => SALUD.forms.oportunidad(el.dataset.id),
      ficha: (el) => ficha(el.dataset.id),
      preguntar: (el) => SALUD.vistas.asistente.preguntar(el.dataset.q),
      exportar: () => h.csv('oportunidades.csv', [['Contacto', 'Empresa', 'Teléfono', 'Email', 'Origen', 'Etapa', 'Plan', 'Cápitas', 'Valor mensual', 'Asesor', 'Próxima acción', 'Fecha', 'Motivo de pérdida', 'Creada', 'Cerrada']].concat(datos.all('oportunidades').map((o) => [o.nombre, o.empresa || '', o.telefono || '', o.email || '', o.origen || '', etapaNombre(o.etapa), h.nombre.plan(o.planId), o.capitas || 1, h.csvNum(o.valorMensual), h.nombre.persona(o.vendedorId), o.proximaAccion || '', o.proximaFecha ? h.fecha(o.proximaFecha) : '', o.motivoPerdida || '', o.creadoEn ? h.fecha(o.creadoEn.slice(0, 10)) : '', o.cerradaEn ? h.fecha(o.cerradaEn.slice(0, 10)) : ''])))
    },
    cambios: {
      vendedor: (el, e, ctx) => { ctx.state.vendedor = el.value; ctx.render(); },
      origen: (el, e, ctx) => { ctx.state.origen = el.value; ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
