-- MIL-ACEL-07 §4 — Ingresos de Tesorería por devolución de proveedor (contrato MIL-CONT-07A con Codex). SOLO bases desechables de laboratorio: NO aplicar a bases reales.
-- Un ingreso se identifica por (empresa, entidad, origen_tipo, origen_id): reintentar nunca crea un segundo movimiento ni un segundo asiento.
CREATE TABLE IF NOT EXISTS tes_ingresos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  entidad_id INT NOT NULL,
  origen_tipo VARCHAR(40) NOT NULL,
  origen_id INT NOT NULL,
  cuenta_bancaria_id INT NOT NULL,
  fecha DATE NOT NULL,
  monto DECIMAL(14,2) NOT NULL,
  moneda CHAR(3) NOT NULL,
  referencia VARCHAR(120) NULL,
  huella CHAR(64) NOT NULL,
  estado ENUM('REGISTRADO','REVERTIDO') NOT NULL DEFAULT 'REGISTRADO',
  -- Conciliación bancaria: el ingreso queda PENDIENTE hasta que una línea de extracto lo respalde (el parser real de extractos sigue pendiente).
  conciliacion ENUM('PENDIENTE','CONCILIADO') NOT NULL DEFAULT 'PENDIENTE',
  evento_id INT NULL,
  evento_reverso_id INT NULL,
  motivo_reverso VARCHAR(300) NULL,
  revertido_en DATETIME NULL,
  creado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tesing_origen (empresa_id, entidad_id, origen_tipo, origen_id),
  KEY idx_tesing_cuenta (empresa_id, entidad_id, cuenta_bancaria_id, fecha),
  CONSTRAINT fk_tesing_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tesing_usuario FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tesing_monto CHECK (monto > 0),
  CONSTRAINT ck_tesing_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_tesing_origen CHECK (origen_tipo IN ('CXP_DEVOLUCION_ANTICIPO')),
  CONSTRAINT ck_tesing_reverso CHECK (estado = 'REGISTRADO' OR (motivo_reverso IS NOT NULL AND revertido_en IS NOT NULL))
) ENGINE=InnoDB;

-- La bitácora de Tesorería admite el objeto INGRESO (solo laboratorio).
ALTER TABLE tes_eventos DROP CONSTRAINT ck_tes_ev_objeto,
  ADD CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CUENTA','POLITICA','CHEQUERA','NUMERO','FORMATO','DESEMBOLSO','CHEQUE','EXTRACTO','CONCILIACION','INGRESO'));
