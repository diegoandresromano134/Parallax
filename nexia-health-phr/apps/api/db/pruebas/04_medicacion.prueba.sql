-- =============================================================================
-- Pruebas del Módulo C: vademécum, tratamientos y tramos de pauta, agenda,
-- tomas, avisos de tomas sin registrar, interacciones con datos reservados,
-- historial y RLS. Se ejecutan sobre una base recién migrada: db/pruebas/ejecutar.sh
-- =============================================================================
\ir _utilidades.sql

\set p_ana    '''12000000-0000-4000-8000-000000000001'''
\set p_cami   '''12000000-0000-4000-8000-000000000003'''
\set p_eze    '''12000000-0000-4000-8000-000000000004'''
\set u_ana    '''22000000-0000-7000-8000-000000000001'''
\set u_cami   '''22000000-0000-7000-8000-000000000003'''
\set u_eze    '''22000000-0000-7000-8000-000000000004'''
\set familia  '''32000000-0000-7000-8000-000000000001'''
\set t_ibu    '''62000000-0000-7000-8000-000000000001'''
\set t_sert   '''62000000-0000-7000-8000-000000000002'''
\set t_para   '''62000000-0000-7000-8000-000000000003'''

-- Ana (titular) con Cami (dependiente). Eze tiene permiso de lectura y
-- escritura sobre la historia de Ana, sin datos reservados.
BEGIN;
INSERT INTO clinica.pacientes (id, sexo_biologico, anio_nacimiento) VALUES
  (:p_ana, 'femenino', 1988), (:p_cami, 'femenino', 2018), (:p_eze, 'masculino', 1985);

INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_ana,  :p_ana,  'autonoma',   'activo', 'idp|ana-c', 'ana.c@ejemplo.test', 'Ana',  'Pérez', '1988-03-10'),
  (:u_cami, :p_cami, 'gestionada', 'activo', NULL,        NULL,                 'Cami', 'Pérez', '2018-05-02'),
  (:u_eze,  :p_eze,  'autonoma',   'activo', 'idp|eze-c', 'eze.c@ejemplo.test', 'Eze',  'Ruiz',  '1985-11-30');

INSERT INTO identidad.familias (id, nombre) VALUES (:familia, 'Familia Pérez');

INSERT INTO facturacion.suscripciones (familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, prueba_hasta)
SELECT :familia, p.id, 'prueba', date_trunc('day', now()) - interval '1 day',
       date_trunc('day', now()) + interval '29 days', now() + interval '14 days'
  FROM facturacion.planes p WHERE p.codigo = 'familia' AND p.version = 1;

INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol, parentesco) VALUES
  (:familia, :u_ana,  'titular',     NULL),
  (:familia, :u_cami, 'dependiente', 'hijo_a');

INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id, alcance, incluye_reservados)
VALUES (:u_ana, :u_eze, :u_ana, 'lectura_escritura', false);
COMMIT;
SELECT pg_temp.ok('escenario: titular, dependiente y permiso delegado sin reservados');

-- -----------------------------------------------------------------------------
-- Vademécum
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  ASSERT vademecum.normalizar('  Losartán + HIDROCLOROTIAZIDA 50/12,5 ') = 'losartan hidroclorotiazida 50 12 5',
    'normalizar quita acentos, mayúsculas y signos';
  ASSERT vademecum.gtin_valido('2000000000015'),
    'GTIN-13 con dígito verificador correcto';
  ASSERT NOT vademecum.gtin_valido('2000000000016'), 'dígito verificador incorrecto';
  ASSERT NOT vademecum.gtin_valido('20000000000'), 'longitud inválida';
  ASSERT (SELECT clases FROM vademecum.principios_detalle WHERE codigo = 'ibuprofeno') = ARRAY['aine'],
    'el detalle del principio trae sus clases';
  ASSERT (SELECT count(*) FROM vademecum.medicamentos m
           WHERE 'ibuprofno' OPERATOR(public.<%) m.nombre_normalizado) >= 2,
    'la búsqueda por similitud tolera errores de tipeo';
  ASSERT (SELECT array_agg(p.codigo ORDER BY p.codigo)
            FROM vademecum.medicamentos m
           CROSS JOIN LATERAL vademecum.principios_de(m.id, NULL) AS x(principio_id)
            JOIN vademecum.principios_activos p ON p.id = x.principio_id
           WHERE m.fuente_id = 'demo-013') = ARRAY['hidroclorotiazida', 'losartan'],
    'un producto combinado aporta todos sus principios';
