-- =============================================================================
-- Nexia Health PHR · 0010 · Módulo C: vademécum y adherencia
-- -----------------------------------------------------------------------------
-- 1) Vademécum (esquema `vademecum`, dato de referencia sin PHI): principios
--    activos, clases terapéuticas, presentaciones comerciales con sus
--    identificadores de ANMAT (certificado, troquel, GTIN) y excipientes
--    relevantes, con búsqueda tolerante a acentos y errores de tipeo.
-- 2) Reglas de interacción, curadas y deterministas: medicamento-medicamento
--    (por principio o por clase) y medicamento-patología (con los toggles).
-- 3) Tratamientos y tramos de pauta: la pauta vigente en cada momento, para
--    que un cambio de dosis u horario no reescriba la agenda pasada.
-- 4) Tomas ("tomada" / "omitida"), agenda calculada en SQL y aviso de tomas
--    sin registrar (outbox) para escalar al cuidador.
--
-- Tratamientos y tomas se eliminan en forma lógica y guardan cada versión en
-- clinica.historial_cambios, como eventos y estudios.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- búsqueda por similitud (errores de tipeo)
CREATE EXTENSION IF NOT EXISTS unaccent;  -- búsqueda sin acentos

CREATE SCHEMA IF NOT EXISTS vademecum;

-- -----------------------------------------------------------------------------
-- Utilidades del catálogo
-- -----------------------------------------------------------------------------

-- Texto para buscar: minúsculas, sin acentos y solo letras y dígitos.
-- Inmutable (diccionario explícito), así puede usarse en columnas generadas.
CREATE OR REPLACE FUNCTION vademecum.normalizar(p_texto text)
RETURNS text
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN btrim(regexp_replace(lower(public.unaccent('public.unaccent'::regdictionary, p_texto)), '[^a-z0-9]+', ' ', 'g'));

-- GTIN-8, 12, 13 o 14 con dígito verificador GS1 (módulo 10).
CREATE OR REPLACE FUNCTION vademecum.gtin_valido(p_gtin text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN p_gtin ~ '^([0-9]{8}|[0-9]{12,14})$'
   AND (SELECT sum(substr(lpad(p_gtin, 14, '0'), i, 1)::integer * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END) % 10 = 0
          FROM generate_series(1, 14) AS i);

-- -----------------------------------------------------------------------------
-- 1) Vademécum
-- -----------------------------------------------------------------------------

-- Clases terapéuticas: permiten reglas por grupo (p. ej. "AINE") y detectar
-- duplicidades (dos AINE a la vez).
CREATE TABLE vademecum.clases (
  id                 uuid        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo             text        NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,60}$'),
  nombre             text        NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  -- Dos tratamientos vigentes de la clase son una duplicidad terapéutica.
  alerta_duplicidad  boolean     NOT NULL DEFAULT false,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vademecum.principios_activos (
  id                  uuid        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo              text        NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,60}$'),
  nombre              text        NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  nombre_normalizado  text        NOT NULL GENERATED ALWAYS AS (vademecum.normalizar(nombre)) STORED,
  atc                 text        CHECK (atc ~ '^[A-Z][0-9]{2}[A-Z]{2}[0-9]{2}$'),
  -- Psicofármacos y similares: el tratamiento nace como dato reservado y
  -- fuera del contexto de la IA.
  es_sensible         boolean     NOT NULL DEFAULT false,
  -- Reglas del motor (alimentos y advertencias), mismo formato que
  -- clinica.patologias.reglas: la medicación activa las suma a las de los toggles.
  reglas              jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(reglas) = 'array'),
  activo              boolean     NOT NULL DEFAULT true,
  creado_en           timestamptz NOT NULL DEFAULT now(),
  actualizado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX principios_activos_nombre_trgm_idx
  ON vademecum.principios_activos USING gin (nombre_normalizado public.gin_trgm_ops);

CREATE TABLE vademecum.principios_clases (
  principio_id  uuid NOT NULL REFERENCES vademecum.principios_activos (id) ON DELETE CASCADE,
  clase_id      uuid NOT NULL REFERENCES vademecum.clases (id) ON DELETE CASCADE,
  PRIMARY KEY (principio_id, clase_id)
);

CREATE INDEX principios_clases_clase_idx ON vademecum.principios_clases (clase_id);

-- Condición de expendio (ANMAT).
CREATE TYPE vademecum.condicion_venta AS ENUM (
  'venta_libre', 'bajo_receta', 'bajo_receta_archivada', 'receta_oficial', 'uso_hospitalario'
);

