-- Propuesta de laboratorio. No habilita Reportes ni autoriza omitir verificaciones.
CREATE TABLE IF NOT EXISTS cont_fiscal_estado_reportes (
  empresa_id INT NOT NULL PRIMARY KEY,
  estado ENUM('HABILITADO','DESHABILITADO') NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  actualizado_por INT NOT NULL,
  actualizado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT fk_fiscal_estado_rep_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  CONSTRAINT fk_fiscal_estado_rep_usuario FOREIGN KEY (actualizado_por) REFERENCES usuarios(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cont_fiscal_estado_reportes_historial (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  estado_anterior ENUM('HABILITADO','DESHABILITADO') NULL,
  estado_nuevo ENUM('HABILITADO','DESHABILITADO') NOT NULL,
  version INT UNSIGNED NOT NULL,
  actor_id INT NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_fiscal_rep_historial (empresa_id, id),
  CONSTRAINT fk_fiscal_rep_hist_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id),
  CONSTRAINT fk_fiscal_rep_hist_actor FOREIGN KEY (actor_id) REFERENCES usuarios(id),
  CONSTRAINT ck_fiscal_rep_hist_motivo CHECK (CHAR_LENGTH(TRIM(motivo)) >= 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
