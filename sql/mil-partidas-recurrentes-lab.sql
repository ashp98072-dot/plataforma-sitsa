-- MIL-CONSOL-14 P1 (B05, SOLO laboratorio): partidas contables recurrentes. La plantilla genera BORRADORES por período (nunca asienta sola);
-- un borrador se aprueba por una persona distinta de quien lo preparó y recién entonces se registra el asiento por el escritor existente, en la misma transacción.
CREATE TABLE IF NOT EXISTS cont_partida_rec_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  nombre VARCHAR(120) NOT NULL, glosa VARCHAR(300) NOT NULL,
  vigente_desde DATE NOT NULL, vigente_hasta DATE NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA',
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_part_rec (empresa_id, entidad_id, id),
  CONSTRAINT ck_part_rec_estado CHECK (estado IN ('ACTIVA','PAUSADA','CANCELADA'))
);
CREATE TABLE IF NOT EXISTS cont_partida_rec_linea_lab (
  plantilla_id INT NOT NULL, n INT NOT NULL, cuenta_id INT NOT NULL,
  debe DECIMAL(14,2) NOT NULL DEFAULT 0, haber DECIMAL(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (plantilla_id, n),
  CONSTRAINT ck_part_rec_lin CHECK ((debe > 0 AND haber = 0) OR (haber > 0 AND debe = 0)),
  CONSTRAINT fk_part_rec_lin FOREIGN KEY (plantilla_id) REFERENCES cont_partida_rec_lab (id)
);
CREATE TABLE IF NOT EXISTS cont_partida_rec_borrador_lab (
  id INT AUTO_INCREMENT PRIMARY KEY,
  plantilla_id INT NOT NULL, empresa_id INT NOT NULL, entidad_id INT NOT NULL,
  periodo CHAR(7) NOT NULL, fecha DATE NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'BORRADOR',
  contenido_json TEXT NOT NULL,
  asiento_id INT NULL,
  preparado_por INT NOT NULL, preparado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resuelto_por INT NULL, resuelto_en DATETIME(3) NULL, motivo VARCHAR(200) NULL,
  UNIQUE KEY uq_part_rec_periodo (plantilla_id, periodo),
  KEY ix_part_rec_bor (empresa_id, entidad_id, id),
  CONSTRAINT ck_part_rec_bor_estado CHECK (estado IN ('BORRADOR','APROBADO','DESCARTADO')),
  CONSTRAINT fk_part_rec_bor FOREIGN KEY (plantilla_id) REFERENCES cont_partida_rec_lab (id)
);
