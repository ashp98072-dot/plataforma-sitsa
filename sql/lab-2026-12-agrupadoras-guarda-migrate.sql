-- MIL-ACEL-18 B — Guarda de agrupadoras (SOLO laboratorio). Una cuenta agrupadora (imputable=0 en cont_cuentas_jerarquia_lab, o que tenga cuentas hijas) NO admite movimientos,
-- sea cual sea el escritor (asientos manuales, eventos, migración, módulos): la regla vive en la BASE. Política SINTÉTICA; la definitiva es de Contabilidad.
-- Requiere cont_cuentas_jerarquia_lab (lab-2026-12-migracion-neutra-migrate.sql) y cont_asiento_detalle. No altera datos ni tablas existentes.
DROP TRIGGER IF EXISTS trg_cad_agrupadora_ins;
CREATE TRIGGER trg_cad_agrupadora_ins BEFORE INSERT ON cont_asiento_detalle FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab j WHERE j.empresa_id = NEW.empresa_id AND j.entidad_id = NEW.entidad_id AND j.cuenta_id = NEW.cuenta_id AND j.imputable = 0)
     OR EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id = NEW.empresa_id AND h.entidad_id = NEW.entidad_id AND h.padre_id = NEW.cuenta_id)
  THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La cuenta es agrupadora: no admite movimientos'; END IF;
END;
DROP TRIGGER IF EXISTS trg_cad_agrupadora_upd;
CREATE TRIGGER trg_cad_agrupadora_upd BEFORE UPDATE ON cont_asiento_detalle FOR EACH ROW
BEGIN
  IF NEW.cuenta_id <> OLD.cuenta_id AND (
     EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab j WHERE j.empresa_id = NEW.empresa_id AND j.entidad_id = NEW.entidad_id AND j.cuenta_id = NEW.cuenta_id AND j.imputable = 0)
     OR EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id = NEW.empresa_id AND h.entidad_id = NEW.entidad_id AND h.padre_id = NEW.cuenta_id))
  THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La cuenta es agrupadora: no admite movimientos'; END IF;
END;
