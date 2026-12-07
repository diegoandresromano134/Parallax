-- =============================================================================
-- SOLO DESARROLLO: planes, paquetes y tarifas de ejemplo.
-- Los precios y créditos son ilustrativos; los define el negocio.
-- =============================================================================
INSERT INTO facturacion.planes
  (codigo, version, nombre, precio_mensual, moneda, creditos_ia_mensuales,
   max_cuentas_autonomas, max_dependientes, almacenamiento_mb, dias_prueba, caracteristicas)
VALUES
  ('individual',   1, 'Individual',   0.00, 'ARS',  300, 1, 0,  1024, 14, '{"iot": false}'),
  ('familia',      1, 'Familia',      0.00, 'ARS', 1500, 2, 3,  5120, 14, '{"iot": true}'),
  ('familia_plus', 1, 'Familia Plus', 0.00, 'ARS', 4000, 4, 6, 20480, 14, '{"iot": true, "soporte_prioritario": true}')
ON CONFLICT (codigo, version) DO NOTHING;

INSERT INTO facturacion.paquetes_creditos (codigo, nombre, creditos, precio, moneda)
VALUES
  ('extra_500',  '500 créditos extra',  500,  0.00, 'ARS'),
  ('extra_2000', '2000 créditos extra', 2000, 0.00, 'ARS')
ON CONFLICT (codigo) DO NOTHING;

-- Tarifas con proveedor/modelo genéricos: reemplazar por los reales al integrar.
INSERT INTO facturacion.tarifas_ia
  (funcionalidad, proveedor, modelo, creditos_por_mil_entrada, creditos_por_mil_salida,
   creditos_por_mil_cache, creditos_por_unidad, creditos_minimos, vigente_desde)
VALUES
  ('asistente_chat',             'llm_demo', 'modelo_estandar', 1.0, 5.0, 0.1, 0,  1, '2020-01-01'),
  ('interpretacion_laboratorio', 'llm_demo', 'modelo_estandar', 1.0, 5.0, 0.1, 0,  2, '2020-01-01'),
  ('ocr_laboratorio',            'ocr_demo', 'ocr_documentos',  0,   0,   0,   3,  3, '2020-01-01'),
  ('vision_plato',               'llm_demo', 'modelo_vision',   1.5, 6.0, 0.1, 2,  3, '2020-01-01'),
  ('ocr_etiqueta',               'llm_demo', 'modelo_vision',   1.5, 6.0, 0.1, 1,  2, '2020-01-01')
ON CONFLICT DO NOTHING;
