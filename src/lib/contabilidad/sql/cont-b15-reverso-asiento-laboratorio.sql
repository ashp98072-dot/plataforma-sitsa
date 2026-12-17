-- MIL-CONSOL-04 B15/B20 — Reversión vinculada de partidas MANUALES. SOLO bases desechables de laboratorio.
-- Una partida manual se revierte UNA sola vez con un asiento espejo vinculado; las partidas con origen en un escritor (motor, transferencias, saldos iniciales, cierre) se revierten por su propio escritor.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_asientos_reverso_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, asiento_id INT NOT NULL, reverso_asiento_id INT NOT NULL,
  fecha DATE NOT NULL, motivo VARCHAR(300) NOT NULL, creado_por VARCHAR(80) NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rev_original (empresa_id, entidad_id, asiento_id), UNIQUE KEY uq_rev_espejo (empresa_id, entidad_id, reverso_asiento_id),
  CONSTRAINT fk_rev_original FOREIGN KEY (asiento_id) REFERENCES cont_asientos(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rev_espejo FOREIGN KEY (reverso_asiento_id) REFERENCES cont_asientos(id) ON DELETE RESTRICT,
  CONSTRAINT ck_rev_distintos CHECK (asiento_id <> reverso_asiento_id),
  CONSTRAINT ck_rev_motivo CHECK (CHAR_LENGTH(TRIM(motivo)) >= 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
