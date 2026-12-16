-- SOLO laboratorio desechable. Vinculos de cobro a cartera abierta, sin facturas fiscales ficticias.
CREATE TABLE IF NOT EXISTS cxc_abierto_cobro_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, abierto_id BIGINT NOT NULL, cobro_id INT NOT NULL,
 monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cxc_abierto_cobro (empresa_id,entidad_id,cobro_id),
 KEY ix_cxc_abierto_aplicaciones (empresa_id,entidad_id,abierto_id),
 CONSTRAINT fk_cxc_ac_abierto FOREIGN KEY (abierto_id) REFERENCES cxc_abiertos_neutros_lab(id),
 CONSTRAINT fk_cxc_ac_cobro FOREIGN KEY (empresa_id,entidad_id,cobro_id) REFERENCES fact_cobros(empresa_id,entidad_id,id),
 CHECK (monto>0)
) ENGINE=InnoDB;
