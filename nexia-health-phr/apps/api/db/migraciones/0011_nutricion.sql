-- =============================================================================
-- Nexia Health PHR · 0011 · Módulo D: motor metabólico y nutricional
-- -----------------------------------------------------------------------------
-- 1) Diccionario de ingredientes (esquema `nutricion`, dato de referencia sin
--    PHI): cómo aparece cada ingrediente en un rótulo. Incluye los nombres
--    alternativos del azúcar ("azúcares ocultos"), edulcorantes, cafeína, sal y
--    grasas agregadas, y los ingredientes de las reglas del motor (gluten,
--    lactosa, alcohol, pomelo). Lo usa el analizador de etiquetas, que es
--    determinista: no usa IA ni consume créditos.
-- 2) Base nutricional comunitaria: fichas de productos por código de barras
--    (semilla, Open Food Facts o comunidad), propuestas de alta o corrección,
--    votos y confirmaciones. La IA solo propone (lectura de la etiqueta con su
--    confianza); una ficha queda "verificada" con dos confirmaciones de
--    personas distintas.
-- 3) Diario nutricional (clinica.diario_nutricional): lo que la persona
--    consumió, con los nutrientes como rango, porque las estimaciones por
--    foto son aproximadas. Se elimina en forma lógica y guarda cada versión en
--    clinica.historial_cambios, como tratamientos y tomas.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS nutricion;

-- -----------------------------------------------------------------------------
-- Utilidades
-- -----------------------------------------------------------------------------

