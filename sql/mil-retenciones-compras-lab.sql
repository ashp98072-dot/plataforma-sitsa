-- MIL-ACEL-CIERRE-04 P1-B (C10, SOLO laboratorio): retenciones en compras configurables. NO trae tasas reales ni determina agentes de retención:
-- la entidad nace DESHABILITADA, la tasa/base/mínimo los captura quien configura (synthetic) y la versión se activa con una segunda persona.
-- La retención se registra sobre una factura de CxP ya contabilizada (tope = saldo canónico de CxP); NO modifica la factura ni el asiento del proveedor (decisión contable pendiente).
CREATE TABLE IF NOT EXISTS cont_retc_entidad_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, habilitado TINYINT NOT NULL DEFAULT 0, fuente VARCHAR(200) NULL, actualizado_por INT NOT NULL,
 actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (empresa_id, entidad_id),
 CONSTRAINT fk_retc_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_retc_ent CHECK (habilitado IN (0,1))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_retc_config_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(10) NOT NULL, version INT NOT NULL, porcentaje DECIMAL(7,4) NOT NULL,
 base VARCHAR(20) NOT NULL, monto_minimo DECIMAL(14,2) NOT NULL DEFAULT 0.00, vigente_desde DATE NOT NULL, vigente_hasta DATE NULL, fuente VARCHAR(200) NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'PROPUESTA', creado_por INT NOT NULL, activado_por INT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_retc_cfg (empresa_id, entidad_id, tipo, version), UNIQUE KEY uq_retc_cfg_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_retc_cfg_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_retc_cfg CHECK (porcentaje > 0 AND porcentaje <= 100 AND monto_minimo >= 0 AND tipo IN ('IVA','ISR') AND base IN ('IVA_DOCUMENTO','BASE_NETO','TOTAL_DOCUMENTO') AND estado IN ('PROPUESTA','VIGENTE','REEMPLAZADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_retc_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL, proveedor_id INT NOT NULL, proveedor_nit VARCHAR(40) NOT NULL, config_id INT NOT NULL, config_version INT NOT NULL,
 tipo VARCHAR(10) NOT NULL, base_importe DECIMAL(14,2) NOT NULL, porcentaje DECIMAL(7,4) NOT NULL, monto_retenido DECIMAL(14,2) NOT NULL, bruto DECIMAL(14,2) NOT NULL, neto DECIMAL(14,2) NOT NULL,
 constancia VARCHAR(40) NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE', vigente_marca TINYINT GENERATED ALWAYS AS (CASE WHEN estado='VIGENTE' THEN 1 ELSE NULL END) STORED,
 clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), reversado_por INT NULL, motivo_reverso VARCHAR(300) NULL,
 UNIQUE KEY uq_retc_clave (empresa_id, entidad_id, clave), UNIQUE KEY uq_retc_vigente (empresa_id, entidad_id, factura_id, tipo, vigente_marca), UNIQUE KEY uq_retc_constancia (empresa_id, entidad_id, constancia),
 UNIQUE KEY uq_retc_ambito (empresa_id, entidad_id, id), KEY ix_retc_fact (empresa_id, entidad_id, factura_id),
 CONSTRAINT fk_retc_fact FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES cxp_facturas (empresa_id, entidad_id, id),
 CONSTRAINT fk_retc_cfg FOREIGN KEY (empresa_id, entidad_id, config_id) REFERENCES cont_retc_config_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_retc CHECK (monto_retenido > 0 AND neto = bruto - monto_retenido AND estado IN ('VIGENTE','REVERSADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_retc_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, ref_tipo VARCHAR(10) NOT NULL, ref_id INT NOT NULL, accion VARCHAR(24) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1500) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_retc_hist (empresa_id, entidad_id, ref_tipo, ref_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_retc_sin_delete;
CREATE TRIGGER trg_retc_sin_delete BEFORE DELETE ON cont_retc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una retención no se borra: se reversa';
DROP TRIGGER IF EXISTS trg_retc_inmutable;
CREATE TRIGGER trg_retc_inmutable BEFORE UPDATE ON cont_retc_lab FOR EACH ROW
BEGIN IF NEW.monto_retenido <> OLD.monto_retenido OR NEW.base_importe <> OLD.base_importe OR NEW.porcentaje <> OLD.porcentaje OR NEW.factura_id <> OLD.factura_id OR NEW.config_id <> OLD.config_id OR NEW.constancia <> OLD.constancia OR NEW.huella <> OLD.huella OR OLD.estado = 'REVERSADA' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la retención registrada solo cambia de VIGENTE a REVERSADA'; END IF; END;
DROP TRIGGER IF EXISTS trg_retc_cfg_sin_delete;
CREATE TRIGGER trg_retc_cfg_sin_delete BEFORE DELETE ON cont_retc_config_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una versión de configuración no se borra';
DROP TRIGGER IF EXISTS trg_retc_cfg_contenido;
CREATE TRIGGER trg_retc_cfg_contenido BEFORE UPDATE ON cont_retc_config_lab FOR EACH ROW
BEGIN IF NEW.porcentaje <> OLD.porcentaje OR NEW.base <> OLD.base OR NEW.monto_minimo <> OLD.monto_minimo OR NEW.vigente_desde <> OLD.vigente_desde OR NEW.tipo <> OLD.tipo OR NEW.version <> OLD.version OR NEW.fuente <> OLD.fuente THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el contenido de una versión no se modifica: se crea otra versión'; END IF; END;
DROP TRIGGER IF EXISTS trg_retc_hist_sin_update;
CREATE TRIGGER trg_retc_hist_sin_update BEFORE UPDATE ON cont_retc_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
DROP TRIGGER IF EXISTS trg_retc_hist_sin_delete;
CREATE TRIGGER trg_retc_hist_sin_delete BEFORE DELETE ON cont_retc_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
