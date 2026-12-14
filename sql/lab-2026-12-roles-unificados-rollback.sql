-- Recuperación (laboratorio): quita las guardas y descongela la tabla del motor. Las filas copiadas a cont_cuentas_rol NO se borran (el CHECK ampliado se conserva para no invalidarlas).
DROP TRIGGER IF EXISTS trg_cont_reglas_sintetica_ins;
DROP TRIGGER IF EXISTS trg_cont_reglas_sintetica_upd;
DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_insert;
DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_update;
DROP TRIGGER IF EXISTS trg_cont_rol_motor_sin_delete;
