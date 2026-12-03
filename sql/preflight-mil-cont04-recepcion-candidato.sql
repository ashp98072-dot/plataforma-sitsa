-- BORRADOR DE SOLO LECTURA. Revisión previa obligatoria y no ejecutado en producción.
-- Definir explícitamente @esquema en la sesión. NULL o invisible obliga a DETENER.
SELECT @esquema AS esquema_solicitado,
       CASE WHEN @esquema IS NULL OR @esquema = '' THEN 'DETENER: esquema no indicado'
            WHEN NOT EXISTS (SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = @esquema) THEN 'DETENER: esquema no visible'
            ELSE 'REVISAR: visibilidad de esquema no garantiza visibilidad de objetos' END AS diagnostico;
SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria','mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY TABLE_NAME;
SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLLATION_NAME,EXTRA FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,ORDINAL_POSITION;
SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX;
SELECT TABLE_NAME,CONSTRAINT_NAME,CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA=@esquema AND TABLE_NAME IN ('usuarios','compras_requerimientos','compras_requerimiento_lineas','auditoria') ORDER BY TABLE_NAME,CONSTRAINT_NAME;
SELECT EVENT_OBJECT_TABLE,TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION FROM information_schema.TRIGGERS
 WHERE TRIGGER_SCHEMA=@esquema AND EVENT_OBJECT_TABLE IN ('compras_requerimientos','compras_requerimiento_lineas','auditoria','mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY EVENT_OBJECT_TABLE,TRIGGER_NAME;
