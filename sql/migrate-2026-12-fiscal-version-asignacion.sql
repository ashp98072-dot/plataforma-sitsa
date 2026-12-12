-- Requiere migrate-2026-12-fiscal-fuente-preparada.sql. Preparación de laboratorio.
-- No aplicar en producción antes de completar el protocolo de autorizaciones.
ALTER TABLE cont_fiscal_asignaciones ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 0;
