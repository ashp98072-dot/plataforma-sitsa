-- A09 (MIL-CONSOL-10B): historial INSERT-ONLY de asignaciones de cuentas por rol (laboratorio). Cada cambio guarda la cuenta anterior y la nueva, el motivo, la vigencia, quién lo hizo y quién lo autorizó.
CREATE TABLE IF NOT EXISTS cont_cuentas_rol_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, rol VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 accion VARCHAR(12) NOT NULL, cuenta_anterior_id INT NULL, cuenta_nueva_id INT NULL,
 vigente_desde DATE NOT NULL, motivo VARCHAR(300) NOT NULL, hecho_por INT NOT NULL, autorizado_por INT NOT NULL,
 clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_cont_rol_hist_clave (empresa_id, entidad_id, clave),
 KEY ix_cont_rol_hist_rol (empresa_id, entidad_id, rol, id),
 CONSTRAINT fk_cont_rol_hist_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_cont_rol_hist_accion CHECK (accion IN ('ASIGNAR','CAMBIAR','DESACTIVAR')),
 CONSTRAINT ck_cont_rol_hist_indep CHECK (hecho_por <> autorizado_por)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cont_rol_hist_sin_update;
CREATE TRIGGER trg_cont_rol_hist_sin_update BEFORE UPDATE ON cont_cuentas_rol_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cuentas_rol_hist_lab es de solo inserción';
DROP TRIGGER IF EXISTS trg_cont_rol_hist_sin_delete;
CREATE TRIGGER trg_cont_rol_hist_sin_delete BEFORE DELETE ON cont_cuentas_rol_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cuentas_rol_hist_lab es de solo inserción';
