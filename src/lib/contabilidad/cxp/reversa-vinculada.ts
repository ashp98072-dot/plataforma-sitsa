/**
 * Reversa y consulta del vínculo desembolso ⇄ pago de CxP (MIL-ACEL-11; MIL-ACEL-19: separado de pago-tesoreria.ts para que Tesorería no arrastre el escritor completo de CxP).
 * Dependencia única: auditoría. Sin ámbito propio: lo llama Tesorería DENTRO de la transacción que anula el desembolso (empresa → entidad → cuenta bancaria → desembolso ya bloqueados).
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";

/**
 * Llamado por Tesorería DENTRO de la transacción que anula el desembolso (ya bajo ámbito): reversa el pago de CxP vinculado, sin bloquear facturas.
 * Tolera bases sin CxP (tabla o columna ausentes).
 */
export async function reversarPagoVinculadoTx(c: PoolConnection, empresaId: number, entidadId: number, usuarioId: number, desembolsoId: number, motivo: string): Promise<number | null> {
  try {
    const [vs] = await c.query<RowDataPacket[]>("SELECT cxp_pago_id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidadId, desembolsoId]);
    const pagoId = vs[0]?.cxp_pago_id == null ? null : Number(vs[0].cxp_pago_id);
    if (pagoId == null) return null;
    const [r] = await c.execute<ResultSetHeader>("UPDATE cxp_pagos SET estado='REVERSADO', reversado_por=?, reversado_en=NOW(), motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='REGISTRADO'", [usuarioId, `Desembolso anulado: ${motivo}`.slice(0, 500), empresaId, entidadId, pagoId]);
    if (r.affectedRows) {
      const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [usuarioId]);
      await registrarAuditoriaTx(c, { empresaId, usuario: String(u[0]?.username ?? usuarioId), modulo: "contabilidad", accion: "cxp_reversar_pago", detalle: JSON.stringify({ entidadId, pagoId, desembolsoId, motivo, origen: "ANULACION_DESEMBOLSO" }) });
    }
    return pagoId;
  } catch (e) { if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string }).code ?? "")) return null; throw e; }
}

/** ¿El pago está vinculado a un desembolso vigente (no anulado)? Su reversa se hace anulando el desembolso en Tesorería. */
export async function desembolsoVigenteDePagoTx(c: PoolConnection, empresaId: number, entidadId: number, pagoId: number): Promise<{ id: number; estado: string } | null> {
  try {
    const [r] = await c.query<RowDataPacket[]>("SELECT id, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cxp_pago_id=? AND estado<>'ANULADO'", [empresaId, entidadId, pagoId]);
    return r.length ? { id: Number(r[0].id), estado: String(r[0].estado) } : null;
  } catch (e) { if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string }).code ?? "")) return null; throw e; }
}
