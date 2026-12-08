/**
 * Entorno e2e: base PostgreSQL efímera migrada, IdP falso (JWKS local) y la
 * API real compilada (dist/) escuchando en un puerto libre.
 *
 * Requiere un PostgreSQL accesible con un rol que pueda crear bases y roles:
 *   PRUEBAS_DATABASE_URL=postgres://postgres:nexia@localhost:5432/postgres  (docker compose)
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { migrar } from '../../scripts/lib/migrador.mts';

const URL_ADMIN = process.env.PRUEBAS_DATABASE_URL ?? 'postgres://postgres:nexia@localhost:5432/postgres';
const EMISOR = 'https://idp.prueba.nexia';
const AUDIENCIA = 'nexia-api';
const ROL_API = 'nexia_api_e2e';

export interface Respuesta<T = any> {
  estado: number;
  cuerpo: T;
  encabezados: Headers;
}

export interface Cliente {
  get<T = any>(ruta: string, encabezados?: Record<string, string>): Promise<Respuesta<T>>;
  post<T = any>(ruta: string, cuerpo?: unknown, encabezados?: Record<string, string>): Promise<Respuesta<T>>;
  put<T = any>(ruta: string, cuerpo?: unknown): Promise<Respuesta<T>>;
  patch<T = any>(ruta: string, cuerpo?: unknown): Promise<Respuesta<T>>;
  delete<T = any>(ruta: string): Promise<Respuesta<T>>;
  /** multipart/form-data con un archivo (o sin ninguno, para probar el error). */
  postArchivo<T = any>(ruta: string, archivo?: { datos: Buffer; tipo: string; nombre?: string; campo?: string }): Promise<Respuesta<T>>;
}

export interface Reclamos {
  sub: string;
  email?: string;
  email_verified?: boolean;
}

export interface Entorno {
  url: string;
  /** Cliente sin token o con el token de una identidad del IdP falso. */
  cliente(reclamos?: Reclamos): Cliente;
  /** Consultas directas con el rol dueño (preparar escenarios y verificar efectos). */
  sql<T extends pg.QueryResultRow = any>(texto: string, valores?: unknown[]): Promise<T[]>;
  /** Obtiene un proveedor de la app (p. ej. para ejecutar una tarea programada). */
  obtener<T>(token: unknown): T;
  cerrar(): Promise<void>;
}

function urlCon(base: string, cambios: { usuario?: string; clave?: string; base?: string }): string {
  const url = new URL(base);
  if (cambios.usuario) url.username = cambios.usuario;
  if (cambios.clave) url.password = cambios.clave;
  if (cambios.base) url.pathname = `/${cambios.base}`;
  return url.toString();
}

async function conAdmin<T>(url: string, trabajo: (c: pg.Client) => Promise<T>): Promise<T> {
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  try {
    return await trabajo(cliente);
  } finally {
    await cliente.end();
  }
}

