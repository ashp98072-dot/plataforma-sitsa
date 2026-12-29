-- NOVALVION B09 / A03 (B10: inmutabilidad también de id y creado_en) — Catálogo de monedas POR EMPRESA con VIGENCIA temporal. SOLO LABORATORIO (bases desechables); NO aplicar a bases reales sin preflight y autorización explícita.
-- Complementa (NO reemplaza) el catálogo por entidad `cont_monedas` y su configuración funcional/operativa: la configuración individual por entidad queda intacta.
-- No convierte, no infiere monedas ni tasas, no toca movimientos históricos (cont_asientos, cont_cxc, cont_cxp, cont_tipos_cambio, cont_conversiones).
-- IDEMPOTENTE: CREATE TABLE IF NOT EXISTS + DROP/CREATE TRIGGER. Aislamiento por empresa; la autorización fiscal B1 la exige el escritor (monedas-empresa.ts).
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_monedas_empresa (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo CHAR(3) NOT NULL, nombre VARCHAR(80) NOT NULL, decimales TINYINT NOT NULL DEFAULT 2,
  vigente_desde DATE NOT NULL, vigente_hasta DATE NULL, creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_moneda_emp_vig (empresa_id, codigo, vigente_desde), KEY ix_moneda_emp (empresa_id, codigo),
  CONSTRAINT ck_moneda_emp_dec CHECK (decimales BETWEEN 0 AND 4), CONSTRAINT ck_moneda_emp_vig CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
) ENGINE=InnoDB;
-- Historial insert-only de cambios del catálogo de empresa (quién, qué, cuándo).
CREATE TABLE IF NOT EXISTS cont_moneda_empresa_historial (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, referencia VARCHAR(60) NOT NULL, accion VARCHAR(20) NOT NULL, detalle JSON NOT NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY ix_mon_emp_hist (empresa_id, id)
) ENGINE=InnoDB;
-- La BASE impide vigencias solapadas de una misma moneda en la empresa, la edición de cualquier columna distinta de vigente_hasta (solo NULL→fecha, una vez) y el borrado.
DROP TRIGGER IF EXISTS trg_mon_emp_ins;
CREATE TRIGGER trg_mon_emp_ins BEFORE INSERT ON cont_monedas_empresa FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM cont_monedas_empresa m WHERE m.empresa_id = NEW.empresa_id AND m.codigo = NEW.codigo
             AND NEW.vigente_desde <= COALESCE(m.vigente_hasta, '9999-12-31') AND COALESCE(NEW.vigente_hasta, '9999-12-31') >= m.vigente_desde)
  THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Vigencia solapada para la moneda en la empresa'; END IF;
END;
DROP TRIGGER IF EXISTS trg_mon_emp_upd;
CREATE TRIGGER trg_mon_emp_upd BEFORE UPDATE ON cont_monedas_empresa FOR EACH ROW
BEGIN
  IF NOT (NEW.id <=> OLD.id AND NEW.creado_en <=> OLD.creado_en AND NEW.empresa_id <=> OLD.empresa_id AND NEW.codigo <=> OLD.codigo AND NEW.nombre <=> OLD.nombre AND NEW.decimales <=> OLD.decimales
          AND NEW.vigente_desde <=> OLD.vigente_desde AND NEW.creado_por <=> OLD.creado_por AND OLD.vigente_hasta IS NULL AND NEW.vigente_hasta IS NOT NULL)
  THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se puede cerrar la vigencia (una vez); la versión es inmutable'; END IF;
END;
DROP TRIGGER IF EXISTS trg_mon_emp_del;
CREATE TRIGGER trg_mon_emp_del BEFORE DELETE ON cont_monedas_empresa FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El catálogo de monedas de empresa no se borra';
END;
DROP TRIGGER IF EXISTS trg_mon_emp_hist_upd;
CREATE TRIGGER trg_mon_emp_hist_upd BEFORE UPDATE ON cont_moneda_empresa_historial FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El historial es insert-only';
END;
DROP TRIGGER IF EXISTS trg_mon_emp_hist_del;
CREATE TRIGGER trg_mon_emp_hist_del BEFORE DELETE ON cont_moneda_empresa_historial FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El historial es insert-only';
END;
