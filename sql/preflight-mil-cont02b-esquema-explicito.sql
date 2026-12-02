-- MIL-CONT-02B: inventario de SOLO LECTURA, no habilita instalación ni acredita privilegios.
-- El custodio debe reemplazar NULL por el nombre EXACTO del esquema de aplicación y ejecutar
-- todo en una sola sesión. No usar DATABASE() para filtrar information_schema. No consultar datos.
-- La falta de visibilidad puede ocultar objetos: NUNCA interpretar una fila ausente como permiso
-- para migrar. Los resultados contienen metadatos internos; compartirlos solo con autorizados.
SET @esquema = NULL;

SELECT @esquema AS esquema_solicitado, DATABASE() AS esquema_seleccionado, VERSION() AS version_motor,
       @@sql_mode AS sql_mode, @@foreign_key_checks AS foreign_key_checks,
       @@check_constraint_checks AS check_constraint_checks,
       CASE WHEN @esquema IS NULL OR TRIM(@esquema)='' OR LOWER(@esquema) IN ('information_schema','mysql','performance_schema','sys')
                  OR NOT EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name=@esquema)
            THEN 'DETENER: esquema invalido, inexistente o no visible'
            ELSE 'REVISAR: visibilidad y contrato no garantizados' END AS diagnostico;

-- Incluye dependencias del lector, guardas, registro manual y auditoría; pagos son informativos.
SELECT x.nombre AS tabla_requerida, t.table_type, t.engine, t.table_collation,
       CASE WHEN t.table_name IS NULL THEN 'AUSENTE O NO VISIBLE' WHEN t.engine<>'InnoDB' THEN 'REVISAR MOTOR' ELSE 'VISIBLE: REVISAR' END AS resultado
FROM (SELECT 'usuarios' nombre UNION ALL SELECT 'empresas' UNION ALL SELECT 'usuario_empresa' UNION ALL SELECT 'usuario_modulo'
 UNION ALL SELECT 'cont_entidades' UNION ALL SELECT 'cont_cuentas' UNION ALL SELECT 'compras_proveedores'
 UNION ALL SELECT 'compras_requerimientos' UNION ALL SELECT 'compras_requerimiento_lineas'
 UNION ALL SELECT 'cxp_proveedor_fiscal' UNION ALL SELECT 'cxp_facturas' UNION ALL SELECT 'auditoria') x
LEFT JOIN information_schema.tables t ON t.table_schema=@esquema AND t.table_name=x.nombre
ORDER BY x.nombre;

SELECT table_name, ordinal_position, column_name, column_type, is_nullable, column_default, extra, character_set_name, collation_name
FROM information_schema.columns WHERE table_schema=@esquema AND table_name IN
 ('usuarios','empresas','usuario_empresa','usuario_modulo','cont_entidades','cont_cuentas','compras_proveedores',
  'compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','auditoria','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY table_name,ordinal_position;

SELECT table_name,index_name,non_unique,seq_in_index,column_name,sub_part,collation,index_type
FROM information_schema.statistics WHERE table_schema=@esquema AND table_name IN
 ('usuarios','empresas','usuario_empresa','usuario_modulo','cont_entidades','cont_cuentas','compras_proveedores',
  'compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','auditoria','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY table_name,index_name,seq_in_index;

SELECT k.table_name,k.constraint_name,k.ordinal_position,k.column_name,k.referenced_table_schema,k.referenced_table_name,
       k.referenced_column_name,r.update_rule,r.delete_rule
FROM information_schema.key_column_usage k
LEFT JOIN information_schema.referential_constraints r ON r.constraint_schema=k.constraint_schema AND r.table_name=k.table_name AND r.constraint_name=k.constraint_name
WHERE k.constraint_schema=@esquema AND k.referenced_table_name IS NOT NULL AND k.table_name IN
 ('usuarios','empresas','usuario_empresa','usuario_modulo','cont_entidades','cont_cuentas','compras_proveedores',
  'compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','auditoria','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY k.table_name,k.constraint_name,k.ordinal_position;

SELECT t.table_name,t.constraint_name,t.constraint_type,c.check_clause
FROM information_schema.table_constraints t
LEFT JOIN information_schema.check_constraints c ON c.constraint_schema=t.constraint_schema AND c.table_name=t.table_name AND c.constraint_name=t.constraint_name
WHERE t.constraint_schema=@esquema AND t.table_name IN
 ('usuarios','empresas','usuario_empresa','usuario_modulo','cont_entidades','cont_cuentas','compras_proveedores',
  'compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','auditoria','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY t.table_name,t.constraint_type,t.constraint_name;

SELECT event_object_table,trigger_name,action_timing,event_manipulation,action_statement
FROM information_schema.triggers WHERE trigger_schema=@esquema AND event_object_table IN
 ('usuarios','empresas','usuario_empresa','usuario_modulo','cont_entidades','cont_cuentas','compras_proveedores',
  'compras_requerimientos','compras_requerimiento_lineas','cxp_proveedor_fiscal','cxp_facturas','auditoria','cxp_pagos','cxp_pago_aplicaciones')
ORDER BY event_object_table,trigger_name;

-- La identidad documental debe ser UNIQUE por empresa/proveedor/serie/numero normalizados.
SELECT table_name,index_name,non_unique,GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS columnas,
       SUM(sub_part IS NOT NULL) AS columnas_con_prefijo
FROM information_schema.statistics WHERE table_schema=@esquema AND table_name='cxp_facturas'
GROUP BY table_name,index_name,non_unique ORDER BY index_name;

-- Inventario solamente: comparar con preflight M-3A y sus firmas, comprobar permisos reales,
-- triggers y rollback en laboratorio. Si existen tablas ausentes o invisibles, motor distinto,
-- UNIQUE incompatible o semántica desconocida: DETENER. No genera estado FINAL/CLEAN.
