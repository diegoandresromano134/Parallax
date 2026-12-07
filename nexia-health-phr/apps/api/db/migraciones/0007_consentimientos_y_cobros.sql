-- =============================================================================
-- Nexia Health PHR · 0007 · Consentimientos, emancipación y cobros
-- -----------------------------------------------------------------------------
-- Mercado inicial: Argentina (Ley 25.326: los datos de salud son sensibles y
-- requieren consentimiento expreso; no hay región cloud en el país, así que
-- alojar en AWS sa-east-1 es una transferencia internacional que también se
-- consiente). Proveedor de pagos inicial: Mercado Pago.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. Consentimientos (registro probatorio, inmutable salvo la revocación)
-- -----------------------------------------------------------------------------
CREATE TYPE identidad.tipo_consentimiento AS ENUM (
  'terminos',                    -- términos y condiciones del servicio
  'privacidad',                  -- política de privacidad
  'datos_salud',                 -- tratamiento de datos sensibles de salud
  'transferencia_internacional', -- alojamiento fuera de Argentina
  'procesamiento_ia'             -- envío de datos desidentificados a proveedores de IA (opcional)
);

CREATE TABLE identidad.consentimientos (
  id                       uuid                          PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  usuario_id               uuid                          NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  -- El propio titular de los datos o su representante (custodio de un dependiente).
  otorgado_por_usuario_id  uuid                          NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  tipo                     identidad.tipo_consentimiento NOT NULL,
  version                  text                          NOT NULL CHECK (version ~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$'),
  otorgado_en              timestamptz                   NOT NULL DEFAULT now(),
  revocado_en              timestamptz,
  ip                       inet,
  agente_usuario           text                          CHECK (length(agente_usuario) <= 512),
  CONSTRAINT consentimientos_version_uq UNIQUE (usuario_id, tipo, version),
  CONSTRAINT consentimientos_revocacion_ck CHECK (revocado_en IS NULL OR revocado_en >= otorgado_en)
);

CREATE INDEX consentimientos_vigentes_idx
  ON identidad.consentimientos (usuario_id, tipo)
  WHERE revocado_en IS NULL;

CREATE OR REPLACE FUNCTION identidad.tg_consentimiento_validar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.otorgado_por_usuario_id <> NEW.usuario_id
       AND NOT identidad.es_custodio(NEW.otorgado_por_usuario_id, NEW.usuario_id) THEN
      RAISE EXCEPTION 'Solo el titular de los datos o su custodio pueden consentir' USING ERRCODE = 'NX403';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: lo único que puede cambiar es la revocación, una sola vez.
  IF (NEW.usuario_id, NEW.otorgado_por_usuario_id, NEW.tipo, NEW.version, NEW.otorgado_en, NEW.ip, NEW.agente_usuario)
     IS DISTINCT FROM
     (OLD.usuario_id, OLD.otorgado_por_usuario_id, OLD.tipo, OLD.version, OLD.otorgado_en, OLD.ip, OLD.agente_usuario)
     OR OLD.revocado_en IS NOT NULL THEN
    RAISE EXCEPTION 'Un consentimiento es inmutable; solo puede revocarse una vez' USING ERRCODE = 'NX409';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER consentimientos_validar
  BEFORE INSERT OR UPDATE ON identidad.consentimientos
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_consentimiento_validar();

CREATE TRIGGER consentimientos_bloquear_borrado
  BEFORE DELETE ON identidad.consentimientos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- -----------------------------------------------------------------------------
-- B. Emancipación: invitación dirigida a un dependiente existente para que
--    tenga su propia cuenta. Al aceptarla, su cuenta pasa a autónoma y su rol
--    a "miembro", conservando toda su historia.
-- -----------------------------------------------------------------------------
ALTER TABLE identidad.invitaciones_familia
  ADD COLUMN usuario_a_vincular_id uuid REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  ADD CONSTRAINT invitaciones_emancipacion_rol_ck CHECK (usuario_a_vincular_id IS NULL OR rol_ofrecido = 'miembro');

CREATE UNIQUE INDEX invitaciones_emancipacion_pendiente_uq
  ON identidad.invitaciones_familia (usuario_a_vincular_id)
  WHERE estado = 'pendiente' AND usuario_a_vincular_id IS NOT NULL;

CREATE OR REPLACE FUNCTION identidad.tg_invitacion_validar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.usuario_a_vincular_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM identidad.miembros_familia m
      JOIN identidad.usuarios u ON u.id = m.usuario_id
     WHERE m.familia_id = NEW.familia_id
       AND m.usuario_id = NEW.usuario_a_vincular_id
       AND m.rol = 'dependiente'
       AND m.estado = 'activa'
       AND u.tipo_cuenta = 'gestionada'
  ) THEN
    RAISE EXCEPTION 'Solo se emancipa a un dependiente activo de la familia' USING ERRCODE = 'NX422';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER invitaciones_familia_validar
  BEFORE INSERT ON identidad.invitaciones_familia
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_invitacion_validar();

