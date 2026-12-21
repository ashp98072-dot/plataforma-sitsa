-- Solo laboratorio. Vínculo de cartera; no genera ingreso ni asiento adicional.
CREATE TABLE IF NOT EXISTS cxc_cheque_cobro_lab (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cheque_id INT NOT NULL, cobro_id INT NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_cxc_cheque_cobro (empresa_id,entidad_id,cobro_id),
  KEY ix_cxc_cheque (empresa_id,entidad_id,cheque_id),
  CONSTRAINT fk_cxc_cheque_cobro FOREIGN KEY (empresa_id,entidad_id,cobro_id) REFERENCES fact_cobros(empresa_id,entidad_id,id),
  CONSTRAINT fk_cxc_cheque_recibido FOREIGN KEY (empresa_id,entidad_id,cheque_id) REFERENCES tes_cheques_recibidos_lab(empresa_id,entidad_id,id)
) ENGINE=InnoDB;
