import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {ErrorCobro} from '@/lib/facturacion/cobros';

const EXPRESION_EFECTO = "CASE efecto WHEN 'APLICAR_NC_CXC' THEN monto WHEN 'CARGAR_ND_CXC' THEN -monto WHEN 'REVERTIR_NC_CXC' THEN -monto ELSE monto END";

export async function expresionAjustesNotasLab(c:PoolConnection):Promise<string>{
 const [tablas]=await c.query<RowDataPacket[]>("SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_notas_efectos_lab','cxc_efectos_nota_lab')");
 const nombres=new Set(tablas.map(x=>String(x.nombre)));
 if(!nombres.size)return '0';
 if(nombres.size!==2)throw new ErrorCobro('Esquema de efectos de notas incompleto.',503,'ESQUEMA_NOTAS_INCOMPLETO');
 await exigirLab(c);
 return `COALESCE((SELECT SUM(${EXPRESION_EFECTO}) FROM cxc_efectos_nota_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id),0)`;
}

/** Ajuste que se suma a lo cobrado: crédito positivo y débito negativo. */
export async function ajustesNotasLab(c:PoolConnection,empresaId:number,ids:number[]):Promise<Map<number,Decimal>>{
 const resultado=new Map<number,Decimal>();
 if(!ids.length)return resultado;
 const [tablas]=await c.query<RowDataPacket[]>("SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_notas_efectos_lab','cxc_efectos_nota_lab')");
 const nombres=new Set(tablas.map(x=>String(x.nombre)));
 if(!nombres.size)return resultado;
 if(nombres.size!==2)throw new ErrorCobro('Esquema de efectos de notas incompleto.',503,'ESQUEMA_NOTAS_INCOMPLETO');
 await exigirLab(c);
 const [filas]=await c.query<RowDataPacket[]>(`SELECT factura_id,SUM(${EXPRESION_EFECTO}) total FROM cxc_efectos_nota_lab WHERE empresa_id=? AND factura_id IN (${ids.map(()=>'?').join(',')}) GROUP BY factura_id`,[empresaId,...ids]);
 for(const f of filas)resultado.set(Number(f.factura_id),new Decimal(String(f.total)));
 return resultado;
}
