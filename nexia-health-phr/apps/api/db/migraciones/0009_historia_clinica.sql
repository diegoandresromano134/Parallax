-- =============================================================================
-- Nexia Health PHR · 0009 · Módulo B: historia clínica
-- -----------------------------------------------------------------------------
-- 1) Reglas declarativas por patología (clinica.patologias.reglas). El motor
--    de reglas las combina con los parámetros de cada toggle activo.
-- 2) Eventos médicos: cirugías, internaciones, vacunas, accidentes...
-- 3) Repositorio de estudios: aquí van los metadatos; el archivo va en S3,
--    bajo una clave por paciente. La carga tiene dos pasos:
--    pendiente_carga → disponible, después de verificar el objeto.
-- 4) Historial de cambios de eventos y estudios, cupo de almacenamiento por
--    familia y purga de archivos (cargas abandonadas y estudios eliminados).
--
-- Eventos y estudios se eliminan en forma lógica (eliminado_en): la fila se
-- conserva con su historial. El archivo de un estudio eliminado se purga del
-- almacenamiento con una tarea periódica.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Reglas declarativas del motor
-- -----------------------------------------------------------------------------
-- Lista de reglas; la interpreta src/modulos/historia-clinica/motor-reglas.ts.
-- Cada regla tiene un `tipo` y, opcionalmente, `si` (nombre de un parámetro
-- booleano del toggle que la habilita). Los valores numéricos pueden ser
-- literales o {"parametro": "<nombre>"}.
ALTER TABLE clinica.patologias
  ADD COLUMN reglas jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(reglas) = 'array');

-- Si cambian las reglas o el esquema de parámetros, sube version_reglas y se
-- publica un evento: invalida las cachés del motor para esa patología.
CREATE OR REPLACE FUNCTION clinica.tg_patologias_version_reglas()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.reglas IS DISTINCT FROM OLD.reglas
     OR NEW.esquema_parametros IS DISTINCT FROM OLD.esquema_parametros THEN
    NEW.version_reglas := OLD.version_reglas + 1;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER patologias_10_version_reglas
  BEFORE UPDATE ON clinica.patologias
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_patologias_version_reglas();

CREATE OR REPLACE FUNCTION clinica.tg_patologias_reglas_cambiadas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES ('clinica.patologia.reglas_cambiadas', NEW.id,
          jsonb_build_object('patologia', NEW.codigo, 'version_reglas', NEW.version_reglas));
  RETURN NULL;
END
$$;

CREATE TRIGGER patologias_90_reglas_cambiadas
  AFTER UPDATE ON clinica.patologias
  FOR EACH ROW
  WHEN (NEW.version_reglas IS DISTINCT FROM OLD.version_reglas)
  EXECUTE FUNCTION clinica.tg_patologias_reglas_cambiadas();

-- -----------------------------------------------------------------------------
-- Historial genérico de cambios (eventos médicos y estudios)
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.historial_cambios (
  id                uuid        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  tabla             text        NOT NULL CHECK (tabla IN ('eventos_medicos', 'estudios')),
  registro_id       uuid        NOT NULL,
  paciente_id       uuid        NOT NULL,
  version           integer     NOT NULL,
  operacion         char(1)     NOT NULL CHECK (operacion IN ('I', 'U')),
  instantanea       jsonb       NOT NULL,  -- fila completa tras el cambio
  actor_usuario_id  uuid,                  -- sin FK: no se cruza al esquema identidad
  registrado_en     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT historial_cambios_version_uq UNIQUE (tabla, registro_id, version)
);

CREATE INDEX historial_cambios_paciente_idx
  ON clinica.historial_cambios (paciente_id, registrado_en DESC);

CREATE TRIGGER historial_cambios_solo_insercion
  BEFORE UPDATE ON clinica.historial_cambios
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_solo_insercion();

