-- SOLO laboratorio desechable. No modifica facturas ni asigna plazos por defecto.
CREATE TABLE IF NOT EXISTS cxc_condicion_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 cliente_id INT NOT NULL, tipo VARCHAR(10) NOT NULL, dias INT NULL, procedencia VARCHAR(250) NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_cxc_condicion (empresa_id, entidad_id, cliente_id, id),
 CHECK ((tipo='CONTADO' AND dias IS NULL) OR (tipo='CREDITO' AND dias BETWEEN 1 AND 3650))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_vencimiento_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 factura_id INT NOT NULL, fecha_vencimiento DATE NOT NULL, procedencia VARCHAR(250) NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_cxc_vencimiento (empresa_id, entidad_id, factura_id, id)
) ENGINE=InnoDB;
