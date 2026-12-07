import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { esquemaNuevoPermiso, PermisosService } from './permisos.service.js';

@Controller('permisos')
export class PermisosController {
  constructor(private readonly permisos: PermisosService) {}

  @Post()
  otorgar(
    @UsuarioActual() actorId: string,
    @Body({ schema: esquemaNuevoPermiso }) datos: z.infer<typeof esquemaNuevoPermiso>,
  ) {
    return this.permisos.otorgar(actorId, datos);
  }

  @Get()
  listar(@UsuarioActual() actorId: string) {
    return this.permisos.listar(actorId);
  }

  @Delete(':permisoId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revocar(@UsuarioActual() actorId: string, @Param('permisoId', conUuid) permisoId: string): Promise<void> {
    await this.permisos.revocar(actorId, permisoId);
  }
}
