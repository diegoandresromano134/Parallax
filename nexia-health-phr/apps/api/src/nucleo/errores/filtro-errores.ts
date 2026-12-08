import { type ArgumentsHost, Catch, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

interface ErrorPostgres {
  code: string;
  message: string;
  detail?: string;
  hint?: string;
  constraint?: string;
}

function esErrorPostgres(error: unknown): error is ErrorPostgres {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    (error as { code: string }).code.length === 5 &&
    'severity' in error
  );
}

/** Errores propios de las funciones SQL (ver 0001_nucleo.sql). Sus mensajes no contienen PHI. */
const ERRORES_DE_DOMINIO: Record<string, HttpStatus> = {
  NX402: HttpStatus.PAYMENT_REQUIRED,
  NX403: HttpStatus.FORBIDDEN,
  NX404: HttpStatus.NOT_FOUND,
  NX409: HttpStatus.CONFLICT,
  NX422: HttpStatus.UNPROCESSABLE_ENTITY,
};

/**
 * Errores de PostgreSQL nativos. Nunca se devuelve su `message`/`detail`:
 * pueden contener valores de la fila (emails, documentos, datos clínicos).
 */
const ERRORES_NATIVOS: Record<string, { estado: HttpStatus; codigo: string }> = {
  '23505': { estado: HttpStatus.CONFLICT, codigo: 'registro_duplicado' },
  '23503': { estado: HttpStatus.CONFLICT, codigo: 'referencia_invalida' },
  '23514': { estado: HttpStatus.UNPROCESSABLE_ENTITY, codigo: 'dato_invalido' },
  '22P02': { estado: HttpStatus.BAD_REQUEST, codigo: 'formato_invalido' },
  '42501': { estado: HttpStatus.FORBIDDEN, codigo: 'acceso_denegado' },
  '40001': { estado: HttpStatus.SERVICE_UNAVAILABLE, codigo: 'reintentar' },
  '40P01': { estado: HttpStatus.SERVICE_UNAVAILABLE, codigo: 'reintentar' },
};

/** Violaciones de unicidad con un significado concreto para el cliente. */
const DUPLICADOS: Record<string, string> = {
  usuarios_idp_sujeto_key: 'cuenta_ya_registrada',
  usuarios_email_autonoma_uq: 'email_ya_registrado',
  usuarios_documento_uq: 'documento_ya_registrado',
  miembros_familia_usuario_vigente_uq: 'ya_es_integrante',
  miembros_titular_de_una_familia_uq: 'ya_es_titular_de_otra_familia',
  invitaciones_pendiente_por_email_uq: 'invitacion_pendiente_existente',
  invitaciones_emancipacion_pendiente_uq: 'invitacion_pendiente_existente',
  permisos_acceso_vigente_uq: 'permiso_vigente_existente',
  suscripciones_vigente_por_familia_uq: 'suscripcion_vigente_existente',
  consentimientos_vigente_uq: 'consentimiento_vigente_existente',
  // Carrera entre dos cargas del mismo archivo, o un duplicado que el actor no ve (reservado).
  estudios_paciente_sha256_uq: 'estudio_duplicado',
  // Toggle existente que el actor no ve (reservado) o creado en paralelo.
  perfil_cronicidad_paciente_patologia_uq: 'cronicidad_no_editable',
  // Dos respuestas simultáneas al mismo horario de la agenda.
  tomas_tratamiento_programada_uq: 'toma_ya_registrada',
  // Una persona tiene a lo sumo una propuesta pendiente por producto.
  propuestas_pendiente_autor_uq: 'propuesta_pendiente_existente',
  // Dos altas simultáneas del mismo código de barras.
  productos_gtin_uq: 'producto_existente',
  // El equipo Bluetooth ya está vinculado a la historia.
  dispositivos_biometricos_identificador_uq: 'dispositivo_ya_vinculado',
};

@Catch()
export class FiltroErrores extends BaseExceptionFilter {
  private readonly logger = new Logger(FiltroErrores.name);

  override catch(error: unknown, host: ArgumentsHost): void {
    if (!esErrorPostgres(error) || host.getType() !== 'http') {
      super.catch(error, host);
      return;
    }

    const respuesta = host.switchToHttp().getResponse<Response>();
    const dominio = ERRORES_DE_DOMINIO[error.code];

    if (dominio !== undefined) {
      respuesta.status(dominio).json({
        codigo: error.detail ?? error.code,
        mensaje: error.message,
        ...(error.hint ? { sugerencia: error.hint } : {}),
      });
      return;
    }

    const nativo = ERRORES_NATIVOS[error.code];
    if (nativo !== undefined) {
      if (error.code === '42501') {
        // Un 42501 indica que el código intentó algo que la base no le permite: investigar.
        this.logger.warn(`Privilegio insuficiente en la base de datos (SQLSTATE ${error.code})`);
      }
      const codigo = (error.code === '23505' && error.constraint && DUPLICADOS[error.constraint]) || nativo.codigo;
      respuesta.status(nativo.estado).json({ codigo });
      return;
    }

    this.logger.error(`Error de base de datos no mapeado (SQLSTATE ${error.code})`);
    respuesta.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ codigo: 'error_interno' });
  }
}
