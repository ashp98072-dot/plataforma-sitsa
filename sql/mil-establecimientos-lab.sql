-- MIL-ACEL-CIERRE-01 P0-C (A02, SOLO laboratorio): establecimientos / sucursales CONFIGURABLES ligados a la entidad fiscal (empresa, entidad) y, cuando existe, a su emisor FEL (fel_emisores).
-- NO inventa códigos fiscales oficiales: `codigo` es un identificador INTERNO; `codigo_fiscal_declarado` es un texto libre declarado por el responsable, sin validar. No reemplaza datos del emisor real.
-- Un establecimiento nunca se borra: se desactiva. El historial es insert-only. La asociación a una factura solo cambia mientras la factura es BORRADOR (el disparador la congela al emitirse).
CREATE TABLE IF NOT EXISTS fel_establecimiento_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, emisor_id INT NULL,
 codigo VARCHAR(20) NOT NULL, nombre VARCHAR(120) NOT NULL, nombre_norm VARCHAR(120) NOT NULL,
 direccion VARCHAR(250) NOT NULL, municipio VARCHAR(80) NULL, departamento VARCHAR(80) NULL, telefono VARCHAR(30) NULL, codigo_fiscal_declarado VARCHAR(20) NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVO', version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_estab_codigo (empresa_id, entidad_id, codigo), UNIQUE KEY uq_estab_nombre (empresa_id, entidad_id, nombre_norm), UNIQUE KEY uq_estab_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_estab_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT fk_estab_emisor FOREIGN KEY (empresa_id, emisor_id, entidad_id) REFERENCES fel_emisores (empresa_id, id, entidad_id),
 CONSTRAINT ck_estab_estado CHECK (estado IN ('ACTIVO','INACTIVO'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fel_establecimiento_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, establecimiento_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(14) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(600) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_estab_hist (establecimiento_id, id),
 CONSTRAINT fk_estab_hist FOREIGN KEY (establecimiento_id) REFERENCES fel_establecimiento_lab (id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_factura_establecimiento_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL, establecimiento_id INT NOT NULL,
 seleccionado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_ffe_factura (empresa_id, entidad_id, factura_id),
 CONSTRAINT fk_ffe_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES fact_facturas (empresa_id, entidad_id, id),
 CONSTRAINT fk_ffe_estab FOREIGN KEY (empresa_id, entidad_id, establecimiento_id) REFERENCES fel_establecimiento_lab (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_estab_sin_delete;
CREATE TRIGGER trg_estab_sin_delete BEFORE DELETE ON fel_establecimiento_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'un establecimiento no se borra: se desactiva';
DROP TRIGGER IF EXISTS trg_estab_hist_sin_update;
CREATE TRIGGER trg_estab_hist_sin_update BEFORE UPDATE ON fel_establecimiento_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de establecimientos es insert-only';
DROP TRIGGER IF EXISTS trg_estab_hist_sin_delete;
CREATE TRIGGER trg_estab_hist_sin_delete BEFORE DELETE ON fel_establecimiento_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de establecimientos es insert-only';
DROP TRIGGER IF EXISTS trg_ffe_congelada_upd;
CREATE TRIGGER trg_ffe_congelada_upd BEFORE UPDATE ON fact_factura_establecimiento_lab FOR EACH ROW
 IF (SELECT estado_admin FROM fact_facturas WHERE id = OLD.factura_id AND empresa_id = OLD.empresa_id AND entidad_id = OLD.entidad_id) <> 'Borrador' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el establecimiento de una factura no borrador no cambia'; END IF;
DROP TRIGGER IF EXISTS trg_ffe_sin_delete;
CREATE TRIGGER trg_ffe_sin_delete BEFORE DELETE ON fact_factura_establecimiento_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'la asociación factura-establecimiento no se borra';