-- Claves de nutrientes de las fichas y del diario: las mismas que usan las
-- reglas del motor. Energía en kcal; sodio, potasio y fósforo en mg; el resto en g.
CREATE OR REPLACE FUNCTION nutricion.nutriente_valido(p_clave text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN p_clave IN (
  'energia', 'carbohidratos', 'azucares', 'azucares_agregados', 'proteinas', 'grasas_totales',
  'grasas_saturadas', 'grasas_trans', 'fibra', 'sodio', 'potasio', 'fosforo'
);

-- {"energia": 539, "sodio": 43, ...} por 100 g o 100 ml: números no negativos.
CREATE OR REPLACE FUNCTION nutricion.nutrientes_validos(p_nutrientes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN jsonb_typeof(p_nutrientes) = 'object'
   AND NOT EXISTS (
     SELECT 1
       FROM jsonb_each(p_nutrientes) AS e(clave, valor)
      WHERE NOT nutricion.nutriente_valido(e.clave)
         OR CASE WHEN jsonb_typeof(e.valor) = 'number'
                 THEN (e.valor)::numeric NOT BETWEEN 0 AND 100000
                 ELSE true END
   );

-- {"energia": {"min": 450, "max": 650}, ...}: rango con 0 <= min <= max.
CREATE OR REPLACE FUNCTION nutricion.rangos_validos(p_rangos jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN jsonb_typeof(p_rangos) = 'object'
   AND NOT EXISTS (
     SELECT 1
       FROM jsonb_each(p_rangos) AS e(clave, valor)
      WHERE NOT nutricion.nutriente_valido(e.clave)
         OR CASE WHEN jsonb_typeof(e.valor) = 'object'
                      AND jsonb_typeof(e.valor -> 'min') = 'number'
                      AND jsonb_typeof(e.valor -> 'max') = 'number'
                      AND (SELECT count(*) FROM jsonb_object_keys(e.valor)) = 2
                 THEN NOT ((e.valor -> 'min')::numeric >= 0
                           AND (e.valor -> 'min')::numeric <= (e.valor -> 'max')::numeric
                           AND (e.valor -> 'max')::numeric <= 1000000)
                 ELSE true END
   );

-- Alérgenos de declaración obligatoria del Código Alimentario Argentino.
CREATE OR REPLACE FUNCTION nutricion.alergenos_validos(p_alergenos text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE STRICT PARALLEL SAFE
RETURN p_alergenos <@ ARRAY[
  'gluten', 'crustaceos', 'huevo', 'pescado', 'mani', 'soja', 'leche', 'frutos_secos', 'sulfitos'
]::text[];

-- Confirmaciones de personas distintas para que una ficha quede verificada.
CREATE OR REPLACE FUNCTION nutricion.confirmaciones_para_verificar()
RETURNS integer
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
RETURN 2;

-- -----------------------------------------------------------------------------
-- 1) Diccionario de ingredientes
-- -----------------------------------------------------------------------------
CREATE TYPE nutricion.categoria_termino AS ENUM (
  'ingrediente',      -- un ingrediente de las reglas del motor (columna ingrediente)
  'azucar_agregado',  -- azúcar o ingrediente que la Ley 27.642 cuenta como azúcar añadido
  'edulcorante',      -- lleva la leyenda "contiene edulcorantes"
  'cafeina',          -- lleva la leyenda "contiene cafeína"
  'sodio_agregado',   -- sal o sales de sodio agregadas
  'grasa_agregada',   -- grasas y aceites agregados
  'neutro'            -- frase que no debe leerse como otra ("sin gluten", "harina de arroz")
);

-- Un término puede tener varias filas: "cerveza" es alcohol y gluten;
-- "dulce de leche" es azúcar agregado y lactosa.
CREATE TABLE nutricion.terminos_ingrediente (
  id                   uuid                         PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  termino              text                         NOT NULL CHECK (length(btrim(termino)) BETWEEN 2 AND 80),
  -- Misma normalización que el vademécum: minúsculas, sin acentos, solo letras y dígitos.
  termino_normalizado  text                         NOT NULL GENERATED ALWAYS AS (vademecum.normalizar(termino)) STORED,
  categoria            nutricion.categoria_termino  NOT NULL,
  ingrediente          text                         CHECK (ingrediente ~ '^[a-z0-9_]{2,60}$'),
  -- Azúcar con otro nombre (dextrosa, jarabe de maíz de alta fructosa...).
  oculto               boolean                      NOT NULL DEFAULT false,
  nota                 text                         CHECK (length(nota) <= 300),
  creado_en            timestamptz                  NOT NULL DEFAULT now(),
  actualizado_en       timestamptz                  NOT NULL DEFAULT now(),
  CONSTRAINT terminos_normalizado_ck CHECK (termino_normalizado <> ''),
  CONSTRAINT terminos_ingrediente_ck CHECK ((categoria = 'ingrediente') = (ingrediente IS NOT NULL)),
  CONSTRAINT terminos_oculto_ck CHECK (NOT oculto OR categoria = 'azucar_agregado'),
  CONSTRAINT terminos_uq UNIQUE NULLS NOT DISTINCT (termino_normalizado, categoria, ingrediente)
);

CREATE TRIGGER terminos_ingrediente_actualizado_en
  BEFORE UPDATE ON nutricion.terminos_ingrediente
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

-- -----------------------------------------------------------------------------
-- 2) Base nutricional comunitaria
-- -----------------------------------------------------------------------------

-- Sellos de advertencia y leyendas precautorias (Ley 27.642, Decreto 151/2022).
CREATE TYPE nutricion.sello AS ENUM (
  'exceso_azucares', 'exceso_grasas_totales', 'exceso_grasas_saturadas', 'exceso_sodio',
  'exceso_calorias', 'contiene_edulcorantes', 'contiene_cafeina'
);

CREATE TYPE nutricion.fuente_producto  AS ENUM ('semilla', 'open_food_facts', 'comunidad');
CREATE TYPE nutricion.estado_producto  AS ENUM ('provisorio', 'verificado');
CREATE TYPE nutricion.origen_propuesta AS ENUM ('manual', 'lectura_ia');
CREATE TYPE nutricion.estado_propuesta AS ENUM ('pendiente', 'aceptada', 'rechazada', 'descartada');

-- Ficha vigente de un producto (lo que dice su rótulo).
CREATE TABLE nutricion.productos (
  id                   uuid                       PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  gtin                 text                       NOT NULL CHECK (vademecum.gtin_valido(gtin)),
  nombre               text                       NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 200),
  marca                text                       CHECK (length(btrim(marca)) BETWEEN 1 AND 120),
  nombre_normalizado   text                       NOT NULL GENERATED ALWAYS AS
                                                    (vademecum.normalizar(nombre || ' ' || coalesce(marca, ''))) STORED,
  -- Líquido: los nutrientes son por 100 ml (cambian los umbrales de los sellos).
  es_liquido           boolean                    NOT NULL DEFAULT false,
  -- Porción declarada, en g o ml según es_liquido.
  porcion_cantidad     numeric(8, 2)              CHECK (porcion_cantidad > 0 AND porcion_cantidad <= 5000),
  porcion_descripcion  text                       CHECK (length(btrim(porcion_descripcion)) BETWEEN 1 AND 120),
  -- Lista de ingredientes tal como figura, con la leyenda de trazas si la hay.
  ingredientes         text                       CHECK (length(btrim(ingredientes)) BETWEEN 1 AND 4000),
  alergenos            text[]                     NOT NULL DEFAULT '{}' CHECK (nutricion.alergenos_validos(alergenos)),
  trazas               text[]                     NOT NULL DEFAULT '{}' CHECK (nutricion.alergenos_validos(trazas)),
  -- Logo oficial "Sin TACC" (Ley 26.588): menos de 10 mg/kg de gluten.
  sin_tacc             boolean                    NOT NULL DEFAULT false,
  -- Sellos y leyendas impresos en el envase.
  sellos               nutricion.sello[]          NOT NULL DEFAULT '{}',
  -- Por 100 g o 100 ml; ver nutricion.nutrientes_validos.
  nutrientes           jsonb                      NOT NULL DEFAULT '{}'::jsonb CHECK (nutricion.nutrientes_validos(nutrientes)),
  fuente               nutricion.fuente_producto  NOT NULL,
  -- Identificador en la fuente (p. ej. el código en Open Food Facts).
  fuente_id            text                       CHECK (length(fuente_id) BETWEEN 1 AND 100),
  estado               nutricion.estado_producto  NOT NULL DEFAULT 'provisorio',
  -- Personas distintas que confirmaron esta versión de la ficha.
  confirmaciones       integer                    NOT NULL DEFAULT 0 CHECK (confirmaciones >= 0),
  version              integer                    NOT NULL DEFAULT 1 CHECK (version >= 1),
  creado_en            timestamptz                NOT NULL DEFAULT now(),
  actualizado_en       timestamptz                NOT NULL DEFAULT now()
);

-- Un EAN-13 y el mismo código con un cero adelante son el mismo producto.
CREATE UNIQUE INDEX productos_gtin_uq ON nutricion.productos (lpad(gtin, 14, '0'));

CREATE INDEX productos_nombre_trgm_idx
  ON nutricion.productos USING gin (nombre_normalizado public.gin_trgm_ops);

-- Cambiar la ficha abre una versión nueva: vuelve a "provisoria" y sus
-- confirmaciones se cuentan de cero. El código de barras es inmutable.
CREATE OR REPLACE FUNCTION nutricion.tg_productos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.confirmaciones := 0;
    RETURN NEW;
  END IF;

  IF (NEW.gtin, NEW.fuente, NEW.creado_en) IS DISTINCT FROM (OLD.gtin, OLD.fuente, OLD.creado_en) THEN
    RAISE EXCEPTION 'El código de barras y la fuente de una ficha son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;

  IF (NEW.nombre, NEW.marca, NEW.es_liquido, NEW.porcion_cantidad, NEW.porcion_descripcion, NEW.ingredientes,
      NEW.alergenos, NEW.trazas, NEW.sin_tacc, NEW.sellos, NEW.nutrientes)
     IS DISTINCT FROM
     (OLD.nombre, OLD.marca, OLD.es_liquido, OLD.porcion_cantidad, OLD.porcion_descripcion, OLD.ingredientes,
      OLD.alergenos, OLD.trazas, OLD.sin_tacc, OLD.sellos, OLD.nutrientes) THEN
    NEW.version := OLD.version + 1;
    NEW.estado := 'provisorio';
    NEW.confirmaciones := 0;
  ELSE
    NEW.version := OLD.version;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER productos_10_antes
  BEFORE INSERT OR UPDATE ON nutricion.productos
  FOR EACH ROW EXECUTE FUNCTION nutricion.tg_productos_antes();

CREATE TRIGGER productos_20_actualizado_en
  BEFORE UPDATE ON nutricion.productos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER productos_bloquear_borrado
  BEFORE DELETE ON nutricion.productos
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Quién confirmó cada versión de una ficha: con una lectura de la etiqueta
-- que coincide o con un voto. Una persona cuenta una vez por versión.
CREATE TABLE nutricion.confirmaciones_producto (
  producto_id  uuid                        NOT NULL REFERENCES nutricion.productos (id) ON DELETE RESTRICT,
  version      integer                     NOT NULL,
  usuario_id   uuid                        NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  origen       nutricion.origen_propuesta  NOT NULL,
  creado_en    timestamptz                 NOT NULL DEFAULT now(),
  PRIMARY KEY (producto_id, version, usuario_id)
);

CREATE OR REPLACE FUNCTION nutricion.tg_confirmaciones_contar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_total integer;
BEGIN
  SELECT count(*) INTO v_total
    FROM nutricion.confirmaciones_producto c
   WHERE c.producto_id = NEW.producto_id AND c.version = NEW.version;

  -- Una confirmación de una versión ya reemplazada no cambia la ficha vigente.
  UPDATE nutricion.productos p
     SET confirmaciones = v_total,
         estado = CASE WHEN v_total >= nutricion.confirmaciones_para_verificar() THEN 'verificado'::nutricion.estado_producto
                       ELSE p.estado END
   WHERE p.id = NEW.producto_id AND p.version = NEW.version;
  RETURN NULL;
END
$$;

CREATE TRIGGER confirmaciones_producto_90_contar
  AFTER INSERT ON nutricion.confirmaciones_producto
  FOR EACH ROW EXECUTE FUNCTION nutricion.tg_confirmaciones_contar();

-- Propuesta de alta (producto_id NULL) o de corrección de una ficha. La
-- ficha propuesta usa el mismo formato que la API (src/modulos/nutricion).
CREATE TABLE nutricion.propuestas (
  id                uuid                        PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  gtin              text                        NOT NULL CHECK (vademecum.gtin_valido(gtin)),
  producto_id       uuid                        REFERENCES nutricion.productos (id) ON DELETE RESTRICT,
  -- Versión de la ficha que corrige: si la ficha cambia antes, la propuesta se descarta.
  version_base      integer                     CHECK (version_base >= 1),
  ficha             jsonb                       NOT NULL CHECK (jsonb_typeof(ficha) = 'object'),
  origen            nutricion.origen_propuesta  NOT NULL,
  -- Confianza que informó la lectura por IA (0 a 1).
  confianza_ia      numeric(3, 2)               CHECK (confianza_ia BETWEEN 0 AND 1),
  -- Verificaciones automáticas de coherencia y campos que la IA no leyó con claridad.
  observaciones     jsonb                       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(observaciones) = 'array'),
  -- Campos que cambian respecto de la ficha vigente (solo correcciones).
  diferencias       text[]                      NOT NULL DEFAULT '{}',
  -- Uso interno (una propuesta pendiente por persona y producto, no votar la
  -- propia). Nunca sale en las respuestas.
  autor_usuario_id  uuid                        NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  estado            nutricion.estado_propuesta  NOT NULL DEFAULT 'pendiente',
  votos_a_favor     integer                     NOT NULL DEFAULT 0 CHECK (votos_a_favor >= 0),
  votos_en_contra   integer                     NOT NULL DEFAULT 0 CHECK (votos_en_contra >= 0),
  resuelta_en       timestamptz,
  creado_en         timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en    timestamptz                 NOT NULL DEFAULT now(),
  CONSTRAINT propuestas_confianza_ck CHECK ((origen = 'lectura_ia') = (confianza_ia IS NOT NULL)),
  CONSTRAINT propuestas_base_ck CHECK ((producto_id IS NULL) = (version_base IS NULL)),
  CONSTRAINT propuestas_resolucion_ck CHECK ((estado = 'pendiente') = (resuelta_en IS NULL))
);

