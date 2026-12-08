import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { DiarioService } from './diario.service.js';
import {
  type CambioRegistro,
  esquemaCambioRegistro,
  esquemaFiltroDiario,
  esquemaNuevoRegistro,
  esquemaResumenDiario,
  type NuevoRegistro,
} from './esquemas-nutricion.js';

@Controller('historias/:usuarioId/diario-nutricional')
export class DiarioController {
  constructor(private readonly diario: DiarioService) {}

  /** Registros de `desde` a `hasta` (días en la zona horaria indicada; hasta 31). */
  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroDiario }) filtro: z.output<typeof esquemaFiltroDiario>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.listar(actorId, usuarioId, filtro, origen);
  }

  /** Totales del día frente a los límites diarios y nutrientes vigilados. */
  @Get('resumen')
  resumen(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaResumenDiario }) filtro: z.output<typeof esquemaResumenDiario>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.resumen(actorId, usuarioId, filtro, origen);
  }

  @Post()
  registrar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoRegistro }) datos: NuevoRegistro,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.registrar(actorId, usuarioId, datos, origen);
  }

  @Get(':registroId')
  obtener(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.obtener(actorId, usuarioId, registroId, origen);
  }

  @Patch(':registroId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @Body({ schema: esquemaCambioRegistro }) datos: CambioRegistro,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.actualizar(actorId, usuarioId, registroId, datos, origen);
  }

  @Delete(':registroId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.diario.eliminar(actorId, usuarioId, registroId, origen);
  }

  /** Versiones del registro (solo la propia persona o su custodio). */
  @Get(':registroId/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.diario.historial(actorId, usuarioId, registroId, origen);
  }
}