-- Una fila por presentación comercial (lo que trae la caja). Las columnas
-- siguen los identificadores del Vademécum Nacional de Medicamentos.
CREATE TABLE vademecum.medicamentos (
  id                  uuid                       PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  nombre_comercial    text                       NOT NULL CHECK (length(btrim(nombre_comercial)) BETWEEN 1 AND 200),
  nombre_normalizado  text                       NOT NULL GENERATED ALWAYS AS (vademecum.normalizar(nombre_comercial)) STORED,
  laboratorio         text                       CHECK (length(btrim(laboratorio)) BETWEEN 1 AND 200),
  forma_farmaceutica  text                       NOT NULL CHECK (length(btrim(forma_farmaceutica)) BETWEEN 1 AND 100),
  concentracion       text                       CHECK (length(btrim(concentracion)) BETWEEN 1 AND 100),
  presentacion        text                       CHECK (length(btrim(presentacion)) BETWEEN 1 AND 200),
  via_administracion  text                       CHECK (length(btrim(via_administracion)) BETWEEN 1 AND 60),
  certificado_anmat   text                       CHECK (certificado_anmat ~ '^[0-9]{1,6}$'),
  troquel             text                       CHECK (troquel ~ '^[0-9]{4,8}$'),
  gtin                text                       CHECK (vademecum.gtin_valido(gtin)),
  condicion_venta     vademecum.condicion_venta,
  -- Excipientes de declaración relevante (gluten, lactosa...), con los mismos
  -- nombres que los ingredientes de las reglas. NULL = sin datos; '{}' = ninguno.
  excipientes         text[]                     CHECK (array_to_string(excipientes, ' ') ~ '^[a-z0-9_ ]*$'),
  comercializado      boolean                    NOT NULL DEFAULT true,
  -- Origen del registro: semilla, importación del VNM o base licenciada.
  fuente              text                       NOT NULL CHECK (fuente ~ '^[a-z0-9_]{2,40}$'),
  fuente_id           text                       CHECK (length(fuente_id) BETWEEN 1 AND 100),
  creado_en           timestamptz                NOT NULL DEFAULT now(),
  actualizado_en      timestamptz                NOT NULL DEFAULT now(),
  CONSTRAINT medicamentos_fuente_uq UNIQUE (fuente, fuente_id)
);

-- Lectura del código de barras de la caja. Único en su forma de 14 dígitos:
-- un EAN-13 y el mismo código con un cero adelante son el mismo producto.
CREATE UNIQUE INDEX medicamentos_gtin_uq ON vademecum.medicamentos (lpad(gtin, 14, '0')) WHERE gtin IS NOT NULL;

CREATE INDEX medicamentos_nombre_trgm_idx
  ON vademecum.medicamentos USING gin (nombre_normalizado public.gin_trgm_ops);

-- Composición: un producto puede combinar principios (p. ej. losartán + hidroclorotiazida).
CREATE TABLE vademecum.componentes (
  medicamento_id  uuid           NOT NULL REFERENCES vademecum.medicamentos (id) ON DELETE CASCADE,
  principio_id    uuid           NOT NULL REFERENCES vademecum.principios_activos (id) ON DELETE RESTRICT,
  cantidad        numeric(12, 4) CHECK (cantidad > 0),
  unidad          text           CHECK (unidad ~ '^[A-Za-zµ/%0-9.]{1,20}$'),
  PRIMARY KEY (medicamento_id, principio_id),
  CONSTRAINT componentes_cantidad_unidad_ck CHECK ((cantidad IS NULL) = (unidad IS NULL))
);

CREATE INDEX componentes_principio_idx ON vademecum.componentes (principio_id);

CREATE TRIGGER clases_actualizado_en
  BEFORE UPDATE ON vademecum.clases
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER principios_activos_actualizado_en
  BEFORE UPDATE ON vademecum.principios_activos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER medicamentos_actualizado_en
  BEFORE UPDATE ON vademecum.medicamentos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- Principios activos de lo que se toma: los componentes del producto o el genérico.
CREATE OR REPLACE FUNCTION vademecum.principios_de(p_medicamento_id uuid, p_principio_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.principio_id FROM vademecum.componentes c WHERE c.medicamento_id = p_medicamento_id
  UNION
  SELECT p_principio_id WHERE p_principio_id IS NOT NULL;
$$;

-- Principio activo con los códigos de sus clases (lo usa el motor de interacciones).
CREATE VIEW vademecum.principios_detalle AS
SELECT p.id,
       p.codigo,
       p.nombre,
       p.atc,
       p.es_sensible,
       p.reglas,
       p.activo,
       coalesce(array_agg(c.codigo ORDER BY c.codigo) FILTER (WHERE c.codigo IS NOT NULL), '{}'::text[]) AS clases
  FROM vademecum.principios_activos p
  LEFT JOIN vademecum.principios_clases pc ON pc.principio_id = p.id
  LEFT JOIN vademecum.clases c ON c.id = pc.clase_id
 GROUP BY p.id;

-- -----------------------------------------------------------------------------
-- 2) Reglas de interacción (curadas; ver docs/decisiones.md, D16)
-- -----------------------------------------------------------------------------
-- El orden del enum es el de la severidad: max() devuelve la más grave.
CREATE TYPE vademecum.severidad_interaccion AS ENUM ('leve', 'moderada', 'grave', 'contraindicada');

