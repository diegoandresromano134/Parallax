import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Configuracion } from '../../config/configuracion.js';
import { MercadoPagoAdaptador } from './mercado-pago.adaptador.js';
import { PagosNoConfigurados } from './pagos-no-configurados.js';
import { PROVEEDOR_PAGOS } from './puerto-pagos.js';

@Global()
@Module({
  providers: [
    {
      provide: PROVEEDOR_PAGOS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Configuracion, true>) => {
        const accessToken = config.get('PAGOS_MP_ACCESS_TOKEN', { infer: true });
        return accessToken
          ? new MercadoPagoAdaptador({ accessToken, secretoWebhook: config.get('PAGOS_MP_WEBHOOK_SECRETO', { infer: true }) })
          : new PagosNoConfigurados();
      },
    },
  ],
  exports: [PROVEEDOR_PAGOS],
})
export class PagosModule {}
