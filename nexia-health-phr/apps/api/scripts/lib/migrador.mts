/**
 * Migrador SQL (sin dependencias extra: solo `pg`). Lo usan el script
 * `scripts/migrar.mts` y las pruebas e2e para preparar bases efímeras.
 *
 * - Cada migración corre en su propia transacción y se registra con su checksum.
 * - Las migraciones son inmutables: si una ya aplicada cambió, aborta.
 * - Un advisory lock evita que dos despliegues migren a la vez.
 * - Las semillas son idempotentes y se aplican siempre que se piden.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import pg from 'pg';

export const DIRECTORIO_DB = join(import.meta.dirname, '..', '..', 'db');

export interface OpcionesMigracion {
  /** Conexión con el rol dueño del esquema (nunca el rol de la API). */
  url: string;
  semillas?: boolean;
  /** Además de las semillas, los datos de demostración (planes y tarifas). */
  desarrollo?: boolean;
  /** Recibe una línea por archivo aplicado. */
  informar?: (linea: string) => void;
}

async function archivosSql(subdirectorio: string): Promise<string[]> {
  const directorio = join(DIRECTORIO_DB, subdirectorio);
  const nombres = await readdir(directorio);
  return nombres
    .filter((n) => n.endsWith('.sql'))
    .sort()
    .map((n) => join(directorio, n));
}

async function enTransaccion(cliente: pg.Client, trabajo: () => Promise<void>): Promise<void> {
  await cliente.query('begin');
  try {
    await trabajo();
    await cliente.query('commit');
  } catch (error) {
    await cliente.query('rollback');
    throw error;
  }
}

export async function migrar(opciones: OpcionesMigracion): Promise<void> {
  const informar = opciones.informar ?? (() => {});
  const cliente = new pg.Client({ connectionString: opciones.url, application_name: 'nexia-migraciones' });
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
      const nombre = basename(archivo);
      const contenido = await readFile(archivo, 'utf8');
      const checksum = createHash('sha256').update(contenido).digest('hex');

      const previo = aplicadas.get(nombre);
      if (previo !== undefined) {
        if (previo !== checksum) {
          throw new Error(`La migración ${nombre} cambió después de aplicarse: crear una nueva`);
        }
        continue;
      }

      await enTransaccion(cliente, async () => {
        await cliente.query(contenido);
        await cliente.query('insert into nucleo.migraciones_aplicadas (nombre, checksum) values ($1, $2)', [
          nombre,
          checksum,
        ]);
      });
      informar(`▸ ${nombre} ok`);
    }

    if (opciones.semillas) {
      const semillas = [
        ...(await archivosSql('semillas')),
        ...(opciones.desarrollo ? await archivosSql(join('semillas', 'desarrollo')) : []),
      ];
      for (const archivo of semillas) {
        const contenido = await readFile(archivo, 'utf8');
        await enTransaccion(cliente, async () => {
          await cliente.query(contenido);
        });
        informar(`▸ semilla ${basename(archivo)} ok`);
      }
    }
  } finally {
    await cliente.end();
  }
}
