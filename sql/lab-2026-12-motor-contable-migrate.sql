-- MIL-ACEL-04 — Generalización de cont_eventos (opción B) + motor de contabilización. SOLO LABORATORIO (bases desechables).
-- NO aplicar a bases reales: requiere preflight, ventana de mantenimiento, respaldo verificado y autorización explícita.
-- Repetible: DROP ... IF EXISTS / ADD ... IF NOT EXISTS / CREATE ... IF NOT EXISTS. Orden: lab-...-precheck.sql → este archivo → lab-...-postcheck.sql. Recuperación: lab-...-rollback.sql.
-- Compatibilidad: las filas existentes (FACTURA_EMITIDA, RETENCION_NO_EMITIDA, COBRO_CONFIRMADO bloqueado) conservan columnas, claves y reglas; ninguna fila se modifica.
SET NAMES utf8mb4;

-- 1) Reglas contables versionadas (append-only salvo la transición de estado) y resolución de cuentas por rol del motor.
CREATE TABLE IF NOT EXISTS cont_reglas (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  tipo_evento VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, version INT NOT NULL,
  estado VARCHAR(10) NOT NULL, moneda CHAR(3) NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cont_regla_version (empresa_id, entidad_id, tipo_evento, version),
  UNIQUE KEY uq_cont_regla_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_cont_regla_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cont_regla_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_cont_regla_estado CHECK (estado IN ('SINTETICA','PROPUESTA','APROBADA','RETIRADA')),
  CONSTRAINT ck_cont_regla_version CHECK (version >= 1),
  CONSTRAINT ck_cont_regla_tipo CHECK (tipo_evento REGEXP '^[A-Z][A-Z0-9_]{2,39}$' AND tipo_evento NOT IN ('FACTURA_EMITIDA','COBRO_CONFIRMADO','RETENCION_NO_EMITIDA','REVERSO'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS cont_regla_lineas (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, regla_id INT NOT NULL,
  orden TINYINT NOT NULL, rol VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, lado VARCHAR(5) NOT NULL, concepto VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  UNIQUE KEY uq_cont_regla_linea (regla_id, orden),
  CONSTRAINT fk_cont_regla_linea FOREIGN KEY (empresa_id, entidad_id, regla_id) REFERENCES cont_reglas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_cont_regla_lado CHECK (lado IN ('DEBE','HABER')),
  CONSTRAINT ck_cont_regla_orden CHECK (orden BETWEEN 1 AND 50),
  CONSTRAINT ck_cont_regla_concepto CHECK (concepto REGEXP '^[A-Z][A-Z0-9_]{0,39}$' AND rol REGEXP '^[A-Z][A-Z0-9_]{0,39}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Roles propios del motor (cont_cuentas_rol está limitada por CHECK a los ocho roles de Facturación y es de Codex; se unificarán por coordinación).
CREATE TABLE IF NOT EXISTS cont_cuentas_rol_motor (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, rol VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, cuenta_id INT NOT NULL, activa TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_cont_rol_motor (empresa_id, entidad_id, rol),
  CONSTRAINT fk_cont_rol_motor_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_cont_rol_motor_rol CHECK (rol IN ('PROVEEDORES','BANCOS')),
  CONSTRAINT ck_cont_rol_motor_activa CHECK (activa IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
DROP TRIGGER IF EXISTS trg_cont_regla_lineas_sin_update;
CREATE TRIGGER trg_cont_regla_lineas_sin_update BEFORE UPDATE ON cont_regla_lineas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_regla_lineas es de solo inserción: crea una versión nueva de la regla';
DROP TRIGGER IF EXISTS trg_cont_regla_lineas_sin_delete;
CREATE TRIGGER trg_cont_regla_lineas_sin_delete BEFORE DELETE ON cont_regla_lineas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_regla_lineas es de solo inserción: crea una versión nueva de la regla';
DROP TRIGGER IF EXISTS trg_cont_reglas_solo_estado;
CREATE TRIGGER trg_cont_reglas_solo_estado BEFORE UPDATE ON cont_reglas FOR EACH ROW
  IF NOT (NEW.empresa_id <=> OLD.empresa_id AND NEW.entidad_id <=> OLD.entidad_id AND NEW.tipo_evento <=> OLD.tipo_evento AND NEW.version <=> OLD.version AND NEW.moneda <=> OLD.moneda AND NEW.creado_por <=> OLD.creado_por)
    OR (OLD.estado = 'RETIRADA' AND NEW.estado <> 'RETIRADA') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_reglas: solo puede cambiar el estado, y una regla RETIRADA no vuelve a usarse'; END IF;
DROP TRIGGER IF EXISTS trg_cont_reglas_sin_delete;
CREATE TRIGGER trg_cont_reglas_sin_delete BEFORE DELETE ON cont_reglas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_reglas no se borra';

-- 2) cont_eventos: origen generalizado + reverso. Las filas actuales no cambian.
ALTER TABLE cont_eventos
  MODIFY COLUMN factura_id INT NULL,
  ADD COLUMN IF NOT EXISTS origen_tipo VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER evento_origen_id,
  ADD COLUMN IF NOT EXISTS origen_id BIGINT NULL AFTER origen_tipo,
  ADD COLUMN IF NOT EXISTS reverso_de_id INT NULL AFTER origen_id,
  ADD COLUMN IF NOT EXISTS moneda CHAR(3) NULL AFTER reverso_de_id,
  ADD COLUMN IF NOT EXISTS regla_id INT NULL AFTER moneda;
ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_tipo;
ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_origen;
ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_origen_legacy;
ALTER TABLE cont_eventos DROP CONSTRAINT IF EXISTS ck_cont_evento_forma;
ALTER TABLE cont_eventos DROP FOREIGN KEY IF EXISTS fk_cont_evento_reverso;
ALTER TABLE cont_eventos DROP FOREIGN KEY IF EXISTS fk_cont_evento_regla;
ALTER TABLE cont_eventos
  ADD UNIQUE INDEX IF NOT EXISTS uq_cont_evento_id (empresa_id, entidad_id, id),
  ADD UNIQUE INDEX IF NOT EXISTS uq_cont_evento_origen_gen (empresa_id, entidad_id, tipo_evento, origen_tipo, origen_id),
  ADD UNIQUE INDEX IF NOT EXISTS uq_cont_evento_reverso (empresa_id, entidad_id, reverso_de_id),
  ADD INDEX IF NOT EXISTS idx_cont_evento_regla (empresa_id, entidad_id, regla_id);
ALTER TABLE cont_eventos
  ADD CONSTRAINT fk_cont_evento_reverso FOREIGN KEY (empresa_id, entidad_id, reverso_de_id) REFERENCES cont_eventos(empresa_id, entidad_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT fk_cont_evento_regla FOREIGN KEY (empresa_id, entidad_id, regla_id) REFERENCES cont_reglas(empresa_id, entidad_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  -- Las filas de factura conservan exactamente su regla anterior (COBRO_CONFIRMADO sigue bloqueado por el helper); las demás exigen origen tipado, moneda y, si son REVERSO, el evento revertido.
  ADD CONSTRAINT ck_cont_evento_origen_legacy CHECK (factura_id IS NULL OR (tipo_evento = 'FACTURA_EMITIDA' AND evento_origen_id IS NULL) OR (tipo_evento = 'RETENCION_NO_EMITIDA' AND evento_origen_id IS NOT NULL) OR tipo_evento = 'COBRO_CONFIRMADO'),
  ADD CONSTRAINT ck_cont_evento_forma CHECK (
    (factura_id IS NOT NULL AND origen_tipo IS NULL AND origen_id IS NULL AND reverso_de_id IS NULL AND moneda IS NULL AND regla_id IS NULL AND tipo_evento IN ('FACTURA_EMITIDA','COBRO_CONFIRMADO','RETENCION_NO_EMITIDA'))
    OR (factura_id IS NULL AND evento_origen_id IS NULL AND origen_tipo IS NOT NULL AND origen_id IS NOT NULL AND moneda IS NOT NULL
        AND tipo_evento NOT IN ('FACTURA_EMITIDA','COBRO_CONFIRMADO','RETENCION_NO_EMITIDA') AND tipo_evento REGEXP '^[A-Z][A-Z0-9_]{2,39}$' AND origen_tipo REGEXP '^[A-Z][A-Z0-9_]{2,39}$'
        AND ((tipo_evento = 'REVERSO' AND reverso_de_id IS NOT NULL AND regla_id IS NULL) OR (tipo_evento <> 'REVERSO' AND reverso_de_id IS NULL AND regla_id IS NOT NULL))));
DROP TRIGGER IF EXISTS trg_cont_evento_sin_update;
CREATE TRIGGER trg_cont_evento_sin_update BEFORE UPDATE ON cont_eventos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_eventos es de solo inserción: corrige con un REVERSO';
DROP TRIGGER IF EXISTS trg_cont_evento_sin_delete;
CREATE TRIGGER trg_cont_evento_sin_delete BEFORE DELETE ON cont_eventos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_eventos es de solo inserción: corrige con un REVERSO';