END $$;
SELECT pg_temp.ok('vademécum: normalización, GTIN, clases, similitud y composición');

SELECT pg_temp.espera_error(
  $$INSERT INTO vademecum.medicamentos (nombre_comercial, forma_farmaceutica, gtin, fuente) VALUES ('X', 'comprimido', '2000000000016', 'prueba')$$,
  '23514');
SELECT pg_temp.espera_error(
  $$INSERT INTO vademecum.medicamentos (nombre_comercial, forma_farmaceutica, gtin, fuente) VALUES ('X', 'comprimido', '02000000000015', 'prueba')$$,
  '23505');
SELECT pg_temp.espera_error(
  $$INSERT INTO vademecum.interacciones (codigo, severidad, efecto, recomendacion, fuente)
    SELECT 'sin_lados', 'leve', 'e', 'r', 'f'$$, '23514');
SELECT pg_temp.espera_error(
  $$INSERT INTO vademecum.medicamentos (nombre_comercial, forma_farmaceutica, excipientes, fuente)
    VALUES ('X', 'comprimido', '{"Gluten!"}', 'prueba')$$, '23514');
SELECT pg_temp.ok('vademécum: GTIN, lados de la interacción y excipientes validados');

-- -----------------------------------------------------------------------------
-- Agenda: expansión de pautas (Argentina, UTC-3; 2026-03-02 es lunes)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  z CONSTANT text := 'America/Argentina/Buenos_Aires';
  v timestamptz[];
BEGIN
  v := ARRAY(SELECT clinica.expandir_pauta('{"tipo":"diaria","horarios":["08:00","20:00"]}', z, '2026-03-02', NULL,
                                           '2026-03-02 00:00-03', '2026-03-04 00:00-03'));
  ASSERT v = ARRAY['2026-03-02 11:00Z', '2026-03-02 23:00Z', '2026-03-03 11:00Z', '2026-03-03 23:00Z']::timestamptz[],
    format('diaria: hora de la pared en la zona (%s)', v);

  ASSERT (SELECT count(*) FROM clinica.expandir_pauta('{"tipo":"diaria","horarios":["08:00","20:00"]}', z, '2026-03-02', '2026-03-02',
                                                      '2026-03-02 00:00-03', '2026-03-04 00:00-03')) = 2,
    'la fecha de fin corta la agenda';

  v := ARRAY(SELECT clinica.expandir_pauta('{"tipo":"dias_semana","dias":[1,3],"horarios":["09:00"]}', z, '2026-03-01', NULL,
                                           '2026-03-02 00:00-03', '2026-03-09 00:00-03'));
  ASSERT v = ARRAY['2026-03-02 12:00Z', '2026-03-04 12:00Z']::timestamptz[], 'días de la semana (ISO: 1 = lunes)';

  ASSERT (SELECT array_agg(extract(day FROM x AT TIME ZONE z)::int)
            FROM clinica.expandir_pauta('{"tipo":"cada_dias","cada":3,"horarios":["21:00"]}', z, '2026-03-02', NULL,
                                        '2026-03-01 00:00-03', '2026-03-12 00:00-03') AS x) = ARRAY[2, 5, 8, 11],
    'cada N días desde el inicio';

  ASSERT (SELECT array_agg(to_char(x AT TIME ZONE z, 'HH24:MI'))
            FROM clinica.expandir_pauta('{"tipo":"cada_horas","cada":8,"desde":"06:00"}', z, '2026-03-02', NULL,
                                        '2026-03-02 00:00-03', '2026-03-03 00:00-03') AS x) = ARRAY['06:00', '14:00', '22:00'],
    'cada N horas desde una hora';

  ASSERT (SELECT count(*) FROM clinica.expandir_pauta('{"tipo":"segun_necesidad"}', z, '2026-03-02', NULL,
                                                      '2026-03-02 00:00-03', '2026-03-09 00:00-03')) = 0,
    'según necesidad no tiene horarios';

  ASSERT (SELECT array_agg(to_char(x AT TIME ZONE 'Europe/Madrid', 'HH24:MI'))
            FROM clinica.expandir_pauta('{"tipo":"diaria","horarios":["09:00"]}', 'Europe/Madrid', '2026-03-28', NULL,
                                        '2026-03-28 00:00+01', '2026-03-31 00:00+02') AS x) = ARRAY['09:00', '09:00', '09:00'],
    'con cambio de horario, la toma sigue a la hora de la pared';
