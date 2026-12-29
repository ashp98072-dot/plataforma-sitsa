-- Rollback de laboratorio de lab-2026-12-monedas-vigencia-migrate.sql (solo bases desechables). No toca cont_monedas ni la configuración por entidad.
DROP TRIGGER IF EXISTS trg_mon_emp_ins; DROP TRIGGER IF EXISTS trg_mon_emp_upd; DROP TRIGGER IF EXISTS trg_mon_emp_del;
DROP TRIGGER IF EXISTS trg_mon_emp_hist_upd; DROP TRIGGER IF EXISTS trg_mon_emp_hist_del;
DROP TABLE IF EXISTS cont_moneda_empresa_historial;
DROP TABLE IF EXISTS cont_monedas_empresa;
