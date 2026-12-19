/* ==========================================================================
   Sistema de Gestión en Salud · Credenciales: circuito de altas (pantallas compartidas)
   ---------------------------------------------------------------------------
   Lo usan el módulo «Credenciales digitales», el legajo del afiliado (sección
   «Credenciales») y el Padrón General que consultan Prestaciones, Telemedicina
   y Liquidaciones:
   · etiqueta de cobertura: «Activo definitivo», «Provisorio (X días restantes)»,
     «Suspendido — falta documentación», «Baja manual» o «Baja»;
   · regla del plan y requisitos del alta del titular (por qué está habilitado o
     qué le falta, por ejemplo «Esperando acreditación de 1.ª cuota»);
   · tilde «Credencial habilitada: Activa / Baja» por integrante, con un
     mini-modal que pide el motivo (queda en el historial del legajo);
   · papeles por integrante: Aprobar, Observar y Carga manual por operador;
   · vista previa del enlace seguro del afiliado (la misma pantalla del celular).
   Las acciones van por SALUD.credServicio (servidor o demostración).
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon } = SALUD;
  const { datos, h } = SALUD;
  const C = SALUD.credenciales;
  const CA = SALUD.credAlta;
  const esc = h.esc;
  const svc = () => SALUD.credServicio;
  const db = () => datos.db;
  const hoy = () => h.hoy();
  /** Dirección y los usuarios con permiso explícito de Credenciales; el resto, solo lectura. */
  const opera = () => SALUD.modelo.operaCredenciales(datos.usuario);
  const fechaHora = (iso) => (iso ? `${h.fecha(String(iso).slice(0, 10))} ${String(iso).slice(11, 16)}` : '—');
  const nombreTitular = (a) => (a ? `${a.apellido || ''}, ${a.nombre || ''}`.replace(/^, |, $/g, '') : '—');
  const miembroDe = (a, id) => (a ? C.miembros(a).find((m) => m.miembroId === id) || null : null);
  const TONO_BADGE = { verde: 'cyan', ambar: 'amber', rojo: 'magenta', gris: 'outline' };

  async function correr(fn, ok, despues) {
    try {
      const r = await fn();
      if (ok) ui.toast(typeof ok === 'function' ? ok(r) : ok);
      return r;
    } catch (e) {
      ui.toast(e.message, 'warn');
      return null;
    } finally {
      if (despues) setTimeout(despues, 0);
    }
  }
  const alCerrar = (despues) => (despues ? () => setTimeout(despues, 0) : undefined);

  /* ---------- Etiquetas ---------- */
  /** Etiqueta de cobertura (Padrón General, Prestaciones, legajo). */
  function chipCobertura(cob, { detalle = true } = {}) {
    if (!cob) return '<span class="muted">—</span>';
    const manual = cob.manual && cob.habilitado;
    const sub = detalle && cob.detalle && cob.detalle !== 'Habilitación manual' ? `<span class="sub-line">${esc(cob.detalle)}</span>` : '';
    return `<span class="cob-chip tono-${esc(cob.tono)}"><i aria-hidden="true"></i>${esc(cob.texto)}</span>${manual ? ' <span class="cob-manual" title="Control interno: habilitada a mano, por encima de las reglas automáticas">Habilitación manual</span>' : ''}${sub}`;
  }
  /** Estado de un papel del grupo familiar. */
  function chipPapel(p) {
    const e = CA.ESTADO_PAPEL[p.estado] || { texto: p.estado, tono: 'ambar' };
    return ui.badge(e.corto || e.texto, TONO_BADGE[e.tono] || 'neutral');
  }
  /** ¿Por qué el titular está habilitado o qué le falta? */
  function indicador(a) {
    const i = CA.indicadorTitular(db(), a, hoy());
    return `<span class="cred-indicador tono-${esc(i.tono)}">${icon(i.ok ? 'check-circle' : i.tono === 'rojo' ? 'alert' : 'clock', 'i-sm')}<span>${esc(i.texto)}</span></span>`;
  }
  /** Estado de la credencial con la cuenta regresiva de la provisoria. */
  function estadoCredencial(d, cred, h0) {
    const e = C.estadoEfectivo(d, cred, h0);
    const tono = (C.ESTADOS[e] || C.ESTADOS.sin_emitir).tono;
    const txt = e === 'provisoria' ? CA.textoProvisoria(C.diasProvisoria(cred, h0)) : C.etiqueta(e);
    const tipo = cred && C.valida(e) && e !== 'provisoria' ? (cred.tipo === 'definitiva' || !cred.tipo ? 'Activa definitiva' : '') : '';
    return `<span class="badge cred-badge tono-${tono}">${esc(txt)}</span>${tipo && e === 'activa' ? `<span class="sub-line">${esc(tipo)}</span>` : ''}`;
  }
  /** Requisitos del plan, uno por renglón (✓ cumplido / reloj pendiente). */
  function listaRequisitos(est) {
    return `<ul class="cred-req">${est.requisitos.map((r) => `<li class="${r.ok ? 'is-ok' : 'is-falta'}">${icon(r.ok ? 'check-circle' : 'clock', 'i-sm')}<div><strong>${esc(r.nombre)}</strong><span>${r.ok ? esc([r.detalle, r.en ? h.fecha(String(r.en).slice(0, 10)) : '', r.por ? `por ${r.por}` : ''].filter(Boolean).join(' · ')) : esc(r.falta)}</span></div></li>`).join('')}</ul>`;
  }
  /** Requisitos en chips cortos (tabla de altas). */
  const chipsRequisitos = (est) => `<span class="cred-req-chips">${est.requisitos.map((r) => `<span class="${r.ok ? 'is-ok' : 'is-falta'}" title="${esc(r.ok ? r.detalle || r.nombre : r.falta)}">${r.ok ? '✓' : '○'} ${esc(r.nombre)}</span>`).join('')}</span>`;

  /** Tilde «Credencial habilitada: Activa / Baja» (botón con rol de interruptor). */
  function tilde(a, m, cob, attr) {
    const on = !!(cob && cob.habilitado);
    const puede = opera();
    const titulo = puede ? (on ? 'Dar de baja la credencial (pide el motivo)' : 'Dar de alta la credencial (pide el motivo)') : 'Solo lectura: lo cambian Dirección y los usuarios con permiso de Credenciales';
    return `<button type="button" class="cred-tilde${on ? ' is-on' : ''}" role="switch" aria-checked="${on}" aria-label="Credencial habilitada de ${esc(m.nombre)}: ${on ? 'Activa' : 'Baja'}" title="${esc(titulo)}" ${puede ? `${attr}="cred-tilde" data-af="${esc(a.id)}" data-miembro="${esc(m.miembroId)}" data-accion="${on ? 'baja' : 'alta'}"` : 'disabled'}><span class="track" aria-hidden="true"></span><span class="cred-tilde-txt">${on ? 'Activa' : 'Baja'}</span></button>`;
  }

  /* ---------- Sección «Credenciales» del legajo ---------- */
  /** Papeles de un familiar, con los botones de validación. */
  function papelesMiembro(s, attr, puede) {
    if (!s) return '';
    return `<ul class="cred-papeles">${s.papeles.map((p) => {
      const arch = CA.vigentes(p.registro);
      const ver = arch.filter((x) => x.docId).map((x, i) => `<button type="button" class="link small" ${attr}="cred-ver-doc" data-doc="${esc(x.docId)}">${esc(x.cara ? (CA.CARAS[x.cara] || x.cara) : arch.length > 1 ? `Archivo ${i + 1}` : 'Ver')}</button>`).join(' · ');
      const botones = puede && p.estado === 'recibido' && p.registro
        ? `<span class="cred-papel-btns"><button type="button" class="btn btn-xs btn-primary" ${attr}="cred-aprobar" data-papel="${esc(p.registro.id)}">${icon('check', 'i-sm')} Aprobar</button><button type="button" class="btn btn-xs btn-ghost" ${attr}="cred-observar" data-papel="${esc(p.registro.id)}">Observar</button></span>`
        : '';
      const caras = p.caras && p.estado === 'parcial' ? ` · falta ${p.caras.filter((c) => !c.cargada).map((c) => c.nombre.toLowerCase()).join(' y ')}` : '';
      const origen = p.registro && p.registro.origen === 'ficha' ? ' · validada en la Ficha' : p.registro && p.estado === 'recibido' ? ` · ${p.registro.origen === 'enlace' ? 'por el afiliado (enlace)' : 'carga manual'}` : '';
      return `<li><div><span class="cred-papel-nombre">${esc(p.corto)}</span> ${chipPapel(p)}<span class="sub-line">${esc(`${caras}${origen}`.replace(/^ · /, ''))}${ver ? `${caras || origen ? ' · ' : ''}${ver}` : ''}</span>${p.observacion ? `<span class="sub-line cred-obs">Observado: ${esc(p.observacion)}</span>` : ''}</div>${botones}</li>`;
    }).join('')}</ul>`;
  }

  /**
   * Legajo: regla del plan y requisitos del alta, cada integrante (credencial, papeles, cobertura y tilde)
   * y los botones del circuito. attr: 'data-action' en una página o 'data-maction' dentro de un modal.
   */
  function seccionLegajo(a, { attr = 'data-action', historial = 15 } = {}) {
    const d = db();
    const h0 = hoy();
    const alta = CA.altaDe(d, a.id);
    const est = alta ? CA.estadoAlta(d, alta, h0) : null;
    const familia = CA.situacionFamilia(d, a, h0);
    const puede = opera();
    const conPendientes = !!(alta && alta.activadaEn && familia.some((s) => !s.completo));
    const pideCuota = !!(alta && est && est.regla.requisitos.includes('cuota') && !alta.cuota && !(est.requisitos.find((r) => r.id === 'cuota') || {}).ok);
    const plan = alta && SALUD.ventas ? SALUD.ventas.planCorto(CA.fichaDe(d, alta) || { unidad: alta.unidad, modalidad: alta.modalidad }) : '';
    const botones = [
      puede && pideCuota && a.estado === 'activo' ? `<button type="button" class="btn btn-sm btn-primary" ${attr}="cred-cuota" data-af="${esc(a.id)}">${icon('coins', 'i-sm')} Confirmar 1.ª cuota</button>` : '',
      puede && conPendientes ? `<button type="button" class="btn btn-sm" ${attr}="cred-enlace" data-af="${esc(a.id)}">${icon('phone', 'i-sm')} Abrir link del afiliado (vista previa)</button>` : '',
      puede && conPendientes ? `<button type="button" class="btn btn-sm btn-ghost" ${attr}="cred-carga" data-af="${esc(a.id)}">${icon('upload', 'i-sm')} Carga manual por operador</button>` : ''
    ].filter(Boolean).join('');
    const filas = C.miembros(a).map((m) => {
      const cred = C.credencialDe(d, a.id, m.miembroId);
      const s = m.titular ? null : familia.find((x) => x.miembro.miembroId === m.miembroId);
      return { m, cred, s, cob: CA.coberturaPersona(d, a, m.miembroId, h0) };
    });
    const tabla = ui.table({
      cols: [
        { label: 'Integrante', primary: true, cell: (x) => `${esc(x.m.nombre)}<span class="sub-line">${esc(x.m.parentesco)}${x.m.dni ? ` · DNI ${esc(x.m.dni)}` : ''}</span>` },
        { label: 'Credencial', cell: (x) => `${x.cred ? `<span class="mono small">${esc(x.cred.numero)}</span><br>` : ''}${estadoCredencial(d, x.cred, h0)}` },
        { label: 'Papeles', cell: (x) => (x.m.titular ? `<span class="small muted">${alta ? 'Presentados y validados en la Ficha' : 'Alta anterior al circuito de Fichas'}</span>` : x.s && x.s.papeles.length ? papelesMiembro(x.s, attr, puede) : '<span class="muted">—</span>') },
        { label: 'Cobertura (Padrón General)', cell: (x) => chipCobertura(x.cob) },
        { label: 'Credencial habilitada', cls: 'cred-col-tilde', cell: (x) => tilde(a, x.m, x.cob, attr) }
      ],
      rows: filas,
      emptyIcon: 'users'
    });
    const resumenAlta = !alta
      ? `<p class="small muted">${icon('info', 'i-sm')} Afiliado anterior al circuito de Fichas: su credencial se emite desde el padrón (pestaña Afiliados). El tilde de alta y baja manual funciona igual.</p>`
      : `<div class="cred-alta-cab">
          <div class="grow"><p class="cred-alta-regla"><strong>${esc(plan || 'Plan')}</strong> · Regla del alta automática: ${esc(est.regla.texto)}.</p>${indicador(a)}</div>
          ${alta.fichaNumero ? `<span class="small muted">Ficha ${esc(alta.fichaNumero)}</span>` : ''}
        </div>
        ${listaRequisitos(est)}
        ${alta.activadaEn && conPendientes ? `<p class="small mt">${icon('clock', 'i-sm')} Provisorias hasta el <strong>${h.fecha(CA.calendario(alta, h0).vence)}</strong> (${CA.calendario(alta, h0).quedan} días). El robot reclama los papeles por mail y WhatsApp los días 1, 7, 12 y 15.</p>` : ''}`;
    return `<section class="cred-legajo" aria-label="Credenciales del grupo familiar">
        ${resumenAlta}
        ${botones ? `<div class="row mt cred-legajo-btns">${botones}</div>` : ''}
        <div class="mt">${tabla}</div>
        ${puede ? '' : '<p class="small muted mt">Modo lectura: los tildes, la validación de papeles y la 1.ª cuota los operan Dirección y los usuarios con permiso de Credenciales.</p>'}
        ${historial ? `<h3 class="ficha-title mt">${icon('history', 'i-sm')} Historial del legajo</h3>${tablaHistorial(a, historial)}` : ''}
      </section>`;
  }

  /** Historial del legajo: cambio, integrante, usuario, fecha, hora y motivo. */
  function tablaHistorial(a, limite = 15) {
    const filas = CA.historialDe(db(), a.id).slice(0, limite);
    return ui.table({
      cols: [
        { label: 'Fecha y hora', cell: (x) => `${h.fecha(String(x.en).slice(0, 10))}<span class="sub-line mono">${esc(String(x.en).slice(11, 16))}</span>` },
        { label: 'Cambio', primary: true, cell: (x) => `${esc(CA.ACCIONES[x.accion] || x.accion)}<span class="sub-line">${esc(x.detalle || '')}</span>` },
        { label: 'Integrante', cell: (x) => esc((miembroDe(a, x.miembroId) || {}).nombre || '—') },
        { label: 'Usuario', cell: (x) => esc(x.por || '—') },
        { label: 'Motivo', cell: (x) => esc(x.motivo || '—') }
      ],
      rows: filas,
      empty: 'Sin cambios registrados todavía.',
      emptyIcon: 'history'
    });
  }

  /* ---------- Mini-modales ---------- */
  /** Alta o baja manual: pide el motivo (de la lista o escrito) para evitar clics accidentales. */
  function modalManual(afiliadoId, miembroId, accion, despues) {
    const a = C.titularDe(db(), afiliadoId);
    const m = miembroDe(a, miembroId);
    if (!m) return;
    const baja = accion === 'baja';
    const cob = CA.coberturaPersona(db(), a, miembroId, hoy());
    ui.modal({
      title: baja ? `Dar de baja la credencial de ${m.nombre}` : `Dar de alta la credencial de ${m.nombre}`,
      sub: baja
        ? 'Pasa al instante a «Baja manual»: el token se bloquea y figura bloqueada en el Padrón General y en Prestaciones.'
        : 'Pasa al instante a «Activa» (con la etiqueta interna «Habilitación manual»): el token se reactiva y queda habilitada en el Padrón General y en Prestaciones.',
      size: 'narrow',
      submitLabel: baja ? 'Confirmar la baja' : 'Confirmar el alta',
      danger: baja,
      noAutofocus: true,
      body: `<p class="small">Ahora: ${chipCobertura(cob, { detalle: false })}</p>
        <fieldset class="cred-motivos"><legend>Motivo del cambio <span class="muted">(obligatorio)</span></legend>
          ${CA.MOTIVOS_MANUAL.map((x) => `<label class="cred-radio"><input type="radio" name="motivoSel" value="${esc(x)}"><span>${esc(x)}</span></label>`).join('')}
          <label class="cred-radio"><input type="radio" name="motivoSel" value="otro"><span>Otro motivo</span></label>
        </fieldset>
        <div class="field mt"><label for="cm-otro">Escribí el motivo (si elegiste «Otro motivo»)</label><input class="input" id="cm-otro" name="otro" maxlength="120"></div>
        <div class="field"><label for="cm-det">Detalle (opcional)</label><textarea class="input" id="cm-det" name="detalle" rows="2" maxlength="300"></textarea></div>
        <p class="small muted">Queda en el historial del legajo con tu usuario, la fecha, la hora y el motivo.</p>`,
      onMount(dlg) {
        const otro = dlg.querySelector('#cm-otro');
        otro.addEventListener('input', () => { if (otro.value.trim()) { const r = dlg.querySelector('input[name=motivoSel][value=otro]'); if (r) r.checked = true; } });
      },
      onSubmit(v, form) {
        const elegido = (form.querySelector('input[name=motivoSel]:checked') || {}).value || '';
        const motivo = elegido === 'otro' ? String(v.otro || '').trim() : elegido;
        if (!motivo) { ui.toast(elegido === 'otro' ? 'Escribí el motivo.' : 'Elegí o escribí el motivo del cambio.', 'warn'); return false; }
        correr(() => svc().manual({ afiliadoId, miembroId, accion, motivo, detalle: v.detalle || '' }), (r) => `${m.nombre}: ${r.despues}.`, despues);
        return undefined;
      },
      onClose: alCerrar(despues)
    });
  }

  /** 1.ª cuota acreditada (Génesis Híbrido y Directo). */
  function modalCuota(afiliadoId, despues) {
    const d = db();
    const a = C.titularDe(d, afiliadoId);
    const alta = CA.altaDe(d, afiliadoId);
    if (!a || !alta) return;
    const f = CA.fichaDe(d, alta);
    const mp = f && SALUD.ventas && SALUD.ventas.modalidadPagoDe ? SALUD.ventas.modalidadPagoDe(f) : null;
    ui.modal({
      title: `Confirmar la 1.ª cuota · ${nombreTitular(a)}`,
      sub: 'Con la 1.ª cuota acreditada (y el resto de los requisitos del plan), la credencial del titular pasa sola a Activa definitiva y la familia recibe las provisorias. No toca la cobranza: solo registra la acreditación.',
      size: 'narrow',
      submitLabel: 'Confirmar acreditación',
      body: ui.form([
        { name: 'fecha', label: 'Fecha de acreditación', type: 'date', required: true, max: hoy() },
        { name: 'medio', label: 'Medio de pago', type: 'select', required: true, options: CA.MEDIOS_CUOTA },
        { name: 'referencia', label: 'Referencia (n.º de operación, cupón o recibo)', placeholder: 'Opcional' }
      ], { fecha: hoy(), medio: mp ? mp.nombre : '' }),
      onSubmit(v) {
        correr(() => svc().confirmarCuota(afiliadoId, v), (r) => (r.activada ? `1.ª cuota confirmada: credencial del titular activa${r.provisorias ? ` y ${r.provisorias} ${r.provisorias === 1 ? 'provisoria' : 'provisorias'} para la familia` : ''}.` : `1.ª cuota confirmada. ${r.falta || ''}`.trim()), despues);
        return undefined;
      },
      onClose: alCerrar(despues)
    });
  }

  /** Observar un papel: el robot le avisa al titular por mail y WhatsApp. */
  function modalObservar(papelId, despues) {
    const p = datos.all('papelesCredencial').find((x) => x.id === papelId);
    if (!p) return;
    const a = C.titularDe(db(), p.afiliadoId);
    const m = miembroDe(a, p.miembroId);
    ui.modal({
      title: `Observar: ${(CA.PAPELES[p.papel] || {}).corto || 'papel'} de ${m ? m.nombre : 'un familiar'}`,
      sub: 'El papel vuelve a «Falta cargar» y el robot le avisa al titular por mail y por WhatsApp, con el motivo y un enlace nuevo para volver a cargarlo.',
      size: 'narrow',
      submitLabel: 'Observar y avisar',
      danger: true,
      body: ui.form([
        { name: 'motivo', label: 'Motivo', type: 'select', required: true, options: CA.MOTIVOS_OBSERVACION, placeholder: 'Elegí un motivo' },
        { name: 'detalle', label: 'Detalle para el afiliado (opcional)', type: 'textarea', placeholder: 'Ej.: el dorso salió movido; sacale la foto con buena luz y sin flash.' }
      ]),
      onSubmit(v) {
        correr(() => svc().observarPapel(papelId, v), (r) => `Papel observado.${r.avisos && r.avisos.length ? ` Aviso al titular por ${r.avisos.map((x) => (x.canal === 'whatsapp' ? 'WhatsApp' : 'mail')).join(' y ')}.` : ''}`, despues);
        return undefined;
      },
      onClose: alCerrar(despues)
    });
  }

  /** Carga manual por operador (el afiliado mandó los papeles por correo o por WhatsApp de recepción). */
  function modalCarga(afiliadoId, despues) {
    const a = C.titularDe(db(), afiliadoId);
    if (!a) return;
    const opciones = [];
    CA.situacionFamilia(db(), a, hoy()).forEach((s) => s.papeles.filter((p) => p.estado !== 'aprobado' && p.estado !== 'recibido').forEach((p) => opciones.push({ value: `${s.miembro.miembroId}|${p.id}`, label: `${s.miembro.nombre} (${s.miembro.parentesco}) · ${p.corto}${p.estado === 'parcial' ? ' (falta una cara)' : p.estado === 'observado' ? ' (observado)' : ''}` })));
    if (!opciones.length) { ui.toast('A ese grupo familiar no le falta cargar ningún papel (puede haber papeles esperando validación).'); if (despues) setTimeout(despues, 0); return; }
    ui.modal({
      title: `Carga manual por operador · ${nombreTitular(a)}`,
      sub: 'Para cuando el afiliado mandó los papeles por correo o por el WhatsApp de recepción. Queda como «Documentación recibida — Pendiente de validar» y en el historial con tu usuario.',
      size: 'narrow',
      submitLabel: 'Cargar papel',
      body: `${ui.form([
        { name: 'cual', label: 'Integrante y papel', type: 'select', required: true, options: opciones },
        { name: 'cara', label: 'Cara del DNI', type: 'select', options: [{ value: 'frente', label: 'Frente' }, { value: 'dorso', label: 'Dorso' }] }
      ])}<div class="field"><label for="cm-arch">Archivo (foto o PDF, hasta 8 MB)</label><input class="input" id="cm-arch" type="file" name="archivo" accept="image/jpeg,image/png,image/webp,application/pdf"></div>`,
      onMount(dlg) {
        const sel = dlg.querySelector('[name=cual]');
        const cara = dlg.querySelector('[name=cara]');
        const ver = () => { const f = cara.closest('.field'); if (f) f.hidden = !/\|dni$/.test(sel.value); };
        sel.addEventListener('change', ver);
        ver();
      },
      onSubmit(v, form) {
        const file = form.querySelector('[name=archivo]').files[0];
        if (!file) { ui.toast('Elegí el archivo del papel.', 'warn'); return false; }
        const [miembroId, papel] = String(v.cual || '').split('|');
        correr(() => svc().subirPapel(afiliadoId, { miembroId, papel, cara: papel === 'dni' ? v.cara || 'frente' : '', file }), (r) => (r.estado === 'parcial' ? 'Cargado. Falta la otra cara del DNI.' : 'Cargado: queda pendiente de validar.'), despues);
        return undefined;
      },
      onClose: alCerrar(despues)
    });
  }

  /** Vista previa del enlace seguro: la misma pantalla que ve el titular en el celular. */
  async function abrirEnlace(afiliadoId, despues) {
    const a = C.titularDe(db(), afiliadoId);
    if (!a || !root.PapelesAfiliado) return;
    let r;
    try { r = await svc().abrirEnlace(afiliadoId); } catch (e) { ui.toast(e.message, 'warn'); if (despues) setTimeout(despues, 0); return; }
    const servidor = datos.modo === 'servidor';
    ui.modal({
      title: 'Link del afiliado (vista previa)',
      sub: `Es lo que ve ${esc(a.nombre)} al abrir el enlace del mail o del WhatsApp: sin usuario ni clave, entra con el DNI del titular (${esc(a.dni || '—')}) y ve solo los papeles que faltan. ${servidor ? `Este enlace vence el ${h.fecha(String(r.vence).slice(0, 10))}.` : 'En la demostración, lo que subas queda cargado en la base de ejemplo.'}`,
      size: 'narrow',
      noFooter: true,
      noAutofocus: true,
      body: `<div class="pap-telefono"><div class="pap-telefono-barra"><span>9:41</span><span>${esc(servidor ? String(r.url || '').replace(/#.*$/, '#••••••') : 'papeles.html#••••••')}</span></div><div class="pap-hoja" id="pap-previa"></div></div>`,
      onMount(dlg) { root.PapelesAfiliado.montar(dlg.querySelector('#pap-previa'), r.adaptador, { vistaPrevia: true, dni: a.dni || '' }); },
      onClose: () => { Promise.resolve(servidor ? svc().recargar() : null).catch(() => {}).then(() => { if (despues) despues(); }); }
    });
  }

  /** Solo en el simulador: adelantar el reloj del circuito y correr el barrido. */
  function modalSimular(despues) {
    ui.modal({
      title: 'Simular paso de días',
      sub: 'Solo en el simulador: adelanta el reloj de las familias con credencial activa y corre el barrido automático. Así se ve el recordatorio del día 7, la alerta urgente del día 12 y, al día 15, cómo las provisorias sin papeles validados se suspenden solas y el token queda bloqueado.',
      size: 'narrow',
      submitLabel: 'Simular',
      body: ui.form([{ name: 'dias', label: '¿Cuánto tiempo pasa?', type: 'select', required: true, options: [{ value: '1', label: '1 día' }, { value: '3', label: '3 días' }, { value: '7', label: '7 días' }, { value: 'vencimiento', label: 'Hasta el día 15: vencimiento de las provisorias' }] }], { dias: 'vencimiento' }),
      onSubmit(v) {
        correr(() => svc().simularDias(v.dias === 'vencimiento' ? 'vencimiento' : Number(v.dias)), (r) => `Listo: ${r.suspendidas} ${r.suspendidas === 1 ? 'provisoria suspendida' : 'provisorias suspendidas'} (token bloqueado) · ${r.avisos} ${r.avisos === 1 ? 'aviso' : 'avisos'} del robot.`, despues);
        return undefined;
      },
      onClose: alCerrar(despues)
    });
  }

  /**
   * Acciones del circuito para el mapa de acciones de una vista (data-action) o de un modal (data-maction).
   * `despues(el)` se llama al terminar (por ejemplo, para volver a abrir el legajo del afiliado).
   */
  function acciones(despues) {
    const luego = (el) => (despues ? () => despues(el) : null);
    return {
      'cred-tilde': (el) => modalManual(el.dataset.af, el.dataset.miembro, el.dataset.accion, luego(el)),
      'cred-cuota': (el) => modalCuota(el.dataset.af, luego(el)),
      'cred-enlace': (el) => abrirEnlace(el.dataset.af, luego(el)),
      'cred-carga': (el) => modalCarga(el.dataset.af, luego(el)),
      'cred-observar': (el) => modalObservar(el.dataset.papel, luego(el)),
      'cred-aprobar': (el) => correr(() => svc().aprobarPapel(el.dataset.papel), (r) => (r.reactivada ? 'Papel aprobado: la credencial suspendida se reactivó como Activa definitiva.' : r.definitiva ? 'Papel aprobado: la provisoria pasó a Activa definitiva.' : 'Papel aprobado.'), luego(el)),
      'cred-ver-doc': (el) => { const doc = datos.all('documentos').find((x) => x.id === el.dataset.doc); if (doc) datos.abrirArchivo(doc); else ui.toast('No se encontró el archivo.', 'warn'); },
      'cred-simular': (el) => modalSimular(luego(el)),
      'cred-barrido': (el) => correr(() => svc().barrido(), (r) => `Barrido hecho: ${r.activadas} ${r.activadas === 1 ? 'alta activada' : 'altas activadas'} · ${r.suspendidas} ${r.suspendidas === 1 ? 'suspendida' : 'suspendidas'} · ${r.avisos} ${r.avisos === 1 ? 'aviso' : 'avisos'}.`, luego(el))
    };
  }

  /* ---------- Padrón General ---------- */
  const FILTROS = [
    ['', 'Todas las coberturas'],
    ['habilitados', 'Habilitados para prestaciones'],
    ['definitivo', 'Activo definitivo'],
    ['manual', 'Habilitación manual'],
    ['provisorio', 'Provisorio'],
    ['suspendido', 'Suspendido — falta documentación'],
    ['baja_manual', 'Baja manual'],
    ['baja', 'Baja'],
    ['pendiente', 'Pendiente de alta'],
    ['otros', 'Sin credencial o vencida']
  ];
  function pasaFiltro(x, f) {
    const c = x.cobertura || {};
    if (!f) return true;
    if (f === 'habilitados') return !!c.habilitado;
    if (f === 'manual') return !!(c.manual && c.habilitado);
    if (f === 'suspendido') return c.clave === 'suspendido';
    if (f === 'otros') return ['sin_credencial', 'vencida'].includes(c.clave);
    return c.clave === f;
  }
  /**
   * Tabla del Padrón General (una fila por persona). st: { q, cob, todos }. enlace: el titular abre su legajo
   * en Credenciales (solo para quien ve el módulo).
   */
  function padron(filas, st, { enlace = false, accionVerMas = 'padron-todos' } = {}) {
    const lista = filas.filter((x) => pasaFiltro(x, st.cob || '') && h.coincide(st.q || '', x.nombre, x.dni, x.titularNombre, x.numeroAfiliado, x.credencial, x.plan, x.unidad))
      .sort((x, y) => String(x.titularNombre).localeCompare(String(y.titularNombre), 'es') || (x.titular ? -1 : y.titular ? 1 : 0));
    const n = (fn) => filas.filter(fn).length;
    const max = st.todos ? lista.length : 150;
    return `<div class="grid grid-kpi">
        ${ui.kpi({ label: 'Activos definitivos', value: h.num(n((x) => x.cobertura.clave === 'definitivo')), hint: `${h.num(n((x) => x.cobertura.manual && x.cobertura.habilitado))} por habilitación manual`, ic: 'check-circle' })}
        ${ui.kpi({ label: 'Provisorios', value: h.num(n((x) => x.cobertura.clave === 'provisorio')), hint: 'Habilitados hasta que venzan los 15 días', ic: 'clock', tone: n((x) => x.cobertura.clave === 'provisorio') ? 'amber' : '' })}
        ${ui.kpi({ label: 'Bloqueados', value: h.num(n((x) => !x.cobertura.habilitado && ['suspendido', 'baja_manual', 'baja'].includes(x.cobertura.clave))), hint: 'Suspendidos por documentación, baja manual o baja', ic: 'lock', tone: 'magenta' })}
        ${ui.kpi({ label: 'Personas en el padrón', value: h.num(filas.length), hint: `${h.num(n((x) => x.cobertura.habilitado))} habilitadas para prestaciones`, ic: 'users' })}
      </div>
      <div class="toolbar">
        ${h.buscador(st.q || '', 'Buscar persona, DNI, titular, número o plan…')}
        <select class="select sm" data-change="padron-cob" aria-label="Filtrar por cobertura">${FILTROS.map(([v, t]) => `<option value="${v}"${(st.cob || '') === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <span class="grow"></span><span class="muted small">${h.num(lista.length)} ${lista.length === 1 ? 'persona' : 'personas'}</span>
      </div>
      ${ui.table({
        cols: [
          { label: 'Persona', primary: true, cell: (x) => `${esc(x.nombre)}<span class="sub-line">${esc(x.parentesco)}${x.dni ? ` · DNI ${esc(x.dni)}` : ''}</span>` },
          { label: 'Titular', cell: (x) => `${enlace ? `<a class="link" href="#credenciales-${esc(x.afiliadoId)}">${esc(x.titularNombre)}</a>` : esc(x.titularNombre)}<span class="sub-line mono">${esc(x.numeroAfiliado)}</span>` },
          // Sin casilleros vacíos: quien todavía no tiene credencial lo dice
          { label: 'N.º de credencial', cell: (x) => (x.credencial ? `<span class="mono">${esc(x.credencial)}</span>` : `<span class="muted small">${x.cobertura && x.cobertura.clave === 'pendiente' ? 'Se emite al cumplir el alta' : 'Sin emitir'}</span>`) },
          { label: 'Unidad · plan', cell: (x) => `${esc(x.unidad)}<span class="sub-line">${esc(x.plan || 'Plan sin asignar')}</span>` },
          { label: 'Cobertura', cell: (x) => chipCobertura(x.cobertura) }
        ],
        rows: lista.slice(0, max),
        empty: filas.length ? 'No hay personas con ese filtro.' : 'Todavía no hay personas en el padrón.',
        emptyIcon: 'users'
      })}
      ${lista.length > max ? `<p class="mt"><button class="btn btn-sm btn-ghost" data-action="${esc(accionVerMas)}">Ver las ${h.num(lista.length)}</button></p>` : ''}
      <p class="small muted mt">${icon('info', 'i-sm')} Verde: habilitado pleno para prestaciones y liquidaciones. Ámbar: habilitado de forma provisoria hasta el vencimiento. Rojo: bloqueado para prestaciones y con el token inhabilitado.</p>`;
  }

  SALUD.credAltaUI = { chipCobertura, chipPapel, indicador, listaRequisitos, chipsRequisitos, estadoCredencial, seccionLegajo, tablaHistorial, papelesMiembro, modalManual, modalCuota, modalObservar, modalCarga, abrirEnlace, modalSimular, acciones, padron, opera, correr };
})(window);
