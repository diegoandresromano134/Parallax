import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { esquemaSincronizacion, type PedidoSincronizacion } from './esquemas-biometria.js';
import { SincronizacionService } from './sincronizacion.service.js';

@Controller('historias/:usuarioId/biometria/sincronizaciones')
export class SincronizacionController {
  constructor(private readonly sincronizacion: SincronizacionService) {}

  /** Lote de Apple Salud o Health Connect: muestras nuevas o cambiadas y borradas. Reenviarlo no duplica. */
  @Post()
  @HttpCode(HttpStatus.OK)
  sincronizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaSincronizacion }) pedido: PedidoSincronizacion,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.sincronizacion.sincronizar(actorId, usuarioId, pedido, origen);
  }
}
