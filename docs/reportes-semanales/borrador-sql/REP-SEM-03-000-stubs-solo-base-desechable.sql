-- SOLO PARA BASES SINTÉTICAS DESECHABLES (modo «stubs» del arnés). Reproduce únicamente las columnas e índices de las tablas
-- existentes que el modelo REP-SEM-03-001 referencia. NO es el esquema real: el modo «real» (scripts/ci/rep-sem) carga las
-- definiciones de sql/schema.sql y las migraciones de facturación de main. NO usar en ninguna base real.
-- Fuente de los índices destino (main): uq_tmsplanes_empresa_id, uq_tmsclientes_empresa_id, uq_cont_entidad_empresa_id y
-- uq_factura_ambito (empresa_id, entidad_id, id) de sql/migrate-2026-10-fel-2a-modelo.sql.
CREATE TABLE IF NOT EXISTS empresas (id INT AUTO_INCREMENT PRIMARY KEY, nombre VARCHAR(80)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS usuarios (id INT AUTO_INCREMENT PRIMARY KEY, nombre VARCHAR(80)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tms_clientes (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, nombre VARCHAR(80),
  UNIQUE KEY uq_tmsclientes_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS clientes (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, nombre VARCHAR(80), tms_cliente_id INT NULL,
  UNIQUE KEY uq_clientes_tms (empresa_id, tms_cliente_id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS tms_planes_viaje (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(80) NOT NULL, cliente_id INT NULL,
  estado VARCHAR(40) NOT NULL DEFAULT 'Programado', fecha_plan DATE NOT NULL,
  UNIQUE KEY uq_tmsplanes_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS cont_entidades (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(20), nombre VARCHAR(80), activa TINYINT(1) DEFAULT 1,
  UNIQUE KEY uq_cont_entidad_empresa_id (empresa_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_facturas (
  id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, cliente_id INT NULL, entidad_id INT NULL,
  estado_admin VARCHAR(20) NOT NULL DEFAULT 'Borrador',
  UNIQUE KEY uq_factura_ambito (empresa_id, entidad_id, id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fact_factura_viajes (
  id INT AUTO_INCREMENT PRIMARY KEY, factura_id INT NOT NULL, plan_id INT NOT NULL, monto_asignado DECIMAL(14,2) NOT NULL,
  UNIQUE KEY uq_factviaje_plan (plan_id),
  CONSTRAINT fk_factviaje_factura FOREIGN KEY (factura_id) REFERENCES fact_facturas(id) ON DELETE CASCADE,
  CONSTRAINT fk_factviaje_plan FOREIGN KEY (plan_id) REFERENCES tms_planes_viaje(id) ON DELETE RESTRICT) ENGINE=InnoDB;
