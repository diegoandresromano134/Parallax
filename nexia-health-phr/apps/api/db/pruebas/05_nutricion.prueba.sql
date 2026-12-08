-- =============================================================================
-- Pruebas del Módulo D: validaciones de nutrientes, diccionario de
-- ingredientes, fichas comunitarias (versiones y verificación por
-- confirmaciones), propuestas y votos, diario nutricional (historial y RLS).
-- Se ejecutan sobre una base recién migrada: db/pruebas/ejecutar.sh
-- =============================================================================
\ir _utilidades.sql

\set p_ana    '''13000000-0000-4000-8000-000000000001'''
\set p_beto   '''13000000-0000-4000-8000-000000000002'''
\set p_eze    '''13000000-0000-4000-8000-000000000003'''
\set u_ana    '''23000000-0000-7000-8000-000000000001'''
\set u_beto   '''23000000-0000-7000-8000-000000000002'''
\set u_eze    '''23000000-0000-7000-8000-000000000003'''
\set yogur    '''2010000000038'''

-- Ana y Beto sin relación; Eze con permiso de lectura sobre la historia de Ana.
BEGIN;
INSERT INTO clinica.pacientes (id, sexo_biologico, anio_nacimiento) VALUES
  (:p_ana, 'femenino', 1988), (:p_beto, 'masculino', 1979), (:p_eze, 'masculino', 1985);

INSERT INTO identidad.usuarios (id, paciente_id, tipo_cuenta, estado, idp_sujeto, email, nombre, apellido, fecha_nacimiento) VALUES
  (:u_ana,  :p_ana,  'autonoma', 'activo', 'idp|ana-d',  'ana.d@ejemplo.test',  'Ana',  'Pérez', '1988-03-10'),
  (:u_beto, :p_beto, 'autonoma', 'activo', 'idp|beto-d', 'beto.d@ejemplo.test', 'Beto', 'Gómez', '1979-07-01'),
  (:u_eze,  :p_eze,  'autonoma', 'activo', 'idp|eze-d',  'eze.d@ejemplo.test',  'Eze',  'Ruiz',  '1985-11-30');

INSERT INTO identidad.permisos_acceso (sujeto_usuario_id, beneficiario_usuario_id, otorgado_por_usuario_id, alcance, incluye_reservados)
VALUES (:u_ana, :u_eze, :u_ana, 'lectura', false);
COMMIT;
SELECT pg_temp.ok('escenario: dos personas sin relación y un permiso de lectura');

-- -----------------------------------------------------------------------------
-- Validaciones y diccionario
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  ASSERT nutricion.nutrientes_validos('{"energia": 460, "sodio": 380}'), 'nutrientes válidos';
  ASSERT NOT nutricion.nutrientes_validos('{"energia": -1}'), 'sin negativos';
  ASSERT NOT nutricion.nutrientes_validos('{"vitamina_z": 1}'), 'solo claves conocidas';
  ASSERT NOT nutricion.nutrientes_validos('{"sodio": "380"}'), 'solo números';
  ASSERT NOT nutricion.nutrientes_validos('[]'), 'debe ser un objeto';

  ASSERT nutricion.rangos_validos('{"energia": {"min": 450, "max": 650}}'), 'rango válido';
  ASSERT NOT nutricion.rangos_validos('{"energia": {"min": 700, "max": 650}}'), 'min <= max';
  ASSERT NOT nutricion.rangos_validos('{"energia": {"min": 1, "max": 2, "otro": 3}}'), 'solo min y max';
  ASSERT NOT nutricion.rangos_validos('{"energia": 500}'), 'un rango es un objeto';

  ASSERT nutricion.alergenos_validos('{gluten,leche}'), 'alérgenos del CAA';
  ASSERT NOT nutricion.alergenos_validos('{tomate}'), 'solo alérgenos de declaración obligatoria';

  ASSERT (SELECT termino_normalizado FROM nutricion.terminos_ingrediente
           WHERE termino = 'jarabe de maíz de alta fructosa') = 'jarabe de maiz de alta fructosa',
    'el término se normaliza sin acentos';
  ASSERT (SELECT array_agg(categoria::text || ':' || coalesce(ingrediente, '') ORDER BY categoria)
            FROM nutricion.terminos_ingrediente WHERE termino_normalizado = 'dulce de leche')
         = ARRAY['ingrediente:lactosa', 'azucar_agregado:'],
    'un término puede tener varias categorías';
  ASSERT (SELECT bool_and(oculto) FROM nutricion.terminos_ingrediente
           WHERE termino_normalizado IN ('dextrosa', 'maltodextrina', 'jarabe de glucosa', 'pulpa')),
    'los azúcares con otro nombre son ocultos';
  ASSERT (SELECT array_agg(categoria::text ORDER BY categoria)
            FROM nutricion.terminos_ingrediente WHERE termino_normalizado = 'jugo de pomelo')
         = ARRAY['ingrediente', 'azucar_agregado'],
    'el jugo de pomelo es pomelo y azúcar añadido';
  ASSERT NOT (SELECT oculto FROM nutricion.terminos_ingrediente WHERE termino_normalizado = 'azucar'),
    'el azúcar declarado como tal no es oculto';
