import {aplicacionesMigradasPor} from './anticipos-migrados-saldo-lab';
import {prepararDesembolsoOrigenTx} from '@/lib/tesoreria/desembolsos-origen';
import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import type {ResultSetHeader,RowDataPacket} from 'mysql2/promise';
import {bloquearAmbito} from '../ambito';
import {exigirLab} from '../reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro,type ActorCobro} from '@/lib/facturacion/cobros';

type Reserva={anticipoId:number;fecha:string;monto:string;referencia:string;cuentaBancariaId:number;clave:string};
const idValido=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;

/** Reserva sintética aislada. No prepara desembolso ni acredita una salida de dinero. */
export async function reservarDevolucionLab(actor:ActorCobro,entidad:number,e:Reserva, preparacion?:{beneficiarioNombre:string}){
 const fecha=new Date(`${e.fecha}T00:00:00Z`),referencia=typeof e.referencia==='string'?e.referencia.replace(/\s+/g,' ').trim():'';
 if(!idValido(entidad)||!idValido(e.anticipoId)||!idValido(e.cuentaBancariaId)||typeof e.fecha!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)||!Number.isFinite(fecha.getTime())||fecha.toISOString().slice(0,10)!==e.fecha||typeof e.monto!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto)||new Decimal(e.monto).lte(0)||!referencia||referencia.length>120||typeof e.clave!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Reserva inválida.',400,'DATOS_INVALIDOS');
 const monto=new Decimal(e.monto).toFixed(2),huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,e.anticipoId,e.fecha,monto,referencia,e.cuentaBancariaId])).digest('hex');
 return transaccionCobro(async c=>{
  await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);await exigirAccesoTx(c,actor,entidad,true);
  const [anticipos]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,monto,moneda,huella,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);
  const a=anticipos[0];if(!a)throw new ErrorCobro('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
  if(!String(a.huella).startsWith('G'))throw new ErrorCobro('El anticipo no tiene ingreso acreditado.',409,'ANTICIPO_NO_ACREDITADO');
  if(String(a.huella).startsWith('G')){const [ingresos]=await c.query<RowDataPacket[]>("SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=? AND estado='REGISTRADO' FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);if(ingresos.length!==1)throw new ErrorCobro('Ingreso del anticipo no disponible.',409,'INGRESO_NO_DISPONIBLE');}
  if(!['GTQ','USD'].includes(a.moneda)||e.fecha<String(a.fecha))throw new ErrorCobro('Moneda o fecha no acreditada.',409,'DATOS_INVALIDOS');
  const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[actor.empresaId,entidad,e.clave]);
  const preparar=async(id:number)=>preparacion?prepararDesembolsoOrigenTx(c,{empresaId:actor.empresaId,entidadId:entidad},{id:actor.usuarioId},{origenTipo:'CXC_DEVOLUCION_ANTICIPO',origenId:id,cuentaBancariaId:e.cuentaBancariaId,fecha:e.fecha,monto,moneda:a.moneda,referencia,beneficiarioRef:Number(a.cliente_id),beneficiarioNombre:preparacion.beneficiarioNombre,concepto:'Devolucion de anticipo de cliente (laboratorio)'}):null;
  if(previos.length){if(previos[0].huella!==huella)throw new ErrorCobro('Clave utilizada con otros datos.',409,'CLAVE_REUTILIZADA');const desembolso=await preparar(Number(previos[0].id));return {id:Number(previos[0].id),repetida:true,desembolso};}
  const [usados]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL",[actor.empresaId,entidad,e.anticipoId]);
  const [reservas]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')",[actor.empresaId,entidad,e.anticipoId]);
  const migrado=(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',[e.anticipoId])).get(e.anticipoId)??new Decimal(0);
  const disponible=new Decimal(String(a.monto)).minus(String(usados[0].total)).minus(migrado).minus(String(reservas[0].total));
  if(new Decimal(monto).gt(disponible))throw new ErrorCobro('El monto supera el disponible.',409,'SOBREAPLICACION');
  const [r]=await c.execute<ResultSetHeader>(`INSERT INTO fact_anticipo_devolucion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,fecha,monto,moneda,referencia,cuenta_bancaria_id,clave,huella,disponible_previo,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,[actor.empresaId,entidad,a.cliente_id,e.anticipoId,e.fecha,monto,a.moneda,referencia,e.cuentaBancariaId,e.clave,huella,disponible.toFixed(2),actor.usuarioId]);
  await c.execute("INSERT INTO fact_anticipo_devolucion_historial_lab(empresa_id,entidad_id,devolucion_id,version,estado,usuario_id) VALUES(?,?,?,1,'RESERVADA',?)",[actor.empresaId,entidad,r.insertId,actor.usuarioId]);
  const desembolso=await preparar(Number(r.insertId));
  return {id:Number(r.insertId),repetida:false,desembolso};
 });
}

/** Cancela solo una reserva no emitida; todavía no existe un puerto de desembolso conectado. */
export async function cancelarReservaDevolucionLab(actor:ActorCobro,entidad:number,id:number,motivo:string){
 if(!idValido(entidad)||!idValido(id)||typeof motivo!=='string'||motivo.trim().length<5||motivo.trim().length>500)throw new ErrorCobro('Cancelación inválida.',400,'DATOS_INVALIDOS');
 const razon=motivo.trim();
 return transaccionCobro(async c=>{
  await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');
  const [ref]=await c.query<RowDataPacket[]>('SELECT anticipo_id FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.empresaId,entidad,id]);
  if(!ref.length)throw new ErrorCobro('Reserva no disponible.',404,'NO_ENCONTRADA');
  await c.query('SELECT id FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,ref[0].anticipo_id]);
  const [rows]=await c.query<RowDataPacket[]>('SELECT estado,version FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,id]);
  if(rows[0].estado==='CANCELADA'){
   const [historial]=await c.query<RowDataPacket[]>("SELECT usuario_id,motivo FROM fact_anticipo_devolucion_historial_lab WHERE empresa_id=? AND entidad_id=? AND devolucion_id=? AND version=? AND estado='CANCELADA' FOR UPDATE",[actor.empresaId,entidad,id,rows[0].version]);
   if(historial.length&&Number(historial[0].usuario_id)===actor.usuarioId&&historial[0].motivo===razon)return {id,estado:'CANCELADA' as const,repetida:true};
  }
  if(rows[0].estado!=='RESERVADA')throw new ErrorCobro('La reserva no se puede cancelar.',409,'TRANSICION_INVALIDA');
  const [tablas]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='tes_desembolso_origen_lab'");
  if(Number(tablas[0].n)){const [vinculos]=await c.query<RowDataPacket[]>("SELECT desembolso_id FROM tes_desembolso_origen_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_DEVOLUCION_ANTICIPO' AND origen_id=?",[actor.empresaId,entidad,id]);if(vinculos.length)throw new ErrorCobro('La reserva vinculada debe cancelarse con Tesoreria.',409,'DESEMBOLSO_VINCULADO');}
  const version=Number(rows[0].version)+1;
  await c.execute("UPDATE fact_anticipo_devolucion_lab SET estado='CANCELADA',version=? WHERE empresa_id=? AND entidad_id=? AND id=?",[version,actor.empresaId,entidad,id]);
  await c.execute("INSERT INTO fact_anticipo_devolucion_historial_lab(empresa_id,entidad_id,devolucion_id,version,estado,usuario_id,motivo) VALUES(?,?,?,?,'CANCELADA',?,?)",[actor.empresaId,entidad,id,version,actor.usuarioId,razon]);
  return {id,estado:'CANCELADA' as const,repetida:false};
 });
}