CREATE TRIGGER historial_cambios_bloquear_borrado
  BEFORE DELETE ON clinica.historial_cambios
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Después de insertar o actualizar: historial + evento en el outbox.
-- TG_ARGV[0] = tipo del evento. SECURITY DEFINER: la API no puede escribir
-- el historial ni el outbox directamente.
CREATE OR REPLACE FUNCTION clinica.tg_registrar_cambio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_fila jsonb := to_jsonb(NEW);
BEGIN
  INSERT INTO clinica.historial_cambios
    (tabla, registro_id, paciente_id, version, operacion, instantanea, actor_usuario_id)
  VALUES
    (TG_TABLE_NAME, NEW.id, NEW.paciente_id, NEW.version, left(TG_OP, 1), v_fila, nucleo.usuario_actual());

  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES (TG_ARGV[0], NEW.paciente_id,
          jsonb_strip_nulls(jsonb_build_object(
            'registro_id', NEW.id,
            'version', NEW.version,
            'operacion', lower(TG_OP),
            'tipo', v_fila ->> 'tipo',
            'estado', v_fila ->> 'estado',
            'eliminado', NEW.eliminado_en IS NOT NULL
          )));
  RETURN NULL;
END
$$;

-- -----------------------------------------------------------------------------
-- 2) Eventos médicos
-- -----------------------------------------------------------------------------
CREATE TYPE clinica.tipo_evento_medico AS ENUM (
  'cirugia', 'internacion', 'vacuna', 'accidente', 'consulta', 'diagnostico', 'otro'
);

-- Muchas fechas de la historia se recuerdan aproximadas ("en 2015", "marzo
-- de 2019"). Se guarda el primer día del período y la precisión.
CREATE TYPE clinica.precision_fecha AS ENUM ('dia', 'mes', 'anio');

CREATE TABLE clinica.eventos_medicos (
  id                uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id       uuid                        NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  tipo              clinica.tipo_evento_medico  NOT NULL,
  titulo            text                        NOT NULL CHECK (length(btrim(titulo)) BETWEEN 1 AND 200),
  fecha             date                        NOT NULL CHECK (fecha >= DATE '1900-01-01'),
  precision_fecha   clinica.precision_fecha     NOT NULL DEFAULT 'dia',
  fecha_fin         date,                       -- p. ej. alta de una internación
  descripcion       text                        CHECK (length(descripcion) <= 4000),
  profesional       text                        CHECK (length(btrim(profesional)) BETWEEN 1 AND 200),
  institucion       text                        CHECK (length(btrim(institucion)) BETWEEN 1 AND 200),
  -- Datos propios del tipo (p. ej. vacuna: dosis y lote), validados por la API.
  detalles          jsonb                       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detalles) = 'object'),
  -- Patología relacionada (opcional). Si es sensible, el evento nace reservado.
  patologia_id      uuid                        REFERENCES clinica.patologias (id) ON DELETE RESTRICT,
  es_reservado      boolean                     NOT NULL,  -- por defecto = patologias.es_sensible
  origen            clinica.origen_dato         NOT NULL DEFAULT 'autodeclarado',
  version           integer                     NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en      timestamptz,
  creado_en         timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en    timestamptz                 NOT NULL DEFAULT now(),
  -- Destino de la FK compuesta de estudios: un estudio solo puede vincularse
  -- a un evento del mismo paciente.
  CONSTRAINT eventos_medicos_id_paciente_uq UNIQUE (id, paciente_id),
  CONSTRAINT eventos_medicos_fecha_fin_ck CHECK (fecha_fin IS NULL OR fecha_fin >= fecha),
  CONSTRAINT eventos_medicos_precision_ck CHECK (
       precision_fecha = 'dia'
    OR (precision_fecha = 'mes'  AND extract(day FROM fecha) = 1)
    OR (precision_fecha = 'anio' AND extract(day FROM fecha) = 1 AND extract(month FROM fecha) = 1)
  )
);

CREATE INDEX eventos_medicos_paciente_idx
  ON clinica.eventos_medicos (paciente_id, fecha DESC)
  WHERE eliminado_en IS NULL;

CREATE OR REPLACE FUNCTION clinica.tg_eventos_medicos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_sensible boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT p.es_sensible INTO v_sensible FROM clinica.patologias p WHERE p.id = NEW.patologia_id;
    NEW.es_reservado := coalesce(NEW.es_reservado, v_sensible, false);
    NEW.version := 1;
    NEW.eliminado_en := NULL;
    RETURN NEW;
  END IF;

  IF OLD.eliminado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El evento médico % fue eliminado', OLD.id
      USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
  END IF;
  IF NEW.paciente_id <> OLD.paciente_id THEN
    RAISE EXCEPTION 'paciente_id es inmutable' USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER eventos_medicos_10_antes
  BEFORE INSERT OR UPDATE ON clinica.eventos_medicos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_eventos_medicos_antes();

