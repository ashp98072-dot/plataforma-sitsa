import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { estadoCuentaLab } from '@/lib/contabilidad/cxc/estado-cuenta-lab';
import { estadoCuentaAExcel } from '@/lib/contabilidad/cxc/estado-cuenta-excel';
const headers={'Cache-Control':'private, no-store'};
function fechaValida(valor:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(valor))return false;const d=new Date(`${valor}T00:00:00Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===valor;}
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver');if(g.error)return g.error;
 try{const entidadId=ambitoDesdeRequest(req,g.session).entidadId,p=new URL(req.url).searchParams,cs=p.getAll('clienteId'),ms=p.getAll('moneda');
  if(cs.length!==1||!/^\d{1,10}$/.test(cs[0])||Number(cs[0])<1||Number(cs[0])>2147483647||ms.length!==1||!['GTQ','USD'].includes(ms[0]))return NextResponse.json({error:'Cliente o moneda inválidos.'},{status:400,headers});
  const desde=p.getAll('desde'),hasta=p.getAll('hasta'),formato=p.getAll('formato');
  if(desde.length>1||hasta.length>1||formato.length>1||(desde.length>0&&!fechaValida(desde[0]))||(hasta.length>0&&!fechaValida(hasta[0]))||(desde[0]&&hasta[0]&&desde[0]>hasta[0])||(formato.length>0&&formato[0]!=='xlsx'))return NextResponse.json({error:'Período o formato inválido.'},{status:400,headers});
  return await conAccionFiscalB1({empresaId:g.empresa.id,entidadId,usuarioId:g.session.id,accion:'consulta'},async(_ids,c)=>{
   if(!await esLaboratorioTx(c))return NextResponse.json({error:'Laboratorio no disponible.'},{status:404,headers});
   const estado=await estadoCuentaLab(c,g.empresa.id,entidadId,Number(cs[0]),ms[0],{desde:desde[0],hasta:hasta[0]});
   if(formato[0]==='xlsx'){const libro=await estadoCuentaAExcel(estado,Number(cs[0]),ms[0]);return new Response(new Uint8Array(libro),{headers:{...headers,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="estado-cuenta-cxc.xlsx"'}});}
   return NextResponse.json(estado,{headers});
  });
 }catch(e){if(e instanceof AccesoFiscalB1)return NextResponse.json({error:e.message},{status:403,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar el estado de cuenta.'},{status:500,headers});}
}

export const GET = protegerSaturacion(GET_b10);
