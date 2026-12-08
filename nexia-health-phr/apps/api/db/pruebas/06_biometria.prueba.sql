-- =============================================================================
-- Pruebas del Módulo E: rangos plausibles y niveles críticos, particiones
-- mensuales, reglas de origen (manual, plataformas, Bluetooth), versiones e
-- historial, valores críticos en el outbox, equipos vinculados y RLS.
-- Se ejecutan sobre una base recién migrada: db/pruebas/ejecutar.sh
-- =============================================================================
\ir _utilidades.sql

\set p_ana    '''14000000-0000-4000-8000-000000000001'''
\set p_beto   '''14000000-0000-4000-8000-000000000002'''
\set p_eze    '''14000000-0000-4000-8000-000000000003'''
\set u_ana    '''24000000-0000-7000-8000-000000000001'''
\set u_beto   '''24000000-0000-7000-8000-000000000002'''
\set u_eze    '''24000000-0000-7000-8000-000000000003'''
\set r_manual '''74000000-0000-7000-8000-000000000001'''
\set r_hk     '''74000000-0000-7000-8000-000000000002'''
\set equipo   '''84000000-0000-7000-8000-000000000001'''

-- Ana y Beto sin relación; Eze con permiso de lectura (sin reservados) sobre Ana.
BEGIN;
INSERT INTO clinica.pacientes (id, sexo_biologico, anio_nacimiento) VALUES
  (:p_ana, 'femenino', 1988), (:p_beto, 'masculino', 1979), (:p_eze, 'masculino', 1985);

INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_ana,  :p_ana,  'autonoma', 'activo', 'idp|ana-e',  'ana.e@ejemplo.test',  'Ana',  'Pérez', '1988-03-10'),
  (:u_beto, :p_beto, 'autonoma', 'activo', 'idp|beto-e', 'beto.e@ejemplo.test', 'Beto', 'Gómez', '1979-07-01'),
  (:u_eze,  :p_eze,  'autonoma', 'activo', 'idp|eze-e',  'eze.e@ejemplo.test',  'Eze',  'Ruiz',  '1985-11-30');

INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id, alcance, incluye_reservados)
VALUES (:u_ana, :u_eze, :u_ana, 'lectura', false);
COMMIT;
SELECT pg_temp.ok('escenario: dos personas sin relación y un permiso de lectura');

-- -----------------------------------------------------------------------------
-- Rangos plausibles y niveles críticos
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  ASSERT clinica.valor_biometrico_plausible('glucemia', 95, NULL), 'glucemia normal';
  ASSERT NOT clinica.valor_biometrico_plausible('glucemia', 5.3, NULL), 'glucemia en mmol/L sin convertir';
  ASSERT NOT clinica.valor_biometrico_plausible('glucemia', 95, 80), 'solo la presión tiene valor secundario';
  ASSERT clinica.valor_biometrico_plausible('presion_arterial', 120, 80), 'presión normal';
  ASSERT NOT clinica.valor_biometrico_plausible('presion_arterial', 120, NULL), 'la presión necesita la diastólica';
  ASSERT NOT clinica.valor_biometrico_plausible('presion_arterial', 80, 120), 'sistólica >= diastólica';
  ASSERT NOT clinica.valor_biometrico_plausible('saturacion_oxigeno', 0.97, NULL), 'saturación como fracción';
  ASSERT NOT clinica.valor_biometrico_plausible('temperatura', 98.6, NULL), 'temperatura en Fahrenheit';
  ASSERT NOT clinica.valor_biometrico_plausible('pasos', 10.5, NULL), 'pasos enteros';
  ASSERT clinica.valor_biometrico_plausible('pasos', 0, NULL), 'cero pasos es válido';

  ASSERT clinica.nivel_critico_biometrico('glucemia', 53.9, NULL) = 'muy_bajo', 'hipoglucemia nivel 2';
  ASSERT clinica.nivel_critico_biometrico('glucemia', 54, NULL) IS NULL, '54 mg/dL no es crítico';
  ASSERT clinica.nivel_critico_biometrico('glucemia', 250, NULL) IS NULL, '250 mg/dL no es crítico';
  ASSERT clinica.nivel_critico_biometrico('glucemia', 251, NULL) = 'muy_alto', 'hiperglucemia nivel 2';
  ASSERT clinica.nivel_critico_biometrico('presion_arterial', 179, 119) IS NULL, '179/119 no es crítico';
  ASSERT clinica.nivel_critico_biometrico('presion_arterial', 150, 120) = 'muy_alto', 'diastólica >= 120';
  ASSERT clinica.nivel_critico_biometrico('saturacion_oxigeno', 89, NULL) = 'muy_bajo', 'saturación < 90';
  ASSERT clinica.nivel_critico_biometrico('temperatura', 40, NULL) = 'muy_alto', 'fiebre >= 40';
  ASSERT clinica.nivel_critico_biometrico('frecuencia_cardiaca', 180, NULL) IS NULL, 'la frecuencia en actividad no es crítica';
  ASSERT clinica.nivel_critico_biometrico('frecuencia_cardiaca_reposo', 121, NULL) = 'muy_alto', 'taquicardia en reposo';
  ASSERT clinica.nivel_critico_biometrico('peso', 300, NULL) IS NULL, 'el peso no tiene nivel crítico';
