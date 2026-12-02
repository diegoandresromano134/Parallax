/* ==========================================================================
   Sistema de Gestión en Salud · Legales del legajo
   · Intercambio de telegramas y cartas documento (enviados y recibidos),
     con estado, plazo de respuesta y la copia escaneada.
   · Sanciones y notificaciones generadas desde plantillas (llamado de
     atención, apercibimiento, suspensión, sanción, intimación, vacaciones,
     contrato): vista previa en vivo, impresión y constancia firmada.
   Lo ven Recursos humanos y Dirección; lo modifica Recursos humanos.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo, rrhh } = SALUD;
  const esc = h.esc;

  const MEDIOS = ['Telegrama laboral (Ley 23.789)', 'Carta documento', 'Telegrama', 'Nota entregada en mano', 'Email'];
  const ASUNTOS = ['Intimación', 'Renuncia', 'Despido', 'Respuesta o rechazo', 'Licencia o enfermedad', 'Reclamo', 'Otro'];
  const ESTADOS = ['Enviado', 'Entregado', 'Recibido', 'Respondido', 'Sin respuesta', 'Devuelto'];
  const FIRMAS = ['Pendiente', 'Firmada', 'Se negó a firmar'];
  const TIPOS_NOVEDAD = { Apercibimiento: 'Apercibimiento', Suspensión: 'Suspensión' };

  const registrosDe = (pid) => datos.where('legales', (r) => r.personalId === pid).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.creadoEn || '').localeCompare(String(a.creadoEn || '')));
  const docDe = (id) => (id ? datos.get('documentos', id) : null);
  const puede = () => datos.escribe('legales');

  const suspensiones = (pid) => registrosDe(pid).filter((r) => r.tipo === 'Suspensión').map((r) => ({ d: r.desde || r.fecha, n: Number(r.dias) || 0 }));
  /** Días de suspensión de los 12 meses anteriores a una fecha. */
  function diasSuspension(pid, hasta = h.hoy()) {
    const desde = calc.fechas.sumarDias(hasta, -365);
    return util.sum(suspensiones(pid).filter((s) => s.d > desde && s.d <= hasta), (s) => s.n);
  }
  /** Mayor suma de días de suspensión en cualquier período de un año, contando una nueva (art. 220 LCT: máximo 30). */
  function peorAnio(pid, desdeNuevo, diasNuevo) {
    const lista = suspensiones(pid).concat({ d: desdeNuevo, n: Number(diasNuevo) || 0 });
    return Math.max(...lista.map((w) => { const fin = calc.fechas.sumarDias(w.d, 365); return util.sum(lista.filter((x) => x.d >= w.d && x.d < fin), (x) => x.n); }));
  }

  /* ---------- Documento (vista previa e impresión) ---------- */
  function documentoHtml(p, { titulo, parrafos, clase, ctx }) {
    const e = datos.config().empresa || {};
    const firma = (t) => `<div class="doc-firma"><span></span>${esc(t)}</div>`;
    return `<article class="doc-legal">
      <header class="doc-cab"><strong>${esc(e.razonSocial || e.nombre || '')}</strong><span>${esc([e.cuit ? `CUIT ${util.fmtCuit(e.cuit)}` : '', e.domicilio, e.telefono].filter(Boolean).join(' · '))}</span></header>
      ${clase === 'contrato' ? '' : `<p class="doc-fecha">${esc(ctx.lugar)}, ${esc(ctx.fecha)}</p>
      <p class="doc-dest">Sr./Sra. ${esc(ctx.nombre)}<br>DNI ${esc(ctx.dni || '—')} · Legajo ${esc(ctx.legajo)}${ctx.domicilio ? `<br>${esc(ctx.domicilio)}` : ''}</p>`}
      <h1 class="doc-titulo">${esc(titulo)}</h1>
      ${parrafos.map((x) => `<p>${esc(x)}</p>`).join('')}
      <div class="doc-firmas">${clase === 'contrato' ? firma('Por la Empresa') + firma('El/la Trabajador/a') : firma('Por la Empresa') + firma('Notificado/a: firma, aclaración, DNI y fecha')}</div>
    </article>`;
  }
  /** Imprime (o guarda como PDF desde el diálogo de impresión) un documento. */
  function imprimir(html) {
    const area = document.getElementById('print-area');
    area.innerHTML = html;
    document.body.classList.add('imprimiendo');
    const fin = () => { document.body.classList.remove('imprimiendo'); area.innerHTML = ''; root.removeEventListener('afterprint', fin); };
    root.addEventListener('afterprint', fin);
    setTimeout(() => { root.print(); setTimeout(fin, 1500); }, 60);
  }
  const armar = (p, t, valores) => {
    const ctx = rrhh.contexto(datos.db, p, valores);
    return Object.assign(rrhh.completar(t, ctx), { clase: t.clase, ctx });
  };

  /* ---------- Generar desde plantilla ---------- */
  function valoresIniciales(p, t, preset) {
    const e = datos.config().empresa || {};
    const v = { fecha: h.hoy(), lugar: 'Ciudad Autónoma de Buenos Aires' };
    if (t.id === 'contrato') Object.assign(v, { fecha_inicio: p.ingreso, lugar_trabajo: e.domicilio || '' });
    if (t.id === 'intimacion') {
      const sin = datos.where('ausencias', (a) => a.personalId === p.id && !a.justificada).sort((a, b) => a.desde.localeCompare(b.desde)).slice(-5);
      Object.assign(v, { fechas_ausencia: sin.map((a) => (a.hasta && a.hasta !== a.desde ? `${h.fecha(a.desde)} al ${h.fecha(a.hasta)}` : h.fecha(a.desde))).join(', ').replace(/, ([^,]*)$/, ' y $1'), plazo_horas: 48 });
    }
    if (t.id === 'suspension') Object.assign(v, { dias: 1, desde: calc.fechas.sumarDias(h.hoy(), 1) });
    if (t.campos.some((c) => c.name === 'fecha_hechos')) v.fecha_hechos = h.hoy();
    return Object.assign(v, preset || {});
  }

  function generar(pid, plantillaId, preset = {}, alGuardar) {
    const p = datos.get('personal', pid);
    const lista = rrhh.plantillas(datos.db);
    const t = lista.find((x) => x.id === plantillaId) || lista[0];
    const v = valoresIniciales(p, t, preset);
    const campos = [{ name: 'fecha', label: 'Fecha del documento', type: 'date', required: true }, { name: 'lugar', label: 'Lugar' }].concat(t.campos);
    const selector = `<label class="field span-2"><span class="label">Plantilla</span><select class="select" data-plantilla>${lista.map((x) => `<option value="${x.id}"${x.id === t.id ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select><span class="hint">${esc(t.descripcion || '')}</span></label>`;
    ui.modal({
      title: `${t.nombre} · ${p.apellido}, ${p.nombre}`,
      sub: 'Completá los datos: el documento se arma solo a la derecha. Revisalo antes de imprimirlo y hacerlo firmar.',
      size: 'wide',
      body: `<div class="gen-legal"><div class="gen-form">${selector}${ui.form(campos, v)}</div><div class="gen-vista"><div class="doc-hoja" id="gen-vista">${documentoHtml(p, armar(p, t, v))}</div></div></div>`,
      footLeft: `<button type="button" class="btn btn-sm" data-maction="imprimir">${icon('printer', 'i-sm')} Imprimir</button>`,
      submitLabel: puede() ? 'Guardar en el legajo' : 'Cerrar',
      onMount(d, form) {
        const actualizar = () => { document.getElementById('gen-vista').innerHTML = documentoHtml(p, armar(p, t, ui.read(form))); };
        form.addEventListener('input', actualizar);
        form.addEventListener('change', (e) => {
          if (e.target.matches('[data-plantilla]')) generar(pid, e.target.value, {}, alGuardar);
          else actualizar();
        });
      },
      onAction: { imprimir: () => imprimir(document.getElementById('gen-vista').innerHTML) },
      onSubmit(val) {
        if (!puede()) return undefined;
        delete val[''];
        const doc = armar(p, t, val);
        if (t.id === 'suspension') {
          const total = peorAnio(pid, val.desde, val.dias);
          if (total > 30) { ui.toast(`Con esta suspensión llegaría a ${total} días en un año. La ley permite hasta 30 (art. 220 LCT).`, 'warn'); return false; }
        }
        const dias = Number(val.dias) || null;
        const hasta = val.desde && dias ? calc.fechas.sumarDias(val.desde, dias - 1) : null;
        const reg = datos.insert('legales', {
          personalId: pid, clase: t.clase, tipo: t.tipo, plantillaId: t.id, fecha: val.fecha, valores: val,
          titulo: doc.titulo, parrafos: doc.parrafos, motivo: val.hechos || val.medida || val.fechas_ausencia || '', dias, desde: val.desde || null, hasta,
          firma: 'Pendiente', archivoId: null
        }, 'leg');
        if (t.clase === 'medida') {
          const novedades = (p.novedades || []).concat({ fecha: val.fecha, tipo: TIPOS_NOVEDAD[t.tipo] || 'Otra', detalle: `${t.nombre}${val.hechos ? `: ${String(val.hechos).slice(0, 120)}` : ''}` });
          datos.update('personal', pid, { novedades });
        }
        ui.toast(`${t.nombre} guardado en el legajo. Imprimilo, hacelo firmar y subí la constancia.`);
        if (alGuardar) alGuardar(reg);
        return undefined;
      }
    });
  }

  /** Ver o reimprimir un documento ya emitido (tal como se emitió). */
  function ver(id) {
    const r = datos.get('legales', id);
    const p = datos.get('personal', r.personalId);
    const ctx = rrhh.contexto(datos.db, p, r.valores || {});
    let contenido = { titulo: r.titulo, parrafos: r.parrafos };
    if (!r.parrafos) { const t = rrhh.plantilla(datos.db, r.plantillaId); if (t) contenido = rrhh.completar(t, ctx); }
    const html = documentoHtml(p, Object.assign({ clase: r.clase, ctx }, contenido));
    ui.modal({
      title: `${r.tipo} · ${h.fecha(r.fecha)}`,
      size: 'wide',
      noFooter: true,
      body: `<div class="doc-hoja">${html}</div><div class="row mt"><button type="button" class="btn btn-sm btn-primary" data-maction="imprimir">${icon('printer', 'i-sm')} Imprimir</button>${docDe(r.archivoId) ? `<button type="button" class="btn btn-sm" data-maction="constancia">${icon('image', 'i-sm')} Ver la constancia firmada</button>` : ''}</div>`,
      onAction: { imprimir: () => imprimir(html), constancia: () => h.verDocumento(docDe(r.archivoId), { titulo: 'Constancia firmada' }).catch((e) => ui.toast(e.message, 'warn')) }
    });
  }

  /* ---------- Telegramas y cartas documento ---------- */
  function comunicacion(pid, id) {
    if (!puede()) return;
    const r = id ? datos.get('legales', id) : null;
    const previas = registrosDe(pid).filter((x) => x.clase === 'comunicacion' && x.id !== id);
    ui.modal({
      title: r ? 'Editar telegrama o carta documento' : 'Registrar telegrama o carta documento',
      sub: 'Cargá lo que se envió o se recibió. Después podés subir la foto o el escaneo de la pieza.',
      size: 'wide',
      body: ui.form([
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'sentido', label: 'Sentido', type: 'select', options: [{ value: 'recibido', label: 'Recibido de la persona' }, { value: 'enviado', label: 'Enviado por la Empresa' }] },
        { name: 'medio', label: 'Medio', type: 'select', options: MEDIOS },
        { name: 'numero', label: 'N.º de pieza / carta documento' },
        { name: 'asunto', label: 'Asunto', type: 'select', options: ASUNTOS },
        { name: 'estado', label: 'Estado', type: 'select', options: ESTADOS },
        { name: 'plazo', label: 'Plazo para responder (si corre)', type: 'date' },
        { name: 'respondeA', label: 'Responde a', type: 'select', options: [{ value: '', label: '—' }].concat(previas.map((x) => ({ value: x.id, label: `${h.fecha(x.fecha)} · ${x.asunto} (${x.sentido === 'enviado' ? 'enviado' : 'recibido'})` }))) },
        { name: 'resumen', label: 'Texto o resumen', type: 'textarea', span: 2, required: true, hint: 'Copiá el texto de la pieza o lo esencial: qué intima, qué responde, qué plazos menciona.' }
      ], Object.assign({ fecha: h.hoy(), sentido: 'recibido', medio: MEDIOS[0], asunto: 'Intimación', estado: 'Recibido' }, r || {})),
      onSubmit(val) {
        if (val.sentido === 'enviado' && val.estado === 'Recibido') val.estado = 'Enviado';
        if (r) datos.update('legales', r.id, val);
        else datos.insert('legales', Object.assign({ personalId: pid, clase: 'comunicacion', archivoId: null }, val), 'leg');
        ui.toast(r ? 'Actualizado.' : 'Registrado en el legajo.');
        return undefined;
      }
    });
  }

  /* ---------- Pestaña «Legales» del legajo ---------- */
  function seccion(p) {
    const editar = puede();
    const regs = registrosDe(p.id);
    const coms = regs.filter((r) => r.clase === 'comunicacion').sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const medidas = regs.filter((r) => r.clase !== 'comunicacion');
    const hoy = h.hoy();
    const anio = hoy.slice(0, 4);
    const susp = diasSuspension(p.id, hoy);
    const abiertos = coms.filter((c) => c.plazo && c.plazo >= hoy && !['Respondido'].includes(c.estado));
    const archivo = (r, cat) => {
      const d = docDe(r.archivoId);
      if (d) return `<button type="button" class="foto-chip" data-action="legal-archivo" data-id="${r.id}">${icon(/pdf/.test(d.tipo || '') ? 'contract' : 'image', 'i-sm')} ${r.clase === 'comunicacion' ? 'Ver la pieza' : 'Ver firmada'}</button>`;
      return editar ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} ${r.clase === 'comunicacion' ? 'Subir la pieza' : 'Subir firmada'}<input type="file" hidden data-legal-archivo="${r.id}" data-cat="${cat}" accept="image/*,application/pdf"></label>` : '<span class="muted small">Sin copia</span>';
    };
    const plantillasChips = rrhh.plantillas(datos.db).filter((t) => t.clase !== 'contrato').map((t) => `<button type="button" class="chip-plantilla" data-action="legal-generar" data-plantilla="${t.id}">${icon('contract', 'i-sm')} ${esc(t.nombre)}</button>`).join('');
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: `Sanciones ${anio}`, value: h.num(medidas.filter((r) => r.clase === 'medida' && String(r.fecha).startsWith(anio)).length), hint: 'Llamados de atención, apercibimientos, suspensiones', ic: 'alert' })}
        ${ui.kpi({ label: 'Días de suspensión (12 meses)', value: `${susp} / 30`, hint: 'Máximo legal en un año (LCT, art. 220)', ic: 'calendar-x', tone: susp >= 20 ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Telegramas y cartas', value: h.num(coms.length), hint: `${coms.filter((c) => c.sentido === 'recibido').length} recibidos · ${coms.filter((c) => c.sentido === 'enviado').length} enviados`, ic: 'mail' })}
        ${ui.kpi({ label: 'Plazos abiertos', value: h.num(abiertos.length), hint: abiertos.length ? `Vence el ${h.fecha(abiertos.map((c) => c.plazo).sort()[0])}` : 'Nada pendiente', ic: 'clock', tone: abiertos.length ? 'magenta' : '' })}
      </div>
      ${editar ? `<div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon('contract', 'i-sm')} Plantillas</h3><span class="muted small">Se completan con los datos del legajo</span></div><div class="chips-plantillas">${plantillasChips}</div></div>` : ''}
      <div class="ficha-sec">
        <div class="ficha-head"><h3 class="ficha-title">${icon('mail', 'i-sm')} Intercambio de telegramas y cartas documento</h3>${editar ? `<button class="btn btn-xs" data-action="legal-com">${icon('plus', 'i-sm')} Registrar</button>` : ''}</div>
        ${coms.length ? `<div class="tg-hilo"><div class="tg-ejes"><span>${esc(p.nombre)} ${esc(p.apellido)}</span><span>La Empresa</span></div>${coms.map((c) => {
          const vencido = c.plazo && c.plazo < hoy && !['Respondido'].includes(c.estado);
          const resp = c.respondeA ? datos.get('legales', c.respondeA) : null;
          return `<div class="tg ${c.sentido === 'enviado' ? 'is-enviado' : 'is-recibido'}"><div class="tg-burbuja">
            <div class="tg-cab"><strong>${esc(c.asunto || '')}</strong><span class="muted small">${h.fecha(c.fecha)}</span></div>
            <div class="small muted">${esc(c.medio || '')}${c.numero ? ` · N.º ${esc(c.numero)}` : ''}${resp ? ` · responde a «${esc(resp.asunto)}» del ${h.fecha(resp.fecha)}` : ''}</div>
            <p class="small">${esc(c.resumen || '')}</p>
            <div class="tg-pie">${ui.badge(c.estado || '—', c.estado === 'Respondido' ? 'cyan' : c.estado === 'Sin respuesta' || c.estado === 'Devuelto' ? 'magenta' : 'outline')}${c.plazo ? ` ${ui.badge(`${vencido ? 'Plazo vencido' : 'Plazo'} ${h.fecha(c.plazo)}`, vencido ? 'magenta' : 'grad', vencido)}` : ''}<span class="grow"></span>${archivo(c, c.medio === 'Carta documento' ? 'Carta documento' : 'Telegrama')}${editar ? `<span class="tiny-btns">${ui.iconBtn('legal-com', 'edit', 'Editar', `data-id="${c.id}"`)}${ui.iconBtn('legal-borrar', 'trash', 'Eliminar', `data-id="${c.id}"`)}</span>` : ''}</div>
          </div></div>`;
        }).join('')}</div>` : '<p class="muted small">Sin telegramas ni cartas documento. Si hay un intercambio, registralo acá con su copia.</p>'}
      </div>
      <div class="ficha-sec">
        <div class="ficha-head"><h3 class="ficha-title">${icon('alert', 'i-sm')} Sanciones y notificaciones</h3>${editar ? `<button class="btn btn-xs" data-action="legal-generar">${icon('plus', 'i-sm')} Nueva desde plantilla</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Fecha', primary: true, cell: (r) => h.fecha(r.fecha) },
            { label: 'Tipo', cell: (r) => `${esc(r.tipo)}${r.motivo ? `<span class="sub-line">${esc(String(r.motivo).slice(0, 90))}${String(r.motivo).length > 90 ? '…' : ''}</span>` : ''}` },
            { label: 'Período', cell: (r) => (r.desde ? `${h.fecha(r.desde)}${r.hasta && r.hasta !== r.desde ? ` → ${h.fecha(r.hasta)}` : ''}<span class="sub-line">${r.dias ? `${r.dias} ${r.dias === 1 ? 'día' : 'días'}` : ''}</span>` : '<span class="muted">—</span>') },
            { label: 'Firma', cell: (r) => (editar ? `<select class="select sm" data-change="legal-firma" data-id="${r.id}" aria-label="Firma">${FIRMAS.map((f) => `<option${r.firma === f ? ' selected' : ''}>${f}</option>`).join('')}</select>` : ui.badge(r.firma || 'Pendiente', r.firma === 'Firmada' ? 'cyan' : r.firma === 'Se negó a firmar' ? 'magenta' : 'outline')) },
            { label: 'Documento', cell: (r) => `<span class="row" style="gap:6px"><button type="button" class="btn btn-xs" data-action="legal-ver" data-id="${r.id}">${icon('printer', 'i-sm')} Ver e imprimir</button>${archivo(r, r.clase === 'contrato' ? 'Contrato firmado' : 'Notificación firmada')}</span>` },
            { label: '', cls: 'right', mlabel: '', cell: (r) => (editar ? ui.iconBtn('legal-borrar', 'trash', 'Eliminar', `data-id="${r.id}"`) : '') }
          ],
          rows: medidas,
          empty: 'Sin sanciones ni notificaciones.',
          emptyIcon: 'contract'
        })}
      </div>
      <p class="muted small mt">${icon('info', 'i-sm')} Las sanciones se notifican por escrito, con la causa y el plazo (LCT, arts. 218 y 219); las suspensiones disciplinarias no pueden superar 30 días en un año (art. 220) y la persona puede cuestionarlas dentro de los 30 días (art. 67). Si se niega a firmar, se puede notificar por carta documento. Revisá cada caso con tu asesor legal.</p>`;
  }

  async function subirArchivo(id, file, categoria) {
    const r = datos.get('legales', id);
    try {
      const f = await h.redimensionarImagen(file, { max: 2400 });
      const d = await datos.subirArchivo(f, { entidad: 'legal', entidadId: r.personalId, categoria });
      const viejo = docDe(r.archivoId);
      datos.update('legales', id, Object.assign({ archivoId: d.id }, r.clase !== 'comunicacion' && r.firma === 'Pendiente' ? { firma: 'Firmada' } : {}));
      if (viejo) datos.eliminarArchivo(viejo).catch(() => {});
      ui.toast('Copia guardada en el legajo.');
    } catch (e) { ui.toast(e.message, 'warn'); }
  }

  SALUD.legales = {
    generar, ver, comunicacion, seccion, imprimir, documentoHtml, diasSuspension, registrosDe,
    montar() {
      document.querySelectorAll('#view input[data-legal-archivo]').forEach((inp) => inp.addEventListener('change', () => {
        if (inp.files.length) subirArchivo(inp.dataset.legalArchivo, inp.files[0], inp.dataset.cat || 'Otro');
      }));
    },
    acciones: {
      'legal-generar': (el, e, ctx) => generar(ctx.sub, el.dataset.plantilla || 'apercibimiento'),
      'legal-ver': (el) => ver(el.dataset.id),
      'legal-com': (el, e, ctx) => comunicacion(ctx.sub, el.dataset.id || null),
      'legal-archivo': (el) => { const r = datos.get('legales', el.dataset.id); h.verDocumento(docDe(r.archivoId), { titulo: r.clase === 'comunicacion' ? `${r.medio} · ${h.fecha(r.fecha)}` : `${r.tipo} firmada` }).catch((ex) => ui.toast(ex.message, 'warn')); },
      'legal-borrar': async (el) => {
        const r = datos.get('legales', el.dataset.id);
        if (!(await ui.confirm({ title: 'Eliminar del legajo', message: `Se eliminará «${r.tipo || r.asunto}» del ${h.fecha(r.fecha)}${docDe(r.archivoId) ? ' y su copia escaneada' : ''}.`, confirmLabel: 'Eliminar', danger: true }))) return;
        datos.remove('legales', r.id);
        if (docDe(r.archivoId)) datos.eliminarArchivo(docDe(r.archivoId)).catch(() => {});
      }
    },
    cambios: {
      'legal-firma': (el) => datos.update('legales', el.dataset.id, { firma: el.value, notificada: el.value === 'Pendiente' ? null : h.hoy() })
    }
  };
})(window);
