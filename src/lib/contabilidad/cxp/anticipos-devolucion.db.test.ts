import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql, { type Pool, type Connection, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({pool:null as Pool|null}));
vi.mock('@/lib/db',()=>({getPool:()=>h.pool}));
vi.mock('@/lib/contabilidad/reportes/estados-lab',()=>({exigirLab:async()=>{}}));
vi.mock('@/lib/tesoreria/ingresos-devolucion',()=>({ORIGEN_DEVOLUCION_CXP:'CXP_DEVOLUCION_ANTICIPO',registrarIngresoDevolucionTx:async()=>({contabilizacion:{eventoId:1,asientoId:1}}),reversarIngresoDevolucionTx:async()=>({reverso:{eventoId:2,asientoId:2}})}));
vi.mock('@/lib/auditoria',()=>({registrarAuditoriaTx:async()=>{}}));
import { aplicarAnticipoCxpLab, devolverAnticipoCxpLab, registrarAnticipoCxpLab, reversarDevolucionCxpLab } from './anticipos-lab';
const port=Number(process.env.LIQ_TEST_DB_PORT??0), db=`cxp_dev_${randomUUID().replaceAll('-','')}`;
let admin:Connection;
const actor={id:3,username:'sintetico'};
describe.skipIf(!port)('devolución de anticipos CxP en MariaDB desechable',()=>{
 beforeAll(async()=>{
  if(![3399,3407].includes(port))throw Error('Puerto no permitido');
  admin=await mysql.createConnection({host:'127.0.0.1',port,user:'root',password:'',multipleStatements:true});
  const [version]=await admin.query<RowDataPacket[]>('SELECT VERSION() version');
  if(!String(version[0].version).startsWith('11.8.9-'))throw Error('MariaDB 11.8.9 requerida');
  await admin.query(`CREATE DATABASE ${db}`);await admin.query(`USE ${db}`);
  await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES(7);
   CREATE TABLE cont_cuentas_bancarias(empresa_id INT,entidad_id INT,id INT,PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB; INSERT INTO cont_cuentas_bancarias VALUES(7,5,1);
   CREATE TABLE usuarios(id INT PRIMARY KEY,activo TINYINT NOT NULL) ENGINE=InnoDB;
   CREATE TABLE usuario_empresa(usuario_id INT,empresa_id INT,PRIMARY KEY(usuario_id,empresa_id)) ENGINE=InnoDB;
   CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver TINYINT,puede_editar TINYINT) ENGINE=InnoDB;
   CREATE TABLE cont_entidades(empresa_id INT,id INT,activa TINYINT,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
   CREATE TABLE cont_fiscal_asignaciones(empresa_id INT,entidad_id INT,usuario_id INT,vigente TINYINT,puede_consultar TINYINT,puede_gestionar TINYINT,puede_aprobar TINYINT,PRIMARY KEY(empresa_id,entidad_id,usuario_id)) ENGINE=InnoDB;
   CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo TINYINT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB;
   CREATE TABLE cxp_facturas(empresa_id INT,entidad_id INT,id INT,proveedor_id INT,estado_admin VARCHAR(20),total_neto_pagar DECIMAL(14,2),fecha_documento DATE,PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
   CREATE TABLE cxp_pagos(empresa_id INT,entidad_id INT,id INT,estado VARCHAR(20),PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;
   CREATE TABLE cxp_pago_aplicaciones(empresa_id INT,entidad_id INT,pago_id INT,factura_id INT,monto DECIMAL(14,2)) ENGINE=InnoDB;
   INSERT INTO usuarios VALUES(3,1);INSERT INTO usuario_empresa VALUES(3,7);
   INSERT INTO usuario_modulo VALUES(3,NULL,'cxp_pagos',1,1),(3,NULL,'cxp_reversar_pago',1,1);
   INSERT INTO cont_entidades VALUES(7,5,1);INSERT INTO cont_fiscal_asignaciones VALUES(7,5,3,1,1,1,1);
   INSERT INTO cxp_proveedor_fiscal VALUES(7,5,11,1);`);
  await admin.query(readFileSync('sql/mil-cont07-anticipos-cxp-lab.sql','utf8'));
  await admin.query(readFileSync('sql/mil-cxp-anticipo-devolucion-lab.sql','utf8'));
  await admin.query(readFileSync('sql/mil-cxp-reversion-devolucion-lab.sql','utf8'));
  await admin.query(readFileSync('sql/mil-cxp-devolucion-tesoreria-lab.sql','utf8'));
  await admin.query("INSERT INTO cxp_anticipo_lab(empresa_id,entidad_id,proveedor_id,fecha,monto,moneda,referencia,clave,huella,creado_por) VALUES(7,5,11,'2026-12-01',100,'USD','A','anticipo-clave-01',?,3)",['a'.repeat(64)]);
  h.pool=mysql.createPool({host:'127.0.0.1',port,user:'root',password:'',database:db,connectionLimit:5});
  vi.stubEnv('MIL07_CXP_ANTICIPOS_LAB','si');
 },60000);
 afterAll(async()=>{vi.unstubAllEnvs();await h.pool?.end();if(admin){if(!/^cxp_dev_[a-f0-9]{32}$/.test(db))throw Error('Base no desechable');await admin.query(`DROP DATABASE ${db}`);await admin.end();}});
 it('serializa devoluciones concurrentes sin superar el saldo y conserva moneda',async()=>{
  const crear=(clave:string)=>devolverAnticipoCxpLab(7,5,actor,{anticipoId:1,cuentaBancariaId:1,fecha:'2026-12-02',monto:'70',referencia:'D',clave});
  const r=await Promise.allSettled([crear('devolucion-clave-01'),crear('devolucion-clave-02')]);
  expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(r.filter(x=>x.status==='rejected')).toHaveLength(1);
  const [rows]=await h.pool!.query<RowDataPacket[]>('SELECT moneda,SUM(monto) total,COUNT(*) n FROM cxp_anticipo_devolucion_lab GROUP BY moneda');
  expect(rows).toHaveLength(1);expect(rows[0].moneda).toBe('USD');expect(Number(rows[0].total)).toBe(70);expect(Number(rows[0].n)).toBe(1);
 });
 it('rechaza la devolución después de revocar autorización fiscal',async()=>{
  await admin.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=5 AND usuario_id=3');
  try {await expect(devolverAnticipoCxpLab(7,5,actor,{anticipoId:1,cuentaBancariaId:1,fecha:'2026-12-02',monto:'1',referencia:'D',clave:'devolucion-clave-03'})).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});}
  finally {await admin.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=7 AND entidad_id=5 AND usuario_id=3');}
 });
 it('reutiliza un reintento idéntico y rechaza la misma clave con otro monto',async()=>{
  const entrada={anticipoId:1,cuentaBancariaId:1,fecha:'2026-12-02',monto:'5',referencia:'D',clave:'devolucion-clave-04'};
  const primero=await devolverAnticipoCxpLab(7,5,actor,entrada);
  expect(await devolverAnticipoCxpLab(7,5,actor,entrada)).toEqual({id:primero.id,repetido:true});
  await expect(devolverAnticipoCxpLab(7,5,actor,{...entrada,monto:'6'})).rejects.toMatchObject({codigo:'CLAVE_REUTILIZADA'});
 });
 it('revierte una devolución con autorización, conserva historia y restaura disponibilidad',async()=>{
  const [rows]=await h.pool!.query<RowDataPacket[]>("SELECT id FROM cxp_anticipo_devolucion_lab WHERE clave='devolucion-clave-04'");
  const id=Number(rows[0].id);
  expect(await reversarDevolucionCxpLab(7,5,actor,id,'Corrección sintética')).toEqual({id,repetido:false});
  expect(await reversarDevolucionCxpLab(7,5,actor,id,'Corrección sintética')).toEqual({id,repetido:true});
  await expect(reversarDevolucionCxpLab(7,5,actor,id,'Motivo distinto')).rejects.toMatchObject({codigo:'YA_REVERSADA'});
  const [historial]=await h.pool!.query<RowDataPacket[]>('SELECT reversado_por,motivo_reversion FROM cxp_anticipo_devolucion_lab WHERE id=?',[id]);
  expect(historial[0]).toMatchObject({reversado_por:3,motivo_reversion:'Corrección sintética'});
  await expect(devolverAnticipoCxpLab(7,5,actor,{anticipoId:1,cuentaBancariaId:1,fecha:'2026-12-02',monto:'30',referencia:'D',clave:'devolucion-clave-05'})).resolves.toMatchObject({repetido:false});
 });
 it('exige permiso explícito para reversar y no modifica el saldo al denegar',async()=>{
  const [rows]=await h.pool!.query<RowDataPacket[]>("SELECT id FROM cxp_anticipo_devolucion_lab WHERE clave='devolucion-clave-05'");
  await admin.query("UPDATE usuario_modulo SET puede_editar=0 WHERE usuario_id=3 AND modulo='cxp_reversar_pago'");
  try {await expect(reversarDevolucionCxpLab(7,5,actor,Number(rows[0].id),'Corrección sintética')).rejects.toMatchObject({codigo:'SIN_PERMISO'});}
  finally {await admin.query("UPDATE usuario_modulo SET puede_editar=1 WHERE usuario_id=3 AND modulo='cxp_reversar_pago'");}
  const [estado]=await h.pool!.query<RowDataPacket[]>('SELECT reversado_en FROM cxp_anticipo_devolucion_lab WHERE id=?',[rows[0].id]);
  expect(estado[0].reversado_en).toBeNull();
 });
 it('serializa una aplicación contra una devolución del mismo anticipo',async()=>{
  await admin.query("INSERT INTO cxp_facturas VALUES(7,5,100,11,'REGISTRADA',100,'2026-12-01')");
  await admin.query("INSERT INTO cxp_factura_moneda_lab(empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES(7,5,100,'USD',3)");
  const registro={proveedorId:11,fecha:'2026-12-01',monto:'100',moneda:'USD',referencia:'B',clave:'anticipo-clave-02'};
  const insertado=await registrarAnticipoCxpLab(7,5,actor,registro);
  expect(await registrarAnticipoCxpLab(7,5,actor,registro)).toEqual({id:insertado.id,repetido:true});
  const anticipoId=insertado.id;
  const resultado=await Promise.allSettled([
   aplicarAnticipoCxpLab(7,5,actor,{anticipoId,facturaId:100,fecha:'2026-12-02',monto:'70',clave:'aplicacion-clave-01'}),
   devolverAnticipoCxpLab(7,5,actor,{anticipoId,cuentaBancariaId:1,fecha:'2026-12-02',monto:'70',referencia:'D',clave:'devolucion-clave-06'}),
  ]);
  expect(resultado.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(resultado.filter(x=>x.status==='rejected')).toHaveLength(1);
  const [totales]=await h.pool!.query<RowDataPacket[]>(`SELECT (SELECT COALESCE(SUM(monto),0) FROM cxp_anticipo_aplicacion_lab WHERE anticipo_id=? AND reversado_en IS NULL)+(SELECT COALESCE(SUM(monto),0) FROM cxp_anticipo_devolucion_lab WHERE anticipo_id=? AND reversado_en IS NULL) total`,[anticipoId,anticipoId]);
  expect(Number(totales[0].total)).toBe(70);
 });
});
