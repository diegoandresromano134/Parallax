/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Configuración
   Empresa, categorías (fijas / variables) y presupuesto, unidades de
   negocio, tasas de haberes y alertas, usuarios y roles, seguridad
   (verificación en 2 pasos), registro de actividad, asistente de IA,
   respaldo y mi cuenta.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, modelo, calculos: calc } = SALUD;
  const esc = h.esc;

  const cache = { usuarios: null, actividad: null, uso: null, seguridad: null };

  /* ---------- Verificación en 2 pasos: ayudas ---------- */
  const NOMBRE_CANAL = { email: 'Email', sms: 'SMS' };
  function enmascarar(canal, v) {
    v = String(v || '');
    if (!v) return '';
    if (canal === 'sms') return v.length > 6 ? `${v.slice(0, 3)} ••• •••-${v.slice(-4)}` : '••••';
    const [u, dom] = v.split('@');
    if (!dom) return '••••';
    return `${u.charAt(0)}${'•'.repeat(Math.max(2, Math.min(6, u.length - 2)))}${u.length > 1 ? u.slice(-1) : ''}@${dom}`;
  }
  /** Estado de la verificación en 2 pasos de un usuario (de /api/usuarios o /api/seguridad). */
  function estado2p(x, activa) {
    const tieneEmail = !!x.email;
    const tieneCel = !!x.celular;
    if (!tieneEmail && !tieneCel) return `${ui.badge('Sin email ni celular', 'magenta', true)}<span class="sub-line">Lo carga en su primer ingreso</span>`;
    if (!activa) return `${ui.badge('Desactivada', 'outline')}<span class="sub-line">En este servidor</span>`;
    const canal = x.canalPreferido || x.canal || (tieneEmail ? 'email' : 'sms');
    const ok = canal === 'sms' ? x.celularVerificado : x.emailVerificado;
    return `${ui.badge(NOMBRE_CANAL[canal], ok ? 'cyan' : 'outline', ok)}<span class="sub-line">${ok ? 'Verificado' : 'Se verifica con el próximo código'}</span>`;
  }
  const medios = (x) => [x.email ? `<span class="medio">${icon('mail', 'i-sm')} Email ${x.emailVerificado ? 'verificado' : 'sin verificar'}</span>` : '', x.celular ? `<span class="medio">${icon('phone', 'i-sm')} Celular ${x.celularVerificado ? 'verificado' : 'sin verificar'}</span>` : ''].filter(Boolean).join('<br>') || '<span class="muted">—</span>';

  async function cargar(clave, ruta) {
    try { cache[clave] = await datos.api(ruta); } catch (e) { cache[clave] = { error: e.message }; }
    SALUD.app.render();
  }

  /* ---------- Empresa ---------- */
  function empresa(admin) {
    const e = datos.config().empresa || {};
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Datos de la empresa', ic: 'office', cuerpo: `<dl class="kv">${[['Nombre', e.nombre], ['Razón social', e.razonSocial], ['CUIT', util.fmtCuit(e.cuit)], ['Condición frente al IVA', e.condicionIva], ['Ingresos Brutos', e.iibb], ['Registro en la SSS (RNEMP)', e.rnemp], ['Domicilio', e.domicilio], ['Email', e.email], ['Teléfono', e.telefono], ['ART', [e.art, e.artPoliza ? `póliza ${e.artPoliza}` : '', e.artTelefono].filter(Boolean).join(' · ')], ['Emergencias (área protegida)', [e.emergencias, e.emergenciasTelefono].filter(Boolean).join(' · ')]].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '<span class="muted">Pendiente</span>'}</dd>`).join('')}</dl>${admin ? `<button class="btn btn-sm mt" data-action="editar-empresa">${icon('edit', 'i-sm')} Editar</button>` : ''}
        <p class="muted small mt">La condición frente al IVA define cómo se calcula el resultado: si es Responsable Inscripto, los importes van sin IVA (crédito y débito fiscal).</p>` })}
      ${h.tarjeta({ titulo: 'Documentación de la empresa', ic: 'paperclip', cuerpo: h.listaAdjuntos({ entidad: 'empresa', id: 'empresa', vacio: 'Estatuto, habilitaciones, inscripción en la Superintendencia, constancia de CUIT…' }).replace(/^/, `<div id="docs-empresa-empresa">`) + '</div>' })}
    </div>`;
  }

  /* ---------- Categorías ---------- */
  function categorias(admin) {
    const cats = datos.config().categorias || [];
    const fila = (c) => `<tr><td>${esc(c.nombre)}${c.prestacional ? '<span class="sub-line">Cuenta para la siniestralidad</span>' : c.cuota ? '<span class="sub-line">Ingreso por cuotas</span>' : ''}</td>
      <td>${c.tipo === 'egreso' ? (admin ? `<select class="select sm" data-change="naturaleza" data-id="${c.id}" aria-label="Naturaleza"><option value="fijo"${c.naturaleza === 'fijo' ? ' selected' : ''}>Fijo</option><option value="variable"${c.naturaleza === 'variable' ? ' selected' : ''}>Variable</option></select>` : h.naturalezaBadge(c.naturaleza)) : ui.badge('Ingreso', 'outline')}</td>
      <td class="num">${c.tipo === 'egreso' ? (admin ? `<input class="input num" style="max-width:160px" type="number" min="0" step="1000" value="${c.presupuesto || ''}" data-change="presupuesto" data-id="${c.id}" aria-label="Presupuesto mensual">` : h.plata0(c.presupuesto || 0)) : ''}</td>
      <td class="right">${admin ? `<span class="tiny-btns">${ui.iconBtn('editar-cat', 'edit', 'Editar', `data-id="${c.id}"`)}${ui.iconBtn('borrar-cat', 'trash', 'Eliminar', `data-id="${c.id}"`)}</span>` : ''}</td></tr>`;
    const grupo = (t, lista) => `<tr class="grupo"><td colspan="4"><strong>${esc(t)}</strong></td></tr>${lista.map(fila).join('')}`;
    return `
      <div class="note mb">${icon('info', 'i-sm')}<div>La <strong>naturaleza</strong> de cada categoría define si sus gastos son <strong>fijos</strong> (estructura que se paga igual, se venda o no) o <strong>variables</strong> (crecen con la actividad). Si cambiás una categoría, se recalculan todos los reportes. El presupuesto es mensual.</div></div>
      <div class="toolbar"><span class="grow"></span>${admin ? `<button class="btn btn-sm btn-primary" data-action="nueva-cat">${icon('plus', 'i-sm')} Nueva categoría</button>` : ''}</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Categoría</th><th>Naturaleza</th><th class="num">Presupuesto mensual</th><th></th></tr></thead><tbody>
        ${grupo('Gastos fijos', cats.filter((c) => c.tipo === 'egreso' && c.naturaleza === 'fijo'))}
        ${grupo('Gastos variables', cats.filter((c) => c.tipo === 'egreso' && c.naturaleza !== 'fijo'))}
        ${grupo('Ingresos', cats.filter((c) => c.tipo === 'ingreso'))}
      </tbody></table></div>
      <h3 class="ficha-title mt">${icon('layers', 'i-sm')} Unidades de negocio</h3>
      <ul class="mini-list">${(datos.config().unidades || []).map((u) => `<li><span>${esc(u.nombre)} <span class="muted mono tiny">${esc(u.id)}</span></span>${admin ? ui.iconBtn('editar-unidad', 'edit', 'Renombrar', `data-id="${u.id}"`) : ''}</li>`).join('')}</ul>
      ${admin ? `<button class="btn btn-xs mt" data-action="nueva-unidad">${icon('plus', 'i-sm')} Agregar unidad</button>` : ''}`;
  }

  /* ---------- Parámetros ---------- */
  function parametros(admin) {
    const c = datos.config();
    const hb = c.haberes || {}, al = c.alertas || {}, co = c.cobranza || {}, crm = c.crm || {};
    const filas = (pares) => `<dl class="kv">${pares.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Aportes y contribuciones', ic: 'calculator', sub: 'Para estimar recibos y costo del personal. Verificalos con tu estudio contable.', cuerpo: filas([['Jubilación (aporte)', `${hb.jubilacion} %`], ['Ley 19.032 · PAMI (aporte)', `${hb.ley19032} %`], ['Obra social (aporte)', `${hb.obraSocial} %`], ['Cuota sindical', `${hb.sindicato} %`], ['Contribuciones de seguridad social', `${hb.contribuciones} %`], ['Contribución obra social', `${hb.contribucionesOS} %`], ['ART', `${hb.art} %`], ['Día de pago de haberes', `${hb.diaPago} del mes siguiente`], ['Vencimiento F.931', `día ${hb.diaVencimientoF931}`]]) + (admin ? `<button class="btn btn-sm mt" data-action="editar-param" data-grupo="haberes">${icon('edit', 'i-sm')} Editar</button>` : '') })}
      ${h.tarjeta({ titulo: 'Alertas', ic: 'alert', cuerpo: filas([['Avisar matrículas con anticipación', `${al.diasMatricula} días`], ['Avisar pagos próximos', `${al.diasVencimiento} días`], ['Siniestralidad máxima', `${al.siniestralidadMax} %`], ['Saldo mínimo de caja', h.$(al.saldoMinimo || 0)]]) + (admin ? `<button class="btn btn-sm mt" data-action="editar-param" data-grupo="alertas">${icon('edit', 'i-sm')} Editar</button>` : '') })}
      ${h.tarjeta({ titulo: 'Cobranza de cuotas', ic: 'coins', cuerpo: filas([['Día de vencimiento de cuotas', co.diaVencimiento], ['IVA de las cuotas (si el plan no lo define)', `${co.ivaCuotas} %`], ['Recargo por mora (referencia)', `${co.recargoMora} % mensual`]]) + (admin ? `<button class="btn btn-sm mt" data-action="editar-param" data-grupo="cobranza">${icon('edit', 'i-sm')} Editar</button>` : '') })}
      ${h.tarjeta({ titulo: 'Comercial', ic: 'target', cuerpo: filas([['Meta mensual de cápitas nuevas', crm.metaCapitasMes], ['Comisión de venta (referencia)', `${crm.comisionPct} %`]]) + (admin ? `<button class="btn btn-sm mt" data-action="editar-param" data-grupo="crm">${icon('edit', 'i-sm')} Editar</button>` : '') })}
    </div>`;
  }
  const PARAMS = {
    haberes: [['jubilacion', 'Jubilación (%)'], ['ley19032', 'Ley 19.032 (%)'], ['obraSocial', 'Obra social · aporte (%)'], ['sindicato', 'Cuota sindical (%)'], ['contribuciones', 'Contribuciones seguridad social (%)'], ['contribucionesOS', 'Contribución obra social (%)'], ['art', 'ART (%)'], ['diaPago', 'Día de pago'], ['diaVencimientoF931', 'Día de vencimiento F.931']],
    alertas: [['diasMatricula', 'Días de anticipación para matrículas'], ['diasVencimiento', 'Días de anticipación para pagos'], ['siniestralidadMax', 'Siniestralidad máxima (%)'], ['saldoMinimo', 'Saldo mínimo de caja ($)']],
    cobranza: [['diaVencimiento', 'Día de vencimiento de cuotas'], ['ivaCuotas', 'IVA de cuotas (%)'], ['recargoMora', 'Recargo por mora (% mensual)']],
    crm: [['metaCapitasMes', 'Meta mensual de cápitas'], ['comisionPct', 'Comisión de venta (%)']]
  };

  /* ---------- Usuarios ---------- */
  function usuarios() {
    if (datos.modo !== 'servidor') return `<div class="note">${icon('info', 'i-sm')}<div>En la demostración no hay usuarios reales: probá los distintos roles desde la pantalla de ingreso. Con el servidor, acá creás los usuarios de cada área.</div></div>${rolesTabla()}`;
    if (!cache.usuarios) { cache.usuarios = { cargando: true }; cargar('usuarios', '/api/usuarios'); }
    const u = cache.usuarios;
    if (u.cargando) return ui.empty('Cargando…', 'users');
    if (u.error) return ui.empty(esc(u.error), 'alert');
    return `<div class="toolbar"><span class="grow"></span><button class="btn btn-sm btn-primary" data-action="nuevo-usuario">${icon('user-plus', 'i-sm')} Nuevo usuario</button></div>
      ${ui.table({
        cols: [
          { label: 'Usuario', primary: true, cell: (x) => `${esc(x.nombre || x.usuario)}<span class="sub-line mono">${esc(x.usuario)}${x.area ? ` · ${esc(x.area)}` : ''}${x.email ? ` · ${esc(x.email)}` : ''}${x.celular ? ` · ${esc(x.celular)}` : ''}</span>` },
          { label: 'Rol', cell: (x) => `${esc((modelo.ROLES[x.rol] || {}).nombre || x.rol)}${x.permisos && x.permisos.credenciales ? '<span class="sub-line">+ permiso de Credenciales</span>' : ''}` },
          { label: 'Verificación en 2 pasos', cell: (x) => estado2p(x, x.dosPasos || !(x.email || x.celular)) },
          { label: 'Último ingreso', cell: (x) => (x.ultimoIngreso ? util.fmtDateTime(x.ultimoIngreso) : '<span class="muted">Nunca</span>') },
          { label: 'Estado', cell: (x) => (x.activo ? ui.badge('Activo', 'cyan') : ui.badge('Inactivo', 'outline')) },
          { label: '', cls: 'right', mlabel: '', cell: (x) => `<span class="tiny-btns">${ui.iconBtn('editar-usuario', 'edit', 'Editar', `data-id="${x.id}"`)}${x.id !== datos.usuario.id ? ui.iconBtn('borrar-usuario', 'trash', 'Eliminar', `data-id="${x.id}"`) : ''}</span>` }
        ],
        rows: u.usuarios || []
      })}${rolesTabla()}`;
  }
  function rolesTabla() {
    return `<h3 class="ficha-title mt">${icon('lock', 'i-sm')} Qué ve cada rol</h3>${ui.table({
      cols: [
        { label: 'Rol', primary: true, cell: (r) => `<strong>${esc(r.nombre)}</strong><span class="sub-line">${esc(r.descripcion)}</span>` },
        { label: 'Finanzas', cell: (r) => (r.modulos.includes('finanzas') ? icon('check', 'i-sm') : '—') },
        { label: 'Recursos humanos', cell: (r) => (!r.modulos.includes('personal') ? '—' : r.legajos === 'editar' ? 'Edita los legajos' : 'Ve los legajos') },
        { label: 'Salud del personal', cell: (r) => (r.salud ? icon('check', 'i-sm') : '—') },
        { label: 'Comercial', cell: (r) => (r.modulos.includes('comercial') ? icon('check', 'i-sm') : '—') },
        { label: 'Modifica', cell: (r) => (r.escritura ? 'Sí' : 'No') }
      ],
      rows: Object.values(modelo.ROLES)
    })}<p class="muted small mt">El asistente de IA respeta el mismo permiso: solo consulta los módulos del rol de quien pregunta.</p>`;
  }
  function formUsuario(id) {
    const u = id ? (cache.usuarios.usuarios || []).find((x) => x.id === id) : null;
    ui.modal({
      title: u ? `Editar usuario ${u.usuario}` : 'Nuevo usuario',
      body: ui.form([
        { name: 'nombre', label: 'Nombre y apellido', required: true },
        { name: 'usuario', label: 'Usuario', required: true, attrs: 'autocapitalize="none" spellcheck="false"' },
        { name: 'rol', label: 'Rol', type: 'select', options: Object.entries(modelo.ROLES).map(([k, r]) => ({ value: k, label: r.nombre })) },
        { name: 'area', label: 'Área o sector', placeholder: 'Ej.: Autorizaciones, Recepción, Credenciales', hint: 'Se muestra en el chat interno, debajo del nombre.' },
        { name: 'turno', label: 'Turno de auditoría', type: 'select', options: [{ value: '', label: '—' }, { value: 'manana', label: 'Mañana (7 a 14 h)' }, { value: 'tarde', label: 'Tarde (14 a 21 h)' }], hint: 'Para el rol Auditoría comercial: las Fichas se asignan a quien está de turno.' },
        { name: 'password', label: u ? 'Nueva contraseña (dejar vacío para no cambiarla)' : 'Contraseña inicial', type: 'password', attrs: 'autocomplete="new-password" minlength="10"', required: !u, hint: 'Al menos 10 caracteres. Puede cambiarla desde «¿Olvidaste tu contraseña?».' },
        { type: 'section', label: 'Verificación en 2 pasos' },
        { name: 'email', label: 'Email', type: 'email', attrs: 'autocomplete="off"' },
        { name: 'celular', label: 'Celular', type: 'tel', attrs: 'autocomplete="off" inputmode="tel"', placeholder: '11 2345-6789', hint: 'Con código de área. Se guarda como +54 9…' },
        { name: 'canalPreferido', label: 'Enviar el código por', type: 'select', options: [{ value: 'email', label: 'Email' }, { value: 'sms', label: 'SMS al celular' }], hint: 'Cargá al menos uno. Si cambiás el email o el celular, se verifica con el próximo código.' },
        { name: 'activo', label: 'Usuario activo', type: 'switch' },
        { type: 'section', label: 'Permisos especiales' },
        { name: 'permisoCredenciales', label: 'Permiso de Credenciales', type: 'switch', hint: 'Opera el circuito de Credenciales digitales: confirma la 1.ª cuota, valida u observa los papeles de la familia, carga papeles a mano, da de alta o de baja credenciales con el tilde y ejecuta las bajas del padrón. Sirve para roles del área comercial (Comercial y ventas); Dirección y el rol «Credenciales digitales (operativo)» ya lo tienen siempre.' }
      ], Object.assign({ rol: 'consulta', activo: true, canalPreferido: 'email' }, u || {}, { canalPreferido: (u && u.canalPreferido) || 'email', permisoCredenciales: !!(u && u.permisos && u.permisos.credenciales) })),
      onSubmit(v) {
        if (!String(v.email || '').trim() && !String(v.celular || '').trim()) { ui.toast('Cargá el email o el celular: ahí llega el código de la verificación en 2 pasos.', 'warn'); return false; }
        if (v.canalPreferido === 'sms' && !String(v.celular || '').trim()) v.canalPreferido = 'email';
        if (v.canalPreferido === 'email' && !String(v.email || '').trim()) v.canalPreferido = 'sms';
        v.permisos = { credenciales: v.permisoCredenciales === true };
        delete v.permisoCredenciales;
        datos.api('/api/usuarios', { json: Object.assign({ id: u ? u.id : undefined }, v) })
          .then((r) => {
            ui.toast('Usuario guardado.');
            cache.usuarios = null; cache.seguridad = null;
            if (r && r.usuario && r.usuario.id === datos.usuario.id) Object.assign(datos.usuario, r.usuario);
            SALUD.app.render();
          })
          .catch((e) => ui.toast(e.message, 'warn'));
        return undefined;
      }
    });
  }

  /* ---------- Actividad ---------- */
  function actividad(st) {
    if (datos.modo !== 'servidor') return `<div class="note">${icon('info', 'i-sm')}<div>El registro de actividad funciona con el servidor: guarda quién ingresó, qué creó, modificó o eliminó, qué archivos descargó y qué le consultó al asistente.</div></div>`;
    if (!cache.actividad || cache.actividad.q !== (st.qAct || '')) { cache.actividad = { cargando: true, q: st.qAct || '' }; cargar('actividad', `/api/actividad?limite=400&q=${encodeURIComponent(st.qAct || '')}`).then(() => { if (cache.actividad) cache.actividad.q = st.qAct || ''; }); }
    const a = cache.actividad;
    return `<div class="toolbar"><label class="search">${icon('search', 'i-sm')}<input class="input" id="buscar-act" type="search" placeholder="Filtrar por usuario, acción o registro…" value="${esc(st.qAct || '')}" data-input="act"></label><button class="btn btn-sm" data-action="refrescar-act">${icon('refresh', 'i-sm')} Actualizar</button></div>
      ${a.cargando ? ui.empty('Cargando…', 'history') : ui.table({
        cols: [
          { label: 'Fecha', cell: (x) => `<span class="nowrap">${util.fmtDateTime(x.fecha)}</span>` },
          { label: 'Usuario', cell: (x) => `${esc(x.usuario)}<span class="sub-line">${esc((modelo.ROLES[x.rol] || {}).nombre || '')}</span>` },
          { label: 'Acción', primary: true, cell: (x) => `${esc(x.accion)}${x.coleccion ? ` · ${esc(x.coleccion)}` : ''}<span class="sub-line">${esc(x.registro || x.detalle || '')}${x.campos && x.campos.length ? ` · ${esc(x.campos.join(', '))}` : ''}</span>` },
          { label: 'IP', cell: (x) => `<span class="mono tiny">${esc(x.ip || '')}</span>` }
        ],
        rows: a.actividad || [],
        empty: 'Sin actividad registrada.'
      })}`;
  }

  /* ---------- Asistente ---------- */
  function ia(admin) {
    const est = datos.ia;
    let uso = '';
    if (admin && datos.modo === 'servidor') {
      if (!cache.uso) { cache.uso = { cargando: true }; cargar('uso', '/api/ia/uso'); }
      const u = cache.uso.uso;
      if (u) uso = `<dl class="kv mt"><dt>Conversaciones</dt><dd>${util.num(u.conversaciones)}</dd><dt>Llamadas al modelo</dt><dd>${util.num(u.llamadas)}</dd><dt>Tokens de entrada</dt><dd>${util.num(u.entrada)} (+ ${util.num(u.cacheLeido)} leídos de caché)</dd><dt>Tokens de salida</dt><dd>${util.num(u.salida)}</dd></dl><p class="muted small mt">El costo depende del modelo y se factura en tu cuenta de la API de Claude (console.anthropic.com).</p>`;
    }
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Estado del asistente', ic: 'sparkles', cuerpo: `${est.disponible ? `<p>${ui.badge('Activo', 'cyan', true)} Modelo <span class="mono">${esc(est.modelo)}</span> · esfuerzo ${esc(est.esfuerzo || '')}</p>` : `<p>${ui.badge('Inactivo', 'magenta', true)}</p><p class="small mt">${esc(est.motivo || '')}</p>`}${uso}` })}
      ${h.tarjeta({ titulo: 'Cómo funciona y qué datos usa', ic: 'shield', cuerpo: `<ul class="mini-list">
        <li><span>Usa la API de Claude (Anthropic) desde tu servidor; la clave nunca llega al navegador.</span></li>
        <li><span>Consulta los datos con herramientas de solo lectura: no puede crear, modificar ni borrar nada.</span></li>
        <li><span>Solo accede a los módulos del rol de quien pregunta (por ejemplo, Comercial no ve haberes).</span></li>
        <li><span>A la API se envía la pregunta y el resultado de las herramientas que usa (cifras y resúmenes), no la base completa.</span></li>
        <li><span>Las conversaciones se guardan en tu servidor y cada usuario puede borrarlas.</span></li>
        <li><span>Lee facturas en PDF o foto para precargar gastos (siempre revisás antes de guardar).</span></li>
      </ul><p class="muted small mt">Configuración: variable de entorno ANTHROPIC_API_KEY en el servidor. Opcionales: SALUD_IA_MODELO y SALUD_IA_ESFUERZO.</p>` })}
    </div>`;
  }

  /* ---------- Datos y respaldo ---------- */
  function respaldo(admin) {
    const db = datos.db;
    const n = (c) => (db[c] || []).length;
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Respaldo', ic: 'database', cuerpo: `<p class="small">Descargá una copia completa de la base (JSON). ${datos.modo === 'servidor' ? 'El servidor además guarda una copia diaria automática en la carpeta de datos (respaldos/), de los últimos 30 días.' : 'En la demostración los datos viven solo en este navegador.'}</p>
        <div class="row mt">${admin ? `<button class="btn btn-sm" data-action="descargar">${icon('download', 'i-sm')} Descargar respaldo</button><button class="btn btn-sm" data-action="restaurar">${icon('upload', 'i-sm')} Restaurar respaldo</button>` : '<span class="muted small">Solo Dirección puede descargar o restaurar respaldos.</span>'}</div>
        <dl class="kv mt"><dt>Movimientos</dt><dd>${util.num(n('movimientos'))}</dd><dt>Comprobantes de gastos</dt><dd>${util.num(n('gastos'))}</dd><dt>Comprobantes de ventas</dt><dd>${util.num(n('ventas'))}</dd><dt>Legajos / recibos</dt><dd>${util.num(n('personal'))} / ${util.num(n('recibos'))}</dd><dt>Afiliados</dt><dd>${util.num(n('afiliados'))}</dd><dt>Archivos adjuntos</dt><dd>${util.num(n('documentos'))}</dd></dl>` })}
      ${admin ? h.tarjeta({ titulo: 'Empezar a operar', ic: 'refresh', cuerpo: `${db.meta && db.meta.demo ? `<div class="note is-magenta mb">${icon('info', 'i-sm')}<div>La base tiene <strong>datos de demostración</strong>.</div></div>` : ''}
        <p class="small">«Vaciar la base» borra movimientos, comprobantes, personal, afiliados, CRM y tareas, y conserva la configuración (empresa, categorías, presupuesto, unidades y tasas). Descargá un respaldo antes.</p>
        <div class="row mt"><button class="btn btn-sm btn-danger" data-action="vaciar">${icon('trash', 'i-sm')} Vaciar la base</button><button class="btn btn-sm" data-action="cargar-demo">${icon('database', 'i-sm')} Cargar datos de demostración</button></div>` }) : ''}
    </div>`;
  }

  /* ---------- Seguridad ---------- */
  function seguridad() {
    if (datos.modo !== 'servidor') {
      return `<div class="note">${icon('info', 'i-sm')}<div>En la demostración el código de verificación se muestra en la pantalla de ingreso. Con el servidor, cada ingreso se confirma con un código de 6 dígitos que llega por <strong>email</strong> o <strong>SMS</strong>, y acá ves el estado del envío y de cada usuario.</div></div>${comoFunciona(10)}`;
    }
    if (!cache.seguridad) { cache.seguridad = { cargando: true }; cargar('seguridad', '/api/seguridad'); }
    const s = cache.seguridad;
    if (s.cargando) return ui.empty('Cargando…', 'shield');
    if (s.error) return ui.empty(esc(s.error), 'alert');
    const canal = (id, titulo, ic, est, tengo) => `<div class="canal-envio">
        <div class="canal-envio-cab">${icon(ic, 'i-sm')}<strong>${titulo}</strong>${est.configurado ? ui.badge('Configurado', 'cyan', true) : ui.badge('Sin configurar', 'magenta', true)}</div>
        <p class="small muted">${esc(est.detalle)}</p>
        ${est.configurado ? '' : `<p class="small">Mientras tanto, los códigos de este medio se escriben en la consola del servidor (modo puesta en marcha).</p>`}
        <button class="btn btn-sm" data-action="prueba-envio" data-canal="${id}"${tengo ? '' : ' disabled title="Cargá este medio en tu usuario para probarlo"'}>${icon('send', 'i-sm')} Enviarme una prueba</button>
      </div>`;
    const yo = datos.usuario;
    return `<div class="grid grid-2">
      ${h.tarjeta({ titulo: 'Verificación en 2 pasos', ic: 'shield', cuerpo: `<p>${s.dosPasos ? ui.badge('Activa para todos los usuarios', 'cyan', true) : ui.badge('Desactivada', 'magenta', true)}</p>
        ${s.dosPasos ? '' : '<p class="small mt">Está desactivada con la variable SALUD_DOS_PASOS=0. Quitala y reiniciá el servidor para volver a pedir el código.</p>'}
        ${comoFunciona(s.minutos)}` })}
      ${h.tarjeta({ titulo: 'Envío de códigos', ic: 'send', cuerpo: `<div class="canales-envio">${canal('email', 'Email', 'mail', s.mensajeria.email, !!yo.email)}${canal('sms', 'SMS', 'phone', s.mensajeria.sms, !!yo.celular)}</div>
        <p class="muted small mt">Se configura con variables de entorno del servidor: SALUD_SMTP_* para el email (Gmail, Microsoft 365 o el correo de la empresa) y TWILIO_* para los SMS. Ver el README.</p>` })}
    </div>
    <h3 class="ficha-title mt">${icon('users', 'i-sm')} Usuarios</h3>
    ${ui.table({
      cols: [
        { label: 'Usuario', primary: true, cell: (x) => `${esc(x.nombre || x.usuario)}<span class="sub-line mono">${esc(x.usuario)}</span>` },
        { label: 'Código por', cell: (x) => estado2p(x, s.dosPasos) },
        { label: 'Medios cargados', cell: medios },
        { label: 'Estado', cell: (x) => (x.activo ? ui.badge('Activo', 'cyan') : ui.badge('Inactivo', 'outline')) }
      ],
      rows: s.usuarios || []
    })}
    <p class="muted small mt">Para cargar o cambiar el email o el celular de alguien, editalo en «Usuarios y roles».</p>`;
  }
  function comoFunciona(minutos) {
    return `<ul class="mini-list mt">
      <li><span>Después de la contraseña, el sistema pide un código de 6 dígitos que llega por email o SMS.</span></li>
      <li><span>El código vence a los ${minutos} minutos, sirve una sola vez y se bloquea después de 5 intentos fallidos.</span></li>
      <li><span>Si un usuario no tiene email ni celular, en su primer ingreso elige dónde recibirlo y lo verifica en ese momento.</span></li>
      <li><span>«¿Olvidaste tu contraseña?» envía un código al medio registrado; al cambiarla se cierran las sesiones abiertas.</span></li>
    </ul>`;
  }

  /* ---------- Mi cuenta ---------- */
  function cuenta() {
    const u = datos.usuario;
    const admin = !!datos.rolInfo.configuracion;
    const datosCuenta = h.tarjeta({ titulo: 'Mi cuenta', ic: 'user', cuerpo: `<dl class="kv"><dt>Nombre</dt><dd>${esc(u.nombre || '')}</dd><dt>Usuario</dt><dd class="mono">${esc(u.usuario)}</dd><dt>Rol</dt><dd>${esc(datos.rolInfo.nombre || u.rol)} · ${esc(datos.rolInfo.descripcion || '')}</dd></dl>
      ${datos.modo === 'servidor' ? `<button class="btn btn-sm mt" data-action="password">${icon('lock', 'i-sm')} Cambiar contraseña</button>` : ''}` });
    let dos;
    if (datos.modo !== 'servidor') {
      dos = `<p class="small">En la demostración el código se muestra en la pantalla de ingreso. Con el servidor, cada ingreso se confirma con un código que llega a tu email o a tu celular.</p>`;
    } else {
      const canales = [u.email ? { id: 'email', ic: 'mail', destino: enmascarar('email', u.email), ok: u.emailVerificado } : null, u.celular ? { id: 'sms', ic: 'phone', destino: enmascarar('sms', u.celular), ok: u.celularVerificado } : null].filter(Boolean);
      const actual = u.canalPreferido || (canales[0] && canales[0].id);
      dos = `<p>${u.dosPasos ? ui.badge('Activa', 'cyan', true) : ui.badge('Desactivada', 'magenta', true)}</p>
        ${canales.length ? `<dl class="kv mt">${canales.map((c) => `<dt>${NOMBRE_CANAL[c.id]}</dt><dd><span class="mono">${esc(c.destino)}</span> ${c.ok ? ui.badge('Verificado', 'cyan') : ui.badge('Sin verificar', 'outline')}</dd>`).join('')}</dl>` : '<p class="small mt">Todavía no tenés email ni celular cargado.</p>'}
        ${canales.length > 1 ? `<div class="elegir-canal mt"><span class="label">Recibir el código por</span><div class="segs" role="radiogroup" aria-label="Recibir el código por">${canales.map((c) => `<label class="seg"><input type="radio" name="canal-preferido" value="${c.id}" data-change="canal-preferido"${c.id === actual ? ' checked' : ''}><span>${icon(c.ic, 'i-sm')} ${c.id === 'sms' ? 'SMS' : 'Email'}</span></label>`).join('')}</div></div>` : ''}
        <p class="muted small mt">${admin ? 'Para cambiar tu email o celular, editá tu usuario en «Usuarios y roles».' : 'Para cambiar tu email o celular, pedíselo a Dirección.'}</p>`;
    }
    return `<div class="grid grid-2">${datosCuenta}${h.tarjeta({ titulo: 'Verificación en 2 pasos', ic: 'shield', cuerpo: dos })}</div>`;
  }

  SALUD.vistas.configuracion = {
    titulo: 'Configuración',
    modulo: null,
    render(ctx) {
      const admin = !!datos.rolInfo.configuracion;
      const tabs = [
        { id: 'empresa', label: 'Empresa', href: '#configuracion-empresa' },
        datos.puede('finanzas') || admin ? { id: 'categorias', label: 'Categorías y presupuesto', href: '#configuracion-categorias' } : null,
        admin || datos.puede('personal') ? { id: 'parametros', label: 'Tasas y alertas', href: '#configuracion-parametros' } : null,
        admin ? { id: 'usuarios', label: 'Usuarios y roles', href: '#configuracion-usuarios' } : null,
        admin ? { id: 'seguridad', label: 'Seguridad', href: '#configuracion-seguridad' } : null,
        admin ? { id: 'actividad', label: 'Registro de actividad', href: '#configuracion-actividad' } : null,
        { id: 'ia', label: 'Asistente IA', href: '#configuracion-ia' },
        { id: 'respaldo', label: 'Datos y respaldo', href: '#configuracion-respaldo' },
        { id: 'cuenta', label: 'Mi cuenta', href: '#configuracion-cuenta' }
      ].filter(Boolean);
      const tab = tabs.some((t) => t.id === ctx.sub) ? ctx.sub : 'empresa';
      const cuerpo = { empresa: () => empresa(admin), categorias: () => categorias(admin), parametros: () => parametros(admin), usuarios, seguridad, actividad: () => actividad(ctx.state), ia: () => ia(admin), respaldo: () => respaldo(admin), cuenta }[tab]();
      return `${h.pagina({ titulo: 'Configuración', sub: admin ? 'Parámetros de la empresa, usuarios y datos.' : 'Tu usuario puede ver la configuración pero no modificarla.' })}${ui.tabs(tabs, tab)}${cuerpo}`;
    },
    acciones: {
      'editar-empresa': () => {
        const e = datos.config().empresa || {};
        ui.modal({
          title: 'Datos de la empresa', size: 'wide',
          body: ui.form([
            { name: 'nombre', label: 'Nombre de fantasía', required: true }, { name: 'razonSocial', label: 'Razón social' },
            { name: 'cuit', label: 'CUIT', attrs: 'data-validate="cuit"' }, { name: 'condicionIva', label: 'Condición frente al IVA', type: 'select', options: modelo.LISTAS.condicionesIva },
            { name: 'iibb', label: 'Ingresos Brutos' }, { name: 'rnemp', label: 'Registro en la SSS (RNEMP)' },
            { name: 'domicilio', label: 'Domicilio', span: 2 }, { name: 'email', label: 'Email', type: 'email' }, { name: 'telefono', label: 'Teléfono' },
            { type: 'section', label: 'Si alguien se accidenta o se descompensa en la empresa' },
            { name: 'art', label: 'ART (aseguradora de riesgos del trabajo)' }, { name: 'artPoliza', label: 'N.º de póliza / contrato' },
            { name: 'artTelefono', label: 'Teléfono de la ART para denuncias', type: 'tel' }, { name: 'emergencias', label: 'Servicio de emergencias (área protegida)' },
            { name: 'emergenciasTelefono', label: 'Teléfono de emergencias', type: 'tel', hint: 'Aparece en la ficha de emergencia de cada legajo.' }
          ], e),
          onSubmit(v) { datos.setConfig({ empresa: Object.assign({}, v, { cuit: String(v.cuit || '').replace(/\D/g, '') }) }); ui.toast('Datos guardados.'); document.getElementById('brand-nombre').textContent = v.nombre; }
        });
      },
      'nueva-cat': () => formCategoria(),
      'editar-cat': (el) => formCategoria(el.dataset.id),
      'borrar-cat': async (el) => {
        const id = el.dataset.id;
        const usada = ['gastos', 'ventas', 'movimientos', 'recurrentes'].some((c) => datos.all(c).some((x) => x.categoriaId === id));
        if (usada) return ui.toast('La categoría tiene registros asociados: no se puede eliminar (podés renombrarla).', 'warn');
        if (!(await ui.confirm({ title: 'Eliminar categoría', message: 'La categoría se eliminará.', confirmLabel: 'Eliminar', danger: true }))) return;
        datos.setConfig({ categorias: datos.config().categorias.filter((c) => c.id !== id) });
      },
      'nueva-unidad': () => ui.modal({ title: 'Nueva unidad de negocio', size: 'narrow', body: ui.form([{ name: 'nombre', label: 'Nombre', required: true }]), onSubmit: (v) => datos.setConfig({ unidades: datos.config().unidades.concat({ id: util.slug(v.nombre) || util.uid('u'), nombre: v.nombre }) }) }),
      'editar-unidad': (el) => { const u = datos.config().unidades.find((x) => x.id === el.dataset.id); ui.modal({ title: 'Renombrar unidad', size: 'narrow', body: ui.form([{ name: 'nombre', label: 'Nombre', required: true }], u), onSubmit: (v) => datos.setConfig({ unidades: datos.config().unidades.map((x) => (x.id === u.id ? Object.assign({}, x, { nombre: v.nombre }) : x)) }) }); },
      'editar-param': (el) => {
        const g = el.dataset.grupo;
        ui.modal({
          title: 'Editar parámetros', size: 'wide',
          body: ui.form(PARAMS[g].map(([k, label]) => ({ name: k, label, type: 'number', step: 'any', min: 0 })), datos.config()[g]),
          onSubmit(v) { const out = {}; Object.keys(v).forEach((k) => (out[k] = Number(v[k]) || 0)); datos.setConfig({ [g]: out }); ui.toast('Parámetros guardados.'); }
        });
      },
      'nuevo-usuario': () => formUsuario(null),
      'editar-usuario': (el) => formUsuario(el.dataset.id),
      'borrar-usuario': async (el) => {
        if (!(await ui.confirm({ title: 'Eliminar usuario', message: 'El usuario no podrá volver a ingresar. Podés desactivarlo en lugar de eliminarlo.', confirmLabel: 'Eliminar', danger: true }))) return;
        datos.api(`/api/usuarios/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' }).then(() => { cache.usuarios = null; SALUD.app.render(); }).catch((e) => ui.toast(e.message, 'warn'));
      },
      'refrescar-act': () => { cache.actividad = null; SALUD.app.render(); },
      'prueba-envio': (el) => {
        const canal = el.dataset.canal;
        el.disabled = true;
        datos.api('/api/seguridad/prueba', { json: { canal } })
          .then((r) => ui.toast(r.modo === 'consola' ? `${NOMBRE_CANAL[canal]} sin configurar: el mensaje de prueba quedó en la consola del servidor.` : `Prueba enviada a ${r.destino}. Revisá ${canal === 'sms' ? 'tu celular' : 'tu correo'}.`))
          .catch((e) => ui.toast(e.message, 'warn'))
          .finally(() => { el.disabled = false; });
      },
      descargar: () => {
        if (datos.modo === 'servidor') root.location.href = '/api/respaldo';
        else util.download(`gestion-salud-demo-${h.hoy()}.json`, datos.exportar(), 'application/json');
      },
      restaurar: async () => {
        const f = await h.elegirArchivo('application/json,.json');
        if (!f) return;
        try {
          const data = JSON.parse(await f.text());
          if (data.version !== modelo.SCHEMA || !Array.isArray(data.movimientos)) throw new Error('El archivo no es un respaldo válido de Sistema de Gestión en Salud.');
          if (!(await ui.confirm({ title: 'Restaurar respaldo', message: `Se reemplazarán TODOS los datos actuales por los del respaldo del ${util.fmtDateTime(data.meta && data.meta.actualizado)}.`, confirmLabel: 'Restaurar', danger: true }))) return;
          datos.reemplazar(data);
          ui.toast('Respaldo restaurado.');
        } catch (e) { ui.toast(e.message, 'warn'); }
      },
      vaciar: async () => {
        if (!(await ui.confirm({ title: 'Vaciar la base', message: 'Se borrarán todos los movimientos, comprobantes, personal, afiliados, CRM y tareas. Se conserva la configuración. Esta acción no se puede deshacer (salvo con un respaldo).', confirmLabel: 'Vaciar', danger: true }))) return;
        const nueva = modelo.baseVacia();
        nueva.config = JSON.parse(JSON.stringify(datos.config()));
        nueva.meta.demo = false;
        datos.reemplazar(nueva);
        ui.toast('Base vacía: ya podés cargar tus datos reales.');
        root.location.hash = '#inicio';
      },
      'cargar-demo': async () => {
        if (!(await ui.confirm({ title: 'Cargar datos de demostración', message: 'Se reemplazarán los datos actuales por 12 meses de una empresa de salud ficticia.', confirmLabel: 'Cargar demostración', danger: true }))) return;
        datos.reemplazar(SALUD.demo.generar());
        ui.toast('Datos de demostración cargados.');
      },
      password: () => ui.modal({
        title: 'Cambiar contraseña', size: 'narrow',
        body: ui.form([{ name: 'actual', label: 'Contraseña actual', type: 'password', required: true, attrs: 'autocomplete="current-password"' }, { name: 'nueva', label: 'Nueva contraseña', type: 'password', required: true, attrs: 'autocomplete="new-password" minlength="10"', hint: 'Al menos 10 caracteres.' }, { name: 'repetir', label: 'Repetir', type: 'password', required: true, attrs: 'autocomplete="new-password"' }]),
        onSubmit(v) {
          if (v.nueva !== v.repetir) { ui.toast('Las contraseñas no coinciden.', 'warn'); return false; }
          datos.cambiarPassword(v.actual, v.nueva).then(() => ui.toast('Contraseña actualizada.')).catch((e) => ui.toast(e.message, 'warn'));
          return undefined;
        }
      })
    },
    cambios: {
      naturaleza: (el) => { datos.setConfig({ categorias: datos.config().categorias.map((c) => (c.id === el.dataset.id ? Object.assign({}, c, { naturaleza: el.value }) : c)) }); ui.toast('Naturaleza actualizada: los reportes se recalcularon.'); },
      'canal-preferido': (el) => {
        datos.api('/api/mi-cuenta/canal', { json: { canal: el.value } })
          .then((r) => { Object.assign(datos.usuario, r.usuario); cache.usuarios = null; cache.seguridad = null; ui.toast(`Listo: el código te va a llegar por ${el.value === 'sms' ? 'SMS' : 'email'}.`); })
          .catch((e) => { ui.toast(e.message, 'warn'); SALUD.app.render(); });
      },
      presupuesto: (el) => datos.setConfig({ categorias: datos.config().categorias.map((c) => (c.id === el.dataset.id ? Object.assign({}, c, { presupuesto: Number(el.value) || 0 }) : c)) })
    },
    entradas: { act: (el, e, ctx) => { ctx.state.qAct = el.value; cache.actividad = null; ctx.render(); } }
  };

  function formCategoria(id) {
    const c = id ? datos.config().categorias.find((x) => x.id === id) : null;
    ui.modal({
      title: c ? 'Editar categoría' : 'Nueva categoría',
      body: ui.form([
        { name: 'nombre', label: 'Nombre', required: true, span: 2 },
        { name: 'tipo', label: 'Tipo', type: 'select', options: [{ value: 'egreso', label: 'Gasto' }, { value: 'ingreso', label: 'Ingreso' }] },
        { name: 'naturaleza', label: 'Naturaleza (gastos)', type: 'select', options: [{ value: 'fijo', label: 'Fijo' }, { value: 'variable', label: 'Variable' }] },
        { name: 'presupuesto', label: 'Presupuesto mensual ($)', type: 'number', min: 0, step: 1000 },
        { name: 'prestacional', label: 'Es costo prestacional (cuenta para la siniestralidad)', type: 'switch' },
        { name: 'cuota', label: 'Es ingreso por cuotas', type: 'switch' }
      ], Object.assign({ tipo: 'egreso', naturaleza: 'variable' }, c || {})),
      onSubmit(v) {
        const rec = { nombre: v.nombre, tipo: v.tipo, naturaleza: v.tipo === 'egreso' ? v.naturaleza : undefined, presupuesto: Number(v.presupuesto) || 0, prestacional: !!v.prestacional, cuota: !!v.cuota };
        const cats = datos.config().categorias;
        if (c) datos.setConfig({ categorias: cats.map((x) => (x.id === c.id ? Object.assign({}, x, rec) : x)) });
        else datos.setConfig({ categorias: cats.concat(Object.assign({ id: util.slug(v.nombre) || util.uid('cat') }, rec)) });
        ui.toast('Categoría guardada.');
      }
    });
  }

  void calc;
})(window);
