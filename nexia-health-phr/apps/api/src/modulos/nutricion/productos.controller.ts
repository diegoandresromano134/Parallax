import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { ComunidadService } from './comunidad.service.js';
import {
  esquemaBusquedaProductos,
  esquemaConfirmacion,
  esquemaFiltroPropuestas,
  esquemaPropuesta,
  esquemaVoto,
} from './esquemas-nutricion.js';
import { ProductosService } from './productos.service.js';

/**
 * Base nutricional comunitaria: búsqueda de alimentos envasados, propuestas,
 * votos y confirmaciones. No contiene datos de salud: no pasa por la historia
 * clínica, pero requiere sesión (cada aporte queda a nombre de quien lo hace).
 */
@Controller('nutricion')
export class ProductosController {
  constructor(
    private readonly productos: ProductosService,
    private readonly comunidad: ComunidadService,
  ) {}

  /** Por código de barras (`gtin`) o por nombre o marca (`q`). */
  @Get('productos')
  async buscar(@Query({ schema: esquemaBusquedaProductos }) filtro: z.output<typeof esquemaBusquedaProductos>) {
    if (filtro.gtin) {
      const producto = await this.productos.porGtin(filtro.gtin);
      return producto ? [producto] : [];
    }
    return this.productos.buscar(filtro.q!, filtro.limite);
  }

  @Get('productos/:productoId')
  obtener(@Param('productoId', conUuid) productoId: string) {
    return this.productos.obtener(productoId);
  }

  /** "Mi envase dice lo mismo": suma una confirmación a esa versión de la ficha. */
  @Post('productos/:productoId/confirmaciones')
  confirmar(
    @UsuarioActual() actorId: string,
    @Param('productoId', conUuid) productoId: string,
    @Body({ schema: esquemaConfirmacion }) datos: z.output<typeof esquemaConfirmacion>,
  ) {
    return this.comunidad.confirmar(actorId, productoId, datos.version);
  }

  /** Alta o corrección de una ficha; si coincide con la vigente, cuenta como confirmación. */
  @Post('propuestas')
  proponer(@UsuarioActual() actorId: string, @Body({ schema: esquemaPropuesta }) datos: z.output<typeof esquemaPropuesta>) {
    return this.comunidad.proponer(actorId, datos.gtin, datos.ficha);
  }

  /** Propuestas pendientes de otras personas, para revisar y votar. */
  @Get('propuestas')
  pendientes(
    @UsuarioActual() actorId: string,
    @Query({ schema: esquemaFiltroPropuestas }) filtro: z.output<typeof esquemaFiltroPropuestas>,
  ) {
    return this.comunidad.pendientes(actorId, filtro);
  }

  @Post('propuestas/:propuestaId/votos')
  votar(
    @UsuarioActual() actorId: string,
    @Param('propuestaId', conUuid) propuestaId: string,
    @Body({ schema: esquemaVoto }) datos: z.output<typeof esquemaVoto>,
  ) {
    return this.comunidad.votar(actorId, propuestaId, datos.aFavor);
  }
}
