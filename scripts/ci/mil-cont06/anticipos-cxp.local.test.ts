import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { expect, it, vi } from 'vitest';
import { getPool } from '@/lib/db';
import { aplicarAnticipoCxpLab, listarAnticiposCxpLab, registrarAnticipoCxpLab, registrarMonedaFacturaCxpLab, reversarAplicacionCxpLab } from '@/lib/contabilidad/cxp/anticipos-lab';
import { anularFactura, listarFacturas, obtenerFactura } from '@/lib/contabilidad/cxp/facturas';
import { registrarPago } from '@/lib/contabilidad/cxp/pagos';

vi.mock('@/lib/auditoria', async original => {
 const actual = await original<typeof import('@/lib/auditoria')>();
 return { ...actual, registrarAuditoriaTx: async (...args: Parameters<typeof actual.registrarAuditoriaTx>) => {
   await actual.registrarAuditoriaTx(...args);
   if (args[1].accion === 'cxp_aplicar_anticipo_lab' && String(args[1].usuario ?? '').startsWith('rollback_cxp_')) throw new Error('fallo controlado posterior a escritura');
 } };
});

it('aplica, reversa y serializa con pagos en MariaDB sintética', async () => {
 if(process.env.MIL07_PRUEBA_CXP!=='si'||process.platform!=='win32')throw Error('Se requiere el laboratorio sintético explícito.');
 const base='D:/Desarrollo/Novalvion/Milenium-Laboratorio';
 const password=/^password=([a-f0-9]{64})$/m.exec(readFileSync(`${base}/cliente-sintetico.ini`,'utf8'))?.[1];
 if(!password)throw Error('Credencial sintética no disponible.');
 const root=await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
 const id=randomInt(100000000,999999999),actor={id,username:`prueba_cxp_${id}`}; let creado=false;
 try {
  const [[s]]=await root.query<RowDataPacket[]>('SELECT DATABASE() db,@@datadir dir,@@bind_address binding,@@port port,VERSION() version');
  if(s.db!=='mil06_sintetico'||String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase()!==`${base}/datos-sinteticos`.toLowerCase()||s.binding!=='127.0.0.1'||Number(s.port)!==3407||!String(s.version).startsWith('11.8.9-MariaDB'))throw Error('Servidor ajeno al laboratorio.');
  await root.beginTransaction();
  try {
   await root.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)",[id,actor.username,'Prueba sintética CxP']);
   await root.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
   for(const modulo of ['cxp_pagos','cxp_reversar_pago'])await root.execute('INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,?,1,0,1,0)',[id,modulo]);
   await root.execute('INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)',[id,id]);
   await root.commit();creado=true;
  }catch(e){await root.rollback();throw e;}
  const factura=randomInt(100000000,999999999);
  const crearFactura=async (n:number,monto:string) => root.execute(`INSERT INTO cxp_facturas(id,empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,serie_norm,numero_norm,fecha_documento,base_neto,iva_monto,total_documento,isr_porcentaje,isr_monto,total_neto_pagar,regla_isr,regimen_fiscal_snapshot,sujeto_isr_snapshot,creado_por) VALUES(?,1,5,3,'FACTURA','SINT',?,'SINT',?,'2026-01-01',?,0,?,0,0,?,'SINTETICA','GENERAL',0,?)`,[n,String(n),String(n),monto,monto,monto,id]);
  await crearFactura(factura,'1200.00');
  const registro={proveedorId:3,fecha:'2026-01-02',monto:'800',moneda:'GTQ',referencia:randomUUID(),clave:randomUUID()};
  const anticipo=await registrarAnticipoCxpLab(1,5,actor,registro);
  expect(await registrarAnticipoCxpLab(1,5,actor,registro)).toMatchObject({id:anticipo.id,repetido:true});
  const entrada={anticipoId:anticipo.id,facturaId:factura,fecha:'2026-01-03',monto:'500',clave:randomUUID()};
  await expect(aplicarAnticipoCxpLab(1,5,actor,entrada)).rejects.toMatchObject({codigo:'MONEDA_DISTINTA'});
  await registrarMonedaFacturaCxpLab(1,5,actor,factura,'GTQ');
  const saldo=async()=>[(await listarAnticiposCxpLab(1,5,actor)).find(x=>x.id===anticipo.id)?.disponible,(await obtenerFactura(1,5,factura))?.saldo];
  expect(await saldo()).toEqual(['800.00','1200.00']);
  await aplicarAnticipoCxpLab(1,5,actor,entrada);expect(await saldo()).toEqual(['300.00','700.00']);
  await expect(anularFactura(1,5,factura,actor,'Prueba sintética')).rejects.toMatchObject({codigo:'TIENE_PAGOS'});
  const segunda={...entrada,monto:'300',clave:randomUUID()};const a=await aplicarAnticipoCxpLab(1,5,actor,segunda);
  expect(await aplicarAnticipoCxpLab(1,5,actor,segunda)).toMatchObject({id:a.id,repetido:true});expect(await saldo()).toEqual(['0.00','400.00']);
  await reversarAplicacionCxpLab(1,5,actor,a.id,'Corrección sintética');expect(await saldo()).toEqual(['300.00','700.00']);
  const facturaIntegral=randomInt(100000000,999999999);await crearFactura(facturaIntegral,'1200.00');await registrarMonedaFacturaCxpLab(1,5,actor,facturaIntegral,'GTQ');
  await registrarPago(1,5,actor,{proveedorId:3,fechaPago:'2026-01-03',claveIdempotencia:randomUUID(),aplicaciones:[{facturaId:facturaIntegral,monto:'200'}]});
  const anticipoIntegral=await registrarAnticipoCxpLab(1,5,actor,{...registro,monto:'500',referencia:randomUUID(),clave:randomUUID()});
  const aplicacionIntegral=await aplicarAnticipoCxpLab(1,5,actor,{anticipoId:anticipoIntegral.id,facturaId:facturaIntegral,fecha:'2026-01-03',monto:'500',clave:randomUUID()});
  expect(await obtenerFactura(1,5,facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  expect((await listarFacturas(1,5,{q:String(facturaIntegral),pageSize:100})).facturas.find(x=>x.id===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  await reversarAplicacionCxpLab(1,5,actor,aplicacionIntegral.id,'Reversión integral');
  expect(await obtenerFactura(1,5,facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  expect((await listarFacturas(1,5,{q:String(facturaIntegral),pageSize:100})).facturas.find(x=>x.id===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  expect(await reversarAplicacionCxpLab(1,5,actor,a.id,'Corrección sintética')).toMatchObject({repetido:true});
  await expect(aplicarAnticipoCxpLab(1,5,actor,{...entrada,monto:'301',clave:randomUUID()})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
  await expect(aplicarAnticipoCxpLab(2,5,actor,{...entrada,clave:randomUUID()})).rejects.toMatchObject({codigo:'ENTIDAD_NO_DISPONIBLE'});
  await expect(aplicarAnticipoCxpLab(1,5,actor,{...entrada,facturaId:2147483647,clave:randomUUID()})).rejects.toMatchObject({codigo:'FACTURA_NO_ENCONTRADA'});
  await expect(registrarMonedaFacturaCxpLab(1,5,actor,factura,'USD')).rejects.toMatchObject({codigo:'MONEDA_REGISTRADA'});
  const fallida=randomUUID();
  await expect(aplicarAnticipoCxpLab(1,5,{...actor,username:`rollback_cxp_${id}`},{...entrada,monto:'1',clave:fallida})).rejects.toThrow('fallo controlado posterior a escritura');
  const [sinAplicacion]=await root.query<RowDataPacket[]>('SELECT id FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=1 AND entidad_id=5 AND clave=?',[fallida]);
  const [sinAuditoria]=await root.query<RowDataPacket[]>('SELECT id FROM auditoria WHERE usuario=? AND accion=?',[`rollback_cxp_${id}`,'cxp_aplicar_anticipo_lab']);
  expect(sinAplicacion).toHaveLength(0);expect(sinAuditoria).toHaveLength(0);expect(await saldo()).toEqual(['300.00','700.00']);
  const carreras=await Promise.allSettled([1,2].map(()=>aplicarAnticipoCxpLab(1,5,actor,{...entrada,monto:'200',clave:randomUUID()})));
  expect(carreras.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(carreras.filter(x=>x.status==='rejected')).toHaveLength(1);
  const factura2=randomInt(100000000,999999999);await crearFactura(factura2,'100.00');await registrarMonedaFacturaCxpLab(1,5,actor,factura2,'GTQ');
  const otro=await registrarAnticipoCxpLab(1,5,actor,{...registro,monto:'100',referencia:randomUUID(),clave:randomUUID()});
  const dolar=await registrarAnticipoCxpLab(1,5,actor,{...registro,moneda:'USD',referencia:randomUUID(),clave:randomUUID()});
  await expect(aplicarAnticipoCxpLab(1,5,actor,{anticipoId:dolar.id,facturaId:factura2,fecha:'2026-01-03',monto:'1',clave:randomUUID()})).rejects.toMatchObject({codigo:'MONEDA_DISTINTA'});
  const grande=await registrarAnticipoCxpLab(1,5,actor,{...registro,monto:'200',referencia:randomUUID(),clave:randomUUID()});
  await expect(aplicarAnticipoCxpLab(1,5,actor,{anticipoId:grande.id,facturaId:factura2,fecha:'2026-01-03',monto:'101',clave:randomUUID()})).rejects.toMatchObject({codigo:'SOBREAPLICACION'});
  const carrera=await Promise.allSettled([
   aplicarAnticipoCxpLab(1,5,actor,{anticipoId:otro.id,facturaId:factura2,fecha:'2026-01-03',monto:'80',clave:randomUUID()}),
   registrarPago(1,5,actor,{proveedorId:3,fechaPago:'2026-01-03',claveIdempotencia:randomUUID(),aplicaciones:[{facturaId:factura2,monto:'80'}]})
  ]);
  expect(carrera.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(carrera.filter(x=>x.status==='rejected')).toHaveLength(1);
  await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);
  await expect(listarAnticiposCxpLab(1,5,actor)).rejects.toMatchObject({codigo:'SIN_AUTORIZACION_FISCAL'});
 }finally {if(creado){await root.execute('UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?',[id]);await root.execute('UPDATE usuarios SET activo=0 WHERE id=?',[id]);}await root.end();await getPool().end();}
});
