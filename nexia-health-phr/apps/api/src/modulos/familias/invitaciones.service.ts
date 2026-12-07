import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Configuracion } from '../../config/configuracion.js';
import type { Origen, Sesion } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { RolFamiliar } from '../../nucleo/base-de-datos/tipos-db.js';
import { email, parentesco, uuid } from '../../nucleo/validacion/esquemas.js';
import { ConsentimientosService, esquemaConsentimientos } from '../cuentas/consentimientos.service.js';
import {
  EDAD_AUTONOMIA_SANITARIA,
  EDAD_MINIMA_CUENTA_PROPIA,
  edadCumplida,
  inicioDelCumpleanios,
} from '../cuentas/reglas-edad.js';
import { SuscripcionesService } from '../facturacion/suscripciones.service.js';
import { ADMINISTRADORES, exigirRol, integranteActivo } from './autorizacion-familia.js';

/** Validez de una invitación. */
const VIGENCIA_INVITACION = '7 days';

export const esquemaNuevaInvitacion = z.object({
  email,
  rol: z.enum(['co_admin', 'miembro']),
  parentesco: parentesco.optional(),
});

export const esquemaEmancipacion = z.object({ email });

export const esquemaAceptacion = z
  .object({
    invitacionId: uuid.optional(),
    /** El token del enlace compartido. */
    token: z.string().min(20).max(100).optional(),
    /** Solo en la emancipación: la persona acepta los documentos por sí misma. */
    consentimientos: esquemaConsentimientos.optional(),
  })
  .refine((c) => (c.invitacionId === undefined) !== (c.token === undefined), {
    message: 'indicar invitacionId o token, uno solo',
  });

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/**
 * Invitaciones a la familia (co-admin o miembro) y emancipación de
 * dependientes. El token viaja solo en el enlace (en el fragmento '#', que el
 * navegador no envía a ningún servidor); la base guarda su SHA-256. Para
 * aceptar hay que entrar con el email invitado, verificado por el IdP.
 */
@Injectable()
export class InvitacionesService {
  private readonly urlApp: string;

  constructor(
    private readonly db: ContextoDb,
    private readonly consentimientos: ConsentimientosService,
    private readonly suscripciones: SuscripcionesService,
    config: ConfigService<Configuracion, true>,
  ) {
    this.urlApp = config.get('URL_PUBLICA_APP', { infer: true });
  }

