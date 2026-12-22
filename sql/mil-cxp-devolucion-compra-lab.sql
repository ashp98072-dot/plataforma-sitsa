-- MIL-CONSOL-12 (C06, SOLO laboratorio): devoluciones de compra con reglas SINTÉTICAS explícitas.
--  1) El detalle de la compra (líneas con cantidad y total) lo DECLARA una persona con gestión sobre una factura de CxP; debe sumar exactamente el total del documento. Insert-only.
--  2) Una devolución cita líneas del detalle y cantidades; cantidad y monto disponibles = declarado − devoluciones no reversadas. Monto = prorrata de la línea; la última unidad toma el resto exacto.
--  3) El efecto financiero NO es de esta tabla: se acredita con la nota de crédito del proveedor (escritor dueño: cxp_nota_credito_lab + CXP_NOTA_CREDITO_DIRECTA) y a lo sumo una vez por devolución.
CREATE TABLE IF NOT EXISTS cxp_compra_detalle_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL, linea INT NOT NULL,
 descripcion VARCHAR(200) NOT NULL, cantidad DECIMAL(14,3) NOT NULL, total DECIMAL(14,2) NOT NULL,
 huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cxp_cdet_linea (empresa_id, entidad_id, factura_id, linea),
 CONSTRAINT fk_cxp_cdet_fact FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES cxp_facturas (empresa_id, entidad_id, id),
 CONSTRAINT ck_cxp_cdet_cant CHECK (cantidad > 0), CONSTRAINT ck_cxp_cdet_total CHECK (total > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_devolucion_compra_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL, proveedor_id INT NOT NULL,
 fecha DATE NOT NULL, total DECIMAL(14,2) NOT NULL, motivo VARCHAR(300) NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA', nota_credito_id INT NULL,
 clave VARCHAR(80) NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 rev_fecha DATE NULL, rev_motivo VARCHAR(300) NULL, rev_por INT NULL, rev_autorizado_por INT NULL, rev_en DATETIME(3) NULL,
 UNIQUE KEY uq_cxp_dev_clave (empresa_id, entidad_id, clave),
 UNIQUE KEY uq_cxp_dev_nota (empresa_id, entidad_id, nota_credito_id),
 KEY ix_cxp_dev_factura (empresa_id, entidad_id, factura_id, estado),
 CONSTRAINT fk_cxp_dev_fact FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES cxp_facturas (empresa_id, entidad_id, id),
 CONSTRAINT ck_cxp_dev_estado CHECK (estado IN ('ACTIVA','REVERSANDO','REVERSADA')), CONSTRAINT ck_cxp_dev_total CHECK (total > 0),
 CONSTRAINT ck_cxp_dev_indep CHECK (rev_autorizado_por IS NULL OR rev_autorizado_por <> rev_por)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_devolucion_compra_linea_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 devolucion_id INT NOT NULL, detalle_id INT NOT NULL, cantidad DECIMAL(14,3) NOT NULL, monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cxp_devl (devolucion_id, detalle_id),
 CONSTRAINT fk_cxp_devl_dev FOREIGN KEY (devolucion_id) REFERENCES cxp_devolucion_compra_lab (id),
 CONSTRAINT fk_cxp_devl_det FOREIGN KEY (detalle_id) REFERENCES cxp_compra_detalle_lab (id),
 CONSTRAINT ck_cxp_devl_cant CHECK (cantidad > 0), CONSTRAINT ck_cxp_devl_monto CHECK (monto > 0)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cxp_cdet_sin_update;
CREATE TRIGGER trg_cxp_cdet_sin_update BEFORE UPDATE ON cxp_compra_detalle_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cxp_compra_detalle_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_cxp_cdet_sin_delete;
CREATE TRIGGER trg_cxp_cdet_sin_delete BEFORE DELETE ON cxp_compra_detalle_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cxp_compra_detalle_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_cxp_dev_sin_delete;
CREATE TRIGGER trg_cxp_dev_sin_delete BEFORE DELETE ON cxp_devolucion_compra_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cxp_devolucion_compra_lab no se borra';
DROP TRIGGER IF EXISTS trg_cxp_devl_sin_update;
CREATE TRIGGER trg_cxp_devl_sin_update BEFORE UPDATE ON cxp_devolucion_compra_linea_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cxp_devolucion_compra_linea_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_cxp_devl_sin_delete;
CREATE TRIGGER trg_cxp_devl_sin_delete BEFORE DELETE ON cxp_devolucion_compra_linea_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cxp_devolucion_compra_linea_lab es de solo inserción';
