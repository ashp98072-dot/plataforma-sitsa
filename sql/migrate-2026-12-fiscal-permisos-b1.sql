-- Preparación aditiva para auditoría. No concede permisos automáticamente.
-- No aplicar en producción hasta aprobar gobierno, recuperación e integración.
ALTER TABLE cont_fiscal_asignaciones
  ADD COLUMN puede_consultar TINYINT NOT NULL DEFAULT 0,
  ADD COLUMN puede_gestionar TINYINT NOT NULL DEFAULT 0,
  ADD COLUMN puede_aprobar TINYINT NOT NULL DEFAULT 0,
  ADD CONSTRAINT ck_fiscal_consultar CHECK (puede_consultar IN (0,1)),
  ADD CONSTRAINT ck_fiscal_gestionar CHECK (puede_gestionar IN (0,1)),
  ADD CONSTRAINT ck_fiscal_aprobar CHECK (puede_aprobar IN (0,1));
