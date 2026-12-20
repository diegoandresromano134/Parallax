/* ==========================================================================
   Sistema de Gestión en Salud · Módulo Prestacional (núcleo)
   ---------------------------------------------------------------------------
   Prestadores y sus convenios: habilitaciones, contratos, listas de valores
   versionadas, auditorías y liquidación de facturas.
   · Valor vigente: el de la última versión APROBADA cuya vigencia cubre la
     fecha de la prestación. Las versiones pendientes nunca se usan para
     liquidar.
   · Comparativo ítem por ítem entre versiones (porcentaje exacto, promedio,
     mediana, ponderado por consumo e impacto mensual estimado).
   · Valorización de una factura contra el convenio: diferencias de valor,
     códigos sin convenio, falta de autorización, duplicados, débitos de
     auditoría e internaciones sin auditoría compartida.
   · Aprobación: devuelve las operaciones (liquidación aprobada, auditorías
     aplicadas y la factura en «Facturas de gastos») para que las aplique el
     servidor o la demostración.
   Sirve en el navegador (SALUD.prestacional) y en el servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.prestacional = factory(root.SALUD.calculos);
  }
})(typeof self !== 'undefined' ? self : this, function (calc) {
  'use strict';

  const { fechas, r2 } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /* ---------- Catálogos (editables) ---------- */
  const TIPOS_PRESTADOR = ['Sanatorio', 'Clínica', 'Hospital', 'Red de Farmacia', 'Red de Odontología', 'Médico Particular'];
  const ESPECIALIDADES = ['Alergia e inmunología', 'Cardiología', 'Cirugía general', 'Clínica médica', 'Dermatología', 'Diagnóstico por imágenes', 'Endocrinología', 'Fonoaudiología', 'Gastroenterología', 'Ginecología y obstetricia', 'Hematología', 'Infectología', 'Kinesiología', 'Medicina familiar', 'Nefrología', 'Neumonología', 'Neurología', 'Nutrición', 'Odontología', 'Oftalmología', 'Oncología', 'Otorrinolaringología', 'Pediatría', 'Psicología', 'Psiquiatría', 'Reumatología', 'Traumatología', 'Urología'];
  const TIPOS_HABILITACION = ['Habilitación sanitaria (Ministerio de Salud)', 'Habilitación municipal', 'Inscripción en la Superintendencia de Servicios de Salud', 'Habilitación de servicio o unidad', 'Habilitación de farmacia', 'Matrícula profesional', 'Seguro de mala praxis', 'Certificado de acreditación de calidad', 'Otra'];
  const MODALIDADES = ['Por prestación (nomenclador)', 'Por módulo', 'Por cápita', 'Por día de internación', 'Mixta'];
  const AMBITOS = ['Ambulatorio', 'Internación', 'Ambos'];
  const TIPOS_ITEM = ['Consulta', 'Práctica', 'Módulo', 'Día de internación', 'Honorario', 'Gastos', 'Medicamento', 'Material descartable', 'Prótesis', 'Otro'];
  const RESULTADOS_AUDITORIA = ['Conforme', 'Con observaciones', 'No conforme'];
  const MOTIVOS_DEBITO = ['Valor superior al convenio', 'Práctica sin valor en el convenio', 'Sin autorización previa', 'Prestación duplicada', 'Días de internación no justificados', 'Práctica no realizada o no documentada', 'Afiliado sin cobertura a la fecha de la práctica', 'Débito de auditoría', 'Ajuste manual', 'Otro'];
  const MOTIVO_SIN_COBERTURA = 'Afiliado sin cobertura a la fecha de la práctica';

  /* ---------- Empresas y zonas de la red ---------- */
  /** Las tres empresas del grupo. Un prestador puede atender a una, dos o las tres (sin dato: las tres). */
  const EMPRESAS = [{ id: 'care', nombre: 'Care Salud' }, { id: 'celius', nombre: 'Celius' }, { id: 'myc', nombre: 'MyC' }];
  const EMPRESAS_ANTERIORES = { celsius: 'celius', mic: 'myc' };
  const idEmpresa = (u) => { const k = sinTildes(u).replace(/[^a-z]/g, ''); const x = EMPRESAS_ANTERIORES[k] || k; return EMPRESAS.some((e) => e.id === x) ? x : (k === 'caresalud' ? 'care' : ''); };
  const nombreEmpresa = (u) => { const e = EMPRESAS.find((x) => x.id === idEmpresa(u)); return e ? e.nombre : ''; };
  const unidadesDe = (p) => { const u = Array.isArray(p && p.unidades) ? p.unidades.map(idEmpresa).filter(Boolean) : []; return u.length ? Array.from(new Set(u)) : EMPRESAS.map((e) => e.id); };
  /** Zonas geográficas de la red (Buscador de valores y consumo por zona). */
  const ZONAS = ['CABA', 'Zona Sur', 'Zona Oeste', 'Zona Norte', 'Interior'];
  const PARTIDOS_ZONA = {
    'Zona Sur': ['avellaneda', 'lanus', 'lomas de zamora', 'banfield', 'temperley', 'quilmes', 'bernal', 'berazategui', 'florencio varela', 'almirante brown', 'adrogue', 'burzaco', 'esteban echeverria', 'monte grande', 'ezeiza', 'wilde', 'sarandi', 'gerli', 'remedios de escalada'],
    'Zona Oeste': ['la matanza', 'san justo', 'ramos mejia', 'moron', 'haedo', 'castelar', 'ituzaingo', 'hurlingham', 'merlo', 'moreno', 'tres de febrero', 'caseros', 'ciudadela', 'gonzalez catan', 'laferrere', 'padua'],
    'Zona Norte': ['vicente lopez', 'olivos', 'florida', 'munro', 'san isidro', 'martinez', 'beccar', 'acassuso', 'san fernando', 'tigre', 'pacheco', 'general pacheco', 'san martin', 'villa ballester', 'pilar', 'escobar', 'malvinas argentinas', 'jose c. paz', 'san miguel']
  };
  /** Zona de un prestador: la cargada (si es una de las cinco) o la que corresponde a su localidad o partido. */
  function zonaDe(p) {
    if (!p) return 'Interior';
    const z = sinTildes(p.zona);
    const exacta = ZONAS.find((x) => sinTildes(x) === z);
    if (exacta) return exacta;
    if (/oeste/.test(z)) return 'Zona Oeste';
    if (/sur/.test(z)) return 'Zona Sur';
    if (/norte/.test(z)) return 'Zona Norte';
    if (/interior/.test(z)) return 'Interior';
    const lugar = [p.partido, p.localidad].map(sinTildes);
    const enZona = Object.keys(PARTIDOS_ZONA).find((k) => lugar.some((l) => l && PARTIDOS_ZONA[k].includes(l)));
    if (enZona) return enZona;
    const prov = sinTildes(p.provincia || 'CABA');
    if (!prov || /caba|capital|ciudad aut/.test(prov)) return 'CABA';
    return 'Interior';
  }

  /* ---------- Prácticas comparables entre prestadores ---------- */
  /**
   * Cada práctica agrupa sus códigos del nomenclador (por prefijo) y toma uno de referencia para comparar el
   * valor convenido de cada prestador (el mismo código en todos, para que la comparación sea justa).
   */
  const PRACTICAS_ZONA = [
    { id: 'rx', nombre: 'Radiografías', referencia: '32.01.01', referenciaNombre: 'Radiografía de tórax (frente y perfil)', prefijos: ['32.01.'], palabras: ['radiografia', 'radiologia', 'rayos', 'rx', 'placa'] },
    { id: 'lab', nombre: 'Laboratorios', referencia: '66.01.01', referenciaNombre: 'Hemograma completo', prefijos: ['66.'], palabras: ['laboratorio', 'analisis', 'sangre', 'hemograma', 'bioquimica', 'orina'] },
    { id: 'eco', nombre: 'Ecografías', referencia: '34.02.01', referenciaNombre: 'Ecografía abdominal', prefijos: ['34.02.'], palabras: ['ecografia', 'eco', 'ultrasonido', 'doppler'] },
    { id: 'rmn', nombre: 'Resonancias / TAC', referencia: '34.04.01', referenciaNombre: 'Resonancia magnética de rodilla', prefijos: ['34.03.', '34.04.'], palabras: ['resonancia', 'rmn', 'tomografia', 'tac', 'tc'] },
    { id: 'consulta', nombre: 'Consultas especialistas', referencia: '42.01.01', referenciaNombre: 'Consulta médica en consultorio', prefijos: ['42.01.'], palabras: ['consulta', 'especialista', 'medico', 'consultorio', 'guardia'] },
    { id: 'kine', nombre: 'Kinesiología', referencia: '25.01.01', referenciaNombre: 'Kinesiología (sesión)', prefijos: ['25.01.'], palabras: ['kinesiologia', 'kinesio', 'rehabilitacion', 'fisioterapia', 'sesion'] },
    { id: 'mamo', nombre: 'Mamografías', referencia: '36.01.01', referenciaNombre: 'Mamografía bilateral', prefijos: ['36.01.'], palabras: ['mamografia', 'mamas'] },
    { id: 'ecg', nombre: 'Electrocardiogramas', referencia: '17.01.01', referenciaNombre: 'Electrocardiograma', prefijos: ['17.01.'], palabras: ['electrocardiograma', 'ecg', 'cardiologia'] }
  ];
  const practicaZona = (id) => PRACTICAS_ZONA.find((x) => x.id === id) || null;
  /** Práctica comparable de un código del nomenclador (o null si no es de las que compara el buscador). */
  function practicaDeCodigo(codigo) {
    const k = normCodigo(codigo);
    return PRACTICAS_ZONA.find((x) => x.prefijos.some((pre) => k.startsWith(normCodigo(pre)))) || null;
  }
  /** Prácticas que coinciden con un texto (nombre, palabras clave o el código de referencia), sin tildes. */
  function buscarPracticas(texto) {
    const t = sinTildes(texto).trim();
    if (!t) return PRACTICAS_ZONA.slice();
    const k = normCodigo(texto);
    return PRACTICAS_ZONA.filter((x) => sinTildes(x.nombre).includes(t) || x.palabras.some((w) => w.startsWith(t) || t.startsWith(w)) || sinTildes(x.referenciaNombre).includes(t) || (k.length >= 2 && /^\d/.test(k) && x.prefijos.some((pre) => k.startsWith(normCodigo(pre)) || normCodigo(pre).startsWith(k))));
  }

  /** Lista de un catálogo: la base más lo agregado, sin lo quitado. */
  function catalogo(db, id, base) {
    const c = L(db, 'catalogos').find((x) => x.id === id);
    const extra = (c && c.agregados) || [];
    const quitados = new Set((c && c.quitados) || []);
    return Array.from(new Set(base.concat(extra))).filter((x) => !quitados.has(x));
  }
  const tiposPrestador = (db) => catalogo(db, 'tiposPrestador', TIPOS_PRESTADOR);
  const especialidades = (db) => catalogo(db, 'especialidades', ESPECIALIDADES).sort((a, b) => a.localeCompare(b, 'es'));
  const esMedico = (p) => /m[eé]dico/i.test((p && p.tipo) || '') && /particular/i.test((p && p.tipo) || '');
  const nombre = (p) => (p ? p.nombreFantasia || p.razonSocial || p.nombre || '' : '');

  /* ---------- Importes y códigos ---------- */
  /** Interpreta importes con formato argentino ($ 1.234,56) o internacional (1234.56). */
  function importe(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v == null ? '' : v).replace(/[^\d,.-]/g, '');
    if (!s || !/\d/.test(s)) return null;
    const coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
    if (coma > -1 && punto > -1) s = coma > punto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (coma > -1) s = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if ((s.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  const normCodigo = (c) => String(c == null ? '' : c).toUpperCase().replace(/[\s.\-_/]/g, '');

  /** CSV o texto separado por tabulaciones → filas (detecta ; , o tabulación). */
  function leerCsv(texto) {
    const t = String(texto || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    const muestra = t.split('\n').filter((l) => l.trim()).slice(0, 15);
    const sep = ['\t', ';', ','].map((s) => [s, Math.max(0, ...muestra.map((l) => l.split(s).length))]).sort((a, b) => b[1] - a[1])[0][0];
    const filas = [];
    let fila = [], celda = '', comillas = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (comillas) {
        if (ch === '"' && t[i + 1] === '"') { celda += '"'; i++; } else if (ch === '"') comillas = false; else celda += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(celda.trim()); celda = ''; }
      else if (ch === '\n') { fila.push(celda.trim()); filas.push(fila); fila = []; celda = ''; }
      else celda += ch;
    }
    if (celda || fila.length) { fila.push(celda.trim()); filas.push(fila); }
    return filas.filter((f) => f.some((c) => c !== ''));
  }

  /** Detecta (sin IA) la fila de encabezados y las columnas de una planilla de valores o de facturación. */
  const CLAVES = {
    codigo: /^(c[oó]d|codigo|c[oó]digo|nomenclador|n[°º.]?\s*de\s*pr[aá]ctica|pr[aá]ctica\s*n)/i,
    descripcion: /(descrip|detalle|pr[aá]ctica|prestaci[oó]n|concepto|nombre|m[oó]dulo)/i,
    valor: /(valor|importe|precio|arancel|monto|total|honorario|\$)/i,
    fecha: /^(fecha|f\.?\s*prest)/i,
    afiliado: /(afiliad|paciente|beneficiari|socio)/i,
    cantidad: /^(cant|cantidad|unid)/i,
    autorizacion: /(autoriz|orden)/i
  };
  function detectarColumnas(filas, campos = ['codigo', 'descripcion', 'valor']) {
    let mejor = null;
    filas.slice(0, 30).forEach((f, i) => {
      const cols = {};
      f.forEach((c, j) => { Object.keys(CLAVES).forEach((k) => { if (campos.includes(k) && cols[k] == null && CLAVES[k].test(String(c).trim())) cols[k] = j; }); });
      // Si hay una columna «Total», ese es el valor (y no «Honorarios» o «Gastos»)
      const total = f.findIndex((c) => /^total/i.test(String(c).trim()));
      if (campos.includes('valor') && total > -1) cols.valor = total;
      const puntaje = Object.keys(cols).length;
      if (!mejor || puntaje > mejor.puntaje) mejor = { fila: i, cols, puntaje };
    });
    return mejor && mejor.puntaje >= 2 ? { filaEncabezado: mejor.fila, columnas: mejor.cols } : null;
  }
  /** Aplica un mapeo de columnas a todas las filas: ítems de una lista de valores. */
  function itemsDesdeFilas(filas, { filaEncabezado = 0, columnas = {}, ambito = 'Ambos' } = {}) {
    const out = [];
    const vistos = new Set();
    filas.slice(filaEncabezado + 1).forEach((f) => {
      const codigo = String(f[columnas.codigo] == null ? '' : f[columnas.codigo]).trim();
      const valor = importe(f[columnas.valor]);
      if (!codigo || valor == null || !/[\dA-Za-z]/.test(codigo)) return;
      const k = normCodigo(codigo);
      if (vistos.has(k)) return;
      vistos.add(k);
      out.push({ codigo, descripcion: columnas.descripcion != null ? String(f[columnas.descripcion] || '').trim() : '', valor: r2(valor), ambito, tipo: 'Práctica', requiereAutorizacion: false });
    });
    return out;
  }
  /** Aplica un mapeo de columnas: líneas de una factura (detalle de prestaciones). */
  function lineasDesdeFilas(filas, { filaEncabezado = 0, columnas = {} } = {}) {
    const fechaIso = (v) => { const s = String(v || '').trim(); let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/); if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; m = s.match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : ''; };
    return filas.slice(filaEncabezado + 1).map((f) => ({
      fecha: columnas.fecha != null ? fechaIso(f[columnas.fecha]) : '',
      afiliado: columnas.afiliado != null ? String(f[columnas.afiliado] || '').trim() : '',
      codigo: String(f[columnas.codigo] == null ? '' : f[columnas.codigo]).trim(),
      descripcion: columnas.descripcion != null ? String(f[columnas.descripcion] || '').trim() : '',
      cantidad: columnas.cantidad != null ? importe(f[columnas.cantidad]) || 1 : 1,
      importe: importe(f[columnas.valor]),
      autorizacion: columnas.autorizacion != null ? String(f[columnas.autorizacion] || '').trim() : ''
    })).filter((l) => l.codigo && l.importe != null);
  }

  /* ---------- Listas de valores y vigencia ---------- */
  const masNuevaPrimero = (a, b) => String(b.vigenciaDesde).localeCompare(String(a.vigenciaDesde)) || (b.version || 0) - (a.version || 0);
  /**
   * Listas generales del prestador: valen para todas las empresas que atiende (liquidación, Buscador por zona, legajo).
   * Las listas propias de una empresa (con «unidad») las lee solo el Comparador entre empresas.
   */
  const listasDe = (db, prestadorId) => L(db, 'listasValores').filter((l) => l.prestadorId === prestadorId && !l.unidad).sort(masNuevaPrimero);
  /** Listas propias de una empresa con el prestador (lo que esa empresa negoció aparte de la lista general). */
  const listasEmpresaDe = (db, prestadorId, unidad) => { const u = idEmpresa(unidad); return u ? L(db, 'listasValores').filter((l) => l.prestadorId === prestadorId && l.unidad && idEmpresa(l.unidad) === u).sort(masNuevaPrimero) : []; };
  /** Estado para mostrar: pendiente, rechazada, vigente, programada (aprobada, rige más adelante) o histórica. */
  function estadoLista(l, hoy = fechas.hoy()) {
    if (l.estado === 'pendiente' || l.estado === 'rechazada') return l.estado;
    if (l.vigenciaDesde > hoy) return 'programada';
    if (l.vigenciaHasta && l.vigenciaHasta < hoy) return 'historica';
    return 'vigente';
  }
  /** Lista aprobada que rige en una fecha para un prestador (y grupo, si se indica). */
  function listaEn(db, prestadorId, fecha, grupo) {
    return listasDe(db, prestadorId).find((l) => l.estado === 'aprobada' && (!grupo || l.grupo === grupo) && l.vigenciaDesde <= fecha && (!l.vigenciaHasta || l.vigenciaHasta >= fecha)) || null;
  }
  /** Valor de convenio de un código en una fecha (solo versiones aprobadas). */
  function valorVigente(db, prestadorId, codigo, fecha = fechas.hoy()) {
    const k = normCodigo(codigo);
    const candidatas = listasDe(db, prestadorId).filter((l) => l.estado === 'aprobada' && l.vigenciaDesde <= fecha && (!l.vigenciaHasta || l.vigenciaHasta >= fecha));
    for (const lista of candidatas) {
      const item = (lista.items || []).find((i) => normCodigo(i.codigo) === k);
      if (item) return { valor: num(item.valor), item, lista };
    }
    return null;
  }
  /** Versión anterior aprobada del mismo grupo (para comparar). */
  const anteriorDe = (db, lista) => listasDe(db, lista.prestadorId).filter((l) => l.id !== lista.id && l.grupo === lista.grupo && l.estado === 'aprobada' && l.vigenciaDesde <= lista.vigenciaDesde).sort((a, b) => b.vigenciaDesde.localeCompare(a.vigenciaDesde) || (b.version || 0) - (a.version || 0))[0] || null;

  /** Cantidad liquidada por código en los últimos meses (para ponderar aumentos). */
  function consumoPorCodigo(db, prestadorId, meses = 6, hoy = fechas.hoy()) {
    const desde = fechas.sumarMeses(fechas.periodo(hoy), -meses);
    const out = {};
    if (Array.isArray(db && db.liquidaciones)) {
      L(db, 'liquidaciones').filter((q) => q.prestadorId === prestadorId && q.periodo >= desde).forEach((q) => (q.lineas || []).forEach((l) => { const k = normCodigo(l.codigo); out[k] = (out[k] || 0) + (num(l.cantidad) || 1); }));
    } else {
      // Sin acceso a las liquidaciones (Prestadores y convenios): el consumo por zona que se anota al aprobarlas,
      // en el código de referencia de cada práctica.
      L(db, 'consumosPrest').filter((c) => c.prestadorId === prestadorId && c.periodo >= desde).forEach((c) => { const pz = practicaZona(c.practica); if (!pz) return; const k = normCodigo(pz.referencia); out[k] = (out[k] || 0) + num(c.cantidad); });
    }
    return { meses, porCodigo: out };
  }

  /** Comparativo ítem por ítem entre dos versiones. */
  function comparar(anterior, nueva, consumo = { meses: 6, porCodigo: {} }) {
    const ant = new Map(((anterior && anterior.items) || []).map((i) => [normCodigo(i.codigo), i]));
    const nue = new Map(((nueva && nueva.items) || []).map((i) => [normCodigo(i.codigo), i]));
    const items = [];
    nue.forEach((n, k) => {
      const a = ant.get(k);
      if (!a) return items.push({ codigo: n.codigo, descripcion: n.descripcion, anterior: null, nuevo: num(n.valor), variacionPct: null, estado: 'nuevo' });
      const pct = num(a.valor) ? Math.round((num(n.valor) / num(a.valor) - 1) * 10000) / 100 : null;
      items.push({ codigo: n.codigo, descripcion: n.descripcion || a.descripcion, anterior: num(a.valor), nuevo: num(n.valor), variacionPct: pct, estado: pct == null ? 'nuevo' : pct > 0 ? 'subio' : pct < 0 ? 'bajo' : 'igual' });
    });
    ant.forEach((a, k) => { if (!nue.has(k)) items.push({ codigo: a.codigo, descripcion: a.descripcion, anterior: num(a.valor), nuevo: null, variacionPct: null, estado: 'eliminado' }); });
    const comp = items.filter((i) => i.variacionPct != null);
    const pcts = comp.map((i) => i.variacionPct).sort((x, y) => x - y);
    const promedio = pcts.length ? Math.round((pcts.reduce((s, x) => s + x, 0) / pcts.length) * 100) / 100 : null;
    const mediana = pcts.length ? (pcts.length % 2 ? pcts[(pcts.length - 1) / 2] : Math.round(((pcts[pcts.length / 2 - 1] + pcts[pcts.length / 2]) / 2) * 100) / 100) : null;
    // Ponderado por lo que se gasta en cada código (cantidad liquidada × valor anterior)
    let base = 0, nuevoGasto = 0, impacto = 0;
    comp.forEach((i) => { const q = consumo.porCodigo[normCodigo(i.codigo)] || 0; base += q * i.anterior; nuevoGasto += q * i.nuevo; impacto += q * (i.nuevo - i.anterior); });
    const extremo = (f) => comp.reduce((m, i) => (!m || f(i.variacionPct, m.variacionPct) ? i : m), null);
    return {
      items: items.sort((x, y) => (y.variacionPct == null ? -1e9 : y.variacionPct) - (x.variacionPct == null ? -1e9 : x.variacionPct) || String(x.codigo).localeCompare(String(y.codigo))),
      resumen: {
        comparados: comp.length, subieron: comp.filter((i) => i.variacionPct > 0).length, bajaron: comp.filter((i) => i.variacionPct < 0).length, iguales: comp.filter((i) => i.variacionPct === 0).length,
        nuevos: items.filter((i) => i.estado === 'nuevo').length, eliminados: items.filter((i) => i.estado === 'eliminado').length,
        promedioPct: promedio, medianaPct: mediana,
        maximo: extremo((a, b) => a > b), minimo: extremo((a, b) => a < b),
        ponderadoPct: base ? Math.round((nuevoGasto / base - 1) * 10000) / 100 : null,
        impactoMensual: consumo.meses ? r2(impacto / consumo.meses) : null
      }
    };
  }
  /** Nueva versión aplicando un porcentaje a todos los ítems (aumento general). */
  const aplicarPorcentaje = (items, pct) => (items || []).map((i) => Object.assign({}, i, { valor: r2(num(i.valor) * (1 + num(pct) / 100)) }));

  /** Operaciones para aprobar una versión: la nueva queda aprobada y la anterior del grupo cierra su vigencia. */
  function opsAprobarLista(db, listaId, usuario, ahora = new Date().toISOString()) {
    const l = L(db, 'listasValores').find((x) => x.id === listaId);
    if (!l) return { error: 'No se encontró la lista de valores.' };
    if (l.estado !== 'pendiente') return { error: 'Esa lista ya fue revisada.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.vigenciaDesde || ''))) return { error: 'Indicá desde cuándo rige la nueva lista.' };
    if (!(l.items || []).length) return { error: 'La lista no tiene ítems.' };
    const ops = [{ op: 'update', col: 'listasValores', id: l.id, patch: { estado: 'aprobada', aprobadaPor: usuario, aprobadaEn: ahora } }];
    const cierre = fechas.sumarDias(l.vigenciaDesde, -1);
    listasDe(db, l.prestadorId).filter((x) => x.id !== l.id && x.grupo === l.grupo && x.estado === 'aprobada' && x.vigenciaDesde < l.vigenciaDesde && (!x.vigenciaHasta || x.vigenciaHasta > cierre))
      .forEach((x) => ops.push({ op: 'update', col: 'listasValores', id: x.id, patch: { vigenciaHasta: cierre } }));
    return { ops };
  }

  /* ---------- Habilitaciones y contratos ---------- */
  function estadoVencimiento(vence, hoy = fechas.hoy(), dias = 60) {
    if (!vence) return 'sin vencimiento';
    if (vence < hoy) return 'vencida';
    if (vence <= fechas.sumarDias(hoy, dias)) return 'por vencer';
    return 'vigente';
  }
  function estadoContrato(c, hoy = fechas.hoy()) {
    if (c.estado === 'Rescindido') return 'rescindido';
    if (c.estado === 'En negociación') return 'negociacion';
    if (c.vigenciaDesde && c.vigenciaDesde > hoy) return 'futuro';
    if (c.vigenciaHasta && c.vigenciaHasta < hoy) return c.renovacionAutomatica ? 'renovado' : 'vencido';
    if (c.vigenciaHasta && c.vigenciaHasta <= fechas.sumarDias(hoy, Math.max(60, num(c.preavisoDias)))) return 'por vencer';
    return 'vigente';
  }

  /* ---------- Liquidación de facturas ---------- */
  /** Clave para reconocer a un afiliado escrito de distintas formas: su número (3 dígitos o más) o su nombre sin importar el orden. */
  const claveAfiliado = (s) => { const t = String(s || ''); const n = t.replace(/[.\-/]/g, '').match(/\d{3,}/g); return n ? n.join('') : sinTildes(t).split(/[^a-zñ]+/).filter((x) => x.length > 1).sort().join(' '); };
  /* ---------- Cobertura del afiliado a la fecha de la práctica (Liquidación de facturas) ---------- */
  /**
   * Personas del padrón para cruzar las líneas de una factura: los afiliados completos o, para quien no ve
   * Afiliados (Liquidación de facturas), el historial mínimo que manda el servidor (solo los que aparecen en
   * las facturas: número, nombre, DNI, CUIL, alta y baja; sin cuotas ni datos de contacto).
   */
  function personasCobertura(db) {
    if (Array.isArray(db && db.afiliados) && db.afiliados.length) return db.afiliados;
    return L(db, 'historialCobertura');
  }
  const digitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');
  const dniDe = (v) => { const d = digitos(v); return d.length === 11 ? String(Number(d.slice(2, 10))) : d ? String(Number(d)) : ''; };
  const palabras = (t) => sinTildes(t).split(/[^a-zñ]+/).filter((x) => x.length > 1);
  /**
   * A quién se refiere el texto de una línea («AF-010231 · Pérez, Juan», un DNI, un CUIL o el nombre). Por número
   * de afiliado, CUIL/CUIT o DNI (del titular o de un familiar) y, si no trae números, por nombre y apellido; si el
   * nombre coincide con más de una persona, no se elige ninguna. Devuelve { afiliado, integrante, por } o null.
   */
  function personaDeLinea(personas, texto) {
    const t = String(texto || '');
    const lista = Array.isArray(personas) ? personas : [];
    // Número de afiliado: «AF-010231», «AF 10231» o el de un convenio corporativo, «AF-C00002».
    const claveAf = (v) => { const m = String(v || '').match(/AF-?\s*([A-Z]?)0*(\d{1,})/i); return m ? `${m[1].toUpperCase()}${m[2]}` : ''; };
    const af = t.match(/AF-?\s*[A-Z]?\d{3,}/i);
    if (af) {
      const k = claveAf(af[0]);
      const a = lista.find((x) => claveAf(x.numero) === k);
      if (a) return { afiliado: a, integrante: null, por: 'número de afiliado' };
    }
    const numeros = (t.replace(/(\d)[.\-\s](?=\d)/g, '$1').match(/\d{7,11}/g) || []);
    for (const n of numeros) {
      const cuil = n.length === 11;
      const dni = dniDe(n);
      for (const a of lista) {
        if (cuil ? digitos(a.cuit) === n : dniDe(a.dni) === dni) return { afiliado: a, integrante: null, por: cuil ? 'CUIL/CUIT' : 'DNI' };
        const i = (a.integrantes || []).find((x) => (cuil ? digitos(x.cuit) === n : dniDe(x.dni) === dni));
        if (i) return { afiliado: a, integrante: i, por: cuil ? 'CUIL/CUIT' : 'DNI' };
      }
    }
    const pt = new Set(palabras(t.replace(/AF-?\s*[A-Z]?\d+/gi, '')));
    if (pt.size < 2) return null;
    const contiene = (nombre) => { const w = palabras(nombre); return w.length >= 2 && w.every((x) => pt.has(x)); };
    const hallados = [];
    lista.forEach((a) => {
      if (contiene(`${a.apellido || ''} ${a.nombre || ''}`)) hallados.push({ afiliado: a, integrante: null, por: 'nombre' });
      (a.integrantes || []).forEach((i) => { if (contiene(i.nombre)) hallados.push({ afiliado: a, integrante: i, por: 'nombre' }); });
    });
    return hallados.length === 1 ? hallados[0] : null;
  }
  const dmy = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  /**
   * ¿Tenía cobertura la persona en la fecha de la práctica? Se mira el alta y la baja del grupo familiar en el
   * padrón (no el token ni la credencial de hoy). La baja corre desde el día siguiente a su fecha.
   */
  function coberturaEnFecha(personas, texto, fecha) {
    const r = personaDeLinea(personas, texto);
    const f = String(fecha || '').slice(0, 10);
    if (!r) return { estado: 'no_identificado', tono: 'gris', debitar: false, texto: 'No identificado — Revisar', detalle: 'No se encontró a la persona en el padrón con el dato de la factura.' };
    const a = r.afiliado;
    const quien = r.integrante ? `${r.integrante.nombre} (grupo de ${a.apellido || ''}${a.nombre ? `, ${a.nombre}` : ''})` : `${a.apellido || ''}${a.nombre ? `, ${a.nombre}` : ''}`;
    const base = { afiliadoId: a.id, numero: a.numero || '', quien, por: r.por };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return Object.assign(base, { estado: 'sin_fecha', tono: 'gris', debitar: false, texto: 'Sin fecha de práctica — Revisar', detalle: 'La línea no tiene la fecha en que se hizo la práctica.' });
    if (a.alta && f < String(a.alta).slice(0, 10)) return Object.assign(base, { estado: 'sin_alta', tono: 'rojo', debitar: true, texto: 'Sin alta a esa fecha — Debitar', detalle: `Alta en el padrón el ${dmy(a.alta)}.` });
    if (a.baja && f > String(a.baja).slice(0, 10)) return Object.assign(base, { estado: 'baja', tono: 'rojo', debitar: true, texto: 'Baja previa — Debitar', detalle: `Baja en el padrón el ${dmy(a.baja)}${a.motivoBaja ? ` (${a.motivoBaja})` : ''}.` });
    if (a.estado === 'baja' && !a.baja) return Object.assign(base, { estado: 'revisar', tono: 'gris', debitar: false, texto: 'De baja sin fecha — Revisar', detalle: 'El padrón lo da de baja pero no tiene la fecha: confirmala antes de pagar.' });
    return Object.assign(base, { estado: 'activo', tono: 'verde', debitar: false, texto: `Activo el ${dmy(f)}`, detalle: a.alta ? `Alta en el padrón el ${dmy(a.alta)}.` : '' });
  }
  /** Cobertura de cada línea de una liquidación (mismo orden que sus líneas). */
  const coberturaLineas = (db, liq, personas = personasCobertura(db)) => (liq && liq.lineas ? liq.lineas : []).map((l) => coberturaEnFecha(personas, l.afiliado, l.fecha));
  /**
   * Historial mínimo de cobertura para quien no ve Afiliados: las personas que aparecen en las facturas (y todas
   * las que comparten el nombre, así una coincidencia dudosa sigue siéndolo), sin cuotas ni datos de contacto.
   */
  function historialCoberturaPara(db) {
    const lista = L(db, 'afiliados');
    const ids = new Set();
    L(db, 'liquidaciones').forEach((q) => (q.lineas || []).forEach((l) => {
      const r = personaDeLinea(lista, l.afiliado);
      if (r) { ids.add(r.afiliado.id); return; }
      const pt = new Set(palabras(String(l.afiliado || '').replace(/AF-?\s*\d+/gi, '')));
      if (pt.size < 2) return;
      lista.forEach((a) => {
        const nombres = [`${a.apellido || ''} ${a.nombre || ''}`].concat((a.integrantes || []).map((i) => i.nombre));
        if (nombres.some((n) => { const w = palabras(n); return w.length >= 2 && w.every((x) => pt.has(x)); })) ids.add(a.id);
      });
    }));
    return lista.filter((a) => ids.has(a.id)).map((a) => ({ id: a.id, numero: a.numero || '', apellido: a.apellido || '', nombre: a.nombre || '', dni: a.dni || '', cuit: a.cuit || '', alta: a.alta || '', baja: a.baja || '', motivoBaja: a.motivoBaja || '', estado: a.estado || '', integrantes: (a.integrantes || []).map((i) => ({ nombre: i.nombre || '', dni: i.dni || '', cuit: i.cuit || '' })) }));
  }

  /* ---------- Consumo por práctica comparable (lo suma cada liquidación aprobada) ---------- */
  /** Empresa del afiliado: la de su ficha o la de su plan; sin dato, Care Salud. */
  function empresaAfiliado(db, a) {
    if (!a) return 'care';
    const directa = idEmpresa(a.unidad);
    if (directa) return directa;
    const plan = L(db, 'planes').find((p) => p.id === a.planId);
    return (plan && idEmpresa(plan.unidad)) || 'care';
  }
  /**
   * Filas de consumo de una liquidación: por mes de la práctica y práctica comparable, la cantidad, lo pagado
   * (facturado menos débitos) y cuántas fueron de cada empresa (según el afiliado). Las demás prácticas no entran.
   */
  function consumoDeLiquidacion(db, liq, v = valorizar(db, liq)) {
    const personas = L(db, 'afiliados');
    const filas = new Map();
    (liq.lineas || []).forEach((l, i) => {
      const pr = practicaDeCodigo(l.codigo);
      if (!pr) return;
      const periodo = /^\d{4}-\d{2}/.test(String(l.fecha || '')) ? String(l.fecha).slice(0, 7) : liq.periodo;
      const x = (v.lineas || []).find((y) => y.indice === i) || {};
      const cant = num(l.cantidad) || 1;
      const pagado = Math.max(0, num(l.importe) - num(x.debito));
      const r = personaDeLinea(personas, l.afiliado);
      const emp = empresaAfiliado(db, r && r.afiliado);
      const k = `${periodo}|${pr.id}`;
      const f = filas.get(k) || { periodo, prestadorId: liq.prestadorId, practica: pr.id, cantidad: 0, importe: 0, porUnidad: {}, origen: 'liquidacion', liquidacionId: liq.id };
      f.cantidad += cant;
      f.importe = r2(f.importe + pagado);
      f.porUnidad[emp] = (f.porUnidad[emp] || 0) + cant;
      filas.set(k, f);
    });
    return Array.from(filas.values());
  }

  /** Auditorías del prestador para un período (las no aplicadas o aplicadas en esta misma liquidación). */
  const auditoriasDe = (db, liq) => L(db, 'auditorias').filter((a) => a.prestadorId === liq.prestadorId && a.periodo === liq.periodo && (!a.liquidacionId || a.liquidacionId === liq.id));

  /** Valoriza una factura contra el convenio vigente a la fecha de cada prestación. */
  function valorizar(db, liq) {
    const vistos = new Set();
    const base = liq.periodo ? `${liq.periodo}-01` : fechas.hoy();
    const lineas = (liq.lineas || []).map((l, i) => {
      const fecha = l.fecha || (liq.factura && liq.factura.fecha) || base;
      const cantidad = num(l.cantidad) || 1;
      const imp = r2(num(l.importe));
      const v = valorVigente(db, liq.prestadorId, l.codigo, fecha);
      const convenio = v ? r2(v.valor * cantidad) : null;
      let sugerido = 0, motivo = '';
      const clave = `${claveAfiliado(l.afiliado)}|${normCodigo(l.codigo)}|${fecha}`;
      if (vistos.has(clave) && l.afiliado) { sugerido = imp; motivo = 'Prestación duplicada'; }
      else if (!v) { sugerido = imp; motivo = 'Práctica sin valor en el convenio'; }
      else if (v.item.requiereAutorizacion && !String(l.autorizacion || '').trim()) { sugerido = imp; motivo = 'Sin autorización previa'; }
      else if (imp > convenio + 0.5) { sugerido = r2(imp - convenio); motivo = 'Valor superior al convenio'; }
      vistos.add(clave);
      const manual = l.debitoManual != null && l.debitoManual !== '';
      const debito = Math.min(imp, Math.max(0, manual ? r2(num(l.debitoManual)) : sugerido));
      return Object.assign({}, l, {
        indice: i, fecha, cantidad, importe: imp, valorUnitario: v ? v.valor : null, importeConvenio: convenio,
        listaId: v ? v.lista.id : null, listaNombre: v ? `${v.lista.grupo || 'Valores'} v${v.lista.version || 1}` : null,
        debitoSugerido: sugerido, motivoSugerido: motivo, debito, motivo: manual ? (l.motivoManual || 'Ajuste manual') : motivo, aPagar: r2(imp - debito),
        requiereAutorizacion: !!(v && v.item && v.item.requiereAutorizacion)
      });
    });
    const auds = auditoriasDe(db, liq);
    const ajustes = [];
    auds.forEach((a) => (a.debitos || []).forEach((d) => ajustes.push({ auditoriaId: a.id, tipo: a.tipo, fecha: a.fecha, afiliado: a.afiliado || '', codigo: d.codigo || '', concepto: d.concepto || '', importe: r2(num(d.importe)), motivo: d.motivo || 'Débito de auditoría' })));
    const sinAuditoria = [];
    if (liq.tipo === 'Internación') {
      Array.from(new Set(lineas.map((l) => l.afiliado).filter(Boolean))).forEach((af) => {
        if (!auds.some((a) => a.tipo === 'Compartida' && claveAfiliado(a.afiliado) === claveAfiliado(af))) sinAuditoria.push(af);
      });
    }
    const facturado = r2(lineas.reduce((s, l) => s + l.importe, 0));
    const debLineas = r2(lineas.reduce((s, l) => s + l.debito, 0));
    const debAud = r2(ajustes.reduce((s, a) => s + a.importe, 0));
    const debitos = r2(Math.min(facturado, debLineas + debAud));
    const declarado = liq.factura && num(liq.factura.importe);
    return {
      lineas, ajustes, auditorias: auds.map((a) => a.id),
      totales: { facturado, convenio: r2(lineas.reduce((s, l) => s + (l.importeConvenio || 0), 0)), debitosLineas: debLineas, debitosAuditoria: debAud, debitos, aLiquidar: r2(facturado - debitos), pctDebito: facturado ? Math.round((debitos / facturado) * 10000) / 100 : 0 },
      alertas: {
        sinConvenio: lineas.filter((l) => l.motivoSugerido === 'Práctica sin valor en el convenio').length,
        sinAutorizacion: lineas.filter((l) => l.motivoSugerido === 'Sin autorización previa').length,
        duplicadas: lineas.filter((l) => l.motivoSugerido === 'Prestación duplicada').length,
        sinAuditoria,
        diferenciaFactura: declarado && Math.abs(declarado - facturado) > 1 ? r2(declarado - facturado) : 0
      }
    };
  }

  /** Categoría de gasto según el tipo de prestador. */
  function categoriaGasto(db, p) {
    const ids = new Set(((db.config && db.config.categorias) || []).map((c) => c.id));
    const c = /farmacia/i.test(p.tipo || '') ? 'medicamentos' : esMedico(p) ? 'honorarios-medicos' : 'prestaciones';
    return ids.has(c) ? c : 'prestaciones';
  }

  /**
   * Operaciones para aprobar una liquidación: queda aprobada (con la valorización
   * congelada), las auditorías del período quedan aplicadas y la factura neta de
   * débitos entra en «Facturas de gastos» (y el prestador como proveedor si no lo era).
   */
  function opsAprobarLiquidacion(db, liqId, { usuario = '', hoy = fechas.hoy(), forzar = false, nuevoId = (p) => `${p}_${Date.now().toString(36)}` } = {}) {
    const liq = L(db, 'liquidaciones').find((x) => x.id === liqId);
    if (!liq) return { error: 'No se encontró la liquidación.' };
    if (liq.estado === 'Aprobada' || liq.estado === 'Pagada') return { error: 'La liquidación ya está aprobada.' };
    if (!(liq.lineas || []).length) return { error: 'La liquidación no tiene prestaciones cargadas.' };
    const p = L(db, 'prestadores').find((x) => x.id === liq.prestadorId);
    if (!p) return { error: 'No se encontró el prestador.' };
    const v = valorizar(db, liq);
    if (v.alertas.sinAuditoria.length && !forzar) return { error: `Faltan auditorías compartidas de: ${v.alertas.sinAuditoria.join(', ')}. Cargalas en Auditorías antes de aprobar.`, sinAuditoria: v.alertas.sinAuditoria };
    const ops = [];
    let proveedorId = p.proveedorId && L(db, 'proveedores').some((x) => x.id === p.proveedorId) ? p.proveedorId : null;
    if (!proveedorId) {
      proveedorId = nuevoId('prv');
      ops.push({ op: 'insert', col: 'proveedores', rec: { id: proveedorId, nombre: nombre(p), razonSocial: p.razonSocial || '', cuit: p.cuit || '', condicionIva: p.condicionIva || 'Exento', categoriaId: categoriaGasto(db, p), email: (p.contacto && p.contacto.email) || '', telefono: (p.contacto && p.contacto.telefono) || '', contacto: '', cbu: p.cbu || '', alias: '', notas: 'Creado desde el módulo prestacional.', activo: true, prestadorId: p.id, creadoEn: new Date().toISOString() } });
      ops.push({ op: 'update', col: 'prestadores', id: p.id, patch: { proveedorId } });
    }
    const contrato = L(db, 'contratosPrest').filter((c) => c.prestadorId === p.id && c.estado !== 'Rescindido').sort((a, b) => String(b.vigenciaDesde).localeCompare(String(a.vigenciaDesde)))[0];
    const f = liq.factura || {};
    const fecha = f.fecha || hoy;
    const gastoId = nuevoId('gto');
    const total = v.totales.aLiquidar;
    ops.push({ op: 'insert', col: 'gastos', rec: {
      id: gastoId, proveedorId, nombre: nombre(p), tipoComprobante: f.tipo || 'Factura B', puntoVenta: f.puntoVenta || '', numero: f.numero || '', fecha, periodo: liq.periodo,
      vencimiento: fechas.sumarDias(fecha, num(contrato && contrato.plazoPagoDias) || 30), categoriaId: categoriaGasto(db, p), naturaleza: null, unidad: 'prepaga',
      neto: total, iva: 0, percepciones: 0, total, estimado: false, origen: 'liquidacion', liquidacionId: liq.id,
      detalle: `Liquidación ${String(liq.tipo || '').toLowerCase()} ${liq.periodo} · facturado $ ${v.totales.facturado.toFixed(2)} · débitos $ ${v.totales.debitos.toFixed(2)} (${v.totales.pctDebito} %)`,
      creadoEn: new Date().toISOString(), creadoPor: usuario
    } });
    ops.push({ op: 'update', col: 'liquidaciones', id: liq.id, patch: { estado: 'Aprobada', aprobadaPor: usuario, aprobadaEn: new Date().toISOString(), gastoId, valorizacion: { totales: v.totales, ajustes: v.ajustes, lineas: v.lineas.map((l) => ({ indice: l.indice, valorUnitario: l.valorUnitario, importeConvenio: l.importeConvenio, debito: l.debito, motivo: l.motivo, listaNombre: l.listaNombre })), forzada: !!(forzar && v.alertas.sinAuditoria.length) } } });
    v.auditorias.forEach((id) => ops.push({ op: 'update', col: 'auditorias', id, patch: { liquidacionId: liq.id } }));
    // El consumo de las prácticas comparables suma al Buscador de valores y consumo por zona
    consumoDeLiquidacion(db, liq, v).forEach((c) => ops.push({ op: 'insert', col: 'consumosPrest', rec: Object.assign({ id: nuevoId('cns') }, c) }));
    return { ops, gastoId, totales: v.totales };
  }

  /* ---------- Resumen y alertas ---------- */
  function resumenPrestador(db, prestadorId, hoy = fechas.hoy()) {
    const desde = fechas.sumarMeses(fechas.periodo(hoy), -11);
    const liqs = L(db, 'liquidaciones').filter((q) => q.prestadorId === prestadorId && q.periodo >= desde && (q.estado === 'Aprobada' || q.estado === 'Pagada'));
    const facturado = r2(liqs.reduce((s, q) => s + num(q.valorizacion && q.valorizacion.totales.facturado), 0));
    const debitos = r2(liqs.reduce((s, q) => s + num(q.valorizacion && q.valorizacion.totales.debitos), 0));
    // Aumento acumulado de valores en 12 meses (versiones aprobadas encadenadas)
    let factor = 1;
    listasDe(db, prestadorId).filter((l) => l.estado === 'aprobada' && l.vigenciaDesde >= fechas.sumarDias(hoy, -365) && l.vigenciaDesde <= hoy && l.comparativo && l.comparativo.promedioPct != null).forEach((l) => { factor *= 1 + l.comparativo.promedioPct / 100; });
    const habs = L(db, 'habilitaciones').filter((x) => x.prestadorId === prestadorId);
    return {
      facturado12m: facturado, debitos12m: debitos, pctDebito: facturado ? Math.round((debitos / facturado) * 10000) / 100 : 0,
      aumento12mPct: Math.round((factor - 1) * 10000) / 100,
      habilitacionesVencidas: habs.filter((x) => estadoVencimiento(x.vencimiento, hoy) === 'vencida').length,
      habilitacionesPorVencer: habs.filter((x) => estadoVencimiento(x.vencimiento, hoy) === 'por vencer').length,
      listasPendientes: listasDe(db, prestadorId).filter((l) => l.estado === 'pendiente').length,
      auditoriasSinAplicar: L(db, 'auditorias').filter((a) => a.prestadorId === prestadorId && !a.liquidacionId && (a.debitos || []).length).length
    };
  }
  function alertas(db, hoy = fechas.hoy()) {
    const out = [];
    const nom = (id) => nombre(L(db, 'prestadores').find((p) => p.id === id));
    L(db, 'habilitaciones').forEach((x) => {
      const e = estadoVencimiento(x.vencimiento, hoy);
      if (e === 'vencida' || e === 'por vencer') out.push({ nivel: e === 'vencida' ? 'alta' : 'media', modulo: 'prestacional', ruta: `prestadores-${x.prestadorId}`, texto: `${x.tipo} de ${nom(x.prestadorId)} ${e === 'vencida' ? 'venció' : 'vence'} el ${x.vencimiento.split('-').reverse().join('/')}.` });
    });
    L(db, 'contratosPrest').forEach((c) => { const e = estadoContrato(c, hoy); if (e === 'por vencer' || e === 'vencido') out.push({ nivel: e === 'vencido' ? 'alta' : 'media', modulo: 'prestacional', ruta: `prestadores-${c.prestadorId}`, texto: `Contrato con ${nom(c.prestadorId)} ${e === 'vencido' ? 'vencido' : 'vence'} el ${String(c.vigenciaHasta).split('-').reverse().join('/')}${c.preavisoDias ? ` (preaviso ${c.preavisoDias} días)` : ''}.` }); });
    const pend = L(db, 'listasValores').filter((l) => l.estado === 'pendiente');
    if (pend.length) out.push({ nivel: 'media', modulo: 'prestacional', ruta: 'prestadores', texto: `${pend.length} ${pend.length === 1 ? 'lista de valores espera' : 'listas de valores esperan'} aprobación.` });
    const borr = L(db, 'liquidaciones').filter((q) => q.estado === 'Borrador' || q.estado === 'En revisión');
    if (borr.length) out.push({ nivel: 'media', modulo: 'prestacional', ruta: 'liquidaciones', texto: `${borr.length} ${borr.length === 1 ? 'liquidación de prestador sin aprobar' : 'liquidaciones de prestadores sin aprobar'}.` });
    return out;
  }

  return {
    TIPOS_PRESTADOR, ESPECIALIDADES, TIPOS_HABILITACION, MODALIDADES, AMBITOS, TIPOS_ITEM, RESULTADOS_AUDITORIA, MOTIVOS_DEBITO, MOTIVO_SIN_COBERTURA,
    EMPRESAS, idEmpresa, nombreEmpresa, unidadesDe, ZONAS, zonaDe, PRACTICAS_ZONA, practicaZona, practicaDeCodigo, buscarPracticas,
    personasCobertura, personaDeLinea, coberturaEnFecha, coberturaLineas, historialCoberturaPara, empresaAfiliado, consumoDeLiquidacion,
    catalogo, tiposPrestador, especialidades, esMedico, nombre,
    importe, normCodigo, leerCsv, detectarColumnas, itemsDesdeFilas, lineasDesdeFilas,
    listasDe, listasEmpresaDe, estadoLista, listaEn, valorVigente, anteriorDe, consumoPorCodigo, comparar, aplicarPorcentaje, opsAprobarLista,
    estadoVencimiento, estadoContrato, claveAfiliado, auditoriasDe, valorizar, categoriaGasto, opsAprobarLiquidacion,
    resumenPrestador, alertas
  };
});
