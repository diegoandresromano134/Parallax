-- =============================================================================
-- Pruebas del Módulo B: reglas por patología, eventos médicos, estudios,
-- historial de cambios, RLS, cupo de almacenamiento y purga de archivos.
-- Se ejecutan sobre una base recién migrada: db/pruebas/ejecutar.sh
-- =============================================================================
\ir _utilidades.sql

\set p_ana    '''11000000-0000-4000-8000-000000000001'''
\set p_bruno  '''11000000-0000-4000-8000-000000000002'''
\set p_cami   '''11000000-0000-4000-8000-000000000003'''
\set p_eze    '''11000000-0000-4000-8000-000000000004'''
\set u_ana    '''21000000-0000-7000-8000-000000000001'''
\set u_bruno  '''21000000-0000-7000-8000-000000000002'''
\set u_cami   '''21000000-0000-7000-8000-000000000003'''
\set u_eze    '''21000000-0000-7000-8000-000000000004'''
\set familia  '''31000000-0000-7000-8000-000000000001'''

-- Ana (titular), Bruno (miembro adulto, cuenta propia) y Cami (dependiente).
-- Eze no tiene familia; Ana le comparte su historia sin datos reservados.
BEGIN;
INSERT INTO clinica.pacientes (id, sexo_biologico, anio_nacimiento) VALUES
  (:p_ana, 'femenino', 1988), (:p_bruno, 'masculino', 1986),
  (:p_cami, 'femenino', 2018), (:p_eze, 'masculino', 1985);

INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_ana,   :p_ana,   'autonoma',   'activo', 'idp|ana',   'ana@ejemplo.test',   'Ana',   'Pérez', '1988-03-10'),
  (:u_bruno, :p_bruno, 'autonoma',   'activo', 'idp|bruno', 'bruno@ejemplo.test', 'Bruno', 'Gómez', '1986-07-22'),
  (:u_cami,  :p_cami,  'gestionada', 'activo', NULL,        NULL,                 'Cami',  'Gómez', '2018-05-02'),
  (:u_eze,   :p_eze,   'autonoma',   'activo', 'idp|eze',   'eze@ejemplo.test',   'Eze',   'Ruiz',  '1985-11-30');

INSERT INTO identidad.familias (id, nombre) VALUES (:familia, 'Familia Pérez Gómez');

INSERT INTO facturacion.suscripciones (familia_id, plan_id, estado, periodo_actual_inicio, periodo_actual_fin, prueba_hasta)
SELECT :familia, p.id, 'prueba', date_trunc('day', now()) - interval '1 day',
       date_trunc('day', now()) + interval '29 days', now() + interval '14 days'
  FROM facturacion.planes p WHERE p.codigo = 'familia' AND p.version = 1;

INSERT INTO identidad.miembros_familia (familia_id, usuario_id, rol, parentesco) VALUES
  (:familia, :u_ana,   'titular',     NULL),
  (:familia, :u_bruno, 'miembro',     'conyuge'),
  (:familia, :u_cami,  'dependiente', 'hijo_a');

INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id, alcance, incluye_reservados)
VALUES (:u_ana, :u_eze, :u_ana, 'lectura_escritura', false);
COMMIT;
SELECT pg_temp.ok('escenario: familia con titular, miembro y dependiente; permiso delegado');

