-- MIL-ACEL-CIERRE-01 P1-B (N09, SOLO laboratorio): plantillas GUARDADAS de reportes contables configurables, por ámbito autorizado (empresa, entidad).
-- La plantilla solo guarda una configuración declarativa (JSON validado contra un catálogo cerrado); NUNCA SQL del usuario. Las cifras salen de los reportes existentes (Diario, Mayor, Balance, CxC, CxP).
CREATE TABLE IF NOT EXISTS cont_reporte_plantilla_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, nombre VARCHAR(80) NOT NULL, nombre_norm VARCHAR(80) NOT NULL, fuente VARCHAR(20) NOT NULL,
 configuracion JSON NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA', version INT NOT NULL DEFAULT 1, creado_por INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_rep_plantilla_nombre (empresa_id, entidad_id, nombre_norm),
 CONSTRAINT fk_rep_plantilla_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_rep_plantilla_estado CHECK (estado IN ('ACTIVA','ARCHIVADA')), CONSTRAINT ck_rep_plantilla_json CHECK (JSON_VALID(configuracion))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_reporte_plantilla_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, plantilla_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(600) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_rep_plantilla_hist (plantilla_id, id), CONSTRAINT fk_rep_plantilla_hist FOREIGN KEY (plantilla_id) REFERENCES cont_reporte_plantilla_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_rep_plantilla_sin_delete;
CREATE TRIGGER trg_rep_plantilla_sin_delete BEFORE DELETE ON cont_reporte_plantilla_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una plantilla no se borra: se archiva';
DROP TRIGGER IF EXISTS trg_rep_plantilla_hist_sin_update;
CREATE TRIGGER trg_rep_plantilla_hist_sin_update BEFORE UPDATE ON cont_reporte_plantilla_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de plantillas es insert-only';
DROP TRIGGER IF EXISTS trg_rep_plantilla_hist_sin_delete;
CREATE TRIGGER trg_rep_plantilla_hist_sin_delete BEFORE DELETE ON cont_reporte_plantilla_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de plantillas es insert-only';
