/* Pruebas del detector de video (js/core/medios.js): la videollamada del broker
   tiene que tener imagen. Se arman contenedores mínimos a mano (MP4, MOV, WEBM,
   MKV, AVI, FLV, OGG, MPEG) con y sin pista de video, y audios disfrazados.
   Ejecutar desde salud:  npm test */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/core/medios.js');

const txt = (s) => Buffer.from(s, 'latin1');
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
/** Caja ISO BMFF: tamaño (4) + tipo (4) + contenido. */
const caja = (tipo, ...hijos) => { const cuerpo = Buffer.concat(hijos); return Buffer.concat([u32(8 + cuerpo.length), txt(tipo), cuerpo]); };
const hdlr = (manejador) => caja('hdlr', Buffer.alloc(4), Buffer.alloc(4), txt(manejador), Buffer.alloc(12), txt('Pista\0'));
const pista = (manejador, cabecera) => caja('trak', caja('tkhd', Buffer.alloc(84)), caja('mdia', caja('mdhd', Buffer.alloc(24)), hdlr(manejador), caja('minf', caja(cabecera, Buffer.alloc(12)))));
const ftyp = (marca = 'isom') => caja('ftyp', txt(marca), u32(512), txt('isomiso2mp41'));
const mp4 = (...pistas) => Buffer.concat([ftyp(), caja('moov', caja('mvhd', Buffer.alloc(100)), ...pistas), caja('mdat', Buffer.alloc(64, 7))]);

/** Elemento EBML: ID (con su marca de largo) + tamaño (entero variable) + contenido. */
function vtam(n) {
  if (n < 0x7f) return Buffer.from([0x80 | n]);
  if (n < 0x3fff) return Buffer.from([0x40 | (n >> 8), n & 0xff]);
  if (n < 0x1fffff) return Buffer.from([0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff]);
  return Buffer.concat([Buffer.from([0x10]), Buffer.from([(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff])]);
}
const el = (id, ...hijos) => { const cuerpo = Buffer.concat(hijos); return Buffer.concat([Buffer.from(id), vtam(cuerpo.length), cuerpo]); };
const DESCONOCIDO = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const cabeceraEbml = (doc) => el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], txt(doc)));
const entrada = (tipo) => el([0xae], el([0xd7], Buffer.from([1])), el([0x83], Buffer.from([tipo])));
const pistasMkv = (...tipos) => el([0x16, 0x54, 0xae, 0x6b], ...tipos.map(entrada));
const matroska = (doc, ...tipos) => Buffer.concat([cabeceraEbml(doc), Buffer.from([0x18, 0x53, 0x80, 0x67]), DESCONOCIDO, el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40]))), pistasMkv(...tipos), Buffer.from([0x1f, 0x43, 0xb6, 0x75]), DESCONOCIDO, Buffer.alloc(32)]);

const mirar = (buf, mime) => M.analizar(M.lectorBytes(new Uint8Array(buf)), buf.length).then((r) => Object.assign(r, { veredicto: M.veredicto(r, mime) }));

test('MP4 y MOV: acepta solo si hay una pista de video', async () => {
  let r = await mirar(mp4(pista('soun', 'smhd'), pista('vide', 'vmhd')), 'video/mp4');
  assert.equal(r.video, true);
  assert.equal(r.veredicto.ok, true);
  // Un M4A (solo audio) renombrado a .mp4 no pasa
  r = await mirar(mp4(pista('soun', 'smhd')), 'video/mp4');
  assert.equal(r.video, false);
  assert.equal(r.veredicto.ok, false);
  assert.match(r.veredicto.motivo, /no tiene imagen/);
  // MOV (QuickTime): «moov» después de «mdat» (grabaciones de iPhone)
  const mov = Buffer.concat([ftyp('qt  '), caja('wide'), caja('mdat', Buffer.alloc(4096, 1)), caja('moov', caja('mvhd', Buffer.alloc(100)), pista('vide', 'vmhd'))]);
  r = await mirar(mov, 'video/quicktime');
  assert.equal(r.video, true);
  // Caja de 64 bits (tamaño 1 + largo extendido)
  const grande = Buffer.concat([u32(1), txt('mdat'), u32(0), u32(16 + 32), Buffer.alloc(32)]);
  r = await mirar(Buffer.concat([ftyp(), grande, caja('moov', pista('vide', 'vmhd'))]), 'video/mp4');
  assert.equal(r.video, true);
  // Sin «moov» (archivo cortado): no se acepta
  r = await mirar(Buffer.concat([ftyp(), caja('mdat', Buffer.alloc(64))]), 'video/mp4');
  assert.equal(r.veredicto.ok, false);
});

