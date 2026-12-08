import { UnprocessableEntityException, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TAMANO_MAXIMO_IMAGEN } from '../../integraciones/vision/imagen-depurada.js';

/** Archivo de un formulario multipart, en memoria (lo que entrega multer). */
export interface ArchivoSubido {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/**
 * Recibe la foto en el campo `imagen` de un multipart/form-data. Queda en
 * memoria, nunca en disco ni en el almacén: se depura, se envía al proveedor
 * de IA y se descarta. Más grande que el límite: 413.
 */
export const RecibirFoto = () =>
  UseInterceptors(
    FileInterceptor('imagen', { limits: { fileSize: TAMANO_MAXIMO_IMAGEN, files: 1, fields: 5 } }),
  );

export function exigirFoto(archivo: ArchivoSubido | undefined): Buffer {
  if (!archivo?.buffer || archivo.size === 0) {
    throw new UnprocessableEntityException({ codigo: 'imagen_requerida' });
  }
  return archivo.buffer;
}
