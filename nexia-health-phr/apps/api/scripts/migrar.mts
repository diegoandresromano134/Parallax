/**
 * Runner de migraciones SQL (sin dependencias extra: solo `pg`).
 *
 *   node scripts/migrar.mts                          aplica db/migraciones/*.sql
 *   node scripts/migrar.mts --semillas               + db/semillas/*.sql (idempotentes)
 *   node scripts/migrar.mts --semillas --desarrollo  + db/semillas/desarrollo/*.sql
 *
 * - Cada migración corre en su propia transacción y se registra con su checksum.
 * - Las migraciones son inmutables: si una ya aplicada cambió, aborta.
 * - Un advisory lock evita que dos despliegues migren a la vez.
 * - Usa DATABASE_URL_MIGRACIONES (rol dueño del esquema), nunca el rol de la API.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

const DIRECTORIO_DB = join(import.meta.dirname, '..', 'db');
const argumentos = new Set(process.argv.slice(2));

async function archivosSql(subdirectorio: string): Promise<string[]> {
  const directorio = join(DIRECTORIO_DB, subdirectorio);
  const nombres = await readdir(directorio);
  return nombres.filter((n) => n.endsWith('.sql')).sort().map((n) => join(directorio, n));
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL_MIGRACIONES;
  if (!url) {
    throw new Error('Falta DATABASE_URL_MIGRACIONES');
  }

  const cliente = new pg.Client({ connectionString: url, application_name: 'nexia-migraciones' });
  await cliente.connect();

  try {
    await cliente.query(`select pg_advisory_lock(hashtext('nexia_migraciones'))`);
    await cliente.query(`
      create schema if not exists nucleo;
      create table if not exists nucleo.migraciones_aplicadas (
        nombre      text primary key,
        checksum    text not null,
        aplicada_en timestamptz not null default now()
      )`);

    const { rows } = await cliente.query<{ nombre: string; checksum: string }>(
      'select nombre, checksum from nucleo.migraciones_aplicadas',
    );
    const aplicadas = new Map(rows.map((r) => [r.nombre, r.checksum]));

    for (const archivo of await archivosSql('migraciones')) {
      const nombre = archivo.split('/').pop()!;
      const contenido = await readFile(archivo, 'utf8');
      const checksum = createHash('sha256').update(contenido).digest('hex');

      const previo = aplicadas.get(nombre);
      if (previo !== undefined) {
        if (previo !== checksum) {
          throw new Error(`La migración ${nombre} cambió después de aplicarse: crear una nueva`);
        }
        continue;
      }

      process.stdout.write(`▸ ${nombre} … `);
      await cliente.query('begin');
      try {
        await cliente.query(contenido);
        await cliente.query('insert into nucleo.migraciones_aplicadas (nombre, checksum) values ($1, $2)', [
          nombre,
          checksum,
        ]);
        await cliente.query('commit');
        console.log('ok');
      } catch (error) {
        await cliente.query('rollback');
        console.log('ERROR');
        throw error;
      }
    }

    if (argumentos.has('--semillas')) {
      const semillas = [
        ...(await archivosSql('semillas')),
        ...(argumentos.has('--desarrollo') ? await archivosSql(join('semillas', 'desarrollo')) : []),
      ];
      for (const archivo of semillas) {
        process.stdout.write(`▸ semilla ${archivo.split('/').pop()} … `);
        await cliente.query('begin');
        try {
          await cliente.query(await readFile(archivo, 'utf8'));
          await cliente.query('commit');
          console.log('ok');
        } catch (error) {
          await cliente.query('rollback');
          console.log('ERROR');
          throw error;
        }
      }
    }
  } finally {
    await cliente.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
