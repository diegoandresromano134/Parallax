/* ==========================================================================
   Sistema de Gestión en Salud · Buscador de valores y consumo por zona
   ---------------------------------------------------------------------------
   Inteligencia de derivación para Prestadores y convenios, Dirección médica
   (solo lectura) y Dirección y administración:
   · Consumo de una práctica en una zona (y en general): cuántas se hicieron,
     cuánto se pagó y el valor promedio por práctica, por empresa y período.
     Sale de «consumosPrest»: lo que el sistema anota al aprobar cada
     liquidación de prestador (y el histórico de ejemplo en la demostración).
   · Ranking de prestadores de la zona por el valor convenido vigente de la
     práctica de referencia (del más económico al más caro), con lo derivado a
     cada uno en el período y la diferencia contra el promedio.
   · Oportunidad de ahorro: lo que se dejaría de pagar por mes si el volumen
     de la zona se derivara al más económico (o si los demás convenios se
     renegociaran a su valor). Se estima con la relación de precios de la
     práctica de referencia aplicada a lo que se le pagó a cada uno. Con
     «Todas las zonas», cada prestador se compara con el más económico de su
     propia zona (no se deriva a un paciente de CABA al Interior).
   Solo lee: no cambia convenios ni valores.
   Sirve en el navegador (SALUD.valoresZona) y en Node (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./prestacional.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.valoresZona = factory(root.SALUD.calculos, root.SALUD.prestacional);
  }
})(typeof self !== 'undefined' ? self : this, function (calc, P) {
  'use strict';

  const { fechas } = calc;
  const L = (db, c) => (Array.isArray(db && db[c]) ? db[c] : []);
  const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  const redondo = (n, d = 0) => { const f = Math.pow(10, d); return Math.round(num(n) * f) / f; };

  const PERIODOS = [
    { id: 'mes', nombre: 'Mes actual', meses: 1 },
    { id: '3m', nombre: 'Últimos 3 meses', meses: 3 },
    { id: '6m', nombre: 'Últimos 6 meses', meses: 6 },
    { id: 'anio', nombre: 'Año (últimos 12 meses)', meses: 12 }
  ];
  const periodoDe = (id) => PERIODOS.find((p) => p.id === id) || PERIODOS[0];
  const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const nombreMes = (p) => `${MESES_CORTOS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;

  /**
   * Meses que abarca el período (terminan en el mes de hoy) y cuántos meses «equivalentes» son: el mes en curso
   * cuenta por los días que pasaron, así el promedio mensual no queda bajo a mitad de mes.
   */
  function mesesDe(periodo, hoy = fechas.hoy()) {
    const n = periodoDe(periodo).meses;
    const actual = fechas.periodo(hoy);
    const lista = fechas.rango(fechas.sumarMeses(actual, -(n - 1)), actual);
    const dia = Number(hoy.slice(8, 10));
    const ultimo = Number(fechas.ultimoDia(actual).slice(8, 10));
    const equivalentes = (n - 1) + dia / ultimo;
    const texto = n === 1 ? `${nombreMes(actual)} (al ${hoy.slice(8, 10)}/${hoy.slice(5, 7)})` : `${nombreMes(lista[0])} – ${nombreMes(actual)} (al ${hoy.slice(8, 10)}/${hoy.slice(5, 7)})`;
    return { lista, equivalentes, texto };
  }

  const ZONA_TODAS = '';
  const esTodas = (z) => !z || /^(todas|general)$/i.test(String(z));
  const unidadValida = (u) => (P.idEmpresa(u) ? P.idEmpresa(u) : '');

  /** Cuánto de una fila de consumo corresponde a la empresa elegida (con el importe prorrateado por cantidad). */
  function parte(fila, unidad) {
    const cant = num(fila.cantidad);
    if (!unidad) return { cantidad: cant, importe: num(fila.importe) };
    const pu = fila.porUnidad || {};
    const c = num(pu[unidad]);
    if (!c || !cant) return { cantidad: 0, importe: 0 };
    return { cantidad: c, importe: num(fila.importe) * (c / cant) };
  }
  const stats = (cantidad, gasto) => ({ cantidad: Math.round(cantidad), gasto: redondo(gasto), promedio: cantidad ? redondo(gasto / cantidad) : 0 });
  const localidadDe = (p) => [p.localidad, p.partido].filter((x, k, a) => x && a.indexOf(x) === k).join(', ') || (p.domicilio && p.domicilio.localidad) || '';

  /**
   * Analiza una práctica en una zona.
   * opciones: { zona: '' (todas) | 'CABA' | 'Zona Sur'…, practica: 'rx' | 'lab'…, unidad: '' | 'care' | 'celius' | 'myc',
   *             periodo: 'mes' | '3m' | '6m' | 'anio', hoy }
   */
  function analizar(db, opciones = {}) {
    const hoy = opciones.hoy || fechas.hoy();
    const practica = P.practicaZona(opciones.practica) || P.PRACTICAS_ZONA[0];
    const zona = esTodas(opciones.zona) ? ZONA_TODAS : (P.ZONAS.find((z) => z === opciones.zona) || ZONA_TODAS);
    const unidad = unidadValida(opciones.unidad);
    const per = periodoDe(opciones.periodo);
    const meses = mesesDe(per.id, hoy);
    const enPeriodo = new Set(meses.lista);

    const prestadores = L(db, 'prestadores').filter((p) => !p.directorio);
    const porId = new Map(prestadores.map((p) => [p.id, p]));
    const zonaPrest = new Map(prestadores.map((p) => [p.id, P.zonaDe(p)]));

    // Consumo del período por zona y por prestador.
    const porZona = {};
    P.ZONAS.forEach((z) => { porZona[z] = { cantidad: 0, gasto: 0 }; });
    const porPrestador = new Map();
    L(db, 'consumosPrest').forEach((f) => {
      if (f.practica !== practica.id || !enPeriodo.has(f.periodo)) return;
      const z = zonaPrest.get(f.prestadorId);
      if (!z) return;
      const x = parte(f, unidad);
      if (!x.cantidad) return;
      porZona[z].cantidad += x.cantidad; porZona[z].gasto += x.importe;
      const acc = porPrestador.get(f.prestadorId) || { cantidad: 0, gasto: 0 };
      acc.cantidad += x.cantidad; acc.gasto += x.importe;
      porPrestador.set(f.prestadorId, acc);
    });
    const zonas = P.ZONAS.map((z) => Object.assign({ zona: z }, stats(porZona[z].cantidad, porZona[z].gasto)));
    const tot = zonas.reduce((s, z) => ({ cantidad: s.cantidad + z.cantidad, gasto: s.gasto + z.gasto }), { cantidad: 0, gasto: 0 });
    const general = stats(tot.cantidad, tot.gasto);
    const enZona = zona ? zonas.find((z) => z.zona === zona) : general;

    // Ranking: prestadores activos de la zona que atienden a la empresa, por su valor vigente de la práctica de referencia.
    const candidatos = prestadores.filter((p) => p.estado !== 'Baja' && (!zona || zonaPrest.get(p.id) === zona) && (!unidad || P.unidadesDe(p).includes(unidad)));
    const conValor = [];
    const sinValor = [];
    candidatos.forEach((p) => {
      const v = P.valorVigente(db, p.id, practica.referencia, hoy);
      const c = porPrestador.get(p.id) || { cantidad: 0, gasto: 0 };
      const fila = { prestadorId: p.id, nombre: P.nombre(p), codigo: p.codigo || '', zona: zonaPrest.get(p.id), localidad: localidadDe(p), tipo: p.tipo || '', cantidad: Math.round(c.cantidad), gasto: redondo(c.gasto), unidades: P.unidadesDe(p) };
      if (v && v.valor > 0) conValor.push(Object.assign(fila, { valor: v.valor, vigenciaDesde: v.lista.vigenciaDesde || '' }));
      else if (c.cantidad) sinValor.push(fila);
    });
    conValor.sort((a, b) => a.valor - b.valor || b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre, 'es'));
    const min = conValor.length ? conValor[0].valor : 0;
    const promedioValor = conValor.length ? redondo(conValor.reduce((s, r) => s + r.valor, 0) / conValor.length) : 0;
    // El más económico de cada zona: la derivación (o la renegociación) se compara dentro de la misma zona.
    const minZona = {};
    conValor.forEach((r) => { if (!(r.zona in minZona)) minZona[r.zona] = r.valor; });
    const vistos = new Set();
    conValor.forEach((r, k) => {
      const refZona = minZona[r.zona];
      r.puesto = k + 1;
      r.masEconomico = k === 0;
      r.masEconomicoZona = !vistos.has(r.zona);
      vistos.add(r.zona);
      r.valorMasEconomicoZona = refZona;
      r.difPct = promedioValor ? redondo(((r.valor - promedioValor) / promedioValor) * 100, 1) : 0;
      r.difVsMin = redondo(r.valor - refZona);
      // Lo que se pagó de más contra el más económico de su zona, con la misma mezcla de prácticas: gasto × (1 − mín / valor).
      r.sobrecostoMes = r.valor > refZona && r.gasto ? redondo((r.gasto * (1 - refZona / r.valor)) / meses.equivalentes) : 0;
    });
    const ahorroMensual = redondo(conValor.reduce((s, r) => s + r.sobrecostoMes, 0));
    const gastoMensual = enZona.gasto ? redondo(enZona.gasto / meses.equivalentes) : 0;
    const mas = conValor[0] || null;
    const caro = conValor.length > 1 ? conValor[conValor.length - 1] : null;
    return {
      practica, zona, zonaNombre: zona || 'Todas las zonas (General)', unidad, unidadNombre: unidad ? P.nombreEmpresa(unidad) : 'Todas las empresas',
      periodo: per, meses, hoy,
      enZona, general, porZona: zonas,
      ranking: conValor, sinValor, promedioValor, minimo: min,
      masEconomico: mas, masCaro: caro,
      masEconomicoPorZona: conValor.filter((r) => r.masEconomicoZona),
      brechaPct: mas && caro ? redondo(((caro.valor - mas.valor) / mas.valor) * 100, 1) : 0,
      gastoMensual,
      ahorroMensual, ahorroAnual: redondo(ahorroMensual * 12),
      ahorroPct: gastoMensual ? redondo((ahorroMensual / gastoMensual) * 100, 1) : 0,
      derivables: conValor.filter((r) => r.sobrecostoMes > 0).length
    };
  }

  return { PERIODOS, periodoDe, mesesDe, analizar, nombreMes };
});
