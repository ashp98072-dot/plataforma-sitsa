import type {PoolConnection,RowDataPacket,ResultSetHeader} from 'mysql2/promise';
import {getPool} from '@/lib/db';
import {registrarAuditoriaTx} from '@/lib/auditoria';
import {AccesoContable,bloquearAmbito,type AmbitoContable} from './ambito';
import {exigirLab} from './reportes/estados-lab';
import {aCentavos,deCentavos} from './reportes/calculo';
import {compararSintetico,importarSintetico,type Movimiento,type LineaMayor} from './conciliacion-sintetica';

type Contexto={empresa:number;ambito:AmbitoContable;banco:number;usuario:string};
async function trabajar<T>(ctx:Contexto,fn:(c:PoolConnection)=>Promise<T>):Promise<T>{
  if(!Number.isSafeInteger(ctx.banco)||ctx.banco<1)throw new AccesoContable('Cuenta bancaria inválida.',400);
  const c=await getPool().getConnection();let estado:'activo'|'incierto'|'limpio'='incierto';
  try{await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,ctx.empresa,ctx.ambito,true);
    const [b]=await c.query<RowDataPacket[]>('SELECT b.id FROM cont_cuentas_bancarias b JOIN cont_cuentas cu ON cu.empresa_id=b.empresa_id AND cu.entidad_id=b.entidad_id AND cu.id=b.cuenta_id WHERE b.empresa_id=? AND b.entidad_id=? AND b.id=? AND b.activa=1 AND cu.activa=1 FOR UPDATE',[ctx.empresa,ctx.ambito.entidadId,ctx.banco]);
    if(b.length!==1)throw new AccesoContable('Cuenta bancaria no disponible.',404);
    const r=await fn(c);estado='incierto';await c.commit();estado='limpio';return r;
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}finally{if(estado==='limpio')c.release();else c.destroy();}
}
const scope=(ctx:Contexto)=>({empresa:String(ctx.empresa),entidad:String(ctx.ambito.entidadId),cuenta:String(ctx.banco)});
async function movimientos(c:PoolConnection,ctx:Contexto):Promise<Movimiento[]>{
  const [r]=await c.query<RowDataPacket[]>("SELECT externo,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,CAST(importe AS CHAR) importe,tipo,referencia,reversa_de FROM cont_banco_mov_lab WHERE empresa_id=? AND entidad_id=? AND banco_id=? ORDER BY externo",[ctx.empresa,ctx.ambito.entidadId,ctx.banco]);
  return r.map(x=>({...scope(ctx),id:String(x.externo),fecha:String(x.fecha),importe:String(x.importe),tipo:x.tipo,referencia:String(x.referencia),...(x.reversa_de?{reversaDe:String(x.reversa_de)}:{})}));
}
async function mayor(c:PoolConnection,ctx:Contexto):Promise<LineaMayor[]>{
  const [r]=await c.query<RowDataPacket[]>(`SELECT d.id,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,d.debe,d.haber,a.numero FROM cont_cuentas_bancarias b
    JOIN cont_asiento_detalle d ON d.empresa_id=b.empresa_id AND d.entidad_id=b.entidad_id AND d.cuenta_id=b.cuenta_id
    JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id
    WHERE b.empresa_id=? AND b.entidad_id=? AND b.id=? AND a.estado='Registrado' AND d.debe<>d.haber ORDER BY d.id LIMIT 2001`,[ctx.empresa,ctx.ambito.entidadId,ctx.banco]);
  return r.map(x=>({...scope(ctx),id:String(x.id),fecha:String(x.fecha),importe:deCentavos(aCentavos(x.debe)-aCentavos(x.haber)),referencia:String(x.numero??'')}));
}
export async function consultarConciliacionLab(ctx:Contexto){return trabajar(ctx,async c=>{
  const banco=await movimientos(c,ctx),lineas=await mayor(c,ctx),comparacion=compararSintetico(scope(ctx),banco,lineas);
  const [conciliaciones]=await c.query<RowDataPacket[]>('SELECT id,externo,detalle_id,estado,creado_por,reversado_por,motivo_reversion FROM cont_banco_conciliacion_lab WHERE empresa_id=? AND entidad_id=? AND banco_id=? ORDER BY id DESC LIMIT 2000',[ctx.empresa,ctx.ambito.entidadId,ctx.banco]);
  return {banco,lineas,comparacion,conciliaciones};
});}
export async function importarBancoLab(ctx:Contexto,texto:string){return trabajar(ctx,async c=>{
  const previo=await movimientos(c,ctx);const r=importarSintetico(texto,scope(ctx),previo);
  for(const m of r.nuevos)await c.execute('INSERT INTO cont_banco_mov_lab (empresa_id,entidad_id,banco_id,externo,fecha,importe,tipo,referencia,reversa_de) VALUES (?,?,?,?,?,?,?,?,?)',[ctx.empresa,ctx.ambito.entidadId,ctx.banco,m.id,m.fecha,m.importe,m.tipo,m.referencia,m.reversaDe??null]);
  await registrarAuditoriaTx(c,{empresaId:ctx.empresa,usuario:ctx.usuario,modulo:'contabilidad',accion:'banco_importar_lab',detalle:JSON.stringify({entidadId:ctx.ambito.entidadId,bancoId:ctx.banco,nuevos:r.nuevos.length,duplicados:r.duplicados.length})});
  return {nuevos:r.nuevos.length,duplicados:r.duplicados.length};
});}
export async function conciliarBancoLab(ctx:Contexto,externo:string,detalleId:number){return trabajar(ctx,async c=>{
  if(typeof externo!=='string'||!Number.isSafeInteger(detalleId)||detalleId<1)throw new AccesoContable('Selección inválida.',400);
  const banco=await movimientos(c,ctx),lineas=await mayor(c,ctx),comparacion=compararSintetico(scope(ctx),banco,lineas);
  const candidato=comparacion.resultados.find(x=>x.id===externo);
  if(!candidato||candidato.ambiguo||!candidato.candidatos.includes(String(detalleId)))throw new AccesoContable('La coincidencia no es única o ya no está disponible.',409);
  const [existentes]=await c.query<RowDataPacket[]>("SELECT id FROM cont_banco_conciliacion_lab WHERE empresa_id=? AND entidad_id=? AND estado='ACTIVA' AND ((banco_id=? AND externo=?) OR detalle_id=?) FOR UPDATE",[ctx.empresa,ctx.ambito.entidadId,ctx.banco,externo,detalleId]);
  if(existentes.length)throw new AccesoContable('Movimiento o partida ya conciliados en el laboratorio.',409);
  const [r]=await c.execute<ResultSetHeader>("INSERT INTO cont_banco_conciliacion_lab (empresa_id,entidad_id,banco_id,externo,detalle_id,estado,creado_por) VALUES (?,?,?,?,?,'ACTIVA',?)",[ctx.empresa,ctx.ambito.entidadId,ctx.banco,externo,detalleId,ctx.ambito.usuarioId]);
  await registrarAuditoriaTx(c,{empresaId:ctx.empresa,usuario:ctx.usuario,modulo:'contabilidad',accion:'banco_conciliar_lab',detalle:JSON.stringify({entidadId:ctx.ambito.entidadId,bancoId:ctx.banco,id:r.insertId,externo,detalleId})});return {id:r.insertId};
});}
export async function reversarConciliacionLab(ctx:Contexto,id:number,motivo:string){return trabajar(ctx,async c=>{
  if(!Number.isSafeInteger(id)||id<1||typeof motivo!=='string'||motivo.trim().length<3||motivo.length>500)throw new AccesoContable('Reversión inválida.',400);
  const [r]=await c.query<RowDataPacket[]>("SELECT id FROM cont_banco_conciliacion_lab WHERE empresa_id=? AND entidad_id=? AND banco_id=? AND id=? AND estado='ACTIVA' FOR UPDATE",[ctx.empresa,ctx.ambito.entidadId,ctx.banco,id]);
  if(r.length!==1)throw new AccesoContable('Conciliación no disponible.',404);
  await c.execute("UPDATE cont_banco_conciliacion_lab SET estado='REVERSADA',reversado_por=?,motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND banco_id=? AND id=?",[ctx.ambito.usuarioId,motivo.trim(),ctx.empresa,ctx.ambito.entidadId,ctx.banco,id]);
  await registrarAuditoriaTx(c,{empresaId:ctx.empresa,usuario:ctx.usuario,modulo:'contabilidad',accion:'banco_reversar_lab',detalle:JSON.stringify({entidadId:ctx.ambito.entidadId,bancoId:ctx.banco,id,motivo:motivo.trim()})});return {id};
});}
