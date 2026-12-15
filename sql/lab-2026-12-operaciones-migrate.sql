-- MIL-ACEL-10 — Integración de operaciones con Contabilidad. SOLO LABORATORIO (bases desechables); NO aplicar a bases reales. Repetible.
-- Requiere: motor contable, roles unificados, centros de costo, activos/presupuestos (lab-2026-12-*).
-- 1) Roles contables SINTÉTICOS adicionales para las reglas de laboratorio (la cuenta de cada rol la configura Contabilidad; ninguna regla es definitiva).
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO',
  'GASTOS_OPERATIVOS','OBLIGACIONES_OPERATIVAS','RECEPCIONES_POR_FACTURAR','INVENTARIO_CANECAS','GASTO_DEPRECIACION','DEPRECIACION_ACUMULADA','ACTIVOS_FIJOS','RESULTADO_BAJA_ACTIVOS'));
-- 2) Habilitación POR ENTIDAD y tipo de operación: nada se contabiliza solo porque exista; Contabilidad (B1 «aprobación») habilita cada tipo y puede deshabilitarlo.
CREATE TABLE IF NOT EXISTS cont_op_habilitadas (
  empresa_id INT NOT NULL, entidad_id INT NOT NULL, tipo_evento VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  habilitada TINYINT(1) NOT NULL DEFAULT 0, actualizado_por INT NOT NULL, actualizado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, entidad_id, tipo_evento),
  CONSTRAINT ck_op_hab CHECK (habilitada IN (0,1)),
  CONSTRAINT fk_op_hab_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB;
-- 3) Presupuestos por centro de costo (0 = sin centro; el centro se valida en la aplicación contra la entidad).
ALTER TABLE cont_pres_lineas ADD COLUMN IF NOT EXISTS centro_id INT NOT NULL DEFAULT 0;
ALTER TABLE cont_pres_lineas DROP PRIMARY KEY, ADD PRIMARY KEY (presupuesto_id, cuenta_id, mes, centro_id);
-- 4) Aprobación PARA LABORATORIO de las reglas de depreciación (no es aprobación empresarial).
ALTER TABLE cont_af_reglas ADD COLUMN IF NOT EXISTS aprobada_por INT NULL;
ALTER TABLE cont_af_reglas ADD COLUMN IF NOT EXISTS aprobada_en DATETIME NULL;
-- 5) Atribución ÚNICA de un documento operativo a UNA entidad fiscal: impide contabilizar el mismo hecho en dos entidades. La fila nace con el evento y se conserva tras un reverso (un hecho reversado no se recontabiliza solo).
CREATE TABLE IF NOT EXISTS cont_op_atribuciones (
  empresa_id INT NOT NULL, tipo_evento VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, origen_tipo VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, origen_id BIGINT NOT NULL,
  entidad_id INT NOT NULL, evento_id INT NOT NULL, centro_id INT NULL, creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empresa_id, tipo_evento, origen_tipo, origen_id),
  KEY ix_op_atrib_entidad (empresa_id, entidad_id),
  CONSTRAINT fk_op_atrib_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT
) ENGINE=InnoDB;
