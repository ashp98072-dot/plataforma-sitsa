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
 const [prevIdx]=await c.query("SELECT INDEX_NAME nombre FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' AND INDEX_NAME='uq_anticipo_referencia'");
 if(!prevIdx.length)await c.query('ALTER TABLE fact_anticipo_lab ADD UNIQUE KEY uq_anticipo_referencia(empresa_id,entidad_id,cliente_id,referencia)');
 const [cols]=await c.query("SELECT COLUMN_NAME nombre,COLUMN_TYPE tipo,IS_NULLABLE nulo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab'");
 const [idx]=await c.query("SELECT INDEX_NAME nombre,NON_UNIQUE no_unico,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnas FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab' GROUP BY INDEX_NAME,NON_UNIQUE");
 const [tablas]=await c.query("SELECT ENGINE motor FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_lab'");
 if(tablas.length!==1||tablas[0].motor!=='InnoDB'||cols.length!==11||!cols.some(x=>x.nombre==='monto'&&x.tipo==='decimal(14,2)'&&x.nulo==='NO')||!idx.some(x=>x.nombre==='uq_anticipo_clave'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,clave')||!idx.some(x=>x.nombre==='uq_anticipo_referencia'&&Number(x.no_unico)===0&&x.columnas==='empresa_id,entidad_id,cliente_id,referencia'))throw Error('Esquema de anticipos incompatible.');
 const [cuentas]=await c.query("SELECT Host FROM mysql.user WHERE User='mil06_app'");
 if(cuentas.length!==1||cuentas[0].Host!=='127.0.0.1')throw Error('Cuenta de aplicación sintética inesperada.');
 await c.query("GRANT SELECT, INSERT ON mil06_sintetico.fact_anticipo_lab TO 'mil06_app'@'127.0.0.1'");
 console.log('Tabla sintética de anticipos verificada; permisos de aplicación limitados a SELECT e INSERT.');
}finally{await c.end();}
