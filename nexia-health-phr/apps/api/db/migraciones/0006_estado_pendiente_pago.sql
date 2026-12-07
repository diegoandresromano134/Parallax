-- =============================================================================
-- Nexia Health PHR · 0006 · Estado "pendiente_pago" de la suscripción
-- -----------------------------------------------------------------------------
-- Una familia sin suscripción vigente (prueba vencida, cancelación) que vuelve
-- a suscribirse queda en pendiente_pago hasta que el proveedor confirma el
-- primer cobro. Va en una migración propia porque PostgreSQL no permite usar
-- un valor de enum en la misma transacción que lo agrega.
-- =============================================================================
ALTER TYPE facturacion.estado_suscripcion ADD VALUE IF NOT EXISTS 'pendiente_pago' BEFORE 'prueba';
