import { EQUIVALENTES_GTQ } from "@/lib/facturacion/borrador-calculo";

/**
 * REP-SEM-06 — clasificación de moneda de Reportes Semanales. A diferencia de `normalizarMoneda` de Facturación (que trata vacío/null como GTQ «como el resto de TMS»), aquí una moneda
 * AUSENTE no es GTQ: es NO_DETERMINADA y bloquea el cálculo y la adopción hasta que alguien la registre explícitamente. Solo una moneda REGISTRADA y equivalente a GTQ («GTQ», «Q», «QTZ»,
 * con cualquier capitalización o espacios; la lista se toma de Facturación sin su entrada vacía) cuenta como quetzales. Cualquier otra se informa tal cual (OTRA).
 * Criterio a coordinar con Milenium: la fase fiscal debe usar la misma distinción (ver REP-SEM-06-03).
 */
export type ClasificacionMoneda = { tipo: "GTQ" } | { tipo: "NO_DETERMINADA" } | { tipo: "OTRA"; codigo: string };
const ALIAS_GTQ: readonly string[] = EQUIVALENTES_GTQ.filter((x) => x !== "");

export function clasificarMoneda(raw: string | null | undefined): ClasificacionMoneda {
  if (typeof raw !== "string") return { tipo: "NO_DETERMINADA" };
  const m = raw.trim().toUpperCase();
  if (m === "") return { tipo: "NO_DETERMINADA" };
  return ALIAS_GTQ.includes(m) ? { tipo: "GTQ" } : { tipo: "OTRA", codigo: m.slice(0, 10) };
}
export const esGtqExplicito = (raw: string | null | undefined) => clasificarMoneda(raw).tipo === "GTQ";
