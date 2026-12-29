import { protegerSaturacion } from "@/lib/saturacion-http";
import {requireTenantCxc} from '@/lib/tenant';
import {ambitoDesdeRequest} from '@/lib/contabilidad/ambito';
import {cuerpo,json,manejarError} from '@/lib/contabilidad/http-comun';
import {crearPoliticaCreditoLab,listarPoliticasCreditoLab,transicionarPoliticaCreditoLab,consultarExposicionCreditoLab} from '@/lib/contabilidad/cxc/limite-credito-lab';
type Contexto={params:Promise<{slug:string}>};
async function GET_b10(req:Request,ctx:Contexto){const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver');if(g.error)return g.error;try{const p=new URL(req.url).searchParams,a=ambitoDesdeRequest(req,g.session);if(p.get('exposicion')==='1')return json(await consultarExposicionCreditoLab(g.empresa.id,a,p.get('clienteId'),p.get('moneda')));return json(await listarPoliticasCreditoLab(g.empresa.id,a,p.get('clienteId')));}catch(e){return manejarError(e,'cxc-limites');}}
async function POST_b10(req:Request,ctx:Contexto){const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;try{const d=await cuerpo(req),a=ambitoDesdeRequest(req,g.session);if(d.operacion==='crear')return json(await crearPoliticaCreditoLab(g.empresa.id,a,{clienteId:d.clienteId,moneda:d.moneda,limite:d.limite,accion:d.accion}),201);if(d.operacion==='solicitar'||d.operacion==='aprobar'||d.operacion==='revocar')return json(await transicionarPoliticaCreditoLab(g.empresa.id,a,d.id,d.operacion));return json({error:'Operación inválida.'},400);}catch(e){return manejarError(e,'cxc-limites');}}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