-- Medicamento-medicamento. Cada lado es un principio o una clase.
CREATE TABLE vademecum.interacciones (
  id               uuid                             PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo           text                             NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,80}$'),
  principio_a_id   uuid                             REFERENCES vademecum.principios_activos (id) ON DELETE RESTRICT,
  clase_a_id       uuid                             REFERENCES vademecum.clases (id) ON DELETE RESTRICT,
  principio_b_id   uuid                             REFERENCES vademecum.principios_activos (id) ON DELETE RESTRICT,
  clase_b_id       uuid                             REFERENCES vademecum.clases (id) ON DELETE RESTRICT,
  severidad        vademecum.severidad_interaccion  NOT NULL,
  efecto           text                             NOT NULL CHECK (length(btrim(efecto)) BETWEEN 1 AND 500),
  recomendacion    text                             NOT NULL CHECK (length(btrim(recomendacion)) BETWEEN 1 AND 500),
  fuente           text                             NOT NULL CHECK (length(btrim(fuente)) BETWEEN 1 AND 200),
  activa           boolean                          NOT NULL DEFAULT true,
  creado_en        timestamptz                      NOT NULL DEFAULT now(),
  actualizado_en   timestamptz                      NOT NULL DEFAULT now(),
  CONSTRAINT interacciones_lado_a_ck CHECK (num_nonnulls(principio_a_id, clase_a_id) = 1),
  CONSTRAINT interacciones_lado_b_ck CHECK (num_nonnulls(principio_b_id, clase_b_id) = 1)
);

-- Medicamento-patología: se cruza con los toggles activos. La condición
-- opcional mira un parámetro numérico del toggle: {"parametro": "estadio", "minimo": 4}.
CREATE TABLE vademecum.interacciones_patologia (
  id               uuid                             PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo           text                             NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,80}$'),
  principio_id     uuid                             REFERENCES vademecum.principios_activos (id) ON DELETE RESTRICT,
  clase_id         uuid                             REFERENCES vademecum.clases (id) ON DELETE RESTRICT,
  patologia_id     uuid                             NOT NULL REFERENCES clinica.patologias (id) ON DELETE RESTRICT,
  condicion        jsonb                            CHECK (
                     jsonb_typeof(condicion) = 'object'
                     AND jsonb_typeof(condicion -> 'parametro') = 'string'
                     AND (condicion ? 'minimo' OR condicion ? 'maximo')
                   ),
  severidad        vademecum.severidad_interaccion  NOT NULL,
  efecto           text                             NOT NULL CHECK (length(btrim(efecto)) BETWEEN 1 AND 500),
  recomendacion    text                             NOT NULL CHECK (length(btrim(recomendacion)) BETWEEN 1 AND 500),
  fuente           text                             NOT NULL CHECK (length(btrim(fuente)) BETWEEN 1 AND 200),
  activa           boolean                          NOT NULL DEFAULT true,
  creado_en        timestamptz                      NOT NULL DEFAULT now(),
  actualizado_en   timestamptz                      NOT NULL DEFAULT now(),
  CONSTRAINT interacciones_patologia_agente_ck CHECK (num_nonnulls(principio_id, clase_id) = 1)
);

CREATE TRIGGER interacciones_actualizado_en
  BEFORE UPDATE ON vademecum.interacciones
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER interacciones_patologia_actualizado_en
  BEFORE UPDATE ON vademecum.interacciones_patologia
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- 3) Tratamientos
-- -----------------------------------------------------------------------------
CREATE TYPE clinica.motivo_finalizacion AS ENUM (
  'completado', 'indicacion_profesional', 'efecto_adverso', 'decision_propia', 'otro'
);

