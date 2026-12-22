-- MIL-CONSOL-14 P1 (J01/J05/J04, SOLO laboratorio): fondos de caja chica, arqueos y anticipos con liquidación.
-- Subauxiliar de control: NO genera asientos automáticos ni ajusta diferencias (la política contable del fondo es de Contabilidad).
CREATE TABLE IF NOT EXISTS cont_caja_fondo_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  codigo VARCHAR(30) NOT NULL, nombre VARCHAR(120) NOT NULL,
  custodio VARCHAR(120) NOT NULL,
  monto_autorizado DECIMAL(14,2) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ABIERTO',
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cerrado_por INT NULL, cerrado_en DATETIME(3) NULL,
  UNIQUE KEY uq_caja_fondo (empresa_id, entidad_id, codigo),
  KEY ix_caja_fondo_ambito (empresa_id, entidad_id, id),
  CONSTRAINT ck_caja_fondo_monto CHECK (monto_autorizado > 0),
  CONSTRAINT ck_caja_fondo_estado CHECK (estado IN ('ABIERTO','CERRADO'))
);
CREATE TABLE IF NOT EXISTS cont_caja_mov_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, fondo_id INT NOT NULL,
  tipo VARCHAR(12) NOT NULL,
  monto DECIMAL(14,2) NOT NULL,
  descripcion VARCHAR(200) NOT NULL,
  referencia VARCHAR(60) NULL,
  anticipo_id INT NULL,
  reverso_de INT NULL,
  clave VARCHAR(60) NULL,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_caja_mov_reverso (reverso_de),
  UNIQUE KEY uq_caja_mov_clave (empresa_id, entidad_id, fondo_id, clave),
  KEY ix_caja_mov_fondo (empresa_id, entidad_id, fondo_id, id),
  CONSTRAINT ck_caja_mov_tipo CHECK (tipo IN ('APERTURA','REPOSICION','GASTO','ANTICIPO','DEVOLUCION','REVERSO')),
  CONSTRAINT ck_caja_mov_monto CHECK (monto > 0),
  CONSTRAINT fk_caja_mov_fondo FOREIGN KEY (fondo_id) REFERENCES cont_caja_fondo_lab (id)
);
CREATE TABLE IF NOT EXISTS cont_caja_anticipo_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, fondo_id INT NOT NULL,
  colaborador VARCHAR(120) NOT NULL, motivo VARCHAR(200) NOT NULL,
  monto DECIMAL(14,2) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ENTREGADO',
  comprobado DECIMAL(14,2) NOT NULL DEFAULT 0, devuelto DECIMAL(14,2) NOT NULL DEFAULT 0,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  liquidado_por INT NULL, liquidado_en DATETIME(3) NULL,
  KEY ix_caja_ant_fondo (empresa_id, entidad_id, fondo_id, id),
  CONSTRAINT ck_caja_ant_monto CHECK (monto > 0),
  CONSTRAINT ck_caja_ant_estado CHECK (estado IN ('ENTREGADO','LIQUIDADO')),
  CONSTRAINT ck_caja_ant_suma CHECK (comprobado >= 0 AND devuelto >= 0 AND comprobado + devuelto <= monto),
  CONSTRAINT fk_caja_ant_fondo FOREIGN KEY (fondo_id) REFERENCES cont_caja_fondo_lab (id)
);
CREATE TABLE IF NOT EXISTS cont_caja_arqueo_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, fondo_id INT NOT NULL,
  saldo_sistema DECIMAL(14,2) NOT NULL, contado DECIMAL(14,2) NOT NULL, diferencia DECIMAL(14,2) NOT NULL,
  resultado VARCHAR(10) NOT NULL,
  observacion VARCHAR(300) NULL,
  arqueado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_caja_arq_fondo (empresa_id, entidad_id, fondo_id, id),
  CONSTRAINT ck_caja_arq_dif CHECK (diferencia = contado - saldo_sistema),
  CONSTRAINT ck_caja_arq_res CHECK (resultado IN ('CUADRA','SOBRANTE','FALTANTE')),
  CONSTRAINT ck_caja_arq_obs CHECK (resultado = 'CUADRA' OR (observacion IS NOT NULL AND CHAR_LENGTH(observacion) >= 5)),
  CONSTRAINT fk_caja_arq_fondo FOREIGN KEY (fondo_id) REFERENCES cont_caja_fondo_lab (id)
);
-- Los movimientos y arqueos son evidencia: no se modifican ni se borran (un error se corrige con un REVERSO).
DROP TRIGGER IF EXISTS tr_caja_mov_no_upd;
CREATE TRIGGER tr_caja_mov_no_upd BEFORE UPDATE ON cont_caja_mov_lab FOR EACH ROW SET NEW.monto = OLD.monto, NEW.tipo = OLD.tipo, NEW.fondo_id = OLD.fondo_id, NEW.reverso_de = OLD.reverso_de, NEW.descripcion = OLD.descripcion;
DROP TRIGGER IF EXISTS tr_caja_mov_no_del;
CREATE TRIGGER tr_caja_mov_no_del BEFORE DELETE ON cont_caja_mov_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los movimientos de caja son evidencia: no se borran.';
DROP TRIGGER IF EXISTS tr_caja_arq_no_upd;
CREATE TRIGGER tr_caja_arq_no_upd BEFORE UPDATE ON cont_caja_arqueo_lab FOR EACH ROW SET NEW.saldo_sistema = OLD.saldo_sistema, NEW.contado = OLD.contado, NEW.diferencia = OLD.diferencia, NEW.resultado = OLD.resultado, NEW.observacion = OLD.observacion;
DROP TRIGGER IF EXISTS tr_caja_arq_no_del;
CREATE TRIGGER tr_caja_arq_no_del BEFORE DELETE ON cont_caja_arqueo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los arqueos son evidencia: no se borran.';
