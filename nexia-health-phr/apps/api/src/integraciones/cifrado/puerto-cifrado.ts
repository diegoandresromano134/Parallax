/**
 * Cifrado de campos de identificación (hoy, el número de documento).
 *
 * - `cifrar`/`descifrar`: el valor se guarda cifrado y solo se descifra para
 *   mostrárselo a su titular o custodio.
 * - `indiceCiego`: HMAC con una clave propia para buscar duplicados sin
 *   descifrar. Nunca un hash simple: el espacio de DNI es enumerable.
 *
 * En producción la implementación usa AWS KMS (clave de datos por registro y
 * clave HMAC en KMS); el adaptador local sirve para desarrollo y pruebas.
 */
export interface CifradorCampos {
  cifrar(textoPlano: string): Promise<Buffer>;
  descifrar(cifrado: Buffer): Promise<string>;
  /** 32 bytes; la entrada debe estar normalizada. */
  indiceCiego(valorNormalizado: string): Promise<Buffer>;
}

export const CIFRADOR_CAMPOS = Symbol('CIFRADOR_CAMPOS');
