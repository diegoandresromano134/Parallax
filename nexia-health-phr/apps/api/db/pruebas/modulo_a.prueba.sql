-- =============================================================================
-- Pruebas del Módulo A + Perfil de Cronicidad.
-- Se ejecutan sobre una base recién migrada: db/pruebas/ejecutar.sh
-- Cada bloque falla con ASSERT si una regla no se cumple.
-- =============================================================================
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

-- Ejecuta SQL y exige que falle con el SQLSTATE indicado (todo se revierte).
CREATE FUNCTION pg_temp.espera_error(p_sql text, p_sqlstate text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;  -- dispara los triggers diferidos
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_sqlstate THEN
      RAISE EXCEPTION 'Se esperaba % y se obtuvo % (%): %', p_sqlstate, SQLSTATE, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Se esperaba el error % y no ocurrió: %', p_sqlstate, p_sql;
END $$;

CREATE FUNCTION pg_temp.ok(p_nombre text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE WARNING '✔ %', p_nombre; END $$;

-- Identificadores fijos para legibilidad
\set p_ana    '''10000000-0000-4000-8000-000000000001'''
\set p_bruno  '''10000000-0000-4000-8000-000000000002'''
\set p_cami   '''10000000-0000-4000-8000-000000000003'''
\set p_dora   '''10000000-0000-4000-8000-000000000004'''
\set p_eze    '''10000000-0000-4000-8000-000000000005'''
\set u_ana    '''20000000-0000-7000-8000-000000000001'''
\set u_bruno  '''20000000-0000-7000-8000-000000000002'''
\set u_cami   '''20000000-0000-7000-8000-000000000003'''
\set u_dora   '''20000000-0000-7000-8000-000000000004'''
\set u_eze    '''20000000-0000-7000-8000-000000000005'''
\set familia  '''30000000-0000-7000-8000-000000000001'''

-- -----------------------------------------------------------------------------
DO $$
DECLARE a uuid := nucleo.uuid_generate_v7(); b uuid;
BEGIN
  PERFORM pg_sleep(0.002);
  b := nucleo.uuid_generate_v7();
  ASSERT substring(a::text, 15, 1) = '7', 'el uuid debe ser versión 7';
  ASSERT substring(a::text, 20, 1) IN ('8', '9', 'a', 'b'), 'variante RFC 9562';
  ASSERT a < b, 'uuid v7 debe ser creciente en el tiempo';
END $$;
SELECT pg_temp.ok('uuid v7: versión, variante y orden temporal');

-- -----------------------------------------------------------------------------
-- Alta de una familia completa en UNA transacción (camino feliz)
-- Ana (titular), Bruno (cónyuge co-admin), Cami (hija, 8 años), Dora (abuela, 85).
-- Eze: padre de Cami, con cuenta propia y sin familia en Nexia.
-- -----------------------------------------------------------------------------
BEGIN;
INSERT INTO clinica.pacientes (id, sexo_biologico, anio_nacimiento) VALUES
  (:p_ana, 'femenino', 1988), (:p_bruno, 'masculino', 1986), (:p_cami, 'femenino', 2018),
  (:p_dora, 'femenino', 1941), (:p_eze, 'masculino', 1985);

INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_ana,   :p_ana,   'autonoma',   'activo', 'idp|ana',   'ana@ejemplo.test',   'Ana',   'Pérez', '1988-03-10'),
  (:u_bruno, :p_bruno, 'autonoma',   'activo', 'idp|bruno', 'bruno@ejemplo.test', 'Bruno', 'Gómez', '1986-07-22'),
  (:u_cami,  :p_cami,  'gestionada', 'activo', NULL,        NULL,                 'Cami',  'Gómez', '2018-05-02'),
  (:u_dora,  :p_dora,  'gestionada', 'activo', NULL,        'ana@ejemplo.test',   'Dora',  'Pérez', '1941-01-15'),
  (:u_eze,   :p_eze,   'autonoma',   'activo', 'idp|eze',   'eze@ejemplo.test',   'Eze',   'Ruiz',  '1985-11-30');

INSERT INTO identidad.familias (id, nombre) VALUES (:familia, 'Familia Pérez Gómez');

INSERT INTO facturacion.suscripciones (familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, prueba_hasta)
SELECT :familia, p.id, 'prueba', date_trunc('day', now()) - interval '1 day',
       date_trunc('day', now()) + interval '29 days', now() + interval '14 days'
  FROM facturacion.planes p WHERE p.codigo = 'familia' AND p.version = 1;

INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol, parentesco) VALUES
  (:familia, :u_ana,   'titular',     NULL),
  (:familia, :u_bruno, 'co_admin',    'conyuge'),
  (:familia, :u_cami,  'dependiente', 'hijo_a'),
  (:familia, :u_dora,  'dependiente', 'padre_madre');

