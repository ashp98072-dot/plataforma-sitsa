-- Diagnostico de SOLO LECTURA; no ejecutado en produccion.
-- Sustituir por el nombre explicito confirmado del esquema antes de usar.
-- Requiere revision y autorizacion separadas. Un resultado vacio puede indicar
-- falta de visibilidad; no acredita ausencia ni compatibilidad del objeto.
SET @esquema = 'ESQUEMA_A_CONFIRMAR';
SELECT VERSION() AS version, CURRENT_USER() AS cuenta, @@tx_isolation AS aislamiento;
SHOW GRANTS FOR CURRENT_USER;
SELECT table_name, engine, table_collation FROM information_schema.tables
 WHERE table_schema = @esquema AND table_name IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal','auditoria','cont_entidades','compras_proveedores','cont_asientos','cont_cxp') ORDER BY table_name;
SELECT table_name,column_name,column_type,is_nullable,column_default,extra FROM information_schema.columns
 WHERE table_schema = @esquema AND table_name IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal','auditoria','cont_entidades','compras_proveedores','cont_asientos','cont_cxp') ORDER BY table_name,ordinal_position;
SELECT table_name,index_name,non_unique,seq_in_index,column_name FROM information_schema.statistics
 WHERE table_schema = @esquema AND table_name IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal','auditoria','cont_entidades','compras_proveedores','cont_asientos','cont_cxp') ORDER BY table_name,index_name,seq_in_index;
SELECT k.table_name,k.constraint_name,k.ordinal_position,k.column_name,k.referenced_table_schema,k.referenced_table_name,k.referenced_column_name,r.update_rule,r.delete_rule
 FROM information_schema.key_column_usage k LEFT JOIN information_schema.referential_constraints r
 ON r.constraint_schema=k.constraint_schema AND r.constraint_name=k.constraint_name AND r.table_name=k.table_name
 WHERE k.table_schema=@esquema AND k.referenced_table_name IS NOT NULL AND k.table_name IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal') ORDER BY k.table_name,k.constraint_name,k.ordinal_position;
SELECT tc.table_name,tc.constraint_name,cc.check_clause FROM information_schema.table_constraints tc
 JOIN information_schema.check_constraints cc ON cc.constraint_schema=tc.constraint_schema AND cc.constraint_name=tc.constraint_name
 WHERE tc.table_schema=@esquema AND tc.constraint_type='CHECK' AND tc.table_name IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal') ORDER BY tc.table_name,tc.constraint_name;
SELECT trigger_name,event_object_table,action_timing,event_manipulation,action_statement FROM information_schema.triggers
 WHERE trigger_schema=@esquema AND event_object_table IN ('cxp_facturas','cxp_pagos','cxp_pago_aplicaciones','cxp_proveedor_fiscal','auditoria') ORDER BY event_object_table,trigger_name;
