import { ServiceUnavailableException } from '@nestjs/common';
import type { ProveedorVision } from './puerto-vision.js';

/**
 * Sin proveedor de IA configurado (desarrollo): la lectura de etiquetas por
 * foto y la estimación de platos responden 503. El análisis determinista
 * (código de barras, lista de ingredientes) sigue funcionando.
 */
export class VisionNoConfigurada implements ProveedorVision {
  readonly configurado = false;

  analizar(): never {
    throw new ServiceUnavailableException({ codigo: 'ia_no_configurada' });
  }
}
