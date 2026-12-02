-- MIL-CONT-02B: diagnóstico de METADATOS, solo lectura; probado solo en laboratorio sintético.
-- Seleccionar y verificar el esquema objetivo fuera de este archivo; no autoriza migrar.
-- Los resultados pueden revelar metadatos internos: compartir solo con personal autorizado.
-- Una tabla o columna ausente devuelve cero filas: contrastar con la matriz del informe.
SELECT DATABASE() AS esquema_seleccionado, VERSION() AS version_motor, @@sql_mode AS sql_mode;

SELECT table_name, table_type, engine, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_name IN
 ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas','compras_linea_documentos',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones',
  'cont_entidades','cont_cuentas','cont_asientos','cont_asiento_detalle','cont_eventos','auditoria')
ORDER BY table_name;

SELECT table_name, ordinal_position, column_name, column_type, is_nullable, column_default, extra, collation_name
FROM information_schema.columns
WHERE table_schema = DATABASE() AND table_name IN
 ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas','compras_linea_documentos',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones',
  'cont_entidades','cont_cuentas','cont_asientos','cont_asiento_detalle','cont_eventos')
ORDER BY table_name, ordinal_position;

SELECT table_name, index_name, non_unique, seq_in_index, column_name, sub_part, collation
FROM information_schema.statistics
WHERE table_schema = DATABASE() AND table_name IN
 ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cont_entidades','cont_cuentas')
ORDER BY table_name, index_name, seq_in_index;

SELECT k.table_name, k.constraint_name, k.ordinal_position, k.column_name,
       k.referenced_table_name, k.referenced_column_name, r.update_rule, r.delete_rule
FROM information_schema.key_column_usage k
LEFT JOIN information_schema.referential_constraints r
 ON r.constraint_schema=k.constraint_schema AND r.table_name=k.table_name AND r.constraint_name=k.constraint_name
WHERE k.table_schema=DATABASE() AND k.referenced_table_name IS NOT NULL AND k.table_name IN
 ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas','compras_linea_documentos',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cont_eventos')
ORDER BY k.table_name, k.constraint_name, k.ordinal_position;

SELECT event_object_table, trigger_name, action_timing, event_manipulation
FROM information_schema.triggers
WHERE trigger_schema=DATABASE() AND event_object_table IN
 ('compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cont_eventos')
ORDER BY event_object_table, trigger_name;

-- Definiciones CHECK: disponibilidad y visibilidad dependen del motor y privilegios.
SELECT t.table_name, t.constraint_name, t.constraint_type, c.check_clause
FROM information_schema.table_constraints t
LEFT JOIN information_schema.check_constraints c
 ON c.constraint_schema=t.constraint_schema AND c.constraint_name=t.constraint_name
WHERE t.constraint_schema=DATABASE() AND t.constraint_type='CHECK'
 AND t.table_name IN ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY t.table_name, t.constraint_name;

SELECT table_name, constraint_name, constraint_type
FROM information_schema.table_constraints
WHERE constraint_schema=DATABASE() AND table_name IN
 ('compras_proveedores','compras_requerimientos','compras_requerimiento_lineas',
  'cxp_proveedor_fiscal','cxp_facturas','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY table_name, constraint_type, constraint_name;
