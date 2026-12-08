import { UnprocessableEntityException } from '@nestjs/common';

/**
 * Imagen lista para enviar a un proveedor de IA: formato verificado por su
 * contenido (no por el nombre ni el Content-Type) y sin metadatos.
 *
 * Una foto de celular trae en sus metadatos la ubicación GPS, la fecha, el
 * modelo del teléfono y a veces el nombre del dueño. `depurarImagen` es la
 * única forma de obtener una `ImagenDepurada`, igual que el desidentificador
 * con `TextoDesidentificado`: enviar una foto sin depurar no compila.
 *
 * Se quitan los segmentos de metadatos sin recomprimir la imagen:
 * - JPEG: APP1 a APP15 (EXIF, XMP, ICC, IPTC...) salvo APP14 (Adobe, color) y COM.
 * - PNG: eXIf, tEXt, zTXt, iTXt y tIME.
 * - WebP: EXIF y XMP (y sus marcas en VP8X).
 * La orientación EXIF se pierde: la app envía la imagen ya rotada.
 */

declare const marcaDepurada: unique symbol;

export type FormatoImagen = 'jpeg' | 'png' | 'webp';

export interface ImagenDepurada {
  readonly formato: FormatoImagen;
  readonly tipoMedio: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly datos: Buffer;
  readonly [marcaDepurada]: true;
}

/** Tamaño máximo de una imagen (los proveedores aceptan hasta 5 MB en base64). */
export const TAMANO_MAXIMO_IMAGEN = 3_500_000;

const invalida = () => new UnprocessableEntityException({ codigo: 'imagen_invalida' });

export function depurarImagen(datos: Buffer): ImagenDepurada {
  if (datos.length > TAMANO_MAXIMO_IMAGEN) {
    throw new UnprocessableEntityException({ codigo: 'imagen_demasiado_grande' });
  }
  const formato = detectarFormato(datos);
  const depurados = formato === 'jpeg' ? depurarJpeg(datos) : formato === 'png' ? depurarPng(datos) : depurarWebp(datos);
  return { formato, tipoMedio: `image/${formato}`, datos: depurados } as ImagenDepurada;
}

export function detectarFormato(datos: Buffer): FormatoImagen {
  if (datos.length >= 3 && datos[0] === 0xff && datos[1] === 0xd8 && datos[2] === 0xff) return 'jpeg';
  if (datos.length >= 8 && datos.subarray(0, 8).equals(FIRMA_PNG)) return 'png';
  if (datos.length >= 12 && datos.toString('latin1', 0, 4) === 'RIFF' && datos.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp';
  }
  throw new UnprocessableEntityException({ codigo: 'imagen_formato_no_admitido' });
}

// -----------------------------------------------------------------------------
// JPEG
// -----------------------------------------------------------------------------
const SOS = 0xda;
const EOI = 0xd9;
const APP14_ADOBE = 0xee;
const COM = 0xfe;

function depurarJpeg(datos: Buffer): Buffer {
  const partes: Buffer[] = [datos.subarray(0, 2)];
  let i = 2;
  while (i + 1 < datos.length) {
    if (datos[i] !== 0xff) throw invalida();
    let marcador = datos[i + 1]!;
    // Bytes de relleno (0xFF repetidos) antes del marcador.
    while (marcador === 0xff && i + 2 < datos.length) {
      i += 1;
      marcador = datos[i + 1]!;
    }
    if (marcador === SOS) {
      // Desde aquí, los datos de la imagen hasta el final.
      partes.push(datos.subarray(i));
      return Buffer.concat(partes);
    }
    if (marcador === EOI) break;
    // Marcadores sin longitud: RSTn y TEM.
    if ((marcador >= 0xd0 && marcador <= 0xd7) || marcador === 0x01) {
      partes.push(datos.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > datos.length) throw invalida();
    const fin = i + 2 + datos.readUInt16BE(i + 2);
    if (fin > datos.length || fin < i + 4) throw invalida();
    const esMetadato = (marcador >= 0xe1 && marcador <= 0xef && marcador !== APP14_ADOBE) || marcador === COM;
    if (!esMetadato) partes.push(datos.subarray(i, fin));
    i = fin;
  }
  throw invalida();
}

// -----------------------------------------------------------------------------
// PNG
// -----------------------------------------------------------------------------
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FRAGMENTOS_PNG_DESCARTADOS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function depurarPng(datos: Buffer): Buffer {
  const partes: Buffer[] = [FIRMA_PNG];
  let i = 8;
  while (i + 12 <= datos.length) {
    const largo = datos.readUInt32BE(i);
    const tipo = datos.toString('latin1', i + 4, i + 8);
    const fin = i + 12 + largo;
    if (fin > datos.length) throw invalida();
    if (!FRAGMENTOS_PNG_DESCARTADOS.has(tipo)) partes.push(datos.subarray(i, fin));
    i = fin;
    if (tipo === 'IEND') return Buffer.concat(partes);
  }
  throw invalida();
}

// -----------------------------------------------------------------------------
// WebP
// -----------------------------------------------------------------------------
const FRAGMENTOS_WEBP_DESCARTADOS = new Set(['EXIF', 'XMP ']);
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function depurarWebp(datos: Buffer): Buffer {
  const partes: Buffer[] = [];
  let i = 12;
  while (i + 8 <= datos.length) {
    const tipo = datos.toString('latin1', i, i + 4);
    const largo = datos.readUInt32LE(i + 4);
    const fin = i + 8 + largo + (largo % 2);
    if (i + 8 + largo > datos.length) throw invalida();
    if (!FRAGMENTOS_WEBP_DESCARTADOS.has(tipo)) {
      const fragmento = Buffer.from(datos.subarray(i, Math.min(fin, datos.length)));
      if (tipo === 'VP8X' && largo >= 1) {
        fragmento[8] = fragmento[8]! & ~(VP8X_EXIF | VP8X_XMP);
      }
      partes.push(fragmento);
    }
    i = fin;
  }
  if (partes.length === 0) throw invalida();
  const cuerpo = Buffer.concat(partes);
  const cabecera = Buffer.alloc(12);
  cabecera.write('RIFF', 0, 'latin1');
  cabecera.writeUInt32LE(cuerpo.length + 4, 4);
  cabecera.write('WEBP', 8, 'latin1');
  return Buffer.concat([cabecera, cuerpo]);
}
