import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { sql } from 'kysely';
import type { z } from 'zod';
import { ALMACEN_ESTUDIOS, type AlmacenEstudios, type UrlFirmada } from '../../integraciones/almacenamiento/puerto-almacen.js';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { type AccesoPaciente, AccesoHistoria, exigirEscrituraReservados } from './acceso-historia.service.js';
import type { CambioEstudio, esquemaFiltroEstudios, NuevoEstudio } from './esquemas-historia.js';
import { historialDe } from './historial-cambios.js';

/**
 * Repositorio de estudios (PDF, imágenes, DICOM).
 *
 * Carga en dos pasos, sin que el archivo pase por la API:
 *   1. POST .../estudios: registra el estudio `pendiente_carga`, reserva el
 *      cupo y devuelve una URL firmada de PUT (5 minutos) que solo acepta ese
 *      archivo (tipo, tamaño y SHA-256).
 *   2. POST .../estudios/:id/confirmacion: la API verifica el objeto en el
 *      almacenamiento y lo marca `disponible`.
 * Las cargas no confirmadas en 24 h se descartan y su objeto se purga.
 *
 * La descarga es otra URL firmada de pocos minutos; cada una queda en el
 * registro de accesos cuando no la pide la propia persona.
 */
@Injectable()
export class EstudiosService {
  private readonly logger = new Logger(EstudiosService.name);

  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly db: ContextoDb,
    @Inject(ALMACEN_ESTUDIOS) private readonly almacen: AlmacenEstudios,
  ) {}

  listar(actorId: string, usuarioId: string, filtro: z.infer<typeof esquemaFiltroEstudios>, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, detalle: { recurso: 'estudios' } },
      (trx, acceso) => {
        let consulta = this.consultar(trx, acceso.pacienteId);
        if (filtro.tipo) consulta = consulta.where('s.tipo', '=', filtro.tipo);
        if (filtro.eventoId) consulta = consulta.where('s.evento_medico_id', '=', filtro.eventoId);
        return consulta
          .orderBy(sql`s.fecha_estudio desc nulls last`)
          .orderBy('s.id', 'desc')
          .execute()
          .then((filas) => filas.map(presentar));
      },
    );
  }

  obtener(actorId: string, usuarioId: string, estudioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId: estudioId, detalle: { recurso: 'estudio' } },
      async (trx, acceso) => presentar(await this.buscar(trx, acceso.pacienteId, estudioId)),
    );
  }

  /** Paso 1: registra el estudio y devuelve la URL firmada de carga. */
  async iniciarCarga(actorId: string, usuarioId: string, datos: NuevoEstudio, origen: Origen) {
    this.exigirAlmacen();
    const sha256 = Buffer.from(datos.archivo.sha256, 'hex');

    const estudio = await this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.estudio.carga', escritura: true, origen, detalle: { tamanioBytes: datos.archivo.tamanioBytes } },
      async (trx, acceso) => {
        // Una carga por paciente a la vez: el control de cupo no admite carreras.
        await sql`select pg_advisory_xact_lock(hashtextextended(${`nexia_estudios:${acceso.pacienteId}`}, 0))`.execute(trx);

        const evento = datos.eventoId ? await this.eventoVigente(trx, acceso.pacienteId, datos.eventoId) : null;
        // Nunca menos reservado que su evento.
        const esReservado = (datos.esReservado ?? evento?.es_reservado ?? false) || evento?.es_reservado === true;
        exigirEscrituraReservados(acceso, esReservado);

        const metadatos = {
          tipo: datos.tipo,
          titulo: datos.titulo,
          fecha_estudio: datos.fechaEstudio ?? null,
          descripcion: datos.descripcion ?? null,
          evento_medico_id: evento?.id ?? null,
          es_reservado: esReservado,
          nombre_archivo: datos.archivo.nombre,
          tipo_contenido: datos.archivo.tipoContenido,
        };

        const existente = await trx
          .selectFrom('clinica.estudios')
          .select(['id', 'estado', 'es_reservado'])
          .where('paciente_id', '=', acceso.pacienteId)
          .where('sha256', '=', sha256)
          .where('eliminado_en', 'is', null)
          .forUpdate()
          .executeTakeFirst();

        if (existente?.estado === 'disponible') {
          throw new ConflictException({ codigo: 'estudio_duplicado', estudioId: existente.id });
        }
        if (existente) {
          // Reintento de una carga que no se completó: se reutiliza (mismo archivo, misma clave).
          exigirEscrituraReservados(acceso, existente.es_reservado);
          await trx.updateTable('clinica.estudios').set(metadatos).where('id', '=', existente.id).execute();
          return this.buscar(trx, acceso.pacienteId, existente.id);
        }

        await this.exigirCupo(trx, acceso, datos.archivo.tamanioBytes);
        const { id } = await trx
          .insertInto('clinica.estudios')
          .values({
            ...metadatos,
            paciente_id: acceso.pacienteId,
            tamanio_bytes: datos.archivo.tamanioBytes,
            sha256,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return this.buscar(trx, acceso.pacienteId, id);
      },
    );

    // Fuera de la transacción: firmar puede requerir resolver credenciales.
    const carga = await this.almacen.urlDeCarga({
      clave: estudio.clave_objeto,
      tipoContenido: estudio.tipo_contenido,
      tamanioBytes: Number(estudio.tamanio_bytes),
      sha256,
    });
    return { estudio: presentar(estudio), carga: urlParaCliente(carga) };
  }

  /** Paso 2: verifica el objeto subido y deja el estudio disponible. Idempotente. */
  async confirmarCarga(actorId: string, usuarioId: string, estudioId: string, origen: Origen) {
    this.exigirAlmacen();
    const estudio = await this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.estudio.carga', escritura: true, origen, recursoId: estudioId, detalle: { paso: 'confirmacion' } },
      (trx, acceso) => this.buscar(trx, acceso.pacienteId, estudioId),
    );
    if (estudio.estado === 'disponible') {
      return presentar(estudio);
    }

    const objeto = await this.almacen.inspeccionar(estudio.clave_objeto);
    if (!objeto) {
      throw new ConflictException({ codigo: 'archivo_no_cargado' });
    }
    const coincide =
      objeto.tamanioBytes === Number(estudio.tamanio_bytes) &&
      (objeto.tipoContenido === null || objeto.tipoContenido === estudio.tipo_contenido) &&
      (objeto.sha256 === null || objeto.sha256.equals(estudio.sha256));
    if (!coincide) {
      // No debería pasar (la URL firmada fija el archivo); se descarta para permitir otro intento.
      this.logger.warn(`El objeto del estudio ${estudio.id} no coincide con lo declarado; se elimina`);
      await this.almacen.eliminar(estudio.clave_objeto);
      throw new UnprocessableEntityException({ codigo: 'archivo_no_coincide' });
    }

    return this.db.comoUsuario(actorId, async (trx) => {
      await trx
        .updateTable('clinica.estudios')
        .set({ estado: 'disponible' })
        .where('id', '=', estudio.id)
        .where('estado', '=', 'pendiente_carga')
        .where('eliminado_en', 'is', null)
        .execute();
      return presentar(await this.buscar(trx, estudio.paciente_id, estudio.id));
    });
  }

  /** URL firmada de descarga (pocos minutos). Queda en el registro de accesos. */
  async descargar(
    actorId: string,
    usuarioId: string,
    estudioId: string,
    disposicion: 'inline' | 'attachment',
    origen: Origen,
  ) {
    this.exigirAlmacen();
    const estudio = await this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.estudio.descarga', origen, recursoId: estudioId },
      (trx, acceso) => this.buscar(trx, acceso.pacienteId, estudioId),
    );
    if (estudio.estado !== 'disponible') {
      throw new ConflictException({ codigo: 'archivo_no_cargado' });
    }
    const descarga = await this.almacen.urlDeDescarga({
      clave: estudio.clave_objeto,
      nombreArchivo: estudio.nombre_archivo,
      tipoContenido: estudio.tipo_contenido,
      disposicion,
    });
    return { ...urlParaCliente(descarga), nombreArchivo: estudio.nombre_archivo, tipoContenido: estudio.tipo_contenido };
  }

  actualizar(actorId: string, usuarioId: string, estudioId: string, datos: CambioEstudio, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: estudioId,
        detalle: { recurso: 'estudio', operacion: 'modificacion' },
      },
      async (trx, acceso) => {
        const actual = await this.vigente(trx, acceso.pacienteId, estudioId, datos.version);
        const evento =
          datos.eventoId === undefined
            ? undefined
            : datos.eventoId === null
              ? null
              : await this.eventoVigente(trx, acceso.pacienteId, datos.eventoId);
        const eventoReservado = evento === undefined ? false : evento?.es_reservado === true;
        const esReservado = (datos.esReservado ?? actual.es_reservado) || eventoReservado;
        exigirEscrituraReservados(acceso, actual.es_reservado || esReservado);

        await trx
          .updateTable('clinica.estudios')
          .set({
            es_reservado: esReservado,
            ...(datos.tipo !== undefined && { tipo: datos.tipo }),
            ...(datos.titulo !== undefined && { titulo: datos.titulo }),
            ...(datos.fechaEstudio !== undefined && { fecha_estudio: datos.fechaEstudio }),
            ...(datos.descripcion !== undefined && { descripcion: datos.descripcion }),
            ...(evento !== undefined && { evento_medico_id: evento?.id ?? null }),
          })
          .where('id', '=', actual.id)
          .execute();
        return presentar(await this.buscar(trx, acceso.pacienteId, estudioId));
      },
    );
  }

  /** Eliminación lógica: libera el cupo y el archivo se purga con la tarea periódica. */
  eliminar(actorId: string, usuarioId: string, estudioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.escritura',
        escritura: true,
        origen,
        recursoId: estudioId,
        detalle: { recurso: 'estudio', operacion: 'baja' },
      },
      async (trx, acceso) => {
        const actual = await this.vigente(trx, acceso.pacienteId, estudioId);
        exigirEscrituraReservados(acceso, actual.es_reservado);
        await trx
          .updateTable('clinica.estudios')
          .set({ eliminado_en: sql<Date>`now()` })
          .where('id', '=', actual.id)
          .execute();
      },
    );
  }

  historial(actorId: string, usuarioId: string, estudioId: string, origen: Origen) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      {
        accion: 'clinica.historia.lectura',
        controlPleno: true,
        origen,
        recursoId: estudioId,
        detalle: { recurso: 'estudio.historial' },
      },
      (trx, acceso) => historialDe(trx, acceso.pacienteId, 'estudios', estudioId),
    );
  }

  private exigirAlmacen(): void {
    if (!this.almacen.configurado) {
      throw new ServiceUnavailableException({ codigo: 'almacenamiento_no_configurado' });
    }
  }

  private async exigirCupo(trx: Trx, acceso: AccesoPaciente, tamanioBytes: number): Promise<void> {
    const { rows } = await sql<{ disponible: string | null }>`
      select facturacion.almacenamiento_disponible(${acceso.pacienteId}::uuid) as disponible`.execute(trx);
    const disponible = rows[0]?.disponible;
    if (disponible === null || disponible === undefined) {
      throw new HttpException({ codigo: 'suscripcion_requerida' }, HttpStatus.PAYMENT_REQUIRED);
    }
    if (Number(disponible) < tamanioBytes) {
      throw new HttpException(
        { codigo: 'almacenamiento_insuficiente', disponibleBytes: Math.max(0, Number(disponible)) },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }

  private async eventoVigente(trx: Trx, pacienteId: string, eventoId: string) {
    const evento = await trx
      .selectFrom('clinica.eventos_medicos')
      .select(['id', 'es_reservado'])
      .where('id', '=', eventoId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .executeTakeFirst();
    if (!evento) {
      throw new UnprocessableEntityException({ codigo: 'evento_no_encontrado' });
    }
    return evento;
  }

  private async vigente(trx: Trx, pacienteId: string, estudioId: string, version?: number) {
    const actual = await trx
      .selectFrom('clinica.estudios')
      .select(['id', 'version', 'es_reservado'])
      .where('id', '=', estudioId)
      .where('paciente_id', '=', pacienteId)
      .where('eliminado_en', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!actual) {
      throw new NotFoundException({ codigo: 'estudio_no_encontrado' });
    }
    if (version !== undefined && version !== actual.version) {
      throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: actual.version });
    }
    return actual;
  }

  private async buscar(trx: Trx, pacienteId: string, estudioId: string) {
    const estudio = await this.consultar(trx, pacienteId).where('s.id', '=', estudioId).executeTakeFirst();
    if (!estudio) {
      throw new NotFoundException({ codigo: 'estudio_no_encontrado' });
    }
    return estudio;
  }

  private consultar(trx: Trx, pacienteId: string) {
    return consultarEstudios(trx, pacienteId);
  }
}

