-- MIL-ACEL-16 T8 — Vínculo de desembolsos con su origen externo (CXC_DEVOLUCION_ANTICIPO). SOLO bases desechables de laboratorio: NO aplicar a bases reales. Repetible.
-- Requiere T1–T4. No altera tes_desembolsos ni datos existentes: crea una tabla propia, inmutable por contrato (el vínculo nunca se reasigna).
CREATE TABLE IF NOT EXISTS tes_desembolso_origen_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  origen_tipo VARCHAR(40) NOT NULL, origen_id INT NOT NULL,
  desembolso_id INT NOT NULL,
  referencia VARCHAR(120) NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tesdo_origen (empresa_id, entidad_id, origen_tipo, origen_id),
  UNIQUE KEY uq_tesdo_desembolso (empresa_id, entidad_id, desembolso_id),
  CONSTRAINT fk_tesdo_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tesdo_origen CHECK (origen_tipo IN ('CXC_DEVOLUCION_ANTICIPO'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
