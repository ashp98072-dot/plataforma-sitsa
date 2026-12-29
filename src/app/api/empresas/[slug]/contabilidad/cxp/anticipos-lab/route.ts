import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantCxp } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { ErrorCxp } from '@/lib/contabilidad/cxp/errores';
import { ErrorTes } from '@/lib/tesoreria/errores';
import { aplicarAnticipoCxpLab, devolverAnticipoCxpLab, listarAnticiposCxpLab, registrarAnticipoCxpLab, registrarMonedaFacturaCxpLab, reversarAplicacionCxpLab, reversarDevolucionCxpLab } from '@/lib/contabilidad/cxp/anticipos-lab';

const headers = { 'Cache-Control': 'private, no-store' };
function error(e: unknown) {
 if (e instanceof ErrorCxp) return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});
 if (e instanceof ErrorTes) return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});
 return errorAmbito(e) ?? NextResponse.json({error:'No se pudo procesar el anticipo sintético.'},{status:500,headers});
}
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {
 const g=await requireTenantCxp((await ctx.params).slug,'cxp_pagos','ver');if(g.error)return g.error;
 try {const a=ambitoDesdeRequest(req,g.session);return NextResponse.json({anticipos:await listarAnticiposCxpLab(g.empresa.id,a.entidadId,{id:g.session.id,username:g.session.username})},{headers});}catch(e){return error(e);}
}
async function POST_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {
 const g=await requireTenantCxp((await ctx.params).slug,'cxp_pagos','editar');if(g.error)return g.error;
 try {const a=ambitoDesdeRequest(req,g.session),b=await req.json(),actor={id:g.session.id,username:g.session.username};
  if(!b||typeof b!=='object'||Array.isArray(b))return NextResponse.json({error:'Solicitud inválida.'},{status:400,headers});
  if(b.accion==='moneda'){await registrarMonedaFacturaCxpLab(g.empresa.id,a.entidadId,actor,b.facturaId,b.moneda);return NextResponse.json({ok:true},{headers});}
  if(b.accion==='aplicar'){const r=await aplicarAnticipoCxpLab(g.empresa.id,a.entidadId,actor,{anticipoId:b.anticipoId,facturaId:b.facturaId,fecha:b.fecha,monto:b.monto,clave:b.clave});return NextResponse.json(r,{status:r.repetido?200:201,headers});}
  if(b.accion==='devolver'){const r=await devolverAnticipoCxpLab(g.empresa.id,a.entidadId,actor,{anticipoId:b.anticipoId,cuentaBancariaId:b.cuentaBancariaId,fecha:b.fecha,monto:b.monto,referencia:b.referencia,clave:b.clave});return NextResponse.json(r,{status:r.repetido?200:201,headers});}
  if(b.accion!==undefined)return NextResponse.json({error:'Acción inválida.'},{status:400,headers});
  const r=await registrarAnticipoCxpLab(g.empresa.id,a.entidadId,actor,{proveedorId:b.proveedorId,fecha:b.fecha,monto:b.monto,moneda:b.moneda,referencia:b.referencia,clave:b.clave});
  return NextResponse.json(r,{status:r.repetido?200:201,headers});
 }catch(e){return error(e);}
}
async function PATCH_b10(req:Request,ctx:{params:Promise<{slug:string}>}) {
 const slug=(await ctx.params).slug,g=await requireTenantCxp(slug,'cxp_pagos','editar');if(g.error)return g.error;
 const rev=await requireTenantCxp(slug,'cxp_reversar_pago','editar');if(rev.error)return rev.error;
 try {const a=ambitoDesdeRequest(req,g.session),b=await req.json(),actor={id:g.session.id,username:g.session.username};
  if(b?.accion==='devolucion')return NextResponse.json(await reversarDevolucionCxpLab(g.empresa.id,a.entidadId,actor,b?.id,b?.motivo),{headers});
  if(b?.accion!==undefined)return NextResponse.json({error:'Acción inválida.'},{status:400,headers});
  return NextResponse.json(await reversarAplicacionCxpLab(g.empresa.id,a.entidadId,actor,b?.id,b?.motivo),{headers});
 }catch(e){return error(e);}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