END $$;
SELECT pg_temp.ok('agenda: pautas diaria, días de la semana, cada N días, cada N horas y según necesidad');

-- -----------------------------------------------------------------------------
-- Tratamientos (como API, con RLS)
-- -----------------------------------------------------------------------------
SET ROLE nexia_api;
SELECT set_config('nexia.usuario_id', :u_ana, false);

-- Cami: ibuprofeno (producto), Ana: sertralina (psicofármaco) y paracetamol (genérico, a demanda).
INSERT INTO clinica.tratamientos (id, paciente_id, medicamento_id, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado, compartir_con_ia)
SELECT :t_ibu, :p_cami, m.id, 1, 'comprimido', '{"tipo":"diaria","horarios":["08:00","20:00"]}', current_date - 5, NULL, NULL
  FROM vademecum.medicamentos m WHERE m.fuente_id = 'demo-001';

INSERT INTO clinica.tratamientos (id, paciente_id, medicamento_id, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado, compartir_con_ia)
SELECT :t_sert, :p_ana, m.id, 1, 'comprimido', '{"tipo":"diaria","horarios":["09:00"]}', current_date, NULL, NULL
  FROM vademecum.medicamentos m WHERE m.fuente_id = 'demo-021';

INSERT INTO clinica.tratamientos (id, paciente_id, principio_activo_id, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado, compartir_con_ia)
SELECT :t_para, :p_ana, p.id, 500, 'mg', '{"tipo":"segun_necesidad","maximo_diario":4}', current_date, NULL, NULL
  FROM vademecum.principios_activos p WHERE p.codigo = 'paracetamol';

DO $$
DECLARE t clinica.tratamientos;
BEGIN
  SELECT * INTO t FROM clinica.tratamientos WHERE id = '62000000-0000-7000-8000-000000000001';
  ASSERT NOT t.es_reservado AND t.compartir_con_ia AND t.version = 1, 'un medicamento común no es reservado';
  ASSERT clinica.tratamiento_vigente(t), 'recién creado está vigente';
  SELECT * INTO t FROM clinica.tratamientos WHERE id = '62000000-0000-7000-8000-000000000002';
  ASSERT t.es_reservado AND NOT t.compartir_con_ia, 'un psicofármaco nace reservado y fuera del contexto de la IA';
  ASSERT (SELECT count(*) FROM clinica.tramos_pauta) = 3, 'cada tratamiento abre su primer tramo de pauta';
END $$;
SELECT pg_temp.ok('tratamientos: reserva por principio sensible y primer tramo');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tratamientos (paciente_id, nombre_libre, principio_activo_id, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado)
    SELECT %L, 'Algo', p.id, 1, 'comprimido', '{"tipo":"segun_necesidad"}', current_date, false
      FROM vademecum.principios_activos p WHERE p.codigo = 'paracetamol'$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tratamientos (paciente_id, nombre_libre, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado)
    VALUES (%L, 'Té de hierbas', 1, 'taza', '{"tipo":"segun_necesidad"}', current_date, false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tratamientos (paciente_id, nombre_libre, dosis_cantidad, dosis_unidad, pauta, fecha_inicio, es_reservado)
    VALUES (%L, 'Té de hierbas', 1, 'unidad', '{"tipo":"semanal"}', current_date, false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tratamientos (paciente_id, nombre_libre, dosis_cantidad, dosis_unidad, pauta, zona_horaria, fecha_inicio, es_reservado)
    VALUES (%L, 'Té de hierbas', 1, 'unidad', '{"tipo":"segun_necesidad"}', 'Marte/Olympus', current_date, false)$$, :p_ana), 'NX422');
