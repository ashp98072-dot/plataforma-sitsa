-- Fuente independiente, preparada para laboratorio. No concede autorizaciones.
-- No aplicar en producción antes de ratificar gobierno, recuperación e integración.
CREATE TABLE cont_fiscal_autoridades (
  empresa_id INT NOT NULL, usuario_id INT NOT NULL, activa TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (empresa_id, usuario_id),
  CONSTRAINT fk_fiscal_aut_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  CONSTRAINT fk_fiscal_aut_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_fiscal_aut_activa CHECK (activa IN (0,1))
) ENGINE=InnoDB;

CREATE TABLE cont_fiscal_asignaciones (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, usuario_id INT NOT NULL,
  vigente TINYINT NOT NULL DEFAULT 0, actualizado_por INT NOT NULL,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id, usuario_id),
  CONSTRAINT fk_fiscal_asig_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id),
  CONSTRAINT fk_fiscal_asig_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT fk_fiscal_asig_actor FOREIGN KEY (actualizado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_fiscal_asig_vigente CHECK (vigente IN (0,1))
) ENGINE=InnoDB;

CREATE TABLE cont_fiscal_eventos (
  id BIGINT NOT NULL AUTO_INCREMENT, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  usuario_id INT NOT NULL, actor_id INT NOT NULL, vigente_anterior TINYINT NOT NULL,
  vigente_nuevo TINYINT NOT NULL, motivo VARCHAR(500) NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id), KEY idx_fiscal_eventos_ambito (empresa_id, entidad_id, usuario_id, id),
  CONSTRAINT fk_fiscal_evento_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id),
  CONSTRAINT fk_fiscal_evento_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT fk_fiscal_evento_actor FOREIGN KEY (actor_id) REFERENCES usuarios(id),
  CONSTRAINT ck_fiscal_evento_anterior CHECK (vigente_anterior IN (0,1)),
  CONSTRAINT ck_fiscal_evento_nuevo CHECK (vigente_nuevo IN (0,1))
) ENGINE=InnoDB;
