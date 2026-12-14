-- MIL-TES-01 T1 — esquema de LABORATORIO (solo bases desechables). No está en sql/ a propósito: nada lo aplica en despliegues.
-- Basado en docs/MIL-TES/borrador-sql/TES-01-propuesta-esquema.sql. Diferencias deliberadas (ver docs/MIL-ACEL/MIL-ACEL-02-TESORERIA-T1.md):
--  * tes_politica_entidad añade numeracion_cheque (NULL = no configurada → numerar falla cerrado) y politica_provisional.
--  * tes_cheque_numeros es la única fuente de control de correlativos en T1 (T3 enlazará tes_cheques con numero_id).
--  * tes_eventos amplía el objeto a CUENTA, POLITICA y NUMERO.
SET NAMES utf8mb4;

CREATE TABLE tes_politica_entidad (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  segregacion_modo VARCHAR(12) NOT NULL DEFAULT 'ESTRICTA',
  segunda_firma_desde DECIMAL(14,2) NULL,
  vigencia_cheque_dias INT NULL,
  numeracion_cheque VARCHAR(12) NULL,
  voucher_prefijo VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NULL,   -- NULL = no configurado → autorizar falla cerrado (T2)
  voucher_siguiente INT NOT NULL DEFAULT 1,
  contabilizacion VARCHAR(12) NULL,   -- MIL-ACEL-04: NULL = no contabiliza; LABORATORIO = reglas sintéticas; PRODUCCION = solo reglas APROBADAS
  politica_provisional TINYINT(1) NOT NULL DEFAULT 1,
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id),
  CONSTRAINT fk_tes_pol_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_pol_usuario FOREIGN KEY (actualizado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_pol_modo CHECK (segregacion_modo IN ('ESTRICTA','CONFIGURADA')),
  CONSTRAINT ck_tes_pol_firma CHECK (segunda_firma_desde IS NULL OR segunda_firma_desde > 0),
  CONSTRAINT ck_tes_pol_vig CHECK (vigencia_cheque_dias IS NULL OR vigencia_cheque_dias > 0),
  CONSTRAINT ck_tes_pol_voucher CHECK (voucher_prefijo IS NULL OR voucher_prefijo REGEXP '^[A-Z0-9-]{1,10}$'),
  CONSTRAINT ck_tes_pol_cont CHECK (contabilizacion IS NULL OR contabilizacion IN ('LABORATORIO','PRODUCCION')),
  CONSTRAINT ck_tes_pol_num CHECK (numeracion_cheque IS NULL OR numeracion_cheque IN ('AL_EMITIR'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tes_formatos_impresion (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  nombre VARCHAR(80) NOT NULL, version INT NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',
  ancho_mm DECIMAL(6,2) NOT NULL, alto_mm DECIMAL(6,2) NOT NULL,
  layout JSON NOT NULL,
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

CREATE TABLE tes_chequeras (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  serie VARCHAR(20) NOT NULL DEFAULT '',
  numero_inicial BIGINT UNSIGNED NOT NULL, numero_final BIGINT UNSIGNED NOT NULL, siguiente_numero BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA',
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

-- Un registro por correlativo CONSUMIDO o ANULADO. Nunca se borra ni se reutiliza: UNIQUE por cuenta+serie+número.
CREATE TABLE tes_cheque_numeros (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL, chequera_id INT NOT NULL,
  serie VARCHAR(20) NOT NULL DEFAULT '', numero BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(10) NOT NULL,
  referencia VARCHAR(60) NULL,
  clave_idempotencia VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  motivo VARCHAR(500) NULL,
  usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  anulado_por INT NULL, anulado_en DATETIME(3) NULL,
  UNIQUE KEY uq_tes_num (empresa_id, entidad_id, cuenta_bancaria_id, serie, numero),
  UNIQUE KEY uq_tes_num_clave (empresa_id, entidad_id, clave_idempotencia),
  KEY idx_tes_num_chequera (empresa_id, entidad_id, chequera_id, numero),
  CONSTRAINT fk_tes_num_chequera FOREIGN KEY (empresa_id, entidad_id, chequera_id) REFERENCES tes_chequeras(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_num_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_num_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT fk_tes_num_anulador FOREIGN KEY (anulado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_num_estado CHECK (estado IN ('CONSUMIDO','ANULADO')),
  CONSTRAINT ck_tes_num_anul CHECK ((estado = 'ANULADO' AND motivo IS NOT NULL AND CHAR_LENGTH(TRIM(motivo)) > 0 AND anulado_por IS NOT NULL AND anulado_en IS NOT NULL) OR (estado = 'CONSUMIDO' AND anulado_por IS NULL AND anulado_en IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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
  CONSTRAINT ck_tes_ev_objeto CHECK (objeto IN ('CUENTA','POLITICA','CHEQUERA','NUMERO','FORMATO','DESEMBOLSO','CHEQUE','EXTRACTO','CONCILIACION'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
