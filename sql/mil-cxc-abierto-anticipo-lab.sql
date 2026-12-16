-- SOLO laboratorio desechable. Aplicaciones a documentos migrados.
CREATE TABLE IF NOT EXISTS cxc_abierto_anticipo_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
 anticipo_id INT NOT NULL, abierto_id BIGINT NOT NULL, fecha DATE NOT NULL,
 monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL,
 clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL,
 UNIQUE KEY uq_cxc_ant_mig_clave (empresa_id,entidad_id,clave),
 KEY ix_cxc_ant_mig_anticipo (empresa_id,entidad_id,anticipo_id),
 KEY ix_cxc_ant_mig_abierto (empresa_id,entidad_id,abierto_id),
 CONSTRAINT fk_cxc_ant_mig_abierto FOREIGN KEY (abierto_id) REFERENCES cxc_abiertos_neutros_lab(id),
 CONSTRAINT fk_cxc_ant_mig_anticipo FOREIGN KEY (anticipo_id) REFERENCES fact_anticipo_lab(id),
 CHECK (monto>0),
 CHECK ((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL))
) ENGINE=InnoDB;
