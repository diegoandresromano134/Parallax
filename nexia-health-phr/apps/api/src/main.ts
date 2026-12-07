import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configurarAplicacion } from './aplicacion.js';
import { AppModule } from './app.module.js';
import type { Configuracion } from './config/configuracion.js';

async function arrancar(): Promise<void> {
  const app = configurarAplicacion(await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true }));
  const puerto = app.get<ConfigService<Configuracion, true>>(ConfigService).get('PUERTO', { infer: true });
  await app.listen(puerto);
  Logger.log(`Nexia API escuchando en :${puerto}`, 'Arranque');
}

void arrancar();
