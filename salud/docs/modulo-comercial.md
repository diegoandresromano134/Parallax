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
| Reglas compartidas: unidades, planes, estados 1 a 4, `siguiente()`, motivos, override, SLA, cruce del DNI, DDJJ, plantilla del bot, domicilio y edad, documentación obligatoria y opcional, Clave Fiscal del Estado 4, trazabilidad, aporte mínimo PMO, qué corrige el broker en una Ficha observada, obra social actual según el plan, modalidad de pago de la cuota y su adhesión | `js/core/ventas.js` (lo usan el servidor, el panel y la demostración) |
| Padrón RNAS de obras sociales: catálogo (código de 6 dígitos, sigla y nombre oficial), buscador por código, sigla o palabras del nombre, e importador del padrón completo de la SSS | `js/core/rnasCatalog.js` (catálogo), `js/core/rnas.js` (búsqueda), `scripts/importar-rnas.js` (`npm run importar-rnas`) |
| Solo video para el broker: lee el contenedor del archivo y busca una pista de video | `js/core/medios.js` (navegador y servidor) |
| Aislamiento por broker en los datos (`fichaParaBroker`, `filtrar`) | `js/core/modelo.js` |
| API, middleware, archivos en espera (DNI sin borrador), Clave Fiscal AES-256, firmas, override, QR, aprobación, legajo inmutable | `server/fichas.js` |
| Chat: canal privado por broker, presencia, grupos, bot | `js/core/chat.js` (reglas), `server/chat.js` (WebSocket), `js/chat.js` (widget) |
| Firma pública del afiliado (contrato + DDJJ Sí/No + trazo) | `firma.html`, `js/firma-afiliado.js`, `css/firma.css` |
| Pantallas del portal y del panel interno | `js/vistas/fichas.js`, `js/fichas-servicio.js`, `css/ventas.css` |
| Eventos de la aprobación (padrón, credenciales, comisiones) | `server/eventos.js` |
| RAG normativo de la Superintendencia | `js/core/normativa.js`, `server/normativa.js` |
| Pruebas | `test/fichas.test.js`, `test/chat.test.js`, `test/medios.test.js`, `test/rnas-pago.test.js` |

## Roles

| Rol (`modelo.js`) | En el Módulo Comercial |
|---|---|
| `broker` | Carga y sigue **solo sus** Fichas. Edita solo mientras la Ficha es un borrador: una vez enviada no cambia nada, salvo lo que Auditoría le habilite al observarla. Carga la Clave Fiscal recién cuando Administración se la pide (Estado 4). Ve el aporte mínimo PMO, pero no lo cambia. En el chat ve un único canal, con «Equipo Comercial». No ve el pre-dictamen, ni la grabación, ni la evidencia de las firmas, ni la lista negra, ni la trazabilidad interna. |
| `comercial` | Equipo Comercial interno: ve todas las Fichas y atiende un chat por broker. Cambia el **aporte mínimo PMO** desde la bandeja de Fichas. |
| `auditor` | Administración de Auditoría: Estado 1, auditoría telefónica (o la auditoría de la videollamada que aportó el broker) y sello de la auditora (hash). Al observar una Ficha, tilda qué puede corregir el broker. En el Estado 4 es Administración: «Solicitar Clave Fiscal», QR de ARCA y cierre. |
| `medico` | Médico Auditor: dictamen y aprobación con hash (Estado 3). |
| `admin` | **Administrador Principal** (el nombre sale de `SALUD_ADMIN_NOMBRE`, por ejemplo Diego Andrés Romano). Ve todo, hace el override del Médico Auditor con su propio hash, edita el catálogo de motivos, cambia el aporte mínimo PMO y crea los grupos del chat. |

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
fichas 1─n firmas_anuladas (cada ronda de firmas anulada: quién, cuándo y por qué)
salas_chat 1─n sala_miembros · salas_chat 1─n mensajes (tipo 'bot' con payload de Ficha)
eventos 1─n eventos_entregas  →  afiliados (padrón) · credenciales · comisiones
(las tablas del RAG normativo, con pgvector, están en ventas-fichas.md §1.2)
```

### 1.2 Tipos y usuarios

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid(), digest()
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE rol_usuario AS ENUM ('admin', 'comercial', 'auditor', 'medico', 'broker',
  'contable', 'rrhh', 'prestaciones', 'legales', 'telemedico', 'consulta');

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

-- Lo que anota la base desde sus triggers (el historial del aporte mínimo, las firmas anuladas de 1.7, el audit log
-- de 1.8) no se escribe a mano, ni se modifica ni se borra
CREATE FUNCTION solo_la_base() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' OR pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Los registros de % los anota la base: no se escriben a mano, ni se modifican ni se borran', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
-- TRUNCATE no pasa por los triggers de cada fila ni por las políticas: con sin_vaciar, no vacía ninguna tabla que
-- controla sus borrados (el aporte mínimo y su historial, abajo, y las de 1.4 a 1.11)
CREATE FUNCTION sin_vaciar() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'La tabla % no se vacía: cada borrado pasa por sus controles', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;

-- Aporte mínimo PMO: un solo valor vigente (por defecto $ 17.000 por cápita). Vale para los planes PMO
-- (Plan Único de Care, PMO de Celius y de MyC). Lo cambian solo Comercial y ventas y Dirección; cada cambio
-- guarda quién y cuándo, y queda en el historial. No se borra ni se agrega otro.
CREATE TABLE parametros_ventas (
  id                boolean PRIMARY KEY DEFAULT true CHECK (id),              -- una sola fila
  -- Al menos $ 1.000: frena los errores de tipeo (17 en lugar de 17.000)
  aporte_minimo_pmo numeric(12,2) NOT NULL DEFAULT 17000 CHECK (aporte_minimo_pmo >= 1000 AND aporte_minimo_pmo <= 10000000),
  actualizado_por   uuid REFERENCES usuarios,
  actualizado_en    timestamptz
);
INSERT INTO parametros_ventas DEFAULT VALUES;
CREATE TABLE aporte_minimo_historial (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monto    numeric(12,2) NOT NULL,
  anterior numeric(12,2) NOT NULL,
  por      uuid NOT NULL REFERENCES usuarios,
  en       timestamptz NOT NULL DEFAULT now()
);
-- Corre como dueña de las tablas (SECURITY DEFINER): el usuario de la aplicación no escribe el historial
CREATE FUNCTION cambiar_aporte_minimo() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.usuario_rol', true) IS DISTINCT FROM 'comercial'
     AND current_setting('app.usuario_rol', true) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'El aporte mínimo PMO lo cambian solo Comercial y ventas y Dirección';
  END IF;
  -- Sin la fila, el envío se quedaría sin mínimo
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'El aporte mínimo PMO no se borra ni se agrega otro: se cambia el vigente';
  END IF;
  -- El mismo monto no es un cambio: no va al historial ni cambia quién lo fijó (como fijarAporteMinimo en el núcleo)
  IF NEW.aporte_minimo_pmo = OLD.aporte_minimo_pmo THEN RETURN OLD; END IF;
  NEW.actualizado_por := current_setting('app.usuario_id')::uuid;
  NEW.actualizado_en  := now();
  INSERT INTO aporte_minimo_historial (monto, anterior, por) VALUES (NEW.aporte_minimo_pmo, OLD.aporte_minimo_pmo, NEW.actualizado_por);
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER aporte_minimo_quien BEFORE INSERT OR UPDATE OR DELETE ON parametros_ventas
  FOR EACH ROW EXECUTE FUNCTION cambiar_aporte_minimo();
CREATE TRIGGER aporte_minimo_sin_vaciar BEFORE TRUNCATE ON parametros_ventas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
-- El historial lo escribe solo cambiar_aporte_minimo
CREATE TRIGGER historial_solo_la_base BEFORE INSERT OR UPDATE OR DELETE ON aporte_minimo_historial
  FOR EACH ROW EXECUTE FUNCTION solo_la_base();
CREATE TRIGGER historial_sin_vaciar BEFORE TRUNCATE ON aporte_minimo_historial FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
-- El broker ve la regla, no quién la cambió: la tabla es interna (1.9)
CREATE VIEW aporte_minimo_vigente AS SELECT aporte_minimo_pmo FROM parametros_ventas;
-- El mínimo que controla el envío (1.4): lo lee también con un broker, que no ve la tabla
CREATE FUNCTION aporte_minimo() RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT aporte_minimo_pmo FROM parametros_ventas $$;
REVOKE EXECUTE ON FUNCTION aporte_minimo() FROM PUBLIC;   -- la usan los triggers: la ejecuta solo el usuario de la aplicación (1.9)
```

El aporte mínimo no se borra ni se agrega otro: `aporte_minimo_quien` frena también el INSERT y el DELETE. Si igual faltara, el envío de un plan PMO falla.

El historial lo escribe solo `cambiar_aporte_minimo`, que corre como dueña de las tablas: nadie lo escribe a mano, lo cambia ni lo borra (`solo_la_base`). Guardar el mismo monto no es un cambio: no va al historial ni cambia quién lo fijó, como `fijarAporteMinimo` en el núcleo. Las dos tablas son internas (1.9). El broker ve el monto en `aporte_minimo_vigente`, y el envío lo lee con `aporte_minimo()`, que también corre como dueña. `TRUNCATE` no pasa por los triggers de cada fila ni por las políticas, así que ninguna tabla que controla sus borrados se vacía (`sin_vaciar`): ni estas, ni las de 1.4 a 1.11 (las Fichas y lo que cuelga de ellas, los motivos, la lista negra, el audit log, el chat, los envíos, los eventos y las comisiones).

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
  estado_antes_de_observar estado_ficha,                    -- lo anota la base al observar: de qué paso viene (al reenviar, el broker la deja en enviada; 1.4)

  -- Datos laborales (planes con aportes)
  cuit_empleador     char(11) CHECK (cuit_empleador ~ '^\d{11}$'),
  razon_social_empleador text,
  aporte_per_capita  numeric(12,2) CHECK (aporte_per_capita <> 'NaN'),   -- NaN no: no es menor que ningún mínimo
  obra_social_actual text,

  -- Clave Fiscal ARCA: el checkbox «Autogestión realizada por el afiliado»
  arca_autogestion    boolean NOT NULL DEFAULT false,
  avisar_cambio_clave boolean GENERATED ALWAYS AS (NOT arca_autogestion) STORED,
  -- Cuándo empezó la gestión de ARCA. Lo anota la base cuando Administración pide la clave, cuando se informa la
  -- autogestión y cuando se cambia o destruye la clave guardada (mientras está guardada, cuenta ella). No se borra (1.6)
  arca_iniciada_en    timestamptz,

  -- Observada / Rechazada: motivo del catálogo (obligatorio) + comentario (opcional)
  observacion_motivo_id text,                       -- FK a motivos (1.8)
  observacion_comentario text,
  -- Lo que la administrativa habilita al observar: el broker corrige solo eso (2.2)
  observacion_permisos     text[] NOT NULL DEFAULT '{}',
  observacion_permisos_por uuid REFERENCES usuarios,      -- último «Cambiar lo que puede corregir»
  observacion_permisos_en  timestamptz,
  -- Lo que el broker cambió en esta observación: sus controles cuentan al reenviar, aunque después le saquen el permiso
  correccion_partes        text[] NOT NULL DEFAULT '{}',
  rechazo_motivo_id     text,                       -- FK a motivos (1.8)
  rechazo_comentario    text,

  -- Pre-dictamen de la IA: interno. La vista del broker (1.9) nunca lo expone.
  pre_dictamen      jsonb,
  ddjj_observaciones text,                           -- «Otras declaraciones / Observaciones»
  ddjj_aclaracion    text,                           -- aclaración de la firma del afiliado
  -- La ronda vigente de las firmas: la base la sube de a una al anularlas, y la cadena nueva empieza de cero (1.7)
  firmas_ronda       int NOT NULL DEFAULT 1 CHECK (firmas_ronda >= 1),

  afiliado_id       uuid,                            -- alta en el padrón al aprobarse
  enviada_en        timestamptz,
  aprobada_en       timestamptz,
  creado_en         timestamptz NOT NULL DEFAULT now(),

  CHECK (estado <> 'observada' OR observacion_motivo_id IS NOT NULL),
  CHECK (estado <> 'rechazada' OR rechazo_motivo_id IS NOT NULL),
  CHECK (observacion_permisos <@ ARRAY['titular', 'grupo', 'laboral', 'ddjj', 'dni', 'doc:dni_familiar', 'doc:partida',
         'doc:codem', 'doc:sabana', 'doc:cdil', 'doc:cert_negativa', 'doc:ddjj', 'doc:consentimiento', 'doc:otro']),
  -- Habilitar el grupo familiar incluye su DDJJ, las partidas y el DNI de los familiares
  CHECK (NOT ('grupo' = ANY (observacion_permisos)) OR observacion_permisos @> ARRAY['ddjj', 'doc:partida', 'doc:dni_familiar']),
  -- Observada después de la aprobación médica (Estado 4): los datos ya no se cambian, solo documentos
  -- (tampoco si ya empezó la gestión de ARCA, aunque se vuelva a firmar: ficha_observacion_tras_arca, 1.6)
  CHECK (estado <> 'observada' OR estado_antes_de_observar NOT IN ('traspaso', 'por_aprobar', 'aprobada')
         OR NOT (observacion_permisos && ARRAY['titular', 'grupo', 'laboral', 'ddjj'])),
  -- De dónde viene la observación lo anota la base al observarla (ficha_correccion_broker)
  CHECK (estado <> 'observada' OR estado_antes_de_observar IS NOT NULL),
  -- El motivo, lo habilitado y lo corregido son de cada observación: al salir de observada se borran
  CHECK (estado = 'observada' OR (observacion_motivo_id IS NULL AND observacion_permisos = '{}' AND correccion_partes = '{}'))
);
CREATE INDEX fichas_por_broker ON fichas (broker_id, estado);
CREATE INDEX fichas_sla    ON fichas (estado, estado_desde) WHERE estado NOT IN ('aprobada', 'rechazada', 'desistida');

-- Titular + familiares en una sola tabla. El titular siempre suma 1.
CREATE TABLE integrantes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id     uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  es_titular   boolean NOT NULL,
  orden        int NOT NULL,                          -- 0 = titular
  nombre       text NOT NULL CHECK (btrim(nombre) <> ''),     -- nunca en blanco
  apellido     text NOT NULL CHECK (btrim(apellido) <> ''),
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
  UNIQUE (ficha_id, dni),
  UNIQUE (id, ficha_id)                                -- los documentos de un integrante son de su misma Ficha (1.6)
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
  integrante_id uuid NOT NULL REFERENCES integrantes ON DELETE CASCADE,   -- quitar al integrante quita sus respuestas
  pregunta_id   text NOT NULL CHECK (pregunta_id IN ('cardio', 'metabolica', 'oncologica', 'respiratoria', 'renal',
                  'neuro', 'discapacidad', 'embarazo', 'internaciones', 'medicacion', 'pendientes')),
  origen        text NOT NULL CHECK (origen IN ('broker', 'afiliado')),
  respuesta     boolean NOT NULL,                     -- Sí / No
  detalle       text,                                 -- obligatorio si respondió Sí
  CHECK (NOT respuesta OR length(trim(detalle)) > 0),
  PRIMARY KEY (integrante_id, pregunta_id, origen)
);

-- Correcciones del broker (2.2). Edita solo su borrador, y ahí solo los datos de la carga: el plan, los datos
-- laborales y las observaciones de la DDJJ. Una vez enviada no cambia nada, salvo lo que la administrativa
-- habilitó al observarla; la unidad, el plan y la observación no los toca nunca.
-- En el Estado 4 solo informa la autogestión del afiliado (la clave va en arca_claves, 1.5), y no la desmarca.
-- El estado lo cambia solo al enviarla o reenviarla (de borrador u observada a enviada): el recorrido es de Auditoría.
-- Las fechas (reloj del SLA, envío) y lo interno (observación, rechazo, pre-dictamen, alta) los anotan la base y el equipo.
CREATE FUNCTION correccion_del_broker() RETURNS trigger AS $$
DECLARE
  libres    text[] := ARRAY['estado', 'avisar_cambio_clave'];
  laborales text[] := ARRAY['cuit_empleador', 'razon_social_empleador', 'aporte_per_capita', 'obra_social_actual'];
