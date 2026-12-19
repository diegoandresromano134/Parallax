-- ==========================================================================
-- Módulo Comercial · esquema PostgreSQL 15+ (probado en PostgreSQL 16)
-- Es el mismo SQL de docs/modulo-comercial.md §1, en orden de ejecución.
-- Comprobaciones: docs/sql/prueba-modulo-comercial.sql
-- ==========================================================================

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
