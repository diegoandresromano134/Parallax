import { ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { TipoConsentimiento } from '../../nucleo/base-de-datos/tipos-db.js';
import { DOCUMENTOS_LEGALES, TIPOS_CONSENTIMIENTO, TIPOS_OBLIGATORIOS } from './documentos-legales.js';

/** Documentos aceptados en el cliente: tipo y versión que se le mostró a la persona. */
export const esquemaConsentimientos = z
  .array(
    z.object({
      tipo: z.enum(TIPOS_CONSENTIMIENTO as [TipoConsentimiento, ...TipoConsentimiento[]]),
      version: z.string().max(10),
    }),
  )
  .max(TIPOS_CONSENTIMIENTO.length * 2);

export type ConsentimientosAceptados = z.infer<typeof esquemaConsentimientos>;

export interface ConsentimientoPendiente {
  tipo: TipoConsentimiento;
  titulo: string;
  version: string;
  obligatorio: boolean;
}

@Injectable()
export class ConsentimientosService {
  /**
   * Cada documento aceptado debe ser la versión vigente; con `exigirObligatorios`
   * (alta de una persona) tienen que estar todos los obligatorios.
   */
  validar(aceptados: ConsentimientosAceptados, exigirObligatorios: boolean): void {
    const desactualizados = aceptados
      .filter(({ tipo, version }) => DOCUMENTOS_LEGALES[tipo].version !== version)
      .map(({ tipo }) => tipo);
    if (desactualizados.length > 0) {
      throw new UnprocessableEntityException({ codigo: 'version_desactualizada', tipos: desactualizados });
    }
    if (exigirObligatorios) {
      const faltantes = TIPOS_OBLIGATORIOS.filter((tipo) => !aceptados.some((a) => a.tipo === tipo));
      if (faltantes.length > 0) {
        throw new UnprocessableEntityException({ codigo: 'consentimientos_faltantes', tipos: faltantes });
      }
    }
  }

  /**
   * Registra los consentimientos (idempotente). `otorgadoPor` es la propia
   * persona o su custodio: la base rechaza a cualquier otro (NX403).
   */
  async registrar(
    trx: Trx,
    usuarioId: string,
    otorgadoPor: string,
    aceptados: ConsentimientosAceptados,
    origen: Origen,
  ): Promise<void> {
    if (aceptados.length === 0) {
      return;
    }
    await trx
      .insertInto('identidad.consentimientos')
      .values(
        aceptados.map(({ tipo, version }) => ({
          usuario_id: usuarioId,
          otorgado_por_usuario_id: otorgadoPor,
          tipo,
          version,
          ip: origen.ip,
          agente_usuario: origen.agenteUsuario,
        })),
      )
      .onConflict((oc) => oc.columns(['usuario_id', 'tipo', 'version']).where('revocado_en', 'is', null).doNothing())
      .execute();
  }

  /** Documentos cuya versión vigente la persona todavía no aceptó. */
  async pendientes(trx: Trx, usuarioId: string): Promise<ConsentimientoPendiente[]> {
    const vigentes = await trx
      .selectFrom('identidad.consentimientos')
      .select(['tipo', 'version'])
      .where('usuario_id', '=', usuarioId)
      .where('revocado_en', 'is', null)
      .execute();

    return TIPOS_CONSENTIMIENTO.filter(
      (tipo) => !vigentes.some((v) => v.tipo === tipo && v.version === DOCUMENTOS_LEGALES[tipo].version),
    ).map((tipo) => ({ tipo, ...DOCUMENTOS_LEGALES[tipo] }));
  }

  /** Solo la propia persona o su custodio pueden actuar sobre sus consentimientos. */
  async exigirRepresentacion(trx: Trx, actorId: string, usuarioId: string): Promise<void> {
    if (actorId === usuarioId) {
      return;
    }
    const { rows } = await sql<{ es: boolean }>`
      select identidad.es_custodio(${actorId}::uuid, ${usuarioId}::uuid) as es`.execute(trx);
    if (!rows[0]?.es) {
      throw new ForbiddenException({ codigo: 'sin_representacion' });
    }
  }

  /**
   * Revoca un consentimiento opcional. Los obligatorios no se revocan sueltos:
   * retirarlos equivale a pedir la baja de la cuenta.
   */
  async revocar(trx: Trx, actorId: string, usuarioId: string, tipo: TipoConsentimiento): Promise<void> {
    if (DOCUMENTOS_LEGALES[tipo].obligatorio) {
      throw new UnprocessableEntityException({ codigo: 'consentimiento_obligatorio' });
    }
    await this.exigirRepresentacion(trx, actorId, usuarioId);
    await trx
      .updateTable('identidad.consentimientos')
      .set({ revocado_en: sql`now()` })
      .where('usuario_id', '=', usuarioId)
      .where('tipo', '=', tipo)
      .where('revocado_en', 'is', null)
      .execute();
  }
}
