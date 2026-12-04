import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { ErrorCobro } from '@/lib/facturacion/cobros';
import { listarAnticiposLab, registrarAnticipoLab } from '@/lib/facturacion/anticipos-lab';
import {aplicarAnticipoLab,reversarAplicacionAnticipoLab} from '@/lib/facturacion/aplicaciones-anticipo-lab';

const headers={'Cache-Control':'private, no-store'};
function error(e:unknown){
  if(e instanceof ErrorCobro)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});
  if((e as {code?:string})?.code==='ER_DUP_ENTRY')return NextResponse.json({error:'Ya existe un anticipo con esa referencia para el cliente.',codigo:'REFERENCIA_DUPLICADA'},{status:409,headers});
  return errorAmbito(e) ?? NextResponse.json({error:'No se pudo procesar el anticipo sintético.'},{status:500,headers});
}
export async function GET(req:Request,ctx:{params:Promise<{slug:string}>}){
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(g.error)return g.error;
  try {const a=ambitoDesdeRequest(req,g.session);return NextResponse.json({anticipos:await listarAnticiposLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId)},{headers});}catch(e){return error(e);}
}
export async function POST(req:Request,ctx:{params:Promise<{slug:string}>}){
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;
  try {const a=ambitoDesdeRequest(req,g.session),b=await req.json();
    if(!b||typeof b!=='object'||Array.isArray(b))return NextResponse.json({error:'Solicitud inválida.'},{status:400,headers});
    if(b.accion==='aplicar'){
      const r=await aplicarAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,{anticipoId:b.anticipoId,facturaId:b.facturaId,fecha:b.fecha,monto:b.monto,clave:b.clave});
      return NextResponse.json(r,{status:r.repetida?200:201,headers});
    }
    if(b.accion!==undefined)return NextResponse.json({error:'Acción inválida.'},{status:400,headers});
    const r=await registrarAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,{clienteId:b.clienteId,fecha:b.fecha,monto:b.monto,referencia:b.referencia,clave:b.clave,moneda:b.moneda});
    return NextResponse.json(r,{status:r.repetido?200:201,headers});
  }catch(e){return error(e);}
}
export async function PATCH(req:Request,ctx:{params:Promise<{slug:string}>}){
  const slug=(await ctx.params).slug,g=await requireTenantCxc(slug,'cxc_cobros','editar');if(g.error)return g.error;
  const rev=await requireTenantCxc(slug,'cxc_anular_cobro','editar');if(rev.error)return rev.error;
  try{const a=ambitoDesdeRequest(req,g.session),b=await req.json();
    const r=await reversarAplicacionAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,b?.id,b?.motivo);return NextResponse.json(r,{headers});
  }catch(e){return error(e);}
}
