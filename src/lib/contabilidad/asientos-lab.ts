import { createHash } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { exigirLab } from './reportes/estados-lab';
import { AccesoContable, bloquearAmbito, type AmbitoContable } from './ambito';
import { asientoSchema, AsientoInvalido, registrarAsientoTx } from './asientos';

/** La clave, su contenido y el asiento se confirman en la misma transacción sintética. */
export async function registrarAsientoLab(empresa:number, usuario:string, ambito:AmbitoContable, input:unknown, operacion:unknown) {
  if(typeof operacion!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operacion)) throw new AsientoInvalido('Identificador de operación inválido.');
  const parsed=asientoSchema.safeParse(input);
  if(!parsed.success) throw new AsientoInvalido('Datos de la partida inválidos.');
  const huella=createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
  const c=await getPool().getConnection(); let estado:'activo'|'incierto'|'limpio'='incierto';
  try {
    await exigirLab(c); await c.beginTransaction(); estado='activo';
    await bloquearAmbito(c,empresa,ambito,true);
    const [prev]=await c.query<RowDataPacket[]>('SELECT actor_id,huella,asiento_id FROM cont_asiento_operacion_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? FOR UPDATE',[empresa,ambito.entidadId,operacion]);
    if(prev.length){
      if(Number(prev[0].actor_id)!==ambito.usuarioId || prev[0].huella!==huella) throw new AccesoContable('La operación pertenece a otra solicitud.',409);
      const id=Number(prev[0].asiento_id); estado='incierto'; await c.commit(); estado='limpio'; return {id,repetida:true};
    }
    const id=await registrarAsientoTx(c,empresa,usuario,parsed.data,ambito);
    await c.execute('INSERT INTO cont_asiento_operacion_lab (empresa_id,entidad_id,operacion,actor_id,huella,asiento_id) VALUES (?,?,?,?,?,?)',[empresa,ambito.entidadId,operacion,ambito.usuarioId,huella,id]);
    estado='incierto'; await c.commit(); estado='limpio'; return {id,repetida:false};
  } catch(e) { if(estado==='activo'){estado='incierto';try{await c.rollback();estado='limpio';}catch{}} throw e; }
  finally { if(estado==='limpio')c.release(); else c.destroy(); }
}
