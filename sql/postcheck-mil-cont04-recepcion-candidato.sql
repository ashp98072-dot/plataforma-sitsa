-- BORRADOR DE SOLO LECTURA. No ejecutado en producción ni equivale a aprobación.
SELECT @esquema AS esquema_solicitado,
       CASE WHEN @esquema IS NULL OR @esquema = '' OR NOT EXISTS (SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=@esquema)
            THEN 'DETENER: esquema no indicado o invisible' ELSE 'REVISAR: comparar cada resultado con contrato aprobado' END AS diagnostico;
SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY TABLE_NAME;
SELECT TABLE_NAME,CONSTRAINT_NAME,CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA=@esquema AND TABLE_NAME IN ('mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY TABLE_NAME,CONSTRAINT_NAME;
SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA=@esquema AND TABLE_NAME IN ('mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX;
SELECT EVENT_OBJECT_TABLE,TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION FROM information_schema.TRIGGERS
 WHERE TRIGGER_SCHEMA=@esquema AND EVENT_OBJECT_TABLE IN ('mil04_eventos_lab','mil04_idempotencia_lab') ORDER BY EVENT_OBJECT_TABLE,TRIGGER_NAME;
