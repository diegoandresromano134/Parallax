-- =============================================================================
-- Nexia Health PHR · 0003 · Facturación y créditos de IA (Módulo A)
-- -----------------------------------------------------------------------------
-- Decisiones:
--   * El usuario NO ve tokens: ve "créditos". Cada funcionalidad/modelo tiene
--     una tarifa (tokens -> créditos). Así se puede cambiar de proveedor o de
--     modelo, o cobrar OCR por página, sin cambiar los planes.
--   * El saldo es de la FAMILIA y por período de facturación (saldos_ia).
--   * Patrón reservar -> confirmar/liberar con clave de idempotencia
--     (solicitud_id). La reserva es un UPDATE condicional atómico: dos miembros
--     de la familia no pueden gastar el mismo crédito en paralelo.
--   * Las mutaciones de saldo solo se hacen por funciones SECURITY DEFINER:
--     la API no tiene UPDATE directo sobre saldos ni sobre el log de consumo.
--   * La falta de créditos NUNCA bloquea funciones de seguridad del paciente
--     (alarmas de medicación, alertas de glucosa, interacciones): esas son
--     deterministas y no pasan por este circuito.
-- =============================================================================

CREATE TYPE facturacion.estado_suscripcion AS ENUM ('prueba', 'activa', 'en_mora', 'cancelada', 'expirada');
CREATE TYPE facturacion.proveedor_pago     AS ENUM ('mercado_pago', 'stripe', 'manual');
CREATE TYPE facturacion.estado_consumo     AS ENUM ('reservado', 'confirmado', 'liberado');
CREATE TYPE facturacion.estado_compra      AS ENUM ('pendiente', 'aprobada', 'rechazada', 'reembolsada');
CREATE TYPE facturacion.funcionalidad_ia   AS ENUM (
  'asistente_chat',
  'ocr_laboratorio',
  'interpretacion_laboratorio',
  'ocr_etiqueta',
  'vision_plato',
  'resumen_clinico',
  'transcripcion_voz'
);

-- -----------------------------------------------------------------------------
-- Planes: versionados e inmutables una vez usados (un cambio de precio o de
-- límites = nueva versión). Las suscripciones viejas conservan sus condiciones.
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.planes (
  id                     uuid          PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo                 text          NOT NULL CHECK (codigo ~ '^[a-z0-9_]{2,40}$'),
  version                integer       NOT NULL DEFAULT 1 CHECK (version >= 1),
  nombre                 text          NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  descripcion            text,
  precio_mensual         numeric(12,2) NOT NULL CHECK (precio_mensual >= 0),
  moneda                 char(3)       NOT NULL DEFAULT 'ARS' CHECK (moneda ~ '^[A-Z]{3}$'),
  creditos_ia_mensuales  integer       NOT NULL CHECK (creditos_ia_mensuales >= 0),
  max_cuentas_autonomas  smallint      NOT NULL CHECK (max_cuentas_autonomas >= 1), -- titular + co-admins + miembros
  max_dependientes       smallint      NOT NULL CHECK (max_dependientes >= 0),
  almacenamiento_mb      integer       NOT NULL CHECK (almacenamiento_mb >= 0),
  dias_prueba            smallint      NOT NULL DEFAULT 0 CHECK (dias_prueba >= 0),
  caracteristicas        jsonb         NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(caracteristicas) = 'object'),
  publico                boolean       NOT NULL DEFAULT true,  -- visible en el catálogo
  activo                 boolean       NOT NULL DEFAULT true,  -- admite nuevas suscripciones
  creado_en              timestamptz   NOT NULL DEFAULT now(),
  actualizado_en         timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT planes_codigo_version_uq UNIQUE (codigo, version)
);

