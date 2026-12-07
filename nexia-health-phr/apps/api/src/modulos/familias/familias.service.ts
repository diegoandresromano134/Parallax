import { ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { nombrePropio, parentesco, uuid } from '../../nucleo/validacion/esquemas.js';
import { ConsentimientosService, esquemaConsentimientos } from '../cuentas/consentimientos.service.js';
import { CuentasService, esquemaPersona } from '../cuentas/cuentas.service.js';
import { SuscripcionesService } from '../facturacion/suscripciones.service.js';
import { ADMINISTRADORES, CON_CUENTA_PROPIA, exigirRol, integranteActivo } from './autorizacion-familia.js';

export const esquemaNuevaFamilia = z.object({
  nombre: z.string().trim().min(1).max(120),
  plan: z.string().regex(/^[a-z0-9_]{1,40}$/),
});

export const esquemaNuevoDependiente = esquemaPersona.extend({
  parentesco,
  /** El custodio acepta los documentos en representación del dependiente. */
  consentimientos: esquemaConsentimientos,
});

export const esquemaEdicionDependiente = z
  .object({
    nombre: nombrePropio,
    apellido: nombrePropio,
    fechaNacimiento: esquemaPersona.shape.fechaNacimiento,
    parentesco,
  })
  .partial()
  .refine((cambios) => Object.keys(cambios).length > 0, 'sin cambios');

export const esquemaEdicionIntegrante = z
  .object({ rol: z.enum(['co_admin', 'miembro']), parentesco: parentesco.nullable() })
  .partial()
  .refine((cambios) => Object.keys(cambios).length > 0, 'sin cambios');

export const esquemaTitularidad = z.object({ usuarioId: uuid });

/**
 * Módulo A · Nodo familiar. La base garantiza los invariantes (un titular,
 * mayoría de edad, límites del plan, coherencia rol/tipo de cuenta); aquí se
 * decide quién puede pedir cada cambio.
 */
@Injectable()
export class FamiliasService {
  constructor(
    private readonly db: ContextoDb,
    private readonly cuentas: CuentasService,
    private readonly consentimientos: ConsentimientosService,
    private readonly suscripciones: SuscripcionesService,
  ) {}

  /** Crea la familia con quien la pide como titular y arranca la suscripción (prueba). */
  async crear(usuarioId: string, datos: z.infer<typeof esquemaNuevaFamilia>) {
    const familiaId = await this.db.comoUsuario(usuarioId, async (trx) => {
      const plan = await this.suscripciones.planVigente(trx, datos.plan);
      const { id } = await trx
        .insertInto('identidad.familias')
        .values({ nombre: datos.nombre })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.suscripciones.iniciar(trx, id, plan);
      await trx
        .insertInto('identidad.miembros_familia')
        .values({ familia_id: id, usuario_id: usuarioId, rol: 'titular' })
        .execute();
      return id;
    });
    return this.detalle(usuarioId, familiaId);
  }

  detalle(usuarioId: string, familiaId: string) {
    return this.db.comoUsuario(usuarioId, async (trx) => {
      const miRol = await exigirRol(trx, familiaId, usuarioId, CON_CUENTA_PROPIA);
      const familia = await trx
        .selectFrom('identidad.familias')
        .select(['id', 'nombre', 'creado_en as creadaEn'])
        .where('id', '=', familiaId)
        .executeTakeFirstOrThrow();
      const integrantes = await trx
        .selectFrom('identidad.miembros_familia as m')
        .innerJoin('identidad.usuarios as u', 'u.id', 'm.usuario_id')
        .select([
          'u.id as usuarioId',
          'u.nombre',
          'u.apellido',
          'm.rol',
          'm.parentesco',
          'u.tipo_cuenta as tipoCuenta',
          'm.alta_en as altaEn',
        ])
        .where('m.familia_id', '=', familiaId)
        .where('m.estado', '=', 'activa')
        .orderBy('m.alta_en')
        .execute();
      return {
        ...familia,
        miRol,
        integrantes,
        suscripcion: await this.suscripciones.resumen(trx, familiaId),
      };
    });
  }

  /** Alta de un dependiente (menor o adulto a cargo) por un administrador de la familia. */
  async agregarDependiente(
    actorId: string,
    familiaId: string,
    datos: z.infer<typeof esquemaNuevoDependiente>,
    origen: Origen,
  ) {
    this.consentimientos.validar(datos.consentimientos, true);
    return this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ADMINISTRADORES);
      const usuarioId = await this.cuentas.crearPersona(trx, datos, {
        tipoCuenta: 'gestionada',
        idpSujeto: null,
        email: null,
      });
      await trx
        .insertInto('identidad.miembros_familia')
        .values({
          familia_id: familiaId,
          usuario_id: usuarioId,
          rol: 'dependiente',
          parentesco: datos.parentesco,
          invitado_por_usuario_id: actorId,
        })
        .execute();
      // Después de la membresía: la base exige que quien consiente sea su custodio.
      await this.consentimientos.registrar(trx, usuarioId, actorId, datos.consentimientos, origen);
      return { usuarioId };
    });
  }

  async editarDependiente(
    actorId: string,
    familiaId: string,
    dependienteId: string,
    cambios: z.infer<typeof esquemaEdicionDependiente>,
  ): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ADMINISTRADORES);
      const integrante = await integranteActivo(trx, familiaId, dependienteId);
      if (integrante.rol !== 'dependiente') {
        throw new UnprocessableEntityException({ codigo: 'no_es_dependiente' });
      }
      const { parentesco: nuevoParentesco, fechaNacimiento, ...nombres } = cambios;
      if (Object.keys(nombres).length > 0 || fechaNacimiento) {
        await trx
          .updateTable('identidad.usuarios')
          .set({ ...nombres, ...(fechaNacimiento ? { fecha_nacimiento: fechaNacimiento } : {}) })
          .where('id', '=', dependienteId)
          .execute();
      }
      if (fechaNacimiento) {
        await trx
          .updateTable('clinica.pacientes')
          .set({ anio_nacimiento: Number(fechaNacimiento.slice(0, 4)) })
          .where('id', '=', (eb) =>
            eb.selectFrom('identidad.usuarios').select('paciente_id').where('id', '=', dependienteId),
          )
          .execute();
      }
      if (nuevoParentesco) {
        await trx
          .updateTable('identidad.miembros_familia')
          .set({ parentesco: nuevoParentesco })
          .where('id', '=', integrante.id)
          .execute();
      }
    });
  }

  /**
   * Cambia el rol (solo el titular: co-admin <-> miembro) o el parentesco
   * (titular o co-admin) de un integrante con cuenta propia.
   */
  async editarIntegrante(
    actorId: string,
    familiaId: string,
    integranteId: string,
    cambios: z.infer<typeof esquemaEdicionIntegrante>,
  ): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, cambios.rol ? ['titular'] : ADMINISTRADORES);
      const integrante = await integranteActivo(trx, familiaId, integranteId);
      if (integrante.rol === 'titular' || integrante.rol === 'dependiente') {
        throw new UnprocessableEntityException({ codigo: 'rol_no_editable' });
      }
      await trx
        .updateTable('identidad.miembros_familia')
        .set({
          ...(cambios.rol ? { rol: cambios.rol } : {}),
          ...(cambios.parentesco !== undefined ? { parentesco: cambios.parentesco } : {}),
        })
        .where('id', '=', integrante.id)
        .execute();
    });
  }

  /**
   * Baja de un integrante con cuenta propia, o salida voluntaria. Su historia
   * clínica es suya y no se toca. Un dependiente no se quita (quedaría sin
   * custodio): se lo emancipa. El titular primero transfiere la titularidad.
   */
  async quitarIntegrante(actorId: string, familiaId: string, integranteId: string): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      const rolActor = await exigirRol(trx, familiaId, actorId, CON_CUENTA_PROPIA);
      const integrante = await integranteActivo(trx, familiaId, integranteId);

      if (integrante.rol === 'titular') {
        throw new UnprocessableEntityException({ codigo: 'transferir_titularidad_primero' });
      }
      if (integrante.rol === 'dependiente') {
        throw new UnprocessableEntityException({ codigo: 'dependiente_no_removible' });
      }
      const puede =
        actorId === integranteId ||
        rolActor === 'titular' ||
        (rolActor === 'co_admin' && integrante.rol === 'miembro');
      if (!puede) {
        throw new ForbiddenException({ codigo: 'rol_insuficiente' });
      }

      await trx
        .updateTable('identidad.miembros_familia')
        .set({ estado: 'finalizada', baja_en: sql<Date>`now()` })
        .where('id', '=', integrante.id)
        .execute();
    });
  }

  /** El titular cede la titularidad a un co-admin o miembro mayor de edad; pasa a co-admin. */
  async transferirTitularidad(actorId: string, familiaId: string, nuevoTitularId: string): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ['titular']);
      await sql`select identidad.transferir_titularidad(${familiaId}::uuid, ${nuevoTitularId}::uuid)`.execute(trx);
    });
  }
}
