import {randomUUID} from 'node:crypto';
import mysql,{type Connection,type Pool,type RowDataPacket} from 'mysql2/promise';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({pool:null as Pool|null}));
vi.mock('@/lib/db',()=>({getPool:()=>state.pool}));
// Solo sustituye la guarda del laboratorio Windows; los escritores y MariaDB son reales.
vi.mock('@/lib/contabilidad/reportes/estados-lab',()=>({exigirLab:async()=>{}}));
import {registrarAnticipoLab} from './anticipos-lab';
import {aplicarAnticipoLab} from './aplicaciones-anticipo-lab';
import {reservarDevolucionLab} from '@/lib/contabilidad/cxc/devolucion-reserva-lab';
const port=Number(process.env.CXC_TEST_DB_PORT||0),db=`cxc_ant_${randomUUID().replaceAll('-','')}`;
let admin:Connection;
const actor={empresaId:1,usuarioId:9,usuario:'qa'};
describe.skipIf(!port)('protocolo de anticipos en MariaDB desechable',()=>{
 beforeAll(async()=>{
  if(process.env.CI!=='true'||port!==3407)throw Error('Solo CI desechable');
  process.env.MIL06_ESTADOS_LAB='si';
  admin=await mysql.createConnection({host:'127.0.0.1',port,user:'root',password:'',multipleStatements:true});
  const [v]=await admin.query<RowDataPacket[]>('SELECT VERSION() v');expect(String(v[0].v)).toMatch(/^11\.8\.9-MariaDB/);
  await admin.query(`CREATE DATABASE \`${db}\``);
  state.pool=mysql.createPool({host:'127.0.0.1',port,user:'root',password:'',database:db,connectionLimit:12,multipleStatements:true,dateStrings:true});
  await state.pool.query(`CREATE TABLE empresas(id INT PRIMARY KEY);INSERT INTO empresas VALUES(1);
   CREATE TABLE cont_entidades(empresa_id INT,id INT,activa INT,PRIMARY KEY(empresa_id,id));INSERT INTO cont_entidades VALUES(1,5,1);
   CREATE TABLE usuarios(id INT PRIMARY KEY,activo INT);INSERT INTO usuarios VALUES(9,1);
   CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id));INSERT INTO usuario_empresa VALUES(1,9);
   CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver INT,puede_editar INT);INSERT INTO usuario_modulo VALUES(9,NULL,'cxc_cobros',1,1),(9,NULL,'cxc_anular_cobro',1,1);
   CREATE TABLE cont_fiscal_asignaciones(empresa_id INT,entidad_id INT,usuario_id INT,vigente INT,puede_consultar INT,puede_gestionar INT,puede_aprobar INT,PRIMARY KEY(empresa_id,entidad_id,usuario_id));INSERT INTO cont_fiscal_asignaciones VALUES(1,5,9,1,1,1,0);
   CREATE TABLE clientes(empresa_id INT,id INT,PRIMARY KEY(empresa_id,id));INSERT INTO clientes VALUES(1,4);
   CREATE TABLE fact_facturas(id INT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,estado_admin VARCHAR(20),monto_total DECIMAL(14,2),moneda CHAR(3),fecha_emision DATE);INSERT INTO fact_facturas VALUES(11,1,5,4,'Emitida',100,'GTQ','2026-01-01'),(12,1,5,4,'Emitida',100,'GTQ','2026-01-01');
   CREATE TABLE fact_pagos(id INT PRIMARY KEY,factura_id INT,monto DECIMAL(14,2),empresa_id INT,fecha_pago DATE);
   CREATE TABLE fact_cobros(id INT PRIMARY KEY,estado VARCHAR(20),fecha_cobro DATE);
   CREATE TABLE fact_cobro_aplicaciones(cobro_id INT,factura_id INT,monto DECIMAL(14,2),empresa_id INT);
   CREATE TABLE fact_anticipo_lab(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,fecha DATE,monto DECIMAL(14,2),referencia VARCHAR(120),clave VARCHAR(80),huella CHAR(64),creado_por INT,moneda CHAR(3),UNIQUE KEY(empresa_id,entidad_id,clave));
   CREATE TABLE fact_anticipo_aplicacion_lab(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,entidad_id INT,cliente_id INT,anticipo_id INT,factura_id INT,fecha DATE,monto DECIMAL(14,2),moneda CHAR(3),clave VARCHAR(80),huella CHAR(64),creado_por INT,reversado_por INT NULL,reversado_en DATETIME NULL,motivo_reversion VARCHAR(500),UNIQUE KEY(empresa_id,entidad_id,clave));
   CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT);`);
  await state.pool.query(readFileSync('sql/mil-cxc-devolucion-reserva-lab.sql','utf8'));
 },60000);
 afterAll(async()=>{await state.pool?.end();if(admin){if(!/^cxc_ant_[a-f0-9]{32}$/.test(db))throw Error('Base no desechable');await admin.query(`DROP DATABASE \`${db}\``);await admin.end();}delete process.env.MIL06_ESTADOS_LAB;});
 it('rechaza aplicaciones concurrentes de anticipos sin ingreso acreditado',async()=>{
  const ant=await registrarAnticipoLab(actor,5,{clienteId:4,fecha:'2026-01-01',monto:'100.00',referencia:'QA',clave:'anticipo-prueba-001',moneda:'GTQ'});
  const entradas=[11,12].map((facturaId,i)=>({anticipoId:ant.id,facturaId,fecha:'2026-01-02',monto:'70.00',clave:`aplicacion-prueba-00${i}`}));
  const resultados=await Promise.allSettled(entradas.map(e=>aplicarAnticipoLab(actor,5,e)));
  expect(resultados.every(x=>x.status==='rejected'&&x.reason.codigo==='ANTICIPO_NO_ACREDITADO')).toBe(true);
  const [filas]=await state.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM fact_anticipo_aplicacion_lab');expect(Number(filas[0].n)).toBe(0);
 });
 it('rechaza simult?neamente reserva y aplicaci?n sin evidencia',async()=>{
  const ant=await registrarAnticipoLab(actor,5,{clienteId:4,fecha:'2026-01-01',monto:'100.00',referencia:'QA2',clave:'anticipo-prueba-002',moneda:'GTQ'});
  const resultados=await Promise.allSettled([reservarDevolucionLab(actor,5,{anticipoId:ant.id,fecha:'2026-01-02',monto:'70.00',referencia:'Banco QA',cuentaBancariaId:1,clave:'reserva-prueba-0001'}),aplicarAnticipoLab(actor,5,{anticipoId:ant.id,facturaId:12,fecha:'2026-01-02',monto:'70.00',clave:'aplicacion-prueba-003'})]);
  expect(resultados.every(x=>x.status==='rejected'&&x.reason.codigo==='ANTICIPO_NO_ACREDITADO')).toBe(true);
  const [filas]=await state.pool!.query<RowDataPacket[]>('SELECT COUNT(*) n FROM fact_anticipo_devolucion_lab');expect(Number(filas[0].n)).toBe(0);
 });
});
