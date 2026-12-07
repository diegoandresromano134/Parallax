-- =============================================================================
-- Nexia Health PHR · 0002 · Identidad (Módulo A: cuentas y nodos familiares)
-- -----------------------------------------------------------------------------
-- Modelo:
--   * Persona clínica (clinica.pacientes) ≠ cuenta (identidad.usuarios) ≠
--     pertenencia a una familia (identidad.miembros_familia).
--   * Un usuario puede pertenecer a VARIAS familias (hijo de padres separados,
--     hijo adulto co-administrador de la familia de sus padres).
--   * Administrar la familia (pagar, invitar) NO da acceso a la historia
--     clínica de otro adulto: eso solo se obtiene con un permiso explícito
--     (identidad.permisos_acceso) otorgado por el titular de los datos.
--   * Titulares y co-administradores sí acceden a la historia de los
--     DEPENDIENTES de su familia (cuentas gestionadas, sin app propia).
-- =============================================================================

CREATE TYPE identidad.tipo_cuenta AS ENUM (
  'autonoma',    -- tiene credenciales propias en el proveedor de identidad (IdP)
  'gestionada'   -- dependiente: sin app propia, administrado por titular/co-admin
);

CREATE TYPE identidad.estado_usuario AS ENUM (
  'pendiente_verificacion', 'activo', 'suspendido', 'baja'
);

CREATE TYPE identidad.tipo_documento AS ENUM ('dni', 'pasaporte', 'cedula', 'otro');

CREATE TYPE identidad.rol_familiar AS ENUM (
  'titular',     -- paga y administra la familia (exactamente uno por familia)
  'co_admin',    -- cuenta vinculada con permisos de administración (p. ej. cónyuge)
  'miembro',     -- adulto o adolescente con app propia, sin permisos de administración
  'dependiente'  -- menor o adulto mayor sin app propia
);

CREATE TYPE identidad.estado_membresia AS ENUM ('activa', 'suspendida', 'finalizada');

CREATE TYPE identidad.parentesco AS ENUM (
  'conyuge', 'hijo_a', 'padre_madre', 'abuelo_a', 'nieto_a', 'hermano_a',
  'otro_familiar', 'cuidador_a', 'otro'
);

CREATE TYPE identidad.estado_familia AS ENUM ('activa', 'cerrada');

CREATE TYPE identidad.estado_invitacion AS ENUM (
  'pendiente', 'aceptada', 'rechazada', 'revocada', 'vencida'
);

CREATE TYPE identidad.alcance_permiso AS ENUM ('lectura', 'lectura_escritura');

CREATE TYPE clinica.sexo_biologico AS ENUM ('femenino', 'masculino', 'intersexual', 'no_informado');

-- -----------------------------------------------------------------------------
-- clinica.pacientes: seudónimo clínico. Todo dato de salud (Módulos B-F)
-- referencia paciente_id, nunca usuario_id. Solo guarda lo clínicamente
-- necesario y generalizado (año de nacimiento, no la fecha exacta).
-- -----------------------------------------------------------------------------
CREATE TABLE clinica.pacientes (
  id               uuid                   PRIMARY KEY DEFAULT gen_random_uuid(), -- v4 a propósito
  sexo_biologico   clinica.sexo_biologico NOT NULL DEFAULT 'no_informado',
  anio_nacimiento  smallint               NOT NULL CHECK (anio_nacimiento BETWEEN 1900 AND 2200),
  creado_en        timestamptz            NOT NULL DEFAULT now(),
  actualizado_en   timestamptz            NOT NULL DEFAULT now()
);

CREATE TRIGGER pacientes_actualizado_en
  BEFORE UPDATE ON clinica.pacientes
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

COMMENT ON TABLE clinica.pacientes IS
  'Seudónimo clínico. Sin PII. El vínculo con la identidad vive solo en identidad.usuarios.paciente_id.';

