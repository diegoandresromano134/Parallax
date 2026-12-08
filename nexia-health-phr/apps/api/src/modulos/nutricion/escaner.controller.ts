import { Body, Controller, HttpCode, HttpStatus, Param, Post, Query, UploadedFile } from '@nestjs/common';
import type { z } from 'zod';
import { type Origen, OrigenSolicitud, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { EscanerService } from './escaner.service.js';
import { esquemaAnalisis, esquemaLecturaEtiquetaQuery, type PedidoAnalisis } from './esquemas-nutricion.js';
import { type ArchivoSubido, exigirFoto, RecibirFoto } from './foto.js';

/** Escáneres personalizados con las reglas de la persona (toggles y medicación). */
@Controller('historias/:usuarioId/nutricion')
export class EscanerController {
  constructor(private readonly escaner: EscanerService) {}

  /**
   * Sin IA ni créditos: producto de la base (`gtin` o `productoId`) o una
   * ficha cargada a mano (`ficha`). Responde el veredicto y sus motivos.
   */
  @Post('analisis')
  @HttpCode(HttpStatus.OK)
  async analizar(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Body({ schema: esquemaAnalisis }) pedido: PedidoAnalisis,
    @OrigenSolicitud() origen: Origen,
  ) {
    if ('ficha' in pedido) {
      return { producto: null, analisis: await this.escaner.analizarFicha(actorId, usuarioId, pedido.ficha, origen) };
    }
    return this.escaner.analizarProducto(actorId, usuarioId, pedido, origen);
  }

  /**
   * Foto de la etiqueta (multipart, campo `imagen`; JPEG, PNG o WebP). Con IA:
   * consume créditos. `gtin`: el código que escaneó la app, si lo hay.
   */
  @Post('etiquetas')
  @HttpCode(HttpStatus.OK)
  @RecibirFoto()
  leerEtiqueta(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @Query({ schema: esquemaLecturaEtiquetaQuery }) query: z.output<typeof esquemaLecturaEtiquetaQuery>,
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.escaner.leerEtiqueta(actorId, usuarioId, exigirFoto(archivo), query.gtin ?? null, origen);
  }

  /** Foto de un plato (multipart, campo `imagen`). Con IA: consume créditos. */
  @Post('platos')
  @HttpCode(HttpStatus.OK)
  @RecibirFoto()
  estimarPlato(
    @UsuarioActual() actorId: string,
    @Param('usuarioId', conUuid) usuarioId: string,
    @UploadedFile() archivo: ArchivoSubido | undefined,
    @OrigenSolicitud() origen: Origen,
  ) {
    return this.escaner.estimarPlato(actorId, usuarioId, exigirFoto(archivo), origen);
  }
}