export async function crearEntorno(opciones: { sobrescribir?: Array<{ token: unknown; valor: unknown }> } = {}): Promise<Entorno> {
  // 1. Base efímera migrada + rol de login de la API (miembro de nexia_api, nunca dueño).
  const nombreBase = `nexia_e2e_${process.pid}_${randomBytes(3).toString('hex')}`;
  await conAdmin(URL_ADMIN, (c) => c.query(`create database ${nombreBase}`));
  const urlBase = urlCon(URL_ADMIN, { base: nombreBase });
  await migrar({ url: urlBase, semillas: true, desarrollo: true });
  await conAdmin(urlBase, (c) =>
    c.query(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = '${ROL_API}') then
          create role ${ROL_API} login password '${ROL_API}' in role nexia_api;
        end if;
      end $$`),
  );

  // 2. IdP falso: par de claves RS256 y JWKS servido localmente.
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'prueba', alg: 'RS256', use: 'sig' };
  const servidorJwks: Server = createServer((_solicitud, respuesta) => {
    respuesta.setHeader('content-type', 'application/json');
    respuesta.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((listo) => servidorJwks.listen(0, '127.0.0.1', listo));
  const puertoJwks = (servidorJwks.address() as AddressInfo).port;

  // 3. Configuración (antes de importar AppModule: ConfigModule la lee al cargarse).
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: urlCon(URL_ADMIN, { usuario: ROL_API, clave: ROL_API, base: nombreBase }),
    DB_POOL_MAX: '4',
    AUTH_JWKS_URL: `http://127.0.0.1:${puertoJwks}/jwks.json`,
    AUTH_EMISOR: EMISOR,
    AUTH_AUDIENCIA: AUDIENCIA,
    URL_PUBLICA_APP: 'https://app.nexia.prueba',
    CIFRADO_CLAVE_DATOS: randomBytes(32).toString('base64'),
    CIFRADO_CLAVE_INDICE: randomBytes(32).toString('base64'),
    PAGOS_MP_ACCESS_TOKEN: '',
    PAGOS_MP_WEBHOOK_SECRETO: '',
    ALMACEN_S3_BUCKET: '',
    TAREAS_PROGRAMADAS: 'false',
  });

  // 4. La API compilada, con los proveedores sobrescritos (p. ej. pagos falsos).
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('../../dist/app.module.js');
  const { configurarAplicacion } = await import('../../dist/aplicacion.js');
  let constructor = Test.createTestingModule({ imports: [AppModule] });
  for (const { token, valor } of opciones.sobrescribir ?? []) {
    constructor = constructor.overrideProvider(token as never).useValue(valor);
  }
  const modulo = await constructor.compile();
  const app = configurarAplicacion(modulo.createNestApplication({ logger: ['error'] }));
  await app.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  const firmar = (reclamos: Reclamos) =>
    new SignJWT({ email: reclamos.email, email_verified: reclamos.email_verified ?? true })
      .setProtectedHeader({ alg: 'RS256', kid: 'prueba' })
      .setSubject(reclamos.sub)
      .setIssuer(EMISOR)
      .setAudience(AUDIENCIA)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

  const poolSql = new pg.Pool({ connectionString: urlBase, max: 2 });

  return {
    url,
    cliente(reclamos) {
      const pedir = async (metodo: string, ruta: string, cuerpo?: unknown, extra: Record<string, string> = {}) => {
        const encabezados: Record<string, string> = { ...extra };
        if (reclamos) encabezados.authorization = `Bearer ${await firmar(reclamos)}`;
        const esFormulario = cuerpo instanceof FormData;
        if (cuerpo !== undefined && !esFormulario) encabezados['content-type'] = 'application/json';
        const respuesta = await fetch(`${url}${ruta}`, {
          method: metodo,
          headers: encabezados,
          body: cuerpo === undefined ? undefined : esFormulario ? cuerpo : JSON.stringify(cuerpo),
        });
        const texto = await respuesta.text();
        return { estado: respuesta.status, cuerpo: texto ? JSON.parse(texto) : undefined, encabezados: respuesta.headers };
      };
      return {
        get: (ruta, encabezados) => pedir('GET', ruta, undefined, encabezados),
        post: (ruta, cuerpo, encabezados) => pedir('POST', ruta, cuerpo, encabezados),
        put: (ruta, cuerpo) => pedir('PUT', ruta, cuerpo),
        patch: (ruta, cuerpo) => pedir('PATCH', ruta, cuerpo),
        delete: (ruta) => pedir('DELETE', ruta),
        postArchivo: (ruta, archivo) => {
          const formulario = new FormData();
          if (archivo) {
            formulario.append(archivo.campo ?? 'imagen', new Blob([archivo.datos], { type: archivo.tipo }), archivo.nombre ?? 'foto');
          } else {
            formulario.append('otro', 'sin archivo');
          }
          return pedir('POST', ruta, formulario);
        },
      };
    },
    async sql(texto, valores) {
      return (await poolSql.query(texto, valores as unknown[])).rows;
    },
    obtener: (token) => app.get(token as never),
    async cerrar() {
      await app.close();
      await poolSql.end();
      await new Promise((listo) => servidorJwks.close(listo));
      await conAdmin(URL_ADMIN, (c) => c.query(`drop database if exists ${nombreBase} with (force)`));
    },
  };
}

/** Consentimientos vigentes para el registro o el alta de un dependiente. */
export async function consentimientosVigentes(cliente: Cliente, incluirIa = false) {
  const { cuerpo } = await cliente.get<Array<{ tipo: string; version: string; obligatorio: boolean }>>(
    '/v1/documentos-legales',
  );
  return cuerpo.filter((d) => d.obligatorio || incluirIa).map(({ tipo, version }) => ({ tipo, version }));
}
