import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';

/** Columnas internas que no salen en las instantáneas del historial. */
const OCULTAS = new Set(['paciente_id', 'clave_objeto']);

const aCamel = (clave: string) => clave.replace(/_([a-z0-9])/g, (_, letra: string) => letra.toUpperCase());

/**
 * Versiones de un evento, estudio, tratamiento, registro del diario nutricional o registro biométrico, de la más nueva a
 * la más vieja, con quién hizo cada cambio. RLS limita el historial a quien tiene control pleno.
 */
export async function historialDe(
  trx: Trx,
  pacienteId: string,
  tabla: 'eventos_medicos' | 'estudios' | 'tratamientos' | 'diario_nutricional' | 'registros_biometricos',
  registroId: string,
) {
  const filas = await trx
    .selectFrom('clinica.historial_cambios as h')
    .leftJoin('identidad.usuarios as u', 'u.id', 'h.actor_usuario_id')
    .select([
      'h.version',
      'h.operacion',
      'h.instantanea',
      'h.registrado_en as registradoEn',
      'u.id as actorId',
      'u.nombre as actorNombre',
      'u.apellido as actorApellido',
    ])
    .where('h.paciente_id', '=', pacienteId)
    .where('h.tabla', '=', tabla)
    .where('h.registro_id', '=', registroId)
    .orderBy('h.version', 'desc')
    .execute();

  return filas.map(({ version, operacion, instantanea, registradoEn, actorId, actorNombre, actorApellido }) => ({
    version,
    operacion: operacion === 'I' ? 'alta' : 'modificacion',
    registradoEn,
    actor: actorId ? { usuarioId: actorId, nombre: actorNombre, apellido: actorApellido } : null,
    datos: Object.fromEntries(
      Object.entries(instantanea as Record<string, unknown>)
        .filter(([clave]) => !OCULTAS.has(clave))
        .map(([clave, valor]) => [aCamel(clave), valor]),
    ),
  }));
}
