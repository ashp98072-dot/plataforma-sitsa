import type { PoolConnection, RowDataPacket } from "mysql2/promise";

/**
 * Estado fiscal (FEL) de una factura, leído bajo la transacción del llamador. Una factura CERTIFICADA no puede anularse solo con un cambio de estado interno:
 * exige el flujo explícito de anulación fiscal (MIL-ACEL-07 §2). `INCIERTO` = hay un documento FEL sin resolver (pendiente/incierto/no encontrado): tampoco se anula a ciegas.
 * Sin tablas FEL (esquema anterior) = NINGUNO.
 */
export type EstadoFiscalFactura = "NINGUNO" | "CERTIFICADO" | "ANULADO_FISCAL" | "INCIERTO";
export async function estadoFiscalFactura(conn: Pick<PoolConnection, "query">, empresaId: number, facturaId: number): Promise<EstadoFiscalFactura> {
  try {
    const [r] = await conn.query<RowDataPacket[]>(
      "SELECT estado FROM fel_documentos WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA' ORDER BY id DESC LIMIT 1 FOR UPDATE", [empresaId, facturaId]);
    const e = r[0] ? String(r[0].estado) : null;
    if (e === "CERTIFICADO") return "CERTIFICADO";
    if (e === "ANULADO") return "ANULADO_FISCAL";
    if (e === "PENDIENTE" || e === "INCIERTO" || e === "NO_ENCONTRADO") return "INCIERTO";
    return "NINGUNO";
  } catch (err) { if ((err as { code?: string }).code === "ER_NO_SUCH_TABLE") return "NINGUNO"; throw err; }
}

/** Rechazo de la anulación interna según el estado fiscal; null = se puede anular localmente. (Los textos viven aquí: el flujo de borradores no menciona el certificador.) */
export function rechazoAnulacionPorEstadoFiscal(estado: EstadoFiscalFactura): { ok: false; error: string; status: number } | null {
  if (estado === "CERTIFICADO") return { ok: false, error: "La factura tiene certificación fiscal vigente: la anulación exige solicitar y confirmar la anulación fiscal (ANULACION_FISCAL_REQUERIDA).", status: 409 };
  if (estado === "INCIERTO") return { ok: false, error: "La factura tiene una certificación sin resolver: resuélvela antes de anularla (CERTIFICACION_INCIERTA).", status: 409 };
  return null;
}
