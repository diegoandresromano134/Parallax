import { Controller, Get, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import { conUuid } from '../../nucleo/validacion/esquemas.js';
import { esquemaBusquedaMedicamentos, esquemaBusquedaPrincipios } from './esquemas-medicacion.js';
import { VademecumService } from './vademecum.service.js';

@Controller('vademecum')
export class VademecumController {
  constructor(private readonly vademecum: VademecumService) {}

  /** `?q=` (nombre comercial o principio activo) o `?gtin=` (código de barras). */
  @Get('medicamentos')
  buscar(@Query({ schema: esquemaBusquedaMedicamentos }) filtro: z.infer<typeof esquemaBusquedaMedicamentos>) {
    return filtro.gtin !== undefined
      ? this.vademecum.buscarPorGtin(filtro.gtin)
      : this.vademecum.buscarPorNombre(filtro.q!, filtro.limite);
  }

  @Get('medicamentos/:medicamentoId')
  obtener(@Param('medicamentoId', conUuid) medicamentoId: string) {
    return this.vademecum.obtener(medicamentoId);
  }

  @Get('principios')
  principios(@Query({ schema: esquemaBusquedaPrincipios }) { q, limite }: z.infer<typeof esquemaBusquedaPrincipios>) {
    return this.vademecum.buscarPrincipios(q, limite);
  }
}
