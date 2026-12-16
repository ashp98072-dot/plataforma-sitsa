-- MIL-ACEL-14 §2 — Orígenes de ingreso de clientes (CXC_COBRO, CXC_ANTICIPO_CLIENTE). SOLO bases desechables de laboratorio: NO aplicar a bases reales. Repetible.
-- Requiere tes-t5-ingresos-laboratorio.sql. No altera datos: solo amplía el CHECK del origen.
ALTER TABLE tes_ingresos_lab DROP CONSTRAINT IF EXISTS ck_tesing_origen,
  ADD CONSTRAINT ck_tesing_origen CHECK (origen_tipo IN ('CXP_DEVOLUCION_ANTICIPO','CXC_COBRO','CXC_ANTICIPO_CLIENTE'));
