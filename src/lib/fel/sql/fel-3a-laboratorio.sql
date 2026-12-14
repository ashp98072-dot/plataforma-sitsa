-- MIL-ACEL-03 FEL-3a — esquema de LABORATORIO (solo bases desechables; se aplica DESPUÉS de sql/migrate-2026-10-fel-2a-modelo.sql).
-- Es una PROPUESTA para revisión: no está en sql/ a propósito (nada lo aplica en despliegues) y no se ejecuta en bases reales.
-- Solo inserción: los triggers impiden UPDATE y DELETE; un artefacto guardado se corrige con un documento nuevo, nunca editando.
SET NAMES utf8mb4;

CREATE TABLE fel_artefactos (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, documento_id INT NOT NULL,
  tipo VARCHAR(3) NOT NULL,
  contenido LONGBLOB NOT NULL,
  bytes INT NOT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  origen VARCHAR(10) NOT NULL,
  creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_fel_art_doc_tipo (empresa_id, documento_id, tipo),
  CONSTRAINT fk_fel_art_doc FOREIGN KEY (empresa_id, documento_id) REFERENCES fel_documentos(empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_fel_art_tipo CHECK (tipo IN ('XML','PDF')),
  CONSTRAINT ck_fel_art_origen CHECK (origen IN ('PROVEEDOR','MOCK')),
  CONSTRAINT ck_fel_art_bytes CHECK (bytes > 0 AND bytes <= 5242880)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TRIGGER trg_fel_art_sin_update BEFORE UPDATE ON fel_artefactos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fel_artefactos es de solo inserción';
CREATE TRIGGER trg_fel_art_sin_delete BEFORE DELETE ON fel_artefactos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fel_artefactos es de solo inserción';