-- -----------------------------------------------------------------------------
-- Reglas por patología
-- -----------------------------------------------------------------------------
DO $$
DECLARE v_antes integer; v_despues integer; v_eventos integer;
BEGIN
  ASSERT (SELECT bool_and(jsonb_typeof(reglas) = 'array') FROM clinica.patologias), 'reglas debe ser un array';
  ASSERT (SELECT jsonb_array_length(reglas) FROM clinica.patologias WHERE codigo = 'celiaquia') = 2,
    'la semilla carga las reglas de celiaquía';

  SELECT version_reglas INTO v_antes FROM clinica.patologias WHERE codigo = 'hipertension';
  UPDATE clinica.patologias SET nombre = nombre WHERE codigo = 'hipertension';
  ASSERT (SELECT version_reglas FROM clinica.patologias WHERE codigo = 'hipertension') = v_antes,
    'sin cambio de reglas no sube la versión';

  SELECT count(*) INTO v_eventos FROM nucleo.outbox_eventos WHERE tipo = 'clinica.patologia.reglas_cambiadas';
  UPDATE clinica.patologias SET reglas = reglas || '[{"tipo":"vigilar","nutriente":"potasio"}]'::jsonb
   WHERE codigo = 'hipertension';
  SELECT version_reglas INTO v_despues FROM clinica.patologias WHERE codigo = 'hipertension';
  ASSERT v_despues = v_antes + 1, 'cambiar las reglas sube version_reglas';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.patologia.reglas_cambiadas') = v_eventos + 1,
    'cambiar las reglas publica un evento';
END $$;
SELECT pg_temp.ok('reglas: version_reglas y evento solo cuando cambian');

SELECT pg_temp.espera_error($$UPDATE clinica.patologias SET reglas = '{}' WHERE codigo = 'celiaquia'$$, '23514');
SELECT pg_temp.ok('reglas debe ser un array');

-- -----------------------------------------------------------------------------
-- Eventos médicos (como API, con RLS)
-- -----------------------------------------------------------------------------
SET ROLE nexia_api;
SELECT set_config('nexia.usuario_id', :u_ana, false);

INSERT INTO clinica.eventos_medicos (id, paciente_id, tipo, titulo, fecha, es_reservado)
VALUES ('41000000-0000-7000-8000-000000000001', :p_ana, 'cirugia', 'Apendicectomía', '2015-06-20', NULL);

INSERT INTO clinica.eventos_medicos (id, paciente_id, tipo, titulo, fecha, precision_fecha, patologia_id, es_reservado)
SELECT '41000000-0000-7000-8000-000000000002', :p_ana, 'diagnostico', 'Diagnóstico de depresión', '2019-03-01', 'mes', p.id, NULL
  FROM clinica.patologias p WHERE p.codigo = 'depresion';

INSERT INTO clinica.eventos_medicos (id, paciente_id, tipo, titulo, fecha, precision_fecha, detalles, es_reservado)
VALUES ('41000000-0000-7000-8000-000000000003', :p_cami, 'vacuna', 'Triple viral', '2019-01-01', 'anio',
        '{"dosis": "1ª dosis"}', NULL);

DO $$
BEGIN
  ASSERT NOT (SELECT es_reservado FROM clinica.eventos_medicos WHERE id = '41000000-0000-7000-8000-000000000001'),
    'un evento sin patología sensible no es reservado';
  ASSERT (SELECT es_reservado FROM clinica.eventos_medicos WHERE id = '41000000-0000-7000-8000-000000000002'),
    'un evento de una patología sensible nace reservado';
END $$;
SELECT pg_temp.ok('eventos: la reserva se hereda de la patología');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, precision_fecha, es_reservado)
    VALUES (%L, 'vacuna', 'Antitetánica', '2010-03-15', 'mes', false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, precision_fecha, es_reservado)
    VALUES (%L, 'vacuna', 'Antitetánica', '2010-03-01', 'anio', false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, fecha_fin, es_reservado)
    VALUES (%L, 'internacion', 'Neumonía', '2020-05-10', '2020-05-01', false)$$, :p_ana), '23514');
SELECT pg_temp.ok('eventos: precisión de fecha coherente y fin posterior al inicio');

UPDATE clinica.eventos_medicos SET institucion = 'Hospital de Clínicas'
 WHERE id = '41000000-0000-7000-8000-000000000001';