END $$;
SELECT pg_temp.ok('validación de nutrientes, rangos, alérgenos y diccionario');

SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.terminos_ingrediente (termino, categoria, ingrediente) VALUES ('Dextrosa', 'azucar_agregado', NULL)
$$, '23505');
SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.terminos_ingrediente (termino, categoria, oculto) VALUES ('sal gruesa', 'sodio_agregado', true)
$$, '23514');
SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.terminos_ingrediente (termino, categoria) VALUES ('soja', 'ingrediente')
$$, '23514');
SELECT pg_temp.ok('el diccionario rechaza duplicados (sin acentos), ocultos fuera de azúcar e ingredientes sin código');

-- -----------------------------------------------------------------------------
-- Fichas: unicidad por GTIN, versiones y verificación
-- -----------------------------------------------------------------------------
SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.productos (gtin, nombre, fuente) VALUES ('02010000000038', 'Duplicado', 'comunidad')
$$, '23505');
SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.productos (gtin, nombre, fuente) VALUES ('2010000000039', 'Dígito inválido', 'comunidad')
$$, '23514');
SELECT pg_temp.espera_error($$
  INSERT INTO nutricion.productos (gtin, nombre, fuente, nutrientes) VALUES ('2010000000069', 'X', 'comunidad', '{"sodio": -3}')
$$, '23514');
SELECT pg_temp.espera_error($$
  UPDATE nutricion.productos SET gtin = '2010000000069' WHERE gtin = '2010000000038'
$$, 'NX409');
SELECT pg_temp.espera_error($$
  DELETE FROM nutricion.productos WHERE gtin = '2010000000038'
$$, 'NX403');
SELECT pg_temp.ok('ficha: GTIN único con ceros adelante, dígito verificador, nutrientes válidos, GTIN inmutable, sin borrado');

SET ROLE nexia_api;
SELECT set_config('nexia.usuario_id', :u_ana, false);

-- Ana y Beto confirman la ficha del yogur: queda verificada.
INSERT INTO nutricion.confirmaciones_producto (producto_id, version, usuario_id, origen)
SELECT id, version, :u_ana, 'lectura_ia' FROM nutricion.productos WHERE gtin = :yogur;
DO $$
BEGIN
  ASSERT (SELECT (estado, confirmaciones) = ('provisorio'::nutricion.estado_producto, 1)
            FROM nutricion.productos WHERE gtin = '2010000000038'), 'una confirmación no alcanza';
END $$;
SELECT pg_temp.espera_error(format($$
  INSERT INTO nutricion.confirmaciones_producto (producto_id, version, usuario_id, origen)
  SELECT id, version, %L, 'manual' FROM nutricion.productos WHERE gtin = '2010000000038'
$$, :u_ana), '23505');
INSERT INTO nutricion.confirmaciones_producto (producto_id, version, usuario_id, origen)
SELECT id, version, :u_beto, 'manual' FROM nutricion.productos WHERE gtin = :yogur;
DO $$
BEGIN
  ASSERT (SELECT (estado, confirmaciones, version) = ('verificado'::nutricion.estado_producto, 2, 1)
            FROM nutricion.productos WHERE gtin = '2010000000038'), 'dos personas distintas la verifican';
END $$;

