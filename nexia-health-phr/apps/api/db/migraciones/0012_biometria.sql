-- =============================================================================
-- Nexia Health PHR · 0012 · Módulo E: IoT y biometría
-- -----------------------------------------------------------------------------
-- 1) Registros biométricos (clinica.registros_biometricos): glucemia, peso,
--    composición corporal, presión, frecuencia cardíaca, saturación,
--    temperatura y pasos, con su origen: carga manual, Apple Salud
--    (HealthKit), Health Connect o un equipo Bluetooth. Cada tipo se guarda
--    en una sola unidad (ver clinica.valor_biometrico_plausible); las
--    conversiones se hacen al recibir el dato.
--    Un monitor continuo de glucosa genera ~290 lecturas por día, así que la
--    tabla se particiona por mes de medición (UTC). Las particiones viven en el
--    esquema `particiones`, al que la API no tiene acceso: siempre se lee y se
--    escribe por la tabla madre, que es la que tiene RLS.
-- 2) Equipos Bluetooth vinculados (clinica.dispositivos_biometricos): marca,
--    modelo, número de serie, usuario dentro del equipo (balanzas y
--    tensiómetros multiusuario) y la última lectura recibida, para pedirle al
--    equipo solo las nuevas.
-- 3) Valores críticos: al registrarse una medición de las últimas 24 horas en
--    un nivel crítico (p. ej. glucemia < 54 mg/dL) se publica un evento en el
--    outbox para avisar. Los umbrales son un punto de partida conservador que
--    deben revisar profesionales de la salud.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS particiones;
COMMENT ON SCHEMA particiones IS
  'Particiones de tablas grandes. Solo el rol dueño accede directamente; la API usa la tabla madre, con RLS.';

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
-- Unidad de cada tipo (la misma que usan las reglas del motor):
--   glucemia mg/dL · peso, masa_muscular, masa_magra kg · imc kg/m2 ·
--   grasa_corporal % · presion_arterial mmHg (valor = sistólica,
--   valor_secundario = diastólica) · frecuencia_cardiaca(_reposo) lpm ·
--   saturacion_oxigeno % · temperatura °C · pasos: cantidad en el intervalo.
CREATE TYPE clinica.tipo_biometrico AS ENUM (
  'glucemia', 'peso', 'imc', 'grasa_corporal', 'masa_muscular', 'masa_magra',
  'presion_arterial', 'frecuencia_cardiaca', 'frecuencia_cardiaca_reposo',
  'saturacion_oxigeno', 'temperatura', 'pasos'
);

CREATE TYPE clinica.origen_biometrico AS ENUM ('manual', 'healthkit', 'health_connect', 'bluetooth');

-- Quién dio de baja el registro: la persona (en Nexia) o la plataforma de
-- origen (lo borró en Apple Salud o Health Connect). Lo que la persona borró
-- no vuelve aunque la plataforma lo reenvíe.
CREATE TYPE clinica.motivo_baja_biometrica AS ENUM ('usuario', 'origen');

-- Servicio Bluetooth (GATT) que expone el equipo.
CREATE TYPE clinica.servicio_bluetooth AS ENUM (
  'glucosa', 'balanza', 'composicion_corporal', 'presion_arterial', 'termometro', 'frecuencia_cardiaca'
);

