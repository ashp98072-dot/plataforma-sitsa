-- Precheck (solo lectura): LISTO | YA_APLICADA | DETENER. DETENER si el motor no está migrado o si un rol difiere entre cont_cuentas_rol y cont_cuentas_rol_motor.
SELECT CASE
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cont_cuentas_rol','cont_cuentas_rol_motor','cont_reglas'))<3 THEN 'DETENER'
  WHEN (SELECT COUNT(*) FROM cont_cuentas_rol_motor m JOIN cont_cuentas_rol r ON r.empresa_id=m.empresa_id AND r.entidad_id=m.entidad_id AND r.rol=m.rol AND r.cuenta_id<>m.cuenta_id)>0 THEN 'DETENER'
  WHEN (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_motor_laboratorio')=1
       AND (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME IN ('trg_cont_reglas_sintetica_ins','trg_cont_reglas_sintetica_upd','trg_cont_rol_motor_sin_insert'))=3 THEN 'YA_APLICADA'
  ELSE 'LISTO' END AS estado,
  (SELECT COUNT(*) FROM cont_cuentas_rol_motor m JOIN cont_cuentas_rol r ON r.empresa_id=m.empresa_id AND r.entidad_id=m.entidad_id AND r.rol=m.rol AND r.cuenta_id<>m.cuenta_id) AS conflictos_de_rol;
