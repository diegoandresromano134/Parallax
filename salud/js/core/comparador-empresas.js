/* ==========================================================================
   Sistema de Gestión en Salud · Comparador entre empresas (núcleo)
   ---------------------------------------------------------------------------
   Prestadores y convenios: un mismo prestador atiende a Care Salud, Celius y
   MyC, y cada empresa puede haber negociado sus propios valores.
   · Prestador compartido: tiene convenio vigente con 2 o con las 3 empresas
     (un contrato por empresa, o uno sin empresa que vale para todas las que
     atiende el prestador).
   · Lo que paga cada empresa por un código: su lista propia vigente (listas
     de valores con «unidad») o, si no tiene, la lista general del prestador.
   · Mejor valor: el más bajo que ya consiguió alguna empresa del grupo.
     Brecha máxima: el más alto contra ese mejor valor, en $ y en %
     (ámbar hasta 15 %, rojo desde 15 %).
   · Volumen: lo que derivó cada empresa en los últimos 6 meses completos,
     por mes (el consumo mensual por prestador: en el código de referencia de
     cada práctica comparable, o en el código que trae la fila, como el día
     de internación).
   · Ahorro: lo que pagaría de menos cada empresa más cara si iguala el mejor
     valor, por su volumen mensual. Lo que ya figura como Equiparado no suma.
   · Estado de la renegociación por prestador y código (Pendiente, En
     negociación, Equiparado), con su historial: quién, cuándo y qué.
   · Oportunidades (análisis automático y orientativo: decide una persona) y
     la propuesta de negociación lista para copiar, con los números exactos.
   Las listas propias de una empresa las lee solo este comparador: la
   liquidación, el Buscador de valores por zona y el legajo del prestador
   siguen usando la lista general.
   Sirve en el navegador (SALUD.comparadorEmpresas) y en Node (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./prestacional.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.comparadorEmpresas = factory(root.SALUD.calculos, root.SALUD.prestacional);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, P) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const redondo = (n, d = 0) => { const f = Math.pow(10, d); return Math.round(num(n) * f) / f; };
  const sinTildes = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const txt = (v, max = 300) => String(v == null ? '' : v).trim().slice(0, max);

  /* ---------- Catálogos ---------- */
  const ESTADOS = {
    pendiente: { nombre: 'Pendiente', tono: 'magenta' },
    negociacion: { nombre: 'En negociación', tono: 'cyan' },
    equiparado: { nombre: 'Equiparado', tono: 'solid' }
  };
  /** El orden en que se avanza con un clic (después de Equiparado vuelve a Pendiente). */
  const CICLO = ['pendiente', 'negociacion', 'equiparado'];
  const siguienteEstado = (e) => CICLO[(CICLO.indexOf(e) + 1) % CICLO.length];
  const nombreEstado = (e) => (ESTADOS[e] ? ESTADOS[e].nombre : 'Sin diferencia');
  /** Brecha desde la que se marca en rojo (por debajo, ámbar). */
  const UMBRAL_ROJO = 15;
  /** Meses completos que se promedian para el volumen. */
  const MESES_VOLUMEN = 6;
  const CONTRATO_VIGENTE = ['vigente', 'por vencer', 'renovado'];
  const EMPRESAS = P.EMPRESAS.map((e) => e.id);

  /* ---------- Formatos de texto (los mismos de la pantalla) ---------- */
  const fmtPesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const fmt1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
  const fmt0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
  const pesos = (n) => fmtPesos.format(Math.round(num(n)));
  const pct = (n) => `${n > 0 ? '+' : ''}${fmt1.format(redondo(n, 1))} %`;
  const cantidad = (n) => (num(n) >= 10 ? fmt0.format(Math.round(num(n))) : fmt1.format(redondo(n, 1)));
  const enumerar = (xs) => (xs.length <= 1 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
  const dmy = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const empresa = (id) => P.nombreEmpresa(id) || id;
  /** «días» para los días de internación, «prácticas» para lo demás. */
  const unidadVolumen = (f) => (/^d[ií]a\b/i.test((f && f.descripcion) || '') ? 'días' : 'prácticas');

  /* ---------- Convenios y valores por empresa ---------- */
  /** Empresas con convenio vigente con el prestador (en el orden Care Salud, Celius, MyC). */
  function empresasConConvenio(db, p, hoy = fechas.hoy()) {
    if (!p || p.directorio || p.estado === 'Baja') return [];
    const atiende = P.unidadesDe(p);
    const con = new Set();
    L(db, 'contratosPrest').forEach((c) => {
      if (c.prestadorId !== p.id || !CONTRATO_VIGENTE.includes(P.estadoContrato(c, hoy))) return;
      const u = P.idEmpresa(c.unidad);
      (u ? [u] : atiende).forEach((e) => con.add(e));
    });
    return EMPRESAS.filter((e) => con.has(e));
  }
  const vigenteEn = (l, fecha) => l.estado === 'aprobada' && l.vigenciaDesde <= fecha && (!l.vigenciaHasta || l.vigenciaHasta >= fecha);
  /** El primer ítem con valor de ese código en las listas dadas (la más nueva primero). */
  function buscarEn(listas, k, propia) {
    for (const lista of listas) {
      const item = (lista.items || []).find((i) => P.normCodigo(i.codigo) === k);
      if (item && num(item.valor) > 0) return { valor: num(item.valor), item, lista, propia };
    }
    return null;
  }
  /** Lo que paga una empresa por un código: su lista propia vigente o, si no la tiene, la lista general. */
  function valorEmpresa(db, prestadorId, unidad, codigo, fecha = fechas.hoy()) {
    const k = P.normCodigo(codigo);
    return buscarEn(P.listasEmpresaDe(db, prestadorId, unidad).filter((l) => vigenteEn(l, fecha)), k, true)
      || buscarEn(P.listasDe(db, prestadorId).filter((l) => vigenteEn(l, fecha)), k, false);
  }
  /** De dónde sale el valor (para la ayuda de cada celda). */
  const fuenteValor = (v, unidad) => (!v ? '' : v.propia
    ? `Lista propia de ${empresa(unidad)} (v${v.lista.version || 1}, desde ${dmy(v.lista.vigenciaDesde)})`
    : `Lista general del prestador: ${v.lista.grupo || 'Valores'} v${v.lista.version || 1}, desde ${dmy(v.lista.vigenciaDesde)}`);

  /**
   * Volumen mensual por prestador, código y empresa: el promedio de los últimos meses completos.
   * Las filas de consumo de una práctica comparable cuentan en su código de referencia (como el comparativo del legajo);
   * las que traen código propio (día de internación), en ese código.
   */
  function volumenes(db, hoy = fechas.hoy(), meses = MESES_VOLUMEN) {
    const actual = fechas.periodo(hoy);
    const desde = fechas.sumarMeses(actual, -meses);
    const hasta = fechas.sumarMeses(actual, -1);
    const out = new Map();
    L(db, 'consumosPrest').forEach((c) => {
      if (!c || c.periodo < desde || c.periodo > hasta) return;
      const pz = c.codigo ? null : P.practicaZona(c.practica);
      const k = P.normCodigo(c.codigo || (pz && pz.referencia) || '');
      if (!k) return;
      const pu = c.porUnidad || {};
      const delPrest = out.get(c.prestadorId) || {};
      const acc = delPrest[k] || (delPrest[k] = {});
      Object.keys(pu).forEach((e) => { const id = P.idEmpresa(e); if (id) acc[id] = (acc[id] || 0) + num(pu[e]); });
      out.set(c.prestadorId, delPrest);
    });
    out.forEach((delPrest) => Object.keys(delPrest).forEach((k) => Object.keys(delPrest[k]).forEach((e) => { delPrest[k][e] = delPrest[k][e] / meses; })));
    return out;
  }

  /* ---------- Renegociaciones (estado por prestador y código) ---------- */
  const claveReneg = (prestadorId, codigo) => `${prestadorId}|${P.normCodigo(codigo)}`;
  function renegociaciones(db) {
    const m = new Map();
    L(db, 'renegociaciones').forEach((r) => { if (r && r.prestadorId && r.codigo && ESTADOS[r.estado]) m.set(claveReneg(r.prestadorId, r.codigo), r); });
    return m;
  }

  /* ---------- Comparación ---------- */
  function filaDe(g, c, k, volumen, reneg) {
    const valores = {};
    g.empresas.forEach((e) => { const v = buscarEn(g.propias[e], k, true) || buscarEn(g.generales, k, false); if (v) valores[e] = v; });
    const con = EMPRESAS.filter((e) => valores[e]);
    if (con.length < 2) return null;
    const min = Math.min.apply(null, con.map((e) => valores[e].valor));
    const max = Math.max.apply(null, con.map((e) => valores[e].valor));
    const ref = con.filter((e) => valores[e].valor === min);
    const brecha = redondo(max - min);
    const brechaPct = min ? redondo((brecha / min) * 100, 1) : 0;
    const vol = {};
    con.forEach((e) => { vol[e] = num(volumen && volumen[e]); });
    const caras = con.filter((e) => valores[e].valor > min).map((e) => {
      const dif = redondo(valores[e].valor - min);
      return { empresa: e, valor: valores[e].valor, dif, difPct: redondo((dif / min) * 100, 1), volumen: vol[e], ahorro: redondo(dif * vol[e]) };
    }).sort((a, b) => b.valor - a.valor);
    const r = reneg.get(claveReneg(g.id, c.codigo)) || null;
    const estado = r ? r.estado : (brecha > 0 ? 'pendiente' : 'sin');
    const potencial = redondo(caras.reduce((s, x) => s + x.ahorro, 0));
    return {
      prestadorId: g.id, prestadorNombre: g.nombre, prestadorCodigo: g.codigo, zona: g.zona, localidad: g.localidad,
      codigo: c.codigo, descripcion: c.descripcion || c.codigo,
      empresas: con, valores, min, max, ref, brecha, brechaPct,
      nivel: brecha <= 0 ? 'sin' : brechaPct >= UMBRAL_ROJO ? 'rojo' : 'ambar',
      volumen: vol, volumenTotal: redondo(con.reduce((s, e) => s + vol[e], 0), 1),
      caras, sinVolumen: brecha > 0 && !caras.some((x) => x.volumen > 0),
      estado, reneg: r,
      // Lo que se ahorraría por mes si las más caras igualan el mejor valor (lo ya equiparado no suma)
      ahorroMes: estado === 'equiparado' ? 0 : potencial,
      acordadoMes: estado === 'equiparado' ? potencial : 0
    };
  }
  const localidadDe = (p) => [p.localidad, p.partido].filter((x, k, a) => x && a.indexOf(x) === k).join(', ');
  const ordenFilas = (a, b) => b.ahorroMes - a.ahorroMes || b.brechaPct - a.brechaPct || a.prestadorNombre.localeCompare(b.prestadorNombre, 'es') || String(a.codigo).localeCompare(String(b.codigo));

  /**
   * Compara a todos los prestadores compartidos.
   * opciones: { hoy, zona: '' (todas) | 'CABA' | 'Zona Sur'…, texto: prestador, práctica o código }
   */
  function analizar(db, opciones = {}) {
    const hoy = opciones.hoy || fechas.hoy();
    const zona = P.ZONAS.includes(opciones.zona) ? opciones.zona : '';
    const q = sinTildes(txt(opciones.texto, 120));
    const qCodigo = /\d/.test(q) ? P.normCodigo(q) : '';
    const vols = volumenes(db, hoy);
    const reneg = renegociaciones(db);
    const grupos = [];
    L(db, 'prestadores').forEach((p) => {
      const empresas = empresasConConvenio(db, p, hoy);
      if (empresas.length < 2) return;
      const g = { id: p.id, nombre: P.nombre(p), codigo: p.codigo || '', zona: P.zonaDe(p) || '', localidad: localidadDe(p), tipo: p.tipo || '', empresas, filas: [] };
      if (zona && g.zona !== zona) return;
      // Las listas vigentes hoy: la general del prestador y las propias de cada empresa
      g.generales = P.listasDe(db, p.id).filter((l) => vigenteEn(l, hoy));
      g.propias = {};
      empresas.forEach((e) => { g.propias[e] = P.listasEmpresaDe(db, p.id, e).filter((l) => vigenteEn(l, hoy)); });
      // Los códigos que tiene el prestador en cualquiera de esas listas
      const codigos = new Map();
      const sumar = (l) => (l.items || []).forEach((i) => { const k = P.normCodigo(i.codigo); if (k && !codigos.has(k)) codigos.set(k, { codigo: i.codigo, descripcion: i.descripcion || '' }); });
      g.generales.forEach(sumar);
      empresas.forEach((e) => g.propias[e].forEach(sumar));
      const delPrest = vols.get(p.id) || {};
      codigos.forEach((c, k) => { const f = filaDe(g, c, k, delPrest[k], reneg); if (f) g.filas.push(f); });
      delete g.generales; delete g.propias;
      // Búsqueda: por el prestador (todas sus prácticas) o por la práctica / el código
      const esElPrestador = !q || [g.nombre, p.razonSocial, g.codigo, g.localidad, g.zona, g.tipo].some((x) => sinTildes(x).includes(q));
      if (!esElPrestador) {
        g.filas = g.filas.filter((f) => sinTildes(f.descripcion).includes(q) || (qCodigo && P.normCodigo(f.codigo).includes(qCodigo)));
        if (!g.filas.length) return;
      }
      g.filas.sort(ordenFilas);
      g.conDiferencia = g.filas.filter((f) => f.brecha > 0);
      g.ahorroMes = redondo(g.filas.reduce((s, f) => s + f.ahorroMes, 0));
      grupos.push(g);
    });
    const filas = [].concat.apply([], grupos.map((g) => g.filas)).sort(ordenFilas);
    const conDif = filas.filter((f) => f.brecha > 0);
    const ahorroMes = redondo(filas.reduce((s, f) => s + f.ahorroMes, 0));
    const acordadoMes = redondo(filas.reduce((s, f) => s + f.acordadoMes, 0));
    const porEmpresa = {};
    EMPRESAS.forEach((e) => { porEmpresa[e] = 0; });
    filas.forEach((f) => { if (f.estado !== 'equiparado') f.caras.forEach((c) => { porEmpresa[c.empresa] += c.ahorro; }); });
    Object.keys(porEmpresa).forEach((e) => { porEmpresa[e] = redondo(porEmpresa[e]); });
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    return {
      hoy, zona, texto: opciones.texto || '', meses: MESES_VOLUMEN,
      prestadores: grupos.sort((a, b) => b.ahorroMes - a.ahorroMes || b.conDiferencia.length - a.conDiferencia.length || a.nombre.localeCompare(b.nombre, 'es')),
      filas,
      resumen: {
        compartidos: grupos.length,
        conValores: grupos.filter((g) => g.filas.length).length,
        prestadoresConDiferencia: grupos.filter((g) => g.conDiferencia.length).length,
        practicasComparadas: filas.length,
        practicasConDiferencia: conDif.length,
        sinVolumen: conDif.filter((f) => f.sinVolumen).length,
        ahorroMes, ahorroAnual: redondo(ahorroMes * 12), acordadoMes, porEmpresa,
        pendientes: cuenta('pendiente'), enNegociacion: cuenta('negociacion'), equiparados: cuenta('equiparado'),
        tresEmpresas: grupos.filter((g) => g.empresas.length === 3).length
      },
      oportunidades: oportunidadesDe(grupos)
    };
  }

  /* ---------- Oportunidades (orientativas) ---------- */
  /** Por prestador: las prácticas con brecha que no figuran como equiparadas, de la que más ahorra a la que menos. */
  function oportunidadesDe(grupos) {
    return grupos.map((g) => {
      const filas = g.filas.filter((f) => f.brecha > 0 && f.estado !== 'equiparado');
      if (!filas.length) return null;
      const porEmpresa = {};
      filas.forEach((f) => f.caras.forEach((c) => { porEmpresa[c.empresa] = redondo((porEmpresa[c.empresa] || 0) + c.ahorro); }));
      const referencias = {};
      filas.forEach((f) => f.ref.forEach((e) => { referencias[e] = (referencias[e] || 0) + 1; }));
      return {
        prestadorId: g.id, nombre: g.nombre, codigo: g.codigo, zona: g.zona, localidad: g.localidad, empresas: g.empresas,
        filas, ahorroMes: redondo(filas.reduce((s, f) => s + f.ahorroMes, 0)), porEmpresa,
        maxBrechaPct: Math.max.apply(null, filas.map((f) => f.brechaPct)),
        enNegociacion: filas.filter((f) => f.estado === 'negociacion').length,
        // La empresa que más veces tiene el mejor valor: la referencia para pedir la equiparación
        referencia: Object.keys(referencias).sort((a, b) => referencias[b] - referencias[a] || EMPRESAS.indexOf(a) - EMPRESAS.indexOf(b))[0]
      };
    }).filter(Boolean).sort((a, b) => b.ahorroMes - a.ahorroMes || b.maxBrechaPct - a.maxBrechaPct || a.nombre.localeCompare(b.nombre, 'es'));
  }

  /** «Celius paga $ 8.500 por Hemograma completo (66.01.01) en …, mientras Care Salud paga $ 11.200 (+31,8 %) y MyC paga $ 10.400 (+22,4 %).» */
  function frase(f, { conPrestador = true } = {}) {
    const donde = conPrestador ? ` en ${f.prestadorNombre}` : '';
    if (!f.caras.length) return `${f.empresas.length === 3 ? 'Las tres empresas pagan' : `${enumerar(f.empresas.map(empresa))} pagan`} lo mismo por ${f.descripcion} (${f.codigo})${donde}: ${pesos(f.min)}.`;
    const ref = enumerar(f.ref.map(empresa));
    const caras = f.caras.map((c) => `${empresa(c.empresa)} paga ${pesos(c.valor)} (${pct(c.difPct)})`);
    return `${ref} ${f.ref.length > 1 ? 'pagan' : 'paga'} ${pesos(f.min)} por ${f.descripcion} (${f.codigo})${donde}, mientras ${enumerar(caras)}.`;
  }
  /** Qué empresas deben bajar a ese piso y cuánto ahorraría cada una por mes. */
  function recomendacion(f) {
    if (!f.caras.length) return 'No hay nada para renegociar: el valor ya es el mismo.';
    const quienes = enumerar(f.caras.map((c) => empresa(c.empresa)));
    const base = `Pedir que ${quienes} ${f.caras.length > 1 ? 'bajen' : 'baje'} a ${pesos(f.min)}, el valor que ya ${f.ref.length > 1 ? 'tienen' : 'tiene'} ${enumerar(f.ref.map(empresa))}.`;
    const conVol = f.caras.filter((c) => c.volumen > 0);
    if (!conVol.length) return `${base} No hay consumo registrado de este código en los últimos ${MESES_VOLUMEN} meses: el ahorro no se estima.`;
    const u = unidadVolumen(f);
    const partes = conVol.map((c) => `${empresa(c.empresa)} ahorraría ${pesos(c.ahorro)} por mes (${cantidad(c.volumen)} ${u} mensuales)`);
    const sinVol = f.caras.filter((c) => !(c.volumen > 0)).map((c) => empresa(c.empresa));
    return `${base} ${enumerar(partes)}.${sinVol.length ? ` ${enumerar(sinVol)} no ${sinVol.length > 1 ? 'tienen' : 'tiene'} consumo registrado de este código.` : ''}`;
  }

  /* ---------- Propuesta de negociación (lista para copiar) ---------- */
  /**
   * Mail al prestador y puntos para la reunión, con el valor de referencia vigente dentro del grupo, la brecha y el
   * volumen combinado de las empresas. El ahorro va aparte: es para uso interno, no se le cuenta al prestador.
   */
  function propuesta(db, prestadorId, opciones = {}) {
    const hoy = opciones.hoy || fechas.hoy();
    const r = opciones.analisis || analizar(db, { hoy });
    const g = r.prestadores.find((x) => x.id === prestadorId);
    if (!g) return null;
    const filas = g.filas.filter((f) => f.brecha > 0 && f.estado !== 'equiparado');
    if (!filas.length) return null;
    const desde = `${fechas.sumarMeses(fechas.periodo(hoy), 1)}-01`;
    const caras = EMPRESAS.filter((e) => filas.some((f) => f.caras.some((c) => c.empresa === e)));
    const vol = {};
    g.empresas.forEach((e) => { vol[e] = filas.reduce((s, f) => s + num(f.volumen[e]), 0); });
    const volTotal = g.empresas.reduce((s, e) => s + vol[e], 0);
    const conVolumen = g.empresas.filter((e) => vol[e] > 0);
    const dias = filas.every((f) => unidadVolumen(f) === 'días');
    const u = dias ? 'días de internación' : filas.some((f) => unidadVolumen(f) === 'días') ? 'prestaciones' : 'prácticas';
    const grupoTxt = 'Care Salud, Celius y MyC';
    const linea = (f) => `• ${f.descripcion} (${f.codigo}): ${enumerar(f.ref.map(empresa))} ${f.ref.length > 1 ? 'pagan' : 'paga'} ${pesos(f.min)}; ${enumerar(f.caras.map((c) => `${empresa(c.empresa)}, ${pesos(c.valor)} (${pct(c.difPct)})`))}. Brecha máxima: ${pesos(f.brecha)} (${pct(f.brechaPct)}).`;
    const volumenTxt = volTotal > 0
      ? `Entre las empresas del grupo les derivamos unas ${cantidad(volTotal)} ${u} por mes de estos códigos (${conVolumen.map((e) => `${empresa(e)} ${cantidad(vol[e])}`).join(', ')}), unas ${cantidad(volTotal * 12)} por año.`
      : 'Estos códigos todavía no tienen consumo registrado en los últimos meses: queremos ordenar los valores antes de derivarles más volumen.';
    const asunto = `Equiparación de valores del grupo ${grupoTxt} · ${g.nombre}`;
    const firma = opciones.usuario ? `${opciones.usuario}\nPrestadores y convenios · ${grupoTxt}` : `Prestadores y convenios · ${grupoTxt}`;
    const mail = [
      `Asunto: ${asunto}`,
      '',
      `Estimados, ${g.nombre}:`,
      '',
      `Les escribimos en nombre del grupo que forman ${grupoTxt}. Cada empresa tiene su propio convenio con ustedes y, para las mismas prácticas, hoy pagamos valores distintos:`,
      '',
      ...filas.map(linea),
      '',
      volumenTxt,
      '',
      `Por eso les proponemos equiparar los valores de ${enumerar(caras.map(empresa))} al mejor valor que ya tienen acordado con el grupo, a partir del ${dmy(desde)}. Así cada empresa paga lo mismo por la misma práctica y podemos seguir derivándoles el volumen de las tres.`,
      '',
      'Quedamos a disposición para conversarlo en una reunión.',
      '',
      'Saludos cordiales,',
      firma
    ].join('\n');
    const puntos = [
      `Valor de referencia vigente dentro del grupo: ${filas.map((f) => `${f.descripcion} (${f.codigo}) ${pesos(f.min)}, de ${enumerar(f.ref.map(empresa))}`).join('; ')}.`,
      `Brecha: ${filas.map((f) => `${f.descripcion}, hasta ${pesos(f.brecha)} (${pct(f.brechaPct)})`).join('; ')}.`,
      volTotal > 0 ? `Volumen combinado del grupo: ${cantidad(volTotal)} ${u} por mes (${conVolumen.map((e) => `${empresa(e)} ${cantidad(vol[e])}`).join(', ')}).` : 'Sin consumo registrado de estos códigos en los últimos meses.',
      `Pedido concreto: que ${enumerar(caras.map(empresa))} ${caras.length > 1 ? 'pasen' : 'pase'} a pagar el mejor valor del grupo desde el ${dmy(desde)}.`,
      'Para los próximos aumentos: negociarlos una sola vez para las tres empresas, con el mismo porcentaje y la misma fecha.'
    ];
    const ahorroMes = redondo(filas.reduce((s, f) => s + f.ahorroMes, 0));
    const porEmpresa = {};
    filas.forEach((f) => f.caras.forEach((c) => { porEmpresa[c.empresa] = redondo((porEmpresa[c.empresa] || 0) + c.ahorro); }));
    const interno = [
      ahorroMes > 0 ? `Ahorro estimado si se equipara: ${pesos(ahorroMes)} por mes (${pesos(ahorroMes * 12)} por año).` : 'Sin consumo registrado: el ahorro no se estima.',
      ...Object.keys(porEmpresa).filter((e) => porEmpresa[e] > 0).map((e) => `${empresa(e)}: ${pesos(porEmpresa[e])} por mes.`),
      'Calculado con los valores vigentes de cada empresa y el consumo de los últimos 6 meses completos. No se le comparte al prestador.'
    ];
    return {
      prestadorId, prestador: g.nombre, asunto, desde, mail, puntos, interno, filas,
      volumen: vol, volumenTotal: volTotal, ahorroMes, ahorroAnual: redondo(ahorroMes * 12), porEmpresa,
      textoPuntos: puntos.map((x, i) => `${i + 1}. ${x}`).join('\n')
    };
  }

  /**
   * Control de una redacción hecha por IA: tiene que llevar todos los montos y porcentajes del borrador y ninguno
   * distinto. Si no, se deja el borrador con los números exactos.
   */
  const montos = (t) => (String(t || '').match(/\$\s?\d{1,3}(?:\.\d{3})+(?:,\d+)?|\$\s?\d+(?:,\d+)?/g) || []).map((x) => x.replace(/[^\d,]/g, '').replace(/,\d+$/, ''));
  const porcentajes = (t) => (String(t || '').match(/\d+(?:,\d+)?\s?%/g) || []).map((x) => x.replace(/[^\d,]/g, ''));
  /** Todos los números del texto (miles sin puntos, enteros sin ceros adelante; códigos y decimales tal cual). */
  const numeros = (t) => (String(t || '').match(/\d[\d.,]*\d|\d/g) || []).map((x) => (/^\d{1,3}(\.\d{3})+$/.test(x) ? x.replace(/\./g, '') : x)).map((x) => (/^\d+$/.test(x) ? String(Number(x)) : x));
  function verificarRedaccion(texto, borrador) {
    const base = String(borrador || '');
    const permitidos = new Set(numeros(base));
    const m = montos(texto);
    const p = porcentajes(texto);
    // Ningún número que no esté en el borrador, y todos los montos y porcentajes del borrador
    const ajenos = numeros(texto).filter((x) => !permitidos.has(x));
    const faltan = Array.from(new Set(montos(base))).filter((x) => !m.includes(x)).concat(Array.from(new Set(porcentajes(base))).filter((x) => !p.includes(x)));
    return { ok: !!String(texto || '').trim() && !ajenos.length && !faltan.length, ajenos: Array.from(new Set(ajenos)), faltan };
  }
  /** El pedido para que Claude mejore la redacción del mail (sin tocar ningún número). */
  function pedidoRedaccion(pr) {
    return [
      'Sos parte del área Prestadores y convenios de un grupo de salud de Argentina formado por Care Salud, Celius y MyC.',
      'Mejorá la redacción del mail de abajo, dirigido a un prestador, para pedirle que iguale los valores de las empresas al mejor valor del grupo.',
      'Reglas: escribí en español rioplatense profesional, cordial y firme. Mantené EXACTAMENTE los mismos montos y porcentajes, con el mismo formato ($ 8.500, +31,8 %); no agregues, no quites y no cambies ningún número. No menciones el ahorro que tendría el grupo. No inventes datos.',
      'Devolvé solo el mail, con la primera línea «Asunto: …».',
      '',
      pr.mail
    ].join('\n');
  }

  /* ---------- Cambiar el estado de la renegociación (operaciones) ---------- */
  /**
   * Avanza al siguiente estado (o al que se indique) la renegociación de un código de un prestador, con su historial.
   * Devuelve { ops, estado } o { error }.
   */
  function opsEstado(db, { prestadorId, codigo, estado = null, usuario = '', nota = '', ahora = new Date().toISOString(), nuevoId = (p) => `${p}_${Date.now().toString(36)}` } = {}) {
    const p = L(db, 'prestadores').find((x) => x.id === prestadorId);
    if (!p) return { error: 'No se encontró el prestador.' };
    const k = P.normCodigo(codigo);
    if (!k) return { error: 'Falta el código de la práctica.' };
    if (estado && !ESTADOS[estado]) return { error: 'Estado desconocido.' };
    const r = L(db, 'renegociaciones').find((x) => x.prestadorId === prestadorId && P.normCodigo(x.codigo) === k);
    const actual = r ? r.estado : 'pendiente';
    const nuevo = estado || (r ? siguienteEstado(actual) : 'negociacion');
    if (r && nuevo === actual) return { ops: [], estado: nuevo };
    const entrada = { estado: nuevo, por: txt(usuario, 120), en: ahora, nota: txt(nota, 300) };
    if (!r) {
      const item = (P.listasDe(db, prestadorId).concat(...P.EMPRESAS.map((e) => P.listasEmpresaDe(db, prestadorId, e.id))).map((l) => (l.items || []).find((i) => P.normCodigo(i.codigo) === k)).find(Boolean)) || {};
      const rec = { id: nuevoId('rng'), prestadorId, codigo: txt(item.codigo || codigo, 40), descripcion: txt(item.descripcion, 160), estado: nuevo, actualizadoPor: entrada.por, actualizadoEn: ahora, creadoEn: ahora, historial: [entrada] };
      return { ops: [{ op: 'insert', col: 'renegociaciones', rec }], estado: nuevo, rec };
    }
    return { ops: [{ op: 'update', col: 'renegociaciones', id: r.id, patch: { estado: nuevo, actualizadoPor: entrada.por, actualizadoEn: ahora, historial: (r.historial || []).concat(entrada) } }], estado: nuevo };
  }

  /**
   * Control del servidor para cada escritura de «renegociaciones»: el historial no se borra ni se reescribe; cada cambio
   * de estado suma una sola entrada, y quién y cuándo los pone el servidor. Devuelve el texto del error o null
   * (y deja la operación con los datos limpios).
   */
  function validarOp(db, op, { usuario = '', ahora = new Date().toISOString() } = {}) {
    if (!op || !['insert', 'update', 'remove'].includes(op.op)) return 'Operación inválida.';
    if (op.op === 'remove') return 'El historial de las renegociaciones no se borra.';
    const lista = L(db, 'renegociaciones');
    const por = txt(usuario, 120);
    if (op.op === 'insert') {
      const r = op.rec || {};
      if (!L(db, 'prestadores').some((p) => p.id === r.prestadorId)) return 'No se encontró el prestador.';
      if (!P.normCodigo(r.codigo)) return 'Falta el código de la práctica.';
      if (!ESTADOS[r.estado]) return 'Estado desconocido.';
      if (lista.some((x) => x.prestadorId === r.prestadorId && P.normCodigo(x.codigo) === P.normCodigo(r.codigo))) return 'Esa práctica ya tiene su renegociación: se cambia su estado.';
      const h = Array.isArray(r.historial) && r.historial.length === 1 ? r.historial[0] : null;
      if (!h || h.estado !== r.estado) return 'El historial empieza con el estado elegido.';
      op.rec = { id: txt(r.id, 60), prestadorId: r.prestadorId, codigo: txt(r.codigo, 40), descripcion: txt(r.descripcion, 160), estado: r.estado, actualizadoPor: por, actualizadoEn: ahora, creadoEn: ahora, creadoPor: txt(r.creadoPor, 60), historial: [{ estado: r.estado, por, en: ahora, nota: txt(h.nota, 300) }] };
      return null;
    }
    const actual = lista.find((x) => x.id === op.id);
    if (!actual) return 'No se encontró la renegociación.';
    const p = op.patch && typeof op.patch === 'object' ? op.patch : {};
    if (Object.keys(p).some((k) => !['estado', 'historial', 'actualizadoPor', 'actualizadoEn'].includes(k))) return 'De una renegociación solo se cambia el estado.';
    if (!ESTADOS[p.estado]) return 'Estado desconocido.';
    const antes = actual.historial || [];
    const despues = Array.isArray(p.historial) ? p.historial : [];
    const nueva = despues[despues.length - 1];
    if (despues.length !== antes.length + 1 || !nueva || nueva.estado !== p.estado) return 'Cada cambio de estado suma una entrada al historial, sin tocar las anteriores.';
    op.patch = { estado: p.estado, actualizadoPor: por, actualizadoEn: ahora, historial: antes.concat({ estado: p.estado, por, en: ahora, nota: txt(nueva.nota, 300) }) };
    return null;
  }

  return {
    ESTADOS, CICLO, siguienteEstado, nombreEstado, UMBRAL_ROJO, MESES_VOLUMEN, validarOp,
    empresasConConvenio, valorEmpresa, fuenteValor, volumenes, renegociaciones, claveReneg,
    analizar, frase, recomendacion, propuesta, verificarRedaccion, pedidoRedaccion, opsEstado,
    pesos, pct, cantidad, unidadVolumen
  };
});
