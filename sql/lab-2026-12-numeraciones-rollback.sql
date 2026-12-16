-- Rollback de MIL-ACEL-19 P3 (solo laboratorio): elimina el registro de uso y las series.
DROP TRIGGER IF EXISTS trg_numu_no_upd; DROP TRIGGER IF EXISTS trg_numu_no_del;
DROP TABLE IF EXISTS cont_numeraciones_uso_lab;
DROP TABLE IF EXISTS cont_numeraciones_lab;
