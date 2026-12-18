-- MIL-CONSOL-07 C (I04): series y vouchers/comprobantes configurables con numeración SINTÉTICA de laboratorio. SOLO bases desechables. No usa ninguna numeración oficial.
-- Complementa (no reemplaza) el voucher de desembolso de T2: este registro es el índice configurable de comprobantes por serie, con anulación que CONSERVA el número, historial y reimpresión.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_voucher_series_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  tipo VARCHAR(10) NOT NULL, codigo VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, prefijo VARCHAR(12) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ancho TINYINT NOT NULL DEFAULT 6, siguiente INT NOT NULL DEFAULT 1, estado VARCHAR(9) NOT NULL DEFAULT 'BORRADOR', es_sintetico TINYINT(1) NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, aprobado_por INT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tvs_serie (empresa_id, entidad_id, tipo, codigo), UNIQUE KEY uq_tvs_prefijo (empresa_id, entidad_id, prefijo), UNIQUE KEY uq_tvs_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_tvs_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tvs_tipo CHECK (tipo IN ('EGRESO','INGRESO','TRASLADO','AJUSTE')), CONSTRAINT ck_tvs_estado CHECK (estado IN ('BORRADOR','ACTIVA','INACTIVA')),
  CONSTRAINT ck_tvs_ancho CHECK (ancho BETWEEN 3 AND 9), CONSTRAINT ck_tvs_siguiente CHECK (siguiente >= 1), CONSTRAINT ck_tvs_sintetico CHECK (es_sintetico = 1),
  CONSTRAINT ck_tvs_aprueba_otro CHECK (aprobado_por IS NULL OR aprobado_por <> creado_por),
  CONSTRAINT ck_tvs_activa_aprobada CHECK (estado = 'BORRADOR' OR aprobado_por IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_vouchers_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, serie_id INT NOT NULL, tipo VARCHAR(10) NOT NULL,
  numero INT NOT NULL, codigo VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  origen_tipo VARCHAR(12) NOT NULL, origen_id INT NOT NULL, concepto VARCHAR(300) NOT NULL, monto DECIMAL(14,2) NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'GENERADO', reimpresiones INT NOT NULL DEFAULT 0,
  generado_por INT NOT NULL, autorizado_por INT NULL, anulado_por INT NULL, motivo_anulacion VARCHAR(300) NULL,
  clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, version INT NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  origen_vigente VARCHAR(40) AS (IF(estado = 'ANULADO', NULL, CONCAT(origen_tipo, ':', origen_id))) VIRTUAL,
  UNIQUE KEY uq_tv_numero (empresa_id, entidad_id, serie_id, numero), UNIQUE KEY uq_tv_codigo (empresa_id, entidad_id, codigo), UNIQUE KEY uq_tv_clave (empresa_id, entidad_id, clave),
  UNIQUE KEY uq_tv_origen_vigente (empresa_id, entidad_id, tipo, origen_vigente), UNIQUE KEY uq_tv_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_tv_serie FOREIGN KEY (empresa_id, entidad_id, serie_id) REFERENCES tes_voucher_series_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tv_estado CHECK (estado IN ('GENERADO','AUTORIZADO','ANULADO')), CONSTRAINT ck_tv_origen CHECK (origen_tipo IN ('DESEMBOLSO','INGRESO','MOVIMIENTO','MANUAL')),
  CONSTRAINT ck_tv_autoriza_otro CHECK (autorizado_por IS NULL OR autorizado_por <> generado_por),
  CONSTRAINT ck_tv_autorizado CHECK (estado <> 'AUTORIZADO' OR autorizado_por IS NOT NULL),
  CONSTRAINT ck_tv_anulado CHECK (estado <> 'ANULADO' OR (anulado_por IS NOT NULL AND motivo_anulacion IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_vouchers_eventos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, voucher_id INT NULL, serie_id INT NULL,
  accion VARCHAR(30) NOT NULL, estado_anterior VARCHAR(10) NULL, estado_nuevo VARCHAR(10) NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL, detalle JSON NULL,
  creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_tve_voucher (empresa_id, entidad_id, voucher_id), KEY ix_tve_serie (empresa_id, entidad_id, serie_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
