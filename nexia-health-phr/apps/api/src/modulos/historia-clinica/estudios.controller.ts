import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  type CambioEstudio,
  esquemaCambioEstudio,
  esquemaDescarga,
  esquemaFiltroEstudios,
  esquemaNuevoEstudio,
  type NuevoEstudio,
} from './esquemas-historia.js';
import { EstudiosService } from './estudios.service.js';

@Controller('historias/:usuarioId/estudios')
export class EstudiosController {
  constructor(private readonly estudios: EstudiosService) {}

  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroEstudios }) filtro: z.infer<typeof esquemaFiltroEstudios>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.listar(actorId, usuarioId, filtro, origen);
  }

  /** Registra el estudio y devuelve la URL firmada para subir el archivo. */
  @Post()
  iniciarCarga(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoEstudio }) datos: NuevoEstudio,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.iniciarCarga(actorId, usuarioId, datos, origen);
  }

  @Get(':estudioId')
  obtener(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.obtener(actorId, usuarioId, estudioId, origen);
  }

  /** Verifica el archivo subido y deja el estudio disponible. */
  @Post(':estudioId/confirmacion')
  @HttpCode(HttpStatus.OK)
  confirmar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.confirmarCarga(actorId, usuarioId, estudioId, origen);
  }

  /** URL firmada de descarga, válida por pocos minutos. */
  @Get(':estudioId/descarga')
  descargar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @Query({ schema: esquemaDescarga }) { disposicion }: z.infer<typeof esquemaDescarga>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.descargar(actorId, usuarioId, estudioId, disposicion, origen);
  }

  @Patch(':estudioId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @Body({ schema: esquemaCambioEstudio }) datos: CambioEstudio,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.actualizar(actorId, usuarioId, estudioId, datos, origen);
  }

  @Delete(':estudioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.estudios.eliminar(actorId, usuarioId, estudioId, origen);
  }

  @Get(':estudioId/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('estudioId', conUuid) estudioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.estudios.historial(actorId, usuarioId, estudioId, origen);
  }
}
