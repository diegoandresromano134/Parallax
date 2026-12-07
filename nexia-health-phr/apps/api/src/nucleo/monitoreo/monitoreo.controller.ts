import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'kysely';
import { Publico } from '../autenticacion/decoradores.js';
import { ContextoDb } from '../base-de-datos/contexto-db.service.js';

/** Sondas para el orquestador (ECS/Kubernetes/Cloud Run). */
@Publico()
@Controller('monitoreo')
export class MonitoreoController {
  constructor(private readonly db: ContextoDb) {}

  @Get('vivo')
  vivo() {
    return { estado: 'ok' };
  }

  @Get('listo')
  async listo() {
    try {
      await sql`select 1`.execute(this.db.sistema);
    } catch {
      throw new ServiceUnavailableException({ estado: 'sin_base_de_datos' });
    }
    return { estado: 'ok' };
  }
}
