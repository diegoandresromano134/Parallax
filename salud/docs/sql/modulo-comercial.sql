-- ==========================================================================
-- Módulo Comercial · esquema PostgreSQL 15+ (probado en PostgreSQL 16)
-- Es el mismo SQL de docs/modulo-comercial.md §1, en orden de ejecución.
-- Comprobaciones: docs/sql/prueba-modulo-comercial.sql
-- ==========================================================================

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

-- Aporte mínimo PMO: un solo valor vigente (por defecto $ 17.000 por cápita). Vale para los planes PMO
-- (Plan Único de Care, PMO de Celius y de MyC). Lo cambian solo Comercial y ventas y Dirección; cada cambio
-- guarda quién y cuándo, y queda en el historial.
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
CREATE FUNCTION cambiar_aporte_minimo() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.usuario_rol', true) IS DISTINCT FROM 'comercial'
     AND current_setting('app.usuario_rol', true) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'El aporte mínimo PMO lo cambian solo Comercial y ventas y Dirección';
  END IF;
  NEW.actualizado_por := current_setting('app.usuario_id')::uuid;
  NEW.actualizado_en  := now();
  INSERT INTO aporte_minimo_historial (monto, anterior, por) VALUES (NEW.aporte_minimo_pmo, OLD.aporte_minimo_pmo, NEW.actualizado_por);
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER aporte_minimo_quien BEFORE UPDATE ON parametros_ventas
  FOR EACH ROW EXECUTE FUNCTION cambiar_aporte_minimo();
-- El broker ve la regla, no quién la cambió
CREATE VIEW aporte_minimo_vigente AS SELECT aporte_minimo_pmo FROM parametros_ventas;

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
  CHECK (estado <> 'observada' OR estado_antes_de_observar NOT IN ('traspaso', 'por_aprobar')
         OR NOT (observacion_permisos && ARRAY['titular', 'grupo', 'laboral', 'ddjj']))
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

-- Correcciones del broker (2.2). Edita solo el borrador. Una vez enviada no cambia nada, salvo lo que la
-- administrativa habilitó al observarla; la unidad, el plan y la observación no los toca nunca.
-- En el Estado 4 solo informa la autogestión del afiliado (la clave va en arca_claves, 1.5).
CREATE FUNCTION correccion_del_broker() RETURNS trigger AS $$
DECLARE libres text[] := ARRAY['estado', 'estado_desde', 'estado_antes_de_observar', 'enviada_en', 'avisar_cambio_clave'];
BEGIN
  -- Cada observación empieza sin correcciones registradas
  IF NEW.estado = 'observada' AND OLD.estado IS DISTINCT FROM 'observada' THEN NEW.correccion_partes := '{}'; END IF;
  IF current_setting('app.usuario_rol', true) IS DISTINCT FROM 'broker' OR OLD.estado = 'borrador' THEN RETURN NEW; END IF;
  IF OLD.estado = 'traspaso' THEN
    libres := ARRAY['arca_autogestion', 'avisar_cambio_clave'];
  ELSIF OLD.estado <> 'observada' THEN
    RAISE EXCEPTION 'Una vez enviada, la Ficha no se puede editar';
  ELSIF 'laboral' = ANY (OLD.observacion_permisos) THEN
    libres := libres || ARRAY['cuit_empleador', 'razon_social_empleador', 'aporte_per_capita', 'obra_social_actual'];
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
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_correccion_broker BEFORE UPDATE ON fichas FOR EACH ROW EXECUTE FUNCTION correccion_del_broker();

-- Titular y familiares: después del envío, solo con «Datos del titular» o «Grupo familiar» habilitados.
-- El titular no se quita nunca; su nombre, DNI y CUIL ya no pueden quedar vacíos ni inválidos (CHECK de arriba).
CREATE FUNCTION integrante_del_broker() RETURNS trigger AS $$
DECLARE f fichas; fila integrantes;
BEGIN
  IF TG_OP = 'DELETE' THEN fila := OLD; ELSE fila := NEW; END IF;
  IF current_setting('app.usuario_rol', true) IS DISTINCT FROM 'broker' THEN RETURN fila; END IF;
  SELECT * INTO f FROM fichas WHERE id = fila.ficha_id;
  IF f.estado = 'borrador' OR (f.estado = 'observada'
     AND (CASE WHEN fila.es_titular THEN 'titular' ELSE 'grupo' END) = ANY (f.observacion_permisos)
     AND NOT (TG_OP = 'DELETE' AND fila.es_titular)) THEN
    RETURN fila;
  END IF;
  RAISE EXCEPTION 'Auditoría no habilitó este cambio en la Ficha %', f.numero;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER integrante_correccion_broker BEFORE INSERT OR UPDATE OR DELETE ON integrantes
  FOR EACH ROW EXECUTE FUNCTION integrante_del_broker();

-- Pre-auditoría de la DDJJ: después del envío, solo con «Pre-auditoría de la DDJJ» habilitada
CREATE FUNCTION ddjj_del_broker() RETURNS trigger AS $$
DECLARE f fichas; integ uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN integ := OLD.integrante_id; ELSE integ := NEW.integrante_id; END IF;
  IF current_setting('app.usuario_rol', true) IS NOT DISTINCT FROM 'broker' THEN
    SELECT fi.* INTO f FROM fichas fi JOIN integrantes i ON i.ficha_id = fi.id WHERE i.id = integ;
    IF NOT (f.estado = 'borrador' OR (f.estado = 'observada' AND 'ddjj' = ANY (f.observacion_permisos))) THEN
      RAISE EXCEPTION 'Auditoría no habilitó la DDJJ en esta observación';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ddjj_correccion_broker BEFORE INSERT OR UPDATE OR DELETE ON ddjj_respuestas
  FOR EACH ROW EXECUTE FUNCTION ddjj_del_broker();

