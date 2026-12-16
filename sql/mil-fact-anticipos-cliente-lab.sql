-- MIL-CONSOL-01 C — Anticipos de CLIENTE (laboratorio). SOLO bases desechables; no aplicar a bases reales.
-- Motivo: fact_anticipo_lab y fact_anticipo_aplicacion_lab las usan los escritores de Facturación (anticipos-lab.ts, aplicaciones-anticipo-lab.ts)
-- y los SQL de CxC (mil-cxc-abierto-anticipo-lab.sql, mil-cxc-devolucion-reserva-lab.sql), pero ninguna línea tenía un DDL instalable (solo fixtures de prueba).
-- Columnas = las que leen/escriben los escritores existentes. Sin datos. Después de schema.sql y de las migraciones FACT.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS fact_anticipo_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
  fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, referencia VARCHAR(120) NULL,
  clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL, moneda CHAR(3) NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_factant_clave (empresa_id, entidad_id, clave),
  KEY idx_factant_cliente (empresa_id, cliente_id),
  CONSTRAINT fk_factant_cliente FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  CONSTRAINT fk_factant_usuario FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_factant_monto CHECK (monto > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS fact_anticipo_aplicacion_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
  anticipo_id INT NOT NULL, factura_id INT NOT NULL,
  fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
  clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL,
  reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_factantap_clave (empresa_id, entidad_id, clave),
  KEY idx_factantap_anticipo (anticipo_id), KEY idx_factantap_factura (factura_id),
  CONSTRAINT fk_factantap_anticipo FOREIGN KEY (anticipo_id) REFERENCES fact_anticipo_lab(id),
  CONSTRAINT fk_factantap_factura FOREIGN KEY (factura_id) REFERENCES fact_facturas(id),
  CONSTRAINT fk_factantap_usuario FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_factantap_monto CHECK (monto > 0),
  CONSTRAINT ck_factantap_reversion CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
