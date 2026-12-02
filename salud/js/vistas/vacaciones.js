/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Calendario de vacaciones
   Calendario mensual por sector: se programan las vacaciones tocando el
   primer y el último día. Dentro de un mismo sector no se pueden superponer
   (o no más de las personas a la vez que se configuren para ese sector).
   Días según la escala del convenio de cada persona; avisos de la LCT
   (empiezan un lunes, período 1/10–30/4, notificación con 45 días) y
   notificación por escrito desde la plantilla.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, rrhh } = SALUD;
  const esc = h.esc;
  const F = calc.fechas;
  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const INICIAL = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];

  const esPrestador = (p) => /monotributo|honorarios/i.test(p.modalidad || '');
  const diaSemana = (iso) => new Date(`${iso}T12:00:00`).getDay();
  const periodoDeHoy = () => { const hoy = h.hoy(); return Number(hoy.slice(5, 7)) <= 4 ? String(Number(hoy.slice(0, 4)) - 1) : hoy.slice(0, 4); };
  const proximoLunes = () => { let d = F.sumarDias(h.hoy(), 45); while (diaSemana(d) !== 1) d = F.sumarDias(d, 1); return d; };
  const activosEn = (desde, hasta) => datos.all('personal').filter((p) => !esPrestador(p) && p.ingreso <= hasta && (!p.egreso || p.egreso >= desde));
  const cubre = (x, d) => x.desde <= d && (x.hasta || x.desde) >= d;
  const puede = () => datos.escribe('personal');

  function resumen(p, periodo, excluirIdx = null) {
    const corresponden = rrhh.diasVacaciones(datos.db, p, periodo);
    const tomadas = util.sum(calc.vacacionesDe(p).filter((l) => l._i !== excluirIdx && calc.periodoVacaciones(l) === String(periodo)), (l) => l.dias);
    return { corresponden, tomadas, restan: corresponden == null ? null : corresponden - tomadas };
  }

  /* ---------- Programar (o editar) vacaciones ---------- */
  function analizar(val, pid, idx) {
    const p = datos.get('personal', val.personalId || pid);
    if (!p || !val.desde || !val.hasta || val.hasta < val.desde) return { p, error: val.hasta && val.desde && val.hasta < val.desde ? 'La fecha de regreso es anterior a la de inicio.' : '' };
    const dias = F.dias(val.desde, val.hasta) + 1;
    const sector = calc.sectorDe(datos.db, p);
    const choque = calc.choquesVacaciones(datos.db, { personalId: p.id, desde: val.desde, hasta: val.hasta }, rrhh.maxPorSector(datos.db, sector));
    const r = resumen(p, val.periodo, idx);
    const avisos = [];
    if (diaSemana(val.desde) !== 1) avisos.push('Las vacaciones deben empezar un lunes, o el día hábil siguiente si ese lunes es feriado (LCT, art. 151).');
    const mes = Number(val.desde.slice(5, 7));
    if (mes >= 5 && mes <= 9) avisos.push('Empiezan fuera del período del 1 de octubre al 30 de abril (LCT, art. 154): hace falta acuerdo de la persona o que el convenio lo permita.');
    const anticipacion = F.dias(h.hoy(), val.desde);
    if (anticipacion < 45 && val.desde >= h.hoy()) avisos.push(`Faltan ${anticipacion} días: la notificación por escrito debe hacerse con 45 días de anticipación (LCT, art. 154).`);
    if (r.restan != null && dias > r.restan) avisos.push(`Son ${dias} días y le quedan ${Math.max(0, r.restan)} del período ${val.periodo}.`);
    if (r.corresponden == null) avisos.push('Con menos de 6 meses de antigüedad le corresponde 1 día de vacaciones cada 20 trabajados (LCT, art. 153).');
    return { p, dias, sector, choque, r, avisos, periodo: val.periodo };
  }
  function infoHtml(a) {
    if (!a.p) return '';
    if (a.error) return `<div class="vac-bloqueo">${icon('alert', 'i-sm')} ${esc(a.error)}</div>`;
    if (!a.dias) return '<p class="muted small">Elegí las fechas.</p>';
    return `<div class="vac-cifras"><div><span>Días corridos</span><strong>${a.dias}</strong></div><div><span>Le corresponden (${esc(String(a.periodo))})</span><strong>${a.r.corresponden == null ? '—' : a.r.corresponden}</strong></div><div><span>Le quedan después</span><strong class="${a.r.restan != null && a.r.restan - a.dias < 0 ? 'neg' : ''}">${a.r.restan == null ? '—' : a.r.restan - a.dias}</strong></div><div><span>Sector</span><strong>${esc(a.sector)}</strong></div></div>
      ${a.choque.choca ? `<div class="vac-bloqueo">${icon('alert', 'i-sm')} <div><strong>Se superpone con otra persona del mismo sector.</strong> ${a.choque.con.map((c) => `${esc(c.nombre)} (${h.fecha(c.desde)} → ${h.fecha(c.hasta)})`).join(', ')}. En ${esc(a.sector)} puede haber ${a.choque.max} ${a.choque.max === 1 ? 'persona' : 'personas'} de vacaciones a la vez. Elegí otras fechas.</div></div>` : `<div class="vac-ok">${icon('check', 'i-sm')} No se superpone con nadie del sector.</div>`}
      ${a.avisos.length ? `<ul class="vac-avisos">${a.avisos.map((x) => `<li>${icon('info', 'i-sm')} ${esc(x)}</li>`).join('')}</ul>` : ''}`;
  }

  SALUD.forms.vacaciones = function (pid, idx = null, preset = {}) {
    if (!puede()) return ui.toast('Las vacaciones las programa Recursos humanos.', 'warn');
    const p0 = pid ? datos.get('personal', pid) : null;
    const actual = p0 && idx != null ? (p0.licencias || [])[idx] : null;
    const personas = activosEn(h.hoy(), F.sumarDias(h.hoy(), 365)).sort((a, b) => a.apellido.localeCompare(b.apellido, 'es'));
    const desde0 = (actual && actual.desde) || preset.desde || proximoLunes();
    const v = Object.assign({ personalId: pid || (personas[0] && personas[0].id), desde: desde0, hasta: F.sumarDias(desde0, 13) }, actual || {}, preset);
    v.periodo = v.periodo || calc.periodoVacaciones({ desde: v.desde });
    const campos = [
      { name: 'personalId', label: 'Persona', type: 'select', options: personas.map((x) => ({ value: x.id, label: `${x.apellido}, ${x.nombre} · ${calc.sectorDe(datos.db, x)}` })), attrs: actual ? 'disabled' : '' },
      { name: 'periodo', label: 'Período vacacional (año)', type: 'number', min: 2000, max: 2100 },
      { name: 'desde', label: 'Desde (primer día)', type: 'date', required: true },
      { name: 'hasta', label: 'Hasta (último día)', type: 'date', required: true },
      { type: 'html', span: 2, html: '<div id="vac-info" class="vac-info"></div>' },
      { name: 'nota', label: 'Observaciones', span: 2 }
    ];
    if (!actual) campos.push({ name: 'notificar', label: 'Generar la notificación por escrito (art. 154 LCT)', type: 'switch', span: 2 });
    ui.modal({
      title: actual ? 'Editar vacaciones' : 'Programar vacaciones',
      sub: 'Dentro de un mismo sector no se pueden superponer. Los días salen de la escala del convenio de cada persona.',
      size: 'wide',
      body: ui.form(campos, Object.assign({ notificar: true }, v)),
      footLeft: actual ? `<button type="button" class="btn btn-sm btn-ghost" data-maction="quitar">${icon('trash', 'i-sm')} Quitar estas vacaciones</button>` : '',
      onMount(d, form) {
        const upd = () => { document.getElementById('vac-info').innerHTML = infoHtml(analizar(ui.read(form), pid, idx)); };
        form.addEventListener('input', upd);
        form.addEventListener('change', (e) => { if (e.target.name === 'desde') { const per = form.querySelector('[name=periodo]'); if (per && !actual) per.value = calc.periodoVacaciones({ desde: e.target.value }); } upd(); });
        upd();
      },
      onAction: {
        quitar: async () => {
          const p = datos.get('personal', pid);
          const lista = (p.licencias || []).slice();
          lista.splice(idx, 1);
          datos.update('personal', pid, { licencias: lista });
          ui.close();
          ui.toast('Vacaciones quitadas del calendario.');
        }
      },
      onSubmit(val) {
        const a = analizar(val, pid, idx);
        if (a.error || !a.dias) { ui.toast(a.error || 'Elegí las fechas.', 'warn'); return false; }
        if (a.choque.choca) { ui.toast('Se superpone con otra persona del mismo sector: elegí otras fechas.', 'warn'); return false; }
        const p = a.p;
        const rec = { tipo: 'Vacaciones', desde: val.desde, hasta: val.hasta, dias: a.dias, periodo: String(val.periodo), nota: val.nota || '', notificacionId: (actual && actual.notificacionId) || null };
        const lista = (p.licencias || []).slice();
        if (actual) lista[idx] = Object.assign({}, actual, rec); else lista.push(rec);
        lista.sort((x, y) => String(x.desde).localeCompare(String(y.desde)));
        datos.update('personal', p.id, { licencias: lista });
        ui.toast(`Vacaciones de ${p.nombre} programadas: ${h.fecha(val.desde)} → ${h.fecha(val.hasta)} (${a.dias} días).`);
        if (val.notificar) {
          SALUD.legales.generar(p.id, 'vacaciones', { desde: val.desde, dias: a.dias, periodo: String(val.periodo) }, (reg) => {
            const q = datos.get('personal', p.id);
            datos.update('personal', p.id, { licencias: (q.licencias || []).map((l) => (l.tipo === 'Vacaciones' && l.desde === val.desde ? Object.assign({}, l, { notificacionId: reg.id }) : l)) });
          });
        }
        return undefined;
      }
    });
    return undefined;
  };

  /* ---------- Calendario ---------- */
  function calendario(st) {
    const [y, m] = st.mes.split('-').map(Number);
    const n = new Date(y, m, 0).getDate();
    const primero = `${st.mes}-01`;
    const ultimo = `${st.mes}-${String(n).padStart(2, '0')}`;
    const hoy = h.hoy();
    const dias = Array.from({ length: n }, (_, i) => `${st.mes}-${String(i + 1).padStart(2, '0')}`);
    const editable = puede();
    const aus = datos.all('ausencias');
    const periodo = m <= 4 ? String(y - 1) : String(y);
    const grupos = {};
    activosEn(primero, ultimo).forEach((p) => { const s = calc.sectorDe(datos.db, p); if (!st.sector || st.sector === s) (grupos[s] = grupos[s] || []).push(p); });
    const sectores = Object.keys(grupos).sort((a, b) => a.localeCompare(b, 'es'));
    const cab = `<tr><th class="vac-persona">Persona</th>${dias.map((d) => { const w = diaSemana(d); return `<th class="${w === 0 || w === 6 ? 'fin' : ''}${d === hoy ? ' hoy' : ''}"><span>${INICIAL[w]}</span>${Number(d.slice(8))}</th>`; }).join('')}</tr>`;
    const filas = sectores.map((s) => {
      const max = rrhh.maxPorSector(datos.db, s);
      const cabSector = `<tr class="vac-sector"><td colspan="${n + 1}"><span class="vac-sector-n">${esc(s)}</span><span class="muted small">${grupos[s].length} ${grupos[s].length === 1 ? 'persona' : 'personas'} · </span>${datos.escribe('ajustes') ? `<label class="vac-max">De vacaciones a la vez: <input class="input" type="number" min="1" max="20" value="${max}" data-change="max-sector" data-sector="${esc(s)}" aria-label="Personas de vacaciones a la vez en ${esc(s)}"></label>` : `<span class="muted small">hasta ${max} a la vez</span>`}</td></tr>`;
      return cabSector + grupos[s].sort((a, b) => a.apellido.localeCompare(b.apellido, 'es')).map((p) => {
        const vac = calc.vacacionesDe(p);
        const otras = (p.licencias || []).filter((l) => l.tipo !== 'Vacaciones');
        const susAus = aus.filter((a) => a.personalId === p.id);
        const r = resumen(p, periodo);
        return `<tr><td class="vac-persona"><a href="#personal-${p.id}" class="persona"><span><span class="link">${esc(p.apellido)}, ${esc(p.nombre)}</span><span class="sub-line">${r.restan == null ? 'Menos de 6 meses' : `Le quedan ${r.restan} de ${r.corresponden} días (${periodo})`}</span></span></a></td>${dias.map((d) => {
          const w = diaSemana(d);
          const v = vac.find((x) => cubre(x, d));
          const l = !v && otras.find((x) => cubre(x, d));
          const a = !v && !l && susAus.find((x) => cubre(x, d));
          const sel = st.inicio && st.inicio.pid === p.id && st.inicio.dia === d;
          const cls = [w === 0 || w === 6 ? 'fin' : '', d === hoy ? 'hoy' : '', v ? 'v' : l ? 'l' : a ? 'a' : '', v && d === v.desde ? 'v-ini' : '', v && d === (v.hasta || v.desde) ? 'v-fin' : '', sel ? 'sel' : '', editable ? 'clic' : ''].filter(Boolean).join(' ');
          const titulo = v ? `Vacaciones ${h.fecha(v.desde)} → ${h.fecha(v.hasta || v.desde)} (${v.dias} días)${v.notificacionId ? ' · notificadas' : ''}` : l ? `${l.tipo} ${h.fecha(l.desde)}` : a ? `Ausencia · ${a.tipo}` : '';
          return `<td class="${cls}" data-pid="${p.id}" data-dia="${d}"${v ? ` data-i="${v._i}"` : ''}${titulo ? ` title="${esc(titulo)}"` : ''}></td>`;
        }).join('')}</tr>`;
      }).join('');
    }).join('');
    return `<div class="vac-wrap"><table class="vac"><thead>${cab}</thead><tbody>${filas || `<tr><td colspan="${n + 1}" class="muted small" style="padding:18px">No hay personal en este sector.</td></tr>`}</tbody></table></div>`;
  }

  function tablaResumen(st) {
    const hoy = h.hoy();
    const periodo = st.periodo || periodoDeHoy();
    const personas = activosEn(hoy, hoy).filter((p) => !st.sector || calc.sectorDe(datos.db, p) === st.sector).sort((a, b) => calc.sectorDe(datos.db, a).localeCompare(calc.sectorDe(datos.db, b), 'es') || a.apellido.localeCompare(b.apellido, 'es'));
    const editable = puede();
    return ui.table({
      cols: [
        { label: 'Persona', primary: true, cell: (p) => `<a class="link" href="#personal-${p.id}">${esc(p.apellido)}, ${esc(p.nombre)}</a><span class="sub-line">${esc(calc.sectorDe(datos.db, p))} · ${esc((rrhh.convenioDe(datos.db, p) || {}).nombre || 'Sin convenio')}</span>` },
        { label: 'Corresponden', cls: 'num', cell: (p) => { const r = resumen(p, periodo); return r.corresponden == null ? '<span class="muted">—</span>' : `${r.corresponden} días`; } },
        { label: 'Programadas o tomadas', cls: 'num', cell: (p) => `${resumen(p, periodo).tomadas} días` },
        { label: 'Le quedan', cls: 'num', cell: (p) => { const r = resumen(p, periodo); return r.restan == null ? '—' : `<strong class="${r.restan > 0 ? 'warn' : ''}">${r.restan}</strong>`; } },
        { label: 'Próximas', cell: (p) => { const v = calc.vacacionesDe(p).find((x) => (x.hasta || x.desde) >= hoy); return v ? `${h.fecha(v.desde)} → ${h.fecha(v.hasta || v.desde)}<span class="sub-line">${v.dias} días</span>` : '<span class="muted">Sin programar</span>'; } },
        { label: 'Notificación', cell: (p) => {
          const v = calc.vacacionesDe(p).find((x) => (x.hasta || x.desde) >= hoy);
          if (!v) return '<span class="muted">—</span>';
          if (v.notificacionId && datos.get('legales', v.notificacionId)) return `<button type="button" class="foto-chip" data-action="ver-notificacion" data-id="${v.notificacionId}">${icon('check', 'i-sm')} Notificada</button>`;
          const faltan = F.dias(hoy, v.desde);
          return `${editable ? `<button type="button" class="btn btn-xs${faltan < 45 ? ' btn-primary' : ''}" data-action="notificar" data-pid="${p.id}" data-i="${v._i}">${icon('contract', 'i-sm')} Notificar</button>` : ui.badge('Sin notificar', 'outline')}${faltan < 45 && faltan >= 0 ? `<span class="sub-line warn">Faltan ${faltan} días</span>` : ''}`;
        } },
        { label: '', cls: 'right', mlabel: '', cell: (p) => (editable ? `<button class="btn btn-xs" data-action="programar" data-pid="${p.id}">${icon('plus', 'i-sm')} Programar</button>` : '') }
      ],
      rows: personas,
      empty: 'Sin personal para mostrar.',
      emptyIcon: 'calendar'
    });
  }

  SALUD.vistas.vacaciones = {
    titulo: 'Vacaciones',
    modulo: 'personal',
    render(ctx) {
      const st = ctx.state;
      st.mes = st.mes || h.hoy().slice(0, 7);
      const hoy = h.hoy();
      const activos = activosEn(hoy, hoy);
      const enCurso = activos.filter((p) => calc.vacacionesDe(p).some((v) => cubre(v, hoy)));
      const proximas = activos.flatMap((p) => calc.vacacionesDe(p).filter((v) => v.desde > hoy && v.desde <= F.sumarDias(hoy, 60)));
      const periodo = periodoDeHoy();
      const pendientes = util.sum(activos, (p) => Math.max(0, resumen(p, periodo).restan || 0));
      const sinNotificar = activos.flatMap((p) => calc.vacacionesDe(p).filter((v) => v.desde > hoy && !v.notificacionId));
      const urgentes = sinNotificar.filter((v) => F.dias(hoy, v.desde) < 45).length;
      const sectores = Array.from(new Set(activos.map((p) => calc.sectorDe(datos.db, p)))).sort((a, b) => a.localeCompare(b, 'es'));
      const [y, m] = st.mes.split('-').map(Number);
      const quien = st.inicio ? datos.get('personal', st.inicio.pid) : null;
      return `
        ${h.pagina({ titulo: 'Calendario de vacaciones', sub: `Tocá el primer y el último día en la fila de cada persona para programarlas. Dentro de un mismo sector no se pueden superponer.${puede() ? '' : ' Las programa Recursos humanos.'}`, acciones: puede() ? `<button class="btn btn-sm btn-primary" data-action="programar">${icon('plus', 'i-sm')} Programar vacaciones</button>` : '' })}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'De vacaciones hoy', value: h.num(enCurso.length), hint: enCurso.map((p) => `${p.nombre} ${p.apellido}`).join(' · ') || 'Nadie', ic: 'calendar' })}
          ${ui.kpi({ label: 'Empiezan en 60 días', value: h.num(proximas.length), hint: 'Vacaciones programadas', ic: 'clock' })}
          ${ui.kpi({ label: `Días por otorgar (${periodo})`, value: h.num(pendientes), hint: 'Suma de lo que le queda a cada persona', ic: 'users', tone: pendientes ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Sin notificar', value: h.num(sinNotificar.length), hint: urgentes ? `${urgentes} con menos de 45 días de aviso` : 'Aviso por escrito con 45 días (art. 154)', ic: 'contract', tone: urgentes ? 'magenta' : '' })}
        </div>
        <div class="toolbar">
          <div class="mes-nav"><button class="btn btn-icon btn-sm" data-action="mes-prev" aria-label="Mes anterior">${icon('chevron-left', 'i-sm')}</button><strong>${MESES[m - 1]} ${y}</strong><button class="btn btn-icon btn-sm" data-action="mes-next" aria-label="Mes siguiente">${icon('chevron-right', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="mes-hoy">Hoy</button></div>
          <select class="select sm" data-change="sector" aria-label="Sector"><option value="">Todos los sectores</option>${sectores.map((s) => `<option${st.sector === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <span class="grow"></span>
          <span class="vac-leyenda"><i class="v"></i>Vacaciones <i class="l"></i>Otra licencia <i class="a"></i>Ausencia</span>
        </div>
        ${quien ? `<div class="note mb">${icon('info', 'i-sm')}<div>Primer día: <strong>${h.fecha(st.inicio.dia)}</strong> para ${esc(quien.nombre)} ${esc(quien.apellido)}. Ahora tocá el último día en su fila. <button class="btn btn-xs btn-ghost" data-action="cancelar-sel">Cancelar</button></div></div>` : ''}
        ${calendario(st)}
        <h3 class="ficha-title mt">${icon('users', 'i-sm')} Días del período ${esc(st.periodo || periodo)}</h3>
        ${tablaResumen(st)}
        <p class="muted small mt">${icon('info', 'i-sm')} Las vacaciones se otorgan entre el 1 de octubre y el 30 de abril y se notifican por escrito con 45 días de anticipación (LCT, art. 154); empiezan un lunes (art. 151). Las de enero a abril corresponden al período del año anterior. La escala de días sale del convenio de cada persona (Convenios y plantillas).</p>`;
    },
    montar(ctx) {
      if (!puede()) return;
      document.querySelectorAll('#view .vac td[data-dia]').forEach((td) => td.addEventListener('click', () => {
        const st = ctx.state;
        const { pid, dia, i } = td.dataset;
        if (i != null) { st.inicio = null; return SALUD.forms.vacaciones(pid, Number(i)); }
        if (st.inicio && st.inicio.pid === pid && dia >= st.inicio.dia) {
          const desde = st.inicio.dia;
          st.inicio = null;
          ctx.render();
          return SALUD.forms.vacaciones(pid, null, { desde, hasta: dia });
        }
        st.inicio = { pid, dia };
        ctx.render();
        return undefined;
      }));
    },
    acciones: {
      programar: (el) => SALUD.forms.vacaciones(el.dataset.pid || null),
      notificar: (el) => {
        const p = datos.get('personal', el.dataset.pid);
        const v = (p.licencias || [])[Number(el.dataset.i)];
        SALUD.legales.generar(p.id, 'vacaciones', { desde: v.desde, dias: v.dias, periodo: calc.periodoVacaciones(v) }, (reg) => {
          const q = datos.get('personal', p.id);
          datos.update('personal', p.id, { licencias: (q.licencias || []).map((l, i) => (i === Number(el.dataset.i) ? Object.assign({}, l, { notificacionId: reg.id }) : l)) });
        });
      },
      'ver-notificacion': (el) => SALUD.legales.ver(el.dataset.id),
      'mes-prev': (el, e, ctx) => { ctx.state.mes = F.sumarMeses(ctx.state.mes, -1); ctx.render(); },
      'mes-next': (el, e, ctx) => { ctx.state.mes = F.sumarMeses(ctx.state.mes, 1); ctx.render(); },
      'mes-hoy': (el, e, ctx) => { ctx.state.mes = h.hoy().slice(0, 7); ctx.render(); },
      'cancelar-sel': (el, e, ctx) => { ctx.state.inicio = null; ctx.render(); }
    },
    cambios: {
      sector: (el, e, ctx) => { ctx.state.sector = el.value; ctx.render(); },
      'max-sector': (el) => {
        const n = Math.max(1, Math.min(20, Number(el.value) || 1));
        const a = datos.get('ajustes', 'vacaciones');
        const maxPorSector = Object.assign({}, (a && a.maxPorSector) || {}, { [el.dataset.sector]: n });
        if (a) datos.update('ajustes', 'vacaciones', { maxPorSector }); else datos.insert('ajustes', { id: 'vacaciones', maxPorSector });
        ui.toast(`${el.dataset.sector}: hasta ${n} ${n === 1 ? 'persona' : 'personas'} de vacaciones a la vez.`);
      }
    }
  };
})(window);
