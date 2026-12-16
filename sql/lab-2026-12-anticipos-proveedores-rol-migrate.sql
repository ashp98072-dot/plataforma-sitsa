-- MIL-ACEL-14 — Rol SINTÉTICO ANTICIPOS_PROVEEDORES (alternativa A2 de la decisión #15, NO aprobada). SOLO LABORATORIO (bases desechables); NO aplicar a bases reales. Repetible.
-- Mientras esta migración no se aplique, el CHECK de cont_cuentas_rol rechaza el rol: el código lo conoce pero no se puede asignar ni usar fuera del laboratorio.
-- Requiere lab-2026-12-roles-unificados-migrate.sql y lab-2026-12-cxp-complemento-migrate.sql.
ALTER TABLE cont_cuentas_rol DROP CONSTRAINT IF EXISTS ck_cont_rol_valido;
ALTER TABLE cont_cuentas_rol ADD CONSTRAINT ck_cont_rol_valido CHECK (rol IN ('CLIENTES','IVA_POR_PAGAR','VENTAS_SERVICIOS','RETENCION_IVA','TRANSITO_BANCARIO','ANTICIPOS','DEVOLUCIONES_VENTAS','VENTAS_BIENES','PROVEEDORES','BANCOS','RESULTADO_EJERCICIO',
  'GASTOS_OPERATIVOS','OBLIGACIONES_OPERATIVAS','RECEPCIONES_POR_FACTURAR','INVENTARIO_CANECAS','GASTO_DEPRECIACION','DEPRECIACION_ACUMULADA','ACTIVOS_FIJOS','RESULTADO_BAJA_ACTIVOS','RETENCIONES_PROVEEDOR_POR_PAGAR','ANTICIPOS_PROVEEDORES'));