BEGIN
  -- Al observarla, la base anota de dónde viene y nadie lo cambia después. «enviada» cuenta como el Estado 1, igual
  -- que en el núcleo, salvo recién reenviada de una observación posterior al Médico Auditor: sigue contando como esa
  -- (en el núcleo, ese reenvío vuelve directo a su paso). Cada observación empieza sin correcciones registradas.
  IF NEW.estado = 'observada' AND OLD.estado IS DISTINCT FROM 'observada' THEN
    NEW.estado_antes_de_observar := CASE
      WHEN OLD.estado = 'enviada' AND OLD.estado_antes_de_observar IN ('traspaso', 'por_aprobar', 'aprobada') THEN OLD.estado_antes_de_observar
      WHEN OLD.estado = 'enviada' THEN 'en_auditoria'
      ELSE OLD.estado END;
    NEW.correccion_partes := '{}';
  ELSIF NEW.estado_antes_de_observar IS DISTINCT FROM OLD.estado_antes_de_observar THEN
    RAISE EXCEPTION 'De dónde viene la observación lo anota la base al observar la Ficha';
  END IF;
  -- Cuándo empezó la gestión de ARCA no se borra; si Administración vuelve a pedir la clave, queda la primera fecha
  IF OLD.arca_iniciada_en IS NOT NULL AND NEW.arca_iniciada_en IS NULL THEN
    RAISE EXCEPTION 'Cuándo empezó la gestión de ARCA no se cambia ni se borra';
  END IF;
  NEW.arca_iniciada_en := coalesce(OLD.arca_iniciada_en, NEW.arca_iniciada_en);
  IF es_broker() THEN
    IF OLD.broker_id IS DISTINCT FROM yo() THEN
      RAISE EXCEPTION 'La Ficha no es de este broker';
    END IF;
    IF NEW.estado IS DISTINCT FROM OLD.estado AND NOT (OLD.estado IN ('borrador', 'observada') AND NEW.estado = 'enviada') THEN
      RAISE EXCEPTION 'El broker solo envía la Ficha, o la reenvía si está observada: no la pasa de % a %', OLD.estado, NEW.estado;
    END IF;
    IF OLD.estado = 'borrador' THEN
      libres := libres || laborales || ARRAY['plan_unidad_id', 'plan_comercial_id', 'ddjj_observaciones'];
      IF (to_jsonb(NEW) - libres) IS DISTINCT FROM (to_jsonb(OLD) - libres) THEN
        RAISE EXCEPTION 'En el borrador el broker carga solo los datos de la Ficha: lo interno lo anotan la base y el equipo';
      END IF;
    ELSE
      IF OLD.estado = 'traspaso' THEN
        IF OLD.arca_autogestion AND NOT NEW.arca_autogestion THEN
          RAISE EXCEPTION 'La autogestión informada no se desmarca: si hace falta la Clave Fiscal, la pide Administración';
        END IF;
        libres := libres || ARRAY['arca_autogestion'];
      ELSIF OLD.estado <> 'observada' THEN
        RAISE EXCEPTION 'Una vez enviada, la Ficha no se puede editar';
      ELSE
        IF 'laboral' = ANY (OLD.observacion_permisos) THEN libres := libres || laborales; END IF;
        -- «Otras declaraciones / Observaciones» es parte de la DDJJ
        IF 'ddjj' = ANY (OLD.observacion_permisos) THEN libres := libres || ARRAY['ddjj_observaciones']; END IF;
        -- Al reenviarla, si cambió lo firmado, anula las firmas en el mismo cambio (ficha_ronda_firmas, 1.7)
        IF NEW.estado = 'enviada' THEN libres := libres || ARRAY['firmas_ronda']; END IF;
      END IF;
      IF (to_jsonb(NEW) - libres) IS DISTINCT FROM (to_jsonb(OLD) - libres) THEN
        RAISE EXCEPTION 'Una vez enviada, el broker cambia solo lo que habilitó Auditoría';
      END IF;
      -- Si tocó los datos laborales, el reenvío controla el aporte mínimo aunque después le saquen el permiso
      -- (la aplicación registra también el titular, el grupo y la DDJJ; acá alcanza con lo que controla el envío)
      IF OLD.estado = 'observada' AND NOT ('laboral' = ANY (NEW.correccion_partes))
         AND ROW(NEW.cuit_empleador, NEW.razon_social_empleador, NEW.aporte_per_capita, NEW.obra_social_actual)
             IS DISTINCT FROM ROW(OLD.cuit_empleador, OLD.razon_social_empleador, OLD.aporte_per_capita, OLD.obra_social_actual) THEN
        NEW.correccion_partes := array_append(NEW.correccion_partes, 'laboral');
      END IF;
    END IF;
  END IF;
  -- Se observa una Ficha en curso, como observar() en el núcleo: no un borrador ni una cerrada (si no, el reenvío
  -- la mandaría a Auditoría sin los controles del envío)
  IF NEW.estado = 'observada' AND OLD.estado IN ('borrador', 'aprobada', 'rechazada', 'desistida') THEN
    RAISE EXCEPTION 'Esta Ficha no se puede observar ahora';
  END IF;
  -- Autogestión ⇒ no hay clave guardada (1.5), también desde este lado
  IF NEW.arca_autogestion AND NOT OLD.arca_autogestion AND clave_guardada(NEW.id) THEN
    RAISE EXCEPTION 'Con la Clave Fiscal guardada no se informa la autogestión: si hace falta, Administración la destruye y la vuelve a pedir';
  END IF;
  -- Del borrador se sale solo al enviarlo (o al desistir), como en el núcleo: nadie lo lleva a un paso de Auditoría
  -- sin los controles del envío (el aporte mínimo, ficha_envio_aporte_minimo), y un borrador no se rechaza
  IF OLD.estado = 'borrador' AND NEW.estado NOT IN ('borrador', 'enviada', 'desistida') THEN
    RAISE EXCEPTION 'Un borrador sale solo al enviarlo';
  END IF;
  -- Lo anota la base: la fecha del envío; cuándo empezó la gestión de ARCA (Administración lo marca al pedir la
  -- clave); y al salir de observada cierra la observación, como reenviar() en el núcleo: la próxima empieza de cero.
  IF OLD.estado = 'borrador' AND NEW.estado = 'enviada' THEN
    NEW.enviada_en := now();
  END IF;
  IF OLD.arca_iniciada_en IS NULL AND (NEW.arca_iniciada_en IS NOT NULL OR NEW.arca_autogestion) THEN
    NEW.arca_iniciada_en := now();
  END IF;
  IF OLD.estado = 'observada' AND NEW.estado <> 'observada' THEN
    NEW.observacion_motivo_id    := NULL;
    NEW.observacion_comentario   := NULL;
    NEW.observacion_permisos     := '{}';
    NEW.observacion_permisos_por := NULL;
    NEW.observacion_permisos_en  := NULL;
    NEW.correccion_partes        := '{}';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_correccion_broker BEFORE UPDATE ON fichas FOR EACH ROW EXECUTE FUNCTION correccion_del_broker();

-- Alta de la Ficha por el broker: en borrador, a su nombre y solo con los datos de la carga. Lo interno
-- (observación, rechazo, pre-dictamen, firma, alta en el padrón, ARCA) arranca vacío, y las fechas y la ronda de
-- firmas las pone la base.
CREATE FUNCTION alta_del_broker() RETURNS trigger AS $$
DECLARE carga text[] := ARRAY['id', 'numero', 'broker_id', 'plan_unidad_id', 'plan_comercial_id', 'cuit_empleador',
                              'razon_social_empleador', 'aporte_per_capita', 'obra_social_actual', 'ddjj_observaciones'];
BEGIN
  IF NOT es_broker() THEN RETURN NEW; END IF;
  NEW.estado_desde := now();
  NEW.creado_en    := now();
  IF NEW.broker_id IS DISTINCT FROM yo() OR NEW.estado <> 'borrador' OR NEW.arca_autogestion
     OR NEW.observacion_permisos <> '{}' OR NEW.correccion_partes <> '{}'
     -- todo lo demás, vacío
     OR jsonb_strip_nulls(to_jsonb(NEW) - carga - ARRAY['estado', 'estado_desde', 'creado_en', 'arca_autogestion',
                          'avisar_cambio_clave', 'observacion_permisos', 'correccion_partes', 'firmas_ronda']) <> '{}' THEN
    RAISE EXCEPTION 'El broker crea la Ficha en borrador, a su nombre y solo con los datos de la carga';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_alta_broker BEFORE INSERT ON fichas FOR EACH ROW EXECUTE FUNCTION alta_del_broker();

-- Baja: el broker borra solo su borrador (antes quita lo que tiene adentro). Una Ficha enviada no se borra.
CREATE FUNCTION baja_del_broker() RETURNS trigger AS $$
BEGIN
  IF es_broker() THEN
    IF OLD.broker_id IS DISTINCT FROM yo() THEN
      RAISE EXCEPTION 'La Ficha no es de este broker';
    END IF;
    IF OLD.estado <> 'borrador' THEN
      RAISE EXCEPTION 'Una vez enviada, la Ficha no se borra';
    END IF;
  END IF;
  RETURN OLD;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_baja_broker BEFORE DELETE ON fichas FOR EACH ROW EXECUTE FUNCTION baja_del_broker();
CREATE TRIGGER fichas_sin_vaciar BEFORE TRUNCATE ON fichas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Titular y familiares: después del envío, solo con «Datos del titular» o «Grupo familiar» habilitados, y aun así el
-- titular no se quita ni pasa a familiar (es titular si lo es antes o después del cambio). En el borrador el broker
-- carga y quita todo. El nombre, el DNI y el CUIL del titular nunca quedan vacíos ni inválidos (CHECK de arriba).
-- Un integrante no se pasa a otra Ficha.
-- Quitar un familiar se lleva sus respuestas de la DDJJ y desliga sus documentos, que quedan en la Ficha (1.6).
CREATE FUNCTION integrante_del_broker() RETURNS trigger AS $$
DECLARE f fichas; fila integrantes; titular boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN fila := OLD; ELSE fila := NEW; END IF;
  IF NOT es_broker() THEN RETURN fila; END IF;
  IF TG_OP = 'UPDATE' AND NEW.ficha_id IS DISTINCT FROM OLD.ficha_id THEN
    RAISE EXCEPTION 'Un integrante no se pasa a otra Ficha';
  END IF;
  -- Mientras corrige, la Ficha no cambia de estado: el envío espera a que termine y lo que llega después la ve enviada;
  -- dos pedidos suyos van en fila, sin trabarse (1.4). Si la Ficha no se ve (es de otro broker), no se toca
  PERFORM 1 FROM fichas WHERE id = fila.ficha_id FOR NO KEY UPDATE;
  SELECT * INTO f FROM fichas WHERE id = fila.ficha_id;
  IF f.id IS NULL OR f.broker_id IS DISTINCT FROM yo() THEN
    RAISE EXCEPTION 'La Ficha no es de este broker';
  END IF;
  titular := coalesce(OLD.es_titular, false) OR coalesce(NEW.es_titular, false);
  IF f.estado = 'borrador' OR (f.estado = 'observada'
     AND (CASE WHEN titular THEN 'titular' ELSE 'grupo' END) = ANY (f.observacion_permisos)
     AND NOT (TG_OP = 'DELETE' AND titular)
     AND NOT (TG_OP = 'UPDATE' AND NEW.es_titular IS DISTINCT FROM OLD.es_titular)) THEN
    RETURN fila;
  END IF;
  RAISE EXCEPTION 'Auditoría no habilitó este cambio en la Ficha %', f.numero;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER integrante_correccion_broker BEFORE INSERT OR UPDATE OR DELETE ON integrantes
  FOR EACH ROW EXECUTE FUNCTION integrante_del_broker();
CREATE TRIGGER integrantes_sin_vaciar BEFORE TRUNCATE ON integrantes FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- ¿Sigue el integrante en la base? Lo mira como dueña de la tabla: uno que el broker no ve no cuenta como quitado
CREATE FUNCTION integrante_existe(integ uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM integrantes WHERE id = integ) $$;
REVOKE EXECUTE ON FUNCTION integrante_existe(uuid) FROM PUBLIC;   -- la usan los triggers: la ejecuta solo el usuario de la aplicación (1.9)
-- Pre-auditoría de la DDJJ: después del envío, solo con «Pre-auditoría de la DDJJ» habilitada. El broker carga
-- solo sus respuestas (las del afiliado las da él al firmar), y una respuesta no se pasa a otro integrante.
CREATE FUNCTION ddjj_del_broker() RETURNS trigger AS $$
DECLARE f fichas; integ uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN integ := OLD.integrante_id; ELSE integ := NEW.integrante_id; END IF;
  IF es_broker() THEN
    -- Quitar un integrante se lleva sus respuestas, también las del afiliado (integrante_del_broker ya lo controló):
    -- en cascada o en la misma sentencia que lo quita. Si el integrante sigue en la base, pasa por los controles de abajo
    IF TG_OP = 'DELETE' AND NOT integrante_existe(integ) THEN
      RETURN OLD;
    END IF;
    -- Las del afiliado las borra solo la base, al anular las firmas (ficha_ronda_firmas, 1.7): a mano no pasan
    IF TG_OP = 'DELETE' AND OLD.origen = 'afiliado' AND pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.integrante_id IS DISTINCT FROM OLD.integrante_id THEN
      RAISE EXCEPTION 'Una respuesta de la DDJJ no se pasa a otro integrante';
    END IF;
    IF 'afiliado' IN (OLD.origen, NEW.origen) THEN
      RAISE EXCEPTION 'Las respuestas del afiliado las da él al firmar';
    END IF;
    -- Si la Ficha no se ve (es de otro broker), no se toca; mientras corrige, no cambia de estado (como en integrantes)
    PERFORM 1 FROM fichas fi JOIN integrantes i ON i.ficha_id = fi.id WHERE i.id = integ FOR NO KEY UPDATE OF fi;
    SELECT fi.* INTO f FROM fichas fi JOIN integrantes i ON i.ficha_id = fi.id WHERE i.id = integ;
    IF f.id IS NULL OR f.broker_id IS DISTINCT FROM yo() THEN
      RAISE EXCEPTION 'La Ficha no es de este broker';
    END IF;
    IF NOT (f.estado = 'borrador' OR (f.estado = 'observada' AND 'ddjj' = ANY (f.observacion_permisos))) THEN
      RAISE EXCEPTION 'Una vez enviada, el broker corrige la DDJJ solo si Auditoría la habilita al observarla';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ddjj_correccion_broker BEFORE INSERT OR UPDATE OR DELETE ON ddjj_respuestas
  FOR EACH ROW EXECUTE FUNCTION ddjj_del_broker();
CREATE TRIGGER ddjj_sin_vaciar BEFORE TRUNCATE ON ddjj_respuestas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Envío y reenvío: un plan PMO no sale con un aporte per cápita menor al mínimo vigente (ni sin mínimo vigente).
-- En el reenvío de una observada se controla si Auditoría habilitó los datos laborales o si el broker los cambió
-- en esta observación (aunque después le hayan sacado el permiso).
CREATE FUNCTION envio_con_aporte_minimo() RETURNS trigger AS $$
DECLARE minimo numeric;
BEGIN
  IF ((OLD.estado = 'borrador' AND NEW.estado = 'enviada')
      OR (OLD.estado = 'observada' AND NEW.estado NOT IN ('rechazada', 'desistida')
          AND ('laboral' = ANY (OLD.observacion_permisos) OR 'laboral' = ANY (OLD.correccion_partes))))
     AND (SELECT modalidad FROM planes_unidad WHERE id = NEW.plan_unidad_id) IN ('unico', 'pmo') THEN
    minimo := aporte_minimo();   -- 1.3: también con un broker, que no ve la tabla
    IF minimo IS NULL OR NEW.aporte_per_capita IS NULL OR NEW.aporte_per_capita < minimo THEN
      RAISE EXCEPTION 'El aporte per cápita (%) no alcanza el mínimo exigido para el PMO (%)', coalesce(NEW.aporte_per_capita::text, 'sin cargar'), coalesce(minimo::text, 'sin cargar');
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_envio_aporte_minimo BEFORE UPDATE OF estado ON fichas
  FOR EACH ROW WHEN (OLD.estado IS DISTINCT FROM NEW.estado) EXECUTE FUNCTION envio_con_aporte_minimo();
