import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { expect, it, vi } from 'vitest';
import { getPool } from '@/lib/db';
import { aplicarAnticipoCxpLab, listarAnticiposCxpLab, registrarAnticipoCxpLab, registrarMonedaFacturaCxpLab, reversarAplicacionCxpLab } from '@/lib/contabilidad/cxp/anticipos-lab';
import { anularFactura, listarFacturas, obtenerFactura } from '@/lib/contabilidad/cxp/facturas';
import { registrarPago } from '@/lib/contabilidad/cxp/pagos';
import { listarAntiguedadCxpParaExportar } from '@/lib/contabilidad/cxp/antiguedad';
import { antiguedadCxpAExcel } from '@/lib/contabilidad/cxp/antiguedad-excel';
import { exportarEstadoCuentaCxp } from '@/lib/contabilidad/cxp/estado-cuenta';
import { estadoCuentaAExcel } from '@/lib/contabilidad/cxp/estado-cuenta-excel';
import ExcelJS from 'exceljs';
import Decimal from 'decimal.js';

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
  expect(await obtenerFactura(1,5,facturaIntegral)).toMatchObject({moneda:'GTQ',pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  expect((await listarFacturas(1,5,{q:String(facturaIntegral),pageSize:100})).facturas.find(x=>x.id===facturaIntegral)).toMatchObject({moneda:'GTQ',pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  const reporte=await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'GTQ'},'2026-02-01');
  expect(reporte.ok).toBe(true);
  if(!reporte.ok)throw Error(reporte.error);
  expect(reporte.filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  expect(reporte.filas.reduce((n,f)=>n.plus(f.saldo),new Decimal(0)).toFixed(2)).toBe(reporte.saldoTotal);
  for(const t of reporte.totalesPorTramo)expect(reporte.filas.filter(f=>f.tramo===t.tramo).reduce((n,f)=>n.plus(f.saldo),new Decimal(0)).toFixed(2)).toBe(t.saldo);
  const libro=new ExcelJS.Workbook();await libro.xlsx.load(await antiguedadCxpAExcel(reporte.filas,reporte.totalesPorTramo,reporte.totalesPorSituacion,reporte.saldoTotal,reporte.fechaCorte,'GTQ') as never);
  const hoja=libro.getWorksheet('Antigüedad CxP')!;const filaExcel=hoja.getRows(5,hoja.rowCount-4)!.find(x=>x.getCell(2).value===`SINT-${facturaIntegral}`)!;
  expect([filaExcel.getCell(12).value,filaExcel.getCell(13).value,filaExcel.getCell(14).value]).toEqual([200,500,500]);
  const cartera=await exportarEstadoCuentaCxp(1,5,{proveedorId:3,incluirPagadas:true,incluirAnuladas:false,moneda:'GTQ'},{verPagos:true,verFiscal:false},'2026-02-01');
  if(!cartera.ok)throw Error(cartera.error);
  expect(cartera.datos.filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'500.00',saldo:'500.00'});
  for(const campo of ['pagado','anticipoAplicado','saldo'] as const){
   const suma=cartera.datos.filas.reduce((n,f)=>n.plus(f[campo]??'0'),new Decimal(0)).toFixed(2);
   expect(suma).toBe(campo==='saldo'?cartera.datos.totales.registradas.saldoExigible:cartera.datos.totales.registradas[campo]);
  }
  const libroCartera=new ExcelJS.Workbook();await libroCartera.xlsx.load(await estadoCuentaAExcel(cartera.datos) as never);
  const hojaCartera=libroCartera.getWorksheet('Estado de cuenta')!, filaCartera=hojaCartera.getRows(9,hojaCartera.rowCount-8)!.find(x=>x.getCell(1).value===`SINT-${facturaIntegral}`)!;
  expect([filaCartera.getCell(10).value,filaCartera.getCell(11).value,filaCartera.getCell(12).value]).toEqual([200,500,500]);
  expect((await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'USD'},'2026-02-01'))).not.toMatchObject({filas:expect.arrayContaining([expect.objectContaining({facturaId:facturaIntegral})])});
  expect((await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'SIN_MONEDA'},'2026-02-01'))).not.toMatchObject({filas:expect.arrayContaining([expect.objectContaining({facturaId:facturaIntegral})])});
  const facturaUsd=randomInt(100000000,499999999),facturaSinMoneda=randomInt(500000000,999999999);
  await crearFactura(facturaUsd,'50.00');await crearFactura(facturaSinMoneda,'70.00');await registrarMonedaFacturaCxpLab(1,5,actor,facturaUsd,'USD');
  const anticipoUsd=await registrarAnticipoCxpLab(1,5,actor,{...registro,monto:'25',moneda:'USD',referencia:randomUUID(),clave:randomUUID()});
  await aplicarAnticipoCxpLab(1,5,actor,{anticipoId:anticipoUsd.id,facturaId:facturaUsd,fecha:'2026-01-03',monto:'25',clave:randomUUID()});
  for (const [id, moneda, anticipoAplicado, saldo] of [[facturaUsd,'USD','25.00','25.00'],[facturaSinMoneda,'SIN_MONEDA','0.00','70.00']] as const) {
   expect(await obtenerFactura(1,5,id)).toMatchObject({moneda,pagado:'0.00',anticipoAplicado,saldo});
   expect((await listarFacturas(1,5,{q:String(id),pageSize:100})).facturas.find(x=>x.id===id)).toMatchObject({moneda,pagado:'0.00',anticipoAplicado,saldo});
  }
  const usd=await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'USD'},'2026-02-01');
  const sin=await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'SIN_MONEDA'},'2026-02-01');
  if(!usd.ok||!sin.ok)throw Error('No se pudieron consultar monedas sintéticas');
  expect(usd.filas.find(x=>x.facturaId===facturaUsd)).toMatchObject({pagado:'0.00',anticipoAplicado:'25.00',saldo:'25.00'});
  expect(usd.filas.some(x=>x.facturaId===facturaSinMoneda||x.facturaId===facturaIntegral)).toBe(false);
  expect(sin.filas.find(x=>x.facturaId===facturaSinMoneda)).toMatchObject({pagado:'0.00',anticipoAplicado:'0.00',saldo:'70.00'});
  expect(sin.filas.some(x=>x.facturaId===facturaUsd||x.facturaId===facturaIntegral)).toBe(false);
  const libroUsd=new ExcelJS.Workbook();await libroUsd.xlsx.load(await antiguedadCxpAExcel(usd.filas,usd.totalesPorTramo,usd.totalesPorSituacion,usd.saldoTotal,usd.fechaCorte,'USD') as never);
  expect(String(libroUsd.getWorksheet('Antigüedad CxP')!.getRow(3).getCell(1).value)).toContain('Moneda: USD');
  const libroSin=new ExcelJS.Workbook();await libroSin.xlsx.load(await antiguedadCxpAExcel(sin.filas,sin.totalesPorTramo,sin.totalesPorSituacion,sin.saldoTotal,sin.fechaCorte,'SIN_MONEDA') as never);
  expect(String(libroSin.getWorksheet('Antigüedad CxP')!.getRow(3).getCell(1).value)).toContain('Moneda: SIN_MONEDA');
  const carteraUsd=await exportarEstadoCuentaCxp(1,5,{proveedorId:3,incluirPagadas:true,incluirAnuladas:false,moneda:'USD'},{verPagos:false,verFiscal:false},'2026-02-01');
  const carteraSin=await exportarEstadoCuentaCxp(1,5,{proveedorId:3,incluirPagadas:true,incluirAnuladas:false,moneda:'SIN_MONEDA'},{verPagos:false,verFiscal:false},'2026-02-01');
  if(!carteraUsd.ok||!carteraSin.ok)throw Error('No se pudieron consultar carteras sintéticas');
  expect(carteraUsd.datos.filas.find(x=>x.facturaId===facturaUsd)).toMatchObject({pagado:'0.00',anticipoAplicado:'25.00',saldo:'25.00'});
  expect(carteraUsd.datos.filas.some(x=>x.facturaId===facturaIntegral||x.facturaId===facturaSinMoneda)).toBe(false);
  expect(carteraSin.datos.filas.find(x=>x.facturaId===facturaSinMoneda)).toMatchObject({saldo:'70.00'});
  expect(carteraSin.datos.filas.some(x=>x.facturaId===facturaIntegral||x.facturaId===facturaUsd)).toBe(false);
  const libroCarteraUsd=new ExcelJS.Workbook();await libroCarteraUsd.xlsx.load(await estadoCuentaAExcel(carteraUsd.datos) as never);
  expect(String(libroCarteraUsd.getWorksheet('Estado de cuenta')!.getRow(3).getCell(1).value)).toContain('Moneda: USD');
  const libroCarteraSin=new ExcelJS.Workbook();await libroCarteraSin.xlsx.load(await estadoCuentaAExcel(carteraSin.datos) as never);
  expect(String(libroCarteraSin.getWorksheet('Estado de cuenta')!.getRow(3).getCell(1).value)).toContain('Moneda: SIN_MONEDA');
  await expect(listarAntiguedadCxpParaExportar(2,5,{moneda:'GTQ'},'2026-02-01')).rejects.toMatchObject({codigo:'ENTIDAD_NO_DISPONIBLE'});
  const otraEmpresa=await listarAntiguedadCxpParaExportar(2,7,{moneda:'GTQ'},'2026-02-01');
  if(!otraEmpresa.ok)throw Error(otraEmpresa.error);
  expect(otraEmpresa.filas.some(x=>x.facturaId===facturaIntegral)).toBe(false);
  const [otrasEntidades]=await root.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=1 AND id<>5 LIMIT 1');
  if(!otrasEntidades.length)throw Error('Falta entidad sintética adicional para aislamiento');
  const otraEntidad=await listarAntiguedadCxpParaExportar(1,Number(otrasEntidades[0].id),{moneda:'GTQ'},'2026-02-01');
  if(!otraEntidad.ok)throw Error(otraEntidad.error);
  expect(otraEntidad.filas.some(x=>x.facturaId===facturaIntegral)).toBe(false);
  await reversarAplicacionCxpLab(1,5,actor,aplicacionIntegral.id,'Reversión integral');
  expect(await obtenerFactura(1,5,facturaIntegral)).toMatchObject({moneda:'GTQ',pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  expect((await listarFacturas(1,5,{q:String(facturaIntegral),pageSize:100})).facturas.find(x=>x.id===facturaIntegral)).toMatchObject({moneda:'GTQ',pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  const reversado=await listarAntiguedadCxpParaExportar(1,5,{proveedorId:3,moneda:'GTQ'},'2026-02-01');
  if(!reversado.ok)throw Error(reversado.error);
  expect(reversado.filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  const libroReversado=new ExcelJS.Workbook();await libroReversado.xlsx.load(await antiguedadCxpAExcel(reversado.filas,reversado.totalesPorTramo,reversado.totalesPorSituacion,reversado.saldoTotal,reversado.fechaCorte,'GTQ') as never);
  const hojaReversada=libroReversado.getWorksheet('Antigüedad CxP')!,filaReversada=hojaReversada.getRows(5,hojaReversada.rowCount-4)!.find(x=>x.getCell(2).value===`SINT-${facturaIntegral}`)!;
  expect([filaReversada.getCell(12).value,filaReversada.getCell(13).value,filaReversada.getCell(14).value]).toEqual([200,1000,0]);
  const carteraReversada=await exportarEstadoCuentaCxp(1,5,{proveedorId:3,incluirPagadas:true,incluirAnuladas:false,moneda:'GTQ'},{verPagos:true,verFiscal:false},'2026-02-01');
  if(!carteraReversada.ok)throw Error(carteraReversada.error);
  expect(carteraReversada.datos.filas.find(x=>x.facturaId===facturaIntegral)).toMatchObject({pagado:'200.00',anticipoAplicado:'0.00',saldo:'1000.00'});
  const libroCarteraReversada=new ExcelJS.Workbook();await libroCarteraReversada.xlsx.load(await estadoCuentaAExcel(carteraReversada.datos) as never);
  const hojaCarteraReversada=libroCarteraReversada.getWorksheet('Estado de cuenta')!,filaCarteraReversada=hojaCarteraReversada.getRows(9,hojaCarteraReversada.rowCount-8)!.find(x=>x.getCell(1).value===`SINT-${facturaIntegral}`)!;
  expect([filaCarteraReversada.getCell(10).value,filaCarteraReversada.getCell(11).value,filaCarteraReversada.getCell(12).value]).toEqual([200,1000,0]);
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
