-- Rollback de la guarda de ejercicio cerrado (no toca datos).
DROP TRIGGER IF EXISTS trg_asiento_cerrado_ins;
DROP TRIGGER IF EXISTS trg_asiento_cerrado_upd;