CREATE INDEX propuestas_pendientes_idx
  ON nutricion.propuestas (creado_en)
  WHERE estado = 'pendiente';

CREATE INDEX propuestas_gtin_pendientes_idx
  ON nutricion.propuestas (lpad(gtin, 14, '0'))
  WHERE estado = 'pendiente';

CREATE UNIQUE INDEX propuestas_pendiente_autor_uq
  ON nutricion.propuestas (lpad(gtin, 14, '0'), autor_usuario_id)
  WHERE estado = 'pendiente';

-- Solo cambia el estado (y los contadores, por trigger): la ficha propuesta es inmutable.
CREATE OR REPLACE FUNCTION nutricion.tg_propuestas_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.estado := 'pendiente';
    NEW.resuelta_en := NULL;
    NEW.votos_a_favor := 0;
    NEW.votos_en_contra := 0;
    RETURN NEW;
  END IF;
  IF (NEW.gtin, NEW.producto_id, NEW.version_base, NEW.ficha, NEW.origen, NEW.confianza_ia,
      NEW.observaciones, NEW.diferencias, NEW.autor_usuario_id, NEW.creado_en)
     IS DISTINCT FROM
     (OLD.gtin, OLD.producto_id, OLD.version_base, OLD.ficha, OLD.origen, OLD.confianza_ia,
      OLD.observaciones, OLD.diferencias, OLD.autor_usuario_id, OLD.creado_en) THEN
    RAISE EXCEPTION 'Una propuesta no se modifica' USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  IF OLD.estado <> 'pendiente' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
    RAISE EXCEPTION 'La propuesta % ya fue resuelta', OLD.id USING ERRCODE = 'NX409', DETAIL = 'propuesta_resuelta';
  END IF;
  IF OLD.estado = 'pendiente' AND NEW.estado <> 'pendiente' THEN
    NEW.resuelta_en := now();
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER propuestas_10_antes
  BEFORE INSERT OR UPDATE ON nutricion.propuestas
  FOR EACH ROW EXECUTE FUNCTION nutricion.tg_propuestas_antes();

