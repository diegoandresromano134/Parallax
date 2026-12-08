/**
 * Almacenamiento de archivos de estudios (PDF, imágenes, DICOM) visto desde el
 * dominio. Hoy: Amazon S3 (o un servicio compatible en desarrollo).
 *
 * Reglas de la integración:
 * - Los archivos nunca pasan por la API: el cliente sube y descarga directo
 *   del almacenamiento con URLs firmadas de pocos minutos.
 * - La URL de carga fija el tipo de contenido, el tamaño y el SHA-256: el
 *   almacenamiento rechaza cualquier otro archivo.
 * - El bucket es privado, con cifrado por defecto SSE-KMS y versionado (ver
 *   docs/decisiones.md, D12).
 */
export interface AlmacenEstudios {
  /** false sin bucket (desarrollo): las operaciones fallan con 503. */
  readonly configurado: boolean;
  urlDeCarga(pedido: PedidoCarga): Promise<UrlFirmada>;
  urlDeDescarga(pedido: PedidoDescarga): Promise<UrlFirmada>;
  /** Metadatos del objeto; null si no existe. */
  inspeccionar(clave: string): Promise<ObjetoAlmacenado | null>;
  /** Idempotente: borrar un objeto inexistente no es un error. */
  eliminar(clave: string): Promise<void>;
}

export const ALMACEN_ESTUDIOS = Symbol('ALMACEN_ESTUDIOS');

export interface PedidoCarga {
  clave: string;
  tipoContenido: string;
  tamanioBytes: number;
  sha256: Buffer;
}

export interface PedidoDescarga {
  clave: string;
  nombreArchivo: string;
  tipoContenido: string;
  /** inline: el navegador lo muestra (PDF, imágenes); attachment: lo descarga. */
  disposicion: 'inline' | 'attachment';
}

export interface UrlFirmada {
  url: string;
  metodo: 'PUT' | 'GET';
  /** Encabezados que el cliente debe enviar tal cual (forman parte de la firma). */
  encabezados: Record<string, string>;
  expiraEn: Date;
}

export interface ObjetoAlmacenado {
  tamanioBytes: number;
  tipoContenido: string | null;
  /** null si el almacenamiento no informa el checksum. */
  sha256: Buffer | null;
}
