# Módulo Comercial: Portal de Brokers, Auditoría interna y chat

Este documento es la referencia técnica del Módulo Comercial del holding (Care Salud, Celius y MyC). Cada ingreso de un titular es una **Ficha**. Cubre los tres entregables:

1. [Esquema de la base de datos](#1-esquema-de-la-base-de-datos): Fichas, unidades de negocio y contratos, integrantes, hashes (afiliado, auditora, médico y override), catálogo de motivos, lista negra y salas de chat.
2. [Lógica del backend](#2-lógica-del-backend):
   - aislamiento entre brokers;
   - máquina de estados condicional;
   - envío condicional del QR y del aviso de Clave Fiscal;
   - bot de avisos por WebSocket.
3. [Componentes del frontend](#3-componentes-del-frontend):
   - Portal del Broker (DNI con giro 3D y OCR, DDJJ dinámica, tablero);
   - Panel Interno (aprobación y override con hash, desplegable de motivos);
   - widget de chat flotante.

Al final están las [decisiones tomadas](#4-decisiones-y-supuestos) donde el pedido dejaba lugar a interpretación, y [cómo probarlo](#5-pruebas).

> Este documento amplía [Ventas y Auditoría de Fichas](ventas-fichas.md) (firmas, webhooks e IA en detalle) y [Chat interno](chat-interno.md) (protocolo del WebSocket).

## Mapa: requisito → código

| Requisito | Dónde está |
|---|---|
| Reglas compartidas: unidades, planes, estados 1 a 4, `siguiente()`, motivos, override, SLA, cruce del DNI, DDJJ, plantilla del bot, domicilio y edad, documentación obligatoria y opcional, Clave Fiscal del Estado 4, trazabilidad | `js/core/ventas.js` (lo usan el servidor, el panel y la demostración) |
| Solo video para el broker: lee el contenedor del archivo y busca una pista de video | `js/core/medios.js` (navegador y servidor) |
| Aislamiento por broker en los datos (`fichaParaBroker`, `filtrar`) | `js/core/modelo.js` |
| API, middleware, archivos en espera (DNI sin borrador), Clave Fiscal AES-256, firmas, override, QR, aprobación, legajo inmutable | `server/fichas.js` |
| Chat: canal privado por broker, presencia, grupos, bot | `js/core/chat.js` (reglas), `server/chat.js` (WebSocket), `js/chat.js` (widget) |
| Firma pública del afiliado (contrato + DDJJ Sí/No + trazo) | `firma.html`, `js/firma-afiliado.js`, `css/firma.css` |
| Pantallas del portal y del panel interno | `js/vistas/fichas.js`, `js/fichas-servicio.js`, `css/ventas.css` |
| Eventos de la aprobación (padrón, credenciales, comisiones) | `server/eventos.js` |
| RAG normativo de la Superintendencia | `js/core/normativa.js`, `server/normativa.js` |
| Pruebas | `test/fichas.test.js`, `test/chat.test.js`, `test/medios.test.js` |

## Roles

| Rol (`modelo.js`) | En el Módulo Comercial |
|---|---|
| `broker` | Carga y sigue **solo sus** Fichas. Carga la Clave Fiscal recién cuando Administración se la pide (Estado 4). En el chat ve un único canal, con «Equipo Comercial». No ve el pre-dictamen, ni la grabación, ni la evidencia de las firmas, ni la lista negra, ni la trazabilidad interna. |
| `comercial` | Equipo Comercial interno: ve todas las Fichas y atiende un chat por broker. |
| `auditor` | Administración de Auditoría: Estado 1, auditoría telefónica (o la auditoría de la videollamada que aportó el broker) y sello de la auditora (hash). En el Estado 4 es Administración: «Solicitar Clave Fiscal», QR de ARCA y cierre. |
| `medico` | Médico Auditor: dictamen y aprobación con hash (Estado 3). |
| `admin` | **Administrador Principal** (el nombre sale de `SALUD_ADMIN_NOMBRE`, por ejemplo Diego Andrés Romano). Ve todo, hace el override del Médico Auditor con su propio hash, edita el catálogo de motivos y crea los grupos del chat. |

---

## 1. Esquema de la base de datos

Hoy el servidor guarda los datos en una base JSON (`SALUD_DATA_DIR/db.json`) y los archivos en `SALUD_DATA_DIR/fichas/archivos/`. Las colecciones comerciales son **solo del servidor**: el endpoint genérico de datos no las escribe, y solo cambian por las rutas de `server/fichas.js`.

Abajo está el esquema equivalente en **PostgreSQL 15+** (también en [`docs/sql/modulo-comercial.sql`](sql/modulo-comercial.sql), **probado en PostgreSQL 16**), listo para cuando la base pase a un motor relacional. Las restricciones, los triggers y las políticas de seguridad por fila repiten en la base las reglas del middleware. Así, aunque alguien entre directo a la base con un usuario de la aplicación, no puede saltearlas.

### 1.1 Diagrama

```
unidades_negocio 1─n planes_unidad 1─n plantillas_contrato (versionadas)
                        │
usuarios (broker) 1─n fichas n─1 planes_unidad
                        │1
   ┌──────────┬─────────┼──────────┬────────────┬─────────────┬──────────────┐
   n          n         n          n            n             n              1
integrantes documentos firmas_   transiciones lecturas_ia  envios       arca_claves
 │1 (titular  (legajo:   ficha    (audit log)  (Vision/OCR) (email/WA)   (AES-256,
 │  + flia.)   inmutable) (cadena                                         se destruye)
 n                        de hashes)
ddjj_respuestas

motivos 1─n fichas.observacion / fichas.rechazo      lista_negra (CUIT y DNIs, permanente)
salas_chat 1─n sala_miembros · salas_chat 1─n mensajes (tipo 'bot' con payload de Ficha)
eventos 1─n eventos_entregas  →  afiliados (padrón) · credenciales · comisiones
(las tablas del RAG normativo, con pgvector, están en ventas-fichas.md §1.2)
```

### 1.2 Tipos y usuarios

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid(), digest()
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE rol_usuario AS ENUM ('admin', 'comercial', 'auditor', 'medico', 'broker',
  'contable', 'rrhh', 'prestaciones', 'legales', 'telemedico');

CREATE TYPE estado_ficha AS ENUM (
  'borrador',                                        -- carga del broker
  'enviada', 'en_auditoria', 'auditoria_medica',     -- Estado 1: Ingresada / Administración de Auditoría
  'auditoria_telefonica', 'firma_afiliado',          -- Estado 2: enrutamiento según el plan
  'firma_auditora', 'firma_medico',                  -- Estado 3: Auditoría Médica (o override)
  'traspaso', 'por_aprobar', 'aprobada',             -- Estado 4: Administración, QR y cierre
  'observada', 'rechazada', 'desistida');            -- amarillo, rojo, cerrada

CREATE TYPE presencia AS ENUM ('activo', 'no_molestar', 'inactivo');   -- verde, amarillo, rojo

CREATE TABLE usuarios (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario        citext UNIQUE NOT NULL,
  nombre         text   NOT NULL,                 -- 'Diego Andrés Romano' (va en el hash del override)
  rol            rol_usuario NOT NULL,
  email          citext,
  celular        text,
  hash_password  text NOT NULL,                   -- scrypt; nunca la contraseña
  dos_pasos      boolean NOT NULL DEFAULT true,
  clave_firma    jsonb,                           -- Ed25519: pública + privada cifrada con el PIN
  activo         boolean NOT NULL DEFAULT true,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
-- Un solo Administrador Principal: el override tiene un único titular posible
CREATE UNIQUE INDEX un_admin_principal ON usuarios ((rol)) WHERE rol = 'admin' AND activo;
```

### 1.3 Unidades de negocio, planes y contratos

```sql
CREATE TABLE unidades_negocio (
  id      text PRIMARY KEY,                       -- 'care', 'celius', 'myc'
  nombre  text NOT NULL                           -- 'Care Salud', 'Celius', 'MyC'
);

-- Modalidad = el recorrido de la Ficha. Las banderas definen la máquina de estados.
CREATE TABLE planes_unidad (
  id         text PRIMARY KEY,                    -- 'care:unico', 'care:hibrido', 'care:directo', 'celius:pmo', 'myc:pmo'
  unidad_id  text NOT NULL REFERENCES unidades_negocio,
  modalidad  text NOT NULL CHECK (modalidad IN ('unico', 'hibrido', 'directo', 'pmo')),
  nombre     text NOT NULL,                       -- 'Plan Génesis Híbrido (RENAS + bolsillo)'
  registro   text NOT NULL CHECK (registro IN ('RENAS', 'RENEM')),
  aportes    boolean NOT NULL,                    -- deriva aportes de ley
  bolsillo   boolean NOT NULL,                    -- cuota de bolsillo
  llamada    boolean NOT NULL,                    -- lleva auditoría telefónica
  contrato   boolean NOT NULL,                    -- lleva contrato + DDJJ que firma el afiliado
  traspaso   boolean NOT NULL,                    -- lleva QR de ARCA en el Estado 4
  UNIQUE (unidad_id, modalidad),
  CHECK (registro = CASE WHEN aportes THEN 'RENAS' ELSE 'RENEM' END),
  CHECK (traspaso = aportes)                      -- sin aportes no hay traspaso: el Directo salta el QR
);

INSERT INTO unidades_negocio VALUES ('care', 'Care Salud'), ('celius', 'Celius'), ('myc', 'MyC');
INSERT INTO planes_unidad (id, unidad_id, modalidad, nombre, registro, aportes, bolsillo, llamada, contrato, traspaso) VALUES
  ('care:unico',   'care',    'unico',   'Plan Único (PMO · solo aportes)',            'RENAS', true,  false, true,  false, true),
  ('care:hibrido', 'care',    'hibrido', 'Plan Génesis Híbrido (RENAS + bolsillo)',    'RENAS', true,  true,  true,  true,  true),
  ('care:directo', 'care',    'directo', 'Plan Génesis Directo (prepago · RENEM)',     'RENEM', false, true,  false, true,  false),
  ('celius:pmo',   'celius',  'pmo',     'Contrato PMO (aportes · RENAS)',             'RENAS', true,  false, true,  true,  true),
  ('myc:pmo',      'myc',     'pmo',     'Contrato PMO (aportes · RENAS)',             'RENAS', true,  false, true,  true,  true);

-- Precio de bolsillo por categoría de edad (Génesis Híbrido y Directo)
CREATE TABLE planes_precios (
  plan_comercial_id text NOT NULL,                -- el plan de la cartilla (Génesis 200, 300…)
  plan_unidad_id    text NOT NULL REFERENCES planes_unidad,
  edad_desde        int  NOT NULL,
  edad_hasta        int  NOT NULL,
  precio            numeric(12,2) NOT NULL CHECK (precio >= 0),
  vigente_desde     date NOT NULL,
  PRIMARY KEY (plan_comercial_id, edad_desde, vigente_desde)
);

-- Plantillas de contrato independientes por unidad y plan. El Plan Único no tiene (no lleva contrato).
CREATE TABLE plantillas_contrato (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_unidad_id  text NOT NULL REFERENCES planes_unidad,
  version         int  NOT NULL,
  titulo          text NOT NULL,                  -- 'Contrato de adhesión · Plan Génesis Directo'
  clausulas       jsonb NOT NULL,                 -- array de textos
  sha256          text NOT NULL,                  -- huella del texto: entra al hash de la Ficha
  vigente_desde   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_unidad_id, version)
);
CREATE FUNCTION exige_plan_con_contrato() RETURNS trigger AS $$
BEGIN
  IF NOT (SELECT contrato FROM planes_unidad WHERE id = NEW.plan_unidad_id) THEN
    RAISE EXCEPTION 'El plan % no lleva contrato comercial', NEW.plan_unidad_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER plantilla_solo_con_contrato BEFORE INSERT OR UPDATE ON plantillas_contrato
  FOR EACH ROW EXECUTE FUNCTION exige_plan_con_contrato();
```

### 1.4 Fichas e integrantes

```sql
CREATE TABLE fichas (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero            text UNIQUE NOT NULL,           -- 'FI-000123'
  broker_id         uuid NOT NULL REFERENCES usuarios,
  plan_unidad_id    text NOT NULL REFERENCES planes_unidad,
  plan_comercial_id text,
  plantilla_id      uuid REFERENCES plantillas_contrato,   -- la versión que firmó el afiliado
  estado            estado_ficha NOT NULL DEFAULT 'borrador',
  estado_desde      timestamptz  NOT NULL DEFAULT now(),   -- reloj del SLA
  estado_antes_de_observar estado_ficha,                    -- a dónde vuelve cuando el broker reenvía

  -- Datos laborales (planes con aportes)
  cuit_empleador     char(11) CHECK (cuit_empleador ~ '^\d{11}$'),
  razon_social_empleador text,
  aporte_per_capita  numeric(12,2),
  obra_social_actual text,

  -- Clave Fiscal ARCA: el checkbox «Autogestión realizada por el afiliado»
  arca_autogestion    boolean NOT NULL DEFAULT false,
  avisar_cambio_clave boolean GENERATED ALWAYS AS (NOT arca_autogestion) STORED,

  -- Observada / Rechazada: motivo del catálogo (obligatorio) + comentario (opcional)
  observacion_motivo_id text,                       -- FK a motivos (1.8)
  observacion_comentario text,
  rechazo_motivo_id     text,                       -- FK a motivos (1.8)
  rechazo_comentario    text,

  -- Pre-dictamen de la IA: interno. La vista del broker (1.9) nunca lo expone.
  pre_dictamen      jsonb,
  ddjj_observaciones text,                           -- «Otras declaraciones / Observaciones»
  ddjj_aclaracion    text,                           -- aclaración de la firma del afiliado

  afiliado_id       uuid,                            -- alta en el padrón al aprobarse
  enviada_en        timestamptz,
  aprobada_en       timestamptz,
  creado_en         timestamptz NOT NULL DEFAULT now(),

  CHECK (estado <> 'observada' OR observacion_motivo_id IS NOT NULL),
  CHECK (estado <> 'rechazada' OR rechazo_motivo_id IS NOT NULL)
);
CREATE INDEX fichas_por_broker ON fichas (broker_id, estado);
CREATE INDEX fichas_sla    ON fichas (estado, estado_desde) WHERE estado NOT IN ('aprobada', 'rechazada', 'desistida');

-- Titular + familiares en una sola tabla. El titular siempre suma 1.
CREATE TABLE integrantes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id     uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  es_titular   boolean NOT NULL,
  orden        int NOT NULL,                          -- 0 = titular
  nombre       text NOT NULL,
  apellido     text NOT NULL,
  dni          varchar(9) NOT NULL CHECK (dni ~ '^\d{7,9}$'),
  edad         int CHECK (edad BETWEEN 0 AND 120),
  nacimiento   date,
  vinculo      text NOT NULL DEFAULT 'Titular',
  -- Solo del titular:
  cuit         char(11) CHECK (cuit ~ '^\d{11}$'),
  nacionalidad text,
  email        citext,
  celular      text,
  CHECK (NOT es_titular OR (cuit IS NOT NULL AND nacionalidad IS NOT NULL)),
  -- Edad y nacimiento validados entre sí (tolerancia: el cumpleaños de este año)
  CHECK (nacimiento IS NULL OR edad IS NULL
         OR edad = date_part('year', age(nacimiento))::int
         OR edad = date_part('year', age(nacimiento))::int + 1),
  UNIQUE (ficha_id, dni)
);
CREATE UNIQUE INDEX un_titular ON integrantes (ficha_id) WHERE es_titular;
-- CUIL coherente con el DNI del titular (los 8 dígitos del medio)
CREATE FUNCTION cuit_coincide_dni() RETURNS trigger AS $$
BEGIN
  IF NEW.es_titular AND substring(NEW.cuit, 3, 8)::bigint <> NEW.dni::bigint THEN
    RAISE EXCEPTION 'El CUIL % no corresponde al DNI %', NEW.cuit, NEW.dni;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER titular_cuit_dni BEFORE INSERT OR UPDATE ON integrantes
  FOR EACH ROW EXECUTE FUNCTION cuit_coincide_dni();

-- DDJJ de salud: una fila por integrante y pregunta (formulario dinámico).
-- Las respuestas del broker (pre-auditoría) y las del afiliado al firmar se guardan por separado.
CREATE TABLE ddjj_respuestas (
  integrante_id uuid NOT NULL REFERENCES integrantes ON DELETE RESTRICT,
  pregunta_id   text NOT NULL CHECK (pregunta_id IN ('cardio', 'metabolica', 'oncologica', 'respiratoria', 'renal',
                  'neuro', 'discapacidad', 'embarazo', 'internaciones', 'medicacion', 'pendientes')),
  origen        text NOT NULL CHECK (origen IN ('broker', 'afiliado')),
  respuesta     boolean NOT NULL,                     -- Sí / No
  detalle       text,                                 -- obligatorio si respondió Sí
  CHECK (NOT respuesta OR length(trim(detalle)) > 0),
  PRIMARY KEY (integrante_id, pregunta_id, origen)
);
```

### 1.5 Clave Fiscal ARCA (AES-256)

La clave va en una tabla aparte, para revocarle la lectura a todos los roles menos al servicio:

```sql
CREATE TABLE arca_claves (
  ficha_id     uuid PRIMARY KEY REFERENCES fichas ON DELETE RESTRICT,
  alg          text NOT NULL DEFAULT 'AES-256-GCM',
  kid          text NOT NULL,              -- huella de la clave maestra (rotación)
  iv           bytea NOT NULL,             -- 12 bytes aleatorios por cifrado
  tag          bytea NOT NULL,             -- etiqueta de autenticación GCM
  datos        bytea NOT NULL,             -- la clave cifrada; AAD = 'arca:<ficha_id>'
  guardada_por uuid NOT NULL REFERENCES usuarios,
  guardada_en  timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON arca_claves FROM PUBLIC;
-- Autogestión ⇒ no puede haber clave guardada
CREATE FUNCTION clave_sin_autogestion() RETURNS trigger AS $$
BEGIN
  IF (SELECT arca_autogestion FROM fichas WHERE id = NEW.ficha_id) THEN
    RAISE EXCEPTION 'Con autogestión del afiliado no se guarda Clave Fiscal';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER arca_sin_autogestion BEFORE INSERT OR UPDATE ON arca_claves
  FOR EACH ROW EXECUTE FUNCTION clave_sin_autogestion();
-- Cada consulta queda registrada (quién, cuándo y para qué)
CREATE TABLE arca_consultas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id uuid NOT NULL, usuario_id uuid NOT NULL, motivo text NOT NULL CHECK (length(motivo) >= 5),
  en timestamptz NOT NULL DEFAULT now()
);
```

La fila se **borra** al enviar el QR de ARCA: la gestión terminó y la clave ya no hace falta. Ese borrado lo hace solo el servicio y queda en el registro de auditoría.

### 1.6 Documentos: legajo inmutable

```sql
CREATE TABLE documentos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id    uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  integrante_id uuid REFERENCES integrantes,
  tipo        text NOT NULL,      -- dni_frente, dni_dorso, codem, sabana, partida, cdil, cert_negativa,
                                  -- multimedia, grabacion_auditoria, contrato, ddjj_firmada, qr_arca, evidencia_*
  nombre      text NOT NULL,
  mime        text NOT NULL,
  tamano      bigint NOT NULL,
  sha256      char(64) NOT NULL,  -- huella del archivo; entra al hash de la Ficha
  interno     boolean NOT NULL DEFAULT false,   -- el broker no lo ve (grabación, QR, evidencia)
  permanente  boolean NOT NULL DEFAULT false,   -- legajo: no se borra ni se sobrescribe
  reemplaza_a uuid REFERENCES documentos,       -- versión nueva: se suma, la anterior queda
  subido_por  uuid REFERENCES usuarios,
  subido_en   timestamptz NOT NULL DEFAULT now(),
  storage_key text NOT NULL       -- objeto en S3 con Object Lock (modo compliance) o archivo 0400
);

-- Por tipo: audios de la telefónica, contratos, DDJJ, QR y evidencia de firmas son permanentes;
-- la grabación, el QR y la evidencia son internos (el broker no los ve)
CREATE FUNCTION clasificar_documento() RETURNS trigger AS $$
BEGIN
  IF NEW.tipo IN ('grabacion_auditoria', 'contrato', 'ddjj_firmada', 'formulario_traspaso', 'qr_arca')
     OR NEW.tipo LIKE 'evidencia%' THEN NEW.permanente := true; END IF;
  IF NEW.tipo IN ('grabacion_auditoria', 'qr_arca') OR NEW.tipo LIKE 'evidencia%' THEN NEW.interno := true; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER doc_clasificado BEFORE INSERT ON documentos FOR EACH ROW EXECUTE FUNCTION clasificar_documento();

-- Nadie, ni el Administrador Principal, borra ni modifica un documento permanente
CREATE FUNCTION legajo_inmutable() RETURNS trigger AS $$
BEGIN
  IF OLD.permanente THEN
    RAISE EXCEPTION 'El documento % forma parte del legajo de la Ficha: no se puede borrar ni reemplazar', OLD.id;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER doc_inmutable BEFORE UPDATE OR DELETE ON documentos FOR EACH ROW EXECUTE FUNCTION legajo_inmutable();

-- Lectura de la IA (Vision/OCR) por documento: interna
CREATE TABLE lecturas_ia (
  documento_id uuid PRIMARY KEY REFERENCES documentos,
  estado       text NOT NULL CHECK (estado IN ('pendiente', 'lista', 'error')),
  datos        jsonb,              -- según el esquema del tipo (DNI: dni, apellido, nombre, nacimiento…)
  leido_en     timestamptz
);
```

### 1.7 Hashes: afiliado, auditora, Médico Auditor y override

Las firmas forman una **cadena**. Cada eslabón firma:
- el hash del documento canónico de la Ficha (datos, integrantes, DDJJ y huellas de los documentos);
- el hash de su evidencia;
- el hash del eslabón anterior.

Si alguien cambia un dato después, o saca o reordena una firma, la cadena deja de verificar.

```sql
CREATE TYPE tipo_firma AS ENUM ('afiliado', 'auditora', 'medico', 'override');

CREATE TABLE firmas_ficha (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id        uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  orden           int  NOT NULL,                     -- 1, 2, 3 (el Plan Único no tiene firma del afiliado)
  tipo            tipo_firma NOT NULL,
  hash_documento  char(64) NOT NULL,                 -- SHA-256 del documento canónico de la Ficha
  hash_evidencia  char(64) NOT NULL,                 -- SHA-256 de la evidencia canonizada (abajo)
  hash_anterior   char(64) NOT NULL,                 -- hash_eslabon del anterior; '000…0' en el primero
  firmado_en      timestamptz NOT NULL,
  texto_firmado   text NOT NULL,                     -- 'SGS-FICHA-1|<ficha>|<tipo>|<doc>|<evid>|<ant>|<fecha>'
  algoritmo       text NOT NULL DEFAULT 'Ed25519',
  firma           text NOT NULL,                     -- base64
  clave_publica   text NOT NULL,                     -- PEM
  hash_eslabon    char(64) UNIQUE NOT NULL,          -- SHA-256(texto_firmado | firma)
  firmante_id     uuid REFERENCES usuarios,          -- NULL solo para el afiliado
  firmante_nombre text NOT NULL,                     -- override: 'Diego Andrés Romano'
  evidencia       jsonb NOT NULL,
  UNIQUE (ficha_id, orden)
);
```

Qué guarda cada tipo en `evidencia`:

| Tipo | Evidencia |
|---|---|
| `afiliado` | IP, user agent, dispositivo (plataforma, pantalla, idioma, zona, táctil), geolocalización si la dio, canal y destino del código, hora del servidor, SHA-256 del trazo y de la selfie, aclaración, SHA-256 de su DDJJ y de los documentos que abrió |
| `auditora` | revisión de papeles y resultado de la llamada |
| `medico` | dictamen (`apto` o `apto_preexistencias`) y notas |
| `override` | motivo de la lista cerrada, comentario, `reemplaza: 'medico'`, cargo «Administrador Principal» |

Triggers que repiten las reglas del middleware:

```sql
-- Append-only: una firma no se edita ni se borra (la misma función protege la lista negra y el audit log)
CREATE FUNCTION solo_agregar() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Los registros de % no se modifican ni se borran', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;
CREATE TRIGGER firmas_inmutables BEFORE UPDATE OR DELETE ON firmas_ficha
  FOR EACH ROW EXECUTE FUNCTION solo_agregar();

-- Encadenado, orden por plan, auditora y médico con su rol, override solo del Administrador Principal
CREATE FUNCTION validar_firma() RETURNS trigger AS $$
DECLARE
  p planes_unidad; e estado_ficha; ant char(64); n int; esperado tipo_firma; r rol_usuario;
BEGIN
  SELECT pu.* INTO p FROM fichas f JOIN planes_unidad pu ON pu.id = f.plan_unidad_id WHERE f.id = NEW.ficha_id;
  SELECT estado INTO e FROM fichas WHERE id = NEW.ficha_id;
  SELECT hash_eslabon INTO ant FROM firmas_ficha WHERE ficha_id = NEW.ficha_id ORDER BY orden DESC LIMIT 1;
  SELECT count(*) INTO n FROM firmas_ficha WHERE ficha_id = NEW.ficha_id;
  IF NEW.orden <> n + 1 THEN RAISE EXCEPTION 'La firma % va en el lugar %', NEW.tipo, n + 1; END IF;
  IF NEW.hash_anterior <> coalesce(ant, repeat('0', 64)) THEN RAISE EXCEPTION 'La firma no encadena con la anterior'; END IF;

  esperado := (CASE WHEN p.contrato THEN ARRAY['afiliado','auditora','medico'] ELSE ARRAY['auditora','medico'] END)[NEW.orden]::tipo_firma;
  IF esperado IS NULL THEN RAISE EXCEPTION 'La cadena de esta Ficha ya está completa'; END IF;
  IF NOT (NEW.tipo = esperado OR (NEW.tipo = 'override' AND esperado = 'medico')) THEN
    RAISE EXCEPTION 'Ahora corresponde la firma de: %', esperado;
  END IF;

  SELECT rol INTO r FROM usuarios WHERE id = NEW.firmante_id;
  IF NEW.tipo = 'auditora' AND r IS DISTINCT FROM 'auditor' THEN RAISE EXCEPTION 'El sello es de una auditora'; END IF;
  IF NEW.tipo = 'medico'   AND r IS DISTINCT FROM 'medico'  THEN RAISE EXCEPTION 'La aprobación es del Médico Auditor'; END IF;
  IF NEW.tipo = 'override' THEN
    IF r IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'El override lo hace solo el Administrador Principal'; END IF;
    IF e <> 'firma_medico' THEN RAISE EXCEPTION 'El override reemplaza la aprobación del Médico Auditor'; END IF;
    IF NEW.firmante_nombre <> (SELECT nombre FROM usuarios WHERE id = NEW.firmante_id) THEN
      RAISE EXCEPTION 'El hash del override va a nombre del Administrador Principal';
    END IF;
  END IF;
  IF NEW.tipo = 'medico' AND NOT (NEW.evidencia->>'dictamen' IN ('apto', 'apto_preexistencias')) THEN
    RAISE EXCEPTION 'Falta el dictamen (las preexistencias no son motivo de rechazo, Ley 26.682 art. 10)';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER firmas_validas BEFORE INSERT ON firmas_ficha FOR EACH ROW EXECUTE FUNCTION validar_firma();
```

### 1.8 Catálogo de motivos, lista negra y audit log

```sql
-- Desplegable obligatorio de Observada y Rechazada. Lo edita solo el Administrador Principal.
-- No se borran: se desactivan (las Fichas viejas siguen mostrando su motivo).
CREATE TABLE motivos (
  id      text PRIMARY KEY,                         -- 'obs-codem', 'rec-ddjj'
  tipo    text NOT NULL CHECK (tipo IN ('observada', 'rechazada')),
  texto   text NOT NULL CHECK (length(texto) BETWEEN 5 AND 160),
  codigo  text UNIQUE,                              -- los usa el sistema: 'telefonica_no_conforme', 'traspaso_rechazado'
  orden   int  NOT NULL,
  activo  boolean NOT NULL DEFAULT true,
  editado_por uuid REFERENCES usuarios,
  editado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION motivos_sin_borrar() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Los motivos no se borran: se desactivan'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER motivos_no_delete BEFORE DELETE ON motivos FOR EACH ROW EXECUTE FUNCTION motivos_sin_borrar();
ALTER TABLE fichas
  ADD FOREIGN KEY (observacion_motivo_id) REFERENCES motivos,
  ADD FOREIGN KEY (rechazo_motivo_id)     REFERENCES motivos;
-- Cada motivo, de su tipo y activo: no se puede observar con un motivo de rechazo ni usar uno desactivado
CREATE FUNCTION motivo_del_tipo() RETURNS trigger AS $$
BEGIN
  IF NEW.observacion_motivo_id IS DISTINCT FROM OLD.observacion_motivo_id AND NEW.observacion_motivo_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM motivos WHERE id = NEW.observacion_motivo_id AND tipo = 'observada' AND activo) THEN
    RAISE EXCEPTION 'Elegí un motivo de Observada del catálogo';
  END IF;
  IF NEW.rechazo_motivo_id IS DISTINCT FROM OLD.rechazo_motivo_id AND NEW.rechazo_motivo_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM motivos WHERE id = NEW.rechazo_motivo_id AND tipo = 'rechazada' AND activo) THEN
    RAISE EXCEPTION 'Elegí un motivo de Rechazada del catálogo';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_motivo_valido BEFORE UPDATE ON fichas FOR EACH ROW EXECUTE FUNCTION motivo_del_tipo();

-- Lista negra global: el CUIT del titular y los DNIs de todo el grupo de una Ficha Rechazada
CREATE TABLE lista_negra (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo       text NOT NULL CHECK (tipo IN ('cuit', 'dni')),
  valor      text NOT NULL,
  de         text NOT NULL,                         -- 'Titular', 'Cónyuge', 'Hijo/a'…
  ficha_id   uuid NOT NULL REFERENCES fichas,
  motivo_id  text NOT NULL REFERENCES motivos,
  motivo     text NOT NULL,
  por        uuid NOT NULL REFERENCES usuarios,
  en         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tipo, valor)
);
CREATE TRIGGER lista_negra_permanente BEFORE UPDATE OR DELETE ON lista_negra
  FOR EACH ROW EXECUTE FUNCTION solo_agregar();

