import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import type { Configuracion } from './config/configuracion.js';
import { FiltroErrores } from './nucleo/errores/filtro-errores.js';

async function arrancar(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get<ConfigService<Configuracion, true>>(ConfigService);

  app.use(helmet());
  app.enableCors({ origin: config.get('CORS_ORIGENES', { infer: true }), credentials: false });
  app.setGlobalPrefix('v1', { exclude: ['monitoreo/vivo', 'monitoreo/listo'] });
  app.useGlobalFilters(new FiltroErrores(app.get(HttpAdapterHost).httpAdapter));
  app.enableShutdownHooks();

  const puerto = config.get('PUERTO', { infer: true });
  await app.listen(puerto);
  Logger.log(`Nexia API escuchando en :${puerto}`, 'Arranque');
}

void arrancar();
