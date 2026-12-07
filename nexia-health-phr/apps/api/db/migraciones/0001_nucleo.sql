-- =============================================================================
-- Nexia Health PHR · 0001 · Núcleo
-- Extensiones, esquemas, roles de grupo y utilidades compartidas.
-- -----------------------------------------------------------------------------
-- Esquemas = límites de dominio Y de privilegios:
--   nucleo        utilidades transversales y outbox de eventos
--   identidad     PII: usuarios, familias, membresías, permisos       (Módulo A)
--   facturacion   planes, suscripciones, créditos de IA               (Módulo A)
--   clinica       PHI seudonimizada (sin nombres ni documentos)       (Módulos B-F)
--   trazabilidad  registro de accesos, solo inserción
--
-- Códigos de error propios (SQLSTATE), mapeados a HTTP por la API:
--   NX402  créditos / plan insuficiente  -> 402 + oferta de up-sell
--   NX403  operación prohibida           -> 403
--   NX404  recurso inexistente           -> 404
--   NX409  conflicto de regla de negocio -> 409
--   NX422  dato inválido                 -> 422
--   NX500  configuración faltante        -> 500
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS citext;      -- emails sin distinción de mayúsculas
CREATE EXTENSION IF NOT EXISTS btree_gist;  -- restricciones EXCLUDE con igualdad + rangos

CREATE SCHEMA IF NOT EXISTS nucleo;
CREATE SCHEMA IF NOT EXISTS identidad;
CREATE SCHEMA IF NOT EXISTS facturacion;
CREATE SCHEMA IF NOT EXISTS clinica;
CREATE SCHEMA IF NOT EXISTS trazabilidad;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Roles de grupo sin login. Los usuarios de conexión se crean desde IaC
-- (Terraform/Pulumi) y se agregan como miembros:
--   CREATE ROLE api_prod LOGIN PASSWORD '...' IN ROLE nexia_api;
-- La API NUNCA se conecta como dueña de las tablas: si lo hiciera, RLS no aplicaría.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexia_api') THEN
    CREATE ROLE nexia_api NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexia_worker_clinico') THEN
    -- Workers de OCR / motor de reglas: ven PHI seudonimizada, nunca el esquema identidad.
    CREATE ROLE nexia_worker_clinico NOLOGIN;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- UUID v7 (RFC 9562): ordenado por tiempo, ideal para PK de tablas con mucha
-- inserción (índices B-tree compactos). En PostgreSQL 18+ usar uuidv7() nativo.
-- Para identificadores que salen del perímetro (seudónimo clínico) se usa v4,
-- porque v7 expone el instante de creación.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION nucleo.uuid_generate_v7()
RETURNS uuid
LANGUAGE sql
VOLATILE
AS $$
  SELECT encode(
           set_bit(
             set_bit(
               overlay(uuid_send(gen_random_uuid())
                       PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
                       FROM 1 FOR 6),
               52, 1),
             53, 1),
           'hex')::uuid;
$$;

-- Mantiene actualizado_en en cada UPDATE.
CREATE OR REPLACE FUNCTION nucleo.tg_actualizado_en()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.actualizado_en := now();
  RETURN NEW;
END
$$;

-- Usuario autenticado de la transacción en curso. La API lo fija al abrir cada
-- transacción con: SELECT set_config('nexia.usuario_id', $1, true)
-- (el tercer argumento = true lo limita a la transacción: seguro con pools).
CREATE OR REPLACE FUNCTION nucleo.usuario_actual()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(current_setting('nexia.usuario_id', true), '')::uuid;
$$;

-- Tablas de solo inserción (historiales, registro de accesos).
CREATE OR REPLACE FUNCTION nucleo.tg_solo_insercion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '%.% es de solo inserción (% no permitido)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'NX403';
END
$$;

-- Datos clínicos: no se borran físicamente salvo dentro del procedimiento de
-- supresión (derecho del titular de los datos), que fija nexia.supresion_autorizada.
-- Es una protección contra errores; la protección real es que nexia_api no
-- tiene privilegio DELETE sobre el esquema clinica.
CREATE OR REPLACE FUNCTION nucleo.tg_bloquear_borrado()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF coalesce(current_setting('nexia.supresion_autorizada', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Borrado físico no permitido en %.%; usar el procedimiento de supresión',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = 'NX403';
  END IF;
  RETURN OLD;
END
$$;

-- -----------------------------------------------------------------------------
-- Outbox transaccional: los cambios de dominio publican eventos en la MISMA
-- transacción que los produce. Un relay los lee con FOR UPDATE SKIP LOCKED y
-- los envía al bus (SQS/SNS, Pub/Sub, Redis Streams). Evita el "dual write".
-- -----------------------------------------------------------------------------
CREATE TABLE nucleo.outbox_eventos (
  id            uuid        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  tipo          text        NOT NULL CHECK (tipo ~ '^[a-z_]+(\.[a-z_]+)+$'),
  agregado_id   uuid        NOT NULL,
  payload       jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  creado_en     timestamptz NOT NULL DEFAULT now(),
  publicado_en  timestamptz,
  intentos      integer     NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  ultimo_error  text
);

CREATE INDEX outbox_eventos_pendientes_idx
  ON nucleo.outbox_eventos (creado_en)
  WHERE publicado_en IS NULL;

COMMENT ON TABLE nucleo.outbox_eventos IS
  'Outbox transaccional. Puede contener seudónimos clínicos: el bus debe estar dentro del perímetro de cumplimiento.';
