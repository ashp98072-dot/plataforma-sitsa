import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';

/** No convierte una instalacion parcial en un saldo cero. */
async function esquemaDisponible(c: PoolConnection): Promise<boolean> {
 const [rows] = await c.query<RowDataPacket[]>("SELECT TABLE_NAME nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cxc_compensacion_lab','cxc_compensacion_aplicacion_lab','cxp_compensacion_lab')");
 const nombres = new Set(rows.map(r => String(r.nombre).toLowerCase()));
 if (!nombres.has('cxc_compensacion_lab') && !nombres.has('cxc_compensacion_aplicacion_lab')) return false;
 if (nombres.size !== 3) throw new Error('Esquema de compensaciones CxC incompleto.');
 await exigirLab(c);
 return true;
}

/** Saldo actual, no historico. La factura debe estar bloqueada por el escritor. */
export async function compensacionesVigentesTx(c: PoolConnection, empresaId: number, entidadId: number, moneda: string, ids: number[]): Promise<Map<number, Decimal>> {
 const resultado = new Map<number, Decimal>();
 if (!ids.length) return resultado;
 if (![empresaId, entidadId, ...ids].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647)) throw new Error('Ambito de compensacion invalido.');
 if (!(await esquemaDisponible(c))) return resultado;
 if (!/^[A-Z]{3}$/.test(moneda)) throw new Error('Moneda de compensacion invalida.');
 const [rows] = await c.query<RowDataPacket[]>(`SELECT a.factura_id, SUM(a.monto) total
  FROM cxc_compensacion_aplicacion_lab a
  JOIN cxp_compensacion_lab p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.compensacion_id
  WHERE a.empresa_id=? AND a.entidad_id=? AND a.moneda=? AND p.moneda=a.moneda AND p.reversado_en IS NULL
    AND a.factura_id IN (${ids.map(() => '?').join(',')}) GROUP BY a.factura_id`, [empresaId, entidadId, moneda, ...ids]);
 for (const row of rows) resultado.set(Number(row.factura_id), new Decimal(String(row.total)));
 return resultado;
}

/** SQL correlacionado con fact_facturas f; solo saldo actual, no corte historico. */
export async function expresionCompensacionesVigentesTx(c: PoolConnection): Promise<string> {
 if (!(await esquemaDisponible(c))) return '0';
 return `COALESCE((SELECT SUM(a.monto) FROM cxc_compensacion_aplicacion_lab a
  JOIN cxp_compensacion_lab p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.compensacion_id
  WHERE a.empresa_id=f.empresa_id AND a.entidad_id=f.entidad_id AND a.factura_id=f.id
    AND a.moneda COLLATE utf8mb4_general_ci=f.moneda AND p.moneda=a.moneda AND p.reversado_en IS NULL),0)`;
}

/** Agrupa por factura y usa la moneda de cada documento, incluso en lotes mixtos. */
export async function compensacionesPorFacturasTx(c: PoolConnection, empresaId: number, entidadId: number, ids: number[]): Promise<Map<number, Decimal>> {
 const resultado = new Map<number, Decimal>();
 if (!ids.length) return resultado;
 if (![empresaId, entidadId, ...ids].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647)) throw new Error('Ambito de compensacion invalido.');
 const expresion = await expresionCompensacionesVigentesTx(c);
 if (expresion === '0') return resultado;
 const [rows] = await c.query<RowDataPacket[]>(`SELECT f.id, ${expresion} compensado FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.id IN (${ids.map(() => '?').join(',')})`, [empresaId, entidadId, ...ids]);
 for (const row of rows) resultado.set(Number(row.id), new Decimal(String(row.compensado)));
 return resultado;
}

/** Un plan nuevo no debe ignorar aplicaciones anteriores ya revertidas. */
export async function tieneHistorialCompensacionTx(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number): Promise<boolean> {
 if (![empresaId, entidadId, facturaId].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647)) throw new Error('Ambito de compensacion invalido.');
 if (!(await esquemaDisponible(c))) return false;
 const [rows] = await c.query<RowDataPacket[]>('SELECT id FROM cxc_compensacion_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? LIMIT 1', [empresaId, entidadId, facturaId]);
 return rows.length > 0;
}

/** Movimientos de compensacion y fecha de reversion; no reconstruye el saldo historico. */
export async function movimientosCompensacionTx(c: PoolConnection, empresaId:number, entidadId:number, clienteId:number, moneda:string): Promise<RowDataPacket[]> {
 if (![empresaId,entidadId,clienteId].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647) || !/^[A-Z]{3}$/.test(moneda)) throw new Error('Ambito de compensacion invalido.');
 if (!(await esquemaDisponible(c))) return [];
 const [rows]=await c.query<RowDataPacket[]>(`SELECT a.id,a.compensacion_id,a.factura_id,CAST(a.monto AS CHAR) monto,a.moneda,DATE_FORMAT(p.fecha,'%Y-%m-%d') fecha,DATE_FORMAT(p.reversado_en,'%Y-%m-%d') reversado_en,p.motivo_reversion FROM cxc_compensacion_aplicacion_lab a JOIN cxp_compensacion_lab p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.compensacion_id JOIN fact_facturas f ON f.empresa_id=a.empresa_id AND f.entidad_id=a.entidad_id AND f.id=a.factura_id WHERE a.empresa_id=? AND a.entidad_id=? AND f.cliente_id=? AND a.moneda=? ORDER BY a.id`,[empresaId,entidadId,clienteId,moneda]);
 return rows;
}
