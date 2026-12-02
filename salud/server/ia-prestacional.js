/* ==========================================================================
   Sistema de Gestión en Salud · IA del módulo prestacional
   Lee con Claude los documentos del legajo de un prestador:
   · Habilitaciones (PDF o foto) → tipo, número, organismo, fechas, domicilio.
   · Contratos (PDF o foto) → vigencia, plazos de pago y presentación,
     modalidad, cláusula de actualización.
   · Planillas de valores → ítems (código, descripción, valor).
   · Detalle de facturación → líneas (fecha, afiliado, código, cantidad, importe).
   Las planillas Excel o CSV no se transcriben con el modelo: Claude solo
   identifica la estructura (fila de encabezados y columnas) sobre una muestra
   y el servidor aplica ese mapeo a todas las filas, así los importes son
   exactos y una planilla de miles de ítems se procesa en segundos. Sin IA,
   se usa una detección por nombres de columna.
   ========================================================================== */
'use strict';

const agente = require('./agente.js');
const planillas = require('./planillas.js');
const prest = require('../js/core/prestacional.js');

const S = (description) => (description ? { type: 'string', description } : { type: 'string' });
const I = (description) => ({ type: 'integer', description });
const N = (description) => ({ type: 'number', description });
const B = (description) => ({ type: 'boolean', description });
const E = (valores, description) => ({ type: 'string', enum: valores, description });
const objeto = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const CONFIANZA = E(['alta', 'media', 'baja']);
const FECHA = 'AAAA-MM-DD o vacío';

const ESQUEMAS = {
  habilitacion: objeto({
    es_habilitacion: B('false si el archivo no es una habilitación, matrícula, inscripción, póliza o certificado de un prestador de salud'),
    tipo: E(prest.TIPOS_HABILITACION), organismo: S('Organismo que la otorga'), numero: S('Número de habilitación, disposición, resolución, matrícula o póliza'), expediente: S(),
    titular: S('Razón social o nombre del titular'), cuit: S('Solo dígitos o vacío'), domicilio: S('Calle y número del establecimiento habilitado'), localidad: S(), provincia: S(), codigo_postal: S(),
    fecha_otorgamiento: S(FECHA), vencimiento: S(FECHA), alcance: S('Servicios, especialidades, camas o actividades habilitadas'), observaciones: S('Datos dudosos o ilegibles'), confianza: CONFIANZA
  }),
  contrato: objeto({
    es_contrato: B('false si no es un contrato o convenio con un prestador'), numero: S(), prestador: S('Razón social del prestador'), cuit: S('Solo dígitos o vacío'), objeto: S('Qué servicios cubre'),
    modalidad: E(prest.MODALIDADES), vigencia_desde: S(FECHA), vigencia_hasta: S(FECHA), renovacion_automatica: B(), preaviso_dias: I('Días de preaviso para rescindir o no renovar (0 si no figura)'),
    plazo_pago_dias: I('Días para pagar la facturación (0 si no figura)'), plazo_presentacion_dias: I('Días para presentar la facturación (0 si no figura)'), actualizacion: S('Cláusula de actualización de valores, tal como figura'),
    tope_mensual: N('Tope de facturación mensual (0 si no hay)'), observaciones: S(), confianza: CONFIANZA
  }),
  valores: objeto({
    es_planilla: B('false si no es una planilla o listado de valores, aranceles o nomenclador'), prestador: S(), vigencia_desde: S(FECHA), grupo: S('Nombre corto de la lista: «Valores ambulatorios», «Módulos de internación»…'),
    items: { type: 'array', items: objeto({ codigo: S(), descripcion: S(), valor: N('Valor final por unidad en pesos, como número'), ambito: E(prest.AMBITOS), tipo: E(prest.TIPOS_ITEM), requiere_autorizacion: B() }) },
    observaciones: S(), confianza: CONFIANZA
  }),
  factura: objeto({
    es_factura: B('false si no es una factura o detalle de facturación de prestaciones'), tipo_comprobante: S(), punto_venta: S(), numero: S(), fecha: S(FECHA), periodo: S('Mes facturado AAAA-MM'),
    importe_total: N(), ambito: E(['Ambulatorio', 'Internación']),
    lineas: { type: 'array', items: objeto({ fecha: S(FECHA), afiliado: S('Número y/o nombre del afiliado'), codigo: S(), descripcion: S(), cantidad: N(), importe: N('Importe total de la línea'), autorizacion: S('Número de autorización u orden, o vacío') }) },
    observaciones: S(), confianza: CONFIANZA
  }),
  estructura: objeto({
    hojas: { type: 'array', items: objeto({
      nombre: S(), usar: B('false si la hoja no tiene ítems (portada, notas)'), fila_encabezado: I('Índice de la fila de encabezados (-1 si no hay)'),
      col_codigo: I('Índice de columna o -1'), col_descripcion: I('Índice o -1'), col_valor: I('Índice de la columna con el valor final por unidad o importe de la línea'), col_valor_suma: I('Otra columna a SUMAR al valor (por ejemplo, gastos cuando no hay total), o -1'),
      col_fecha: I('Índice o -1'), col_afiliado: I('Índice o -1'), col_cantidad: I('Índice o -1'), col_autorizacion: I('Índice o -1'),
      ambito: E(prest.AMBITOS), grupo: S('Nombre corto para esta hoja')
    }) },
    vigencia_desde: S(FECHA), observaciones: S(), confianza: CONFIANZA
  })
};

