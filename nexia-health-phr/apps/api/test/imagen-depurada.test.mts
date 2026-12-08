/**
 * Depuración de imágenes antes de enviarlas a un proveedor de IA: se quitan
 * los metadatos (EXIF con GPS, XMP, comentarios) sin recomprimir.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { depurarImagen, TAMANO_MAXIMO_IMAGEN } from '../dist/integraciones/vision/imagen-depurada.js';

const segmentoJpeg = (marcador: number, contenido: Buffer) => {
  const cabecera = Buffer.alloc(4);
  cabecera[0] = 0xff;
  cabecera[1] = marcador;
  cabecera.writeUInt16BE(contenido.length + 2, 2);
  return Buffer.concat([cabecera, contenido]);
};

const fragmentoPng = (tipo: string, contenido: Buffer) => {
  const largo = Buffer.alloc(4);
  largo.writeUInt32BE(contenido.length);
  return Buffer.concat([largo, Buffer.from(tipo, 'latin1'), contenido, Buffer.alloc(4)]);
};

const fragmentoWebp = (tipo: string, contenido: Buffer) => {
  const cabecera = Buffer.alloc(8);
  cabecera.write(tipo, 0, 'latin1');
  cabecera.writeUInt32LE(contenido.length, 4);
  return Buffer.concat([cabecera, contenido, contenido.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

const GPS = Buffer.from('Exif\0\0GPS -34.6037,-58.3816 Telefono de Ana', 'latin1');
const codigo = (error: unknown) => (error as { getResponse(): { codigo: string } }).getResponse().codigo;

describe('depuración de imágenes', () => {
  it('JPEG: quita APP1 (EXIF/XMP) y comentarios, conserva JFIF, Adobe y los datos desde SOS', () => {
    const datosImagen = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x10, 0x20, 0xff, 0x00, 0x30, 0xff, 0xd9]);
    const original = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      segmentoJpeg(0xe0, Buffer.from('JFIF\0\x01\x01', 'latin1')),
      segmentoJpeg(0xe1, GPS),
      segmentoJpeg(0xee, Buffer.from('Adobe', 'latin1')),
      segmentoJpeg(0xfe, Buffer.from('comentario privado', 'latin1')),
      segmentoJpeg(0xdb, Buffer.alloc(65, 1)),
      datosImagen,
    ]);
    const imagen = depurarImagen(original);
    assert.equal(imagen.formato, 'jpeg');
    assert.equal(imagen.tipoMedio, 'image/jpeg');
    const texto = imagen.datos.toString('latin1');
    assert.ok(!texto.includes('GPS') && !texto.includes('Exif') && !texto.includes('comentario'));
    assert.ok(texto.includes('JFIF') && texto.includes('Adobe'));
    assert.ok(imagen.datos.subarray(-datosImagen.length).equals(datosImagen));
    assert.equal(imagen.datos.length, original.length - (GPS.length + 4) - (18 + 4));
  });

  it('PNG: quita eXIf, tEXt, iTXt, zTXt y tIME', () => {
    const original = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      fragmentoPng('IHDR', Buffer.alloc(13)),
      fragmentoPng('tEXt', Buffer.from('Author\0Ana', 'latin1')),
      fragmentoPng('eXIf', GPS),
      fragmentoPng('tIME', Buffer.alloc(7)),
      fragmentoPng('IDAT', Buffer.from([1, 2, 3])),
      fragmentoPng('IEND', Buffer.alloc(0)),
    ]);
    const imagen = depurarImagen(original);
    assert.equal(imagen.formato, 'png');
    const texto = imagen.datos.toString('latin1');
    for (const tipo of ['tEXt', 'eXIf', 'tIME', 'Ana', 'GPS']) assert.ok(!texto.includes(tipo), tipo);
    for (const tipo of ['IHDR', 'IDAT', 'IEND']) assert.ok(texto.includes(tipo), tipo);
  });

  it('WebP: quita EXIF y XMP, limpia sus marcas en VP8X y rehace el tamaño RIFF', () => {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x08 | 0x04 | 0x10; // EXIF | XMP | alfa
    const cuerpo = Buffer.concat([
      fragmentoWebp('VP8X', vp8x),
      fragmentoWebp('VP8 ', Buffer.from([9, 9, 9])),
      fragmentoWebp('EXIF', GPS),
      fragmentoWebp('XMP ', Buffer.from('<x:xmpmeta>Ana</x:xmpmeta>', 'latin1')),
    ]);
    const cabecera = Buffer.alloc(12);
    cabecera.write('RIFF', 0, 'latin1');
    cabecera.writeUInt32LE(cuerpo.length + 4, 4);
    cabecera.write('WEBP', 8, 'latin1');
    const imagen = depurarImagen(Buffer.concat([cabecera, cuerpo]));
    assert.equal(imagen.formato, 'webp');
    const datos = imagen.datos;
    assert.equal(datos.readUInt32LE(4), datos.length - 8);
    assert.equal(datos[20]! & 0x0c, 0, 'sin marcas de EXIF ni XMP');
    assert.equal(datos[20]! & 0x10, 0x10, 'conserva la marca de alfa');
    assert.ok(!datos.toString('latin1').includes('Ana') && !datos.toString('latin1').includes('EXIF'));
  });

  it('rechaza formatos no admitidos, archivos truncados y los demasiado grandes', () => {
    assert.throws(() => depurarImagen(Buffer.from('GIF89a........')), (e) => codigo(e) === 'imagen_formato_no_admitido');
    assert.throws(() => depurarImagen(Buffer.from('%PDF-1.7')), (e) => codigo(e) === 'imagen_formato_no_admitido');
    assert.throws(
      () => depurarImagen(Buffer.concat([Buffer.from([0xff, 0xd8]), segmentoJpeg(0xe1, GPS).subarray(0, 10)])),
      (e) => codigo(e) === 'imagen_invalida',
    );
    const grande = Buffer.alloc(TAMANO_MAXIMO_IMAGEN + 1);
    grande[0] = 0xff;
    grande[1] = 0xd8;
    grande[2] = 0xff;
    assert.throws(() => depurarImagen(grande), (e) => codigo(e) === 'imagen_demasiado_grande');
  });
});
