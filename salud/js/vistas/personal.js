/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Legajos del personal
   Padrón y legajo completo de cada persona: datos personales, contratación,
   remuneración y costo, grupo familiar, matrícula profesional, licencias y
   vacaciones (LCT, art. 150), recibos de haberes con su PDF, documentación
   adjunta e historial de novedades.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, modelo } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};
  const L = modelo.LISTAS;

  const activo = (p, hoy = h.hoy()) => !p.egreso || p.egreso > hoy;
  const enLicencia = (p, hoy = h.hoy()) => (p.licencias || []).find((l) => l.desde <= hoy && (l.hasta || l.desde) >= hoy);
  const esPrestador = (p) => /monotributo|honorarios/i.test(p.modalidad || '');

  function proximoLegajo() {
    const n = Math.max(0, ...datos.all('personal').map((p) => Number(String(p.legajo || '').replace(/\D/g, '')) || 0)) + 1;
    return `LP-${String(n).padStart(4, '0')}`;
  }

  /* ---------- Alta y edición del legajo ---------- */
  SALUD.forms.legajo = function (id) {
    const p = id ? datos.get('personal', id) : null;
    const v = Object.assign({ legajo: proximoLegajo(), nacionalidad: 'Argentina', estadoCivil: 'Soltero/a', sexo: 'F', area: 'general', modalidad: L.modalidades[0], convenio: L.convenios[0], cargaHoraria: 40, ingreso: h.hoy() }, p || {});
    ui.modal({
      title: p ? `Editar legajo ${p.legajo}` : 'Nuevo legajo',
      sub: 'Los datos personales del legajo solo los ven Dirección, Contabilidad y RR. HH.',
      size: 'wide',
      body: ui.form([
        { type: 'section', label: 'Datos personales' },
        { name: 'legajo', label: 'N.º de legajo', required: true },
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'apellido', label: 'Apellido', required: true },
        { name: 'dni', label: 'DNI', attrs: 'inputmode="numeric"' },
        { name: 'cuil', label: 'CUIL', attrs: 'data-validate="cuit" inputmode="numeric"', placeholder: '27-12345678-9' },
        { name: 'nacimiento', label: 'Fecha de nacimiento', type: 'date' },
        { name: 'sexo', label: 'Sexo', type: 'select', options: [{ value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'No binario / X' }] },
        { name: 'estadoCivil', label: 'Estado civil', type: 'select', options: ['Soltero/a', 'Casado/a', 'Unión convivencial', 'Divorciado/a', 'Viudo/a'] },
        { name: 'nacionalidad', label: 'Nacionalidad' },
        { name: 'telefono', label: 'Teléfono' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'domicilio', label: 'Domicilio' },
        { name: 'localidad', label: 'Localidad' },
        { type: 'section', label: 'Contacto de emergencia' },
        { name: 'emergenciaNombre', label: 'Nombre' },
        { name: 'emergenciaVinculo', label: 'Vínculo' },
        { name: 'emergenciaTelefono', label: 'Teléfono' },
        { type: 'section', label: 'Contratación' },
        { name: 'puesto', label: 'Puesto', required: true },
        { name: 'area', label: 'Área / unidad de negocio', type: 'select', options: h.op.unidades() },
        { name: 'modalidad', label: 'Modalidad de contratación', type: 'select', options: L.modalidades },
        { name: 'convenio', label: 'Convenio colectivo', type: 'select', options: L.convenios },
        { name: 'categoria', label: 'Categoría' },
        { name: 'cargaHoraria', label: 'Carga horaria semanal (h)', type: 'number', min: 1, max: 60 },
        { name: 'ingreso', label: 'Fecha de ingreso', type: 'date', required: true },
        { name: 'egreso', label: 'Fecha de egreso', type: 'date', hint: 'Completar solo si dejó de trabajar en la empresa.' },
        { name: 'motivoEgreso', label: 'Motivo del egreso', type: 'select', options: ['', 'Renuncia', 'Despido sin causa', 'Despido con causa', 'Mutuo acuerdo', 'Fin de contrato', 'Jubilación', 'Fallecimiento', 'Otro'] },
        { type: 'section', label: 'Remuneración y cobro' },
        { name: 'basico', label: 'Remuneración bruta mensual ($)', type: 'number', step: '0.01', min: 0, hint: 'Para prestadores: honorario mensual.' },
        { name: 'noRemunerativo', label: 'Sumas no remunerativas ($)', type: 'number', step: '0.01', min: 0 },
        { name: 'obraSocial', label: 'Obra social' },
        { name: 'banco', label: 'Banco de acreditación' },
        { name: 'cbu', label: 'CBU / CVU', maxlength: 22 },
        { type: 'section', label: 'Formación y matrícula' },
        { name: 'titulo', label: 'Título / formación', span: 2 },
        { name: 'matricula', label: 'Matrícula profesional', placeholder: 'MN 12.345 / MP 3.456' },
        { name: 'matriculaVence', label: 'Vencimiento de la matrícula', type: 'date' },
        { name: 'notas', label: 'Observaciones', type: 'textarea', span: 2 }
      ], v),
      onSubmit(val) {
        if (datos.all('personal').some((x) => x.id !== (p && p.id) && x.legajo === val.legajo)) { ui.toast('Ese número de legajo ya existe.', 'warn'); return false; }
        if (val.dni && datos.all('personal').some((x) => x.id !== (p && p.id) && x.dni && x.dni.replace(/\D/g, '') === val.dni.replace(/\D/g, ''))) { ui.toast('Ya hay un legajo con ese DNI.', 'warn'); return false; }
        const rec = Object.assign({}, val, { cuil: String(val.cuil || '').replace(/\D/g, ''), basico: util.round2(val.basico || 0), noRemunerativo: util.round2(val.noRemunerativo || 0) });
        if (p) {
          const novedades = (p.novedades || []).slice();
          if (Number(p.basico) !== rec.basico && rec.basico) novedades.push({ fecha: h.hoy(), tipo: 'Aumento', detalle: `Remuneración de ${h.$(p.basico)} a ${h.$(rec.basico)}` });
          if (p.puesto !== rec.puesto) novedades.push({ fecha: h.hoy(), tipo: 'Cambio de puesto', detalle: `${p.puesto || '—'} → ${rec.puesto}` });
          if (!p.egreso && rec.egreso) novedades.push({ fecha: rec.egreso, tipo: 'Baja', detalle: rec.motivoEgreso || '' });
          datos.update('personal', p.id, Object.assign(rec, { novedades }));
          ui.toast('Legajo actualizado.');
        } else {
          const n = datos.insert('personal', Object.assign(rec, { familia: [], licencias: [], novedades: [{ fecha: rec.ingreso, tipo: 'Alta', detalle: `Ingreso como ${rec.puesto}` }] }), 'per');
          ui.toast('Legajo creado.');
          root.location.hash = `#personal-${n.id}`;
        }
        return undefined;
      }
    });
  };

  /* ---------- Sub-registros del legajo ---------- */
  function editarLista(pid, campo, idx, campos, titulo, valores = {}) {
    const p = datos.get('personal', pid);
    const lista = (p[campo] || []).slice();
    const actual = idx != null ? lista[idx] : null;
    ui.modal({
      title: actual ? `Editar ${titulo}` : `Agregar ${titulo}`,
      body: ui.form(campos, Object.assign({}, valores, actual || {})),
      onSubmit(val) {
        if (campo === 'licencias') {
          if (val.hasta && val.hasta < val.desde) { ui.toast('La fecha de fin es anterior al inicio.', 'warn'); return false; }
          val.dias = val.dias || (calc.fechas.dias(val.desde, val.hasta || val.desde) + 1);
        }
        if (actual) lista[idx] = val; else lista.push(val);
        lista.sort((a, b) => String(a.desde || a.fecha || a.nacimiento || '').localeCompare(String(b.desde || b.fecha || b.nacimiento || '')));
        datos.update('personal', pid, { [campo]: lista });
        ui.toast('Legajo actualizado.');
        return undefined;
      }
    });
  }
  const CAMPOS = {
    familia: [{ name: 'nombre', label: 'Nombre y apellido', required: true }, { name: 'vinculo', label: 'Vínculo', type: 'select', options: L.vinculos }, { name: 'dni', label: 'DNI' }, { name: 'nacimiento', label: 'Nacimiento', type: 'date' }, { name: 'aCargo', label: 'A cargo (asignaciones / deducciones)', type: 'switch' }],
    licencias: [{ name: 'tipo', label: 'Tipo', type: 'select', options: L.tiposLicencia }, { name: 'desde', label: 'Desde', type: 'date', required: true }, { name: 'hasta', label: 'Hasta', type: 'date' }, { name: 'dias', label: 'Días (se calcula solo)', type: 'number', min: 0 }, { name: 'nota', label: 'Observaciones', span: 2 }],
    novedades: [{ name: 'fecha', label: 'Fecha', type: 'date', required: true }, { name: 'tipo', label: 'Tipo', type: 'select', options: L.tiposNovedad }, { name: 'detalle', label: 'Detalle', type: 'textarea', span: 2, required: true }]
  };

  /* ---------- Ficha completa ---------- */
  function legajo(p, st) {
    const hoy = h.hoy();
    const anio = Number(hoy.slice(0, 4));
    const ant = calc.antiguedad(p.ingreso, p.egreso || hoy);
    const edad = calc.fechas.edad(p.nacimiento, hoy);
    const lic = enLicencia(p, hoy);
    const tasas = datos.config().haberes || {};
    const costo = esPrestador(p) ? null : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas);
    const vac = calc.diasVacaciones(p.ingreso, anio);
    const tomadas = calc.diasTomados(p, anio);
    const recibos = datos.where('recibos', (r) => r.personalId === p.id).sort((a, b) => b.periodo.localeCompare(a.periodo) || String(a.tipo).localeCompare(String(b.tipo)));
    const puede = datos.escribe('personal');
    const puedeR = datos.escribe('recibos');
    const tab = st.tabLegajo || 'datos';
    const dato = (k, v) => `<div class="dato"><span>${esc(k)}</span><strong>${v == null || v === '' ? '<span class="muted">—</span>' : v}</strong></div>`;
    const matVencida = p.matriculaVence && p.matriculaVence < hoy;
    const matProx = p.matriculaVence && !matVencida && p.matriculaVence <= calc.fechas.sumarDias(hoy, (datos.config().alertas || {}).diasMatricula || 60);

    const badges = [
      !activo(p, hoy) ? ui.badge(`Baja ${h.fecha(p.egreso)}`, 'outline') : lic ? ui.badge(`De licencia · ${lic.tipo}`, 'grad', true) : ui.badge('Activo', 'cyan', true),
      /prueba/i.test(p.modalidad || '') ? ui.badge('Período de prueba', 'magenta') : '',
      matVencida ? ui.badge('Matrícula vencida', 'magenta', true) : matProx ? ui.badge(`Matrícula vence ${h.fecha(p.matriculaVence)}`, 'magenta') : ''
    ].join(' ');

    const secciones = {
      datos: `
        <div class="ficha">
          <div class="ficha-sec"><h3 class="ficha-title">${icon('user', 'i-sm')} Datos personales</h3><div class="grid ficha-grid">
            ${dato('Nombre completo', esc(`${p.nombre} ${p.apellido}`))}${dato('DNI', esc(util.fmtDni(p.dni)))}${dato('CUIL', esc(util.fmtCuit(p.cuil)))}${dato('Nacimiento', p.nacimiento ? `${h.fecha(p.nacimiento)} · ${edad} años` : '')}
            ${dato('Sexo', esc({ F: 'Femenino', M: 'Masculino', X: 'X' }[p.sexo] || ''))}${dato('Estado civil', esc(p.estadoCivil))}${dato('Nacionalidad', esc(p.nacionalidad))}${dato('Teléfono', esc(p.telefono))}
            ${dato('Email', esc(p.email))}${dato('Domicilio', esc([p.domicilio, p.localidad].filter(Boolean).join(', ')))}${dato('Contacto de emergencia', esc([p.emergenciaNombre, p.emergenciaVinculo, p.emergenciaTelefono].filter(Boolean).join(' · ')))}
          </div></div>
          <div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon('users', 'i-sm')} Grupo familiar</h3>${puede ? `<button class="btn btn-xs" data-action="sub" data-campo="familia">${icon('plus', 'i-sm')} Agregar</button>` : ''}</div>
            ${(p.familia || []).length ? `<ul class="mini-list">${p.familia.map((f, i) => `<li><span>${esc(f.nombre)} · ${esc(f.vinculo || '')}${f.nacimiento ? ` · ${calc.fechas.edad(f.nacimiento, hoy)} años` : ''}${f.aCargo ? ' · a cargo' : ''}</span>${puede ? `<span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="familia" data-i="${i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="familia" data-i="${i}"`)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Sin familiares cargados.</p>'}
          </div>
          <div class="ficha-sec"><h3 class="ficha-title">${icon('shield', 'i-sm')} Formación y matrícula</h3><div class="grid ficha-grid">
            ${dato('Título / formación', esc(p.titulo))}${dato('Matrícula', esc(p.matricula))}${dato('Vencimiento', p.matriculaVence ? `<span class="${matVencida ? 'neg' : matProx ? 'warn' : ''}">${h.fecha(p.matriculaVence)}</span>` : '')}
          </div></div>
          ${p.notas ? `<div class="ficha-sec"><h3 class="ficha-title">${icon('info', 'i-sm')} Observaciones</h3><p class="small">${esc(p.notas)}</p></div>` : ''}
        </div>`,
      contratacion: `
        <div class="ficha">
          <div class="ficha-sec"><h3 class="ficha-title">${icon('briefcase', 'i-sm')} Contratación</h3><div class="grid ficha-grid">
            ${dato('Puesto', esc(p.puesto))}${dato('Área', esc(h.nombre.unidad(p.area)))}${dato('Modalidad', esc(p.modalidad))}${dato('Convenio', esc(p.convenio))}
            ${dato('Categoría', esc(p.categoria))}${dato('Carga horaria', p.cargaHoraria ? `${p.cargaHoraria} h semanales` : '')}${dato('Ingreso', h.fecha(p.ingreso))}${dato('Antigüedad', esc(ant.texto))}
            ${p.egreso ? dato('Egreso', `${h.fecha(p.egreso)}${p.motivoEgreso ? ` · ${esc(p.motivoEgreso)}` : ''}`) : ''}
          </div></div>
          <div class="ficha-sec"><h3 class="ficha-title">${icon('wallet', 'i-sm')} Remuneración y costo mensual</h3>
            ${costo ? `<div class="grid ficha-grid">
              ${dato('Remuneración bruta', h.plata(p.basico))}${dato('No remunerativo', h.plata(p.noRemunerativo || 0))}${dato('Aportes (estimados)', h.plata(costo.aportes.total))}${dato('Neto estimado', h.plata(costo.neto))}
              ${dato('Contribuciones (estimadas)', h.plata(costo.contribuciones.total))}${dato('Costo total para la empresa', `<span class="money">${h.$$(costo.costoTotal)}</span>`)}${dato('Obra social', esc(p.obraSocial))}${dato('Acreditación', esc([p.banco, p.cbu ? `CBU ${p.cbu}` : ''].filter(Boolean).join(' · ')))}
            </div><p class="muted small mt">Estimación con las tasas de Configuración (aportes ${tasas.jubilacion + tasas.ley19032 + tasas.obraSocial + (tasas.sindicato || 0)} %, contribuciones ${tasas.contribuciones + tasas.contribucionesOS + tasas.art} %). La liquidación real es la del recibo.</p>`
              : `<div class="grid ficha-grid">${dato('Honorario mensual', h.plata(p.basico))}${dato('Facturación', 'El prestador factura sus honorarios: se cargan en Facturas de gastos.')}</div>`}
          </div>
          <div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon('history', 'i-sm')} Historial de novedades</h3>${puede ? `<button class="btn btn-xs" data-action="sub" data-campo="novedades">${icon('plus', 'i-sm')} Agregar</button>` : ''}</div>
            <div class="timeline">${(p.novedades || []).slice().reverse().map((n, ri) => { const i = p.novedades.length - 1 - ri; return `<div class="timeline-item"><span class="dot">${icon(n.tipo === 'Alta' ? 'user-plus' : n.tipo === 'Baja' ? 'logout' : n.tipo === 'Aumento' ? 'trend-up' : 'edit', 'i-sm')}</span><div><strong class="small">${esc(n.tipo)}</strong> <span class="meta">· ${h.fecha(n.fecha)}</span>${puede ? ` <span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="novedades" data-i="${i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="novedades" data-i="${i}"`)}</span>` : ''}<div class="small">${esc(n.detalle || '')}</div></div></div>`; }).join('') || '<p class="muted small">Sin novedades.</p>'}</div>
          </div>
        </div>`,
      recibos: `
        <div class="toolbar"><span class="muted small">${recibos.length} recibos · ${recibos.filter((r) => datos.documentosDe('recibo', r.id).length).length} con PDF adjunto · ${recibos.filter((r) => !r.firmado).length} sin firmar</span><span class="grow"></span>${puedeR && !esPrestador(p) ? `<button class="btn btn-sm btn-primary" data-action="nuevo-recibo">${icon('plus', 'i-sm')} Cargar recibo</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Período', primary: true, cell: (r) => `${esc(h.mes(r.periodo))}<span class="sub-line">${esc(r.tipo)}${r.fechaPago ? ` · pagado ${h.fecha(r.fechaPago)}` : ''}</span>` },
            { label: 'Bruto', cls: 'num', cell: (r) => h.plata(r.bruto) },
            { label: 'Aportes', cls: 'num', cell: (r) => h.plata(r.aportes) },
            { label: 'Neto', cls: 'num', cell: (r) => h.plata(r.neto) },
            { label: 'Costo total', cls: 'num', cell: (r) => h.plata(r.costoTotal) },
            { label: 'Recibo', cell: (r) => SALUD.haberes.celdaArchivo(r) },
            { label: 'Firma', cell: (r) => (puedeR ? `<label class="switch" title="Firmado por la persona"><input type="checkbox" data-change="firmado" data-id="${r.id}"${r.firmado ? ' checked' : ''}><span class="track"></span></label>` : r.firmado ? ui.badge('Firmado', 'cyan') : ui.badge('Pendiente', 'outline')) },
            { label: '', cls: 'right', mlabel: '', cell: (r) => (puedeR ? `<span class="tiny-btns">${ui.iconBtn('editar-recibo', 'edit', 'Editar', `data-id="${r.id}"`)}${ui.iconBtn('borrar-recibo', 'trash', 'Eliminar', `data-id="${r.id}"`)}</span>` : '') }
          ],
          rows: recibos,
          empty: esPrestador(p) ? 'Prestador de servicios: no tiene recibos de haberes (factura sus honorarios).' : 'Todavía no hay recibos cargados.',
          emptyIcon: 'file-check'
        })}`,
      licencias: `
        <div class="grid grid-kpi">
          ${ui.kpi({ label: `Vacaciones ${anio}`, value: vac == null ? '—' : `${vac} días`, hint: vac == null ? 'Menos de 6 meses: 1 día cada 20 trabajados (LCT, art. 153)' : `Según antigüedad al 31/12 (LCT, art. 150)`, ic: 'calendar' })}
          ${ui.kpi({ label: 'Tomadas', value: `${tomadas} días`, hint: vac ? `Restan ${Math.max(0, vac - tomadas)} días` : '', ic: 'check-circle' })}
          ${ui.kpi({ label: 'Otras licencias en el año', value: `${util.sum((p.licencias || []).filter((l) => l.tipo !== 'Vacaciones' && String(l.desde).startsWith(String(anio))), (l) => l.dias)} días`, ic: 'clock' })}
        </div>
        <div class="toolbar"><span class="grow"></span>${puede ? `<button class="btn btn-sm" data-action="sub" data-campo="licencias">${icon('plus', 'i-sm')} Registrar licencia</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Tipo', primary: true, cell: (l) => `${esc(l.tipo)}${l.nota ? `<span class="sub-line">${esc(l.nota)}</span>` : ''}` },
            { label: 'Desde', cell: (l) => h.fecha(l.desde) },
            { label: 'Hasta', cell: (l) => h.fecha(l.hasta || l.desde) },
            { label: 'Días', cls: 'num', cell: (l) => l.dias },
            { label: '', cls: 'right', mlabel: '', cell: (l) => (puede ? `<span class="tiny-btns">${ui.iconBtn('sub', 'edit', 'Editar', `data-campo="licencias" data-i="${l._i}"`)}${ui.iconBtn('sub-borrar', 'trash', 'Quitar', `data-campo="licencias" data-i="${l._i}"`)}</span>` : '') }
          ],
          rows: (p.licencias || []).map((l, i) => Object.assign({ _i: i }, l)).reverse(),
          empty: 'Sin licencias registradas.',
          emptyIcon: 'calendar'
        })}`,
      documentos: h.adjuntos({ entidad: 'personal', id: p.id, titulo: 'Documentación del legajo', vacio: 'Sin documentos. Adjuntá DNI, CUIL, título, matrícula, contrato, alta temprana, certificados, etc.' })
    };

    return `
      <a class="btn btn-sm btn-ghost mb" href="#personal">${icon('chevron-left', 'i-sm')} Volver al padrón</a>
      <div class="legajo-head">
        <span class="legajo-avatar">${esc(util.initials(`${p.nombre} ${p.apellido}`))}</span>
        <div style="flex:1;min-width:240px">
          <div class="legajo-name">${esc(p.apellido)}, ${esc(p.nombre)}</div>
          <div class="legajo-meta"><span class="mono">${esc(p.legajo)}</span><span>${esc(p.puesto || '')}</span><span>${esc(h.nombre.unidad(p.area))}</span><span>${esc(ant.texto)} de antigüedad</span></div>
          <div class="row mt" style="gap:6px">${badges}</div>
        </div>
        <div class="page-actions">${puede ? `<button class="btn btn-sm" data-action="editar" data-id="${p.id}">${icon('edit', 'i-sm')} Editar legajo</button>` : ''}<button class="btn btn-sm" data-action="imprimir">${icon('printer', 'i-sm')} Imprimir</button></div>
      </div>
      ${ui.tabs([
        { id: 'datos', label: 'Datos personales', href: `#personal-${p.id}` },
        { id: 'contratacion', label: 'Contratación y remuneración', href: `#personal-${p.id}` },
        { id: 'recibos', label: 'Recibos de haberes', href: `#personal-${p.id}`, n: recibos.length },
        { id: 'licencias', label: 'Licencias y vacaciones', href: `#personal-${p.id}` },
        { id: 'documentos', label: 'Documentación', href: `#personal-${p.id}`, n: datos.documentosDe('personal', p.id).length }
      ], tab)}
      ${secciones[tab]}`;
  }

  /* ---------- Padrón ---------- */
  function padron(st) {
    const hoy = h.hoy();
    const lista = datos.all('personal').filter((p) => (st.bajas ? !activo(p, hoy) : activo(p, hoy)) && (!st.area || p.area === st.area) && (!st.modalidad || p.modalidad === st.modalidad)
      && h.coincide(st.q, p.nombre, p.apellido, `${p.nombre} ${p.apellido}`, p.legajo, p.puesto, p.dni, p.cuil)).sort((a, b) => a.apellido.localeCompare(b.apellido, 'es'));
    const rp = calc.resumenPersonal(datos.db, hoy);
    const tasas = datos.config().haberes;
    return `
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'Personal activo', value: h.num(rp.activos), hint: Object.entries(rp.porModalidad).map(([k, v]) => `${v} ${k.split(' · ')[0]}`).join(' · '), ic: 'users' })}
        ${ui.kpi({ label: 'Costo mensual estimado', value: h.M(rp.costoMensualEstimado), hint: 'Remuneración + contribuciones + honorarios', ic: 'wallet' })}
        ${ui.kpi({ label: 'Antigüedad promedio', value: `${String(rp.antiguedadPromedioAnios).replace('.', ',')} años`, ic: 'history' })}
        ${ui.kpi({ label: 'Matrículas por vencer', value: h.num(rp.matriculasPorVencer.length), hint: rp.matriculasPorVencer.map((m) => `${m.nombre} (${h.fecha(m.vence)})`).join(' · ') || 'Todas vigentes', ic: 'shield', tone: rp.matriculasPorVencer.length ? 'magenta' : '' })}
      </div>
      <div class="toolbar">
        ${h.buscador(st.q, 'Buscar por nombre, legajo, DNI o puesto…')}
        <select class="select sm" data-change="area" aria-label="Área"><option value="">Todas las áreas</option>${h.op.unidades().map((o) => `<option value="${o.value}"${st.area === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        <select class="select sm" data-change="modalidad" aria-label="Modalidad"><option value="">Todas las modalidades</option>${L.modalidades.map((m) => `<option${st.modalidad === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="bajas"${st.bajas ? ' checked' : ''}><span>Ver bajas</span></label>
      </div>
      ${ui.table({
        cols: [
          { label: 'Persona', primary: true, cell: (p) => `<a class="link" href="#personal-${p.id}">${esc(p.apellido)}, ${esc(p.nombre)}</a><span class="sub-line">${esc(p.legajo)} · DNI ${esc(util.fmtDni(p.dni) || '—')}</span>` },
          { label: 'Puesto', cell: (p) => `${esc(p.puesto || '—')}<span class="sub-line">${esc(h.nombre.unidad(p.area))}</span>` },
          { label: 'Modalidad', cell: (p) => `${esc(p.modalidad || '')}<span class="sub-line">${esc(p.convenio || '')}</span>` },
          { label: 'Antigüedad', cell: (p) => `${esc(calc.antiguedad(p.ingreso, p.egreso || hoy).texto)}<span class="sub-line">Desde ${h.fecha(p.ingreso)}</span>` },
          { label: 'Costo mensual', cls: 'num', cell: (p) => h.plata0(esPrestador(p) ? p.basico : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas).costoTotal) },
          { label: 'Estado', cell: (p) => { const lic = enLicencia(p, hoy); const mv = p.matriculaVence && p.matriculaVence <= calc.fechas.sumarDias(hoy, 60); return `${!activo(p, hoy) ? ui.badge('Baja', 'outline') : lic ? ui.badge(lic.tipo, 'grad') : ui.badge('Activo', 'cyan')}${mv ? ` ${ui.badge('Matrícula', 'magenta', true)}` : ''}`; } },
          { label: '', cls: 'right', mlabel: '', cell: (p) => `<a class="btn btn-xs" href="#personal-${p.id}">Legajo ${icon('chevron-right', 'i-sm')}</a>` }
        ],
        rows: lista,
        empty: st.bajas ? 'No hay bajas registradas.' : 'Todavía no hay legajos. Cargá el primero con «Nuevo legajo».',
        emptyIcon: 'users'
      })}`;
  }

  SALUD.vistas.personal = {
    titulo: 'Legajos del personal',
    modulo: 'personal',
    render(ctx) {
      const st = ctx.state;
      const p = ctx.sub ? datos.get('personal', ctx.sub) : null;
      if (ctx.sub && !p) return `${h.pagina({ titulo: 'Legajo no encontrado' })}<a class="btn btn-sm" href="#personal">Volver al padrón</a>`;
      if (p) {
        if (st.legajoActual !== p.id) { st.legajoActual = p.id; st.tabLegajo = 'datos'; }
        return legajo(p, st);
      }
      return `
        ${h.pagina({ titulo: 'Legajos del personal', sub: 'Padrón completo del personal: datos, contratación, remuneración, recibos de haberes, licencias, matrículas y documentación.', acciones: `<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar padrón</button>${h.btn('personal', 'nuevo', 'Nuevo legajo', 'user-plus')}` })}
        ${padron(st)}`;
    },
    montar(ctx) {
      // Las pestañas del legajo cambian la sección sin cambiar de ruta
      if (!ctx.sub) return;
      document.querySelectorAll('#view .tabs .tab').forEach((a, i) => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          ctx.state.tabLegajo = ['datos', 'contratacion', 'recibos', 'licencias', 'documentos'][i];
          ctx.render();
        });
      });
    },
    acciones: {
      nuevo: () => SALUD.forms.legajo(),
      editar: (el) => SALUD.forms.legajo(el.dataset.id),
      imprimir: () => root.print(),
      sub: (el, e, ctx) => {
        const i = el.dataset.i != null ? Number(el.dataset.i) : null;
        const campo = el.dataset.campo;
        editarLista(ctx.sub, campo, i, CAMPOS[campo], { familia: 'familiar', licencias: 'licencia', novedades: 'novedad' }[campo], campo === 'novedades' ? { fecha: h.hoy() } : campo === 'licencias' ? { desde: h.hoy(), tipo: 'Vacaciones' } : {});
      },
      'sub-borrar': async (el, e, ctx) => {
        if (!(await ui.confirm({ title: 'Quitar registro', message: 'Se quitará este registro del legajo.', confirmLabel: 'Quitar', danger: true }))) return;
        const p = datos.get('personal', ctx.sub);
        const lista = (p[el.dataset.campo] || []).slice();
        lista.splice(Number(el.dataset.i), 1);
        datos.update('personal', p.id, { [el.dataset.campo]: lista });
      },
      'nuevo-recibo': (el, e, ctx) => SALUD.forms.recibo(null, { personalId: ctx.sub }),
      'editar-recibo': (el) => SALUD.forms.recibo(el.dataset.id),
      'borrar-recibo': (el) => SALUD.haberes.borrar(el.dataset.id),
      exportar: () => {
        const tasas = datos.config().haberes;
        h.csv('padron-del-personal.csv', [['Legajo', 'Apellido', 'Nombre', 'DNI', 'CUIL', 'Nacimiento', 'Puesto', 'Área', 'Modalidad', 'Convenio', 'Categoría', 'Ingreso', 'Egreso', 'Antigüedad', 'Remuneración bruta', 'Costo mensual estimado', 'Matrícula', 'Vence', 'Teléfono', 'Email']].concat(datos.all('personal').map((p) => [p.legajo, p.apellido, p.nombre, p.dni || '', util.fmtCuit(p.cuil || ''), p.nacimiento ? h.fecha(p.nacimiento) : '', p.puesto || '', h.nombre.unidad(p.area), p.modalidad || '', p.convenio || '', p.categoria || '', h.fecha(p.ingreso), p.egreso ? h.fecha(p.egreso) : '', calc.antiguedad(p.ingreso, p.egreso || h.hoy()).texto, h.csvNum(p.basico), h.csvNum(esPrestador(p) ? p.basico : calc.calcularHaberes({ bruto: p.basico, noRemunerativo: p.noRemunerativo }, tasas).costoTotal), p.matricula || '', p.matriculaVence ? h.fecha(p.matriculaVence) : '', p.telefono || '', p.email || ''])));
      }
    },
    cambios: {
      area: (el, e, ctx) => { ctx.state.area = el.value; ctx.render(); },
      modalidad: (el, e, ctx) => { ctx.state.modalidad = el.value; ctx.render(); },
      bajas: (el, e, ctx) => { ctx.state.bajas = el.checked; ctx.render(); },
      firmado: (el) => datos.update('recibos', el.dataset.id, { firmado: el.checked, firmadoEn: el.checked ? new Date().toISOString() : null })
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
