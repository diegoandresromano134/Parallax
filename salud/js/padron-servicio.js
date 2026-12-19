/* ==========================================================================
   Sistema de Gestión en Salud · Afiliados: servicio del importador de altas y bajas (ARCA / SSS)
   ---------------------------------------------------------------------------
   SALUD.padronServicio:
   · leer(archivo)            bytes y huella (SHA-256) de un archivo elegido o del ejemplo.
   · vistaPrevia(o)           lee, interpreta y cruza con el padrón, sin cambiar nada.
   · recalcular(previa, o)    la misma lectura con otra unidad, período o tipo.
   · ejemplo(o)               el archivo de ejemplo ARCA/SSS para probar el circuito con un clic.
   · aplicar(o)               confirma el lote.
     - Con el servidor: POST /api/padron/lotes. El servidor lee el archivo de
       nuevo (no se fía de la vista previa), cruza, aplica y guarda el lote.
     - En la demostración: el mismo núcleo (SALUD.padron) sobre la base del navegador.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const P = SALUD.padron;
  const C = SALUD.credenciales;
  const hoy = () => SALUD.calculos.fechas.hoy();
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const falla = (m, status) => Object.assign(new Error(m), { status });

  /** La base con la que se cruza: completa en la demostración; la que ve Dirección, con el servidor. */
  const base = () => (datos.modo === 'demo' ? datos.completa : datos.db) || {};
  const bloqueoLegal = (db) => (a) => (SALUD.juridico ? SALUD.juridico.cambioBloqueado(db, a, { estado: 'baja' }, hoy()) : null);

  async function huella(bytes) {
    try {
      if (root.crypto && root.crypto.subtle) return C.hex(new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes)));
    } catch (e) { /* sigue con el cálculo propio */ }
    return C.hex(C.sha256(bytes));
  }
  function base64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return root.btoa(s);
  }

  /** archivo: un File del selector, o { nombre, texto } (el ejemplo). */
  async function leer(archivo) {
    if (!archivo) throw falla('Elegí un archivo.', 400);
    let bytes, nombre;
    if (typeof archivo.texto === 'string') {
      bytes = new TextEncoder().encode(archivo.texto);
      nombre = archivo.nombre || 'padron.txt';
    } else {
      if (archivo.size > P.MAX_BYTES) throw falla('El archivo supera los 15 MB.', 413);
      if (!archivo.size) throw falla('El archivo está vacío.', 400);
      bytes = new Uint8Array(await archivo.arrayBuffer());
      nombre = archivo.name || 'padron.txt';
    }
    return { nombre, bytes, tamano: bytes.length, hash: await huella(bytes) };
  }

  function cruzar(lectura, interp, o) {
    const db = base();
    const v = P.validarOpciones({ unidad: o.unidad, periodo: o.periodo, tipo: o.tipo, hoy: hoy() });
    const resultado = P.procesar(db, interp, { unidad: v.unidad, periodo: v.periodo, tipo: v.tipo, hoy: v.hoy, bloqueoLegal: bloqueoLegal(db), repetido: P.loteRepetido(db, { hash: o.hash, unidad: v.unidad, periodo: v.periodo }) });
    return { unidad: v.unidad, periodo: v.periodo, tipo: v.tipo, lectura, interp, resultado };
  }

  /** o: { archivo (de leer), unidad, periodo, tipo } → { archivo, lectura, interp, resultado, ... } */
  async function vistaPrevia(o) {
    const a = o.archivo;
    const lectura = await P.leerArchivo(a.bytes, a.nombre, { disenos: P.disenosDe(base()) });
    const interp = P.interpretar(lectura);
    return Object.assign({ archivo: a }, cruzar({ formato: lectura.formato, detalle: lectura.detalle, hojas: (lectura.hojas || []).length }, interp, Object.assign({}, o, { hash: a.hash })));
  }
  /** Otra unidad, período o tipo sobre el mismo archivo ya leído. */
  function recalcular(previa, o) {
    return Object.assign({ archivo: previa.archivo }, cruzar(previa.lectura, previa.interp, Object.assign({}, o, { hash: previa.archivo.hash })));
  }
  /** El archivo de ejemplo de ARCA/SSS para la unidad, el período y el tipo elegidos. */
  function ejemplo(o) {
    const db = base();
    return P.ejemplo(db, { unidad: o.unidad, periodo: o.periodo, tipo: o.tipo, hoy: hoy(), bloqueoLegal: bloqueoLegal(db) });
  }

  const servidor = {
    async aplicar(o) {
      const a = o.archivo;
      const r = await datos.api('/api/padron/lotes', { json: { unidad: o.unidad, periodo: o.periodo, tipo: o.tipo, archivo: { nombre: a.nombre, contenido: base64(a.bytes) } } });
      await datos.recargar();
      return r.lote;
    }
  };
  const demo = {
    async aplicar(o) {
      if (!P.puedeImportar(datos.rol)) throw falla('Solo Dirección y administración importa y aplica altas y bajas del padrón. Tu rol lo puede consultar.', 403);
      const a = o.archivo;
      const db = datos.completa;
      const lectura = await P.leerArchivo(a.bytes, a.nombre, { disenos: P.disenosDe(db) });
      const u = datos.usuario || {};
      const lote = P.importarLectura(db, lectura, {
        unidad: o.unidad, periodo: o.periodo, tipo: o.tipo, hoy: hoy(), nombre: a.nombre, tamano: a.tamano, hash: a.hash,
        usuario: { id: u.id || null, nombre: u.nombre || u.usuario, usuario: u.usuario }, nuevoId, ahora: new Date().toISOString(), bloqueoLegal: bloqueoLegal(db)
      });
      datos.refrescar();
      return lote;
    }
  };

  SALUD.padronServicio = {
    leer, vistaPrevia, recalcular, ejemplo,
    aplicar: (o) => (datos.modo === 'servidor' ? servidor : demo).aplicar(o)
  };
})(typeof self !== 'undefined' ? self : this);
