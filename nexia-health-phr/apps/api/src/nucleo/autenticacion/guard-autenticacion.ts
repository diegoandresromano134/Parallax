import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Configuracion } from '../../config/configuracion.js';
import { ContextoDb } from '../base-de-datos/contexto-db.service.js';
import { ES_PUBLICO, PERMITE_SIN_REGISTRO, type SolicitudConSesion } from './decoradores.js';

/**
 * Guard global. La autenticación (contraseñas, MFA, passkeys, recuperación)
 * la resuelve un IdP OIDC; aquí solo se verifica el JWT contra su JWKS y se
 * traduce el `sub` al usuario interno. La autorización fina sobre datos
 * clínicos la hace PostgreSQL con RLS.
 */
@Injectable()
export class GuardAutenticacion implements CanActivate {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;
  private readonly emisor: string;
  private readonly audiencia: string;

  constructor(
    private readonly reflector: Reflector,
    private readonly db: ContextoDb,
    config: ConfigService<Configuracion, true>,
  ) {
    this.jwks = createRemoteJWKSet(new URL(config.get('AUTH_JWKS_URL', { infer: true })));
    this.emisor = config.get('AUTH_EMISOR', { infer: true });
    this.audiencia = config.get('AUTH_AUDIENCIA', { infer: true });
  }

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const objetivos = [contexto.getHandler(), contexto.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, objetivos)) {
      return true;
    }

    const solicitud = contexto.switchToHttp().getRequest<SolicitudConSesion>();
    const [esquema, token] = (solicitud.headers.authorization ?? '').split(' ');
    if (esquema !== 'Bearer' || !token) {
      throw new UnauthorizedException({ codigo: 'token_ausente' });
    }

    let reclamos: { sujeto: string; email: string | null; emailVerificado: boolean };
    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        issuer: this.emisor,
        audience: this.audiencia,
        algorithms: ['RS256', 'ES256'],
      });
      if (!payload.sub) {
        throw new Error('JWT sin sub');
      }
      reclamos = {
        sujeto: payload.sub,
        email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
        // Cognito lo emite como booleano; otros IdP, como texto.
        emailVerificado: payload.email_verified === true || payload.email_verified === 'true',
      };
    } catch {
      throw new UnauthorizedException({ codigo: 'token_invalido' });
    }
    const { sujeto, email, emailVerificado } = reclamos;

    const usuario = await this.db.sistema
      .selectFrom('identidad.usuarios')
      .select(['id', 'estado'])
      .where('idp_sujeto', '=', sujeto)
      .where('eliminado_en', 'is', null)
      .executeTakeFirst();

    if (!usuario) {
      if (this.reflector.getAllAndOverride<boolean>(PERMITE_SIN_REGISTRO, objetivos)) {
        solicitud.sesion = { idpSujeto: sujeto, usuarioId: null, email, emailVerificado };
        return true;
      }
      throw new ForbiddenException({ codigo: 'registro_pendiente' });
    }

    if (usuario.estado !== 'activo') {
      throw new ForbiddenException({ codigo: `cuenta_${usuario.estado}` });
    }

    solicitud.sesion = { idpSujeto: sujeto, usuarioId: usuario.id, email, emailVerificado };
    return true;
  }
}
