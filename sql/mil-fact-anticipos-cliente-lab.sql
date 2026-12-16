-- MIL-CONSOL-01 C — Anticipos de CLIENTE (laboratorio). SOLO bases desechables; no aplicar a bases reales.
-- Transcripción FIEL del DDL de scripts/ci/mil-cont06/migrar-anticipos-cxc-lab.mjs (que solo corre en el laboratorio local de Windows) más las llaves únicas
-- que exigen los escritores/pruebas de Codex (uq_anticipo_ambito_lab). Antes no existía un DDL instalable en el repositorio para estas dos tablas, aunque las usan
-- Facturación (anticipos-lab.ts, aplicaciones-anticipo-lab.ts) y los SQL de CxC. Idempotente. Sin datos. Requiere schema.sql y las migraciones FACT.
SET NAMES utf8mb4;
ALTER TABLE clientes ADD UNIQUE KEY IF NOT EXISTS uq_cliente_empresa_lab (empresa_id, id);
ALTER TABLE fact_facturas ADD UNIQUE KEY IF NOT EXISTS uq_factura_ambito_anticipo_lab (empresa_id, entidad_id, id, cliente_id);
CREATE TABLE IF NOT EXISTS fact_anticipo_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
  fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, referencia VARCHAR(120) NOT NULL,
  clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, moneda CHAR(3) NULL,
  UNIQUE KEY uq_anticipo_clave (empresa_id, entidad_id, clave), KEY idx_anticipo_cliente (empresa_id, entidad_id, cliente_id),
  UNIQUE KEY uq_anticipo_referencia (empresa_id, entidad_id, cliente_id, referencia),
  UNIQUE KEY uq_anticipo_ambito_lab (empresa_id, entidad_id, id, cliente_id),
  CONSTRAINT ck_anticipo_monto CHECK (monto > 0),
  CONSTRAINT fk_anticipo_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id),
  CONSTRAINT fk_anticipo_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_anticipo_cliente_lab FOREIGN KEY (empresa_id, cliente_id) REFERENCES clientes(empresa_id, id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_anticipo_aplicacion_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
  anticipo_id INT NOT NULL, factura_id INT NOT NULL, fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
  clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL,
  UNIQUE KEY uq_aplicacion_clave (empresa_id, entidad_id, clave),
  CONSTRAINT ck_aplicacion_monto CHECK (monto > 0),
  CONSTRAINT ck_aplicacion_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_aplicacion_reversion CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL)),
  CONSTRAINT fk_aplicacion_anticipo FOREIGN KEY (empresa_id, entidad_id, anticipo_id, cliente_id) REFERENCES fact_anticipo_lab(empresa_id, entidad_id, id, cliente_id),
  CONSTRAINT fk_aplicacion_factura FOREIGN KEY (empresa_id, entidad_id, factura_id, cliente_id) REFERENCES fact_facturas(empresa_id, entidad_id, id, cliente_id),
  CONSTRAINT fk_aplicacion_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_aplicacion_reversor FOREIGN KEY (reversado_por) REFERENCES usuarios(id)
) ENGINE=InnoDB;
