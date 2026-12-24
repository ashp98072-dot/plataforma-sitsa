-- MIL-ACEL-CIERRE-03 P1-A (Q03, SOLO laboratorio): conciliación contable de combustible consumo ↔ factura de proveedor ↔ obligación ↔ pago. Datos SINTÉTICOS; no toca los contratos operativos de combustible.
-- El consumo (vale) se registra como referencia de control: NO genera asiento. La factura se contabiliza solo por Compras/CxP (sin gasto duplicado por consumo + factura).
CREATE TABLE IF NOT EXISTS cont_comb_config_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, tol_galones DECIMAL(12,3) NOT NULL DEFAULT 0.000, tol_importe DECIMAL(14,2) NOT NULL DEFAULT 0.00, version INT NOT NULL DEFAULT 1,
 actualizado_por INT NOT NULL, actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (empresa_id, entidad_id),
 CONSTRAINT fk_comb_cfg_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_comb_cfg CHECK (tol_galones >= 0 AND tol_importe >= 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_comb_consumo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, referencia VARCHAR(60) NOT NULL, fecha DATE NOT NULL,
 galones DECIMAL(12,3) NOT NULL, importe DECIMAL(14,2) NOT NULL, clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_comb_ref (empresa_id, entidad_id, proveedor_id, referencia), UNIQUE KEY uq_comb_clave (empresa_id, entidad_id, clave), UNIQUE KEY uq_comb_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_comb_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_comb_cons CHECK (galones > 0 AND importe > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_comb_enlace_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, consumo_id INT NOT NULL, factura_id INT NOT NULL, galones DECIMAL(12,3) NOT NULL, importe DECIMAL(14,2) NOT NULL,
 estado VARCHAR(8) NOT NULL DEFAULT 'VIGENTE', clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), anulado_por INT NULL, motivo_anulacion VARCHAR(300) NULL,
 UNIQUE KEY uq_comb_enl_clave (empresa_id, entidad_id, clave), KEY ix_comb_enl_cons (empresa_id, entidad_id, consumo_id), KEY ix_comb_enl_fact (empresa_id, entidad_id, factura_id),
 CONSTRAINT fk_comb_enl_cons FOREIGN KEY (empresa_id, entidad_id, consumo_id) REFERENCES cont_comb_consumo_lab (empresa_id, entidad_id, id),
 CONSTRAINT fk_comb_enl_fact FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES cxp_facturas (empresa_id, entidad_id, id),
 CONSTRAINT ck_comb_enl CHECK (galones > 0 AND importe > 0 AND estado IN ('VIGENTE','ANULADO'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_comb_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, ref_tipo VARCHAR(10) NOT NULL, ref_id INT NOT NULL, accion VARCHAR(24) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1500) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_comb_hist (empresa_id, entidad_id, ref_tipo, ref_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_comb_cons_sin_update;
CREATE TRIGGER trg_comb_cons_sin_update BEFORE UPDATE ON cont_comb_consumo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el consumo registrado no se modifica';
DROP TRIGGER IF EXISTS trg_comb_cons_sin_delete;
CREATE TRIGGER trg_comb_cons_sin_delete BEFORE DELETE ON cont_comb_consumo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el consumo registrado no se borra';
DROP TRIGGER IF EXISTS trg_comb_enl_sin_delete;
CREATE TRIGGER trg_comb_enl_sin_delete BEFORE DELETE ON cont_comb_enlace_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un enlace no se borra: se anula';
DROP TRIGGER IF EXISTS trg_comb_hist_sin_update;
CREATE TRIGGER trg_comb_hist_sin_update BEFORE UPDATE ON cont_comb_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
DROP TRIGGER IF EXISTS trg_comb_hist_sin_delete;
CREATE TRIGGER trg_comb_hist_sin_delete BEFORE DELETE ON cont_comb_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
