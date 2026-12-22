-- MIL-CONSOL-15B D (J01/J05/J04, SOLO laboratorio): vínculo REFERENCIAL de un fondo de caja chica con su origen financiero existente
-- (solicitud de fondos de TMS o desembolso de Tesorería). NO mueve dinero, NO crea desembolsos ni anticipos y NO genera asientos.
CREATE TABLE IF NOT EXISTS cont_caja_vinculo_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, fondo_id INT NOT NULL,
  tipo VARCHAR(24) NOT NULL,
  origen_id INT NOT NULL,
  monto_ref DECIMAL(14,2) NOT NULL,
  nota VARCHAR(200) NULL,
  clave VARCHAR(60) NOT NULL,
  estado VARCHAR(8) NOT NULL DEFAULT 'VIGENTE',
  vigente_flag TINYINT AS (IF(estado = 'VIGENTE', 1, NULL)) STORED,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  anulado_por INT NULL, anulado_en DATETIME(3) NULL, motivo_anulacion VARCHAR(200) NULL,
  UNIQUE KEY uq_caja_vinc_clave (empresa_id, entidad_id, fondo_id, clave),
  UNIQUE KEY uq_caja_vinc_origen (empresa_id, tipo, origen_id, vigente_flag),
  KEY ix_caja_vinc_fondo (empresa_id, entidad_id, fondo_id, id),
  CONSTRAINT ck_caja_vinc_tipo CHECK (tipo IN ('SOLICITUD_FONDO','DESEMBOLSO_TESORERIA')),
  CONSTRAINT ck_caja_vinc_estado CHECK (estado IN ('VIGENTE','ANULADO')),
  CONSTRAINT ck_caja_vinc_monto CHECK (monto_ref >= 0),
  CONSTRAINT fk_caja_vinc_fondo FOREIGN KEY (fondo_id) REFERENCES cont_caja_fondo_lab (id)
);
DROP TRIGGER IF EXISTS tr_caja_vinc_no_upd;
CREATE TRIGGER tr_caja_vinc_no_upd BEFORE UPDATE ON cont_caja_vinculo_lab FOR EACH ROW SET NEW.fondo_id = OLD.fondo_id, NEW.tipo = OLD.tipo, NEW.origen_id = OLD.origen_id, NEW.monto_ref = OLD.monto_ref, NEW.clave = OLD.clave, NEW.creado_por = OLD.creado_por;
DROP TRIGGER IF EXISTS tr_caja_vinc_no_del;
CREATE TRIGGER tr_caja_vinc_no_del BEFORE DELETE ON cont_caja_vinculo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los vínculos de caja son evidencia: no se borran.';
