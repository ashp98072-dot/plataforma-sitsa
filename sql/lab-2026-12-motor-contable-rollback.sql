-- Recuperación (laboratorio). SOLO es posible mientras NO existan eventos generalizados (factura_id NULL): después, el camino es restaurar el respaldo tomado antes de migrar.
-- Los eventos y asientos contabilizados no se borran jamás por este script. Se detiene con error si hay datos que perderían su origen.
DROP PROCEDURE IF EXISTS lab_motor_rollback;
CREATE PROCEDURE lab_motor_rollback()
BEGIN
  IF (SELECT COUNT(*) FROM cont_eventos WHERE factura_id IS NULL) > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DETENER: existen eventos generalizados; restaurar el respaldo previo a la migración (no hay reversión parcial)';
  END IF;
  DROP TRIGGER IF EXISTS trg_cont_evento_sin_update;
  DROP TRIGGER IF EXISTS trg_cont_evento_sin_delete;
  ALTER TABLE cont_eventos DROP FOREIGN KEY IF EXISTS fk_cont_evento_reverso;
  ALTER TABLE cont_eventos DROP FOREIGN KEY IF EXISTS fk_cont_evento_regla;
  ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_forma;
  ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_origen_legacy;
  ALTER TABLE cont_eventos DROP INDEX IF EXISTS uq_cont_evento_origen_gen, DROP INDEX IF EXISTS uq_cont_evento_reverso, DROP INDEX IF EXISTS idx_cont_evento_regla, DROP INDEX IF EXISTS uq_cont_evento_id;
  ALTER TABLE cont_eventos DROP COLUMN IF EXISTS origen_tipo, DROP COLUMN IF EXISTS origen_id, DROP COLUMN IF EXISTS reverso_de_id, DROP COLUMN IF EXISTS moneda, DROP COLUMN IF EXISTS regla_id;
  ALTER TABLE cont_eventos MODIFY COLUMN factura_id INT NOT NULL;
  ALTER TABLE cont_eventos
    ADD CONSTRAINT ck_cont_evento_tipo CHECK (tipo_evento IN ('FACTURA_EMITIDA','COBRO_CONFIRMADO','RETENCION_NO_EMITIDA')),
    ADD CONSTRAINT ck_cont_evento_origen CHECK ((tipo_evento = 'FACTURA_EMITIDA' AND evento_origen_id IS NULL) OR (tipo_evento = 'RETENCION_NO_EMITIDA' AND evento_origen_id IS NOT NULL));
  -- Las tablas del motor (reglas y roles) se conservan: son configuración, no eventos. Retirarlas es una decisión aparte.
END;
CALL lab_motor_rollback();
DROP PROCEDURE lab_motor_rollback;