CREATE TRIGGER propuestas_20_actualizado_en
  BEFORE UPDATE ON nutricion.propuestas
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER propuestas_bloquear_borrado
  BEFORE DELETE ON nutricion.propuestas
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

-- Un voto por persona y propuesta (se puede cambiar mientras esté pendiente).
-- origen 'lectura_ia': otra persona leyó la misma etiqueta y coincide.
CREATE TABLE nutricion.votos_propuesta (
  propuesta_id    uuid                        NOT NULL REFERENCES nutricion.propuestas (id) ON DELETE RESTRICT,
  usuario_id      uuid                        NOT NULL REFERENCES identidad.usuarios (id) ON DELETE RESTRICT,
  a_favor         boolean                     NOT NULL,
  origen          nutricion.origen_propuesta  NOT NULL DEFAULT 'manual',
  creado_en       timestamptz                 NOT NULL DEFAULT now(),
  actualizado_en  timestamptz                 NOT NULL DEFAULT now(),
  PRIMARY KEY (propuesta_id, usuario_id)
);

CREATE OR REPLACE FUNCTION nutricion.tg_votos_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_propuesta nutricion.propuestas;
BEGIN
  SELECT * INTO v_propuesta FROM nutricion.propuestas p WHERE p.id = NEW.propuesta_id;
  IF v_propuesta.estado <> 'pendiente' THEN
    RAISE EXCEPTION 'La propuesta % ya fue resuelta', NEW.propuesta_id
      USING ERRCODE = 'NX409', DETAIL = 'propuesta_resuelta';
  END IF;
  IF v_propuesta.autor_usuario_id = NEW.usuario_id THEN
    RAISE EXCEPTION 'No se vota la propia propuesta' USING ERRCODE = 'NX422', DETAIL = 'propuesta_propia';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.propuesta_id, NEW.usuario_id) IS DISTINCT FROM (OLD.propuesta_id, OLD.usuario_id) THEN
    RAISE EXCEPTION 'Un voto no cambia de propuesta' USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER votos_propuesta_10_antes
  BEFORE INSERT OR UPDATE ON nutricion.votos_propuesta
  FOR EACH ROW EXECUTE FUNCTION nutricion.tg_votos_antes();

