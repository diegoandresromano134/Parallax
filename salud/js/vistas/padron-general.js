/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Padrón General (cobertura)
   ---------------------------------------------------------------------------
   #padron   una fila por persona (titular y familiares) con su cobertura:
             «Activo definitivo» (verde; indica si fue «Habilitación manual»),
             «Provisorio (X días restantes)» (ámbar) y «Suspendido — falta
             documentación», «Baja manual» o «Baja» (rojo: bloqueado para
             prestaciones y con el token inhabilitado).
   Lo consultan Prestaciones y Liquidaciones (módulo Prestacional) y la guardia
   de Telemedicina (solo sus pacientes). Quien no ve Afiliados recibe las filas
   ya calculadas (padronCobertura); quien los ve, las calcula en el navegador.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos, h } = SALUD;
  const CA = SALUD.credAlta;
  const AUI = () => SALUD.credAltaUI;

  const filas = () => (Array.isArray(datos.db.padronCobertura) ? datos.db.padronCobertura : CA.padronGeneral(datos.db, h.hoy()));
  const tele = () => datos.puede('telemedicina') && !datos.puede('prestacional') && !SALUD.modelo.veCredenciales(datos.rol);

  SALUD.vistas.padron = {
    titulo: 'Padrón general',
    /**
     * El listado abierto del Padrón General: solo Dirección y el área operativa de Credenciales. Los sectores de
     * Prestacional confirman la cobertura con un buscador puntual (Autorizaciones, Internaciones) o por la fecha
     * de la práctica (Liquidación de facturas). Telemedicina ve solo la cobertura de sus pacientes.
     */
    accesible: () => SALUD.modelo.vePadronGeneral(datos.rol) || tele(),
    sinAcceso: 'El Padrón General lo consultan Dirección y el área de Credenciales. Para confirmar la cobertura de un paciente, usá el buscador por DNI o CUIL/CUIT de tu sector.',
    render(ctx) {
      const st = ctx.state;
      const veLegajo = SALUD.modelo.veCredenciales(datos.rol);
      return `
        ${h.pagina({
          titulo: tele() ? 'Cobertura de mis pacientes' : 'Padrón general',
          sub: tele()
            ? 'Estado de cobertura de los pacientes de la guardia virtual (titulares y familiares), según su credencial.'
            : 'Padrón General Activo: cada persona (titular y familiares) con su estado de cobertura. El listado abierto lo ven Dirección y el área de Credenciales; los sectores de Prestacional confirman la cobertura de cada paciente con su buscador puntual o por la fecha de la práctica. Se actualiza solo con las altas, las provisorias, los papeles validados y los tildes manuales del módulo de Credenciales.'
        })}
        ${h.avisoDemo()}
        ${AUI().padron(filas(), st, { enlace: veLegajo })}`;
    },
    acciones: { 'padron-todos': (el, e, ctx) => { ctx.state.todos = true; ctx.render(); } },
    cambios: { 'padron-cob': (el, e, ctx) => { ctx.state.cob = el.value; ctx.state.todos = false; ctx.render(); } },
    entradas: { buscar: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); } }
  };
})(window);
