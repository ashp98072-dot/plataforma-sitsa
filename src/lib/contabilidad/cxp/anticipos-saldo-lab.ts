import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';

/** No representa un pago: se usa únicamente para disminuir el saldo pendiente. */
export async function anticiposAplicadosLab(c: PoolConnection, empresa: number, entidad: number, ids: number[]) {
  const resultado = new Map<number, Decimal>();
  if (process.env.MIL07_CXP_ANTICIPOS_LAB !== 'si' || !ids.length) return resultado;
  await exigirLab(c);
  const [rows] = await c.query<RowDataPacket[]>(`SELECT factura_id, SUM(monto) total FROM cxp_anticipo_aplicacion_lab
    WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${ids.map(() => '?').join(',')}) AND reversado_en IS NULL GROUP BY factura_id`, [empresa, entidad, ...ids]);
  for (const row of rows) resultado.set(Number(row.factura_id), new Decimal(String(row.total)));
  return resultado;
}
