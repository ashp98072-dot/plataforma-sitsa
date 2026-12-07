import {randomInt,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import mysql, {type ResultSetHeader,type RowDataPacket} from 'mysql2/promise';
import Decimal from 'decimal.js';
import {expect,it,vi} from 'vitest';
import {getPool} from '@/lib/db';
import {listarAnticiposLab,registrarAnticipoLab} from '@/lib/facturacion/anticipos-lab';
import {aplicarAnticipoLab,reversarAplicacionAnticipoLab} from '@/lib/facturacion/aplicaciones-anticipo-lab';
import {listarCuentasPorCobrar} from '@/lib/facturacion/cuentas-por-cobrar';
import {listarAntiguedadCxc} from '@/lib/facturacion/antiguedad-cxc';
import {anularFactura,listarFacturas,resumenFacturasPorMoneda} from '@/lib/facturacion/facturas';
import {registrarCobro} from '@/lib/facturacion/cobros';

vi.mock('@/lib/auditoria', async original => {
 const actual=await original<typeof import('@/lib/auditoria')>();
 return {...actual,registrarAuditoriaTx:async (...args:Parameters<typeof actual.registrarAuditoriaTx>)=>{
  await actual.registrarAuditoriaTx(...args);
  if(args[1].accion==='cxc_aplicar_anticipo_lab'&&String(args[1].usuario??'').startsWith('rollback_cxc_'))throw Error('fallo controlado posterior a escritura');
 }};
});

it('registra una sola vez, verifica aislamiento y conserva trazabilidad en MariaDB sintética',async()=>{
 if(process.env.MIL06_PRUEBA_ANTICIPOS!=='si'||process.platform!=='win32')throw Error('Esta prueba exige laboratorio sintético explícito.');
 const raiz='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
 const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];if(!password)throw Error('Credencial sintética no disponible.');
 const root=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
 const fixtureIds:number[]=[];
 try{
 const [[s]]=await root.query<RowDataPacket[]>('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
 if(s.db!=='mil06_sintetico'||String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase()!==`${raiz}/datos-sinteticos`.toLowerCase()||s.binding!=='127.0.0.1'||Number(s.port)!==3407||!String(s.version).startsWith('11.8.9-MariaDB'))throw Error('Servidor ajeno al laboratorio.');
 const id=randomInt(100000000,499999999),id2=randomInt(500000000,999999999),actor={empresaId:1,usuarioId:id,usuario:`prueba_anticipo_${id}`},actor2={empresaId:1,usuarioId:id2,usuario:`prueba_anticipo_${id2}`},clave=randomUUID();
 await root.beginTransaction();
 try{
  await root.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)",[id,actor.usuario,'Prueba sintética anticipos']);
  await root.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
  await root.execute("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,'cxc_cobros',1,0,1,0)",[id]);
  await root.execute("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,'cxc_anular_cobro',1,0,1,0)",[id]);
  await root.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);
  await root.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)",[id2,actor2.usuario,'Segundo actor sintético']);
  await root.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id2]);
  await root.execute("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,'cxc_cobros',1,0,1,0)",[id2]);
  await root.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id2,id2]);
  await root.commit();fixtureIds.push(id,id2);
 }catch(e){await root.rollback();throw e;}
 const entrada={clienteId:1,fecha:'2026-01-02',monto:'12.34',moneda:'GTQ',referencia:`Prueba sintética ${clave}`,clave};
 const [a,b]=await Promise.all([registrarAnticipoLab(actor,5,entrada),registrarAnticipoLab(actor,5,entrada)]);
 expect(a.id).toBe(b.id);expect([a.repetido,b.repetido].sort()).toEqual([false,true]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,monto:'12.35'})).rejects.toThrow('Clave ya usada');
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID()})).rejects.toMatchObject({code:'ER_DUP_ENTRY'});
 await expect(registrarAnticipoLab(actor,5,{...entrada,clienteId:2147483647,clave:randomUUID()})).rejects.toThrow('Cliente no disponible');
 const filas=await listarAnticiposLab(actor,5);expect(filas.find(x=>x.id===a.id)).toMatchObject({clienteId:1,monto:'12.34',disponible:'12.34',moneda:'GTQ'});
 await expect(listarAnticiposLab({...actor,empresaId:2},5)).rejects.toThrow('Entidad no disponible');
 const [audit]=await getPool().query('SELECT id FROM auditoria WHERE empresa_id=1 AND accion=? AND detalle LIKE ?',['cxc_anticipo_lab',`%anticipo #${a.id};%`]);
 expect(audit).toHaveLength(1);
 const factura=randomInt(100000000,999999999);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda) VALUES(?,1,5,1,?,'2026-01-01',1000,'Emitida','GTQ')",[factura,`FA-${factura}`]);
 await root.execute('UPDATE fact_facturas SET creado_en=NOW() WHERE empresa_id=1 AND id=?',[factura]);
 const anticipo=await registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID(),monto:'600.00'});
 const saldos=async()=>{
  const actual=(await listarAnticiposLab(actor,5)).find(x=>x.id===anticipo.id)!;
  const [[f]]=await root.query<RowDataPacket[]>("SELECT f.monto_total-COALESCE((SELECT SUM(monto) FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND factura_id=f.id AND reversado_en IS NULL),0) saldo FROM fact_facturas f WHERE id=?",[factura]);
  return [actual.disponible,String(f.saldo)];
 };
 expect(await saldos()).toEqual(['600.00','1000.00']);
 const uno=await aplicarAnticipoLab(actor,5,{anticipoId:anticipo.id,facturaId:factura,fecha:'2026-01-03',monto:'400',clave:randomUUID()});
 expect(uno.repetida).toBe(false);expect(await saldos()).toEqual(['200.00','600.00']);
 expect(await anularFactura(actor,factura,'Prueba sintética')).toMatchObject({ok:false,status:409});
 const solicitud={anticipoId:anticipo.id,facturaId:factura,fecha:'2026-01-03',monto:'200',clave:randomUUID()};
 await expect(aplicarAnticipoLab(actor,7,{...solicitud,clave:randomUUID()})).rejects.toMatchObject({codigo:'ENTIDAD_NO_DISPONIBLE'});
 await expect(aplicarAnticipoLab(actor,5,{...solicitud,facturaId:2147483647,clave:randomUUID()})).rejects.toMatchObject({codigo:'FACTURA_NO_ENCONTRADA'});
 const otroCliente=randomInt(100000000,999999999),otraFactura=randomInt(100000000,999999999);
 await root.execute("INSERT INTO clientes(id,empresa_id,nombre) VALUES(?,1,'Cliente sintético aislado')",[otroCliente]);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda) VALUES(?,1,5,?,?,'2026-01-01',100,'Emitida','GTQ')",[otraFactura,otroCliente,`FI-${otraFactura}`]);
 await expect(aplicarAnticipoLab(actor,5,{...solicitud,facturaId:otraFactura,clave:randomUUID()})).rejects.toMatchObject({codigo:'CLIENTE_DISTINTO'});
 const dos=await aplicarAnticipoLab(actor,5,solicitud);expect(await aplicarAnticipoLab(actor,5,solicitud)).toMatchObject({id:dos.id,repetida:true});expect(await saldos()).toEqual(['0.00','400.00']);
 await expect(aplicarAnticipoLab(actor,5,{...solicitud,clave:randomUUID(),monto:'1'})).rejects.toThrow('supera');
 expect(await reversarAplicacionAnticipoLab(actor,5,dos.id,'Corrección sintética')).toMatchObject({repetida:false});
 expect(await reversarAplicacionAnticipoLab(actor,5,dos.id,'Corrección sintética')).toMatchObject({repetida:true});expect(await saldos()).toEqual(['200.00','600.00']);
 const cxc=await listarCuentasPorCobrar(1,{vista:'historial',entidad:5,numeroFactura:`FA-${factura}`});
 expect(cxc.filas.find(x=>x.facturaId===factura)).toMatchObject({totalPagado:'0.00',anticipoAplicado:'400.00',saldoInformativo:'600.00'});
 const antiguedad=await listarAntiguedadCxc(1,{clienteId:1,entidad:5,pageSize:100},'2026-02-01');
 expect(antiguedad.filas.find(x=>x.facturaId===factura)).toMatchObject({montoCobrado:'0.00',anticipoAplicado:'400.00',saldoPendiente:'600.00',moneda:'GTQ'});
 const facturas=await listarFacturas(1,{clienteId:1,pageSize:100});
 expect(facturas.items.find(x=>x.id===factura)).toMatchObject({totalPagado:0,anticipoAplicado:400,saldo:600,moneda:'GTQ'});
 const claveRollback=randomUUID(),usuarioRollback=`rollback_cxc_${id}`;
 await expect(aplicarAnticipoLab({...actor,usuario:usuarioRollback},5,{...solicitud,monto:'1',clave:claveRollback})).rejects.toThrow('fallo controlado posterior a escritura');
 const [rollbackAplicacion]=await root.query<RowDataPacket[]>('SELECT id FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND entidad_id=5 AND clave=?',[claveRollback]);
 const [rollbackAuditoria]=await root.query<RowDataPacket[]>('SELECT id FROM auditoria WHERE empresa_id=1 AND usuario=? AND accion=?',[usuarioRollback,'cxc_aplicar_anticipo_lab']);
 expect(rollbackAplicacion).toHaveLength(0);expect(rollbackAuditoria).toHaveLength(0);expect(await saldos()).toEqual(['200.00','600.00']);
 const carreras=await Promise.allSettled([1,2].map(()=>aplicarAnticipoLab(actor,5,{...solicitud,clave:randomUUID(),monto:'150'})));
 expect(carreras.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(carreras.filter(x=>x.status==='rejected')).toHaveLength(1);
 const facturaCarrera=randomInt(100000000,999999999);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda) VALUES(?,1,5,1,?,'2026-01-01',100,'Emitida','GTQ')",[facturaCarrera,`FC-${facturaCarrera}`]);
 const anticipoCarrera=await registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID(),monto:'100.00'});
 const carrera=await Promise.allSettled([
  aplicarAnticipoLab(actor,5,{anticipoId:anticipoCarrera.id,facturaId:facturaCarrera,fecha:'2026-01-03',monto:'80',clave:randomUUID()}),
  registrarCobro(actor2,5,{clienteId:1,fechaCobro:'2026-01-03',claveIdempotencia:randomUUID(),aplicaciones:[{facturaId:facturaCarrera,monto:'80'}]}),
 ]);
 expect(carrera.filter(x=>x.status==='fulfilled')).toHaveLength(1);const perdida=carrera.find(x=>x.status==='rejected');expect(perdida).toMatchObject({reason:{codigo:'SOBREAPLICACION'}});
 const facturaDolar=randomInt(100000000,999999999);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda) VALUES(?,1,5,1,?,'2026-01-01',100,'Emitida','USD')",[facturaDolar,`FD-${facturaDolar}`]);
 await expect(aplicarAnticipoLab(actor,5,{anticipoId:anticipoCarrera.id,facturaId:facturaDolar,fecha:'2026-01-03',monto:'1',clave:randomUUID()})).rejects.toMatchObject({codigo:'MONEDA_DISTINTA'});
 const antesResumen=await resumenFacturasPorMoneda(1), facturaIntegral=randomInt(100000000,399999999), facturaUsd=randomInt(400000000,699999999),facturaSinMoneda=randomInt(700000000,999999999);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',1000,'Emitida','GTQ',NOW())",[facturaIntegral,`INT-${facturaIntegral}`]);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',50,'Emitida','USD',NOW())",[facturaUsd,`USD-${facturaUsd}`]);
 await root.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',25,'Emitida',NULL,NOW())",[facturaSinMoneda,`SIN-${facturaSinMoneda}`]);
 await registrarCobro(actor,5,{clienteId:1,fechaCobro:'2026-01-03',claveIdempotencia:randomUUID(),aplicaciones:[{facturaId:facturaIntegral,monto:'300'}]});
 const anticipadoIntegral=await registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID(),monto:'400'});
 const aplicadoIntegral=await aplicarAnticipoLab(actor,5,{anticipoId:anticipadoIntegral.id,facturaId:facturaIntegral,fecha:'2026-01-03',monto:'400',clave:randomUUID()});
 const deltaResumen=async(campo:'valorFacturado'|'cobrado'|'anticipoAplicado'|'pendiente',moneda='GTQ')=>{
  const actual=(await resumenFacturasPorMoneda(1)).find(x=>x.moneda===moneda)?.[campo]??'0';
  const inicial=antesResumen.find(x=>x.moneda===moneda)?.[campo]??'0';
  return new Decimal(actual).minus(inicial).toFixed(2);
 };
 expect(await Promise.all(['valorFacturado','cobrado','anticipoAplicado','pendiente'].map(c=>deltaResumen(c as 'valorFacturado'|'cobrado'|'anticipoAplicado'|'pendiente')))).toEqual(['1000.00','300.00','400.00','300.00']);
 expect((await listarFacturas(1,{clienteId:1,pageSize:100})).items.find(x=>x.id===facturaIntegral)).toMatchObject({totalPagado:300,anticipoAplicado:400,saldo:300});
 expect((await listarCuentasPorCobrar(1,{vista:'historial',entidad:5,numeroFactura:`INT-${facturaIntegral}`})).filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({totalPagado:'300.00',anticipoAplicado:'400.00',saldoInformativo:'300.00'});
 expect((await listarAntiguedadCxc(1,{clienteId:1,entidad:5,pageSize:100},'2026-02-01')).filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({montoCobrado:'300.00',anticipoAplicado:'400.00',saldoPendiente:'300.00'});
 expect(await deltaResumen('pendiente','USD')).toBe('50.00');
 expect(await deltaResumen('pendiente','SIN MONEDA')).toBe('25.00');
 expect((await listarFacturas(1,{clienteId:1,pageSize:100})).items.find(x=>x.id===facturaSinMoneda)).toMatchObject({moneda:'SIN MONEDA',saldo:25});
 expect((await resumenFacturasPorMoneda(1)).find(x=>x.moneda==='SIN MONEDA')!.facturas-(antesResumen.find(x=>x.moneda==='SIN MONEDA')?.facturas??0)).toBe(1);
 await reversarAplicacionAnticipoLab(actor,5,aplicadoIntegral.id,'Reversión integral');
 expect(await deltaResumen('pendiente')).toBe('700.00');
 expect((await listarFacturas(1,{clienteId:1,pageSize:100})).items.find(x=>x.id===facturaIntegral)).toMatchObject({totalPagado:300,anticipoAplicado:0,saldo:700});
 expect((await listarCuentasPorCobrar(1,{vista:'historial',entidad:5,numeroFactura:`INT-${facturaIntegral}`})).filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({totalPagado:'300.00',anticipoAplicado:'0.00',saldoInformativo:'700.00'});
 expect((await listarAntiguedadCxc(1,{clienteId:1,entidad:5,pageSize:100},'2026-02-01')).filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({montoCobrado:'300.00',anticipoAplicado:'0.00',saldoPendiente:'700.00'});
 const grande=await registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID(),monto:'1500.00'}),claveFallida=randomUUID();
 await expect(aplicarAnticipoLab(actor,5,{anticipoId:grande.id,facturaId:facturaDolar,fecha:'2026-01-03',monto:'101',clave:claveFallida})).rejects.toMatchObject({codigo:'MONEDA_DISTINTA'});
 await expect(aplicarAnticipoLab(actor,5,{anticipoId:grande.id,facturaId:factura,fecha:'2026-01-03',monto:'1001',clave:claveFallida})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
 const [sinInsercion]=await root.execute<RowDataPacket[]>('SELECT id FROM fact_anticipo_aplicacion_lab WHERE empresa_id=1 AND entidad_id=5 AND clave=?',[claveFallida]);expect(sinInsercion).toHaveLength(0);
 const [historico]=await root.execute<ResultSetHeader>("INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(1,5,1,'2026-01-02',10,?,?,?,?,NULL)",[randomUUID(),randomUUID(),'b'.repeat(64),id]);
 await expect(aplicarAnticipoLab(actor,5,{anticipoId:historico.insertId,facturaId:factura,fecha:'2026-01-03',monto:'1',clave:randomUUID()})).rejects.toMatchObject({codigo:'MONEDA_DISTINTA'});
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID()})).rejects.toThrow('Sin autorización fiscal');
 await expect(listarAnticiposLab(actor,5)).rejects.toThrow('Sin autorización fiscal');
 await expect(aplicarAnticipoLab(actor,5,{...solicitud,clave:randomUUID()})).rejects.toThrow('Sin autorización fiscal');
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await root.execute("UPDATE usuario_modulo SET puede_editar=0 WHERE usuario_id=? AND empresa_id IS NULL AND modulo='cxc_anular_cobro'",[id]);
 await expect(reversarAplicacionAnticipoLab(actor,5,uno.id,'Reversión denegada')).rejects.toThrow('Permiso de CxC no vigente');
 await root.execute("UPDATE usuario_modulo SET puede_editar=0 WHERE usuario_id=? AND empresa_id IS NULL AND modulo='cxc_cobros'",[id]);
 await expect(registrarAnticipoLab(actor,5,{...entrada,clave:randomUUID(),referencia:randomUUID()})).rejects.toThrow('Permiso de CxC no vigente');
 await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
 await expect(root.execute("INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(1,5,2147483647,'2026-01-02',1,?,?,?,?, 'GTQ')",[randomUUID(),randomUUID(),'a'.repeat(64),id])).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
 await expect(root.execute("INSERT INTO fact_anticipo_aplicacion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,factura_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(1,5,2147483647,?,1,'2026-01-02',1,'GTQ',?,?,?)",[a.id,randomUUID(),'a'.repeat(64),id])).rejects.toMatchObject({code:'ER_NO_REFERENCED_ROW_2'});
 }finally{for(const fixtureId of fixtureIds){await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[fixtureId]);await root.execute('UPDATE usuarios SET activo=0 WHERE id=?',[fixtureId]);}await root.end();}
});