-- Cambiar la ficha abre una versión nueva, provisoria y sin confirmaciones;
-- cambiar solo el estado no.
UPDATE nutricion.productos SET nutrientes = nutrientes || '{"sodio": 55}' WHERE gtin = :yogur;
DO $$
BEGIN
  ASSERT (SELECT (estado, confirmaciones, version) = ('provisorio'::nutricion.estado_producto, 0, 2)
            FROM nutricion.productos WHERE gtin = '2010000000038'), 'la corrección reinicia la verificación';
END $$;
-- Una confirmación tardía de la versión 1 no cuenta para la 2.
INSERT INTO nutricion.confirmaciones_producto (producto_id, version, usuario_id, origen)
SELECT id, 1, :u_eze, 'manual' FROM nutricion.productos WHERE gtin = :yogur;
DO $$
BEGIN
  ASSERT (SELECT confirmaciones FROM nutricion.productos WHERE gtin = '2010000000038') = 0,
    'las confirmaciones son por versión';
END $$;
SELECT pg_temp.ok('ficha: verificación con dos confirmaciones distintas y versión nueva al corregirla');

-- -----------------------------------------------------------------------------
-- Propuestas y votos
-- -----------------------------------------------------------------------------
INSERT INTO nutricion.propuestas (gtin, ficha, origen, confianza_ia, autor_usuario_id)
VALUES ('2010000000069', '{"nombre": "Alfajor Demo"}', 'lectura_ia', 0.62, :u_ana);

SELECT pg_temp.espera_error(format($$
  INSERT INTO nutricion.propuestas (gtin, ficha, origen, confianza_ia, autor_usuario_id)
  VALUES ('02010000000069', '{"nombre": "Otra"}', 'manual', NULL, %L)
$$, :u_ana), '23505');
SELECT pg_temp.espera_error(format($$
  INSERT INTO nutricion.propuestas (gtin, ficha, origen, confianza_ia, autor_usuario_id)
  VALUES ('2010000000069', '{"nombre": "Otra"}', 'manual', 0.9, %L)
$$, :u_beto), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO nutricion.votos_propuesta (propuesta_id, usuario_id, a_favor)
  SELECT id, %L, true FROM nutricion.propuestas WHERE gtin = '2010000000069'
$$, :u_ana), 'NX422');
SELECT pg_temp.espera_error($$
  UPDATE nutricion.propuestas SET ficha = '{"nombre": "Cambiada"}' WHERE gtin = '2010000000069'
$$, 'NX409');
SELECT pg_temp.ok('propuesta: una pendiente por persona y producto, confianza solo de la IA, no se vota la propia, ficha inmutable');

INSERT INTO nutricion.votos_propuesta (propuesta_id, usuario_id, a_favor)
SELECT id, :u_beto, false FROM nutricion.propuestas WHERE gtin = '2010000000069';
INSERT INTO nutricion.votos_propuesta (propuesta_id, usuario_id, a_favor, origen)
SELECT id, :u_eze, true, 'lectura_ia' FROM nutricion.propuestas WHERE gtin = '2010000000069';
UPDATE nutricion.votos_propuesta SET a_favor = true
 WHERE usuario_id = :u_beto AND propuesta_id = (SELECT id FROM nutricion.propuestas WHERE gtin = '2010000000069');
DO $$
BEGIN
  ASSERT (SELECT (votos_a_favor, votos_en_contra) = (2, 0) FROM nutricion.propuestas WHERE gtin = '2010000000069'),
    'los contadores siguen los votos, también al cambiarlos';
END $$;

UPDATE nutricion.propuestas SET estado = 'aceptada' WHERE gtin = '2010000000069';
DO $$
BEGIN
  ASSERT (SELECT resuelta_en IS NOT NULL FROM nutricion.propuestas WHERE gtin = '2010000000069'),
    'al resolverse queda la fecha';
END $$;
SELECT pg_temp.espera_error($$
  UPDATE nutricion.propuestas SET estado = 'rechazada' WHERE gtin = '2010000000069'
$$, 'NX409');
SELECT pg_temp.espera_error(format($$
  UPDATE nutricion.votos_propuesta SET a_favor = false
   WHERE usuario_id = %L AND propuesta_id = (SELECT id FROM nutricion.propuestas WHERE gtin = '2010000000069')
$$, :u_beto), 'NX409');
SELECT pg_temp.ok('votos: contadores por trigger, resolución definitiva y sin votos sobre propuestas resueltas');

