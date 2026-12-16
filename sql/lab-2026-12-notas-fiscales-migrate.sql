-- MIL-ACEL-18 E — Notas de crédito y débito NEUTRALES (documentos y efectos fiscales de Facturación). SOLO LABORATORIO (bases desechables): NO aplicar a bases reales sin preflight y autorización.
-- Repetible. Requiere fact_facturas (con UNIQUE (empresa_id, entidad_id, id)). No altera tablas existentes. No inventa contratos de INFILE: la certificación se hace por un puerto inyectado.
-- El efecto en la cartera (CxC) NO lo escribe Facturación: se publica en fact_notas_efectos_lab (bandeja de salida) y lo consume el escritor propietario (Codex) mediante confirmarEfectoCxcTx.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS fact_notas_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL,
  tipo VARCHAR(12) NOT NULL,
  monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  motivo VARCHAR(300) NOT NULL,
  estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_solicitud VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  referencia_emisor CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  autorizacion VARCHAR(64) NULL, serie VARCHAR(40) NULL, numero VARCHAR(40) NULL, fecha_certificacion DATETIME NULL,
  ultimo_mensaje VARCHAR(300) NULL,
  anulacion_incierta TINYINT(1) NOT NULL DEFAULT 0,
  anulado_en DATETIME NULL, anulado_por INT NULL, motivo_anulacion VARCHAR(300) NULL,
  version INT NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fnota_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_fnota_clave (empresa_id, clave_idempotencia),
  UNIQUE KEY uq_fnota_referencia (referencia_emisor),
  UNIQUE KEY uq_fnota_autorizacion (empresa_id, autorizacion),
  KEY ix_fnota_factura (empresa_id, entidad_id, factura_id, estado),
  CONSTRAINT fk_fnota_factura FOREIGN KEY (empresa_id, entidad_id, factura_id) REFERENCES fact_facturas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_fnota_tipo CHECK (tipo IN ('NOTA_CREDITO','NOTA_DEBITO')),
  CONSTRAINT ck_fnota_estado CHECK (estado IN ('BORRADOR','SOLICITADA','CERTIFICADA','RECHAZADA','INCIERTA','ANULADA')),
  CONSTRAINT ck_fnota_monto CHECK (monto > 0),
  CONSTRAINT ck_fnota_moneda CHECK (moneda = 'GTQ'),
  CONSTRAINT ck_fnota_motivo CHECK (CHAR_LENGTH(TRIM(motivo)) >= 5),
  CONSTRAINT ck_fnota_ident CHECK ((estado IN ('CERTIFICADA','ANULADA') AND autorizacion IS NOT NULL AND serie IS NOT NULL AND numero IS NOT NULL AND fecha_certificacion IS NOT NULL) OR (estado NOT IN ('CERTIFICADA','ANULADA') AND autorizacion IS NULL)),
  CONSTRAINT ck_fnota_anul CHECK ((estado = 'ANULADA' AND anulado_en IS NOT NULL AND anulado_por IS NOT NULL AND motivo_anulacion IS NOT NULL) OR (estado <> 'ANULADA' AND anulado_en IS NULL AND anulado_por IS NULL AND motivo_anulacion IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS fact_notas_historial_lab (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, nota_id INT NOT NULL,
  accion VARCHAR(30) NOT NULL, estado_antes VARCHAR(12) NULL, estado_despues VARCHAR(12) NOT NULL,
  detalle VARCHAR(500) NULL, usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_fnh_nota (empresa_id, entidad_id, nota_id, id),
  CONSTRAINT fk_fnh_nota FOREIGN KEY (empresa_id, entidad_id, nota_id) REFERENCES fact_notas_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS fact_notas_artefactos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, nota_id INT NOT NULL,
  tipo VARCHAR(3) NOT NULL, contenido LONGBLOB NOT NULL, bytes INT NOT NULL, sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  origen VARCHAR(12) NOT NULL DEFAULT 'SINTETICO', creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fna (empresa_id, entidad_id, nota_id, tipo),
  CONSTRAINT fk_fna_nota FOREIGN KEY (empresa_id, entidad_id, nota_id) REFERENCES fact_notas_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_fna_tipo CHECK (tipo IN ('XML','PDF'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS fact_notas_efectos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, nota_id INT NOT NULL, factura_id INT NOT NULL,
  efecto VARCHAR(30) NOT NULL, monto DECIMAL(14,2) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE',
  referencia_cxc VARCHAR(80) NULL, confirmado_por INT NULL, confirmado_en DATETIME NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fne (empresa_id, entidad_id, nota_id, efecto),
  KEY ix_fne_estado (empresa_id, entidad_id, estado, id),
  CONSTRAINT fk_fne_nota FOREIGN KEY (empresa_id, entidad_id, nota_id) REFERENCES fact_notas_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_fne_efecto CHECK (efecto IN ('APLICAR_NC_CXC','CARGAR_ND_CXC','REVERTIR_NC_CXC','REVERTIR_ND_CXC')),
  CONSTRAINT ck_fne_estado CHECK (estado IN ('PENDIENTE','APLICADO','CANCELADO')),
  CONSTRAINT ck_fne_monto CHECK (monto > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Inmutabilidad: la identidad económica de la nota no cambia nunca; el historial y los artefactos son solo-lectura; nada se borra.
DROP TRIGGER IF EXISTS trg_fnota_no_delete;
CREATE TRIGGER trg_fnota_no_delete BEFORE DELETE ON fact_notas_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fact_notas_lab no admite borrado';
DROP TRIGGER IF EXISTS trg_fnota_ident;
CREATE TRIGGER trg_fnota_ident BEFORE UPDATE ON fact_notas_lab FOR EACH ROW
BEGIN
  IF NEW.empresa_id <> OLD.empresa_id OR NEW.entidad_id <> OLD.entidad_id OR NEW.factura_id <> OLD.factura_id OR NEW.tipo <> OLD.tipo OR NEW.monto <> OLD.monto OR NEW.moneda <> OLD.moneda OR NEW.motivo <> OLD.motivo OR NEW.huella <> OLD.huella OR NEW.clave_idempotencia <> OLD.clave_idempotencia
    THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La identidad económica de la nota es inmutable'; END IF;
  IF OLD.estado IN ('CERTIFICADA','ANULADA') AND (NEW.autorizacion <=> OLD.autorizacion) = 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La certificación de la nota es inmutable'; END IF;
  IF OLD.estado IN ('RECHAZADA','ANULADA') AND NEW.estado <> OLD.estado THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Estado terminal'; END IF;
END;
DROP TRIGGER IF EXISTS trg_fnh_no_update;
CREATE TRIGGER trg_fnh_no_update BEFORE UPDATE ON fact_notas_historial_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fact_notas_historial_lab es inmutable';
DROP TRIGGER IF EXISTS trg_fnh_no_delete;
CREATE TRIGGER trg_fnh_no_delete BEFORE DELETE ON fact_notas_historial_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fact_notas_historial_lab es inmutable';
DROP TRIGGER IF EXISTS trg_fna_no_update;
CREATE TRIGGER trg_fna_no_update BEFORE UPDATE ON fact_notas_artefactos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fact_notas_artefactos_lab es inmutable';
DROP TRIGGER IF EXISTS trg_fna_no_delete;
CREATE TRIGGER trg_fna_no_delete BEFORE DELETE ON fact_notas_artefactos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fact_notas_artefactos_lab es inmutable';
