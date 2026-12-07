/**
 * Aplica las migraciones SQL pendientes.
 *
 *   node scripts/migrar.mts                          db/migraciones/*.sql
 *   node scripts/migrar.mts --semillas               + db/semillas/*.sql (idempotentes)
 *   node scripts/migrar.mts --semillas --desarrollo  + db/semillas/desarrollo/*.sql
 *
 * Usa DATABASE_URL_MIGRACIONES (rol dueño del esquema), nunca el rol de la API.
 */
import { migrar } from './lib/migrador.mts';

const argumentos = new Set(process.argv.slice(2));
const url = process.env.DATABASE_URL_MIGRACIONES;

if (!url) {
  console.error('Falta DATABASE_URL_MIGRACIONES');
  process.exitCode = 1;
} else {
  await migrar({
    url,
    semillas: argumentos.has('--semillas'),
    desarrollo: argumentos.has('--desarrollo'),
    informar: (linea) => console.log(linea),
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
