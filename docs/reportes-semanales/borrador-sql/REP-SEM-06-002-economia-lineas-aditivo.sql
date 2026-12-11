-- REP-SEM-06-002 (F4c) — persistencia económica de las líneas de Reportes Semanales. PROPUESTA ADITIVA para revisión.
-- Solo CREATE TABLE IF NOT EXISTS sobre tablas rep_*: no altera ninguna tabla existente (ni rep_reporte_lineas, ni Programación, Flota, Facturación o CxC).
-- Probada ÚNICAMENTE en MariaDB desechable (arnés rep_sem_arnes_*). NO se aplica a ninguna base real sin autorización explícita.
-- Requiere: REP-SEM-03-001 (modelo) y REP-SEM-06-001 (tarifas). Las columnas económicas vigentes de la línea (tarifa_id, tarifa_unitaria, monto_calculado, monto_final, ajustada, modo_calculo,
-- tarifa_origen) ya existen en rep_reporte_lineas; aquí solo se añade lo que falta como TABLAS LATERALES.

-- Diario de operaciones económicas (idempotencia por empresa+clave). Una clave se consume solo con éxito.
CREATE TABLE IF NOT EXISTS rep_eco_operaciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  clave VARCHAR(64) NOT NULL,
  tipo ENUM('CALCULAR','CORREGIR') NOT NULL,
  reporte_id INT NOT NULL,
  huella CHAR(64) NOT NULL,
  resultado_json JSON NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_repecoop_clave (empresa_id, clave),
  CONSTRAINT ck_repecoop_json CHECK (JSON_VALID(resultado_json)),
  CONSTRAINT fk_repecoop_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Estado económico ACTUAL de la línea (1:1): resultado del último cálculo, huella de las entradas con que se calculó (para detectar información desfasada), cortesía y moneda confirmada.
CREATE TABLE IF NOT EXISTS rep_linea_economia (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  estado_calculo ENUM('SIN_CALCULAR','TARIFADA','SIN_TARIFA','SIN_KM','AMBIGUA','MONEDA_NO_SOPORTADA','MONEDA_NO_DETERMINADA','MONTO_CERO','ENTRADA_INVALIDA') NOT NULL DEFAULT 'SIN_CALCULAR',
  detalle_json JSON NULL,
  huella_entrada CHAR(64) NULL,
  calculo_id BIGINT NULL,
  calculada_en DATETIME NULL,
  cortesia TINYINT(1) NOT NULL DEFAULT 0,
  moneda_confirmada CHAR(3) NULL,
  moneda_confirmada_motivo VARCHAR(300) NULL,
  moneda_confirmada_por INT NULL,
  version_fila INT NOT NULL DEFAULT 1,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_replineco_linea (empresa_id, linea_id),
  CONSTRAINT ck_replineco_cortesia CHECK (cortesia IN (0,1)),
  CONSTRAINT ck_replineco_moneda CHECK (moneda_confirmada IS NULL OR (moneda_confirmada = 'GTQ' AND moneda_confirmada_motivo IS NOT NULL AND moneda_confirmada_por IS NOT NULL)),
  CONSTRAINT ck_replineco_json CHECK (detalle_json IS NULL OR JSON_VALID(detalle_json)),
  CONSTRAINT fk_replineco_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial APPEND-ONLY de cálculos: cada cálculo con sus entradas y la tarifa (inmutable) usada. Un reporte aprobado conserva así la tarifa con que se calculó.
CREATE TABLE IF NOT EXISTS rep_linea_calculos (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  operacion_clave VARCHAR(64) NOT NULL,
  estado ENUM('TARIFADA','SIN_TARIFA','SIN_KM','AMBIGUA','MONEDA_NO_SOPORTADA','MONEDA_NO_DETERMINADA','MONTO_CERO','ENTRADA_INVALIDA') NOT NULL,
  modo ENUM('FIJA','POR_KM') NULL,
  tarifa_id INT NULL,
  tarifa_unitaria DECIMAL(14,4) NULL,
  km INT NULL,
  monto_calculado DECIMAL(14,2) NULL,
  moneda CHAR(3) NULL,
  huella_entrada CHAR(64) NOT NULL,
  entrada_json JSON NOT NULL,
  detalle_json JSON NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_replcal_linea (empresa_id, linea_id, id),
  CONSTRAINT ck_replcal_json CHECK (JSON_VALID(entrada_json) AND (detalle_json IS NULL OR JSON_VALID(detalle_json))),
  CONSTRAINT fk_replcal_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_replcal_tarifa FOREIGN KEY (empresa_id, tarifa_id) REFERENCES rep_tarifas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial APPEND-ONLY de ajustes y correcciones autorizados: valor original y valor nuevo, motivo, quién y quién autorizó.
CREATE TABLE IF NOT EXISTS rep_linea_eco_historial (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  linea_id INT NOT NULL,
  tipo ENUM('AJUSTE_MONTO','CORTESIA','REVERTIR_AJUSTE','CONFIRMAR_MONEDA','CORREGIR_KM','CORREGIR_TAMANO') NOT NULL,
  monto_calculado_ref DECIMAL(14,2) NULL,
  valor_anterior VARCHAR(300) NULL,
  valor_nuevo VARCHAR(300) NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL,
  autorizado_por INT NOT NULL,
  operacion_clave VARCHAR(64) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_repleh_linea (empresa_id, linea_id, id),
  CONSTRAINT fk_repleh_linea FOREIGN KEY (empresa_id, linea_id) REFERENCES rep_reporte_lineas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
