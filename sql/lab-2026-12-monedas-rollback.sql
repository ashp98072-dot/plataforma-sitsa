-- Rollback de laboratorio de lab-2026-12-monedas-migrate.sql (solo bases desechables).
DROP TABLE IF EXISTS cont_moneda_historial;
DROP TABLE IF EXISTS cont_dif_cambio_reglas;
DROP TABLE IF EXISTS cont_conversiones;
DROP TABLE IF EXISTS cont_tipos_cambio;
DROP TABLE IF EXISTS cont_moneda_config;
DROP TABLE IF EXISTS cont_monedas;
