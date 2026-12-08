import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { Configuracion } from './config/configuracion.js';
import { FiltroErrores } from './nucleo/errores/filtro-errores.js';
import { crearPipeValidacion } from './nucleo/validacion/pipe-validacion.js';

/** Configuración HTTP común a main.ts y a las pruebas e2e. */
export function configurarAplicacion(app: NestExpressApplication): NestExpressApplication {
  const config = app.get<ConfigService<Configuracion, true>>(ConfigService);

  // Detrás del balanceador (red privada de la VPC) la IP real llega en
  // X-Forwarded-For; solo se confía en ese encabezado si lo pone un proxy interno.
  app.set('trust proxy', 'loopback, uniquelocal');

  app.use(helmet());
  // Los lotes de sincronización de biometría (hasta 500 muestras) superan los
  // 100 kB que acepta Express por defecto.
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({ origin: config.get('CORS_ORIGENES', { infer: true }), credentials: false });
  app.setGlobalPrefix('v1', { exclude: ['monitoreo/vivo', 'monitoreo/listo'] });
  app.useGlobalPipes(crearPipeValidacion());
  app.useGlobalFilters(new FiltroErrores(app.get(HttpAdapterHost).httpAdapter));
  app.enableShutdownHooks();
  return app;
}
