/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Convenios y plantillas
   · Convenios colectivos (Sanidad FATSA y otros): categorías y básicos,
     escala de vacaciones, licencias especiales, período de prueba y notas.
     Los de base se pueden ajustar y restaurar; se pueden agregar otros.
   · Plantillas legales: el texto de cada documento, con campos {{así}}
     que se completan con los datos del legajo.
   Los modifican Recursos humanos y Dirección.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, rrhh } = SALUD;
  const esc = h.esc;
  const puede = () => datos.escribe('convenios');

  const personasCon = (id) => datos.all('personal').filter((p) => !p.egreso && (rrhh.convenioDe(datos.db, p) || {}).id === id);

  /* ---------- Convenios ---------- */
  const aLineas = {
    categorias: (c) => (c.categorias || []).map((x) => `${x.nombre} | ${x.basico || 0}`).join('\n'),
    vacaciones: (c) => (c.vacaciones || []).map((x) => `${x.desdeAnios} | ${x.dias}`).join('\n'),
    licencias: (c) => (c.licencias || []).map((x) => `${x.tipo} | ${x.dias} | ${x.nota || ''}`).join('\n')
  };
  const partes = (txt) => String(txt || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]);
  const numero = (s) => Number(String(s || '0').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) || 0;

  function editarConvenio(id, duplicar = false) {
    const c = id ? rrhh.convenios(datos.db).find((x) => x.id === id) : null;
    const v = Object.assign({}, c || { nombre: '', codigo: '', sindicato: '', ambito: '', mesesPrueba: 6, antiguedad: '', notas: '' }, {
      categorias: c ? aLineas.categorias(c) : '', vacaciones: aLineas.vacaciones(c || { vacaciones: rrhh.LCT_VACACIONES }), licencias: aLineas.licencias(c || { licencias: rrhh.LCT_LICENCIAS })
    });
    if (duplicar) v.nombre = `${c.nombre} (copia)`;
    ui.modal({
      title: duplicar ? 'Nuevo convenio a partir de este' : c ? `Editar ${c.nombre}` : 'Nuevo convenio',
      sub: 'Una línea por dato, con las columnas separadas por «|». Los básicos van sin el signo $.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'codigo', label: 'Número (CCT)', placeholder: 'CCT 122/75' },
        { name: 'sindicato', label: 'Sindicato / federación' },
        { name: 'mesesPrueba', label: 'Período de prueba (meses)', type: 'number', min: 1, max: 12, hint: 'Ley: 6 meses; el convenio puede ampliarlo en ciertos casos (art. 92 bis LCT).' },
        { name: 'ambito', label: 'A quién se aplica', type: 'textarea', span: 2 },
        { name: 'categorias', label: 'Categorías · «Nombre | básico mensual»', type: 'textarea', span: 2, attrs: 'rows="8" style="font-family:var(--font-mono);font-size:13px"' },
        { name: 'vacaciones', label: 'Vacaciones · «desde años de antigüedad | días»', type: 'textarea', attrs: 'rows="5" style="font-family:var(--font-mono);font-size:13px"' },
        { name: 'licencias', label: 'Licencias especiales · «tipo | días | nota»', type: 'textarea', attrs: 'rows="5" style="font-family:var(--font-mono);font-size:13px"' },
        { name: 'antiguedad', label: 'Adicional por antigüedad', span: 2, placeholder: 'Por ejemplo: 1 % del básico por año de antigüedad' },
        { name: 'notas', label: 'Notas', type: 'textarea', span: 2 },
        { name: 'fuente', label: 'Dónde consultar el texto vigente', span: 2, placeholder: 'https://…' }
      ], v),
      onSubmit(val) {
        const rec = {
          nombre: val.nombre, codigo: val.codigo, sindicato: val.sindicato, ambito: val.ambito, mesesPrueba: Number(val.mesesPrueba) || 6, antiguedad: val.antiguedad, notas: val.notas, fuente: val.fuente,
          categorias: partes(val.categorias).map(([nombre, basico]) => ({ nombre, basico: numero(basico) })),
          vacaciones: partes(val.vacaciones).map(([a, d]) => ({ desdeAnios: Number(a) || 0, dias: Number(d) || 0 })).filter((x) => x.dias).sort((a, b) => a.desdeAnios - b.desdeAnios),
          licencias: partes(val.licencias).map(([tipo, dias, nota]) => ({ tipo, dias: Number(dias) || 0, nota: nota || '' }))
        };
        if (!rec.vacaciones.length) { ui.toast('Cargá al menos un tramo de vacaciones (por ejemplo «0 | 14»).', 'warn'); return false; }
        if (c && !duplicar) {
          if (datos.get('convenios', c.id)) datos.update('convenios', c.id, rec); else datos.insert('convenios', Object.assign({ id: c.id }, rec));
          ui.toast('Convenio actualizado: los legajos y el calendario de vacaciones ya usan los nuevos valores.');
        } else {
          const n = datos.insert('convenios', Object.assign({ id: `conv-${util.slug(val.nombre) || util.uid('c')}` }, rec));
          ui.toast('Convenio creado.');
          root.location.hash = `#convenios-${n.id}`;
        }
        return undefined;
      }
    });
  }

  function vistaConvenios(sel) {
    const lista = rrhh.convenios(datos.db);
    const c = lista.find((x) => x.id === sel) || lista[0];
    const editado = c && c.base && datos.get('convenios', c.id);
    const tabla = (cab, filas) => `<div class="table-wrap"><table class="tbl"><thead><tr>${cab.map((x) => `<th${x.num ? ' class="num"' : ''}>${esc(x.t)}</th>`).join('')}</tr></thead><tbody>${filas || `<tr><td colspan="${cab.length}" class="muted small">Sin datos.</td></tr>`}</tbody></table></div>`;
    return `<div class="conv-layout">
      <nav class="conv-lista" aria-label="Convenios">${lista.map((x) => `<a class="conv-item${x.id === c.id ? ' is-on' : ''}" href="#convenios-${esc(x.id)}"><strong>${esc(x.nombre)}</strong><span>${esc(x.sindicato || '')}${x.sindicato ? ' · ' : ''}${personasCon(x.id).length} personas</span></a>`).join('')}
        ${puede() ? `<button class="btn btn-sm mt" data-action="nuevo-convenio">${icon('plus', 'i-sm')} Nuevo convenio</button>` : ''}</nav>
      <div class="conv-detalle">
        <div class="ficha-sec">
          <div class="ficha-head"><div><h2 class="conv-titulo">${esc(c.nombre)}</h2><p class="muted small">${esc([c.codigo, c.sindicato].filter(Boolean).join(' · '))}${editado ? ` · ${ui.badge('Ajustado', 'grad')}` : c.base ? ` · ${ui.badge('Valores base', 'outline')}` : ''}</p></div>
            ${puede() ? `<span class="row" style="gap:6px"><button class="btn btn-sm btn-primary" data-action="editar-convenio" data-id="${esc(c.id)}">${icon('edit', 'i-sm')} Editar</button><button class="btn btn-sm" data-action="duplicar-convenio" data-id="${esc(c.id)}">${icon('copy', 'i-sm')} Duplicar</button>${editado ? `<button class="btn btn-sm btn-ghost" data-action="restaurar-convenio" data-id="${esc(c.id)}">${icon('refresh', 'i-sm')} Volver a los valores base</button>` : ''}${!c.base ? `<button class="btn btn-sm btn-ghost" data-action="borrar-convenio" data-id="${esc(c.id)}">${icon('trash', 'i-sm')} Eliminar</button>` : ''}</span>` : ''}</div>
          ${c.ambito ? `<p class="small">${esc(c.ambito)}</p>` : ''}
          ${c.notas ? `<div class="note mt">${icon('info', 'i-sm')}<div>${esc(c.notas)}${c.fuente ? ` <a class="link" href="${esc(c.fuente)}" target="_blank" rel="noopener">Texto y escalas vigentes</a>` : ''}</div></div>` : ''}
        </div>
        <div class="grid grid-2">
          <div class="ficha-sec"><h3 class="ficha-title">${icon('briefcase', 'i-sm')} Categorías y básicos</h3>${tabla([{ t: 'Categoría' }, { t: 'Básico mensual', num: true }, { t: 'Personas', num: true }], (c.categorias || []).map((x) => `<tr><td>${esc(x.nombre)}</td><td class="num">${x.basico ? h.plata(x.basico) : '<span class="muted">Sin cargar</span>'}</td><td class="num">${personasCon(c.id).filter((p) => p.categoria === x.nombre).length || '—'}</td></tr>`).join(''))}</div>
          <div>
            <div class="ficha-sec"><h3 class="ficha-title">${icon('calendar', 'i-sm')} Vacaciones</h3>${tabla([{ t: 'Antigüedad' }, { t: 'Días corridos', num: true }], (c.vacaciones || []).map((x, i, a) => `<tr><td>${a[i + 1] ? `De ${x.desdeAnios} a ${a[i + 1].desdeAnios} años` : `Más de ${x.desdeAnios} años`}</td><td class="num">${x.dias}</td></tr>`).join(''))}</div>
            <div class="ficha-sec"><h3 class="ficha-title">${icon('contract', 'i-sm')} Licencias especiales</h3>${tabla([{ t: 'Licencia' }, { t: 'Días', num: true }], (c.licencias || []).map((x) => `<tr><td>${esc(x.tipo)}${x.nota ? `<span class="sub-line">${esc(x.nota)}</span>` : ''}</td><td class="num">${x.dias}</td></tr>`).join(''))}</div>
            <div class="ficha-sec"><h3 class="ficha-title">${icon('clock', 'i-sm')} Otros</h3><dl class="kv"><dt>Período de prueba</dt><dd>${c.mesesPrueba || 6} meses</dd><dt>Adicional por antigüedad</dt><dd>${c.antiguedad ? esc(c.antiguedad) : '<span class="muted">Sin cargar</span>'}</dd></dl></div>
          </div>
        </div>
      </div>
    </div>`;
  }

  /* ---------- Plantillas ---------- */
  function editarPlantilla(id) {
    const t = id ? rrhh.plantilla(datos.db, id) : null;
    const campos = rrhh.CAMPOS_COMUNES.concat(((t && t.campos) || [{ name: 'hechos' }]).map((c) => c.name)).concat(t && /suspension|vacaciones/.test(t.id) ? ['hasta', 'reintegro', 'dias_texto'] : []);
    ui.modal({
      title: t ? `Editar plantilla · ${t.nombre}` : 'Nueva plantilla',
      sub: 'Escribí el texto como en un documento. Los datos entre llaves dobles se completan solos con el legajo; dejá una línea en blanco entre párrafos.',
      size: 'wide',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'titulo', label: 'Título del documento', required: true },
        { name: 'tipo', label: 'Tipo', type: 'select', options: ['Llamado de atención', 'Apercibimiento', 'Suspensión', 'Sanción', 'Intimación', 'Notificación de vacaciones', 'Contrato', 'Otra notificación'], attrs: t && t.base ? 'disabled' : '' },
        { name: 'descripcion', label: 'Para qué sirve' },
        { name: 'cuerpo', label: 'Texto', type: 'textarea', span: 2, required: true, attrs: 'rows="16"' },
        { type: 'html', span: 2, html: `<div class="campos-ayuda"><span class="label">Datos disponibles</span><div>${campos.map((c) => `<code>{{${c}}}</code>`).join(' ')}</div></div>` }
      ], t || { tipo: 'Otra notificación', cuerpo: 'Por medio de la presente le comunicamos {{hechos}}.\n\nQueda usted debidamente notificado/a.' }),
      onSubmit(val) {
        if (t) {
          const patch = { nombre: val.nombre, titulo: val.titulo, descripcion: val.descripcion, cuerpo: val.cuerpo };
          if (!t.base && val.tipo) patch.tipo = val.tipo;
          if (datos.get('plantillas', t.id)) datos.update('plantillas', t.id, patch); else datos.insert('plantillas', Object.assign({ id: t.id }, patch));
        } else {
          const clase = ['Llamado de atención', 'Apercibimiento', 'Suspensión', 'Sanción'].includes(val.tipo) ? 'medida' : val.tipo === 'Contrato' ? 'contrato' : 'notificacion';
          datos.insert('plantillas', { id: `pl-${util.slug(val.nombre) || util.uid('p')}`, nombre: val.nombre, titulo: val.titulo, tipo: val.tipo, clase, descripcion: val.descripcion, cuerpo: val.cuerpo });
        }
        ui.toast('Plantilla guardada.');
        return undefined;
      }
    });
  }

  function vistaPlantillas() {
    const lista = rrhh.plantillas(datos.db);
    const ejemplo = datos.all('personal').find((p) => !p.egreso);
    return `<div class="toolbar"><span class="muted small">Se usan desde la pestaña Legales de cada legajo (y la del contrato, desde Ingreso y contratación).</span><span class="grow"></span>${puede() ? `<button class="btn btn-sm btn-primary" data-action="nueva-plantilla">${icon('plus', 'i-sm')} Nueva plantilla</button>` : ''}</div>
      <div class="plantillas">${lista.map((t) => `<div class="plantilla">
        <div class="plantilla-cab"><strong>${esc(t.nombre)}</strong>${datos.get('plantillas', t.id) && t.base ? ui.badge('Ajustada', 'grad') : t.base ? '' : ui.badge('Propia', 'cyan')}</div>
        <p class="small muted">${esc(t.descripcion || '')}</p>
        <p class="plantilla-texto">${esc(String(t.cuerpo).slice(0, 220))}…</p>
        <div class="row" style="gap:6px">${ejemplo ? `<button class="btn btn-xs" data-action="ver-plantilla" data-id="${esc(t.id)}">${icon('eye', 'i-sm')} Vista previa</button>` : ''}${puede() ? `<button class="btn btn-xs" data-action="editar-plantilla" data-id="${esc(t.id)}">${icon('edit', 'i-sm')} Editar</button>${datos.get('plantillas', t.id) ? `<button class="btn btn-xs btn-ghost" data-action="restaurar-plantilla" data-id="${esc(t.id)}">${icon(t.base ? 'refresh' : 'trash', 'i-sm')} ${t.base ? 'Volver al original' : 'Eliminar'}</button>` : ''}` : ''}</div>
      </div>`).join('')}</div>
      <p class="muted small mt">${icon('info', 'i-sm')} Son modelos orientativos basados en la Ley de Contrato de Trabajo. Revisalos con tu asesor legal y ajustalos al convenio y a la política de la empresa.</p>`;
  }

  SALUD.vistas.convenios = {
    titulo: 'Convenios y plantillas',
    modulo: 'personal',
    render(ctx) {
      const st = ctx.state;
      if (ctx.sub) { st.tab = 'convenios'; st.conv = ctx.sub; }
      const tab = st.tab || 'convenios';
      return `${h.pagina({ titulo: 'Convenios y plantillas', sub: `Convenio de Sanidad y los demás que use la empresa, y los modelos de documentos legales.${puede() ? '' : ' Los modifican Recursos humanos y Dirección.'}` })}
        ${ui.tabs([{ id: 'convenios', label: 'Convenios colectivos', href: '#convenios' }, { id: 'plantillas', label: 'Plantillas legales', href: '#convenios' }], tab)}
        ${tab === 'plantillas' ? vistaPlantillas() : vistaConvenios(st.conv)}`;
    },
    montar(ctx) {
      document.querySelectorAll('#view .tabs .tab').forEach((a, i) => a.addEventListener('click', (e) => { e.preventDefault(); ctx.state.tab = i ? 'plantillas' : 'convenios'; if (i && ctx.sub) root.location.hash = '#convenios'; ctx.render(); }));
    },
    acciones: {
      'nuevo-convenio': () => editarConvenio(null),
      'editar-convenio': (el) => editarConvenio(el.dataset.id),
      'duplicar-convenio': (el) => editarConvenio(el.dataset.id, true),
      'restaurar-convenio': async (el) => {
        if (!(await ui.confirm({ title: 'Volver a los valores base', message: 'Se descartan los cambios hechos a este convenio (categorías, básicos, vacaciones y licencias).', confirmLabel: 'Volver a los valores base', danger: true }))) return;
        datos.remove('convenios', el.dataset.id);
      },
      'borrar-convenio': async (el) => {
        const n = personasCon(el.dataset.id).length;
        if (n) return ui.toast(`Hay ${n} personas con este convenio: cambiales el convenio antes de eliminarlo.`, 'warn');
        if (!(await ui.confirm({ title: 'Eliminar convenio', message: 'El convenio se eliminará.', confirmLabel: 'Eliminar', danger: true }))) return;
        datos.remove('convenios', el.dataset.id);
        root.location.hash = '#convenios';
      },
      'nueva-plantilla': () => editarPlantilla(null),
      'editar-plantilla': (el) => editarPlantilla(el.dataset.id),
      'restaurar-plantilla': async (el) => {
        const t = rrhh.plantilla(datos.db, el.dataset.id);
        if (!(await ui.confirm({ title: t.base ? 'Volver al texto original' : 'Eliminar plantilla', message: t.base ? 'Se descartan los cambios al texto de esta plantilla.' : 'La plantilla se eliminará. Los documentos ya emitidos no cambian.', confirmLabel: t.base ? 'Volver al original' : 'Eliminar', danger: true }))) return;
        datos.remove('plantillas', t.id);
      },
      'ver-plantilla': (el) => {
        const t = rrhh.plantilla(datos.db, el.dataset.id);
        const p = datos.all('personal').find((x) => !x.egreso);
        const ctx = rrhh.contexto(datos.db, p, { fecha: h.hoy(), hechos: '(acá van los hechos)', fecha_hechos: h.hoy(), dias: 1, desde: h.hoy(), medida: '(acá va la sanción)', fechas_ausencia: '(acá van las fechas)', plazo_horas: 48, periodo: h.hoy().slice(0, 4), fecha_inicio: p.ingreso, lugar_trabajo: (datos.config().empresa || {}).domicilio });
        const html = SALUD.legales.documentoHtml(p, Object.assign({ clase: t.clase, ctx }, rrhh.completar(t, ctx)));
        ui.modal({ title: `Vista previa · ${t.nombre}`, sub: `Con los datos de ${p.nombre} ${p.apellido}, de ejemplo.`, size: 'wide', noFooter: true, body: `<div class="doc-hoja">${html}</div>` });
      }
    }
  };
})(window);
