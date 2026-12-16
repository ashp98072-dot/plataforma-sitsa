-- MIL-ACEL-13 §2 — Conciliación bancaria de INGRESOS (créditos del extracto), esquema de LABORATORIO. SOLO bases desechables; después de T4 y T5.
-- Mismo modelo que tes_conciliaciones (desembolsos/débitos): historial conservado (activa NULL = deshecha), a lo sumo UNA conciliación activa por línea y por ingreso.
-- La conciliación NO genera asiento ni movimiento: el ingreso ya se contabilizó al registrarse; aquí solo se acredita que el banco lo respalda.
SET NAMES utf8mb4;

ALTER TABLE tes_ingresos_lab ADD UNIQUE KEY uq_tesing_ambito (empresa_id, entidad_id, id);

CREATE TABLE tes_conciliaciones_ingreso_lab (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, linea_id BIGINT NOT NULL, ingreso_id INT NOT NULL,
  tipo VARCHAR(10) NOT NULL, regla VARCHAR(40) NULL, activa TINYINT NULL DEFAULT 1,
  conciliado_por INT NOT NULL, conciliado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  motivo VARCHAR(500) NULL,
  deshecho_por INT NULL, deshecho_en DATETIME NULL, motivo_deshacer VARCHAR(500) NULL,
  UNIQUE KEY uq_tescing_linea (linea_id, activa),
  UNIQUE KEY uq_tescing_ingreso (ingreso_id, activa),
  CONSTRAINT fk_tescing_linea FOREIGN KEY (empresa_id, entidad_id, linea_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tescing_ingreso FOREIGN KEY (empresa_id, entidad_id, ingreso_id) REFERENCES tes_ingresos_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tescing_usuario FOREIGN KEY (conciliado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tescing_tipo CHECK (tipo IN ('AUTOMATICA','MANUAL')),
  CONSTRAINT ck_tescing_activa CHECK (activa IS NULL OR activa = 1),
  CONSTRAINT ck_tescing_deshecha CHECK ((COALESCE(activa,0) = 1 AND deshecho_por IS NULL AND deshecho_en IS NULL AND motivo_deshacer IS NULL) OR (activa IS NULL AND deshecho_por IS NOT NULL AND deshecho_en IS NOT NULL AND motivo_deshacer IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_deshacer)) > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
