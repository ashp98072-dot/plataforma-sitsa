import { readFileSync } from 'node:fs';
import mysql, { type Connection, type Pool } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compensacionesVigentesTx, expresionCompensacionesVigentesTx } from './compensaciones-saldo-lab';
import { saldoConNotasTx } from './efectos-notas-lab';

let admin: Connection, pool: Pool;
describe.skipIf(process.env.CXC_COMPENSACIONES_CI !== 'si')('saldos de compensacion en MariaDB desechable', () => {
 beforeAll(async () => {
  if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' || process.platform !== 'linux' || process.env.DB_NAME !== 'mil06_ci_desechable' || process.env.DB_USER !== 'mil06_ci' || process.env.DB_PORT !== '3407') throw Error('Solo CI desechable');
  admin = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'root', password:'', multipleStatements:true });
  const [version] = await admin.query<mysql.RowDataPacket[]>('SELECT VERSION() v');
  expect(String(version[0].v)).toMatch(/^11\.8\.9-MariaDB/);
  await admin.query("CREATE DATABASE mil06_ci_desechable; CREATE USER 'mil06_ci'@'%' IDENTIFIED BY 'ci-local-desechable'; GRANT SELECT ON mil06_ci_desechable.* TO 'mil06_ci'@'%'; USE mil06_ci_desechable");
  await admin.query(`CREATE TABLE cont_motor_laboratorio(id INT PRIMARY KEY); INSERT INTO cont_motor_laboratorio VALUES (1);
   CREATE TABLE fact_facturas(empresa_id INT,entidad_id INT,id INT,moneda CHAR(3),monto_total DECIMAL(14,2),PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
   CREATE TABLE cxp_compensacion_lab(empresa_id INT,entidad_id INT,id INT,moneda CHAR(3),reversado_en DATETIME NULL,PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
   CREATE TABLE fact_pagos(empresa_id INT,factura_id INT,monto DECIMAL(14,2),fecha_pago DATE);
   CREATE TABLE fact_cobros(id INT,estado VARCHAR(20),fecha_cobro DATE);
   CREATE TABLE fact_cobro_aplicaciones(empresa_id INT,factura_id INT,cobro_id INT,monto DECIMAL(14,2));
   CREATE TABLE fact_anticipo_aplicacion_lab(empresa_id INT,entidad_id INT,factura_id INT,monto DECIMAL(14,2),reversado_en DATETIME NULL);
   CREATE TABLE cxc_efectos_nota_lab(empresa_id INT,entidad_id INT,factura_id INT,efecto VARCHAR(30),monto DECIMAL(14,2));
   INSERT INTO fact_facturas VALUES (1,10,11,'GTQ',1000),(1,11,11,'GTQ',1000),(2,10,11,'GTQ',1000);
   INSERT INTO cxp_compensacion_lab VALUES (1,10,21,'GTQ',NULL),(1,10,22,'GTQ',NOW()),(1,11,23,'GTQ',NULL),(2,10,24,'GTQ',NULL)`);
  await admin.query(readFileSync('sql/mil-cxc-compensacion-lab.sql','utf8'));
  await admin.query(readFileSync('sql/mil-cxc-compensacion-lab.sql','utf8'));
  await admin.query("INSERT INTO cxc_compensacion_lab VALUES (1,10,21,REPEAT('a',64)),(1,10,22,REPEAT('b',64)),(1,11,23,REPEAT('c',64)),(2,10,24,REPEAT('d',64)); INSERT INTO cxc_compensacion_aplicacion_lab(empresa_id,entidad_id,compensacion_id,factura_id,moneda,monto) VALUES (1,10,21,11,'GTQ',400),(1,10,22,11,'GTQ',50),(1,11,23,11,'GTQ',25),(2,10,24,11,'GTQ',30)");
  pool = mysql.createPool({host:'127.0.0.1',port:3407,user:'mil06_ci',password:'ci-local-desechable',database:'mil06_ci_desechable'});
 }, 60000);
 afterAll(async () => { await pool?.end(); if (admin) { await admin.query("DROP DATABASE IF EXISTS mil06_ci_desechable; DROP USER IF EXISTS 'mil06_ci'@'%'"); await admin.end(); } });
 it('descuenta 400 en saldo sin crear cobros de efectivo', async () => {
  const c=await pool.getConnection(); try {
   expect(await saldoConNotasTx(c,1,10,11)).toBe('600.00');
   const [r]=await c.query<mysql.RowDataPacket[]>('SELECT COUNT(*) n FROM fact_pagos');
   expect(Number(r[0].n)).toBe(0);
  } finally { c.release(); }
 });
 it('aisla entidad, empresa y moneda y excluye reversos en ambas lecturas', async () => {
  const c=await pool.getConnection(); try {
   expect((await compensacionesVigentesTx(c,1,10,'GTQ',[11])).get(11)?.toFixed(2)).toBe('400.00');
   expect((await compensacionesVigentesTx(c,1,11,'GTQ',[11])).get(11)?.toFixed(2)).toBe('25.00');
   expect((await compensacionesVigentesTx(c,2,10,'GTQ',[11])).get(11)?.toFixed(2)).toBe('30.00');
   expect((await compensacionesVigentesTx(c,1,10,'USD',[11])).size).toBe(0);
   const expr=await expresionCompensacionesVigentesTx(c);
   const [rows]=await c.query<mysql.RowDataPacket[]>(`SELECT ${expr} monto FROM fact_facturas f WHERE f.empresa_id=1 AND f.entidad_id=10 AND f.id=11`);
   expect(String(rows[0].monto)).toBe('400.00');
   await admin.query('UPDATE cxp_compensacion_lab SET reversado_en=NOW() WHERE empresa_id=1 AND entidad_id=10 AND id=21');
   expect((await compensacionesVigentesTx(c,1,10,'GTQ',[11])).size).toBe(0);
  } finally { c.release(); }
 });
 it('rechaza vinculaciones huerfanas y duplicadas', async () => {
  await expect(admin.query("INSERT INTO cxc_compensacion_lab VALUES (1,10,999,REPEAT('a',64))")).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
  await expect(admin.query("INSERT INTO cxc_compensacion_aplicacion_lab(empresa_id,entidad_id,compensacion_id,factura_id,moneda,monto) VALUES(1,10,21,11,'GTQ',1)")).rejects.toMatchObject({code:'ER_DUP_ENTRY'});
 });
});