-- Al pasar a Rechazada, el CUIT y todos los DNIs entran solos a la lista negra
CREATE FUNCTION rechazo_a_lista_negra() RETURNS trigger AS $$
BEGIN
  INSERT INTO lista_negra (tipo, valor, de, ficha_id, motivo_id, motivo, por)
  SELECT 'cuit', i.cuit, 'Titular', NEW.id, NEW.rechazo_motivo_id, m.texto, current_setting('app.usuario_id')::uuid
    FROM integrantes i JOIN motivos m ON m.id = NEW.rechazo_motivo_id WHERE i.ficha_id = NEW.id AND i.es_titular
  UNION ALL
  SELECT 'dni', i.dni, i.vinculo, NEW.id, NEW.rechazo_motivo_id, m.texto, current_setting('app.usuario_id')::uuid
    FROM integrantes i JOIN motivos m ON m.id = NEW.rechazo_motivo_id WHERE i.ficha_id = NEW.id
  ON CONFLICT (tipo, valor) DO NOTHING;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_rechazada AFTER UPDATE OF estado ON fichas
  FOR EACH ROW WHEN (NEW.estado = 'rechazada' AND OLD.estado <> 'rechazada') EXECUTE FUNCTION rechazo_a_lista_negra();

-- Bloqueo de nuevas cargas: ningún integrante puede estar en la lista negra
CREATE FUNCTION bloquear_lista_negra() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lista_negra WHERE (tipo = 'dni' AND valor = NEW.dni) OR (tipo = 'cuit' AND valor = NEW.cuit)) THEN
    RAISE EXCEPTION 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.';  -- mensaje genérico a propósito
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER integrante_no_bloqueado BEFORE INSERT OR UPDATE ON integrantes
  FOR EACH ROW EXECUTE FUNCTION bloquear_lista_negra();

