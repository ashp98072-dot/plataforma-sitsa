-- MIL-ACEL-CIERRE-02 B2 (A07, SOLO laboratorio): DEPARTAMENTOS y PROYECTOS configurables por empresa+entidad fiscal (catálogo de dimensiones analíticas).
-- Reutiliza el catálogo de centros de costo contables (cont_centros_costo) mediante una referencia opcional (centro_id); NO inventa estructuras organizacionales reales ni genera partidas.
-- Las asociaciones a asientos / facturas son ETIQUETAS analíticas: no tocan cont_asientos ni cont_asiento_detalle. Historial insert-only.
CREATE TABLE IF NOT EXISTS cont_dimension_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(12) NOT NULL, codigo VARCHAR(30) NOT NULL, descripcion VARCHAR(200) NOT NULL,
 responsable_id INT NULL, vigente_desde DATE NULL, vigente_hasta DATE NULL, estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA', centro_id INT NULL, version INT NOT NULL DEFAULT 1,
 creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), actualizado_en DATETIME(3) NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_dimension_codigo (empresa_id, entidad_id, tipo, codigo), UNIQUE KEY uq_dimension_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_dimension_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id),
 CONSTRAINT fk_dimension_centro FOREIGN KEY (empresa_id, entidad_id, centro_id) REFERENCES cont_centros_costo (empresa_id, entidad_id, id),
 CONSTRAINT ck_dimension_tipo CHECK (tipo IN ('DEPARTAMENTO','PROYECTO')), CONSTRAINT ck_dimension_estado CHECK (estado IN ('ACTIVA','INACTIVA')),
 CONSTRAINT ck_dimension_vigencia CHECK (vigente_desde IS NULL OR vigente_hasta IS NULL OR vigente_desde <= vigente_hasta)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_dimension_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, dimension_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, accion VARCHAR(20) NOT NULL, usuario_id INT NOT NULL, detalle VARCHAR(1000) NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_dimension_hist (dimension_id, id), CONSTRAINT fk_dimension_hist FOREIGN KEY (dimension_id) REFERENCES cont_dimension_lab (id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_dimension_asoc_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, dimension_id INT NOT NULL, tipo VARCHAR(12) NOT NULL, origen_tipo VARCHAR(12) NOT NULL, origen_id INT NOT NULL,
 activa TINYINT NOT NULL DEFAULT 1, asociado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), retirado_por INT NULL, retirado_en DATETIME(3) NULL,
 activa_clave TINYINT AS (IF(activa=1,1,NULL)) VIRTUAL,
 UNIQUE KEY uq_dimension_asoc_activa (empresa_id, entidad_id, origen_tipo, origen_id, tipo, activa_clave), KEY ix_dimension_asoc_dim (dimension_id, activa),
 CONSTRAINT fk_dimension_asoc FOREIGN KEY (empresa_id, entidad_id, dimension_id) REFERENCES cont_dimension_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_dimension_asoc_origen CHECK (origen_tipo IN ('ASIENTO','FACTURA_CXC','FACTURA_CXP'))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_dimension_sin_delete;
CREATE TRIGGER trg_dimension_sin_delete BEFORE DELETE ON cont_dimension_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una dimensión no se borra: se inactiva';
DROP TRIGGER IF EXISTS trg_dimension_asoc_sin_delete;
CREATE TRIGGER trg_dimension_asoc_sin_delete BEFORE DELETE ON cont_dimension_asoc_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'una asociación no se borra: se retira';
DROP TRIGGER IF EXISTS trg_dimension_hist_sin_update;
CREATE TRIGGER trg_dimension_hist_sin_update BEFORE UPDATE ON cont_dimension_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de dimensiones es insert-only';
DROP TRIGGER IF EXISTS trg_dimension_hist_sin_delete;
CREATE TRIGGER trg_dimension_hist_sin_delete BEFORE DELETE ON cont_dimension_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de dimensiones es insert-only';