DO $$
BEGIN
  ASSERT (SELECT version FROM clinica.eventos_medicos WHERE id = '41000000-0000-7000-8000-000000000001') = 2,
    'cada cambio sube la versión';
  ASSERT (SELECT array_agg(operacion::text || version ORDER BY version) FROM clinica.historial_cambios
           WHERE tabla = 'eventos_medicos' AND registro_id = '41000000-0000-7000-8000-000000000001') = ARRAY['I1', 'U2'],
    'el historial registra el alta y la modificación';
  ASSERT (SELECT actor_usuario_id FROM clinica.historial_cambios
           WHERE registro_id = '41000000-0000-7000-8000-000000000001' AND version = 2) = '21000000-0000-7000-8000-000000000001',
    'el historial guarda quién hizo el cambio';
END $$;
SELECT pg_temp.ok('eventos: versión e historial con actor');

SELECT pg_temp.espera_error(format(
  $$UPDATE clinica.eventos_medicos SET paciente_id = %L WHERE id = '41000000-0000-7000-8000-000000000001'$$, :p_cami), 'NX409');
SELECT pg_temp.espera_error(
  $$DELETE FROM clinica.eventos_medicos WHERE id = '41000000-0000-7000-8000-000000000001'$$, '42501');
SELECT pg_temp.ok('eventos: paciente inmutable; la API no puede borrar');

-- -----------------------------------------------------------------------------
-- RLS sobre eventos
-- -----------------------------------------------------------------------------
-- Eze: permiso de lectura y escritura sobre Ana, sin reservados.
SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.eventos_medicos WHERE paciente_id = '11000000-0000-4000-8000-000000000001') = 1,
    'el permiso sin reservados no ve el evento reservado';
  ASSERT (SELECT count(*) FROM clinica.historial_cambios) = 0,
    'el historial es solo para quien tiene control pleno';
END $$;
INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, es_reservado)
VALUES (:p_ana, 'consulta', 'Control clínico', '2026-01-10', false);
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, es_reservado)
    VALUES (%L, 'consulta', 'Psiquiatría', '2026-01-10', true)$$, :p_ana), '42501');
SELECT pg_temp.espera_error(
  $$UPDATE clinica.eventos_medicos SET es_reservado = true WHERE id = '41000000-0000-7000-8000-000000000001'$$, '42501');
SELECT pg_temp.ok('eventos: el permiso sin reservados escribe, pero no crea ni oculta datos reservados');

-- Bruno: miembro adulto de la familia, sin permiso: no ve la historia de Ana ni la de Cami.
SELECT set_config('nexia.usuario_id', :u_bruno, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.eventos_medicos) = 0, 'un miembro no ve historias ajenas';
END $$;
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.eventos_medicos (paciente_id, tipo, titulo, fecha, es_reservado)
    VALUES (%L, 'consulta', 'Control', '2026-01-10', false)$$, :p_ana), '42501');
SELECT pg_temp.ok('eventos: sin permiso no hay lectura ni escritura');

-- Ana (custodia) ve los de Cami.
SELECT set_config('nexia.usuario_id', :u_ana, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.eventos_medicos WHERE paciente_id = '11000000-0000-4000-8000-000000000003') = 1,
    'la custodia ve la historia del dependiente';
END $$;
SELECT pg_temp.ok('eventos: la custodia ve la historia de sus dependientes');

-- -----------------------------------------------------------------------------
-- Estudios
-- -----------------------------------------------------------------------------
INSERT INTO clinica.estudios (id, paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado, estado)
VALUES ('51000000-0000-7000-8000-000000000001', :p_ana, 'laboratorio', 'Hemograma', 'hemograma.pdf',
        'application/pdf', 1048576, sha256('estudio-1'::bytea), NULL, 'disponible');

