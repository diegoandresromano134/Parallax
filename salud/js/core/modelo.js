/* ==========================================================================
   Sistema de Gestión en Salud · Modelo de datos, roles y permisos
   ---------------------------------------------------------------------------
   Lo usan el navegador y el servidor (Node), para que ambos apliquen
   exactamente las mismas reglas:

   · COLECCIONES y a qué MÓDULO pertenece cada una.
   · ROLES: qué módulos ve cada rol y si puede modificar datos.
   · filtrar(db, rol): la base recortada a lo que ese rol puede ver.
   · configuracionInicial(): plan de categorías (fijas / variables),
     unidades de negocio, tasas de aportes y contribuciones, etc.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.modelo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCHEMA = 1;

  /* ---------- Módulos y colecciones ---------- */
  const MODULOS = {
    finanzas: {
      nombre: 'Finanzas y contabilidad',
      corto: 'Finanzas',
      colecciones: ['cuentas', 'movimientos', 'gastos', 'ventas', 'proveedores', 'recurrentes', 'comisiones']
    },
    personal: {
      nombre: 'Recursos humanos',
      corto: 'RR. HH.',
      colecciones: ['personal', 'ausencias', 'legales', 'recibos', 'convenios', 'plantillas', 'ajustes']
    },
    prestacional: {
      nombre: 'Prestacional',
      corto: 'Prestacional',
      colecciones: ['prestadores', 'habilitaciones', 'contratosPrest', 'listasValores', 'legalesPrest', 'auditorias', 'liquidaciones', 'catalogos', 'autorizaciones',
        // Internaciones y cirugías (sector propio) y el consumo mensual por prestador y práctica (Buscador de valores por zona)
        'internaciones', 'consumosPrest',
        // Comparador entre empresas: el estado de la renegociación de cada práctica de un prestador compartido
        'renegociaciones']
    },
    legal: {
      nombre: 'Legales',
      corto: 'Legales',
      colecciones: ['expedientes', 'notificacionesLegales']
    },
    direccionMedica: {
      nombre: 'Dirección médica',
      corto: 'Dir. médica',
      colecciones: ['firmas']
    },
    telemedicina: {
      nombre: 'Telemedicina',
      corto: 'Telemedicina',
      colecciones: ['consultasTele', 'registrosSalud']
    },
    ventas: {
      nombre: 'Módulo Comercial: Fichas y auditoría',
      corto: 'Ventas',
      colecciones: ['fichas', 'listaNegra', 'firmasFicha', 'normativa', 'eventos', 'motivosFicha']
    },
    comercial: {
      nombre: 'Comercial, CRM y afiliados',
      corto: 'Comercial',
      colecciones: ['oportunidades', 'afiliados', 'planes', 'profesionales', 'consultorios',
        'credenciales', 'renovacionesCredencial', 'tokensCredencial', 'validacionesCredencial', 'avisosCredencial',
        // Circuito de altas de credenciales: alta por plan, papeles del grupo familiar e historial del legajo
        'altasCredencial', 'papelesCredencial', 'historialCredencial',
        'mascotas', 'llamadas', 'importacionesPadron']
    }
  };
  const GENERALES = ['tareas', 'documentos'];
  const COLECCIONES = Object.keys(MODULOS).reduce((acc, m) => acc.concat(MODULOS[m].colecciones), []).concat(GENERALES);

  const moduloDe = (col) => Object.keys(MODULOS).find((m) => MODULOS[m].colecciones.includes(col)) || null;

  /**
   * Áreas del módulo Prestacional. Cada una es un sector con su propio rol: Prestadores y convenios (la red),
   * Autorizaciones (ambulatorio), Internaciones y cirugías, Liquidación de facturas y la Auditoría médica de
   * Dirección médica. Un rol con «prestacional: { ve, opera }» recibe solo las colecciones de las áreas que ve
   * y escribe solo en las que opera; el servidor aplica la misma regla. Los roles sin ese campo (Dirección,
   * Contabilidad, Legales, Solo lectura) ven el módulo entero, como antes. «directorio» suma una vista reducida
   * de los prestadores (nombre, tipo, zona y empresas, sin contratos ni valores) para elegir dónde derivar.
   */
  const AREAS_PRESTACIONAL = {
    red: { nombre: 'Prestadores y convenios', colecciones: ['prestadores', 'habilitaciones', 'contratosPrest', 'listasValores', 'legalesPrest', 'consumosPrest', 'renegociaciones'] },
    autorizaciones: { nombre: 'Autorizaciones (ambulatorio)', colecciones: ['autorizaciones'] },
    internaciones: { nombre: 'Internaciones y cirugías', colecciones: ['internaciones'] },
    liquidacion: { nombre: 'Liquidación de facturas', colecciones: ['liquidaciones'] },
    auditoria: { nombre: 'Auditoría médica', colecciones: ['auditorias'] }
  };
  /** El nomenclador y los catálogos los leen todas las áreas; los mantiene Prestadores y convenios. */
  const CATALOGOS_PREST = ['catalogos'];
  const areaDe = (col) => Object.keys(AREAS_PRESTACIONAL).find((a) => AREAS_PRESTACIONAL[a].colecciones.includes(col)) || (CATALOGOS_PREST.includes(col) ? 'red' : null);
  /** Campos del directorio de prestadores (sin contratos, valores, CUIT ni datos de facturación). */
  const CAMPOS_DIRECTORIO = ['id', 'codigo', 'tipo', 'razonSocial', 'nombreFantasia', 'especialidad', 'estado', 'complejidad', 'camas', 'zona', 'unidades', 'domicilio', 'localidad', 'partido', 'provincia'];

  /**
   * Credenciales digitales: las escribe solo el servidor (emisión, renovación por validación, tokens,
   * validaciones y avisos), así nadie puede extender un vencimiento ni reactivar una credencial
   * salteando la validación de datos.
   */
  const SOLO_SERVIDOR = ['credenciales', 'renovacionesCredencial', 'tokensCredencial', 'validacionesCredencial', 'avisosCredencial', 'firmas',
    // Altas de credenciales, papeles del grupo familiar e historial: los escribe el servidor (reglas del plan, robot, tilde manual)
    'altasCredencial', 'papelesCredencial', 'historialCredencial',
    // Registro de llamadas del asistente telefónico y registros de salud del afiliado (con su consentimiento)
    'llamadas', 'registrosSalud', 'consultasTele',
    // Fichas de venta: todo cambio pasa por el embudo del servidor (fases, firmas, lista negra)
    'fichas', 'listaNegra', 'firmasFicha', 'normativa', 'eventos', 'motivosFicha',
    // Lotes de altas y bajas del padrón ARCA/SSS: los aplica el servidor (lee el archivo de nuevo y cruza)
    'importacionesPadron',
    // Consumo mensual por prestador y práctica (Buscador de valores por zona): lo suma la aprobación de cada liquidación
    'consumosPrest',
    // Internaciones y cirugías: cada paso (derivación, programación, ingreso, prórroga, egreso) pasa por el servidor,
    // que deja el historial y acompaña la autorización de origen
    'internaciones'];

  /**
   * Importador de altas y bajas del padrón ARCA/SSS (pestaña de Afiliados): lo opera Dirección y lo consulta
   * Contabilidad, los dos únicos roles que ven Afiliados.
   */
  const PADRON_ROLES = { operan: ['admin'], consultan: ['contable'] };
  const vePadronArca = (rol) => PADRON_ROLES.operan.includes(rol) || PADRON_ROLES.consultan.includes(rol);

  /**
   * Pantalla «Afiliados» (padrón con la cuota de cada uno, altas y bajas del mes, cuota promedio por cápita,
   * facturación mensual estimada, exportación del padrón e importador ARCA/SSS): solo Dirección y
   * administración y Contabilidad y finanzas. Los demás roles no la ven en el menú, no la abren por dirección
   * directa ni desde enlaces, y no reciben esos indicadores en Inicio ni en el asistente. El Padrón General
   * (cobertura) es otra pantalla, sin cuotas ni facturación.
   */
  const AFILIADOS_ROLES = ['admin', 'contable'];
  const veAfiliados = (rol) => AFILIADOS_ROLES.includes(rol) && !!ROLES[rol] && ROLES[rol].modulos.includes('comercial');

  /**
   * Credenciales digitales: quién opera el circuito de altas (confirmar la 1.ª cuota, validar u observar los
   * papeles del grupo familiar, el tilde manual de alta y baja, ejecutar las bajas del padrón, el barrido del
   * robot). Dirección y el área operativa de Credenciales (su propio rol) siempre; el resto, solo con el
   * permiso explícito «Credenciales» en su usuario (y un rol que escriba en Comercial). Los demás lo ven en
   * modo lectura.
   */
  const operaCredenciales = (usuario) => {
    if (!usuario) return false;
    if (usuario.rol === 'admin') return true;
    const r = ROLES[usuario.rol];
    if (r && r.operaCredenciales && r.escritura) return true;
    return !!(r && r.escritura && !r.broker && r.modulos.includes('comercial') && !(r.lectura || []).includes('comercial') && usuario.permisos && usuario.permisos.credenciales === true);
  };
  /** Módulo Credenciales digitales: lo ven quienes tienen Comercial, salvo Auditoría comercial (lo tiene oculto). */
  const veCredenciales = (rol) => !!ROLES[rol] && ROLES[rol].modulos.includes('comercial') && rol !== 'auditor' && !ROLES[rol].broker;

  /** Colecciones del legajo: solo las modifica Recursos humanos. */
  const LEGAJO = ['personal', 'ausencias', 'legales'];
  /** Convenios, plantillas legales y ajustes de RR. HH.: los modifican Recursos humanos y Dirección. */
  const AJUSTES_RRHH = ['convenios', 'plantillas', 'ajustes'];
  /** Documentos con datos de salud: solo los ven los roles con acceso a la salud del personal. */
  const DOC_SALUD = ['Certificado médico', 'Estudio médico', 'Apto médico (preocupacional)'];

  /** Entidad a la que se adjunta un documento → módulo que da permiso para verlo. */
  const ENTIDADES_DOC = {
    personal: 'personal',
    ausencia: 'personal',
    legal: 'personal',
    recibo: 'personal',
    gasto: 'finanzas',
    movimiento: 'finanzas',
    proveedor: 'finanzas',
    venta: 'finanzas',
    afiliado: 'comercial',
    // Papeles del grupo familiar (DNI, partidas, guarda): se cargan solo por el circuito de credenciales
    credencialPapel: 'comercial',
    prestador: 'prestacional',
    expediente: 'legal',
    notificacionLegal: 'legal',
    autorizacion: 'prestacional',
    consultaTele: 'telemedicina',
    registroSalud: 'telemedicina',
    profesional: 'comercial',
    oportunidad: 'comercial',
    empresa: null // documentación general: la ven todos los roles con acceso
  };

  /* ---------- Roles ---------- */
  const ROLES = {
    admin: {
      nombre: 'Dirección y administración',
      descripcion: 'Acceso total: finanzas, recursos humanos, prestacional, comercial, usuarios y configuración. Ve los legajos completos; los modifica Recursos humanos. Ve las firmas médicas, pero firma solo el Director médico. Como Administrador Principal edita el catálogo de motivos de las Fichas y puede aprobar una Ficha en lugar del Médico Auditor (override), con su firma.',
      modulos: ['finanzas', 'personal', 'prestacional', 'comercial', 'direccionMedica', 'legal', 'telemedicina', 'ventas'],
      escritura: true,
      configuracion: true,
      legajos: 'ver',
      salud: true,
      firmaOverride: true
    },
    contable: {
      nombre: 'Contabilidad y finanzas',
      descripcion: 'Finanzas, liquidación de haberes y comercial. Ve los legajos sin datos de salud y el módulo prestacional sin modificarlo. No administra usuarios.',
      modulos: ['finanzas', 'personal', 'prestacional', 'comercial'],
      lectura: ['prestacional'],
      escritura: true,
      configuracion: false,
      legajos: 'ver',
      salud: false
    },
    rrhh: {
      nombre: 'Recursos humanos',
      descripcion: 'Único rol que crea y modifica legajos: datos, foto, salud y emergencias, ausencias y certificados médicos. También recibos de haberes y licencias.',
      modulos: ['personal'],
      escritura: true,
      configuracion: false,
      legajos: 'editar',
      salud: true
    },
    // El bloque Prestacional / Médico en cinco sectores, cada uno con su rol, su pantalla de entrada y su menú
    prestaciones: {
      nombre: 'Prestadores y convenios',
      descripcion: 'Red prestacional de las tres empresas (Care Salud, Celius y MyC), cada una en su solapa: alta y edición de prestadores, contratos, nomencladores y valores, zonas de cobertura y habilitaciones, y el Buscador de valores y consumo por zona. No ve autorizaciones, internaciones, liquidaciones, auditorías, la validación de credenciales ni el Padrón General.',
      modulos: ['prestacional'],
      escritura: true,
      configuracion: false,
      prestacional: { ve: ['red'], opera: ['red'] },
      buscadorValores: true,
      inicio: 'prestadores',
      menu: [
        { titulo: 'Prestadores y convenios', items: ['prestadores', 'valores'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    autorizaciones: {
      nombre: 'Autorizaciones (ambulatorio)',
      descripcion: 'Autoriza solo prácticas ambulatorias: laboratorios, consultas de especialistas, radiografías, ecografías, estudios y prácticas sin internación ni cirugía. Confirma la cobertura del paciente con un buscador puntual por DNI o CUIL/CUIT, sin el listado del padrón. Los pedidos de internación o cirugía los deriva a Internaciones y cirugías. No ve convenios ni valores, liquidaciones ni la auditoría de débitos.',
      modulos: ['prestacional'],
      escritura: true,
      configuracion: false,
      // Con el directorio de prestadores (nombre, tipo, zona y empresas) para ver el prestador elegido, sin contratos ni valores
      prestacional: { ve: ['autorizaciones'], opera: ['autorizaciones'], directorio: true },
      inicio: 'autorizaciones',
      menu: [
        { titulo: 'Autorizaciones (ambulatorio)', items: ['autorizaciones'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    internaciones: {
      nombre: 'Internaciones y cirugías',
      descripcion: 'Sector que opera con hospitales y sanatorios de Care Salud, Celius y MyC: ingresos de internación, cirugías programadas y de urgencia, habitación, piso o UTI, médico tratante, diagnóstico, días, prórrogas, materiales y prótesis, y egresos. Recibe los pedidos que deriva Autorizaciones. Confirma la cobertura con un buscador puntual por DNI o CUIL/CUIT, sin el listado del padrón.',
      modulos: ['prestacional'],
      escritura: true,
      configuracion: false,
      // Con el directorio de prestadores (nombre, tipo, zona y empresas) para elegir el sanatorio, sin contratos ni valores
      prestacional: { ve: ['internaciones'], opera: ['internaciones'], directorio: true },
      inicio: 'internaciones',
      menu: [
        { titulo: 'Internaciones y cirugías', items: ['internaciones'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    liquidacion: {
      nombre: 'Liquidación de facturas',
      descripcion: 'Controla las facturas de los prestadores: cruce automático con los valores convenidos vigentes, los débitos y no conformes que ya resolvió Auditoría médica, y la cobertura de cada práctica según la fecha en que se hizo (no por el token del día). Lee los convenios sin modificarlos. No ve la validación de credenciales ni el Padrón General.',
      modulos: ['prestacional'],
      escritura: true,
      configuracion: false,
      prestacional: { ve: ['liquidacion', 'red', 'auditoria'], opera: ['liquidacion'] },
      inicio: 'liquidaciones',
      menu: [
        { titulo: 'Liquidación de facturas', items: ['liquidaciones'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    medico: {
      nombre: 'Dirección médica / Auditoría médica',
      descripcion: 'Director médico y auditoría médica: auditoría médica de las Fichas de ingreso (etapa 3), auditoría de débitos y no conformes sobre las prestaciones y firma (hash) de las liquidaciones de prestadores y de las compras de medicamentos, insumos y prestaciones; sin su firma no se pueden pagar. Consulta en solo lectura el Monitor de internaciones y cirugías y el Buscador de valores y consumo por zona. No edita convenios ni opera la caja ni las liquidaciones.',
      modulos: ['direccionMedica', 'prestacional', 'finanzas', 'comercial', 'telemedicina', 'ventas'],
      lectura: ['finanzas', 'comercial', 'telemedicina', 'ventas'],
      escritura: true,
      configuracion: false,
      firmaMedica: true,
      // De Prestacional escribe solo la auditoría de débitos; el resto lo consulta (la red, las liquidaciones y las internaciones)
      prestacional: { ve: ['red', 'liquidacion', 'auditoria', 'internaciones'], opera: ['auditoria'] },
      buscadorValores: true,
      inicio: 'direccion',
      menu: [
        { titulo: 'Dirección médica / Auditoría médica', items: ['direccion', { href: 'fichas', texto: 'Auditoría médica de Fichas' }, 'auditorias', 'internaciones-monitor', 'valores', { href: 'prestadores-comparador', texto: 'Comparador entre empresas (IA)' }] },
        { titulo: 'Telemedicina', items: ['telemedicina'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    legales: {
      nombre: 'Legales',
      descripcion: 'Equipo jurídico: expedientes (amparos, juicios laborales, penales, civiles), buzón de notificaciones y cartas documento. Ve los afiliados de sus casos, prestadores y legajos (sin datos de salud del personal) para vincularlos, sin modificarlos. No ve la pantalla de Afiliados (cuotas y facturación).',
      modulos: ['legal', 'comercial', 'prestacional', 'personal'],
      lectura: ['comercial', 'prestacional', 'personal'],
      escritura: true,
      configuracion: false,
      legajos: 'ver',
      salud: false,
      juridico: true
    },
    telemedico: {
      nombre: 'Telemedicina (médicos y veterinarios)',
      descripcion: 'Profesionales de la guardia virtual: atienden la cola de telemedicina (personas y mascotas) con el triage del afiliado y su historia de consultas. Ven los registros de salud solo del paciente que atienden y si el afiliado dio su consentimiento. No ven finanzas, recursos humanos ni el resto del padrón.',
      modulos: ['telemedicina'],
      escritura: true,
      configuracion: false,
      salud: false
    },
    broker: {
      nombre: 'Broker / asesor comercial',
      descripcion: 'Carga Fichas de alta (datos, grupo familiar, laborales y documentación) y sigue su estado. Una vez enviada a Auditoría, la Ficha no se edita. Ve solo sus propias Fichas y el estado de su comisión en cada una; no ve el pre-dictamen, las notas de auditoría ni la lista negra.',
      modulos: ['ventas'],
      escritura: true,
      configuracion: false,
      broker: true
    },
    auditor: {
      nombre: 'Auditoría comercial (Fichas)',
      descripcion: 'Audita las Fichas en su turno (mañana o tarde): documentación, DDJJ y pre-dictamen de la IA, auditoría telefónica, firma con hash, traspaso y aprobación. Califica las No aprobadas (lista negra). Consulta la base normativa. No ve la pantalla de Afiliados.',
      modulos: ['ventas', 'comercial'],
      lectura: ['comercial'],
      escritura: true,
      configuracion: false,
      firmaAuditoria: true,
      // Entra directo a la bandeja. Su menú lateral muestra solo lo de auditoría (ver «menu» en js/app.js);
      // el resto sigue abriéndose desde los enlaces de sus pantallas (Afiliados, no: es de Dirección y Contabilidad)
      inicio: 'fichas',
      menu: [
        { titulo: 'Auditoría comercial', items: ['fichas', 'fichas-normativa'] },
        { titulo: 'Organización', items: ['vencimientos'] }
      ]
    },
    telefonica: {
      nombre: 'Auditoría telefónica',
      descripcion: 'Auditoras telefónicas: llaman al afiliado (Plan Único de Care Salud, Génesis Híbrido y PMO de Celius y MyC) o revisan la videollamada que aportó el broker, con el cuestionario de la empresa, los intentos de llamado y el informe orientativo de la IA. Ven solo las Fichas en «2. Auditoría telefónica / Contratos» y las que ya auditaron. No ven borradores, el Génesis Directo, el CRM, Afiliados, Credenciales, Contabilidad ni el resto de los módulos.',
      modulos: ['ventas'],
      escritura: true,
      configuracion: false,
      telefonica: true,
      // Pantalla exclusiva, sin ruido: su bandeja (pendientes e historial) y nada más
      inicio: 'telefonica',
      menu: [
        { titulo: 'Auditoría telefónica', items: ['telefonica'] }
      ],
      // Las únicas pantallas que abre aunque escriba otra dirección (las demás vuelven a su bandeja).
      // «configuracion-cuenta» es Mi cuenta: cambiar la contraseña (con el servidor)
      soloPantallas: ['telefonica', 'configuracion-cuenta']
    },
    comercial: {
      nombre: 'Comercial y ventas',
      descripcion: 'CRM, planes y consultorios. Sigue las Fichas (en solo lectura) y a cada broker. No ve la pantalla de Afiliados (cuotas y facturación), finanzas ni recursos humanos.',
      modulos: ['comercial', 'ventas'],
      lectura: ['ventas'],
      escritura: true,
      configuracion: false,
      // Entra directo al CRM. Su menú: lo comercial primero (CRM, seguimiento de Fichas y brokers). Afiliados, no:
      // es solo de Dirección y Contabilidad
      inicio: 'crm',
      menu: [
        { titulo: 'Comercial y ventas', items: ['crm', { href: 'fichas', texto: 'Seguimiento de Fichas' }, 'fichas-brokers'] },
        { titulo: 'Herramientas comerciales', items: ['credenciales', 'planes', 'appafiliado', 'llamadas', 'consultorios'] },
        { titulo: 'Organización', items: ['asistente', 'vencimientos', 'configuracion'] }
      ]
    },
    credenciales: {
      nombre: 'Credenciales digitales (operativo)',
      descripcion: 'Área operativa de Credenciales: altas por plan, credenciales provisorias del grupo familiar, validación de papeles, robot de avisos, tilde manual de alta y baja y bajas del padrón. Ve el Padrón General (solo la cobertura) en solo lectura. No ve la pantalla de Afiliados (cuotas y facturación), finanzas, recursos humanos ni las Fichas.',
      modulos: ['comercial'],
      lectura: ['comercial'],
      escritura: true,
      configuracion: false,
      // Opera todo el módulo Credenciales digitales sin necesitar el permiso explícito en su usuario
      operaCredenciales: true,
      // Entra directo a Credenciales. Su menú: el módulo (con «Ver como la App»), el Padrón General (cobertura) y la
      // Agenda. El legajo de cada grupo familiar lo abre desde Credenciales: Afiliados es de Dirección y Contabilidad
      inicio: 'credenciales',
      menu: [
        { titulo: 'Credenciales digitales', items: ['credenciales', 'padron'] },
        { titulo: 'Organización', items: ['vencimientos'] }
      ]
    },
    consulta: {
      nombre: 'Solo lectura',
      descripcion: 'Ve finanzas, prestacional y comercial sin poder modificar. No ve recursos humanos ni la pantalla de Afiliados (cuotas y facturación).',
      modulos: ['finanzas', 'prestacional', 'comercial'],
      escritura: false,
      configuracion: false
    }
  };

  const rolDe = (rol) => ROLES[rol] || null;
  const puede = (rol, modulo) => {
    const r = rolDe(rol);
    return !!r && (modulo == null || r.modulos.includes(modulo));
  };
  /** ¿Puede firmar como Director médico? */
  const firmaMedica = (rol) => { const r = rolDe(rol); return !!r && !!r.firmaMedica && r.escritura; };
  /** ¿Tiene clave de firma propia (Ed25519 con PIN)? Director/Médico Auditor y auditoras de Fichas. */
  const firmaAuditoria = (rol) => { const r = rolDe(rol); return !!r && !!r.firmaAuditoria && r.escritura; };
  /** ¿Puede aprobar una Ficha en lugar del Médico Auditor (override gerencial del Administrador Principal)? */
  const firmaOverride = (rol) => { const r = rolDe(rol); return !!r && !!r.firmaOverride && r.escritura; };
  const tieneFirma = (rol) => firmaMedica(rol) || firmaAuditoria(rol) || firmaOverride(rol);
  const editaLegajos = (rol) => { const r = rolDe(rol); return !!r && r.escritura && r.legajos === 'editar'; };
  const veSalud = (rol) => { const r = rolDe(rol); return !!r && !!r.salud && r.modulos.includes('personal'); };
  /** Las áreas de Prestacional que ve el rol: null si ve el módulo entero, [] si no lo tiene. */
  const areasDe = (rol) => { const r = rolDe(rol); if (!r || !r.modulos.includes('prestacional')) return []; return r.prestacional ? r.prestacional.ve.slice() : null; };
  /** ¿Ve esa área de Prestacional? (Los roles sin áreas propias ven todas.) */
  const veArea = (rol, area) => { const a = areasDe(rol); return a === null || a.includes(area); };
  /** ¿Opera (escribe) esa área? */
  const operaArea = (rol, area) => {
    const r = rolDe(rol);
    if (!r || !r.escritura || !r.modulos.includes('prestacional') || (r.lectura || []).includes('prestacional')) return false;
    return !r.prestacional || r.prestacional.opera.includes(area);
  };
  /** ¿Recibe el directorio reducido de prestadores (sin ver la red completa)? */
  const directorioPrest = (rol) => { const r = rolDe(rol); return !!(r && r.prestacional && r.prestacional.directorio) && !veArea(rol, 'red'); };
  /** Padrón General (listado abierto, con la cobertura de cada persona): solo Dirección y el área de Credenciales. */
  const PADRON_GENERAL_ROLES = ['admin', 'credenciales'];
  const vePadronGeneral = (rol) => PADRON_GENERAL_ROLES.includes(rol);
  /** Buscador de valores y consumo por zona: Prestadores y convenios, Dirección médica (solo lectura) y Dirección. */
  const veBuscadorValores = (rol) => rol === 'admin' || !!(rolDe(rol) || {}).buscadorValores;
  /**
   * Comparador entre empresas (IA), solapa de Prestadores y convenios: lo operan Prestadores y convenios y Dirección
   * (cambian el estado de la renegociación y generan la propuesta); Dirección médica lo consulta.
   */
  const COMPARADOR_ROLES = { operan: ['admin', 'prestaciones'], consultan: ['medico'] };
  const veComparadorEmpresas = (rol) => COMPARADOR_ROLES.operan.includes(rol) || COMPARADOR_ROLES.consultan.includes(rol);
  const operaComparadorEmpresas = (rol) => COMPARADOR_ROLES.operan.includes(rol) && !!(rolDe(rol) || {}).escritura;
  /** Validar la credencial con el token en vivo: no la usan los sectores de Prestacional (cobertura puntual o por fecha). */
  const usaValidador = (rol) => { const r = rolDe(rol); return !!r && !r.prestacional; };
  const puedeEscribir = (rol, col) => {
    const r = rolDe(rol);
    if (!r || !r.escritura) return false;
    if (SOLO_SERVIDOR.includes(col)) return false;
    if (col === 'renegociaciones') return operaComparadorEmpresas(rol);
    if (GENERALES.includes(col)) return true;
    if (LEGAJO.includes(col)) return editaLegajos(rol);
    if (AJUSTES_RRHH.includes(col)) return editaLegajos(rol) || !!r.configuracion;
    const m = moduloDe(col);
    if (m === 'prestacional' && r.prestacional) return operaArea(rol, areaDe(col));
    return !!m && r.modulos.includes(m) && !(r.lectura || []).includes(m);
  };
  const coleccionesDe = (rol) => COLECCIONES.filter((c) => {
    if (GENERALES.includes(c)) return true;
    const m = moduloDe(c);
    if (!puede(rol, m)) return false;
    if (m !== 'prestacional' || areasDe(rol) === null) return true;
    // Sectores de Prestacional: las colecciones de sus áreas, los catálogos y, si corresponde, el directorio de prestadores
    return CATALOGOS_PREST.includes(c) || veArea(rol, areaDe(c)) || (c === 'prestadores' && directorioPrest(rol));
  });
  /** Documentos sensibles: certificados y estudios médicos, y la documentación legal (telegramas, sanciones). */
  const esDocSalud = (doc) => !!doc && (doc.entidad === 'ausencia' || doc.entidad === 'legal' || DOC_SALUD.includes(doc.categoria));
  const puedeVerDocumento = (rol, doc) => {
    if (!doc) return false;
    // Estudios que carga el afiliado: solo él (App) y el profesional que lo atiende, por su ruta propia
    if (doc.entidad === 'registroSalud') return false;
    // Papeles del grupo familiar (DNI, partidas): quienes ven el módulo Credenciales (no Auditoría comercial)
    if (doc.entidad === 'credencialPapel') return veCredenciales(rol);
    const m = ENTIDADES_DOC[doc.entidad];
    if (esDocSalud(doc) && !veSalud(rol)) return false;
    // Sectores de Prestacional: la documentación del prestador (facturas y actas incluidas) la ve quien ve la red,
    // las liquidaciones o la auditoría; la orden médica de una autorización, Autorizaciones e Internaciones
    if (m === 'prestacional' && areasDe(rol) !== null && puede(rol, m)) {
      if (doc.entidad === 'prestador') return veArea(rol, 'red') || veArea(rol, 'liquidacion') || veArea(rol, 'auditoria');
      if (doc.entidad === 'autorizacion') return veArea(rol, 'autorizaciones') || veArea(rol, 'internaciones');
    }
    return m === undefined ? rol === 'admin' : m === null ? !!rolDe(rol) : puede(rol, m);
  };
  /** ¿Puede adjuntar (o eliminar) un archivo en esta entidad? */
  const puedeAdjuntar = (rol, entidad, categoria = '') => {
    const r = rolDe(rol);
    if (!r || !r.escritura || !(entidad in ENTIDADES_DOC)) return false;
    if (entidad === 'empresa') return rol === 'admin';
    // Los papeles del grupo familiar entran y quedan por su propio circuito (enlace seguro o carga del operador)
    if (entidad === 'credencialPapel') return false;
    if (entidad === 'personal' && /^Recibo de haberes/.test(categoria)) return puedeEscribir(rol, 'recibos');
    if (entidad === 'personal' || entidad === 'ausencia' || entidad === 'legal') return editaLegajos(rol);
    const m = ENTIDADES_DOC[entidad];
    if (m === 'prestacional' && r.prestacional) {
      // La red adjunta cualquier documento del prestador; Liquidación, el detalle de la factura; la Auditoría médica, el acta
      if (entidad === 'prestador') return operaArea(rol, 'red') || (operaArea(rol, 'liquidacion') && categoria === 'Detalle de facturación') || (operaArea(rol, 'auditoria') && categoria === 'Acta de auditoría');
      if (entidad === 'autorizacion') return operaArea(rol, 'autorizaciones');
      return false;
    }
    return !m || (r.modulos.includes(m) && !(r.lectura || []).includes(m));
  };
  /** Ausencia sin los datos médicos (para quien no ve la salud del personal). */
  const AUSENCIA_BASICA = ['id', 'personalId', 'desde', 'hasta', 'dias', 'tipo', 'justificada', 'creadoEn', 'actualizadoEn'];

  /**
   * Secretos de la Ficha que no viajan a ningún navegador, ni a los roles internos:
   * la Clave Fiscal de ARCA (cifrada en el servidor; se revela solo por su ruta, con registro),
   * el hash del enlace de firma y del código (OTP) del afiliado, y el del enlace del QR.
   */
  function sinSecretosFicha(f) {
    if (!f) return f;
    let x = f;
    const fa = f.firmaAfiliado;
    if (fa && (fa.tokenHash || fa.otp)) {
      const y = Object.assign({}, fa);
      delete y.tokenHash;
      if (y.otp) y.otp = { canal: y.otp.canal, destino: y.otp.destino, vence: y.otp.vence, intentos: y.otp.intentos };
      x = Object.assign({}, x, { firmaAfiliado: y });
    }
    const a = f.arca;
    if (a && (a.clave || (a.qr && a.qr.tokenHash))) {
      const y = Object.assign({}, a);
      delete y.clave;
      if (y.qr) { y.qr = Object.assign({}, y.qr); delete y.qr.tokenHash; }
      x = Object.assign({}, x, { arca: y });
    }
    return x;
  }
  const sinClaveArca = sinSecretosFicha;
  /** Tipos de documento que el broker no ve: grabación de la auditoría, QR de ARCA y la evidencia de las firmas. */
  const DOC_INTERNO_FICHA = (d) => ['grabacion_auditoria', 'qr_arca'].includes(d.tipo) || /^evidencia/.test(d.tipo);
  /** Novedades del historial que el broker sí ve (sin nombres internos, notas ni el detalle del override). */
  const HISTORIAL_BROKER = /^(Ficha creada|Datos corregidos|Enviada a Auditoría|Reenviada|Ingresada|Observada|Rechazada|Desistida|Contrato y DDJJ enviados|Firmó el afiliado|Clave Fiscal solicitada|Clave Fiscal cargada|Autogestión informada|Clave Fiscal destruida|QR de ARCA enviado|Cierre definitivo|Documento subido|Correcciones habilitadas)/;
  /** De estas novedades el broker ve también el detalle (el motivo, el comentario de Administración o el archivo). */
  const DETALLE_BROKER = /^(Observada|Rechazada|Desistida|Clave Fiscal solicitada|Documento subido|Datos corregidos|Correcciones habilitadas)/;
  /**
   * Lo que ve un broker de su Ficha: sin pre-dictamen de la IA, lecturas, notas, grabaciones,
   * quién de Auditoría hizo cada paso, ni el detalle del override. Sí ve el cruce del DNI,
   * el motivo de la observación y, cuando Administración la pide, la solicitud de la Clave Fiscal.
   */
  function fichaParaBroker(f, usuario) {
    const x = Object.assign({}, sinSecretosFicha(f));
    const propio = (id) => !!(usuario && id && id === usuario.id);
    ['preDictamen', 'lecturas', 'historialInterno', 'asignadaA', 'slaAlertadaEn', 'override', 'medico', 'aprobadaPor', 'tomadaEn', 'turno', 'triggers', 'correccion', 'correcciones', 'hashCierre', 'interno', 'auditoriaTelefonica'].forEach((k) => { delete x[k]; });
    if (x.auditoria) x.auditoria = { observacion: x.auditoria.observacion || '' };
    if (x.telefonica) x.telefonica = { fecha: x.telefonica.fecha, medio: x.telefonica.medio, origen: x.telefonica.origen || 'interna' };
    const motivo = (m) => (m ? { motivoId: m.motivoId, motivo: m.motivo, comentario: m.comentario || '', en: m.en } : m);
    // De la observación ve también lo que la administrativa le habilitó corregir
    if (x.observacion) x.observacion = Object.assign(motivo(x.observacion), { permisos: Array.isArray(f.observacion.permisos) ? f.observacion.permisos.slice() : [] });
    // Y qué secciones ya cambió en esta observación: se controlan al reenviar aunque le saquen el permiso
    if (f.correccion) x.correccion = Object.assign({ datos: !!f.correccion.datos, ddjj: !!f.correccion.ddjj }, Array.isArray(f.correccion.partes) ? { partes: f.correccion.partes.slice() } : {});
    if (x.observacionAnterior) x.observacionAnterior = motivo(x.observacionAnterior);
    if (x.rechazo) x.rechazo = motivo(x.rechazo);
    if (x.transiciones) x.transiciones = x.transiciones.map((t) => ({ de: t.de, a: t.a, en: t.en }));
    if (x.historial) {
      x.historial = x.historial.filter((h) => !h.interno && HISTORIAL_BROKER.test(String(h.accion || ''))).map((h) => ({ en: h.en, accion: h.accion, por: propio(h.porId) ? h.por : (/^sistema$/i.test(String(h.por || '')) ? 'Sistema' : (h.por && f.broker && h.por === f.broker.nombre && !h.porId ? h.por : 'Equipo Comercial')), detalle: DETALLE_BROKER.test(h.accion) ? h.detalle || '' : '' }));
    }
    if (x.firmaAfiliado) x.firmaAfiliado = { estado: x.firmaAfiliado.estado, enviadoEn: x.firmaAfiliado.enviadoEn, firmadaEn: x.firmaAfiliado.firmadaEn, vence: x.firmaAfiliado.vence };
    if (x.arca) {
      const a = x.arca;
      const estado = (f.estado === 'clave_fiscal' && a.estado === 'solicitada') ? 'solicitada' : a.estado || (a.qr && a.qr.enviadoEn ? 'finalizada' : (a.autogestion || a.tieneClave ? 'cargada' : 'no_solicitada'));
      x.arca = { estado, autogestion: !!a.autogestion, tieneClave: !!a.tieneClave, solicitadaEn: a.solicitadaEn || '', comentario: a.comentario || '', cargadaEn: a.cargadaEn || '', qrEnviadoEn: a.qr && a.qr.enviadoEn ? a.qr.enviadoEn : '' };
    }
    if (x.traspaso) x.traspaso = { estado: x.traspaso.estado || '' };
    // Medio de pago: en qué paso va la adhesión, sin quién del equipo lo hizo
    if (x.adhesionPago) x.adhesionPago = { enviadoEn: x.adhesionPago.enviadoEn || '', adheridoEn: x.adhesionPago.adheridoEn || '', canales: (x.adhesionPago.canales || []).slice(), simulado: !!x.adhesionPago.simulado };
    x.documentos = (x.documentos || []).filter((d) => !DOC_INTERNO_FICHA(d)).map((d) => {
      const y = Object.assign({}, d);
      delete y.lectura; delete y.marcas; delete y.errorLectura; delete y.auditadoPor; delete y.lecturaDemo; delete y.leidoConIA;
      if (!/^dni_(frente|dorso)$/.test(y.tipo)) delete y.estadoLectura;
      const suyo = propio(y.subidoPorId) || (!y.subidoPorId && f.broker && y.subidoPor === f.broker.nombre);
      if (y.subidoPor && !suyo) y.subidoPor = 'Equipo Comercial';
      delete y.subidoPorId;
      return y;
    });
    return x;
  }
  /* ---------- Auditoría telefónica: quién ve qué ---------- */
  /** Modalidades que llevan auditoría telefónica (igual que ventas.MODALIDADES[*].llamada): el Génesis Directo, no. */
  const CON_LLAMADA = ['unico', 'hibrido', 'pmo'];
  const esTelefonica = (rol) => !!(rolDe(rol) || {}).telefonica;
  /** Quiénes ven el informe de la IA, lo que marcó la auditora y sus comentarios. El broker, nunca. */
  const veInformeTelefonico = (rol) => ['admin', 'auditor', 'medico', 'telefonica'].includes(rol);
  /**
   * La auditora telefónica ve las Fichas que esperan la auditoría (en «2. Auditoría telefónica / Contratos», de un plan
   * que la lleva) y las que ella ya auditó (su historial). Ni borradores, ni el Génesis Directo, ni el resto.
   */
  function visibleTelefonica(f, usuario) {
    if (!f) return false;
    if (f.estado === 'auditoria_telefonica' && CON_LLAMADA.includes(f.modalidad)) return true;
    const uid = usuario && usuario.id;
    if (!uid) return false;
    const r = f.auditoriaTelefonica || {};
    const todas = (r.anteriores || []).concat(r.estado ? [r] : []);
    if (todas.some((x) => x.cierre && x.cierre.por && x.cierre.por.id === uid)) return true;
    return !!(f.telefonica && f.telefonica.auditora && f.telefonica.auditora.id === uid);
  }
  /** Documentos que usa la auditora: la videollamada del broker, la grabación de la llamada y la DDJJ en papel. */
  const DOC_TELEFONICA = ['consentimiento', 'grabacion_auditoria', 'ddjj'];
  const CAMPOS_TELEFONICA = ['id', 'numero', 'estado', 'estadoDesde', 'creadoEn', 'enviadaEn', 'unidad', 'modalidad', 'planId', 'titular', 'familiares', 'laboral', 'ddjj', 'telefonica', 'auditoriaTelefonica'];
  /** Lo que recibe la auditora telefónica de cada Ficha (lista de permitidos): sin pre-dictamen, lecturas, firmas, Clave Fiscal ni notas internas. */
  function fichaParaTelefonica(f) {
    const x = {};
    CAMPOS_TELEFONICA.forEach((k) => { if (f[k] !== undefined) x[k] = f[k]; });
    x.broker = f.broker ? { id: f.broker.id, nombre: f.broker.nombre } : null;
    x.documentos = (f.documentos || []).filter((d) => DOC_TELEFONICA.includes(d.tipo) && !d.eliminado).map((d) => {
      const y = Object.assign({}, d);
      delete y.lectura; delete y.marcas; delete y.errorLectura; delete y.lecturaDemo; delete y.leidoConIA; delete y.auditadoPor;
      return y;
    });
    x.transiciones = (f.transiciones || []).map((t) => ({ de: t.de, a: t.a, en: t.en }));
    return x;
  }
  /**
   * Comercial y ventas sigue las Fichas: de la auditoría telefónica ve el estado, el origen y el cierre (quién, cuándo,
   * con qué resultado y su hash), sin el informe de la IA, lo que marcó la auditora, sus comentarios ni la transcripción.
   */
  function telefonicaResumida(f) {
    if (!f || (!f.auditoriaTelefonica && !f.telefonica)) return f;
    const x = Object.assign({}, f);
    const corto = (r) => ({ estado: r.estado || '', origenAuditoria: r.origenAuditoria || '', cantidadIntentos: (r.intentos || []).length, cierre: r.cierre ? { resultado: r.cierre.resultado, por: r.cierre.por, en: r.cierre.en, origenAuditoria: r.cierre.origenAuditoria, hash: r.cierre.hash } : null, decision: r.decision ? { accion: r.decision.accion, por: r.decision.por, en: r.decision.en } : null });
    if (f.auditoriaTelefonica) {
      const r = f.auditoriaTelefonica;
      x.auditoriaTelefonica = Object.assign(corto(r), { anteriores: (r.anteriores || []).map(corto), pedidoNuevo: r.pedidoNuevo ? { por: r.pedidoNuevo.por, en: r.pedidoNuevo.en } : null, resumido: true });
    }
    if (f.telefonica) { x.telefonica = Object.assign({}, f.telefonica); delete x.telefonica.notas; delete x.telefonica.checklist; delete x.telefonica.semaforoIA; }
    return x;
  }
  /**
   * La fórmula de preguntas la ven las auditoras (la completan); los parámetros con los que la empresa «educa» al
   * análisis y el historial de versiones, solo Dirección y administración, que es quien los edita.
   */
  function configTelefonicaPara(config, rol) {
    const c = config || {};
    const v = c.ventas || {};
    const t = v.auditoriaTelefonica;
    if (rol === 'admin' || !t || typeof t !== 'object') return c;
    const reducida = veInformeTelefonico(rol) ? { version: t.version, preguntas: t.preguntas, franja: t.franja, parametros: [], parametrosOcultos: true } : null;
    const ventas = Object.assign({}, v);
    if (reducida) ventas.auditoriaTelefonica = reducida; else delete ventas.auditoriaTelefonica;
    return Object.assign({}, c, { ventas });
  }
  /**
   * Datos que recibe cada rol. `usuario` (opcional) filtra lo propio: el broker ve solo sus Fichas.
   */
  function configParaBroker(config) {
    const c = config || {};
    const v = c.ventas || {};
    const am = v.aporteMinimoPmo;
    const sinFormula = v.auditoriaTelefonica ? (() => { const y = Object.assign({}, v); delete y.auditoriaTelefonica; return y; })() : v;
    if (!am || typeof am !== 'object') return sinFormula === v ? c : Object.assign({}, c, { ventas: sinFormula });
    return Object.assign({}, c, { ventas: Object.assign({}, sinFormula, { aporteMinimoPmo: { monto: am.monto } }) });
  }
  function filtrar(db, rol, usuario = null) {
    const out = { version: db.version, meta: db.meta, config: db.config };
    const salud = veSalud(rol);
    coleccionesDe(rol).forEach((c) => {
      const list = Array.isArray(db[c]) ? db[c] : [];
      if (c === 'documentos') out[c] = list.filter((d) => puedeVerDocumento(rol, d));
      else if (c === 'personal' && !salud) out[c] = list.map((p) => { const x = Object.assign({}, p); delete x.salud; return x; });
      else if (c === 'legales' && !salud && !(rolDe(rol) || {}).juridico) out[c] = [];
      else if (c === 'auditorias' && !puedeEscribir(rol, 'auditorias')) out[c] = list.map((a) => { const x = Object.assign({}, a, { hallazgos: a.hallazgos ? '(reservado)' : '' }); if (x.internacion) x.internacion = Object.assign({}, x.internacion, { diagnostico: '' }); return x; });
      // Directorio de prestadores (Internaciones y cirugías): nombre, tipo, zona y empresas, sin contratos ni facturación
      else if (c === 'prestadores' && directorioPrest(rol)) out[c] = list.filter((x) => x.estado !== 'Baja').map((x) => { const y = { directorio: true }; CAMPOS_DIRECTORIO.forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; }); return y; });
      // Internaciones: el diagnóstico es dato de salud; lo ven quien las opera, la Dirección médica y Dirección
      else if (c === 'internaciones' && !operaArea(rol, 'internaciones') && !firmaMedica(rol)) out[c] = list.map((x) => Object.assign({}, x, { diagnostico: x.diagnostico ? '(reservado)' : '' }));
      else if (c === 'tokensCredencial') out[c] = list.map((t) => { const x = Object.assign({}, t); delete x.codigoHash; return x; });
      else if (c === 'avisosCredencial') out[c] = list.map((a) => { const x = Object.assign({}, a); delete x._destino; return x; });
      // Circuito de altas de credenciales: solo para quienes ven el módulo (oculto en Auditoría comercial);
      // de los enlaces seguros viaja solo cuándo se generaron y hasta cuándo sirven (nunca el hash)
      else if (['altasCredencial', 'papelesCredencial', 'historialCredencial'].includes(c) && !veCredenciales(rol)) out[c] = [];
      else if (c === 'altasCredencial') out[c] = list.map((x) => (x.enlaces && x.enlaces.length ? Object.assign({}, x, { enlaces: x.enlaces.map((e) => ({ creadoEn: e.creadoEn, vence: e.vence, por: e.por, motivo: e.motivo, usadoEn: e.usadoEn || null })) }) : x));
      else if (c === 'firmas') out[c] = list.map(sinClave);
      // Registros de salud del afiliado: no viajan con los datos del panel; el profesional los ve solo dentro de la consulta y con consentimiento
      else if (c === 'registrosSalud') out[c] = [];
      // Ventas: el broker ve solo sus Fichas (sin lo interno); nunca la lista negra, la base normativa ni los eventos
      // (aislamiento por broker: cada uno recibe solo lo suyo, sin métricas ni datos de otros)
      else if (c === 'fichas' && (rolDe(rol) || {}).broker) out[c] = list.filter((f) => usuario && f.broker && f.broker.id === usuario.id).map((f) => fichaParaBroker(f, usuario));
      // Auditoría telefónica: solo su bandeja (las Fichas que esperan la entrevista y las que ya auditó), sin ruido
      else if (c === 'fichas' && esTelefonica(rol)) out[c] = list.filter((f) => visibleTelefonica(f, usuario)).map(fichaParaTelefonica);
      else if (['listaNegra', 'normativa', 'eventos', 'firmasFicha', 'motivosFicha', 'tareas', 'documentos'].includes(c) && esTelefonica(rol)) out[c] = [];
      else if (['listaNegra', 'normativa', 'eventos', 'firmasFicha', 'motivosFicha'].includes(c) && (rolDe(rol) || {}).broker) out[c] = c === 'firmasFicha' ? list.filter((x) => usuario && (db.fichas || []).some((f) => f.id === x.fichaId && f.broker && f.broker.id === usuario.id)).map((x) => ({ id: x.id, fichaId: x.fichaId, etapa: x.etapa === 'override' ? 'medico' : x.etapa, firmadoEn: x.firmadoEn, orden: x.orden })) : [];
      else if (c === 'fichas' && !veInformeTelefonico(rol)) out[c] = list.map((f) => telefonicaResumida(sinSecretosFicha(f)));
      else if (c === 'fichas') out[c] = list.map(sinSecretosFicha);
      // Historial de lotes del padrón ARCA/SSS: solo Dirección (opera) y Contabilidad (consulta)
      else if (c === 'importacionesPadron' && !vePadronArca(rol)) out[c] = [];
      // Notas clínicas de telemedicina: solo para los profesionales de telemedicina
      else if (c === 'consultasTele' && !(rolDe(rol) || {}).modulos.includes('telemedicina')) out[c] = [];
      else if (c === 'consultasTele' && rol !== 'telemedico') out[c] = list.map((x) => Object.assign({}, x, { nota: x.nota ? { reservado: true } : null }));
      else if (c === 'ausencias' && !salud) out[c] = list.map((a) => { const x = {}; AUSENCIA_BASICA.forEach((k) => { if (a[k] !== undefined) x[k] = a[k]; }); x.conCertificado = !!a.certificadoId; return x; });
      // Comparador entre empresas: el estado de las renegociaciones viaja solo a quienes ven el comparador
      else if (c === 'renegociaciones' && !veComparadorEmpresas(rol)) out[c] = [];
      else out[c] = list;
    });
    // Un rol que consulta el importador recibe el historial de lotes aunque no tenga el módulo Comercial
    if (!out.importacionesPadron && vePadronArca(rol)) out.importacionesPadron = Array.isArray(db.importacionesPadron) ? db.importacionesPadron : [];
    // El broker cotiza y la auditora telefónica confirma el precio: reciben la lista de planes vigentes (sin el resto de Comercial)
    if ((rolDe(rol) || {}).broker || esTelefonica(rol)) out.planes = (Array.isArray(db.planes) ? db.planes : []).filter((p) => p.activo !== false);
    // Del aporte mínimo PMO, el broker recibe solo la regla (el monto): ni quién la cambió ni el historial
    if ((rolDe(rol) || {}).broker) out.config = configParaBroker(db.config);
    // Los parámetros del análisis con IA y el historial de la fórmula: solo Dirección y administración
    else out.config = configTelefonicaPara(out.config, rol);
    // Las firmas de sus liquidaciones las ve Prestacional, y las de sus compras, Finanzas
    const veLiq = puede(rol, 'prestacional') && veArea(rol, 'liquidacion');
    if (!out.firmas && (veLiq || puede(rol, 'finanzas'))) {
      out.firmas = (Array.isArray(db.firmas) ? db.firmas : []).filter((f) => (f.tipo === 'liquidacion' && veLiq) || (f.tipo === 'compra' && puede(rol, 'finanzas'))).map(sinClave);
    }
    return out;
  }
  /** La firma viaja con su clave pública (para verificarla), nunca con datos secretos. */
  const sinClave = (f) => { const x = Object.assign({}, f); if (x.firma) { x.firma = Object.assign({}, x.firma); delete x.firma.claveDemo; } return x; };

  /* ---------- Configuración inicial ---------- */
  const CATEGORIAS = [
    // Egresos fijos (estructura)
    { id: 'alquileres', nombre: 'Alquileres de inmuebles', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'expensas', nombre: 'Expensas y mantenimiento edilicio', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'remuneraciones', nombre: 'Remuneraciones del personal', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Personal' },
    { id: 'cargas', nombre: 'Cargas sociales (F.931)', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Personal' },
    { id: 'honorarios', nombre: 'Honorarios profesionales (contable, legal)', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'servicios', nombre: 'Servicios (luz, gas, agua, internet, telefonía)', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'sistemas', nombre: 'Software y sistemas', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'seguros', nombre: 'Seguros', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'limpieza', nombre: 'Limpieza y seguridad', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Estructura' },
    { id: 'tasas', nombre: 'Tasas y tributos fijos', tipo: 'egreso', naturaleza: 'fijo', grupo: 'Impuestos' },
    // Egresos variables (dependen del volumen de actividad)
    { id: 'prestaciones', nombre: 'Prestaciones médicas (prestadores, sanatorios, laboratorios)', tipo: 'egreso', naturaleza: 'variable', grupo: 'Costo prestacional', prestacional: true },
    { id: 'medicamentos', nombre: 'Medicamentos y reintegros', tipo: 'egreso', naturaleza: 'variable', grupo: 'Costo prestacional', prestacional: true },
    { id: 'honorarios-medicos', nombre: 'Honorarios médicos', tipo: 'egreso', naturaleza: 'variable', grupo: 'Costo prestacional', prestacional: true },
    { id: 'insumos', nombre: 'Insumos médicos y descartables', tipo: 'egreso', naturaleza: 'variable', grupo: 'Consultorios' },
    { id: 'comisiones', nombre: 'Comisiones de venta', tipo: 'egreso', naturaleza: 'variable', grupo: 'Comercial' },
    { id: 'marketing', nombre: 'Publicidad y marketing', tipo: 'egreso', naturaleza: 'variable', grupo: 'Comercial' },
    { id: 'impuestos', nombre: 'Impuestos sobre ventas (IIBB y otros)', tipo: 'egreso', naturaleza: 'variable', grupo: 'Impuestos' },
    { id: 'bancarios', nombre: 'Gastos y comisiones bancarias', tipo: 'egreso', naturaleza: 'variable', grupo: 'Financieros' },
    { id: 'mantenimiento', nombre: 'Mantenimiento y reparaciones', tipo: 'egreso', naturaleza: 'variable', grupo: 'Estructura' },
    { id: 'libreria', nombre: 'Librería, oficina y cafetería', tipo: 'egreso', naturaleza: 'variable', grupo: 'Estructura' },
    { id: 'otros-egresos', nombre: 'Otros gastos', tipo: 'egreso', naturaleza: 'variable', grupo: 'Otros' },
    // Ingresos
    { id: 'cuotas', nombre: 'Cuotas de afiliados', tipo: 'ingreso', grupo: 'Medicina prepaga', cuota: true },
    { id: 'planes-corporativos', nombre: 'Planes corporativos', tipo: 'ingreso', grupo: 'Medicina prepaga', cuota: true },
    { id: 'consultorios', nombre: 'Alquiler y administración de consultorios', tipo: 'ingreso', grupo: 'Consultorios' },
    { id: 'copagos', nombre: 'Copagos y aranceles', tipo: 'ingreso', grupo: 'Medicina prepaga' },
    { id: 'financieros', nombre: 'Ingresos financieros', tipo: 'ingreso', grupo: 'Financieros' },
    { id: 'otros-ingresos', nombre: 'Otros ingresos', tipo: 'ingreso', grupo: 'Otros' }
  ];

  const UNIDADES = [
    { id: 'prepaga', nombre: 'Medicina prepaga' },
    { id: 'consultorios', nombre: 'Consultorios médicos' },
    { id: 'planes', nombre: 'Venta de planes' },
    { id: 'general', nombre: 'Administración general' }
  ];

  const ETAPAS = [
    { id: 'nuevo', nombre: 'Nuevo contacto', probabilidad: 10 },
    { id: 'contactado', nombre: 'Contactado', probabilidad: 25 },
    { id: 'cotizado', nombre: 'Cotización enviada', probabilidad: 50 },
    { id: 'negociacion', nombre: 'Negociación', probabilidad: 75 },
    { id: 'ganado', nombre: 'Ganado', probabilidad: 100 },
    { id: 'perdido', nombre: 'Perdido', probabilidad: 0 }
  ];

  const LISTAS = {
    condicionesIva: ['Responsable Inscripto', 'Monotributo', 'Exento', 'Consumidor Final'],
    tiposComprobante: ['Factura A', 'Factura B', 'Factura C', 'Factura M', 'Recibo', 'Ticket', 'Nota de crédito A', 'Nota de crédito B', 'Nota de crédito C', 'Boleta / liquidación de impuestos', 'Sin comprobante'],
    mediosPago: ['Transferencia', 'Débito automático', 'Efectivo', 'Echeq', 'Cheque', 'Tarjeta de crédito', 'Tarjeta de débito', 'Mercado Pago', 'Otro'],
    tiposCuenta: [
      { id: 'banco', nombre: 'Cuenta bancaria' },
      { id: 'caja', nombre: 'Caja (efectivo)' },
      { id: 'billetera', nombre: 'Billetera virtual' },
      { id: 'inversion', nombre: 'Inversiones (plazo fijo, FCI)' }
    ],
    modalidades: [
      'LCT · tiempo indeterminado',
      'LCT · período de prueba',
      'LCT · plazo fijo',
      'LCT · eventual',
      'LCT · tiempo parcial',
      'Monotributo · prestador de servicios',
      'Honorarios profesionales',
      'Pasantía educativa'
    ],
    convenios: ['CCT 108/75 · FATSA (clínicas y sanatorios)', 'CCT 122/75 · FATSA', 'CCT 130/75 · Comercio', 'Fuera de convenio', 'No aplica'],
    tiposRecibo: ['Mensual', 'SAC · 1.ª cuota', 'SAC · 2.ª cuota', 'Vacaciones', 'Liquidación final', 'Ajuste'],
    tiposAusencia: ['Enfermedad', 'Accidente de trabajo', 'Accidente fuera del trabajo', 'Enfermedad de un familiar', 'Consulta o estudio médico', 'Trámite personal', 'Sin aviso', 'Otra'],
    gruposSanguineos: ['', '0+', '0−', 'A+', 'A−', 'B+', 'B−', 'AB+', 'AB−'],
    vinculosContacto: ['Cónyuge', 'Conviviente', 'Madre', 'Padre', 'Hijo/a', 'Hermano/a', 'Otro familiar', 'Amigo/a', 'Vecino/a', 'Otro'],
    fuentesIngreso: ['', 'Aviso de búsqueda', 'Portal de empleo', 'Referido por alguien de la empresa', 'Presentación espontánea', 'Consultora', 'Pasantía o práctica', 'Otro'],
    nivelesEstudio: ['', 'Secundario incompleto', 'Secundario completo', 'Terciario en curso', 'Terciario completo', 'Universitario en curso', 'Universitario completo', 'Posgrado'],
    tiposLicencia: ['Vacaciones', 'Enfermedad', 'Examen', 'Matrimonio', 'Nacimiento', 'Fallecimiento de familiar', 'Maternidad', 'Sin goce de haberes', 'Otra'],
    tiposNovedad: ['Alta', 'Aumento', 'Cambio de puesto', 'Cambio de modalidad', 'Capacitación', 'Reconocimiento', 'Apercibimiento', 'Suspensión', 'Baja', 'Otra'],
    vinculos: ['Cónyuge', 'Conviviente', 'Hijo/a', 'Padre', 'Madre', 'Otro'],
    obrasSocialesOrigen: ['Sin derivación de aportes', 'OSECAC (Empleados de Comercio)', 'OSDEPYM', 'OSPACP', 'OSPEDYC', 'OSPIP', 'OSMATA', 'OSPRERA', 'OSUTHGRA', 'Monotributo (obra social elegida)', 'Otra'],
    origenes: ['Sitio web', 'Redes sociales', 'Referido de afiliado', 'Llamada entrante', 'WhatsApp', 'Asesor en calle', 'Empresa / convenio', 'Evento', 'Otro'],
    tiposActividad: ['Llamada', 'WhatsApp', 'Email', 'Reunión', 'Cotización', 'Nota'],
    motivosPerdida: ['Precio', 'Eligió otra prepaga', 'Cobertura insuficiente', 'Sin respuesta', 'Desistió', 'No califica', 'Otro'],
    motivosBaja: ['Precio', 'Pasó a otra prepaga', 'Derivó aportes a otra obra social', 'Mudanza', 'Insatisfacción con la cobertura', 'Falta de pago', 'Fallecimiento', 'Otro'],
    modalidadesConsultorio: [
      { id: 'mensual', nombre: 'Alquiler fijo mensual' },
      { id: 'modulo', nombre: 'Por módulos (bloques de horas)' },
      { id: 'porcentaje', nombre: 'Porcentaje de lo facturado' }
    ],
    categoriasDoc: {
      personal: ['CV', 'DNI', 'CUIL', 'Título', 'Matrícula profesional', 'Contrato', 'Alta temprana', 'Estudio médico', 'Apto médico (preocupacional)', 'Seguro / ART', 'Constancia de domicilio', 'Otro'],
      ausencia: ['Certificado médico'],
      legal: ['Telegrama', 'Carta documento', 'Notificación firmada', 'Contrato firmado', 'Otro'],
      prestador: ['Contrato', 'Adenda', 'Habilitación', 'Planilla de valores', 'Constancia de CUIT', 'Constancia de IIBB', 'Seguro de mala praxis', 'Constancia de CBU', 'Acta de auditoría', 'Carta documento', 'Telegrama', 'Nota', 'Factura', 'Detalle de facturación', 'Otro'],
      gasto: ['Factura', 'Comprobante de pago', 'Otro'],
      afiliado: ['DNI', 'Declaración jurada de salud', 'Solicitud de ingreso', 'Otro'],
      profesional: ['Contrato', 'Matrícula', 'Seguro de mala praxis', 'Otro'],
      empresa: ['Estatuto', 'Habilitación', 'Inscripción en la SSS', 'Constancia de CUIT', 'Otro']
    }
  };

  function configuracionInicial() {
    return {
      empresa: {
        nombre: 'Mi empresa de salud',
        razonSocial: '',
        cuit: '',
        condicionIva: 'Responsable Inscripto',
        iibb: '',
        rnemp: '',
        domicilio: '',
        email: '',
        telefono: '',
        art: '',
        artPoliza: '',
        artTelefono: '',
        emergencias: '',
        emergenciasTelefono: ''
      },
      unidades: UNIDADES.map((u) => Object.assign({}, u)),
      categorias: CATEGORIAS.map((c) => Object.assign({ presupuesto: 0 }, c)),
      haberes: {
        jubilacion: 11,
        ley19032: 3,
        obraSocial: 3,
        sindicato: 2,
        contribuciones: 18,
        contribucionesOS: 6,
        art: 2.5,
        diaPago: 4,
        diaVencimientoF931: 10
      },
      cobranza: { diaVencimiento: 10, ivaCuotas: 10.5, recargoMora: 3 },
      crm: { comisionPct: 8, metaCapitasMes: 40 },
      alertas: { diasMatricula: 60, diasVencimiento: 7, siniestralidadMax: 85, saldoMinimo: 0 },
      firmaMedica: { categorias: ['prestaciones', 'medicamentos', 'insumos', 'honorarios-medicos'] },
      credenciales: { vigenciaMeses: 12, avisoPrevioDias: 15, tokenMinutos: 5, qrSegundos: 30, canales: { email: true, whatsapp: true }, portal: '' }
    };
  }

  function baseVacia() {
    const db = { version: SCHEMA, meta: { rev: 0, creado: new Date().toISOString() }, config: configuracionInicial() };
    COLECCIONES.forEach((c) => (db[c] = []));
    return db;
  }

  /** Completa una base con colecciones o configuración faltantes (bases viejas o recortadas). */
  function completar(db) {
    const base = configuracionInicial();
    db.config = db.config || {};
    Object.keys(base).forEach((k) => {
      if (db.config[k] == null) db.config[k] = base[k];
      else if (!Array.isArray(base[k]) && typeof base[k] === 'object') db.config[k] = Object.assign({}, base[k], db.config[k]);
    });
    db.meta = Object.assign({ rev: 0 }, db.meta || {});
    return db;
  }

  return {
    SCHEMA,
    MODULOS,
    GENERALES,
    COLECCIONES,
    ENTIDADES_DOC,
    LEGAJO,
    AJUSTES_RRHH,
    DOC_SALUD,
    ROLES,
    AREAS_PRESTACIONAL,
    areaDe,
    areasDe,
    veArea,
    operaArea,
    directorioPrest,
    PADRON_GENERAL_ROLES,
    vePadronGeneral,
    veBuscadorValores,
    COMPARADOR_ROLES,
    veComparadorEmpresas,
    operaComparadorEmpresas,
    usaValidador,
    ETAPAS,
    LISTAS,
    moduloDe,
    rolDe,
    puede,
    puedeEscribir,
    firmaMedica,
    firmaAuditoria,
    firmaOverride,
    tieneFirma,
    fichaParaBroker,
    CON_LLAMADA,
    esTelefonica,
    veInformeTelefonico,
    visibleTelefonica,
    fichaParaTelefonica,
    telefonicaResumida,
    configTelefonicaPara,
    sinClaveArca,
    sinSecretosFicha,
    SOLO_SERVIDOR,
    PADRON_ROLES,
    vePadronArca,
    AFILIADOS_ROLES,
    veAfiliados,
    operaCredenciales,
    veCredenciales,
    editaLegajos,
    veSalud,
    esDocSalud,
    puedeAdjuntar,
    coleccionesDe,
    puedeVerDocumento,
    filtrar,
    configuracionInicial,
    baseVacia,
    completar
  };
});