-- -----------------------------------------------------------------------------
-- C. pendiente_pago cuenta como suscripción vigente.
-- -----------------------------------------------------------------------------
DROP INDEX facturacion.suscripciones_vigente_por_familia_uq;
CREATE UNIQUE INDEX suscripciones_vigente_por_familia_uq
  ON facturacion.suscripciones (familia_id)
  WHERE estado IN ('pendiente_pago', 'prueba', 'activa', 'en_mora');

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
     AND s.estado IN ('pendiente_pago', 'prueba', 'activa', 'en_mora');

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

-- -----------------------------------------------------------------------------
-- D. Cobros de suscripción (historial facturable + idempotencia de renovación)
-- -----------------------------------------------------------------------------
CREATE TYPE facturacion.estado_cobro AS ENUM ('pendiente', 'aprobado', 'rechazado', 'reembolsado');

CREATE TABLE facturacion.cobros_suscripcion (
  id                  uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  suscripcion_id      uuid                        NOT NULL REFERENCES facturacion.suscripciones (id) ON DELETE RESTRICT,
  proveedor_pago      facturacion.proveedor_pago  NOT NULL,
  proveedor_cobro_id  text                        NOT NULL CHECK (length(proveedor_cobro_id) BETWEEN 1 AND 120),
  estado              facturacion.estado_cobro    NOT NULL,
  monto               numeric(12,2)               NOT NULL CHECK (monto >= 0),
  moneda              char(3)                     NOT NULL CHECK (moneda ~ '^[A-Z]{3}$'),
  -- Período que habilitó el cobro (solo si fue aprobado). Base para la factura electrónica (ARCA).
  periodo_inicio      timestamptz,
  periodo_fin         timestamptz,
  aprobado_en         timestamptz,
  creado_en           timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en      timestamptz                 NOT NULL DEFAULT now(),
  CONSTRAINT cobros_suscripcion_proveedor_uq UNIQUE (proveedor_pago, proveedor_cobro_id),
  CONSTRAINT cobros_suscripcion_periodo_ck CHECK (
    num_nulls(aprobado_en, periodo_inicio, periodo_fin) IN (0, 3)
    AND (periodo_fin IS NULL OR periodo_fin > periodo_inicio)
  )
);

CREATE INDEX cobros_suscripcion_suscripcion_idx ON facturacion.cobros_suscripcion (suscripcion_id, creado_en DESC);

CREATE TRIGGER cobros_suscripcion_actualizado_en
  BEFORE UPDATE ON facturacion.cobros_suscripcion
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- abrir_periodo_creditos, versión 2: si la familia tiene un saldo anterior que
-- sigue abierto cuando empieza el nuevo (p. ej. se volvió a suscribir antes de
-- que terminara el mes de una suscripción cancelada), ese saldo se cierra donde
-- empieza el nuevo. Los créditos del plan y los comprados vencen con su período.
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

  UPDATE facturacion.saldos_ia s
     SET periodo_fin = v_sus.periodo_actual_inicio
   WHERE s.familia_id = v_sus.familia_id
     AND s.periodo_inicio < v_sus.periodo_actual_inicio
     AND s.periodo_fin > v_sus.periodo_actual_inicio;

  SELECT * INTO v_plan FROM facturacion.planes p WHERE p.id = v_sus.plan_id;

  INSERT INTO facturacion.saldos_ia (familia_id, suscripcion_id, periodo_inicio, periodo_fin, creditos_plan)
  VALUES (v_sus.familia_id, v_sus.id, v_sus.periodo_actual_inicio, v_sus.periodo_actual_fin, v_plan.creditos_ia_mensuales)
  RETURNING * INTO v_saldo;

  RETURN v_saldo;
END
$$;

