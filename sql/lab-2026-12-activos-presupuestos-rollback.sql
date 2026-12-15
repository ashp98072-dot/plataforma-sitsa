-- Rollback de laboratorio de lab-2026-12-activos-presupuestos-migrate.sql. SOLO bases desechables.
DROP TABLE IF EXISTS cont_pres_lineas;
DROP TABLE IF EXISTS cont_pres_presupuestos;
DROP TABLE IF EXISTS cont_af_reglas;
DROP TABLE IF EXISTS cont_af_movimientos;
DROP TABLE IF EXISTS cont_af_activos;
