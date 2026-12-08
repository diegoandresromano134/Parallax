import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson } from '../../nucleo/base-de-datos/tipos-db.js';
import { type AccesoPaciente, AccesoHistoria, exigirEscrituraReservados } from '../historia-clinica/acceso-historia.service.js';
import { historialDe } from '../historia-clinica/historial-cambios.js';
import { MotorReglasService } from '../historia-clinica/motor-reglas.service.js';
import {
  type CambioRegistroBiometrico,
  esquemaDetalleManual,
  type FiltroRegistros,
  type FiltroResumen,
  type NuevoRegistroBiometrico,
} from './esquemas-biometria.js';
import {
  type Evaluacion,
  evaluar,
  GMI_COBERTURA_MINIMA,
  GMI_DIAS_MINIMOS,
  indicadorGestionGlucosa,
  type Nivel,
  NIVELES,
  type RangoObjetivo,
} from './evaluacion.js';
import { buscarDuplicados, darDeBaja } from './mediciones.js';
import {
  DECIMALES_BIOMETRICOS,
  type OrigenBiometrico,
  redondearBiometrico,
  type TipoBiometrico,
  UNIDAD_BIOMETRICA,
  valorPlausible,
} from './tipos-biometricos.js';

const DIA_MS = 86_400_000;

export interface RegistroBiometrico {
  id: string;
  tipo: TipoBiometrico;
  unidad: string;
  medidoEn: Date;
  medidoHasta: Date | null;
  zonaHoraria: string;
  valor: number;
  valorSecundario: number | null;
  origen: OrigenBiometrico;
  dispositivoId: string | null;
  fuente: Record<string, unknown>;
  detalle: Record<string, unknown>;
  /** Medición principal de la que este registro es un duplicado llegado por otro origen. */
  duplicadoDe: string | null;
  nota: string | null;
  esReservado: boolean;
  version: number;
  creadoEn: Date;
  actualizadoEn: Date;
  evaluacion: Evaluacion;
}

type Fila = Omit<RegistroBiometrico, 'unidad' | 'evaluacion'>;

const COLUMNAS = sql`
  r.id,
  r.tipo,
  r.medido_en as "medidoEn",
  r.medido_hasta as "medidoHasta",
  r.zona_horaria as "zonaHoraria",
  r.valor::float8 as valor,
  r.valor_secundario::float8 as "valorSecundario",
  r.origen,
  r.dispositivo_id as "dispositivoId",
  r.fuente,
  r.detalle,
  r.duplicado_de as "duplicadoDe",
  r.nota,
  r.es_reservado as "esReservado",
  r.version,
  r.creado_en as "creadoEn",
  r.actualizado_en as "actualizadoEn"`;

/**
 * Registros biométricos (clinica.registros_biometricos): carga manual,
 * listado con la evaluación de cada medición, resumen de un período y
 * baja. Las mediciones de Apple Salud, Health Connect y equipos Bluetooth
 * entran por SincronizacionService y DispositivosService.
 */
