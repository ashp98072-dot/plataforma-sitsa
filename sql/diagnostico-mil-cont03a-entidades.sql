-- MIL-CONT-03A: SOLO LECTURA. Ejecutar únicamente con autorización y contra
-- una copia de diagnóstico aprobada. No se seleccionan nombres ni IDs.
-- Verificar primero el esquema y las claves efectivamente instaladas.
SELECT table_name, column_name, column_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = DATABASE()
   AND table_name IN ('cont_entidad_usuarios', 'cont_entidades', 'usuario_empresa', 'usuarios')
   AND column_name IN ('empresa_id', 'entidad_id', 'usuario_id', 'id', 'activo', 'activa', 'puede_editar', 'acceso_todas_empresas');

SELECT table_name, index_name, non_unique, seq_in_index, column_name
  FROM information_schema.statistics
 WHERE table_schema = DATABASE() AND table_name = 'cont_entidad_usuarios'
 ORDER BY index_name, seq_in_index;

SELECT table_name, constraint_name, column_name, referenced_table_name, referenced_column_name, ordinal_position
  FROM information_schema.key_column_usage
 WHERE table_schema = DATABASE() AND table_name = 'cont_entidad_usuarios'
 ORDER BY constraint_name, ordinal_position;

-- Cobertura agregada de asignaciones legadas por empresa y entidad activas.
-- No equivale a cobertura de permisos efectivos: acceso_todas_empresas, roles,
-- permisos de módulo y vigencia de filas requieren decisión e investigación.
SELECT COUNT(*) AS entidades_activas,
       SUM(CASE WHEN a.asignaciones_activas > 0 THEN 1 ELSE 0 END) AS entidades_con_asignacion_activa,
       SUM(CASE WHEN COALESCE(a.asignaciones_activas, 0) = 0 THEN 1 ELSE 0 END) AS entidades_sin_asignacion_activa
  FROM cont_entidades e
  LEFT JOIN (SELECT empresa_id, entidad_id, COUNT(*) AS asignaciones_activas
               FROM cont_entidad_usuarios WHERE activo = 1 GROUP BY empresa_id, entidad_id) a
    ON a.empresa_id = e.empresa_id AND a.entidad_id = e.id
 WHERE e.activa = 1;

SELECT COUNT(*) AS asignaciones,
       SUM(CASE WHEN eu.activo = 1 THEN 1 ELSE 0 END) AS asignaciones_activas,
       SUM(CASE WHEN eu.activo = 1 AND eu.puede_editar = 1 THEN 1 ELSE 0 END) AS activas_con_edicion,
       SUM(CASE WHEN eu.activo = 1 AND (u.id IS NULL OR u.activo <> 1) THEN 1 ELSE 0 END) AS activas_usuario_inactivo_o_ausente,
       SUM(CASE WHEN eu.activo = 1 AND (e.id IS NULL OR e.activa <> 1) THEN 1 ELSE 0 END) AS activas_entidad_inactiva_o_ausente
  FROM cont_entidad_usuarios eu
  LEFT JOIN usuarios u ON u.id = eu.usuario_id
  LEFT JOIN cont_entidades e ON e.empresa_id = eu.empresa_id AND e.id = eu.entidad_id;

-- Solo usuarios con asociación empresarial explícita y activos: el conjunto
-- excluye usuarios con acceso global y no representa autorización efectiva.
SELECT COUNT(*) AS pares_usuario_empresa_explicitos,
       SUM(CASE WHEN COALESCE(a.n, 0) > 0 THEN 1 ELSE 0 END) AS pares_con_alguna_asignacion_activa,
       SUM(CASE WHEN COALESCE(a.n, 0) = 0 THEN 1 ELSE 0 END) AS pares_sin_asignacion_activa
  FROM usuario_empresa ue
  JOIN usuarios u ON u.id = ue.usuario_id AND u.activo = 1
  LEFT JOIN (SELECT empresa_id, usuario_id, COUNT(*) AS n FROM cont_entidad_usuarios WHERE activo = 1 GROUP BY empresa_id, usuario_id) a
    ON a.empresa_id = ue.empresa_id AND a.usuario_id = ue.usuario_id;
