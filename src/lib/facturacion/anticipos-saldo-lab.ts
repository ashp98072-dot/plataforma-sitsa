import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';

/** Alias fijo del llamador: incluye solo aplicaciones vigentes en la moneda de la factura. */
export function sqlAnticipadoFacturaLab(alias: 'f' | 'fx', lab: boolean): string {
 return lab ? `COALESCE((SELECT SUM(a.monto) FROM fact_anticipo_aplicacion_lab a WHERE a.empresa_id=${alias}.empresa_id AND a.entidad_id=${alias}.entidad_id AND a.factura_id=${alias}.id AND a.moneda COLLATE utf8mb4_general_ci=${alias}.moneda AND a.reversado_en IS NULL),0)` : '0';
}

/** Se suma al saldo liquidado, nunca al ingreso de efectivo. El caller bloquea la factura. */
export async function aplicadoAnticiposLab(c:PoolConnection,empresa:number,ids:number[]):Promise<Map<number,Decimal>>{
 const resultado=new Map<number,Decimal>();
 if(!modoLaboratorioSintetico()||!ids.length)return resultado;
 await exigirLab(c);
 const [rows]=await c.query<RowDataPacket[]>(`SELECT factura_id,SUM(monto) total FROM fact_anticipo_aplicacion_lab
  WHERE empresa_id=? AND factura_id IN (${ids.map(()=>'?').join(',')}) AND reversado_en IS NULL GROUP BY factura_id`,[empresa,...ids]);
 for(const r of rows)resultado.set(Number(r.factura_id),new Decimal(String(r.total)));
 return resultado;
}