-- -----------------------------------------------------------------------------
-- Rangos
-- -----------------------------------------------------------------------------
-- Plausibilidad física (no clínica): descarta errores de unidad o de carga.
CREATE OR REPLACE FUNCTION clinica.valor_biometrico_plausible(
  p_tipo clinica.tipo_biometrico, p_valor numeric, p_secundario numeric
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
RETURN CASE
  WHEN p_tipo = 'presion_arterial' THEN
       p_secundario IS NOT NULL
   AND p_valor BETWEEN 20 AND 300
   AND p_secundario BETWEEN 10 AND 300
   AND p_valor >= p_secundario
  ELSE
       p_secundario IS NULL
   AND CASE p_tipo
         WHEN 'glucemia'                   THEN p_valor BETWEEN 10 AND 1000
         WHEN 'peso'                       THEN p_valor BETWEEN 0.5 AND 500
         WHEN 'imc'                        THEN p_valor BETWEEN 5 AND 150
         WHEN 'grasa_corporal'             THEN p_valor BETWEEN 0.5 AND 90
         WHEN 'masa_muscular'              THEN p_valor BETWEEN 0.5 AND 300
         WHEN 'masa_magra'                 THEN p_valor BETWEEN 0.5 AND 300
         WHEN 'frecuencia_cardiaca'        THEN p_valor BETWEEN 20 AND 300
         WHEN 'frecuencia_cardiaca_reposo' THEN p_valor BETWEEN 20 AND 300
         WHEN 'saturacion_oxigeno'         THEN p_valor BETWEEN 30 AND 100
         WHEN 'temperatura'                THEN p_valor BETWEEN 25 AND 45
         WHEN 'pasos'                      THEN p_valor BETWEEN 0 AND 200000 AND p_valor = trunc(p_valor)
         ELSE false
       END
END;

-- Nivel crítico de una medición, o NULL. Los mismos umbrales usa la API
-- (src/modulos/biometria/evaluacion.ts); una prueba e2e compara ambos.
--   glucemia: < 54 mg/dL (hipoglucemia nivel 2) o > 250 mg/dL (hiperglucemia nivel 2)
--   presión: sistólica >= 180 o diastólica >= 120 mmHg
--   saturación: < 90 %
--   temperatura: < 35 °C o >= 40 °C
--   frecuencia cardíaca en reposo: < 40 o > 120 lpm
CREATE OR REPLACE FUNCTION clinica.nivel_critico_biometrico(
  p_tipo clinica.tipo_biometrico, p_valor numeric, p_secundario numeric
)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
RETURN CASE p_tipo
  WHEN 'glucemia' THEN
    CASE WHEN p_valor < 54 THEN 'muy_bajo' WHEN p_valor > 250 THEN 'muy_alto' END
  WHEN 'presion_arterial' THEN
    CASE WHEN p_valor >= 180 OR p_secundario >= 120 THEN 'muy_alto' END
  WHEN 'saturacion_oxigeno' THEN
    CASE WHEN p_valor < 90 THEN 'muy_bajo' END
  WHEN 'temperatura' THEN
    CASE WHEN p_valor < 35 THEN 'muy_bajo' WHEN p_valor >= 40 THEN 'muy_alto' END
  WHEN 'frecuencia_cardiaca_reposo' THEN
    CASE WHEN p_valor < 40 THEN 'muy_bajo' WHEN p_valor > 120 THEN 'muy_alto' END
END;

-- -----------------------------------------------------------------------------
-- 2) Equipos Bluetooth vinculados
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.dispositivos_biometricos (
  id                   uuid                         PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id          uuid                         NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  servicio             clinica.servicio_bluetooth   NOT NULL,
  nombre               text                         NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  -- Identificador estable que da el sistema operativo al equipo (en iOS es
  -- propio de la app; en Android, la dirección). Sirve para reconocerlo.
  identificador_local  text                         CHECK (length(identificador_local) BETWEEN 1 AND 200),
  -- Servicio Device Information (0x180A), si el equipo lo expone.
  fabricante           text                         CHECK (length(fabricante) <= 100),
  modelo               text                         CHECK (length(modelo) <= 100),
  numero_serie         text                         CHECK (length(numero_serie) <= 100),
  firmware             text                         CHECK (length(firmware) <= 50),
  -- Índice del usuario en el equipo (User Data Service); NULL = no filtra.
  usuario_equipo       smallint                     CHECK (usuario_equipo BETWEEN 0 AND 254),
  -- Glucómetros: último número de secuencia recibido (uint16), para pedir
  -- con Record Access Control Point solo los registros nuevos.
  ultima_secuencia     integer                      CHECK (ultima_secuencia BETWEEN 0 AND 65535),
  ultima_lectura_en    timestamptz,
  desvinculado_en      timestamptz,
  creado_en            timestamptz                  NOT NULL DEFAULT now(),
  actualizado_en       timestamptz                  NOT NULL DEFAULT now(),
  CONSTRAINT dispositivos_secuencia_ck CHECK (ultima_secuencia IS NULL OR servicio = 'glucosa')
);

