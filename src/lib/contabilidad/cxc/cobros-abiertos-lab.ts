import {aplicacionesMigradasPor} from './anticipos-migrados-saldo-lab';
﻿import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import type {PoolConnection,ResultSetHeader,RowDataPacket} from 'mysql2/promise';
import {bloquearAmbito} from '@/lib/contabilidad/ambito';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro,type ActorCobro} from '@/lib/facturacion/cobros';
import {registrarIngresoTx,reversarIngresoTx} from '@/lib/tesoreria/ingresos';
import {registrarAuditoriaTx} from '@/lib/auditoria';

type Entrada={abiertoId:number;fecha:string;monto:string;referencia:string;cuentaBancariaId:number;clave:string};
const id=(x:number)=>Number.isSafeInteger(x)&&x>0&&x<=2147483647;
async function acceso(c:PoolConnection,actor:ActorCobro,entidad:number,anular=false){
 await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);await exigirAccesoTx(c,actor,entidad,true,anular?'cxc_anular_cobro':'cxc_cobros');
}
export async function cobrarAbiertoLab(actor:ActorCobro,entidad:number,e:Entrada){
 const fecha=new Date(`${e.fecha}T00:00:00Z`),referencia=typeof e.referencia==='string'?e.referencia.replace(/\s+/g,' ').trim():'';
 if(!id(entidad)||!id(e.abiertoId)||!id(e.cuentaBancariaId)||typeof e.fecha!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)||!Number.isFinite(fecha.getTime())||fecha.toISOString().slice(0,10)!==e.fecha||typeof e.monto!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto)||new Decimal(e.monto).lte(0)||!referencia||referencia.length>120||typeof e.clave!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Cobro invalido.',400,'DATOS_INVALIDOS');
 const monto=new Decimal(e.monto).toFixed(2),huella='G'+createHash('sha256').update(JSON.stringify(['MIGRADO',actor.empresaId,entidad,e.abiertoId,e.fecha,monto,referencia,e.cuentaBancariaId])).digest('hex').slice(0,63);
 return transaccionCobro(async c=>{
  await acceso(c,actor,entidad);
  const [docs]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,moneda,saldo,estado,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,e.abiertoId]);
  const doc=docs[0];if(!doc||doc.estado!=='VIGENTE')throw new ErrorCobro('Documento no disponible.',404,'NO_ENCONTRADO');
  if(doc.moneda!=='GTQ')throw new ErrorCobro('La liquidacion de documentos migrados en moneda extranjera aun no esta habilitada.',409,'MONEDA_NO_SOPORTADA');
  if(e.fecha<String(doc.fecha))throw new ErrorCobro('Fecha anterior al documento.',409,'FECHA_INVALIDA');
  const [previo]=await c.query<RowDataPacket[]>('SELECT id,huella,estado FROM fact_cobros WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia=? FOR UPDATE',[actor.empresaId,entidad,e.clave]);
  if(previo.length){if(previo[0].huella!==huella)throw new ErrorCobro('Clave utilizada con otros datos.',409,'CLAVE_REUTILIZADA');return {id:Number(previo[0].id),repetido:true,estado:String(previo[0].estado)};}
  const [aplicado]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(a.monto),0) total FROM cxc_abierto_cobro_lab a JOIN fact_cobros b ON b.empresa_id=a.empresa_id AND b.entidad_id=a.entidad_id AND b.id=a.cobro_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.abierto_id=? AND b.estado='VIGENTE'",[actor.empresaId,entidad,e.abiertoId]);
  const anticipo=(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'abierto_id',[e.abiertoId])).get(e.abiertoId)??new Decimal(0);
  const saldo=new Decimal(String(doc.saldo)).minus(String(aplicado[0].total)).minus(anticipo);if(new Decimal(monto).gt(saldo))throw new ErrorCobro('El cobro supera el saldo.',409,'SOBREAPLICACION');
  const [r]=await c.execute<ResultSetHeader>("INSERT INTO fact_cobros(empresa_id,entidad_id,cliente_id,moneda,fecha_cobro,monto_total,medio_pago,referencia,observaciones,clave_idempotencia,huella,creado_por) VALUES(?,?,?,?,?,?,'BANCO',?,'Documento historico migrado',?,?,?)",[actor.empresaId,entidad,doc.cliente_id,doc.moneda,e.fecha,monto,referencia,e.clave,huella,actor.usuarioId]);
  const cobroId=Number(r.insertId);
  await c.execute('INSERT INTO cxc_abierto_cobro_lab(empresa_id,entidad_id,abierto_id,cobro_id,monto) VALUES(?,?,?,?,?)',[actor.empresaId,entidad,e.abiertoId,cobroId,monto]);
  const ingreso=await registrarIngresoTx(c,{empresaId:actor.empresaId,entidadId:entidad},{id:actor.usuarioId},{origenTipo:'CXC_COBRO',origenId:cobroId,cuentaBancariaId:e.cuentaBancariaId,fecha:e.fecha,moneda:String(doc.moneda),monto,referencia});
  if(!ingreso.contabilizacion)throw new ErrorCobro('Falta contabilizacion.',409,'REGLA_CONTABLE_REQUERIDA');
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_cobrar_abierto_lab',detalle:JSON.stringify({entidadId:entidad,abiertoId:e.abiertoId,cobroId,monto,ingresoId:ingreso.ingresoId})});
  return {id:cobroId,repetido:false,estado:'VIGENTE'};
 });
}
export async function reversarCobroAbiertoLab(actor:ActorCobro,entidad:number,cobroId:number,motivo:string){
 if(!id(entidad)||!id(cobroId)||typeof motivo!=='string'||motivo.trim().length<5||motivo.trim().length>300)throw new ErrorCobro('Reversion invalida.',400,'DATOS_INVALIDOS');
 const razon=motivo.trim();return transaccionCobro(async c=>{
  await acceso(c,actor,entidad,true);
  const [v]=await c.query<RowDataPacket[]>('SELECT abierto_id FROM cxc_abierto_cobro_lab WHERE empresa_id=? AND entidad_id=? AND cobro_id=?',[actor.empresaId,entidad,cobroId]);
  if(!v.length)throw new ErrorCobro('Cobro no disponible.',404,'NO_ENCONTRADO');
  const [doc]=await c.query<RowDataPacket[]>('SELECT estado FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,v[0].abierto_id]);if(doc.length!==1||doc[0].estado!=='VIGENTE')throw new ErrorCobro('Documento no disponible.',409,'DOCUMENTO_NO_DISPONIBLE');
  const [b]=await c.query<RowDataPacket[]>('SELECT estado,anulado_por,motivo_anulacion FROM fact_cobros WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,cobroId]);
  if(b[0].estado==='ANULADO'){if(Number(b[0].anulado_por)===actor.usuarioId&&b[0].motivo_anulacion===razon)return {id:cobroId,repetido:true};throw new ErrorCobro('Reintento incompatible.',409,'IDEMPOTENCIA_CONFLICTO');}
  const [confirmaciones]=await c.query<RowDataPacket[]>("SELECT id FROM fact_pago_confirmaciones WHERE empresa_id=? AND cobro_id=? AND estado='CONFIRMADA' FOR UPDATE",[actor.empresaId,cobroId]);
  if(confirmaciones.length)throw new ErrorCobro('El cobro tiene confirmacion bancaria activa.',409,'CONFIRMACION_ACTIVA');
  const rev=await reversarIngresoTx(c,{empresaId:actor.empresaId,entidadId:entidad},{id:actor.usuarioId},{origenTipo:'CXC_COBRO',origenId:cobroId,motivo:razon});
  if(!rev.reverso)throw new ErrorCobro('Reverso contable no acreditado.',409,'REVERSO_CONTABLE_REQUERIDO');
  await c.execute("UPDATE fact_cobros SET estado='ANULADO',anulado_por=?,anulado_en=NOW(),motivo_anulacion=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='VIGENTE'",[actor.usuarioId,razon,actor.empresaId,entidad,cobroId]);
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_reversar_cobro_abierto_lab',detalle:JSON.stringify({entidadId:entidad,cobroId,abiertoId:v[0].abierto_id,motivo:razon})});return {id:cobroId,repetido:false};
 });
}
