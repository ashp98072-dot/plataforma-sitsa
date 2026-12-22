-- MIL-CONSOL-13 (O05, SOLO laboratorio): constancias INTERNAS de retención de ISR practicada a proveedores. Documento SINTÉTICO sin validez fiscal.
-- Nace únicamente de una retención ya registrada por el escritor acreditado de Cuentas por pagar (cxp_facturas.isr_monto); no recalcula ni genera otra retención ni asientos.
CREATE TABLE IF NOT EXISTS cont_constancia_retencion_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, seq INT NOT NULL, numero VARCHAR(30) NOT NULL,
 origen_tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'CXP_FACTURA', origen_id INT NOT NULL,
 proveedor_id INT NOT NULL, documento VARCHAR(80) NOT NULL, fecha_documento DATE NOT NULL,
 base DECIMAL(14,2) NOT NULL, porcentaje DECIMAL(5,2) NOT NULL, monto DECIMAL(14,2) NOT NULL, regla VARCHAR(60) NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'EMITIDA', activa TINYINT(1) NULL DEFAULT 1,
 huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 emitida_por INT NOT NULL, emitida_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 anulada_por INT NULL, anulada_en DATETIME(3) NULL, motivo_anulacion VARCHAR(300) NULL, descargas INT NOT NULL DEFAULT 0,
 UNIQUE KEY uq_constancia_seq (empresa_id, entidad_id, seq),
 UNIQUE KEY uq_constancia_origen_activa (empresa_id, entidad_id, origen_tipo, origen_id, activa),
 KEY ix_constancia_prov (empresa_id, entidad_id, proveedor_id, fecha_documento),
 CONSTRAINT fk_constancia_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_constancia_estado CHECK (estado IN ('EMITIDA','ANULADA')),
 CONSTRAINT ck_constancia_activa CHECK ((estado='EMITIDA' AND activa=1) OR (estado='ANULADA' AND activa IS NULL)),
 CONSTRAINT ck_constancia_monto CHECK (monto > 0 AND base >= 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_constancia_retencion_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, constancia_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 accion VARCHAR(10) NOT NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_constancia_hist (constancia_id, id), CONSTRAINT fk_constancia_hist FOREIGN KEY (constancia_id) REFERENCES cont_constancia_retencion_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_constancia_sin_delete;
CREATE TRIGGER trg_constancia_sin_delete BEFORE DELETE ON cont_constancia_retencion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una constancia no se borra: se anula';
-- Inmutable: el contenido de la constancia (importes, origen, número) se conserva aunque alguien intente cambiarlo; solo evolucionan estado, anulación y descargas.
DROP TRIGGER IF EXISTS trg_constancia_inmutable;
CREATE TRIGGER trg_constancia_inmutable BEFORE UPDATE ON cont_constancia_retencion_lab FOR EACH ROW SET NEW.empresa_id=OLD.empresa_id, NEW.entidad_id=OLD.entidad_id, NEW.seq=OLD.seq, NEW.numero=OLD.numero, NEW.origen_tipo=OLD.origen_tipo, NEW.origen_id=OLD.origen_id, NEW.proveedor_id=OLD.proveedor_id, NEW.documento=OLD.documento, NEW.fecha_documento=OLD.fecha_documento, NEW.base=OLD.base, NEW.porcentaje=OLD.porcentaje, NEW.monto=OLD.monto, NEW.regla=OLD.regla, NEW.huella=OLD.huella, NEW.emitida_por=OLD.emitida_por, NEW.emitida_en=OLD.emitida_en;
