import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { AccesoContable, bloquearAmbito, type AmbitoContable } from './ambito';
import { exigirLab } from './reportes/estados-lab';

/** Solo la autoridad sintética registrada explícitamente administra las asignaciones. */
async function exigirAutoridad(c:PoolConnection,empresa:number,actor:number) {
  const [r]=await c.query<RowDataPacket[]>('SELECT usuario_id FROM cont_fiscal_autoridad_lab WHERE empresa_id=? AND usuario_id=? AND activo=1 FOR UPDATE',[empresa,actor]);
  if(r.length!==1) throw new AccesoContable('Sin autoridad fiscal sintética.',403);
}
export async function consultarFiscalLab(empresa:number,ambito:AmbitoContable) {
  const c=await getPool().getConnection();let estado:'activo'|'incierto'|'limpio'='incierto';
  try {await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,empresa,ambito,false);await exigirAutoridad(c,empresa,ambito.usuarioId);
    const [usuarios]=await c.query<RowDataPacket[]>(`SELECT u.id,u.username,u.nombre,COALESCE(a.vigente,0) vigente FROM usuarios u
      JOIN usuario_empresa ue ON ue.usuario_id=u.id AND ue.empresa_id=?
      LEFT JOIN cont_fiscal_autorizacion_lab a ON a.empresa_id=ue.empresa_id AND a.entidad_id=? AND a.usuario_id=u.id
      WHERE u.activo=1 ORDER BY u.username`,[empresa,ambito.entidadId]);
    const [auditoria]=await c.query<RowDataPacket[]>("SELECT id,usuario,accion,detalle FROM auditoria WHERE empresa_id=? AND modulo='contabilidad' AND accion='fiscal_lab' AND JSON_VALID(detalle) AND JSON_UNQUOTE(JSON_EXTRACT(detalle,'$.entidadId'))=? ORDER BY id DESC LIMIT 100",[empresa,String(ambito.entidadId)]);
    estado='incierto';await c.commit();estado='limpio';return {usuarios,auditoria};
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}finally{if(estado==='limpio')c.release();else c.destroy();}
}
export async function asignarFiscalLab(empresa:number,ambito:AmbitoContable,actor:string,usuarioId:number,vigente:boolean,motivo:string) {
  if(!Number.isSafeInteger(usuarioId)||usuarioId<1||typeof vigente!=='boolean'||typeof motivo!=='string'||motivo.trim().length<3||motivo.length>500)throw new AccesoContable('Solicitud inválida.',400);
  const c=await getPool().getConnection();let estado:'activo'|'incierto'|'limpio'='incierto';
  try {await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,empresa,ambito,true);await exigirAutoridad(c,empresa,ambito.usuarioId);
    const [usuarios]=await c.query<RowDataPacket[]>('SELECT u.id FROM usuarios u JOIN usuario_empresa ue ON ue.usuario_id=u.id AND ue.empresa_id=? WHERE u.id=? AND u.activo=1 FOR UPDATE',[empresa,usuarioId]);
    if(usuarios.length!==1)throw new AccesoContable('Usuario no disponible en la empresa.',404);
    const [antes]=await c.query<RowDataPacket[]>('SELECT vigente FROM cont_fiscal_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND usuario_id=? FOR UPDATE',[empresa,ambito.entidadId,usuarioId]);
    await c.execute('INSERT INTO cont_fiscal_autorizacion_lab (empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE vigente=VALUES(vigente),actualizado_por=VALUES(actualizado_por)',[empresa,ambito.entidadId,usuarioId,vigente?1:0,ambito.usuarioId]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor,modulo:'contabilidad',accion:'fiscal_lab',detalle:JSON.stringify({entidadId:ambito.entidadId,usuarioId,antes:!!Number(antes[0]?.vigente??0),vigente,motivo:motivo.trim()})});
    estado='incierto';await c.commit();estado='limpio';
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}finally{if(estado==='limpio')c.release();else c.destroy();}
}
/** El llamador mantiene la transacción abierta hasta terminar la operación protegida. */
export async function autorizacionFiscalLabTx(c:PoolConnection,empresa:number,entidad:number,usuario:number) {
  await exigirLab(c);
  if (![empresa,entidad,usuario].every(id=>Number.isSafeInteger(id)&&id>0)) return false;
  // La asignación por sí sola no sobrevive a la baja del usuario, su desvinculación
  // de la empresa ni la desactivación de la entidad. El rol no concede excepción.
  const [r]=await c.query<RowDataPacket[]>(`SELECT a.vigente FROM cont_fiscal_autorizacion_lab a
    JOIN usuarios u ON u.id=a.usuario_id AND u.activo=1
    JOIN usuario_empresa ue ON ue.usuario_id=a.usuario_id AND ue.empresa_id=a.empresa_id
    JOIN cont_entidades e ON e.empresa_id=a.empresa_id AND e.id=a.entidad_id AND e.activa=1
    WHERE a.empresa_id=? AND a.entidad_id=? AND a.usuario_id=? FOR UPDATE`,[empresa,entidad,usuario]);
  return r.length===1 && Number(r[0].vigente)===1;
}
export async function consultarFiscalPropiaLab(empresa:number,ambito:AmbitoContable) {
  const c=await getPool().getConnection();let estado:'activo'|'incierto'|'limpio'='incierto';
  try {await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,empresa,ambito,false);
    const vigente=await autorizacionFiscalLabTx(c,empresa,ambito.entidadId,ambito.usuarioId);
    estado='incierto';await c.commit();estado='limpio';return {vigente};
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}finally{if(estado==='limpio')c.release();else c.destroy();}
}
