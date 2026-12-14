-- Precheck (solo lectura): LISTO | YA_APLICADA | DETENER.
SELECT CASE
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND TABLE_NAME IN ('usuarios','cont_entidades','cont_cuentas','cont_asientos'))<4 THEN 'DETENER'
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_estado_clasificacion','cont_estado_snapshots','cont_cierres','cont_cierre_saldos','cont_lotes_saldos','cont_lotes_saldos_lineas'))=6 THEN 'YA_APLICADA'
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_estado_clasificacion','cont_estado_snapshots','cont_cierres','cont_cierre_saldos','cont_lotes_saldos','cont_lotes_saldos_lineas'))>0 THEN 'DETENER'
  ELSE 'LISTO' END AS estado;