const INSTRUCCIONES = {
  habilitacion: (hoy) => `Extraé los datos de esta habilitación o documento de un prestador de salud argentino (sanatorio, clínica, hospital, farmacia, centro odontológico o médico). Hoy es ${hoy}. Fechas en AAAA-MM-DD (en Argentina se escriben día/mes/año). Si el documento indica una vigencia en años desde la fecha de otorgamiento, calculá el vencimiento. No inventes datos: si algo no figura, dejalo vacío e indicá lo dudoso en observaciones.`,
  contrato: (hoy) => `Extraé las condiciones principales de este contrato entre una empresa de medicina prepaga y un prestador de salud. Hoy es ${hoy}. Fechas en AAAA-MM-DD. Si la vigencia se expresa en meses o años desde la firma, calculá la fecha de fin. No inventes datos: lo que no figure queda vacío o en 0.`,
  valores: (hoy) => `Transcribí todos los ítems de esta planilla de valores (aranceles o nomenclador) de un prestador de salud argentino. Hoy es ${hoy}.
- Un ítem por código. Si hay columnas de honorarios y gastos y una de total, usá el total; si no hay total, sumá honorarios y gastos.
- Valores como número en pesos, sin separadores de miles y con punto decimal. Si los valores están en unidades (galenos, UG), indicalo en observaciones y transcribí el valor en pesos si figura.
- vigencia_desde: desde cuándo rigen los valores, si figura.
- No inventes ítems ni valores; si algo no se lee, indicalo en observaciones y bajá la confianza.`,
  factura: (hoy) => `Extraé el detalle de esta factura de un prestador de salud a una empresa de medicina prepaga. Hoy es ${hoy}. Una línea por prestación facturada: fecha, afiliado, código de la práctica, descripción, cantidad e importe total de la línea. Importes como número. Fechas en AAAA-MM-DD. No inventes datos.`
};

function muestra(hojas) {
  return hojas.slice(0, 4).map((h) => `Hoja «${h.nombre}» (${h.filas.length} filas). Primeras filas (índice: celdas separadas por « | », columnas numeradas desde 0):\n${h.filas.slice(0, 40).map((f, i) => `${i}: ${f.map((c, j) => `[${j}] ${String(c).slice(0, 60)}`).join(' | ')}`).join('\n')}`).join('\n\n');
}

/** Estructura de las hojas: con IA si está disponible, si no por nombres de columna. */
async function estructura(hojas, tipo, conIA, hoy) {
  if (conIA) {
    const r = await agente.extraerJson({
      texto: `Estas son las primeras filas de una planilla de ${tipo === 'valores' ? 'valores (aranceles o nomenclador) de un prestador de salud' : 'facturación de prestaciones de un prestador de salud'}. Hoy es ${hoy}. Para cada hoja indicá la fila de encabezados y en qué columna está cada dato. ${tipo === 'valores' ? 'El valor es el importe final por unidad: si hay columna de total, esa; si hay honorarios y gastos sin total, poné una en col_valor y la otra en col_valor_suma.' : 'El valor es el importe total de cada línea.'} Si una hoja no tiene ítems, marcala con usar=false. Si en la planilla figura desde cuándo rigen los valores, indicalo en vigencia_desde.\n\n${muestra(hojas)}`,
      esquema: ESQUEMAS.estructura,
      maxTokens: 6000
    });
    return { hojas: hojas.slice(0, 4).map((h, i) => Object.assign({ filas: h.filas }, r.hojas[i] || { usar: false })), vigencia_desde: r.vigencia_desde, observaciones: r.observaciones, confianza: r.confianza, conIA: true };
  }
  const campos = tipo === 'valores' ? ['codigo', 'descripcion', 'valor'] : ['codigo', 'descripcion', 'valor', 'fecha', 'afiliado', 'cantidad', 'autorizacion'];
  return {
    hojas: hojas.map((h) => {
      const d = prest.detectarColumnas(h.filas, campos);
      const c = (d && d.columnas) || {};
      return { nombre: h.nombre, filas: h.filas, usar: !!(d && c.codigo != null && c.valor != null), fila_encabezado: d ? d.filaEncabezado : -1, col_codigo: c.codigo ?? -1, col_descripcion: c.descripcion ?? -1, col_valor: c.valor ?? -1, col_valor_suma: -1, col_fecha: c.fecha ?? -1, col_afiliado: c.afiliado ?? -1, col_cantidad: c.cantidad ?? -1, col_autorizacion: c.autorizacion ?? -1, ambito: /internac/i.test(h.nombre) ? 'Internación' : 'Ambos', grupo: h.nombre };
    }),
    vigencia_desde: '', observaciones: 'Columnas detectadas por sus nombres (sin IA): revisá la vista previa.', confianza: 'media', conIA: false
  };
}
const col = (n) => (Number.isInteger(n) && n >= 0 ? n : undefined);
function sumarColumna(filas, h) {
  if (col(h.col_valor_suma) == null) return filas;
  return filas.map((f, i) => (i <= h.fila_encabezado ? f : Object.assign([], f, { [h.col_valor]: String((prest.importe(f[h.col_valor]) || 0) + (prest.importe(f[h.col_valor_suma]) || 0)) })));
}

