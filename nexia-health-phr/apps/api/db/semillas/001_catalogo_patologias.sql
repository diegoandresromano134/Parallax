-- =============================================================================
-- Catálogo inicial de patologías (dato de referencia, idempotente).
-- Códigos CIE-10 (OMS) y SNOMED CT de referencia: validar contra la Edición
-- Argentina de SNOMED CT antes de producción.
--
-- `reglas`: reglas declarativas del motor (formato en
-- src/modulos/historia-clinica/motor-reglas.ts). Son un punto de partida
-- conservador: deben revisarlas profesionales de la salud antes del
-- lanzamiento. Cambiarlas sube version_reglas (trigger de 0009).
-- =============================================================================
INSERT INTO clinica.patologias (codigo, nombre, categoria, cie10, snomed_ct, es_sensible, esquema_parametros, reglas)
VALUES
  ('celiaquia', 'Enfermedad celíaca', 'autoinmune', 'K90.0', '396331005', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "evitar_trazas":{"type":"boolean","default":true},
      "intolerancia_lactosa_asociada":{"type":"boolean","default":false}}}',
   '[{"tipo":"evitar_ingrediente","ingrediente":"gluten","trazas":{"parametro":"evitar_trazas"}},
     {"tipo":"evitar_ingrediente","ingrediente":"lactosa","si":"intolerancia_lactosa_asociada"}]'),

  ('prediabetes', 'Prediabetes', 'metabolica', 'R73.0', '714628002', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "azucares_agregados_max_g_dia":{"type":"integer","minimum":0,"maximum":100,"default":25},
      "objetivo_hba1c_max":{"type":"number","minimum":4,"maximum":10}}}',
   '[{"tipo":"limite_diario","nutriente":"azucares_agregados","unidad":"g","maximo":{"parametro":"azucares_agregados_max_g_dia"}},
     {"tipo":"vigilar","nutriente":"carbohidratos"},
     {"tipo":"rango_objetivo","medida":"hba1c","unidad":"%","maximo":{"parametro":"objetivo_hba1c_max"}}]'),

  ('diabetes_tipo_1', 'Diabetes mellitus tipo 1', 'metabolica', 'E10', '46635009', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "glucemia_objetivo_min_mg_dl":{"type":"integer","minimum":50,"maximum":200,"default":70},
      "glucemia_objetivo_max_mg_dl":{"type":"integer","minimum":100,"maximum":300,"default":180},
      "usa_monitor_continuo":{"type":"boolean","default":false}}}',
   '[{"tipo":"rango_objetivo","medida":"glucemia","unidad":"mg/dL",
      "minimo":{"parametro":"glucemia_objetivo_min_mg_dl"},"maximo":{"parametro":"glucemia_objetivo_max_mg_dl"}},
     {"tipo":"vigilar","nutriente":"carbohidratos"}]'),

  ('diabetes_tipo_2', 'Diabetes mellitus tipo 2', 'metabolica', 'E11', '44054006', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "glucemia_objetivo_min_mg_dl":{"type":"integer","minimum":50,"maximum":200,"default":70},
      "glucemia_objetivo_max_mg_dl":{"type":"integer","minimum":100,"maximum":300,"default":180},
      "usa_insulina":{"type":"boolean","default":false}}}',
   '[{"tipo":"rango_objetivo","medida":"glucemia","unidad":"mg/dL",
      "minimo":{"parametro":"glucemia_objetivo_min_mg_dl"},"maximo":{"parametro":"glucemia_objetivo_max_mg_dl"}},
     {"tipo":"vigilar","nutriente":"carbohidratos"},
     {"tipo":"vigilar","nutriente":"azucares_agregados"}]'),

  ('hipertension', 'Hipertensión arterial', 'cardiovascular', 'I10', '38341003', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "objetivo_sistolica_max":{"type":"integer","minimum":90,"maximum":180,"default":130},
      "objetivo_diastolica_max":{"type":"integer","minimum":50,"maximum":110,"default":80},
      "sodio_max_mg_dia":{"type":"integer","minimum":500,"maximum":5000,"default":2000}}}',
   '[{"tipo":"limite_diario","nutriente":"sodio","unidad":"mg","maximo":{"parametro":"sodio_max_mg_dia"}},
     {"tipo":"rango_objetivo","medida":"presion_sistolica","unidad":"mmHg","maximo":{"parametro":"objetivo_sistolica_max"}},
     {"tipo":"rango_objetivo","medida":"presion_diastolica","unidad":"mmHg","maximo":{"parametro":"objetivo_diastolica_max"}}]'),

  ('dislipidemia', 'Dislipidemia', 'metabolica', 'E78.5', '55822004', false, '{"type":"object"}',
   '[{"tipo":"vigilar","nutriente":"grasas_saturadas"},
     {"tipo":"vigilar","nutriente":"grasas_trans"}]'),

  ('hipotiroidismo', 'Hipotiroidismo', 'endocrina', 'E03.9', '40930008', false, '{"type":"object"}', '[]'),

  ('enfermedad_renal_cronica', 'Enfermedad renal crónica', 'renal', 'N18', '709044004', false,
   '{"type":"object","additionalProperties":false,"properties":{
      "estadio":{"type":"integer","minimum":1,"maximum":5},
      "potasio_restringido":{"type":"boolean","default":false},
      "fosforo_restringido":{"type":"boolean","default":false}}}',
   '[{"tipo":"vigilar","nutriente":"sodio"},
     {"tipo":"vigilar","nutriente":"proteinas"},
     {"tipo":"vigilar","nutriente":"potasio","si":"potasio_restringido"},
     {"tipo":"vigilar","nutriente":"fosforo","si":"fosforo_restringido"}]'),

  -- Salud mental: sensibles (nacen como dato reservado y requieren consentimiento
  -- explícito para entrar al contexto de la IA). Relevantes para interacciones:
  -- p. ej. IMAO + tiramina, litio + sodio.
  ('depresion', 'Trastorno depresivo', 'salud_mental', 'F32', '35489007', true, '{"type":"object"}', '[]'),
  ('ansiedad_generalizada', 'Trastorno de ansiedad generalizada', 'salud_mental', 'F41.1', '21897009', true, '{"type":"object"}', '[]'),
  ('trastorno_bipolar', 'Trastorno bipolar', 'salud_mental', 'F31', '13746004', true,
   '{"type":"object","additionalProperties":false,"properties":{
      "tratamiento_con_litio":{"type":"boolean","default":false}}}',
   '[{"tipo":"advertencia","codigo":"litio_sodio_y_liquidos","si":"tratamiento_con_litio",
      "texto":"Tratamiento con litio: mantener estables la sal y los líquidos de la dieta; los cambios bruscos alteran su nivel en sangre."}]')
ON CONFLICT (codigo) DO UPDATE
   SET nombre             = EXCLUDED.nombre,
       categoria          = EXCLUDED.categoria,
       cie10              = EXCLUDED.cie10,
       snomed_ct          = EXCLUDED.snomed_ct,
       es_sensible        = EXCLUDED.es_sensible,
       esquema_parametros = EXCLUDED.esquema_parametros,
       reglas             = EXCLUDED.reglas;
