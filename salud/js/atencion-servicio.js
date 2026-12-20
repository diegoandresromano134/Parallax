/* ==========================================================================
   Sistema de Gestión en Salud · App del afiliado y telemedicina: servicio
   ---------------------------------------------------------------------------
   SALUD.atencionServicio
   · app(afiliadoId).…  lo que hace la App (inicio, cartilla, autorizaciones,
     consentimiento, registros, turnos y teleconsultas). Con el servidor va por
     /api/atencion/app/<afiliado>/… (Atención al afiliado en su nombre, con el
     mismo código que /api/app/v1); en la demostración, el mismo núcleo
     (SALUD.atencion) sobre la base del navegador.
   · tele.…  la guardia virtual de los profesionales (fila, tomar, historia,
     finalizar).
   · Órdenes médicas: con la foto, la autorización queda «leyendo». Con el
     servidor la lee Claude (server/atencion.js); en el simulador de claude.ai,
     Claude con la cuenta de quien mira; en la demostración sin IA, pasa a
     auditoría «sin lectura automática». La regla es la misma: SALUD.ordenes.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { datos } = SALUD;
  const A = SALUD.atencion;
  const J = SALUD.juridico;
  const C = SALUD.credenciales;
  const O = SALUD.ordenes;
  const hoy = () => SALUD.calculos.fechas.hoy();

  /* ---------- Con el servidor ---------- */
  const api = (ruta, opts) => datos.api(`/api/atencion/${ruta}`, opts);
  async function conRecarga(p) { const r = await p; await datos.recargar(); return r; }
  /** El archivo original (Blob) es para la demostración; al servidor va en base64 (orden.contenido). */
  const sinArchivo = (b) => { const x = Object.assign({}, b); delete x.ordenArchivo; return x; };
  const qs = (o) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const appServidor = (id) => {
    const r = (ruta, opts) => api(`app/${encodeURIComponent(id)}/${ruta}`, opts);
    return {
      inicio: () => r('inicio'),
      cartilla: (q, zona) => r(`cartilla?${qs({ q, zona })}`),
      autorizaciones: () => r('autorizaciones'),
      pedirAutorizacion: (b) => conRecarga(r('autorizaciones', { json: sinArchivo(b) })),
      nuevaFoto: (aid, b) => conRecarga(r(`autorizaciones/${encodeURIComponent(aid)}/orden`, { json: sinArchivo(b) })),
      consentir: (b) => conRecarga(r('consentimiento', { json: b })),
      registros: () => r('registros'),
      cargarRegistro: (b) => conRecarga(r('registros', { json: b })),
      turnos: (servicio) => r(`tele/turnos?${qs({ servicio })}`),
      crearConsulta: (b) => conRecarga(r('tele/consultas', { json: b })),
      consulta: (cid) => r(`tele/consultas/${encodeURIComponent(cid)}`),
      cancelarConsulta: (cid) => conRecarga(r(`tele/consultas/${encodeURIComponent(cid)}/cancelar`, { json: {} }))
    };
  };
  const teleServidor = {
    cola: () => api('tele/cola'),
    tomar: (id) => conRecarga(api(`tele/${encodeURIComponent(id)}/tomar`, { json: {} })),
    historia: (id) => api(`tele/${encodeURIComponent(id)}/historia`),
    finalizar: (id, b) => conRecarga(api(`tele/${encodeURIComponent(id)}/finalizar`, { json: b })),
    ausente: (id) => conRecarga(api(`tele/${encodeURIComponent(id)}/ausente`, { json: {} })),
    archivo: (id, docId) => `/api/atencion/tele/${encodeURIComponent(id)}/archivo/${encodeURIComponent(docId)}`
  };

  /* ---------- Demostración ---------- */
  const db = () => datos.completa;
  const L = (c) => { const d = db(); if (!Array.isArray(d[c])) d[c] = []; return d[c]; };
  const nuevoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const o = () => ({ nuevoId, ahora: new Date().toISOString(), hoy: hoy() });
  const titular = (id) => L('afiliados').find((a) => a.id === id);
  const plan = (a) => (L('planes').find((p) => p.id === a.planId) || {}).nombre || '';
  const conPos = (c) => Object.assign({}, c, { posicion: A.posicion(db(), c.id), video: c.estado === 'en_curso' ? { proveedor: 'demo', sala: c.sala } : null });
  const fallar = (e) => Promise.reject(e instanceof Error ? e : new Error(String(e)));
  /** La fila de la demostración se generó al crear los datos: si quedó vieja, se reacomoda a «recién llegados». */
  function reacomodarFila() {
    const espera = L('consultasTele').filter((c) => c.estado === 'en_espera').sort((x, y) => String(x.ingresoFila).localeCompare(String(y.ingresoFila)));
    if (!espera.length || Date.now() - Date.parse(espera[0].ingresoFila) < 2 * 3600000) return;
    espera.forEach((c, i) => { c.ingresoFila = new Date(Date.now() - (24 - i * 5) * 60000).toISOString(); });
    L('consultasTele').filter((c) => c.estado === 'en_curso' && Date.now() - Date.parse(c.inicioAtencion) > 2 * 3600000).forEach((c) => { c.inicioAtencion = new Date(Date.now() - 5 * 60000).toISOString(); });
    L('consultasTele').filter((c) => c.estado === 'programada' && Date.parse(c.turno) < Date.now()).forEach((c, i) => { c.turno = new Date(`${SALUD.calculos.fechas.sumarDias(hoy(), 1)}T${String(10 + i * 2).padStart(2, '0')}:00:00-03:00`).toISOString(); });
    datos.refrescar();
  }
  /** Lectura «de demostración» de un estudio (con el servidor, la hace la IA si hay consentimiento). */
  const lecturaDemo = (titulo) => ({ tipo_estudio: titulo || 'Estudio', fecha: hoy(), resumen: 'Lectura de demostración: con el servidor, la IA resume el estudio en palabras simples y marca los valores fuera de rango para que los consultes con tu médico.', valores: [{ nombre: 'Valor de ejemplo', valor: '—', unidad: '', referencia: '', fuera_de_rango: false }], medicamentos: [], para_consultar: [] });
  /* ---------- Órdenes médicas en la demostración y el simulador ---------- */
  const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  /** Guarda la foto en el navegador (como documento de la autorización) y la deja «leyendo». */
  async function adjuntarOrdenDemo(aut, file) {
    if (!file) throw new Error('Subí la foto de la orden.');
    if (!TIPOS_IMAGEN.concat(['application/pdf']).includes(file.type)) throw new Error('Subí la orden como foto (JPG, PNG, WEBP) o PDF.');
    const doc = await datos.subirArchivo(file, { entidad: 'autorizacion', entidadId: aut.id, categoria: 'Orden médica' });
    aut.adjuntos = (aut.adjuntos || []).concat([doc.id]);
    // Con la Auditoría IA desactivada (lo habitual), la orden queda adjunta para las auditoras de la Mesa de entradas
    if (iaActiva()) aut.lectura = O.lecturaEstado('leyendo');
    return doc;
  }
  /**
   * Lee la orden con Claude si el visor lo permite (simulador con imágenes); si no,
   * la orden pasa a auditoría «sin lectura automática». Nunca inventa una lectura.
   */
  async function leerOrdenDemo(autId, file, { resolver = true } = {}) {
    const c = datos.claude;
    let lectura;
    if (!TIPOS_IMAGEN.includes(file.type)) lectura = O.lecturaEstado('sin_ia', 'En el simulador, Claude lee fotos; los PDF los lee una persona de auditoría.');
    else if (!c || !c.sample || !c.limites || !c.limites.images) lectura = O.lecturaEstado('sin_ia', datos.simulador ? 'Este visor no permite que Claude lea imágenes: la orden la lee una persona.' : 'Demostración sin IA: con el servidor (o en el simulador de claude.ai), Claude lee la orden.');
    else {
      try {
        const raw = await c.sample.json(O.instruccionesLecturaJson({ hoy: hoy() }), { images: [file], modelTier: 'complex' });
        lectura = O.normalizarLectura(raw, { motor: 'claude', modelo: 'Claude (simulador)' });
      } catch (e) {
        lectura = O.lecturaEstado('error', e && e.code === 'not_granted' ? 'No se dio permiso para usar Claude en esta página.' : e && e.code === 'rate_limited' ? 'Claude está ocupado: probá de nuevo en unos minutos.' : (e && e.message) || 'No se pudo leer la orden.');
      }
    }
    const aut = L('autorizaciones').find((x) => x.id === autId);
    if (!aut) return;
    lectura.documentoId = (aut.adjuntos || [])[aut.adjuntos.length - 1] || null;
    const af = titular(aut.afiliadoId);
    // Padrón General: una credencial suspendida por documentación o dada de baja no habilita prestaciones
    const bloqueo = SALUD.credAlta ? SALUD.credAlta.bloqueoPrestaciones(db(), af, aut.miembroId, hoy()) : null;
    const { patch } = O.aplicarLectura(aut, lectura, { afiliado: af, hoy: hoy(), resolver, bloqueo });
    Object.assign(aut, patch);
    datos.refrescar();
  }
  const leerDespues = (autId, file) => { setTimeout(() => { leerOrdenDemo(autId, file).catch(() => {}); }, 900); };
  /** ¿Está activada la Auditoría IA? (Desactivada por defecto: config.autorizaciones.auditoriaIA.) */
  function iaActiva() { return !!(SALUD.mesaAut && SALUD.mesaAut.iaActiva(db())); }
  /** Lo que ve el afiliado de su pedido (sin los datos internos de la Mesa de entradas). */
  const paraAfiliado = (x) => (SALUD.mesaAut ? SALUD.mesaAut.paraAfiliado(x) : x);
  const appDemo = (id) => ({
    async inicio() {
      reacomodarFila();
      const a = titular(id);
      const d = db();
      const e = J.estadoAfiliado(d, a.id, hoy());
      return {
        titular: { nombre: `${a.nombre} ${a.apellido}`, numero: a.numero, plan: plan(a) }, pacientes: A.pacientes(d, a, hoy()), consentimiento: A.consentimiento(a), textosConsentimiento: A.CONSENTIMIENTO_TEXTO,
        credenciales: C.tarjetas(d, a, hoy()).map((t) => ({ nombre: t.nombre, estado: t.estado, vencimiento: t.vencimiento })),
        autorizaciones: A.autorizacionesDe(d, a.id).slice(0, 5).map(paraAfiliado),
        consultas: L('consultasTele').filter((c) => c.afiliadoId === a.id && ['en_espera', 'en_curso', 'programada'].includes(c.estado)).map(conPos),
        legal: e.nivel === 'ninguno' ? null : { nivel: e.nivel, mensaje: 'Tu caso está siendo atendido por el área de Legales. Tus trámites se derivan directamente a ese equipo.' },
        triage: { motivos: A.MOTIVOS, alarmas: { humano: A.ALARMAS.humano.map((x) => ({ id: x.id, texto: x.texto })), mascota: A.ALARMAS.mascota.map((x) => ({ id: x.id, texto: x.texto })) } }
      };
    },
    async cartilla(q, zona) { return A.cartilla(db(), { consulta: q, zona, plan: plan(titular(id)), limite: 20 }); },
    async autorizaciones() { return { autorizaciones: A.autorizacionesDe(db(), id).map(paraAfiliado) }; },
    async pedirAutorizacion(b) {
      const a = titular(id);
      const d = db();
      const file = b.ordenArchivo || null;
      if (!String(b.practica || '').trim() && !file) return fallar('Contanos qué práctica o estudio necesitás, o subí la foto de la orden.');
      const p = A.pacientes(d, a, hoy()).humanos.find((x) => x.id === (b.miembroId || a.id));
      const aut = A.nuevaAutorizacion(d, { afiliadoId: a.id, miembroId: p.id, beneficiario: p.nombre, practica: String(b.practica || '').trim() || O.PRACTICA_SIN_DATO, prestadorId: b.prestadorId || null, origen: 'app', observacionAfiliado: b.observacion, urgente: !!b.urgente }, o());
      if (file) { try { await adjuntarOrdenDemo(aut, file); } catch (e) { return fallar(e); } }
      const e = J.estadoAfiliado(d, a.id, hoy());
      if (e.nivel !== 'ninguno') {
        aut.area = 'Legales';
        const n = J.nuevaNotificacion(d, { origen: 'app', remitente: `${a.nombre} ${a.apellido}`, asunto: `Trámite desde la App: ${aut.practica}`, texto: `El afiliado pidió la autorización ${aut.numero} (${aut.practica}) para ${aut.beneficiario}. Se deriva a Legales por: ${J.motivoPublico(e)}.`, afiliadoId: a.id, cargadoPor: 'App del afiliado' }, o());
        L('notificacionesLegales').push(n);
      }
      L('autorizaciones').push(aut);
      datos.refrescar();
      if (file && aut.lectura) leerDespues(aut.id, file);
      return { autorizacion: paraAfiliado(aut), derivadaLegales: !!aut.area };
    },
    async nuevaFoto(aid, b) {
      const aut = L('autorizaciones').find((x) => x.id === aid && x.afiliadoId === id);
      if (!aut) return fallar('No existe esa autorización.');
      if (!['pendiente', 'en_auditoria', 'observada'].includes(aut.estado)) return fallar('Esa autorización ya está resuelta.');
      if (aut.lectura && aut.lectura.estado === 'leyendo') return fallar('Todavía estamos leyendo la orden anterior.');
      try { await adjuntarOrdenDemo(aut, b.ordenArchivo); } catch (e) { return fallar(e); }
      if (aut.estado !== 'pendiente') aut.historial = (aut.historial || []).concat([{ estado: 'pendiente', en: new Date().toISOString(), por: 'Foto nueva desde la App' }]);
      Object.assign(aut, { estado: 'pendiente', observacion: '', pedidos: [] });
      datos.refrescar();
      if (aut.lectura && aut.lectura.estado === 'leyendo') leerDespues(aut.id, b.ordenArchivo);
      return { autorizacion: paraAfiliado(aut) };
    },
    async consentir(b) { const c = A.consentir(titular(id), b, o()); datos.refrescar(); return { consentimiento: c }; },
    async registros() { return { registros: L('registrosSalud').filter((x) => x.afiliadoId === id).sort((x, y) => String(y.fecha).localeCompare(String(x.fecha))), consentimiento: A.consentimiento(titular(id)) }; },
    async cargarRegistro(b) {
      const a = titular(id);
      const reg = A.nuevoRegistro(db(), a, b, o());
      if (b.archivo && b.archivo.nombre) {
        reg.archivoNombre = b.archivo.nombre;
        if (A.consentimiento(a).ia) Object.assign(reg, { extraido: lecturaDemo(reg.titulo), procesadoConIA: true, extraidoDemo: true });
        else reg.motivoSinIA = 'Sin consentimiento para la lectura con IA.';
      }
      L('registrosSalud').push(reg);
      datos.refrescar();
      return { registro: reg };
    },
    async turnos(servicio) { return { turnos: A.turnos(db(), servicio) }; },
    async crearConsulta(b) {
      try {
        const c = A.nuevaConsulta(db(), titular(id), b, o());
        L('consultasTele').push(c);
        datos.refrescar();
        return { consulta: conPos(c) };
      } catch (e) { return fallar(e); }
    },
    async consulta(cid) { const c = L('consultasTele').find((x) => x.id === cid && x.afiliadoId === id); return c ? { consulta: conPos(c) } : fallar('No existe esa consulta.'); },
    async cancelarConsulta(cid) { try { const c = A.cancelar(L('consultasTele').find((x) => x.id === cid), {}); datos.refrescar(); return { consulta: conPos(c) }; } catch (e) { return fallar(e); } }
  });
  const yo = () => ({ id: (datos.usuario || {}).id, nombre: (datos.usuario || {}).nombre || (datos.usuario || {}).usuario, matricula: 'MN 131.004' });
  const teleDemo = {
    async cola() {
      reacomodarFila();
      const d = db();
      const c = (x) => Object.assign({}, x, { posicion: A.posicion(d, x.id) });
      return { humano: A.cola(d, 'humano').map(c), mascota: A.cola(d, 'mascota').map(c), programadas: L('consultasTele').filter((x) => x.estado === 'programada').sort((x, y) => x.turno.localeCompare(y.turno)), enCurso: L('consultasTele').filter((x) => x.estado === 'en_curso'), resumen: A.resumenTele(d, hoy()) };
    },
    async tomar(id) {
      if (datos.rol !== 'telemedico') return fallar('Solo los profesionales de telemedicina atienden consultas.');
      const mia = L('consultasTele').find((x) => x.estado === 'en_curso' && x.profesional && x.profesional.id === yo().id);
      if (mia) return fallar(`Primero terminá la consulta ${mia.numero}.`);
      try { const c = A.tomar(db(), L('consultasTele').find((x) => x.id === id), yo()); datos.refrescar(); return { consulta: c, video: { proveedor: 'demo', sala: c.sala } }; } catch (e) { return fallar(e); }
    },
    async historia(id) {
      const c = L('consultasTele').find((x) => x.id === id);
      if (!c || !c.profesional || c.profesional.id !== yo().id) return fallar('La historia la ve solo el profesional que atiende la consulta.');
      return A.historia(db(), c);
    },
    async finalizar(id, b) {
      try {
        const c = A.finalizar(L('consultasTele').find((x) => x.id === id), yo().id, b);
        if (c.compartirRegistros) L('registrosSalud').push({ id: nuevoId('rsa'), afiliadoId: c.afiliadoId, pacienteId: c.pacienteId, paciente: c.paciente.nombre, tipo: 'consulta', titulo: `Teleconsulta ${c.numero}`, fecha: hoy(), notas: [c.nota.diagnostico, c.nota.indicaciones].filter(Boolean).join(' · '), documentoId: null, extraido: null, procesadoConIA: false, cargadoEn: new Date().toISOString(), origen: 'telemedicina' });
        datos.refrescar();
        return { consulta: c };
      } catch (e) { return fallar(e); }
    },
    async ausente(id) { try { const c = A.cancelar(L('consultasTele').find((x) => x.id === id), { ausente: true, por: yo().nombre }); datos.refrescar(); return { consulta: c }; } catch (e) { return fallar(e); } },
    archivo: () => null,
    /** Solo en la demostración: un profesional ficticio atiende la consulta (para ver la videollamada en la App). */
    async atenderDemo(id) { const c = A.tomar(db(), L('consultasTele').find((x) => x.id === id), { id: 'demo-prof-aguirre', nombre: 'Dr. Tomás Aguirre', matricula: 'MN 118.902' }); datos.refrescar(); return { consulta: conPos(c) }; },
    async finalizarDemo(id) { const c = A.finalizar(L('consultasTele').find((x) => x.id === id), null, { diagnostico: 'Cuadro viral leve', indicaciones: 'Paracetamol 500 mg cada 8 horas si hay fiebre, mucho líquido y reposo. Si aparece dificultad para respirar o la fiebre dura más de 72 horas, nueva consulta o guardia.', receta: 'Paracetamol 500 mg x 16 comprimidos' }); datos.refrescar(); return { consulta: conPos(c) }; }
  };

  /**
   * Auditoría vuelve a leer la orden con IA. No resuelve sola: actualiza la
   * lectura y el semáforo, y la decisión sigue siendo de la persona.
   */
  async function releerOrden(autId) {
    if (datos.modo === 'servidor') return conRecarga(api(`autorizaciones/${encodeURIComponent(autId)}/leer`, { json: {} }));
    if (!iaActiva()) return fallar('La Auditoría IA está desactivada: los pedidos los resuelven las auditoras desde la Mesa de entradas.');
    const aut = L('autorizaciones').find((x) => x.id === autId);
    const doc = aut && (datos.completa.documentos || []).find((d) => d.id === ((aut.lectura || {}).documentoId || (aut.adjuntos || [])[(aut.adjuntos || []).length - 1]));
    const url = doc && await datos.urlArchivo(doc);
    if (!url) return fallar('No se encontró la foto de la orden.');
    const blob = await (await fetch(url)).blob();
    await leerOrdenDemo(autId, new File([blob], doc.nombre || 'orden', { type: doc.tipo || blob.type }), { resolver: false });
    return { autorizacion: aut };
  }

  SALUD.atencionServicio = {
    releerOrden,
    app: (afiliadoId) => (datos.modo === 'servidor' ? appServidor : appDemo)(afiliadoId),
    get tele() { return datos.modo === 'servidor' ? teleServidor : teleDemo; },
    get demo() { return datos.modo !== 'servidor'; }
  };
})(window);
