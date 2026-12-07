import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  type Origen,
  OrigenSolicitud,
  PermitirSinRegistro,
  type Sesion,
  SesionActual,
  UsuarioActual,
} from '../../nucleo/autenticacion/decoradores.js';
import { CuentasService, type DatosRegistro, esquemaRegistro } from './cuentas.service.js';

@Controller()
export class CuentasController {
  constructor(private readonly cuentas: CuentasService) {}

  /** Alta de la cuenta propia tras autenticarse en el IdP (email verificado). */
  @PermitirSinRegistro()
  @Post('registro')
  registrar(
    @SesionActual() sesion: Sesion,
    @Body({ schema: esquemaRegistro }) datos: DatosRegistro,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.cuentas.registrar(sesion, datos, origen);
  }

  /** Perfil, familias con su suscripción y créditos, y documentos pendientes de aceptar. */
  @Get('cuentas/yo')
  yo(@UsuarioActual() usuarioId: string) {
    return this.cuentas.perfil(usuarioId);
  }
}
