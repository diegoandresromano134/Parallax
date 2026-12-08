import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { DispositivosService } from './dispositivos.service.js';
import {
  type CambioDispositivo,
  esquemaCambioDispositivo,
  esquemaLecturas,
  esquemaNuevoDispositivo,
  type NuevoDispositivo,
  type PedidoLecturas,
} from './esquemas-biometria.js';

@Controller('historias/:usuarioId/biometria/dispositivos')
export class DispositivosController {
  constructor(private readonly dispositivos: DispositivosService) {}

  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.dispositivos.listar(actorId, usuarioId, origen);
  }

  /** Vincula un equipo Bluetooth (después de emparejarlo en el teléfono). */
  @Post()
  registrar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoDispositivo }) datos: NuevoDispositivo,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.dispositivos.registrar(actorId, usuarioId, datos, origen);
  }

  @Patch(':dispositivoId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('dispositivoId', conUuid) dispositivoId: string,
    @Body({ schema: esquemaCambioDispositivo }) datos: CambioDispositivo,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.dispositivos.actualizar(actorId, usuarioId, dispositivoId, datos, origen);
  }

  @Delete(':dispositivoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async desvincular(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('dispositivoId', conUuid) dispositivoId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.dispositivos.desvincular(actorId, usuarioId, dispositivoId, origen);
  }

  /** Bytes que el equipo mandó en cada notificación o indicación, para decodificar y guardar. */
  @Post(':dispositivoId/lecturas')
  @HttpCode(HttpStatus.OK)
  recibirLecturas(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('dispositivoId', conUuid) dispositivoId: string,
    @Body({ schema: esquemaLecturas }) pedido: PedidoLecturas,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.dispositivos.recibirLecturas(actorId, usuarioId, dispositivoId, pedido, origen);
  }
}
