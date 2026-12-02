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
      colecciones: ['cuentas', 'movimientos', 'gastos', 'ventas', 'proveedores', 'recurrentes']
    },
    personal: {
      nombre: 'Personal y haberes',
      colecciones: ['personal', 'recibos']
    },
    comercial: {
      nombre: 'Comercial, CRM y afiliados',
      colecciones: ['oportunidades', 'afiliados', 'planes', 'profesionales', 'consultorios']
    }
  };
  const GENERALES = ['tareas', 'documentos'];
  const COLECCIONES = Object.keys(MODULOS).reduce((acc, m) => acc.concat(MODULOS[m].colecciones), []).concat(GENERALES);

  const moduloDe = (col) => Object.keys(MODULOS).find((m) => MODULOS[m].colecciones.includes(col)) || null;

  /** Entidad a la que se adjunta un documento → módulo que da permiso para verlo. */
  const ENTIDADES_DOC = {
    personal: 'personal',
    recibo: 'personal',
    gasto: 'finanzas',
    movimiento: 'finanzas',
    proveedor: 'finanzas',
    venta: 'finanzas',
    afiliado: 'comercial',
    profesional: 'comercial',
    oportunidad: 'comercial',
    empresa: null // documentación general: la ven todos los roles con acceso
  };

  /* ---------- Roles ---------- */
  const ROLES = {
    admin: {
      nombre: 'Dirección y administración',
      descripcion: 'Acceso total: finanzas, personal, comercial, usuarios y configuración.',
      modulos: ['finanzas', 'personal', 'comercial'],
      escritura: true,
      configuracion: true
    },
    contable: {
      nombre: 'Contabilidad y finanzas',
      descripcion: 'Finanzas, liquidación de haberes y comercial. No administra usuarios.',
      modulos: ['finanzas', 'personal', 'comercial'],
      escritura: true,
      configuracion: false
    },
    rrhh: {
      nombre: 'Recursos humanos',
      descripcion: 'Legajos del personal, recibos de haberes y licencias.',
      modulos: ['personal'],
      escritura: true,
      configuracion: false
    },
    comercial: {
      nombre: 'Comercial y ventas',
      descripcion: 'CRM, afiliados, planes y consultorios. No ve finanzas ni personal.',
      modulos: ['comercial'],
      escritura: true,
      configuracion: false
    },
    consulta: {
      nombre: 'Solo lectura',
      descripcion: 'Ve finanzas y comercial sin poder modificar. No ve datos del personal.',
      modulos: ['finanzas', 'comercial'],
      escritura: false,
      configuracion: false
    }
  };

  const rolDe = (rol) => ROLES[rol] || null;
  const puede = (rol, modulo) => {
    const r = rolDe(rol);
    return !!r && (modulo == null || r.modulos.includes(modulo));
  };
  const puedeEscribir = (rol, col) => {
    const r = rolDe(rol);
    if (!r || !r.escritura) return false;
    if (GENERALES.includes(col)) return true;
    const m = moduloDe(col);
    return !!m && r.modulos.includes(m);
  };
  const coleccionesDe = (rol) => COLECCIONES.filter((c) => GENERALES.includes(c) || puede(rol, moduloDe(c)));
  const puedeVerDocumento = (rol, doc) => {
    if (!doc) return false;
    const m = ENTIDADES_DOC[doc.entidad];
    return m === undefined ? rol === 'admin' : m === null ? !!rolDe(rol) : puede(rol, m);
  };

  /** Copia de la base con solo lo que el rol puede ver. */
  function filtrar(db, rol) {
    const out = { version: db.version, meta: db.meta, config: db.config };
    coleccionesDe(rol).forEach((c) => {
      const list = Array.isArray(db[c]) ? db[c] : [];
      out[c] = c === 'documentos' ? list.filter((d) => puedeVerDocumento(rol, d)) : list;
    });
    return out;
  }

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
    tiposLicencia: ['Vacaciones', 'Enfermedad', 'Examen', 'Matrimonio', 'Nacimiento', 'Fallecimiento de familiar', 'Maternidad', 'Sin goce de haberes', 'Otra'],
    tiposNovedad: ['Alta', 'Aumento', 'Cambio de puesto', 'Cambio de modalidad', 'Capacitación', 'Reconocimiento', 'Apercibimiento', 'Suspensión', 'Baja', 'Otra'],
    vinculos: ['Cónyuge', 'Conviviente', 'Hijo/a', 'Padre', 'Madre', 'Otro'],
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
      personal: ['DNI', 'CUIL', 'Título', 'Matrícula profesional', 'Contrato', 'Alta temprana', 'Certificado médico', 'Seguro / ART', 'CV', 'Otro'],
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
        telefono: ''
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
      alertas: { diasMatricula: 60, diasVencimiento: 7, siniestralidadMax: 85, saldoMinimo: 0 }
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
    ROLES,
    ETAPAS,
    LISTAS,
    moduloDe,
    rolDe,
    puede,
    puedeEscribir,
    coleccionesDe,
    puedeVerDocumento,
    filtrar,
    configuracionInicial,
    baseVacia,
    completar
  };
});
