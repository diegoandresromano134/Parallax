/**
 * Almacenamiento en memoria con la interfaz de AlmacenEstudios. Las URLs son
 * ficticias: la prueba "sube" el archivo con `subir`, como lo haría el
 * cliente con la URL firmada. El adaptador S3 real se prueba aparte
 * (almacenamiento-s3.test.mts).
 */
import { createHash } from 'node:crypto';

interface Objeto {
  cuerpo: Buffer;
  tipoContenido: string;
}

export class AlmacenFalso {
  readonly configurado = true;
  readonly objetos = new Map<string, Objeto>();
  readonly eliminados: string[] = [];
  readonly descargas: Array<{ clave: string; nombreArchivo: string; disposicion: string }> = [];

  async urlDeCarga(pedido: { clave: string; tipoContenido: string; tamanioBytes: number; sha256: Buffer }) {
    return {
      url: `https://almacen.prueba/${pedido.clave}?operacion=carga`,
      metodo: 'PUT' as const,
      encabezados: { 'content-type': pedido.tipoContenido, 'x-amz-checksum-sha256': pedido.sha256.toString('base64') },
      expiraEn: new Date(Date.now() + 300_000),
    };
  }

  async urlDeDescarga(pedido: { clave: string; nombreArchivo: string; tipoContenido: string; disposicion: string }) {
    this.descargas.push(pedido);
    return {
      url: `https://almacen.prueba/${pedido.clave}?operacion=descarga`,
      metodo: 'GET' as const,
      encabezados: {},
      expiraEn: new Date(Date.now() + 300_000),
    };
  }

  async inspeccionar(clave: string) {
    const objeto = this.objetos.get(clave);
    if (!objeto) return null;
    return {
      tamanioBytes: objeto.cuerpo.length,
      tipoContenido: objeto.tipoContenido,
      sha256: createHash('sha256').update(objeto.cuerpo).digest(),
    };
  }

  async eliminar(clave: string) {
    this.objetos.delete(clave);
    this.eliminados.push(clave);
  }

  /** Lo que haría el cliente con la URL de carga (sin las validaciones de S3). */
  subir(url: string, cuerpo: Buffer, tipoContenido: string) {
    const clave = new URL(url).pathname.slice(1);
    this.objetos.set(clave, { cuerpo, tipoContenido });
    return clave;
  }
}

export const sha256Hex = (cuerpo: Buffer) => createHash('sha256').update(cuerpo).digest('hex');
