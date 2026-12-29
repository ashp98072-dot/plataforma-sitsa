import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import {requireTenantModulo} from '@/lib/tenant';
import {ambitoDesdeRequest,errorAmbito} from '@/lib/contabilidad/ambito';
import {asignarFiscalLab,consultarFiscalLab,consultarFiscalPropiaLab} from '@/lib/contabilidad/autorizacion-fiscal-lab';
type Ctx={params:Promise<{slug:string}>};
const headers={'Cache-Control':'private, no-store'};
async function GET_b10(req:Request,ctx:Ctx){
  const g=await requireTenantModulo((await ctx.params).slug,'contabilidad');if(g.error)return g.error;
  try{const ambito=ambitoDesdeRequest(req,g.session);const propia=new URL(req.url).searchParams.getAll('propia');
    if(propia.length>1 || propia.length===1&&propia[0]!=='1')return NextResponse.json({error:'Consulta inválida.'},{status:400,headers});
    return NextResponse.json(propia.length?await consultarFiscalPropiaLab(g.empresa.id,ambito):await consultarFiscalLab(g.empresa.id,ambito),{headers});}
  catch(e){return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar la autoridad sintética.'},{status:500,headers});}
}
async function POST_b10(req:Request,ctx:Ctx){
  const g=await requireTenantModulo((await ctx.params).slug,'contabilidad',true);if(g.error)return g.error;
  try{const b=await req.json();await asignarFiscalLab(g.empresa.id,ambitoDesdeRequest(req,g.session),g.session.username,b?.usuarioId,b?.vigente,b?.motivo);return NextResponse.json({ok:true},{headers});}
  catch(e){return errorAmbito(e)??NextResponse.json({error:'No se pudo confirmar la asignación.'},{status:500,headers});}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