INSERT INTO clinica.estudios (id, paciente_id, evento_medico_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
VALUES ('51000000-0000-7000-8000-000000000002', :p_ana, '41000000-0000-7000-8000-000000000002', 'informe',
        'Informe psiquiátrico', 'informe.pdf', 'application/pdf', 2048, sha256('estudio-2'::bytea), NULL);

DO $$
DECLARE e clinica.estudios;
BEGIN
  SELECT * INTO e FROM clinica.estudios WHERE id = '51000000-0000-7000-8000-000000000001';
  ASSERT e.estado = 'pendiente_carga' AND e.cargado_en IS NULL, 'un estudio nace pendiente de carga';
  ASSERT e.clave_objeto = 'pacientes/11000000-0000-4000-8000-000000000001/estudios/51000000-0000-7000-8000-000000000001',
    'la clave del objeto se deriva de los ids';
  ASSERT NOT e.es_reservado, 'sin evento, no es reservado';
  ASSERT (SELECT es_reservado FROM clinica.estudios WHERE id = '51000000-0000-7000-8000-000000000002'),
    'hereda la reserva del evento vinculado';
END $$;
SELECT pg_temp.ok('estudios: nace pendiente, clave derivada y reserva heredada');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.estudios (paciente_id, evento_medico_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
    VALUES (%L, '41000000-0000-7000-8000-000000000003', 'otro', 'Ajeno', 'a.pdf', 'application/pdf', 10, sha256('x'::bytea), false)$$,
  :p_ana), '23503');
SELECT pg_temp.ok('estudios: solo se vinculan a eventos del mismo paciente');

SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
    VALUES (%L, 'otro', 'Repetido', 'otro.pdf', 'application/pdf', 1048576, sha256('estudio-1'::bytea), false)$$, :p_ana), '23505');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
    VALUES (%L, 'otro', 'Ejecutable', 'a.exe', 'application/x-msdownload', 10, sha256('y'::bytea), false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
    VALUES (%L, 'otro', 'Ruta', '../a.pdf', 'application/pdf', 10, sha256('z'::bytea), false)$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format(
  $$INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
    VALUES (%L, 'otro', 'Enorme', 'a.pdf', 'application/pdf', 52428801, sha256('w'::bytea), false)$$, :p_ana), '23514');
SELECT pg_temp.ok('estudios: sin duplicados por paciente; tipo, nombre y tamaño acotados');

UPDATE clinica.estudios SET estado = 'disponible' WHERE id = '51000000-0000-7000-8000-000000000001';
DO $$
BEGIN
  ASSERT (SELECT cargado_en IS NOT NULL AND version = 2 FROM clinica.estudios
           WHERE id = '51000000-0000-7000-8000-000000000001'), 'confirmar la carga sella cargado_en';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos
           WHERE tipo = 'clinica.estudio.cambiado' AND payload ->> 'estado' = 'disponible'
             AND payload ->> 'registro_id' = '51000000-0000-7000-8000-000000000001') = 1,
    'la carga confirmada publica un evento (lo usará el módulo F)';
END $$;
SELECT pg_temp.ok('estudios: confirmación de carga con evento');

SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET estado = 'pendiente_carga' WHERE id = '51000000-0000-7000-8000-000000000001'$$, 'NX409');
SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET tipo_contenido = 'image/png' WHERE id = '51000000-0000-7000-8000-000000000001'$$, 'NX409');
SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET sha256 = sha256('otro'::bytea) WHERE id = '51000000-0000-7000-8000-000000000002'$$, 'NX409');
SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET clave_objeto = 'otra' WHERE id = '51000000-0000-7000-8000-000000000002'$$, '428C9');
SELECT pg_temp.ok('estudios: el archivo verificado y su clave son inmutables');

-- RLS: Eze no ve el estudio reservado de Ana.
SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$
BEGIN
  ASSERT (SELECT array_agg(titulo) FROM clinica.estudios) = ARRAY['Hemograma'], 'sin reservados, solo ve lo no reservado';
END $$;
SELECT pg_temp.ok('estudios: RLS respeta los datos reservados');

-- -----------------------------------------------------------------------------
-- Cupo de almacenamiento (pool familiar)
-- -----------------------------------------------------------------------------
SELECT set_config('nexia.usuario_id', :u_ana, false);
INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
VALUES (:p_cami, 'imagen', 'Radiografía de tórax', 'rx.jpg', 'image/jpeg', 3145728, sha256('estudio-3'::bytea), false);