CREATE TABLE clinica.tratamientos (
  id                        uuid                         PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id               uuid                         NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,

  -- Qué se toma, una de tres: un producto del vademécum, un genérico
  -- (prescripción por nombre genérico, Ley 25.649) o un nombre libre, que
  -- queda fuera de la validación de interacciones.
  medicamento_id            uuid                         REFERENCES vademecum.medicamentos (id) ON DELETE RESTRICT,
  principio_activo_id       uuid                         REFERENCES vademecum.principios_activos (id) ON DELETE RESTRICT,
  nombre_libre              text                         CHECK (length(btrim(nombre_libre)) BETWEEN 1 AND 200),

  -- Indicación vigente (cada cambio abre un tramo en tramos_pauta).
  dosis_cantidad            numeric(10, 3)               NOT NULL CHECK (dosis_cantidad > 0 AND dosis_cantidad <= 100000),
  dosis_unidad              text                         NOT NULL CHECK (dosis_unidad IN (
                              'comprimido', 'capsula', 'gota', 'ml', 'mg', 'g', 'mcg', 'ui', 'aplicacion',
                              'inhalacion', 'sobre', 'parche', 'supositorio', 'ampolla', 'unidad'
                            )),
  -- Formato en src/modulos/medicacion/esquemas-medicacion.ts (claves en snake_case).
  pauta                     jsonb                        NOT NULL CHECK (
                              jsonb_typeof(pauta) = 'object'
                              AND pauta ->> 'tipo' IN ('diaria', 'dias_semana', 'cada_dias', 'cada_horas', 'segun_necesidad')
                            ),
  -- Los horarios de la pauta son de esta zona (hora de la pared).
  zona_horaria              text                         NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  fecha_inicio              date                         NOT NULL CHECK (fecha_inicio >= DATE '1900-01-01'),
  fecha_fin                 date,                        -- NULL = sin fecha de fin (crónico)
  indicaciones              text                         CHECK (length(indicaciones) <= 1000),
  prescriptor               text                         CHECK (length(btrim(prescriptor)) BETWEEN 1 AND 200),
  patologia_id              uuid                         REFERENCES clinica.patologias (id) ON DELETE RESTRICT,

  -- Alarmas: las programa el dispositivo (notificaciones locales, funcionan
  -- sin conexión) y se repiten hasta que la persona responde.
  alarmas_activas           boolean                      NOT NULL DEFAULT true,
  repetir_cada_minutos      smallint                     NOT NULL DEFAULT 10 CHECK (repetir_cada_minutos BETWEEN 1 AND 60),
  repeticiones_maximas      smallint                     NOT NULL DEFAULT 6 CHECK (repeticiones_maximas BETWEEN 0 AND 24),
  -- Si nadie registra la toma pasada la tolerancia, se publica un aviso
  -- (outbox) para escalar al cuidador.
  avisar_omision            boolean                      NOT NULL DEFAULT false,
  tolerancia_minutos        smallint                     NOT NULL DEFAULT 60 CHECK (tolerancia_minutos BETWEEN 15 AND 720),

  -- Alertas graves o contraindicadas que se aceptaron al registrarlo
  -- ([{clave, severidad, titulo}]): sin esa confirmación no se registra.
  interacciones_confirmadas jsonb                        NOT NULL DEFAULT '[]'::jsonb
                                                         CHECK (jsonb_typeof(interacciones_confirmadas) = 'array'),

  finalizado_en             timestamptz,
  motivo_finalizacion       clinica.motivo_finalizacion,

  es_reservado              boolean                      NOT NULL,  -- por defecto: principio o patología sensible
  compartir_con_ia          boolean                      NOT NULL,  -- por defecto: NOT es_reservado
  origen                    clinica.origen_dato          NOT NULL DEFAULT 'autodeclarado',
  version                   integer                      NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en              timestamptz,
  creado_en                 timestamptz                  NOT NULL DEFAULT now(),
  actualizado_en            timestamptz                  NOT NULL DEFAULT now(),

  CONSTRAINT tratamientos_id_paciente_uq UNIQUE (id, paciente_id),
  CONSTRAINT tratamientos_que_ck CHECK (num_nonnulls(medicamento_id, principio_activo_id, nombre_libre) = 1),
  CONSTRAINT tratamientos_fechas_ck CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio),
  CONSTRAINT tratamientos_finalizacion_ck CHECK ((finalizado_en IS NULL) = (motivo_finalizacion IS NULL))
);

CREATE INDEX tratamientos_paciente_idx
  ON clinica.tratamientos (paciente_id, fecha_inicio DESC)
  WHERE eliminado_en IS NULL;

CREATE INDEX tratamientos_avisar_omision_idx
  ON clinica.tratamientos (id)
  WHERE avisar_omision AND finalizado_en IS NULL AND eliminado_en IS NULL;

-- Vigente: no finalizado ni eliminado, y sin fecha de fin pasada (en su zona).
CREATE OR REPLACE FUNCTION clinica.tratamiento_vigente(t clinica.tratamientos)
RETURNS boolean
LANGUAGE sql
STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT t.eliminado_en IS NULL
     AND t.finalizado_en IS NULL
     AND (t.fecha_fin IS NULL OR t.fecha_fin >= (now() AT TIME ZONE t.zona_horaria)::date);
$$;

CREATE OR REPLACE FUNCTION clinica.tg_tratamientos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_sensible boolean;
BEGIN
  -- Zona horaria inexistente: error de dominio y no un 500.
  BEGIN
    PERFORM now() AT TIME ZONE NEW.zona_horaria;
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE EXCEPTION 'Zona horaria desconocida' USING ERRCODE = 'NX422', DETAIL = 'zona_horaria_invalida';
  END;

  IF TG_OP = 'INSERT' THEN
    IF NEW.es_reservado IS NULL THEN
      SELECT coalesce(bool_or(p.es_sensible), false) INTO v_sensible
        FROM vademecum.principios_de(NEW.medicamento_id, NEW.principio_activo_id) AS x(principio_id)
        JOIN vademecum.principios_activos p ON p.id = x.principio_id;
      NEW.es_reservado := v_sensible
        OR coalesce((SELECT pa.es_sensible FROM clinica.patologias pa WHERE pa.id = NEW.patologia_id), false);
    END IF;
    NEW.compartir_con_ia := coalesce(NEW.compartir_con_ia, NOT NEW.es_reservado);
    NEW.version := 1;
    NEW.finalizado_en := NULL;
    NEW.motivo_finalizacion := NULL;
    NEW.eliminado_en := NULL;
    RETURN NEW;
  END IF;

  IF OLD.eliminado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El tratamiento % fue eliminado', OLD.id
      USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
  END IF;
  -- Otro medicamento es otro tratamiento.
  IF (NEW.paciente_id, NEW.medicamento_id, NEW.principio_activo_id, NEW.nombre_libre, NEW.creado_en)
     IS DISTINCT FROM (OLD.paciente_id, OLD.medicamento_id, OLD.principio_activo_id, OLD.nombre_libre, OLD.creado_en) THEN
    RAISE EXCEPTION 'El paciente y el medicamento de un tratamiento son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  -- Un tratamiento finalizado solo admite que se lo elimine (registro erróneo).
  IF OLD.finalizado_en IS NOT NULL AND NEW.eliminado_en IS NULL THEN
    RAISE EXCEPTION 'El tratamiento % está finalizado', OLD.id
      USING ERRCODE = 'NX409', DETAIL = 'tratamiento_finalizado';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER tratamientos_10_antes
  BEFORE INSERT OR UPDATE ON clinica.tratamientos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_tratamientos_antes();

