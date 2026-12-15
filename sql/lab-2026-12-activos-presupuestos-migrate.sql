-- MIL-ACEL-09 §6 — Activos fijos (básico) y presupuestos (informativos). SOLO LABORATORIO (bases desechables); NO aplicar a bases reales.
-- No define métodos definitivos de depreciación, revaluación ni de control presupuestario: toda regla es configurable y queda marcada «no aprobada». No genera asientos.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_af_activos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, descripcion VARCHAR(200) NOT NULL, categoria VARCHAR(60) NOT NULL, ubicacion VARCHAR(100) NOT NULL,
  fecha_adquisicion DATE NOT NULL, costo DECIMAL(16,2) NOT NULL, moneda CHAR(3) NOT NULL,
  estado VARCHAR(8) NOT NULL DEFAULT 'ACTIVO', fecha_baja DATE NULL, motivo_baja VARCHAR(300) NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_af_codigo (empresa_id, entidad_id, codigo), KEY ix_af_estado (empresa_id, entidad_id, estado),
  CONSTRAINT ck_af_estado CHECK (estado IN ('ACTIVO','BAJA')), CONSTRAINT ck_af_costo CHECK (costo > 0),
  CONSTRAINT ck_af_baja CHECK ((estado='ACTIVO' AND fecha_baja IS NULL) OR (estado='BAJA' AND fecha_baja IS NOT NULL AND motivo_baja IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_af_movimientos (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, activo_id INT NOT NULL,
  tipo VARCHAR(10) NOT NULL, fecha DATE NOT NULL, detalle JSON NOT NULL, usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_afm (empresa_id, entidad_id, activo_id, id),
  CONSTRAINT ck_afm_tipo CHECK (tipo IN ('ALTA','TRASLADO','MEJORA','BAJA')),
  CONSTRAINT fk_afm_activo FOREIGN KEY (activo_id) REFERENCES cont_af_activos(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_af_reglas (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, categoria VARCHAR(60) NOT NULL,
  metodo VARCHAR(20) NOT NULL, vida_meses INT NOT NULL, residual DECIMAL(16,2) NOT NULL DEFAULT 0, inicio_en VARCHAR(16) NOT NULL,
  aprobada TINYINT(1) NOT NULL DEFAULT 0, actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id, categoria),
  CONSTRAINT ck_afr_metodo CHECK (metodo IN ('LINEA_RECTA','SIN_DEPRECIACION')), CONSTRAINT ck_afr_vida CHECK (vida_meses BETWEEN 1 AND 1200),
  CONSTRAINT ck_afr_inicio CHECK (inicio_en IN ('MES_ADQUISICION','MES_SIGUIENTE')), CONSTRAINT ck_afr_res CHECK (residual >= 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_pres_presupuestos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, ejercicio SMALLINT NOT NULL, estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR', control VARCHAR(12) NOT NULL DEFAULT 'NINGUNO',
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pres_codigo (empresa_id, entidad_id, codigo),
  CONSTRAINT ck_pres_estado CHECK (estado IN ('BORRADOR','VIGENTE','CERRADO')), CONSTRAINT ck_pres_control CHECK (control IN ('NINGUNO','ADVERTENCIA')), CONSTRAINT ck_pres_ej CHECK (ejercicio BETWEEN 2000 AND 2100)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_pres_lineas (
  presupuesto_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, mes TINYINT NOT NULL, monto DECIMAL(16,2) NOT NULL,
  PRIMARY KEY (presupuesto_id, cuenta_id, mes),
  CONSTRAINT ck_presl_mes CHECK (mes BETWEEN 1 AND 12), CONSTRAINT ck_presl_monto CHECK (monto >= 0),
  CONSTRAINT fk_presl_pres FOREIGN KEY (presupuesto_id) REFERENCES cont_pres_presupuestos(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
