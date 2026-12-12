import {createHash,randomUUID} from 'node:crypto';
import Decimal from 'decimal.js';
import {z} from 'zod';
import type {ResultSetHeader,RowDataPacket} from 'mysql2/promise';
import {getPool} from '@/lib/db';
import {registrarAuditoriaTx} from '@/lib/auditoria';
import {AccesoContable,bloquearAmbito,type AmbitoContable} from './ambito';
import {asientoSchema,registrarAsientoTx} from './asientos';
import {exigirLab} from './reportes/estados-lab';

const dinero=z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const documento=z.object({version:z.literal('MIL06-HIST-1'),partidas:z.array(z.object({
  origen:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),numero:z.string().min(1).max(40),fecha:z.string(),glosa:z.string().min(1).max(500),
  lineas:z.array(z.object({cuentaId:z.number().int().positive().max(2147483647),debe:dinero,haber:dinero}).strict()).min(2).max(50),
}).strict()).min(1).max(30)}).strict();
function preparar(texto:string,tipo:'historico'|'apertura'){
  if(typeof texto!=='string'||texto.length>200000)throw new AccesoContable('Documento sintético inválido o demasiado grande.',400);
  let entrada:unknown;try{entrada=JSON.parse(texto);}catch{throw new AccesoContable('JSON sintético inválido.',400);}
  const p=documento.safeParse(entrada);if(!p.success)throw new AccesoContable('Formato MIL06-HIST-1 inválido.',400);
  const origenes=new Set<string>(),numeros=new Set<string>();
  const partidas=p.data.partidas.map(x=>{
    if(origenes.has(x.origen)||numeros.has(x.numero.trim()))throw new AccesoContable('Origen o número repetido en el lote.',409);
    origenes.add(x.origen);numeros.add(x.numero.trim());
    const lineas=x.lineas.map(l=>{const d=Number(l.debe),h=Number(l.haber);
      if(!Number.isFinite(d)||!Number.isFinite(h)||!new Decimal(String(d)).equals(l.debe)||!new Decimal(String(h)).equals(l.haber))throw new AccesoContable('Importe no representable exactamente por el registro existente.',400);
      return {cuentaId:l.cuentaId,debe:d,haber:h};});
    const asiento=asientoSchema.safeParse({numero:x.numero,fecha:x.fecha,glosa:x.glosa,lineas});if(!asiento.success)throw new AccesoContable('Partida histórica inválida.',400);
    const debe=x.lineas.reduce((n,l)=>n.plus(l.debe),new Decimal(0)),haber=x.lineas.reduce((n,l)=>n.plus(l.haber),new Decimal(0));
    if(!debe.equals(haber))throw new AccesoContable(`La partida ${x.numero} no cuadra.`,400);
    return {origen:x.origen,asiento:asiento.data,total:debe.toFixed(2)};
  });
  if(tipo==='apertura'&&partidas.length!==1)throw new AccesoContable('La apertura requiere exactamente una partida.',400);
  return {partidas,huella:createHash('sha256').update(JSON.stringify({tipo,documento:p.data})).digest('hex')};
}
/** La vista previa ejecuta las mismas validaciones dentro de una transacción que siempre se revierte. */
export async function importarHistoricoLab(empresa:number,ambito:AmbitoContable,usuario:string,texto:string,confirmar:boolean,token?:string,tipo:'historico'|'apertura'='historico',sesionId?:string){
  const lote=preparar(texto,tipo),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!sesionId||!uuid.test(sesionId))throw new AccesoContable('Inicia sesión nuevamente para usar el laboratorio.',403);
  if(confirmar&&(!token||!uuid.test(token)))throw new AccesoContable('Se requiere una vista previa autorizada.',409);
  const c=await getPool().getConnection();let estado:'incierto'|'activo'|'limpio'='incierto';
  try{
    await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,empresa,ambito,true);
    const [usuarios]=await c.query<RowDataPacket[]>('SELECT activo,rol_global,acceso_todas_empresas FROM usuarios WHERE id=? FOR UPDATE',[ambito.usuarioId]);
    const actor=usuarios[0];if(!actor||Number(actor.activo)!==1||Boolean(ambito.admin)!==(actor.rol_global==='Admin'))throw new AccesoContable('Usuario no disponible.',403);
    if(actor.rol_global!=='Admin'){
      const [accesos]=await c.query<RowDataPacket[]>('SELECT usuario_id FROM usuario_empresa WHERE usuario_id=? AND empresa_id=? FOR UPDATE',[ambito.usuarioId,empresa]);
      const [permisos]=await c.query<RowDataPacket[]>("SELECT puede_ver,puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo='contabilidad' FOR UPDATE",[ambito.usuarioId]);
      if((Number(actor.acceso_todas_empresas)!==1&&!accesos.length)||permisos.length!==1||Number(permisos[0].puede_ver)!==1||Number(permisos[0].puede_editar)!==1)throw new AccesoContable('Permiso de edición no vigente.',403);
    }
    if(confirmar){
      const [vistas]=await c.query<RowDataPacket[]>('SELECT empresa_id,entidad_id,actor_id,sesion_id,tipo,huella,estado,resultado,(expira_en>NOW()) vigente FROM cont_importacion_vista_lab WHERE token=? FOR UPDATE',[token]);
      const v=vistas[0];if(!v||Number(v.empresa_id)!==empresa||Number(v.entidad_id)!==ambito.entidadId||Number(v.actor_id)!==ambito.usuarioId||v.sesion_id!==sesionId||v.tipo!==tipo||v.huella!==lote.huella)throw new AccesoContable('Vista previa no disponible para esta solicitud.',409);
      if(v.estado==='CONFIRMADA'){const previo=JSON.parse(String(v.resultado));estado='incierto';await c.commit();estado='limpio';return {...previo,repetida:true};}
      if(v.estado!=='PREVISTA'||Number(v.vigente)!==1)throw new AccesoContable('La vista previa expiró; genera una nueva.',409);
    }
    const [control]=await c.query<RowDataPacket[]>('SELECT estado FROM cont_control_libro WHERE empresa_id=? AND entidad_id=? FOR UPDATE',[empresa,ambito.entidadId]);
    if(control.length!==1||control[0].estado!=='ACTIVO')throw new AccesoContable('La importación requiere control de períodos activo.',409);
    if(tipo==='apertura'){
      const [apertura]=await c.query<RowDataPacket[]>('SELECT asiento_id FROM cont_apertura_lab WHERE empresa_id=? AND entidad_id=? FOR UPDATE',[empresa,ambito.entidadId]);
      const [anteriores]=await c.query<RowDataPacket[]>("SELECT id FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND estado='Registrado' LIMIT 1 FOR UPDATE",[empresa,ambito.entidadId]);
      if(apertura.length||anteriores.length)throw new AccesoContable('La apertura sintética requiere un libro sin partidas registradas.',409);
    }
    if(!confirmar)await c.query('SAVEPOINT vista_previa');
    const resultado:{origen:string;numero:string;fecha:string;total:string;id:number}[]=[];
    for(const p of lote.partidas){
      const [prev]=await c.query<RowDataPacket[]>('SELECT asiento_id FROM cont_importacion_origen_lab WHERE empresa_id=? AND entidad_id=? AND origen=? FOR UPDATE',[empresa,ambito.entidadId,p.origen]);
      if(prev.length)throw new AccesoContable(`El origen ${p.origen} ya fue importado.`,409);
      const id=await registrarAsientoTx(c,empresa,usuario,p.asiento,ambito);
      await c.execute('INSERT INTO cont_importacion_origen_lab(empresa_id,entidad_id,origen,huella,asiento_id,actor_id) VALUES(?,?,?,?,?,?)',[empresa,ambito.entidadId,p.origen,lote.huella,id,ambito.usuarioId]);
      if(tipo==='apertura')await c.execute('INSERT INTO cont_apertura_lab(empresa_id,entidad_id,asiento_id,actor_id) VALUES(?,?,?,?)',[empresa,ambito.entidadId,id,ambito.usuarioId]);
      resultado.push({origen:p.origen,numero:p.asiento.numero,fecha:p.asiento.fecha,total:p.total,id});
    }
    const respuesta={huella:lote.huella,confirmado:confirmar,partidas:resultado.map(({id,...p})=>confirmar?{...p,id}:p)};
    if(confirmar){await registrarAuditoriaTx(c,{empresaId:empresa,usuario,modulo:'contabilidad',accion:tipo==='apertura'?'apertura_lab':'importar_historico_lab',detalle:JSON.stringify({entidadId:ambito.entidadId,huella:lote.huella,cantidad:resultado.length})});
      const [actualizada]=await c.execute<ResultSetHeader>("UPDATE cont_importacion_vista_lab SET estado='CONFIRMADA',resultado=? WHERE token=? AND estado='PREVISTA'",[JSON.stringify(respuesta),token!]);
      if(actualizada.affectedRows!==1)throw new AccesoContable('La vista previa ya no está disponible.',409);
    }else{
      await c.query('ROLLBACK TO SAVEPOINT vista_previa');token=randomUUID();
      await c.execute("INSERT INTO cont_importacion_vista_lab(token,empresa_id,entidad_id,actor_id,sesion_id,tipo,huella,estado,expira_en) VALUES(?,?,?,?,?,?,?,'PREVISTA',DATE_ADD(NOW(),INTERVAL 30 MINUTE))",[token,empresa,ambito.entidadId,ambito.usuarioId,sesionId,tipo,lote.huella]);
    }
    estado='incierto';await c.commit();estado='limpio';return {...respuesta,...(!confirmar?{token}:{}),repetida:false};
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}
  finally{if(estado==='limpio')c.release();else c.destroy();}
}
