-- =============================================================================
-- Vademécum de referencia (dato de referencia, idempotente): clases
-- terapéuticas, principios activos e interacciones.
--
-- IMPORTANTE: es un conjunto acotado de interacciones conocidas y
-- conservadoras, escrito sin asesoría de farmacología clínica, para que el
-- motor funcione de punta a punta. Antes del lanzamiento debe reemplazarse o
-- validarse con una base de interacciones licenciada y revisada por
-- profesionales (ver docs/decisiones.md, D16). Los códigos ATC son los de la
-- OMS. Los productos comerciales no están aquí: los carga la importación del
-- Vademécum Nacional de Medicamentos (en desarrollo, semillas/desarrollo).
--
-- `reglas` de un principio: mismo formato que clinica.patologias.reglas; el
-- motor las suma a las de los toggles mientras el tratamiento está vigente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Clases terapéuticas
-- -----------------------------------------------------------------------------
INSERT INTO vademecum.clases (codigo, nombre, alerta_duplicidad)
VALUES
  ('aine',                        'Antiinflamatorios no esteroideos (AINE)',              true),
  ('antiagregante',               'Antiagregantes plaquetarios',                          false),
  ('antagonista_vitamina_k',      'Anticoagulantes antagonistas de la vitamina K',        true),
  ('ibp',                         'Inhibidores de la bomba de protones',                  true),
  ('ieca',                        'Inhibidores de la enzima convertidora (IECA)',         true),
  ('ara_ii',                      'Antagonistas del receptor de angiotensina II (ARA II)', true),
  ('diuretico_tiazidico',         'Diuréticos tiazídicos',                                true),
  ('diuretico_ahorrador_potasio', 'Diuréticos ahorradores de potasio',                    true),
  ('estatina',                    'Estatinas',                                            true),
  ('macrolido',                   'Antibióticos macrólidos',                              false),
  ('isrs',                        'Inhibidores selectivos de la recaptación de serotonina (ISRS)', true),
  ('imao',                        'Inhibidores de la monoaminooxidasa (IMAO)',            false),
  ('opioide',                     'Analgésicos opioides',                                 true),
  ('benzodiacepina',              'Benzodiacepinas',                                      true),
  ('corticoide_sistemico',        'Corticoides sistémicos',                               true),
  ('simpaticomimetico',           'Descongestivos simpaticomiméticos',                    false),
  ('inhibidor_pde5',              'Inhibidores de la fosfodiesterasa 5',                  false),
  ('nitrato',                     'Nitratos',                                             false)
ON CONFLICT (codigo) DO UPDATE
   SET nombre = EXCLUDED.nombre,
       alerta_duplicidad = EXCLUDED.alerta_duplicidad;

