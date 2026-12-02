/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Autorizaciones (Prestacional)
   ---------------------------------------------------------------------------
   Los pedidos que llegan desde la App, el mostrador, los prestadores y el
   asistente telefónico. Auditoría los pasa a revisión, los aprueba (con
   vigencia), los observa (qué falta) o los rechaza (con motivo). El afiliado
   ve el estado en la App y el asistente telefónico lo informa.
   Los de afiliados con un caso en Legales quedan marcados.
   ========================================================================== */
(function (root) {
  'use strict';

  const { ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const A = SALUD.atencion;
  const esc = h.esc;
  const escribe = () => datos.escribe('autorizaciones');
  const prestador = (id) => { const p = id && datos.get('prestadores', id); return p ? p.nombreFantasia || p.razonSocial : ''; };
  const badge = (x) => { const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente; return ui.badge(e.nombre, e.tono); };

  function resolver(x, estado) {
    const titulos = { en_auditoria: 'Pasar a auditoría médica', aprobada: 'Aprobar la autorización', observada: 'Observar: pedir lo que falta', rechazada: 'Rechazar la autorización' };
    const campos = estado === 'aprobada' ? [{ name: 'vence', label: 'Vigente hasta', type: 'date', required: true }] : estado === 'en_auditoria' ? [] : [{ name: 'observacion', label: estado === 'observada' ? 'Qué falta (lo ve el afiliado)' : 'Motivo (lo ve el afiliado)', type: 'textarea', required: true }];
    const aplicar = (v = {}) => {
      const ahora = new Date().toISOString();
      datos.update('autorizaciones', x.id, { estado, vence: estado === 'aprobada' ? v.vence : x.vence || null, observacion: v.observacion != null ? v.observacion : estado === 'aprobada' ? '' : x.observacion, resueltaEn: ['aprobada', 'rechazada'].includes(estado) ? ahora : x.resueltaEn, historial: (x.historial || []).concat([{ estado, en: ahora, por: datos.usuario.nombre || datos.usuario.usuario }]) });
      ui.toast(`${x.numero}: ${A.ESTADOS_AUT[estado].nombre.toLowerCase()}.`);
    };
    if (!campos.length) return aplicar();
    return ui.modal({ title: titulos[estado], sub: `${esc(x.numero)} · ${esc(x.practica)} · ${esc(x.beneficiario)}`, size: 'narrow', body: ui.form(campos, { vence: SALUD.calculos.fechas.sumarDias(h.hoy(), 60) }), onSubmit: (v) => aplicar(v) });
  }

  SALUD.vistas.autorizaciones = {
    titulo: 'Autorizaciones',
    modulo: 'prestacional',
    render(ctx) {
      const st = ctx.state;
      const filtro = st.filtro || 'abiertas';
      const todas = datos.all('autorizaciones');
      const l = todas.filter((x) => (filtro === 'todas' || (filtro === 'abiertas' ? ['pendiente', 'en_auditoria', 'observada'].includes(x.estado) : x.estado === filtro)) && h.coincide(st.q || '', x.numero, x.practica, x.beneficiario, prestador(x.prestadorId)))
        .sort((a, b) => (b.urgente ? 1 : 0) - (a.urgente ? 1 : 0) || String(a.solicitadaEn).localeCompare(String(b.solicitadaEn)));
      const n = (e) => todas.filter((x) => x.estado === e).length;
      return `${h.pagina({ titulo: 'Autorizaciones', sub: 'Pedidos de la App, el mostrador, los prestadores y el asistente telefónico. El afiliado sigue el estado en la App y por teléfono.' })}
        ${h.avisoDemo()}
        <div class="grid grid-kpi">
          ${ui.kpi({ label: 'Recibidas', value: h.num(n('pendiente')), hint: 'Sin revisar', ic: 'inbox', tone: n('pendiente') ? 'magenta' : '' })}
          ${ui.kpi({ label: 'En auditoría', value: h.num(n('en_auditoria')), hint: 'Revisión médica', ic: 'stethoscope' })}
          ${ui.kpi({ label: 'Observadas', value: h.num(n('observada')), hint: 'Esperando documentación', ic: 'alert' })}
          ${ui.kpi({ label: 'Urgentes abiertas', value: h.num(todas.filter((x) => x.urgente && ['pendiente', 'en_auditoria', 'observada'].includes(x.estado)).length), hint: 'Se resuelven en el día', ic: 'siren' })}
        </div>
        <div class="toolbar">${h.buscador(st.q || '', 'Buscar N.º, práctica, afiliado o prestador…')}
          <select class="select sm" data-change="filtro" aria-label="Estado">${[['abiertas', 'Abiertas'], ['pendiente', 'Recibidas'], ['en_auditoria', 'En auditoría'], ['observada', 'Observadas'], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas'], ['todas', 'Todas']].map(([k, t]) => `<option value="${k}"${filtro === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        ${ui.table({
          cols: [
            { label: 'Pedido', primary: true, cell: (x) => `<strong>${esc(x.practica)}</strong>${x.urgente ? ` ${ui.badge('Urgente', 'magenta')}` : ''}${x.area === 'Legales' ? ` ${ui.badge('Caso en Legales', 'magenta')}` : ''}<span class="sub-line">${esc(x.numero)} · ${esc(A.ORIGENES_AUT[x.origen] || x.origen)} · ${h.fecha(String(x.solicitadaEn).slice(0, 10))} (hace ${A.diasDesde(x.solicitadaEn, h.hoy())} días)</span>` },
            { label: 'Para', cell: (x) => esc(x.beneficiario) },
            { label: 'Prestador', cell: (x) => esc(prestador(x.prestadorId) || '—') },
            { label: 'Estado', cell: (x) => `${badge(x)}${x.observacion ? `<span class="sub-line">${esc(x.observacion)}</span>` : ''}${x.estado === 'aprobada' && x.vence ? `<span class="sub-line">Vigente hasta ${h.fecha(x.vence)}</span>` : ''}` },
            { label: '', cls: 'num', cell: (x) => (escribe() && ['pendiente', 'en_auditoria', 'observada'].includes(x.estado) ? `<div class="row nowrap">${x.estado === 'pendiente' ? `<button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="en_auditoria">Auditoría</button>` : ''}<button class="btn btn-xs btn-primary" data-action="estado" data-id="${esc(x.id)}" data-e="aprobada">Aprobar</button><button class="btn btn-xs" data-action="estado" data-id="${esc(x.id)}" data-e="observada">Observar</button><button class="btn btn-xs btn-ghost" data-action="estado" data-id="${esc(x.id)}" data-e="rechazada">Rechazar</button></div>` : '') }
          ],
          rows: l.slice(0, 300),
          empty: 'No hay autorizaciones con ese filtro.',
          emptyIcon: 'file-check'
        })}`;
    },
    acciones: { estado: (el) => { const x = datos.get('autorizaciones', el.dataset.id); if (x) resolver(x, el.dataset.e); } },
    cambios: { filtro: (el, e, ctx) => { ctx.state.filtro = el.value; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
