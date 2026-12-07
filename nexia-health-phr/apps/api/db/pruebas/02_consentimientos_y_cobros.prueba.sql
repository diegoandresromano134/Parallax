-- =============================================================================
-- Pruebas de consentimientos, emancipación, cobros y vencimientos.
-- =============================================================================
\ir _utilidades.sql

\set u_tita    '''21000000-0000-7000-8000-000000000001'''
\set u_hijo    '''21000000-0000-7000-8000-000000000002'''
\set u_otro    '''21000000-0000-7000-8000-000000000003'''
\set familia   '''31000000-0000-7000-8000-000000000001'''
\set familia2  '''31000000-0000-7000-8000-000000000002'''
\set sus       '''41000000-0000-7000-8000-000000000001'''
\set sus2      '''41000000-0000-7000-8000-000000000002'''

BEGIN;
INSERT INTO clinica.pacientes (id, anio_nacimiento) VALUES
  ('11000000-0000-4000-8000-000000000001', 1980),
  ('11000000-0000-4000-8000-000000000002', 2012),
  ('11000000-0000-4000-8000-000000000003', 1975);
INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_tita, '11000000-0000-4000-8000-000000000001', 'autonoma',   'activo', 'idp|tita', 'tita@ejemplo.test', 'Tita', 'Luna', '1980-02-02'),
  (:u_hijo, '11000000-0000-4000-8000-000000000002', 'gestionada', 'activo', NULL, NULL,                        'Leo',  'Luna', '2012-06-06'),
  (:u_otro, '11000000-0000-4000-8000-000000000003', 'autonoma',   'activo', 'idp|otro', 'otro@ejemplo.test', 'Otro', 'Sol',  '1975-01-01');
INSERT INTO identidad.familias (id, nombre) VALUES (:familia, 'Familia Luna'), (:familia2, 'Familia Sol');
INSERT INTO facturacion.suscripciones (id, familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, prueba_hasta)
SELECT :sus, :familia, id, 'prueba', now() - interval '1 day', now() + interval '13 days', now() + interval '13 days'
  FROM facturacion.planes WHERE codigo = 'familia';
INSERT INTO facturacion.suscripciones (id, familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, prueba_hasta)
SELECT :sus2, :familia2, id, 'prueba', now() - interval '20 days', now() - interval '6 days', now() - interval '6 days'
  FROM facturacion.planes WHERE codigo = 'individual';
INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES
  (:familia, :u_tita, 'titular'), (:familia, :u_hijo, 'dependiente'), (:familia2, :u_otro, 'titular');
SELECT facturacion.abrir_periodo_creditos(:sus);
COMMIT;

-- -----------------------------------------------------------------------------
-- Consentimientos
-- -----------------------------------------------------------------------------
INSERT INTO identidad.consentimientos (usuario_id, otorgado_por_usuario_id, tipo, version) VALUES
  (:u_tita, :u_tita, 'datos_salud', '2026-12'),
  (:u_hijo, :u_tita, 'datos_salud', '2026-12');  -- la madre consiente por su hijo
SELECT pg_temp.ok('consentimiento propio y del representante');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO identidad.consentimientos (usuario_id, otorgado_por_usuario_id, tipo, version) VALUES (%L, %L, 'datos_salud', '2026-12')$$,
  :u_hijo, :u_otro), 'NX403');
SELECT pg_temp.ok('un tercero no puede consentir por otro');

SELECT pg_temp.espera_error(format(
  $$UPDATE identidad.consentimientos SET version = '2027-01' WHERE usuario_id = %L$$, :u_tita), 'NX409');
UPDATE identidad.consentimientos SET revocado_en = now() WHERE usuario_id = :u_tita;
SELECT pg_temp.espera_error(format(
  $$UPDATE identidad.consentimientos SET revocado_en = now() WHERE usuario_id = %L$$, :u_tita), 'NX409');
SELECT pg_temp.espera_error($$DELETE FROM identidad.consentimientos$$, 'NX403');
SELECT pg_temp.ok('consentimiento inmutable: solo se revoca, una vez, y no se borra');

INSERT INTO identidad.consentimientos (usuario_id, otorgado_por_usuario_id, tipo, version)
VALUES (:u_tita, :u_tita, 'datos_salud', '2026-12');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO identidad.consentimientos (usuario_id, otorgado_por_usuario_id, tipo, version) VALUES (%L, %L, 'datos_salud', '2026-12')$$,
  :u_tita, :u_tita), '23505');
SELECT pg_temp.ok('se puede volver a consentir tras revocar, pero no duplicar uno vigente');

