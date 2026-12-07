-- =============================================================================
-- Nexia Health PHR · 0004 · Catálogo de patologías y Perfil de Cronicidad
-- -----------------------------------------------------------------------------
-- perfil_cronicidad = los "toggles". Cada fila es (paciente, patología) y su
-- interruptor `activo`. El motor de reglas de IA construye el contexto del
-- paciente SOLO con las filas activas y con consentimiento (compartir_con_ia).
--
-- "Tiempo real": todo cambio genera, en la misma transacción,
--   1) una fila inmutable en perfil_cronicidad_historial (línea de tiempo clínica) y
--   2) un evento en nucleo.outbox_eventos que invalida la caché de reglas
--      del paciente en el motor (clave: paciente_id + versiones).
-- =============================================================================

CREATE TYPE clinica.categoria_patologia AS ENUM (
  'metabolica', 'cardiovascular', 'digestiva', 'endocrina', 'renal',
  'respiratoria', 'salud_mental', 'neurologica', 'autoinmune', 'otra'
);

CREATE TYPE clinica.origen_dato AS ENUM (
  'autodeclarado',        -- lo cargó el paciente o su custodio
  'profesional',          -- indicado por un profesional (futuro portal médico)
  'inferido_laboratorio', -- sugerido por el Módulo F: requiere confirmación humana
  'importado'             -- interoperabilidad (FHIR) u otra fuente
);

CREATE TYPE clinica.estado_clinico AS ENUM ('sospecha', 'confirmada', 'en_remision', 'resuelta');

CREATE TYPE clinica.severidad AS ENUM ('leve', 'moderada', 'severa');

-- -----------------------------------------------------------------------------
-- Catálogo de patologías (dato de referencia; se carga desde db/semillas).
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.patologias (
  id                  uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo              text                        NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,60}$'),
  nombre              text                        NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  categoria           clinica.categoria_patologia NOT NULL,
  cie10               text                        CHECK (cie10 ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$'),
  snomed_ct           text                        CHECK (snomed_ct ~ '^[0-9]{6,18}$'),
  -- Si es sensible, el toggle nace como "reservado" (no visible para permisos
  -- de acceso que no incluyan datos reservados).
  es_sensible         boolean                     NOT NULL DEFAULT false,
  -- JSON Schema que valida perfil_cronicidad.parametros para esta patología.
  esquema_parametros  jsonb                       NOT NULL DEFAULT '{"type": "object"}'::jsonb
                                                  CHECK (jsonb_typeof(esquema_parametros) = 'object'),
  -- Se incrementa cuando cambian las reglas del motor para esta patología:
  -- invalida las cachés de todos los pacientes afectados.
  version_reglas      integer                     NOT NULL DEFAULT 1 CHECK (version_reglas >= 1),
  activa              boolean                     NOT NULL DEFAULT true,
  creado_en           timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en      timestamptz                 NOT NULL DEFAULT now()
);

CREATE TRIGGER patologias_actualizado_en
  BEFORE UPDATE ON clinica.patologias
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- Perfil de cronicidad (toggles por paciente).
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.perfil_cronicidad (
  id                   uuid                    PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id          uuid                    NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  patologia_id         uuid                    NOT NULL REFERENCES clinica.patologias (id) ON DELETE RESTRICT,

  activo               boolean                 NOT NULL DEFAULT true, -- el toggle
  toggle_cambiado_en   timestamptz             NOT NULL DEFAULT now(),

  estado_clinico       clinica.estado_clinico  NOT NULL DEFAULT 'confirmada',
  origen               clinica.origen_dato     NOT NULL DEFAULT 'autodeclarado',
  confirmado_en        timestamptz,            -- confirmación humana de un dato inferido
  severidad            clinica.severidad,
  fecha_diagnostico    date                    CHECK (fecha_diagnostico >= DATE '1900-01-01'),

  -- Parámetros personales que ajustan las reglas del motor, validados contra
  -- patologias.esquema_parametros. Ej. hipertensión: {"objetivo_sistolica_max": 130}
  parametros           jsonb                   NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(parametros) = 'object'),

  -- Privacidad granular
  es_reservado         boolean                 NOT NULL,              -- por defecto = patologias.es_sensible
  compartir_con_ia     boolean                 NOT NULL DEFAULT true, -- consentimiento para el contexto del LLM

  notas                text                    CHECK (length(notas) <= 4000),

  version              integer                 NOT NULL DEFAULT 1 CHECK (version >= 1), -- bloqueo optimista
  creado_en            timestamptz             NOT NULL DEFAULT now(),
  actualizado_en       timestamptz             NOT NULL DEFAULT now(),

  CONSTRAINT perfil_cronicidad_paciente_patologia_uq UNIQUE (paciente_id, patologia_id),
  -- Un dato inferido por IA no puede activar reglas sin confirmación humana.
  CONSTRAINT perfil_cronicidad_inferido_confirmado_ck CHECK (
    origen <> 'inferido_laboratorio' OR NOT activo OR confirmado_en IS NOT NULL
  ),
  CONSTRAINT perfil_cronicidad_resuelta_inactiva_ck CHECK (
    estado_clinico <> 'resuelta' OR NOT activo
  )
);

