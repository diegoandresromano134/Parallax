import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import type { Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { AccesoHistoria, type AccesoPaciente } from '../historia-clinica/acceso-historia.service.js';
import { CatalogoPatologias } from '../historia-clinica/catalogo-patologias.js';
import { evaluarReglas } from '../historia-clinica/motor-reglas.js';
import { MotorReglasService } from '../historia-clinica/motor-reglas.service.js';
import { itemsVigentes, reglasDelCatalogo, resolverMedicamento } from './consultas-medicacion.js';
import type { Verificacion } from './esquemas-medicacion.js';
import {
  type Alerta,
  CANDIDATO,
  CLAVE_RESERVADA,
  evaluarInteracciones,
  type ItemMedicacion,
  ordenarAlertas,
  type SeveridadCatalogo,
  sinConfirmar,
} from './motor-interacciones.js';

/**
 * Validación de interacciones de la medicación de una persona: arma la
 * entrada del motor (medicación vigente, reglas del vademécum, toggles e
 * ingredientes a evitar) con la visibilidad del actor.
 *
 * Quien no ve datos reservados no ve esos tratamientos ni sus alertas; si lo
 * que tiene a la vista interactúa con uno de ellos, recibe un aviso anónimo
 * (`interaccion_reservada`) con la severidad y nada más.
 */
@Injectable()
export class InteraccionesService {
  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly motor: MotorReglasService,
    private readonly patologias: CatalogoPatologias,
  ) {}

  /** Alertas de la medicación vigente. */
  listar(actorId: string, usuarioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'interacciones' } },
      async (trx, acceso) => {
        const items = await itemsVigentes(trx, acceso.pacienteId);
        const alertas = await this.evaluar(trx, acceso, items);
        const reservada = await this.alertaReservada(trx, acceso, items, []);
        return { alertas: ordenarAlertas(reservada ? [...alertas, reservada] : alertas) };
      },
    );
  }

  /** Qué pasaría si se agregara este medicamento (no registra nada). */
  verificar(actorId: string, usuarioId: string, datos: Verificacion, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'interacciones', operacion: 'verificacion' } },
      async (trx, acceso) => {
        const { item } = await resolverMedicamento(trx, datos, CANDIDATO);
        const alertas = await this.alertasDelCandidato(trx, acceso, item);
        return { alertas, requierenConfirmacion: sinConfirmar(alertas) };
      },
    );
  }

  /**
   * Alertas que agrega el candidato a la medicación vigente, con claves
   * relativas a él. Sus `confirmadas` son las claves que el pedido acepta.
   */
  async alertasDelCandidato(trx: Trx, acceso: AccesoPaciente, candidato: ItemMedicacion): Promise<Alerta[]> {
    const vigentes = await itemsVigentes(trx, acceso.pacienteId);
    const alertas = await this.evaluar(trx, acceso, [...vigentes, candidato], CANDIDATO);
    const reservada = await this.alertaReservada(trx, acceso, [candidato], candidato.confirmadas);
    return ordenarAlertas(reservada ? [...alertas, reservada] : alertas);
  }

  private async evaluar(trx: Trx, acceso: AccesoPaciente, items: ItemMedicacion[], perspectiva?: string): Promise<Alerta[]> {
    const toggles = await this.motor.togglesActivos(trx, acceso);
    const catalogo = await this.patologias.porCodigos(
      trx,
      toggles.map((t) => t.patologia),
    );
    const reglas = await reglasDelCatalogo(trx, items, new Map([...catalogo.values()].map((p) => [p.id, p.codigo])));
    // Los excipientes se cruzan con lo que piden evitar los toggles (alergias,
    // intolerancias, celiaquía); las reglas de los medicamentos van por el motor de reglas.
    const { ingredientesEvitados } = evaluarReglas(
      toggles.map((t) => ({ patologia: t.patologia, reglas: t.reglas, parametros: t.parametros })),
    );
    return evaluarInteracciones(
      {
        items,
        ...reglas,
        patologias: toggles.map((t) => ({ patologia: t.patologia, nombre: t.nombre, parametros: t.parametros })),
        ingredientesEvitados: ingredientesEvitados.map((i) => ({ ingrediente: i.ingrediente, patologias: i.patologias })),
      },
      { perspectiva },
    );
  }

  /** Aviso anónimo de interacción o duplicidad con tratamientos reservados que el actor no ve. */
  private async alertaReservada(
    trx: Trx,
    acceso: AccesoPaciente,
    items: ItemMedicacion[],
    confirmadas: string[],
  ): Promise<Alerta | null> {
    const principios = [...new Set(items.flatMap((i) => i.principios.map((p) => p.codigo)))];
    if (acceso.reservados || principios.length === 0) return null;

    const { rows } = await sql<{ severidad: SeveridadCatalogo | null }>`
      select clinica.interaccion_con_reservados(
               ${acceso.pacienteId},
               array(select id from vademecum.principios_activos where codigo = any (${principios}::text[]))
             ) as severidad`.execute(trx);
    const severidad = rows[0]?.severidad ?? null;
    if (severidad === null) return null;

    return {
      clave: CLAVE_RESERVADA,
      tipo: 'interaccion_reservada',
      severidad,
      titulo: 'Posible interacción con medicación reservada',
      descripcion:
        'La persona tiene medicación registrada como reservada, que no podés ver, y que puede interactuar con esta o duplicarla.',
      recomendacion: 'Consultar con la persona o con su médico antes de continuar.',
      regla: null,
      tratamientos: [],
      principios,
      patologia: null,
      ingrediente: null,
      fuente: null,
      confirmada: confirmadas.includes(CLAVE_RESERVADA),
    };
  }
}
