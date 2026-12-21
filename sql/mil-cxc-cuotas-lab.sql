-- Solo laboratorio. Repetible; no sustituye una migración de producción.
CREATE TABLE IF NOT EXISTS cxc_plan_cuotas_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 factura_id INT NOT NULL, politica VARCHAR(20) NOT NULL, total DECIMAL(14,2) NOT NULL,
 clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_por INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_plan_factura (empresa_id,entidad_id,factura_id), UNIQUE KEY uq_plan_clave (empresa_id,entidad_id,clave),
 UNIQUE KEY uq_plan_ambito (empresa_id,entidad_id,id),
 CONSTRAINT fk_plan_factura_lab FOREIGN KEY (empresa_id,entidad_id,factura_id) REFERENCES fact_facturas(empresa_id,entidad_id,id),
 CHECK (total>0), CHECK (politica IN ('VENCIMIENTO','ORDEN_INDICADO'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_cuota_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 plan_id BIGINT NOT NULL, numero INT NOT NULL, vencimiento DATE NOT NULL, monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cuota_numero (plan_id,numero), UNIQUE KEY uq_cuota_ambito (empresa_id,entidad_id,id),
 CONSTRAINT fk_cuota_plan_lab FOREIGN KEY (empresa_id,entidad_id,plan_id) REFERENCES cxc_plan_cuotas_lab(empresa_id,entidad_id,id),
 CHECK (numero>0), CHECK (monto>0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_cuota_aplicacion_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 cuota_id BIGINT NOT NULL, cobro_id INT NOT NULL, monto DECIMAL(14,2) NOT NULL,
 UNIQUE KEY uq_cuota_cobro (cuota_id,cobro_id), KEY ix_cuota_aplicacion_cobro (empresa_id,entidad_id,cobro_id),
 CONSTRAINT fk_cuota_aplicacion_lab FOREIGN KEY (empresa_id,entidad_id,cuota_id) REFERENCES cxc_cuota_lab(empresa_id,entidad_id,id),
 CONSTRAINT fk_cuota_cobro_lab FOREIGN KEY (empresa_id,entidad_id,cobro_id) REFERENCES fact_cobros(empresa_id,entidad_id,id),
 CHECK (monto>0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxc_cuota_historial_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 plan_id BIGINT NOT NULL, accion VARCHAR(12) NOT NULL, cobro_id INT NULL, usuario_id INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 CONSTRAINT fk_cuota_historial_plan_lab FOREIGN KEY (empresa_id,entidad_id,plan_id) REFERENCES cxc_plan_cuotas_lab(empresa_id,entidad_id,id),
 CHECK (accion IN ('CREAR','APLICAR','REVERSAR'))
) ENGINE=InnoDB;
