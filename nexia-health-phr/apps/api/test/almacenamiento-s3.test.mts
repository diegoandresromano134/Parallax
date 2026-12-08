/**
 * Adaptador S3. Sin red: forma de las URLs firmadas (encabezados firmados,
 * vigencia) y Content-Disposition. Con PRUEBAS_S3_ENDPOINT (MinIO, LocalStack
 * o moto): ida y vuelta real de carga, inspección, descarga y borrado.
 *   PRUEBAS_S3_ENDPOINT=http://localhost:9000 PRUEBAS_S3_BUCKET=nexia-estudios \
 *   AWS_ACCESS_KEY_ID=nexia AWS_SECRET_ACCESS_KEY=nexia-minio npm test
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { disposicionDeContenido, S3Adaptador } from '../dist/integraciones/almacenamiento/s3.adaptador.js';

const ENDPOINT = process.env.PRUEBAS_S3_ENDPOINT;
const credenciales = {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'prueba',
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'prueba',
};

const adaptador = (endpoint = 'http://s3.prueba.local:9000', bucket = 'nexia-estudios') =>
  new S3Adaptador({ bucket, region: 'sa-east-1', endpoint, forzarRuta: true, vigenciaSegundos: 300, credenciales });

const archivo = Buffer.from('%PDF-1.7\nestudio de prueba');
const sha256 = createHash('sha256').update(archivo).digest();

describe('adaptador S3: URLs firmadas', () => {
  it('la URL de carga firma tipo, tamaño y checksum como encabezados', async () => {
    const carga = await adaptador().urlDeCarga({
      clave: 'pacientes/p/estudios/e',
      tipoContenido: 'application/pdf',
      tamanioBytes: archivo.length,
      sha256,
    });
    const url = new URL(carga.url);
    assert.equal(url.pathname, '/nexia-estudios/pacientes/p/estudios/e');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
    assert.deepEqual(url.searchParams.get('X-Amz-SignedHeaders')?.split(';'), [
      'content-length',
      'content-type',
      'host',
      'x-amz-checksum-sha256',
    ]);
    assert.equal(url.searchParams.get('x-amz-checksum-sha256'), null, 'el checksum no va en la query');
    assert.deepEqual(carga.encabezados, {
      'content-type': 'application/pdf',
      'x-amz-checksum-sha256': sha256.toString('base64'),
    });
    assert.equal(carga.metodo, 'PUT');
    assert.ok(carga.expiraEn.getTime() - Date.now() <= 300_000);
  });

  it('la URL de descarga fija el nombre, el tipo y que no se guarde en cachés', async () => {
    const descarga = await adaptador().urlDeDescarga({
      clave: 'pacientes/p/estudios/e',
      nombreArchivo: 'Análisis "junio".pdf',
      tipoContenido: 'application/pdf',
      disposicion: 'attachment',
    });
    const url = new URL(descarga.url);
    assert.equal(url.searchParams.get('response-content-type'), 'application/pdf');
    assert.equal(url.searchParams.get('response-cache-control'), 'private, no-store');
    assert.equal(
      url.searchParams.get('response-content-disposition'),
      `attachment; filename="Analisis _junio_.pdf"; filename*=UTF-8''An%C3%A1lisis%20%22junio%22.pdf`,
    );
  });

  it('Content-Disposition seguro con nombres no ASCII', () => {
    assert.equal(disposicionDeContenido('inline', 'radiografía (1).png'), `inline; filename="radiografia (1).png"; filename*=UTF-8''radiograf%C3%ADa%20%281%29.png`);
  });
});

describe('adaptador S3: ida y vuelta', { skip: !ENDPOINT && 'sin PRUEBAS_S3_ENDPOINT' }, () => {
  it('carga con la URL firmada, inspecciona, descarga y borra', async () => {
    const { S3Client, CreateBucketCommand } = await import('@aws-sdk/client-s3');
    const bucket = process.env.PRUEBAS_S3_BUCKET ?? 'nexia-pruebas';
    await new S3Client({ region: 'sa-east-1', endpoint: ENDPOINT, forcePathStyle: true, credentials: credenciales })
      .send(new CreateBucketCommand({ Bucket: bucket, CreateBucketConfiguration: { LocationConstraint: 'sa-east-1' } }))
      .catch((error) => {
        if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name)) throw error;
      });

    const s3 = adaptador(ENDPOINT, bucket);
    const clave = `pacientes/${randomUUID()}/estudios/${randomUUID()}`;
    assert.equal(await s3.inspeccionar(clave), null);

    const carga = await s3.urlDeCarga({ clave, tipoContenido: 'application/pdf', tamanioBytes: archivo.length, sha256 });
    const subida = await fetch(carga.url, { method: 'PUT', headers: carga.encabezados, body: archivo });
    assert.equal(subida.status, 200, await subida.text());

    const objeto = await s3.inspeccionar(clave);
    assert.equal(objeto?.tamanioBytes, archivo.length);
    assert.equal(objeto?.tipoContenido, 'application/pdf');
    // Algunos emuladores no informan el checksum; S3 sí.
    if (objeto?.sha256) assert.ok(objeto.sha256.equals(sha256));

    const descarga = await s3.urlDeDescarga({ clave, nombreArchivo: 'estudio.pdf', tipoContenido: 'application/pdf', disposicion: 'inline' });
    const bajada = await fetch(descarga.url);
    assert.equal(bajada.status, 200);
    assert.ok(Buffer.from(await bajada.arrayBuffer()).equals(archivo));
    assert.match(bajada.headers.get('content-disposition') ?? '', /^inline; filename="estudio.pdf"/);

    await s3.eliminar(clave);
    await s3.eliminar(clave); // idempotente
    assert.equal(await s3.inspeccionar(clave), null);
  });
});
