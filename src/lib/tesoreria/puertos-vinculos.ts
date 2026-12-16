import type { PoolConnection } from "mysql2/promise";
import { ErrorTes } from "./errores";
import type { AmbitoTes } from "./nucleo";
import { desembolsoVigenteDePagoTx, pagoVinculadoVigenteTx, reversarPagoVinculadoTx } from "@/lib/contabilidad/cxp/reversa-vinculada";

/**
 * MIL-ACEL-19 A — Puertos TRANSACCIONALES de vínculos de un desembolso con documentos de otros módulos (hoy: pago de CxP).
 * Reglas del contrato (docs/MIL-ACEL/MIL-ACEL-19-01-PUERTO-DESEMBOLSOS-CXC-CXP.md):
 *  - Se ejecutan en la CONEXIÓN del llamador, dentro de la transacción que anula el desembolso; no abren, confirman ni deshacen transacciones.
 *  - Orden de bloqueos: empresa → entidad → cuenta bancaria → desembolso (Tesorería) → [vínculo del puerto: pago]. Ningún puerto toma bloqueos de facturas ni de cartera.
 *  - FALLO CERRADO (MIL-ACEL-19A-FIX-01): el puerto CxP es obligatorio e insustituible; «sin vínculo» solo se acepta si está ACREDITADO (desembolso existente y columna ausente o NULL).
 *    Con vínculo, tabla/columna inexistente, pago ausente o de otro ámbito, estado desconocido o reversa no aplicada abortan toda la transacción del llamador.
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
  vigenteTx: (c, a, desembolsoId) => pagoVinculadoVigenteTx(c, a.empresaId, a.entidadId, desembolsoId),   // fallo cerrado: solo false con ausencia acreditada o pago REVERSADO
};
export { desembolsoVigenteDePagoTx };

/** Puertos OBLIGATORIOS: el pago de CxP SIEMPRE se reversa y no puede omitirse ni sustituirse. */
export const PUERTOS_VINCULO_DEFECTO: readonly PuertoVinculoDesembolso[] = [PUERTO_VINCULO_CXP];

/**
 * Reversa todos los vínculos del desembolso. El puerto CxP se ejecuta SIEMPRE (no es un parámetro); `adicionales` solo AÑADE puertos de otros módulos y no puede
 * reutilizar el nombre de uno obligatorio (evita sustituirlo por un doble inerte). Tras reversar, cualquier vínculo aún vigente aborta la anulación.
 */
export async function reversarVinculosTx(c: PoolConnection, a: AmbitoTes, usuarioId: number, desembolsoId: number, motivo: string, adicionales: readonly PuertoVinculoDesembolso[] = []): Promise<Record<string, number | null>> {
  const obligatorios = new Set(PUERTOS_VINCULO_DEFECTO.map(p => p.nombre));
  for (const p of adicionales) if (obligatorios.has(p.nombre) || p === PUERTO_VINCULO_CXP) throw new ErrorTes(`El puerto obligatorio ${p.nombre} no puede sustituirse ni repetirse.`, 500, "PUERTO_OBLIGATORIO_REEMPLAZADO");
  const puertos = [...PUERTOS_VINCULO_DEFECTO, ...adicionales];
  const hechos: Record<string, number | null> = {};
  for (const p of puertos) hechos[p.nombre] = await p.reversarTx(c, a, usuarioId, desembolsoId, motivo);
  for (const p of puertos) if (await p.vigenteTx(c, a, desembolsoId)) throw new ErrorTes(`El vínculo ${p.nombre} sigue vigente tras la reversa: se aborta la anulación.`, 409, "VINCULO_SIN_REVERSA");
  return hechos;
}