-- -----------------------------------------------------------------------------
-- Principios activos
-- -----------------------------------------------------------------------------
INSERT INTO vademecum.principios_activos (codigo, nombre, atc, es_sensible, reglas)
VALUES
  ('ibuprofeno',              'Ibuprofeno',              'M01AE01', false, '[]'),
  ('diclofenac',              'Diclofenac',              'M01AB05', false, '[]'),
  ('naproxeno',               'Naproxeno',               'M01AE02', false, '[]'),
  ('acido_acetilsalicilico',  'Ácido acetilsalicílico',  'B01AC06', false, '[]'),
  ('paracetamol',             'Paracetamol',             'N02BE01', false, '[]'),
  ('clopidogrel',             'Clopidogrel',             'B01AC04', false, '[]'),
  ('warfarina',               'Warfarina',               'B01AA03', false,
   '[{"tipo":"vigilar","nutriente":"vitamina_k"},
     {"tipo":"advertencia","codigo":"anticoagulante_vitamina_k",
      "texto":"Con anticoagulantes como la warfarina o el acenocumarol, mantener estable el consumo de alimentos ricos en vitamina K (vegetales de hoja verde): los cambios bruscos alteran su efecto."}]'),
  ('acenocumarol',            'Acenocumarol',            'B01AA07', false,
   '[{"tipo":"vigilar","nutriente":"vitamina_k"},
     {"tipo":"advertencia","codigo":"anticoagulante_vitamina_k",
      "texto":"Con anticoagulantes como la warfarina o el acenocumarol, mantener estable el consumo de alimentos ricos en vitamina K (vegetales de hoja verde): los cambios bruscos alteran su efecto."}]'),
  ('omeprazol',               'Omeprazol',               'A02BC01', false, '[]'),
  ('amiodarona',              'Amiodarona',              'C01BD01', false, '[]'),
  ('enalapril',               'Enalapril',               'C09AA02', false, '[]'),
  ('losartan',                'Losartán',                'C09CA01', false, '[]'),
  ('hidroclorotiazida',       'Hidroclorotiazida',       'C03AA03', false, '[]'),
  ('espironolactona',         'Espironolactona',         'C03DA01', false, '[]'),
  ('simvastatina',            'Simvastatina',            'C10AA01', false,
   '[{"tipo":"evitar_ingrediente","ingrediente":"pomelo"}]'),
  ('atorvastatina',           'Atorvastatina',           'C10AA05', false, '[]'),
  ('claritromicina',          'Claritromicina',          'J01FA09', false, '[]'),
  ('metformina',              'Metformina',              'A10BA02', false, '[]'),
  ('levotiroxina',            'Levotiroxina',            'H03AA01', false,
   '[{"tipo":"advertencia","codigo":"levotiroxina_en_ayunas",
      "texto":"Tomar la levotiroxina en ayunas, con agua, entre 30 y 60 minutos antes del desayuno, y separarla al menos 4 horas del calcio y del hierro."}]'),
  ('carbonato_de_calcio',     'Carbonato de calcio',     'A12AA04', false, '[]'),
  ('sulfato_ferroso',         'Sulfato ferroso',         'B03AA07', false, '[]'),
  -- Psicofármacos: sensibles (el tratamiento nace reservado y fuera del contexto de la IA).
  ('sertralina',              'Sertralina',              'N06AB06', true,  '[]'),
  ('fluoxetina',              'Fluoxetina',              'N06AB03', true,  '[]'),
  ('escitalopram',            'Escitalopram',            'N06AB10', true,  '[]'),
  ('clonazepam',              'Clonazepam',              'N03AE01', true,
   '[{"tipo":"evitar_ingrediente","ingrediente":"alcohol"}]'),
  ('alprazolam',              'Alprazolam',              'N05BA12', true,
   '[{"tipo":"evitar_ingrediente","ingrediente":"alcohol"}]'),
  ('litio',                   'Carbonato de litio',      'N05AN01', true,
   '[{"tipo":"vigilar","nutriente":"sodio"},
     {"tipo":"advertencia","codigo":"litio_sodio_y_liquidos",
      "texto":"Tratamiento con litio: mantener estables la sal y los líquidos de la dieta; los cambios bruscos alteran su nivel en sangre."}]'),
  ('selegilina',              'Selegilina',              'N04BD01', false, '[]'),
  ('tramadol',                'Tramadol',                'N02AX02', false,
   '[{"tipo":"evitar_ingrediente","ingrediente":"alcohol"}]'),
  ('prednisona',              'Prednisona',              'H02AB07', false, '[]'),
  ('dexametasona',            'Dexametasona',            'H02AB02', false, '[]'),
  ('pseudoefedrina',          'Pseudoefedrina',          'R01BA02', false, '[]'),
  ('sildenafil',              'Sildenafil',              'G04BE03', false, '[]'),
  ('dinitrato_de_isosorbide', 'Dinitrato de isosorbide', 'C01DA08', false, '[]'),
  ('metronidazol',            'Metronidazol',            'P01AB01', false,
   '[{"tipo":"evitar_ingrediente","ingrediente":"alcohol"}]')
ON CONFLICT (codigo) DO UPDATE
   SET nombre      = EXCLUDED.nombre,
       atc         = EXCLUDED.atc,
       es_sensible = EXCLUDED.es_sensible,
       reglas      = EXCLUDED.reglas;

