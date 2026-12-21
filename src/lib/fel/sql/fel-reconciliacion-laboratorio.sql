-- D11 (MIL-CONSOL-11, SOLO laboratorio): ejecuciones controladas de la reconciliación fiscal con el proveedor SIMULADO (consulta, nunca reenvía).
-- Una sola ejecución activa por empresa (clave única sobre «activa», que solo vale 1 mientras EN_CURSO), con latido para recuperar ejecuciones interrumpidas.
CREATE TABLE IF NOT EXISTS fel_reconciliacion_ejecuciones_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NULL, modo VARCHAR(10) NOT NULL, limite INT NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'EN_CURSO', activa TINYINT NULL DEFAULT 1,
 resumen_json TEXT NULL, error_codigo VARCHAR(60) NULL, iniciado_por INT NOT NULL,
 iniciado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), latido_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), finalizado_en DATETIME(3) NULL,
 UNIQUE KEY uq_fel_rec_activa (empresa_id, activa),
 KEY ix_fel_rec_empresa (empresa_id, id),
 CONSTRAINT ck_fel_rec_modo CHECK (modo IN ('MANUAL','PROGRAMADA')),
 CONSTRAINT ck_fel_rec_estado CHECK (estado IN ('EN_CURSO','COMPLETADA','FALLIDA','INTERRUMPIDA')),
 CONSTRAINT ck_fel_rec_activa CHECK ((estado = 'EN_CURSO' AND activa = 1) OR (estado <> 'EN_CURSO' AND activa IS NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fel_reconciliacion_programa_lab (
 empresa_id INT NOT NULL PRIMARY KEY, intervalo_minutos INT NOT NULL, limite INT NOT NULL DEFAULT 50, habilitado TINYINT NOT NULL DEFAULT 0,
 actualizado_por INT NOT NULL, actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 CONSTRAINT ck_fel_rec_prog CHECK (intervalo_minutos BETWEEN 5 AND 1440 AND limite BETWEEN 1 AND 200)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_fel_rec_sin_delete;
CREATE TRIGGER trg_fel_rec_sin_delete BEFORE DELETE ON fel_reconciliacion_ejecuciones_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fel_reconciliacion_ejecuciones_lab no se borra';
