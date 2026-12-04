import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import {z} from 'zod';
import type {RowDataPacket} from 'mysql2/promise';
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
function preparar(texto:string){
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
  return {partidas,huella:createHash('sha256').update(JSON.stringify(p.data)).digest('hex')};
}
/** La vista previa ejecuta las mismas validaciones dentro de una transacción que siempre se revierte. */
export async function importarHistoricoLab(empresa:number,ambito:AmbitoContable,usuario:string,texto:string,confirmar:boolean,huella?:string){
  const lote=preparar(texto);if(confirmar&&huella!==lote.huella)throw new AccesoContable('La vista previa no corresponde al documento actual.',409);
  const c=await getPool().getConnection();let estado:'incierto'|'activo'|'limpio'='incierto';
  try{
    await exigirLab(c);await c.beginTransaction();estado='activo';await bloquearAmbito(c,empresa,ambito,true);
    const resultado:{origen:string;numero:string;fecha:string;total:string;id:number}[]=[];
    for(const p of lote.partidas){
      const [prev]=await c.query<RowDataPacket[]>('SELECT asiento_id FROM cont_importacion_origen_lab WHERE empresa_id=? AND entidad_id=? AND origen=? FOR UPDATE',[empresa,ambito.entidadId,p.origen]);
      if(prev.length)throw new AccesoContable(`El origen ${p.origen} ya fue importado.`,409);
      const id=await registrarAsientoTx(c,empresa,usuario,p.asiento,ambito);
      await c.execute('INSERT INTO cont_importacion_origen_lab(empresa_id,entidad_id,origen,huella,asiento_id,actor_id) VALUES(?,?,?,?,?,?)',[empresa,ambito.entidadId,p.origen,lote.huella,id,ambito.usuarioId]);
      resultado.push({origen:p.origen,numero:p.asiento.numero,fecha:p.asiento.fecha,total:p.total,id});
    }
    if(confirmar){await registrarAuditoriaTx(c,{empresaId:empresa,usuario,modulo:'contabilidad',accion:'importar_historico_lab',detalle:JSON.stringify({entidadId:ambito.entidadId,huella:lote.huella,cantidad:resultado.length})});estado='incierto';await c.commit();}
    else{estado='incierto';await c.rollback();}
    estado='limpio';return {huella:lote.huella,confirmado:confirmar,partidas:resultado.map(({id,...p})=>confirmar?{...p,id}:p)};
  }catch(e){if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}}throw e;}
  finally{if(estado==='limpio')c.release();else c.destroy();}
}