/** Lee un documento del prestador. tipo: habilitacion | contrato | valores | factura. */
async function leer({ tipo, buffer, mime, nombre, hoy }) {
  if (!ESQUEMAS[tipo]) throw Object.assign(new Error('Tipo de documento inválido.'), { status: 400 });
  const conIA = agente.disponible().disponible;
  if ((tipo === 'valores' || tipo === 'factura') && planillas.esPlanilla(mime, nombre)) {
    const hojas = planillas.leerPlanilla(buffer, mime, nombre);
    if (!hojas.length) throw Object.assign(new Error('La planilla está vacía.'), { status: 400 });
    const e = await estructura(hojas, tipo, conIA, hoy);
    const usadas = e.hojas.filter((h) => h.usar && col(h.col_codigo) != null && col(h.col_valor) != null);
    if (!usadas.length) throw Object.assign(new Error('No se encontraron columnas de código y valor en la planilla.'), { status: 400 });
    const mapeo = (h) => ({ filaEncabezado: Math.max(0, h.fila_encabezado), columnas: { codigo: col(h.col_codigo), descripcion: col(h.col_descripcion), valor: col(h.col_valor), fecha: col(h.col_fecha), afiliado: col(h.col_afiliado), cantidad: col(h.col_cantidad), autorizacion: col(h.col_autorizacion) } });
    const base = { origen: 'planilla', conIA: e.conIA, vigencia_desde: e.vigencia_desde || '', observaciones: e.observaciones || '', confianza: e.confianza || 'media', hojas: usadas.map((h) => ({ nombre: h.nombre, filas: h.filas.length, encabezado: h.fila_encabezado, columnas: mapeo(h).columnas })) };
    if (tipo === 'valores') return Object.assign(base, { es_planilla: true, grupos: usadas.map((h) => ({ grupo: h.grupo || h.nombre, ambito: h.ambito || 'Ambos', items: prest.itemsDesdeFilas(sumarColumna(h.filas, h), Object.assign(mapeo(h), { ambito: h.ambito || 'Ambos' })) })).filter((g) => g.items.length) });
    return Object.assign(base, { es_factura: true, lineas: usadas.flatMap((h) => prest.lineasDesdeFilas(sumarColumna(h.filas, h), mapeo(h))) });
  }
  if (!conIA) throw Object.assign(new Error(agente.disponible().motivo), { status: 503 });
  const datos = await agente.extraerJson({ bloques: [agente.bloqueArchivo(buffer, mime)], texto: INSTRUCCIONES[tipo](hoy), esquema: ESQUEMAS[tipo], maxTokens: tipo === 'valores' ? 64000 : tipo === 'factura' ? 32000 : 4000 });
  if (tipo === 'valores') {
    const items = (datos.items || []).filter((i) => i.codigo && Number.isFinite(Number(i.valor))).map((i) => ({ codigo: String(i.codigo).trim(), descripcion: i.descripcion || '', valor: Math.round(Number(i.valor) * 100) / 100, ambito: i.ambito || 'Ambos', tipo: i.tipo || 'Práctica', requiereAutorizacion: !!i.requiere_autorizacion }));
    return Object.assign({ origen: 'documento', conIA: true }, datos, { grupos: [{ grupo: datos.grupo || 'Valores generales', ambito: 'Ambos', items }] });
  }
  return Object.assign({ origen: 'documento', conIA: true }, datos);
}

module.exports = { leer, ESQUEMAS };
