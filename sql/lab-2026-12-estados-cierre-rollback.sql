-- Recuperación (laboratorio): SOLO si no existen cierres ni lotes ni snapshots (son evidencia). Con datos, el camino es restaurar el respaldo previo a la migración.
DROP PROCEDURE IF EXISTS lab_estados_rollback;
CREATE PROCEDURE lab_estados_rollback()
BEGIN
  IF (SELECT COUNT(*) FROM cont_cierres) + (SELECT COUNT(*) FROM cont_lotes_saldos) + (SELECT COUNT(*) FROM cont_estado_snapshots) > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DETENER: hay cierres, lotes o estados persistidos; restaurar el respaldo previo a la migración';
  END IF;
  DROP TABLE cont_lotes_saldos_lineas; DROP TABLE cont_lotes_saldos; DROP TABLE cont_cierre_saldos; DROP TABLE cont_cierres; DROP TABLE cont_estado_snapshots; DROP TABLE cont_estado_clasificacion;
END;
CALL lab_estados_rollback();
DROP PROCEDURE lab_estados_rollback;
