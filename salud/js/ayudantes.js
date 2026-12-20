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
    /** Día local (AAAA-MM-DD) de un instante guardado en UTC; una fecha simple queda igual. */
    dia: (x) => calc.fechas.dia(x),
    /** Hora local (HH:MM) de un instante guardado. */
    hora: (x) => calc.fechas.hora(x),
    /** «19/12/2026 22:55» en la hora local de quien mira; «—» si no hay fecha. */
    fechaHora: (x) => calc.fechas.fechaHora(x) || '—',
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
    /** Aviso de pantalla sin acceso. Una vista puede dar su propio texto (p. ej. Afiliados: solo Dirección y Contabilidad). */
    bloqueo(modulo, texto) {
      return `<div class="pcard"><div class="lock-note">${icon('lock')}<span>${texto ? esc(texto) : `Tu usuario no tiene acceso a ${esc((modelo.MODULOS[modulo] || {}).nombre || 'este módulo')}. Pedíselo a Dirección.`}</span></div></div>`;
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
      const docs = datos.documentosDe(entidad, id).filter((d) => d.categoria !== 'Foto del legajo');
      const puede = !datos.soloLectura && modelo.puedeAdjuntar(datos.rol, entidad);
      const cats = categorias || modelo.LISTAS.categoriasDoc[entidad] || ['Otro'];
      const lista = docs.length
        ? `<div class="docs">${docs.map((d) => `
            <div class="doc-row">
              <span class="doc-ico">${icon(/pdf/.test(d.tipo) ? 'contract' : /image/.test(d.tipo) ? 'eye' : 'paperclip', 'i-sm')}</span>
              <div class="grow"><div class="n">${esc(d.nombre)}</div><div class="m">${esc(d.categoria || '')} · ${util.fmtBytes(d.tamano)} · ${util.fmtDateTime(d.subidoEn)}${d.subidoPor ? ` · ${esc(d.subidoPor)}` : ''}</div></div>
              <span class="tiny-btns">
                <button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="ver" data-doc-id="${d.id}" title="Ver" aria-label="Ver">${icon('eye', 'i-sm')}</button>
                <button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="bajar" data-doc-id="${d.id}" title="Descargar" aria-label="Descargar">${icon('download', 'i-sm')}</button>
                ${puede && modelo.puedeAdjuntar(datos.rol, entidad, d.categoria || '') ? `<button type="button" class="btn btn-icon btn-sm btn-ghost" data-doc="borrar" data-doc-id="${d.id}" data-entidad="${entidad}" data-entidad-id="${id}" title="Eliminar" aria-label="Eliminar">${icon('trash', 'i-sm')}</button>` : ''}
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
    /* ---------- Imágenes: foto del legajo, certificados y visor ---------- */
    /** Achica una foto antes de subirla (y opcionalmente la recorta en cuadrado). */
    redimensionarImagen(file, { max = 2000, cuadrado = false, calidad = 0.86 } = {}) {
      if (!/^image\/(jpeg|png|webp)/.test(file.type)) return Promise.resolve(file);
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
          if (cuadrado) { const lado = Math.min(sw, sh); sx = (sw - lado) / 2; sy = (sh - lado) / 2; sw = sh = lado; }
          const escala = Math.min(1, max / Math.max(sw, sh));
          if (escala === 1 && !cuadrado && file.size < 2.5 * 1024 * 1024) return resolve(file);
          const c = document.createElement('canvas');
          c.width = Math.round(sw * escala); c.height = Math.round(sh * escala);
          c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
          c.toBlob((b) => resolve(b ? new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', calidad);
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
        img.src = url;
      });
    },
    /** Completa las <img data-archivo="id"> con la dirección del archivo (sirve en la demo y en el servidor). */
    pintarImagenes(raiz = document) {
      raiz.querySelectorAll('img[data-archivo]').forEach(async (img) => {
        const d = datos.get('documentos', img.dataset.archivo);
        const url = d ? await datos.urlArchivo(d) : null;
        if (url) img.src = url; else img.closest('[data-sin-imagen]') && img.closest('[data-sin-imagen]').classList.add('sin-imagen');
      });
    },
    /** Visor de una imagen o PDF dentro del sistema. */
    async verDocumento(doc, { titulo, detalle = '' } = {}) {
      if (!doc) return;
      const esImagen = /^image\//.test(doc.tipo || '') || doc.demo;
      if (!esImagen) return datos.abrirArchivo(doc);
      const url = await datos.urlArchivo(doc);
      if (!url) throw new Error('El archivo no está disponible.');
      ui.modal({
        title: titulo || doc.nombre,
        size: 'wide',
        noFooter: true,
        body: `<div class="visor${detalle ? ' con-detalle' : ''}"><figure class="visor-img"><img src="${url}" alt="${esc(titulo || doc.nombre)}"></figure>${detalle ? `<aside class="visor-detalle">${detalle}</aside>` : ''}</div>
          <div class="row mt">${doc.demo ? '<span class="muted small">Imagen de ejemplo de la demostración.</span>' : `<button type="button" class="btn btn-sm" data-doc="bajar" data-doc-id="${doc.id}">${icon('download', 'i-sm')} Descargar</button>`}</div>`
      });
    },
    docDemoUrl: (doc) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(docDemoSvg(doc))}`,
    verDocDemo: (doc) => h.verDocumento(doc),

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
      if (datos.simulador) return `<div class="note mb">${icon('info', 'i-sm')}<div><strong>Simulador.</strong> Es el sistema real con datos de ejemplo de una empresa de salud ficticia (12 meses). Probá todo: cargá facturas, registrá pagos y cobros, abrí legajos, mové oportunidades del CRM, preguntale al asistente y escribí por el <strong>chat interno</strong> (la burbuja de abajo a la derecha, que podés arrastrar). También están la <strong>App del afiliado</strong> con telemedicina, las credenciales digitales, el <strong>asistente telefónico con IA</strong>, Legales, la firma del Director médico y <strong>Ventas</strong>: las Fichas de alta con auditoría por fases, firmas encadenadas y lista negra. Con <strong>«Ver como»</strong>, arriba a la derecha, ves lo que muestra el sistema a cada área (Broker, Auditoría de Fichas, Legales, Telemedicina, Dirección médica…). Los cambios quedan solo en tu navegador.</div></div>`;
      return datos.db.meta && datos.db.meta.demo
        ? `<div class="note mb">${icon('info', 'i-sm')}<div>Estás viendo <strong>datos de demostración</strong> de una empresa de salud ficticia (12 meses de operación). Cuando quieras empezar con tus datos reales, vaciá la base desde <a href="#configuracion" class="link">Configuración</a>.</div></div>`
        : '';
    }
  };

  /* ---------- Documentos de ejemplo (demostración): certificados y currículums ---------- */
  function lineas(texto, ancho) {
    const out = [];
    let l = '';
    String(texto).split(/\s+/).forEach((w) => { if ((l + ' ' + w).trim().length > ancho) { out.push(l); l = w; } else l = (l + ' ' + w).trim(); });
    if (l) out.push(l);
    return out;
  }
  const fechaLarga = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
  function docDemoSvg(doc) {
    const d = doc.demo || {};
    const e = esc;
    if (d.tipo === 'cv') {
      const exp = (d.experiencia || []).map((x, i) => `<text x="70" y="${430 + i * 54}" font-size="20" font-weight="700" fill="#1d2b2f">${e(x.puesto)}</text><text x="70" y="${452 + i * 54}" font-size="16" fill="#55656a">${e(x.lugar)} · ${e(x.periodo)}</text>`).join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960" font-family="Helvetica, Arial, sans-serif"><rect width="720" height="960" fill="#e9ecef"/><rect x="30" y="24" width="660" height="912" rx="6" fill="#fff"/>
        <rect x="30" y="24" width="660" height="180" rx="6" fill="#1f6f78"/><text x="70" y="104" font-size="38" font-weight="700" fill="#fff">${e(d.nombre)}</text><text x="70" y="142" font-size="20" fill="#d6f2ef">${e(d.puesto)}</text><text x="70" y="176" font-size="16" fill="#d6f2ef">${e(d.email)} · ${e(d.telefono)}</text>
        <text x="70" y="262" font-size="15" font-weight="700" fill="#1f6f78" letter-spacing="2">PERFIL</text>${lineas(d.perfil || '', 62).map((l, i) => `<text x="70" y="${292 + i * 24}" font-size="17" fill="#33464b">${e(l)}</text>`).join('')}
        <text x="70" y="400" font-size="15" font-weight="700" fill="#1f6f78" letter-spacing="2">EXPERIENCIA</text>${exp}
        <text x="70" y="${470 + (d.experiencia || []).length * 54}" font-size="15" font-weight="700" fill="#1f6f78" letter-spacing="2">FORMACIÓN</text><text x="70" y="${500 + (d.experiencia || []).length * 54}" font-size="18" fill="#33464b">${e(d.estudios || '')}</text>
        <text x="360" y="900" font-size="13" fill="#9aa7ab" text-anchor="middle">Currículum de ejemplo · datos ficticios</text></svg>`;
    }
    if (d.tipo === 'papel') return papelDemoSvg(d);
    const cuerpo = d.texto || (d.dias > 1
      ? `Certifico que ${d.paciente}, DNI ${d.dni || '—'}, fue asistido/a en el día de la fecha y presenta ${d.diagnostico || 'un cuadro que requiere reposo'}. Se indica reposo de ${d.dias} días a partir del ${fechaLarga(d.desde)}.`
      : `Se deja constancia de que ${d.paciente}, DNI ${d.dni || '—'}, concurrió a consulta médica el día ${fechaLarga(d.desde)}.`);
    const tinta = '#1d3f8f';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960"><defs><filter id="s" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-opacity="0.45"/></filter></defs>
      <rect width="720" height="960" fill="#3a3f45"/><rect width="720" height="960" fill="#2c3136" opacity="0.6"/>
      <g transform="rotate(-2.2 360 480)" filter="url(#s)"><rect x="70" y="70" width="580" height="800" fill="#fbfaf4"/>
        <g font-family="Georgia, 'Times New Roman', serif"><text x="110" y="140" font-size="26" font-weight="700" fill="#24506b">${e(d.institucion || 'Consultorio médico')}</text><text x="110" y="166" font-size="14" fill="#6a7b84">${e(d.especialidad || 'Clínica médica')} · Atención con turno</text><line x1="110" y1="184" x2="610" y2="184" stroke="#24506b" stroke-width="2"/>
        <text x="360" y="250" font-size="24" font-weight="700" fill="#2a2a2a" text-anchor="middle" letter-spacing="3">CERTIFICADO MÉDICO</text></g>
        <g font-family="'Segoe Script', 'Bradley Hand', 'Comic Sans MS', cursive" fill="${tinta}">${lineas(cuerpo, 40).map((l, i) => `<text x="110" y="${320 + i * 44}" font-size="23">${e(l)}</text>`).join('')}
        <text x="110" y="650" font-size="21">${e(d.lugar || 'Buenos Aires')}, ${e(fechaLarga(d.fecha || d.desde))}</text></g>
        <path d="M400 715c20-30 40 10 60-12s25-30 40-5 20 15 45-10 15 20 30 5" fill="none" stroke="${tinta}" stroke-width="2.6" stroke-linecap="round"/>
        <g transform="rotate(-8 500 760)"><ellipse cx="500" cy="770" rx="118" ry="44" fill="none" stroke="#4b3fa0" stroke-width="2.5" opacity="0.75"/><text x="500" y="764" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#4b3fa0" text-anchor="middle" opacity="0.8">${e(d.medico || '')}</text><text x="500" y="786" font-family="Arial, sans-serif" font-size="13" fill="#4b3fa0" text-anchor="middle" opacity="0.8">${e(d.especialidad || '')} · ${e(d.matricula || '')}</text></g>
        <text x="360" y="852" font-family="Arial, sans-serif" font-size="12" fill="#a0a8ad" text-anchor="middle">Certificado de ejemplo · datos ficticios</text></g></svg>`;
  }

  /**
   * Papeles del grupo familiar (circuito de credenciales): tarjeta de identidad genérica (frente o dorso)
   * o una partida/constancia. Siempre marcados como ejemplo con datos ficticios.
   */
  function papelDemoSvg(d) {
    const e = esc;
    const pie = '<text x="360" y="932" font-family="Arial, sans-serif" font-size="13" fill="#9aa7ab" text-anchor="middle">Documento de ejemplo · datos ficticios</text>';
    if (d.papel === 'dni') {
      const dni = String(d.dni || '').replace(/\D/g, '');
      const barras = Array.from({ length: 46 }, (_, i) => `<rect x="${150 + i * 9}" y="590" width="${(i * 7 + dni.length) % 3 === 0 ? 5 : 2}" height="70" fill="#253238"/>`).join('');
      const tarjeta = d.cara === 'dorso'
        ? `<rect x="110" y="300" width="500" height="320" rx="22" fill="#dfe9ec"/><text x="140" y="350" font-size="16" fill="#4c5d63">DOMICILIO</text><text x="140" y="378" font-size="20" fill="#1d2b2f">Calle de ejemplo 123 · Ciudad</text>
          <text x="140" y="420" font-size="16" fill="#4c5d63">FECHA DE EMISIÓN</text><text x="140" y="448" font-size="20" fill="#1d2b2f">${e(fechaLarga('2024-03-15'))}</text>
          <rect x="140" y="470" width="440" height="58" rx="6" fill="#fff"/><text x="152" y="494" font-family="'Courier New', monospace" font-size="17" fill="#1d2b2f">IDARG${e(dni)}&lt;&lt;&lt;&lt;EJEMPLO&lt;&lt;&lt;</text><text x="152" y="518" font-family="'Courier New', monospace" font-size="17" fill="#1d2b2f">${e(String(d.nombre || '').toUpperCase().replace(/\s+/g, '<').slice(0, 30))}</text>
          <g transform="translate(-10 -20)">${barras}</g>`
        : `<rect x="110" y="300" width="500" height="320" rx="22" fill="#e6f1ee"/><rect x="110" y="300" width="500" height="56" rx="22" fill="#2f7f7a"/><rect x="110" y="330" width="500" height="26" fill="#2f7f7a"/>
          <text x="360" y="336" font-size="19" font-weight="700" fill="#fff" text-anchor="middle" letter-spacing="2">DOCUMENTO DE IDENTIDAD · EJEMPLO</text>
          <rect x="140" y="380" width="130" height="165" rx="10" fill="#c9d6d9"/><circle cx="205" cy="440" r="34" fill="#9fb2b7"/><path d="M150 540c8-44 30-60 55-60s47 16 55 60z" fill="#9fb2b7"/>
          <text x="295" y="400" font-size="15" fill="#4c5d63">APELLIDO Y NOMBRE</text><text x="295" y="426" font-size="21" font-weight="700" fill="#1d2b2f">${e(d.nombre || '')}</text>
          <text x="295" y="462" font-size="15" fill="#4c5d63">DOCUMENTO</text><text x="295" y="488" font-size="24" font-weight="700" fill="#1d2b2f" font-family="'Courier New', monospace">${e(dni.replace(/\B(?=(\d{3})+(?!\d))/g, '.'))}</text>
          <text x="295" y="524" font-size="15" fill="#4c5d63">NACIMIENTO</text><text x="295" y="550" font-size="20" fill="#1d2b2f">${e(fechaLarga(d.nacimiento) || '—')}</text>
          <text x="140" y="596" font-size="14" fill="#6b7b80">Tarjeta genérica de demostración: no reproduce ningún documento oficial.</text>`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960" font-family="Helvetica, Arial, sans-serif"><rect width="720" height="960" fill="#2c3136"/>
        <text x="360" y="200" font-size="26" font-weight="700" fill="#e8eef0" text-anchor="middle">${d.cara === 'dorso' ? 'Dorso' : 'Frente'} del DNI</text><text x="360" y="236" font-size="17" fill="#aab7bb" text-anchor="middle">${e(d.vinculo || '')} de ${e(d.titular || '')}</text>
        <g transform="rotate(-1.5 360 460)">${tarjeta}</g>${pie}</svg>`;
    }
    const TIT = { partida_nacimiento: 'ACTA DE NACIMIENTO', partida_matrimonio: 'ACTA DE MATRIMONIO', convivencia: 'CERTIFICADO DE UNIÓN CONVIVENCIAL', a_cargo: 'CONSTANCIA DE FAMILIAR A CARGO' };
    const TXT = {
      partida_nacimiento: `Se deja constancia del nacimiento de ${d.nombre}${d.nacimiento ? ` el ${fechaLarga(d.nacimiento)}` : ''}, inscripto/a como hijo/a de ${d.titular}.`,
      partida_matrimonio: `Se deja constancia de que ${d.titular} y ${d.nombre} contrajeron matrimonio, según consta en el libro de actas de este registro.`,
      convivencia: `Se certifica la unión convivencial inscripta entre ${d.titular} y ${d.nombre}, con domicilio común declarado.`,
      a_cargo: `Se deja constancia de que ${d.nombre} se encuentra a cargo de ${d.titular} (tenencia, guarda o familiar a cargo), según la resolución adjunta.`
    };
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960"><rect width="720" height="960" fill="#3a3f45"/>
      <g transform="rotate(-1.6 360 480)"><rect x="80" y="70" width="560" height="800" fill="#fbfaf4" stroke="#d8d2bd" stroke-width="2"/>
        <g font-family="Georgia, 'Times New Roman', serif"><text x="360" y="150" font-size="17" fill="#6b6650" text-anchor="middle" letter-spacing="2">REGISTRO DE EJEMPLO</text>
        <text x="360" y="210" font-size="27" font-weight="700" fill="#2a2a2a" text-anchor="middle" letter-spacing="2">${e(TIT[d.papel] || 'CONSTANCIA')}</text>
        <line x1="140" y1="240" x2="580" y2="240" stroke="#c9c2a8" stroke-width="2"/>
        ${lineas(TXT[d.papel] || `Constancia de ${d.nombre}.`, 44).map((l, i) => `<text x="130" y="${310 + i * 40}" font-size="22" fill="#2a2a2a">${e(l)}</text>`).join('')}
        <text x="130" y="560" font-size="18" fill="#5b5b5b">DNI: ${e(d.dni || '—')}</text><text x="130" y="594" font-size="18" fill="#5b5b5b">Fecha: ${e(fechaLarga('2026-11-20'))}</text></g>
        <path d="M390 700c20-30 40 10 60-12s25-30 40-5 20 15 45-10" fill="none" stroke="#1d3f8f" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="210" cy="720" r="56" fill="none" stroke="#7a4fa0" stroke-width="2.5" opacity="0.7"/><text x="210" y="726" font-family="Arial, sans-serif" font-size="12" fill="#7a4fa0" text-anchor="middle" opacity="0.8">SELLO DE EJEMPLO</text></g>
      ${pie}</svg>`;
  }

  SALUD.h = h;
})(window);