CREATE TRIGGER planes_actualizado_en
  BEFORE UPDATE ON facturacion.planes
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE OR REPLACE FUNCTION facturacion.tg_plan_inmutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.codigo, NEW.version, NEW.precio_mensual, NEW.moneda, NEW.creditos_ia_mensuales,
      NEW.max_cuentas_autonomas, NEW.max_dependientes, NEW.almacenamiento_mb)
     IS DISTINCT FROM
     (OLD.codigo, OLD.version, OLD.precio_mensual, OLD.moneda, OLD.creditos_ia_mensuales,
      OLD.max_cuentas_autonomas, OLD.max_dependientes, OLD.almacenamiento_mb)
     AND EXISTS (SELECT 1 FROM facturacion.suscripciones s WHERE s.plan_id = OLD.id)
  THEN
    RAISE EXCEPTION 'El plan %/v% tiene suscripciones: publicar una versión nueva', OLD.codigo, OLD.version
      USING ERRCODE = 'NX409';
  END IF;
  RETURN NEW;
END
$$;

-- -----------------------------------------------------------------------------
-- Suscripciones: una vigente por familia.
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.suscripciones (
  id                        uuid                           PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  familia_id                uuid                           NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  plan_id                   uuid                           NOT NULL REFERENCES facturacion.planes (id) ON DELETE RESTRICT,
  estado                    facturacion.estado_suscripcion NOT NULL,
  periodo_actual_inicio     timestamptz                    NOT NULL,
  periodo_actual_fin        timestamptz                    NOT NULL,
  prueba_hasta              timestamptz,
  cancelar_al_fin_periodo   boolean                        NOT NULL DEFAULT false,
  cancelada_en              timestamptz,
  proveedor_pago            facturacion.proveedor_pago,
  proveedor_suscripcion_id  text,
  creado_en                 timestamptz                    NOT NULL DEFAULT now(),
  actualizado_en            timestamptz                    NOT NULL DEFAULT now(),
  CONSTRAINT suscripciones_periodo_ck CHECK (periodo_actual_fin > periodo_actual_inicio),
  CONSTRAINT suscripciones_prueba_ck CHECK (estado <> 'prueba' OR prueba_hasta IS NOT NULL),
  CONSTRAINT suscripciones_cancelacion_ck CHECK (estado <> 'cancelada' OR cancelada_en IS NOT NULL),
  CONSTRAINT suscripciones_proveedor_ck CHECK (proveedor_suscripcion_id IS NULL OR proveedor_pago IS NOT NULL)
);

CREATE UNIQUE INDEX suscripciones_vigente_por_familia_uq
  ON facturacion.suscripciones (familia_id)
  WHERE estado IN ('prueba', 'activa', 'en_mora');

CREATE UNIQUE INDEX suscripciones_proveedor_uq
  ON facturacion.suscripciones (proveedor_pago, proveedor_suscripcion_id)
  WHERE proveedor_suscripcion_id IS NOT NULL;

CREATE INDEX suscripciones_plan_idx ON facturacion.suscripciones (plan_id);

CREATE TRIGGER suscripciones_actualizado_en
  BEFORE UPDATE ON facturacion.suscripciones
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER planes_inmutables
  BEFORE UPDATE ON facturacion.planes
  FOR EACH ROW EXECUTE FUNCTION facturacion.tg_plan_inmutable();

-- -----------------------------------------------------------------------------
-- Límites del plan al dar de alta o reactivar miembros. Bloquea la fila de la
-- familia para serializar altas concurrentes (dos co-admins invitando a la vez).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION facturacion.tg_limites_plan()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_plan     facturacion.planes;
  v_cantidad integer;
