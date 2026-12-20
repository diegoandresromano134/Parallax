/* ==========================================================================
   Sistema de Gestión en Salud · Mesa de entradas de Autorizaciones (navegador)
   ---------------------------------------------------------------------------
   SALUD.autorizacionesServicio: tomar, liberar, reasignar y resolver pedidos,
   y los datos completos del afiliado para el detalle.
   · Con el servidor: /api/mesa/… (la toma y la resolución no se escriben por
     la vía genérica de operaciones). Quien opera es el usuario de la sesión.
   · En la demostración y el simulador: las mismas reglas (SALUD.mesaAut) sobre
     la base completa del navegador. «Operando como» elige la auditora (Sofía
     Méndez o Camila Rojas) para probar el bloqueo entre compañeras; con el rol
     Dirección también se puede operar como Dirección y reasignar.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos, modelo } = SALUD;
  const M = SALUD.mesaAut;
  const fx = SALUD.calculos.fechas;
  const I = () => SALUD.internaciones;

  const esDireccion = () => datos.rol === 'admin';
  /** ¿Opera la Mesa? Autorizaciones y Dirección. */
  const opera = () => esDireccion() || (typeof datos.operaArea === 'function' ? datos.operaArea('autorizaciones') : modelo.operaArea(datos.rol, 'autorizaciones'));
  const err = (m) => Promise.reject(new Error(m));
  const DIRECCION = { id: 'direccion', nombre: 'Dirección y administración', etiqueta: 'Dirección' };

  /* ---------- Quién opera ---------- */
  let elegido = null;
  /** Opciones de «Operando como» (solo en la demostración). */
  function operadores() {
    if (datos.modo === 'servidor') return [];
    return M.AUDITORAS_DEMO.concat(esDireccion() ? [DIRECCION] : []);
  }
  /** La persona que opera ahora: { id, nombre, etiqueta }. */
  function operador() {
    if (datos.modo === 'servidor') {
      const u = datos.usuario || {};
      return { id: String(u.id || u.usuario || ''), nombre: u.nombre || u.usuario || '', etiqueta: '' };
    }
    const l = operadores();
    const porDefecto = esDireccion() ? DIRECCION : l[0];
    return l.find((x) => x.id === elegido) || porDefecto;
  }
  const elegir = (id) => { elegido = id || null; };

  /* ---------- Con el servidor ---------- */
  const conRecarga = async (p) => { const r = await p; await datos.recargar(); return r; };
  const ruta = (id, que) => `/api/mesa/${encodeURIComponent(id)}/${que}`;
  const servidor = {
    demo: false,
    tomar: (id) => conRecarga(datos.api(ruta(id, 'tomar'), { json: {} })),
    liberar: (id, motivo) => conRecarga(datos.api(ruta(id, 'liberar'), { json: { motivo: motivo || '' } })),
    reasignar: (id, destino, motivo) => conRecarga(datos.api(ruta(id, 'reasignar'), { json: { destino: destino || null, motivo: motivo || '' } })),
    resolver: (id, decision, d) => conRecarga(datos.api(ruta(id, 'resolver'), { json: { decision, datos: d || {} } })),
    paciente: (id) => datos.api(ruta(id, 'paciente')),
    auditoras: () => (esDireccion() ? datos.api('/api/mesa/auditoras').then((r) => r.auditoras || []) : Promise.resolve([])),
    simularIngreso: () => err('«Simular ingreso» es solo para el simulador: con el servidor, los pedidos entran por la App, el mail y la web.')
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const buscar = (id) => (db().autorizaciones || []).find((x) => x.id === id) || null;
  function aplicar(aut, r) {
    if (r.error) return err(r.error);
    Object.assign(aut, r.patch, { actualizadoEn: new Date().toISOString() });
    datos.refrescar();
    return Promise.resolve({ autorizacion: aut });
  }
  const sinPermiso = () => err('Solo el sector Autorizaciones (y Dirección) opera la Mesa de entradas.');
  const casoLegal = (base, a, hoy) => !!(SALUD.juridico && a && SALUD.juridico.estadoAfiliado(base, a.id, hoy).nivel !== 'ninguno');
  const azar = () => Math.random();
  const demo = {
    demo: true,
    async tomar(id) {
      if (!opera()) return sinPermiso();
      const aut = buscar(id);
      if (!aut) return err('No existe ese pedido.');
      return aplicar(aut, M.tomar(aut, operador(), { ahora: new Date().toISOString() }));
    },
    async liberar(id, motivo) {
      if (!opera()) return sinPermiso();
      const aut = buscar(id);
      if (!aut) return err('No existe ese pedido.');
      return aplicar(aut, M.liberar(aut, operador(), { ahora: new Date().toISOString(), motivo }));
    },
    async reasignar(id, destino, motivo) {
      if (!esDireccion()) return err('Solo Dirección reasigna pedidos.');
      const aut = buscar(id);
      if (!aut) return err('No existe ese pedido.');
      const a = destino ? M.AUDITORAS_DEMO.find((x) => x.id === destino) : null;
      if (destino && !a) return err('Elegí una auditora del sector.');
      return aplicar(aut, M.reasignar(aut, DIRECCION, a, { ahora: new Date().toISOString(), motivo }));
    },
    async resolver(id, decision, d) {
      if (!opera()) return sinPermiso();
      const aut = buscar(id);
      if (!aut) return err('No existe ese pedido.');
      const base = db();
      const hoy = fx.hoy();
      return aplicar(aut, M.resolver(aut, decision, d || {}, {
        yo: operador(), ahora: new Date().toISOString(), hoy,
        bloqueo: M.bloqueoDe(base, aut, hoy), requiere: I() ? I().requiereInternacion(aut) : '', consumo: M.consumo(base, aut, hoy),
        bono: () => M.bonoNuevo(base, M.empresaDe(base, aut), hoy, azar)
      }));
    },
    async paciente(id) {
      const aut = buscar(id);
      if (!aut) return err('No existe ese pedido.');
      const base = db();
      const hoy = fx.hoy();
      return { paciente: M.pacienteDe(base, aut, hoy), consumo: M.consumo(base, aut, hoy), bloqueo: M.bloqueoDe(base, aut, hoy), requiere: I() ? I().requiereInternacion(aut) : '', empresa: M.empresaDe(base, aut) };
    },
    async auditoras() { return M.AUDITORAS_DEMO.map((x) => ({ id: x.id, nombre: x.nombre, usuario: x.etiqueta })); },
    /**
     * Simula un pedido nuevo que entra por la App, el mail o la web, con la orden adjunta (y lo que la acompaña).
     * d: { canal: app|mail|web, caso (clave de M.CASOS_DEMO), dni (de un afiliado activo o vacío: se elige uno), urgente }
     */
    async simularIngreso(d) {
      if (!opera()) return sinPermiso();
      const base = db();
      const hoy = fx.hoy();
      const ahora = new Date().toISOString();
      const canal = M.CANALES[d && d.canal] ? d.canal : 'app';
      const afiliados = (base.afiliados || []).filter((a) => a.estado === 'activo');
      const dni = String((d && d.dni) || '').replace(/\D/g, '');
      let a = null;
      let m = null;
      if (dni) {
        a = afiliados.find((x) => String(x.dni || '').replace(/\D/g, '') === dni) || afiliados.find((x) => (x.integrantes || []).some((y) => String(y.dni || '').replace(/\D/g, '') === dni));
        if (!a) return err('No hay un afiliado activo con ese DNI.');
        m = SALUD.credenciales.miembros(a).find((x) => String(x.dni || '').replace(/\D/g, '') === dni) || null;
      } else {
        const sinLegales = afiliados.filter((x) => !casoLegal(base, x, hoy));
        a = sinLegales[Math.floor(Math.random() * sinLegales.length)] || afiliados[0];
      }
      if (!a) return err('No hay afiliados activos para simular el pedido.');
      m = m || SALUD.credenciales.miembros(a)[0];
      const empresa = SALUD.prestacional.empresaAfiliado(base, a);
      const nombre = m.nombre;
      const plan = SALUD.credenciales.plan(base, a);
      const caso = (d && d.caso) || M.CASOS_DEMO[Math.floor(Math.random() * M.CASOS_DEMO.length)][0];
      const correo = `${String(a.nombre || 'afiliado').split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')}.${String(a.apellido || '').split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')}@correo-demo.com.ar`;
      const ej = M.datosEjemplo({ caso, canal, empresa, paciente: nombre, dni: String(m.dni || a.dni || '').replace(/\B(?=(\d{3})+(?!\d))/g, '.'), cobertura: `${SALUD.prestacional.nombreEmpresa(empresa)} · ${plan ? plan.nombre : ''}`, fecha: hoy, rnd: Math.random, emailAfiliado: correo });
      const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const aut = SALUD.atencion.nuevaAutorizacion(base, { afiliadoId: a.id, miembroId: m.miembroId, beneficiario: nombre, practica: ej.practica, codigo: ej.codigo, origen: canal, urgente: !!(d && d.urgente) }, { nuevoId, ahora });
      Object.assign(aut, { practicas: ej.practicas, medicoSolicitante: ej.medicoSolicitante, diagnostico: ej.diagnostico, ingreso: ej.ingreso, documentacion: ej.documentacion, empresa, simulado: true });
      aut.historial = [{ estado: 'pendiente', en: ahora, por: `${M.CANALES[canal].largo}${canal === 'mail' ? ` (${ej.ingreso.remitente})` : ''}`, nota: 'Pedido simulado desde la Mesa de entradas.' }];
      // Como en la App: si el afiliado tiene un caso en Legales, el trámite lo gestiona ese equipo
      if (casoLegal(base, a, hoy)) aut.area = 'Legales';
      if (!Array.isArray(base.autorizaciones)) base.autorizaciones = [];
      base.autorizaciones.push(aut);
      datos.refrescar();
      return { autorizacion: aut };
    }
  };

  const activo = () => (datos.modo === 'servidor' ? servidor : demo);
  SALUD.autorizacionesServicio = {
    get demo() { return datos.modo !== 'servidor'; },
    opera, esDireccion, operador, operadores, elegir, DIRECCION,
    tomar: (id) => activo().tomar(id),
    liberar: (id, motivo) => activo().liberar(id, motivo),
    reasignar: (id, destino, motivo) => activo().reasignar(id, destino, motivo),
    resolver: (id, decision, d) => activo().resolver(id, decision, d),
    paciente: (id) => activo().paciente(id),
    auditoras: () => activo().auditoras(),
    simularIngreso: (d) => activo().simularIngreso(d)
  };
})(window);
