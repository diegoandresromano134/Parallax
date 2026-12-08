import { Injectable, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import type { AccesoPaciente } from '../historia-clinica/acceso-historia.service.js';
import { leerReglas } from '../historia-clinica/motor-reglas.js';
import { type FuenteMedicacion, type MedicamentoActivo, MotorReglasService } from '../historia-clinica/motor-reglas.service.js';

/**
 * Le da al motor de reglas (módulo B) la medicación vigente: un elemento por
 * principio activo, con sus reglas (alimentos a evitar o vigilar,
 * advertencias). Se registra al iniciar el módulo.
 */
@Injectable()
export class FuenteMedicacionService implements FuenteMedicacion, OnModuleInit {
  constructor(private readonly motor: MotorReglasService) {}

  onModuleInit(): void {
    this.motor.registrarFuenteMedicacion(this);
  }

  /** Con la visibilidad del actor (RLS): sin los tratamientos reservados que no ve. */
  async medicamentosActivos(trx: Trx, acceso: AccesoPaciente): Promise<MedicamentoActivo[]> {
    const { rows } = await sql<{ codigo: string; nombre: string; reglas: unknown; compartirConIa: boolean }>`
      select p.codigo, p.nombre, p.reglas, bool_or(t.compartir_con_ia) as "compartirConIa"
        from clinica.tratamientos t
       cross join lateral vademecum.principios_de(t.medicamento_id, t.principio_activo_id) as x(principio_id)
        join vademecum.principios_activos p on p.id = x.principio_id
       where t.paciente_id = ${acceso.pacienteId}
         and clinica.tratamiento_vigente(t)
       group by p.id
       order by p.codigo`.execute(trx);
    return rows.map((p) => ({
      medicamento: p.codigo,
      nombre: p.nombre,
      reglas: leerReglas(`principio activo ${p.codigo}`, p.reglas),
      compartirConIa: p.compartirConIa,
    }));
  }
}