CREATE TRIGGER eventos_medicos_20_actualizado_en
  BEFORE UPDATE ON clinica.eventos_medicos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER eventos_medicos_bloquear_borrado
  BEFORE DELETE ON clinica.eventos_medicos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

CREATE TRIGGER eventos_medicos_90_registrar
  AFTER INSERT OR UPDATE ON clinica.eventos_medicos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registrar_cambio('clinica.evento_medico.cambiado');

-- -----------------------------------------------------------------------------
-- 3) Repositorio de estudios
-- -----------------------------------------------------------------------------
CREATE TYPE clinica.tipo_estudio AS ENUM (
  'laboratorio', 'imagen', 'informe', 'receta', 'certificado', 'otro'
);

CREATE TYPE clinica.estado_estudio AS ENUM (
  'pendiente_carga',  -- registrado; el cliente todavía no subió (o no confirmó) el archivo
  'disponible'        -- el objeto existe y coincide con el tamaño y el SHA-256 declarados
);

CREATE TABLE clinica.estudios (
  id                  uuid                    PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id         uuid                    NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  evento_medico_id    uuid,
  tipo                clinica.tipo_estudio    NOT NULL,
  titulo              text                    NOT NULL CHECK (length(btrim(titulo)) BETWEEN 1 AND 200),
  fecha_estudio       date                    CHECK (fecha_estudio >= DATE '1900-01-01'),
  descripcion         text                    CHECK (length(descripcion) <= 4000),
  es_reservado        boolean                 NOT NULL,  -- por defecto = el del evento vinculado
  origen              clinica.origen_dato     NOT NULL DEFAULT 'autodeclarado',
  estado              clinica.estado_estudio  NOT NULL DEFAULT 'pendiente_carga',

  -- Archivo. La clave se deriva de los ids: no depende de datos del cliente.
  clave_objeto        text                    NOT NULL
                      GENERATED ALWAYS AS ('pacientes/' || paciente_id::text || '/estudios/' || id::text) STORED,
  nombre_archivo      text                    NOT NULL CHECK (
                        length(nombre_archivo) BETWEEN 1 AND 255
                        AND nombre_archivo !~ '[/\\[:cntrl:]]'
                      ),
  tipo_contenido      text                    NOT NULL CHECK (tipo_contenido IN (
                        'application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/dicom'
                      )),
  tamanio_bytes       bigint                  NOT NULL CHECK (tamanio_bytes BETWEEN 1 AND 52428800), -- 50 MiB
  sha256              bytea                   NOT NULL CHECK (octet_length(sha256) = 32),
  cargado_en          timestamptz,
  archivo_purgado_en  timestamptz,            -- el objeto se borró del almacenamiento

  version             integer                 NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en        timestamptz,
  creado_en           timestamptz             NOT NULL DEFAULT now(),
  actualizado_en      timestamptz             NOT NULL DEFAULT now(),

  CONSTRAINT estudios_evento_fk FOREIGN KEY (evento_medico_id, paciente_id)
    REFERENCES clinica.eventos_medicos (id, paciente_id) ON DELETE RESTRICT,
  CONSTRAINT estudios_cargado_ck CHECK ((estado = 'disponible') = (cargado_en IS NOT NULL)),
  CONSTRAINT estudios_purgado_ck CHECK (archivo_purgado_en IS NULL OR eliminado_en IS NOT NULL)
);

-- El mismo archivo no se guarda dos veces para el mismo paciente.
CREATE UNIQUE INDEX estudios_paciente_sha256_uq
  ON clinica.estudios (paciente_id, sha256)
  WHERE eliminado_en IS NULL;

-- Listado por paciente y suma del espacio usado.
CREATE INDEX estudios_paciente_idx
  ON clinica.estudios (paciente_id, fecha_estudio DESC)
  INCLUDE (tamanio_bytes)
  WHERE eliminado_en IS NULL;

CREATE INDEX estudios_evento_idx
  ON clinica.estudios (evento_medico_id)
  WHERE evento_medico_id IS NOT NULL;

CREATE INDEX estudios_cargas_pendientes_idx
  ON clinica.estudios (actualizado_en)
  WHERE estado = 'pendiente_carga' AND eliminado_en IS NULL;