BEGIN
  IF NEW.estado <> 'activa' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.estado = 'activa'
     AND (OLD.rol = 'dependiente') = (NEW.rol = 'dependiente') THEN
    RETURN NEW; -- no cambia el cupo que ocupa
  END IF;

  PERFORM 1 FROM identidad.familias f WHERE f.id = NEW.familia_id FOR UPDATE;

  SELECT p.* INTO v_plan
    FROM facturacion.suscripciones s
    JOIN facturacion.planes p ON p.id = s.plan_id
   WHERE s.familia_id = NEW.familia_id
     AND s.estado IN ('prueba', 'activa', 'en_mora');

  IF NOT FOUND THEN
    IF NEW.rol = 'titular' THEN
      RETURN NEW; -- alta inicial de la familia: la suscripción se crea en la misma transacción
    END IF;
    RAISE EXCEPTION 'La familia % no tiene una suscripción vigente', NEW.familia_id
      USING ERRCODE = 'NX402', DETAIL = 'sin_suscripcion';
  END IF;

  IF NEW.rol = 'dependiente' THEN
    SELECT count(*) INTO v_cantidad
      FROM identidad.miembros_familia m
     WHERE m.familia_id = NEW.familia_id AND m.estado = 'activa'
       AND m.rol = 'dependiente' AND m.id <> NEW.id;
    IF v_cantidad >= v_plan.max_dependientes THEN
      RAISE EXCEPTION 'El plan % admite hasta % dependientes', v_plan.codigo, v_plan.max_dependientes
        USING ERRCODE = 'NX402', DETAIL = 'limite_dependientes';
    END IF;
  ELSE
    SELECT count(*) INTO v_cantidad
      FROM identidad.miembros_familia m
     WHERE m.familia_id = NEW.familia_id AND m.estado = 'activa'
       AND m.rol <> 'dependiente' AND m.id <> NEW.id;
    IF v_cantidad >= v_plan.max_cuentas_autonomas THEN
      RAISE EXCEPTION 'El plan % admite hasta % cuentas con app propia', v_plan.codigo, v_plan.max_cuentas_autonomas
        USING ERRCODE = 'NX402', DETAIL = 'limite_cuentas';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER miembros_limites_plan
  BEFORE INSERT OR UPDATE OF estado, rol ON identidad.miembros_familia
  FOR EACH ROW EXECUTE FUNCTION facturacion.tg_limites_plan();

-- -----------------------------------------------------------------------------
-- Saldo de créditos por familia y período. Sin solapamientos (EXCLUDE + GiST).
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.saldos_ia (
  id                    uuid        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  familia_id            uuid        NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  suscripcion_id        uuid        NOT NULL REFERENCES facturacion.suscripciones (id) ON DELETE RESTRICT,
  periodo_inicio        timestamptz NOT NULL,
  periodo_fin           timestamptz NOT NULL,
  creditos_plan         integer     NOT NULL CHECK (creditos_plan >= 0),       -- copia del plan al abrir el período
  creditos_extra        integer     NOT NULL DEFAULT 0 CHECK (creditos_extra >= 0),       -- paquetes comprados
  creditos_reservados   integer     NOT NULL DEFAULT 0 CHECK (creditos_reservados >= 0),  -- llamadas en curso
  creditos_consumidos   integer     NOT NULL DEFAULT 0 CHECK (creditos_consumidos >= 0),
  creditos_disponibles  integer     GENERATED ALWAYS AS
                          (creditos_plan + creditos_extra - creditos_reservados - creditos_consumidos) STORED,
  umbral_notificado     smallint    NOT NULL DEFAULT 0 CHECK (umbral_notificado IN (0, 80, 100)),
  creado_en             timestamptz NOT NULL DEFAULT now(),
  actualizado_en        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saldos_ia_periodo_ck CHECK (periodo_fin > periodo_inicio),
  CONSTRAINT saldos_ia_sin_solapamiento EXCLUDE USING gist (
    familia_id WITH =,
    tstzrange(periodo_inicio, periodo_fin, '[)') WITH &&
  )
);

CREATE INDEX saldos_ia_suscripcion_idx ON facturacion.saldos_ia (suscripcion_id);

