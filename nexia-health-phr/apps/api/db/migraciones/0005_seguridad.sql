-- =============================================================================
-- Nexia Health PHR · 0005 · Seguridad: registro de accesos, RLS y privilegios
-- -----------------------------------------------------------------------------
-- Defensa en profundidad: además de los guards de la API, PostgreSQL filtra
-- las filas clínicas según quién es el usuario de la transacción
-- (nucleo.usuario_actual()). Un bug en un endpoint no puede filtrar la
-- historia de otro paciente.
--
-- Matriz de acceso a datos clínicos:
--   * El propio usuario: todo lo suyo.
--   * Titular / co-admin: todo lo de los DEPENDIENTES activos de su familia.
--   * Permiso explícito (identidad.permisos_acceso): según alcance; las filas
--     reservadas (p. ej. salud mental) solo si incluye_reservados.
--   * Otro adulto de la familia: nada, salvo permiso explícito.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Registro de accesos (solo inserción). En producción se replica además a
-- almacenamiento WORM (p. ej. S3 Object Lock) para que sea inalterable.
-- -----------------------------------------------------------------------------
CREATE TYPE trazabilidad.resultado_acceso AS ENUM ('permitido', 'denegado');

CREATE TABLE trazabilidad.registro_accesos (
  id                uuid                           PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  ocurrido_en       timestamptz                    NOT NULL DEFAULT now(),
  actor_usuario_id  uuid,                          -- sin FK: el registro sobrevive a las bajas
  paciente_id       uuid,                          -- sujeto de los datos accedidos
  accion            text                           NOT NULL CHECK (accion ~ '^[a-z_]+(\.[a-z_]+)+$'),
  recurso_id        uuid,
  resultado         trazabilidad.resultado_acceso  NOT NULL,
  solicitud_id      uuid,                          -- id de correlación de la petición HTTP
  ip                inet,
  agente_usuario    text                           CHECK (length(agente_usuario) <= 512),
  detalle           jsonb                          NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detalle) = 'object')
);

CREATE INDEX registro_accesos_paciente_idx ON trazabilidad.registro_accesos (paciente_id, ocurrido_en DESC);
CREATE INDEX registro_accesos_actor_idx    ON trazabilidad.registro_accesos (actor_usuario_id, ocurrido_en DESC);

CREATE TRIGGER registro_accesos_solo_insercion
  BEFORE UPDATE OR DELETE ON trazabilidad.registro_accesos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_solo_insercion();

-- -----------------------------------------------------------------------------
-- Conjuntos de pacientes accesibles para el usuario de la transacción.
-- Devuelven arrays para usarse en políticas como
--   paciente_id = ANY ((SELECT identidad.pacientes_accesibles(...))::uuid[])
-- El (SELECT ...) hace que se evalúen UNA vez por consulta (InitPlan) y no
-- por cada fila.
-- -----------------------------------------------------------------------------

-- Propios + dependientes a cargo (control pleno; no incluye permisos delegados).
CREATE OR REPLACE FUNCTION identidad.pacientes_a_cargo()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH actor AS (
    SELECT u.id, u.paciente_id
      FROM identidad.usuarios u
     WHERE u.id = nucleo.usuario_actual()
       AND u.estado = 'activo'
  )
  SELECT coalesce(array_agg(DISTINCT x.paciente_id), '{}'::uuid[])
    FROM (
      SELECT a.paciente_id FROM actor a
      UNION ALL
      SELECT dep.paciente_id
        FROM actor a
        JOIN identidad.miembros_familia ma
          ON ma.usuario_id = a.id AND ma.rol IN ('titular', 'co_admin') AND ma.estado = 'activa'
        JOIN identidad.miembros_familia md
          ON md.familia_id = ma.familia_id AND md.rol = 'dependiente' AND md.estado = 'activa'
        JOIN identidad.usuarios dep
          ON dep.id = md.usuario_id AND dep.eliminado_en IS NULL
    ) x;
$$;

-- A cargo + permisos delegados vigentes que cumplan con el nivel pedido.
-- La falta de pago NUNCA quita acceso a la historia: no se mira la suscripción.
CREATE OR REPLACE FUNCTION identidad.pacientes_accesibles(p_escritura boolean, p_reservados boolean)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(array_agg(DISTINCT x.paciente_id), '{}'::uuid[])
    FROM (
      SELECT unnest(identidad.pacientes_a_cargo()) AS paciente_id
      UNION ALL
      SELECT sujeto.paciente_id
        FROM identidad.usuarios actor
        JOIN identidad.permisos_acceso p
          ON p.beneficiario_usuario_id = actor.id
         AND p.revocado_en IS NULL
         AND p.vigente_desde <= now()
         AND (p.vigente_hasta IS NULL OR p.vigente_hasta > now())
         AND (NOT p_escritura OR p.alcance = 'lectura_escritura')
         AND (NOT p_reservados OR p.incluye_reservados)
        JOIN identidad.usuarios sujeto
          ON sujeto.id = p.sujeto_usuario_id AND sujeto.eliminado_en IS NULL
       WHERE actor.id = nucleo.usuario_actual()
         AND actor.estado = 'activo'
    ) x;
$$;

-- -----------------------------------------------------------------------------
-- Row-Level Security sobre el esquema clínico.
-- (El dueño de las tablas no está sujeto a RLS: la API se conecta con un rol
--  miembro de nexia_api, nunca como dueño.)
-- -----------------------------------------------------------------------------
ALTER TABLE clinica.pacientes                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.perfil_cronicidad           ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinica.perfil_cronicidad_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE trazabilidad.registro_accesos       ENABLE ROW LEVEL SECURITY;

