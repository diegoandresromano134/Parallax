import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../../config/configuracion.js';
import { BedrockVisionAdaptador } from './bedrock-vision.adaptador.js';
import { PROVEEDOR_VISION } from './puerto-vision.js';
import { VisionNoConfigurada } from './vision-no-configurada.js';

@Global()
@Module({
  providers: [
    {
      provide: PROVEEDOR_VISION,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Configuracion, true>) => {
        const region = config.get('IA_BEDROCK_REGION', { infer: true });
        return config.get('IA_PROVEEDOR', { infer: true }) === 'bedrock' && region
          ? new BedrockVisionAdaptador({
              region,
              modelo: config.get('IA_BEDROCK_MODELO', { infer: true }),
              modeloRespaldo: config.get('IA_BEDROCK_MODELO_RESPALDO', { infer: true }),
            })
          : new VisionNoConfigurada();
      },
    },
  ],
  exports: [PROVEEDOR_VISION],
})
export class VisionModule {}
