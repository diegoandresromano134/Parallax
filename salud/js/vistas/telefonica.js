/* ==========================================================================
   Sistema de Gestión en Salud · Vista: Auditoría telefónica
   ---------------------------------------------------------------------------
   Pantalla exclusiva de las auditoras telefónicas (también la usan Auditoría
   comercial y Dirección; Dirección médica la consulta en solo lectura):
     #telefonica              «Pendientes de auditar»: Fichas en «2. Auditoría
                              telefónica / Contratos» de un plan que la lleva
                              (filtro: Todas / Para llamar / Revisar videollamada)
     #telefonica-historial    «Historial auditado»: las que cerró la auditora
                              (Dirección y Auditoría comercial ven todas)
     #telefonica-<id>         vista dividida. Izquierda: datos del titular y del
                              grupo (solo lectura), la DDJJ con los Sí y No
                              marcados, la grabación o la videollamada, el
                              Enchufe 1 (origen de la auditoría) y el Enchufe 2
                              (franja horaria e intentos de llamado). Derecha:
                              el cuestionario tildable, los comentarios, la
                              transcripción, el Informe de Análisis IA
                              (orientativo) y el cierre con hash
     #telefonica-formula      solo Dirección: «Fórmula de preguntas» (versionada)
     #telefonica-parametros   solo Dirección: «Parámetros de análisis IA
                              (Entrenamiento)»
   SALUD.telefonicaUI: el informe, el resumen y los reproductores, también para
   el legajo de Fichas. El broker nunca ve esta pantalla, el informe ni las notas.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon } = SALUD;
  const { datos, h } = SALUD;
  const V = SALUD.ventas;
  const T = SALUD.telefonica;
  const M = SALUD.modelo;
  const esc = h.esc;
  const svc = () => SALUD.fichasServicio;
  const TABS = ['historial', 'formula', 'parametros'];

  /* ---------- Quién hace qué (lo mismo que controla el servidor) ---------- */
  const esTel = () => M.esTelefonica(datos.rol);
  const esAdmin = () => datos.rol === 'admin';
  // Hacen la auditoría: las auditoras telefónicas, Auditoría comercial y Dirección
  const audita = () => esTel() || !!M.firmaAuditoria(datos.rol) || esAdmin();
  // Ven el informe, los tildes y los comentarios (Dirección médica, en solo lectura). El broker, nunca
  const veInforme = () => M.veInformeTelefonico(datos.rol);
  const yo = () => datos.usuario || {};

  /* ---------- Piezas comunes ---------- */
  const fichas = () => datos.all('fichas');
  const fichaPorId = (id) => fichas().find((x) => x.id === id);
  const nombre = (p) => [p && p.nombre, p && p.apellido].filter(Boolean).join(' ');
  const brokerDe = (f) => (f.broker && f.broker.nombre) || 'el broker';
  const corto = (x) => (x ? `${x.slice(0, 10)}…${x.slice(-6)}` : '');
  const fh = (iso) => h.fechaHora(iso);
  const hoy = () => h.hoy();
  const copia = (x) => JSON.parse(JSON.stringify(x == null ? null : x));
  const cfg = () => T.config(datos.db);
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const horasTxt = (x) => (x >= 48 ? `${Math.round(x / 24)} días` : x >= 1 ? `${Math.round(x)} h` : `${Math.max(1, Math.round(x * 60))} min`);
  /** Cuándo entró la Ficha a la etapa (para «hace cuánto espera»). */
  const entradaEtapa = (f) => { const t = (f.transiciones || []).filter((x) => x.a === 'auditoria_telefonica').slice(-1)[0]; return t ? t.en : f.estadoDesde || f.enviadaEn || ''; };
  const ORIGEN_IC = { auditora_humana: 'phone', videollamada_broker: 'camera', asistente_ia: 'sparkles' };
  const badgeOrigen = (id) => { const o = T.origenPorId(id) || T.ORIGENES[0]; return `<span class="tl-origen-badge is-${esc(o.id)}">${icon(ORIGEN_IC[o.id] || 'phone', 'i-sm')} <span>Origen: ${esc(o.nombre)}</span></span>`; };
  const chipSem = (s, txt) => { const x = T.SEMAFORO[s] || T.SEMAFORO.revisar; return `<span class="fi-chip is-${esc(x.color)}">${esc(txt || x.nombre)}</span>`; };
  const chipTono = (tono, txt) => `<span class="fi-chip is-${esc(tono || 'gris')}">${esc(txt)}</span>`;
  const grabaciones = (f) => (f.documentos || []).filter((d) => d.tipo === 'grabacion_auditoria' && !d.eliminado);
  const videos = (f) => V.docsDe(f, 'consentimiento');
  const nombreResultado = (id) => (T.RESULTADOS_INTENTO.find((x) => x.id === id) || {}).nombre || id || '—';
  const tonoResultado = (id) => (T.RESULTADOS_INTENTO.find((x) => x.id === id) || {}).tono || 'gris';
  const nombreCanal = (id) => (T.CANALES_INTENTO.find((x) => x.id === id) || {}).nombre || id || '—';
  /** «2026-12-21T10:30» en hora de Argentina (para el campo de fecha y hora). */
  const localAR = (iso) => (iso ? new Date(Date.parse(iso) - 3 * 3600e3).toISOString().slice(0, 16) : '');
  /** La auditoría que se muestra: la vigente; si no hay, la última cerrada (Fichas que ya salieron de la etapa). */
  const registroDe = (f) => T.vigente(f) || T.todas(f).slice(-1)[0] || null;
  const enCurso = (r) => !!(r && r.estado === 'en_curso');
  /** Se puede trabajar en ella: está en la etapa, el plan la lleva y no se cerró. */
  const abierta = (f) => !!f && f.estado === 'auditoria_telefonica' && T.corresponde(f) && ['sin_iniciar', 'en_curso'].includes(T.estadoDe(f));
  const editable = (f) => audita() && abierta(f);
  /** A dónde pasa la Ficha si la auditoría cierra conforme (la etapa y el paso). */
  const destino = (f) => {
    const s = V.siguiente(f);
    const e = V.ESTADOS[s];
    if (!e) return '';
    const et = V.etapaDe({ estado: s });
    return et.id === V.etapaDe(f).id ? e.nombre : `${et.nombre} (${e.nombre})`;
  };

  /* ---------- Reproductores: la grabación y la videollamada (se cargan aparte y siguen sonando al redibujar) ---------- */
  const urls = {};
  const estadoMedio = {};
  function cargarMedios(ctx, f) {
    if (!f) return;
    document.querySelectorAll('[data-medio]').forEach((el) => {
      const id = el.dataset.medio;
      if (urls[id]) { if (!el.getAttribute('src')) el.src = urls[id]; return; }
      if (urls[id] === null) return;
      urls[id] = null;
      svc().urlDoc(f.id, id).then((u) => {
        urls[id] = u || false;
        document.querySelectorAll(`[data-medio="${id}"]`).forEach((x) => { if (u) x.src = u; else x.replaceWith(Object.assign(document.createElement('p'), { className: 'small muted', textContent: 'Este documento de ejemplo no tiene archivo.' })); });
      }).catch(() => { urls[id] = false; });
    });
    // Si la pantalla se redibuja mientras suena (por ejemplo, al tildar una respuesta), sigue donde estaba
    document.querySelectorAll('[data-medio]').forEach((el) => {
      const id = el.dataset.medio;
      const guardar = () => { if (el.isConnected) estadoMedio[id] = { t: el.currentTime, sonando: !el.paused && !el.ended, vol: el.volume, vel: el.playbackRate }; };
      ['timeupdate', 'play', 'pause', 'seeked', 'ratechange', 'volumechange'].forEach((ev) => el.addEventListener(ev, guardar));
      const est = estadoMedio[id];
      if (!est) return;
      const aplicar = () => {
        try { el.currentTime = est.t || 0; el.volume = est.vol == null ? 1 : est.vol; el.playbackRate = est.vel || 1; } catch (e) { /* todavía sin datos */ }
        if (est.sonando) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
      };
      if (el.readyState >= 1) aplicar(); else el.addEventListener('loadedmetadata', aplicar, { once: true });
    });
  }
  const srcDe = (id) => (urls[id] ? ` src="${esc(urls[id])}"` : '');
  const reproductor = (d, tipo) => (tipo === 'video'
    ? `<video class="tl-video" controls preload="metadata" playsinline data-medio="${esc(d.id)}"${srcDe(d.id)} aria-label="Videollamada ${esc(d.nombre)}"></video>`
    : `<audio class="tl-audio" controls preload="metadata" data-medio="${esc(d.id)}"${srcDe(d.id)} aria-label="Grabación ${esc(d.nombre)}"></audio>`);
  const datosDoc = (d) => `${esc(d.nombre)}<span class="sub-line">${d.subidoPor ? `Subido por ${esc(d.subidoPor)} · ` : ''}${fh(d.subidoEn)}${d.sha256 ? ` · <span class="mono" title="${esc(d.sha256)}">sha256 ${esc(corto(d.sha256))}</span>` : ''}</span>`;

  /* ---------- Informe de Análisis IA (orientativo): el mismo en esta pantalla y en el legajo ---------- */
  function informe(inf, { desactualizado = false } = {}) {
    if (!inf) return '';
    const ia = inf.fuente === 'ia';
    const sem = T.SEMAFORO[inf.semaforo] || T.SEMAFORO.revisar;
    const orden = { contradiccion: 0, no_declarado: 1, sin_dato: 2, coincide: 3 };
    const comp = (inf.comparativo || []).slice().sort((a, b) => (orden[a.estado] - orden[b.estado]) || String(a.fuente).localeCompare(String(b.fuente)));
    const malos = comp.filter((c) => c.estado === 'contradiccion' || c.estado === 'no_declarado');
    const buenos = comp.filter((c) => c.estado === 'coincide');
    const fila = (c) => {
      const e = T.ESTADOS_COMPARACION[c.estado] || T.ESTADOS_COMPARACION.sin_dato;
      const tildes = c.fuente === 'tildes';
      return `<li class="tl-comp-item is-${esc(e.tono)}">
        <div class="tl-comp-cab"><div><strong>${esc(c.tema)}</strong>${c.persona ? `<span class="sub-line">${esc(c.persona)}</span>` : ''}</div>${chipTono(e.tono, e.nombre)}</div>
        <div class="tl-comp-vs"><div><span class="tl-comp-lbl">${icon('heart', 'i-sm')} DDJJ marcada</span>${esc(c.ddjj || '—')}</div><div><span class="tl-comp-lbl">${icon(tildes ? 'checks' : 'volume', 'i-sm')} ${tildes ? 'Lo que marcó la auditora' : 'Audio / video'}</span>${esc(c.audio || '—')}</div></div>
      </li>`;
    };
    const tabla = comp.length ? `<ul class="tl-comp">${comp.map(fila).join('')}</ul>` : '<p class="small muted">No hubo temas de salud para comparar.</p>';
    const obs = (inf.observaciones || []).length ? `<ul class="tl-obs">${inf.observaciones.map((o) => `<li class="is-${esc(o.gravedad || 'media')}"><span class="tl-obs-param">${esc(o.parametro || (o.fuente === 'tildes' ? 'Lo que marcó la auditora' : 'Parámetro de la empresa'))} · ${esc(T.GRAVEDADES[o.gravedad] || 'Media')}</span>${esc(o.detalle)}</li>`).join('')}</ul>` : '<p class="small muted">Ningún parámetro de la empresa disparó observaciones.</p>';
    const frags = (inf.fragmentos || []).length ? `<ul class="tl-frags">${inf.fragmentos.map((g) => `<li><blockquote>«${esc(g.texto)}»</blockquote>${g.motivo ? `<span class="sub-line">${esc(g.motivo)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="small muted">Sin fragmentos destacados.</p>';
    return `<div class="tl-informe is-${esc(sem.color)}">
      <p class="tl-informe-aviso">${icon('alert', 'i-sm')} <span>${esc(inf.aviso || (ia ? T.AVISO_IA : T.AVISO_REGLAS))}</span></p>
      ${inf.ejemplo ? `<p class="small fi-linea">${icon('info', 'i-sm')} <span>Ejemplo armado para la demostración (no lo generó la IA). Tocá «Generar análisis IA» en una Ficha abierta para ver uno real.</span></p>` : ''}
      ${!ia && inf.motivoSinIA ? `<p class="small muted fi-linea">${icon('info', 'i-sm')} <span>${esc(inf.motivoSinIA)}</span></p>` : ''}
      ${desactualizado ? `<p class="fi-alerta is-amarillo small">${icon('refresh', 'i-sm')}<span>Cambió algo desde que se generó (una respuesta, un comentario, la transcripción o la DDJJ): volvé a generarlo. Al cerrar se genera solo.</span></p>` : ''}
      <div class="tl-semaforo"><span class="tl-semaforo-luz is-${esc(sem.color)}" aria-hidden="true"></span><div><span class="tl-semaforo-label">Semáforo orientativo de consistencia</span><strong>${esc(sem.nombre)}</strong></div></div>
      <p class="tl-resumen">${esc(inf.resumen || '')}</p>
      ${inf.sinTranscripcion ? `<p class="small fi-linea">${icon('info', 'i-sm')} <span>Sin transcripción del audio: el análisis cruzó solo lo que marcó la auditora con la DDJJ.</span></p>` : ''}
      <h4 class="tl-h4">Audio/Video vs. DDJJ marcada</h4>
      <p class="small"><strong class="neg">${plural(malos.length, 'contradicción o dato no declarado', 'contradicciones o datos no declarados')}</strong> · <strong class="pos">${plural(buenos.length, 'coincidencia', 'coincidencias')}</strong></p>
      ${tabla}
      <h4 class="tl-h4">Observaciones según los parámetros de la empresa</h4>${obs}
      <h4 class="tl-h4">Fragmentos clave de referencia</h4>${frags}
      <p class="small muted mt-sm">${ia ? `Generado con IA${inf.modelo ? ` (${esc(inf.modelo)})` : ''}` : 'Generado con las reglas de la empresa (sin IA)'} el ${fh(inf.generadoEn)}${inf.generadoPor && inf.generadoPor.nombre ? ` · lo pidió ${esc(inf.generadoPor.nombre)}` : ''}. Apoya la decisión: no aprueba ni rechaza.</p>
    </div>`;
  }

  /* ---------- Sello del cierre: «Auditoría telefónica realizada por …» ---------- */
  function sello(f, r) {
    const c = r && r.cierre;
    if (!c) return '';
    const v = T.verificarCierre(f, r);
    const broker = c.origenAuditoria === 'videollamada_broker';
    const ev = (f.documentos || []).find((d) => d.id === c.evidenciaId);
    const quien = (c.por && c.por.nombre) || '—';
    const titulo = broker ? `Videollamada aportada por el broker (${(ev && ev.subidoPor) || brokerDe(f)}) · auditada por ${quien}` : `Auditoría telefónica realizada por: ${quien}`;
    const dec = r.decision;
    return `<div class="tl-sello is-${c.resultado === 'conforme' ? 'verde' : 'rojo'}">
      <div class="tl-sello-cab">${icon(c.resultado === 'conforme' ? 'check-circle' : 'alert', 'i-sm')}<strong>${esc(titulo)}</strong>${chipTono(c.resultado === 'conforme' ? 'verde' : 'rojo', T.RESULTADOS_CIERRE[c.resultado] || c.resultado)}</div>
      <dl class="kv tl-sello-kv"><dt>Origen de la auditoría</dt><dd>${esc((T.origenPorId(c.origenAuditoria) || {}).nombre || '—')}</dd><dt>Fecha y hora</dt><dd>${fh(c.en)}</dd><dt>Fórmula de preguntas</dt><dd>Versión ${esc(String((r.formula || {}).version || '—'))}</dd><dt>Hash del cierre</dt><dd><span class="mono" title="${esc(c.hash)}">${esc(corto(c.hash))}</span> ${v.valido ? `<span class="pos small">${icon('check', 'i-sm')} verifica</span>` : `<span class="neg small">${icon('alert', 'i-sm')} ${esc(v.motivo)}</span>`}</dd></dl>
      ${dec ? `<p class="small fi-linea">${icon('user-check', 'i-sm')} <span>Decisión de ${esc((dec.por || {}).nombre || 'Auditoría comercial')} el ${fh(dec.en)}: <strong>${dec.accion === 'continuar' ? 'la Ficha sigue' : 'nueva auditoría'}</strong> · ${esc(dec.motivo || '')}</span></p>` : c.resultado === 'no_conforme' && f.estado === 'auditoria_telefonica' ? `<p class="small fi-linea">${icon('clock', 'i-sm')} <span>Espera la decisión de Auditoría comercial: seguir con la Ficha, pedir una nueva auditoría, observarla o rechazarla.</span></p>` : ''}
    </div>`;
  }

  /* ---------- Respuestas tildadas (solo lectura: auditoría cerrada o legajo) ---------- */
  function respuestasLectura(r) {
    const qs = (r.formula || {}).preguntas || [];
    if (!qs.length) return '<p class="small muted">Sin cuestionario (auditoría anterior a este módulo).</p>';
    return `<ol class="tl-resp-lectura">${qs.map((q) => { const a = (r.respuestas || {})[q.id] || {}; const tono = a.valor === 'no' ? 'rojo' : a.valor === 'si' ? (q.tipo === 'salud' ? 'amarillo' : 'verde') : a.valor === 'verificado' ? 'verde' : 'gris'; return `<li><span class="tl-q-texto">${esc(q.texto)}</span>${chipTono(tono, a.valor ? T.NOMBRE_RESPUESTA[a.valor] : 'Sin responder')}${a.aclaracion ? `<span class="sub-line">${esc(a.aclaracion)}</span>` : ''}</li>`; }).join('')}</ol>`;
  }

  /* ---------- En el legajo de Fichas (Auditoría comercial, Médico Auditor y Dirección) ---------- */
  /** Resumen de una línea para la tarjeta de la etapa 2. */
  function resumenEtapa(f) {
    const s = T.resumen(f);
    const est = { sin_iniciar: 'Sin empezar', en_curso: 'En curso', cerrada: 'Cerrada', no_corresponde: 'No corresponde' }[s.estado] || s.estado;
    const tipo = s.tipo === 'video' ? `Videollamada del broker: ${brokerDe(f)}` : 'Para llamar al afiliado';
    return `<ul class="tl-resumen-etapa">
      <li>${icon(s.tipo === 'video' ? 'camera' : 'phone', 'i-sm')} <span><strong>${esc(tipo)}</strong> · ${badgeOrigen(s.origen)}</span></li>
      <li>${icon('checks', 'i-sm')} <span>${esc(est)}${s.estado === 'en_curso' ? ` · ${s.respondidas} de ${s.total} preguntas` : ''}${s.intentos ? ` · ${plural(s.intentos, 'intento de llamado', 'intentos de llamado')}${s.ultimoIntento ? ` (último: ${esc(nombreResultado(s.ultimoIntento.resultado))})` : ''}` : ''}</span></li>
      ${s.informe ? `<li>${icon('sparkles', 'i-sm')} <span>Informe orientativo: ${chipSem(s.informe.semaforo)} ${s.informe.fuente === 'ia' ? 'con IA' : 'sin IA (reglas de la empresa)'}</span></li>` : ''}
      ${s.pedidoNuevo && s.estado !== 'cerrada' ? `<li>${icon('refresh', 'i-sm')} <span>Nueva auditoría pedida por ${esc((s.pedidoNuevo.por || {}).nombre || 'Auditoría comercial')}${s.pedidoNuevo.motivo ? `: ${esc(s.pedidoNuevo.motivo)}` : ''}</span></li>` : ''}
    </ul>`;
  }
  /**
   * Tarjeta del legajo: el sello, el audio o la videollamada, los tildes, los comentarios, la transcripción y el
   * informe. Comercial y ventas ve solo el sello (sin el informe ni las notas). El broker no la ve nunca.
   */
  function tarjetaLegajo(f) {
    const lista = T.todas(f);
    if (!lista.length && !f.telefonica) return '';
    const r = registroDe(f);
    const link = audita() || veInforme() ? `<a class="btn btn-xs" href="#telefonica-${esc(f.id)}">${icon('phone', 'i-sm')} ${editable(f) ? 'Abrir la auditoría' : 'Ver completa'}</a>` : '';
    // Comercial y ventas: el sello y nada más (le llega resumida)
    if (!veInforme()) {
      const c = r && r.cierre;
      return h.tarjeta({ titulo: 'Auditoría telefónica', ic: 'phone', sub: 'El informe de la IA, los tildes y los comentarios de la auditora los ven Auditoría comercial, el Médico Auditor y Dirección.', cuerpo: c ? `<p class="small"><strong>${esc(c.origenAuditoria === 'videollamada_broker' ? `Videollamada aportada por el broker (${brokerDe(f)})` : `Auditoría telefónica realizada por: ${(c.por || {}).nombre || '—'}`)}</strong> · ${esc(T.RESULTADOS_CIERRE[c.resultado] || '')} · ${fh(c.en)}</p>${c.hash ? `<p class="small mono" title="${esc(c.hash)}">hash ${esc(corto(c.hash))}</p>` : ''}` : `<p class="small">${r ? `En curso · ${badgeOrigen(r.origenAuditoria)}` : 'Todavía sin cerrar.'}</p>` });
    }
    const ev = r && r.cierre ? (f.documentos || []).find((d) => d.id === r.cierre.evidenciaId) : null;
    const medio = r ? (ev || (r.origenAuditoria === 'videollamada_broker' ? T.videoDe(f, r) : T.grabacionDe(f, r))) : null;
    const anteriores = lista.slice(0, -1).filter((x) => x.cierre);
    const cuerpo = r ? `${r.cierre ? sello(f, r) : `<p class="small">${badgeOrigen(r.origenAuditoria)} · en curso: ${T.resumen(f).respondidas} de ${T.resumen(f).total} preguntas respondidas.</p>`}
      ${medio ? `<div class="tl-medio-legajo"><span class="small">${icon(medio.tipo === 'consentimiento' ? 'camera' : 'volume', 'i-sm')} ${medio.tipo === 'consentimiento' ? `Videollamada del broker: ${esc(brokerDe(f))}` : 'Grabación de la llamada'} · queda en el legajo, no se puede borrar</span>${reproductor(medio, medio.tipo === 'consentimiento' ? 'video' : 'audio')}<span class="sub-line">${datosDoc(medio)}</span></div>` : ''}
      <details class="tl-det" open><summary>Respuestas tildadas por la auditora</summary>${respuestasLectura(r)}</details>
      <details class="tl-det"${r.comentarios ? ' open' : ''}><summary>Comentarios y observaciones de la auditora</summary><p class="tl-comentario">${r.comentarios ? esc(r.comentarios).replace(/\n/g, '<br>') : '<span class="muted">Sin comentarios.</span>'}</p></details>
      ${r.transcripcion ? `<details class="tl-det"><summary>Transcripción de referencia</summary><pre class="tl-transcripcion-lectura">${esc(r.transcripcion)}</pre></details>` : ''}
      ${r.informeIA ? `<details class="tl-det" open><summary>Informe de Análisis IA (orientativo)</summary>${informe(r.informeIA)}</details>` : '<p class="small muted">Todavía sin informe orientativo (se genera al cerrar).</p>'}
      ${anteriores.length ? `<details class="tl-det"><summary>${plural(anteriores.length, 'auditoría anterior', 'auditorías anteriores')}</summary>${anteriores.map((x) => sello(f, x)).join('')}</details>` : ''}`
      : `<p class="small">Validación anterior a este módulo: ${esc(f.telefonica.origen === 'broker' ? `videollamada aportada por el broker (${(f.telefonica.aportadaPor || {}).nombre || brokerDe(f)})` : `auditoría telefónica realizada por: ${(f.telefonica.auditora || {}).nombre || '—'}`)} · ${esc(f.telefonica.resultado || '')} · ${fh(f.telefonica.en || f.telefonica.fecha)}</p>`;
    return h.tarjeta({ titulo: 'Auditoría telefónica', ic: 'phone', sub: 'Lo ven Auditoría comercial, el Médico Auditor y Dirección. El broker nunca ve el informe ni las notas de la auditora.', acciones: link, cuerpo });
  }

  SALUD.telefonicaUI = { informe, sello, resumenEtapa, tarjetaLegajo, cargarMedios, respuestasLectura };

  /* ====================================================================
     Bandeja: «Pendientes de auditar» e «Historial auditado»
     ==================================================================== */
  function franjaAhora() {
    const fr = cfg().franja;
    const ahora = new Date().toISOString();
    const dentro = T.enFranja(ahora, fr);
    const sig = dentro ? null : T.siguienteEnFranja(ahora, fr);
    return `<p class="tl-franja ${dentro ? 'is-dentro' : 'is-fuera'}">${icon('clock', 'i-sm')} <span>Franja para llamar: <strong>${esc(T.textoFranja(fr))}</strong> (hora de Argentina) · ${dentro ? 'ahora estás dentro de la franja' : `ahora está fuera de la franja${sig ? `: vuelve el ${fh(sig)}` : ''}`}</span></p>`;
  }
  function pendientesDe(st) {
    const todas = fichas().filter((f) => T.pendiente(f)).sort((a, b) => String(entradaEtapa(a)).localeCompare(String(entradaEtapa(b))));
    const q = st.q || '';
    const buscadas = todas.filter((f) => h.coincide(q, f.numero, nombre(f.titular), (f.titular || {}).dni, (f.titular || {}).cuit, brokerDe(f)));
    return { todas: buscadas, llamar: buscadas.filter((f) => T.tipoPendiente(f) === 'llamar'), video: buscadas.filter((f) => T.tipoPendiente(f) === 'video') };
  }
  function filaPendiente(f) {
    const s = T.resumen(f);
    const t = f.titular || {};
    const desde = entradaEtapa(f);
    const hs = desde ? (Date.now() - Date.parse(desde)) / 3600e3 : 0;
    const tipo = s.tipo === 'video' ? `<span class="tl-tipo is-video">${icon('camera', 'i-sm')} Videollamada del broker: ${esc(brokerDe(f))}</span>` : `<span class="tl-tipo is-llamar">${icon('phone', 'i-sm')} Para llamar</span>`;
    const estado = s.estado === 'en_curso' ? `${chipTono('azul', 'En curso')}<span class="sub-line">${s.respondidas} de ${s.total} preguntas</span>` : chipTono('gris', 'Sin empezar');
    return `<li class="tl-pend"><a class="tl-pend-link" href="#telefonica-${esc(f.id)}">
      <div class="tl-pend-quien"><strong>${esc(nombre(t) || '—')}</strong><span class="sub-line">${esc(f.numero)} · DNI ${esc(t.dni || '—')} · ${esc(V.planCorto(f))}</span><span class="sub-line">Broker: ${esc(brokerDe(f))}</span>${t.celular ? `<span class="sub-line">Tel. <span class="mono">${esc(t.celular)}</span></span>` : ''}</div>
      <div class="tl-pend-tipo">${tipo}${s.pedidoNuevo ? `<span class="sub-line">${icon('refresh', 'i-sm')} Nueva auditoría pedida</span>` : ''}</div>
      <div class="tl-pend-estado">${estado}</div>
      <div class="tl-pend-intentos">${s.intentos ? `${plural(s.intentos, 'intento', 'intentos')}<span class="sub-line">Último: ${esc(nombreResultado((s.ultimoIntento || {}).resultado))}</span>${s.proximo ? `<span class="sub-line">Próximo: ${fh(s.proximo)}</span>` : ''}` : '<span class="muted small">Sin intentos</span>'}</div>
      <div class="tl-pend-espera"><span class="small ${hs > 48 ? 'neg' : 'muted'}">Espera hace ${horasTxt(hs)}</span><span class="btn btn-sm btn-primary tl-pend-abrir">${icon(s.tipo === 'video' ? 'play' : 'phone', 'i-sm')} ${s.estado === 'en_curso' ? 'Seguir' : 'Auditar'}</span></div>
    </a></li>`;
  }
  function pendientes(st) {
    const g = pendientesDe(st);
    const filtro = ['llamar', 'video'].includes(st.filtro) ? st.filtro : 'todas';
    const lista = g[filtro];
    const op = (id, txt, ic, n) => `<button type="button" class="tl-filtro${filtro === id ? ' is-activo' : ''}" data-action="filtro" data-f="${id}" aria-pressed="${filtro === id}">${icon(ic, 'i-sm')} ${esc(txt)} <span class="n">${n}</span></button>`;
    return `${franjaAhora()}
      <div class="tl-barra">
        <div class="tl-filtros" role="group" aria-label="Filtrar las pendientes">${op('todas', 'Todas', 'list', g.todas.length)}${op('llamar', 'Para llamar', 'phone', g.llamar.length)}${op('video', 'Revisar videollamada', 'camera', g.video.length)}</div>
        <input class="input sm tl-buscar" type="search" id="tl-q" placeholder="Buscar por nombre, DNI, CUIL, Ficha o broker…" value="${esc(st.q || '')}" data-input="q" aria-label="Buscar">
      </div>
      ${lista.length ? `<ul class="tl-pendientes">${lista.map(filaPendiente).join('')}</ul>` : ui.empty(st.q ? 'Ninguna pendiente coincide con la búsqueda.' : filtro === 'video' ? 'No hay videollamadas del broker para revisar.' : filtro === 'llamar' ? 'No hay afiliados para llamar.' : 'No hay Fichas pendientes de auditar. Las nuevas llegan cuando Administración aprueba la revisión administrativa.', 'checks')}`;
  }
  function historialDe() {
    const uid = esTel() ? yo().id : null;
    const out = [];
    fichas().forEach((f) => T.cerradasPor(f, uid).forEach((r) => out.push({ f, r })));
    return out.sort((a, b) => String(b.r.cierre.en).localeCompare(String(a.r.cierre.en)));
  }
  function historial(st) {
    const q = st.qh || '';
    const l = historialDe().filter(({ f }) => h.coincide(q, f.numero, nombre(f.titular), (f.titular || {}).dni, brokerDe(f)));
    return `<div class="tl-barra"><p class="small muted">${esTel() ? 'Las auditorías que cerraste vos, con su sello. No se modifican.' : 'Todas las auditorías cerradas, con quién las hizo y su sello.'}</p><input class="input sm tl-buscar" type="search" id="tl-qh" placeholder="Buscar…" value="${esc(q)}" data-input="qh" aria-label="Buscar en el historial"></div>
      ${ui.table({ cols: [
        { label: 'Ficha', primary: true, cell: ({ f }) => `<a class="link" href="#telefonica-${esc(f.id)}"><strong>${esc(nombre(f.titular) || '—')}</strong></a><span class="sub-line">${esc(f.numero)} · ${esc(V.planCorto(f))}</span>` },
        { label: 'Origen', cell: ({ f, r }) => `${badgeOrigen(r.cierre.origenAuditoria)}${r.cierre.origenAuditoria === 'videollamada_broker' ? `<span class="sub-line">Broker: ${esc(brokerDe(f))}</span>` : ''}` },
        { label: 'Resultado', cell: ({ f, r }) => `${chipTono(r.cierre.resultado === 'conforme' ? 'verde' : 'rojo', T.RESULTADOS_CIERRE[r.cierre.resultado] || r.cierre.resultado || '—')}${r.cierre.resultado === 'no_conforme' && !r.decision && f.estado === 'auditoria_telefonica' ? '<span class="sub-line">Espera la decisión de Auditoría comercial</span>' : r.decision ? `<span class="sub-line">${r.decision.accion === 'continuar' ? 'Auditoría comercial decidió seguir' : 'Se pidió una nueva auditoría'}</span>` : ''}` },
        { label: 'Informe IA', cell: ({ r }) => (r.informeIA ? `${chipSem(r.informeIA.semaforo)}<span class="sub-line">${r.informeIA.fuente === 'ia' ? 'con IA' : 'sin IA'}</span>` : '<span class="muted small">—</span>') },
        { label: 'Cerrada', cell: ({ r }) => `${esc((r.cierre.por || {}).nombre || '—')}<span class="sub-line">${fh(r.cierre.en)}</span>${r.cierre.hash ? `<span class="sub-line mono" title="${esc(r.cierre.hash)}">${esc(corto(r.cierre.hash))}</span>` : ''}` },
        { label: 'Etapa actual', cell: ({ f }) => { const e = V.etapaDe(f); return `<span class="fi-chip is-${esc(e.color)}">${esc(e.corto || e.nombre)}</span>`; } }
      ], rows: l, empty: esTel() ? 'Todavía no cerraste auditorías.' : 'Todavía no hay auditorías cerradas.', emptyIcon: 'history' })}`;
  }

  /* ====================================================================
     La Ficha: vista dividida
     ==================================================================== */
  /** Lo que se va escribiendo y tildando (se guarda solo); se pisa con lo guardado solo si no hay cambios sin guardar. */
  function local(st, f, r) {
    const en = r ? `${r.iniciadaEn || ''}|${r.actualizadoEn || ''}` : '';
    const l = st.local;
    if (l && l.id === f.id && (Object.keys(l.sucio).length || l.visto === en)) return l;
    st.local = {
      id: f.id, visto: en, sucio: {},
      respuestas: copia((r && r.respuestas) || {}) || {},
      comentarios: (r && r.comentarios) || '',
      transcripcion: (r && r.transcripcion) || '',
      transcripcionFuente: (r && r.transcripcionFuente) || '',
      duracionMin: r && r.duracionMin != null ? String(r.duracionMin) : ''
    };
    return st.local;
  }
  /** La auditoría con lo que todavía no llegó al servidor (para contar y avisar en vivo). */
  function conLocal(f, r, l) {
    if (!r) return f;
    const x = Object.assign({}, r, { respuestas: Object.assign({}, r.respuestas, l.respuestas), comentarios: l.comentarios, transcripcion: l.transcripcion });
    return Object.assign({}, f, { auditoriaTelefonica: x });
  }
  /** Las preguntas de esta auditoría: la copia que se guardó al empezar, o la fórmula vigente si no empezó. */
  const preguntasDe = (f, r) => (r && r.formula ? r.formula.preguntas : T.preguntasPara(f, cfg()));
  const versionDe = (r) => (r && r.formula ? r.formula.version : cfg().version);

  function datosTitular(f) {
    const t = f.titular || {};
    const lab = f.laboral || {};
    const os = V.obraSocialDe(f);
    const edad = V.edadDe(t, hoy());
    const fila = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`;
    return h.tarjeta({ titulo: 'Datos del titular', ic: 'user', sub: 'Solo lectura. Que los diga la persona: no se los leas.', cuerpo: `<dl class="kv tl-kv">
      ${fila('Nombre y apellido', `<strong>${esc(nombre(t) || '—')}</strong>`)}
      ${fila('DNI', esc(t.dni ? Number(V.dniNorm(t.dni) || 0).toLocaleString('es-AR') : '—'))}
      ${fila('CUIL', esc(t.cuit ? V.formatoCuit(t.cuit) : '—'))}
      ${fila('Fecha de nacimiento', esc(t.nacimiento ? h.fecha(t.nacimiento) : '—'))}
      ${fila('Edad', esc(edad != null ? `${edad} años` : '—'))}
      ${fila('Domicilio completo', esc(V.domicilioTexto(t) || '—'))}
      ${fila('Teléfono', t.celular ? `<span class="mono">${esc(t.celular)}</span>` : '—')}
      ${t.email ? fila('Email', esc(t.email)) : ''}
      ${fila('Empleador', `${esc(lab.razonSocialEmpleador || '—')}${lab.cuitEmpleador ? `<span class="sub-line">CUIT ${esc(V.formatoCuit(lab.cuitEmpleador))}</span>` : ''}`)}
      ${fila('Aporte per cápita', lab.aportePerCapita ? esc(h.$$(lab.aportePerCapita)) : '—')}
      ${fila('Obra social actual', esc(os.texto || '—'))}
      ${fila('Plan', esc(V.planCorto(f)))}
    </dl>` });
  }
  function grupoFamiliar(f) {
    const fam = f.familiares || [];
    return h.tarjeta({ titulo: 'Grupo familiar', ic: 'users', sub: fam.length ? `${plural(fam.length, 'familiar', 'familiares')} más el titular` : 'Sin familiares: se afilia solo el titular', cuerpo: fam.length ? ui.table({ cols: [
      { label: 'Vínculo', cell: (x) => esc(x.vinculo || '—') },
      { label: 'Nombre y apellido', primary: true, cell: (x) => `<strong>${esc(nombre(x) || '—')}</strong>` },
      { label: 'DNI', cell: (x) => esc(x.dni || '—') },
      { label: 'Nacimiento', cell: (x) => esc(x.nacimiento ? h.fecha(x.nacimiento) : '—') },
      { label: 'Edad', cls: 'num', cell: (x) => { const e = V.edadDe(x, hoy()); return e != null ? `${e}` : '—'; } }
    ], rows: fam }) : '<p class="small muted">No hay familiares a cargo en la Ficha.</p>' });
  }
  /** DDJJ de salud: cada pregunta por integrante, con los «Sí» resaltados. */
  function ddjj(f) {
    const vig = V.ddjjVigente(f);
    const personas = V.personasDe(f);
    const resp = (p) => (((vig.personas || {})[p.clave]) || {}).respuestas || {};
    const totalSi = personas.reduce((n, p) => n + V.PREGUNTAS_DDJJ.filter((q) => (resp(p)[q.id] || {}).si).length, 0);
    const firmada = !!(f.ddjj && f.ddjj.afiliado && f.ddjj.afiliado.personas);
    const head = `<tr><th>Pregunta</th>${personas.map((p) => `<th>${esc(p.titular ? 'Titular' : p.vinculo || 'Familiar')}<span class="sub-line">${esc(p.nombre || '')}</span></th>`).join('')}</tr>`;
    const filas = V.PREGUNTAS_DDJJ.map((q) => `<tr class="${personas.some((p) => (resp(p)[q.id] || {}).si) ? 'is-si' : ''}"><td data-label="Pregunta">${esc(q.corto)}</td>${personas.map((p) => { const a = resp(p)[q.id] || {}; return `<td data-label="${esc(p.titular ? 'Titular' : `${p.vinculo || 'Familiar'} ${p.nombre || ''}`)}">${a.si ? `<span class="tl-ddjj-si">Sí</span>${a.detalle ? `<span class="sub-line">${esc(a.detalle)}</span>` : ''}` : '<span class="tl-ddjj-no">No</span>'}</td>`; }).join('')}</tr>`).join('');
    return h.tarjeta({ titulo: 'DDJJ de salud', ic: 'heart', sub: `${firmada ? `Firmada por el afiliado el ${fh(f.ddjj.afiliado.firmadaEn)}` : 'La que completó con el broker (todavía sin firmar)'} · ${totalSi ? `<strong class="tl-ddjj-si-txt">${plural(totalSi, 'respuesta «Sí»', 'respuestas «Sí»')}</strong>` : 'todo «No»'}`, cuerpo: `<details class="tl-ddjj"${totalSi ? ' open' : ''}><summary>${icon('eye', 'i-sm')} ${totalSi ? 'Ver la DDJJ (los «Sí» resaltados)' : 'Ver la DDJJ completa'}</summary><div class="table-wrap"><table class="tbl stack-sm tl-ddjj-tabla"><thead>${head}</thead><tbody>${filas}</tbody></table></div>${vig.observaciones ? `<p class="small mt-sm"><strong>Otras declaraciones / Observaciones:</strong> ${esc(vig.observaciones)}</p>` : ''}</details>` });
  }
  /** Bloque de grabación: el reproductor de la videollamada del broker, o el audio de la llamada (inmutable). */
  function bloqueGrabacion(st, f, r) {
    const puede = editable(f);
    const origen = r ? r.origenAuditoria : (videos(f).length ? 'videollamada_broker' : 'auditora_humana');
    if (origen === 'videollamada_broker') {
      const vs = videos(f);
      const v = (r && T.videoDe(f, r)) || vs.slice(-1)[0];
      return h.tarjeta({ titulo: `Videollamada del broker: ${brokerDe(f)}`, ic: 'camera', sub: 'La aportó el broker como respaldo: revisala con el cuestionario de la derecha.', cuerpo: v ? `${reproductor(v, 'video')}<p class="small mt-sm">${datosDoc(v)}</p>
        ${vs.length > 1 && puede ? `<label class="field mt-sm"><span class="label">Videollamada que se audita</span><select class="input" id="tl-video" data-change="tel-video">${vs.map((d) => `<option value="${esc(d.id)}"${d.id === v.id ? ' selected' : ''}>${esc(d.nombre)}${d.subidoEn ? ` · ${esc(fh(d.subidoEn))}` : ''}</option>`).join('')}</select></label>` : ''}` : '<p class="small neg">No se encontró la videollamada del broker.</p>' });
    }
    const gs = grabaciones(f);
    const actual = r ? T.grabacionDe(f, r) : null;
    const otras = gs.filter((d) => !actual || d.id !== actual.id);
    const subiendo = st.subiendo && st.subiendo.id === f.id ? st.subiendo : null;
    const botones = puede ? `<div class="fi-acciones mt-sm">${svc().demo ? `<button class="btn btn-sm${actual ? '' : ' btn-primary'}" data-action="tel-simular-audio"${subiendo ? ' disabled' : ''}>${icon('mic', 'i-sm')} ${actual ? 'Simular otra grabación' : 'Simular el audio de la llamada'}</button>` : ''}<label class="btn btn-sm${actual || svc().demo ? '' : ' btn-primary'}">${icon('upload', 'i-sm')} ${actual ? 'Cargar otra grabación' : 'Cargar el audio de la llamada'}<input type="file" hidden accept="audio/*" data-change="tel-subir-audio"></label></div>` : '';
    return h.tarjeta({ titulo: 'Grabación de la llamada', ic: 'volume', sub: 'Una vez guardada queda en el legajo: no se puede borrar ni reemplazar.', cuerpo: `${actual ? `${reproductor(actual, 'audio')}<p class="small mt-sm">${datosDoc(actual)}</p><p class="small fi-linea">${icon('lock', 'i-sm')} <span>Guardada en el legajo: sin opción de borrado.</span></p>` : `<p class="small ${puede ? '' : 'muted'}">${puede ? 'Todavía no se cargó el audio de esta llamada. Hace falta para cerrar la auditoría.' : 'Sin grabación.'}</p>`}
      ${subiendo ? `<p class="small">${icon('upload', 'i-sm')} Subiendo… ${Math.round((subiendo.p || 0) * 100)} %</p>` : ''}
      ${otras.length ? `<details class="tl-det"><summary>${plural(otras.length, 'otra grabación', 'otras grabaciones')} en el legajo</summary><ul class="tl-otras">${otras.map((d) => `<li>${reproductor(d, 'audio')}<span class="sub-line">${datosDoc(d)}</span></li>`).join('')}</ul></details>` : ''}
      ${botones}` });
  }
  /** Enchufe 1: quién hizo la entrevista. El asistente con voz IA queda como estructura, deshabilitado. */
  function enchufeOrigen(f, r) {
    const actual = r ? r.origenAuditoria : (videos(f).length ? 'videollamada_broker' : 'auditora_humana');
    const puede = editable(f);
    const hayVideo = videos(f).length > 0;
    const op = (o) => {
      const sel = o.id === actual;
      const off = !puede || !o.activo || (o.id === 'videollamada_broker' && !hayVideo);
      const nota = !o.activo ? o.leyenda : o.id === 'videollamada_broker' && !hayVideo ? 'El broker no aportó una videollamada' : o.detalle;
      return `<button type="button" class="tl-origen-op${sel ? ' is-activo' : ''}${!o.activo ? ' is-proximo' : ''}" role="radio" aria-checked="${sel}" data-action="tel-origen" data-o="${esc(o.id)}"${off ? ' disabled aria-disabled="true"' : ''}>${icon(ORIGEN_IC[o.id] || 'phone', 'i-sm')}<span><strong>${esc(o.nombre)}</strong><small>${esc(nota || '')}</small></span></button>`;
    };
    return h.tarjeta({ titulo: 'Origen de la auditoría', ic: 'sliders', sub: 'Queda en la Ficha y en el sello del cierre.', acciones: badgeOrigen(actual), cuerpo: `<div class="tl-origenes" role="radiogroup" aria-label="Origen de la auditoría">${T.ORIGENES.map(op).join('')}</div>` });
  }
  /** Enchufe 2: franja horaria e intentos de llamado (listo para los reintentos automáticos del futuro discador). */
  function enchufeIntentos(st, f, r) {
    const fr = cfg().franja;
    const ints = (r && r.intentos) || [];
    const puede = editable(f);
    const ahora = new Date().toISOString();
    const dentro = T.enFranja(ahora, fr);
    const rep = st.reprog && st.reprog.id === f.id ? st.reprog : null;
    const sugerida = localAR(T.siguienteEnFranja(new Date(Date.now() + 2 * 3600e3).toISOString(), fr));
    const filas = ints.slice().reverse().map((i) => `<li class="tl-int">
        <div class="tl-int-cab"><span class="tl-int-n">${i.numero}.º</span><span>${fh(i.en)}</span><span class="muted">· Canal: ${esc(nombreCanal(i.canal))}</span></div>
        <div class="tl-int-chips">${chipTono(tonoResultado(i.resultado), nombreResultado(i.resultado))}${i.preaviso === 'enviado' ? chipTono('verde', 'Preaviso WhatsApp enviado') : chipTono('gris', 'Preaviso WhatsApp: no enviado')}${i.fueraDeFranja ? chipTono('amarillo', 'Fuera de la franja') : ''}</div>
        ${i.reprogramadoPara ? `<span class="sub-line">Nuevo llamado: <strong>${fh(i.reprogramadoPara)}</strong></span>` : ''}
        <span class="sub-line">${i.nota ? `${esc(i.nota)} · ` : ''}${esc((i.por && i.por.nombre) || '')}</span>
      </li>`).join('');
    const form = puede ? `<div class="tl-intento-nuevo">
        <div class="tl-intento-campos">
          <label class="field"><span class="label">Canal</span><select class="input" id="tl-canal">${T.CANALES_INTENTO.map((c) => `<option value="${esc(c.id)}"${c.activo ? '' : ' disabled'}>${esc(c.nombre)}${c.activo ? '' : ` — ${esc(c.leyenda)}`}</option>`).join('')}</select></label>
          <label class="field"><span class="label">Preaviso por WhatsApp</span><select class="input" id="tl-preaviso">${T.PREAVISOS.map((p) => `<option value="${esc(p.id)}"${(st.preaviso || 'no_enviado') === p.id ? ' selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></label>
          <label class="field tl-intento-nota"><span class="label">Nota (opcional)</span><input class="input" id="tl-nota-intento" maxlength="200" placeholder="Ej.: pidió que lo llamen después de las 18" value="${esc(st.notaIntento || '')}" data-input="nota-intento"></label>
        </div>
        <p class="small muted">Registrá cada intento en un clic (fecha y hora las pone el sistema):</p>
        <div class="tl-intento-botones">${T.RESULTADOS_INTENTO.filter((x) => x.id !== 'reprogramado').map((x) => `<button type="button" class="btn btn-sm tl-res is-${esc(x.tono)}" data-action="tel-intento" data-r="${esc(x.id)}"${st.registrando ? ' disabled' : ''}>${esc(x.nombre)}</button>`).join('')}<button type="button" class="btn btn-sm tl-res is-azul" data-action="tel-reprog-abrir" aria-expanded="${!!rep}"${st.registrando ? ' disabled' : ''}>${icon('calendar', 'i-sm')} Reprogramar…</button></div>
        ${rep ? `<div class="tl-reprog"><label class="field"><span class="label">Nuevo llamado (hora de Argentina, dentro de la franja)</span><input class="input" type="datetime-local" id="tl-reprog-en" value="${esc(rep.en || sugerida)}" min="${esc(localAR(ahora))}" data-change="reprog-en"></label><button type="button" class="btn btn-sm btn-primary" data-action="tel-intento" data-r="reprogramado"${st.registrando ? ' disabled' : ''}>${icon('check', 'i-sm')} Guardar reprogramación</button><button type="button" class="btn btn-sm btn-ghost" data-action="tel-reprog-cerrar">Cancelar</button></div>` : ''}
      </div>` : '';
    const prox = r && r.reintentos ? r.reintentos : null;
    return h.tarjeta({ titulo: 'Intentos de llamado y franja horaria', ic: 'clock', sub: `Franja habilitada: ${esc(T.textoFranja(fr))} (hora de Argentina).`, acciones: `<span class="tl-franja-mini ${dentro ? 'is-dentro' : 'is-fuera'}">${dentro ? 'Dentro de la franja' : 'Fuera de la franja'}</span>`, cuerpo: `${ints.length ? `<ol class="tl-intentos" aria-label="Intentos de llamado, del último al primero">${filas}</ol>` : '<p class="small muted">Todavía no hay intentos registrados.</p>'}
      ${prox && prox.proximo ? `<p class="small fi-linea mt-sm">${icon('calendar', 'i-sm')} <span>Próximo intento sugerido: <strong>${fh(prox.proximo)}</strong></span></p>` : ''}
      <p class="small muted fi-linea">${icon('sparkles', 'i-sm')} <span>Reintentos automáticos: apagados${prox ? ` (hasta ${prox.maxIntentos || 6} intentos)` : ''}. Se encienden al conectar el discador con voz IA; hoy los registra la auditora.</span></p>
      ${form}` });
  }
  /** Cuestionario: Sí / No / Verificado y una aclaración por pregunta. Las de salud muestran lo que dice la DDJJ. */
  function cuestionario(st, f, r, l) {
    const qs = preguntasDe(f, r);
    const puede = editable(f);
    const vig = V.ddjjVigente(f);
    const personas = V.personasDe(f);
    const declarado = (temas) => personas.map((p) => { const resp = (((vig.personas || {})[p.clave]) || {}).respuestas || {}; const q = temas.filter((id) => resp[id] && resp[id].si); return q.length ? `${p.titular ? 'Titular' : p.vinculo || 'Familiar'} ${p.nombre || ''}: ${q.map((id) => resp[id].detalle || (V.PREGUNTAS_DDJJ.find((x) => x.id === id) || {}).corto).join(', ')}` : ''; }).filter(Boolean);
    const respondidas = qs.filter((q) => (l.respuestas[q.id] || {}).valor).length;
    const item = (q, i) => {
      const a = l.respuestas[q.id] || {};
      const dec = q.tipo === 'salud' ? declarado(q.ddjj || []) : [];
      let aviso = '';
      if (q.tipo === 'salud' && a.valor === 'si' && !dec.length) aviso = 'Dijo que sí y la DDJJ no lo declara: anotá quién y qué.';
      if (q.tipo === 'salud' && a.valor === 'no' && dec.length) aviso = `Dijo que no, pero la DDJJ declara: ${dec.join(' · ')}.`;
      if (q.tipo === 'control' && a.valor === 'no') aviso = 'Una pregunta de control en «No» no deja cerrar la auditoría como conforme.';
      const op = (o) => `<label class="tl-op is-${esc(o.id)}${a.valor === o.id ? ' is-sel' : ''}"><input type="radio" id="tq-${esc(q.id)}-${esc(o.id)}" name="tq-${esc(q.id)}" value="${esc(o.id)}" data-change="tel-resp" data-q="${esc(q.id)}"${a.valor === o.id ? ' checked' : ''}${puede ? '' : ' disabled'}><span>${esc(o.nombre)}</span></label>`;
      return `<li class="tl-pregunta${a.valor ? ' is-respondida' : ''}${aviso ? ' is-aviso' : ''}">
        <div class="tl-q-cab"><span class="tl-q-num">${i + 1}</span><div><p class="tl-q-texto">${esc(q.texto)}</p>${q.ayuda ? `<p class="tl-q-ayuda">${esc(q.ayuda)}</p>` : ''}${q.tipo === 'salud' ? `<p class="tl-q-ddjj">${icon('heart', 'i-sm')} En la DDJJ: ${dec.length ? `<strong>Sí</strong> — ${esc(dec.join(' · '))}` : '<span>No declara</span>'}</p>` : ''}</div></div>
        <div class="tl-q-resp"><div class="tl-ops" role="radiogroup" aria-label="Respuesta a la pregunta ${i + 1}">${T.RESPUESTAS.map(op).join('')}</div>
        <input class="input sm tl-aclara" id="tqa-${esc(q.id)}" maxlength="300" placeholder="Aclaración rápida" value="${esc(a.aclaracion || '')}" data-input="tel-aclara" data-change="tel-aclara" data-q="${esc(q.id)}"${puede ? '' : ' disabled'} aria-label="Aclaración de la pregunta ${i + 1}"></div>
        ${aviso ? `<p class="tl-q-aviso">${icon('alert', 'i-sm')} ${esc(aviso)}</p>` : ''}
      </li>`;
    };
    const grupo = (tipo) => { const g = qs.map((q, i) => ({ q, i })).filter((x) => x.q.tipo === tipo); return g.length ? `<h4 class="tl-h4">${esc(T.TIPOS_PREGUNTA[tipo])}</h4><ol class="tl-preguntas">${g.map((x) => item(x.q, x.i)).join('')}</ol>` : ''; };
    const pct = qs.length ? Math.round((respondidas / qs.length) * 100) : 0;
    return h.tarjeta({ titulo: 'Cuestionario de la auditoría', ic: 'checks', sub: `Fórmula de preguntas versión ${esc(String(versionDe(r)))} · ${respondidas} de ${qs.length} respondidas${r ? '' : ' · se guarda sola desde el primer tilde'}`, cuerpo: `<div class="tl-progreso" role="progressbar" aria-valuemin="0" aria-valuemax="${qs.length}" aria-valuenow="${respondidas}" aria-label="Preguntas respondidas"><span style="width:${pct}%"></span></div>${grupo('control')}${grupo('salud')}` });
  }
  function comentarios(f, l) {
    const puede = editable(f);
    return h.tarjeta({ titulo: 'Comentarios y observaciones de la auditora', ic: 'edit', sub: 'Dudas, tonos sospechosos, aclaraciones o cualquier detalle fuera del cuestionario. El broker no los ve.', cuerpo: `<textarea class="textarea tl-comentarios" id="tl-comentarios" rows="7" maxlength="4000" placeholder="Ej.: dudó al responder por la medicación; dijo que el asesor le completó la DDJJ…" data-input="tel-coment" data-change="tel-coment"${puede ? '' : ' disabled'}>${esc(l.comentarios)}</textarea>` });
  }
  function transcripcion(st, f, r, l) {
    const puede = editable(f);
    const fuente = { simulada: 'Simulada para la demostración', pegada: 'Pegada por la auditora', sistema: 'Del sistema de grabación' }[l.transcripcionFuente] || '';
    return h.tarjeta({ titulo: 'Transcripción de la llamada', ic: 'file', sub: 'El análisis cruza el audio a través de su transcripción (hasta conectar la voz IA). Pegá la del sistema de grabación.', cuerpo: `<details class="tl-det"${l.transcripcion ? '' : ' open'}><summary>${l.transcripcion ? `Ver o editar la transcripción${fuente ? ` · ${esc(fuente)}` : ''}` : 'Cargar la transcripción'}</summary>
      <textarea class="textarea tl-transcripcion" id="tl-transcripcion" rows="9" maxlength="30000" placeholder="Auditora: …&#10;Afiliado: …" data-input="tel-transcripcion" data-change="tel-transcripcion"${puede ? '' : ' disabled'}>${esc(l.transcripcion)}</textarea></details>
      ${puede && svc().demo ? `<div class="fi-acciones mt-sm"><button class="btn btn-sm" data-action="tel-simular-transcripcion">${icon('sparkles', 'i-sm')} Simular la transcripción</button><button class="btn btn-sm" data-action="tel-simular-transcripcion" data-mencion="1">${icon('alert', 'i-sm')} Simular con una mención no declarada</button></div>` : ''}
      <label class="field mt-sm tl-duracion"><span class="label">Duración de la llamada (minutos)</span><input class="input sm" type="number" min="1" max="240" id="tl-dur" value="${esc(l.duracionMin)}" data-input="tel-dur" data-change="tel-dur"${puede ? '' : ' disabled'}></label>` });
  }
  function tarjetaInforme(st, f, r) {
    const puede = editable(f);
    const inf = r && r.informeIA;
    const desact = !!(inf && enCurso(r) && T.desactualizado(datos.db, f));
    const boton = puede ? `<button class="btn btn-sm${inf ? '' : ' btn-primary'}" data-action="tel-analisis"${st.analizando ? ' disabled' : ''}>${icon('sparkles', 'i-sm')} ${st.analizando ? 'Analizando…' : inf ? 'Volver a generar' : 'Generar análisis IA'}</button>` : '';
    return h.tarjeta({ titulo: 'Análisis con IA (Informe orientativo)', ic: 'sparkles', sub: 'Cruza el audio (su transcripción), la DDJJ marcada y lo que tildó y comentó la auditora, con los parámetros que carga la empresa.', acciones: boton, cuerpo: inf ? informe(inf, { desactualizado: desact }) : `<p class="small muted">${puede ? 'Todavía no se generó. Tocá «Generar análisis IA» o, si no, se genera solo al cerrar.' : 'Sin informe.'}</p>` });
  }
  function tarjetaCierre(st, f, r, l) {
    if (!editable(f)) return '';
    const fx = conLocal(f, r, l);
    const pc = r ? T.problemasCierre(fx, 'conforme') : ['Todavía no empezó la auditoría.'];
    const pn = r ? T.problemasCierre(fx, 'no_conforme') : pc;
    const sig = destino(f);
    return h.tarjeta({ titulo: 'Cerrar la auditoría', ic: 'lock', sub: `Queda «Auditoría telefónica realizada por: ${esc(yo().nombre || '—')}», el origen, la fecha, la hora y el hash. Después no se modifica.`, cuerpo: `<p class="small">El legajo avanza con el audio, las respuestas tildadas, los comentarios y el Informe IA hacia las Administrativas Comerciales y el Médico Auditor. ${sig ? `Conforme: la Ficha pasa a <strong>${esc(sig)}</strong>.` : ''} No conforme: queda en la etapa y decide Auditoría comercial.</p>
      ${pc.length ? `<ul class="tl-faltan">${pc.map((x) => `<li>${icon('alert', 'i-sm')} ${esc(x)}</li>`).join('')}</ul>` : `<p class="small pos fi-linea">${icon('check-circle', 'i-sm')} <span>Lista para cerrar como conforme.</span></p>`}
      <div class="fi-acciones"><button class="btn btn-primary" data-action="tel-cerrar" data-r="conforme"${pc.length || st.cerrando ? ' disabled' : ''}>${icon('check', 'i-sm')} Cerrar como conforme</button><button class="btn" data-action="tel-cerrar" data-r="no_conforme"${pn.length || st.cerrando ? ' disabled' : ''} title="${esc(pn[0] || '')}">${icon('alert', 'i-sm')} Cerrar como no conforme</button></div>` });
  }

  function vistaFicha(st, f) {
    const r = registroDe(f);
    const l = local(st, f, r);
    const t = f.titular || {};
    const e = V.etapaDe(f);
    const abiertaYa = abierta(f);
    const volver = `<a class="btn btn-sm btn-ghost mb" href="${esTel() || audita() ? '#telefonica' : `#fichas-${esc(f.id)}`}">${icon('chevron-left', 'i-sm')} ${esTel() || audita() ? 'Bandeja' : 'Volver a la Ficha'}</a>`;
    const estadoTxt = !r ? 'Sin empezar' : enCurso(r) ? 'En curso' : 'Cerrada';
    const banner = !r && abiertaYa && audita()
      ? `<div class="note mb">${icon('info', 'i-sm')}<div>Todavía no empezó. Se inicia sola con el primer tilde, intento de llamado, cambio de origen o grabación, con la <strong>fórmula de preguntas versión ${esc(String(cfg().version))}</strong>.</div></div>`
      : (r && r.pedidoNuevo && enCurso(r)) || (!r && (f.auditoriaTelefonica || {}).pedidoNuevo) ? `<div class="fi-alerta is-amarillo mb">${icon('refresh', 'i-sm')}<div><strong>Nueva auditoría pedida</strong> por ${esc((((r || f.auditoriaTelefonica).pedidoNuevo || {}).por || {}).nombre || 'Auditoría comercial')}: ${esc(((r || f.auditoriaTelefonica).pedidoNuevo || {}).motivo || '')}</div></div>` : '';
    const soloLectura = !abiertaYa || !audita() ? `<div class="note mb">${icon('lock', 'i-sm')}<div>${r && r.cierre ? 'Auditoría cerrada: se ve tal como quedó sellada.' : f.estado !== 'auditoria_telefonica' ? `La Ficha está en «${esc(e.nombre)}».` : 'Solo lectura.'}</div></div>` : '';
    const anteriores = T.todas(f).slice(0, -1).filter((x) => x.cierre && x !== r);
    return `${volver}
      ${h.pagina({ titulo: `${nombre(t) || '—'} · ${f.numero}`, sub: `${esc(V.planCorto(f))} · broker ${esc(brokerDe(f))} · <span class="fi-chip is-${esc(e.color)}">${esc(e.nombre)}</span>`, acciones: `${badgeOrigen(r ? r.origenAuditoria : (videos(f).length ? 'videollamada_broker' : 'auditora_humana'))}<span class="tl-estado-aud">${esc(estadoTxt)}</span><span class="tl-guardado small muted" id="tl-guardado" aria-live="polite">${esc(st.guardadoTxt && st.guardadoId === f.id ? st.guardadoTxt : '')}</span>` })}
      ${banner}${soloLectura}
      ${r && r.cierre ? sello(f, r) : ''}
      ${anteriores.length ? `<details class="tl-det mb"><summary>${plural(anteriores.length, 'auditoría anterior', 'auditorías anteriores')} de esta Ficha</summary>${anteriores.map((x) => sello(f, x)).join('')}</details>` : ''}
      <div class="tl-split">
        <div class="tl-izq">${datosTitular(f)}${grupoFamiliar(f)}${ddjj(f)}${bloqueGrabacion(st, f, r)}${enchufeOrigen(f, r)}${enchufeIntentos(st, f, r)}</div>
        <div class="tl-der">${cuestionario(st, f, r, l)}${comentarios(f, l)}${transcripcion(st, f, r, l)}${tarjetaInforme(st, f, r)}${tarjetaCierre(st, f, r, l)}</div>
      </div>`;
  }

  /* ---------- Guardado en vivo (sin redibujar lo que se escribe) ---------- */
  function marcarGuardado(st, f, txt) {
    st.guardadoTxt = txt;
    st.guardadoId = f.id;
    const el = document.getElementById('tl-guardado');
    if (el) el.textContent = txt;
  }
  function programar(ctx, f, ms = 900) {
    const st = ctx.state;
    clearTimeout(st.tGuardar);
    st.tGuardar = setTimeout(() => { guardarYa(ctx, f.id); }, ms);
    marcarGuardado(st, f, 'Cambios sin guardar…');
  }
  /** Manda lo que cambió. Devuelve false si no se pudo (lo cambiado queda pendiente). */
  async function guardarYa(ctx, id, { redibujar = false } = {}) {
    const st = ctx.state;
    clearTimeout(st.tGuardar);
    const l = st.local;
    const f = fichaPorId(id);
    if (!f || !l || l.id !== id) return true;
    const sucio = l.sucio;
    if (!Object.keys(sucio).length) return true;
    l.sucio = {};
    const b = {};
    if (sucio.respuestas) { b.respuestas = {}; Object.keys(sucio.respuestas).forEach((q) => { b.respuestas[q] = Object.assign({ valor: '', aclaracion: '' }, l.respuestas[q]); }); }
    if (sucio.comentarios) b.comentarios = l.comentarios;
    if (sucio.transcripcion) { b.transcripcion = l.transcripcion; b.transcripcionFuente = l.transcripcionFuente || 'pegada'; }
    if (sucio.duracionMin) b.duracionMin = l.duracionMin === '' ? null : Number(l.duracionMin);
    const nueva = !T.vigente(f);
    marcarGuardado(st, f, 'Guardando…');
    try {
      await svc().telGuardar(id, b);
      const g = fichaPorId(id);
      const r = g && T.vigente(g);
      if (r && !Object.keys(l.sucio).length) l.visto = `${r.iniciadaEn || ''}|${r.actualizadoEn || ''}`;
      marcarGuardado(st, f, `Guardado ${h.hora(new Date().toISOString())}`);
      if (nueva || redibujar) ctx.render();
      return true;
    } catch (err) {
      // Lo que no se guardó vuelve a quedar pendiente
      Object.keys(sucio).forEach((k) => { if (k === 'respuestas') l.sucio.respuestas = Object.assign({}, sucio.respuestas, l.sucio.respuestas || {}); else l.sucio[k] = true; });
      marcarGuardado(st, f, 'No se pudo guardar');
      ui.toast(err.message, 'warn');
      return false;
    }
  }
  const quePregunta = (el) => el.dataset.q;
  function anotar(ctx, campo, valor, q) {
    const st = ctx.state;
    const f = fichaPorId(ctx.sub);
    if (!f || !editable(f)) return null;
    const l = local(st, f, registroDe(f));
    if (campo === 'respuesta' || campo === 'aclaracion') {
      l.respuestas[q] = Object.assign({ valor: '', aclaracion: '' }, l.respuestas[q], campo === 'respuesta' ? { valor } : { aclaracion: valor });
      l.sucio.respuestas = Object.assign({}, l.sucio.respuestas, { [q]: true });
    } else {
      l[campo] = valor;
      l.sucio[campo] = true;
      if (campo === 'transcripcion' && !l.transcripcionFuente) l.transcripcionFuente = 'pegada';
    }
    return f;
  }
  /** Antes de un intento, el análisis, el cierre o un cambio de origen: primero se guarda lo escrito. */
  async function conTodoGuardado(ctx) {
    const st = ctx.state;
    if (!st.local || st.local.id !== ctx.sub) return true;
    // Lo que está en el campo con el foco (todavía sin «change»)
    const a = document.activeElement;
    if (a && a.dataset && a.dataset.change && /^(INPUT|TEXTAREA)$/.test(a.tagName)) a.dispatchEvent(new Event('change', { bubbles: true }));
    return guardarYa(ctx, ctx.sub);
  }

  /* ====================================================================
     Editor (solo Dirección): fórmula de preguntas y parámetros del análisis
     ==================================================================== */
  const GRAV_TONO = { info: 'gris', media: 'amarillo', alta: 'rojo' };
  function edicion(st) {
    const c = st.cfg;
    if (!c) return null;
    if (!st.ed) st.ed = { preguntas: copia(c.preguntas), parametros: copia(c.parametros), franja: copia(c.franja), sucioF: false, sucioP: false, sucioFr: false };
    return st.ed;
  }
  function editorFormula(st) {
    const c = st.cfg;
    const ed = edicion(st);
    if (!ed) return '<p class="muted">Cargando…</p>';
    const temas = (q) => (q.ddjj || []).map((id) => (V.PREGUNTAS_DDJJ.find((x) => x.id === id) || {}).corto).filter(Boolean).join(', ');
    const fila = (q, i) => `<li class="tl-ed-item${q.activa === false ? ' is-inactiva' : ''}">
      <span class="tl-q-num">${i + 1}</span>
      <div class="tl-ed-texto"><strong>${esc(q.texto)}</strong><span class="sub-line">${chipTono(q.tipo === 'salud' ? 'amarillo' : 'azul', q.tipo === 'salud' ? 'Salud' : 'Control')} ${q.tipo === 'salud' ? `Se cruza con la DDJJ: ${esc(temas(q))} · ` : ''}${esc(T.APLICA[q.aplica] || 'Siempre')}${q.activa === false ? ' · <strong>inactiva</strong>' : ''}</span>${q.ayuda ? `<span class="sub-line muted">${esc(q.ayuda)}</span>` : ''}</div>
      <span class="tl-ed-acc"><label class="switch" title="${q.activa === false ? 'Activar' : 'Desactivar'}"><input type="checkbox" data-change="ed-q-activa" data-i="${i}"${q.activa === false ? '' : ' checked'} aria-label="Pregunta ${i + 1} activa"><span class="track"></span></label>
      <button class="btn btn-xs btn-ghost" data-action="ed-q-mover" data-i="${i}" data-d="-1"${i ? '' : ' disabled'} aria-label="Subir" title="Subir">${icon('chevron-up', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="ed-q-mover" data-i="${i}" data-d="1"${i < ed.preguntas.length - 1 ? '' : ' disabled'} aria-label="Bajar" title="Bajar">${icon('chevron-down', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="ed-q-editar" data-i="${i}" aria-label="Editar la pregunta ${i + 1}" title="Editar">${icon('edit', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="ed-q-quitar" data-i="${i}" aria-label="Eliminar la pregunta ${i + 1}" title="Eliminar">${icon('trash', 'i-sm')}</button></span>
    </li>`;
    const versiones = (c.versiones || []).slice().reverse();
    const fr = ed.franja;
    return `<div class="note mb">${icon('info', 'i-sm')}<div><strong>Versión vigente: ${c.version}</strong>${c.actualizadoPor ? ` · la cambió ${esc(c.actualizadoPor.nombre || '')} el ${fh(c.actualizadoEn)}` : ' · la precargada del sistema'}. Cada cambio guardado crea una versión nueva: vale para las auditorías que empiecen desde ahora. Las que ya empezaron o se cerraron conservan su versión. Las auditoras solo ven y completan el cuestionario: nunca editan las reglas.</div></div>
      ${h.tarjeta({ titulo: 'Fórmula de preguntas', ic: 'checks', sub: `${plural(ed.preguntas.length, 'pregunta', 'preguntas')} · ${ed.preguntas.filter((q) => q.activa !== false).length} activas`, acciones: `<button class="btn btn-xs" data-action="ed-q-agregar">${icon('plus', 'i-sm')} Agregar pregunta</button>`, cuerpo: `<ol class="tl-ed-lista">${ed.preguntas.map(fila).join('')}</ol>
        <div class="fi-acciones mt"><button class="btn btn-primary" data-action="ed-guardar-formula"${ed.sucioF && !st.guardandoCfg ? '' : ' disabled'}>${icon('check', 'i-sm')} Guardar como versión ${c.version + 1}</button><button class="btn btn-ghost" data-action="ed-descartar" data-que="formula"${ed.sucioF ? '' : ' disabled'}>Descartar los cambios</button>${ed.sucioF ? '<span class="small neg">Hay cambios sin guardar.</span>' : ''}</div>` })}
      <div class="mt">${h.tarjeta({ titulo: 'Franja horaria para llamar', ic: 'clock', sub: 'Hora de Argentina. Fuera de la franja el intento queda marcado y no se puede reprogramar ahí.', cuerpo: `<div class="tl-franja-ed"><label class="field"><span class="label">Desde</span><input class="input" type="time" id="ed-fr-desde" value="${esc(fr.desde)}" data-change="ed-fr" data-k="desde"></label><label class="field"><span class="label">Hasta</span><input class="input" type="time" id="ed-fr-hasta" value="${esc(fr.hasta)}" data-change="ed-fr" data-k="hasta"></label></div>
        <div class="checks tl-dias">${T.DIAS.map((d, i) => `<label class="check"><input type="checkbox" data-change="ed-fr-dia" data-d="${i}"${fr.dias.includes(i) ? ' checked' : ''}><span>${esc(d)}</span></label>`).join('')}</div>
        <div class="fi-acciones mt-sm"><button class="btn btn-sm btn-primary" data-action="ed-guardar-franja"${ed.sucioFr && !st.guardandoCfg ? '' : ' disabled'}>${icon('check', 'i-sm')} Guardar la franja</button><span class="small muted">${esc(T.textoFranja(fr))}</span></div>` })}</div>
      <div class="mt">${h.tarjeta({ titulo: 'Historial de versiones', ic: 'history', sub: 'Cada versión queda guardada con quién la hizo y cuándo.', cuerpo: versiones.length ? `<ul class="tl-versiones">${versiones.map((v) => `<li><details><summary><strong>Versión ${v.version}</strong> · ${v.precargada ? 'precargada del sistema' : `${esc((v.por || {}).nombre || '')} · ${fh(v.en)}`} · ${plural((v.preguntas || []).length, 'pregunta', 'preguntas')}</summary><ol>${(v.preguntas || []).map((q) => `<li>${esc(q.texto)}${q.activa === false ? ' <span class="muted small">(inactiva)</span>' : ''}</li>`).join('')}</ol></details></li>`).join('')}</ul>` : '<p class="small muted">Todavía es la versión precargada: no hubo cambios.</p>' })}</div>`;
  }
  function editorParametros(st) {
    const c = st.cfg;
    const ed = edicion(st);
    if (!ed) return '<p class="muted">Cargando…</p>';
    const fila = (p, i) => `<li class="tl-ed-item${p.activo === false ? ' is-inactiva' : ''}">
      <span class="tl-q-num">${i + 1}</span>
      <div class="tl-ed-texto"><strong>${esc(p.nombre)}</strong> ${chipTono(GRAV_TONO[p.gravedad] || 'amarillo', `Gravedad ${(T.GRAVEDADES[p.gravedad] || 'Media').toLowerCase()}`)}${p.activo === false ? ' <strong class="small">inactivo</strong>' : ''}${p.instruccion ? `<span class="sub-line">${esc(p.instruccion)}</span>` : ''}${(p.palabrasClave || []).length ? `<span class="tl-claves">${p.palabrasClave.map((k) => `<span class="tl-clave">${esc(k)}</span>`).join('')}</span>` : ''}</div>
      <span class="tl-ed-acc"><label class="switch" title="${p.activo === false ? 'Activar' : 'Desactivar'}"><input type="checkbox" data-change="ed-p-activo" data-i="${i}"${p.activo === false ? '' : ' checked'} aria-label="Parámetro ${i + 1} activo"><span class="track"></span></label><button class="btn btn-xs btn-ghost" data-action="ed-p-editar" data-i="${i}" aria-label="Editar el parámetro ${i + 1}" title="Editar">${icon('edit', 'i-sm')}</button><button class="btn btn-xs btn-ghost" data-action="ed-p-quitar" data-i="${i}" aria-label="Eliminar el parámetro ${i + 1}" title="Eliminar">${icon('trash', 'i-sm')}</button></span>
    </li>`;
    return `<div class="note mb">${icon('sparkles', 'i-sm')}<div>Con estas reglas la empresa <strong>educa a la IA</strong>: van en cada análisis de una auditoría (las activas). El informe que sale es orientativo: apoya la decisión de una persona y nunca aprueba ni rechaza. Sin IA conectada, las reglas con palabras clave se aplican igual sobre la transcripción.${c.parametrosPor ? ` Última modificación: ${esc(c.parametrosPor.nombre || '')} el ${fh(c.parametrosEn)}.` : ''}</div></div>
      ${h.tarjeta({ titulo: 'Parámetros de análisis IA (Entrenamiento)', ic: 'sparkles', sub: `${plural(ed.parametros.length, 'parámetro', 'parámetros')} · ${ed.parametros.filter((p) => p.activo !== false).length} activos`, acciones: `<button class="btn btn-xs" data-action="ed-p-agregar">${icon('plus', 'i-sm')} Agregar parámetro</button>`, cuerpo: `${ed.parametros.length ? `<ol class="tl-ed-lista">${ed.parametros.map(fila).join('')}</ol>` : '<p class="small muted">No hay parámetros: el análisis cruzaría solo la DDJJ con lo que marcó la auditora.</p>'}
        <div class="fi-acciones mt"><button class="btn btn-primary" data-action="ed-guardar-parametros"${ed.sucioP && !st.guardandoCfg ? '' : ' disabled'}>${icon('check', 'i-sm')} Guardar los parámetros</button><button class="btn btn-ghost" data-action="ed-descartar" data-que="parametros"${ed.sucioP ? '' : ' disabled'}>Descartar los cambios</button>${ed.sucioP ? '<span class="small neg">Hay cambios sin guardar.</span>' : ''}</div>` })}`;
  }
  const camposPregunta = (q) => [
    { name: 'texto', label: 'Pregunta', type: 'textarea', required: true, span: 2, value: q.texto || '', attrs: 'maxlength="300" rows="2"' },
    { name: 'tipo', label: 'Tipo', type: 'select', value: q.tipo || 'control', options: Object.entries(T.TIPOS_PREGUNTA).map(([value, label]) => ({ value, label })) },
    { name: 'aplica', label: 'Se pregunta', type: 'select', value: q.aplica || 'siempre', options: Object.entries(T.APLICA).map(([value, label]) => ({ value, label })) },
    { name: 'ddjj', label: 'Si es de salud: con qué preguntas de la DDJJ se cruza', type: 'html', span: 2, html: `<div class="field"><span class="label">Si es de salud: con qué preguntas de la DDJJ se cruza</span><div class="checks">${V.PREGUNTAS_DDJJ.map((x) => `<label class="check"><input type="checkbox" name="ddjj" value="${esc(x.id)}"${(q.ddjj || []).includes(x.id) ? ' checked' : ''}><span>${esc(x.corto)}</span></label>`).join('')}</div></div>` },
    { name: 'ayuda', label: 'Ayuda para la auditora (opcional)', type: 'textarea', span: 2, value: q.ayuda || '', attrs: 'maxlength="300" rows="2"' },
    { name: 'activa', label: 'Activa', type: 'switch', value: q.activa !== false }
  ];
  const camposParametro = (p) => [
    { name: 'nombre', label: 'Nombre del parámetro', required: true, span: 2, value: p.nombre || '', attrs: 'maxlength="160"' },
    { name: 'instruccion', label: 'Instrucción para la IA', type: 'textarea', span: 2, value: p.instruccion || '', attrs: 'maxlength="1000" rows="3"', hint: 'Qué tiene que buscar o señalar en cada auditoría, en palabras simples.' },
    { name: 'palabrasClave', label: 'Palabras clave (separadas por coma)', type: 'textarea', span: 2, value: (p.palabrasClave || []).join(', '), attrs: 'rows="2"', hint: 'Sin IA, se buscan en la transcripción como palabras enteras, también en plural. Con * al final suman otras terminaciones (oncolog*: oncólogo, oncóloga, oncología); con * adelante, cuentan también dentro de otra palabra (*cirugía: neurocirugía). Con IA, la orientan.' },
    { name: 'gravedad', label: 'Gravedad', type: 'select', value: p.gravedad || 'media', options: Object.entries(T.GRAVEDADES).map(([value, label]) => ({ value, label })) },
    { name: 'activo', label: 'Activo', type: 'switch', value: p.activo !== false }
  ];
  /** Lo que se edita en una ventana: se controla acá lo mismo que en el servidor (los errores llegan antes). */
  function validarPregunta(v) {
    const texto = String(v.texto || '').replace(/\s+/g, ' ').trim();
    if (texto.length < 5) return { error: 'Escribí el texto de la pregunta.' };
    const ddjj = [].concat(v.ddjj || []).filter(Boolean);
    if (v.tipo === 'salud' && !ddjj.length) return { error: 'Una pregunta de salud tiene que cruzarse con al menos una pregunta de la DDJJ.' };
    return { texto, tipo: v.tipo, aplica: v.aplica, ddjj: v.tipo === 'salud' ? ddjj : [], ayuda: String(v.ayuda || '').trim(), activa: !!v.activa };
  }
  async function cargarCfg(ctx, { forzar = false } = {}) {
    const st = ctx.state;
    if (st.cargandoCfg || (st.cfg && !forzar)) return;
    st.cargandoCfg = true;
    try { st.cfg = (await svc().telConfig()).config; st.ed = null; } catch (err) { ui.toast(err.message, 'warn'); }
    st.cargandoCfg = false;
    ctx.render();
  }
  async function guardarCfg(ctx, b, ok) {
    const st = ctx.state;
    st.guardandoCfg = true;
    ctx.render();
    try {
      const r = await svc().guardarTelConfig(b);
      st.cfg = r.config;
      const ed = st.ed;
      st.ed = null;
      // Lo que no se guardó en esta vuelta sigue en edición
      const nuevo = edicion(st);
      if (ed && b.formula === undefined && ed.sucioF) Object.assign(nuevo, { preguntas: ed.preguntas, sucioF: true });
      if (ed && b.parametros === undefined && ed.sucioP) Object.assign(nuevo, { parametros: ed.parametros, sucioP: true });
      if (ed && b.franja === undefined && ed.sucioFr) Object.assign(nuevo, { franja: ed.franja, sucioFr: true });
      ui.toast(r.resultado && r.resultado.sinCambios ? 'No había cambios para guardar.' : ok(r));
    } catch (err) { ui.toast(err.message, 'warn'); }
    st.guardandoCfg = false;
    ctx.render();
  }

  /* ====================================================================
     La vista
     ==================================================================== */
  SALUD.vistas.telefonica = {
    titulo: 'Auditoría telefónica',
    modulo: 'ventas',
    // Antes de redibujar, lo que se está escribiendo se guarda (ver js/app.js)
    confirmaLoEscrito: true,
    // El aviso depende de la pestaña: la fórmula y los parámetros son solo de Dirección
    get sinAcceso() {
      const sub = String(root.location.hash || '').replace(/^#/, '').split('-').slice(1).join('-');
      if (sub === 'formula' || sub === 'parametros') return 'La fórmula de preguntas y los parámetros del análisis los edita solo Dirección y administración. Las auditoras ven y completan el cuestionario.';
      return 'La auditoría telefónica es del equipo de Auditoría: las auditoras telefónicas, Auditoría comercial y Dirección. El Médico Auditor la consulta desde el legajo de cada Ficha.';
    },
    accesible(sub) {
      if (!datos.puede('ventas')) return false;
      if (sub === 'formula' || sub === 'parametros') return esAdmin();
      if (!sub || sub === 'historial') return audita();
      return veInforme();
    },
    render(ctx) {
      const st = ctx.state;
      const sub = ctx.sub || '';
      if (sub && !TABS.includes(sub)) {
        const f = fichaPorId(sub);
        if (!f || !(T.corresponde(f) || T.todas(f).length)) return `${h.pagina({ titulo: 'Ficha no encontrada' })}<p class="muted">No existe, ya no está a tu cargo o su plan no lleva auditoría telefónica.</p><a class="btn btn-sm" href="#telefonica">Volver a la bandeja</a>`;
        return vistaFicha(st, f);
      }
      if (sub === 'formula' || sub === 'parametros') {
        return `${h.pagina({ titulo: 'Fórmula y parámetros de la auditoría telefónica', sub: 'Solo Dirección y administración los edita. Las auditoras ven y completan el cuestionario.' })}
          ${ui.tabs([{ id: 'formula', label: 'Fórmula de preguntas', href: '#telefonica-formula' }, { id: 'parametros', label: 'Parámetros de análisis IA (Entrenamiento)', href: '#telefonica-parametros' }], sub)}
          <div class="mt">${sub === 'formula' ? editorFormula(st) : editorParametros(st)}</div>`;
      }
      const g = pendientesDe({});
      const hist = historialDe().length;
      return `${h.pagina({ titulo: 'Auditoría telefónica', sub: esTel() ? `Hola, ${esc((yo().nombre || '').split(' ')[0])}. Estas son las Fichas que esperan tu llamada o la revisión de la videollamada del broker: Plan Único de Care Salud, Génesis Híbrido y PMO de Celius y MyC.` : 'Fichas en «2. Auditoría telefónica / Contratos» de un plan que la lleva (el Génesis Directo no la lleva).', acciones: esAdmin() ? `<a class="btn btn-sm" href="#telefonica-formula">${icon('sliders', 'i-sm')} Fórmula y parámetros IA</a>` : '' })}
        ${ui.tabs([{ id: '', label: 'Pendientes de auditar', href: '#telefonica', n: g.todas.length || null }, { id: 'historial', label: 'Historial auditado', href: '#telefonica-historial', n: hist || null }], sub)}
        <div class="mt">${sub === 'historial' ? historial(st) : pendientes(st)}</div>`;
    },
    montar(ctx) {
      const sub = ctx.sub || '';
      if (sub === 'formula' || sub === 'parametros') { cargarCfg(ctx); return; }
      if (sub && !TABS.includes(sub)) cargarMedios(ctx, fichaPorId(sub));
    },
    acciones: {
      filtro: (el, e, ctx) => { ctx.state.filtro = el.dataset.f; ctx.render(); },
      // Enchufe 1: el origen de la auditoría
      'tel-origen': async (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f)) return;
        if (!(await conTodoGuardado(ctx))) return;
        try { await svc().telGuardar(f.id, { origenAuditoria: el.dataset.o }); ui.toast(`Origen: ${(T.origenPorId(el.dataset.o) || {}).nombre || ''}.`); } catch (err) { ui.toast(err.message, 'warn'); }
        ctx.render();
      },
      // Enchufe 2: un intento de llamado en un clic
      'tel-intento': async (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f) || st.registrando) return;
        if (!(await conTodoGuardado(ctx))) return;
        const v = (id) => (document.getElementById(id) || {}).value || '';
        const b = { canal: v('tl-canal') || 'humana', resultado: el.dataset.r, preaviso: v('tl-preaviso') || 'no_enviado', nota: v('tl-nota-intento') };
        if (b.resultado === 'reprogramado') b.reprogramadoPara = v('tl-reprog-en');
        st.registrando = true;
        ctx.render();
        try {
          const r = await svc().accion(f.id, 'tel-intento', b);
          const i = r.intento || {};
          Object.assign(st, { notaIntento: '', reprog: null, preaviso: 'no_enviado' });
          ui.toast(`${i.numero || ''}.º intento: ${nombreResultado(i.resultado)}${i.reprogramadoPara ? ` · nuevo llamado el ${fh(i.reprogramadoPara)}` : ''}${i.fueraDeFranja ? ' · quedó marcado fuera de la franja' : ''}.`);
        } catch (err) { ui.toast(err.message, 'warn'); }
        st.registrando = false;
        ctx.render();
      },
      'tel-reprog-abrir': (el, e, ctx) => { const st = ctx.state; st.reprog = st.reprog && st.reprog.id === ctx.sub ? null : { id: ctx.sub, en: '' }; st.preaviso = (document.getElementById('tl-preaviso') || {}).value || st.preaviso; st.notaIntento = (document.getElementById('tl-nota-intento') || {}).value || st.notaIntento; ctx.render(); },
      'tel-reprog-cerrar': (el, e, ctx) => { ctx.state.reprog = null; ctx.render(); },
      // Grabación: el audio de ejemplo (demostración) queda en el legajo como cualquier otra grabación
      'tel-simular-audio': async (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f) || !svc().audioEjemplo) return;
        if (!(await conTodoGuardado(ctx))) return;
        const blob = svc().audioEjemplo(`${f.id}-${grabaciones(f).length}`);
        const archivo = new File([blob], `llamada-${f.numero}-${grabaciones(f).length + 1}.wav`, { type: 'audio/wav' });
        await subirAudio(ctx, f, archivo);
      },
      'tel-simular-transcripcion': (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f)) return;
        const r = registroDe(f);
        const texto = T.transcripcionSimulada(f, r || { formula: { preguntas: preguntasDe(f, r) }, origenAuditoria: videos(f).length ? 'videollamada_broker' : 'auditora_humana' }, { conMencion: !!el.dataset.mencion });
        anotar(ctx, 'transcripcion', texto);
        ctx.state.local.transcripcionFuente = 'simulada';
        programar(ctx, f, 50);
        ui.toast(el.dataset.mencion ? 'Transcripción simulada: en la parte de medicación menciona un remedio que no figura en la DDJJ.' : 'Transcripción simulada con las respuestas de la DDJJ.');
        ctx.render();
      },
      'tel-analisis': async (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f) || st.analizando) return;
        if (!(await conTodoGuardado(ctx))) return;
        if (!T.vigente(f)) { try { await svc().telGuardar(f.id, {}); } catch (err) { ui.toast(err.message, 'warn'); return; } }
        st.analizando = true;
        ctx.render();
        try {
          const r = await svc().accion(f.id, 'tel-analisis', {});
          const inf = r.informe || {};
          ui.toast(`Informe orientativo: ${(T.SEMAFORO[inf.semaforo] || {}).nombre || ''}${inf.fuente === 'ia' ? ' (con IA)' : ' (sin IA: reglas de la empresa)'}.`);
        } catch (err) { ui.toast(err.message, 'warn'); }
        st.analizando = false;
        ctx.render();
      },
      'tel-cerrar': async (el, e, ctx) => {
        const st = ctx.state;
        const f = fichaPorId(ctx.sub);
        const resultado = el.dataset.r;
        if (!f || !editable(f) || st.cerrando) return;
        if (!(await conTodoGuardado(ctx))) return;
        const g = fichaPorId(f.id) || f;
        const pr = T.problemasCierre(g, resultado);
        if (pr.length) { ui.toast(pr[0], 'warn'); ctx.render(); return; }
        const r = T.vigente(g);
        const broker = r.origenAuditoria === 'videollamada_broker';
        const sig = destino(g);
        const okCierre = await ui.confirm({ title: resultado === 'conforme' ? 'Cerrar como conforme' : 'Cerrar como no conforme', message: `Se estampa «${broker ? `Videollamada aportada por el broker (${brokerDe(g)}), auditada por ${yo().nombre || ''}` : `Auditoría telefónica realizada por: ${yo().nombre || ''}`}», el origen, la fecha, la hora y el hash. ${r.informeIA && !T.desactualizado(datos.db, g) ? 'El Informe IA ya generado va adjunto.' : 'Antes se genera el Informe IA (orientativo).'} Después no se puede modificar. ${resultado === 'conforme' ? `La Ficha pasa a «${sig}».` : 'La Ficha queda en la etapa y decide Auditoría comercial.'}`, confirmLabel: 'Cerrar y sellar', danger: resultado !== 'conforme' });
        if (!okCierre) return;
        st.cerrando = true;
        ctx.render();
        try {
          const x = await svc().accion(f.id, 'telefonica', { resultado });
          const c = x.cierre || {};
          ui.toast(`Auditoría cerrada${c.resultado ? ` (${T.RESULTADOS_CIERRE[c.resultado]})` : ''} · hash ${String(c.hash || '').slice(0, 12)}…`);
          st.local = null;
        } catch (err) { ui.toast(err.message, 'warn'); }
        st.cerrando = false;
        ctx.render();
      },
      /* Editor: fórmula de preguntas */
      'ed-q-agregar': (el, e, ctx) => modalPregunta(ctx, -1),
      'ed-q-editar': (el, e, ctx) => modalPregunta(ctx, Number(el.dataset.i)),
      'ed-q-mover': (el, e, ctx) => { const ed = edicion(ctx.state); const i = Number(el.dataset.i); const j = i + Number(el.dataset.d); if (!ed || j < 0 || j >= ed.preguntas.length) return; const x = ed.preguntas.splice(i, 1)[0]; ed.preguntas.splice(j, 0, x); ed.sucioF = true; ctx.render(); },
      'ed-q-quitar': async (el, e, ctx) => {
        const ed = edicion(ctx.state);
        const i = Number(el.dataset.i);
        if (!ed || !ed.preguntas[i]) return;
        if (!(await ui.confirm({ title: 'Eliminar la pregunta', message: `«${ed.preguntas[i].texto}» deja de estar en la fórmula al guardar la versión nueva. Las auditorías ya hechas la conservan.`, confirmLabel: 'Eliminar', danger: true }))) return;
        ed.preguntas.splice(i, 1);
        ed.sucioF = true;
        ctx.render();
      },
      'ed-guardar-formula': async (el, e, ctx) => {
        const ed = edicion(ctx.state);
        if (!ed || !ed.sucioF) return;
        if (!ed.preguntas.some((q) => q.activa !== false)) { ui.toast('Dejá al menos una pregunta activa.', 'warn'); return; }
        await guardarCfg(ctx, { formula: ed.preguntas }, (r) => `Fórmula guardada: versión ${r.resultado && r.resultado.formula ? r.resultado.formula.version : ''}. Vale para las auditorías que empiecen desde ahora.`);
      },
      'ed-guardar-franja': async (el, e, ctx) => {
        const ed = edicion(ctx.state);
        if (!ed || !ed.sucioFr) return;
        await guardarCfg(ctx, { franja: ed.franja }, () => `Franja guardada: ${T.textoFranja(ed.franja)}.`);
      },
      'ed-descartar': (el, e, ctx) => {
        const st = ctx.state;
        const ed = edicion(st);
        if (!ed) return;
        if (el.dataset.que === 'formula') Object.assign(ed, { preguntas: copia(st.cfg.preguntas), sucioF: false });
        else Object.assign(ed, { parametros: copia(st.cfg.parametros), sucioP: false });
        ctx.render();
      },
      /* Editor: parámetros del análisis */
      'ed-p-agregar': (el, e, ctx) => modalParametro(ctx, -1),
      'ed-p-editar': (el, e, ctx) => modalParametro(ctx, Number(el.dataset.i)),
      'ed-p-quitar': async (el, e, ctx) => {
        const ed = edicion(ctx.state);
        const i = Number(el.dataset.i);
        if (!ed || !ed.parametros[i]) return;
        if (!(await ui.confirm({ title: 'Eliminar el parámetro', message: `«${ed.parametros[i].nombre}» deja de aplicarse en los análisis nuevos al guardar. Los informes ya generados no cambian.`, confirmLabel: 'Eliminar', danger: true }))) return;
        ed.parametros.splice(i, 1);
        ed.sucioP = true;
        ctx.render();
      },
      'ed-guardar-parametros': async (el, e, ctx) => {
        const ed = edicion(ctx.state);
        if (!ed || !ed.sucioP) return;
        await guardarCfg(ctx, { parametros: ed.parametros }, () => 'Parámetros guardados: se aplican desde el próximo análisis.');
      }
    },
    cambios: {
      'tel-resp': async (el, e, ctx) => {
        const f = anotar(ctx, 'respuesta', el.value, quePregunta(el));
        if (!f) return;
        // Se redibuja ya (cuenta y avisos) y se guarda enseguida
        ctx.render();
        await guardarYa(ctx, f.id);
      },
      'tel-aclara': (el, e, ctx) => { const f = anotar(ctx, 'aclaracion', el.value, quePregunta(el)); if (f) programar(ctx, f, 300); },
      'tel-coment': (el, e, ctx) => { const f = anotar(ctx, 'comentarios', el.value); if (f) programar(ctx, f, 300); },
      'tel-transcripcion': (el, e, ctx) => { const f = anotar(ctx, 'transcripcion', el.value); if (f) programar(ctx, f, 300); },
      'tel-dur': (el, e, ctx) => { const f = anotar(ctx, 'duracionMin', el.value); if (f) programar(ctx, f, 300); },
      'tel-video': async (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        if (!f || !editable(f)) return;
        try { await svc().telGuardar(f.id, { videoId: el.value }); } catch (err) { ui.toast(err.message, 'warn'); }
        ctx.render();
      },
      'tel-subir-audio': async (el, e, ctx) => {
        const f = fichaPorId(ctx.sub);
        const archivo = el.files && el.files[0];
        el.value = '';
        if (!f || !archivo || !editable(f)) return;
        if (!/^audio\//.test(archivo.type || '') && !/\.(mp3|m4a|wav|ogg|oga|opus|aac|webm|amr|3gp)$/i.test(archivo.name || '')) { ui.toast('Elegí un archivo de audio (la grabación de la llamada).', 'warn'); return; }
        if (!(await conTodoGuardado(ctx))) return;
        await subirAudio(ctx, f, archivo);
      },
      'reprog-en': (el, e, ctx) => { const st = ctx.state; if (st.reprog) st.reprog.en = el.value; },
      /* Editor */
      'ed-q-activa': (el, e, ctx) => { const ed = edicion(ctx.state); const q = ed && ed.preguntas[Number(el.dataset.i)]; if (!q) return; q.activa = el.checked; ed.sucioF = true; ctx.render(); },
      'ed-p-activo': (el, e, ctx) => { const ed = edicion(ctx.state); const p = ed && ed.parametros[Number(el.dataset.i)]; if (!p) return; p.activo = el.checked; ed.sucioP = true; ctx.render(); },
      'ed-fr': (el, e, ctx) => { const ed = edicion(ctx.state); if (!ed) return; ed.franja[el.dataset.k] = el.value; ed.sucioFr = true; ctx.render(); },
      'ed-fr-dia': (el, e, ctx) => { const ed = edicion(ctx.state); if (!ed) return; const d = Number(el.dataset.d); ed.franja.dias = el.checked ? [...new Set(ed.franja.dias.concat([d]))].sort() : ed.franja.dias.filter((x) => x !== d); ed.sucioFr = true; ctx.render(); }
    },
    entradas: {
      q: (el, e, ctx) => { ctx.state.q = el.value; ctx.render(); },
      qh: (el, e, ctx) => { ctx.state.qh = el.value; ctx.render(); },
      // Si el intento ya se registró (la pantalla se redibujó), lo escrito en el campo viejo no vuelve
      'nota-intento': (el, e, ctx) => { if (el.isConnected) ctx.state.notaIntento = el.value; },
      'tel-aclara': (el, e, ctx) => { const f = anotar(ctx, 'aclaracion', el.value, quePregunta(el)); if (f) programar(ctx, f); },
      'tel-coment': (el, e, ctx) => { const f = anotar(ctx, 'comentarios', el.value); if (f) programar(ctx, f); },
      'tel-transcripcion': (el, e, ctx) => { const f = anotar(ctx, 'transcripcion', el.value); if (f) programar(ctx, f, 1500); },
      'tel-dur': (el, e, ctx) => { const f = anotar(ctx, 'duracionMin', el.value); if (f) programar(ctx, f); }
    }
  };

  async function subirAudio(ctx, f, archivo) {
    const st = ctx.state;
    st.subiendo = { id: f.id, p: 0 };
    ctx.render();
    try {
      await svc().subir(f.id, 'grabacion_auditoria', archivo, (p) => { st.subiendo = { id: f.id, p }; });
      ui.toast('Grabación guardada en el legajo: no se puede borrar ni reemplazar.');
    } catch (err) { ui.toast(err.message, 'warn'); }
    st.subiendo = null;
    ctx.render();
  }
  function modalPregunta(ctx, i) {
    const ed = edicion(ctx.state);
    if (!ed) return;
    const q = i >= 0 ? ed.preguntas[i] : { tipo: 'control', aplica: 'siempre', activa: true };
    ui.modal({
      title: i >= 0 ? `Editar la pregunta ${i + 1}` : 'Agregar una pregunta', size: 'wide',
      sub: 'Las preguntas de salud se cruzan con la DDJJ en el análisis. El cambio vale desde la versión nueva.',
      body: ui.form(camposPregunta(q)),
      submitLabel: i >= 0 ? 'Aplicar' : 'Agregar',
      onSubmit: (v, form) => {
        const ddjj = Array.from(form.querySelectorAll('input[name="ddjj"]:checked')).map((x) => x.value);
        const x = validarPregunta(Object.assign({}, v, { ddjj }));
        if (x.error) { ui.toast(x.error, 'warn'); return false; }
        if (i >= 0) ed.preguntas[i] = Object.assign({}, ed.preguntas[i], x);
        else ed.preguntas.push(Object.assign({ id: '' }, x));
        ed.sucioF = true;
        ctx.render();
        return undefined;
      }
    });
  }
  function modalParametro(ctx, i) {
    const ed = edicion(ctx.state);
    if (!ed) return;
    const p = i >= 0 ? ed.parametros[i] : { gravedad: 'media', activo: true };
    ui.modal({
      title: i >= 0 ? `Editar el parámetro ${i + 1}` : 'Agregar un parámetro', size: 'wide',
      sub: 'Una regla con la que la empresa educa al análisis. Se aplica desde el próximo análisis.',
      body: ui.form(camposParametro(p)),
      submitLabel: i >= 0 ? 'Aplicar' : 'Agregar',
      onSubmit: (v) => {
        const nombreP = String(v.nombre || '').replace(/\s+/g, ' ').trim();
        if (nombreP.length < 3) { ui.toast('Escribí el nombre del parámetro.', 'warn'); return false; }
        const claves = String(v.palabrasClave || '').split(/[,\n]/).map((k) => k.trim()).filter((k) => T.textoClave(k).length >= 2);
        const x = { nombre: nombreP, instruccion: String(v.instruccion || '').trim(), palabrasClave: [...new Set(claves)], gravedad: v.gravedad, activo: !!v.activo };
        if (i >= 0) ed.parametros[i] = Object.assign({}, ed.parametros[i], x);
        else ed.parametros.push(Object.assign({ id: '' }, x));
        ed.sucioP = true;
        ctx.render();
        return undefined;
      }
    });
  }
})(window);
