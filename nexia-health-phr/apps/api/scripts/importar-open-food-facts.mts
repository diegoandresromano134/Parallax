/**
 * Importa a nutricion.productos los alimentos argentinos de Open Food Facts.
 *
 *   node scripts/importar-open-food-facts.mts --archivo openfoodfacts-products.jsonl.gz
 *   node scripts/importar-open-food-facts.mts --gtin 7790000000000 [--gtin ...]
 *
 * --archivo: el volcado JSONL de OFF (https://world.openfoodfacts.org/data),
 *   comprimido o no; se procesa por líneas y se filtran los productos de Argentina.
 *   Es la vía recomendada por OFF para cargas masivas (no usar la API para eso).
 * --gtin: productos puntuales por la API v2 (un pedido por código).
 *
 * Las fichas entran como `provisorio` con fuente `open_food_facts`. Una
 * reimportación actualiza solo las fichas que siguen siendo de OFF: las de la
 * comunidad o de la semilla no se pisan. Usa DATABASE_URL_MIGRACIONES.
 */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import pg from 'pg';
import { convertirProductoOff, type FilaProductoOff } from './lib/open-food-facts.mts';

const CAMPOS = [
  'code',
  'product_name',
  'product_name_es',
  'brands',
  'quantity',
  'serving_size',
  'serving_quantity',
  'ingredients_text',
  'ingredients_text_es',
  'allergens_tags',
  'traces_tags',
  'labels_tags',
  'categories_tags',
  'countries_tags',
  'nutriments',
].join(',');

/** OFF pide identificar al cliente; sin datos personales. */
const AGENTE = 'NexiaHealthPHR-importador/0.1';
const LOTE = 500;

const UPSERT = `
  insert into nutricion.productos
    (gtin, nombre, marca, es_liquido, porcion_cantidad, porcion_descripcion, ingredientes,
     alergenos, trazas, sin_tacc, nutrientes, fuente, fuente_id, estado)
  select x.gtin, x.nombre, x.marca, x.es_liquido, x.porcion_cantidad, x.porcion_descripcion, x.ingredientes,
         x.alergenos, x.trazas, x.sin_tacc, x.nutrientes, 'open_food_facts', x.fuente_id, 'provisorio'
    from jsonb_to_recordset($1::jsonb) as x(
      gtin text, nombre text, marca text, es_liquido boolean, porcion_cantidad numeric, porcion_descripcion text,
      ingredientes text, alergenos text[], trazas text[], sin_tacc boolean, nutrientes jsonb, fuente_id text)
  on conflict ((lpad(gtin, 14, '0'))) do update
     set nombre = excluded.nombre,
         marca = excluded.marca,
         es_liquido = excluded.es_liquido,
         porcion_cantidad = excluded.porcion_cantidad,
         porcion_descripcion = excluded.porcion_descripcion,
         ingredientes = excluded.ingredientes,
         alergenos = excluded.alergenos,
         trazas = excluded.trazas,
         sin_tacc = excluded.sin_tacc,
         nutrientes = excluded.nutrientes
   where nutricion.productos.fuente = 'open_food_facts'`;

function argumentos(): { archivo: string | null; gtins: string[] } {
  const lista = process.argv.slice(2);
  const gtins: string[] = [];
  let archivo: string | null = null;
  for (let i = 0; i < lista.length; i += 1) {
    if (lista[i] === '--archivo') archivo = lista[++i] ?? null;
    else if (lista[i] === '--gtin' && lista[i + 1]) gtins.push(lista[++i]!);
  }
  return { archivo, gtins };
}

async function* desdeArchivo(ruta: string): AsyncGenerator<Record<string, unknown>> {
  const flujo = ruta.endsWith('.gz') ? createReadStream(ruta).pipe(createGunzip()) : createReadStream(ruta);
  for await (const linea of createInterface({ input: flujo, crlfDelay: Infinity })) {
    if (!linea.trim()) continue;
    try {
      yield JSON.parse(linea) as Record<string, unknown>;
    } catch {
      // Línea corrupta del volcado: se ignora.
    }
  }
}

async function* desdeApi(gtins: string[]): AsyncGenerator<Record<string, unknown>> {
  for (const gtin of gtins) {
    const respuesta = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(gtin)}?fields=${CAMPOS}`, {
      headers: { 'user-agent': AGENTE },
    });
    if (!respuesta.ok) {
      console.warn(`${gtin}: OFF respondió ${respuesta.status}`);
      continue;
    }
    const cuerpo = (await respuesta.json()) as { status?: number; product?: Record<string, unknown> };
    if (cuerpo.status === 1 && cuerpo.product) yield { code: gtin, ...cuerpo.product };
    else console.warn(`${gtin}: no está en Open Food Facts`);
  }
}

async function importar(): Promise<void> {
  const url = process.env.DATABASE_URL_MIGRACIONES;
  const { archivo, gtins } = argumentos();
  if (!url || (!archivo && gtins.length === 0)) {
    console.error('Uso: DATABASE_URL_MIGRACIONES=... node scripts/importar-open-food-facts.mts --archivo <jsonl[.gz]> | --gtin <código>');
    process.exitCode = 1;
    return;
  }
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  const descartados = new Map<string, number>();
  let leidos = 0;
  let importados = 0;
  let lote: FilaProductoOff[] = [];
  const volcar = async () => {
    if (lote.length === 0) return;
    const resultado = await cliente.query(UPSERT, [JSON.stringify(lote)]);
    importados += resultado.rowCount ?? 0;
    lote = [];
  };
  try {
    for await (const producto of archivo ? desdeArchivo(archivo) : desdeApi(gtins)) {
      leidos += 1;
      // Por la API se pide un código puntual: se acepta aunque OFF no lo marque como argentino.
      const resultado = convertirProductoOff(producto, archivo !== null);
      if ('descartado' in resultado) {
        descartados.set(resultado.descartado, (descartados.get(resultado.descartado) ?? 0) + 1);
        continue;
      }
      // Un código repetido en el mismo lote rompería el upsert: gana el último.
      lote = lote.filter((f) => f.gtin.padStart(14, '0') !== resultado.fila.gtin.padStart(14, '0'));
      lote.push(resultado.fila);
      if (lote.length >= LOTE) await volcar();
    }
    await volcar();
  } finally {
    await cliente.end();
  }
  console.log(`Leídos: ${leidos}. Importados o actualizados: ${importados}.`);
  for (const [motivo, cantidad] of descartados) console.log(`Descartados (${motivo}): ${cantidad}`);
}

await importar().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
