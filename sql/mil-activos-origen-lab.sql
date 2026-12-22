-- MIL-CONSOL-15B F (K01/K02, SOLO laboratorio): vínculo REFERENCIAL de un activo fijo con el origen de su adquisición (factura de CxP o desembolso de Tesorería).
-- NO duplica el costo, NO genera asientos y NO modifica el activo: el costo contable sigue naciendo en Compras/CxP/Tesorería.
CREATE TABLE IF NOT EXISTS cont_af_origen_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, activo_id INT NOT NULL,
  tipo VARCHAR(24) NOT NULL,
  origen_id INT NOT NULL,
  monto_ref DECIMAL(14,2) NOT NULL,
  clave VARCHAR(60) NOT NULL,
  estado VARCHAR(8) NOT NULL DEFAULT 'VIGENTE',
  vigente_flag TINYINT AS (IF(estado = 'VIGENTE', 1, NULL)) STORED,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  anulado_por INT NULL, anulado_en DATETIME(3) NULL, motivo_anulacion VARCHAR(200) NULL,
  UNIQUE KEY uq_af_origen_clave (empresa_id, entidad_id, activo_id, clave),
  UNIQUE KEY uq_af_origen_vigente (empresa_id, entidad_id, activo_id, tipo, origen_id, vigente_flag),
  KEY ix_af_origen_activo (empresa_id, entidad_id, activo_id, id),
  CONSTRAINT ck_af_origen_tipo CHECK (tipo IN ('FACTURA_CXP','DESEMBOLSO_TESORERIA')),
  CONSTRAINT ck_af_origen_estado CHECK (estado IN ('VIGENTE','ANULADO')),
  CONSTRAINT ck_af_origen_monto CHECK (monto_ref >= 0),
  CONSTRAINT fk_af_origen_activo FOREIGN KEY (activo_id) REFERENCES cont_af_activos (id)
);
DROP TRIGGER IF EXISTS tr_af_origen_no_upd;
CREATE TRIGGER tr_af_origen_no_upd BEFORE UPDATE ON cont_af_origen_lab FOR EACH ROW SET NEW.activo_id = OLD.activo_id, NEW.tipo = OLD.tipo, NEW.origen_id = OLD.origen_id, NEW.monto_ref = OLD.monto_ref, NEW.clave = OLD.clave, NEW.creado_por = OLD.creado_por;
DROP TRIGGER IF EXISTS tr_af_origen_no_del;
CREATE TRIGGER tr_af_origen_no_del BEFORE DELETE ON cont_af_origen_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los vínculos de origen de activos son evidencia: no se borran.';
