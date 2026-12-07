/**
 * Puerto hacia proveedores de LLM (patrón puertos y adaptadores).
 *
 * Garantía de diseño: el contenido que llega a un LLM de terceros es de tipo
 * `TextoDesidentificado`, que solo puede fabricar el desidentificador
 * (Módulo F). Así, enviar texto crudo de un PDF de laboratorio (que trae
 * nombre, DNI, médico, obra social...) es un error de compilación, no una
 * revisión de código que alguien puede olvidar.
 *
 * Al proveedor solo viaja `solicitudId` como correlación: ni usuario_id,
 * ni paciente_id, ni un hash de ellos.
 */

declare const marcaDesidentificado: unique symbol;

export type TextoDesidentificado = string & { readonly [marcaDesidentificado]: true };

export interface Desidentificador {
  /** Detecta y reemplaza PII (NER + reglas para DNI/CUIT/matrícula/teléfonos/direcciones). */
  desidentificar(textoCrudo: string): Promise<TextoDesidentificado>;
}

export interface UsoIa {
  proveedor: string;
  modelo: string;
  tokensEntrada?: number;
  tokensSalida?: number;
  tokensCache?: number;
  /** Páginas de OCR, imágenes, minutos de audio. */
  unidades?: number;
  costoUsd?: number;
  latenciaMs?: number;
}

export interface SolicitudLlm {
  solicitudId: string;
  /** Perfil de modelo lógico; el adaptador lo traduce al modelo concreto del proveedor. */
  perfil: 'estandar' | 'avanzado' | 'vision';
  instrucciones: string;
  contenido: TextoDesidentificado;
  /** JSON Schema de la salida estructurada esperada (p. ej. marcadores de laboratorio). */
  esquemaSalida?: Record<string, unknown>;
}

export interface RespuestaLlm<T> {
  datos: T;
  uso: UsoIa;
}

export interface ProveedorLlm {
  completar<T>(solicitud: SolicitudLlm): Promise<RespuestaLlm<T>>;
}

export const PROVEEDOR_LLM = Symbol('PROVEEDOR_LLM');
