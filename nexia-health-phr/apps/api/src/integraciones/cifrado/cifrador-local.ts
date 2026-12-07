import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { CifradorCampos } from './puerto-cifrado.js';

const VERSION_FORMATO = 0x01;
const LARGO_IV = 12;
const LARGO_ETIQUETA = 16;

/**
 * AES-256-GCM con claves locales. Formato: versión (1) | IV (12) | etiqueta (16) | texto cifrado.
 * El byte de versión permite rotar a otro esquema (p. ej. KMS) sin ambigüedad.
 */
export class CifradorLocal implements CifradorCampos {
  constructor(
    private readonly claveDatos: Buffer,
    private readonly claveIndice: Buffer,
  ) {
    if (claveDatos.length !== 32 || claveIndice.length !== 32) {
      throw new Error('Las claves de cifrado deben tener 32 bytes');
    }
  }

  async cifrar(textoPlano: string): Promise<Buffer> {
    const iv = randomBytes(LARGO_IV);
    const cifrador = createCipheriv('aes-256-gcm', this.claveDatos, iv);
    const cuerpo = Buffer.concat([cifrador.update(textoPlano, 'utf8'), cifrador.final()]);
    return Buffer.concat([Buffer.of(VERSION_FORMATO), iv, cifrador.getAuthTag(), cuerpo]);
  }

  async descifrar(cifrado: Buffer): Promise<string> {
    if (cifrado[0] !== VERSION_FORMATO) {
      throw new Error('Formato de cifrado desconocido');
    }
    const iv = cifrado.subarray(1, 1 + LARGO_IV);
    const etiqueta = cifrado.subarray(1 + LARGO_IV, 1 + LARGO_IV + LARGO_ETIQUETA);
    const cuerpo = cifrado.subarray(1 + LARGO_IV + LARGO_ETIQUETA);
    const descifrador = createDecipheriv('aes-256-gcm', this.claveDatos, iv);
    descifrador.setAuthTag(etiqueta);
    return Buffer.concat([descifrador.update(cuerpo), descifrador.final()]).toString('utf8');
  }

  async indiceCiego(valorNormalizado: string): Promise<Buffer> {
    return createHmac('sha256', this.claveIndice).update(valorNormalizado, 'utf8').digest();
  }
}
