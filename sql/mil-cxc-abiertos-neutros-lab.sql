-- SOLO laboratorio: cartera preparada de apertura, sin documento fiscal ni asiento.
CREATE TABLE IF NOT EXISTS cxc_abiertos_neutros_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
 cliente_codigo VARCHAR(40) NOT NULL, documento VARCHAR(120) NOT NULL,
 fecha DATE NOT NULL, vencimiento DATE NOT NULL, saldo DECIMAL(14,2) NOT NULL,
 moneda CHAR(3) NOT NULL, identidad_migracion VARCHAR(100) NOT NULL,
 huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'VIGENTE', creado_por INT NOT NULL,
 creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, reversado_por INT NULL,
 reversado_en DATETIME NULL, motivo_reversion VARCHAR(300) NULL,
 UNIQUE KEY uq_cxc_abierto_identidad (empresa_id,entidad_id,identidad_migracion),
 UNIQUE KEY uq_cxc_abierto_documento (empresa_id,entidad_id,cliente_id,documento),
 KEY ix_cxc_abierto_cliente (empresa_id,entidad_id,cliente_id),
 CHECK(saldo>0), CHECK(moneda='GTQ'),
 CHECK((estado='VIGENTE' AND reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (estado='REVERTIDO' AND reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL))
) ENGINE=InnoDB;
