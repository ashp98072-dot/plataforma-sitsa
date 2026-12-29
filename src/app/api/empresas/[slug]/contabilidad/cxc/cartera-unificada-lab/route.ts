import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2/promise';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { listarAntiguedadParaExportar } from '@/lib/facturacion/antiguedad-cxc';
import { diasEntre, filtrosAntiguedadDesdeParams, hoyGuatemala, valorCeldaImporte } from '@/lib/facturacion/antiguedad-cxc-shared';
import { clasificarFacturasLote } from '@/lib/contabilidad/cxc/estado-contable-factura-lab';
import { consultarCxcAbiertosYaAutorizadosTx } from '@/lib/contabilidad/cxc/abiertos-neutros-lab';

const headers = { 'Cache-Control': 'private, no-store' };
const nota = 'Saldos actuales, no históricos. La fecha solo clasifica vencimientos; no acredita confirmación bancaria.';
type Fila = { origen:string; identidad:string; clienteId:number; cliente:string; documento:string; fecha:string; vencimiento:string|null; situacion:string; diasVencidos:number|null; tramo:string; moneda:string; original:string; cobrado:string; anticipo:string; notas:string; compensado:string; saldo:string ; claseContable:string|null; incidenteIntegridad:boolean };
function clasificar(vencimiento:string|null,corte:string) {
  if (!vencimiento) return { situacion:'SIN_VENCIMIENTO', diasVencidos:null, tramo:'SIN_VENCIMIENTO' };
  const dias=Math.max(0,diasEntre(vencimiento,corte));
  return { situacion:dias?'VENCIDA':'VIGENTE',diasVencidos:dias,tramo:dias===0?'NO_VENCIDO':dias<=30?'1-30':dias<=60?'31-60':dias<=90?'61-90':'91+' };
}
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver'); if(g.error)return g.error;
 try {
  const entidadId=ambitoDesdeRequest(req,g.session).entidadId, p=new URL(req.url).searchParams;
  if(p.has('tramo'))return NextResponse.json({error:'El filtro por tramo no está disponible.'},{status:400,headers});
  const filtros=filtrosAntiguedadDesdeParams(p,{permitirCorte:true});
  if(!filtros.ok)return NextResponse.json({error:filtros.error},{status:400,headers});
  for(const k of ['origen','vencimiento','formato']) if(p.getAll(k).length>1 || (p.has(k)&&!p.get(k))) return NextResponse.json({error:`Filtro ${k} inválido.`},{status:400,headers});
  const origen=p.get('origen')??'TODOS',vencimiento=p.get('vencimiento')??'TODOS',formato=p.get('formato');
  if(!['TODOS','NOVALVION','MILENIUM'].includes(origen)||!['TODOS','VIGENTE','VENCIDA','SIN_VENCIMIENTO'].includes(vencimiento)||(formato!==null&&formato!=='xlsx')) return NextResponse.json({error:'Filtro inválido.'},{status:400,headers});
  const corte=filtros.corte??hoyGuatemala();
  return await conAccionFiscalB1({empresaId:g.empresa.id,entidadId,usuarioId:g.session.id,accion:'consulta'},async(_ids,c)=>{
   if(!await esLaboratorioTx(c))return NextResponse.json({error:'Laboratorio no disponible.'},{status:404,headers});
   const facturas=await listarAntiguedadParaExportar(g.empresa.id,{...filtros.filtros,entidad:entidadId,entidadesPermitidas:[entidadId]},corte);
   if(!facturas.ok)return NextResponse.json({error:facturas.error},{status:400,headers});
   const abiertos=await consultarCxcAbiertosYaAutorizadosTx(c,g.empresa.id,entidadId,corte,filtros.filtros.clienteId);
   if(facturas.filas.length+abiertos.documentos.length>20000)return NextResponse.json({error:'Acote el filtro: el reporte supera 20000 documentos.'},{status:400,headers});
   const fechas=new Map<number,string>();
   for(let i=0;i<facturas.filas.length;i+=500){
    const ids=facturas.filas.slice(i,i+500).map(f=>f.facturaId);
    const [rows]=await c.query<RowDataPacket[]>(`SELECT v.factura_id,DATE_FORMAT(v.fecha_vencimiento,'%Y-%m-%d') fecha FROM cxc_vencimiento_lab v JOIN (SELECT factura_id,MAX(id) id FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (?) GROUP BY factura_id) ult ON ult.id=v.id WHERE v.empresa_id=? AND v.entidad_id=?`,[g.empresa.id,entidadId,ids,g.empresa.id,entidadId]);
    for(const row of rows) if(row.fecha!=null)fechas.set(Number(row.factura_id),String(row.fecha));
   }
   // CIERRE-06 P1-D: una factura certificada sin asiento (o con evento revertido vigente) es un INCIDENTE DE INTEGRIDAD aunque su saldo esté explicado; se muestra, no se ajusta ni se oculta.
   const clases=new Map<number,string>();
   for(let i=0;i<facturas.filas.length;i+=500){const m=await clasificarFacturasLote(async(sql,params)=>(await c.query<RowDataPacket[]>(sql,params))[0],g.empresa.id,facturas.filas.slice(i,i+500).map(f=>f.facturaId));for(const [id,k] of m)clases.set(id,k);}
   const INCIDENTES=['CERTIFICADA_SIN_ASIENTO','REVERTIDA_VIGENTE','ANULADA_SIN_REVERSO'];
   const emitidas:Fila[]=facturas.filas.map(f=>{const fecha=fechas.get(f.facturaId)??null;return {origen:'NOVALVION',claseContable:clases.get(f.facturaId)??null,incidenteIntegridad:INCIDENTES.includes(clases.get(f.facturaId)??''),identidad:`FACTURA:${f.facturaId}`,clienteId:f.clienteId,cliente:f.cliente,documento:f.numeroFactura??`#${f.facturaId}`,fecha:f.fechaEmision,vencimiento:fecha,...clasificar(fecha,corte),moneda:f.moneda,original:f.montoOriginal,cobrado:f.montoCobrado,anticipo:f.anticipoAplicado??'0.00',notas:new Decimal(f.saldoPendiente).minus(f.montoOriginal).plus(f.montoCobrado).plus(f.anticipoAplicado??'0.00').plus(f.compensado??'0.00').toFixed(2),compensado:f.compensado??'0.00',saldo:f.saldoPendiente};});
   const migradas:Fila[]=abiertos.documentos.filter(f=>new Decimal(f.saldo).gt(0)&&(!filtros.filtros.moneda||f.moneda===filtros.filtros.moneda)).map(f=>({origen:'MILENIUM',claseContable:null,incidenteIntegridad:false,identidad:f.identidadMigracion,clienteId:f.clienteId,cliente:f.clienteCodigo,documento:f.documento,fecha:f.fecha,vencimiento:f.vencimiento,...clasificar(f.vencimiento,corte),moneda:f.moneda,original:new Decimal(f.saldoInicial).toFixed(2),cobrado:f.cobrado,anticipo:f.anticipoAplicado,notas:'0.00',compensado:'0.00',saldo:f.saldo}));
   const filas=[...emitidas,...migradas].filter(f=>(origen==='TODOS'||f.origen===origen)&&(vencimiento==='TODOS'||f.situacion===vencimiento));
   const grupos=new Map<string,{clienteId:number;origen:string;tramo:string;moneda:string;saldo:Decimal}>();
   for(const f of filas){if(f.moneda==='Sin moneda registrada')continue;const clave=JSON.stringify([f.clienteId,f.origen,f.tramo,f.moneda]);const v=grupos.get(clave)??{clienteId:f.clienteId,origen:f.origen,tramo:f.tramo,moneda:f.moneda,saldo:new Decimal(0)};v.saldo=v.saldo.plus(f.saldo);grupos.set(clave,v);}
   const totales=[...grupos.values()].map(v=>({...v,saldo:v.saldo.toFixed(2)}));
   const clientes=new Map<string,{clienteId:number;moneda:string;saldo:Decimal}>();for(const f of filas){if(f.moneda==='Sin moneda registrada')continue;const k=JSON.stringify([f.clienteId,f.moneda]);const v=clientes.get(k)??{clienteId:f.clienteId,moneda:f.moneda,saldo:new Decimal(0)};v.saldo=v.saldo.plus(f.saldo);clientes.set(k,v);}const totalesCliente=[...clientes.values()].map(v=>({...v,saldo:v.saldo.toFixed(2)}));
   if(formato==='xlsx'){
    const libro=new ExcelJS.Workbook(),hoja=libro.addWorksheet('Cartera');hoja.addRow([nota]);hoja.addRow([`Clasificación: ${corte}`]);hoja.addRow(['Origen','Identidad','Cliente ID','Cliente','Documento','Emisión','Vencimiento','Situación','Días vencidos','Tramo','Moneda','Original','Cobrado','Anticipo','Notas','Saldo','Compensado','Incidente de integridad','Clase contable']);
    for(const f of filas)hoja.addRow([f.origen,f.identidad,f.clienteId,f.cliente,f.documento,f.fecha,f.vencimiento??'Sin acreditar',f.situacion,f.diasVencidos,f.tramo,f.moneda,...[f.original,f.cobrado,f.anticipo,f.notas,f.saldo,f.compensado].map(valorCeldaImporte),f.incidenteIntegridad?'INCIDENTE: certificada sin asiento / evento revertido / anulada sin reverso':'',f.claseContable??'']);
    const t=libro.addWorksheet('Totales');t.addRow(['Cliente ID','Origen','Tramo','Moneda','Saldo']);for(const v of totales)t.addRow([v.clienteId,v.origen,v.tramo,v.moneda,valorCeldaImporte(v.saldo)]);t.addRow([]);t.addRow(['Cliente ID','Total cliente','','Moneda','Saldo']);for(const v of totalesCliente)t.addRow([v.clienteId,'TOTAL CLIENTE','',v.moneda,valorCeldaImporte(v.saldo)]);
    return new Response(new Uint8Array(await libro.xlsx.writeBuffer()),{headers:{...headers,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="cartera-unificada.xlsx"'}});
   }
   return NextResponse.json({fechaCorte:corte,filas,totales,totalesCliente,incidentesIntegridad:filas.filter(f=>f.incidenteIntegridad).length,nota},{headers});
  });
 } catch(e){if(e instanceof AccesoFiscalB1)return NextResponse.json({error:e.message},{status:403,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar la cartera.'},{status:500,headers});}
}

export const GET = protegerSaturacion(GET_b10);
