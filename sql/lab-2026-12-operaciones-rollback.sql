-- Rollback de laboratorio de lab-2026-12-operaciones-migrate.sql. SOLO bases desechables.
ALTER TABLE cont_af_reglas DROP COLUMN IF EXISTS aprobada_en;
ALTER TABLE cont_af_reglas DROP COLUMN IF EXISTS aprobada_por;
DELETE FROM cont_pres_lineas WHERE centro_id <> 0;
ALTER TABLE cont_pres_lineas DROP PRIMARY KEY, ADD PRIMARY KEY (presupuesto_id, cuenta_id, mes);
ALTER TABLE cont_pres_lineas DROP COLUMN IF EXISTS centro_id;
DROP TABLE IF EXISTS cont_op_habilitadas;
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO'));
DROP TABLE IF EXISTS cont_op_atribuciones;
