/* ==========================================================================
   Sistema de Gestión en Salud · Firmas de la Dirección médica (navegador)
   ---------------------------------------------------------------------------
   SALUD.firmaServicio: enviar a firma, firmar con PIN, observar, retirar,
   verificar y la clave del médico.
   · Con el servidor: /api/firmas/… (Ed25519, clave privada cifrada con el PIN).
   · En la demostración: las mismas reglas sobre la base del navegador, con
     una firma HMAC-SHA256 marcada como «de demostración».
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const F = SALUD.firmas;
  const C = SALUD.credenciales; // SHA-256 y HMAC en JavaScript
  const P = SALUD.prestacional;

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/firmas/${ruta}`, opts);
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  const servidor = {
    demo: false,
    clave: () => api('clave'),
    crearClave: (pin, matricula, pinActual) => api('clave', { json: { pin, matricula, pinActual } }),
    enviar: (tipo, refId, mensaje, forzar) => conRecarga(api('enviar', { json: { tipo, refId, mensaje, forzar: !!forzar } })),
    firmar: (id, pin) => conRecarga(api(`${encodeURIComponent(id)}/firmar`, { json: { pin } })),
    observar: (id, texto) => conRecarga(api(`${encodeURIComponent(id)}/observar`, { json: { texto } })),
    anular: (id) => conRecarga(api(`${encodeURIComponent(id)}/anular`, { json: {} })),
    verificar: (id) => api(`${encodeURIComponent(id)}/verificar`)
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const usuario = () => datos.usuario || {};
  const err = (m) => Promise.reject(new Error(m));
  const CLAVE = () => `gestion-salud.firma-demo.${usuario().id}`;
  const leerClave = () => { try { return JSON.parse(root.localStorage.getItem(CLAVE()) || 'null'); } catch (e) { return null; } };
  const derivar = (pin, sal) => C.hex(C.sha256(`${sal}:${pin}`));
  const verificador = (clave) => C.hex(C.hmacSha256(clave, 'verificador'));
  const escribeRef = (tipo) => SALUD.modelo.puedeEscribir(datos.rol, tipo === 'liquidacion' ? 'liquidaciones' : 'gastos');
  function aplicar(ops) { ops.forEach((op) => { if (op.op === 'insert') L(op.col).push(op.rec); else { const r = L(op.col).find((x) => x.id === op.id); if (r) Object.assign(r, op.patch); } }); }

  const demo = {
    demo: true,
    async clave() {
      const k = leerClave();
      return { firmaMedica: SALUD.modelo.firmaMedica(datos.rol), firmaAuditoria: SALUD.modelo.firmaAuditoria(datos.rol), tiene: !!k, huella: k ? k.huella : null, matricula: k ? k.matricula : '', nombre: k ? k.nombre : '', creada: k ? k.creada : null };
    },
    async crearClave(pin, matricula, pinActual) {
      if (!SALUD.modelo.tieneFirma(datos.rol)) return err('Tu rol no firma documentos.');
      if (String(pin || '').length < 6) return err('El PIN de firma tiene que tener al menos 6 caracteres.');
      if (SALUD.modelo.firmaMedica(datos.rol) && !String(matricula || '').trim()) return err('Indicá tu matrícula (MN o MP).');
      const previa = leerClave();
      if (previa && verificador(derivar(pinActual || '', previa.sal)) !== previa.verificador) return err('El PIN actual no es correcto.');
      const sal = C.hex(C.sha256(`${Date.now()}${Math.random()}`)).slice(0, 32);
      const clave = derivar(pin, sal);
      const k = { sal, verificador: verificador(clave), huella: C.hex(C.sha256(`pub:${clave}`)).slice(0, 32).replace(/(.{4})(?!$)/g, '$1:'), matricula: String(matricula).trim(), nombre: usuario().nombre || usuario().usuario, creada: new Date().toISOString() };
      try { root.localStorage.setItem(CLAVE(), JSON.stringify(k)); } catch (e) { return err('No se pudo guardar la firma en este navegador.'); }
      return { tiene: true, huella: k.huella, matricula: k.matricula, nombre: k.nombre, creada: k.creada };
    },
    /** Firma de demostración de un texto (HMAC-SHA256 con la clave derivada del PIN); con el servidor es Ed25519. */
    async firmarTexto(pin, texto) {
      const k = leerClave();
      if (!k) return err('Todavía no creaste tu firma.');
      const clave = derivar(pin, k.sal);
      if (verificador(clave) !== k.verificador) return err('PIN de firma incorrecto.');
      return { algoritmo: 'HMAC-SHA256 (demostración)', valor: C.hex(C.hmacSha256(clave, texto)), huella: k.huella, claveDemo: clave, matricula: k.matricula, nombre: k.nombre };
    },
    async enviar(tipo, refId, mensaje, forzar) {
      if (!escribeRef(tipo)) return err(tipo === 'liquidacion' ? 'Solo Prestaciones envía liquidaciones a firmar.' : 'Solo Finanzas envía compras a firmar.');
      const d = db();
      let opts = {};
      if (tipo === 'liquidacion') {
        const q = L('liquidaciones').find((x) => x.id === refId);
        if (!q) return err('No se encontró la liquidación.');
        if (['Aprobada', 'Pagada', 'En firma'].includes(q.estado)) return err('La liquidación ya está en firma o aprobada.');
        if (!(q.lineas || []).length) return err('La liquidación no tiene prestaciones cargadas.');
        const v = P.valorizar(d, q);
        if (v.alertas.sinAuditoria.length && !(forzar && datos.rol === 'admin')) return err(`Faltan auditorías compartidas de: ${v.alertas.sinAuditoria.join(', ')}.`);
        opts = { forzada: !!(forzar && v.alertas.sinAuditoria.length) };
      } else {
        const g = L('gastos').find((x) => x.id === refId);
        if (!g || !F.requiereFirma(d, g) || g.origen === 'liquidacion') return err('Esta compra no se firma por acá.');
        const e = F.estadoFirma(d, 'compra', g.id).estado;
        if (e === 'pendiente' || e === 'firmada') return err(e === 'pendiente' ? 'Ya está en la bandeja del Director médico.' : 'Ya está firmada.');
      }
      const doc = F.documentoDe(d, tipo, refId, opts);
      const ahora = new Date().toISOString();
      L('firmas').forEach((f) => { if (f.tipo === tipo && f.refId === refId && ['pendiente', 'observada', 'firmada'].includes(f.estado)) f.estado = 'reemplazada'; });
      const f = { id: nuevoId('fir'), tipo, refId, estado: 'pendiente', documento: doc, hash: F.hashDe(doc), resumen: F.resumenDe(d, tipo, doc), enviadoPor: { usuario: usuario().usuario, nombre: usuario().nombre || usuario().usuario }, enviadoEn: ahora, mensaje: String(mensaje || '').trim(), firma: null, observacion: null, historial: [{ evento: 'enviado', por: usuario().usuario, en: ahora, detalle: String(mensaje || '').slice(0, 200) }] };
      L('firmas').push(f);
      if (tipo === 'liquidacion') Object.assign(L('liquidaciones').find((x) => x.id === refId), { estado: 'En firma', firmaId: f.id });
      datos.refrescar();
      return { firma: f };
    },
    async firmar(id, pin) {
      if (!SALUD.modelo.firmaMedica(datos.rol)) return err('Solo el Director médico firma.');
      const f = L('firmas').find((x) => x.id === id);
      if (!f || f.estado !== 'pendiente') return err('Ese documento no está pendiente de firma.');
      const k = leerClave();
      if (!k) return err('Todavía no creaste tu firma. Creala con tu PIN y tu matrícula.');
      const clave = derivar(pin, k.sal);
      if (verificador(clave) !== k.verificador) return err('PIN de firma incorrecto.');
      const d = db();
      const actual = F.documentoDe(d, f.tipo, f.refId, { forzada: f.documento.sinAuditoriaCompartida });
      if (!actual || F.hashDe(actual) !== f.hash) return err('El documento cambió desde que se envió. No se puede firmar: pedí que lo reenvíen.');
      const firmadoEn = new Date().toISOString();
      const texto = F.textoFirmado(f, firmadoEn);
      f.firma = { algoritmo: 'HMAC-SHA256 (demostración)', valor: C.hex(C.hmacSha256(clave, texto)), texto, firmadoEn, huella: k.huella, claveDemo: clave, firmante: { userId: usuario().id, usuario: usuario().usuario, nombre: k.nombre, matricula: k.matricula } };
      f.estado = 'firmada';
      f.historial.push({ evento: 'firmado', por: usuario().usuario, en: firmadoEn, detalle: k.huella });
      let gastoId = null;
      if (f.tipo === 'liquidacion') {
        const r = P.opsAprobarLiquidacion(d, f.refId, { usuario: `${k.nombre} (firma médica)`, forzar: !!f.documento.sinAuditoriaCompartida, nuevoId });
        if (r.error) { f.estado = 'pendiente'; f.firma = null; f.historial.pop(); return err(r.error); }
        aplicar(r.ops);
        gastoId = r.gastoId;
        const g = L('gastos').find((x) => x.id === gastoId);
        if (g) Object.assign(g, { firmaId: f.id, firmaHash: f.hash });
        Object.assign(L('liquidaciones').find((x) => x.id === f.refId), { firmaId: f.id });
      }
      datos.refrescar();
      return { firma: f, gastoId };
    },
    async observar(id, texto) {
      if (!SALUD.modelo.firmaMedica(datos.rol)) return err('Solo el Director médico observa documentos.');
      const f = L('firmas').find((x) => x.id === id);
      if (!f || f.estado !== 'pendiente') return err('Ese documento no está pendiente de firma.');
      const t = String(texto || '').trim();
      if (t.length < 5) return err('Escribí qué hay que corregir.');
      const en = new Date().toISOString();
      Object.assign(f, { estado: 'observada', observacion: { texto: t, por: usuario().usuario, nombre: usuario().nombre, en } });
      f.historial.push({ evento: 'observado', por: usuario().usuario, en, detalle: t.slice(0, 200) });
      if (f.tipo === 'liquidacion') { const q = L('liquidaciones').find((x) => x.id === f.refId); if (q) Object.assign(q, { estado: 'Observada', observaciones: `Observación de la Dirección médica (${en.slice(0, 10).split('-').reverse().join('/')}): ${t}` }); }
      datos.refrescar();
      return { firma: f };
    },
    async anular(id) {
      const f = L('firmas').find((x) => x.id === id);
      if (!f || f.estado !== 'pendiente') return err('Solo se puede retirar un documento pendiente de firma.');
      if (!(datos.rol === 'admin' || escribeRef(f.tipo))) return err('Lo retira quien lo envió o Dirección.');
      f.estado = 'anulada';
      f.historial.push({ evento: 'retirado', por: usuario().usuario, en: new Date().toISOString(), detalle: '' });
      if (f.tipo === 'liquidacion') { const q = L('liquidaciones').find((x) => x.id === f.refId); if (q && q.estado === 'En firma') q.estado = 'En revisión'; }
      datos.refrescar();
      return { firma: f };
    },
    async verificar(id) {
      const f = L('firmas').find((x) => x.id === id);
      if (!f) return err('Firma no encontrada.');
      const actual = F.documentoDe(db(), f.tipo, f.refId, { forzada: f.documento.sinAuditoriaCompartida });
      const hashActual = actual ? F.hashDe(actual) : null;
      const firmaValida = f.firma ? f.firma.texto === F.textoFirmado(f, f.firma.firmadoEn) && C.hex(C.hmacSha256(f.firma.claveDemo || '', f.firma.texto)) === f.firma.valor : null;
      return { hash: f.hash, documentoIntegro: F.hashDe(f.documento) === f.hash, coincideConLoActual: hashActual === f.hash, hashActual, firmaValida, algoritmo: f.firma ? f.firma.algoritmo : null, huella: f.firma ? f.firma.huella : null };
    }
  };

  SALUD.firmaServicio = new Proxy({}, { get: (t, k) => (datos.modo === 'servidor' ? servidor : demo)[k] });

  /* ---------- Piezas de pantalla compartidas (liquidaciones, compras, bandeja) ---------- */
  const { ui, icon, util } = SALUD;
  const esc = util.esc;
  const fechaHora = (iso) => (iso ? `${String(iso).slice(0, 10).split('-').reverse().join('/')} ${String(iso).slice(11, 16)}` : '—');
  const badge = (estado) => { const e = F.ESTADOS[estado] || F.ESTADOS.sin_enviar; return `<span class="badge cred-badge tono-${e.tono}">${esc(e.etiqueta)}</span>`; };
  /** Recuadro de firma para la ficha de una liquidación o una compra. */
  function recuadro(tipo, refId, { puedeEnviar = false, accionEnviar = 'enviar-firma', accionRetirar = 'retirar-firma' } = {}) {
    const d = datos.db;
    const e = F.estadoFirma(d, tipo, refId);
    const f = e.firma;
    const hashCorto = f ? `${f.hash.slice(0, 16)}…${f.hash.slice(-8)}` : '';
    const ver = f && SALUD.modelo.puede(datos.rol, 'direccionMedica') ? ` <a class="link" href="#direccion-${esc(f.id)}">Ver en la Dirección médica</a>` : '';
    let cuerpo;
    if (e.estado === 'sin_enviar') cuerpo = `<p>${tipo === 'liquidacion' ? 'Para aprobarla y pasarla a pagos' : 'Para poder pagarla'} necesita la <strong>firma del Director médico</strong>. Se le envía el documento completo con su hash SHA-256.</p>${puedeEnviar ? `<button class="btn btn-sm btn-primary" data-action="${accionEnviar}" data-id="${esc(refId)}">${icon('send', 'i-sm')} Enviar a firma del Director médico</button>` : ''}`;
    else if (e.estado === 'pendiente') cuerpo = `<p>En la bandeja del Director médico desde el ${fechaHora(f.enviadoEn)} (envió ${esc(f.enviadoPor.nombre)}).${f.mensaje ? ` Mensaje: «${esc(f.mensaje)}»` : ''}</p><p class="small mono muted">Hash ${esc(hashCorto)}</p>${puedeEnviar ? `<button class="btn btn-xs btn-ghost" data-action="${accionRetirar}" data-firma="${esc(f.id)}">Retirar de la firma</button>` : ''}${ver}`;
    else if (e.estado === 'observada') cuerpo = `<p><strong>Observada por ${esc(f.observacion.nombre || f.observacion.por)}</strong> el ${fechaHora(f.observacion.en)}: «${esc(f.observacion.texto)}»</p>${puedeEnviar ? `<button class="btn btn-sm btn-primary" data-action="${accionEnviar}" data-id="${esc(refId)}">${icon('send', 'i-sm')} Corregida: volver a enviar</button>` : ''}${ver}`;
    else if (e.estado === 'firmada') cuerpo = `<p>${icon('check-circle', 'i-sm')} Firmada por <strong>${esc(f.firma.firmante.nombre)}</strong>${f.firma.firmante.matricula ? ` (${esc(f.firma.firmante.matricula)})` : ''} el ${fechaHora(f.firma.firmadoEn)} · ${esc(f.firma.algoritmo)}</p><p class="small mono muted">Hash ${esc(hashCorto)} · huella ${esc(f.firma.huella || '')}</p>${ver}`;
    else cuerpo = `<p><strong>La firma quedó invalidada:</strong> el documento cambió después de firmarse (${esc(e.motivo || 'importes o datos')}). No se puede pagar hasta volver a firmarlo.</p>${puedeEnviar ? `<button class="btn btn-sm btn-primary" data-action="${accionEnviar}" data-id="${esc(refId)}">${icon('send', 'i-sm')} Volver a enviar a firma</button>` : ''}${ver}`;
    return `<section class="firma-recuadro estado-${e.estado}"><header>${icon('lock', 'i-sm')} <strong>Firma de la Dirección médica</strong> ${badge(e.estado)}</header>${cuerpo}</section>`;
  }
  /** Ventana para enviar a firma (con resumen y mensaje para el médico). */
  function dialogoEnviar(tipo, refId, { forzar = false } = {}) {
    const doc = F.documentoDe(datos.db, tipo, refId, { forzada: forzar });
    if (!doc) return;
    const r = F.resumenDe(datos.db, tipo, doc);
    ui.modal({
      title: 'Enviar a firma del Director médico',
      sub: 'Se le envía el documento completo para revisar. Mientras esté en su bandeja no se puede modificar; si lo observa, vuelve a tu área.',
      submitLabel: 'Enviar a firma',
      body: `<dl class="kv"><dt>${tipo === 'liquidacion' ? 'Prestador' : 'Proveedor'}</dt><dd>${esc(r.contraparte)}</dd><dt>Detalle</dt><dd>${esc(r.detalle)}</dd><dt>Importe</dt><dd><strong class="money">${util.money(r.importe)}</strong></dd><dt>Hash SHA-256</dt><dd class="mono small firma-hash">${esc(F.hashDe(doc))}</dd></dl>
        ${ui.form([{ name: 'mensaje', label: 'Mensaje para el Director médico (opcional)', type: 'textarea', placeholder: tipo === 'liquidacion' ? 'Ej.: revisar los débitos por valor superior al convenio.' : 'Ej.: compra urgente de oncológicos.' }])}`,
      onSubmit(v) {
        SALUD.firmaServicio.enviar(tipo, refId, v.mensaje, forzar).then(() => ui.toast('Enviado a la bandeja del Director médico.')).catch((e) => ui.toast(e.message, 'warn'));
      }
    });
  }
  SALUD.firmaUI = { recuadro, dialogoEnviar, badge, fechaHora };
})(window);
