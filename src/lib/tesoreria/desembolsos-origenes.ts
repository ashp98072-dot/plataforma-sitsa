import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { TIPO_EMITIDO } from "./contabilizacion";
import type { AmbitoTes } from "./nucleo";

/**
 * Catálogo de ORÍGENES de desembolso de Tesorería (MIL-ACEL-16). Un desembolso con origen externo se identifica por (empresa, entidad, origenTipo, origenId) y su evento de emisión
 * deja de ser el genérico de proveedores. Reglas SINTÉTICAS de laboratorio (la cuenta definitiva la aprueba Contabilidad).
 *   - CXC_DEVOLUCION_ANTICIPO: devolución de un anticipo de cliente. Emisión: Dr ANTICIPOS / Cr TRANSITO_BANCARIO. La liquidación bancaria reutiliza TES_DESEMBOLSO_LIQUIDADO (Dr TRANSITO_BANCARIO / Cr BANCOS).
 *     No revierte el ingreso original del anticipo.
 */
export const TIPO_DESEMBOLSO_DEVOLUCION_CLIENTE = "TES_DESEMBOLSO_DEVOLUCION_CLIENTE";
export type OrigenDesembolso = { tipoEvento: string; regla: { rol: string; lado: "DEBE" | "HABER"; concepto: string }[] };
export const ORIGENES_DESEMBOLSO: Record<string, OrigenDesembolso> = {
  CXC_DEVOLUCION_ANTICIPO: {
    tipoEvento: TIPO_DESEMBOLSO_DEVOLUCION_CLIENTE,
    regla: [{ rol: "ANTICIPOS", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }],
  },
};

/** Tipo de evento de emisión del desembolso: el del origen si tiene vínculo; el genérico (proveedores) si no. Tolera esquemas sin la tabla T8. */
export async function tipoEmisionDeDesembolso(c: PoolConnection, a: AmbitoTes, desembolsoId: number): Promise<string> {
  try {
    const [r] = await c.query<RowDataPacket[]>("SELECT origen_tipo FROM tes_desembolso_origen_lab WHERE empresa_id=? AND entidad_id=? AND desembolso_id=?", [a.empresaId, a.entidadId, desembolsoId]);
    if (r.length) return ORIGENES_DESEMBOLSO[String(r[0].origen_tipo)]?.tipoEvento ?? TIPO_EMITIDO;
  } catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
  return TIPO_EMITIDO;
}
