-- Propuesta aditiva para laboratorio y revisión; no ejecutar en producción.
-- NULL conserva los viajes históricos sin atribuir y no implica entidad alguna.
-- El vínculo debe registrarse expresamente; no se deriva de la empresa operadora.
CREATE TABLE IF NOT EXISTS tms_cliente_entidad_fiscal (
  empresa_id INT NOT NULL,
  cliente_id INT NOT NULL,
  entidad_id INT NOT NULL,
  vigente TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (empresa_id, cliente_id, entidad_id),
  CONSTRAINT fk_tms_cliente_fiscal_cliente FOREIGN KEY (empresa_id, cliente_id)
    REFERENCES tms_clientes (empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tms_cliente_fiscal_entidad FOREIGN KEY (empresa_id, entidad_id)
    REFERENCES cont_entidades (empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_tms_cliente_fiscal_vigente CHECK (vigente IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE tms_planes_viaje
  ADD COLUMN IF NOT EXISTS entidad_fiscal_id INT NULL DEFAULT NULL,
  ADD INDEX IF NOT EXISTS idx_tms_plan_entidad_fiscal (empresa_id, entidad_fiscal_id),
  ADD CONSTRAINT fk_tms_plan_entidad_fiscal
    FOREIGN KEY IF NOT EXISTS (empresa_id, entidad_fiscal_id) REFERENCES cont_entidades (empresa_id, id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE IF NOT EXISTS tms_viaje_atribucion_fiscal_historial (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  empresa_id INT NOT NULL,
  plan_id INT NOT NULL,
  entidad_anterior_id INT NULL,
  entidad_nueva_id INT NULL,
  motivo VARCHAR(500) NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_tms_atribucion_plan (empresa_id, plan_id, id),
  CONSTRAINT fk_tms_atribucion_plan FOREIGN KEY (empresa_id, plan_id)
    REFERENCES tms_planes_viaje (empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tms_atribucion_anterior FOREIGN KEY (empresa_id, entidad_anterior_id)
    REFERENCES cont_entidades (empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tms_atribucion_nueva FOREIGN KEY (empresa_id, entidad_nueva_id)
    REFERENCES cont_entidades (empresa_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_tms_atribucion_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_tms_atribucion_motivo CHECK (CHAR_LENGTH(TRIM(motivo)) > 0),
  CONSTRAINT ck_tms_atribucion_cambio CHECK (NOT (entidad_anterior_id <=> entidad_nueva_id))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