INSERT INTO vademecum.principios_clases (principio_id, clase_id)
SELECT p.id, c.id
  FROM (VALUES
    ('ibuprofeno', 'aine'), ('diclofenac', 'aine'), ('naproxeno', 'aine'),
    ('acido_acetilsalicilico', 'antiagregante'), ('clopidogrel', 'antiagregante'),
    ('warfarina', 'antagonista_vitamina_k'), ('acenocumarol', 'antagonista_vitamina_k'),
    ('omeprazol', 'ibp'),
    ('enalapril', 'ieca'), ('losartan', 'ara_ii'),
    ('hidroclorotiazida', 'diuretico_tiazidico'), ('espironolactona', 'diuretico_ahorrador_potasio'),
    ('simvastatina', 'estatina'), ('atorvastatina', 'estatina'),
    ('claritromicina', 'macrolido'),
    ('sertralina', 'isrs'), ('fluoxetina', 'isrs'), ('escitalopram', 'isrs'),
    ('selegilina', 'imao'),
    ('tramadol', 'opioide'),
    ('clonazepam', 'benzodiacepina'), ('alprazolam', 'benzodiacepina'),
    ('prednisona', 'corticoide_sistemico'), ('dexametasona', 'corticoide_sistemico'),
    ('pseudoefedrina', 'simpaticomimetico'),
    ('sildenafil', 'inhibidor_pde5'),
    ('dinitrato_de_isosorbide', 'nitrato')
  ) AS v(principio, clase)
  JOIN vademecum.principios_activos p ON p.codigo = v.principio
  JOIN vademecum.clases c ON c.codigo = v.clase
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- Interacciones medicamento-medicamento. Cada lado: 'principio:<código>' o 'clase:<código>'.
-- -----------------------------------------------------------------------------
INSERT INTO vademecum.interacciones
  (codigo, principio_a_id, clase_a_id, principio_b_id, clase_b_id, severidad, efecto, recomendacion, fuente)
