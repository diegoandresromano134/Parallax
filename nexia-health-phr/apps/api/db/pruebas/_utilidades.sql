-- Utilidades compartidas por las pruebas SQL (se incluyen con \ir).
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