-- -----------------------------------------------------------------------------
-- identidad.usuarios: toda persona del sistema (con o sin app propia).
-- -----------------------------------------------------------------------------
CREATE TABLE identidad.usuarios (
  id                   uuid                     PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id          uuid                     NOT NULL UNIQUE
                                                REFERENCES clinica.pacientes (id) ON DELETE RESTRICT,
  tipo_cuenta          identidad.tipo_cuenta    NOT NULL,
  estado               identidad.estado_usuario NOT NULL DEFAULT 'pendiente_verificacion',

  -- Autenticación delegada a un IdP OIDC (Cognito, Auth0, Keycloak...): aquí no hay contraseñas.
  idp_sujeto           text                     UNIQUE CHECK (length(idp_sujeto) BETWEEN 1 AND 255),
  email                citext                   CHECK (length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_verificado_en  timestamptz,
  telefono_e164        text                     CHECK (telefono_e164 ~ '^\+[1-9][0-9]{6,14}$'),

  nombre               text                     NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 100),
  apellido             text                     NOT NULL CHECK (length(btrim(apellido)) BETWEEN 1 AND 100),
  fecha_nacimiento     date                     NOT NULL CHECK (fecha_nacimiento >= DATE '1900-01-01'),

  -- Documento: cifrado de sobre con KMS en la aplicación + índice ciego
  -- (HMAC-SHA256 del número normalizado con una clave en KMS) para unicidad y búsqueda.
  documento_tipo       identidad.tipo_documento,
  documento_pais       char(2)                  CHECK (documento_pais ~ '^[A-Z]{2}$'),
  documento_cifrado    bytea,
  documento_hmac       bytea                    CHECK (octet_length(documento_hmac) = 32),

  pais_residencia      char(2)                  NOT NULL DEFAULT 'AR' CHECK (pais_residencia ~ '^[A-Z]{2}$'),
  zona_horaria         text                     NOT NULL DEFAULT 'America/Argentina/Buenos_Aires', -- alarmas de medicación
  idioma               text                     NOT NULL DEFAULT 'es-AR' CHECK (idioma ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  ultimo_acceso_en     timestamptz,

  creado_en            timestamptz              NOT NULL DEFAULT now(),
  actualizado_en       timestamptz              NOT NULL DEFAULT now(),
  eliminado_en         timestamptz,

  CONSTRAINT usuarios_credenciales_ck CHECK (
       (tipo_cuenta = 'autonoma'
          AND email IS NOT NULL
          AND (idp_sujeto IS NOT NULL OR estado IN ('pendiente_verificacion', 'baja')))
    OR (tipo_cuenta = 'gestionada' AND idp_sujeto IS NULL)
  ),
  CONSTRAINT usuarios_documento_completo_ck CHECK (
    num_nulls(documento_tipo, documento_pais, documento_cifrado, documento_hmac) IN (0, 4)
  ),
  CONSTRAINT usuarios_baja_ck CHECK ((estado = 'baja') = (eliminado_en IS NOT NULL))
);

-- Email único solo entre cuentas autónomas vigentes: un dependiente puede
-- compartir el email de contacto de su cuidador.
CREATE UNIQUE INDEX usuarios_email_autonoma_uq
  ON identidad.usuarios (email)
  WHERE tipo_cuenta = 'autonoma' AND eliminado_en IS NULL;

CREATE UNIQUE INDEX usuarios_documento_uq
  ON identidad.usuarios (documento_pais, documento_tipo, documento_hmac)
  WHERE documento_hmac IS NOT NULL AND eliminado_en IS NULL;

CREATE TRIGGER usuarios_actualizado_en
  BEFORE UPDATE ON identidad.usuarios
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

COMMENT ON COLUMN identidad.usuarios.documento_hmac IS
  'Índice ciego: HMAC-SHA256(documento normalizado, clave KMS). Nunca un hash simple: el espacio de DNI es enumerable.';

-- -----------------------------------------------------------------------------
-- identidad.familias: nodo familiar = unidad de facturación y de administración.
-- -----------------------------------------------------------------------------
CREATE TABLE identidad.familias (
  id              uuid                     PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  nombre          text                     NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 120),
  estado          identidad.estado_familia NOT NULL DEFAULT 'activa',
  cerrada_en      timestamptz,
  creado_en       timestamptz              NOT NULL DEFAULT now(),
  actualizado_en  timestamptz              NOT NULL DEFAULT now(),
  CONSTRAINT familias_cierre_ck CHECK ((estado = 'cerrada') = (cerrada_en IS NOT NULL))
);

CREATE TRIGGER familias_actualizado_en
  BEFORE UPDATE ON identidad.familias
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- identidad.miembros_familia: rol de un usuario DENTRO de una familia.
-- -----------------------------------------------------------------------------
CREATE TABLE identidad.miembros_familia (
  id                       uuid                       PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  familia_id               uuid                       NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  usuario_id               uuid                       NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  rol                      identidad.rol_familiar     NOT NULL,
  parentesco               identidad.parentesco,      -- informativo, declarado respecto del titular
  estado                   identidad.estado_membresia NOT NULL DEFAULT 'activa',
  invitado_por_usuario_id  uuid                       REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  alta_en                  timestamptz                NOT NULL DEFAULT now(),
  baja_en                  timestamptz,
  creado_en                timestamptz                NOT NULL DEFAULT now(),
  actualizado_en           timestamptz                NOT NULL DEFAULT now(),
  CONSTRAINT miembros_baja_ck CHECK ((estado = 'finalizada') = (baja_en IS NOT NULL)),
  CONSTRAINT miembros_titular_no_suspendible_ck CHECK (NOT (rol = 'titular' AND estado = 'suspendida'))
);