SELECT facturacion.abrir_periodo_creditos(s.id) FROM facturacion.suscripciones s WHERE s.familia_id = :familia;
COMMIT;
SELECT pg_temp.ok('alta de familia con titular, co-admin y dependientes');

-- -----------------------------------------------------------------------------
-- Invariantes de la familia
-- -----------------------------------------------------------------------------
SELECT pg_temp.espera_error($$INSERT INTO identidad.familias (nombre) VALUES ('Sin titular')$$, 'NX409');
SELECT pg_temp.ok('una familia sin titular no se puede confirmar');

SELECT pg_temp.espera_error(format(
  $$UPDATE identidad.miembros_familia SET rol = 'titular' WHERE familia_id = %L AND usuario_id = %L$$,
  :familia, :u_bruno), '23505');
SELECT pg_temp.ok('no puede haber dos titulares');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES (%L, %L, 'miembro')$$,
  :familia, :u_eze), 'NX402');
SELECT pg_temp.ok('límite de cuentas autónomas del plan (2)');

SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.pacientes (id, anio_nacimiento) VALUES ('10000000-0000-4000-8000-0000000000a1', 2020), ('10000000-0000-4000-8000-0000000000a2', 2022);
  INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, nombre, apellido, fecha_nacimiento) VALUES
    ('20000000-0000-7000-8000-0000000000a1', '10000000-0000-4000-8000-0000000000a1', 'gestionada', 'activo', 'X', 'Y', '2020-01-01'),
    ('20000000-0000-7000-8000-0000000000a2', '10000000-0000-4000-8000-0000000000a2', 'gestionada', 'activo', 'Z', 'Y', '2022-01-01');
  INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES (%1$L, '20000000-0000-7000-8000-0000000000a1', 'dependiente');
  INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES (%1$L, '20000000-0000-7000-8000-0000000000a2', 'dependiente');
$$, :familia), 'NX402');
SELECT pg_temp.ok('límite de dependientes del plan (3)');

SELECT pg_temp.espera_error(format($$
  UPDATE identidad.miembros_familia SET estado = 'finalizada', baja_en = now() WHERE usuario_id = %L;
  INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES (%L, %L, 'dependiente');
$$, :u_bruno, :familia, :u_eze), 'NX422');
SELECT pg_temp.ok('un dependiente debe tener cuenta gestionada');

SELECT pg_temp.espera_error(format($$
  UPDATE identidad.miembros_familia SET estado = 'finalizada', baja_en = now() WHERE usuario_id = %L;
  INSERT INTO clinica.pacientes (id, anio_nacimiento) VALUES ('10000000-0000-4000-8000-0000000000b1', 2011);
  INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento)
    VALUES ('20000000-0000-7000-8000-0000000000b1', '10000000-0000-4000-8000-0000000000b1', 'autonoma', 'activo', 'idp|teen', 'teen@ejemplo.test', 'Teo', 'Gómez', current_date - interval '15 years');
  INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol) VALUES (%L, '20000000-0000-7000-8000-0000000000b1', 'co_admin');
$$, :u_bruno, :familia), 'NX422');
SELECT pg_temp.ok('un menor de 18 no puede ser co-admin');

