-- MIL-ACEL-08 §8 — Preparación de migración: lotes y registros de importación SINTÉTICA. SOLO LABORATORIO (bases desechables); NO aplicar a bases reales.
-- No define formatos reales de Milenium. Aislado por empresa Y entidad fiscal. No modifica tablas existentes.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_mig_lotes (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  formato VARCHAR(40) NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, nombre_origen VARCHAR(200) NULL,
  estado VARCHAR(16) NOT NULL DEFAULT 'PREVISUALIZADO', total_filas INT NOT NULL, aceptados INT NOT NULL, rechazados INT NOT NULL, duplicados INT NOT NULL,
  resumen_origen JSON NOT NULL, conciliacion JSON NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, importado_en DATETIME NULL, importado_por INT NULL, revertido_en DATETIME NULL, revertido_por INT NULL,
  CONSTRAINT ck_mig_estado CHECK (estado IN ('PREVISUALIZADO','IMPORTADO','REVERTIDO')),
  KEY ix_mig_lote (empresa_id, entidad_id, formato, huella)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_mig_registros (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, lote_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  clave_origen VARCHAR(120) NOT NULL, filas VARCHAR(60) NOT NULL, estado VARCHAR(12) NOT NULL, motivo VARCHAR(300) NULL,
  datos JSON NOT NULL, destino_tipo VARCHAR(20) NULL, destino_id INT NULL,
  CONSTRAINT ck_mig_reg_estado CHECK (estado IN ('ACEPTADO','RECHAZADO','DUPLICADO')),
  CONSTRAINT fk_mig_reg_lote FOREIGN KEY (lote_id) REFERENCES cont_mig_lotes(id) ON DELETE RESTRICT,
  KEY ix_mig_reg (lote_id, estado), KEY ix_mig_dest (empresa_id, entidad_id, destino_tipo, destino_id)
) ENGINE=InnoDB;