-- Envío y reenvío: un plan PMO no sale con un aporte per cápita menor al mínimo vigente.
-- En el reenvío de una observada se controla si Auditoría habilitó los datos laborales o si el broker los cambió
-- en esta observación (aunque después le hayan sacado el permiso).
CREATE FUNCTION envio_con_aporte_minimo() RETURNS trigger AS $$
DECLARE minimo numeric;
BEGIN
  IF ((OLD.estado = 'borrador' AND NEW.estado = 'enviada')
      OR (OLD.estado = 'observada' AND NEW.estado NOT IN ('rechazada', 'desistida')
          AND ('laboral' = ANY (OLD.observacion_permisos) OR 'laboral' = ANY (OLD.correccion_partes))))
     AND (SELECT modalidad FROM planes_unidad WHERE id = NEW.plan_unidad_id) IN ('unico', 'pmo') THEN
    SELECT aporte_minimo_pmo INTO minimo FROM parametros_ventas;
    IF NEW.aporte_per_capita IS NULL OR NEW.aporte_per_capita < minimo THEN
      RAISE EXCEPTION 'El aporte per cápita (%) no alcanza el mínimo exigido para el PMO (%)', coalesce(NEW.aporte_per_capita::text, 'sin cargar'), minimo;
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER ficha_envio_aporte_minimo BEFORE UPDATE OF estado ON fichas
  FOR EACH ROW WHEN (OLD.estado IS DISTINCT FROM NEW.estado) EXECUTE FUNCTION envio_con_aporte_minimo();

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

CREATE TABLE documentos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id    uuid NOT NULL REFERENCES fichas ON DELETE RESTRICT,
  integrante_id uuid REFERENCES integrantes,
  tipo        text NOT NULL,      -- dni_frente, dni_dorso, dni_familiar, codem, sabana, partida, cdil, cert_negativa,
                                  -- ddjj, consentimiento (videollamada del broker, solo video), otro,
                                  -- grabacion_auditoria, contrato, ddjj_firmada, qr_arca, evidencia_*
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

-- Después del envío, el broker sube solo los documentos que Auditoría habilitó al observar (2.2)
CREATE FUNCTION documento_del_broker() RETURNS trigger AS $$
DECLARE f fichas;
BEGIN
  IF current_setting('app.usuario_rol', true) IS DISTINCT FROM 'broker' THEN RETURN NEW; END IF;
  SELECT * INTO f FROM fichas WHERE id = NEW.ficha_id;
  IF f.estado = 'borrador' OR (f.estado = 'observada' AND
     (CASE WHEN NEW.tipo IN ('dni', 'dni_frente', 'dni_dorso') THEN 'dni' ELSE 'doc:' || NEW.tipo END) = ANY (f.observacion_permisos)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Una vez enviada, solo se suben los documentos que Auditoría habilita al observarla';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER doc_carga_broker BEFORE INSERT ON documentos FOR EACH ROW EXECUTE FUNCTION documento_del_broker();

-- Lectura de la IA (Vision/OCR) por documento: interna
CREATE TABLE lecturas_ia (
  documento_id uuid PRIMARY KEY REFERENCES documentos,
  estado       text NOT NULL CHECK (estado IN ('pendiente', 'lista', 'error')),
  datos        jsonb,              -- según el esquema del tipo (DNI: dni, apellido, nombre, nacimiento…)
  leido_en     timestamptz
);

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
CREATE POLICY fichas_editar ON fichas FOR UPDATE              -- qué columnas: ficha_correccion_broker (1.4)
  USING (NOT es_broker() OR (broker_id = yo() AND estado IN ('borrador', 'observada', 'traspaso')));
CREATE POLICY integrantes_ver ON integrantes FOR ALL
  USING (NOT es_broker() OR EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo()));
CREATE POLICY documentos_ver ON documentos FOR ALL
  USING (NOT es_broker() OR (NOT interno AND EXISTS (SELECT 1 FROM fichas f WHERE f.id = ficha_id AND f.broker_id = yo())));

-- 2) El rol del broker no toca las tablas internas: lee solo vistas recortadas.
--    Las vistas corren con los permisos de su dueño, por eso el filtro por broker va adentro.
CREATE ROLE rol_broker NOLOGIN;
REVOKE ALL ON fichas, integrantes, documentos, lecturas_ia, firmas_ficha, lista_negra, arca_claves FROM rol_broker;

CREATE VIEW fichas_broker WITH (security_barrier) AS          -- sin pre-dictamen, override ni dictamen médico
  SELECT id, numero, plan_unidad_id, estado, estado_desde, arca_autogestion, observacion_motivo_id,
         observacion_comentario, observacion_permisos, rechazo_motivo_id, rechazo_comentario, creado_en
  FROM fichas WHERE broker_id = yo();
CREATE VIEW documentos_broker WITH (security_barrier) AS      -- sin grabación, QR ni evidencia de firmas
  SELECT d.id, d.ficha_id, d.tipo, d.nombre, d.mime, d.tamano, d.subido_en
  FROM documentos d JOIN fichas f ON f.id = d.ficha_id
  WHERE f.broker_id = yo() AND NOT d.interno;
GRANT SELECT ON fichas_broker, documentos_broker, aporte_minimo_vigente TO rol_broker;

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