SELECT pg_temp.espera_error(format(
  $$UPDATE identidad.usuarios SET tipo_cuenta = 'autonoma', idp_sujeto = 'idp|dora', email = 'dora@ejemplo.test' WHERE id = %L$$,
  :u_dora), 'NX422');
SELECT pg_temp.ok('dar app propia a un dependiente exige cambiar su rol en la misma transacción');

BEGIN;
SELECT identidad.transferir_titularidad(:familia, :u_bruno);
DO $$ BEGIN
  ASSERT (SELECT rol FROM identidad.miembros_familia WHERE usuario_id = '20000000-0000-7000-8000-000000000002' AND estado = 'activa') = 'titular';
  ASSERT (SELECT rol FROM identidad.miembros_familia WHERE usuario_id = '20000000-0000-7000-8000-000000000001' AND estado = 'activa') = 'co_admin';
END $$;
SELECT identidad.transferir_titularidad(:familia, :u_ana);
COMMIT;
SELECT pg_temp.ok('transferencia de titularidad (ida y vuelta)');

-- -----------------------------------------------------------------------------
-- Créditos de IA
-- -----------------------------------------------------------------------------
SELECT facturacion.reservar_creditos(:familia, :u_ana, '40000000-0000-4000-8000-000000000001', 'asistente_chat', 100);
SELECT facturacion.reservar_creditos(:familia, :u_ana, '40000000-0000-4000-8000-000000000001', 'asistente_chat', 100); -- reintento
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM facturacion.consumo_ia_log) = 1, 'la reserva debe ser idempotente';
  ASSERT (SELECT creditos_disponibles FROM facturacion.saldos_ia) = 1400;
END $$;
SELECT pg_temp.ok('reserva idempotente');

DO $$ BEGIN
  -- 20k tokens de entrada x 1 + 2k de salida x 5 = 30 créditos
  ASSERT facturacion.confirmar_consumo('40000000-0000-4000-8000-000000000001', 'llm_demo', 'modelo_estandar', 20000, 2000) = 30;
  ASSERT facturacion.confirmar_consumo('40000000-0000-4000-8000-000000000001', 'llm_demo', 'modelo_estandar', 20000, 2000) = 30;
  ASSERT (SELECT (creditos_reservados, creditos_consumidos, creditos_disponibles) FROM facturacion.saldos_ia) = (0, 30, 1470);
END $$;
SELECT pg_temp.ok('confirmación por tarifa, idempotente');

SELECT pg_temp.espera_error(format(
  $$SELECT facturacion.reservar_creditos(%L, %L, gen_random_uuid(), 'vision_plato', 5000)$$, :familia, :u_bruno), 'NX402');
SELECT pg_temp.ok('créditos insuficientes -> NX402 (up-sell)');

SELECT pg_temp.espera_error(format(
  $$SELECT facturacion.reservar_creditos(%L, %L, gen_random_uuid(), 'asistente_chat', 1)$$, :familia, :u_eze), 'NX403');
SELECT pg_temp.ok('un no-miembro no puede consumir créditos de la familia');

SELECT facturacion.reservar_creditos(:familia, :u_bruno, '40000000-0000-4000-8000-000000000002', 'vision_plato', 50);
SELECT facturacion.liberar_reserva('40000000-0000-4000-8000-000000000002', 'error_proveedor');
DO $$ BEGIN
  ASSERT (SELECT creditos_reservados FROM facturacion.saldos_ia) = 0;
  ASSERT (SELECT estado FROM facturacion.consumo_ia_log WHERE solicitud_id = '40000000-0000-4000-8000-000000000002') = 'liberado';
END $$;
SELECT pg_temp.ok('liberación de reserva');

SELECT facturacion.reservar_creditos(:familia, :u_ana, '40000000-0000-4000-8000-000000000003', 'asistente_chat', 1300);
DO $$ BEGIN
  -- 240k x 1 + 200k x 5 = 1240 créditos -> 1270 / 1500 = 84,7 %
  ASSERT facturacion.confirmar_consumo('40000000-0000-4000-8000-000000000003', 'llm_demo', 'modelo_estandar', 240000, 200000) = 1240;
  ASSERT (SELECT umbral_notificado FROM facturacion.saldos_ia) = 80;
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'facturacion.creditos.umbral_alcanzado') = 1;
END $$;
SELECT pg_temp.ok('aviso de umbral 80 % vía outbox');