-- -----------------------------------------------------------------------------
-- Diario nutricional
-- -----------------------------------------------------------------------------
INSERT INTO clinica.diario_nutricional (id, paciente_id, consumido_en, momento, descripcion, origen, producto_id, cantidad, unidad, nutrientes)
SELECT '73000000-0000-7000-8000-000000000001', :p_ana, now(), 'merienda', 'Yogur bebible', 'codigo_barras', id, 200, 'ml',
       '{"energia": {"min": 150, "max": 150}, "azucares_agregados": {"min": 12, "max": 12}}'
  FROM nutricion.productos WHERE gtin = :yogur;

SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen, nutrientes)
  VALUES (%L, now(), 'Milanesa', 'foto_plato', '{"energia": {"min": 700, "max": 500}}')
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen, zona_horaria)
  VALUES (%L, now(), 'Milanesa', 'manual', 'Marte/Olympus')
$$, :p_ana), 'NX422');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen, cantidad)
  VALUES (%L, now(), 'Milanesa', 'manual', 200)
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen, producto_id)
  SELECT %L, now(), 'Yogur', 'foto_plato', id FROM nutricion.productos WHERE gtin = '2010000000038'
$$, :p_ana), '23514');
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen)
  VALUES (%L, now(), 'Ajeno', 'manual')
$$, :p_beto), '42501');
SELECT pg_temp.ok('diario: rangos válidos, zona horaria, cantidad con unidad, producto solo con código o etiqueta, RLS al escribir');

UPDATE clinica.diario_nutricional SET cantidad = 250, nutrientes = '{"energia": {"min": 188, "max": 188}}'
 WHERE id = '73000000-0000-7000-8000-000000000001';
SELECT pg_temp.espera_error($$
  UPDATE clinica.diario_nutricional SET origen = 'manual' WHERE id = '73000000-0000-7000-8000-000000000001'
$$, 'NX409');
UPDATE clinica.diario_nutricional SET eliminado_en = now() WHERE id = '73000000-0000-7000-8000-000000000001';
SELECT pg_temp.espera_error($$
  UPDATE clinica.diario_nutricional SET nota = 'tarde' WHERE id = '73000000-0000-7000-8000-000000000001'
$$, 'NX409');
SELECT pg_temp.espera_error($$
  DELETE FROM clinica.diario_nutricional WHERE id = '73000000-0000-7000-8000-000000000001'
$$, '42501');

INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen, es_reservado)
VALUES (:p_ana, now(), 'Registro reservado', 'manual', true);

-- Eze (lectura, sin reservados) ve el diario de Ana salvo lo reservado, y no escribe.
SELECT set_config('nexia.usuario_id', :u_eze, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.diario_nutricional) = 1, 'Eze ve solo el registro no reservado';
END $$;
SELECT pg_temp.espera_error(format($$
  INSERT INTO clinica.diario_nutricional (paciente_id, consumido_en, descripcion, origen)
  VALUES (%L, now(), 'Intento', 'manual')
$$, :p_ana), '42501');
SELECT set_config('nexia.usuario_id', :u_beto, false);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM clinica.diario_nutricional) = 0, 'Beto no ve el diario de Ana';
END $$;
RESET ROLE;

DO $$
BEGIN
  ASSERT (SELECT array_agg(version ORDER BY version) FROM clinica.historial_cambios
           WHERE tabla = 'diario_nutricional' AND registro_id = '73000000-0000-7000-8000-000000000001') = ARRAY[1, 2, 3],
    'cada versión queda en el historial';
  ASSERT (SELECT count(*) FROM nucleo.outbox_eventos WHERE tipo = 'clinica.diario_nutricional.cambiado') = 4,
    'cada cambio publica un evento';
END $$;
SELECT pg_temp.espera_error($$
  DELETE FROM clinica.diario_nutricional WHERE id = '73000000-0000-7000-8000-000000000001'
$$, 'NX403');
SELECT pg_temp.ok('diario: versiones, eliminación lógica definitiva, historial, outbox, RLS de lectura y sin borrado físico');

SELECT pg_temp.ok('TODAS LAS PRUEBAS PASARON');
