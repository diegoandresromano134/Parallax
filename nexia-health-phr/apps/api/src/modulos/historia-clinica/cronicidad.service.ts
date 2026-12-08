import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';
import { AccesoHistoria, exigirEscrituraReservados } from './acceso-historia.service.js';
import type { DatosCronicidad } from './esquemas-historia.js';
import { MotorReglasService } from './motor-reglas.service.js';
import { ValidadorParametros } from './validador-parametros.js';

const COLUMNAS_CRONICIDAD = [
  'p.codigo as patologia',
  'p.nombre',
  'p.categoria',
  'pc.activo',
  'pc.estado_clinico as estadoClinico',
  'pc.severidad',
  'pc.fecha_diagnostico as fechaDiagnostico',
  'pc.parametros',
  'pc.es_reservado as esReservado',
  'pc.compartir_con_ia as compartirConIa',
  'pc.origen',
  'pc.confirmado_en as confirmadoEn',
  'pc.notas',
  'pc.version',
  'pc.toggle_cambiado_en as toggleCambiadoEn',
  'pc.actualizado_en as actualizadoEn',
] as const;

/**
 * Perfil de cronicidad: los toggles de patologías de cada persona. Activar o
 * desactivar uno cambia las reglas del motor en la misma respuesta.
 */
@Injectable()
export class CronicidadService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly motor: MotorReglasService,
    private readonly validador: ValidadorParametros,
  ) {}

  listar(actorId: string, usuarioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'cronicidad' } },
      (trx, acceso) => this.consultar(trx, acceso.pacienteId).orderBy('p.codigo').execute(),
    );
  }

  reglas(actorId: string, usuarioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'reglas' } },
      (trx, acceso) => this.motor.reglasDe(trx, acceso),
    );
  }

  /**
   * Crea o modifica el toggle de una patología (solo cambian los campos
   * enviados). Devuelve el toggle y las reglas ya recalculadas.
   */
  actualizar(actorId: string, usuarioId: string, codigo: string, datos: DatosCronicidad, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.escritura', escritura: true, origen, detalle: { recurso: 'cronicidad', patologia: codigo } },
      async (trx, acceso) => {
        const patologia = await trx
          .selectFrom('clinica.patologias')
          .select(['id', 'codigo', 'activa', 'es_sensible', 'esquema_parametros', 'version_reglas'])
          .where('codigo', '=', codigo)
          .executeTakeFirst();
        if (!patologia) {
          throw new NotFoundException({ codigo: 'patologia_no_encontrada' });
        }
        const esquema = {
          codigo: patologia.codigo,
          versionReglas: patologia.version_reglas,
          esquemaParametros: patologia.esquema_parametros,
        };

        const actual = await trx
          .selectFrom('clinica.perfil_cronicidad')
          .selectAll()
          .where('paciente_id', '=', acceso.pacienteId)
          .where('patologia_id', '=', patologia.id)
          .forUpdate()
          .executeTakeFirst();

        if (datos.version !== undefined && datos.version !== actual?.version) {
          throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual?.version ?? null });
        }

        if (!actual) {
          if (!patologia.activa) {
            throw new UnprocessableEntityException({ codigo: 'patologia_dada_de_baja' });
          }
          const esReservado = datos.esReservado ?? patologia.es_sensible;
          exigirEscrituraReservados(acceso, esReservado);
          const activo = datos.activo ?? true;
          const estadoClinico = datos.estadoClinico ?? 'confirmada';
          exigirCoherencia(activo, estadoClinico);
          await trx
            .insertInto('clinica.perfil_cronicidad')
            .values({
              paciente_id: acceso.pacienteId,
              patologia_id: patologia.id,
              activo,
              estado_clinico: estadoClinico,
              severidad: datos.severidad ?? null,
              fecha_diagnostico: datos.fechaDiagnostico ?? null,
              parametros: comoJson(this.validador.validar(esquema, datos.parametros ?? {})),
              es_reservado: esReservado,
              // Las patologías sensibles no entran al contexto de la IA sin una decisión expresa.
              compartir_con_ia: datos.compartirConIa ?? !patologia.es_sensible,
              notas: datos.notas ?? null,
            })
            .execute();
        } else {
          exigirEscrituraReservados(acceso, actual.es_reservado || datos.esReservado === true);
          const activo = datos.activo ?? actual.activo;
          const estadoClinico = datos.estadoClinico ?? actual.estado_clinico;
          exigirCoherencia(activo, estadoClinico);
          await trx
            .updateTable('clinica.perfil_cronicidad')
            .set({
              activo,
              estado_clinico: estadoClinico,
              ...(datos.severidad !== undefined && { severidad: datos.severidad }),
              ...(datos.fechaDiagnostico !== undefined && { fecha_diagnostico: datos.fechaDiagnostico }),
              ...(datos.parametros !== undefined && { parametros: comoJson(this.validador.validar(esquema, datos.parametros)) }),
              ...(datos.esReservado !== undefined && { es_reservado: datos.esReservado }),
              ...(datos.compartirConIa !== undefined && { compartir_con_ia: datos.compartirConIa }),
              ...(datos.notas !== undefined && { notas: datos.notas }),
              // Activarlo a mano es la confirmación humana de un dato sugerido por el laboratorio.
              ...(activo && actual.origen === 'inferido_laboratorio' && !actual.confirmado_en && { confirmado_en: sql<Date>`now()` }),
            })
            .where('id', '=', actual.id)
            .execute();
        }

        const cronicidad = await this.consultar(trx, acceso.pacienteId)
          .where('p.id', '=', patologia.id)
          .executeTakeFirstOrThrow();
        return { cronicidad, reglas: await this.motor.reglasDe(trx, acceso) };
      },
    );
  }

  /** Línea de tiempo del toggle (solo con control pleno). */
  historial(actorId: string, usuarioId: string, codigo: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', controlPleno: true, origen, detalle: { recurso: 'cronicidad.historial', patologia: codigo } },
      async (trx, acceso) => {
        const filas = await trx
          .selectFrom('clinica.perfil_cronicidad_historial as h')
          .innerJoin('clinica.perfil_cronicidad as pc', 'pc.id', 'h.perfil_cronicidad_id')
          .innerJoin('clinica.patologias as p', 'p.id', 'pc.patologia_id')
          .leftJoin('identidad.usuarios as u', 'u.id', 'h.actor_usuario_id')
          .select([
            'h.version',
            'h.operacion',
            'h.activo',
            'h.estado_clinico as estadoClinico',
            'h.instantanea',
            'h.registrado_en as registradoEn',
            'u.id as actorId',
            'u.nombre as actorNombre',
            'u.apellido as actorApellido',
          ])
          .where('h.paciente_id', '=', acceso.pacienteId)
          .where('p.codigo', '=', codigo)
          .orderBy('h.version', 'desc')
          .execute();
        return filas.map(({ instantanea, actorId: id, actorNombre, actorApellido, operacion, ...resto }) => {
          const datos = instantanea as Record<string, unknown>;
          return {
            ...resto,
            operacion: operacion === 'I' ? 'alta' : 'modificacion',
            parametros: datos['parametros'] ?? {},
            esReservado: datos['es_reservado'],
            compartirConIa: datos['compartir_con_ia'],
            actor: id ? { usuarioId: id, nombre: actorNombre, apellido: actorApellido } : null,
          };
        });
      },
    );
  }

  private consultar(trx: Trx, pacienteId: string) {
    return trx
      .selectFrom('clinica.perfil_cronicidad as pc')
      .innerJoin('clinica.patologias as p', 'p.id', 'pc.patologia_id')
      .select(COLUMNAS_CRONICIDAD)
      .where('pc.paciente_id', '=', pacienteId);
  }
}

function exigirCoherencia(activo: boolean, estadoClinico: string): void {
  if (estadoClinico === 'resuelta' && activo) {
    throw new UnprocessableEntityException({ codigo: 'resuelta_requiere_inactivo' });
  }
}