INSERT INTO facturacion.compras_creditos (id, familia_id, paquete_id, comprador_usuario_id, creditos, precio, moneda, proveedor_pago)
SELECT '50000000-0000-7000-8000-000000000001', :familia, p.id, :u_ana, p.creditos, p.precio, p.moneda, 'mercado_pago'
  FROM facturacion.paquetes_creditos p WHERE p.codigo = 'extra_500';
SELECT facturacion.acreditar_compra('50000000-0000-7000-8000-000000000001', 'mp-123');
SELECT facturacion.acreditar_compra('50000000-0000-7000-8000-000000000001', 'mp-123'); -- webhook repetido
DO $$ BEGIN
  ASSERT (SELECT (creditos_extra, creditos_disponibles, umbral_notificado::int) FROM facturacion.saldos_ia) = (500, 730, 0);
END $$;
SELECT pg_temp.ok('compra de paquete idempotente y rearme de avisos');

-- -----------------------------------------------------------------------------
-- Perfil de cronicidad (toggles)
-- -----------------------------------------------------------------------------
INSERT INTO clinica.perfil_cronicidad (paciente_id, patologia_id, parametros)
SELECT v.paciente_id::uuid, p.id, v.parametros::jsonb
  FROM (VALUES
    (:p_ana,  'hipertension',    '{"objetivo_sistolica_max": 130}'),
    (:p_ana,  'depresion',       '{}'),
    (:p_cami, 'celiaquia',       '{"evitar_trazas": true}'),
    (:p_dora, 'diabetes_tipo_2', '{"usa_insulina": false}'),
    (:p_dora, 'hipertension',    '{}')
  ) AS v (paciente_id, codigo, parametros)
  JOIN clinica.patologias p ON p.codigo = v.codigo;

DO $$ BEGIN
  ASSERT (SELECT es_reservado FROM clinica.perfil_cronicidad pc JOIN clinica.patologias p ON p.id = pc.patologia_id
           WHERE p.codigo = 'depresion'), 'salud mental nace reservada';
  ASSERT NOT (SELECT es_reservado FROM clinica.perfil_cronicidad pc JOIN clinica.patologias p ON p.id = pc.patologia_id
               WHERE p.codigo = 'celiaquia');
END $$;
SELECT pg_temp.ok('la sensibilidad se hereda del catálogo');

UPDATE clinica.perfil_cronicidad SET activo = false WHERE paciente_id = :p_cami;
DO $$ BEGIN
  ASSERT (SELECT version FROM clinica.perfil_cronicidad WHERE paciente_id = '10000000-0000-4000-8000-000000000003') = 2;
  ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad_historial WHERE paciente_id = '10000000-0000-4000-8000-000000000003') = 2;
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.perfil_cronicidad.cambiado') = 6;
  ASSERT (SELECT (payload ->> 'toggle_cambiado')::boolean FROM nucleo.outbox_eventos
           WHERE tipo = 'clinica.perfil_cronicidad.cambiado' ORDER BY id DESC LIMIT 1);
END $$;
UPDATE clinica.perfil_cronicidad SET activo = true WHERE paciente_id = :p_cami;
SELECT pg_temp.ok('toggle: versión, historial y evento para el motor de reglas');

SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.perfil_cronicidad (paciente_id, patologia_id, origen, activo)
  SELECT %L::uuid, id, 'inferido_laboratorio', true FROM clinica.patologias WHERE codigo = 'prediabetes'
$$, :p_ana), '23514');
SELECT pg_temp.ok('un diagnóstico inferido por IA no se activa sin confirmación humana');

SELECT pg_temp.espera_error($$DELETE FROM clinica.perfil_cronicidad$$, 'NX403');
SELECT pg_temp.espera_error($$UPDATE clinica.perfil_cronicidad_historial SET activo = false$$, 'NX403');
SELECT pg_temp.ok('sin borrado físico; historial inmutable');

