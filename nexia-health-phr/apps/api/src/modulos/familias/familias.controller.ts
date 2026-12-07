import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import {
  esquemaEdicionDependiente,
  esquemaEdicionIntegrante,
  esquemaNuevaFamilia,
  esquemaNuevoDependiente,
  esquemaTitularidad,
  FamiliasService,
} from './familias.service.js';

@Controller('familias')
export class FamiliasController {
  constructor(private readonly familias: FamiliasService) {}

  @Post()
  crear(
    @UsuarioActual() usuarioId: string,
    @Body({ schema: esquemaNuevaFamilia }) datos: z.infer<typeof esquemaNuevaFamilia>,
  ) {
    return this.familias.crear(usuarioId, datos);
  }

  @Get(':familiaId')
  detalle(@UsuarioActual() usuarioId: string, @Param('familiaId', conUuid) familiaId: string) {
    return this.familias.detalle(usuarioId, familiaId);
  }

  @Post(':familiaId/dependientes')
  agregarDependiente(
    @UsuarioActual() usuarioId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Body({ schema: esquemaNuevoDependiente }) datos: z.infer<typeof esquemaNuevoDependiente>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.familias.agregarDependiente(usuarioId, familiaId, datos, origen);
  }

  @Patch(':familiaId/dependientes/:usuarioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async editarDependiente(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Param('usuarioId', conUuid) dependienteId: string,
    @Body({ schema: esquemaEdicionDependiente }) cambios: z.infer<typeof esquemaEdicionDependiente>,
  ): Promise<void> {
    await this.familias.editarDependiente(actorId, familiaId, dependienteId, cambios);
  }

  @Patch(':familiaId/integrantes/:usuarioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async editarIntegrante(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Param('usuarioId', conUuid) integranteId: string,
    @Body({ schema: esquemaEdicionIntegrante }) cambios: z.infer<typeof esquemaEdicionIntegrante>,
  ): Promise<void> {
    await this.familias.editarIntegrante(actorId, familiaId, integranteId, cambios);
  }

  /** Quita a un integrante con cuenta propia; con el propio id, es salir de la familia. */
  @Delete(':familiaId/integrantes/:usuarioId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitarIntegrante(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Param('usuarioId', conUuid) integranteId: string,
  ): Promise<void> {
    await this.familias.quitarIntegrante(actorId, familiaId, integranteId);
  }

  @Post(':familiaId/titularidad')
  @HttpCode(HttpStatus.NO_CONTENT)
  async transferirTitularidad(
    @UsuarioActual() actorId: string,
    @Param('familiaId', conUuid) familiaId: string,
    @Body({ schema: esquemaTitularidad }) cuerpo: z.infer<typeof esquemaTitularidad>,
  ): Promise<void> {
    await this.familias.transferirTitularidad(actorId, familiaId, cuerpo.usuarioId);
  }
}
