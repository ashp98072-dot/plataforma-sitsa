-- MIL-CONSOL-15 P0-C (A14/A15/R03, SOLO laboratorio): políticas SINTÉTICAS y versionadas de autorización por empresa, entidad, operación y rango de importes.
-- Una política solo puede AÑADIR requisitos (autorizaciones adicionales de personas distintas); nunca reduce el mínimo A15 ni concede permisos. Propuesta de laboratorio: no ratificada.
CREATE TABLE IF NOT EXISTS cont_politica_aut_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  operacion VARCHAR(40) NOT NULL,
  monto_desde DECIMAL(14,2) NOT NULL, monto_hasta DECIMAL(14,2) NULL,
  autorizaciones_requeridas TINYINT NOT NULL,
  version INT NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',
  ratificada TINYINT NOT NULL DEFAULT 0,
  nota VARCHAR(200) NULL,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  autorizado_por INT NULL, autorizado_en DATETIME(3) NULL,
  UNIQUE KEY uq_pol_aut (empresa_id, entidad_id, operacion, monto_desde, version),
  KEY ix_pol_aut (empresa_id, entidad_id, operacion, estado),
  CONSTRAINT ck_pol_aut_n CHECK (autorizaciones_requeridas BETWEEN 2 AND 3),
  CONSTRAINT ck_pol_aut_rango CHECK (monto_desde >= 0 AND (monto_hasta IS NULL OR monto_hasta > monto_desde)),
  CONSTRAINT ck_pol_aut_estado CHECK (estado IN ('BORRADOR','VIGENTE','REVOCADA','ANULADA')),
  CONSTRAINT ck_pol_aut_rat CHECK (ratificada = 0)
);
CREATE TABLE IF NOT EXISTS cont_politica_aut_hist_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  politica_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, motivo VARCHAR(200) NULL, huella CHAR(64) NULL,
  en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_pol_hist (politica_id, id),
  CONSTRAINT fk_pol_hist FOREIGN KEY (politica_id) REFERENCES cont_politica_aut_lab (id)
);
DROP TRIGGER IF EXISTS trg_pol_aut_hist_upd;
CREATE TRIGGER trg_pol_aut_hist_upd BEFORE UPDATE ON cont_politica_aut_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de políticas es evidencia';
DROP TRIGGER IF EXISTS trg_pol_aut_hist_del;
CREATE TRIGGER trg_pol_aut_hist_del BEFORE DELETE ON cont_politica_aut_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de políticas es evidencia';
DROP TRIGGER IF EXISTS trg_pol_aut_contenido;
CREATE TRIGGER trg_pol_aut_contenido BEFORE UPDATE ON cont_politica_aut_lab FOR EACH ROW SET NEW.operacion = OLD.operacion, NEW.monto_desde = OLD.monto_desde, NEW.monto_hasta = OLD.monto_hasta, NEW.autorizaciones_requeridas = OLD.autorizaciones_requeridas, NEW.version = OLD.version;