CREATE UNIQUE INDEX dispositivos_biometricos_identificador_uq
  ON clinica.dispositivos_biometricos (paciente_id, identificador_local)
  WHERE desvinculado_en IS NULL AND identificador_local IS NOT NULL;

CREATE INDEX dispositivos_biometricos_paciente_idx
  ON clinica.dispositivos_biometricos (paciente_id)
  WHERE desvinculado_en IS NULL;

CREATE OR REPLACE FUNCTION clinica.tg_dispositivos_biometricos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.desvinculado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El equipo % fue desvinculado', OLD.id USING ERRCODE = 'NX409', DETAIL = 'dispositivo_desvinculado';
  END IF;
  IF (NEW.paciente_id, NEW.servicio, NEW.creado_en) IS DISTINCT FROM (OLD.paciente_id, OLD.servicio, OLD.creado_en) THEN
    RAISE EXCEPTION 'El paciente y el servicio de un equipo son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER dispositivos_biometricos_10_antes
  BEFORE UPDATE ON clinica.dispositivos_biometricos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_dispositivos_biometricos_antes();

CREATE TRIGGER dispositivos_biometricos_20_actualizado_en
  BEFORE UPDATE ON clinica.dispositivos_biometricos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER dispositivos_biometricos_bloquear_borrado
  BEFORE DELETE ON clinica.dispositivos_biometricos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- -----------------------------------------------------------------------------
-- 1) Registros biométricos (particionada por mes de medición)
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.registros_biometricos (
  id                uuid                            NOT NULL DEFAULT nucleo.uuid_generate_v7(),
  paciente_id       uuid                            NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  tipo              clinica.tipo_biometrico         NOT NULL,
  medido_en         timestamptz                     NOT NULL CHECK (medido_en >= TIMESTAMPTZ '2000-01-01 00:00:00+00'),
  -- Fin del intervalo medido (pasos del día); NULL en mediciones puntuales.
  medido_hasta      timestamptz,
  -- El resumen agrupa por la fecha local en esta zona.
  zona_horaria      text                            NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  valor             numeric(10, 3)                  NOT NULL,
  valor_secundario  numeric(10, 3),
  origen            clinica.origen_biometrico       NOT NULL,
  -- Identificador en el origen (UUID de HealthKit, id de Health Connect,
  -- clave armada con la secuencia y la hora del equipo). Con el paciente y
  -- el origen identifica la medición: reenviarla actualiza, no duplica.
  origen_id         text                            CHECK (length(origen_id) BETWEEN 1 AND 200),
  dispositivo_id    uuid                            REFERENCES clinica.dispositivos_biometricos (id),
  -- App y equipo que registraron el dato, método (automático o a mano),
  -- versión y última modificación en el origen.
  fuente            jsonb                           NOT NULL DEFAULT '{}'::jsonb
                                                    CHECK (jsonb_typeof(fuente) = 'object' AND pg_column_size(fuente) <= 4096),
  -- Datos propios del tipo: momento respecto de la comida y tipo de muestra
  -- (glucemia), pulso y posición (presión), lugar (temperatura), etc.
  detalle           jsonb                           NOT NULL DEFAULT '{}'::jsonb
                                                    CHECK (jsonb_typeof(detalle) = 'object' AND pg_column_size(detalle) <= 4096),
  -- Misma medición recibida por otro origen (p. ej. el glucómetro por
  -- Bluetooth y también por Apple Salud): se guarda, pero no cuenta en los
  -- resúmenes. Sin FK: la clave de la tabla incluye medido_en.
  duplicado_de      uuid,
  nota              text                            CHECK (length(nota) <= 500),
  es_reservado      boolean                         NOT NULL DEFAULT false,
  version           integer                         NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en      timestamptz,
  motivo_baja       clinica.motivo_baja_biometrica,
  creado_en         timestamptz                     NOT NULL DEFAULT now(),
  actualizado_en    timestamptz                     NOT NULL DEFAULT now(),
  CONSTRAINT registros_biometricos_pk PRIMARY KEY (id, medido_en),
  CONSTRAINT registros_biometricos_valor_ck
    CHECK (clinica.valor_biometrico_plausible(tipo, valor, valor_secundario)),
  CONSTRAINT registros_biometricos_intervalo_ck
    CHECK (medido_hasta IS NULL OR (medido_hasta >= medido_en AND medido_hasta - medido_en <= interval '25 hours')),
  CONSTRAINT registros_biometricos_pasos_ck CHECK (tipo <> 'pasos' OR medido_hasta IS NOT NULL),
  CONSTRAINT registros_biometricos_origen_ck CHECK ((origen = 'manual') = (origen_id IS NULL)),
  CONSTRAINT registros_biometricos_dispositivo_ck CHECK ((origen = 'bluetooth') = (dispositivo_id IS NOT NULL)),
  CONSTRAINT registros_biometricos_baja_ck CHECK ((eliminado_en IS NULL) = (motivo_baja IS NULL)),
  CONSTRAINT registros_biometricos_duplicado_ck CHECK (duplicado_de IS DISTINCT FROM id)
) PARTITION BY RANGE (medido_en);

