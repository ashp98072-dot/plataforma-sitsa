-- MIL-ACEL-16 T9 — Registro de reimpresiones del comprobante de egreso. SOLO bases desechables de laboratorio: NO aplicar a bases reales. Repetible.
-- Requiere T1–T3. Tabla propia e INMUTABLE: una reimpresión no crea egreso, evento contable, asiento ni correlativo; solo deja este registro.
CREATE TABLE IF NOT EXISTS tes_comprobante_reimpresiones_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, desembolso_id INT NOT NULL,
  secuencia INT NOT NULL,
  numero_voucher VARCHAR(40) NOT NULL,
  huella_original CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tesrei_secuencia (empresa_id, entidad_id, desembolso_id, secuencia),
  CONSTRAINT fk_tesrei_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tesrei_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tesrei_motivo CHECK (CHAR_LENGTH(motivo) >= 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_tesrei_no_update;
CREATE TRIGGER trg_tesrei_no_update BEFORE UPDATE ON tes_comprobante_reimpresiones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_comprobante_reimpresiones_lab es inmutable';
DROP TRIGGER IF EXISTS trg_tesrei_no_delete;
CREATE TRIGGER trg_tesrei_no_delete BEFORE DELETE ON tes_comprobante_reimpresiones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_comprobante_reimpresiones_lab es inmutable';
