-- MIL-CONSOL-03 G07 — Transferencias ENTRE CUENTAS PROPIAS (misma empresa y entidad, GTQ). SOLO bases desechables de laboratorio. Repetible.
-- Requiere T1–T6 y T11. Una transferencia no es ingreso ni egreso: mueve fondos entre dos cuentas bancarias propias en UNA partida (Dr destino / Cr origen) y se concilia en ambos extremos.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_transferencias_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  cuenta_origen_id INT NOT NULL, cuenta_destino_id INT NOT NULL,
  monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL, fecha DATE NOT NULL, referencia VARCHAR(120) NOT NULL,
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado ENUM('SOLICITADA','AUTORIZADA','EJECUTADA','REVERTIDA') NOT NULL DEFAULT 'SOLICITADA',
  solicitado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME NULL, ejecutado_por INT NULL, ejecutado_en DATETIME NULL,
  asiento_id INT NULL, asiento_reverso_id INT NULL, motivo_reverso VARCHAR(300) NULL, revertido_por INT NULL, revertido_en DATETIME NULL,
  linea_origen_id BIGINT NULL, linea_destino_id BIGINT NULL,
  version INT NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_trf_clave (empresa_id, entidad_id, clave_idempotencia),
  UNIQUE KEY uq_trf_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_trf_linea_o (linea_origen_id), UNIQUE KEY uq_trf_linea_d (linea_destino_id),
  KEY idx_trf_origen (empresa_id, entidad_id, cuenta_origen_id, estado), KEY idx_trf_destino (empresa_id, entidad_id, cuenta_destino_id, estado),
  CONSTRAINT fk_trf_origen FOREIGN KEY (empresa_id, entidad_id, cuenta_origen_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trf_destino FOREIGN KEY (empresa_id, entidad_id, cuenta_destino_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trf_lo FOREIGN KEY (empresa_id, entidad_id, linea_origen_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trf_ld FOREIGN KEY (empresa_id, entidad_id, linea_destino_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trf_solicitante FOREIGN KEY (solicitado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_trf_distintas CHECK (cuenta_origen_id <> cuenta_destino_id),
  CONSTRAINT ck_trf_monto CHECK (monto > 0),
  CONSTRAINT ck_trf_moneda CHECK (moneda = 'GTQ'),
  CONSTRAINT ck_trf_autoriza CHECK (autorizado_por IS NULL OR autorizado_por <> solicitado_por),
  CONSTRAINT ck_trf_ejecutada CHECK (estado NOT IN ('EJECUTADA') OR (asiento_id IS NOT NULL AND autorizado_por IS NOT NULL AND ejecutado_por IS NOT NULL)),
  CONSTRAINT ck_trf_revertida CHECK (estado <> 'REVERTIDA' OR (asiento_reverso_id IS NOT NULL AND motivo_reverso IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_reverso)) >= 5)),
  CONSTRAINT ck_trf_lineas CHECK ((linea_origen_id IS NULL AND linea_destino_id IS NULL) OR estado = 'EJECUTADA')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
-- 'TRANSFERENCIA' mide 13: se amplía la columna (solo laboratorio; es un ensanchamiento sin pérdida de datos).
ALTER TABLE tes_eventos MODIFY objeto VARCHAR(20) NOT NULL;
ALTER TABLE tes_eventos DROP CONSTRAINT IF EXISTS ck_tes_ev_objeto,
  ADD CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CUENTA','POLITICA','CHEQUERA','NUMERO','FORMATO','DESEMBOLSO','CHEQUE','EXTRACTO','CONCILIACION','INGRESO','TRANSITO','TRANSFERENCIA'));
