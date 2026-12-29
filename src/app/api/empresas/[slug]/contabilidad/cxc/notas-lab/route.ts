import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import type {RowDataPacket} from 'mysql2/promise';
import {requireTenantCxc} from '@/lib/tenant';
import {ambitoDesdeRequest,bloquearAmbito,errorAmbito} from '@/lib/contabilidad/ambito';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro} from '@/lib/facturacion/cobros';
import {ErrorNota} from '@/lib/facturacion/notas-fiscales-lab';
import {ErrorReglaFiscal} from '@/lib/contabilidad/reglas-fiscales-lab';
import {ErrorOperaciones} from '@/lib/contabilidad/operaciones/operaciones';
import {aplicarEfectoNotaLab} from '@/lib/contabilidad/cxc/efectos-notas-lab';
const headers={'Cache-Control':'private, no-store'};
function error(e:unknown){if(e instanceof ErrorCobro||e instanceof ErrorNota||e instanceof ErrorReglaFiscal||e instanceof ErrorOperaciones)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo procesar el efecto de la nota.'},{status:500,headers});}
type Contexto={params:Promise<{slug:string}>};
async function GET_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  const efectos=await transaccionCobro(async c=>{await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},false);await exigirAccesoTx(c,actor,entidad,false);
   const [r]=await c.query<RowDataPacket[]>("SELECT e.id,e.nota_id,e.factura_id,e.efecto,CAST(e.monto AS CHAR) monto,e.estado,n.tipo,n.moneda FROM fact_notas_efectos_lab e JOIN fact_notas_lab n ON n.empresa_id=e.empresa_id AND n.entidad_id=e.entidad_id AND n.id=e.nota_id WHERE e.empresa_id=? AND e.entidad_id=? ORDER BY e.id DESC LIMIT 100",[actor.empresaId,entidad]);return r;});
  return NextResponse.json({efectos,limitacion:'Se muestran los 100 efectos mas recientes.'},{headers});
 }catch(e){return error(e);}
}
async function POST_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,b=await req.json();if(!b||typeof b!=='object'||Array.isArray(b))throw new ErrorCobro('Solicitud invalida.',400,'DATOS_INVALIDOS');
  const r=await aplicarEfectoNotaLab(g.empresa.id,{entidadId:entidad,usuarioId:g.session.id,admin:false},b.efectoId,g.session.username,{autorizacionId:b.autorizacionId,autorizacionesAdicionales:b.autorizacionesAdicionales});return NextResponse.json(r,{status:r.repetido?200:201,headers});
 }catch(e){return error(e);}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
