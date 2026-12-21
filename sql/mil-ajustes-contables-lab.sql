-- B14 (MIL-CONSOL-10B): ajustes contables identificables (laboratorio). El asiento lo escribe el MOTOR de asientos existente (período abierto, cuentas activas, cuentas de control protegidas);
-- aquí queda el tipo, el motivo, el documento de respaldo, la autorización independiente y el vínculo con el contra-asiento. Una fila por ajuste; solo cambia al revertirse.
CREATE TABLE IF NOT EXISTS cont_ajustes_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(24) NOT NULL, fecha DATE NOT NULL,
 motivo VARCHAR(500) NOT NULL, respaldo_ref VARCHAR(120) NOT NULL, respaldo_sha256 CHAR(64) NULL,
 asiento_id INT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'VIGENTE',
 reverso_asiento_id INT NULL, reverso_fecha DATE NULL, reverso_motivo VARCHAR(500) NULL, reverso_por INT NULL, reverso_autorizado_por INT NULL, reverso_en DATETIME(3) NULL,
 creado_por INT NOT NULL, autorizado_por INT NOT NULL, clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cont_ajuste_clave (empresa_id, entidad_id, clave),
 KEY ix_cont_ajuste_asiento (empresa_id, entidad_id, asiento_id),
 CONSTRAINT fk_cont_ajuste_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_cont_ajuste_tipo CHECK (tipo IN ('RECLASIFICACION','CORRECCION_ERROR','PROVISION','REGULARIZACION')),
 CONSTRAINT ck_cont_ajuste_estado CHECK (estado IN ('VIGENTE','REVERTIDO') AND (estado='VIGENTE' OR (reverso_asiento_id IS NOT NULL AND reverso_motivo IS NOT NULL AND reverso_por IS NOT NULL AND reverso_autorizado_por IS NOT NULL))),
 CONSTRAINT ck_cont_ajuste_indep CHECK (creado_por <> autorizado_por AND (reverso_por IS NULL OR reverso_por <> reverso_autorizado_por))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cont_ajuste_sin_delete;
CREATE TRIGGER trg_cont_ajuste_sin_delete BEFORE DELETE ON cont_ajustes_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_ajustes_lab no se borra: se revierte con contra-asiento';
