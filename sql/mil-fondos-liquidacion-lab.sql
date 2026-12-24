-- MIL-ACEL-CIERRE-05 P0-B (J02/J03, SOLO laboratorio): fondos, viáticos y liquidaciones integrados con Tesorería (entrega), anticipo pendiente de liquidar, respaldo, devolución del sobrante,
-- reintegro autorizado por diferencia, Contabilidad y Mayor. Las ALTERNATIVAS de contabilización (ANTICIPO / GASTO_DIRECTO) son SINTÉTICAS y quedan pendientes de aprobación de Contabilidad.
ALTER TABLE tes_desembolso_origen_lab DROP CONSTRAINT IF EXISTS ck_tesdo_origen;
ALTER TABLE tes_desembolso_origen_lab ADD CONSTRAINT ck_tesdo_origen CHECK (origen_tipo IN ('CXC_DEVOLUCION_ANTICIPO','FDL_ENTREGA_ANTICIPO','FDL_ENTREGA_GASTO','FDL_REINTEGRO_PAGO'));
CREATE TABLE IF NOT EXISTS cont_fdl_config_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, alternativa VARCHAR(16) NOT NULL, estado VARCHAR(16) NOT NULL DEFAULT 'DESHABILITADA', version INT NOT NULL DEFAULT 1,
 habilitado_por INT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_fdl_config (empresa_id, entidad_id),
 CONSTRAINT fk_fdl_config_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_fdl_alt CHECK (alternativa IN ('ANTICIPO','GASTO_DIRECTO')), CONSTRAINT ck_fdl_cfg_estado CHECK (estado IN ('HABILITADA','DESHABILITADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_fdl_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, solicitud_id INT NOT NULL, alternativa VARCHAR(16) NOT NULL, config_version INT NOT NULL,
 monto_entregado DECIMAL(14,2) NOT NULL, estado VARCHAR(30) NOT NULL DEFAULT 'ENTREGA_SOLICITADA', origen_tes VARCHAR(30) NOT NULL, cuenta_bancaria_id INT NOT NULL, referencia VARCHAR(120) NOT NULL,
 comprobado DECIMAL(14,2) NULL, devuelto DECIMAL(14,2) NULL, reintegro DECIMAL(14,2) NULL, devolucion_ref VARCHAR(120) NULL,
 entrega_asiento_id INT NULL, liq_evento_id INT NULL, dev_evento_id INT NULL, reint_evento_id INT NULL, reint_autorizado_por INT NULL,
 solicitado_por INT NOT NULL, entrega_autorizada_por INT NULL, liquidado_por INT NULL, clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_fdl_solicitud (empresa_id, solicitud_id), UNIQUE KEY uq_fdl_clave (empresa_id, entidad_id, clave),
 CONSTRAINT fk_fdl_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_fdl_monto CHECK (monto_entregado > 0),
 CONSTRAINT ck_fdl_estado CHECK (estado IN ('ENTREGA_SOLICITADA','ENTREGADO','LIQUIDADO_PENDIENTE_REINTEGRO','LIQUIDADO','LIQUIDACION_REVERSADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_fdl_respaldo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fdl_id INT NOT NULL, referencia VARCHAR(80) NOT NULL, descripcion VARCHAR(200) NOT NULL, monto DECIMAL(14,2) NOT NULL,
 registrado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE KEY uq_fdl_respaldo (fdl_id, referencia),
 CONSTRAINT fk_fdl_respaldo FOREIGN KEY (fdl_id) REFERENCES cont_fdl_lab (id), CONSTRAINT ck_fdl_respaldo_monto CHECK (monto > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_fdl_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, ref_tipo VARCHAR(10) NOT NULL, ref_id INT NOT NULL, accion VARCHAR(30) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1500) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_fdl_hist (empresa_id, entidad_id, ref_tipo, ref_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_fdl_sin_delete;
CREATE TRIGGER trg_fdl_sin_delete BEFORE DELETE ON cont_fdl_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un fondo no se borra';
DROP TRIGGER IF EXISTS trg_fdl_respaldo_sin_update;
CREATE TRIGGER trg_fdl_respaldo_sin_update BEFORE UPDATE ON cont_fdl_respaldo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el respaldo es insert-only';
DROP TRIGGER IF EXISTS trg_fdl_respaldo_sin_delete;
CREATE TRIGGER trg_fdl_respaldo_sin_delete BEFORE DELETE ON cont_fdl_respaldo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el respaldo es insert-only';
DROP TRIGGER IF EXISTS trg_fdl_hist_sin_update;
CREATE TRIGGER trg_fdl_hist_sin_update BEFORE UPDATE ON cont_fdl_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
DROP TRIGGER IF EXISTS trg_fdl_hist_sin_delete;
CREATE TRIGGER trg_fdl_hist_sin_delete BEFORE DELETE ON cont_fdl_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';

-- MIL-ACEL-CIERRE-06 P0-A: la devolución del sobrante es un INGRESO de Tesorería (puerto propietario tes_ingresos_lab) con cuenta bancaria acreditada y referencia bancaria.
ALTER TABLE tes_ingresos_lab DROP CONSTRAINT IF EXISTS ck_tesing_origen;
ALTER TABLE tes_ingresos_lab ADD CONSTRAINT ck_tesing_origen CHECK (origen_tipo IN ('CXP_DEVOLUCION_ANTICIPO','CXC_COBRO','CXC_ANTICIPO_CLIENTE','FDL_DEVOLUCION_ANTICIPO','FDL_DEVOLUCION_GASTO'));
ALTER TABLE cont_fdl_lab ADD COLUMN IF NOT EXISTS dev_ingreso_id INT NULL;
ALTER TABLE cont_fdl_lab ADD COLUMN IF NOT EXISTS dev_cuenta_bancaria_id INT NULL;
ALTER TABLE cont_fdl_lab ADD COLUMN IF NOT EXISTS reint_desembolso_id INT NULL;
ALTER TABLE cont_fdl_lab ADD COLUMN IF NOT EXISTS reint_pago_asiento_id INT NULL;
ALTER TABLE cont_fdl_lab ADD COLUMN IF NOT EXISTS reint_pago_solicitado_por INT NULL;
