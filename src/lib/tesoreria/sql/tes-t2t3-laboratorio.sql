-- MIL-ACEL-03 T2/T3 — esquema de LABORATORIO (solo bases desechables; se aplica DESPUÉS de tes-t1-laboratorio.sql).
-- Diferencias deliberadas frente al borrador docs/MIL-TES/borrador-sql/TES-01-propuesta-esquema.sql:
--  * tes_desembolsos NO tiene FK a cxp_pagos ni a cont_asientos: esos enlaces los define el contrato de contabilización con Codex
--    (cxp_pago_id y asiento_id quedan como columnas informativas hasta que exista el adaptador acordado).
--  * Las firmas son filas (tes_desembolso_firmas): permite 1 o 2 firmas según la política y garantiza que un usuario no firme dos veces.
--  * tes_cheques nace EMITIDO (no existe PENDIENTE): el número se consume en la misma transacción que la emisión.
--  * Anular un cheque anula también su desembolso (decisión provisional; ver docs/MIL-ACEL/MIL-ACEL-03-*).
SET NAMES utf8mb4;

CREATE TABLE tes_desembolsos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  instrumento VARCHAR(13) NOT NULL,
  numero_voucher VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL,
  moneda CHAR(3) NOT NULL, monto DECIMAL(14,2) NOT NULL,
  fecha_documento DATE NOT NULL,
  beneficiario_tipo VARCHAR(10) NOT NULL, beneficiario_ref INT NULL, beneficiario_nombre VARCHAR(200) NOT NULL,
  concepto VARCHAR(500) NOT NULL,
  estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
  referencia_pago VARCHAR(120) NULL,
  cxp_pago_id INT NULL, asiento_id INT NULL,
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT NOT NULL DEFAULT 1,
  preparado_por INT NOT NULL, preparado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  autorizado_por INT NULL, autorizado_en DATETIME NULL,
  anulado_por INT NULL, anulado_en DATETIME NULL, motivo_anulacion VARCHAR(500) NULL,
  UNIQUE KEY uq_tes_des_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_des_clave (empresa_id, entidad_id, clave_idempotencia),
  UNIQUE KEY uq_tes_des_voucher (empresa_id, entidad_id, numero_voucher),
  KEY idx_tes_des_estado (empresa_id, entidad_id, cuenta_bancaria_id, estado, fecha_documento),
  CONSTRAINT fk_tes_des_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_des_preparador FOREIGN KEY (preparado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_des_autorizador FOREIGN KEY (autorizado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_des_anulador FOREIGN KEY (anulado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_des_instr CHECK (instrumento IN ('CHEQUE','TRANSFERENCIA')),
  CONSTRAINT ck_tes_des_estado CHECK (estado IN ('BORRADOR','SOLICITADO','AUTORIZADO','EMITIDO','LIQUIDADO','ANULADO')),
  CONSTRAINT ck_tes_des_monto CHECK (monto > 0),
  CONSTRAINT ck_tes_des_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_tes_des_benef CHECK (beneficiario_tipo IN ('PROVEEDOR','EMPLEADO','OTRO')),
  CONSTRAINT ck_tes_des_firma CHECK ((autorizado_por IS NULL AND autorizado_en IS NULL) OR (autorizado_por IS NOT NULL AND autorizado_en IS NOT NULL)),
  CONSTRAINT ck_tes_des_voucher CHECK (estado IN ('BORRADOR','SOLICITADO') OR numero_voucher IS NOT NULL OR (estado = 'ANULADO' AND autorizado_por IS NULL)),
  CONSTRAINT ck_tes_des_anul CHECK ((estado = 'ANULADO' AND anulado_por IS NOT NULL AND anulado_en IS NOT NULL AND motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) > 0) OR (estado <> 'ANULADO' AND anulado_por IS NULL AND anulado_en IS NULL AND motivo_anulacion IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tes_desembolso_firmas (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, desembolso_id INT NOT NULL,
  orden TINYINT NOT NULL, usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_tes_fir_orden (desembolso_id, orden),
  UNIQUE KEY uq_tes_fir_usuario (desembolso_id, usuario_id),
  CONSTRAINT fk_tes_fir_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_fir_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_fir_orden CHECK (orden IN (1,2))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tes_cheques (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, desembolso_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  chequera_id INT NOT NULL, numero_id BIGINT NOT NULL, serie VARCHAR(20) NOT NULL DEFAULT '', numero BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'EMITIDO',
  fecha_cheque DATE NOT NULL, fecha_vence DATE NULL,
  impresiones INT NOT NULL DEFAULT 0,
  entregado_por INT NULL, entregado_en DATETIME NULL, recibido_por_nombre VARCHAR(200) NULL,
  cobrado_en DATE NULL, cobro_referencia VARCHAR(120) NULL,
  anulado_por INT NULL, anulado_en DATETIME NULL, motivo_anulacion VARCHAR(500) NULL,
  emitido_por INT NOT NULL, emitido_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  version INT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_tes_cheq_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_cheq_desembolso (empresa_id, entidad_id, desembolso_id),
  UNIQUE KEY uq_tes_cheq_numero (empresa_id, entidad_id, cuenta_bancaria_id, serie, numero),
  UNIQUE KEY uq_tes_cheq_numero_id (numero_id),
  KEY idx_tes_cheq_estado (empresa_id, entidad_id, cuenta_bancaria_id, estado, fecha_cheque),
  CONSTRAINT fk_tes_cheq_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_chequera FOREIGN KEY (empresa_id, entidad_id, chequera_id) REFERENCES tes_chequeras(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_numero FOREIGN KEY (numero_id) REFERENCES tes_cheque_numeros(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_emisor FOREIGN KEY (emitido_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_cheq_entregador FOREIGN KEY (entregado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_cheq_anulador FOREIGN KEY (anulado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_cheq_estado CHECK (estado IN ('EMITIDO','ENTREGADO','COBRADO','ANULADO')),
  CONSTRAINT ck_tes_cheq_entrega CHECK (estado NOT IN ('ENTREGADO','COBRADO') OR (entregado_por IS NOT NULL AND entregado_en IS NOT NULL AND recibido_por_nombre IS NOT NULL)),
  CONSTRAINT ck_tes_cheq_anul CHECK ((estado = 'ANULADO' AND anulado_por IS NOT NULL AND anulado_en IS NOT NULL AND motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) > 0) OR (estado <> 'ANULADO' AND anulado_por IS NULL AND anulado_en IS NULL AND motivo_anulacion IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tes_impresiones (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cheque_id INT NOT NULL,
  secuencia INT NOT NULL, formato VARCHAR(40) NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reimpresion TINYINT(1) NOT NULL DEFAULT 0, motivo VARCHAR(500) NULL,
  usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_tes_imp_secuencia (cheque_id, secuencia),
  CONSTRAINT fk_tes_imp_cheque FOREIGN KEY (empresa_id, entidad_id, cheque_id) REFERENCES tes_cheques(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_imp_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_imp_motivo CHECK (reimpresion = 0 OR (motivo IS NOT NULL AND CHAR_LENGTH(TRIM(motivo)) > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