CREATE INDEX estudios_por_purgar_idx
  ON clinica.estudios (eliminado_en)
  WHERE eliminado_en IS NOT NULL AND archivo_purgado_en IS NULL;

CREATE OR REPLACE FUNCTION clinica.tg_estudios_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_evento_reservado boolean;
  -- clave_objeto es generada: en un trigger BEFORE todavía no tiene valor.
  v_ignorar CONSTANT text[] := ARRAY['archivo_purgado_en', 'version', 'actualizado_en', 'clave_objeto'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.evento_medico_id IS NOT NULL THEN
      SELECT e.es_reservado INTO v_evento_reservado
        FROM clinica.eventos_medicos e
       WHERE e.id = NEW.evento_medico_id;
    END IF;
    NEW.es_reservado := coalesce(NEW.es_reservado, v_evento_reservado, false);
    NEW.estado := 'pendiente_carga';
    NEW.cargado_en := NULL;
    NEW.archivo_purgado_en := NULL;
    NEW.eliminado_en := NULL;
    NEW.version := 1;
    RETURN NEW;
  END IF;

  -- Un estudio eliminado solo admite que se marque su archivo como purgado.
  IF OLD.eliminado_en IS NOT NULL THEN
    IF OLD.archivo_purgado_en IS NOT NULL
       OR NEW.archivo_purgado_en IS NULL
       OR (to_jsonb(NEW) - v_ignorar) IS DISTINCT FROM (to_jsonb(OLD) - v_ignorar) THEN
      RAISE EXCEPTION 'El estudio % fue eliminado', OLD.id
        USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
    END IF;
  END IF;

  -- La identidad del archivo no cambia: otro archivo es otro estudio.
  IF (NEW.paciente_id, NEW.sha256, NEW.tamanio_bytes)
     IS DISTINCT FROM (OLD.paciente_id, OLD.sha256, OLD.tamanio_bytes) THEN
    RAISE EXCEPTION 'El paciente y el archivo de un estudio son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;

  IF OLD.estado = 'disponible' THEN
    IF NEW.estado <> 'disponible' OR NEW.tipo_contenido <> OLD.tipo_contenido THEN
      RAISE EXCEPTION 'El archivo del estudio % ya fue verificado', OLD.id
        USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
    END IF;
    NEW.cargado_en := OLD.cargado_en;
  ELSIF NEW.estado = 'disponible' THEN
    NEW.cargado_en := now();
  END IF;

  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER estudios_10_antes
  BEFORE INSERT OR UPDATE ON clinica.estudios
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_estudios_antes();

CREATE TRIGGER estudios_20_actualizado_en
  BEFORE UPDATE ON clinica.estudios
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER estudios_bloquear_borrado
  BEFORE DELETE ON clinica.estudios
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

CREATE TRIGGER estudios_90_registrar
  AFTER INSERT OR UPDATE ON clinica.estudios
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registrar_cambio('clinica.estudio.cambiado');

-- -----------------------------------------------------------------------------
-- 4) Cupo de almacenamiento y purga de archivos
-- -----------------------------------------------------------------------------