function consultarEstudios(trx: Trx, pacienteId: string) {
  return (
    trx
      .selectFrom('clinica.estudios as s')
      // Solo el evento vigente y visible para el actor: si se eliminó, el estudio queda sin evento.
      .leftJoin('clinica.eventos_medicos as e', (join) =>
        join.onRef('e.id', '=', 's.evento_medico_id').on('e.eliminado_en', 'is', null),
      )
      .selectAll('s')
      .select('e.id as evento_vigente_id')
      .where('s.paciente_id', '=', pacienteId)
      .where('s.eliminado_en', 'is', null)
  );
}

type FilaEstudio = Awaited<ReturnType<ReturnType<typeof consultarEstudios>['executeTakeFirstOrThrow']>>;

/** Forma pública del estudio: sin el seudónimo ni la clave del objeto. */
function presentar(fila: FilaEstudio) {
  return {
    id: fila.id,
    tipo: fila.tipo,
    titulo: fila.titulo,
    fechaEstudio: fila.fecha_estudio,
    descripcion: fila.descripcion,
    eventoId: fila.evento_vigente_id,
    esReservado: fila.es_reservado,
    estado: fila.estado,
    archivo: {
      nombre: fila.nombre_archivo,
      tipoContenido: fila.tipo_contenido,
      tamanioBytes: Number(fila.tamanio_bytes),
      sha256: fila.sha256.toString('hex'),
    },
    cargadoEn: fila.cargado_en,
    origen: fila.origen,
    version: fila.version,
    creadoEn: fila.creado_en,
    actualizadoEn: fila.actualizado_en,
  };
}

function urlParaCliente({ url, metodo, encabezados, expiraEn }: UrlFirmada) {
  return { url, metodo, encabezados, expiraEn: expiraEn.toISOString() };
}
