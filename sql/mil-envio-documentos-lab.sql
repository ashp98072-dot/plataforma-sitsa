-- MIL-CONSOL-13 (D24, SOLO laboratorio): envío CONTROLADO de documentos con bandeja de salida (outbox) y proveedor de correo SIMULADO. No se envía correo real a nadie.
CREATE TABLE IF NOT EXISTS cont_envio_doc_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 documento_tipo VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, documento_id INT NOT NULL,
 destinatario VARCHAR(254) NOT NULL, asunto VARCHAR(200) NOT NULL,
 adjunto_nombre VARCHAR(120) NOT NULL, adjunto_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE', reintentable TINYINT(1) NOT NULL DEFAULT 1,
 intentos INT NOT NULL DEFAULT 0, max_intentos INT NOT NULL DEFAULT 3,
 clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 reenvio TINYINT(1) NOT NULL DEFAULT 0, proveedor_msg_id VARCHAR(60) NULL, ultimo_error VARCHAR(300) NULL, motivo_cancelacion VARCHAR(300) NULL,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), enviado_en DATETIME(3) NULL,
 UNIQUE KEY uq_envio_clave (empresa_id, entidad_id, clave),
 KEY ix_envio_doc (empresa_id, entidad_id, documento_tipo, documento_id),
 CONSTRAINT fk_envio_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_envio_tipo CHECK (documento_tipo IN ('FACT_FACTURA','CONSTANCIA_RETENCION')),
 CONSTRAINT ck_envio_estado CHECK (estado IN ('PENDIENTE','ENVIADO','FALLIDO','CANCELADO')),
 CONSTRAINT ck_envio_intentos CHECK (intentos >= 0 AND intentos <= max_intentos)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_envio_doc_intento_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, envio_id INT NOT NULL, n INT NOT NULL, resultado VARCHAR(12) NOT NULL, detalle VARCHAR(300) NULL, usuario_id INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_envio_intento (envio_id, n), CONSTRAINT fk_envio_intento FOREIGN KEY (envio_id) REFERENCES cont_envio_doc_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_envio_sin_delete;
CREATE TRIGGER trg_envio_sin_delete BEFORE DELETE ON cont_envio_doc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un envío no se borra: se cancela';
-- Inmutable: destinatario, asunto, adjunto y documento no cambian después de preparar el envío (un cambio es otro envío).
DROP TRIGGER IF EXISTS trg_envio_inmutable;
CREATE TRIGGER trg_envio_inmutable BEFORE UPDATE ON cont_envio_doc_lab FOR EACH ROW SET NEW.empresa_id=OLD.empresa_id, NEW.entidad_id=OLD.entidad_id, NEW.documento_tipo=OLD.documento_tipo, NEW.documento_id=OLD.documento_id, NEW.destinatario=OLD.destinatario, NEW.asunto=OLD.asunto, NEW.adjunto_nombre=OLD.adjunto_nombre, NEW.adjunto_sha256=OLD.adjunto_sha256, NEW.clave=OLD.clave, NEW.huella=OLD.huella, NEW.creado_por=OLD.creado_por, NEW.max_intentos=OLD.max_intentos;
DROP TRIGGER IF EXISTS trg_envio_intento_sin_cambios;
CREATE TRIGGER trg_envio_intento_sin_cambios BEFORE UPDATE ON cont_envio_doc_intento_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de intentos no se modifica';
