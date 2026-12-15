import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';

/** No representa un pago: créditos del laboratorio (anticipos aplicados + notas de crédito vigentes) que solo disminuyen el saldo pendiente. */
export async function anticiposAplicadosLab(c: PoolConnection, empresa: number, entidad: number, ids: number[]) {
  const resultado = new Map<number, Decimal>();
  if (!ids.length) return resultado;
  if (process.env.MIL07_CXP_ANTICIPOS_LAB === 'si') {
    await exigirLab(c);
    const [rows] = await c.query<RowDataPacket[]>(`SELECT factura_id, SUM(monto) total FROM cxp_anticipo_aplicacion_lab
      WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${ids.map(() => '?').join(',')}) AND reversado_en IS NULL GROUP BY factura_id`, [empresa, entidad, ...ids]);
    for (const row of rows) resultado.set(Number(row.factura_id), new Decimal(String(row.total)));
  }
  // Las notas de crédito vigentes del proveedor también reducen el saldo (sin mover dinero). Tolera bases sin la tabla.
  try {
    const [nc] = await c.query<RowDataPacket[]>(`SELECT factura_id, SUM(monto) total FROM cxp_nota_credito_lab
      WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${ids.map(() => '?').join(',')}) AND reversado_en IS NULL GROUP BY factura_id`, [empresa, entidad, ...ids]);
    for (const row of nc) resultado.set(Number(row.factura_id), (resultado.get(Number(row.factura_id)) ?? new Decimal(0)).plus(String(row.total)));
  } catch (e) { if ((e as { code?: string }).code !== 'ER_NO_SUCH_TABLE') throw e; }
  return resultado;
}