-- Aplica el resultado de un cobro informado por el proveedor. Idempotente por
-- (proveedor, cobro): un mismo cobro renueva el período una sola vez, aunque
-- el webhook llegue repetido o el cobro pase de rechazado a aprobado en un reintento.
-- Planes mensuales. "periodo_actual_*" pasa a ser el último período pagado,
-- que puede empezar en el futuro si el cobro llega antes del vencimiento.
CREATE OR REPLACE FUNCTION facturacion.registrar_cobro_suscripcion(
  p_suscripcion_id      uuid,
  p_proveedor           facturacion.proveedor_pago,
  p_proveedor_cobro_id  text,
  p_estado              facturacion.estado_cobro,
  p_monto               numeric,
  p_moneda              char(3)
)
RETURNS facturacion.suscripciones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_sus     facturacion.suscripciones;
  v_cobro   facturacion.cobros_suscripcion;
  v_inicio  timestamptz;
BEGIN
  SELECT * INTO v_sus FROM facturacion.suscripciones s WHERE s.id = p_suscripcion_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suscripción % inexistente', p_suscripcion_id USING ERRCODE = 'NX404';
  END IF;

  INSERT INTO facturacion.cobros_suscripcion (suscripcion_id, proveedor_pago, proveedor_cobro_id, estado, monto, moneda)
  VALUES (p_suscripcion_id, p_proveedor, p_proveedor_cobro_id, p_estado, p_monto, p_moneda)
  ON CONFLICT (proveedor_pago, proveedor_cobro_id)
  DO UPDATE SET estado = EXCLUDED.estado, monto = EXCLUDED.monto, moneda = EXCLUDED.moneda
  RETURNING * INTO v_cobro;

  IF v_cobro.suscripcion_id <> p_suscripcion_id THEN
    RAISE EXCEPTION 'El cobro % pertenece a otra suscripción', p_proveedor_cobro_id USING ERRCODE = 'NX409';
  END IF;

  IF p_estado = 'aprobado' AND v_cobro.aprobado_en IS NULL THEN
    IF v_sus.estado IN ('cancelada', 'expirada') THEN
      -- Cobro sobre una suscripción terminada: queda registrado para reintegro manual.
      INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
      VALUES ('facturacion.cobro.requiere_revision', v_sus.familia_id,
              jsonb_build_object('suscripcion_id', v_sus.id, 'cobro_id', v_cobro.id));
      RETURN v_sus;
    END IF;

    v_inicio := CASE WHEN v_sus.estado = 'pendiente_pago' THEN now()
                     ELSE greatest(v_sus.periodo_actual_fin, now()) END;

    UPDATE facturacion.cobros_suscripcion c
       SET aprobado_en = now(), periodo_inicio = v_inicio, periodo_fin = v_inicio + interval '1 month'
     WHERE c.id = v_cobro.id;

    UPDATE facturacion.suscripciones s
       SET estado = 'activa',
           periodo_actual_inicio = v_inicio,
           periodo_actual_fin = v_inicio + interval '1 month'
     WHERE s.id = v_sus.id
    RETURNING * INTO v_sus;

    PERFORM facturacion.abrir_periodo_creditos(v_sus.id);

    INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
    VALUES ('facturacion.suscripcion.renovada', v_sus.familia_id,
            jsonb_build_object('suscripcion_id', v_sus.id, 'periodo_fin', v_sus.periodo_actual_fin));

  ELSIF p_estado = 'rechazado' AND v_cobro.aprobado_en IS NULL
        AND v_sus.estado IN ('prueba', 'activa') AND now() >= v_sus.periodo_actual_fin THEN
    UPDATE facturacion.suscripciones s SET estado = 'en_mora' WHERE s.id = v_sus.id RETURNING * INTO v_sus;
    INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
    VALUES ('facturacion.suscripcion.en_mora', v_sus.familia_id, jsonb_build_object('suscripcion_id', v_sus.id));
  END IF;

  RETURN v_sus;
END
$$;

-- Tarea periódica: cierra suscripciones vencidas. Idempotente y segura con
-- varias instancias (cada UPDATE bloquea sus filas).
--   * cancelar_al_fin_periodo y período terminado  -> cancelada
--   * prueba sin medio de pago y período terminado -> expirada
--   * pendiente_pago abandonada (venció la ventana) -> expirada
--   * prueba/activa con medio de pago y sin cobro tras la gracia -> en_mora
--   * en_mora por más de 30 días -> expirada
CREATE OR REPLACE FUNCTION facturacion.vencer_suscripciones(p_gracia interval DEFAULT interval '3 days')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_total integer := 0;
  v_n     integer;