-- -----------------------------------------------------------------------------
-- Permisos de acceso
-- -----------------------------------------------------------------------------
SELECT pg_temp.espera_error(format(
  $$INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id) VALUES (%L, %L, %L)$$,
  :u_ana, :u_eze, :u_bruno), 'NX403');
SELECT pg_temp.ok('nadie otorga acceso a los datos de otro adulto');

INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id, alcance, incluye_reservados)
VALUES (:u_ana, :u_bruno, :u_ana, 'lectura', false),   -- Ana comparte su historia con Bruno, sin datos reservados
       (:u_cami, :u_eze, :u_ana, 'lectura', false);    -- Ana (custodia) comparte la de Cami con su padre
SELECT pg_temp.ok('permisos otorgados por el sujeto y por la custodia');

-- -----------------------------------------------------------------------------
-- Row-Level Security (como rol de la API)
-- -----------------------------------------------------------------------------
UPDATE clinica.perfil_cronicidad SET compartir_con_ia = false WHERE paciente_id = :p_ana
   AND patologia_id = (SELECT id FROM clinica.patologias WHERE codigo = 'depresion');

SET ROLE nexia_api;

SELECT set_config('nexia.usuario_id', '', false);
DO $$ BEGIN ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad) = 0, 'sin usuario no se ve nada'; END $$;

SELECT set_config('nexia.usuario_id', :u_ana, false);
DO $$ BEGIN ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad) = 5, 'Ana: lo suyo + Cami + Dora'; END $$;

SELECT set_config('nexia.usuario_id', :u_bruno, false);
DO $$ BEGIN
  -- Cami (1) + Dora (2) + hipertensión de Ana por permiso (1); la depresión de Ana es reservada
  ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad) = 4, 'Bruno: dependientes + lo no reservado de Ana';
  ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad_historial
           WHERE paciente_id = '10000000-0000-4000-8000-000000000001') = 0, 'el historial no se delega';
END $$;
UPDATE clinica.perfil_cronicidad SET parametros = '{"evitar_trazas": false}' WHERE paciente_id = :p_cami;
DO $$ BEGIN
  ASSERT (SELECT parametros ->> 'evitar_trazas' FROM clinica.perfil_cronicidad
           WHERE paciente_id = '10000000-0000-4000-8000-000000000003') = 'false', 'el co-admin edita a un dependiente';
END $$;

SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$ BEGIN ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad) = 1, 'Eze: solo Cami, por permiso'; END $$;
UPDATE clinica.perfil_cronicidad SET activo = false WHERE paciente_id = :p_cami;
DO $$ BEGIN
  ASSERT (SELECT activo FROM clinica.perfil_cronicidad WHERE paciente_id = '10000000-0000-4000-8000-000000000003'),
    'un permiso de lectura no permite modificar';
END $$;

SELECT pg_temp.espera_error($$UPDATE facturacion.saldos_ia SET creditos_extra = 999999$$, '42501');
SELECT pg_temp.espera_error($$INSERT INTO clinica.perfil_cronicidad_historial (perfil_cronicidad_id, paciente_id, version, operacion, activo, estado_clinico, instantanea)
                              SELECT id, paciente_id, 99, 'U', true, 'confirmada', '{}' FROM clinica.perfil_cronicidad LIMIT 1$$, '42501');
SELECT pg_temp.espera_error($$DELETE FROM clinica.perfil_cronicidad$$, '42501');
RESET ROLE;
SELECT pg_temp.ok('RLS: propio, dependientes, permisos delegados y datos reservados');
SELECT pg_temp.ok('la API no puede tocar saldos, historial ni borrar datos clínicos');

SET ROLE nexia_worker_clinico;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM clinica.perfil_cronicidad) = 4, 'el worker no ve lo que no se comparte con la IA';
END $$;
SELECT pg_temp.espera_error($$SELECT * FROM identidad.usuarios$$, '42501');
RESET ROLE;
SELECT pg_temp.ok('el worker clínico no accede a la identidad');

SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
