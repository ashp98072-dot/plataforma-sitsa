import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import mysql from 'mysql2/promise';
if (process.env.CI !== 'true' || process.env.MIL05A_LAB !== 'aislado-3407') throw Error('Solo runner aislado autorizado');
const db = `cxp_qa08_${randomBytes(16).toString('hex')}`, token = randomBytes(32).toString('hex');
const username = `cxp08_${randomBytes(8).toString('hex')}`, password = randomBytes(24).toString('hex');
const c = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'root', password:'', multipleStatements:true });
function statements(text) {
  let delim=';', buffer=''; const out=[];
  for (const line of text.split(/\r?\n/)) {
    const d=line.trim().match(/^DELIMITER (.+)$/); if(d){delim=d[1];continue;} buffer+=`${line}\n`;
    if(line.trimEnd().endsWith(delim)){const s=buffer.slice(0,buffer.lastIndexOf(delim)).trim();if(s.replace(/--[^\n]*/g,'').trim())out.push(s);buffer='';}
  } return out;
}
let owned=false, userCreated=false;
try {
  const [[v]]=await c.query('SELECT VERSION() version, @@port port, @@datadir datadir');
  assert.match(v.version,/^11\.8\.9-MariaDB/); assert.equal(Number(v.port),3407);
  await c.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`); owned=true;
  await c.query(`USE \`${db}\``);
  await c.query(`CREATE TABLE qa_ownership(token VARCHAR(128) NOT NULL) ENGINE=InnoDB;
    CREATE TABLE usuarios(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO usuarios VALUES (91);
    CREATE TABLE compras_proveedores(id INT PRIMARY KEY,empresa_id INT NOT NULL,nombre_comercial VARCHAR(200) NOT NULL,nit VARCHAR(30),dias_credito INT,activo TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_p(empresa_id,id)) ENGINE=InnoDB;
    INSERT INTO compras_proveedores VALUES(3,1,'Proveedor sintetico',NULL,30,1);
    CREATE TABLE cont_entidades(id INT PRIMARY KEY,empresa_id INT NOT NULL,activa TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_e(empresa_id,id)) ENGINE=InnoDB; INSERT INTO cont_entidades VALUES(5,1,1);
    CREATE TABLE cont_cuentas(id INT PRIMARY KEY,empresa_id INT NOT NULL,entidad_id INT NULL,codigo VARCHAR(40),nombre VARCHAR(200),tipo VARCHAR(40),activa TINYINT NOT NULL DEFAULT 1,UNIQUE KEY uq_c(empresa_id,entidad_id,id)) ENGINE=InnoDB;
    CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB;
    CREATE TABLE cont_cxp(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,proveedor VARCHAR(200),monto DECIMAL(14,2),saldo DECIMAL(14,2)) ENGINE=InnoDB;`);
  await c.execute('INSERT INTO qa_ownership VALUES (?)',[token]);
  await c.query(`CREATE USER '${username}'@'%' IDENTIFIED BY '${password}'`); userCreated=true;
  await c.query(`GRANT ALL PRIVILEGES ON \`${db}\`.* TO '${username}'@'%'`);
  for(const file of ['migrate-2026-11-cxp-m3a-base.sql','migrate-2026-11-cxp-m3b1-pagos.sql']) for(const s of statements(readFileSync(`sql/${file}`,'utf8'))) await c.query(s);
  await c.query(`INSERT INTO cxp_proveedor_fiscal(empresa_id,entidad_id,proveedor_id,regimen_fiscal,sujeto_isr,creado_por,actualizado_por) VALUES(1,5,3,'GENERAL',0,91,91);
    INSERT INTO cxp_facturas(id,empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,serie_norm,numero_norm,fecha_documento,base_neto,iva_monto,total_documento,isr_monto,total_neto_pagar,regla_isr,regimen_fiscal_snapshot,sujeto_isr_snapshot,creado_por) VALUES(1,1,5,3,'FACTURA','S','1','S','1','2026-11-02',100.01,0,100.01,0,100.01,'SINTETICA','GENERAL',0,91);
    INSERT INTO cxp_pagos(id,empresa_id,entidad_id,proveedor_id,fecha_pago,monto_total,clave_idempotencia,huella,creado_por) VALUES(1,1,5,3,'2026-11-04',20.02,'sintetica-h02-0001',REPEAT('a',64),91);
    INSERT INTO cxp_pago_aplicaciones(empresa_id,entidad_id,pago_id,factura_id,monto) VALUES(1,5,1,1,20.02);`);
  mkdirSync('artifacts/mil-cont05a',{recursive:true});
  const env={...process.env,MIL_CXP08_AUTHORIZED_RUN:'YES_ISOLATED_QA',MIL_CXP08_LAB_ID:'qa-desechable-cxp08-actions',MIL_CXP08_PORT:'3407',MIL_CXP08_DATABASE:db,MIL_CXP08_DATADIR_SHA256:createHash('sha256').update(String(v.datadir)).digest('hex'),MIL_CXP08_VERSION:String(v.version),MIL_CXP08_OWNER_TOKEN:token,MIL_CXP08_DB_USER:username,MIL_CXP08_DB_PASSWORD:password,MIL_CXP08_COMPANY_ID:'1',MIL_CXP08_ENTITY_ID:'5',MIL_CXP08_PROVIDER_ID:'3',MIL_CXP08_INVOICE_ID:'1',MIL_CXP08_PAYMENT_ID:'1'};
  const result=spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run','src/lib/contabilidad/cxp/mil-cxp08-concurrencia.db.test.ts','--no-file-parallelism','--reporter=default','--reporter=json','--outputFile=artifacts/mil-cont05a/h02.json'],{env,stdio:'inherit'});
  if(result.status!==0)throw Error(`H02 CI falló: ${result.status}`);
} finally {
  if(owned){const [r]=await c.query('SELECT token FROM qa_ownership');if(r.length!==1||r[0].token!==token)throw Error('Marcador de propiedad inconsistente');await c.query(`DROP DATABASE \`${db}\``);}
  if(userCreated)await c.query(`DROP USER '${username}'@'%'`);
  await c.end();
}
