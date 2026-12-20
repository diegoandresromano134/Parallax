/* ==========================================================================
   Sistema de Gestión en Salud · Datos, sesión y archivos (navegador)
   ---------------------------------------------------------------------------
   Detecta el modo de funcionamiento:
   · SERVIDOR (server/server.js): usuarios reales con roles, datos compartidos
     por todos los dispositivos, archivos en el servidor y asistente de IA.
   · DEMOSTRACIÓN (abriendo los archivos sin servidor): los datos quedan en
     este navegador, el ingreso es ilustrativo y el asistente no está
     disponible. Sirve para conocer el sistema.
   Las vistas solo usan SALUD.datos.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = (root.SALUD = root.SALUD || {});
  const { modelo } = SALUD;

  const KEY_DB = 'gestion-salud.db.v1';
  const KEY_SESION = 'gestion-salud.sesion.v1';
  const DEMO_USUARIOS = {
    admin: { usuario: 'direccion', nombre: 'Diego Andrés Romano', rol: 'admin' },
    contable: { usuario: 'contable', nombre: 'Contabilidad (demo)', rol: 'contable' },
    rrhh: { usuario: 'rrhh', nombre: 'RR. HH. (demo)', rol: 'rrhh' },
    comercial: { usuario: 'comercial', nombre: 'Comercial (demo)', rol: 'comercial' },
    prestaciones: { usuario: 'prestaciones', nombre: 'Prestadores y convenios (demo)', rol: 'prestaciones' },
    // Sectores de Prestacional: los mismos nombres que figuran en el historial de ejemplo
    autorizaciones: { usuario: 'autorizaciones', nombre: 'Lic. Romina Acosta', rol: 'autorizaciones' },
    internaciones: { usuario: 'internaciones', nombre: 'Lic. Carla Benítez', rol: 'internaciones' },
    liquidacion: { usuario: 'liquidacion', nombre: 'Cdor. Martín Sosa', rol: 'liquidacion' },
    medico: { usuario: 'medico', nombre: 'Dra. Directora médica (demo)', rol: 'medico' },
    legales: { usuario: 'legales', nombre: 'Dra. Legales (demo)', rol: 'legales' },
    telemedico: { usuario: 'telemedicina', nombre: 'Dr. Guardia virtual (demo)', rol: 'telemedico' },
    broker: { usuario: 'broker', nombre: 'Paula Quintana', rol: 'broker' },
    auditor: { usuario: 'auditoria', nombre: 'Lic. Carla Bustos', rol: 'auditor', turno: 'manana' },
    // Área operativa de Credenciales (la misma operadora que figura en el historial de ejemplo)
    credenciales: { usuario: 'credenciales', nombre: 'Sabrina Godoy', rol: 'credenciales' },
    // Auditora telefónica (rol propio, con su bandeja): la misma que figura en las auditorías de ejemplo
    telefonica: { usuario: 'telefonica', nombre: 'Marina Pereyra', rol: 'telefonica' },
    consulta: { usuario: 'consulta', nombre: 'Solo lectura (demo)', rol: 'consulta' }
  };

  /** Página publicada como simulador (claude.ai): demo directa, IA con la cuenta de quien la mira. */
  const SIMULADOR = !!(root.document && root.document.querySelector('meta[name="salud-modo"][content="simulador"]'));

  const ls = {
    get(k) { try { return JSON.parse(root.localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { root.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { root.localStorage.removeItem(k); } catch (e) { /* nada */ } }
  };

  async function api(ruta, opts = {}) {
    const init = Object.assign({ credentials: 'same-origin', cache: 'no-store', headers: {} }, opts);
    if (opts.json !== undefined) {
      init.method = init.method || 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.json);
    }
    const r = await fetch(ruta, init);
    let data = null;
    if ((r.headers.get('Content-Type') || '').includes('application/json')) data = await r.json();
    if (!r.ok) {
      const err = new Error((data && data.error) || `Error ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  /* ---------- Archivos en modo demostración (IndexedDB) ---------- */
  const urlsDemo = {};
  const idb = {
    abrir() {
      return new Promise((resolve, reject) => {
        if (!root.indexedDB) return reject(new Error('Este navegador no permite guardar archivos.'));
        const req = root.indexedDB.open('gestion-salud-archivos', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('archivos');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async op(modo, fn) {
      const h = await idb.abrir();
      return new Promise((resolve, reject) => {
        const tx = h.transaction('archivos', modo);
        const r = fn(tx.objectStore('archivos'));
        tx.oncomplete = () => resolve(r && r.result);
        tx.onerror = () => reject(tx.error);
      });
    },
    put: (id, blob) => idb.op('readwrite', (s) => s.put(blob, id)),
    get: (id) => idb.op('readonly', (s) => s.get(id)),
    del: (id) => idb.op('readwrite', (s) => s.delete(id))
  };

  /* ---------- Estado ---------- */
  let full = null;      // base completa (demo) o recortada por rol (servidor)
  let vista = null;     // lo que ve el rol actual
  const listeners = new Set();
  let cola = [];
  let enviando = false;
  let reintento = 0;
  let onError = () => {};

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  function emit(origen = 'local') {
    listeners.forEach((fn) => { try { fn(origen); } catch (e) { console.error(e); } });
  }

  function recalcularVista() {
    vista = datos.modo === 'demo' ? modelo.filtrar(full, datos.usuario.rol, datos.usuario) : full;
    // Padrón General (cobertura de cada persona) para Prestaciones y Telemedicina, que no ven Afiliados:
    // igual que el servidor, reciben solo las filas ya calculadas
    if (datos.modo === 'demo' && vista !== full && SALUD.credAlta) {
      const rol = modelo.ROLES[datos.usuario.rol] || {};
      const hoy = SALUD.calculos.fechas.hoy();
      const mods = rol.modulos || [];
      const areas = modelo.areasDe(datos.usuario.rol);
      let filas = null;
      // Los sectores de Prestacional no reciben el listado abierto: solo la cobertura de sus pedidos e internaciones
      if (mods.includes('prestacional') && Array.isArray(areas) && SALUD.internaciones) {
        filas = SALUD.internaciones.padronDelSector(full, SALUD.credAlta.padronGeneral(full, hoy), areas);
        if (mods.includes('telemedicina')) {
          const tele = SALUD.credAlta.padronParaRol(full, ['telemedicina'], hoy) || [];
          const ya = new Set(filas.map((f) => `${f.afiliadoId}|${f.miembroId}`));
          filas = filas.concat(tele.filter((f) => !ya.has(`${f.afiliadoId}|${f.miembroId}`)));
        }
      } else filas = SALUD.credAlta.padronParaRol(full, mods, hoy);
      if (filas) vista.padronCobertura = filas;
      // Liquidación de facturas sin Afiliados: el alta y la baja de quienes figuran en las facturas
      if (!Array.isArray(vista.afiliados) && mods.includes('prestacional') && modelo.veArea(datos.usuario.rol, 'liquidacion') && SALUD.prestacional) vista.historialCobertura = SALUD.prestacional.historialCoberturaPara(full);
      // Y los requisitos del alta para quien ve Credenciales sin las Fichas o sin las cobranzas
      const req = SALUD.credAlta.requisitosParaRol(full, { modulos: rol.modulos || [], ve: modelo.veCredenciales(datos.usuario.rol) }, SALUD.calculos.fechas.hoy());
      if (req) vista.requisitosAltas = req;
    }
  }

  function persistirDemo() {
    full.meta.actualizado = new Date().toISOString();
    if (!ls.set(KEY_DB, full)) onError('No se pudo guardar en el navegador (espacio lleno).');
  }

  async function vaciarCola() {
    if (enviando || !cola.length) return;
    enviando = true;
    const ops = cola.splice(0, cola.length);
    try {
      const r = await api('/api/ops', { json: { ops } });
      full.meta.rev = r.rev;
      reintento = 0;
    } catch (e) {
      if (e.status === 401) { root.location.href = 'index.html?expirada=1'; return; }
      if (e.status === 400 || e.status === 403) {
        onError(e.message);
        datos.recargar(); // vuelve al estado real del servidor
      } else {
        cola.unshift(...ops);
        reintento = Math.min(reintento + 1, 6);
        onError('Sin conexión con el servidor: los cambios se reintentarán automáticamente.');
        setTimeout(vaciarCola, 1500 * reintento);
      }
    } finally {
      enviando = false;
      if (cola.length && reintento === 0) vaciarCola();
    }
  }

  let lotePendiente = null; // operaciones acumuladas durante un lote

  function commit(op) {
    if (lotePendiente) { lotePendiente.push(op); return; }
    if (datos.modo === 'servidor') {
      cola.push(op);
      Promise.resolve().then(vaciarCola);
    } else {
      persistirDemo();
    }
    emit();
  }

  /* ---------- API pública ---------- */
  const datos = {
    modo: null,
    usuario: null,
    ia: { disponible: false, motivo: '' },
    claude: null, // { sample, limites } en el simulador
    simulador: SIMULADOR,
    DEMO_USUARIOS,

    get db() { return vista; },
    /** Base completa: en la demostración la usan los servicios que en el servidor corren del lado del servidor (p. ej. credenciales). */
    get completa() { return datos.modo === 'demo' ? full : vista; },
    /** En la demostración, después de operar sobre la base completa: recalcula lo que ve el rol y avisa a las vistas. */
    refrescar(opts) { if (datos.modo === 'demo') { recalcularVista(); persistirDemo(); } if (!(opts && opts.silencioso)) emit(); },
    get rol() { return datos.usuario ? datos.usuario.rol : null; },
    get rolInfo() { return modelo.rolDe(datos.rol) || {}; },
    puede(modulo) { return modelo.puede(datos.rol, modulo); },
    escribe(col) { return modelo.puedeEscribir(datos.rol, col); },
    /** Sectores de Prestacional: qué área ve y cuál opera el rol (red, autorizaciones, internaciones, liquidación, auditoría). */
    veArea(area) { return modelo.puede(datos.rol, 'prestacional') && modelo.veArea(datos.rol, area); },
    operaArea(area) { return modelo.operaArea(datos.rol, area); },
    get soloLectura() { return !datos.rolInfo.escritura; },
    get pendientes() { return cola.length + (enviando ? 1 : 0); },

    all(col) { return Array.isArray(vista[col]) ? vista[col] : []; },
    get(col, id) { return datos.all(col).find((x) => x.id === id) || null; },
    where(col, pred) { return datos.all(col).filter(pred); },
    config() { return vista.config; },

    insert(col, obj, prefijo) {
      const rec = Object.assign({ id: uid(prefijo || col.slice(0, 3)), creadoEn: new Date().toISOString(), creadoPor: datos.usuario.usuario }, obj);
      full[col].push(rec);
      if (vista !== full && vista[col] && vista[col] !== full[col]) vista[col].push(rec);
      commit({ op: 'insert', col, rec: clone(rec) });
      return rec;
    },
    update(col, id, patch) {
      const rec = full[col].find((x) => x.id === id);
      if (!rec) return null;
      // Medida cautelar: el afiliado no se suspende, no se da de baja ni cambia de plan (el servidor también lo rechaza)
      if (col === 'afiliados' && SALUD.juridico && !datos.puede('legal')) {
        const motivo = SALUD.juridico.cambioBloqueado(full, rec, patch);
        if (motivo) { if (SALUD.ui) SALUD.ui.toast(motivo, 'warn'); return null; }
      }
      const p = Object.assign({}, patch, { actualizadoEn: new Date().toISOString() });
      Object.assign(rec, p);
      commit({ op: 'update', col, id, patch: clone(p) });
      return rec;
    },
    remove(col, id) {
      const i = full[col].findIndex((x) => x.id === id);
      if (i < 0) return false;
      full[col].splice(i, 1);
      if (vista !== full && vista[col]) { const j = vista[col].findIndex((x) => x.id === id); if (j >= 0) vista[col].splice(j, 1); }
      commit({ op: 'remove', col, id });
      return true;
    },
    /** Varias operaciones como un solo envío (p. ej. generar las cuotas del mes). */
    lote(fn) {
      lotePendiente = [];
      try { fn(); } finally {
        const ops = lotePendiente;
        lotePendiente = null;
        if (datos.modo === 'servidor') { if (ops.length) { cola.push(...ops); Promise.resolve().then(vaciarCola); } } else persistirDemo();
        emit();
      }
    },
    setConfig(patch) {
      const cfg = full.config;
      Object.keys(patch).forEach((k) => {
        if (patch[k] && typeof patch[k] === 'object' && !Array.isArray(patch[k])) cfg[k] = Object.assign({}, cfg[k], patch[k]);
        else cfg[k] = patch[k];
      });
      commit({ op: 'config', config: clone(cfg) });
    },
    reemplazar(nueva) {
      const rev = full ? full.meta.rev : 0;
      full = modelo.completar(clone(nueva));
      modelo.COLECCIONES.forEach((c) => { if (!Array.isArray(full[c])) full[c] = []; });
      full.meta.rev = rev;
      recalcularVista();
      commit({ op: 'replace', db: clone(full) });
    },
    exportar() { return JSON.stringify(full, null, 1); },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /* ---------- Sesión ---------- */
    async detectar() {
      if (datos.modo) return datos.modo;
      if (SIMULADOR) {
        datos.modo = 'demo';
        const s = ls.get(KEY_SESION);
        const rol = s && DEMO_USUARIOS[s.rol] ? s.rol : 'admin';
        datos.usuario = Object.assign({ id: `demo-${rol}` }, DEMO_USUARIOS[rol]);
        datos.ia = { disponible: false, motivo: 'Conectando con Claude…' };
        conectarClaude();
        return datos.modo;
      }
      try {
        const r = await fetch('/api/estado', { credentials: 'same-origin', cache: 'no-store' });
        if (r.ok && r.headers.get('X-Salud') === 'servidor') {
          const j = await r.json();
          datos.modo = 'servidor';
          datos.usuario = j.usuario || null;
          datos.ia = j.ia || datos.ia;
          datos.empresa = j.empresa;
          return datos.modo;
        }
      } catch (e) { /* sin servidor */ }
      datos.modo = 'demo';
      const s = ls.get(KEY_SESION);
      datos.usuario = s && s.exp > Date.now() && DEMO_USUARIOS[s.rol] ? Object.assign({ id: `demo-${s.rol}` }, DEMO_USUARIOS[s.rol]) : null;
      datos.ia = { disponible: false, motivo: 'El asistente de IA funciona con el servidor (necesita la clave de la API de Claude). En la demostración podés recorrer el resto del sistema.' };
      return datos.modo;
    },
    async ingresar(usuario, password) {
      await datos.detectar();
      if (datos.modo === 'servidor') {
        const r = await api('/api/ingresar', { json: { usuario, password } });
        datos.usuario = r.usuario;
        return r.usuario;
      }
      throw new Error('Sin servidor, usá los accesos de demostración.');
    },
    ingresarDemo(rol) {
      if (!DEMO_USUARIOS[rol]) throw new Error('Rol inválido.');
      ls.set(KEY_SESION, { rol, exp: Date.now() + 12 * 3600 * 1000 });
      datos.usuario = Object.assign({ id: `demo-${rol}` }, DEMO_USUARIOS[rol]);
    },
    /** En la demostración: ver el sistema como otro rol, sin salir. */
    cambiarRolDemo(rol) {
      if (datos.modo !== 'demo') return;
      datos.ingresarDemo(rol);
      recalcularVista();
      emit('externo');
    },
    async salir() {
      if (datos.modo === 'servidor') { try { await api('/api/salir', { method: 'POST' }); } catch (e) { /* nada */ } }
      ls.del(KEY_SESION);
      root.location.href = 'index.html';
    },
    async cambiarPassword(actual, nueva) {
      if (datos.modo !== 'servidor') throw new Error('En la demostración no hay contraseñas reales.');
      return api('/api/password', { json: { actual, nueva } });
    },

    /** Carga los datos del usuario. Redirige al ingreso si no hay sesión. */
    async iniciar({ alError } = {}) {
      onError = alError || onError;
      await datos.detectar();
      if (!datos.usuario) { root.location.href = 'index.html'; return null; }
      if (datos.modo === 'servidor') {
        full = await api('/api/datos');
        modelo.completar(full);
        vista = full;
      } else {
        full = ls.get(KEY_DB);
        // Datos de ejemplo de una versión anterior (sin los módulos nuevos): se regeneran.
        // Si alguien vació la base para cargar datos reales, no tiene meta.demo y no se toca.
        const ejemploViejo = full && full.meta && full.meta.demo && full.meta.demoVersion !== SALUD.demo.VERSION;
        if (!full || full.version !== modelo.SCHEMA || ejemploViejo) {
          full = SALUD.demo.generar();
          persistirDemo();
        }
        modelo.completar(full);
        modelo.COLECCIONES.forEach((c) => { if (!Array.isArray(full[c])) full[c] = []; });
        recalcularVista();
      }
      return datos.usuario;
    },
    async recargar() {
      if (datos.modo !== 'servidor') return;
      try {
        full = modelo.completar(await api('/api/datos'));
        vista = full;
        emit('externo');
      } catch (e) { if (e.status === 401) root.location.href = 'index.html?expirada=1'; }
    },
    /** Trae los cambios hechos desde otros dispositivos. */
    async sincronizar() {
      if (datos.modo !== 'servidor' || cola.length || enviando) return;
      try {
        const r = await api('/api/rev');
        if (r.rev !== full.meta.rev) await datos.recargar();
      } catch (e) { if (e.status === 401) root.location.href = 'index.html?expirada=1'; }
    },
    reiniciarDemo() {
      full = SALUD.demo.generar();
      persistirDemo();
      recalcularVista();
      emit('externo');
    },

    /* ---------- Archivos ---------- */
    async subirArchivo(file, { entidad, entidadId = null, categoria = 'Otro' }) {
      if (file.size > 15 * 1024 * 1024) throw new Error('El archivo supera los 15 MB.');
      if (datos.modo === 'servidor') {
        const q = new URLSearchParams({ entidad, entidadId: entidadId || '', categoria, nombre: file.name });
        const r = await api(`/api/archivos?${q}`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
        full.documentos.push(r.documento);
        emit();
        return r.documento;
      }
      const doc = { id: uid('doc'), entidad, entidadId, categoria, nombre: file.name, tipo: file.type || 'application/octet-stream', tamano: file.size, subidoPor: datos.usuario.usuario, subidoEn: new Date().toISOString(), creadoEn: new Date().toISOString() };
      await idb.put(doc.id, file);
      full.documentos.push(doc);
      recalcularVista();
      persistirDemo();
      emit();
      return doc;
    },
    /** Dirección para mostrar un archivo en la página (foto del legajo, certificado). */
    async urlArchivo(doc) {
      if (!doc) return null;
      if (doc.demo && SALUD.h && SALUD.h.docDemoUrl) return SALUD.h.docDemoUrl(doc);
      if (datos.modo === 'servidor') return `/api/archivos/${encodeURIComponent(doc.id)}`;
      if (urlsDemo[doc.id]) return urlsDemo[doc.id];
      const blob = await idb.get(doc.id).catch(() => null);
      if (!blob) return null;
      urlsDemo[doc.id] = URL.createObjectURL(blob);
      return urlsDemo[doc.id];
    },
    async abrirArchivo(doc, descargar = false) {
      if (doc.demo && SALUD.h && SALUD.h.verDocDemo) return SALUD.h.verDocDemo(doc);
      if (datos.modo === 'servidor') {
        root.open(`/api/archivos/${encodeURIComponent(doc.id)}${descargar ? '?descargar=1' : ''}`, '_blank', 'noopener');
        return;
      }
      const blob = await idb.get(doc.id);
      if (!blob) throw new Error('El archivo no está en este navegador.');
      if (SIMULADOR) {
        // La página publicada no abre pestañas: las imágenes se ven en una ventana y el resto se guarda
        if (!descargar && /^image\//.test(doc.tipo || blob.type) && SALUD.ui) {
          const url = URL.createObjectURL(blob);
          SALUD.ui.modal({ title: doc.nombre, size: 'wide', noFooter: true, body: `<img src="${url}" alt="${SALUD.util.esc(doc.nombre)}" style="max-width:100%;border-radius:12px">`, onClose: () => URL.revokeObjectURL(url) });
          return;
        }
        if (SALUD.util.download(doc.nombre, blob) === false) throw new Error('Este visor no permite guardar archivos.');
        return;
      }
      const url = URL.createObjectURL(blob);
      if (descargar) {
        const a = document.createElement('a');
        a.href = url; a.download = doc.nombre; document.body.appendChild(a); a.click(); a.remove();
      } else root.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
    async eliminarArchivo(doc) {
      if (datos.modo === 'servidor') await api(`/api/archivos/${encodeURIComponent(doc.id)}`, { method: 'DELETE' });
      else await idb.del(doc.id).catch(() => {});
      const i = full.documentos.findIndex((d) => d.id === doc.id);
      if (i >= 0) full.documentos.splice(i, 1);
      if (datos.modo === 'demo') { recalcularVista(); persistirDemo(); }
      emit();
    },
    documentosDe(entidad, entidadId) {
      return datos.all('documentos').filter((d) => d.entidad === entidad && d.entidadId === entidadId).sort((a, b) => String(b.subidoEn).localeCompare(String(a.subidoEn)));
    },

    /** Archivos guardados en este navegador (adjuntos y notas de voz del chat en la demostración). */
    archivosLocales: { guardar: (id, blob) => idb.put(id, blob), leer: (id) => idb.get(id) },
    DEMO_USUARIOS,
    api
  };

  /** En el simulador: Claude (con la cuenta de quien mira) y descargas, si el visor los ofrece. */
  function conectarClaude() {
    const c = root.claude;
    if (!c || typeof c.use !== 'function') {
      datos.ia = { disponible: false, motivo: 'El asistente funciona cuando abrís el simulador desde claude.ai (usa tu cuenta de Claude). En tu servidor usa la clave de la API.' };
      return;
    }
    c.use('downloads').then((d) => { if (d) SALUD.descargas = d; }).catch(() => {});
    c.use('sample').then(async (sample) => {
      if (!sample) {
        datos.ia = { disponible: false, motivo: 'Este visor no permite usar Claude desde la página. Abrí el simulador desde claude.ai.' };
        emit('externo');
        return;
      }
      let limites = null;
      try { limites = await sample.limits(); } catch (e) { /* sin límites conocidos */ }
      datos.claude = { sample, limites };
      datos.ia = { disponible: true, simulador: true, modelo: 'Claude (con tu cuenta)', herramientas: !!(limites && limites.tools), imagenes: !!(limites && limites.images) };
      emit('externo');
    }).catch(() => {
      datos.ia = { disponible: false, motivo: 'No se pudo conectar con Claude desde esta página.' };
      emit('externo');
    });
  }

  // Sincronización entre pestañas en la demostración
  root.addEventListener('storage', (e) => {
    if (datos.modo !== 'demo' || e.key !== KEY_DB || !e.newValue) return;
    try { full = modelo.completar(JSON.parse(e.newValue)); recalcularVista(); emit('externo'); } catch (err) { /* ignorar */ }
  });

  SALUD.datos = datos;
})(window);