-- -----------------------------------------------------------------------------
-- Invitación de emancipación
-- -----------------------------------------------------------------------------
SELECT pg_temp.espera_error(format($$
  INSERT INTO identidad.invitaciones_familia (familia_id, email, rol_ofrecido, token_hash, invitado_por_usuario_id, expira_en, usuario_a_vincular_id)
  VALUES (%L, 'x@ejemplo.test', 'miembro', sha256('a'), %L, now() + interval '7 days', %L)
$$, :familia, :u_tita, :u_otro), 'NX422');
SELECT pg_temp.ok('solo se emancipa a un dependiente de la familia');

INSERT INTO identidad.invitaciones_familia (familia_id, email, rol_ofrecido, token_hash, invitado_por_usuario_id, expira_en, usuario_a_vincular_id)
VALUES (:familia, 'leo@ejemplo.test', 'miembro', sha256('b'), :u_tita, now() + interval '7 days', :u_hijo);
SELECT pg_temp.espera_error(format($$
  INSERT INTO identidad.invitaciones_familia (familia_id, email, rol_ofrecido, token_hash, invitado_por_usuario_id, expira_en, usuario_a_vincular_id)
  VALUES (%L, 'leo2@ejemplo.test', 'miembro', sha256('c'), %L, now() + interval '7 days', %L)
$$, :familia, :u_tita, :u_hijo), '23505');
SELECT pg_temp.espera_error(format($$
  INSERT INTO identidad.invitaciones_familia (familia_id, email, rol_ofrecido, token_hash, invitado_por_usuario_id, expira_en, usuario_a_vincular_id)
  VALUES (%L, 'leo3@ejemplo.test', 'co_admin', sha256('d'), %L, now() + interval '7 days', %L)
$$, :familia, :u_tita, :u_hijo), '23514');
SELECT pg_temp.ok('una emancipación pendiente por dependiente, siempre como miembro');

DO $$
BEGIN
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos
           WHERE tipo = 'identidad.invitacion.creada'
             AND payload->>'email' = 'leo@ejemplo.test'
             AND (payload->>'emancipacion')::boolean
             AND NOT payload ? 'token_hash') = 1, 'falta el evento de invitación';
END $$;
SELECT pg_temp.ok('la invitación emite su evento (sin el token)');

-- Emancipación completa en una transacción: la cuenta pasa a autónoma y el rol a miembro.
BEGIN;
UPDATE identidad.usuarios SET tipo_cuenta = 'autonoma', idp_sujeto = 'idp|leo', email = 'leo@ejemplo.test' WHERE id = :u_hijo;
UPDATE identidad.miembros_familia SET rol = 'miembro' WHERE usuario_id = :u_hijo;
COMMIT;
SELECT pg_temp.ok('emancipación: cuenta autónoma + rol miembro en la misma transacción');

-- -----------------------------------------------------------------------------
-- Cobros de suscripción
-- -----------------------------------------------------------------------------
DO $$
DECLARE v facturacion.suscripciones;
BEGIN
  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000001', 'mercado_pago', 'cobro-1', 'aprobado', 100, 'ARS');
  ASSERT v.estado = 'activa';
  -- La prueba termina en 13 días: el período pago empieza ahí, sin solaparse.
  ASSERT v.periodo_actual_inicio = (SELECT prueba_hasta FROM facturacion.suscripciones WHERE id = v.id);
  ASSERT (SELECT count(*) FROM facturacion.saldos_ia WHERE suscripcion_id = v.id) = 2, 'se abrió el saldo del período pago';

  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000001', 'mercado_pago', 'cobro-1', 'aprobado', 100, 'ARS');
  ASSERT (SELECT count(*) FROM facturacion.saldos_ia WHERE suscripcion_id = v.id) = 2, 'webhook repetido: no renueva dos veces';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'facturacion.suscripcion.renovada') = 1;
END $$;
SELECT pg_temp.ok('cobro aprobado: activa y abre el período siguiente, idempotente');

-- Simula que pasaron 45 días: el período pago ya terminó.
UPDATE facturacion.saldos_ia SET periodo_inicio = periodo_inicio - interval '45 days',
       periodo_fin = periodo_fin - interval '45 days' WHERE suscripcion_id = :sus;
UPDATE facturacion.suscripciones SET periodo_actual_inicio = periodo_actual_inicio - interval '45 days',
       periodo_actual_fin = periodo_actual_fin - interval '45 days', prueba_hasta = prueba_hasta - interval '45 days'
 WHERE id = :sus;
