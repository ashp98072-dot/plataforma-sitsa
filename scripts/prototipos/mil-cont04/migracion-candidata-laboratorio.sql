-- CANDIDATA PARA LABORATORIO. NO EJECUTAR EN PRODUCCION. Requiere preflight y aprobación.
CREATE TABLE mil04_eventos_lab (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, linea_id INT NOT NULL,
 actor_id INT NOT NULL, version_requerimiento INT NOT NULL,
 tipo VARCHAR(30) NOT NULL, contenido JSON NOT NULL,
 registrado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE KEY uq_mil04_evento (empresa_id,requerimiento_id,linea_id,id),
 UNIQUE KEY uq_mil04_evento_actor (empresa_id,requerimiento_id,linea_id,id,actor_id),
 KEY idx_mil04_historial (empresa_id,requerimiento_id,linea_id,id),
 CONSTRAINT fk_mil04_linea FOREIGN KEY (empresa_id,requerimiento_id,linea_id) REFERENCES compras_requerimiento_lineas (empresa_id,requerimiento_id,id) ON DELETE RESTRICT,
 CONSTRAINT fk_mil04_actor FOREIGN KEY (actor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
 CONSTRAINT ck_mil04_tipo CHECK (tipo IN ('BIEN_ACEPTADO','BIEN_RECHAZADO','SERVICIO_PERIODO','SERVICIO_AVANCE','SERVICIO_RECHAZADO')),
 CONSTRAINT ck_mil04_version CHECK (version_requerimiento > 0)
) ENGINE=InnoDB;
CREATE TABLE mil04_idempotencia_lab (
 empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, linea_id INT NOT NULL, actor_id INT NOT NULL,
 clave VARBINARY(128) NOT NULL, huella BINARY(32) NOT NULL, evento_id BIGINT NOT NULL,
 PRIMARY KEY (empresa_id,requerimiento_id,linea_id,actor_id,clave),
 CONSTRAINT fk_mil04_idem_evento FOREIGN KEY (empresa_id,requerimiento_id,linea_id,evento_id,actor_id) REFERENCES mil04_eventos_lab (empresa_id,requerimiento_id,linea_id,id,actor_id) ON DELETE RESTRICT
) ENGINE=InnoDB;
CREATE TRIGGER mil04_eventos_no_update BEFORE UPDATE ON mil04_eventos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='HISTORIAL_INMUTABLE';
CREATE TRIGGER mil04_eventos_no_delete BEFORE DELETE ON mil04_eventos_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='HISTORIAL_INMUTABLE';
CREATE TRIGGER mil04_idem_no_update BEFORE UPDATE ON mil04_idempotencia_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='RESERVA_INMUTABLE';
CREATE TRIGGER mil04_idem_no_delete BEFORE DELETE ON mil04_idempotencia_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='RESERVA_INMUTABLE';