CREATE TRIGGER votos_propuesta_20_actualizado_en
  BEFORE UPDATE ON nutricion.votos_propuesta
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER votos_propuesta_bloquear_borrado
  BEFORE DELETE ON nutricion.votos_propuesta
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

CREATE OR REPLACE FUNCTION nutricion.tg_votos_contar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE nutricion.propuestas p
     SET votos_a_favor = x.a_favor, votos_en_contra = x.en_contra
    FROM (SELECT count(*) FILTER (WHERE v.a_favor) AS a_favor,
                 count(*) FILTER (WHERE NOT v.a_favor) AS en_contra
            FROM nutricion.votos_propuesta v
           WHERE v.propuesta_id = NEW.propuesta_id) AS x
   WHERE p.id = NEW.propuesta_id;
  RETURN NULL;
END
$$;

CREATE TRIGGER votos_propuesta_90_contar
  AFTER INSERT OR UPDATE ON nutricion.votos_propuesta
  FOR EACH ROW EXECUTE FUNCTION nutricion.tg_votos_contar();

-- -----------------------------------------------------------------------------
-- 3) Diario nutricional
-- -----------------------------------------------------------------------------
CREATE TYPE clinica.momento_comida AS ENUM ('desayuno', 'almuerzo', 'merienda', 'cena', 'colacion');

