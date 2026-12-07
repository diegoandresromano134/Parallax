import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** Sesión resuelta por GuardAutenticacion a partir del JWT del proveedor de identidad. */
export interface Sesion {
  idpSujeto: string;
  /** null solo en rutas @PermitirSinRegistro (la persona aún no tiene usuario). */
  usuarioId: string | null;
  /** Email del IdP; solo se confía en él si `emailVerificado`. */
  email: string | null;
  emailVerificado: boolean;
}

export type SolicitudConSesion = Request & { sesion?: Sesion };

export const ES_PUBLICO = 'nexia:es_publico';
export const PERMITE_SIN_REGISTRO = 'nexia:permite_sin_registro';

/** La ruta no requiere token (monitoreo, catálogos, notificaciones de pago). */
export const Publico = () => SetMetadata(ES_PUBLICO, true);

/** Token válido aunque la persona no tenga usuario todavía (registro, emancipación). */
export const PermitirSinRegistro = () => SetMetadata(PERMITE_SIN_REGISTRO, true);

function sesionDe(ctx: ExecutionContext): Sesion {
  const sesion = ctx.switchToHttp().getRequest<SolicitudConSesion>().sesion;
  if (!sesion) {
    throw new Error('Sesión ausente: la ruta es pública');
  }
  return sesion;
}

/** Inyecta el id del usuario autenticado y registrado. */
export const UsuarioActual = createParamDecorator((_dato: unknown, ctx: ExecutionContext): string => {
  const { usuarioId } = sesionDe(ctx);
  if (!usuarioId) {
    throw new Error('UsuarioActual usado en una ruta sin usuario registrado');
  }
  return usuarioId;
});

/** Inyecta la sesión completa (rutas @PermitirSinRegistro o que necesitan el email). */
export const SesionActual = createParamDecorator((_dato: unknown, ctx: ExecutionContext): Sesion => sesionDe(ctx));

/** Datos del cliente que se guardan como evidencia de un consentimiento. */
export interface Origen {
  ip: string | null;
  agenteUsuario: string | null;
}

export const OrigenSolicitud = createParamDecorator((_dato: unknown, ctx: ExecutionContext): Origen => {
  const solicitud = ctx.switchToHttp().getRequest<Request>();
  return {
    ip: solicitud.ip ?? null,
    agenteUsuario: solicitud.headers['user-agent']?.slice(0, 512) ?? null,
  };
});