SELECT v.codigo, pa.id, ca.id, pb.id, cb.id, v.severidad::vademecum.severidad_interaccion,
       v.efecto, v.recomendacion, 'Semilla Nexia: a validar por farmacología clínica'
  FROM (VALUES
    ('avk_aine', 'clase:antagonista_vitamina_k', 'clase:aine', 'grave',
     'Aumenta el riesgo de sangrado.',
     'Evitar la combinación salvo indicación médica; si se indica, controlar el RIN con mayor frecuencia.'),
    ('avk_antiagregante', 'clase:antagonista_vitamina_k', 'clase:antiagregante', 'grave',
     'Aumenta el riesgo de sangrado.',
     'Solo con indicación médica expresa y control del RIN.'),
    ('avk_amiodarona', 'clase:antagonista_vitamina_k', 'principio:amiodarona', 'grave',
     'La amiodarona potencia el efecto anticoagulante (sube el RIN).',
     'Requiere ajustar la dosis del anticoagulante y controlar el RIN.'),
    ('avk_metronidazol', 'clase:antagonista_vitamina_k', 'principio:metronidazol', 'grave',
     'El metronidazol potencia el efecto anticoagulante (sube el RIN).',
     'Requiere ajustar la dosis del anticoagulante y controlar el RIN.'),
    ('avk_isrs', 'clase:antagonista_vitamina_k', 'clase:isrs', 'moderada',
     'Aumenta el riesgo de sangrado.',
     'Vigilar signos de sangrado y controlar el RIN.'),
    ('aine_antiagregante', 'clase:aine', 'clase:antiagregante', 'moderada',
     'Suma riesgo de sangrado digestivo; algunos AINE reducen el efecto antiagregante de la aspirina.',
     'Consultar con el médico y evitar el uso prolongado del AINE.'),
    ('isrs_aine', 'clase:isrs', 'clase:aine', 'moderada',
     'Aumenta el riesgo de sangrado digestivo.',
     'Usar el AINE el menor tiempo posible y consultar sobre protección gástrica.'),
    ('clopidogrel_omeprazol', 'principio:clopidogrel', 'principio:omeprazol', 'moderada',
     'El omeprazol reduce la activación del clopidogrel y puede disminuir su efecto.',
     'Consultar con el médico la elección del protector gástrico.'),
    ('ieca_ara_ii', 'clase:ieca', 'clase:ara_ii', 'grave',
     'Doble bloqueo del sistema renina-angiotensina: hiperpotasemia, hipotensión y deterioro de la función renal.',
     'No combinarlos salvo indicación de un especialista.'),
    ('ieca_ahorrador_potasio', 'clase:ieca', 'clase:diuretico_ahorrador_potasio', 'moderada',
     'Riesgo de hiperpotasemia.',
     'Controlar el potasio y la función renal.'),
    ('ara_ii_ahorrador_potasio', 'clase:ara_ii', 'clase:diuretico_ahorrador_potasio', 'moderada',
     'Riesgo de hiperpotasemia.',
     'Controlar el potasio y la función renal.'),
    ('isrs_imao', 'clase:isrs', 'clase:imao', 'contraindicada',
     'Riesgo de síndrome serotoninérgico, potencialmente grave.',
     'No combinar. Al pasar de uno a otro, respetar el intervalo indicado por el médico.'),
    ('isrs_tramadol', 'clase:isrs', 'principio:tramadol', 'grave',
     'Riesgo de síndrome serotoninérgico y de convulsiones.',
     'Evitar la combinación o usarla con control médico estricto.'),
    ('imao_tramadol', 'clase:imao', 'principio:tramadol', 'contraindicada',
     'Riesgo de síndrome serotoninérgico grave.',
     'No combinar.'),
    ('benzodiacepina_opioide', 'clase:benzodiacepina', 'clase:opioide', 'grave',
     'Sedación profunda y depresión respiratoria.',
     'Evitar la combinación; si se indica, usar las dosis más bajas y no consumir alcohol.'),
    ('simvastatina_claritromicina', 'principio:simvastatina', 'principio:claritromicina', 'contraindicada',
     'La claritromicina eleva mucho los niveles de simvastatina: riesgo de lesión muscular grave (rabdomiólisis).',
     'No combinar; consultar con el médico si conviene suspender la simvastatina mientras dure el antibiótico.'),
    ('atorvastatina_claritromicina', 'principio:atorvastatina', 'principio:claritromicina', 'moderada',
     'La claritromicina eleva los niveles de atorvastatina: riesgo de dolor y lesión muscular.',
     'Usar la menor dosis de atorvastatina y consultar ante dolor muscular.'),
    ('nitrato_pde5', 'clase:nitrato', 'clase:inhibidor_pde5', 'contraindicada',
     'Hipotensión grave, potencialmente mortal.',
     'No combinar.'),
    ('litio_aine', 'principio:litio', 'clase:aine', 'grave',
     'Aumenta el nivel de litio en sangre (riesgo de intoxicación).',
     'Evitar; si se indica, controlar la litemia.'),
    ('litio_ieca', 'principio:litio', 'clase:ieca', 'grave',
     'Aumenta el nivel de litio en sangre (riesgo de intoxicación).',
     'Requiere control de la litemia.'),
    ('litio_ara_ii', 'principio:litio', 'clase:ara_ii', 'grave',
     'Aumenta el nivel de litio en sangre (riesgo de intoxicación).',
     'Requiere control de la litemia.'),
    ('litio_tiazida', 'principio:litio', 'clase:diuretico_tiazidico', 'grave',
     'Aumenta el nivel de litio en sangre (riesgo de intoxicación).',
     'Requiere control de la litemia.'),
    ('levotiroxina_calcio', 'principio:levotiroxina', 'principio:carbonato_de_calcio', 'moderada',
     'El calcio disminuye la absorción de la levotiroxina.',
     'Separar las tomas al menos 4 horas.'),
    ('levotiroxina_hierro', 'principio:levotiroxina', 'principio:sulfato_ferroso', 'moderada',
     'El hierro disminuye la absorción de la levotiroxina.',
     'Separar las tomas al menos 4 horas.')
  ) AS v(codigo, a, b, severidad, efecto, recomendacion)
  LEFT JOIN vademecum.principios_activos pa ON v.a = 'principio:' || pa.codigo
  LEFT JOIN vademecum.clases ca ON v.a = 'clase:' || ca.codigo
  LEFT JOIN vademecum.principios_activos pb ON v.b = 'principio:' || pb.codigo
  LEFT JOIN vademecum.clases cb ON v.b = 'clase:' || cb.codigo
ON CONFLICT (codigo) DO UPDATE
   SET principio_a_id = EXCLUDED.principio_a_id,
       clase_a_id     = EXCLUDED.clase_a_id,
       principio_b_id = EXCLUDED.principio_b_id,
       clase_b_id     = EXCLUDED.clase_b_id,
       severidad      = EXCLUDED.severidad,
       efecto         = EXCLUDED.efecto,
       recomendacion  = EXCLUDED.recomendacion,
       fuente         = EXCLUDED.fuente;

