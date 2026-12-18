-- MIL-CONSOL-06 B (E08): compensación CxC/CxP — lado CxP (propietario). SOLO bases desechables de laboratorio.
-- La compensación NO mueve dinero ni crea desembolsos: reduce el saldo de facturas del proveedor contra una cuenta por cobrar del MISMO tercero y su asiento
-- (Proveedores al Debe / Clientes al Haber) lo escribe el motor contable con una regla configurada. Sin regla: se rechaza.
CREATE TABLE IF NOT EXISTS cxp_compensacion_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, cliente_id INT NOT NULL,
 cliente_nit VARCHAR(40) NOT NULL, referencia_cxc VARCHAR(120) NOT NULL,
 fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
 clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL,
 creado_por INT NOT NULL, autorizado_por INT NOT NULL, evento_id INT NULL, evento_reverso_id INT NULL,
 creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(300) NULL,
 UNIQUE KEY uq_cxpcmp_ambito (empresa_id,entidad_id,id),
 UNIQUE KEY uq_cxpcmp_clave (empresa_id,entidad_id,clave),
 CONSTRAINT fk_cxpcmp_proveedor FOREIGN KEY (empresa_id,entidad_id,proveedor_id) REFERENCES cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id),
 CONSTRAINT fk_cxpcmp_creador FOREIGN KEY (creado_por) REFERENCES usuarios(id),
 CONSTRAINT fk_cxpcmp_autorizador FOREIGN KEY (autorizado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_cxpcmp_monto CHECK (monto > 0),
 CONSTRAINT ck_cxpcmp_moneda CHECK (moneda = 'GTQ'),
 CONSTRAINT ck_cxpcmp_independiente CHECK (autorizado_por <> creado_por),
 CONSTRAINT ck_cxpcmp_reverso CHECK ((reversado_en IS NULL AND reversado_por IS NULL AND motivo_reversion IS NULL AND evento_reverso_id IS NULL) OR (reversado_en IS NOT NULL AND reversado_por IS NOT NULL AND motivo_reversion IS NOT NULL AND evento_reverso_id IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_compensacion_aplicacion_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, compensacion_id INT NOT NULL, factura_id INT NOT NULL,
 monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cxpcmpa (empresa_id,entidad_id,compensacion_id,factura_id),
 CONSTRAINT fk_cxpcmpa_comp FOREIGN KEY (empresa_id,entidad_id,compensacion_id) REFERENCES cxp_compensacion_lab(empresa_id,entidad_id,id),
 CONSTRAINT fk_cxpcmpa_factura FOREIGN KEY (empresa_id,entidad_id,factura_id) REFERENCES cxp_facturas(empresa_id,entidad_id,id),
 CONSTRAINT ck_cxpcmpa_monto CHECK (monto > 0)
) ENGINE=InnoDB;
