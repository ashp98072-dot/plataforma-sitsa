import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import {requireTenantModulo} from '@/lib/tenant';
import {ambitoDesdeRequest,errorAmbito,AccesoContable} from '@/lib/contabilidad/ambito';
import {consultarConciliacionLab,importarBancoLab,conciliarBancoLab,reversarConciliacionLab} from '@/lib/contabilidad/conciliacion-lab';
import {permisosEfectivos} from '@/lib/permisos';
import {tienePermiso} from '@/lib/permisos-shared';
type Contexto={params:Promise<{slug:string}>};
const headers={'Cache-Control':'private, no-store'};
function banco(req:Request){const v=new URL(req.url).searchParams.getAll('banco');if(v.length!==1||!/^[1-9]\d{0,9}$/.test(v[0])||Number(v[0])>2147483647)throw new AccesoContable('Cuenta bancaria inválida.',400);return Number(v[0]);}
async function GET_b10(req:Request,contexto:Contexto){const g=await requireTenantModulo((await contexto.params).slug,'contabilidad');if(g.error)return g.error;
  try{return NextResponse.json(await consultarConciliacionLab({empresa:g.empresa.id,ambito:ambitoDesdeRequest(req,g.session),banco:banco(req),usuario:g.session.username}),{headers});}
  catch(e){return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar la conciliación sintética.'},{status:500,headers});}}
async function POST_b10(req:Request,contexto:Contexto){const g=await requireTenantModulo((await contexto.params).slug,'contabilidad',true);if(g.error)return g.error;
  if(g.session.rol!=='Admin'&&!tienePermiso(await permisosEfectivos(g.session.id,g.session.rol),'contabilidad','editar'))return NextResponse.json({error:'Sin permiso para modificar conciliaciones.'},{status:403,headers});
  try{const ctx={empresa:g.empresa.id,ambito:ambitoDesdeRequest(req,g.session),banco:banco(req),usuario:g.session.username};const b=await req.json();
    if(b?.accion==='importar'&&typeof b.texto==='string')return NextResponse.json(await importarBancoLab(ctx,b.texto),{headers});
    if(b?.accion==='conciliar'&&typeof b.externo==='string'&&typeof b.detalleId==='number')return NextResponse.json(await conciliarBancoLab(ctx,b.externo,b.detalleId),{headers});
    if(b?.accion==='reversar'&&typeof b.id==='number'&&typeof b.motivo==='string')return NextResponse.json(await reversarConciliacionLab(ctx,b.id,b.motivo),{headers});
    return NextResponse.json({error:'Solicitud inválida.'},{status:400,headers});
  }catch(e){return errorAmbito(e)??NextResponse.json({error:'No se pudo confirmar la operación sintética. Revisa los datos y el estado antes de repetir.'},{status:500,headers});}}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
