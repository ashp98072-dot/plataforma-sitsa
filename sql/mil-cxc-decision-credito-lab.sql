-- Solo para el laboratorio sintético; no habilita el control por sí mismo.
CREATE TABLE IF NOT EXISTS cxc_credito_decision_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
 factura_id INT NOT NULL, usuario_id INT NOT NULL, moneda CHAR(3) NOT NULL,
 politica_id BIGINT NULL, politica_version INT NULL,
 limite DECIMAL(14,2) NULL, exposicion DECIMAL(14,2) NOT NULL,
 incremento DECIMAL(14,2) NOT NULL, proyectado DECIMAL(15,2) NOT NULL,
 decision VARCHAR(16) NOT NULL, fecha DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_cxc_credito_decision (empresa_id,entidad_id,cliente_id,factura_id,id)
) ENGINE=InnoDB;
