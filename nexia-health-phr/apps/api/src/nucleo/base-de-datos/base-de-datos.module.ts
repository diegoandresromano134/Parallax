import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Configuracion } from '../../config/configuracion.js';
import { ContextoDb, KYSELY } from './contexto-db.service.js';
import type { BaseDeDatos } from './tipos-db.js';

// Las columnas DATE (fecha de nacimiento, diagnóstico) se leen como texto
// 'AAAA-MM-DD': convertirlas a Date las corre de día según la zona horaria.
const OID_DATE = 1082;
pg.types.setTypeParser(OID_DATE, (valor) => valor);

@Global()
@Module({
  providers: [
    {
      provide: KYSELY,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Configuracion, true>) =>
        new Kysely<BaseDeDatos>({
          dialect: new PostgresDialect({
            pool: new pg.Pool({
              connectionString: config.get('DATABASE_URL', { infer: true }),
              max: config.get('DB_POOL_MAX', { infer: true }),
              application_name: 'nexia-api',
              statement_timeout: 10_000,
              idle_in_transaction_session_timeout: 15_000,
            }),
          }),
        }),
    },
    ContextoDb,
  ],
  exports: [ContextoDb],
})
export class BaseDeDatosModule {}
