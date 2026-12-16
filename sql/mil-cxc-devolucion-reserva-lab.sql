-- ÚNICAMENTE laboratorio desechable. No ejecuta movimientos bancarios.
CREATE TABLE fact_anticipo_devolucion_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 cliente_id INT NOT NULL, anticipo_id INT NOT NULL, fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL,
 moneda CHAR(3) NOT NULL, referencia VARCHAR(120) NOT NULL, cuenta_bancaria_id INT NOT NULL,
 clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, disponible_previo DECIMAL(14,2) NOT NULL,
 estado VARCHAR(16) NOT NULL DEFAULT 'RESERVADA', version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cxc_devolucion_clave (empresa_id,entidad_id,clave),
 KEY ix_cxc_devolucion_anticipo (empresa_id,entidad_id,anticipo_id,estado),
 CHECK (monto>0), CHECK (estado IN ('RESERVADA','CANCELADA','EMITIDA','LIQUIDADA','REVERTIDA'))
) ENGINE=InnoDB;
CREATE TABLE fact_anticipo_devolucion_historial_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 devolucion_id BIGINT NOT NULL, version INT NOT NULL, estado VARCHAR(16) NOT NULL,
 usuario_id INT NOT NULL, motivo VARCHAR(500) NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cxc_devolucion_version (empresa_id,entidad_id,devolucion_id,version)
) ENGINE=InnoDB;
