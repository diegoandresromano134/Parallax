import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Configuracion } from '../../config/configuracion.js';
import { type Origen, OrigenSolicitud, Publico, UsuarioActual } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { TipoConsentimiento } from '../../nucleo/base-de-datos/tipos-db.js';
import { uuid } from '../../nucleo/validacion/esquemas.js';
import { ConsentimientosService, esquemaConsentimientos } from './consentimientos.service.js';
import { DOCUMENTOS_LEGALES, TIPOS_CONSENTIMIENTO } from './documentos-legales.js';

const esquemaOtorgar = z.object({
  /** Por defecto, la propia persona; si no, un dependiente a cargo. */
  usuarioId: uuid.optional(),
  consentimientos: esquemaConsentimientos.min(1),
});

const esquemaTipo = z.enum(TIPOS_CONSENTIMIENTO as [TipoConsentimiento, ...TipoConsentimiento[]]);
const esquemaSujeto = z.object({ usuarioId: uuid.optional() });

@Controller()
export class ConsentimientosController {
  private readonly urlApp: string;

  constructor(
    private readonly db: ContextoDb,
    private readonly consentimientos: ConsentimientosService,
    config: ConfigService<Configuracion, true>,
  ) {
    this.urlApp = config.get('URL_PUBLICA_APP', { infer: true });
  }

  /** Versiones vigentes de los documentos legales, para mostrarlas antes del registro. */
  @Publico()
  @Get('documentos-legales')
  documentosLegales() {
    return TIPOS_CONSENTIMIENTO.map((tipo) => {
      const documento = DOCUMENTOS_LEGALES[tipo];
      return { tipo, ...documento, url: `${this.urlApp}/legales/${tipo}/${documento.version}` };
    });
  }

  /** Acepta documentos (versiones nuevas o el opcional de IA), propios o de un dependiente. */
  @Post('consentimientos')
  @HttpCode(HttpStatus.NO_CONTENT)
  async otorgar(
    @UsuarioActual() actorId: string,
    @Body({ schema: esquemaOtorgar }) cuerpo: z.infer<typeof esquemaOtorgar>,
    @OrigenSolicitud() origen: Origen,
  ): Promise<void> {
    this.consentimientos.validar(cuerpo.consentimientos, false);
    const usuarioId = cuerpo.usuarioId ?? actorId;
    await this.db.comoUsuario(actorId, async (trx) => {
      await this.consentimientos.exigirRepresentacion(trx, actorId, usuarioId);
      await this.consentimientos.registrar(trx, usuarioId, actorId, cuerpo.consentimientos, origen);
    });
  }

  /** Revoca un consentimiento opcional (hoy: procesamiento por IA). */
  @Delete('consentimientos/:tipo')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revocar(
    @UsuarioActual() actorId: string,
    @Param('tipo', { schema: esquemaTipo }) tipo: TipoConsentimiento,
    @Query({ schema: esquemaSujeto }) consulta: z.infer<typeof esquemaSujeto>,
  ): Promise<void> {
    await this.db.comoUsuario(actorId, (trx) =>
      this.consentimientos.revocar(trx, actorId, consulta.usuarioId ?? actorId, tipo),
    );
  }
}
