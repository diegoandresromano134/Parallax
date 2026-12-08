import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'kysely';
import { ContextoDb, type Trx } from '../../nucleo/base-de-datos/contexto-db.service.js';
import { comoJson, comoJsonLista } from '../../nucleo/base-de-datos/tipos-db.js';
import { DiccionarioService } from './diccionario.service.js';
import {
  combinarFicha,
  diferenciasFicha,
  type Ficha,
  FICHA_VACIA,
  type FichaLeida,
  type FichaParcial,
  fichaAJson,
  fichaDesdeJson,
  type ObservacionFicha,
  revisarCoherencia,
} from './fichas.js';
import { type Producto, ProductosService } from './productos.service.js';

/** Votos (además de quien propone) para aceptar o rechazar una propuesta. */
export const VOTOS_PARA_RESOLVER = 2;

/** Confianza mínima de una lectura de la IA para aportar a la base. */
export const CONFIANZA_MINIMA_LECTURA = 0.7;

type Origen = 'manual' | 'lectura_ia';

export interface Propuesta {
  id: string;
  gtin: string;
  /** null: propone un producto que no está en la base. */
  producto: { id: string; nombre: string; version: number } | null;
  versionBase: number | null;
  ficha: FichaParcial;
  origen: Origen;
  confianzaIa: number | null;
  observaciones: ObservacionFicha[];
  diferencias: string[];
  votosAFavor: number;
  votosEnContra: number;
  estado: 'pendiente' | 'aceptada' | 'rechazada' | 'descartada';
  creadoEn: Date;
  /** La hizo quien consulta (el autor no se informa a nadie más). */
  propia: boolean;
  /** El voto de quien consulta, si votó. */
  miVoto: boolean | null;
}

/** Qué aportó a la base una lectura de etiqueta. */
export type AporteComunidad =
  | { accion: 'confirmacion'; productoId: string; version: number }
  | { accion: 'alta'; productoId: string }
  | { accion: 'propuesta'; propuestaId: string }
  | { accion: 'voto'; propuestaId: string; estado: Propuesta['estado'] }
  | {
      accion: 'ninguna';
      motivo:
        | 'sin_codigo_de_barras'
        | 'lectura_no_concluyente'
        | 'sin_datos_del_rotulo'
        | 'falta_nombre'
        | 'propuesta_pendiente_existente';
    };

interface FilaPropuesta {
  id: string;
  gtin: string;
  productoId: string | null;
  productoNombre: string | null;
  productoVersion: number | null;
  versionBase: number | null;
  ficha: unknown;
  origen: Origen;
  confianzaIa: number | null;
  observaciones: ObservacionFicha[];
  diferencias: string[];
  votosAFavor: number;
  votosEnContra: number;
  estado: Propuesta['estado'];
  creadoEn: Date;
  autorUsuarioId: string;
  miVoto: boolean | null;
}

/**
 * Base nutricional comunitaria con revisión por IA.
 *
 * Una ficha entra o cambia por tres caminos, siempre con registro de quién y
 * cómo, y nunca pisa una versión sin revisión:
 *
 * 1. Lectura de etiqueta con IA: si la ficha leída es coherente (controles de
 *    `revisarCoherencia`) y la confianza alcanza, confirma la versión vigente
 *    cuando coincide, o abre una propuesta con las diferencias. Si el producto
 *    no está en la base, lo da de alta como provisorio. Si otra persona ya
 *    propuso lo mismo, la lectura cuenta como voto a favor.
 * 2. Propuesta manual: queda pendiente con las observaciones de coherencia.
 * 3. Votos: con VOTOS_PARA_RESOLVER votos a favor (y más a favor que en
 *    contra) se acepta; con esa cantidad en contra (y más en contra), se
 *    rechaza. Una propuesta sobre una versión que ya cambió se descarta.
 *
 * Una versión queda "verificada" con dos confirmaciones de personas
 * distintas (nutricion.confirmaciones_para_verificar()). Las propuestas no
 * revelan a su autor.
 */
@Injectable()
export class ComunidadService {
  constructor(
    private readonly db: ContextoDb,
    private readonly productos: ProductosService,
    private readonly diccionario: DiccionarioService,
  ) {}