END $$;
SELECT pg_temp.ok('rangos plausibles por tipo y umbrales críticos');

-- -----------------------------------------------------------------------------
-- Particiones
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM pg_inherits WHERE inhparent = 'clinica.registros_biometricos'::regclass) = 25,
    'histórico + 24 meses (2026 y 2027)';
  ASSERT (SELECT bool_and(c.relnamespace = 'particiones'::regnamespace)
            FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
           WHERE i.inhparent = 'clinica.registros_biometricos'::regclass), 'todas en el esquema particiones';
  ASSERT clinica.asegurar_particiones_biometria(DATE '2027-06-15') = 0, 'idempotente';
END $$;
SELECT pg_temp.espera_error($$ SELECT clinica.asegurar_particiones_biometria((current_date + 800)::date) $$, 'NX422');
SELECT pg_temp.ok('particiones: histórico y mensuales en su esquema, creación idempotente y con límite');

-- -----------------------------------------------------------------------------
-- Reglas de origen y de valores
-- -----------------------------------------------------------------------------
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, origen_id)
  VALUES (%L, 'glucemia', now(), 100, 'manual', 'x')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'glucemia', now(), 100, 'healthkit')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, origen_id)
  VALUES (%L, 'glucemia', now(), 100, 'bluetooth', 'g:1')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'presion_arterial', now(), 120, 'manual')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'pasos', now(), 1000, 'manual')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, medido_hasta, valor, origen)
  VALUES (%L, 'pasos', now() - interval '3 days', now(), 1000, 'manual')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'peso', '1999-12-31', 70, 'manual')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'peso', now() + interval '2 days', 70, 'manual')
$$, :p_ana), 'NX422');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, zona_horaria)
  VALUES (%L, 'peso', now(), 70, 'manual', 'Marte/Olympus')
$$, :p_ana), 'NX422');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, detalle)
  VALUES (%L, 'peso', now(), 70, 'manual', '[]')
$$, :p_ana), '23514');
SELECT pg_temp.ok('origen: manual sin identificador, plataformas con identificador, Bluetooth con equipo; valores, intervalos y fechas');

-- -----------------------------------------------------------------------------
-- Carga manual: versiones, inmutables, baja e historial
-- -----------------------------------------------------------------------------
SET ROLE nexia_api;
SELECT set_config('nexia.usuario_id', :u_ana, false);

INSERT INTO clinica.registros_biometricos (id, paciente_id, tipo, medido_en, valor, origen, detalle)
VALUES (:r_manual, :p_ana, 'glucemia', now() - interval '1 hour', 110, 'manual', '{"momento": "ayunas"}');
UPDATE clinica.registros_biometricos SET valor = 112, nota = 'antes del desayuno' WHERE id = :r_manual;

SELECT pg_temp.espera_error(format($$
  UPDATE clinica.registros_biometricos SET medido_en = medido_en - interval '1 day' WHERE id = %L
$$, :r_manual), 'NX409');
SELECT pg_temp.espera_error(format($$
  UPDATE clinica.registros_biometricos SET tipo = 'peso', valor = 70 WHERE id = %L
$$, :r_manual), 'NX409');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'peso', now(), 80, 'manual')
$$, :p_beto), '42501');

