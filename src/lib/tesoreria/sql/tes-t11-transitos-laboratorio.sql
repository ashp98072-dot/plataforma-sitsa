-- MIL-CONSOL-03 G04 — Depósitos y traslados EN TRÁNSITO (Tesorería). SOLO bases desechables de laboratorio: NO aplicar a bases reales. Repetible (IF NOT EXISTS / DROP+ADD de constraint).
-- Requiere T1–T6. Un tránsito identifica el origen de los fondos recibidos y los lleva RECIBIDO → PREPARADO → CONFIRMADO (otra persona) → LIQUIDADO (línea de extracto).
-- NO es un ingreso: no crea tes_ingresos_lab; el origen no puede existir ya como ingreso (evita duplicar la contabilización). La política contable definitiva sigue pendiente.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_transitos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  origen_tipo VARCHAR(40) NOT NULL, origen_id INT NOT NULL, origen_detalle VARCHAR(200) NOT NULL,
  fecha_recepcion DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL, referencia VARCHAR(120) NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado ENUM('RECIBIDO','PREPARADO','CONFIRMADO','LIQUIDADO','REVERTIDO') NOT NULL DEFAULT 'RECIBIDO',
  recibido_por INT NOT NULL,
  preparado_por INT NULL, preparado_en DATETIME NULL, boleta VARCHAR(80) NULL,
  confirmado_por INT NULL, confirmado_en DATETIME NULL,
  liquidado_por INT NULL, liquidado_en DATETIME NULL, linea_id BIGINT NULL, liquidaciones INT NOT NULL DEFAULT 0,
  evento_id INT NULL, evento_liquidacion_id INT NULL, evento_reverso_id INT NULL, motivo_reverso VARCHAR(300) NULL, revertido_en DATETIME NULL,
  version INT NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_trans_origen (empresa_id, entidad_id, origen_tipo, origen_id),
  UNIQUE KEY uq_trans_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_trans_linea (linea_id),
  KEY idx_trans_cuenta (empresa_id, entidad_id, cuenta_bancaria_id, estado),
  CONSTRAINT fk_trans_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trans_linea FOREIGN KEY (empresa_id, entidad_id, linea_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_trans_recibido FOREIGN KEY (recibido_por) REFERENCES usuarios(id),
  CONSTRAINT ck_trans_monto CHECK (monto > 0),
  CONSTRAINT ck_trans_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_trans_origen CHECK (origen_tipo IN ('CXC_COBRO','CXC_ANTICIPO_CLIENTE','CXP_DEVOLUCION_ANTICIPO')),
  -- Confirmación INDEPENDIENTE: quien confirma no recibió ni preparó.
  CONSTRAINT ck_trans_independiente CHECK (confirmado_por IS NULL OR (confirmado_por <> recibido_por AND preparado_por IS NOT NULL AND confirmado_por <> preparado_por)),
  CONSTRAINT ck_trans_liquidado CHECK (estado <> 'LIQUIDADO' OR (linea_id IS NOT NULL AND liquidado_por IS NOT NULL AND confirmado_por IS NOT NULL)),
  CONSTRAINT ck_trans_reverso CHECK (estado <> 'REVERTIDO' OR (motivo_reverso IS NOT NULL AND revertido_en IS NOT NULL AND linea_id IS NULL))
) ENGINE=InnoDB;

-- La bitácora de Tesorería admite el objeto TRANSITO (solo laboratorio). Incluye todos los objetos vigentes.
ALTER TABLE tes_eventos DROP CONSTRAINT IF EXISTS ck_tes_ev_objeto,
  ADD CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CUENTA','POLITICA','CHEQUERA','NUMERO','FORMATO','DESEMBOLSO','CHEQUE','EXTRACTO','CONCILIACION','INGRESO','TRANSITO'));