DO $$
DECLARE v_total bigint := 5120::bigint * 1048576;
BEGIN
  ASSERT facturacion.almacenamiento_disponible('11000000-0000-4000-8000-000000000001') = v_total - 1048576 - 2048 - 3145728,
    'el cupo descuenta lo de toda la familia, incluidas las cargas pendientes';
  ASSERT facturacion.almacenamiento_disponible('11000000-0000-4000-8000-000000000002')
       = facturacion.almacenamiento_disponible('11000000-0000-4000-8000-000000000001'),
    'los integrantes comparten el cupo';
  ASSERT facturacion.almacenamiento_disponible('11000000-0000-4000-8000-000000000004') IS NULL,
    'sin familia con suscripción vigente no hay cupo';
END $$;
SELECT pg_temp.ok('cupo: pool familiar y NULL sin suscripción');

-- -----------------------------------------------------------------------------
-- Eliminación lógica y purga
-- -----------------------------------------------------------------------------
UPDATE clinica.estudios SET eliminado_en = now() WHERE id = '51000000-0000-7000-8000-000000000001';
SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET titulo = 'Otro' WHERE id = '51000000-0000-7000-8000-000000000001'$$, 'NX409');
UPDATE clinica.eventos_medicos SET eliminado_en = now() WHERE id = '41000000-0000-7000-8000-000000000001';
SELECT pg_temp.espera_error(
  $$UPDATE clinica.eventos_medicos SET titulo = 'Otro' WHERE id = '41000000-0000-7000-8000-000000000001'$$, 'NX409');
SELECT pg_temp.ok('eliminación lógica: el registro eliminado queda congelado');

-- Un estudio eliminado libera cupo, y el mismo archivo se puede volver a cargar.
INSERT INTO clinica.estudios (paciente_id, tipo, titulo, nombre_archivo, tipo_contenido, tamanio_bytes, sha256, es_reservado)
VALUES (:p_ana, 'laboratorio', 'Hemograma (de nuevo)', 'hemograma.pdf', 'application/pdf', 1048576, sha256('estudio-1'::bytea), false);
SELECT pg_temp.ok('eliminación lógica: el mismo archivo puede volver a cargarse');

-- Las tareas corren sin usuario (funciones SECURITY DEFINER).
SELECT set_config('nexia.usuario_id', '', false);
DO $$
DECLARE v_descartadas integer; v_claves text[];
BEGIN
  v_descartadas := clinica.descartar_cargas_vencidas(interval '0');
  ASSERT v_descartadas = 3, format('se descartan las 3 cargas pendientes (fueron %s)', v_descartadas);
  SELECT array_agg(clave_objeto ORDER BY clave_objeto) INTO v_claves FROM clinica.archivos_para_purgar(100);
  ASSERT cardinality(v_claves) = 4, 'eliminados + descartados quedan para purgar';
  ASSERT clinica.marcar_archivos_purgados(
           ARRAY(SELECT estudio_id FROM clinica.archivos_para_purgar(2))) = 2, 'marca los purgados';
  ASSERT (SELECT count(*) FROM clinica.archivos_para_purgar(100)) = 2, 'los purgados no vuelven a la lista';
END $$;
SELECT pg_temp.ok('purga: descarte de cargas vencidas y marcado de archivos purgados');

RESET ROLE;
SELECT pg_temp.espera_error(
  $$UPDATE clinica.estudios SET archivo_purgado_en = now() WHERE archivo_purgado_en IS NOT NULL$$, 'NX409');
SELECT pg_temp.espera_error($$DELETE FROM clinica.estudios$$, 'NX403');
SELECT pg_temp.espera_error($$UPDATE clinica.historial_cambios SET version = 99$$, 'NX403');
SELECT pg_temp.ok('purga una sola vez; sin borrado físico ni historial editable');

SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
