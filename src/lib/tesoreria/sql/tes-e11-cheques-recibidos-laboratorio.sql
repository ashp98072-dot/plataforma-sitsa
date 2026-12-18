-- MIL-CONSOL-06 C (E11/H13): cheques RECIBIDOS (custodia, posfechados, consignación, rechazo). SOLO bases desechables de laboratorio.
-- Separado de `tes_cheques` (cheques EMITIDOS). No contabiliza, no mueve disponibilidad bancaria y no cancela cartera: eso requiere política de Contabilidad y evidencia bancaria.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_cheque_recibido_politica_lab (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, vigencia_dias INT NULL, actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id),
  CONSTRAINT ck_tcrp_vigencia CHECK (vigencia_dias IS NULL OR vigencia_dias BETWEEN 1 AND 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_cheques_recibidos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  tercero_nombre VARCHAR(200) NOT NULL, tercero_ref VARCHAR(60) NULL,
  banco_emisor VARCHAR(120) NOT NULL, numero_cheque VARCHAR(40) NOT NULL, cuenta_emisora VARCHAR(60) NOT NULL,
  monto DECIMAL(14,2) NOT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ',
  fecha_recepcion DATE NOT NULL, fecha_cheque DATE NOT NULL, fecha_vence DATE NULL, posfechado TINYINT(1) NOT NULL DEFAULT 0,
  estado VARCHAR(14) NOT NULL DEFAULT 'REGISTRADO',
  custodio VARCHAR(120) NULL, ubicacion VARCHAR(120) NULL,
  cuenta_bancaria_id INT NULL, fecha_consignacion DATE NULL, boleta VARCHAR(40) NULL,
  evidencia_acreditacion VARCHAR(200) NULL, motivo_rechazo VARCHAR(300) NULL, evidencia_rechazo VARCHAR(200) NULL, motivo_cancelacion VARCHAR(300) NULL,
  cobro_ref VARCHAR(120) NULL,
  clave VARCHAR(80) NOT NULL, huella CHAR(64) NOT NULL, version INT NOT NULL DEFAULT 1,
  creado_por INT NOT NULL, solicitado_por INT NULL, confirmado_por INT NULL, acreditado_por INT NULL, rechazado_por INT NULL,
  creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tcr_clave (empresa_id, entidad_id, clave),
  UNIQUE KEY uq_tcr_cheque (empresa_id, entidad_id, banco_emisor, numero_cheque, cuenta_emisora),
  UNIQUE KEY uq_tcr_ambito (empresa_id, entidad_id, id),
  CONSTRAINT fk_tcr_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tcr_cuenta FOREIGN KEY (cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(id) ON DELETE RESTRICT,
  CONSTRAINT ck_tcr_estado CHECK (estado IN ('REGISTRADO','EN_CUSTODIA','POR_CONSIGNAR','CONSIGNADO','ACREDITADO','RECHAZADO','CANCELADO')),
  CONSTRAINT ck_tcr_monto CHECK (monto > 0), CONSTRAINT ck_tcr_moneda CHECK (moneda = 'GTQ'),
  CONSTRAINT ck_tcr_posfechado CHECK (posfechado = (fecha_cheque > fecha_recepcion)),
  CONSTRAINT ck_tcr_confirma_otro CHECK (confirmado_por IS NULL OR solicitado_por IS NULL OR confirmado_por <> solicitado_por),
  CONSTRAINT ck_tcr_acredita_otro CHECK (acreditado_por IS NULL OR solicitado_por IS NULL OR acreditado_por <> solicitado_por),
  CONSTRAINT ck_tcr_acredita_evidencia CHECK (estado <> 'ACREDITADO' OR (evidencia_acreditacion IS NOT NULL AND acreditado_por IS NOT NULL AND cuenta_bancaria_id IS NOT NULL)),
  CONSTRAINT ck_tcr_rechazo CHECK (estado <> 'RECHAZADO' OR (motivo_rechazo IS NOT NULL AND evidencia_rechazo IS NOT NULL)),
  CONSTRAINT ck_tcr_cobro CHECK (cobro_ref IS NULL OR estado = 'ACREDITADO')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_cheques_recibidos_eventos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cheque_id INT NOT NULL,
  accion VARCHAR(30) NOT NULL, estado_anterior VARCHAR(14) NULL, estado_nuevo VARCHAR(14) NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL, detalle JSON NULL,
  creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_tcre_cheque (empresa_id, entidad_id, cheque_id),
  CONSTRAINT fk_tcre_cheque FOREIGN KEY (empresa_id, entidad_id, cheque_id) REFERENCES tes_cheques_recibidos_lab(empresa_id, entidad_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
