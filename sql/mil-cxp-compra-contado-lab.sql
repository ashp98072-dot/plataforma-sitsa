-- MIL-ACEL-CIERRE-01 P0-D (C05, SOLO laboratorio): compra al CONTADO configurable sobre los escritores existentes de Compras/CxP/Tesorería/motor contable (sin escritor paralelo).
-- La configuración (método y cuenta bancaria autorizada) es SINTÉTICA, la activa OTRA persona y solo una está vigente por entidad. Los importes y asientos los produce Tesorería/CxP; esta tabla solo ordena el flujo.
CREATE TABLE IF NOT EXISTS cxp_contado_config_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, version INT NOT NULL DEFAULT 1,
 metodo VARCHAR(14) NOT NULL, cuenta_bancaria_id INT NOT NULL, monto_maximo DECIMAL(14,2) NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'PROPUESTA', sintetica TINYINT(1) NOT NULL DEFAULT 1, motivo VARCHAR(300) NULL,
 creado_por INT NOT NULL, autorizado_por INT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), activado_en DATETIME(3) NULL,
 vigente_unico TINYINT GENERATED ALWAYS AS (IF(estado = 'VIGENTE', 1, NULL)) VIRTUAL,
 UNIQUE KEY uq_contado_config_vigente (empresa_id, entidad_id, vigente_unico), UNIQUE KEY uq_contado_config_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_contado_config_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT fk_contado_config_banco FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias (empresa_id, entidad_id, id),
 CONSTRAINT ck_contado_config_metodo CHECK (metodo IN ('TRANSFERENCIA')), CONSTRAINT ck_contado_config_estado CHECK (estado IN ('PROPUESTA','VIGENTE','REVOCADA')),
 CONSTRAINT ck_contado_config_sintetica CHECK (sintetica = 1), CONSTRAINT ck_contado_config_independiente CHECK (autorizado_por IS NULL OR autorizado_por <> creado_por)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_contado_op_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NULL, modo VARCHAR(20) NOT NULL DEFAULT 'FACTURA_EXISTENTE', datos_factura JSON NULL, config_id INT NOT NULL, config_version INT NOT NULL,
 desembolso_id INT NOT NULL, monto DECIMAL(14,2) NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'PREPARADA', clave VARCHAR(80) NOT NULL, pago_id INT NULL, version INT NOT NULL DEFAULT 1,
 preparado_por INT NOT NULL, autorizado_por INT NULL, ejecutado_por INT NULL, revertido_por INT NULL, motivo_reverso VARCHAR(300) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_contado_op_factura (empresa_id, entidad_id, factura_id), UNIQUE KEY uq_contado_op_clave (empresa_id, entidad_id, clave), UNIQUE KEY uq_contado_op_desembolso (empresa_id, entidad_id, desembolso_id),
 CONSTRAINT fk_contado_op_config FOREIGN KEY (empresa_id, entidad_id, config_id) REFERENCES cxp_contado_config_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_contado_op_estado CHECK (estado IN ('PREPARADA','AUTORIZADA','EJECUTADA','REVERTIDA')),
 CONSTRAINT ck_contado_op_modo CHECK ((modo = 'FACTURA_EXISTENTE' AND factura_id IS NOT NULL) OR (modo = 'FACTURA_NUEVA' AND datos_factura IS NOT NULL AND (factura_id IS NULL OR estado IN ('EJECUTADA','REVERTIDA'))))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cxp_contado_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, objeto VARCHAR(8) NOT NULL, objeto_id INT NOT NULL, accion VARCHAR(14) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(600) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_contado_hist (empresa_id, entidad_id, objeto, objeto_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_contado_config_sin_delete;
CREATE TRIGGER trg_contado_config_sin_delete BEFORE DELETE ON cxp_contado_config_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una configuración de contado no se borra: se revoca';
DROP TRIGGER IF EXISTS trg_contado_op_sin_delete;
CREATE TRIGGER trg_contado_op_sin_delete BEFORE DELETE ON cxp_contado_op_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una operación de contado no se borra';
DROP TRIGGER IF EXISTS trg_contado_hist_sin_update;
CREATE TRIGGER trg_contado_hist_sin_update BEFORE UPDATE ON cxp_contado_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de contado es insert-only';
DROP TRIGGER IF EXISTS trg_contado_hist_sin_delete;
CREATE TRIGGER trg_contado_hist_sin_delete BEFORE DELETE ON cxp_contado_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de contado es insert-only';
