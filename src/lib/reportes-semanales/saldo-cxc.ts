import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import Decimal from "decimal.js";
import { SQL_COBRADO } from "@/lib/facturacion/cobrado";
import { sqlAnticipadoFacturaLab } from "@/lib/facturacion/anticipos-saldo-lab";
import { modoLaboratorioSintetico } from "@/lib/contabilidad/reportes/modo-laboratorio";
import { expresionAjustesNotasLab } from "@/lib/contabilidad/cxc/ajustes-notas-lab";
import { expresionCompensacionesVigentesTx } from "@/lib/contabilidad/cxc/compensaciones-saldo-lab";

/**
 * NOVALVION 2027 — Saldo de una factura con las MISMAS expresiones que la antigüedad de CxC (`antiguedad-cxc.ts`): cobrado = `SQL_COBRADO`
 * (pagos legados `fact_pagos` + aplicaciones de cobros VIGENTES, un solo camino por importe), anticipos aplicados, ajustes de notas y
 * compensaciones. No hay otra definición de «cobrado» ni de «saldo»: el seguimiento y la trazabilidad solo LEEN con ella.
 *  - `saldoFactura` = total − cobrado (lo que dice la propia factura).
 *  - `saldoCartera` = total − cobrado − anticipos − ajustes de notas − compensaciones (saldo vigente de cartera, como CxC).
 */
export type SaldoFactura = {
  id: number; estado: string; moneda: string | null; entidadId: number | null; fecha: string | null; total: string;
  cobrado: string; anticipado: string; ajusteNotas: string; compensado: string; saldoFactura: string; saldoCartera: string;
};
const d = (v: unknown) => new Decimal(String(v ?? 0));

export async function saldosFacturas(c: PoolConnection, empresaId: number, ids: number[]): Promise<Map<number, SaldoFactura>> {
  const out = new Map<number, SaldoFactura>(); const unicos = [...new Set(ids)];
  if (!unicos.length) return out;
  const notas = await expresionAjustesNotasLab(c), comp = await expresionCompensacionesVigentesTx(c); const anticipado = sqlAnticipadoFacturaLab("f", modoLaboratorioSintetico());
  for (let i = 0; i < unicos.length; i += 500) {
    const lote = unicos.slice(i, i + 500);
    const [rows] = await c.query<RowDataPacket[]>(
      `SELECT f.id, f.estado_admin, f.moneda, f.entidad_id, f.monto_total, DATE_FORMAT(f.fecha_emision, '%Y-%m-%d') fe, COALESCE(pg.total, 0) cobrado, ${anticipado} anticipado, ${notas} notas, ${comp} comp
         FROM fact_facturas f
         LEFT JOIN (SELECT factura_id, SUM(monto) AS total FROM ${SQL_COBRADO} WHERE empresa_id = ? GROUP BY factura_id) pg ON pg.factura_id = f.id
        WHERE f.empresa_id = ? AND f.id IN (${lote.map(() => "?").join(",")})`, [empresaId, empresaId, ...lote]);
    for (const r of rows) {
      const total = d(r.monto_total), cob = d(r.cobrado), ant = d(r.anticipado), nt = d(r.notas), cp = d(r.comp);
      out.set(Number(r.id), { id: Number(r.id), estado: String(r.estado_admin), moneda: r.moneda === null || !String(r.moneda).trim() ? null : String(r.moneda).trim().toUpperCase(), entidadId: r.entidad_id === null ? null : Number(r.entidad_id), fecha: r.fe === null ? null : String(r.fe),
        total: total.toFixed(2), cobrado: cob.toFixed(2), anticipado: ant.toFixed(2), ajusteNotas: nt.toFixed(2), compensado: cp.toFixed(2), saldoFactura: total.minus(cob).toFixed(2), saldoCartera: total.minus(cob).minus(ant).minus(nt).minus(cp).toFixed(2) });
    }
  }
  return out;
}
