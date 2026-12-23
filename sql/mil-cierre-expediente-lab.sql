-- MIL-ACEL-CIERRE-01 P1-C (B12, SOLO laboratorio): EXPEDIENTE DE CIERRE contable (lista de verificación, conciliaciones, diferencias pendientes, responsables, evidencia, revisión y aprobación independientes, historial).
-- No es el escritor de cierres: el cierre/reapertura lo siguen haciendo cerrarMes/cerrarEjercicio/revertirCierre. Los ítems por defecto son SINTÉTICOS; la lista definitiva y las políticas las define Contabilidad.
CREATE TABLE IF NOT EXISTS cont_cierre_exp_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(8) NOT NULL, desde DATE NOT NULL, hasta DATE NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR', enviado_por INT NULL, aprobado_por INT NULL, huella_revision CHAR(64) NULL, cierre_id INT NULL, version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 activo_clave TINYINT AS (IF(estado IN ('REABIERTO','CANCELADO'), NULL, 1)) VIRTUAL,
 UNIQUE KEY uq_cierre_exp_activo (empresa_id, entidad_id, tipo, desde, hasta, activo_clave),
 CONSTRAINT fk_cierre_exp_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_cierre_exp_estado CHECK (estado IN ('BORRADOR','EN_REVISION','APROBADO','CERRANDO','CERRADO','REABIERTO','CANCELADO')), CONSTRAINT ck_cierre_exp_tipo CHECK (tipo IN ('MENSUAL','ANUAL')), CONSTRAINT ck_cierre_exp_rango CHECK (desde <= hasta)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_cierre_exp_item_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, expediente_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(10) NOT NULL, codigo VARCHAR(40) NOT NULL, descripcion VARCHAR(300) NOT NULL,
 responsable_id INT NULL, estado VARCHAR(10) NOT NULL, monto DECIMAL(18,2) NULL, evidencia VARCHAR(500) NULL, auto TINYINT NOT NULL DEFAULT 0, actualizado_por INT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cierre_exp_item (expediente_id, codigo), CONSTRAINT fk_cierre_exp_item FOREIGN KEY (expediente_id) REFERENCES cont_cierre_exp_lab (id),
 CONSTRAINT ck_cierre_item_tipo CHECK (tipo IN ('CHECKLIST','DIFERENCIA')), CONSTRAINT ck_cierre_item_estado CHECK (estado IN ('PENDIENTE','CUMPLIDO','NO_APLICA','ABIERTA','RESUELTA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_cierre_exp_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, expediente_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(16) NOT NULL, usuario_id INT NOT NULL, estado_nuevo VARCHAR(12) NULL, detalle VARCHAR(600) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_cierre_exp_hist (expediente_id, id), CONSTRAINT fk_cierre_exp_hist FOREIGN KEY (expediente_id) REFERENCES cont_cierre_exp_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cierre_exp_sin_delete;
CREATE TRIGGER trg_cierre_exp_sin_delete BEFORE DELETE ON cont_cierre_exp_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un expediente de cierre no se borra';
DROP TRIGGER IF EXISTS trg_cierre_exp_item_sin_delete;
CREATE TRIGGER trg_cierre_exp_item_sin_delete BEFORE DELETE ON cont_cierre_exp_item_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'los ítems del expediente no se borran';
DROP TRIGGER IF EXISTS trg_cierre_exp_hist_sin_update;
CREATE TRIGGER trg_cierre_exp_hist_sin_update BEFORE UPDATE ON cont_cierre_exp_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial del expediente es insert-only';
DROP TRIGGER IF EXISTS trg_cierre_exp_hist_sin_delete;
CREATE TRIGGER trg_cierre_exp_hist_sin_delete BEFORE DELETE ON cont_cierre_exp_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial del expediente es insert-only';
-- una vez enviado a revisión, los ítems no cambian salvo que el expediente vuelva a BORRADOR
DROP TRIGGER IF EXISTS trg_cierre_exp_item_congelado;
CREATE TRIGGER trg_cierre_exp_item_congelado BEFORE UPDATE ON cont_cierre_exp_item_lab FOR EACH ROW
BEGIN IF (SELECT estado FROM cont_cierre_exp_lab WHERE id = OLD.expediente_id) <> 'BORRADOR' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'expediente congelado: los ítems solo cambian en BORRADOR'; END IF; END;
