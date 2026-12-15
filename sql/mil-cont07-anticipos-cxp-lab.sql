-- Exclusivamente para la base sintética mil06_sintetico; no ejecutar en producción.
CREATE TABLE cxp_anticipo_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL,
 fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
 referencia VARCHAR(120) NOT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_cxpal_ambito (empresa_id,entidad_id,id),
 UNIQUE KEY uq_cxpal_clave (empresa_id,entidad_id,clave),
 CONSTRAINT fk_cxpal_proveedor FOREIGN KEY (empresa_id,entidad_id,proveedor_id) REFERENCES cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id),
 CONSTRAINT fk_cxpal_usuario FOREIGN KEY (creado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_cxpal_monto CHECK (monto > 0),
 CONSTRAINT ck_cxpal_moneda CHECK (moneda IN ('GTQ','USD'))
) ENGINE=InnoDB;
CREATE TABLE cxp_factura_moneda_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL,
 moneda CHAR(3) NOT NULL, creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (empresa_id,entidad_id,factura_id),
 CONSTRAINT fk_cxpfml_factura FOREIGN KEY (empresa_id,entidad_id,factura_id) REFERENCES cxp_facturas(empresa_id,entidad_id,id),
 CONSTRAINT fk_cxpfml_usuario FOREIGN KEY (creado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_cxpfml_moneda CHECK (moneda IN ('GTQ','USD'))
) ENGINE=InnoDB;
CREATE TABLE cxp_anticipo_aplicacion_lab (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, anticipo_id INT NOT NULL, factura_id INT NOT NULL,
 fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
 clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL,
 creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, reversado_por INT NULL,
 reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL,
 UNIQUE KEY uq_cxpaal_clave (empresa_id,entidad_id,clave),
 KEY idx_cxpaal_factura (empresa_id,entidad_id,factura_id),
 KEY idx_cxpaal_anticipo (empresa_id,entidad_id,anticipo_id),
 CONSTRAINT fk_cxpaal_anticipo FOREIGN KEY (empresa_id,entidad_id,anticipo_id) REFERENCES cxp_anticipo_lab(empresa_id,entidad_id,id),
 CONSTRAINT fk_cxpaal_factura FOREIGN KEY (empresa_id,entidad_id,factura_id) REFERENCES cxp_facturas(empresa_id,entidad_id,id),
 CONSTRAINT fk_cxpaal_creador FOREIGN KEY (creado_por) REFERENCES usuarios(id),
 CONSTRAINT fk_cxpaal_reversor FOREIGN KEY (reversado_por) REFERENCES usuarios(id),
 CONSTRAINT ck_cxpaal_monto CHECK (monto > 0),
 CONSTRAINT ck_cxpaal_moneda CHECK (moneda IN ('GTQ','USD')),
 CONSTRAINT ck_cxpaal_reversion CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_reversion)) >= 3))
) ENGINE=InnoDB;
-- 2) Nota de crédito del proveedor: REDUCE la factura vinculada (decisión #6, alternativa A). No es un pago ni un anticipo: no mueve dinero.
CREATE TABLE cxp_nota_credito_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, factura_id INT NOT NULL,
  fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
  serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL, serie_norm VARCHAR(100) NOT NULL, numero_norm VARCHAR(100) NOT NULL,
  motivo VARCHAR(500) NOT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL,
  UNIQUE KEY uq_cxpnc_clave (empresa_id, entidad_id, clave),
  UNIQUE KEY uq_cxpnc_doc (empresa_id, entidad_id, proveedor_id, serie_norm, numero_norm),
  KEY ix_cxpnc_factura (empresa_id, entidad_id, factura_id),
  CONSTRAINT fk_cxpnc_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES cxp_facturas(empresa_id, entidad_id, id),
  CONSTRAINT ck_cxpnc_monto CHECK (monto > 0),
  CONSTRAINT ck_cxpnc_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_cxpnc_reversion CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL))
) ENGINE=InnoDB;
