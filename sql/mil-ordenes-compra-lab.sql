-- MIL-CONSOL-13 (C02, SOLO laboratorio): órdenes de compra. La OC NO crea gasto, obligación ni asiento: la obligación nace al registrar la factura del proveedor (escritor CxP existente)
-- y solo se VINCULA a la OC hasta el valor recibido. Autorización de la OC por una segunda persona ligada al contenido (A15, operación C02_OC_AUTORIZAR).
CREATE TABLE IF NOT EXISTS cont_oc_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, requerimiento_id INT NULL, referencia VARCHAR(40) NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR', version INT NOT NULL DEFAULT 1, motivo VARCHAR(300) NULL,
 creado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME(3) NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_oc_ref (empresa_id, entidad_id, referencia), KEY ix_oc_prov (empresa_id, entidad_id, proveedor_id),
 CONSTRAINT fk_oc_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_oc_estado CHECK (estado IN ('BORRADOR','AUTORIZADA','PARCIAL','RECIBIDA','CANCELADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_oc_linea_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, oc_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, n INT NOT NULL, descripcion VARCHAR(200) NOT NULL,
 cantidad DECIMAL(14,4) NOT NULL, precio_unitario DECIMAL(14,2) NOT NULL, recibido DECIMAL(14,4) NOT NULL DEFAULT 0,
 UNIQUE KEY uq_oc_linea (oc_id, n), CONSTRAINT fk_oc_linea FOREIGN KEY (oc_id) REFERENCES cont_oc_lab (id),
 CONSTRAINT ck_oc_linea_cant CHECK (cantidad > 0 AND precio_unitario >= 0 AND recibido >= 0 AND recibido <= cantidad)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_oc_recepcion_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, oc_id INT NOT NULL, linea_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cantidad DECIMAL(14,4) NOT NULL, clave VARCHAR(60) NOT NULL,
 usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_oc_rec_clave (oc_id, clave), CONSTRAINT fk_oc_rec FOREIGN KEY (oc_id) REFERENCES cont_oc_lab (id), CONSTRAINT ck_oc_rec_cant CHECK (cantidad > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_oc_factura_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, oc_id INT NOT NULL, factura_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, base_neto DECIMAL(14,2) NOT NULL, usuario_id INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE KEY uq_oc_factura (factura_id), CONSTRAINT fk_oc_fact FOREIGN KEY (oc_id) REFERENCES cont_oc_lab (id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_oc_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, oc_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_oc_hist (oc_id, id), CONSTRAINT fk_oc_hist FOREIGN KEY (oc_id) REFERENCES cont_oc_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_oc_sin_delete;
CREATE TRIGGER trg_oc_sin_delete BEFORE DELETE ON cont_oc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una orden de compra no se borra: se cancela';
DROP TRIGGER IF EXISTS trg_oc_rec_sin_delete;
CREATE TRIGGER trg_oc_rec_sin_delete BEFORE DELETE ON cont_oc_recepcion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'las recepciones no se borran';
DROP TRIGGER IF EXISTS trg_oc_rec_sin_update;
CREATE TRIGGER trg_oc_rec_sin_update BEFORE UPDATE ON cont_oc_recepcion_lab FOR EACH ROW SET NEW.oc_id=OLD.oc_id, NEW.linea_id=OLD.linea_id, NEW.cantidad=OLD.cantidad, NEW.clave=OLD.clave, NEW.usuario_id=OLD.usuario_id, NEW.creado_en=OLD.creado_en;
DROP TRIGGER IF EXISTS trg_oc_fact_sin_delete;
CREATE TRIGGER trg_oc_fact_sin_delete BEFORE DELETE ON cont_oc_factura_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el vínculo OC-factura no se borra';