@Injectable()
export class RegistrosBiometricosService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly motor: MotorReglasService,
  ) {}

  listar(actorId: string, usuarioId: string, filtro: FiltroRegistros, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'registros_biometricos' } },
      async (trx, acceso) => {
        const cursor = filtro.cursor ? leerCursor(filtro.cursor) : null;
        const { rows } = await sql<Fila>`
          select ${COLUMNAS}
            from clinica.registros_biometricos r
           where r.paciente_id = ${acceso.pacienteId}
             and r.eliminado_en is null
             and r.medido_en >= ${filtro.desde}::timestamptz
             and r.medido_en < ${filtro.hasta}::timestamptz
             ${filtro.tipo ? sql`and r.tipo = ${filtro.tipo}::clinica.tipo_biometrico` : sql``}
             ${filtro.origen ? sql`and r.origen = ${filtro.origen}::clinica.origen_biometrico` : sql``}
             ${filtro.incluirDuplicados ? sql`` : sql`and r.duplicado_de is null`}
             ${cursor ? sql`and (r.medido_en, r.id) < (${cursor.medidoEn}::timestamptz, ${cursor.id}::uuid)` : sql``}
           order by r.medido_en desc, r.id desc
           limit ${filtro.limite + 1}`.execute(trx);
        const pagina = rows.slice(0, filtro.limite);
        const ultimo = pagina.at(-1);
        const rangos = await this.rangos(trx, acceso);
        return {
          registros: pagina.map((fila) => conEvaluacion(fila, rangos)),
          siguiente: rows.length > filtro.limite && ultimo ? escribirCursor(ultimo.medidoEn, ultimo.id) : null,
        };
      },
    );
  }

  obtener(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId: registroId, detalle: { recurso: 'registros_biometricos' } },
      async (trx, acceso) => conEvaluacion(await this.buscar(trx, acceso.pacienteId, registroId), await this.rangos(trx, acceso)),
    );
  }

  registrar(actorId: string, usuarioId: string, datos: NuevoRegistroBiometrico, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        detalle: { recurso: 'registros_biometricos', operacion: 'alta', tipo: datos.tipo },
      },
      async (trx, acceso) => {
        exigirEscrituraReservados(acceso, datos.esReservado);
        const valor = redondearBiometrico(datos.tipo, datos.valor);
        const valorSecundario = datos.valorSecundario === null ? null : redondearBiometrico(datos.tipo, datos.valorSecundario);
        const medidoEn = new Date(datos.medidoEn);
        const [duplicadoDe] = (
          await buscarDuplicados(trx, acceso.pacienteId, 'manual', [{ tipo: datos.tipo, medidoEn, valor, valorSecundario }])
        ).values();

        const { id } = await trx
          .insertInto('clinica.registros_biometricos')
          .values({
            paciente_id: acceso.pacienteId,
            tipo: datos.tipo,
            medido_en: medidoEn,
            medido_hasta: datos.medidoHasta ?? null,
            zona_horaria: datos.zonaHoraria,
            valor,
            valor_secundario: valorSecundario,
            origen: 'manual',
            detalle: comoJson(datos.detalle),
            duplicado_de: duplicadoDe ?? null,
            nota: datos.nota,
            es_reservado: datos.esReservado,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return conEvaluacion(await this.buscar(trx, acceso.pacienteId, id), await this.rangos(trx, acceso));
      },
    );
  }

  actualizar(actorId: string, usuarioId: string, registroId: string, datos: CambioRegistroBiometrico, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'registros_biometricos', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, registroId, datos.version);
        exigirEscrituraReservados(acceso, actual.esReservado || datos.esReservado === true);

        const cambiaMedicion = datos.valor !== undefined || datos.valorSecundario !== undefined || datos.detalle !== undefined;
        if (cambiaMedicion && actual.origen !== 'manual') {
          // El valor es el del origen: se corrige allá (o se da de baja acá).
          throw new ConflictException({ codigo: 'registro_sincronizado' });
        }
        const valor = datos.valor === undefined ? actual.valor : redondearBiometrico(actual.tipo, datos.valor);
        const valorSecundario =
          datos.valorSecundario === undefined
            ? actual.valorSecundario
            : datos.valorSecundario === null
              ? null
              : redondearBiometrico(actual.tipo, datos.valorSecundario);
        if (!valorPlausible(actual.tipo, valor, valorSecundario)) {
          throw new UnprocessableEntityException({ codigo: 'valor_fuera_de_rango' });
        }
        if (datos.detalle !== undefined && !esquemaDetalleManual(actual.tipo).safeParse(datos.detalle).success) {
          throw new UnprocessableEntityException({ codigo: 'detalle_invalido' });
        }

        await trx
          .updateTable('clinica.registros_biometricos')
          .set({
            valor: datos.valor === undefined ? undefined : valor,
            valor_secundario: datos.valorSecundario === undefined ? undefined : valorSecundario,
            detalle: datos.detalle === undefined ? undefined : comoJson(datos.detalle),
            nota: datos.nota,
            es_reservado: datos.esReservado,
          })
          .where('id', '=', actual.id)
          .where('medido_en', '=', actual.medidoEn)
          .execute();
        return conEvaluacion(await this.buscar(trx, acceso.pacienteId, actual.id), await this.rangos(trx, acceso));
      },
    );
  }

  /**
   * Baja lógica, también de mediciones sincronizadas: no vuelven aunque la
   * plataforma o el equipo las reenvíen. Queda en el historial con quién la hizo.
   */
  eliminar(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'registros_biometricos', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.bloquear(trx, acceso.pacienteId, registroId);
        exigirEscrituraReservados(acceso, actual.esReservado);
        await darDeBaja(trx, acceso.pacienteId, [actual.id], 'usuario');
      },
    );
  }

  historial(actorId: string, usuarioId: string, registroId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.lectura',
        controlPleno: true,
        origen,
        recursoId: registroId,
        detalle: { recurso: 'registros_biometricos.historial' },
      },
      (trx, acceso) => historialDe(trx, acceso.pacienteId, 'registros_biometricos', registroId),
    );
  }

  /**
   * Resumen de un tipo en un período de días locales: cantidad, mínimo,
   * máximo, promedio, desvío y coeficiente de variación; distribución por
   * nivel frente al objetivo; totales por día (pasos) o promedios por día; y,
   * para la glucemia con monitor continuo, el GMI. Excluye duplicados y bajas.
   */
  resumen(actorId: string, usuarioId: string, filtro: FiltroResumen, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'registros_biometricos.resumen', tipo: filtro.tipo } },
      async (trx, acceso) => {
        const { rows } = await sql<{ valor: number; secundario: number | null; fecha: string; muestra: string | null }>`
          select r.valor::float8 as valor,
                 r.valor_secundario::float8 as secundario,
                 (r.medido_en at time zone ${filtro.zonaHoraria})::date::text as fecha,
                 r.detalle ->> 'muestra' as muestra
            from clinica.registros_biometricos r
           where r.paciente_id = ${acceso.pacienteId}
             and r.tipo = ${filtro.tipo}::clinica.tipo_biometrico
             and r.eliminado_en is null
             and r.duplicado_de is null
             and r.medido_en >= (${filtro.desde}::date::timestamp at time zone ${filtro.zonaHoraria})
             and r.medido_en < ((${filtro.hasta}::date + 1)::timestamp at time zone ${filtro.zonaHoraria})
           order by r.medido_en`.execute(trx);
        return resumir(filtro, rows, await this.rangos(trx, acceso));
      },
    );
  }

  // ---------------------------------------------------------------------------

  private async rangos(trx: Trx, acceso: AccesoPaciente): Promise<RangoObjetivo[]> {
    return (await this.motor.reglasDe(trx, acceso)).restricciones.rangosObjetivo;
  }

  private async bloquear(trx: Trx, pacienteId: string, registroId: string, version?: number) {
    const { rows } = await sql<Fila>`
      select ${COLUMNAS}
        from clinica.registros_biometricos r
       where r.id = ${registroId}
         and r.paciente_id = ${pacienteId}
         and r.eliminado_en is null
         for update`.execute(trx);
    const actual = rows[0];
    if (!actual) {
      throw new NotFoundException({ codigo: 'registro_no_encontrado' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, registroId: string): Promise<Fila> {
    const { rows } = await sql<Fila>`
      select ${COLUMNAS}
        from clinica.registros_biometricos r
       where r.id = ${registroId}
         and r.paciente_id = ${pacienteId}
         and r.eliminado_en is null`.execute(trx);
    if (!rows[0]) {
      throw new NotFoundException({ codigo: 'registro_no_encontrado' });
    }
    return rows[0];
  }
}

function conEvaluacion(fila: Fila, rangos: readonly RangoObjetivo[]): RegistroBiometrico {
  return {
    ...fila,
    unidad: UNIDAD_BIOMETRICA[fila.tipo],
    evaluacion: evaluar(fila.tipo, fila.valor, fila.valorSecundario, rangos),
  };
}

/** Cursor opaco (base64url) con la fecha y el id del último registro de la página. */
function escribirCursor(medidoEn: Date, id: string): string {
  return Buffer.from(JSON.stringify([medidoEn.toISOString(), id])).toString('base64url');
}

function leerCursor(cursor: string): { medidoEn: string; id: string } {
  try {
    const [medidoEn, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (
      typeof medidoEn === 'string' &&
      !Number.isNaN(Date.parse(medidoEn)) &&
      typeof id === 'string' &&
      /^[0-9a-f-]{36}$/i.test(id)
    ) {
      return { medidoEn, id };
    }
  } catch {
    // cae al error de abajo
  }
  throw new UnprocessableEntityException({ codigo: 'cursor_invalido' });
}

// -----------------------------------------------------------------------------
// Resumen
// -----------------------------------------------------------------------------

interface Estadisticas {
  minimo: number;
  maximo: number;
  promedio: number;
  desvio: number | null;
  /** Desvío / promedio, en %. */
  coeficienteVariacion: number | null;
}

function estadisticas(valores: readonly number[], decimales: number): Estadisticas | null {
  if (valores.length === 0) return null;
  const promedio = valores.reduce((a, b) => a + b, 0) / valores.length;
  const desvio =
    valores.length > 1 ? Math.sqrt(valores.reduce((a, v) => a + (v - promedio) ** 2, 0) / (valores.length - 1)) : null;
  const redondear = (v: number, d = decimales) => Number(v.toFixed(d));
  return {
    minimo: Math.min(...valores),
    maximo: Math.max(...valores),
    promedio: redondear(promedio),
    desvio: desvio === null ? null : redondear(desvio),
    coeficienteVariacion: desvio === null || promedio === 0 ? null : redondear((desvio / promedio) * 100, 1),
  };
}

export function resumir(
  filtro: Pick<FiltroResumen, 'tipo' | 'desde' | 'hasta' | 'zonaHoraria'>,
  filas: readonly { valor: number; secundario: number | null; fecha: string; muestra: string | null }[],
  rangos: readonly RangoObjetivo[],
) {
  const { tipo } = filtro;
  const decimales = DECIMALES_BIOMETRICOS[tipo];
  const dias = Math.round((Date.parse(filtro.hasta) - Date.parse(filtro.desde)) / DIA_MS) + 1;

  const porFecha = new Map<string, number[]>();
  for (const fila of filas) {
    porFecha.set(fila.fecha, [...(porFecha.get(fila.fecha) ?? []), fila.valor]);
  }
  const suma = (lista: readonly number[]) => lista.reduce((a, b) => a + b, 0);
  const porDia = [...porFecha.entries()].map(([fecha, valores]) =>
    tipo === 'pasos'
      ? { fecha, mediciones: valores.length, total: suma(valores) }
      : {
          fecha,
          mediciones: valores.length,
          promedio: Number((suma(valores) / valores.length).toFixed(decimales + 1)),
          minimo: Math.min(...valores),
          maximo: Math.max(...valores),
        },
  );

  // Los pasos se resumen por total diario; el resto, por medición.
  const valores = tipo === 'pasos' ? [...porFecha.values()].map(suma) : filas.map((f) => f.valor);

  const conteo = new Map<Nivel, number>();
  let objetivo: Evaluacion['objetivo'] = null;
  if (tipo !== 'pasos') {
    for (const fila of filas) {
      const evaluacion = evaluar(tipo, fila.valor, fila.secundario, rangos);
      objetivo ??= evaluacion.objetivo;
      if (evaluacion.nivel) conteo.set(evaluacion.nivel, (conteo.get(evaluacion.nivel) ?? 0) + 1);
    }
  }
  const evaluadas = [...conteo.values()].reduce((a, b) => a + b, 0);

  // GMI: solo con monitor continuo, 14 días o más y datos en el 70 % de ellos.
  let gmi: { valor: number; promedio: number; diasConDatos: number } | null = null;
  if (tipo === 'glucemia' && dias >= GMI_DIAS_MINIMOS) {
    const continuas = filas.filter((f) => f.muestra === 'intersticial');
    const diasConDatos = new Set(continuas.map((f) => f.fecha)).size;
    if (continuas.length > 0 && diasConDatos >= dias * GMI_COBERTURA_MINIMA) {
      const promedio = continuas.reduce((a, f) => a + f.valor, 0) / continuas.length;
      gmi = { valor: indicadorGestionGlucosa(promedio), promedio: Math.round(promedio), diasConDatos };
    }
  }

  return {
    tipo,
    unidad: UNIDAD_BIOMETRICA[tipo],
    desde: filtro.desde,
    hasta: filtro.hasta,
    zonaHoraria: filtro.zonaHoraria,
    dias,
    mediciones: filas.length,
    diasConDatos: porFecha.size,
    /** Pasos: sobre los totales diarios. Presión: sobre la sistólica (la diastólica va en `secundario`). */
    estadisticas: estadisticas(valores, decimales + 1),
    secundario:
      tipo === 'presion_arterial' ? estadisticas(filas.map((f) => f.secundario ?? 0), decimales + 1) : undefined,
    /** Porcentaje de mediciones en cada nivel (con monitor continuo equivale al tiempo en cada rango). */
    distribucion:
      evaluadas > 0
        ? Object.fromEntries(NIVELES.map((n) => [n, Number((((conteo.get(n) ?? 0) / evaluadas) * 100).toFixed(1))]))
        : null,
    objetivo,
    gmi,
    porDia,
  };
}
