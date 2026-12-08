import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  type CambioRegistroBiometrico,
  esquemaCambioRegistro,
  esquemaFiltroRegistros,
  esquemaNuevoRegistro,
  esquemaResumen,
  type FiltroRegistros,
  type FiltroResumen,
  type NuevoRegistroBiometrico,
} from './esquemas-biometria.js';
import { RegistrosBiometricosService } from './registros.service.js';

@Controller('historias/:usuarioId/biometria/registros')
export class RegistrosBiometricosController {
  constructor(private readonly registros: RegistrosBiometricosService) {}

  /** Mediciones de `desde` a `hasta` (hasta 31 días), de la más nueva a la más vieja, con su evaluación. */
  @Get()
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaFiltroRegistros }) filtro: FiltroRegistros,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.listar(actorId, usuarioId, filtro, origen);
  }

  /** Resumen de un tipo en un período de días locales (hasta 90). */
  @Get('resumen')
  resumen(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaResumen }) filtro: FiltroResumen,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.resumen(actorId, usuarioId, filtro, origen);
  }

  /** Carga manual. */
  @Post()
  registrar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaNuevoRegistro }) datos: NuevoRegistroBiometrico,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.registrar(actorId, usuarioId, datos, origen);
  }

  @Get(':registroId')
  obtener(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.obtener(actorId, usuarioId, registroId, origen);
  }

  @Patch(':registroId')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @Body({ schema: esquemaCambioRegistro }) datos: CambioRegistroBiometrico,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.actualizar(actorId, usuarioId, registroId, datos, origen);
  }

  @Delete(':registroId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    await this.registros.eliminar(actorId, usuarioId, registroId, origen);
  }

  /** Versiones de una carga manual y la baja de una medición sincronizada (solo la propia persona o su custodio). */
  @Get(':registroId/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('registroId', conUuid) registroId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.registros.historial(actorId, usuarioId, registroId, origen);
  }
}
