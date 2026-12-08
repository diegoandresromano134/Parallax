import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  type CambioTratamiento,
  esquemaCambioTratamiento,
  esquemaFiltroTratamientos,
  esquemaFinalizacion,
  esquemaNuevoTratamiento,
  type NuevoTratamiento,
} from './esquemas-medicacion.js';
import { TratamientosService } from './tratamientos.service.js';

@Controller('historias/:usuarioId/tratamientos')
export class TratamientosController {
  constructor(private readonly tratamientos: TratamientosService) {}

  /** `?estado=vigentes` (por defecto), `finalizados` o `todos`. */
  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroTratamientos }) { estado }: z.infer<typeof esquemaFiltroTratamientos>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.listar(actorId, usuarioId, estado, origen);
  }

  /** 201 `{ tratamiento, alertas }`; 409 `interacciones_sin_confirmar` si hay alertas graves sin confirmar. */
  @Post()
  crear(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoTratamiento }) datos: NuevoTratamiento,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.crear(actorId, usuarioId, datos, origen);
  }

  @Get(':tratamientoId')
  obtener(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tratamientoId', conUuid) tratamientoId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.obtener(actorId, usuarioId, tratamientoId, origen);
  }

  @Patch(':tratamientoId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tratamientoId', conUuid) tratamientoId: string,
    @Body({ schema: esquemaCambioTratamiento }) datos: CambioTratamiento,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.actualizar(actorId, usuarioId, tratamientoId, datos, origen);
  }

  @Post(':tratamientoId/finalizacion')
  @HttpCode(HttpStatus.OK)
  finalizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tratamientoId', conUuid) tratamientoId: string,
    @Body({ schema: esquemaFinalizacion }) datos: z.infer<typeof esquemaFinalizacion>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.finalizar(actorId, usuarioId, tratamientoId, datos, origen);
  }

  @Delete(':tratamientoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tratamientoId', conUuid) tratamientoId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.tratamientos.eliminar(actorId, usuarioId, tratamientoId, origen);
  }

  @Get(':tratamientoId/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('tratamientoId', conUuid) tratamientoId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.tratamientos.historial(actorId, usuarioId, tratamientoId, origen);
  }
}
