/**
 * Tipos de la base para Kysely.
 *
 * El esquema es "SQL primero": la fuente de verdad son db/migraciones/*.sql y
 * `tipos-db.generado.ts` se regenera con `npm run db:tipos` contra una base
 * migrada. Este archivo solo les da nombres del dominio.
 */
import type {
  ClinicaSexoBiologico,
  DB,
  FacturacionEstadoCobro,
  FacturacionEstadoSuscripcion,
  FacturacionFuncionalidadIa,
  IdentidadAlcancePermiso,
  IdentidadEstadoInvitacion,
  IdentidadParentesco,
  IdentidadRolFamiliar,
  IdentidadTipoConsentimiento,
  IdentidadTipoCuenta,
  IdentidadTipoDocumento,
  JsonObject,
} from './tipos-db.generado.js';

export type BaseDeDatos = DB;

export type AlcancePermiso = IdentidadAlcancePermiso;
export type EstadoCobro = FacturacionEstadoCobro;
export type EstadoInvitacion = IdentidadEstadoInvitacion;
export type EstadoSuscripcion = FacturacionEstadoSuscripcion;
export type FuncionalidadIa = FacturacionFuncionalidadIa;
export type Parentesco = IdentidadParentesco;
export type RolFamiliar = IdentidadRolFamiliar;
export type SexoBiologico = ClinicaSexoBiologico;
export type TipoConsentimiento = IdentidadTipoConsentimiento;
export type TipoCuenta = IdentidadTipoCuenta;
export type TipoDocumento = IdentidadTipoDocumento;

/** Estados en los que una familia tiene una suscripción vigente (índice único parcial en la base). */
export const ESTADOS_SUSCRIPCION_VIGENTE = ['pendiente_pago', 'prueba', 'activa', 'en_mora'] as const satisfies readonly EstadoSuscripcion[];

/**
 * Objeto para una columna jsonb. Solo para valores que ya son JSON válido
 * (validados con Zod o JSON Schema): node-postgres los serializa tal cual.
 */
export function comoJson(valor: Record<string, unknown>): JsonObject {
  return valor as JsonObject;
}

/**
 * Lista para una columna jsonb. node-postgres convierte los arrays de JS en
 * arrays de PostgreSQL ('{...}'), no en JSON: la lista va serializada.
 */
export function comoJsonLista(valor: readonly unknown[]): string {
  return JSON.stringify(valor);
}
