-- MIL-ACEL-08 §5 — Centros de costo CONTABLES (catálogo jerárquico, distribuciones y asignación a líneas de partida). SOLO LABORATORIO (bases desechables); NO aplicar a bases reales sin preflight y autorización.
-- Independiente del catálogo `centros_costo` de Recursos Humanos (no se modifica): `rrhh_centro_id` es una referencia LÓGICA opcional, validada en código dentro de la empresa.
-- Aislamiento por empresa Y entidad fiscal en todas las claves. No altera cont_asientos ni cont_asiento_detalle.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_centros_costo (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL,
  padre_id INT NULL, nivel TINYINT NOT NULL DEFAULT 1,
  activo TINYINT(1) NOT NULL DEFAULT 1,
  rrhh_centro_id INT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cc_codigo (empresa_id, entidad_id, codigo),
  UNIQUE KEY uq_cc_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_cc_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cc_padre FOREIGN KEY (empresa_id, entidad_id, padre_id) REFERENCES cont_centros_costo(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cc_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_cc_nivel CHECK (nivel BETWEEN 1 AND 6),
  CONSTRAINT ck_cc_activo CHECK (activo IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS cont_cc_distribuciones (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activa TINYINT(1) NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ccd_codigo (empresa_id, entidad_id, codigo),
  UNIQUE KEY uq_ccd_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_ccd_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_ccd_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS cont_cc_distribucion_lineas (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, distribucion_id INT NOT NULL, centro_id INT NOT NULL,
  porcentaje DECIMAL(7,4) NOT NULL,
  UNIQUE KEY uq_ccdl (distribucion_id, centro_id),
  CONSTRAINT fk_ccdl_dist FOREIGN KEY (empresa_id, entidad_id, distribucion_id) REFERENCES cont_cc_distribuciones(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_ccdl_centro FOREIGN KEY (empresa_id, entidad_id, centro_id) REFERENCES cont_centros_costo(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_ccdl_pct CHECK (porcentaje > 0 AND porcentaje <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Asignación de (parte de) una línea de partida a un centro. La suma de montos por línea debe igualar el importe de la línea: se valida en código bajo bloqueo.
CREATE TABLE IF NOT EXISTS cont_cc_asignaciones (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, detalle_id INT NOT NULL, centro_id INT NOT NULL,
  monto DECIMAL(14,2) NOT NULL, distribucion_id INT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ccas (detalle_id, centro_id),
  KEY idx_ccas_centro (empresa_id, entidad_id, centro_id),
  CONSTRAINT fk_ccas_detalle FOREIGN KEY (detalle_id) REFERENCES cont_asiento_detalle(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ccas_centro FOREIGN KEY (empresa_id, entidad_id, centro_id) REFERENCES cont_centros_costo(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_ccas_dist FOREIGN KEY (empresa_id, entidad_id, distribucion_id) REFERENCES cont_cc_distribuciones(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_ccas_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_ccas_monto CHECK (monto > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
