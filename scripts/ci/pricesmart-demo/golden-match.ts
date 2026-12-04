// PRICESMART CIERRE-04 — selección de filas de la bandeja por IDENTIDAD EXACTA (nunca por subcadena del JSON).
// Antes el E2E dorado usaba `JSON.stringify(fila).includes(String(solicitudId))`: un identificador hexadecimal aleatorio de OTRA fila podía contener ese dígito y fallar de forma intermitente.
export type FilaBandeja = Record<string, unknown>;

/** Filas de `pendientes` que pertenecen a la orden indicada: coincide EXACTAMENTE `referencia` (= externalOrderId) o, si la fila lo trae, `solicitudId` numérico igual. */
export function pendientesDeLaOrden(pendientes: readonly FilaBandeja[], externalOrderId: string, solicitudId: number): FilaBandeja[] {
  return pendientes.filter((r) => r.referencia === externalOrderId || (r.solicitudId !== undefined && r.solicitudId !== null && Number(r.solicitudId) === solicitudId));
}
