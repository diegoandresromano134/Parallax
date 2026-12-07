import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** Sesión resuelta por GuardAutenticacion a partir del JWT del proveedor de identidad. */
export interface Sesion {
  idpSujeto: string;
  /** null solo en rutas @PermitirSinRegistro (el usuario aún no completó su alta). */
  usuarioId: string | null;
}

export type SolicitudConSesion = Request & { sesion?: Sesion };

export const ES_PUBLICO = 'nexia:es_publico';
export const PERMITE_SIN_REGISTRO = 'nexia:permite_sin_registro';

/** La ruta no requiere token (monitoreo, catálogo de planes). */
export const Publico = () => SetMetadata(ES_PUBLICO, true);

/** Token válido pero sin usuario en la base todavía (endpoint de registro). */
export const PermitirSinRegistro = () => SetMetadata(PERMITE_SIN_REGISTRO, true);

/** Inyecta el id del usuario autenticado y registrado. */
export const UsuarioActual = createParamDecorator((_dato: unknown, ctx: ExecutionContext): string => {
  const sesion = ctx.switchToHttp().getRequest<SolicitudConSesion>().sesion;
  if (!sesion?.usuarioId) {
    throw new Error('UsuarioActual usado en una ruta sin usuario registrado');
  }
  return sesion.usuarioId;
});