-- (paciente_id, patologia_id) ya está indexado por la restricción UNIQUE.
-- Este índice sirve al motor: "pacientes con la patología X activa" (p. ej.
-- para invalidar cachés cuando cambia version_reglas).
CREATE INDEX perfil_cronicidad_patologia_activa_idx
  ON clinica.perfil_cronicidad (patologia_id)
  WHERE activo;

-- Antes de insertar: hereda la sensibilidad del catálogo y exige patología activa.
CREATE OR REPLACE FUNCTION clinica.tg_perfil_cronicidad_antes_insertar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_patologia clinica.patologias;
BEGIN
  SELECT * INTO v_patologia FROM clinica.patologias p WHERE p.id = NEW.patologia_id;
  IF NOT v_patologia.activa THEN
    RAISE EXCEPTION 'La patología % está dada de baja en el catálogo', v_patologia.codigo USING ERRCODE = 'NX422';
  END IF;
  NEW.es_reservado := coalesce(NEW.es_reservado, v_patologia.es_sensible);
  NEW.version := 1;
  NEW.toggle_cambiado_en := now();
  RETURN NEW;
END
$$;

-- Antes de actualizar: identidad inmutable, versión +1, sello del toggle.
CREATE OR REPLACE FUNCTION clinica.tg_perfil_cronicidad_antes_actualizar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.paciente_id <> OLD.paciente_id OR NEW.patologia_id <> OLD.patologia_id THEN
    RAISE EXCEPTION 'paciente_id y patologia_id son inmutables' USING ERRCODE = 'NX409';
  END IF;
  NEW.version := OLD.version + 1;
  IF NEW.activo IS DISTINCT FROM OLD.activo THEN
    NEW.toggle_cambiado_en := now();
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER perfil_cronicidad_10_antes_insertar
  BEFORE INSERT ON clinica.perfil_cronicidad
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_perfil_cronicidad_antes_insertar();

CREATE TRIGGER perfil_cronicidad_10_antes_actualizar
  BEFORE UPDATE ON clinica.perfil_cronicidad
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_perfil_cronicidad_antes_actualizar();

CREATE TRIGGER perfil_cronicidad_20_actualizado_en
  BEFORE UPDATE ON clinica.perfil_cronicidad
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER perfil_cronicidad_bloquear_borrado
  BEFORE DELETE ON clinica.perfil_cronicidad
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- -----------------------------------------------------------------------------
-- Historial inmutable de cambios (línea de tiempo clínica e integridad).
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.perfil_cronicidad_historial (
  id                    uuid                    PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  perfil_cronicidad_id  uuid                    NOT NULL REFERENCES clinica.perfil_cronicidad (id) ON DELETE CASCADE,
  paciente_id           uuid                    NOT NULL,
  version               integer                 NOT NULL,
  operacion             char(1)                 NOT NULL CHECK (operacion IN ('I', 'U')),
  activo                boolean                 NOT NULL,
  estado_clinico        clinica.estado_clinico  NOT NULL,
  instantanea           jsonb                   NOT NULL,  -- fila completa tras el cambio
  actor_usuario_id      uuid,                   -- quién lo hizo (sin FK: no se cruza al esquema identidad)
  registrado_en         timestamptz             NOT NULL DEFAULT now(),
  CONSTRAINT perfil_cronicidad_historial_version_uq UNIQUE (perfil_cronicidad_id, version)
);

CREATE INDEX perfil_cronicidad_historial_paciente_idx
  ON clinica.perfil_cronicidad_historial (paciente_id, registrado_en DESC);

CREATE TRIGGER perfil_cronicidad_historial_solo_insercion
  BEFORE UPDATE ON clinica.perfil_cronicidad_historial
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_solo_insercion();

CREATE TRIGGER perfil_cronicidad_historial_bloquear_borrado
  BEFORE DELETE ON clinica.perfil_cronicidad_historial
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Después de insertar/actualizar: historial + evento para el motor de reglas.
-- SECURITY DEFINER: la API no tiene INSERT directo sobre el historial ni el
-- outbox, así no puede fabricar historia ni eventos.
CREATE OR REPLACE FUNCTION clinica.tg_perfil_cronicidad_registrar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_patologia clinica.patologias;
BEGIN
  INSERT INTO clinica.perfil_cronicidad_historial
    (perfil_cronicidad_id, paciente_id, version, operacion, activo, estado_clinico, instantanea, actor_usuario_id)
  VALUES
    (NEW.id, NEW.paciente_id, NEW.version, left(TG_OP, 1), NEW.activo, NEW.estado_clinico,
     to_jsonb(NEW), nucleo.usuario_actual());

  SELECT * INTO v_patologia FROM clinica.patologias p WHERE p.id = NEW.patologia_id;

  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES ('clinica.perfil_cronicidad.cambiado', NEW.paciente_id,
          jsonb_build_object(
            'perfil_cronicidad_id', NEW.id,
            'patologia', v_patologia.codigo,
            'activo', NEW.activo,
            'compartir_con_ia', NEW.compartir_con_ia,
            'version', NEW.version,
            'version_reglas', v_patologia.version_reglas,
            'toggle_cambiado', TG_OP = 'INSERT' OR NEW.activo IS DISTINCT FROM OLD.activo
          ));
  RETURN NULL;
END
$$;

CREATE TRIGGER perfil_cronicidad_90_registrar
  AFTER INSERT OR UPDATE ON clinica.perfil_cronicidad
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_perfil_cronicidad_registrar();