SELECT pg_temp.ok('tratamientos: una sola forma de indicar el medicamento; unidad, pauta y zona válidas');

-- Cambiar la dosis abre un tramo nuevo; cambiar otros datos, no.
UPDATE clinica.tratamientos SET dosis_cantidad = 2 WHERE id = :t_ibu;
UPDATE clinica.tratamientos SET indicaciones = 'Con las comidas' WHERE id = :t_ibu;
DO $$
BEGIN
  ASSERT (SELECT array_agg(dosis_cantidad ORDER BY vigente_desde) FROM clinica.tramos_pauta
           WHERE tratamiento_id = '62000000-0000-7000-8000-000000000001') = ARRAY[1, 2]::numeric[],
    'un tramo por cada cambio de indicación';
  ASSERT (SELECT version FROM clinica.tratamientos WHERE id = '62000000-0000-7000-8000-000000000001') = 3,
    'cada cambio sube la versión';
  ASSERT (SELECT array_agg(operacion::text || version ORDER BY version) FROM clinica.historial_cambios
           WHERE tabla = 'tratamientos' AND registro_id = '62000000-0000-7000-8000-000000000001') = ARRAY['I1', 'U2', 'U3'],
    'el historial registra cada versión';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.tratamiento.cambiado') = 5,
    'cada cambio publica un evento';
END $$;
SELECT pg_temp.ok('tratamientos: tramos de pauta, versión, historial y eventos');

SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tratamientos SET medicamento_id = NULL, nombre_libre = 'Otro' WHERE id = %L$$, :t_ibu), 'NX409');
SELECT pg_temp.espera_error(format($$DELETE FROM clinica.tratamientos WHERE id = %L$$, :t_ibu), '42501');
SELECT pg_temp.ok('tratamientos: el medicamento es inmutable; la API no puede borrar');

-- -----------------------------------------------------------------------------
-- RLS: el permiso sin reservados no ve la sertralina
-- -----------------------------------------------------------------------------
SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$
BEGIN
  ASSERT (SELECT array_agg(id) FROM clinica.tratamientos) = ARRAY['62000000-0000-7000-8000-000000000003']::uuid[],
    'solo ve el tratamiento no reservado de Ana (y nada de Cami)';
  ASSERT (SELECT count(*) FROM clinica.tramos_pauta) = 1, 'los tramos heredan la visibilidad del tratamiento';
END $$;
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tomas (paciente_id, tratamiento_id, programada_para, estado, tomada_en)
    VALUES (%L, %L, now(), 'tomada', now())$$, :p_ana, :t_sert), '42501');
SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tratamientos SET es_reservado = true WHERE id = %L$$, :t_para), '42501');
SELECT pg_temp.ok('tratamientos y tomas: RLS respeta los datos reservados');

-- Agregar tramadol interactúa con la sertralina que Eze no ve: recibe solo la severidad.
DO $$
DECLARE v_tramadol uuid := (SELECT id FROM vademecum.principios_activos WHERE codigo = 'tramadol');
        v_paracetamol uuid := (SELECT id FROM vademecum.principios_activos WHERE codigo = 'paracetamol');
BEGIN
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000001', ARRAY[v_tramadol]) = 'grave',
    'avisa la severidad de la interacción con un tratamiento oculto';
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000001', ARRAY[v_paracetamol]) IS NULL,
    'sin interacción, NULL';
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000001',
           ARRAY[(SELECT id FROM vademecum.principios_activos WHERE codigo = 'sertralina')]) = 'grave',
    'el mismo principio que un tratamiento oculto es duplicidad grave';
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000001',
           ARRAY[(SELECT id FROM vademecum.principios_activos WHERE codigo = 'escitalopram')]) = 'moderada',
    'otro de la misma clase (ISRS) es duplicidad moderada';
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000003', ARRAY[v_tramadol]) IS NULL,
    'sin acceso a la historia, NULL';
