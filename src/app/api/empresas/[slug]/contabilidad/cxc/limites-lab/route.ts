import {requireTenantCxc} from '@/lib/tenant';
import {ambitoDesdeRequest} from '@/lib/contabilidad/ambito';
import {cuerpo,json,manejarError} from '@/lib/contabilidad/http-comun';
import {crearPoliticaCreditoLab,listarPoliticasCreditoLab,transicionarPoliticaCreditoLab} from '@/lib/contabilidad/cxc/limite-credito-lab';
type Contexto={params:Promise<{slug:string}>};
export async function GET(req:Request,ctx:Contexto){const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver');if(g.error)return g.error;try{return json({politicas:await listarPoliticasCreditoLab(g.empresa.id,ambitoDesdeRequest(req,g.session),new URL(req.url).searchParams.get('clienteId'))});}catch(e){return manejarError(e,'cxc-limites');}}
export async function POST(req:Request,ctx:Contexto){const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;try{const d=await cuerpo(req),a=ambitoDesdeRequest(req,g.session);if(d.operacion==='crear')return json(await crearPoliticaCreditoLab(g.empresa.id,a,{clienteId:d.clienteId,moneda:d.moneda,limite:d.limite,accion:d.accion}),201);if(d.operacion==='solicitar'||d.operacion==='aprobar'||d.operacion==='revocar')return json(await transicionarPoliticaCreditoLab(g.empresa.id,a,d.id,d.operacion));return json({error:'Operación inválida.'},400);}catch(e){return manejarError(e,'cxc-limites');}}
