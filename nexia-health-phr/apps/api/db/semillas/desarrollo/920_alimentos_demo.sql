-- =============================================================================
-- Fichas de alimentos de DEMOSTRACIÓN (solo desarrollo y pruebas).
--
-- No son productos reales: marca "Demo" y GTIN con prefijo GS1 201
-- (circulación restringida: no coincide con ningún producto del comercio).
-- En producción la base arranca con la importación de Open Food Facts
-- (scripts/importar-open-food-facts.mts) y crece con la comunidad.
-- Nutrientes por 100 g (o 100 ml si es líquido); los sellos son los que
-- corresponden por la Tabla 1 del Decreto 151/2022 (segunda etapa), con los
-- criterios del manual de ANMAT (Disposición 11362/2024): cada nutriente se
-- evalúa solo si se agregó.
-- =============================================================================
INSERT INTO nutricion.productos
  (gtin, nombre, marca, es_liquido, porcion_cantidad, porcion_descripcion, ingredientes, alergenos, trazas,
   sin_tacc, sellos, nutrientes, fuente, fuente_id, estado)
VALUES
  ('2010000000014', 'Galletitas Dulces Demo', 'Demo', false, 30, '3 galletitas',
   'Harina de trigo enriquecida, azúcar, jarabe de maíz de alta fructosa, aceite vegetal, dextrosa, sal, '
   'leudantes químicos (bicarbonato de sodio), emulsionante (lecitina de soja). '
   'Puede contener trazas de leche.',
   '{gluten,soja}', '{leche}', false,
   '{exceso_azucares,exceso_grasas_totales,exceso_grasas_saturadas,exceso_sodio,exceso_calorias}',
   '{"energia": 460, "carbohidratos": 70, "azucares": 28, "azucares_agregados": 25, "proteinas": 7,
     "grasas_totales": 17, "grasas_saturadas": 8, "grasas_trans": 0, "fibra": 2, "sodio": 380}',
   'semilla', 'demo-alimento-001', 'verificado'),

  ('2010000000021', 'Galletas de Arroz Demo', 'Demo', false, 9, '1 galleta',
   'Arroz integral, sal.',
   '{}', '{}', true, '{}',
   '{"energia": 387, "carbohidratos": 81, "azucares": 0.9, "azucares_agregados": 0, "proteinas": 8,
     "grasas_totales": 3, "grasas_saturadas": 0.6, "grasas_trans": 0, "fibra": 4, "sodio": 290}',
   'semilla', 'demo-alimento-002', 'verificado'),

  ('2010000000038', 'Yogur Bebible Demo Frutilla', 'Demo', true, 200, '1 vaso',
   'Leche parcialmente descremada, azúcar, pulpa de frutilla, almidón modificado, edulcorante (sucralosa), '
   'fermentos lácticos.',
   '{leche}', '{}', false,
   '{exceso_azucares,exceso_calorias,contiene_edulcorantes}',
   '{"energia": 75, "carbohidratos": 11, "azucares": 10, "azucares_agregados": 6, "proteinas": 3,
     "grasas_totales": 1.5, "grasas_saturadas": 1, "grasas_trans": 0, "fibra": 0, "sodio": 50}',
   'semilla', 'demo-alimento-003', 'provisorio'),

  ('2010000000045', 'Gaseosa Cola Demo Zero', 'Demo', true, 250, '1 vaso',
   'Agua carbonatada, colorante caramelo, acidulante (ácido fosfórico), edulcorantes (aspartamo, acesulfame K), '
   'aromatizante, cafeína, conservante (benzoato de sodio).',
   '{}', '{}', false, '{contiene_edulcorantes,contiene_cafeina}',
   '{"energia": 0, "carbohidratos": 0, "azucares": 0, "azucares_agregados": 0, "proteinas": 0,
     "grasas_totales": 0, "grasas_saturadas": 0, "grasas_trans": 0, "fibra": 0, "sodio": 15}',
   'semilla', 'demo-alimento-004', 'verificado'),

  ('2010000000052', 'Salsa Barbacoa Demo', 'Demo', false, 15, '1 cucharada',
   'Agua, azúcar, vinagre de alcohol, jarabe de glucosa, pasta de tomate, sal, almidón de maíz, especias, '
   'extracto de malta.',
   '{gluten}', '{}', false, '{exceso_azucares,exceso_sodio}',
   '{"energia": 150, "carbohidratos": 35, "azucares": 30, "azucares_agregados": 28, "proteinas": 1,
     "grasas_totales": 0.2, "grasas_saturadas": 0, "grasas_trans": 0, "fibra": 1, "sodio": 900}',
   'semilla', 'demo-alimento-005', 'verificado')
ON CONFLICT ((lpad(gtin, 14, '0'))) DO UPDATE
   SET nombre = EXCLUDED.nombre,
       marca = EXCLUDED.marca,
       es_liquido = EXCLUDED.es_liquido,
       porcion_cantidad = EXCLUDED.porcion_cantidad,
       porcion_descripcion = EXCLUDED.porcion_descripcion,
       ingredientes = EXCLUDED.ingredientes,
       alergenos = EXCLUDED.alergenos,
       trazas = EXCLUDED.trazas,
       sin_tacc = EXCLUDED.sin_tacc,
       sellos = EXCLUDED.sellos,
       nutrientes = EXCLUDED.nutrientes,
       estado = EXCLUDED.estado
 WHERE nutricion.productos.fuente = 'semilla';