-- Un cobro rechazado después del vencimiento deja la suscripción en mora...
DO $$
DECLARE v facturacion.suscripciones;
BEGIN
  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000001', 'mercado_pago', 'cobro-2', 'rechazado', 100, 'ARS');
  ASSERT v.estado = 'en_mora';
  -- ...y si el reintento del mismo cobro se aprueba, vuelve a activa desde ahora.
  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000001', 'mercado_pago', 'cobro-2', 'aprobado', 100, 'ARS');
  ASSERT v.estado = 'activa';
  ASSERT v.periodo_actual_inicio > now() - interval '1 minute';
END $$;
SELECT pg_temp.ok('mora por cobro rechazado y recuperación en el reintento');

SELECT pg_temp.espera_error(format(
  $$SELECT facturacion.registrar_cobro_suscripcion(%L, 'mercado_pago', 'cobro-1', 'aprobado', 100, 'ARS')$$, :sus2), 'NX409');
SELECT pg_temp.ok('un cobro no puede cambiar de suscripción');

-- -----------------------------------------------------------------------------
-- Vencimientos
-- -----------------------------------------------------------------------------
DO $$ BEGIN
  ASSERT facturacion.vencer_suscripciones() = 1;
  ASSERT (SELECT estado FROM facturacion.suscripciones WHERE id = '41000000-0000-7000-8000-000000000002') = 'expirada',
    'prueba sin medio de pago vencida';
  ASSERT facturacion.vencer_suscripciones() = 0, 'idempotente';
END $$;
SELECT pg_temp.ok('prueba vencida sin medio de pago -> expirada');

-- Volver a suscribirse: pendiente_pago hasta el primer cobro, que arranca el período ahora.
INSERT INTO facturacion.suscripciones (id, familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, proveedor_pago, proveedor_suscripcion_id)
SELECT '41000000-0000-7000-8000-000000000003', :familia2, id, 'pendiente_pago', now(), now() + interval '2 days', 'mercado_pago', 'pre-3'
  FROM facturacion.planes WHERE codigo = 'individual';
DO $$
DECLARE v facturacion.suscripciones;
BEGIN
  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000003', 'mercado_pago', 'cobro-3', 'aprobado', 50, 'ARS');
  ASSERT v.estado = 'activa' AND v.periodo_actual_inicio > now() - interval '1 minute';
  ASSERT (SELECT creditos_disponibles FROM facturacion.saldos_ia WHERE suscripcion_id = v.id) = 300;
END $$;
SELECT pg_temp.ok('nueva suscripción: pendiente_pago -> activa con créditos del plan');

UPDATE facturacion.suscripciones SET cancelar_al_fin_periodo = true, periodo_actual_fin = now() - interval '1 minute',
       periodo_actual_inicio = now() - interval '1 month' WHERE id = '41000000-0000-7000-8000-000000000003';
DO $$ BEGIN
  PERFORM facturacion.vencer_suscripciones();
  ASSERT (SELECT estado FROM facturacion.suscripciones WHERE id = '41000000-0000-7000-8000-000000000003') = 'cancelada';
END $$;
SELECT pg_temp.ok('cancelación al fin del período');

-- Volver a suscribirse mientras el saldo anterior sigue abierto: se cierra donde empieza el nuevo.
INSERT INTO facturacion.suscripciones (id, familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, proveedor_pago, proveedor_suscripcion_id)
SELECT '41000000-0000-7000-8000-000000000004', :familia2, id, 'pendiente_pago', now(), now() + interval '2 days', 'mercado_pago', 'pre-4'
  FROM facturacion.planes WHERE codigo = 'familia';
DO $$
DECLARE v facturacion.suscripciones;
BEGIN
  v := facturacion.registrar_cobro_suscripcion('41000000-0000-7000-8000-000000000004', 'mercado_pago', 'cobro-4', 'aprobado', 80, 'ARS');
  ASSERT (SELECT periodo_fin FROM facturacion.saldos_ia WHERE suscripcion_id = '41000000-0000-7000-8000-000000000003')
       = v.periodo_actual_inicio, 'el saldo anterior se cierra donde empieza el nuevo';
  ASSERT (SELECT creditos_disponibles FROM facturacion.saldos_ia WHERE suscripcion_id = v.id) = 1500;
END $$;
SELECT pg_temp.ok('re-suscripción con saldo anterior abierto');

UPDATE identidad.invitaciones_familia SET expira_en = now() - interval '1 second', creado_en = now() - interval '8 days';
DO $$ BEGIN
  ASSERT identidad.vencer_invitaciones() = 1;
  ASSERT (SELECT estado FROM identidad.invitaciones_familia LIMIT 1) = 'vencida';
END $$;
SELECT pg_temp.ok('invitaciones vencidas');

SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
