import { sql } from 'kysely';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';
import { nivelCritico } from './evaluacion.js';
import type { MedicionEntrante, OrigenBiometrico, TipoBiometrico } from './tipos-biometricos.js';

/**
 * Guardado de mediciones que llegan de una plataforma o de un equipo.
 *
 * - Idempotente: cada medición se identifica por (paciente, origen,
 *   origen_id). Reenviarla no duplica; si cambió, se actualiza.
 * - Lo que la persona dio de baja en Nexia no vuelve aunque el origen lo
 *   reenvíe.
 * - La fecha de medición es inmutable (es la clave de partición): si el
 *   origen la corrige, el registro anterior se da de baja y se guarda uno nuevo.
 * - Si la misma medición ya llegó por otro origen (± 2 minutos, mismo valor
 *   con 1 % de tolerancia), se guarda marcada como duplicada: queda a la vista
 *   pero no cuenta en los resúmenes ni avisa dos veces.
 *
 * La tabla está particionada y no admite un índice único por origen, así que
 * el lote corre con un bloqueo por paciente y origen.
 */

export interface MedicionCritica {
  registroId: string;
  tipo: TipoBiometrico;
  nivel: 'muy_bajo' | 'muy_alto';
  medidoEn: Date;
}

export interface ResultadoGuardado {
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  /** Mediciones que la persona había dado de baja (no se reviven). */
  omitidas: number;
  /** Guardadas como duplicado de una medición de otro origen. */
  duplicadas: number;
  /** Valores críticos de las últimas 24 horas entre las guardadas (sin duplicados). */
  criticas: MedicionCritica[];
  /** Id de cada medición guardada o actualizada, por origen_id. */
  ids: Map<string, string>;
}

/** Ventana y tolerancia para reconocer la misma medición llegada por dos orígenes. */
export const VENTANA_DUPLICADO_MINUTOS = 2;

const CRITICO_RECIENTE_MS = 24 * 3_600_000;
const LOTE_CONSULTA = 1000;

interface Existente {
  id: string;
  origenId: string;
  tipo: TipoBiometrico;
  medidoEn: Date;
  medidoHasta: Date | null;
  valor: number;
  valorSecundario: number | null;
  fuente: Record<string, unknown>;
  detalle: Record<string, unknown>;
  eliminadoEn: Date | null;
  motivoBaja: 'usuario' | 'origen' | null;
}

