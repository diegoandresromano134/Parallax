import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import {
  type Origen,
  OrigenSolicitud,
  PermitirSinRegistro,
  type Sesion,
  SesionActual,
  UsuarioActual,
} from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  esquemaAceptacion,
  esquemaEmancipacion,
  esquemaNuevaInvitacion,
  InvitacionesService,
} from './invitaciones.service.js';

@Controller()
export class InvitacionesController {
  constructor(private readonly invitaciones: InvitacionesService) {}

  @Post('familias/:familiaId/invitaciones')
  invitar(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Body({ schema: esquemaNuevaInvitacion }) datos: z.infer<typeof esquemaNuevaInvitacion>,
  ) {
    return this.invitaciones.invitar(actorId, familiaId, datos);
  }

  @Get('familias/:familiaId/invitaciones')
  pendientes(@UsuarioActual() actorId: string, @Param('familiaId', conUuid) familiaId: string) {
    return this.invitaciones.pendientesDeFamilia(actorId, familiaId);
  }

  @Delete('familias/:familiaId/invitaciones/:invitacionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revocar(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Param('invitacionId', conUuid) invitacionId: string,
  ): Promise<void> {
    await this.invitaciones.revocar(actorId, familiaId, invitacionId);
  }

  /** Invita a un dependiente a tener su propia cuenta (emancipación). */
  @Post('familias/:familiaId/dependientes/:usuarioId/emancipacion')
  emancipar(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Param('usuarioId', conUuid) dependienteId: string,
    @Body({ schema: esquemaEmancipacion }) datos: z.infer<typeof esquemaEmancipacion>,
  ) {
    return this.invitaciones.emancipar(actorId, familiaId, dependienteId, datos);
  }

  /** Invitaciones dirigidas al email verificado de quien inició sesión (tenga cuenta o no). */
  @PermitirSinRegistro()
  @Get('invitaciones/recibidas')
  recibidas(@SesionActual() sesion: Sesion) {
    return this.invitaciones.recibidas(sesion);
  }

  @PermitirSinRegistro()
  @Post('invitaciones/aceptar')
  @HttpCode(HttpStatus.OK)
  aceptar(
    @SesionActual() sesion: Sesion,
    @Body({ schema: esquemaAceptacion }) datos: z.infer<typeof esquemaAceptacion>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.invitaciones.aceptar(sesion, datos, origen);
  }

  @PermitirSinRegistro()
  @Post('invitaciones/:invitacionId/rechazar')
  @HttpCode(HttpStatus.NO_CONTENT)
  async rechazar(@SesionActual() sesion: Sesion, @Param('invitacionId', conUuid) invitacionId: string): Promise<void> {
    await this.invitaciones.rechazar(sesion, invitacionId);
  }
}