CREATE TRIGGER saldos_ia_actualizado_en
  BEFORE UPDATE ON facturacion.saldos_ia
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- Tarifas: conversión de uso real (tokens, páginas, imágenes) a créditos.
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.tarifas_ia (
  id                        uuid                          PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  funcionalidad             facturacion.funcionalidad_ia  NOT NULL,
  proveedor                 text                          NOT NULL CHECK (proveedor ~ '^[a-z0-9_]{2,40}$'),
  modelo                    text                          NOT NULL CHECK (length(modelo) BETWEEN 1 AND 120),
  creditos_por_mil_entrada  numeric(10,4)                 NOT NULL DEFAULT 0 CHECK (creditos_por_mil_entrada >= 0),
  creditos_por_mil_salida   numeric(10,4)                 NOT NULL DEFAULT 0 CHECK (creditos_por_mil_salida >= 0),
  creditos_por_mil_cache    numeric(10,4)                 NOT NULL DEFAULT 0 CHECK (creditos_por_mil_cache >= 0),
  creditos_por_unidad       numeric(10,4)                 NOT NULL DEFAULT 0 CHECK (creditos_por_unidad >= 0), -- página, imagen, minuto
  creditos_minimos          integer                       NOT NULL DEFAULT 1 CHECK (creditos_minimos >= 0),
  vigente_desde             timestamptz                   NOT NULL DEFAULT now(),
  vigente_hasta             timestamptz,
  creado_en                 timestamptz                   NOT NULL DEFAULT now(),
  actualizado_en            timestamptz                   NOT NULL DEFAULT now(),
  CONSTRAINT tarifas_ia_vigencia_ck CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde),
  CONSTRAINT tarifas_ia_sin_solapamiento EXCLUDE USING gist (
    funcionalidad WITH =,
    proveedor WITH =,
    modelo WITH =,
    tstzrange(vigente_desde, vigente_hasta, '[)') WITH &&
  )
);

CREATE TRIGGER tarifas_ia_actualizado_en
  BEFORE UPDATE ON facturacion.tarifas_ia
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- consumo_ia_log: una fila por llamada a un proveedor de IA. No guarda
-- prompts, respuestas ni paciente_id: el registro de facturación no debe
-- revelar datos clínicos. solicitud_id es además el ÚNICO identificador que
-- viaja al proveedor de IA (en lugar de cualquier dato del paciente).
-- Volumen alto: preparado para particionar por mes cuando haga falta
-- (se puede adjuntar esta tabla como partición histórica).
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.consumo_ia_log (
  id                   uuid                          PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  solicitud_id         uuid                          NOT NULL UNIQUE,
  saldo_ia_id          uuid                          NOT NULL REFERENCES facturacion.saldos_ia (id) ON DELETE RESTRICT,
  familia_id           uuid                          NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  usuario_id           uuid                          NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  funcionalidad        facturacion.funcionalidad_ia  NOT NULL,
  estado               facturacion.estado_consumo    NOT NULL DEFAULT 'reservado',
  creditos_reservados  integer                       NOT NULL CHECK (creditos_reservados > 0),
  creditos_cobrados    integer                       CHECK (creditos_cobrados >= 0),
  tarifa_id            uuid                          REFERENCES facturacion.tarifas_ia (id) ON DELETE RESTRICT,
  proveedor            text,
  modelo               text,
  tokens_entrada       integer                       CHECK (tokens_entrada >= 0),
  tokens_salida        integer                       CHECK (tokens_salida >= 0),
  tokens_cache         integer                       CHECK (tokens_cache >= 0),
  unidades             integer                       CHECK (unidades >= 0),
  costo_proveedor_usd  numeric(12,6)                 CHECK (costo_proveedor_usd >= 0),
  latencia_ms          integer                       CHECK (latencia_ms >= 0),
  motivo_liberacion    text                          CHECK (length(motivo_liberacion) <= 200),
  creado_en            timestamptz                   NOT NULL DEFAULT now(),
  actualizado_en       timestamptz                   NOT NULL DEFAULT now(),
  resuelto_en          timestamptz,
  CONSTRAINT consumo_resolucion_ck CHECK ((estado = 'reservado') = (resuelto_en IS NULL)),
  CONSTRAINT consumo_confirmado_ck CHECK (
    estado <> 'confirmado' OR (creditos_cobrados IS NOT NULL AND tarifa_id IS NOT NULL)
  )
);

CREATE INDEX consumo_ia_familia_fecha_idx ON facturacion.consumo_ia_log (familia_id, creado_en DESC);
CREATE INDEX consumo_ia_saldo_idx         ON facturacion.consumo_ia_log (saldo_ia_id);
CREATE INDEX consumo_ia_usuario_idx       ON facturacion.consumo_ia_log (usuario_id, creado_en DESC);
CREATE INDEX consumo_ia_reservas_abiertas_idx
  ON facturacion.consumo_ia_log (creado_en)
  WHERE estado = 'reservado';

