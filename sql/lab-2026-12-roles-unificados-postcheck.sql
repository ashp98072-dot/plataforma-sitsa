-- Postcheck: todas las filas deben traer ok=1.
SELECT 'check_roles_admite_motor' AS control, (SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='ck_cont_rol_valido' AND CHECK_CLAUSE LIKE '%PROVEEDORES%' AND CHECK_CLAUSE LIKE '%BANCOS%' AND CHECK_CLAUSE LIKE '%RESULTADO_EJERCICIO%')=1 AS ok
UNION ALL SELECT 'roles_motor_copiados', (SELECT COUNT(*) FROM cont_cuentas_rol_motor m LEFT JOIN cont_cuentas_rol r ON r.empresa_id=m.empresa_id AND r.entidad_id=m.entidad_id AND r.rol=m.rol AND r.cuenta_id=m.cuenta_id WHERE r.id IS NULL)=0
UNION ALL SELECT 'tabla_motor_congelada', (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME LIKE 'trg_cont_rol_motor_sin_%')=3
UNION ALL SELECT 'guarda_sintetica', (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME IN ('trg_cont_reglas_sintetica_ins','trg_cont_reglas_sintetica_upd'))=2
UNION ALL SELECT 'marca_existe', (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_motor_laboratorio')=1
UNION ALL SELECT 'sin_sinteticas_en_base_no_laboratorio', (SELECT COUNT(*) FROM cont_reglas WHERE estado='SINTETICA')=0 OR (SELECT COUNT(*) FROM cont_motor_laboratorio)>0;
