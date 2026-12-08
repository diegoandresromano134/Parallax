import { ServiceUnavailableException } from '@nestjs/common';
import type { AlmacenEstudios } from './puerto-almacen.js';

/** Sin bucket configurado (desarrollo): las operaciones con archivos responden 503. */
export class AlmacenNoConfigurado implements AlmacenEstudios {
  readonly configurado = false;

  private falla(): never {
    throw new ServiceUnavailableException({ codigo: 'almacenamiento_no_configurado' });
  }

  urlDeCarga = async () => this.falla();
  urlDeDescarga = async () => this.falla();
  inspeccionar = async () => this.falla();
  eliminar = async () => this.falla();
}
