/* ==========================================================================
   Sistema de Gestión en Salud · App del afiliado: buscador por CUIL/CUIT o DNI
   ---------------------------------------------------------------------------
   La vista previa de la App del afiliado se abre buscando a la persona por su
   CUIL/CUIT o su DNI, nunca por nombre: con miles de afiliados, un nombre trae
   homónimos. El número va con o sin guiones, puntos ni espacios
   (27-32456789-4, 27324567894, 32.456.789 o 32456789).
   · 11 dígitos: CUIL/CUIT exacto. Si la persona no tiene CUIL cargado, vale el
     DNI que el CUIL lleva adentro, siempre que el CUIL sea válido.
   · 7 u 8 dígitos: DNI exacto.
   Encuentra al titular o a un familiar del grupo. Con un familiar se abre la
   App del titular, que es la que muestra las credenciales de todo el grupo.
   Si el número figura más de una vez, vale la persona que no está de baja
   (el titular antes que un familiar) y, entre iguales, el alta más reciente.
   El estado de cobertura usa las mismas etiquetas que el Padrón General.
   Sirve en el navegador (SALUD.appBuscar) y en Node (require), para las pruebas.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calculos.js'), require('./credenciales.js'), require('./ventas.js'), require('./credenciales-alta.js'), require('./juridico.js'));
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.appBuscar = factory(root.SALUD.calculos, root.SALUD.credenciales, root.SALUD.ventas, root.SALUD.credAlta, root.SALUD.juridico);
  }
})(typeof self !== 'undefined' ? self : this, function (calculos, C, V, CA, J) {
  'use strict';

  const { fechas } = calculos;
  const L = (db, k) => (db && Array.isArray(db[k]) ? db[k] : []);
  const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
  const miles = (d) => String(d || '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  const MENSAJES = {
    vacio: 'Escribí el CUIL/CUIT o el DNI del afiliado.',
    letras: 'Solo se busca por CUIL/CUIT o DNI, no por nombre ni apellido.',
    largo: 'Revisá el número: el DNI tiene 7 u 8 dígitos y el CUIL/CUIT, 11.',
    no: 'No se encontró ningún afiliado con ese CUIL/CUIT o DNI.'
  };
  const AYUDAS = {
    letras: 'Escribí solo el número, con o sin guiones ni puntos.',
    cuit: 'Además, ese número no es un CUIL/CUIT válido: revisá los dígitos.'
  };

  /**
   * Lo que se escribió → { tipo: 'cuil' | 'dni', valor } (solo dígitos; el DNI sin ceros adelante)
   * o { error: 'vacio' | 'letras' | 'largo' }. Un «DNI», «CUIL» o «CUIT» adelante del número se ignora.
   */
  function leer(texto) {
    const s = String(texto == null ? '' : texto).trim().replace(/^(cuil\/cuit|cuit\/cuil|dni|du|cuil|cuit)\b[^0-9]*/i, '');
    if (/[a-zñáéíóúü]/i.test(s)) return { error: 'letras' };
    const d = dig(s);
    if (!d) return { error: 'vacio' };
    if (d.length === 11) return { tipo: 'cuil', valor: d };
    const n = String(Number(d));
    if (n.length === 7 || n.length === 8) return { tipo: 'dni', valor: n };
    return { error: 'largo' };
  }

  const deBaja = (a) => !!a && a.estado === 'baja';

  /**
   * Busca a la persona por CUIL/CUIT o DNI, con coincidencia exacta.
   * → { ok: true, afiliado, miembroId, titular, por: 'cuil' | 'dni', coincidencias }
   *   o { ok: false, motivo: 'vacio' | 'letras' | 'largo' | 'no', texto, ayuda }.
   */
  function buscar(db, texto) {
    const q = leer(texto);
    if (q.error) return { ok: false, motivo: q.error, texto: MENSAJES[q.error], ayuda: AYUDAS[q.error] || '' };
    const cuilOk = q.tipo === 'cuil' && V.cuitValido(q.valor);
    const dniDelCuil = cuilOk ? V.dniDeCuit(q.valor) : '';
    const hallados = [];
    L(db, 'afiliados').forEach((a) => {
      if (!C.esPersona(a)) return;
      C.miembros(a).forEach((m) => {
        const x = m.titular ? a : (m.datos || {});
        const dni = V.dniNorm(m.dni);
        const cuil = dig(x.cuit || x.cuil);
        const coincide = q.tipo === 'dni' ? !!dni && dni === q.valor
          : cuil.length === 11 ? cuil === q.valor : !!dni && dni === dniDelCuil;
        if (coincide) hallados.push({ afiliado: a, miembroId: m.miembroId, titular: m.titular });
      });
    });
    if (!hallados.length) return { ok: false, motivo: 'no', texto: MENSAJES.no, ayuda: q.tipo === 'cuil' && !cuilOk ? AYUDAS.cuit : '' };
    const rango = (x) => (deBaja(x.afiliado) ? 2 : 0) + (x.titular ? 0 : 1);
    hallados.sort((x, y) => rango(x) - rango(y) || String(y.afiliado.alta || '').localeCompare(String(x.afiliado.alta || '')));
    return Object.assign({ ok: true, por: q.tipo, coincidencias: hallados.length }, hallados[0]);
  }

  /** Unidad de negocio: la del afiliado o la de su plan; si no tiene ninguna, Care Salud (como el importador del padrón). */
  function unidad(db, a) {
    const p = C.plan(db, a);
    const id = V.idUnidad(a && a.unidad) || (p && V.idUnidad(p.unidad)) || 'care';
    return V.UNIDADES[id] || V.UNIDADES.care;
  }

  /** Cobertura de una persona, con las etiquetas del Padrón General. */
  function cobertura(db, a, miembroId, hoy) {
    if (CA && CA.coberturaPersona) return CA.coberturaPersona(db, a, miembroId, hoy);
    return C.coberturaDe(db, C.credencialDe(db, a.id, miembroId), hoy);
  }

  /**
   * Datos de la tarjeta de confirmación: nombre y apellido, CUIL/CUIT y DNI (con formato), unidad de negocio,
   * cuántas personas tiene el grupo familiar y el estado de cobertura de la persona encontrada.
   */
  function resumen(db, a, miembroId, hoy = fechas.hoy()) {
    const ms = a ? C.miembros(a) : [];
    const m = ms.find((x) => x.miembroId === miembroId) || ms[0];
    if (!m) return null;
    const x = m.titular ? a : (m.datos || {});
    const cuil = dig(x.cuit || x.cuil);
    const cred = C.credencialDe(db, a.id, m.miembroId);
    const estado = cred ? C.estadoEfectivo(db, cred, hoy) : '';
    const u = unidad(db, a);
    const titularNombre = `${a.nombre || ''} ${a.apellido || ''}`.trim();
    return {
      afiliadoId: a.id, miembroId: m.miembroId, titular: m.titular, vinculo: m.titular ? 'Titular' : (m.vinculo || 'Familiar'),
      nombre: m.titular ? titularNombre : m.nombre, titularNombre, numero: a.numero || '',
      cuit: cuil.length === 11 ? V.formatoCuit(cuil) : '', dni: miles(V.dniNorm(m.dni)),
      unidadId: u.id, unidad: u.nombre,
      personas: ms.length, familiares: ms.length - 1,
      cobertura: cobertura(db, a, m.miembroId, hoy),
      credencial: estado, vence: estado === 'por_vencer' && cred ? cred.vencimiento || '' : ''
    };
  }

  /**
   * Tres ejemplos reales del padrón para probar el buscador, cada uno escrito de otra forma (si se puede,
   * de grupos sin un caso abierto en Legales, para que la App se vea como la de cualquier afiliado):
   *   · Activo: el titular del grupo más grande con todas las credenciales activas (CUIL con guiones).
   *   · Provisorio: un familiar con credencial provisoria (DNI con puntos); si no hay, un titular por vencer.
   *   · Suspendido: un titular suspendido (CUIL sin guiones); si no hay, un familiar suspendido por documentación.
   * opciones.enLegales(afiliado) dice si tiene un caso en Legales; si no viene, se mira en los expedientes y
   * las notificaciones (o, si el rol no los ve, en el estado legal que manda el servidor con el afiliado).
   * → [{ clave, etiqueta, tono, valor, afiliadoId, miembroId }]
   */
  function ejemplos(db, hoy = fechas.hoy(), opciones) {
    const o = opciones || {};
    const porNumero = (x, y) => String(x.numero || '').localeCompare(String(y.numero || ''));
    const conExpedientes = !!(db && (db.expedientes || db.notificacionesLegales));
    const enLegales = typeof o.enLegales === 'function' ? o.enLegales
      : (a) => (conExpedientes ? !!(J && J.estadoAfiliado) && J.estadoAfiliado(db, a.id, hoy).nivel !== 'ninguno' : !!(a.estadoLegal && a.estadoLegal.nivel && a.estadoLegal.nivel !== 'ninguno'));
    const todas = L(db, 'afiliados').filter((a) => C.esPersona(a) && !deBaja(a)).sort(porNumero);
    // Primero los que no tienen un caso en Legales; los otros quedan al final, por si no hay más
    const personas = todas.filter((a) => !enLegales(a)).concat(todas.filter(enLegales));
    const estados = (a) => C.miembros(a).map((m) => {
      const c = C.credencialDe(db, a.id, m.miembroId);
      return { m, c, e: c ? C.estadoEfectivo(db, c, hoy) : '' };
    });
    const cuilODni = (a, guiones) => (dig(a.cuit).length === 11 ? (guiones ? V.formatoCuit(a.cuit) : dig(a.cuit)) : V.dniNorm(a.dni));
    const out = [];

    let activo = null;
    personas.forEach((a) => {
      if (a.estado !== 'activo') return;
      const es = estados(a);
      if (!es.every((x) => x.e === 'activa' && !C.habilitacionManual(db, x.c, hoy))) return;
      if (!activo || es.length > activo.n) activo = { a, n: es.length };
    });
    if (activo) out.push({ clave: 'activo', etiqueta: 'Activo', tono: 'verde', valor: cuilODni(activo.a, true), afiliadoId: activo.a.id, miembroId: activo.a.id });

    let prov = null;
    personas.some((a) => estados(a).some((x) => {
      if (x.m.titular || x.e !== 'provisoria' || !V.dniNorm(x.m.dni)) return false;
      prov = { a, m: x.m };
      return true;
    }));
    if (prov) out.push({ clave: 'provisorio', etiqueta: 'Provisorio', tono: 'ambar', valor: miles(V.dniNorm(prov.m.dni)), afiliadoId: prov.a.id, miembroId: prov.m.miembroId });
    else {
      const pv = personas.find((a) => { const c = C.credencialDe(db, a.id, a.id); return c && C.estadoEfectivo(db, c, hoy) === 'por_vencer'; });
      if (pv) out.push({ clave: 'por_vencer', etiqueta: 'Por vencer', tono: 'ambar', valor: miles(V.dniNorm(pv.dni)), afiliadoId: pv.id, miembroId: pv.id });
    }

    const susp = personas.find((a) => cobertura(db, a, a.id, hoy).clave === 'suspendido');
    if (susp) out.push({ clave: 'suspendido', etiqueta: 'Suspendido', tono: 'rojo', valor: cuilODni(susp, false), afiliadoId: susp.id, miembroId: susp.id });
    else {
      let doc = null;
      personas.some((a) => estados(a).some((x) => {
        if (x.m.titular || x.e !== 'suspendida_doc' || !V.dniNorm(x.m.dni)) return false;
        doc = { a, m: x.m };
        return true;
      }));
      if (doc) out.push({ clave: 'suspendido', etiqueta: 'Suspendido', tono: 'rojo', valor: V.dniNorm(doc.m.dni), afiliadoId: doc.a.id, miembroId: doc.m.miembroId });
    }
    // Cada ejemplo tiene que encontrar exactamente a esa persona
    return out.filter((x) => { const r = buscar(db, x.valor); return r.ok && r.afiliado.id === x.afiliadoId && r.miembroId === x.miembroId; });
  }

  return { MENSAJES, leer, buscar, unidad, resumen, ejemplos };
});
