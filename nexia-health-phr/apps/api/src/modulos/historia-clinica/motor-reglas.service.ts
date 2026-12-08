import { Injectable } from '@nestjs/common';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { DOCUMENTOS_LEGALES } from '../cuentas/documentos-legales.js';
import type { AccesoPaciente } from './acceso-historia.service.js';
import { evaluarReglas, huella, leerReglas, type Restricciones } from './motor-reglas.js';
import { ValidadorParametros } from './validador-parametros.js';

export interface ReglasPaciente {
  /** Cambia cuando cambia cualquier dato de la respuesta (va también como ETag). */
  huella: string;
  patologiasActivas: { patologia: string; nombre: string; versionReglas: number }[];
  /** Reglas de seguridad: se aplican con todo toggle activo, haya o no consentimiento para IA. */
  restricciones: Restricciones;
  /**
   * Lo que puede ir al contexto del asistente de IA: solo con el
   * consentimiento `procesamiento_ia` vigente, y solo los toggles activos que
   * la persona decidió compartir (`compartirConIa`). Sin notas libres.
   */
  contextoIa: {
    habilitado: boolean;
    patologias: {
      patologia: string;
      nombre: string;
      estadoClinico: string;
      severidad: string | null;
      parametros: Record<string, unknown>;
    }[];
  };
}

/**
 * Reglas vigentes de un paciente, calculadas en el momento a partir de sus
 * toggles: un cambio de toggle se refleja en la respuesta siguiente ("tiempo
 * real"), sin cachés del lado del servidor. Además, cada cambio publica un
 * evento en el outbox para los consumidores asíncronos (módulos D y E).
 *
 * Se calcula con la visibilidad del actor (RLS): quien no ve datos
 * reservados obtiene las reglas sin las patologías reservadas.
 *
 * Lo usan los módulos que aplican reglas: escáner nutricional (D), asistente
 * de IA (E) y laboratorio (F).
 */
@Injectable()
export class MotorReglasService {
  constructor(private readonly validador: ValidadorParametros) {}

  async reglasDe(trx: Trx, acceso: AccesoPaciente): Promise<ReglasPaciente> {
    const toggles = await trx
      .selectFrom('clinica.perfil_cronicidad as pc')
      .innerJoin('clinica.patologias as p', 'p.id', 'pc.patologia_id')
      .select([
        'p.codigo',
        'p.nombre',
        'p.reglas',
        'p.esquema_parametros',
        'p.version_reglas',
        'pc.parametros',
        'pc.compartir_con_ia',
        'pc.estado_clinico',
        'pc.severidad',
      ])
      .where('pc.paciente_id', '=', acceso.pacienteId)
      .where('pc.activo', '=', true)
      .orderBy('p.codigo')
      .execute();

    const activos = toggles.map((t) => ({
      ...t,
      parametros: this.validador.conValoresPorDefecto(
        { codigo: t.codigo, versionReglas: t.version_reglas, esquemaParametros: t.esquema_parametros },
        t.parametros,
      ),
    }));

    const restricciones = evaluarReglas(
      activos.map((t) => ({ patologia: t.codigo, reglas: leerReglas(t.codigo, t.reglas), parametros: t.parametros })),
    );

    const habilitado = await this.consentimientoIaVigente(trx, acceso.usuarioId);
    const contenido = {
      patologiasActivas: activos.map((t) => ({ patologia: t.codigo, nombre: t.nombre, versionReglas: t.version_reglas })),
      restricciones,
      contextoIa: {
        habilitado,
        patologias: habilitado
          ? activos
              .filter((t) => t.compartir_con_ia)
              .map((t) => ({
                patologia: t.codigo,
                nombre: t.nombre,
                estadoClinico: t.estado_clinico,
                severidad: t.severidad,
                parametros: t.parametros,
              }))
          : [],
      },
    };
    return { huella: huella(contenido), ...contenido };
  }

  private async consentimientoIaVigente(trx: Trx, usuarioId: string): Promise<boolean> {
    const fila = await trx
      .selectFrom('identidad.consentimientos')
      .select('id')
      .where('usuario_id', '=', usuarioId)
      .where('tipo', '=', 'procesamiento_ia')
      .where('version', '=', DOCUMENTOS_LEGALES.procesamiento_ia.version)
      .where('revocado_en', 'is', null)
      .executeTakeFirst();
    return fila !== undefined;
  }
}
