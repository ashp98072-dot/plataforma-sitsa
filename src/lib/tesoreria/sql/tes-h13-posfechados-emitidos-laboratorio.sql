-- MIL-CONSOL-07 D (H13): cheques posfechados EMITIDOS (superposición sobre tes_cheques). SOLO bases desechables de laboratorio.
-- Reglas CONFIGURABLES por entidad; sin configurar no se permite posfechar. No es política bancaria ni contable definitiva.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS tes_posfechado_politica_lab (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, max_dias_posfecha INT NULL, requiere_autorizacion TINYINT(1) NOT NULL DEFAULT 1,
  disponibilidad VARCHAR(14) NOT NULL DEFAULT 'DESDE_EMISION', permitir_cobro_anticipado TINYINT(1) NOT NULL DEFAULT 0,
  actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id),
  CONSTRAINT ck_tpp_dias CHECK (max_dias_posfecha IS NULL OR max_dias_posfecha BETWEEN 1 AND 365),
  CONSTRAINT ck_tpp_disp CHECK (disponibilidad IN ('DESDE_EMISION'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_cheque_posfechado_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cheque_id INT NOT NULL, fecha_cheque DATE NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'PROGRAMADO', declarado_por INT NOT NULL, autorizado_por INT NULL, rechazado_por INT NULL,
  motivo_rechazo VARCHAR(300) NULL, evidencia_rechazo VARCHAR(200) NULL, motivo_cancelacion VARCHAR(300) NULL,
  repone_a_id INT NULL, repuesto_por_id INT NULL, version INT NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tcp_cheque (empresa_id, entidad_id, cheque_id), UNIQUE KEY uq_tcp_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tcp_repone (empresa_id, entidad_id, repone_a_id),
  CONSTRAINT fk_tcp_cheque FOREIGN KEY (empresa_id, entidad_id, cheque_id) REFERENCES tes_cheques(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tcp_estado CHECK (estado IN ('PROGRAMADO','AUTORIZADO','RECHAZADO','CANCELADO','REPUESTO')),
  CONSTRAINT ck_tcp_autoriza_otro CHECK (autorizado_por IS NULL OR autorizado_por <> declarado_por),
  CONSTRAINT ck_tcp_rechazo CHECK (estado NOT IN ('RECHAZADO','REPUESTO') OR (motivo_rechazo IS NOT NULL AND evidencia_rechazo IS NOT NULL AND rechazado_por IS NOT NULL)),
  CONSTRAINT ck_tcp_cancelado CHECK (estado <> 'CANCELADO' OR motivo_cancelacion IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS tes_cheque_posfechado_eventos_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, posfechado_id INT NOT NULL,
  accion VARCHAR(30) NOT NULL, estado_anterior VARCHAR(10) NULL, estado_nuevo VARCHAR(10) NULL, usuario_id INT NOT NULL, motivo VARCHAR(300) NULL,
  creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_tcpe (empresa_id, entidad_id, posfechado_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