test('WEBM y MKV: TrackType 1; el índice lleva a las pistas lejanas', async () => {
  let r = await mirar(matroska('webm', 2, 1), 'video/webm');
  assert.equal(r.formato, 'webm');
  assert.equal(r.video, true);
  r = await mirar(matroska('webm', 2), 'video/webm');
  assert.equal(r.video, false);
  assert.equal(r.veredicto.ok, false);
  r = await mirar(matroska('matroska', 1), 'video/x-matroska');
  assert.equal(r.formato, 'mkv');
  assert.equal(r.video, true);
  // Pistas más allá del primer mega: las encuentra por el SeekHead
  const relleno = el([0xec], Buffer.alloc(1100000));
  const seekHead = (pos) => el([0x11, 0x4d, 0x9b, 0x74], el([0x4d, 0xbb], el([0x53, 0xab], Buffer.from([0x16, 0x54, 0xae, 0x6b])), el([0x53, 0xac], u32(pos))));
  const sh = seekHead(0);
  const posPistas = sh.length + relleno.length;
  const lejos = Buffer.concat([cabeceraEbml('webm'), Buffer.from([0x18, 0x53, 0x80, 0x67]), DESCONOCIDO, seekHead(posPistas), relleno, pistasMkv(1)]);
  r = await mirar(lejos, 'video/webm');
  assert.equal(r.video, true);
});

test('AVI, FLV, OGG, MPEG y WMV', async () => {
  const avi = (tipo) => Buffer.concat([txt('RIFF'), u32(100), txt('AVI LIST'), u32(80), txt('hdrlstrh'), u32(56), txt(tipo), Buffer.alloc(52)]);
  assert.equal((await mirar(avi('vids'), 'video/x-msvideo')).video, true);
  assert.equal((await mirar(avi('auds'), 'video/x-msvideo')).video, false);
  assert.equal((await mirar(Buffer.concat([txt('FLV'), Buffer.from([1, 5]), Buffer.alloc(20)]), 'video/x-flv')).video, true);
  assert.equal((await mirar(Buffer.concat([txt('FLV'), Buffer.from([1, 4]), Buffer.alloc(20)]), 'video/x-flv')).video, false);
  assert.equal((await mirar(Buffer.concat([txt('OggS'), Buffer.alloc(24), Buffer.from([0x80]), txt('theora'), Buffer.alloc(30)]), 'video/ogg')).video, true);
  assert.equal((await mirar(Buffer.concat([txt('OggS'), Buffer.alloc(24), txt('OpusHead'), Buffer.alloc(30)]), 'video/ogg')).video, false);
  assert.equal((await mirar(Buffer.concat([Buffer.from([0, 0, 1, 0xba]), Buffer.alloc(10), Buffer.from([0, 0, 1, 0xe0]), Buffer.alloc(10)]), 'video/mpeg')).video, true);
  assert.equal((await mirar(Buffer.concat([Buffer.from([0, 0, 1, 0xba]), Buffer.alloc(10), Buffer.from([0, 0, 1, 0xc0]), Buffer.alloc(10)]), 'video/mpeg')).video, false);
  const asf = Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c]);
  const vid = Buffer.from([0xc0, 0xef, 0x19, 0xbc, 0x4d, 0x5b, 0xcf, 0x11, 0xa8, 0xfd, 0x00, 0x80, 0x5f, 0x5c, 0x44, 0x2b]);
  assert.equal((await mirar(Buffer.concat([asf, Buffer.alloc(40), vid, Buffer.alloc(20)]), 'video/x-ms-wmv')).video, true);
});

test('Audios, archivos sin formato y tipos declarados', async () => {
  // MP3 renombrado a .mp4: el contenido manda
  let r = await mirar(Buffer.concat([txt('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 10]), Buffer.alloc(100)]), 'video/mp4');
  assert.equal(r.video, false);
  assert.equal(r.veredicto.ok, false);
  r = await mirar(Buffer.concat([txt('RIFF'), u32(36), txt('WAVEfmt '), Buffer.alloc(40)]), 'application/octet-stream');
  assert.equal(r.veredicto.ok, false);
  // Un video declarado como audio se rechaza sin mirarlo
  r = await mirar(mp4(pista('vide', 'vmhd')), 'audio/mp4');
  assert.equal(r.veredicto.ok, false);
  assert.match(r.veredicto.motivo, /Es un audio/);
  // Formato desconocido o vacío: no se reconoce
  r = await mirar(Buffer.from('esto no es un video'), 'video/mp4');
  assert.equal(r.video, null);
  assert.match(r.veredicto.motivo, /No se reconoce/);
  assert.equal((await M.analizar(M.lectorBytes(new Uint8Array(0)), 0)).video, null);
  // Un PDF no pasa como videollamada
  assert.equal(M.veredicto({ video: null }, 'application/pdf').ok, false);
  // Sin tipo declarado (algunos navegadores): decide el contenido
  r = await mirar(mp4(pista('vide', 'vmhd')), '');
  assert.equal(r.veredicto.ok, true);
});

test('Lector de Blob (navegador)', async () => {
  const b = new Blob([mp4(pista('vide', 'vmhd'))]);
  const r = await M.analizar(M.lectorBlob(b), b.size);
  assert.equal(r.video, true);
});