-- Un usuario aparece una sola vez (vigente) por familia; se conserva el historial de bajas.
CREATE UNIQUE INDEX miembros_familia_usuario_vigente_uq
  ON identidad.miembros_familia (familia_id, usuario_id)
  WHERE estado <> 'finalizada';

-- Como máximo un titular por familia...
CREATE UNIQUE INDEX miembros_un_titular_por_familia_uq
  ON identidad.miembros_familia (familia_id)
  WHERE rol = 'titular' AND estado <> 'finalizada';

-- ...y un usuario es titular (paga) de una sola familia.
CREATE UNIQUE INDEX miembros_titular_de_una_familia_uq
  ON identidad.miembros_familia (usuario_id)
  WHERE rol = 'titular' AND estado <> 'finalizada';

CREATE INDEX miembros_familia_usuario_activo_idx
  ON identidad.miembros_familia (usuario_id, familia_id)
  WHERE estado = 'activa';

CREATE TRIGGER miembros_familia_actualizado_en
  BEFORE UPDATE ON identidad.miembros_familia
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- Invariantes que se verifican al COMMIT (triggers de restricción diferidos):
-- permiten operaciones de varios pasos (alta de familia, emancipación de un
-- dependiente, transferencia de titularidad) dentro de una misma transacción.
-- -----------------------------------------------------------------------------

-- (1) Toda familia activa tiene exactamente un titular activo.
CREATE OR REPLACE FUNCTION identidad.verificar_titular_unico(p_familia_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_estado    identidad.estado_familia;
  v_titulares integer;
BEGIN
  SELECT f.estado INTO v_estado FROM identidad.familias f WHERE f.id = p_familia_id;
  IF NOT FOUND OR v_estado = 'cerrada' THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_titulares
    FROM identidad.miembros_familia m
   WHERE m.familia_id = p_familia_id AND m.rol = 'titular' AND m.estado = 'activa';

  IF v_titulares <> 1 THEN
    RAISE EXCEPTION 'La familia % debe tener exactamente un titular activo (tiene %)', p_familia_id, v_titulares
      USING ERRCODE = 'NX409';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION identidad.tg_familia_titular_unico()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'familias' THEN
    PERFORM identidad.verificar_titular_unico(NEW.id);
  ELSE
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      PERFORM identidad.verificar_titular_unico(OLD.familia_id);
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.familia_id IS DISTINCT FROM OLD.familia_id) THEN
      PERFORM identidad.verificar_titular_unico(NEW.familia_id);
    END IF;
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER familias_titular_unico
  AFTER INSERT OR UPDATE ON identidad.familias
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_familia_titular_unico();

CREATE CONSTRAINT TRIGGER miembros_titular_unico
  AFTER INSERT OR UPDATE OR DELETE ON identidad.miembros_familia
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_familia_titular_unico();

