import { protegerSaturacion } from "@/lib/saturacion-http";
import { z } from 'zod';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest } from '@/lib/contabilidad/ambito';
import { cuerpo, json, manejarError } from '@/lib/contabilidad/http-comun';
import { ErrorCobro } from '@/lib/facturacion/cobros';
import { ErrorCxp } from '@/lib/contabilidad/cxp/errores';
import { aplicarCompensacionCxcLab, reversarCompensacionCxcLab } from '@/lib/contabilidad/cxc/compensaciones-integradas-lab';

type Contexto={params:Promise<{slug:string}>};
const id=z.number().int().positive().max(2147483647);
const fecha=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monto=z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const aplicaciones=z.array(z.object({facturaId:id,monto}).strict()).min(1).max(50);
const alta=z.object({proveedorId:id,clienteId:id,fecha,clave:z.string().regex(/^[A-Za-z0-9_-]{16,80}$/),autorizacionId:id,aplicacionesCxp:aplicaciones,aplicacionesCxc:aplicaciones}).strict();
const reverso=z.object({id,fecha,motivo:z.string().trim().min(3).max(300),autorizacionId:id}).strict();
function error(e:unknown){if(e instanceof ErrorCobro||e instanceof ErrorCxp)return json({error:e.message,codigo:e.codigo},e.status);return manejarError(e,'cxc-compensaciones');}
async function POST_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;
 try {const entrada=alta.safeParse(await cuerpo(req));if(!entrada.success)return json({error:'Datos invalidos.',codigo:'DATOS_INVALIDOS'},400);
  const entidad=ambitoDesdeRequest(req,g.session).entidadId,actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  const r=await aplicarCompensacionCxcLab(actor,entidad,entrada.data);return json(r,r.repetido?200:201);
 }catch(e){return error(e);}
}
async function PATCH_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_anular_cobro','editar');if(g.error)return g.error;
 try {const entrada=reverso.safeParse(await cuerpo(req));if(!entrada.success)return json({error:'Datos invalidos.',codigo:'DATOS_INVALIDOS'},400);
  const entidad=ambitoDesdeRequest(req,g.session).entidadId,actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},v=entrada.data;
  return json(await reversarCompensacionCxcLab(actor,entidad,v.id,v.fecha,v.motivo,v.autorizacionId));
 }catch(e){return error(e);}
}

export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
