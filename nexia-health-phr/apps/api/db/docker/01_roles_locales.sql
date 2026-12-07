-- Solo para el contenedor local: rol de conexión de la API (miembro de nexia_api).
-- En la nube estos roles se crean desde IaC con contraseñas del gestor de secretos.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexia_api') THEN
    CREATE ROLE nexia_api NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexia_api_local') THEN
    CREATE ROLE nexia_api_local LOGIN PASSWORD 'nexia_api_local' IN ROLE nexia_api;
  END IF;
END
$$;