UPDATE clinica.registros_biometricos SET eliminado_en = now(), motivo_baja = 'usuario' WHERE id = :r_manual;
SELECT pg_temp.espera_error(format($$
  UPDATE clinica.registros_biometricos SET nota = 'tarde' WHERE id = %L
$$, :r_manual), 'NX409');
SELECT pg_temp.espera_error(format($$
  DELETE FROM clinica.registros_biometricos WHERE id = %L
$$, :r_manual), '42501');
SELECT pg_temp.espera_error($$ SELECT count(*) FROM particiones.registros_biometricos_historico $$, '42501');
SELECT pg_temp.ok('manual: versiones, fecha y tipo inmutables, baja definitiva, RLS al escribir, sin borrado ni acceso a particiones');

-- -----------------------------------------------------------------------------
-- Mediciones sincronizadas: sin historial salvo la baja que hace la persona
-- -----------------------------------------------------------------------------
INSERT INTO clinica.registros_biometricos (id, paciente_id, tipo, medido_en, valor, origen, origen_id, fuente)
VALUES (:r_hk, :p_ana, 'peso', '2025-06-01 08:00-03', 71.4, 'healthkit', 'A1B2C3D4-0000-0000-0000-000000000001',
        '{"app": "com.apple.Health", "metodo": "manual"}');
UPDATE clinica.registros_biometricos SET valor = 71.2 WHERE id = :r_hk;
UPDATE clinica.registros_biometricos SET eliminado_en = now(), motivo_baja = 'usuario' WHERE id = :r_hk;

-- Un valor crítico reciente avisa; uno viejo, un duplicado o un cambio dentro del mismo nivel, no.
INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, origen_id)
VALUES (:p_ana, 'glucemia', now() - interval '10 minutes', 48, 'health_connect', 'hc-1'),
       (:p_ana, 'glucemia', now() - interval '3 days', 45, 'health_connect', 'hc-2'),
       (:p_ana, 'glucemia', now() - interval '20 minutes', 140, 'health_connect', 'hc-3');
INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, origen_id, duplicado_de)
SELECT :p_ana, 'glucemia', medido_en, 48, 'healthkit', 'hk-dup', id
  FROM clinica.registros_biometricos WHERE origen_id = 'hc-1';
UPDATE clinica.registros_biometricos SET valor = 46 WHERE origen_id = 'hc-1';
UPDATE clinica.registros_biometricos SET valor = 260 WHERE origen_id = 'hc-3';

-- Eze (lectura, sin reservados) ve lo no reservado y no escribe; Beto no ve nada.
INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, es_reservado)
VALUES (:p_ana, 'peso', now(), 70.8, 'manual', true);
SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.registros_biometricos) = 6, 'Eze no ve la medición reservada';
END $$;
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen)
  VALUES (%L, 'peso', now(), 70, 'manual')
$$, :p_ana), '42501');
SELECT set_config('nexia.usuario_id', :u_beto, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.registros_biometricos) = 0, 'Beto no ve las mediciones de Ana';
END $$;
SELECT pg_temp.ok('sincronizadas: alta, actualización del origen y baja; RLS de lectura con reservados');

-- -----------------------------------------------------------------------------
-- Equipos Bluetooth
-- -----------------------------------------------------------------------------
SELECT set_config('nexia.usuario_id', :u_ana, false);
INSERT INTO clinica.dispositivos_biometricos (id, paciente_id, servicio, nombre, identificador_local, fabricante, modelo)
VALUES (:equipo, :p_ana, 'glucosa', 'Glucómetro', 'AA:BB:CC:DD:EE:FF', 'Ejemplo SA', 'G-100');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.dispositivos_biometricos (paciente_id, servicio, nombre, identificador_local)
  VALUES (%L, 'glucosa', 'Repetido', 'AA:BB:CC:DD:EE:FF')
$$, :p_ana), '23505');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.dispositivos_biometricos (paciente_id, servicio, nombre, ultima_secuencia)
  VALUES (%L, 'balanza', 'Balanza', 3)
