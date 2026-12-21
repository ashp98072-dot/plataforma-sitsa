-- E08 CxC: instalacion exclusiva en bases desechables de laboratorio.
-- Requiere sql/mil-cxp-compensacion-lab.sql y las claves compuestas de fact_facturas.
CREATE TABLE IF NOT EXISTS cxc_compensacion_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, compensacion_id INT NOT NULL,
 huella_cxc CHAR(64) NOT NULL,
 PRIMARY KEY (empresa_id, entidad_id, compensacion_id),
 CONSTRAINT fk_cxc_comp_cxp FOREIGN KEY (empresa_id, entidad_id, compensacion_id)
   REFERENCES cxp_compensacion_lab (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_compensacion_aplicacion_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, compensacion_id INT NOT NULL,
 factura_id INT NOT NULL, moneda CHAR(3) NOT NULL, monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cxc_comp_factura (empresa_id, entidad_id, compensacion_id, factura_id),
 KEY ix_cxc_comp_saldo (empresa_id, entidad_id, factura_id, moneda),
 CONSTRAINT fk_cxc_comp_aplicacion FOREIGN KEY (empresa_id, entidad_id, compensacion_id)
   REFERENCES cxc_compensacion_lab (empresa_id, entidad_id, compensacion_id),
 CONSTRAINT fk_cxc_comp_factura FOREIGN KEY (empresa_id, entidad_id, factura_id)
   REFERENCES fact_facturas (empresa_id, entidad_id, id),
 CONSTRAINT ck_cxc_comp_monto CHECK (monto > 0),
 CONSTRAINT ck_cxc_comp_moneda CHECK (moneda = 'GTQ')
) ENGINE=InnoDB;
