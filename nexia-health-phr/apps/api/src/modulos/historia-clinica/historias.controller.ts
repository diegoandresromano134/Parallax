import { Controller, Get, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, Publico, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { esquemaLimite } from './esquemas-historia.js';
import { HistoriasService } from './historias.service.js';

@Controller()
export class HistoriasController {
  constructor(private readonly historias: HistoriasService) {}

  /** Catálogo de patologías con su esquema de parámetros y sus reglas (público). */
  @Publico()
  @Get('patologias')
  patologias() {
    return this.historias.catalogoPatologias();
  }

  @Get('historias')
  accesibles(@UsuarioActual() actorId: string) {
    return this.historias.accesibles(actorId);
  }

  @Get('historias/:usuarioId')
  resumen(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.historias.resumen(actorId, usuarioId, origen);
  }

  @Get('historias/:usuarioId/accesos')
  accesos(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaLimite }) { limite }: z.infer<typeof esquemaLimite>,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.historias.accesos(actorId, usuarioId, limite, origen);
  }
}