  /** El titular invita co-admins y miembros; un co-admin, solo miembros. */
  invitar(actorId: string, familiaId: string, datos: z.infer<typeof esquemaNuevaInvitacion>) {
    return this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, datos.rol === 'co_admin' ? ['titular'] : ADMINISTRADORES);
      await this.exigirQueNoIntegre(trx, familiaId, datos.email);
      await this.exigirCupoDeCuentas(trx, familiaId);
      return this.crear(trx, familiaId, actorId, {
        email: datos.email,
        rol: datos.rol,
        parentesco: datos.parentesco ?? null,
        usuarioAVincular: null,
      });
    });
  }

  /** Invita a un dependiente a tener su propia cuenta (desde los 13 años), conservando su historia. */
  emancipar(actorId: string, familiaId: string, dependienteId: string, datos: z.infer<typeof esquemaEmancipacion>) {
    return this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ADMINISTRADORES);
      const dependiente = await integranteActivo(trx, familiaId, dependienteId);
      if (dependiente.rol !== 'dependiente') {
        throw new UnprocessableEntityException({ codigo: 'no_es_dependiente' });
      }
      if (edadCumplida(dependiente.fechaNacimiento) < EDAD_MINIMA_CUENTA_PROPIA) {
        throw new UnprocessableEntityException({ codigo: 'edad_insuficiente', edadMinima: EDAD_MINIMA_CUENTA_PROPIA });
      }
      await this.exigirCupoDeCuentas(trx, familiaId);
      return this.crear(trx, familiaId, actorId, {
        email: datos.email,
        rol: 'miembro',
        parentesco: dependiente.parentesco,
        usuarioAVincular: dependienteId,
      });
    });
  }

  /** Invitaciones pendientes de la familia (para sus administradores). */
  pendientesDeFamilia(actorId: string, familiaId: string) {
    return this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ADMINISTRADORES);
      return trx
        .selectFrom('identidad.invitaciones_familia')
        .select((eb) => [
          'id',
          'email',
          'rol_ofrecido as rolOfrecido',
          'parentesco',
          'expira_en as expiraEn',
          'creado_en as creadaEn',
          eb('usuario_a_vincular_id', 'is not', null).as('emancipacion'),
        ])
        .where('familia_id', '=', familiaId)
        .where('estado', '=', 'pendiente')
        .where('expira_en', '>', sql<Date>`now()`)
        .orderBy('creado_en')
        .execute();
    });
  }

  async revocar(actorId: string, familiaId: string, invitacionId: string): Promise<void> {
    await this.db.comoUsuario(actorId, async (trx) => {
      await exigirRol(trx, familiaId, actorId, ADMINISTRADORES);
      const resultado = await trx
        .updateTable('identidad.invitaciones_familia')
        .set({ estado: 'revocada', respondida_en: sql<Date>`now()` })
        .where('id', '=', invitacionId)
        .where('familia_id', '=', familiaId)
        .where('estado', '=', 'pendiente')
        .executeTakeFirst();
      if (resultado.numUpdatedRows === 0n) {
        throw new NotFoundException({ codigo: 'invitacion_no_encontrada' });
      }
    });
  }

  /** Invitaciones vigentes dirigidas al email verificado de la sesión. */
  async recibidas(sesion: Sesion) {
    const emailSesion = this.emailVerificado(sesion);
    return this.db.sistema
      .selectFrom('identidad.invitaciones_familia as i')
      .innerJoin('identidad.familias as f', 'f.id', 'i.familia_id')
      .innerJoin('identidad.usuarios as u', 'u.id', 'i.invitado_por_usuario_id')
      .select((eb) => [
        'i.id',
        'f.nombre as familia',
        'u.nombre as invitadoPor',
        'i.rol_ofrecido as rolOfrecido',
        'i.expira_en as expiraEn',
        eb('i.usuario_a_vincular_id', 'is not', null).as('emancipacion'),
      ])
      .where('i.email', '=', emailSesion)
      .where('i.estado', '=', 'pendiente')
      .where('i.expira_en', '>', sql<Date>`now()`)
      .where('f.estado', '=', 'activa')
      .orderBy('i.creado_en')
      .execute();
  }

  /**
   * Acepta una invitación. Si es una emancipación, la cuenta gestionada del
   * dependiente pasa a ser la de quien inició sesión (que no debe tener otra).
   */
  async aceptar(sesion: Sesion, datos: z.infer<typeof esquemaAceptacion>, origen: Origen) {
    const emailSesion = this.emailVerificado(sesion);

    return this.db.transaccion(async (trx) => {
      const invitacion = await trx
        .selectFrom('identidad.invitaciones_familia')
        .selectAll()
        .$if(datos.invitacionId !== undefined, (q) => q.where('id', '=', datos.invitacionId!))
        .$if(datos.token !== undefined, (q) => q.where('token_hash', '=', hashToken(datos.token!)))
        .forUpdate()
        .executeTakeFirst();

      // Misma respuesta si no existe o es para otro email: no se revela nada.
      if (!invitacion || invitacion.email.toLowerCase() !== emailSesion) {
        throw new NotFoundException({ codigo: 'invitacion_no_encontrada' });
      }
      if (invitacion.estado !== 'pendiente' || invitacion.expira_en <= new Date()) {
        throw new HttpException({ codigo: 'invitacion_no_vigente' }, HttpStatus.GONE);
      }

      let usuarioId: string;
      if (invitacion.usuario_a_vincular_id) {
        usuarioId = invitacion.usuario_a_vincular_id;
        await this.completarEmancipacion(trx, sesion, emailSesion, invitacion, datos, origen);
      } else {
        if (!sesion.usuarioId) {
          throw new ForbiddenException({ codigo: 'registro_pendiente' });
        }
        usuarioId = sesion.usuarioId;
        await ContextoDb.fijarUsuario(trx, usuarioId);
        await trx
          .insertInto('identidad.miembros_familia')
          .values({
            familia_id: invitacion.familia_id,
            usuario_id: usuarioId,
            rol: invitacion.rol_ofrecido,
            parentesco: invitacion.parentesco,
            invitado_por_usuario_id: invitacion.invitado_por_usuario_id,
          })
          .execute();
      }

      await trx
        .updateTable('identidad.invitaciones_familia')
        .set({ estado: 'aceptada', aceptada_por_usuario_id: usuarioId, respondida_en: sql<Date>`now()` })
        .where('id', '=', invitacion.id)
        .execute();

      return { familiaId: invitacion.familia_id, rol: invitacion.rol_ofrecido };
    });
  }

  async rechazar(sesion: Sesion, invitacionId: string): Promise<void> {
    const emailSesion = this.emailVerificado(sesion);
    const resultado = await this.db.sistema
      .updateTable('identidad.invitaciones_familia')
      .set({ estado: 'rechazada', respondida_en: sql<Date>`now()` })
      .where('id', '=', invitacionId)
      .where('email', '=', emailSesion)
      .where('estado', '=', 'pendiente')
      .executeTakeFirst();
    if (resultado.numUpdatedRows === 0n) {
      throw new NotFoundException({ codigo: 'invitacion_no_encontrada' });
    }
  }

  // ---------------------------------------------------------------------------

  private async completarEmancipacion(
    trx: Trx,
    sesion: Sesion,
    emailSesion: string,
    invitacion: { id: string; familia_id: string; usuario_a_vincular_id: string | null },
    datos: z.infer<typeof esquemaAceptacion>,
    origen: Origen,
  ): Promise<void> {
    if (sesion.usuarioId) {
      // Esa identidad ya tiene cuenta: no se fusionan dos historias clínicas.
      throw new ConflictException({ codigo: 'cuenta_ya_registrada' });
    }
    const aceptados = datos.consentimientos ?? [];
    this.consentimientos.validar(aceptados, true);

    const usuarioId = invitacion.usuario_a_vincular_id!;
    const dependiente = await trx
      .selectFrom('identidad.usuarios as u')
      .innerJoin('identidad.miembros_familia as m', 'm.usuario_id', 'u.id')
      .select(['u.fecha_nacimiento as fechaNacimiento', 'm.id as membresiaId'])
      .where('u.id', '=', usuarioId)
      .where('u.tipo_cuenta', '=', 'gestionada')
      .where('m.familia_id', '=', invitacion.familia_id)
      .where('m.rol', '=', 'dependiente')
      .where('m.estado', '=', 'activa')
      .forUpdate()
      .executeTakeFirst();
    if (!dependiente) {
      throw new HttpException({ codigo: 'invitacion_no_vigente' }, HttpStatus.GONE);
    }

    // Menor de 16: sus custodios conservan acceso hasta que los cumple. Se
    // otorga mientras todavía son sus custodios (la base lo verifica).
    if (edadCumplida(dependiente.fechaNacimiento) < EDAD_AUTONOMIA_SANITARIA) {
      const custodios = await trx
        .selectFrom('identidad.miembros_familia')
        .select('usuario_id')
        .where('familia_id', '=', invitacion.familia_id)
        .where('rol', 'in', ADMINISTRADORES)
        .where('estado', '=', 'activa')
        .execute();
      const hasta = inicioDelCumpleanios(dependiente.fechaNacimiento, EDAD_AUTONOMIA_SANITARIA);
      for (const { usuario_id: custodioId } of custodios) {
        await trx
          .insertInto('identidad.permisos_acceso')
          .values({
            sujeto_usuario_id: usuarioId,
            beneficiario_usuario_id: custodioId,
            otorgado_por_usuario_id: custodioId,
            alcance: 'lectura_escritura',
            incluye_reservados: false,
            vigente_hasta: hasta,
            motivo: `Emancipación antes de los ${EDAD_AUTONOMIA_SANITARIA} años (CCyC art. 26)`,
          })
          .onConflict((oc) =>
            oc.columns(['sujeto_usuario_id', 'beneficiario_usuario_id']).where('revocado_en', 'is', null).doNothing(),
          )
          .execute();
      }
    }

    await trx
      .updateTable('identidad.usuarios')
      .set({
        tipo_cuenta: 'autonoma',
        idp_sujeto: sesion.idpSujeto,
        email: emailSesion,
        email_verificado_en: sql<Date>`now()`,
      })
      .where('id', '=', usuarioId)
      .execute();
    await trx
      .updateTable('identidad.miembros_familia')
      .set({ rol: 'miembro' })
      .where('id', '=', dependiente.membresiaId)
      .execute();

    // Desde ahora consiente por sí misma: se cierran los consentimientos del representante.
    await trx
      .updateTable('identidad.consentimientos')
      .set({ revocado_en: sql<Date>`now()` })
      .where('usuario_id', '=', usuarioId)
      .where('otorgado_por_usuario_id', '<>', usuarioId)
      .where('revocado_en', 'is', null)
      .execute();
    await this.consentimientos.registrar(trx, usuarioId, usuarioId, aceptados, origen);
  }

  private async crear(
    trx: Trx,
    familiaId: string,
    invitadoPor: string,
    datos: { email: string; rol: RolFamiliar; parentesco: z.infer<typeof parentesco> | null; usuarioAVincular: string | null },
  ) {
    const token = randomBytes(32).toString('base64url');
    const invitacion = await trx
      .insertInto('identidad.invitaciones_familia')
      .values({
        familia_id: familiaId,
        email: datos.email,
        rol_ofrecido: datos.rol,
        parentesco: datos.parentesco,
        token_hash: hashToken(token),
        invitado_por_usuario_id: invitadoPor,
        expira_en: sql<Date>`now() + ${VIGENCIA_INVITACION}::interval`,
        usuario_a_vincular_id: datos.usuarioAVincular,
      })
      .returning(['id', 'email', 'rol_ofrecido as rolOfrecido', 'expira_en as expiraEn'])
      .executeTakeFirstOrThrow();

    return {
      ...invitacion,
      emancipacion: datos.usuarioAVincular !== null,
      // Se muestra una sola vez, para compartirlo (WhatsApp, email). No se guarda.
      enlace: `${this.urlApp}/invitaciones/aceptar#token=${token}`,
    };
  }

  private emailVerificado(sesion: Sesion): string {
    if (!sesion.email || !sesion.emailVerificado) {
      throw new ForbiddenException({ codigo: 'email_no_verificado' });
    }
    return sesion.email;
  }

  private async exigirQueNoIntegre(trx: Trx, familiaId: string, emailInvitado: string): Promise<void> {
    const existente = await trx
      .selectFrom('identidad.miembros_familia as m')
      .innerJoin('identidad.usuarios as u', 'u.id', 'm.usuario_id')
      .select('m.id')
      .where('m.familia_id', '=', familiaId)
      .where('m.estado', '=', 'activa')
      .where('u.email', '=', emailInvitado)
      .where('u.tipo_cuenta', '=', 'autonoma')
      .executeTakeFirst();
    if (existente) {
      throw new ConflictException({ codigo: 'ya_es_integrante' });
    }
  }

  /**
   * Las invitaciones pendientes reservan cupo de cuentas propias. La base
   * vuelve a verificar el límite al aceptar (NX402 limite_cuentas).
   */
  private async exigirCupoDeCuentas(trx: Trx, familiaId: string): Promise<void> {
    const suscripcion = await this.suscripciones.resumen(trx, familiaId);
    if (!suscripcion) {
      throw new HttpException({ codigo: 'sin_suscripcion' }, HttpStatus.PAYMENT_REQUIRED);
    }
    const { rows } = await sql<{ ocupadas: number }>`
      select (select count(*) from identidad.miembros_familia
               where familia_id = ${familiaId}::uuid and estado = 'activa' and rol <> 'dependiente')
           + (select count(*) from identidad.invitaciones_familia
               where familia_id = ${familiaId}::uuid and estado = 'pendiente' and expira_en > now()) as ocupadas`
      .execute(trx);
    if (Number(rows[0]?.ocupadas ?? 0) >= suscripcion.maxCuentasPropias) {
      throw new HttpException(
        { codigo: 'limite_cuentas', sugerencia: 'mejorar_plan', maximo: suscripcion.maxCuentasPropias },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }
}
