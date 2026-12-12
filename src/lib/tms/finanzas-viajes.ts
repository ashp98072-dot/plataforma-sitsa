import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { exigirLab } from "@/lib/contabilidad/reportes/estados-lab";
import { SQL_COBRADO } from "@/lib/facturacion/cobrado";
import { sqlAnticipadoFacturaLab } from "@/lib/facturacion/anticipos-saldo-lab";
import { exigirAccesoTx } from "@/lib/facturacion/anticipos-lab";

/** Importe de una factura completa, repetible en cada viaje vinculado. */
export type FacturaViajeFinanciera = {
  empresaId: number;
  entidadId: number | null;
  facturaId: number;
  numeroFactura?: string | null;
  moneda: string | null;
  total: string;
  cobrado: string;
  anticipado: string;
};

export type TotalFacturasPorMoneda = {
  moneda: string;
  facturas: number;
  total: string;
  cobrado: string;
  anticipado: string;
  pendiente: string;
};

/** Cuenta una factura una sola vez, sin prorratear sus cobros ni sus anticipos entre viajes. */
export function resumirFacturasViajes(filas: FacturaViajeFinanciera[]): TotalFacturasPorMoneda[] {
  const facturas = new Map<string, FacturaViajeFinanciera>();
  for (const f of filas) {
    const llave = `${f.empresaId}:${f.entidadId ?? "sin"}:${f.facturaId}`;
    const previa = facturas.get(llave);
    if (previa && (previa.moneda !== f.moneda || !new Decimal(previa.total).eq(f.total) || !new Decimal(previa.cobrado).eq(f.cobrado) || !new Decimal(previa.anticipado).eq(f.anticipado))) {
      throw new Error("Datos contradictorios para una misma factura en el reporte de viajes.");
    }
    facturas.set(llave, f);
  }
  const grupos = new Map<string, { facturas: number; total: Decimal; cobrado: Decimal; anticipado: Decimal }>();
  for (const f of facturas.values()) {
    const moneda = f.moneda?.trim().toUpperCase() || "SIN MONEDA";
    const grupo = grupos.get(moneda) ?? { facturas: 0, total: new Decimal(0), cobrado: new Decimal(0), anticipado: new Decimal(0) };
    grupo.facturas++;
    grupo.total = grupo.total.plus(f.total);
    grupo.cobrado = grupo.cobrado.plus(f.cobrado);
    grupo.anticipado = grupo.anticipado.plus(f.anticipado);
    grupos.set(moneda, grupo);
  }
  return [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moneda, g]) => ({
    moneda, facturas: g.facturas, total: g.total.toFixed(2), cobrado: g.cobrado.toFixed(2),
    anticipado: g.anticipado.toFixed(2), pendiente: g.total.minus(g.cobrado).minus(g.anticipado).toFixed(2),
  }));
}

/** Lee exclusivamente facturas de los planes indicados de la empresa; el anticipo solo existe en el laboratorio verificado. */
export async function consultarFinanzasPlanes(empresaId: number, planIds: number[], entidadId?: number, actor?: { usuarioId: number; usuario: string }, seleccionar?: (c: PoolConnection) => Promise<number[]>, recibirDetalle?: (facturas: FacturaViajeFinanciera[]) => void): Promise<TotalFacturasPorMoneda[]> {
  let ids = [...new Set(planIds)];
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0 || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || (entidadId !== undefined && (!Number.isSafeInteger(entidadId) || entidadId <= 0))) throw new Error("Ámbito de viajes inválido.");
  if (ids.length > 20000) throw new Error("La consulta supera el máximo de 20000 viajes; reduce el filtro.");
  if (!ids.length && !seleccionar && process.env.MIL06_ESTADOS_LAB !== "si") return [];
  const c = await getPool().getConnection();
  let transaccion = false;
  let incierta = false;
  try {
    const lab = process.env.MIL06_ESTADOS_LAB === "si";
    if (lab) {
      await exigirLab(c);
      if (!entidadId || !actor || !Number.isSafeInteger(actor.usuarioId) || actor.usuarioId <= 0) throw new Error("Se requiere actor y entidad para consultar anticipos.");
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      incierta = true; await c.beginTransaction(); transaccion = true; incierta = false;
      await exigirAccesoTx(c, { empresaId, usuarioId: actor.usuarioId, usuario: actor.usuario }, entidadId, false);
    }
    if (seleccionar) {
      ids = [...new Set(await seleccionar(c))];
      if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Ámbito de viajes inválido.");
      if (ids.length > 20000) throw new Error("La consulta supera el máximo de 20000 viajes; reduce el filtro.");
    }
    const todas: FacturaViajeFinanciera[] = [];
    for (let inicio = 0; inicio < ids.length; inicio += 500) {
      const lote = ids.slice(inicio, inicio + 500);
      const [filas] = await c.query<RowDataPacket[]>(`SELECT f.empresa_id, f.entidad_id, f.id, f.numero_factura, f.moneda, f.monto_total,
      COALESCE(pg.total_pagado,0) cobrado, ${sqlAnticipadoFacturaLab("f", lab)} anticipado
      FROM tms_planes_viaje p JOIN fact_factura_viajes ffv ON ffv.plan_id=p.id
      JOIN fact_facturas f ON f.id=ffv.factura_id AND f.empresa_id=p.empresa_id AND f.estado_admin='Emitida'
      LEFT JOIN (SELECT empresa_id,factura_id,SUM(monto) total_pagado FROM ${SQL_COBRADO} GROUP BY empresa_id,factura_id) pg
        ON pg.empresa_id=f.empresa_id AND pg.factura_id=f.id
      WHERE p.empresa_id=? AND p.id IN (${lote.map(() => "?").join(",")})${entidadId === undefined ? "" : " AND f.entidad_id=?"}`, [empresaId, ...lote, ...(entidadId === undefined ? [] : [entidadId])]);
      todas.push(...filas.map(f => ({ empresaId: Number(f.empresa_id), entidadId: f.entidad_id == null ? null : Number(f.entidad_id), facturaId: Number(f.id), numeroFactura:f.numero_factura==null?null:String(f.numero_factura), moneda: f.moneda == null ? null : String(f.moneda), total: String(f.monto_total), cobrado: String(f.cobrado), anticipado: String(f.anticipado) })));
    }
    const resumen = resumirFacturasViajes(todas);
    if (recibirDetalle) recibirDetalle([...new Map(todas.map(f=>[`${f.empresaId}:${f.entidadId}:${f.facturaId}`,f])).values()]);
    if (transaccion) { incierta = true; await c.commit(); transaccion = false; incierta = false; }
    return resumen;
  } catch (e) {
    if (transaccion && !incierta) {
      incierta = true;
      try { await c.rollback(); incierta = false; } catch { /* descartar la conexión */ }
    }
    throw e;
  } finally { if (incierta) c.destroy(); else c.release(); }
}