-- Bytes que el paciente todavía puede cargar. El cupo es de la familia
-- (planes.almacenamiento_mb) y lo comparten sus integrantes activos; cuenta
-- todo estudio no eliminado, incluidas las cargas pendientes. Si la persona
-- está en más de una familia con suscripción vigente, vale la de más espacio
-- libre. NULL = ninguna familia con suscripción vigente.
CREATE OR REPLACE FUNCTION facturacion.almacenamiento_disponible(p_paciente_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH familias AS (
    SELECT DISTINCT mf.familia_id, pl.almacenamiento_mb
      FROM identidad.usuarios u
      JOIN identidad.miembros_familia mf
        ON mf.usuario_id = u.id AND mf.estado = 'activa'
      JOIN facturacion.suscripciones s
        ON s.familia_id = mf.familia_id
       AND s.estado IN ('pendiente_pago', 'prueba', 'activa', 'en_mora')
      JOIN facturacion.planes pl ON pl.id = s.plan_id
     WHERE u.paciente_id = p_paciente_id
       AND u.eliminado_en IS NULL
  )
  SELECT max(
           f.almacenamiento_mb::bigint * 1048576
           - coalesce((
               SELECT sum(e.tamanio_bytes)
                 FROM identidad.miembros_familia m
                 JOIN identidad.usuarios u ON u.id = m.usuario_id
                 JOIN clinica.estudios e
                   ON e.paciente_id = u.paciente_id AND e.eliminado_en IS NULL
                WHERE m.familia_id = f.familia_id
                  AND m.estado = 'activa'
             ), 0)
         )
    FROM familias f;
$$;

-- Cargas iniciadas y nunca confirmadas: se eliminan (lógicamente) para que
-- liberen cupo; su objeto, si llegó a subirse, se purga después.
CREATE OR REPLACE FUNCTION clinica.descartar_cargas_vencidas(p_antiguedad interval DEFAULT interval '1 day')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cantidad integer;
BEGIN
  UPDATE clinica.estudios e
     SET eliminado_en = now()
   WHERE e.estado = 'pendiente_carga'
     AND e.eliminado_en IS NULL
     AND e.actualizado_en < now() - p_antiguedad;
  GET DIAGNOSTICS v_cantidad = ROW_COUNT;
  RETURN v_cantidad;
END
$$;

-- Objetos a borrar del almacenamiento: estudios eliminados cuyo archivo
-- sigue ahí. La tarea los borra y luego llama a marcar_archivos_purgados.
CREATE OR REPLACE FUNCTION clinica.archivos_para_purgar(p_limite integer DEFAULT 100)
RETURNS TABLE (estudio_id uuid, clave_objeto text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT e.id, e.clave_objeto
    FROM clinica.estudios e
   WHERE e.eliminado_en IS NOT NULL
     AND e.archivo_purgado_en IS NULL
   ORDER BY e.eliminado_en
   LIMIT p_limite;
$$;

CREATE OR REPLACE FUNCTION clinica.marcar_archivos_purgados(p_estudio_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_cantidad integer;
BEGIN
  UPDATE clinica.estudios e
     SET archivo_purgado_en = now()
   WHERE e.id = ANY (p_estudio_ids)
     AND e.eliminado_en IS NOT NULL
     AND e.archivo_purgado_en IS NULL;
  GET DIAGNOSTICS v_cantidad = ROW_COUNT;
  RETURN v_cantidad;
END
$$;

-- -----------------------------------------------------------------------------
-- Row-Level Security (misma matriz que perfil_cronicidad, ver 0005)
-- -----------------------------------------------------------------------------
ALTER TABLE clinica.eventos_medicos   ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.estudios          ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.historial_cambios ENABLE ROW LEVEL SECURITY;

CREATE POLICY eventos_medicos_api_lectura ON clinica.eventos_medicos
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY eventos_medicos_api_alta ON clinica.eventos_medicos
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY eventos_medicos_api_modificacion ON clinica.eventos_medicos
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY estudios_api_lectura ON clinica.estudios
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY estudios_api_alta ON clinica.estudios
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY estudios_api_modificacion ON clinica.estudios
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

-- El historial (con instantáneas completas) solo lo ve quien tiene control pleno.
CREATE POLICY historial_cambios_api_lectura ON clinica.historial_cambios
  FOR SELECT TO nexia_api
  USING (paciente_id = ANY ((SELECT identidad.pacientes_a_cargo())::uuid[]));

-- -----------------------------------------------------------------------------
-- Privilegios. Los workers de IA (módulos E y F) no reciben acceso a eventos
-- ni estudios todavía: se definirá con sus políticas.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON clinica.eventos_medicos, clinica.estudios TO nexia_api;
GRANT SELECT ON clinica.historial_cambios TO nexia_api;

REVOKE EXECUTE ON FUNCTION
  clinica.tg_registrar_cambio(),
  clinica.tg_patologias_reglas_cambiadas(),
  facturacion.almacenamiento_disponible(uuid),
  clinica.descartar_cargas_vencidas(interval),
  clinica.archivos_para_purgar(integer),
  clinica.marcar_archivos_purgados(uuid[])
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  facturacion.almacenamiento_disponible(uuid),
  clinica.descartar_cargas_vencidas(interval),
  clinica.archivos_para_purgar(integer),
  clinica.marcar_archivos_purgados(uuid[])
TO nexia_api;
