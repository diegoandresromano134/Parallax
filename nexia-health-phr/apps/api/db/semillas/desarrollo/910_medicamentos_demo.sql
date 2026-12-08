-- =============================================================================
-- Presentaciones comerciales de DEMOSTRACIÓN (solo desarrollo y pruebas).
--
-- No son productos reales: nombres "Demo", laboratorio ficticio y GTIN con
-- prefijo GS1 200 (circulación restringida: no coincide con ningún producto
-- del comercio). Sin certificado ni troquel. En producción el catálogo
-- comercial se importa del Vademécum Nacional de Medicamentos (ANMAT).
-- =============================================================================
WITH productos (fuente_id, nombre_comercial, forma, concentracion, presentacion, condicion, excipientes, comercializado, gtin, componentes) AS (
  VALUES
    ('demo-001', 'Ibuprofeno Demo 400', 'comprimido recubierto', '400 mg', 'envase x 20', 'venta_libre', '{}', true, '2000000000015', 'ibuprofeno:400:mg'),
    ('demo-002', 'Ibuprofeno Demo 600', 'comprimido recubierto', '600 mg', 'envase x 20', 'bajo_receta', '{lactosa}', true, '2000000000022', 'ibuprofeno:600:mg'),
    ('demo-003', 'Diclofenac Demo 75', 'comprimido', '75 mg', 'envase x 15', 'bajo_receta', '{gluten}', true, '2000000000039', 'diclofenac:75:mg'),
    ('demo-004', 'Paracetamol Demo 500', 'comprimido', '500 mg', 'envase x 20', 'venta_libre', '{}', true, '2000000000046', 'paracetamol:500:mg'),
    ('demo-005', 'Paracetamol Demo Gotas', 'solución oral en gotas', '100 mg/ml', 'frasco x 20 ml', 'venta_libre', NULL, true, '2000000000053', 'paracetamol:100:mg/ml'),
    ('demo-006', 'Ácido Acetilsalicílico Demo 100', 'comprimido', '100 mg', 'envase x 30', 'venta_libre', '{}', true, '2000000000060', 'acido_acetilsalicilico:100:mg'),
    ('demo-007', 'Warfarina Demo 5', 'comprimido', '5 mg', 'envase x 30', 'bajo_receta', '{lactosa}', true, '2000000000077', 'warfarina:5:mg'),
    ('demo-008', 'Acenocumarol Demo 4', 'comprimido', '4 mg', 'envase x 20', 'bajo_receta', '{lactosa}', true, '2000000000084', 'acenocumarol:4:mg'),
    ('demo-009', 'Clopidogrel Demo 75', 'comprimido recubierto', '75 mg', 'envase x 28', 'bajo_receta', '{}', true, '2000000000091', 'clopidogrel:75:mg'),
    ('demo-010', 'Omeprazol Demo 20', 'cápsula', '20 mg', 'envase x 14', 'bajo_receta', '{}', true, '2000000000107', 'omeprazol:20:mg'),
    ('demo-011', 'Enalapril Demo 10', 'comprimido', '10 mg', 'envase x 30', 'bajo_receta', '{lactosa}', true, '2000000000114', 'enalapril:10:mg'),
    ('demo-012', 'Losartán Demo 50', 'comprimido recubierto', '50 mg', 'envase x 30', 'bajo_receta', '{}', true, '2000000000121', 'losartan:50:mg'),
    ('demo-013', 'Losartán + Hidroclorotiazida Demo 50/12,5', 'comprimido recubierto', '50 mg / 12,5 mg', 'envase x 30', 'bajo_receta', '{}', true, '2000000000138', 'losartan:50:mg,hidroclorotiazida:12.5:mg'),
    ('demo-014', 'Espironolactona Demo 25', 'comprimido', '25 mg', 'envase x 30', 'bajo_receta', NULL, true, '2000000000145', 'espironolactona:25:mg'),
    ('demo-015', 'Simvastatina Demo 20', 'comprimido recubierto', '20 mg', 'envase x 30', 'bajo_receta', '{}', true, '2000000000152', 'simvastatina:20:mg'),
    ('demo-016', 'Atorvastatina Demo 20', 'comprimido recubierto', '20 mg', 'envase x 30', 'bajo_receta', '{}', true, '2000000000169', 'atorvastatina:20:mg'),
    ('demo-017', 'Claritromicina Demo 500', 'comprimido recubierto', '500 mg', 'envase x 14', 'bajo_receta', '{}', true, '2000000000176', 'claritromicina:500:mg'),
    ('demo-018', 'Metformina Demo 850', 'comprimido recubierto', '850 mg', 'envase x 60', 'bajo_receta', '{}', true, '2000000000183', 'metformina:850:mg'),
    ('demo-019', 'Levotiroxina Demo 50', 'comprimido', '50 mcg', 'envase x 50', 'bajo_receta', '{lactosa}', true, '2000000000190', 'levotiroxina:50:mcg'),
    ('demo-020', 'Calcio Demo 500', 'comprimido masticable', '1250 mg (500 mg de calcio)', 'envase x 30', 'venta_libre', NULL, true, '2000000000206', 'carbonato_de_calcio:1250:mg'),
    ('demo-021', 'Sertralina Demo 50', 'comprimido recubierto', '50 mg', 'envase x 30', 'bajo_receta_archivada', '{lactosa}', true, '2000000000213', 'sertralina:50:mg'),
    ('demo-022', 'Selegilina Demo 5', 'comprimido', '5 mg', 'envase x 30', 'bajo_receta', NULL, true, '2000000000220', 'selegilina:5:mg'),
    ('demo-023', 'Tramadol Demo 50', 'cápsula', '50 mg', 'envase x 10', 'bajo_receta_archivada', '{}', true, '2000000000237', 'tramadol:50:mg'),
    ('demo-024', 'Clonazepam Demo 0,5', 'comprimido', '0,5 mg', 'envase x 30', 'bajo_receta_archivada', '{lactosa}', true, '2000000000244', 'clonazepam:0.5:mg'),
    ('demo-025', 'Carbonato de Litio Demo 300', 'comprimido', '300 mg', 'envase x 50', 'bajo_receta_archivada', NULL, true, '2000000000251', 'litio:300:mg'),
    ('demo-026', 'Prednisona Demo 20', 'comprimido', '20 mg', 'envase x 10', 'bajo_receta', '{lactosa}', true, '2000000000268', 'prednisona:20:mg'),
    ('demo-027', 'Sildenafil Demo 50', 'comprimido recubierto', '50 mg', 'envase x 4', 'bajo_receta', '{}', true, '2000000000275', 'sildenafil:50:mg'),
    ('demo-028', 'Dinitrato de Isosorbide Demo 10', 'comprimido', '10 mg', 'envase x 30', 'bajo_receta', NULL, true, '2000000000282', 'dinitrato_de_isosorbide:10:mg'),
    ('demo-029', 'Pseudoefedrina Demo 60', 'comprimido', '60 mg', 'envase x 10', 'venta_libre', NULL, true, '2000000000299', 'pseudoefedrina:60:mg'),
    ('demo-030', 'Ibuprofeno Demo Retard 800', 'comprimido de liberación prolongada', '800 mg', 'envase x 10', 'bajo_receta', '{}', false, '2000000000305', 'ibuprofeno:800:mg')
),
cargados AS (
  INSERT INTO vademecum.medicamentos
    (fuente, fuente_id, nombre_comercial, laboratorio, forma_farmaceutica, concentracion, presentacion,
     via_administracion, gtin, condicion_venta, excipientes, comercializado)
  SELECT 'demostracion', p.fuente_id, p.nombre_comercial, 'Laboratorio de Demostración', p.forma, p.concentracion,
         p.presentacion, 'oral', p.gtin, p.condicion::vademecum.condicion_venta, p.excipientes::text[], p.comercializado
    FROM productos p
  ON CONFLICT (fuente, fuente_id) DO UPDATE
     SET nombre_comercial   = EXCLUDED.nombre_comercial,
         laboratorio        = EXCLUDED.laboratorio,
         forma_farmaceutica = EXCLUDED.forma_farmaceutica,
         concentracion      = EXCLUDED.concentracion,
         presentacion       = EXCLUDED.presentacion,
         via_administracion = EXCLUDED.via_administracion,
         gtin               = EXCLUDED.gtin,
         condicion_venta    = EXCLUDED.condicion_venta,
         excipientes        = EXCLUDED.excipientes,
         comercializado     = EXCLUDED.comercializado
  RETURNING id, fuente_id
)
INSERT INTO vademecum.componentes (medicamento_id, principio_id, cantidad, unidad)
SELECT c.id, pa.id, split_part(comp, ':', 2)::numeric, split_part(comp, ':', 3)
  FROM cargados c
  JOIN productos p USING (fuente_id)
 CROSS JOIN LATERAL unnest(string_to_array(p.componentes, ',')) AS comp
  JOIN vademecum.principios_activos pa ON pa.codigo = split_part(comp, ':', 1)
ON CONFLICT (medicamento_id, principio_id) DO UPDATE
   SET cantidad = EXCLUDED.cantidad,
       unidad   = EXCLUDED.unidad;
