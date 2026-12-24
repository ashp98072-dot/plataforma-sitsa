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
    if (r.length) return origenDesembolso(String(r[0].origen_tipo))?.tipoEvento ?? TIPO_EMITIDO;
  } catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
  return TIPO_EMITIDO;
}

/**
 * MIL-ACEL-CIERRE-05 (J02/J03, SOLO laboratorio): ORÍGENES de entrega de fondos/viáticos por Tesorería. Catálogo APARTE del de producción (ORIGENES_DESEMBOLSO no cambia).
 * ALTERNATIVAS SINTÉTICAS pendientes de aprobación: ANTICIPO (Dr FONDOS_POR_LIQUIDAR) o GASTO_DIRECTO (Dr GASTOS_OPERATIVOS); en ambas Cr TRANSITO_BANCARIO. La liquidación bancaria reutiliza TES_DESEMBOLSO_LIQUIDADO.
 */
export const ORIGENES_DESEMBOLSO_FONDOS_LAB: Record<string, OrigenDesembolso> = {
  FDL_ENTREGA_ANTICIPO: { tipoEvento: "TES_DESEMBOLSO_FONDO_ANTICIPO", regla: [{ rol: "FONDOS_POR_LIQUIDAR", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] },
  FDL_REINTEGRO_PAGO: { tipoEvento: "TES_DESEMBOLSO_FONDO_REINTEGRO", regla: [{ rol: "OBLIGACIONES_OPERATIVAS", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] },   // CIERRE-06: pago del reintegro por diferencia (cancela la obligación con el empleado)
  FDL_ENTREGA_GASTO: { tipoEvento: "TES_DESEMBOLSO_FONDO_GASTO", regla: [{ rol: "GASTOS_OPERATIVOS", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] },
};
/** Búsqueda de origen: producción + laboratorio de fondos. */
export const origenDesembolso = (tipo: string): OrigenDesembolso | undefined => ORIGENES_DESEMBOLSO[tipo] ?? ORIGENES_DESEMBOLSO_FONDOS_LAB[tipo];
