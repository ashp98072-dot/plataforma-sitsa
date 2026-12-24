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
  // Compensaciones CxC/CxP vigentes (MIL-CONSOL-06 B): reducen el saldo sin mover dinero; su asiento lo escribe el motor. Tolera bases sin la tabla.
  try {
    const [cp] = await c.query<RowDataPacket[]>(`SELECT x.factura_id, SUM(x.monto) total FROM cxp_compensacion_aplicacion_lab x JOIN cxp_compensacion_lab k ON k.empresa_id=x.empresa_id AND k.entidad_id=x.entidad_id AND k.id=x.compensacion_id
      WHERE x.empresa_id=? AND x.entidad_id=? AND x.factura_id IN (${ids.map(() => '?').join(',')}) AND k.reversado_en IS NULL GROUP BY x.factura_id`, [empresa, entidad, ...ids]);
    for (const row of cp) resultado.set(Number(row.factura_id), (resultado.get(Number(row.factura_id)) ?? new Decimal(0)).plus(String(row.total)));
  } catch (e) { if ((e as { code?: string }).code !== 'ER_NO_SUCH_TABLE') throw e; }
  // CIERRE-05 P0-C (C10): retenciones en compras ASENTADAS por la alternativa contable sintética (vigentes): reducen el saldo del auxiliar en el mismo importe que su asiento. Tolera bases sin la tabla/columna.
  try {
    const [rt] = await c.query<RowDataPacket[]>(`SELECT factura_id, SUM(monto_retenido) total FROM cont_retc_lab
      WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${ids.map(() => '?').join(',')}) AND estado='VIGENTE' AND asentada=1 GROUP BY factura_id`, [empresa, entidad, ...ids]);
    for (const row of rt) resultado.set(Number(row.factura_id), (resultado.get(Number(row.factura_id)) ?? new Decimal(0)).plus(String(row.total)));
  } catch (e) { const code = (e as { code?: string }).code; if (code !== 'ER_NO_SUCH_TABLE' && code !== 'ER_BAD_FIELD_ERROR') throw e; }
  return resultado;
}
