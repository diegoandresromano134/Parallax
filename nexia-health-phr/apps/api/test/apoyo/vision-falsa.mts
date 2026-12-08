/**
 * Proveedor de visión falso para los e2e: devuelve las respuestas encoladas
 * (o lanza el error encolado) y guarda cada solicitud para verificar qué
 * habría viajado al proveedor real. Informa el modelo de la tarifa demo.
 */
export class VisionFalsa {
  readonly configurado = true;
  readonly solicitudes: Array<{
    solicitudId: string;
    instrucciones: string;
    imagen: { formato: string; tipoMedio: string; datos: Buffer };
    esquemaSalida: Record<string, unknown>;
  }> = [];
  private readonly respuestas: unknown[] = [];

  responder(...respuestas: unknown[]): void {
    this.respuestas.push(...respuestas);
  }

  async analizar(solicitud: VisionFalsa['solicitudes'][number]) {
    this.solicitudes.push(solicitud);
    if (this.respuestas.length === 0) throw new Error('VisionFalsa: no hay respuesta encolada');
    const respuesta = this.respuestas.shift();
    if (respuesta instanceof Error) throw respuesta;
    return {
      datos: respuesta,
      uso: { proveedor: 'llm_demo', modelo: 'modelo_vision', tokensEntrada: 2000, tokensSalida: 500, unidades: 1, latenciaMs: 5 },
    };
  }
}
