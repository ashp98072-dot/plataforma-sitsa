import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {bloquearAmbito} from '../ambito';
import {exigirLab} from '../reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro,type ActorCobro} from '@/lib/facturacion/cobros';
import {sincronizarDevolucionesPendientesTx} from '@/lib/tesoreria/propagacion-origen-devolucion';
import {anularDesembolsoOrigenTx,autorizarDesembolsoOrigenTx,consultarDesembolsoOrigenTx,emitirDesembolsoOrigenTx} from '@/lib/tesoreria/desembolsos-origen';

const tipo='CXC_DEVOLUCION_ANTICIPO';
type Accion='autorizar'|'emitir'|'sincronizar'|'anular';
async function contexto(c:PoolConnection,actor:ActorCobro,entidad:number,id:number,accion:Accion){
 if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(entidad)||entidad<=0)throw new ErrorCobro('Identificador invalido.',400,'DATOS_INVALIDOS');
 await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
 await exigirAccesoTx(c,actor,entidad,true,accion==='anular'?'cxc_anular_cobro':'cxc_cobros');
 const params=[actor.empresaId,entidad,id];
 const [refs]=await c.query<RowDataPacket[]>('SELECT anticipo_id FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',params);
 if(!refs.length)throw new ErrorCobro('Devolucion no disponible.',404,'NO_ENCONTRADA');
 await c.query('SELECT id FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,refs[0].anticipo_id]);
 const [r]=await c.query<RowDataPacket[]>('SELECT estado,version,creado_por FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',params);
 const a={empresaId:actor.empresaId,entidadId:entidad},d={origenTipo:tipo,origenId:id},tesActor={id:actor.usuarioId};
 const desembolso=await consultarDesembolsoOrigenTx(c,a,d);
 if(!desembolso)throw new ErrorCobro('Falta el desembolso vinculado.',409,'DESEMBOLSO_NO_ACREDITADO');
 return {r:r[0],a,d,tesActor,desembolso};
}
async function actualizar(c:PoolConnection,actor:ActorCobro,entidad:number,id:number,_previo:RowDataPacket,estado:string,motivo?:string){
 // La sincronización automática de Tesorería pudo adelantar el estado dentro de esta misma transacción: se re-lee la fila bloqueada (idempotente, sin duplicar historial).
 const [vig]=await c.query<RowDataPacket[]>('SELECT estado,version FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,id]);const actual=vig[0];
 if(actual.estado===estado)return false;
 const version=Number(actual.version)+1;
 await c.execute('UPDATE fact_anticipo_devolucion_lab SET estado=?,version=? WHERE empresa_id=? AND entidad_id=? AND id=?',[estado,version,actor.empresaId,entidad,id]);
 await c.execute('INSERT INTO fact_anticipo_devolucion_historial_lab(empresa_id,entidad_id,devolucion_id,version,estado,usuario_id,motivo) VALUES(?,?,?,?,?,?,?)',[actor.empresaId,entidad,id,version,estado,actor.usuarioId,motivo??null]);return true;
}
export async function autorizarDevolucionLab(actor:ActorCobro,entidad:number,id:number){return transaccionCobro(async c=>{
 const x=await contexto(c,actor,entidad,id,'autorizar');
 if(x.r.estado!=='RESERVADA')throw new ErrorCobro('Transicion invalida.',409,'TRANSICION_INVALIDA');
 if(Number(x.r.creado_por)===actor.usuarioId)throw new ErrorCobro('El preparador no puede autorizar.',403,'SEGREGACION_FUNCIONES');
 return autorizarDesembolsoOrigenTx(c,x.a,x.tesActor,{...x.d,version:x.desembolso.version});
},3);}
export async function emitirDevolucionLab(actor:ActorCobro,entidad:number,id:number){return transaccionCobro(async c=>{
 const x=await contexto(c,actor,entidad,id,'emitir');
 if(!['RESERVADA','EMITIDA','LIQUIDADA'].includes(x.r.estado))throw new ErrorCobro('Transicion invalida.',409,'TRANSICION_INVALIDA');
 const resultado=await emitirDesembolsoOrigenTx(c,x.a,x.tesActor,{...x.d,version:x.desembolso.version});
 if(!resultado.emision||!['EMITIDO','LIQUIDADO'].includes(resultado.estado))throw new ErrorCobro('Falta evidencia contable de la emision.',409,'EMISION_NO_ACREDITADA');
 if(x.r.estado==='RESERVADA')await actualizar(c,actor,entidad,id,x.r,'EMITIDA');
 return resultado;
},3);}
export async function sincronizarDevolucionLab(actor:ActorCobro,entidad:number,id:number){return transaccionCobro(async c=>{
 const x=await contexto(c,actor,entidad,id,'sincronizar');
 if(!x.desembolso.emision)throw new ErrorCobro('Falta evidencia de emision.',409,'EMISION_NO_ACREDITADA');
 let siguiente:string;
 if(x.desembolso.estado==='LIQUIDADO'&&x.desembolso.liquidacion)siguiente='LIQUIDADA';
 else if(x.desembolso.estado==='EMITIDO'&&!x.desembolso.liquidacion)siguiente='EMITIDA';
 else throw new ErrorCobro('No hay evidencia bancaria para sincronizar.',409,'ESTADO_NO_ACREDITADO');
 if(!['EMITIDA','LIQUIDADA'].includes(x.r.estado))throw new ErrorCobro('Transicion invalida.',409,'TRANSICION_INVALIDA');
 const cambio=await actualizar(c,actor,entidad,id,x.r,siguiente);return {estado:siguiente,repetida:!cambio,desembolso:x.desembolso};
},3);}
export async function anularDevolucionLab(actor:ActorCobro,entidad:number,id:number,motivo:string){
 if(typeof motivo!=='string'||motivo.trim().length<5||motivo.trim().length>500)throw new ErrorCobro('Motivo invalido.',400,'DATOS_INVALIDOS');
 return transaccionCobro(async c=>{
  const x=await contexto(c,actor,entidad,id,'anular');
  if(x.r.estado==='LIQUIDADA'||x.desembolso.estado==='LIQUIDADO'||x.desembolso.liquidacion)throw new ErrorCobro('Primero debe desconciliarse y sincronizarse.',409,'DEVOLUCION_CONCILIADA');
  if(!['RESERVADA','EMITIDA','REVERTIDA','CANCELADA'].includes(x.r.estado))throw new ErrorCobro('Transicion invalida.',409,'TRANSICION_INVALIDA');
  if(['REVERTIDA','CANCELADA'].includes(x.r.estado)){
   const [historial]=await c.query<RowDataPacket[]>("SELECT usuario_id,motivo FROM fact_anticipo_devolucion_historial_lab WHERE empresa_id=? AND entidad_id=? AND devolucion_id=? AND version=?",[actor.empresaId,entidad,id,x.r.version]);
   if(x.desembolso.estado!=='ANULADO'||!historial.length||Number(historial[0].usuario_id)!==actor.usuarioId||historial[0].motivo!==motivo.trim())throw new ErrorCobro('Reintento incompatible con el historial.',409,'IDEMPOTENCIA_CONFLICTO');
   return {estado:String(x.r.estado),repetida:true,desembolso:x.desembolso};
  }
  if((x.r.estado==='RESERVADA'&&!['BORRADOR','SOLICITADO','AUTORIZADO'].includes(x.desembolso.estado))||(x.r.estado==='EMITIDA'&&x.desembolso.estado!=='EMITIDO'))throw new ErrorCobro('Estados de cartera y Tesoreria incompatibles.',409,'ESTADO_NO_ACREDITADO');
  const resultado=await anularDesembolsoOrigenTx(c,x.a,x.tesActor,{...x.d,version:x.desembolso.version,motivo:motivo.trim()});
  if(resultado.estado!=='ANULADO'||(x.r.estado==='EMITIDA'&&!resultado.reverso))throw new ErrorCobro('Falta evidencia de anulacion.',409,'REVERSO_NO_ACREDITADO');
  const estado=x.r.estado==='RESERVADA'?'CANCELADA':x.r.estado==='EMITIDA'?'REVERTIDA':String(x.r.estado);
  const cambio=await actualizar(c,actor,entidad,id,x.r,estado,motivo.trim());return {estado,repetida:!cambio,desembolso:resultado};
 },3);
}

/** Pone al día (solo desde POST) las devoluciones cuyo desembolso ya cambió en Tesorería antes de existir la propagación automática. Idempotente; no crea asientos ni movimientos. */
export async function sincronizarPendientesDevolucionesLab(actor:ActorCobro,entidad:number){return transaccionCobro(async c=>{
 if(!Number.isSafeInteger(entidad)||entidad<=0)throw new ErrorCobro('Identificador invalido.',400,'DATOS_INVALIDOS');
 await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
 await exigirAccesoTx(c,actor,entidad,true,'cxc_cobros');
 const cambios=await sincronizarDevolucionesPendientesTx(c,{empresaId:actor.empresaId,entidadId:entidad},actor.usuarioId);
 return {cambios};
},3);}
