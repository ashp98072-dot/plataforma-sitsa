/**
 * API-16 H17 — origen y destino REALES de un viaje, derivados de sus paradas programadas.
 *
 * Origen  = primera parada de tipo «Carga» (por orden); si no hay, el lugar de carga legado del plan.
 * Destino = última parada de entrega/descarga (por orden); si no hay, el lugar de descarga legado del plan.
 * Nunca se usa el nombre del CLIENTE como destino: un cliente no es un lugar (antes el servidor lo guardaba como destino del viaje).
 */
export interface ParadaLugar { orden: number; tipo: string; lugar_nombre: string }

const limpio = (v: string | null | undefined): string | null => { const t = (v ?? "").trim(); return t ? t : null; };
const esCarga = (t: string) => t === "Carga";
const esDestino = (t: string) => t === "Entrega" || t === "Descarga";

export function origenDestinoDeParadas(
  paradas: readonly ParadaLugar[],
  legado: { origen?: string | null; destino?: string | null } = {},
): { origen: string | null; destino: string | null; fuenteOrigen: "paradas" | "plan" | null; fuenteDestino: "paradas" | "plan" | null } {
  const ordenadas = [...paradas].sort((a, b) => a.orden - b.orden);
  const carga = ordenadas.find((p) => esCarga(p.tipo) && limpio(p.lugar_nombre));
  const descargas = ordenadas.filter((p) => esDestino(p.tipo) && limpio(p.lugar_nombre));
  const ultima = descargas.length ? descargas[descargas.length - 1] : null;
  const oP = carga ? limpio(carga.lugar_nombre) : null; const dP = ultima ? limpio(ultima.lugar_nombre) : null;
  const oL = limpio(legado.origen); const dL = limpio(legado.destino);
  return {
    origen: oP ?? oL, fuenteOrigen: oP ? "paradas" : oL ? "plan" : null,
    destino: dP ?? dL, fuenteDestino: dP ? "paradas" : dL ? "plan" : null,
  };
}