-- Audit log: fecha, hora y usuario de cada cambio de estado (append-only)
CREATE TABLE transiciones (
  id       bigserial PRIMARY KEY,
  ficha_id uuid NOT NULL REFERENCES fichas,
  de       estado_ficha,
  a        estado_ficha NOT NULL,
  por_id   uuid REFERENCES usuarios,                -- NULL: el afiliado (firma pública) o el sistema
  por_nombre text NOT NULL,
  por_rol  text NOT NULL,
  en       timestamptz NOT NULL DEFAULT now(),
  detalle  text
);
CREATE TRIGGER transiciones_inmutables BEFORE UPDATE OR DELETE ON transiciones
  FOR EACH ROW EXECUTE FUNCTION solo_agregar();
CREATE FUNCTION registrar_transicion() RETURNS trigger AS $$
BEGIN
  NEW.estado_desde := now();
  INSERT INTO transiciones (ficha_id, de, a, por_id, por_nombre, por_rol, detalle)
  VALUES (NEW.id, OLD.estado, NEW.estado, nullif(current_setting('app.usuario_id', true), '')::uuid,
          current_setting('app.usuario_nombre', true), current_setting('app.usuario_rol', true),
          current_setting('app.detalle', true));
  PERFORM pg_notify('ficha_estado', json_build_object('ficha', NEW.id, 'broker', NEW.broker_id, 'estado', NEW.estado)::text);
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_transicion BEFORE UPDATE OF estado ON fichas
  FOR EACH ROW WHEN (OLD.estado IS DISTINCT FROM NEW.estado) EXECUTE FUNCTION registrar_transicion();

