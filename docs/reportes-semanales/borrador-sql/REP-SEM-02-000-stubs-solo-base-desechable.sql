-- SOLO PARA BASES DESECHABLES DE PRUEBA. Reproduce únicamente las columnas/índices de las tablas existentes que el borrador
-- REP-SEM-02-001 referencia (empresa_id/id compuestos). NO usar en ninguna base real. Fuente: sql/schema.sql de main
-- (uq_tmsplanes_empresa_id, uq_tmsclientes_empresa_id, cont_entidades UNIQUE (empresa_id, id), fact_facturas.id).
CREATE TABLE IF NOT EXISTS empresas (id INT AUTO_INCREMENT PRIMARY KEY, nombre VARCHAR(80)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS usuarios (id INT AUTO_INCREMENT PRIMARY KEY, nombre VARCHAR(80)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tms_clientes (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, nombre VARCHAR(80),
  UNIQUE KEY uq_tmsclientes_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tms_planes_viaje (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(80) NOT NULL, cliente_id INT NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'Programado', fecha_plan DATE NOT NULL,
  UNIQUE KEY uq_tmsplanes_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_entidades (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(20), nombre VARCHAR(80), activa TINYINT(1) DEFAULT 1,
  UNIQUE KEY uq_cont_entidad_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, estado_admin VARCHAR(20) NOT NULL DEFAULT 'Borrador') ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_factura_viajes (
  id INT AUTO_INCREMENT PRIMARY KEY, factura_id INT NOT NULL, plan_id INT NOT NULL, monto_asignado DECIMAL(14,2) NOT NULL,
  UNIQUE KEY uq_factviaje_plan (plan_id),
  CONSTRAINT fk_factviaje_factura FOREIGN KEY (factura_id) REFERENCES fact_facturas(id) ON DELETE CASCADE,
  CONSTRAINT fk_factviaje_plan FOREIGN KEY (plan_id) REFERENCES tms_planes_viaje(id) ON DELETE RESTRICT) ENGINE=InnoDB;
