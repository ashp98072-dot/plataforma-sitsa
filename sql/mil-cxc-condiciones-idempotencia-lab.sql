-- SOLO laboratorio desechable, después de mil-cxc-condiciones-lab.sql.
-- Filas previas sin clave no se atribuyen a una solicitud reconstruida.
ALTER TABLE cxc_condicion_lab ADD COLUMN clave VARCHAR(80) NULL, ADD COLUMN huella CHAR(64) NULL,
  ADD UNIQUE KEY uq_cxc_condicion_clave (empresa_id,entidad_id,clave);
ALTER TABLE cxc_vencimiento_lab ADD COLUMN clave VARCHAR(80) NULL, ADD COLUMN huella CHAR(64) NULL,
  ADD UNIQUE KEY uq_cxc_vencimiento_clave (empresa_id,entidad_id,clave);