-- Consultas por paciente, tipo y período (listados, resúmenes, duplicados).
CREATE INDEX registros_biometricos_paciente_tipo_idx
  ON clinica.registros_biometricos (paciente_id, tipo, medido_en DESC)
  WHERE eliminado_en IS NULL;

-- Búsqueda por identificador de origen (incluye los dados de baja, para no
-- revivir lo que la persona borró). No puede ser UNIQUE porque no incluye la
-- clave de partición: la API la respeta con un bloqueo por paciente y origen.
CREATE INDEX registros_biometricos_origen_idx
  ON clinica.registros_biometricos (paciente_id, origen, origen_id)
  WHERE origen_id IS NOT NULL;

-- Historia importada (Apple Salud guarda años): todo lo anterior a 2026.
CREATE TABLE particiones.registros_biometricos_historico
  PARTITION OF clinica.registros_biometricos
  FOR VALUES FROM (MINVALUE) TO ('2026-01-01 00:00:00+00');

-- Crea las particiones mensuales que falten, desde enero de 2026 hasta el mes
-- de p_hasta. Crea la tabla aparte y la adjunta: ATTACH PARTITION bloquea la
-- tabla madre en un modo que no frena lecturas ni escrituras, a diferencia de
-- CREATE TABLE ... PARTITION OF. Una tarea diaria mantiene 3 meses por delante.
CREATE OR REPLACE FUNCTION clinica.asegurar_particiones_biometria(p_hasta date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_mes     date := DATE '2026-01-01';
  v_ultimo  date;
  v_nombre  text;
  v_creadas integer := 0;
BEGIN
  IF p_hasta IS NULL OR p_hasta > current_date + 730 THEN
    RAISE EXCEPTION 'Fecha fuera de rango para crear particiones' USING ERRCODE = 'NX422', DETAIL = 'fecha_invalida';
  END IF;
  v_ultimo := date_trunc('month', p_hasta)::date;

  PERFORM pg_advisory_xact_lock(hashtext('clinica.particiones_biometria'));

  WHILE v_mes <= v_ultimo LOOP
    v_nombre := 'registros_biometricos_' || to_char(v_mes, 'YYYY_MM');
    IF to_regclass(format('particiones.%I', v_nombre)) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE particiones.%I (LIKE clinica.registros_biometricos INCLUDING DEFAULTS INCLUDING CONSTRAINTS)',
        v_nombre);
      EXECUTE format(
        'ALTER TABLE clinica.registros_biometricos ATTACH PARTITION particiones.%I FOR VALUES FROM (%L) TO (%L)',
        v_nombre,
        v_mes::timestamp AT TIME ZONE 'UTC',
        (v_mes + interval '1 month')::timestamp AT TIME ZONE 'UTC');
      v_creadas := v_creadas + 1;
    END IF;
    v_mes := (v_mes + interval '1 month')::date;
  END LOOP;

  RETURN v_creadas;
