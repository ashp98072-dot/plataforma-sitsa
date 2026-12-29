import { protegerSaturacion } from "@/lib/saturacion-http";
import { z } from 'zod';
import { requireTenantCxp } from '@/lib/tenant';
import { ambitoDesdeRequest } from '@/lib/contabilidad/ambito';
import { cuerpo, json, manejarError } from '@/lib/contabilidad/http-comun';
import { ErrorCobro } from '@/lib/facturacion/cobros';
import { ErrorCxp } from '@/lib/contabilidad/cxp/errores';
import { autorizarCompensacionCxcLab, revocarAutorizacionCompensacionCxcLab } from '@/lib/contabilidad/cxc/compensaciones-integradas-lab';

/** Autorizaciones independientes de compensaciones: la persona autorizadora es SIEMPRE la sesión autenticada (nunca un identificador del cuerpo). */
type Contexto={params:Promise<{slug:string}>};
const id=z.number().int().positive().max(2147483647);
const fecha=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monto=z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const aplicaciones=z.array(z.object({facturaId:id,monto}).strict()).min(1).max(50);
const alta=z.discriminatedUnion('operacion',[
 z.object({operacion:z.literal('APLICAR'),proveedorId:id,clienteId:id,fecha,aplicacionesCxp:aplicaciones,aplicacionesCxc:aplicaciones}).strict(),
 z.object({operacion:z.literal('REVERTIR'),compensacionId:id,fecha,motivo:z.string().trim().min(3).max(300)}).strict(),
]);
const revocacion=z.object({id}).strict();
function error(e:unknown){if(e instanceof ErrorCobro||e instanceof ErrorCxp)return json({error:e.message,codigo:e.codigo},e.status);return manejarError(e,'cxc-compensaciones-autorizaciones');}
async function POST_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxp((await ctx.params).slug,'cxp_pagos','editar');if(g.error)return g.error;
 try {const entrada=alta.safeParse(await cuerpo(req));if(!entrada.success)return json({error:'Datos invalidos.',codigo:'DATOS_INVALIDOS'},400);
  const entidad=ambitoDesdeRequest(req,g.session).entidadId,autorizador={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  const r=await autorizarCompensacionCxcLab(autorizador,entidad,entrada.data);return json(r,r.repetido?200:201);
 }catch(e){return error(e);}
}
async function DELETE_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxp((await ctx.params).slug,'cxp_pagos','editar');if(g.error)return g.error;
 try {const entrada=revocacion.safeParse(await cuerpo(req));if(!entrada.success)return json({error:'Datos invalidos.',codigo:'DATOS_INVALIDOS'},400);
  const entidad=ambitoDesdeRequest(req,g.session).entidadId;
  return json(await revocarAutorizacionCompensacionCxcLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},entidad,entrada.data.id));
 }catch(e){return error(e);}
}

export const POST = protegerSaturacion(POST_b10);
export const DELETE = protegerSaturacion(DELETE_b10);
