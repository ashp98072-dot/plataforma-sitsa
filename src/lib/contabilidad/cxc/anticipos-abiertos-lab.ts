import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import type {RowDataPacket,ResultSetHeader} from 'mysql2/promise';
import {bloquearAmbito} from '@/lib/contabilidad/ambito';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exigirAccesoTx} from '@/lib/facturacion/anticipos-lab';
import {ErrorCobro,transaccionCobro,type ActorCobro} from '@/lib/facturacion/cobros';
import {contabilizarTx,reversarEventoTx} from '@/lib/contabilidad/motor';
import {registrarAuditoriaTx} from '@/lib/auditoria';
import {aplicacionesMigradasPor} from './anticipos-migrados-saldo-lab';

const idValido=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
type Entrada={anticipoId:number;abiertoId:number;fecha:string;monto:string;clave:string};
export async function aplicarAnticipoAbiertoLab(actor:ActorCobro,entidad:number,e:Entrada){
 const fecha=new Date(`${e.fecha}T00:00:00Z`);
 if(!idValido(entidad)||!idValido(e.anticipoId)||!idValido(e.abiertoId)||typeof e.fecha!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)||!Number.isFinite(fecha.getTime())||fecha.toISOString().slice(0,10)!==e.fecha||typeof e.monto!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto)||new Decimal(e.monto).lte(0)||typeof e.clave!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Aplicacion invalida.',400,'DATOS_INVALIDOS');
 const monto=new Decimal(e.monto).toFixed(2),huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,actor.usuarioId,e.anticipoId,e.abiertoId,e.fecha,monto])).digest('hex');
 return transaccionCobro(async c=>{
  await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);await exigirAccesoTx(c,actor,entidad,true);
  const [previo]=await c.query<RowDataPacket[]>('SELECT id,huella FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE',[actor.empresaId,entidad,e.clave]);
  if(previo.length){if(previo[0].huella!==huella)throw new ErrorCobro('Clave utilizada con otros datos.',409,'CLAVE_REUTILIZADA');return {id:Number(previo[0].id),repetida:true};}
  const [claveFactura]=await c.query<RowDataPacket[]>('SELECT id FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[actor.empresaId,entidad,e.clave]);if(claveFactura.length)throw new ErrorCobro('Clave utilizada en otra aplicacion.',409,'CLAVE_REUTILIZADA');
  const [anticipos]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,monto,moneda,huella,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);
  const ant=anticipos[0];if(!ant||!String(ant.huella).startsWith('G'))throw new ErrorCobro('Anticipo integrado no disponible.',409,'ANTICIPO_NO_INTEGRADO');
  const [ingresos]=await c.query<RowDataPacket[]>("SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=? AND estado='REGISTRADO' FOR UPDATE",[actor.empresaId,entidad,e.anticipoId]);if(ingresos.length!==1)throw new ErrorCobro('Ingreso no acreditado.',409,'INGRESO_NO_DISPONIBLE');
  const [docs]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,moneda,saldo,estado,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,e.abiertoId]);
  const doc=docs[0];if(!doc||doc.estado!=='VIGENTE')throw new ErrorCobro('Documento no disponible.',404,'NO_ENCONTRADO');
  if(Number(doc.cliente_id)!==Number(ant.cliente_id)||doc.moneda!==ant.moneda)throw new ErrorCobro('Cliente o moneda distintos.',409,'DATOS_INCOMPATIBLES');
  if(e.fecha<String(doc.fecha)||e.fecha<String(ant.fecha))throw new ErrorCobro('Fecha anterior al documento o anticipo.',409,'FECHA_INVALIDA');
  const [usos]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL",[actor.empresaId,entidad,e.anticipoId]);
  const [reservas]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) total FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')",[actor.empresaId,entidad,e.anticipoId]);
  const [cobros]=await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(a.monto),0) total FROM cxc_abierto_cobro_lab a JOIN fact_cobros b ON b.empresa_id=a.empresa_id AND b.entidad_id=a.entidad_id AND b.id=a.cobro_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.abierto_id=? AND b.estado='VIGENTE'",[actor.empresaId,entidad,e.abiertoId]);
  const aplicadoAnt=(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',[e.anticipoId])).get(e.anticipoId)??new Decimal(0),aplicadoDoc=(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'abierto_id',[e.abiertoId])).get(e.abiertoId)??new Decimal(0);
  const disponible=new Decimal(String(ant.monto)).minus(String(usos[0].total)).minus(String(reservas[0].total)).minus(aplicadoAnt),saldo=new Decimal(String(doc.saldo)).minus(String(cobros[0].total)).minus(aplicadoDoc);
  if(new Decimal(monto).gt(disponible)||new Decimal(monto).gt(saldo))throw new ErrorCobro('Monto supera disponible o saldo.',409,'SOBREAPLICACION');
  const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxc_abierto_anticipo_lab(empresa_id,entidad_id,cliente_id,anticipo_id,abierto_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[actor.empresaId,entidad,ant.cliente_id,e.anticipoId,e.abiertoId,e.fecha,monto,ant.moneda,e.clave,huella,actor.usuarioId]);
  await contabilizarTx(c,actor.empresaId,actor.usuario,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},{tipo:'CXC_APLICACION_ANTICIPO',origen:{tipo:'CXC_ANTICIPO_MIGRADO',id:Number(r.insertId)},fecha:e.fecha,moneda:ant.moneda,importes:{MONTO:monto}},{laboratorio:true});
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_aplicar_anticipo_abierto_lab',detalle:JSON.stringify({entidad,anticipoId:e.anticipoId,abiertoId:e.abiertoId,aplicacionId:r.insertId,monto})});return {id:Number(r.insertId),repetida:false};
 });
}
export async function reversarAnticipoAbiertoLab(actor:ActorCobro,entidad:number,id:number,motivo:string){
 if(!idValido(entidad)||!idValido(id)||typeof motivo!=='string'||motivo.trim().length<3||motivo.trim().length>500)throw new ErrorCobro('Reversion invalida.',400,'DATOS_INVALIDOS');
 const razon=motivo.trim();return transaccionCobro(async c=>{
  await exigirLab(c);await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);await exigirAccesoTx(c,actor,entidad,true);await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');
  const [refs]=await c.query<RowDataPacket[]>('SELECT anticipo_id,abierto_id FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.empresaId,entidad,id]);if(!refs.length)throw new ErrorCobro('Aplicacion no disponible.',404,'NO_ENCONTRADA');
  await c.query('SELECT id FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,refs[0].anticipo_id]);await c.query('SELECT id FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,refs[0].abierto_id]);
  const [filas]=await c.query<RowDataPacket[]>('SELECT reversado_por,reversado_en,motivo_reversion FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,id]);
  if(filas[0].reversado_en){if(Number(filas[0].reversado_por)===actor.usuarioId&&filas[0].motivo_reversion===razon)return {id,repetida:true};throw new ErrorCobro('Aplicacion ya reversada.',409,'YA_REVERSADA');}
  const [eventos]=await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento='CXC_APLICACION_ANTICIPO' AND origen_tipo='CXC_ANTICIPO_MIGRADO' AND origen_id=? FOR UPDATE",[actor.empresaId,entidad,id]);if(eventos.length!==1)throw new ErrorCobro('Evento contable no acreditado.',409,'EVENTO_NO_DISPONIBLE');
  const hoy=new Date(Date.now()-6*3600000).toISOString().slice(0,10);await reversarEventoTx(c,actor.empresaId,actor.usuario,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},{eventoId:Number(eventos[0].id),fecha:hoy,motivo:razon});
  await c.execute('UPDATE cxc_abierto_anticipo_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.usuarioId,razon,actor.empresaId,entidad,id]);
  await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_reversar_anticipo_abierto_lab',detalle:JSON.stringify({entidad,aplicacionId:id,motivo:razon})});return {id,repetida:false};
 });
}
