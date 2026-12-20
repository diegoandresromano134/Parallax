/* ==========================================================================
   Sistema de Gestión en Salud · Prestacional · piezas de pantalla compartidas
   ---------------------------------------------------------------------------
   SALUD.prestacionalUI, para las pantallas de los cinco sectores:
   · empresa(id) / empresas(ids): chip con el color de cada empresa
     (Care Salud, Celius y MyC).
   · solapasEmpresa(st, conteos): solapas Todas / Care Salud / Celius / MyC
     (en Prestadores y convenios, con «Comparador entre empresas (IA)» a la
     derecha de MyC).
   · tarjetaCobertura(st, opciones) + buscarCobertura(el, ctx): buscador puntual
     por DNI o CUIL/CUIT para confirmar la cobertura de un paciente antes de
     emitir la orden o autorizar el ingreso. Muestra solo a esa persona: el
     listado abierto del Padrón General es de Dirección y Credenciales.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, util } = SALUD;
  const { datos, h } = SALUD;
  const P = SALUD.prestacional;
  const esc = h.esc;

  /* ---------- Empresas ---------- */
  const empresa = (id) => {
    const e = P.EMPRESAS.find((x) => x.id === P.idEmpresa(id));
    return e ? `<span class="emp-chip is-${e.id}"><span class="emp-dot"></span>${esc(e.nombre)}</span>` : '';
  };
  const empresas = (ids) => `<span class="emp-chips">${(ids || []).map(empresa).join('')}</span>`;

  /**
   * Solapas por empresa (la elegida queda en st.emp: '' es «Todas»).
   * opciones.comparador: suma, a la derecha de MyC, la solapa «Comparador entre empresas (IA)» (Prestadores y
   * convenios). opciones.enComparador: esa solapa es la activa, y cada empresa vuelve al padrón de esa empresa.
   */
  function solapasEmpresa(st, conteos, accion = 'empresa', opciones = {}) {
    const items = [{ id: '', nombre: 'Todas' }].concat(P.EMPRESAS);
    const enComparador = !!opciones.enComparador;
    const actual = st.emp || '';
    const ia = opciones.comparador
      ? `<a class="tab emp-tab-ia${enComparador ? ' is-active' : ''}" role="tab" aria-selected="${enComparador}" href="#prestadores-comparador">${icon('sparkles', 'i-sm')}Comparador entre empresas (IA)</a>`
      : '';
    return `<div class="tabs emp-tabs" role="tablist" aria-label="Empresa"${opciones.comparador ? ' data-mantener="emp-solapas"' : ''}>${items.map((e) => {
      const n = conteos ? conteos[e.id || 'todas'] : null;
      const texto = `${e.id ? `<span class="emp-dot is-${e.id}"></span>` : ''}${esc(e.nombre)}${n != null ? ` <span class="n">${n}</span>` : ''}`;
      if (enComparador) return `<a class="tab" role="tab" aria-selected="false" href="#prestadores" data-emp-ir="${e.id}">${texto}</a>`;
      return `<button type="button" class="tab${actual === e.id ? ' is-active' : ''}" role="tab" aria-selected="${actual === e.id}" data-action="${accion}" data-emp="${e.id}">${texto}</button>`;
    }).join('')}${ia}</div>`;
  }

  /* ---------- Cobertura puntual por DNI o CUIL/CUIT ---------- */
  const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const dniTexto = (d) => dig(d).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const chipCob = (cob) => (cob && SALUD.credAltaUI ? SALUD.credAltaUI.chipCobertura(cob) : esc((cob && cob.texto) || ''));

  function resultado(c) {
    if (c.buscando) return '<div class="cob-res is-espera"><span class="spinner"></span><div><strong>Buscando…</strong></div></div>';
    if (c.error) return `<div class="cob-res is-rojo">${icon('alert')}<div><strong>No se pudo consultar</strong><span>${esc(c.error)}</span></div></div>`;
    const r = c.r;
    if (!r) return '<p class="muted small cob-vacio">Escribí el DNI o el CUIL/CUIT (con o sin puntos ni guiones) y tocá Buscar. Solo aparece esa persona: el padrón completo no se lista acá.</p>';
    if (!r.ok) return `<div class="cob-res is-gris">${icon('search')}<div><strong>${esc(r.texto || 'No se encontró ningún afiliado con ese DNI o CUIL/CUIT.')}</strong>${r.ayuda ? `<span>${esc(r.ayuda)}</span>` : ''}</div></div>`;
    const v = r.veredicto || {};
    return `<div class="cob-res is-${esc(v.tono || 'gris')}">
        <span class="cob-ico">${icon(v.tono === 'rojo' ? 'x' : v.tono === 'ambar' ? 'clock' : 'check')}</span>
        <div><strong>${esc(v.titulo || '')}</strong><span>${esc(v.texto || '')}</span></div>
      </div>
      <dl class="kv cob-datos">
        <dt>Paciente</dt><dd><strong>${esc(r.nombre)}</strong>${r.titular ? ' <span class="muted small">(titular)</span>' : ` <span class="muted small">(${esc(r.vinculo)} de ${esc(r.titularNombre)})</span>`}</dd>
        <dt>DNI</dt><dd class="mono">${esc(dniTexto(r.dni)) || '—'}</dd>
        ${r.cuit ? `<dt>CUIL/CUIT</dt><dd class="mono">${esc(util.fmtCuit(r.cuit))}</dd>` : ''}
        <dt>N.º de afiliado</dt><dd class="mono">${esc(r.numero || '—')}</dd>
        <dt>Empresa · plan</dt><dd>${empresa(r.unidadId) || esc(r.unidad || '')} ${esc(r.plan || '')}</dd>
        ${r.edad != null ? `<dt>Edad</dt><dd>${esc(r.edad)} años</dd>` : ''}
        <dt>Cobertura</dt><dd>${chipCob(r.cobertura)}</dd>
      </dl>`;
  }

  /**
   * Tarjeta con el buscador. opciones: { clave, titulo, ayuda, extra(r) → html con acciones para la persona encontrada }.
   * En la demostración muestra tres ejemplos para probar (uno activo, uno provisorio o por vencer y uno suspendido).
   */
  function tarjetaCobertura(st, { clave = 'cob', titulo = 'Cobertura del paciente', ayuda = '', extra = null } = {}) {
    const c = (st.cob || {})[clave] || {};
    const ejemplos = SALUD.internacionesServicio ? SALUD.internacionesServicio.ejemplos() : [];
    return h.tarjeta({
      titulo, ic: 'id-card', sub: ayuda,
      cuerpo: `<div class="cob-buscar">
          <input class="input mono" id="cob-doc-${esc(clave)}" type="search" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="DNI o CUIL/CUIT" value="${esc(c.doc || '')}" data-enter="cob-buscar" data-clave="${esc(clave)}" aria-label="DNI o CUIL/CUIT del paciente">
          <button type="button" class="btn btn-primary" data-action="cob-buscar" data-clave="${esc(clave)}">${icon('search', 'i-sm')} Buscar</button>
        </div>
        ${ejemplos.length ? `<div class="cob-ejemplos"><span class="muted small">Ejemplos para probar:</span>${ejemplos.map((x) => `<button type="button" class="chip-ej is-${esc(x.tono)}" data-action="cob-ejemplo" data-clave="${esc(clave)}" data-doc="${esc(x.valor)}">${esc(x.etiqueta)} · <span class="mono">${esc(x.valor)}</span></button>`).join('')}</div>` : ''}
        <div class="cob-resultado" aria-live="polite">${resultado(c)}${c.r && c.r.ok && extra ? extra(c.r) : ''}</div>`
    });
  }

  async function consultar(ctx, clave, doc) {
    const st = ctx.state;
    st.cob = st.cob || {};
    if (!dig(doc)) {
      // Sin números no se busca (por nombre tampoco): se borra el resultado anterior para no confundir a la persona
      st.cob[clave] = { doc, r: { ok: false, texto: doc ? 'Por nombre no se busca: escribí el DNI o el CUIL/CUIT del paciente.' : 'Escribí el DNI o el CUIL/CUIT del paciente.', ayuda: 'Con o sin puntos ni guiones.' } };
      ctx.render();
      return null;
    }
    st.cob[clave] = { doc, buscando: true };
    ctx.render();
    try {
      const r = await SALUD.internacionesServicio.cobertura(doc);
      st.cob[clave] = { doc, r };
    } catch (e) {
      st.cob[clave] = { doc, error: e.message };
    }
    ctx.render();
    return st.cob[clave].r || null;
  }
  /** Acción del botón «Buscar» (o Enter en el campo). */
  function buscarCobertura(el, ctx) {
    const clave = el.dataset.clave || 'cob';
    const inp = document.getElementById(`cob-doc-${clave}`);
    return consultar(ctx, clave, inp ? inp.value.trim() : '');
  }
  /** Un ejemplo para probar: completa el campo y busca. */
  function ejemploCobertura(el, ctx) {
    return consultar(ctx, el.dataset.clave || 'cob', el.dataset.doc || '');
  }

  SALUD.prestacionalUI = { empresa, empresas, solapasEmpresa, tarjetaCobertura, buscarCobertura, ejemploCobertura, resultadoCobertura: resultado, dniTexto };
})(window);
