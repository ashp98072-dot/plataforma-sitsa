-- MIL-ACEL-06 §5 — Guarda de ejercicio cerrado. SOLO LABORATORIO (base desechable). Repetible.
-- Ningún asiento REGISTRADO puede entrar (ni pasar a Registrado, ni cambiar de fecha) dentro de un ejercicio con cierre ANUAL vigente, salvo el contra-asiento «RV-CI-<id>» del propio cierre.
-- No toca asientos.ts ni periodos*: es una restricción de datos independiente de los escritores (Facturación, CxC, CxP, Tesorería, motor).
-- Lectura con LOCK IN SHARE MODE (lectura actual): ve un cierre confirmado aunque la transacción del escritor haya abierto su instantánea antes.
-- Requiere: cont_asientos, cont_cierres (lab-2026-12-estados-cierre-migrate.sql).
DROP TRIGGER IF EXISTS trg_asiento_cerrado_ins;
DROP TRIGGER IF EXISTS trg_asiento_cerrado_upd;
CREATE TRIGGER trg_asiento_cerrado_ins BEFORE INSERT ON cont_asientos FOR EACH ROW
BEGIN
  DECLARE n INT DEFAULT 0;
  IF NEW.estado = 'Registrado' THEN
    SELECT COUNT(*) INTO n FROM cont_cierres c WHERE c.empresa_id = NEW.empresa_id AND c.entidad_id <=> NEW.entidad_id AND c.tipo = 'ANUAL' AND c.activo = 1
      AND c.desde <= NEW.fecha AND c.hasta >= NEW.fecha AND NEW.numero <> CONCAT('RV-CI-', c.id) LOCK IN SHARE MODE;
    IF n > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ejercicio cerrado: no se admiten asientos nuevos; revierte el cierre anual'; END IF;
  END IF;
END;
CREATE TRIGGER trg_asiento_cerrado_upd BEFORE UPDATE ON cont_asientos FOR EACH ROW
BEGIN
  DECLARE n INT DEFAULT 0;
  IF NEW.estado = 'Registrado' AND (OLD.estado <> 'Registrado' OR NEW.fecha <> OLD.fecha) THEN
    SELECT COUNT(*) INTO n FROM cont_cierres c WHERE c.empresa_id = NEW.empresa_id AND c.entidad_id <=> NEW.entidad_id AND c.tipo = 'ANUAL' AND c.activo = 1
      AND c.desde <= NEW.fecha AND c.hasta >= NEW.fecha AND NEW.numero <> CONCAT('RV-CI-', c.id) LOCK IN SHARE MODE;
    IF n > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ejercicio cerrado: no se admiten asientos nuevos; revierte el cierre anual'; END IF;
  END IF;
END;
