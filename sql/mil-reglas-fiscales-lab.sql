-- MIL-CONSOL-13 (A10/D13, SOLO laboratorio): configuración fiscal EXPLÍCITA y VERSIONADA por entidad. Las tasas son SINTÉTICAS: no son tasas legales ni se habilitan impuestos reales.
-- Una regla nace en BORRADOR (la prepara quien gestiona), pasa a VIGENTE solo con la autorización de una SEGUNDA persona ligada a su contenido (A15) y nunca se edita: un cambio es una versión nueva.
CREATE TABLE IF NOT EXISTS cont_regla_fiscal_lab (
 id INT AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 version INT NOT NULL,
 tasa DECIMAL(9,6) NOT NULL,
 redondeo VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 cuenta_rol VARCHAR(30) NOT NULL, cuenta_id INT NOT NULL,
 vigente_desde DATE NOT NULL, vigente_hasta DATE NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',
 sintetica TINYINT(1) NOT NULL DEFAULT 1,
 motivo VARCHAR(300) NULL,
 creado_por INT NOT NULL, autorizado_por INT NULL, autorizado_en DATETIME(3) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_regla_fiscal_ver (empresa_id, entidad_id, tipo, version),
 KEY ix_regla_fiscal_res (empresa_id, entidad_id, tipo, estado, vigente_desde),
 CONSTRAINT fk_regla_fiscal_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_regla_fiscal_tipo CHECK (tipo IN ('IVA_VENTAS','IVA_COMPRAS','RETENCION_IVA','RETENCION_ISR','ISR_PROVEEDOR')),
 CONSTRAINT ck_regla_fiscal_estado CHECK (estado IN ('BORRADOR','VIGENTE','ANULADA','REVOCADA')),
 CONSTRAINT ck_regla_fiscal_redondeo CHECK (redondeo IN ('HALF_UP','HALF_EVEN','DOWN','UP')),
 CONSTRAINT ck_regla_fiscal_tasa CHECK (tasa >= 0 AND tasa <= 100),
 CONSTRAINT ck_regla_fiscal_vig CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde),
 CONSTRAINT ck_regla_fiscal_indep CHECK (autorizado_por IS NULL OR autorizado_por <> creado_por)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_regla_fiscal_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, regla_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 accion VARCHAR(12) NOT NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL, huella CHAR(64) CHARACTER SET ascii NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_regla_hist (regla_id, id),
 CONSTRAINT fk_regla_hist FOREIGN KEY (regla_id) REFERENCES cont_regla_fiscal_lab (id)
) ENGINE=InnoDB;
-- Tipos cuya regla es OBLIGATORIA para la entidad: sin regla aplicable al documento, el documento se bloquea.
CREATE TABLE IF NOT EXISTS cont_regla_fiscal_exigencia_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 activa TINYINT(1) NOT NULL DEFAULT 1, actualizado_por INT NOT NULL, actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (empresa_id, entidad_id, tipo),
 CONSTRAINT fk_regla_exig_ent FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT ck_regla_exig_tipo CHECK (tipo IN ('IVA_VENTAS','IVA_COMPRAS','RETENCION_IVA','RETENCION_ISR','ISR_PROVEEDOR'))
) ENGINE=InnoDB;
-- Trazabilidad: qué versión de la regla se aplicó a cada documento (congelada; cambiar la configuración después no la altera).
CREATE TABLE IF NOT EXISTS cont_regla_fiscal_aplicacion_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
 documento_tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, documento_id INT NOT NULL,
 tipo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, regla_id INT NOT NULL, version INT NOT NULL,
 tasa DECIMAL(9,6) NOT NULL, redondeo VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_regla_aplic (empresa_id, entidad_id, documento_tipo, documento_id, tipo),
 CONSTRAINT fk_regla_aplic FOREIGN KEY (regla_id) REFERENCES cont_regla_fiscal_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_regla_fiscal_sin_delete;
CREATE TRIGGER trg_regla_fiscal_sin_delete BEFORE DELETE ON cont_regla_fiscal_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_regla_fiscal_lab no se borra';
DROP TRIGGER IF EXISTS trg_regla_fiscal_inmutable;
-- Inmutable: los campos que definen la regla se conservan tal cual aunque alguien intente cambiarlos (solo estado/vigencia/autorización evolucionan).
CREATE TRIGGER trg_regla_fiscal_inmutable BEFORE UPDATE ON cont_regla_fiscal_lab FOR EACH ROW SET NEW.empresa_id=OLD.empresa_id, NEW.entidad_id=OLD.entidad_id, NEW.tipo=OLD.tipo, NEW.version=OLD.version, NEW.tasa=OLD.tasa, NEW.redondeo=OLD.redondeo, NEW.cuenta_rol=OLD.cuenta_rol, NEW.cuenta_id=OLD.cuenta_id, NEW.vigente_desde=OLD.vigente_desde, NEW.creado_por=OLD.creado_por, NEW.sintetica=OLD.sintetica;
DROP TRIGGER IF EXISTS trg_regla_aplic_sin_cambios;
CREATE TRIGGER trg_regla_aplic_sin_cambios BEFORE UPDATE ON cont_regla_fiscal_aplicacion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la aplicación de la regla es histórica';
DROP TRIGGER IF EXISTS trg_regla_aplic_sin_delete;
CREATE TRIGGER trg_regla_aplic_sin_delete BEFORE DELETE ON cont_regla_fiscal_aplicacion_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la aplicación de la regla es histórica';
