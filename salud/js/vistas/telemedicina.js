/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Guardia virtual (telemedicina)
   ---------------------------------------------------------------------------
   Para médicos y veterinarios:
   · La fila de personas y la de mascotas, ordenadas por prioridad del triage
     y llegada, con la espera de cada uno; los turnos programados.
   · «Atender»: toma la consulta, abre la sala de video y muestra el triage.
     La historia (registros de salud y consultas previas) se ve solo si el
     afiliado dio su consentimiento, y solo mientras se lo atiende.
   · Cierre con diagnóstico, indicaciones, receta y derivación (o guardia).
   Dirección y la Dirección médica ven la fila y los indicadores, sin las notas.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const A = SALUD.atencion;
  const esc = h.esc;
  const tele = () => SALUD.atencionServicio.tele;
  const minutos = (iso) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  const hora = (iso) => new Date(iso).toLocaleString('es-AR', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
  const badgePrio = (p) => ui.badge((A.PRIORIDADES[p] || A.PRIORIDADES.baja).nombre, p === 'alta' || p === 'alarma' ? 'magenta' : p === 'media' ? 'grad' : 'outline');
  const atiende = () => datos.rol === 'telemedico';
  const yoId = () => (datos.usuario || {}).id;
  /**
   * Cobertura del paciente en el Padrón General (credencial activa definitiva, provisoria o bloqueada).
   * Solo informa: la guardia virtual no se frena por esto.
   */
  function cobertura(c) {
    if (!SALUD.credAltaUI || (c.servicio && c.servicio !== 'humano')) return '';
    const filas = Array.isArray(datos.db.padronCobertura) ? datos.db.padronCobertura : null;
    let cob = null;
    if (filas) { const f = filas.find((x) => x.afiliadoId === c.afiliadoId && x.miembroId === c.pacienteId); cob = f ? f.cobertura : null; }
    else if (SALUD.credAlta) { const a = datos.all('afiliados').find((x) => x.id === c.afiliadoId); cob = a ? SALUD.credAlta.coberturaPersona(datos.db, a, c.pacienteId, h.hoy()) : null; }
    return cob ? SALUD.credAltaUI.chipCobertura(cob, { detalle: false }) : '';
  }

  function fila(lista, servicio) {
    if (!lista.length) return ui.empty(servicio === 'humano' ? 'No hay pacientes esperando.' : 'No hay mascotas esperando.', 'check');
    return `<ol>${lista.map((c, i) => `<li>
      <span class="tele-pos prio-${esc(c.prioridad)}">${i + 1}</span>
      <div><strong>${esc(c.paciente.nombre)}</strong>${cobertura(c) ? ` ${cobertura(c)}` : ''} <span class="muted small">${esc(c.paciente.especie && c.paciente.especie !== 'humano' ? `${A.ESPECIES[c.paciente.especie] || ''}${c.paciente.raza ? ` · ${c.paciente.raza}` : ''}` : c.paciente.parentesco)}${c.paciente.edad ? ` · ${esc(c.paciente.edad)}` : ''}</span>
        <span class="sub-line">${esc(c.triage.resumen || c.triage.motivo)}</span>
        <span class="sub-line">${badgePrio(c.prioridad)} Espera hace ${minutos(c.ingresoFila)} min${c.compartirRegistros ? ` · ${icon('shield', 'i-sm')} con historia` : ''}</span></div>
      ${atiende() ? `<button class="btn btn-sm${i === 0 ? ' btn-primary' : ''}" data-action="tomar" data-id="${esc(c.id)}">${icon('phone', 'i-sm')} Atender</button>` : `<span class="muted small">~${c.posicion ? c.posicion.minutos : '—'} min</span>`}
    </li>`).join('')}</ol>`;
  }

  function consulta(st, c) {
    const hist = st.historia && st.historia.id === c.id ? st.historia.datos : null;
    const v = st.video && st.video.id === c.id ? st.video.datos : { proveedor: 'demo', sala: c.sala };
    return h.tarjeta({ titulo: `En consulta · ${c.paciente.nombre}`, ic: 'phone', sub: `${esc(c.numero)} · ${c.servicio === 'mascota' ? 'Veterinaria' : 'Guardia virtual'} · desde hace ${minutos(c.inicioAtencion)} min`, cuerpo: `<div class="tele-consulta">
      <div>
        <div class="tele-video"><div>${icon('user')}<strong>${esc(c.paciente.nombre)}</strong><small>${v.proveedor === 'livekit' ? `LiveKit · sala ${esc(v.sala)}` : `Sala ${esc(v.sala || '')} · video de demostración`}</small><button class="btn btn-xs mt-sm" data-action="camara">${icon('camera', 'i-sm')} Mi cámara</button></div><video id="tele-cam" autoplay muted playsinline hidden></video></div>
        <h3 class="ficha-title mt">${icon('message', 'i-sm')} Triage del paciente</h3>
        <p class="tele-triage">${esc(c.triage.resumen || '—')}${c.triage.texto ? `<br><em>«${esc(c.triage.texto)}»</em>` : ''}</p>
        <dl class="kv mt-sm"><dt>Paciente</dt><dd>${esc(c.paciente.nombre)} · ${esc(c.paciente.especie && c.paciente.especie !== 'humano' ? `${A.ESPECIES[c.paciente.especie]} ${c.paciente.raza || ''}${c.paciente.peso ? ` · ${c.paciente.peso} kg` : ''}` : c.paciente.parentesco)}${c.paciente.edad ? ` · ${esc(c.paciente.edad)}` : ''}</dd><dt>Prioridad</dt><dd>${badgePrio(c.prioridad)}</dd>${cobertura(c) ? `<dt>Cobertura</dt><dd>${cobertura(c)}</dd>` : ''}</dl>
        <h3 class="ficha-title mt">${icon('history', 'i-sm')} Historia</h3>
        ${!hist ? '<p class="muted small">Cargando…</p>' : !hist.permitido ? `<div class="note">${icon('lock', 'i-sm')}<div>${esc(hist.motivo)}</div></div>` : `${hist.registros.length ? hist.registros.map((r) => `<div class="tele-reg"><strong>${esc(r.titulo)}</strong> <span class="muted small">${esc(A.TIPOS_REGISTRO[r.tipo] || r.tipo)} · ${h.fecha(r.fecha)}</span>${r.extraido ? `<div class="small">${esc(r.extraido.resumen)}</div>${(r.extraido.valores || []).filter((x) => x.fuera_de_rango).map((x) => `<div class="small neg">${esc(x.nombre)}: ${esc(x.valor)} ${esc(x.unidad)} (ref. ${esc(x.referencia)})</div>`).join('')}` : r.notas ? `<div class="small">${esc(r.notas)}</div>` : ''}${r.documentoId && tele().archivo(c.id, r.documentoId) ? `<a class="link small" target="_blank" rel="noopener" href="${esc(tele().archivo(c.id, r.documentoId))}">Ver el estudio</a>` : ''}</div>`).join('') : '<p class="muted small">Sin registros cargados.</p>'}
          ${hist.consultas.length ? `<p class="small mt-sm"><strong>Consultas anteriores</strong></p>${hist.consultas.map((x) => `<div class="tele-reg"><span class="muted small">${h.fecha(String(x.finAtencion).slice(0, 10))} · ${esc((x.profesional || {}).nombre || '')}</span><div class="small">${esc(x.triage.motivo)} → ${esc((x.nota || {}).indicaciones || '')}</div></div>`).join('')}` : ''}`}
      </div>
      <form class="form" id="tele-cierre" onsubmit="return false">
        <label class="field"><span class="label">Diagnóstico presuntivo</span><input class="input" name="diagnostico"></label>
        <label class="field"><span class="label">Indicaciones para ${esc(c.paciente.nombre.split(' ')[0])}</span><textarea class="input" name="indicaciones" rows="4" required></textarea></label>
        <label class="field"><span class="label">Receta</span><textarea class="input" name="receta" rows="2" placeholder="Medicamento, dosis y cantidad"></textarea></label>
        <label class="field"><span class="label">Derivación</span><input class="input" name="derivacion" placeholder="Especialista o estudio"></label>
        <label class="check"><input type="checkbox" name="guardia"><span>Necesita atención presencial ya (derivar a guardia)</span></label>
        <div class="row mt"><button class="btn btn-primary" data-action="finalizar" data-id="${esc(c.id)}">${icon('check', 'i-sm')} Terminar la consulta</button><button class="btn btn-ghost" data-action="ausente" data-id="${esc(c.id)}">No se conectó</button></div>
      </form></div>` });
  }

  SALUD.vistas.telemedicina = {
    titulo: 'Guardia virtual',
    modulo: 'telemedicina',
    render(ctx) {
      const st = ctx.state;
      const d = st.cola;
      if (!d) return `${h.pagina({ titulo: 'Guardia virtual' })}<p class="muted">${icon('clock', 'i-sm')} Cargando la fila…</p>`;
      const r = d.resumen;
      const mia = d.enCurso.find((c) => c.profesional && c.profesional.id === yoId());
      return `${h.pagina({ titulo: 'Guardia virtual', sub: 'Telemedicina para personas y mascotas: la fila se ordena por la prioridad del triage y la hora de llegada. La App le muestra a cada afiliado su lugar y la espera estimada.', acciones: `<button class="btn btn-sm" data-action="actualizar">${icon('refresh', 'i-sm')} Actualizar</button>` })}
        ${h.avisoDemo()}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Personas esperando', value: h.num(r.esperaHumano), hint: `${r.enCurso} en consulta`, ic: 'users', tone: r.esperaHumano > 5 ? 'magenta' : '' })}
          ${ui.kpi({ label: 'Mascotas esperando', value: h.num(r.esperaMascota), hint: 'Veterinaria online', ic: 'heart' })}
          ${ui.kpi({ label: 'Atendidas hoy', value: h.num(r.atendidasHoy), hint: r.esperaMedia ? `Espera media ${r.esperaMedia} min` : 'Sin datos de espera hoy', ic: 'check-circle' })}
          ${ui.kpi({ label: 'Turnos de hoy', value: h.num(r.programadasHoy), hint: 'Programados', ic: 'calendar' })}
          ${ui.kpi({ label: 'Derivadas a guardia', value: h.num(r.guardiaHoy), hint: 'Hoy, por signos de alarma', ic: 'siren', tone: r.guardiaHoy ? 'magenta' : '' })}
        </div>
        ${!atiende() ? `<div class="note mb">${icon('info', 'i-sm')}<div>Atienden los usuarios con el rol <strong>Telemedicina (médicos y veterinarios)</strong>. Las notas clínicas y la historia del paciente quedan reservadas para quien atiende.</div></div>` : ''}
        ${mia ? consulta(st, mia) : ''}
        <div class="tele-filas mt">
          <div class="grid">
            ${h.tarjeta({ titulo: `Personas · ${d.humano.length} en la fila`, ic: 'stethoscope', cuerpo: `<div class="tele-fila">${fila(d.humano, 'humano')}</div>` })}
            ${h.tarjeta({ titulo: `Mascotas · ${d.mascota.length} en la fila`, ic: 'heart', cuerpo: `<div class="tele-fila">${fila(d.mascota, 'mascota')}</div>` })}
          </div>
          <div class="grid">
            ${h.tarjeta({ titulo: 'En consulta ahora', ic: 'phone', cuerpo: d.enCurso.length ? `<ul class="mini-list">${d.enCurso.map((c) => `<li><span>${esc(c.paciente.nombre)} · ${esc((c.profesional || {}).nombre || '')}</span><span class="muted">${minutos(c.inicioAtencion)} min</span></li>`).join('')}</ul>` : '<p class="muted small">Nadie.</p>' })}
            ${h.tarjeta({ titulo: 'Turnos programados', ic: 'calendar', cuerpo: d.programadas.length ? `<ul class="mini-list">${d.programadas.slice(0, 12).map((c) => `<li><span>${esc(hora(c.turno))} · ${esc(c.paciente.nombre)}</span>${atiende() && Date.parse(c.turno) - Date.now() <= 15 * 60000 ? `<button class="btn btn-xs" data-action="tomar" data-id="${esc(c.id)}">Atender</button>` : `<span class="muted small">${esc(c.triage.motivo || '')}</span>`}</li>`).join('')}</ul>` : '<p class="muted small">Sin turnos.</p>' })}
          </div>
        </div>`;
    },
    async montar(ctx) {
      const st = ctx.state;
      if (!st.cola || st.recargar) {
        st.recargar = false;
        try { st.cola = await tele().cola(); ctx.render(); } catch (e) { ui.toast(e.message, 'warn'); }
        return;
      }
      const mia = st.cola.enCurso.find((c) => c.profesional && c.profesional.id === yoId());
      if (mia && (!st.historia || st.historia.id !== mia.id)) {
        st.historia = { id: mia.id, datos: null };
        try { st.historia.datos = await tele().historia(mia.id); } catch (e) { st.historia.datos = { permitido: false, motivo: e.message, registros: [], consultas: [] }; }
        ctx.render();
      }
    },
    acciones: {
      actualizar: (el, e, ctx) => { ctx.state.recargar = true; ctx.render(); },
      tomar: async (el, e, ctx) => {
        try { const r = await tele().tomar(el.dataset.id); ctx.state.video = { id: r.consulta.id, datos: r.video }; ui.toast(`Atendiendo a ${r.consulta.paciente.nombre}.`); ctx.state.recargar = true; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); }
      },
      finalizar: async (el, e, ctx) => {
        const f = document.getElementById('tele-cierre');
        const v = { diagnostico: f.diagnostico.value.trim(), indicaciones: f.indicaciones.value.trim(), receta: f.receta.value.trim(), derivacion: f.derivacion.value.trim(), guardia: f.guardia.checked };
        if (!v.indicaciones) return ui.toast('Escribí las indicaciones para el paciente.', 'warn');
        try { await tele().finalizar(el.dataset.id, v); ui.toast('Consulta terminada. El paciente ve las indicaciones en la App.'); Object.assign(ctx.state, { recargar: true, historia: null, video: null }); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); }
        return undefined;
      },
      ausente: async (el, e, ctx) => { try { await tele().ausente(el.dataset.id); Object.assign(ctx.state, { recargar: true, historia: null }); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      camara: async () => {
        const v = document.getElementById('tele-cam');
        try { v.srcObject = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); v.hidden = false; } catch (err) { ui.toast('No pudimos acceder a la cámara.', 'warn'); }
      }
    }
  };
})(window);
