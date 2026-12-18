-- MIL-CONSOL-05 D — Idempotencia por operación del escritor de asientos de laboratorio (registrarAsientoLab). SOLO bases desechables de laboratorio.
-- Equivale a la tabla que crea scripts/ci/mil-cont06/migrar-partidas-sinteticas.mjs, para que el esquema consolidado la incluya con manifiesto.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_asiento_operacion_lab (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, operacion CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id INT NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, asiento_id INT NOT NULL,
  sesion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (empresa_id, entidad_id, operacion),
  CONSTRAINT fk_asop_asiento FOREIGN KEY (asiento_id) REFERENCES cont_asientos(id) ON DELETE RESTRICT,
  CONSTRAINT fk_asop_actor FOREIGN KEY (actor_id) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
