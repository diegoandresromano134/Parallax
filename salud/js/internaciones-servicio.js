/* ==========================================================================
   Sistema de Gestión en Salud · Internaciones y cirugías (navegador)
   ---------------------------------------------------------------------------
   SALUD.internacionesServicio: cobertura puntual por DNI o CUIL/CUIT,
   derivación de pedidos desde Autorizaciones y cada paso de una internación.
   · Con el servidor: /api/prestacional/… (las internaciones no se escriben
     por la vía genérica de operaciones).
   · En la demostración: las mismas reglas (SALUD.internaciones) sobre la
     base completa del navegador.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos, modelo } = SALUD;
  const I = SALUD.internaciones;
  const fx = SALUD.calculos.fechas;

  const veCobertura = () => datos.rol === 'admin' || datos.operaArea('autorizaciones') || datos.operaArea('internaciones');
  const nombre = () => (datos.usuario && (datos.usuario.nombre || datos.usuario.usuario)) || '';

  /* ---------- Con el servidor ---------- */
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  const servidor = {
    demo: false,
    // Con el servidor no hay ejemplos: el padrón no se lista en los sectores
    ejemplos: () => [],
    cobertura: (doc) => datos.api(`/api/prestacional/cobertura?doc=${encodeURIComponent(String(doc || '').slice(0, 40))}`).then((r) => r.cobertura),
    derivar: (autorizacionId, notas) => conRecarga(datos.api('/api/prestacional/internaciones/derivar', { json: { autorizacionId, notas: notas || '' } })),
    derivarEjemplo: () => Promise.reject(new Error('Los casos de ejemplo solo se derivan en la demostración.')),
    accion: (id, accion, d) => conRecarga(datos.api('/api/prestacional/internaciones/accion', { json: { id, accion, datos: d || {} } })),
    nueva: (d) => conRecarga(datos.api('/api/prestacional/internaciones/accion', { json: { accion: 'nueva', datos: d || {} } }))
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const err = (m) => Promise.reject(new Error(m));
  function aplicar(ops) {
    const d = db();
    ops.forEach((op) => {
      if (!Array.isArray(d[op.col])) d[op.col] = [];
      if (op.op === 'insert') d[op.col].push(op.rec);
      else { const r = d[op.col].find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); }
    });
    datos.refrescar();
  }
  const ctx = () => ({ usuario: nombre(), hoy: fx.hoy(), ahora: new Date().toISOString(), nuevoId });
  const demo = {
    demo: true,
    /** Tres documentos de prueba (activo, provisorio o por vencer, suspendido): solo en la demostración. */
    ejemplos() {
      if (!veCobertura() || !SALUD.appBuscar) return [];
      try { return SALUD.appBuscar.ejemplos(db(), fx.hoy()).slice(0, 3); } catch (e) { return []; }
    },
    async cobertura(doc) {
      if (!veCobertura()) return err('Tu sector no consulta la cobertura puntual.');
      return I.coberturaPuntual(db(), doc, fx.hoy());
    },
    async derivar(autorizacionId, notas) {
      if (!modelo.puedeEscribir(datos.rol, 'autorizaciones')) return err('Solo quien opera Autorizaciones deriva pedidos a Internaciones y cirugías.');
      const r = I.opsDerivar(db(), autorizacionId, Object.assign(ctx(), { notas }));
      if (r.error) return err(r.error);
      aplicar(r.ops);
      return { internacion: r.internacion };
    },
    async derivarEjemplo(caso) {
      if (!modelo.puedeEscribir(datos.rol, 'autorizaciones')) return err('Solo quien opera Autorizaciones deriva pedidos a Internaciones y cirugías.');
      const r = I.opsDerivarEjemplo(db(), caso, ctx());
      if (r.error) return err(r.error);
      aplicar(r.ops);
      return { internacion: r.internacion };
    },
    async accion(id, accion, d) {
      if (!modelo.operaArea(datos.rol, 'internaciones')) return err('Solo el sector de Internaciones y cirugías opera las internaciones.');
      const r = I.opsAccion(db(), id, accion, d, ctx());
      if (r.error) return err(r.error);
      aplicar(r.ops);
      return { internacion: (db().internaciones || []).find((x) => x.id === id) };
    },
    async nueva(d) {
      if (!modelo.operaArea(datos.rol, 'internaciones')) return err('Solo el sector de Internaciones y cirugías opera las internaciones.');
      const r = I.opsNueva(db(), d, ctx());
      if (r.error) return err(r.error);
      aplicar(r.ops);
      return { internacion: r.internacion };
    }
  };

  /** El servicio según el modo: el servidor cuando hay sesión real, si no la demostración. */
  SALUD.internacionesServicio = new Proxy({}, { get: (_, k) => (datos.modo === 'servidor' ? servidor : demo)[k] });
})(typeof self !== 'undefined' ? self : this);
