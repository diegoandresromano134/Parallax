import { ServiceUnavailableException } from '@nestjs/common';
import type { ProveedorPagos } from './puerto-pagos.js';

/** Sin credenciales (desarrollo): los pagos responden 503 y las notificaciones se rechazan. */
export class PagosNoConfigurados implements ProveedorPagos {
  private falla(): never {
    throw new ServiceUnavailableException({ codigo: 'pagos_no_configurados' });
  }

  crearSuscripcion = async () => this.falla();
  cancelarSuscripcion = async () => this.falla();
  crearPagoUnico = async () => this.falla();
  obtenerSuscripcion = async () => this.falla();
  obtenerCobroSuscripcion = async () => this.falla();
  obtenerPago = async () => this.falla();
  interpretarNotificacion = () => null;
}