END
$$;

SELECT clinica.asegurar_particiones_biometria(DATE '2027-12-01');

-- Antes de insertar o actualizar: zona horaria, fecha, versión e inmutables.
-- La fecha de medición es inmutable porque es la clave de partición: mover
-- una fila de partición la borra y la vuelve a insertar. Para corregirla se
-- da de baja el registro y se carga uno nuevo.
CREATE OR REPLACE FUNCTION clinica.tg_registros_biometricos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    BEGIN
      PERFORM now() AT TIME ZONE NEW.zona_horaria;
    EXCEPTION WHEN invalid_parameter_value THEN
      RAISE EXCEPTION 'Zona horaria desconocida' USING ERRCODE = 'NX422', DETAIL = 'zona_horaria_invalida';
    END;
    -- Margen de un día para relojes de equipos levemente adelantados.
    IF NEW.medido_en > now() + interval '1 day' THEN
      RAISE EXCEPTION 'La medición tiene fecha futura' USING ERRCODE = 'NX422', DETAIL = 'fecha_futura';
    END IF;
    NEW.version := 1;
    NEW.eliminado_en := NULL;
    NEW.motivo_baja := NULL;
    RETURN NEW;
  END IF;

  IF OLD.eliminado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El registro % fue eliminado', OLD.id USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
  END IF;
  IF (NEW.paciente_id, NEW.tipo, NEW.medido_en, NEW.origen, NEW.origen_id, NEW.dispositivo_id, NEW.zona_horaria, NEW.creado_en)
     IS DISTINCT FROM
     (OLD.paciente_id, OLD.tipo, OLD.medido_en, OLD.origen, OLD.origen_id, OLD.dispositivo_id, OLD.zona_horaria, OLD.creado_en) THEN
    RAISE EXCEPTION 'El paciente, el tipo, la fecha y el origen de una medición son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER registros_biometricos_10_antes
  BEFORE INSERT OR UPDATE ON clinica.registros_biometricos
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registros_biometricos_antes();

CREATE TRIGGER registros_biometricos_20_actualizado_en
  BEFORE UPDATE ON clinica.registros_biometricos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER registros_biometricos_bloquear_borrado
  BEFORE DELETE ON clinica.registros_biometricos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Historial: cada versión de las cargas manuales y la baja que hace la
-- persona de una medición sincronizada (quién y cuándo). Las mediciones de
-- Apple Salud, Health Connect o equipos no se versionan: su historia está en
-- el origen. No usa clinica.tg_registrar_cambio porque en una tabla
-- particionada TG_TABLE_NAME es el nombre de la partición.
ALTER TABLE clinica.historial_cambios
  DROP CONSTRAINT historial_cambios_tabla_check,
  ADD CONSTRAINT historial_cambios_tabla_check
    CHECK (tabla IN ('eventos_medicos', 'estudios', 'tratamientos', 'tomas', 'diario_nutricional', 'registros_biometricos'));

CREATE OR REPLACE FUNCTION clinica.tg_registros_biometricos_historial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO clinica.historial_cambios
    (tabla, registro_id, paciente_id, version, operacion, instantanea, actor_usuario_id)
  VALUES
    ('registros_biometricos', NEW.id, NEW.paciente_id, NEW.version, left(TG_OP, 1), to_jsonb(NEW), nucleo.usuario_actual());

  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES ('clinica.registro_biometrico.cambiado', NEW.paciente_id,
          jsonb_build_object(
            'registro_id', NEW.id,
            'version', NEW.version,
            'operacion', lower(TG_OP),
            'tipo', NEW.tipo,
            'origen', NEW.origen,
            'eliminado', NEW.eliminado_en IS NOT NULL
          ));
  RETURN NULL;
