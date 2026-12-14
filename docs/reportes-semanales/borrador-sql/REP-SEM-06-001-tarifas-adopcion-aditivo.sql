-- REP-SEM-06 (F4b) — PROPUESTA SQL ADITIVA para el catálogo de tarifas y la adopción controlada desde Programación.
-- NO es una migración aprobada ni se ha ejecutado en ninguna base real. Solo se prueba en bases MariaDB DESECHABLES (rep_sem_arnes_<hex>).
--  * Solo CREATE TABLE IF NOT EXISTS de tablas NUEVAS: no altera ninguna tabla existente (rep_tarifas queda tal cual), no borra ni modifica datos. Idempotente.
--  * Requiere haber instalado antes REP-SEM-03-001 (rep_tarifas, rep_reportes…) y que existan tms_clientes, tms_cliente_rutas, tms_ruta_tarifas, empresas.
--  * Nada se sincroniza solo: estas tablas solo guardan QUIÉN adoptó QUÉ fila de Programación, cuándo, con qué motivo y con qué valores de origen.

-- Idempotencia de las operaciones del catálogo (crear, reemplazar, cerrar, adoptar): misma clave + mismo contenido = misma respuesta.
CREATE TABLE IF NOT EXISTS rep_tarifa_operaciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  clave VARCHAR(64) NOT NULL,
  tipo ENUM('CREAR','REEMPLAZAR','CERRAR','ADOPTAR') NOT NULL,
  huella CHAR(64) NOT NULL,
  resultado_json JSON NOT NULL,
  usuario_id INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reptop_clave (empresa_id, clave),
  CONSTRAINT ck_reptop_json CHECK (JSON_VALID(resultado_json)),
  CONSTRAINT fk_reptop_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial append-only de cada cambio de una tarifa (valores anteriores y nuevos, motivo, usuario, autorizador). Nunca se actualiza ni se borra.
CREATE TABLE IF NOT EXISTS rep_tarifa_historial (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  tarifa_id INT NOT NULL,
  accion ENUM('CREAR','REEMPLAZAR_CIERRE','REEMPLAZAR_NUEVA','CERRAR','ADOPTAR') NOT NULL,
  operacion_clave VARCHAR(64) NOT NULL,
  detalle_json JSON NOT NULL,
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL,
  autorizado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_reptarh_tarifa (empresa_id, tarifa_id, id),
  CONSTRAINT ck_reptarh_json CHECK (JSON_VALID(detalle_json)),
  CONSTRAINT fk_reptarh_tarifa FOREIGN KEY (empresa_id, tarifa_id) REFERENCES rep_tarifas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Procedencia de una tarifa adoptada: la fila de Programación de la que salió y sus valores al adoptar. UNIQUE por fila de origen: no se adopta dos veces.
CREATE TABLE IF NOT EXISTS rep_tarifa_adopciones (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  tarifa_id INT NOT NULL,
  operacion_clave VARCHAR(64) NOT NULL,
  origen_tabla ENUM('TMS_RUTA_TARIFAS') NOT NULL,
  origen_id INT NOT NULL,
  origen_ruta_id INT NOT NULL,
  origen_monto DECIMAL(12,2) NOT NULL,
  origen_moneda VARCHAR(10) NOT NULL,
  origen_vigente_desde DATE NOT NULL,
  origen_vigente_hasta DATE NULL,
  tamano_asignado VARCHAR(20) NOT NULL DEFAULT '',
  motivo VARCHAR(300) NOT NULL,
  usuario_id INT NOT NULL,
  autorizado_por INT NOT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reptara_origen (empresa_id, origen_tabla, origen_id),
  UNIQUE KEY uq_reptara_tarifa (empresa_id, tarifa_id),
  CONSTRAINT fk_reptara_tarifa FOREIGN KEY (empresa_id, tarifa_id) REFERENCES rep_tarifas(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