CREATE TRIGGER consumo_ia_log_actualizado_en
  BEFORE UPDATE ON facturacion.consumo_ia_log
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- Up-sell: paquetes de créditos y compras.
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.paquetes_creditos (
  id              uuid          PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  codigo          text          NOT NULL UNIQUE CHECK (codigo ~ '^[a-z0-9_]{2,40}$'),
  nombre          text          NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  creditos        integer       NOT NULL CHECK (creditos > 0),
  precio          numeric(12,2) NOT NULL CHECK (precio >= 0),
  moneda          char(3)       NOT NULL DEFAULT 'ARS' CHECK (moneda ~ '^[A-Z]{3}$'),
  activo          boolean       NOT NULL DEFAULT true,
  creado_en       timestamptz   NOT NULL DEFAULT now(),
  actualizado_en  timestamptz   NOT NULL DEFAULT now()
);

CREATE TRIGGER paquetes_creditos_actualizado_en
  BEFORE UPDATE ON facturacion.paquetes_creditos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TABLE facturacion.compras_creditos (
  id                    uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  familia_id            uuid                        NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  paquete_id            uuid                        NOT NULL REFERENCES facturacion.paquetes_creditos (id) ON DELETE RESTRICT,
  comprador_usuario_id  uuid                        NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  creditos              integer                     NOT NULL CHECK (creditos > 0),     -- copia al momento de comprar
  precio                numeric(12,2)               NOT NULL CHECK (precio >= 0),
  moneda                char(3)                     NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  estado                facturacion.estado_compra   NOT NULL DEFAULT 'pendiente',
  proveedor_pago        facturacion.proveedor_pago  NOT NULL,
  proveedor_pago_id     text,
  saldo_ia_id           uuid                        REFERENCES facturacion.saldos_ia (id) ON DELETE RESTRICT,
  aprobada_en           timestamptz,
  creado_en             timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en        timestamptz                 NOT NULL DEFAULT now(),
  CONSTRAINT compras_acreditacion_ck CHECK (
    (estado IN ('aprobada', 'reembolsada')) = (saldo_ia_id IS NOT NULL AND aprobada_en IS NOT NULL)
  )
);

CREATE UNIQUE INDEX compras_creditos_proveedor_uq
  ON facturacion.compras_creditos (proveedor_pago, proveedor_pago_id)
  WHERE proveedor_pago_id IS NOT NULL;

CREATE INDEX compras_creditos_familia_idx ON facturacion.compras_creditos (familia_id, creado_en DESC);

CREATE TRIGGER compras_creditos_actualizado_en
  BEFORE UPDATE ON facturacion.compras_creditos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- =============================================================================
-- Funciones de créditos (SECURITY DEFINER: único camino para mutar saldos).
-- =============================================================================

-- Abre (o devuelve) el saldo del período vigente de una suscripción. Idempotente.
-- Se llama al crear la suscripción y en cada renovación (webhook del proveedor de pago).
CREATE OR REPLACE FUNCTION facturacion.abrir_periodo_creditos(p_suscripcion_id uuid)
RETURNS facturacion.saldos_ia
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_sus    facturacion.suscripciones;
  v_plan   facturacion.planes;
  v_saldo  facturacion.saldos_ia;
BEGIN
  SELECT * INTO v_sus FROM facturacion.suscripciones s WHERE s.id = p_suscripcion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suscripción % inexistente', p_suscripcion_id USING ERRCODE = 'NX404';
  END IF;

  SELECT * INTO v_saldo
    FROM facturacion.saldos_ia s
   WHERE s.suscripcion_id = v_sus.id
     AND s.periodo_inicio = v_sus.periodo_actual_inicio
     AND s.periodo_fin = v_sus.periodo_actual_fin;
  IF FOUND THEN
    RETURN v_saldo;
  END IF;

  SELECT * INTO v_plan FROM facturacion.planes p WHERE p.id = v_sus.plan_id;

  INSERT INTO facturacion.saldos_ia (familia_id, suscripcion_id, periodo_inicio, periodo_fin, creditos_plan)
  VALUES (v_sus.familia_id, v_sus.id, v_sus.periodo_actual_inicio, v_sus.periodo_actual_fin, v_plan.creditos_ia_mensuales)
  RETURNING * INTO v_saldo;

  RETURN v_saldo;