CREATE TRIGGER tratamientos_20_actualizado_en
  BEFORE UPDATE ON clinica.tratamientos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER tratamientos_bloquear_borrado
  BEFORE DELETE ON clinica.tratamientos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Tramos de la pauta: la indicación vigente desde cada momento. Los escribe
-- un trigger (la API no puede): la agenda pasada se calcula con la pauta de
-- entonces, no con la actual.
CREATE TABLE clinica.tramos_pauta (
  tratamiento_id  uuid            NOT NULL REFERENCES clinica.tratamientos (id) ON DELETE CASCADE,
  vigente_desde   timestamptz     NOT NULL,
  pauta           jsonb           NOT NULL,
  zona_horaria    text            NOT NULL,
  dosis_cantidad  numeric(10, 3)  NOT NULL,
  dosis_unidad    text            NOT NULL,
  PRIMARY KEY (tratamiento_id, vigente_desde)
);

CREATE OR REPLACE FUNCTION clinica.tg_tratamientos_tramo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.pauta, NEW.zona_horaria, NEW.dosis_cantidad, NEW.dosis_unidad)
         IS NOT DISTINCT FROM (OLD.pauta, OLD.zona_horaria, OLD.dosis_cantidad, OLD.dosis_unidad) THEN
    RETURN NULL;
  END IF;
  INSERT INTO clinica.tramos_pauta (tratamiento_id, vigente_desde, pauta, zona_horaria, dosis_cantidad, dosis_unidad)
  VALUES (NEW.id, now(), NEW.pauta, NEW.zona_horaria, NEW.dosis_cantidad, NEW.dosis_unidad)
  ON CONFLICT (tratamiento_id, vigente_desde) DO UPDATE
     SET pauta = EXCLUDED.pauta,
         zona_horaria = EXCLUDED.zona_horaria,
         dosis_cantidad = EXCLUDED.dosis_cantidad,
         dosis_unidad = EXCLUDED.dosis_unidad;
  RETURN NULL;
END
$$;

CREATE TRIGGER tratamientos_80_tramo
  AFTER INSERT OR UPDATE ON clinica.tratamientos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_tratamientos_tramo();

-- -----------------------------------------------------------------------------
-- 4) Tomas
-- -----------------------------------------------------------------------------
CREATE TYPE clinica.estado_toma AS ENUM ('tomada', 'omitida');

CREATE TYPE clinica.motivo_omision AS ENUM (
  'olvido', 'efecto_adverso', 'sin_medicacion', 'indicacion_profesional', 'otro'
);

CREATE TABLE clinica.tomas (
  id                uuid                    PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id       uuid                    NOT NULL,
  tratamiento_id    uuid                    NOT NULL,
  -- Horario de la agenda al que responde; NULL = a demanda o fuera de agenda.
  programada_para   timestamptz,
  estado            clinica.estado_toma     NOT NULL,
  tomada_en         timestamptz,
  dosis_cantidad    numeric(10, 3)          CHECK (dosis_cantidad > 0 AND dosis_cantidad <= 100000),
  motivo_omision    clinica.motivo_omision,
  nota              text                    CHECK (length(nota) <= 500),
  version           integer                 NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en      timestamptz,
  creado_en         timestamptz             NOT NULL DEFAULT now(),
  actualizado_en    timestamptz             NOT NULL DEFAULT now(),
  CONSTRAINT tomas_tratamiento_fk FOREIGN KEY (tratamiento_id, paciente_id)
    REFERENCES clinica.tratamientos (id, paciente_id) ON DELETE CASCADE,
  CONSTRAINT tomas_tomada_ck CHECK ((estado = 'tomada') = (tomada_en IS NOT NULL)),
  CONSTRAINT tomas_omision_ck CHECK (estado = 'omitida' OR motivo_omision IS NULL),
  CONSTRAINT tomas_omitida_sin_dosis_ck CHECK (estado = 'tomada' OR dosis_cantidad IS NULL),
  -- Fuera de agenda solo se registra lo que se tomó.
  CONSTRAINT tomas_a_demanda_ck CHECK (programada_para IS NOT NULL OR estado = 'tomada')
);

-- Un horario de la agenda tiene a lo sumo una toma vigente.
CREATE UNIQUE INDEX tomas_tratamiento_programada_uq
  ON clinica.tomas (tratamiento_id, programada_para)
  WHERE programada_para IS NOT NULL AND eliminado_en IS NULL;

CREATE INDEX tomas_paciente_idx
  ON clinica.tomas (paciente_id, coalesce(programada_para, tomada_en) DESC)
  WHERE eliminado_en IS NULL;

