-- MIL-ACEL-CIERRE-05 P1-B (SOLO laboratorio): estructura económica MÍNIMA para Reciclaje y Tarimas. mod_reciclaje_lotes y mod_tarimas_ordenes son esqueletos sin importe: NO se modifican ni se duplican;
-- aquí cada lote/orden puede tener UN documento económico propuesto por una persona y AUTORIZADO por otra, con importe acreditado e inmutable. Sin costeo ni política: el importe lo captura y autoriza el negocio.
CREATE TABLE IF NOT EXISTS cont_gop_doc_modulo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, modulo VARCHAR(12) NOT NULL, origen_id INT NOT NULL, monto DECIMAL(14,2) NOT NULL, concepto VARCHAR(200) NOT NULL,
 estado VARCHAR(12) NOT NULL DEFAULT 'PROPUESTO', creado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME(3) NULL, anulado_por INT NULL, motivo_anulacion VARCHAR(300) NULL,
 clave VARCHAR(64) NOT NULL, huella CHAR(64) NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 vigente_marca TINYINT GENERATED ALWAYS AS (CASE WHEN estado IN ('PROPUESTO','AUTORIZADO') THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY uq_gopdm_origen (empresa_id, modulo, origen_id, vigente_marca), UNIQUE KEY uq_gopdm_clave (empresa_id, clave),
 CONSTRAINT ck_gopdm CHECK (monto > 0 AND modulo IN ('RECICLAJE','TARIMAS') AND estado IN ('PROPUESTO','AUTORIZADO','ANULADO'))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_gopdm_sin_delete;
CREATE TRIGGER trg_gopdm_sin_delete BEFORE DELETE ON cont_gop_doc_modulo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un documento económico no se borra: se anula';
DROP TRIGGER IF EXISTS trg_gopdm_inmutable;
CREATE TRIGGER trg_gopdm_inmutable BEFORE UPDATE ON cont_gop_doc_modulo_lab FOR EACH ROW
BEGIN IF NEW.monto <> OLD.monto OR NEW.concepto <> OLD.concepto OR NEW.modulo <> OLD.modulo OR NEW.origen_id <> OLD.origen_id OR NEW.huella <> OLD.huella OR NEW.creado_por <> OLD.creado_por OR OLD.estado = 'ANULADO' OR (OLD.estado = 'AUTORIZADO' AND NEW.estado NOT IN ('AUTORIZADO','ANULADO')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el documento económico es inmutable salvo su transición de estado'; END IF; END;