-- SLA: horas máximas por estado (las edita Dirección)
CREATE TABLE sla_estados (
  estado estado_ficha PRIMARY KEY,
  horas  int NOT NULL CHECK (horas > 0),
  responsable text NOT NULL
);
INSERT INTO sla_estados VALUES ('enviada', 4, 'Auditoría'), ('en_auditoria', 24, 'Auditoría'), ('auditoria_medica', 24, 'Médico Auditor'),
  ('auditoria_telefonica', 48, 'Auditoría'), ('firma_afiliado', 72, 'Afiliado'), ('firma_auditora', 24, 'Auditoría'),
  ('firma_medico', 24, 'Médico Auditor'), ('traspaso', 240, 'Administración'), ('por_aprobar', 24, 'Administración'), ('observada', 72, 'Broker');
CREATE VIEW fichas_demoradas AS
  SELECT f.id, f.numero, f.estado, s.responsable, f.estado_desde + make_interval(hours => s.horas) AS vence
  FROM fichas f JOIN sla_estados s ON s.estado = f.estado
  WHERE now() > f.estado_desde + make_interval(hours => s.horas);
```

`pg_notify('ficha_estado', …)` es el gancho del bot: el proceso de Node escucha con `LISTEN ficha_estado` y publica el aviso en el WebSocket (sección 2.5).

### 1.9 Aislamiento en la base (Row Level Security)

El servidor se conecta con un usuario de base que **no es dueño** de las tablas (`app_salud`), así que las políticas se aplican siempre. Cada transacción empieza con `SET LOCAL app.usuario_id = '<uuid>'` y `SET LOCAL app.usuario_rol = '<rol>'`. Si quien opera es un broker, también hace `SET LOCAL ROLE rol_broker`.

```sql
CREATE FUNCTION es_broker() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('app.usuario_rol') = 'broker' $$;
CREATE FUNCTION yo() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT current_setting('app.usuario_id')::uuid $$;

-- 1) Políticas: aunque el código se equivoque, un broker no lee ni edita Fichas ajenas
ALTER TABLE fichas      ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos  ENABLE ROW LEVEL SECURITY;
CREATE POLICY fichas_ver ON fichas FOR SELECT
  USING (NOT es_broker() OR broker_id = yo());
CREATE POLICY fichas_crear ON fichas FOR INSERT
  WITH CHECK (NOT es_broker() OR (broker_id = yo() AND estado = 'borrador'));
CREATE POLICY fichas_editar ON fichas FOR UPDATE
  USING (NOT es_broker() OR (broker_id = yo() AND estado IN ('borrador', 'observada')));
CREATE POLICY integrantes_ver ON integrantes FOR ALL
  USING (NOT es_broker() OR EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo()));
CREATE POLICY documentos_ver ON documentos FOR ALL
  USING (NOT es_broker() OR (NOT interno AND EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo())));

-- 2) El rol del broker no toca las tablas internas: lee solo vistas recortadas.
--    Las vistas corren con los permisos de su dueño, por eso el filtro por broker va adentro.
CREATE ROLE rol_broker NOLOGIN;
REVOKE ALL ON fichas, integrantes, documentos, lecturas_ia, firmas_ficha, lista_negra, arca_claves FROM rol_broker;

CREATE VIEW fichas_broker WITH (security_barrier) AS          -- sin pre-dictamen, override ni dictamen médico
  SELECT id, numero, plan_unidad_id, estado, estado_desde, arca_autogestion,
         observacion_motivo_id, observacion_comentario, rechazo_motivo_id, rechazo_comentario, creado_en
  FROM fichas WHERE broker_id = yo();
CREATE VIEW documentos_broker WITH (security_barrier) AS      -- sin grabación, QR ni evidencia de firmas
  SELECT d.id, d.ficha_id, d.tipo, d.nombre, d.mime, d.tamano, d.subido_en
  FROM documentos d JOIN fichas f ON f.id = d.ficha_id
  WHERE f.broker_id = yo() AND NOT d.interno;
GRANT SELECT ON fichas_broker, documentos_broker TO rol_broker;
```

### 1.10 Salas de chat

```sql
CREATE TYPE tipo_sala AS ENUM ('directo', 'grupo', 'broker');

CREATE TABLE salas_chat (
  id         text PRIMARY KEY,                       -- 'brk_<brokerId>' para el canal del broker
  tipo       tipo_sala NOT NULL,
  nombre     text,                                   -- grupos de trabajo
  broker_id  uuid UNIQUE REFERENCES usuarios,        -- un único canal por broker
  creado_por uuid REFERENCES usuarios,
  seq        bigint NOT NULL DEFAULT 0,
  creado_en  timestamptz NOT NULL DEFAULT now(),
  CHECK ((tipo = 'broker') = (broker_id IS NOT NULL))
);
CREATE TABLE sala_miembros (
  sala_id  text NOT NULL REFERENCES salas_chat ON DELETE CASCADE,
  usuario_id uuid NOT NULL REFERENCES usuarios,
  rol      text NOT NULL DEFAULT 'miembro',          -- 'broker', 'equipo', 'admin'
  leido_seq bigint NOT NULL DEFAULT 0,               -- badge de no leídos = seq - leido_seq
  PRIMARY KEY (sala_id, usuario_id)
);
-- Aislamiento: un broker solo integra SU canal; nunca grupos ni chats directos
CREATE FUNCTION broker_aislado() RETURNS trigger AS $$
DECLARE s salas_chat; r rol_usuario;
BEGIN
  SELECT * INTO s FROM salas_chat WHERE id = NEW.sala_id;
  SELECT rol INTO r FROM usuarios WHERE id = NEW.usuario_id;
  IF r = 'broker' AND (s.tipo <> 'broker' OR s.broker_id <> NEW.usuario_id) THEN
    RAISE EXCEPTION 'Un broker solo participa de su canal privado con Comercial';
  END IF;
  IF s.tipo = 'broker' AND r <> 'broker' AND r NOT IN ('comercial', 'admin') THEN
    RAISE EXCEPTION 'Del canal de un broker participa solo el equipo Comercial';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER miembro_valido BEFORE INSERT OR UPDATE ON sala_miembros FOR EACH ROW EXECUTE FUNCTION broker_aislado();
-- Los grupos los crea y edita solo el Administrador Principal (se controla en la API y con una policy de INSERT/UPDATE)

CREATE TABLE mensajes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sala_id   text NOT NULL REFERENCES salas_chat,
  seq       bigint NOT NULL,
  autor_id  uuid REFERENCES usuarios,                -- NULL: el bot de Fichas
  tipo      text NOT NULL CHECK (tipo IN ('texto', 'archivo', 'imagen', 'voz', 'sistema', 'bot')),
  texto     text,
  adjunto   jsonb,                                   -- {id, nombre, mime, tamano, sha256, duracion}
  ficha     jsonb,                                   -- solo 'bot': {fichaId, numero, afiliado, cuit, estado:{id,etiqueta,color}, motivo, comentario}
  borrado   boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sala_id, seq),
  CHECK ((tipo = 'bot') = (autor_id IS NULL)),
  CHECK (tipo <> 'bot' OR (ficha ? 'afiliado' AND ficha ? 'cuit' AND ficha ? 'estado'))
);
CREATE TABLE presencia_usuarios (
  usuario_id uuid PRIMARY KEY REFERENCES usuarios,
  estado     presencia NOT NULL DEFAULT 'inactivo',
  manual     boolean NOT NULL DEFAULT false,         -- «No molestar» elegido a mano
  visto_en   timestamptz
);
```

### 1.11 Envíos, eventos y destinos de la aprobación

```sql
-- Email y WhatsApp al afiliado: contrato + DDJJ, código de firma, QR de ARCA
CREATE TABLE envios (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id   uuid NOT NULL REFERENCES fichas,
  canal      text NOT NULL CHECK (canal IN ('email', 'whatsapp')),
  plantilla  text NOT NULL,           -- 'contrato_ddjj', 'codigo_firma', 'qr_arca', 'qr_arca_clave'
  destino    text NOT NULL,
  estado     text NOT NULL,           -- 'enviado', 'error'
  en         timestamptz NOT NULL DEFAULT now()
);

-- Patrón outbox: el evento 'ficha.aprobada' se entrega a padrón, credenciales y comisiones (y webhooks externos)
CREATE TABLE eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tipo text NOT NULL, payload jsonb NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE eventos_entregas (
  evento_id uuid REFERENCES eventos, destino text NOT NULL,     -- 'padron', 'credenciales', 'comisiones', URL externa
  estado text NOT NULL, intentos int NOT NULL DEFAULT 0, resultado jsonb, proximo_intento timestamptz,
  PRIMARY KEY (evento_id, destino)
);
CREATE TABLE comisiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id uuid UNIQUE NOT NULL REFERENCES fichas,              -- idempotente: una por Ficha
  broker_id uuid NOT NULL REFERENCES usuarios,
  capitas int NOT NULL, base numeric(12,2) NOT NULL, monto numeric(12,2) NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente'                     -- cola de liquidación
);
```

La tabla `afiliados` (padrón de activos) y la de credenciales ya existen en el sistema. La Ficha aprobada las alimenta por el evento: `afiliados.ficha_id` es UNIQUE, así un reintento no duplica el alta.

---

## 2. Lógica del backend

### 2.1 Middleware de aislamiento entre brokers

Hay tres capas:

1. **Rutas** (`server/fichas.js`). Cada pedido pasa por `verFicha`. Una Ficha ajena responde **404**, no 403, para no confirmar que existe:

   ```js
   const propia = (u, f) => !!(f.broker && f.broker.id === u.id);
   /** Aislamiento: el broker solo ve sus Fichas; el resto del equipo comercial e interno, todas. */
   const verFicha = (u, f) => f && (esBroker(u) ? propia(u, f) : veVentas(u));

   const f = ficha(m[1]);
   if (!verFicha(user, f)) throw err(404, 'No existe esa Ficha.');
   const vista = () => (esBroker(user) ? modelo.fichaParaBroker(f) : interna(f));
   // …
   if (esBroker(user)) throw err(403, 'Esta acción es interna.');   // todo lo que sigue es de Auditoría
   ```

2. **Datos** (`js/core/modelo.js`). `filtrar(db, rol, usuario)` arma la copia de la base que recibe cada sesión: el broker recibe solo sus Fichas. `fichaParaBroker` además saca lo interno:

   ```js
   function fichaParaBroker(f) {
     const x = Object.assign({}, sinClaveArca(f));
     delete x.preDictamen; delete x.lecturas; delete x.historialInterno; delete x.asignadaA;
     delete x.slaAlertadaEn; delete x.override; delete x.medico;
     // motivo y comentario sí; quién de Auditoría lo hizo, no
     x.documentos = (x.documentos || []).filter((d) => !DOC_INTERNO_FICHA(d)) /* sin grabación, QR ni evidencia */;
     return x;
   }
   ```

3. **Chat** (`server/chat.js`). Un broker solo accede a su canal, aunque figure por error en un grupo o en un chat viejo:

   ```js
   function accesible(conv, userId) {
     if (esBrokerId(userId)) return conv.tipo === 'broker' && conv.id === nucleo.idCanalBroker(userId);
     // …
   }
   ```

   La lista de usuarios que recibe un broker tiene solo tres entradas: él, «Equipo Comercial» con la presencia agregada, y el bot. Los mensajes del equipo le llegan firmados como «Equipo Comercial», nunca con el nombre del empleado (`autorParaBroker`).

La lista negra también respeta el aislamiento. `POST /api/fichas/verificar` le dice al broker solo **si** puede cargar los datos, con un mensaje genérico. Nunca le dice por qué ni quién los bloqueó.

Los **archivos en espera** (lo que se sube desde la Ficha nueva antes de guardarla, [§2.8](#28-archivos-en-espera-videollamada-solo-video-y-documentación)) quedan a nombre de quien los subió. `GET` y `DELETE /api/fichas/previos/<id>` los buscan con `usuarioId === user.id`, así que el de otro responde 404. Al guardar, solo se adjuntan los propios.

### 2.2 Máquina de estados condicional

Los estados y su semáforo están en `ESTADOS` (`js/core/ventas.js`):

| Estado | Paso | Color | Lo que ve el broker |
|---|---|---|---|
| `borrador` | Carga | gris | En carga (editable) |
| `enviada`, `en_auditoria` | **1** · Ingresada / Administración de Auditoría | azul | Ingresada · En Administración de Auditoría |
| `auditoria_telefonica`, `firma_afiliado` | **2** · Enrutamiento según el plan | azul | Auditoría telefónica · Esperando la firma del afiliado |
| `firma_auditora`, `firma_medico` | **3** · Auditoría Médica (u override) | azul | En Auditoría Médica |
| `traspaso`, `clave_fiscal`, `por_aprobar` | **4** · Administración: Clave Fiscal, QR y cierre | azul | En Administración: QR de ARCA · **Clave Fiscal solicitada: completala** · En Administración: cierre |
| `aprobada` | cierre | **verde** | Aprobada |
| `observada` | vuelve al paso en que estaba | **amarillo** | Observada + motivo |
| `rechazada` | cerrada + lista negra | **rojo** | Rechazada + motivo |
| `desistida` | cerrada | gris | Desistida |

`clave_fiscal` es el único estado abierto que espera al broker (`accionBroker: true`): su tablero lo destaca. `auditoria_medica` es un estado heredado de datos viejos: nada lleva a él y, si una Ficha lo tiene, sigue como el Estado 1.

El próximo estado lo decide siempre `siguiente(f)`, a partir de las banderas del plan. No existe una ruta «cambiar estado»: cada acción (tomar, aprobar el Estado 1, telefónica, firmar, override, pedir y cargar la Clave Fiscal, QR, aprobar) pasa por `siguiente()` o por la regla de su paso, y el servidor rechaza cualquier otro salto.

```js
// js/core/ventas.js
const etapasFirma = (f) => (modalidadDe(f).contrato ? ['afiliado', 'auditora', 'medico'] : ['auditora', 'medico']);