  /** Confirmar que la ficha (en esa versión) coincide con el envase que se tiene a mano. */
  async confirmar(actorId: string, productoId: string, version: number): Promise<Producto> {
    return this.db.comoUsuario(actorId, async (trx) => {
      const producto = await this.productos.obtener(productoId, trx, true);
      if (producto.version !== version) {
        throw new ConflictException({ codigo: 'conflicto_de_version', versionActual: producto.version });
      }
      await this.insertarConfirmacion(trx, producto.id, version, actorId, 'manual');
      return this.productos.obtener(productoId, trx);
    });
  }

  /**
   * Propuesta manual (ficha completa). Si coincide con la versión vigente,
   * cuenta como confirmación.
   */
  async proponer(
    actorId: string,
    gtin: string,
    ficha: Ficha,
  ): Promise<{ accion: 'confirmacion'; producto: Producto } | { accion: 'propuesta'; propuesta: Propuesta }> {
    const diccionario = await this.diccionario.obtener();
    const observaciones = revisarCoherencia(ficha, diccionario);
    return this.db.comoUsuario(actorId, async (trx) => {
      const producto = await this.productos.porGtin(gtin, trx, true);
      const diferencias = producto ? diferenciasFicha(producto, ficha) : [];
      if (producto && diferencias.length === 0) {
        await this.insertarConfirmacion(trx, producto.id, producto.version, actorId, 'manual');
        return { accion: 'confirmacion' as const, producto: await this.productos.obtener(producto.id, trx) };
      }
      const id = await this.insertarPropuesta(trx, {
        gtin,
        producto,
        ficha,
        origen: 'manual',
        confianza: null,
        observaciones,
        diferencias,
        autorId: actorId,
      });
      return { accion: 'propuesta' as const, propuesta: await this.propuesta(trx, actorId, id) };
    });
  }

  /** Propuestas pendientes de otras personas, las más viejas primero. */
  async pendientes(actorId: string, filtro: { gtin?: string; limite: number }): Promise<Propuesta[]> {
    return this.db.comoUsuario(actorId, async (trx) => {
      const filas = await this.consultar(trx, actorId, sql`
        pr.estado = 'pendiente'
        and pr.autor_usuario_id <> ${actorId}
        ${filtro.gtin ? sql`and lpad(pr.gtin, 14, '0') = lpad(${filtro.gtin}, 14, '0')` : sql``}
        order by pr.creado_en, pr.id
        limit ${filtro.limite}`);
      return filas.map((fila) => aPropuesta(fila, actorId));
    });
  }

  async votar(actorId: string, propuestaId: string, aFavor: boolean): Promise<Propuesta> {
    return this.db.comoUsuario(actorId, async (trx) => {
      await this.registrarVoto(trx, propuestaId, actorId, aFavor, 'manual');
      return this.propuesta(trx, actorId, propuestaId);
    });
  }

  /**
   * Aporte de una lectura de etiqueta con IA. La ficha leída ya se le mostró
   * a la persona; esto solo decide qué entra a la base.
   */
  async registrarLectura(
    actorId: string,
    gtin: string | null,
    leida: FichaLeida,
    confianza: number,
  ): Promise<AporteComunidad> {
    if (!gtin) return { accion: 'ninguna', motivo: 'sin_codigo_de_barras' };
    const observado = leida.observado;
    if (Object.keys(observado).length === 0) return { accion: 'ninguna', motivo: 'sin_datos_del_rotulo' };

    const diccionario = await this.diccionario.obtener();
    const observaciones = revisarCoherencia(leida.ficha, diccionario);
    if (confianza < CONFIANZA_MINIMA_LECTURA || leida.tablaSinBase || observaciones.some((o) => o.grave)) {
      return { accion: 'ninguna', motivo: 'lectura_no_concluyente' };
    }

    return this.db.comoUsuario(actorId, async (trx): Promise<AporteComunidad> => {
      const producto = await this.productos.porGtin(gtin, trx, true);
      const base: Ficha = producto ?? FICHA_VACIA;
      const diferencias = producto ? diferenciasFicha(producto, observado) : [];

      if (producto && diferencias.length === 0) {
        await this.insertarConfirmacion(trx, producto.id, producto.version, actorId, 'lectura_ia');
        return { accion: 'confirmacion', productoId: producto.id, version: producto.version };
      }

      // ¿Otra persona ya propuso lo mismo que se ve en el envase?
      const pendientes = await this.consultar(trx, actorId, sql`
        pr.estado = 'pendiente'
        and lpad(pr.gtin, 14, '0') = lpad(${gtin}, 14, '0')
        order by pr.creado_en, pr.id`);
      if (pendientes.some((p) => p.autorUsuarioId === actorId)) {
        return { accion: 'ninguna', motivo: 'propuesta_pendiente_existente' };
      }
      const coincidente = pendientes.find(
        (p) =>
          p.versionBase === (producto?.version ?? null) &&
          diferenciasFicha(combinarFicha(base, fichaDesdeJson(p.ficha)), observado).length === 0,
      );
      if (coincidente) {
        const estado = await this.registrarVoto(trx, coincidente.id, actorId, true, 'lectura_ia');
        return { accion: 'voto', propuestaId: coincidente.id, estado };
      }

      if (!producto) {
        if (!observado.nombre) return { accion: 'ninguna', motivo: 'falta_nombre' };
        const productoId = await this.insertarProducto(trx, gtin, combinarFicha(FICHA_VACIA, observado));
        await this.insertarConfirmacion(trx, productoId, 1, actorId, 'lectura_ia');
        return { accion: 'alta', productoId };
      }

      const propuestaId = await this.insertarPropuesta(trx, {
        gtin,
        producto,
        ficha: observado,
        origen: 'lectura_ia',
        confianza,
        observaciones,
        diferencias,
        autorId: actorId,
      });
      return { accion: 'propuesta', propuestaId };
    });
  }

