-- MIL-ACEL-08 §6 — Infraestructura multimoneda CONFIGURABLE. SOLO LABORATORIO (bases desechables); NO aplicar a bases reales sin preflight y autorización.
-- No convierte nada automáticamente ni altera cont_asientos/cont_cxc/cont_cxp. Aislamiento por empresa Y entidad fiscal en todas las claves.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_monedas (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo CHAR(3) NOT NULL, nombre VARCHAR(80) NOT NULL, decimales TINYINT NOT NULL DEFAULT 2, activa TINYINT(1) NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_moneda (empresa_id, entidad_id, codigo), CHECK (decimales BETWEEN 0 AND 4)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_moneda_config (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, moneda_funcional CHAR(3) NOT NULL, moneda_operativa CHAR(3) NOT NULL,
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id)
) ENGINE=InnoDB;
-- Tipos de cambio: INMUTABLES (una corrección es una versión nueva); `fuente` y `tipo_fuente` documentan la procedencia.
CREATE TABLE IF NOT EXISTS cont_tipos_cambio (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  moneda_origen CHAR(3) NOT NULL, moneda_destino CHAR(3) NOT NULL, fecha DATE NOT NULL, version INT NOT NULL DEFAULT 1,
  tasa DECIMAL(20,10) NOT NULL, tipo_fuente VARCHAR(20) NOT NULL, fuente VARCHAR(120) NOT NULL, referencia VARCHAR(120) NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_tc (empresa_id, entidad_id, moneda_origen, moneda_destino, fecha, version), CHECK (tasa > 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_conversiones (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  moneda_origen CHAR(3) NOT NULL, monto_original DECIMAL(20,4) NOT NULL, moneda_destino CHAR(3) NOT NULL, monto_equivalente DECIMAL(20,4) NOT NULL,
  tipo_cambio_id INT NOT NULL, redondeo VARCHAR(12) NOT NULL, referencia_tipo VARCHAR(40) NULL, referencia_id VARCHAR(60) NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_conv_ref (empresa_id, entidad_id, referencia_tipo, referencia_id),
  CONSTRAINT fk_conv_tc FOREIGN KEY (tipo_cambio_id) REFERENCES cont_tipos_cambio(id)
) ENGINE=InnoDB;
-- Regla EXPLÍCITA de diferencia cambiaria: sin regla activa no se calcula ni se propone cuenta alguna.
CREATE TABLE IF NOT EXISTS cont_dif_cambio_reglas (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_ganancia_id INT NOT NULL, cuenta_perdida_id INT NOT NULL,
  redondeo VARCHAR(12) NOT NULL DEFAULT 'HALF_UP', activa TINYINT(1) NOT NULL DEFAULT 1,
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id)
) ENGINE=InnoDB;
-- Historial de modificaciones (solo inserciones): quién cambió qué y cuándo en catálogo, configuración, tasas, conversiones y regla de diferencia cambiaria.
CREATE TABLE IF NOT EXISTS cont_moneda_historial (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  objeto VARCHAR(20) NOT NULL, referencia VARCHAR(60) NOT NULL, accion VARCHAR(20) NOT NULL, detalle JSON NOT NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_mon_hist (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
