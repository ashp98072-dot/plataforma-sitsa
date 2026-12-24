-- MIL-ACEL-CIERRE-07 P1-A (A14/A15/R03, SOLO laboratorio): políticas versionadas SINTÉTICAS por TIPO DE OPERACIÓN (criterio 'OPERACION') para operaciones sin importe
-- (cierre y reapertura contable, reversión de notas, revocación de configuraciones sensibles). No simulan un importe Q0: monto_desde/monto_hasta son NULL con un CHECK que lo exige.
-- Siguen siendo propuestas deshabilitadas por defecto (ninguna fila hasta que alguien crea y otra persona activa). Repetible.
ALTER TABLE cont_politica_aut_lab ADD COLUMN IF NOT EXISTS criterio VARCHAR(10) NOT NULL DEFAULT 'IMPORTE';
ALTER TABLE cont_politica_aut_lab MODIFY monto_desde DECIMAL(14,2) NULL;
ALTER TABLE cont_politica_aut_lab DROP CONSTRAINT IF EXISTS ck_pol_aut_criterio;
ALTER TABLE cont_politica_aut_lab ADD CONSTRAINT ck_pol_aut_criterio CHECK ((criterio='IMPORTE' AND monto_desde IS NOT NULL) OR (criterio='OPERACION' AND monto_desde IS NULL AND monto_hasta IS NULL));
DROP TRIGGER IF EXISTS trg_pol_aut_contenido;
CREATE TRIGGER trg_pol_aut_contenido BEFORE UPDATE ON cont_politica_aut_lab FOR EACH ROW SET NEW.operacion = OLD.operacion, NEW.criterio = OLD.criterio, NEW.monto_desde = OLD.monto_desde, NEW.monto_hasta = OLD.monto_hasta, NEW.autorizaciones_requeridas = OLD.autorizaciones_requeridas, NEW.version = OLD.version;
ALTER TABLE cont_autorizaciones_contenido_lab DROP CONSTRAINT IF EXISTS ck_cont_aut_cont_op;
ALTER TABLE cont_autorizaciones_contenido_lab ADD CONSTRAINT ck_cont_aut_cont_op CHECK (operacion IN ('A09_ROL','A09_REVOCACION','B14_AJUSTE','B14_REVERSO','C06_REVERSO','F06_PAGO_AUTORIZAR','A10_REGLA_AUTORIZAR','C02_OC_AUTORIZAR','NOTA_FISCAL_REVERSO','A14_POLITICA_AUTORIZAR','GOP_CONTABILIZAR','GOP_REVERSO','FDL_ENTREGA','FDL_REINTEGRO','FDL_REVERSO','RETC_REVERSO','TES_DESEMBOLSO_AUTORIZAR','TES_DESEMBOLSO_ANULAR','CIERRE_CONTABLE','REAPERTURA_CONTABLE'));
