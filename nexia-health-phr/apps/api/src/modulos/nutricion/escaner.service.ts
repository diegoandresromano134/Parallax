import {
  BadGatewayException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { z } from 'zod';
import { depurarImagen, type ImagenDepurada } from '../../integraciones/vision/imagen-depurada.js';
import { PROVEEDOR_VISION, type ProveedorVision } from '../../integraciones/vision/puerto-vision.js';
import type { Origen } from '../../nucleo/autenticacion/decoradores.js';
import { gtinValido } from '../../nucleo/validacion/esquemas.js';
import { CreditosIaService } from '../facturacion/creditos-ia.service.js';
import { AccesoHistoria } from '../historia-clinica/acceso-historia.service.js';
import { MotorReglasService, type ReglasPaciente } from '../historia-clinica/motor-reglas.service.js';
import { type AnalisisEtiqueta, analizarEtiqueta } from './analizador-etiquetas.js';
import { type AporteComunidad, ComunidadService } from './comunidad.service.js';
import { DiccionarioService } from './diccionario.service.js';
import { type PlatoPersonalizado, personalizarPlato } from './estimador-platos.js';
import { combinarFicha, type Ficha, fichaDesdeLectura } from './fichas.js';
import {
  ESQUEMA_ESTIMACION_PLATO,
  ESQUEMA_LECTURA_ETIQUETA,
  esquemaEstimacionPlato,
  esquemaLecturaEtiqueta,
  INSTRUCCIONES_ETIQUETA,
  INSTRUCCIONES_PLATO,
} from './instrucciones-ia.js';
import type { RangosNutrientes } from './nutrientes.js';
import { type Producto, ProductosService } from './productos.service.js';

/** Reserva de créditos por llamada (se cobra lo que informa el proveedor). */
const CREDITOS_ESTIMADOS: Record<'ocr_etiqueta' | 'vision_plato', number> = { ocr_etiqueta: 20, vision_plato: 25 };

export interface ResultadoLecturaEtiqueta {
  lectura: { gtin: string | null; ficha: Ficha; confianza: number; problemas: string[]; tablaSinBase: boolean };
  /** La ficha de la base para ese código, si existe (completa lo que no se vio en la foto). */
  producto: Producto | null;
  analisis: AnalisisEtiqueta;
  comunidad: AporteComunidad;
  creditosCobrados: number;
}

export interface ResultadoPlato {
  estimacion: PlatoPersonalizado;
  /** Para cargarlo en el diario nutricional tal cual (la persona puede corregirlo). */
  registroSugerido: { origen: 'foto_plato'; descripcion: string; nutrientes: RangosNutrientes };
  creditosCobrados: number;
}

/**
 * Escáneres del motor nutricional.
 *
 * - Por código de barras o con la ficha cargada a mano: determinístico, sin
 *   IA ni créditos.
 * - Por foto de la etiqueta (OCR con IA) y por foto del plato (estimación con
 *   IA): consumen créditos de la familia y requieren el consentimiento
 *   `procesamiento_ia` de la persona. Al proveedor solo viaja la imagen
 *   depurada; la personalización se hace acá, con el motor de reglas.
 */
@Injectable()
export class EscanerService {
  private readonly logger = new Logger(EscanerService.name);

  constructor(
    private readonly acceso: AccesoHistoria,
    private readonly motor: MotorReglasService,
    private readonly creditos: CreditosIaService,
    private readonly productos: ProductosService,
    private readonly comunidad: ComunidadService,
    private readonly diccionario: DiccionarioService,
    @Inject(PROVEEDOR_VISION) private readonly vision: ProveedorVision,
  ) {}

  /** Análisis de un producto de la base, por código de barras o por id. */
  async analizarProducto(
    actorId: string,
    usuarioId: string,
    referencia: { gtin: string } | { productoId: string },
    origen: Origen,
  ): Promise<{ producto: Producto; analisis: AnalisisEtiqueta }> {
    const producto =
      'gtin' in referencia
        ? await this.productos.porGtin(referencia.gtin)
        : await this.productos.obtener(referencia.productoId);
    if (!producto) {
      throw new NotFoundException({ codigo: 'producto_no_encontrado' });
    }
    const reglas = await this.reglas(actorId, usuarioId, origen, 'nutricion.analisis', producto.id);
    return { producto, analisis: analizarEtiqueta(producto, await this.diccionario.obtener(), reglas.restricciones) };
  }

  /** Análisis de una ficha cargada a mano (producto que no está en la base, sin usar IA). */
  async analizarFicha(actorId: string, usuarioId: string, ficha: Ficha, origen: Origen): Promise<AnalisisEtiqueta> {
    const reglas = await this.reglas(actorId, usuarioId, origen, 'nutricion.analisis');
    return analizarEtiqueta(ficha, await this.diccionario.obtener(), reglas.restricciones);
  }

  /** Lectura de una foto de la etiqueta con IA, análisis personalizado y aporte a la base comunitaria. */
  async leerEtiqueta(
    actorId: string,
    usuarioId: string,
    archivo: Buffer,
    gtinEscaneado: string | null,
    origen: Origen,
  ): Promise<ResultadoLecturaEtiqueta> {
    const { imagen, reglas, familiaId } = await this.prepararVision(actorId, usuarioId, archivo, origen, 'nutricion.lectura_etiqueta');

    const { resultado: lectura, creditosCobrados } = await this.creditos.ejecutarConCreditos(
      { familiaId, usuarioId: actorId, funcionalidad: 'ocr_etiqueta', creditosEstimados: CREDITOS_ESTIMADOS.ocr_etiqueta },
      async (solicitudId) => {
        const respuesta = await this.vision.analizar({
          solicitudId,
          instrucciones: INSTRUCCIONES_ETIQUETA,
          imagen,
          esquemaSalida: ESQUEMA_LECTURA_ETIQUETA,
        });
        const datos = validar(esquemaLecturaEtiqueta, respuesta.datos);
        if (!datos.legible) {
          // La reserva se libera: no se cobra una foto que no sirvió.
          throw new UnprocessableEntityException({ codigo: 'etiqueta_ilegible' });
        }
        return { resultado: datos, uso: respuesta.uso };
      },
    );

    const leida = fichaDesdeLectura(lectura);
    // El código escaneado por la app es más confiable que los dígitos leídos en la foto.
    const gtin = gtinEscaneado ?? (leida.gtin && gtinValido(leida.gtin) ? leida.gtin : null);
    const producto = gtin ? await this.productos.porGtin(gtin) : null;
    const ficha = producto ? combinarFicha(producto, leida.observado) : leida.ficha;
    const analisis = analizarEtiqueta(ficha, await this.diccionario.obtener(), reglas.restricciones);

    let comunidad: AporteComunidad;
    try {
      comunidad = await this.comunidad.registrarLectura(actorId, gtin, leida, lectura.confianza);
    } catch (error) {
      // El análisis ya se cobró y se muestra igual; el aporte se pierde.
      this.logger.warn(`No se pudo registrar el aporte de una lectura: ${(error as Error).message}`);
      comunidad = { accion: 'ninguna', motivo: 'lectura_no_concluyente' };
    }

    return {
      lectura: {
        gtin,
        ficha: leida.ficha,
        confianza: lectura.confianza,
        problemas: lectura.problemas,
        tablaSinBase: leida.tablaSinBase,
      },
      producto,
      analisis,
      comunidad,
      creditosCobrados,
    };
  }

  /** Estimación calórica y nutricional de un plato a partir de una foto, con reemplazos personalizados. */
  async estimarPlato(actorId: string, usuarioId: string, archivo: Buffer, origen: Origen): Promise<ResultadoPlato> {
    const { imagen, reglas, familiaId } = await this.prepararVision(actorId, usuarioId, archivo, origen, 'nutricion.estimacion_plato');

    const { resultado: estimacion, creditosCobrados } = await this.creditos.ejecutarConCreditos(
      { familiaId, usuarioId: actorId, funcionalidad: 'vision_plato', creditosEstimados: CREDITOS_ESTIMADOS.vision_plato },
      async (solicitudId) => {
        const respuesta = await this.vision.analizar({
          solicitudId,
          instrucciones: INSTRUCCIONES_PLATO,
          imagen,
          esquemaSalida: ESQUEMA_ESTIMACION_PLATO,
        });
        const datos = validar(esquemaEstimacionPlato, respuesta.datos);
        if (!datos.es_comida || datos.alimentos.length === 0) {
          throw new UnprocessableEntityException({ codigo: 'imagen_sin_comida' });
        }
        return { resultado: datos, uso: respuesta.uso };
      },
    );

    const personalizado = personalizarPlato(estimacion, await this.diccionario.obtener(), reglas.restricciones);
    return {
      estimacion: personalizado,
      registroSugerido: {
        origen: 'foto_plato',
        descripcion: personalizado.alimentos.map((a) => a.nombre).join(', ').slice(0, 300),
        nutrientes: personalizado.total,
      },
      creditosCobrados,
    };
  }

  // ---------------------------------------------------------------------------

  /**
   * Controles antes de reservar créditos, en este orden: proveedor de IA
   * configurado, imagen válida, acceso a la historia, consentimiento para IA
   * y familia con suscripción habilitada.
   */
  private async prepararVision(
    actorId: string,
    usuarioId: string,
    archivo: Buffer,
    origen: Origen,
    recurso: string,
  ): Promise<{ imagen: ImagenDepurada; reglas: ReglasPaciente; familiaId: string }> {
    if (!this.vision.configurado) {
      throw new ServiceUnavailableException({ codigo: 'ia_no_configurada' });
    }
    const imagen = depurarImagen(archivo);
    const reglas = await this.reglas(actorId, usuarioId, origen, recurso);
    if (!reglas.contextoIa.habilitado) {
      throw new ForbiddenException({ codigo: 'consentimiento_ia_requerido' });
    }
    const familiaId = await this.creditos.familiaQuePaga(actorId, usuarioId);
    return { imagen, reglas, familiaId };
  }

  private reglas(actorId: string, usuarioId: string, origen: Origen, recurso: string, recursoId?: string) {
    return this.acceso.ejecutar(
      actorId,
      usuarioId,
      { accion: 'clinica.historia.lectura', origen, recursoId, detalle: { recurso } },
      (trx, acceso) => this.motor.reglasDe(trx, acceso),
    );
  }
}

/** La salida del modelo se valida siempre: lo que no cumple el esquema es una respuesta inválida (502). */
function validar<T extends z.ZodType>(esquema: T, datos: unknown): z.output<T> {
  const resultado = esquema.safeParse(datos);
  if (!resultado.success) {
    throw new BadGatewayException({ codigo: 'respuesta_ia_invalida' });
  }
  return resultado.data;
}
