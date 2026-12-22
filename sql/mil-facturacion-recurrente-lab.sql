-- MIL-CONSOL-13 (D04, SOLO laboratorio): facturación PERIÓDICA por cliente. Una recurrencia solo PROPONE y crea BORRADORES con el escritor existente de facturas (viajes cerrados del período);
-- nunca emite, certifica, contabiliza ni cobra por sí sola. Un período genera como máximo UN borrador.
CREATE TABLE IF NOT EXISTS cont_recurrente_def_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL, nombre VARCHAR(120) NOT NULL,
 periodicidad VARCHAR(10) NOT NULL, precio_incluye_iva TINYINT(1) NOT NULL,
 vigente_desde DATE NOT NULL, vigente_hasta DATE NULL, proximo_desde DATE NOT NULL, proximo_hasta DATE NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA', version INT NOT NULL DEFAULT 1, motivo VARCHAR(300) NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_recurrente_cli (empresa_id, entidad_id, cliente_id, estado),
 CONSTRAINT fk_recurrente_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_recurrente_per CHECK (periodicidad IN ('SEMANAL','QUINCENAL','MENSUAL')),
 CONSTRAINT ck_recurrente_estado CHECK (estado IN ('ACTIVA','PAUSADA','CANCELADA')),
 CONSTRAINT ck_recurrente_fechas CHECK (proximo_hasta >= proximo_desde AND (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_recurrente_periodo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, def_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 periodo_desde DATE NOT NULL, periodo_hasta DATE NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'EN_CURSO', factura_id INT NULL, viajes INT NOT NULL DEFAULT 0, detalle VARCHAR(300) NULL,
 generado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_recurrente_periodo (def_id, periodo_desde, periodo_hasta),
 CONSTRAINT fk_recurrente_periodo FOREIGN KEY (def_id) REFERENCES cont_recurrente_def_lab (id),
 CONSTRAINT ck_recurrente_periodo_estado CHECK (estado IN ('EN_CURSO','GENERADO','FALLIDO'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_recurrente_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, def_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_recurrente_hist (def_id, id), CONSTRAINT fk_recurrente_hist FOREIGN KEY (def_id) REFERENCES cont_recurrente_def_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_recurrente_def_sin_delete;
CREATE TRIGGER trg_recurrente_def_sin_delete BEFORE DELETE ON cont_recurrente_def_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una recurrencia no se borra: se cancela';
DROP TRIGGER IF EXISTS trg_recurrente_periodo_sin_delete;
CREATE TRIGGER trg_recurrente_periodo_sin_delete BEFORE DELETE ON cont_recurrente_periodo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de períodos no se borra';
