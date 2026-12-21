-- I03 (MIL-CONSOL-10B): documentos de respaldo adjuntos a vouchers y operaciones financieras de Tesorería (laboratorio). NO generan ni modifican ninguna operación financiera.
-- El contenido vive en la base (tope 2 MiB; PDF/PNG/JPEG validados por firma) con su SHA-256; el historial es insert-only.
CREATE TABLE IF NOT EXISTS tes_adjuntos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  objeto_tipo VARCHAR(10) NOT NULL, objeto_id INT NOT NULL, nombre VARCHAR(200) NOT NULL, mime VARCHAR(40) NOT NULL, tamano INT NOT NULL, sha256 CHAR(64) NOT NULL,
  contenido LONGBLOB NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE', subido_por INT NOT NULL, subido_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  retirado_por INT NULL, retirado_en DATETIME(3) NULL, motivo_retiro VARCHAR(300) NULL,
  KEY ix_tes_adj_sha (empresa_id, entidad_id, objeto_tipo, objeto_id, sha256), KEY ix_tes_adj_objeto (empresa_id, entidad_id, objeto_tipo, objeto_id),
  CONSTRAINT fk_tes_adj_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tes_adj_objeto CHECK (objeto_tipo IN ('VOUCHER','DESEMBOLSO','INGRESO')), CONSTRAINT ck_tes_adj_estado CHECK (estado IN ('VIGENTE','RETIRADO')),
  CONSTRAINT ck_tes_adj_tamano CHECK (tamano BETWEEN 1 AND 2097152),
  CONSTRAINT ck_tes_adj_retiro CHECK (estado = 'VIGENTE' OR (retirado_por IS NOT NULL AND retirado_en IS NOT NULL AND motivo_retiro IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tes_adjuntos_eventos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, adjunto_id INT NOT NULL, accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL,
  motivo VARCHAR(300) NULL, en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_tes_adj_ev (empresa_id, entidad_id, adjunto_id, id),
  CONSTRAINT ck_tes_adj_ev_accion CHECK (accion IN ('SUBIR','DESCARGAR','RETIRAR'))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_tes_adj_ev_sin_update;
CREATE TRIGGER trg_tes_adj_ev_sin_update BEFORE UPDATE ON tes_adjuntos_eventos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_adjuntos_eventos_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_tes_adj_ev_sin_delete;
CREATE TRIGGER trg_tes_adj_ev_sin_delete BEFORE DELETE ON tes_adjuntos_eventos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_adjuntos_eventos_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_tes_adj_inmutable;
CREATE TRIGGER trg_tes_adj_inmutable BEFORE UPDATE ON tes_adjuntos_lab FOR EACH ROW
  IF NOT (NEW.empresa_id <=> OLD.empresa_id AND NEW.entidad_id <=> OLD.entidad_id AND NEW.objeto_tipo <=> OLD.objeto_tipo AND NEW.objeto_id <=> OLD.objeto_id AND NEW.nombre <=> OLD.nombre AND NEW.mime <=> OLD.mime AND NEW.tamano <=> OLD.tamano AND NEW.sha256 <=> OLD.sha256 AND NEW.contenido <=> OLD.contenido AND NEW.subido_por <=> OLD.subido_por AND NEW.subido_en <=> OLD.subido_en)
    OR (OLD.estado = 'RETIRADO') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_adjuntos_lab: solo cambia el estado al retirar; el contenido es inmutable'; END IF;
DROP TRIGGER IF EXISTS trg_tes_adj_sin_delete;
CREATE TRIGGER trg_tes_adj_sin_delete BEFORE DELETE ON tes_adjuntos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'tes_adjuntos_lab no se borra: se retira con motivo';