END $$;
SELECT set_config('nexia.usuario_id', :u_ana, false);
DO $$
BEGIN
  ASSERT clinica.interaccion_con_reservados('12000000-0000-4000-8000-000000000001',
           ARRAY[(SELECT id FROM vademecum.principios_activos WHERE codigo = 'tramadol')]) IS NULL,
    'quien ve los reservados no necesita el aviso anónimo';
END $$;
SELECT pg_temp.ok('interacciones: aviso sin revelar el tratamiento reservado');

-- -----------------------------------------------------------------------------
-- Tomas
-- -----------------------------------------------------------------------------
-- La agenda solo espera tomas desde que se registró el tratamiento: para
-- probar con horarios pasados se adelanta el primer tramo (rol dueño).
RESET ROLE;
UPDATE clinica.tramos_pauta SET vigente_desde = vigente_desde - interval '3 days'
 WHERE tratamiento_id = :t_ibu
   AND vigente_desde = (SELECT min(vigente_desde) FROM clinica.tramos_pauta WHERE tratamiento_id = :t_ibu);
DELETE FROM clinica.tramos_pauta
 WHERE tratamiento_id = :t_ibu
   AND vigente_desde > (SELECT min(vigente_desde) FROM clinica.tramos_pauta WHERE tratamiento_id = :t_ibu);
SET ROLE nexia_api;
SELECT set_config('nexia.usuario_id', :u_ana, false);

DO $$
DECLARE v_slot timestamptz;
BEGIN
  ASSERT (SELECT count(*) FROM clinica.tomas_programadas('12000000-0000-4000-8000-000000000003',
                                                          now() - interval '2 days', now())) = 4,
    'dos tomas diarias en las últimas 48 horas';
  ASSERT (SELECT count(*) FROM clinica.tomas_programadas('12000000-0000-4000-8000-000000000001',
                                                          now() - interval '2 days', now() + interval '2 days')) = 2,
    'sertralina: solo desde que se registró; paracetamol a demanda no tiene agenda';

  SELECT max(programada_para) INTO v_slot
    FROM clinica.tomas_programadas('12000000-0000-4000-8000-000000000003', now() - interval '1 day', now());
  INSERT INTO clinica.tomas (paciente_id, tratamiento_id, programada_para, estado, tomada_en, dosis_cantidad)
  VALUES ('12000000-0000-4000-8000-000000000003', '62000000-0000-7000-8000-000000000001', v_slot, 'tomada', v_slot, 1);
  PERFORM set_config('pruebas.slot', v_slot::text, false);
END $$;

SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tomas (paciente_id, tratamiento_id, programada_para, estado, motivo_omision)
    VALUES (%L, %L, %L, 'omitida', 'olvido')$$, :p_cami, :t_ibu, current_setting('pruebas.slot')), '23505');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tomas (paciente_id, tratamiento_id, programada_para, estado, tomada_en)
    VALUES (%L, %L, now() - interval '13 hours', 'omitida', now())$$, :p_cami, :t_ibu), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tomas (paciente_id, tratamiento_id, estado, motivo_omision)
    VALUES (%L, %L, 'omitida', 'olvido')$$, :p_ana, :t_para), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.tomas (paciente_id, tratamiento_id, estado, tomada_en)
    VALUES (%L, %L, 'tomada', now())$$, :p_ana, :t_ibu), '42501');
SELECT pg_temp.ok('tomas: una por horario, estado coherente, a demanda solo tomadas y del mismo paciente');

-- Corregir una toma: versión, historial y evento; el horario es inmutable.
UPDATE clinica.tomas SET estado = 'omitida', tomada_en = NULL, dosis_cantidad = NULL, motivo_omision = 'olvido'
 WHERE tratamiento_id = :t_ibu;
DO $$
BEGIN
  ASSERT (SELECT version FROM clinica.tomas WHERE tratamiento_id = '62000000-0000-7000-8000-000000000001') = 2,
    'corregir la toma sube la versión';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos
           WHERE tipo = 'clinica.toma.cambiada' AND payload ->> 'estado' = 'omitida') = 1,
    'la corrección publica un evento con el estado';
END $$;
SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tomas SET programada_para = now() WHERE tratamiento_id = %L$$, :t_ibu), 'NX409');
SELECT pg_temp.ok('tomas: corrección con versión y evento; horario inmutable');

