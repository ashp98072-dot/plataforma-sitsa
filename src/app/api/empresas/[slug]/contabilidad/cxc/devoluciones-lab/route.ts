import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import type {RowDataPacket} from 'mysql2/promise';
import {requireTenantCxc} from '@/lib/tenant';
import {ambitoDesdeRequest,bloquearAmbito,errorAmbito} from '@/lib/contabilidad/ambito';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro} from '@/lib/facturacion/cobros';
import {ErrorTes} from '@/lib/tesoreria/errores';
import {reservarDevolucionLab} from '@/lib/contabilidad/cxc/devolucion-reserva-lab';
import {anularDevolucionLab,autorizarDevolucionLab,emitirDevolucionLab,sincronizarDevolucionLab,sincronizarPendientesDevolucionesLab} from '@/lib/contabilidad/cxc/devolucion-integrada-lab';
const headers={'Cache-Control':'private, no-store'};
function error(e:unknown){if(e instanceof ErrorCobro||e instanceof ErrorTes)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo procesar la devolucion.'},{status:500,headers});}
type Contexto={params:Promise<{slug:string}>};
async function GET_b10(req:Request,ctx:Contexto){
 const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  const datos=await transaccionCobro(async c=>{await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},false);await exigirAccesoTx(c,actor,entidad,false);
   const [filas]=await c.query<RowDataPacket[]>(`SELECT d.id,d.anticipo_id,d.cliente_id,DATE_FORMAT(d.fecha,'%Y-%m-%d') fecha,CAST(d.monto AS CHAR) monto,d.moneda,d.referencia,d.estado,d.version,o.desembolso_id,t.estado estado_desembolso,t.version version_desembolso FROM fact_anticipo_devolucion_lab d LEFT JOIN tes_desembolso_origen_lab o ON o.empresa_id=d.empresa_id AND o.entidad_id=d.entidad_id AND o.origen_tipo='CXC_DEVOLUCION_ANTICIPO' AND o.origen_id=d.id LEFT JOIN tes_desembolsos t ON t.empresa_id=o.empresa_id AND t.entidad_id=o.entidad_id AND t.id=o.desembolso_id WHERE d.empresa_id=? AND d.entidad_id=? ORDER BY d.id DESC LIMIT 100`,[actor.empresaId,entidad]);
   const ids=filas.map(f=>Number(f.id));const [historial]=ids.length?await c.query<RowDataPacket[]>(`SELECT h.devolucion_id,h.version,h.estado,h.usuario_id,COALESCE(NULLIF(u.nombre,''),u.username) usuario_nombre,h.motivo,DATE_FORMAT(h.creado_en,'%Y-%m-%d %H:%i:%s') fecha FROM fact_anticipo_devolucion_historial_lab h LEFT JOIN usuarios u ON u.id=h.usuario_id WHERE h.empresa_id=? AND h.entidad_id=? AND h.devolucion_id IN (${ids.map(()=>'?').join(',')}) ORDER BY h.devolucion_id,h.version`,[actor.empresaId,entidad,...ids]):[[]];return {devoluciones:filas,historial,limitacion:'Se muestran las 100 devoluciones mas recientes.'};});
  return NextResponse.json(datos,{headers});
 }catch(e){return error(e);}
}
async function POST_b10(req:Request,ctx:Contexto){
 const slug=(await ctx.params).slug,g=await requireTenantCxc(slug,'cxc_cobros','editar');if(g.error)return g.error;
 try{const entidad=ambitoDesdeRequest(req,g.session).entidadId,b=await req.json(),actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
  if(!b||typeof b!=='object'||Array.isArray(b))throw new ErrorCobro('Solicitud invalida.',400,'DATOS_INVALIDOS');
  if(b.accion==='reservar'){if(typeof b.beneficiarioNombre!=='string'||!b.beneficiarioNombre.trim())throw new ErrorCobro('Beneficiario requerido.',400,'DATOS_INVALIDOS');const r=await reservarDevolucionLab(actor,entidad,{anticipoId:b.anticipoId,fecha:b.fecha,monto:b.monto,referencia:b.referencia,cuentaBancariaId:b.cuentaBancariaId,clave:b.clave},{beneficiarioNombre:b.beneficiarioNombre});return NextResponse.json(r,{status:r.repetida?200:201,headers});}
  if(b.accion==='autorizar')return NextResponse.json(await autorizarDevolucionLab(actor,entidad,b.id),{headers});
  if(b.accion==='emitir')return NextResponse.json(await emitirDevolucionLab(actor,entidad,b.id),{headers});
  if(b.accion==='sincronizar_pendientes')return NextResponse.json(await sincronizarPendientesDevolucionesLab(actor,entidad),{headers});
  if(b.accion==='sincronizar')return NextResponse.json(await sincronizarDevolucionLab(actor,entidad,b.id),{headers});
  if(b.accion==='anular'){const permiso=await requireTenantCxc(slug,'cxc_anular_cobro','editar');if(permiso.error)return permiso.error;return NextResponse.json(await anularDevolucionLab(actor,entidad,b.id,b.motivo),{headers});}
  throw new ErrorCobro('Accion invalida.',400,'DATOS_INVALIDOS');
 }catch(e){return error(e);}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
