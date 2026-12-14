-- REP-SEM-08-002 (F6) — INMUTABILIDAD en la base de datos (defensa adicional a la guarda de aplicación). PROPUESTA para revisión de DBA.
-- Solo crea disparadores (DROP TRIGGER IF EXISTS + CREATE TRIGGER) sobre tablas rep_*; no altera tablas ni datos. Probada ÚNICAMENTE en MariaDB desechable (arnés rep_sem_arnes_*).
-- NO se aplica a ninguna base real sin autorización explícita (requiere el privilegio TRIGGER). Requiere REP-SEM-08-001.
-- Efecto: un reporte EN_REVISION/APROBADO/ANULADO y sus líneas no pueden modificarse con SQL directo; un APROBADO solo puede pasar a ANULADO; al ANULAR, las líneas solo pueden pasar a
-- vigente = 0 (liberan los viajes) sin tocar ningún dato económico. Las tablas de trazabilidad son APPEND-ONLY.
-- Concurrencia (REP-SEM-09): los disparadores de líneas/economía leen el estado del reporte con LOCK IN SHARE MODE. Una modificación directa concurrente con una aprobación/anulación (que retiene
-- la fila del reporte FOR UPDATE) ESPERA y, al confirmarse la otra transacción, ve el estado vigente y es rechazada; nunca decide con un estado anterior. Las operaciones de la aplicación ya
-- retienen la cabecera (bloqueo propio compatible). Limitación residual: SQL directo bloquea primero la línea y después la cabecera (orden inverso al protocolo común, que no puede cambiarse
-- desde un disparador); frente a una operación de la aplicación puede producirse un interbloqueo que InnoDB resuelve abortando UNA de las dos (la aplicación reintenta acotadamente y falla cerrada).

DELIMITER //

DROP TRIGGER IF EXISTS trg_reprep_bu//
CREATE TRIGGER trg_reprep_bu BEFORE UPDATE ON rep_reportes FOR EACH ROW
BEGIN
  IF OLD.estado = 'ANULADO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: un reporte ANULADO no se modifica';
  END IF;
  IF OLD.estado IN ('EN_REVISION','APROBADO') THEN
    IF NOT (NEW.empresa_id <=> OLD.empresa_id AND NEW.cliente_tms_id <=> OLD.cliente_tms_id AND NEW.plantilla_id <=> OLD.plantilla_id AND NEW.entidad_id <=> OLD.entidad_id
            AND NEW.periodo_desde <=> OLD.periodo_desde AND NEW.periodo_hasta <=> OLD.periodo_hasta AND NEW.numero <=> OLD.numero AND NEW.reemplaza_reporte_id <=> OLD.reemplaza_reporte_id
            AND NEW.clave_envio <=> OLD.clave_envio AND NEW.huella_creacion <=> OLD.huella_creacion) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: datos de identidad del reporte en revision o aprobado';
    END IF;
  END IF;
  IF OLD.estado = 'APROBADO' THEN
    IF NEW.estado <> 'ANULADO' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: un reporte APROBADO solo puede anularse';
    END IF;
    IF NOT (NEW.aprobado_total <=> OLD.aprobado_total AND NEW.aprobado_huella <=> OLD.aprobado_huella AND NEW.aprobado_por <=> OLD.aprobado_por AND NEW.aprobado_en <=> OLD.aprobado_en) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la aprobacion no se modifica';
    END IF;
  END IF;
  IF OLD.estado = 'EN_REVISION' AND NEW.estado = 'APROBADO' THEN
    IF NEW.aprobado_huella IS NULL OR NEW.aprobado_total IS NULL OR NEW.aprobado_por IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: aprobar exige huella, total y usuario';
    END IF;
  END IF;
  IF OLD.estado = 'BORRADOR' AND NEW.estado IN ('APROBADO') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: un borrador no se aprueba sin pasar por revision';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_reprep_bd//
CREATE TRIGGER trg_reprep_bd BEFORE DELETE ON rep_reportes FOR EACH ROW
BEGIN
  IF OLD.estado <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: solo un borrador puede eliminarse';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replin_bi//
CREATE TRIGGER trg_replin_bi BEFORE INSERT ON rep_reporte_lineas FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT estado INTO v FROM rep_reportes WHERE empresa_id = NEW.empresa_id AND id = NEW.reporte_id LOCK IN SHARE MODE;
  IF v IS NOT NULL AND v <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: no se agregan lineas a un reporte que no es borrador';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replin_bu//