function siguiente(f) {
  const m = modalidadDe(f);                         // { llamada, contrato, traspaso }
  const e = f.estado;
  const primeraFirma = () => ESTADO_FIRMA[etapasFirma(f)[0]];
  if (['enviada', 'en_auditoria', 'auditoria_medica'].includes(e)) return m.llamada ? 'auditoria_telefonica' : primeraFirma();
  if (e === 'auditoria_telefonica') return primeraFirma();
  if (e.startsWith('firma_')) {
    const etapas = etapasFirma(f);
    const i = etapas.indexOf(e.slice(6));
    if (i >= 0 && i < etapas.length - 1) return ESTADO_FIRMA[etapas[i + 1]];
    return m.traspaso ? 'traspaso' : 'por_aprobar';  // el Directo salta la Clave Fiscal y el QR
  }
  if (e === 'clave_fiscal') return 'traspaso';     // el broker cargó la clave o la autogestión
  if (e === 'traspaso') return 'por_aprobar';       // se envió el QR
  if (e === 'por_aprobar') return 'aprobada';
  return null;
}
```

Así queda el recorrido de cada plan:

```
                 Estado 1                Estado 2                         Estado 3                         Estado 4
Plan Único    enviada→en_auditoria ─▶ auditoria_telefonica ──────────▶ firma_auditora ─▶ firma_medico ─▶ traspaso ⇄ clave_fiscal ─(QR)▶ por_aprobar ─▶ aprobada
Gén. Híbrido  enviada→en_auditoria ─▶ auditoria_telefonica ─▶ firma_afiliado ─▶ firma_auditora ─▶ firma_medico ─▶ traspaso ⇄ clave_fiscal ─(QR)▶ por_aprobar ─▶ aprobada
Gén. Directo  enviada→en_auditoria ──────────────────────────▶ firma_afiliado ─▶ firma_auditora ─▶ firma_medico ───────────────────────────────▶ por_aprobar ─▶ aprobada
PMO Celius/MyC: igual que el Híbrido, con el Contrato PMO de la unidad.
                                                                                     └─ firma_medico: Médico Auditor u override del Administrador Principal

Estado 4 con traspaso de aportes:
  traspaso ─(Administración: «Solicitar Clave Fiscal»)▶ clave_fiscal ─(el broker: clave o autogestión)▶ traspaso ─(Administración sube el QR)▶ por_aprobar

Desde cualquier estado abierto: observar ─▶ observada ─(el broker reenvía)─▶ vuelve al estado anterior
                                rechazar ─▶ rechazada (+ lista negra) · desistir ─▶ desistida
```

**Un solo camino para cambiar el estado.** `mover()` llama a `transicion()`, que hace tres cosas:
- registra en el audit log quién, cuándo y de qué estado a cuál;
- reinicia el reloj del SLA;
- devuelve el aviso del bot, que `mover()` despacha.

```js
// js/core/ventas.js
function transicion(f, nuevo, quien, { ahora = new Date().toISOString(), detalle = '' } = {}) {
  if (!ESTADOS[nuevo]) throw falla(400, `Estado desconocido: ${nuevo}.`);
  const de = f.estado;
  f.estado = nuevo;
  f.estadoDesde = ahora;
  delete f.slaAlertadaEn;
  (f.transiciones = f.transiciones || []).push({ de, a: nuevo, en: ahora, por: quienDe(quien), detalle });
  return avisoBroker(f, { ahora });
}

// server/fichas.js
/** Único camino para cambiar el estado: registro de auditoría + reloj del SLA + aviso del bot. */
function mover(f, nuevo, u, detalle = '') {
  const a = V.transicion(f, nuevo, u && u.rol === 'afiliado' ? u : quien(u), { detalle });
  avisar(a);
  return a;
}
```

**Observada y Rechazada.** El motivo sale siempre del catálogo (`resolverMotivo` rechaza un id inexistente o inactivo) y no hay texto libre en el motivo principal. El comentario es opcional:

```js
function observar(db, f, quien, { motivoId, comentario = '' }) {
  const m = resolverMotivo(db, 'observada', motivoId);          // solo del desplegable
  f.observacion = { motivoId: m.id, motivo: m.texto, comentario: comentario.trim(), por: quienDe(quien), en: ahora };
  f.estadoAntesDeObservar = f.estado === 'enviada' ? 'en_auditoria' : f.estado;
  return transicion(f, 'observada', quien, { detalle: m.texto });
}
function rechazar(db, f, quien, { motivoId, comentario = '' }) {
  const m = resolverMotivo(db, 'rechazada', motivoId);
  const entradas = entradasListaNegra(db, f, { motivo: m.texto, motivoId: m.id, por: quienDe(quien) });  // CUIT + todos los DNIs
  f.rechazo = { motivoId: m.id, motivo: m.texto, comentario, listaNegra: entradas.map((x) => `${x.tipo}:${x.valor}`) };
  return { aviso: transicion(f, 'rechazada', quien, { detalle: m.texto }), entradas };
}
```

Si el comentario queda vacío, el broker ve el motivo y el aviso estándar «Para más detalle, consultá con la administrativa comercial.» (`AVISO_SIN_COMENTARIO`).

En el servidor, rechazar pide además escribir `RECHAZAR` para confirmar, porque es irreversible. Lo pueden hacer solo Auditoría o el Médico Auditor. Las entradas van a la colección `listaNegra`. Desde ese momento, `POST /api/fichas` y el envío de cualquier Ficha con esos datos responden 403 con el mensaje genérico.

**Catálogo de motivos.** `GET /api/fichas/motivos` lo lee cualquier usuario interno. `POST` y `PUT /api/fichas/motivos[/<id>]` son **solo del Administrador Principal**: agregar, editar el texto, reordenar y activar o desactivar. Los motivos no se borran: se desactivan, para que las Fichas viejas sigan mostrando el suyo.

### 2.3 Hashes de Estado 3 y override gerencial

- **Afiliado** (firma pública): código por SMS, WhatsApp o email, más trazo, aclaración y DDJJ completa. La evidencia guarda IP, dispositivo y hora del servidor, y se sella con la clave Ed25519 de la Entidad. El hash del eslabón vuelve a la Ficha (`f.firmaAfiliado.hashEslabon`).
- **Auditora**: `firmarInterna` pide el rol auditor y el PIN de su clave personal. El sello va con su nombre.
- **Médico Auditor**: además pide el dictamen (`apto` o `apto_preexistencias`).
- **Override**: lo hace solo el Administrador Principal, solo en `firma_medico` (la auditora ya selló), con un motivo de una lista cerrada y su PIN:

```js
// server/fichas.js
function override(f, u, b) {
  if (!esAdminPrincipal(u)) throw err(403, 'El override lo hace solo el Administrador Principal.');
  const m = V.validarOverride(f, quien(u), { motivoId: b.motivoId });   // fuera_horario | caso_simple | ausencia | urgencia
  const nombre = u.nombre || u.usuario;                                 // 'Diego Andrés Romano'
  const evidencia = { motivo: { id: m.id, texto: m.texto }, comentario, reemplaza: 'medico', firmante: nombre, cargo: 'Administrador Principal' };
  const fr = firmaPersonal(f, u, String(b.pin || ''), 'override', evidencia, { tipo: 'override', cargo: 'Administrador Principal' });
  f.override = { motivo: evidencia.motivo, comentario, en: fr.firmadoEn, por: yo(u), hash: fr.hashEslabon, huella: fr.huella };
  mover(f, V.siguiente(f), u, 'Override gerencial en lugar del Médico Auditor');
}
```

El eslabón `override` ocupa el lugar del médico en la cadena (`encaja('override', 'medico')`), así que la verificación lo acepta. En el PDF de verificación figura «afiliado, auditora y Administrador Principal (override)».

`caso_simple` se rechaza si la DDJJ declara preexistencias: en ese caso, o espera al Médico Auditor o se elige otro motivo. El broker no ve que hubo override (`fichaParaBroker` borra `override` y `medico`).

### 2.4 Clave Fiscal ARCA en el Estado 4 (AES-256-GCM) y envío condicional del QR

La Clave Fiscal **no se pide en la carga**: no tiene sentido pedirla mientras la Ficha no está aprobada. Solo la usan los planes con traspaso de aportes (PMO de Celius y MyC, Plan Único y Génesis Híbrido: `V.usaArca(f)`), y la gestión tiene su propio estado, `V.estadoArca(f)`:

```
Gestión ARCA:  no_solicitada ─(Administración pide)▶ solicitada ─(el broker responde)▶ cargada ─(se envía el QR)▶ finalizada
Ficha:         traspaso ───────────────────────────▶ clave_fiscal ─────────────────────▶ traspaso ────────────────▶ por_aprobar
```

**1. Administración la pide** con `POST /api/fichas/<id>/solicitar-clave`, y un mensaje opcional para el broker. Solo se puede en `traspaso`, o sea con la aprobación del Médico Auditor o el override ya hechas:

```js
// js/core/ventas.js
function solicitarClave(f, quien, { comentario = '', ahora } = {}) {
  if (!usaArca(f)) throw falla(409, 'Este plan no lleva traspaso de aportes: no hace falta la Clave Fiscal.');
  if (f.estado !== 'traspaso') throw falla(409, 'La Clave Fiscal se pide en el Estado 4, cuando la Ficha ya tiene la aprobación del Médico Auditor (o el override).');
  if (estadoArca(f) === 'finalizada') throw falla(409, 'El QR de ARCA ya se envió: la gestión con la Clave Fiscal terminó.');
  const habiaClave = !!(f.arca && f.arca.clave);              // volver a pedirla destruye la anterior
  const pedido = { en: ahora, por: quienDe(quien), comentario };
  f.arca = Object.assign({}, f.arca, { estado: 'solicitada', solicitudes: [...anteriores, pedido], solicitadaEn: ahora, solicitadaPor: pedido.por,
    comentario, autogestion: false, clave: null, tieneClave: false, cargadaEn: null, cargadaPor: null });
  return { aviso: transicion(f, 'clave_fiscal', quien, { detalle: 'Clave Fiscal solicitada al broker' }), habiaClave };
}
```

`transicion()` devuelve el aviso del bot: el broker lo recibe en su chat («Nuevo Estado: 🔵 Clave Fiscal solicitada: completala») y la Ficha se destaca en su tablero.

**2. El broker la carga** con `POST /api/fichas/<id>/clave-fiscal`. Solo puede el broker de la Ficha, con un límite de intentos por hora. Recién ahora aparece el bloque en su Ficha: la clave, o el tilde «Autogestión realizada por el afiliado».

```js
// server/fichas.js
if (accion === 'clave-fiscal') {
  if (!propia(user, f) && user.rol !== 'admin') throw err(403, 'La Clave Fiscal la carga el broker de la Ficha.');
  const autogestion = b.autogestion === true;
  let cifrada = null;
  if (!autogestion) {
    const problema = V.validarClaveArca(b.clave);             // 8 a 64 caracteres, letras y números
    if (problema) throw err(400, problema);
    cifrada = cifrar(String(b.clave), `arca:${f.id}`);        // AES-256-GCM, IV aleatorio, AAD = id de la Ficha
  }
  avisar(V.cargarClave(f, quien(user), { autogestion, cifrada }));   // exige clave_fiscal + solicitada; vuelve a «traspaso»
}
function cifrar(texto, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', MAESTRA, iv);   // MAESTRA: 32 bytes de SALUD_CLAVES_KEY o claves-arca.key (0600)
  c.setAAD(Buffer.from(aad));
  const datos = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return { alg: 'AES-256-GCM', kid: KID, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), datos: datos.toString('base64') };
}
```

- La clave **nunca viaja** con los datos (`sinClaveArca`) ni queda en los eventos ni en la bitácora. Para verla, Administración usa `POST /api/fichas/<id>/clave-arca` con un motivo, y la consulta queda en el legajo con su nombre.
- Con autogestión no se guarda ninguna clave y la Ficha queda marcada para **no** mandar el aviso de cambio de clave (`avisarCambioClave: false`).
- El AAD ata el texto cifrado a su Ficha: copiar la clave cifrada de una Ficha a otra hace fallar el descifrado.
- Si la clave no funciona, Administración la vuelve a pedir desde `traspaso`: la anterior se destruye y queda «Clave Fiscal destruida» en el legajo.
- La gestión ARCA no forma parte del documento que firman el afiliado, la auditora y el médico (`DOC_VERSION = 3`), así que cargar o destruir la clave no invalida la cadena. Las firmas hechas con la versión anterior siguen verificando: `autogestionFirmada` conserva lo que se firmó.
- Las Fichas viejas, que traían la clave desde la carga, cuentan como `cargada`.

**3. Administración sube el QR.** El servidor lo acepta solo en `traspaso` con la gestión `cargada` y la cadena de firmas válida, y lo manda solo:

```js
// js/core/ventas.js
function mensajeQrArca(f, { link = '', empresa = '' } = {}) {
  const conAvisoClave = !(f.arca && f.arca.autogestion);
  let texto = `Hola, ${f.titular.nombre}. Tu alta en ${unidadDe(f).nombre} está casi lista: te enviamos el QR de ARCA…: ${link}`;
  if (conAvisoClave) texto += '\n\nYa podés cambiar tu Clave Fiscal: terminamos la gestión en ARCA con la clave que nos diste. Por tu seguridad, cambiala hoy desde arca.gob.ar.';
  return { asunto: `${empresa} · QR de ARCA de tu traspaso (Ficha ${f.numero})`, texto, conAvisoClave };
}

