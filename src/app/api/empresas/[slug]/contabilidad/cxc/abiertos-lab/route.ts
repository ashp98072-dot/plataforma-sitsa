import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import {requireTenantCxc} from '@/lib/tenant';
import {ambitoDesdeRequest,bloquearAmbito,errorAmbito} from '@/lib/contabilidad/ambito';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exigirAccesoTx,listarAnticiposLab} from '@/lib/facturacion/anticipos-lab';
import type {RowDataPacket} from 'mysql2/promise';
import {ErrorCobro,transaccionCobro} from '@/lib/facturacion/cobros';
import {ErrorTes} from '@/lib/tesoreria/errores';
import {consultarCxcAbiertosTx} from '@/lib/contabilidad/cxc/abiertos-neutros-lab';
import {cobrarAbiertoLab,reversarCobroAbiertoLab} from '@/lib/contabilidad/cxc/cobros-abiertos-lab';
import {aplicarAnticipoAbiertoLab,reversarAnticipoAbiertoLab} from '@/lib/contabilidad/cxc/anticipos-abiertos-lab';
const headers={'Cache-Control':'private, no-store'};
function error(e:unknown){if(e instanceof ErrorCobro||e instanceof ErrorTes)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo procesar la cartera migrada.'},{status:500,headers});}
type Contexto={params:Promise<{slug:string}>};
async function GET_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,p=new URL(req.url).searchParams,corte=p.get('corte')??'',cliente=p.get('clienteId'),clienteId=cliente===null?undefined:Number(cliente);
  if(p.get('buscar')!==null){   // UAT-03 P1-01: buscador de clientes por nombre, razón social, NIT o código (acotado a la empresa de la sesión; el personal administrativo no maneja identificadores)
   const permiso=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(permiso.error)return permiso.error;
   const texto=(p.get('buscar')??'').trim().slice(0,80);if(texto.length<2)throw new ErrorCobro('Escribe al menos 2 caracteres para buscar.',400,'DATOS_INVALIDOS');
   const like='%'+texto.replace(/[\\%_]/g,m=>'\\'+m)+'%';
   const clientes=await transaccionCobro(async c=>{const [r]=await c.query<RowDataPacket[]>("SELECT id,codigo,nombre,nit FROM clientes WHERE empresa_id=? AND estado='Activo' AND (nombre LIKE ? OR razon_social LIKE ? OR nit LIKE ? OR codigo LIKE ?) ORDER BY nombre,id LIMIT 15",[g.empresa.id,like,like,like,like]);return r.map(x=>({id:Number(x.id),codigo:x.codigo??null,nombre:String(x.nombre),nit:x.nit??null}));});
   return NextResponse.json({clientes},{headers});
  }
  if(p.get('opciones')==='1'){
   const permiso=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(permiso.error)return permiso.error;
   if(!Number.isSafeInteger(clienteId)||!clienteId||clienteId<1||clienteId>2147483647)throw new ErrorCobro('Cliente invalido.',400,'DATOS_INVALIDOS');
   const actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
   const cuentas=await transaccionCobro(async c=>{await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},false);await exigirAccesoTx(c,actor,entidad,false);const [r]=await c.query<RowDataPacket[]>("SELECT id,banco,alias,moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND activa=1 ORDER BY banco,alias,id",[actor.empresaId,entidad]);return r;});
   const anticipos=(await listarAnticiposLab(actor,entidad)).filter(a=>a.clienteId===clienteId&&Number(a.disponible)>0);
   return NextResponse.json({cuentas,anticipos,limitacion:'La lista de anticipos muestra hasta los 100 mas recientes.'},{headers});
  }
  const datos=await transaccionCobro(c=>consultarCxcAbiertosTx(c,g.empresa.id,{entidadId:entidad,usuarioId:g.session.id,admin:false},corte,clienteId));return NextResponse.json(datos,{headers});
 }catch(e){return error(e);}
}
async function POST_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,b=await req.json(),actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  if(!b||typeof b!=='object'||Array.isArray(b))throw new ErrorCobro('Solicitud invalida.',400,'DATOS_INVALIDOS');
  if(b.accion==='cobrar'){const r=await cobrarAbiertoLab(actor,entidad,{abiertoId:b.abiertoId,fecha:b.fecha,monto:b.monto,referencia:b.referencia,cuentaBancariaId:b.cuentaBancariaId,clave:b.clave});return NextResponse.json(r,{status:r.repetido?200:201,headers});}
  if(b.accion==='aplicar_anticipo'){const r=await aplicarAnticipoAbiertoLab(actor,entidad,{abiertoId:b.abiertoId,anticipoId:b.anticipoId,fecha:b.fecha,monto:b.monto,clave:b.clave});return NextResponse.json(r,{status:r.repetida?200:201,headers});}
  throw new ErrorCobro('Accion invalida.',400,'DATOS_INVALIDOS');
 }catch(e){return error(e);}
}
async function PATCH_b10(req:Request,ctx:Contexto){
 const slug=(await ctx.params).slug,g=await requireTenantCxc(slug,'cxc_cobros','editar');if(g.error)return g.error;
 const rev=await requireTenantCxc(slug,'cxc_anular_cobro','editar');if(rev.error)return rev.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,b=await req.json(),actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  if(b?.accion==='reversar_cobro')return NextResponse.json(await reversarCobroAbiertoLab(actor,entidad,b.id,b.motivo),{headers});
  if(b?.accion==='reversar_anticipo')return NextResponse.json(await reversarAnticipoAbiertoLab(actor,entidad,b.id,b.motivo),{headers});
  throw new ErrorCobro('Accion invalida.',400,'DATOS_INVALIDOS');
 }catch(e){return error(e);}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
