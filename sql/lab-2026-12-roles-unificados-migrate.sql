-- MIL-ACEL-05 §1 — UNA sola fuente de roles contables y guarda de reglas sintéticas. SOLO LABORATORIO; repetible. Requiere la migración del motor (lab-2026-12-motor-contable-migrate.sql).
-- 1) cont_cuentas_rol admite PROVEEDORES y BANCOS (los dos roles del motor); 2) las filas de cont_cuentas_rol_motor se copian y la tabla queda CONGELADA (no se borra: se retira en otra decisión);
-- 3) cont_motor_laboratorio existe VACÍA en toda base; una regla SINTETICA solo se puede crear/volver a estado SINTETICA si la tabla tiene su fila (la inserta únicamente el script de marca de laboratorio).
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO'));

DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_insert;
DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_update;
DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_delete;
INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id, activa)
  SELECT empresa_id, entidad_id, rol, cuenta_id, activa FROM cont_cuentas_rol_motor
  ON DUPLICATE KEY UPDATE cont_cuentas_rol.cuenta_id = cont_cuentas_rol.cuenta_id;
CREATE TRIGGER trg_cont_rol_motor_sin_insert BEFORE INSERT ON cont_cuentas_rol_motor FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cuentas_rol_motor está congelada: configura los roles en cont_cuentas_rol';
CREATE TRIGGER trg_cont_rol_motor_sin_update BEFORE UPDATE ON cont_cuentas_rol_motor FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cuentas_rol_motor está congelada: configura los roles en cont_cuentas_rol';
CREATE TRIGGER trg_cont_rol_motor_sin_delete BEFORE DELETE ON cont_cuentas_rol_motor FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cuentas_rol_motor está congelada: configura los roles en cont_cuentas_rol';

CREATE TABLE IF NOT EXISTS cont_motor_laboratorio (
  id TINYINT NOT NULL PRIMARY KEY, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_motor_lab_id CHECK (id = 1)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cont_reglas_sintetica_ins;
DROP TRIGGER IF EXISTS trg_cont_reglas_sintetica_upd;
CREATE TRIGGER trg_cont_reglas_sintetica_ins BEFORE INSERT ON cont_reglas FOR EACH ROW
  IF NEW.estado = 'SINTETICA' AND (SELECT COUNT(*) FROM cont_motor_laboratorio) = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Regla SINTETICA prohibida: esta base no está marcada como laboratorio'; END IF;
CREATE TRIGGER trg_cont_reglas_sintetica_upd BEFORE UPDATE ON cont_reglas FOR EACH ROW
  IF NEW.estado = 'SINTETICA' AND OLD.estado <> 'SINTETICA' AND (SELECT COUNT(*) FROM cont_motor_laboratorio) = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Regla SINTETICA prohibida: esta base no está marcada como laboratorio'; END IF;
