-- Debe devolver 2 filas con ok=1.
SELECT 'trg_asiento_cerrado_ins' AS control, COUNT(*) = 1 AS ok FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = 'trg_asiento_cerrado_ins'
UNION ALL SELECT 'trg_asiento_cerrado_upd', COUNT(*) = 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = 'trg_asiento_cerrado_upd';
