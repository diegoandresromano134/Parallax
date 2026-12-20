/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · Prestadores y convenios
   Padrón y legajo del prestador: datos (tipo editable; especialidad
   obligatoria para el Médico Particular), habilitaciones leídas con IA,
   contratos, listas de valores versionadas con comparativo ítem por ítem y
   aprobación, auditorías, liquidaciones, legales y documentación.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc, prestacional: P } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const PROVINCIAS = ['', 'CABA', 'Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán'];
  const ESTADOS = ['Activo', 'En alta', 'Suspendido', 'Baja'];
  const ICONO_TIPO = (t) => (/farmacia/i.test(t) ? 'package' : /odonto/i.test(t) ? 'heart' : /m[eé]dico/i.test(t) ? 'stethoscope' : 'office');
  const puede = (col = 'prestadores') => datos.escribe(col);
  const prestador = (id) => datos.get('prestadores', id);
  const docDe = (id) => (id ? datos.get('documentos', id) : null);
  const pct = (n, dec = 2) => (n == null ? '—' : `${n > 0 ? '+' : ''}${Number(n).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec })} %`);
  const claseVar = (n) => (n == null ? '' : n > 0 ? 'var-sube' : n < 0 ? 'var-baja' : 'muted');
  const venceBadge = (vence) => {
    const e = P.estadoVencimiento(vence);
    return e === 'vencida' ? ui.badge(`Venció ${h.fecha(vence)}`, 'magenta', true) : e === 'por vencer' ? ui.badge(`Vence ${h.fecha(vence)}`, 'grad', true) : e === 'vigente' ? ui.badge(`Vigente hasta ${h.fecha(vence)}`, 'cyan') : ui.badge('Sin vencimiento', 'outline');
  };

  /* ======================================================================
     Ayudas compartidas (también las usan Auditorías y Liquidaciones)
     ====================================================================== */
  const PUI = () => SALUD.prestacionalUI;
  // Solapa «Comparador entre empresas (IA)» (js/comparador-ui.js)
  const CMP = () => SALUD.comparadorUI;
  const veArea = (a) => datos.veArea(a);
  const nombresEmpresas = (ids) => (ids || []).map(P.nombreEmpresa).filter(Boolean);
  /** Contratos del prestador (de la empresa elegida, si hay una: los que no dicen empresa valen para todas). */
  const contratosDe = (pid, emp) => datos.where('contratosPrest', (x) => x.prestadorId === pid && (!emp || !x.unidad || P.idEmpresa(x.unidad) === emp)).sort((a, b) => String(b.vigenciaDesde).localeCompare(String(a.vigenciaDesde)));
  const opcionesPrestadores = () => datos.all('prestadores').filter((p) => p.estado !== 'Baja').sort((a, b) => P.nombre(a).localeCompare(P.nombre(b), 'es')).map((p) => ({ value: p.id, label: `${P.nombre(p)} · ${p.tipo}${p.especialidad ? ` (${p.especialidad})` : ''}` }));

  /** Aplica operaciones (insert / update) en un solo lote. */
  function aplicarOps(ops) {
    datos.lote(() => ops.forEach((o) => (o.op === 'insert' ? datos.insert(o.col, o.rec) : datos.update(o.col, o.id, o.patch))));
  }

  /** Sube un archivo al legajo del prestador y lo lee (IA en el servidor; CSV sin IA en la demostración). */
  async function leerDocumento(tipo, pid, file, categoria) {
    const f = /^image\/(jpeg|png|webp)/.test(file.type) ? await h.redimensionarImagen(file, { max: 2400 }) : file;
    const doc = await datos.subirArchivo(f, { entidad: 'prestador', entidadId: pid, categoria });
    if (datos.modo === 'servidor') {
      try { return { doc, datos: (await datos.api('/api/ia/prestacional', { json: { tipo, documentoId: doc.id, prestadorId: pid } })).datos }; } catch (e) { return { doc, error: e.message }; }
    }
    if ((tipo === 'valores' || tipo === 'factura') && /\.(csv|tsv|txt)$/i.test(file.name)) {
      const filas = P.leerCsv(await file.text());
      const m = P.detectarColumnas(filas, tipo === 'valores' ? ['codigo', 'descripcion', 'valor'] : ['codigo', 'descripcion', 'valor', 'fecha', 'afiliado', 'cantidad', 'autorizacion']);
      if (!m) return { doc, error: 'No se encontraron columnas de código y valor en la planilla.' };
      return { doc, datos: tipo === 'valores' ? { origen: 'planilla', conIA: false, confianza: 'media', vigencia_desde: '', observaciones: 'Columnas detectadas por sus nombres (sin IA).', grupos: [{ grupo: 'Valores generales', ambito: 'Ambos', items: P.itemsDesdeFilas(filas, m) }] } : { origen: 'planilla', conIA: false, lineas: P.lineasDesdeFilas(filas, m) } };
    }
    return { doc, error: 'En la demostración la lectura automática no está disponible (en tu servidor, con la clave de la API de Claude). Las planillas en CSV sí se leen.' };
  }

  /** Zona para subir archivos que lee la IA. */
  function zonaIA({ id, titulo, ayuda, accept, multiple = false, leyendo = false }) {
    return `<label class="cert-zona${leyendo ? ' is-leyendo' : ''}" data-zona="${id}">
      <span class="cert-zona-ico">${leyendo ? '<span class="spinner"></span>' : icon('sparkles')}</span>
      <span class="grow"><strong>${leyendo ? 'Leyendo con IA…' : esc(titulo)}</strong><span class="small muted">${esc(ayuda)}</span></span>
      <span class="btn btn-sm btn-primary">${icon('upload', 'i-sm')} Subir</span>
      <input type="file" hidden data-subir-ia="${id}" accept="${accept}"${multiple ? ' multiple' : ''}${leyendo ? ' disabled' : ''}>
    </label>`;
  }
  function conectarZonas(acciones) {
    document.querySelectorAll('#view input[data-subir-ia]').forEach((inp) => inp.addEventListener('change', () => { if (inp.files.length && acciones[inp.dataset.subirIa]) acciones[inp.dataset.subirIa](Array.from(inp.files)); }));
    document.querySelectorAll('#view [data-zona]').forEach((z) => ['dragover', 'dragleave', 'drop'].forEach((t) => z.addEventListener(t, (e) => {
      e.preventDefault();
      z.classList.toggle('is-drag', t === 'dragover');
      if (t === 'drop' && e.dataTransfer.files.length && acciones[z.dataset.zona]) acciones[z.dataset.zona](Array.from(e.dataTransfer.files));
    })));
  }
  let leyendo = null; // qué zona está leyendo
  const marcarLeyendo = (zona) => { leyendo = zona; SALUD.app.render(); };

  /* ======================================================================
     Alta y edición del prestador
     ====================================================================== */
  function proximoCodigo() {
    const n = Math.max(0, ...datos.all('prestadores').map((p) => Number(String(p.codigo || '').replace(/\D/g, '')) || 0)) + 1;
    return `PR-${String(n).padStart(4, '0')}`;
  }
  function agregarACatalogo(id, valor) {
    const c = datos.get('catalogos', id);
    const agregados = Array.from(new Set(((c && c.agregados) || []).concat(valor)));
    const quitados = ((c && c.quitados) || []).filter((x) => x !== valor);
    if (c) datos.update('catalogos', id, { agregados, quitados }); else datos.insert('catalogos', { id, agregados, quitados });
  }

  SALUD.forms.prestador = function (id) {
    if (!puede()) return ui.toast('Tu usuario no puede modificar prestadores.', 'warn');
    const p = id ? prestador(id) : null;
    const tipos = P.tiposPrestador(datos.db);
    const esps = P.especialidades(datos.db);
    const planes = datos.all('planes').map((x) => x.nombre);
    const v = Object.assign({ codigo: proximoCodigo(), tipo: tipos[0], estado: 'En alta', condicionIva: 'Exento', provincia: 'CABA', unidades: P.EMPRESAS.map((e) => e.nombre) }, p || {}, p ? { zona: P.zonaDe(p) || '', unidades: nombresEmpresas(P.unidadesDe(p)) } : {}, p && p.contacto ? { telefono: p.contacto.telefono, email: p.contacto.email, web: p.contacto.web, responsable: p.contacto.responsable, telResponsable: p.contacto.telResponsable, emailFacturacion: p.contacto.emailFacturacion } : {});
    const nuevaOpcion = { value: '__nuevo', label: '＋ Agregar otro…' };
    ui.modal({
      title: p ? `Editar ${P.nombre(p)}` : 'Nuevo prestador',
      sub: p ? '' : 'Después vas a poder subir sus habilitaciones, el contrato y la planilla de valores: la IA completa los datos.',
      size: 'wide',
      body: ui.form([
        { type: 'section', label: 'Tipo de prestador' },
        { name: 'tipo', label: 'Tipo de prestador', type: 'select', options: tipos.map((t) => ({ value: t, label: t })).concat(nuevaOpcion), required: true },
        { name: 'tipoNuevo', label: 'Nuevo tipo', placeholder: 'Por ejemplo: Centro de diagnóstico, Laboratorio, Kinesiología…', attrs: 'data-solo="tipo-nuevo"' },
        { name: 'especialidad', label: 'Especialidad del médico', type: 'select', options: [{ value: '', label: 'Elegí la especialidad' }].concat(esps.map((e) => ({ value: e, label: e })), nuevaOpcion), attrs: 'data-solo="medico"' },
        { name: 'especialidadNueva', label: 'Nueva especialidad', attrs: 'data-solo="esp-nueva"' },
        { name: 'matricula', label: 'Matrícula profesional', placeholder: 'MN 12.345 / MP 3.456', attrs: 'data-solo="medico"' },
        { type: 'section', label: 'Identificación' },
        { name: 'codigo', label: 'N.º de prestador', required: true },
        { name: 'estado', label: 'Estado', type: 'select', options: ESTADOS },
        { name: 'razonSocial', label: 'Razón social o nombre', required: true },
        { name: 'nombreFantasia', label: 'Nombre de fantasía' },
        { name: 'cuit', label: 'CUIT', attrs: 'data-validate="cuit" inputmode="numeric"' },
        { name: 'condicionIva', label: 'Condición frente al IVA', type: 'select', options: ['Responsable Inscripto', 'Exento', 'Monotributo'] },
        { name: 'iibb', label: 'Ingresos Brutos' },
        { name: 'complejidad', label: 'Nivel de complejidad', type: 'select', options: ['', 'Baja', 'Media', 'Alta'] },
        { name: 'camas', label: 'Camas de internación', type: 'number', min: 0 },
        { name: 'zona', label: 'Zona de cobertura', type: 'select', options: [{ value: '', label: 'Elegí la zona' }].concat(P.ZONAS.map((z) => ({ value: z, label: z }))), required: true, hint: 'La usa el Buscador de valores por zona para comparar prestadores.' },
        { name: 'unidades', label: 'Empresas que atiende', type: 'checks', options: P.EMPRESAS.map((e) => e.nombre), span: 2, hint: 'Care Salud, Celius o MyC: cada empresa tiene su convenio.' },
        { type: 'section', label: 'Domicilio y contacto' },
        { name: 'domicilio', label: 'Calle y número', span: 2 },
        { name: 'localidad', label: 'Localidad' },
        { name: 'partido', label: 'Partido / departamento' },
        { name: 'provincia', label: 'Provincia', type: 'select', options: PROVINCIAS },
        { name: 'cp', label: 'Código postal' },
        { name: 'telefono', label: 'Teléfono', type: 'tel' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'web', label: 'Sitio web' },
        { name: 'emailFacturacion', label: 'Email de facturación', type: 'email' },
        { name: 'responsable', label: 'Responsable del convenio' },
        { name: 'telResponsable', label: 'Teléfono del responsable', type: 'tel' },
        { type: 'section', label: 'Pago y cartilla' },
        { name: 'banco', label: 'Banco' },
        { name: 'cbu', label: 'CBU / CVU', maxlength: 22 },
        { name: 'planes', label: 'Planes en los que está en cartilla', type: 'checks', options: planes },
        { name: 'notas', label: 'Observaciones', type: 'textarea', span: 2 }
      ], v),
      onMount(d, form) {
        const campo = (sel) => form.querySelector(`[data-solo="${sel}"]`);
        const mostrar = (sel, si) => { const el = campo(sel); if (!el) return; const f = el.closest('.field'); f.hidden = !si; el.required = !!si && sel !== 'esp-nueva-x'; };
        const actualizar = () => {
          const tipo = form.tipo.value;
          const medico = tipo === '__nuevo' ? /m[eé]dico/i.test(form.tipoNuevo.value) && /particular/i.test(form.tipoNuevo.value) : P.esMedico({ tipo });
          mostrar('tipo-nuevo', tipo === '__nuevo');
          form.querySelectorAll('[data-solo="medico"]').forEach((el) => { el.closest('.field').hidden = !medico; });
          form.especialidad.required = medico;
          form.matricula.required = false;
          mostrar('esp-nueva', medico && form.especialidad.value === '__nuevo');
        };
        form.addEventListener('change', actualizar);
        form.addEventListener('input', (e) => { if (e.target.name === 'tipoNuevo') actualizar(); });
        actualizar();
      },
      onSubmit(val) {
        let tipo = val.tipo;
        if (tipo === '__nuevo') {
          tipo = String(val.tipoNuevo || '').trim();
          if (!tipo) { ui.toast('Escribí el nuevo tipo de prestador.', 'warn'); return false; }
          agregarACatalogo('tiposPrestador', tipo);
        }
        let especialidad = '';
        if (P.esMedico({ tipo })) {
          especialidad = val.especialidad === '__nuevo' ? String(val.especialidadNueva || '').trim() : val.especialidad;
          if (!especialidad) { ui.toast('Para un Médico Particular la especialidad es obligatoria.', 'warn'); return false; }
          if (val.especialidad === '__nuevo') agregarACatalogo('especialidades', especialidad);
        }
        const unidades = (val.unidades || []).map(P.idEmpresa).filter(Boolean);
        if (!unidades.length) { ui.toast('Elegí al menos una empresa: Care Salud, Celius o MyC.', 'warn'); return false; }
        if (!val.zona) { ui.toast('Elegí la zona de cobertura.', 'warn'); return false; }
        if (datos.all('prestadores').some((x) => x.id !== (p && p.id) && x.codigo === val.codigo)) { ui.toast('Ese número de prestador ya existe.', 'warn'); return false; }
        const cuit = String(val.cuit || '').replace(/\D/g, '');
        if (cuit && datos.all('prestadores').some((x) => x.id !== (p && p.id) && String(x.cuit || '').replace(/\D/g, '') === cuit)) { ui.toast('Ya hay un prestador con ese CUIT.', 'warn'); return false; }
        const rec = {
          tipo, especialidad, matricula: P.esMedico({ tipo }) ? val.matricula || '' : '', codigo: val.codigo, estado: val.estado, razonSocial: val.razonSocial, nombreFantasia: val.nombreFantasia, cuit, condicionIva: val.condicionIva, iibb: val.iibb,
          complejidad: val.complejidad, camas: val.camas, zona: val.zona, unidades: P.EMPRESAS.map((e) => e.id).filter((e) => unidades.includes(e)), domicilio: val.domicilio, localidad: val.localidad, partido: val.partido, provincia: val.provincia, cp: val.cp,
          contacto: { telefono: val.telefono, email: val.email, web: val.web, emailFacturacion: val.emailFacturacion, responsable: val.responsable, telResponsable: val.telResponsable },
          banco: val.banco, cbu: val.cbu, planes: val.planes || [], notas: val.notas
        };
        if (p) { datos.update('prestadores', p.id, rec); ui.toast('Prestador actualizado.'); } else {
          const n = datos.insert('prestadores', rec, 'pre');
          ui.toast('Prestador creado. Subí sus habilitaciones, el contrato y la planilla de valores.');
          root.location.hash = `#prestadores-${n.id}`;
        }
        return undefined;
      }
    });
    return undefined;
  };

  function administrarCatalogo(id, titulo, base) {
    const c = datos.get('catalogos', id) || {};
    const lista = P.catalogo(datos.db, id, base);
    ui.modal({
      title: titulo, size: 'narrow', noFooter: true,
      body: `<ul class="mini-list">${lista.map((t) => `<li><span>${esc(t)}${base.includes(t) ? '' : ' <span class="muted small">(agregado)</span>'}</span>${puede() ? `<button type="button" class="btn btn-icon btn-sm btn-ghost" data-maction="quitar" data-valor="${esc(t)}" title="Quitar" aria-label="Quitar">${icon('trash', 'i-sm')}</button>` : ''}</li>`).join('')}</ul>
        ${puede() ? `<div class="row mt" style="gap:8px"><input class="input" id="cat-nuevo" placeholder="Agregar…" style="flex:1"><button type="button" class="btn btn-sm btn-primary" data-maction="agregar">${icon('plus', 'i-sm')} Agregar</button></div>` : ''}
        ${(c.quitados || []).length ? `<p class="muted small mt">Quitados: ${(c.quitados || []).map(esc).join(', ')}. <button type="button" class="btn btn-xs btn-ghost" data-maction="restaurar">Restaurar</button></p>` : ''}`,
      onAction: {
        quitar: (el) => {
          const v = el.dataset.valor;
          const usado = datos.all('prestadores').some((x) => x.tipo === v || x.especialidad === v);
          if (usado) return ui.toast('Hay prestadores con ese valor: cambialos antes de quitarlo.', 'warn');
          const cur = datos.get('catalogos', id);
          const quitados = Array.from(new Set(((cur && cur.quitados) || []).concat(v)));
          const agregados = ((cur && cur.agregados) || []).filter((x) => x !== v);
          if (cur) datos.update('catalogos', id, { quitados, agregados }); else datos.insert('catalogos', { id, quitados, agregados });
          administrarCatalogo(id, titulo, base);
          return undefined;
        },
        agregar: () => { const v = document.getElementById('cat-nuevo').value.trim(); if (v) { agregarACatalogo(id, v); administrarCatalogo(id, titulo, base); } },
        restaurar: () => { datos.update('catalogos', id, { quitados: [] }); administrarCatalogo(id, titulo, base); }
      }
    });
  }

  /* ======================================================================
     Habilitaciones
     ====================================================================== */
  function formHabilitacion(pid, id, preset = {}, aviso = '') {
    const x = id ? datos.get('habilitaciones', id) : null;
    const v = Object.assign({ tipo: P.TIPOS_HABILITACION[0] }, x || {}, preset);
    const doc = docDe(v.documentoId);
    ui.modal({
      title: x ? 'Editar habilitación' : 'Nueva habilitación',
      sub: aviso ? `<span class="warn">${esc(aviso)}</span>` : 'Si tenés el archivo, subilo desde la pestaña: la IA completa todo sola.',
      size: 'wide',
      body: ui.form([
        { name: 'tipo', label: 'Tipo', type: 'select', options: P.TIPOS_HABILITACION },
        { name: 'organismo', label: 'Organismo' },
        { name: 'numero', label: 'Número', required: true },
        { name: 'expediente', label: 'Expediente' },
        { name: 'fechaOtorgamiento', label: 'Otorgada', type: 'date' },
        { name: 'vencimiento', label: 'Vence', type: 'date' },
        { name: 'domicilio', label: 'Domicilio habilitado', span: 2 },
        { name: 'localidad', label: 'Localidad' },
        { name: 'provincia', label: 'Provincia', type: 'select', options: PROVINCIAS },
        { name: 'alcance', label: 'Alcance (servicios, camas, especialidades)', type: 'textarea', span: 2 },
        { type: 'html', span: 2, html: doc ? `<p class="small">${icon('paperclip', 'i-sm')} Archivo: <strong>${esc(doc.nombre)}</strong></p>` : '' },
        { name: 'observaciones', label: 'Observaciones', span: 2 },
        x && x.revisar ? { name: 'revisado', label: 'Revisé los datos leídos por la IA', type: 'switch', span: 2 } : { type: 'html', html: '' }
      ], v),
      onSubmit(val) {
        const rec = Object.assign({}, val, { documentoId: v.documentoId || null });
        if (rec.revisado) rec.revisar = false;
        delete rec.revisado;
        if (x) datos.update('habilitaciones', x.id, rec); else datos.insert('habilitaciones', Object.assign({ prestadorId: pid, origen: 'manual', revisar: false }, rec), 'hab');
        ui.toast('Habilitación guardada.');
        return undefined;
      }
    });
  }
  async function subirHabilitaciones(pid, files) {
    marcarLeyendo('habilitacion');
    const hechas = [];
    for (const f of files) {
      const r = await leerDocumento('habilitacion', pid, f, 'Habilitación').catch((e) => ({ error: e.message }));
      if (r.datos && r.datos.es_habilitacion !== false) {
        const d = r.datos;
        const p = prestador(pid);
        const dif = [];
        const patch = {};
        // Autocompletar el legajo con lo leído
        [['razonSocial', d.titular], ['cuit', String(d.cuit || '').replace(/\D/g, '')], ['domicilio', d.domicilio], ['localidad', d.localidad], ['provincia', d.provincia], ['cp', d.codigo_postal]].forEach(([k, val]) => {
          if (!val) return;
          if (!p[k]) patch[k] = val;
          else if (k === 'domicilio' && util.normalize(p[k]) !== util.normalize(val)) dif.push(`El domicilio habilitado («${val}») no coincide con el del legajo («${p[k]}»).`);
          else if (k === 'cuit' && String(p[k]).replace(/\D/g, '') !== val) dif.push(`El CUIT de la habilitación (${util.fmtCuit(val)}) no coincide con el del legajo.`);
        });
        if (Object.keys(patch).length) datos.update('prestadores', pid, patch);
        const hab = datos.insert('habilitaciones', {
          prestadorId: pid, tipo: d.tipo || 'Otra', organismo: d.organismo || '', numero: d.numero || '', expediente: d.expediente || '', fechaOtorgamiento: d.fecha_otorgamiento || '', vencimiento: d.vencimiento || '',
          domicilio: d.domicilio || '', localidad: d.localidad || '', provincia: d.provincia || '', alcance: d.alcance || '', documentoId: r.doc.id, origen: 'ia',
          revisar: d.confianza !== 'alta' || dif.length > 0, observaciones: [d.observaciones].concat(dif).filter(Boolean).join(' ')
        }, 'hab');
        hechas.push({ hab, completados: Object.keys(patch) });
      } else if (r.doc) {
        leyendo = null;
        formHabilitacion(pid, null, { documentoId: r.doc.id }, r.datos ? 'El archivo no parece una habilitación: completá los datos.' : r.error);
      } else ui.toast(r.error, 'warn');
    }
    leyendo = null;
    if (hechas.length) {
      const c = Array.from(new Set(hechas.flatMap((x) => x.completados)));
      ui.toast(`${hechas.length === 1 ? `Habilitación ${hechas[0].hab.numero || ''} registrada` : `${hechas.length} habilitaciones registradas`}${hechas.some((x) => x.hab.vencimiento) ? ` · vence ${h.fecha(hechas[0].hab.vencimiento)}` : ''}.${c.length ? ` Se completó en el legajo: ${c.join(', ')}.` : ''}${hechas.some((x) => x.hab.revisar) ? ' Hay datos para revisar.' : ''}`);
    }
    SALUD.app.render();
  }

  /* ======================================================================
     Contratos
     ====================================================================== */
  function formContrato(pid, id, preset = {}, aviso = '') {
    const c = id ? datos.get('contratosPrest', id) : null;
    const emps = P.unidadesDe(prestador(pid));
    const v = Object.assign({ modalidad: P.MODALIDADES[0], estado: 'Vigente', vigenciaDesde: h.hoy(), plazoPagoDias: 30, plazoPresentacionDias: 10, preavisoDias: 60, renovacionAutomatica: true, unidad: emps.length === 1 ? emps[0] : '' }, c || {}, preset);
    if (v.unidad) v.unidad = P.idEmpresa(v.unidad);
    ui.modal({
      title: c ? 'Editar contrato' : 'Nuevo contrato',
      sub: aviso ? `<span class="warn">${esc(aviso)}</span>` : '',
      size: 'wide',
      body: ui.form([
        { name: 'unidad', label: 'Empresa del convenio', type: 'select', options: [{ value: '', label: 'Todas las que atiende' }].concat(P.EMPRESAS.filter((e) => emps.includes(e.id) || e.id === v.unidad).map((e) => ({ value: e.id, label: e.nombre }))) },
        { name: 'numero', label: 'N.º de contrato' },
        { name: 'estado', label: 'Estado', type: 'select', options: ['Vigente', 'En negociación', 'Vencido', 'Rescindido'] },
        { name: 'modalidad', label: 'Modalidad', type: 'select', options: P.MODALIDADES },
        { name: 'objeto', label: 'Servicios que cubre' },
        { name: 'vigenciaDesde', label: 'Vigencia desde', type: 'date', required: true },
        { name: 'vigenciaHasta', label: 'Vigencia hasta', type: 'date' },
        { name: 'renovacionAutomatica', label: 'Renovación automática', type: 'switch' },
        { name: 'preavisoDias', label: 'Preaviso (días)', type: 'number', min: 0 },
        { name: 'plazoPagoDias', label: 'Plazo de pago (días)', type: 'number', min: 0 },
        { name: 'plazoPresentacionDias', label: 'Plazo para presentar la facturación (días)', type: 'number', min: 0 },
        { name: 'topeMensual', label: 'Tope mensual de facturación ($)', type: 'number', min: 0, step: '0.01' },
        { name: 'actualizacion', label: 'Cláusula de actualización de valores', type: 'textarea', span: 2 },
        { name: 'observaciones', label: 'Observaciones', span: 2 }
      ], v),
      onSubmit(val) {
        if (val.vigenciaHasta && val.vigenciaHasta < val.vigenciaDesde) { ui.toast('La vigencia termina antes de empezar.', 'warn'); return false; }
        const rec = Object.assign({}, val, { documentoId: v.documentoId || null });
        if (c) datos.update('contratosPrest', c.id, rec); else datos.insert('contratosPrest', Object.assign({ prestadorId: pid, origen: 'manual', adendas: [] }, rec), 'ctr');
        ui.toast('Contrato guardado.');
        return undefined;
      }
    });
  }
  async function subirContrato(pid, files) {
    marcarLeyendo('contrato');
    const r = await leerDocumento('contrato', pid, files[0], 'Contrato').catch((e) => ({ error: e.message }));
    leyendo = null;
    if (r.datos && r.datos.es_contrato !== false) {
      const d = r.datos;
      const c = datos.insert('contratosPrest', {
        prestadorId: pid, numero: d.numero || '', estado: 'Vigente', modalidad: d.modalidad || P.MODALIDADES[0], objeto: d.objeto || '', vigenciaDesde: d.vigencia_desde || h.hoy(), vigenciaHasta: d.vigencia_hasta || '',
        renovacionAutomatica: !!d.renovacion_automatica, preavisoDias: d.preaviso_dias || 0, plazoPagoDias: d.plazo_pago_dias || 0, plazoPresentacionDias: d.plazo_presentacion_dias || 0, topeMensual: d.tope_mensual || 0,
        actualizacion: d.actualizacion || '', observaciones: d.observaciones || '', documentoId: r.doc.id, origen: 'ia', revisar: d.confianza !== 'alta', adendas: []
      }, 'ctr');
      ui.toast(`Contrato leído: vigencia ${h.fecha(c.vigenciaDesde)}${c.vigenciaHasta ? ` → ${h.fecha(c.vigenciaHasta)}` : ''}, pago a ${c.plazoPagoDias || '—'} días.${c.revisar ? ' Revisá los datos.' : ''}`);
    } else if (r.doc) formContrato(pid, null, { documentoId: r.doc.id }, r.datos ? 'El archivo no parece un contrato: completá los datos.' : r.error);
    else ui.toast(r.error, 'warn');
    SALUD.app.render();
  }

  /* ======================================================================
     Listas de valores
     ====================================================================== */
  const proximaVersion = (pid, grupo) => 1 + Math.max(0, ...datos.where('listasValores', (l) => l.prestadorId === pid && l.grupo === grupo).map((l) => l.version || 0));
  function crearPendiente(pid, { grupo, items, vigenciaDesde, documentoId = null, origen = 'manual', conIA = false, confianza = 'alta', observaciones = '' }) {
    const anteriorGrupos = Array.from(new Set(P.listasDe(datos.db, pid).filter((l) => l.estado === 'aprobada').map((l) => l.grupo)));
    const g = grupo || anteriorGrupos[0] || 'Valores generales';
    const lista = { prestadorId: pid, grupo: g, version: proximaVersion(pid, g), estado: 'pendiente', vigenciaDesde: vigenciaDesde || `${calc.fechas.sumarMeses(h.hoy().slice(0, 7), 1)}-01`, vigenciaHasta: null, items, documentoId, origen, conIA, confianza, observaciones, creadoPor: datos.usuario.usuario };
    const ant = P.anteriorDe(datos.db, lista);
    lista.comparativo = ant ? Object.assign({ contraId: ant.id }, P.comparar(ant, lista, P.consumoPorCodigo(datos.db, pid)).resumen) : null;
    return datos.insert('listasValores', lista, 'lst');
  }
  async function subirValores(pid, files, st) {
    marcarLeyendo('valores');
    const r = await leerDocumento('valores', pid, files[0], 'Planilla de valores').catch((e) => ({ error: e.message }));
    leyendo = null;
    if (r.datos && r.datos.es_planilla !== false && (r.datos.grupos || []).some((g) => g.items.length)) {
      const grupos = r.datos.grupos.filter((g) => g.items.length);
      const existentes = Array.from(new Set(P.listasDe(datos.db, pid).filter((l) => l.estado === 'aprobada').map((l) => l.grupo)));
      const creadas = grupos.map((g) => crearPendiente(pid, {
        grupo: grupos.length === 1 && existentes.length === 1 ? existentes[0] : existentes.find((e) => util.normalize(e) === util.normalize(g.grupo)) || g.grupo,
        items: g.items, vigenciaDesde: r.datos.vigencia_desde, documentoId: r.doc.id, origen: r.datos.origen, conIA: r.datos.conIA, confianza: r.datos.confianza, observaciones: r.datos.observaciones
      }));
      st.lista = creadas[0].id;
      st.filtroVar = 'todos';
      const c = creadas[0].comparativo;
      ui.toast(`Planilla leída: ${creadas.reduce((s, l) => s + l.items.length, 0)} ítems${creadas.length > 1 ? ` en ${creadas.length} listas` : ''}.${c ? ` Aumento promedio ${pct(c.promedioPct)} (${c.subieron} suben, ${c.bajaron} bajan, ${c.nuevos} nuevos).` : ''} Revisala y aprobala para que se use en las liquidaciones.`);
    } else ui.toast(r.error || 'No se encontraron valores en el archivo.', 'warn');
    SALUD.app.render();
  }
  function aumentoGeneral(pid, st) {
    const vig = P.listasDe(datos.db, pid).filter((l) => P.estadoLista(l) === 'vigente');
    if (!vig.length) return ui.toast('No hay una lista vigente para actualizar.', 'warn');
    ui.modal({
      title: 'Aumento general por porcentaje', size: 'narrow',
      sub: 'Crea una nueva versión pendiente de aprobación con todos los valores actualizados.',
      body: ui.form([
        { name: 'listaId', label: 'Lista', type: 'select', options: vig.map((l) => ({ value: l.id, label: `${l.grupo} v${l.version}` })) },
        { name: 'pct', label: 'Porcentaje', type: 'number', step: '0.01', required: true, hint: 'Negativo para una baja.' },
        { name: 'desde', label: 'Rige desde', type: 'date', required: true }
      ], { desde: `${calc.fechas.sumarMeses(h.hoy().slice(0, 7), 1)}-01` }),
      onSubmit(val) {
        const base = datos.get('listasValores', val.listaId);
        const n = crearPendiente(pid, { grupo: base.grupo, items: P.aplicarPorcentaje(base.items, val.pct), vigenciaDesde: val.desde, origen: 'porcentaje', observaciones: `Aumento general de ${val.pct} % sobre la v${base.version}.` });
        st.lista = n.id;
        ui.toast('Nueva versión creada: revisala y aprobala.');
        return undefined;
      }
    });
    return undefined;
  }
  function editarItem(listaId, idx) {
    const l = datos.get('listasValores', listaId);
    const it = idx != null ? l.items[idx] : null;
    ui.modal({
      title: it ? `Ítem ${it.codigo}` : 'Agregar ítem', size: 'narrow',
      body: ui.form([
        { name: 'codigo', label: 'Código', required: true }, { name: 'descripcion', label: 'Descripción' },
        { name: 'valor', label: 'Valor ($)', type: 'number', step: '0.01', min: 0, required: true },
        { name: 'ambito', label: 'Ámbito', type: 'select', options: P.AMBITOS }, { name: 'tipo', label: 'Tipo', type: 'select', options: P.TIPOS_ITEM },
        { name: 'requiereAutorizacion', label: 'Requiere autorización previa', type: 'switch' }
      ], Object.assign({ ambito: 'Ambos', tipo: 'Práctica' }, it || {})),
      footLeft: it ? `<button type="button" class="btn btn-sm btn-ghost" data-maction="quitar">${icon('trash', 'i-sm')} Quitar</button>` : '',
      onAction: { quitar: () => { const items = l.items.slice(); items.splice(idx, 1); guardarItems(l, items); ui.close(); } },
      onSubmit(val) {
        const items = l.items.slice();
        const rec = Object.assign({}, it || {}, val, { valor: util.round2(val.valor) });
        if (it) items[idx] = rec; else items.push(rec);
        guardarItems(l, items);
        return undefined;
      }
    });
  }
  function guardarItems(l, items) {
    const ant = P.anteriorDe(datos.db, l);
    datos.update('listasValores', l.id, { items, comparativo: ant ? Object.assign({ contraId: ant.id }, P.comparar(ant, { items }, P.consumoPorCodigo(datos.db, l.prestadorId)).resumen) : null });
  }

  function informeComparativo(l, ant, comp, p) {
    const fila = (i) => `<tr><td>${esc(i.codigo)}</td><td>${esc(i.descripcion || '')}</td><td style="text-align:right">${i.anterior == null ? '—' : h.$$(i.anterior)}</td><td style="text-align:right">${i.nuevo == null ? '—' : h.$$(i.nuevo)}</td><td style="text-align:right">${i.variacionPct == null ? (i.estado === 'nuevo' ? 'Nuevo' : 'Eliminado') : pct(i.variacionPct)}</td></tr>`;
    const r = comp.resumen;
    return `<article class="doc-legal"><header class="doc-cab"><strong>${esc((datos.config().empresa || {}).nombre || '')}</strong><span>Informe comparativo de valores</span></header>
      <h1 class="doc-titulo">${esc(P.nombre(p))} · ${esc(l.grupo)}</h1>
      <p>Versión ${l.version} (rige desde ${h.fecha(l.vigenciaDesde)}) comparada con la versión ${ant.version} (desde ${h.fecha(ant.vigenciaDesde)}).</p>
      <p><strong>Variación promedio:</strong> ${pct(r.promedioPct)} · <strong>mediana:</strong> ${pct(r.medianaPct)}${r.ponderadoPct != null ? ` · <strong>ponderada por consumo:</strong> ${pct(r.ponderadoPct)}` : ''}${r.impactoMensual ? ` · <strong>impacto mensual estimado:</strong> ${h.$$(r.impactoMensual)}` : ''}. ${r.subieron} ítems suben, ${r.bajaron} bajan, ${r.iguales} sin cambio, ${r.nuevos} nuevos y ${r.eliminados} eliminados.</p>
      <table class="doc-tabla"><thead><tr><th>Código</th><th>Descripción</th><th>Anterior</th><th>Nuevo</th><th>Variación</th></tr></thead><tbody>${comp.items.map(fila).join('')}</tbody></table></article>`;
  }

  function tabValores(p, st) {
    const editable = puede('listasValores');
    const listas = P.listasDe(datos.db, p.id);
    const grupos = Array.from(new Set(listas.map((l) => l.grupo)));
    const sel = datos.get('listasValores', st.lista) && datos.get('listasValores', st.lista).prestadorId === p.id ? datos.get('listasValores', st.lista) : listas.find((l) => l.estado === 'pendiente') || listas.find((l) => P.estadoLista(l) === 'vigente') || listas[0];
    const estadoChip = (l) => ({ pendiente: ui.badge('Pendiente de aprobación', 'magenta', true), rechazada: ui.badge('Rechazada', 'outline'), vigente: ui.badge('Vigente', 'cyan', true), programada: ui.badge(`Rige desde ${h.fecha(l.vigenciaDesde)}`, 'grad'), historica: ui.badge('Histórica', 'outline') }[P.estadoLista(l)]);
    let detalle = '';
    if (sel) {
      const ant = P.anteriorDe(datos.db, sel);
      const comp = ant ? P.comparar(ant, sel, P.consumoPorCodigo(datos.db, p.id)) : null;
      const filtro = st.filtroVar || 'todos';
      const q = util.normalize(st.qItem || '');
      const filas = (comp ? comp.items : (sel.items || []).map((i) => ({ codigo: i.codigo, descripcion: i.descripcion, anterior: null, nuevo: i.valor, variacionPct: null, estado: 'nuevo' })))
        .filter((i) => filtro === 'todos' || (filtro === 'subio' && i.variacionPct > 0) || (filtro === 'bajo' && i.variacionPct < 0) || (filtro === 'igual' && i.variacionPct === 0) || i.estado === filtro)
        .filter((i) => !q || util.normalize(`${i.codigo} ${i.descripcion}`).includes(q));
      const r = comp && comp.resumen;
      const pendiente = sel.estado === 'pendiente';
      detalle = `
        <div class="ficha-sec">
          <div class="ficha-head"><div><h3 class="ficha-title">${icon('list', 'i-sm')} ${esc(sel.grupo)} · versión ${sel.version}</h3><p class="small muted">${estadoChip(sel)} Rige desde ${h.fecha(sel.vigenciaDesde)}${sel.vigenciaHasta ? ` hasta ${h.fecha(sel.vigenciaHasta)}` : ''} · ${(sel.items || []).length} ítems · ${{ ia: 'leída con IA', planilla: sel.conIA ? 'planilla leída con IA' : 'planilla', documento: 'leída con IA', porcentaje: 'aumento por porcentaje', manual: 'carga manual' }[sel.origen] || sel.origen || ''}${sel.aprobadaPor ? ` · aprobada por ${esc(sel.aprobadaPor)} el ${util.fmtDateTime(sel.aprobadaEn)}` : ''}</p></div>
            <span class="row" style="gap:6px">${docDe(sel.documentoId) ? `<button class="btn btn-xs" data-doc="ver" data-doc-id="${sel.documentoId}">${icon('paperclip', 'i-sm')} Planilla original</button>` : ''}${comp ? `<button class="btn btn-xs" data-action="imprimir-comparativo" data-id="${sel.id}">${icon('printer', 'i-sm')} Informe</button><button class="btn btn-xs" data-action="exportar-comparativo" data-id="${sel.id}">${icon('download', 'i-sm')} CSV</button>` : ''}</span></div>
          ${pendiente ? `<div class="aprobar-lista">
              <div class="grow"><strong>${editable ? 'Revisá los valores y aprobalos' : 'Valores pendientes de aprobación'}</strong><span class="small muted">${editable ? '' : 'Los aprueba Prestadores y convenios. '}Hasta que se aprueben, las liquidaciones siguen usando la versión vigente.${sel.observaciones ? ` ${esc(sel.observaciones)}` : ''}</span></div>
              ${editable ? `<label class="field-inline">Rige desde <input class="input" type="date" value="${esc(sel.vigenciaDesde)}" data-change="lista-desde" data-id="${sel.id}"></label>
              ${grupos.length > 1 || listas.some((l) => l.grupo !== sel.grupo) ? `<label class="field-inline">Reemplaza a <select class="select sm" data-change="lista-grupo" data-id="${sel.id}">${Array.from(new Set(grupos.concat(sel.grupo))).map((g) => `<option${g === sel.grupo ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></label>` : ''}
              <button class="btn btn-sm btn-primary" data-action="aprobar-lista" data-id="${sel.id}">${icon('check', 'i-sm')} Aprobar</button><button class="btn btn-sm btn-ghost" data-action="rechazar-lista" data-id="${sel.id}">Rechazar</button>` : ''}
            </div>` : ''}
          ${r ? `<div class="grid grid-kpi mt">
              ${ui.kpi({ label: 'Variación promedio', value: `<span class="${claseVar(r.promedioPct)}">${pct(r.promedioPct)}</span>`, hint: `Mediana ${pct(r.medianaPct)} · contra la v${ant.version}`, ic: 'trend-up' })}
              ${ui.kpi({ label: 'Ponderada por consumo', value: `<span class="${claseVar(r.ponderadoPct)}">${pct(r.ponderadoPct)}</span>`, hint: r.impactoMensual != null ? `Impacto mensual estimado ${h.M(r.impactoMensual)}` : 'Sin consumo liquidado para ponderar', ic: 'scale' })}
              ${ui.kpi({ label: 'Ítems', value: `${r.subieron} ↑ · ${r.bajaron} ↓`, hint: `${r.iguales} sin cambio · ${r.nuevos} nuevos · ${r.eliminados} eliminados`, ic: 'list' })}
              ${ui.kpi({ label: 'Mayor aumento', value: r.maximo ? `<span class="${claseVar(r.maximo.variacionPct)}">${pct(r.maximo.variacionPct)}</span>` : '—', hint: r.maximo ? `${esc(r.maximo.codigo)} · ${esc(String(r.maximo.descripcion || '').slice(0, 40))}${r.minimo ? ` · menor: ${pct(r.minimo.variacionPct)}` : ''}` : '', ic: 'alert' })}
            </div>` : '<p class="muted small mt">Es la primera versión de esta lista: no hay contra qué comparar.</p>'}
          <div class="toolbar">
            <label class="search">${icon('search', 'i-sm')}<input class="input" id="buscar-item" type="search" placeholder="Buscar código o práctica…" value="${esc(st.qItem || '')}" data-input="item"></label>
            ${comp ? `<div class="segs" role="radiogroup" aria-label="Filtrar">${[['todos', 'Todos'], ['subio', 'Suben'], ['bajo', 'Bajan'], ['igual', 'Sin cambio'], ['nuevo', 'Nuevos'], ['eliminado', 'Eliminados']].map(([k, t]) => `<label class="seg"><input type="radio" name="filtro-var" value="${k}" data-change="filtro-var"${filtro === k ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>` : ''}
            <span class="grow"></span>${pendiente && editable ? `<button class="btn btn-sm" data-action="item-nuevo" data-id="${sel.id}">${icon('plus', 'i-sm')} Ítem</button>` : ''}
          </div>
          ${ui.table({
            cols: [
              { label: 'Código', primary: true, cell: (i) => `<span class="mono">${esc(i.codigo)}</span>` },
              { label: 'Práctica', cell: (i) => esc(i.descripcion || '') },
              { label: comp ? `Anterior (v${ant.version})` : 'Anterior', cls: 'num', cell: (i) => (i.anterior == null ? '<span class="muted">—</span>' : h.$$(i.anterior)) },
              { label: `v${sel.version}`, cls: 'num', cell: (i) => (i.nuevo == null ? '<span class="muted">—</span>' : `<strong>${h.$$(i.nuevo)}</strong>`) },
              { label: 'Variación', cls: 'num', cell: (i) => (!comp ? '<span class="muted">—</span>' : i.variacionPct != null ? `<strong class="${claseVar(i.variacionPct)}">${pct(i.variacionPct)}</strong>` : i.estado === 'nuevo' ? ui.badge('Nuevo', 'cyan') : ui.badge('Eliminado', 'magenta')) },
              { label: '', cls: 'right', mlabel: '', cell: (i) => (pendiente && editable && i.estado !== 'eliminado' ? ui.iconBtn('item-editar', 'edit', 'Editar', `data-id="${sel.id}" data-codigo="${esc(i.codigo)}"`) : '') }
            ],
            rows: filas.slice(0, st.verTodo ? 5000 : 300),
            empty: 'No hay ítems con ese filtro.', emptyIcon: 'list'
          })}
          ${filas.length > 300 && !st.verTodo ? `<button class="btn btn-sm mt" data-action="ver-todo">Ver los ${filas.length} ítems</button>` : ''}
        </div>`;
    }
    return `
      ${editable ? `<div class="grid grid-2 mb">${zonaIA({ id: 'valores', titulo: 'Subí la planilla de valores', ayuda: 'Excel, CSV, PDF o foto. La IA la convierte en una tabla, la compara con la vigente ítem por ítem y queda para aprobar.', accept: '.xlsx,.xls,.csv,.txt,application/pdf,image/*', leyendo: leyendo === 'valores' })}
        <div class="valores-acciones"><button class="btn btn-sm" data-action="aumento-general">${icon('percent', 'i-sm')} Aumento general por porcentaje</button><button class="btn btn-sm" data-action="lista-manual">${icon('plus', 'i-sm')} Cargar una lista a mano</button><button class="btn btn-sm" data-action="consultar-valor">${icon('search', 'i-sm')} Consultar valor vigente</button></div></div>` : `<div class="row mb"><button class="btn btn-sm" data-action="consultar-valor">${icon('search', 'i-sm')} Consultar valor vigente</button></div>`}
      ${listas.length ? `<div class="versiones">${listas.map((l) => `<button type="button" class="version${sel && l.id === sel.id ? ' is-on' : ''} is-${P.estadoLista(l)}" data-action="ver-lista" data-id="${l.id}">
          <span class="version-cab"><strong>${esc(l.grupo)} · v${l.version}</strong>${estadoChip(l)}</span>
          <span class="small muted">Desde ${h.fecha(l.vigenciaDesde)}${l.vigenciaHasta ? ` hasta ${h.fecha(l.vigenciaHasta)}` : ''} · ${(l.items || []).length} ítems</span>
          ${l.comparativo && l.comparativo.promedioPct != null ? `<span class="small ${claseVar(l.comparativo.promedioPct)}">${pct(l.comparativo.promedioPct)} promedio</span>` : '<span class="small muted">Primera versión</span>'}
        </button>`).join('')}</div>` : '<p class="muted small">Todavía no hay valores cargados. Subí la planilla del prestador.</p>'}
      ${detalle}`;
  }

  /* ======================================================================
     Legales del prestador
     ====================================================================== */
  const MEDIOS = ['Carta documento', 'Telegrama', 'Nota formal', 'Email certificado', 'Notificación por sistema'];
  const ASUNTOS = ['Intimación', 'Rescisión', 'Reclamo de pago', 'Aumento de valores', 'Débitos o glosas', 'Renovación', 'Notificación', 'Otro'];
  function formLegal(pid, id) {
    const r = id ? datos.get('legalesPrest', id) : null;
    const previas = datos.where('legalesPrest', (x) => x.prestadorId === pid && x.id !== id);
    ui.modal({
      title: r ? 'Editar comunicación' : 'Registrar carta documento, telegrama o notificación', size: 'wide',
      body: ui.form([
        { name: 'fecha', label: 'Fecha', type: 'date', required: true },
        { name: 'sentido', label: 'Sentido', type: 'select', options: [{ value: 'recibido', label: 'Recibido del prestador' }, { value: 'enviado', label: 'Enviado por la Empresa' }] },
        { name: 'medio', label: 'Medio', type: 'select', options: MEDIOS }, { name: 'numero', label: 'N.º de pieza' },
        { name: 'asunto', label: 'Asunto', type: 'select', options: ASUNTOS }, { name: 'estado', label: 'Estado', type: 'select', options: ['Enviado', 'Entregado', 'Recibido', 'Respondido', 'Sin respuesta', 'Devuelto'] },
        { name: 'plazo', label: 'Plazo para responder', type: 'date' },
        { name: 'respondeA', label: 'Responde a', type: 'select', options: [{ value: '', label: '—' }].concat(previas.map((x) => ({ value: x.id, label: `${h.fecha(x.fecha)} · ${x.asunto} (${x.sentido === 'enviado' ? 'enviado' : 'recibido'})` }))) },
        { name: 'resumen', label: 'Texto o resumen', type: 'textarea', span: 2, required: true }
      ], Object.assign({ fecha: h.hoy(), sentido: 'recibido', medio: MEDIOS[0], asunto: 'Notificación', estado: 'Recibido' }, r || {})),
      onSubmit(val) {
        if (r) datos.update('legalesPrest', r.id, val); else datos.insert('legalesPrest', Object.assign({ prestadorId: pid, archivoId: null }, val), 'lgp');
        ui.toast('Registrado en el legajo del prestador.');
        return undefined;
      }
    });
  }
  function tabLegales(p) {
    const editable = puede('legalesPrest');
    const coms = datos.where('legalesPrest', (x) => x.prestadorId === p.id).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const hoy = h.hoy();
    return `<div class="toolbar"><span class="muted small">Cartas documento, telegramas y notificaciones formales entre la Empresa y el prestador, con su copia.</span><span class="grow"></span>${editable ? `<button class="btn btn-sm btn-primary" data-action="legal-prest">${icon('plus', 'i-sm')} Registrar</button>` : ''}</div>
      ${coms.length ? `<div class="tg-hilo"><div class="tg-ejes"><span>${esc(P.nombre(p))}</span><span>La Empresa</span></div>${coms.map((c) => {
        const vencido = c.plazo && c.plazo < hoy && c.estado !== 'Respondido';
        const resp = c.respondeA ? datos.get('legalesPrest', c.respondeA) : null;
        const d = docDe(c.archivoId);
        return `<div class="tg ${c.sentido === 'enviado' ? 'is-enviado' : 'is-recibido'}"><div class="tg-burbuja">
          <div class="tg-cab"><strong>${esc(c.asunto)}</strong><span class="muted small">${h.fecha(c.fecha)}</span></div>
          <div class="small muted">${esc(c.medio)}${c.numero ? ` · N.º ${esc(c.numero)}` : ''}${resp ? ` · responde a «${esc(resp.asunto)}» del ${h.fecha(resp.fecha)}` : ''}</div>
          <p class="small">${esc(c.resumen || '')}</p>
          <div class="tg-pie">${ui.badge(c.estado || '—', c.estado === 'Respondido' ? 'cyan' : 'outline')}${c.plazo ? ` ${ui.badge(`${vencido ? 'Plazo vencido' : 'Plazo'} ${h.fecha(c.plazo)}`, vencido ? 'magenta' : 'grad', vencido)}` : ''}<span class="grow"></span>
            ${d ? `<button type="button" class="foto-chip" data-doc="ver" data-doc-id="${d.id}">${icon('paperclip', 'i-sm')} Ver la pieza</button>` : editable ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} Subir la pieza<input type="file" hidden data-legal-prest="${c.id}" accept="image/*,application/pdf"></label>` : ''}
            ${editable ? `<span class="tiny-btns">${ui.iconBtn('legal-prest', 'edit', 'Editar', `data-id="${c.id}"`)}${ui.iconBtn('legal-prest-borrar', 'trash', 'Eliminar', `data-id="${c.id}"`)}</span>` : ''}</div>
        </div></div>`;
      }).join('')}</div>` : '<p class="muted small">Sin comunicaciones formales registradas.</p>'}`;
  }

  /* ======================================================================
     Legajo del prestador
     ====================================================================== */
  function legajo(p, st) {
    const hoy = h.hoy();
    const r = P.resumenPrestador(datos.db, p.id, hoy);
    const habs = datos.where('habilitaciones', (x) => x.prestadorId === p.id).sort((a, b) => String(a.vencimiento || '9999').localeCompare(String(b.vencimiento || '9999')));
    const contratos = datos.where('contratosPrest', (x) => x.prestadorId === p.id).sort((a, b) => String(b.vigenciaDesde).localeCompare(String(a.vigenciaDesde)));
    const auds = veArea('auditoria') ? datos.where('auditorias', (a) => a.prestadorId === p.id).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))) : [];
    const liqs = veArea('liquidacion') ? datos.where('liquidaciones', (q) => q.prestadorId === p.id).sort((a, b) => String(b.periodo).localeCompare(String(a.periodo))) : [];
    const emps = P.unidadesDe(p);
    const editable = puede();
    const dato = (k, v) => `<div class="dato"><span>${esc(k)}</span><strong>${v == null || v === '' ? '<span class="muted">—</span>' : v}</strong></div>`;
    const c = p.contacto || {};
    const contratoVig = contratos.find((x) => ['vigente', 'por vencer', 'renovado'].includes(P.estadoContrato(x, hoy)));
    const contratoFuturo = !contratoVig && contratos.find((x) => P.estadoContrato(x, hoy) === 'futuro');
    const tabs = [
      { id: 'datos', label: 'Datos' },
      { id: 'habilitaciones', label: 'Habilitaciones', n: habs.length || null },
      { id: 'contratos', label: 'Contratos', n: contratos.length || null },
      { id: 'valores', label: r.listasPendientes ? 'Valores · para aprobar' : 'Valores', n: P.listasDe(datos.db, p.id).length || null },
      veArea('auditoria') ? { id: 'auditorias', label: 'Auditorías', n: auds.length || null } : null,
      veArea('liquidacion') ? { id: 'liquidaciones', label: 'Liquidaciones', n: liqs.length || null } : null,
      { id: 'legales', label: 'Legales', n: (datos.where('legalesPrest', (x) => x.prestadorId === p.id).length + datos.where('expedientes', (x) => x.partes && x.partes.prestadorId === p.id).length) || null },
      { id: 'documentos', label: 'Documentación', n: datos.documentosDe('prestador', p.id).length || null }
    ].filter(Boolean).map((t) => Object.assign(t, { href: `#prestadores-${p.id}` }));
    st._tabs = tabs.map((t) => t.id);
    const tab = st._tabs.includes(st.tab) ? st.tab : 'datos';
    const secciones = {
      datos: () => `<div class="ficha">
        <div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon(ICONO_TIPO(p.tipo), 'i-sm')} Identificación</h3>${editable ? `<button class="btn btn-xs" data-action="editar-prestador">${icon('edit', 'i-sm')} Editar</button>` : ''}</div><div class="grid ficha-grid">
          ${dato('Tipo', esc(p.tipo))}${P.esMedico(p) ? dato('Especialidad', esc(p.especialidad)) + dato('Matrícula', esc(p.matricula)) : ''}${dato('N.º de prestador', `<span class="mono">${esc(p.codigo || '')}</span>`)}${dato('Razón social', esc(p.razonSocial))}${dato('Nombre de fantasía', esc(p.nombreFantasia))}
          ${dato('CUIT', esc(util.fmtCuit(p.cuit)))}${dato('Condición frente al IVA', esc(p.condicionIva))}${dato('Ingresos Brutos', esc(p.iibb))}${p.complejidad ? dato('Complejidad', esc(p.complejidad)) : ''}${p.camas ? dato('Camas', esc(p.camas)) : ''}${dato('Zona de cobertura', esc(P.zonaDe(p) || p.zona || ''))}${dato('Empresas que atiende', PUI().empresas(emps))}
        </div></div>
        <div class="ficha-sec"><h3 class="ficha-title">${icon('map-pin', 'i-sm')} Domicilio y contacto</h3><div class="grid ficha-grid">
          ${dato('Domicilio', esc([p.domicilio, p.localidad, p.partido, p.provincia, p.cp ? `CP ${p.cp}` : ''].filter(Boolean).join(', ')))}${dato('Teléfono', c.telefono ? `<a class="link" href="tel:${esc(String(c.telefono).replace(/[^\d+]/g, ''))}">${esc(c.telefono)}</a>` : '')}${dato('Email', c.email ? `<a class="link" href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '')}${dato('Facturación', esc(c.emailFacturacion))}
          ${dato('Responsable del convenio', esc([c.responsable, c.telResponsable].filter(Boolean).join(' · ')))}${dato('Sitio web', esc(c.web))}
        </div></div>
        <div class="ficha-sec"><h3 class="ficha-title">${icon('wallet', 'i-sm')} Pago y cartilla</h3><div class="grid ficha-grid">
          ${dato('Banco', esc(p.banco))}${dato('CBU / CVU', p.cbu ? `<span class="mono">${esc(p.cbu)}</span>` : '')}${dato('Proveedor en Administración', p.proveedorId && datos.get('proveedores', p.proveedorId) ? `<a class="link" href="#proveedores">${esc(datos.get('proveedores', p.proveedorId).nombre)}</a>` : '<span class="muted small">Se crea al aprobar la primera liquidación</span>')}${dato('En cartilla de', (p.planes || []).length ? p.planes.map(esc).join(', ') : '')}
        </div></div>
        ${p.notas ? `<div class="ficha-sec"><h3 class="ficha-title">${icon('info', 'i-sm')} Observaciones</h3><p class="small">${esc(p.notas)}</p></div>` : ''}
      </div>`,
      habilitaciones: () => `${puede('habilitaciones') ? zonaIA({ id: 'habilitacion', titulo: 'Subí las habilitaciones (archivo o foto)', ayuda: 'La IA lee tipo, número, organismo, fechas y domicilio, las registra y completa el legajo. Podés subir varias juntas.', accept: 'application/pdf,image/*', multiple: true, leyendo: leyendo === 'habilitacion' }) : ''}
        <div class="toolbar"><span class="grow"></span>${puede('habilitaciones') ? `<button class="btn btn-sm" data-action="hab-nueva">${icon('plus', 'i-sm')} Cargar a mano</button>` : ''}</div>
        ${ui.table({
          cols: [
            { label: 'Habilitación', primary: true, cell: (x) => `${esc(x.tipo)}<span class="sub-line">${esc([x.numero ? `N.º ${x.numero}` : '', x.organismo].filter(Boolean).join(' · '))}</span>${x.origen === 'ia' ? ` <span class="ia-tag">${icon('sparkles', 'i-sm')} IA</span>` : ''}${x.revisar ? ` <span title="${esc(x.observaciones || '')}">${ui.badge('Revisar', 'magenta', true)}</span>` : ''}` },
            { label: 'Domicilio', cell: (x) => esc([x.domicilio, x.localidad].filter(Boolean).join(', ')) || '<span class="muted">—</span>' },
            { label: 'Otorgada', cell: (x) => (x.fechaOtorgamiento ? h.fecha(x.fechaOtorgamiento) : '—') },
            { label: 'Vencimiento', cell: (x) => venceBadge(x.vencimiento) },
            { label: 'Archivo', cell: (x) => (docDe(x.documentoId) ? `<button type="button" class="foto-chip" data-doc="ver" data-doc-id="${x.documentoId}">${icon('eye', 'i-sm')} Ver</button>` : '<span class="muted small">Sin archivo</span>') },
            { label: '', cls: 'right', mlabel: '', cell: (x) => (puede('habilitaciones') ? `<span class="tiny-btns">${ui.iconBtn('hab-editar', 'edit', 'Editar', `data-id="${x.id}"`)}${ui.iconBtn('hab-borrar', 'trash', 'Eliminar', `data-id="${x.id}"`)}</span>` : '') }
          ],
          rows: habs, empty: 'Sin habilitaciones cargadas.', emptyIcon: 'shield'
        })}`,
      contratos: () => `${puede('contratosPrest') ? zonaIA({ id: 'contrato', titulo: 'Subí el contrato firmado', ayuda: 'La IA lee la vigencia, la renovación, los plazos de pago y de presentación y la cláusula de actualización.', accept: 'application/pdf,image/*', leyendo: leyendo === 'contrato' }) : ''}
        <div class="toolbar"><span class="grow"></span>${puede('contratosPrest') ? `<button class="btn btn-sm" data-action="ctr-nuevo">${icon('plus', 'i-sm')} Cargar a mano</button>` : ''}</div>
        ${contratos.length ? `<div class="contratos-prest">${contratos.map((x) => {
          const e = P.estadoContrato(x, hoy);
          return `<div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon('contract', 'i-sm')} Contrato ${esc(x.numero || '')} ${x.unidad ? PUI().empresa(x.unidad) : `<span class="muted small">Todas sus empresas</span>`} ${ui.badge({ vigente: 'Vigente', 'por vencer': `Vence ${h.fecha(x.vigenciaHasta)}`, vencido: 'Vencido', renovado: 'Renovado automáticamente', futuro: `Desde ${h.fecha(x.vigenciaDesde)}`, negociacion: 'En negociación', rescindido: 'Rescindido' }[e], e === 'vigente' || e === 'renovado' ? 'cyan' : e === 'por vencer' || e === 'negociacion' ? 'grad' : 'magenta', true)}${x.origen === 'ia' ? ` <span class="ia-tag">${icon('sparkles', 'i-sm')} IA</span>` : ''}${x.revisar ? ` ${ui.badge('Revisar', 'magenta', true)}` : ''}</h3>
            <span class="row" style="gap:6px">${docDe(x.documentoId) ? `<button class="btn btn-xs" data-doc="ver" data-doc-id="${x.documentoId}">${icon('eye', 'i-sm')} Ver contrato</button>` : ''}${puede('contratosPrest') ? `<label class="btn btn-xs">${icon('upload', 'i-sm')} Adenda<input type="file" hidden data-adenda="${x.id}" accept="application/pdf,image/*"></label>${ui.iconBtn('ctr-editar', 'edit', 'Editar', `data-id="${x.id}"`)}${ui.iconBtn('ctr-borrar', 'trash', 'Eliminar', `data-id="${x.id}"`)}` : ''}</span></div>
            <div class="grid ficha-grid">${dato('Modalidad', esc(x.modalidad))}${dato('Vigencia', `${h.fecha(x.vigenciaDesde)}${x.vigenciaHasta ? ` → ${h.fecha(x.vigenciaHasta)}` : ' · sin fecha de fin'}`)}${dato('Renovación', x.renovacionAutomatica ? 'Automática' : 'Hay que renovarlo')}${dato('Preaviso', x.preavisoDias ? `${x.preavisoDias} días` : '')}
              ${dato('Plazo de pago', x.plazoPagoDias ? `${x.plazoPagoDias} días` : '')}${dato('Presentación de facturas', x.plazoPresentacionDias ? `${x.plazoPresentacionDias} días` : '')}${dato('Tope mensual', x.topeMensual ? h.plata(x.topeMensual) : '')}${dato('Servicios', esc(x.objeto))}</div>
            ${x.actualizacion ? `<p class="small mt"><strong>Actualización de valores:</strong> ${esc(x.actualizacion)}</p>` : ''}
            ${(x.adendas || []).length ? `<ul class="mini-list mt">${x.adendas.map((a) => `<li><span>Adenda del ${h.fecha(a.fecha)}${a.detalle ? ` · ${esc(a.detalle)}` : ''}</span>${docDe(a.documentoId) ? `<button class="btn btn-xs" data-doc="ver" data-doc-id="${a.documentoId}">${icon('eye', 'i-sm')} Ver</button>` : ''}</li>`).join('')}</ul>` : ''}
          </div>`;
        }).join('')}</div>` : '<p class="muted small">Sin contratos cargados.</p>'}`,
      valores: () => tabValores(p, st),
      auditorias: () => `<div class="toolbar"><span class="muted small">Insumo obligatorio de la liquidación: los débitos se aplican solos en la liquidación del período.</span><span class="grow"></span>${puede('auditorias') ? `<button class="btn btn-sm btn-primary" data-action="aud-nueva">${icon('plus', 'i-sm')} Nueva auditoría</button>` : ''}</div>${SALUD.auditoriasUI.tabla(auds, { conPrestador: false })}`,
      liquidaciones: () => `<div class="toolbar"><span class="grow"></span>${puede('liquidaciones') ? `<button class="btn btn-sm btn-primary" data-action="liq-nueva">${icon('plus', 'i-sm')} Nueva liquidación</button>` : ''}</div>${SALUD.liquidacionesUI.tabla(liqs, { conPrestador: false })}`,
      legales: () => `${SALUD.juridicoUI ? SALUD.juridicoUI.vinculados('prestadorId', p.id) : ''}${tabLegales(p)}`,
      documentos: () => h.adjuntos({ entidad: 'prestador', id: p.id, titulo: 'Documentación del prestador', vacio: 'Constancias de CUIT e IIBB, seguro de mala praxis, CBU y otros documentos.' })
    };
    return `
      <a class="btn btn-sm btn-ghost mb" href="#prestadores">${icon('chevron-left', 'i-sm')} Volver a Prestadores y convenios</a>
      <div class="legajo-head">
        <span class="prest-ico">${icon(ICONO_TIPO(p.tipo))}</span>
        <div style="flex:1;min-width:240px">
          <div class="legajo-name">${esc(P.nombre(p))}</div>
          <div class="legajo-meta"><span class="mono">${esc(p.codigo || '')}</span><span>${esc(p.tipo)}${p.especialidad ? ` · ${esc(p.especialidad)}` : ''}</span>${p.cuit ? `<span>CUIT ${esc(util.fmtCuit(p.cuit))}</span>` : ''}${p.localidad ? `<span>${esc(p.localidad)}</span>` : ''}</div>
          <div class="row mt" style="gap:6px">${ui.badge(p.estado || 'Activo', p.estado === 'Activo' ? 'cyan' : p.estado === 'Baja' || p.estado === 'Suspendido' ? 'magenta' : 'grad', true)}${contratoVig ? ui.badge(`Contrato ${P.estadoContrato(contratoVig, hoy) === 'por vencer' ? `vence ${h.fecha(contratoVig.vigenciaHasta)}` : 'vigente'}`, 'outline') : contratoFuturo ? ui.badge(`Contrato desde ${h.fecha(contratoFuturo.vigenciaDesde)}`, 'grad') : ui.badge('Sin contrato vigente', 'magenta')}${r.habilitacionesVencidas ? ui.badge(`${r.habilitacionesVencidas} habilitación vencida`, 'magenta', true) : r.habilitacionesPorVencer ? ui.badge(`${r.habilitacionesPorVencer} por vencer`, 'grad') : ''}${r.listasPendientes ? ui.badge('Valores para aprobar', 'magenta', true) : ''}</div>
        </div>
        <div class="prest-kpis">${veArea('liquidacion') ? `<div><span>Facturado 12 meses</span><strong>${h.M(r.facturado12m)}</strong></div><div><span>Débitos</span><strong>${pct(r.pctDebito).replace('+', '')}</strong></div>` : `<div><span>Zona</span><strong>${esc(P.zonaDe(p) || '—')}</strong></div><div><span>Empresas</span><strong>${PUI().empresas(emps)}</strong></div>`}<div><span>Aumento de valores 12 meses</span><strong class="${claseVar(r.aumento12mPct)}">${pct(r.aumento12mPct)}</strong></div></div>
      </div>
      ${ui.tabs(tabs, tab)}
      <div id="prest-cuerpo">${secciones[tab]()}</div>`;
  }

  /* ---------- Padrón de la red (por empresa y zona) ---------- */
  function padron(st) {
    const hoy = h.hoy();
    const todos = datos.all('prestadores');
    const emp = st.emp || '';
    const deEmpresa = (p) => !emp || P.unidadesDe(p).includes(emp);
    const activosRed = todos.filter((p) => p.estado !== 'Baja');
    const conteos = { todas: activosRed.length };
    P.EMPRESAS.forEach((e) => { conteos[e.id] = activosRed.filter((p) => P.unidadesDe(p).includes(e.id)).length; });
    const enEmpresa = todos.filter(deEmpresa);
    const lista = enEmpresa.filter((p) => (!st.tipo || p.tipo === st.tipo) && (!st.zona || P.zonaDe(p) === st.zona) && (st.estado ? p.estado === st.estado : p.estado !== 'Baja') && h.coincide(st.q, P.nombre(p), p.razonSocial, p.codigo, p.cuit, p.especialidad, p.localidad, P.zonaDe(p))).sort((a, b) => P.nombre(a).localeCompare(P.nombre(b), 'es'));
    const ids = new Set(enEmpresa.map((p) => p.id));
    const alertas = P.alertas(datos.db, hoy).filter((a) => { const pid = /^prestadores-/.test(a.ruta || '') ? a.ruta.slice('prestadores-'.length) : ''; return !pid || ids.has(pid); });
    const pendientes = datos.where('listasValores', (l) => l.estado === 'pendiente' && ids.has(l.prestadorId));
    const habs = datos.where('habilitaciones', (x) => ids.has(x.prestadorId));
    const vencidas = habs.filter((x) => P.estadoVencimiento(x.vencimiento, hoy) === 'vencida').length;
    const porVencer = habs.filter((x) => P.estadoVencimiento(x.vencimiento, hoy) === 'por vencer').length;
    const vigentes = (c) => ['vigente', 'por vencer', 'renovado'].includes(P.estadoContrato(c, hoy));
    const convenios = datos.where('contratosPrest', (c) => ids.has(c.prestadorId) && vigentes(c) && (!emp || !c.unidad || P.idEmpresa(c.unidad) === emp));
    const porEmpresa = P.EMPRESAS.map((e) => [e, convenios.filter((c) => !c.unidad || P.idEmpresa(c.unidad) === e.id).length]);
    const porTipo = {};
    enEmpresa.filter((p) => p.estado !== 'Baja').forEach((p) => { porTipo[p.tipo] = (porTipo[p.tipo] || 0) + 1; });
    const porZona = {};
    enEmpresa.filter((p) => p.estado !== 'Baja').forEach((p) => { const z = P.zonaDe(p) || 'Sin zona'; porZona[z] = (porZona[z] || 0) + 1; });
    const nombreEmp = emp ? P.nombreEmpresa(emp) : '';
    const verDebitos = veArea('liquidacion');
    return `
      ${PUI().solapasEmpresa(st, conteos, 'empresa', { comparador: !!(CMP() && CMP().ve()) })}
      ${emp ? `<div class="emp-franja is-${esc(emp)}">${PUI().empresa(emp)}<span>Red, convenios y valores de <strong>${esc(nombreEmp)}</strong>. Los convenios que no dicen empresa valen para todas las que atiende el prestador.</span></div>` : ''}
      <div class="grid grid-kpi">
        ${ui.kpi({ label: emp ? `Prestadores activos · ${nombreEmp}` : 'Prestadores activos', value: h.num(enEmpresa.filter((p) => p.estado === 'Activo').length), hint: Object.entries(porTipo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(' · '), ic: 'office' })}
        ${ui.kpi({ label: emp ? `Convenios vigentes · ${nombreEmp}` : 'Convenios vigentes', value: h.num(convenios.length), hint: emp ? 'Contratos firmados con la empresa elegida' : porEmpresa.map(([e, n]) => `${e.nombre} ${n}`).join(' · '), ic: 'contract' })}
        ${ui.kpi({ label: 'Habilitaciones', value: vencidas ? `${vencidas} ${vencidas === 1 ? 'vencida' : 'vencidas'}` : `${porVencer} por vencer`, hint: vencidas ? `${porVencer} más vencen en 60 días` : 'En los próximos 60 días', ic: 'shield', tone: vencidas ? 'magenta' : '' })}
        ${ui.kpi({ label: 'Valores para aprobar', value: h.num(pendientes.length), hint: pendientes.length ? 'Las liquidaciones usan la versión vigente hasta aprobarlas' : 'Nada pendiente', ic: 'list', tone: pendientes.length ? 'magenta' : '' })}
      </div>
      <div class="vz-zonas prest-zonas" role="group" aria-label="Zonas de cobertura">${P.ZONAS.map((z) => `<button type="button" class="vz-zona${st.zona === z ? ' is-on' : ''}" data-action="zona-red" data-zona="${esc(z)}" aria-pressed="${st.zona === z}"><span class="nombre">${esc(z)}</span><span class="n">${h.num(porZona[z] || 0)}</span><span class="g">${(porZona[z] || 0) === 1 ? 'prestador' : 'prestadores'}</span></button>`).join('')}</div>
      ${pendientes.length ? `<div class="note mb">${icon('info', 'i-sm')}<div><strong>Valores para aprobar:</strong> ${pendientes.map((l) => { const p = prestador(l.prestadorId); return `<a class="link" href="#prestadores-${l.prestadorId}" data-ir-lista="${l.id}">${esc(P.nombre(p))} · ${esc(l.grupo)} v${l.version}${l.comparativo && l.comparativo.promedioPct != null ? ` (${pct(l.comparativo.promedioPct)})` : ''}</a>`; }).join(' · ')}</div></div>` : ''}
      ${alertas.filter((a) => a.nivel === 'alta').length ? `<div class="note is-magenta mb">${icon('alert', 'i-sm')}<div>${alertas.filter((a) => a.nivel === 'alta').slice(0, 5).map((a) => esc(a.texto)).join('<br>')}</div></div>` : ''}
      <div class="toolbar">
        ${h.buscador(st.q, 'Buscar por nombre, código, CUIT, especialidad, localidad o zona…')}
        <select class="select sm" data-change="zona" aria-label="Zona"><option value="">Todas las zonas</option>${P.ZONAS.map((z) => `<option${st.zona === z ? ' selected' : ''}>${esc(z)}</option>`).join('')}</select>
        <select class="select sm" data-change="tipo" aria-label="Tipo"><option value="">Todos los tipos</option>${P.tiposPrestador(datos.db).map((t) => `<option${st.tipo === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <select class="select sm" data-change="estado" aria-label="Estado"><option value="">Sin las bajas</option>${ESTADOS.map((e) => `<option${st.estado === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>
        ${puede() ? `<button class="btn btn-sm btn-ghost" data-action="tipos">${icon('sliders', 'i-sm')} Tipos y especialidades</button>` : ''}
      </div>
      ${ui.table({
        cols: [
          { label: 'Prestador', primary: true, cell: (p) => `<a class="persona" href="#prestadores-${p.id}"><span class="prest-ico is-sm">${icon(ICONO_TIPO(p.tipo), 'i-sm')}</span><span><span class="link">${esc(P.nombre(p))}</span><span class="sub-line">${esc(p.tipo)}${p.especialidad ? ` · ${esc(p.especialidad)}` : ''} · ${esc(p.codigo || '')}</span></span></a>` },
          { label: 'Zona / localidad', cell: (p) => `${esc(P.zonaDe(p) || '—')}<span class="sub-line">${esc([p.localidad, p.provincia].filter(Boolean).join(', '))}</span>` },
          { label: 'Empresas', cell: (p) => PUI().empresas(P.unidadesDe(p)) },
          { label: emp ? `Convenio ${nombreEmp}` : 'Convenio', cell: (p) => { const c = contratosDe(p.id, emp)[0]; if (!c) return ui.badge('Sin contrato', 'magenta'); const e = P.estadoContrato(c, hoy); return `${ui.badge(e === 'por vencer' ? 'Por vencer' : e === 'vencido' ? 'Vencido' : e === 'negociacion' ? 'En negociación' : 'Vigente', e === 'vencido' ? 'magenta' : e === 'por vencer' || e === 'negociacion' ? 'grad' : 'cyan')}<span class="sub-line">${c.vigenciaHasta ? `hasta ${h.fecha(c.vigenciaHasta)}` : 'sin fecha de fin'}</span>`; } },
          { label: 'Habilitaciones', cell: (p) => { const hs = habs.filter((x) => x.prestadorId === p.id); if (!hs.length) return '<span class="muted small">Sin cargar</span>'; const v = hs.filter((x) => P.estadoVencimiento(x.vencimiento, hoy) === 'vencida').length; const pv = hs.filter((x) => P.estadoVencimiento(x.vencimiento, hoy) === 'por vencer').length; return v ? ui.badge(`${v} vencida${v > 1 ? 's' : ''}`, 'magenta', true) : pv ? ui.badge(`${pv} por vencer`, 'grad') : ui.badge(`${hs.length} al día`, 'cyan'); } },
          { label: 'Valores', cell: (p) => { const ls = P.listasDe(datos.db, p.id); const vig = ls.find((l) => P.estadoLista(l) === 'vigente'); const pend = ls.find((l) => l.estado === 'pendiente'); return `${vig ? `Desde ${h.fecha(vig.vigenciaDesde)}` : '<span class="muted">Sin valores</span>'}${pend ? ` ${ui.badge('Para aprobar', 'magenta', true)}` : ''}${vig && vig.comparativo && vig.comparativo.promedioPct != null ? `<span class="sub-line ${claseVar(vig.comparativo.promedioPct)}">${pct(vig.comparativo.promedioPct)} último cambio</span>` : ''}`; } },
          verDebitos ? { label: 'Débitos 12 meses', cls: 'num', cell: (p) => { const r = P.resumenPrestador(datos.db, p.id, hoy); return r.facturado12m ? `${pct(r.pctDebito).replace('+', '')}<span class="sub-line">de ${h.M(r.facturado12m)}</span>` : '<span class="muted">—</span>'; } } : null,
          { label: '', cls: 'right', mlabel: '', cell: (p) => `<a class="btn btn-xs" href="#prestadores-${p.id}">Legajo ${icon('chevron-right', 'i-sm')}</a>` }
        ].filter(Boolean),
        rows: lista,
        empty: todos.length ? 'Ningún prestador coincide con la empresa, la zona o la búsqueda.' : 'Todavía no hay prestadores. Cargá el primero con «Nuevo prestador».', emptyIcon: 'office'
      })}`;
  }

  /* ---------- Vista ---------- */
  function cabecera() {
    const buscador = SALUD.modelo.veBuscadorValores(datos.rol) ? `<a class="btn btn-sm" href="#valores">${icon('map', 'i-sm')} Buscador de valores por zona</a>` : '';
    return h.pagina({ titulo: 'Prestadores y convenios', sub: 'Red de Care Salud, Celius y MyC: alta de prestadores, convenios por empresa, nomencladores y valores, zonas de cobertura y habilitaciones.', acciones: `${buscador}<button class="btn btn-sm" data-action="exportar">${icon('download', 'i-sm')} Exportar</button>${h.btn('prestadores', 'nuevo', 'Nuevo prestador', 'plus')}` });
  }

  SALUD.prestUI = { opcionesPrestadores, aplicarOps, leerDocumento, zonaIA, conectarZonas, venceBadge, pct, claseVar, marcarLeyendo, get leyendo() { return leyendo; }, set leyendo(v) { leyendo = v; } };

  SALUD.vistas.prestadores = {
    titulo: 'Prestadores y convenios',
    modulo: 'prestacional',
    accesible: () => datos.veArea('red'),
    sinAcceso: 'La red de prestadores, sus convenios y valores la administra Prestadores y convenios. Tu sector consulta la cobertura con el buscador por DNI o CUIL/CUIT.',
    render(ctx) {
      const st = ctx.state;
      // Solapa «Comparador entre empresas (IA)»: la misma cabecera y las mismas solapas, con la del comparador activa
      if (ctx.sub === 'comparador') return `${cabecera()}${CMP() ? CMP().pagina(st) : ''}`;
      const p = ctx.sub ? prestador(ctx.sub) : null;
      if (ctx.sub && !p) return `${h.pagina({ titulo: 'Prestador no encontrado' })}<a class="btn btn-sm" href="#prestadores">Volver</a>`;
      if (p) {
        if (st.actual !== p.id) { st.actual = p.id; st.tab = st.irTab || 'datos'; st.lista = st.irLista || null; st.qItem = ''; st.filtroVar = 'todos'; st.verTodo = false; }
        st.irTab = null; st.irLista = null;
        return legajo(p, st);
      }
      return `${cabecera()}${padron(st)}`;
    },
    montar(ctx) {
      // Desde el padrón: ir directo a la lista pendiente
      document.querySelectorAll('#view [data-ir-lista]').forEach((a) => a.addEventListener('click', () => { ctx.state.irTab = 'valores'; ctx.state.irLista = a.dataset.irLista; ctx.state.actual = null; }));
      if (ctx.sub === 'comparador') { if (CMP()) CMP().montar(ctx); return; }
      if (!ctx.sub) return;
      SALUD.auditoriasUI.conectarActas();
      document.querySelectorAll('#view .tabs .tab').forEach((a, i) => a.addEventListener('click', (e) => { e.preventDefault(); ctx.state.tab = (ctx.state._tabs || [])[i] || 'datos'; ctx.render(); }));
      conectarZonas({
        habilitacion: (files) => subirHabilitaciones(ctx.sub, files),
        contrato: (files) => subirContrato(ctx.sub, files),
        valores: (files) => subirValores(ctx.sub, files, ctx.state)
      });
      document.querySelectorAll('#view input[data-adenda]').forEach((inp) => inp.addEventListener('change', async () => {
        if (!inp.files.length) return;
        try {
          const d = await datos.subirArchivo(inp.files[0], { entidad: 'prestador', entidadId: ctx.sub, categoria: 'Adenda' });
          const c = datos.get('contratosPrest', inp.dataset.adenda);
          datos.update('contratosPrest', c.id, { adendas: (c.adendas || []).concat({ fecha: h.hoy(), detalle: inp.files[0].name, documentoId: d.id }) });
          ui.toast('Adenda guardada en el contrato.');
        } catch (e) { ui.toast(e.message, 'warn'); }
      }));
      document.querySelectorAll('#view input[data-legal-prest]').forEach((inp) => inp.addEventListener('change', async () => {
        if (!inp.files.length) return;
        try {
          const r = datos.get('legalesPrest', inp.dataset.legalPrest);
          const d = await datos.subirArchivo(inp.files[0], { entidad: 'prestador', entidadId: ctx.sub, categoria: /carta/i.test(r.medio) ? 'Carta documento' : /telegrama/i.test(r.medio) ? 'Telegrama' : 'Nota' });
          datos.update('legalesPrest', r.id, { archivoId: d.id });
          ui.toast('Copia guardada.');
        } catch (e) { ui.toast(e.message, 'warn'); }
      }));
    },
    acciones: Object.assign({}, SALUD.auditoriasUI.acciones, CMP() ? CMP().acciones : {}, {
      nuevo: () => SALUD.forms.prestador(),
      'editar-prestador': (el, e, ctx) => SALUD.forms.prestador(ctx.sub),
      tipos: () => ui.modal({ title: 'Tipos y especialidades', size: 'narrow', noFooter: true, body: `<p class="small">Los menús de alta son editables: agregá o quitá opciones.</p><div class="row mt" style="gap:8px"><button class="btn btn-sm" data-maction="tipos">${icon('office', 'i-sm')} Tipos de prestador</button><button class="btn btn-sm" data-maction="esps">${icon('stethoscope', 'i-sm')} Especialidades</button></div>`, onAction: { tipos: () => administrarCatalogo('tiposPrestador', 'Tipos de prestador', P.TIPOS_PRESTADOR), esps: () => administrarCatalogo('especialidades', 'Especialidades', P.ESPECIALIDADES) } }),
      'hab-nueva': (el, e, ctx) => formHabilitacion(ctx.sub, null),
      'hab-editar': (el, e, ctx) => formHabilitacion(ctx.sub, el.dataset.id),
      'hab-borrar': async (el) => { if (await ui.confirm({ title: 'Eliminar habilitación', message: 'Se eliminará el registro (el archivo queda en Documentación).', confirmLabel: 'Eliminar', danger: true })) datos.remove('habilitaciones', el.dataset.id); },
      'ctr-nuevo': (el, e, ctx) => formContrato(ctx.sub, null),
      'ctr-editar': (el, e, ctx) => formContrato(ctx.sub, el.dataset.id),
      'ctr-borrar': async (el) => { if (await ui.confirm({ title: 'Eliminar contrato', message: 'Se eliminará el registro del contrato (el archivo queda en Documentación).', confirmLabel: 'Eliminar', danger: true })) datos.remove('contratosPrest', el.dataset.id); },
      'ver-lista': (el, e, ctx) => { ctx.state.lista = el.dataset.id; ctx.state.filtroVar = 'todos'; ctx.state.verTodo = false; ctx.render(); },
      'ver-todo': (el, e, ctx) => { ctx.state.verTodo = true; ctx.render(); },
      'aprobar-lista': async (el) => {
        const l = datos.get('listasValores', el.dataset.id);
        const c = l.comparativo;
        if (!(await ui.confirm({ title: 'Aprobar valores', message: `La ${esc(l.grupo)} v${l.version} (${l.items.length} ítems${c && c.promedioPct != null ? `, ${pct(c.promedioPct)} promedio` : ''}) se usará para liquidar las prestaciones desde el ${h.fecha(l.vigenciaDesde)}. La versión anterior queda en el histórico.`, confirmLabel: 'Aprobar' }))) return;
        const r = P.opsAprobarLista(datos.db, l.id, datos.usuario.usuario);
        if (r.error) return ui.toast(r.error, 'warn');
        aplicarOps(r.ops);
        ui.toast(`Valores aprobados: rigen desde el ${h.fecha(l.vigenciaDesde)}.`);
      },
      'rechazar-lista': async (el) => { if (await ui.confirm({ title: 'Rechazar la lista', message: 'La lista queda como rechazada y no se usa para liquidar.', confirmLabel: 'Rechazar', danger: true })) datos.update('listasValores', el.dataset.id, { estado: 'rechazada', revisadaPor: datos.usuario.usuario }); },
      'aumento-general': (el, e, ctx) => aumentoGeneral(ctx.sub, ctx.state),
      'lista-manual': (el, e, ctx) => ui.modal({
        title: 'Nueva lista de valores', size: 'narrow',
        body: ui.form([{ name: 'grupo', label: 'Nombre de la lista', required: true, placeholder: 'Valores ambulatorios' }, { name: 'desde', label: 'Rige desde', type: 'date', required: true }], { grupo: 'Valores generales', desde: h.hoy() }),
        onSubmit(val) { const n = crearPendiente(ctx.sub, { grupo: val.grupo, items: [], vigenciaDesde: val.desde }); ctx.state.lista = n.id; ui.toast('Lista creada: agregá los ítems y aprobala.'); return undefined; }
      }),
      'item-nuevo': (el) => editarItem(el.dataset.id, null),
      'item-editar': (el) => { const l = datos.get('listasValores', el.dataset.id); editarItem(l.id, l.items.findIndex((i) => i.codigo === el.dataset.codigo)); },
      'consultar-valor': (el, e, ctx) => ui.modal({
        title: 'Valor vigente', size: 'narrow', noFooter: true,
        body: `${ui.form([{ name: 'codigo', label: 'Código de la práctica', required: true }, { name: 'fecha', label: 'Fecha de la prestación', type: 'date' }], { fecha: h.hoy() })}<div id="valor-resultado" class="mt"></div>`,
        onMount(d, form) {
          const upd = () => {
            const v = ui.read(form);
            const r = v.codigo ? P.valorVigente(datos.db, ctx.sub, v.codigo, v.fecha || h.hoy()) : null;
            document.getElementById('valor-resultado').innerHTML = !v.codigo ? '' : r ? `<div class="vac-ok">${icon('check', 'i-sm')} <div><strong>${h.$$(r.valor)}</strong> · ${esc(r.item.descripcion || '')}<br><span class="small">${esc(r.lista.grupo)} v${r.lista.version}, desde ${h.fecha(r.lista.vigenciaDesde)}${r.item.requiereAutorizacion ? ' · requiere autorización' : ''}</span></div></div>` : `<div class="vac-bloqueo">${icon('alert', 'i-sm')} Sin valor aprobado para ese código en esa fecha.</div>`;
          };
          form.addEventListener('input', upd);
        }
      }),
      'imprimir-comparativo': (el) => {
        const l = datos.get('listasValores', el.dataset.id);
        const ant = P.anteriorDe(datos.db, l);
        SALUD.legales.imprimir(informeComparativo(l, ant, P.comparar(ant, l, P.consumoPorCodigo(datos.db, l.prestadorId)), prestador(l.prestadorId)));
      },
      'exportar-comparativo': (el) => {
        const l = datos.get('listasValores', el.dataset.id);
        const ant = P.anteriorDe(datos.db, l);
        const c = P.comparar(ant, l);
        h.csv(`comparativo-${util.slug(P.nombre(prestador(l.prestadorId)))}-v${ant.version}-v${l.version}.csv`, [['Código', 'Descripción', `Valor v${ant.version}`, `Valor v${l.version}`, 'Variación %', 'Estado']].concat(c.items.map((i) => [i.codigo, i.descripcion || '', i.anterior == null ? '' : h.csvNum(i.anterior), i.nuevo == null ? '' : h.csvNum(i.nuevo), i.variacionPct == null ? '' : h.csvNum(i.variacionPct), { subio: 'Sube', bajo: 'Baja', igual: 'Sin cambio', nuevo: 'Nuevo', eliminado: 'Eliminado' }[i.estado]])));
      },
      'legal-prest': (el, e, ctx) => formLegal(ctx.sub, el.dataset.id || null),
      'legal-prest-borrar': async (el) => { if (await ui.confirm({ title: 'Eliminar comunicación', message: 'Se eliminará del legajo del prestador.', confirmLabel: 'Eliminar', danger: true })) datos.remove('legalesPrest', el.dataset.id); },
      empresa: (el, e, ctx) => { ctx.state.emp = el.dataset.emp || ''; ctx.render(); },
      'zona-red': (el, e, ctx) => { ctx.state.zona = ctx.state.zona === el.dataset.zona ? '' : el.dataset.zona; ctx.render(); },
      'aud-nueva': (el, e, ctx) => SALUD.forms.auditoria(null, { prestadorId: ctx.sub }),
      'liq-nueva': (el, e, ctx) => SALUD.forms.liquidacion({ prestadorId: ctx.sub }),
      // En la solapa del comparador, Exportar baja la comparativa que se ve
      exportar: (el, e, ctx) => (ctx && ctx.sub === 'comparador' && CMP() ? CMP().exportar(ctx.state) : h.csv('prestadores.csv', [['N.º', 'Nombre', 'Razón social', 'Tipo', 'Especialidad', 'CUIT', 'Estado', 'Zona', 'Empresas', 'Localidad', 'Provincia', 'Teléfono', 'Email', 'Contrato hasta', 'Habilitaciones vencidas', 'Valores vigentes desde']].concat(datos.all('prestadores').map((p) => {
        const c = datos.where('contratosPrest', (x) => x.prestadorId === p.id).sort((a, b) => String(b.vigenciaDesde).localeCompare(String(a.vigenciaDesde)))[0];
        const vig = P.listasDe(datos.db, p.id).find((l) => P.estadoLista(l) === 'vigente');
        return [p.codigo, P.nombre(p), p.razonSocial, p.tipo, p.especialidad || '', util.fmtCuit(p.cuit || ''), p.estado, P.zonaDe(p) || '', nombresEmpresas(P.unidadesDe(p)).join(' / '), p.localidad || '', p.provincia || '', (p.contacto || {}).telefono || '', (p.contacto || {}).email || '', c && c.vigenciaHasta ? h.fecha(c.vigenciaHasta) : '', datos.where('habilitaciones', (x) => x.prestadorId === p.id && P.estadoVencimiento(x.vencimiento) === 'vencida').length, vig ? h.fecha(vig.vigenciaDesde) : ''];
      }))))
    }),
    cambios: Object.assign({
      tipo: (el, e, ctx) => { ctx.state.tipo = el.value; ctx.render(); },
      zona: (el, e, ctx) => { ctx.state.zona = el.value; ctx.render(); },
      estado: (el, e, ctx) => { ctx.state.estado = el.value; ctx.render(); },
      'filtro-var': (el, e, ctx) => { ctx.state.filtroVar = el.value; ctx.render(); },
      'lista-desde': (el) => { const l = datos.get('listasValores', el.dataset.id); datos.update('listasValores', l.id, { vigenciaDesde: el.value }); },
      'lista-grupo': (el) => { const l = datos.get('listasValores', el.dataset.id); const tmp = Object.assign({}, l, { grupo: el.value }); const ant = P.anteriorDe(datos.db, tmp); datos.update('listasValores', l.id, { grupo: el.value, version: proximaVersion(l.prestadorId, el.value), comparativo: ant ? Object.assign({ contraId: ant.id }, P.comparar(ant, tmp, P.consumoPorCodigo(datos.db, l.prestadorId)).resumen) : null }); }
    }, CMP() ? CMP().cambios : {}),
    entradas: Object.assign({
      buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); },
      item: (el, e, ctx) => { ctx.state.qItem = el.value; ctx.render(); }
    }, CMP() ? CMP().entradas : {})
  };
})(window);
