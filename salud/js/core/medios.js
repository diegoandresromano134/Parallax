/* ==========================================================================
   Sistema de Gestión en Salud · Medios: ¿el archivo tiene video?
   ---------------------------------------------------------------------------
   El broker solo puede aportar videollamadas grabadas, nunca el audio de una
   llamada (la auditoría telefónica la hacen las auditoras internas). El tipo
   que informa el navegador y la extensión se cambian con un clic, así que se
   mira el contenedor por dentro y se busca una pista de video:
     · MP4, MOV, M4V, 3GP (ISO BMFF): una pista con manejador «vide».
     · WEBM y MKV (Matroska): una pista TrackType 1 (video).
     · AVI: un stream «vids».        · OGG / OGV: una pista Theora o VP8.
     · FLV: la marca de video.       · MPG (MPEG-PS): un stream E0 a EF.
     · WMV (ASF): un stream de tipo video.
   Un M4A, un MP3 o un WEBM de solo audio no pasan, aunque se llamen .mp4.
   Sirve en el navegador (SALUD.medios, leyendo el archivo por partes) y en
   el servidor (require, leyendo el archivo ya guardado).
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.SALUD = root.SALUD || {};
    root.SALUD.medios = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMATOS_VIDEO = 'MP4, MOV, M4V, 3GP, WEBM, MKV, AVI, OGV, FLV, MPG o WMV';
  const ascii = (u8, i, n) => String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + n)));
  const u32 = (u8, i) => u8[i] * 16777216 + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3];
  const empieza = (u8, bytes, i = 0) => bytes.every((b, k) => u8[i + k] === b);
  function buscar(u8, bytes, desde = 0) {
    const n = bytes.length;
    for (let i = desde; i <= u8.length - n; i++) {
      if (u8[i] !== bytes[0]) continue;
      let k = 1;
      while (k < n && u8[i + k] === bytes[k]) k++;
      if (k === n) return i;
    }
    return -1;
  }
  const texto = (s) => Array.from(s).map((c) => c.charCodeAt(0));

  /** Lectores: devuelven una promesa con los bytes [pos, pos + n) (menos si el archivo termina antes). */
  const lectorBytes = (u8) => (pos, n) => Promise.resolve(u8.subarray(Math.max(0, pos), Math.max(0, pos + n)));
  const lectorBlob = (blob) => async (pos, n) => new Uint8Array(await blob.slice(pos, pos + n).arrayBuffer());

  /* ---------- ISO BMFF: MP4, MOV, M4V, 3GP ---------- */
  const TOPE_ISO = ['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip', 'pnot', 'uuid', 'styp', 'sidx', 'moof'];
  /** Caja en `pos`: { tipo, datos (inicio del contenido), fin } o null si no se puede leer. */
  async function caja(leer, pos, hasta) {
    const h = await leer(pos, 16);
    if (h.length < 8) return null;
    let tam = u32(h, 0);
    let cab = 8;
    if (tam === 1) {
      if (h.length < 16) return null;
      tam = u32(h, 8) * 4294967296 + u32(h, 12);
      cab = 16;
    } else if (tam === 0) tam = hasta - pos;
    if (tam < cab) return null;
    return { tipo: ascii(h, 4, 4), datos: pos + cab, fin: Math.min(pos + tam, hasta) };
  }
  async function hijos(leer, desde, hasta, max = 512) {
    const out = [];
    let p = desde;
    while (p + 8 <= hasta && out.length < max) {
      const c = await caja(leer, p, hasta);
      if (!c) break;
      out.push(c);
      p = c.fin;
    }
    return out;
  }
  async function isoBmff(leer, tamano) {
    const primera = await caja(leer, 0, tamano);
    if (!primera || !TOPE_ISO.includes(primera.tipo) || !/^[\x20-\x7e]{4}$/.test(primera.tipo)) return null;
    // Recorre las cajas de primer nivel hasta encontrar «moov» (puede estar al final, después de «mdat»)
    let p = 0;
    let moov = null;
    for (let n = 0; n < 20000 && p + 8 <= tamano; n++) {
      const c = await caja(leer, p, tamano);
      if (!c) break;
      if (c.tipo === 'moov') { moov = c; break; }
      p = c.fin;
    }
    if (!moov) return { formato: 'mp4', video: false, nota: 'sin pistas' };
    for (const t of (await hijos(leer, moov.datos, moov.fin)).filter((c) => c.tipo === 'trak')) {
      const mdia = (await hijos(leer, t.datos, t.fin)).find((c) => c.tipo === 'mdia');
      if (!mdia) continue;
      const dentro = await hijos(leer, mdia.datos, mdia.fin);
      // hdlr: versión y banderas (4), pre_defined o tipo de componente (4) y el manejador: «vide» o «soun»
      const hdlr = dentro.find((c) => c.tipo === 'hdlr');
      if (hdlr) {
        const b = await leer(hdlr.datos, 12);
        if (b.length >= 12 && ascii(b, 8, 4) === 'vide') return { formato: 'mp4', video: true };
      }
      const minf = dentro.find((c) => c.tipo === 'minf');
      if (minf && (await hijos(leer, minf.datos, minf.fin)).some((c) => c.tipo === 'vmhd')) return { formato: 'mp4', video: true };
    }
    return { formato: 'mp4', video: false };
  }

  /* ---------- Matroska: WEBM y MKV ---------- */
  const ID = { EBML: 0x1a45dfa3, SEGMENT: 0x18538067, SEEKHEAD: 0x114d9b74, SEEK: 0x4dbb, SEEKID: 0x53ab, SEEKPOS: 0x53ac, TRACKS: 0x1654ae6b, TRACKENTRY: 0xae, TRACKTYPE: 0x83, CLUSTER: 0x1f43b675 };
  /** Entero de largo variable de EBML. `id`: conserva la marca de largo (así se escriben los ID). */
  function vint(u8, i, id) {
    const b = u8[i];
    if (b === undefined || b === 0) return null;
    let largo = 1;
    let marca = 0x80;
    while (!(b & marca)) { largo++; marca >>= 1; }
    if (i + largo > u8.length) return null;
    let valor = id ? b : b & (marca - 1);
    let unos = (b & (marca - 1)) === marca - 1;
    for (let k = 1; k < largo; k++) { valor = valor * 256 + u8[i + k]; if (u8[i + k] !== 0xff) unos = false; }
    return { valor, largo, desconocido: !id && unos };
  }
  /** Elementos de [desde, hasta) dentro de `u8`: { id, datos, fin } (los de tamaño desconocido llegan hasta `hasta`). */
  function elementos(u8, desde, hasta) {
    const out = [];
    let p = desde;
    while (p < hasta && out.length < 4096) {
      const id = vint(u8, p, true);
      if (!id) break;
      const tam = vint(u8, p + id.largo, false);
      if (!tam) break;
      const datos = p + id.largo + tam.largo;
      const fin = tam.desconocido ? hasta : Math.min(datos + tam.valor, hasta);
      out.push({ id: id.valor, datos, fin, desconocido: tam.desconocido });
      if (tam.desconocido) break;
      p = fin;
    }
    return out;
  }
  const uint = (u8, e) => { let v = 0; for (let i = e.datos; i < e.fin; i++) v = v * 256 + u8[i]; return v; };
  function pistasMatroska(u8, tracks) {
    let hay = false;
    for (const te of elementos(u8, tracks.datos, tracks.fin).filter((e) => e.id === ID.TRACKENTRY)) {
      const tt = elementos(u8, te.datos, te.fin).find((e) => e.id === ID.TRACKTYPE);
      if (tt) { hay = true; if (uint(u8, tt) === 1) return true; }
    }
    return hay ? false : null;
  }
  async function matroska(leer, tamano) {
    const VENTANA = 1048576;
    const u8 = await leer(0, Math.min(tamano, VENTANA));
    if (!empieza(u8, [0x1a, 0x45, 0xdf, 0xa3])) return null;
    const formato = buscar(u8.subarray(0, 64), texto('webm')) >= 0 ? 'webm' : 'mkv';
    const seg = elementos(u8, 0, u8.length).find((e) => e.id === ID.SEGMENT);
    if (!seg) return { formato, video: null };
    let posTracks = null;
    for (const e of elementos(u8, seg.datos, u8.length)) {
      if (e.id === ID.TRACKS) { const r = pistasMatroska(u8, e); if (r !== null) return { formato, video: r }; }
      if (e.id === ID.SEEKHEAD) {
        elementos(u8, e.datos, e.fin).filter((s) => s.id === ID.SEEK).forEach((s) => {
          const hs = elementos(u8, s.datos, s.fin);
          const sid = hs.find((x) => x.id === ID.SEEKID);
          const spos = hs.find((x) => x.id === ID.SEEKPOS);
          if (sid && spos && uint(u8, sid) === ID.TRACKS) posTracks = seg.datos + uint(u8, spos);
        });
      }
      if (e.id === ID.CLUSTER) break;
    }
    // Las pistas más allá de la ventana: se sigue el índice (SeekHead)
    if (posTracks != null && posTracks < tamano) {
      const v = await leer(posTracks, Math.min(VENTANA, tamano - posTracks));
      const t = elementos(v, 0, v.length).find((e) => e.id === ID.TRACKS);
      if (t) { const r = pistasMatroska(v, t); if (r !== null) return { formato, video: r }; }
    }
    return { formato, video: null };
  }

  /* ---------- Otros contenedores ---------- */
  async function otros(leer, tamano) {
    const u8 = await leer(0, Math.min(tamano, 262144));
    // AVI: un stream «vids» en el encabezado
    if (empieza(u8, texto('RIFF')) && ascii(u8, 8, 4) === 'AVI ') {
      let i = buscar(u8, texto('strh'));
      let hubo = false;
      while (i >= 0) {
        hubo = true;
        if (ascii(u8, i + 8, 4) === 'vids') return { formato: 'avi', video: true };
        i = buscar(u8, texto('strh'), i + 4);
      }
      return { formato: 'avi', video: hubo ? false : null };
    }
    // Ogg: Theora o VP8 (video); Opus, Vorbis, FLAC o Speex solos son audio
    if (empieza(u8, texto('OggS'))) {
      if (buscar(u8, [0x80].concat(texto('theora'))) >= 0 || buscar(u8, texto('OVP80')) >= 0) return { formato: 'ogg', video: true };
      const audio = ['OpusHead', '\u0001vorbis', 'Speex', 'FLAC'].some((s) => buscar(u8, texto(s)) >= 0);
      return { formato: 'ogg', video: audio ? false : null };
    }
    // FLV: bit 0 de las banderas = hay video
    if (empieza(u8, texto('FLV')) && u8.length > 4) return { formato: 'flv', video: !!(u8[4] & 0x01) };
    // MPEG-PS: paquetes de video 00 00 01 E0..EF
    if (empieza(u8, [0x00, 0x00, 0x01, 0xba])) {
      for (let i = 0; i + 4 <= u8.length; i++) if (u8[i] === 0 && u8[i + 1] === 0 && u8[i + 2] === 1 && u8[i + 3] >= 0xe0 && u8[i + 3] <= 0xef) return { formato: 'mpg', video: true };
      return { formato: 'mpg', video: false };
    }
    // ASF (WMV): un stream con el GUID de video
    if (empieza(u8, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c])) {
      if (buscar(u8, [0xc0, 0xef, 0x19, 0xbc, 0x4d, 0x5b, 0xcf, 0x11, 0xa8, 0xfd, 0x00, 0x80, 0x5f, 0x5c, 0x44, 0x2b]) >= 0) return { formato: 'wmv', video: true };
      return { formato: 'wmv', video: false };
    }
    // Audios conocidos: MP3 (ID3 o sincronismo), WAV, AAC, AMR, FLAC
    if (empieza(u8, texto('ID3')) || (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0) || (empieza(u8, texto('RIFF')) && ascii(u8, 8, 4) === 'WAVE') || empieza(u8, texto('#!AMR')) || empieza(u8, texto('fLaC'))) return { formato: 'audio', video: false };
    return null;
  }

  /**
   * Mira el contenedor: { formato, video: true | false | null }. `video: null` = no se reconoce el formato.
   * `leer(pos, n)` → Promise<Uint8Array>; `tamano`: bytes del archivo.
   */
  async function analizar(leer, tamano) {
    if (!(tamano > 0)) return { formato: '', video: null };
    try {
      return (await isoBmff(leer, tamano)) || (await matroska(leer, tamano)) || (await otros(leer, tamano)) || { formato: '', video: null };
    } catch (e) {
      return { formato: '', video: null, error: e.message };
    }
  }
  /**
   * Regla de la videollamada del broker: solo video. Un audio declarado se rechaza sin mirarlo;
   * el resto se acepta solo si el contenedor tiene una pista de video.
   */
  function veredicto(r, mime) {
    const m = String(mime || '').toLowerCase();
    if (/^audio\//.test(m)) return { ok: false, motivo: 'Es un audio: el broker solo puede subir videollamadas grabadas. Las auditorías telefónicas las hacen nuestras auditoras.' };
    if (m && !/^video\//.test(m) && m !== 'application/octet-stream') return { ok: false, motivo: `Subí la videollamada grabada (${FORMATOS_VIDEO}).` };
    if (r && r.video === true) return { ok: true, motivo: '' };
    if (r && r.video === false) return { ok: false, motivo: 'El archivo no tiene imagen: es un audio con formato de video. Solo se aceptan videollamadas.' };
    return { ok: false, motivo: `No se reconoce como video. Subí la videollamada en ${FORMATOS_VIDEO}.` };
  }
  /** Para el selector de archivos del navegador. */
  const ACCEPT_VIDEO = 'video/*,.mp4,.mov,.m4v,.3gp,.webm,.mkv,.avi,.ogv,.flv,.mpg,.mpeg,.wmv';

  return { FORMATOS_VIDEO, ACCEPT_VIDEO, analizar, veredicto, lectorBytes, lectorBlob };
});
