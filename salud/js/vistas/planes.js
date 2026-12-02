/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Planes de salud
   Catálogo de planes con precio por franja de edad, cobertura, copagos e
   IVA; actualización masiva de precios (aumentos autorizados).
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon, util } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h, calculos: calc } = SALUD;
  const esc = h.esc;
  SALUD.forms = SALUD.forms || {};

  const FRANJAS = [[0, 17], [18, 29], [30, 39], [40, 49], [50, 59], [60, 64], [65, '']];
  const fila = (f = {}) => `<tr><td><input class="input num" type="number" min="0" max="120" data-k="desde" value="${esc(f.desde != null ? f.desde : '')}" aria-label="Desde"></td><td><input class="input num" type="number" min="0" max="120" data-k="hasta" value="${esc(f.hasta != null ? f.hasta : '')}" placeholder="o más" aria-label="Hasta"></td><td><input class="input num" type="number" min="0" step="100" data-k="precio" value="${esc(f.precio != null ? f.precio : '')}" aria-label="Precio"></td><td><button type="button" class="btn btn-icon btn-sm btn-ghost" data-maction="quitar" aria-label="Quitar">${icon('x', 'i-sm')}</button></td></tr>`;

  SALUD.forms.plan = function (id) {
    const p = id ? datos.get('planes', id) : null;
    const v = Object.assign({ iva: 10.5, activo: true, segmento: 'Individual y familiar', precios: FRANJAS.map(([d, hh]) => ({ desde: d, hasta: hh, precio: '' })) }, p || {});
    ui.modal({
      title: p ? `Editar plan ${p.nombre}` : 'Nuevo plan',
      size: 'wide',
      body: ui.form([
        { name: 'codigo', label: 'Código', placeholder: 'I200' },
        { name: 'nombre', label: 'Nombre', required: true },
        { name: 'segmento', label: 'Segmento', type: 'select', options: ['Individual', 'Individual y familiar', 'Familiar', 'Empresas', 'Jóvenes', 'Mayores'] },
        { name: 'iva', label: 'IVA incluido en el precio (%)', type: 'select', options: [{ value: 0, label: 'Exento' }, { value: 10.5, label: '10,5 %' }, { value: 21, label: '21 %' }], hint: 'Verificá la alícuota con tu contador.' },
        { name: 'cobertura', label: 'Cobertura', type: 'textarea', span: 2 },
        { name: 'copagos', label: 'Copagos', span: 2 },
        { type: 'html', span: 2, html: `<div class="form-section">Precio mensual por persona según edad</div><div class="table-wrap"><table class="tbl" id="tabla-franjas"><thead><tr><th>Desde (años)</th><th>Hasta (años)</th><th>Precio ($)</th><th></th></tr></thead><tbody>${(v.precios || []).map(fila).join('')}</tbody></table></div><button type="button" class="btn btn-xs mt" data-maction="agregar">${icon('plus', 'i-sm')} Agregar franja</button><p class="muted small mt">Para planes corporativos con cuota pactada podés dejar las franjas vacías.</p>` },
        { name: 'activo', label: 'Plan a la venta', type: 'switch' }
      ], v),
      onAction: {
        agregar: () => document.querySelector('#tabla-franjas tbody').insertAdjacentHTML('beforeend', fila()),
        quitar: (b) => b.closest('tr').remove()
      },
      onSubmit(val, form) {
        const precios = Array.from(form.querySelectorAll('#tabla-franjas tbody tr')).map((tr) => {
          const o = {};
          tr.querySelectorAll('[data-k]').forEach((el) => (o[el.dataset.k] = el.value === '' ? '' : Number(el.value)));
          return o;
        }).filter((f) => f.precio !== '' && f.desde !== '').sort((a, b) => a.desde - b.desde);
        const rec = Object.assign({}, val, { iva: Number(val.iva), precios, activo: !!val.activo });
        if (p) datos.update('planes', p.id, rec); else datos.insert('planes', rec, 'pln');
        ui.toast('Plan guardado.');
      }
    });
  };

  function actualizarPrecios() {
    ui.modal({
      title: 'Actualizar precios de los planes', size: 'narrow',
      sub: 'Aplica un porcentaje a todas las franjas de los planes elegidos (por ejemplo, el aumento mensual autorizado).',
      body: ui.form([
        { name: 'pct', label: 'Aumento (%)', type: 'number', step: 0.01, required: true },
        { name: 'planes', label: 'Planes', type: 'checks', options: datos.all('planes').filter((p) => (p.precios || []).length).map((p) => p.nombre), value: datos.all('planes').filter((p) => (p.precios || []).length).map((p) => p.nombre) },
        { name: 'redondeo', label: 'Redondear a $ 100', type: 'switch', value: true }
      ]),
      submitLabel: 'Aplicar',
      onSubmit(v) {
        const k = 1 + (Number(v.pct) || 0) / 100;
        const sel = datos.all('planes').filter((p) => (v.planes || []).includes(p.nombre));
        datos.lote(() => sel.forEach((p) => datos.update('planes', p.id, { precios: (p.precios || []).map((f) => Object.assign({}, f, { precio: v.redondeo ? Math.round((f.precio * k) / 100) * 100 : util.round2(f.precio * k) })), ultimaActualizacion: { fecha: h.hoy(), pct: Number(v.pct) } })));
        ui.toast(`Precios actualizados en ${sel.length} planes.`);
      }
    });
  }

  SALUD.vistas.planes = {
    titulo: 'Planes de salud',
    modulo: 'comercial',
    render() {
      const db = datos.db;
      const planes = datos.all('planes');
      const puede = datos.escribe('planes');
      const conteo = (id) => datos.all('afiliados').filter((a) => a.planId === id && a.estado !== 'baja');
      const tarjetas = planes.length ? `<div class="grid grid-cards">${planes.map((p) => {
        const afs = conteo(p.id);
        return `<section class="pcard${p.activo === false ? ' is-muted' : ''}"><header class="pcard-head"><div><h2 class="pcard-title">${icon('shield', 'i-sm')} ${esc(p.nombre)} ${p.codigo ? `<span class="muted mono small">${esc(p.codigo)}</span>` : ''}</h2><p class="pcard-sub">${esc(p.segmento || '')} · IVA ${String(p.iva).replace('.', ',')} %${p.activo === false ? ' · no se vende' : ''}</p></div>${puede ? ui.iconBtn('editar', 'edit', 'Editar', `data-id="${p.id}"`) : ''}</header>
          <div class="pcard-body">
            <p class="small">${esc(p.cobertura || '')}</p>
            ${p.copagos ? `<p class="small muted mt">Copagos: ${esc(p.copagos)}</p>` : ''}
            ${(p.precios || []).length ? `<ul class="mini-list mt">${p.precios.map((f) => `<li><span>${f.desde}${f.hasta === '' || f.hasta == null ? ' años o más' : ` a ${f.hasta} años`}</span><span class="money">${h.$(f.precio)}</span></li>`).join('')}</ul>` : '<p class="muted small mt">Cuota pactada por convenio.</p>'}
            <p class="small mt"><strong>${afs.length}</strong> afiliados · <strong>${util.sum(afs, calc.capitasDe)}</strong> cápitas · <span class="money">${h.M(util.sum(afs.filter((a) => a.estado === 'activo'), (a) => calc.cuotaAfiliado(db, a).total))}</span> / mes${p.ultimaActualizacion ? `<span class="sub-line">Última actualización: ${h.fecha(p.ultimaActualizacion.fecha)} (+${String(p.ultimaActualizacion.pct).replace('.', ',')} %)</span>` : ''}</p>
          </div></section>`;
      }).join('')}</div>` : ui.empty('Todavía no hay planes. Creá tus planes con sus precios por franja de edad.', 'shield');
      return `
        ${h.pagina({ titulo: 'Planes de salud', sub: 'Lo que vendés: cobertura, copagos y precio por persona según la edad. La cuota de cada afiliado se calcula con estas franjas.', acciones: `${puede && planes.length ? `<button class="btn btn-sm" data-action="actualizar">${icon('percent', 'i-sm')} Actualizar precios</button>` : ''}${h.btn('planes', 'nuevo', 'Nuevo plan')}` })}
        ${tarjetas}`;
    },
    acciones: {
      nuevo: () => SALUD.forms.plan(),
      editar: (el) => SALUD.forms.plan(el.dataset.id),
      actualizar: () => actualizarPrecios()
    }
  };
})(window);
