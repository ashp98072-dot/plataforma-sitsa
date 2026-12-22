-- MIL-CONSOL-14 P0-B (LABORATORIO): desglose base/IVA de las notas de crédito/débito bajo la regla fiscal versionada (A10/D13) del documento ORIGINAL.
-- Insert-only: un desglose no se actualiza ni se borra; la reversión es otra fila que referencia la naturaleza contraria. Idempotente (IF NOT EXISTS / DROP TRIGGER IF EXISTS).
CREATE TABLE IF NOT EXISTS cont_nota_iva_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 documento_tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, documento_id INT NOT NULL,
 origen_tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, origen_id INT NOT NULL,
 naturaleza VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 base DECIMAL(14,2) NOT NULL, iva DECIMAL(14,2) NOT NULL, total DECIMAL(14,2) NOT NULL,
 regla_id INT NOT NULL, version INT NOT NULL, tasa DECIMAL(9,6) NOT NULL, redondeo VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_nota_iva (empresa_id, entidad_id, documento_tipo, documento_id, naturaleza),
 KEY ix_nota_iva_origen (empresa_id, entidad_id, origen_tipo, origen_id),
 CONSTRAINT ck_nota_iva_nat CHECK (naturaleza IN ('ACREDITA','DEBITA','REVIERTE_ACREDITA','REVIERTE_DEBITA')),
 CONSTRAINT ck_nota_iva_suma CHECK (base >= 0 AND iva >= 0 AND total > 0 AND total = base + iva),
 CONSTRAINT fk_nota_iva_regla FOREIGN KEY (regla_id) REFERENCES cont_regla_fiscal_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_nota_iva_sin_cambios;
CREATE TRIGGER trg_nota_iva_sin_cambios BEFORE UPDATE ON cont_nota_iva_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el desglose fiscal de la nota es histórico';
DROP TRIGGER IF EXISTS trg_nota_iva_sin_delete;
CREATE TRIGGER trg_nota_iva_sin_delete BEFORE DELETE ON cont_nota_iva_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el desglose fiscal de la nota es histórico';