-- clinica.pacientes
CREATE POLICY pacientes_api_lectura ON clinica.pacientes
  FOR SELECT TO nexia_api
  USING (id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]));

-- El alta del seudónimo ocurre en el registro, antes de que exista el usuario.
CREATE POLICY pacientes_api_alta ON clinica.pacientes
  FOR INSERT TO nexia_api
  WITH CHECK (true);

CREATE POLICY pacientes_api_modificacion ON clinica.pacientes
  FOR UPDATE TO nexia_api
  USING      (id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  WITH CHECK (id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]));

CREATE POLICY pacientes_worker ON clinica.pacientes
  FOR SELECT TO nexia_worker_clinico
  USING (true);

-- clinica.perfil_cronicidad
CREATE POLICY perfil_cronicidad_api_lectura ON clinica.perfil_cronicidad
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY perfil_cronicidad_api_alta ON clinica.perfil_cronicidad
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY perfil_cronicidad_api_modificacion ON clinica.perfil_cronicidad
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

-- El motor de reglas solo ve lo que el paciente aceptó compartir con la IA.
CREATE POLICY perfil_cronicidad_worker ON clinica.perfil_cronicidad
  FOR SELECT TO nexia_worker_clinico
  USING (activo AND compartir_con_ia);

-- clinica.perfil_cronicidad_historial: solo quien tiene control pleno.
CREATE POLICY perfil_cronicidad_historial_api_lectura ON clinica.perfil_cronicidad_historial
  FOR SELECT TO nexia_api
  USING (paciente_id = ANY ((SELECT identidad.pacientes_a_cargo())::uuid[]));

-- trazabilidad.registro_accesos: "quién vio mi historia" lo ve el propio
-- paciente o su custodio, y cada actor ve sus propias acciones.
CREATE POLICY registro_accesos_api_lectura ON trazabilidad.registro_accesos
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_a_cargo())::uuid[])
    OR actor_usuario_id = nucleo.usuario_actual()
  );

CREATE POLICY registro_accesos_api_alta ON trazabilidad.registro_accesos
  FOR INSERT TO nexia_api
  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- Privilegios (explícitos por tabla; sin ALTER DEFAULT PRIVILEGES para que
-- ninguna tabla clínica nueva quede expuesta por accidente).
-- -----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA nucleo, identidad, facturacion, clinica, trazabilidad TO nexia_api;
GRANT USAGE ON SCHEMA nucleo, clinica, facturacion TO nexia_worker_clinico;

-- identidad: la API gestiona cuentas; nunca borra (bajas lógicas).
GRANT SELECT, INSERT, UPDATE ON
  identidad.usuarios,
  identidad.familias,
  identidad.miembros_familia,
  identidad.invitaciones_familia,
  identidad.permisos_acceso
TO nexia_api;

-- facturacion: catálogos de solo lectura; saldos y consumos solo vía funciones.
GRANT SELECT ON
  facturacion.planes,
  facturacion.paquetes_creditos,
  facturacion.tarifas_ia,
  facturacion.saldos_ia,
  facturacion.consumo_ia_log
TO nexia_api;
GRANT SELECT, INSERT, UPDATE ON facturacion.suscripciones, facturacion.compras_creditos TO nexia_api;

REVOKE EXECUTE ON FUNCTION
  facturacion.abrir_periodo_creditos(uuid),
  facturacion.reservar_creditos(uuid, uuid, uuid, facturacion.funcionalidad_ia, integer),
  facturacion.confirmar_consumo(uuid, text, text, integer, integer, integer, integer, numeric, integer),
  facturacion.liberar_reserva(uuid, text),
  facturacion.liberar_reservas_vencidas(interval),
  facturacion.acreditar_compra(uuid, text),
  identidad.pacientes_a_cargo(),
  identidad.pacientes_accesibles(boolean, boolean),
  clinica.tg_perfil_cronicidad_registrar()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  facturacion.abrir_periodo_creditos(uuid),
  facturacion.reservar_creditos(uuid, uuid, uuid, facturacion.funcionalidad_ia, integer),
  facturacion.confirmar_consumo(uuid, text, text, integer, integer, integer, integer, numeric, integer),
  facturacion.liberar_reserva(uuid, text),
  facturacion.liberar_reservas_vencidas(interval),
  facturacion.acreditar_compra(uuid, text),
  identidad.pacientes_a_cargo(),
  identidad.pacientes_accesibles(boolean, boolean)
TO nexia_api;

-- Los workers confirman o liberan el consumo de las llamadas que ejecutan.
GRANT EXECUTE ON FUNCTION
  facturacion.confirmar_consumo(uuid, text, text, integer, integer, integer, integer, numeric, integer),
  facturacion.liberar_reserva(uuid, text)
TO nexia_worker_clinico;

-- clinica: sin DELETE (supresión solo por procedimiento dedicado).
GRANT SELECT, INSERT, UPDATE ON clinica.pacientes, clinica.perfil_cronicidad TO nexia_api;
GRANT SELECT ON clinica.patologias, clinica.perfil_cronicidad_historial TO nexia_api;
GRANT SELECT ON clinica.pacientes, clinica.patologias, clinica.perfil_cronicidad TO nexia_worker_clinico;

-- trazabilidad: solo insertar y leer (RLS acota la lectura).
GRANT SELECT, INSERT ON trazabilidad.registro_accesos TO nexia_api;

-- nucleo: el relay del outbox corre en el proceso de la API.
GRANT SELECT, UPDATE ON nucleo.outbox_eventos TO nexia_api;
