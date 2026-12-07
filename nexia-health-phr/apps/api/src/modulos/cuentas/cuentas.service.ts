import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { CIFRADOR_CAMPOS, type CifradorCampos } from '../../integraciones/cifrado/puerto-cifrado.js';
import type { Origen, Sesion } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { SexoBiologico, TipoCuenta } from '../../nucleo/base-de-datos/tipos-db.js';
import { fechaPasada, nombrePropio, sexoBiologico } from '../../nucleo/validacion/esquemas.js';
import { esquemaConsentimientos, ConsentimientosService } from './consentimientos.service.js';
import { CuentasRepositorio } from './cuentas.repositorio.js';
import { type DocumentoEntrada, esquemaDocumento, normalizarDocumento } from './documento-identidad.js';
import { EDAD_MINIMA_CUENTA_PROPIA, edadCumplida } from './reglas-edad.js';

/** Datos personales comunes al registro y al alta de un dependiente. */
export const esquemaPersona = z.object({
  nombre: nombrePropio,
  apellido: nombrePropio,
  fechaNacimiento: fechaPasada,
  sexoBiologico: sexoBiologico.optional(),
  documento: esquemaDocumento.optional(),
});

export const esquemaRegistro = esquemaPersona.extend({ consentimientos: esquemaConsentimientos });

export type Persona = z.infer<typeof esquemaPersona>;
export type DatosRegistro = z.infer<typeof esquemaRegistro>;

interface Credenciales {
  tipoCuenta: TipoCuenta;
  idpSujeto: string | null;
  email: string | null;
}

@Injectable()
export class CuentasService {
  constructor(
    private readonly db: ContextoDb,
    private readonly repositorio: CuentasRepositorio,
    private readonly consentimientos: ConsentimientosService,
    @Inject(CIFRADOR_CAMPOS) private readonly cifrador: CifradorCampos,
  ) {}

  /**
   * Alta de la cuenta de quien se autenticó en el IdP. Crea el seudónimo
   * clínico, el usuario y sus consentimientos; la familia se crea aparte
   * (o la persona se une a una por invitación).
   */
  async registrar(sesion: Sesion, datos: DatosRegistro, origen: Origen) {
    if (sesion.usuarioId) {
      throw new ConflictException({ codigo: 'cuenta_ya_registrada' });
    }
    if (!sesion.email || !sesion.emailVerificado) {
      throw new ForbiddenException({ codigo: 'email_no_verificado' });
    }
    if (edadCumplida(datos.fechaNacimiento) < EDAD_MINIMA_CUENTA_PROPIA) {
      throw new UnprocessableEntityException({ codigo: 'edad_insuficiente', edadMinima: EDAD_MINIMA_CUENTA_PROPIA });
    }
    this.consentimientos.validar(datos.consentimientos, true);

    const usuarioId = await this.db.transaccion(async (trx) => {
      const id = await this.crearPersona(trx, datos, {
        tipoCuenta: 'autonoma',
        idpSujeto: sesion.idpSujeto,
        email: sesion.email,
      });
      await this.consentimientos.registrar(trx, id, id, datos.consentimientos, origen);
      return id;
    });
    return this.perfil(usuarioId);
  }

  perfil(usuarioId: string) {
    return this.db.comoUsuario(usuarioId, async (trx) => ({
      ...(await this.repositorio.obtenerPerfil(trx, usuarioId)),
      consentimientosPendientes: await this.consentimientos.pendientes(trx, usuarioId),
    }));
  }

  /**
   * Crea el seudónimo clínico y el usuario. El documento se guarda cifrado y
   * con índice ciego; un duplicado responde 409 documento_ya_registrado.
   */
  async crearPersona(trx: Trx, persona: Persona, credenciales: Credenciales): Promise<string> {
    const documento = persona.documento ? await this.protegerDocumento(persona.documento) : null;

    // Sin RETURNING: la política RLS de lectura no ve al paciente hasta que existe su usuario.
    const pacienteId = randomUUID();
    await trx
      .insertInto('clinica.pacientes')
      .values({
        id: pacienteId,
        anio_nacimiento: Number(persona.fechaNacimiento.slice(0, 4)),
        sexo_biologico: persona.sexoBiologico ?? ('no_informado' satisfies SexoBiologico),
      })
      .execute();

    const { id } = await trx
      .insertInto('identidad.usuarios')
      .values({
        paciente_id: pacienteId,
        tipo_cuenta: credenciales.tipoCuenta,
        estado: 'activo',
        idp_sujeto: credenciales.idpSujeto,
        email: credenciales.email,
        email_verificado_en: credenciales.email ? new Date() : null,
        nombre: persona.nombre,
        apellido: persona.apellido,
        fecha_nacimiento: persona.fechaNacimiento,
        documento_tipo: documento?.tipo ?? null,
        documento_pais: documento?.pais ?? null,
        documento_cifrado: documento?.cifrado ?? null,
        documento_hmac: documento?.indice ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  private async protegerDocumento(entrada: DocumentoEntrada) {
    const documento = normalizarDocumento(entrada);
    return {
      tipo: documento.tipo,
      pais: documento.pais,
      cifrado: await this.cifrador.cifrar(documento.numero),
      indice: await this.cifrador.indiceCiego(documento.claveIndice),
    };
  }
}