CREATE INDEX tomas_a_demanda_idx
  ON clinica.tomas (tratamiento_id, tomada_en)
  WHERE programada_para IS NULL AND eliminado_en IS NULL;

CREATE OR REPLACE FUNCTION clinica.tg_tomas_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.eliminado_en := NULL;
    RETURN NEW;
  END IF;

  IF OLD.eliminado_en IS NOT NULL THEN
    RAISE EXCEPTION 'La toma % fue eliminada', OLD.id
      USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
  END IF;
  IF (NEW.paciente_id, NEW.tratamiento_id, NEW.programada_para, NEW.creado_en)
     IS DISTINCT FROM (OLD.paciente_id, OLD.tratamiento_id, OLD.programada_para, OLD.creado_en) THEN
    RAISE EXCEPTION 'El tratamiento y el horario de una toma son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER tomas_10_antes
  BEFORE INSERT OR UPDATE ON clinica.tomas
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_tomas_antes();

CREATE TRIGGER tomas_20_actualizado_en
  BEFORE UPDATE ON clinica.tomas
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER tomas_bloquear_borrado
  BEFORE DELETE ON clinica.tomas
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Historial de cambios y outbox (mismo mecanismo que eventos y estudios).
ALTER TABLE clinica.historial_cambios
  DROP CONSTRAINT historial_cambios_tabla_check,
  ADD CONSTRAINT historial_cambios_tabla_check
    CHECK (tabla IN ('eventos_medicos', 'estudios', 'tratamientos', 'tomas'));

CREATE TRIGGER tratamientos_90_registrar
  AFTER INSERT OR UPDATE ON clinica.tratamientos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registrar_cambio('clinica.tratamiento.cambiado');

CREATE TRIGGER tomas_90_registrar
  AFTER INSERT OR UPDATE ON clinica.tomas
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registrar_cambio('clinica.toma.cambiada');

-- -----------------------------------------------------------------------------
-- Agenda: expansión de las pautas en horarios concretos
-- -----------------------------------------------------------------------------

-- Instantes de una pauta entre p_desde (incluido) y p_hasta (excluido),
-- dentro de las fechas del tratamiento. Los horarios son de la pared en
-- p_zona. Requiere una ventana finita.
CREATE OR REPLACE FUNCTION clinica.expandir_pauta(
  p_pauta jsonb, p_zona text, p_inicio date, p_fin date, p_desde timestamptz, p_hasta timestamptz
)
RETURNS SETOF timestamptz
LANGUAGE sql
STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  WITH horarios AS (
    SELECT h::time AS hora
      FROM jsonb_array_elements_text(
             CASE WHEN p_pauta ->> 'tipo' IN ('diaria', 'dias_semana', 'cada_dias')
                  THEN p_pauta -> 'horarios' ELSE '[]'::jsonb END) AS h
    UNION
    SELECT (p_pauta ->> 'desde')::time + make_interval(hours => n * (p_pauta ->> 'cada')::integer)
      FROM generate_series(0, CASE WHEN p_pauta ->> 'tipo' = 'cada_horas'
                                   THEN 24 / (p_pauta ->> 'cada')::integer - 1 ELSE -1 END) AS n
  ),
  dias AS (
    SELECT d::date AS dia
      FROM generate_series(
             greatest(p_inicio, (p_desde AT TIME ZONE p_zona)::date - 1)::timestamp,
             least(coalesce(p_fin, 'infinity'::date), (p_hasta AT TIME ZONE p_zona)::date + 1)::timestamp,
             interval '1 day') AS d
  ),
  instantes AS (
    SELECT (d.dia + h.hora) AT TIME ZONE p_zona AS instante
      FROM dias d
     CROSS JOIN horarios h
     WHERE CASE p_pauta ->> 'tipo'
             WHEN 'dias_semana' THEN extract(isodow FROM d.dia)::integer
                                     IN (SELECT jsonb_array_elements_text(p_pauta -> 'dias')::integer)
             WHEN 'cada_dias'   THEN (d.dia - p_inicio) % (p_pauta ->> 'cada')::integer = 0
             ELSE true
           END
  )
  SELECT instante
    FROM instantes
   WHERE instante >= p_desde
     AND instante < p_hasta
   ORDER BY instante;
$$;

