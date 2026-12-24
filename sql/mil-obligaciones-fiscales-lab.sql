-- MIL-ACEL-CIERRE-03 P1-C (O06, SOLO laboratorio): expediente administrativo de obligaciones fiscales por entidad. NO inventa calendarios, tasas ni reglas; la fecha de vencimiento la captura el usuario.
-- No presenta nada ante la SAT, no paga y no contabiliza: solo controla período, responsable, soportes, evidencia de revisión, referencias de presentación/pago, historial y consultas pendientes.
CREATE TABLE IF NOT EXISTS cont_obl_tipo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(80) NOT NULL, activo TINYINT NOT NULL DEFAULT 1, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_obl_tipo (empresa_id, entidad_id, codigo), UNIQUE KEY uq_obl_tipo_ambito (empresa_id, entidad_id, id), CONSTRAINT fk_obl_tipo_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_obl_tipo CHECK (activo IN (0,1))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_obl_expediente_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo_id INT NOT NULL, periodo VARCHAR(7) NOT NULL, responsable_id INT NOT NULL, fecha_vencimiento DATE NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'PENDIENTE', ref_presentacion VARCHAR(80) NULL, ref_pago VARCHAR(80) NULL, consulta_pendiente VARCHAR(500) NULL, version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_obl_exp (empresa_id, entidad_id, tipo_id, periodo), UNIQUE KEY uq_obl_exp_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_obl_exp_tipo FOREIGN KEY (empresa_id, entidad_id, tipo_id) REFERENCES cont_obl_tipo_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_obl_exp CHECK (estado IN ('PENDIENTE','EN_REVISION','PRESENTADA','PAGADA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_obl_doc_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, expediente_id INT NOT NULL, clase VARCHAR(12) NOT NULL, descripcion VARCHAR(200) NOT NULL, referencia VARCHAR(120) NOT NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_obl_doc (empresa_id, entidad_id, expediente_id),
 CONSTRAINT fk_obl_doc_exp FOREIGN KEY (empresa_id, entidad_id, expediente_id) REFERENCES cont_obl_expediente_lab (empresa_id, entidad_id, id), CONSTRAINT ck_obl_doc CHECK (clase IN ('SOPORTE','REVISION'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_obl_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, expediente_id INT NOT NULL, accion VARCHAR(24) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1500) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_obl_hist (empresa_id, entidad_id, expediente_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_obl_tipo_sin_delete;
CREATE TRIGGER trg_obl_tipo_sin_delete BEFORE DELETE ON cont_obl_tipo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un tipo no se borra: se desactiva';
DROP TRIGGER IF EXISTS trg_obl_exp_sin_delete;
CREATE TRIGGER trg_obl_exp_sin_delete BEFORE DELETE ON cont_obl_expediente_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un expediente no se borra';
DROP TRIGGER IF EXISTS trg_obl_doc_sin_update;
CREATE TRIGGER trg_obl_doc_sin_update BEFORE UPDATE ON cont_obl_doc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'los documentos son insert-only';
DROP TRIGGER IF EXISTS trg_obl_doc_sin_delete;
CREATE TRIGGER trg_obl_doc_sin_delete BEFORE DELETE ON cont_obl_doc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'los documentos son insert-only';
DROP TRIGGER IF EXISTS trg_obl_hist_sin_update;
CREATE TRIGGER trg_obl_hist_sin_update BEFORE UPDATE ON cont_obl_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
DROP TRIGGER IF EXISTS trg_obl_hist_sin_delete;
CREATE TRIGGER trg_obl_hist_sin_delete BEFORE DELETE ON cont_obl_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial es insert-only';
