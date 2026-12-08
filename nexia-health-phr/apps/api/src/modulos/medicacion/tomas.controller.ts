import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  type CambioToma,
  esquemaCambioToma,
  esquemaFiltroTomas,
  esquemaNuevaToma,
  esquemaVentanaAdherencia,
  esquemaVentanaAgenda,
  type NuevaToma,
} from './esquemas-medicacion.js';
import { TomasService } from './tomas.service.js';

@Controller('historias/:usuarioId')
export class TomasController {
  constructor(private readonly tomas: TomasService) {}

  /** Horarios de `desde` a `hasta` (hasta 31 días): la app programa con ellos las alarmas locales. */
  @Get('agenda')
  agenda(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaVentanaAgenda }) ventana: z.infer<typeof esquemaVentanaAgenda>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tomas.agenda(actorId, usuarioId, ventana, origen);
  }

  @Get('tomas')
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroTomas }) filtro: z.infer<typeof esquemaFiltroTomas>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tomas.listar(actorId, usuarioId, filtro, origen);
  }

  /** 201 con la toma nueva; 200 si esa misma respuesta ya estaba registrada (reintento). */
  @Post('tomas')
  async registrar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevaToma }) datos: NuevaToma,
    @OrigenSolicitud() origen: Origen,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const { creada, toma, advertencias } = await this.tomas.registrar(actorId, usuarioId, datos, origen);
    respuesta.status(creada ? HttpStatus.CREATED : HttpStatus.OK);
    return { toma, advertencias };
  }

  @Patch('tomas/:tomaId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tomaId', conUuid) tomaId: string,
    @Body({ schema: esquemaCambioToma }) datos: CambioToma,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tomas.actualizar(actorId, usuarioId, tomaId, datos, origen);
  }

  @Delete('tomas/:tomaId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tomaId', conUuid) tomaId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.tomas.eliminar(actorId, usuarioId, tomaId, origen);
  }

  /** Adherencia de `desde` a `hasta` (hasta 366 días), por tratamiento y total. */
  @Get('adherencia')
  adherencia(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaVentanaAdherencia }) ventana: z.infer<typeof esquemaVentanaAdherencia>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tomas.adherencia(actorId, usuarioId, ventana, origen);
  }
}
