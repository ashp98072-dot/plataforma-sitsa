-- BORRADOR DE SOLO LECTURA. Revisión previa obligatoria y no ejecutado en producción.
-- Definir explícitamente @esquema en la sesión. NULL o invisible obliga a DETENER.
SELECT @esquema AS esquema_solicitado,
       CASE WHEN @esquema IS NULL OR @esquema = '' THEN 'DETENER: esquema no indicado'
            WHEN NOT EXISTS (SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = @esquema) THEN 'DETENER: esquema no visible'
            ELSE 'REVISAR: visibilidad de esquema no garantiza visibilidad de objetos' END AS diagnostico;
SELECT VERSION() AS version_mariadb, CURRENT_USER() AS cuenta_efectiva;
SELECT GRANTEE,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=CONCAT("'",SUBSTRING_INDEX(CURRENT_USER(),'@',1),"'@'",SUBSTRING_INDEX(CURRENT_USER(),'@',-1),"'") ORDER BY PRIVILEGE_TYPE;
SELECT GRANTEE,TABLE_SCHEMA,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.SCHEMA_PRIVILEGES WHERE TABLE_SCHEMA=@esquema ORDER BY GRANTEE,PRIVILEGE_TYPE;
SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria','mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY TABLE_NAME;
SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLLATION_NAME,EXTRA FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,ORDINAL_POSITION;
SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX;
SELECT TABLE_NAME,CONSTRAINT_NAME,CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,CONSTRAINT_NAME;
SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,ORDINAL_POSITION,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
 WHERE CONSTRAINT_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION;
SELECT CONSTRAINT_NAME,CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=@esquema ORDER BY CONSTRAINT_NAME;
SELECT TABLE_NAME,GRANTEE,PRIVILEGE_TYPE,IS_GRANTABLE FROM information_schema.TABLE_PRIVILEGES WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,GRANTEE,PRIVILEGE_TYPE;
SELECT TABLE_NAME,CONSTRAINT_NAME,REFERENCED_TABLE_NAME,UPDATE_RULE,DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,CONSTRAINT_NAME;
SHOW GRANTS;
SELECT EVENT_OBJECT_TABLE,TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION,ACTION_STATEMENT FROM information_schema.TRIGGERS
 WHERE TRIGGER_SCHEMA=@esquema AND EVENT_OBJECT_TABLE IN ('compras_requerimientos','compras_requerimiento_lineas','auditoria','mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY EVENT_OBJECT_TABLE,TRIGGER_NAME;