// server/fichas.js
async function enviarQr(f, u, d, base) {
  const token = crypto.randomBytes(24).toString('base64url');          // enlace de un solo afiliado, vence a los 30 días
  const msj = V.mensajeQrArca(f, { link: `${base}/api/qr-arca/${token}`, empresa: V.unidadDe(f).nombre });
  const canales = await mandar(f, u, { plantilla: msj.conAvisoClave ? 'qr_arca_clave' : 'qr_arca', … });   // email + WhatsApp
  f.arca = Object.assign(f.arca, { estado: 'finalizada', qr: { docId: d.id, sha256: d.sha256, tokenHash, vence, enviadoEn: ahora(), enviadoPor: yo(u), canales, conAvisoClave: msj.conAvisoClave } });
  purgarClave(f, u, 'Gestión en ARCA terminada: se envió el QR');      // la clave cifrada se destruye
  mover(f, 'por_aprobar', u, `QR de ARCA enviado${msj.conAvisoClave ? ' con el aviso de la Clave Fiscal' : ''}`);
  return { link, canales, conAvisoClave: msj.conAvisoClave, asunto: msj.asunto, texto: msj.texto };
}
```

- Si la mensajería no está configurada o falló (`canales` vacío), la pantalla lo dice y muestra el enlace y el texto del mensaje, para mandarlo a mano.
- La clave también se destruye si la Ficha se rechaza o se desiste.

En WhatsApp, `qr_arca` y `qr_arca_clave` son dos plantillas aprobadas distintas. Meta exige plantillas fijas para iniciar una conversación, así que el aviso no se puede agregar como texto libre.

### 2.5 Bot de avisos por WebSocket

Cada `mover()` arma el aviso con la plantilla fija y lo deja en el canal privado del broker:

```js
// js/core/ventas.js
function avisoBroker(f) {
  const e = ESTADOS[f.estado];
  const mb = motivoParaBroker(f);                           // solo si está Observada o Rechazada
  const lineas = [`Afiliado: ${nombreDe(f.titular)}`, `CUIT: ${formatoCuit(f.titular.cuit)}`, `Nuevo Estado: ${COLORES[e.color].emoji} ${e.broker}`];
  if (mb) lineas.push(`Motivo / Detalle: ${mb.motivo}${mb.comentario ? ` · ${mb.comentario}` : ` · ${AVISO_SIN_COMENTARIO}`}`);
  return { brokerId: f.broker.id, texto: lineas.join('\n'), ficha: { fichaId: f.id, numero: f.numero, afiliado, cuit, estado: { id, etiqueta: e.broker, color: e.color }, motivo, comentario } };
}

// server/server.js — la Ficha no conoce el chat; se conectan al arrancar
crearFichas({ …, avisar: (aviso) => chat.avisoFicha(aviso.brokerId, aviso) });

