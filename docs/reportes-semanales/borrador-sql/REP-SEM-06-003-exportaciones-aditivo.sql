-- REP-SEM-06-003 (F5) — trazabilidad de exportaciones Excel y de la configuración de exportación por cliente. PROPUESTA ADITIVA para revisión.
-- Solo CREATE TABLE IF NOT EXISTS sobre tablas rep_*: no altera ninguna tabla existente. Probada ÚNICAMENTE en MariaDB desechable (arnés rep_sem_arnes_*). NO se aplica a ninguna base real sin autorización explícita.
-- Requiere: REP-SEM-03-001 (modelo), 06-001 (tarifas) y 06-002 (economía). Las tablas son APPEND-ONLY: la aplicación solo inserta.

-- Cada exportación deja un registro: quién, cuándo, qué audiencia, con qué versión del reporte y configuración, totales y huellas de datos y archivo. El archivo NO se guarda (se puede regenerar
-- con los mismos datos registrados); la huella permite comprobar que un archivo recibido corresponde a una exportación registrada.
CREATE TABLE IF NOT EXISTS rep_exportaciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  codigo CHAR(36) NOT NULL,
  reporte_id INT NOT NULL,
  audiencia ENUM('CLIENTE','INTERNO') NOT NULL,
  formato VARCHAR(20) NOT NULL,
  estado_reporte ENUM('BORRADOR','EN_REVISION','APROBADO','ANULADO') NOT NULL,
  version_reporte INT NOT NULL,
  preliminar TINYINT(1) NOT NULL,
  lineas INT NOT NULL,
  incluidas INT NOT NULL,
  pendientes INT NOT NULL,
  total DECIMAL(14,2) NOT NULL,
  huella_datos CHAR(64) NOT NULL,
  huella_archivo CHAR(64) NOT NULL,
  config_json JSON NOT NULL,
  nombre_archivo VARCHAR(120) NOT NULL,
  bytes INT NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_repexp_codigo (empresa_id, codigo),
  KEY idx_repexp_reporte (empresa_id, reporte_id, id),
  CONSTRAINT ck_repexp_json CHECK (JSON_VALID(config_json)),
  CONSTRAINT ck_repexp_total CHECK (total >= 0),
  CONSTRAINT fk_repexp_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial de cambios de la configuración de exportación de una plantilla (columnas y formato por cliente), con motivo y usuario.
CREATE TABLE IF NOT EXISTS rep_plantilla_exportacion_historial (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  plantilla_id INT NOT NULL,
  formato_anterior VARCHAR(40) NULL,
  formato_nuevo VARCHAR(40) NOT NULL,
  config_anterior_json JSON NULL,
  config_nueva_json JSON NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_repplexp_plantilla (empresa_id, plantilla_id, id),
  CONSTRAINT ck_repplexp_json CHECK ((config_anterior_json IS NULL OR JSON_VALID(config_anterior_json)) AND JSON_VALID(config_nueva_json)),
  CONSTRAINT fk_repplexp_plantilla FOREIGN KEY (empresa_id, plantilla_id) REFERENCES rep_plantillas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
