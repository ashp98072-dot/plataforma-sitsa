-- Solo para instalaciones sintéticas desechables de anticipos CxP; no aplicar a bases reales.
CREATE TABLE cxp_anticipo_devolucion_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, anticipo_id INT NOT NULL,
 fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
 referencia VARCHAR(120) NOT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_cxpad_clave (empresa_id,entidad_id,clave),
 KEY idx_cxpad_anticipo (empresa_id,entidad_id,anticipo_id),
 CONSTRAINT fk_cxpad_anticipo FOREIGN KEY (empresa_id,entidad_id,anticipo_id) REFERENCES cxp_anticipo_lab(empresa_id,entidad_id,id),
 CONSTRAINT fk_cxpad_creador FOREIGN KEY (creado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_cxpad_monto CHECK (monto > 0),
 CONSTRAINT ck_cxpad_moneda CHECK (moneda IN ('GTQ','USD'))
) ENGINE=InnoDB;
