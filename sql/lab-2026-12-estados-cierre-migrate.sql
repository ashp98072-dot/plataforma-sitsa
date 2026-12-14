-- MIL-ACEL-05 §2–4 — estados financieros persistentes, cierre/apertura y lotes de saldos iniciales. SOLO LABORATORIO; repetible. Sin datos reales ni reglas contables definitivas.
-- Requiere: cont_entidades, cont_cuentas, cont_asientos, usuarios. No modifica tablas existentes.

CREATE TABLE IF NOT EXISTS cont_estado_clasificacion (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL,
  grupo VARCHAR(10) NOT NULL, seccion VARCHAR(60) NOT NULL, orden INT NOT NULL DEFAULT 0,
  es_efectivo TINYINT NOT NULL DEFAULT 0, flujo_categoria VARCHAR(14) NULL,
  actualizado_por INT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id, cuenta_id),
  CONSTRAINT fk_estcl_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_estcl_grupo CHECK (grupo IN ('ACTIVO','PASIVO','PATRIMONIO','INGRESO','GASTO')),
  CONSTRAINT ck_estcl_flujo CHECK (flujo_categoria IS NULL OR flujo_categoria IN ('OPERACION','INVERSION','FINANCIAMIENTO')),
  CONSTRAINT ck_estcl_efectivo CHECK (es_efectivo IN (0,1) AND (es_efectivo = 0 OR (grupo = 'ACTIVO' AND flujo_categoria IS NULL))),
  CONSTRAINT ck_estcl_seccion CHECK (CHAR_LENGTH(TRIM(seccion)) > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cont_estado_snapshots (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  tipo VARCHAR(24) NOT NULL, desde DATE NOT NULL, hasta DATE NOT NULL,
  config_huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  datos JSON NOT NULL, creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_snap (empresa_id, entidad_id, tipo, desde, hasta, huella), KEY ix_snap_lista (empresa_id, entidad_id, tipo, hasta, id),
  CONSTRAINT fk_snap_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_snap_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_snap_tipo CHECK (tipo IN ('BALANCE_GENERAL','ESTADO_RESULTADOS','FLUJO_EFECTIVO','CAMBIOS_PATRIMONIO','BALANCE_COMPROBACION')),
  CONSTRAINT ck_snap_rango CHECK (desde <= hasta), CONSTRAINT ck_snap_json CHECK (JSON_VALID(datos))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_snap_sin_update; DROP TRIGGER IF EXISTS trg_snap_sin_delete;
CREATE TRIGGER trg_snap_sin_update BEFORE UPDATE ON cont_estado_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_estado_snapshots es de solo inserción';
CREATE TRIGGER trg_snap_sin_delete BEFORE DELETE ON cont_estado_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_estado_snapshots es de solo inserción';

CREATE TABLE IF NOT EXISTS cont_cierres (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  tipo VARCHAR(8) NOT NULL, desde DATE NOT NULL, hasta DATE NOT NULL, siguiente_desde DATE NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'EJECUTADO', activo TINYINT NULL DEFAULT 1,
  asiento_cierre_id INT NULL, asiento_reverso_id INT NULL, resultado DECIMAL(14,2) NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, evidencia JSON NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revertido_por INT NULL, revertido_en DATETIME NULL, motivo_reverso VARCHAR(300) NULL,
  UNIQUE KEY uq_cierre_activo (empresa_id, entidad_id, tipo, desde, hasta, activo), UNIQUE KEY uq_cierre_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_cierre_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cierre_asiento FOREIGN KEY (empresa_id, entidad_id, asiento_cierre_id) REFERENCES cont_asientos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cierre_reverso FOREIGN KEY (empresa_id, entidad_id, asiento_reverso_id) REFERENCES cont_asientos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cierre_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_cierre_tipo CHECK (tipo IN ('MENSUAL','ANUAL')), CONSTRAINT ck_cierre_estado CHECK ((estado = 'EJECUTADO' AND activo = 1) OR (estado = 'REVERTIDO' AND activo IS NULL)),
  CONSTRAINT ck_cierre_rango CHECK (desde <= hasta), CONSTRAINT ck_cierre_json CHECK (JSON_VALID(evidencia))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cierre_solo_reverso; DROP TRIGGER IF EXISTS trg_cierre_sin_delete;
CREATE TRIGGER trg_cierre_solo_reverso BEFORE UPDATE ON cont_cierres FOR EACH ROW
  IF NOT (NEW.empresa_id <=> OLD.empresa_id AND NEW.entidad_id <=> OLD.entidad_id AND NEW.tipo <=> OLD.tipo AND NEW.desde <=> OLD.desde AND NEW.hasta <=> OLD.hasta AND NEW.siguiente_desde <=> OLD.siguiente_desde
      AND NEW.asiento_cierre_id <=> OLD.asiento_cierre_id AND NEW.resultado <=> OLD.resultado AND NEW.huella <=> OLD.huella AND NEW.creado_por <=> OLD.creado_por AND NEW.creado_en <=> OLD.creado_en)
    OR OLD.estado <> 'EJECUTADO' OR NEW.estado <> 'REVERTIDO' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cierres: solo se permite pasar de EJECUTADO a REVERTIDO'; END IF;
CREATE TRIGGER trg_cierre_sin_delete BEFORE DELETE ON cont_cierres FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cierres no se borra';

CREATE TABLE IF NOT EXISTS cont_cierre_saldos (
  cierre_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL,
  debe DECIMAL(14,2) NOT NULL, haber DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (cierre_id, cuenta_id),
  CONSTRAINT fk_cierre_saldo_cierre FOREIGN KEY (empresa_id, entidad_id, cierre_id) REFERENCES cont_cierres(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cierre_saldo_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_cierre_saldo CHECK (debe >= 0 AND haber >= 0 AND (debe = 0 OR haber = 0))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_cierre_saldo_sin_update; DROP TRIGGER IF EXISTS trg_cierre_saldo_sin_delete;
CREATE TRIGGER trg_cierre_saldo_sin_update BEFORE UPDATE ON cont_cierre_saldos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cierre_saldos es de solo inserción';
CREATE TRIGGER trg_cierre_saldo_sin_delete BEFORE DELETE ON cont_cierre_saldos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_cierre_saldos es de solo inserción';

CREATE TABLE IF NOT EXISTS cont_lotes_saldos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, formato VARCHAR(30) NOT NULL, fecha_corte DATE NOT NULL, moneda CHAR(3) NOT NULL,
  lineas INT NOT NULL, rechazadas INT NOT NULL, total_debe DECIMAL(16,2) NOT NULL, total_haber DECIMAL(16,2) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'IMPORTADO', activo TINYINT NULL DEFAULT 1, asiento_id INT NULL, asiento_reverso_id INT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, revertido_por INT NULL, revertido_en DATETIME NULL, motivo_reverso VARCHAR(300) NULL,
  UNIQUE KEY uq_lote_huella_activo (empresa_id, entidad_id, huella, activo), UNIQUE KEY uq_lote_corte_activo (empresa_id, entidad_id, fecha_corte, activo), UNIQUE KEY uq_lote_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_lote_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_lote_asiento FOREIGN KEY (empresa_id, entidad_id, asiento_id) REFERENCES cont_asientos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_lote_reverso FOREIGN KEY (empresa_id, entidad_id, asiento_reverso_id) REFERENCES cont_asientos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_lote_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT ck_lote_estado CHECK ((estado = 'IMPORTADO' AND activo = 1) OR (estado = 'REVERTIDO' AND activo IS NULL)), CONSTRAINT ck_lote_cuadre CHECK (total_debe = total_haber)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_lote_solo_reverso; DROP TRIGGER IF EXISTS trg_lote_sin_delete;
CREATE TRIGGER trg_lote_solo_reverso BEFORE UPDATE ON cont_lotes_saldos FOR EACH ROW
  IF NOT (NEW.empresa_id <=> OLD.empresa_id AND NEW.entidad_id <=> OLD.entidad_id AND NEW.huella <=> OLD.huella AND NEW.fecha_corte <=> OLD.fecha_corte AND NEW.lineas <=> OLD.lineas AND NEW.rechazadas <=> OLD.rechazadas
      AND NEW.total_debe <=> OLD.total_debe AND NEW.total_haber <=> OLD.total_haber AND NEW.asiento_id <=> OLD.asiento_id AND NEW.creado_por <=> OLD.creado_por)
    OR OLD.estado <> 'IMPORTADO' OR NEW.estado <> 'REVERTIDO' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_lotes_saldos: solo se permite pasar de IMPORTADO a REVERTIDO'; END IF;
CREATE TRIGGER trg_lote_sin_delete BEFORE DELETE ON cont_lotes_saldos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_lotes_saldos no se borra';

CREATE TABLE IF NOT EXISTS cont_lotes_saldos_lineas (
  lote_id INT NOT NULL, linea_no INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo_cuenta VARCHAR(40) NOT NULL, cuenta_id INT NULL, debe DECIMAL(14,2) NOT NULL DEFAULT 0, haber DECIMAL(14,2) NOT NULL DEFAULT 0,
  estado VARCHAR(10) NOT NULL, motivo VARCHAR(200) NULL,
  PRIMARY KEY (lote_id, linea_no),
  CONSTRAINT fk_lote_linea FOREIGN KEY (empresa_id, entidad_id, lote_id) REFERENCES cont_lotes_saldos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_lote_linea_estado CHECK ((estado = 'ACEPTADA' AND cuenta_id IS NOT NULL AND motivo IS NULL) OR (estado = 'RECHAZADA' AND motivo IS NOT NULL))
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_lote_linea_sin_update; DROP TRIGGER IF EXISTS trg_lote_linea_sin_delete;
CREATE TRIGGER trg_lote_linea_sin_update BEFORE UPDATE ON cont_lotes_saldos_lineas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_lotes_saldos_lineas es de solo inserción';
CREATE TRIGGER trg_lote_linea_sin_delete BEFORE DELETE ON cont_lotes_saldos_lineas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'cont_lotes_saldos_lineas es de solo inserción';
