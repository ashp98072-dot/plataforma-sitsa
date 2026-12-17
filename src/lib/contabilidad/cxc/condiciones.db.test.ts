import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql, { type Connection, type Pool, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const s=vi.hoisted(()=>({pool:null as Pool|null}));
vi.mock('@/lib/db',()=>({getPool:()=>s.pool}));
import { acreditarVencimiento, acreditarVencimientoEmisionTx, acreditarVencimientoEnEmisionTx, guardarCondicion, rectificarVencimiento } from './condiciones';
import { estadoCuentaLab } from './estado-cuenta-lab';
import { estadoCuentaAExcel } from './estado-cuenta-excel';
import ExcelJS from 'exceljs';
const port=Number(process.env.CXC_TEST_DB_PORT||0), db=`cxc_cond_${randomUUID().replaceAll('-','')}`;
let admin:Connection;
const a={entidadId:5,usuarioId:9,admin:false};
describe.skipIf(!port)('condiciones CxC en MariaDB desechable',()=>{
 beforeAll(async()=>{
  if(process.env.CI!=='true'||port!==3407)throw Error('Solo CI desechable');
  admin=await mysql.createConnection({host:'127.0.0.1',port,user:'root',password:'',multipleStatements:true});
  const [v]=await admin.query<RowDataPacket[]>('SELECT VERSION() v');expect(String(v[0].v)).toMatch(/^11\.8\.9-MariaDB/);
  await admin.query(`CREATE DATABASE \`${db}\``);
  s.pool=mysql.createPool({host:'127.0.0.1',port,user:'root',password:'',database:db,connectionLimit:12,multipleStatements:true,dateStrings:true});
  await s.pool.query(`CREATE TABLE empresas(id INT PRIMARY KEY); INSERT INTO empresas VALUES(1),(2);
   CREATE TABLE cont_entidades(empresa_id INT,id INT,activa TINYINT,PRIMARY KEY(empresa_id,id)); INSERT INTO cont_entidades VALUES(1,5,1),(1,6,1),(2,7,1);
   CREATE TABLE usuarios(id INT PRIMARY KEY,activo TINYINT); INSERT INTO usuarios VALUES(9,1);
   CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id)); INSERT INTO usuario_empresa VALUES(1,9);
   CREATE TABLE cont_fiscal_asignaciones(empresa_id INT,entidad_id INT,usuario_id INT,vigente TINYINT,puede_consultar TINYINT,puede_gestionar TINYINT,puede_aprobar TINYINT,PRIMARY KEY(empresa_id,entidad_id,usuario_id)); INSERT INTO cont_fiscal_asignaciones VALUES(1,5,9,1,1,1,1);
   CREATE TABLE cont_motor_laboratorio(id INT PRIMARY KEY); INSERT INTO cont_motor_laboratorio VALUES(1);
   CREATE TABLE clientes(id INT,empresa_id INT,PRIMARY KEY(empresa_id,id)); INSERT INTO clientes VALUES(4,1),(4,2);
   CREATE TABLE fact_facturas(id INT,empresa_id INT,entidad_id INT,cliente_id INT,fecha_emision DATE,estado_admin VARCHAR(20),numero_factura VARCHAR(30),moneda CHAR(3),monto_total DECIMAL(14,2),PRIMARY KEY(empresa_id,entidad_id,id)); INSERT INTO fact_facturas VALUES(11,1,5,4,'2026-01-01','Emitida','F1','GTQ',100),(12,1,6,4,'2026-01-01','Emitida','F2','GTQ',999);
   CREATE TABLE fact_pagos(id INT,empresa_id INT,factura_id INT,fecha_pago DATE,monto DECIMAL(14,2)); INSERT INTO fact_pagos VALUES(1,1,11,'2026-01-02',10);
   CREATE TABLE fact_cobros(id INT,empresa_id INT,entidad_id INT,cliente_id INT,moneda CHAR(3),fecha_cobro DATE,monto_total DECIMAL(14,2),estado VARCHAR(10),anulado_en DATETIME NULL,motivo_anulacion TEXT NULL); INSERT INTO fact_cobros VALUES(1,1,5,4,'GTQ','2026-01-03',20,'VIGENTE',NULL,NULL),(2,1,5,4,'GTQ','2026-01-04',5,'ANULADO','2026-01-05','Error');
   CREATE TABLE fact_cobro_aplicaciones(id INT,empresa_id INT,entidad_id INT,cobro_id INT,factura_id INT,monto DECIMAL(14,2)); INSERT INTO fact_cobro_aplicaciones VALUES(1,1,5,1,11,20),(2,1,5,2,11,5);
   CREATE TABLE fact_anticipo_lab(id INT,empresa_id INT,entidad_id INT,cliente_id INT,fecha DATE,monto DECIMAL(14,2),referencia VARCHAR(120),moneda CHAR(3),huella CHAR(64)); INSERT INTO fact_anticipo_lab VALUES(1,1,5,4,'2026-01-01',50,'A','GTQ',NULL);
   CREATE TABLE fact_anticipo_aplicacion_lab(id INT,empresa_id INT,entidad_id INT,cliente_id INT,anticipo_id INT,factura_id INT,fecha DATE,monto DECIMAL(14,2),moneda CHAR(3),reversado_en DATETIME NULL,motivo_reversion VARCHAR(500)); INSERT INTO fact_anticipo_aplicacion_lab VALUES(1,1,5,4,1,11,'2026-01-05',15,'GTQ',NULL,NULL),(2,1,5,4,1,11,'2026-01-06',5,'GTQ','2026-01-07','Error');`);
  await s.pool.query(readFileSync('sql/mil-cxc-condiciones-lab.sql','utf8'));
  await s.pool.query(readFileSync('sql/mil-cxc-condiciones-idempotencia-lab.sql','utf8'));
  await s.pool.query(readFileSync('sql/mil-cxc-emision-vencimiento-lab.sql','utf8'));
  await s.pool.query(readFileSync('sql/mil-cxc-devolucion-reserva-lab.sql','utf8'));
 },60000);
 afterAll(async()=>{await s.pool?.end();if(admin){if(!/^cxc_cond_[a-f0-9]{32}$/.test(db))throw Error('Nombre no desechable');await admin.query(`DROP DATABASE \`${db}\``);await admin.end();}});
 it('serializa reintentos y rechaza una clave con otro contenido',async()=>{
  const x={clienteId:4,tipo:'CREDITO',dias:30,procedencia:'Contrato sintético',clave:'condicion-clave-0001'};
  const r=await Promise.all(Array.from({length:8},()=>guardarCondicion(1,a,x)));
  expect(r.filter(x=>!x.repetido)).toHaveLength(1);
  await expect(guardarCondicion(1,a,{...x,dias:31})).rejects.toMatchObject({status:409});
  const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_condicion_lab');expect(Number(rows[0].n)).toBe(1);
 });
 it('aísla entidad y empresa y no escribe ante revocación',async()=>{
  const x={facturaId:11,fechaVencimiento:'2026-02-01',procedencia:'Contrato sintético',clave:'vencimiento-clave-01'};
  await expect(acreditarVencimiento(1,a,{...x,facturaId:12})).rejects.toMatchObject({status:404});
  await expect(acreditarVencimiento(2,{...a,entidadId:7},x)).rejects.toMatchObject({status:403});
  await s.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');
  try{await expect(acreditarVencimiento(1,a,x)).rejects.toMatchObject({status:403});}finally{await s.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');}
  const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_vencimiento_lab');expect(Number(rows[0].n)).toBe(0);
 });
 it('reintenta el vencimiento y conserva un único registro',async()=>{
  const x={facturaId:11,fechaVencimiento:'2026-02-01',procedencia:'Contrato sintético',clave:'vencimiento-clave-01'};
  const r=await Promise.all(Array.from({length:6},()=>acreditarVencimiento(1,a,x)));expect(r.filter(x=>!x.repetido)).toHaveLength(1);
  const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_vencimiento_lab');expect(Number(rows[0].n)).toBe(1);
 });
 it('concilia documentos y anticipos sin sumar movimientos anulados ni otra entidad',async()=>{
  const c=await s.pool!.getConnection();try{await c.beginTransaction();const estado=await estadoCuentaLab(c,1,5,4,'GTQ');expect(estado.totales).toEqual({saldoFacturas:'55.00',anticiposDisponibles:'0.00',anticiposCalculados:'35.00',anticiposAcreditados:'0.00',anticiposNoAcreditados:'35.00'});expect(estado.facturas).toHaveLength(1);expect(estado.aplicaciones).toHaveLength(2);expect(estado.aplicacionesAnticipo).toHaveLength(2);await c.rollback();}finally{c.release();}
 });
 it('filtra movimientos y reversos sin convertir los totales actuales en saldo histórico y exporta Excel',async()=>{
  const c=await s.pool!.getConnection();try{
   await c.beginTransaction();
   await c.query("INSERT INTO fact_anticipo_devolucion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,fecha,monto,moneda,referencia,cuenta_bancaria_id,clave,huella,disponible_previo,creado_por) VALUES(1,5,4,1,'2026-01-05',10,'GTQ','QA',1,'reserva-reporte-01',REPEAT('a',64),35,9)");
   const estado=await estadoCuentaLab(c,1,5,4,'GTQ',{desde:'2026-01-05',hasta:'2026-01-07'});
   expect(estado.totales).toEqual({saldoFacturas:'55.00',anticiposDisponibles:'0.00',anticiposCalculados:'25.00',anticiposAcreditados:'0.00',anticiposNoAcreditados:'25.00'});expect(estado.reservas).toHaveLength(1);
   expect(estado.facturas).toHaveLength(0);expect(estado.pagos).toHaveLength(0);
   expect(estado.cobros.map(x=>Number(x.id))).toEqual([2]);
   expect(estado.aplicacionesAnticipo.map(x=>Number(x.id))).toEqual([1,2]);
   const libro=new ExcelJS.Workbook();await libro.xlsx.load(await estadoCuentaAExcel(estado,4,'GTQ') as never);
   expect(libro.getWorksheet('Resumen')?.getCell('A5').text).toContain('provisional');
   expect(libro.getWorksheet('Aplicaciones anticipo')?.rowCount).toBe(3);
   expect(libro.getWorksheet('Reservas')?.rowCount).toBe(2);
   expect(libro.getWorksheet('Cobros')?.rowCount).toBe(2);
   await c.rollback();
  }finally{await c.rollback();c.release();}
 });
 it('congela la condición de emisión en la transacción del llamador y serializa reintentos',async()=>{
  await s.pool!.query("INSERT INTO fact_facturas VALUES (13,1,5,4,'2026-01-01','Emitida','F3','GTQ',100)");
  const entrada={facturaId:13,clienteId:4,fechaEmision:'2026-01-01'};
  const ejecutar=async()=>{const c=await s.pool!.getConnection();try{await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();const r=await acreditarVencimientoEmisionTx(c,1,a,entrada);await c.commit();return r;}catch(e){await c.rollback();throw e;}finally{c.release();}};
  const r=await Promise.all(Array.from({length:8},ejecutar));
  expect(r.filter(x=>!x.repetido)).toHaveLength(1);
  expect(r[0]).toMatchObject({estado:'ACREDITADO',acreditacion:{condicion_tipo:'CREDITO',fecha_vencimiento:'2026-01-31'}});
  await guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',dias:60,procedencia:'Cambio posterior',clave:'condicion-clave-0002'});
  expect(await ejecutar()).toMatchObject({repetido:true,acreditacion:{fecha_vencimiento:'2026-01-31'}});
  const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_emision_vencimiento_lab WHERE factura_id=13');expect(Number(rows[0].n)).toBe(1);
 });
 it('rollback, ausencia de condición, aislamiento y revocación fiscal',async()=>{
  await s.pool!.query("INSERT INTO clientes VALUES (8,1); INSERT INTO fact_facturas VALUES (14,1,5,8,'2026-01-01','Emitida','F4','GTQ',100),(15,1,5,4,'2026-01-01','Emitida','F5','GTQ',100)");
  const c=await s.pool!.getConnection();
  try {
   await c.beginTransaction();
   await expect(acreditarVencimientoEmisionTx(c,1,a,{facturaId:15,clienteId:4,fechaEmision:'2026-01-01'})).resolves.toMatchObject({estado:'ACREDITADO'});
   await c.rollback();
   const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_emision_vencimiento_lab WHERE factura_id=15');expect(Number(rows[0].n)).toBe(0);
   await c.beginTransaction();
   await expect(acreditarVencimientoEmisionTx(c,1,a,{facturaId:14,clienteId:8,fechaEmision:'2026-01-01'})).resolves.toMatchObject({estado:'SIN_CONDICION'});
   await c.commit();
   await guardarCondicion(1,a,{clienteId:8,tipo:'CONTADO',procedencia:'Cambio posterior',clave:'condicion-clave-0003'});
   await c.beginTransaction();
   await expect(acreditarVencimientoEmisionTx(c,1,a,{facturaId:14,clienteId:8,fechaEmision:'2026-01-01'})).resolves.toMatchObject({estado:'SIN_CONDICION',repetido:true});
   await expect(acreditarVencimientoEmisionTx(c,1,a,{facturaId:15,clienteId:8,fechaEmision:'2026-01-01'})).rejects.toMatchObject({status:409});
   await expect(acreditarVencimientoEnEmisionTx(c,{empresaId:1,entidadId:5,usuarioId:9},{facturaId:15,clienteId:8,fechaEmision:'2026-01-01'})).rejects.toMatchObject({status:409,codigo:'FACTURA_DATOS_INCONSISTENTES'});
   await c.rollback();
   await s.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');
   await c.beginTransaction();
   await expect(acreditarVencimientoEmisionTx(c,1,a,{facturaId:15,clienteId:4,fechaEmision:'2026-01-01'})).rejects.toMatchObject({status:403});
   await c.rollback();
  } finally { await s.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');c.release(); }
 });
 it('la emisión conserva la versión bloqueada frente a un cambio concurrente',async()=>{
  await s.pool!.query("INSERT INTO fact_facturas VALUES (16,1,5,4,'2026-01-01','Emitida','F6','GTQ',100)");
  const c=await s.pool!.getConnection();let cambio:Promise<unknown>|undefined;
  try {
   await c.beginTransaction();
   const r=await acreditarVencimientoEnEmisionTx(c,{empresaId:1,entidadId:5,usuarioId:9},{facturaId:16,clienteId:4,fechaEmision:'2026-01-01'});
   expect(r).toMatchObject({acreditado:true,reutilizado:false});
   cambio=guardarCondicion(1,a,{clienteId:4,tipo:'CREDITO',dias:90,procedencia:'Cambio concurrente',clave:'condicion-clave-0004'});
   const temprano=await Promise.race([cambio.then(()=>true),new Promise<false>(resolve=>setTimeout(()=>resolve(false),150))]);
   expect(temprano).toBe(false);
   await c.commit();
   await cambio;
   const [rows]=await s.pool!.query<RowDataPacket[]>("SELECT condicion_dias,DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') fecha FROM cxc_emision_vencimiento_lab WHERE factura_id=16");
   expect(rows[0]).toMatchObject({condicion_dias:60,fecha:'2026-03-02'});
   await c.beginTransaction();
   await expect(acreditarVencimientoEnEmisionTx(c,{empresaId:1,entidadId:5,usuarioId:9},{facturaId:16,clienteId:4,fechaEmision:'2026-01-01'})).resolves.toMatchObject({acreditado:true,reutilizado:true});
   await c.rollback();
  } finally {await c.rollback();c.release();if(cambio)await cambio.catch(()=>{});}
 });
 it('serializa emisión con acreditación manual y reintento con rectificación explícita',async()=>{
  await s.pool!.query("INSERT INTO fact_facturas VALUES (17,1,5,4,'2026-01-01','Emitida','F7','GTQ',100)");
  const c=await s.pool!.getConnection(), ambito={empresaId:1,entidadId:5,usuarioId:9}, entrada={facturaId:17,clienteId:4,fechaEmision:'2026-01-01'};
  let manual:Promise<unknown>|undefined;
  try {
   await c.beginTransaction();
   // Reproduce el orden real: Facturación ya tiene empresa pero aún no factura.
   await c.query('SELECT id FROM empresas WHERE id=1 FOR UPDATE');
   manual=acreditarVencimiento(1,a,{facturaId:17,fechaVencimiento:'2026-05-01',procedencia:'Registro manual',clave:'vencimiento-manual-17'});
   const resultadoManual=manual.then(()=>({ok:true}),e=>({ok:false,e}));
   expect(await Promise.race([resultadoManual.then(()=>true),new Promise<false>(r=>setTimeout(()=>r(false),150))])).toBe(false);
   const emitida=await acreditarVencimientoEnEmisionTx(c,ambito,entrada);
   await c.commit();
   expect(await resultadoManual).toMatchObject({ok:false,e:{status:409}});
   await c.beginTransaction();
   expect(await acreditarVencimientoEnEmisionTx(c,ambito,entrada)).toEqual({...emitida,reutilizado:true});
   const rectificacion=rectificarVencimiento(1,a,{facturaId:17,fechaVencimiento:'2026-05-01',procedencia:'Corrección documentada',clave:'vencimiento-rectif-17'});
   expect(await Promise.race([rectificacion.then(()=>true),new Promise<false>(r=>setTimeout(()=>r(false),150))])).toBe(false);
   await c.commit();
   await rectificacion;
   await c.beginTransaction();
   expect(await acreditarVencimientoEnEmisionTx(c,ambito,entrada)).toEqual({...emitida,reutilizado:true});
   await c.commit();
   const [historial]=await s.pool!.query<RowDataPacket[]>("SELECT DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') fecha FROM cxc_vencimiento_lab WHERE empresa_id=1 AND entidad_id=5 AND factura_id=17 ORDER BY id");
   expect(historial.map(x=>x.fecha)).toEqual(['2026-04-01','2026-05-01']);
  } finally {await c.rollback();c.release();if(manual)await manual.catch(()=>{});}
 });
 it('la revocación concurrente confirmada antes de autorizar impide la acreditación',async()=>{
  await s.pool!.query("INSERT INTO fact_facturas VALUES (18,1,5,4,'2026-01-01','Emitida','F8','GTQ',100)");
  const revoca=await s.pool!.getConnection(), emite=await s.pool!.getConnection();
  let pendiente:Promise<unknown>|undefined;
  try {
   await revoca.beginTransaction();
   await revoca.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');
   await emite.beginTransaction();
   pendiente=acreditarVencimientoEnEmisionTx(emite,{empresaId:1,entidadId:5,usuarioId:9},{facturaId:18,clienteId:4,fechaEmision:'2026-01-01'});
   const resultado=pendiente.then(()=>({ok:true}),e=>({ok:false,e}));
   expect(await Promise.race([resultado.then(()=>true),new Promise<false>(r=>setTimeout(()=>r(false),150))])).toBe(false);
   await revoca.commit();
   expect(await resultado).toMatchObject({ok:false,e:{status:403}});
   await emite.rollback();
   const [rows]=await s.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM cxc_emision_vencimiento_lab WHERE factura_id=18');expect(Number(rows[0].n)).toBe(0);
  } finally {
   await revoca.rollback();await emite.rollback();revoca.release();emite.release();
   if(pendiente)await pendiente.catch(()=>{});
   await s.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=9');
  }
 });
 it('acredita contado en la fecha de emisión sin modificar el historial ajeno',async()=>{
  await s.pool!.query("INSERT INTO fact_facturas VALUES (19,1,5,8,'2026-04-15','Emitida','F9','GTQ',100)");
  const [antes]=await s.pool!.query<RowDataPacket[]>('SELECT * FROM cxc_vencimiento_lab WHERE factura_id=11 ORDER BY id');
  const c=await s.pool!.getConnection();
  try {
   await c.beginTransaction();
   const r=await acreditarVencimientoEmisionTx(c,1,a,{facturaId:19,clienteId:8,fechaEmision:'2026-04-15'});
   expect(r).toMatchObject({estado:'ACREDITADO',acreditacion:{condicion_tipo:'CONTADO',fecha_vencimiento:'2026-04-15'}});
   await c.commit();
  } finally {await c.rollback();c.release();}
  const [despues]=await s.pool!.query<RowDataPacket[]>('SELECT * FROM cxc_vencimiento_lab WHERE factura_id=11 ORDER BY id');
  expect(despues).toEqual(antes);
 });
});