END
$$;

-- Reserva créditos antes de llamar al proveedor de IA.
-- Errores: NX402 (sin suscripción habilitada / sin período / créditos insuficientes),
--          NX403 (el usuario no es miembro activo de la familia).
CREATE OR REPLACE FUNCTION facturacion.reservar_creditos(
  p_familia_id     uuid,
  p_usuario_id     uuid,
  p_solicitud_id   uuid,
  p_funcionalidad  facturacion.funcionalidad_ia,
  p_creditos       integer
)
RETURNS facturacion.consumo_ia_log
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_log    facturacion.consumo_ia_log;
  v_saldo  facturacion.saldos_ia;
BEGIN
  IF p_creditos IS NULL OR p_creditos <= 0 THEN
    RAISE EXCEPTION 'La reserva debe ser de al menos 1 crédito' USING ERRCODE = 'NX422';
  END IF;

  -- Idempotencia: un reintento con la misma solicitud devuelve la misma reserva.
  SELECT * INTO v_log FROM facturacion.consumo_ia_log c WHERE c.solicitud_id = p_solicitud_id;
  IF FOUND THEN
    IF v_log.familia_id <> p_familia_id OR v_log.funcionalidad <> p_funcionalidad THEN
      RAISE EXCEPTION 'solicitud_id % ya fue usada con otros datos', p_solicitud_id USING ERRCODE = 'NX409';
    END IF;
    RETURN v_log;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM identidad.miembros_familia m
     WHERE m.familia_id = p_familia_id AND m.usuario_id = p_usuario_id
       AND m.estado = 'activa' AND m.rol <> 'dependiente'
  ) THEN
    RAISE EXCEPTION 'El usuario no es miembro activo de la familia' USING ERRCODE = 'NX403';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM facturacion.suscripciones s
     WHERE s.familia_id = p_familia_id AND s.estado IN ('prueba', 'activa')
  ) THEN
    RAISE EXCEPTION 'La suscripción no habilita funciones de IA'
      USING ERRCODE = 'NX402', DETAIL = 'suscripcion_no_habilitada';
  END IF;

  -- UPDATE condicional atómico: ante concurrencia, PostgreSQL reevalúa el WHERE
  -- sobre la versión ya actualizada de la fila (READ COMMITTED).
  UPDATE facturacion.saldos_ia s
     SET creditos_reservados = s.creditos_reservados + p_creditos
   WHERE s.familia_id = p_familia_id
     AND s.periodo_inicio <= now() AND now() < s.periodo_fin
     AND s.creditos_disponibles >= p_creditos
  RETURNING * INTO v_saldo;

  IF NOT FOUND THEN
    IF NOT EXISTS (
      SELECT 1 FROM facturacion.saldos_ia s
       WHERE s.familia_id = p_familia_id AND s.periodo_inicio <= now() AND now() < s.periodo_fin
    ) THEN
      RAISE EXCEPTION 'No hay un período de créditos abierto' USING ERRCODE = 'NX402', DETAIL = 'sin_periodo';
    END IF;
    RAISE EXCEPTION 'Créditos de IA insuficientes'
      USING ERRCODE = 'NX402', DETAIL = 'creditos_insuficientes', HINT = 'ofrecer_paquete_creditos';
  END IF;

  INSERT INTO facturacion.consumo_ia_log
    (solicitud_id, saldo_ia_id, familia_id, usuario_id, funcionalidad, creditos_reservados)
  VALUES
    (p_solicitud_id, v_saldo.id, p_familia_id, p_usuario_id, p_funcionalidad, p_creditos)
  RETURNING * INTO v_log;

  RETURN v_log;
END
$$;

