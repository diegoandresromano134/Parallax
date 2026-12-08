import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { AccesoHistoria } from '../historia-clinica/acceso-historia.service.js';
import { comandoRacpRegistros } from './ble/gatt.js';
import { interpretarLecturas } from './ble/lecturas.js';
import type { CambioDispositivo, NuevoDispositivo, PedidoLecturas, ServicioBluetooth } from './esquemas-biometria.js';
import { guardarMediciones } from './mediciones.js';

export interface Dispositivo {
  id: string;
  servicio: ServicioBluetooth;
  nombre: string;
  identificadorLocal: string | null;
  fabricante: string | null;
  modelo: string | null;
  numeroSerie: string | null;
  firmware: string | null;
  usuarioEquipo: number | null;
  ultimaSecuencia: number | null;
  ultimaLecturaEn: Date | null;
  creadoEn: Date;
  actualizadoEn: Date;
}

const COLUMNAS = sql`
  d.id,
  d.servicio,
  d.nombre,
  d.identificador_local as "identificadorLocal",
  d.fabricante,
  d.modelo,
  d.numero_serie as "numeroSerie",
  d.firmware,
  d.usuario_equipo as "usuarioEquipo",
  d.ultima_secuencia as "ultimaSecuencia",
  d.ultima_lectura_en as "ultimaLecturaEn",
  d.creado_en as "creadoEn",
  d.actualizado_en as "actualizadoEn"`;

/**
 * Equipos Bluetooth de la persona (glucómetros, balanzas, tensiómetros,
 * termómetros, bandas de frecuencia cardíaca). El teléfono hace la conexión
 * Bluetooth y reenvía los bytes de cada notificación; el servidor los
 * decodifica (formatos estándar del Bluetooth SIG), los guarda y, para los
 * glucómetros, devuelve el comando para pedirle al equipo solo los registros
 * nuevos (Record Access Control Point).
 */
@Injectable()
export class DispositivosService {
  constructor(private readonly acceso: AccesoHistoria) {}

