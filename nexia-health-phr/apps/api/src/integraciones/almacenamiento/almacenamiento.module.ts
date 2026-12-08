import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../../config/configuracion.js';
import { AlmacenNoConfigurado } from './almacen-no-configurado.js';
import { ALMACEN_ESTUDIOS } from './puerto-almacen.js';
import { S3Adaptador } from './s3.adaptador.js';

@Global()
@Module({
  providers: [
    {
      provide: ALMACEN_ESTUDIOS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Configuracion, true>) => {
        const bucket = config.get('ALMACEN_S3_BUCKET', { infer: true });
        return bucket
          ? new S3Adaptador({
              bucket,
              region: config.get('ALMACEN_S3_REGION', { infer: true }),
              endpoint: config.get('ALMACEN_S3_ENDPOINT', { infer: true }),
              forzarRuta: config.get('ALMACEN_S3_FORZAR_RUTA', { infer: true }),
              vigenciaSegundos: config.get('ALMACEN_URL_VIGENCIA_SEGUNDOS', { infer: true }),
            })
          : new AlmacenNoConfigurado();
      },
    },
  ],
  exports: [ALMACEN_ESTUDIOS],
})
export class AlmacenamientoModule {}