CREATE TYPE clinica.origen_registro_nutricional AS ENUM (
  'manual',         -- la persona cargó los valores
  'codigo_barras',  -- calculado con la ficha del producto
  'etiqueta',       -- lectura de la etiqueta
  'foto_plato'      -- estimación por foto (aproximada)
);

CREATE TABLE clinica.diario_nutricional (
  id                uuid                                 PRIMARY KEY DEFAULT nucleo.uuid_generate_v7(),
  paciente_id       uuid                                 NOT NULL REFERENCES clinica.pacientes (id) ON DELETE CASCADE,
  consumido_en      timestamptz                          NOT NULL,
  -- El resumen diario agrupa por la fecha local en esta zona.
  zona_horaria      text                                 NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  momento           clinica.momento_comida,
  descripcion       text                                 NOT NULL CHECK (length(btrim(descripcion)) BETWEEN 1 AND 300),
  origen            clinica.origen_registro_nutricional  NOT NULL,
  producto_id       uuid                                 REFERENCES nutricion.productos (id) ON DELETE RESTRICT,
  cantidad          numeric(8, 2)                        CHECK (cantidad > 0 AND cantidad <= 10000),
  unidad            text                                 CHECK (unidad IN ('g', 'ml', 'porcion', 'unidad')),
  -- Nutrientes consumidos como rango; si el valor es exacto, min = max.
  nutrientes        jsonb                                NOT NULL DEFAULT '{}'::jsonb CHECK (nutricion.rangos_validos(nutrientes)),
  nota              text                                 CHECK (length(nota) <= 500),
  es_reservado      boolean                              NOT NULL DEFAULT false,
  version           integer                              NOT NULL DEFAULT 1 CHECK (version >= 1),
  eliminado_en      timestamptz,
  creado_en         timestamptz                          NOT NULL DEFAULT now(),
  actualizado_en    timestamptz                          NOT NULL DEFAULT now(),
  CONSTRAINT diario_cantidad_unidad_ck CHECK ((cantidad IS NULL) = (unidad IS NULL)),
  CONSTRAINT diario_producto_ck CHECK (producto_id IS NULL OR origen IN ('codigo_barras', 'etiqueta'))
);

