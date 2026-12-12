import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

if(process.platform!=='win32'||process.env.MIL06_LAB_LOCAL!=='si') throw Error('Solo laboratorio sintético explícito.');
const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
const oficial=readFileSync('sql/migrate-2026-08-clientes-facturacion.sql','utf8');
const incremental=readFileSync('src/lib/clientes/schema.ts','utf8');
assert.match(oficial,/tms_cliente_id INT NULL/);
assert.match(oficial,/UNIQUE KEY uq_clientes_tms \(empresa_id, tms_cliente_id\)/);
assert.match(incremental,/\["tms_cliente_id", "tms_cliente_id INT NULL"\]/);
const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];assert(password);
const c=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
try{
 const [[s]]=await c.query('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
 assert.equal(s.db,'mil06_sintetico');assert.match(s.version,/^11\.8\.9-MariaDB/);assert.equal(String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase(),`${raiz}/datos-sinteticos`.toLowerCase());assert.equal(s.binding,'127.0.0.1');assert.equal(Number(s.port),3407);
 const [[l]]=await c.query("SELECT GET_LOCK('mil06_tms_nucleo_instalacion',0) adquirido");assert.equal(Number(l.adquirido),1,'Instalación en curso.');
 const columnas=async()=>{const [r]=await c.query("SELECT COLUMN_TYPE tipo,IS_NULLABLE nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='clientes' AND COLUMN_NAME='tms_cliente_id'");return r;};
 let col=await columnas();if(!col.length){await c.query('ALTER TABLE clientes ADD COLUMN tms_cliente_id INT NULL');col=await columnas();}
 assert.equal(col.length,1);assert.match(col[0].tipo,/^int(?:\(11\))?$/i);assert.equal(col[0].nullable,'YES');
 const indices=async()=>{const [r]=await c.query("SELECT NON_UNIQUE no_unico,SEQ_IN_INDEX posicion,COLUMN_NAME columna FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='clientes' AND INDEX_NAME='uq_clientes_tms' ORDER BY SEQ_IN_INDEX");return r;};
 let idx=await indices();if(!idx.length){const [duplicados]=await c.query('SELECT empresa_id,tms_cliente_id FROM clientes WHERE tms_cliente_id IS NOT NULL GROUP BY empresa_id,tms_cliente_id HAVING COUNT(*)>1 LIMIT 1');assert.equal(duplicados.length,0,'Existen vínculos duplicados.');await c.query('ALTER TABLE clientes ADD UNIQUE KEY uq_clientes_tms (empresa_id,tms_cliente_id)');idx=await indices();}
 assert.deepEqual(idx.map(x=>[Number(x.no_unico),x.columna]),[[0,'empresa_id'],[0,'tms_cliente_id']]);
 const [[datos]]=await c.query("SELECT COUNT(*) total,SUM(tms_cliente_id IS NOT NULL) vinculados FROM clientes");
 console.log(JSON.stringify({columna:'clientes.tms_cliente_id',indice:'uq_clientes_tms',clientes:Number(datos.total),vinculados:Number(datos.vinculados),nota:'No se asignaron relaciones ni se modificaron clientes.'}));
}finally{await c.end();}
