-- MIL-CONSOL-05 E (H12) — Formatos de impresión de cheques por cuenta bancaria. SOLO bases desechables de laboratorio.
-- LABORATORIO: todo formato es SINTÉTICO (es_sintetico=1 por CHECK): no se registran ni aprueban diseños definitivos de bancos reales; eso requiere muestra física y aprobación de Contabilidad.
-- Un formato nace BORRADOR con la referencia de la muestra del banco; lo aprueba OTRA persona (CHECK); solo uno APROBADO por cuenta (lo exige el escritor). Sin formato aprobado se imprime el sintético con su leyenda.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_formatos_cheque_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  nombre VARCHAR(80) NOT NULL, version INT NOT NULL DEFAULT 1,
  estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',
  layout TEXT NOT NULL, huella CHAR(64) NOT NULL, muestra_ref VARCHAR(200) NOT NULL,
  es_sintetico TINYINT(1) NOT NULL DEFAULT 1, muestra_tipo VARCHAR(30) NULL, muestra_huella CHAR(64) NULL, muestra_datos MEDIUMBLOB NULL,
  creado_por INT NOT NULL, aprobado_por INT NULL, motivo_retiro VARCHAR(300) NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fch_nombre (empresa_id, entidad_id, cuenta_bancaria_id, nombre, version),
  CONSTRAINT fk_fch_cuenta FOREIGN KEY (cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(id) ON DELETE RESTRICT,
  CONSTRAINT ck_fch_estado CHECK (estado IN ('BORRADOR','APROBADO','RETIRADO')),
  CONSTRAINT ck_fch_independiente CHECK (aprobado_por IS NULL OR aprobado_por <> creado_por),
  CONSTRAINT ck_fch_aprobado CHECK (estado <> 'APROBADO' OR aprobado_por IS NOT NULL),
  CONSTRAINT ck_fch_sintetico CHECK (es_sintetico = 1),
  CONSTRAINT ck_fch_muestra_coherente CHECK ((muestra_datos IS NULL AND muestra_huella IS NULL AND muestra_tipo IS NULL) OR (muestra_datos IS NOT NULL AND muestra_huella IS NOT NULL AND muestra_tipo IS NOT NULL)),
  CONSTRAINT ck_fch_muestra CHECK (CHAR_LENGTH(TRIM(muestra_ref)) >= 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
