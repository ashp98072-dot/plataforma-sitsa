-- Exclusivamente laboratorio desechable. No activa política empresarial.
CREATE TABLE cxc_limite_politica_lab (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
 moneda CHAR(3) NOT NULL, version INT NOT NULL, limite DECIMAL(14,2) NOT NULL, accion VARCHAR(10) NOT NULL,
 estado VARCHAR(12) NOT NULL, creado_por INT NOT NULL, solicitado_por INT NULL, aprobado_por INT NULL,
 revocado_por INT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cxc_limite_version (empresa_id,entidad_id,cliente_id,moneda,version),
 CHECK (limite >= 0), CHECK (accion IN ('ADVERTIR','BLOQUEAR')),
 CHECK (estado IN ('BORRADOR','SOLICITADA','APROBADA','REVOCADA'))
) ENGINE=InnoDB;
CREATE TABLE cxc_limite_historial_lab (
 id BIGINT AUTO_INCREMENT PRIMARY KEY, politica_id BIGINT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 estado VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, fecha DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_cxc_limite_historial (empresa_id,entidad_id,politica_id,id),
 CONSTRAINT fk_cxc_limite_historial FOREIGN KEY (politica_id) REFERENCES cxc_limite_politica_lab(id)
) ENGINE=InnoDB;
