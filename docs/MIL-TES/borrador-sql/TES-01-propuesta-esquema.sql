-- MIL-TES-01 — PROPUESTA de esquema de Tesorería (T1–T3). BORRADOR PARA REVISIÓN.
-- NO ejecutar en ninguna base real. No está en sql/ a propósito. Solo se ensayó en una base desechable
-- (ver MIL-TES-01-02-DISENO-TECNICO.md §9). Todo prefijo `tes_`. Nada altera tablas existentes.
-- Prerrequisitos (ya existentes en la rama de Codex): cont_entidades, cont_cuentas, cont_cuentas_bancarias (FACT-4),
-- cont_asientos, cxp_pagos (M-3B1), usuarios.
-- Convenciones del repo: ámbito (empresa_id, entidad_id) en toda FK; DECIMAL(14,2); idempotencia por clave + huella;
-- ON DELETE RESTRICT; nada se borra.
SET NAMES utf8mb4;

-- 1. Política por entidad: los valores NULL significan "no configurado" y las operaciones que dependen de ellos fallan cerradas.
CREATE TABLE tes_politica_entidad (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  segregacion_modo VARCHAR(12) NOT NULL DEFAULT 'ESTRICTA',          -- ESTRICTA | CONFIGURADA (pendiente de ratificación)
  segunda_firma_desde DECIMAL(14,2) NULL,                            -- NULL = sin segunda firma configurada
  vigencia_cheque_dias INT NULL,                                     -- NULL = sin caducidad informada
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id),
  CONSTRAINT fk_tes_pol_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_pol_usuario FOREIGN KEY (actualizado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_pol_modo CHECK (segregacion_modo IN ('ESTRICTA','CONFIGURADA')),
  CONSTRAINT ck_tes_pol_firma CHECK (segunda_firma_desde IS NULL OR segunda_firma_desde > 0),
  CONSTRAINT ck_tes_pol_vig CHECK (vigencia_cheque_dias IS NULL OR vigencia_cheque_dias > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. Formato de impresión por cuenta bancaria. El diseño (layout) lo calibra Tesorería con un cheque físico de muestra;
--    el sistema NO trae formatos de banco inventados. Un formato APROBADO es inmutable (se crea otra versión).
CREATE TABLE tes_formatos_impresion (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  nombre VARCHAR(80) NOT NULL, version INT NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',                    -- BORRADOR | APROBADO | RETIRADO
  ancho_mm DECIMAL(6,2) NOT NULL, alto_mm DECIMAL(6,2) NOT NULL,
  layout JSON NOT NULL,                                              -- campos, posiciones (mm), fuente; validado por la aplicación
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  aprobado_por INT NULL, aprobado_en DATETIME NULL,
  UNIQUE KEY uq_tes_fmt_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_fmt_version (empresa_id, entidad_id, cuenta_bancaria_id, nombre, version),
  CONSTRAINT fk_tes_fmt_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_fmt_creador FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_fmt_aprobador FOREIGN KEY (aprobado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_fmt_estado CHECK (estado IN ('BORRADOR','APROBADO','RETIRADO')),
  CONSTRAINT ck_tes_fmt_medidas CHECK (ancho_mm > 0 AND alto_mm > 0),
  CONSTRAINT ck_tes_fmt_aprob CHECK ((estado = 'BORRADOR' AND aprobado_por IS NULL) OR (estado <> 'BORRADOR' AND aprobado_por IS NOT NULL AND aprobado_en IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Chequeras: rango de correlativos por cuenta bancaria. Los rangos no pueden traslaparse: lo impone el servicio bajo
--    bloqueo de la cuenta bancaria (MariaDB no tiene restricción de rangos); la unicidad final del número la garantiza tes_cheques.
CREATE TABLE tes_chequeras (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  serie VARCHAR(20) NOT NULL DEFAULT '',
  numero_inicial BIGINT UNSIGNED NOT NULL, numero_final BIGINT UNSIGNED NOT NULL, siguiente_numero BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA',                      -- ACTIVA | SUSPENDIDA | AGOTADA | CERRADA
  formato_id INT NULL,
  version INT NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tes_chq_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_chq_rango (empresa_id, entidad_id, cuenta_bancaria_id, serie, numero_inicial),
  KEY idx_tes_chq_cuenta (empresa_id, entidad_id, cuenta_bancaria_id, estado),
  CONSTRAINT fk_tes_chq_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_chq_formato FOREIGN KEY (empresa_id, entidad_id, formato_id) REFERENCES tes_formatos_impresion(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_chq_creador FOREIGN KEY (creado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_chq_estado CHECK (estado IN ('ACTIVA','SUSPENDIDA','AGOTADA','CERRADA')),
  CONSTRAINT ck_tes_chq_rango CHECK (numero_final >= numero_inicial AND siguiente_numero >= numero_inicial AND siguiente_numero <= numero_final + 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Desembolso = documento de egreso («voucher»). Un cheque o una transferencia nace siempre de un desembolso.
--    No duplica CxP: cxp_pago_id apunta al pago administrativo EXISTENTE (opcional: hay egresos sin CxP, p. ej. fondos).
CREATE TABLE tes_desembolsos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  instrumento VARCHAR(13) NOT NULL,                                  -- CHEQUE | TRANSFERENCIA
  numero_voucher VARCHAR(30) NULL,                                   -- se asigna al AUTORIZAR; regla de numeración pendiente (D-04)
  moneda CHAR(3) NOT NULL, monto DECIMAL(14,2) NOT NULL,
  fecha_documento DATE NOT NULL,
  beneficiario_tipo VARCHAR(10) NOT NULL,                            -- PROVEEDOR | EMPLEADO | OTRO
  beneficiario_ref INT NULL,
  beneficiario_nombre VARCHAR(200) NOT NULL,
  concepto VARCHAR(500) NOT NULL,
  estado VARCHAR(12) NOT NULL DEFAULT 'BORRADOR',
  cxp_pago_id INT NULL,
  asiento_id INT NULL,
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version INT NOT NULL DEFAULT 1,
  preparado_por INT NOT NULL, preparado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  autorizado_por INT NULL, autorizado_en DATETIME NULL,
  UNIQUE KEY uq_tes_des_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_des_clave (empresa_id, entidad_id, clave_idempotencia),
  UNIQUE KEY uq_tes_des_voucher (empresa_id, entidad_id, numero_voucher),
  KEY idx_tes_des_estado (empresa_id, entidad_id, cuenta_bancaria_id, estado, fecha_documento),
  KEY idx_tes_des_cxp (empresa_id, entidad_id, cxp_pago_id),
  CONSTRAINT fk_tes_des_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_des_cxp FOREIGN KEY (empresa_id, entidad_id, cxp_pago_id) REFERENCES cxp_pagos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_des_asiento FOREIGN KEY (empresa_id, entidad_id, asiento_id) REFERENCES cont_asientos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_des_preparador FOREIGN KEY (preparado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_des_autorizador FOREIGN KEY (autorizado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_des_instr CHECK (instrumento IN ('CHEQUE','TRANSFERENCIA')),
  CONSTRAINT ck_tes_des_estado CHECK (estado IN ('BORRADOR','SOLICITADO','AUTORIZADO','EMITIDO','LIQUIDADO','ANULADO')),
  CONSTRAINT ck_tes_des_monto CHECK (monto > 0),
  CONSTRAINT ck_tes_des_moneda CHECK (moneda IN ('GTQ','USD')),
  CONSTRAINT ck_tes_des_benef CHECK (beneficiario_tipo IN ('PROVEEDOR','EMPLEADO','OTRO')),
  CONSTRAINT ck_tes_des_firma CHECK ((autorizado_por IS NULL AND autorizado_en IS NULL) OR (autorizado_por IS NOT NULL AND autorizado_en IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Cheque físico del desembolso (0..1 por desembolso de instrumento CHEQUE). El número se asigna al EMITIR (D-03).
CREATE TABLE tes_cheques (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, desembolso_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  chequera_id INT NULL, serie VARCHAR(20) NOT NULL DEFAULT '', numero BIGINT UNSIGNED NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE',                   -- PENDIENTE | EMITIDO | ENTREGADO | COBRADO | ANULADO
  fecha_cheque DATE NOT NULL,
  impresiones INT NOT NULL DEFAULT 0,
  entregado_por INT NULL, entregado_en DATETIME NULL, recibido_por_nombre VARCHAR(200) NULL,
  cobrado_en DATE NULL, cobro_referencia VARCHAR(120) NULL,
  anulado_por INT NULL, anulado_en DATETIME NULL, motivo_anulacion VARCHAR(500) NULL,
  version INT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_tes_cheq_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_cheq_desembolso (empresa_id, entidad_id, desembolso_id),
  UNIQUE KEY uq_tes_cheq_numero (empresa_id, entidad_id, cuenta_bancaria_id, serie, numero),   -- evita correlativos duplicados; NULL permite varios pendientes
  KEY idx_tes_cheq_estado (empresa_id, entidad_id, cuenta_bancaria_id, estado, fecha_cheque),
  CONSTRAINT fk_tes_cheq_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_chequera FOREIGN KEY (empresa_id, entidad_id, chequera_id) REFERENCES tes_chequeras(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_cheq_entregador FOREIGN KEY (entregado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_cheq_anulador FOREIGN KEY (anulado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_cheq_estado CHECK (estado IN ('PENDIENTE','EMITIDO','ENTREGADO','COBRADO','ANULADO')),
  CONSTRAINT ck_tes_cheq_numero CHECK ((estado = 'PENDIENTE' AND numero IS NULL AND chequera_id IS NULL) OR (estado <> 'PENDIENTE' AND numero IS NOT NULL AND chequera_id IS NOT NULL) OR (estado = 'ANULADO' AND numero IS NULL)),
  CONSTRAINT ck_tes_cheq_anul CHECK ((estado = 'ANULADO' AND anulado_por IS NOT NULL AND anulado_en IS NOT NULL AND motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) > 0) OR (estado <> 'ANULADO' AND anulado_por IS NULL AND motivo_anulacion IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. Cada impresión queda registrada ANTES de entregar el archivo (si no se puede registrar, no hay archivo).
CREATE TABLE tes_impresiones (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cheque_id INT NOT NULL,
  secuencia INT NOT NULL,                                            -- 1 = original; >1 = reimpresión (exige motivo y permiso)
  formato_id INT NOT NULL, formato_huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(500) NULL,
  usuario_id INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tes_imp_secuencia (empresa_id, entidad_id, cheque_id, secuencia),
  CONSTRAINT fk_tes_imp_cheque FOREIGN KEY (empresa_id, entidad_id, cheque_id) REFERENCES tes_cheques(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_imp_formato FOREIGN KEY (empresa_id, entidad_id, formato_id) REFERENCES tes_formatos_impresion(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_imp_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_imp_motivo CHECK (secuencia = 1 OR (motivo IS NOT NULL AND CHAR_LENGTH(TRIM(motivo)) > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 7. Historial append-only de toda transición (chequera, formato, desembolso, cheque). Sin UPDATE/DELETE desde la aplicación;
--    un trigger de inmutabilidad (patrón REP-SEM-08-002, requiere privilegio TRIGGER) se propone aparte si se autoriza.
CREATE TABLE tes_eventos (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  objeto VARCHAR(12) NOT NULL, objeto_id INT NOT NULL,
  accion VARCHAR(30) NOT NULL, estado_anterior VARCHAR(12) NULL, estado_nuevo VARCHAR(12) NULL,
  usuario_id INT NOT NULL, motivo VARCHAR(500) NULL, detalle JSON NULL,
  creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_tes_ev_objeto (empresa_id, entidad_id, objeto, objeto_id, id),
  CONSTRAINT fk_tes_ev_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_ev_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CHEQUERA','FORMATO','DESEMBOLSO','CHEQUE'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
