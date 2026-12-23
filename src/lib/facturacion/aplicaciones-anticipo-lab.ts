import { validarFacturaLiquidable } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import {aplicacionesMigradasPor} from '@/lib/contabilidad/cxc/anticipos-migrados-saldo-lab';
import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import type {ResultSetHeader,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {registrarAuditoriaTx} from '@/lib/auditoria';
import {ErrorCobro,transaccionCobro,type ActorCobro} from './cobros';
import {exigirAccesoTx} from './anticipos-lab';
import {aplicadoAnticiposLab} from './anticipos-saldo-lab';
import {SQL_COBRADO} from './cobrado';
import {bloquearAmbito} from '@/lib/contabilidad/ambito';
import {contabilizarTx,reversarEventoTx} from '@/lib/contabilidad/motor';
import {ajustesNotasLab} from '@/lib/contabilidad/cxc/ajustes-notas-lab';
import { compensacionesVigentesTx } from '@/lib/contabilidad/cxc/compensaciones-saldo-lab';
import {existePlanCuotasTx} from '@/lib/contabilidad/cxc/cuotas-cobro-lab';

const TIPO_APLICACION='CXC_APLICACION_ANTICIPO', ORIGEN_APLICACION='CXC_ANTICIPO_APLICACION';

type Entrada={anticipoId:number;facturaId:number;fecha:string;monto:string;clave:string};
const idValido=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
export async function aplicarAnticipoLab(actor:ActorCobro,entidad:number,e:Entrada){
 const fecha=new Date(`${e.fecha}T00:00:00Z`);
 if(!idValido(entidad)||!idValido(e.anticipoId)||!idValido(e.facturaId)||typeof e.fecha!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)||!Number.isFinite(fecha.getTime())||fecha.toISOString().slice(0,10)!==e.fecha||typeof e.monto!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto)||new Decimal(e.monto).lte(0)||typeof e.clave!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Aplicación inválida.',400,'DATOS_INVALIDOS');
 const monto=new Decimal(e.monto).toFixed(2),huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,actor.usuarioId,e.anticipoId,e.facturaId,e.fecha,monto])).digest('hex');
 return transaccionCobro(async c=>{
  await exigirLab(c);
  await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
  await exigirAccesoTx(c,actor,entidad,true);
  const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[actor.empresaId,entidad,e.clave]);
  if(previos.length){if(previos[0].huella!==huella)throw new ErrorCobro('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetida:true};}
  // El ámbito serializa los escritores del mismo libro; luego anticipo y factura.
  const [as]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,monto,moneda,huella,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);
  const a=as[0];if(!a)throw new ErrorCobro('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
  const integrado=String(a.huella).startsWith('G');
  if(!integrado)throw new ErrorCobro('El anticipo no tiene ingreso acreditado.',409,'ANTICIPO_NO_ACREDITADO');
  if(integrado){const [ing]=await c.query<RowDataPacket[]>("SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=? AND estado='REGISTRADO' FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);if(ing.length!==1)throw new ErrorCobro('Ingreso del anticipo no disponible.',409,'INGRESO_NO_DISPONIBLE');}
  const [fs]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,entidad_id,estado_admin,monto_total,moneda,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND id=? FOR UPDATE",[actor.empresaId,e.facturaId]);
  const f=fs[0];if(!f||Number(f.entidad_id)!==entidad)throw new ErrorCobro('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
  if(await existePlanCuotasTx(c,actor.empresaId,entidad,e.facturaId))throw new ErrorCobro('La factura tiene un plan de cuotas incompatible con anticipos.',409,'PLAN_CUOTAS_INCOMPATIBLE');
  if(Number(f.cliente_id)!==Number(a.cliente_id))throw new ErrorCobro('Cliente distinto.',409,'CLIENTE_DISTINTO');
  if(f.estado_admin!=='Emitida')throw new ErrorCobro('Factura no emitida.',409,'FACTURA_NO_EMITIDA');
  {const liq=await validarFacturaLiquidable(c,actor.empresaId,entidad,e.facturaId);if(!liq.ok)throw new ErrorCobro(liq.mensaje,409,liq.codigo);}
  if(!a.moneda||!f.moneda||a.moneda!==f.moneda)throw new ErrorCobro('Moneda desconocida o incompatible.',409,'MONEDA_DISTINTA');
  if(e.fecha<String(a.fecha)||!f.fecha||e.fecha<String(f.fecha))throw new ErrorCobro('La fecha precede al anticipo o a la factura.',409,'FECHA_INVALIDA');
  const [usados]=await c.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL',[actor.empresaId,entidad,e.anticipoId]);
  const [reservas]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')",[actor.empresaId,entidad,e.anticipoId]);
  const migrado=(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',[e.anticipoId])).get(e.anticipoId)??new Decimal(0);
  const disponible=new Decimal(String(a.monto)).minus(String(usados[0].total)).minus(migrado).minus(String(reservas[0].total));
  const [cobros]=await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(monto),0) total FROM ${SQL_COBRADO} WHERE empresa_id=? AND factura_id=?`,[actor.empresaId,e.facturaId]);
  const aplicado=(await aplicadoAnticiposLab(c,actor.empresaId,[e.facturaId])).get(e.facturaId)??new Decimal(0);
  const notas=(await ajustesNotasLab(c,actor.empresaId,[e.facturaId])).get(e.facturaId)??new Decimal(0);
  const compensado=(await compensacionesVigentesTx(c,actor.empresaId,entidad,String(f.moneda),[e.facturaId])).get(e.facturaId)??new Decimal(0);
  const saldo=new Decimal(String(f.monto_total)).minus(String(cobros[0].total)).minus(aplicado).minus(notas).minus(compensado);
  if(new Decimal(monto).gt(disponible)||new Decimal(monto).gt(saldo))throw new ErrorCobro('El monto supera el anticipo disponible o el saldo de la factura.',409,'SOBREAPLICACION');
  const [r]=await c.execute<ResultSetHeader>('INSERT INTO fact_anticipo_aplicacion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,factura_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[actor.empresaId,entidad,a.cliente_id,e.anticipoId,e.facturaId,e.fecha,monto,a.moneda,e.clave,huella,actor.usuarioId]);
  if(integrado)await contabilizarTx(c,actor.empresaId,actor.usuario,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},{tipo:TIPO_APLICACION,origen:{tipo:ORIGEN_APLICACION,id:Number(r.insertId)},fecha:e.fecha,moneda:a.moneda,importes:{MONTO:monto}},{laboratorio:true});
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_aplicar_anticipo_lab',detalle:JSON.stringify({entidad,anticipoId:e.anticipoId,facturaId:e.facturaId,aplicacionId:r.insertId,monto,moneda:a.moneda})});
  return {id:r.insertId,repetida:false};
 });
}
export async function reversarAplicacionAnticipoLab(actor:ActorCobro,entidad:number,id:number,motivo:string){
 if(!idValido(entidad)||!idValido(id)||typeof motivo!=='string'||motivo.trim().length<3||motivo.trim().length>500)throw new ErrorCobro('Motivo o aplicación inválidos.',400,'DATOS_INVALIDOS');
 const razon=motivo.trim();
 return transaccionCobro(async c=>{
  await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
  await exigirAccesoTx(c,actor,entidad,true);await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');
  const [refs]=await c.query<RowDataPacket[]>('SELECT factura_id,anticipo_id FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.empresaId,entidad,id]);
  if(!refs.length)throw new ErrorCobro('Aplicación no disponible.',404,'NO_ENCONTRADA');
  const [anticipos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,refs[0].anticipo_id]);
  await c.query('SELECT id FROM fact_facturas WHERE empresa_id=? AND id=? FOR UPDATE',[actor.empresaId,refs[0].factura_id]);
  if(await existePlanCuotasTx(c,actor.empresaId,entidad,Number(refs[0].factura_id)))throw new ErrorCobro('La factura tiene un plan de cuotas incompatible con anticipos.',409,'PLAN_CUOTAS_INCOMPATIBLE');
  const [rs]=await c.query<RowDataPacket[]>('SELECT reversado_por,reversado_en,motivo_reversion FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,id]);
  if(rs[0].reversado_en){if(Number(rs[0].reversado_por)===actor.usuarioId&&rs[0].motivo_reversion===razon)return {id,repetida:true};throw new ErrorCobro('Aplicación ya reversada.',409,'YA_REVERSADA');}
  if(String(anticipos[0]?.huella).startsWith('G')){
   const [eventos]=await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND origen_tipo=? AND origen_id=? FOR UPDATE",[actor.empresaId,entidad,TIPO_APLICACION,ORIGEN_APLICACION,id]);
   if(eventos.length!==1)throw new ErrorCobro('No existe evidencia de la aplicación contable.',409,'EVENTO_NO_DISPONIBLE');
   const hoy=new Date(Date.now()-6*3600000).toISOString().slice(0,10);await reversarEventoTx(c,actor.empresaId,actor.usuario,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},{eventoId:Number(eventos[0].id),fecha:hoy,motivo:razon});
  }
  await c.execute('UPDATE fact_anticipo_aplicacion_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.usuarioId,razon,actor.empresaId,entidad,id]);
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_reversar_anticipo_lab',detalle:JSON.stringify({entidad,aplicacionId:id,motivo:razon})});return {id,repetida:false};
 });
}