  // ---------------------------------------------------------------------------
  // Resolución
  // ---------------------------------------------------------------------------

  /** Registra (o cambia) un voto y resuelve la propuesta si alcanzó los votos. */
  private async registrarVoto(
    trx: Trx,
    propuestaId: string,
    usuarioId: string,
    aFavor: boolean,
    origen: Origen,
  ): Promise<Propuesta['estado']> {
    const bloqueada = await trx
      .selectFrom('nutricion.propuestas')
      .select('id')
      .where('id', '=', propuestaId)
      .forUpdate()
      .executeTakeFirst();
    if (!bloqueada) {
      throw new NotFoundException({ codigo: 'propuesta_no_encontrada' });
    }
    await trx
      .insertInto('nutricion.votos_propuesta')
      .values({ propuesta_id: propuestaId, usuario_id: usuarioId, a_favor: aFavor, origen })
      .onConflict((oc) => oc.columns(['propuesta_id', 'usuario_id']).doUpdateSet({ a_favor: aFavor, origen }))
      .execute();
    return this.resolver(trx, propuestaId);
  }

  private async resolver(trx: Trx, propuestaId: string): Promise<Propuesta['estado']> {
    const p = await trx
      .selectFrom('nutricion.propuestas')
      .selectAll()
      .where('id', '=', propuestaId)
      .executeTakeFirstOrThrow();
    if (p.votos_en_contra >= VOTOS_PARA_RESOLVER && p.votos_en_contra > p.votos_a_favor) {
      return this.cerrar(trx, propuestaId, 'rechazada');
    }
    if (!(p.votos_a_favor >= VOTOS_PARA_RESOLVER && p.votos_a_favor > p.votos_en_contra)) {
      return 'pendiente';
    }

    const producto = await this.productos.porGtin(p.gtin, trx, true);
    const vigente = p.producto_id === null ? producto === null : producto?.version === p.version_base;
    if (!vigente) {
      return this.cerrar(trx, propuestaId, 'descartada');
    }
    const ficha = combinarFicha(producto ?? FICHA_VACIA, fichaDesdeJson(p.ficha));
    let productoId: string;
    let version: number;
    if (producto) {
      const actualizado = await trx
        .updateTable('nutricion.productos')
        .set(columnasFicha(ficha))
        .where('id', '=', producto.id)
        .returning(['id', 'version'])
        .executeTakeFirstOrThrow();
      ({ id: productoId, version } = actualizado);
    } else {
      productoId = await this.insertarProducto(trx, p.gtin, ficha);
      version = 1;
    }

    // Quien propuso y quienes votaron a favor confirman la versión nueva.
    const votos = await trx
      .selectFrom('nutricion.votos_propuesta')
      .select(['usuario_id', 'origen'])
      .where('propuesta_id', '=', propuestaId)
      .where('a_favor', '=', true)
      .execute();
    for (const { usuario_id, origen } of [{ usuario_id: p.autor_usuario_id, origen: p.origen }, ...votos]) {
      await this.insertarConfirmacion(trx, productoId, version, usuario_id, origen);
    }
    return this.cerrar(trx, propuestaId, 'aceptada');
  }