// server/chat.js
function avisoFicha(brokerId, aviso) {
  const conv = canalBroker(String(brokerId));               // lo crea si no existe: broker + equipo Comercial activo
  const msg = agregarMensaje(conv, { autor: BOT_ID, tipo: 'bot', texto: aviso.texto, ficha: aviso.ficha });
  // Para el equipo es un registro: no le suma «sin leer» a quien estaba al día
  conv.miembros.forEach((x) => { if (x.userId !== conv.brokerId && leidoPor(x.userId, conv.id) >= antes) marcarLeido(x.userId, conv, msg.seq); });
  aMiembros(conv, (dest) => ({ t: 'mensaje', mensaje: vistaMensaje(msg, dest), conv: resumen(conv, dest) }));   // push por WebSocket
}
```

Así lo ve el broker (la tarjeta del bot muestra el color y el botón «Ver Ficha»):

```
Afiliado: Florencia Gómez
CUIT: 27-35123456-9
Nuevo Estado: 🟡 Observada
Motivo / Detalle: Sábana de aportes incompleta o con meses sin aportes · Para más detalle, consultá con la administrativa comercial.
```

Cuando Administración pide la Clave Fiscal, el aviso usa la misma plantilla, con el estado que espera al broker:

```
Afiliado: Paula Romero
CUIT: 27-30111222-5
Nuevo Estado: 🔵 Clave Fiscal solicitada: completala
```

`avisar()` está envuelto en `try/catch`: si el chat falla, la Ficha avanza igual. El mensaje queda guardado en el historial, así que el broker que estaba desconectado lo ve (con el contador rojo) al volver.

### 2.6 Disparadores al aprobarse

`aprobar()` se puede llamar solo en `por_aprobar`, y antes verifica cuatro cosas:
- que no haya datos en la lista negra;
- que la cadena de firmas esté completa y válida;
- que el documento no haya cambiado desde las firmas;
- en los planes con traspaso, que el QR ya se haya enviado (y con él, la Clave Fiscal destruida).

Guarda quién cerró (`aprobadaPor`) y la huella de la Ficha cerrada (`hashCierre`). Después emite `ficha.aprobada` con el patrón outbox. Los tres manejadores internos son idempotentes:

| Destino | Qué hace |
|---|---|
| `padron` | Alta en el Padrón de Afiliados Activos (`AF-0xxxxx`), con el grupo familiar |
| `credenciales` | Emite la credencial digital de cada integrante |
| `comisiones` | Crea la comisión del broker en la cola de liquidación: por cápita, o un porcentaje de la primera cuota de bolsillo |

Los webhooks externos (`SALUD_WEBHOOKS_URLS`) reciben el mismo evento firmado con HMAC. El detalle está en [ventas-fichas.md §4](ventas-fichas.md#4-webhooks-de-la-aprobación-padrón-credenciales-y-comisiones).

### 2.7 Legajo inmutable, trazabilidad, audit log y SLA

- **Legajo**. Los documentos `permanente` (grabación de la telefónica, contrato, DDJJ firmada, formulario de traspaso, QR y evidencia de firmas) quedan con permisos `0400` en disco, y `DELETE` responde 403 a todos, Administrador Principal incluido. Además, el intento queda registrado en la bitácora. Las versiones nuevas de un documento se suman: no pisan la anterior.
- **Audit log**. `f.transiciones` guarda quién, cuándo, de qué estado a cuál y el detalle. El broker ve fecha y estados, pero no quién de Auditoría hizo cada paso.
- **SLA**. `SLA_HORAS` define las horas máximas por estado; Dirección las cambia en `config.ventas.sla`. `clave_fiscal` tiene 48 horas y su responsable es el broker. Cada 10 minutos, `revisarSla()` avisa una sola vez a Auditoría por cada Ficha vencida. El panel muestra la barra de cada Ficha y la bandeja «Demoradas».

**Trazabilidad con nombre y apellido.** Cada paso guarda a quien lo hizo como `{ id, nombre }` en ese momento, así que renombrar un usuario después no cambia la historia. `V.trazabilidad(db, f)` arma el legajo interno: una fila por paso, con el texto, el nombre, la fecha y hora y el hash cuando corresponde.

| Paso | Texto en el legajo | Hash |
|---|---|---|
| Estado 1 | «Documentación aprobada por: Romina Sosa» | Huella de la Ficha aprobada (`f.auditoria.hashDocumento`) |
| Estado 2, llamada interna | «Auditoría telefónica realizada por: Romina Sosa» | SHA-256 de la grabación |
| Estado 2, video del broker | «Videollamada aportada por el broker (Valeria Ortiz)», con «Auditada por: Romina Sosa» | SHA-256 del video |
| Estado 2, contrato | «Contrato y DDJJ firmados por el afiliado: …», con la IP | Eslabón de la cadena |
| Estado 3 | «Sello de la auditora: …» | Eslabón de la cadena |
| Estado 3, aprobación | «Aprobado por el Médico Auditor: Laura Méndez (MN 88.123)» o «Aprobado por Diego Andrés Romano — Gerencia» | Eslabón de la cadena |
| Estado 4, Clave Fiscal | «Clave Fiscal solicitada por: …», «Clave Fiscal cargada por el broker (…)» o «Autogestión realizada por el afiliado (informada por el broker …)», «Clave Fiscal consultada por: …» y «Clave Fiscal destruida» | — |
| Estado 4, QR | «QR de ARCA enviado por: …», con los canales y si llevó el aviso | SHA-256 del QR |
| Cierre | «Cierre definitivo aprobado por: …» | Huella de la Ficha cerrada (`hashCierre`) |

Los pasos que faltan aparecen al final como pendientes. Las observaciones, el rechazo, el desistimiento, las firmas anuladas y los reinicios también figuran con el nombre de quien los hizo. El broker no ve esta tarjeta.

### 2.8 Archivos en espera, videollamada solo video y documentación

**Archivos en espera (DNI sin borrador).** La Ficha nueva no tiene id hasta que se guarda, así que lo que el broker sube antes va a una colección aparte, `previosFicha`:

1. `POST /api/fichas/previos?tipo=dni_frente&nombre=…` recibe el archivo por streaming, con las mismas reglas que un documento, y lo deja a nombre de quien lo subió.
2. Si es el DNI, lo encola para la IA enseguida. La pantalla consulta `GET /api/fichas/previos/<id>` hasta que termina la lectura y muestra el cruce con lo tipeado, sin haber guardado nada.
3. Al guardar (`POST /api/fichas` con `previos: [ids]`), se adjuntan todos o ninguno. Primero se controla que cada uno sea del usuario y que corresponda a esa Ficha (`brokerPuedeSubir`). La lectura ya hecha pasa al documento.
4. En una Ficha guardada, el lápiz de las secciones DNI y Documentación usa `POST /api/fichas/<id>/previos`, con `ids` para adjuntar y `quitar` para sacar. Solo se quita en carga, y nunca algo del legajo.
5. Lo que no se adjunta en 24 horas se borra (`limpiarPrevios`). Cada usuario puede tener hasta 60 archivos en espera.

**Solo video para el broker.** El tipo `consentimiento` («Videollamada de respaldo (solo video)») tiene `soloVideo: true`:

- El navegador ofrece solo videos y, antes de subir, `SALUD.medios.analizar` lee el archivo por partes y busca una pista de video.
- El servidor rechaza un `audio/*` antes de recibirlo y, ya recibido, vuelve a mirar el contenedor (`controlarRecibido`). Un MP3, un M4A o un WEBM de solo audio renombrados a `.mp4` no pasan: «El archivo no tiene imagen: es un audio con formato de video. Solo se aceptan videollamadas.».
- Formatos: MP4, MOV, M4V, 3GP, WEBM, MKV, AVI, OGV, FLV, MPG o WMV, hasta 600 MB.
- La grabación de la auditoría telefónica (`grabacion_auditoria`) la suben solo las auditoras, y esa sí acepta audio.

La videollamada del broker es opcional. Si la hay, la auditora puede usarla como validación del Estado 2 en lugar de llamar: `POST /api/fichas/<id>/telefonica` con `origen: 'broker'` y el `videoId`. Completa el mismo guion y queda registrada como «Videollamada aportada por el broker (…)», con el nombre de la auditora que la auditó.

**Documentación obligatoria y opcional.** `V.documentacion(f)` devuelve las dos listas que muestra la pantalla; `validarEnvio` exige solo la primera.

| Grupo | Documentos |
|---|---|
| Obligatoria para enviar a auditoría | DNI del titular (frente y dorso). Partidas (nacimiento, matrimonio o convivencia), si hay familiares: acreditan el vínculo. Con aportes (Plan Único, Génesis Híbrido y PMO): CODEM, sábana de aportes, CDIL y certificación negativa. |
| Opcional / Diferida | DNI de los familiares (se puede agregar después del envío, para la credencial), videollamada de respaldo, DDJJ en papel escaneada y otro documento. |

El DNI de los familiares que se agrega después del envío queda marcado `diferido`: no cambia lo que se firmó.

**Datos del titular.** `validarEnvio` exige además el domicilio completo: domicilio, localidad, provincia (una de las 24 jurisdicciones), código postal (4 números o el CPA de 8 caracteres) y país (Argentina por defecto). La edad no se tipea: el servidor la calcula de la fecha de nacimiento (`V.edadGuardada`) e ignora la que mande el navegador. La fecha de nacimiento es obligatoria para el titular y para cada familiar.

### 2.9 IA (solo interna)

- **Vision/OCR**. Cada documento con esquema se encola al subirlo: DNI frente y dorso, CODEM, sábana, CDIL, certificación negativa y DDJJ. `procesarLecturas()` lo lee con Claude y extracción estructurada.
- **Cruce del DNI**. `cruceDni(f, frente, dorso)` compara lo leído con lo tipeado: DNI, apellido, nombre, nacimiento, sexo, nacionalidad, vencimiento y el CUIL del dorso. El broker **sí** ve este cruce, desde la Ficha nueva y antes de guardar, porque le sirve para corregir antes de enviar.
- **Pre-dictamen**. `preDictamen()` cruza CODEM, sábana (meses con aportes y monto) y DDJJ, y da un semáforo con alertas. Lo ven solo Auditoría, el Médico Auditor y el Administrador Principal.
- **Chat normativo (RAG)**. Responde sobre normas de la Superintendencia (Leyes 23.660, 23.661, 26.682, Decreto 504/98, resoluciones) con búsqueda BM25 más embeddings opcionales, y cita las fuentes.

### 2.10 Rutas

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `POST /api/fichas/previos?tipo=&nombre=` | broker | Sube un archivo «en espera» desde la Ficha nueva (mismas reglas que un documento). El DNI se lee enseguida |
| `GET`, `DELETE /api/fichas/previos/<id>` | quien lo subió | Estado de la lectura del DNI · quitarlo |
| `POST /api/fichas` | broker | Crea el borrador con los archivos en espera (`previos`). Bloquea la lista negra |
| `PUT /api/fichas/<id>` | su broker | Guarda una sección (lápiz) en borrador u observada |
| `POST /api/fichas/<id>/previos` | su broker | «Guardar cambios» de DNI o Documentación: adjunta lo que está en espera y quita lo marcado |
| `POST /api/fichas/<id>/documentos?tipo=` | su broker / Auditoría | Sube por streaming y encola la lectura. La videollamada del broker, solo video |
| `POST /api/fichas/<id>/enviar` | su broker | Envía o reenvía a Auditoría |
| `POST /api/fichas/verificar` | broker | ¿Se puede cargar este CUIT o DNI? (respuesta genérica) |
| `POST /api/fichas/<id>/tomar`, `/fase1` | Auditoría | Estado 1: control con su checklist. Guarda quién aprobó los papeles |
| `POST /api/fichas/<id>/telefonica` | Auditoría | Estado 2: guion + grabación de la auditora, o la videollamada del broker (`origen: 'broker'`) |
| `POST /api/fichas/<id>/enviar-firma` | Auditoría | Contrato + DDJJ por email y WhatsApp (Estado 2) |
| `POST /api/fichas/<id>/firmar` | auditora / médico | Sello con hash (Estado 3) |
| `POST /api/fichas/<id>/override` | Administrador Principal | Aprobación en lugar del médico, con hash a su nombre |
| `POST /api/fichas/<id>/solicitar-clave` | Administración | Pide la Clave Fiscal al broker (Estado 4, solo planes con traspaso). También para volver a pedirla |
| `POST /api/fichas/<id>/clave-fiscal` | su broker | Carga la Clave Fiscal (se cifra) o informa la autogestión del afiliado |
| `POST /api/fichas/<id>/documentos?tipo=qr_arca` | Administración | Sube el QR y lo envía con o sin el aviso de clave. Destruye la clave (Estado 4) |
| `POST /api/fichas/<id>/aprobar` | Administración | Cierre definitivo y disparadores |
| `POST /api/fichas/<id>/observar`, `/rechazar` | Auditoría / médico | Motivo del catálogo + comentario |
| `GET/POST/PUT /api/fichas/motivos` | lectura interna; escritura del Administrador Principal | Catálogo de motivos |
| `GET /api/fichas/sla` | interno | Fichas demoradas |
| `POST /api/fichas/<id>/clave-arca` | Administración | Ver la Clave Fiscal, con motivo registrado |
| `GET/POST /api/firma-afiliado/<token>[/codigo\|/firmar]` | público (afiliado) | Firma del contrato y la DDJJ |
| `GET /api/verificar/ficha/FI-xxxxxx?c=` | público | Verificación de la cadena (QR del formulario) |
| `GET /api/chat/ws` (upgrade) | sesión | WebSocket del chat |

---

## 3. Componentes del frontend

Las pantallas siguen el contrato de vistas del panel (`SALUD.vistas.fichas`: `render`, `montar`, `acciones`, `cambios`, `entradas`). `js/fichas-servicio.js` decide si hablar con el servidor o con la demostración, así que las mismas pantallas funcionan en las dos.

### 3.1 Portal del Broker (`#fichas`, `#fichas-nueva`, `#fichas-<id>`)

| Componente | Función en `js/vistas/fichas.js` | Detalle |
|---|---|---|
| **Secciones con lápiz** | `seccion`, `seccionEditable` | En la Ficha nueva, todo está abierto. Al abrir una Ficha «En carga», cada sección (unidad y plan, titular, DNI, datos laborales, grupo familiar, DDJJ y documentación) se ve en **solo lectura**, con un lápiz «Editar» en la cabecera. Se edita una sección por vez, con «Guardar cambios» y «Cancelar», y al guardar vuelve a quedar bloqueada. «Enviar a Auditoría» espera a que no quede ninguna abierta. En una Ficha observada: el DNI y los documentos, siempre; los datos, si volvió de los Estados 1 a 3; la unidad y el plan, nunca. |
| Unidad y plan | `seccionUnidad` | Tarjetas Care Salud / Celius / MyC. Care muestra Único, Génesis Híbrido y Génesis Directo; Celius y MyC, el Contrato PMO. |
| Datos del titular | `seccionTitular` | Nombre, apellido, CUIL/CUIT (dígito verificador), DNI, fecha de nacimiento con la **edad calculada en solo lectura** (`campoEdad`), nacionalidad, sexo, domicilio, localidad, **provincia** (desplegable), **código postal** (4 números o CPA), **país** (Argentina por defecto) y contacto. CUIT del empleador en `seccionLaboral`. |
| **DNI con giro 3D** | `visorDni`, `caraDni` | Tarjeta con `perspective` y `rotateY(180deg)`: un clic gira entre frente y dorso. Cada cara tiene su propia carga **desde la Ficha nueva**: el archivo queda en espera hasta guardar (`/api/fichas/previos`). |
| **OCR y cruce** | `cruceVivo`, `tablaCruce`, `sondearPrevios` | Al subir una cara, la IA la lee y la tabla «Declarado / Leído / Estado» marca cada discrepancia en rojo, sin haber guardado. |
| Grupo familiar | `seccionGrupo` | Aclaración visible: «Completar solo datos de familiares. El titular siempre suma 1 automáticamente». Por familiar: nombre y apellido, DNI, fecha de nacimiento con la edad calculada (solo lectura) y vínculo. |
| **DDJJ dinámica** | `seccionDdjj` | Una pestaña por integrante, que aparece y desaparece al sumar o quitar familiares. Cada pregunta es Sí/No; con «Sí» aparece el detalle obligatorio. Al final, «Otras declaraciones / Observaciones». |
| Documentación | `seccionDocs`, `gruposDoc` | Dos grupos: «Obligatoria para enviar a auditoría» y «Opcional / Diferida» ([§2.8](#28-archivos-en-espera-videollamada-solo-video-y-documentación)). La «Videollamada de respaldo (solo video)» acepta solo videos: el selector ofrece videos y `SALUD.medios` revisa el contenedor antes de subir. Cada documento muestra el estado de su lectura. Si un archivo en espera deja de corresponder (por ejemplo, se quitó el último familiar), la pantalla pide quitarlo. |
| **Clave Fiscal (Estado 4)** | `bloqueClave` | No está en el formulario. Aparece en la Ficha del broker solo cuando Administración la pidió (`clave_fiscal`): el tilde «Autogestión realizada por el afiliado» o el campo de la clave, y «Enviar a Administración». Avisa que la clave se destruye al enviar el QR. |
| **Tablero de Estados** | `tablero`, `tarjetaBroker` | Buscador por DNI o nombre, filtros por estado con contadores (incluido «Clave Fiscal») y tarjetas con chip de color y stepper. Arriba, las Fichas que esperan algo del broker: las observadas y las que tienen la Clave Fiscal pedida. Se actualiza en vivo (`escuchar`: evento de datos o aviso del bot). Una Ficha enviada se ve en solo lectura (`vistaBroker`). |
| Motivo | `cajaMotivo` | Observada o Rechazada: el motivo, el comentario o, si no hay, el aviso estándar. |

### 3.2 Panel Interno (`#fichas`, `#fichas-<id>`, `#fichas-motivos`, `#fichas-demoradas`)

| Componente | Función | Detalle |
|---|---|---|
| Bandeja | `bandeja` | KPIs de los Estados 1 a 4, Observadas y Demoradas; filtros, buscador y semáforo del pre-dictamen. |
| Ficha interna | `fichaInterna` | Datos, stepper, SLA, DNI con cruce, documentos, pre-dictamen (`tarjetaPreDictamen`), DDJJ del broker y del afiliado con su aclaración (`tarjetaDdjj`), legajo y audit log (`registroAuditoria`). |
| Acciones por estado | `acciones` | Muestra solo lo que corresponde al estado y al rol: checklist del Estado 1, validación del Estado 2 (llamada de la auditora con su grabación, o la videollamada que aportó el broker, con el mismo guion), envío del contrato, sello con PIN (`pedirPin`), **«Solicitar Clave Fiscal»** con un mensaje opcional para el broker (y «Volver a pedirla»), QR de ARCA y cierre. Cada paso dice con qué nombre va a quedar en el legajo. |
| **Trazabilidad** | `trazabilidadCard` | «Trazabilidad del legajo»: las filas de `V.trazabilidad`, con el nombre y apellido, la fecha y hora y el hash de cada paso ([§2.7](#27-legajo-inmutable-trazabilidad-audit-log-y-sla)). |
| QR de ARCA | `avisoQr` | Al cargarlo, muestra por dónde salió y el mensaje que recibió el afiliado. Si no salió por ningún canal, explica por qué y muestra el enlace para copiarlo y mandarlo a mano. |
| **Override con hash** | `acciones` (bloque `fi-override`) | Solo lo ve el Administrador Principal, en `firma_medico`: motivo de la lista, comentario y PIN. La cadena (`cadenaFirmas`) marca ese eslabón como override, con su nombre y su huella. |
| **Desplegable de motivos** | `modalMotivo` | `<select>` obligatorio con los motivos activos del tipo (sin texto libre) y un comentario opcional. Rechazar muestra qué CUIT y DNIs van a la lista negra y pide escribir RECHAZAR. |
| Catálogo de motivos | `catalogoMotivos` | Solo el Administrador Principal: agregar, editar, reordenar (subir y bajar) y activar o desactivar. |
| Lista negra, normativa, demoradas | `listaNegra`, `normativa`, `demoradas` | Consulta de la lista negra, chat RAG con citas y Fichas fuera de SLA. |

### 3.3 Firma del afiliado (`firma.html`)

Página pública para el celular, con cuatro pasos:
1. Leer el contrato y los PDF.
2. Revisar la DDJJ precompletada, con la fecha automática y una pestaña por integrante. Las respuestas son Sí/No y el campo final es obligatorio.
3. Ingresar el código.
4. Firmar con el dedo y escribir la aclaración.

El paso del código se habilita recién cuando abrió todos los documentos y completó la DDJJ. Al terminar ve la huella de la Ficha, la de la evidencia (IP, dispositivo, fecha y hora) y el sello.

### 3.4 Widget de chat flotante (`js/chat.js`)

- **Burbuja.** Se arrastra con el mouse, el dedo o las flechas del teclado, y recuerda la posición. Tiene un badge rojo con los no leídos y un punto de presencia.
- **Avisos.** Cada mensaje nuevo suena (Web Audio, se puede silenciar desde el panel) y el título de la pestaña muestra los no leídos.
- **Pestañas internas.** «Personas» (directorio con 🟢 Activo, 🟡 No molestar, 🔴 Inactivo) y «Grupos» (los crea y edita solo el Administrador Principal). Comercial y el Administrador Principal tienen además la pestaña «Brokers», con un chat por broker.
- **Mensajes.** Texto, archivos, imágenes con vista previa y notas de voz (`MediaRecorder`).
- **Broker.** Abre la burbuja y ve **un único chat**, «Equipo Comercial», con los avisos del bot como tarjetas de color y un botón «Ver Ficha».

---

## 4. Decisiones y supuestos

| Tema | Decisión |
|---|---|
| Celius y MyC (PMO) | Siguen el recorrido del Híbrido: telefónica, Contrato PMO + DDJJ y QR. El pedido no lo aclaraba; se cambia con las banderas de `MODALIDADES`. |
| Celius y MyC (antes Celsius y MIC) | Los códigos anteriores (`celsius`, `mic`) se siguen aceptando: `V.idUnidad` los traduce a `celius` y `myc`. En el documento firmado (versiones 2 y 3) la unidad conserva su código original, así las firmas anteriores al cambio de nombre siguen verificando. |
| Administrador Principal | Es el rol `admin`. Su nombre (el del hash del override) sale del usuario: `SALUD_ADMIN_NOMBRE` al instalar. Conviene que haya **un solo** usuario admin; el esquema SQL lo fuerza con un índice único. |
| Override | Pide clave personal + PIN + motivo de una lista cerrada, y solo se puede hacer en `firma_medico`, con la auditora ya firmada. «Caso simple» no se acepta si la DDJJ declara preexistencias. |
| Equipo Comercial en el chat | Integran el canal de cada broker los usuarios `comercial` y `admin` activos. El broker los ve como un solo contacto, «Equipo Comercial», con la mejor presencia del grupo. |
| Clave Fiscal | Se pide en el Estado 4, no en la carga. La pide Administración (roles `auditor` y `admin`) y el broker la carga o informa la autogestión. Se destruye al enviar el QR: ya no hace falta y es el dato más sensible de la Ficha. Si no funciona, Administración la vuelve a pedir y la anterior se destruye. El motivo de observación «Clave Fiscal incorrecta» ya no existe. |
| QR de ARCA | Subirlo lo envía solo por email y WhatsApp, y pasa la Ficha a «cierre». Si la mensajería no está configurada, la pantalla da el enlace para mandarlo a mano. |
| Videollamada del broker | Es opcional y solo video. Si la hay, una auditora la puede auditar como validación del Estado 2 en lugar de llamar; queda a nombre del broker que la aportó y de la auditora que la auditó. |
| Domicilio y contacto | Domicilio, localidad, provincia y código postal son obligatorios para enviar (los usan el padrón y la credencial), y hace falta el celular o el email (por ahí van el contrato, la DDJJ y el QR). |
| Edad | No se tipea: se calcula de la fecha de nacimiento. |
| Ficha observada | El broker corrige el DNI y los documentos siempre, y los datos si volvió de los Estados 1 a 3. La unidad y el plan no se cambian: para otro plan, otra Ficha. |
| Archivos en espera | Duran 24 horas. Lo que no se guardó en ese tiempo se borra. |
| Pantallas internas | Con servidor, se refrescan solas cada 20 segundos (y al instante con los avisos del chat del Equipo Comercial). |
| Lista negra | El broker recibe un mensaje genérico, sin el motivo ni la Ficha de origen. Una entrada no se borra; si fue un error, se documenta con una nota (en SQL, un trigger impide el `DELETE`). |
| Motivos | No se borran, se desactivan. |
| Médico Auditor | El dictamen queda en su eslabón de la cadena: `apto` o `apto con preexistencias`. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10). |
| DNI en la demostración | Con el servidor lee Claude. En el simulador, lee el Claude de quien abre la página; si no lo permite, la lectura se simula con los datos tipeados. |

## 5. Pruebas

- `npm test` corre `test/fichas.test.js`, `test/chat.test.js` y `test/medios.test.js`. Cubren:
  - el enrutamiento de los cinco planes, con el estado `clave_fiscal`;
  - el aislamiento del broker (404 en Fichas ajenas y en archivos en espera ajenos, vista sin datos internos);
  - el DNI subido y leído antes de guardar, y adjuntado al crear la Ficha;
  - la documentación obligatoria y opcional (el DNI de los familiares no frena el envío; las partidas, sí);
  - el domicilio, el código postal y la edad calculada;
  - la videollamada solo video (un audio renombrado a `.mp4` no pasa) en el navegador y en el servidor;
  - el catálogo de motivos (solo el admin);
  - la lista negra al rechazar;
  - el override (rol, estado, motivo y caso simple);
  - la Clave Fiscal: solo después del médico, solo planes con traspaso, cifrado, autogestión y destrucción al enviar el QR;
  - el QR con y sin aviso;
  - la trazabilidad con nombres;
  - la cadena de firmas, también en Fichas firmadas con la versión anterior del documento (siguen verificando al pedir, cargar y destruir la Clave Fiscal);
  - el bot en el canal del broker;
  - el aislamiento del chat.
- Esquema SQL: en una base vacía, `psql -f docs/sql/modulo-comercial.sql` y después `psql -f docs/sql/prueba-modulo-comercial.sql`. Cada caso de la prueba dice si tiene que fallar. Cubre:
  - un solo Administrador Principal;
  - CUIL contra DNI y edad contra nacimiento;
  - detalle obligatorio en el «Sí» de la DDJJ;
  - Clave Fiscal con autogestión;
  - motivos del tipo correcto y que no se borran;
  - legajo inmutable;
  - orden de la cadena y override a nombre del Administrador Principal;
  - lista negra automática y su bloqueo;
  - aislamiento del chat;
  - plantilla del bot;
  - seguridad por fila.
- Demostración (sin servidor): abrí `index.html` y cambiá de rol con el selector de arriba. Las Fichas de ejemplo cubren cada estado.
- Con servidor: `SALUD_ADMIN_NOMBRE="Diego Andrés Romano" npm start`. Para leer documentos y DNI con IA hace falta `ANTHROPIC_API_KEY`; para guardar la clave maestra fuera del disco de datos, `SALUD_CLAVES_KEY`.
