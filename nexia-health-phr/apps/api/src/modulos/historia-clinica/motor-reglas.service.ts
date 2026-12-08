import { Injectable } from '@nestjs/common';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { DOCUMENTOS_LEGALES } from '../cuentas/documentos-legales.js';
import type { AccesoPaciente } from './acceso-historia.service.js';
import { type EntradaMotor, evaluarReglas, huella, leerReglas, type Regla, type Restricciones } from './motor-reglas.js';
import { ValidadorParametros } from './validador-parametros.js';

/** Toggle activo, con sus reglas interpretadas y los parámetros por defecto aplicados. */
export interface ToggleActivo {
  patologia: string;
  nombre: string;
  versionReglas: number;
  reglas: Regla[];
  parametros: Record<string, unknown>;
  compartirConIa: boolean;
  estadoClinico: string;
  severidad: string | null;
}

/** Principio activo de un tratamiento vigente, con las reglas que aporta al motor. */
export interface MedicamentoActivo {
  /** Código del principio activo. */
  medicamento: string;
  nombre: string;
  reglas: Regla[];
  /** Algún tratamiento vigente con este principio se comparte con la IA. */
  compartirConIa: boolean;
}

/**
 * Fuente de la medicación vigente. La implementa el módulo de medicación (C)
 * y se registra al arrancar: así este módulo no consulta tablas ajenas.
 */
export interface FuenteMedicacion {
  medicamentosActivos(trx: Trx, acceso: AccesoPaciente): Promise<MedicamentoActivo[]>;
}

export interface ReglasPaciente {
  /** Cambia cuando cambia cualquier dato de la respuesta (va también como ETag). */
  huella: string;
  patologiasActivas: { patologia: string; nombre: string; versionReglas: number }[];
  /** Principios activos de los tratamientos vigentes. */
  medicamentosActivos: { medicamento: string; nombre: string }[];
  /** Reglas de seguridad: se aplican con todo toggle activo y todo tratamiento vigente, haya o no consentimiento para IA. */
  restricciones: Restricciones;
  /**
   * Lo que puede ir al contexto del asistente de IA: solo con el
   * consentimiento `procesamiento_ia` vigente, y solo los toggles y
   * tratamientos que la persona decidió compartir (`compartirConIa`). Sin
   * notas libres ni medicamentos fuera del vademécum.
   */
  contextoIa: {
    habilitado: boolean;
    patologias: {
      patologia: string;
      nombre: string;
      estadoClinico: string;
      severidad: string | null;
      parametros: Record<string, unknown>;
    }[];
    medicamentos: { medicamento: string; nombre: string }[];
  };
}

/**
 * Reglas vigentes de un paciente, calculadas en el momento a partir de sus
 * toggles y de su medicación vigente: un cambio se refleja en la respuesta
 * siguiente ("tiempo real"), sin cachés del lado del servidor. Además, cada
 * cambio publica un evento en el outbox para los consumidores asíncronos.
 *
 * Se calcula con la visibilidad del actor (RLS): quien no ve datos
 * reservados obtiene las reglas sin las patologías ni los tratamientos reservados.
 *
 * Lo usan los módulos que aplican reglas: medicación (C), escáner
 * nutricional (D), asistente de IA (E) y laboratorio (F).
 */
@Injectable()
export class MotorReglasService {
  private fuenteMedicacion: FuenteMedicacion | null = null;

  constructor(private readonly validador: ValidadorParametros) {}

  /** La llama el módulo de medicación al iniciar. */
  registrarFuenteMedicacion(fuente: FuenteMedicacion): void {
    this.fuenteMedicacion = fuente;
  }

  /** Toggles activos visibles para el actor, ordenados por código. */
  async togglesActivos(trx: Trx, acceso: AccesoPaciente): Promise<ToggleActivo[]> {
    const filas = await trx
      .selectFrom('clinica.perfil_cronicidad as pc')
      .innerJoin('clinica.patologias as p', 'p.id', 'pc.patologia_id')
      .select([
        'p.codigo',
        'p.nombre',
        'p.reglas',
        'p.esquema_parametros',
        'p.version_reglas',
        'pc.parametros',
        'pc.compartir_con_ia',
        'pc.estado_clinico',
        'pc.severidad',
      ])
      .where('pc.paciente_id', '=', acceso.pacienteId)
      .where('pc.activo', '=', true)
      .orderBy('p.codigo')
      .execute();

    return filas.map((t) => ({
      patologia: t.codigo,
      nombre: t.nombre,
      versionReglas: t.version_reglas,
      reglas: leerReglas(`patología ${t.codigo}`, t.reglas),
      parametros: this.validador.conValoresPorDefecto(
        { codigo: t.codigo, versionReglas: t.version_reglas, esquemaParametros: t.esquema_parametros },
        t.parametros,
      ),
      compartirConIa: t.compartir_con_ia,
      estadoClinico: t.estado_clinico,
      severidad: t.severidad,
    }));
  }

  async reglasDe(trx: Trx, acceso: AccesoPaciente): Promise<ReglasPaciente> {
    const toggles = await this.togglesActivos(trx, acceso);
    const medicamentos = (await this.fuenteMedicacion?.medicamentosActivos(trx, acceso)) ?? [];

    const entradas: EntradaMotor[] = [
      ...toggles.map((t) => ({ patologia: t.patologia, reglas: t.reglas, parametros: t.parametros })),
      ...medicamentos.map((m) => ({ medicamento: m.medicamento, reglas: m.reglas, parametros: {} })),
    ];

    const habilitado = await this.consentimientoIaVigente(trx, acceso.usuarioId);
    const contenido = {
      patologiasActivas: toggles.map(({ patologia, nombre, versionReglas }) => ({ patologia, nombre, versionReglas })),
      medicamentosActivos: medicamentos.map(({ medicamento, nombre }) => ({ medicamento, nombre })),
      restricciones: evaluarReglas(entradas),
      contextoIa: {
        habilitado,
        patologias: habilitado
          ? toggles
              .filter((t) => t.compartirConIa)
              .map((t) => ({
                patologia: t.patologia,
                nombre: t.nombre,
                estadoClinico: t.estadoClinico,
                severidad: t.severidad,
                parametros: t.parametros,
              }))
          : [],
        medicamentos: habilitado
          ? medicamentos.filter((m) => m.compartirConIa).map(({ medicamento, nombre }) => ({ medicamento, nombre }))
          : [],
      },
    };
    return { huella: huella(contenido), ...contenido };
  }

  private async consentimientoIaVigente(trx: Trx, usuarioId: string): Promise<boolean> {
    const fila = await trx
      .selectFrom('identidad.consentimientos')
      .select('id')
      .where('usuario_id', '=', usuarioId)
      .where('tipo', '=', 'procesamiento_ia')
      .where('version', '=', DOCUMENTOS_LEGALES.procesamiento_ia.version)
      .where('revocado_en', 'is', null)
      .executeTakeFirst();
    return fila !== undefined;
  }
}
