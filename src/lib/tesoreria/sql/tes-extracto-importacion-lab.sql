-- MIL-CONSOL-11 E (G11): registro de archivos de extracto importados (CSV/Excel con mapeo explícito). SOLO laboratorio; no crea asientos ni movimientos.
CREATE TABLE IF NOT EXISTS tes_extracto_importaciones_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
 archivo_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 nombre_archivo VARCHAR(200) NOT NULL, tipo_archivo VARCHAR(5) NOT NULL, bytes_archivo INT NOT NULL,
 mapeo LONGTEXT NOT NULL, filas_recibidas INT NOT NULL, filas_importadas INT NOT NULL, extracto_id INT NOT NULL,
 importado_por INT NOT NULL, importado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_tes_iex_archivo (empresa_id, entidad_id, cuenta_bancaria_id, archivo_sha256),
 KEY ix_tes_iex_extracto (empresa_id, entidad_id, extracto_id),
 CONSTRAINT fk_tes_iex_extracto FOREIGN KEY (empresa_id, entidad_id, extracto_id) REFERENCES tes_extractos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
 CONSTRAINT fk_tes_iex_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
 CONSTRAINT fk_tes_iex_usuario FOREIGN KEY (importado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_tes_iex_tipo CHECK (tipo_archivo IN ('CSV','XLSX')),
 CONSTRAINT ck_tes_iex_filas CHECK (filas_recibidas >= filas_importadas AND filas_importadas >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_tes_iex_sin_delete;
CREATE TRIGGER trg_tes_iex_sin_delete BEFORE DELETE ON tes_extracto_importaciones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_extracto_importaciones_lab no se borra';