```

Lo que controla la base en estas tablas:
- **Alta** (`ficha_alta_broker`). El broker crea la Ficha a su nombre, en borrador y solo con los datos de la carga. Lo interno arranca vacío, y las fechas y la ronda de firmas (1.7) las pone la base.
- **Baja** (`ficha_baja_broker`). El broker borra solo su borrador, después de quitar lo que tiene adentro. Una Ficha enviada no se borra.
- **Borrador** (`ficha_correccion_broker`). En su borrador el broker carga todo, pero en la fila de la Ficha cambia solo el plan, los datos laborales y las observaciones de la DDJJ.
- **Después del envío** cambia solo lo que la administrativa habilitó al observarla. Con «Pre-auditoría de la DDJJ» habilitada también corrige «Otras declaraciones / Observaciones». El estado lo mueve solo al enviar o reenviar, y en el Estado 4 informa la autogestión, pero no la desmarca. Al reenviarla, si cambió lo firmado, en el mismo cambio anula las firmas (`firmas_ronda`, 1.7).
- **Qué se observa.** Una Ficha en curso, como `observar()` en el núcleo: no un borrador ni una Ficha cerrada (aprobada, rechazada o desistida). Si no, el reenvío del broker la mandaría a Auditoría sin los controles del envío.
- **A Auditoría se llega solo por el envío.** Del borrador se sale solo al enviarlo o al desistir, también para el equipo, y un borrador no se rechaza, como en el núcleo. La base supone que toda Ficha nace en borrador, como la crea la aplicación: una que el equipo cargue ya en otro paso (por ejemplo, al migrar datos) no pasó por los controles del envío.
- **De dónde viene la observación** (`estado_antes_de_observar`). Lo anota la base al observar, y un CHECK lo exige en toda Ficha observada. Una observación del Estado 4 que se reenvía queda en enviada, pero sigue contando como posterior al Médico Auditor: si la observan de nuevo, habilita solo documentos.
- **Cada observación empieza de cero.** Al salir de observada, la base borra el motivo, lo habilitado y lo corregido, como `reenviar()` en el núcleo. Un CHECK lo exige.
- **Fechas.** `enviada_en` (al enviar) y `estado_desde` (el reloj del SLA) los anota la base.
- **Gestión de ARCA** (`arca_iniciada_en`). La base anota cuándo empezó: cuando Administración pide la clave, cuando se informa la autogestión o cuando se cambia o destruye la clave. No se borra, y si Administración vuelve a pedir la clave queda la primera fecha. Con la clave guardada no se informa la autogestión, tampoco desde el equipo: primero Administración destruye la clave (1.5).
- **Integrantes y DDJJ** (`integrante_correccion_broker`, `ddjj_correccion_broker`). Un integrante o una respuesta de la DDJJ no se pasa a otra Ficha. El titular no se quita ni pasa a familiar, aunque esté habilitado el grupo familiar. Las respuestas del afiliado no las carga ni las borra el broker: las borra solo la base, al anular las firmas (1.7). Pero quitar un familiar, con «Grupo familiar» habilitado, se lleva todas sus respuestas (también las que firmó el afiliado) y desliga sus documentos, que quedan en la Ficha (1.6).
- **Mientras corrige.** Los triggers de integrantes, DDJJ, documentos y Clave Fiscal toman la Ficha con `FOR NO KEY UPDATE`. El envío espera a que termine la corrección, y una corrección que llega después ve la Ficha enviada y no pasa. Dos pedidos del mismo broker (dos pestañas, o el mismo «Guardar» mandado dos veces) van en fila, sin trabarse. Para que nadie espere a otro en el orden inverso, todo pedido o proceso que escribe una Ficha o algo que cuelga de ella (integrantes, DDJJ, documentos, lecturas de la IA, Clave Fiscal) empieza tomando la Ficha: `SELECT 1 FROM fichas WHERE id = $1 FOR NO KEY UPDATE` (2.1).
- **Aporte.** No puede ser NaN, que no es menor que ningún mínimo.
- Si la Ficha no es del broker (o no la ve), sus triggers no dejan pasar el cambio. Cuenta como broker toda sesión que no tenga un rol del equipo (1.9).

En la base JSON del servidor, lo que habilita la administrativa vive en la Ficha: `observacion.permisos` (y `permisosPor` y `permisosEn` cuando se cambia después). El aporte mínimo vive en `config.ventas.aporteMinimoPmo`, con `monto`, `actualizadoPor`, `actualizadoEn` y los últimos 20 cambios en `historial`. Las reglas están en [§2.2](#22-máquina-de-estados-condicional).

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
-- Autogestión ⇒ no puede haber clave guardada (y con la clave guardada no se informa la autogestión, 1.4)
CREATE FUNCTION clave_sin_autogestion() RETURNS trigger AS $$
BEGIN
  IF (SELECT arca_autogestion FROM fichas WHERE id = NEW.ficha_id) THEN
    RAISE EXCEPTION 'Con autogestión del afiliado no se guarda Clave Fiscal';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER arca_sin_autogestion BEFORE INSERT OR UPDATE ON arca_claves
  FOR EACH ROW EXECUTE FUNCTION clave_sin_autogestion();
-- ¿Hay clave guardada? Lo pregunta el control de la autogestión (1.4), también con un broker, que no ve las claves
CREATE FUNCTION clave_guardada(ficha uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM arca_claves WHERE ficha_id = ficha) $$;
REVOKE EXECUTE ON FUNCTION clave_guardada(uuid) FROM PUBLIC;   -- la usan los triggers: la ejecuta solo el usuario de la aplicación (1.9)
-- El broker guarda la clave de su Ficha en el Estado 4, a su nombre, y después no la cambia ni la borra:
-- eso es de Administración. Si la Ficha no se ve (es de otro broker), no la guarda.
CREATE FUNCTION clave_del_broker() RETURNS trigger AS $$
DECLARE f fichas;
BEGIN
  IF NOT es_broker() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'La Clave Fiscal guardada no la cambia ni la borra el broker';
  END IF;
  -- Mientras la guarda, la Ficha no sale del Estado 4 ni cambia la autogestión (1.4)
  PERFORM 1 FROM fichas WHERE id = NEW.ficha_id FOR NO KEY UPDATE;
  SELECT * INTO f FROM fichas WHERE id = NEW.ficha_id;
  IF f.id IS NULL OR f.broker_id IS DISTINCT FROM yo() THEN
    RAISE EXCEPTION 'La Ficha no es de este broker';
  END IF;
  IF f.estado <> 'traspaso' THEN
    RAISE EXCEPTION 'El broker guarda la Clave Fiscal en el Estado 4, cuando Administración se la pide';
  END IF;
  NEW.guardada_por := yo();
  NEW.guardada_en  := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER arca_clave_broker BEFORE INSERT OR UPDATE OR DELETE ON arca_claves
  FOR EACH ROW EXECUTE FUNCTION clave_del_broker();
-- Cambiar o destruir la clave (al enviar el QR, o porque no sirvió) no borra que la gestión de ARCA empezó (1.6)
CREATE FUNCTION clave_destruida() RETURNS trigger AS $$
BEGIN
  UPDATE fichas SET arca_iniciada_en = now() WHERE id = OLD.ficha_id AND arca_iniciada_en IS NULL;
  RETURN OLD;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER arca_clave_destruida AFTER UPDATE OR DELETE ON arca_claves
  FOR EACH ROW EXECUTE FUNCTION clave_destruida();
CREATE TRIGGER arca_claves_sin_vaciar BEFORE TRUNCATE ON arca_claves FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
-- Cada consulta queda registrada (quién, cuándo y para qué)
CREATE TABLE arca_consultas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id uuid NOT NULL, usuario_id uuid NOT NULL, motivo text NOT NULL CHECK (length(motivo) >= 5),
  en timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER consultas_sin_vaciar BEFORE TRUNCATE ON arca_consultas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
```

La fila se **borra** al enviar el QR de ARCA: la gestión terminó y la clave ya no hace falta. Ese borrado lo hace solo el servicio y queda en el registro de auditoría.

El broker guarda la clave solo en su Ficha, en el Estado 4 y a su nombre (`arca_clave_broker`), y no la lee, no la cambia ni la borra (1.9). Cambiarla o destruirla anota en la Ficha que la gestión de ARCA empezó (`arca_clave_destruida` escribe `arca_iniciada_en`).

La clave y la autogestión no van juntas, en ningún orden, como en `cargarClave()`. Con la autogestión informada no se guarda clave (`arca_sin_autogestion`). Con la clave guardada no se informa la autogestión (1.4): lo pregunta `clave_guardada`, que corre como dueña de la tabla porque el broker no ve las claves, y que ejecuta solo el usuario de la aplicación (1.9). Si hace falta, Administración destruye la clave y la vuelve a pedir. La tabla no se vacía con `TRUNCATE`.

### 1.6 Documentos: legajo inmutable

```sql
CREATE TABLE documentos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id    uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  integrante_id uuid,             -- de un integrante de la misma Ficha (FK de abajo); si se lo quita, el documento queda
  tipo        text NOT NULL,      -- dni_frente, dni_dorso, dni_familiar, codem, sabana, partida, cdil, cert_negativa,
                                  -- ddjj, consentimiento (videollamada del broker, solo video), otro, comprobante_traspaso,
                                  -- grabacion_auditoria, contrato, ddjj_firmada, formulario_traspaso, qr_arca, evidencia_*
  nombre      text NOT NULL,
  mime        text NOT NULL,
  tamano      bigint NOT NULL,
  sha256      char(64) NOT NULL,  -- huella del archivo; entra al hash de la Ficha
  interno     boolean NOT NULL DEFAULT false,   -- el broker no lo ve (grabación, QR, evidencia)
  permanente  boolean NOT NULL DEFAULT false,   -- legajo: no se borra ni se sobrescribe
  reemplaza_a uuid REFERENCES documentos,       -- versión nueva: se suma, la anterior queda
  subido_por  uuid REFERENCES usuarios,
  subido_en   timestamptz NOT NULL DEFAULT now(),
  storage_key text NOT NULL,      -- objeto en S3 con Object Lock (modo compliance) o archivo 0400
  CHECK (NOT permanente OR integrante_id IS NULL),  -- el legajo es de la Ficha, no de un integrante
  -- El integrante es de la misma Ficha, para todos: al quitarlo, la base desliga solo documentos de esa Ficha
  FOREIGN KEY (integrante_id, ficha_id) REFERENCES integrantes (id, ficha_id) ON DELETE SET NULL (integrante_id)
);

-- Por tipo: audios de la telefónica, contratos, DDJJ, formulario de traspaso, QR y evidencia de firmas son permanentes;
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
CREATE TRIGGER doc_sin_vaciar BEFORE TRUNCATE ON documentos FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Documentos del broker (2.2). En su borrador sube, reemplaza y borra. Después del envío solo suma los que Auditoría
-- habilitó al observar (la versión nueva va en otra fila, con reemplaza_a) y ya no reemplaza ni borra ninguno.
-- Sube solo la documentación de la carga: lo generado y lo interno (grabación, contrato y DDJJ firmados, QR,
-- formulario de traspaso, evidencia) lo agrega el sistema. Quién lo subió y cuándo lo anota la base.
CREATE FUNCTION documento_del_broker() RETURNS trigger AS $$
DECLARE f fichas;
BEGIN
  IF NOT es_broker() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  -- Al quitar un integrante, la base desliga sus documentos (integrante_del_broker ya controló que podía quitarlo)
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 AND NEW.integrante_id IS NULL
     AND (to_jsonb(NEW) - 'integrante_id') = (to_jsonb(OLD) - 'integrante_id')
     AND NOT EXISTS (SELECT 1 FROM integrantes WHERE id = OLD.integrante_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    -- Mientras cambia el borrador, la Ficha no cambia de estado (como en integrantes)
    PERFORM 1 FROM fichas WHERE id = OLD.ficha_id FOR NO KEY UPDATE;
    SELECT * INTO f FROM fichas WHERE id = OLD.ficha_id;
    IF f.id IS NULL OR f.broker_id IS DISTINCT FROM yo() THEN
      RAISE EXCEPTION 'La Ficha no es de este broker';
    END IF;
    IF f.estado <> 'borrador' THEN
      RAISE EXCEPTION 'Una vez enviada, el broker no reemplaza ni borra documentos: la versión nueva se suma, si Auditoría la habilita';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  END IF;
  IF NEW.tipo NOT IN ('dni_frente', 'dni_dorso', 'dni_familiar', 'partida', 'codem', 'sabana', 'cdil', 'cert_negativa',
                      'ddjj', 'consentimiento', 'otro') THEN
    RAISE EXCEPTION 'El broker no sube documentos de tipo %: los agrega el sistema', NEW.tipo;
  END IF;
  NEW.subido_por := yo();
  NEW.subido_en  := now();
  NEW.interno    := false;
  NEW.permanente := false;
  PERFORM 1 FROM fichas WHERE id = NEW.ficha_id FOR NO KEY UPDATE;
  SELECT * INTO f FROM fichas WHERE id = NEW.ficha_id;
  IF f.id IS NULL OR f.broker_id IS DISTINCT FROM yo() THEN
    RAISE EXCEPTION 'La Ficha no es de este broker';
  END IF;
  IF NEW.integrante_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM integrantes WHERE id = NEW.integrante_id AND ficha_id = NEW.ficha_id) THEN
    RAISE EXCEPTION 'El integrante del documento tiene que ser de la misma Ficha';
  END IF;
  -- La versión nueva reemplaza a un documento de la carga del mismo tipo: nunca al legajo ni a lo interno
  IF NEW.reemplaza_a IS NOT NULL AND NOT EXISTS (SELECT 1 FROM documentos WHERE id = NEW.reemplaza_a AND ficha_id = NEW.ficha_id
                                                 AND tipo = NEW.tipo AND NOT permanente AND NOT interno) THEN
    RAISE EXCEPTION 'La versión nueva reemplaza a un documento de la carga, del mismo tipo y de la misma Ficha';
  END IF;
  IF f.estado = 'borrador' OR (TG_OP = 'INSERT' AND f.estado = 'observada' AND
     (CASE WHEN NEW.tipo IN ('dni_frente', 'dni_dorso') THEN 'dni' ELSE 'doc:' || NEW.tipo END) = ANY (f.observacion_permisos)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Una vez enviada, solo se suben los documentos que Auditoría habilita al observarla';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER doc_carga_broker BEFORE INSERT OR UPDATE OR DELETE ON documentos FOR EACH ROW EXECUTE FUNCTION documento_del_broker();

-- Para todos: la versión nueva reemplaza a un documento de la misma Ficha y del mismo tipo, como reemplazar() en el
-- servidor (del DNI, cada cara a la suya)
CREATE FUNCTION version_del_mismo_tipo() RETURNS trigger AS $$
BEGIN
  IF NEW.reemplaza_a IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM documentos WHERE id = NEW.reemplaza_a AND ficha_id = NEW.ficha_id AND tipo = NEW.tipo) THEN
    RAISE EXCEPTION 'La versión nueva reemplaza a un documento de la misma Ficha y del mismo tipo';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER doc_version_mismo_tipo BEFORE INSERT OR UPDATE OF reemplaza_a, ficha_id, tipo ON documentos
  FOR EACH ROW EXECUTE FUNCTION version_del_mismo_tipo();

-- Empezada la gestión de ARCA, una observación habilita solo documentos, aunque la Ficha haya vuelto a firmarse
-- (es observacionPosMedica y arcaIniciada del núcleo). Cuenta lo que no se borra: arca_iniciada_en (la clave
-- pedida, cambiada o destruida, la autogestión informada; 1.4 y 1.5), la clave guardada, y el QR o el formulario
-- de traspaso en el legajo. Se controla al observar y al cambiar lo habilitado, y solo ahí lee la clave y el
-- legajo (nunca con un broker); desde el Estado 4 ya lo frena el CHECK de fichas (1.4). Corre después de
-- ficha_correccion_broker (los triggers van por orden alfabético), que anota de dónde viene la observación.
CREATE FUNCTION observacion_tras_arca() RETURNS trigger AS $$
BEGIN
  IF NEW.estado = 'observada' AND NEW.observacion_permisos && ARRAY['titular', 'grupo', 'laboral', 'ddjj']
     AND (OLD.estado <> 'observada' OR NEW.observacion_permisos IS DISTINCT FROM OLD.observacion_permisos)
     AND NEW.estado_antes_de_observar NOT IN ('traspaso', 'por_aprobar', 'aprobada') THEN
    IF NEW.arca_iniciada_en IS NOT NULL OR EXISTS (SELECT 1 FROM arca_claves WHERE ficha_id = NEW.id)
       OR EXISTS (SELECT 1 FROM documentos WHERE ficha_id = NEW.id AND tipo IN ('qr_arca', 'formulario_traspaso')) THEN
      RAISE EXCEPTION 'Ya empezó la gestión de ARCA de la Ficha %: la observación habilita solo documentos', NEW.numero;
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_observacion_tras_arca BEFORE UPDATE ON fichas FOR EACH ROW EXECUTE FUNCTION observacion_tras_arca();

-- Lectura de la IA (Vision/OCR) por documento: interna (1.9)
CREATE TABLE lecturas_ia (
  documento_id uuid PRIMARY KEY REFERENCES documentos ON DELETE CASCADE,   -- se va con el documento (el legajo no se borra)
  estado       text NOT NULL CHECK (estado IN ('pendiente', 'lista', 'error')),
  datos        jsonb,              -- según el esquema del tipo (DNI: dni, apellido, nombre, nacimiento…)
  leido_en     timestamptz
);
CREATE TRIGGER lecturas_sin_vaciar BEFORE TRUNCATE ON lecturas_ia FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
```