export async function bloquearOrigen(trx: Trx, pacienteId: string, origen: OrigenBiometrico): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`biometria|${pacienteId}|${origen}`}, 0))`.execute(trx);
}

export async function guardarMediciones(
  trx: Trx,
  pacienteId: string,
  origen: Exclude<OrigenBiometrico, 'manual'>,
  entrantes: readonly MedicionEntrante[],
  ahora = new Date(),
): Promise<ResultadoGuardado> {
  const resultado: ResultadoGuardado = {
    nuevas: 0,
    actualizadas: 0,
    sinCambios: 0,
    omitidas: 0,
    duplicadas: 0,
    criticas: [],
    ids: new Map(),
  };
  if (entrantes.length === 0) return resultado;

  await bloquearOrigen(trx, pacienteId, origen);

  // Si el lote repite un identificador, vale la última versión.
  const porOrigenId = new Map(entrantes.map((m) => [m.origenId, m]));
  const existentes = await buscarPorOrigen(trx, pacienteId, origen, [...porOrigenId.keys()]);

  const altas: MedicionEntrante[] = [];
  const bajasPorCorreccion: Existente[] = [];

  for (const medicion of porOrigenId.values()) {
    const previas = existentes.get(medicion.origenId) ?? [];
    if (previas.some((p) => p.motivoBaja === 'usuario')) {
      resultado.omitidas++;
      continue;
    }
    const vigente = previas.find((p) => p.eliminadoEn === null);
    if (!vigente) {
      altas.push(medicion);
      continue;
    }
    if (esAnterior(medicion.fuente, vigente.fuente)) {
      resultado.sinCambios++;
      resultado.ids.set(medicion.origenId, vigente.id);
      continue;
    }
    if (vigente.tipo !== medicion.tipo || vigente.medidoEn.getTime() !== medicion.medidoEn.getTime()) {
      bajasPorCorreccion.push(vigente);
      altas.push(medicion);
      continue;
    }
    if (igual(vigente, medicion)) {
      resultado.sinCambios++;
      resultado.ids.set(medicion.origenId, vigente.id);
      continue;
    }
    await trx
      .updateTable('clinica.registros_biometricos')
      .set({
        medido_hasta: medicion.medidoHasta,
        valor: medicion.valor,
        valor_secundario: medicion.valorSecundario,
        fuente: comoJson(medicion.fuente),
        detalle: comoJson(medicion.detalle),
      })
      .where('id', '=', vigente.id)
      .where('medido_en', '=', vigente.medidoEn)
      .execute();
    resultado.actualizadas++;
    resultado.ids.set(medicion.origenId, vigente.id);
    agregarCritica(resultado, vigente.id, medicion, ahora, nivelCritico(vigente.tipo, vigente.valor, vigente.valorSecundario));
  }

  if (bajasPorCorreccion.length > 0) {
    await darDeBaja(
      trx,
      pacienteId,
      bajasPorCorreccion.map((e) => e.id),
      'origen',
    );
    resultado.actualizadas += bajasPorCorreccion.length;
  }

  if (altas.length > 0) {
    const duplicados = await buscarDuplicados(trx, pacienteId, origen, altas);
    const insertadas = await insertar(trx, pacienteId, origen, altas, duplicados);
    for (const [i, medicion] of altas.entries()) {
      const id = insertadas[i]!;
      resultado.ids.set(medicion.origenId, id);
      if (duplicados.has(i)) {
        resultado.duplicadas++;
      } else {
        agregarCritica(resultado, id, medicion, ahora, null);
      }
    }
    resultado.nuevas += altas.length - bajasPorCorreccion.length;
  }

  return resultado;
}

/** Baja de mediciones que el origen informó como borradas. Devuelve cuántas se dieron de baja. */
export async function darDeBajaPorOrigen(
  trx: Trx,
  pacienteId: string,
  origen: Exclude<OrigenBiometrico, 'manual'>,
  origenIds: readonly string[],
): Promise<number> {
  if (origenIds.length === 0) return 0;
  await bloquearOrigen(trx, pacienteId, origen);
  const { rows } = await sql<{ id: string }>`
    select id
      from clinica.registros_biometricos
     where paciente_id = ${pacienteId}
       and origen = ${origen}::clinica.origen_biometrico
       and origen_id = any (${[...origenIds]}::text[])
       and eliminado_en is null`.execute(trx);
  await darDeBaja(
    trx,
    pacienteId,
    rows.map((r) => r.id),
    'origen',
  );
  return rows.length;
}

/**
 * Baja lógica. Si alguna era la medición principal de duplicados de otros
 * orígenes, el duplicado más antiguo pasa a ser la principal (y los demás
 * pasan a apuntarle), para que el dato siga contando en los resúmenes.
 */
export async function darDeBaja(
  trx: Trx,
  pacienteId: string,
  ids: readonly string[],
  motivo: 'usuario' | 'origen',
): Promise<void> {
  if (ids.length === 0) return;
  await sql`
    update clinica.registros_biometricos
       set eliminado_en = now(), motivo_baja = ${motivo}::clinica.motivo_baja_biometrica
     where paciente_id = ${pacienteId}
       and id = any (${[...ids]}::uuid[])
       and eliminado_en is null`.execute(trx);
  await sql`
    with promovidos as (
      select distinct on (r.duplicado_de) r.id, r.medido_en, r.duplicado_de as anterior
        from clinica.registros_biometricos r
       where r.paciente_id = ${pacienteId}
         and r.duplicado_de = any (${[...ids]}::uuid[])
         and r.eliminado_en is null
       order by r.duplicado_de, r.creado_en, r.id
    ), principales as (
      update clinica.registros_biometricos r
         set duplicado_de = null
        from promovidos p
       where r.id = p.id and r.medido_en = p.medido_en
      returning r.id, p.anterior
    )
    update clinica.registros_biometricos r
       set duplicado_de = principales.id
      from principales
     where r.paciente_id = ${pacienteId}
       and r.duplicado_de = principales.anterior
       and r.id <> principales.id
       and r.eliminado_en is null`.execute(trx);
}

/**
 * Para cada medición nueva, la misma medición ya guardada desde otro origen
 * (índice en `mediciones` → id de la principal). Los pasos no se comparan:
 * son totales diarios de una plataforma.
 */
export async function buscarDuplicados(
  trx: Trx,
  pacienteId: string,
  origen: OrigenBiometrico,
  mediciones: readonly Pick<MedicionEntrante, 'tipo' | 'medidoEn' | 'valor' | 'valorSecundario'>[],
): Promise<Map<number, string>> {
  const candidatas = mediciones.map((m, i) => ({ ...m, i })).filter((m) => m.tipo !== 'pasos');
  if (candidatas.length === 0) return new Map();
  const { rows } = await sql<{ i: number; id: string }>`
    select n.i::int as i, c.id
      from unnest(
             ${candidatas.map((m) => m.i)}::int[],
             ${candidatas.map((m) => m.tipo)}::text[],
             ${candidatas.map((m) => m.medidoEn.toISOString())}::timestamptz[],
             ${candidatas.map((m) => m.valor)}::numeric[],
             ${candidatas.map((m) => m.valorSecundario)}::numeric[]
           ) as n(i, tipo, medido_en, valor, secundario)
     cross join lateral (
       select r.id
         from clinica.registros_biometricos r
        where r.paciente_id = ${pacienteId}
          and r.tipo = n.tipo::clinica.tipo_biometrico
          and r.origen <> ${origen}::clinica.origen_biometrico
          and r.eliminado_en is null
          and r.duplicado_de is null
          and r.medido_en between n.medido_en - make_interval(mins => ${VENTANA_DUPLICADO_MINUTOS})
                              and n.medido_en + make_interval(mins => ${VENTANA_DUPLICADO_MINUTOS})
          and abs(r.valor - n.valor) <= greatest(abs(n.valor) * 0.01, 0.1)
          and (n.secundario is null or abs(r.valor_secundario - n.secundario) <= greatest(abs(n.secundario) * 0.01, 1))
        order by abs(extract(epoch from r.medido_en - n.medido_en)), r.id
        limit 1
     ) c`.execute(trx);
  return new Map(rows.map((r) => [r.i, r.id]));
}

// -----------------------------------------------------------------------------

async function buscarPorOrigen(
  trx: Trx,
  pacienteId: string,
  origen: OrigenBiometrico,
  origenIds: string[],
): Promise<Map<string, Existente[]>> {
  const porId = new Map<string, Existente[]>();
  for (let desde = 0; desde < origenIds.length; desde += LOTE_CONSULTA) {
    const { rows } = await sql<Existente>`
      select id,
             origen_id as "origenId",
             tipo,
             medido_en as "medidoEn",
             medido_hasta as "medidoHasta",
             valor::float8 as valor,
             valor_secundario::float8 as "valorSecundario",
             fuente,
             detalle,
             eliminado_en as "eliminadoEn",
             motivo_baja as "motivoBaja"
        from clinica.registros_biometricos
       where paciente_id = ${pacienteId}
         and origen = ${origen}::clinica.origen_biometrico
         and origen_id = any (${origenIds.slice(desde, desde + LOTE_CONSULTA)}::text[])`.execute(trx);
    for (const fila of rows) {
      porId.set(fila.origenId, [...(porId.get(fila.origenId) ?? []), fila]);
    }
  }
  return porId;
}

async function insertar(
  trx: Trx,
  pacienteId: string,
  origen: OrigenBiometrico,
  mediciones: readonly MedicionEntrante[],
  duplicados: Map<number, string>,
): Promise<string[]> {
  const ids: string[] = [];
  for (let desde = 0; desde < mediciones.length; desde += LOTE_CONSULTA) {
    const filas = await trx
      .insertInto('clinica.registros_biometricos')
      .values(
        mediciones.slice(desde, desde + LOTE_CONSULTA).map((m, j) => ({
          paciente_id: pacienteId,
          tipo: m.tipo,
          medido_en: m.medidoEn,
          medido_hasta: m.medidoHasta,
          zona_horaria: m.zonaHoraria,
          valor: m.valor,
          valor_secundario: m.valorSecundario,
          origen,
          origen_id: m.origenId,
          dispositivo_id: m.dispositivoId,
          fuente: comoJson(m.fuente),
          detalle: comoJson(m.detalle),
          duplicado_de: duplicados.get(desde + j) ?? null,
        })),
      )
      .returning('id')
      .execute();
    ids.push(...filas.map((f) => f.id));
  }
  return ids;
}

/** El origen informa una versión anterior a la guardada (Health Connect: lastModifiedTime). */
function esAnterior(nueva: Record<string, unknown>, guardada: Record<string, unknown>): boolean {
  const [a, b] = [nueva['modificadoEn'], guardada['modificadoEn']];
  return typeof a === 'string' && typeof b === 'string' && Date.parse(a) < Date.parse(b);
}

function igual(guardada: Existente, nueva: MedicionEntrante): boolean {
  return (
    guardada.valor === nueva.valor &&
    guardada.valorSecundario === nueva.valorSecundario &&
    (guardada.medidoHasta?.getTime() ?? null) === (nueva.medidoHasta?.getTime() ?? null) &&
    jsonCanonico(guardada.detalle) === jsonCanonico(nueva.detalle) &&
    jsonCanonico(guardada.fuente) === jsonCanonico(nueva.fuente)
  );
}

/** JSON con las claves ordenadas (jsonb no conserva el orden de las claves). */
export function jsonCanonico(valor: unknown): string {
  return JSON.stringify(valor, (_clave, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

function agregarCritica(
  resultado: ResultadoGuardado,
  registroId: string,
  medicion: MedicionEntrante,
  ahora: Date,
  nivelAnterior: 'muy_bajo' | 'muy_alto' | null,
): void {
  const nivel = nivelCritico(medicion.tipo, medicion.valor, medicion.valorSecundario);
  if (nivel && nivel !== nivelAnterior && ahora.getTime() - medicion.medidoEn.getTime() <= CRITICO_RECIENTE_MS) {
    resultado.criticas.push({ registroId, tipo: medicion.tipo, nivel, medidoEn: medicion.medidoEn });
  }
}