BEGIN
  WITH c AS (
    UPDATE facturacion.suscripciones s
       SET estado = 'cancelada', cancelada_en = now()
     WHERE s.estado IN ('pendiente_pago', 'prueba', 'activa', 'en_mora')
       AND s.cancelar_al_fin_periodo AND s.periodo_actual_fin <= now()
    RETURNING s.id, s.familia_id
  )
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  SELECT 'facturacion.suscripcion.cancelada', c.familia_id, jsonb_build_object('suscripcion_id', c.id) FROM c;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

  WITH c AS (
    UPDATE facturacion.suscripciones s
       SET estado = 'expirada'
     WHERE (s.estado = 'prueba' AND s.proveedor_suscripcion_id IS NULL AND s.periodo_actual_fin <= now())
        OR (s.estado = 'pendiente_pago' AND s.periodo_actual_fin <= now())
        OR (s.estado = 'en_mora' AND s.periodo_actual_fin <= now() - interval '30 days')
    RETURNING s.id, s.familia_id
  )
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  SELECT 'facturacion.suscripcion.expirada', c.familia_id, jsonb_build_object('suscripcion_id', c.id) FROM c;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

  WITH c AS (
    UPDATE facturacion.suscripciones s
       SET estado = 'en_mora'
     WHERE s.estado IN ('prueba', 'activa')
       AND s.proveedor_suscripcion_id IS NOT NULL
       AND s.periodo_actual_fin <= now() - p_gracia
    RETURNING s.id, s.familia_id
  )
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  SELECT 'facturacion.suscripcion.en_mora', c.familia_id, jsonb_build_object('suscripcion_id', c.id) FROM c;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_total := v_total + v_n;

  RETURN v_total;
END
$$;

-- Invitaciones pendientes cuyo plazo venció.
CREATE OR REPLACE FUNCTION identidad.vencer_invitaciones()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH v AS (
    UPDATE identidad.invitaciones_familia i
       SET estado = 'vencida', respondida_en = now()
     WHERE i.estado = 'pendiente' AND i.expira_en <= now()
    RETURNING 1
  )
  SELECT count(*)::integer FROM v;
$$;

-- -----------------------------------------------------------------------------
-- E. Notificaciones recibidas de proveedores de pago (deduplicación y rastro)
-- -----------------------------------------------------------------------------
CREATE TABLE facturacion.eventos_pago (
  id              uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  proveedor_pago  facturacion.proveedor_pago  NOT NULL,
  evento_id       text                        NOT NULL CHECK (length(evento_id) BETWEEN 1 AND 200),
  tipo            text                        NOT NULL CHECK (length(tipo) BETWEEN 1 AND 80),
  recurso_id      text                        NOT NULL CHECK (length(recurso_id) BETWEEN 1 AND 120),
  recibido_en     timestamptz                 NOT NULL DEFAULT now(),
  procesado_en    timestamptz,
  intentos        integer                     NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  ultimo_error    text                        CHECK (length(ultimo_error) <= 500),
  CONSTRAINT eventos_pago_evento_uq UNIQUE (proveedor_pago, evento_id)
);

CREATE INDEX eventos_pago_pendientes_idx ON facturacion.eventos_pago (recibido_en) WHERE procesado_en IS NULL;

-- -----------------------------------------------------------------------------
-- F. Privilegios
-- -----------------------------------------------------------------------------
GRANT SELECT, INSERT ON identidad.consentimientos TO nexia_api;
GRANT UPDATE (revocado_en) ON identidad.consentimientos TO nexia_api;  -- privilegio por columna
GRANT SELECT ON facturacion.cobros_suscripcion TO nexia_api;
GRANT SELECT, INSERT, UPDATE ON facturacion.eventos_pago TO nexia_api;

REVOKE EXECUTE ON FUNCTION
  facturacion.registrar_cobro_suscripcion(uuid, facturacion.proveedor_pago, text, facturacion.estado_cobro, numeric, char),
  facturacion.vencer_suscripciones(interval),
  identidad.vencer_invitaciones()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  facturacion.registrar_cobro_suscripcion(uuid, facturacion.proveedor_pago, text, facturacion.estado_cobro, numeric, char),
  facturacion.vencer_suscripciones(interval),
  identidad.vencer_invitaciones()
TO nexia_api;
