-- =============================================================================
-- Nexia Health PHR · 0008 · Consentimientos re-otorgables y eventos de identidad
-- -----------------------------------------------------------------------------
-- 1. La unicidad (usuario, tipo, versión) pasa a valer solo entre los
--    consentimientos vigentes: quien revoca el procesamiento por IA puede
--    volver a otorgarlo, y una persona emancipada consiente por sí misma la
--    misma versión que antes había aceptado su representante.
-- 2. Las invitaciones emiten un evento al outbox para que el módulo de
--    notificaciones avise por email. El evento no lleva el token: la persona
--    invitada ve sus invitaciones al entrar con ese email.
-- =============================================================================

ALTER TABLE identidad.consentimientos DROP CONSTRAINT consentimientos_version_uq;

CREATE UNIQUE INDEX consentimientos_vigente_uq
  ON identidad.consentimientos (usuario_id, tipo, version)
  WHERE revocado_en IS NULL;

CREATE OR REPLACE FUNCTION identidad.tg_invitacion_creada()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO nucleo.outbox_eventos (tipo, agregado_id, payload)
  VALUES ('identidad.invitacion.creada', NEW.familia_id,
          jsonb_build_object(
            'invitacion_id', NEW.id,
            'email', NEW.email,
            'rol_ofrecido', NEW.rol_ofrecido,
            'emancipacion', NEW.usuario_a_vincular_id IS NOT NULL,
            'expira_en', NEW.expira_en));
  RETURN NULL;
END
$$;

REVOKE EXECUTE ON FUNCTION identidad.tg_invitacion_creada() FROM PUBLIC;

CREATE TRIGGER invitaciones_familia_evento_creada
  AFTER INSERT ON identidad.invitaciones_familia
  FOR EACH ROW EXECUTE FUNCTION identidad.tg_invitacion_creada();
