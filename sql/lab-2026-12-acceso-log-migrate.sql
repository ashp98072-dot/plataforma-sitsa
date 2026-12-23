-- MIL-CONSOL-17 R04 (LABORATORIO — NO se ejecuta en bases reales sin autorización explícita). Bitácora de ACCESOS de lectura a los módulos financieros.
-- Insert-only: UPDATE y DELETE se rechazan por disparador (historial inmutable). Sin datos sensibles: solo usuario, empresa, entidad, módulo, recurso, acción y resultado.
-- La retención es un parámetro de la organización (no se purga desde la aplicación).
CREATE TABLE IF NOT EXISTS cont_acceso_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  entidad_id INT NULL,
  usuario_id INT NOT NULL,
  modulo VARCHAR(40) NOT NULL,
  recurso VARCHAR(80) NOT NULL,
  accion VARCHAR(20) NOT NULL DEFAULT 'LECTURA',
  resultado VARCHAR(12) NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_acc_empresa_fecha (empresa_id, creado_en),
  KEY idx_acc_usuario (empresa_id, usuario_id, creado_en),
  KEY idx_acc_entidad (empresa_id, entidad_id, creado_en),
  CONSTRAINT ck_acc_resultado CHECK (resultado IN ('PERMITIDO','DENEGADO'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_acc_bu;
CREATE TRIGGER trg_acc_bu BEFORE UPDATE ON cont_acceso_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ACCESO_LOG_INMUTABLE: la bitácora de accesos no se modifica';
DROP TRIGGER IF EXISTS trg_acc_bd;
CREATE TRIGGER trg_acc_bd BEFORE DELETE ON cont_acceso_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ACCESO_LOG_INMUTABLE: la bitácora de accesos no se borra';