-- Tomas esperadas de un paciente (o de todos con NULL) en una ventana finita.
-- SECURITY INVOKER: la API solo ve los tratamientos que RLS le muestra.
-- Solo se esperan tomas desde que el tratamiento se registró, con la pauta
-- vigente en cada tramo y hasta su finalización.
CREATE OR REPLACE FUNCTION clinica.tomas_programadas(p_paciente_id uuid, p_desde timestamptz, p_hasta timestamptz)
RETURNS TABLE (
  tratamiento_id   uuid,
  programada_para  timestamptz,
  zona_horaria     text,
  dosis_cantidad   numeric,
  dosis_unidad     text
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  WITH tramos AS (
    SELECT tp.*,
           lead(tp.vigente_desde) OVER (PARTITION BY tp.tratamiento_id ORDER BY tp.vigente_desde) AS vigente_hasta
      FROM clinica.tramos_pauta tp
      JOIN clinica.tratamientos t ON t.id = tp.tratamiento_id
     WHERE (p_paciente_id IS NULL OR t.paciente_id = p_paciente_id)
       AND t.eliminado_en IS NULL
  )
  SELECT t.id, x.instante, tr.zona_horaria, tr.dosis_cantidad, tr.dosis_unidad
    FROM tramos tr
    JOIN clinica.tratamientos t ON t.id = tr.tratamiento_id
   CROSS JOIN LATERAL clinica.expandir_pauta(
           tr.pauta, tr.zona_horaria, t.fecha_inicio, t.fecha_fin,
           greatest(p_desde, tr.vigente_desde),
           least(p_hasta, coalesce(tr.vigente_hasta, 'infinity'), coalesce(t.finalizado_en, 'infinity'))
         ) AS x(instante)
   WHERE tr.pauta ->> 'tipo' <> 'segun_necesidad'
     AND greatest(p_desde, tr.vigente_desde)
         < least(p_hasta, coalesce(tr.vigente_hasta, 'infinity'), coalesce(t.finalizado_en, 'infinity'));
$$;

-- -----------------------------------------------------------------------------
-- Aviso de tomas sin registrar (escalamiento al cuidador)
-- -----------------------------------------------------------------------------
-- Una fila por horario avisado: el aviso sale una sola vez.
CREATE TABLE clinica.avisos_toma (
  tratamiento_id   uuid        NOT NULL REFERENCES clinica.tratamientos (id) ON DELETE CASCADE,
  programada_para  timestamptz NOT NULL,
  avisado_en       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tratamiento_id, programada_para)
);

-- Publica `clinica.toma.sin_registrar` por cada horario de un tratamiento con
-- avisar_omision cuya tolerancia venció sin toma registrada. Solo mira las
-- últimas 6 horas: un aviso más viejo ya no sirve. El relay del outbox
-- resuelve a quién notificar (la persona y sus custodios).
CREATE OR REPLACE FUNCTION clinica.avisar_tomas_sin_registrar()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cantidad integer;
BEGIN
  WITH pacientes AS (
    SELECT DISTINCT t.paciente_id
      FROM clinica.tratamientos t
     WHERE t.avisar_omision AND t.finalizado_en IS NULL AND t.eliminado_en IS NULL
  ),
  vencidas AS (
    -- 18 h = tolerancia máxima (12 h) + la ventana de 6 h.
    SELECT t.id AS tratamiento_id, t.paciente_id, a.programada_para
      FROM pacientes p
     CROSS JOIN LATERAL clinica.tomas_programadas(p.paciente_id, now() - interval '18 hours', now()) a
      JOIN clinica.tratamientos t ON t.id = a.tratamiento_id
     WHERE t.avisar_omision
       AND t.finalizado_en IS NULL
       AND a.programada_para + make_interval(mins => t.tolerancia_minutos) <= now()
       AND a.programada_para + make_interval(mins => t.tolerancia_minutos) > now() - interval '6 hours'
       AND NOT EXISTS (
             SELECT 1 FROM clinica.tomas tm
              WHERE tm.tratamiento_id = t.id
                AND tm.programada_para = a.programada_para
                AND tm.eliminado_en IS NULL)
  ),
  nuevos AS (
    INSERT INTO clinica.avisos_toma (tratamiento_id, programada_para)
    SELECT tratamiento_id, programada_para FROM vencidas
    ON CONFLICT DO NOTHING
    RETURNING tratamiento_id, programada_para
  )
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  SELECT 'clinica.toma.sin_registrar', v.paciente_id,
         jsonb_build_object('tratamiento_id', n.tratamiento_id, 'programada_para', n.programada_para)
    FROM nuevos n
    JOIN vencidas v USING (tratamiento_id, programada_para);
  GET DIAGNOSTICS v_cantidad = ROW_COUNT;
  RETURN v_cantidad;
END
$$;

