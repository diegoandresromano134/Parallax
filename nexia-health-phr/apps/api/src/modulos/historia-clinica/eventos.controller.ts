import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  type CambioEvento,
  esquemaCambioEvento,
  esquemaFiltroEventos,
  esquemaNuevoEvento,
  type NuevoEvento,
} from './esquemas-historia.js';
import { EventosService } from './eventos.service.js';

@Controller('historias/:usuarioId/eventos')
export class EventosController {
  constructor(private readonly eventos: EventosService) {}

  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroEventos }) filtro: z.infer<typeof esquemaFiltroEventos>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.eventos.listar(actorId, usuarioId, filtro, origen);
  }

  @Post()
  crear(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoEvento }) datos: NuevoEvento,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.eventos.crear(actorId, usuarioId, datos, origen);
  }

  @Get(':eventoId')
  obtener(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('eventoId', conUuid) eventoId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.eventos.obtener(actorId, usuarioId, eventoId, origen);
  }

  @Patch(':eventoId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('eventoId', conUuid) eventoId: string,
    @Body({ schema: esquemaCambioEvento }) datos: CambioEvento,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.eventos.actualizar(actorId, usuarioId, eventoId, datos, origen);
  }

  @Delete(':eventoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('eventoId', conUuid) eventoId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.eventos.eliminar(actorId, usuarioId, eventoId, origen);
  }

  @Get(':eventoId/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('eventoId', conUuid) eventoId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.eventos.historial(actorId, usuarioId, eventoId, origen);
  }
}
