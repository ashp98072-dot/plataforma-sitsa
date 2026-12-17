-- MIL-CONSOL-03 G06/G08 — Movimientos bancarios CONFIGURABLES (ingresos varios, egresos varios, comisiones, intereses, notas bancarias, ajustes autorizados). SOLO bases desechables de laboratorio. Repetible.
-- Requiere T1–T6, T11 y T12. No define cuentas definitivas: la regla contable la configura una persona autorizada (regla SINTÉTICA de laboratorio); sin regla vigente la contabilización se rechaza.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_movimientos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  tipo ENUM('INGRESO_VARIO','EGRESO_VARIO','COMISION','INTERES','NOTA_BANCARIA','AJUSTE') NOT NULL, sentido ENUM('ENTRADA','SALIDA') NOT NULL,
  monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL, fecha DATE NOT NULL,
  motivo VARCHAR(300) NOT NULL, evidencia VARCHAR(200) NOT NULL, evidencia_huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado ENUM('SOLICITADO','AUTORIZADO','CONTABILIZADO','REVERTIDO','RECHAZADO') NOT NULL DEFAULT 'SOLICITADO',
  solicitado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME NULL, contabilizado_por INT NULL, contabilizado_en DATETIME NULL,
  evento_id INT NULL, asiento_id INT NULL, evento_reverso_id INT NULL, motivo_cierre VARCHAR(300) NULL, cerrado_por INT NULL, cerrado_en DATETIME NULL,
  linea_id BIGINT NULL, version INT NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mov_clave (empresa_id, entidad_id, clave_idempotencia), UNIQUE KEY uq_mov_ambito (empresa_id, entidad_id, id), UNIQUE KEY uq_mov_linea (linea_id),
  KEY idx_mov_cuenta (empresa_id, entidad_id, cuenta_bancaria_id, estado),
  CONSTRAINT fk_mov_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_mov_linea FOREIGN KEY (empresa_id, entidad_id, linea_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_mov_solicitante FOREIGN KEY (solicitado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_mov_monto CHECK (monto > 0), CONSTRAINT ck_mov_moneda CHECK (moneda = 'GTQ'),
  CONSTRAINT ck_mov_motivo CHECK (CHAR_LENGTH(TRIM(motivo)) >= 10), CONSTRAINT ck_mov_evidencia CHECK (CHAR_LENGTH(TRIM(evidencia)) >= 5),
  CONSTRAINT ck_mov_sentido CHECK ((tipo IN ('INGRESO_VARIO','INTERES') AND sentido = 'ENTRADA') OR (tipo IN ('EGRESO_VARIO','COMISION') AND sentido = 'SALIDA') OR tipo IN ('NOTA_BANCARIA','AJUSTE')),
  CONSTRAINT ck_mov_autoriza CHECK (autorizado_por IS NULL OR autorizado_por <> solicitado_por),
  CONSTRAINT ck_mov_contab CHECK (estado NOT IN ('CONTABILIZADO') OR (autorizado_por IS NOT NULL AND evento_id IS NOT NULL AND asiento_id IS NOT NULL)),
  CONSTRAINT ck_mov_cierre CHECK (estado NOT IN ('REVERTIDO','RECHAZADO') OR (motivo_cierre IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_cierre)) >= 5)),
  CONSTRAINT ck_mov_revertido CHECK (estado <> 'REVERTIDO' OR evento_reverso_id IS NOT NULL),
  CONSTRAINT ck_mov_linea CHECK (linea_id IS NULL OR estado = 'CONTABILIZADO')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;
-- 'CONTABILIZADO' mide 13: se ensanchan los estados de la bitácora (laboratorio; ensanchamiento sin pérdida de datos).
ALTER TABLE tes_eventos MODIFY estado_anterior VARCHAR(20) NULL, MODIFY estado_nuevo VARCHAR(20) NULL;
ALTER TABLE tes_eventos DROP CONSTRAINT IF EXISTS ck_tes_ev_objeto,
  ADD CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CUENTA','POLITICA','CHEQUERA','NUMERO','FORMATO','DESEMBOLSO','CHEQUE','EXTRACTO','CONCILIACION','INGRESO','TRANSITO','TRANSFERENCIA','MOVIMIENTO'));
