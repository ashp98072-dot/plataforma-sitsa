-- MIL-ACEL-CIERRE-02 B4 (L01, SOLO laboratorio): INVENTARIO INICIAL por empresa+entidad fiscal — catálogo de artículos, ubicaciones, entradas, salidas, traslados, existencias, kárdex,
-- trazabilidad de movimientos, reverso, prevención de duplicados (clave) y control de inventario negativo (siempre bloqueado). Método de valoración CONFIGURABLE (PROMEDIO | PEPS),
-- bloqueado cuando ya hay movimientos. NO define política de costeo corporativa, NO genera partidas contables, NO toca Flota/Compras/canecas/tarimas. Libro de movimientos insert-only.
CREATE TABLE IF NOT EXISTS inv_config_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, metodo VARCHAR(10) NOT NULL DEFAULT 'PROMEDIO', version INT NOT NULL DEFAULT 1, actualizado_por INT NOT NULL,
 actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (empresa_id, entidad_id),
 CONSTRAINT fk_inv_config_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_inv_metodo CHECK (metodo IN ('PROMEDIO','PEPS'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_config_hist_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, metodo_anterior VARCHAR(10) NULL, metodo_nuevo VARCHAR(10) NOT NULL, usuario_id INT NOT NULL,
 creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), KEY ix_inv_config_hist (empresa_id, entidad_id, id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_item_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, descripcion VARCHAR(200) NOT NULL, unidad VARCHAR(12) NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVO', version INT NOT NULL DEFAULT 1, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_inv_item_codigo (empresa_id, entidad_id, codigo), UNIQUE KEY uq_inv_item_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_inv_item_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_inv_item_estado CHECK (estado IN ('ACTIVO','INACTIVO'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_ubicacion_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, descripcion VARCHAR(200) NOT NULL,
 estado VARCHAR(10) NOT NULL DEFAULT 'ACTIVA', version INT NOT NULL DEFAULT 1, creado_por INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_inv_ub_codigo (empresa_id, entidad_id, codigo), UNIQUE KEY uq_inv_ub_ambito (empresa_id, entidad_id, id),
 CONSTRAINT fk_inv_ub_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades (empresa_id, id), CONSTRAINT ck_inv_ub_estado CHECK (estado IN ('ACTIVA','INACTIVA'))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_saldo_lab (
 empresa_id INT NOT NULL, entidad_id INT NOT NULL, item_id INT NOT NULL, ubicacion_id INT NOT NULL, cantidad DECIMAL(18,3) NOT NULL DEFAULT 0, valor DECIMAL(18,2) NOT NULL DEFAULT 0,
 actualizado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), PRIMARY KEY (empresa_id, entidad_id, item_id, ubicacion_id),
 CONSTRAINT fk_inv_saldo_item FOREIGN KEY (empresa_id, entidad_id, item_id) REFERENCES inv_item_lab (empresa_id, entidad_id, id),
 CONSTRAINT fk_inv_saldo_ub FOREIGN KEY (empresa_id, entidad_id, ubicacion_id) REFERENCES inv_ubicacion_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_inv_saldo_no_negativo CHECK (cantidad >= 0 AND valor >= 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_mov_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo VARCHAR(10) NOT NULL, sentido CHAR(1) NOT NULL, item_id INT NOT NULL, ubicacion_id INT NOT NULL,
 cantidad DECIMAL(18,3) NOT NULL, costo_unitario DECIMAL(18,4) NOT NULL, valor DECIMAL(18,2) NOT NULL, fecha DATE NOT NULL, referencia VARCHAR(100) NULL, motivo VARCHAR(300) NULL,
 clave VARCHAR(64) NULL, huella CHAR(64) NULL, grupo_id INT NULL, reverso_de INT NULL, saldo_cantidad DECIMAL(18,3) NOT NULL, saldo_valor DECIMAL(18,2) NOT NULL,
 usuario_id INT NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uq_inv_mov_clave (empresa_id, entidad_id, clave), UNIQUE KEY uq_inv_mov_reverso (reverso_de), KEY ix_inv_mov_kardex (empresa_id, entidad_id, item_id, ubicacion_id, id), KEY ix_inv_mov_grupo (grupo_id),
 CONSTRAINT fk_inv_mov_item FOREIGN KEY (empresa_id, entidad_id, item_id) REFERENCES inv_item_lab (empresa_id, entidad_id, id),
 CONSTRAINT fk_inv_mov_ub FOREIGN KEY (empresa_id, entidad_id, ubicacion_id) REFERENCES inv_ubicacion_lab (empresa_id, entidad_id, id),
 CONSTRAINT ck_inv_mov_tipo CHECK (tipo IN ('ENTRADA','SALIDA','TRASLADO','REVERSO')), CONSTRAINT ck_inv_mov_sentido CHECK (sentido IN ('E','S')), CONSTRAINT ck_inv_mov_cant CHECK (cantidad > 0 AND valor >= 0 AND costo_unitario >= 0)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_capa_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, item_id INT NOT NULL, ubicacion_id INT NOT NULL, mov_id INT NOT NULL,
 cantidad_inicial DECIMAL(18,3) NOT NULL, cantidad_restante DECIMAL(18,3) NOT NULL, costo_unitario DECIMAL(18,4) NOT NULL, creado_en DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY ix_inv_capa_fifo (empresa_id, entidad_id, item_id, ubicacion_id, cantidad_restante, id), CONSTRAINT fk_inv_capa_mov FOREIGN KEY (mov_id) REFERENCES inv_mov_lab (id),
 CONSTRAINT ck_inv_capa CHECK (cantidad_restante >= 0 AND cantidad_restante <= cantidad_inicial)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS inv_consumo_lab (
 id INT AUTO_INCREMENT PRIMARY KEY, mov_id INT NOT NULL, capa_id INT NOT NULL, cantidad DECIMAL(18,3) NOT NULL, costo_unitario DECIMAL(18,4) NOT NULL,
 CONSTRAINT fk_inv_consumo_mov FOREIGN KEY (mov_id) REFERENCES inv_mov_lab (id), CONSTRAINT fk_inv_consumo_capa FOREIGN KEY (capa_id) REFERENCES inv_capa_lab (id)
) ENGINE=InnoDB;
DROP TRIGGER IF EXISTS trg_inv_mov_sin_update;
CREATE TRIGGER trg_inv_mov_sin_update BEFORE UPDATE ON inv_mov_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el libro de movimientos de inventario es insert-only';
DROP TRIGGER IF EXISTS trg_inv_mov_sin_delete;
CREATE TRIGGER trg_inv_mov_sin_delete BEFORE DELETE ON inv_mov_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el libro de movimientos de inventario es insert-only';
DROP TRIGGER IF EXISTS trg_inv_consumo_sin_update;
CREATE TRIGGER trg_inv_consumo_sin_update BEFORE UPDATE ON inv_consumo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'los consumos de capas son insert-only';
DROP TRIGGER IF EXISTS trg_inv_consumo_sin_delete;
CREATE TRIGGER trg_inv_consumo_sin_delete BEFORE DELETE ON inv_consumo_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'los consumos de capas son insert-only';
DROP TRIGGER IF EXISTS trg_inv_capa_sin_delete;
CREATE TRIGGER trg_inv_capa_sin_delete BEFORE DELETE ON inv_capa_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'las capas de inventario no se borran';
DROP TRIGGER IF EXISTS trg_inv_config_hist_sin_update;
CREATE TRIGGER trg_inv_config_hist_sin_update BEFORE UPDATE ON inv_config_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de configuración es insert-only';
DROP TRIGGER IF EXISTS trg_inv_config_hist_sin_delete;
CREATE TRIGGER trg_inv_config_hist_sin_delete BEFORE DELETE ON inv_config_hist_lab FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'el historial de configuración es insert-only';