CREATE TRIGGER trg_replin_bu BEFORE UPDATE ON rep_reporte_lineas FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT estado INTO v FROM rep_reportes WHERE empresa_id = OLD.empresa_id AND id = OLD.reporte_id LOCK IN SHARE MODE;
  IF v IN ('EN_REVISION','APROBADO') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: las lineas de un reporte en revision o aprobado no se modifican';
  END IF;
  IF v = 'ANULADO' THEN
    IF NOT (OLD.vigente = 1 AND NEW.vigente = 0 AND NEW.plan_id <=> OLD.plan_id AND NEW.reporte_id <=> OLD.reporte_id AND NEW.fecha_servicio <=> OLD.fecha_servicio AND NEW.km_origen <=> OLD.km_origen
            AND NEW.km_final <=> OLD.km_final AND NEW.tamano_codigo <=> OLD.tamano_codigo AND NEW.modo_calculo <=> OLD.modo_calculo AND NEW.tarifa_id <=> OLD.tarifa_id
            AND NEW.tarifa_unitaria <=> OLD.tarifa_unitaria AND NEW.monto_calculado <=> OLD.monto_calculado AND NEW.monto_final <=> OLD.monto_final AND NEW.moneda <=> OLD.moneda
            AND NEW.ajustada <=> OLD.ajustada AND NEW.precio_incluye_iva <=> OLD.precio_incluye_iva) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: en un reporte anulado las lineas solo pueden liberarse (vigente = 0)';
    END IF;
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replin_bd//
CREATE TRIGGER trg_replin_bd BEFORE DELETE ON rep_reporte_lineas FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT estado INTO v FROM rep_reportes WHERE empresa_id = OLD.empresa_id AND id = OLD.reporte_id LOCK IN SHARE MODE;
  IF v IS NOT NULL AND v <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: no se eliminan lineas de un reporte que no es borrador';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replineco_bi//
CREATE TRIGGER trg_replineco_bi BEFORE INSERT ON rep_linea_economia FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT r.estado INTO v FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id WHERE l.empresa_id = NEW.empresa_id AND l.id = NEW.linea_id LOCK IN SHARE MODE;
  IF v IS NOT NULL AND v <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la economia de un reporte que no es borrador no se modifica';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replineco_bu//
CREATE TRIGGER trg_replineco_bu BEFORE UPDATE ON rep_linea_economia FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT r.estado INTO v FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id WHERE l.empresa_id = OLD.empresa_id AND l.id = OLD.linea_id LOCK IN SHARE MODE;
  IF v IS NOT NULL AND v <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la economia de un reporte que no es borrador no se modifica';
  END IF;
END//

DROP TRIGGER IF EXISTS trg_replineco_bd//
CREATE TRIGGER trg_replineco_bd BEFORE DELETE ON rep_linea_economia FOR EACH ROW
BEGIN
  DECLARE v VARCHAR(20);
  SELECT r.estado INTO v FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id WHERE l.empresa_id = OLD.empresa_id AND l.id = OLD.linea_id LOCK IN SHARE MODE;
  IF v IS NOT NULL AND v <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_INMUTABLE: la economia de un reporte que no es borrador no se elimina';
  END IF;
END//

-- Tablas de trazabilidad APPEND-ONLY.
DROP TRIGGER IF EXISTS trg_repapr_bu//
CREATE TRIGGER trg_repapr_bu BEFORE UPDATE ON rep_aprobaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: rep_aprobaciones no se modifica'//
DROP TRIGGER IF EXISTS trg_repapr_bd//
CREATE TRIGGER trg_repapr_bd BEFORE DELETE ON rep_aprobaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: rep_aprobaciones no se elimina'//
DROP TRIGGER IF EXISTS trg_repaju_bu//
CREATE TRIGGER trg_repaju_bu BEFORE UPDATE ON rep_ajuste_autorizaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: rep_ajuste_autorizaciones no se modifica'//
DROP TRIGGER IF EXISTS trg_repaju_bd//
CREATE TRIGGER trg_repaju_bd BEFORE DELETE ON rep_ajuste_autorizaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: rep_ajuste_autorizaciones no se elimina'//
DROP TRIGGER IF EXISTS trg_reppolh_bu//
CREATE TRIGGER trg_reppolh_bu BEFORE UPDATE ON rep_politica_aprobacion_historial FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: el historial de politica no se modifica'//
DROP TRIGGER IF EXISTS trg_reppolh_bd//
CREATE TRIGGER trg_reppolh_bd BEFORE DELETE ON rep_politica_aprobacion_historial FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: el historial de politica no se elimina'//
DROP TRIGGER IF EXISTS trg_repleh_bu//
CREATE TRIGGER trg_repleh_bu BEFORE UPDATE ON rep_linea_eco_historial FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: el historial economico no se modifica'//
DROP TRIGGER IF EXISTS trg_repleh_bd//
CREATE TRIGGER trg_repleh_bd BEFORE DELETE ON rep_linea_eco_historial FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REP_APPEND_ONLY: el historial economico no se elimina'//

DELIMITER ;
