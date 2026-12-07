import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../../config/configuracion.js';
import { CifradorLocal } from './cifrador-local.js';
import { CIFRADOR_CAMPOS } from './puerto-cifrado.js';

@Global()
@Module({
  providers: [
    {
      provide: CIFRADOR_CAMPOS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Configuracion, true>) =>
        new CifradorLocal(
          Buffer.from(config.get('CIFRADO_CLAVE_DATOS', { infer: true }), 'base64'),
          Buffer.from(config.get('CIFRADO_CLAVE_INDICE', { infer: true }), 'base64'),
        ),
    },
  ],
  exports: [CIFRADOR_CAMPOS],
})
export class CifradoModule {}
