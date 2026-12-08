import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { betaRefusalFallbackMiddleware } from '@anthropic-ai/sdk';
import { BadGatewayException, UnprocessableEntityException } from '@nestjs/common';
import type { RespuestaLlm } from '../llm/puerto-llm.js';
import type { ProveedorVision, SolicitudVision } from './puerto-vision.js';

export interface OpcionesBedrockVision {
  region: string;
  /** Id del modelo en Bedrock (ver IA_BEDROCK_MODELO). */
  modelo: string;
  /** Modelo que responde si el principal declina la solicitud; sin él, se informa el rechazo. */
  modeloRespaldo?: string;
}

/**
 * Claude en Amazon Bedrock (endpoint Mantle, API de Mensajes) con el SDK
 * oficial. Credenciales: cadena por defecto de AWS (rol IAM en producción).
 * Los datos quedan dentro de la cuenta de AWS.
 *
 * Salida estructurada con `output_config.format` (JSON Schema): el modelo
 * responde un JSON que el dominio valida. Sin temperatura ni presupuesto de
 * razonamiento: en los modelos actuales se controla con `effort`.
 */
export class BedrockVisionAdaptador implements ProveedorVision {
  readonly configurado = true;
  private readonly cliente: AnthropicBedrockMantle;

  constructor(private readonly opciones: OpcionesBedrockVision) {
    this.cliente = new AnthropicBedrockMantle({
      awsRegion: opciones.region,
      timeout: 90_000,
      maxRetries: 2,
      middleware: opciones.modeloRespaldo ? [betaRefusalFallbackMiddleware([{ model: opciones.modeloRespaldo }])] : [],
    });
  }

  async analizar(solicitud: SolicitudVision): Promise<RespuestaLlm<unknown>> {
    const inicio = Date.now();
    const respuesta = await this.cliente.beta.messages.create({
      model: this.opciones.modelo,
      max_tokens: 16_000,
      system: solicitud.instrucciones,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: solicitud.esquemaSalida } },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: solicitud.imagen.tipoMedio, data: solicitud.imagen.datos.toString('base64') },
            },
            { type: 'text', text: 'Analizá la imagen siguiendo las instrucciones y respondé solo con el JSON pedido.' },
          ],
        },
      ],
    });

    if (respuesta.stop_reason === 'refusal') {
      throw new UnprocessableEntityException({ codigo: 'ia_no_analizo_la_imagen' });
    }
    if (respuesta.stop_reason === 'max_tokens') {
      throw new BadGatewayException({ codigo: 'respuesta_ia_invalida' });
    }
    const texto = respuesta.content
      .flatMap((bloque) => (bloque.type === 'text' ? [bloque.text] : []))
      .join('');
    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch {
      throw new BadGatewayException({ codigo: 'respuesta_ia_invalida' });
    }

    // Si respondió el modelo de respaldo, se factura con su tarifa.
    const respondioRespaldo = (respuesta.usage.iterations ?? []).some((paso) => paso.type === 'fallback_message');
    return {
      datos,
      uso: {
        proveedor: 'bedrock',
        modelo: respondioRespaldo && this.opciones.modeloRespaldo ? this.opciones.modeloRespaldo : this.opciones.modelo,
        tokensEntrada: respuesta.usage.input_tokens,
        tokensSalida: respuesta.usage.output_tokens,
        tokensCache: respuesta.usage.cache_read_input_tokens ?? 0,
        unidades: 1,
        latenciaMs: Date.now() - inicio,
      },
    };
  }
}
