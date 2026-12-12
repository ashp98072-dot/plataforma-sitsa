-- REP-SEM-08-001 (F6) — revisión, autorización y aprobación de Reportes Semanales. PROPUESTA ADITIVA para revisión.
-- Solo CREATE TABLE IF NOT EXISTS sobre tablas rep_* NUEVAS: no altera ninguna tabla existente (rep_reportes ya tiene estado, versión y campos de aprobación/anulación).
-- Probada ÚNICAMENTE en MariaDB desechable (arnés rep_sem_arnes_*). NO se aplica a ninguna base real sin autorización explícita.
-- Requiere: REP-SEM-03-001 (modelo), 06-001 (tarifas), 06-002 (economía). Las tablas marcadas APPEND-ONLY solo se insertan (los disparadores de REP-SEM-08-002 lo imponen).

-- Diario APPEND-ONLY de operaciones de revisión/aprobación. Cada fila es una transición: quién, cuándo, de qué estado a cuál, con qué versión, y —al enviar y al aprobar— la HUELLA canónica del contenido
-- económico y la INSTANTÁNEA congelada (contenido_json) con la que se calculó. La huella aprobada protege importes, atribución fiscal y configuración económica relevante.
-- Idempotencia por (empresa, clave): la misma clave con la misma solicitud devuelve el resultado guardado; con otra solicitud ⇒ conflicto.
CREATE TABLE IF NOT EXISTS rep_aprobaciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  reporte_id INT NOT NULL,
  accion ENUM('ENVIAR','DEVOLVER','APROBAR','ANULAR') NOT NULL,
  clave VARCHAR(64) NOT NULL,
  huella_solicitud CHAR(64) NOT NULL,
  estado_antes ENUM('BORRADOR','EN_REVISION','APROBADO','ANULADO') NOT NULL,
  estado_despues ENUM('BORRADOR','EN_REVISION','APROBADO','ANULADO') NOT NULL,
  version_antes INT NOT NULL,
  version_despues INT NOT NULL,
  huella_contenido CHAR(64) NULL,
  total DECIMAL(14,2) NULL,
  lineas INT NULL,
  contenido_json JSON NULL,
  politica_json JSON NULL,
  motivo VARCHAR(300) NULL,
  resultado_json JSON NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_repapr_clave (empresa_id, clave),
  KEY idx_repapr_reporte (empresa_id, reporte_id, id),
  CONSTRAINT ck_repapr_json CHECK (JSON_VALID(resultado_json) AND (contenido_json IS NULL OR JSON_VALID(contenido_json)) AND (politica_json IS NULL OR JSON_VALID(politica_json))),
  CONSTRAINT ck_repapr_huella CHECK (accion NOT IN ('ENVIAR','APROBAR') OR (huella_contenido IS NOT NULL AND total IS NOT NULL AND contenido_json IS NOT NULL)),
  CONSTRAINT ck_repapr_motivo CHECK (accion NOT IN ('DEVOLVER','ANULAR') OR motivo IS NOT NULL),
  CONSTRAINT ck_repapr_total CHECK (total IS NULL OR total >= 0),
  CONSTRAINT fk_repapr_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Autorización INDEPENDIENTE de ajustes y cortesías (APPEND-ONLY): quién autorizó cada evento de rep_linea_eco_historial. Solo la registra un usuario distinto del autor del ajuste.
CREATE TABLE IF NOT EXISTS rep_ajuste_autorizaciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  reporte_id INT NOT NULL,
  linea_id INT NOT NULL,
  historial_id BIGINT NOT NULL,
  autor_id INT NOT NULL,
  autorizado_por INT NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_repaju_evento (empresa_id, historial_id),
  KEY idx_repaju_reporte (empresa_id, reporte_id, id),
  CONSTRAINT ck_repaju_distinto CHECK (autorizado_por <> autor_id),
  CONSTRAINT fk_repaju_reporte FOREIGN KEY (empresa_id, reporte_id) REFERENCES rep_reportes(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_repaju_historial FOREIGN KEY (historial_id) REFERENCES rep_linea_eco_historial(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Política de segregación de funciones por empresa. SIN FILA ⇒ rige la PROPUESTA administrativa (ambas reglas activas). `ratificada` = 1 solo cuando Administración la confirma; cualquier cambio de las
-- reglas la devuelve a 0. PENDIENTE DE RATIFICACIÓN ADMINISTRATIVA antes de producción.
CREATE TABLE IF NOT EXISTS rep_politica_aprobacion (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  segregar_preparador_aprobador TINYINT(1) NOT NULL DEFAULT 1,
  ajustes_autorizacion_independiente TINYINT(1) NOT NULL DEFAULT 1,
  ratificada TINYINT(1) NOT NULL DEFAULT 0,
  ratificada_por INT NULL,
  ratificada_en DATETIME NULL,
  version INT NOT NULL DEFAULT 1,
  actualizado_por INT NOT NULL,
  actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reppol_empresa (empresa_id),
  CONSTRAINT ck_reppol_flags CHECK (segregar_preparador_aprobador IN (0,1) AND ajustes_autorizacion_independiente IN (0,1) AND ratificada IN (0,1)),
  CONSTRAINT ck_reppol_ratif CHECK (ratificada = 0 OR (ratificada_por IS NOT NULL AND ratificada_en IS NOT NULL)),
  CONSTRAINT fk_reppol_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial APPEND-ONLY de cambios de la política.
CREATE TABLE IF NOT EXISTS rep_politica_aprobacion_historial (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  version_resultante INT NOT NULL,
  antes_json JSON NULL,
  despues_json JSON NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_reppolh_empresa (empresa_id, id),
  CONSTRAINT ck_reppolh_json CHECK ((antes_json IS NULL OR JSON_VALID(antes_json)) AND JSON_VALID(despues_json)),
  CONSTRAINT fk_reppolh_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