Después del envío, el broker no reemplaza ni borra ningún documento (`doc_carga_broker`): la versión nueva va en otra fila, con `reemplaza_a`, y solo si Auditoría la habilitó. Sube solo los tipos de la carga, y quién lo subió y cuándo lo anota la base.

La versión nueva reemplaza a un documento de la misma Ficha y del mismo tipo, para todos (`doc_version_mismo_tipo`, como `reemplazar()` en el servidor; del DNI, cada cara a la suya). La del broker, además, nunca reemplaza al legajo ni a lo interno.

El integrante de un documento es siempre de la misma Ficha, también para el equipo: la FK va por el integrante y la Ficha juntos (`UNIQUE (id, ficha_id)` en integrantes). Si se quita a un integrante, sus documentos quedan en la Ficha, sin integrante (`ON DELETE SET NULL (integrante_id)`), y eso nunca toca un documento de otra Ficha. Por eso el legajo nunca va atado a un integrante (CHECK): esa desligadura sería cambiar el legajo. Quitar un documento del borrador se lleva su lectura de la IA (`ON DELETE CASCADE`); el legajo no se borra, así que su lectura queda.

`ficha_observacion_tras_arca` hace en la base lo que `observacionPosMedica` y `arcaIniciada` hacen en el núcleo. Si ya empezó la gestión de ARCA (`arca_iniciada_en`, la clave guardada, o el QR o el formulario de traspaso en el legajo), una observación habilita solo documentos, aunque la Ficha haya vuelto a firmarse.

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
  ronda           int  NOT NULL,                     -- la ronda vigente de la Ficha al firmar: la pone la base
  orden           int  NOT NULL,                     -- 1, 2, 3 en su ronda (el Plan Único no tiene firma del afiliado)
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
  UNIQUE (ficha_id, ronda, orden)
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
CREATE TRIGGER firmas_sin_vaciar BEFORE TRUNCATE ON firmas_ficha FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Encadenado, orden por plan, auditora y médico con su rol, override solo del Administrador Principal. Cuenta solo
-- la ronda vigente de la Ficha, que la base le pone a cada firma: después de anular las firmas, la cadena nueva
-- empieza de cero (orden 1, encadenada con '000…0'), como eslabon() en el núcleo.
CREATE FUNCTION validar_firma() RETURNS trigger AS $$
DECLARE
  f fichas; p planes_unidad; ant char(64); n int; esperado tipo_firma; r rol_usuario;
BEGIN
  -- Primero la Ficha: una anulación al mismo tiempo espera a esta firma, o esta firma ya cae en la ronda nueva
  PERFORM 1 FROM fichas WHERE id = NEW.ficha_id FOR NO KEY UPDATE;
  SELECT * INTO f FROM fichas WHERE id = NEW.ficha_id;
  SELECT * INTO p FROM planes_unidad WHERE id = f.plan_unidad_id;
  NEW.ronda := f.firmas_ronda;
  SELECT hash_eslabon INTO ant FROM firmas_ficha WHERE ficha_id = NEW.ficha_id AND ronda = NEW.ronda ORDER BY orden DESC LIMIT 1;
  SELECT count(*) INTO n FROM firmas_ficha WHERE ficha_id = NEW.ficha_id AND ronda = NEW.ronda;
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
    IF f.estado <> 'firma_medico' THEN RAISE EXCEPTION 'El override reemplaza la aprobación del Médico Auditor'; END IF;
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

Las firmas son internas: el broker no las lee ni las escribe, tampoco en sus Fichas (1.9). La firma del afiliado entra por el flujo público, con el rol `sistema`. La tabla no se vacía con `TRUNCATE`.

**Volver a firmar.** Una firma no se borra nunca. Cuando hay que volver a firmar, se anula la cadena entera y empieza otra, como `anularFirmas` en el núcleo. Cada Ficha tiene una ronda vigente (`firmas_ronda`, que empieza en 1). Cada firma lleva su ronda (`firmas_ficha.ronda`): la pone la base, mande lo que mande quien firma. `validar_firma` cuenta y encadena solo las firmas de la ronda vigente. Así, la primera firma de una ronda nueva va en el lugar 1 y encadena con `'000…0'`, como `eslabon()` en el núcleo. Anular es subir la ronda de a una (`UPDATE fichas SET firmas_ronda = firmas_ronda + 1`), con el motivo en `app.detalle`:

```sql
-- Volver a firmar (anularFirmas en el núcleo). Las firmas no se borran: la ronda vigente de la Ficha sube de a una
-- (UPDATE fichas SET firmas_ronda = firmas_ronda + 1) y la cadena nueva empieza de cero. Cada anulación queda anotada
-- con quién (quien_opera, 1.8), cuándo y por qué. La anota solo la base, y no se cambia ni se borra.
CREATE TABLE firmas_anuladas (
  ficha_id   uuid NOT NULL REFERENCES fichas,
  ronda      int  NOT NULL,                          -- la ronda que se anuló
  firmas     int  NOT NULL CHECK (firmas > 0),       -- cuántas firmas tenía
  por_id     uuid NOT NULL REFERENCES usuarios,
  por_nombre text NOT NULL,
  por_rol    text NOT NULL,
  en         timestamptz NOT NULL DEFAULT now(),
  motivo     text NOT NULL CHECK (length(motivo) >= 5),
  PRIMARY KEY (ficha_id, ronda)
);
CREATE TRIGGER anuladas_inmutables BEFORE UPDATE OR DELETE ON firmas_anuladas
  FOR EACH ROW EXECUTE FUNCTION solo_agregar();
CREATE TRIGGER anuladas_solo_la_base BEFORE INSERT ON firmas_anuladas FOR EACH ROW EXECUTE FUNCTION solo_la_base();
CREATE TRIGGER anuladas_sin_vaciar BEFORE TRUNCATE ON firmas_anuladas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Quién anula, como en el núcleo. El broker de la Ficha, solo al reenviarla observada, aunque la cadena tenga
-- override (el servidor lo pide cuando cambió lo firmado: destinoReenvio). La auditora, el Médico Auditor o Dirección,
-- en las etapas de firma y en el Estado 4 («Reiniciar firmas»); si la cadena tiene override, solo Dirección. Y
-- Dirección, al reenviar una observada. Siempre con motivo (app.detalle), y nunca en un borrador ni en una Ficha
-- cerrada. Al anular, la base borra lo que dependía de las firmas: la aclaración y las respuestas del afiliado (lo que
-- declaró queda en la DDJJ firmada del legajo). En el alta, la ronda es 1. Corre como dueña de las tablas: cuenta las
-- firmas también con un broker, que no las lee (1.9).
CREATE FUNCTION ronda_de_firmas() RETURNS trigger AS $$
DECLARE
  r      text := coalesce(current_setting('app.usuario_rol', true), '');
  motivo text := btrim(current_setting('app.detalle', true));
  n int; con_override boolean; q record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.firmas_ronda := 1;
    RETURN NEW;
  END IF;
  IF NEW.firmas_ronda IS NOT DISTINCT FROM OLD.firmas_ronda THEN
    RETURN NEW;
  END IF;
  IF NEW.firmas_ronda IS DISTINCT FROM OLD.firmas_ronda + 1 THEN
    RAISE EXCEPTION 'La ronda de firmas sube de a una: de % a %', OLD.firmas_ronda, OLD.firmas_ronda + 1;
  END IF;
  IF OLD.estado IN ('borrador', 'aprobada', 'rechazada', 'desistida') THEN
    RAISE EXCEPTION 'Las firmas de una Ficha en % no se anulan', OLD.estado;
  END IF;
  -- Se anulan para volver a firmar, como en el núcleo: la Ficha no se cierra en el mismo cambio
  IF NEW.estado IN ('borrador', 'aprobada', 'rechazada', 'desistida') THEN
    RAISE EXCEPTION 'Las firmas se anulan para volver a firmar: la Ficha no pasa a % en el mismo cambio', NEW.estado;
  END IF;
  SELECT count(*), coalesce(bool_or(tipo = 'override'), false) INTO n, con_override
    FROM firmas_ficha WHERE ficha_id = OLD.id AND ronda = OLD.firmas_ronda;
  IF n = 0 THEN
    RAISE EXCEPTION 'La Ficha % no tiene firmas vigentes para anular', OLD.numero;
  END IF;
  IF es_broker() THEN
    -- Que la Ficha es suya ya lo controló ficha_correccion_broker
    IF NOT (OLD.estado = 'observada' AND NEW.estado = 'enviada') THEN
      RAISE EXCEPTION 'El broker anula las firmas solo al reenviar su Ficha observada';
    END IF;
  ELSIF r NOT IN ('auditor', 'medico', 'admin') THEN
    RAISE EXCEPTION 'Las firmas las anulan la auditora, el Médico Auditor o Dirección; el broker, solo al reenviar';
  ELSIF OLD.estado = 'observada' THEN
    IF r <> 'admin' OR NEW.estado = 'observada' THEN
      RAISE EXCEPTION 'De una Ficha observada, las firmas se anulan solo al reenviarla: el broker o Dirección';
    END IF;
  ELSIF OLD.estado NOT IN ('firma_afiliado', 'firma_auditora', 'firma_medico', 'traspaso', 'por_aprobar') THEN
    RAISE EXCEPTION 'Las firmas se reinician en las etapas de firma o en el Estado 4, no en %', OLD.estado;
  ELSIF con_override AND r <> 'admin' THEN
    RAISE EXCEPTION 'La cadena tiene override: las firmas las reinicia solo el Administrador Principal';
  END IF;
  IF motivo IS NULL OR length(motivo) < 5 THEN
    RAISE EXCEPTION 'Anular las firmas lleva un motivo de 5 caracteres o más (app.detalle)';
  END IF;
  SELECT * INTO q FROM quien_opera();
  INSERT INTO firmas_anuladas (ficha_id, ronda, firmas, por_id, por_nombre, por_rol, motivo)
  VALUES (OLD.id, OLD.firmas_ronda, n, q.por_id, q.por_nombre, q.por_rol, motivo);
  NEW.ddjj_aclaracion := NULL;
  DELETE FROM ddjj_respuestas d USING integrantes i
   WHERE i.id = d.integrante_id AND i.ficha_id = OLD.id AND d.origen = 'afiliado';
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
-- Corre después de ficha_correccion_broker (los triggers van por orden alfabético), que ya controló al broker
CREATE TRIGGER ficha_ronda_firmas BEFORE INSERT OR UPDATE ON fichas FOR EACH ROW EXECUTE FUNCTION ronda_de_firmas();
```

Lo que controla la base al anular (`ficha_ronda_firmas`):
- **Quién.** El broker, en su Ficha y solo en el mismo cambio que la reenvía (de observada a enviada). El servidor lo pide cuando cambió lo firmado (`destinoReenvio`), y vale aunque la cadena tenga override, como en el núcleo. Qué más toca el broker al reenviar lo sigue decidiendo `ficha_correccion_broker` (1.4). En las etapas de firma (`firma_afiliado`, `firma_auditora` y `firma_medico`) y en el Estado 4 (`traspaso`, que en la base incluye el pedido de la Clave Fiscal, y `por_aprobar`) anulan la auditora, el Médico Auditor o Dirección, como «Reiniciar firmas». Si la cadena tiene override, solo Dirección. De una Ficha observada, el equipo no anula: solo Dirección, al reenviarla, en el mismo cambio. Ningún otro rol anula: ni Comercial, ni el sistema, ni los roles de otros módulos.
- **Cuándo no.** Nunca en un borrador ni en una Ficha cerrada (aprobada, rechazada o desistida). Tampoco en el mismo cambio que la cierra o la vuelve a borrador: se anula para volver a firmar. Y solo si la ronda vigente tiene al menos una firma. La ronda sube de a una: no salta ni baja.
- **Motivo.** De 5 caracteres o más, en `app.detalle`: el de `destinoReenvio` o el que escribió el equipo.
- **Qué queda anotado.** Cada anulación va a `firmas_anuladas`: la ronda, cuántas firmas tenía, quién, cuándo y el motivo. Quién sale de `usuarios`, con la misma regla que el audit log (`quien_opera`, 1.8). La anota solo la base: no se escribe a mano, no se cambia, no se borra y no se vacía. Es interna: el broker no la lee (1.9). Las firmas anuladas siguen en `firmas_ficha`, con su ronda. El dictamen del médico y el override también son firmas: quedan en la ronda anulada.
- **Qué se borra.** Lo que dependía de las firmas, como en `anularFirmas`: la aclaración de la firma del afiliado (`ddjj_aclaracion`) y sus respuestas en la DDJJ (`origen = 'afiliado'`). Lo que declaró queda en la DDJJ firmada del legajo (`ddjj_firmada`, permanente). Ese borrado lo hace la base: a mano, el broker sigue sin poder borrar respuestas del afiliado (`ddjj_del_broker`, 1.4).
- **Al mismo tiempo.** `validar_firma` toma primero la Ficha (`FOR NO KEY UPDATE`). Una firma y una anulación al mismo tiempo van en fila: la firma que llega después ya cuenta en la ronda nueva.

La base no comprueba la cadena al aprobar: ni que esté completa, ni que verifique. Los hashes del documento los calcula la aplicación, así que eso lo sigue haciendo el servidor (`verificarCadena`, 2.6). También decide el servidor cuándo cambió lo firmado. Por ejemplo, el documento firmado incluye los documentos firmables (`documentoFicha`): una corrección de documentos después del override también rompe la cadena, y el reenvío la anula.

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
CREATE TRIGGER motivos_sin_vaciar BEFORE TRUNCATE ON motivos FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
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
CREATE TRIGGER lista_negra_sin_vaciar BEFORE TRUNCATE ON lista_negra FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- Al pasar a Rechazada, el CUIT y todos los DNIs entran solos a la lista negra. Esta función y la del bloqueo corren
-- como dueñas de la tabla: el usuario de la aplicación no la escribe ni necesita leerla para rechazar o bloquear, y el
-- broker no la lee (1.9)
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
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER ficha_rechazada AFTER UPDATE OF estado ON fichas
  FOR EACH ROW WHEN (NEW.estado = 'rechazada' AND OLD.estado <> 'rechazada') EXECUTE FUNCTION rechazo_a_lista_negra();

-- Bloqueo de nuevas cargas: ningún integrante puede estar en la lista negra
CREATE FUNCTION bloquear_lista_negra() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lista_negra WHERE (tipo = 'dni' AND valor = NEW.dni) OR (tipo = 'cuit' AND valor = NEW.cuit)) THEN
    RAISE EXCEPTION 'Alguno de estos datos no puede afiliarse. Consultá con Auditoría.';  -- mensaje genérico a propósito
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER integrante_no_bloqueado BEFORE INSERT OR UPDATE ON integrantes
  FOR EACH ROW EXECUTE FUNCTION bloquear_lista_negra();

-- Audit log: fecha, hora y usuario de cada cambio de estado (append-only)
CREATE TABLE transiciones (
  id       bigserial PRIMARY KEY,
  ficha_id uuid NOT NULL REFERENCES fichas,
  de       estado_ficha,
  a        estado_ficha NOT NULL,
  por_id   uuid REFERENCES usuarios,                -- NULL: el sistema (la firma pública del afiliado, la IA, los procesos)
  por_nombre text NOT NULL,                         -- el nombre y el rol los pone la base (quien_opera, abajo)
  por_rol  text NOT NULL,
  en       timestamptz NOT NULL DEFAULT now(),
  detalle  text
);
CREATE TRIGGER transiciones_inmutables BEFORE UPDATE OR DELETE ON transiciones
  FOR EACH ROW EXECUTE FUNCTION solo_agregar();
