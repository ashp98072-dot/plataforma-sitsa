-- MIL-ACEL-11 — Complemento de CxP (notas de crédito de proveedor y retención). SOLO LABORATORIO (bases desechables); NO aplicar a bases reales. Repetible.
-- Requiere: lab-2026-12-operaciones-migrate.sql y los CxP de laboratorio (cxp_facturas, mil-cont07-anticipos-cxp-lab.sql).
-- 1) Rol SINTÉTICO para el pasivo por retenciones a proveedores (decisión de negocio #7 pendiente: cuándo y a quién se constituye el pasivo).
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO',
  'GASTOS_OPERATIVOS','OBLIGACIONES_OPERATIVAS','RECEPCIONES_POR_FACTURAR','INVENTARIO_CANECAS','GASTO_DEPRECIACION','DEPRECIACION_ACUMULADA','ACTIVOS_FIJOS','RESULTADO_BAJA_ACTIVOS','RETENCIONES_PROVEEDOR_POR_PAGAR'));
-- 2) La tabla cxp_nota_credito_lab (decisión #6 A) vive con el resto de tablas lab de CxP en sql/mil-cont07-anticipos-cxp-lab.sql.
