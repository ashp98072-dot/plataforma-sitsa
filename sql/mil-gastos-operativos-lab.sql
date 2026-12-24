-- MIL-ACEL-CIERRE-03 P0-C (J06/Q02) y P1-B (Q06, SOLO laboratorio): vínculo CONFIGURABLE de gastos operativos (TMS, Flota, Compras, Reciclaje, Tarimas) con Contabilidad.
-- Configuración por entidad fiscal (tipo de operación, categoría, momento del evento económico, roles contables, centro, autorización, habilitación, vigencia) con historial insert-only.
-- Las operaciones (solicitudes/vales/requerimientos sintéticos) NO generan partidas: solo el hecho económico confirmado y autorizado se contabiliza con el motor existente (cont_eventos/cont_asientos).
CREATE TABLE IF NOT EXISTS cont_gop_config_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, modulo VARCHAR(12) NOT NULL, categoria VARCHAR(40) NOT NULL,
 momento VARCHAR(12) NOT NULL, rol_debe VARCHAR(40) NOT NULL, rol_haber VARCHAR(40) NOT NULL, centro_id INT NULL, requiere_autorizacion TINYINT NOT NULL DEFAULT 1,
 estado VARCHAR(16) NOT NULL DEFAULT 'DESHABILITADA', vigente_desde DATE NULL, vigente_hasta DATE NULL, tipo_evento VARCHAR(40) NOT NULL, version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_gop_config (empresa_id, entidad_id, codigo), UNIQUE KEY uq_gop_config_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_gop_config_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT fk_gop_config_centro FOREIGN KEY (empresa_id, entidad_id, centro_id) REFERENCES cont_centros_costo (empresa_id, entidad_id, id),
 CONSTRAINT ck_gop_modulo CHECK (modulo IN ('TMS','FLOTA','COMPRAS','RECICLAJE','TARIMAS','SINTETICO')), CONSTRAINT ck_gop_momento CHECK (momento IN ('ENTREGA','EJECUCION','LIQUIDACION','RECEPCION')),
 CONSTRAINT ck_gop_estado CHECK (estado IN ('HABILITADA','DESHABILITADA')), CONSTRAINT ck_gop_vigencia CHECK (vigente_desde IS NULL OR vigente_hasta IS NULL OR vigente_desde <= vigente_hasta)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_gop_operacion_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, config_id INT NOT NULL, config_version INT NOT NULL, origen_tipo VARCHAR(20) NOT NULL DEFAULT 'SINTETICO', origen_id INT NULL, origen_clave VARCHAR(90) NULL, tipo_evento VARCHAR(40) NOT NULL, origen_ref VARCHAR(60) NOT NULL, descripcion VARCHAR(200) NOT NULL,
 monto DECIMAL(14,2) NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'SOLICITADA', fecha_evento DATE NULL, solicitado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME(3) NULL,
 evento_confirmado_por INT NULL, factura_cxp_id INT NULL, evento_id INT NULL, asiento_id INT NULL, reverso_evento_id INT NULL, clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_gop_oper_clave (empresa_id, entidad_id, clave), UNIQUE KEY uq_gop_oper_origen (empresa_id, origen_clave),
 CONSTRAINT fk_gop_oper_config FOREIGN KEY (empresa_id, entidad_id, config_id) REFERENCES cont_gop_config_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_gop_oper_estado CHECK (estado IN ('SOLICITADA','AUTORIZADA','EVENTO_CONFIRMADO','CONTABILIZADA','REVERSADA','RECHAZADA')), CONSTRAINT ck_gop_oper_monto CHECK (monto > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_gop_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, ref_tipo VARCHAR(10) NOT NULL, ref_id INT NOT NULL, accion VARCHAR(24) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1500) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_gop_hist (empresa_id, entidad_id, ref_tipo, ref_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_gop_config_sin_delete;
CREATE TRIGGER trg_gop_config_sin_delete BEFORE DELETE ON cont_gop_config_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una configuración no se borra: se deshabilita';
DROP TRIGGER IF EXISTS trg_gop_oper_sin_delete;
CREATE TRIGGER trg_gop_oper_sin_delete BEFORE DELETE ON cont_gop_operacion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una operación no se borra';
DROP TRIGGER IF EXISTS trg_gop_hist_sin_update;
CREATE TRIGGER trg_gop_hist_sin_update BEFORE UPDATE ON cont_gop_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
DROP TRIGGER IF EXISTS trg_gop_hist_sin_delete;
CREATE TRIGGER trg_gop_hist_sin_delete BEFORE DELETE ON cont_gop_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
-- MIL-ACEL-CIERRE-05 P0-A: pertenencia del documento de origen a la entidad fiscal (asociación explícita, autorizada y persistida; distribución acreditada) y evidencia de ejecución.
CREATE TABLE IF NOT EXISTS cont_gop_origen_entidad_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, origen_tipo VARCHAR(20) NOT NULL, origen_id INT NOT NULL, monto_asignado DECIMAL(14,2) NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'PROPUESTA', propuesto_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME(3) NULL, motivo VARCHAR(300) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_gop_origen_ent (empresa_id, origen_tipo, origen_id, entidad_id), KEY ix_gop_origen (empresa_id, origen_tipo, origen_id),
 CONSTRAINT fk_gop_origen_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_gop_origen_estado CHECK (estado IN ('PROPUESTA','AUTORIZADA','RECHAZADA','REVOCADA')), CONSTRAINT ck_gop_origen_monto CHECK (monto_asignado IS NULL OR monto_asignado > 0)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_gop_origen_sin_delete;
CREATE TRIGGER trg_gop_origen_sin_delete BEFORE DELETE ON cont_gop_origen_entidad_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una asociación de origen no se borra: se revoca';
CREATE TABLE IF NOT EXISTS cont_gop_evidencia_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, operacion_id INT NOT NULL, tipo VARCHAR(12) NOT NULL, referencia VARCHAR(120) NOT NULL, registrado_por INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE KEY uq_gop_evidencia (empresa_id, entidad_id, operacion_id, tipo),
 CONSTRAINT fk_gop_evidencia_op FOREIGN KEY (operacion_id) REFERENCES cont_gop_operacion_lab (id),
 CONSTRAINT ck_gop_evidencia_tipo CHECK (tipo IN ('ENTREGA','EJECUCION','LIQUIDACION','RECEPCION'))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_gop_evidencia_sin_update;
CREATE TRIGGER trg_gop_evidencia_sin_update BEFORE UPDATE ON cont_gop_evidencia_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la evidencia es insert-only';
DROP TRIGGER IF EXISTS trg_gop_evidencia_sin_delete;
CREATE TRIGGER trg_gop_evidencia_sin_delete BEFORE DELETE ON cont_gop_evidencia_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la evidencia es insert-only';
ALTER TABLE cont_gop_operacion_lab ADD COLUMN IF NOT EXISTS asociacion_id INT NULL;

-- MIL-ACEL-CIERRE-06 P0-C: la evidencia de ejecución es un DOCUMENTO ECONÓMICO verificable (tipo + id + importe); un mismo documento no evidencia dos operaciones vigentes (el control está en el escritor, bajo bloqueo del documento).
ALTER TABLE cont_gop_evidencia_lab ADD COLUMN IF NOT EXISTS doc_tipo VARCHAR(16) NULL;
ALTER TABLE cont_gop_evidencia_lab ADD COLUMN IF NOT EXISTS doc_id INT NULL;
ALTER TABLE cont_gop_evidencia_lab ADD COLUMN IF NOT EXISTS doc_importe DECIMAL(14,2) NULL;
ALTER TABLE cont_gop_evidencia_lab ADD INDEX IF NOT EXISTS ix_gop_evid_doc (empresa_id, doc_tipo, doc_id);

