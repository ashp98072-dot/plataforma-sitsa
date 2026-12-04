import {readFileSync} from 'node:fs';
import mysql from 'mysql2/promise';
const lab='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si')throw Error('Solo laboratorio local explícito.');
const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${lab}/cliente-sintetico.ini`,'utf8').replaceAll('\r',''))?.[1];
if(!password)throw Error('Credencial sintética inválida.');
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
try{
 const [[s]]=await c.query('SELECT VERSION() version,@@datadir datadir,@@bind_address binding,@@port port,DATABASE() db');
 if(!String(s.version).startsWith('11.8.9-MariaDB')||String(s.datadir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase()!==`${lab}/datos-sinteticos`.toLowerCase()||s.binding!=='127.0.0.1'||Number(s.port)!==3407||s.db!=='mil06_sintetico')throw Error('Servidor ajeno al laboratorio.');
 const [clienteIdx]=await c.query("SELECT NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='clientes' GROUP BY INDEX_NAME,NON_UNIQUE");
 if(!clienteIdx.some(x=>Number(x.no_unico)===0&&x.columnas==='empresa_id,id'))await c.query('ALTER TABLE clientes ADD UNIQUE KEY uq_cliente_empresa_lab (empresa_id,id)');
 await c.query(`CREATE TABLE IF NOT EXISTS fact_anticipo_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cliente_id INT NOT NULL,
  fecha DATE NOT NULL, monto DECIMAL(14,2) NOT NULL, referencia VARCHAR(120) NOT NULL,
  clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_anticipo_clave (empresa_id,entidad_id,clave), KEY idx_anticipo_cliente (empresa_id,entidad_id,cliente_id),
  CONSTRAINT ck_anticipo_monto CHECK(monto>0),
  CONSTRAINT fk_anticipo_entidad FOREIGN KEY (empresa_id,entidad_id) REFERENCES cont_entidades(empresa_id,id),
  CONSTRAINT fk_anticipo_actor FOREIGN KEY (creado_por) REFERENCES usuarios(id)
 ) ENGINE=InnoDB`);
 const [moneda]=await c.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' AND COLUMN_NAME='moneda'");
 // Las operaciones históricas no contienen moneda verificable; conservar NULL en vez de inventarla.
 if(!moneda.length)await c.query('ALTER TABLE fact_anticipo_lab ADD COLUMN moneda CHAR(3) NULL');
 const [huerfanos]=await c.query('SELECT a.id FROM fact_anticipo_lab a LEFT JOIN clientes c ON c.empresa_id=a.empresa_id AND c.id=a.cliente_id WHERE c.id IS NULL LIMIT 1');
 if(huerfanos.length)throw Error('Hay anticipos con cliente ajeno o inexistente.');
 const [clienteFk]=await c.query("SELECT CONSTRAINT_NAME nombre,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas,GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) referidas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' AND REFERENCED_TABLE_NAME='clientes' GROUP BY CONSTRAINT_NAME");
 if(!clienteFk.some(x=>x.columnas==='empresa_id,cliente_id'&&x.referidas==='empresa_id,id'))await c.query('ALTER TABLE fact_anticipo_lab ADD CONSTRAINT fk_anticipo_cliente_lab FOREIGN KEY (empresa_id,cliente_id) REFERENCES clientes(empresa_id,id)');
 const [prevIdx]=await c.query("SELECT INDEX_NAME nombre FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' AND INDEX_NAME='uq_anticipo_referencia'");
 if(!prevIdx.length)await c.query('ALTER TABLE fact_anticipo_lab ADD UNIQUE KEY uq_anticipo_referencia(empresa_id,entidad_id,cliente_id,referencia)');
 const [cols]=await c.query("SELECT COLUMN_NAME nombre,COLUMN_TYPE tipo,IS_NULLABLE nulo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab'");
 const [idx]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
 const [tablas]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab'");
 if(tablas.length!==1||tablas[0].motor!=='InnoDB'||cols.length!==12||!cols.some(x=>x.nombre==='moneda'&&x.tipo==='char(3)'&&x.nulo==='YES')||!cols.some(x=>x.nombre==='monto'&&x.tipo==='decimal(14,2)'&&x.nulo==='NO')||!idx.some(x=>x.nombre==='uq_anticipo_clave'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,clave')||!idx.some(x=>x.nombre==='uq_anticipo_referencia'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,cliente_id,referencia'))throw Error('Esquema de anticipos incompatible.');
 for(const [tabla,nombre] of [['fact_anticipo_lab','uq_anticipo_ambito_lab'],['fact_facturas','uq_factura_ambito_anticipo_lab']]){
  const [indices]=await c.query('SELECT NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? GROUP BY INDEX_NAME,NON_UNIQUE',[tabla]);
  if(!indices.some(x=>Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,id,cliente_id'))await c.query(`ALTER TABLE ${tabla} ADD UNIQUE KEY ${nombre}(empresa_id,entidad_id,id,cliente_id)`);
 }
 await c.query(`CREATE TABLE IF NOT EXISTS fact_anticipo_aplicacion_lab (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NOT NULL,cliente_id INT NOT NULL,
  anticipo_id INT NOT NULL,factura_id INT NOT NULL,fecha DATE NOT NULL,monto DECIMAL(14,2) NOT NULL,moneda CHAR(3) NOT NULL,
  clave VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,huella CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  creado_por INT NOT NULL,creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,reversado_por INT NULL,reversado_en DATETIME NULL,motivo_reversion VARCHAR(500) NULL,
  UNIQUE KEY uq_aplicacion_clave(empresa_id,entidad_id,clave),
  CONSTRAINT ck_aplicacion_monto CHECK(monto>0),
  CONSTRAINT ck_aplicacion_moneda CHECK(moneda IN ('GTQ','USD')),
  CONSTRAINT ck_aplicacion_reversion CHECK((reversado_por IS NULL AND reversado_en IS NULL AND motivo_reversion IS NULL) OR (reversado_por IS NOT NULL AND reversado_en IS NOT NULL AND motivo_reversion IS NOT NULL)),
  CONSTRAINT fk_aplicacion_anticipo FOREIGN KEY(empresa_id,entidad_id,anticipo_id,cliente_id) REFERENCES fact_anticipo_lab(empresa_id,entidad_id,id,cliente_id),
  CONSTRAINT fk_aplicacion_factura FOREIGN KEY(empresa_id,entidad_id,factura_id,cliente_id) REFERENCES fact_facturas(empresa_id,entidad_id,id,cliente_id),
  CONSTRAINT fk_aplicacion_actor FOREIGN KEY(creado_por) REFERENCES usuarios(id),
  CONSTRAINT fk_aplicacion_reversor FOREIGN KEY(reversado_por) REFERENCES usuarios(id)
 ) ENGINE=InnoDB`);
 const [aplicacionTabla]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab'");
 const [aplicacionCols]=await c.query("SELECT COLUMN_NAME nombre,COLUMN_TYPE tipo,IS_NULLABLE nulo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab'");
 const [aplicacionChecks]=await c.query("SELECT CHECK_CLAUSE clausula FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab'");
 const [aplicacionFks]=await c.query("SELECT REFERENCED_TABLE_NAME destino,GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) columnas FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab' AND REFERENCED_TABLE_NAME IS NOT NULL GROUP BY CONSTRAINT_NAME,REFERENCED_TABLE_NAME");
 const [aplicacionIndices]=await c.query("SELECT NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
 if(aplicacionTabla.length!==1||aplicacionTabla[0].motor!=='InnoDB'||aplicacionCols.length!==16||!aplicacionCols.some(x=>x.nombre==='monto'&&x.tipo==='decimal(14,2)'&&x.nulo==='NO')||!aplicacionCols.some(x=>x.nombre==='moneda'&&x.tipo==='char(3)'&&x.nulo==='NO')||!['monto','moneda','motivo_reversion'].every(x=>aplicacionChecks.some(c=>String(c.clausula).includes(x)))||!aplicacionFks.some(x=>x.destino==='fact_anticipo_lab'&&x.columnas==='empresa_id,entidad_id,anticipo_id,cliente_id')||!aplicacionFks.some(x=>x.destino==='fact_facturas'&&x.columnas==='empresa_id,entidad_id,factura_id,cliente_id')||!aplicacionIndices.some(x=>Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,clave'))throw Error('Esquema de aplicaciones incompatible.');
 const [cuentas]=await c.query("SELECT Host FROM mysql.user WHERE User='mil06_app'");
 if(cuentas.length!==1||cuentas[0].Host!=='127.0.0.1')throw Error('Cuenta de aplicación sintética inesperada.');
 await c.query("GRANT SELECT, INSERT ON mil06_sintetico.fact_anticipo_lab TO 'mil06_app'@'127.0.0.1'");
 const [updateAmplio]=await c.query("SELECT 1 FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE=\"'mil06_app'@'127.0.0.1'\" AND TABLE_SCHEMA='mil06_sintetico' AND TABLE_NAME='fact_anticipo_aplicacion_lab' AND PRIVILEGE_TYPE='UPDATE'");
 if(updateAmplio.length)await c.query("REVOKE UPDATE ON mil06_sintetico.fact_anticipo_aplicacion_lab FROM 'mil06_app'@'127.0.0.1'");
 await c.query("GRANT SELECT, INSERT, UPDATE (reversado_por,reversado_en,motivo_reversion) ON mil06_sintetico.fact_anticipo_aplicacion_lab TO 'mil06_app'@'127.0.0.1'");
 console.log('Tablas sintéticas de anticipos y aplicaciones verificadas.');
}finally{await c.end();}
