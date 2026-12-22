-- MIL-ACEL-12 §3: programación de pagos a proveedores (SOLO laboratorio; no se aplica a bases reales).
-- Es una PREVISIÓN: no crea movimientos bancarios, desembolsos, eventos ni asientos. La ejecución corresponde a Tesorería.
CREATE TABLE IF NOT EXISTS cxp_programacion_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  referencia VARCHAR(120) NOT NULL,
  fecha_programada DATE NOT NULL,
  moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
  revisado_por INT NULL, revisado_en DATETIME NULL,
  version INT NOT NULL DEFAULT 1,
  clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  autorizado_por INT NULL, autorizado_en DATETIME NULL,
  UNIQUE KEY uq_cxp_prog_clave (empresa_id, entidad_id, clave),
  UNIQUE KEY uq_cxp_prog_ambito (empresa_id, entidad_id, id),
  CONSTRAINT ck_cxp_prog_estado CHECK (estado IN ('BORRADOR','SOLICITADA','REVISADA','AUTORIZADA','EJECUTADA','CANCELADA','RECHAZADA','REVOCADA')),
  CONSTRAINT ck_cxp_prog_moneda CHECK (moneda = 'GTQ')
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_programacion_linea_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, programacion_id INT NOT NULL,
  factura_id INT NOT NULL, proveedor_id INT NOT NULL,
  monto DECIMAL(14,2) NOT NULL,
  pago_id INT NULL,
  UNIQUE KEY uq_cxp_prog_linea (programacion_id, factura_id),
  KEY ix_cxp_prog_linea_fact (empresa_id, entidad_id, factura_id),
  CONSTRAINT ck_cxp_prog_linea_monto CHECK (monto > 0),
  CONSTRAINT fk_cxp_prog_linea FOREIGN KEY (empresa_id, entidad_id, programacion_id) REFERENCES cxp_programacion_lab (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_programacion_hist_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, programacion_id INT NOT NULL,
  accion VARCHAR(20) NOT NULL, de_estado VARCHAR(12) NULL, a_estado VARCHAR(12) NOT NULL,
  usuario_id INT NOT NULL, motivo VARCHAR(500) NULL, momento DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_cxp_prog_hist (empresa_id, entidad_id, programacion_id)
) ENGINE=InnoDB;

-- MIL-CONSOL-13 (F06): bases de laboratorio ya instaladas con la versión anterior (idempotente).
ALTER TABLE cxp_programacion_lab ADD COLUMN IF NOT EXISTS revisado_por INT NULL;
ALTER TABLE cxp_programacion_lab ADD COLUMN IF NOT EXISTS revisado_en DATETIME NULL;
ALTER TABLE cxp_programacion_lab DROP CONSTRAINT IF EXISTS ck_cxp_prog_estado;
ALTER TABLE cxp_programacion_lab ADD CONSTRAINT ck_cxp_prog_estado CHECK (estado IN ('BORRADOR','SOLICITADA','REVISADA','AUTORIZADA','EJECUTADA','CANCELADA','RECHAZADA','REVOCADA'));
