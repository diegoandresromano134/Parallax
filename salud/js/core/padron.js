/* ==========================================================================
   Sistema de Gestión en Salud · Afiliados: importador de altas y bajas (ARCA / SSS)
   ---------------------------------------------------------------------------
   Lee el padrón de altas y bajas que informan ARCA o la Superintendencia de
   Servicios de Salud y lo cruza con el Padrón de Afiliados y las Fichas
   aprobadas antes de aplicar nada:
   · Archivos: TXT (separado por «;», «|» o tabulación, o de ancho fijo), CSV
     y Excel (.xlsx y .xls). El formato se reconoce por el contenido, no por
     la extensión: un .xls que en realidad es texto o una tabla HTML también
     se lee.
   · Columnas: por el encabezado (con sus nombres habituales) o, si no hay
     encabezado, por el contenido (CUIL válido, DNI, fechas, montos, A/B...).
     El ancho fijo usa un diseño de registro (DISENOS) que se puede ajustar
     sin tocar código desde config.padron.disenos.
   · Cruce por CUIL (y si no hay, por DNI): altas nuevas (con Ficha aprobada,
     sin ficha previa o reingresos), bajas con su motivo, los que continúan
     (con cambio de aporte o sin cambios) y los registros con error, que se
     muestran aparte y no frenan el resto del lote.
   · Resumen: variación neta del padrón, aportes del lote, aporte promedio
     per cápita y alerta de los afiliados PMO por debajo del aporte mínimo.
   · Aplicar: altas → Activo con la fecha del período; bajas → Baja con fecha,
     motivo y «Pendiente baja de credencial»; los que continúan actualizan su
     último aporte. El lote queda en el historial (importacionesPadron).
   Sirve en el navegador (SALUD.padron: vista previa y demostración) y en el
   servidor (require: el servidor vuelve a leer el archivo y aplica el lote).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('zlib'), require('./calculos.js'), require('./ventas.js'), require('./modelo.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.padron = factory(null, root.SALUD.calculos, root.SALUD.ventas, root.SALUD.modelo);
  }
})(typeof self !== 'undefined' ? self : this, function (zlib, calc, V, modelo) {
  'use strict';

  const fechas = calc.fechas;
  const L = (db, c) => (db && Array.isArray(db[c]) ? db[c] : []);
  const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const r2 = (n) => Math.round(num(n) * 100) / 100;
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const falla = (status, message) => Object.assign(new Error(message), { status });
  const pesos = (n) => `$ ${Math.round(num(n)).toLocaleString('es-AR')}`;
  const fmt = (iso) => { const p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ''; };
  const minuscula = (s) => { const t = String(s || ''); return t.charAt(0).toLowerCase() + t.slice(1); };
  const etiquetaPeriodo = (p) => (/^\d{4}-\d{2}$/.test(String(p || '')) ? fechas.etiqueta(p) : String(p || ''));

  /* ---------- Reglas generales ---------- */
  const TIPOS = [
    { id: 'consolidado', nombre: 'Altas y Bajas (Consolidado)' },
    { id: 'altas', nombre: 'Solo Altas' },
    { id: 'bajas', nombre: 'Solo Bajas' }
  ];
  const tipoPorId = (id) => TIPOS.find((t) => t.id === id) || null;
  /** Hasta 15 MB por archivo y 50.000 registros por lote; el detalle guardado del lote, hasta 2.000 filas. */
  const MAX_BYTES = 15 * 1024 * 1024;
  const MAX_REGISTROS = 50000;
  const DETALLE_MAX = 2000;
  /** Opera Dirección y administración; Comercial y ventas y Prestacional lo ven en modo consulta (la regla está en modelo.js). */
  const ROLES_PADRON = (modelo && modelo.PADRON_ROLES) || { operan: ['admin'], consultan: ['comercial', 'prestaciones'] };
  const ROLES_OPERAN = ROLES_PADRON.operan;
  const ROLES_CONSULTAN = ROLES_PADRON.consultan;
  const puedeImportar = (rol) => ROLES_OPERAN.includes(rol);
  const veImportador = (rol) => ROLES_OPERAN.includes(rol) || ROLES_CONSULTAN.includes(rol);
  const UNIDADES = V.UNIDADES;
  const nombreUnidad = (u) => (UNIDADES[V.idUnidad(u)] || { nombre: String(u || '') }).nombre;

  /* ---------- Diseño de registro de ancho fijo ---------- */
  /**
   * Diseño de ejemplo (posiciones desde 1). No es un diseño oficial: cada unidad puede cargar el suyo en
   * config.padron.disenos con la misma forma, sin tocar código. «decimales»: el monto viene sin coma
   * (000001705000 = 17.050,00). «formato»: AAAAMMDD o AAAAMM.
   */
  const DISENOS = [{
    id: 'arca-sss-114',
    nombre: 'Altas y bajas ARCA/SSS · ancho fijo de 114 caracteres',
    largo: 114,
    campos: [
      { campo: 'cuil', desde: 1, largo: 11 },
      { campo: 'tipoDoc', desde: 12, largo: 2 },
      { campo: 'dni', desde: 14, largo: 8 },
      { campo: 'apellidoNombre', desde: 22, largo: 40 },
      { campo: 'sexo', desde: 62, largo: 1 },
      { campo: 'nacimiento', desde: 63, largo: 8, formato: 'AAAAMMDD' },
      { campo: 'parentesco', desde: 71, largo: 2 },
      { campo: 'cuitEmpleador', desde: 73, largo: 11 },
      { campo: 'movimiento', desde: 84, largo: 1 },
      { campo: 'fecha', desde: 85, largo: 8, formato: 'AAAAMMDD' },
      { campo: 'motivo', desde: 93, largo: 2 },
      { campo: 'aporte', desde: 95, largo: 12, decimales: 2 },
      { campo: 'capitas', desde: 107, largo: 2 },
      { campo: 'periodo', desde: 109, largo: 6, formato: 'AAAAMM' }
    ]
  }];

  /* ---------- Columnas: nombres habituales de los encabezados (sin tildes, en minúsculas) ---------- */
  const CAMPOS = {
    cuil: ['cuil', 'cuit', 'cuil afiliado', 'cuil beneficiario', 'cuil trabajador', 'cuil empleado', 'cuil del afiliado', 'cuit afiliado', 'nro cuil', 'numero cuil', 'numero de cuil', 'n cuil', 'cuil cuit', 'cuit cuil', 'c u i l'],
    cuilTitular: ['cuil titular', 'cuil del titular', 'titular cuil', 'cuit titular'],
    cuitEmpleador: ['cuit empleador', 'cuit del empleador', 'cuit empresa', 'empleador cuit', 'cuit emp', 'cuit de la empresa', 'empleador'],
    tipoDoc: ['tipo doc', 'tipo documento', 'tipo de documento', 'tipodoc', 'td'],
    dni: ['dni', 'documento', 'nro documento', 'numero documento', 'numero de documento', 'nro doc', 'nro de documento', 'n documento', 'num doc', 'nrodoc', 'doc'],
    apellidoNombre: ['apellido y nombre', 'apellido y nombres', 'apellidos y nombres', 'nombre y apellido', 'nombres y apellidos', 'nombre completo', 'apenom', 'ape nom', 'beneficiario', 'afiliado', 'titular', 'razon social', 'denominacion'],
    apellido: ['apellido', 'apellidos'],
    nombre: ['nombre', 'nombres'],
    sexo: ['sexo', 'genero', 'sex'],
    nacimiento: ['fecha nacimiento', 'fecha de nacimiento', 'f nacimiento', 'nacimiento', 'fec nac', 'fnac', 'fecha nac', 'f nac'],
    parentesco: ['parentesco', 'vinculo', 'cod parentesco', 'codigo parentesco', 'codigo de parentesco', 'relacion'],
    movimiento: ['movimiento', 'tipo movimiento', 'tipo de movimiento', 'mov', 'novedad', 'tipo novedad', 'tipo de novedad', 'alta baja', 'alta o baja', 'operacion', 'tipo mov', 'tipo', 'estado'],
    fecha: ['fecha', 'fecha movimiento', 'fecha de movimiento', 'fecha novedad', 'fecha de novedad', 'vigencia', 'fecha vigencia', 'fecha de vigencia', 'fecha efectiva'],
    fechaAlta: ['fecha alta', 'fecha de alta', 'f alta', 'alta fecha', 'vigencia desde', 'desde', 'fec alta'],
    fechaBaja: ['fecha baja', 'fecha de baja', 'f baja', 'baja fecha', 'vigencia hasta', 'hasta', 'fec baja'],
    motivo: ['motivo', 'motivo baja', 'motivo de baja', 'cod motivo', 'codigo motivo', 'codigo de motivo', 'causa', 'causa baja', 'causa de baja', 'motivo movimiento', 'observacion', 'observaciones'],
    aporte: ['aporte', 'aportes', 'importe', 'monto', 'aporte informado', 'aporte os', 'aporte obra social', 'importe aporte', 'aporte total', 'monto aporte', 'aporte mensual', 'aporte personal', 'total aportes'],
    contribucion: ['contribucion', 'contribuciones', 'contribucion patronal', 'contrib', 'aporte patronal', 'importe contribucion', 'monto contribucion'],
    capitas: ['capitas', 'cantidad capitas', 'cant capitas', 'cantidad de capitas', 'integrantes', 'cantidad integrantes', 'cant integrantes', 'grupo familiar', 'capita'],
    periodo: ['periodo', 'periodo devengado', 'periodo informado', 'mes', 'per', 'mes periodo'],
    domicilio: ['domicilio', 'direccion', 'calle'],
    localidad: ['localidad', 'ciudad'],
    provincia: ['provincia', 'jurisdiccion', 'prov'],
    codigoPostal: ['codigo postal', 'cod postal', 'cp'],
    telefono: ['telefono', 'tel', 'celular'],
    email: ['email', 'e mail', 'correo', 'mail', 'correo electronico']
  };
  const NOMBRE_CAMPO = {
    cuil: 'CUIL', cuilTitular: 'CUIL del titular', cuitEmpleador: 'CUIT del empleador', tipoDoc: 'Tipo de documento', dni: 'DNI', apellidoNombre: 'Apellido y nombre', apellido: 'Apellido', nombre: 'Nombre',
    sexo: 'Sexo', nacimiento: 'Fecha de nacimiento', parentesco: 'Parentesco', movimiento: 'Movimiento (alta/baja)', fecha: 'Fecha', fechaAlta: 'Fecha de alta', fechaBaja: 'Fecha de baja', motivo: 'Motivo',
    aporte: 'Aporte', contribucion: 'Contribución', capitas: 'Cápitas', periodo: 'Período', domicilio: 'Domicilio', localidad: 'Localidad', provincia: 'Provincia', codigoPostal: 'Código postal', telefono: 'Teléfono', email: 'Email'
  };
  const nombreCampo = (c) => NOMBRE_CAMPO[c] || c;

  /* ---------- Motivos de baja ---------- */
  const MOTIVOS_BAJA = [
    { id: 'cambio_os', nombre: 'Cambio de obra social', codigos: ['1', 'os', 'co', 'op'], claves: ['obra social', 'opcion', 'traspaso', 'derivacion', 'cambio de os', 'otra os', 'otra obra', 'cambio'] },
    { id: 'cese', nombre: 'Cese laboral', codigos: ['2', 'cl'], claves: ['cese', 'despido', 'renuncia', 'fin de contrato', 'desvinculacion', 'extincion', 'baja laboral', 'relacion laboral'] },
    { id: 'voluntaria', nombre: 'Baja voluntaria', codigos: ['3', 'bv'], claves: ['voluntaria', 'a pedido', 'pedido', 'solicitud'] },
    { id: 'fallecimiento', nombre: 'Fallecimiento', codigos: ['4'], claves: ['fallec', 'defuncion', 'deceso'] },
    { id: 'jubilacion', nombre: 'Jubilación', codigos: ['5'], claves: ['jubil', 'retiro', 'pension'] },
    { id: 'falta_aportes', nombre: 'Falta de aportes', codigos: ['6'], claves: ['falta de aporte', 'sin aporte', 'mora', 'aportes'] },
    { id: 'otro', nombre: 'Otro motivo', codigos: ['9', '99'], claves: ['otro', 'otros', 'otra'] }
  ];
  const SIN_MOTIVO = { id: 'sin_motivo', nombre: 'Sin motivo informado' };
  /** Código («02») o texto («Cese laboral», «DESPIDO») → motivo del catálogo. */
  function motivoDe(x) {
    const s = norm(x);
    if (!s || /^0+$/.test(s)) return SIN_MOTIVO;
    const cod = /^\d+$/.test(s) ? String(Number(s)) : s;
    const m = MOTIVOS_BAJA.find((y) => y.codigos.includes(cod)) || MOTIVOS_BAJA.find((y) => y.claves.some((c) => s.indexOf(c) >= 0));
    const base = m || MOTIVOS_BAJA[MOTIVOS_BAJA.length - 1];
    return { id: base.id, nombre: base.nombre, textoArchivo: !m || base.id === 'otro' ? String(x).trim().slice(0, 80) : '' };
  }

  /* ---------- Errores (registros que no se aplican) ---------- */
  const ERRORES = {
    cuil: 'CUIL inválido', dni: 'DNI inválido o distinto del CUIL', columna: 'Columna faltante', duplicado: 'Duplicado en el archivo', movimiento: 'Movimiento desconocido', aporte: 'Aporte inválido',
    tipo: 'No corresponde al tipo de padrón', noEsta: 'Baja de alguien que no está en el padrón', otraUnidad: 'Activo en otra unidad', cautelar: 'Medida cautelar', listaNegra: 'Lista negra',
    fichaEnCurso: 'Ficha en curso', fichaSinAlta: 'Ficha aprobada sin alta', sinPlan: 'Sin plan PMO de la unidad', familiar: 'Familiar (se gestiona a mano)'
  };

  /* ======================================================================
     Lectura de bytes y texto
     ====================================================================== */
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const i32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
  const f64 = (b, o) => new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);
  const aBytes = (x) => {
    if (x instanceof Uint8Array) return x;
    if (typeof ArrayBuffer !== 'undefined' && x instanceof ArrayBuffer) return new Uint8Array(x);
    if (typeof x === 'string' && typeof TextEncoder !== 'undefined') return new TextEncoder().encode(x);
    return new Uint8Array(0);
  };
  const desdeCodigos = (cods) => { let s = ''; for (let i = 0; i < cods.length; i += 8192) s += String.fromCharCode.apply(null, cods.slice(i, i + 8192)); return s; };
  /** Windows-1252: los caracteres 0x80–0x9F que no son Latin-1. */
  const CP1252 = { 128: 8364, 130: 8218, 131: 402, 132: 8222, 133: 8230, 134: 8224, 135: 8225, 136: 710, 137: 8240, 138: 352, 139: 8249, 140: 338, 142: 381, 145: 8216, 146: 8217, 147: 8220, 148: 8221, 149: 8226, 150: 8211, 151: 8212, 152: 732, 153: 8482, 154: 353, 155: 8250, 156: 339, 158: 382, 159: 376 };
  function latin1(b) { const cods = new Array(b.length); for (let i = 0; i < b.length; i++) cods[i] = CP1252[b[i]] || b[i]; return desdeCodigos(cods); }
  function utf16(b, le) { const cods = []; for (let i = 0; i + 1 < b.length; i += 2) cods.push(le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]); return desdeCodigos(cods); }
  function utf8Estricto(b) { if (typeof TextDecoder === 'undefined') return null; try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return null; } }
  const desdeUtf8 = (b) => (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8').decode(b) : latin1(b));
  /** Texto del archivo: UTF-8 (con o sin BOM), UTF-16 con BOM o, si no es UTF-8, Windows-1252 (el de los sistemas viejos). */
  function decodificar(b) {
    if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { texto: utf16(b.subarray(2), true), codificacion: 'UTF-16' };
    if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { texto: utf16(b.subarray(2), false), codificacion: 'UTF-16' };
    const sinBom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
    const u = utf8Estricto(sinBom);
    return u != null ? { texto: u, codificacion: 'UTF-8' } : { texto: latin1(sinBom), codificacion: 'Windows-1252' };
  }
  const esZip = (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;
  const esCfb = (b) => b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && b[4] === 0xa1 && b[5] === 0xb1 && b[6] === 0x1a && b[7] === 0xe1;
  const demasiados = () => falla(413, `El archivo tiene más de ${MAX_REGISTROS.toLocaleString('es-AR')} registros: partilo por unidad o por período.`);

  /**
   * Lee el archivo y devuelve sus tablas: { formato, detalle, hojas: [{ nombre, filas: [{ linea, celdas }], movimiento, diseno }] }.
   * Es asíncrona porque en el navegador el Excel se descomprime con DecompressionStream.
   */
  async function leerArchivo(datos, nombre, opciones) {
    const b = aBytes(datos);
    if (!b.length) throw falla(400, 'El archivo está vacío.');
    if (b.length > MAX_BYTES) throw falla(413, `El archivo pesa más de ${MAX_BYTES / 1048576} MB: partilo por unidad o por período, o exportalo como CSV.`);
    if (esZip(b)) return leerXlsx(b);
    if (esCfb(b)) return leerXls(b);
    const t = decodificar(b);
    return leerTexto(t.texto, Object.assign({}, opciones || {}, { codificacion: t.codificacion }));
  }
  /** Texto ya decodificado: tabla HTML, XML de Excel 2003, separado por un delimitador o de ancho fijo. */
  function leerTexto(texto, opciones) {
    const o = opciones || {};
    const codificacion = o.codificacion || 'UTF-8';
    const inicio = String(texto || '').slice(0, 2000);
    if (/<table\b/i.test(texto) && /^\s*(<!doctype|<html|<table|<\?xml|<meta|<head|<body)/i.test(inicio)) return leerHtml(texto);
    if (/^\s*<\?xml/i.test(inicio) && /urn:schemas-microsoft-com:office:spreadsheet/i.test(texto)) return leerXml2003(texto);
    const lineas = String(texto || '').split(/\r\n|\n|\r/).map((l, i) => ({ l: l.replace(/\u0000/g, ''), linea: i + 1 })).filter((x) => x.l.trim());
    if (!lineas.length) throw falla(400, 'El archivo no tiene registros.');
    if (lineas.length > MAX_REGISTROS + 100) throw demasiados();
    const d = detectarDelimitador(lineas.map((x) => x.l));
    if (d) {
      const filas = partirDelimitado(texto, d).filter((f) => f.celdas.some((c) => String(c).trim()));
      return { formato: d === ',' ? 'csv' : 'txt', detalle: `${d === ',' ? 'CSV' : 'Texto'} separado por ${NOMBRE_DELIM[d]} · ${codificacion}`, codificacion, hojas: [{ nombre: '', filas }] };
    }
    return leerAnchoFijo(lineas, codificacion, o.disenos);
  }

  /* ---------- Texto separado por un delimitador ---------- */
  const DELIMS = [';', '|', '\t', ','];
  const NOMBRE_DELIM = { ';': 'punto y coma (;)', '|': 'barra vertical (|)', '\t': 'tabulación', ',': 'comas' };
  function contarFuera(l, d) { let n = 0, q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '"') q = !q; else if (c === d && !q) n++; } return n; }
  function detectarDelimitador(lineas) {
    const muestra = lineas.slice(0, 80);
    const largos = new Set(muestra.map((l) => l.replace(/\s+$/, '').length));
    let mejor = null;
    DELIMS.forEach((d, orden) => {
      const cuentas = muestra.map((l) => contarFuera(l, d));
      const freq = {};
      cuentas.forEach((c) => { if (c > 0) freq[c] = (freq[c] || 0) + 1; });
      let moda = 0, veces = 0;
      Object.keys(freq).forEach((k) => { if (freq[k] > veces || (freq[k] === veces && Number(k) > moda)) { veces = freq[k]; moda = Number(k); } });
      if (!moda || cuentas.filter((c) => c > 0).length < Math.ceil(muestra.length * 0.6)) return;
      // Una coma suelta en líneas del mismo largo con espacios de relleno es un «APELLIDO, NOMBRE» de ancho fijo
      if (d === ',' && moda < 2 && largos.size <= 2 && muestra.some((l) => /\S\s{2,}\S/.test(l))) return;
      const puntaje = (veces / muestra.length) * 100 + Math.min(moda, 40) - orden * 0.5;
      if (!mejor || puntaje > mejor.puntaje) mejor = { d, puntaje };
    });
    return mejor ? mejor.d : null;
  }
  /** CSV con comillas (RFC 4180): cada fila con la línea del archivo en la que empieza. */
  function partirDelimitado(texto, d) {
    const filas = [];
    let fila = [], campo = '', q = false, linea = 1, inicio = 1, i = 0;
    const n = texto.length;
    while (i < n) {
      const c = texto[i];
      if (q) {
        if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i += 2; continue; } q = false; i++; continue; }
        if (c === '\n') linea++;
        campo += c; i++; continue;
      }
      if (c === '"' && campo.trim() === '') { q = true; campo = ''; i++; continue; }
      if (c === d) { fila.push(campo); campo = ''; i++; continue; }
      if (c === '\r' || c === '\n') {
        fila.push(campo); filas.push({ linea: inicio, celdas: fila }); fila = []; campo = '';
        if (c === '\r' && texto[i + 1] === '\n') i++;
        i++; linea++; inicio = linea;
        if (filas.length > MAX_REGISTROS + 100) throw demasiados();
        continue;
      }
      campo += c; i++;
    }
    if (campo !== '' || fila.length) { fila.push(campo); filas.push({ linea: inicio, celdas: fila }); }
    return filas.map((f) => ({ linea: f.linea, celdas: f.celdas.map((x) => x.replace(/^\uFEFF/, '')) }));
  }

  /* ---------- Texto de ancho fijo ---------- */
  function disenoValido(dz) {
    if (!dz || typeof dz !== 'object' || !Array.isArray(dz.campos) || !dz.campos.length) return false;
    const largo = Number(dz.largo);
    if (!(largo >= 10 && largo <= 2000)) return false;
    return dz.campos.every((c) => c && CAMPOS[c.campo] && Number(c.desde) >= 1 && Number(c.largo) >= 1 && Number(c.desde) + Number(c.largo) - 1 <= largo) && dz.campos.some((c) => c.campo === 'cuil');
  }
  /** Los diseños propios (config.padron.disenos) primero; después los de fábrica. */
  const disenosDe = (db) => { const c = ((db && db.config) || {}).padron || {}; return (Array.isArray(c.disenos) ? c.disenos.filter(disenoValido) : []).concat(DISENOS); };
  function leerAnchoFijo(lineas, codificacion, disenos) {
    const lista = (Array.isArray(disenos) ? disenos.filter(disenoValido) : []).concat(DISENOS.filter((x) => !(disenos || []).some((y) => y && y.id === x.id)));
    for (let k = 0; k < lista.length; k++) {
      const dz = lista[k];
      const cuil = dz.campos.find((c) => c.campo === 'cuil');
      const cabe = (x) => x.l.replace(/\s+$/, '').length <= dz.largo;
      const hueco = (x) => x.l.substr(cuil.desde - 1, cuil.largo).trim();
      const ok = lineas.filter((x) => cabe(x) && /^\d{11}$/.test(hueco(x))).length;
      // Encaja: la línea entra en el diseño y donde va el CUIL hay un CUIL o nada (un registro sin CUIL es un error del lote, no de formato)
      const encaja = lineas.filter((x) => cabe(x) && /^(\d{11})?$/.test(hueco(x))).length;
      if (ok >= Math.max(1, Math.ceil(lineas.length * 0.7)) || (ok >= Math.max(1, Math.ceil(lineas.length * 0.5)) && encaja >= Math.ceil(lineas.length * 0.9))) {
        const filas = lineas.map((x) => ({ linea: x.linea, celdas: dz.campos.map((c) => x.l.substr(c.desde - 1, c.largo).trim()) }));
        return { formato: 'txt', detalle: `Texto de ancho fijo · ${dz.nombre} · ${codificacion}`, codificacion, diseno: dz.id, hojas: [{ nombre: '', filas, diseno: dz }] };
      }
    }
    // Sin un diseño conocido: columnas por los espacios que se repiten en todas las líneas
    const cols = columnasPorHuecos(lineas.map((x) => x.l));
    if (cols.length >= 2) return { formato: 'txt', detalle: `Texto de ancho fijo (columnas detectadas por los espacios) · ${codificacion}`, codificacion, hojas: [{ nombre: '', filas: lineas.map((x) => ({ linea: x.linea, celdas: cols.map((c) => x.l.slice(c[0], c[1]).trim()) })) }] };
    return { formato: 'txt', detalle: `Texto separado por espacios · ${codificacion}`, codificacion, hojas: [{ nombre: '', filas: lineas.map((x) => ({ linea: x.linea, celdas: x.l.trim().split(/\s{2,}/) })) }] };
  }
  function columnasPorHuecos(lineas) {
    const largo = lineas.reduce((m, l) => Math.max(m, l.length), 0);
    if (!largo || largo > 1000) return [];
    const umbral = lineas.length < 50 ? lineas.length : Math.ceil(lineas.length * 0.98);
    const blanco = new Array(largo).fill(0);
    lineas.forEach((l) => { for (let i = 0; i < largo; i++) if (i >= l.length || l[i] === ' ') blanco[i]++; });
    const cols = [];
    let ini = -1;
    for (let i = 0; i <= largo; i++) {
      const hueco = i === largo || blanco[i] >= umbral;
      if (!hueco && ini < 0) ini = i;
      else if (hueco && ini >= 0) { cols.push([ini, i]); ini = -1; }
    }
    return cols;
  }

  /* ---------- XML (Excel, HTML) ---------- */
  const ENTIDADES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };
  const desXml = (s) => String(s == null ? '' : s)
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      const v = ENTIDADES[e.toLowerCase()];
      return v != null ? v : m;
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  function atributo(attrs, nombre) {
    const esc = nombre.replace(/[:.]/g, (c) => `\\${c}`);
    const m = new RegExp(`(?:^|\\s)${esc}\\s*=\\s*"([^"]*)"`).exec(attrs) || new RegExp(`(?:^|\\s)${esc}\\s*=\\s*'([^']*)'`).exec(attrs);
    return m ? desXml(m[1]) : null;
  }
  function textoSi(xml) {
    const limpio = String(xml || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    let s = '';
    const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let m;
    while ((m = re.exec(limpio))) s += desXml(m[1]);
    return s;
  }
  /** Formatos de número que son fechas: los integrados de Excel y los propios con día o año. */
  const FECHAS_INTEGRADAS = [14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58];
  function esFormatoFecha(id, codigo) {
    if (FECHAS_INTEGRADAS.includes(Number(id))) return true;
    if (!codigo) return false;
    const c = String(codigo).replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
    return /[dy]/i.test(c);
  }
  function fechaDeSerie(n, en1904) {
    if (!Number.isFinite(n) || n <= 0 || n > 2958465) return '';
    const d = new Date(Math.round((n + (en1904 ? 1462 : 0)) * 86400000) + Date.UTC(1899, 11, 30));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  /** Una hoja que se llama «Altas» o «Bajas» define el movimiento de sus filas (si no traen columna propia). */
  const movimientoDeHoja = (n) => { const x = norm(n); const a = /\baltas?\b/.test(x), b = /\bbajas?\b/.test(x); return a && !b ? 'alta' : b && !a ? 'baja' : null; };
  const contarFilas = (hojas) => hojas.reduce((t, h) => t + h.filas.length, 0);

  /* ---------- Excel .xlsx (ZIP + XML) ---------- */
  function indiceZip(b) {
    let fin = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65558); i--) if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) { fin = i; break; }
    if (fin < 0) throw falla(400, 'El Excel está dañado o incompleto: guardalo de nuevo o exportalo como CSV.');
    const total = u16(b, fin + 10);
    let p = u32(b, fin + 16);
    const out = {};
    for (let k = 0; k < total && p + 46 <= b.length && u32(b, p) === 0x02014b50; k++) {
      const ln = u16(b, p + 28), le = u16(b, p + 30), lc = u16(b, p + 32);
      out[desdeUtf8(b.subarray(p + 46, p + 46 + ln))] = { metodo: u16(b, p + 10), comp: u32(b, p + 20), local: u32(b, p + 42) };
      p += 46 + ln + le + lc;
    }
    return out;
  }
  async function inflar(datos, metodo) {
    if (metodo === 0) return datos;
    if (metodo !== 8) throw falla(400, 'El Excel usa una compresión que no se puede leer: guardalo de nuevo como .xlsx o exportalo como CSV.');
    if (zlib) return new Uint8Array(zlib.inflateRawSync(datos));
    if (typeof DecompressionStream === 'undefined') throw falla(400, 'Este navegador no puede abrir archivos Excel: exportalo como CSV o TXT.');
    const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(flujo).arrayBuffer());
  }
  async function entradaZip(b, indice, nombre) {
    const e = indice[nombre];
    if (!e || e.local + 30 > b.length || u32(b, e.local) !== 0x04034b50) return null;
    const ini = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
    return desdeUtf8(await inflar(b.subarray(ini, ini + e.comp), e.metodo));
  }
  const columnaDe = (ref) => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (let i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64); return n - 1; };
  async function leerXlsx(b) {
    const ix = indiceZip(b);
    const wb = await entradaZip(b, ix, 'xl/workbook.xml');
    if (wb == null) throw falla(400, 'El archivo es un ZIP pero no una planilla de Excel (.xlsx): exportalo como .xlsx, CSV o TXT.');
    const rels = (await entradaZip(b, ix, 'xl/_rels/workbook.xml.rels')) || '';
    const destinos = {};
    let m;
    const reRel = /<Relationship\b([^>]*?)\/?>/g;
    while ((m = reRel.exec(rels))) { const id = atributo(m[1], 'Id'); const t = atributo(m[1], 'Target'); if (id && t) destinos[id] = t; }
    const en1904 = /<workbookPr\b[^>]*date1904\s*=\s*"(1|true)"/i.test(wb);
    const compartidas = [];
    const sst = await entradaZip(b, ix, 'xl/sharedStrings.xml');
    if (sst) { const re = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si\s*\/>/g; while ((m = re.exec(sst))) compartidas.push(m[1] ? textoSi(m[1]) : ''); }
    const estilos = (await entradaZip(b, ix, 'xl/styles.xml')) || '';
    const propios = {};
    const reFmt = /<numFmt\b([^>]*?)\/?>/g;
    while ((m = reFmt.exec(estilos))) propios[Number(atributo(m[1], 'numFmtId'))] = atributo(m[1], 'formatCode');
    const xfs = [];
    const bloque = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(estilos);
    if (bloque) { const reXf = /<xf\b([^>]*?)(\/>|>)/g; while ((m = reXf.exec(bloque[1]))) { const id = Number(atributo(m[1], 'numFmtId') || 0); xfs.push(esFormatoFecha(id, propios[id])); } }
    const hojas = [];
    const reHoja = /<sheet\b([^>]*?)\/?>/g;
    const lista = [];
    while ((m = reHoja.exec(wb))) lista.push(m[1]);
    for (let k = 0; k < lista.length; k++) {
      const nombre = atributo(lista[k], 'name') || `Hoja ${k + 1}`;
      const rid = atributo(lista[k], 'r:id');
      const destino = rid ? destinos[rid] : null;
      if (!destino) continue;
      const ruta = destino.charAt(0) === '/' ? destino.slice(1) : `xl/${destino.replace(/^\.\//, '')}`;
      const xml = await entradaZip(b, ix, ruta);
      if (!xml) continue;
      const filas = filasXlsx(xml, compartidas, xfs, en1904);
      if (filas.length) hojas.push({ nombre, filas, movimiento: movimientoDeHoja(nombre) });
      if (contarFilas(hojas) > MAX_REGISTROS + 100) throw demasiados();
    }
    if (!hojas.length) throw falla(400, 'El Excel no tiene datos en ninguna hoja.');
    return { formato: 'xlsx', detalle: `Excel (.xlsx) · ${hojas.length === 1 ? `hoja «${hojas[0].nombre}»` : `${hojas.length} hojas`}`, hojas };
  }
  function filasXlsx(xml, compartidas, xfs, en1904) {
    const datos = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
    if (!datos) return [];
    const filas = [];
    const reFila = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    let mf, sigFila = 1;
    while ((mf = reFila.exec(datos[1]))) {
      const r = Number(atributo(mf[1], 'r')) || sigFila;
      sigFila = r + 1;
      if (!mf[2]) continue;
      const celdas = [];
      const reCelda = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let mc, sigCol = 0;
      while ((mc = reCelda.exec(mf[2]))) {
        const ref = atributo(mc[1], 'r');
        let col = ref ? columnaDe(ref) : sigCol;
        if (col < 0) col = sigCol;
        sigCol = col + 1;
        if (col > 200) continue;
        const t = atributo(mc[1], 't') || 'n';
        const s = Number(atributo(mc[1], 's') || 0);
        const cuerpo = mc[2] || '';
        let v = '';
        if (t === 'inlineStr') v = textoSi(cuerpo);
        else {
          const mv = /<v>([\s\S]*?)<\/v>/.exec(cuerpo);
          const crudo = mv ? desXml(mv[1]) : '';
          if (t === 's') v = compartidas[Number(crudo)] != null ? compartidas[Number(crudo)] : '';
          else if (t === 'str' || t === 'd') v = crudo;
          else if (t === 'b') v = crudo === '1' ? 'VERDADERO' : 'FALSO';
          else if (t === 'e') v = '';
          else if (crudo !== '') { const n = Number(crudo); v = Number.isFinite(n) ? (xfs[s] ? fechaDeSerie(n, en1904) : n) : crudo; }
        }
        while (celdas.length < col) celdas.push('');
        celdas[col] = v;
      }
      if (celdas.some((c) => String(c).trim() !== '')) filas.push({ linea: r, celdas });
      if (filas.length > MAX_REGISTROS + 100) throw demasiados();
    }
    return filas;
  }

  /* ---------- Excel 97-2003 .xls (contenedor CFB + registros BIFF8) ---------- */
  function leerCfb(b) {
    if (b.length < 1024) throw falla(400, 'El Excel (.xls) está dañado o incompleto.');
    const tam = 1 << u16(b, 30);
    if (tam !== 512 && tam !== 4096) throw falla(400, 'El Excel (.xls) está dañado.');
    const tamMini = 1 << u16(b, 32);
    const nFat = u32(b, 44), dirInicio = u32(b, 48), corte = u32(b, 56) || 4096, miniInicio = u32(b, 60), nMini = u32(b, 64);
    let difatSig = u32(b, 68);
    const nDifat = u32(b, 72);
    const sector = (s) => (s + 1) * tam;
    const difat = [];
    for (let i = 0; i < 109 && difat.length < nFat; i++) difat.push(u32(b, 76 + i * 4));
    for (let k = 0; k < nDifat && difatSig < 0xfffffffa && difat.length < nFat; k++) {
      const o = sector(difatSig);
      if (o + tam > b.length) break;
      for (let i = 0; i < tam / 4 - 1 && difat.length < nFat; i++) difat.push(u32(b, o + i * 4));
      difatSig = u32(b, o + tam - 4);
    }
    const fat = [];
    difat.forEach((s) => { const o = sector(s); for (let i = 0; i < tam / 4; i++) fat.push(o + i * 4 + 4 <= b.length ? u32(b, o + i * 4) : 0xfffffffe); });
    const cadena = (ini, tabla) => { const out = []; const visto = new Set(); let s = ini; while (s < 0xfffffffa && s < tabla.length && !visto.has(s)) { visto.add(s); out.push(s); s = tabla[s]; } return out; };
    const unir = (sectores, fuente, tamS, base) => { const out = new Uint8Array(sectores.length * tamS); sectores.forEach((s, k) => { const ini = base(s); if (ini < fuente.length) out.set(fuente.subarray(ini, Math.min(ini + tamS, fuente.length)), k * tamS); }); return out; };
    const dir = unir(cadena(dirInicio, fat), b, tam, sector);
    const entradas = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const chars = Math.max(0, Math.min(32, u16(dir, o + 64) / 2 - 1));
      let nombre = '';
      for (let i = 0; i < chars; i++) nombre += String.fromCharCode(u16(dir, o + i * 2));
      entradas.push({ nombre, tipo: dir[o + 66], inicio: u32(dir, o + 116), tam: u32(dir, o + 120) });
    }
    const raiz = entradas.find((e) => e.tipo === 5);
    const miniFat = [];
    if (nMini && miniInicio < 0xfffffffa) { const mf = unir(cadena(miniInicio, fat), b, tam, sector); for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(u32(mf, i)); }
    const mini = raiz && raiz.inicio < 0xfffffffa ? unir(cadena(raiz.inicio, fat), b, tam, sector) : new Uint8Array(0);
    return {
      flujo(nombre) {
        const e = entradas.find((x) => x.tipo === 2 && x.nombre.toLowerCase() === nombre.toLowerCase());
        if (!e) return null;
        if (e.tam < corte) return unir(cadena(e.inicio, miniFat), mini, tamMini, (s) => s * tamMini).subarray(0, e.tam);
        return unir(cadena(e.inicio, fat), b, tam, sector).subarray(0, e.tam);
      }
    };
  }
  /** XLUnicodeString (largo de 2 bytes): texto y dónde termina. */
  function cadenaLarga(d, o) {
    const cch = u16(d, o);
    const fl = d[o + 2];
    let p = o + 3;
    const runs = fl & 8 ? u16(d, p) : 0;
    if (fl & 8) p += 2;
    const ext = fl & 4 ? u32(d, p) : 0;
    if (fl & 4) p += 4;
    const cods = [];
    for (let i = 0; i < cch && p < d.length; i++) { if (fl & 1) { cods.push(u16(d, p)); p += 2; } else { cods.push(d[p]); p++; } }
    return { texto: desdeCodigos(cods), fin: p + runs * 4 + ext };
  }
  /** ShortXLUnicodeString (largo de 1 byte): el nombre de la hoja. */
  function cadenaCorta(d, o) { const cch = d[o]; const fl = d[o + 1]; let p = o + 2; const cods = []; for (let i = 0; i < cch && p < d.length; i++) { if (fl & 1) { cods.push(u16(d, p)); p += 2; } else { cods.push(d[p]); p++; } } return desdeCodigos(cods); }
  /** Tabla de textos compartidos (SST), que puede seguir en registros CONTINUE. */
  function leerSst(segs) {
    let si = 0, p = 8;
    const total = u32(segs[0], 4);
    const out = [];
    const fin = () => si >= segs.length;
    const avanzar = () => { while (!fin() && p >= segs[si].length) { si++; p = 0; } };
    const byte = () => { avanzar(); return fin() ? 0 : segs[si][p++]; };
    const lee16 = () => byte() | (byte() << 8);
    const lee32 = () => (byte() | (byte() << 8) | (byte() << 16) | (byte() << 24)) >>> 0;
    const saltar = (n) => { let q = n; while (q > 0) { avanzar(); if (fin()) break; const k = Math.min(q, segs[si].length - p); p += k; q -= k; } };
    for (let k = 0; k < total && k < 2000000; k++) {
      avanzar();
      if (fin()) break;
      const cch = lee16();
      let fl = byte();
      const runs = fl & 8 ? lee16() : 0;
      const ext = fl & 4 ? lee32() : 0;
      const cods = [];
      let quedan = cch;
      while (quedan > 0 && !fin()) {
        if (p >= segs[si].length) { si++; p = 0; if (fin()) break; fl = segs[si][p++]; continue; }
        const ancho = fl & 1 ? 2 : 1;
        const n = Math.min(quedan, Math.floor((segs[si].length - p) / ancho));
        if (n <= 0) { p = segs[si].length; continue; }
        for (let j = 0; j < n; j++) { cods.push(ancho === 2 ? u16(segs[si], p) : segs[si][p]); p += ancho; }
        quedan -= n;
      }
      out.push(desdeCodigos(cods));
      saltar(runs * 4 + ext);
    }
    return out;
  }
  function rk(v) {
    let n;
    if (v & 2) n = v >> 2;
    else { const dv = new DataView(new ArrayBuffer(8)); dv.setInt32(0, 0, true); dv.setInt32(4, v & ~3, true); n = dv.getFloat64(0, true); }
    return v & 1 ? n / 100 : n;
  }
  function leerXls(b) {
    const cfb = leerCfb(b);
    const w = cfb.flujo('Workbook');
    if (!w) {
      if (cfb.flujo('EncryptedPackage')) throw falla(400, 'El Excel tiene contraseña: guardalo sin contraseña o exportalo como CSV.');
      if (cfb.flujo('Book')) throw falla(400, 'Es un Excel muy viejo (Excel 95 o anterior): abrilo y guardalo como .xlsx, o exportalo como CSV.');
      throw falla(400, 'El archivo .xls no es una planilla de Excel: exportalo como .xlsx, CSV o TXT.');
    }
    const recs = [];
    for (let p = 0; p + 4 <= w.length;) { const tipo = u16(w, p), largo = u16(w, p + 2); recs.push({ tipo, pos: p, d: w.subarray(p + 4, Math.min(w.length, p + 4 + largo)) }); p += 4 + largo; }
    const nombrePorPos = {};
    const nombres = [];
    let sst = [];
    const formatos = {};
    const xfFmt = [];
    let en1904 = false, enGlobales = false, actual = null, pendiente = null, celdas = 0;
    const hojas = [];
    const poner = (fila, col, valor, xf, numerico) => {
      if (!actual || col > 200) return;
      let v = valor;
      if (numerico) { const ifmt = xfFmt[xf]; v = ifmt != null && esFormatoFecha(ifmt, formatos[ifmt]) ? fechaDeSerie(valor, en1904) : valor; }
      (actual.celdas[fila] || (actual.celdas[fila] = []))[col] = v;
      if (++celdas > (MAX_REGISTROS + 100) * 40) throw demasiados();
    };
    for (let i = 0; i < recs.length; i++) {
      const tipo = recs[i].tipo, d = recs[i].d;
      if (tipo === 0x0809) { // BOF
        const sub = u16(d, 2);
        if (sub === 0x0005) { enGlobales = true; actual = null; }
        else if (sub === 0x0010) { actual = { nombre: nombrePorPos[recs[i].pos] != null ? nombrePorPos[recs[i].pos] : (nombres[hojas.length] || `Hoja ${hojas.length + 1}`), celdas: {} }; hojas.push(actual); }
        else actual = null; // gráficos y macros
      } else if (tipo === 0x000a) { enGlobales = false; actual = null; } // EOF
      else if (tipo === 0x002f && enGlobales) throw falla(400, 'El Excel tiene contraseña: guardalo sin contraseña o exportalo como CSV.');
      else if (tipo === 0x0022) en1904 = u16(d, 0) === 1; // DATEMODE
      else if (tipo === 0x0085) { const n = cadenaCorta(d, 6); nombrePorPos[u32(d, 0)] = n; nombres.push(n); } // BOUNDSHEET
      else if (tipo === 0x041e) formatos[u16(d, 0)] = cadenaLarga(d, 2).texto; // FORMAT
      else if (tipo === 0x00e0) xfFmt.push(u16(d, 2)); // XF
      else if (tipo === 0x00fc) { const segs = [d]; let k = i + 1; while (k < recs.length && recs[k].tipo === 0x003c) { segs.push(recs[k].d); k++; } sst = leerSst(segs); i = k - 1; } // SST + CONTINUE
      else if (!actual) continue;
      else if (tipo === 0x00fd) poner(u16(d, 0), u16(d, 2), sst[u32(d, 6)] != null ? sst[u32(d, 6)] : '', u16(d, 4)); // LABELSST
      else if (tipo === 0x0204 || tipo === 0x00d6) poner(u16(d, 0), u16(d, 2), cadenaLarga(d, 6).texto, u16(d, 4)); // LABEL, RSTRING
      else if (tipo === 0x0203) poner(u16(d, 0), u16(d, 2), f64(d, 6), u16(d, 4), true); // NUMBER
      else if (tipo === 0x027e) poner(u16(d, 0), u16(d, 2), rk(i32(d, 6)), u16(d, 4), true); // RK
      else if (tipo === 0x00bd) { const fila = u16(d, 0), primera = u16(d, 2); const n = Math.floor((d.length - 6) / 6); for (let k = 0; k < n; k++) poner(fila, primera + k, rk(i32(d, 4 + k * 6 + 2)), u16(d, 4 + k * 6), true); } // MULRK
      else if (tipo === 0x0006) { // FORMULA: el resultado (un texto llega en el registro STRING siguiente)
        const fila = u16(d, 0), col = u16(d, 2), xf = u16(d, 4);
        if (d[12] === 0xff && d[13] === 0xff) { if (d[6] === 0) pendiente = { fila, col, xf }; else if (d[6] === 1) poner(fila, col, d[8] ? 'VERDADERO' : 'FALSO', xf); }
        else poner(fila, col, f64(d, 6), xf, true);
      } else if (tipo === 0x0207 && pendiente) { poner(pendiente.fila, pendiente.col, cadenaLarga(d, 0).texto, pendiente.xf); pendiente = null; } // STRING
      else if (tipo === 0x0205 && d[7] === 0) poner(u16(d, 0), u16(d, 2), d[6] ? 'VERDADERO' : 'FALSO', u16(d, 4)); // BOOLERR
    }
    const salida = hojas.map((h) => {
      const filas = Object.keys(h.celdas).map(Number).sort((a, z) => a - z).map((r) => {
        const c = h.celdas[r];
        const out = [];
        for (let k = 0; k < c.length; k++) out.push(c[k] == null ? '' : c[k]);
        return { linea: r + 1, celdas: out };
      }).filter((f) => f.celdas.some((x) => String(x).trim() !== ''));
      return { nombre: h.nombre, filas, movimiento: movimientoDeHoja(h.nombre) };
    }).filter((h) => h.filas.length);
    if (!salida.length) throw falla(400, 'El Excel no tiene datos en ninguna hoja.');
    return { formato: 'xls', detalle: `Excel 97-2003 (.xls) · ${salida.length === 1 ? `hoja «${salida[0].nombre}»` : `${salida.length} hojas`}`, hojas: salida };
  }

  /* ---------- Tabla HTML y XML de Excel 2003 (los «.xls» que exportan algunos sistemas web) ---------- */
  const sinEtiquetas = (s) => desXml(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  function leerHtml(texto) {
    const filas = [];
    const reFila = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let m, linea = 0;
    while ((m = reFila.exec(texto))) {
      linea++;
      const celdas = [];
      const reCelda = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let c;
      while ((c = reCelda.exec(m[1]))) celdas.push(sinEtiquetas(c[1]));
      if (celdas.some((x) => x)) filas.push({ linea, celdas });
      if (filas.length > MAX_REGISTROS + 100) throw demasiados();
    }
    if (!filas.length) throw falla(400, 'La tabla del archivo está vacía.');
    return { formato: 'html', detalle: 'Tabla HTML (exportada como .xls)', hojas: [{ nombre: '', filas }] };
  }
  function leerXml2003(texto) {
    const hojas = [];
    const reHoja = /<(?:ss:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Worksheet>/gi;
    let mh;
    while ((mh = reHoja.exec(texto))) {
      const nombre = atributo(mh[1], 'ss:Name') || atributo(mh[1], 'Name') || `Hoja ${hojas.length + 1}`;
      const filas = [];
      const reFila = /<(?:ss:)?Row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Row>)/gi;
      let mf, linea = 0;
      while ((mf = reFila.exec(mh[2]))) {
        const idx = Number(atributo(mf[1], 'ss:Index'));
        linea = idx > 0 ? idx : linea + 1;
        const celdas = [];
        const reCelda = /<(?:ss:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/gi;
        let mc;
        while ((mc = reCelda.exec(mf[2] || ''))) {
          const ci = Number(atributo(mc[1], 'ss:Index'));
          if (ci > 0) while (celdas.length < ci - 1) celdas.push('');
          const md = /<(?:ss:)?Data\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Data>/i.exec(mc[2] || '');
          const tipo = md ? atributo(md[1], 'ss:Type') : '';
          const v = md ? sinEtiquetas(md[2]) : '';
          celdas.push(tipo === 'Number' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : tipo === 'DateTime' ? v.slice(0, 10) : v);
        }
        if (celdas.some((x) => String(x).trim())) filas.push({ linea, celdas });
      }
      if (filas.length) hojas.push({ nombre, filas, movimiento: movimientoDeHoja(nombre) });
    }
    if (!hojas.length) throw falla(400, 'El Excel (XML) no tiene datos.');
    return { formato: 'xls', detalle: 'Excel XML 2003', hojas };
  }

  /* ======================================================================
     Interpretación: qué columna es cada dato
     ====================================================================== */
  function campoDeEncabezado(texto) {
    const n = norm(texto);
    if (!n || n.length > 60) return null;
    let mejor = null;
    Object.keys(CAMPOS).forEach((campo) => CAMPOS[campo].forEach((s) => {
      let p = 0;
      if (n === s) p = 3;
      else if (s.indexOf(' ') > 0 && ` ${n} `.indexOf(` ${s} `) >= 0) p = 2;
      else if (n.indexOf(' ') > 0 && n.split(' ')[0] === s && s.length >= 3) p = 1;
      if (p && (!mejor || p > mejor.p || (p === mejor.p && s.length > mejor.l))) mejor = { campo, p, l: s.length };
    }));
    return mejor;
  }
  /** La primera fila (de las 15 primeras) que nombra al menos 2 datos y alguno para identificar a la persona. */
  function buscarEncabezado(filas) {
    for (let i = 0; i < Math.min(15, filas.length); i++) {
      const enc = filas[i].celdas.map((c) => (typeof c === 'string' ? campoDeEncabezado(c) : null));
      const mapa = [];
      const usados = {};
      enc.forEach((e, k) => {
        if (!e) return;
        const previo = usados[e.campo];
        if (previo == null) { usados[e.campo] = k; mapa[k] = e.campo; }
        else if (e.p > enc[previo].p) { mapa[previo] = null; usados[e.campo] = k; mapa[k] = e.campo; }
      });
      const campos = mapa.filter(Boolean);
      if (campos.length >= 2 && campos.some((c) => ['cuil', 'dni', 'apellidoNombre', 'apellido'].includes(c))) {
        for (let k = 0; k < filas[i].celdas.length; k++) if (mapa[k] === undefined) mapa[k] = null;
        return { indice: i, mapa };
      }
    }
    return null;
  }
  /** Sin encabezado: cada columna se reconoce por lo que tiene adentro. */
  function inferirColumnas(filas) {
    const ancho = filas.slice(0, 300).reduce((m, f) => Math.max(m, f.celdas.length), 0);
    const muestra = filas.slice(0, 300);
    const stats = [];
    for (let k = 0; k < ancho; k++) {
      const vals = muestra.map((f) => f.celdas[k]).filter((v) => v !== undefined && String(v).trim() !== '');
      const n = vals.length || 1;
      const prop = (fn) => vals.filter(fn).length / n;
      const d = (v) => dig(v);
      stats.push({
        k, vacia: !vals.length,
        cuil: prop((v) => d(v).length === 11 && V.cuitValido(d(v)) && /^2[0347]/.test(d(v))),
        cuit: prop((v) => d(v).length === 11 && V.cuitValido(d(v)) && /^3[034]/.test(d(v))),
        dni: prop((v) => /^\d{1,3}(\.?\d{3}){2}$/.test(String(v).trim()) || /^\d{7,8}$/.test(String(v).trim())),
        fecha: prop((v) => !!fechaIso(v) && (typeof v !== 'number' || v > 1000)),
        mov: prop((v) => movimiento(v) !== undefined),
        movFuerte: prop((v) => { const m = movimiento(v); return m === 'alta' || m === 'baja'; }),
        sexo: prop((v) => /^(m|f|x)$/.test(norm(v))),
        plata: prop((v) => { const t = String(v).trim(); const x = typeof v === 'number' ? v : V.leerPesos(t); return Number.isFinite(x) && x >= 100 && (typeof v === 'number' || /[.,]\d{2}$/.test(t) || x >= 1000) && !/^\d{7,}$/.test(t); }),
        nombre: prop((v) => /[a-záéíóúñ]{2,}\s+[a-záéíóúñ]{2,}/i.test(String(v)) && !/\d/.test(String(v))),
        periodo: prop((v) => /^(\d{4}-?\d{2}|\d{2}\/\d{4})$/.test(String(v).trim()))
      });
    }
    const mapa = new Array(ancho).fill(null);
    const tomar = (campo, clave, minimo) => {
      const libres = stats.filter((s) => !s.vacia && mapa[s.k] == null && s[clave] >= minimo).sort((a, z) => z[clave] - a[clave]);
      if (libres.length) mapa[libres[0].k] = campo;
    };
    tomar('cuil', 'cuil', 0.6);
    tomar('cuitEmpleador', 'cuit', 0.6);
    tomar('dni', 'dni', 0.6);
    const movs = stats.filter((s) => !s.vacia && mapa[s.k] == null && s.mov >= 0.9 && s.movFuerte >= 0.2).sort((a, z) => z.movFuerte - a.movFuerte);
    if (movs.length) mapa[movs[0].k] = 'movimiento';
    tomar('sexo', 'sexo', 0.8);
    tomar('periodo', 'periodo', 0.8);
    // Fechas: la de nacimiento es la que tiene años de hace más de 15 años
    const hoyAnio = Number(fechas.hoy().slice(0, 4));
    stats.filter((s) => !s.vacia && mapa[s.k] == null && s.fecha >= 0.6).forEach((s) => {
      const anios = muestra.map((f) => fechaIso(f.celdas[s.k])).filter(Boolean).map((x) => Number(x.slice(0, 4)));
      const viejas = anios.filter((y) => y < hoyAnio - 15).length;
      const campo = viejas > anios.length / 2 ? 'nacimiento' : 'fecha';
      if (!mapa.includes(campo)) mapa[s.k] = campo;
    });
    tomar('aporte', 'plata', 0.6);
    tomar('apellidoNombre', 'nombre', 0.6);
    return mapa;
  }

  /**
   * Del archivo leído a registros con sus valores crudos por dato: { registros, avisos, columnas, sinMovimiento, errorGeneral }.
   * Las filas sin CUIL, DNI ni nombre (totales, títulos, separadores) se cuentan y se ignoran.
   */
  function interpretar(lectura) {
    const registros = [];
    const avisos = [];
    const columnas = [];
    const sinIdentificar = [];
    let ignoradas = 0;
    (lectura.hojas || []).forEach((h) => {
      let mapa = null, desde = 0, origen = '';
      let formatos = {};
      if (h.diseno) { mapa = h.diseno.campos.map((c) => c.campo); formatos = h.diseno.campos; origen = 'diseño de registro'; }
      else {
        const enc = buscarEncabezado(h.filas);
        if (enc) { mapa = enc.mapa; desde = enc.indice + 1; origen = 'encabezado'; }
        else { mapa = inferirColumnas(h.filas); origen = 'contenido'; }
      }
      if (!mapa.some((c) => c === 'cuil' || c === 'dni')) { sinIdentificar.push(h.nombre); return; }
      columnas.push({ hoja: h.nombre || '', origen, campos: mapa.map((c, k) => (c ? { columna: k + 1, campo: c, nombre: nombreCampo(c) } : null)).filter(Boolean) });
      const usadas = mapa.reduce((m, c, k) => (c ? k : m), -1);
      for (let i = desde; i < h.filas.length; i++) {
        const f = h.filas[i];
        const valores = {};
        mapa.forEach((campo, k) => {
          if (!campo) return;
          let v = f.celdas[k];
          if (v === undefined || v === null) return;
          if (typeof v === 'string') v = v.trim();
          const def = Array.isArray(formatos) ? formatos[k] : null;
          if (def && v !== '') {
            if (def.decimales && /^-?\d+$/.test(String(v))) v = Number(v) / Math.pow(10, def.decimales);
            else if (def.formato === 'AAAAMMDD' && /^\d{8}$/.test(String(v))) v = `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}-${String(v).slice(6, 8)}`;
            else if (def.formato === 'AAAAMM' && /^\d{6}$/.test(String(v))) v = `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}`;
          }
          if (valores[campo] == null || valores[campo] === '') valores[campo] = v;
        });
        const idCrudo = dig(valores.cuil).length >= 7 || dig(valores.dni).length >= 6;
        if (!idCrudo && !String(valores.apellidoNombre || valores.apellido || '').trim()) { ignoradas++; continue; }
        // Fila cortada: faltan columnas que tiene el encabezado (solo en los archivos separados por un delimitador)
        const faltan = !h.diseno && f.celdas.length <= usadas ? mapa.map((c, k) => (c && k >= f.celdas.length ? c : null)).filter(Boolean) : [];
        registros.push({ linea: f.linea, hoja: h.nombre || '', valores, faltan, movimientoHoja: h.movimiento || null });
        if (registros.length > MAX_REGISTROS) throw demasiados();
      }
    });
    if (sinIdentificar.length && !registros.length) return { registros, avisos, columnas, sinMovimiento: true, errorGeneral: 'No se encontró una columna de CUIL ni de DNI: no se puede cruzar con el padrón. Revisá que el archivo tenga el CUIL (o el DNI) de cada afiliado.' };
    if (sinIdentificar.length) avisos.push(`${sinIdentificar.length === 1 ? `La hoja «${sinIdentificar[0] || 'sin nombre'}» no tiene` : `${sinIdentificar.length} hojas no tienen`} columna de CUIL ni de DNI: se ignoró.`);
    if (ignoradas) avisos.push(`${ignoradas === 1 ? 'Se ignoró 1 fila sin datos de afiliado' : `Se ignoraron ${ignoradas} filas sin datos de afiliado`} (títulos, totales o separadores).`);
    const sinMovimiento = !columnas.some((c) => c.campos.some((x) => x.campo === 'movimiento')) && !(lectura.hojas || []).some((h) => h.movimiento);
    return { registros, avisos, columnas, sinMovimiento, errorGeneral: registros.length ? '' : 'El archivo no tiene registros de afiliados.' };
  }

  /* ======================================================================
     Normalización de cada registro
     ====================================================================== */
  /** «A», «ALTA», «I» (ingreso) → alta; «B», «BAJA», «E» (egreso) → baja; vacío o «C»/«M»/«N»/«ACTIVO» → sin movimiento; lo demás, undefined. */
  function movimiento(x) {
    const s = norm(x);
    if (!s) return null;
    if (['a', 'al', 'alta', 'altas', 'i', 'ing', 'ingreso', 'nuevo', 'nueva', 'incorporacion', 'opcion', 'op'].includes(s)) return 'alta';
    if (['b', 'ba', 'baja', 'bajas', 'e', 'egr', 'egreso', 'dado de baja', 'inactivo', 'inactiva', 'cese'].includes(s)) return 'baja';
    if (['c', 'm', 'n', 'mod', 'modificacion', 'continua', 'continuidad', 'sin cambios', 'sc', 'activo', 'activa', 'vigente', 'permanece', '0', '00'].includes(s)) return null;
    return undefined;
  }
  /** Fecha en cualquiera de las formas habituales → «aaaa-mm-dd» (o '' si no es una fecha real). */
  function fechaIso(x) {
    if (x == null || x === '') return '';
    if (typeof x === 'number') { if (x > 19000101 && x < 21001231) return fechaIso(String(Math.round(x))); return x > 59 && x < 2958466 ? fechaDeSerie(x, false) : ''; }
    const s = String(x).trim();
    let y, m, d, k;
    if ((k = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s))) { y = +k[1]; m = +k[2]; d = +k[3]; }
    else if ((k = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s))) { y = +k[1]; m = +k[2]; d = +k[3]; }
    else if ((k = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s))) {
      d = +k[1]; m = +k[2]; y = +k[3];
      if (k[3].length === 2) { const corte = (Number(fechas.hoy().slice(2, 4)) + 1) % 100; y += y <= corte ? 2000 : 1900; }
    } else if ((k = /^(\d{4})(\d{2})(\d{2})$/.exec(s)) && +k[1] >= 1900 && +k[1] <= 2100 && +k[2] >= 1 && +k[2] <= 12) { y = +k[1]; m = +k[2]; d = +k[3]; }
    else if ((k = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) { d = +k[1]; m = +k[2]; y = +k[3]; }
    else return '';
    if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return '';
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  /** «202612», «2026-12», «12/2026» o «12-2026» → «2026-12». */
  function periodoIso(x) {
    const s = String(x == null ? '' : x).trim();
    let k;
    if ((k = /^(\d{4})-?(\d{2})$/.exec(s)) && +k[2] >= 1 && +k[2] <= 12) return `${k[1]}-${k[2]}`;
    if ((k = /^(\d{1,2})[/-](\d{4})$/.exec(s)) && +k[1] >= 1 && +k[1] <= 12) return `${k[2]}-${String(+k[1]).padStart(2, '0')}`;
    if ((k = /^(\d{4})\/(\d{2})$/.exec(s)) && +k[2] >= 1 && +k[2] <= 12) return `${k[1]}-${k[2]}`;
    return '';
  }
  const PARTICULAS = ['de', 'del', 'la', 'las', 'los', 'san', 'santa', 'van', 'von', 'di', 'da', 'do', 'dos', 'das', 'mc', 'mac', 'le', 'el'];
  const MENORES = ['de', 'del', 'la', 'las', 'los', 'y', 'e', 'van', 'von', 'di', 'da', 'do', 'dos', 'das'];
  /** «PEREZ GOMEZ» → «Perez Gomez»; «DE LA FUENTE» → «De la Fuente». */
  const titulo = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim().split(' ').map((w, i) => (i > 0 && MENORES.includes(w) ? w : w.replace(/(^|[-'])(\p{L})/gu, (m, a, c) => a + c.toUpperCase()))).join(' ');
  /** «APELLIDO, NOMBRE» o «APELLIDO NOMBRE» (el apellido es la primera palabra, con sus partículas). */
  function partirNombre(s) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    if (!t) return { apellido: '', nombre: '' };
    const coma = t.indexOf(',');
    if (coma >= 0) return { apellido: titulo(t.slice(0, coma)), nombre: titulo(t.slice(coma + 1)) };
    const p = t.split(' ');
    let k = 0;
    while (k < p.length - 2 && PARTICULAS.includes(norm(p[k]))) k++;
    return { apellido: titulo(p.slice(0, k + 1).join(' ')), nombre: titulo(p.slice(k + 1).join(' ')) };
  }
  const PARENTESCOS = { 0: 'Titular', 1: 'Cónyuge', 2: 'Hijo/a', 3: 'Hijo/a estudiante', 4: 'Hijo/a con discapacidad', 5: 'Menor a cargo', 6: 'Familiar a cargo', 7: 'Mayor con discapacidad', 8: 'Concubino/a', 9: 'Adherente' };
  function parentesco(x) {
    const s = norm(x);
    if (!s) return null;
    if (/^\d+$/.test(s)) { const n = Number(s); return { titular: n === 0, nombre: PARENTESCOS[n] || `Código ${s}` }; }
    if (['t', 'tit', 'titular'].includes(s)) return { titular: true, nombre: 'Titular' };
    return { titular: false, nombre: titulo(String(x).trim()).slice(0, 40) };
  }
  const texto = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 120);

  /**
   * Cada registro con sus datos normalizados y sus errores propios (CUIL inválido, columna faltante, duplicado, etc.).
   * El tipo de padrón define el movimiento cuando el archivo no lo trae: «Solo Altas» → alta, «Solo Bajas» → baja.
   */
  function normalizar(interp, opciones) {
    const o = opciones || {};
    const periodo = o.periodo;
    const tipo = o.tipo || 'consolidado';
    const ini = `${periodo}-01`, fin = fechas.ultimoDia(periodo);
    const hoy = o.hoy || fechas.hoy();
    const vistos = new Map();
    return (interp.registros || []).map((r) => {
      const v = r.valores || {};
      const errores = [];
      const notas = [];
      if (r.faltan && r.faltan.length) errores.push({ tipo: 'columna', texto: `Faltan columnas en la línea: ${r.faltan.map(nombreCampo).join(', ')}.` });
      // CUIL y DNI
      let cuil = '', dni = '';
      const cuilCrudo = typeof v.cuil === 'number' ? String(Math.round(v.cuil)) : dig(v.cuil);
      if (cuilCrudo.length === 11) { if (V.cuitValido(cuilCrudo)) cuil = cuilCrudo; else errores.push({ tipo: 'cuil', texto: `CUIL inválido (${V.formatoCuit(cuilCrudo)}): el dígito verificador no coincide.` }); }
      else if (cuilCrudo.length >= 6 && cuilCrudo.length <= 8) dni = String(Number(cuilCrudo));
      else if (cuilCrudo) errores.push({ tipo: 'cuil', texto: `CUIL inválido («${texto(v.cuil, 20)}»): tiene que tener 11 números.` });
      const dniCrudo = typeof v.dni === 'number' ? String(Math.round(v.dni)) : dig(v.dni);
      if (dniCrudo && Number(dniCrudo) > 0) {
        const d = String(Number(dniCrudo));
        if (d.length === 11 && V.cuitValido(d)) { if (!cuil) cuil = d; }
        else if (!/^\d{6,8}$/.test(d)) errores.push({ tipo: 'dni', texto: `DNI inválido («${texto(v.dni, 20)}»).` });
        else if (dni && dni !== d) errores.push({ tipo: 'dni', texto: `El DNI ${d} no coincide con el número de la columna del CUIL (${dni}).` });
        else dni = d;
      }
      if (cuil && dni && V.dniDeCuit(cuil) !== dni) errores.push({ tipo: 'dni', texto: `El DNI ${dni} no coincide con el CUIL ${V.formatoCuit(cuil)}.` });
      if (cuil && !dni) dni = V.dniDeCuit(cuil);
      if (!cuil && !dni && !errores.some((e) => e.tipo === 'cuil' || e.tipo === 'dni')) errores.push({ tipo: 'columna', texto: 'Falta el CUIL y el DNI: no se puede cruzar con el padrón.' });
      if (!cuil && dni && !errores.length) notas.push('Sin CUIL: se cruza por DNI.');
      // Nombre
      let apellido = '', nombre = '';
      if (v.apellido || v.nombre) { apellido = titulo(texto(v.apellido, 60)); nombre = titulo(texto(v.nombre, 60)); }
      if (!apellido && !nombre && v.apellidoNombre) { const p = partirNombre(texto(v.apellidoNombre, 100)); apellido = p.apellido; nombre = p.nombre; }
      // Sexo: el del archivo o el del prefijo del CUIL (20 varón, 27 mujer)
      const sx = norm(v.sexo);
      let sexo = ['m', 'masculino', 'h', 'hombre', 'v', 'varon'].includes(sx) ? 'M' : ['f', 'femenino', 'mujer'].includes(sx) ? 'F' : ['x', 'nb', 'no binario'].includes(sx) ? 'X' : '';
      if (!sexo && cuil) sexo = cuil.slice(0, 2) === '20' ? 'M' : cuil.slice(0, 2) === '27' ? 'F' : '';
      const nac = fechaIso(v.nacimiento);
      const nacimiento = nac && nac <= hoy && nac >= '1900-01-01' ? nac : '';
      // Movimiento
      let mov = movimiento(v.movimiento);
      if (mov === undefined) { errores.push({ tipo: 'movimiento', texto: `No se entiende el movimiento «${texto(v.movimiento, 20)}»: tiene que ser alta (A) o baja (B).` }); mov = null; }
      if (mov == null && r.movimientoHoja) mov = r.movimientoHoja;
      if (mov == null && tipo === 'altas') mov = 'alta';
      if (mov == null && tipo === 'bajas') mov = 'baja';
      if (tipo === 'altas' && mov === 'baja') errores.push({ tipo: 'tipo', texto: 'Es una baja y el lote es «Solo Altas».' });
      if (tipo === 'bajas' && mov === 'alta') errores.push({ tipo: 'tipo', texto: 'Es un alta y el lote es «Solo Bajas».' });
      // Fecha del movimiento: la del archivo si cae dentro del período; si no, el primer día del período
      const fCruda = mov === 'baja' ? (v.fechaBaja != null && v.fechaBaja !== '' ? v.fechaBaja : v.fecha) : (v.fechaAlta != null && v.fechaAlta !== '' ? v.fechaAlta : v.fecha);
      let fecha = fechaIso(fCruda);
      if (mov && fCruda != null && fCruda !== '' && !fecha) notas.push(`La fecha «${texto(fCruda, 20)}» no es válida: se usa el ${fmt(ini)}.`);
      else if (mov && fecha && (fecha < ini || fecha > fin)) { notas.push(`La fecha del archivo (${fmt(fecha)}) está fuera del período: se usa el ${fmt(ini)}.`); fecha = ''; }
      if (!fecha) fecha = ini;
      // Aporte (más la contribución, si viene aparte)
      let aporte = null;
      const plata = (x) => (typeof x === 'number' ? x : V.leerPesos(String(x)));
      if (v.aporte != null && v.aporte !== '') {
        const n = plata(v.aporte);
        if (Number.isFinite(n) && n >= 0 && n < 100000000) aporte = r2(n);
        else errores.push({ tipo: 'aporte', texto: `Aporte con formato inválido («${texto(v.aporte, 20)}»).` });
      }
      if (v.contribucion != null && v.contribucion !== '') {
        const n = plata(v.contribucion);
        if (Number.isFinite(n) && n >= 0 && n < 100000000) aporte = r2((aporte || 0) + n);
        else errores.push({ tipo: 'aporte', texto: `Contribución con formato inválido («${texto(v.contribucion, 20)}»).` });
      }
      let capitas = null;
      if (v.capitas != null && v.capitas !== '') { const n = Number(dig(v.capitas)); if (n >= 1 && n <= 30) capitas = n; }
      const par = parentesco(v.parentesco);
      const cuilTit = dig(v.cuilTitular);
      const cuilTitular = cuilTit.length === 11 && V.cuitValido(cuilTit) ? cuilTit : '';
      const familiar = !!(par && !par.titular) || !!(cuilTitular && cuil && cuilTitular !== cuil);
      const cuitEmp = dig(v.cuitEmpleador);
      const per = periodoIso(v.periodo);
      // Duplicados dentro del lote (el primero vale; los siguientes van a errores)
      const clave = cuil || (dni ? `dni:${dni}` : '');
      if (clave) {
        const lugar = `${r.hoja ? `«${r.hoja}» ` : ''}línea ${r.linea}`;
        if (vistos.has(clave)) errores.push({ tipo: 'duplicado', texto: `Duplicado: ${cuil ? 'el CUIL' : 'el DNI'} ya aparece en la ${vistos.get(clave)}.` });
        else vistos.set(clave, lugar);
      }
      return {
        linea: r.linea, hoja: r.hoja || '', errores, notas, cuil, dni, cuilArchivo: !cuil && cuilCrudo && !(cuilCrudo.length >= 6 && cuilCrudo.length <= 8) ? texto(v.cuil, 20) : '', apellido, nombre, sexo, nacimiento, movimiento: mov, fecha,
        motivo: mov === 'baja' ? motivoDe(v.motivo) : null, aporte, capitas, familiar, parentesco: par ? par.nombre : '', cuilTitular,
        cuitEmpleador: cuitEmp.length === 11 ? cuitEmp : '', periodoArchivo: per && per !== periodo ? per : '',
        domicilio: texto(v.domicilio), localidad: texto(v.localidad, 80), provincia: texto(v.provincia, 80), codigoPostal: texto(v.codigoPostal, 10), telefono: texto(v.telefono, 40), email: texto(v.email, 120)
      };
    });
  }

  /* ======================================================================
     Cruce con el padrón y las Fichas
     ====================================================================== */
  const planDe = (db, a) => L(db, 'planes').find((p) => p.id === a.planId) || null;
  /** Unidad del afiliado: la suya, la de su plan o, para la cartera anterior a las unidades, Care Salud. */
  const unidadDeAfiliado = (db, a) => { const p = planDe(db, a); return V.idUnidad(a.unidad) || (p && V.idUnidad(p.unidad)) || 'care'; };
  const modalidadAfiliado = (db, a) => a.modalidad || (planDe(db, a) || {}).modalidad || '';
  const esPmoAfiliado = (db, a) => V.MODALIDADES_PMO.includes(modalidadAfiliado(db, a));
  /** Plan PMO de la unidad para las altas sin ficha: Plan Único en Care Salud, PMO en Celius y MyC. */
  const planPmo = (db, unidad) => L(db, 'planes').find((p) => V.idUnidad(p.unidad) === unidad && V.MODALIDADES_PMO.includes(p.modalidad) && p.activo !== false) || null;
  const nombreAfiliado = (a) => [a.nombre, a.apellido].filter(Boolean).join(' ').trim() || a.empresa || a.numero || '';
  const nombreArchivo = (r) => [r.nombre, r.apellido].filter(Boolean).join(' ').trim();
  function etiquetaPlan(db, a, plan) {
    const p = plan || planDe(db, a);
    const u = nombreUnidad(a ? unidadDeAfiliado(db, a) : p && p.unidad);
    if (!p) return `${u} · sin plan`;
    return norm(p.nombre).indexOf(norm(u)) === 0 ? p.nombre : `${u} · ${p.nombre}`;
  }
  const ESTADO_TXT = { activo: 'Activo', suspendido: 'Suspendido', baja: 'Baja' };
  const estaActivo = (a) => a.estado === 'activo' || a.estado === 'suspendido';
  const confirmado = (a) => !!(a.padronArca && a.padronArca.estado === 'confirmado');
  const pct = (x) => `${x > 0 ? '+' : ''}${(Math.round(x * 1000) / 10).toLocaleString('es-AR')} %`;

  /**
   * Cruza los registros normalizados con el padrón: { filas, resumen, avisos }. No cambia nada.
   * bloqueoLegal(afiliado) → texto si una medida cautelar impide darlo de baja (o null).
   */
  function cruzar(db, normalizados, opciones) {
    const o = opciones || {};
    const unidad = V.idUnidad(o.unidad);
    const periodo = o.periodo;
    const tipo = o.tipo || 'consolidado';
    const bloqueoLegal = typeof o.bloqueoLegal === 'function' ? o.bloqueoLegal : null;
    const afiliados = L(db, 'afiliados');
    // Si una misma persona aparece dos veces (una baja vieja y un alta nueva), vale la activa o la más reciente
    const mejor = (x, a) => (!x ? a : (!estaActivo(x) && estaActivo(a)) || (estaActivo(x) === estaActivo(a) && String(a.alta || '') > String(x.alta || '')) ? a : x);
    const porCuil = new Map(), porDni = new Map(), integrantes = new Map();
    afiliados.forEach((a) => {
      const c = dig(a.cuit);
      if (c.length === 11) porCuil.set(c, mejor(porCuil.get(c), a));
      const d = V.dniNorm(a.dni);
      if (d) porDni.set(d, mejor(porDni.get(d), a));
      (a.integrantes || []).forEach((m) => { const dm = V.dniNorm(m.dni); if (dm) integrantes.set(dm, { titular: a, integrante: m }); });
    });
    const fichas = new Map();
    L(db, 'fichas').forEach((f) => {
      const t = f.titular || {};
      [dig(t.cuit).length === 11 && `c:${dig(t.cuit)}`, V.dniNorm(t.dni) && `d:${V.dniNorm(t.dni)}`].filter(Boolean).forEach((k) => fichas.set(k, (fichas.get(k) || []).concat([f])));
    });
    const fichasDe = (r) => { const out = []; [r.cuil && `c:${r.cuil}`, r.dni && `d:${r.dni}`].filter(Boolean).forEach((k) => (fichas.get(k) || []).forEach((f) => { if (!out.includes(f)) out.push(f); })); return out; };
    const enLista = (r) => V.enListaNegra(db, [r.cuil && { tipo: 'cuit', valor: r.cuil }, r.dni && { tipo: 'dni', valor: r.dni }].filter(Boolean)).length > 0;
    const minimo = V.aporteMinimoPmo(db).monto;
    const pmoNuevo = planPmo(db, unidad);
    const antes = afiliados.filter((a) => estaActivo(a) && unidadDeAfiliado(db, a) === unidad).length;
    const estadoFicha = (f) => (V.etapaDe ? V.etapaDe(f).nombre : '') || ((V.ESTADOS || {})[f.estado] || {}).nombre || f.estado;

    const filas = normalizados.map((r) => {
      const base = { linea: r.linea, hoja: r.hoja, cuil: r.cuil, dni: r.dni, cuilArchivo: r.cuilArchivo || '', nombre: nombreArchivo(r), plan: '', aporte: r.aporte, capitas: r.capitas, fecha: r.fecha, movimiento: r.movimiento, motivo: null, notas: r.notas.slice(), afiliadoId: null, numero: '', _r: r };
      const a = (r.cuil && porCuil.get(r.cuil)) || (r.dni && porDni.get(r.dni)) || null;
      const comunes = (x) => ({ afiliadoId: x.id, numero: x.numero || '', nombre: nombreAfiliado(x) || base.nombre, plan: etiquetaPlan(db, x) });
      const error = (txt, tipoErr, x) => Object.assign(base, x ? comunes(x) : { plan: nombreUnidad(unidad) }, { clase: 'error', subtipo: tipoErr, observacion: txt, antes: x ? ESTADO_TXT[x.estado] || x.estado || '—' : '—', despues: 'Sin cambios', porCapita: null, alertaPmo: false });
      const aporteDe = (pmo, cap) => {
        if (r.aporte == null) return { porCapita: null, capitasCalc: cap, esPmo: pmo, alertaPmo: false };
        const pc = r2(r.aporte / Math.max(1, cap));
        return { porCapita: pc, capitasCalc: cap, esPmo: pmo, alertaPmo: pmo && pc < minimo };
      };
      if (r.errores.length) return error(r.errores.map((e) => e.texto).join(' '), r.errores[0].tipo, a);
      // Familiares: el grupo familiar se gestiona a mano desde la ficha del titular
      if (r.familiar) {
        const it = r.dni ? integrantes.get(r.dni) : null;
        if (r.movimiento === 'baja') return error('Baja de un familiar: se hace a mano desde el grupo familiar del titular.', 'familiar', it ? it.titular : null);
        if (it) return Object.assign(base, comunes(it.titular), { nombre: it.integrante.nombre || base.nombre, clase: 'continua', subtipo: 'integrante', antes: 'Integrante', despues: 'Integrante', observacion: `Integrante del grupo de ${nombreAfiliado(it.titular)} (${it.titular.numero}).`, porCapita: null, alertaPmo: false });
        return error(`Alta de un familiar${r.parentesco ? ` (${minuscula(r.parentesco)})` : ''}: se carga a mano en el grupo familiar del titular.`, 'familiar');
      }
      const uA = a ? unidadDeAfiliado(db, a) : null;
      const activo = !!a && estaActivo(a);
      if (r.movimiento === 'baja') {
        if (!a) return error('Baja de alguien que no está en el padrón.', 'noEsta');
        if (activo && uA !== unidad) return error(`Está activo en ${nombreUnidad(uA)}, no en ${nombreUnidad(unidad)}: revisá la unidad del lote.`, 'otraUnidad', a);
        if (!activo) return Object.assign(base, comunes(a), { clase: 'baja', subtipo: 'yaBaja', motivo: r.motivo, antes: 'Baja', despues: 'Baja', observacion: `Ya estaba de baja${a.baja ? ` desde el ${fmt(a.baja)}` : ''}: no cambia.`, porCapita: null, alertaPmo: false });
        const bloqueo = bloqueoLegal ? bloqueoLegal(a) : null;
        if (bloqueo) return error(bloqueo, 'cautelar', a);
        const m = r.motivo || SIN_MOTIVO;
        return Object.assign(base, comunes(a), { clase: 'baja', subtipo: 'efectiva', motivo: m, antes: ESTADO_TXT[a.estado], despues: 'Baja', observacion: `Baja desde el ${fmt(r.fecha)} · motivo: ${minuscula(m.nombre)}${m.textoArchivo ? ` («${m.textoArchivo}»)` : ''}. Queda pendiente la baja de la credencial.`, porCapita: null, alertaPmo: false });
      }
      // Alta, o presencia en un padrón sin columna de movimiento
      if (activo) {
        if (uA !== unidad) return error(`Ya está activo en ${nombreUnidad(uA)}: revisalo antes de darlo de alta en ${nombreUnidad(unidad)}.`, 'otraUnidad', a);
        const ap = aporteDe(esPmoAfiliado(db, a), r.capitas || calc.capitasDe(a));
        if (a.origen === 'ficha' && !confirmado(a)) {
          const f = L(db, 'fichas').find((x) => x.id === a.fichaId);
          return Object.assign(base, comunes(a), ap, { clase: 'alta', subtipo: 'ficha', fichaNumero: f ? f.numero : '', antes: 'Activo · por Ficha', despues: 'Activo · confirmado', observacion: `Coincide con la Ficha ${f ? f.numero : 'aprobada'} aprobada: queda confirmado en el padrón.` });
        }
        const ant = a.ultimoAporte && Number.isFinite(Number(a.ultimoAporte.monto)) ? Number(a.ultimoAporte.monto) : null;
        let sub, obs;
        if (a.estado === 'suspendido') { sub = 'suspendido'; obs = 'Está suspendido: se actualiza el aporte; el estado no cambia.'; }
        else if (r.aporte == null) { sub = 'sinCambios'; obs = 'Sigue en el padrón (sin aporte informado).'; }
        else if (ant == null) { sub = 'primerAporte'; obs = `Primer aporte informado: ${pesos(r.aporte)}.`; }
        else if (Math.abs(r.aporte - ant) >= 1) { sub = 'cambioAporte'; const dif = r.aporte - ant; obs = `El aporte ${dif > 0 ? 'sube' : 'baja'} ${pesos(Math.abs(dif))} (${ant > 0 ? pct(dif / ant) : 'antes $ 0'}): antes ${pesos(ant)}.`; }
        else { sub = 'sinCambios'; obs = 'Sin cambios en el aporte.'; }
        if (r.movimiento === 'alta') obs = `Ya estaba activo. ${obs}`;
        return Object.assign(base, comunes(a), ap, { clase: 'continua', subtipo: sub, aporteAnterior: ant, antes: ESTADO_TXT[a.estado], despues: ESTADO_TXT[a.estado], observacion: obs });
      }
      if (enLista(r)) return error('Está en la lista negra (tiene una Ficha rechazada): no se puede dar de alta.', 'listaNegra', a);
      const fs = fichasDe(r);
      const enCurso = fs.find((f) => !['aprobada', 'rechazada', 'desistida'].includes(f.estado));
      if (enCurso) return error(`Tiene la Ficha ${enCurso.numero} en curso (${estadoFicha(enCurso)}): el alta se confirma cuando se apruebe.`, 'fichaEnCurso', a);
      if (a) {
        // Reingreso: vuelve a la unidad del lote; conserva su plan si es de esta unidad, si no pasa al PMO
        const propio = planDe(db, a);
        const plan = propio && V.idUnidad(propio.unidad) === unidad ? propio : pmoNuevo;
        if (!plan) return error(`No hay un plan PMO de ${nombreUnidad(unidad)} cargado para el reingreso.`, 'sinPlan', a);
        const ap = aporteDe(V.MODALIDADES_PMO.includes(plan.modalidad), r.capitas || calc.capitasDe(a));
        return Object.assign(base, comunes(a), ap, { plan: etiquetaPlan(db, null, plan), planId: plan.id, clase: 'alta', subtipo: 'reingreso', antes: 'Baja', despues: 'Activo', observacion: `Reingreso: estaba de baja${a.baja ? ` desde el ${fmt(a.baja)}` : ''}${a.motivoBaja ? ` (motivo: ${minuscula(a.motivoBaja)})` : ''}.` });
      }
      const aprobada = fs.find((f) => f.estado === 'aprobada');
      if (aprobada) return error(`La Ficha ${aprobada.numero} está aprobada pero no tiene su alta en el padrón: revisala en Fichas y auditoría.`, 'fichaSinAlta');
      if (!pmoNuevo) return error(`No hay un plan PMO de ${nombreUnidad(unidad)} cargado para dar el alta.`, 'sinPlan');
      if (!r.apellido) return error('Falta el apellido y nombre: no se puede dar el alta.', 'columna');
      const ap = aporteDe(true, r.capitas || 1);
      return Object.assign(base, ap, { plan: etiquetaPlan(db, null, pmoNuevo), planId: pmoNuevo.id, clase: 'alta', subtipo: 'sinFicha', antes: '—', despues: 'Activo', observacion: `Alta sin ficha previa: entra al ${pmoNuevo.nombre} desde el ${fmt(r.fecha)}.` });
    });
    filas.forEach((f) => {
      if (f.alertaPmo) f.observacion = `${f.observacion} Aporte por cápita (${pesos(f.porCapita)}) por debajo del mínimo PMO (${pesos(minimo)}).`;
      if (f.notas.length) f.observacion = `${f.observacion} ${f.notas.join(' ')}`;
    });
    const resumen = resumir(filas, { antes, minimo });
    // Avisos generales
    const avisos = [];
    const per = {};
    normalizados.forEach((r) => { if (r.periodoArchivo) per[r.periodoArchivo] = (per[r.periodoArchivo] || 0) + 1; });
    const k = Object.keys(per).sort((x, z) => per[z] - per[x])[0];
    if (k && per[k] > normalizados.length / 2) avisos.push(`El archivo informa el período ${etiquetaPeriodo(k)} y elegiste ${etiquetaPeriodo(periodo)}: revisá el período antes de confirmar.`);
    if (o.sinMovimiento && tipo === 'consolidado') avisos.push('El archivo no tiene columna de movimiento: los que figuran se toman como altas (si no estaban activos) o como que continúan. Las bajas no se pueden deducir: importalas con «Solo Bajas».');
    if (!pmoNuevo && resumen.altas.total === 0 && filas.some((f) => f.subtipo === 'sinPlan')) avisos.push(`Cargá el plan PMO de ${nombreUnidad(unidad)} en Planes para poder dar altas sin ficha.`);
    if (o.repetido) avisos.push(`Este mismo archivo ya se aplicó en el lote ${o.repetido.numero} (${fmt(o.repetido.creadoEn)}): si lo confirmás de nuevo, las altas ya figuran activas y las bajas ya están hechas.`);
    return { filas, resumen, avisos };
  }

  /** Tarjetas de la vista previa: altas, bajas por motivo, continúan, errores, variación y aportes. */
  function resumir(filas, opciones) {
    const o = opciones || {};
    const cuenta = (c, s) => filas.filter((f) => f.clase === c && (!s || f.subtipo === s)).length;
    const altas = { total: cuenta('alta'), ficha: cuenta('alta', 'ficha'), sinFicha: cuenta('alta', 'sinFicha'), reingreso: cuenta('alta', 'reingreso') };
    const bajasF = filas.filter((f) => f.clase === 'baja');
    const motivos = {};
    bajasF.forEach((f) => { const m = f.motivo || SIN_MOTIVO; if (!motivos[m.id]) motivos[m.id] = { id: m.id, nombre: m.nombre, cantidad: 0 }; motivos[m.id].cantidad++; });
    const bajas = { total: bajasF.length, efectivas: cuenta('baja', 'efectiva'), yaBaja: cuenta('baja', 'yaBaja'), motivos: Object.keys(motivos).map((x) => motivos[x]).sort((a, z) => z.cantidad - a.cantidad) };
    const continuan = { total: cuenta('continua'), cambioAporte: cuenta('continua', 'cambioAporte'), sinCambios: cuenta('continua', 'sinCambios'), primerAporte: cuenta('continua', 'primerAporte'), suspendidos: cuenta('continua', 'suspendido'), integrantes: cuenta('continua', 'integrante') };
    const errs = filas.filter((f) => f.clase === 'error');
    const tipos = {};
    errs.forEach((f) => { if (!tipos[f.subtipo]) tipos[f.subtipo] = { tipo: f.subtipo, nombre: ERRORES[f.subtipo] || f.subtipo, cantidad: 0 }; tipos[f.subtipo].cantidad++; });
    const errores = { total: errs.length, porTipo: Object.keys(tipos).map((x) => tipos[x]).sort((a, z) => z.cantidad - a.cantidad) };
    const antes = num(o.antes);
    const despues = antes + altas.sinFicha + altas.reingreso - bajas.efectivas;
    const neta = despues - antes;
    const conAporte = filas.filter((f) => (f.clase === 'alta' || f.clase === 'continua') && f.aporte != null);
    const total = r2(conAporte.reduce((t, f) => t + num(f.aporte), 0));
    const capitas = conAporte.reduce((t, f) => t + Math.max(1, num(f.capitasCalc) || 1), 0);
    const bajo = filas.filter((f) => f.alertaPmo);
    return {
      leidos: filas.length, altas, bajas, continuan, errores,
      variacion: { antes, despues, neta, pct: antes > 0 ? neta / antes : null },
      aportes: { total, registros: conAporte.length, capitas, promedio: capitas ? r2(total / capitas) : 0, minimo: num(o.minimo), bajoMinimo: bajo.length, bajoMinimoLista: bajo.slice(0, 10).map((f) => ({ nombre: f.nombre, cuil: f.cuil, porCapita: f.porCapita, linea: f.linea, hoja: f.hoja })) }
    };
  }

  /** Normaliza y cruza: lo que muestra la vista previa y lo que aplica el lote. */
  function procesar(db, interp, opciones) {
    const o = opciones || {};
    if (interp.errorGeneral) throw falla(400, interp.errorGeneral);
    const normal = normalizar(interp, o);
    const r = cruzar(db, normal, Object.assign({}, o, { sinMovimiento: interp.sinMovimiento }));
    r.avisos = (interp.avisos || []).concat(r.avisos);
    return r;
  }

  /* ======================================================================
     Lote: validar, aplicar al padrón y guardar en el historial
     ====================================================================== */
  function validarOpciones(o) {
    const unidad = V.idUnidad(o && o.unidad);
    if (!UNIDADES[unidad]) throw falla(400, 'Elegí la unidad de negocio: Care Salud, Celius o MyC.');
    const periodo = String((o && o.periodo) || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) throw falla(400, 'Elegí el período (mes y año).');
    const hoy = (o && o.hoy) || fechas.hoy();
    if (periodo < '2000-01' || periodo > fechas.sumarMeses(fechas.periodo(hoy), 2)) throw falla(400, 'El período no puede ser de más de dos meses hacia adelante.');
    const tipo = String((o && o.tipo) || 'consolidado');
    if (!tipoPorId(tipo)) throw falla(400, 'Elegí el tipo de padrón: Altas y Bajas (Consolidado), Solo Altas o Solo Bajas.');
    return { unidad, periodo, tipo, hoy };
  }
  const siguienteNumero = (db) => `LOT-${String(L(db, 'importacionesPadron').reduce((m, x) => Math.max(m, Number(dig(x.numero)) || 0), 0) + 1).padStart(6, '0')}`;
  /** ¿Ya se aplicó este mismo archivo (misma huella) para la misma unidad y período? */
  const loteRepetido = (db, o) => (o && o.hash ? L(db, 'importacionesPadron').filter((x) => x.archivo && x.archivo.hash === o.hash && x.unidad === V.idUnidad(o.unidad) && x.periodo === o.periodo).pop() || null : null);

  /**
   * Aplica las filas al padrón (cambia db.afiliados) y devuelve qué hizo. Las altas sin ficha se crean activas
   * con la fecha del período y el plan PMO de la unidad; las bajas quedan con fecha, motivo y
   * «Pendiente baja de credencial»; los que continúan actualizan su último aporte.
   */
  function aplicar(db, filas, lote, opciones) {
    const o = opciones || {};
    const ahora = o.ahora || new Date().toISOString();
    if (!Array.isArray(db.afiliados)) db.afiliados = [];
    const porId = new Map(db.afiliados.map((a) => [a.id, a]));
    const planes = new Map(L(db, 'planes').map((p) => [p.id, p]));
    let max = db.afiliados.reduce((m, a) => Math.max(m, Number(dig(a.numero)) || 0), 10000);
    const marca = { loteId: lote.id, lote: lote.numero, unidad: lote.unidad, periodo: lote.periodo };
    const historial = (a, mov, fecha) => { a.historialPadron = (Array.isArray(a.historialPadron) ? a.historialPadron : []).concat([Object.assign({ movimiento: mov, fecha, en: ahora }, marca)]).slice(-24); };
    const confirmar = (a) => { a.padronArca = Object.assign({ estado: 'confirmado', confirmadoEn: ahora }, marca); };
    const ultimoAporte = (a, f) => { if (f.aporte == null) return; a.ultimoAporte = Object.assign({ monto: f.aporte, capitas: f.capitasCalc || null, porCapita: f.porCapita }, marca); };
    const hecho = { altas: 0, confirmadas: 0, reingresos: 0, bajas: 0, aportes: 0 };
    filas.forEach((f) => {
      if (f.clase === 'alta' && f.subtipo === 'sinFicha') {
        const r = f._r || {};
        const plan = planes.get(f.planId);
        if (!plan) return;
        max += 1;
        const a = {
          id: o.nuevoId('afi'), numero: `AF-${String(max).padStart(6, '0')}`, nombre: r.nombre || '', apellido: r.apellido || '', sexo: r.sexo || '', dni: f.dni || '', cuit: f.cuil || '', nacimiento: r.nacimiento || '', nacionalidad: '',
          telefono: r.telefono || '', email: r.email || '', domicilio: r.domicilio || '', localidad: r.localidad || '', provincia: r.provincia || '', codigoPostal: r.codigoPostal || '', pais: 'Argentina',
          planId: plan.id, alta: f.fecha, baja: '', motivoBaja: '', estado: 'activo', medioPago: 'Aportes', bonificacion: 0, cuotaFija: 0, capitas: f.capitas && f.capitas > 1 ? f.capitas : 0, integrantes: [],
          unidad: lote.unidad, modalidad: plan.modalidad, registro: plan.registro || 'RENAS', aportePerCapita: f.porCapita || 0, cuitEmpleador: r.cuitEmpleador || '', fichaId: null, origen: 'padron',
          vendedorId: null, obraSocialOrigen: 'Derivación de aportes', empresa: '', notas: `Alta por el padrón de ARCA/SSS · ${lote.unidadNombre} · ${lote.periodoNombre} (lote ${lote.numero}).`, creadoEn: ahora
        };
        confirmar(a); ultimoAporte(a, f); historial(a, 'alta', f.fecha);
        db.afiliados.push(a);
        f.afiliadoId = a.id; f.numero = a.numero;
        hecho.altas++;
        return;
      }
      const a = f.afiliadoId ? porId.get(f.afiliadoId) : null;
      if (!a) return;
      if (f.clase === 'alta' && f.subtipo === 'ficha') {
        confirmar(a); ultimoAporte(a, f); historial(a, 'alta', f.fecha);
        if (!dig(a.cuit) && f.cuil) a.cuit = f.cuil;
        hecho.confirmadas++;
      } else if (f.clase === 'alta' && f.subtipo === 'reingreso') {
        const plan = planes.get(f.planId);
        Object.assign(a, { estado: 'activo', alta: f.fecha, baja: '', motivoBaja: '', pendienteBajaCredencial: false, unidad: lote.unidad });
        if (plan && plan.id !== a.planId) Object.assign(a, { planId: plan.id, modalidad: plan.modalidad, registro: plan.registro || a.registro || '', medioPago: V.MODALIDADES_PMO.includes(plan.modalidad) ? 'Aportes' : a.medioPago });
        if (!dig(a.cuit) && f.cuil) a.cuit = f.cuil;
        confirmar(a); ultimoAporte(a, f); historial(a, 'reingreso', f.fecha);
        hecho.reingresos++;
      } else if (f.clase === 'baja' && f.subtipo === 'efectiva') {
        const m = f.motivo || SIN_MOTIVO;
        Object.assign(a, { estado: 'baja', baja: f.fecha, motivoBaja: m.nombre, pendienteBajaCredencial: true, bajaPadron: Object.assign({ motivoId: m.id, motivo: m.nombre, textoArchivo: m.textoArchivo || '', fecha: f.fecha, en: ahora }, marca) });
        if (!dig(a.cuit) && f.cuil) a.cuit = f.cuil;
        historial(a, 'baja', f.fecha);
        hecho.bajas++;
      } else if (f.clase === 'continua' && f.subtipo !== 'integrante') {
        if (!dig(a.cuit) && f.cuil) a.cuit = f.cuil;
        confirmar(a);
        if (f.aporte != null) { ultimoAporte(a, f); hecho.aportes++; }
      }
    });
    return hecho;
  }

  /** Fila del detalle guardado (sin el registro crudo). */
  const compacta = (f) => ({
    linea: f.linea, hoja: f.hoja || '', clase: f.clase, subtipo: f.subtipo, cuil: f.cuil || '', dni: f.dni || '', cuilArchivo: f.cuilArchivo || '', nombre: f.nombre || '', plan: f.plan || '', aporte: f.aporte, porCapita: f.porCapita == null ? null : f.porCapita,
    alertaPmo: !!f.alertaPmo, antes: f.antes, despues: f.despues, observacion: f.observacion || '', motivo: f.motivo ? f.motivo.nombre : '', fecha: f.fecha || '', afiliadoId: f.afiliadoId || null, numero: f.numero || ''
  });
  /** Detalle del lote: primero lo que cambia y los errores; los que siguen sin cambios completan hasta el tope. */
  function detalleDe(filas) {
    const quietas = (f) => f.clase === 'continua' && (f.subtipo === 'sinCambios' || f.subtipo === 'integrante');
    const importan = filas.filter((f) => !quietas(f));
    const elegidas = new Set(importan.slice(0, DETALLE_MAX).concat(filas.filter(quietas).slice(0, Math.max(0, DETALLE_MAX - importan.length))));
    return filas.filter((f) => elegidas.has(f)).map(compacta);
  }

  /**
   * Lote completo a partir del archivo ya leído (sincrónico: el número de lote y el de los afiliados nuevos
   * no se pisan con otra importación). Cambia db y devuelve el lote guardado en db.importacionesPadron.
   */
  function importarLectura(db, lectura, opciones) {
    const o = opciones || {};
    const v = validarOpciones(o);
    if (typeof o.nuevoId !== 'function') throw falla(500, 'Falta el generador de identificadores.');
    const ahora = o.ahora || new Date().toISOString();
    const interp = interpretar(lectura);
    const res = procesar(db, interp, { unidad: v.unidad, periodo: v.periodo, tipo: v.tipo, hoy: v.hoy, bloqueoLegal: o.bloqueoLegal, repetido: loteRepetido(db, { hash: o.hash, unidad: v.unidad, periodo: v.periodo }) });
    if (!res.filas.length) throw falla(400, 'El archivo no tiene registros de afiliados para importar.');
    const u = o.usuario || {};
    const lote = {
      id: o.nuevoId('lot'), numero: siguienteNumero(db), creadoEn: ahora,
      usuario: { id: u.id || null, nombre: u.nombre || u.usuario || 'Sistema', usuario: u.usuario || '' },
      unidad: v.unidad, unidadNombre: nombreUnidad(v.unidad), periodo: v.periodo, periodoNombre: etiquetaPeriodo(v.periodo), tipo: v.tipo, tipoNombre: tipoPorId(v.tipo).nombre,
      archivo: { nombre: texto(o.nombre || 'padron.txt', 200), tamano: num(o.tamano), hash: o.hash || '', formato: lectura.formato || '', detalle: lectura.detalle || '' },
      columnas: interp.columnas, resumen: res.resumen, avisos: res.avisos
    };
    lote.aplicado = Object.assign({ en: ahora }, aplicar(db, res.filas, lote, { nuevoId: o.nuevoId, ahora, hoy: v.hoy }));
    lote.filas = detalleDe(res.filas);
    lote.recortadas = res.filas.length - lote.filas.length;
    if (!Array.isArray(db.importacionesPadron)) db.importacionesPadron = [];
    db.importacionesPadron.push(lote);
    return lote;
  }
  /** Lo mismo desde los bytes del archivo (lo usan el servidor y la demostración). */
  async function importar(db, opciones) {
    const o = opciones || {};
    validarOpciones(o);
    const lectura = await leerArchivo(o.bytes, o.nombre, { disenos: disenosDe(db) });
    return importarLectura(db, lectura, Object.assign({}, o, { tamano: o.tamano || aBytes(o.bytes).length }));
  }
  /** Vista previa desde los bytes: { lectura, interp, resultado }. No cambia nada. */
  async function previsualizar(db, opciones) {
    const o = opciones || {};
    const v = validarOpciones(o);
    const lectura = await leerArchivo(o.bytes, o.nombre, { disenos: disenosDe(db) });
    const interp = interpretar(lectura);
    return { lectura: { formato: lectura.formato, detalle: lectura.detalle, hojas: (lectura.hojas || []).length }, interp, resultado: procesar(db, interp, Object.assign({}, o, v, { repetido: loteRepetido(db, { hash: o.hash, unidad: v.unidad, periodo: v.periodo }) })) };
  }

  /* ======================================================================
     Archivo de ejemplo (ancho fijo, mismo diseño de registro)
     ====================================================================== */
  function azar(semilla) {
    let h = 2166136261;
    for (let i = 0; i < semilla.length; i++) { h ^= semilla.charCodeAt(i); h = Math.imul(h, 16777619); }
    if (!h) h = 1;
    return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000000) / 1000000; };
  }
  /** CUIL/CUIT válido para un DNI: 20 (varón), 27 (mujer), 30 (empresa); si el dígito da 10, 23 o 33. */
  function cuilDe(dni, prefijo) {
    const d = String(dni).padStart(8, '0').slice(-8);
    const calcular = (pre) => { const s = pre + d; const ps = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]; const t = ps.reduce((a, p, i) => a + p * Number(s[i]), 0); const v = 11 - (t % 11); return v === 11 ? `${s}0` : v === 10 ? null : `${s}${v}`; };
    return calcular(prefijo) || calcular(prefijo === '30' ? '33' : '23') || calcular('24') || `${prefijo}${d}9`;
  }
  const mayus = (s) => String(s || '').replace(/ñ/g, '\u0001').replace(/Ñ/g, '\u0002').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0001/g, 'ñ').replace(/\u0002/g, 'Ñ').toUpperCase();
  const APELLIDOS_EJ = ['GONZALEZ', 'RODRIGUEZ', 'FERNANDEZ', 'LOPEZ', 'MARTINEZ', 'GOMEZ', 'DIAZ', 'ROMERO', 'SUAREZ', 'ALVAREZ', 'TORRES', 'RUIZ', 'RAMIREZ', 'FLORES', 'ACOSTA', 'MEDINA', 'HERRERA', 'AGUIRRE', 'PERALTA', 'IBAÑEZ', 'CASTRO', 'MOLINA', 'ORTIZ', 'SILVA'];
  const NOMBRES_EJ = { F: ['MARIA LAURA', 'CAMILA', 'VALENTINA', 'LUCIA BELEN', 'FLORENCIA', 'MICAELA', 'AGUSTINA', 'ROCIO'], M: ['JUAN PABLO', 'MATIAS', 'NICOLAS', 'FEDERICO', 'MARTIN', 'LUCAS EZEQUIEL', 'GONZALO', 'SANTIAGO'] };
  const CUIT_EMPLEADOR = { care: '71548221', celius: '71223344', myc: '70998877' };

  /**
   * Archivo de ejemplo para probar el circuito con un clic: un TXT de ancho fijo con el diseño de fábrica,
   * armado con el padrón actual (altas con Ficha aprobada, altas sin ficha, un reingreso, bajas con motivo,
   * los que continúan con cambios de aporte y algunos registros con error). Siempre igual para la misma
   * unidad, período y tipo. Devuelve { nombre, texto }.
   */
  function ejemplo(db, opciones) {
    const o = opciones || {};
    const unidad = V.idUnidad(o.unidad) || 'care';
    const periodo = o.periodo || fechas.periodo(o.hoy || fechas.hoy());
    const tipo = o.tipo || 'consolidado';
    // En el período en curso, el archivo no trae movimientos con fecha posterior a hoy
    const hoyEj = o.hoy || fechas.hoy();
    const tope = fechas.periodo(hoyEj) === periodo ? Number(hoyEj.slice(8, 10)) : 31;
    const dia = (n) => fechas.diaDelPeriodo(periodo, Math.max(1, Math.min(n, tope)));
    const bloqueoLegal = typeof o.bloqueoLegal === 'function' ? o.bloqueoLegal : null;
    const rnd = azar(`${unidad}|${periodo}|${tipo}`);
    const ent = (a, z) => a + Math.floor(rnd() * (z - a + 1));
    const ini = `${periodo}-01`, fin = fechas.ultimoDia(periodo);
    const dz = DISENOS[0];
    const regs = [];
    const empleador = cuilDe(CUIT_EMPLEADOR[unidad] || '71548221', '30');
    const afis = L(db, 'afiliados').filter((a) => unidadDeAfiliado(db, a) === unidad && V.dniNorm(a.dni) && String(a.alta || '') <= fin);
    const porNumero = (a, z) => String(a.numero).localeCompare(String(z.numero));
    const minimo = V.aporteMinimoPmo(db).monto;
    const quitar = (lista, n) => { const out = []; const pool = lista.slice(); while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]); return out; };
    const persona = (a) => ({ cuil: dig(a.cuit).length === 11 ? dig(a.cuit) : cuilDe(V.dniNorm(a.dni), a.sexo === 'F' ? '27' : '20'), dni: V.dniNorm(a.dni), nombre: mayus(`${a.apellido || ''} ${a.nombre || ''}`), sexo: a.sexo === 'F' || a.sexo === 'M' ? a.sexo : '', nacimiento: a.nacimiento || '' });
    const aporteBase = (a) => { const ua = a.ultimoAporte && num(a.ultimoAporte.monto); return ua > 0 ? ua : num(a.aportePerCapita) > 0 ? num(a.aportePerCapita) * calc.capitasDe(a) : ent(21, 68) * 1000 + ent(0, 99) * 10; };
    const usados = new Set();
    const agregar = (x) => { regs.push(x); if (x.cuil) usados.add(x.cuil); };
    const conAltas = tipo !== 'bajas', conBajas = tipo !== 'altas', conContinuan = tipo === 'consolidado';
    // Cuántas altas sin ficha: las pedidas, o 12 si la unidad casi no tiene padrón todavía (primera carga), si no 5
    const nActivos = afis.filter((a) => a.origen !== 'ficha' && a.estado === 'activo').length;
    const nAltas = o.altas != null ? Math.max(0, Math.min(40, Math.floor(Number(o.altas) || 0))) : nActivos < 10 ? 12 : 5;
    // Afiliados que entraron por una Ficha aprobada (con aportes) y todavía no figuran en un padrón de ARCA
    const porFicha = afis.filter((a) => a.origen === 'ficha' && a.estado === 'activo' && !confirmado(a) && ['unico', 'hibrido', 'pmo'].includes(modalidadAfiliado(db, a))).sort(porNumero);
    const legales = afis.filter((a) => a.origen !== 'ficha' && estaActivo(a) && bloqueoLegal && bloqueoLegal(a));
    const activos = afis.filter((a) => a.origen !== 'ficha' && a.estado === 'activo' && !legales.includes(a)).sort(porNumero);
    const deBaja = afis.filter((a) => a.estado === 'baja' && a.baja && a.baja < ini && !V.enListaNegra(db, [{ tipo: 'dni', valor: V.dniNorm(a.dni) }]).length).sort(porNumero);
    if (conAltas) {
      porFicha.forEach((a) => { const p = persona(a); agregar(Object.assign(p, { mov: 'A', fecha: dia(ent(2, 12)), aporte: Math.max(minimo + 2500, aporteBase(a)) + ent(0, 40) * 100, capitas: calc.capitasDe(a) })); });
      // Reingreso de alguien que estaba de baja
      quitar(deBaja, 1).forEach((a) => { const p = persona(a); agregar(Object.assign(p, { mov: 'A', fecha: dia(ent(3, 15)), aporte: ent(24, 52) * 1000 + ent(0, 9) * 100, capitas: calc.capitasDe(a) })); });
      // Altas sin ficha previa (la última, con un aporte por debajo del mínimo PMO)
      const dnis = new Set(L(db, 'afiliados').map((a) => V.dniNorm(a.dni)));
      for (let k = 0; k < nAltas; k++) {
        let dni;
        do dni = String(ent(36000000, 45999999)); while (dnis.has(dni) || V.enListaNegra(db, [{ tipo: 'dni', valor: dni }]).length);
        dnis.add(dni);
        const sexo = k % 2 ? 'M' : 'F';
        const nac = fechas.sumarDias(ini, -Math.round(ent(23, 48) * 365.25 + ent(0, 300)));
        const ap = k === nAltas - 1 ? Math.round(minimo * 0.75 / 10) * 10 + 50 : ent(minimo / 1000 + 4, 62) * 1000 + ent(0, 9) * 100;
        agregar({ cuil: cuilDe(dni, sexo === 'F' ? '27' : '20'), dni, nombre: `${APELLIDOS_EJ[ent(0, APELLIDOS_EJ.length - 1)]} ${NOMBRES_EJ[sexo][ent(0, 7)]}`, sexo, nacimiento: nac, mov: 'A', fecha: dia(ent(1, 20)), aporte: ap, capitas: 1 });
      }
    }
    // Bajas: 4 en un padrón grande; en uno chico, una cada cinco activos. El ejemplo no da de baja a quien
    // tiene trámites en otros módulos (autorizaciones, telemedicina, legales…), para no cortar esos recorridos.
    const nBajas = activos.length >= 20 ? 4 : Math.floor(activos.length / 5);
    const tramites = new Set();
    Object.keys(db || {}).forEach((k) => { if (k === 'afiliados' || /credencial|padron/i.test(k) || !Array.isArray(db[k])) return; db[k].forEach((x) => { if (x && x.afiliadoId) tramites.add(x.afiliadoId); }); });
    const libres = activos.filter((a) => !tramites.has(a.id));
    const bajas = conBajas ? quitar(libres.length >= nBajas ? libres : activos, nBajas) : [];
    // Los que continúan: primero los que ya vinieron en un lote anterior (así se ve el cambio de aporte)
    const quedan = activos.filter((a) => !bajas.includes(a));
    const yaInformados = conContinuan ? quitar(quedan.filter((a) => a.ultimoAporte), 18) : [];
    const continuan = conContinuan ? yaInformados.concat(quitar(quedan.filter((a) => !a.ultimoAporte), 18 - yaInformados.length)) : [];
    if (conBajas) {
      const motivos = ['01', '02', '03', '05'];
      bajas.forEach((a, k) => { const p = persona(a); agregar(Object.assign(p, { mov: 'B', fecha: dia(ent(5, 25)), motivo: motivos[k % motivos.length], aporte: null, capitas: null })); });
      // Una baja de alguien con medida cautelar: no se puede aplicar (va a errores)
      legales.slice(0, 1).forEach((a) => { const p = persona(a); agregar(Object.assign(p, { mov: 'B', fecha: dia(10), motivo: '03', aporte: null, capitas: null })); });
    }
    continuan.forEach((a, k) => {
      const b = aporteBase(a);
      const cambia = k % 3 === 0;
      const factor = cambia ? 1 + (ent(3, 12) / 100) * (k % 2 ? -1 : 1) : 1;
      agregar(Object.assign(persona(a), { mov: ' ', fecha: '', aporte: Math.round(b * factor / 10) * 10, capitas: calc.capitasDe(a) }));
    });
    // Registros con error (se muestran aparte y no frenan el resto)
    const primero = regs[0];
    if (conAltas) {
      const dni = String(ent(30000000, 35999999));
      const bueno = cuilDe(dni, '20');
      agregar({ cuil: bueno.slice(0, 10) + String((Number(bueno[10]) + 3) % 10), dni, nombre: `${APELLIDOS_EJ[ent(0, 23)]} ${NOMBRES_EJ.M[ent(0, 7)]}`, sexo: 'M', nacimiento: '1990-05-14', mov: 'A', fecha: dia(7), aporte: 38500, capitas: 1 });
      const ln = L(db, 'listaNegra').find((x) => x.tipo === 'cuit' && V.cuitValido(x.valor));
      const fl = ln ? L(db, 'fichas').find((f) => f.id === ln.fichaId) : null;
      const tl = (fl && fl.titular) || {};
      if (ln) agregar({ cuil: ln.valor, dni: V.dniDeCuit(ln.valor), nombre: mayus(`${tl.apellido || APELLIDOS_EJ[ent(0, 23)]} ${tl.nombre || NOMBRES_EJ.M[ent(0, 7)]}`), sexo: tl.sexo || '', nacimiento: tl.nacimiento || '', mov: 'A', fecha: dia(9), aporte: 41200, capitas: 1 });
      const enCurso = L(db, 'fichas').find((f) => V.idUnidad(f.unidad) === unidad && ['traspaso', 'clave_fiscal', 'por_aprobar', 'firma_medico'].includes(f.estado) && f.titular && dig(f.titular.cuit).length === 11 && !L(db, 'afiliados').some((a) => dig(a.cuit) === dig(f.titular.cuit)));
      if (enCurso) agregar({ cuil: dig(enCurso.titular.cuit), dni: V.dniNorm(enCurso.titular.dni), nombre: mayus(`${enCurso.titular.apellido || ''} ${enCurso.titular.nombre || ''}`), sexo: enCurso.titular.sexo || '', nacimiento: enCurso.titular.nacimiento || '', mov: 'A', fecha: dia(11), aporte: 45600, capitas: 1 });
    }
    if (conBajas) { const dni = String(ent(30000000, 35999999)); agregar({ cuil: cuilDe(dni, '27'), dni, nombre: `${APELLIDOS_EJ[ent(0, 23)]} ${NOMBRES_EJ.F[ent(0, 7)]}`, sexo: 'F', nacimiento: '1984-09-02', mov: 'B', fecha: dia(12), motivo: '02', aporte: null, capitas: null }); }
    if (primero) regs.push(Object.assign({}, primero));
    regs.push({ cuil: '', dni: '', nombre: `${APELLIDOS_EJ[ent(0, 23)]} ${NOMBRES_EJ.F[ent(0, 7)]}`, sexo: 'F', nacimiento: '', mov: conAltas ? 'A' : 'B', fecha: dia(4), motivo: conAltas ? '' : '01', aporte: conAltas ? 29900 : null, capitas: 1 });
    // Ordenado por CUIL, como un padrón real (los que no tienen CUIL, al final)
    regs.sort((a, z) => (a.cuil ? 0 : 1) - (z.cuil ? 0 : 1) || String(a.cuil).localeCompare(String(z.cuil)));
    const campo = (c) => dz.campos.find((x) => x.campo === c);
    const izq = (v, c) => String(v == null ? '' : v).slice(0, campo(c).largo).padEnd(campo(c).largo, ' ');
    const ceros = (v, c) => (v == null || v === '' ? ''.padEnd(campo(c).largo, ' ') : String(v).slice(-campo(c).largo).padStart(campo(c).largo, '0'));
    const aaaammdd = (iso) => (iso ? String(iso).replace(/-/g, '').slice(0, 8) : '');
    const lineas = regs.map((x) => [
      izq(x.cuil, 'cuil'), izq(x.dni ? 'DU' : '', 'tipoDoc'), ceros(x.dni, 'dni'), izq(x.nombre, 'apellidoNombre'), izq(x.sexo, 'sexo'), izq(aaaammdd(x.nacimiento), 'nacimiento'), izq('00', 'parentesco'), izq(empleador, 'cuitEmpleador'),
      izq(x.mov, 'movimiento'), izq(aaaammdd(x.fecha), 'fecha'), izq(x.motivo || '', 'motivo'), ceros(x.aporte == null ? null : Math.round(x.aporte * 100), 'aporte'), ceros(x.capitas == null ? null : x.capitas, 'capitas'), izq(periodo.replace('-', ''), 'periodo')
    ].join(''));
    return { nombre: `padron-arca-sss-${unidad}-${periodo.replace('-', '')}-ejemplo.txt`, texto: `${lineas.join('\r\n')}\r\n` };
  }

  return {
    TIPOS, tipoPorId, MAX_BYTES, MAX_REGISTROS, DETALLE_MAX, ROLES_OPERAN, ROLES_CONSULTAN, puedeImportar, veImportador, nombreUnidad,
    DISENOS, disenosDe, CAMPOS, NOMBRE_CAMPO, nombreCampo, MOTIVOS_BAJA, SIN_MOTIVO, motivoDe, ERRORES, ESTADO_TXT,
    leerArchivo, leerTexto, decodificar, interpretar, normalizar, movimiento, fechaIso, periodoIso, partirNombre, titulo,
    unidadDeAfiliado, planPmo, etiquetaPlan, cruzar, resumir, procesar, validarOpciones, siguienteNumero, loteRepetido, aplicar, detalleDe, importarLectura, importar, previsualizar,
    ejemplo, cuilDe, etiquetaPeriodo
  };
});
