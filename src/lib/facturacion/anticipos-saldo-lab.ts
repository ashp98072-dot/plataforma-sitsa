import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';

/** Se suma al saldo liquidado, nunca al ingreso de efectivo. El caller bloquea la factura. */
export async function aplicadoAnticiposLab(c:PoolConnection,empresa:number,ids:number[]):Promise<Map<number,Decimal>>{
 const resultado=new Map<number,Decimal>();
 if(process.env.MIL06_ESTADOS_LAB!=='si'||!ids.length)return resultado;
 await exigirLab(c);
 const [rows]=await c.query<RowDataPacket[]>(`SELECT factura_id,SUM(monto) total FROM fact_anticipo_aplicacion_lab
  WHERE empresa_id=? AND factura_id IN (${ids.map(()=>'?').join(',')}) AND reversado_en IS NULL GROUP BY factura_id`,[empresa,...ids]);
 for(const r of rows)resultado.set(Number(r.factura_id),new Decimal(String(r.total)));
 return resultado;
}
