-- Exclusivamente para bases de laboratorio desechables. No aplicar a datos reales.
-- Requiere mil-cxc-condiciones-lab.sql y su script de idempotencia.
CREATE TABLE cxc_emision_vencimiento_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
 factura_id INT NOT NULL, fecha_emision DATE NOT NULL,
 condicion_id BIGINT NULL, condicion_tipo VARCHAR(10) NULL, condicion_dias INT NULL,
 fecha_vencimiento DATE NULL, procedencia VARCHAR(250) NOT NULL,
 vencimiento_id BIGINT NULL, creado_por INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cxc_emision_factura (empresa_id,entidad_id,factura_id),
 UNIQUE KEY uq_cxc_emision_vencimiento (empresa_id,entidad_id,vencimiento_id)
) ENGINE=InnoDB;
