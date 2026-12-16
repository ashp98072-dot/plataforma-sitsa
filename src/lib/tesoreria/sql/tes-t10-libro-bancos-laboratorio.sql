-- MIL-ACEL-17 T10 — Libro de bancos NEUTRAL (clasificación TIPOTR configurable) y reimpresión controlada del comprobante de INGRESO.
-- SOLO bases desechables de laboratorio: NO aplicar a bases reales. Repetible. Requiere T1–T3, T5 y T6 (la clave única de ámbito de los ingresos).
-- No define la equivalencia con el TIPOTR de Milenium: cada entidad configura (o no) un código por clave de movimiento; sin configuración el movimiento sale «SIN CLASIFICAR».
CREATE TABLE IF NOT EXISTS tes_tipotr_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  clave VARCHAR(40) NOT NULL, tipotr VARCHAR(20) NULL, descripcion VARCHAR(200) NULL,
  activa TINYINT NULL DEFAULT 1,
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tipotr_vigente (empresa_id, entidad_id, clave, activa),
  CONSTRAINT fk_tipotr_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tipotr_usuario FOREIGN KEY (actualizado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tipotr_activa CHECK (activa IS NULL OR activa = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_comprobante_ingreso_reimpresiones_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, ingreso_id INT NOT NULL,
  secuencia INT NOT NULL,
  huella_original CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tesrei_ing_secuencia (empresa_id, entidad_id, ingreso_id, secuencia),
  CONSTRAINT fk_tesrei_ing FOREIGN KEY (empresa_id, entidad_id, ingreso_id) REFERENCES tes_ingresos_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tesrei_ing_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tesrei_ing_motivo CHECK (CHAR_LENGTH(motivo) >= 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_tesrei_ing_no_update;
CREATE TRIGGER trg_tesrei_ing_no_update BEFORE UPDATE ON tes_comprobante_ingreso_reimpresiones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_comprobante_ingreso_reimpresiones_lab es inmutable';
DROP TRIGGER IF EXISTS trg_tesrei_ing_no_delete;
CREATE TRIGGER trg_tesrei_ing_no_delete BEFORE DELETE ON tes_comprobante_ingreso_reimpresiones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_comprobante_ingreso_reimpresiones_lab es inmutable';
