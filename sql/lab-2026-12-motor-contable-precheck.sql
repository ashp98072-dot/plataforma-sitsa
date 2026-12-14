-- Precheck (solo lectura). Devuelve UNA fila: estado = LISTO | YA_APLICADA | DETENER, con el motivo.
SELECT CASE
  WHEN DATABASE() IS NULL OR VERSION() NOT LIKE '%MariaDB%' THEN 'DETENER'
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_NAME IN ('empresas','usuarios','cont_entidades','cont_cuentas','cont_asientos','cont_eventos'))<>6 THEN 'DETENER'
  WHEN (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_eventos' AND COLUMN_NAME IN ('origen_tipo','origen_id','reverso_de_id','moneda','regla_id'))=5 THEN 'YA_APLICADA'
  WHEN (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_eventos' AND COLUMN_NAME IN ('origen_tipo','origen_id','reverso_de_id','moneda','regla_id'))<>0 THEN 'DETENER'
  ELSE 'LISTO' END AS estado,
  CASE
  WHEN DATABASE() IS NULL OR VERSION() NOT LIKE '%MariaDB%' THEN 'No es una base MariaDB seleccionada'
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_NAME IN ('empresas','usuarios','cont_entidades','cont_cuentas','cont_asientos','cont_eventos'))<>6 THEN 'Faltan tablas padre InnoDB (infraestructura A no aplicada)'
  WHEN (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_eventos' AND COLUMN_NAME IN ('origen_tipo','origen_id','reverso_de_id','moneda','regla_id'))=5 THEN 'La generalización ya está aplicada (la migración es repetible)'
  WHEN (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_eventos' AND COLUMN_NAME IN ('origen_tipo','origen_id','reverso_de_id','moneda','regla_id'))<>0 THEN 'Estado parcial: revisar a mano antes de continuar'
  ELSE 'Esquema base verificado' END AS motivo,
  (SELECT COUNT(*) FROM cont_eventos) AS eventos_existentes, (SELECT COUNT(*) FROM cont_asientos) AS asientos_existentes;