-- -----------------------------------------------------------------------------
-- Interacciones con tratamientos que el actor no ve
-- -----------------------------------------------------------------------------
-- Quien no ve datos reservados no ve esos tratamientos, pero agregar un
-- medicamento que interactúa con uno de ellos (o que lo duplica) es un riesgo
-- real. Esta función devuelve solo la severidad más alta (ni el medicamento ni
-- la regla): la app avisa sin revelar el dato reservado. NULL si no hay o si
-- el actor ve todo. Misma lógica que el motor (motor-interacciones.ts):
-- interacción por principio o clase; duplicidad del mismo principio (grave) o
-- de una clase con alerta de duplicidad (moderada).
CREATE OR REPLACE FUNCTION clinica.interaccion_con_reservados(p_paciente_id uuid, p_principios uuid[])
RETURNS vademecum.severidad_interaccion
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH ocultos AS (
    SELECT DISTINCT x.principio_id
      FROM clinica.tratamientos t
     CROSS JOIN LATERAL vademecum.principios_de(t.medicamento_id, t.principio_activo_id) AS x(principio_id)
     WHERE t.paciente_id = p_paciente_id
       AND t.es_reservado
       AND clinica.tratamiento_vigente(t)
       AND p_paciente_id = ANY (identidad.pacientes_accesibles(false, false))
       AND NOT p_paciente_id = ANY (identidad.pacientes_accesibles(false, true))
  ),
  agentes_ocultos AS (
    SELECT principio_id, NULL::uuid AS clase_id FROM ocultos
    UNION
    SELECT NULL, pc.clase_id FROM vademecum.principios_clases pc JOIN ocultos o USING (principio_id)
  ),
  agentes_nuevos AS (
    SELECT unnest(p_principios) AS principio_id, NULL::uuid AS clase_id
    UNION
    SELECT NULL, pc.clase_id FROM vademecum.principios_clases pc WHERE pc.principio_id = ANY (p_principios)
  )
  SELECT max(x.severidad)
    FROM (
      SELECT i.severidad
        FROM vademecum.interacciones i
       WHERE i.activa
         AND (   (    EXISTS (SELECT 1 FROM agentes_nuevos n WHERE n.principio_id = i.principio_a_id OR n.clase_id = i.clase_a_id)
                  AND EXISTS (SELECT 1 FROM agentes_ocultos o WHERE o.principio_id = i.principio_b_id OR o.clase_id = i.clase_b_id))
              OR (    EXISTS (SELECT 1 FROM agentes_ocultos o WHERE o.principio_id = i.principio_a_id OR o.clase_id = i.clase_a_id)
                  AND EXISTS (SELECT 1 FROM agentes_nuevos n WHERE n.principio_id = i.principio_b_id OR n.clase_id = i.clase_b_id)))
      UNION ALL
      SELECT 'grave'::vademecum.severidad_interaccion
        FROM ocultos o
       WHERE o.principio_id = ANY (p_principios)
      UNION ALL
      SELECT 'moderada'::vademecum.severidad_interaccion
        FROM agentes_ocultos o
        JOIN agentes_nuevos n ON n.clase_id = o.clase_id
        JOIN vademecum.clases c ON c.id = o.clase_id
       WHERE c.alerta_duplicidad
    ) AS x;
$$;

-- -----------------------------------------------------------------------------
-- Row-Level Security
-- -----------------------------------------------------------------------------
ALTER TABLE clinica.tratamientos ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.tramos_pauta ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.tomas        ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.avisos_toma  ENABLE ROW LEVEL SECURITY;  -- sin políticas: solo la función de avisos

-- Tratamientos: misma matriz que eventos y estudios.
CREATE POLICY tratamientos_api_lectura ON clinica.tratamientos
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY tratamientos_api_alta ON clinica.tratamientos
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY tratamientos_api_modificacion ON clinica.tratamientos
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

-- Tramos y tomas heredan la visibilidad de su tratamiento: la subconsulta
-- corre con RLS, así que solo encuentra los tratamientos que el actor ve.
CREATE POLICY tramos_pauta_api_lectura ON clinica.tramos_pauta
  FOR SELECT TO nexia_api
  USING (EXISTS (SELECT 1 FROM clinica.tratamientos t WHERE t.id = tramos_pauta.tratamiento_id));

CREATE POLICY tomas_api_lectura ON clinica.tomas
  FOR SELECT TO nexia_api
  USING (EXISTS (
    SELECT 1 FROM clinica.tratamientos t
     WHERE t.id = tomas.tratamiento_id AND t.paciente_id = tomas.paciente_id));

-- Escribir una toma exige poder escribir su tratamiento (con o sin reservados).
CREATE POLICY tomas_api_alta ON clinica.tomas
  FOR INSERT TO nexia_api
  WITH CHECK (EXISTS (
    SELECT 1 FROM clinica.tratamientos t
     WHERE t.id = tomas.tratamiento_id AND t.paciente_id = tomas.paciente_id
       AND (   t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
            OR (NOT t.es_reservado AND t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[])))));

CREATE POLICY tomas_api_modificacion ON clinica.tomas
  FOR UPDATE TO nexia_api
  USING (EXISTS (
    SELECT 1 FROM clinica.tratamientos t
     WHERE t.id = tomas.tratamiento_id AND t.paciente_id = tomas.paciente_id
       AND (   t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
            OR (NOT t.es_reservado AND t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[])))))
  WITH CHECK (EXISTS (
    SELECT 1 FROM clinica.tratamientos t
     WHERE t.id = tomas.tratamiento_id AND t.paciente_id = tomas.paciente_id
       AND (   t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
            OR (NOT t.es_reservado AND t.paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[])))));

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
-- El vademécum es dato de referencia: la API y los workers solo lo leen; se
-- carga con el rol dueño (semillas o importación).
GRANT USAGE ON SCHEMA vademecum TO nexia_api, nexia_worker_clinico;
GRANT SELECT ON ALL TABLES IN SCHEMA vademecum TO nexia_api, nexia_worker_clinico;

GRANT SELECT, INSERT, UPDATE ON clinica.tratamientos, clinica.tomas TO nexia_api;
GRANT SELECT ON clinica.tramos_pauta TO nexia_api;

REVOKE EXECUTE ON FUNCTION
  clinica.tg_tratamientos_tramo(),
  clinica.avisar_tomas_sin_registrar(),
  clinica.interaccion_con_reservados(uuid, uuid[])
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  clinica.avisar_tomas_sin_registrar(),
  clinica.interaccion_con_reservados(uuid, uuid[])
TO nexia_api;