-- (2) Coherencia rol ↔ tipo de cuenta ↔ edad, para todas las membresías
--     vigentes de un usuario:
--       dependiente            -> cuenta gestionada
--       titular/co_admin/miembro -> cuenta autónoma
--       titular/co_admin       -> mayor de 18 años (capacidad para contratar y representar)
CREATE OR REPLACE FUNCTION identidad.verificar_membresias_usuario(p_usuario_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_usuario identidad.usuarios;
  v_m       identidad.miembros_familia;
BEGIN
  SELECT * INTO v_usuario FROM identidad.usuarios u WHERE u.id = p_usuario_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  FOR v_m IN
    SELECT * FROM identidad.miembros_familia m
     WHERE m.usuario_id = p_usuario_id AND m.estado <> 'finalizada'
  LOOP
    IF v_usuario.eliminado_en IS NOT NULL THEN
      RAISE EXCEPTION 'El usuario % está dado de baja y conserva membresías vigentes', p_usuario_id
        USING ERRCODE = 'NX409';
    END IF;

    IF v_m.rol = 'dependiente' AND v_usuario.tipo_cuenta <> 'gestionada' THEN
      RAISE EXCEPTION 'Un dependiente debe tener cuenta gestionada (usuario %)', p_usuario_id
        USING ERRCODE = 'NX422', HINT = 'Al darle app propia, cambiar el rol a miembro en la misma transacción';
    END IF;

    IF v_m.rol <> 'dependiente' AND v_usuario.tipo_cuenta <> 'autonoma' THEN
      RAISE EXCEPTION 'El rol % requiere cuenta autónoma (usuario %)', v_m.rol, p_usuario_id
        USING ERRCODE = 'NX422';
    END IF;

    IF v_m.rol IN ('titular', 'co_admin')
       AND age(current_date, v_usuario.fecha_nacimiento) < interval '18 years' THEN
      RAISE EXCEPTION 'El rol % requiere mayoría de edad (usuario %)', v_m.rol, p_usuario_id
        USING ERRCODE = 'NX422';
    END IF;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION identidad.tg_miembro_coherencia()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'usuarios' THEN
    PERFORM identidad.verificar_membresias_usuario(NEW.id);
  ELSE
    PERFORM identidad.verificar_membresias_usuario(NEW.usuario_id);
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER miembros_coherencia
  AFTER INSERT OR UPDATE ON identidad.miembros_familia
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_miembro_coherencia();

CREATE CONSTRAINT TRIGGER usuarios_coherencia_membresias
  AFTER UPDATE OF tipo_cuenta, fecha_nacimiento, eliminado_en ON identidad.usuarios
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_miembro_coherencia();

-- Transferencia de titularidad (divorcio, fallecimiento, cambio de quien paga).
-- El orden importa: primero se degrada al titular actual para no violar el
-- índice único parcial.
CREATE OR REPLACE FUNCTION identidad.transferir_titularidad(p_familia_id uuid, p_nuevo_titular_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1 FROM identidad.familias f WHERE f.id = p_familia_id AND f.estado = 'activa' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Familia % inexistente o cerrada', p_familia_id USING ERRCODE = 'NX404';
  END IF;

  UPDATE identidad.miembros_familia m
     SET rol = 'co_admin'
   WHERE m.familia_id = p_familia_id AND m.rol = 'titular' AND m.estado = 'activa';

  UPDATE identidad.miembros_familia m
     SET rol = 'titular'
   WHERE m.familia_id = p_familia_id
     AND m.usuario_id = p_nuevo_titular_id
     AND m.estado = 'activa'
     AND m.rol IN ('co_admin', 'miembro');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El nuevo titular debe ser co-administrador o miembro activo de la familia'
      USING ERRCODE = 'NX422';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- identidad.invitaciones_familia: alta de cuentas vinculadas (co-admin/miembro).
-- -----------------------------------------------------------------------------
CREATE TABLE identidad.invitaciones_familia (
  id                       uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  familia_id               uuid                        NOT NULL REFERENCES identidad.familias (id) ON DELETE RESTRICT,
  email                    citext                      NOT NULL CHECK (length(email) <= 254),
  rol_ofrecido             identidad.rol_familiar      NOT NULL CHECK (rol_ofrecido IN ('co_admin', 'miembro')),
  parentesco               identidad.parentesco,
  -- Solo se guarda el hash SHA-256 del token; el token en claro viaja una vez por email.
  token_hash               bytea                       NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  invitado_por_usuario_id  uuid                        NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  estado                   identidad.estado_invitacion NOT NULL DEFAULT 'pendiente',
  expira_en                timestamptz                 NOT NULL,
  respondida_en            timestamptz,
  aceptada_por_usuario_id  uuid                        REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  creado_en                timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en           timestamptz                 NOT NULL DEFAULT now(),
  CONSTRAINT invitaciones_expiracion_ck CHECK (expira_en > creado_en),
  CONSTRAINT invitaciones_aceptada_ck CHECK ((estado = 'aceptada') = (aceptada_por_usuario_id IS NOT NULL)),
  CONSTRAINT invitaciones_respuesta_ck CHECK ((estado = 'pendiente') = (respondida_en IS NULL))
);

CREATE UNIQUE INDEX invitaciones_pendiente_por_email_uq
  ON identidad.invitaciones_familia (familia_id, email)
  WHERE estado = 'pendiente';

CREATE TRIGGER invitaciones_familia_actualizado_en
  BEFORE UPDATE ON identidad.invitaciones_familia
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- identidad.permisos_acceso: delegación explícita de acceso a la historia
-- clínica. Otorga el propio sujeto (si es autónomo) o su custodio (si es
-- dependiente). Ej.: la madre (titular) comparte la historia del hijo con el
-- padre, que tiene su propia familia/suscripción.
-- -----------------------------------------------------------------------------
CREATE TABLE identidad.permisos_acceso (
  id                       uuid                      PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  sujeto_usuario_id        uuid                      NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  beneficiario_usuario_id  uuid                      NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  otorgado_por_usuario_id  uuid                      NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  alcance                  identidad.alcance_permiso NOT NULL DEFAULT 'lectura',
  incluye_reservados       boolean                   NOT NULL DEFAULT false, -- p. ej. salud mental
  vigente_desde            timestamptz               NOT NULL DEFAULT now(),
  vigente_hasta            timestamptz,
  revocado_en              timestamptz,
  revocado_por_usuario_id  uuid                      REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  motivo                   text                      CHECK (length(motivo) <= 500),
  creado_en                timestamptz               NOT NULL DEFAULT now(),
  actualizado_en           timestamptz               NOT NULL DEFAULT now(),
  CONSTRAINT permisos_no_a_si_mismo_ck CHECK (sujeto_usuario_id <> beneficiario_usuario_id),
  CONSTRAINT permisos_vigencia_ck CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde),
  CONSTRAINT permisos_revocacion_ck CHECK ((revocado_en IS NULL) = (revocado_por_usuario_id IS NULL))
);

CREATE UNIQUE INDEX permisos_acceso_vigente_uq
  ON identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id)
  WHERE revocado_en IS NULL;

