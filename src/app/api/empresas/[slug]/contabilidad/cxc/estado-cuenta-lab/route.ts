import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { estadoCuentaLab } from '@/lib/contabilidad/cxc/estado-cuenta-lab';
const headers={'Cache-Control':'private, no-store'};
export async function GET(req:Request,ctx:{params:Promise<{slug:string}>}){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver');if(g.error)return g.error;
 try{const entidadId=ambitoDesdeRequest(req,g.session).entidadId,p=new URL(req.url).searchParams,cs=p.getAll('clienteId'),ms=p.getAll('moneda');
  if(cs.length!==1||!/^\d{1,10}$/.test(cs[0])||Number(cs[0])<1||Number(cs[0])>2147483647||ms.length!==1||!['GTQ','USD'].includes(ms[0]))return NextResponse.json({error:'Cliente o moneda inválidos.'},{status:400,headers});
  return await conAccionFiscalB1({empresaId:g.empresa.id,entidadId,usuarioId:g.session.id,accion:'consulta'},async(_ids,c)=>{
   if(!await esLaboratorioTx(c))return NextResponse.json({error:'Laboratorio no disponible.'},{status:404,headers});
   return NextResponse.json(await estadoCuentaLab(c,g.empresa.id,entidadId,Number(cs[0]),ms[0]),{headers});
  });
 }catch(e){if(e instanceof AccesoFiscalB1)return NextResponse.json({error:e.message},{status:403,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar el estado de cuenta.'},{status:500,headers});}
}
