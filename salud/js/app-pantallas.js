/* ==========================================================================
   Sistema de Gestión en Salud · App del afiliado: pantallas
   ---------------------------------------------------------------------------
   Inicio · Cartilla · Trámites (autorizaciones con la foto de la orden, que lee
   la IA aunque esté escrita a mano: «Leyendo tu orden…», «Esto es lo que
   entendimos» y «Subir una foto nueva») · Salud (registros con IA y
   consentimiento) · Telemedicina para personas y mascotas:
     elegir paciente y modalidad → triage asincrónico (bot) → signos de alarma
     (guardia / 107) · sala de espera con posición y tiempo estimado · turno
     programado → videollamada → indicaciones.
   La credencial (carrusel, QR, token, sin conexión) sigue en app-afiliado.js.
   ========================================================================== */
(function (root) {
  'use strict';

  const SALUD = root.SALUD;
  const { ui, icon, datos, h } = SALUD;
  const A = SALUD.atencion;
  const O = SALUD.ordenes;
  const esc = h.esc;
  const svc = (st) => SALUD.atencionServicio.app(st.afiliadoId);
  const tele = () => SALUD.atencionServicio.tele;
  const horaAR = (iso) => new Date(iso).toLocaleString('es-AR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
  const chip = (txt, tono = '') => `<span class="app-chip ${tono}">${esc(txt)}</span>`;
  const estadoAut = (x) => { const e = A.ESTADOS_AUT[x.estado] || A.ESTADOS_AUT.pendiente; return chip(e.nombre, x.estado === 'aprobada' ? 'is-ok' : ['rechazada', 'observada'].includes(x.estado) ? 'is-mal' : 'is-espera'); };
  const volver = (a = 'app-ir', p = 'inicio', txt = 'Volver') => `<button class="app-volver" data-action="${a}" data-p="${p}">${icon('chevron-left', 'i-sm')} ${txt}</button>`;
  const leerArchivo = (input) => new Promise((res) => {
    const f = input && input.files && input.files[0];
    if (!f) return res(null);
    const r = new FileReader();
    r.onload = () => res({ nombre: f.name, tipo: f.type || 'application/octet-stream', contenido: String(r.result).split(',')[1] || '' });
    r.onerror = () => res(null);
    r.readAsDataURL(f);
  });

  /* ---------- Foto de la orden ---------- */
  const LADO_MAX = 2400; // px del lado mayor: se lee bien la letra y pesa poco
  /** Achica las fotos grandes del teléfono (respeta la orientación). Los PDF pasan como están. */
  async function prepararFoto(file) {
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const lado = Math.max(bmp.width, bmp.height);
      if (lado <= LADO_MAX && file.size <= 3.5 * 1024 * 1024) { bmp.close(); return file; }
      const k = Math.min(1, LADO_MAX / lado);
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k);
      cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      bmp.close();
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch (e) { return file; }
  }
  const base64 = (file) => new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res({ nombre: file.name, tipo: file.type || 'application/octet-stream', contenido: String(r.result).split(',')[1] || '' });
    r.onerror = () => res(null);
    r.readAsDataURL(file);
  });
  /** La foto elegida en el formulario (sobrevive a los repintados). */
  let foto = null;
  const soltarFoto = () => { if (foto && foto.url) URL.revokeObjectURL(foto.url); foto = null; };
  function fotoHTML() {
    if (!foto) return '';
    const pdf = foto.file.type === 'application/pdf';
    return `<figure class="app-orden-foto">${pdf ? `<span class="app-orden-pdf">${icon('file')}PDF</span>` : `<img src="${esc(foto.url)}" alt="Foto de la orden">`}<figcaption><span>${esc(foto.file.name)}</span><button type="button" class="app-link" data-action="aut-quitar-foto">Quitar</button></figcaption></figure>`;
  }
  const botonesFoto = (attr, txt = 'Sacar foto') => `<label class="app-btn">${icon('camera', 'i-sm')} ${txt}<input type="file" accept="image/*" capture="environment" ${attr} hidden></label><label class="app-btn">${icon('upload', 'i-sm')} Elegir archivo<input type="file" accept="image/*,application/pdf" ${attr} hidden></label>`;
  /** Qué ve el afiliado de la lectura de su orden. */
  function lecturaApp(x) {
    const r = O && O.resumenParaAfiliado(x);
    if (!r) return '';
    const abierta = ['pendiente', 'en_auditoria'].includes(x.estado);
    if (r.estado === 'leyendo') return `<p class="app-leyendo"><span class="app-girando" aria-hidden="true"></span> Estamos leyendo tu orden con IA…</p>`;
    // Ya resuelta (aprobada, rechazada u observada), manda la decisión: la lectura deja de mostrarse.
    if (!abierta) return '';
    if (r.estado === 'manual') return `<p class="app-nota is-izq">${icon('user', 'i-sm')} Tu orden la lee una persona de auditoría.</p>`;
    return `<div class="app-entendimos"><small>${icon('sparkles', 'i-sm')} Esto es lo que entendimos de tu orden</small>
      ${r.practicas.length ? `<ul>${r.practicas.map((p) => `<li>${icon('check', 'i-sm')} ${esc(p.nombre)}${p.cantidad > 1 ? ` <span>× ${p.cantidad}</span>` : ''}</li>`).join('')}</ul>` : '<p class="app-nota is-izq">No encontramos prácticas en la foto.</p>'}
      ${r.ilegibles ? `<p class="app-aviso is-suave">${icon('eye', 'i-sm')} ${r.ilegibles === 1 ? 'Hay una parte que no pudimos leer' : `Hay ${r.ilegibles} partes que no pudimos leer`}: la revisa una persona de auditoría con la foto.</p>` : ''}</div>`;
  }

  /* ---------- Carga de datos de cada pantalla ---------- */
  async function cargar(ctx) {
    const st = ctx.state;
    const clave = `${st.afiliadoId}:${st.pantalla}:${st.version || 0}`;
    if (st.cargado === clave) return;
    st.cargado = clave;
    try {
      const s = svc(st);
      const d = st.d = st.d || {};
      d.inicio = await s.inicio();
      if (st.pantalla === 'tramites') d.autorizaciones = (await s.autorizaciones()).autorizaciones;
      if (st.pantalla === 'salud') d.registros = (await s.registros()).registros;
      if (st.pantalla === 'cartilla') d.cartilla = await s.cartilla(st.q || '', st.zona || '');
      ctx.render();
    } catch (e) { ui.toast(e.message, 'warn'); }
  }
  const recargar = (ctx) => { ctx.state.version = (ctx.state.version || 0) + 1; ctx.render(); };

  /* ---------- Inicio ---------- */
  function inicio(st) {
    const d = (st.d || {}).inicio;
    if (!d) return '<p class="app-nota">Cargando…</p>';
    const activa = d.consultas[0];
    const cred = d.credenciales.filter((c) => c.estado !== 'sin_emitir');
    const vencidas = cred.filter((c) => ['vencida', 'por_vencer'].includes(c.estado));
    return `${d.legal ? `<div class="app-banner ${d.legal.nivel === 'bloqueo' ? 'is-error' : ''}">${icon('scale', 'i-sm')} ${esc(d.legal.mensaje)}</div>` : ''}
      ${activa ? `<button class="app-tarjeta is-activa" data-action="tele-ver" data-id="${esc(activa.id)}">${icon(activa.estado === 'en_curso' ? 'phone' : 'clock')}<div><strong>${activa.estado === 'en_curso' ? 'Tu médico te está esperando' : activa.estado === 'programada' ? `Turno ${esc(horaAR(activa.turno))}` : `En la sala de espera · ${activa.posicion ? `${activa.posicion.posicion}.º en la fila` : ''}`}</strong><small>${esc(activa.paciente.nombre)} · ${activa.servicio === 'mascota' ? 'Veterinaria online' : 'Guardia virtual'}${activa.estado === 'en_espera' && activa.posicion ? ` · ~${activa.posicion.minutos} min` : ''}</small></div>${icon('chevron-right', 'i-sm')}</button>` : ''}
      <div class="app-accesos">
        <button data-action="tele-iniciar" data-servicio="humano">${icon('stethoscope')}<strong>Médico online</strong><small>Guardia virtual 24 h</small></button>
        <button data-action="tele-iniciar" data-servicio="mascota">${icon('heart')}<strong>Veterinario online</strong><small>Para tus mascotas</small></button>
        <button data-action="app-ir" data-p="tramites" data-nuevo="1">${icon('file-check')}<strong>Pedir autorización</strong><small>Con la foto de la orden</small></button>
        <button data-action="app-ir" data-p="cartilla">${icon('map-pin')}<strong>Cartilla</strong><small>Médicos y centros cerca</small></button>
      </div>
      <section class="app-seccion"><header><h3>Tus autorizaciones</h3><button class="app-link" data-action="app-ir" data-p="tramites">Ver todas</button></header>
        ${d.autorizaciones.length ? `<ul class="app-lista">${d.autorizaciones.slice(0, 3).map((x) => `<li><div><strong>${esc(x.practica)}</strong><small>${esc(x.beneficiario)} · ${h.fecha(String(x.solicitadaEn).slice(0, 10))}</small></div>${estadoAut(x)}</li>`).join('')}</ul>` : '<p class="app-nota">No pediste autorizaciones todavía.</p>'}</section>
      <button class="app-tarjeta" data-action="app-ir" data-p="credencial">${icon('id-card')}<div><strong>Credencial digital</strong><small>${vencidas.length ? `${vencidas.length} ${vencidas.length === 1 ? 'vencida o por vencer' : 'vencidas o por vencer'}` : `${cred.length} ${cred.length === 1 ? 'persona' : 'personas'} · QR y token`}</small></div>${icon('chevron-right', 'i-sm')}</button>`;
  }

  /* ---------- Cartilla ---------- */
  const RAPIDAS = ['Clínica médica', 'Pediatría', 'Cardiología', 'Guardia', 'Farmacia', 'Laboratorio', 'Ecografía', 'Odontología'];
  function cartilla(st) {
    const r = (st.d || {}).cartilla;
    return `<div class="app-buscar"><input class="input" id="app-q" placeholder="¿Qué necesitás? (ej.: cardiólogo)" value="${esc(st.q || '')}"><input class="input" id="app-zona" placeholder="Barrio o localidad" value="${esc(st.zona || '')}"><button class="app-btn is-primario" data-action="cartilla-buscar">${icon('search', 'i-sm')} Buscar</button></div>
      <div class="app-chips">${RAPIDAS.map((x) => `<button class="app-chip is-boton" data-action="cartilla-rapida" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      ${!r ? '' : !r.resultados.length ? '<p class="app-nota">No encontramos resultados. Probá con otra palabra.</p>' : `${r.sinZona ? `<p class="app-nota">No hay en «${esc(st.zona)}»: te mostramos los de la cartilla.</p>` : ''}<ul class="app-lista is-cartilla">${r.resultados.map((e) => `<li><div><strong>${esc(e.nombre)}</strong><small>${esc(e.especialidad || e.tipo)}${e.guardia ? ' · Guardia 24 h' : ''}</small><small>${icon('map-pin', 'i-sm')} ${esc(e.domicilio)}</small>${e.horario ? `<small>${icon('clock', 'i-sm')} ${esc(e.horario)}</small>` : ''}</div><div class="app-acciones-mini">${e.telefono ? `<a class="app-btn" href="tel:${esc(e.telefono.replace(/[^\d+]/g, ''))}" title="Llamar">${icon('phone', 'i-sm')}</a>` : ''}<a class="app-btn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.domicilio)}" target="_blank" rel="noopener" title="Cómo llegar">${icon('map-pin', 'i-sm')}</a></div></li>`).join('')}</ul>`}`;
  }

  /* ---------- Trámites ---------- */
  function tramites(st) {
    const d = st.d || {};
    const pac = d.inicio ? d.inicio.pacientes.humanos : [];
    if (st.tramite === 'nuevo') {
      const prest = A.entradas(datos.completa || datos.db).filter((e) => e.origen === 'prestador');
      return `<div class="app-form">${volver('tramite-cancelar', '', 'Trámites')}
        <h3>Nueva autorización</h3>
        ${d.inicio && d.inicio.legal ? `<div class="app-banner">${icon('scale', 'i-sm')} Este trámite lo gestiona directamente el equipo de Legales.</div>` : ''}
        <label>¿Para quién?<select class="input" id="aut-quien">${pac.map((p) => `<option value="${esc(p.id)}">${esc(p.nombre)} · ${esc(p.parentesco)}</option>`).join('')}</select></label>
        <section class="app-orden">
          <strong>Foto de la orden o la receta</strong>
          <small>Sirve aunque esté escrita a mano: la leemos con IA. Lo que no se pueda leer lo revisa una persona de auditoría.</small>
          <div id="aut-foto">${fotoHTML()}</div>
          <div class="app-orden-botones">${botonesFoto('data-foto')}</div>
          <ul class="app-consejos"><li>Con buena luz y de frente, sin flash.</li><li>Que entre la orden entera: firma y sello incluidos.</li></ul>
        </section>
        <label>¿Qué práctica o estudio? <small>(opcional si subís la foto)</small><input class="input" id="aut-practica" placeholder="Ej.: resonancia de rodilla"></label>
        <label>¿Dónde te lo vas a hacer? (opcional)<select class="input" id="aut-prest"><option value="">Todavía no sé</option>${prest.map((p) => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join('')}</select></label>
        <label>Comentario (opcional)<textarea class="input" id="aut-obs" rows="2" placeholder="Algo que tengamos que saber"></textarea></label>
        <label class="check"><input type="checkbox" id="aut-urgente"><span>Es urgente (cirugía o tratamiento en curso)</span></label>
        <button class="app-btn is-primario" data-action="tramite-enviar">Enviar el pedido</button>
        <p class="app-nota">Si la orden se lee bien y la práctica está cubierta, la autorización sale en el momento. Si no, auditoría médica responde en hasta 3 días hábiles (las urgentes, en el día). Te avisamos por la App y por email.</p></div>`;
    }
    const l = d.autorizaciones;
    return `${st.ultimoTramite ? `<div class="app-banner">${icon('check-circle', 'i-sm')} ${st.ultimoTramite.derivadaLegales ? `Recibimos el pedido ${esc(st.ultimoTramite.numero)}. Lo gestiona el equipo de Legales.` : st.ultimoTramite.lectura ? `Recibimos el pedido ${esc(st.ultimoTramite.numero)}. La IA lee tu orden y abajo te mostramos lo que entendimos.` : `Recibimos el pedido ${esc(st.ultimoTramite.numero)}. Te avisamos cuando auditoría lo revise.`}</div>` : ''}
      <button class="app-btn is-primario" data-action="tramite-nuevo">${icon('plus', 'i-sm')} Pedir una autorización</button>
      ${!l ? '<p class="app-nota">Cargando…</p>' : !l.length ? '<p class="app-nota">No tenés autorizaciones pedidas.</p>' : `<ul class="app-lista">${l.map((x) => `<li class="is-columna"><div class="app-fila"><div><strong>${esc(x.practica)}</strong><small>${esc(x.numero)} · ${esc(x.beneficiario)} · ${h.fecha(String(x.solicitadaEn).slice(0, 10))}</small></div>${estadoAut(x)}</div>${lecturaApp(x)}${x.estado === 'observada' && x.observacion ? `<p class="app-aviso">${icon('alert', 'i-sm')} ${esc(x.observacion)}</p>` : x.estado === 'rechazada' && x.observacion ? `<p class="app-aviso">${esc(x.observacion)}</p>` : x.estado === 'aprobada' && x.vence ? `<p class="app-nota is-izq">Vigente hasta el ${h.fecha(x.vence)}. Presentá la credencial en el prestador.</p>` : ''}${x.estado === 'observada' ? `<div class="app-orden-botones">${botonesFoto(`data-foto-nueva="${esc(x.id)}"`, 'Subir una foto nueva')}</div>` : ''}${x.area === 'Legales' ? `<p class="app-nota is-izq">${icon('scale', 'i-sm')} Lo gestiona Legales.</p>` : ''}</li>`).join('')}</ul>`}`;
  }

  /* ---------- Salud: registros y consentimiento ---------- */
  function salud(st) {
    const d = st.d || {};
    if (!d.inicio) return '<p class="app-nota">Cargando…</p>';
    const c = d.inicio.consentimiento;
    const textos = d.inicio.textosConsentimiento;
    const p = d.inicio.pacientes;
    if (st.registro === 'nuevo') {
      return `<div class="app-form">${volver('registro-cancelar', '', 'Mis registros')}
        <h3>Cargar un estudio</h3>
        <label>¿De quién?<select class="input" id="reg-quien">${p.humanos.concat(p.mascotas).map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}${x.especie ? ` · ${esc(A.ESPECIES[x.especie] || '')}` : ` · ${esc(x.parentesco)}`}</option>`).join('')}</select></label>
        <label>Tipo<select class="input" id="reg-tipo">${Object.entries(A.TIPOS_REGISTRO).filter(([k]) => k !== 'consulta').map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('')}</select></label>
        <label>Título<input class="input" id="reg-titulo" placeholder="Ej.: Análisis de sangre"></label>
        <label>Fecha<input class="input" id="reg-fecha" type="date" value="${h.hoy()}"></label>
        <label>Archivo (PDF o foto)<input class="input" id="reg-archivo" type="file" accept="image/*,application/pdf"></label>
        <p class="app-nota is-izq">${c.ia ? `${icon('sparkles', 'i-sm')} Lo vamos a leer con IA para resumirlo y marcar lo que conviene consultar.` : `${icon('lock', 'i-sm')} No autorizaste la lectura con IA: se guarda sin procesar.`}</p>
        <button class="app-btn is-primario" data-action="registro-enviar">Guardar</button></div>`;
    }
    const consent = `<section class="app-seccion app-consentimiento"><header><h3>${icon('shield', 'i-sm')} Tu consentimiento</h3></header>
      <label class="app-switch"><input type="checkbox" id="con-ia"${c.ia ? ' checked' : ''}><span><strong>Leer mis estudios con IA</strong><small>${esc(textos.ia)}</small></span></label>
      <label class="app-switch"><input type="checkbox" id="con-tele"${c.telemedicina ? ' checked' : ''}><span><strong>Compartir con el médico de telemedicina</strong><small>${esc(textos.telemedicina)}</small></span></label>
      <button class="app-btn" data-action="consentimiento-guardar">Guardar mi elección</button>${c.en ? `<p class="app-nota is-izq">Última actualización: ${h.fecha(String(c.en).slice(0, 10))} · versión ${esc(c.version || '')}</p>` : ''}</section>`;
    const regs = d.registros || [];
    const porPaciente = p.humanos.concat(p.mascotas).map((x) => ({ x, l: regs.filter((r) => r.pacienteId === x.id) })).filter((g) => g.l.length);
    return `${!c.en ? `<div class="app-banner">${icon('info', 'i-sm')} Antes de usar tus registros de salud, elegí qué nos autorizás.</div>` : ''}
      ${consent}
      <button class="app-btn is-primario" data-action="registro-nuevo">${icon('upload', 'i-sm')} Cargar un estudio</button>
      ${st.ultimoRegistro ? `<div class="app-banner">${icon('check-circle', 'i-sm')} Guardado${st.ultimoRegistro.procesadoConIA ? ' y leído con IA' : ''}.</div>` : ''}
      ${porPaciente.length ? porPaciente.map((g) => `<section class="app-seccion"><header><h3>${esc(g.x.nombre)}</h3></header><ul class="app-lista">${g.l.map((r) => `<li class="is-columna"><div class="app-fila"><div><strong>${esc(r.titulo)}</strong><small>${esc(A.TIPOS_REGISTRO[r.tipo] || r.tipo)} · ${h.fecha(r.fecha)}</small></div>${r.procesadoConIA ? chip('Leído con IA', 'is-ok') : ''}</div>
          ${r.extraido ? `<p class="app-resumen">${esc(r.extraido.resumen)}</p>${(r.extraido.valores || []).length ? `<table class="app-valores">${r.extraido.valores.map((v) => `<tr class="${v.fuera_de_rango ? 'is-fuera' : ''}"><td>${esc(v.nombre)}</td><td>${esc(v.valor)} ${esc(v.unidad)}</td><td>${esc(v.referencia)}</td></tr>`).join('')}</table>` : ''}${(r.extraido.para_consultar || []).length ? `<p class="app-aviso">${icon('info', 'i-sm')} Para consultar: ${esc(r.extraido.para_consultar.join('; '))}</p>` : ''}` : r.notas ? `<p class="app-resumen">${esc(r.notas)}</p>` : ''}</li>`).join('')}</ul></section>`).join('') : '<p class="app-nota">Todavía no cargaste registros.</p>'}`;
  }

  /* ---------- Telemedicina ---------- */
  const DESDE = [['Hoy', 6], ['1 o 2 días', 36], ['3 días o más', 96], ['Más de una semana', 200]];
  const FIEBRE = [['No tengo fiebre', ''], ['37,5 a 38 °C', 37.8], ['38 a 39 °C', 38.5], ['Más de 39 °C', 39.6], ['No la medí', '']];
  const pasosTriage = (servicio) => ['motivo', 'alarmas', 'desde', 'intensidad'].concat(servicio === 'humano' ? ['temperatura'] : []).concat(['texto']);
  function pacienteSel(st) { const d = st.d.inicio; const t = st.tele; return (t.servicio === 'humano' ? d.pacientes.humanos : d.pacientes.mascotas).find((x) => x.id === t.pacienteId); }
  const PREGUNTAS = {
    motivo: (p) => `¿Qué le pasa a ${p.parentesco === 'Titular' ? 'vos' : p.nombre.split(' ')[0]}? Elegí lo que más se parezca.`,
    alarmas: () => 'Antes de seguir: ¿pasa alguna de estas cosas ahora?',
    desde: () => '¿Desde cuándo?',
    intensidad: () => 'Del 1 al 10, ¿qué tan fuerte es la molestia?',
    temperatura: () => '¿Tiene fiebre?',
    texto: () => '¿Querés contarle algo más al médico? (opcional)'
  };
  function respuesta(paso, r) {
    if (paso === 'motivo') return r.motivo;
    if (paso === 'alarmas') return r.alarmas.length ? `Sí: ${r.alarmas.length}` : 'No, ninguna';
    if (paso === 'desde') return (DESDE.find((x) => x[1] === r.desdeHoras) || [''])[0];
    if (paso === 'intensidad') return `${r.intensidad} de 10`;
    if (paso === 'temperatura') return r.temperatura ? `${String(r.temperatura).replace('.', ',')} °C` : 'No / no la medí';
    return r.texto || '(nada más)';
  }
  function teleHtml(st) {
    const t = st.tele;
    const d = st.d.inicio;
    if (!d) return '<p class="app-nota">Cargando…</p>';
    if (t.paso === 'paciente') {
      const lista = t.servicio === 'humano' ? d.pacientes.humanos : d.pacientes.mascotas;
      return `${volver()}<h3 class="app-titulo">${t.servicio === 'humano' ? 'Médico online' : 'Veterinario online'}</h3>
        <div class="app-seg">${['humano', 'mascota'].map((s) => `<button data-action="tele-servicio" data-servicio="${s}" class="${t.servicio === s ? 'is-on' : ''}">${s === 'humano' ? `${icon('users', 'i-sm')} Personas` : `${icon('heart', 'i-sm')} Mascotas`}</button>`).join('')}</div>
        <p class="app-pregunta">¿Para quién es la consulta?</p>
        ${lista.length ? `<div class="app-pacientes">${lista.map((p) => `<button class="${t.pacienteId === p.id ? 'is-on' : ''}" data-action="tele-paciente" data-id="${esc(p.id)}"><span class="app-avatar">${esc(p.nombre.slice(0, 1))}</span><strong>${esc(p.nombre.split(' ')[0])}</strong><small>${esc(p.especie ? `${A.ESPECIES[p.especie] || ''}${p.raza ? ` · ${p.raza}` : ''}` : p.parentesco)}${p.edadMeses != null ? ` · ${esc(A.edadTexto(p.edadMeses))}` : ''}</small></button>`).join('')}</div>` : `<p class="app-nota">${t.servicio === 'mascota' ? 'No tenés mascotas cargadas. Agregalas desde Comercial o la oficina.' : 'Sin integrantes.'}</p>`}
        <p class="app-pregunta">¿Cuándo?</p>
        <div class="app-seg">${[['espontanea', 'Ahora', 'clock'], ['programada', 'Con turno', 'calendar']].map(([m, txt, ic]) => `<button data-action="tele-modalidad" data-m="${m}" class="${t.modalidad === m ? 'is-on' : ''}">${icon(ic, 'i-sm')} ${txt}</button>`).join('')}</div>
        <button class="app-btn is-primario" data-action="tele-a-triage"${t.pacienteId ? '' : ' disabled'}>Continuar</button>
        <p class="app-nota">Si es una emergencia, no esperes: llamá al <a class="app-link" href="tel:107">107</a>.</p>`;
    }
    if (t.paso === 'triage') {
      const p = pacienteSel(st);
      const pasos = pasosTriage(t.servicio);
      const actual = pasos[t.i];
      const r = t.resp;
      const hechos = pasos.slice(0, t.i).map((x) => `<div class="app-bot">${esc(PREGUNTAS[x](p))}</div><div class="app-yo">${esc(respuesta(x, r))}</div>`).join('');
      let entrada = '';
      if (actual === 'motivo') entrada = `<div class="app-chips">${(d.triage.motivos[t.servicio === 'humano' ? 'humano' : 'mascota']).map((m) => `<button class="app-chip is-boton" data-action="tri-motivo" data-v="${esc(m)}">${esc(m)}</button>`).join('')}</div>`;
      else if (actual === 'alarmas') entrada = `<div class="app-alarmas">${d.triage.alarmas[t.servicio === 'humano' ? 'humano' : 'mascota'].map((x) => `<label class="check"><input type="checkbox" data-alarma="${esc(x.id)}"><span>${esc(x.texto)}</span></label>`).join('')}</div><div class="app-fila"><button class="app-btn" data-action="tri-alarmas" data-ninguna="1">Ninguna</button><button class="app-btn is-alerta" data-action="tri-alarmas">Sí, marqué alguna</button></div>`;
      else if (actual === 'desde') entrada = `<div class="app-chips">${DESDE.map(([txt, v]) => `<button class="app-chip is-boton" data-action="tri-desde" data-v="${v}">${txt}</button>`).join('')}</div>`;
      else if (actual === 'intensidad') entrada = `<div class="app-rango"><input type="range" min="1" max="10" value="${r.intensidad || 4}" id="tri-int" oninput="this.nextElementSibling.textContent=this.value"><output>${r.intensidad || 4}</output></div><button class="app-btn is-primario" data-action="tri-intensidad">Continuar</button>`;
      else if (actual === 'temperatura') entrada = `<div class="app-chips">${FIEBRE.map(([txt, v]) => `<button class="app-chip is-boton" data-action="tri-temp" data-v="${v}">${txt}</button>`).join('')}</div>`;
      else entrada = `<textarea class="input" id="tri-texto" rows="3" placeholder="Ej.: tomé un ibuprofeno a la mañana"></textarea><button class="app-btn is-primario" data-action="tri-enviar">${t.modalidad === 'programada' ? 'Elegir el turno' : 'Entrar a la sala de espera'}</button>`;
      return `${volver('tele-atras', '', 'Atrás')}<div class="app-triage"><div class="app-bot is-primero">Hola, soy el asistente de la guardia virtual. Te hago unas preguntas rápidas para que ${t.servicio === 'humano' ? 'el médico' : 'el veterinario'} llegue preparado.</div>${hechos}<div class="app-bot">${esc(PREGUNTAS[actual](p))}</div><div class="app-entrada">${entrada}</div></div>
        <div class="app-progreso"><span style="width:${Math.round((t.i / pasos.length) * 100)}%"></span></div>`;
    }
    if (t.paso === 'turno') {
      return `${volver('tele-atras', '', 'Atrás')}<h3 class="app-titulo">Elegí un turno</h3>${!t.turnos ? '<p class="app-nota">Buscando turnos…</p>' : `<div class="app-turnos">${t.turnos.map((x) => `<button class="${t.turno === x ? 'is-on' : ''}" data-action="tele-turno" data-v="${esc(x)}">${esc(horaAR(x))}</button>`).join('')}</div><button class="app-btn is-primario" data-action="tele-confirmar-turno"${t.turno ? '' : ' disabled'}>Confirmar el turno</button>`}`;
    }
    const c = t.consulta;
    if (t.paso === 'alarma') {
      return `<div class="app-alarma">${icon('siren')}<h3>No esperes la videollamada</h3><p>${esc(c.triage.recomendacion)}</p>
        ${t.servicio === 'humano' ? '<a class="app-btn is-alerta is-ancho" href="tel:107">Llamar al 107 (SAME)</a>' : ''}
        <button class="app-btn is-ancho" data-action="cartilla-rapida" data-q="${t.servicio === 'humano' ? 'Guardia' : 'Veterinaria'}">Ver guardias en la cartilla</button>
        <button class="app-link" data-action="app-ir" data-p="inicio">Volver al inicio</button></div>`;
    }
    if (t.paso === 'turno-ok') return `<div class="app-ok">${icon('calendar')}<h3>Turno confirmado</h3><p>${esc(horaAR(c.turno))} · ${esc(c.paciente.nombre)}</p><p class="app-nota">Te avisamos 15 minutos antes. Entrá desde Inicio para conectarte.</p><button class="app-btn" data-action="tele-cancelar">Cancelar el turno</button><button class="app-link" data-action="app-ir" data-p="inicio">Volver al inicio</button></div>`;
    if (t.paso === 'espera') {
      const pos = c.posicion || {};
      return `<div class="app-espera">
        <div class="app-pulso"><span>${pos.posicion || 1}.º</span><small>en la fila</small></div>
        <h3>Sala de espera</h3>
        <p>${c.prioridad === 'alta' ? 'Por lo que contaste, te ubicamos con prioridad.' : 'Ya estás en la fila de la guardia virtual.'}</p>
        <div class="app-eta">${icon('clock', 'i-sm')} Tiempo estimado: <strong>${pos.minutos || 1} min</strong>${pos.delante ? ` · ${pos.delante} ${pos.delante === 1 ? 'persona' : 'personas'} antes` : ''}</div>
        <ul class="app-tips"><li>Tené a mano la credencial y la medicación que toma ${esc(c.paciente.nombre.split(' ')[0])}.</li><li>Buscá un lugar con buena luz y señal.</li><li>No cierres la App: te llamamos acá.</li></ul>
        <button class="app-btn" data-action="tele-camara">${icon('camera', 'i-sm')} Probar cámara y micrófono</button><video id="app-prueba-cam" class="app-prueba-cam" autoplay muted playsinline hidden></video>
        ${SALUD.atencionServicio.demo ? '<button class="app-btn is-primario" data-action="tele-demo-atender">Simular que el médico te atiende</button>' : '<p class="app-nota">Se actualiza solo cada 5 segundos.</p>'}
        <button class="app-link" data-action="tele-cancelar">Salir de la fila</button></div>`;
    }
    if (t.paso === 'video') {
      const prof = c.profesional || {};
      const v = c.video || {};
      return `<div class="app-video">
        <div class="app-video-remoto"><span class="app-avatar is-grande">${esc((prof.nombre || '?').replace(/^(Dra?|Vet)\.\s*/, '').slice(0, 1))}</span><strong>${esc(prof.nombre || '')}</strong><small>${esc(prof.matricula || '')}</small><small class="app-video-sala">${v.proveedor === 'livekit' ? `LiveKit · sala ${esc(v.sala)}` : 'Video de demostración'}</small></div>
        <video id="app-cam" class="app-video-propio" autoplay muted playsinline></video>
        <div class="app-video-controles"><button class="app-redondo" data-action="tele-camara" title="Cámara">${icon('camera', 'i-sm')}</button><button class="app-redondo" title="Micrófono">${icon('mic', 'i-sm')}</button>${SALUD.atencionServicio.demo ? `<button class="app-redondo is-colgar" data-action="tele-demo-fin" title="Terminar">${icon('phone', 'i-sm')}</button>` : ''}</div></div>
        <p class="app-nota">${esc(c.paciente.nombre)} · ${esc(c.numero)}</p>`;
    }
    if (t.paso === 'fin') {
      const n = c.nota || {};
      return `<div class="app-ok is-izq">${icon('check-circle')}<h3>Consulta terminada</h3>
        ${n.diagnostico ? `<p><strong>Diagnóstico:</strong> ${esc(n.diagnostico)}</p>` : ''}${n.indicaciones ? `<p><strong>Indicaciones:</strong> ${esc(n.indicaciones)}</p>` : ''}${n.receta ? `<p><strong>Receta:</strong> ${esc(n.receta)}</p>` : ''}${n.derivacion ? `<p><strong>Derivación:</strong> ${esc(n.derivacion)}</p>` : ''}
        <p class="app-pregunta">¿Cómo te atendieron?</p><div class="app-estrellas">${[1, 2, 3, 4, 5].map((k) => `<button data-action="tele-calificar" data-v="${k}" class="${(t.calificacion || 0) >= k ? 'is-on' : ''}">★</button>`).join('')}</div>
        <button class="app-btn is-primario" data-action="app-ir" data-p="inicio">Volver al inicio</button></div>`;
    }
    return '';
  }

  /** Cuerpo de la pantalla actual. */
  function render(st) {
    if (st.pantalla === 'cartilla') return cartilla(st);
    if (st.pantalla === 'tramites') return tramites(st);
    if (st.pantalla === 'salud') return salud(st);
    if (st.pantalla === 'tele') return teleHtml(st);
    return inicio(st);
  }

  /* ---------- Sondeo de la sala de espera (con el servidor) ---------- */
  let sondeo = null;
  let sondeoOrden = null;
  const firmaLista = (l) => (l || []).map((x) => `${x.id}:${x.estado}:${x.lectura ? x.lectura.estado : ''}`).join('|');
  function montar(ctx) {
    const st = ctx.state;
    cargar(ctx);
    clearInterval(sondeo);
    sondeo = null;
    clearInterval(sondeoOrden);
    sondeoOrden = null;
    if (st.pantalla !== 'tramites' || st.tramite !== 'nuevo') soltarFoto();
    // Fotos de la orden: el formulario se actualiza sin repintar (no se pierde lo escrito)
    document.querySelectorAll('[data-foto]').forEach((inp) => {
      inp.onchange = async () => {
        const f = await prepararFoto(inp.files && inp.files[0]);
        inp.value = '';
        if (!f) return;
        soltarFoto();
        foto = { file: f, url: URL.createObjectURL(f) };
        const box = document.getElementById('aut-foto');
        if (box) box.innerHTML = fotoHTML();
      };
    });
    document.querySelectorAll('[data-foto-nueva]').forEach((inp) => {
      inp.onchange = async () => {
        const f = await prepararFoto(inp.files && inp.files[0]);
        inp.value = '';
        if (!f) return;
        try {
          await svc(st).nuevaFoto(inp.dataset.fotoNueva, { orden: await base64(f), ordenArchivo: f });
          ui.toast('Recibimos la foto nueva. La estamos leyendo.');
          recargar(ctx);
        } catch (err) { ui.toast(err.message, 'warn'); }
      };
    });
    // Mientras la IA lee alguna orden, la lista se actualiza sola
    if (st.pantalla === 'tramites' && !st.tramite && ((st.d || {}).autorizaciones || []).some((x) => x.lectura && x.lectura.estado === 'leyendo')) {
      sondeoOrden = setInterval(async () => {
        if (!document.querySelector('.app-leyendo')) { clearInterval(sondeoOrden); return; }
        try {
          const l = (await svc(st).autorizaciones()).autorizaciones;
          if (firmaLista(l) !== firmaLista(st.d.autorizaciones)) { st.d.autorizaciones = l; ctx.render(); }
        } catch (e) { /* reintenta */ }
      }, SALUD.atencionServicio.demo ? 1500 : 3000);
    }
    const t = st.tele;
    if (st.pantalla === 'tele' && t && ['espera', 'video'].includes(t.paso) && t.consulta) {
      sondeo = setInterval(async () => {
        if (!document.querySelector('.app-espera, .app-video')) { clearInterval(sondeo); return; }
        try { const r = await svc(st).consulta(t.consulta.id); actualizarConsulta(st, r.consulta); ctx.render(); } catch (e) { /* reintenta */ }
      }, SALUD.atencionServicio.demo ? 2000 : 5000);
    }
    if (st.pantalla === 'tele' && t && t.paso === 'video') camara('app-cam', true);
  }
  function actualizarConsulta(st, c) {
    const t = st.tele;
    t.consulta = c;
    t.paso = c.estado === 'en_curso' ? 'video' : c.estado === 'en_espera' ? 'espera' : c.estado === 'programada' ? 'turno-ok' : c.estado === 'derivada_guardia' && !c.profesional ? 'alarma' : ['finalizada', 'derivada_guardia'].includes(c.estado) ? 'fin' : t.paso;
    if (['cancelada', 'ausente'].includes(c.estado)) { st.pantalla = 'inicio'; st.tele = null; st.version = (st.version || 0) + 1; }
  }
  let flujo = null;
  async function camara(idVideo, silencioso) {
    const v = document.getElementById(idVideo);
    if (!v || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { if (!silencioso) ui.toast('Este navegador no permite usar la cámara.', 'warn'); return; }
    try {
      flujo = flujo && flujo.active ? flujo : await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      v.srcObject = flujo;
      v.hidden = false;
    } catch (e) { if (!silencioso) ui.toast('No pudimos acceder a la cámara o al micrófono. Revisá los permisos.', 'warn'); }
  }

  /* ---------- Acciones ---------- */
  const avanzar = (ctx) => { const t = ctx.state.tele; t.i += 1; ctx.render(); };
  async function crearConsulta(ctx) {
    const st = ctx.state;
    const t = st.tele;
    try {
      const r = await svc(st).crearConsulta({ pacienteId: t.pacienteId, servicio: t.servicio, modalidad: t.modalidad, turno: t.turno || null, triage: t.resp });
      t.consulta = r.consulta;
      t.paso = r.consulta.estado === 'derivada_guardia' ? 'alarma' : r.consulta.estado === 'programada' ? 'turno-ok' : 'espera';
      st.version = (st.version || 0) + 1;
      ctx.render();
    } catch (e) { ui.toast(e.message, 'warn'); }
  }
  const acciones = {
    'tele-iniciar': (el, e, ctx) => { Object.assign(ctx.state, { pantalla: 'tele', tele: { paso: 'paciente', servicio: el.dataset.servicio, modalidad: 'espontanea', pacienteId: null, i: 0, resp: { motivo: '', alarmas: [], desdeHoras: null, intensidad: 4, temperatura: '', texto: '' } } }); ctx.render(); },
    'tele-servicio': (el, e, ctx) => { Object.assign(ctx.state.tele, { servicio: el.dataset.servicio, pacienteId: null }); ctx.render(); },
    'tele-paciente': (el, e, ctx) => { ctx.state.tele.pacienteId = el.dataset.id; ctx.render(); },
    'tele-modalidad': (el, e, ctx) => { ctx.state.tele.modalidad = el.dataset.m; ctx.render(); },
    'tele-a-triage': (el, e, ctx) => { Object.assign(ctx.state.tele, { paso: 'triage', i: 0 }); ctx.render(); },
    'tele-atras': (el, e, ctx) => { const t = ctx.state.tele; if (t.paso === 'turno') { t.paso = 'triage'; } else if (t.i > 0) t.i -= 1; else t.paso = 'paciente'; ctx.render(); },
    'tri-motivo': (el, e, ctx) => { ctx.state.tele.resp.motivo = el.dataset.v; avanzar(ctx); },
    'tri-alarmas': (el, e, ctx) => {
      const marcadas = el.dataset.ninguna ? [] : [...document.querySelectorAll('[data-alarma]:checked')].map((x) => x.dataset.alarma);
      if (!el.dataset.ninguna && !marcadas.length) return ui.toast('Marcá cuál o tocá «Ninguna».', 'warn');
      ctx.state.tele.resp.alarmas = marcadas;
      // Con un signo de alarma no se sigue preguntando: se deriva a la guardia
      if (marcadas.length) return crearConsulta(ctx);
      return avanzar(ctx);
    },
    'tri-desde': (el, e, ctx) => { ctx.state.tele.resp.desdeHoras = Number(el.dataset.v); avanzar(ctx); },
    'tri-intensidad': (el, e, ctx) => { ctx.state.tele.resp.intensidad = Number(document.getElementById('tri-int').value); avanzar(ctx); },
    'tri-temp': (el, e, ctx) => { ctx.state.tele.resp.temperatura = el.dataset.v === '' ? '' : Number(el.dataset.v); avanzar(ctx); },
    'tri-enviar': async (el, e, ctx) => {
      const t = ctx.state.tele;
      t.resp.texto = document.getElementById('tri-texto').value.trim();
      if (t.modalidad === 'programada') {
        t.paso = 'turno';
        t.turnos = null;
        ctx.render();
        try { t.turnos = (await svc(ctx.state).turnos(t.servicio)).turnos; } catch (err) { ui.toast(err.message, 'warn'); }
        return ctx.render();
      }
      return crearConsulta(ctx);
    },
    'tele-turno': (el, e, ctx) => { ctx.state.tele.turno = el.dataset.v; ctx.render(); },
    'tele-confirmar-turno': (el, e, ctx) => crearConsulta(ctx),
    'tele-ver': async (el, e, ctx) => {
      const st = ctx.state;
      try {
        const r = await svc(st).consulta(el.dataset.id);
        st.pantalla = 'tele';
        st.tele = { servicio: r.consulta.servicio, paso: 'espera', resp: {}, i: 0 };
        actualizarConsulta(st, r.consulta);
        ctx.render();
      } catch (err) { ui.toast(err.message, 'warn'); }
    },
    'tele-cancelar': async (el, e, ctx) => {
      const st = ctx.state;
      try { const r = await svc(st).cancelarConsulta(st.tele.consulta.id); actualizarConsulta(st, r.consulta); ui.toast('Listo, la cancelamos.'); ctx.render(); } catch (err) { ui.toast(err.message, 'warn'); }
    },
    'tele-camara': () => camara(document.getElementById('app-cam') ? 'app-cam' : 'app-prueba-cam'),
    'tele-demo-atender': async (el, e, ctx) => { const st = ctx.state; const r = await tele().atenderDemo(st.tele.consulta.id); actualizarConsulta(st, r.consulta); ctx.render(); },
    'tele-demo-fin': async (el, e, ctx) => { const st = ctx.state; const r = await tele().finalizarDemo(st.tele.consulta.id); if (flujo) { flujo.getTracks().forEach((x) => x.stop()); flujo = null; } actualizarConsulta(st, r.consulta); ctx.render(); },
    'tele-calificar': (el, e, ctx) => { ctx.state.tele.calificacion = Number(el.dataset.v); ui.toast('¡Gracias por contarnos!'); ctx.render(); },
    'cartilla-buscar': (el, e, ctx) => { Object.assign(ctx.state, { q: document.getElementById('app-q').value.trim(), zona: document.getElementById('app-zona').value.trim() }); recargar(ctx); },
    'cartilla-rapida': (el, e, ctx) => { Object.assign(ctx.state, { pantalla: 'cartilla', q: el.dataset.q, tele: null }); recargar(ctx); },
    'tramite-nuevo': (el, e, ctx) => { ctx.state.tramite = 'nuevo'; ctx.state.ultimoTramite = null; ctx.render(); },
    'tramite-cancelar': (el, e, ctx) => { ctx.state.tramite = null; soltarFoto(); ctx.render(); },
    'aut-quitar-foto': () => { soltarFoto(); const box = document.getElementById('aut-foto'); if (box) box.innerHTML = ''; },
    'tramite-enviar': async (el, e, ctx) => {
      const st = ctx.state;
      const b = { miembroId: document.getElementById('aut-quien').value, practica: document.getElementById('aut-practica').value.trim(), prestadorId: document.getElementById('aut-prest').value || null, observacion: document.getElementById('aut-obs').value.trim(), urgente: document.getElementById('aut-urgente').checked };
      if (!b.practica && !foto) return ui.toast('Subí la foto de la orden o contanos qué práctica necesitás.', 'warn');
      if (foto) Object.assign(b, { orden: await base64(foto.file), ordenArchivo: foto.file });
      el.disabled = true;
      try {
        const r = await svc(st).pedirAutorizacion(b);
        soltarFoto();
        Object.assign(st, { tramite: null, ultimoTramite: Object.assign({ derivadaLegales: r.derivadaLegales }, r.autorizacion) });
        recargar(ctx);
      } catch (err) { el.disabled = false; ui.toast(err.message, 'warn'); }
      return undefined;
    },
    'consentimiento-guardar': async (el, e, ctx) => {
      try { await svc(ctx.state).consentir({ ia: document.getElementById('con-ia').checked, telemedicina: document.getElementById('con-tele').checked }); ui.toast('Guardamos tu elección. La podés cambiar cuando quieras.'); recargar(ctx); } catch (err) { ui.toast(err.message, 'warn'); }
    },
    'registro-nuevo': (el, e, ctx) => { ctx.state.registro = 'nuevo'; ctx.state.ultimoRegistro = null; ctx.render(); },
    'registro-cancelar': (el, e, ctx) => { ctx.state.registro = null; ctx.render(); },
    'registro-enviar': async (el, e, ctx) => {
      const st = ctx.state;
      const b = { pacienteId: document.getElementById('reg-quien').value, tipo: document.getElementById('reg-tipo').value, titulo: document.getElementById('reg-titulo').value.trim(), fecha: document.getElementById('reg-fecha').value, archivo: await leerArchivo(document.getElementById('reg-archivo')) };
      try { const r = await svc(st).cargarRegistro(b); Object.assign(st, { registro: null, ultimoRegistro: r.registro }); recargar(ctx); } catch (err) { ui.toast(err.message, 'warn'); }
    }
  };

  SALUD.appPantallas = { render, montar, acciones, recargar };
})(window);