$$, :p_ana), '23514');
UPDATE clinica.dispositivos_biometricos SET ultima_secuencia = 41, ultima_lectura_en = now() WHERE id = :equipo;
INSERT INTO clinica.registros_biometricos (paciente_id, tipo, medido_en, valor, origen, origen_id, dispositivo_id)
VALUES (:p_ana, 'glucemia', now() - interval '2 hours', 132, 'bluetooth', '84000000-0000-7000-8000-000000000001:g:41', :equipo);
SELECT pg_temp.espera_error(format($$
  UPDATE clinica.dispositivos_biometricos SET servicio = 'balanza' WHERE id = %L
$$, :equipo), 'NX409');
UPDATE clinica.dispositivos_biometricos SET desvinculado_en = now() WHERE id = :equipo;
SELECT pg_temp.espera_error(format($$
  UPDATE clinica.dispositivos_biometricos SET nombre = 'Otro' WHERE id = %L
$$, :equipo), 'NX409');
-- Desvinculado, el identificador queda libre para volver a vincularlo.
INSERT INTO clinica.dispositivos_biometricos (paciente_id, servicio, nombre, identificador_local)
VALUES (:p_ana, 'glucosa', 'Glucómetro', 'AA:BB:CC:DD:EE:FF');
SELECT set_config('nexia.usuario_id', :u_beto, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.dispositivos_biometricos) = 0, 'Beto no ve los equipos de Ana';
END $$;
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.dispositivos_biometricos (paciente_id, servicio, nombre) VALUES (%L, 'balanza', 'Ajena')
$$, :p_ana), '42501');
RESET ROLE;
SELECT pg_temp.ok('equipos: identificador único entre vinculados, secuencia solo en glucómetros, desvinculación definitiva, RLS');

-- -----------------------------------------------------------------------------
-- Historial, outbox y particiones de destino
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  ASSERT (SELECT array_agg(version ORDER BY version) FROM clinica.historial_cambios
           WHERE tabla = 'registros_biometricos' AND registro_id = '74000000-0000-7000-8000-000000000001') = ARRAY[1, 2, 3],
    'la carga manual guarda cada versión';
  ASSERT (SELECT array_agg(version ORDER BY version) FROM clinica.historial_cambios
           WHERE tabla = 'registros_biometricos' AND registro_id = '74000000-0000-7000-8000-000000000002') = ARRAY[3],
    'de una medición sincronizada solo queda la baja que hizo la persona';
  ASSERT (SELECT actor_usuario_id FROM clinica.historial_cambios
           WHERE tabla = 'registros_biometricos' AND registro_id = '74000000-0000-7000-8000-000000000002')
         = '24000000-0000-7000-8000-000000000001', 'con quién la dio de baja';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.registro_biometrico.cambiado') = 5,
    '3 versiones manuales + baja de la sincronizada + carga reservada';

  ASSERT (SELECT array_agg(payload ->> 'nivel' ORDER BY creado_en, payload ->> 'nivel')
            FROM nucleo.outbox_eventos WHERE tipo = 'clinica.biometria.valor_critico') = ARRAY['muy_bajo', 'muy_alto'],
    'avisan la hipoglucemia reciente y la glucemia que pasó a muy alta; no la vieja, ni el duplicado, ni el cambio dentro del nivel';

  ASSERT (SELECT tableoid::regclass::text FROM clinica.registros_biometricos WHERE id = '74000000-0000-7000-8000-000000000002')
         = 'particiones.registros_biometricos_historico', 'lo anterior a 2026 va al histórico';
  ASSERT (SELECT tableoid::regclass::text FROM clinica.registros_biometricos WHERE id = '74000000-0000-7000-8000-000000000001')
         = 'particiones.registros_biometricos_' || to_char((now() - interval '1 hour') AT TIME ZONE 'UTC', 'YYYY_MM'), 'lo reciente va a su mes';
END $$;
SELECT pg_temp.espera_error($$
  DELETE FROM clinica.registros_biometricos WHERE id = '74000000-0000-7000-8000-000000000001'
$$, 'NX403');
SELECT pg_temp.ok('historial de cargas manuales y bajas, eventos de cambio y de valor crítico, partición de destino');

-- La API mantiene las particiones con su rol.
SET ROLE nexia_api;
DO $$
BEGIN
  ASSERT clinica.asegurar_particiones_biometria((current_date + 92)::date) >= 0, 'la API puede asegurar particiones';
END $$;
RESET ROLE;
SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