-- Cada paso lo anota registrar_transicion al cambiar el estado: nadie lo agrega a mano (1.3). Corre como dueña de
-- la tabla: el usuario de la aplicación no escribe el audit log
CREATE TRIGGER transiciones_solo_la_base BEFORE INSERT ON transiciones FOR EACH ROW EXECUTE FUNCTION solo_la_base();
CREATE TRIGGER transiciones_sin_vaciar BEFORE TRUNCATE ON transiciones FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
-- Quién opera, para lo que anota la base: el audit log, las firmas anuladas (1.7) y quién liquidó una comisión
-- (1.11). Con usuario, el nombre y el rol salen de usuarios, como quienDe() en el núcleo: el usuario tiene que existir,
-- estar activo y operar con su rol; si no, la sesión no coincide y la base cierra. Sin usuario opera solo 'sistema' (la
-- firma pública del afiliado, la IA y los procesos de fondo), con el nombre que manda el pedido (app.usuario_nombre).
CREATE FUNCTION quien_opera(OUT por_id uuid, OUT por_nombre text, OUT por_rol text) AS $$
DECLARE u usuarios;
BEGIN
  por_id  := nullif(current_setting('app.usuario_id', true), '')::uuid;
  por_rol := coalesce(current_setting('app.usuario_rol', true), '');
  IF por_id IS NULL THEN
    IF por_rol <> 'sistema' THEN
      RAISE EXCEPTION 'Sin usuario en la sesión opera solo el sistema, no %', coalesce(nullif(por_rol, ''), 'un pedido sin rol');
    END IF;
    por_nombre := nullif(btrim(current_setting('app.usuario_nombre', true)), '');
    IF por_nombre IS NULL THEN
      RAISE EXCEPTION 'Falta el nombre de quien opera sin usuario (app.usuario_nombre)';
    END IF;
    RETURN;
  END IF;
  SELECT * INTO u FROM usuarios WHERE id = por_id;
  IF u.id IS NULL OR NOT u.activo THEN
    RAISE EXCEPTION 'El usuario de la sesión no existe o no está activo';
  END IF;
  IF u.rol::text <> por_rol THEN
    RAISE EXCEPTION 'La sesión no coincide: el pedido opera como «%» y el usuario es %', por_rol, u.rol;
  END IF;
  por_nombre := u.nombre;
END $$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION quien_opera() FROM PUBLIC;   -- la llaman funciones de la base que corren como dueñas (1.9)
CREATE FUNCTION registrar_transicion() RETURNS trigger AS $$
DECLARE q record;
BEGIN
  SELECT * INTO q FROM quien_opera();
  NEW.estado_desde := now();
  INSERT INTO transiciones (ficha_id, de, a, por_id, por_nombre, por_rol, detalle)
  VALUES (NEW.id, OLD.estado, NEW.estado, q.por_id, q.por_nombre, q.por_rol, current_setting('app.detalle', true));
  PERFORM pg_notify('ficha_estado', json_build_object('ficha', NEW.id, 'broker', NEW.broker_id, 'estado', NEW.estado)::text);
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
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
-- Con los permisos de quien la consulta: con el usuario de la aplicación, un broker ve solo las suyas (1.9)
CREATE VIEW fichas_demoradas WITH (security_invoker = true) AS
  SELECT f.id, f.numero, f.estado, s.responsable, f.estado_desde + make_interval(hours => s.horas) AS vence
  FROM fichas f JOIN sla_estados s ON s.estado = f.estado
  WHERE now() > f.estado_desde + make_interval(hours => s.horas);
```

`pg_notify('ficha_estado', …)` es el gancho del bot: el proceso de Node escucha con `LISTEN ficha_estado` y publica el aviso en el WebSocket (sección 2.5).

La lista negra y el audit log los escriben triggers que corren como dueños de las tablas (`rechazo_a_lista_negra` y `registrar_transicion`), y `bloquear_lista_negra` la lee igual. Así el usuario de la aplicación no necesita permisos sobre esas tablas para rechazar, bloquear ni cambiar el estado (el de lectura es para las pantallas del equipo), y el broker no lee la lista negra (1.9) ni escribe el audit log: lo anota solo la base (`transiciones_solo_la_base`). Ninguna de las dos se vacía con `TRUNCATE`. `fichas_demoradas` corre con los permisos de quien la consulta: con el usuario de la aplicación, un broker ve solo las suyas.

**Quién queda en el audit log** (`quien_opera`). Lo pone la base, como `quienDe()` en el núcleo. Con usuario en la sesión, el nombre y el rol salen de `usuarios`: el usuario tiene que existir y estar activo, y el rol del pedido (`app.usuario_rol`) tiene que ser el suyo. Si no, la sesión no coincide y el cambio de estado falla. Sin usuario opera solo `sistema` (la firma pública del afiliado, la IA y los procesos de fondo), con el nombre que manda el pedido (`app.usuario_nombre`, obligatorio). Cualquier otro rol sin usuario no cambia un estado. La misma regla anota quién anula las firmas (1.7) y quién liquida una comisión (1.11). El núcleo anota la firma pública del afiliado con el rol `afiliado`; la base, con `sistema`, que es el rol de ese pedido.

### 1.9 Aislamiento en la base (Row Level Security)

El servidor se conecta con un usuario de base que **no es dueño** de las tablas (`app_salud`), así que las políticas se aplican siempre, también a los pedidos de los brokers. Cada transacción empieza con `SET LOCAL app.usuario_id = '<uuid>'` y `SET LOCAL app.usuario_rol = '<rol>'`. Con usuario, el nombre y el rol que quedan anotados (en el audit log, en las firmas anuladas y en quién liquidó una comisión) los pone la base desde `usuarios` (`quien_opera`, 1.8): el usuario tiene que existir, estar activo y operar con su rol. Sin usuario opera solo `sistema`, que manda también `SET LOCAL app.usuario_nombre = '<nombre>'`: sin él, el cambio de estado falla. El detalle de un paso va en `app.detalle`, y anular las firmas lo pide como motivo (1.7). Si el pedido escribe una Ficha o algo que cuelga de ella, después toma la Ficha (1.4).

Los poderes del equipo los dan solo sus roles (`admin`, `comercial`, `auditor` y `medico`) y `sistema`, que usan la firma pública del afiliado, la IA y los procesos de fondo (`es_equipo`). Cualquier otro valor cuenta como broker: vacío, sin definir (una conexión del pool que quedó sin rol), mal escrito o de otro módulo. Y sin usuario no es dueño de ninguna Ficha. Si el código se olvida del rol, la base cierra.

Las políticas deciden qué filas ve y toca el broker. Las columnas internas de su propia Ficha (el pre-dictamen, el dictamen médico, el override) las saca el servidor al armar la respuesta (`fichaParaBroker`, 2.1). Para leer sin pasar por el servidor (un tablero, una exportación) está `rol_broker`, que solo lee las vistas recortadas: con ese rol no se carga ni se envía una Ficha.

```sql
-- Quién opera lo dice cada pedido (SET LOCAL app.usuario_rol y app.usuario_id; sin usuario, el sistema manda también
-- app.usuario_nombre, que va al audit log: quien_opera, 1.8). Los poderes del equipo los dan solo sus roles y 'sistema'
-- (la firma pública del afiliado, la IA y los procesos de fondo). Cualquier otro valor, vacío o sin definir (una
-- conexión del pool que quedó sin rol, un error de tipeo, un rol de otro módulo) cuenta como broker, y sin usuario no
-- es dueño de ninguna Ficha: si el código se equivoca, la base cierra.
CREATE FUNCTION es_equipo() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.usuario_rol', true), '') IN ('admin', 'comercial', 'auditor', 'medico', 'sistema') $$;
CREATE FUNCTION es_broker() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT NOT es_equipo() $$;
CREATE FUNCTION yo() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.usuario_id', true), '')::uuid $$;

-- 1) Políticas: aunque el código se equivoque, un broker no lee ni edita Fichas ajenas, ni lo que cuelga de ellas
ALTER TABLE fichas          ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrantes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE ddjj_respuestas ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos      ENABLE ROW LEVEL SECURITY;
ALTER TABLE arca_claves     ENABLE ROW LEVEL SECURITY;
CREATE POLICY fichas_ver ON fichas FOR SELECT
  USING (NOT es_broker() OR broker_id = yo());
CREATE POLICY fichas_crear ON fichas FOR INSERT
  WITH CHECK (NOT es_broker() OR (broker_id = yo() AND estado = 'borrador'));
CREATE POLICY fichas_editar ON fichas FOR UPDATE              -- qué pasos y qué columnas: ficha_correccion_broker (1.4)
  USING (NOT es_broker() OR (broker_id = yo() AND estado IN ('borrador', 'observada', 'traspaso')))
  -- y la deja en uno de esos estados, o en 'enviada' al enviarla o reenviarla
  WITH CHECK (NOT es_broker() OR (broker_id = yo() AND estado IN ('borrador', 'enviada', 'observada', 'traspaso')));
CREATE POLICY fichas_borrar ON fichas FOR DELETE              -- el broker, solo su borrador (ficha_baja_broker, 1.4)
  USING (NOT es_broker() OR (broker_id = yo() AND estado = 'borrador'));
CREATE POLICY integrantes_ver ON integrantes FOR ALL
  USING (NOT es_broker() OR EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo()));
CREATE POLICY ddjj_ver ON ddjj_respuestas FOR ALL
  USING (NOT es_broker() OR EXISTS (SELECT 1 FROM integrantes i JOIN fichas f ON f.id = i.ficha_id
                                    WHERE i.id = integrante_id AND f.broker_id = yo()));
CREATE POLICY documentos_ver ON documentos FOR ALL
  USING (NOT es_broker() OR (NOT interno AND EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo())));
-- La Clave Fiscal: el broker la guarda en su Ficha (y clave_del_broker, 1.5, controla el resto), pero no la lee
CREATE POLICY claves_internas ON arca_claves FOR ALL
  USING (NOT es_broker());
CREATE POLICY claves_del_broker ON arca_claves FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo()));
-- Lo interno no lo ve: la lista negra, las firmas y su evidencia, las firmas anuladas, las lecturas de la IA, quién
-- cambió el aporte mínimo y las consultas de la clave. Los controles que los leen corren como dueños de las tablas
-- (bloquear_lista_negra, aporte_minimo, clave_guardada, ronda_de_firmas). Del audit log ve solo el de sus Fichas (el
-- servidor le muestra el paso y la hora).
ALTER TABLE lista_negra             ENABLE ROW LEVEL SECURITY;
ALTER TABLE firmas_ficha            ENABLE ROW LEVEL SECURITY;
ALTER TABLE firmas_anuladas         ENABLE ROW LEVEL SECURITY;
ALTER TABLE lecturas_ia             ENABLE ROW LEVEL SECURITY;
ALTER TABLE parametros_ventas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE aporte_minimo_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE arca_consultas          ENABLE ROW LEVEL SECURITY;
ALTER TABLE transiciones            ENABLE ROW LEVEL SECURITY;
CREATE POLICY lista_negra_interna ON lista_negra             USING (NOT es_broker());
CREATE POLICY firmas_internas     ON firmas_ficha            USING (NOT es_broker());
CREATE POLICY anuladas_internas   ON firmas_anuladas         USING (NOT es_broker());
CREATE POLICY lecturas_internas   ON lecturas_ia             USING (NOT es_broker());
CREATE POLICY parametros_internos ON parametros_ventas       USING (NOT es_broker());
CREATE POLICY historial_interno   ON aporte_minimo_historial USING (NOT es_broker());
CREATE POLICY consultas_internas  ON arca_consultas          USING (NOT es_broker());
CREATE POLICY transiciones_ver ON transiciones FOR SELECT     -- las escribe solo registrar_transicion (1.8)
  USING (NOT es_broker() OR EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo()));

-- 2) El rol del broker no toca las tablas internas: lee solo vistas recortadas.
--    Las vistas corren con los permisos de su dueño, por eso el filtro por broker va adentro.
CREATE ROLE rol_broker NOLOGIN;
REVOKE ALL ON fichas, integrantes, ddjj_respuestas, documentos, lecturas_ia, firmas_ficha, firmas_anuladas, lista_negra,
  arca_claves FROM rol_broker;

CREATE VIEW fichas_broker WITH (security_barrier) AS          -- sin pre-dictamen, override ni dictamen médico
  SELECT id, numero, plan_unidad_id, estado, estado_desde, arca_autogestion, observacion_motivo_id,
         observacion_comentario, observacion_permisos, rechazo_motivo_id, rechazo_comentario, creado_en
  FROM fichas WHERE broker_id = yo();
CREATE VIEW documentos_broker WITH (security_barrier) AS      -- sin grabación, QR ni evidencia de firmas
  SELECT d.id, d.ficha_id, d.tipo, d.nombre, d.mime, d.tamano, d.subido_en
  FROM documentos d JOIN fichas f ON f.id = d.ficha_id
  WHERE f.broker_id = yo() AND NOT d.interno;
GRANT SELECT ON fichas_broker, documentos_broker, aporte_minimo_vigente TO rol_broker;

-- 3) Lo que anotan el equipo y la base, el broker no lo escribe nunca, ni en sus Fichas. Vale también sin las
--    políticas (el dueño de las tablas con app.usuario_rol de broker). Pasa lo que hacen los triggers de la base
--    (pg_trigger_depth() > 1), como el borrado en cascada de la lectura de un documento que quitó de su borrador.
--    Los argumentos son roles de otros módulos que también escriben la tabla (Contable, que liquida las comisiones, 1.11).
CREATE FUNCTION nada_del_broker() RETURNS trigger AS $$
BEGIN
  IF es_broker() AND pg_trigger_depth() < 2
     AND NOT coalesce(current_setting('app.usuario_rol', true) = ANY (TG_ARGV), false) THEN
    RAISE EXCEPTION 'El broker no escribe en %: lo anotan el equipo y la base', TG_TABLE_NAME;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER lista_negra_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON lista_negra
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER firmas_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON firmas_ficha
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER lecturas_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON lecturas_ia
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER consultas_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON arca_consultas
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
```

`fichas_editar` controla también cómo queda la fila (`WITH CHECK`): el broker la deja en borrador, observada o traspaso, o en enviada cuando la envía o la reenvía. La DDJJ se aísla por la Ficha de su integrante (`ddjj_ver`). La Clave Fiscal, el broker la guarda en su Ficha, pero no la lee (`claves_internas` y `claves_del_broker`).

Lo interno el broker no lo lee: la lista negra, las firmas, las firmas anuladas, las lecturas de la IA, el aporte mínimo y su historial (ve el monto en `aporte_minimo_vigente`), las consultas de la clave y el audit log de las Fichas ajenas. Tampoco lo escribe, ni en sus Fichas (`nada_del_broker`, o `solo_la_base` en lo que anota la base), y eso vale también sin las políticas, con el dueño de las tablas. Los controles que necesitan leerlo corren como dueños de las tablas (`bloquear_lista_negra`, `aporte_minimo`, `clave_guardada`, `ronda_de_firmas`). Así, al usuario de la aplicación le alcanzan los permisos de las pantallas, más el de ejecutar las funciones que llaman sus triggers: `GRANT EXECUTE ON FUNCTION aporte_minimo(), clave_guardada(uuid), integrante_existe(uuid) TO app_salud`. A los demás la base se lo saca (`REVOKE EXECUTE … FROM PUBLIC`): con `rol_broker` no se pregunta si una Ficha ajena tiene Clave Fiscal o si existe un integrante de otro broker. `quien_opera` no necesita ese permiso: la llaman solo funciones que corren como dueñas.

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
  sala_id  text NOT NULL REFERENCES salas_chat,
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
-- Los grupos los crea y edita solo el Administrador Principal: lo controla la API (en la base, solo los permisos de la
-- tabla). Ninguna sala se elimina, para nadie (tampoco Dirección ni el dueño de las tablas): un grupo de trabajo, un
-- chat directo o el canal de un broker quedan con todo su historial. Tampoco cambian de identificador, de tipo ni de
-- broker, así el canal de un broker no pasa a otro. El borrado frena por sentencia, como chat_inmutable (abajo).
CREATE FUNCTION salas_permanentes() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las salas del chat no se eliminan: el historial queda completo';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tipo <> OLD.tipo OR NEW.broker_id IS DISTINCT FROM OLD.broker_id THEN
    RAISE EXCEPTION 'Una sala del chat no cambia de identificador, de tipo ni de broker';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER salas_sin_eliminar BEFORE DELETE   ON salas_chat FOR EACH STATEMENT EXECUTE FUNCTION salas_permanentes();
CREATE TRIGGER salas_estables     BEFORE UPDATE   ON salas_chat FOR EACH ROW       EXECUTE FUNCTION salas_permanentes();
CREATE TRIGGER salas_sin_vaciar   BEFORE TRUNCATE ON salas_chat FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

CREATE TABLE mensajes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sala_id   text NOT NULL REFERENCES salas_chat,
  seq       bigint NOT NULL,
  autor_id  uuid REFERENCES usuarios,                -- NULL: el bot de Fichas
  tipo      text NOT NULL CHECK (tipo IN ('texto', 'archivo', 'imagen', 'voz', 'sistema', 'bot')),
  texto     text,
  adjunto   jsonb,                                   -- {id, nombre, mime, tamano, sha256, duracion}
  ficha     jsonb,                                   -- solo 'bot': {fichaId, numero, afiliado, cuit, estado:{id,etiqueta,color}, motivo, comentario}
  creado_en timestamptz NOT NULL DEFAULT now(),      -- lo pone la base (chat_inmutable, abajo)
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
-- Del chat participa todo el personal. Un broker (o una sesión sin un rol del personal) lee solo su canal y escribe
-- ahí a su nombre (nunca como el bot ni como el sistema); de los integrantes ve su fila. Los mensajes no se editan ni
-- se borran, para nadie (chat_inmutable, abajo)
CREATE FUNCTION es_personal() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.usuario_rol', true), '') IN ('admin', 'comercial', 'auditor', 'medico', 'contable',
         'rrhh', 'prestaciones', 'legales', 'telemedico', 'consulta', 'sistema') $$;
ALTER TABLE mensajes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE sala_miembros ENABLE ROW LEVEL SECURITY;
CREATE POLICY mensajes_ver ON mensajes FOR SELECT
  USING (es_personal() OR EXISTS (SELECT 1 FROM salas_chat s WHERE s.id = sala_id AND s.broker_id = yo()));
CREATE POLICY mensajes_escribir ON mensajes FOR INSERT
  WITH CHECK (es_personal() OR (autor_id = yo() AND tipo NOT IN ('bot', 'sistema')
              AND EXISTS (SELECT 1 FROM salas_chat s WHERE s.id = sala_id AND s.broker_id = yo())));
CREATE POLICY miembros_propios ON sala_miembros USING (es_personal() OR usuario_id = yo());
CREATE TRIGGER mensajes_sin_vaciar BEFORE TRUNCATE ON mensajes      FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
CREATE TRIGGER miembros_sin_vaciar BEFORE TRUNCATE ON sala_miembros FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();

-- El chat es inmutable, como en el servidor: ningún mensaje se edita ni se borra, para nadie (su autor, el equipo,
-- el bot ni el dueño de las tablas). Frena por sentencia, así falla también cuando las políticas no dejan ver ninguna
-- fila (por eso no hay políticas de UPDATE ni de DELETE). La fecha la pone la base, mande lo que mande quien escribe.
CREATE FUNCTION chat_inmutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.creado_en := now();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Los mensajes del chat no se editan ni se borran';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER mensajes_con_fecha  BEFORE INSERT ON mensajes FOR EACH ROW EXECUTE FUNCTION chat_inmutable();
CREATE TRIGGER mensajes_inmutables BEFORE UPDATE OR DELETE ON mensajes FOR EACH STATEMENT EXECUTE FUNCTION chat_inmutable();
```

