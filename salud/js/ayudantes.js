/* ==========================================================================
   Sistema de Gestión en Salud · Ayudantes de interfaz para las vistas
   ========================================================================== */
(function (root) {
  'use strict';

  const { util, ui, icon } = root.SALUD;
  const SALUD = root.SALUD;
  const { datos, calculos: calc, modelo } = SALUD;
  const esc = util.esc;

  SALUD.vistas = SALUD.vistas || {};

  const fmtM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const fmtPct = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });

  const h = {
    esc,
    /* ---------- Formatos ---------- */
    $: (n) => util.money0(n),
    $$: (n) => util.money(n),
    /** Importe abreviado: $ 12,3 M · $ 850 mil */
    M(n) {
      const v = Number(n) || 0;
      const a = Math.abs(v);
      if (a >= 1e6) return `${v < 0 ? '−' : ''}$ ${fmtM.format(a / 1e6)} M`;
      if (a >= 1e4) return `${v < 0 ? '−' : ''}$ ${Math.round(a / 1e3).toLocaleString('es-AR')} mil`;
      return util.money0(v);
    },
    pct: (n) => (n == null || !Number.isFinite(n) ? '—' : `${fmtPct.format(n)} %`),
    num: (n) => util.num(n),
    fecha: (s) => util.fmtDate(s),
    mes: (p) => calc.fechas.etiqueta(p),
    /** «Nov 26»: corto para ejes y columnas. */
    mesCorto: (p) => { const [y, m] = p.split('-'); const n = calc.fechas.MESES[Number(m) - 1] || ''; return `${n.charAt(0).toUpperCase()}${n.slice(1, 3)} ${y.slice(2)}`; },
    hoy: () => calc.fechas.hoy(),
    periodoActual: () => calc.fechas.periodo(calc.fechas.hoy()),
    ultimoCerrado: () => calc.fechas.sumarMeses(calc.fechas.periodo(calc.fechas.hoy()), -1),
    plata: (n, cls = '') => `<span class="money ${cls}">${util.money(n)}</span>`,
    plata0: (n, cls = '') => `<span class="money ${cls}">${util.money0(n)}</span>`,
    signo: (n) => `<span class="money ${n < 0 ? 'neg' : n > 0 ? 'pos' : ''}">${util.money0(n)}</span>`,

    /** Variación porcentual con flecha. `costo`: subir es malo (rojo). */
    delta(actual, anterior, { costo = false, sufijo = 'vs. mes anterior' } = {}) {
      if (!anterior) return '';
      const v = ((actual - anterior) / Math.abs(anterior)) * 100;
      if (!Number.isFinite(v)) return '';
      const dir = Math.abs(v) < 0.5 ? 'flat' : v > 0 ? 'up' : 'down';
      const ic = dir === 'up' ? 'trend-up' : dir === 'down' ? 'trend-down' : 'minus';
      return `<span class="delta ${dir}${costo ? ' is-cost' : ''}">${icon(ic)}${v > 0 ? '+' : ''}${fmtPct.format(v)} %</span>${sufijo ? `<span class="muted tiny delta-suf">${esc(sufijo)}</span>` : ''}`;
    },

    /* ---------- Estados ---------- */
    estado(e, tipo = 'gasto') {
      const m = {
        saldado: [tipo === 'gasto' ? 'Pagado' : 'Cobrado', 'cyan'],
        parcial: [tipo === 'gasto' ? 'Pago parcial' : 'Cobro parcial', 'grad'],
        pendiente: ['Pendiente', 'outline'],
        vencido: [`Vencido${e.diasVencido ? ` · ${e.diasVencido} d` : ''}`, 'magenta'],
        anulado: ['Anulado', 'outline'],
        'nota-credito': ['Nota de crédito', 'outline']
      }[e.estado] || [e.estado, 'outline'];
      return ui.badge(m[0], m[1], e.estado === 'vencido');
    },
    naturalezaBadge: (n) => ui.badge(n === 'fijo' ? 'Fijo' : 'Variable', n === 'fijo' ? 'cyan' : 'outline'),

    /* ---------- Nombres ---------- */
    nombre: {
      proveedor: (id) => (datos.get('proveedores', id) || {}).nombre || '',
      cuenta: (id) => (datos.get('cuentas', id) || {}).nombre || '—',
      categoria: (id) => calc.categoriaNombre(datos.db, id),
      unidad: (id) => calc.unidadNombre(datos.db, id),
      persona: (id) => { const p = datos.get('personal', id); return p ? `${p.nombre} ${p.apellido}` : ''; },
      plan: (id) => (datos.get('planes', id) || {}).nombre || '—',
      afiliado: (id) => { const a = datos.get('afiliados', id); return a ? (a.empresa || `${a.apellido}, ${a.nombre}`) : ''; },
      profesional: (id) => (datos.get('profesionales', id) || {}).nombre || '',
      consultorio: (id) => (datos.get('consultorios', id) || {}).nombre || '—'
    },

    /* ---------- Opciones para formularios ---------- */
    op: {
      proveedores: () => datos.all('proveedores').filter((p) => p.activo !== false).slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map((p) => ({ value: p.id, label: p.nombre })),
      cuentas: () => datos.all('cuentas').filter((c) => c.activa !== false).map((c) => ({ value: c.id, label: c.nombre })),
      categorias(tipo) {
        const cats = (datos.config().categorias || []).filter((c) => !tipo || c.tipo === tipo);
        const grupo = (c) => (c.tipo === 'ingreso' ? 'Ingresos' : c.naturaleza === 'fijo' ? 'Gastos fijos' : 'Gastos variables');
        const grupos = {};
        cats.forEach((c) => (grupos[grupo(c)] = grupos[grupo(c)] || []).push({ value: c.id, label: c.nombre }));
        return Object.keys(grupos).map((g) => ({ label: g, options: grupos[g] }));
      },
      unidades: () => (datos.config().unidades || []).map((u) => ({ value: u.id, label: u.nombre })),
      personal: (pred = () => true) => datos.all('personal').filter(pred).slice().sort((a, b) => a.apellido.localeCompare(b.apellido, 'es')).map((p) => ({ value: p.id, label: `${p.apellido}, ${p.nombre}${p.puesto ? ` · ${p.puesto}` : ''}` })),
      vendedores: () => h.op.personal((p) => (!p.egreso || p.egreso > h.hoy()) && (p.area === 'planes' || /comercial|ventas|asesor/i.test(p.puesto || ''))),
      planes: () => datos.all('planes').filter((p) => p.activo !== false).map((p) => ({ value: p.id, label: `${p.codigo ? `${p.codigo} · ` : ''}${p.nombre}` })),
      consultorios: () => datos.all('consultorios').map((c) => ({ value: c.id, label: c.nombre })),
      lista: (arr) => arr.map((x) => (typeof x === 'object' ? { value: x.id, label: x.nombre } : x))
    },

    /* ---------- Permisos ---------- */
    puedeEditar: (col) => datos.escribe(col),
    bloqueo(modulo) {
      return `<div class="pcard"><div class="lock-note">${icon('lock')}<span>Tu usuario no tiene acceso a ${esc((modelo.MODULOS[modulo] || {}).nombre || 'este módulo')}. Pedíselo a Dirección.</span></div></div>`;
    },
    /** Botón que solo aparece si el usuario puede escribir en la colección. */
    btn(col, accion, texto, ic = 'plus', cls = 'btn-primary', extra = '') {
      if (!datos.escribe(col)) return '';
      return `<button class="btn btn-sm ${cls}" data-action="${accion}" ${extra}>${icon(ic, 'i-sm')} ${esc(texto)}</button>`;
    },
    iconBtn(col, accion, ic, label, extra = '', cls = '') {
      if (col && !datos.escribe(col)) return '';
      return ui.iconBtn(accion, ic, label, extra, cls);
    },

    /* ---------- Búsqueda ---------- */
    coincide(texto, ...campos) {
      if (!texto) return true;
      const t = util.normalize(texto);
      return campos.some((c) => util.normalize(c).includes(t));
    },
    buscador(valor, placeholder = 'Buscar…', id = 'buscar') {
      return `<label class="search">${icon('search', 'i-sm')}<input class="input" id="${id}" type="search" placeholder="${esc(placeholder)}" value="${esc(valor || '')}" data-input="buscar" autocomplete="off"></label>`;
    },

    /* ---------- Adjuntos ---------- */
    adjuntos({ entidad, id, categorias, titulo = 'Documentación adjunta', vacio = 'Sin archivos adjuntos.' }) {
      return `<div class="ficha-sec"><div class="ficha-head"><h3 class="ficha-title">${icon('paperclip', 'i-sm')} ${esc(titulo)}</h3></div><div id="docs-${entidad}-${id}">${h.listaAdjuntos({ entidad, id, categorias, vacio })}</div></div>`;
    },
    listaAdjuntos({ entidad, id, categorias, vacio = 'Sin archivos adjuntos.' }) {
      const docs = datos.documentosDe(entidad, id);
      const mod = modelo.ENTIDADES_DOC[entidad];
      const puede = !datos.soloLectura && (!mod || datos.puede(mod)) && (entidad !== 'empresa' || datos.rol === 'admin');
      const cats = categorias || modelo.LISTAS.categoriasDoc[entidad] || ['Otro'];
      const lista = docs.length
        ? `<div class="docs">${docs.map((d) => `
            <div class="doc-row">
              <span class="doc-ico">${icon(/pdf/.test(d.tipo) ? 'contract' : /image/.test(d.tipo) ? 'eye' : 'paperclip', 'i-sm')}</span>
              <div class="grow"><div class="n">${esc(d.nombre)}</div><div class="m">${esc(d.categoria || '')} · ${util.fmtBytes(d.tamano)} · ${util.fmtDateTime(d.subidoEn)}${d.subidoPor ? ` · ${esc(d.subidoPor)}` : ''}</div></div>
              <span class="tiny-btns">
                <button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="ver" data-doc-id="${d.id}" title="Ver" aria-label="Ver">${icon('eye', 'i-sm')}</button>
                <button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="bajar" data-doc-id="${d.id}" title="Descargar" aria-label="Descargar">${icon('download', 'i-sm')}</button>
                ${puede ? `<button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="borrar" data-doc-id="${d.id}" data-entidad="${entidad}" data-entidad-id="${id}" title="Eliminar" aria-label="Eliminar">${icon('trash', 'i-sm')}</button>` : ''}
              </span>
            </div>`).join('')}</div>`
        : `<p class="muted small">${esc(vacio)}</p>`;
      const subir = puede ? `
        <div class="upload-zone mt" data-drop="${entidad}" data-drop-id="${id}">
          <select class="select" data-subir-cat aria-label="Tipo de documento">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
          <label class="btn btn-sm upload-btn">${icon('upload', 'i-sm')} Adjuntar archivo<input type="file" hidden multiple data-subir="${entidad}" data-subir-id="${id}" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt"></label>
          <span class="muted tiny">PDF, imagen u Office · hasta 15 MB · también podés arrastrar el archivo acá</span>
        </div>` : '';
      return lista + subir;
    },
    refrescarAdjuntos(entidad, id) {
      const el = document.getElementById(`docs-${entidad}-${id}`);
      if (el) el.innerHTML = h.listaAdjuntos({ entidad, id });
    },

    /* ---------- Markdown seguro (respuestas del asistente) ---------- */
    md(src) {
      const lines = String(src || '').replace(/\r/g, '').split('\n');
      const inline = (s) => esc(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')
        .replace(/(^|\s)_\(([^)]+)\)_/g, '$1<em>($2)</em>');
      const esNum = (s) => /^[−+-]?\s*\$?\s?[\d.,]+\s?(%|M|mil|k|x|veces|días|d)?$/.test(s.trim());
      const celdas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const out = [];
      let i = 0;
      while (i < lines.length) {
        const l = lines[i];
        if (/^\s*```/.test(l)) {
          const buf = [];
          i++;
          while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
          i++;
          out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
        } else if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
          const head = celdas(l);
          i += 2;
          const rows = [];
          while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(celdas(lines[i++]));
          out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td${esNum(c.replace(/\*/g, '')) ? ' class="n"' : ''}>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        } else if (/^#{1,4}\s/.test(l)) {
          out.push(`<h3>${inline(l.replace(/^#+\s*/, ''))}</h3>`);
          i++;
        } else if (/^\s*[-*•]\s+/.test(l)) {
          const items = [];
          while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*•]\s+/, ''));
          out.push(`<ul>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`);
        } else if (/^\s*\d+[.)]\s+/.test(l)) {
          const items = [];
          while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''));
          out.push(`<ol>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</ol>`);
        } else if (/^\s*>\s?/.test(l)) {
          const buf = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
          out.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`);
        } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) {
          out.push('<hr>');
          i++;
        } else if (!l.trim()) {
          i++;
        } else {
          const buf = [];
          while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,4}\s|[-*•]\s+|\d+[.)]\s+|>|\|.*\|\s*$)/.test(lines[i])) buf.push(lines[i++]);
          if (!buf.length) buf.push(lines[i++]);
          out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
        }
      }
      return out.join('');
    },

    /* ---------- Exportación ---------- */
    csv(nombre, filas) {
      const r = util.download(nombre, util.toCsv(filas), 'text/csv;charset=utf-8');
      if (r === false) ui.toast('Este visor no permite descargar archivos. En tu servidor la exportación funciona normalmente.', 'warn');
      else if (r !== 'capacidad') ui.toast('Archivo descargado.');
    },
    csvNum: (n) => util.csvNum(n),

    /** Pide un archivo al usuario y devuelve el File (o null). */
    elegirArchivo(accept = '') {
      return new Promise((resolve) => {
        const inp = document.getElementById('file-picker');
        inp.value = '';
        inp.accept = accept;
        inp.multiple = false;
        inp.onchange = () => resolve(inp.files[0] || null);
        inp.click();
      });
    },

    /** Selector de período mensual reutilizable. */
    periodo: (p, accion = 'periodo') => ui.periodNav(p, accion),
    accionesPeriodo(state, clave = 'periodo') {
      return {
        [`${clave}-prev`]: (el, e, ctx) => { state[clave] = calc.fechas.sumarMeses(state[clave], -1); ctx.render(); },
        [`${clave}-next`]: (el, e, ctx) => { state[clave] = calc.fechas.sumarMeses(state[clave], 1); ctx.render(); }
      };
    },

    pagina({ titulo, sub = '', acciones = '' }) {
      return `<div class="page-head"><div><h1 class="page-title">${esc(titulo)}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div>${acciones ? `<div class="page-actions">${acciones}</div>` : ''}</div>`;
    },
    tarjeta({ titulo, sub = '', ic = 'chart', cuerpo, acciones = '', flush = false }) {
      return `<section class="pcard"><header class="pcard-head"><div><h2 class="pcard-title">${icon(ic, 'i-sm')} ${esc(titulo)}</h2>${sub ? `<p class="pcard-sub">${sub}</p>` : ''}</div>${acciones}</header><div class="pcard-body${flush ? ' flush' : ''}">${cuerpo}</div></section>`;
    },
    avisoDemo() {
      if (datos.simulador) return `<div class="note mb">${icon('info', 'i-sm')}<div><strong>Simulador.</strong> Es el sistema real con datos de ejemplo de una empresa de salud ficticia (12 meses). Probá todo: cargá facturas, registrá pagos y cobros, abrí legajos, mové oportunidades del CRM y preguntale al asistente. Con <strong>«Ver como»</strong>, arriba a la derecha, ves lo que muestra el sistema a cada área. Los cambios quedan solo en tu navegador.</div></div>`;
      return datos.db.meta && datos.db.meta.demo
        ? `<div class="note mb">${icon('info', 'i-sm')}<div>Estás viendo <strong>datos de demostración</strong> de una empresa de salud ficticia (12 meses de operación). Cuando quieras empezar con tus datos reales, vaciá la base desde <a href="#configuracion" class="link">Configuración</a>.</div></div>`
        : '';
    }
  };

  SALUD.h = h;
})(window);
