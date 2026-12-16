-- Solo laboratorio desechable. Cartera no crea ni modifica documentos fiscales.
CREATE TABLE IF NOT EXISTS cxc_efectos_nota_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL,
 nota_id INT NOT NULL, efecto_id INT NOT NULL, efecto VARCHAR(24) NOT NULL,
 monto DECIMAL(14,2) NOT NULL, creado_por INT NOT NULL,
 creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_cxc_efecto (empresa_id,entidad_id,efecto_id),
 UNIQUE KEY uq_cxc_nota_tipo (empresa_id,entidad_id,nota_id,efecto),
 KEY ix_cxc_efecto_factura (empresa_id,entidad_id,factura_id),
 CONSTRAINT ck_cxc_efecto_monto CHECK(monto>0),
 CONSTRAINT ck_cxc_efecto_tipo CHECK(efecto IN ('APLICAR_NC_CXC','CARGAR_ND_CXC','REVERTIR_NC_CXC','REVERTIR_ND_CXC'))
) ENGINE=InnoDB;
