/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Ventas y Auditoría de Fichas
   ---------------------------------------------------------------------------
   Broker / asesor:
     #fichas            mis Fichas con su avance (stepper) y estado
     #fichas-nueva      carga: modalidad y plan con cotización, titular, grupo,
                        datos laborales, DDJJ de salud y documentación
     #fichas-<id>       en carga: se edita; enviada: solo lectura y avance
   Auditoría, Médico Auditor y Dirección:
     #fichas            bandeja por fase, turno y semáforo del pre-dictamen
     #fichas-<id>       ficha: pre-dictamen IA, acciones de la fase, firmas, traspaso
     #fichas-listanegra · #fichas-normativa · #fichas-integraciones
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.ventas;
  const esc = h.esc;
  const svc = () => SALUD.fichasServicio;
  const TABS = ['listanegra', 'normativa', 'integraciones', 'nueva'];
  const esBroker = () => !!(SALUD.modelo.rolDe(datos.rol) || {}).broker;
  const audita = () => SALUD.modelo.firmaAuditoria(datos.rol) || datos.rol === 'admin';
  const esMedico = () => SALUD.modelo.firmaMedica(datos.rol);
  const fechaHora = (iso) => (iso ? `${h.fecha(String(iso).slice(0, 10))} ${new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })}` : '—');
  const nombre = (p) => [p && p.nombre, p && p.apellido].filter(Boolean).join(' ');
  const SEMAFORO = { verde: 'cyan', amarillo: 'grad', rojo: 'magenta', gris: 'outline' };
  const badgeEstado = (f) => { const e = V.ESTADOS[f.estado] || V.ESTADOS.borrador; return ui.badge(esBroker() ? e.broker : e.nombre, SEMAFORO[e.semaforo]); };
  const punto = (s) => `<span class="fi-punto is-${esc(s || 'gris')}" title="Pre-dictamen: ${esc(s || 'sin datos')}"></span>`;
  const plata = (n) => h.$$(n || 0);
  const diasDesde = (iso) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 86400000)) : null);
  const accept = (tipo) => (V.TIPOS_DOC[tipo] && V.TIPOS_DOC[tipo].multimedia ? 'audio/*,video/*' : 'application/pdf,image/*');

  /* ---------- Stepper ---------- */
  function stepper(f) {
    const pasos = V.stepper(f);
    const cerrada = ['no_aprobada', 'desistida'].includes(f.estado);
    return `<ol class="fi-stepper${cerrada ? ' is-cerrada' : ''}" aria-label="Avance de la Ficha">${pasos.map((p, i) => `<li class="is-${p.estado}"><span class="fi-paso">${p.estado === 'hecha' ? icon('check', 'i-sm') : i + 1}</span><span class="fi-paso-nombre">${esc(p.nombre)}</span></li>`).join('')}</ol>
      ${cerrada ? `<p class="fi-cierre">${icon('lock', 'i-sm')} ${esc(V.ESTADOS[f.estado].broker)}</p>` : ''}`;
  }

  /* ====================================================================
     Broker: carga de la Ficha
     ==================================================================== */
  const vacia = () => ({ modalidad: 'hibrido', planId: '', titular: { nombre: '', apellido: '', dni: '', cuit: '', nacimiento: '', sexo: '', email: '', celular: '', domicilio: '', localidad: '' }, familiares: [], laboral: { cuitEmpleador: '', razonSocialEmpleador: '', aportePerCapita: '', obraSocialActual: '' }, ddjj: { completada: false, personas: { titular: { patologias: [] } } }, medioPago: 'Débito automático' });
  const copia = (f) => JSON.parse(JSON.stringify({ modalidad: f.modalidad, planId: f.planId, titular: f.titular, familiares: f.familiares || [], laboral: f.laboral || {}, ddjj: f.ddjj || { completada: false, personas: {} }, medioPago: f.medioPago || '' }));
  const idCampo = (ruta) => `fi-${ruta.replace(/\./g, '-')}`;
  const campo = (st, ruta, etiqueta, o = {}) => {
    const v = ruta.split('.').reduce((a, k) => (a == null ? '' : a[k]), st.edit);
    const attrs = `id="${idCampo(ruta)}" data-change="campo" data-ruta="${ruta}"`;
    const control = o.opciones ? `<select class="input" ${attrs}>${o.opciones.map((x) => (typeof x === 'string' ? { value: x, label: x } : x)).map((x) => `<option value="${esc(x.value)}"${String(v) === String(x.value) ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` : `<input class="input" ${attrs} type="${o.tipo || 'text'}" value="${esc(v == null ? '' : v)}"${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${o.inputmode ? ` inputmode="${o.inputmode}"` : ''}>`;
    return `<label class="field${o.ancho ? ' fi-ancho' : ''}"><span class="label">${esc(etiqueta)}</span>${control}${o.ayuda ? `<span class="hint ${o.mal ? 'neg' : ''}">${o.ayuda}</span>` : ''}</label>`;
  };
  function formulario(st, f) {
    const e = st.edit;
    const m = V.modalidadDe(e);
    const planes = datos.all('planes').filter((p) => p.activo !== false && p.modalidad === e.modalidad);
    const cot = V.cotizar(datos.db, e);
    const t = e.titular;
    const cuitOk = !t.cuit || V.cuitValido(t.cuit);
    const cuitDni = t.cuit && t.dni && V.cuitValido(t.cuit) && V.dniDeCuit(t.cuit) !== V.dniNorm(t.dni);
    const personas = [{ clave: 'titular', nombre: nombre(t) || 'Titular', vinculo: 'Titular' }].concat(e.familiares.map((x) => ({ clave: x.id, nombre: nombre(x) || x.vinculo, vinculo: x.vinculo })));
    const problemas = f ? V.validarEnvio(datos.db, Object.assign({}, f, e)) : [];
    return `<div class="fi-form">
      ${st.bloqueo ? `<div class="note mb is-magenta">${icon('lock', 'i-sm')}<div>${esc(st.bloqueo)}</div></div>` : ''}
      ${h.tarjeta({ titulo: '1. Modalidad y plan', ic: 'shield', cuerpo: `<div class="fi-modalidades" role="radiogroup">${Object.values(V.MODALIDADES).map((x) => `<label class="fi-modalidad${e.modalidad === x.id ? ' is-on' : ''}"><input type="radio" name="fi-mod" value="${x.id}" data-change="modalidad"${e.modalidad === x.id ? ' checked' : ''}><strong>${esc(x.corto)}</strong><span>${esc(x.descripcion)}</span><small>${[x.llamada ? 'Auditoría telefónica' : 'Sin llamada', x.contrato ? 'Firma de contrato' : 'Sin contrato comercial', x.traspaso ? 'Traspaso' : 'Sin traspaso'].join(' · ')}</small></label>`).join('')}</div>
        <div class="grid grid-2 mt">${campo(st, 'planId', 'Plan', { opciones: [{ value: '', label: planes.length ? 'Elegí el plan' : 'No hay planes de esta modalidad' }].concat(planes.map((p) => ({ value: p.id, label: p.nombre }))) })}${m.bolsillo ? campo(st, 'medioPago', 'Medio de pago de la cuota', { opciones: ['Débito automático', 'Tarjeta de crédito', 'Transferencia'] }) : ''}</div>
        <div class="fi-cotizacion">${cot.detalle.map((d) => `<div><span>${esc(d.vinculo)} · ${esc(d.nombre || '—')}${d.edad != null ? ` · ${d.edad} años` : ''}</span><strong>${plata(d.precio)}</strong></div>`).join('')}
          <div class="fi-cot-total"><span>Valor del plan (${cot.capitas} ${cot.capitas === 1 ? 'cápita' : 'cápitas'})</span><strong>${plata(cot.precio)}</strong></div>
          ${m.aportes ? `<div><span>Aportes de ley (RENAS)</span><strong>− ${plata(cot.aportes)}</strong></div>` : ''}
          <div class="fi-cot-bolsillo"><span>Cuota de bolsillo</span><strong>${plata(cot.bolsillo)}</strong></div>
          ${cot.avisos.map((a) => `<p class="small muted">${icon('info', 'i-sm')} ${esc(a)}</p>`).join('')}</div>` })}
      ${h.tarjeta({ titulo: '2. Titular', ic: 'user', cuerpo: `<div class="grid grid-2">${campo(st, 'titular.nombre', 'Nombre')}${campo(st, 'titular.apellido', 'Apellido')}${campo(st, 'titular.dni', 'DNI', { inputmode: 'numeric' })}${campo(st, 'titular.cuit', 'CUIT / CUIL', { inputmode: 'numeric', placeholder: '20-12345678-3', ayuda: !cuitOk ? 'El CUIT no es válido.' : cuitDni ? 'El CUIT no corresponde al DNI.' : '', mal: !cuitOk || cuitDni })}${campo(st, 'titular.nacimiento', 'Fecha de nacimiento', { tipo: 'date', ayuda: t.nacimiento ? `${V.edadDe(t, h.hoy())} años` : '' })}${campo(st, 'titular.sexo', 'Sexo', { opciones: [{ value: '', label: '—' }, { value: 'F', label: 'Femenino' }, { value: 'M', label: 'Masculino' }, { value: 'X', label: 'X' }] })}${campo(st, 'titular.celular', 'Celular (para la firma)', { inputmode: 'tel' })}${campo(st, 'titular.email', 'Email', { tipo: 'email' })}${campo(st, 'titular.domicilio', 'Domicilio')}${campo(st, 'titular.localidad', 'Localidad')}</div>` })}
      ${h.tarjeta({ titulo: '3. Grupo familiar', ic: 'users', acciones: `<button class="btn btn-xs" data-action="familiar-agregar">${icon('plus', 'i-sm')} Familiar</button>`, cuerpo: e.familiares.length ? e.familiares.map((x, i) => `<div class="fi-familiar">${campo(st, `familiares.${i}.vinculo`, 'Vínculo', { opciones: V.VINCULOS })}${campo(st, `familiares.${i}.nombre`, 'Nombre')}${campo(st, `familiares.${i}.apellido`, 'Apellido')}${campo(st, `familiares.${i}.dni`, 'DNI', { inputmode: 'numeric' })}${campo(st, `familiares.${i}.nacimiento`, 'Nacimiento', { tipo: 'date' })}<button class="btn btn-xs btn-ghost" data-action="familiar-quitar" data-i="${i}" aria-label="Quitar">${icon('x', 'i-sm')}</button></div>`).join('') : '<p class="muted small">Solo el titular. Agregá cónyuge, hijos u otros familiares a cargo.</p>' })}
      ${m.aportes ? h.tarjeta({ titulo: '4. Datos laborales', ic: 'briefcase', cuerpo: `<div class="grid grid-2">${campo(st, 'laboral.cuitEmpleador', 'CUIT del empleador', { inputmode: 'numeric', ayuda: e.laboral.cuitEmpleador && !V.cuitValido(e.laboral.cuitEmpleador) ? 'El CUIT no es válido.' : '', mal: true })}${campo(st, 'laboral.razonSocialEmpleador', 'Razón social')}${campo(st, 'laboral.aportePerCapita', 'Aporte per cápita ($)', { tipo: 'number', ayuda: 'Por integrante del grupo. Auditoría lo cruza con la sábana de aportes.' })}${campo(st, 'laboral.obraSocialActual', 'Obra social actual')}</div>` }) : ''}
      ${h.tarjeta({ titulo: `${m.aportes ? 5 : 4}. Declaración jurada de salud`, ic: 'heart', cuerpo: `${personas.map((p) => { const d = e.ddjj.personas[p.clave] || {}; return `<fieldset class="fi-ddjj"><legend>${esc(p.vinculo)} · ${esc(p.nombre)}</legend><div class="fi-patologias">${V.PATOLOGIAS.map((x) => `<label class="check"><input type="checkbox" data-change="patologia" data-persona="${esc(p.clave)}" data-valor="${esc(x)}"${(d.patologias || []).includes(x) ? ' checked' : ''}><span>${esc(x)}</span></label>`).join('')}</div><div class="grid grid-2">${campo(st, `ddjj.personas.${p.clave}.medicacion`, 'Medicación habitual')}${campo(st, `ddjj.personas.${p.clave}.internaciones`, 'Internaciones o cirugías (últimos 5 años)')}</div></fieldset>`; }).join('')}
        <label class="check mt"><input type="checkbox" data-change="ddjj-completa"${e.ddjj.completada ? ' checked' : ''}><span>El titular revisó la declaración jurada de todo el grupo y es completa.</span></label>
        <p class="small muted">Las preexistencias no son motivo de rechazo (Ley 26.682). Ocultarlas sí lo es.</p>` })}
      ${f ? documentos(st, f, true) : `<div class="note">${icon('info', 'i-sm')}<div>Guardá el borrador para subir la documentación.</div></div>`}
      <div class="fi-barra">
        ${problemas.length && f ? `<details class="fi-problemas"><summary>${problemas.length} ${problemas.length === 1 ? 'cosa falta' : 'cosas faltan'} para enviar</summary><ul>${problemas.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>` : '<span class="grow"></span>'}
        <button class="btn" data-action="guardar">${icon('check', 'i-sm')} Guardar borrador</button>
        ${f ? `<button class="btn btn-primary" data-action="enviar"${problemas.length ? ' disabled' : ''}>${icon('send', 'i-sm')} Enviar a Auditoría</button>` : ''}
      </div>
    </div>`;
  }

  /* ---------- Documentos (broker y Auditoría) ---------- */
  function documentos(st, f, puedeSubir, { interno = false } = {}) {
    const req = V.requeridos(f);
    const tipos = [...new Set(req.concat(['cert_negativa', 'otro'], interno ? ['grabacion_auditoria', 'comprobante_traspaso'] : []))];
    const docs = (f.documentos || []).filter((d) => !d.eliminado && (interno || !d.interno));
    const fila = (tipo) => {
      const ds = docs.filter((d) => d.tipo === tipo);
      const sub = st.subiendo && st.subiendo.tipo === tipo ? `<span class="fi-progreso"><span style="width:${Math.round(st.subiendo.pct * 100)}%"></span></span>` : '';
      return `<li class="${ds.length ? 'is-ok' : req.includes(tipo) ? 'is-falta' : ''}"><div class="fi-doc-tipo">${ds.length ? icon('check-circle', 'i-sm') : req.includes(tipo) ? icon('alert', 'i-sm') : icon('file', 'i-sm')} <strong>${esc(V.TIPOS_DOC[tipo].nombre)}</strong>${req.includes(tipo) ? '' : ' <span class="muted small">(opcional)</span>'}</div>
        <div class="fi-doc-lista">${ds.map((d) => `<span class="fi-doc"><button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button> <span class="muted small">${(d.tamano / 1048576).toFixed(d.tamano > 1048576 ? 1 : 2)} MB${interno && d.estadoLectura ? ` · ${{ leido: 'leído por IA', pendiente: 'leyendo…', sin_ia: 'sin IA', error: 'no se pudo leer', formato: 'formato no legible' }[d.estadoLectura] || ''}` : ''}</span>${puedeSubir && f.estado === 'borrador' && !d.generado ? ` <button class="btn btn-xs btn-ghost" data-action="quitar-doc" data-id="${esc(d.id)}" aria-label="Quitar">${icon('x', 'i-sm')}</button>` : ''}</span>`).join('')}${sub}</div>
        ${puedeSubir ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} Subir<input type="file" hidden accept="${accept(tipo)}" data-change="subir" data-tipo="${tipo}"></label>` : ''}</li>`;
    };
    const generados = docs.filter((d) => d.generado && !/^evidencia/.test(d.tipo));
    return h.tarjeta({ titulo: 'Documentación', ic: 'paperclip', sub: 'DNI, partidas, CODEM, sábana, CDIL, certificación negativa, DDJJ y el consentimiento en audio o video (hasta 600 MB).', cuerpo: `<ul class="fi-docs">${tipos.map(fila).join('')}</ul>${generados.length ? `<p class="small mt"><strong>Generados por el sistema:</strong> ${generados.map((d) => `<button class="link" data-action="ver-doc" data-id="${esc(d.id)}">${esc(d.nombre)}</button>`).join(' · ')}</p>` : ''}` });
  }
  function resumenDatos(f) {
    const cot = V.cotizar(datos.db, f);
    const m = V.modalidadDe(f);
    return h.tarjeta({ titulo: 'Datos de la Ficha', ic: 'user', cuerpo: `<dl class="kv">
      <dt>Modalidad</dt><dd>${esc(m.nombre)}</dd><dt>Plan</dt><dd>${esc(cot.plan || '—')}</dd>
      <dt>Titular</dt><dd>${esc(nombre(f.titular))} · DNI ${esc(f.titular.dni)} · CUIT ${esc(f.titular.cuit)}${f.titular.nacimiento ? ` · ${V.edadDe(f.titular, h.hoy())} años` : ''}</dd>
      <dt>Contacto</dt><dd>${esc([f.titular.celular, f.titular.email].filter(Boolean).join(' · ') || '—')}</dd>
      <dt>Grupo</dt><dd>${(f.familiares || []).length ? f.familiares.map((x) => `${esc(x.vinculo)}: ${esc(nombre(x))} (DNI ${esc(x.dni)})`).join('<br>') : 'Solo el titular'}</dd>
      ${m.aportes ? `<dt>Laborales</dt><dd>Empleador ${esc((f.laboral || {}).cuitEmpleador || '—')} · aporte per cápita ${plata((f.laboral || {}).aportePerCapita)} · ${esc((f.laboral || {}).obraSocialActual || '')}</dd>` : ''}
      <dt>Cotización</dt><dd>${plata(cot.precio)}${m.aportes ? ` − aportes ${plata(cot.aportes)}` : ''} = <strong>${plata(cot.bolsillo)}</strong> de bolsillo</dd>
      <dt>DDJJ</dt><dd>${V.patologiasDeclaradas(f).map((x) => `${esc(x.quien)}: ${esc(x.que)}`).join('<br>') || 'Sin patologías declaradas'}</dd></dl>` });
  }
  function vistaBroker(st, f) {
    const historial = (f.historial || []).slice().reverse();
    return `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} Mis Fichas</a>
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.modalidadDe(f).corto)} · ${badgeEstado(f)}${f.enviadaEn ? ` · enviada el ${h.fecha(String(f.enviadaEn).slice(0, 10))}` : ''}` })}
      ${stepper(f)}
      ${f.estado === 'observada' ? `<div class="note mb is-magenta">${icon('alert', 'i-sm')}<div><strong>Auditoría pidió:</strong> ${esc((f.auditoria || {}).observacion || '')}<br>Subí lo que falta y reenviala. Los datos no se pueden cambiar.</div><button class="btn btn-sm btn-primary" data-action="enviar">${icon('send', 'i-sm')} Reenviar</button></div>` : ''}
      ${f.comision ? `<div class="note mb">${icon('coins', 'i-sm')}<div>Comisión: <strong>${plata(f.comision.monto)}</strong> · ${esc({ a_liquidar: 'a liquidar', liquidada: 'liquidada', pagada: 'pagada' }[f.comision.estado] || f.comision.estado)}</div></div>` : ''}
      <div class="grid grid-2">${resumenDatos(f)}${h.tarjeta({ titulo: 'Novedades', ic: 'history', cuerpo: historial.length ? `<ul class="fi-historial">${historial.map((x) => `<li><span class="muted small">${fechaHora(x.en)}</span> ${esc(x.accion)}${x.detalle ? ` · <span class="small">${esc(x.detalle)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">—</p>' })}</div>
      ${documentos(st, f, f.estado === 'observada')}`;
  }
  function listaBroker(st) {
    const l = datos.all('fichas').slice().sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)));
    const n = (fn) => l.filter(fn).length;
    return `${h.pagina({ titulo: 'Mis Fichas', sub: 'Cargá las altas, subí la documentación y seguí cada Ficha. Una vez enviada a Auditoría no se edita.', acciones: `<a class="btn btn-primary" href="#fichas-nueva">${icon('plus', 'i-sm')} Nueva Ficha</a>` })}
      ${h.avisoDemo()}
      <div class="grid grid-kpi">
        ${ui.kpi({ label: 'En carga', value: h.num(n((f) => f.estado === 'borrador')), hint: 'Borradores', ic: 'edit' })}
        ${ui.kpi({ label: 'En Auditoría', value: h.num(n((f) => !V.ESTADOS[f.estado].final && f.estado !== 'borrador' && f.estado !== 'observada')), hint: 'Avanzando por las fases', ic: 'clock' })}
        ${ui.kpi({ label: 'Observadas', value: h.num(n((f) => f.estado === 'observada')), hint: 'Falta documentación', ic: 'alert', tone: n((f) => f.estado === 'observada') ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Aprobadas', value: h.num(n((f) => f.estado === 'aprobada')), hint: `Comisiones ${plata(l.filter((f) => f.comision).reduce((s, f) => s + f.comision.monto, 0))}`, ic: 'check-circle' })}
      </div>
      ${l.length ? `<div class="fi-tarjetas">${l.map((f) => `<a class="pcard fi-tarjeta" href="#fichas-${esc(f.id)}"><header><strong>${esc(f.numero)} · ${esc(nombre(f.titular) || 'Sin titular')}</strong>${badgeEstado(f)}</header><p class="muted small">${esc(V.modalidadDe(f).corto)} · ${V.personasDe(f).length} ${V.personasDe(f).length === 1 ? 'cápita' : 'cápitas'} · ${h.fecha(String(f.creadoEn).slice(0, 10))}</p>${f.estado === 'borrador' ? '' : stepper(f)}</a>`).join('')}</div>` : ui.empty('Todavía no cargaste Fichas.', 'file')}`;
  }

  /* ====================================================================
     Auditoría
     ==================================================================== */
  const GRUPOS = { abiertas: 'Todas las abiertas', fase1: 'Fase 1 · documental y médica', telefonica: 'Fase 2 · telefónica', firmas: 'Fase 3 · firmas', traspaso: 'Fase 4 · traspaso', por_aprobar: 'Fase 5 · por aprobar', observada: 'Observadas', aprobada: 'Aprobadas', cerradas: 'No aprobadas y desistidas' };
  const enGrupo = (f, g) => ({ abiertas: !V.ESTADOS[f.estado].final && f.estado !== 'borrador', fase1: ['enviada', 'en_auditoria', 'auditoria_medica'].includes(f.estado), telefonica: f.estado === 'auditoria_telefonica', firmas: f.estado.startsWith('firma_'), traspaso: f.estado === 'traspaso', por_aprobar: f.estado === 'por_aprobar', observada: f.estado === 'observada', aprobada: f.estado === 'aprobada', cerradas: ['no_aprobada', 'desistida'].includes(f.estado) }[g]);
  function bandeja(st) {
    const g = st.grupo || (esMedico() && !audita() ? 'fase1' : 'abiertas');
    const todas = datos.all('fichas').filter((f) => f.estado !== 'borrador');
    const l = todas.filter((f) => enGrupo(f, g) && (!st.turno || f.turno === st.turno) && (!st.mias || (f.asignadaA && f.asignadaA.id === datos.usuario.id)) && (!st.medico || f.estado === 'auditoria_medica' || f.estado === 'firma_medico') && h.coincide(st.q || '', f.numero, nombre(f.titular), f.titular.dni, f.titular.cuit, f.broker && f.broker.nombre))
      .sort((a, b) => String(a.enviadaEn || a.creadoEn).localeCompare(String(b.enviadaEn || b.creadoEn)));
    const n = (e) => todas.filter((f) => (Array.isArray(e) ? e.includes(f.estado) : f.estado === e)).length;
    return `<div class="grid grid-kpi">
        ${ui.kpi({ label: 'Sin tomar', value: h.num(n('enviada')), hint: `Turno actual: ${V.TURNOS[V.turnoDe()]}`, ic: 'inbox', tone: n('enviada') ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Fase 1', value: h.num(n(['en_auditoria', 'auditoria_medica'])), hint: `${n('auditoria_medica')} con el Médico Auditor`, ic: 'file-check' })}
        ${ui.kpi({ label: 'Telefónica y firmas', value: h.num(n(['auditoria_telefonica', 'firma_afiliado', 'firma_auditora', 'firma_medico'])), hint: `${n('firma_medico')} esperan al Médico Auditor`, ic: 'lock' })}
        ${ui.kpi({ label: 'Traspaso y aprobación', value: h.num(n(['traspaso', 'por_aprobar'])), hint: `${n('por_aprobar')} listas para aprobar`, ic: 'check-circle' })}
        ${ui.kpi({ label: 'Lista negra', value: h.num(datos.all('listaNegra').length), hint: `${n('no_aprobada')} Fichas no aprobadas`, ic: 'lock' })}
      </div>
      <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, titular, DNI, CUIT o broker…')}
        <select class="select sm" data-change="grupo" aria-label="Fase">${Object.entries(GRUPOS).map(([k, t]) => `<option value="${k}"${g === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <select class="select sm" data-change="turno" aria-label="Turno"><option value="">Los dos turnos</option>${Object.entries(V.TURNOS).map(([k, t]) => `<option value="${k}"${st.turno === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" data-change="mias"${st.mias ? ' checked' : ''}><span>Asignadas a mí</span></label>
        ${esMedico() ? `<label class="check"><input type="checkbox" data-change="medico"${st.medico ? ' checked' : ''}><span>Para el Médico Auditor</span></label>` : ''}</div>
      ${ui.table({
        cols: [
          { label: 'Ficha', primary: true, cell: (f) => `${punto(f.preDictamen && f.preDictamen.semaforo)} <a class="link" href="#fichas-${esc(f.id)}">${esc(f.numero)} · ${esc(nombre(f.titular))}</a><span class="sub-line">${esc(V.modalidadDe(f).corto)} · ${V.personasDe(f).length} cáp. · broker ${esc((f.broker || {}).nombre || '')}</span>` },
          { label: 'Estado', cell: (f) => `${badgeEstado(f)}${f.preDictamen && f.preDictamen.requiereMedico && ['enviada', 'en_auditoria', 'auditoria_medica'].includes(f.estado) && !(f.auditoria && f.auditoria.dictamenMedico) ? ` ${ui.badge('Médico Auditor', 'outline')}` : ''}` },
          { label: 'Pre-dictamen', cell: (f) => (f.preDictamen ? `<span class="small">${esc(f.preDictamen.resumen)}</span>` : '—') },
          { label: 'Turno', cell: (f) => `${esc(f.turno ? V.TURNOS[f.turno].split(' ')[0] : '—')}<span class="sub-line">${esc((f.asignadaA || {}).nombre || 'Sin asignar')}</span>` },
          { label: 'Espera', cls: 'num', cell: (f) => { const d = diasDesde(f.enviadaEn); return d == null ? '—' : `${d} ${d === 1 ? 'día' : 'días'}`; } }
        ],
        rows: l,
        empty: 'No hay Fichas con ese filtro.',
        emptyIcon: 'inbox'
      })}`;
  }

  /* ---------- Ficha para Auditoría ---------- */
  function preDictamen(f) {
    const p = f.preDictamen;
    if (!p) return '';
    const orden = { critica: 0, alerta: 1, info: 2 };
    return h.tarjeta({ titulo: 'Pre-dictamen de la IA (interno)', ic: 'sparkles', sub: `${esc(p.resumen)}${p.documentosSinLeer ? ` · ${p.documentosSinLeer} documentos sin leer` : ''}`, acciones: audita() ? `<button class="btn btn-xs" data-action="predictamen">${icon('refresh', 'i-sm')} Recalcular</button>` : '', cuerpo: `<div class="fi-semaforo is-${p.semaforo}">${punto(p.semaforo)} ${esc({ verde: 'Sin inconsistencias', amarillo: 'Revisar alertas', rojo: 'Inconsistencias graves' }[p.semaforo])}</div>
      ${p.alertas.length ? `<ul class="fi-alertas">${p.alertas.slice().sort((a, b) => orden[a.nivel] - orden[b.nivel]).map((a) => `<li class="is-${a.nivel}">${icon(a.nivel === 'info' ? 'info' : 'alert', 'i-sm')}<div>${esc(a.texto)}${a.evidencia ? `<span class="sub-line">Fuente: ${esc(a.evidencia)}</span>` : ''}</div></li>`).join('')}</ul>` : ''}
      <p class="small muted mt-sm">Es un dictamen preliminar: la decisión es de Auditoría. Con el servidor, Claude lee el CODEM, la sábana, la DDJJ y el DNI y el sistema cruza los datos.</p>` });
  }
  function firmas(st, f) {
    const fs = V.firmasDe(datos.db, f.id);
    const etapas = V.etapasFirma(f);
    const ver = st.verificacion && st.verificacion.id === f.id ? st.verificacion.datos : null;
    const nombreEtapa = { afiliado: 'Afiliado', auditora: 'Auditora', medico: 'Médico Auditor' };
    return h.tarjeta({ titulo: 'Cadena de firmas', ic: 'lock', sub: `${fs.length} de ${etapas.length} · ${etapas.map((x) => nombreEtapa[x]).join(' → ')}`, acciones: fs.length ? `<button class="btn btn-xs" data-action="verificar">${icon('check-circle', 'i-sm')} Verificar</button>` : '', cuerpo: `<ol class="fi-cadena">${etapas.map((et, i) => { const fr = fs[i]; const v = ver && ver.eslabones[i]; return `<li class="${fr ? 'is-ok' : ''}"><strong>${nombreEtapa[et]}</strong>${fr ? `<span class="sub-line">${esc(fr.firmante.nombre)} · ${fechaHora(fr.firmadoEn)} · ${esc(fr.algoritmo)}</span><span class="sub-line mono">hash ${esc(fr.hashDocumento.slice(0, 16))}… · eslabón ${esc(fr.hashEslabon.slice(0, 12))}…</span>${fr.evidencia ? `<span class="sub-line">Evidencia: ${esc(fr.evidencia.ip)} · ${esc((fr.evidencia.dispositivo || {}).plataforma || '')} · código por ${esc((fr.evidencia.codigo || {}).canal || '')} · trazo de ${(fr.evidencia.biometria || {}).puntos || 0} puntos</span>` : ''}${v ? `<span class="sub-line ${v.valida ? '' : 'neg'}">${v.valida ? `${icon('check', 'i-sm')} Verifica` : `${icon('alert', 'i-sm')} ${!v.documento ? 'El documento cambió' : !v.encadena ? 'La cadena no cierra' : !v.evidencia ? 'La evidencia fue alterada' : v.firma === false ? 'La firma no verifica' : 'No verifica'}`}</span>` : ''}` : '<span class="sub-line muted">Pendiente</span>'}</li>`; }).join('')}</ol>
      ${ver ? `<p class="small ${ver.valida ? '' : 'neg'}">${ver.valida ? 'La cadena completa verifica contra el contenido actual de la Ficha.' : ver.completa ? 'La cadena NO verifica: hay que reiniciar las firmas.' : 'Faltan firmas.'} · hash actual <span class="mono">${esc(ver.hashActual.slice(0, 24))}…</span></p>` : ''}` });
  }
  function acciones(st, f) {
    const e = f.estado;
    const b = [];
    const boton = (accion, txt, ic, clase = '') => `<button class="btn btn-sm ${clase}" data-action="${accion}">${icon(ic, 'i-sm')} ${txt}</button>`;
    let titulo = V.ESTADOS[e].nombre;
    let cuerpo = '';
    if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) {
      const ck = (f.auditoria || {}).checklist || {};
      const dict = (f.auditoria || {}).dictamenMedico;
      cuerpo = `${dict ? `<div class="note mb">${icon('stethoscope', 'i-sm')}<div><strong>Dictamen del Médico Auditor:</strong> ${dict.resultado === 'apto' ? 'Apto' : 'Apto con preexistencias'}${dict.notas ? ` · ${esc(dict.notas)}` : ''} <span class="muted small">(${esc(dict.medico.nombre)})</span></div></div>` : ''}
        ${audita() ? `<div class="fi-checklist">${[['documentos', 'Documentación completa y legible'], ['identidad', 'Identidad verificada (DNI, CUIT)'], ['ddjj', 'DDJJ de salud revisada'], ['predictamen', 'Pre-dictamen de la IA revisado']].map(([k, t]) => `<label class="check"><input type="checkbox" data-change="check" data-k="${k}"${ck[k] ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>` : ''}`;
      if (audita()) {
        if (e === 'enviada') b.push(boton('tomar', 'Tomarla', 'user-check'));
        b.push(boton('fase1-aprobar', 'Aprobar fase 1', 'check', 'btn-primary'), boton('fase1-medico', 'Derivar al Médico Auditor', 'stethoscope'), boton('fase1-observar', 'Observar', 'alert'));
      }
      if (esMedico() && e !== 'enviada') b.push(boton('dictamen', 'Dictamen médico', 'stethoscope', e === 'auditoria_medica' ? 'btn-primary' : ''));
    } else if (e === 'observada') cuerpo = `<p>Esperando que el broker suba: <strong>${esc((f.auditoria || {}).observacion || '')}</strong></p>`;
    else if (e === 'auditoria_telefonica' && audita()) {
      const g = (f.documentos || []).filter((d) => d.tipo === 'grabacion_auditoria' && !d.eliminado);
      cuerpo = `<p class="small">Llamada o videollamada grabada. Guion obligatorio:</p>
        <div class="fi-checklist">${[['identidad', 'Confirmó su identidad'], ['plan', 'Conoce el plan y la cobertura'], ['precio', 'Está de acuerdo con el precio y los aportes'], ['ddjj', 'Ratificó la DDJJ de salud'], ['traspaso', 'Sabe que se hace el traspaso de aportes'], ['grabacion', 'Consintió la grabación']].map(([k, t]) => `<label class="check"><input type="checkbox" id="tel-${k}"><span>${t}</span></label>`).join('')}</div>
        <div class="grid grid-2 mt"><label class="field"><span class="label">Medio</span><select class="input" id="tel-medio"><option value="telefono">Teléfono</option><option value="videollamada">Videollamada</option></select></label><label class="field"><span class="label">Duración (minutos)</span><input class="input" id="tel-dur" type="number" min="1"></label>
        <label class="field"><span class="label">Grabación</span><select class="input" id="tel-grab">${g.length ? g.map((d) => `<option value="${esc(d.id)}">${esc(d.nombre)}</option>`).join('') : '<option value="">Subila en Documentación (Grabación de la auditoría)</option>'}</select></label><label class="field"><span class="label">Notas</span><input class="input" id="tel-notas"></label></div>`;
      b.push(boton('telefonica-conforme', 'Conforme', 'check', 'btn-primary'), boton('telefonica-no', 'No conforme', 'alert'));
    } else if (e === 'firma_afiliado') {
      const fa = f.firmaAfiliado;
      cuerpo = fa ? `<p>Enviada el ${fechaHora(fa.enviadoEn)}${(fa.canales || []).length ? ` por ${esc(fa.canales.join(' y '))}` : ''} · estado: <strong>${esc({ enviada: 'enviada', vista: 'el afiliado la abrió', firmada: 'firmada' }[fa.estado] || fa.estado)}</strong></p>${st.link && st.link.id === f.id ? `<div class="fi-link"><input class="input" readonly value="${esc(st.link.url)}" id="fi-link"><button class="btn btn-sm" data-action="copiar-link">${icon('copy', 'i-sm')} Copiar</button></div>` : ''}` : '<p class="small">Se generan el contrato y la DDJJ en PDF con la huella de la Ficha y se envían por WhatsApp y email. El afiliado firma con un código y su trazo.</p>';
      if (audita()) b.push(boton('enviar-firma', fa ? 'Reenviar el enlace' : 'Enviar a firma del afiliado', 'send', fa ? '' : 'btn-primary'));
      if (svc().demo && fa) b.push(boton('firma-demo', 'Simular la firma del afiliado', 'edit', 'btn-primary'));
    } else if (e === 'firma_auditora' && SALUD.modelo.firmaAuditoria(datos.rol)) b.push(boton('firmar', 'Firmar con mi PIN', 'lock', 'btn-primary'));
    else if (e === 'firma_medico' && esMedico()) { titulo = 'Bloqueo médico: falta tu validación'; b.push(boton('firmar', 'Validar con mi firma', 'lock', 'btn-primary')); }
    else if (e === 'traspaso' && audita()) {
      const tr = f.traspaso || {};
      cuerpo = `${tr.qr ? `<div class="fi-qr">${SALUD.credUI ? SALUD.credUI.qrSvg(tr.qr) : ''}<div><p class="small">Formulario con QR de verificación · código <span class="mono">${esc(tr.codigo)}</span></p>${tr.formularioId ? `<button class="link" data-action="ver-doc" data-id="${esc(tr.formularioId)}">Ver el formulario PDF</button>` : ''}<p class="small">Estado: <strong>${esc({ formulario: 'formulario listo', en_tramite: `en trámite (${tr.numeroTramite})`, aprobado: 'aprobado', rechazado: 'rechazado' }[tr.estado] || 'pendiente')}</strong></p></div></div>` : '<p class="small">Generá el formulario de opción de cambio con el QR que verifica la Ficha.</p>'}
        ${tr.estado === 'formulario' || tr.estado === 'en_tramite' ? `<div class="grid grid-2 mt"><label class="field"><span class="label">N.º de trámite (SSS)</span><input class="input" id="tr-num" value="${esc(tr.numeroTramite || '')}"></label><label class="field"><span class="label">Fecha efectiva</span><input class="input" id="tr-fecha" type="date"></label></div>` : ''}`;
      if (!tr.qr) b.push(boton('traspaso-generar', 'Generar formulario con QR', 'scan', 'btn-primary'));
      if (tr.estado === 'formulario') b.push(boton('traspaso-presentado', 'Registrar trámite', 'send', 'btn-primary'));
      if (tr.estado === 'en_tramite') b.push(boton('traspaso-aprobado', 'Traspaso aprobado', 'check', 'btn-primary'), boton('traspaso-rechazado', 'Rechazado', 'alert'));
    } else if (e === 'por_aprobar' && audita()) { cuerpo = '<p class="small">Al aprobar: alta en el padrón, credenciales digitales y comisión al broker (y los webhooks configurados).</p>'; b.push(boton('aprobar', 'Aprobación definitiva', 'check-circle', 'btn-primary')); }
    else if (e === 'aprobada') {
      const tg = f.triggers || {};
      const afi = f.afiliadoId ? datos.all('afiliados').find((a) => a.id === f.afiliadoId) : null;
      cuerpo = `<ul class="fi-triggers">${(tg.entregas || []).map((x) => `<li class="${x.estado === 'ok' ? 'is-ok' : 'is-error'}">${icon(x.estado === 'ok' ? 'check-circle' : 'alert', 'i-sm')} ${esc({ 'interno:padron': 'Padrón', 'interno:credenciales': 'Credenciales', 'interno:contable': 'Comisión' }[x.destino] || x.destino)}: ${esc(x.estado)}${x.resultado && x.resultado.numero ? ` · ${esc(x.resultado.numero)}` : ''}${x.resultado && x.resultado.emitidas != null ? ` · ${x.resultado.emitidas} emitidas` : ''}${x.resultado && x.resultado.monto != null ? ` · ${plata(x.resultado.monto)}` : ''}</li>`).join('')}</ul>${afi ? `<a class="link" href="#credenciales-${esc(afi.id)}">Ver las credenciales de ${esc(afi.numero)}</a>` : ''}`;
    } else if (e === 'no_aprobada') {
      const ln = datos.all('listaNegra').filter((x) => x.fichaId === f.id);
      cuerpo = `<p><strong>Motivo:</strong> ${esc((f.auditoria || {}).motivoNoAprobada || '')}</p><p class="small">En la lista negra: ${ln.map((x) => `${x.tipo.toUpperCase()} ${esc(x.valor)}`).join(' · ') || '—'}</p>`;
    }
    if (!V.ESTADOS[e].final && e !== 'borrador' && (audita() || esMedico())) b.push(boton('no-aprobar', 'No aprobada (lista negra)', 'lock', 'btn-danger'));
    if (!V.ESTADOS[e].final && audita()) b.push(boton('desistir', 'Desistida', 'x', 'btn-ghost'));
    if (['firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar'].includes(e) && audita() && V.firmasDe(datos.db, f.id).length) b.push(boton('reiniciar-firmas', 'Reiniciar firmas', 'refresh', 'btn-ghost'));
    return h.tarjeta({ titulo, ic: 'sliders', cuerpo: `${cuerpo}${b.length ? `<div class="fi-acciones">${b.join('')}</div>` : ''}` });
  }
  function fichaAuditoria(st, f) {
    const hist = (f.historial || []).concat((f.historialInterno || []).map((x) => Object.assign({ interno: true }, x))).sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} Bandeja</a>
      ${h.pagina({ titulo: `${f.numero} · ${nombre(f.titular)}`, sub: `${esc(V.modalidadDe(f).nombre)} · ${badgeEstado(f)} · broker ${esc((f.broker || {}).nombre || '')}${f.turno ? ` · turno ${esc(V.TURNOS[f.turno])}` : ''}${f.asignadaA ? ` · ${esc(f.asignadaA.nombre)}` : ''}` })}
      ${stepper(f)}
      <div class="fi-columnas">
        <div class="grid">${acciones(st, f)}${preDictamen(f)}${resumenDatos(f)}</div>
        <div class="grid">${firmas(st, f)}${documentos(st, f, audita() && ['enviada', 'en_auditoria', 'auditoria_medica', 'observada', 'auditoria_telefonica', 'traspaso'].includes(f.estado), { interno: true })}${h.tarjeta({ titulo: 'Historial', ic: 'history', cuerpo: `<ul class="fi-historial">${hist.map((x) => `<li><span class="muted small">${fechaHora(x.en)} · ${esc(x.por)}</span> ${esc(x.accion)}${x.detalle ? ` · <span class="small">${esc(x.detalle)}</span>` : ''}${x.interno ? ` ${ui.badge('interno', 'outline')}` : ''}</li>`).join('')}</ul>` })}</div>
      </div>`;
  }

  /* ---------- Lista negra, normativa e integraciones ---------- */
  function listaNegra(st) {
    const l = datos.all('listaNegra').filter((x) => h.coincide(st.qln || '', x.valor, x.fichaNumero, x.motivo, x.de)).slice().sort((a, b) => String(b.en).localeCompare(String(a.en)));
    return `<div class="note mb">${icon('lock', 'i-sm')}<div>Bloqueo <strong>permanente</strong>: cuando una Ficha se califica No aprobada, el CUIT del titular y el DNI de todo el grupo entran acá y el sistema rechaza cualquier Ficha futura con esos datos (también el DNI que está dentro de un CUIT). No se puede borrar desde el sistema.</div></div>
      <div class="toolbar"><input class="input sm" type="search" placeholder="Buscar CUIT, DNI, Ficha o motivo…" value="${esc(st.qln || '')}" data-change="qln" aria-label="Buscar en la lista negra"></div>
      ${ui.table({ cols: [{ label: 'Identificador', primary: true, cell: (x) => `<span class="mono">${esc(x.tipo.toUpperCase())} ${esc(x.valor)}</span><span class="sub-line">${esc(x.de || '')}</span>` }, { label: 'Ficha', cell: (x) => `<a class="link" href="#fichas-${esc(x.fichaId)}">${esc(x.fichaNumero || '')}</a>` }, { label: 'Motivo', cell: (x) => `<span class="small">${esc(x.motivo)}</span>` }, { label: 'Calificó', cell: (x) => `${esc((x.por || {}).nombre || '')}<span class="sub-line">${fechaHora(x.en)}</span>` }], rows: l, empty: 'La lista negra está vacía.', emptyIcon: 'lock' })}`;
  }
  function normativa(st) {
    const n = st.normativa;
    const r = st.respuesta;
    const resp = r ? `<div class="pcard fi-respuesta"><div class="pcard-body">${r.respuesta ? `<div class="fi-respuesta-texto">${esc(r.respuesta).replace(/\n/g, '<br>').replace(/\[(\d+)\]/g, '<sup class="fi-cita">$1</sup>')}</div>` : `<p class="muted">${esc(r.sinIA || '')}</p>`}
      ${(r.citas || []).length ? `<h3 class="ficha-title mt">Citas</h3><ol class="fi-citas">${r.citas.map((c) => `<li><strong>${esc(c.titulo)}</strong> <span class="muted small">${esc(c.fuente || '')}</span><blockquote>${esc(String(c.texto || '').slice(0, 400))}</blockquote></li>`).join('')}</ol>` : ''}
      ${(r.fragmentos || []).length && !r.respuesta ? `<h3 class="ficha-title mt">Fragmentos más relevantes</h3><ol class="fi-citas">${r.fragmentos.map((f) => `<li><strong>${esc(f.titulo)}</strong>${f.orientativo ? ` ${ui.badge('resumen orientativo', 'outline')}` : ''}<blockquote>${esc(f.texto.slice(0, 600))}</blockquote></li>`).join('')}</ol>` : ''}
      <p class="small muted mt-sm">Recuperación ${r.modo === 'hibrido' ? 'híbrida (vectorial + BM25)' : 'BM25'}. No es asesoramiento legal: verificá con el texto oficial.</p></div></div>` : '';
    return `<div class="fi-normativa">
      <div>${h.tarjeta({ titulo: 'Consulta normativa', ic: 'scale', sub: 'Leyes de la Superintendencia de Servicios de Salud y manuales de la prepaga. La respuesta cita las fuentes.', cuerpo: `<form class="fi-pregunta" onsubmit="return false"><textarea class="input" id="fi-q" rows="2" placeholder="Ej.: ¿Se puede rechazar a alguien por una enfermedad preexistente?">${esc(st.ultimaPregunta || '')}</textarea><button class="btn btn-primary" data-action="preguntar"${st.preguntando ? ' disabled' : ''}>${icon('sparkles', 'i-sm')} ${st.preguntando ? 'Buscando…' : 'Preguntar'}</button></form>
        <div class="fi-sugerencias">${['¿Se puede rechazar una afiliación por preexistencias?', '¿Qué hago si la sábana no coincide con los aportes?', '¿Cuándo puede la prepaga rescindir el contrato?', '¿Qué valor legal tiene la firma electrónica del afiliado?'].map((q) => `<button class="app-chip is-boton" data-action="sugerencia" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` })}${resp}</div>
      <div>${h.tarjeta({ titulo: 'Base normativa', ic: 'database', sub: n ? `${n.documentos.length} documentos · ${n.vectorial ? `vectores ${esc(n.modelo)}` : 'búsqueda BM25 (agregá VOYAGE_API_KEY para la vectorial)'}` : 'Cargando…', acciones: audita() || esMedico() ? `<button class="btn btn-xs" data-action="normativa-agregar">${icon('plus', 'i-sm')} Agregar</button>` : '', cuerpo: n ? `<ul class="fi-base">${n.documentos.map((d) => `<li><strong>${esc(d.titulo)}</strong>${d.orientativo ? ` ${ui.badge('orientativo', 'outline')}` : ''}<span class="sub-line">${esc(d.fuente || d.tipo)} · ${d.fragmentos} fragmentos</span>${audita() ? `<button class="btn btn-xs btn-ghost" data-action="normativa-quitar" data-id="${esc(d.id)}" aria-label="Quitar">${icon('x', 'i-sm')}</button>` : ''}</li>`).join('')}</ul>` : '' })}</div></div>`;
  }
  function integraciones(st) {
    const ev = st.eventos;
    if (!ev) return '<p class="muted">Cargando…</p>';
    return `<div class="note mb">${icon('info', 'i-sm')}<div>Al aprobar una Ficha se emite el evento <code>ficha.aprobada</code>: alta en el padrón, credenciales digitales y comisión (internos, en orden y sin duplicar), más los webhooks externos configurados (<code>SALUD_WEBHOOKS_URLS</code>), firmados con HMAC y con reintentos.</div></div>
      ${ui.table({ cols: [{ label: 'Evento', primary: true, cell: (x) => `<code>${esc(x.tipo)}</code><span class="sub-line">${fechaHora(x.creadoEn)} · ${esc((x.payload || {}).numero || '')}</span>` }, { label: 'Entregas', cell: (x) => (x.entregas || []).map((en) => ui.badge(`${({ 'interno:padron': 'Padrón', 'interno:credenciales': 'Credenciales', 'interno:contable': 'Comisión' }[en.destino] || en.destino.replace(/^https?:\/\//, '').slice(0, 30))}: ${en.estado}${en.intentos > 1 ? ` (${en.intentos})` : ''}`, en.estado === 'ok' ? 'cyan' : en.estado === 'pendiente' ? 'outline' : 'magenta')).join(' ') }, { label: '', cls: 'num', cell: (x) => (datos.rol === 'admin' && (x.entregas || []).some((en) => en.estado !== 'ok') ? `<button class="btn btn-xs" data-action="reintentar" data-id="${esc(x.id)}">Reintentar</button>` : '') }], rows: ev.eventos, empty: 'Todavía no hay eventos.', emptyIcon: 'swap' })}`;
  }

  /* ---------- Firma del afiliado en la demostración (mismo panel que firma.html) ---------- */
  function trazoModal(f, alFirmar) {
    ui.modal({
      title: 'Firma del afiliado (demostración)', sub: `${esc(f.numero)} · ${esc(nombre(f.titular))}. Con el servidor, el afiliado abre el enlace de WhatsApp o email, recibe un código y firma desde su teléfono.`, noFooter: true,
      body: `<p class="small">Código enviado al celular: <strong class="mono">483 920</strong> (demostración)</p><p class="small">Dibujá la firma:</p><canvas id="fi-trazo" class="fi-trazo" width="560" height="180"></canvas>
        <label class="check mt"><input type="checkbox" id="fi-acepto"><span>Leí y acepto el contrato y la declaración jurada de salud.</span></label>
        <div class="row mt"><button class="btn btn-ghost" data-maction="limpiar">Borrar</button><span class="grow"></span><button class="btn btn-primary" data-maction="firmar">Firmar</button></div>`,
      onAction: {
        limpiar: () => { const c = document.getElementById('fi-trazo'); c.getContext('2d').clearRect(0, 0, c.width, c.height); c._puntos = []; },
        firmar: async () => {
          const c = document.getElementById('fi-trazo');
          if (!document.getElementById('fi-acepto').checked) return ui.toast('Tenés que aceptar el contrato y la DDJJ.', 'warn');
          try { await alFirmar({ ancho: c.width, alto: c.height, puntos: c._puntos || [] }); ui.close(); } catch (e) { ui.toast(e.message, 'warn'); }
          return undefined;
        }
      }
    });
    setTimeout(() => trazar(document.getElementById('fi-trazo')), 30);
  }
  /** Captura del trazo con su dinámica: posición, tiempo y presión (la «biometría» de la firma). */
  function trazar(c) {
    if (!c) return;
    const ctx = c.getContext('2d');
    c._puntos = [];
    let abajo = false;
    const t0 = performance.now();
    const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = getComputedStyle(c).color || '#3ee6c4';
    c.addEventListener('pointerdown', (e) => { abajo = true; c.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); c._puntos.push([Math.round(x), Math.round(y), Math.round(performance.now() - t0), Number((e.pressure || 0.5).toFixed(2))]); });
    c.addEventListener('pointermove', (e) => { if (!abajo) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); c._puntos.push([Math.round(x), Math.round(y), Math.round(performance.now() - t0), Number((e.pressure || 0.5).toFixed(2))]); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => c.addEventListener(ev, () => { abajo = false; }));
  }
  function pedirPin(titulo, alConfirmar) {
    ui.modal({ title: titulo, sub: 'Tu firma es Ed25519 con tu clave personal (en la demostración, HMAC). Se firma el hash del contenido de la Ficha encadenado con las firmas anteriores.', size: 'narrow', body: ui.form([{ name: 'pin', label: 'PIN de firma', type: 'password', required: true, attrs: 'autocomplete="off" inputmode="numeric"' }]), submitLabel: 'Firmar', onSubmit: (v) => alConfirmar(v.pin) });
  }
  async function asegurarClave() {
    const k = await SALUD.firmaServicio.clave();
    if (k.tiene) return true;
    ui.modal({ title: 'Creá tu firma', sub: 'Una sola vez: elegí un PIN de firma (al menos 6 caracteres, distinto de tu contraseña).', size: 'narrow', body: ui.form([{ name: 'pin', label: 'PIN de firma', type: 'password', required: true }, { name: 'pin2', label: 'Repetí el PIN', type: 'password', required: true }].concat(esMedico() ? [{ name: 'matricula', label: 'Matrícula', required: true, placeholder: 'MN 123.456' }] : [])), submitLabel: 'Crear mi firma',
      onSubmit: async (v) => { if (v.pin !== v.pin2) { ui.toast('Los PIN no coinciden.', 'warn'); return false; } try { const r = await SALUD.firmaServicio.crearClave(v.pin, v.matricula || ''); ui.toast(`Firma creada · huella ${r.huella}`); } catch (e) { ui.toast(e.message, 'warn'); return false; } return undefined; } });
    return false;
  }

  /* ---------- Vista ---------- */
  SALUD.vistas.fichas = {
    titulo: 'Fichas',
    modulo: 'ventas',
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      if (esBroker()) {
        if (sub === 'nueva') { if (!st.edit || st.editId) Object.assign(st, { edit: vacia(), editId: null, bloqueo: '' }); return `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} Mis Fichas</a>${h.pagina({ titulo: 'Nueva Ficha', sub: 'Completá los datos y guardá el borrador para subir la documentación.' })}${formulario(st, null)}`; }
        if (sub) {
          const f = datos.all('fichas').find((x) => x.id === sub);
          if (!f) return `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
          if (f.estado === 'borrador') { if (st.editId !== f.id) Object.assign(st, { edit: copia(f), editId: f.id, bloqueo: '' }); return `<a class="btn btn-sm btn-ghost mb" href="#fichas">${icon('chevron-left', 'i-sm')} Mis Fichas</a>${h.pagina({ titulo: `${f.numero} · borrador`, sub: 'Cuando esté completa, enviala a Auditoría. Después no se puede editar.' })}${formulario(st, f)}`; }
          return vistaBroker(st, f);
        }
        return listaBroker(st);
      }
      if (sub && !TABS.includes(sub)) {
        const f = datos.all('fichas').find((x) => x.id === sub);
        return f ? fichaAuditoria(st, f) : `${h.pagina({ titulo: 'Ficha no encontrada' })}<a class="btn btn-sm" href="#fichas">Volver</a>`;
      }
      return `${h.pagina({ titulo: 'Fichas y auditoría', sub: 'Embudo de altas: auditoría documental y médica, telefónica, firmas con hash, traspaso y aprobación con alta automática en el padrón, credenciales y comisión.' })}
        ${h.avisoDemo()}
        ${ui.tabs([{ id: '', label: 'Bandeja', href: '#fichas' }, { id: 'listanegra', label: 'Lista negra', href: '#fichas-listanegra', n: datos.all('listaNegra').length || null }, { id: 'normativa', label: 'Consulta normativa', href: '#fichas-normativa' }, { id: 'integraciones', label: 'Integraciones', href: '#fichas-integraciones' }], sub)}
        <div class="mt">${sub === 'listanegra' ? listaNegra(st) : sub === 'normativa' ? normativa(st) : sub === 'integraciones' ? integraciones(st) : bandeja(st)}</div>`;
    },
    async montar(ctx) {
      const st = ctx.state;
      if (ctx.sub === 'normativa' && !st.normativa && !st.cargandoN) { st.cargandoN = true; try { st.normativa = await svc().normativa(); } catch (e) { ui.toast(e.message, 'warn'); } st.cargandoN = false; ctx.render(); }
      if (ctx.sub === 'integraciones' && (!st.eventos || st.recargarEventos)) { st.recargarEventos = false; try { st.eventos = await svc().eventos(); } catch (e) { ui.toast(e.message, 'warn'); } ctx.render(); }
    },
    acciones: {
      guardar: async (el, e, ctx) => {
        const st = ctx.state;
        try {
          if (st.editId) { await svc().guardar(st.editId, st.edit); ui.toast('Borrador guardado.'); ctx.render(); } else { const r = await svc().crear(st.edit); st.editId = r.ficha.id; ui.toast(`Ficha ${r.ficha.numero} creada. Ahora subí la documentación.`); location.hash = `#fichas-${r.ficha.id}`; }
        } catch (err) { ui.toast(err.message, 'warn'); }
      },
      enviar: async (el, e, ctx) => {
        const st = ctx.state;
        const id = st.editId || ctx.sub;
        try {
          if (st.editId && datos.all('fichas').find((x) => x.id === id).estado === 'borrador') await svc().guardar(id, st.edit);
          if (!(await ui.confirm({ title: 'Enviar a Auditoría', message: 'Una vez enviada no se puede editar. Si Auditoría la observa, solo vas a poder agregar documentos.', confirmLabel: 'Enviar' }))) return;
          await svc().enviar(id);
          Object.assign(st, { edit: null, editId: null });
          ui.toast('Enviada a Auditoría.');
          ctx.render();
        } catch (err) { ui.toast(err.message, 'warn'); }
      },
      'familiar-agregar': (el, e, ctx) => { const st = ctx.state; const n = st.edit.familiares.length + 1; const id = `fam${Date.now().toString(36)}`; st.edit.familiares.push({ id, vinculo: n === 1 ? 'Cónyuge' : 'Hijo/a', nombre: '', apellido: st.edit.titular.apellido || '', dni: '', nacimiento: '' }); st.edit.ddjj.personas[id] = { patologias: [] }; ctx.render(); },
      'familiar-quitar': (el, e, ctx) => { const st = ctx.state; const [x] = st.edit.familiares.splice(Number(el.dataset.i), 1); if (x) delete st.edit.ddjj.personas[x.id]; ctx.render(); },
      'quitar-doc': async (el, e, ctx) => { try { await svc().quitarDoc(ctx.state.editId || ctx.sub, el.dataset.id); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'ver-doc': async (el, e, ctx) => { const u = await svc().urlDoc(ctx.state.editId || ctx.sub, el.dataset.id); if (u) window.open(u, '_blank', 'noopener'); else ui.toast('En la demostración, este documento de ejemplo no tiene archivo.', 'warn'); },
      tomar: (el, e, ctx) => accion(ctx, 'tomar', {}, 'La tomaste.'),
      predictamen: (el, e, ctx) => accion(ctx, 'predictamen', {}, 'Pre-dictamen actualizado.'),
      'fase1-aprobar': (el, e, ctx) => accion(ctx, 'fase1', { resultado: 'aprobar', checklist: ctx.state.checklist }, 'Fase 1 aprobada.'),
      'fase1-medico': (el, e, ctx) => accion(ctx, 'fase1', { resultado: 'medico', checklist: ctx.state.checklist }, 'Derivada al Médico Auditor.'),
      'fase1-observar': (el, e, ctx) => ui.modal({ title: 'Observar la Ficha', sub: 'El broker ve este texto y solo puede agregar documentos.', body: ui.form([{ name: 'observacion', label: 'Qué tiene que subir o corregir', type: 'textarea', required: true }]), onSubmit: (v) => accion(ctx, 'fase1', { resultado: 'observar', observacion: v.observacion }, 'Observada.') }),
      dictamen: (el, e, ctx) => ui.modal({ title: 'Dictamen del Médico Auditor', sub: 'Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10).', body: ui.form([{ name: 'resultado', label: 'Dictamen', type: 'select', options: [{ value: 'apto', label: 'Apto' }, { value: 'apto_preexistencias', label: 'Apto con preexistencias' }] }, { name: 'notas', label: 'Notas', type: 'textarea' }]), onSubmit: (v) => accion(ctx, 'dictamen-medico', v, 'Dictamen registrado.') }),
      'no-aprobar': (el, e, ctx) => ui.modal({ title: 'Calificar como No aprobada', sub: 'Bloqueo PERMANENTE: el CUIT del titular y el DNI de todo el grupo pasan a la lista negra.', body: ui.form([{ name: 'motivo', label: 'Motivo (fraude o inconsistencia)', type: 'textarea', required: true }, { name: 'confirmar', label: 'Para confirmar, escribí NO APROBAR', required: true }]), submitLabel: 'No aprobar', danger: true, onSubmit: (v) => accion(ctx, 'no-aprobar', v, 'No aprobada: datos en la lista negra.') }),
      desistir: (el, e, ctx) => ui.modal({ title: 'Marcar como desistida', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), onSubmit: (v) => accion(ctx, 'desistir', v, 'Desistida.') }),
      'telefonica-conforme': (el, e, ctx) => telefonica(ctx, 'conforme'),
      'telefonica-no': (el, e, ctx) => telefonica(ctx, 'no_conforme'),
      'enviar-firma': async (el, e, ctx) => { try { const r = await svc().accion(ctx.sub, 'enviar-firma'); if (r.link) ctx.state.link = { id: ctx.sub, url: r.link }; ui.toast(r.demo ? 'Lista para firmar (demostración).' : (r.canales || []).length ? `Enviada por ${r.canales.join(' y ')}.` : 'Enlace generado: copialo y mandalo al afiliado.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'copiar-link': async () => { const i = document.getElementById('fi-link'); try { await navigator.clipboard.writeText(i.value); ui.toast('Enlace copiado.'); } catch (err) { i.select(); } },
      'firma-demo': (el, e, ctx) => { const f = datos.all('fichas').find((x) => x.id === ctx.sub); trazoModal(f, async (trazo) => { await svc().accion(ctx.sub, 'firma-afiliado-demo', { trazo, dispositivo: { plataforma: navigator.platform, pantalla: `${screen.width}x${screen.height}`, idioma: navigator.language, zona: Intl.DateTimeFormat().resolvedOptions().timeZone, tactil: 'ontouchstart' in window } }); ui.toast('Firmó el afiliado.'); ctx.render(); }); },
      firmar: async (el, e, ctx) => { if (!(await asegurarClave())) return; pedirPin(esMedico() && !audita() ? 'Validación del Médico Auditor' : 'Firma de la auditora', async (pin) => { try { await svc().accion(ctx.sub, 'firmar', { pin }); ui.toast('Firmado.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; }); },
      'reiniciar-firmas': (el, e, ctx) => ui.modal({ title: 'Reiniciar las firmas', sub: 'Se anulan todas las firmas de esta Ficha y vuelve a la primera etapa de firma.', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), submitLabel: 'Reiniciar', danger: true, onSubmit: (v) => accion(ctx, 'reiniciar-firmas', v, 'Firmas reiniciadas.') }),
      verificar: async (el, e, ctx) => { try { ctx.state.verificacion = { id: ctx.sub, datos: await svc().verificar(ctx.sub) }; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } },
      'traspaso-generar': (el, e, ctx) => accion(ctx, 'traspaso', { accion: 'generar' }, 'Formulario generado.'),
      'traspaso-presentado': (el, e, ctx) => accion(ctx, 'traspaso', { accion: 'presentado', numeroTramite: document.getElementById('tr-num').value }, 'Trámite registrado.'),
      'traspaso-aprobado': (el, e, ctx) => accion(ctx, 'traspaso', { accion: 'aprobado', fechaEfectiva: document.getElementById('tr-fecha').value }, 'Traspaso aprobado.'),
      'traspaso-rechazado': (el, e, ctx) => ui.modal({ title: 'Traspaso rechazado', size: 'narrow', body: ui.form([{ name: 'motivo', label: 'Motivo', required: true }]), onSubmit: (v) => accion(ctx, 'traspaso', { accion: 'rechazado', motivo: v.motivo }, 'Registrado.') }),
      aprobar: async (el, e, ctx) => { if (await ui.confirm({ title: 'Aprobación definitiva', message: 'Se da de alta en el padrón, se emiten las credenciales y se genera la comisión del broker.', confirmLabel: 'Aprobar' })) accion(ctx, 'aprobar', {}, 'Aprobada: alta, credenciales y comisión generadas.'); },
      preguntar: async (el, e, ctx) => {
        const st = ctx.state;
        const q = document.getElementById('fi-q').value.trim();
        if (q.length < 5) return ui.toast('Escribí la pregunta.', 'warn');
        Object.assign(st, { preguntando: true, ultimaPregunta: q });
        ctx.render();
        try { st.respuesta = await svc().preguntar(q); } catch (err) { ui.toast(err.message, 'warn'); }
        st.preguntando = false;
        ctx.render();
        return undefined;
      },
      sugerencia: (el, e, ctx) => { document.getElementById('fi-q').value = el.dataset.q; SALUD.vistas.fichas.acciones.preguntar(el, e, ctx); },
      'normativa-agregar': (el, e, ctx) => ui.modal({ title: 'Agregar a la base normativa', sub: 'Pegá el texto oficial (ley, resolución, circular) o el manual. Se divide en fragmentos para la búsqueda.', size: 'wide', body: ui.form([{ name: 'titulo', label: 'Título', required: true }, { name: 'fuente', label: 'Fuente', placeholder: 'Boletín Oficial, InfoLEG, SSS, manual interno…' }, { name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'ley', label: 'Ley' }, { value: 'resolucion', label: 'Resolución' }, { value: 'circular', label: 'Circular' }, { value: 'manual', label: 'Manual interno' }] }, { name: 'texto', label: 'Texto', type: 'textarea', span: 2, required: true, attrs: 'rows="10"' }]), onSubmit: async (v) => { try { await svc().agregarNormativa(v); ctx.state.normativa = null; ui.toast('Agregado a la base.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); return false; } return undefined; } }),
      'normativa-quitar': async (el, e, ctx) => { if (await ui.confirm({ title: 'Quitar de la base', message: 'Deja de usarse en las respuestas.', confirmLabel: 'Quitar' })) { await svc().quitarNormativa(el.dataset.id); ctx.state.normativa = null; ctx.render(); } },
      reintentar: async (el, e, ctx) => { try { await svc().reintentar(el.dataset.id); ctx.state.recargarEventos = true; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); } }
    },
    cambios: {
      campo: (el, e, ctx) => {
        const st = ctx.state;
        const ruta = el.dataset.ruta.split('.');
        let o = st.edit;
        ruta.slice(0, -1).forEach((k) => { if (o[k] == null) o[k] = {}; o = o[k]; });
        o[ruta[ruta.length - 1]] = el.value;
        if (/^(titular\.(dni|cuit)|familiares\.\d+\.dni)$/.test(el.dataset.ruta)) verificarIdentidad(ctx);
        ctx.render();
      },
      modalidad: (el, e, ctx) => { Object.assign(ctx.state.edit, { modalidad: el.value, planId: '' }); ctx.render(); },
      patologia: (el, e, ctx) => { const p = ctx.state.edit.ddjj.personas[el.dataset.persona] = ctx.state.edit.ddjj.personas[el.dataset.persona] || { patologias: [] }; p.patologias = (p.patologias || []).filter((x) => x !== el.dataset.valor).concat(el.checked ? [el.dataset.valor] : []); ctx.render(); },
      'ddjj-completa': (el, e, ctx) => { ctx.state.edit.ddjj.completada = el.checked; ctx.render(); },
      subir: async (el, e, ctx) => {
        const st = ctx.state;
        const archivo = el.files && el.files[0];
        if (!archivo) return;
        const id = st.editId || ctx.sub;
        st.subiendo = { tipo: el.dataset.tipo, pct: 0 };
        ctx.render();
        let ultimo = 0;
        try { await svc().subir(id, el.dataset.tipo, archivo, (p) => { if (p - ultimo > 0.05 || p === 1) { ultimo = p; st.subiendo = { tipo: el.dataset.tipo, pct: p }; ctx.render(); } }); ui.toast(`${V.TIPOS_DOC[el.dataset.tipo].nombre}: subido.`); } catch (err) { ui.toast(err.message, 'warn'); }
        st.subiendo = null;
        ctx.render();
      },
      check: (el, e, ctx) => { ctx.state.checklist = Object.assign({}, ctx.state.checklist, { [el.dataset.k]: el.checked }); },
      grupo: (el, e, ctx) => { ctx.state.grupo = el.value; ctx.render(); },
      turno: (el, e, ctx) => { ctx.state.turno = el.value; ctx.render(); },
      mias: (el, e, ctx) => { ctx.state.mias = el.checked; ctx.render(); },
      medico: (el, e, ctx) => { ctx.state.medico = el.checked; ctx.render(); },
      qln: (el, e, ctx) => { ctx.state.qln = el.value; ctx.render(); }
    },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };

  async function accion(ctx, nombreAccion, b, ok) {
    try { await svc().accion(ctx.sub, nombreAccion, b); if (ok) ui.toast(ok); ctx.state.verificacion = null; ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); return false; }
    return undefined;
  }
  function telefonica(ctx, resultado) {
    const ck = {};
    ['identidad', 'plan', 'precio', 'ddjj', 'traspaso', 'grabacion'].forEach((k) => { ck[k] = document.getElementById(`tel-${k}`).checked; });
    return accion(ctx, 'telefonica', { resultado, checklist: ck, medio: document.getElementById('tel-medio').value, duracionSeg: (Number(document.getElementById('tel-dur').value) || 0) * 60, grabacionId: document.getElementById('tel-grab').value, notas: document.getElementById('tel-notas').value }, resultado === 'conforme' ? 'Auditoría telefónica conforme.' : 'Registrada como no conforme.');
  }
  let espera = null;
  function verificarIdentidad(ctx) {
    clearTimeout(espera);
    espera = setTimeout(async () => {
      const e = ctx.state.edit;
      if (!e) return;
      try { const r = await svc().verificarIdentidad({ cuit: e.titular.cuit, dni: e.titular.dni, dnis: e.familiares.map((x) => x.dni) }); const antes = ctx.state.bloqueo; ctx.state.bloqueo = r.bloqueado ? r.mensaje : ''; if (antes !== ctx.state.bloqueo) ctx.render(); } catch (err) { /* sin conexión: lo revisa el servidor al guardar */ }
    }, 350);
  }
})(window);