  private async cerrar(
    trx: Trx,
    propuestaId: string,
    estado: 'aceptada' | 'rechazada' | 'descartada',
  ): Promise<Propuesta['estado']> {
    await trx.updateTable('nutricion.propuestas').set({ estado }).where('id', '=', propuestaId).execute();
    return estado;
  }

  // ---------------------------------------------------------------------------
  // Escrituras y lecturas
  // ---------------------------------------------------------------------------

  private async insertarConfirmacion(trx: Trx, productoId: string, version: number, usuarioId: string, origen: Origen) {
    await trx
      .insertInto('nutricion.confirmaciones_producto')
      .values({ producto_id: productoId, version, usuario_id: usuarioId, origen })
      .onConflict((oc) => oc.columns(['producto_id', 'version', 'usuario_id']).doNothing())
      .execute();
  }

  private async insertarProducto(trx: Trx, gtin: string, ficha: Ficha): Promise<string> {
    const { id } = await trx
      .insertInto('nutricion.productos')
      .values({ gtin, fuente: 'comunidad', ...columnasFicha(ficha), nombre: ficha.nombre ?? gtin })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  private async insertarPropuesta(
    trx: Trx,
    datos: {
      gtin: string;
      producto: Producto | null;
      ficha: FichaParcial;
      origen: Origen;
      confianza: number | null;
      observaciones: ObservacionFicha[];
      diferencias: string[];
      autorId: string;
    },
  ): Promise<string> {
    const { id } = await trx
      .insertInto('nutricion.propuestas')
      .values({
        gtin: datos.producto?.gtin ?? datos.gtin,
        producto_id: datos.producto?.id ?? null,
        version_base: datos.producto?.version ?? null,
        ficha: comoJson(fichaAJson(datos.ficha)),
        origen: datos.origen,
        confianza_ia: datos.confianza,
        observaciones: comoJsonLista(datos.observaciones),
        diferencias: datos.diferencias,
        autor_usuario_id: datos.autorId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  private async propuesta(trx: Trx, actorId: string, propuestaId: string): Promise<Propuesta> {
    const [fila] = await this.consultar(trx, actorId, sql`pr.id = ${propuestaId}`);
    if (!fila) {
      throw new NotFoundException({ codigo: 'propuesta_no_encontrada' });
    }
    return aPropuesta(fila, actorId);
  }

  private async consultar(trx: Trx, actorId: string, condicion: ReturnType<typeof sql>): Promise<FilaPropuesta[]> {
    const { rows } = await sql<FilaPropuesta>`
      select pr.id,
             pr.gtin,
             pr.producto_id as "productoId",
             p.nombre as "productoNombre",
             p.version as "productoVersion",
             pr.version_base as "versionBase",
             pr.ficha,
             pr.origen,
             pr.confianza_ia::float8 as "confianzaIa",
             pr.observaciones,
             pr.diferencias,
             pr.votos_a_favor as "votosAFavor",
             pr.votos_en_contra as "votosEnContra",
             pr.estado,
             pr.creado_en as "creadoEn",
             pr.autor_usuario_id as "autorUsuarioId",
             v.a_favor as "miVoto"
        from nutricion.propuestas pr
        left join nutricion.productos p on p.id = pr.producto_id
        left join nutricion.votos_propuesta v on v.propuesta_id = pr.id and v.usuario_id = ${actorId}
       where ${condicion}`.execute(trx);
    return rows;
  }
}

function aPropuesta(fila: FilaPropuesta, actorId: string): Propuesta {
  const { productoId, productoNombre, productoVersion, autorUsuarioId, ficha, ...resto } = fila;
  return {
    ...resto,
    ficha: fichaDesdeJson(ficha),
    producto:
      productoId && productoNombre !== null && productoVersion !== null
        ? { id: productoId, nombre: productoNombre, version: productoVersion }
        : null,
    propia: autorUsuarioId === actorId,
  };
}

/** Columnas de nutricion.productos que forman la ficha. */
function columnasFicha(ficha: Ficha) {
  return {
    nombre: ficha.nombre ?? undefined,
    marca: ficha.marca,
    es_liquido: ficha.esLiquido,
    porcion_cantidad: ficha.porcionCantidad,
    porcion_descripcion: ficha.porcionDescripcion,
    ingredientes: ficha.ingredientes,
    alergenos: ficha.alergenos,
    trazas: ficha.trazas,
    sin_tacc: ficha.sinTacc,
    sellos: ficha.sellos,
    nutrientes: comoJson(ficha.nutrientes),
  };
}