END
$$;

CREATE TRIGGER registros_biometricos_90_registrar
  AFTER INSERT OR UPDATE ON clinica.registros_biometricos
  FOR EACH ROW
  WHEN (NEW.origen = 'manual' OR NEW.motivo_baja = 'usuario')
  EXECUTE FUNCTION clinica.tg_registros_biometricos_historial();

-- Valor crítico reciente (últimas 24 h, ni duplicado ni dado de baja) →
-- evento en el outbox. Las importaciones de historia vieja no avisan. Una
-- modificación avisa solo si cambia el nivel: tampoco avisa cuando un
-- duplicado pasa a ser la medición principal porque se borró la otra (esa
-- ya había avisado).
CREATE OR REPLACE FUNCTION clinica.tg_registros_biometricos_critico()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_nivel text := clinica.nivel_critico_biometrico(NEW.tipo, NEW.valor, NEW.valor_secundario);
BEGIN
  IF v_nivel IS NULL
     OR NEW.eliminado_en IS NOT NULL
     OR NEW.duplicado_de IS NOT NULL
     OR NEW.medido_en < now() - interval '24 hours' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE'
     AND clinica.nivel_critico_biometrico(OLD.tipo, OLD.valor, OLD.valor_secundario) IS NOT DISTINCT FROM v_nivel THEN
    RETURN NULL;
  END IF;

  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES ('clinica.biometria.valor_critico', NEW.paciente_id,
          jsonb_build_object(
            'registro_id', NEW.id,
            'medido_en', NEW.medido_en,
            'tipo', NEW.tipo,
            'nivel', v_nivel,
            'origen', NEW.origen
          ));
  RETURN NULL;
END
$$;

CREATE TRIGGER registros_biometricos_91_critico
  AFTER INSERT OR UPDATE ON clinica.registros_biometricos
  FOR EACH ROW
  WHEN (clinica.nivel_critico_biometrico(NEW.tipo, NEW.valor, NEW.valor_secundario) IS NOT NULL)
  EXECUTE FUNCTION clinica.tg_registros_biometricos_critico();

-- -----------------------------------------------------------------------------
-- Row-Level Security (en las tablas madre; las particiones no son accesibles)
-- -----------------------------------------------------------------------------
ALTER TABLE clinica.registros_biometricos ENABLE ROW LEVEL SECURITY;

CREATE POLICY registros_biometricos_api_lectura ON clinica.registros_biometricos
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY registros_biometricos_api_alta ON clinica.registros_biometricos
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY registros_biometricos_api_modificacion ON clinica.registros_biometricos
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

-- Los equipos no tienen datos reservados.
ALTER TABLE clinica.dispositivos_biometricos ENABLE ROW LEVEL SECURITY;

CREATE POLICY dispositivos_biometricos_api_lectura ON clinica.dispositivos_biometricos
  FOR SELECT TO nexia_api
  USING (paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]));

CREATE POLICY dispositivos_biometricos_api_alta ON clinica.dispositivos_biometricos
  FOR INSERT TO nexia_api
  WITH CHECK (paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]));

CREATE POLICY dispositivos_biometricos_api_modificacion ON clinica.dispositivos_biometricos
  FOR UPDATE TO nexia_api
  USING (paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  WITH CHECK (paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]));

-- -----------------------------------------------------------------------------
-- Privilegios. Sin USAGE sobre el esquema particiones: la API solo llega a
-- las mediciones por la tabla madre. Los workers de IA (módulo F) recibirán
-- acceso con sus políticas.
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON clinica.registros_biometricos, clinica.dispositivos_biometricos TO nexia_api;

REVOKE EXECUTE ON FUNCTION
  clinica.tg_dispositivos_biometricos_antes(),
  clinica.tg_registros_biometricos_antes(),
  clinica.tg_registros_biometricos_historial(),
  clinica.tg_registros_biometricos_critico(),
  clinica.asegurar_particiones_biometria(date)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION clinica.asegurar_particiones_biometria(date) TO nexia_api;
