/* ==========================================================================
   Sistema de Gestión en Salud · Obra social actual (buscador del padrón RNAS)
   ---------------------------------------------------------------------------
   Busca en el catálogo (js/core/rnasCatalog.js) por código RNAS, sigla o
   cualquier palabra del nombre, sin distinguir mayúsculas ni tildes, y
   normaliza lo que se guarda en la Ficha:
     laboral.rnas_tipo    'rnas' | 'fuera' (provincial o régimen propio, sin
                          código RNAS) | 'particular' (sin obra social) | ''
     laboral.rnas_codigo  código RNAS de 6 dígitos (solo 'rnas')
     laboral.rnas_sigla   sigla (puede estar vacía)
     laboral.rnas_nombre  nombre oficial completo
   El código manda: la sigla y el nombre salen siempre del catálogo, nunca de
   lo que escribió el cliente. Sirve en el navegador (SALUD.rnas) y en el
   servidor (require).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rnasCatalog.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.rnas = factory(root.SALUD.rnasCatalog);
  }
})(typeof self !== 'undefined' ? self : this, function (catalogo) {
  'use strict';

  const cat = catalogo || { obrasSociales: [], fueraDelRnas: [] };
  /** Para comparar: sin tildes, en minúsculas y solo letras y números («Obra Médico» → «obra medico»). */
  const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** «1-2620-5», «12620-5» o «126205» → «126205»; '' si no son de 4 a 6 dígitos. */
  const codigoRnas = (c) => { const d = String(c == null ? '' : c).replace(/\D/g, ''); return d.length >= 4 && d.length <= 6 ? d.padStart(6, '0') : ''; };
  /** Palabras que solas no sirven para buscar. */
  const VACIAS = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'para', 'en', 'a', 'obra', 'social']);

  const indexar = (e, tipo) => {
    const sigla = String(e.sigla || '').trim();
    const nombre = String(e.nombre || '').trim();
    const texto = norm(`${sigla} ${nombre}`);
    return { tipo, codigo: tipo === 'rnas' ? codigoRnas(e.codigo) : '', sigla, nombre, ambito: String(e.ambito || ''), clave: norm(sigla).replace(/ /g, ''), palabras: texto.split(' ').filter(Boolean), largo: norm(nombre).split(' ').filter(Boolean).length, texto };
  };
  const LISTA = (cat.obrasSociales || []).map((e) => indexar(e, 'rnas')).filter((e) => e.codigo && e.nombre)
    .concat((cat.fueraDelRnas || []).map((e) => indexar(e, 'fuera')).filter((e) => e.sigla && e.nombre));
  /** Lo que ve el resto del sistema (sin los campos de búsqueda). */
  const publica = (e) => ({ tipo: e.tipo, codigo: e.codigo, sigla: e.sigla, nombre: e.nombre, ambito: e.ambito });

  /** Qué tan bien coincide (0: no coincide). El código y la sigla exactos van primero. */
  function puntaje(e, q) {
    const qn = norm(q);
    if (!qn) return 0;
    const junto = qn.replace(/ /g, '');
    if (/^\d+$/.test(junto)) {
      if (!e.codigo) return 0;
      if (e.codigo === junto || (junto.length >= 4 && junto.length < 6 && e.codigo === junto.padStart(6, '0'))) return 100;
      return junto.length >= 2 && e.codigo.startsWith(junto) ? 70 + junto.length : 0;
    }
    if (e.clave && e.clave === junto) return 95;
    if (e.clave && junto.length >= 2 && e.clave.startsWith(junto)) return 85;
    const todas = qn.split(' ');
    const utiles = todas.filter((t) => !VACIAS.has(t));
    const ts = utiles.length ? utiles : todas;
    // Cada palabra buscada es el comienzo de alguna palabra del nombre o de la sigla
    if (ts.every((t) => e.palabras.some((p) => p.startsWith(t)))) return 60 + (e.palabras.includes(ts[0]) ? 5 : 0);
    // O aparece en el medio de una palabra («comer» en «comercio»), con 3 letras o más
    if (ts.every((t) => t.length >= 3 && e.texto.includes(t))) return 40;
    return 0;
  }

  /**
   * Resultados ordenados: código o sigla exactos, después los que empiezan igual y después por palabras.
   * Si empatan, primero la del nombre más corto (la que más se parece a lo buscado: «petroleros» trae
   * «Obra Social de Petroleros» antes que «… de Petroleros Privados») y después por orden alfabético.
   * `incluirFuera`: también las provinciales y de régimen propio (al final, si empatan).
   */
  function buscar(q, { limite = 8, incluirFuera = true } = {}) {
    return LISTA.filter((e) => incluirFuera || e.tipo === 'rnas')
      .map((e) => ({ e, p: puntaje(e, q) }))
      .filter((x) => x.p > 0)
      .sort((a, b) => b.p - a.p || (a.e.tipo === b.e.tipo ? 0 : a.e.tipo === 'rnas' ? -1 : 1) || a.e.largo - b.e.largo || (a.e.sigla || a.e.nombre).localeCompare(b.e.sigla || b.e.nombre, 'es'))
      .slice(0, Math.max(1, limite))
      .map((x) => publica(x.e));
  }
  const porCodigo = (c) => { const k = codigoRnas(c); const e = k && LISTA.find((x) => x.tipo === 'rnas' && x.codigo === k); return e ? publica(e) : null; };
  const fueraPorSigla = (s) => { const k = norm(s).replace(/ /g, ''); const e = k && LISTA.find((x) => x.tipo === 'fuera' && x.clave === k); return e ? publica(e) : null; };

  /** «126205 · OSECAC — Obra Social de los Empleados…»; sin sigla, «125707 — Obra Social Unión Personal…»; sin código RNAS, «IOMA — Instituto… (sin código RNAS)». */
  function formatear(e) {
    if (!e) return '';
    if (e.tipo === 'fuera') return `${e.sigla} — ${e.nombre} (sin código RNAS)`;
    return e.sigla ? `${e.codigo} · ${e.sigla} — ${e.nombre}` : `${e.codigo} — ${e.nombre}`;
  }
  /** Lo que se escribía antes a mano («OSDE», «osecac», «126205») → la del catálogo, si coincide exacto. */
  function desdeTexto(texto) {
    const t = String(texto || '').trim();
    if (!t) return null;
    if (/^[\d\s.-]+$/.test(t)) return porCodigo(t);
    const k = norm(t);
    const e = LISTA.find((x) => x.clave && x.clave === k.replace(/ /g, '')) || LISTA.find((x) => norm(x.nombre) === k);
    return e ? publica(e) : null;
  }

  const VACIA = () => ({ rnas_tipo: '', rnas_codigo: '', rnas_sigla: '', rnas_nombre: '' });
  const guardable = (e) => ({ rnas_tipo: e.tipo, rnas_codigo: e.codigo, rnas_sigla: e.sigla, rnas_nombre: e.nombre });
  /**
   * Lo que manda el formulario → lo que se guarda: { valor } o { error } si el código no está en el catálogo.
   * Sin elección queda todo vacío; un cliente viejo que manda el texto libre (obraSocialActual) se
   * normaliza si coincide exacto con el catálogo.
   */
  function seleccion(lab = {}) {
    const l = lab || {};
    const tipo = ['rnas', 'fuera', 'particular'].includes(l.rnas_tipo) ? l.rnas_tipo : (l.rnas_codigo ? 'rnas' : '');
    if (tipo === 'particular') return { valor: Object.assign(VACIA(), { rnas_tipo: 'particular' }) };
    if (tipo === 'rnas') {
      const e = porCodigo(l.rnas_codigo);
      return e ? { valor: guardable(e) } : { error: `La obra social con código ${String(l.rnas_codigo || '').slice(0, 12) || '(vacío)'} no está en el padrón RNAS cargado: buscala de nuevo.` };
    }
    if (tipo === 'fuera') {
      const e = fueraPorSigla(l.rnas_sigla);
      return e ? { valor: guardable(e) } : { error: `«${String(l.rnas_sigla || '').slice(0, 30)}» no está en el catálogo de obras sociales: buscala de nuevo.` };
    }
    const vieja = desdeTexto(l.obraSocialActual);
    return { valor: vieja ? guardable(vieja) : VACIA() };
  }

  return {
    norm, codigoRnas, buscar, porCodigo, fueraPorSigla, formatear, desdeTexto, seleccion,
    lista: () => LISTA.map(publica),
    total: () => ({ rnas: LISTA.filter((e) => e.tipo === 'rnas').length, fuera: LISTA.filter((e) => e.tipo === 'fuera').length }),
    actualizado: cat.actualizado || '', fuente: cat.fuente || ''
  };
});
