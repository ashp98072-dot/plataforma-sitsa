import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { ProveedorFiscalTx } from "./fiscal-tx";

/**
 * REP-SEM-08 — pasos del PROTOCOLO COMÚN de bloqueo con Milenium (MIL-CONT-07A) que Reportes aplica en TODAS sus operaciones de escritura:
 * (1) viajes `FOR UPDATE` en orden ascendente de id, ANTES de cualquier cabecera; (2) cabecera; (3) revalidar los candidatos leídos sin bloqueo; (4) validar bajo ese mismo bloqueo la
 * atribución fiscal vigente del viaje contra la entidad fiscal del reporte. Este módulo NO es un proveedor fiscal ni un helper transaccional alterno: solo ordena los bloqueos de Programación
 * y consulta el puerto `ProveedorFiscalTx` (en integración, respaldado por `conTransaccionFiscal` y `entidad_fiscal_id` de Milenium). Es el punto de enchufe del helper compartido.
 */

/** Los candidatos leídos sin bloqueo cambiaron antes de bloquear la cabecera: rollback y reintento acotado (el llamador decide). */
export class ReintentoProtocolo extends Error {}

const unicosOrdenados = (ids: readonly number[]) => [...new Set(ids)].sort((a, b) => a - b);

/** Bloquea `tms_planes_viaje` FOR UPDATE por id ascendente. Un viaje inexistente simplemente no se bloquea (la elegibilidad lo rechazará). */
export async function bloquearViajes(c: PoolConnection, empresaId: number, planIds: readonly number[]): Promise<void> {
  const ids = unicosOrdenados(planIds);
  if (ids.length === 0) return;
  await c.query(`SELECT id FROM tms_planes_viaje WHERE empresa_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, ...ids]);
}

/** Viajes de las líneas vigentes del reporte (candidatos, SIN bloqueo): ordenados y únicos. `lineaIds` restringe a esas líneas. */
export async function planesVigentesDeReporte(c: PoolConnection, empresaId: number, reporteId: number, lineaIds?: readonly number[]): Promise<number[]> {
  const filtro = lineaIds && lineaIds.length > 0 ? ` AND id IN (${lineaIds.map(() => "?").join(",")})` : "";
  const [r] = await c.query<RowDataPacket[]>(`SELECT plan_id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1${filtro}`, [empresaId, reporteId, ...(lineaIds ?? [])]);
  return unicosOrdenados(r.map((x) => Number(x.plan_id)));
}

export type RechazoAtribucion = { planId: number; codigo: "ATRIBUCION_PENDIENTE" | "ENTIDAD_INCOMPATIBLE"; mensaje: string };

/**
 * Con los viajes YA bloqueados: la atribución fiscal vigente de cada viaje debe existir y coincidir con la entidad fiscal del reporte. Sin atribución ⇒ no elegible para procesos económicos
 * (nunca se infiere de empresa o cliente). `fiscal` ausente ⇒ sin comprobación (los llamadores HTTP siempre lo informan; en producción el proveedor real está NO_INTEGRADO y deniega todo).
 */
export async function rechazosDeAtribucion(c: PoolConnection, fiscal: ProveedorFiscalTx | undefined, e: { empresaId: number; entidadId: number; planIds: readonly number[] }): Promise<RechazoAtribucion[]> {
  if (!fiscal) return [];
  const ids = unicosOrdenados(e.planIds);
  if (ids.length === 0) return [];
  const atribucion = await fiscal.atribucionViajesTx(c, e.empresaId, ids);
  const out: RechazoAtribucion[] = [];
  for (const id of ids) {
    const x = atribucion.get(id) ?? null;
    if (x === null) out.push({ planId: id, codigo: "ATRIBUCION_PENDIENTE", mensaje: "El viaje no tiene atribución fiscal vigente: no es elegible para procesos económicos." });
    else if (x !== e.entidadId) out.push({ planId: id, codigo: "ENTIDAD_INCOMPATIBLE", mensaje: "El viaje está atribuido a otra entidad fiscal distinta de la del reporte." });
  }
  return out;
}

/** Revalida, ya con la cabecera bloqueada, que los viajes candidatos siguen siendo exactamente los de las líneas vigentes; si no, el llamador reinicia con el conjunto completo. */
export async function revalidarConjunto(c: PoolConnection, empresaId: number, reporteId: number, candidatos: readonly number[], lineaIds?: readonly number[]): Promise<void> {
  const reales = await planesVigentesDeReporte(c, empresaId, reporteId, lineaIds);
  if (reales.length !== candidatos.length || reales.some((x, i) => x !== candidatos[i])) throw new ReintentoProtocolo();
}
