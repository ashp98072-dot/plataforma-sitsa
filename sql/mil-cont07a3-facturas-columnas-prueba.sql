-- Solo para el esquema sintético mínimo mil06_sintetico del laboratorio local.
-- Añade columnas opcionales que el listado real de Facturación necesita.
-- No aplicar en producción ni usar como migración del esquema de aplicación.
ALTER TABLE fact_facturas
  ADD COLUMN IF NOT EXISTS observaciones TEXT NULL,
  ADD COLUMN IF NOT EXISTS creado_por INT NULL,
  ADD COLUMN IF NOT EXISTS creado_en DATETIME NULL,
  ADD COLUMN IF NOT EXISTS actualizado_por INT NULL,
  ADD COLUMN IF NOT EXISTS actualizado_en DATETIME NULL,
  ADD COLUMN IF NOT EXISTS subtotal DECIMAL(14,2) NULL,
  ADD COLUMN IF NOT EXISTS iva_monto DECIMAL(14,2) NULL,
  ADD COLUMN IF NOT EXISTS porcentaje_iva DECIMAL(6,2) NULL,
  ADD COLUMN IF NOT EXISTS precio_incluye_iva TINYINT NULL,
  ADD COLUMN IF NOT EXISTS cliente_nit_snapshot VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS cliente_direccion_snapshot VARCHAR(255) NULL;
