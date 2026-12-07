import { createHmac, timingSafeEqual } from 'node:crypto';

export interface DatosFirma {
  secreto: string;
  /** Encabezado `x-signature`: "ts=<marca>,v1=<hmac hex>". */
  firma: string | undefined;
  /** Encabezado `x-request-id`. */
  idSolicitud: string | undefined;
  /** Parámetro `data.id` de la URL de la notificación. */
  idDato: string | undefined;
}

/**
 * Verifica la firma de una notificación de Mercado Pago: HMAC-SHA256 (clave:
 * el secreto de la aplicación) del manifiesto
 *   id:<data.id en minúsculas>;request-id:<x-request-id>;ts:<ts>;
 * omitiendo las partes ausentes. Comparación en tiempo constante.
 *
 * No se rechaza por antigüedad de `ts`: los reintentos y la repetición de una
 * notificación son inocuos porque se deduplican por id y el recurso siempre
 * se vuelve a consultar al proveedor.
 */
export function verificarFirmaMercadoPago({ secreto, firma, idSolicitud, idDato }: DatosFirma): boolean {
  if (!secreto || !firma) {
    return false;
  }
  const partes = new Map(
    firma.split(',').map((parte) => {
      const [clave = '', ...valor] = parte.split('=');
      return [clave.trim(), valor.join('=').trim()] as const;
    }),
  );
  const ts = partes.get('ts');
  const v1 = partes.get('v1');
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) {
    return false;
  }

  const manifiesto =
    (idDato ? `id:${idDato.toLowerCase()};` : '') + (idSolicitud ? `request-id:${idSolicitud};` : '') + `ts:${ts};`;
  const esperado = createHmac('sha256', secreto).update(manifiesto).digest();
  return timingSafeEqual(esperado, Buffer.from(v1, 'hex'));
}
