import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../../config/configuracion.js';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { AccesoHistoria } from '../historia-clinica/acceso-historia.service.js';
import type { PedidoSincronizacion } from './esquemas-biometria.js';
import { darDeBajaPorOrigen, guardarMediciones } from './mediciones.js';
import type { MotivoDescarte, OpcionesPlataforma, ResultadoMuestra } from './plataformas/comun.js';
import { desdeHealthConnect } from './plataformas/health-connect.js';
import { desdeHealthKit } from './plataformas/healthkit.js';
import type { MedicionEntrante } from './tipos-biometricos.js';

/** Descartes que se detallan en la respuesta (el resto solo cuenta). */
const DESCARTES_DETALLADOS = 100;

/**
 * Sincronización con Apple Salud (HealthKit) y Health Connect. La app del
 * teléfono lee las plataformas (con permiso de la persona, que se pide en el
 * dispositivo) y manda lotes con las muestras nuevas o cambiadas y los
 * identificadores borrados desde la última lectura. El servidor convierte
 * unidades, guarda sin duplicar y responde qué hizo con cada cosa.
 */
@Injectable()
export class SincronizacionService {
  private readonly appsPropias: ReadonlySet<string>;

  constructor(
    private readonly acceso: AccesoHistoria,
    config: ConfigService<Configuracion, true>,
  ) {
    this.appsPropias = new Set(config.get('BIOMETRIA_APPS_PROPIAS', { infer: true }));
  }

  sincronizar(actorId: string, usuarioId: string, pedido: PedidoSincronizacion, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        detalle: {
          recurso: 'registros_biometricos',
          operacion: 'sincronizacion',
          plataforma: pedido.plataforma,
          muestras: pedido.muestras.length,
          eliminadas: pedido.eliminadas.length,
        },
      },
      async (trx, acceso) => {
        const opciones: OpcionesPlataforma = { zonaHoraria: pedido.zonaHoraria, appsPropias: this.appsPropias };
        const borradas = new Set(pedido.eliminadas);

        const mediciones: MedicionEntrante[] = [];
        const descartes: { id: string; motivo: MotivoDescarte }[] = [];
        for (const muestra of pedido.muestras) {
          const id = 'uuid' in muestra ? muestra.uuid : muestra.id;
          // Si el mismo lote la informa como borrada, vale el borrado.
          if (borradas.has(id)) continue;
          const resultado: ResultadoMuestra =
            pedido.plataforma === 'healthkit'
              ? desdeHealthKit(muestra as Parameters<typeof desdeHealthKit>[0], opciones)
              : desdeHealthConnect(muestra as Parameters<typeof desdeHealthConnect>[0], opciones);
          if ('descarte' in resultado) {
            descartes.push({ id, motivo: resultado.descarte });
          } else {
            mediciones.push({ ...resultado.medicion, dispositivoId: null });
          }
        }

        const eliminadas = await darDeBajaPorOrigen(trx, acceso.pacienteId, pedido.plataforma, pedido.eliminadas);
        const guardado = await guardarMediciones(trx, acceso.pacienteId, pedido.plataforma, mediciones);

        const porMotivo: Partial<Record<MotivoDescarte, number>> = {};
        for (const { motivo } of descartes) porMotivo[motivo] = (porMotivo[motivo] ?? 0) + 1;

        return {
          plataforma: pedido.plataforma,
          recibidas: pedido.muestras.length,
          nuevas: guardado.nuevas,
          actualizadas: guardado.actualizadas,
          sinCambios: guardado.sinCambios,
          /** Mediciones que la persona había dado de baja en Nexia: no se reviven. */
          omitidas: guardado.omitidas,
          duplicadas: guardado.duplicadas,
          eliminadas,
          descartadas: { total: descartes.length, porMotivo, detalle: descartes.slice(0, DESCARTES_DETALLADOS) },
          /** Valores críticos recientes entre lo recibido: la app puede avisar en el momento. */
          criticas: guardado.criticas,
        };
      },
    );
  }
}
