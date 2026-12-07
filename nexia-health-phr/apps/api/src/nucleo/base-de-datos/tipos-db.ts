import type { ColumnType, Generated } from 'kysely';

/**
 * Tipos de las tablas para Kysely.
 *
 * El esquema es "SQL primero": la fuente de verdad son db/migraciones/*.sql.
 * Este archivo cubre por ahora solo las tablas que usa el código; el paso
 * siguiente es generarlo completo con kysely-codegen contra una base migrada.
 */

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Numeric = ColumnType<string, string | number, string | number>;

export type TipoCuenta = 'autonoma' | 'gestionada';
export type EstadoUsuario = 'pendiente_verificacion' | 'activo' | 'suspendido' | 'baja';
export type RolFamiliar = 'titular' | 'co_admin' | 'miembro' | 'dependiente';
export type EstadoMembresia = 'activa' | 'suspendida' | 'finalizada';
export type EstadoSuscripcion = 'prueba' | 'activa' | 'en_mora' | 'cancelada' | 'expirada';
export type FuncionalidadIa =
  | 'asistente_chat'
  | 'ocr_laboratorio'
  | 'interpretacion_laboratorio'
  | 'ocr_etiqueta'
  | 'vision_plato'
  | 'resumen_clinico'
  | 'transcripcion_voz';

export interface TablaUsuarios {
  id: Generated<string>;
  paciente_id: string;
  tipo_cuenta: TipoCuenta;
  estado: Generated<EstadoUsuario>;
  idp_sujeto: string | null;
  email: string | null;
  email_verificado_en: Timestamp | null;
  telefono_e164: string | null;
  nombre: string;
  apellido: string;
  fecha_nacimiento: ColumnType<Date, Date | string, Date | string>;
  documento_tipo: 'dni' | 'pasaporte' | 'cedula' | 'otro' | null;
  documento_pais: string | null;
  documento_cifrado: Buffer | null;
  documento_hmac: Buffer | null;
  pais_residencia: Generated<string>;
  zona_horaria: Generated<string>;
  idioma: Generated<string>;
  ultimo_acceso_en: Timestamp | null;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
  eliminado_en: Timestamp | null;
}

export interface TablaFamilias {
  id: Generated<string>;
  nombre: string;
  estado: Generated<'activa' | 'cerrada'>;
  cerrada_en: Timestamp | null;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
}

export interface TablaMiembrosFamilia {
  id: Generated<string>;
  familia_id: string;
  usuario_id: string;
  rol: RolFamiliar;
  parentesco: string | null;
  estado: Generated<EstadoMembresia>;
  invitado_por_usuario_id: string | null;
  alta_en: Generated<Timestamp>;
  baja_en: Timestamp | null;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
}

export interface TablaPlanes {
  id: Generated<string>;
  codigo: string;
  version: Generated<number>;
  nombre: string;
  descripcion: string | null;
  precio_mensual: Numeric;
  moneda: Generated<string>;
  creditos_ia_mensuales: number;
  max_cuentas_autonomas: number;
  max_dependientes: number;
  almacenamiento_mb: number;
  dias_prueba: Generated<number>;
  caracteristicas: Generated<Record<string, unknown>>;
  publico: Generated<boolean>;
  activo: Generated<boolean>;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
}

export interface TablaSuscripciones {
  id: Generated<string>;
  familia_id: string;
  plan_id: string;
  estado: EstadoSuscripcion;
  periodo_actual_inicio: Timestamp;
  periodo_actual_fin: Timestamp;
  prueba_hasta: Timestamp | null;
  cancelar_al_fin_periodo: Generated<boolean>;
  cancelada_en: Timestamp | null;
  proveedor_pago: 'mercado_pago' | 'stripe' | 'manual' | null;
  proveedor_suscripcion_id: string | null;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
}

export interface TablaSaldosIa {
  id: Generated<string>;
  familia_id: string;
  suscripcion_id: string;
  periodo_inicio: Timestamp;
  periodo_fin: Timestamp;
  creditos_plan: number;
  creditos_extra: Generated<number>;
  creditos_reservados: Generated<number>;
  creditos_consumidos: Generated<number>;
  creditos_disponibles: ColumnType<number, never, never>; // columna generada
  umbral_notificado: Generated<number>;
  creado_en: Generated<Timestamp>;
  actualizado_en: Generated<Timestamp>;
}

export interface BaseDeDatos {
  'identidad.usuarios': TablaUsuarios;
  'identidad.familias': TablaFamilias;
  'identidad.miembros_familia': TablaMiembrosFamilia;
  'facturacion.planes': TablaPlanes;
  'facturacion.suscripciones': TablaSuscripciones;
  'facturacion.saldos_ia': TablaSaldosIa;
}