-- -----------------------------------------------------------------------------
-- Avisos de tomas sin registrar
-- -----------------------------------------------------------------------------
-- Ibuprofeno de Cami cada 1 hora, con aviso a los 15 minutos.
UPDATE clinica.tratamientos
   SET pauta = '{"tipo":"cada_horas","cada":1,"desde":"00:00"}', avisar_omision = true, tolerancia_minutos = 15
 WHERE id = :t_ibu;
RESET ROLE;
UPDATE clinica.tramos_pauta SET vigente_desde = now() - interval '1 day'
 WHERE tratamiento_id = :t_ibu
   AND vigente_desde = (SELECT max(vigente_desde) FROM clinica.tramos_pauta WHERE tratamiento_id = :t_ibu);
DELETE FROM clinica.tramos_pauta
 WHERE tratamiento_id = :t_ibu
   AND vigente_desde < (SELECT max(vigente_desde) FROM clinica.tramos_pauta WHERE tratamiento_id = :t_ibu);
SET ROLE nexia_api;

DO $$
DECLARE v_primera integer; v_esperadas integer;
BEGIN
  SELECT count(*) INTO v_esperadas
    FROM clinica.tomas_programadas('12000000-0000-4000-8000-000000000003', now() - interval '7 hours', now()) a
   WHERE a.programada_para + interval '15 minutes' <= now()
     AND a.programada_para + interval '15 minutes' > now() - interval '6 hours'
     AND a.programada_para IS DISTINCT FROM current_setting('pruebas.slot')::timestamptz;

  v_primera := clinica.avisar_tomas_sin_registrar();
  ASSERT v_primera = v_esperadas AND v_primera BETWEEN 5 AND 6,
    format('un aviso por horario vencido sin toma (%s, esperadas %s)', v_primera, v_esperadas);
  ASSERT clinica.avisar_tomas_sin_registrar() = 0, 'cada horario se avisa una sola vez';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.toma.sin_registrar') = v_primera,
    'cada aviso es un evento del outbox';
  ASSERT (SELECT bool_and(agregado_id = '12000000-0000-4000-8000-000000000003') FROM nucleo.outbox_eventos
           WHERE tipo = 'clinica.toma.sin_registrar'), 'el evento es del paciente';
END $$;
SELECT pg_temp.ok('avisos: horarios vencidos sin toma, una sola vez, por outbox');

SELECT pg_temp.espera_error($$SELECT count(*) FROM clinica.avisos_toma$$, '42501');
SELECT pg_temp.ok('avisos: la API no lee la tabla de avisos');

-- -----------------------------------------------------------------------------
-- Finalización y eliminación lógica
-- -----------------------------------------------------------------------------
SELECT set_config('nexia.usuario_id', :u_ana, false);
UPDATE clinica.tratamientos SET finalizado_en = now(), motivo_finalizacion = 'completado' WHERE id = :t_ibu;
SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tratamientos SET indicaciones = 'Otra' WHERE id = %L$$, :t_ibu), 'NX409');
SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tratamientos SET finalizado_en = now() WHERE id = %L$$, :t_sert), '23514');
DO $$
BEGIN
  ASSERT NOT clinica.tratamiento_vigente((SELECT t FROM clinica.tratamientos t WHERE t.id = '62000000-0000-7000-8000-000000000001')),
    'finalizado no está vigente';
  ASSERT (SELECT count(*) FROM clinica.tomas_programadas('12000000-0000-4000-8000-000000000003', now(), now() + interval '1 day')) = 0,
    'un tratamiento finalizado no tiene agenda futura';
END $$;
UPDATE clinica.tratamientos SET eliminado_en = now() WHERE id = :t_ibu;
SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.tratamientos SET eliminado_en = NULL WHERE id = %L$$, :t_ibu), 'NX409');
SELECT pg_temp.ok('finalización: terminal, sin agenda futura; se puede eliminar un registro erróneo');

RESET ROLE;
SELECT pg_temp.espera_error($$DELETE FROM clinica.tomas$$, 'NX403');
SELECT pg_temp.espera_error($$DELETE FROM clinica.tratamientos$$, 'NX403');
SELECT pg_temp.ok('sin borrado físico');

SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
