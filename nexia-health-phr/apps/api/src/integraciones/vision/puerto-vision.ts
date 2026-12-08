import type { RespuestaLlm } from '../llm/puerto-llm.js';
import type { ImagenDepurada } from './imagen-depurada.js';

/**
 * Puerto hacia un modelo con visión (lectura de etiquetas, fotos de platos).
 *
 * Garantías de diseño:
 * - Solo viaja una `ImagenDepurada` (sin metadatos) y las instrucciones fijas
 *   de la funcionalidad: ningún dato de la persona ni de su historia. La
 *   personalización (toggles, medicación) se aplica después, con reglas
 *   deterministas, del lado de Nexia.
 * - Al proveedor solo viaja `solicitudId` como correlación.
 * - La salida es `unknown`: el dominio la valida con su esquema antes de usarla.
 */
export interface SolicitudVision {
  solicitudId: string;
  instrucciones: string;
  imagen: ImagenDepurada;
  /** JSON Schema de la salida estructurada (sin restricciones numéricas: se validan después). */
  esquemaSalida: Record<string, unknown>;
}

export interface ProveedorVision {
  /** false: las funciones de visión responden 503 sin reservar créditos. */
  readonly configurado: boolean;
  analizar(solicitud: SolicitudVision): Promise<RespuestaLlm<unknown>>;
}

export const PROVEEDOR_VISION = Symbol('PROVEEDOR_VISION');
