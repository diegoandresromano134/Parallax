import { Body, Controller, Get, Headers, HttpStatus, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { CronicidadService } from './cronicidad.service.js';
import { codigoPatologia, type DatosCronicidad, esquemaCronicidad } from './esquemas-historia.js';

const conCodigo = { schema: codigoPatologia };

@Controller('historias/:usuarioId')
export class CronicidadController {
  constructor(private readonly cronicidad: CronicidadService) {}

  @Get('cronicidad')
  listar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.cronicidad.listar(actorId, usuarioId, origen);
  }

  /** Activa, desactiva o ajusta el toggle de una patología; responde con las reglas recalculadas. */
  @Put('cronicidad/:patologia')
  actualizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('patologia', conCodigo) patologia: string,
    @Body({ schema: esquemaCronicidad }) datos: DatosCronicidad,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.cronicidad.actualizar(actorId, usuarioId, patologia, datos, origen);
  }

  @Get('cronicidad/:patologia/historial')
  historial(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Param('patologia', conCodigo) patologia: string,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.cronicidad.historial(actorId, usuarioId, patologia, origen);
  }

  /**
   * Reglas vigentes del motor. La huella va como ETag: con If-None-Match la
   * respuesta es 304 si nada cambió. La condición se evalúa acá y no con la
   * lógica de Express, que la ignora si el pedido trae Cache-Control: no-cache
   * (fetch lo agrega solo cuando el cliente envía If-None-Match).
   */
  @Get('reglas')
  async reglas(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @OrigenSolicitud() origen: Origen,
    @Headers('if-none-match') siNoCoincide: string | undefined,
    @Res() respuesta: Response,
  ): Promise<void> {
    const reglas = await this.cronicidad.reglas(actorId, usuarioId, origen);
    const etag = `"${reglas.huella}"`;
    respuesta.setHeader('ETag', etag);
    respuesta.setHeader('Cache-Control', 'private, no-cache');
    const conocidas = (siNoCoincide ?? '').split(',').map((valor) => valor.trim().replace(/^W\//, ''));
    if (conocidas.includes(etag) || conocidas.includes('*')) {
      respuesta.status(HttpStatus.NOT_MODIFIED).end();
      return;
    }
    respuesta.json(reglas);
  }
}
