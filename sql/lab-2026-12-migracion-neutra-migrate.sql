-- MIL-ACEL-17 §A — Migración NEUTRAL: jerarquía de cuentas y registros PREPARADOS (clientes, proveedores, períodos, saldos bancarios, cheques pendientes, CxP abiertos).
-- SOLO LABORATORIO (bases desechables); NO aplicar a bases reales sin preflight y autorización. Repetible. Requiere lab-2026-12-migracion-migrate.sql.
-- No altera tablas existentes. Los PREPARADOS no son contabilidad: los promueve el escritor propietario de cada módulo (CxP, Tesorería, CxC de Codex) cuando se apruebe.
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS cont_cuentas_jerarquia_lab (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, padre_id INT NULL, imputable TINYINT(1) NOT NULL DEFAULT 1, lote_id INT NULL,
  PRIMARY KEY (empresa_id, entidad_id, cuenta_id),
  KEY ix_cjl_padre (empresa_id, entidad_id, padre_id),
  CONSTRAINT fk_cjl_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_cjl_padre FOREIGN KEY (empresa_id, entidad_id, padre_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_cjl_imputable CHECK (imputable IN (0,1))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_mig_preparados_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, lote_id INT NOT NULL,
  clase VARCHAR(24) NOT NULL, clave VARCHAR(160) NOT NULL, datos JSON NOT NULL, monto DECIMAL(18,2) NOT NULL DEFAULT 0,
  promovido TINYINT(1) NOT NULL DEFAULT 0, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_prep (empresa_id, entidad_id, clase, clave),
  KEY ix_prep_lote (lote_id),
  CONSTRAINT fk_prep_lote FOREIGN KEY (lote_id) REFERENCES cont_mig_lotes(id) ON DELETE RESTRICT,
  CONSTRAINT ck_prep_clase CHECK (clase IN ('CLIENTE','PROVEEDOR','PERIODO','SALDO_BANCARIO','CHEQUE_PENDIENTE','DOC_CXP','CXC_ABIERTO')),
  CONSTRAINT ck_prep_promovido CHECK (promovido IN (0,1))
) ENGINE=InnoDB;