CREATE INDEX permisos_acceso_beneficiario_idx
  ON identidad.permisos_acceso (beneficiario_usuario_id)
  WHERE revocado_en IS NULL;

CREATE TRIGGER permisos_acceso_actualizado_en
  BEFORE UPDATE ON identidad.permisos_acceso
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- ¿p_actor es custodio (titular o co-admin) de p_sujeto, que es dependiente
-- activo en alguna de sus familias?
CREATE OR REPLACE FUNCTION identidad.es_custodio(p_actor_id uuid, p_sujeto_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM identidad.miembros_familia ma
      JOIN identidad.miembros_familia md
        ON md.familia_id = ma.familia_id
       AND md.usuario_id = p_sujeto_id
       AND md.rol = 'dependiente'
       AND md.estado = 'activa'
     WHERE ma.usuario_id = p_actor_id
       AND ma.rol IN ('titular', 'co_admin')
       AND ma.estado = 'activa'
  );
$$;

CREATE OR REPLACE FUNCTION identidad.tg_validar_permiso_acceso()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_sujeto_tipo        identidad.tipo_cuenta;
  v_beneficiario_tipo  identidad.tipo_cuenta;
BEGIN
  SELECT u.tipo_cuenta INTO v_sujeto_tipo FROM identidad.usuarios u WHERE u.id = NEW.sujeto_usuario_id;
  SELECT u.tipo_cuenta INTO v_beneficiario_tipo FROM identidad.usuarios u WHERE u.id = NEW.beneficiario_usuario_id;

  IF v_beneficiario_tipo <> 'autonoma' THEN
    RAISE EXCEPTION 'Solo se puede otorgar acceso a cuentas autónomas' USING ERRCODE = 'NX422';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.otorgado_por_usuario_id = NEW.sujeto_usuario_id THEN
      IF v_sujeto_tipo <> 'autonoma' THEN
        RAISE EXCEPTION 'Una cuenta gestionada no puede otorgar permisos por sí misma' USING ERRCODE = 'NX403';
      END IF;
    ELSIF NOT identidad.es_custodio(NEW.otorgado_por_usuario_id, NEW.sujeto_usuario_id) THEN
      RAISE EXCEPTION 'Solo el titular de los datos o su custodio pueden otorgar acceso' USING ERRCODE = 'NX403';
    END IF;
  ELSIF (NEW.sujeto_usuario_id, NEW.beneficiario_usuario_id, NEW.otorgado_por_usuario_id)
        IS DISTINCT FROM (OLD.sujeto_usuario_id, OLD.beneficiario_usuario_id, OLD.otorgado_por_usuario_id) THEN
    RAISE EXCEPTION 'Las partes de un permiso son inmutables: revocar y crear uno nuevo' USING ERRCODE = 'NX409';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER permisos_acceso_validar
  BEFORE INSERT OR UPDATE ON identidad.permisos_acceso
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_validar_permiso_acceso();
