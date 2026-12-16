import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';

/** El esquema opcional no puede tener operaciones si no existe. El llamador exige perfil de laboratorio. */
export async function aplicacionesMigradasPor(c:PoolConnection,empresa:number,entidad:number,campo:'anticipo_id'|'abierto_id',ids:number[]){
 const totales=new Map<number,Decimal>();if(!ids.length)return totales;
 const [tablas]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cxc_abierto_anticipo_lab'");
 if(!Number(tablas[0].n))return totales;
 const [filas]=await c.query<RowDataPacket[]>(`SELECT ${campo} id,SUM(monto) total FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND ${campo} IN (${ids.map(()=>'?').join(',')}) AND reversado_en IS NULL GROUP BY ${campo}`,[empresa,entidad,...ids]);
 for(const f of filas)totales.set(Number(f.id),new Decimal(String(f.total)));return totales;
}
