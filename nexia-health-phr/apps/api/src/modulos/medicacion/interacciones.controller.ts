import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { esquemaVerificacion, type Verificacion } from './esquemas-medicacion.js';
import { InteraccionesService } from './interacciones.service.js';

@Controller('historias/:usuarioId/interacciones')
export class InteraccionesController {
  constructor(private readonly interacciones: InteraccionesService) {}

  /** Alertas de la medicación vigente. */
  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.interacciones.listar(actorId, usuarioId, origen);
  }

  /** Verifica un medicamento antes de agregarlo (no registra nada). */
  @Post('verificacion')
  @HttpCode(HttpStatus.OK)
  verificar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaVerificacion }) datos: Verificacion,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.interacciones.verificar(actorId, usuarioId, datos, origen);
  }
}