-- Confirma el consumo real y cobra según la tarifa vigente al momento de la
-- reserva. Idempotente. Si la reserva ya había sido liberada por vencida pero
-- la llamada sí ocurrió, se cobra igual (el costo ya existió).
-- Devuelve los créditos cobrados. Publica un evento al cruzar 80 % y 100 %.
CREATE OR REPLACE FUNCTION facturacion.confirmar_consumo(
  p_solicitud_id    uuid,
  p_proveedor       text,
  p_modelo          text,
  p_tokens_entrada  integer DEFAULT 0,
  p_tokens_salida   integer DEFAULT 0,
  p_tokens_cache    integer DEFAULT 0,
  p_unidades        integer DEFAULT 0,
  p_costo_usd       numeric DEFAULT NULL,
  p_latencia_ms     integer DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_log       facturacion.consumo_ia_log;
  v_tarifa    facturacion.tarifas_ia;
  v_saldo     facturacion.saldos_ia;
  v_creditos  integer;
  v_total     integer;
  v_uso_pct   numeric;
  v_umbral    smallint;
BEGIN
  SELECT * INTO v_log FROM facturacion.consumo_ia_log c WHERE c.solicitud_id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe la reserva %', p_solicitud_id USING ERRCODE = 'NX404';
  END IF;
  IF v_log.estado = 'confirmado' THEN
    RETURN v_log.creditos_cobrados;
  END IF;

  SELECT * INTO v_tarifa
    FROM facturacion.tarifas_ia t
   WHERE t.funcionalidad = v_log.funcionalidad
     AND t.proveedor = p_proveedor
     AND t.modelo = p_modelo
     AND t.vigente_desde <= v_log.creado_en
     AND (t.vigente_hasta IS NULL OR t.vigente_hasta > v_log.creado_en);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sin tarifa vigente para %/%/%', v_log.funcionalidad, p_proveedor, p_modelo
      USING ERRCODE = 'NX500';
  END IF;

  v_creditos := greatest(
    v_tarifa.creditos_minimos,
    ceil(
        coalesce(p_tokens_entrada, 0) * v_tarifa.creditos_por_mil_entrada / 1000.0
      + coalesce(p_tokens_salida,  0) * v_tarifa.creditos_por_mil_salida  / 1000.0
      + coalesce(p_tokens_cache,   0) * v_tarifa.creditos_por_mil_cache   / 1000.0
      + coalesce(p_unidades,       0) * v_tarifa.creditos_por_unidad
    )::integer
  );

  UPDATE facturacion.saldos_ia s
     SET creditos_reservados = s.creditos_reservados
                               - CASE WHEN v_log.estado = 'reservado' THEN v_log.creditos_reservados ELSE 0 END,
         creditos_consumidos = s.creditos_consumidos + v_creditos
   WHERE s.id = v_log.saldo_ia_id
  RETURNING * INTO v_saldo;

  UPDATE facturacion.consumo_ia_log c
     SET estado              = 'confirmado',
         creditos_cobrados   = v_creditos,
         tarifa_id           = v_tarifa.id,
         proveedor           = p_proveedor,
         modelo              = p_modelo,
         tokens_entrada      = p_tokens_entrada,
         tokens_salida       = p_tokens_salida,
         tokens_cache        = p_tokens_cache,
         unidades            = p_unidades,
         costo_proveedor_usd = p_costo_usd,
         latencia_ms         = p_latencia_ms,
         resuelto_en         = now()
   WHERE c.id = v_log.id;

  -- Umbrales de aviso (el evento dispara la notificación push con la oferta de up-sell).
  v_total := v_saldo.creditos_plan + v_saldo.creditos_extra;
  v_uso_pct := CASE WHEN v_total = 0 THEN 100 ELSE v_saldo.creditos_consumidos * 100.0 / v_total END;
  v_umbral := CASE WHEN v_uso_pct >= 100 THEN 100 WHEN v_uso_pct >= 80 THEN 80 ELSE 0 END;

  IF v_umbral > v_saldo.umbral_notificado THEN
    UPDATE facturacion.saldos_ia s SET umbral_notificado = v_umbral WHERE s.id = v_saldo.id;
    INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
    VALUES ('facturacion.creditos.umbral_alcanzado', v_saldo.familia_id,
            jsonb_build_object('saldo_ia_id', v_saldo.id, 'umbral', v_umbral,
                               'disponibles', v_saldo.creditos_disponibles));
  END IF;

  RETURN v_creditos;
END
$$;

-- Libera una reserva (la llamada falló o se canceló). Idempotente.
CREATE OR REPLACE FUNCTION facturacion.liberar_reserva(p_solicitud_id uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_log facturacion.consumo_ia_log;
BEGIN
  SELECT * INTO v_log FROM facturacion.consumo_ia_log c WHERE c.solicitud_id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_log.estado <> 'reservado' THEN
    RETURN;
  END IF;

  UPDATE facturacion.saldos_ia s
     SET creditos_reservados = s.creditos_reservados - v_log.creditos_reservados
   WHERE s.id = v_log.saldo_ia_id;

  UPDATE facturacion.consumo_ia_log c
     SET estado = 'liberado', motivo_liberacion = left(p_motivo, 200), resuelto_en = now()
   WHERE c.id = v_log.id;
END
$$;

-- Recolector de reservas huérfanas (worker caído). Ejecutar periódicamente.
CREATE OR REPLACE FUNCTION facturacion.liberar_reservas_vencidas(p_antiguedad interval DEFAULT interval '15 minutes')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_solicitud uuid;
  v_cantidad  integer := 0;
BEGIN
  FOR v_solicitud IN
    SELECT c.solicitud_id FROM facturacion.consumo_ia_log c
     WHERE c.estado = 'reservado' AND c.creado_en < now() - p_antiguedad
     ORDER BY c.creado_en
     LIMIT 1000
  LOOP
    PERFORM facturacion.liberar_reserva(v_solicitud, 'reserva_vencida');
    v_cantidad := v_cantidad + 1;
  END LOOP;
  RETURN v_cantidad;
END
$$;

-- Acredita una compra aprobada (webhook del proveedor de pago). Idempotente:
-- los webhooks se reintentan.
CREATE OR REPLACE FUNCTION facturacion.acreditar_compra(p_compra_id uuid, p_proveedor_pago_id text)
RETURNS facturacion.compras_creditos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_compra  facturacion.compras_creditos;
  v_saldo   facturacion.saldos_ia;
  v_total   integer;
BEGIN
  SELECT * INTO v_compra FROM facturacion.compras_creditos c WHERE c.id = p_compra_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compra % inexistente', p_compra_id USING ERRCODE = 'NX404';
  END IF;
  IF v_compra.estado = 'aprobada' THEN
    RETURN v_compra;
  END IF;
  IF v_compra.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'La compra % está %', p_compra_id, v_compra.estado USING ERRCODE = 'NX409';
  END IF;

  UPDATE facturacion.saldos_ia s
     SET creditos_extra = s.creditos_extra + v_compra.creditos
   WHERE s.familia_id = v_compra.familia_id
     AND s.periodo_inicio <= now() AND now() < s.periodo_fin
  RETURNING * INTO v_saldo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La familia no tiene un período de créditos abierto' USING ERRCODE = 'NX409';
  END IF;

  -- Rearma los avisos de umbral si la compra devolvió el uso por debajo de ellos.
  v_total := v_saldo.creditos_plan + v_saldo.creditos_extra;
  UPDATE facturacion.saldos_ia s
     SET umbral_notificado = CASE
           WHEN v_saldo.creditos_consumidos * 100.0 / v_total >= 100 THEN 100
           WHEN v_saldo.creditos_consumidos * 100.0 / v_total >= 80  THEN least(s.umbral_notificado, 80)
           ELSE 0 END
   WHERE s.id = v_saldo.id;

  UPDATE facturacion.compras_creditos c
     SET estado = 'aprobada', proveedor_pago_id = p_proveedor_pago_id,
         saldo_ia_id = v_saldo.id, aprobada_en = now()
   WHERE c.id = v_compra.id
  RETURNING * INTO v_compra;

  RETURN v_compra;
END
$$;
