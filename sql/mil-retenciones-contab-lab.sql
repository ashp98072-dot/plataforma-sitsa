-- MIL-ACEL-CIERRE-05 P0-C (C10, SOLO laboratorio): ALTERNATIVA contable SINTÉTICA de retenciones en compras, DESHABILITADA por defecto y por entidad.
-- Habilitada, el registro de la retención se asienta con el motor (Dr PROVEEDORES / Cr RETENCIONES_PROVEEDOR_POR_PAGAR) en la misma transacción y reduce el saldo del auxiliar de CxP; el reverso exige autorización independiente.
ALTER TABLE cont_retc_lab ADD COLUMN IF NOT EXISTS asentada TINYINT NOT NULL DEFAULT 0;
ALTER TABLE cont_retc_lab ADD COLUMN IF NOT EXISTS evento_id INT NULL;
ALTER TABLE cont_retc_lab ADD COLUMN IF NOT EXISTS reverso_evento_id INT NULL;
ALTER TABLE cont_retc_lab ADD COLUMN IF NOT EXISTS reverso_autorizado_por INT NULL;
CREATE TABLE IF NOT EXISTS cont_retc_contab_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, habilitada TINYINT NOT NULL DEFAULT 0, version INT NOT NULL DEFAULT 0, actualizado_por INT NOT NULL,
 actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (empresa_id, entidad_id),
 CONSTRAINT fk_retc_contab_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_retc_contab CHECK (habilitada IN (0,1))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_retc_asiento_inmutable;
CREATE TRIGGER trg_retc_asiento_inmutable BEFORE UPDATE ON cont_retc_lab FOR EACH ROW
BEGIN IF NEW.asentada <> OLD.asentada AND OLD.estado <> 'VIGENTE' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la marca contable no cambia en una retención reversada'; END IF; IF OLD.evento_id IS NOT NULL AND NOT (NEW.evento_id <=> OLD.evento_id) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el evento de la retención no cambia'; END IF; END;