  listar(actorId: string, usuarioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'dispositivos_biometricos' } },
      async (trx, acceso) => {
        const { rows } = await sql<Dispositivo>`
          select ${COLUMNAS}
            from clinica.dispositivos_biometricos d
           where d.paciente_id = ${acceso.pacienteId}
             and d.desvinculado_en is null
           order by d.creado_en, d.id`.execute(trx);
        return rows.map(conComando);
      },
    );
  }

  registrar(actorId: string, usuarioId: string, datos: NuevoDispositivo, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        detalle: { recurso: 'dispositivos_biometricos', operacion: 'alta', servicio: datos.servicio },
      },
      async (trx, acceso) => {
        const { id } = await trx
          .insertInto('clinica.dispositivos_biometricos')
          .values({
            paciente_id: acceso.pacienteId,
            servicio: datos.servicio,
            nombre: datos.nombre,
            identificador_local: datos.identificadorLocal ?? null,
            fabricante: datos.fabricante ?? null,
            modelo: datos.modelo ?? null,
            numero_serie: datos.numeroSerie ?? null,
            firmware: datos.firmware ?? null,
            usuario_equipo: datos.usuarioEquipo ?? null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return conComando(await this.buscar(trx, acceso.pacienteId, id));
      },
    );
  }

  actualizar(actorId: string, usuarioId: string, dispositivoId: string, datos: CambioDispositivo, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: dispositivoId,
        detalle: { recurso: 'dispositivos_biometricos', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        await this.buscar(trx, acceso.pacienteId, dispositivoId, true);
        await trx
          .updateTable('clinica.dispositivos_biometricos')
          .set({
            nombre: datos.nombre,
            fabricante: datos.fabricante,
            modelo: datos.modelo,
            numero_serie: datos.numeroSerie,
            firmware: datos.firmware,
            usuario_equipo: datos.usuarioEquipo,
            ultima_secuencia: datos.reiniciarSecuencia ? null : undefined,
          })
          .where('id', '=', dispositivoId)
          .execute();
        return conComando(await this.buscar(trx, acceso.pacienteId, dispositivoId));
      },
    );
  }

  /** Desvincula el equipo. Sus mediciones quedan; el identificador queda libre para volver a vincularlo. */
  desvincular(actorId: string, usuarioId: string, dispositivoId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: dispositivoId,
        detalle: { recurso: 'dispositivos_biometricos', operacion: 'baja' },
      },
      async (trx, acceso) => {
        await this.buscar(trx, acceso.pacienteId, dispositivoId, true);
        await trx
          .updateTable('clinica.dispositivos_biometricos')
          .set({ desvinculado_en: sql<Date>`now()` })
          .where('id', '=', dispositivoId)
          .execute();
      },
    );
  }

  /** Lecturas que el teléfono recibió del equipo, en el orden en que llegaron. */
  recibirLecturas(actorId: string, usuarioId: string, dispositivoId: string, pedido: PedidoLecturas, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: dispositivoId,
        detalle: { recurso: 'registros_biometricos', operacion: 'lecturas_bluetooth', lecturas: pedido.lecturas.length },
      },
      async (trx, acceso) => {
        // Bloquea el equipo: dos envíos del mismo equipo se procesan de a uno.
        const equipo = await this.buscar(trx, acceso.pacienteId, dispositivoId, true);
        const { mediciones, descartes, ultimaSecuencia } = interpretarLecturas(equipo, pedido.lecturas, pedido.zonaHoraria);
        const guardado = await guardarMediciones(trx, acceso.pacienteId, 'bluetooth', mediciones);

        await trx
          .updateTable('clinica.dispositivos_biometricos')
          .set({
            ultima_secuencia: equipo.servicio === 'glucosa' ? ultimaSecuencia : undefined,
            ultima_lectura_en: mediciones.length > 0 ? sql<Date>`now()` : undefined,
          })
          .where('id', '=', dispositivoId)
          .execute();

        return {
          recibidas: pedido.lecturas.length,
          nuevas: guardado.nuevas,
          actualizadas: guardado.actualizadas,
          sinCambios: guardado.sinCambios,
          omitidas: guardado.omitidas,
          duplicadas: guardado.duplicadas,
          descartadas: descartes,
          criticas: guardado.criticas,
          ultimaSecuencia: equipo.servicio === 'glucosa' ? ultimaSecuencia : null,
          comandoRacp: equipo.servicio === 'glucosa' ? comandoRacp(ultimaSecuencia) : null,
        };
      },
    );
  }

  // ---------------------------------------------------------------------------

  private async buscar(trx: Trx, pacienteId: string, dispositivoId: string, bloquear = false): Promise<Dispositivo> {
    const { rows } = await sql<Dispositivo>`
      select ${COLUMNAS}
        from clinica.dispositivos_biometricos d
       where d.id = ${dispositivoId}
         and d.paciente_id = ${pacienteId}
         and d.desvinculado_en is null
       ${bloquear ? sql`for update` : sql``}`.execute(trx);
    if (!rows[0]) {
      throw new NotFoundException({ codigo: 'dispositivo_no_encontrado' });
    }
    return rows[0];
  }
}

/**
 * Comando (base64) para escribir en el Record Access Control Point del
 * glucómetro: los registros posteriores al último recibido, o todos.
 */
function comandoRacp(ultimaSecuencia: number | null): string {
  const desde = ultimaSecuencia === null || ultimaSecuencia >= 0xffff ? undefined : ultimaSecuencia + 1;
  return Buffer.from(comandoRacpRegistros(desde)).toString('base64');
}

function conComando(dispositivo: Dispositivo) {
  return {
    ...dispositivo,
    comandoRacp: dispositivo.servicio === 'glucosa' ? comandoRacp(dispositivo.ultimaSecuencia) : null,
  };
}
