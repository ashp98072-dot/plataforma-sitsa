-- MIL-ACEL-03 T4 — conciliación bancaria persistente, esquema de LABORATORIO (bases desechables; después de T1 y T2/T3).
-- El formato de extracto es SINTÉTICO (SINTETICO-CSV-1): no hay muestras reales de extractos de ningún banco. Cuando existan, se agrega un parser por banco
-- sin tocar este esquema. Convención de signo del monto de la línea: negativo = débito (salida de dinero), positivo = crédito.
SET NAMES utf8mb4;

CREATE TABLE tes_extractos (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  formato VARCHAR(20) NOT NULL DEFAULT 'SINTETICO-CSV-1',
  periodo_desde DATE NOT NULL, periodo_hasta DATE NOT NULL,
  saldo_inicial DECIMAL(14,2) NOT NULL, saldo_final DECIMAL(14,2) NOT NULL,
  huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  importado_por INT NOT NULL, importado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tes_ext_ambito (empresa_id, entidad_id, id),
  UNIQUE KEY uq_tes_ext_huella (empresa_id, entidad_id, cuenta_bancaria_id, huella),
  CONSTRAINT fk_tes_ext_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_bancaria_id) REFERENCES cont_cuentas_bancarias(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_ext_usuario FOREIGN KEY (importado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_ext_periodo CHECK (periodo_desde <= periodo_hasta)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tes_extracto_lineas (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, extracto_id INT NOT NULL, cuenta_bancaria_id INT NOT NULL,
  linea_no INT NOT NULL, fecha DATE NOT NULL, descripcion VARCHAR(300) NOT NULL, referencia VARCHAR(80) NULL,
  monto DECIMAL(14,2) NOT NULL,
  estado VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE',
  UNIQUE KEY uq_tes_lin_no (extracto_id, linea_no),
  UNIQUE KEY uq_tes_lin_ambito (empresa_id, entidad_id, id),
  KEY idx_tes_lin_estado (empresa_id, entidad_id, cuenta_bancaria_id, estado),
  CONSTRAINT fk_tes_lin_extracto FOREIGN KEY (empresa_id, entidad_id, extracto_id) REFERENCES tes_extractos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_tes_lin_estado CHECK (estado IN ('PENDIENTE','CONCILIADA')),
  CONSTRAINT ck_tes_lin_monto CHECK (monto <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial: una conciliación deshecha se conserva (activa NULL). Los UNIQUE con NULL permiten N deshechas y a lo sumo UNA activa por línea y por desembolso.
CREATE TABLE tes_conciliaciones (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, linea_id BIGINT NOT NULL, desembolso_id INT NOT NULL,
  tipo VARCHAR(10) NOT NULL, regla VARCHAR(40) NULL, activa TINYINT NULL DEFAULT 1,
  conciliado_por INT NOT NULL, conciliado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deshecho_por INT NULL, deshecho_en DATETIME NULL, motivo_deshacer VARCHAR(500) NULL,
  UNIQUE KEY uq_tes_con_linea (linea_id, activa),
  UNIQUE KEY uq_tes_con_desembolso (desembolso_id, activa),
  CONSTRAINT fk_tes_con_linea FOREIGN KEY (empresa_id, entidad_id, linea_id) REFERENCES tes_extracto_lineas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_con_desembolso FOREIGN KEY (empresa_id, entidad_id, desembolso_id) REFERENCES tes_desembolsos(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_tes_con_usuario FOREIGN KEY (conciliado_por) REFERENCES usuarios(id),
  CONSTRAINT ck_tes_con_tipo CHECK (tipo IN ('AUTOMATICA','MANUAL')),
  CONSTRAINT ck_tes_con_activa CHECK (activa IS NULL OR activa = 1),
  CONSTRAINT ck_tes_con_deshecha CHECK ((COALESCE(activa,0) = 1 AND deshecho_por IS NULL AND deshecho_en IS NULL AND motivo_deshacer IS NULL) OR (activa IS NULL AND deshecho_por IS NOT NULL AND deshecho_en IS NOT NULL AND motivo_deshacer IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_deshacer)) > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
