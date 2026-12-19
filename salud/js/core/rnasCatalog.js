/* ==========================================================================
   Sistema de Gestión en Salud · Catálogo de obras sociales (padrón RNAS)
   ---------------------------------------------------------------------------
   Solo datos (sin lógica): los usa el buscador de «Obra social actual» de la
   Ficha (js/core/rnas.js) en el navegador, el servidor y la demostración.
   · obrasSociales: agentes del seguro inscriptos en el RNAS (Registro Nacional
     de Agentes del Seguro de Salud, ex RNOS: Resolución SSS 232/2024), con el
     código de 6 dígitos, la sigla (vacía si no tiene una conocida) y el nombre
     oficial.
   · fueraDelRnas: obras sociales provinciales y de régimen propio, sin código
     RNAS: sus aportes no se traspasan con la opción de cambio.
   Para cargar el padrón oficial completo de la SSS (CSV o JSON) sin tocar
   código:   npm run importar-rnas -- ruta/al/padron.csv
   (reescribe este archivo: reemplaza obrasSociales y conserva fueraDelRnas).
   ========================================================================== */
(function (root, datos) {
  if (typeof module === 'object' && module.exports) module.exports = datos;
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.rnasCatalog = datos;
  }
})(typeof self !== 'undefined' ? self : this, {
  "actualizado": "2026-12-19",
  "fuente": "Superintendencia de Servicios de Salud: listados oficiales de agentes del seguro publicados en argentina.gob.ar (resoluciones de distribución de fondos 1360/2020, 1188/2020 y 464/2020) y Boletín Oficial (OSDE, R.N.A.S. 4-0080-0, 2025). Muestra de las principales; el padrón completo se importa con npm run importar-rnas.",
  "obrasSociales": [
    {"codigo":"000901","sigla":"OSSEG","nombre":"Obra Social de la Actividad de Seguros, Reaseguros, Capitalización y Ahorro y Préstamo para la Vivienda"},
    {"codigo":"001102","sigla":"OSPLAD","nombre":"Obra Social para la Actividad Docente"},
    {"codigo":"001300","sigla":"OSFE","nombre":"Obra Social Ferroviaria"},
    {"codigo":"100502","sigla":"OSPA","nombre":"Obra Social del Personal Aeronáutico"},
    {"codigo":"101208","sigla":"OSPIA","nombre":"Obra Social del Personal de la Industria de la Alimentación"},
    {"codigo":"103204","sigla":"","nombre":"Obra Social de Conductores Camioneros y Personal del Transporte Automotor de Cargas"},
    {"codigo":"104306","sigla":"OSPACA","nombre":"Obra Social del Personal de la Actividad Cervecera y Afines"},
    {"codigo":"105408","sigla":"OSPECON","nombre":"Obra Social del Personal de la Construcción"},
    {"codigo":"105804","sigla":"OSCHOCA","nombre":"Obra Social de Choferes de Camiones"},
    {"codigo":"106005","sigla":"OSPEDYC","nombre":"Obra Social del Personal de Entidades Deportivas y Civiles"},
    {"codigo":"106302","sigla":"OSDOP","nombre":"Obra Social de Docentes Particulares"},
    {"codigo":"106401","sigla":"OSPERYHRA","nombre":"Obra Social del Personal de Edificios de Renta y Horizontal de la República Argentina"},
    {"codigo":"106500","sigla":"OSPERYH","nombre":"Obra Social del Personal de Edificios de Renta y Horizontal de la Ciudad Autónoma de Buenos Aires y Gran Buenos Aires"},
    {"codigo":"106807","sigla":"","nombre":"Obra Social del Personal de la Enseñanza Privada"},
    {"codigo":"107404","sigla":"","nombre":"Obra Social del Personal de Farmacia"},
    {"codigo":"108803","sigla":"OSUTHGRA","nombre":"Obra Social del Personal del Turismo, Hotelero y Gastronómico de la Unión de Trabajadores del Turismo, Hoteleros y Gastronómicos de la República Argentina"},
    {"codigo":"109004","sigla":"","nombre":"Obra Social del Personal Gráfico"},
    {"codigo":"110503","sigla":"","nombre":"Obra Social del Personal de la Industria Lechera"},
    {"codigo":"110701","sigla":"OSFATLYF","nombre":"Obra Social de la Federación Argentina de Trabajadores de Luz y Fuerza"},
    {"codigo":"110800","sigla":"OSTEE","nombre":"Obra Social de los Trabajadores de las Empresas de Electricidad"},
    {"codigo":"111209","sigla":"OSPM","nombre":"Obra Social del Personal de Maestranza"},
    {"codigo":"111902","sigla":"OSMATA","nombre":"Obra Social del Sindicato de Mecánicos y Afines del Transporte Automotor"},
    {"codigo":"112103","sigla":"OSUOMRA","nombre":"Obra Social de la Unión Obrera Metalúrgica de la República Argentina"},
    {"codigo":"112400","sigla":"","nombre":"Obra Social de la Actividad Minera"},
    {"codigo":"113809","sigla":"","nombre":"Obra Social de Comisarios Navales"},
    {"codigo":"113908","sigla":"","nombre":"Obra Social del Personal de Panaderías"},
    {"codigo":"115300","sigla":"OSPE","nombre":"Obra Social de Petroleros"},
    {"codigo":"115409","sigla":"","nombre":"Obra Social del Petróleo y Gas Privado"},
    {"codigo":"116006","sigla":"OSPIP","nombre":"Obra Social del Personal de la Industria del Plástico"},
    {"codigo":"117207","sigla":"","nombre":"Obra Social del Personal de Prensa de la República Argentina"},
    {"codigo":"118705","sigla":"","nombre":"Obra Social del Personal de Industrias Químicas y Petroquímicas"},
    {"codigo":"119302","sigla":"OSPRERA","nombre":"Obra Social del Personal Rural y Estibadores de la República Argentina"},
    {"codigo":"119500","sigla":"OSPSA","nombre":"Obra Social del Personal de la Sanidad Argentina"},
    {"codigo":"120702","sigla":"","nombre":"Obra Social del Personal de las Telecomunicaciones de la República Argentina"},
    {"codigo":"120900","sigla":"","nombre":"Obra Social del Personal de Televisión"},
    {"codigo":"121002","sigla":"OSPIT","nombre":"Obra Social del Personal de la Industria Textil"},
    {"codigo":"121606","sigla":"OSCTCP","nombre":"Obra Social Conductores de Transporte Colectivo de Pasajeros"},
    {"codigo":"122104","sigla":"ANDAR","nombre":"Obra Social de Viajantes Vendedores de la República Argentina (ANDAR)"},
    {"codigo":"125509","sigla":"OSFATUN","nombre":"Obra Social de la Federación Argentina del Trabajador de las Universidades Nacionales"},
    {"codigo":"125707","sigla":"","nombre":"Obra Social Unión Personal de la Unión del Personal Civil de la Nación"},
    {"codigo":"126106","sigla":"","nombre":"Obra Social para los Trabajadores de la Educación Privada"},
    {"codigo":"126205","sigla":"OSECAC","nombre":"Obra Social de los Empleados de Comercio y Actividades Civiles"},
    {"codigo":"126304","sigla":"","nombre":"Obra Social Servicios Sociales Bancarios"},
    {"codigo":"127901","sigla":"","nombre":"Obra Social de Petroleros Privados"},
    {"codigo":"400800","sigla":"OSDE","nombre":"Organización de Servicios Directos Empresarios"},
    {"codigo":"400909","sigla":"ASE","nombre":"Obra Social del Personal de Dirección Acción Social de Empresarios (A.S.E.)"},
    {"codigo":"401704","sigla":"OSDEPYM","nombre":"Obra Social de Empresarios, Profesionales y Monotributistas"},
    {"codigo":"401803","sigla":"AMPAR","nombre":"Obra Social Asociación Mutual del Personal de Philips Argentina (AMPAR)"},
    {"codigo":"402509","sigla":"","nombre":"Obra Social YPF"},
    {"codigo":"402707","sigla":"OSDO","nombre":"Obra Social de Dirección OSDO"}
  ],
  "fueraDelRnas": [
    {"codigo":"","sigla":"IOMA","nombre":"Instituto de Obra Médico Asistencial","ambito":"Provincia de Buenos Aires"},
    {"codigo":"","sigla":"PAMI","nombre":"Instituto Nacional de Servicios Sociales para Jubilados y Pensionados (INSSJP)","ambito":"Jubilados y pensionados nacionales (Ley 19.032)"},
    {"codigo":"","sigla":"IOSFA","nombre":"Instituto de Obra Social de las Fuerzas Armadas y de Seguridad","ambito":"Fuerzas Armadas y de Seguridad (régimen propio)"},
    {"codigo":"","sigla":"OSPJN","nombre":"Obra Social del Poder Judicial de la Nación","ambito":"Poder Judicial de la Nación (régimen propio)"},
    {"codigo":"","sigla":"APROSS","nombre":"Administración Provincial del Seguro de Salud","ambito":"Provincia de Córdoba"},
    {"codigo":"","sigla":"IAPOS","nombre":"Instituto Autárquico Provincial de Obra Social","ambito":"Provincia de Santa Fe"},
    {"codigo":"","sigla":"OSEP","nombre":"Obra Social de Empleados Públicos","ambito":"Provincia de Mendoza"}
  ]
});