-- -----------------------------------------------------------------------------
-- Interacciones medicamento-patología (se cruzan con los toggles activos).
-- -----------------------------------------------------------------------------
INSERT INTO vademecum.interacciones_patologia
  (codigo, principio_id, clase_id, patologia_id, condicion, severidad, efecto, recomendacion, fuente)
SELECT v.codigo, p.id, c.id, pa.id, v.condicion::jsonb, v.severidad::vademecum.severidad_interaccion,
       v.efecto, v.recomendacion, 'Semilla Nexia: a validar por farmacología clínica'
  FROM (VALUES
    ('aine_hipertension', 'clase:aine', 'hipertension', NULL, 'moderada',
     'Los AINE pueden subir la presión arterial y restar efecto a los antihipertensivos.',
     'Usar la menor dosis durante el menor tiempo posible y controlar la presión.'),
    ('aine_enfermedad_renal_cronica', 'clase:aine', 'enfermedad_renal_cronica', NULL, 'grave',
     'Los AINE pueden deteriorar la función renal.',
     'Evitar salvo indicación médica.'),
    ('corticoide_diabetes_tipo_1', 'clase:corticoide_sistemico', 'diabetes_tipo_1', NULL, 'moderada',
     'Los corticoides sistémicos elevan la glucemia.',
     'Controlar la glucemia con más frecuencia mientras dure el tratamiento.'),
    ('corticoide_diabetes_tipo_2', 'clase:corticoide_sistemico', 'diabetes_tipo_2', NULL, 'moderada',
     'Los corticoides sistémicos elevan la glucemia.',
     'Controlar la glucemia con más frecuencia mientras dure el tratamiento.'),
    ('corticoide_prediabetes', 'clase:corticoide_sistemico', 'prediabetes', NULL, 'moderada',
     'Los corticoides sistémicos elevan la glucemia.',
     'Controlar la glucemia mientras dure el tratamiento.'),
    ('pseudoefedrina_hipertension', 'clase:simpaticomimetico', 'hipertension', NULL, 'grave',
     'Los descongestivos simpaticomiméticos suben la presión arterial.',
     'Evitar y consultar alternativas para la congestión.'),
    ('metformina_enfermedad_renal_cronica', 'principio:metformina', 'enfermedad_renal_cronica', NULL, 'moderada',
     'La metformina se elimina por el riñón: con la función renal reducida se acumula.',
     'El médico debe ajustar la dosis según la función renal.'),
    ('metformina_erc_avanzada', 'principio:metformina', 'enfermedad_renal_cronica', '{"parametro":"estadio","minimo":4}', 'contraindicada',
     'Con enfermedad renal avanzada aumenta el riesgo de acidosis láctica.',
     'Revisar la indicación con el médico.'),
    ('litio_enfermedad_renal_cronica', 'principio:litio', 'enfermedad_renal_cronica', NULL, 'grave',
     'El litio se acumula con la función renal reducida y puede dañar el riñón.',
     'Requiere control estricto de la litemia y de la función renal.'),
    ('ahorrador_potasio_enfermedad_renal_cronica', 'clase:diuretico_ahorrador_potasio', 'enfermedad_renal_cronica', NULL, 'grave',
     'Riesgo de hiperpotasemia.',
     'Controlar el potasio y la función renal.')
  ) AS v(codigo, agente, patologia, condicion, severidad, efecto, recomendacion)
  JOIN clinica.patologias pa ON pa.codigo = v.patologia
  LEFT JOIN vademecum.principios_activos p ON v.agente = 'principio:' || p.codigo
  LEFT JOIN vademecum.clases c ON v.agente = 'clase:' || c.codigo
ON CONFLICT (codigo) DO UPDATE
   SET principio_id  = EXCLUDED.principio_id,
       clase_id      = EXCLUDED.clase_id,
       patologia_id  = EXCLUDED.patologia_id,
       condicion     = EXCLUDED.condicion,
       severidad     = EXCLUDED.severidad,
       efecto        = EXCLUDED.efecto,
       recomendacion = EXCLUDED.recomendacion,
       fuente        = EXCLUDED.fuente;
