import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { ErrorTes } from "./errores";
import type { AmbitoTes } from "./nucleo";
import { desembolsoVigenteDePagoTx, reversarPagoVinculadoTx } from "@/lib/contabilidad/cxp/reversa-vinculada";

/**
 * MIL-ACEL-19 A — Puertos TRANSACCIONALES de vínculos de un desembolso con documentos de otros módulos (hoy: pago de CxP).
 * Reglas del contrato (docs/MIL-ACEL/MIL-ACEL-19-01-PUERTO-DESEMBOLSOS-CXC-CXP.md):
 *  - Se ejecutan en la CONEXIÓN del llamador, dentro de la transacción que anula el desembolso; no abren, confirman ni deshacen transacciones.
 *  - Orden de bloqueos: empresa → entidad → cuenta bancaria → desembolso (Tesorería) → [vínculo del puerto: pago]. Ningún puerto toma bloqueos de facturas ni de cartera.
 *  - FALLO CERRADO: sin puertos no se anula (nada omite una reversa en silencio) y, tras reversar, un vínculo vigente que siga sin reversar aborta la anulación.
 *  - Tolera bases sin las tablas del módulo vinculado (esquemas sin CxP): no hay vínculo posible.
 */
export interface PuertoVinculoDesembolso {
  readonly nombre: string;
  /** Reversa el documento vinculado, si lo hay y está vigente. Devuelve su id o null. */
  reversarTx(c: PoolConnection, a: AmbitoTes, usuarioId: number, desembolsoId: number, motivo: string): Promise<number | null>;
  /** ¿Queda un vínculo VIGENTE sin reversar? (verificación posterior; debe ser false tras reversarTx). */
  vigenteTx(c: PoolConnection, a: AmbitoTes, desembolsoId: number): Promise<boolean>;
}

export const PUERTO_VINCULO_CXP: PuertoVinculoDesembolso = {
  nombre: "CXP_PAGO",
  reversarTx: (c, a, usuarioId, desembolsoId, motivo) => reversarPagoVinculadoTx(c, a.empresaId, a.entidadId, usuarioId, desembolsoId, motivo),
  async vigenteTx(c, a, desembolsoId) {
    try {
      const [r] = await c.query<RowDataPacket[]>("SELECT p.estado FROM tes_desembolsos d JOIN cxp_pagos p ON p.empresa_id=d.empresa_id AND p.entidad_id=d.entidad_id AND p.id=d.cxp_pago_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.id=?", [a.empresaId, a.entidadId, desembolsoId]);
      return r.length > 0 && r[0].estado === "REGISTRADO";
    } catch (e) { if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string }).code ?? "")) return false; throw e; }
  },
};
export { desembolsoVigenteDePagoTx };

/** Puertos por defecto: el pago de CxP SIEMPRE se reversa. Un llamador puede AÑADIR puertos, nunca quitar el de CxP por omisión. */
export const PUERTOS_VINCULO_DEFECTO: readonly PuertoVinculoDesembolso[] = [PUERTO_VINCULO_CXP];

export async function reversarVinculosTx(c: PoolConnection, a: AmbitoTes, usuarioId: number, desembolsoId: number, motivo: string, puertos: readonly PuertoVinculoDesembolso[] = PUERTOS_VINCULO_DEFECTO): Promise<Record<string, number | null>> {
  if (!puertos.length) throw new ErrorTes("No hay puertos de vínculo configurados: no se anula sin reversar los documentos vinculados.", 500, "PUERTOS_VINCULO_AUSENTES");
  const hechos: Record<string, number | null> = {};
  for (const p of puertos) hechos[p.nombre] = await p.reversarTx(c, a, usuarioId, desembolsoId, motivo);
  for (const p of puertos) if (await p.vigenteTx(c, a, desembolsoId)) throw new ErrorTes(`El vínculo ${p.nombre} sigue vigente tras la reversa: se aborta la anulación.`, 409, "VINCULO_SIN_REVERSA");
  return hechos;
}