CREATE INDEX diario_nutricional_paciente_idx
  ON clinica.diario_nutricional (paciente_id, consumido_en DESC)
  WHERE eliminado_en IS NULL;

CREATE OR REPLACE FUNCTION clinica.tg_diario_nutricional_antes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  BEGIN
    PERFORM now() AT TIME ZONE NEW.zona_horaria;
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE EXCEPTION 'Zona horaria desconocida' USING ERRCODE = 'NX422', DETAIL = 'zona_horaria_invalida';
  END;

  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.eliminado_en := NULL;
    RETURN NEW;
  END IF;

  IF OLD.eliminado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El registro % fue eliminado', OLD.id USING ERRCODE = 'NX409', DETAIL = 'registro_eliminado';
  END IF;
  IF (NEW.paciente_id, NEW.origen, NEW.producto_id, NEW.creado_en)
     IS DISTINCT FROM (OLD.paciente_id, OLD.origen, OLD.producto_id, OLD.creado_en) THEN
    RAISE EXCEPTION 'El paciente, el origen y el producto de un registro son inmutables'
      USING ERRCODE = 'NX409', DETAIL = 'dato_inmutable';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER diario_nutricional_10_antes
  BEFORE INSERT OR UPDATE ON clinica.diario_nutricional
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_diario_nutricional_antes();

CREATE TRIGGER diario_nutricional_20_actualizado_en
  BEFORE UPDATE ON clinica.diario_nutricional
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_actualizado_en();

CREATE TRIGGER diario_nutricional_bloquear_borrado
  BEFORE DELETE ON clinica.diario_nutricional
  FOR EACH ROW EXECUTE FUNCTION nucleo.tg_bloquear_borrado();

ALTER TABLE clinica.historial_cambios
  DROP CONSTRAINT historial_cambios_tabla_check,
  ADD CONSTRAINT historial_cambios_tabla_check
    CHECK (tabla IN ('eventos_medicos', 'estudios', 'tratamientos', 'tomas', 'diario_nutricional'));

CREATE TRIGGER diario_nutricional_90_registrar
  AFTER INSERT OR UPDATE ON clinica.diario_nutricional
  FOR EACH ROW EXECUTE FUNCTION clinica.tg_registrar_cambio('clinica.diario_nutricional.cambiado');

-- -----------------------------------------------------------------------------
-- Row-Level Security
-- -----------------------------------------------------------------------------
-- El esquema nutricion no tiene datos de salud (fichas de productos y
-- propuestas); el diario sí, con la misma matriz que eventos y tratamientos.
ALTER TABLE clinica.diario_nutricional ENABLE ROW LEVEL SECURITY;

CREATE POLICY diario_nutricional_api_lectura ON clinica.diario_nutricional
  FOR SELECT TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(false, false))::uuid[]))
  );

CREATE POLICY diario_nutricional_api_alta ON clinica.diario_nutricional
  FOR INSERT TO nexia_api
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

CREATE POLICY diario_nutricional_api_modificacion ON clinica.diario_nutricional
  FOR UPDATE TO nexia_api
  USING (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  )
  WITH CHECK (
       paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, true))::uuid[])
    OR (NOT es_reservado AND paciente_id = ANY ((SELECT identidad.pacientes_accesibles(true, false))::uuid[]))
  );

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
-- El diccionario es dato de referencia (semillas). Las fichas las escriben la
-- API (propuestas aceptadas) y la importación de Open Food Facts (rol dueño).
GRANT USAGE ON SCHEMA nutricion TO nexia_api, nexia_worker_clinico;
GRANT SELECT ON ALL TABLES IN SCHEMA nutricion TO nexia_api, nexia_worker_clinico;
GRANT INSERT, UPDATE ON nutricion.productos, nutricion.propuestas, nutricion.votos_propuesta TO nexia_api;
GRANT INSERT ON nutricion.confirmaciones_producto TO nexia_api;

GRANT SELECT, INSERT, UPDATE ON clinica.diario_nutricional TO nexia_api;
