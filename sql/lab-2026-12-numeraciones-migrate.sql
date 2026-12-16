-- MIL-ACEL-19 P3 — Numeraciones configurables (SOLO LABORATORIO; bases desechables). NO aplicar a bases reales sin preflight y autorización.
-- Define, por empresa y entidad fiscal, series de numeración con prefijo, relleno y siguiente número, y el registro de cada número reservado (idempotente por referencia).
-- No decide políticas: si se permiten huecos, reinicio por ejercicio o formato legal son decisiones PENDIENTES; aquí la reserva ocurre dentro de la transacción del llamador (si deshace, el número se libera).
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_numeraciones_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, nombre VARCHAR(120) NOT NULL,
  prefijo VARCHAR(10) NOT NULL DEFAULT '', relleno TINYINT NOT NULL DEFAULT 0,
  siguiente BIGINT NOT NULL DEFAULT 1, activa TINYINT(1) NOT NULL DEFAULT 1,
  version INT NOT NULL DEFAULT 0,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_num_codigo (empresa_id, entidad_id, codigo),
  UNIQUE KEY uq_num_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_num_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_num_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_num_relleno CHECK (relleno BETWEEN 0 AND 12),
  CONSTRAINT ck_num_sig CHECK (siguiente >= 1),
  CONSTRAINT ck_num_activa CHECK (activa IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS cont_numeraciones_uso_lab (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, numeracion_id INT NOT NULL,
  numero BIGINT NOT NULL, texto VARCHAR(40) NOT NULL, referencia VARCHAR(60) NOT NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_numu_numero (empresa_id, entidad_id, numeracion_id, numero),
  UNIQUE KEY uq_numu_ref (empresa_id, entidad_id, numeracion_id, referencia),
  CONSTRAINT fk_numu_num FOREIGN KEY (empresa_id, entidad_id, numeracion_id) REFERENCES cont_numeraciones_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_numu_actor FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_numu_no_upd;
CREATE TRIGGER trg_numu_no_upd BEFORE UPDATE ON cont_numeraciones_uso_lab FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los números reservados son inmutables';
END;
DROP TRIGGER IF EXISTS trg_numu_no_del;
CREATE TRIGGER trg_numu_no_del BEFORE DELETE ON cont_numeraciones_uso_lab FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los números reservados son inmutables';
END;
