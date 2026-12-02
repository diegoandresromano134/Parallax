/* ==========================================================================
   Sistema de Gestión en Salud · Asistente telefónico: servicio del panel
   ---------------------------------------------------------------------------
   SALUD.vozServicio: configuración de los agentes y probador del flujo.
   · Con el servidor: /api/voz/config y /api/voz/simular (el mismo código que
     atiende a Vapi y Retell, sobre la base real).
   · En la demostración: el mismo núcleo (SALUD.voz) sobre la base del navegador.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const V = SALUD.voz;

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/voz/${ruta}`, opts);
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  const servidor = {
    demo: false,
    config: () => api('config'),
    iniciar: (telefono) => conRecarga(api('simular', { json: { accion: 'iniciar', telefono } })),
    herramienta: (llamadaId, nombre, args) => conRecarga(api('simular', { json: { accion: 'herramienta', llamadaId, nombre, args } })),
    cerrar: (llamadaId, resumen, transcript) => conRecarga(api('simular', { json: { accion: 'cerrar', llamadaId, resumen, transcript } }))
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const empresa = () => ((db().config || {}).empresa || {}).nombre || 'la empresa de salud';
  const URL_EJEMPLO = 'https://tu-dominio.com.ar';
  const tr = { humano: '+5491140000000', legales: '+5491140000001' };
  function asistente(ll) {
    const v = V.variables(db(), ll, { empresa: empresa() });
    const a = V.asistenteVapi({ agente: V.AGENTES[ll.agente], url: `${URL_EJEMPLO}/api/voz/vapi`, transferencias: tr });
    a.firstMessage = v.primer_mensaje;
    a.model.messages[0].content = a.model.messages[0].content.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (v[k] != null ? String(v[k]) : m));
    return { assistant: a };
  }
  const demo = {
    demo: true,
    async config() {
      return {
        estado: null,
        agentes: Object.values(V.AGENTES).map((ag) => ({ id: ag.id, nombre: ag.nombre, perfil: ag.perfil, disenoVoz: ag.disenoVoz, vapi: V.asistenteVapi({ agente: ag, url: `${URL_EJEMPLO}/api/voz/vapi`, transferencias: tr }), retell: V.agenteRetell({ agente: ag, url: `${URL_EJEMPLO}/api/voz/retell/funcion`, transferencias: tr }) })),
        muestraVoz: V.MUESTRA_VOZ,
        urls: { vapi: `${URL_EJEMPLO}/api/voz/vapi`, retellEntrante: `${URL_EJEMPLO}/api/voz/retell/entrante`, retellFunciones: `${URL_EJEMPLO}/api/voz/retell/funcion/<nombre>`, retellEventos: `${URL_EJEMPLO}/api/voz/retell/eventos` }
      };
    },
    async iniciar(telefono) {
      const ll = V.nuevaLlamada(db(), { proveedor: 'simulador', callId: `sim-${Date.now()}`, desde: telefono, agente: V.agenteDeTurno(L('llamadas').length), nuevoId });
      ll.probadoPor = (datos.usuario || {}).usuario;
      L('llamadas').push(ll);
      datos.refrescar();
      return { llamada: ll, variables: V.variables(db(), ll, { empresa: empresa() }), solicitud: { message: { type: 'assistant-request', call: { id: ll.callId, customer: { number: telefono } } } }, respuesta: asistente(ll) };
    },
    async herramienta(llamadaId, nombre, args) {
      const ll = L('llamadas').find((x) => x.id === llamadaId);
      if (!ll) throw new Error('No existe esa llamada de prueba.');
      const r = V.ejecutar(db(), ll, nombre, args || {}, { nuevoId, config: { transferencias: tr } });
      datos.refrescar();
      const id = `call_${Math.random().toString(16).slice(2, 14)}`;
      return { llamada: ll, texto: r.texto, ok: r.ok, solicitud: { message: { type: 'tool-calls', call: { id: ll.callId }, toolCallList: [{ id, type: 'function', function: { name: nombre, arguments: args || {} } }] } }, respuesta: { results: [{ toolCallId: id, result: r.texto }] } };
    },
    async cerrar(llamadaId, resumen, transcript) {
      const ll = L('llamadas').find((x) => x.id === llamadaId);
      if (!ll) throw new Error('No existe esa llamada de prueba.');
      V.cerrar(ll, { motivo: 'customer-ended-call', resumen: resumen || 'Prueba desde el panel.', transcript });
      datos.refrescar();
      return { llamada: ll };
    }
  };

  SALUD.vozServicio = new Proxy({}, { get: (t, k) => (datos.modo === 'servidor' ? servidor : demo)[k] });
})(window);