Las políticas del chat repiten `accesible()` (2.1) con el usuario de la aplicación. Un broker lee solo su canal y escribe ahí a su nombre, nunca como el bot ni como el sistema. Del chat participa todo el personal (`es_personal`): ahí cuentan también los roles de los otros módulos.

**El chat es inmutable** (`chat_inmutable`), como en el servidor. Vale para todos: el autor, el equipo, el bot y el dueño de las tablas.
- **Al escribir.** La fecha la pone la base (`creado_en`), mande lo que mande quien escribe.
- **Sin edición ni borrado.** Ningún mensaje se edita ni se borra, tampoco el propio recién escrito: el `UPDATE` y el `DELETE` fallan siempre (`mensajes_inmutables`). Frenan por sentencia, también cuando las políticas no dejan ver ninguna fila. Por eso no hay políticas de `UPDATE` ni de `DELETE`.
- **El historial queda completo.** La tabla de mensajes no se vacía (`mensajes_sin_vaciar`).

**Las salas son permanentes** (`salas_permanentes`), como en el servidor, donde ningún grupo se elimina.
- **Sin borrado.** Ninguna sala se borra, para nadie: ni un grupo de trabajo vacío, ni un chat directo, ni el canal de un broker. Tampoco Dirección ni el dueño de las tablas. El `DELETE` frena por sentencia (`salas_sin_eliminar`) y la tabla no se vacía (`salas_sin_vaciar`).
- **Sin cambio de dueño.** Una sala no cambia de identificador, de tipo ni de broker (`salas_estables`): el canal de un broker nunca pasa a otro ni se vuelve un grupo. El nombre de un grupo y su contador de mensajes sí cambian.
- **Grupos eliminados antes de este cambio.** En el servidor siguen guardados en `eliminados/`, con todo su historial.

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
  ficha_numero text NOT NULL,                                   -- el número y la modalidad de la Ficha: los copia
  modalidad    text NOT NULL,                                   -- la base al crear la comisión (abajo)
  periodo      char(7) NOT NULL DEFAULT to_char(now() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM')
               CHECK (periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'),   -- el mes del alta, como comisionDe en el núcleo
  broker_id uuid NOT NULL REFERENCES usuarios,
  capitas int NOT NULL, base numeric(12,2) NOT NULL, monto numeric(12,2) NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente'                     -- cola de liquidación (abajo)
         CHECK (estado IN ('pendiente', 'liquidada', 'pagada')),
  liquidada_en  timestamptz,                                    -- cuándo y quién la liquidó: los anota la base
  liquidada_por uuid REFERENCES usuarios
);
-- El número de la Ficha y su modalidad los copia la base al crear la comisión, y no se cambian: Contable trabaja la
-- cola sin leer las Fichas, que no ve (1.9)
CREATE FUNCTION comision_de_la_ficha() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.ficha_id IS DISTINCT FROM OLD.ficha_id THEN
    SELECT f.numero, p.modalidad INTO NEW.ficha_numero, NEW.modalidad
      FROM fichas f JOIN planes_unidad p ON p.id = f.plan_unidad_id WHERE f.id = NEW.ficha_id;
  ELSE
    NEW.ficha_numero := OLD.ficha_numero;
    NEW.modalidad    := OLD.modalidad;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER comisiones_con_la_ficha BEFORE INSERT OR UPDATE ON comisiones
  FOR EACH ROW EXECUTE FUNCTION comision_de_la_ficha();
-- La comisión la crea la aprobación de la Ficha (el consumidor 'comisiones' de ficha.aprobada, que corre como
-- 'sistema'): una por Ficha, y solo si está aprobada. La pantalla de Comisiones solo liquida: Contable y Dirección
-- pasan el estado de a un paso, de pendiente a liquidada y de liquidada a pagada, y la base anota cuándo y quién la
-- liquidó (quien_opera, 1.8). Nada más cambia (el número y la modalidad los mantiene comision_de_la_ficha), y no se
-- borra. Corre después de comisiones_con_la_ficha y de comisiones_sin_broker (los triggers van por orden alfabético).
CREATE FUNCTION validar_comision() RETURNS trigger AS $$
DECLARE r text := coalesce(current_setting('app.usuario_rol', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las comisiones no se borran';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF r <> 'sistema' THEN
      RAISE EXCEPTION 'Las comisiones las crea la aprobación de la Ficha (el sistema), no %', coalesce(nullif(r, ''), 'un pedido sin rol');
    END IF;
    -- Primero la Ficha: si alguien la está cambiando de estado, espera y la ve como queda
    PERFORM 1 FROM fichas WHERE id = NEW.ficha_id AND estado = 'aprobada' FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La comisión es de una Ficha aprobada';
    END IF;
    NEW.estado        := 'pendiente';
    NEW.liquidada_en  := NULL;
    NEW.liquidada_por := NULL;
    RETURN NEW;
  END IF;
  IF r NOT IN ('contable', 'admin') THEN
    RAISE EXCEPTION 'Las comisiones las liquidan solo Contable y Dirección';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['estado', 'liquidada_en', 'liquidada_por'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['estado', 'liquidada_en', 'liquidada_por']) THEN
    RAISE EXCEPTION 'De una comisión cambia solo el estado';
  END IF;
  IF NEW.estado = OLD.estado OR (OLD.estado = 'liquidada' AND NEW.estado = 'pagada') THEN
    NEW.liquidada_en  := OLD.liquidada_en;
    NEW.liquidada_por := OLD.liquidada_por;
  ELSIF OLD.estado = 'pendiente' AND NEW.estado = 'liquidada' THEN
    NEW.liquidada_en  := now();
    NEW.liquidada_por := (SELECT q.por_id FROM quien_opera() q);
  ELSE
    RAISE EXCEPTION 'La comisión avanza de a un paso, de pendiente a liquidada y a pagada: no de % a %', OLD.estado, NEW.estado;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
CREATE TRIGGER comisiones_validas BEFORE INSERT OR UPDATE OR DELETE ON comisiones
  FOR EACH ROW EXECUTE FUNCTION validar_comision();
-- Es interno: el broker no lo escribe (ni con el dueño de las tablas) y ve solo sus comisiones. La cola la liquidan
-- Contable (finanzas) y Dirección, y Consulta la lee, sin cambiarla (como en el núcleo)
ALTER TABLE envios           ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventos          ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventos_entregas ENABLE ROW LEVEL SECURITY;
ALTER TABLE comisiones       ENABLE ROW LEVEL SECURITY;
CREATE POLICY envios_internos   ON envios           USING (NOT es_broker());
CREATE POLICY eventos_internos  ON eventos          USING (NOT es_broker());
CREATE POLICY entregas_internas ON eventos_entregas USING (NOT es_broker());
CREATE POLICY comisiones_ver    ON comisiones
  USING (NOT es_broker() OR current_setting('app.usuario_rol', true) = 'contable' OR broker_id = yo());
CREATE POLICY comisiones_consulta ON comisiones FOR SELECT
  USING (current_setting('app.usuario_rol', true) = 'consulta');
CREATE TRIGGER envios_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON envios
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER eventos_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON eventos
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER entregas_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON eventos_entregas
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker();
CREATE TRIGGER comisiones_sin_broker BEFORE INSERT OR UPDATE OR DELETE ON comisiones
  FOR EACH ROW EXECUTE FUNCTION nada_del_broker('contable');
CREATE TRIGGER envios_sin_vaciar     BEFORE TRUNCATE ON envios           FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
CREATE TRIGGER eventos_sin_vaciar    BEFORE TRUNCATE ON eventos          FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
CREATE TRIGGER entregas_sin_vaciar   BEFORE TRUNCATE ON eventos_entregas FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
CREATE TRIGGER comisiones_sin_vaciar BEFORE TRUNCATE ON comisiones       FOR EACH STATEMENT EXECUTE FUNCTION sin_vaciar();
```

Envíos, eventos y comisiones son internos. El broker no los escribe, ni con el dueño de las tablas, y de las comisiones ve solo las suyas. La cola de liquidación la leen el equipo y Contable (`contable`), y Consulta la lee sin cambiarla, como en el núcleo. Cada comisión lleva el número de la Ficha, su modalidad y el período, como `comisionDe`: el número y la modalidad los copia la base de la Ficha (`comisiones_con_la_ficha`), así Contable trabaja la cola sin leer las Fichas, que no ve (1.9).

Lo que controla la base en la cola (`comisiones_validas`):
- **Crear.** La comisión la crea la aprobación de la Ficha: el consumidor `comisiones` de `ficha.aprobada`, que corre como `sistema`. Solo para una Ficha aprobada, y una por Ficha. Nace pendiente y sin liquidar, mande lo que mande el pedido. Nadie más la crea: ni Contable, ni Comercial, ni Dirección.
- **Liquidar.** La pantalla de Comisiones solo liquida. Contable y Dirección pasan el estado de a un paso: de `pendiente` a `liquidada`, y de `liquidada` a `pagada`. No vuelve atrás ni salta un paso. Al liquidar, la base anota cuándo y quién (`liquidada_en` y `liquidada_por`, con la regla del audit log, 1.8). Ninguna otra columna cambia.
- **Borrar.** Nadie: una comisión no se borra.

El estado inicial se llama `pendiente` en la base y `a_liquidar` en la aplicación. `pagada` todavía no la pone ningún código de la aplicación.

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

**Con la base SQL** (1.9), cada pedido es una transacción que empieza con los `SET LOCAL` de quién opera. Si escribe una Ficha o algo que cuelga de ella (integrantes, DDJJ, documentos, lecturas de la IA, Clave Fiscal), después toma la Ficha: `SELECT 1 FROM fichas WHERE id = $1 FOR NO KEY UPDATE`. Así los pedidos sobre una misma Ficha van en fila, y nadie espera a otro en el orden inverso: dos pestañas del broker, el mismo «Guardar» mandado dos veces, o la IA que anota una lectura mientras el broker borra ese documento (1.4).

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
    if (!m.traspaso) return 'por_aprobar';            // el Directo salta la Clave Fiscal y el QR
    const arca = estadoArca(f);                       // si se volvió a firmar en el Estado 4, ARCA sigue donde estaba
    return arca === 'finalizada' ? 'por_aprobar' : arca === 'solicitada' ? 'clave_fiscal' : 'traspaso';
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
function observar(db, f, quien, { motivoId, comentario = '', permisos = [] }) {
  const m = resolverMotivo(db, 'observada', motivoId);          // solo del desplegable
  // permisos: lo que la administrativa habilita al broker para corregir (sin permisos, no toca nada)
  f.observacion = { motivoId: m.id, motivo: m.texto, comentario: comentario.trim(), permisos: normalizarPermisos(f, permisos), por: quienDe(quien), en: ahora };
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

**Qué corrige el broker.** El broker edita la Ficha solo mientras es un borrador. Una vez enviada no cambia nada, salvo lo que Auditoría le habilite al observarla. Al observar, la administrativa tilda qué puede corregir:
- **Datos:** «Datos del titular», «Grupo familiar», «Datos laborales y aporte» (solo en planes con aportes) y «Pre-auditoría de la DDJJ de salud».
- **Documentos:** «DNI del titular (fotos de frente y dorso)» y cada documento de la Ficha: CODEM, sábana, partidas, CDIL, certificación negativa, DNI de los familiares, videollamada, DDJJ en papel y otro.

El motivo sugiere qué tildar (`PERMISOS_SUGERIDOS`): «El DNI no coincide con los datos cargados» marca el titular y el DNI; «Los aportes declarados no coinciden con la sábana», los datos laborales y la sábana. Igual decide la administrativa. Habilitar el grupo familiar suma su DDJJ, las partidas y el DNI de los familiares (`ARRASTRA_GRUPO`). Si no tilda nada, el broker solo puede reenviarla. La unidad, el plan y el medio de pago no se cambian nunca después del envío.

Si la observación es posterior a la aprobación médica (la Ficha estaba en el Estado 4: traspaso, Clave Fiscal o por aprobar), solo se habilitan documentos: los datos ya los firmaron la auditora y el Médico Auditor (o el override) y ya empezó la gestión de ARCA (`observacionPosMedica`). Lo mismo si la gestión de ARCA ya empezó aunque la Ficha esté en otra etapa: se pidió la Clave Fiscal, se generó o presentó el formulario de traspaso (lleva impresos los datos: `traspasoIniciado`) o se envió el QR, por ejemplo cuando vuelve a firmarse por un documento nuevo (`arcaIniciada`). El QR salió con esos datos. Al terminar de firmar de nuevo, la Ficha retoma ARCA donde estaba: si la Clave Fiscal estaba pedida y sin cargar, vuelve a esperar al broker (`clave_fiscal`); si el QR ya salió, sigue al cierre. La pantalla de la administrativa lo explica en lugar de ofrecer las secciones de datos, `normalizarPermisos` las descarta aunque lleguen en un pedido armado a mano y `brokerPuedeCorregir` las rechaza aunque un permiso viejo las nombre.

```js
function brokerPuedeCorregir(f, parte) {          // 'titular', 'grupo', 'laboral', 'ddjj', 'dni' o 'doc:<tipo>'
  if (f.estado === 'borrador') return true;
  if (f.estado !== 'observada' || parte === 'unidad') return false;
  if (SECCIONES_DATOS.includes(parte) && observacionPosMedica(f)) return false;   // Estado 4 o ARCA empezada: solo documentos
  return permisosObservacion(f).includes(parte);
}
```

El servidor no confía en la pantalla:
- `PUT /api/fichas/<id>` pasa por `fusionarCorreccion`. Deja la unidad, el plan y el medio de pago como estaban y repone cada sección no habilitada: aunque un pedido armado a mano mande otros valores, solo cambia lo habilitado. Si no hay ningún dato habilitado, responde 409.
- La pantalla dice qué sección guarda (`seccion`). Si Auditoría la deshabilitó mientras el broker la editaba, responde 409 con «Auditoría cambió lo que podés corregir: … ya no está habilitada. Lo que cambiaste ahí no se guardó.» (`seccionYaNoHabilitada`) y la pantalla cierra la sección. Si la sincronización trae el cambio antes de que guarde, la sección se cierra sola con el mismo aviso.
- En una Ficha observada, el nombre y el apellido del titular no pueden quedar vacíos, y el DNI y el CUIL/CUIT tienen que ser válidos y corresponderse (`problemaIdentidadTitular`).
- Los documentos y las fotos del DNI se suben solo si están habilitados (`brokerPuedeSubir`). Si no, responde 409: «Una vez enviada, solo se suben los documentos que Auditoría habilita al observarla.».
- Al reenviar, `validarEnvio` controla lo habilitado y también lo que el broker cambió en esa observación (`correccion.partes`, que anota `marcarCorreccion` sección por sección), aunque después la administrativa le saque el permiso: por ejemplo, un aporte que bajó del mínimo no se reenvía. Si cambió el grupo familiar, también cuentan su DDJJ, las partidas y el DNI de los familiares (`partesCambiadas`), y destildar «DDJJ completa» cuenta como un cambio de la DDJJ. Una corrección registrada antes de este detalle cuenta como si hubiera cambiado todos los datos (`partesDeCorreccion`). Un DNI de familiar repetido con el del titular cuenta si está habilitado cualquiera de las dos secciones.
- El broker recibe qué secciones cambió (sin quién ni cuándo), así su pantalla frena el envío igual que el servidor. Al tildar, la administrativa ve «El broker ya cambió: …».
- Corregir datos la devuelve al Estado 1 y anula las firmas, como antes (`destinoReenvio`). Si se vuelve a firmar después de enviado el QR de ARCA (por un documento nuevo tras una observación del Estado 4), al terminar las firmas pasa directo al cierre: la gestión de ARCA ya terminó (`siguiente`).

Mientras la Ficha sigue observada, la administrativa puede cambiar lo habilitado con «Cambiar lo que puede corregir» (`POST /api/fichas/<id>/permisos`, Auditoría o el Médico Auditor). Cada cambio queda en el historial como «Correcciones habilitadas», con su nombre; el broker lo ve a nombre de «Equipo Comercial». Con el servidor, la pantalla del broker toma el cambio sola con la sincronización general (cada 20 segundos consulta si hubo cambios y recarga solo si los hubo), así que el lápiz aparece sin recargar y sin perder lo que el broker está escribiendo. Si la pantalla se vuelve a dibujar mientras escribe, primero se guarda lo escrito, como si hubiera salido del campo, y el cursor queda donde estaba (`confirmarLoEscrito`, solo en la vista de Fichas: `confirmaLoEscrito`). Y si llega un cambio mientras la pantalla se está dibujando, se vuelve a dibujar después (`pintar`). Las dos cosas están en `js/app.js`.

**Aporte mínimo PMO.** Los planes PMO exigen un aporte per cápita mínimo: el Plan Único de Care Salud y el PMO de Celius y de MyC (`esPmo`). Por defecto es $ 17.000 (`APORTE_MINIMO_PMO`). Con un aporte menor, `problemasEnvio` suma el problema y la Ficha no se envía como PMO. En una Ficha nueva o en carga de Care, la alerta sugiere pasarla al Génesis Híbrido o al Génesis Directo. En una ya enviada no, porque el plan no se cambia. El valor lo cambian solo Comercial y ventas y Dirección (`ajustaAporteMinimo`) con `PUT /api/fichas/aporte-minimo`, y queda quién y cuándo. El monto se escribe como «17.000» (`leerPesos`), se redondea al peso y tiene que estar entre $ 1.000 y $ 10.000.000 (`validarAporteMinimo`). Guardar el mismo monto no es un cambio: responde `sinCambios` y no queda en el historial. Lo decide el servidor: la ventana envía siempre el monto, porque lo que muestra la pantalla puede estar viejo si otra persona lo cambió mientras tanto. La operación genérica de configuración (`op: 'config'`) no lo pisa: el servidor conserva el valor guardado.

El monto se escribe como se lee: `leerPesos` entiende «17.000», «$ 17.000» y «17.000,50», y `validarAporteMinimo` lo acepta entre $ 1.000 y $ 10.000.000 (menos de $ 1.000 es casi seguro un error de tipeo, como 17 en lugar de 17.000). La ventana del ajuste muestra cómo queda el monto mientras se escribe y, si no sirve, avisa y no se cierra. El broker recibe solo el monto, ni quién lo cambió ni el historial: así lo devuelven `GET /api/fichas/aporte-minimo` y los datos generales (`configParaBroker`).

**Obra social actual (padrón RNAS).** En «Datos laborales», la obra social de origen del titular ya no se tipea: se elige del padrón RNAS de la Superintendencia (el ex RNOS; Res. SSS 232/2024). La Ficha guarda `laboral.rnas_codigo` (6 dígitos), `rnas_sigla` y `rnas_nombre`, más `rnas_tipo`: `rnas`, `fuera` (provincial o de régimen propio, como IOMA o PAMI, sin código RNAS) o `particular` (sin obra social). El servidor no confía en lo que manda la pantalla: busca el código en el catálogo y guarda la sigla y el nombre oficiales (`SALUD.rnas.seleccion`); un código que no está en el padrón responde 400. Es obligatoria en los planes con traspaso de aportes (Plan Único y Génesis Híbrido de Care Salud, PMO de Celius y de MyC), y ahí tiene que estar en el RNAS: las provinciales y «Sin obra social / Particular» no traspasan aportes (`problemaObraSocial`, en la parte `laboral`). En el Génesis Directo es opcional, también «Sin obra social / Particular». Una Ficha anterior al buscador muestra el texto que se cargó (`obraSocialDe`, tipo `texto`); para enviarla en un plan con traspaso, hay que elegirla del padrón. El cruce con el CODEM compara el código RNAS cuando el CODEM lo trae y, si no, el nombre (alerta `OBRA_SOCIAL`).

El catálogo está en `js/core/rnasCatalog.js`: `obrasSociales` (código, sigla y nombre oficial) y, aparte, `fueraDelRnas` (provinciales y regímenes propios, sin código). El buscador (`SALUD.rnas.buscar`) encuentra por código (también con guiones, como «1-2620-5»), por sigla o por cualquier palabra del nombre, sin distinguir mayúsculas ni tildes, y muestra cada resultado como «Código RNAS · Sigla — Nombre completo». Para cargar el padrón completo de la SSS no hace falta tocar código: `npm run importar-rnas -- padron.csv` (o `.json`) reescribe la lista `obrasSociales` y conserva las provinciales. Acepta CSV separado por `;`, `,`, tabulador o `|`, en UTF-8 o Latin-1, y reconoce las columnas por su título. Con `--prueba` muestra el resultado sin escribir nada.

**Medio de pago de la cuota.** Solo los Génesis (Híbrido y Directo) tienen cuota de bolsillo (`pagaCuota`). En la sección «Unidad de negocio y plan», el broker elige la «Modalidad de pago elegida por el afiliado», obligatoria, entre seis (`MODALIDADES_PAGO`): débito automático con tarjeta de crédito, con tarjeta de débito o con CBU / cuenta bancaria, Mercado Pago, Rapipago / Pago Fácil (cupón o código de pago) y transferencia bancaria. Se guarda solo el código de la modalidad (`modalidadPago`, `limpiarModalidadPago`): el servidor arma la Ficha campo por campo, así que un número de tarjeta, un código de seguridad o un CBU que llegue en el pedido no se guarda. En el Plan Único y los PMO no hay selector: se muestra «Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)» (`AVISO_SIN_CUOTA`) y la modalidad queda vacía. Con la Ficha Aprobada, Administración envía al afiliado el enlace seguro para adherir su medio de pago o descargar su cupón (`POST /api/fichas/<id>/enlace-pago`) y después registra la adhesión (`/adhesion-pago`): «Pendiente de aprobación» → «Enlace seguro enviado» → «Medio de pago adherido» (`adhesionPago`). Por ahora las dos cosas son simuladas: todavía no hay una pasarela de pago conectada, así que no sale ningún mensaje; queda registrado quién, cuándo y por qué canales saldría (WhatsApp, email y la App). No se mezcla con la Clave Fiscal de ARCA, que a esa altura ya terminó. El broker ve en qué paso va, sin el nombre de quien lo hizo (`fichaParaBroker`).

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
| Opcional / Diferida | DNI de los familiares (si no se sube en la carga, lo pide y lo sube el equipo después del QR, para la credencial), videollamada de respaldo, DDJJ en papel escaneada y otro documento. |

El DNI de los familiares que se agrega después del envío queda marcado `diferido`: no cambia lo que se firmó. Lo sube el equipo interno en cualquier etapa, también con la Ficha aprobada (es para la credencial); en una rechazada o desistida, no (`subeDiferidoInterno`).

**Datos del titular.** `validarEnvio` exige además el domicilio completo: domicilio, localidad, provincia (una de las 24 jurisdicciones), código postal (4 números o el CPA de 8 caracteres) y país (Argentina por defecto). La edad no se tipea: el servidor la calcula de la fecha de nacimiento (`V.edadGuardada`) e ignora la que mande el navegador. La fecha de nacimiento es obligatoria para el titular y para cada familiar.

### 2.9 IA (solo interna)

- **Vision/OCR**. Cada documento con esquema se encola al subirlo: DNI frente y dorso, CODEM, sábana, CDIL, certificación negativa y DDJJ. `procesarLecturas()` lo lee con Claude y extracción estructurada. Con la base SQL, para anotar la lectura y recalcular el pre-dictamen toma primero la Ficha, como todo pedido (2.1).
- **Cruce del DNI**. `cruceDni(f, frente, dorso)` compara lo leído con lo tipeado: DNI, apellido, nombre, nacimiento, sexo, nacionalidad, vencimiento y el CUIL del dorso. El broker **sí** ve este cruce, desde la Ficha nueva y antes de guardar, porque le sirve para corregir antes de enviar.
- **Pre-dictamen**. `preDictamen()` cruza CODEM, sábana (meses con aportes y monto) y DDJJ, y da un semáforo con alertas. Lo ven solo Auditoría, el Médico Auditor y el Administrador Principal.
- **Chat normativo (RAG)**. Responde sobre normas de la Superintendencia (Leyes 23.660, 23.661, 26.682, Decreto 504/98, resoluciones) con búsqueda BM25 más embeddings opcionales, y cita las fuentes.

### 2.10 Rutas

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `POST /api/fichas/previos?tipo=&nombre=` | broker | Sube un archivo «en espera» desde la Ficha nueva (mismas reglas que un documento). El DNI se lee enseguida |
| `GET`, `DELETE /api/fichas/previos/<id>` | quien lo subió | Estado de la lectura del DNI · quitarlo |
| `POST /api/fichas` | broker | Crea el borrador con los archivos en espera (`previos`). Bloquea la lista negra |
| `PUT /api/fichas/<id>` | su broker | Guarda una sección (lápiz) en el borrador. En una observada, solo lo que habilitó Auditoría |
| `POST /api/fichas/<id>/previos` | su broker | «Guardar cambios» de DNI o Documentación: adjunta lo que está en espera y quita lo marcado |
| `POST /api/fichas/<id>/documentos?tipo=` | su broker (en el borrador, o lo habilitado al observar) / Auditoría | Sube por streaming y encola la lectura. La videollamada del broker, solo video |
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
| `POST /api/fichas/<id>/enlace-pago` | Administración | Solo Génesis y con la Ficha Aprobada: envía al afiliado el enlace seguro para adherir su medio de pago (simulado). También para reenviarlo |
| `POST /api/fichas/<id>/adhesion-pago` | Administración | Registra que el afiliado adhirió su medio de pago (simulado), después del enlace |
| `POST /api/fichas/<id>/observar`, `/rechazar` | Auditoría / médico | Motivo del catálogo + comentario. Al observar, también lo que puede corregir el broker (`permisos`) |
| `POST /api/fichas/<id>/permisos` | Auditoría / médico | «Cambiar lo que puede corregir» en una Ficha observada |
| `GET`, `PUT /api/fichas/aporte-minimo` | lectura: quien ve Ventas (también el broker); cambio: Comercial y ventas o Dirección | Aporte mínimo PMO, con quién y cuándo lo cambió |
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
| **Secciones con lápiz** | `seccion`, `seccionEditable` | En la Ficha nueva, todo está abierto. Al abrir una Ficha «En carga», cada sección (unidad y plan, titular, DNI, datos laborales, grupo familiar, DDJJ y documentación) se ve en **solo lectura**, con un lápiz «Editar» en la cabecera. Se edita una sección por vez, con «Guardar cambios» y «Cancelar», y al guardar vuelve a quedar bloqueada. «Enviar a Auditoría» espera a que no quede ninguna abierta. En una Ficha observada, solo las secciones habilitadas tienen lápiz y el rótulo «Habilitado por Auditoría»; las demás dicen «No habilitado en esta observación». Al editar Documentación, solo aparecen los documentos habilitados. Una Ficha enviada no tiene lápices. |
| **Tarjetas legibles** | `portalBroker` (envoltorio `.fi-portal`) | Contadores, tarjetas de unidad y plan, y tarjetas de Fichas con letra más grande, más contraste y más espacio. Los estilos solo valen dentro del portal: el panel interno no cambia. |
| **Aporte mínimo PMO** | `avisoAporteMinimo` | En los planes PMO muestra la regla vigente, sin poder cambiarla. Con un aporte menor aparece la alerta roja y el envío se frena. En Care ofrece «Pasar a Génesis Híbrido» y «Pasar a Génesis Directo» (en un borrador guardado, «Cambiar el plan»). La tarjeta de cada plan PMO también muestra el mínimo. |
| Unidad y plan | `seccionUnidad` | Tarjetas Care Salud / Celius / MyC. Care muestra Único, Génesis Híbrido y Génesis Directo; Celius y MyC, el Contrato PMO. |
| **Medio de pago de la cuota** | `bloquePago` | Dentro de «Unidad de negocio y plan». En el Plan Único y los PMO no hay selector: «Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)». En los Génesis, el desplegable obligatorio «Modalidad de pago elegida por el afiliado», con las seis opciones y, debajo, la nota de seguridad. No hay campos para tarjeta, código de seguridad ni CBU. En una Ficha «En carga», se ve en solo lectura hasta tocar el lápiz de la sección. |
| Datos del titular | `seccionTitular` | Nombre, apellido, CUIL/CUIT (dígito verificador), DNI, fecha de nacimiento con la **edad calculada en solo lectura** (`campoEdad`), nacionalidad, sexo, domicilio, localidad, **provincia** (desplegable), **código postal** (4 números o CPA), **país** (Argentina por defecto) y contacto. CUIT del empleador en `seccionLaboral`. |
| **Obra social actual (RNAS)** | `campoObraSocial`, `engancharObraSocial` | En «Datos laborales», junto al aporte per cápita y su mínimo PMO. Buscador que filtra mientras se escribe (código, sigla o palabras del nombre, sin mayúsculas ni tildes): flechas para moverse, Enter para elegir y Escape para cerrar. Cada resultado dice «Código · Sigla — Nombre». La elegida queda en un recuadro con «Cambiar». Obligatoria en los planes con traspaso; en el Génesis Directo, opcional, con «Sin obra social / Particular» y «Quitar». En una Ficha «En carga», se ve en solo lectura hasta tocar el lápiz de «Datos laborales». |
| **DNI con giro 3D** | `visorDni`, `caraDni` | Tarjeta con `perspective` y `rotateY(180deg)`: un clic gira entre frente y dorso. Cada cara tiene su propia carga **desde la Ficha nueva**: el archivo queda en espera hasta guardar (`/api/fichas/previos`). |
| **OCR y cruce** | `cruceVivo`, `tablaCruce`, `sondearPrevios` | Al subir una cara, la IA la lee y la tabla «Declarado / Leído / Estado» marca cada discrepancia en rojo, sin haber guardado. |
| Grupo familiar | `seccionGrupo` | Aclaración visible: «Completar solo datos de familiares. El titular siempre suma 1 automáticamente». Por familiar: nombre y apellido, DNI, fecha de nacimiento con la edad calculada (solo lectura) y vínculo. |
| **DDJJ dinámica** | `seccionDdjj` | Una pestaña por integrante, que aparece y desaparece al sumar o quitar familiares. Cada pregunta es Sí/No; con «Sí» aparece el detalle obligatorio. Al final, «Otras declaraciones / Observaciones». |
| Documentación | `seccionDocs`, `gruposDoc` | Dos grupos: «Obligatoria para enviar a auditoría» y «Opcional / Diferida» ([§2.8](#28-archivos-en-espera-videollamada-solo-video-y-documentación)). La «Videollamada de respaldo (solo video)» acepta solo videos: el selector ofrece videos y `SALUD.medios` revisa el contenedor antes de subir. Cada documento muestra el estado de su lectura. Si un archivo en espera deja de corresponder (por ejemplo, se quitó el último familiar), la pantalla pide quitarlo. |
| **Clave Fiscal (Estado 4)** | `bloqueClave` | No está en el formulario. Aparece en la Ficha del broker solo cuando Administración la pidió (`clave_fiscal`): el tilde «Autogestión realizada por el afiliado» o el campo de la clave, y «Enviar a Administración». Avisa que la clave se destruye al enviar el QR. |
| **Tablero de Estados** | `tablero`, `tarjetaBroker` | Buscador por DNI o nombre, filtros por estado con contadores (incluido «Clave Fiscal») y tarjetas con chip de color y stepper. Arriba, las Fichas que esperan algo del broker: las observadas y las que tienen la Clave Fiscal pedida. Se actualiza en vivo (`escuchar`: evento de datos o aviso del bot). Una Ficha enviada se ve en solo lectura (`vistaBroker`). |
| Motivo | `cajaMotivo`, `avisoCorrecciones` | Observada o Rechazada: el motivo, el comentario o, si no hay, el aviso estándar. En una observada, también «Podés corregir: …» (o que solo puede reenviarla). |

### 3.2 Panel Interno (`#fichas`, `#fichas-<id>`, `#fichas-brokers`, `#fichas-motivos`, `#fichas-demoradas`)

| Componente | Función | Detalle |
|---|---|---|
| Bandeja | `bandeja` | Una tarjeta por etapa, con nombre y subtítulo (`V.ETAPAS`): Borrador (En carga), 1. Revisión administrativa, 2. Auditoría telefónica / Contratos, 3. Auditoría médica / Gerencia, 4. Cierre y emisión de QR, Observada (Falta corregir), Rechazada (Lista negra), Aprobada y Desistida; más Demoradas. Tocar una filtra la tabla. En cada fila, la etapa y lo que le falta, en concreto (`V.queFalta`: «Falta aprobar revisión administrativa», «Falta firma de contrato y DDJJ del afiliado»…). Filtros, buscador y semáforo del pre-dictamen. |
| **Brokers** | `brokers` | Solo Comercial y ventas y Dirección. Por broker: sus Fichas en cada etapa y la última novedad. «Ver sus Fichas» abre la bandeja con todas las Fichas de ese broker (se quita el filtro con la ✕). |
| **Aporte mínimo PMO** | `ajusteAporteMinimo` | Franja en la bandeja con el valor vigente y el último cambio (quién y cuándo). «Cambiar» abre el ajuste con el historial; solo lo ven Comercial y ventas y Dirección. |
| **Qué puede corregir el broker** | `casillasPermisos`, `engancharPermisos` | Casillas «Datos» y «Documentos» al observar (también en la telefónica no conforme), marcadas según el motivo. Mientras sigue observada, «Cambiar lo que puede corregir». |
| Ficha interna | `fichaInterna` | Datos, stepper, SLA, DNI con cruce, documentos, pre-dictamen (`tarjetaPreDictamen`), DDJJ del broker y del afiliado con su aclaración (`tarjetaDdjj`), legajo y audit log (`registroAuditoria`). |
| Acciones por estado | `acciones` | Muestra solo lo que corresponde al estado y al rol: checklist del Estado 1, validación del Estado 2 (llamada de la auditora con su grabación, o la videollamada que aportó el broker, con el mismo guion), envío del contrato, sello con PIN (`pedirPin`), **«Solicitar Clave Fiscal»** con un mensaje opcional para el broker (y «Volver a pedirla»), QR de ARCA y cierre. Cada paso dice con qué nombre va a quedar en el legajo. |
| **Trazabilidad** | `trazabilidadCard` | «Trazabilidad del legajo»: las filas de `V.trazabilidad`, con el nombre y apellido, la fecha y hora y el hash de cada paso ([§2.7](#27-legajo-inmutable-trazabilidad-audit-log-y-sla)). |
| QR de ARCA | `avisoQr` | Al cargarlo, muestra por dónde salió y el mensaje que recibió el afiliado. Si no salió por ningún canal, explica por qué y muestra el enlace para copiarlo y mandarlo a mano. |
| **Medio de pago** | `tarjetaPago` | Solo Génesis: la modalidad elegida y los pasos de la adhesión (Pendiente de aprobación → Enlace seguro enviado → Medio de pago adherido), con quién y cuándo. «Enviar enlace seguro al afiliado (simulado)» se habilita recién con la Ficha «Aprobada» y antes muestra el mensaje que recibiría el afiliado; después, «Reenviar el enlace seguro» y «Simular la adhesión del afiliado». En el Plan Único y los PMO no hay tarjeta: la fila «Medio de pago» de los datos dice «Plan cubierto 100% por aportes de ley (sin cuota de bolsillo)». |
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
| Edición del broker | Solo en el borrador. Una vez enviada no cambia nada, ni siquiera el DNI de los familiares para la credencial (lo sube el equipo). |
| Ficha observada | El broker corrige solo lo que tildó la administrativa al observarla. Las observaciones anteriores a este cambio no tienen nada tildado: hasta que la administrativa use «Cambiar lo que puede corregir», el broker solo puede reenviarlas. Si se observa después de la aprobación médica, solo se habilitan documentos. La unidad y el plan no se cambian: para otro plan, otra Ficha. |
| Aporte mínimo PMO | Vale igual para las tres unidades y se compara con el aporte per cápita que carga el broker. Lo cambian Comercial y ventas y Dirección (`comercial` y `admin`) desde la bandeja de Fichas, no desde el CRM. |
| Medio de pago | El broker solo indica la modalidad: los datos de la tarjeta o de la cuenta los carga el afiliado en el enlace seguro, después de la aprobación. El selector está en «Unidad de negocio y plan» porque depende del plan. El enlace y la adhesión son simulados hasta conectar una pasarela de pago: quedan registrados, pero no sale ningún mensaje. Una Ficha anterior al cambio muestra el medio de pago que tenía, marcado como «Ficha anterior». |
| Obra social (RNAS) | El catálogo trae 50 obras sociales del padrón con su código, tomadas de resoluciones de la SSS publicadas en argentina.gob.ar (1360/2020, 1188/2020 y 464/2020) y del Boletín Oficial (OSDE, 4-0080-0). Algunas no tienen sigla en esas fuentes: se muestran con el código y el nombre. IOMA (provincial) y PAMI (INSSJP, Ley 19.032, sin código RNAS confirmado) están aparte, sin código, con otras cinco provinciales o de régimen propio: no sirven para traspasar aportes. «OSOCNA» no apareció en ninguna fuente y no se agregó. El padrón completo se importa con `npm run importar-rnas`. |
| Esquema SQL | No se actualizó con la obra social RNAS ni con el medio de pago, por pedido: por ahora los tienen el servidor y el simulador. |
| Archivos en espera | Duran 24 horas. Lo que no se guardó en ese tiempo se borra. |
| Pantallas internas | Con servidor, se refrescan solas cada 20 segundos (y al instante con los avisos del chat del Equipo Comercial). |
| Lista negra | El broker recibe un mensaje genérico, sin el motivo ni la Ficha de origen. Una entrada no se borra; si fue un error, se documenta con una nota (en SQL, un trigger impide el `DELETE`). |
| Motivos | No se borran, se desactivan. |
| Médico Auditor | El dictamen queda en su eslabón de la cadena: `apto` o `apto con preexistencias`. Las preexistencias no son motivo de rechazo (Ley 26.682, art. 10). |
| Volver a firmar | Una firma no se borra nunca. Se anula la cadena entera y empieza otra: al reenviar una observada si cambió lo firmado, o con «Reiniciar firmas» (auditoría, el Médico Auditor o Dirección, con un motivo; si hubo override, solo Dirección). Las anuladas quedan con quién, cuándo y por qué. En SQL, si el reenvío tiene que anular lo decide el servidor (`destinoReenvio`), y la cadena completa la verifica el servidor al aprobar (`verificarCadena`), no la base. |
| Chat | Inmutable: ningún mensaje se edita ni se elimina, para nadie. Los eliminados antes de este cambio siguen ocultos como «Mensaje eliminado». Los grupos tampoco se eliminan, ni siquiera Dirección: los que se eliminaron antes siguen guardados en `eliminados/`, con su historial completo. |
| Comisiones | Las crea solo la aprobación de la Ficha y no se borran. Contable y Dirección solo las liquidan, de a un paso: de «a liquidar» a liquidada (con su factura en Gastos) y de liquidada a pagada. El monto no se toca. |
| Audit log | En SQL, el nombre y el rol de quien hace cada cambio salen de `usuarios`, no de lo que manda el servidor. Si la sesión no coincide con un usuario activo de ese rol, el cambio no se hace. Solo el `sistema` sin usuario (por ejemplo, la firma del afiliado en la página pública) anota el nombre que manda. |
| DNI en la demostración | Con el servidor lee Claude. En el simulador, lee el Claude de quien abre la página; si no lo permite, la lectura se simula con los datos tipeados. |

## 5. Pruebas

- `npm test` corre `test/fichas.test.js`, `test/chat.test.js`, `test/medios.test.js` y `test/rnas-pago.test.js`. Cubren:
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
  - el aislamiento del chat;
  - la edición del broker: nada después del envío, y en una observada solo lo habilitado (también con pedidos armados a mano);
  - el aporte mínimo PMO: $ 17.000 por defecto, quién lo cambia, el bloqueo del envío, el monto escrito «17.000» y que el broker recibe solo el monto;
  - las observaciones después de la aprobación médica o con la gestión de ARCA empezada (solo documentos; al volver a firmar retoma la Clave Fiscal donde estaba, o pasa al cierre si el QR ya salió; el formulario de traspaso también cierra los datos), lo que el broker cambió frena el reenvío aunque le saquen el permiso (también lo que arrastra el grupo familiar y la DDJJ destildada), y el DNI de un familiar repetido con el del titular;
  - la sección que Auditoría deshabilita mientras el broker la edita (409, sin guardar nada) y el mismo aporte mínimo, que no se registra como cambio;
  - el DNI de los familiares que el equipo suma con la Ficha aprobada;
  - el chat inmutable: nadie elimina un mensaje, ni el propio recién escrito, y nadie recibe un aviso de borrado;
  - los grupos del chat no se eliminan, ni siquiera el Administrador Principal: el grupo sigue con su historial, a nadie le llega la baja, y un broker que figurara en un grupo sale sin recibir su nombre;
  - las comisiones por la API general: nadie las crea, las borra ni les cambia el monto, y se liquidan de a un paso, sin volver atrás;
  - la obra social del padrón RNAS: el buscador (código, sigla, palabras, sin tildes), que el código manda sobre la sigla y el nombre, que un código fuera del padrón se rechaza, que es obligatoria en los planes con traspaso, y el importador del padrón (CSV y JSON);
  - el medio de pago: las seis modalidades, el aviso de los planes sin cuota, que nunca se guarda una tarjeta ni un CBU, y el enlace seguro y la adhesión solo con la Ficha aprobada, sin tocar la Clave Fiscal.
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
  - seguridad por fila;
  - aporte mínimo PMO: quién lo cambia, historial y bloqueo del envío y del reenvío;
  - correcciones del broker: nada después del envío; en una observada, solo lo habilitado; el titular nunca en blanco; en el Estado 4, solo la autogestión;
  - una observación posterior a la aprobación médica no habilita datos, y lo que el broker cambió frena el reenvío aunque le saquen el permiso;
  - el broker solo envía y reenvía: no salta al Estado 4 ni vuelve al borrador;
  - de dónde viene la observación lo anota la base, y sigue contando después de un reenvío;
  - empezada la gestión de ARCA, una observación habilita solo documentos aunque la Ficha vuelva a firmarse, y eso no se deshace;
  - un integrante o una respuesta de la DDJJ no se pasa a otra Ficha, y el titular no pasa a familiar ni se quita;
  - el broker no toca la DDJJ ni la Clave Fiscal de otro broker;
  - después del envío, el broker no reemplaza ni borra documentos;
  - aporte NaN, alta del broker fuera del borrador, y el aporte mínimo que se borra o se duplica;
  - las fechas y lo interno los anota la base, y el reenvío cierra la observación;
  - «Otras declaraciones / Observaciones» con «Pre-auditoría de la DDJJ» habilitada;
  - la Clave Fiscal o la autogestión, una de las dos, en cualquier orden;
  - quitar un familiar con la DDJJ ya firmada por el afiliado o con documentos atados a él, también junto con su DDJJ en una sola sentencia;
  - el broker no lee lo interno (lista negra, firmas, lecturas de la IA, quién cambió el aporte mínimo, el audit log ajeno), y la aplicación no necesita permisos sobre esas tablas para enviar o rechazar, ni sobre el historial para cambiar el mínimo (sí `UPDATE` sobre `parametros_ventas`);
  - el broker no escribe lo que anotan el equipo y la base (lista negra, firmas, audit log, historial del mínimo, lecturas de la IA, comisiones, eventos y envíos), y borra solo su borrador;
  - una sesión sin rol, con el rol mal escrito o con el de otro módulo no tiene poderes del equipo;
  - la versión nueva de un documento reemplaza solo a uno del mismo tipo, y la del broker nunca al legajo;
  - quitar del borrador un documento que la IA ya leyó;
  - una corrección y el envío al mismo tiempo, y dos pedidos sobre la misma Ficha que van en fila sin trabarse (el mismo «Guardar» dos veces; la IA que toma primero la Ficha y el broker que borra ese documento), con dos conexiones si está la extensión `dblink`;
  - no se observa un borrador ni una Ficha cerrada, y del borrador se sale solo al enviarlo o al desistir, también para el equipo;
  - `TRUNCATE` no vacía ninguna tabla que controla sus borrados, ni para Dirección ni con el rol de broker;
  - Administración vuelve a pedir la Clave Fiscal;
  - el chat con el usuario de la aplicación: el broker lee y escribe solo su canal;
  - el integrante de un documento es de la misma Ficha, también para el equipo, y quitarlo desliga solo los documentos de esa Ficha;
  - las comisiones llevan el número de la Ficha, la modalidad y el período: Contable trabaja la cola sin leer las Fichas, y Consulta la lee sin cambiarla;
  - `rol_broker` no ejecuta las funciones que corren como dueñas (`clave_guardada`, `integrante_existe`, `aporte_minimo`);
  - volver a firmar: la ronda sube de a una y con motivo, y la cadena nueva empieza de cero; el broker anula solo al reenviar, Comercial y el sistema no anulan, con override solo Dirección, y las anulaciones las anota solo la base;
  - el chat inmutable: nadie edita ni borra un mensaje (ni su autor, ni el equipo, ni el bot, ni el dueño de las tablas), y la fecha la pone la base;
  - las salas del chat no se borran, para nadie (ni un grupo vacío, ni el canal de un broker, ni Dirección), y no cambian de identificador, de tipo ni de broker; el nombre de un grupo y su contador sí;
  - las comisiones: las crea solo la aprobación, nadie las borra, y Contable o Dirección las liquidan de a un paso sin tocar el monto (la fecha y quién liquidó los anota la base);
  - el audit log: el nombre y el rol salen de `usuarios`; con una sesión que no coincide (otro usuario, uno que no existe o dado de baja, una auditora sin usuario) el cambio no pasa, y el sistema necesita su nombre.
- Demostración (sin servidor): abrí `index.html` y cambiá de rol con el selector de arriba. Las Fichas de ejemplo cubren cada estado.
- Con servidor: `SALUD_ADMIN_NOMBRE="Diego Andrés Romano" npm start`. Para leer documentos y DNI con IA hace falta `ANTHROPIC_API_KEY`; para guardar la clave maestra fuera del disco de datos, `SALUD_CLAVES_KEY`.
