-- Rollback de laboratorio de lab-2026-12-centros-costo-migrate.sql (solo bases desechables).
DROP TABLE IF EXISTS cont_cc_asignaciones;
DROP TABLE IF EXISTS cont_cc_distribucion_lineas;
DROP TABLE IF EXISTS cont_cc_distribuciones;
DROP TABLE IF EXISTS cont_centros_costo;
