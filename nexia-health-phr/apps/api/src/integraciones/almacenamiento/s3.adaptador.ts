import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  AlmacenEstudios,
  ObjetoAlmacenado,
  PedidoCarga,
  PedidoDescarga,
  UrlFirmada,
} from './puerto-almacen.js';

export interface OpcionesS3 {
  bucket: string;
  region: string;
  /** Servicio compatible con S3 (MinIO, LocalStack); sin valor, AWS. */
  endpoint?: string;
  /** Rutas del tipo endpoint/bucket/clave (necesario en la mayoría de los compatibles). */
  forzarRuta?: boolean;
  /** Vigencia de las URLs firmadas. */
  vigenciaSegundos: number;
  /** Solo pruebas: credenciales explícitas. En AWS se usa la cadena por defecto (rol IAM). */
  credenciales?: { accessKeyId: string; secretAccessKey: string };
}

/**
 * Adaptador de Amazon S3. Las credenciales salen de la cadena por defecto del
 * SDK (rol de la tarea ECS en producción). El cifrado lo aplica el bucket
 * (SSE-KMS por defecto), así que las URLs no llevan encabezados de cifrado.
 */
export class S3Adaptador implements AlmacenEstudios {
  readonly configurado = true;
  private readonly cliente: S3Client;

  constructor(private readonly opciones: OpcionesS3) {
    this.cliente = new S3Client({
      region: opciones.region,
      endpoint: opciones.endpoint,
      forcePathStyle: opciones.forzarRuta ?? false,
      credentials: opciones.credenciales,
      // El checksum lo calcula el cliente de la app y viaja firmado; el SDK
      // no debe agregar el suyo (no tiene el cuerpo al firmar la URL).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async urlDeCarga({ clave, tipoContenido, tamanioBytes, sha256 }: PedidoCarga): Promise<UrlFirmada> {
    const checksum = sha256.toString('base64');
    const comando = new PutObjectCommand({
      Bucket: this.opciones.bucket,
      Key: clave,
      ContentType: tipoContenido,
      ContentLength: tamanioBytes,
      ChecksumSHA256: checksum,
    });
    const url = await getSignedUrl(this.cliente, comando, {
      expiresIn: this.opciones.vigenciaSegundos,
      // Firmados como encabezados (no en la query): el cliente tiene que
      // enviarlos y S3 verifica el cuerpo contra el checksum.
      signableHeaders: new Set(['content-type', 'content-length']),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
    });
    return {
      url,
      metodo: 'PUT',
      encabezados: { 'content-type': tipoContenido, 'x-amz-checksum-sha256': checksum },
      expiraEn: this.expiracion(),
    };
  }

  async urlDeDescarga({ clave, nombreArchivo, tipoContenido, disposicion }: PedidoDescarga): Promise<UrlFirmada> {
    const comando = new GetObjectCommand({
      Bucket: this.opciones.bucket,
      Key: clave,
      ResponseContentType: tipoContenido,
      ResponseContentDisposition: disposicionDeContenido(disposicion, nombreArchivo),
      ResponseCacheControl: 'private, no-store',
    });
    const url = await getSignedUrl(this.cliente, comando, { expiresIn: this.opciones.vigenciaSegundos });
    return { url, metodo: 'GET', encabezados: {}, expiraEn: this.expiracion() };
  }

  async inspeccionar(clave: string): Promise<ObjetoAlmacenado | null> {
    try {
      const respuesta = await this.cliente.send(
        new HeadObjectCommand({ Bucket: this.opciones.bucket, Key: clave, ChecksumMode: 'ENABLED' }),
      );
      return {
        tamanioBytes: respuesta.ContentLength ?? 0,
        tipoContenido: respuesta.ContentType ?? null,
        sha256: respuesta.ChecksumSHA256 ? Buffer.from(respuesta.ChecksumSHA256, 'base64') : null,
      };
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  async eliminar(clave: string): Promise<void> {
    await this.cliente.send(new DeleteObjectCommand({ Bucket: this.opciones.bucket, Key: clave }));
  }

  private expiracion(): Date {
    return new Date(Date.now() + this.opciones.vigenciaSegundos * 1000);
  }
}

/**
 * Content-Disposition con el nombre original (RFC 6266): `filename` en ASCII
 * como respaldo y `filename*` en UTF-8 para tildes y eñes.
 */
export function disposicionDeContenido(disposicion: 'inline' | 'attachment', nombreArchivo: string): string {
  const ascii = nombreArchivo
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]|["\\]/g, '_');
  const utf8 = encodeURIComponent(nombreArchivo).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposicion}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
